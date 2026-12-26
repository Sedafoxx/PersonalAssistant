// TRAINING — the ledger of what he actually lifted and what the scale said (2026-12-26, migration 0066).
//
// His ask: "ich will einen trainingstab mit zielen usw und tracking und auch diesem bild zur motivation."
// docs/TRAINING.md holds the reasoning and the plan; this file is the arithmetic and the reads behind the tab.
//
// THE SPLIT (docs/TRAINING.md §5) is the reason this is a table and not memory facts: memory_facts keeps the
// LATEST value of a key ("chest_press = 50 kg × 9"), which is what Nova talks about — but a training tab lives
// from the HISTORY (50×9 in December, 52,5×8 in January). Neither replaces the other.
//
// e1RM IS A FORMULA, NOT A MEASUREMENT: Brzycki w×36/(37−reps), Epley w×(1+reps/30). They agree to ~1 % in the
// 6–10 rep range, which is exactly why the tab prints a RANGE instead of one impressive number.

import { createServiceClient } from "./supabase";
import { logicalDay, weekMonday } from "./dates";
import { getSetting, SETTING_KEYS } from "./settings";
import { getGoals, type Goal } from "./goals";
import { getHabitSummaries } from "./habits";
import { kindHasStreak } from "./goal-kind";

export type TrainingKind = "lift" | "weight";

export interface TrainingRow {
  id: number;
  day: string;
  kind: TrainingKind;
  exercise: string | null;
  weightKg: number;
  reps: number | null;
  sets: number | null;
  note: string | null;
}

const COLS = "id,day,kind,exercise,weight_kg,reps,sets,note";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** German number for a weight, without a trailing ",0" — "50", "52,5", "11,25". */
export function kgLabel(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  if (Number.isInteger(rounded)) return String(rounded);
  const one = Math.round(rounded * 10) / 10;
  if (Math.abs(one - rounded) < 1e-9) return one.toFixed(1).replace(".", ",");
  return rounded.toFixed(2).replace(".", ",");
}

function toRow(raw: Record<string, unknown>): TrainingRow {
  return {
    id: Number(raw.id),
    day: String(raw.day).slice(0, 10),
    kind: raw.kind === "weight" ? "weight" : "lift",
    exercise: typeof raw.exercise === "string" && raw.exercise ? raw.exercise : null,
    weightKg: Number(raw.weight_kg),
    reps: raw.reps == null ? null : Number(raw.reps),
    sets: raw.sets == null ? null : Number(raw.sets),
    note: typeof raw.note === "string" && raw.note ? raw.note : null,
  };
}

// ── the machines ────────────────────────────────────────────────────────────────────────────────────────────
// NOT the four from the chat alone: his own habit notes (goal_evidence, 18.–23.12.) name more — Latzug 40 kg,
// Low Pull 12,5 kg, Trizeps 15 kg, Hammer Curl 4 kg/Arm, Beinbeuger 8,75 kg. Every machine he has ever written
// down is loggable, because a set nobody can enter is a set that vanishes from the curve.
//
// ONE LOAD PER KEY: "Latzug" (40 kg) and "Low Pull" (12,5 kg) are two keys and not one "Kabelturm" bucket — the
// loads are 3× apart and one bucket would draw a curve that jumps and means nothing.
//
// chest_press and shoulder_press are the SAME keys the Sport topic holds as memory facts, so the tab and Nova's
// mouth talk about the same lift instead of two twins.

export interface ExerciseDef {
  key: string;
  label: string;
}

// THE KEYS ARE THE MEMORY KEYS (migration 0068): `cable_tower_triceps_pull` and `hammer_curl` are how his Sport
// topic already spells them — a twin key in here would be the "brustpresse neben chest_press" mistake again.
export const EXERCISES: ExerciseDef[] = [
  { key: "chest_press", label: "Brustpresse" },
  { key: "shoulder_press", label: "Schulterpresse" },
  { key: "lat_pulldown", label: "Latzug" },
  { key: "high_pull", label: "High Pull (Kabel)" },
  { key: "low_pull", label: "Low Pull / Rudern" },
  { key: "reverse_fly", label: "Reverse Fly" },
  { key: "cable_tower_triceps_pull", label: "Trizeps am Kabelturm" },
  { key: "hammer_curl", label: "Hammer Curl" },
  { key: "leg_curl", label: "Beinbeuger" },
  { key: "leg_extension", label: "Beinstrecker" },
  { key: "leg_press", label: "Beinpresse" },
];

export function exerciseLabel(key: string): string {
  return EXERCISES.find((e) => e.key === key)?.label ?? key;
}

/** A key the table will accept — lower-case slug, never a sentence. */
export function isExerciseKey(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9_]{2,40}$/.test(value);
}

