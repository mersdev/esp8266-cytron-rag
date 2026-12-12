"""Build a replaceable SQLite index and cache extraction/embeddings by content."""
import hashlib
import json
import re
import sqlite3
import tempfile
import unicodedata
from collections import Counter
from pathlib import Path

import numpy as np

from backend.provider import EMBEDDING

EXTRACTION_VERSION = 2
SCHEMA_VERSION = 4
START = re.compile(r"^C\s*Y\s*T\s*R\s*O\s*N\s*/\s*(\d\s*\d)$", re.I)
NOISE = re.compile(r"^(?:Maker ESP32\s*/\s*\d+|Was this helpful\?.*|Original tutorial.*)$", re.I)
TOKENS = re.compile(r"\w+|[^\w\s]", re.UNICODE)
SCHEMA = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE documents (id INTEGER PRIMARY KEY, title TEXT, pdf TEXT, start INTEGER,
                        end INTEGER, total INTEGER, url TEXT, sha256 TEXT);
CREATE TABLE pages (document INTEGER, number INTEGER, links TEXT, headings TEXT,
                    status TEXT, flags TEXT, PRIMARY KEY(document, number));
CREATE TABLE chunks (id INTEGER PRIMARY KEY, document INTEGER, page INTEGER,
                     text TEXT, vector BLOB);
CREATE VIRTUAL TABLE search USING fts5(title, text, tokenize='porter unicode61 remove_diacritics 2');
CREATE TABLE entities (id TEXT PRIMARY KEY, type TEXT, label TEXT);
CREATE TABLE mentions (entity TEXT, chunk INTEGER, excerpt TEXT, PRIMARY KEY(entity,chunk));
CREATE TABLE relationships (source TEXT, target TEXT, relation TEXT, chunk INTEGER, quote TEXT NOT NULL,
                            PRIMARY KEY(source,target,relation,chunk));
