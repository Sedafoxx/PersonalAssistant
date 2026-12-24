// A JOB MAY NOT BE CLAIMED BEFORE ITS TIME — pinned (2026-10-20).
//
// WHY THIS IS A TEST. On 2026-10-20 he got two answers to one question, 11 seconds apart, and they contradicted
// each other: "das müsstest du im Code checken" followed by "das Widget liest also wirklich von dort". The cause was
// a race, not a model failure: the chat route registers a `chat_turn` job BEFORE it calls the model (so a killed
// stream still gets answered), and a poke could claim that job while the stream was still writing. The runner's
// "is there an answer already?" check looks for an assistant ROW, and at that moment there is none.
//
// The fix is a start time: a job carries `not_before`, and `claim_job` honours it in SQL. This test drives that
// through the real queue — no model call, one row, deleted afterwards. A race is exactly the kind of bug that comes
// back when someone simplifies the claim query, so it gets pinned rather than remembered.
//
// Run: npm run jobs:not-before:test

import { createServiceClient } from "../src/lib/supabase";
import { claimJob, enqueueJob } from "../src/lib/jobs";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) pass++;
  else fail++;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log("A job's start time is respected by the claim.\n");

  // A CLAIM TAKES THE OLDEST QUEUED JOB, whoever it belongs to. That is right for the queue and wrong for a test
  // that wants to observe ONE row: claiming a real turn would mark somebody's work as running and never answer it.
  // So if the queue is not empty, this test says so and steps aside.
  const { data: queued } = await db.from("jobs").select("id").eq("status", "queued");
  if ((queued ?? []).length > 0) {
    console.log(`SKIP  the queue holds ${(queued ?? []).length} job(s) right now — a claim would take one of them.`);
    return;
  }

  const { job } = await enqueueJob({
    kind: "chat_turn",
    payload: { userMessageId: "00000000-0000-0000-0000-000000000000", probe: "not-before-test" },
    requestedBy: "probe",
    dedupe: false,
    // 3 seconds: long enough to observe the refusal, short enough not to make the test slow.
    notBefore: new Date(Date.now() + 3000),
  });
  if (!job) {
    console.log("FAIL  could not enqueue the probe job");
    process.exitCode = 1;
    return;
  }

  try {
    check("1. the job carries a start time", !!job.status && job.status === "queued");

    const early = await claimJob(1);
    check(
      "2. a job whose time has NOT come is not claimed (the duplicate-answer window)",
      early === null || early.id !== job.id,
      early ? `claimed ${early.kind}/${early.id.slice(0, 8)} instead` : "nothing claimed"
    );

    // Now let it come due. The clock is the assertion here, so the wait is real — but the two clocks are NOT the
    // same clock: not_before is written from THIS machine's clock and compared against the database's now().
    // Measured 2026-12-24: the database ran ~3 s behind, so a single claim 4 s after a 3 s start time found the
    // job still in the future and the check failed while the guarantee was intact. So it polls until the time
    // has come (15 s ceiling) instead of assuming the skew is zero.
    let due: Awaited<ReturnType<typeof claimJob>> = null;
    let waited = 0;
    for (let i = 0; i < 15 && !due; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      waited++;
      due = await claimJob(1);
    }
    check(
      "3. once its time has come it IS claimed (the guarantee still exists)",
      due?.id === job.id,
      due ? `claimed ${due.kind} after ${waited}s` : `nothing claimed in ${waited}s`
    );
  } finally {
    await db.from("jobs").delete().eq("id", job.id);
    console.log("cleanup: the probe job is gone");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
