import { NextRequest, NextResponse } from "next/server";
import { completeBlock } from "@/lib/routines";

// "DONE" ON A ROUTINE BLOCK (2026-11-29).
//
// The timer itself lives in the browser (it is a stopwatch, not a job). This endpoint exists for the one thing that
// must be TRUE rather than displayed: a block that names a streak advances that streak — once per day, whatever
// door wrote the day first (lib/routines.ts completeBlock uses the same identity as a tap on the flame).
//
// A block with no streak answers `recorded: false` and stays neutral, which is his decision.
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { blockId?: unknown };
    const blockId = typeof body.blockId === "string" ? body.blockId.trim() : "";
    if (!blockId) {
      return NextResponse.json({ error: "blockId is required" }, { status: 400 });
    }
    const result = await completeBlock(blockId);
    if (!result.ok) {
      return NextResponse.json({ error: result.error ?? "could not finish that block" }, { status: 500 });
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
