import { createServiceClient } from "./supabase";
import { createItem, updateItem, type Item } from "./db";
import { getGoals } from "./goals";
import { kindHasStreak } from "./goal-kind";
import { dueDay, logicalDay } from "./dates";
import {
  monthKey,
  yearKey,
  prevMonth,
  prevYear,
  bucketSortKey,
  getVowsByHorizon,
  type VowsByHorizon,
} from "./horizons";

// Day-window logic for the "Today" view. Deliberately self-contained: it owns
// a tiny local-day helper (Europe/Vienna) rather than importing coach.ts, to
// avoid an import cycle (coach.ts already imports db.ts, and this module is
// imported by the day API route and later by the coach planning flow).

// The day the user is living, from the single shared definition in dates.ts.
//
// This is logicalDay(), not the calendar date: before 04:00 local it is the day
// that just ended, so a plan made at 1am is still "today" and a late reflection
// lands on the day the user was actually awake for.
export function localDay(date: Date = new Date()): string {
  return logicalDay(date);
}

// A plain calendar-date string, validated so bad input never reaches the DB.
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDayString(value: unknown): value is string {
  return typeof value === "string" && DAY_RE.test(value);
}

export interface DayView {
  date: string;
  today: Item[];
  /**
   * "Sometime this week" — todos for the week, not for a day (migration 0052, his ask of 2026-11-22). Only rows
   * with a `planned_week` and NO day are here, so this list and `today` can never show the same row.
   */
  week: Item[];
  /** The MONTH bucket (migration 0062) — a todo for "this month", no day, no week. */
  month: Item[];
  /** The YEAR bucket (migration 0062) — a todo for "this year"; the loosest bucket, so it takes a row last. */
  year: Item[];
  /**
   * THE LATER LANE (2026-12-25). `month` and `year` are THIS month and THIS year — a todo bucketed for a future
   * horizon (planned_month "2027-01", planned_year "2027") matched no lane at all and vanished from the tab AND
   * from Nova's context. Measured that day: she turned his 2027 goals into todos in exactly those buckets and
   * then, one turn later, created one of them a second time because she could not see the first.
   */
  later: Item[];
  /** The Vorsätze per horizon: qualitative lines, read in their section, no checkbox (migration 0062). */
  vows: VowsByHorizon;
  due: Item[];
  backlog: Item[];
  counts: { total: number; done: number; open: number; requiredOpen: number };
}

const TODO_COLS =
  "id,type,title,content,priority,status,tags,due_date,notification_time,xp_awarded,planned_for,planned_time,planned_week,planned_month,planned_year,day_order,required,goal_id,milestone_id,resolved_at,created_at,updated_at";

// Supabase builders are PromiseLike (not Promise) — never call .catch() on one;
// await inside a try/catch instead.
async function fetchTodos(): Promise<Item[]> {
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select(TODO_COLS)
      .eq("type", "todo")
      .neq("status", "archived");
    if (error) throw new Error(error.message);
    return (data ?? []) as Item[];
  } catch {
    // An empty day (or missing table) must return empty arrays, never throw.
    return [];
  }
}

// Stable in-memory ordering for the "today" group:
//   open items first, by day_order (nulls last), then priority, then planned_time.
//   completed items afterwards, by updated_at desc.
function sortToday(items: Item[]): Item[] {
  const open = items.filter((i) => i.status !== "done");
  const done = items.filter((i) => i.status === "done");

  open.sort((a, b) => {
    const ao = a.day_order;
    const bo = b.day_order;
    if (ao == null && bo != null) return 1;
    if (ao != null && bo == null) return -1;
    if (ao != null && bo != null && ao !== bo) return ao - bo;
    if ((a.priority ?? 3) !== (b.priority ?? 3)) return (a.priority ?? 3) - (b.priority ?? 3);
    const at = a.planned_time ?? "";
    const bt = b.planned_time ?? "";
    if (at !== bt) return at < bt ? -1 : 1;
    return 0;
  });

  done.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));

  return [...open, ...done];
}

// --- resolution --------------------------------------------------------------
//
// A finished task is NOT resolved the moment it is ticked. The day it belongs to
// is still running, and the crossed-out row is the record of what the user did
// today — that is the point of the Today view. It resolves when its day is over,
// and that is what puts it out of the Todo list and out of the day.
//
// Resolution deliberately does not touch status or planned_for: those are the
// history keys the Stats tab (getTaskTrend), the day metrics (getDayMetrics) and
// the milestone roll-up (syncMilestoneFromTasks) read. Hiding is resolved_at's
// job alone, which is also what makes it reversible — set it back to null and the
// task is live again.
//
// Which day does a finished task belong to? The day it was planned for if it was
// planned, otherwise the day it was completed. A task planned for a FUTURE day
// that was already ticked stays live: its day has not happened yet.
export function finishedDay(row: {
  planned_for: string | null;
  updated_at: string;
}): string {
  return row.planned_for ?? logicalDay(new Date(row.updated_at));
}

/**
 * Put every finished task whose day is over out of view. Returns how many were
 * resolved (0 when there was nothing to do, which is the normal case).
 *
 * Best-effort by design: a failed sweep leaves an item visible, and the next
 * sweep — or the next morning run — picks it up. It must never cost the user his
 * day view.
 */
export async function resolveFinishedTodos(day?: string): Promise<number> {
  const today = isDayString(day) ? day : localDay();
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select("id,planned_for,updated_at")
      .eq("type", "todo")
      .eq("status", "done")
      .is("resolved_at", null);
    if (error) throw new Error(error.message);

    const finished = (
      (data ?? []) as { id: string; planned_for: string | null; updated_at: string }[]
    ).filter((row) => finishedDay(row) < today);
    if (finished.length === 0) return 0;

    const stamp = new Date().toISOString();
    for (const row of finished) {
      const { error: upErr } = await db
        .from("items")
        .update({ resolved_at: stamp })
        .eq("id", row.id);
      if (upErr) throw new Error(upErr.message);
    }
    return finished.length;
  } catch {
    return 0;
  }
}

/**
 * A HABIT'S TODO IS FOR TODAY ONLY.
 *
 * It used to be neither finished nor put away, and it carried `due_date = its own day`, so getDay()
 * — which surfaces every active todo whose due date has arrived — showed an undone "Regelmäßig Sport
 * machen" as overdue the next morning, and the morning after that, forever. He asked for exactly what
 * this does: "these are todos from habits. i feel like these should have an expiry date. if i dont do
 * them they are resolved automatically".
 *
 * HISTORY, AND NO LONGER PRODUCTION (2026-11-20): since streaks stopped getting plan rows at all (his
 * spec: "Streaks dürfen NICHT als Tasks im Tagesplan auftauchen"), nothing writes a row for this sweep to
 * find. It stays because his real database is still full of the old rows, and those must keep expiring.
 *
 * RESOLVED, and deliberately neither done nor archived: the day ended without it, which is not an
 * achievement, and it is not a decision to drop the habit either. So `status` stays 'active' — never
 * archived, which would claim he said no — `due_date` is cleared so it can never resurface as a
 * deadline, and `resolved_at` records that the day is closed. The row and its goal link survive, so the
 * history is still there to read.
 */
export async function expireStaleHabitTodos(day?: string): Promise<number> {
  const today = isDayString(day) ? day : localDay();
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select("id,planned_for,title")
      .eq("type", "todo")
      .eq("status", "active")
      .is("resolved_at", null)
      .contains("tags", ["habit"]);
    if (error) throw new Error(error.message);

    const stale = ((data ?? []) as { id: string; planned_for: string | null; title: string }[]).filter(
      (row) => row.planned_for != null && row.planned_for < today
    );
    if (stale.length === 0) return 0;

    const stamp = new Date().toISOString();
    let expired = 0;
    for (const row of stale) {
      const { error: upErr } = await db
        .from("items")
        .update({ resolved_at: stamp, due_date: null })
        .eq("id", row.id);
      if (upErr) throw new Error(upErr.message);
      expired++;
    }
    console.log(
      `  [day] ${expired} habit todo${expired === 1 ? "" : "s"} expired with their day (not done, not dropped)`
    );
    return expired;
  } catch (err) {
    // Best-effort like every other sweep: an expiry that fails leaves one stale row, and the next
    // morning picks it up. It must never cost him the day view.
    console.log(`  [day] could not expire stale habit todos: ${(err as Error).message}`);
    return 0;
  }
}

