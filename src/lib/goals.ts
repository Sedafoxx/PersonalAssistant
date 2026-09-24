import { createServiceClient } from "./supabase";

export type GoalStatus = "active" | "done" | "archived";

/**
 * `tree` — progress comes from milestones (a real ordered path).
 * `habit` — progress is DERIVED from the evidence ledger: how many distinct days it happened.
 *
 * Not a cosmetic difference: it decides which reader owns `progress`, and a habit whose number
 * is counted by the journal instead sits at 0 forever — which is exactly what the archived
 * evening-reflection goal did. See lib/habits.ts.
 */
export type GoalKind = "tree" | "habit";

export type EvidenceSource =
  | "task"
  | "journal"
  | "reflection"
  | "checklist"
  | "checkin"
  | "manual";

const GOAL_COLS =
  "id,title,description,cadence,target,progress,status,kind,habit_sources,habit_checklist,habit_target,created_at,updated_at";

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
// Milestone-backed goals are DERIVED: their progress/target come from the
// goal_milestones table (see syncGoalProgress in milestones.ts), so a journal
// mention must NOT also bump them. goals.ts and milestones.ts would form an
// import cycle if imported both ways at module scope (milestones.ts imports
// from goals.ts), so the shared check is pulled in lazily inside the function
// body via a dynamic import — it also keeps this path from loading the
// milestones module at all when the goal turns out to be milestone-backed.
export async function incrementGoalProgress(
  id: string,
  by = 1
): Promise<Goal> {
  const db = createServiceClient();
  const { data: cur, error: e1 } = await db
    .from("goals")
    .select("progress,target,status")
    .eq("id", id)
    .maybeSingle();
  if (e1) throw new Error(e1.message);
  if (!cur) throw new Error(`No goal found with id "${id}"`);

  // Function-scope import avoids a module-level cycle with milestones.ts.
  const { goalHasMilestones } = await import("./milestones");
  if (await goalHasMilestones(id)) {
    // Derived goal → the journal-driven bump is a no-op; return unchanged.
    return (await getGoalById(id)) as Goal;
  }

  // A habit's progress is derived from its evidence ledger, so a journal mention must not
  // also count it — otherwise one day could be counted twice (once as evidence, once here),
  // which is precisely the class of drift the ledger exists to prevent.
  const { data: kindRow } = await db.from("goals").select("kind").eq("id", id).maybeSingle();
  if ((kindRow as { kind?: string } | null)?.kind === "habit") {
    const { syncHabitProgress } = await import("./habits");
    await syncHabitProgress(id).catch(() => undefined);
    return (await getGoalById(id)) as Goal;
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
