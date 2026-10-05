import { NextRequest, NextResponse } from "next/server";
import {
  recordUsageSessions,
  getUsageSummary,
  formatUsageSummary,
  MAX_SESSIONS_PER_UPLOAD,
  type UsageSessionInput,
} from "@/lib/usage";

// WHAT HIS PHONE REPORTS (2026-10-05). His words:
//
//   "in the first step i just want NOVA to see how i use my phone, like which apps i use when. and of
//    course the widgets. No blocking behaviour for now."
//
// POST is the phone uploading a window of usage sessions; GET is him (or a widget, or a curl) reading the
// day back. Same family as the other widget endpoints — token in the query, text first — with ONE
// deliberate difference:
//
//   TWO TOKENS, NOT ONE. Reading is gated by WIDGET_TOKEN, exactly like /api/widget/todos and
//   /api/widget/block, because a read token ends up in KWGT formulas and browser history. WRITING is gated
//   by INGEST_TOKEN, which exists only on his phone: if the read token ever leaks out of a widget config,
//   the blast radius stays "someone can see his todos", and not "someone can write his usage history".
//   A missing INGEST_TOKEN answers 503 ("not configured") rather than 401, because those are two
//   different problems and the client should be able to tell them apart.
//
// The upload is IDEMPOTENT (see lib/usage.ts and migration 0045): re-sending a window is expected
// behaviour for a phone that cannot know what the server already has, and it must never double-count.

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const expected = process.env.INGEST_TOKEN;
  if (!expected) {
    return NextResponse.json(
      { error: "ingest not configured: set INGEST_TOKEN on the deployment" },
      { status: 503 }
    );
  }
  if (token !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }

  const sessions = (body as { sessions?: unknown })?.sessions;
  if (!Array.isArray(sessions)) {
    return NextResponse.json({ error: "expected { sessions: [...] }" }, { status: 400 });
  }
  if (sessions.length > MAX_SESSIONS_PER_UPLOAD) {
    return NextResponse.json(
      { error: `too many sessions in one upload (max ${MAX_SESSIONS_PER_UPLOAD})` },
      { status: 413 }
    );
  }

  const day = req.nextUrl.searchParams.get("day") ?? undefined;
  // The phone's UTC offset for this upload, so the hourly buckets are HIS hours (migration 0046).
  const tzParam = req.nextUrl.searchParams.get("tz_offset_minutes");
  const tzOffsetMinutes = tzParam === null ? null : Number.parseInt(tzParam, 10);

  try {
    const result = await recordUsageSessions(sessions as UsageSessionInput[], { day, tzOffsetMinutes });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const expected = process.env.WIDGET_TOKEN;
  if (!expected || token !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const day = req.nextUrl.searchParams.get("day") ?? undefined;
  const format = req.nextUrl.searchParams.get("format") ?? "text";

  try {
    const summary = await getUsageSummary(day);
    if (format === "json") {
      return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
    }
    return new NextResponse(formatUsageSummary(summary), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
