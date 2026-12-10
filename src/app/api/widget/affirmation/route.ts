import { NextRequest, NextResponse } from "next/server";
import { affirmationForDay, getAffirmations } from "@/lib/affirmations";
import { getDayAffirmation } from "@/lib/affirmation-day";
import { logicalDay } from "@/lib/dates";

// TODAY'S AFFIRMATION, FOR A WIDGET AND FOR THE LOCK SCREEN (2026-10-19).
//
// His request, in his words, from the note: "Dimi will, dass seine Affirmation („Ich muss nicht gefallen, um zu
// genügen.") zumindest als Widget erscheint — noch lieber direkt am Lockscreen."
//
// WHY AN ENDPOINT AND NOT SOMETHING IN THE APP: the affirmation lives in a note he owns, and the note is read by
// the same function the Today tab uses (lib/affirmations). A widget that read the note itself would be a second
// copy of the rules and would drift; this endpoint means the home screen, the lock screen and the Today tab are
// three renderings of one sentence, never three opinions.
//
// STABLE WITHIN THE DAY. `affirmationForDay` hashes the day string, so the same day always gives the same line —
// which is the requirement for anything that refreshes every 15 minutes: a sentence that changed on every
// refresh would be noise, and one that never changed would stop being read.
//
// THE SAME DOOR AS /api/widget/todos: WIDGET_TOKEN or INGEST_TOKEN, because the app already holds one of them and
// a second secret would be a second field to paste and get wrong.
//
//   ?token=…               plain text — just the sentence (the KWGT widget renders it directly)
//   ?token=…&format=json   { text, day, total } for the native Nova widget and the notification
//
// WHEN THERE IS NOTHING, IT SAYS SO. No affirmation means `text: null` / an empty body, never a placeholder:
// the words on his lock screen are his, and an invented sentence would be mine wearing his voice.
export const dynamic = "force-dynamic";

function authorised(token: string): boolean {
  const widget = process.env.WIDGET_TOKEN;
  const ingest = process.env.INGEST_TOKEN;
  return !!token && ((!!widget && token === widget) || (!!ingest && token === ingest));
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!token) {
    return NextResponse.json({ error: "unauthorized: no token" }, { status: 401 });
  }
  if (!authorised(token)) {
    // Naming what was compared is the difference between a fix and a guess — the same lesson the todos
    // endpoint already carries.
    return NextResponse.json(
      { error: "unauthorized: token matches neither WIDGET_TOKEN nor INGEST_TOKEN" },
      { status: 401 }
    );
  }

  const day = logicalDay();
  try {
    const list = await getAffirmations();

    // `?line=2` PINS one line of his note (1-based). The default rotates by day, which is right for the Today
    // tab — but his request was about a sentence he chose as an ANCHOR ("Ich muss nicht gefallen, um zu
    // genügen."), and an anchor that changes every morning is not one. `pinned` in the payload says which of
    // the two he is looking at, so nothing has to be inferred from the words themselves.
    const requested = Number(req.nextUrl.searchParams.get("line") ?? "");
    const pinned =
      Number.isInteger(requested) && requested >= 1 && requested <= list.length ? requested - 1 : null;
    // NOVA'S LINE FOR THE DAY WINS, unless he pinned one of his own (2026-12-08): the lock screen must show the same
    // sentence as the Today tab, or the two disagree about what this morning is about.
    const own = pinned === null ? await getDayAffirmation(day).catch(() => null) : null;
    const text = pinned !== null ? list[pinned] : (own?.text ?? affirmationForDay(list, day));
    const format = req.nextUrl.searchParams.get("format") ?? "text";

    if (format === "text") {
      return new NextResponse(text ?? "", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          // He may edit the note at any moment; five minutes is short enough to feel immediate and long
          // enough that a widget refreshing in the background is not a database query every time.
          "Cache-Control": "private, max-age=300",
        },
      });
    }

    return NextResponse.json(
      {
        text,
        day,
        total: list.length,
        line: pinned !== null ? pinned + 1 : null,
        pinned: pinned !== null,
      },
      { headers: { "Cache-Control": "private, max-age=300" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the affirmation: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
