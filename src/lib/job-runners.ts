// WHAT THE JOBS ACTUALLY DO — and the two things that happen when one finishes.
//
// The queue mechanics live in jobs.ts and are deliberately ignorant of meaning; this file is the meaning.
// Keeping them apart is what lets the test drive the whole claim → run → complete cycle with a fake runner,
// no model call and no notification — and it is also why the push lives HERE and not in the queue: a queue
// that knows how to buzz a phone is a queue that cannot be tested without env vars.
//
// THE COMPLETION IS TWO ACTIONS, IN THIS ORDER:
//   1. the answer is POSTED INTO THE CONVERSATION, so the thing he asked for appears where he asked for it;
//   2. THEN a push goes out, because the work may well have finished while he was somewhere else.
// The push is idempotent (`notified_at`) for the same reason a reminder is: one job, one buzz.

import { getChatMessage, getConversationWindow, logChatMessages } from "./chat-log";
import { contentForModel } from "./media";
import { claimJob, completeJob, markJobNotified, retryOrFail, type Job } from "./jobs";
import { pushToAll } from "./notify-run";
import { weeklyReview } from "./weekly-review";
import { toPlainText } from "./inline-format";

/**
 * What a runner returns. A plain string is DELIVERED: posted into the conversation and pushed. An object with
 * `deliver: false` is recorded as the result but delivered to nobody — for work that turns out to be already
 * done, where posting would be a duplicate answer (the one failure this queue must never add).
 */
export type JobResult = string | { text: string; deliver?: boolean };
export type JobRunner = (job: Job) => Promise<JobResult>;

/**
 * The kinds. An UNKNOWN kind fails immediately (see below) instead of sitting in the queue for ever: a
 * misspelled kind is a bug in the caller, and a job that waits quietly for a runner that will never exist is
 * exactly the silent failure this whole codebase keeps designing against.
 */
export const JOB_RUNNERS: Record<string, JobRunner> = {
  /**
   * His first real customer for the queue: the weekly review takes ~35 seconds of thinking, which is the
   * worst possible thing to hold a request open for and the best possible thing to delegate.
   */
  weekly_review: async (job) => {
    const days = Number((job.payload as { days?: number }).days ?? 7) || 7;
    const review = await weeklyReview(days);
    return review.text;
  },

  /**
   * A CHAT TURN THAT OUTLIVED ITS REQUEST (2026-10-18).
   *
   * The route answers inside a stream with a 60-second ceiling; a turn that thinks longer is killed. The client
   * then enqueues the turn here (see /api/jobs/enqueue) and this finishes it: the same history, the same
   * context, the same assistant — and the generic completion below posts the answer into the conversation and
   * pushes once. That is the whole point of putting it in the queue rather than in a second endpoint: the
   * delivery already works and is already tested.
   *
   * The question is read BACK from the database rather than carried in the payload: his sentence is durable
   * since 2026-10-15, and one copy of a message is better than two that can disagree.
   */
  chat_turn: async (job) => {
    const payload = job.payload as { userMessageId?: string; clientId?: string | null };
    const conversationId = job.conversation_id;
    if (!conversationId) throw new Error("chat_turn needs a conversation");
    if (!payload.userMessageId) throw new Error("chat_turn needs the user message it answers");

    const question = await getChatMessage(payload.userMessageId);
    if (!question) throw new Error("that message no longer exists");
    if (question.conversation_id !== conversationId) {
      throw new Error("that message belongs to another conversation");
    }

    // IDEMPOTENT, AND THIS IS THE COMMON CASE: the route registers this job BEFORE it calls the model, so most
    // turns finish in-line and the answer is already there. Then this job is the safety net doing its rounds —
    // record that and deliver NOTHING, or he gets the same answer twice.
    const recent = await getConversationWindow(conversationId, { days: 2, maxTurns: 50 });
    if (recent.some((m) => m.role === "assistant" && m.created_at > question.created_at)) {
      return { text: "already answered in-line — nothing delivered", deliver: false };
    }

    // Imported dynamically for the same reason the route imports the claim check that way: this module is
    // loaded by every poke, and the assistant brings the tool definitions and half the app with it.
    const [{ runAssistant }, { buildAssistantContext }] = await Promise.all([
      import("./chat"),
      import("./coach"),
    ]);

    // A PICTURE IS A PICTURE (2026-11-23): the row stores the photo and the vision model's reading separately, so
    // the retry has to put the reading back in front of his words — exactly as the route does. Without this, a
    // turn rescued by the queue would answer "was ist auf dem Bild?" with no idea what the picture shows.
    const asked = contentForModel(question.content, question.media);

    const [history, userContext] = await Promise.all([
      // Everything BEFORE his sentence: the history as it was when he asked, which is what the route reads too.
      getConversationWindow(conversationId, { days: 2, maxTurns: 40, before: question.created_at }),
      buildAssistantContext({ intent: asked }).catch(() => undefined),
    ]);

    const reply = await runAssistant(
      [
        ...history.map((m) => ({
          role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
          content: contentForModel(m.content, m.media),
          // the cursor for the short-term summary (2026-12-22) — the same mapping the route does
          at: m.created_at,
        })),
        { role: "user" as const, content: asked },
      ],
      // lane "job": this turn was finished by the queue, not by the stream. The ledger now records which door a
      // turn came through, so "slow answers" can be split into "the model was slow" and "the stream gave up and
      // the queue finished it" instead of being one undifferentiated complaint.
      { userContext, conversationId, lane: "job" }
    );

    const answer = reply.split("[[CHOICES]]")[0].trim();
    if (!answer) throw new Error("the assistant returned nothing for that turn");
    return answer;
  },
};

