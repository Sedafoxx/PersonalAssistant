// Throwaway: THE CONTENT OF THE DAY, IN FULL.
//
// The no-answers probe truncates every message to 90 characters, which is enough to see that a turn happened and
// not enough to judge what was said. This prints three things in full:
//   1. the windows where the log looked wrong (the date confusion at 02:44, the last exchange at 20:01)
//   2. every `add_affirmation` call WITH ITS ARGUMENTS — seven of them failed with "what is the sentence?", and
//      the arguments are the only place that says whether the model sent nothing or the schema lost it
//   3. the verification failures with the claim that tripped them
//
// Read-only: nothing is written, nothing is deleted.

import { createServiceClient } from "../src/lib/supabase";

interface Msg {
  role: string;
  content: string;
  created_at: string;
}

function at(iso: string): string {
  return String(iso).slice(11, 19);
}

async function main() {
  const db = createServiceClient();
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const { data: msgs } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });
  const all = (msgs ?? []) as Msg[];

  const window = (from: string, to: string) => {
    console.log(`\n=== ${from} – ${to} ===`);
    for (const m of all) {
      const t = at(m.created_at);
      if (t >= from && t <= to) {
        console.log(`\n[${t}] ${m.role.toUpperCase()}`);
        console.log(m.content.replace(/\n{3,}/g, "\n\n").trim());
      }
    }
  };

  window("02:43:00", "02:56:00");
  window("19:59:00", "20:05:00");

  const { data: affirm } = await db
    .from("tool_events")
    .select("created_at,ok,args,error")
    .eq("name", "add_affirmation")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });
  console.log(`\n=== add_affirmation CALLS TODAY: ${(affirm ?? []).length} ===`);
  for (const r of (affirm ?? []) as Record<string, unknown>[]) {
    console.log(
      `  ${at(String(r.created_at))}  ok=${r.ok}  args=${JSON.stringify(r.args)}` +
        `${r.error ? `  error=${String(r.error)}` : ""}`
    );
  }

  const { data: ver } = await db
    .from("tool_events")
    .select("created_at,args,error")
    .eq("name", "verification")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });
  console.log(`\n=== VERIFICATION EVENTS TODAY: ${(ver ?? []).length} ===`);
  for (const r of (ver ?? []) as Record<string, unknown>[]) {
    console.log(`  ${at(String(r.created_at))}  ${String(r.error ?? "").slice(0, 120)}`);
  }

  console.log(`\n=== TOTALS ===`);
  console.log(`  messages ${all.length} (him ${all.filter((m) => m.role === "user").length}, her ${all.filter((m) => m.role === "assistant").length})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
