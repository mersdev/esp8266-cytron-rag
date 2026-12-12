import { Agent } from "agents";
import type { Board, Env } from "./config.ts";
import { answer } from "./generation/answer.ts";
export class CytronAgent extends Agent<Env> {
  async ask(board: Board, question: string, history: string[]) {
    const {
      answer: text,
      citations,
      supported,
    } = await answer(this.env, board, question, history);
    return [
      { type: "sources", citations, supported },
      { type: "delta", text },
      { type: "done" },
    ]
      .map((x) => JSON.stringify(x) + "\n")
      .join("");
  }
}
