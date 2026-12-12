# Two-board staging Worker

The Python index remains available for local comparison. The staging Worker has a separate name and storage. It serves the same frontend. Board selection appears only when the staging configuration advertises both boards.

```mermaid
flowchart LR
  UI[Board selector and PDF viewer] --> H[Hono and visitor verification]
  H --> A[CytronAgent]
  A --> R[Board-filtered retrieval]
  R --> D[(D1 FTS5 and entity links)]
  R --> V[(Vectorize board namespaces)]
  R --> O[OpenRouter]
  A --> O
  O --> Q[Qwen3 Embedding 4B]
  O --> M[DeepSeek Flash reranking and generation]
  A --> C[Citation and pin checks]
  C --> UI
  B[(R2 PDFs and extracted corpus)] --> W[Ingestion workflow]
  B --> UI
  W --> D
  W --> V
  W --> O
  E[RAGAS and judge] --> R
  E --> O
```

## Prepare the corpus

Use the Python 3.14 environment from the baseline instructions, including the evaluation requirements, and Node 24 or newer. Run from the repository root.

```sh
npm ci
npm run stage
.venv/bin/python -m backend.build --extract-only
.venv/bin/python scripts/corpus.py .build/index.sqlite
sh scripts/stage-r2.sh --local
npx wrangler d1 migrations apply DB --local -c backend/wrangler.jsonc
npx tsc
node --test agent/tests/*.mjs tests/worker.test.js
npx wrangler deploy --dry-run -c backend/wrangler.jsonc --outdir .build/agent-worker
```

The packaging step reads Maker ESP32 chunks from SQLite and extracts Robo Pico pages locally. The workflow reads the resulting R2 corpus.json and upserts vectors, chunks and board-to-entity links. The original PDFs are served from R2. PNG diagrams are available as source assets. Their pixels are not embedded. Use a fresh index and database when removing pages or changing embedding models, since incremental upserts do not prune obsolete IDs.

The [Robo Pico product page](https://www.cytron.io/p-robo-pico) provided the [datasheet](https://docs.google.com/document/d/1X67yKga7m5pugBcogww6pyR2YHXwRJL79_nNDLTYcKU/edit), feature and battery diagrams and pinout. CircuitPython.pdf is a text export of the [14 linked lessons](https://www.cytron.io/tutorial/getting-started-with-robo-pico-using-circuitpython), one per PDF page in series order. Each page links to the original lesson. Source material belongs to Cytron Technologies.

## Evaluate

Run `.venv/bin/python agent/eval/evaluate.py --live` after exporting a dedicated OPENROUTER_API_KEY with a positive remaining monthly limit capped at USD 2. The live run uses OpenRouter with local SQLite FTS5, the same entity links and exact cosine search in place of remote Vectorize. Without --live the command runs only FTS and graph diagnostics and exits nonzero to prevent acceptance. Local inputs and detailed responses stay under .build. Aggregate reports live in agent/eval/reports.

The first 60 questions retain the Maker benchmark ordering. The next 30 use Robo Pico datasheet pages and C-prefixed CircuitPython lesson pages. Even-numbered examples within each board and category are held out. RAGAS measures evidence groups covered within the top five passages on answerable held-out questions. Slash-separated pages are alternatives. Plus-separated groups are required together. The answer judge sees expected facts and cited passages. Citation validity is the fraction of cited answers whose citations all passed. The judge separately checks pin substitutions and correctness. Unanswered questions and incorrect answers are reported independently.

With the original .build/live.sqlite and matching 60-row .build/q.npy query snapshot present, evaluation also compares full and truncated vectors over the same 189 Maker chunks. Both scored 82% on vector-only held-out recall. The hybrid run reached 92% and 100% for Maker and Robo respectively. The final run missed the adafruit_ntp import on question 86. The two runs together used USD 0.1526 in reported inference costs. Only these local runs used the approved daily-key exception. The Worker still requires the monthly cap.

## Staging deployment

Use a Cloudflare account with existing access to D1, R2, Vectorize, Workers, Durable Objects and Workflows. The staging resources must match the names in backend/wrangler.jsonc. Create cytron-search-staging in D1, cytron-documents-staging in R2 and cytron-search-staging in Vectorize with 1,536 dimensions and cosine distance. Leave the committed D1 placeholder unchanged. The deployment script supplies the actual ID in a temporary config.

Configure the GitHub staging environment with variables CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID and TURNSTILE_SITE_KEY and secrets CLOUDFLARE_API_TOKEN, TURNSTILE_SECRET, QUOTA_SECRET and OPENROUTER_API_KEY. Manually run **Deploy Cloudflare staging** on main. Alternatively, after preparing the corpus locally, put these settings in the ignored .env and run `node --env-file=.env scripts/deploy.mjs`.

The script checks the local benchmark report and monthly budget before uploading. It applies D1 migrations, stages R2, deploys the Worker with its secrets and starts the ingestion workflow. A successful deployment command only confirms that ingestion started.

Use a Turnstile site configured for the staging hostname and a random quota secret. Wait for the workflow and vector writes to complete. Verify the board selector, source previews, quota enforcement and remote retrieval before considering any cutover. The local report covers SQLite and exact cosine search. Test the deployed bindings separately.
