// Throwaway: DOES MOVING THE LIVE CONTEXT PAST THE HISTORY ACTUALLY BUY CACHE HITS?
//
// The claim (2026-10-26): a provider discounts a byte-identical PREFIX, so the volatile block decides how much of
// every request is full price. Production said 48% of 1.57M prompt tokens were paid in full, with a hit of exactly
// 5,760 per call — persona + voice + date — and the whole history behind it never matched.
//
// This measures both shapes on the SAME content, with a live context that CHANGES between the two calls, which is
// the real case (goals, mood, open actions move constantly):
//
//   OLD: system = persona + "Live context …" + ctx   → the prefix diverges inside the system message
//   NEW: system = persona, and ctx rides on the user turn → the prefix survives the whole history
//
// Two calls per shape: the first warms the cache, the second is the one that matters (that is what the second step
// of a tool loop, and the next turn, actually see).
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-prefix-order.ts

import { TOOL_DEFINITIONS } from "../src/lib/claude-tools";
import { assistantSystemPrompt, liveContextBlock } from "../src/lib/chat";
import { llmClient, LLM_MODEL } from "../src/lib/llm";

type Usage = {
  prompt_tokens?: number;
  cached_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
};

const CTX_A = "Ziele: (A) Laufen 3x/Woche. Stimmung: gut. Offen: Steuererklärung.";
const CTX_B = "Ziele: (B) Laufen 3x/Woche. Stimmung: müde. Offen: Steuererklärung, Rechnung.";

const client = llmClient();

async function call(
  system: string,
  messages: { role: "user" | "assistant"; content: string }[]
): Promise<{ hit: number; prompt: number; answered: string }> {
  const res = (await client.chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "system", content: system }, ...messages],
    tools: TOOL_DEFINITIONS,
    max_tokens: 40,
  } as never)) as unknown as { usage?: Usage; choices?: { message?: { content?: string } }[] };
  const u = res.usage ?? {};
  return {
    hit: u.prompt_cache_hit_tokens ?? u.cached_tokens ?? 0,
    prompt: u.prompt_tokens ?? 0,
    answered: (res.choices?.[0]?.message?.content ?? "").slice(0, 60),
  };
}

const pct = (a: number, b: number): string => (b === 0 ? "—" : `${Math.round((a / b) * 100)}%`);

async function main(): Promise<void> {
  const stable = assistantSystemPrompt();
  console.log(`stable system message: ${stable.length} chars, ${TOOL_DEFINITIONS.length} tool schemas\n`);

  // ---- OLD SHAPE: the live context inside the system message --------------------------------------------------
  const oldSystem = (ctx: string): string => `${stable}\n\nLive context about the user right now:\n${ctx}`;
  await call(oldSystem(CTX_A), [{ role: "user", content: "Wie steht es um meine Ziele?" }]);
  const oldSecond = await call(oldSystem(CTX_B), [{ role: "user", content: "Wie steht es um meine Ziele?" }]);
  console.log(`OLD (context in the system message)  call 2: ${oldSecond.hit.toLocaleString("de-AT")} of ${oldSecond.prompt.toLocaleString("de-AT")} cached (${pct(oldSecond.hit, oldSecond.prompt)})`);

  // ---- NEW SHAPE: stable system, context on the user turn -----------------------------------------------------
  const warm: { role: "user" | "assistant"; content: string }[] = [
    { role: "user", content: `Wie steht es um meine Ziele?${liveContextBlock(CTX_A)}` },
  ];
  await call(stable, warm);
  // The second turn: history retained, a NEW context on the new user message — exactly what production does now.
  const newSecond = await call(stable, [
    { role: "user", content: `Wie steht es um meine Ziele?${liveContextBlock(CTX_A)}` },
    { role: "assistant", content: "Laufen läuft, die Steuererklärung steht noch offen." },
    { role: "user", content: `Und was ist heute wichtig?${liveContextBlock(CTX_B)}` },
  ]);
  console.log(`NEW (context on the user turn)       call 2: ${newSecond.hit.toLocaleString("de-AT")} of ${newSecond.prompt.toLocaleString("de-AT")} cached (${pct(newSecond.hit, newSecond.prompt)})`);

  console.log(
    `\nfull-price input: OLD ${(oldSecond.prompt - oldSecond.hit).toLocaleString("de-AT")} → NEW ${(newSecond.prompt - newSecond.hit).toLocaleString("de-AT")} tokens`
  );
}

void main();