export interface RunOutcome {
  /** The job that was handled, or null when the queue was empty (the cheap, common case). */
  ran: string | null;
  kind?: string;
  /** `queued` means it failed but went back in line — the word is the queue's, on purpose. */
  status: "idle" | "done" | "queued" | "failed";
  result?: string;
  error?: string;
}

/**
 * The first line of a result, short enough for a notification body.
 *
 * The marks come OFF here (2026-12-05): she is now allowed — and encouraged — to bold the key noun of a bullet,
 * and a push notification has no styles at all, so without this the buzz would read "**Gym** — dritte Einheit".
 * The message in the app keeps its formatting; only the notification is plain.
 */
function headline(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  const plain = toPlainText(line);
  return plain.length > 140 ? `${plain.slice(0, 137)}…` : plain;
}

/**
 * Claim ONE job and run it. Returns `idle` when there is nothing to do, which is what most pokes will find —
 * so this must stay cheap and must never throw for "empty queue".
 *
 * `runners` is injectable on purpose: the test passes a fake, so the atomic claim, the lease, the retry cap
 * and the completion can be driven for real without spending a model call or buzzing his phone.
 */
export async function runOneJob(
  runners: Record<string, JobRunner> = JOB_RUNNERS,
  opts: { leaseMinutes?: number } = {}
): Promise<RunOutcome> {
  const job = await claimJob(opts.leaseMinutes ?? 10);
  if (!job) return { ran: null, status: "idle" };

  const runner = runners[job.kind];
  if (!runner) {
    const status = await retryOrFail(job.id, `unknown job kind "${job.kind}"`, 1);
    return { ran: job.id, kind: job.kind, status, error: `unknown job kind "${job.kind}"` };
  }

  try {
    const raw = await runner(job);
    const result = typeof raw === "string" ? raw : raw.text;
    const deliver = typeof raw === "string" ? true : raw.deliver !== false;
    await completeJob(job.id, result);

    // 1. the answer, where he asked for it — unless the runner reported the work was already done.
    if (deliver && job.conversation_id) {
      await logChatMessages([{ role: "assistant", content: result }], {
        conversationId: job.conversation_id,
      });
      // 2. the buzz, and only when it actually reached a device — a push that failed must not be marked as
      //    delivered, or the one notification he was waiting for disappears with a green stamp on it.
      const reached = await pushToAll({
        title: "Nova ist fertig",
        body: headline(result),
        icon: "/icon-192.png",
      }).catch(() => 0);
      if (reached > 0) await markJobNotified(job.id);
    }

    return { ran: job.id, kind: job.kind, status: "done", result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = await retryOrFail(job.id, message);
    return { ran: job.id, kind: job.kind, status, error: message };
  }
}

/**
 * Drain up to `max` jobs in one request.
 *
 * `max` is 1 by default and should stay small: a real job here costs ~45 seconds of thinking, and a Hobby
 * route may only hold 60 — so two jobs in one poke is a request that gets killed halfway through the second
 * one. (A killed request is survivable — the lease puts the job back — but "survivable" is not "good": the
 * user waited for nothing.)
 *
 * `leaseMinutes` is short for the same reason: if the platform kills this request mid-job, the row comes back
 * within minutes instead of ten, so the next poke finishes what this one could not.
 */
export async function drainJobs(
  max = 1,
  runners: Record<string, JobRunner> = JOB_RUNNERS,
  opts: { leaseMinutes?: number } = {}
): Promise<RunOutcome[]> {
  const outcomes: RunOutcome[] = [];
  for (let i = 0; i < Math.max(1, max); i++) {
    const outcome = await runOneJob(runners, opts);
    outcomes.push(outcome);
    if (outcome.status === "idle") break;
  }
  return outcomes;
}
