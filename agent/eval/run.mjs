import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { ingest } from "../src/ingestion/index.ts";
import { retrieve } from "../src/retrieval/search.ts";
import { answer } from "../src/generation/answer.ts";
import { OpenRouter } from "../src/providers/openrouter.ts";
const read = (file) => JSON.parse(readFileSync(".build/" + file + ".json"));
const live = process.argv.includes("--live"),
  db = new DatabaseSync(".build/agent.sqlite");
if (!db.prepare("SELECT name FROM sqlite_master WHERE name='chunks'").get())
  db.exec(readFileSync("backend/migrations/0002_search.sql", "utf8"));
db.exec("DELETE FROM edges; DELETE FROM chunks; DELETE FROM search");
const vectors = [];
const DB = {
  prepare(sql) {
    return {
      bind(...args) {
        const s = db.prepare(sql);
        return {
          run: () => s.run(...args),
          first: (k) => s.get(...args)?.[k],
          all: () => ({ results: s.all(...args) }),
        };
      },
    };
  },
  batch: (qs) => qs.map((q) => q.run()),
};
const VECTORS = {
  upsert: (rows) => vectors.push(...rows),
  query: (q, { namespace, topK }) => ({
    matches: vectors
      .filter((x) => x.namespace === namespace)
      .map(({ id, values }) => ({
        id,
        score: values.reduce((s, x, i) => s + x * q[i], 0),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK),
  }),
};
const env = {
  ...JSON.parse(readFileSync("backend/wrangler.jsonc")).vars,
  ...process.env,
  DB,
  VECTORS,
};
const chunks = read("corpus");
for (let i = 0; i < chunks.length; i += 8)
  await ingest(env, chunks.slice(i, i + 8), !live);
const cases = read("cases"),
  out = [];
let next = 0;
async function worker() {
  while (next < cases.length) {
    const index = next++;
    const { board, question, expected_facts } = cases[index];
    if (!live) {
      out[index] = { hits: await retrieve(env, board, question) };
      continue;
    }
    const result = await answer(env, board, question);
    const judgeAI = new OpenRouter(env);
    await judgeAI.budget();
    const judge = await judgeAI.chat(
      env.OPENROUTER_JUDGE_MODEL,
      'Judge response against reference and cited passages. Check every cited claim for support and wrong board pin substitutions. Return JSON {"valid":boolean,"wrong_pin":boolean,"correct":boolean}.',
      {
        board,
        question,
        expected_facts,
        ...result,
        hits: result.hits
          .map((h, i) => [i + 1, h])
          .filter(([n]) => result.citations.some((c) => c.number === n)),
      },
    );
    out[index] = { ...result, judge };
    writeFileSync(".build/results.json", JSON.stringify(out));
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
writeFileSync(".build/results.json", JSON.stringify(out));