// ── e1RM ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface E1rm {
  brzycki: number;
  epley: number;
  low: number;
  high: number;
  mid: number;
}

export function brzycki(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  // One rep IS the max, and at 37 reps the denominator would be zero — both ends are the weight itself.
  if (reps === 1 || reps >= 37) return round1(weightKg);
  return round1((weightKg * 36) / (37 - reps));
}

export function epley(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  if (reps === 1) return round1(weightKg);
  return round1(weightKg * (1 + reps / 30));
}

export function e1rm(weightKg: number, reps: number | null | undefined): E1rm | null {
  if (!weightKg || !reps) return null;
  const b = brzycki(weightKg, reps);
  const e = epley(weightKg, reps);
  return {
    brzycki: b,
    epley: e,
    low: Math.min(b, e),
    high: Math.max(b, e),
    mid: round1((b + e) / 2),
  };
}

// ── double progression ─────────────────────────────────────────────────────────────────────────────────────
// The rule from docs/TRAINING.md §4, with its own worked example: from 3×9 @ 50 kg the next step is 52,5 × 7–8.
//
// TWO GUARDS THE DOC'S RULE DOES NOT NEED UNTIL YOU MEET HIS REAL NUMBERS:
//   · the step is 2,5 kg on a stack, but 1 kg below 5 kg — a 4 kg Hammer Curl is a dumbbell per arm, and nobody
//     has a 6,5 kg dumbbell (22.12. notes: "Hammer Curl 3×12 @ 4 kg/Arm").
//   · the target is snapped to a 1,25 kg grid, because "8,75 + 2,5 = 11,3" is not a weight that exists.
const STEP_GRID = 1.25;

export function nextStep(last: { weightKg: number; reps: number | null; sets: number | null }): string {
  const sets = last.sets && last.sets > 0 ? last.sets : 3;
  const reps = last.reps ?? 0;
  if (!reps) return `${kgLabel(last.weightKg)} kg × ${sets} Sätze`;
  if (reps >= 9) {
    const step = last.weightKg >= 5 ? 2.5 : 1;
    const target = Math.round((last.weightKg + step) / STEP_GRID) * STEP_GRID;
    return `${kgLabel(target)} kg × 7–8 × ${sets}`;
  }
  return `${kgLabel(last.weightKg)} kg × ${reps + 1} × ${sets}`;
}

// ── the scale ───────────────────────────────────────────────────────────────────────────────────────────────
// ONE reading is noise (±1 kg of water at 63 kg) — the honest number is the week's average (§5).

export interface WeekWeight {
  week: string;
  avg: number;
  count: number;
}

export function weeklyAverages(
  rows: { day: string; weightKg: number }[],
  limit = 12
): WeekWeight[] {
  const buckets = new Map<string, number[]>();
  for (const r of rows) {
    const week = weekMonday(r.day);
    const list = buckets.get(week);
    if (list) list.push(r.weightKg);
    else buckets.set(week, [r.weightKg]);
  }
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, limit)
    .map(([week, list]) => ({
      week,
      avg: round1(list.reduce((s, n) => s + n, 0) / list.length),
      count: list.length,
    }));
}

// ── the table ───────────────────────────────────────────────────────────────────────────────────────────────

export interface LogLiftInput {
  day?: string;
  exercise: string;
  weightKg: number;
  reps?: number | null;
  sets?: number | null;
  note?: string | null;
}

export async function logLift(input: LogLiftInput): Promise<TrainingRow> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("training_log")
    .insert({
      day: input.day && DAY_RE.test(input.day) ? input.day : logicalDay(),
      kind: "lift",
      exercise: input.exercise,
      weight_kg: input.weightKg,
      reps: input.reps ?? null,
      sets: input.sets ?? null,
      note: input.note ? input.note.slice(0, 300) : null,
    })
    .select(COLS)
    .single();
  if (error) throw new Error(error.message);
  return toRow(data as Record<string, unknown>);
}

export async function logWeight(input: {
  day?: string;
  weightKg: number;
  note?: string | null;
}): Promise<TrainingRow> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("training_log")
    .insert({
      day: input.day && DAY_RE.test(input.day) ? input.day : logicalDay(),
      kind: "weight",
      exercise: null,
      weight_kg: input.weightKg,
      reps: null,
      sets: null,
      note: input.note ? input.note.slice(0, 300) : null,
    })
    .select(COLS)
    .single();
  if (error) throw new Error(error.message);
  return toRow(data as Record<string, unknown>);
}

