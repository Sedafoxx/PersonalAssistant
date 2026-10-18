// Throwaway: DID THE CLIENT EVER ASK THE QUEUE TO FINISH A TURN?
//
// The queue is live and its runner is proven, so if his 11:20 turn died unanswered and NO chat_turn job exists,
// then the client never enqueued it — and the reason will be on the client side (a cached bundle, a failed
// fetch, a panel path that never ran). That is a different bug from the one I fixed, and it must be seen.

import { createServiceClient } from "../src/lib/supabase";

async function main() {
  const db = createServiceClient();
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const { data, error } = await db
    .from("jobs")
    .select("id,kind,status,payload,conversation_id,created_at,started_at,finished_at,error,attempts")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Record<string, unknown>[];
  console.log(`\n=== JOBS CREATED TODAY: ${rows.length} ===`);
  for (const j of rows) {
    console.log(
      `  ${String(j.created_at).slice(11, 19)}  ${String(j.kind).padEnd(12)} ${String(j.status).padEnd(8)} ` +
        `attempts=${j.attempts} payload=${JSON.stringify(j.payload).slice(0, 80)}` +
        `${j.error ? `\n        └─ ${String(j.error).slice(0, 200)}` : ""}`
    );
  }

  // The last messages of today's thread, so "no answer" is visible next to "no job".
  const { data: msgs } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });
  const all = (msgs ?? []) as { role: string; content: string; created_at: string }[];
  console.log(`\n=== TODAY'S LAST SIX MESSAGES ===`);
  for (const m of all.slice(-6)) {
    console.log(`  ${String(m.created_at).slice(11, 19)}  ${m.role.padEnd(9)} ${m.content.slice(0, 70).replace(/\n/g, " ")}`);
  }
  const lastUser = [...all].reverse().find((m) => m.role === "user");
  const answeredAfter =
    lastUser && all.some((m) => m.role === "assistant" && m.created_at > lastUser.created_at);
  console.log(
    `\nlast message from him: ${lastUser?.created_at.slice(11, 19) ?? "-"}   answered after it: ${answeredAfter ? "yes" : "NO"}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
