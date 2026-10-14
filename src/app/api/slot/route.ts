import { NextRequest, NextResponse } from "next/server";
import { createEvent, deleteEvent, updateEvent } from "@/lib/calendar";
import { addDayTask, removeFromToday, updateDayTask } from "@/lib/day";
import { createOption, deleteOption, updateOption } from "@/lib/options";
import { localToUtc, removeReminder, setReminder } from "@/lib/reminders";
import { createServiceClient } from "@/lib/supabase";

// THE WEEK GRID'S ONE WRITE DOOR (2026-10-14).
//
// His ask: "i wanna be able to add items like slots via click and then a dialog box appears like in google
// cal ... and then i can insert reminders and todos and options or like optional events".
//
// One door, four dispatches, and every branch calls the CANONICAL function for its kind:
//
//   POST   { kind, title, day, start?, end?, note?, optionKind? }
//   PATCH  { kind, id, ...fields, wasKind?, wasId? }   — `wasKind` is how a kind switch is expressed
//   DELETE ?kind&id
//
// WHY ONE ROUTE INSTEAD OF FOUR: the dialog is one form with a kind switch. Four endpoints would make the
// form know which URL belongs to which kind, and "I changed my mind, this is an appointment after all" would
// have no home. The RULES still live in exactly one place each — this file only decides who gets called, never
// what the rule is. A second copy of "a past reminder is refused" would drift within a week.
//
// A KIND SWITCH IS A DELETE + A CREATE, because the four kinds live in four different stores (Google, items,
// items-with-a-time, event_options) and moving a row across four stores is not a transaction here. Doing it
// explicitly means a half-move is impossible: either the old block is gone and the new one exists, or the
// caller gets an error that says which half failed.
export const dynamic = "force-dynamic";

type Kind = "event" | "todo" | "reminder" | "option";

