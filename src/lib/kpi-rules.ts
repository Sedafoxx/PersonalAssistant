// ── THE LIFE BOARD: THE RULES, AND NOTHING ELSE ───────────────────────────────────────────────────
//
// Deliberately free of imports. The fetching version lives in lib/kpis.ts, which pulls in Supabase; this
// module holds the part that decides what he is told about his life, so it can be tested with plain
// arguments on a laptop with no credentials and no database.
//
// His words, 2026-10-02: "my personal kpi's can also be my social life, my health life and so on. in fact
// they need to be to manage me best as a human being." And on how to judge them: "judge the streak, focus
// on consistency always."
//
// So the lead number of every dimension is CONSISTENCY — the days it actually happened in the window —
// never an intensity, a depth or a score. That settles a real question: a run of 1-page days beats a
// single heroic 10-page day, which is exactly what the evidence ledger already stores (see `amount`).
//
// Two things this file refuses to do:
//   · invent a work KPI. He said "the kpi i need to figure out. it is my next milestone here" and asked
//     for the work stat to be disabled meanwhile — so work renders UNDEFINED, never as a number.
//   · show a dimension as 0% when nothing was ever recorded. "No data" is its own state: a zero reads as
//     failure when it is only silence.

export type DimensionId = "health" | "relationships" | "growth" | "projects" | "home" | "work";

/** `undefined` = he has not defined the KPI yet (work). `no-data` = defined, never recorded. */
export type DimensionState = "on-track" | "quiet" | "slipping" | "no-data" | "undefined";

export interface DimensionGoalRow {
  id: string;
  title: string;
  kind: string;
  days7: number;
  days28: number;
  share7: number;
  share28: number;
  trend: number;
  state: DimensionState;
  nextDate: string | null;
  /**
   * The AMOUNT, because for some goals the size of a day is the whole point: "Eine Seite lesen" reads
   * 13 days with a best day of 10. Consistency decides the state (his instruction), but a day of one page
   * and a day of ten are not the same event, and the ledger has stored the difference all along.
   */
  amount28: number;
  bestDay: number;
}

/**
 * The single thing the board says out loud.
 *
 * It names a GOAL, not a department, and that is a deliberate change forced by a test: with a
 * dimension-level check, "Morgens Sport machen" collapsing from 21 straight days to nothing was invisible
 * because "Gesund essen" was still going — the department read "on track" while a habit died. "Gesundheit
 * is slipping" is also just too vague to act on. "Morgens Sport machen: 0/7 after 21 days" is not.
 */
export interface WorstGoal {
  dimension: DimensionId;
  goalId: string;
  title: string;
  days7: number;
  days28: number;
  trend: number;
}

export interface DimensionKpi {
  id: DimensionId;
  label: string;
  /** Days it happened in the last 7 / 28. */
  days7: number | null;
  days28: number | null;
  share7: number | null;
  share28: number | null;
  /** This week's consistency minus his own 28-day rate — the trend, not the level. */
  trend: number | null;
  state: DimensionState;
  /** Already worded for the board: "6/7 days". */
  lead: string;
  note?: string;
  goals: DimensionGoalRow[];
}

export interface ExecutionRate {
  /** Planned by him. Generated habit rows are excluded so they cannot flatter or inflate this. */
  byYou: { planned: number; done: number; rate: number | null };
  /** The app's own streak todos, shown separately and never mixed in above. */
  generated: { planned: number; done: number };
}

export interface StateCoverage {
  readings7: number;
  readings28: number;
  /** Whether there are enough readings to be an instrument rather than a souvenir. */
  usable: boolean;
  /** Whether TODAY already has a reading — the one gap the reflection can still close tonight. */
  moodToday: boolean;
}

/**
 * A gap the reflection can legitimately ask about.
 *
 * His invitation, 2026-10-02: "when i do the evening reflections, Nova can ask me to supplement missing
 * data for tracking either way. i invite it." So the board publishes exactly what it is missing TODAY, and
 * the evening reflection asks about that instead of inventing a questionnaire: a goal he is actually
 * keeping up (it has history) that has no entry for today.
 */
export interface KpiGap {
  dimension: DimensionId;
  goalId: string;
  title: string;
  days7: number;
  days28: number;
}

export interface LifeKpis {
  window: { days: number; from: string; to: string };
  dimensions: DimensionKpi[];
  /** The goal that went quiet — the one thing the board must say out loud, or null in a steady week. */
  worst: WorstGoal | null;
  execution: ExecutionRate;
  state: StateCoverage;
  /** What is missing today, for the reflection to ask about. Never more than a few, never a form. */
  gaps: KpiGap[];
}

