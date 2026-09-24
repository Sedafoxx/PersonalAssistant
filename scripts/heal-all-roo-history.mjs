import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// heal-all-roo-history.mjs [tasksDir]
// Runs repair-roo-history.mjs --heal over every Zoo/Roo-Code task, writing a .bak beside
// any file it changes. Run from the repo root. Skips tasks that are already clean.
//
// With no argument it uses the default Zoo Code task store, so it can be run as
//   npm run heal:zoo
//
// Skips files written within the last SKIP_RECENT_MIN minutes: a task that is currently
// active has an assistant message saved but its tool results still in flight, which looks
// identical to the bug. Healing the active task would race the extension's own writer.
const DEFAULT_DIR = path.join(
  process.env.APPDATA ?? path.join(process.env.HOME ?? "", "AppData", "Roaming"),
  "Code",
  "User",
  "globalStorage",
  "zoocodeorganization.zoo-code",
  "tasks"
);

const dir = process.argv[2] ?? DEFAULT_DIR;
if (!fs.existsSync(dir)) {
  console.error(`task store not found: ${dir}`);
  process.exit(1);
}
const SKIP_RECENT_MIN = Number(process.env.SKIP_RECENT_MIN ?? 20);
const repair = path.resolve("scripts/repair-roo-history.mjs");

console.log(`task store: ${dir}\n`);

const targets = [];
const active = [];
for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const f = path.join(dir, d.name, "api_conversation_history.json");
  if (!fs.existsSync(f)) continue;
  const ageMin = (Date.now() - fs.statSync(f).mtimeMs) / 60000;
  if (ageMin < SKIP_RECENT_MIN) active.push({ id: d.name, ageMin });
  else targets.push({ id: d.name, f });
}

for (const a of active) {
  console.log(`SKIP (active, written ${a.ageMin.toFixed(1)} min ago): ${a.id}`);
}
if (active.length) console.log("");

let healed = 0;
let skipped = 0;
let failed = 0;

for (const t of targets) {
  try {
    const out = execFileSync(process.execPath, [repair, t.f, "--heal"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (out.includes("nothing to heal")) {
      skipped++;
    } else {
      healed++;
      console.log(`\n===== ${t.id} =====`);
      process.stdout.write(out);
    }
  } catch (e) {
    failed++;
    console.log(`\n===== ${t.id} ===== FAILED`);
    process.stdout.write(String(e.stdout ?? ""));
    console.error(String(e.stderr ?? e.message));
  }
}

console.log(
  `\n${targets.length} scanned: ${healed} healed, ${skipped} already clean, ${failed} failed, ${active.length} skipped as active.`
);
console.log("Reload the VS Code window (Developer: Reload Window), then reopen the task.");
