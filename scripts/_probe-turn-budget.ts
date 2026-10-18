// Throwaway: DOES A REAL TURN NOW FIT INSIDE THE 60-SECOND CEILING?
//
// The reasoning cap (reasoning_effort "low") was measured on a bare prompt. This drives the REAL assistant —
// the same `runAssistant` the route calls, with the real system prompt and the real tool definitions — and
// times it end to end, then reads back what the model calls actually cost.
//
// The question is read-only on purpose ("what's on today"): it exercises list_calendar_events / get_overview
// and cannot write to his day. Nothing is created, moved or deleted.

import { runAssistant } from "../src/lib/chat";
import { createServiceClient } from "../src/lib/supabase";

async function main() {
  const started = Date.now();
  const reply = await runAssistant([
    { role: "user", content: "Was steht heute an? Nenne mir drei Dinge, ganz kurz." },
  ]);
  const seconds = (Date.now() - started) / 1000;

  console.log(`\n=== A REAL TURN, END TO END ===`);
  console.log(`wall time: ${seconds.toFixed(1)}s   reply: ${reply.length}c`);
  console.log(`  ${reply.slice(0, 200).replace(/\n/g, " ")}`);
  console.log(
    seconds < 60
      ? `\nFITS — under the 60s ceiling, with room for another round trip.`
      : `\nSTILL OVER — ${seconds.toFixed(0)}s would be killed in production.`
  );

  // What the model calls in this turn actually cost.
  await new Promise((r) => setTimeout(r, 1200));
  const db = createServiceClient();
  const { data } = await db
    .from("tool_events")
    .select("name,duration_ms,args,created_at")
    .eq("name", "llm_call")
    .gte("created_at", new Date(started - 5000).toISOString())
    .order("created_at", { ascending: true });

  const rows = (data ?? []) as { duration_ms: number | null; args: Record<string, unknown> | null }[];
  let reasoning = 0;
  let modelMs = 0;
  for (const r of rows) {
    const tokens = Number(r.args?.reasoningTokens ?? 0);
    reasoning += tokens;
    modelMs += r.duration_ms ?? 0;
  }
  console.log(
    `\nmodel calls: ${rows.length}   model time: ${(modelMs / 1000).toFixed(1)}s of the ${seconds.toFixed(1)}s   ` +
      `reasoning tokens: ${reasoning}`
  );

  const ids = (data ?? []).map((r) => (r as { id?: string }).id).filter(Boolean) as string[];
  // The llm_call rows are the instrument's breadcrumbs, not a record of his day; keep the table tidy.
  if (ids.length > 0) await db.from("tool_events").delete().in("id", ids);
  console.log(`cleanup: ${ids.length} probe breadcrumb(s) removed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
