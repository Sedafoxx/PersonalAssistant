#!/usr/bin/env node
// repair-roo-history.mjs — repair or condense a Zoo/Roo-Code task history.
//
//   node repair-roo-history.mjs <history.json>                       # dry run: report problems
//   node repair-roo-history.mjs <history.json> --heal                # normalise + dedupe + insert missing
//   node repair-roo-history.mjs <history.json> --normalize           # normalise pairing only
//   node repair-roo-history.mjs <history.json> --fix                 # insert missing results only
//   node repair-roo-history.mjs <history.json> --truncate [id]       # drop from the first unpaired call onward
//   node repair-roo-history.mjs <history.json> --drop 3044,3045      # drop specific message indices
//   node repair-roo-history.mjs <history.json> --prune [--keep=N] [--summary=f.md]
//        Replace everything before the last N messages with one summary message, so the whole
//        history fits the context window and the extension never has to trim it.
//
// DeepSeek enforces a STRICT, POSITIONAL tool protocol. For every assistant message carrying
// tool_calls, the immediately following message must be a tool-result message answering each
// of those ids. Three failures look different but all 400:
//   unpaired   — a call with no result anywhere ("did not have response messages: <id>")
//   duplicated — a result id appearing twice
//   misplaced  — results present but not IMMEDIATELY after their call, e.g. two consecutive
//                assistant messages whose results were merged into one later message
//                ("insufficient tool messages following tool_calls message")
//   orphan     — a result whose call is absent
// Counting results is not enough; only adjacency is. Everything below checks adjacency.
//
// The file must NOT be the extension's active task while you edit it, or the next
// message will overwrite your change.
import fs from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const flag = args.filter((a) => a.startsWith("--")).find((a) => !a.includes("="));
const positional = args.filter((a) => !a.startsWith("--"));
const arg = positional[2];
const opt = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : def;
};

if (!file) {
  console.error("usage: node repair-roo-history.mjs <api_conversation_history.json> [--heal|--normalize|--fix|--truncate|--drop|--prune]");
  process.exit(1);
}

let history = JSON.parse(fs.readFileSync(file, "utf8"));
if (!Array.isArray(history)) {
  console.error("not a JSON array");
  process.exit(1);
}

const contentOf = (m) => (Array.isArray(m?.content) ? m.content : []);
const blocksOf = (m) =>
  Array.isArray(m?.content) ? m.content : [{ type: "<string>", text: String(m?.content ?? "") }];
const resultIds = (m) =>
  contentOf(m)
    .filter((b) => b?.type === "tool_result" && b.tool_use_id)
    .map((b) => b.tool_use_id);
const useIds = (m) =>
  contentOf(m)
    .filter((b) => b?.type === "tool_use" && b.id)
    .map((b) => b.id);

function analyze(h) {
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
  const allUses = new Set(uses.map((u) => u.id));

  // POSITIONAL checks
  const misplaced = [];
  h.forEach((m, i) => {
    if (m?.role !== "assistant") return;
    const ids = useIds(m);
    if (!ids.length) return;
    const next = h[i + 1];
    const answered = new Set(resultIds(next));
    const missing = ids.filter((id) => !answered.has(id));
    if (missing.length) misplaced.push({ msg: i, missing });
  });
  const orphans = [];
  h.forEach((m, i) => {
    for (const id of resultIds(m)) if (!allUses.has(id)) orphans.push({ msg: i, id });
  });

  return {
    uses,
    counts,
    misplaced,
    orphans,
    unpaired: uses.filter((u) => !counts.has(u.id)),
    dupes: [...counts.entries()].filter(([, n]) => n > 1),
  };
}

