"""Run the Cytron benchmark."""
import argparse
import asyncio

from .runner import main

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", default=".build/index.sqlite")
    parser.add_argument("--output", default=".build/evaluation.json")
    parser.add_argument("--benchmark", default="benchmark/questions.csv")
    parser.add_argument("--keyword-only", action="store_true")
    parser.add_argument("--ragas", action="store_true", help="Score page IDs and compare live reranking against hybrid")
    raise SystemExit(asyncio.run(main(parser.parse_args())))
