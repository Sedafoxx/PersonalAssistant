// Throwaway: at 22:40 he asked for the WEEK block, she wrote into the rotating POOL. What is the state now?
import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const db = createServiceClient();

  const goals = await db
    .from("goals")
    .select("id,title,status,kind,updated_at")
    .order("updated_at", { ascending: false })
    .limit(12);
  console.log("=== goals (newest 12 by update) ===");
  for (const g of (goals.data ?? []) as Record<string, unknown>[]) {
    console.log(`  ${String(g.status).padEnd(9)} ${String(g.updated_at).slice(0, 19)}  ${g.kind} · ${g.title}`);
  }

  const pool = await db.from("affirmations").select("text,archived,created_at").order("created_at", { ascending: true });
  console.log(`\n=== the pool: ${(pool.data ?? []).length} rows ===`);
  for (const a of (pool.data ?? []) as Record<string, unknown>[]) {
    console.log(`  ${a.archived ? "ARCHIVED" : "live    "} ${String(a.created_at).slice(0, 16)}  ${a.text}`);
  }

  const weeks = await db.from("week_goals").select("*").order("week_start", { ascending: false }).limit(5);
  console.log(`\n=== week_goals (newest 5) ===`);
  for (const w of (weeks.data ?? []) as Record<string, unknown>[]) {
    console.log(`  ${w.week_start} author=${w.author} lines=${JSON.stringify(w.lines)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
