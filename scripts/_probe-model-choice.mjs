#!/usr/bin/env node
// Throwaway: which models does this provider actually offer, and which of them can CALL A TOOL?
//
// Tool support is not a given — a reasoning model can be much stronger and still not do function calling,
// and this app is nothing but function calling. So the candidates are tested, not assumed.
//
// The API key is never printed.
import { readFileSync } from "node:fs";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const base = process.env.LLM_BASE_URL || "https://api.openai.com/v1";
const key = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY;
console.log(`provider: ${base}   (configured model: ${process.env.LLM_MODEL})   key: ${key ? `${key.slice(0, 6)}… (hidden)` : "MISSING"}`);

const listed = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${key}` } });
if (!listed.ok) {
  console.log(`/models answered ${listed.status} — cannot enumerate; testing the known names instead`);
}
const ids = listed.ok ? ((await listed.json()).data ?? []).map((m) => m.id) : ["deepseek-chat", "deepseek-reasoner"];
console.log(`\nmodels offered: ${ids.join(", ")}\n`);

const tools = [
  {
    type: "function",
    function: {
      name: "add_day_task",
      description: "Add a task to today's plan.",
      parameters: {
        type: "object",
        properties: { title: { type: "string" }, time: { type: "string" } },
        required: ["title"],
      },
    },
  },
];

for (const id of ids) {
  const started = Date.now();
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: id,
        messages: [
          { role: "system", content: "You are a personal assistant. Use the tools when they fit." },
          { role: "user", content: "Leg mir 'Zahnarzt anrufen' für heute 09:00 an." },
        ],
        tools,
        max_tokens: 400,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      console.log(`${id.padEnd(20)} HTTP ${res.status} — ${String(body?.error?.message ?? "").slice(0, 120)}`);
      continue;
    }
    const msg = body.choices?.[0]?.message ?? {};
    const calls = msg.tool_calls ?? [];
    const call = calls[0]?.function;
    console.log(
      `${id.padEnd(20)} ${Date.now() - started}ms  tool_calls=${calls.length}` +
        (call ? `  → ${call.name}(${String(call.arguments).slice(0, 90)})` : `  → text only: ${String(msg.content ?? "").slice(0, 80)}`)
    );
  } catch (err) {
    console.log(`${id.padEnd(20)} FAILED — ${err?.message ?? err}`);
  }
}
