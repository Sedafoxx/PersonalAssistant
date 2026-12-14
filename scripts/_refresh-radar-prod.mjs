// Throwaway: kick the production radar for today and keep the raw answer.
// Run: node scripts/_refresh-radar-prod.mjs   (reads CRON_SECRET from .env.local)
import fs from "node:fs";

const env = fs.readFileSync(".env.local", "utf8");
const line = (env.match(/^CRON_SECRET=(.*)$/m) ?? [])[1] ?? "";
const secret = line.trim().replace(/^["']|["']$/g, "");
if (!secret) {
  console.log("no CRON_SECRET in .env.local");
  process.exit(1);
}

const base = process.env.BASE ?? "https://personal-assistant-two-pi.vercel.app";
const day = process.argv[2];
const url = `${base}/api/role-radar/refresh${day ? `?day=${day}` : ""}`;
const started = Date.now();
const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${secret}` } });
const text = await res.text();
fs.writeFileSync("plans/_radar-refresh.txt", text);
console.log(`status ${res.status}, ${text.length} chars, ${Math.round((Date.now() - started) / 1000)}s`);
