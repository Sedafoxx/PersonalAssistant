// Throwaway: what did tonight's reflection turn actually write? The daily_reflections rows for the last four days
// and the registers that update_register touched at 00:38-00:39.
// Run: node --env-file=.env.local --import tsx scripts/_probe-tonight.ts
import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data, error } = await db.from("daily_reflections").select("*").gte("day", "2026-12-14").order("day");
  if (error) throw new Error(error.message);
  console.log("=== daily_reflections 14.-17.12");
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    console.log(`\n--- ${String(row.day)}`);
    for (const [k, v] of Object.entries(row)) {
      if (k === "day" || v === null || v === "") continue;
      const text = String(v).replace(/\s+/g, " ");
      console.log(`  ${k}: ${text.slice(0, 200)}${text.length > 200 ? "…" : ""}`);
    }
  }

  const reg = await db.from("registers").select("*").order("label");
  if (reg.error) throw new Error(reg.error.message);
  console.log("\n=== registers (haushalt / vorrat)");
  for (const row of (reg.data ?? []) as Record<string, unknown>[]) {
    const label = String(row.label ?? "");
    if (!/haushalt|vorrat/i.test(label)) continue;
    const blob = JSON.stringify(row);
    console.log(`\n--- ${label} (${blob.length} chars)`);
    console.log(blob.slice(0, 1200));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
