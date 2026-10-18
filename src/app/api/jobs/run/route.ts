import { NextRequest, NextResponse } from "next/server";
import { drainJobs } from "@/lib/job-runners";
import { jobsForConversation, queueHealth } from "@/lib/jobs";

// THE BROWSER'S POKE — the free trigger a Hobby plan leaves us.
//
// Measured 2026-10-14: a Vercel cron on this plan may run once a day, so no schedule can drive the worker.
// What IS available is the tab he already has open: while a job is pending, the chat panel pokes this route
// every few seconds, which both RUNS the next job and tells it what is still owed. That combination is why
// the feature feels instant when he is watching and simply waits when he is not.
//
// This route sits behind the session gate like every other browser path (see src/middleware.ts) — the phone
// has its own door at /api/widget/jobs, because it cannot carry a cookie.
export const dynamic = "force-dynamic";
// Running one job means one model call, so this needs headroom — and MORE of it than the chat, because a
// `chat_turn` job exists precisely for the turns that did not fit in the chat's 60 seconds. Asking for 300 is
// the test: if the plan caps it lower, the build says so and this goes back to 60 (a deployment that refused
// to build is a cheap way to learn the limit; a job killed at 60 is not).
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  let body: { conversation_id?: string; max?: number } = {};
  try {
    body = (await req.json()) as { conversation_id?: string; max?: number };
  } catch {
    // An empty body is legitimate: "just poke it".
  }

  // ONE job per poke, and that number is MEASURED rather than cautious: a real job (the weekly review) costs
  // ~45 seconds of thinking, and this plan's ceiling for one request is 60. Two would be a request that dies
  // halfway through the second — survivable through the lease, but the user waited for nothing.
  //
  // The browser pokes every few seconds while something is pending, so one per poke drains a queue fine.
  //
  // The 3-minute lease is the other half: if the platform kills this request mid-job, the row returns to the
  // queue in three minutes instead of the default ten, so the next poke finishes what this one could not.
  const max = 1;

  try {
    // THE LEASE MUST OUTLIVE THE WORK (2026-10-18). This route may now hold a request for 300 seconds, and a
  // 3-minute lease would expire mid-job — the next poke would then claim the SAME job and run it again, which
  // for a chat_turn means a duplicate answer. 8 minutes: comfortably past the 300-second ceiling, so a job is
  // only ever re-claimed when its worker really is gone.
  const outcomes = await drainJobs(max, undefined, { leaseMinutes: 8 });
    const jobs = body.conversation_id ? await jobsForConversation(body.conversation_id) : [];
    return NextResponse.json({
      ran: outcomes.filter((o) => o.ran).length,
      outcomes,
      // What the client needs to decide whether to keep poking, and whether to refresh the thread.
      pending: jobs.filter((j) => j.status === "queued" || j.status === "running").length,
      finished: jobs.filter((j) => j.status === "done").map((j) => ({ id: j.id, kind: j.kind, finished_at: j.finished_at })),
      failed: jobs.filter((j) => j.status === "failed").map((j) => ({ id: j.id, kind: j.kind, error: j.error })),
      health: await queueHealth(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: `the worker could not run: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}

/** Status without doing any work — what the panel asks when it only wants to know if it should keep waiting. */
export async function GET(req: NextRequest) {
  const conversationId = req.nextUrl.searchParams.get("conversation_id") ?? undefined;
  try {
    return NextResponse.json({
      health: await queueHealth(),
      jobs: conversationId ? await jobsForConversation(conversationId) : [],
    });
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the queue: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
