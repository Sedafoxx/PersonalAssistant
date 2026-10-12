// zz-extension-patch.mjs [--patch | --restore | --status]
//
// Adds a payload sanitiser to the installed Zoo Code extension, so the request is repaired at
// the last moment before it is sent. This is the only place a real fix can live: every fault so
// far — a call with no result, a result before its call, an orphan result, a duplicated
// tool_call_id — is produced INSIDE the extension, by its token-trim and by its retry-and-rewrite
// path, and the session's in-memory history means no amount of repairing the file on disk
// reaches what is actually sent.
//
// It wraps `fetch`, so it is provider-agnostic and covers every conversion path at once:
//   1. a tool_call_id may appear at most once
//   2. every assistant tool_calls message is placed IMMEDIATELY before its tool results
//   3. a `tool` message that answers nothing is dropped
//   4. an assistant call that has no result is dropped (it can never be answered)
// Every failure path is swallowed — if anything goes wrong the original request is sent intact.
//
// Reversible: the original is kept as dist/extension.js.zoo-orig (once), and `--restore` puts it
// back. An extension update replaces the folder and silently removes the patch, which is why
// `--status` exists.
import fs from "node:fs";
import path from "node:path";

const EXT_ROOT = path.join(process.env.USERPROFILE ?? "", ".vscode", "extensions");
const MARKER = "/* ZOO-PAYLOAD-SANITIZER v1 */";
const LOG = path.join(process.env.TEMP ?? process.env.TMP ?? ".", "zoo-payload-sanitize.log");

const SANITIZER = `${MARKER}
(function () {
  var g = typeof globalThis !== "undefined" ? globalThis : this;
  if (!g || g.__zooPayloadSanitizer) return;
  var orig = g.fetch;
  if (typeof orig !== "function") return;
  g.__zooPayloadSanitizer = true;

  function sanitize(messages) {
    if (!Array.isArray(messages)) return messages;
    var pool = new Map(), out = [], used = new Set(), i, j;
    for (i = 0; i < messages.length; i++) {
      var pick = messages[i];
      if (pick && pick.role === "tool" && pick.tool_call_id && !pool.has(pick.tool_call_id)) {
        pool.set(pick.tool_call_id, pick);
      }
    }
    for (j = 0; j < messages.length; j++) {
      var msg = messages[j];
      if (!msg || typeof msg !== "object") { out.push(msg); continue; }
      if (msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
        var seen = new Set(), calls = [], k, l, n;
        for (k = 0; k < msg.tool_calls.length; k++) {
          var c = msg.tool_calls[k];
          if (c && typeof c.id === "string" && !seen.has(c.id)) { seen.add(c.id); calls.push(c); }
        }
        var answered = [];
        for (l = 0; l < calls.length; l++) if (pool.has(calls[l].id)) answered.push(calls[l]);
        if (!answered.length) {
          var bare = Object.assign({}, msg);
          delete bare.tool_calls;
          out.push(bare);
          continue;
        }
        out.push(Object.assign({}, msg, { tool_calls: answered }));
        for (n = 0; n < answered.length; n++) {
          var id = answered[n].id;
          if (!used.has(id)) { used.add(id); out.push(pool.get(id)); }
        }
        continue;
      }
      if (msg.role === "tool") continue;
      out.push(msg);
    }
    return out;
  }

  // Log EVERY tool-bearing request, not only the repaired ones: an empty log then means "not
  // intercepting" rather than "nothing was broken", which is the difference between a fix that
  // works and one that silently does nothing.
  function note(before, after, changed) {
    try {
      var fsm = require("fs"), osm = require("os"), pth = require("path");
      fsm.appendFileSync(
        pth.join(osm.tmpdir(), "zoo-payload-sanitize.log"),
        new Date().toISOString() + "  messages " + before + " -> " + after +
          (changed ? "  REPAIRED" : "  unchanged") + "\\n"
      );
    } catch (e) { /* logging is best effort */ }
  }

  var wrapped = function (input, init) {
    try {
      if (init && typeof init.body === "string" && init.body.indexOf('"tool_call') >= 0) {
        var body = JSON.parse(init.body);
        if (body && Array.isArray(body.messages)) {
          var before = body.messages.length;
          var fixed = sanitize(body.messages);
          var changed = fixed.length !== before;
          for (var q = 0; q < fixed.length && q < body.messages.length && !changed; q++) {
            var o = body.messages[q], f = fixed[q];
            if (!o || !f || o.role !== f.role) changed = true;
            else if (o.role === "assistant" && (o.tool_calls || []).length !== (f.tool_calls || []).length) changed = true;
          }
          body.messages = fixed;
          init = Object.assign({}, init, { body: JSON.stringify(body) });
          note(before, fixed.length, changed);
        }
      }
    } catch (e) { /* never break a request over this */ }
    return orig.call(this, input, init);
  };
  wrapped.__zooSanitizer = true;
  g.fetch = wrapped;
})();
${MARKER}`;

