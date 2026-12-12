import test from "node:test";
import assert from "node:assert/strict";
import { normalize, OpenRouter } from "../src/providers/openrouter.ts";
import { validate } from "../src/generation/answer.ts";
import { retrieve } from "../src/retrieval/search.ts";
import { ingest } from "../src/ingestion/index.ts";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

test("Qwen full and reduced results use the same unit vector", () => {
  const full = Array.from({ length: 2560 }, (_, i) => i);
  const reduced = normalize(full);
  assert.deepEqual(reduced, normalize(full.slice(0, 1536)));
  assert.ok(Math.abs(Math.hypot(...reduced) - 1) < 1e-10);
  for (const bad of [[], full.slice(1), full.map(() => 0), full.map(() => NaN)])
    assert.throws(() => normalize(bad));
});
const pico = {
  id: "p",
  board: "robo-pico",
  body: "Piezo buzzer GP22",
  pdf: "robo-pico/Robo-Pico.pdf",
  page: 4,
  title: "Robo Pico",
  total: 10,
  url: "",
};
const maker = {
  ...pico,
  id: "m",
  board: "maker-esp32",
  body: "Piezo buzzer GPIO26",
  pdf: "maker-esp32/Maker-ESP32-Bundle.pdf",
};
test("reject unknown citations, missing evidence and pin substitutions", () => {
  for (const a of ["GP22", "GP22 [0]", "GP22 [2]", "GP22 [1,2]", "GPIO26 [1]"])
    assert.equal(validate(pico.board, a, [pico]), null);
  assert.equal(validate(pico.board, "GPIO26 [1]", [maker]), null);
  assert.equal(validate(pico.board, "GP22 [1]", [pico])[0].page, 4);
});
test("reingestion and board isolation survive a foreign vector hit", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("backend/migrations/0002_search.sql", "utf8"));
  const env = {
    DB: {
      prepare: (sql) => ({
        bind: (...args) => ({
          run: () => db.prepare(sql).run(...args),
          all: () => ({ results: db.prepare(sql).all(...args) }),
        }),
      }),
      batch: (qs) => qs.map((q) => q.run()),
    },
    VECTORS: { query: () => ({ matches: [maker, pico] }) },
  };
  for (let i = 0; i < 2; i++) await ingest(env, [maker, pico], true);
  assert.equal(db.prepare("select count(*) n from search").get().n, 2);
  const rows = await retrieve(env, pico.board, 'buzzer OR "GP22"', {
    embed: async () => [[]],
  });
  assert.deepEqual(
    rows.map((x) => x.id),
    ["p"],
  );
});
test("monthly spending policy fails closed", async () => {
  const ai = new OpenRouter({});
  for (const limit_reset of ["daily", "monthly"]) {
    ai.request = async () => ({
      data: { limit: 1, limit_remaining: 1, limit_reset },
    });
    if (limit_reset === "daily") await assert.rejects(ai.budget());
    else await ai.budget();
  }
});
