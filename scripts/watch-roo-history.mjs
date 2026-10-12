import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

// watch-roo-history.mjs [tasksDir] [--quiet=30] [--poll=3] [--prune-over=TOKENS] [--keep=120] [--once] [--dry]
//
// Keeps every Zoo/Roo-Code task healthy while you work:
//
//   * repairs broken pairing — unpaired calls, MISPLACED results (results that do not
//     immediately follow their call), orphan results, duplicates. Detection delegates to
//     repair-roo-history.mjs, so it uses the same positional rule DeepSeek enforces.
//   * with --prune-over=N, condenses any thread whose last request exceeded N tokens:
//     it exports a handoff, then replaces everything before the last --keep messages with
//     that handoff, so the thread stays far below the context ceiling and the extension
//     never has to trim. Trimming is what splits a tool pair in the first place.
//
// Guards against touching a request that is still running:
//   1. --quiet (default 30s) — the extension writes the assistant message BEFORE its tool
//      results, so a freshly-touched file looks broken for as long as the tool runs.
//   2. the task's ui_messages.json — while the last entry is api_req_started with no
//      api_req_finished, the request is mid-flight, so skip.
//
//   npm run zoo:watch
//   npm run zoo:watch -- --prune-over=450000 --keep=120
//   node scripts/watch-roo-history.mjs --once --dry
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
const pruneOver = num("prune-over", 0);
const keep = num("keep", 120);
// How much recent conversation to keep when condensing, in TOKENS. The extension trims by
// tokens, so the prune has to be measured the same way — a message count is a poor proxy, since
// one large file dump can outweigh a dozen turns.
const keepTokens = num("keep-tokens", 0) || Math.round(pruneOver / 2);
// The one number the file-level work cannot change is what the extension actually SENDS. It
// holds the session's history in memory and grows it without bound, and its own trim — the one
// that can cut a tool pair and produce the 400 — is driven by that, not by the file on disk.
// Measured: a failing request carried 643k tokens while the file sat at 0.4 MB. So ask for a
// reload BEFORE it gets there: a reload re-reads the shortened file and resets the session.
const warnOver = num("warn-over", 250000);

const repair = path.resolve("scripts/repair-roo-history.mjs");
const exporter = path.resolve("scripts/export-roo-task.mjs");

if (!fs.existsSync(dir)) {
  console.error(`task store not found: ${dir}`);
  process.exit(1);
}

