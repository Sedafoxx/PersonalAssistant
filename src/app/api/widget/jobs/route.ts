import { NextRequest, NextResponse } from "next/server";
import { drainJobs } from "@/lib/job-runners";
import { queueHealth } from "@/lib/jobs";

// THE PHONE'S POKE — the trigger that works when the desktop tab is closed.
//
// It lives under /api/widget/ because that is the path this app's middleware already treats as
// SELF-AUTHENTICATING (see src/middleware.ts): the Nova Android app cannot carry a NextAuth cookie, and
// adding a fourth auth bucket for one route would be a change to the gate itself for no gain. The gate here
// is INGEST_TOKEN — the same write key the usage upload and the reminder acknowledgement already use, so the
// app needs no new setting.
//
// WHY THE PHONE MATTERS: measured on this plan, no cron may run more than once a day, so the only free
// triggers are the open tab and this app. The app already wakes every ~30 minutes for usage and reminders;
// calling this route on the same tick turns "your review is ready" from something he has to notice into
// something that arrives.
export const dynamic = "force-dynamic";
// Same reasoning as the browser door: this is the phone's poke, and it may be the ONLY thing driving the queue
// while he is away from a laptop — so it needs the same headroom (2026-10-18).
export const maxDuration = 300;

function authorised(token: string): boolean {
  const ingest = process.env.INGEST_TOKEN;
  return !!token && !!ingest && token === ingest;
}

/**
 * POST runs ONE job — the same measured limit the browser route uses, and for the same reason: a real job is
 * ~45 seconds of thinking against a 60-second ceiling, so a second job in the same request would be killed
 * halfway through. The phone pokes every ~30 minutes, so a queue of two takes an hour; that is honest, and
 * the open tab or the morning run drains it faster.
 */
export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!authorised(token)) {
    return NextResponse.json(
      { error: "unauthorized: this needs INGEST_TOKEN (the write key)" },
      { status: 401 }
    );
  }

  try {
    // The lease must outlive the work: this route may hold a request for 300 seconds (see maxDuration), and a
    // lease shorter than that would let a second poke claim the same job mid-run — a duplicate answer for a
    // chat_turn (2026-10-18).
    const outcomes = await drainJobs(1, undefined, { leaseMinutes: 8 });
    return NextResponse.json({
      ran: outcomes.filter((o) => o.ran).length,
      outcomes,
      health: await queueHealth(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: `the worker could not run: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}

/** GET only reports — the app's health line, and a cheap way to see whether anything is waiting. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!authorised(token)) {
    return NextResponse.json(
      { error: "unauthorized: this needs INGEST_TOKEN (the write key)" },
      { status: 401 }
    );
  }
  try {
    return NextResponse.json({ health: await queueHealth() });
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the queue: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