function report(h) {
  const a = analyze(h);
  console.log(
    `messages: ${h.length} | tool_use: ${a.uses.length} | distinct tool_result ids: ${a.counts.size}`
  );
  if (a.dupes.length)
    console.log(`DUPLICATED results: ${a.dupes.map(([id, n]) => `${id} x${n}`).join(", ")}`);
  if (a.unpaired.length) {
    console.log(`UNPAIRED calls (${a.unpaired.length}):`);
    for (const u of a.unpaired) console.log(`  msg #${u.msg}  ${u.id}  (${u.name})`);
  }
  if (a.misplaced.length) {
    console.log(`MISPLACED results (${a.misplaced.length} assistant message(s) not immediately answered):`);
    for (const m of a.misplaced) console.log(`  msg #${m.msg}  missing ${m.missing.join(", ")}`);
  }
  if (a.orphans.length) {
    console.log(`ORPHAN results (${a.orphans.length}):`);
    for (const o of a.orphans) console.log(`  msg #${o.msg}  ${o.id}`);
  }
  if (!a.dupes.length && !a.unpaired.length && !a.misplaced.length && !a.orphans.length) {
    console.log("OK — pairing is positional-clean.");
  }
  return a;
}

function backup() {
  const bak = `${file}.bak`;
  if (!fs.existsSync(bak)) fs.copyFileSync(file, bak); // keep the FIRST (original) backup
  return bak;
}

function write(h, note) {
  const a = analyze(h);
  if (a.unpaired.length || a.misplaced.length || a.orphans.length || a.dupes.length) {
    console.error("aborting: history is still not positional-clean:");
    report(h);
    process.exit(1);
  }
  const bak = backup();
  fs.writeFileSync(file, JSON.stringify(h), "utf8");
  console.log(`\n${note} Now ${h.length} messages. Backup: ${bak}`);
}

/** Make every assistant tool_calls turn immediately answered by its results. */
function normalize(h) {
  let mergedAssistants = 0;
  let mergedUsers = 0;
  let movedResults = 0;

  // (A) two assistant messages in a row (one turn split across messages) -> merge them,
  //     so the single following results message answers the combined call set.
  for (let i = 0; i + 1 < h.length; ) {
    if (h[i]?.role === "assistant" && h[i + 1]?.role === "assistant") {
      h[i].content = [...contentOf(h[i]), ...contentOf(h[i + 1])];
      h.splice(i + 1, 1);
      mergedAssistants++;
      continue;
    }
    i++;
  }

  // (B) a user message with no results followed by one WITH results (e.g. an env-only message
  //     sitting between a call and its answer) -> merge, results first.
  for (let i = 0; i + 1 < h.length; ) {
    const a = h[i];
    const b = h[i + 1];
    if (a?.role === "user" && b?.role === "user") {
      const aRes = contentOf(a).some((x) => x?.type === "tool_result");
      const bRes = contentOf(b).filter((x) => x?.type === "tool_result");
      if (!aRes && bRes.length) {
        h[i].content = [...bRes, ...contentOf(a), ...contentOf(b).filter((x) => x?.type !== "tool_result")];
        h.splice(i + 1, 1);
        mergedUsers++;
        continue;
      }
    }
    i++;
  }

  // (C) drop results that answer nothing.
  const allUses = new Set();
  for (const m of h) if (m?.role === "assistant") for (const id of useIds(m)) allUses.add(id);
  for (let i = 0; i < h.length; i++) {
    const blocks = contentOf(h[i]);
    if (!blocks.length) continue;
    const keep = blocks.filter((b) => !(b?.type === "tool_result" && !allUses.has(b.tool_use_id)));
    if (keep.length !== blocks.length) {
      movedResults += blocks.length - keep.length;
      if (keep.length === 0) {
        h.splice(i, 1);
        i--;
      } else {
        h[i].content = keep;
      }
    }
  }

  return { mergedAssistants, mergedUsers, movedResults };
}

function dedupeResults(h) {
  const seen = new Set();
  let removed = 0;
  for (let i = 0; i < h.length; i++) {
    const blocks = contentOf(h[i]);
    if (!blocks.length) continue;
    const kept = [];
    for (const b of blocks) {
      if (b?.type === "tool_result" && b.tool_use_id) {
        if (seen.has(b.tool_use_id)) {
          removed++;
          continue;
        }
        seen.add(b.tool_use_id);
      }
      kept.push(b);
    }
    if (kept.length !== blocks.length) {
      if (kept.length === 0) {
        h.splice(i, 1);
        i--;
      } else {
        h[i].content = kept;
      }
    }
  }
  return removed;
}

