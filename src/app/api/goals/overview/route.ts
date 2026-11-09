import { NextResponse } from "next/server";
import { logicalDay } from "@/lib/dates";
import { getGoalOverview } from "@/lib/goal-overview";

// GET /api/goals/overview — the three horizons for the Today tab (his ask, 2026-11-09).
//
// Server-side because the numbers are NOT a rendering detail: a streak is derived from the evidence ledger and a
// week starts on a Monday in Vienna, and both of those already live on this side of the wire (lib/habits.ts,
// lib/week.ts). A client that recomputed them would be a second implementation of the same rule — which is how
// the calendar once drifted from its own week arithmetic.
export const dynamic = "force-dynamic";

export async function GET() {
  const overview = await getGoalOverview(logicalDay());
  return NextResponse.json(overview);
}
