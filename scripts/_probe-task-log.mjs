import fs from "node:fs";

// _probe-task-log.mjs <taskDir | ui_messages.json> [tailCount] [--entry=N]
// Summarises a Zoo/Roo-Code task's ui_messages.json: API request token counts (context
// pressure), real provider errors, and the tail of the log.
// --entry=N dumps the full text of one entry (for truncated command output etc).
//
// Only entries the extension itself logged as an API failure count as errors. Plain text
// that merely *mentions* an error (a reasoning block, a command output, a chat reply) is
// counted separately as "quoted" — otherwise a conversation about the bug looks like a
// storm of bugs.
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
  const noResponse = reqs.filter((r) => r.tokensIn === 0).length;
  console.log(`api requests: ${reqs.length}   (no tokens recorded: ${noResponse})`);
  console.log(`tokensIn  max=${Math.max(...ins)}  median=${ins[Math.floor(ins.length / 2)]}`);
  console.log("last 6 requests:");
  for (const r of reqs.slice(-6)) console.log(`  #${r.i} ${r.ts}  in=${r.tokensIn}  out=${r.tokensOut}`);
  console.log("");
}

// Only the extension's own API-failure entries count.
const ERROR_SAYS = new Set(["api_req_retry_delayed", "api_req_failed", "api_req_aborted"]);
const isProviderError = (m) =>
  (m.type === "say" && ERROR_SAYS.has(m.say)) || (m.type === "ask" && m.ask === "api_req_failed");

const ERR_RE = /did not have response messages|DeepSeek completion error|Connection error|maximum context|rate limit|insufficient/i;
const real = msgs.map((m, i) => ({ i, m })).filter(({ m }) => isProviderError(m) && ERR_RE.test(textOf(m)));
const quoted = msgs
  .map((m, i) => ({ i, m }))
  .filter(({ m }) => !isProviderError(m) && ERR_RE.test(textOf(m)));

const classify = (t) =>
  /did not have response messages/.test(t)
    ? "tool_pairing_400"
    : /Connection error/i.test(t)
      ? "connection_error"
      : /maximum context/i.test(t)
        ? "context_length_400"
        : /rate limit|insufficient/i.test(t)
          ? "rate_or_balance"
          : "other";

const kinds = new Map();
for (const { m } of real) {
  const k = classify(textOf(m));
  kinds.set(k, (kinds.get(k) ?? 0) + 1);
}
console.log(
  `provider errors: ${real.length}  ${[...kinds].map(([k, v]) => `${k}=${v}`).join("  ") || "(none)"}`
);
console.log(`  (ignored ${quoted.length} mentions of error text in prose/tool output)\n`);
console.log(`last ${Math.min(8, real.length)} errors:`);
for (const { i, m } of real.slice(-8)) {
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
