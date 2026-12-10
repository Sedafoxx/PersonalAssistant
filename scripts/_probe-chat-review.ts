// Throwaway for the day's review: (a) did the test runs leave residue in HIS data, (b) why did she say "Feiertag"?
import { createServiceClient } from "../src/lib/supabase";
import { listEventsInRange } from "../src/lib/calendar";

const MARKS = ["ZZEDIT", "Eval-", "Testsatz", "evalvorrat", "habit-test", "one-row-per-truth", "done-by-title"];

async function leftovers(): Promise<void> {
  const db = createServiceClient();
  console.log("=== residue from test runs in the LIVE data ===");

  for (const [table, columns] of [
    ["commitments", "id,text,status,created_at"],
    ["open_loops", "id,subject,thread,state,created_at"],
    ["items", "id,title,status,created_at"],
    ["memory_facts", "id,key,value,status,topic_id"],
    ["affirmations", "id,text,archived"],
  ] as const) {
    const { data, error } = await db.from(table).select(columns).limit(2000);
    if (error) {
      console.log(`\n${table}: ERROR ${error.message}`);
      continue;
    }
    const hits = ((data ?? []) as unknown as Record<string, unknown>[]).filter((r) =>
      MARKS.some((m) => JSON.stringify(r).toLowerCase().includes(m.toLowerCase()))
    );
    console.log(`\n${table}: ${hits.length} row(s) with a test marker`);
    for (const h of hits.slice(0, 12)) console.log("   ", JSON.stringify(h).slice(0, 220));
  }
}

async function calendar(): Promise<void> {
  console.log("\n=== his calendar, 6.–10.12. (where would 'Feiertag' come from?) ===");
  try {
    const events = await listEventsInRange("2026-12-06", "2026-12-10");
    for (const e of events) console.log(`  ${e.start ?? "?"} → ${e.end ?? "?"}  ${e.allDay ? "[ganztags] " : ""}${e.title}`);
  } catch (err) {
    console.log("  calendar could not be read:", err instanceof Error ? err.message : err);
  }
}

async function main(): Promise<void> {
  await leftovers();
  await calendar();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
