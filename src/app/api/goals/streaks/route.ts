import { NextRequest, NextResponse } from "next/server";
import { logicalDay } from "@/lib/dates";
import { getGoalOverview } from "@/lib/goal-overview";
import { recordEvidence, removeEvidence } from "@/lib/habits";
import { createServiceClient } from "@/lib/supabase";

// THE FLAME GRID'S DOOR — one GET, one toggle (his ask, 2026-11-16).
//
// GET  → the three buckets with their states and numbers (lib/goal-overview.ts).
// POST → { goalId } toggles TODAY for that goal: a tap records one day of evidence, a second tap the same day
//        takes it back. Nothing else is addressed, because that is the whole gesture he asked for —
//        "wenn ich drauf tipp dann hab ich's erledigt und wenn ich nochmal drauftipp dann ist rückgängig".
//
// THE ONCE-PER-DAY RULE IS THE DATABASE'S, not this route's: evidence is unique on (goal_id, source, source_ref)
// and a tap uses the DAY as its source_ref, so a second insert for the same day cannot exist. That is also why a
// week goal with target 3 grows by ONE step per day and never by two taps on the same evening.
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await getGoalOverview(logicalDay()));
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { goalId?: unknown };
  const goalId = typeof body.goalId === "string" ? body.goalId.trim() : "";
  if (!goalId) {
    return NextResponse.json({ error: "goalId is required" }, { status: 400 });
  }

  const day = logicalDay();
  const db = createServiceClient();

  // `manual` marks a tap — the tool log then tells his own taps apart from evidence a task proved.
  const { data: existing } = await db
    .from("goal_evidence")
    .select("id")
    .eq("goal_id", goalId)
    .eq("source", "manual")
    .eq("source_ref", day)
    .maybeSingle();

  let action: "added" | "removed" = "added";
  if (existing) {
    const removed = await removeEvidence({ goalId, source: "manual", sourceRef: day });
    if (!removed) {
      return NextResponse.json({ error: "could not undo that tap" }, { status: 500 });
    }
    action = "removed";
  } else {
    const added = await recordEvidence({ goalId, source: "manual", sourceRef: day, day });
    if (!added) {
      // recordEvidence is idempotent: `false` means the row was already there, which for a toggle means the
      // read above raced another tap. Reporting it as an error would be a lie; the grid below carries the truth.
      action = "added";
    }
  }

  return NextResponse.json({ ...(await getGoalOverview(day)), action });
}
