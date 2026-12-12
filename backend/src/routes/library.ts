import { boards, type Chunk } from "../../../agent/src/config.ts";
export async function library(db: D1Database, path: string) {
  const rows = (
    await db.prepare("SELECT * FROM chunks ORDER BY pdf,page").all<Chunk>()
  ).results;
  const docs = new Map(),
    articles = new Map(),
    nodes = new Map(),
    edges = new Map();
  for (const c of rows) {
    const key = c.pdf + ":" + c.title;
    const { body, ...source } = c;
    const ref = { ...source, document: key, quote: body.slice(0, 280) };
    if (!docs.has(key))
      docs.set(key, {
        ...source,
        id: key,
        start: c.page,
        end: c.page,
        pages: [],
      });
    const doc = docs.get(key);
    if (doc.end !== c.page || !doc.pages.length)
      doc.pages.push({ page: c.page, flags: [] });
    doc.end = c.page;
    if (!articles.has(key))
      articles.set(key, {
        type: boards[c.board],
        label: c.title,
        markdown: ref.quote,
        sources: [ref],
      });
  }
  if (path === "documents")
    return { documents: [...docs.values()], version: "staging" };
  if (path === "knowledge") return { articles: [...articles.values()] };
  const refs = new Map(
    rows.map(({ body, ...c }) => [c.id, { ...c, quote: body.slice(0, 220) }]),
  );
  for (const { board, entity, chunk } of (
    await db
      .prepare("SELECT * FROM edges")
      .all<{ board: Chunk["board"]; entity: string; chunk: string }>()
  ).results) {
    const label = boards[board],
      source = "board:" + label,
      target = board + ":" + entity;
    nodes.set(source, { id: source, label, type: "board" });
    nodes.set(target, { id: target, label: entity, type: "component" });
    if (!edges.has(target))
      edges.set(target, { source, target, relation: "mentions", sources: [] });
    edges.get(target).sources.push(refs.get(chunk));
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}
