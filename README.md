# Cytron Knowledge Base

The [Cloudflare staging architecture and runbook](docs/cloudflare-agent.md) covers the single TypeScript agent, Maker ESP32 and Robo Pico sources, and the [90-question evaluation](agent/eval/reports/live.json). Production remains on the Python baseline.

## Python comparison baseline

Search the 14 tutorials in the 153-page Maker ESP32 bundle. The web app provides grounded chat, exact PDF page previews, a tutorial and wiki library, a graph with source evidence, and an evaluation dashboard.

Google ADK runs the indexing, knowledge compilation, retrieval, answering, verification and evaluation steps. SQLite stores the corpus and FTS5 index, and NumPy searches the normalized vectors in memory. Cloudflare serves the browser app and PDF and protects the Render API. OpenRouter provides Qwen3 embeddings and DeepSeek generation.

## Follow a question through the code

[Interactive diagram](docs/diagrams/cytron.html) · [Live benchmark results](benchmark/live-results.json) · [Reviewed questions](benchmark/questions.csv)

| Stage | Start here | What to look for |
| --- | --- | --- |
| 1 · Send | [browser](frontend/assets/app.js) → [Worker](worker/src/index.js) | Find `/api/chat` to see how the browser sends a question and the deployed Worker checks it. |
| 2 · Handle | [api.py](backend/api.py) → [agents.py](backend/chat/agents.py) | Follow `chat()` into `answer()`. The agent verifies citation numbers before streaming. |
| 3 · Search | [retrieval.py](backend/chat/retrieval.py) → [reranking.py](backend/chat/reranking.py) | Combine keyword and vector ranks, add graph hits and same-page siblings, then choose up to six distinct pages. |
| 4 · Build | [data](data/) → [build.py](backend/build.py) → [ingestion.py](backend/indexing/ingestion.py) | Extract PDF pages, split overlapping chunks, cache embeddings and index stemmed text. |
| 5 · Connect | [ontology.py](backend/indexing/ontology.py) → [knowledge.py](backend/indexing/knowledge.py) | Resolve aliases, compile relationships and verify every supporting quote before replacing the index. |
| 6 · Measure | [runner.py](backend/evaluation/runner.py) → [ragas_metrics.py](backend/evaluation/ragas_metrics.py) | Compare ranked pages with the reviewed evidence and judge answer quality separately. |
| 7 · Check | [tests](tests/) · [scripts](scripts/) · [workflows](.github/workflows/) | Read the regression tests, then inspect how CI stages and releases the app. |

For example, asking which GPIO drives the buzzer starts with a keyword lookup and an embedding search. Reciprocal rank fusion combines the two lists. In reranked mode, up to 24 seed pages compete with graph matches and sibling chunks, capped at 32 passages. The model orders passage IDs. If it returns invalid IDs, the original ranking supplies the fallback. Each citation opens the original PDF page.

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

