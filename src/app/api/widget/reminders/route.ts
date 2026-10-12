import { NextRequest, NextResponse } from "next/server";
import { markScheduled, upcomingReminders, utcToLocal } from "@/lib/reminders";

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
// TWO KEYS, ONE DOOR (2026-10-06, the same rule the todo widget uses): reading accepts WIDGET_TOKEN or
// INGEST_TOKEN — the app holds the ingest token and demanding a second secret would be a second thing to
// paste for the same owner reading his own data. WRITING requires INGGEST_TOKEN only, so a read token that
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

  let body: { scheduled?: unknown } = {};
  try {
    body = (await req.json()) as { scheduled?: unknown };
  } catch {
    return NextResponse.json({ error: "expected a JSON body: { scheduled: [id, …] }" }, { status: 400 });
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
