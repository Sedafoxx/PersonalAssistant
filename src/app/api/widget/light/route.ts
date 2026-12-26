import { NextRequest, NextResponse } from "next/server";
import { claimCommand, finishCommand } from "@/lib/device-commands";

// THE PI'S POLL — "is there a command for me?" (2026-12-26).
//
// It lives under /api/widget/ because that is the prefix src/middleware.ts already treats as SELF-AUTHENTICATING
// (the Android app cannot carry a NextAuth cookie; a Raspberry Pi cannot either). The gate here is INGEST_TOKEN
// — the same write key the phone and the usage upload already use, so the Pi needs no new secret.
//
// TWO CALLS, NEVER ONE:
//   GET  ?token=…            → { command: { id, action } | null }   (claims the oldest fresh command)
//   POST ?token=… { id, ok, result }  → records what happened
// The GET CLAIMS in the same request: a command is handed out exactly once, so a Pi that retries cannot switch a
// lamp twice. And a command older than 5 minutes (the Pi was off) is simply not handed out — the app wrote it for
// the morning, not for whenever the Pi comes back.
export const dynamic = "force-dynamic";

const DEVICE = "light" as const;

function authorised(token: string): boolean {
  const ingest = process.env.INGEST_TOKEN;
  return !!token && !!ingest && token === ingest;
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!authorised(token)) {
    return NextResponse.json({ error: "unauthorized: this needs INGEST_TOKEN" }, { status: 401 });
  }
  try {
    const command = await claimCommand(DEVICE);
    return NextResponse.json({ command });
  } catch (err) {
    return NextResponse.json(
      { error: `claim failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!authorised(token)) {
    return NextResponse.json({ error: "unauthorized: this needs INGEST_TOKEN" }, { status: 401 });
  }
  try {
    const body = (await req.json()) as { id?: number; ok?: boolean; result?: string };
    if (typeof body.id !== "number") {
      return NextResponse.json({ error: "id (number) is required" }, { status: 400 });
    }
    await finishCommand(body.id, body.ok === true, String(body.result ?? "").slice(0, 400));
    return NextResponse.json({ recorded: true });
  } catch (err) {
    return NextResponse.json(
      { error: `report failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
