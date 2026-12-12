import report from "../../agent/eval/reports/live.json";
import { Hono } from "hono";
import { getAgentByName } from "agents";
import { CytronAgent } from "../../agent/src/cytron-agent.ts";
import { boards, type Env } from "../../agent/src/config.ts";
import { chatRoute } from "./routes/chat.ts";
import { library } from "./routes/library.ts";
export { CytronAgent };
export { Ingestion } from "./workflows/ingestion.ts";
export type Bindings = Env & {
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
app.post(
  "/api/chat",
  chatRoute((env) => getAgentByName(env.CYTRON, "cytron")),
);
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
