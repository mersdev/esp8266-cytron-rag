const endpoints = new Set(["/api/documents", "/api/knowledge", "/api/graph", "/api/health"]);
import {readChat, verify, reserve, json, headers} from "../../backend/src/middleware/visitor.js";

async function proxy(path, env, question) {
  const request = {
    redirect: "manual",
    headers: { "X-Cytron-Gateway": env.GATEWAY_SECRET },
    signal: AbortSignal.timeout(115000),
  };
  if (question) {
    request.method = "POST";
    request.headers["Content-Type"] = "application/json";
    request.body = JSON.stringify(question);
  }
  const response = await fetch(new URL(path, env.BACKEND_URL), request);
  if (response.status >= 500 || response.status >= 300 && response.status < 400) {
    return json({ detail: "The service is waking up or busy. Try again shortly." }, 503, { "Retry-After": "15" });
  }
  const type = response.headers.get("Content-Type") || "";
  if (!type.startsWith("application/json") && !type.startsWith("application/x-ndjson")) {
    return json({ detail: "The knowledge service is waking up. Try again shortly." }, 503, { "Retry-After": "15" });
  }
  return new Response(response.body, { status: response.status, headers: { ...headers, "Content-Type": type } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (request.method === "GET") {
        if (path === "/api/config") return json({ sitekey: env.TURNSTILE_SITE_KEY || "" });
        if (path === "/api/evaluation") return env.ASSETS.fetch(new URL("/evaluation.json", url));
        if (endpoints.has(path)) return await proxy(path, env);
      }
      if (path !== "/api/chat") return json({ detail: "Unknown endpoint" }, 404);
      if (request.method !== "POST") return json({ detail: "Method not allowed" }, 405, { Allow: "POST" });
      if (request.headers.get("origin") !== url.origin) return json({ detail: "Invalid origin" }, 403);
      const input = await readChat(request);
      if (input.response) return input.response;
      const ip = request.headers.get("CF-Connecting-IP");
      if (!ip || !env.TURNSTILE_SECRET || !env.QUOTA_SECRET || !env.GATEWAY_SECRET || !env.BACKEND_URL) {
        return json({ detail: "Generation is unavailable" }, 503);
      }
      if (!await verify(input.token, ip, env, url.hostname)) {
        return json({ detail: "Visitor verification expired or failed. Try again." }, 403);
      }
      if (!await reserve(env, ip)) {
        const tomorrow = new Date();
        tomorrow.setUTCHours(24, 0, 0, 0);
        const seconds = Math.ceil((tomorrow - Date.now()) / 1000);
        return json({ detail: "The daily question limit has been reached. Quotas reset at midnight UTC." },
          429, { "Retry-After": String(seconds) });
      }
      return await proxy(path, env, { question: input.question, history: input.history });
    } catch {
      return json({ detail: "The knowledge service is temporarily unavailable." }, 503, { "Retry-After": "15" });
    }
  },

  async scheduled(_event, env) {
    await env.DB.prepare("DELETE FROM requests WHERE day < date('now', '-1 day')").run();
  },
};