export async function getDay(day?: string): Promise<DayView> {
  const date = isDayString(day) ? day : localDay();
  const weekOf = weekStart(date);
  const monthOf = monthKey(date);
  const yearOf = yearKey(date);

  // Opening the day is the natural moment to put yesterday's finished work away, and to close the
  // books on yesterday's habit todos that never happened.
  await resolveFinishedTodos();
  await expireStaleHabitTodos(date);
  // …and to settle what LAST week's unfinished week todos do: one more week, or the backlog
  // (his decision — see carryWeekTodos).
  await carryWeekTodos(weekOf);
  // …and the same for the two new horizons (migration 0062): last month's unfinished month todos carry into
  // this month once, then fall into the backlog; a year todo survives its year the same way.
  await carryMonthTodos(monthOf);
  await carryYearTodos(yearOf);

  const all = await fetchTodos();

  // A resolved item no longer occupies its day. It keeps its planned_for, it just
  // stops being planned. An ARCHIVED one does not occupy it either: archiving is how he says "not
  // this one", and removeFromToday uses it to take a habit todo off the day without the sweep putting
  // it straight back — so an archived row must not still be visible here, or removing it would do
  // nothing visible at all.
  const todayAll = all.filter(
    (i) => i.planned_for === date && i.resolved_at == null && i.status !== "archived"
  );
  const inToday = new Set(todayAll.map((i) => i.id));
  const today = sortToday(todayAll);

  // Safety net: an active todo whose due_date has arrived (or passed) shows up
  // even if the user never planned it, so a deadline can't hide behind a
  // missing plan.
  // THE COMPARISON, AND WHY IT IS A FUNCTION NOW. `due_date` is a timestamptz, so it arrives as
  // "2026-10-03T12:00:00+00:00" (or "2026-10-03" when a plain day was written into it). Comparing those to
  // a day string is a STRING comparison, and it fails ONLY for the same day: "2026-10-03T…" > "2026-10-03"
  // because it is the same prefix plus more characters, while "2026-10-02T…" < "2026-10-03" passes by luck
  // of the earlier digit. So this net hid exactly the deadline that was due TODAY — the one he reported
  // twice on 2026-10-03 ("es war nicht in meinem Today Tab") — and let every older one through. dueDay()
  // resolves either shape to his local calendar day before comparing.
  const due = all
    .filter((i) => {
      // A resolved item is closed — it must never come back as a deadline. Without this, expiring a
      // habit todo would hide it from today and then show it again here, which is the same pile-up
      // wearing a different hat.
      const dueOn = dueDay(i.due_date);
      return (
        i.status === "active" &&
        i.resolved_at == null &&
        dueOn != null &&
        dueOn <= date &&
        !inToday.has(i.id)
      );
    })
    .sort((a, b) => {
      const ad = dueDay(a.due_date) ?? "";
      const bd = dueDay(b.due_date) ?? "";
      if (ad !== bd) return ad < bd ? -1 : 1;
      return 0;
    });

  // THIS WEEK (2026-11-22, his words: "if i say i wanna do sth this week … i want the todos to be collected
  // there"). A week todo is one WITHOUT a day; the moment `planned_for` is set it belongs to that day, which is
  // what keeps the two lists disjoint. A finished one stays visible until the week is over — a tick is a record,
  // and a week's plan losing its finished half on Tuesday would be a strange kind of honesty.
  const week = all
    .filter(
      (i) => i.planned_week === weekOf && i.planned_for == null && i.status !== "archived"
    )
    .sort((a, b) => {
      const ad = a.status === "done" ? 1 : 0;
      const bd = b.status === "done" ? 1 : 0;
      if (ad !== bd) return ad - bd;
      if ((a.priority ?? 3) !== (b.priority ?? 3)) return (a.priority ?? 3) - (b.priority ?? 3);
      return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
    });

  // THIS MONTH and THIS YEAR (migration 0062, his ask of 2026-12-25: "die daily componente, die weekly
  // componente, die monthly und die yearly"). Same shape as the week lane: a bucket todo has NO day, and a row
  // sits in exactly one bucket — the narrower bucket wins, so the four lists can never show the same row twice.
  const inBucket = (i: Item): boolean =>
    i.planned_for == null && i.planned_week == null && i.planned_month == null && i.planned_year == null;
  const sortBucket = (a: Item, b: Item): number => {
    const ad = a.status === "done" ? 1 : 0;
    const bd = b.status === "done" ? 1 : 0;
    if (ad !== bd) return ad - bd;
    if ((a.priority ?? 3) !== (b.priority ?? 3)) return (a.priority ?? 3) - (b.priority ?? 3);
    return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
  };
  // The NARROWEST bucket a row holds: a day wins over a week, a week over a month, a month over a year.
  const noDayNoWeek = (i: Item): boolean => i.planned_for == null && i.planned_week == null;
  const month = all
    .filter((i) => i.planned_month === monthOf && noDayNoWeek(i) && i.status !== "archived")
    .sort(sortBucket);
  const year = all
    .filter(
      (i) =>
        i.planned_year === yearOf &&
        noDayNoWeek(i) &&
        i.planned_month == null &&
        i.status !== "archived"
    )
    .sort(sortBucket);

  // LATER (2026-12-25): every open month/year todo whose bucket is NOT the current one — almost always a FUTURE
  // horizon (his 2027 goals), occasionally a stray past one no carry reached. Soonest first, by the bucket key.
  // A ticked one is left out: a done todo has no horizon, and "Later" is a plan, not a record.
  const later = all
    .filter(
      (i) =>
        i.status === "active" &&
        noDayNoWeek(i) &&
        ((i.planned_month != null && i.planned_month !== monthOf) ||
          (i.planned_month == null && i.planned_year != null && i.planned_year !== yearOf))
    )
    .sort((a, b) => {
      const ak = bucketSortKey(a);
      const bk = bucketSortKey(b);
      if (ak !== bk) return ak.localeCompare(bk);
      return sortBucket(a, b);
    });

  // A week (or month, or year) todo is NOT backlog: the backlog is "someday", those are buckets. Without the
  // extra conditions every bucket item would appear twice on the same screen.
  const backlog = all
    .filter((i) => i.status === "active" && inBucket(i))
    .sort((a, b) => {
      if ((a.priority ?? 3) !== (b.priority ?? 3)) return (a.priority ?? 3) - (b.priority ?? 3);
      return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
    })
    .slice(0, 50);

  const vows = await getVowsByHorizon();

  const total = today.length;
  const done = today.filter((i) => i.status === "done").length;
  const open = total - done;
  const requiredOpen = today.filter((i) => i.status !== "done" && i.required).length;

  return {
    date,
    today,
    week,
    month,
    year,
    later,
    vows,
    due,
    backlog,
    counts: { total, done, open, requiredOpen },
  };
}

/**
 * Monday of the week a day belongs to — the ONE key a week todo is stored under.
 *
 * Same rule as `mondayOf` in lib/week.ts (the grid's): Monday starts the week, and the value is a plain
 * YYYY-MM-DD so every comparison is a calendar-day string and no timezone can move an item into the wrong week.
 * It is duplicated here — six lines — because this module is deliberately dependency-free (see the header) while
 * week.ts pulls the Google calendar client in. `week-todos-test` asserts the two agree on all seven weekdays, so
 * they cannot drift apart without failing.
 */
export function weekStart(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7; // Monday = 0 … Sunday = 6
  dt.setUTCDate(dt.getUTCDate() - back);
  return dt.toISOString().slice(0, 10);
}

/** A Monday, moved by whole weeks (`shiftDay` lives further down and works on days). */
function shiftWeek(monday: string, weeks: number): string {
  const [y, m, d] = monday.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + weeks * 7);
  return dt.toISOString().slice(0, 10);
}

