// Throwaway: how much does a real day of Nova actually cost in tokens? Last 7 days, per model, per day.
import { createServiceClient } from "../src/lib/supabase";

interface Row {
  created_at: string;
  args: Record<string, unknown> | null;
  duration_ms: number | null;
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

async function main(): Promise<void> {
  const db = createServiceClient();
  const since = new Date(Date.now() - 8 * 86_400_000).toISOString();
  // NEWEST FIRST, then flip: Supabase/PostgREST caps a response at 1000 rows, so an ASCENDING
  // query with a limit silently returns the OLDEST 1000 and the newest days vanish from the report
  // (measured 2026-12-11: 12-09..12-11 were missing entirely, and the totals looked plausible).
  const { data, error } = await db
    .from("tool_events")
    .select("created_at,args,duration_ms")
    .eq("name", "llm_call")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(4000);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Row[];
  console.log(`llm calls in the last 8 days: ${rows.length}\n`);

  interface Day {
    calls: number;
    prompt: number;
    cached: number;
    completion: number;
    reasoning: number;
    ms: number[];
    models: Map<string, number>;
  }
  const days = new Map<string, Day>();
  for (const r of rows) {
    const a = (r.args ?? {}) as Record<string, unknown>;
    const day = String(r.created_at).slice(0, 10);
    const d =
      days.get(day) ??
      { calls: 0, prompt: 0, cached: 0, completion: 0, reasoning: 0, ms: [] as number[], models: new Map<string, number>() };
    d.calls++;
    d.prompt += n(a.promptTokens);
    d.cached += n(a.cachedTokens);
    d.completion += n(a.completionTokens);
    d.reasoning += n(a.reasoningTokens);
    if (r.duration_ms) d.ms.push(r.duration_ms);
    const m = String(a.model ?? "?");
    d.models.set(m, (d.models.get(m) ?? 0) + 1);
    days.set(day, d);
  }

  const byDay = [...days.entries()].sort(([a], [b]) => a.localeCompare(b));

  for (const [day, d] of byDay) {
    const sorted = [...d.ms].sort((a, b) => a - b);
    const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] / 1000 : 0;
    const models = [...d.models.entries()].map(([m, c]) => `${m}×${c}`).join(" ");
    console.log(
      `${day} · ${String(d.calls).padStart(3)} calls · prompt ${d.prompt.toLocaleString()} (cached ${d.cached.toLocaleString()}) · completion ${d.completion.toLocaleString()} (reasoning ${d.reasoning.toLocaleString()}) · median ${med.toFixed(1)}s · ${models}`
    );
  }

  // LIST PRICES, stated so he can check them: gpt-5 $1.25/M input, $0.125/M cached input, $10/M output.
  // DeepSeek's own rate card is not something this script should guess — the ratio it prints is tokens, not money.
  console.log("\nwith gpt-5 LIST prices ($1.25/M in, $0.125/M cached, $10/M out):");
  for (const [day, d] of byDay) {
    const fresh = Math.max(0, d.prompt - d.cached);
    const usd = (fresh / 1e6) * 1.25 + (d.cached / 1e6) * 0.125 + (d.completion / 1e6) * 10;
    console.log(`  ${day}: $${usd.toFixed(2)}  (fresh ${(fresh / 1000).toFixed(0)}k, cached ${(d.cached / 1000).toFixed(0)}k, out ${(d.completion / 1000).toFixed(1)}k)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
