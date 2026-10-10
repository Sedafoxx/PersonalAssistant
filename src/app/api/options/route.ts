import { NextRequest, NextResponse } from "next/server";
import { createOption, deleteOption, listOptions, updateOption } from "@/lib/options";

// EVENT OPTIONS — the calendar's "possibilities" (his note, 2026-10-10).
//
// GET    /api/options?from=YYYY-MM-DD&to=YYYY-MM-DD      (or ?day=YYYY-MM-DD, ?open=1)
// POST   /api/options   { title, day, start_time?, end_time?, location?, kind?, note? }
// PATCH  /api/options   { id, status? | day? | start_time? | ... }
// DELETE /api/options?id=<uuid>
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  try {
    const options = await listOptions({
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
      day: sp.get("day") ?? undefined,
      openOnly: sp.get("open") === "1",
    });
    return NextResponse.json({ options });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body?.title || !body?.day) {
      return NextResponse.json({ error: "title and day are required" }, { status: 400 });
    }
    return NextResponse.json(await createOption(body), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { id, ...patch } = await req.json();
    if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
    return NextResponse.json(await updateOption(String(id), patch));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  try {
    await deleteOption(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
