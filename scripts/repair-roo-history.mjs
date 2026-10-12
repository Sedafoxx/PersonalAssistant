#!/usr/bin/env node
// repair-roo-history.mjs — repair or condense a Zoo/Roo-Code task history.
//
//   node repair-roo-history.mjs <history.json>                       # dry run: report problems
//   node repair-roo-history.mjs <history.json> --heal                # reseat + merge + dedupe + fill gaps
//   node repair-roo-history.mjs <history.json> --fix                 # fill truly-missing results only
//   node repair-roo-history.mjs <history.json> --truncate [id]       # drop from the first bad call onward
//   node repair-roo-history.mjs <history.json> --drop 3044,3045      # drop specific message indices
//   node repair-roo-history.mjs <history.json> --prune [--keep=N] [--summary=f.md]
//        Replace everything before the last N messages with one summary message, so the whole
//        history fits the context window and the extension never has to trim it.
//
// DeepSeek enforces a STRICT, POSITIONAL tool protocol: for every assistant message carrying
// tool_calls, the message IMMEDIATELY after it must be a user message answering each of those
// ids. Four faults all 400, and only the first is visible by counting:
//   unpaired   a call with no result anywhere
//   misplaced  results exist but are not adjacent to their call
//   orphan     a result whose call is absent
//   duplicated a result id appearing twice
// Repair order matters: re-seat displaced results BEFORE filling gaps, or the fill creates
// duplicates of results that already existed somewhere else.
//
// The file must NOT be the extension's active task while you edit it.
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
  console.error("usage: node repair-roo-history.mjs <api_conversation_history.json> [--heal|--fix|--truncate|--drop|--prune]");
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
const resultIdsOf = (m) =>
  contentOf(m)
    .filter((b) => b?.type === "tool_result" && b.tool_use_id)
    .map((b) => b.tool_use_id);
const useIdsOf = (m) =>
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
  for (const m of h) for (const id of resultIdsOf(m)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const allUses = new Set(uses.map((u) => u.id));

  const misplaced = [];
  h.forEach((m, i) => {
    if (m?.role !== "assistant") return;
    const ids = useIdsOf(m);
    if (!ids.length) return;
    const answered = new Set(resultIdsOf(h[i + 1]));
    const missing = ids.filter((id) => !answered.has(id));
    if (missing.length) misplaced.push({ msg: i, missing });
  });

  const orphans = [];
  h.forEach((m, i) => {
    for (const id of resultIdsOf(m)) if (!allUses.has(id)) orphans.push({ msg: i, id });
  });

  // Duplicate CALL ids. The provider rejects these outright — "Duplicate value for
  // 'tool_call_id'" — and they are easy to CREATE by merging two assistant messages that both
  // carry the same call, which is why this check exists. Counting result ids never sees them.
  const useCounts = new Map();
  for (const u of uses) useCounts.set(u.id, (useCounts.get(u.id) ?? 0) + 1);

  return {
    uses,
    counts,
    misplaced,
    orphans,
    unpaired: uses.filter((u) => !counts.has(u.id)),
    dupes: [...counts.entries()].filter(([, n]) => n > 1),
    dupeUses: [...useCounts.entries()].filter(([, n]) => n > 1),
  };
}

function report(h) {
  const a = analyze(h);
  console.log(
    `messages: ${h.length} | tool_use: ${a.uses.length} | distinct tool_result ids: ${a.counts.size}`
  );
  if (a.dupes.length)
    console.log(`DUPLICATED results: ${a.dupes.map(([id, n]) => `${id} x${n}`).join(", ")}`);
  if (a.dupeUses.length)
    console.log(`DUPLICATED call ids: ${a.dupeUses.map(([id, n]) => `${id} x${n}`).join(", ")}`);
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
  if (
    !a.dupes.length &&
    !a.dupeUses.length &&
    !a.unpaired.length &&
    !a.misplaced.length &&
    !a.orphans.length
  ) {
    console.log("OK — pairing is positional-clean.");
  }
  return a;
}

