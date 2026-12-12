"""Reference-page retrieval metrics, independent of the answer judge."""
from ragas import SingleTurnSample
from ragas.metrics import IDBasedContextPrecision, IDBasedContextRecall


async def score_pages(entry, hits):
    if not entry["groups"]:
        return {}
    # A slash denotes interchangeable pages satisfying one evidence requirement.
    def evidence_id(pdf, page):
        if pdf == "Maker-ESP32-Bundle.pdf":
            for i, group in enumerate(entry["groups"]):
                if page in group:
                    return f"group:{i}"
        return f"{pdf}:{page}"

    sample = SingleTurnSample(
        retrieved_context_ids=[evidence_id(h["pdf"], h["page"]) for h in hits[:5]],
        reference_context_ids=[f"group:{i}" for i in range(len(entry["groups"]))],
    )
    return {
        "context_recall_at_5": await IDBasedContextRecall().single_turn_ascore(sample),
        "context_precision_at_5": await IDBasedContextPrecision().single_turn_ascore(sample),
    }
