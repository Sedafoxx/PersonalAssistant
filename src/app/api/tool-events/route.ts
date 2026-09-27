import { NextRequest, NextResponse } from "next/server";
import { listToolEvents, toolEventSummary } from "@/lib/tool-events";

export const dynamic = "force-dynamic";

// What the assistant ACTUALLY did — the read side of the tool log (migration 0038).
//
// The user asked for this by name on 2026-09-26: "dass diese Events, die da getriggert werden, dass
// die geloggt werden irgendwo, damit man besser debuggen kann". A log only he cannot see would not
// answer that, so the rows are readable here and rendered in the Stats tab.
//
// GET /api/tool-events            -> { events, summary }
// GET /api/tool-events?limit=200  -> more rows
export async function GET(req: NextRequest) {
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? 60) || 60;
  try {
    const [events, summary] = await Promise.all([
      listToolEvents(limit),
      toolEventSummary(24),
    ]);
    return NextResponse.json({ events, summary });
  } catch (err) {
    // The table is missing before the migration runs, which is not an error worth a 500 in the UI:
    // an empty log reads the same as "nothing happened yet".
    return NextResponse.json({
      events: [],
      summary: { total: 0, failed: 0 },
      note: err instanceof Error ? err.message : "could not read the tool log",
    });
  }
}
