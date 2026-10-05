import { NextRequest, NextResponse } from "next/server";
import { getDay } from "@/lib/day";
import { blockState, blockLine, parseRule } from "@/lib/block-policy";

// THE PHONE ASKS, THIS ANSWERS (2026-10-05, from his note "Apps an erfüllte To-Dos koppeln").
//
//   "Der Agent kann Apps sperren und freigeben, gekoppelt an erfüllte To-Dos — z.B. Instagram bleibt
//    gesperrt, bis eine Aufgabe abgehakt ist."
//
// This endpoint is the POLICY half: it answers whether the day is satisfied yet, in ONE word a phone
// automation can read. The MECHANISM half — actually stopping Instagram from opening — cannot live here
// and is not pretended to:
//
//   · Android: either a small app with an AccessibilityService, or a free automation app (MacroDroid)
//     fetching this URL with the existing WIDGET_TOKEN and showing a blocking screen on BLOCKED.
//   · iOS: impossible. Apple exposes no API to block another app, so this promise is Android-only and the
//     file says so rather than letting him find out at 23:00 with the app already open.
//
// Same token as /api/widget/todos (read-only, no session), same shape: text by default because the client
// is a widget or a macro, `?format=json` for anything that wants the numbers.
//
//   /api/widget/block?token=…                 → "BLOCKED 2 required tasks still open — next: Wohnung …"
//   /api/widget/block?token=…&rule=progress   → blocked until ANY task is ticked today
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const expected = process.env.WIDGET_TOKEN;
  if (!expected || token !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const rule = parseRule(req.nextUrl.searchParams.get("rule"));
  const format = req.nextUrl.searchParams.get("format") ?? "text";

  try {
    const day = await getDay();
    const state = blockState({ today: day.today, counts: day.counts }, rule);

    if (format === "json") {
      return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
    }
    return new NextResponse(blockLine(state), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
