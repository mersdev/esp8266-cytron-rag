import { Agent } from "agents";
import type { Board, Env } from "./config.ts";
import { answer } from "./generation/answer.ts";
import { OpenRouter } from "./providers/openrouter.ts";

function topic(text: string) {
  const esp = /esp[ -]?8266|node[ -]?mcu|d1 mini/i.test(text);
  const maker = /esp[ -]?32/i.test(text);
  const pico = /pico|rp2040|rp2350/i.test(text);
  if (esp || (maker && pico)) return "general";
  if (maker) return "maker-esp32";
  if (/robo[ -]?pico/i.test(text)) return "robo-pico";
  if (pico) return "general";
}

export class CytronAgent extends Agent<Env> {
  async ask(board: Board | null, question: string, history: string[]) {
    const target = board ?? topic(question) ?? history.map(topic).reverse().find(Boolean) ?? "general";
    const result = target === "general"
      ? await this.generalAnswer(question, history)
      : await answer(this.env, target, question, history);
    const { answer: text, citations, supported } = result;
    return [
      { type: "sources", citations, supported, general: target === "general" },
      { type: "delta", text },
      { type: "done" },
    ]
      .map((x) => JSON.stringify(x) + "\n")
      .join("");
  }

  private async generalAnswer(question: string, history: string[]) {
    const ai = new OpenRouter(this.env);
    await ai.budget();
    const result = await ai.chat(
      this.env.OPENROUTER_MODEL,
      'Help with ESP8266, Raspberry Pi Pico and related electronics projects. Return JSON {"answer":"..."}. Use earlier questions only for follow-ups. Ask for the exact board or variant when needed. Never substitute ESP32 for ESP8266 or Robo Pico for Raspberry Pi Pico. Do not invent citations or claim to have checked tutorials. For unrelated requests, explain the scope briefly.',
      { question, history },
    );
    if (typeof result.answer !== "string" || !result.answer.trim())
      throw Error("Empty answer");
    return { answer: result.answer, citations: [], supported: false };
  }
}
