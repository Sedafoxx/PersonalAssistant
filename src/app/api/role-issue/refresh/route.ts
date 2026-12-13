import { NextRequest, NextResponse } from "next/server";
import { refreshRoleIssue } from "@/lib/role-issue";

// THE SUNDAY EDITION (2026-12-13) — his call: "ich will den Sonntag abend".
//
// 17:30 UTC is 18:30 in Vienna: the week is over, the evening is slow, and a push whose title is the cover line
// has somewhere to land. GET and POST are the same, for the same reason as the radar's refresh — a Vercel cron
// can only issue a GET, so the schedule and a manual run must not be two code paths.
//
// It costs one model call plus one page fetch for the lead picture, so it is gated like the others: with
// CRON_SECRET set, Vercel's cron carries it as a bearer token and nothing else gets through.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const header = req.headers.get("authorization") ?? "";
  if (header === `Bearer ${secret}`) return true;
  return req.nextUrl.searchParams.get("secret") === secret;
}

async function run(req: NextRequest) {
  if (!authorised(req)) {
    return NextResponse.json({ error: "unauthorized: this refresh needs CRON_SECRET" }, { status: 401 });
  }
  const started = Date.now();
  try {
    const day = req.nextUrl.searchParams.get("day") ?? undefined;
    const result = await refreshRoleIssue(day);
    return NextResponse.json({ ...result, ms: Date.now() - started });
  } catch (err) {
    return NextResponse.json(
      { error: `the issue could not be written: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return run(req);
}

export async function POST(req: NextRequest) {
  return run(req);
}