/**
 * WHAT HAPPENS TO A WEEK TODO THAT SURVIVED ITS WEEK — his decision, 2026-11-22:
 * "Sie wandern in die neue Woche (wie eine offene Aufgabe in den nächsten Tag wandert) — nach zwei Wochen ohne
 * Erledigung fallen sie in den Backlog."
 *
 * So an OPEN week todo from last week lands on this week; one that has already been carried once — it is older
 * than last Monday — gives up its week and joins the backlog. AGE is decided by `created_at`, because carrying
 * REWRITES `planned_week`, and a rule based on that column would carry the same item for ever.
 *
 * Finished and resolved rows are history: they are left exactly as they are.
 */
export async function carryWeekTodos(weekOf: string): Promise<{ carried: number; dropped: number }> {
  const db = createServiceClient();
  const lastMonday = shiftWeek(weekOf, -1);
  let carried = 0;
  let dropped = 0;
  try {
    const { data } = await db
      .from("items")
      .select("id,planned_week,status,resolved_at,created_at")
      .eq("type", "todo")
      .not("planned_week", "is", null)
      .lt("planned_week", weekOf)
      .neq("status", "archived")
      .limit(500);
    const rows = (data ?? []) as {
      id: string;
      planned_week: string;
      status: string;
      resolved_at: string | null;
      created_at: string;
    }[];
    for (const row of rows) {
      if (row.status === "done" || row.resolved_at != null) continue;
      const born = dueDay(row.created_at);
      const stays = born != null && born >= lastMonday;
      const { error } = await db
        .from("items")
        .update({ planned_week: stays ? weekOf : null, updated_at: new Date().toISOString() })
        .eq("id", row.id);
      if (error) continue;
      if (stays) carried++;
      else dropped++;
    }
    if (carried || dropped) {
      console.log(
        `  [day] week todos: ${carried} carried into ${weekOf}, ${dropped} fell into the backlog`
      );
    }
  } catch {
    // a carry that cannot read must not cost the Today tab
  }
  return { carried, dropped };
}

export interface AddWeekTaskInput {
  title: string;
  priority?: number;
  required?: boolean;
  goal_id?: string;
  milestone_id?: string;
  /** Any day inside the week — the Monday is derived. Defaults to today's week. */
  week?: string;
}

/**
 * "I want to do this sometime this week" — a todo for the WEEK, not for a day.
 *
 * Idempotent by title within the week, for the same reason every other write here is: he (or the model) says the
 * same intention twice ("Sport diese Woche" / "diese Woche noch Sport") and two rows is exactly the duplicate he
 * has reported about four different features.
 */
export async function addWeekTask(input: AddWeekTaskInput): Promise<Item> {
  const weekOf = weekStart(isDayString(input.week) ? input.week : localDay());
  const title = input.title.trim();
  const db = createServiceClient();
  try {
    const { data } = await db
      .from("items")
      .select("id,title")
      .eq("type", "todo")
      .eq("planned_week", weekOf)
      .neq("status", "archived");
    const key = titleKey(title);
    const existing = ((data ?? []) as { id: string; title: string }[]).find(
      (r) => titleKey(r.title) === key
    );
    if (existing) {
      const { data: row } = await db
        .from("items")
        .select(TODO_COLS)
        .eq("id", existing.id)
        .maybeSingle();
      if (row) return row as Item;
    }
  } catch {
    // a failed dedupe read is not a reason to lose the task
  }
  return createItem({
    type: "todo",
    title,
    planned_week: weekOf,
    priority: input.priority,
    required: input.required,
    goal_id: input.goal_id,
    milestone_id: input.milestone_id ?? undefined,
    tags: ["week"],
  });
}

/**
 * "→ today": the ONE move between the two lists. A single update sets the day AND clears the week, so the row
 * can never be in both lists and never in neither.
 */
export async function moveWeekTaskToDay(id: string, day?: string): Promise<Item> {
  const target = isDayString(day) ? day : localDay();
  const dayOrder = (await maxDayOrder(target)) + 1;
  return updateDayTask(id, { planned_for: target, planned_week: null, day_order: dayOrder });
}

// --- the MONTH and YEAR buckets (migration 0062) ------------------------------
//
// "this month" and "this year" as todo buckets, the same shape the week bucket has: a bucket todo has NO day,
// and moving it onto a day clears the bucket in the SAME write, so a row can never sit in two lists.
// The rule is: a row lives in the NARROWEST bucket that holds it (day > week > month > year).

export type BucketHorizon = "month" | "year";

export interface AddBucketTaskInput {
  title: string;
  priority?: number;
  required?: boolean;
  goal_id?: string;
  milestone_id?: string;
  /** Any day inside the month / year wanted. Defaults to today's. */
  day?: string;
}

async function addBucketTask(
  input: AddBucketTaskInput,
  horizon: BucketHorizon
): Promise<Item> {
  const day = isDayString(input.day) ? input.day : localDay();
  const key = horizon === "month" ? monthKey(day) : yearKey(day);
  const column = horizon === "month" ? "planned_month" : "planned_year";
  const title = input.title.trim();
  const db = createServiceClient();
  // Idempotent by title inside the bucket, like every other write here: saying the same thing twice must not
  // make two rows.
  try {
    const { data } = await db
      .from("items")
      .select("id,title")
      .eq("type", "todo")
      .eq(column, key)
      .neq("status", "archived");
    const wanted = titleKey(title);
    const existing = ((data ?? []) as { id: string; title: string }[]).find(
      (r) => titleKey(r.title) === wanted
    );
    if (existing) {
      const { data: row } = await db.from("items").select(TODO_COLS).eq("id", existing.id).maybeSingle();
      if (row) return row as Item;
    }
  } catch {
    // a failed dedupe read is not a reason to lose the task
  }
  return createItem({
    type: "todo",
    title,
    priority: input.priority,
    required: input.required,
    goal_id: input.goal_id,
    milestone_id: input.milestone_id ?? undefined,
    tags: [horizon],
    ...(horizon === "month" ? { planned_month: key } : { planned_year: key }),
  });
}

export const addMonthTask = (input: AddBucketTaskInput): Promise<Item> =>
  addBucketTask(input, "month");

export const addYearTask = (input: AddBucketTaskInput): Promise<Item> =>
  addBucketTask(input, "year");

/**
 * "→ today" from a month / year bucket: set the day and clear BOTH wide buckets in one write.
 */
export async function moveBucketTaskToDay(id: string, day?: string): Promise<Item> {
  const target = isDayString(day) ? day : localDay();
  const dayOrder = (await maxDayOrder(target)) + 1;
  return updateDayTask(id, {
    planned_for: target,
    planned_week: null,
    planned_month: null,
    planned_year: null,
    day_order: dayOrder,
  });
}

/**
 * WHAT HAPPENS TO AN UNFINISHED MONTH TODO — the same rule the week bucket has (carryWeekTodos, his decision of
 * 2026-11-22), applied to months: an open month todo from LAST month carries into this month ONCE; one that was
 * already carried (created before last month) gives up its bucket and joins the backlog. Age is decided by
 * `created_at`, because a carry rewrites the bucket column itself. Finished and resolved rows are history.
 */
export async function carryMonthTodos(
  monthOf: string
): Promise<{ carried: number; dropped: number }> {
  const db = createServiceClient();
  const last = prevMonth(monthOf);
  let carried = 0;
  let dropped = 0;
  try {
    const { data } = await db
      .from("items")
      .select("id,planned_month,status,resolved_at,created_at")
      .eq("type", "todo")
      .not("planned_month", "is", null)
      .lt("planned_month", monthOf)
      .neq("status", "archived")
      .limit(500);
    const rows = (data ?? []) as {
      id: string;
      planned_month: string;
      status: string;
      resolved_at: string | null;
      created_at: string;
    }[];
    for (const row of rows) {
      if (row.status === "done" || row.resolved_at != null) continue;
      const born = dueDay(row.created_at);
      const stays = born != null && monthKey(born) >= last;
      const { error } = await db
        .from("items")
        .update({ planned_month: stays ? monthOf : null, updated_at: new Date().toISOString() })
        .eq("id", row.id);
      if (error) continue;
      if (stays) carried++;
      else dropped++;
    }
  } catch {
    // a carry that cannot read must not cost him his Today tab
  }
  return { carried, dropped };
}

