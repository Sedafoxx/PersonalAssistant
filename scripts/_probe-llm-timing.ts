// Throwaway: WHERE DOES THE WAIT ACTUALLY COME FROM?
//
// His 2026-10-15 turns measured a median of 10.2s — and a FIVE-CHARACTER message with no tool call still cost
// 7.7-9.1s, while a 43.7s turn used one tool that took 0.5s. So the cost is the model, not the tools.
//
// Two candidates, and this tells them apart in one run:
//   (a) the provider is just slow (then even a tiny prompt costs ~8s), or
//   (b) the PROMPT is the cost (system prompt + memory + coach digest + history) — then a tiny prompt is fast
//       and an app-sized one is slow, and the lever is what we put in front of the model every turn.
//
// It also proves the new instrumentation works: each call should leave an `llm_call` row in tool_events.

import { llmClient, LLM_MODEL } from "../src/lib/llm";
import { createServiceClient } from "../src/lib/supabase";

async function measure(label: string, content: string): Promise<number> {
  const started = Date.now();
  const res = await llmClient().chat.completions.create({
    model: LLM_MODEL,
    messages: [{ role: "user", content }],
    max_tokens: 16,
  });
  const ms = Date.now() - started;
  const text = res.choices?.[0]?.message?.content ?? "";
  console.log(
    `  ${label.padEnd(22)} ${String(ms).padStart(6)}ms   prompt ${String(content.length).padStart(6)}c ` +
      `(~${res.usage?.prompt_tokens ?? "?"} tok) → reply ${text.length}c (${res.usage?.completion_tokens ?? "?"} tok)`
  );
  return ms;
}

async function main() {
  console.log(`\n=== THE MODEL FLOOR vs THE PROMPT (${LLM_MODEL}) ===`);

  const tiny = await measure("tiny prompt", "Antworte nur mit: ok");
  // Roughly what the chat route hands the model every turn: system prompt, memory, coach digest, history.
  const filler = "Nova-Kontext: Ziel Gesundheit, Aufgabe Zahnarzt anrufen, Erinnerung 18:00, Stimmung ruhig. ".repeat(230);
  const big = await measure("app-sized prompt", `${filler}\nAntworte nur mit: ok`);

  console.log(`\n  difference: ${(big - tiny).toFixed(0)}ms for ${(filler.length / 1000).toFixed(0)}k extra characters`);

  // The recorder is fire-and-forget (a diagnostic must never sit in a reply's way), so a row can land AFTER
  // the response returns. Wait, then read — otherwise you conclude the instrument is broken when it is not.
  await new Promise((r) => setTimeout(r, 1500));

  // Clean up the rows this probe just created, so the day's log stays his.
  const db = createServiceClient();
  const { data } = await db
    .from("tool_events")
    .select("id,name,duration_ms,result_chars,args,created_at")
    .eq("name", "llm_call")
    .gte("created_at", new Date(Date.now() - 120_000).toISOString())
    .order("created_at", { ascending: true });

  console.log(`\n=== THE INSTRUMENT (rows recorded for these calls) ===`);
  for (const row of data ?? []) {
    const r = row as { id: string; duration_ms: number | null; args: Record<string, unknown> | null };
    console.log(
      `  ${String(r.duration_ms).padStart(6)}ms  in=${r.args?.promptTokens ?? "?"}tok  out=${r.args?.completionTokens ?? "?"}tok  ` +
        `of which REASONING=${r.args?.reasoningTokens ?? "?"}tok  promptChars=${r.args?.promptChars}  messages=${r.args?.messages}`
    );
  }
  const ids = (data ?? []).map((r) => (r as { id: string }).id);
  if (ids.length > 0) {
    const { error } = await db.from("tool_events").delete().in("id", ids);
    console.log(error ? `cleanup FAILED: ${error.message}` : `cleanup: ${ids.length} probe row(s) removed`);
  }

  console.log(
    tiny < 3000 && big > tiny * 1.8
      ? `\nREADING: the provider is fast on a small prompt — the cost is WHAT WE SEND (prompt size / round trips).`
      : `\nREADING: a tiny prompt already costs ${(tiny / 1000).toFixed(1)}s, so the provider's floor dominates.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
