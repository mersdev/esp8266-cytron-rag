import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker/src/index.js";

test("gateway checks Turnstile before atomically reserving both quotas", async () => {
  const original = globalThis.fetch;
  const database = new DatabaseSync(":memory:");
  database.exec(readFileSync("worker/migrations/0001_quota.sql", "utf8"));
  const origin = "https://kb.example";
  let proxied = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("siteverify")) {
      const token = init.body.get("response");
      return Response.json({ success: token !== "invalid", action: "chat",
        hostname: token === "wrong-domain" ? "different.example" : "kb.example" });
    }
    assert.equal(String(url), "https://render.example/api/chat");
    assert.equal(init.headers["X-Cytron-Gateway"], "test-gateway");
    assert.equal(JSON.parse(init.body).token, undefined);
    proxied++;
    return new Response('{"type":"done"}\n', { headers: { "Content-Type": "application/x-ndjson" } });
  };
  const env = {
    BACKEND_URL: "https://render.example", GATEWAY_SECRET: "test-gateway",
    QUOTA_SECRET: "offline-test-quota-hmac", TURNSTILE_SECRET: "test-widget-secret",
    DB: { prepare: query => ({ bind: (day, visitor) => ({
      run: async () => {
        const named = query.replaceAll("?1", ":day").replaceAll("?2", ":visitor");
        return { meta: database.prepare(named).run({ day, visitor }) };
      },
    }) }) },
  };
  const chat = (token, ip = "192.0.2.1", requestOrigin = origin, question = "Buzzer GPIO?") => worker.fetch(
    new Request(origin + "/api/chat", {
      method: "POST",
      headers: { origin: requestOrigin, "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: JSON.stringify({ question, token }),
    }), env,
  );
  try {
    for (const token of ["", "invalid", "wrong-domain"]) assert.equal((await chat(token)).status, 403);
    assert.equal((await chat("valid", undefined, "https://different.example")).status, 403);
    assert.equal((await chat("valid", undefined, origin, "x".repeat(2001))).status, 400);
    assert.equal(proxied, 0);
    const burst = await Promise.all(Array.from({ length: 15 }, () => chat("valid")));
    assert.equal(burst.filter(response => response.status === 200).length, 10);
    assert.equal(burst.filter(response => response.status === 429).length, 5);
    const globalBurst = await Promise.all(Array.from({ length: 95 }, (_, i) => chat("valid", "192.0.2." + (i + 2))));
    assert.equal(globalBurst.filter(response => response.status === 200).length, 90);
    assert.equal(globalBurst.filter(response => response.status === 429).length, 5);
    assert.equal(proxied, 100);
  } finally {
    globalThis.fetch = original;
    database.close();
  }
});
