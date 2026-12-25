import { createServiceClient } from "./supabase";

// --- the backlog ------------------------------------------------------------
//
// The ammunition the coach was missing. Three reads, each answering a different
// shape of neglect:
//
//   stalled     — a MILESTONE that is not done and has had nothing attached to
//                 it (no item created or completed) for two weeks. This is the
//                 one that matters most: a stalled milestone is a goal with no
//                 next step, which is precisely what the coach could not see.
//   unscheduled — active todos the user captured but never put on a day
//                 (planned_for is null). The backlog in the ordinary sense.
//   notes       — notes captured and never turned into a step. THIS GROUP WAS "ideas" until
//                 2026-10-03, when he merged the two types ("merge notes and ideas into just notes.
//                 i dont need to distinguish those 2"). It survives the merge because the question
//                 it answers never depended on the type: what the coach has to see is that a thing
//                 he wrote down has no next step. The data agrees — of his 40 captured rows, 39 were
//                 ideas and 1 a note, so re-pointing at notes lists the SAME rows it listed before,
//                 and the group is not the type distinction wearing a new label.
//
// Two rules shape the whole module.
//
// 1. Best-effort, always. Every read is wrapped so a missing table or a failed
//    query yields an EMPTY GROUP rather than an error. A broken milestones
//    table must not cost the user his backlog as well.
//
// 2. The block is silent when there is nothing to say. With all three groups
//    empty, formatBacklogForContext returns "" — no heading, no zero-count line
//    — so an empty backlog never reaches the model as a section it feels
//    obliged to fill.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The window after which a milestone with no activity counts as stalled. */
export const STALLED_DAYS = 14;

/** Milestones we will show. The oldest matter most, so this is a hard cap. */
const MAX_STALLED = 6;
/** Unscheduled todos we will show, highest priority / oldest first. */
const MAX_UNSCHEDULED = 10;
/** Notes have the weakest claim on a line, so only the oldest three. */
const MAX_NOTES = 3;

/** A milestone nothing has touched in STALLED_DAYS. */
export interface StalledMilestone {
  id: string;
  title: string;
  /** The goal the milestone belongs to — the reason the stall matters. */
  goal: string;
  /** Whole days since the last related activity (or since the milestone began). */
  daysSince: number;
  /** The title of the most recent related item, if any ever existed. */
  lastTaskTitle: string | null;
}

/** An active todo the user never put on a day. */
export interface UnscheduledTodo {
  id: string;
  title: string;
  ageDays: number;
  priority: number;
  goal: string | null;
  due_date: string | null;
}

/** A note captured and never turned into a step. */
export interface BacklogNote {
  id: string;
  title: string;
  ageDays: number;
}

export interface Backlog {
  stalled: StalledMilestone[];
  unscheduled: UnscheduledTodo[];
  notes: BacklogNote[];
  /** True when all three groups are empty — the block must then render as "". */
  empty: boolean;
}

// --- arithmetic -------------------------------------------------------------

/**
 * Whole elapsed days since an ISO timestamp, floored and NEVER negative — a
 * timestamp in the future reads 0 rather than "-2 days". 0 for a missing or
 * unparseable value too: an unknown age is not worth losing a line over.
 */
function ageDaysFrom(iso: string | null | undefined, now: number): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((now - t) / MS_PER_DAY));
}

// --- reads ------------------------------------------------------------------

interface MilestoneRow {
  id: string;
  goal_id: string;
  title: string;
  done: boolean;
  created_at: string;
}

/** Every not-done milestone, with its goal's title. [] on any failure. */
async function readOpenMilestones(): Promise<
  { milestone: MilestoneRow; goal: string }[]
> {
  try {
    const db = createServiceClient();
    const [{ data: msData, error: msErr }, { data: goalData, error: goalErr }] =
      await Promise.all([
        db
          .from("goal_milestones")
          .select("id,goal_id,title,done,created_at")
          .eq("done", false),
        db.from("goals").select("id,title"),
      ]);
    if (msErr) throw new Error(msErr.message);
    if (goalErr) throw new Error(goalErr.message);

    const goalTitle = new Map<string, string>();
    for (const g of (goalData ?? []) as { id: string; title: string }[]) {
      goalTitle.set(g.id, g.title);
    }
    return ((msData ?? []) as MilestoneRow[]).map((milestone) => ({
      milestone,
      goal: goalTitle.get(milestone.goal_id) ?? "(unknown goal)",
    }));
  } catch {
    return [];
  }
}

