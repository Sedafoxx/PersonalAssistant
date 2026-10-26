// Throwaway: WHAT IS INSIDE ONE CALL?
//
// The ledger says the average call carries 18,484 prompt tokens (≈ 74k characters) while the persona is ~22k
// characters. So roughly two thirds of every call is something else — and the candidates are the TOOL SCHEMAS,
// which are re-sent on every step of the loop. This prints the sizes so the next decision is arithmetic.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-prompt-shape.ts

import { TOOL_DEFINITIONS } from "../src/lib/claude-tools";
import { assistantSystemPrompt, liveContextBlock, SYSTEM_PROMPT } from "../src/lib/chat";

const json = JSON.stringify(TOOL_DEFINITIONS);
const chars = (s: string) => s.length;
const tok = (n: number) => Math.round(n / 4); // the same 4-chars-per-token rule the ledger uses

console.log(`tools:              ${TOOL_DEFINITIONS.length} definitions, ${chars(json).toLocaleString("de-AT")} chars ≈ ${tok(chars(json)).toLocaleString("de-AT")} tokens`);
console.log(`persona (const):    ${chars(SYSTEM_PROMPT).toLocaleString("de-AT")} chars ≈ ${tok(chars(SYSTEM_PROMPT)).toLocaleString("de-AT")} tokens`);
const built = `${assistantSystemPrompt()}${liveContextBlock("PLACEHOLDER-CONTEXT")}`;
console.log(`built prompt:       ${chars(built).toLocaleString("de-AT")} chars ≈ ${tok(chars(built)).toLocaleString("de-AT")} tokens  (persona + date block + voice + context)`);
console.log(`\nFIXED PREFIX per call: ${tok(chars(json) + chars(built)).toLocaleString("de-AT")} tokens (tools + built prompt)`);

// The biggest tool schemas: trimming a description is free capability-wise ONLY if the words are not load-bearing,
// so the list is printed rather than acted on.
const sized = TOOL_DEFINITIONS.map((t) => {
  const fn = (t as { function?: { name?: string } }).function;
  return { name: fn?.name ?? "?", chars: JSON.stringify(t).length };
}).sort((a, b) => b.chars - a.chars);

console.log("\n=== the ten biggest tool schemas ===");
let running = 0;
for (const t of sized.slice(0, 10)) {
  running += t.chars;
  console.log(`  ${String(t.chars).padStart(6)} chars  (${String(tok(t.chars)).padStart(5)} tok)  ${t.name}`);
}
console.log(`  … top 10 alone: ${running.toLocaleString("de-AT")} chars ≈ ${tok(running).toLocaleString("de-AT")} tokens`);

// How much of the catalogue carries long prose — a description nobody reads is a token everybody pays for.
const long = sized.filter((t) => t.chars > 1500);
console.log(`\n  schemas over 1500 chars: ${long.length} of ${sized.length} — ${long.map((t) => t.name).join(", ")}`);
