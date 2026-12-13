// RUN A COMMAND AGAINST THE PRODUCTION MODEL, LOCALLY (2026-12-12).
//
// Why this exists: `.env.local` points at the model he is experimenting with (gpt-6-luna), and the harness
// fixes that family needs live on the `gpt5-harness` branch — main is DeepSeek-tuned. Anything that has to be
// judged "as production would do it" (the eval, a write job, the role radar) therefore has to run with the
// DeepSeek base URL, the DeepSeek key and `deepseek-v4-pro`, without editing the file every time.
//
// Node's `--env-file` does not override variables already set in the environment (measured), so setting them
// here wins. The key is read from the commented line in `.env.local` and never printed.
//
// Usage:
//   node scripts/_run-as-deepseek.mjs "npm run eval"
//   node scripts/_run-as-deepseek.mjs "node --env-file=.env.local --import tsx scripts/_probe-role-radar.ts"
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const command = process.argv.slice(2).join(" ");
if (!command) {
  console.error('usage: node scripts/_run-as-deepseek.mjs "<command>"');
  process.exit(2);
}

const lines = readFileSync(".env.local", "utf8").split(/\r?\n/);
const key = (lines.find((l) => l.startsWith("# LLM_API_KEY=")) ?? "").slice("# LLM_API_KEY=".length).trim();
if (!key) {
  console.error("no '# LLM_API_KEY=' line in .env.local — cannot run as production");
  process.exit(2);
}

console.log(`[run-as-deepseek] ${command}`);
const out = spawnSync(command, {
  shell: true,
  stdio: "inherit",
  env: {
    ...process.env,
    LLM_MODEL: "deepseek-v4-pro",
    LLM_BASE_URL: "https://api.deepseek.com",
    LLM_API_KEY: key,
  },
});
process.exitCode = out.status ?? 1;
