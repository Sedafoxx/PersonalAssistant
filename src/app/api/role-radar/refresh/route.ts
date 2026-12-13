import { NextRequest, NextResponse } from "next/server";
import { refreshRoleRadar } from "@/lib/role-radar";

// THE 06:30 RUN (2026-12-12) — one briefing a day, before he opens the app.
//
// GET and POST are the same thing, for the same reason /api/feed/refresh does it: a Vercel cron can only issue
// a GET, so the schedule and a manual `curl` must not be two code paths.
//
// IT COSTS MONEY (six news searches plus one model call), so it is the one route here worth gating: when
// CRON_SECRET is set on the deployment, Vercel's own cron sends it as a bearer token and anything else is
// refused. With no secret configured it stays open, which is how his manual test after a deploy works.
export const dynamic = "force-dynamic";
// Six searches and one scoring call, best-effort inside one request — the same budget the feed's refresh runs in.
export const maxDuration = 300;

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const header = req.headers.get("authorization") ?? "";
  if (header === `Bearer ${secret}`) return true;
  // Vercel's cron also accepts the secret as a query parameter, and his own curl may carry it that way.
  return req.nextUrl.searchParams.get("secret") === secret;
}

async function run(req: NextRequest) {
  if (!authorised(req)) {
    return NextResponse.json({ error: "unauthorized: this refresh needs CRON_SECRET" }, { status: 401 });
  }
  const started = Date.now();
  try {
    const result = await refreshRoleRadar();
    return NextResponse.json({ ...result, ms: Date.now() - started });
  } catch (err) {
    return NextResponse.json(
      { error: `the radar could not run: ${err instanceof Error ? err.message : String(err)}` },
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