/**
 * The most recent activity on each milestone: the newest item referencing it,
 * whether the reference came from the item being CREATED or COMPLETED.
 *
 * There is no completed_at column, so "completed" is read as an item whose
 * status is done — whose updated_at is when it was finished. A live item's
 * meaningful timestamp is when it was created. The later of the two is the last
 * time anyone touched the milestone.
 */
async function readMilestoneActivity(): Promise<
  Map<string, { lastAt: string; lastTaskTitle: string }>
> {
  const out = new Map<string, { lastAt: string; lastTaskTitle: string }>();
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("items")
      .select("milestone_id,title,status,created_at,updated_at")
      .not("milestone_id", "is", null);
    if (error) throw new Error(error.message);

    for (const row of (data ?? []) as {
      milestone_id: string | null;
      title: string;
      status: string;
      created_at: string;
      updated_at: string;
    }[]) {
      const id = row.milestone_id;
      if (!id) continue;
      // A done item was COMPLETED at updated_at; a live one was CREATED at
      // created_at. Take whichever is the more recent touch.
      const at = row.status === "done" ? row.updated_at : row.created_at;
      const stamp = Date.parse(at);
      if (Number.isNaN(stamp)) continue;
      const prev = out.get(id);
      if (!prev || stamp > Date.parse(prev.lastAt)) {
        out.set(id, { lastAt: at, lastTaskTitle: row.title });
      }
    }
  } catch {
    return out;
  }
  return out;
}

// "UNSCHEDULED" NARROWED TO WHAT IT SAYS (2026-12-23, measured on the 30 dayless todos of that day):
//   - a WEEK todo (planned_week set, planned_for null) was listed here as "never put on a day" — it IS
//     scheduled, just not to a day; the same row was then shown twice (week lane + backlog lane);
//   - a todo with a due_date or a reminder time was listed as unscheduled too, though it is dated and
//     appears in `due` when its day comes. Eight of the thirty were exactly that.
// Both are somebody else's lane. Here: active, no day, no week, no date.
async function readUnscheduled(): Promise<UnscheduledTodo[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("items")
      .select("id,title,priority,goal_id,due_date,created_at")
      .eq("type", "todo")
      .eq("status", "active")
      .is("planned_for", null)
      .is("planned_week", null)
      .is("due_date", null)
      // A MONTH OR YEAR BUCKET IS A HORIZON, NOT "SOMEDAY" (2026-12-25). The four wide lanes were added that
      // day and this query only knew day and week, so a todo he (or Nova, from his 2027 goals) filed under
      // planned_month "2027-01" or planned_year "2027" dropped straight into "## Ohne Tag (Irgendwann)" and
      // counted against LOOSE_CEILING — the someday list growing with work that already has a date. The Today
      // tab's own backlog lane (getDay) had it right from the start; this one did not.
      .is("planned_month", null)
      .is("planned_year", null)
      .order("priority", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(MAX_UNSCHEDULED);
    if (error) throw new Error(error.message);

    const rows = (data ?? []) as {
      id: string;
      title: string;
      priority: number | null;
      goal_id: string | null;
      due_date: string | null;
      created_at: string;
    }[];

    const goalTitle = await readGoalTitles(rows.map((r) => r.goal_id));
    const now = Date.now();
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      ageDays: ageDaysFrom(r.created_at, now),
      priority: r.priority ?? 3,
      goal: r.goal_id ? (goalTitle.get(r.goal_id) ?? null) : null,
      due_date: r.due_date,
    }));
  } catch {
    return [];
  }
}

// Was readIdeas() over type='idea'. Re-pointed at 'note' on 2026-10-03 with the type merge — the same
// query, the same rows (see the header), and it is still ONE query so the two can never drift apart.
async function readNotes(): Promise<BacklogNote[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("items")
      .select("id,title,created_at")
      .eq("type", "note")
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(MAX_NOTES);
    if (error) throw new Error(error.message);

    const now = Date.now();
    return ((data ?? []) as { id: string; title: string; created_at: string }[]).map(
      (r) => ({ id: r.id, title: r.title, ageDays: ageDaysFrom(r.created_at, now) })
    );
  } catch {
    return [];
  }
}

