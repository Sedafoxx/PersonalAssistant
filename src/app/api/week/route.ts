import { NextRequest, NextResponse } from "next/server";
import { localDay } from "@/lib/day";
import { getWeek, mondayOf, weekDays } from "@/lib/week";

// GET /api/week?monday=YYYY-MM-DD   (or ?day=YYYY-MM-DD for "the week that day is in")
//
// Everything the WEEK GRID needs, in one round trip: appointments (Google), todos, reminders and options,
// already normalised into one list of blocks by lib/week. One request rather than four keeps the grid from
// rendering in pieces — a week that fills in kind by kind looks broken even when every source is fine.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const monday = mondayOf(sp.get("monday") ?? sp.get("day") ?? localDay());
  const days = weekDays(monday);

  try {
    const window = await getWeek(monday, days[6]);
    return NextResponse.json({ ...window, monday, days });
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the week: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