/** The same rule for the YEAR bucket: one carry into the new year, then the backlog. */
export async function carryYearTodos(
  yearOf: string
): Promise<{ carried: number; dropped: number }> {
  const db = createServiceClient();
  const last = prevYear(yearOf);
  let carried = 0;
  let dropped = 0;
  try {
    const { data } = await db
      .from("items")
      .select("id,planned_year,status,resolved_at,created_at")
      .eq("type", "todo")
      .not("planned_year", "is", null)
      .lt("planned_year", yearOf)
      .neq("status", "archived")
      .limit(500);
    const rows = (data ?? []) as {
      id: string;
      planned_year: string;
      status: string;
      resolved_at: string | null;
      created_at: string;
    }[];
    for (const row of rows) {
      if (row.status === "done" || row.resolved_at != null) continue;
      const born = dueDay(row.created_at);
      const stays = born != null && yearKey(born) >= last;
      const { error } = await db
        .from("items")
        .update({ planned_year: stays ? yearOf : null, updated_at: new Date().toISOString() })
        .eq("id", row.id);
      if (error) continue;
      if (stays) carried++;
      else dropped++;
    }
  } catch {
    // best-effort, like every carry
  }
  return { carried, dropped };
}

// Max day_order currently used on a given day (-1 when the day is empty).
async function maxDayOrder(day: string): Promise<number> {
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select("day_order")
      .eq("type", "todo")
      .eq("planned_for", day)
      .order("day_order", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const v = (data as { day_order: number | null } | null)?.day_order;
    return v ?? -1;
  } catch {
    return -1;
  }
}

export interface AddDayTaskInput {
  title: string;
  priority?: number;
  required?: boolean;
  planned_time?: string;
  goal_id?: string;
  milestone_id?: string;
  planned_for?: string;
}

// Title comparison that ignores case, punctuation and spacing, so
// "Morning Workout (Arm-Routine)" and "morning workout  ( arm-routine )" are
// recognised as the same task.
function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .trim();
}

/**
 * A todo already planned for this day under the same title, if there is one —
 * whatever its status, as long as it was not dropped.
 *
 * WHY NOT "active only" (fixed 2026-09-21). This used to match open tasks only, so the
 * guard forgot a task the moment it was ticked: plan "Frühstück" in the morning, tick it,
 * plan the day again in the evening, and the same task was written a SECOND time under the
 * same title on the same day. That is where every duplicate pair in this store came from —
 * measured: 7 pairs on 18./19.09, and every one of them is a pair of DONE rows of a
 * recurring daily item (Frühstück, Einkaufen, Workout, Abend-Reflexion). The intent has
 * always been "never a second copy of the same task on the same day"; this now enforces it
 * for the whole day rather than for the part of it before the first tick.
 *
 * `archived` is excluded on purpose: that status means "dropped without doing it", and a
 * dropped task may legitimately be rescheduled.
 */
export async function findDayTaskByTitle(
  day: string,
  title: string
): Promise<Item | null> {
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select(TODO_COLS)
      .eq("type", "todo")
      .neq("status", "archived")
      .eq("planned_for", day);
    if (error) throw new Error(error.message);
    const key = titleKey(title);
    return ((data ?? []) as Item[]).find((i) => titleKey(i.title) === key) ?? null;
  } catch {
    return null; // a failed lookup must never block creating the task
  }
}

/**
 * The row on this day that already REPRESENTS this goal, if there is one.
 *
 * WHY THIS EXISTS (2026-10-12, in his words: "todos were created in 2 ways like Morgensport and sth
 * else"): the streak's todo is named after the GOAL ("Morgens Sport machen"), while the plan block carries
 * his shorter phrase for the same thing ("Morgensport"). Both carry the same `goal_id`, and title
 * matching can never see that — so one intention became two rows on his day, and the streak row sat there
 * with no time while the block sat beside it with one.
 */
export async function findDayTaskByGoal(day: string, goalId: string): Promise<Item | null> {
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select(TODO_COLS)
      .eq("type", "todo")
      .neq("status", "archived")
      .eq("planned_for", day)
      .eq("goal_id", goalId)
      .order("day_order", { ascending: true, nullsFirst: false })
      .limit(1);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Item[])[0] ?? null;
  } catch {
    return null; // a failed lookup must never block the plan
  }
}

/**
 * An OPEN task with this title from a day BEFORE `beforeDay` — or with no day at all.
 *
 * This is the row that used to be forgotten, and forgetting it is what created a duplicate every
 * single morning (see addDayTask).
 */
export async function findOpenTaskByTitleBefore(
  title: string,
  beforeDay: string
): Promise<Item | null> {
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select(TODO_COLS)
      .eq("type", "todo")
      .eq("status", "active")
      .or(`planned_for.is.null,planned_for.lt.${beforeDay}`)
      // Oldest first: the ORIGINAL is the row to move, not yesterday's copy of it.
      .order("planned_for", { ascending: true, nullsFirst: false })
      .limit(200);
    if (error) throw new Error(error.message);
    const key = titleKey(title);
    return ((data ?? []) as Item[]).find((i) => titleKey(i.title) === key) ?? null;
  } catch {
    return null; // a failed lookup must never block creating the task
  }
}

export async function addDayTask(input: AddDayTaskInput): Promise<Item> {
  const day = isDayString(input.planned_for) ? input.planned_for : localDay();

  // Never a second copy of the same task on the same day: the existing row is
  // returned instead, so a re-plan is idempotent rather than duplicating work.
  const existing = await findDayTaskByTitle(day, input.title);
  if (existing) {
    // A SECOND STATEMENT ABOUT THE SAME TASK IS A CORRECTION, NOT A COPY — and until now the
    // correction was thrown away together with the duplicate it prevented. The row came back exactly
    // as it was, so "leg mir X für heute 15:00 an" → "nein, doch 16:00" left 15:00 on his day, and
    // the eval case `one-row-per-truth` had been red for precisely this (2026-10-10). Prevent-or-
    // ignore is not the same as prevent-or-apply: the second sentence is the one he means.
    //
    // Only a STATED time is applied. Silence must not wipe a time that is already on the row — the
    // same rule the event options use for a poster sent twice.
    if (input.planned_time && input.planned_time !== existing.planned_time) {
      const corrected = await updateDayTask(existing.id, {
        planned_time: input.planned_time,
      }).catch(() => null);
      if (corrected) return corrected;
    }
    return existing;
  }

  // ... and never a second copy CARRIED OVER from an earlier day.
  //
  // WHY (the complaint on 23.09., 24.09. AND 26.09.): "Du hast aber morgen Sport doppelt angelegt",
  // and on the 26th the list held SIX open rows called "Hausarzt anrufen" — one born each morning,
  // because this function only ever looked at TODAY. So one unfinished call became a growing pile,
  // and he had to ask for the cleanup by hand ("Ja, bitte räum da auf, danke") while the assistant
  // read six ids aloud.
  //
  // The rule is simple: a task he did not do is the SAME task tomorrow. The row is MOVED to the day
  // rather than copied, so its id, its goal link, its milestone link and anything written on it
  // survive — and the wording he sees is the wording he saw yesterday. `done` and `archived` are
  // excluded on purpose: those are decisions, and silently re-proposing a dropped task would undo
  // one.
  const carried = await findOpenTaskByTitleBefore(input.title, day);
  if (carried) {
    const patch: UpdateDayTaskInput = { planned_for: day, day_order: (await maxDayOrder(day)) + 1 };
    if (input.planned_time) patch.planned_time = input.planned_time;
    const moved = await updateDayTask(carried.id, patch).catch(() => null);
    if (moved) return moved;
    // A failed move falls through to creating today's row: the day must still hold the task.
  }

  const dayOrder = (await maxDayOrder(day)) + 1;

  // A real todo — the same row the user sees in the todo list.
  //
  // NO `today` TAG (removed 2026-09-21). The day a task belongs to is `planned_for`; the
  // tag was a second, weaker copy of that same fact, and NOTHING ever read it — the Today
  // view is a planned_for query. So it only accumulated: a task kept the tag forever, and
  // yesterday's leftovers still wore a "today" chip in the item detail while sitting in the
  // backlog. That is what made it look like the same task lived in two places. A label the
  // app writes and nobody reads is a label that only misleads.
  return createItem({
    type: "todo",
    title: input.title,
    priority: input.priority ?? 3,
    required: input.required ?? true,
    planned_for: day,
    planned_time: input.planned_time,
    goal_id: input.goal_id,
    milestone_id: input.milestone_id,
    day_order: dayOrder,
  });
}

