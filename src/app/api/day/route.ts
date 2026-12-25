import { NextRequest, NextResponse } from "next/server";
import {
  getDay,
  addDayTask,
  addWeekTask,
  addMonthTask,
  addYearTask,
  moveWeekTaskToDay,
  moveBucketTaskToDay,
  updateDayTask,
  reorderDay,
  removeFromToday,
  isDayString,
  localDay,
  type UpdateDayTaskInput,
} from "@/lib/day";

// GET /api/day?date=YYYY-MM-DD  → DayView (default today)
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date") ?? undefined;
  if (date !== undefined && !isDayString(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  try {
    const view = await getDay(date);
    return NextResponse.json(view);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

// POST /api/day  body { title, priority?, required?, planned_time?, goal_id?, planned_for?, week?, month?, year? }
//
// `week: true` means "sometime this week" — the todo goes into the WEEK bucket instead of onto the day
// (migration 0052). `month: true` / `year: true` are the two wider buckets of 2026-12-25 (migration 0062).
// Without a flag nothing changes, so every existing caller keeps its meaning.
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      title?: string;
      priority?: number;
      required?: boolean;
      planned_time?: string;
      goal_id?: string;
      planned_for?: string;
      week?: boolean;
      month?: boolean;
      year?: boolean;
    };
    if (!body.title || !body.title.trim()) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 });
    }
    if (body.planned_for !== undefined && !isDayString(body.planned_for)) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }
    if (body.week === true) {
      const weekItem = await addWeekTask({
        title: body.title.trim(),
        priority: body.priority,
        required: body.required,
        goal_id: body.goal_id,
        week: body.planned_for,
      });
      return NextResponse.json(weekItem, { status: 201 });
    }
    if (body.month === true || body.year === true) {
      const bucketInput = {
        title: body.title.trim(),
        priority: body.priority,
        required: body.required,
        goal_id: body.goal_id,
        day: body.planned_for,
      };
      const bucketItem = body.month === true ? await addMonthTask(bucketInput) : await addYearTask(bucketInput);
      return NextResponse.json(bucketItem, { status: 201 });
    }
    const item = await addDayTask({
      title: body.title.trim(),
      priority: body.priority,
      required: body.required,
      planned_time: body.planned_time,
      goal_id: body.goal_id,
      planned_for: body.planned_for,
    });
    return NextResponse.json(item, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

// PATCH /api/day  body { order: string[], date? } → reorder
//             or  body { id, ...patch }            → updateDayTask
export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as
      | { order?: string[]; date?: string }
      | ({ id?: string } & UpdateDayTaskInput);

    if (Array.isArray((body as { order?: string[] }).order)) {
      const { order, date } = body as { order: string[]; date?: string };
      if (date !== undefined && !isDayString(date)) {
        return NextResponse.json({ error: "Invalid date" }, { status: 400 });
      }
      await reorderDay(isDayString(date) ? date : localDay(), order);
      return NextResponse.json({ success: true });
    }

    const { id, ...patch } = body as { id?: string; action?: string } & UpdateDayTaskInput;
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    // TAKE IT OFF TODAY, WITHOUT DELETING IT. An explicit action rather than a patch, because the
    // right behaviour depends on what the row IS: a habit todo has to be dropped for the day or the
    // sweep recreates it, while an ordinary todo just goes back to the backlog — see removeFromToday.
    // (A stray `action` in a normal patch is harmless: updateDayTask whitelists its keys.)
    if ((body as { action?: string }).action === "remove-from-today") {
      return NextResponse.json(await removeFromToday(id));
    }

    // FROM THE WEEK LIST INTO THE DAY, in one write — see moveWeekTaskToDay. Also an action, because a plain
    // patch could set `planned_for` and leave `planned_week` behind, and then the row would sit in both lists.
    if ((body as { action?: string }).action === "week-to-today") {
      const day = (body as { date?: string }).date;
      if (day !== undefined && !isDayString(day)) {
        return NextResponse.json({ error: "Invalid date" }, { status: 400 });
      }
      return NextResponse.json(await moveWeekTaskToDay(id, day));
    }

    // THE SAME MOVE FROM THE MONTH OR YEAR BUCKET: set the day and clear both wide buckets in one write.
    if ((body as { action?: string }).action === "bucket-to-today") {
      const day = (body as { date?: string }).date;
      if (day !== undefined && !isDayString(day)) {
        return NextResponse.json({ error: "Invalid date" }, { status: 400 });
      }
      return NextResponse.json(await moveBucketTaskToDay(id, day));
    }

    const item = await updateDayTask(id, patch);
    return NextResponse.json(item);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