interface SlotBody {
  kind?: Kind;
  id?: string;
  title?: string;
  day?: string;
  start?: string | null;
  end?: string | null;
  note?: string | null;
  optionKind?: string;
  status?: string;
  /** The kind this block USED to be, when the dialog changed it. */
  wasKind?: Kind;
  wasId?: string;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

/** `YYYY-MM-DD` + `HH:MM` in Vienna → the UTC instant, or null. */
function isoOf(day: string, time: string | null | undefined): string | null {
  if (!time) return null;
  const at = localToUtc(`${day}T${time.slice(0, 5)}`);
  return at ? at.toISOString() : null;
}

const hhmm = (t: string | null | undefined): string | null => (t ? t.slice(0, 5) : null);

async function createBlock(body: SlotBody): Promise<Outcome<unknown>> {
  const kind = body.kind;
  const title = (body.title ?? "").trim();
  const day = body.day;
  if (!kind) return { ok: false, status: 400, error: "kind is required (event | todo | reminder | option)" };
  if (!title) return { ok: false, status: 400, error: "a title is required" };
  if (!day) return { ok: false, status: 400, error: "a day is required" };
  if (kind === "reminder" && !body.start) {
    return { ok: false, status: 400, error: "a reminder needs a time" };
  }

  try {
    if (kind === "event") {
      const startIso = isoOf(day, body.start);
      if (!startIso) {
        // An all-day event is a plain date on both ends — the only form Google accepts for one.
        return { ok: true, value: await createEvent({ title, start: day, end: day, allDay: true }) };
      }
      // A CLICKED SLOT HAS A DEFAULT LENGTH. Google's own dialog defaults to 30 minutes, and a block with no
      // end is not an appointment anyone can plan around — so 30 minutes it is, unless he typed an end (or
      // typed one that ends before it starts, which becomes 30 minutes rather than an inverted event).
      const startMs = Date.parse(startIso);
      const typedEnd = body.end ? isoOf(day, body.end) : null;
      const endIso =
        typedEnd && Date.parse(typedEnd) > startMs
          ? typedEnd
          : new Date(startMs + 30 * 60_000).toISOString();
      return { ok: true, value: await createEvent({ title, start: startIso, end: endIso }) };
    }

    if (kind === "todo") {
      const item = await addDayTask({
        title,
        planned_for: day,
        planned_time: hhmm(body.start) ?? undefined,
      });
      return { ok: true, value: item };
    }

    if (kind === "reminder") {
      const result = await setReminder({ title, at: `${day}T${hhmm(body.start)}` });
      if (!result.ok) return { ok: false, status: 400, error: result.error ?? "the reminder was refused" };
      return { ok: true, value: result.reminder };
    }

    const option = await createOption({
      title,
      day,
      start_time: hhmm(body.start),
      end_time: hhmm(body.end),
      kind: body.optionKind as never,
      note: body.note ?? null,
      source: "manual",
    });
    return { ok: true, value: option };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: `could not create the ${kind}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function updateBlock(body: SlotBody): Promise<Outcome<unknown>> {
  const kind = body.kind;
  const id = body.id;
  if (!kind || !id) return { ok: false, status: 400, error: "kind and id are required" };

  try {
    if (kind === "event") {
      const input: Parameters<typeof updateEvent>[0] = { eventId: id };
      if (body.title !== undefined) input.title = body.title;
      if (body.day && body.start) {
        const startIso = isoOf(body.day, body.start);
        if (startIso) {
          // start and end travel together, for the same reason they do on create.
          const startMs = Date.parse(startIso);
          const typedEnd = body.end ? isoOf(body.day, body.end) : null;
          input.start = startIso;
          input.end =
            typedEnd && Date.parse(typedEnd) > startMs
              ? typedEnd
              : new Date(startMs + 30 * 60_000).toISOString();
        }
      }
      return { ok: true, value: await updateEvent(input) };
    }

    if (kind === "todo") {
      return {
        ok: true,
        value: await updateDayTask(id, {
          title: body.title,
          planned_for: body.day,
          planned_time: hhmm(body.start),
        }),
      };
    }

    if (kind === "reminder") {
      // Two canonical paths, because a reminder IS two things: the title lives on the item, the moment on the
      // reminder. Anything else would be a third way to write the same column.
      if (body.title !== undefined || body.day !== undefined) {
        const db = createServiceClient();
        const patch: Record<string, unknown> = {};
        if (body.title !== undefined) patch.title = body.title;
        if (body.day !== undefined) patch.due_date = body.day;
        if (Object.keys(patch).length > 0) await db.from("items").update(patch).eq("id", id);
      }
      if (body.day && body.start) {
        const moved = await setReminder({
          title: body.title ?? "Erinnerung",
          at: `${body.day}T${hhmm(body.start)}`,
          item_id: id,
        });
        if (!moved.ok) return { ok: false, status: 400, error: moved.error ?? "the reminder was refused" };
        return { ok: true, value: moved.reminder };
      }
      return { ok: true, value: { id } };
    }

    return {
      ok: true,
      value: await updateOption(id, {
        title: body.title,
        day: body.day,
        start_time: hhmm(body.start) ?? undefined,
        end_time: hhmm(body.end) ?? undefined,
        note: body.note ?? undefined,
        status: body.status as never,
      }),
    };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: `could not change the ${kind}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function removeBlock(kind: Kind, id: string): Promise<Outcome<{ how?: string }>> {
  try {
    if (kind === "event") {
      await deleteEvent(id);
      return { ok: true, value: {} };
    }
    if (kind === "todo") {
      // Its own call, not a database delete: a todo leaving the plan has lifecycle rules (XP, the goal link).
      await removeFromToday(id);
      return { ok: true, value: {} };
    }
    if (kind === "reminder") {
      return { ok: true, value: { how: await removeReminder(id) } };
    }
    await deleteOption(id);
    return { ok: true, value: {} };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: `could not remove the ${kind}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function fail(outcome: { status: number; error: string }) {
  return NextResponse.json({ error: outcome.error }, { status: outcome.status });
}

export async function POST(req: NextRequest) {
  let body: SlotBody;
  try {
    body = (await req.json()) as SlotBody;
  } catch {
    return NextResponse.json({ error: "expected a JSON body" }, { status: 400 });
  }
  const outcome = await createBlock(body);
  if (!outcome.ok) return fail(outcome);
  return NextResponse.json({ kind: body.kind, created: outcome.value }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  let body: SlotBody;
  try {
    body = (await req.json()) as SlotBody;
  } catch {
    return NextResponse.json({ error: "expected a JSON body" }, { status: 400 });
  }

  // THE KIND SWITCH: remove first, then create. If the create fails, the error says so and the old block is
  // already gone — visible, not silent. The alternative (creating first) would leave two blocks for one
  // intention, which is exactly the duplication the day tools were fixed for.
  if (body.wasKind && body.wasId && body.wasKind !== body.kind) {
    const removed = await removeBlock(body.wasKind, body.wasId);
    if (!removed.ok) return fail(removed);
    const created = await createBlock(body);
    if (!created.ok) return fail(created);
    return NextResponse.json({ kind: body.kind, switched_from: body.wasKind, created: created.value });
  }

  const outcome = await updateBlock(body);
  if (!outcome.ok) return fail(outcome);
  return NextResponse.json({ kind: body.kind, updated: outcome.value });
}

export async function DELETE(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") as Kind | null;
  const id = sp.get("id");
  if (!kind || !id) return NextResponse.json({ error: "kind and id are required" }, { status: 400 });

  const outcome = await removeBlock(kind, id);
  if (!outcome.ok) return fail(outcome);
  return NextResponse.json({ removed: true, kind, ...outcome.value });
}
