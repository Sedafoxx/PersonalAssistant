import { createServiceClient } from "./supabase";
import { createItem, updateItem, type Item } from "./db";
import { getGoals } from "./goals";
import { kindHasStreak } from "./goal-kind";
import { dueDay, logicalDay } from "./dates";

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
  due: Item[];
  backlog: Item[];
  counts: { total: number; done: number; open: number; requiredOpen: number };
}

const TODO_COLS =
  "id,type,title,content,priority,status,tags,due_date,notification_time,xp_awarded,planned_for,planned_time,day_order,required,goal_id,milestone_id,resolved_at,created_at,updated_at";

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
 * RESOLVED, and deliberately neither done nor archived: the day ended without it, which is not an
 * achievement, and it is not a decision to drop the habit either. So `status` stays 'active' — it must
 * never be confused with archived, which ensureHabitTodos reads as the instruction "he said no today"
 * — `due_date` is cleared so it can never resurface as a deadline, and `resolved_at` records that the
 * day is closed. The row and its goal link survive, so the history is still there to read.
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

  // Opening the day is the natural moment to put yesterday's finished work away, and to close the
  // books on yesterday's habit todos that never happened.
  await resolveFinishedTodos();
  await expireStaleHabitTodos(date);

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

  const backlog = all
    .filter((i) => i.status === "active" && i.planned_for == null)
    .sort((a, b) => {
      if ((a.priority ?? 3) !== (b.priority ?? 3)) return (a.priority ?? 3) - (b.priority ?? 3);
      return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
    })
    .slice(0, 50);

  const total = today.length;
  const done = today.filter((i) => i.status === "done").length;
  const open = total - done;
  const requiredOpen = today.filter((i) => i.status !== "done" && i.required).length;

  return { date, today, due, backlog, counts: { total, done, open, requiredOpen } };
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

  // Goal titles → ids, once, so every block that names a goal is linked to it.
  const goalByTitle = new Map<string, string>();
  const goalNameById = new Map<string, string>();
  try {
    for (const g of await getGoals("active")) {
      goalByTitle.set(g.title.trim().toLowerCase(), g.id);
      goalNameById.set(g.id, g.title.trim());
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

  // STREAKS FIRST, THEN THE BLOCKS (2026-10-09). The habit todos used to be written AFTER the plan
  // blocks, so a block titled like a habit goal ("Gesund essen") was created BEFORE the habit todo
  // existed — and ensureHabitTodos then made a SECOND row with that same title, because the block it
  // could have recognised carried no goal_id. He saw the result on 2026-10-09 ("leg die sachen an" →
  // a day with duplicates), and the eval case `plan-written-no-duplicates` had been red because of it.
  // Writing the streaks first means every block is matched against them by title and UPDATED, never
  // doubled.
  // ... AND THE ONES FROM DAYS THAT ARE OVER ARE PUT TO BED, before today's are written. Without this,
  // an unticked streak row lives on for ever and he has to ask for the cleanup by hand (which is exactly
  // what happened on 2026-10-12).
  await sweepStaleHabitTodos(target);

  try {
    const streaks = await ensureHabitTodos(target);
    for (const t of streaks.titles) created.push(t);
  } catch {
    // A streak that cannot be written must not fail the plan.
  }

  for (const block of blocks) {
    const title = String(block.title ?? "").trim();
    if (!title) continue;
    try {
      const goalId = block.goal ? goalByTitle.get(block.goal.trim().toLowerCase()) : undefined;

      // ONE ROW PER INTENTION, even when the words differ (2026-10-12). The streak's todo is named after
      // the goal; the block carries his shorter phrase. Same goal_id, two rows — the duplicate he saw as
      // "Morgensport and sth else". The goal is checked FIRST, and when a row already represents it, this
      // block names THAT row: all it may add is the time.
      if (goalId) {
        const sameGoal = await findDayTaskByGoal(target, goalId);
        // ONLY the streak's OWN row is the row this block is about — the one NAMED after the goal.
        //
        // The first version of this matched any row with that goal_id, and today's real day showed why
        // that is wrong: mornings hold three MEAL blocks that all advance "Gesund essen" (09:00, 12:00,
        // 18:30). Collapsing them onto one row would merge three meals into one — the opposite of the
        // fix. A block that shares a goal with others is a separate block; only the habit's own row
        // ("Gesund essen", no time, named after the goal) is the one a plan block may reuse.
        const goalName = goalNameById.get(goalId) ?? "";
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
      const earlier = alreadyOnDay ? null : await findOpenTaskByTitleBefore(title, target);

      const written = await addOrMoveDayTask({
        title,
        planned_for: target,
        planned_time: block.time ?? undefined,
        priority: block.priority,
        required: block.required,
        goal_id: block.goal ? goalByTitle.get(block.goal.trim().toLowerCase()) : undefined,
        milestone_id: block.milestone
          ? milestoneIds.get(block.milestone.trim().toLowerCase())
          : undefined,
      });

      if (alreadyOnDay) kept.push(title);
      else if (earlier && earlier.id === written.item.id) moved.push(title);
      else created.push(title);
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

  return { day: target, created, moved, kept, failures, onDay };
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
 * It only touches rows that are clearly habit work (`goal_id`, or the `habit` tag) and only days BEFORE
 * the given one: a normal task he did not do is carried over by addDayTask, which is a different promise
 * and must not be broken by a sweep.
 */
export async function sweepStaleHabitTodos(day: string): Promise<{ archived: string[] }> {
  const archived: string[] = [];
  try {
    const db = createServiceClient();
    const { data } = await db
      .from("items")
      .select("id,title,goal_id,tags")
      .eq("type", "todo")
      .eq("status", "active")
      .lt("planned_for", day)
      .limit(500);
    for (const row of (data ?? []) as { id: string; title: string; goal_id: string | null; tags: string[] | null }[]) {
      const isHabit = !!row.goal_id || (row.tags ?? []).includes("habit");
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
 * Give every active STREAK a todo for a given day.
 *
 * Requested 2026-09-22: "every time i plan my day with NOVA, i want a todo to be created for each
 * streak". It lives here, as one function, because planning happens on MORE THAN ONE PATH — the day
 * plan that gets applied, and tasks the model writes one at a time in the conversation — and a habit
 * that is on the list only when the model happened to remember it is a habit that gets forgotten.
 * (That is not theory: the rows of the morning plan of 2026-09-22 carry no `dayplan` tag, so that
 * plan did not come through applyPlan at all.)
 *
 * A streak is covered BY GOAL, NOT BY TITLE — and that distinction is the whole fix of 2026-09-24.
 * The user reported the same duplication three days running ("Du hast aber morgen Sport doppelt
 * angelegt", "Jetzt hast du mehr lesen und eine Seite secure lesen"), and on 24.09 the list held
 * exactly it: `Gesund essen` (the streak entry) beside `Frühstück` and `Kochen: Tofu-Wraps`, and
 * `Eine Seite lesen` beside `Eine Seite in „Secure" lesen`. Every one of those pairs is ONE
 * commitment worded two ways, and title matching cannot see that — but the plan's blocks all carry
 * the same goal_id, because a block that names its goal is linked to it. So the question asked here
 * is "does anything on this day already represent this streak?", and only a NO adds a todo.
 *
 * The goal's own title is the todo title, so the same streak always reads the same on the list, and
 * the todo carries the `goal_id`, which is what makes COMPLETING it record evidence (see updateItem
 * in db.ts) and therefore advance the streak. Day order sits after the plan's blocks on purpose.
 */
export async function ensureHabitTodos(day: string): Promise<{ created: number; titles: string[] }> {
  const created: string[] = [];
  try {
    const db = createServiceClient();
    // EVERY todo of that day, ARCHIVED ONES INCLUDED — because "archived" does not mean "ignore", it
    // means HE DROPPED IT, and that is the strongest instruction this function can get.
    //
    // Until 2026-09-27 this read excluded archived rows, so a dropped streak todo was invisible to the
    // coverage check and came straight back. He reported it while it was happening: "Ich hab
    // 'Regelmäßig Sport machen' von heute gedroppt, und eine Sekunde später hat das System es neu
    // angelegt — solange das nicht gefixt ist, kommt es morgen wieder." A sweep that undoes a removal
    // makes the Today list something he cannot edit: every drop is only provisional.
    const { data: planned } = await db
      .from("items")
      .select("id,title,goal_id,status")
      .eq("type", "todo")
      .eq("planned_for", day);
    const rows = (planned ?? []) as {
      id: string;
      title: string;
      goal_id: string | null;
      status: string;
    }[];
    // Done and open rows cover their goal (a done one advanced the streak); archived rows cover
    // nothing and BLOCK re-creation instead.
    const coveredGoals = new Set(
      rows
        .filter((r) => r.status !== "archived")
        .map((r) => r.goal_id)
        .filter((id): id is string => !!id)
    );
    const droppedGoals = new Set(
      rows
        .filter((r) => r.status === "archived")
        .map((r) => r.goal_id)
        .filter((id): id is string => !!id)
    );
    const byGoal = new Map<string, { id: string; title: string }>();
    for (const r of rows) {
      if (r.status !== "archived" && r.goal_id && !byGoal.has(r.goal_id)) {
        byGoal.set(r.goal_id, { id: r.id, title: r.title });
      }
    }
    const openTitles = new Set(
      rows.filter((r) => r.status !== "archived").map((r) => titleKey(r.title))
    );
    const droppedTitles = new Set(
      rows.filter((r) => r.status === "archived").map((r) => titleKey(r.title))
    );

    // A 'both' goal keeps a daily streak too, so it needs its todo for the day just like a habit.
    const habits = (await getGoals("active")).filter((g) => kindHasStreak(g.kind));
    for (const [index, habit] of habits.entries()) {
      // A streak's todo follows the STREAK'S CURRENT NAME, renamed in place.
      //
      // WHY (23.09. and again on 26.09.): when the goal was renamed — "Mehr lesen" → "Eine Seite
      // lesen", "Regelmäßig Tennis spielen" → "Regelmäßig Sport machen" — the todo already sitting on
      // the day kept the old wording, and he saw both names at once: "Jetzt hast du mehr lesen und
      // eine Seite secure lesen" ... "Ich sehe in meinem Today-Tab immer noch 'Mehr lesen'". Renaming
      // keeps the row, its id, its history and its goal link — creating a second one would be the
      // duplicate this function exists to prevent.
      const row = byGoal.get(habit.id);
      if (row && titleKey(row.title) !== titleKey(habit.title)) {
        const renamed = await updateDayTask(row.id, { title: habit.title }).catch(() => null);
        if (renamed) row.title = habit.title;
      }
      if (coveredGoals.has(habit.id)) continue;

      // HE DROPPED IT TODAY → it stays dropped until tomorrow. Scoped to the DAY on purpose: the
      // streak is allowed to propose itself again in the morning, it is just not allowed to argue
      // with him during the day.
      //
      // Deliberately NOT applied in addDayTask: an explicit "add it again" is a REQUEST, and refusing
      // that would be the opposite mistake. This is the automatic sweep, and only the automatic sweep
      // has to be quiet once it has been told no.
      if (droppedGoals.has(habit.id)) {
        console.log(`  [day] "${habit.title}" stays dropped today (he archived its todo)`);
        continue;
      }

      // Second guard, for a todo the plan wrote without linking it: same title, nothing else.
      if (openTitles.has(titleKey(habit.title))) continue;
      if (droppedTitles.has(titleKey(habit.title))) {
        console.log(
          `  [day] a task named "${habit.title}" was dropped today — not adding a streak todo for it`
        );
        continue;
      }
      await createItem({
        type: "todo",
        title: habit.title,
        content: `Streak — ${habit.title}`,
        priority: 3,
        due_date: day,
        tags: ["dayplan", "habit"],
        planned_for: day,
        day_order: 100 + index,
        required: true,
        goal_id: habit.id,
      });
      created.push(habit.title);
    }
  } catch {
    // one streak that cannot be written must not cost the rest of the day
  }
  return { created: created.length, titles: created };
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
}

export async function updateDayTask(
  id: string,
  patch: UpdateDayTaskInput
): Promise<Item> {
  // Whitelist patchable keys so callers can never rewrite arbitrary columns.
  const clean: UpdateDayTaskInput = {};
  if (patch.title !== undefined) clean.title = patch.title;
  if (patch.planned_for !== undefined) clean.planned_for = patch.planned_for;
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
 * TWO KINDS OF ROW, and they need different treatment for the same reason:
 *
 *  - an ordinary todo simply goes back to the BACKLOG (planned_for cleared). It is still a real thing
 *    he intends to do — just not today — so it stays pullable from the backlog and stays in the list;
 *  - a HABIT todo cannot be unplanned, because ensureHabitTodos would recreate it the instant the day
 *    is planned again. That is not hypothetical: on 2026-09-27 a dropped streak todo came back seconds
 *    later ("Ich hab 'Regelmäßig Sport machen' von heute gedroppt, und eine Sekunde später hat das
 *    System es neu angelegt"). So it is ARCHIVED, which is the sweep's own word for "he said no today",
 *    and its planned_for is deliberately LEFT ON so the sweep can still see that no happened. getDay
 *    skips archived rows, so it leaves the day view while the row, its goal link and its history stay.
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
