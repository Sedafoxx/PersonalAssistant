// THE QUEUE, pinned — "Nova has an assistant" (his ask, 2026-10-14: "something is running in the background
// and i as user get a quick response ... she told her assistant what to do").
//
// A queue is only worth having if these five properties hold, and every one of them is a failure he would
// feel rather than read about:
//
//   1. ONE INTENTION, ONE JOB — asking twice must not buy the work twice, and two answers arriving minutes
//      apart for one question reads as unreliability.
//   2. A CLAIM IS ATOMIC — two pokers (the tab and the phone, on the same minute) must never run the same
//      job. This is the check that would catch a read-then-write claim.
//   3. A DEAD WORKER'S JOB COMES BACK — a serverless function can be killed mid-flight; an expired lease must
//      be reclaimed, or the answer he is waiting for disappears with nothing to show for it.
//   4. RETRIES ARE COUNTED, NOT INFINITE — and a job that cannot succeed says WHY instead of looping.
//   5. AN UNKNOWN KIND FAILS LOUDLY — a typo in a caller must not leave a row waiting for a runner that will
//      never exist.
//
// The runner is INJECTED everywhere below, so this exercises the real claim/lease/complete machinery with no
// model call and no notification — which is the whole reason the queue and the runners are separate files.
//
// Run: npm run jobs:test

import { createServiceClient } from "../src/lib/supabase";
import {
  claimJob,
  completeJob,
  enqueueJob,
  jobsForConversation,
  markJobNotified,
  pendingCount,
  queueHealth,
  retryOrFail,
} from "../src/lib/jobs";
import { runOneJob } from "../src/lib/job-runners";

const KIND = "test_job";
/** The dedupe is CONVERSATION-scoped (one intention per conversation), so the checks must have one. */
const CONV = "11111111-1111-1111-1111-111111111111";
let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

/** A check that could not be run in THIS environment. Never a PASS: a green tick that tested nothing is worse than
 *  an honest gap, which is the whole lesson of review-test 6b (2026-10-25). */
function note(name: string, why: string): void {
  console.log(`NOTE  ${name}  (${why})`);
}

/** Jobs waiting that this test did not create — his app, running beside us.
 *
 *  WHY THIS EXISTS (2026-10-26): `runOneJob` claims the OLDEST pending job of ANY kind, then the fake registry
 *  below either runs it with a stub or fails it as "unknown job kind". Against the live queue that means the suite
 *  could claim one of HIS queued turns and kill it — a test damaging the thing it protects. And it made the gate
 *  random: it blocked a deploy with `jobs-test` while the file passed 15/15 on its own a minute later, purely
 *  because his app had queued something in between.
 */
async function foreignPending(): Promise<number> {
  const db = createServiceClient();
  const { count } = await db
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .in("status", ["queued", "running"])
    .not("kind", "in", `(${KIND},no_such_kind)`);
  return count ?? 0;
}

async function cleanup(): Promise<number> {
  const db = createServiceClient();
  const { data } = await db.from("jobs").delete().eq("kind", KIND).select("id");
  return (data ?? []).length;
}

