"""Read-only FastAPI service. The Worker is the public trust boundary."""
import asyncio
import hmac
import json
import logging
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints
from typing import Annotated

from backend.chat.agents import answer
from backend.provider import OpenRouter
from backend.chat.retrieval import Index

BUILD = Path(os.getenv("CYTRON_BUILD_DIR", ".build"))
LOCAL = os.getenv("CYTRON_LOCAL") == "1"
SECRET = os.getenv("GATEWAY_SECRET", "").encode()
DEPLOYMENT = os.getenv("DEPLOYMENT_COMMIT", "local")
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app):
    app.state.index = Index(BUILD / "index.sqlite") if (BUILD / "index.sqlite").exists() else None
    app.state.report = json.loads((BUILD / "evaluation.json").read_text()) if (BUILD / "evaluation.json").exists() else None
    index = app.state.index
    report = app.state.report
    app.state.mode = (
        report["selected"] if report and index and report["version"] == index.meta["version"]
        and report["passed"] and report["selected"] in ("ontology", "reranked") else "hybrid"
    )
    app.state.provider = OpenRouter() if os.getenv("OPENROUTER_API_KEY") else None
    app.state.chat_slots = asyncio.Semaphore(2)
    try:
        yield
    finally:
        if app.state.provider:
            await app.state.provider.client.aclose()
        if index:
            index.db.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def authenticate(request: Request, call_next):
    if request.url.path.startswith("/api/"):
        local = LOCAL and request.client and request.client.host in {"127.0.0.1", "::1", "testclient"}
        supplied = request.headers.get("x-cytron-gateway", "").encode()
        if not local and (not SECRET or not hmac.compare_digest(SECRET, supplied)):
            return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    return await call_next(request)


def require_index(request):
    index = request.app.state.index
    if not index:
        raise HTTPException(503, "Knowledge index is unavailable")
    return index


def ready(request):
    index = request.app.state.index
    return bool(index and index.matrix is not None and request.app.state.provider and (LOCAL or SECRET))


@app.get("/ready")
async def readiness(request: Request):
    healthy = ready(request)
    return JSONResponse({"ready": healthy}, status_code=200 if healthy else 503)


@app.get("/api/health")
async def health(request: Request):
    index = request.app.state.index
    healthy = ready(request)
    return JSONResponse({
        "ready": healthy, "indexed": bool(index), "version": index.meta["version"] if index else None,
        "commit": DEPLOYMENT, "retrieval": request.app.state.mode, "local": LOCAL,
    }, status_code=200 if healthy else 503)


@app.get("/api/documents")
async def documents(request: Request):
    index = require_index(request)
    return {"version": index.meta["version"], "documents": index.library()}


@app.get("/api/knowledge")
async def knowledge(request: Request):
    return {"articles": require_index(request).wiki()}


@app.get("/api/graph")
async def graph(request: Request):
    return require_index(request).graph()


@app.get("/api/evaluation")
async def evaluation(request: Request):
    if request.app.state.report is None:
        raise HTTPException(404, "No evaluation has been published")
    return request.app.state.report


Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class Chat(BaseModel):
    question: Question
    history: list[Question] = Field(default_factory=list, max_length=4)


@app.post("/api/chat")
async def chat(body: Chat, request: Request):
    index = require_index(request)
    state = request.app.state
    if not ready(request):
        raise HTTPException(503, "Generation is unavailable")
    if state.chat_slots.locked():
        raise HTTPException(503, "The service is busy. Try again shortly.")

    def event(kind, **data):
        return json.dumps({"type": kind, **data}, ensure_ascii=False) + "\n"

    async def stream():
        async with state.chat_slots:
            task = asyncio.create_task(answer(index, state.provider, body.question, body.history, mode=state.mode))
            try:
                yield event("status", message="Finding evidence and checking citations…")
                async with asyncio.timeout(80):
                    while not task.done():
                        await asyncio.wait({task}, timeout=5)
                        if not task.done():
                            yield event("ping")
                    result = task.result()["result"]
                yield event("sources", citations=result["citations"], supported=result["supported"])
                # Publish only after all memberships have been checked.
                for start in range(0, len(result["answer"]), 192):
                    yield event("delta", text=result["answer"][start:start + 192])
                yield event("done")
            except Exception as error:
                log.warning("Chat failed (%s)", type(error).__name__)
                yield event("error", message="Generation is temporarily unavailable. Try again shortly.")
            finally:
                if not task.done():
                    task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await task

    return StreamingResponse(stream(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


if LOCAL:
    @app.get("/api/config")
    async def local_config():
        return {"local": True}

    app.mount("/data", StaticFiles(directory="data/maker-esp32"))
    app.mount("/", StaticFiles(directory="frontend", html=True))