/** Give every call a result, placing it so it directly follows its assistant message. */
function insertMissing(h) {
  let inserted = 0;
  for (let i = 0; i < h.length; i++) {
    if (h[i]?.role !== "assistant") continue;
    const ids = useIds(h[i]);
    if (!ids.length) continue;
    const next = h[i + 1];
    const answered = new Set(next?.role === "user" ? resultIds(next) : []);
    const missing = ids.filter((id) => !answered.has(id));
    if (!missing.length) continue;
    const blocks = missing.map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: "Tool call was interrupted before it completed; no result was recorded.",
    }));
    if (next?.role === "user" && contentOf(next).some((b) => b?.type === "tool_result")) {
      next.content = [...blocks, ...contentOf(next)];
    } else {
      h.splice(i + 1, 0, { role: "user", content: blocks });
      i++;
    }
    inserted += blocks.length;
  }
  return inserted;
}

function clean(h) {
  const n = normalize(h);
  const removed = dedupeResults(h);
  const inserted = insertMissing(h);
  return `Normalised (merged ${n.mergedAssistants} assistant pair(s), ${n.mergedUsers} user pair(s), dropped ${n.movedResults} orphan result(s)), removed ${removed} duplicate(s), inserted ${inserted} missing result(s).`;
}

let a = report(history);

if (flag === "--heal") {
  write(history, clean(history));
} else if (flag === "--normalize") {
  write(history, `Normalised: ${JSON.stringify(normalize(history))}`);
} else if (flag === "--fix") {
  const inserted = insertMissing(history);
  write(history, `Patched ${inserted} call(s).`);
} else if (flag === "--truncate") {
  const hit = arg ? a.uses.find((u) => u.id === arg) : a.unpaired[0] ?? a.misplaced[0];
  if (!hit) {
    console.error(`no tool_use matching ${arg}`);
    process.exit(1);
  }
  write(history.slice(0, hit.msg ?? hit), `Truncated at msg #${hit.msg}.`);
} else if (flag === "--drop") {
  const idx = (arg ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n));
  if (!idx.length) {
    console.error("usage: --drop 3044,3045");
    process.exit(1);
  }
  const drop = new Set(idx);
  console.log("\nDROPPING:");
  for (const i of [...drop].sort((x, y) => x - y)) {
    const m = history[i];
    if (!m) {
      console.log(`  #${i} <missing>`);
      continue;
    }
    console.log(
      `  #${i} ${m.role} [${blocksOf(m).map((b) => b?.type).join(",")}] ` +
        blocksOf(m)
          .map((b) => b?.text ?? b?.name ?? b?.tool_use_id ?? "")
          .join(" ")
          .replace(/\s+/g, " ")
          .slice(0, 80)
    );
  }
  write(
    history.filter((_, i) => !drop.has(i)),
    `Dropped ${drop.size} message(s).`
  );
} else if (flag === "--prune") {
  const keep = Number(opt("keep", 150));
  const summaryPath = opt("summary", "");
  const before = history.length;

  const cut = Math.max(0, before - keep);
  let start = -1;
  for (let i = cut; i < history.length; i++) {
    const m = history[i];
    if (m?.role !== "user") continue;
    if (contentOf(m).some((b) => b?.type === "tool_result")) continue;
    start = i;
    break;
  }
  if (start < 0) {
    console.error("no clean user boundary found; try a smaller --keep");
    process.exit(1);
  }

  const kept = history.slice(start);
  const summary =
    summaryPath && fs.existsSync(summaryPath)
      ? fs.readFileSync(summaryPath, "utf8")
      : "(earlier conversation not summarised)";

  const rebuilt = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: `Earlier in this conversation, before it was condensed to fit the context window:\n\n${summary}`,
        },
      ],
    },
    ...kept,
  ];
  const note = clean(rebuilt);
  write(rebuilt, `Condensed ${before} -> ${rebuilt.length} messages (kept from #${start}). ${note}`);
} else {
  console.log("\n(dry run — pass --heal, --normalize, --fix, --truncate, --drop or --prune to write)");
}