"""


def digest(value):
    return hashlib.sha256(value).hexdigest()


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        try:
            file.write(data)
            file.close()
            Path(file.name).replace(path)
        finally:
            Path(file.name).unlink(missing_ok=True)


def extract(pdf, root, cache):
    import pymupdf

    sha = digest(pdf.read_bytes())
    cached = cache / f"extract-{EXTRACTION_VERSION}-{sha}.json"
    if cached.exists():
        bundle = json.loads(cached.read_text())
        bundle["pdf"] = pdf.relative_to(root).as_posix()
        return bundle
    bundle = {"pdf": pdf.relative_to(root).as_posix(), "sha256": sha, "tutorials": [], "pages": []}
    with pymupdf.open(pdf) as doc:
        bundle["total"] = len(doc)
        active = {"title": pdf.stem.replace("-", " "), "start": 1, "url": ""}
        pending = []
        for page in doc:
            number = page.number + 1
            fields = page.get_text().splitlines()
            links = list(dict.fromkeys(
                entry["uri"] for entry in page.get_links()
                if entry.get("uri", "").startswith(("https://", "http://"))
            ))
            if fields and START.fullmatch(fields[0].strip()) and any("Original tutorial" in x for x in fields[:8]):
                stop = next(i for i, x in enumerate(fields[:8]) if "Original tutorial" in x)
                if not bundle["tutorials"]:
                    for preface in pending:
                        preface["status"] = "front-matter"
                else:
                    active["end"] = number - 1
                active = {"title": " ".join(fields[1:stop]), "start": number, "url": links[0] if links else ""}
                bundle["tutorials"].append(active)
            flags = []
            base_chars = len("".join(line for line in fields if not NOISE.fullmatch(line.strip())))
            has_images = bool(page.get_image_info())
            textpage = None
            if has_images or base_chars < 100:
                try:
                    textpage = page.get_textpage_ocr(dpi=150)
                except (RuntimeError, ValueError, FileNotFoundError):
                    flags.append("ocr-failed")
            if has_images:
                flags.append("image-or-diagram-review")
            blocks = page.get_text("dict", textpage=textpage, flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)
            headings, paragraphs = [], []
            for block in blocks["blocks"]:
                lines, mono = [], []
                for line in block.get("lines", []):
                    spans = line["spans"]
                    cleaned = unicodedata.normalize("NFKC", "".join(span["text"] for span in spans)).rstrip()
                    if not cleaned.strip() or NOISE.fullmatch(cleaned.strip()) or START.fullmatch(cleaned.strip()):
                        continue
                    lines.append(cleaned)
                    mono.extend(bool(span["flags"] & 8) for span in spans)
                    if len(cleaned) < 140 and spans and max(span["size"] for span in spans) >= 14:
                        headings.append(cleaned.strip())
                if lines:
                    body = "\n".join(lines).strip("\n")
                    paragraphs.append(f"```\n{body}\n```" if mono and sum(mono) / len(mono) >= 0.8 else body)
            if re.search(r"\b(?:table|wiring|connections)\b", "\n".join(headings), re.I):
                try:
                    tables = page.find_tables().tables
                    paragraphs.extend(table.to_markdown() for table in tables)
                except (RuntimeError, ValueError, IndexError):
                    flags.append("table-extraction-failed")
            status = "ocr" if textpage is not None else "text"
            if not paragraphs:
                status = "empty"
                flags.append("no-extractable-text")
            record = {"number": number, "status": status, "headings": headings,
                      "flags": flags, "blocks": paragraphs, "links": links}
            if not bundle["tutorials"]:
                pending.append(record)
            bundle["pages"].append(record)
        if not bundle["tutorials"]:
            bundle["tutorials"].append(active)
        active["end"] = len(doc)
    # ponytail: remove short blocks repeated at page margins across many pages.
    margins = Counter(part.strip() for p in bundle["pages"] for part in set(p["blocks"][:1] + p["blocks"][-1:])
                      if len(part.strip()) < 100 and not part.startswith("```"))
    for page in bundle["pages"]:
        page["blocks"] = [part for part in page["blocks"] if margins[part.strip()] < 5]
    atomic_write(cached, json.dumps(bundle, ensure_ascii=False).encode())
    return bundle


def chunk_page(blocks):
    """Keep chunks page-local and prefer paragraph/code boundaries."""
    source = "\n\n".join(blocks)
    matches = list(TOKENS.finditer(source))
    ends = [match.end() for match in re.finditer(r"\n\n", source)]
    start = 0
    while start < len(matches):
        end = min(start + 450, len(matches))
        if end < len(matches):
            lower = matches[start + 330].start()
            upper = matches[end].start()
            boundary = max((x for x in ends if lower <= x <= upper), default=upper)
            while matches[end - 1].start() >= boundary:
                end -= 1
        left = matches[start].start()
        right = matches[end].start() if end < len(matches) else len(source)
        yield source[left:right].strip()
        if end == len(matches):
            break
        code_start = source.rfind("```", 0, right)
        # Avoid having the overlap restart inside a complete fenced block.
        if code_start >= 0 and source[:right].count("```") % 2 == 0:
            code_end = code_start + 3
            start = end - 75
            while start < end and matches[start].start() < code_end <= right:
                start += 1
        else:
            start = end - 75


async def build(db, bundles, cache, provider):
    db.executescript(SCHEMA)
    rows = []
    for bundle in bundles:
        for index, tutorial in enumerate(bundle["tutorials"]):
            doc = db.execute(
                "INSERT INTO documents VALUES (NULL,?,?,?,?,?,?,?)",
                (tutorial["title"], bundle["pdf"], tutorial["start"], tutorial["end"],
                 bundle["total"], tutorial["url"], bundle["sha256"]),
            ).lastrowid
            first = 1 if index == 0 else tutorial["start"]
            for page in bundle["pages"][first - 1:tutorial["end"]]:
                db.execute("INSERT INTO pages VALUES (?,?,?,?,?,?)", (
                    doc, page["number"], json.dumps(page["links"]), json.dumps(page["headings"]),
                    page["status"], json.dumps(page["flags"]),
                ))
                if page["status"] != "front-matter":
                    for text in chunk_page(page["blocks"]):
                        rows.append((doc, page["number"], tutorial["title"], text))
    if not rows:
        raise ValueError("No extractable PDF chunks")
    vectors = {}
    usage = {"prompt_tokens": 0, "cost": 0.0, "cost_reported": True}
    if provider:
        paths = {(title, text): cache / f"{digest((EMBEDDING + chr(0) + title + chr(0) + text).encode())}.vec"
                 for _, _, title, text in rows}
        for key, path in paths.items():
            if path.exists():
                vectors[key] = path.read_bytes()
        missing = list(dict.fromkeys((title, text) for _, _, title, text in rows if (title, text) not in vectors))
        for offset in range(0, len(missing), 16):
            batch = missing[offset:offset + 16]
            values, batch_usage = await provider.embed([f"{title}\n{text}" for title, text in batch])
            usage["prompt_tokens"] += batch_usage.get("prompt_tokens") or 0
            usage["cost"] += batch_usage.get("cost") or 0
            usage["cost_reported"] &= batch_usage.get("cost") is not None
            for (title, text), vector in zip(batch, values, strict=True):
                blob = np.asarray(vector, dtype="<f4").tobytes()
                atomic_write(paths[title, text], blob)
                vectors[title, text] = blob
    for doc, page, title, text in rows:
        cid = db.execute("INSERT INTO chunks VALUES (NULL,?,?,?,?)",
                         (doc, page, text, vectors.get((title, text)))).lastrowid
        db.execute("INSERT INTO search(rowid,title,text) VALUES (?,?,?)", (cid, title, text))
    version_data = [(b["pdf"], b["sha256"]) for b in bundles]
    version = digest(json.dumps([SCHEMA_VERSION, EMBEDDING, bool(provider), version_data]).encode())[:16]
    db.executemany("INSERT INTO meta VALUES (?,?)", {
        "schema": str(SCHEMA_VERSION), "version": version,
        "embedding": EMBEDDING if provider else "", "ingestion_usage": json.dumps(usage),
    }.items())
