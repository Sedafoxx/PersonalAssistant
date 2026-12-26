#!/usr/bin/env node
// NOVA LIGHT BRIDGE — the Raspberry Pi side (2026-12-26).
//
// Runs forever on the Pi, asks the app every 2 seconds "is there a command for me?", and when there is one it
// runs the two shell commands from its config (light on / light off). No port forwarding, no tunnel, no inbound
// connection: the Pi only calls out, so it works behind any router.
//
// Setup (see docs/PI_LIGHT.md for the whole path):
//   npm i -g pm2            # or a systemd unit — anything that restarts it
//   NOVA_URL=https://personal-assistant-two-pi.vercel.app \
//   NOVA_TOKEN=<INGEST_TOKEN from .env.local> \
//   LIGHT_ON="curl -s -X POST -H 'Authorization: Bearer <HA_TOKEN>' -H 'Content-Type: application/json' \
//             -d '{\"entity_id\":\"light.wohnzimmer\"}' http://127.0.0.1:8123/api/services/light/turn_on" \
//   LIGHT_OFF="…turn_off" \
//   node nova-light-bridge.mjs
//
// The two LIGHT_* commands are YOURS: Home Assistant's REST API, a python script, `bluetoothctl` — whatever
// actually switches your lamp. The bridge only carries the order and reports the outcome back.

const URL_BASE = (process.env.NOVA_URL ?? "").replace(/\/+$/, "");
const TOKEN = process.env.NOVA_TOKEN ?? "";
const LIGHT_ON = process.env.LIGHT_ON ?? "";
const LIGHT_OFF = process.env.LIGHT_OFF ?? "";
const EVERY_MS = Number(process.env.POLL_MS ?? 2000);

if (!URL_BASE || !TOKEN) {
  console.error("NOVA_URL and NOVA_TOKEN are required (the app's address and its INGEST_TOKEN).");
  process.exit(2);
}
if (!LIGHT_ON || !LIGHT_OFF) {
  console.error("LIGHT_ON and LIGHT_OFF must be shell commands — the bridge cannot switch a lamp by itself.");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(command) {
  const { exec } = await import("node:child_process");
  return new Promise((resolve) => {
    exec(command, { timeout: 20_000 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        result: (err ? `${err.message} ${stderr}` : stdout || "ok").trim().slice(0, 300),
      });
    });
  });
}

async function poll() {
  const res = await fetch(`${URL_BASE}/api/widget/light?token=${encodeURIComponent(TOKEN)}`);
  if (!res.ok) throw new Error(`poll ${res.status}`);
  const { command } = await res.json();
  if (!command) return;

  console.log(`[${new Date().toISOString()}] command #${command.id}: light ${command.action}`);
  const outcome = await run(command.action === "on" ? LIGHT_ON : LIGHT_OFF);
  await fetch(`${URL_BASE}/api/widget/light?token=${encodeURIComponent(TOKEN)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: command.id, ok: outcome.ok, result: outcome.result }),
  }).catch(() => {});
  console.log(`  → ${outcome.ok ? "ok" : "FAILED"}: ${outcome.result}`);
}

console.log(`Nova light bridge: ${URL_BASE}, poll every ${EVERY_MS} ms`);
for (;;) {
  try {
    await poll();
  } catch (err) {
    console.error(`[${new Date().toISOString()}] ${err.message}`);
  }
  await sleep(EVERY_MS);
}
