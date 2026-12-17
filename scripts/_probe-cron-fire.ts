// Throwaway: did the 06:30 cron actually run? The ledger (tool_events, name='llm_call') is the breadcrumb:
// every model call writes one row. My manual runs are the ones I started; anything else is the cron.
// Run: node --env-file=.env.local --import tsx scripts/_probe-cron-fire.ts
import { createServiceClient } from "../src/lib/supabase";

interface Row {
  id: string;
  created_at: string;
  duration_ms: number | null;
  args: Record<string, unknown> | null;
  error: string | null;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  // Newest first: with ascending + limit 200 the window's OLDEST rows win and today is cut off
  // (the same trap as _probe-usage-days.ts).
  const since = new Date(Date.now() - 80 * 3600_000).toISOString();
  const { data, error } = await db
    .from("tool_events")
    .select("id,created_at,duration_ms,args,error")
    .eq("name", "llm_call")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);

  console.log(`llm_call rows since ${since} (UTC): ${(data ?? []).length}\n`);
  for (const r of ((data ?? []) as Row[]).slice().reverse()) {
    const vienna = new Date(r.created_at).toLocaleString("de-AT", { timeZone: "Europe/Vienna" });
    const a = r.args ?? {};
    const model = String(a.model ?? "?");
    const prompt = Number(a.promptTokens ?? a.prompt_chars ?? 0);
    console.log(
      `${vienna}  ${String(r.duration_ms ?? "?").padStart(6)}ms  ${model}  prompt=${prompt}  ${r.error ? `FEHLER ${r.error.slice(0, 60)}` : "ok"}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
