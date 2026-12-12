export const boards = {
  "maker-esp32": "Maker ESP32",
  "robo-pico": "Robo Pico",
};
export type Board = keyof typeof boards;
export type Chunk = {
  id: string;
  board: Board;
  pdf: string;
  title: string;
  page: number;
  total: number;
  url: string;
  body: string;
};
export type Env = {
  DB: D1Database;
  VECTORS: VectorizeIndex;
  DOCUMENTS: R2Bucket;
  OPENROUTER_API_KEY: string;
  OPENROUTER_MODEL: string;
  OPENROUTER_EMBEDDING_MODEL: string;
  OPENROUTER_EMBEDDING_DIMENSIONS: string;
  OPENROUTER_RERANK_MODEL: string;
  OPENROUTER_JUDGE_MODEL: string;
};
