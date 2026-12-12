"""Run from the repository root. --live requires a capped OpenRouter key."""
import asyncio
import csv
import json
import sqlite3
import subprocess
import sys
from collections import Counter
from pathlib import Path
from statistics import mean

import numpy as np
from ragas_metrics import recall

root = Path(__file__).parent
work = Path(".build")


def questions():
    rows = []
    for board, path in [("maker-esp32", "benchmark/questions.csv"), ("robo-pico", root/"benchmark/robo.csv")]:
        counts = Counter()
        with open(path) as file:
            for row in csv.DictReader(file):
                counts[row["category"]] += 1
                rows.append(dict(row, board=board, held_out=counts[row["category"]] % 2 == 0))
    assert len(rows) == 90 and len({r["question"] for r in rows}) == 90
    return rows


async def compare(rows):
    db = sqlite3.connect("file:.build/live.sqlite?mode=ro", uri=True)
    records = db.execute("SELECT page, vector FROM chunks ORDER BY id").fetchall()
    docs = np.stack([np.frombuffer(v, dtype=np.float32) for _, v in records])
    queries = np.load(work/"q.npy")
    assert queries.shape == (60, 2560) and docs.shape == (189, 2560)
    results = {}
    for size in (2560, 1536):
        def unit(a):
            a = a[:, :size]
            return a / np.linalg.norm(a, axis=1, keepdims=True)
        ranks = np.argsort(-(unit(queries) @ unit(docs).T), axis=1)
        results[size] = mean([await recall(row, [
            dict(page=records[i][0], board="maker-esp32", pdf="Maker-ESP32-Bundle.pdf")
            for i in rank[:5]]) for row, rank in zip(rows, ranks)
            if row["support_pages"] and row["held_out"]])
    return results


async def main():
    rows = questions()
    (work/"cases.json").write_text(json.dumps(rows))
    live = "--live" in sys.argv
    if "--score-only" not in sys.argv:
        subprocess.run(["node", "agent/eval/run.mjs"] + (["--live"] if live else []), check=True)
    results = json.loads((work/"results.json").read_text())
    assert len(results) == len(rows) and all(results)
    report = {"questions": len(rows), "mode": "local hybrid + OpenRouter" if live else "offline FTS + graph"}
    if (work/"q.npy").exists() and (work/"live.sqlite").exists():
        report["maker_vector_only_held_out_recall"] = await compare(rows)
    passed = live
    for board in ("maker-esp32", "robo-pico"):
        cases = [(i, row, result) for i, (row, result) in enumerate(zip(rows, results), 1) if row["board"] == board]
        scores = {i: await recall(row, r["hits"]) for i, row, r in cases if row["held_out"] and row["support_pages"]}
        stats = report[board] = dict(questions=len(cases), held_out_answerable=len(scores),
                                   recall_at_5=mean(scores.values()), misses=[i for i,v in scores.items() if v < 1])
        passed &= stats["recall_at_5"] >= .9
        if live:
            cited = [r for _,_,r in cases if r["citations"]]
            stats.update(cited_answers=len(cited), citation_validity=mean(
                r["judge"]["valid"] is True and all(c["board"] == board for c in r["citations"]) for r in cited
            ) if cited else 0, wrong_pins=[i for i,_,r in cases if r["judge"]["wrong_pin"] is not False],
                         incorrect=[i for i,_,r in cases if r["judge"]["correct"] is not True],
                         unanswered=[i for i,row,r in cases if row["support_pages"] and not r["supported"]])
            passed &= stats["citation_validity"] == 1 and not stats["wrong_pins"]
    report["passed"] = passed
    output = json.dumps(report, indent=2)
    print(output)
    (root/"reports"/("live.json" if live else "offline.json")).write_text(output+"\n")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