/**
 * The tool-facing form of addDayTask: the same row, plus whether it was MOVED from an earlier day
 * or created now.
 *
 * The distinction has to reach the user. "Hausarzt anrufen steht jetzt drin" is true either way, but
 * only one of those answers tells him that yesterday's task came with it — and reporting a move as a
 * creation is how five copies of one call became invisible in the first place.
 */
export async function addOrMoveDayTask(
  input: AddDayTaskInput
): Promise<{ item: Item; moved: boolean }> {
  const day = isDayString(input.planned_for) ? input.planned_for : localDay();
  const before = await findOpenTaskByTitleBefore(input.title, day);
  const item = await addDayTask(input);
  // Same row back ⇒ that is the carried one, so this was a move.
  return { item, moved: !!before && before.id === item.id };
}

/** One block of a plan, as the model sends it. */
export interface PlanWriteBlock {
  title: string;
  /** "HH:MM" local, or null for "today, no particular time". */
  time?: string | null;
  /** A goal TITLE; resolved to an id here so the todo is linked. */
  goal?: string | null;
  milestone?: string | null;
  priority?: number;
  required?: boolean;
}

export interface PlanWriteResult {
  day: string;
  /** Titles that did not exist anywhere and were created on this day. */
  created: string[];
  /** Titles that already existed OPEN on an earlier day and were MOVED here. */
  moved: string[];
  /** Titles already on this day — returned as they were, never duplicated. */
  kept: string[];
  failures: { title: string; error: string }[];
  /**
   * Blocks that named a STREAK and were therefore not written. Deliberately NOT `failures`: nothing went wrong,
   * the rule worked. Counting it as an error made `plan_day` report success:false, which sent the model into a
   * retry round for a plan that had actually been written (2026-11-28).
   */
  droppedStreaks: { title: string; reason: string }[];
  /**
   * Blocks that were NOT written because they would resurrect something he already dropped or finished (2026-12-04,
   * his words: "when i say sth is done, the next day it comes again"). Not `failures` either: nothing broke, the
   * memory worked. The reason names the row, so she can ask instead of re-planning.
   */
  leftOut: { title: string; reason: string }[];
  /**
   * Week todos of that week that are still OPEN and did NOT make it onto the day.
   *
   * His ask (2026-12-04): "i have these weekly todos, nova should think okay which of those fit into my day and maybe
   * when in doubt, nova should be able to ask before setting the day plan". A list is what makes the ask possible —
   * before this, the week rows were in the context but nothing connected them to the plan that had just been written.
   */
  leftOutWeeks: string[];
  /**
   * The day as it stands AFTER the writes, read back from the table.
   *
   * This is the point of the whole function: the caller reports THIS and not the plan it intended.
   * The failure he hit on 2026-09-28 was not a wrong plan — it was a described plan that had not
   * been written ("Wir haben absolut nicht irgendwie meinen Tag geplant"), after six requests in
   * five minutes and three verification corrections.
   */
  onDay: { title: string; time: string | null; status: string }[];
}

/**
 * ARE THESE TWO BLOCKS THE SAME INTENTION? (2026-12-04)
 *
 * titleKey equality only catches the identical wording. "Teppich" and "Teppich kaufen" are one thing to him, and the
 * plan held both — he had to say "nimm den doppelten termin raus" (2026-12-03 18:03). So: equal after normalising, or
 * the shorter one appears as a WHOLE WORD inside the longer one (and is at least 4 characters, so "Gym" and "Brot"
 * do not swallow each other).
 */
function sameIntent(a: string, b: string): boolean {
  const x = titleKey(a);
  const y = titleKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length < 4) return false;
  // A CONTINUATION, NOT ANY CONTAINMENT (corrected the same day, caught by atomic-writes-test). The first version
  // matched the shorter title anywhere inside the longer one, so "Abend-Reflexion" was "the same intention" as
  // "Einkauf-Abend-Reflexion" and — worse — any block whose title merely ENDED with an existing one was swallowed.
  // What he means by a duplicate is the same subject with a few more words after it: "Teppich" → "Teppich kaufen",
  // "Einkaufen" → "Einkaufen Biomarkt". So the longer title must START with the shorter one and a word boundary.
  return long.startsWith(`${short} `);
}

/**
 * Write a whole day plan in ONE call, then read the day back.
 *
 * WHY THIS EXISTS (2026-09-28, the loudest failure in the log): a plan was described to him as a
 * dozen separate `add_day_task` calls behind the prose. Some landed, some did not, and the writes
 * only happened AFTER the honesty loop had corrected the model three times — five minutes and six
 * of his messages later. One call cannot be half-skipped: either the plan is written or the result
 * says what failed, and the same call is idempotent, so a re-plan moves and reuses instead of
 * piling up.
 */
