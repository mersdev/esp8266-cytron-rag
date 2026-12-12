import asyncio
import json
import os
import sqlite3
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
import numpy as np
from fastapi.testclient import TestClient

from backend import api
from backend.chat.agents import answer, verify
from backend.evaluation.runner import load_benchmark, score_retrieval
from backend.provider import OpenRouter
from backend.chat.retrieval import Index

INDEX = Path(".build/index.sqlite")


class ApplicationChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = Index(INDEX)

    @classmethod
    def tearDownClass(cls):
        cls.index.db.close()

    def test_catalog_citations_and_reviewed_benchmark(self):
        documents = [doc for doc in self.index.library() if doc["pdf"] == "Maker-ESP32-Bundle.pdf"]
        self.assertEqual(14, len(documents))
        self.assertEqual(list(range(1, 154)), [p["number"] for doc in documents for p in doc["pages"]])
        hits = self.index.rank("What GPIO drives the Maker ESP32 passive buzzer?", None, "keyword")
        self.assertTrue(any(hit["page"] == 5 for hit in hits[:5]))
        self.assertEqual(5, verify("GPIO26 [1]", [next(hit for hit in hits if hit["page"] == 5)])["citations"][0]["page"])
        self.assertFalse(verify("Uses pin 2 [30]", hits)["valid_citations"])
        self.assertFalse(verify("Code:\n" + chr(96) * 3 + "\nitems[1]\n" + chr(96) * 3, hits)["valid_citations"])
        self.assertIn("ESP8266", verify("UNSUPPORTED", hits, "ESP8266 D8")["answer"])
        rows = load_benchmark("benchmark/questions.csv")
        self.assertEqual(60, len(rows))
        self.assertEqual(30, sum(row["held_out"] for row in rows))
        known = {hit["page"] for hit in self.index.chunks.values() if hit["pdf"] == "Maker-ESP32-Bundle.pdf"}
        self.assertTrue(all(set(group) <= known for row in rows for group in row["groups"]))
        cross = next(row for row in rows if row["category"] == "cross")
        self.assertEqual(0.5, score_retrieval(cross, [{"page": 5, "pdf": "Maker-ESP32-Bundle.pdf"}])["recall_at_5"])
        graph = self.index.graph()
        self.assertTrue(any(item["type"] == "pin" for item in graph["nodes"]))
        self.assertTrue(all(ref["chunk"] in self.index.chunks for edge in graph["edges"] for ref in edge["sources"]))

    def test_adk_pipeline_uses_one_provider_call_and_validates_sources(self):
        async def run():
            calls = []
            def transport(request):
                self.assertEqual("/api/v1/chat/completions", request.url.path)
                body = json.loads(request.content)
                calls.append(body)
                event = {"choices": [{"delta": {"content": "The passive buzzer uses GPIO26. [1]"}}]}
                return httpx.Response(200, text="data: " + json.dumps(event) + "\n\ndata: [DONE]\n\n")

            with patch.dict(os.environ, {"OPENROUTER_API_KEY": "offline-test"}):
                provider = OpenRouter()
            await provider.client.aclose()
            provider.client = httpx.AsyncClient(base_url="https://openrouter.example/api/v1",
                                                transport=httpx.MockTransport(transport))
            async with provider.client:
                hits = [hit for hit in self.index.chunks.values() if hit["page"] == 5]
                result = await answer(self.index, provider, "Which pin is used for the buzzer?", evidence=hits)
            self.assertEqual(1, len(calls))
            self.assertEqual(1200, calls[0]["max_tokens"])
            self.assertEqual(5, result["result"]["citations"][0]["page"])

        asyncio.run(run())

    def test_api_authentication_and_verified_events(self):
        class FakeProvider:
            def __init__(self):
                self.client = httpx.AsyncClient()

            async def embed(self, _texts):
                return np.array([[1, 0]], dtype=np.float32), {}

            async def complete(self, messages, **_settings):
                evidence = json.loads(messages[-1]["content"])["evidence"]
                source = next(hit["source"] for hit in evidence if hit["page"] == 5)
                return f"GPIO26. [{source}]", {}

        # Populate a throwaway vector index so the genuine ADK and API paths can run offline.
        path = Path(".build/test-api")
        path.mkdir(exist_ok=True)
        database = path / "index.sqlite"
        database.write_bytes(INDEX.read_bytes())
        with sqlite3.connect(database) as db:
            from backend.provider import EMBEDDING
            db.execute("UPDATE meta SET value=? WHERE key='embedding'", (EMBEDDING,))
            db.execute("UPDATE chunks SET vector=? WHERE page=5", (np.array([1, 0], dtype="<f4").tobytes(),))
            db.execute("UPDATE chunks SET vector=? WHERE page!=5", (np.array([0, 1], dtype="<f4").tobytes(),))
        with (
            patch.object(api, "BUILD", path),
            patch.object(api, "LOCAL", False),
            patch.object(api, "SECRET", b"local-test-gateway"),
            patch.object(api, "OpenRouter", FakeProvider),
            patch.dict(os.environ, {"OPENROUTER_API_KEY": "offline-test"}),
            TestClient(api.app) as client,
        ):
            headers = {"X-Cytron-Gateway": "local-test-gateway"}
            self.assertEqual(401, client.get("/api/documents").status_code)
            self.assertEqual(200, client.get("/api/health", headers=headers).status_code)
            self.assertEqual(422, client.post("/api/chat", headers=headers, json={"question": "x" * 2001}).status_code)
            response = client.post("/api/chat", headers=headers, json={"question": "What is the buzzer GPIO?"})
            self.assertEqual(200, response.status_code)
            events = [json.loads(line) for line in response.text.splitlines()]
            self.assertEqual(["status", "sources", "delta", "done"], [event["type"] for event in events])
            self.assertEqual(5, events[1]["citations"][0]["page"])


if __name__ == "__main__":
    unittest.main()
