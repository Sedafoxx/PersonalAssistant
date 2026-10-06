// DOES THE WIDGET'S DATA PATH WORK WITH THE PHONE'S OWN TOKEN?
//
// (2026-10-06) The native widget is built but cannot be compiled from this workspace, so this is the half that
// CAN be proven: the deployed endpoint must accept the token the phone already holds (INGEST_TOKEN), and it
// must still refuse a wrong one. Everything else about the widget returns a sentence on screen if it fails;
// this is the part that would fail silently and look like "no todos".
//
// It deliberately does NOT print any token — only whether it is present, how long it is, and the status the
// server answered.
//
// Run: node --env-file=.env.local scripts/_probe-widget-token.mjs

import { readFileSync, existsSync } from "node:fs";

const BASE = "https://personal-assistant-two-pi.vercel.app";

const fromFile = existsSync("ingest-token.txt") ? readFileSync("ingest-token.txt", "utf8").trim() : "";

const candidates = [
  ["env WIDGET_TOKEN", process.env.WIDGET_TOKEN],
  ["env INGEST_TOKEN", process.env.INGEST_TOKEN],
  ["ingest-token.txt", fromFile],
];

async function status(path, token) {
  try {
    const res = await fetch(`${BASE}${path}${encodeURIComponent(token)}`);
    const body = await res.text();
    return { status: res.status, body: body.slice(0, 160).replace(/\s+/g, " ") };
  } catch (err) {
    return { status: "ERR", body: err?.cause?.code ?? err.message };
  }
}

for (const [name, token] of candidates) {
  console.log(`${name}: present=${!!token} len=${token ? token.length : 0}`);
  if (!token) continue;
  for (const path of ["/api/widget/todos?format=json&token=", "/api/widget/usage?token="]) {
    const r = await status(path, token);
    console.log(`    ${path.split("?")[0]} → ${r.status}  ${r.status === 200 ? r.body : ""}`);
  }
}

// The negative case, which matters as much: a wrong token must stay refused.
const bad = await status("/api/widget/todos?format=json&token=", "definitely-not-the-token");
console.log(`\nwrong token → ${bad.status}  ${bad.body}`);
