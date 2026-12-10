// Throwaway: WHICH NUMBERS ON THE STATS TAB ARE STILL ALIVE? His words (2026-12-06): "so many random stats — i
// think a rework is long overdue". A number that nothing writes any more is not a stat, it is a fossil; this prints
// the freshness of every source the tab renders, so the rework is decided by dates and counts, not taste.

import { createServiceClient } from "../src/lib/supabase";
import { logicalDay } from "../src/lib/dates";

interface Count {
  n: number;
  last: string | null;
}

async function freshness(
  table: string,
  col = "created_at",
  since?: string
): Promise<Count> {
  const db = createServiceClient();
  let q = db.from(table).select(col, { count: "exact" }).order(col, { ascending: false }).limit(1);
  if (since) q = q.gte(col, since);
  const { data, count, error } = await q;
  if (error) return { n: -1, last: `ERR ${error.message.slice(0, 40)}` };
  const first = (data ?? [])[0] as unknown as Record<string, string> | undefined;
  return { n: count ?? 0, last: first?.[col] ?? null };
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const today = logicalDay();
  const ago30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const ago90 = new Date(Date.now() - 90 * 86_400_000).toISOString();

  console.log(`\n=== FRESHNESS of every source the Stats tab reads (today ${today}) ===`);
  const rows: [string, Count][] = [
    ["journal_entries (all)", await freshness("journal_entries")],
    ["journal_entries (90d)", await freshness("journal_entries", "created_at", ago90)],
    ["app_usage (phone) 30d", await freshness("app_usage", "created_at", ago30)],
    ["reflections 30d", await freshness("reflections", "created_at", ago30)],
    ["goal_evidence 30d", await freshness("goal_evidence", "created_at", ago30)],
    ["items (todos/notes) 30d", await freshness("items", "created_at", ago30)],
    ["calendar_events 30d", await freshness("calendar_events", "created_at", ago30)],
    ["reward_events 30d", await freshness("reward_events", "created_at", ago30)],
    ["tool_events 30d", await freshness("tool_events", "created_at", ago30)],
  ];
  for (const [label, c] of rows) {
    console.log(`${label.padEnd(28)} ${String(c.n).padStart(6)} rows · last ${c.last?.slice(0, 16) ?? "never"}`);
  }

  // The five XP categories: does ANYTHING still add to them?
  const { data: stats } = await db
    .from("journal_entries")
    .select("created_at,stats")
    .order("created_at", { ascending: false })
    .limit(3);
  console.log(`\nlast journal stats payloads: ${JSON.stringify(stats ?? [])}`);

  // What the ledger can actually print as "what you did" — the material for a real record card.
  const { data: notes } = await db
    .from("goal_evidence")
    .select("day,source,note")
    .not("note", "is", null)
    .order("day", { ascending: false })
    .limit(12);
  console.log(`\n=== evidence notes (${(notes ?? []).length} of the last 12 days that HAVE one) ===`);
  for (const n of (notes ?? []) as { day: string; source: string; note: string }[]) {
    console.log(`${n.day}  ${n.source.padEnd(8)} ${n.note.slice(0, 120)}`);
  }

  const { data: timed } = await db
    .from("goal_evidence")
    .select("id", { count: "exact", head: true })
    .not("note", "is", null);
  console.log(`\ntotal evidence rows with a note: ${(timed as unknown as { count?: number })?.count ?? "?"}`);

  // Habits: what the streak table would say right now (the real content of a stats tab).
  const { data: goals } = await db
    .from("goals")
    .select("title,kind,habit_period,habit_target,status")
    .eq("status", "active")
    .neq("kind", "tree");
  console.log(`\n=== active streak goals (${(goals ?? []).length}) ===`);
  for (const g of (goals ?? []) as { title: string; kind: string; habit_period: string | null; habit_target: number | null }[]) {
    console.log(`${g.title.padEnd(30)} ${g.kind.padEnd(6)} ${g.habit_period ?? "-"} target ${g.habit_target ?? "-"}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
