import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Hono } from "hono";
import { chatRoute } from "../backend/src/routes/chat.ts";

test("gateway checks Turnstile before atomically reserving both quotas", async () => {
  const original = globalThis.fetch;
  const database = new DatabaseSync(":memory:");
  database.exec(readFileSync("backend/migrations/0001_quota.sql", "utf8"));
  const origin = "https://kb.example";
  let answered = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("siteverify")) {
      const token = init.body.get("response");
      return Response.json({
        success: token !== "invalid",
        action: "chat",
        hostname: token === "wrong-domain" ? "different.example" : "kb.example",
      });
    }
    throw Error("Unexpected network call");
  };
  const worker = new Hono();
  worker.post(
    "/api/chat",
    chatRoute(async () => ({
      async ask(board, question, history) {
        assert.equal(board, "maker-esp32");
        assert.equal(question, "Buzzer GPIO?");
        assert.deepEqual(history, []);
        answered++;
        return '{"type":"done"}\n';
      },
    })),
  );
  const env = {
    QUOTA_SECRET: "offline-test-quota-hmac",
    TURNSTILE_SECRET: "test-widget-secret",
    DB: {
      prepare: (query) => ({
        bind: (day, visitor) => ({
          run: async () => {
            const named = query
              .replaceAll("?1", ":day")
              .replaceAll("?2", ":visitor");
            return { meta: database.prepare(named).run({ day, visitor }) };
          },
        }),
      }),
    },
  };
  const chat = (
    token,
    ip = "192.0.2.1",
    requestOrigin = origin,
    question = "Buzzer GPIO?",
  ) =>
    worker.fetch(
      new Request(origin + "/api/chat", {
        method: "POST",
        headers: {
          origin: requestOrigin,
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
        },
        body: JSON.stringify({ question, token }),
      }),
      env,
    );
  try {
    for (const token of ["", "invalid", "wrong-domain"])
      assert.equal((await chat(token)).status, 403);
    assert.equal(
      (await chat("valid", undefined, "https://different.example")).status,
      403,
    );
    assert.equal(
      (await chat("valid", undefined, origin, "x".repeat(2001))).status,
      400,
    );
    assert.equal(answered, 0);
    const burst = await Promise.all(
      Array.from({ length: 15 }, () => chat("valid")),
    );
    assert.equal(
      burst.filter((response) => response.status === 200).length,
      10,
    );
    assert.equal(burst.filter((response) => response.status === 429).length, 5);
    const globalBurst = await Promise.all(
      Array.from({ length: 95 }, (_, i) => chat("valid", "192.0.2." + (i + 2))),
    );
    assert.equal(
      globalBurst.filter((response) => response.status === 200).length,
      90,
    );
    assert.equal(
      globalBurst.filter((response) => response.status === 429).length,
      5,
    );
    assert.equal(answered, 100);
  } finally {
    globalThis.fetch = original;
    database.close();
  }
});
