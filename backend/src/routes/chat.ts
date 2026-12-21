import type { Context } from "hono";
import type { Bindings } from "../index.ts";
import { boards, type Board } from "../../../agent/src/config.ts";
import { readChat, reserve, verify } from "../middleware/visitor.js";
export function chatRoute(
  getAgent: (
    env: Bindings,
  ) => Promise<{
    ask(board: Board | null, question: string, history: string[]): Promise<string>;
  }>,
) {
  return async (c: Context<{ Bindings: Bindings }>) => {
    const env = c.env,
      url = new URL(c.req.url),
      ip = c.req.header("CF-Connecting-IP");
    if (c.req.header("origin") !== url.origin)
      return c.json({ detail: "Invalid origin" }, 403);
    const input = await readChat(c.req.raw);
    if (input.response) return input.response;
    const board = input.board ?? null;
    if (board !== null && (typeof board !== "string" || !Object.hasOwn(boards, board)))
      return c.json({ detail: "Unknown board" }, 400);
    if (!env.TURNSTILE_SECRET || !env.QUOTA_SECRET || !ip)
      return c.json({ detail: "Verification unavailable" }, 503);
    if (!(await verify(input.token, ip, env, url.hostname)))
      return c.json({ detail: "Verification failed" }, 403);
    if (!(await reserve(env, ip)))
      return c.json({ detail: "Daily quota reached" }, 429);
    const agent = await getAgent(env);
    const events = await agent.ask(
      board as Board | null,
      input.question,
      input.history,
    );
    return new Response(events, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
      },
    });
  };
}
