// Throwaway: the RAW timestamps, because the first probe returned "every wait is 0.0s and no turn used a
// tool" while the same day recorded 62 tool calls. Two facts that cannot both be true, so one of my
// assumptions about the data is wrong. This prints exactly what is stored — message instants to the
// millisecond, and every tool event — and nothing else.

import { createServiceClient } from "../src/lib/supabase";

async function main() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const db = createServiceClient();

  const { data: msgs } = await db
    .from("chat_messages")
    .select("id,role,content,created_at,conversation_id,client_id")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });

  console.log(`\n=== MESSAGES (${(msgs ?? []).length}), instants to the millisecond ===`);
  for (const m of msgs ?? []) {
    const row = m as { role: string; created_at: string; content: string; conversation_id: string | null; client_id?: string | null };
    console.log(
      `${row.created_at}  ${row.role.padEnd(9)} ${String(row.content.length).padStart(4)}c  conv=${(row.conversation_id ?? "-").slice(0, 8)}  client=${(row.client_id ?? "-").slice(0, 12)}`
    );
  }

  const { data: evs } = await db
    .from("tool_events")
    .select("name,ok,error,duration_ms,created_at,conversation_id")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });

  console.log(`\n=== TOOL EVENTS (${(evs ?? []).length}) ===`);
  for (const e of evs ?? []) {
    const row = e as { name: string; ok: boolean; error: string | null; duration_ms: number | null; created_at: string; conversation_id: string | null };
    console.log(
      `${row.created_at}  ${row.ok ? "ok  " : "FAIL"}  ${String(row.duration_ms ?? "-").padStart(6)}ms  ${row.name}${row.error ? "  — " + row.error.slice(0, 90) : ""}`
    );
  }

  // The one question the events must answer: is the per-call timing actually populated, or is the column
  // there and empty (which would make every "it was slow" claim unprovable)?
  const withTiming = (evs ?? []).filter((e) => (e as { duration_ms: number | null }).duration_ms != null).length;
  console.log(`\nevents with a duration recorded: ${withTiming} of ${(evs ?? []).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
