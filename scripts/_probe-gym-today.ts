// Throwaway: DID TODAY'S GYM SESSION LAND — in the ledger, with the detail, and in the line she reads back?
//
// What we built for this on 2026-12-05: `goal_evidence.note` (the sets, not just the date), `recentNotes` into her
// goals block ("zuletzt: …"), `habitLine` with "diese Woche X/Y", and the topic merge so gym facts stop scattering.
// So this prints, in order: the goal, its evidence rows with notes, today's tool calls around it, what SHE said
// today about gym, and finally the exact `habitLine` a conversation would carry.

import { createServiceClient } from "../src/lib/supabase";
import { getGoals } from "../src/lib/goals";
import { getHabitSummaries, habitLine } from "../src/lib/habits";
import { logicalDay } from "../src/lib/dates";

interface EvidenceRow {
  goal_id: string;
  day: string;
  source: string;
  note: string | null;
  created_at: string;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const today = logicalDay();
  console.log(`\n=== TODAY ${today} ===`);

  const goals = await getGoals("active");
  const gymGoals = goals.filter((g) => /gym|muskel|sport|kraft|fitness/i.test(g.title));
  console.log(`\n=== GYM-ISH GOALS (${gymGoals.length} of ${goals.length} active) ===`);
  for (const g of gymGoals) {
    console.log(`${g.id.slice(0, 8)}  "${g.title}"  ${JSON.stringify(g)}`);
  }
  const ids = gymGoals.map((g) => g.id);
  if (!ids.length) {
    console.log("no gym goal — stop");
    return;
  }

  const { data: ev } = await db
    .from("goal_evidence")
    .select("goal_id,day,source,note,created_at")
    .in("goal_id", ids)
    .order("day", { ascending: false })
    .limit(20);
  console.log(`\n=== EVIDENCE, last 20 rows (${(ev ?? []).length}) ===`);
  for (const row of (ev ?? []) as EvidenceRow[]) {
    const isToday = row.day === today ? " ← TODAY" : "";
    console.log(
      `${row.day}  ${row.goal_id.slice(0, 8)}  ${row.source.padEnd(10)}  ${row.note ? JSON.stringify(row.note) : "NO NOTE"}${isToday}`
    );
  }
  const todayRows = ((ev ?? []) as EvidenceRow[]).filter((r) => r.day === today);
  console.log(`\ntoday's rows: ${todayRows.length}; with a note: ${todayRows.filter((r) => r.note).length}`);

  const { data: events } = await db
    .from("tool_events")
    .select("name,args,ok,error,created_at")
    .gte("created_at", new Date(Date.now() - 14 * 3600_000).toISOString())
    .order("created_at", { ascending: true });
  const argc = (e: unknown): string => {
    const args = (e as { args: unknown }).args;
    return typeof args === "string" ? args : JSON.stringify(args ?? "");
  };
  const relevant = (events ?? []).filter((e) => {
    const row = e as { name: string };
    return /streak|evidence|gym|goal/i.test(row.name) || /gym|muskel|sport|bein|kraft/i.test(argc(e));
  });
  console.log(`\n=== TOOL CALLS in the last 14h touching goals/gym (${relevant.length}) ===`);
  for (const e of relevant) {
    const row = e as { name: string; ok: boolean; error: string | null; created_at: string };
    console.log(
      `${row.created_at.slice(11, 19)}  ${row.ok ? "ok  " : "FAIL"}  ${row.name}  ${argc(e).slice(0, 260)}${row.error ? "  ERR " + row.error.slice(0, 80) : ""}`
    );
  }

  const { data: msgs } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .gte("created_at", new Date(Date.now() - 30 * 3600_000).toISOString())
    .order("created_at", { ascending: true });
  const aboutGym = (msgs ?? []).filter((m) =>
    /gym|training|beine|brust|rücken|pull|push|sätze|wiederholung|kg\b/i.test((m as { content: string }).content)
  );
  console.log(`\n=== CHAT about gym, last 30h (${aboutGym.length}) ===`);
  for (const m of aboutGym) {
    const row = m as { role: string; content: string; created_at: string };
    console.log(`\n--- ${row.created_at.slice(0, 16)} ${row.role} ---\n${row.content.slice(0, 700)}`);
  }

  const summaries = await getHabitSummaries(ids);
  console.log(`\n=== WHAT THE LINE IN HER CONTEXT SAYS RIGHT NOW ===`);
  for (const g of gymGoals) {
    const s = summaries.get(g.id);
    console.log(`"${g.title}": ${s ? habitLine(s) : "(no summary)"}`);
    if (s) console.log(`   recentNotes: ${JSON.stringify(s.recentNotes ?? [])}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
