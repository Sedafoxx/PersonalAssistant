import { NextRequest, NextResponse } from "next/server";
import { affirmationOfDay, getAffirmations } from "@/lib/affirmations";

// GET /api/affirmations?day=YYYY-MM-DD   → { text, count, source, day }
// GET /api/affirmations?all=1            → { list }   (so the note can be read without opening it)
//
// A separate route rather than a field on /api/day: the block is the only consumer, it is read-only, and
// it should keep working (and keep returning nothing) even if the day payload changes shape.
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  try {
    if (sp.get("all")) return NextResponse.json({ list: await getAffirmations() });
    const day = sp.get("day") ?? undefined;
    return NextResponse.json(await affirmationOfDay(day));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