export async function writePlan(day: string, blocks: PlanWriteBlock[]): Promise<PlanWriteResult> {
  const target = isDayString(day) ? day : localDay();
  const created: string[] = [];
  const moved: string[] = [];
  const kept: string[] = [];
  const failures: { title: string; error: string }[] = [];
  const droppedStreaks: { title: string; reason: string }[] = [];
  const leftOut: { title: string; reason: string }[] = [];
  let leftOutWeeks: string[] = [];

  // Goal titles → ids, once, so every block that names a goal is linked to it.
  const goalByTitle = new Map<string, string>();
  const goalNameById = new Map<string, string>();
  // The STREAK goals by id: a block naming one is not a task (see the note below).
  const streakGoalIds = new Set<string>();
  try {
    for (const g of await getGoals("active")) {
      goalByTitle.set(g.title.trim().toLowerCase(), g.id);
      goalNameById.set(g.id, g.title.trim());
      if (kindHasStreak(g.kind)) streakGoalIds.add(g.id);
    }
  } catch {
    // No goals readable: the blocks still get written, just unlinked.
  }

  // Resolve milestone titles against the goals they belong to, so "Secure bis 30.9." works as a
  // block target without the model needing ids it does not have.
  const milestoneIds = new Map<string, string>();
  try {
    const db = createServiceClient();
    const { data } = await db.from("milestones").select("id,title").neq("done", true);
    for (const m of (data ?? []) as { id: string; title: string }[]) {
      milestoneIds.set(m.title.trim().toLowerCase(), m.id);
    }
  } catch {
    // Same: a plan must not fail because a lookup did.
  }

  // STREAKS ARE FLAMES, NOT PLAN ROWS (2026-11-20, his spec: "Streaks dürfen NICHT als Tasks im Tagesplan
  // auftauchen. Sie laufen stattdessen als Flammen im Today-Tab … Der Tagesplan soll nur echte, konkrete
  // Aufgaben enthalten (Arbeit, Termine, Meilenstein-Schritte)").
  //
  // Until today this function wrote a todo for every active streak, and the whole careful matching below
  // existed to keep those rows from doubling. None of it is needed once streaks have their own home, so the
  // sweep now does the opposite: it REMOVES a streak row that is still on the day (left over from the old
  // behaviour, or written by hand) and creates none. What remains in `created` is the plan's real tasks.
  //
  // Rows from days that are over are put to bed first, exactly as before — otherwise the old leftovers would
  // live on for ever (2026-10-12).
  await sweepStaleHabitTodos(target);

  try {
    await clearStreakTodos(target);
  } catch {
    // A streak that cannot be cleared must not fail the plan.
  }

  // WHAT IS ALREADY ON THE DAY, BY TITLE (2026-12-04). Loaded once, so a block can be matched against what is there
  // AND against what this same call already wrote — "Teppich" next to "Teppich kaufen" is the duplicate he had to
  // ask to remove (2026-12-03 18:03). See sameIntent above.
  const dayTitles: string[] = [];
  try {
    const db = createServiceClient();
    const { data } = await db
      .from("items")
      .select("title")
      .eq("type", "todo")
      .eq("planned_for", target)
      .neq("status", "archived");
    for (const r of (data ?? []) as { title: string }[]) dayTitles.push(r.title);
  } catch {
    // An unreadable day must not fail the plan.
  }

  // WEEK ROWS HE ALREADY DROPPED OR FINISHED — AND THE NEXT-DAY RESURRECTION (2026-12-04, his complaint: "when i say
  // sth is done, the next day it comes again"). His log has it twice: "Taxi 40100: Leute fragen + Ticket kaufen" was
  // archived on 02.12. and planned again on 04.12., and "Teppich kaufen" has been carried since 30.11.
  //
  // ONLY rows that carried a WEEK (planned_week set), because a daily task like "Einkaufen" legitimately repeats. And
  // it is a LEFT-OUT, not a failure: the plan is still written, she just has to ask before putting it back.
  const retiredWeekTitles: string[] = [];
  try {
    const db = createServiceClient();
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const { data } = await db
      .from("items")
      .select("title")
      .eq("type", "todo")
      .not("planned_week", "is", null)
      .gte("updated_at", since)
      .or("status.eq.archived,resolved_at.not.is.null");
    for (const r of (data ?? []) as { title: string }[]) retiredWeekTitles.push(r.title);
  } catch {
    // Same: best-effort.
  }

  for (const block of blocks) {
    const title = String(block.title ?? "").trim();
    if (!title) continue;
    try {
      const goalId = block.goal ? goalByTitle.get(block.goal.trim().toLowerCase()) : undefined;

      // A STREAK IS NOT A TASK (2026-11-20, his spec: "Der Tagesplan soll nur echte, konkrete Aufgaben
      // enthalten … keine Streak-Habits"). The model still writes such blocks out of habit, so they are dropped
      // HERE rather than trusted — and the reason travels back in the result, so it learns instead of repeating.
      // A TIMED BLOCK FOR A STREAK IS AN APPOINTMENT (2026-12-04). His words: "ich muss noch 2 mal ins gym die woche"
      // — and the plan held no gym at all, because this branch dropped EVERY block that named a streak. What his spec
      // forbade was streaks appearing as TASKS: an untimed "Muskeln aufbauen" row with nothing to tick. A block WITH
      // a time is a slot he reserved ("06:00 Gym"), so it is written as a normal task — and deliberately WITHOUT the
      // goal link, or `clearStreakTodos` would sweep it away on the next planning call.
      const streakBlock = !!goalId && streakGoalIds.has(goalId);
      if (streakBlock && !block.time) {
        droppedStreaks.push({
          title,
          reason:
            "a streak without a time is not a task — streaks are the flames on Today. A block WITH a time (\"Gym 06:00\") is a real appointment and IS written",
        });
        continue;
      }
      const linkGoalId = streakBlock ? undefined : goalId;

      // ONE ROW PER INTENTION, even when the words differ (2026-10-12). The streak's todo is named after
      // the goal; the block carries his shorter phrase. Same goal_id, two rows — the duplicate he saw as
      // "Morgensport and sth else". The goal is checked FIRST, and when a row already represents it, this
      // block names THAT row: all it may add is the time.
      if (linkGoalId) {
        const sameGoal = await findDayTaskByGoal(target, linkGoalId);
        // ONLY the streak's OWN row is the row this block is about — the one NAMED after the goal.
        //
        // The first version of this matched any row with that goal_id, and today's real day showed why
        // that is wrong: mornings hold three MEAL blocks that all advance "Gesund essen" (09:00, 12:00,
        // 18:30). Collapsing them onto one row would merge three meals into one — the opposite of the
        // fix. A block that shares a goal with others is a separate block; only the habit's own row
        // ("Gesund essen", no time, named after the goal) is the one a plan block may reuse.
        const goalName = goalNameById.get(linkGoalId) ?? "";
        if (sameGoal && goalName && titleKey(sameGoal.title) === titleKey(goalName)) {
          if (block.time && block.time !== sameGoal.planned_time) {
            const patched = await updateDayTask(sameGoal.id, { planned_time: block.time }).catch(() => null);
            if (!patched) failures.push({ title, error: "the time could not be set on the existing row" });
          }
          kept.push(sameGoal.title);
          continue;
        }
      }
      // Decide what this block IS before writing it, from the same two lookups addDayTask uses:
      // already on the day (kept), open somewhere earlier (moved), otherwise new (created). The
      // report then describes the actual effect rather than the intent.
      const alreadyOnDay = await findDayTaskByTitle(target, title);
      // THE SAME INTENTION UNDER ANOTHER NAME is still the same block on the same day (see sameIntent).
      const twinTitle = alreadyOnDay ? null : dayTitles.find((t) => sameIntent(t, title)) ?? null;
      if (twinTitle) {
        kept.push(twinTitle);
        continue;
      }
      const earlier = await findOpenTaskByTitleBefore(title, target);
      if (!alreadyOnDay && !earlier) {
        // EXACT TITLES ONLY (corrected the same day, caught by atomic-writes-test). The first version used the fuzzy
        // `sameIntent`, and it fired too often: a new day block that merely SHARES A WORD with an archived week row
        // ("Einkaufen" next to an old "Einkaufen & Apotheke") was refused for two weeks. What must not come back is the
        // same week todo, and for that the title has to be the same title.
        const retired = retiredWeekTitles.find((t) => titleKey(t) === titleKey(title));
        if (retired) {
          leftOut.push({
            title,
            reason: `"${retired}" was already dropped or finished — do not re-plan it silently; ask him whether he wants it again`,
          });
          continue;
        }
      }

      const written = await addOrMoveDayTask({
        title,
        planned_for: target,
        planned_time: block.time ?? undefined,
        priority: block.priority,
        required: block.required,
        goal_id: linkGoalId,
        milestone_id: block.milestone
          ? milestoneIds.get(block.milestone.trim().toLowerCase())
          : undefined,
      });

      if (alreadyOnDay) kept.push(title);
      else if (earlier && earlier.id === written.item.id) moved.push(title);
      else created.push(title);
      // Later blocks in the SAME call must see this one, or a plan can contain its own duplicate.
      dayTitles.push(written.item.title);
    } catch (err) {
      failures.push({ title, error: err instanceof Error ? err.message : String(err) });
    }
  }

  // THE READ-BACK. Not the list of what we just wrote — the day as the app will show it.
  let onDay: PlanWriteResult["onDay"] = [];
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("items")
      .select("title,planned_time,status")
      .eq("type", "todo")
      .eq("planned_for", target)
      .neq("status", "archived")
      .order("day_order", { ascending: true, nullsFirst: false });
    if (error) throw new Error(error.message);
    onDay = ((data ?? []) as { title: string; planned_time: string | null; status: string }[]).map(
      (r) => ({ title: r.title, time: r.planned_time, status: r.status })
    );
  } catch {
    onDay = [];
  }

  // WHAT THE WEEK STILL HOLDS AND THE DAY DOES NOT (his ask, see PlanWriteResult.leftOutWeeks).
  try {
    const db = createServiceClient();
    const { data } = await db
      .from("items")
      .select("title")
      .eq("type", "todo")
      .eq("planned_week", weekStart(target))
      .neq("status", "archived")
      .is("resolved_at", null);
    const onDayTitles = onDay.map((r) => r.title);
    leftOutWeeks = ((data ?? []) as { title: string }[])
      .filter((r) => !onDayTitles.some((t) => sameIntent(t, r.title)))
      .map((r) => r.title);
  } catch {
    leftOutWeeks = [];
  }

  return { day: target, created, moved, kept, failures, droppedStreaks, leftOut, leftOutWeeks, onDay };
}

/**
 * Streak rows from days that are OVER are archived — they are history, not open work.
 *
 * WHY (2026-10-12; he had to ask for this by hand): "Kannst du dann mal in den To-Dos schauen … welche
 * To-Dos du irgendwann mal tagesbezogen angelegt hast, weil die sind wahrscheinlich schon alle quasi
 * abgelaufen". The answer was ELEVEN still active, from 29.09. to 11.10.: seven "Regelmäßig Sport machen"
 * and three "Eine Seite lesen". They survived because of a RENAME — the rows carry the old streak name,
 * so nothing matched them any more — and because nothing ever swept a day that had already passed.
 *
 * It only touches rows that are clearly STREAK work and only days BEFORE the given one: a normal task he did
 * not do is carried over by addDayTask, which is a different promise and must not be broken by a sweep.
 *
 * TIGHTENED 2026-11-20: "has a goal_id" used to be the habit signal, because the old ensureHabitTodos wrote
 * every streak row goal-linked and untagged. Streaks no longer produce rows at all, so that test became a
 * trap — a real task he linked to a GOAL and left undone would be buried as if it were a habit. Now only rows
 * whose goal actually HAS a streak (kind habit/both) count, plus rows carrying the `habit` tag from the older
 * code. When the goals cannot be read nothing is archived: carrying a streak row one extra day is harmless,
 * burying his real work is not.
 */
