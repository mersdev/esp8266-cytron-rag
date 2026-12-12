import { readFile, writeFile } from "node:fs/promises";

const keys = ["BACKEND_URL", "D1_DATABASE_ID", "PUBLIC_URL", "TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET", "GATEWAY_SECRET", "QUOTA_SECRET"];
for (const key of keys) {
  if (!process.env[key]) throw new Error("Missing deployment setting " + key);
}
for (const key of ["BACKEND_URL", "PUBLIC_URL"]) {
  const url = new URL(process.env[key]);
  if (url.protocol !== "https:" || url.origin !== process.env[key]) {
    throw new Error(key + " must be an HTTPS origin with no trailing slash");
  }
}
if (!/^[a-f0-9-]{36}$/i.test(process.env.D1_DATABASE_ID)) throw new Error("Invalid D1 database ID");
if (["GATEWAY_SECRET", "QUOTA_SECRET"].some(key => process.env[key].length < 32)) {
  throw new Error("Gateway and quota secrets must each contain at least 32 characters");
}
const settings = JSON.parse(await readFile("worker/wrangler.jsonc", "utf8"));
settings.d1_databases[0].database_id = process.env.D1_DATABASE_ID;
settings.vars = { BACKEND_URL: process.env.BACKEND_URL, TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY };
await writeFile("worker/release.json", JSON.stringify(settings));
const secrets = Object.fromEntries(keys.slice(-3).map(key => [key, process.env[key]]));
await writeFile(".build/worker-secrets.json", JSON.stringify(secrets), { mode: 0o600 });
