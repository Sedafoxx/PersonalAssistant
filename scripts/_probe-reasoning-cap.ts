// Throwaway: CAN THE REASONING BE CAPPED, AND WHAT DOES IT COST?
//
// Established by measurement on 2026-10-18:
//   * his morning had a model call of 123s producing 12,497 tokens, 11,742 of them REASONING
//   * the planning/answer calls all show 95% reasoning (2,000-5,000 tokens each)
//   * a 60-second ceiling therefore kills exactly the turns that matter, which is why he "gets no responses"
//
// So the question is not whether reasoning is expensive (it is, and it is measured) but whether this provider
// can be asked to think LESS for a chat turn. One 400 would answer that in a second; so would a cheaper call.
//
// The same planning-ish prompt is sent three ways and the token counts compared:
//   as-is · reasoning_effort: "low" · max_tokens: 1200
// Nothing here changes the app: it is a measurement with a throwaway prompt.

import { llmClient, LLM_MODEL } from "../src/lib/llm";

const PROMPT =
  "Plane meinen Tag. Ich habe: Zahnarzt um 15:00, ein KI-Projekt das ich organisieren muss, " +
  "Bouldern will ich auch, und kochen heute Abend. Sag mir kurz was wann dran ist.";

interface Variant {
  label: string;
  extra: Record<string, unknown>;
}

const VARIANTS: Variant[] = [
  { label: "as-is", extra: {} },
  { label: 'reasoning_effort "low"', extra: { reasoning_effort: "low" } },
  { label: 'reasoning_effort "minimal"', extra: { reasoning_effort: "minimal" } },
  { label: 'reasoning_effort "medium"', extra: { reasoning_effort: "medium" } },
  { label: "max_tokens 1200", extra: { max_tokens: 1200 } },
];

async function main() {
  console.log(`\n=== CAN THE THINKING BE CAPPED? (${LLM_MODEL}) ===\n`);
  for (const v of VARIANTS) {
    const started = Date.now();
    try {
      const res = await llmClient().chat.completions.create({
        model: LLM_MODEL,
        messages: [{ role: "user", content: PROMPT }],
        ...v.extra,
      } as never);
      const ms = Date.now() - started;
      const usage = res.usage as
        | { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } }
        | undefined;
      const reasoning = usage?.completion_tokens_details?.reasoning_tokens ?? 0;
      const text = res.choices?.[0]?.message?.content ?? "";
      console.log(
        `${v.label.padEnd(24)} ${String(ms).padStart(7)}ms  out=${String(usage?.completion_tokens ?? "?").padStart(5)}` +
          `  reasoning=${String(reasoning).padStart(5)}  answer=${String(text.length).padStart(4)}c`
      );
      console.log(`        ${text.slice(0, 140).replace(/\n/g, " ")}…`);
    } catch (err) {
      const ms = Date.now() - started;
      console.log(`${v.label.padEnd(24)} ${String(ms).padStart(7)}ms  REJECTED: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
