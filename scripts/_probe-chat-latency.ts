// Throwaway: he says "manchmal ist eine Nachricht von Nova schon ready, aber ich muss den Browser refreshen".
// THE QUESTION: does the answer arrive through the STREAM (ms after his message) or through the JOB (minutes later)?
// If it is the job, then the browser is not watching at that moment — and that is the thing to fix.
import { createServiceClient } from "../src/lib/supabase";

interface Msg {
  id: string;
  conversation_id: string | null;
  role: string;
  content: string;
  created_at: string;
}

interface Job {
  id: string;
  kind: string;
  status: string;
  conversation_id: string | null;
  created_at: string;
  not_before: string | null;
  started_at: string | null;
  finished_at: string | null;
  attempts: number | null;
  error: string | null;
  payload: Record<string, unknown> | null;
}

const secs = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 1000);

async function main(): Promise<void> {
  const db = createServiceClient();
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();

  const { data: msgs, error } = await db
    .from("chat_messages")
    .select("id,conversation_id,role,content,created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(error.message);
  const rows = (msgs ?? []) as Msg[];

  console.log(`chat_messages since ${since}: ${rows.length}`);

  // Pair each user turn with the next assistant row. A gap > 60 s means the answer did NOT come from the stream.
  let slow = 0;
  let emptyAnswer = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].role !== "user") continue;
    const next = rows[i + 1];
    if (!next || next.role !== "assistant") {
      console.log(`\n!! UNANSWERED user row at ${rows[i].created_at} · "${rows[i].content.slice(0, 70)}"`);
      continue;
    }
    const gap = secs(rows[i].created_at, next.created_at);
    if (!next.content.trim()) emptyAnswer++;
    if (gap > 60) {
      slow++;
      console.log(`\nSLOW ${gap}s  user ${rows[i].created_at} → assistant ${next.created_at}`);
      console.log(`   asked: "${rows[i].content.replace(/\s+/g, " ").slice(0, 90)}"`);
      console.log(`   said : "${next.content.replace(/\s+/g, " ").slice(0, 90)}"`);
    }
  }
  console.log(`\n${slow} answer(s) took >60 s · ${emptyAnswer} empty assistant row(s)`);

  const { data: jobs, error: jErr } = await db
    .from("jobs")
    .select("id,kind,status,conversation_id,created_at,not_before,started_at,finished_at,attempts,error,payload")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(200);
  if (jErr) throw new Error(jErr.message);
  const jobRows = (jobs ?? []) as Job[];
  const chatJobs = jobRows.filter((j) => j.kind === "chat_turn");
  console.log(`\njobs since ${since}: ${jobRows.length} (chat_turn: ${chatJobs.length})`);
  for (const j of chatJobs) {
    const waited = j.started_at ? secs(j.created_at, j.started_at) : null;
    const took = j.started_at && j.finished_at ? secs(j.started_at, j.finished_at) : null;
    const delay = j.not_before ? secs(j.created_at, j.not_before) : null;
    console.log(
      `  ${j.status.padEnd(8)} created ${j.created_at.slice(11, 19)} · notBefore +${delay}s · started +${waited}s · ran ${took}s · attempts ${j.attempts}${j.error ? ` · ERR ${j.error.slice(0, 60)}` : ""}`
    );
  }
  const byStatus = jobRows.reduce<Record<string, number>>((acc, j) => {
    acc[`${j.kind}:${j.status}`] = (acc[`${j.kind}:${j.status}`] ?? 0) + 1;
    return acc;
  }, {});
  console.log("all jobs by kind:status →", byStatus);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