/** Goal titles for the given ids, best-effort — [] on any failure. */
async function readGoalTitles(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  try {
    const db = createServiceClient();
    const { data, error } = await db.from("goals").select("id,title").in("id", wanted);
    if (error) throw new Error(error.message);
    for (const g of (data ?? []) as { id: string; title: string }[]) {
      out.set(g.id, g.title);
    }
  } catch {
    return out;
  }
  return out;
}

// --- assembly ---------------------------------------------------------------

/**
 * The backlog. Never throws: a failed read yields an empty group, and a failure
 * of all three yields `empty: true`.
 */
export async function getBacklog(): Promise<Backlog> {
  const now = Date.now();

  const openMilestones = await readOpenMilestones();
  const activity = await readMilestoneActivity();
  const cutoff = now - STALLED_DAYS * MS_PER_DAY;

  const stalled: StalledMilestone[] = [];
  for (const { milestone, goal } of openMilestones) {
    const last = activity.get(milestone.id);
    // No item ever referenced it → the milestone's own creation is the last
    // moment anything happened on it.
    const lastAt = last?.lastAt ?? milestone.created_at;
    const stamp = Date.parse(lastAt);
    if (Number.isNaN(stamp)) continue;
    if (stamp >= cutoff) continue; // something moved it recently → not stalled

    stalled.push({
      id: milestone.id,
      title: milestone.title,
      goal,
      daysSince: ageDaysFrom(lastAt, now),
      lastTaskTitle: last?.lastTaskTitle ?? null,
    });
  }
  stalled.sort((a, b) => b.daysSince - a.daysSince);

  const [unscheduled, notes] = await Promise.all([readUnscheduled(), readNotes()]);

  const cappedStalled = stalled.slice(0, MAX_STALLED);
  return {
    stalled: cappedStalled,
    unscheduled,
    notes,
    empty: cappedStalled.length === 0 && unscheduled.length === 0 && notes.length === 0,
  };
}

// --- formatting -------------------------------------------------------------

/** About fifteen lines is the budget; past that it is a report, not ammunition. */
const MAX_LINES = 15;

// One backlog line must never become two lines of screen.
function oneLine(value: string): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function ageLabel(days: number): string {
  if (days <= 0) return "today";
  return `${days} day${days === 1 ? "" : "s"}`;
}

/**
 * Render the backlog as a SHORT plain block, phrased so the model can see the
 * SHAPE of the neglect:
 *
 *   - stalled 23 days: Gehalts- und Rollengespraech (goal: Move toward a leadership role)
 *
 * "" when all three groups are empty — a heading with nothing under it invites
 * the model to fill it. Pure: same backlog in, same text out.
 *
 * `includeUnscheduled: false` drops the unscheduled group for callers that ALREADY show those todos in a
 * better block — buildAssistantContext does ("## Ohne Tag": count, age, overflow). Default stays true so
 * the `list_backlog` tool and the day planner keep the whole backlog in one call.
 */
export function formatBacklogForContext(
  backlog: Backlog,
  opts: { includeUnscheduled?: boolean } = {}
): string {
  const lines: string[] = [];

  if (backlog.stalled.length) {
    lines.push("Stalled (a goal with no next step in two weeks):");
    for (const m of backlog.stalled) {
      const lastTask = m.lastTaskTitle
        ? `, last touch: ${oneLine(m.lastTaskTitle)}`
        : ", nothing ever attached";
      lines.push(
        `- stalled ${ageLabel(m.daysSince)}: ${oneLine(m.title)} (goal: ${oneLine(m.goal)}${lastTask})`
      );
    }
  }

  if (backlog.unscheduled.length && opts.includeUnscheduled !== false) {
    lines.push("Unscheduled (active, never put on a day):");
    for (const t of backlog.unscheduled) {
      const goal = t.goal ? ` (goal: ${oneLine(t.goal)})` : "";
      const due = t.due_date ? ` [due ${t.due_date}]` : "";
      lines.push(
        `- waiting ${ageLabel(t.ageDays)}, P${t.priority}: ${oneLine(t.title)}${goal}${due}`
      );
    }
  }

  if (backlog.notes.length) {
    lines.push("Notes captured but never turned into a step:");
    for (const n of backlog.notes) {
      lines.push(`- ${ageLabel(n.ageDays)} old: ${oneLine(n.title)}`);
    }
  }

  return lines.slice(0, MAX_LINES).join("\n");
}
