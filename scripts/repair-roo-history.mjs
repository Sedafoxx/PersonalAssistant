#!/usr/bin/env node
// repair-roo-history.mjs — repair dangling tool_use blocks in a Zoo/Roo-Code task history.
//
//   node repair-roo-history.mjs <history.json>                     # dry run: report unpaired tool_use ids + duplicate results
//   node repair-roo-history.mjs <history.json> --fix               # insert a synthetic tool_result for each unpaired call
//   node repair-roo-history.mjs <history.json> --truncate          # drop the assistant msg with the first unpaired call + all after
//   node repair-roo-history.mjs <history.json> --drop 3044,3045    # drop specific message indices (preferred when a checkpoint splice left an orphan)
//
// An OpenAI-compatible provider (DeepSeek) rejects the whole request when an assistant
// tool_use has no matching tool_result, which permanently breaks the thread. A
// tool_result's content is just text the model reads, so a synthetic one is harmless.
//
// The file must NOT be the extension's active task while you edit it, or the next
// message will overwrite your change.
import fs from "node:fs";

const [file, flag, arg] = process.argv.slice(2);
if (!file) {
  console.error(
    "usage: node repair-roo-history.mjs <api_conversation_history.json> [--fix | --truncate [tool_use_id] | --drop i,j]"
  );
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
  return {
    uses,
    counts,
    unpaired: uses.filter((u) => !counts.has(u.id)),
    dupes: [...counts.entries()].filter(([, n]) => n > 1),
  };
}

function report(h) {
  const a = analyze(h);
  console.log(
    `messages: ${h.length} | tool_use: ${a.uses.length} | distinct tool_result ids: ${a.counts.size}`
  );
  if (a.dupes.length) {
    console.log(`DUPLICATE tool_result ids: ${a.dupes.map(([id, n]) => `${id} x${n}`).join(", ")}`);
  }
  if (a.unpaired.length) {
    console.log(`UNPAIRED tool_use (${a.unpaired.length}):`);
    for (const u of a.unpaired) console.log(`  msg #${u.msg}  ${u.id}  (${u.name})`);
  } else if (!a.dupes.length) {
    console.log("OK — every tool_use has exactly one matching tool_result.");
  }
  return a;
}

function write(h, note) {
  const a = analyze(h);
  if (a.unpaired.length) {
    console.error(`aborting: ${a.unpaired.length} tool_use still unpaired after change`);
    process.exit(1);
  }
  fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, JSON.stringify(h), "utf8");
  console.log(`\n${note} Now ${h.length} messages. Backup: ${file}.bak`);
}

let a = report(history);

if (flag === "--fix") {
  // group unpaired ids by their assistant message, then work backwards so splices don't shift indices
  const byMsg = new Map();
  for (const u of a.unpaired) {
    if (!byMsg.has(u.msg)) byMsg.set(u.msg, []);
    byMsg.get(u.msg).push(u.id);
  }
  for (const i of [...byMsg.keys()].sort((x, y) => y - x)) {
    const blocks = byMsg.get(i).map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: "Tool call was interrupted before it ran; no result was recorded.",
    }));
    const next = history[i + 1];
    const nextIsResults = contentOf(next).some((b) => b?.type === "tool_result");
    if (nextIsResults) next.content.push(...blocks);
    else history.splice(i + 1, 0, { role: "user", content: blocks });
  }
  write(history, `Patched ${a.unpaired.length} call(s).`);
} else if (flag === "--truncate") {
  const hit = arg ? a.uses.find((u) => u.id === arg) : a.unpaired[0];
  if (!hit) {
    console.error(`no tool_use matching ${arg}`);
    process.exit(1);
  }
  write(history.slice(0, hit.msg), `Truncated at msg #${hit.msg} (${hit.id}).`);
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
    const types = blocksOf(m).map((b) => b?.type).join(",");
    const preview = blocksOf(m)
      .map((b) => b?.text ?? b?.name ?? b?.tool_use_id ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .slice(0, 80);
    console.log(`  #${i} ${m.role} [${types}] ${preview}`);
  }
  write(
    history.filter((_, i) => !drop.has(i)),
    `Dropped ${drop.size} message(s).`
  );
} else {
  console.log("\n(dry run — pass --fix, --truncate or --drop to write)");
}
