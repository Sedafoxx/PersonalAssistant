import { NextResponse, type NextRequest } from "next/server";
import { compactMemory } from "@/lib/memory-compact";
import { awardCoins } from "@/lib/rewards";
import { latestReview, runNightlyReview } from "@/lib/review";

export const dynamic = "force-dynamic";

// The nightly review, and the fifth cron entry (02:00).
//
// GET is deliberately READ-ONLY: it returns the latest stored review and never
// runs one. The cron path is GET, so this is what the 02:00 schedule hits, and a
// read-only GET means the schedule can be fired by hand (or by a browser) to
// inspect last night's report without spending an LLM call or rewriting a single
// topic summary.
//
// POST is the run. It is the manual trigger, and the only path that writes.

// GET /api/review — the latest stored review. `review: null` means none has been
// written yet (the table is empty, or the migration has not been applied); it is
// not an error, so the caller can render "no review yet" rather than a failure.
export async function GET(req: NextRequest) {
  // THE SCHEDULE MUST DO WHAT IT SAYS (2026-09-30).
  //
  // The 02:00 entry in vercel.json points HERE, and this GET was read-only by design — which meant the
  // nightly review had never run on its own. The read-only reason was sound (a human firing it in a
  // browser must not spend an LLM call or rewrite a summary), but it quietly turned the schedule into
  // a no-op, and a no-op schedule is indistinguishable from a broken one. Vercel marks cron traffic
  // with `x-vercel-cron`, so the two callers are told apart: the CRON runs the night, a browser READS.
  const isCron =
    req.headers.get("x-vercel-cron") !== null ||
    /vercel-cron/i.test(req.headers.get("user-agent") ?? "");

  if (!isCron) {
    try {
      return NextResponse.json({ review: await latestReview() });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  }

  // The nightly ritual: the review, then compaction — the same reason the two belong together, the
  // store the review reads is the store compaction keeps in hand (registers.ts, memory-compact.ts).
  // Neither throws: a failed night is reported as a failed night.
  try {
    const review = await runNightlyReview();
    let compaction: unknown = null;
    try {
      compaction = await compactMemory();
    } catch (err) {
      compaction = { error: (err as Error).message };
    }
    // AND THE ROOM GETS PAID. The reward payout belongs to the same night: it is the other thing that
    // reads the day's achievements, and running it here means his balance is already right when he
    // opens the tab in the morning. It is idempotent by construction (the ledger's unique index on
    // kind+source_ref), so a night that pays nothing is a night with nothing new — not a failure.
    let coins: unknown = null;
    try {
      coins = await awardCoins();
    } catch (err) {
      coins = { error: (err as Error).message };
    }
    return NextResponse.json({ review, compaction, coins });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

// POST /api/review — run one nightly review now. runNightlyReview never throws;
// a failed night comes back as a review with a skippedReason and HTTP 200, which
// is the honest report.
export async function POST() {
  try {
    return NextResponse.json({ review: await runNightlyReview() });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