export async function sweepStaleHabitTodos(day: string): Promise<{ archived: string[] }> {
  const archived: string[] = [];
  try {
    const db = createServiceClient();
    const streakGoalIds = new Set(
      (await getGoals("active")).filter((g) => kindHasStreak(g.kind)).map((g) => g.id)
    );
    const { data } = await db
      .from("items")
      .select("id,title,goal_id,tags")
      .eq("type", "todo")
      .eq("status", "active")
      .lt("planned_for", day)
      .limit(500);
    for (const row of (data ?? []) as { id: string; title: string; goal_id: string | null; tags: string[] | null }[]) {
      const isHabit =
        (!!row.goal_id && streakGoalIds.has(row.goal_id)) || (row.tags ?? []).includes("habit");
      if (!isHabit) continue;
      await updateDayTask(row.id, { status: "archived" }).catch(() => null);
      archived.push(row.title);
    }
    if (archived.length) {
      console.log(`  [day] ${archived.length} streak row(s) from earlier days archived: ${archived.join(", ")}`);
    }
  } catch {
    // a sweep that cannot read must not cost the day
  }
  return { archived };
}

/**
 * Take every STREAK off the day — streaks are flames on Today, never plan rows.
 *
 * HIS SPEC (2026-11-20): "Streaks dürfen NICHT als Tasks im Tagesplan auftauchen. Sie laufen stattdessen als
 * Flammen im Today-Tab … Der Tagesplan soll nur echte, konkrete Aufgaben enthalten (Arbeit, Termine,
 * Meilenstein-Schritte), keine Streak-Habits."
 *
 * This is the INVERSE of the function it replaces. Until today it guaranteed that every active streak HAD a
 * todo on the day (his request of 2026-09-22: "every time i plan my day with NOVA, i want a todo to be created
 * for each streak"); now it guarantees that none is on the day. The old failure mode — a dropped streak row
 * coming back a second later (2026-09-27: "solange das nicht gefixt ist, kommt es morgen wieder") — cannot
 * recur, because nothing is written here at all.
 *
 * What it DOES touch: a leftover row for an active streak that is still `active` on that day, which is what
 * his real days are full of after months of the old behaviour. It is ARCHIVED — the row, its id, its goal
 * link and its history survive, it just leaves the list (the treatment he asked for by hand on 2026-09-27).
 * A `done` row is history too and is left exactly as it is. What comes back is what it took off the day, so
 * a caller can say so instead of silently editing his plan.
 */
export async function clearStreakTodos(day: string): Promise<{ removed: number; titles: string[] }> {
  // THE INVERSE OF WHAT THIS USED TO DO (2026-11-20, his spec — see the note in writePlan). The old version
  // made sure every active streak HAD a todo on the day; this one makes sure none has.
  const removed: string[] = [];
  try {
    const db = createServiceClient();
    // Only ACTIVE rows matter: `done` is history (it advanced the streak) and `archived` is already off the
    // day, so re-archiving either would be noise, not work.
    const { data: planned } = await db
      .from("items")
      .select("id,title,goal_id")
      .eq("type", "todo")
      .eq("planned_for", day)
      .eq("status", "active");
    const rows = (planned ?? []) as { id: string; title: string; goal_id: string | null }[];
    if (rows.length === 0) return { removed: 0, titles: [] };
    const streakGoalIds = new Set(
      (await getGoals("active")).filter((g) => kindHasStreak(g.kind)).map((g) => g.id)
    );

    // Matched BY GOAL, not by title: the row may still carry an old wording ("Mehr lesen" → "Eine Seite
    // lesen", 23.09.), the goal link cannot lie. A row whose goal is no longer active is left alone —
    // retiring a streak is not a licence to edit his day.
    for (const row of rows) {
      if (!row.goal_id || !streakGoalIds.has(row.goal_id)) continue;
      const archived = await updateDayTask(row.id, { status: "archived" }).catch(() => null);
      if (archived) removed.push(row.title);
    }
    if (removed.length) {
      console.log(
        `  [day] ${removed.length} streak row(s) taken off the plan — streaks are the flames on Today: ${removed.join(", ")}`
      );
    }
  } catch {
    // one streak that cannot be cleared must not cost the rest of the day
  }
  return { removed: removed.length, titles: removed };
}

export interface UpdateDayTaskInput {
  title?: string;
  planned_for?: string | null;
  planned_time?: string | null;
  day_order?: number | null;
  required?: boolean;
  priority?: number;
  goal_id?: string | null;
  milestone_id?: string | null;
  status?: "active" | "done" | "archived";
  /** The week bucket (migration 0052). Null means "not a week todo any more". */
  planned_week?: string | null;
  /** The month / year buckets (migration 0062). Null means "not a month / year todo any more". */
  planned_month?: string | null;
  planned_year?: string | null;
}

export async function updateDayTask(
  id: string,
  patch: UpdateDayTaskInput
): Promise<Item> {
  // Whitelist patchable keys so callers can never rewrite arbitrary columns.
  const clean: UpdateDayTaskInput = {};
  if (patch.title !== undefined) clean.title = patch.title;
  if (patch.planned_for !== undefined) clean.planned_for = patch.planned_for;
  if (patch.planned_week !== undefined) clean.planned_week = patch.planned_week;
  if (patch.planned_month !== undefined) clean.planned_month = patch.planned_month;
  if (patch.planned_year !== undefined) clean.planned_year = patch.planned_year;
  if (patch.planned_time !== undefined) clean.planned_time = patch.planned_time;
  if (patch.day_order !== undefined) clean.day_order = patch.day_order;
  if (patch.required !== undefined) clean.required = patch.required;
  if (patch.priority !== undefined) clean.priority = patch.priority;
  if (patch.goal_id !== undefined) clean.goal_id = patch.goal_id;
  if (patch.milestone_id !== undefined) clean.milestone_id = patch.milestone_id;
  if (patch.status !== undefined) clean.status = patch.status;
  return updateItem(id, clean);
}

export async function reorderDay(day: string, orderedIds: string[]): Promise<void> {
  const db = createServiceClient();
  for (let i = 0; i < orderedIds.length; i++) {
    // Also pin planned_for so a reorder can never silently move an item off the
    // day.
    const { error } = await db
      .from("items")
      .update({ day_order: i, planned_for: day, updated_at: new Date().toISOString() })
      .eq("id", orderedIds[i]);
    if (error) throw new Error(error.message);
  }
}

export async function pullIntoDay(id: string, day?: string): Promise<Item> {
  const target = isDayString(day) ? day : localDay();
  const dayOrder = (await maxDayOrder(target)) + 1;
  return updateDayTask(id, { planned_for: target, day_order: dayOrder });
}

export async function pushOutOfDay(id: string): Promise<Item> {
  return updateDayTask(id, { planned_for: null, day_order: null });
}

/**
 * TAKE IT OFF TODAY WITHOUT DELETING IT — his words: "i wanna be able to remove todos from the today
 * tab. that does not delete the todo but it just does not appear in the today tab anymore".
 *
 * TWO KINDS OF ROW, and they need different treatment:
 *
 *  - an ordinary todo simply goes back to the BACKLOG (planned_for cleared). It is still a real thing
 *    he intends to do — just not today — so it stays pullable from the backlog and stays in the list;
 *  - a HABIT todo is ARCHIVED: it is not a thing to carry, and archiving is what takes it off the day
 *    while the row, its goal link and its history stay (getDay skips archived rows). Until 2026-11-20 the
 *    reason was harsher — the morning sweep would have recreated it a second later ("Ich hab 'Regelmäßig
 *    Sport machen' von heute gedroppt, und eine Sekunde später hat das System es neu angelegt"). The sweep
 *    now REMOVES streak rows instead of writing them, so this branch mainly saves him the wait: a streak he
 *    drops by hand is off the list immediately and stays off.
 */
