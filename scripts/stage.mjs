import { cp, lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

const vendor = "frontend/assets/pdfjs";
const pdfjs = "node_modules/pdfjs-dist";
await mkdir(vendor, { recursive: true });
for (const file of ["pdf.mjs", "pdf.worker.mjs"]) {
  await cp(join(pdfjs, "build", file), join(vendor, file));
}
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  await cp(join(pdfjs, dir), join(vendor, dir), { recursive: true });
}
await cp(join(pdfjs, "LICENSE"), join(vendor, "LICENSE"));
await rm("frontend/data", { recursive: true, force: true });
for (const path of await readdir("data", { recursive: true })) {
  if (!path.toLowerCase().endsWith(".pdf")) continue;
  const source = join("data", path);
  const file = await lstat(source);
  if (!file.isFile()) continue;
  if (file.size > 25 * 1024 * 1024) throw new Error(`Worker asset limit exceeded by ${source}`);
  await mkdir(join("frontend", source, ".."), { recursive: true });
  await cp(source, join("frontend", source));
  if (path.startsWith("maker-esp32/")) await cp(source, join("frontend/data", path.slice("maker-esp32/".length)));
}
await rm("frontend/evaluation.json", { force: true });
try {
  await cp(".build/evaluation.json", "frontend/evaluation.json");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
