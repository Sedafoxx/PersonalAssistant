import { createServiceClient } from "./supabase";
import { kindHasStreak, kindHasTree, type GoalKind, type HabitPeriod } from "./goal-kind";

export type GoalStatus = "active" | "done" | "archived";

/**
 * `tree` — progress comes from milestones (a real ordered path).
 * `habit` — progress is DERIVED from the evidence ledger: how many distinct days it happened.
 * `both` — a milestone tree that ALSO keeps a streak (his "Zähler und Meilenstein in einem Ziel").
 *
 * The distinction decides which reader OWNS `progress`: a milestone tree (tree/both) or the ledger
 * (habit). A habit whose number is counted by the journal instead sits at 0 forever — which is exactly
 * what the archived evening-reflection goal did. See lib/habits.ts and lib/goal-kind.ts.
 */
export type { GoalKind } from "./goal-kind";

export type EvidenceSource =
  | "task"
  | "journal"
  | "reflection"
  | "checklist"
  | "checkin"
  | "manual";

const GOAL_COLS =
  "id,title,description,cadence,target,progress,status,kind,habit_sources,habit_checklist,habit_target,habit_period,habit_rest_days,created_at,updated_at";

export interface Goal {
  id: string;
  title: string;
  description: string | null;
  cadence: string | null;
  target: number | null;
  progress: number;
  status: GoalStatus;
  kind: GoalKind;
  /** Which kinds of evidence prove this habit. Ignored when kind = 'tree'. */
  habit_sources: EvidenceSource[];
  /**
   * The reflection checklist item that proves this habit, if one does ("move", "water", …).
   * This is why a morning workout without a task still counts: he ticked the box that night.
   */
  habit_checklist: string | null;
  /**
   * The daily AMOUNT that makes a day count for this habit — 1 for "a page", 3 for "three calls".
   * null means any amount counts, which is the old binary rule and why migration 0036 defaults
   * every existing event to 1. The streak still counts DAYS; this only decides whether a day was one.
   */
  habit_target: number | null;
  /**
   * How the streak is counted: per DAY (default) or per WEEK — his "mindestens einmal die Woche"
   * (2026-10-07). The target is interpreted per period: a weekly goal with target 1 counts a week in
   * which at least one unit happened, and its streak counts WEEKS.
   */
  habit_period: HabitPeriod;
  /**
   * The weekdays this habit RESTS on (0 = Sunday … 6 = Saturday), or null for "every day counts".
   * His report, 2026-12-06: "Handy in Jacke … eigentlich ist es eine Tagesstreak, die einfach am Samstag und
   * Sonntag pausiert." A rest day is skipped by the streak and never counted as a miss (lib/habits.ts).
   */
  habit_rest_days: number[] | null;
  created_at: string;
  updated_at: string;
}

export interface CreateGoalInput {
  title: string;
  description?: string;
  cadence?: string;
  target?: number;
  kind?: GoalKind;
  habit_sources?: EvidenceSource[];
  habit_checklist?: string | null;
  habit_target?: number | null;
  habit_period?: HabitPeriod;
  habit_rest_days?: number[] | null;
}

export interface UpdateGoalInput {
  title?: string;
  description?: string;
  cadence?: string;
  target?: number;
  progress?: number;
  status?: GoalStatus;
  kind?: GoalKind;
  habit_sources?: EvidenceSource[];
  habit_checklist?: string | null;
  habit_target?: number | null;
  habit_period?: HabitPeriod;
  habit_rest_days?: number[] | null;
}

export async function getGoals(status?: GoalStatus): Promise<Goal[]> {
  const db = createServiceClient();
  let q = db.from("goals").select(GOAL_COLS);
  if (status) q = q.eq("status", status);
  else q = q.neq("status", "archived");
  q = q.order("created_at", { ascending: false });
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as Goal[];
}

export async function createGoal(input: CreateGoalInput): Promise<Goal> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("goals")
    .insert(input)
    .select(GOAL_COLS)
    .single();
  if (error) throw new Error(error.message);
  return data as Goal;
}

export async function updateGoal(
  id: string,
  input: UpdateGoalInput
): Promise<Goal> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("goals")
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(GOAL_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`No goal found with id "${id}"`);
  return data as Goal;
}

export async function deleteGoal(id: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db.from("goals").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// Bump progress by `by` (default 1), auto-complete when target reached.
//
// The journal is only ONE possible owner of `progress`, and the weakest: a milestone tree and a habit
// each DERIVE their number elsewhere, so a journal mention must not also move it (that is how one day
// gets counted twice). Which reader owns `progress`:
//   habit          → the evidence ledger (lib/habits.ts). A plain streak owns `progress` itself.
//   tree / both    → the milestone table (syncGoalProgress in milestones.ts). `both` keeps its TREE
//                    number here, while its STREAK is read separately from the ledger (his "Punkt 2").
//   tree, no milestones yet → falls through to the plain counter below.
//
// goals.ts and milestones.ts would form an import cycle if both imported each other at module scope
// (milestones.ts imports from goals.ts), so the milestone check is pulled in lazily inside the body.
export async function incrementGoalProgress(id: string, by = 1): Promise<Goal> {
  const db = createServiceClient();
  const { data: cur, error: e1 } = await db
    .from("goals")
    .select("progress,target,status,kind")
    .eq("id", id)
    .maybeSingle();
  if (e1) throw new Error(e1.message);
  if (!cur) throw new Error(`No goal found with id "${id}"`);

  const kind = (cur as { kind?: string }).kind ?? "tree";

  // A streak that is NOT a tree owns its number itself: derive it from the ledger, never bump it here.
  if (kindHasStreak(kind) && !kindHasTree(kind)) {
    const { syncHabitProgress } = await import("./habits");
    await syncHabitProgress(id).catch(() => undefined);
    return (await getGoalById(id)) as Goal;
  }

  // A milestone tree owns the number — that now includes kind='both'.
  if (kindHasTree(kind)) {
    const { goalHasMilestones } = await import("./milestones");
    if (kind === "both" || (await goalHasMilestones(id))) {
      return (await getGoalById(id)) as Goal;
    }
  }

  const progress = (cur.progress ?? 0) + by;
  const status: GoalStatus =
    cur.target != null && progress >= cur.target ? "done" : (cur.status as GoalStatus);

  return updateGoal(id, { progress, status });
}

// Read one goal by id (used to return the unchanged row for milestone-backed
// goals without a second status computation).
async function getGoalById(id: string): Promise<Goal> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("goals")
    .select(GOAL_COLS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`No goal found with id "${id}"`);
  return data as Goal;
}