export async function deleteTrainingRow(id: number): Promise<boolean> {
  const db = createServiceClient();
  const { error, count } = await db
    .from("training_log")
    .delete({ count: "exact" })
    .eq("id", id);
  if (error) throw new Error(error.message);
  return (count ?? 0) > 0;
}

/** The whole ledger, newest first. Small enough to read in one query — a year of lifting is ~600 rows. */
export async function getTrainingLog(limit = 300): Promise<TrainingRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("training_log")
    .select(COLS)
    .order("day", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toRow);
}

// ── the view the tab draws ──────────────────────────────────────────────────────────────────────────────────

export interface LiftView {
  id: number;
  day: string;
  weightKg: number;
  reps: number | null;
  sets: number | null;
  note: string | null;
  e1rmLow: number | null;
  e1rmHigh: number | null;
}

export interface ExerciseView {
  key: string;
  label: string;
  last: LiftView | null;
  best: LiftView | null;
  history: LiftView[];
  next: string | null;
  count: number;
}

export interface WeightView {
  id: number;
  day: string;
  weightKg: number;
  note: string | null;
}

export interface TrainingGoalView {
  title: string;
  period: string;
  periodDone: number;
  target: number | null;
  streak: number;
  lastDay: string | null;
  recentNotes: { day: string; note: string }[];
}

export interface ProjectionRow {
  when: string;
  weight: string;
  work: string;
  e1rm: string;
}

/** docs/TRAINING.md §3, verbatim — the number he should see when he doubts the plan. */
export const PROJECTION: ProjectionRow[] = [
  { when: "jetzt", weight: "63 kg", work: "50 × 9 × 3", e1rm: "~65 kg" },
  { when: "+3 Monate", weight: "64–65 kg", work: "57,5–62,5 × 8 × 3", e1rm: "75–80 kg" },
  { when: "+6 Monate", weight: "65–66 kg", work: "65–70 × 8 × 3", e1rm: "83–90 kg" },
  { when: "+9 Monate", weight: "66–68 kg", work: "70–77,5 × 6–8 × 3", e1rm: "88–95 kg" },
  { when: "+12 Monate", weight: "67–69 kg", work: "75–85 × 6–8 × 3", e1rm: "90–100 kg" },
];

/**
 * HIS SPLIT, NOT A TEXTBOOK ONE (2026-12-26). docs/TRAINING.md §4 sketched a full-body day; his Sport topic says
 * `split = Push/Pull/Legs` and his own notes name the machines of each day. The tab shows what he does — a plan
 * that contradicts his log is a plan he ignores.
 */
export const PLAN: string[] = [
  "Push — Brustpresse, Schulterpresse, Reverse Fly, Trizeps am Kabelturm",
  "Pull — Latzug (oder assistierte Klimmzüge), High/Low Pull, Hammer Curl",
  "Legs — Beinbeuger, Beinstrecker, Beinpresse (vorsichtig, siehe unten)",
];

/**
 * THE ONE WARNING THAT MAY NOT FALL OFF THE PLAN. Two memory facts say he had trouble at the leg press: a chest
 * pressure when tensing (PINNED as a warning sign, "bei Wiederkehr abklären lassen") and dizziness that made him
 * stop. His own rule is "bricht Übungen ab, wenn sie nicht mehr gesund wirken" — so the tab repeats the sentence
 * instead of pushing a leg press progression at him.
 */
export const PLAN_SAFETY =
  "Bei Schwindel oder Druck in der Brust (Beinpresse) abbrechen und abklären lassen — das steht als Warnsignal in Novas Gedächtnis. 3×/Woche, 3 Sätze je Übung, 6–10 Wdh, 2–3 Min Pause bei Brust/Schulter, 60–90 s bei Trizeps und Reverse Fly.";

/**
 * What the plan block prints beside the days. The NUMBER came on 26.12. with his age (25): without it the kcal
 * estimate was a 200-kcal span, and a span is not something you can eat against. Mifflin-St Jeor, men:
 * 10×63 + 6.25×179 − 5×25 + 5 = 1.629 kcal; ×1.55–1.6 (3× gym + tennis) = 2.500–2.800 → +250–400 = the target.
 */
export const PLAN_EATING =
  "Essen (Bulk bestätigt): Grundumsatz ~1.630 kcal (179 cm, 63 kg, 25 J.), Gesamtbedarf mit 3× Gym + Tennis ~2.500–2.800 kcal → Ziel ~2.800–3.100 kcal/Tag, 100–125 g Protein, +0,25–0,4 kg pro Woche auf der Waage (Ziel 67–69 kg). Steigt der Wochenschnitt nicht, 200 kcal drauf.";

