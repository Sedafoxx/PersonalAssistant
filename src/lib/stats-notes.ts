// "WHAT DID I ACTUALLY DO?" — the ledger's notes, for the Stats window (2026-12-06).
//
// The tab used to answer that with a XP-category bar chart whose source (journal_entries) has not been written to
// since 2026-09-06, a phone-usage card whose table does not exist in this project, and two cards that both said what
// happened today. Meanwhile the one store that knows WHAT he did — `goal_evidence.note`, added 2026-12-05 so that
// "was hab ich am Chest-Tag gemacht" could be answered — was never shown anywhere.
//
// This is that read, and nothing else: the last N days that have a note, with the goal they belong to. A day can
// carry several goals (a gym session and a page read), so the pair (day, goal) is the identity, not the day.

import { createServiceClient } from "./supabase";

export interface LedgerNote {
  day: string;
  goal: string;
  note: string;
}

function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * The most recent notes, newest day first. `days` bounds the window so an old session cannot sit at the top of a
 * page about this month; `limit` bounds the size, because this is a readout, not an archive.
 */
export async function recentLedgerNotes(limit = 8, days = 45): Promise<LedgerNote[]> {
  const db = createServiceClient();
  const from = shiftDay(new Date().toISOString().slice(0, 10), -days);
  const { data, error } = await db
    .from("goal_evidence")
    .select("day,goal_id,note")
    .not("note", "is", null)
    .gte("day", from)
    .order("day", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { day: string; goal_id: string; note: string | null }[];
  const withText = rows.filter((r) => (r.note ?? "").trim().length > 0);
  if (withText.length === 0) return [];

  const ids = [...new Set(withText.map((r) => r.goal_id))];
  const { data: goalRows } = await db.from("goals").select("id,title").in("id", ids);
  const titles = new Map(((goalRows ?? []) as { id: string; title: string }[]).map((g) => [g.id, g.title]));

  // One line per (day, goal): the ledger already enforces one row per day and source, but a day can genuinely have
  // two goals, and both belong in a "what did I do" list.
  const seen = new Set<string>();
  const out: LedgerNote[] = [];
  for (const r of withText) {
    const key = `${r.day}|${r.goal_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      day: r.day,
      goal: titles.get(r.goal_id) ?? "Ziel",
      note: (r.note ?? "").trim(),
    });
  }
  return out;
}
