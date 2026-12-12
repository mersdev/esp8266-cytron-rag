import report from "../../agent/eval/reports/live.json";
import { Hono } from "hono";
import { getAgentByName } from "agents";
import { CytronAgent } from "../../agent/src/cytron-agent.ts";
import { boards, type Env, type Board } from "../../agent/src/config.ts";
import { readChat, reserve, verify } from "./middleware/visitor.js";
import { library } from "./routes/library.ts";
export { CytronAgent };
export { Ingestion } from "./workflows/ingestion.ts";
type Bindings = Env & {
  CYTRON: DurableObjectNamespace<CytronAgent>;
  ASSETS: Fetcher;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET: string;
  QUOTA_SECRET: string;
};
const app = new Hono<{ Bindings: Bindings }>();
app.get("/api/config", (c) =>
  c.json({ sitekey: c.env.TURNSTILE_SITE_KEY, boards }),
);
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/evaluation", (c) => c.json(report));
app.get("/api/:path{documents|knowledge|graph}", async (c) =>
  c.json(await library(c.env.DB, c.req.param("path"))),
);
app.get("/data/*", async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice(6));
  if (
    key !== "Maker-ESP32-Bundle.pdf" &&
    !/^(maker-esp32|robo-pico)\/[\w.-]+\.(pdf|png)$/.test(key)
  )
    return c.notFound();
  const file = await c.env.DOCUMENTS.get(
    key === "Maker-ESP32-Bundle.pdf" ? "maker-esp32/" + key : key,
  );
  return file
    ? new Response(file.body, {
        headers: {
          "Content-Type": key.endsWith(".pdf")
            ? "application/pdf"
            : "image/png",
        },
      })
    : c.notFound();
});
app.post("/api/chat", async (c) => {
  const env = c.env,
    url = new URL(c.req.url),
    ip = c.req.header("CF-Connecting-IP");
  if (c.req.header("origin") !== url.origin)
    return c.json({ detail: "Invalid origin" }, 403);
  const input = await readChat(c.req.raw);
  if (input.response) return input.response;
  const board = input.board ?? "maker-esp32";
  if (typeof board !== "string" || !Object.hasOwn(boards, board))
    return c.json({ detail: "Unknown board" }, 400);
  if (!env.TURNSTILE_SECRET || !env.QUOTA_SECRET || !ip)
    return c.json({ detail: "Verification unavailable" }, 503);
  if (!(await verify(input.token, ip, env, url.hostname)))
    return c.json({ detail: "Verification failed" }, 403);
  if (!(await reserve(env, ip)))
    return c.json({ detail: "Daily quota reached" }, 429);
  const agent = await getAgentByName(env.CYTRON, "cytron");
  const events = await agent.ask(board as Board, input.question, input.history);
  return new Response(events, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
    },
  });
});
app.onError((_, c) =>
  c.json({ detail: "Service temporarily unavailable" }, 503),
);
export default {
  fetch: app.fetch,
  async scheduled(_: ScheduledController, env: Bindings) {
    await env.DB.prepare(
      "DELETE FROM requests WHERE day < date('now','-1 day')",
    ).run();
  },
};
