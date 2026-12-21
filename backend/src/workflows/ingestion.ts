import {
  WorkflowEntrypoint,
  type WorkflowStep,
  type WorkflowEvent,
} from "cloudflare:workers";
import type { Env, Chunk } from "../../../agent/src/config.ts";
import corpus from "../../../.build/corpus.json";
import { ingest } from "../../../agent/src/ingestion/index.ts";
export class Ingestion extends WorkflowEntrypoint<Env, unknown> {
  async run(_event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const chunks = corpus as Chunk[];
    for (let i = 0; i < chunks.length; i += 8)
      await step.do(
        "index " + i,
        { retries: { limit: 2, delay: "5 seconds" } },
        async () => {
          await ingest(this.env, chunks.slice(i, i + 8));
        },
      );
  }
}