// ── WHICH GOAL BELONGS TO WHICH DEPARTMENT ────────────────────────────────────────────────────────
//
// TEMPORARY and deliberately explicit: goals have no `dimension` column yet, so this is a code map rather
// than fuzzy title matching. When 0043 lands (kpi.dimension + goal.dimension) this becomes a column and
// this comment goes. Money is absent on purpose: he has not decided about it.
export const GOAL_DIMENSION: Record<string, DimensionId> = {
  "Morgens Sport machen": "health",
  "Gesund essen": "health",
  "Regelmäßig Sport machen": "health",
  "In unsere Beziehung investieren": "relationships",
  "Zeit mit Freunden genießen": "relationships",
  "Eine Seite lesen": "growth",
  "In eigene Projekte investieren": "projects",
  "In mein Zuhause investieren": "home",
  "Richtung Führungsrolle entwickeln": "work",
};

export const DIMENSION_LABEL: Record<DimensionId, string> = {
  health: "Gesundheit",
  relationships: "Beziehung & Freunde",
  growth: "Wachstum & Lernen",
  projects: "Projekte & Kreativität",
  home: "Zuhause",
  work: "Arbeit & Wirkung",
};

/** Read order on the board. Work is last because it has no KPI yet. */
export const DIMENSION_ORDER: DimensionId[] = [
  "health",
  "relationships",
  "growth",
  "projects",
  "home",
  "work",
];

export const WORK_KPI_PENDING = "no KPI defined yet — your next milestone";

export interface EvidenceRow {
  goal_id: string;
  day: string;
  /** The daily amount ("one page", "three calls"). Absent = 1, matching migration 0036's default. */
  amount?: number | null;
}

export interface ItemRow {
  title: string;
  planned_for: string | null;
  status: string;
  type: string;
}

export interface MilestoneRow {
  goal_id: string;
  target_date: string | null;
  done: boolean;
}

export interface SummariseInput {
  goals: { id: string; title: string; kind: string }[];
  evidence: EvidenceRow[];
  items: ItemRow[];
  milestones: MilestoneRow[];
  /** Today as YYYY-MM-DD, injected so nothing here depends on a clock. */
  today: string;
}

