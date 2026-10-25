// Throwaway: does the DONE/SNOOZE branch answer in PRODUCTION?
//
// It never touches a real reminder: every call uses an id that cannot exist, so the only thing proven is that the
// branch is deployed and its guards fire. That is the check worth having — a route that 404s a bogus id is live,
// and a route that 405s or crashes is not the code I think is running.
//
// Run: node --env-file=.env.local scripts/_probe-reminder-action.mjs https://your-production-host

import { existsSync, readFileSync } from "node:fs";

const base = (process.argv[2] ?? "").replace(/\/$/, "");

// The token lives in the environment on Vercel and in ingest-token.txt locally. Reading the file keeps this probe
// usable without exporting a secret into a shell, and nothing it prints can contain the token.
function tokenFrom() {
  if (process.env.INGEST_TOKEN) return process.env.INGEST_TOKEN;
  if (!existsSync("ingest-token.txt")) return "";
  const raw = readFileSync("ingest-token.txt", "utf8").trim();
  const labelled = raw.match(/INGEST_TOKEN\s*=\s*(\S+)/);
  return labelled ? labelled[1] : raw;
}

const token = tokenFrom();
if (!base) {
  console.log("usage: node --env-file=.env.local scripts/_probe-reminder-action.mjs <production-url>");
  process.exit(1);
}
if (!token) {
  console.log("no INGEST_TOKEN in the environment and no ingest-token.txt");
  process.exit(1);
}

const url = `${base}/api/widget/reminders`;
const bogus = "00000000-0000-0000-0000-000000000000";

const say = (label, status, body) =>
  console.log(`${label.padEnd(26)} ${String(status).padEnd(4)} ${String(body).slice(0, 120)}`);

async function post(payload, withToken = true) {
  const res = await fetch(withToken ? `${url}?token=${encodeURIComponent(token)}` : url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, text: await res.text() };
}

// 1. no token: a write must never be open
say("no token", ...Object.values(await post({ action: "done", id: bogus }, false)));

// 2. an id that cannot exist: proves the BRANCH is live (a 404 with its own wording, not the route missing)
say("done, unknown id", ...Object.values(await post({ action: "done", id: bogus })));

// 3. an unknown action is refused and names what it accepts
say("unknown action", ...Object.values(await post({ action: "explode", id: bogus })));

// 4. the call the app on his phone sends TODAY must still work
say("scheduled: [] (old shape)", ...Object.values(await post({ scheduled: [] })));

// 5. a snooze of an unknown id is a 404, not a crash
say("snooze, unknown id", ...Object.values(await post({ action: "snooze", id: bogus, minutes: 10 })));
