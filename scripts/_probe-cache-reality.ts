// Throwaway: DOES THE PROVIDER REPORT A CACHE HIT, AND ON WHAT?
//
// The fixed prefix is 17,923 tokens of every call — 63 tool schemas (12,136) plus the built prompt (5,788) — against
// a measured average of 18,484 prompt tokens per call. Whether that is expensive or nearly free depends entirely on
// the provider's context cache, and the ledger never recorded it. So: ONE real call, the exact shape production
// sends, and the raw `usage` printed. No guessing about pricing, no deploy needed to find out.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-cache-reality.ts

import { TOOL_DEFINITIONS } from "../src/lib/claude-tools";
import { assistantSystemPrompt, liveContextBlock } from "../src/lib/chat";
import { llmClient, LLM_MODEL } from "../src/lib/llm";

async function main(): Promise<void> {
  const client = llmClient();
  const system = `${assistantSystemPrompt()}${liveContextBlock("probe: keine Nutzerdaten")}`;

  console.log(`asking ${LLM_MODEL} with ${TOOL_DEFINITIONS.length} tools and a ${system.length}-char system message…`);
  const started = Date.now();
  const result = (await client.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      { role: "system", content: system },
      { role: "user", content: "Antworte in einem Satz: bist du da?" },
    ],
    tools: TOOL_DEFINITIONS,
    max_tokens: 40,
  } as never)) as unknown as {
    usage?: Record<string, unknown>;
    choices?: { message?: { content?: string } }[];
  };

  console.log(`\nreplied in ${Date.now() - started} ms: ${(result.choices?.[0]?.message?.content ?? "").slice(0, 120)}`);
  console.log("\n=== raw usage ===");
  console.log(JSON.stringify(result.usage ?? null, null, 2));

  const usage = (result.usage ?? {}) as Record<string, number | undefined>;
  const prompt = usage.prompt_tokens ?? 0;
  const hit = usage.prompt_cache_hit_tokens ?? usage.cached_tokens ?? undefined;
  const miss = usage.prompt_cache_miss_tokens ?? undefined;
  console.log(
    hit === undefined
      ? "\nThe provider did NOT report a cache split: prompt caching cannot be measured from usage alone."
      : `\ncache: ${hit.toLocaleString("de-AT")} of ${prompt.toLocaleString("de-AT")} prompt tokens were HIT ` +
          `(${Math.round((hit / Math.max(prompt, 1)) * 100)}%)${miss !== undefined ? `, ${miss.toLocaleString("de-AT")} missed` : ""}`
  );

  // THE SECOND CALL, IN THE SAME PROCESS: the prefix is now in the provider's cache (if it keeps one), and a hit
  // here is what EVERY step of a tool loop would get.
  console.log("\nsecond call, same prefix — this is the shape of a tool-loop step:");
  const again = (await client.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      { role: "system", content: system },
      { role: "user", content: "Antworte in einem Satz: bist du da?" },
    ],
    tools: TOOL_DEFINITIONS,
    max_tokens: 20,
  } as never)) as unknown as { usage?: Record<string, number | undefined> };
  const u2 = again.usage ?? {};
  console.log(JSON.stringify(u2, null, 2));
  const hit2 = u2.prompt_cache_hit_tokens ?? u2.cached_tokens;
  console.log(
    hit2 === undefined
      ? "no cache split reported on the second call either"
      : `second call: ${hit2.toLocaleString("de-AT")} of ${(u2.prompt_tokens ?? 0).toLocaleString("de-AT")} prompt tokens HIT`
  );
}

void main();
