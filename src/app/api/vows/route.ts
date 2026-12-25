import { NextRequest, NextResponse } from "next/server";
import { getVows, getVowsByHorizon, addVow, archiveVow, parseHorizon } from "@/lib/horizons";

// GET /api/vows            → { day: [...], week: [...], month: [...], year: [...] }
// GET /api/vows?list=1     → { vows: [{ id, horizon, text }] }  (for an edit view later)
// POST /api/vows           body { horizon, text } → { vow, duplicate }
// DELETE /api/vows?id=uuid → { archived: true }
//
// VORSÄTZE (2026-12-25, his ask): qualitative directions — not todos, not measurable, no checkbox. They are
// read in their horizon section on Today. Own route because the Today panel already polls /api/day, and a
// write here must not be able to break the day payload.
export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    if (sp.get("list")) {
      return NextResponse.json({ vows: await getVows() });
    }
    return NextResponse.json(await getVowsByHorizon());
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { horizon?: string; text?: string };
    const horizon = parseHorizon(body.horizon);
    const result = await addVow(horizon, body.text ?? "");
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    const archived = await archiveVow(id);
    if (!archived) return NextResponse.json({ error: "could not archive it" }, { status: 500 });
    return NextResponse.json({ archived: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
