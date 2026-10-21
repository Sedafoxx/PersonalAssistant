// JOBS — the queue behind "Nova has an assistant" (his ask, 2026-10-14).
//
// He described the shape himself: "imagine Nova has an assistant that does things for her and gets back to
// me once she told her assistant what to do". This file is the queue that makes that literal.
//
// WHY A DURABLE QUEUE AND NOT A BACKGROUND FUNCTION: measured on this plan, a Vercel cron may run ONCE A
// DAY ("Hobby accounts are limited to daily cron jobs"), so nothing on the server can drive a worker by
// itself. The work is therefore PULLED — by the tab that is open, by his phone, or by the morning and
// evening notification runs — and a pulled worker must be able to die at any moment without losing the job.
// That is what the lease and the reclaim sweep in migration 0049 buy, and it is the difference between a
// queue and a pile of rows.
//
// WHAT THIS FILE IS NOT: it does not know what a job MEANS. The kinds and what they actually do live in
// job-runners.ts, and the push on completion lives there too — keeping this file pure is what lets the tests
// run the whole claim/run/complete cycle with a fake executor, no model call and no notification.

import { createServiceClient } from "./supabase";

export type JobStatus = "queued" | "running" | "done" | "failed";

export interface Job {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  lease_until: string | null;
  result: string | null;
  error: string | null;
  conversation_id: string | null;
  requested_by: string | null;
  notified_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

const JOB_COLS =
  "id,kind,payload,status,attempts,lease_until,result,error,conversation_id,requested_by,notified_at,created_at,started_at,finished_at";

export interface EnqueueInput {
  kind: string;
  payload?: Record<string, unknown>;
  /** Where the answer belongs. The result is posted here when the job finishes. */
  conversationId?: string | null;
  /**
   * Do not claim before this instant (2026-10-20). A `chat_turn` sets it to +90s: its own stream answers the turn
   * in-line and has 60 to do it, so a job that could start immediately would race the stream and produce the second
   * answer he saw twice in one evening. The claim honours this in SQL — see migration 0051.
   */
  notBefore?: Date | null;
  /** "chat" | "phone" | "morning" | "evening" — provenance, for the question "where did this come from?". */
  requestedBy?: string;
  /**
   * Whether to collapse onto an already-queued job of the same kind for this conversation (default true).
   * `chat_turn` passes false: two failed turns are two DIFFERENT questions, and the per-conversation dedupe
   * would swallow the second one. That caller does its own check on the message id instead (2026-10-18).
   */
  dedupe?: boolean;
}

/**
 * One job per intention, not per click.
 *
 * If the same kind is already waiting for the same conversation, that job is RETURNED instead of a second
 * one being created. He can ask for his week twice in a minute; he should not pay for it twice, and two
 * answers arriving minutes apart for one question is exactly the kind of noise that reads as unreliability.
 * (The window is `queued` only: a job that is already RUNNING is a different case — the second request would
 * have nothing to attach to, so it enqueues and the results are both his.)
 */
export async function enqueueJob(input: EnqueueInput): Promise<{ job: Job | null; deduped: boolean }> {
  const db = createServiceClient();

  if (input.dedupe !== false && input.conversationId) {
    const { data: existing } = await db
      .from("jobs")
      .select(JOB_COLS)
      .eq("kind", input.kind)
      .eq("conversation_id", input.conversationId)
      .eq("status", "queued")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (existing) return { job: existing as Job, deduped: true };
  }

  const { data, error } = await db
    .from("jobs")
    .insert({
      kind: input.kind,
      payload: input.payload ?? {},
      conversation_id: input.conversationId ?? null,
      requested_by: input.requestedBy ?? "chat",
      not_before: input.notBefore ? input.notBefore.toISOString() : null,
    })
    .select(JOB_COLS)
    .maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "the job could not be queued");
  return { job: data as Job, deduped: false };
}

/**
 * Claim exactly one job, or nothing.
 *
 * `claim_job()` in Postgres does three things in ONE transaction: reclaims jobs whose worker died (expired
 * lease), takes the oldest queued row with `for update skip locked`, and stamps the new lease. Doing this in
 * TypeScript would be a read-then-write, and two pokers arriving together would both think they had it —
 * which is precisely how one question gets two answers.
 */
export async function claimJob(leaseMinutes = 10): Promise<Job | null> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("claim_job", { lease_minutes: leaseMinutes });
  if (error) throw new Error(`claim_job failed: ${error.message}`);
  const rows = (data ?? []) as Job[];
  return rows.length > 0 ? rows[0] : null;
}

export async function completeJob(id: string, result: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db
    .from("jobs")
    .update({ status: "done", result, error: null, finished_at: new Date().toISOString(), lease_until: null })
    .eq("id", id);
  if (error) throw new Error(`could not complete job ${id}: ${error.message}`);
}

/**
 * A failure is not automatically a disaster: the queue retries, up to a cap, and then SAYS SO.
 *
 * The cap exists because a job whose kind is misspelled, or whose input can never work, would otherwise
 * retry for ever — spending money on every poke. `attempts` was already incremented at claim time, so this
 * function only decides whether there is another round.
 */
export async function retryOrFail(
  id: string,
  error: string,
  maxAttempts = 3
): Promise<"queued" | "failed"> {
  const db = createServiceClient();
  const { data } = await db.from("jobs").select("attempts").eq("id", id).maybeSingle();
  const attempts = (data as { attempts: number } | null)?.attempts ?? maxAttempts;

  if (attempts >= maxAttempts) {
    await db
      .from("jobs")
      .update({ status: "failed", error, finished_at: new Date().toISOString(), lease_until: null })
      .eq("id", id);
    return "failed";
  }

  // Back to the line, with the lease released so the next claim can take it immediately.
  await db
    .from("jobs")
    .update({ status: "queued", error, lease_until: null })
    .eq("id", id);
  return "queued";
}

/** The completion push went out. Idempotent, the same rule as reminders: one job, one buzz. */
export async function markJobNotified(id: string, when = new Date()): Promise<boolean> {
  const db = createServiceClient();
  const { data } = await db
    .from("jobs")
    .update({ notified_at: when.toISOString() })
    .eq("id", id)
    .is("notified_at", null)
    .select("id");
  return !!data && data.length > 0;
}

/** What is (or was) running for one conversation — the client asks this to know when to refresh the thread. */
export async function jobsForConversation(conversationId: string, limit = 10): Promise<Job[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("jobs")
    .select(JOB_COLS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as Job[];
}

/** How much is still owed on this conversation. Zero means the thread is complete. */
export async function pendingCount(conversationId?: string): Promise<number> {
  const db = createServiceClient();
  let query = db.from("jobs").select("id", { count: "exact", head: true }).in("status", ["queued", "running"]);
  if (conversationId) query = query.eq("conversation_id", conversationId);
  const { count } = await query;
  return count ?? 0;
}

/** The health line: what the queue looks like right now, for the Stats screen and for me. */
export async function queueHealth(): Promise<{
  queued: number;
  running: number;
  failed: number;
  oldestQueuedAt: string | null;
}> {
  const db = createServiceClient();
  const { data } = await db
    .from("jobs")
    .select("status,created_at")
    .in("status", ["queued", "running", "failed"])
    .order("created_at", { ascending: true });
  const rows = (data ?? []) as { status: JobStatus; created_at: string }[];
  const queuedRows = rows.filter((r) => r.status === "queued");
  return {
    queued: queuedRows.length,
    running: rows.filter((r) => r.status === "running").length,
    failed: rows.filter((r) => r.status === "failed").length,
    oldestQueuedAt: queuedRows[0]?.created_at ?? null,
  };
}
