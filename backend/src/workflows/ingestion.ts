import {
  WorkflowEntrypoint,
  type WorkflowStep,
  type WorkflowEvent,
} from "cloudflare:workers";
import type { Env, Chunk } from "../../../agent/src/config.ts";
import { ingest } from "../../../agent/src/ingestion/index.ts";
export class Ingestion extends WorkflowEntrypoint<Env, unknown> {
  async run(_event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const chunks = await step.do("read corpus", async () => {
      const object = await this.env.DOCUMENTS.get("corpus.json");
      if (!object) throw Error("Missing corpus.json");
      return object.json<Chunk[]>();
    });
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
