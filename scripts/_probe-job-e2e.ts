// Throwaway: DOES THE WHOLE THING ACTUALLY WORK?
//
// The unit checks prove the queue's rules; this proves the FEATURE: a real job (the weekly review, ~35s of
// thinking) is queued, claimed and run by the worker, and its answer lands in the conversation as its own
// message — which is exactly the thing he described ("she told her assistant what to do ... and gets back to
// me").
//
// It uses a THROWAWAY conversation, never his active one, and removes everything it created: a test that
// posts into his real chat would be the eval-pollutes-live-data mistake from §16 of the work plan.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-job-e2e.ts

import { createConversation } from "../src/lib/conversations";
import { getConversationWindow } from "../src/lib/chat-log";
import { createServiceClient } from "../src/lib/supabase";
import { enqueueJob, jobsForConversation } from "../src/lib/jobs";
import { runOneJob } from "../src/lib/job-runners";

async function main(): Promise<void> {
  const db = createServiceClient();
  const convo = await createConversation({ originClientId: null });
  console.log(`throwaway conversation: ${convo.id}`);

  try {
    const { job, deduped } = await enqueueJob({
      kind: "weekly_review",
      payload: { days: 7 },
      conversationId: convo.id,
      requestedBy: "probe",
    });
    console.log(`queued: ${job?.id} (deduped=${deduped})`);

    const started = Date.now();
    const outcome = await runOneJob();
    console.log(`worker: status=${outcome.status} kind=${outcome.kind} in ${Math.round((Date.now() - started) / 1000)}s`);
    if (outcome.error) console.log(`  error: ${outcome.error}`);

    const jobs = await jobsForConversation(convo.id);
    const mine = jobs.find((j) => j.id === job?.id);
    console.log(`job row: status=${mine?.status} attempts=${mine?.attempts} notified=${!!mine?.notified_at}`);
    console.log(`result chars: ${(mine?.result ?? "").length}`);

    // THE POINT OF THE WHOLE FEATURE: is the answer in the conversation?
    const turns = await getConversationWindow(convo.id, { days: 1, maxTurns: 10 });
    const assistant = turns.filter((t) => t.role === "assistant");
    console.log(`\nconversation now holds ${turns.length} turn(s), ${assistant.length} from Nova:`);
    for (const turn of assistant) console.log(`  → ${turn.content.slice(0, 120).replace(/\n/g, " ")}…`);

    console.log(
      `\nVERDICT: ${assistant.length > 0 && mine?.status === "done" ? "the answer arrived as its own message" : "NOTHING ARRIVED"}`
    );
  } finally {
    // Everything this probe created, removed: the job, its messages, the throwaway conversation.
    await db.from("jobs").delete().eq("conversation_id", convo.id);
    await db.from("chat_messages").delete().eq("conversation_id", convo.id);
    await db.from("conversations").delete().eq("id", convo.id);
    console.log(`\ncleanup: the throwaway conversation and its messages are gone`);
  }
}

void main();
