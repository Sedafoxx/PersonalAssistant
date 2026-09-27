import fs from "node:fs";

// _probe-task-log.mjs <taskDir | ui_messages.json> [tailCount] [--entry=N]
// Summarises a Zoo/Roo-Code task's ui_messages.json: the API request token counts
// (context pressure), any provider error text (the 400s), and the tail of the log.
// --entry=N dumps the full text of one entry (for truncated command output etc).
const target = process.argv[2];
const tailArg = process.argv.find((a) => /^\d+$/.test(a) && a !== target);
const tail = Number(tailArg ?? 40);
const entryArg = process.argv.find((a) => a.startsWith("--entry="));
if (!target) {
  console.error("usage: node _probe-task-log.mjs <taskDir|ui_messages.json> [tail] [--entry=N]");
  process.exit(1);
}
const file = target.endsWith(".json") ? target : `${target}/ui_messages.json`;

const msgs = JSON.parse(fs.readFileSync(file, "utf8"));
console.log(`file:    ${file}`);
console.log(`entries: ${msgs.length}\n`);

const ts = (m) => new Date(m.ts).toISOString().slice(5, 19);
const kindOf = (m) => (m.type === "say" ? `say/${m.say}` : `ask/${m.ask ?? m.type}`);
const textOf = (m) => (typeof m.text === "string" ? m.text : "");

if (entryArg) {
  const n = Number(entryArg.split("=")[1]);
  const m = msgs[n];
  console.log(`--- entry #${n} full text ---`);
  console.log(m ? textOf(m) || JSON.stringify(m, null, 2) : "(not found)");
  console.log("");
}

const reqs = [];
msgs.forEach((m, i) => {
  if (m.say !== "api_req_started") return;
  try {
    const j = JSON.parse(textOf(m));
    reqs.push({ i, ts: ts(m), tokensIn: j.tokensIn ?? 0, tokensOut: j.tokensOut ?? 0 });
  } catch {
    reqs.push({ i, ts: ts(m), tokensIn: 0, tokensOut: 0 });
  }
});

if (reqs.length) {
  const ins = reqs.map((r) => r.tokensIn).sort((a, b) => a - b);
  console.log(`api requests: ${reqs.length}`);
  console.log(`tokensIn  max=${Math.max(...ins)}  median=${ins[Math.floor(ins.length / 2)]}`);
  console.log("last 6 requests:");
  for (const r of reqs.slice(-6)) console.log(`  #${r.i} ${r.ts}  in=${r.tokensIn}  out=${r.tokensOut}`);
  console.log("");
}

const errs = msgs
  .map((m, i) => ({ i, m }))
  .filter(({ m }) => /did not have response messages|DeepSeek completion error/.test(textOf(m)));

const kinds = new Map();
for (const { m } of errs) {
  const t = textOf(m);
  const key = t.includes("did not have response messages") ? "tool_pairing_400" : "connection_error";
  kinds.set(key, (kinds.get(key) ?? 0) + 1);
}
console.log(`provider errors: ${errs.length}  ${[...kinds].map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log("last 8 errors:");
for (const { i, m } of errs.slice(-8)) {
  console.log(`  #${i} ${ts(m)} ${kindOf(m)}`);
  console.log(`      ${textOf(m).replace(/\s+/g, " ").slice(0, 200)}`);
}
console.log(`\n--- last ${tail} entries ---`);
for (let i = Math.max(0, msgs.length - tail); i < msgs.length; i++) {
  const m = msgs[i];
  const t = textOf(m).replace(/\s+/g, " ").slice(0, 110);
  let extra = "";
  if (m.say === "api_req_started") {
    try {
      extra = ` in=${JSON.parse(textOf(m)).tokensIn}`;
    } catch {
      /* ignore */
    }
  }
  console.log(`#${i} ${ts(m)} ${kindOf(m)}${extra}  ${t}`);
}