For live local generation, export a **fresh** dedicated `OPENROUTER_API_KEY` in your shell. Create it with a monthly spending cap of **USD 2**. This budget covers ingestion, evaluation, and any runtime that uses the same key.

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
- The [recorded diagnostic run](benchmark/live-results.json) used live embeddings, reranking, answers and same-model grading. It compares retrieval for both modes and grades only reranked answers. It does not authorize a release. The release workflow also compares baseline answers and checks the monthly key limit.
- Design references include [NVIDIA Auto Ontology](https://github.com/NVIDIA/auto-ontology) for term reconciliation, [Helix Foundry](https://github.com/HelixDB/helix-foundry) for source tracing and load validation, and [WeKnora](https://github.com/Tencent/WeKnora) for hybrid retrieval, reranking and parent-child context. Here the physical PDF page is the parent, and its chunks retain their own citation IDs.
- A chat stream sends status and heartbeat events while retrieval and generation run. It publishes the answer and PDF citations after citation validation. Requests use the current question and up to four prior questions from the browser session.

## Configure the first private release

1. Revoke the exposed OpenRouter and Cloudflare credentials. The local `.env` was preserved when its tracked copy was removed. Replace the values locally, then store the new credentials in provider settings and GitHub Secrets. Keep the GitHub repository and the GHCR package private. Git history still contains the revoked values. The workflow scans current tracked files on pushes and pull requests. [GitHub credential remediation](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
2. Add the rotated dedicated OpenRouter key as GitHub Actions secret `OPENROUTER_API_KEY`. Run **Build and release knowledge base** on `main` in **publish** mode. It runs offline checks, builds the live index, evaluates it and publishes the private image only if every gate passes. Use the immutable digest in the **backend-image** artifact.
3. Create an **Existing Image** web service on Render Free in Singapore with default image `ghcr.io/mersdev/esp8266-cytron-rag` and the published digest. Attach a GitHub registry credential with private package read access. Add Render environment secrets `OPENROUTER_API_KEY` and `GATEWAY_SECRET`. Set its health check to `/ready`. Save the deploy hook in GitHub as `RENDER_DEPLOY_HOOK`. [Render image-based deploys](https://render.com/docs/deploying-an-image), [Render Free limits](https://render.com/docs/free)
4. In Cloudflare, create D1 database `cytron-quotas` and a Turnstile widget for the intended Worker hostname. Give the rotated GitHub deploy token access to the account’s Worker and D1 resources. The release applies the quota migration and installs Worker secrets. [Turnstile setup](https://developers.cloudflare.com/turnstile/get-started/), [D1 pricing and limits](https://developers.cloudflare.com/d1/platform/pricing/)
5. Add the remaining GitHub settings from the table. Trigger **release** on `main`. Check the smoke-test results and one interactive cited answer with Turnstile. Once verified, set `CYTRON_RELEASE_ENABLED=true` to release automatically following successful push checks. **Evaluate** mode builds and reports without publishing, and a failed gate leaves the report in the workflow artifacts.

| GitHub Actions variables | Value |
|---|---|
| `RENDER_URL` | Render HTTPS service origin with no trailing slash |
| `CYTRON_PUBLIC_URL` | Worker HTTPS origin with no trailing slash |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID |
| `D1_DATABASE_ID` | ID of `cytron-quotas` |
| `TURNSTILE_SITE_KEY` | Public widget site key |
| `CYTRON_RELEASE_ENABLED` | `true` after successful production verification |

| GitHub Actions secrets | Value |
|---|---|
| `OPENROUTER_API_KEY` | Dedicated inference key capped at USD 2 monthly |
| `CLOUDFLARE_API_TOKEN` | Rotated, scoped Worker and D1 deployment token |
| `RENDER_DEPLOY_HOOK` | Render service deploy hook URL |
| `TURNSTILE_SECRET` | Private widget key |
| `GATEWAY_SECRET` | Random shared secret at least 32 characters, also set in Render |
| `QUOTA_SECRET` | Separate random secret at least 32 characters for visitor HMACs |

## Troubleshooting and rollback

- **Cold start.** The public client shows a wake-up state while waiting. Try the Worker’s `/api/health` to confirm index, selected retrieval mode and deployed commit. Before serving traffic, CI verifies the expected Render index and commit. A direct unauthenticated Render request to `/api/documents` must return 401.
- **Quota or challenge.** The gateway verifies the Turnstile hostname and action and then uses one D1 write to reserve both limits. It allows 10 questions per visitor and 100 total each UTC day. Reservations count attempts including backend failures. An exhausted quota returns 429 with the reset delay, and old visitor HMAC records are removed on a daily schedule. Production smoke checks exercise rejection without a token. Exercise quota exhaustion with a separate test Worker and D1 database so it does not consume public quota.
- **Quality gate.** Inspect the evaluation artifact, then check the cited pages and extraction flags before changing prompts, ontology or retrieval. An offline keyword report cannot qualify an image. The dashboard shows judged metrics separately and reports OpenRouter usage when available.
- **Rollback.** Use the previous **successful-release** artifact to redeploy the matching Render digest via its deploy hook and roll back to the corresponding Worker version in Cloudflare. Keep those GHCR digests and Worker deployments available. Confirm the previous commit on `/api/health` and `/api/evaluation`, and open a citation. Avoid rolling back the shared D1 migration for an application rollback. [Cloudflare rollback](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)
- **Resource checks.** The backend uses one process, two concurrent generation slots and a read-only packaged index. The asset stage rejects PDFs over 25 MiB. Use provider dashboards to verify CPU, memory, request counts, D1 usage, service hours and inference spend on the deployed service. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
