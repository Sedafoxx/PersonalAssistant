// Throwaway: HOW LONG DOES THE REVIEW ACTUALLY TAKE, AND WHERE DO THE TOKENS GO?
//
// The end-to-end probe showed 64 seconds — more than a Hobby route's 60-second ceiling, which means a job run
// over HTTP would be killed and only the LEASE would save it (retry, kill, retry, and finally a failed job).
// So the budget has to be MEASURED, not guessed: reasoning tokens are the cost, and the answer is ~250 words.
//
// Run: MAX=6000 node --env-file=.env.local --import tsx scripts/_probe-review-budget.ts
import { llmClient, LLM_MODEL } from "../src/lib/llm";
import { gatherWeek, REVIEW_SYSTEM, weekPrompt } from "../src/lib/weekly-review";

async function main(): Promise<void> {
  const maxTokens = Number(process.env.MAX ?? 6000);
  // EFFORT=low runs the SAME prompt with the setting the shipped code now sends, so the two numbers are the A/B.
  const effort = process.env.EFFORT as "low" | "medium" | "high" | undefined;
  const sources = await gatherWeek(7);
  const started = Date.now();
  const res = await llmClient().chat.completions.create({
    model: LLM_MODEL,
    max_tokens: maxTokens,
    ...(effort ? { reasoning_effort: effort } : {}),
    messages: [
      { role: "system", content: REVIEW_SYSTEM },
      { role: "user", content: weekPrompt(sources) },
    ],
  });
  const seconds = Math.round((Date.now() - started) / 1000);
  const choice = res.choices?.[0];
  const message = choice?.message as unknown as Record<string, unknown> | undefined;
  const usage = (res.usage ?? {}) as Record<string, unknown> & {
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  const content = String(message?.content ?? "");

  console.log(`cap=${maxTokens}  effort=${effort ?? "default"}  seconds=${seconds}  finish_reason=${choice?.finish_reason}`);
  console.log(`prompt_tokens=${usage.prompt_tokens}  completion_tokens=${usage.completion_tokens}`);
  console.log(`reasoning_tokens=${usage.completion_tokens_details?.reasoning_tokens ?? "?"}`);
  console.log(`content: ${content.length} chars, ${content.split(/\s+/).filter(Boolean).length} words`);
  console.log(content.length === 0 ? "RESULT: EMPTY — the cap was eaten by the thinking" : "RESULT: an answer came back");
}

void main();