function isClean(h) {
  const a = analyze(h);
  return (
    !a.dupes.length &&
    !a.dupeUses.length &&
    !a.unpaired.length &&
    !a.misplaced.length &&
    !a.orphans.length
  );
}

function backup() {
  const bak = `${file}.bak`;
  if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
  return bak;
}

function write(h, note) {
  if (!isClean(h)) {
    console.error("aborting: history is still not positional-clean:");
    report(h);
    process.exit(1);
  }
  const bak = backup();
  fs.writeFileSync(file, JSON.stringify(h), "utf8");
  console.log(`\n${note} Now ${h.length} messages. Backup: ${bak}`);
}

/** Two assistant messages in a row: one turn split across messages. Merge their calls. */
function mergeAssistantRuns(h) {
  let merged = 0;
  for (let i = 0; i + 1 < h.length; ) {
    if (h[i]?.role === "assistant" && h[i + 1]?.role === "assistant") {
      h[i].content = [...contentOf(h[i]), ...contentOf(h[i + 1])];
      h.splice(i + 1, 1);
      merged++;
      continue;
    }
    i++;
  }
  return merged;
}

/** Move every result so it directly follows the assistant message that asked for it. */
function reseatResults(h) {
  let moved = 0;
  for (let i = 0; i < h.length; i++) {
    if (h[i]?.role !== "assistant") continue;
    const ids = useIdsOf(h[i]);
    if (!ids.length) continue;

    const found = [];
    for (let j = i + 1; j < h.length; j++) {
      const blocks = contentOf(h[j]);
      if (!blocks.length) continue;
      const keep = [];
      for (const b of blocks) {
        if (b?.type === "tool_result" && ids.includes(b.tool_use_id)) found.push(b);
        else keep.push(b);
      }
      if (keep.length !== blocks.length) {
        moved += blocks.length - keep.length;
        if (keep.length === 0) {
          h.splice(j, 1);
          j--;
        } else {
          h[j].content = keep;
        }
      }
    }
    if (!found.length) continue;

    let next = h[i + 1];
    if (!(next && next.role === "user")) {
      h.splice(i + 1, 0, { role: "user", content: [] });
      next = h[i + 1];
    }
    next.content = [...found, ...contentOf(next)];
  }
  return moved;
}

/** Drop results whose call does not exist. */
function dropOrphans(h) {
  const allUses = new Set();
  for (const m of h) if (m?.role === "assistant") for (const id of useIdsOf(m)) allUses.add(id);
  let dropped = 0;
  for (let i = 0; i < h.length; i++) {
    const blocks = contentOf(h[i]);
    if (!blocks.length) continue;
    const keep = blocks.filter((b) => !(b?.type === "tool_result" && !allUses.has(b.tool_use_id)));
    if (keep.length !== blocks.length) {
      dropped += blocks.length - keep.length;
      if (keep.length === 0) {
        h.splice(i, 1);
        i--;
      } else {
        h[i].content = keep;
      }
    }
  }
  return dropped;
}

/** Keep the first occurrence of each result id. */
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

/** Fill genuinely absent results — only ids with no result ANYWHERE, so nothing is duplicated. */
function insertMissing(h) {
  const present = new Set();
  for (const m of h) for (const id of resultIdsOf(m)) present.add(id);
  let inserted = 0;
  for (let i = 0; i < h.length; i++) {
    if (h[i]?.role !== "assistant") continue;
    const missing = useIdsOf(h[i]).filter((id) => !present.has(id));
    if (!missing.length) continue;
    const blocks = missing.map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: "Tool call was interrupted before it completed; no result was recorded.",
    }));
    let next = h[i + 1];
    if (!(next && next.role === "user")) {
      h.splice(i + 1, 0, { role: "user", content: [] });
      next = h[i + 1];
    }
    next.content = [...blocks, ...contentOf(next)];
    for (const id of missing) present.add(id);
    inserted += blocks.length;
  }
  return inserted;
}

