// Throwaway: WHAT COMES BACK? The review call returns empty text even with a 3000-token budget, so the
// answer is in the response shape — a thinking model can put its words in another field, and guessing at
// that from the symptom is how you "fix" the wrong thing twice.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-review-response.ts
import { llmClient, LLM_MODEL } from "../src/lib/llm";
import { gatherWeek, weekPrompt, REVIEW_SYSTEM } from "../src/lib/weekly-review";

async function main(): Promise<void> {
  const sources = await gatherWeek(7);
  const res = await llmClient().chat.completions.create({
    model: LLM_MODEL,
    max_tokens: 3000,
    messages: [
      { role: "system", content: REVIEW_SYSTEM },
      { role: "user", content: weekPrompt(sources) },
    ],
  });

  const choice = res.choices?.[0];
  const message = choice?.message as unknown as Record<string, unknown> | undefined;
  console.log(`model=${LLM_MODEL}  finish_reason=${choice?.finish_reason}`);
  console.log(`usage=${JSON.stringify(res.usage ?? {})}`);
  console.log(`message keys: ${Object.keys(message ?? {}).join(", ") || "(none)"}`);
  console.log(`content chars: ${String(message?.content ?? "").length}`);
  console.log(`content: ${String(message?.content ?? "").slice(0, 200) || "(EMPTY)"}`);
  console.log(`reasoning_content chars: ${String(message?.reasoning_content ?? "").length}`);
  console.log(`reasoning head: ${String(message?.reasoning_content ?? "").slice(0, 300) || "(none)"}`);
}

void main();
