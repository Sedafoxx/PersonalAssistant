import fs from "node:fs";
import path from "node:path";

// scan-roo-history.mjs [tasksDir]
// Audits every Zoo/Roo-Code task. DeepSeek's tool protocol is POSITIONAL: for every
// assistant message carrying tool_calls, the NEXT message must be a tool-result message
// answering each of those ids. Four faults all produce a 400, and only the first is
// visible by counting:
//   unpaired   a call with no result anywhere
//   misplaced  results exist but do not immediately follow their call
//   orphan     a result whose call is absent
//   duplicated a result id appearing twice
// Run as `npm run zoo:doctor`.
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
console.log(`task store: ${dir}\n`);

const contentOf = (m) => (Array.isArray(m?.content) ? m.content : []);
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
  for (const m of h) {
    for (const id of resultIdsOf(m)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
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

  // Duplicate CALL ids: the provider rejects these ("Duplicate value for 'tool_call_id'").
  const useCounts = new Map();
  for (const u of uses) useCounts.set(u.id, (useCounts.get(u.id) ?? 0) + 1);

  return {
    uses,
    misplaced,
    orphans,
    unpaired: uses.filter((u) => !counts.has(u.id)),
    dupes: [...counts.entries()].filter(([, n]) => n > 1),
    dupeUses: [...useCounts.entries()].filter(([, n]) => n > 1),
  };
}

function firstText(h) {
  for (const m of h) {
    for (const b of contentOf(m)) {
      if (b?.type !== "text" || !b.text) continue;
      const t = b.text
        .replace(/<user_message>/g, "")
        .replace(/<environment_details>[\s\S]*/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (t) return t.slice(0, 70);
    }
  }
  return "";
}

const rows = [];
for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const file = path.join(dir, d.name, "api_conversation_history.json");
  if (!fs.existsSync(file)) {
    rows.push({
      id: d.name,
      mb: 0,
      msgs: 0,
      unpaired: 0,
      misplaced: 0,
      orphans: 0,
      dupes: 0,
      first: "no api history",
    });
    continue;
  }
  const stat = fs.statSync(file);
  const mb = stat.size / 1048576;
  const ageMin = (Date.now() - stat.mtimeMs) / 60000;
  try {
    const h = JSON.parse(fs.readFileSync(file, "utf8"));
    const a = analyze(h);
    rows.push({
      id: d.name,
      mb,
      ageMin,
      msgs: h.length,
      unpaired: a.unpaired.length,
      misplaced: a.misplaced.length,
      orphans: a.orphans.length,
      dupes: a.dupes.length,
      dupeUses: a.dupeUses.length,
      first: firstText(h),
      sample: [
        ...a.unpaired.map((u) => `unpaired #${u.msg} ${u.id}`),
        ...a.misplaced.slice(0, 2).map((m) => `misplaced #${m.msg} missing ${m.missing[0]}`),
        ...a.dupeUses.slice(0, 2).map(([id, n]) => `duplicate call id ${id} x${n}`),
      ],
    });
  } catch (e) {
    rows.push({
      id: d.name,
      mb,
      ageMin,
      msgs: -1,
      unpaired: 999,
      misplaced: 0,
      orphans: 0,
      dupes: 0,
      first: `PARSE ERROR: ${e.message}`,
    });
  }
}

const badness = (r) =>
  r.unpaired + r.misplaced + r.orphans + r.dupes + (r.dupeUses ?? 0);
rows.sort((x, y) => badness(y) - badness(x) || y.mb - x.mb);

let broken = 0;
for (const r of rows) {
  // Duplicates 400 just as hard as the rest, so they count as broken too.
  const bad = r.unpaired + r.misplaced + r.orphans + r.dupes + (r.dupeUses ?? 0) > 0;
  if (bad) broken++;
  const flag = bad ? (r.unpaired + r.misplaced + r.orphans > 0 ? "*** BROKEN" : "  dupes  ") : "    ok   ";
  const age =
    r.ageMin !== undefined
      ? `  written ${r.ageMin < 60 ? `${Math.round(r.ageMin)}min` : `${(r.ageMin / 60).toFixed(1)}h`} ago`
      : "";
  console.log(
    `${flag}  ${r.id.slice(0, 8)}  ${r.mb.toFixed(1).padStart(7)}MB  ${String(r.msgs).padStart(6)} msgs  ` +
      `unpaired=${r.unpaired} misplaced=${r.misplaced} orphans=${r.orphans} dupes=${r.dupes} ` +
      `dupeCalls=${r.dupeUses ?? 0}${age}`
  );
  if (r.first) console.log(`            "${r.first}"`);
  for (const s of r.sample ?? []) console.log(`            -> ${s}`);
}
console.log(`\n${rows.length} tasks scanned, ${broken} broken.`);
console.log("A task written in the last few minutes is the one you are chatting in — ignore it.");
