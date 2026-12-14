// Throwaway: kick the production edition and keep the raw answer (the model call takes 1-3 minutes,
// so the terminal is the wrong place for it).
import fs from "node:fs";

const env = fs.readFileSync(".env.local", "utf8");
const line = (env.match(/^CRON_SECRET=(.*)$/m) ?? [])[1] ?? "";
const secret = line.trim().replace(/^["']|["']$/g, "");
if (!secret) {
  console.log("no CRON_SECRET in .env.local");
  process.exit(1);
}

const base = process.env.BASE ?? "https://personal-assistant-two-pi.vercel.app";
const started = Date.now();
const res = await fetch(`${base}/api/role-issue/refresh`, {
  method: "POST",
  headers: { authorization: `Bearer ${secret}` },
});
const text = await res.text();
fs.writeFileSync("plans/_issue-refresh.txt", text);
console.log(`status ${res.status}, ${text.length} chars, ${Math.round((Date.now() - started) / 1000)}s`);
