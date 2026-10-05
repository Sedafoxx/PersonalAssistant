import { NextRequest, NextResponse } from "next/server";
import {
  getGratitudeLog,
  getIntention,
  getIntentionHistory,
  upsertIntention,
} from "@/lib/intention";
import { logicalDay } from "@/lib/dates";

// The morning intention, as a sibling of the reflection: read-only for the UI, written by the conversation.
// See lib/intention.ts for why the questions live in code and why this is not an item.
//
// GET is what the screen shows (today + the last two weeks + the gratitude log the note asks for).
// POST is what the save_intention tool calls.
export async function GET() {
  try {
    const [today, history, gratitude] = await Promise.all([
      getIntention(logicalDay()),
      getIntentionHistory(14),
      getGratitudeLog(30),
    ]);
    return NextResponse.json({ today, history, gratitude });
  } catch (err) {
    console.error("intention GET error", err);
    return NextResponse.json({ error: "Failed to load the intention" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      day?: string;
      impact?: string | null;
      focus?: string | null;
      gratitude?: unknown;
      not_today?: string | null;
      completed?: boolean;
    };

    const day = typeof body.day === "string" && body.day.trim() ? body.day.trim() : logicalDay();
    const saved = await upsertIntention({
      day,
      impact: body.impact,
      focus: body.focus,
      gratitude: body.gratitude,
      not_today: body.not_today,
      completed: body.completed,
    });
    return NextResponse.json({ ok: true, intention: saved });
  } catch (err) {
    console.error("intention POST error", err);
    return NextResponse.json({ error: "Failed to save the intention" }, { status: 500 });
  }
}