export function dayOffset(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * Habit goals generate their own todos ("Regelmäßig Sport machen" exists as a task, twice, both 6 days
 * late). Those rows are tools the app made, not plans he made — counting them in "planned" makes a good
 * week read badly, which is the denominator question he left to me ("do your best guess"). The guess: an
 * item whose title IS a habit goal title is generated. He still sees the split, so nothing is hidden.
 */
export function isGeneratedHabitTodo(title: string, goals: { title: string; kind: string }[]): boolean {
  const t = (title ?? "").trim().toLowerCase();
  // kind='both' keeps a streak too, so its generated todo is still a generated todo. Inlined rather
  // than imported, because this module is deliberately import-free (see the header; lib/goal-kind.ts).
  return goals.some(
    (g) => (g.kind === "habit" || g.kind === "both") && g.title.trim().toLowerCase() === t
  );
}

function stateFor(days7: number, days28: number, defined: boolean): DimensionState {
  if (!defined) return "undefined";
  if (days28 === 0) return "no-data";
  // His own 28-day rate is the expectation. Consistency is judged against him, not against a theoretical
  // 100% — otherwise a holiday or a flu week would read as failure and the board would cry wolf.
  const expected7 = (days28 / 28) * 7;
  if (days7 === 0) return "quiet";
  if (days7 + 1 >= expected7) return "on-track";
  return "slipping";
}

/** Pure: no clock, no database, no randomness. The test calls this directly. */
export function summariseLifeKpis(input: SummariseInput): LifeKpis {
  const { goals, evidence, items, milestones, today } = input;
  const from = dayOffset(today, -27);
  const from7 = dayOffset(today, -6);

  const dayCount = (goalId: string, since: string) =>
    new Set(evidence.filter((e) => e.goal_id === goalId && e.day >= since && e.day <= today).map((e) => e.day))
      .size;

  const dimensions: DimensionKpi[] = DIMENSION_ORDER.map((id) => {
    const mine = goals.filter((g) => GOAL_DIMENSION[g.title] === id);
    const defined = id !== "work"; // work waits for his definition, by his own instruction
    const goalRows: DimensionGoalRow[] = mine.map((g) => {
      const d7 = dayCount(g.id, from7);
      const d28 = dayCount(g.id, from);
      const rows = evidence.filter((e) => e.goal_id === g.id && e.day >= from && e.day <= today);
      return {
        id: g.id,
        title: g.title,
        kind: g.kind,
        days7: d7,
        days28: d28,
        share7: d7 / 7,
        share28: d28 / 28,
        trend: d7 / 7 - d28 / 28,
        state: stateFor(d7, d28, defined),
        nextDate:
          milestones
            .filter((m) => m.goal_id === g.id && !m.done && m.target_date)
            .map((m) => (m.target_date as string).slice(0, 10))
            .sort()[0] ?? null,
        amount28: rows.reduce((sum, r) => sum + (r.amount ?? 1), 0),
        bestDay: rows.reduce((best, r) => Math.max(best, r.amount ?? 1), 0),
      };
    });

    // A dimension's consistency is its STRONGEST goal, not the average: the question is "did I keep the
    // thing up", and an average would let two neglected goals hide the one that is alive.
    const days7 = goalRows.length ? Math.max(...goalRows.map((g) => g.days7)) : null;
    const days28 = goalRows.length ? Math.max(...goalRows.map((g) => g.days28)) : null;
    const state = !goalRows.length
      ? defined
        ? "no-data"
        : "undefined"
      : stateFor(days7 ?? 0, days28 ?? 0, defined);
    const share7 = days7 == null ? null : days7 / 7;
    const share28 = days28 == null ? null : days28 / 28;

    return {
      id,
      label: DIMENSION_LABEL[id],
      days7,
      days28,
      share7,
      share28,
      trend: share7 != null && share28 != null ? share7 - share28 : null,
      state,
      lead: days7 == null ? "—" : `${days7}/7 days`,
      note: !defined ? WORK_KPI_PENDING : state === "no-data" ? "no evidence recorded yet" : undefined,
      goals: goalRows,
    };
  });

  // The call-out is per GOAL, across every department: the most negative trend among goals that had
  // something to lose. A goal with a full 28 days is flat by definition (1 minus 1), so a steady month can
  // never be dressed up as a decline — and a goal that never started is not a regression either (days28 0).
  const goalsWithTrend = dimensions.flatMap((d) =>
    d.goals
      .filter((g) => g.days28 > 0 && g.trend < 0)
      .map((g) => ({
        dimension: d.id,
        goalId: g.id,
        title: g.title,
        days7: g.days7,
        days28: g.days28,
        trend: g.trend,
      }))
  );
  const worst = goalsWithTrend.sort((a, b) => a.trend - b.trend)[0] ?? null;

  const inWindow = items.filter(
    (i) => i.type === "todo" && i.planned_for && i.planned_for >= from && i.planned_for <= today
  );
  const generated = inWindow.filter((i) => isGeneratedHabitTodo(i.title, goals));
  const byYou = inWindow.filter((i) => !isGeneratedHabitTodo(i.title, goals));
  const rateOf = (rows: ItemRow[]) =>
    rows.length ? rows.filter((i) => i.status === "done").length / rows.length : null;

  // What the reflection may ask about: a goal he is actually keeping up that has nothing recorded TODAY.
  // Goals with no history at all are deliberately excluded — asking "did you see friends today?" about a
  // goal that has never had an entry is not tracking, it is nagging a stranger about his hobbies.
  const gaps: KpiGap[] = dimensions
    .filter((d) => d.state !== "undefined")
    .flatMap((d) =>
      d.goals
        .filter((g) => g.days28 > 0 && !evidence.some((e) => e.goal_id === g.id && e.day === today))
        .map((g) => ({
          dimension: d.id,
          goalId: g.id,
          title: g.title,
          days7: g.days7,
          days28: g.days28,
        }))
    )
    .sort((a, b) => b.days28 - a.days28)
    .slice(0, 3);

    return {
      window: { days: 28, from, to: today },
      dimensions,
      worst,
      execution: {
        byYou: {
          planned: byYou.length,
          done: byYou.filter((i) => i.status === "done").length,
          rate: rateOf(byYou),
        },
        generated: {
          planned: generated.length,
          done: generated.filter((i) => i.status === "done").length,
        },
      },
      gaps,
      // Filled by getLifeKpis, which is the only part allowed to touch the database.
      state: { readings7: 0, readings28: 0, usable: false, moodToday: false },
    };
}
