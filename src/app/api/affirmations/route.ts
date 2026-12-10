import { NextRequest, NextResponse } from "next/server";
import { getAffirmations } from "@/lib/affirmations";
import { affirmationForToday } from "@/lib/affirmation-day";

// GET /api/affirmations?day=YYYY-MM-DD   → { text, count, source, author, day, week }
// GET /api/affirmations?all=1            → { list }   (so the note can be read without opening it)
//
// A separate route rather than a field on /api/day: the block is the only consumer, it is read-only, and
// it should keep working (and keep returning nothing) even if the day payload changes shape.
//
// WHAT `text` IS CHANGED ON 2026-12-08: when Nova has written a line for the day (from his morning intention), that
// line wins and `author` says so; otherwise it is his pool, rotated by the day hash exactly as before. `week` carries
// the 1-3 qualitative lines for the week (or the last week's, with its date) — same payload, so the Today tab makes
// ONE request for both blocks.
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  try {
    if (sp.get("all")) return NextResponse.json({ list: await getAffirmations() });
    const day = sp.get("day") ?? undefined;
    return NextResponse.json(await affirmationForToday(day));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
