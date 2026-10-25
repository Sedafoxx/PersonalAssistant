import { NextRequest, NextResponse } from "next/server";
import { completeReminder, markScheduled, snoozeReminder, upcomingReminders, utcToLocal } from "@/lib/reminders";

// THE PHONE'S REMINDER CHANNEL.
//
// Why this endpoint exists at all, and why it is not a push: a Vercel cron cannot hit an arbitrary minute
// (the schedules are fixed at 08:00, 20:00, 04:00 …), so a reminder set for 15:00 could only ever arrive on
// the next run — hours late. The exact minute has to come from something that can hold a timer, and the
// Nova Android app is that something: it pulls this list and schedules ONE exact local alarm per reminder
// (AlarmManager.setExactAndAllowWhileIdle). It fires at the minute, offline, with no Firebase.
//
// The contract (also written in NOVA_REMINDERS.md, which the app repo follows):
//
//   GET  /api/widget/reminders?token=…[&format=json|text]
//        → what is still alive: everything from 24h ago onwards, in time order.
//          Each row carries `id`, `title`, `at` (UTC ISO), `local` (YYYY-MM-DDTHH:MM, Vienna), `when`
//          ("heute 15:00") — so the app never has to do zone maths to label a notification.
//
//   POST /api/widget/reminders?token=…   { "scheduled": ["id", …] }
//        → the receipt: these reminders now have an exact alarm on the phone. From here the SERVER STAYS
//          QUIET about them, because one intention must produce one buzz and a server push minutes after
//          the phone's alarm is exactly what "unreliable" feels like.
//
//   POST /api/widget/reminders?token=…   { "action": "done",   "id": "…" }
//   POST /api/widget/reminders?token=…   { "action": "snooze", "id": "…", "minutes": 10 }
//        → the two notification buttons he asked for (2026-10-25: "weil die Erinnerung sonst immer wieder kommt
//          und sich nicht quittieren lässt"). "done" finishes a todo and retires the alarm; "snooze" moves the
//          time forward and resets both receipts so the phone re-arms. Without these, dismissing a notification
//          told the server NOTHING, the row stayed active with a past time, and the safety net re-pushed it.
//          "minutes" is optional and clamped to 1…1440; the default is 10.
//
// TWO KEYS, ONE DOOR (2026-10-06, the same rule the todo widget uses): reading accepts WIDGET_TOKEN or
// INGEST_TOKEN — the app holds the ingest token and demanding a second secret would be a second thing to
// paste for the same owner reading his own data. WRITING requires INGEST_TOKEN only, so a read token that
// leaks out of a KWGT formula cannot acknowledge reminders it never scheduled.
function readAuthorised(token: string): boolean {
  const widget = process.env.WIDGET_TOKEN;
  const ingest = process.env.INGEST_TOKEN;
  return !!token && (token === widget || token === ingest);
}

function writeAuthorised(token: string): boolean {
  const ingest = process.env.INGEST_TOKEN;
  return !!token && !!ingest && token === ingest;
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!token) return NextResponse.json({ error: "unauthorized: no token" }, { status: 401 });
  if (!readAuthorised(token)) {
    return NextResponse.json(
      { error: "unauthorized: token matches neither WIDGET_TOKEN nor INGEST_TOKEN" },
      { status: 401 }
    );
  }

  try {
    const reminders = await upcomingReminders();
    const rows = reminders.map((r) => ({
      id: r.id,
      title: r.title,
      at: r.at,
      local: r.local,
      when: speakShort(r.local),
      /** True once this row has an alarm on the phone — the app can skip it, but it is idempotent anyway. */
      scheduled: !!r.scheduled_at,
    }));

    if (req.nextUrl.searchParams.get("format") === "text") {
      const lines = [`${rows.length} reminder${rows.length === 1 ? "" : "s"}`];
      if (rows.length) lines.push("");
      for (const r of rows) lines.push(`${r.when}  ${r.title}`);
      return new NextResponse(lines.join("\n"), {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    return NextResponse.json({ count: rows.length, now: new Date().toISOString(), reminders: rows });
  } catch (err) {
    return NextResponse.json(
      { error: `could not read reminders: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!writeAuthorised(token)) {
    return NextResponse.json(
      { error: "unauthorized: acknowledging reminders needs INGEST_TOKEN (the write key)" },
      { status: 401 }
    );
  }

  let body: { scheduled?: unknown; action?: unknown; id?: unknown; minutes?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: 'expected a JSON body: { scheduled: [id, …] } or { action: "done" | "snooze", id: "…" }' },
      { status: 400 }
    );
  }

  // THE NOTIFICATION BUTTONS (2026-10-25). A tap on "Erledigt" or "+10 Min" arrives here, and it is the only
  // report the server ever gets that a reminder has been dealt with — the phone's alarm cannot tell it anything.
  if (typeof body.action === "string") {
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) return NextResponse.json({ error: "the action needs an id" }, { status: 400 });

    try {
      if (body.action === "done") {
        const done = await completeReminder(id);
        if (!done) return NextResponse.json({ error: "no reminder with that id" }, { status: 404 });
        return NextResponse.json({
          ok: true,
          action: "done",
          id: done.id,
          title: done.title,
          status: done.status,
          completed_todo: done.completed,
          note: done.completed
            ? "Als erledigt markiert — die Aufgabe ist fertig und die Erinnerung ist weg."
            : "Erinnerung quittiert — sie kommt nicht wieder.",
        });
      }

      if (body.action === "snooze") {
        const minutes = typeof body.minutes === "number" ? body.minutes : Number(body.minutes ?? 10);
        const snoozed = await snoozeReminder(id, Number.isFinite(minutes) ? minutes : 10);
        if (!snoozed) {
          // Either the id is unknown or the task was already finished — both mean "do not wake this up again".
          return NextResponse.json(
            { error: "no ACTIVE reminder with that id (unknown, or already done)" },
            { status: 404 }
          );
        }
        return NextResponse.json({
          ok: true,
          action: "snooze",
          id: snoozed.id,
          title: snoozed.title,
          at: snoozed.at,
          local: snoozed.local,
          when: snoozed.when,
          minutes: snoozed.minutes,
          note: `Verschoben auf ${snoozed.when} — die App muss den alten Alarm löschen und den neuen setzen.`,
        });
      }

      return NextResponse.json(
        { error: `unknown action "${body.action}" — expected "done" or "snooze"` },
        { status: 400 }
      );
    } catch (err) {
      return NextResponse.json(
        { error: `could not ${body.action} the reminder: ${err instanceof Error ? err.message : String(err)}` },
        { status: 500 }
      );
    }
  }

  const ids = Array.isArray(body.scheduled) ? body.scheduled.filter((x): x is string => typeof x === "string") : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: "no reminder ids to acknowledge" }, { status: 400 });
  }

  try {
    const acknowledged = await markScheduled(ids);
    return NextResponse.json({
      ok: true,
      acknowledged,
      // Said plainly because it is the whole reason for this call: the server will not push these again.
      note: "These reminders are now the phone's; the server will not push them.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: `could not acknowledge: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}

/** "heute 15:00" / "25.10. 09:00" — computed here so the app never has to do zone maths to label a buzz. */
function speakShort(local: string): string {
  const [day, clock] = [local.slice(0, 10), local.slice(11, 16)];
  const today = utcToLocal(new Date().toISOString()).slice(0, 10);
  if (day === today) return `heute ${clock}`;
  const [, mo, d] = day.split("-");
  return `${d}.${mo}. ${clock}`;
}