export async function removeFromToday(id: string): Promise<Item> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("items")
    .select("id,tags,goal_id,status")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { tags?: string[] | null; goal_id?: string | null } | null;
  const isHabitTodo = !!row && Array.isArray(row.tags) && row.tags.includes("habit");
  if (isHabitTodo) {
    console.log(`  [day] habit todo ${id} dropped for today (kept, not deleted)`);
    return updateDayTask(id, { status: "archived" });
  }
  return pushOutOfDay(id);
}

export async function listLeftovers(beforeDay?: string): Promise<Item[]> {
  const before = isDayString(beforeDay) ? beforeDay : localDay();
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select(TODO_COLS)
      .eq("type", "todo")
      .eq("status", "active")
      .not("planned_for", "is", null)
      .lt("planned_for", before)
      .order("planned_for", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as Item[];
  } catch {
    return [];
  }
}

// Morning triage convenience: move a leftover onto the day.
export async function carryOver(id: string, day?: string): Promise<Item> {
  return pullIntoDay(id, day);
}

// Never deletes — archiving hides it while preserving history/XP.
export async function dropTask(id: string): Promise<void> {
  await updateDayTask(id, { status: "archived" });
}

function shiftDay(day: string, deltaDays: number): string {
  // Noon avoids DST edge cases when adding calendar days.
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export async function getTaskTrend(
  days = 14
): Promise<{ day: string; planned: number; done: number }[]> {
  const span = Math.max(1, Math.floor(days));
  const today = localDay();
  const start = shiftDay(today, -(span - 1));

  const db = createServiceClient();
  const plannedMap = new Map<string, { planned: number; done: number }>();
  try {
    const { data, error } = await db
      .from("items")
      .select("planned_for,status")
      .eq("type", "todo")
      .not("planned_for", "is", null)
      .gte("planned_for", start)
      .lte("planned_for", today);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as { planned_for: string | null; status: string }[]) {
      const key = row.planned_for as string;
      const bucket = plannedMap.get(key) ?? { planned: 0, done: 0 };
      bucket.planned += 1;
      if (row.status === "done") bucket.done += 1;
      plannedMap.set(key, bucket);
    }
  } catch {
    // fall through — zeros for every day
  }

  // Oldest first, every day present (including zero days and today).
  const out: { day: string; planned: number; done: number }[] = [];
  for (let i = 0; i < span; i++) {
    const day = shiftDay(start, i);
    const bucket = plannedMap.get(day) ?? { planned: 0, done: 0 };
    out.push({ day, planned: bucket.planned, done: bucket.done });
  }
  return out;
}

export async function getDayMetrics(day?: string): Promise<{
  planned: number;
  done: number;
  requiredOpen: number;
  optionalOpen: number;
  xpEarned: number;
}> {
  const date = isDayString(day) ? day : localDay();
  const db = createServiceClient();
  try {
    const { data, error } = await db
      .from("items")
      .select("status,required,xp_awarded")
      .eq("type", "todo")
      .eq("planned_for", date);
    if (error) throw new Error(error.message);

    const rows = (data ?? []) as {
      status: string;
      required: boolean;
      xp_awarded: number;
    }[];
    const planned = rows.length;
    const doneRows = rows.filter((r) => r.status === "done");
    const openRows = rows.filter((r) => r.status !== "done" && r.status !== "archived");
    const xpEarned = doneRows.reduce((sum, r) => sum + (r.xp_awarded ?? 0), 0);

    return {
      planned,
      done: doneRows.length,
      requiredOpen: openRows.filter((r) => r.required).length,
      optionalOpen: openRows.filter((r) => !r.required).length,
      xpEarned,
    };
  } catch {
    return { planned: 0, done: 0, requiredOpen: 0, optionalOpen: 0, xpEarned: 0 };
  }
}

// ---- "Moved forward today" across life dimensions -------------------------
//
// There is no formal life-dimension taxonomy, so each ACTIVE GOAL acts as a
// dimension (which is what the user's goals already are in practice). A goal
// "moved" today when work scheduled for `day` got done, or one of its
// milestones became done today.

export interface GoalMovement {
  goal_id: string;
  goal_title: string;
  tasks_done: number;
  tasks_open: number;
  milestones_done: number; // milestones that became done today
}

export interface DayMovement {
  day: string;
  goals: GoalMovement[]; // only goals with any activity, busiest first
  goalsMoved: number; // goals with at least one done task or milestone
  tasksDone: number;
  milestonesDone: number;
}

// Only work SCHEDULED for `day` counts: a task completed today but planned for
// another day is not "today's movement", which keeps the number honest.
export async function getMovementToday(day?: string): Promise<DayMovement> {
  const date = isDayString(day) ? day : localDay();
  const empty: DayMovement = {
    day: date,
    goals: [],
    goalsMoved: 0,
    tasksDone: 0,
    milestonesDone: 0,
  };

  const db = createServiceClient();
  try {
    const tasksByGoal = new Map<
      string,
      { tasks_done: number; tasks_open: number }
    >();
    const { data: taskData, error: taskErr } = await db
      .from("items")
      .select("goal_id,status")
      .eq("type", "todo")
      .eq("planned_for", date);
    if (taskErr) throw new Error(taskErr.message);

    for (const row of (taskData ?? []) as {
      goal_id: string | null;
      status: string;
    }[]) {
      // Tasks with no goal belong to no dimension — counting them would make
      // the dashboard lie. Archived tasks no longer count as activity.
      if (!row.goal_id || row.status === "archived") continue;
      const bucket =
        tasksByGoal.get(row.goal_id) ?? { tasks_done: 0, tasks_open: 0 };
      if (row.status === "done") bucket.tasks_done += 1;
      else bucket.tasks_open += 1;
      tasksByGoal.set(row.goal_id, bucket);
    }

    // Milestones that became done today, grouped by their goal.
    const milestonesByGoal = new Map<string, number>();
    const dayStart = `${date}T00:00:00.000Z`;
    const dayEnd = `${shiftDay(date, 1)}T00:00:00.000Z`;
    const { data: msData, error: msErr } = await db
      .from("goal_milestones")
      .select("goal_id,done_at")
      .not("done_at", "is", null)
      .gte("done_at", dayStart)
      .lt("done_at", dayEnd);
    if (msErr) throw new Error(msErr.message);

    for (const row of (msData ?? []) as {
      goal_id: string;
      done_at: string | null;
    }[]) {
      if (!row.goal_id) continue;
      milestonesByGoal.set(row.goal_id, (milestonesByGoal.get(row.goal_id) ?? 0) + 1);
    }

    // Resolve titles from the active goals; a goal that no longer exists is
    // skipped rather than shown with a placeholder.
    const activeGoals = await getGoals("active");
    const titles = new Map(activeGoals.map((g) => [g.id, g.title]));

    const goals: GoalMovement[] = [];
    const goalIds = new Set<string>([
      ...tasksByGoal.keys(),
      ...milestonesByGoal.keys(),
    ]);
    for (const goalId of goalIds) {
      const title = titles.get(goalId);
      if (title === undefined) continue;
      const t = tasksByGoal.get(goalId) ?? { tasks_done: 0, tasks_open: 0 };
      const milestones_done = milestonesByGoal.get(goalId) ?? 0;
      goals.push({
        goal_id: goalId,
        goal_title: title,
        tasks_done: t.tasks_done,
        tasks_open: t.tasks_open,
        milestones_done,
      });
    }

    // Busiest first, then title — a stable, glanceable order.
    goals.sort((a, b) => {
      const am = a.tasks_done + a.milestones_done;
      const bm = b.tasks_done + b.milestones_done;
      if (am !== bm) return bm - am;
      return a.goal_title.localeCompare(b.goal_title);
    });

    return {
      day: date,
      goals,
      goalsMoved: goals.filter((g) => g.tasks_done > 0 || g.milestones_done > 0).length,
      tasksDone: goals.reduce((s, g) => s + g.tasks_done, 0),
      milestonesDone: goals.reduce((s, g) => s + g.milestones_done, 0),
    };
  } catch {
    // Best-effort: a missing table can never blank the dashboard.
    return empty;
  }
}
