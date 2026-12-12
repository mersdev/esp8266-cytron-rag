"""Private index build entry point. Run with python -m backend.build."""
import argparse
import asyncio
import json
import os
import sqlite3
import tempfile
from pathlib import Path

from backend.chat.agents import run_workflow
from backend.indexing.ingestion import build, extract
from backend.indexing.knowledge import compile_knowledge
from backend.provider import OpenRouter


async def main(args):
    root = Path(args.data)
    paths = sorted(p for p in root.rglob("*") if p.suffix.lower() == ".pdf" and not p.is_symlink() and p.is_file())
    if not paths:
        raise SystemExit("No PDFs found")
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    cache = Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)
    provider = None if args.extract_only else OpenRouter()
    with tempfile.NamedTemporaryFile(dir=destination.parent, suffix=".building", delete=False) as file:
        temp = Path(file.name)
    db = sqlite3.connect(temp)
    bundles = []

    async def ingest(_):
        for path in paths:
            bundles.append(await asyncio.to_thread(extract, path, root, cache))
        await build(db, bundles, cache, provider)
        return {}

    async def knowledge(_):
        compile_knowledge(db)
        return {}

    try:
        await run_workflow("IndexBuild", [("IngestionAgent", ingest), ("KnowledgeAgent", knowledge)])
        db.commit()
        summary = {
            "documents": db.execute("SELECT count(*) FROM documents").fetchone()[0],
            "pages": db.execute("SELECT count(*) FROM pages").fetchone()[0],
            "chunks": db.execute("SELECT count(*) FROM chunks").fetchone()[0],
            "entities": db.execute("SELECT count(*) FROM entities").fetchone()[0],
            "flags": dict(db.execute("SELECT flags,count(*) FROM pages GROUP BY flags")),
        }
        db.close()
        temp.chmod(0o644)
        os.replace(temp, destination)
        print(json.dumps(summary, indent=2))
    finally:
        db.close()
        temp.unlink(missing_ok=True)
        if provider:
            await provider.client.aclose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", default="data/maker-esp32")
    parser.add_argument("--output", default=".build/index.sqlite")
    parser.add_argument("--cache", default=".build/cache")
    parser.add_argument("--extract-only", action="store_true")
    asyncio.run(main(parser.parse_args()))
