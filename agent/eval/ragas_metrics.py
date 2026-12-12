from ragas import SingleTurnSample
from ragas.metrics import IDBasedContextRecall


def page_id(hit):
    return ("C" if hit["pdf"].endswith("/CircuitPython.pdf") else "") + str(hit["page"])


async def recall(case, hits):
    groups = [group.split("/") for group in case["support_pages"].split("+")]
    ids = {page_id(h) for h in hits[:5] if h["board"] == case["board"]}
    sample = SingleTurnSample(
        reference_context_ids=[str(i) for i in range(len(groups))],
        retrieved_context_ids=[str(i) for i, group in enumerate(groups) if ids.intersection(group)],
    )
    return await IDBasedContextRecall().single_turn_ascore(sample)