async function main(): Promise<void> {
  console.log("Jobs: one intention, one job, and nothing vanishes.\n");
  const db = createServiceClient();
  await cleanup();

  // THE SUITE NEEDS A QUIET QUEUE (2026-11-02).
  //
  // `claimJob()` takes the OLDEST pending job of ANY kind — that is the production behaviour and it is correct.
  // Beside his live app it means this suite can grab one of HIS turns, mark it running, and then assert against
  // its own job and fail. Two deploys today died on exactly that, from code that had not changed, and the more
  // serious half is that a test was damaging the thing it protects. So: if the queue is not ours, say so and stop.
  // This is a NOTE, never a PASS — a green tick that tested nothing is the review-test-6b mistake.
  const busy = await foreignPending();
  if (busy > 0) {
    note(
      "the queue suite — NOT RUN",
      `${busy} of his job(s) were waiting; claimJob() takes the oldest of any kind, so a check would have taken one`
    );
    console.log("\n0 passed, 0 failed (queue was busy — re-run when it is quiet)");
    return;
  }

  try {
    // --- 1. one intention, one job ------------------------------------------
    const first = await enqueueJob({
      kind: KIND,
      payload: { n: 1 },
      conversationId: CONV,
      requestedBy: "test",
    });
    check("1. a job can be queued", !!first.job && first.job.status === "queued", first.job?.id ?? "none");

    const again = await enqueueJob({
      kind: KIND,
      payload: { n: 1 },
      conversationId: CONV,
      requestedBy: "test",
    });
    check(
      "2. asking twice queues ONE job (the same row comes back)",
      again.deduped === true && again.job?.id === first.job?.id,
      `deduped=${again.deduped}`
    );

    // --- 2. the claim is atomic --------------------------------------------
    const claimed = await claimJob();
    check(
      "3. a claim hands back the job, running, with a lease and one attempt counted",
      claimed?.id === first.job?.id &&
        claimed?.status === "running" &&
        claimed?.attempts === 1 &&
        !!claimed?.lease_until,
      claimed ? `attempts=${claimed.attempts}, lease=${claimed.lease_until ? "set" : "MISSING"}` : "none"
    );

    const second = await claimJob();
    check(
      "4. a second claim NEVER returns the job that is already out",
      second === null || second.id !== claimed?.id,
      second ? `took ${second.id}` : "nothing else to claim"
    );

    // --- 3. the answer arrives through the runner, not through the queue ----
    await completeJob(claimed!.id, "erledigt");
    const { data: done } = await db
      .from("jobs")
      .select("status,result,finished_at")
      .eq("id", claimed!.id)
      .maybeSingle();
    check(
      "5. completing records the result and closes the job",
      (done as { status?: string } | null)?.status === "done" &&
        (done as { result?: string } | null)?.result === "erledigt" &&
        !!(done as { finished_at?: string } | null)?.finished_at,
      JSON.stringify(done)
    );

    // --- 4. a dead worker's job comes back ---------------------------------
    const stuck = await enqueueJob({ kind: KIND, payload: { n: 2 }, requestedBy: "test" });
    // Exactly what a killed function leaves behind: running, with a lease that has expired.
    await db
      .from("jobs")
      .update({
        status: "running",
        attempts: 1,
        lease_until: new Date(Date.now() - 60_000).toISOString(),
      })
      .eq("id", stuck.job!.id);

    const reclaimed = await claimJob();
    check(
      "6. an expired lease is RECLAIMED at the next claim (a killed worker cannot strand the work)",
      reclaimed?.id === stuck.job?.id && reclaimed?.attempts === 2,
      reclaimed ? `attempts=${reclaimed.attempts}` : "not reclaimed"
    );
    await completeJob(reclaimed!.id, "zurückgeholt");

    // --- 5. retries are counted, not infinite ------------------------------
    const failing = await enqueueJob({ kind: KIND, payload: { n: 3 }, requestedBy: "test" });
    await db.from("jobs").update({ attempts: 1 }).eq("id", failing.job!.id);
    const firstRetry = await retryOrFail(failing.job!.id, "kaputt", 3);
    check("7. a failure under the cap goes back in line", firstRetry === "queued", firstRetry);

    await db.from("jobs").update({ attempts: 3 }).eq("id", failing.job!.id);
    const gaveUp = await retryOrFail(failing.job!.id, "kaputt", 3);
    const { data: failedRow } = await db
      .from("jobs")
      .select("status,error")
      .eq("id", failing.job!.id)
      .maybeSingle();
    check(
      "8. at the cap it stops and SAYS WHY",
      gaveUp === "failed" && (failedRow as { error?: string } | null)?.error === "kaputt",
      JSON.stringify(failedRow)
    );

    // --- 6. an unknown kind fails loudly -----------------------------------
    const unknown = await enqueueJob({ kind: KIND, payload: { n: 4 }, requestedBy: "test" });
    await db.from("jobs").update({ kind: "no_such_kind" }).eq("id", unknown.job!.id);

    // Measured ONCE, before the first poke: from here on everything queued is this test's own, so one reading is
    // enough for checks 9, 10 and 11.
    const foreign = await foreignPending();

    // The REAL registry is used here on purpose: this is the check that a typo cannot sit in the queue.
    const outcome = foreign > 0 ? null : await runOneJob({ [KIND]: async () => "unused" });
    const { data: unknownRow } = await db
      .from("jobs")
      .select("status,error")
      .eq("id", unknown.job!.id)
      .maybeSingle();
    if (outcome) {
      check(
        "9. an unknown kind fails immediately with the kind named (no silent waiting)",
        outcome.status === "failed" &&
          /unknown job kind/.test((unknownRow as { error?: string } | null)?.error ?? ""),
        (unknownRow as { error?: string } | null)?.error ?? JSON.stringify(outcome)
      );
    } else {
      note(
        "9. an unknown kind fails loudly — NOT EXERCISED",
        `${foreign} foreign job(s) pending; a poke would have claimed one of HIS jobs and failed it`
      );
    }

    // --- 7. the runner path, with a fake executor --------------------------
    const runnable = await enqueueJob({ kind: KIND, payload: { n: 5 }, requestedBy: "test" });
    const ran =
      foreign > 0
        ? null
        : await runOneJob({ [KIND]: async (job) => `fertig:${(job.payload as { n?: number }).n}` });
    if (ran) {
      check(
        "10. runOneJob claims, runs the executor, and completes the job",
        ran.status === "done" && ran.ran === runnable.job?.id && ran.result === "fertig:5",
        JSON.stringify({ status: ran.status, result: ran.result })
      );
    } else {
      note(
        "10. runOneJob claims and completes — NOT EXERCISED",
        `a poke would have claimed one of HIS ${foreign} pending job(s)`
      );
    }

    const idle = foreign > 0 ? null : await runOneJob({ [KIND]: async () => "never" });
    if (idle) {
      check(
        "11. and an empty queue is IDLE, not an error (most pokes find nothing)",
        idle.status === "idle" && idle.ran === null,
        idle.status
      );
    } else {
      note("11. an empty queue is IDLE — NOT EXERCISED", "the live queue was not empty (see above)");
    }

    // --- 8. the health line and the pending count --------------------------
    await enqueueJob({ kind: KIND, payload: { n: 6 }, requestedBy: "test" });
    const health = await queueHealth();
    check(
      "12. the health line counts what is owed",
      health.queued >= 1 && typeof health.oldestQueuedAt === "string",
      `queued=${health.queued}, running=${health.running}, failed=${health.failed}`
    );
    check("13. pendingCount answers the client's question", (await pendingCount()) >= 1);

    // --- 9. the notification stamp is idempotent (one job, one buzz) -------
    const n1 = await markJobNotified(runnable.job!.id);
    const n2 = await markJobNotified(runnable.job!.id);
    check(
      "14. the completion push is stamped once, never twice",
      n1 === true && n2 === false,
      `first=${n1}, second=${n2}`
    );

    // --- 10. the client's read ---------------------------------------------
    const forConversation = await jobsForConversation("00000000-0000-0000-0000-000000000000");
    check("15. asking for a conversation's jobs is safe when there are none", forConversation.length === 0);
  } finally {
    const removed = await cleanup();
    console.log(`\ncleanup: ${removed} test job(s) removed`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
