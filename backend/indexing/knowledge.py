"""Compile graph edges and wiki excerpts with chunk-level provenance."""
import re
from collections import defaultdict

from backend.indexing.ontology import entities


def compile_knowledge(db):
    nodes, evidence, edges = {}, defaultdict(list), {}
    titles = dict(db.execute("SELECT id,title FROM documents"))
    for chunk, doc, page, content in db.execute("SELECT id,document,page,text FROM chunks"):
        ref = {"chunk": chunk, "document": doc, "page": page}
        project = ("project", titles[doc])
        mentions = defaultdict(list)
        for fragment in re.split(r"(?<=[.!?])\s+(?=[A-Z])|\n\s*\n", content):
            for entity in entities(fragment):
                mentions[entity].append(fragment.strip())
        if not mentions:
            continue
        mentions[project].append(content)
        for (kind, label), excerpts in mentions.items():
            node = f"{kind}:{label}"
            nodes[node] = (kind, label)
            excerpt = re.sub(r"\s+", " ", excerpts[0])[:300]
            evidence[node].append((ref, excerpt))
            if (kind, label) != project:
                source = f"project:{project[1]}"
                edges[(source, node, "mentions", chunk)] = excerpts[0]
        for fragment in re.split(r"(?<=[.!?])\s+(?=[A-Z])|\n", content):
            found = entities(fragment)
            if len(found) == 2:
                a, b = [f"{kind}:{label}" for kind, label in found]
                relation = "co-mentioned"
                if re.search(r"\b(?:connects? to|connected to|wired to)\b", fragment, re.I):
                    relation = "connected to"
                elif re.search(r"\b(?:driven with|driven by|controlled by)\b", fragment, re.I):
                    relation = "control association"
                edges[(a, b, relation, chunk)] = fragment.strip()
    for node, (kind, label) in sorted(nodes.items()):
        db.execute("INSERT INTO entities VALUES (?,?,?)", (node, kind, label))
        seen = set()
        selected = sorted(evidence[node], key=lambda item: (-len(item[1]), item[0]["page"]))
        for ref, excerpt in selected:
            if (ref["document"], ref["page"]) in seen:
                continue
            seen.add((ref["document"], ref["page"]))
            db.execute("INSERT INTO mentions VALUES (?,?,?)", (node, ref["chunk"], excerpt))
    db.executemany("INSERT INTO relationships VALUES (?,?,?,?,?)",
                   [(*edge, quote) for edge, quote in sorted(edges.items())])
    validate_graph(db)


def validate_graph(db):
    """Reject dangling or ungrounded edges before publishing the new index."""
    broken = db.execute("""
        SELECT r.chunk FROM relationships r
        LEFT JOIN chunks c ON c.id = r.chunk
        LEFT JOIN entities a ON a.id = r.source
        LEFT JOIN entities b ON b.id = r.target
        WHERE a.id IS NULL OR b.id IS NULL OR c.id IS NULL
           OR length(trim(r.quote)) = 0 OR instr(c.text, r.quote) = 0
        LIMIT 1
    """).fetchone()
    if broken:
        raise ValueError(f"Missing graph evidence for chunk {broken[0]}")
