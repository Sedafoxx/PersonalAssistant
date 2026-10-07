import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface DailyReflection {
  id: string;
  day: string; // YYYY-MM-DD
  checklist: ChecklistItem[];
  went_well: string | null;
  could_improve: string | null;
  /**
   * Did the MORNING intention work out, and what did it change? Asked FIRST in the evening (his note
   * 2026-10-05: "Frage zuerst, dann speichern"), because the morning's sentence is only comparable while
   * it is still in the room.
   */
  impact_check: string | null;
  /** Where he ran on autopilot, and where he was deliberate — a moment, not a verdict. */
  autopilot: string | null;
  completed: boolean;
  created_at: string;
  updated_at: string;
}

export const REFLECTION_COLS =
  "id,day,checklist,went_well,could_improve,impact_check,autopilot,completed,created_at,updated_at";

// Default evening checklist — a light ritual before bed. The "journal" item is
// auto-synced with whether a journal entry exists for the day.
export const DEFAULT_CHECKLIST: ChecklistItem[] = [
  { id: "journal", label: "Journaled today", done: false },
  { id: "plan", label: "Planned tomorrow's top 3", done: false },
  { id: "screens", label: "Screens away 1h before bed", done: false },
  { id: "move", label: "Moved my body", done: false },
  { id: "water", label: "Drank enough water", done: false },
  { id: "gratitude", label: "Noticed one good thing", done: false },
];

// The day a reflection belongs to, as YYYY-MM-DD.
//
// logicalDay(), not the calendar date: a reflection written at 1am belongs to the
// day the user is still finishing. See dates.ts for the rule.
export function todayISO(): string {
  return logicalDay();
}

export async function getReflection(
  day: string
): Promise<DailyReflection | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("daily_reflections")
    .select(REFLECTION_COLS)
    .eq("day", day)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as DailyReflection) ?? null;
}

export interface UpsertReflectionInput {
  day: string;
  checklist?: ChecklistItem[];
  went_well?: string | null;
  could_improve?: string | null;
  impact_check?: string | null;
  autopilot?: string | null;
  completed?: boolean;
}

export async function upsertReflection(
  input: UpsertReflectionInput
): Promise<DailyReflection> {
  const db = createServiceClient();
  const row: Record<string, unknown> = {
    day: input.day,
    updated_at: new Date().toISOString(),
  };
  if (input.checklist !== undefined) row.checklist = input.checklist;
  if (input.went_well !== undefined) row.went_well = input.went_well || null;
  if (input.could_improve !== undefined)
    row.could_improve = input.could_improve || null;
  if (input.impact_check !== undefined) row.impact_check = input.impact_check || null;
  if (input.autopilot !== undefined) row.autopilot = input.autopilot || null;
  if (input.completed !== undefined) row.completed = input.completed;

  const { data, error } = await db
    .from("daily_reflections")
    .upsert(row, { onConflict: "day" })
    .select(REFLECTION_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const saved = data as DailyReflection;

  // Habit evidence for the reflection itself.
  //
  // This is the source that was structurally EXCLUDED before: the evening reflection lands in
  // this table, while a goal's progress only ever moved on a journal entry or a milestone. So a
  // habit whose proof is the reflection could never move — it sat at 0 while the habit was kept
  // every night. Recording it here closes that hole for good.
  //
  // Only habits that DECLARE 'reflection' as one of their sources get credited: a completed
  // reflection is proof of the reflection habit, not of someone's tennis habit.
  try {
    const { recordEvidence, removeEvidence } = await import("./habits");
    const { data: habitGoals } = await db
      .from("goals")
      .select("id,habit_sources,habit_checklist")
      // kind='both' keeps a streak too (his "Punkt 2"), so the reflection must credit it as well.
      .in("kind", ["habit", "both"])
      .eq("status", "active");
    const habits = (habitGoals ?? []) as {
      id: string;
      habit_sources: string[] | null;
      habit_checklist: string | null;
    }[];

    for (const goal of habits) {
      // (a) a habit proven by the reflection itself being completed
      if ((goal.habit_sources ?? []).includes("reflection")) {
        if (saved.completed) {
          await recordEvidence({
            goalId: goal.id,
            source: "reflection",
            sourceRef: saved.id,
            day: saved.day,
          });
        } else {
          await removeEvidence({ goalId: goal.id, source: "reflection", sourceRef: saved.id });
        }
      }

      // (b) a habit proven by ONE checklist item — the case that made a kept habit look
      // broken: a morning workout with no task of its own, but "Moved my body" ticked here.
      // Recorded and removed symmetrically, so un-ticking the box takes the day back.
      if (goal.habit_checklist) {
        const item = (saved.checklist ?? []).find((c) => c.id === goal.habit_checklist);
        if (item?.done) {
          await recordEvidence({
            goalId: goal.id,
            source: "checklist",
            sourceRef: saved.id,
            day: saved.day,
          });
        } else {
          await removeEvidence({ goalId: goal.id, source: "checklist", sourceRef: saved.id });
        }
      }
    }
  } catch {
    // best-effort: saving the reflection must never fail because of the ledger
  }

  return saved;
}

// Most recent completed reflections (for the "recent" list).
export async function getReflectionHistory(limit = 20): Promise<DailyReflection[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("daily_reflections")
    .select(REFLECTION_COLS)
    .eq("completed", true)
    .order("day", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as DailyReflection[];
}

// Consecutive completed days ending today or yesterday.
export async function getReflectionStreak(): Promise<number> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("daily_reflections")
    .select("day")
    .eq("completed", true);
  if (error) throw new Error(error.message);

  const days = new Set((data ?? []).map((r) => r.day as string));
  if (days.size === 0) return 0;

  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (!days.has(iso(today)) && !days.has(iso(yesterday))) return 0;

  let streak = 0;
  const cursor = new Date(today);
  if (!days.has(iso(today))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(iso(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// True if today's reflection has been completed (used by the evening nudge).
export async function hasReflectionToday(): Promise<boolean> {
  const r = await getReflection(todayISO());
  return !!r?.completed;
}
