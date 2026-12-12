import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { OpenRouter } from "../agent/src/providers/openrouter.ts";

const env = process.env;
const keys = [
  "TURNSTILE_SECRET",
  "TURNSTILE_SITE_KEY",
  "QUOTA_SECRET",
  "OPENROUTER_API_KEY",
];
const missing = [
  ...keys,
  "D1_DATABASE_ID",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
].filter(key => !env[key]?.trim());
if (missing.length) throw Error("Missing " + missing.join(", "));
const config = JSON.parse(readFileSync("backend/wrangler.jsonc"));
const db = config.d1_databases[0];
if (
  !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(env.D1_DATABASE_ID) ||
  env.D1_DATABASE_ID === db.database_id
)
  throw Error("Set D1_DATABASE_ID to the staging database UUID");
db.database_id = env.D1_DATABASE_ID;
const report = JSON.parse(readFileSync("agent/eval/reports/live.json"));
if (!report.passed || report.questions !== 90)
  throw Error("Local evaluation did not pass");
await new OpenRouter(env).budget();
const id = crypto.randomUUID();
const file = `backend/.staging-${id}.json`;
const secrets = `.build/staging-secrets-${id}.json`;
const run = (...args) =>
  execFileSync("node_modules/.bin/wrangler", [...args, "-c", file], {
    stdio: "inherit",
  });
try {
  writeFileSync(file, JSON.stringify(config), { flag: "wx" });
  writeFileSync(
    secrets,
    JSON.stringify(Object.fromEntries(keys.map((k) => [k, env[k]]))),
    { mode: 0o600, flag: "wx" },
  );
  run("deploy", "--dry-run", "--outdir", ".build/agent-worker");
  run("d1", "migrations", "apply", "DB", "--remote");
  execFileSync("sh", ["scripts/stage-r2.sh", "--remote"], { stdio: "inherit" });
  run("deploy", "--secrets-file", secrets);
  run("workflows", "trigger", config.workflows[0].name);
} finally {
  rmSync(secrets, { force: true });
  rmSync(file, { force: true });
}
