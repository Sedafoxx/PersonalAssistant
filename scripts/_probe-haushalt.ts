// Throwaway: did tonight's double update_register leave a duplicate entry in the household register?
// Run: node --env-file=.env.local --import tsx scripts/_probe-haushalt.ts
import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .select("key,value,status,updated_at")
    .or("key.ilike.%haushalt%,key.ilike.%vorrat%,key.ilike.%tableau%,key.ilike.%lichterketten%")
    .order("updated_at", { ascending: false })
    .limit(40);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    console.log(
      `${String(row.key).padEnd(28)} ${String(row.status).padEnd(10)} ${String(row.value).slice(0, 120)}  (${String(
        row.updated_at
      ).slice(0, 16)})`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
