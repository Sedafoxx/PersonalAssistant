import fs from "node:fs";
import path from "node:path";

// scan-roo-history.mjs [tasksDir]
// Reports, for every Zoo/Roo-Code task, whether its api_conversation_history.json has an
// assistant tool_use with no matching tool_result (which makes DeepSeek 400 forever) or
// duplicated tool_results. Broken tasks are printed first.
//
// With no argument it uses the default Zoo Code task store, so it can be run as
//   npm run zoo:doctor
//
// NOTE: the task you are currently chatting in always looks broken to this scanner — the
// extension writes the assistant message before its tool results, so a mid-turn file has
// unpaired calls. Only frozen tasks matter.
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
    unpaired: uses.filter((u) => !counts.has(u.id)),
    dupes: [...counts.entries()].filter(([, n]) => n > 1),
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
    rows.push({ id: d.name, mb: 0, msgs: 0, unpaired: 0, dupes: 0, first: "no api history" });
    continue;
  }
  const mb = fs.statSync(file).size / 1048576;
  const ageMin = (Date.now() - fs.statSync(file).mtimeMs) / 60000;
  try {
    const h = JSON.parse(fs.readFileSync(file, "utf8"));
    const a = analyze(h);
    rows.push({
      id: d.name,
      mb,
      ageMin,
      msgs: h.length,
      unpaired: a.unpaired.length,
      dupes: a.dupes.length,
      first: firstText(h),
      sample: a.unpaired.slice(0, 3),
    });
  } catch (e) {
    rows.push({
      id: d.name,
      mb,
      ageMin,
      msgs: -1,
      unpaired: 999,
      dupes: 0,
      first: `PARSE ERROR: ${e.message}`,
    });
  }
}

rows.sort((x, y) => y.unpaired - x.unpaired || y.dupes - x.dupes || y.mb - x.mb);

let broken = 0;
for (const r of rows) {
  const flag = r.unpaired > 0 ? "*** BROKEN" : r.dupes > 0 ? "  dupes  " : "    ok   ";
  if (r.unpaired > 0) broken++;
  const age = r.ageMin !== undefined ? `  written ${r.ageMin < 60 ? `${Math.round(r.ageMin)}min` : `${(r.ageMin / 60).toFixed(1)}h`} ago` : "";
  console.log(
    `${flag}  ${r.id.slice(0, 8)}  ${r.mb.toFixed(1).padStart(7)}MB  ${String(r.msgs).padStart(6)} msgs  unpaired=${r.unpaired} dupes=${r.dupes}${age}`
  );
  if (r.first) console.log(`            "${r.first}"`);
  for (const s of r.sample ?? []) console.log(`            -> msg #${s.msg}  ${s.id}  (${s.name})`);
}
console.log(`\n${rows.length} tasks scanned, ${broken} broken.`);
console.log("A task written in the last few minutes is the one you are chatting in — ignore it.");
