// zz-test-pairing.mjs — empirically determine which message shapes DeepSeek ACCEPTS.
//
//   node --env-file=.env.local scripts/zz-test-pairing.mjs
//
// Every repair so far has been shaped by a *model* of how Zoo Code serialises its history into
// the provider payload. This checks that model against the provider itself: each case is a
// tiny chat-completions request (max_tokens 1, so it costs almost nothing) whose only purpose
// is to see whether the tool-pairing validator rejects the shape.
//
// The key is read from the environment by --env-file and is never printed.
const key = process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY ?? process.env.DEEPSEEK_API_KEY;
const baseUrl = (process.env.LLM_BASE_URL ?? "https://api.deepseek.com").replace(/\/+$/, "");
const model = process.env.LLM_MODEL ?? process.env.DEEPSEEK_MODEL ?? "deepseek-v4-flash";

if (!key) {
  console.error("no API key in the environment (looked for LLM_API_KEY, OPENAI_API_KEY, DEEPSEEK_API_KEY)");
  process.exit(2);
}

const tool = {
  type: "function",
  function: { name: "noop", description: "noop", parameters: { type: "object", properties: {} } },
};
const use = (id) => ({ id, type: "function", function: { name: "noop", arguments: "{}" } });
const res = (id) => ({ role: "tool", tool_call_id: id, content: "ok" });
const user = (text) => ({ role: "user", content: text });

const mergedAssistant = (ids, content) => ({ role: "assistant", content, tool_calls: ids.map(use) });

const cases = {
  "A  one call, one result (baseline)": [user("hi"), mergedAssistant(["c1"], null), res("c1")],

  "B  5 calls in ONE assistant msg, 5 results": [
    user("hi"),
    mergedAssistant(["c1", "c2", "c3", "c4", "c5"], "reasoning text"),
    res("c1"), res("c2"), res("c3"), res("c4"), res("c5"),
  ],

  "C  two assistant msgs in a row, results merged": [
    user("hi"),
    mergedAssistant(["c1", "c2"], null),
    mergedAssistant(["c3"], null),
    res("c1"), res("c2"), res("c3"),
  ],

  "D  results in a different order than calls": [
    user("hi"),
    mergedAssistant(["c1", "c2"], null),
    res("c2"), res("c1"),
  ],

  "E  a user text msg between call and results": [
    user("hi"),
    mergedAssistant(["c1", "c2"], null),
    res("c1"),
    user("environment details"),
    res("c2"),
  ],

  "F  results, then a separate user text msg": [
    user("hi"),
    mergedAssistant(["c1"], null),
    res("c1"),
    user("environment details"),
  ],

  "G  assistant content empty string vs null": [
    user("hi"),
    { role: "assistant", content: "", tool_calls: [use("c1")] },
    res("c1"),
  ],

  "H  a leading tool msg with no call (orphan)": [user("hi"), res("c9"), user("hello?")],

  "I  call, result, then plain assistant text": [
    user("hi"),
    mergedAssistant(["c1"], null),
    res("c1"),
    { role: "assistant", content: "done" },
    user("ok"),
  ],
};

console.log(`endpoint ${baseUrl}  model ${model}  key ...${String(key).slice(-4)}\n`);

for (const [name, messages] of Object.entries(cases)) {
  const body = { model, messages, tools: [tool], max_tokens: 1 };
  try {
    const r = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    if (r.ok) console.log(`OK    ${name}`);
    else console.log(`FAIL  ${name}\n        HTTP ${r.status} ${text.replace(/\s+/g, " ").slice(0, 260)}`);
  } catch (e) {
    console.log(`ERR   ${name}\n        ${e.message}`);
  }
}
