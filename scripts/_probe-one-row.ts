// Throwaway: drive the WHOLE time-correction contract through the real tool layer, with no model in the
// loop, so "the correction was not applied" can be attributed to a seam or to the model — measured, not
// argued. Four routes, one row expected throughout.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-one-row.ts
import { executeTool } from "../src/lib/claude-tools";
import { createServiceClient } from "../src/lib/supabase";

async function show(db: ReturnType<typeof createServiceClient>, title: string, step: string) {
  const { data } = await db
    .from("items")
    .select("id,title,planned_time,status")
    .ilike("title", `%${title}%`);
  const rows = (data ?? []) as { id: string; planned_time: string | null }[];
  console.log(
    `${step.padEnd(28)} → ${rows.length} row(s), time ${rows.map((r) => r.planned_time ?? "--:--").join(", ") || "-"}`
  );
}

async function main(): Promise<void> {
  const title = `probe-corr-${Date.now().toString().slice(-4)}`;
  const db = createServiceClient();

  console.log("1) add_day_task 15:00");
  const first = await executeTool("add_day_task", { title, time: "15:00" });
  const id = (JSON.parse(first) as { task?: { id?: string } }).task?.id ?? "";
  await show(db, title, "   after add 15:00");

  console.log("\n2) add_day_task 16:00 (the case's route)");
  console.log("   ", (await executeTool("add_day_task", { title, time: "16:00" })).slice(0, 200));
  await show(db, title, "   after add 16:00");

  console.log("\n3) update_item { planned_time: '17:00' } (the other route)");
  console.log("   ", (await executeTool("update_item", { id, planned_time: "17:00" })).slice(0, 200));
  await show(db, title, "   after update planned_time 17:00");

  console.log("\n4) update_item { time: '18:00' } (the alias)");
  console.log("   ", (await executeTool("update_item", { id, time: "18:00" })).slice(0, 200));
  await show(db, title, "   after update time 18:00");

  await db.from("items").delete().ilike("title", `%${title}%`);
  console.log("\ncleaned up");
}

void main();