/** The sentence that must travel WITH the picture — a render is not a measurement (§2). */
export const MOTIVATION_NOTE =
  "Die +4 kg Muskelmasse sind aus einem KI-Render (style_I.png) übersetzt: die Trainingszeit-Erwartung für 9–18 Monate 3×/Woche, keine Messung. Echte Zahlen kommen aus Waage (Wochenschnitt), Umfängen und Fotos im gleichen Licht.";

export interface TrainingOverview {
  today: string;
  imagePath: string | null;
  imageUrl: string | null;
  goal: TrainingGoalView | null;
  exercises: ExerciseView[];
  /** The picker's list — sent with the overview so the panel never imports a server module. */
  catalog: ExerciseDef[];
  weights: WeightView[];
  weightWeeks: WeekWeight[];
  latestWeight: number | null;
  weekAvgWeight: WeekWeight | null;
  projection: ProjectionRow[];
  plan: string[];
  /** The leg-press warning + the pause rule — travels with the plan, never separate from it. */
  planSafety: string;
  planEating: string;
  motivationNote: string;
}

function liftView(row: TrainingRow): LiftView {
  const est = e1rm(row.weightKg, row.reps);
  return {
    id: row.id,
    day: row.day,
    weightKg: row.weightKg,
    reps: row.reps,
    sets: row.sets,
    note: row.note,
    e1rmLow: est ? est.low : null,
    e1rmHigh: est ? est.high : null,
  };
}

/** Which goal is "the training habit": the one with a streak whose title says muscle/gym/training. */
async function trainingGoal(): Promise<{ goal: Goal; habits: Awaited<ReturnType<typeof getHabitSummaries>> } | null> {
  try {
    const goals = await getGoals();
    const goal = goals.find(
      (g) => kindHasStreak(g.kind) && /muskel|training|gym|kraft|sport|fitness/i.test(g.title)
    );
    if (!goal) return null;
    const habits = await getHabitSummaries([goal.id]);
    if (!habits.get(goal.id)) return null;
    return { goal, habits };
  } catch {
    return null;
  }
}

export async function getTrainingOverview(): Promise<TrainingOverview> {
  const today = logicalDay();
  const log = await getTrainingLog(300).catch(() => [] as TrainingRow[]);
  const [imagePath, training] = await Promise.all([
    getSetting(SETTING_KEYS.motivationImage),
    trainingGoal(),
  ]);

  // Lifts, per machine, in the order of EXERCISES; a machine the log knows but the list does not is appended.
  const byExercise = new Map<string, TrainingRow[]>();
  for (const row of log) {
    if (row.kind !== "lift" || !row.exercise) continue;
    const list = byExercise.get(row.exercise);
    if (list) list.push(row);
    else byExercise.set(row.exercise, [row]);
  }
  const keys = [
    ...EXERCISES.map((e) => e.key).filter((k) => byExercise.has(k)),
    ...[...byExercise.keys()].filter((k) => !EXERCISES.some((e) => e.key === k)),
  ];
  const exercises: ExerciseView[] = keys.map((key) => {
    const history = (byExercise.get(key) ?? []).map(liftView);
    const best =
      history
        .slice()
        .sort((a, b) => (b.e1rmHigh ?? b.weightKg) - (a.e1rmHigh ?? a.weightKg))[0] ?? null;
    const last = history[0] ?? null;
    return {
      key,
      label: exerciseLabel(key),
      last,
      best,
      history: history.slice(0, 8),
      next: last ? nextStep(last) : null,
      count: history.length,
    };
  });

  const weights: WeightView[] = log
    .filter((r) => r.kind === "weight")
    .map((r) => ({ id: r.id, day: r.day, weightKg: r.weightKg, note: r.note }));
  const weightWeeks = weeklyAverages(weights);

  const summary = training?.habits.get(training.goal.id);
  const goal: TrainingGoalView | null = summary
    ? {
        title: training!.goal.title,
        period: summary.period,
        periodDone: summary.periodDone ?? 0,
        target: summary.target ?? training!.goal.habit_target ?? null,
        streak: summary.streak,
        lastDay: summary.lastDay,
        recentNotes: summary.recentNotes ?? [],
      }
    : null;

  return {
    today,
    imagePath: imagePath && imagePath.trim() ? imagePath : null,
    imageUrl: imagePath && imagePath.trim() ? `/api/media/${imagePath}` : null,
    goal,
    exercises,
    catalog: EXERCISES,
    weights: weights.slice(0, 12),
    weightWeeks,
    latestWeight: weights[0]?.weightKg ?? null,
    weekAvgWeight: weightWeeks[0] ?? null,
    projection: PROJECTION,
    plan: PLAN,
    planSafety: PLAN_SAFETY,
    planEating: PLAN_EATING,
    motivationNote: MOTIVATION_NOTE,
  };
}
