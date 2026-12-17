// Throwaway: what did the REAL turn (DeepSeek, production) call for the same messages Luna replayed?
// Run: node --env-file=.env.local --import tsx scripts/_probe-today-tools.ts
import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("tool_events")
    .select("created_at,name,ok,args,error")
    .gte("created_at", "2026-12-17T06:00:00.000Z")
    .lte("created_at", "2026-12-17T08:00:00.000Z")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(error.message);
  let last = "";
  for (const e of (data ?? []) as Record<string, unknown>[]) {
    const t = new Date(String(e.created_at)).toLocaleTimeString("de-AT", {
      timeZone: "Europe/Vienna",
      hour: "2-digit",
      minute: "2-digit",
    });
    const name = String(e.name);
    if (name === "llm_call") {
      const a = (e.args ?? {}) as Record<string, unknown>;
      if (t !== last) {
        console.log(`\n── ${t} ──`);
        last = t;
      }
      console.log(`   llm ${String(a.model ?? "?")} ${String(e.duration_ms ?? "?")}ms out=${String(a.completionTokens ?? "?")}`);
      continue;
    }
    const args = JSON.stringify(e.args ?? {}).slice(0, 150);
    console.log(`   [${t}] ${name} ok=${e.ok} ${args}${e.error ? ` ERR ${String(e.error).slice(0, 120)}` : ""}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
