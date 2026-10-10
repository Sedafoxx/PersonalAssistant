import { NextRequest, NextResponse } from "next/server";
import { listEventsInRange } from "@/lib/calendar";
import { localDay } from "@/lib/day";

// GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// The fixed appointments for the calendar tab's window (the real Google Calendar).
//
// NOT CONNECTED IS NOT AN ERROR: he may not have linked Google yet, or the token may have lapsed. The
// tab still has to work — options are stored in OUR database and do not need Google at all — so a
// failure here answers 200 with `connected: false` and an empty list, and the panel renders options
// alone. Returning 500 would blank the whole tab for a condition the user can neither see nor act on
// from this screen.
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from") ?? localDay();
  const to = sp.get("to") ?? from;
  try {
    const events = await listEventsInRange(from, to);
    return NextResponse.json({ events, connected: true });
  } catch (err) {
    return NextResponse.json({
      events: [],
      connected: false,
      reason: (err as Error).message,
    });
  }
}