/** Keep the FIRST occurrence of each call id. Later repeats are the duplicate the provider rejects. */
function dedupeUses(h) {
  const seen = new Set();
  let removed = 0;
  for (let i = 0; i < h.length; i++) {
    const blocks = contentOf(h[i]);
    if (!blocks.length) continue;
    const kept = [];
    for (const b of blocks) {
      if (b?.type === "tool_use" && b.id) {
        if (seen.has(b.id)) {
          removed++;
          continue;
        }
        seen.add(b.id);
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

function clean(h) {
  const merged = mergeAssistantRuns(h);
  const dupeUses = dedupeUses(h); // after merging: the merge is what can duplicate a call id
  const reseated = reseatResults(h);
  const orphans = dropOrphans(h);
  const dupes = dedupeResults(h);
  const filled = insertMissing(h);
  return (
    `Repaired: merged ${merged} split assistant run(s), removed ${dupeUses} duplicate call id(s), ` +
    `re-seated ${reseated} displaced result(s), dropped ${orphans} orphan(s), ` +
    `removed ${dupes} duplicate result(s), filled ${filled} gap(s).`
  );
}

// Machine-readable verdict, for watchers: { clean, lastPending, ... }.
// lastPending is the in-flight signature — an unanswered tool call in the LAST message
// means a request is still running (the extension writes the assistant message before its
// results). Damage anywhere else is retry fallout and is always safe to repair.
if (args.includes("--json")) {
  const j = analyze(history);
  const last = history[history.length - 1];
  console.log(
    JSON.stringify({
      messages: history.length,
      clean:
        !j.unpaired.length &&
        !j.misplaced.length &&
        !j.orphans.length &&
        !j.dupes.length &&
        !j.dupeUses.length,
      lastPending: !!last && last.role === "assistant" && useIdsOf(last).length > 0,
      unpaired: j.unpaired.map((u) => u.id),
      misplaced: j.misplaced.map((m) => ({ msg: m.msg, missing: m.missing })),
      orphans: j.orphans.map((o) => o.id),
      dupes: j.dupes.map(([id, n]) => ({ id, n })),
      dupeUses: j.dupeUses.map(([id, n]) => ({ id, n })),
    })
  );
  process.exit(0);
}

let a = report(history);

if (flag === "--heal") {
  write(history, clean(history));
} else if (flag === "--fix") {
  const filled = insertMissing(history);
  write(history, `Patched ${filled} call(s).`);
} else if (flag === "--truncate") {
  const hit = arg ? a.uses.find((u) => u.id === arg) : a.unpaired[0] ?? a.misplaced[0];
  if (!hit) {
    console.error(`no tool_use matching ${arg}`);
    process.exit(1);
  }
  const at = a.unpaired.find((u) => u.id === arg)?.msg ?? a.misplaced.find((m) => m.missing.includes(arg))?.msg ?? a.misplaced[0]?.msg ?? 0;
  write(history.slice(0, at), `Truncated at msg #${at}.`);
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
  const keepTokens = Number(opt("keep-tokens", 0));
  const summaryPath = opt("summary", "");
  const before = history.length;

  // Cut position: by message count, or — better — by a TOKEN budget. Message size varies wildly
  // (one file dump can outweigh twenty turns) and it is tokens that decide whether the extension
  // trims to fit. The budget walk starts at the end and stops once the tail is worth keep-tokens.
  let cut;
  if (keepTokens > 0) {
    let budget = 0;
    cut = before;
    while (cut > 0 && budget < keepTokens) {
      cut--;
      budget += Math.ceil(JSON.stringify(history[cut]).length / 4);
    }
  } else {
    cut = Math.max(0, before - keep);
  }
  let start = -1;
  for (let i = cut; i < history.length; i++) {
    const m = history[i];
    if (m?.role !== "user") continue;
    if (contentOf(m).some((b) => b?.type === "tool_result")) continue;
    start = i;
    break;
  }
  if (start < 0) {
    // No plain user turn inside the window (a long run of tool results). Cut anywhere and let
    // clean() dispose of the partial pair at the head — orphan results are dropped, unanswered
    // calls are filled, and the array still starts with the summary user message.
    start = cut;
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
  console.log("\n(dry run — pass --heal, --fix, --truncate, --drop or --prune to write)");
}