const args = process.argv.slice(2);
const mode = args.find((a) => a.startsWith("--")) ?? "--status";

function findTarget() {
  let dirs;
  try {
    dirs = fs.readdirSync(EXT_ROOT).filter((d) => d.startsWith("zoocodeorganization.zoo-code")).sort();
  } catch (e) {
    console.error(`cannot read ${EXT_ROOT}: ${e.message}`);
    process.exit(1);
  }
  if (!dirs.length) {
    console.error(`no Zoo Code extension installed under ${EXT_ROOT}`);
    process.exit(1);
  }
  const version = dirs[dirs.length - 1];
  return { version, file: path.join(EXT_ROOT, version, "dist", "extension.js") };
}

const { version, file } = findTarget();
const backup = `${file}.zoo-orig`;
if (!fs.existsSync(file)) {
  console.error(`no bundle at ${file}`);
  process.exit(1);
}
const source = fs.readFileSync(file, "utf8");
const patched = source.includes(MARKER);

if (mode === "--status") {
  console.log(`extension   ${version}`);
  console.log(`bundle      ${(source.length / 1048576).toFixed(1)} MB`);
  console.log(`patched     ${patched ? "yes" : "no"}`);
  console.log(`backup      ${fs.existsSync(backup) ? backup : "(none)"}`);
  console.log(`log         ${fs.existsSync(LOG) ? `${LOG} (${fs.statSync(LOG).size} bytes)` : "(nothing logged)"}`);
  process.exit(0);
}

if (mode === "--restore") {
  if (!fs.existsSync(backup)) {
    console.error(`no backup at ${backup} — nothing to restore`);
    process.exit(1);
  }
  fs.copyFileSync(backup, file);
  console.log(`restored ${file} from ${backup}`);
  process.exit(0);
}

if (mode !== "--patch") {
  console.error("usage: node scripts/zz-extension-patch.mjs [--patch | --restore | --status]");
  process.exit(1);
}

if (patched) {
  console.log(`already patched (${version}) — nothing to do`);
  process.exit(0);
}

// The block must be valid JavaScript on its own before it is prepended anywhere.
try {
  new Function(SANITIZER);
} catch (e) {
  console.error(`refusing to patch: the sanitiser block does not parse (${e.message})`);
  process.exit(1);
}

// Insert AFTER a shebang and after a leading "use strict" — prepending before either would
// either break the shebang or silently drop the bundle out of strict mode.
let insertAt = 0;
if (source.startsWith("#!")) {
  const nl = source.indexOf("\n");
  insertAt = nl === -1 ? source.length : nl + 1;
}
const afterHash = source.slice(insertAt, insertAt + 200);
const strict = afterHash.match(/^\s*(['"])use strict\1\s*;?/);
if (strict) insertAt += strict[0].length;

if (!fs.existsSync(backup)) {
  fs.copyFileSync(file, backup);
  console.log(`backed up -> ${backup}`);
}
fs.writeFileSync(file, source.slice(0, insertAt) + SANITIZER + source.slice(insertAt), "utf8");
console.log(`patched   ${file}`);
console.log(`          inserted at byte ${insertAt} (after ${insertAt === 0 ? "nothing" : "shebang/use-strict"})`);
console.log(`          bundle is now ${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
console.log(`\nReload the VS Code window to load it. Verify with:`);
console.log(`  node scripts/zz-extension-patch.mjs --status`);
console.log(`  type "%TEMP%\\zoo-payload-sanitize.log"`);
console.log(`Undo with: node scripts/zz-extension-patch.mjs --restore`);
