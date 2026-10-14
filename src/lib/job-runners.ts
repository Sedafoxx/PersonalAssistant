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

import { logChatMessages } from "./chat-log";
import { claimJob, completeJob, markJobNotified, retryOrFail, type Job } from "./jobs";
import { pushToAll } from "./notify-run";
import { weeklyReview } from "./weekly-review";

export type JobRunner = (job: Job) => Promise<string>;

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

/** The first line of a result, short enough for a notification body. */
function headline(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  return line.length > 140 ? `${line.slice(0, 137)}…` : line;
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
    const result = await runner(job);
    await completeJob(job.id, result);

    // 1. the answer, where he asked for it.
    if (job.conversation_id) {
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
