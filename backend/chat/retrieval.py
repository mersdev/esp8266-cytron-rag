"""Read-only access to the published knowledge index."""
import json
import re
import sqlite3
import unicodedata
from collections import defaultdict
from pathlib import Path

import numpy as np

from backend.indexing.ingestion import SCHEMA_VERSION
from backend.indexing.ontology import entities
from backend.provider import EMBEDDING


def query_text(question):
    return unicodedata.normalize("NFKC", " ".join(question.split()))


class Index:
    def __init__(self, path):
        path = Path(path).resolve()
        self.db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row
        self.meta = dict(self.db.execute("SELECT key,value FROM meta"))
        if self.meta["schema"] != str(SCHEMA_VERSION):
            raise ValueError("Rebuild the index for this schema version")
        self.documents = {row["id"]: dict(row) for row in self.db.execute("SELECT * FROM documents")}
        self.chunks = {}
        self.page_chunks = defaultdict(list)
        vectors = []
        for row in self.db.execute("SELECT * FROM chunks ORDER BY id"):
            doc = self.documents[row["document"]]
            cid = row["id"]
            self.chunks[cid] = {
                "chunk": cid, "document": doc["id"], "title": doc["title"], "pdf": doc["pdf"],
                "page": row["page"], "total": doc["total"], "text": row["text"],
            }
            self.page_chunks[row["document"], row["page"]].append(cid)
            if row["vector"] is not None:
                vectors.append(np.frombuffer(row["vector"], dtype="<f4"))
        if vectors and (len(vectors) != len(self.chunks) or self.meta["embedding"] != EMBEDDING):
            raise ValueError("Rebuild the index with the configured embedding model")
        self.ids = list(self.chunks)
        self.matrix = np.stack(vectors) if vectors else None

    def source(self, cid):
        return {key: value for key, value in self.chunks[cid].items() if key != "text"}

    def keyword(self, question):
        words = list(dict.fromkeys(re.findall(r"\w+", question.casefold())))
        known = [label for _, label in entities(question)]
        words = [word for word in words if word not in {
            "the", "a", "of", "to", "do", "is", "it", "in", "be", "what", "how", "does",
            "on", "are", "from", "which", "should", "can", "i", "and", "with", "for", "my",
        }]
        terms = [f'"{word}"' for word in (known + words)[:36]]
        if not terms:
            return []
        return [row[0] for row in self.db.execute(
            "SELECT rowid FROM search WHERE search MATCH ? ORDER BY bm25(search),rowid LIMIT 12",
            (" OR ".join(terms),),
        )]

    def semantic(self, vector):
        scores = self.matrix @ vector
        return [self.ids[i] for i in np.argsort(-scores, kind="stable")[:12]]

    def expand(self, question, seed):
        votes = defaultdict(float)
        for kind, label in entities(question):
            key = f"{kind}:{label}"
            for row in self.db.execute(
                """SELECT chunk, relation FROM relationships
                   WHERE source=? OR target=? ORDER BY chunk""", (key, key),
            ):
                votes[row["chunk"]] += 2 if row["relation"] != "mentions" else 1
        positions = {cid: i for i, cid in enumerate(seed)}
        return sorted(votes, key=lambda cid: (-votes[cid], positions.get(cid, 99), cid))[:12]

    def rank(self, question, vector, mode="hybrid", *, limit=6):
        question = query_text(question)
        if mode == "keyword":
            ranked = self.keyword(question)
        elif mode == "vector":
            ranked = self.semantic(vector)
        else:
            keyword = self.keyword(question)
            semantic = self.semantic(vector)
            scores = defaultdict(float)
            for ranking, weight in [(semantic, 1), (keyword, 1)]:
                for rank, cid in enumerate(ranking, 1):
                    scores[cid] += weight / (60 + rank)
            if mode == "ontology":
                seed = sorted(scores, key=lambda cid: (-scores[cid], cid))
                for rank, cid in enumerate(self.expand(question, seed), 1):
                    scores[cid] += 0.45 / (60 + rank)
            ranked = sorted(scores, key=lambda cid: (-scores[cid], cid))
        pages, selected = set(), []
        for cid in ranked:
            hit = self.chunks[cid]
            page = (hit["pdf"], hit["page"])
            if page not in pages:
                pages.add(page)
                selected.append(hit)
            if len(selected) == limit:
                break
        return selected

    def candidates(self, question, vector):
        """Keep hybrid seeds, then add graph matches and siblings on the best pages."""
        seeds = self.rank(question, vector, limit=24)
        ids = dict.fromkeys(h["chunk"] for h in seeds)
        for cid in self.expand(question, ids)[:4]:
            ids[cid] = None
        for hit in seeds[:6]:
            ids.update(dict.fromkeys(self.page_chunks[hit["document"], hit["page"]]))
        return [self.chunks[cid] for cid in list(ids)[:32]]

    def library(self):
        docs = []
        for doc in self.documents.values():
            pages = self.db.execute(
                "SELECT number,status,flags FROM pages WHERE document=? ORDER BY number", (doc["id"],)
            )
            docs.append({**doc, "pages": [
                {"number": p["number"], "status": p["status"], "flags": json.loads(p["flags"])}
                for p in pages
            ]})
        return docs

    def wiki(self):
        articles = []
        for node in self.db.execute("SELECT * FROM entities ORDER BY type,label"):
            refs = list(self.db.execute("SELECT chunk,excerpt FROM mentions WHERE entity=? LIMIT 5", (node["id"],)))
            markdown = "\n\n".join(f'{row["excerpt"]} [{i}]' for i, row in enumerate(refs, 1))
            articles.append({**dict(node), "markdown": markdown, "sources": [self.source(r["chunk"]) for r in refs]})
        return articles

    def graph(self):
        edges = defaultdict(list)
        for source, target, relation, chunk, quote in self.db.execute(
            "SELECT source,target,relation,chunk,quote FROM relationships ORDER BY source,target,relation,chunk"
        ):
            evidence = edges[source, target, relation]
            if len(evidence) < 4:
                ref = self.source(chunk)
                if not any((r["pdf"], r["page"]) == (ref["pdf"], ref["page"]) for r in evidence):
                    evidence.append({**ref, "quote": quote})
        return {
            "nodes": [dict(row) for row in self.db.execute("SELECT * FROM entities ORDER BY label")],
            "edges": [{"source": a, "target": b, "relation": rel, "sources": sources}
                      for (a, b, rel), sources in edges.items()],
        }


async def query_embedding(provider, question):
    query = "Instruct: Retrieve relevant Cytron electronics tutorial passages for the question.\nQuery: "
    vectors, usage = await provider.embed([query + query_text(question)])
    return vectors[0], usage
