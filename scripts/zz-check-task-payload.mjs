// zz-check-task-payload.mjs <taskIdPrefix> [--send]
//
// Answers one question: would the payload built from this task's history be ACCEPTED?
//
// It converts the history to OpenAI wire messages the way the extension must, checks the two
// rules DeepSeek actually enforces (proven with zz-test-pairing.mjs):
//   1. every assistant message with tool_calls must be followed IMMEDIATELY by tool messages
//      answering each of its ids;
//   2. every tool message must answer an id from a PRECEDING assistant message.
// Rule 2 is the one my earlier file-level checks missed: a result that sits BEFORE its call is
// invisible to counting, and only shows up once the history is positional.
//
// With --send it posts the payload for real (max_tokens 1) and prints the provider's verdict.
// The key is read from the environment by --env-file and is never printed.
import fs from "node:fs";
import path from "node:path";

const DEFAULT_DIR = path.join(
  process.env.APPDATA ?? path.join(process.env.HOME ?? "", "AppData", "Roaming"),
  "Code",
  "User",
  "globalStorage",
  "zoocodeorganization.zoo-code",
  "tasks"
);

const target = process.argv[2];
const send = process.argv.includes("--send");
if (!target) {
  console.error("usage: node --env-file=.env.local scripts/zz-check-task-payload.mjs <taskIdPrefix> [--send]");
  process.exit(1);
}
const dirPath = path.join(DEFAULT_DIR, fs.readdirSync(DEFAULT_DIR).find((d) => d.startsWith(target)) ?? "");
const file = path.join(dirPath, "api_conversation_history.json");
const history = JSON.parse(fs.readFileSync(file, "utf8"));
const blocksOf = (m) => (Array.isArray(m?.content) ? m.content : [{ type: "text", text: String(m?.content ?? "") }]);

/* ---- file-level: where does each result sit relative to its call? ---- */
const callIndex = new Map();
history.forEach((m, i) => {
  if (m?.role !== "assistant") return;
  for (const b of blocksOf(m)) if (b?.type === "tool_use" && b.id) callIndex.set(b.id, i);
});
const early = [];
history.forEach((m, i) => {
  for (const b of blocksOf(m)) {
    if (b?.type !== "tool_result" || !b.tool_use_id) continue;
    const ci = callIndex.get(b.tool_use_id);
    if (ci === undefined) early.push(`#${i} result ${b.tool_use_id} has NO call anywhere`);
    else if (i <= ci) early.push(`#${i} result ${b.tool_use_id} sits BEFORE its call at #${ci}`);
  }
});
console.log(`file: ${history.length} messages, ${callIndex.size} calls`);
console.log(early.length ? `EARLY/ORPHAN RESULT(S) IN FILE:\n  ${early.join("\n  ")}` : "file-level: every result sits after its call");
console.log("");

/* ---- wire-level: what the provider sees ---- */
const wire = [];
for (const m of history) {
  const blocks = blocksOf(m);
  if (m?.role === "assistant") {
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const uses = blocks.filter((b) => b.type === "tool_use");
    const msg = { role: "assistant", content: text || null };
    if (uses.length) {
      msg.tool_calls = uses.map((b) => ({
        id: b.id,
        type: "function",
        function: { name: b.name ?? "tool", arguments: JSON.stringify(b.input ?? {}) },
      }));
    }
    wire.push(msg);
  } else {
    // results first, then any text (matches the file's own block order)
    for (const b of blocks.filter((x) => x.type === "tool_result")) {
      wire.push({
        role: "tool",
        tool_call_id: b.tool_use_id,
        content: typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? ""),
      });
    }
    for (const b of blocks.filter((x) => x.type === "text")) wire.push({ role: "user", content: b.text });
  }
}

const wireProblems = [];
const seenCalls = new Set();
wire.forEach((m, i) => {
  if (m.role === "assistant" && m.tool_calls) for (const c of m.tool_calls) seenCalls.add(c.id);
  if (m.role === "tool" && !seenCalls.has(m.tool_call_id)) {
    wireProblems.push(`wire #${i} tool message ${m.tool_call_id} has no PRECEDING call  <-- "must be a response to a preceding message with 'tool_calls'"`);
  }
});
wire.forEach((m, i) => {
  if (m.role !== "assistant" || !m.tool_calls?.length) return;
  const answered = new Set();
  for (let j = i + 1; j < wire.length && wire[j].role === "tool"; j++) answered.add(wire[j].tool_call_id);
  const missing = m.tool_calls.map((c) => c.id).filter((id) => !answered.has(id));
  if (missing.length) {
    wireProblems.push(`wire #${i} assistant calls ${missing.join(", ")} not answered immediately  <-- "insufficient tool messages"`);
  }
});

console.log(`wire payload: ${wire.length} messages`);
console.log(wireProblems.length ? `PROBLEMS:\n  ${wireProblems.join("\n  ")}` : "wire-level: no pairing problems");
console.log("");
if (!wireProblems.length) {
  console.log("prediction: the provider should ACCEPT this payload");
  if (!send) process.exit(0);
}

if (send) {
  const key = process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY ?? process.env.DEEPSEEK_API_KEY;
  const baseUrl = (process.env.LLM_BASE_URL ?? "https://api.deepseek.com").replace(/\/+$/, "");
  const model = process.env.LLM_MODEL ?? "deepseek-v4-flash";
  if (!key) {
    console.error("no API key in the environment; run with --env-file=.env.local");
    process.exit(2);
  }
  const r = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: wire, max_tokens: 1 }),
  });
  const text = await r.text();
  console.log(`provider verdict: HTTP ${r.status} ${r.ok ? "(accepted)" : text.replace(/\s+/g, " ").slice(0, 300)}`);
}
