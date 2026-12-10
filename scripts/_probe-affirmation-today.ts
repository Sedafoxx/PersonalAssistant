// Throwaway: he got no custom affirmation today. Which link failed? (tool_events IS the ledger: name='llm_call'.)
import { createServiceClient } from "../src/lib/supabase";
import { logicalDay } from "../src/lib/dates";
import { getIntention } from "../src/lib/intention";
import { getDayAffirmation } from "../src/lib/affirmation-day";

async function main(): Promise<void> {
  const db = createServiceClient();
  const day = logicalDay();
  console.log(`logical day: ${day}`);

  const intention = await getIntention(day);
  console.log(`intention: ${intention ? `${intention.impact?.slice(0, 40)}… created ${intention.created_at} updated ${intention.updated_at}` : "NONE"}`);
  console.log(`today's day_affirmations row: ${JSON.stringify(await getDayAffirmation(day))}`);

  // Every tool event today, by name — no column guessing.
  const since = `${day}T00:00:00Z`;
  const { data: events, error } = await db
    .from("tool_events")
    .select("*")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) console.log(`tool_events error: ${error.message}`);
  const rows = (events ?? []) as Record<string, unknown>[];
  console.log(`\ntool_events today: ${rows.length}`);
  const byName = new Map<string, number>();
  for (const r of rows) byName.set(String(r.name), (byName.get(String(r.name)) ?? 0) + 1);
  console.log("by name:", Object.fromEntries(byName));

  const interesting = rows.filter((r) => /save_intention|llm_call|affirmation/i.test(String(r.name)));
  console.log(`\nsave_intention / llm_call rows (${interesting.length}):`);
  for (const r of interesting.slice(0, 40)) {
    console.log(`  ${r.created_at} ${r.name} ok=${r.ok} ${JSON.stringify(r.args ?? {}).slice(0, 140)}${r.error ? ` ERR ${String(r.error).slice(0, 80)}` : ""}`);
  }

  // Did ANY save_intention ever happen? (sanity: the tool event name)
  const any = await db.from("tool_events").select("name,created_at").eq("name", "save_intention").order("created_at", { ascending: false }).limit(5);
  console.log(`\nsave_intention events ever: ${JSON.stringify(any.data)} ${any.error ? `ERR ${any.error.message}` : ""}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