// Single-instance lock. Both the VS Code folderOpen task and the logon task start this, and
// two watchers racing over the same files is pointless. A lock untouched for 90 minutes is
// treated as dead and taken over.
const LOCK = path.join(os.tmpdir(), "zoo-watch.lock");
try {
  const st = fs.statSync(LOCK);
  if (Date.now() - st.mtimeMs < 90 * 60 * 1000) {
    console.error(
      `another watcher is running (lock ${LOCK}, started ${new Date(st.mtimeMs).toISOString()}). Exiting.`
    );
    process.exit(0);
  }
} catch {
  // no lock: we are the only one
}
const touchLock = () => {
  try {
    fs.utimesSync(LOCK, new Date(), new Date());
  } catch {
    try {
      fs.writeFileSync(LOCK, String(process.pid));
    } catch {
      /* best effort */
    }
  }
};
try {
  fs.writeFileSync(LOCK, String(process.pid));
} catch {
  /* best effort */
}
const releaseLock = () => {
  try {
    fs.unlinkSync(LOCK);
  } catch {
    /* already gone */
  }
};
process.on("exit", releaseLock);
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    releaseLock();
    process.exit(0);
  });
}

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (msg) => console.log(`${stamp()}  ${msg}`);
const run = (script, argv) =>
  execFileSync(process.execPath, [script, ...argv], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

// A repair is written to disk in seconds but Zoo Code holds the session's history in memory,
// so nothing changes for you until the window reloads — which is why the guard running was not
// the same as the guard helping. Say so out loud, but only for a task in current use and at
// most once every 10 minutes, so a batch of cosmetic repairs cannot turn into popup spam.
const notifier = path.resolve("scripts/zoo-notify.vbs");
let lastNotifyAt = 0;
function notifyIfActive(taskDir, message) {
  try {
    const age = Date.now() - fs.statSync(path.join(taskDir, "ui_messages.json")).mtimeMs;
    if (age > 30 * 60 * 1000) return; // a thread you left hours ago: not worth interrupting for
  } catch {
    return;
  }
  if (Date.now() - lastNotifyAt < 10 * 60 * 1000) return;
  lastNotifyAt = Date.now();
  try {
    spawn("wscript.exe", [notifier, message], { detached: true, stdio: "ignore" }).unref();
  } catch {
    /* a notification is best-effort */
  }
}

/**
 * True when the tail of this task's log holds a RECENT tool-pairing 400 from the provider.
 *
 * This is the fault the file-level checks cannot see: the stored history can be perfectly clean
 * while the running session is not, because Zoo Code resumes from its in-memory history. The
 * evidence only exists in the log, and the fix is always the same — reload so it re-reads disk.
 * Bounded to the last 15 minutes so a stale error cannot nag forever.
 */
function recentPairingError(taskDir) {
  const ui = path.join(taskDir, "ui_messages.json");
  try {
    const size = fs.statSync(ui).size;
    const from = Math.max(0, size - 262144);
    const fd = fs.openSync(ui, "r");
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    const text = buf.toString("utf8");

    const at = text.lastIndexOf("api_req_retry_delayed");
    if (at < 0) return false;
    const after = text.slice(at, at + 1200);
    if (!/\b400\b/.test(after) || !/tool_calls/.test(after)) return false;

    const tsAt = text.lastIndexOf('"ts":', at);
    const ts = tsAt >= 0 ? Number(text.slice(tsAt + 5, tsAt + 19)) : 0;
    return ts > 0 && Date.now() - ts < 15 * 60 * 1000;
  } catch {
    return false;
  }
}

console.log(`watching   ${dir}`);
console.log(
  `quiet=${quietMs / 1000}s  poll=${pollMs / 1000}s` +
    (pruneOver ? `  prune-over=${pruneOver} tokens (keep ${keep})` : "") +
    `${once ? "  once" : ""}${dry ? "  dry-run" : ""}${once ? "" : "  (Ctrl+C to stop)"}\n`
);

/**
 * Last match of `re` in a file, scanning backwards in 1 MB chunks so a multi-megabyte
 * ui_messages.json is not parsed whole on every poll. Returns the match array or null.
 */
function lastMatch(file, re) {
  try {
    const size = fs.statSync(file).size;
    const fd = fs.openSync(file, "r");
    const CHUNK = 1 << 20;
    try {
      let end = size;
      while (end > 0) {
        const start = Math.max(0, end - CHUNK);
        const len = end - start;
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, start);
        const hits = [...buf.toString("utf8").matchAll(re)];
        if (hits.length) return hits[hits.length - 1];
        if (start === 0) break;
        end = start + 4096; // small overlap so a match on a chunk boundary is not lost
      }
      return null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** True while the extension has a request open for this task. */
function requestInFlight(taskDir) {
  const m = lastMatch(path.join(taskDir, "ui_messages.json"), /api_req_(started|finished)/g);
  return m?.[1] === "started";
}

/**
 * Tokens carried by the most recent request for this task, from its own log.
 * The request metadata lives inside a JSON *string*, so on disk it is escaped:
 * `\"tokensIn\":407409` — the regex has to allow the backslashes.
 */
function lastTokensIn(taskDir) {
  const m = lastMatch(path.join(taskDir, "ui_messages.json"), /tokensIn\\?":(\d+)/g);
  return m ? Number(m[1]) : 0;
}

/** Ask the repair script for a machine-readable verdict. */
function inspect(file) {
  try {
    const info = JSON.parse(run(repair, [file, "--json"]));
    info.summary =
      `unpaired=${info.unpaired.length} misplaced=${info.misplaced.length} ` +
      `orphans=${info.orphans.length} dupes=${info.dupes.length}`;
    return info;
  } catch {
    return null; // mid-write or unreadable: try again next tick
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
  touchLock();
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

    if (prev.handledMtime === stat.mtimeMs) continue;
    if (now - prev.quietSince < quietMs) continue;

    if (recentPairingError(taskDir)) {
      notifyIfActive(
        taskDir,
        `Zoo Code is being refused on task ${d.name.slice(0, 8)} (tool-pairing 400). ` +
          `The stored history is clean — the running session is not. ` +
          `Run "Developer: Reload Window", then resume the task.`
      );
    }

    const sessionTokens = lastTokensIn(taskDir);
    if (sessionTokens >= warnOver) {
      notifyIfActive(
        taskDir,
        `Zoo Code's session for task ${d.name.slice(0, 8)} is carrying ~${Math.round(sessionTokens / 1000)}k tokens. ` +
          `Reload the window (Developer: Reload Window) to reset it from the shortened history, ` +
          `before it grows into the limit — that limit is what produces the 400s.`
      );
    }

    const info = inspect(file);
    if (!info) continue;
    // In-flight signature: an unanswered call in the LAST message means the request is still
    // running (or the task ended on one) — never touch it. Damage in the middle of the file is
    // the retry-caused kind, and that is always safe to repair.
    const inFlight = info.lastPending;

    if (!info.clean) {
      if (inFlight) {
        log(`skip   ${d.name.slice(0, 8)}  request in flight (${info.summary})`);
        prev.handledMtime = stat.mtimeMs;
        continue;
      }
      if (dry) {
        log(`WOULD HEAL ${d.name.slice(0, 8)}  ${info.summary}`);
        prev.handledMtime = stat.mtimeMs;
        continue;
      }
      try {
        const out = run(repair, [file, "--heal"]);
        const line = out.split("\n").find((l) => l.trim().startsWith("Normalised")) ?? "healed";
        log(`HEALED ${d.name.slice(0, 8)}  ${info.summary}`);
        notifyIfActive(
          taskDir,
          `Zoo Code: repaired the history of task ${d.name.slice(0, 8)}. ` +
            `Run "Developer: Reload Window" so it takes effect.`
        );
        log(`       ${line.trim()}`);
      } catch (e) {
        log(`FAILED ${d.name.slice(0, 8)}  ${String(e.stderr ?? e.message).trim()}`);
      }
      prev.handledMtime = stat.mtimeMs;
      continue;
    }

    // Healthy, but check whether it is growing toward the context ceiling.
    if (pruneOver) {
      const tokens = lastTokensIn(taskDir);
      // The log's last token count stays stale until the next request arrives, so gate on the
      // history's own size. A prune keeps AT MOST `keep` messages (the boundary search only ever
      // moves the cut later), so `> keep` cannot re-fire on the thread it just condensed — while
      // the earlier `> keep * 2` gate refused to touch any thread between keep and 2*keep
      // messages. That gap is why a thread grew to 683k tokens and got truncated: it was too
      // small for that gate and too big for the model.
      // Gate on the file's OWN size rather than the log's token count: the log keeps reporting
      // the request that failed until a new one lands, so `stat.size` is what stops this from
      // re-condensing a thread it has already condensed.
      const fileTokens = Math.round(stat.size / 4);
      if (tokens >= pruneOver && fileTokens > keepTokens) {
        if (inFlight) {
          log(`skip   ${d.name.slice(0, 8)}  prune due (${tokens} tokens) but request in flight`);
          continue; // do not mark handled: retry once it settles
        }
        if (dry) {
          log(`WOULD PRUNE ${d.name.slice(0, 8)}  last request ${tokens} tokens -> keep ${keep}`);
          prev.handledMtime = stat.mtimeMs;
          continue;
        }
        const handoff = `handoff-${d.name.slice(0, 8)}.md`;
        try {
          run(exporter, [taskDir, `--tail=${keep}`, `--out=${handoff}`]);
          const out = run(repair, [
            file,
            "--prune",
            `--keep=${keep}`,
            `--keep-tokens=${keepTokens}`,
            `--summary=${handoff}`,
          ]);
          const line = out.split("\n").find((l) => /^Condensed/.test(l.trim())) ?? "pruned";
          log(`PRUNED ${d.name.slice(0, 8)}  last request was ${tokens} tokens`);
          notifyIfActive(
            taskDir,
            `Zoo Code: condensed task ${d.name.slice(0, 8)} (it was near the context limit). ` +
              `Run "Developer: Reload Window" so it takes effect.`
          );
          log(`       ${line.trim()}`);
          log(`       handoff written to ${handoff}`);
        } catch (e) {
          log(`PRUNE FAILED ${d.name.slice(0, 8)}  ${String(e.stderr ?? e.message).trim()}`);
        }
        prev.handledMtime = stat.mtimeMs;
      }
    }
  }
}

tick();
if (once) process.exit(0);
setInterval(tick, pollMs);
