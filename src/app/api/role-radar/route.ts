import { NextRequest, NextResponse } from "next/server";
import { getRoleRadar } from "@/lib/role-radar";
import { logicalDay } from "@/lib/dates";

// THE BRIEFING, FOR THE TODAY TAB (2026-12-12).
//
// Read-only and behind the session gate like every other browser path (src/middleware.ts), so there is nothing
// to authorise here. The date is a parameter because the block is opened for "today" and a stale briefing must
// be nameable — the response carries the day it actually belongs to (`day`, `isToday`) instead of the caller
// assuming today's run happened.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const day = req.nextUrl.searchParams.get("day") ?? logicalDay();
  try {
    const radar = await getRoleRadar(day);
    return NextResponse.json(radar);
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the role radar: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
