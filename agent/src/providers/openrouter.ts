import type { Env } from "../config.ts";
export function normalize(v: number[], n = 1536) {
  if (
    n !== 1536 ||
    !Array.isArray(v) ||
    ![1536, 2560].includes(v.length) ||
    !v.every(Number.isFinite)
  )
    throw Error("Invalid embedding");
  const a = v.slice(0, n),
    norm = Math.hypot(...a);
  if (!norm || !Number.isFinite(norm)) throw Error("Invalid norm");
  return a.map((x) => x / norm);
}
export class OpenRouter {
  env: Env;
  constructor(env: Env) {
    this.env = env;
  }
  async request(path: string, body?: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch("https://openrouter.ai/api/v1/" + path, {
        headers: {
          Authorization: "Bearer " + this.env.OPENROUTER_API_KEY,
          "Content-Type": "application/json",
        },
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });
      if (r.ok) {
        const data: any = await r.json();
        if (body)
          await this.env.DB.prepare(
            "INSERT INTO usage(model,tokens,cost) VALUES(?,?,?)",
          )
            .bind(
              body.model,
              data.usage?.total_tokens ?? 0,
              data.usage?.cost ?? null,
            )
            .run();
        return data;
      }
      if (attempt >= 2 || (r.status !== 429 && r.status < 500))
        throw Error("OpenRouter " + r.status);
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
  async budget() {
    const { data } = await this.request("key");
    if (!(
      data.limit > 0 &&
      data.limit <= 2 &&
      data.limit_reset === "monthly" &&
      data.limit_remaining > 0
    ))
      throw Error("Dedicated monthly key capped at USD 2 required");
  }
  async embed(input: string[]) {
    const {
      DB,
      OPENROUTER_EMBEDDING_MODEL: model,
      OPENROUTER_EMBEDDING_DIMENSIONS: size,
    } = this.env;
    const dimensions = Number(size);
    const hashes = await Promise.all(
      input.map(async (s) =>
        Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(JSON.stringify([model, size, s])),
            ),
          ),
        ).join("-"),
      ),
    );
    const vectors = await Promise.all(
      hashes.map(async (h) => {
        const v = await DB.prepare("SELECT vector FROM embeddings WHERE hash=?")
          .bind(h)
          .first<string>("vector");
        return v ? normalize(JSON.parse(v), dimensions) : null;
      }),
    );
    const missing = input.map((_, i) => i).filter((i) => !vectors[i]);
    if (missing.length) {
      const { data } = await this.request("embeddings", {
        model,
        dimensions,
        input: missing.map((i) => input[i]),
      });
      data.sort((a: any, b: any) => a.index - b.index);
      if (data.length !== missing.length) throw Error("Incomplete embeddings");
      await DB.batch(
        missing.map((i, j) => {
          if (data[j].index !== j) throw Error("Embedding order");
          vectors[i] = normalize(data[j].embedding, dimensions);
          return DB.prepare(
            "INSERT OR IGNORE INTO embeddings VALUES(?,?)",
          ).bind(hashes[i], JSON.stringify(vectors[i]));
        }),
      );
    }
    return vectors as number[][];
  }
  async chat(model: string, system: string, input: unknown) {
    const result = await this.request("chat/completions", {
      model,
      temperature: 0,
      max_tokens: 900,
      reasoning: { enabled: false },
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify(input) },
      ],
    });
    return JSON.parse(result.choices[0].message.content);
  }
}
