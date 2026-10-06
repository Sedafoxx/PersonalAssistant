import { NextRequest, NextResponse } from "next/server";
import { getItems } from "@/lib/db";
import { getDay, updateDayTask } from "@/lib/day";

// Lightweight, read-only endpoint for the home-screen widgets (and any other external client). Requires
// ?token=… so todos are not publicly exposed.
//
//   Text is the default (the KWGT widget fetches with $wg()$ and displays it directly). Pass ?format=json
//   for a structured payload, which is what the native Nova widget reads. ?format=html exists for a simple
//   WebView widget.
//
// EITHER TOKEN IS ACCEPTED (2026-10-06), and the reason is the phone: the Nova app already holds a token
// (Prefs.token, the INGEST_TOKEN its usage uploader sends), and the native widget reuses it. Demanding a
// SECOND secret would mean a second field on the setup screen, a second thing to paste and a second way to
// get it wrong — for the same owner reading the same data. Both are server-side secrets gating his own
// todos, so this is one door with two keys, not a wider door.
//
// TWO SCOPES, AND TODAY IS THE DEFAULT (2026-10-06). He put the widget on his home screen and said the one
// thing that mattered: "it says Nova 20 open in my widget. actually i want the todos of my today tab..."
//
// He was right, and the original endpoint was the wrong question: it listed every active todo, so the widget
// became a backlog dump — twenty rows, most of them not for today. A home-screen widget is a glance at the
// DAY, not at the list. So the default now comes from getDay(), the SAME function the Today tab renders,
// which means the widget and the tab can never drift apart: one is a rendering of the other, not a second
// copy of the rules.
//
//   ?scope=today  (default) → today's OPEN items, in the tab's own order
//   ?scope=all              → every active todo, the old behaviour, kept for anyone who wants the backlog
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!token) {
    return NextResponse.json({ error: "unauthorized: no token" }, { status: 401 });
  }
  if (!authorised(token)) {
    // The message says WHICH values were compared: "unauthorized" alone is how a
    // working token gets replaced by guesswork (the app's own history, twice).
    return NextResponse.json(
      { error: "unauthorized: token matches neither WIDGET_TOKEN nor INGEST_TOKEN" },
      { status: 401 }
    );
  }

  const scope = req.nextUrl.searchParams.get("scope") === "all" ? "all" : "today";
  const format = req.nextUrl.searchParams.get("format") ?? "text";

  try {
    const { date, rows } = scope === "today" ? await todayRows() : await allRows();
    const items = rows.slice(0, MAX_ROWS);

    if (format === "text") {
      const lines: string[] = [
        scope === "today"
          ? `${items.length} todo${items.length === 1 ? "" : "s"} today`
          : `${items.length} open todo${items.length === 1 ? "" : "s"}`,
      ];
      if (items.length > 0) lines.push("");
      for (const it of items) lines.push(textLine(it));
      return new NextResponse(lines.join("\n"), {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    if (format === "html") {
      // Pretty, mobile-friendly page for a simple WebView home-screen widget — no KWGT formulas required.
      const esc = (s: string) =>
        s.replace(/[&<>"]/g, (c) => {
          const entity: Record<string, string> = {
            "&": "amp;",
            "<": "lt;",
            ">": "gt;",
            '"': "quot;",
          };
          return "&" + entity[c];
        });
      const rowsHtml = items
        .map(
          (it, i) =>
            `<li style="display:flex;gap:10px;align-items:baseline;padding:9px 0;border-bottom:1px solid rgba(255,255,255,0.06)"><span style="color:#6366f1;font-weight:700;flex:0 0 auto">${
              i + 1
            }</span><span style="color:#e5e7eb;font-size:15px;line-height:1.45;word-break:break-word">${esc(
              it.title
            )}${
              it.due_label
                ? `<span style="color:#9ca3af;font-size:12px"> (${esc(it.due_label)})</span>`
                : ""
            }</span></li>`
        )
        .join("");
      const heading = scope === "today" ? "Today" : `${items.length} open`;
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Nova — Todos</title></head><body style="margin:0;background:#0f0f0f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:16px;color:#e5e7eb"><div style="max-width:560px;margin:0 auto"><h1 style="font-size:15px;font-weight:700;color:#fff;margin:0 0 2px">Nova</h1><p style="margin:0 0 8px;color:#9ca3af;font-size:13px">${esc(
        heading
      )}</p><ul style="list-style:none;margin:0;padding:0">${
        rowsHtml || "<li style='color:#6b7280;font-size:14px'>All done 🎉</li>"
      }</ul></div></body></html>`;
      return new NextResponse(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    return NextResponse.json({
      fetched_at: new Date().toISOString(),
      scope,
      date,
      count: items.length,
      items: items.map((it) => ({
        id: it.id,
        type: "todo",
        title: it.title,
        priority: it.priority,
        due_date: it.due_date,
        planned_time: it.planned_time,
        required: it.required,
      })),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

/**
 * POST — tick a todo off, from the widget (2026-10-06).
 *
 * He asked the next question within a minute of the list appearing: "i do not see which ones and i cannot
 * check them? is that intentional?" Read-only was not a decision, it was an omission — a todo list you can
 * see but not act on makes you open the app to do the one thing the widget was for.
 *
 * IT GOES THROUGH updateDayTask, the SAME FUNCTION THE TODAY TAB USES. That matters more than it looks:
 * ticking is not a bare status write in this app (a finished task is not resolved immediately — the crossed
 * out row is the record of the day, and resolution is a separate, reversible step). Writing items.status
 * from here would have produced a todo that looks ticked in one place and not in the other.
 *
 * The token travels in the BODY, not the query string: a write should not leave the secret in a URL that
 * ends up in logs and browser history.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { id?: string; token?: string };
    if (!authorised(String(body.token ?? ""))) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const id = String(body.id ?? "").trim();
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

    const item = await updateDayTask(id, { status: "done" });
    return NextResponse.json({ ok: true, id: item.id, status: item.status });
  } catch (err) {
    // A failed tick says why. The alternative is a home-screen button that appears to do nothing, which is a
    // failure mode this project has already paid for once ("he tapped this button and reported nothing
    // happens" — the row left, but a control that leaves no trace reads as broken).
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

/** How many rows any format will ever return. A widget shows five; a text fetch should not be a novel. */
const MAX_ROWS = 20;

interface WidgetRow {
  id: string;
  title: string;
  priority: number | null;
  due_date: string | null;
  planned_time: string | null;
  required: boolean | null;
  /** Pre-formatted for the text/html formats, so both say the same thing as the app. */
  due_label: string | null;
}

function shortDate(value: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function textLine(it: WidgetRow): string {
  const time = it.planned_time ? `${it.planned_time} ` : "";
  const due = it.due_label ? ` (${it.due_label})` : "";
  return `${time}${it.title}${due}`;
}

function toRow(it: {
  id: string;
  title: string;
  priority: number | null;
  due_date: string | null;
  planned_time: string | null;
  required: boolean | null;
}): WidgetRow {
  return { ...it, due_label: shortDate(it.due_date) };
}

/**
 * TODAY'S list, from the function the Today tab itself renders.
 *
 * Done items are left out on purpose: the tab shows them crossed out, and a widget that lists finished work
 * is a widget reporting history rather than a day. `open` is what the home screen can still act on.
 */
async function todayRows(): Promise<{ date: string; rows: WidgetRow[] }> {
  const view = await getDay();
  const open = view.today.filter((i) => i.status !== "done");
  return {
    date: view.date,
    // getDay() already returns `today` in the tab's own order (day_order, then priority, then time), which is
    // why nothing is re-sorted here: the widget shows the list as the tab would.
    rows: open.map((i) =>
      toRow({
        id: i.id,
        title: i.title,
        priority: i.priority ?? null,
        due_date: i.due_date ?? null,
        planned_time: i.planned_time ?? null,
        required: i.required ?? null,
      })
    ),
  };
}

/** THE OLD BEHAVIOUR, kept and named: every active todo, highest priority first. */
async function allRows(): Promise<{ date: string | null; rows: WidgetRow[] }> {
  const all = await getItems({ status: "active", type: "todo" });
  const sorted = all
    .slice()
    .sort((a, b) => {
      // Priority 1 = most important (matches the app's own sort).
      if (a.priority !== b.priority) return a.priority - b.priority;
      // Then earliest due date first; items without a due date go last.
      const da = a.due_date ? new Date(a.due_date).getTime() : Infinity;
      const db = b.due_date ? new Date(b.due_date).getTime() : Infinity;
      return da - db;
    });
  return {
    date: null,
    rows: sorted.map((i) =>
      toRow({
        id: i.id,
        title: i.title,
        priority: i.priority ?? null,
        due_date: i.due_date ?? null,
        planned_time: i.planned_time ?? null,
        required: i.required ?? null,
      })
    ),
  };
}

function authorised(token: string): boolean {
  const widget = process.env.WIDGET_TOKEN;
  const ingest = process.env.INGEST_TOKEN;
  return (!!widget && token === widget) || (!!ingest && token === ingest);
}
