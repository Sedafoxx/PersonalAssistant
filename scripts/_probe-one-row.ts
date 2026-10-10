// Throwaway: drive the add_day_task seam with the EXACT args the correction turns use, so the
// one-row-per-truth failure is measured instead of guessed at (the eval only shows 15:00).
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-one-row.ts
import { executeTool } from "../src/lib/claude-tools";
import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const title = `probe-one-row-${Date.now().toString().slice(-4)}`;
  const db = createServiceClient();

  console.log("1st call:", await executeTool("add_day_task", { title, time: "15:00" }));
  console.log("2nd call:", await executeTool("add_day_task", { title, time: "16:00" }));

  const { data } = await db
    .from("items")
    .select("id,title,planned_time,planned_for,status")
    .eq("type", "todo")
    .ilike("title", `%${title}%`);
  console.log("rows:", data);

  await db.from("items").delete().ilike("title", `%${title}%`);
  console.log("cleaned up");
}

void main();
