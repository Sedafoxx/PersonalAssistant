// Throwaway: is the daily radar actually producing its three items a day? Rows per day, last ten days.
// Run: node --env-file=.env.local --import tsx scripts/_probe-radar-days.ts
import { createServiceClient } from "../src/lib/supabase";

interface Row {
  day: string;
  title: string;
  score: number | null;
  tag: string | null;
  outlet: string | null;
  created_at: string;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("role_news")
    .select("day,title,score,tag,outlet,created_at")
    .order("day", { ascending: false })
    .order("score", { ascending: false })
    .limit(120);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Row[];
  const byDay = new Map<string, Row[]>();
  for (const r of rows) {
    const d = String(r.day).slice(0, 10);
    byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  console.log(`${rows.length} Zeilen in role_news (max 120 gelesen)\n`);
  for (const [day, list] of byDay) {
    console.log(`${day}  ${list.length} Stueck   (zuerst geschrieben: ${list.map((r) => r.created_at.slice(11, 16)).join(", ")})`);
    for (const r of list) console.log(`    [${r.score ?? "?"}] ${r.tag ?? "?"} @${r.outlet ?? "?"} — ${r.title.slice(0, 90)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
