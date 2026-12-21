# Cytron Knowledge Base

The [Cloudflare Worker](backend/src/index.ts) serves the frontend and routes verified chat requests to one [CytronAgent](agent/src/cytron-agent.ts). It searches Maker ESP32 and Robo Pico sources with D1 FTS5, board-specific Vectorize namespaces and entity links. OpenRouter handles inference. GitHub stores the source files under `data/`. Wrangler publishes them as static assets and bundles the extracted corpus with the Worker.

- [Architecture, setup and deployment](docs/cloudflare-agent.md)
- [90-question local evaluation](agent/eval/reports/live.json)
- [Cloudflare staging workflow](.github/workflows/release.yml)

## Python comparison baseline

The legacy Python application runs locally for comparison against the 60 Maker ESP32 questions. CI also checks that its container opens the packaged index.

## Run locally

Install Python 3.14, Node.js 24 or later, and Tesseract with English language data.

~~~sh
python3.14 -m venv .venv
. .venv/bin/activate
pip install -r requirements-build.txt -r requirements-eval.txt
npm ci
python -m backend.build --extract-only
python -m backend.evaluation --keyword-only --ragas
npm run stage
CYTRON_LOCAL=1 uvicorn backend.api:app --host 127.0.0.1 --port 8000
~~~

Open `http://127.0.0.1:8000`. Extraction-only mode serves paper previews, the library, wiki, and graph. The keyword-only evaluation writes `.build/evaluation.json` and exits nonzero because a release requires all live gates. The backend reads the index and results at startup, so restart it after rebuilding either. `CYTRON_LOCAL=1` enables direct API access for loopback development.

For live local generation, export a **fresh** dedicated `OPENROUTER_API_KEY` in your shell. Create it with a daily spending cap of **USD 1**. This budget covers ingestion, evaluation, and any runtime that uses the same key.

~~~sh
python -m backend.provider
OMP_THREAD_LIMIT=1 python -m backend.build
python -m backend.evaluation --ragas
npm run stage
CYTRON_LOCAL=1 uvicorn backend.api:app --host 127.0.0.1 --port 8000
~~~

Run `python -m unittest discover -s tests` and `node --test tests/worker.test.js` after building the local index. The tests use local provider doubles and exercise ADK, the read-only API, citation validation, and the quota SQL under concurrent requests.

## Index and evaluation

- Add Maker PDFs under `data/maker-esp32/`. A file without the Cytron section markers is indexed as one tutorial. Each page is catalogued, including front matter or pages that could not be read. The build prints OCR and diagram review counts. The library shows flagged pages per tutorial.
- A chunk stays on its PDF page. Extraction and vectors are cached in `.build/cache/` by source SHA-256 or embedding input hash. The build atomically replaces the index after compilation. Wiki excerpts and graph edges link back to a document ID, physical page number and chunk ID.
- `benchmark/questions.csv` contains 10 reviewed questions in each of six categories. A pipe separates required facts. A plus separates required evidence groups, and a slash allows alternative pages within a group. Even-numbered questions in each category form the held-out split.
- With `--ragas`, the live evaluation compares hybrid answers against reranked answers. The API uses reranking only for a matching, passing report that selects it. Selection requires held-out context recall of at least 90%, retrieval improvement without regression, preserved correctness and the existing quality gates. Without this flag, the challenger is ontology expansion.
- RAGAS compares the first five distinct pages with the reviewed evidence groups. A question with one reference page and five retrieved pages can score 100% recall and only 20% ID precision. The ten unsupported questions count toward refusal accuracy and are excluded from retrieval averages. The model judge is separate from RAGAS and defaults to the generation model.
- The [recorded diagnostic run](benchmark/live-results.json) used live embeddings, reranking, answers and same-model grading. It compares retrieval for both modes and grades only reranked answers. It does not authorize a release. Deployment checks the daily key limit and the 90-question agent report.
- Design references include [NVIDIA Auto Ontology](https://github.com/NVIDIA/auto-ontology) for term reconciliation, [Helix Foundry](https://github.com/HelixDB/helix-foundry) for source tracing and load validation, and [WeKnora](https://github.com/Tencent/WeKnora) for hybrid retrieval, reranking and parent-child context. Here the physical PDF page is the parent, and its chunks retain their own citation IDs.
- A chat stream sends status and heartbeat events while retrieval and generation run. It publishes the answer and PDF citations after citation validation. Requests use the current question and up to four prior questions from the browser session.
