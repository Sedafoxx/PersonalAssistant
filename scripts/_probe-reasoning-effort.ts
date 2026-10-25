// Throwaway: CAN THE THINKING BE TURNED DOWN WITHOUT MAKING THE ANSWER WORSE?
//
// Measured over a week: 797k of 862k completion tokens are invisible reasoning (92%), and the heaviest callers are
// the cron briefs at 14k–17k reasoning each. The obvious lever is a reasoning-effort setting — except the code sends
// NONE today, and the provider may not support one. So: one small word problem, four variants, and the ANSWER is
// compared too. A cheaper setting that gets the answer wrong is not a saving, it is a bug with a discount.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-reasoning-effort.ts

import { llmClient, LLM_MODEL } from "../src/lib/llm";

// 80 km/h at 10:00, 100 km/h at 10:30 → 40 km gap, closing at 20 km/h → 2 h → 12:30. One right answer, checkable.
const QUESTION =
  "Ein Zug fährt um 10:00 mit 80 km/h los. Ein zweiter fährt um 10:30 auf derselben Strecke mit 100 km/h los. " +
  "Um wie viel Uhr holt der zweite den ersten ein? Antworte in einem Satz mit der Uhrzeit.";
const EXPECTED = "12:30";

interface Variant {
  label: string;
  extra: Record<string, unknown>;
}

const VARIANTS: Variant[] = [
  { label: "baseline (nothing sent)", extra: {} },
  { label: "reasoning_effort: low", extra: { reasoning_effort: "low" } },
  { label: "reasoning_effort: minimal", extra: { reasoning_effort: "minimal" } },
  { label: "thinking: disabled", extra: { thinking: { type: "disabled" } } },
];

async function main(): Promise<void> {
  const client = llmClient();
  console.log(`model: ${LLM_MODEL} — four identical questions, different thinking settings\n`);

  for (const v of VARIANTS) {
    const started = Date.now();
    try {
      const result = (await client.chat.completions.create({
        model: LLM_MODEL,
        messages: [{ role: "user", content: QUESTION }],
        max_tokens: 4000,
        ...v.extra,
      } as never)) as unknown as {
        usage?: Record<string, number | undefined>;
        choices?: { message?: { content?: string } }[];
      };
      const ms = Date.now() - started;
      const usage = (result.usage ?? {}) as Record<string, unknown>;
      const details = (usage.completion_tokens_details ?? {}) as Record<string, unknown>;
      const reasoning = usage.reasoning_tokens ?? details.reasoning_tokens ?? "?";
      const text = (result.choices?.[0]?.message?.content ?? "").trim();
      const right = text.includes(EXPECTED);
      console.log(`${v.label}`);
      console.log(
        `   ${right ? "CORRECT" : "WRONG  "}  ${String(ms).padStart(6)} ms  ` +
          `out ${String(usage.completion_tokens ?? "?").padStart(5)}  reasoning ${String(reasoning).padStart(5)}`
      );
      console.log(`   ${text.replace(/\s+/g, " ").slice(0, 150)}`);
    } catch (e) {
      // An unknown parameter is usually a 400 — that is an ANSWER (the provider refuses it), not a crash.
      const err = e as { status?: number; message?: string };
      console.log(`${v.label}`);
      console.log(`   REJECTED  ${err.status ?? ""} ${String(err.message ?? e).slice(0, 160)}`);
    }
    console.log("");
  }
}

void main();
