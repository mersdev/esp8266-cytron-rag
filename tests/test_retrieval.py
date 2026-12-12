"""Regression checks for evidence provenance and ranking, without network calls."""
import importlib.util
import sqlite3
import unittest
from unittest.mock import AsyncMock

from backend.indexing.ingestion import SCHEMA
from backend.indexing.knowledge import compile_knowledge, validate_graph
from backend.indexing.ontology import entities
from backend.chat.reranking import rerank


class GraphTests(unittest.TestCase):
    def test_names_and_quotes(self):
        self.assertEqual(entities("Wi Fi I²C GPIO-22"), entities("Wi-Fi I2C GPIO22"))
        self.assertNotEqual(entities("RFID"), entities("RC522"))
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(SCHEMA)
        db.execute("INSERT INTO documents(id,title) VALUES (1,'Example')")
        db.execute("INSERT INTO chunks VALUES (1,1,5,'Relay connected to GPIO22.',NULL)")
        compile_knowledge(db)
        quote, = db.execute("SELECT quote FROM relationships WHERE relation='connected to'").fetchone()
        self.assertEqual(quote, "Relay connected to GPIO22.")
        db.execute("UPDATE relationships SET quote='invented'")
        with self.assertRaises(ValueError):
            validate_graph(db)


class RankingTests(unittest.IsolatedAsyncioTestCase):
    async def test_sibling_selection_and_invalid_output(self):
        hits = [dict(pdf=pdf, page=1, title="Guide", chunk=n, text=str(n))
                for n, pdf in enumerate(["a", "b", "a"])]
        provider = AsyncMock()
        for reply, expected in [("[2,2,0]", [2, 1]), ("[99]", [0, 1]), ("invalid", [0, 1])]:
            provider.complete.return_value = reply, {}
            ranked, _ = await rerank(provider, "example", hits)
            self.assertEqual([hit["chunk"] for hit in ranked], expected)

    @unittest.skipUnless(importlib.util.find_spec("ragas"), "requires requirements-eval.txt")
    async def test_ragas_groups_and_cutoff(self):
        from backend.evaluation.ragas_metrics import score_pages

        hits = [dict(pdf="Maker-ESP32-Bundle.pdf", page=i) for i in range(1, 7)]
        hits[1]["pdf"] = "unrelated.pdf"
        scores = await score_pages({"groups": [[1, 7], [2], [6]]}, hits)
        self.assertAlmostEqual(scores["context_recall_at_5"], 1 / 3)
        self.assertAlmostEqual(scores["context_precision_at_5"], 1 / 5)
        self.assertEqual(await score_pages({"groups": []}, hits), {})
