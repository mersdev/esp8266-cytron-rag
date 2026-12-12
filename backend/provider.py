"""OpenRouter model adapter shared by the ADK agents and the build."""
import json
import os
import asyncio

import httpx
import numpy as np

EMBEDDING = os.getenv("OPENROUTER_EMBEDDING_MODEL", "qwen/qwen3-embedding-4b")
GENERATION = os.getenv("OPENROUTER_MODEL", "deepseek/deepseek-v4.1-flash-1017")
BASE = "https://openrouter.ai/api/v1"


class OpenRouter:
    def __init__(self):
        key = os.environ["OPENROUTER_API_KEY"]
        if not key:
            raise ValueError("OPENROUTER_API_KEY is empty")
        self.client = httpx.AsyncClient(
            base_url=BASE, headers={"Authorization": f"Bearer {key}"}, timeout=45
        )

    async def budget(self):
        response = await self.client.get("/key")
        response.raise_for_status()
        info = response.json()["data"]
        cap = info.get("limit")
        if cap is None or not 0 < cap <= 2 or info.get("limit_reset") != "monthly":
            raise ValueError("Configure a dedicated OpenRouter key with a monthly limit of USD 2 or less")
        return {"monthly_limit": cap, "monthly_usage": info.get("usage_monthly"),
                "remaining": info.get("limit_remaining")}

    async def embed(self, texts):
        response = await self.client.post("/embeddings", json={"model": EMBEDDING, "input": texts})
        response.raise_for_status()
        body = response.json()
        rows = sorted(body["data"], key=lambda row: row["index"])
        if [row["index"] for row in rows] != list(range(len(texts))):
            raise ValueError("Embedding response is incomplete")
        vectors = np.asarray([row["embedding"] for row in rows], dtype="<f4")
        norms = np.linalg.norm(vectors, axis=1, keepdims=True)
        if not np.all(np.isfinite(norms) & (norms > 0)):
            raise ValueError("Embedding response has invalid vectors")
        return vectors / norms, body.get("usage", {})

    async def complete(self, messages, *, model=GENERATION, max_tokens=1200):
        parts, usage = [], {}
        async with self.client.stream("POST", "/chat/completions", json={
            "model": model, "messages": messages, "max_tokens": max_tokens,
            "stream": True, "stream_options": {"include_usage": True},
            "reasoning": {"enabled": False}, "temperature": 0,
        }) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                event = json.loads(data)
                if event.get("error"):
                    raise ValueError("Model stream failed")
                for choice in event.get("choices", []):
                    if choice.get("finish_reason") in {"error", "length", "content_filter"}:
                        raise ValueError("Model did not complete the response")
                    parts.append(choice.get("delta", {}).get("content") or "")
                usage = event.get("usage") or usage
        if not parts:
            raise ValueError("Model returned no response")
        return "".join(parts).strip(), usage


async def verify_budget():
    provider = OpenRouter()
    async with provider.client:
        print(json.dumps(await provider.budget()))


if __name__ == "__main__":
    asyncio.run(verify_budget())
