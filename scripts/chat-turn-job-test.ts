// THE QUEUE FINISHES A TURN THE ROUTE COULD NOT — pinned (2026-10-18).
//
// WHY THIS IS A TEST AND NOT A PROBE.
//
// His whole complaint on 2026-10-18 was "i kinda get no responses": his messages were saved (2026-10-15) and
// the answers were dying with the 60-second ceiling. The queue now finishes what the stream cannot, and that
// promise is exactly the kind that silently breaks — a renamed payload field, a changed runner, a completion
// that stops posting into the conversation. Each of those would look fine in code review and leave him with
// silence again.
//
// So this drives the real thing, with a real model call and the real delivery:
//   1. a message is saved and NOT answered (the route is never called — this IS the failed turn)
//   2. a chat_turn job is queued for that message and ONE drain runs it
//   3. the answer must be in the conversation, after the question
//   4. a job with no message id must fail instead of posting anything
//
// It is in the `llm` tier because step 3 needs a model. Everything it creates is deleted at the end.

import { createServiceClient } from "../src/lib/supabase";
import { createConversation } from "../src/lib/conversations";
import { getChatMessage, getConversationWindow, logChatMessages } from "../src/lib/chat-log";
import { enqueueJob } from "../src/lib/jobs";
import { runOneJob } from "../src/lib/job-runners";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

async function main() {
  const db = createServiceClient();
  const conversation = await createConversation({ originClientId: "chat-turn-job-test" });
  const jobIds: string[] = [];

  try {
    // 1. THE FAILED TURN: his sentence exists, nothing answers it.
    const [userRowId] = await logChatMessages(
      [{ role: "user", content: "Was steht heute an? Nenne mir zwei Dinge, ganz kurz." }],
      { conversationId: conversation.id, startedAt: Date.now() }
    );
    const question = await getChatMessage(userRowId);
    check("1. the message is saved with no answer (the died turn)", !!question && question.role === "user");

    // 2. THE QUEUE TAKES IT.
    const { job } = await enqueueJob({
      kind: "chat_turn",
      conversationId: conversation.id,
      payload: { userMessageId: userRowId },
      requestedBy: "chat",
      dedupe: false,
    });
    if (job) jobIds.push(job.id);
    check("2. a chat_turn job is queued for that message", !!job && job.kind === "chat_turn");

    // 3. ONE DRAIN, AND THE ANSWER IS WHERE HE ASKED.
    const started = Date.now();
    const outcome = await runOneJob();
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const rows = await getConversationWindow(conversation.id, { days: 1, maxTurns: 50 });
    const last = rows[rows.length - 1];
    const answered =
      !!last &&
      last.role === "assistant" &&
      last.created_at > (question?.created_at ?? "") &&
      last.content.trim().length > 0;
    check(
      "3. the queue answered it, in the conversation, after the question",
      answered && outcome.status === "done",
      `${seconds}s, status=${outcome.status}, thread=${rows.map((r) => r.role[0]).join("")}`
    );

    // 4. THE COMMON CASE, AND THE ONE THAT MUST NOT BREAK: the route registers a job BEFORE it calls the model,
    //    so most turns finish in-line. The job then wakes up, finds the answer already there, and must deliver
    //    NOTHING — otherwise every successful turn would be answered twice, and the safety net would become the
    //    bug it exists to prevent.
    const beforeInline = (await getConversationWindow(conversation.id, { days: 1, maxTurns: 50 })).length;
    const { job: dupJob } = await enqueueJob({
      kind: "chat_turn",
      conversationId: conversation.id,
      payload: { userMessageId: userRowId },
      requestedBy: "chat",
      dedupe: false,
    });
    if (dupJob) jobIds.push(dupJob.id);
    const dupOutcome = await runOneJob();
    const afterInline = (await getConversationWindow(conversation.id, { days: 1, maxTurns: 50 })).length;
    check(
      "4. a job for a turn that already answered posts NOTHING (no duplicate replies)",
      dupOutcome.status === "done" && afterInline === beforeInline,
      `status=${dupOutcome.status}, ${beforeInline}→${afterInline} rows`
    );

    // 5. THE CONTRACT: no message id, no answer, nothing posted.
    const before = (await getConversationWindow(conversation.id, { days: 1, maxTurns: 50 })).length;
    const { job: badJob } = await enqueueJob({
      kind: "chat_turn",
      conversationId: conversation.id,
      payload: {},
      requestedBy: "chat",
      dedupe: false,
    });
    if (badJob) jobIds.push(badJob.id);
    const badOutcome = await runOneJob();
    const after = (await getConversationWindow(conversation.id, { days: 1, maxTurns: 50 })).length;
    check(
      "5. a job without its message fails instead of posting a guess",
      badOutcome.status !== "done" && after === before,
      `status=${badOutcome.status}`
    );
  } finally {
    await db.from("chat_messages").delete().eq("conversation_id", conversation.id);
    if (jobIds.length > 0) await db.from("jobs").delete().in("id", jobIds);
    await db.from("conversations").delete().eq("id", conversation.id);
    console.log(`cleanup: conversation, messages and ${jobIds.length} job(s) removed`);
  }

  console.log(`\n${failed === 0 ? "ALL PASSED" : `${failed} CHECK(S) FAILED`}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
