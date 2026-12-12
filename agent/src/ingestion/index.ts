import type { Chunk, Env } from "../config.ts";
import { entities } from "../knowledge/entities.ts";
import { OpenRouter } from "../providers/openrouter.ts";
export async function ingest(env: Env, chunks: Chunk[], offline = false) {
  const { DB, VECTORS } = env;
  const ai = new OpenRouter(env);
  if (!offline) {
    await ai.budget();
    const vectors = await ai.embed(chunks.map((c) => c.title + "\n" + c.body));
    await VECTORS.upsert(
      chunks.map((c, i) => ({
        id: c.id,
        namespace: c.board,
        values: vectors[i],
      })),
    );
  }
  await DB.batch(
    chunks.flatMap((c) => [
      DB.prepare(
        "INSERT INTO chunks VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pdf=excluded.pdf,page=excluded.page,total=excluded.total,title=excluded.title,url=excluded.url,body=excluded.body",
      ).bind(c.id, c.board, c.pdf, c.page, c.total, c.title, c.url, c.body),
      DB.prepare("DELETE FROM edges WHERE chunk=?").bind(c.id),
      ...entities(c.title + " " + c.body).map((e) =>
        DB.prepare("INSERT INTO edges VALUES(?,?,?)").bind(c.board, e, c.id),
      ),
    ]),
  );
}
