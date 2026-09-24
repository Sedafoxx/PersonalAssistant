import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// watch-roo-history.mjs [tasksDir] [--quiet=30] [--poll=3] [--once] [--dry]
//
// Keeps every Zoo/Roo-Code task history valid, continuously. Any file that has been
// stable for `--quiet` seconds and still has an assistant tool_use with no matching
// tool_result (or a duplicated result) is healed in place — so a window reload, a task
// switch, or a checkpoint restore can never land on a broken history.
//
//   npm run zoo:watch
//   node scripts/watch-roo-history.mjs --once --dry   # one diagnostic pass, no writes
//
// Two guards stop it from touching a request that is simply still in flight:
//   1. `--quiet` (default 30s) — the extension writes the assistant message BEFORE the
//      tool results, so a freshly-touched file looks broken for as long as the tool runs.
//   2. a live check of the task's ui_messages.json — while the last entry is
//      api_req_started with no api_req_finished, the request is mid-flight, so skip.
//
// It never fabricates data: a missing result is recorded as "interrupted", which is
// exactly what a missing result means.
const args = process.argv.slice(2);
const DEFAULT_DIR = path.join(
  process.env.APPDATA ?? path.join(process.env.HOME ?? "", "AppData", "Roaming"),
  "Code",
  "User",
  "globalStorage",
  "zoocodeorganization.zoo-code",
  "tasks"
);
const dir = args.find((a) => !a.startsWith("--")) ?? DEFAULT_DIR;
const num = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : def;
};
const once = args.includes("--once");
const dry = args.includes("--dry");
const quietMs = once ? 0 : num("quiet", 30) * 1000;
const pollMs = num("poll", 3) * 1000;
const repair = path.resolve("scripts/repair-roo-history.mjs");

if (!fs.existsSync(dir)) {
  console.error(`task store not found: ${dir}`);
  process.exit(1);
}

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (msg) => console.log(`${stamp()}  ${msg}`);

console.log(`watching   ${dir}`);
console.log(
  `quiet=${quietMs / 1000}s  poll=${pollMs / 1000}s${once ? "  once" : ""}${dry ? "  dry-run" : ""}${once ? "" : "  (Ctrl+C to stop)"}\n`
);

/** True while the extension has a request open for this task. */
function requestInFlight(taskDir) {
  const ui = path.join(taskDir, "ui_messages.json");
  try {
    const size = fs.statSync(ui).size;
    const from = Math.max(0, size - 262144);
    const fd = fs.openSync(ui, "r");
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    const tail = buf.toString("utf8");
    return tail.lastIndexOf("api_req_started") > tail.lastIndexOf("api_req_finished");
  } catch {
    return false; // no ui_messages: fall back to the quiet-time rule alone
  }
}

/** { unpaired, dupes, msgs } for one history file, or null when unreadable. */
function problems(file) {
  try {
    const h = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(h)) return null;
    const contentOf = (m) => (Array.isArray(m?.content) ? m.content : []);
    const uses = [];
    h.forEach((m, i) => {
      if (m?.role !== "assistant") return;
      for (const b of contentOf(m)) {
        if (b?.type === "tool_use" && b.id) uses.push({ id: b.id, msg: i, name: b.name ?? "?" });
      }
    });
    const counts = new Map();
    for (const m of h) {
      for (const b of contentOf(m)) {
        if (b?.type === "tool_result" && b.tool_use_id)
          counts.set(b.tool_use_id, (counts.get(b.tool_use_id) ?? 0) + 1);
      }
    }
    return {
      unpaired: uses.filter((u) => !counts.has(u.id)),
      dupes: [...counts.entries()].filter(([, n]) => n > 1),
      msgs: h.length,
    };
  } catch {
    return null; // mid-write or genuinely corrupt: leave it for the next tick
  }
}

const seen = new Map(); // taskId -> { mtimeMs, quietSince, handledMtime }

function tick() {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch (e) {
    log(`cannot read store: ${e.message}`);
    return;
  }

  const now = Date.now();
  for (const d of entries) {
    const taskDir = path.join(dir, d.name);
    const file = path.join(taskDir, "api_conversation_history.json");
    if (!fs.existsSync(file)) continue;

    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }

    const prev = seen.get(d.name) ?? { mtimeMs: 0, quietSince: now, handledMtime: undefined };
    if (stat.mtimeMs !== prev.mtimeMs) {
      prev.mtimeMs = stat.mtimeMs;
      prev.quietSince = now;
    }
    seen.set(d.name, prev);

    if (prev.handledMtime === stat.mtimeMs) continue; // already handled this revision
    if (now - prev.quietSince < quietMs) continue; // still settling

    const p = problems(file);
    if (!p) continue;
    if (!p.unpaired.length && !p.dupes.length) {
      prev.handledMtime = stat.mtimeMs;
      continue;
    }

    const what = `${p.unpaired.length} orphaned call(s), ${p.dupes.length} duplicated result(s) [${p.msgs} msgs]`;

    if (requestInFlight(taskDir)) {
      log(`skip   ${d.name.slice(0, 8)}  request in flight (${what})`);
      prev.handledMtime = stat.mtimeMs;
      continue;
    }

    if (dry) {
      log(`WOULD HEAL ${d.name.slice(0, 8)}  ${what}`);
      for (const u of p.unpaired.slice(0, 4)) log(`           msg #${u.msg} ${u.id} (${u.name})`);
      prev.handledMtime = stat.mtimeMs;
      continue;
    }

    try {
      const out = execFileSync(process.execPath, [repair, file, "--heal"], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
      const summary = out.split("\n").find((l) => l.trim().startsWith("Healed:")) ?? "healed";
      log(`HEALED ${d.name.slice(0, 8)}  ${what}`);
      for (const u of p.unpaired.slice(0, 4)) log(`           was msg #${u.msg} ${u.id} (${u.name})`);
      log(`           ${summary.trim()}`);
    } catch (e) {
      log(`FAILED ${d.name.slice(0, 8)}  ${what}`);
      log(`           ${String(e.stderr ?? e.message).trim()}`);
    }
    prev.handledMtime = stat.mtimeMs;
  }
}

tick();
if (once) process.exit(0);
setInterval(tick, pollMs);
