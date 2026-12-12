const endpoints = new Set(["/api/documents", "/api/knowledge", "/api/graph", "/api/health"]);
const JSON_LIMIT = 52 * 1024;
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...headers, ...extra } });
}

async function readChat(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return { response: json({ detail: "Expected application/json" }, 415) };
  }
  const reader = request.body?.getReader();
  if (!reader) return { response: json({ detail: "Missing request body" }, 400) };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > JSON_LIMIT) {
        await reader.cancel();
        return { response: json({ detail: "Request too large" }, 413) };
      }
      text += decoder.decode(value, { stream: true });
    }
    const input = JSON.parse(text + decoder.decode());
    const question = input?.question;
    const history = input?.history ?? [];
    const token = input?.token;
    const valid = value => typeof value === "string" && value.trim() && [...value].length <= 2000;
    if (!valid(question) || !Array.isArray(history) || history.length > 4 || !history.every(valid)) {
      return { response: json({ detail: "Questions must contain 1–2,000 characters." }, 400) };
    }
    if (typeof token !== "string" || !token || token.length > 2048) {
      return { response: json({ detail: "Complete the visitor verification and try again." }, 403) };
    }
    return { question: question.trim(), history: history.map(item => item.trim()), token };
  } catch {
    return { response: json({ detail: "Invalid JSON body" }, 400) };
  } finally {
    reader.releaseLock();
  }
}

async function verify(token, ip, env, hostname) {
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Turnstile unavailable");
  const result = await response.json();
  return result.success === true && result.action === "chat" && result.hostname === hostname;
}

async function reserve(env, ip) {
  const day = new Date().toISOString().slice(0, 10);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.QUOTA_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(day + ":" + ip));
  const visitor = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
  // A single serialized write checks and reserves both limits together.
  const result = await env.DB.prepare(
    `INSERT INTO requests (day, visitor)
     SELECT ?1, ?2
     WHERE (SELECT count(*) FROM requests WHERE day = ?1) < 100
       AND (SELECT count(*) FROM requests WHERE day = ?1 AND visitor = ?2) < 10`
  ).bind(day, visitor).run();
  return result.meta.changes === 1;
}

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
