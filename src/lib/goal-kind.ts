// WHAT A GOAL IS (2026-10-07).
//
// His own gap list ("Nova — Fähigkeiten & Lücken", 2026-09-22), which he marked as the priority:
// "Kein Ziel mit Meilensteinen UND Streak gleichzeitig … Zähler und Meilenstein in einem Ziel" — one
// goal that walks a path of milestones AND keeps a daily streak. Until now `goals.kind` was a single
// switch (`tree` XOR `habit`), so a goal was either a project with steps or a habit with a streak,
// never both.
//
// THIS FILE IS PURE — no imports — for the same reason register-identity.ts is: a rule about what a
// kind MEANS has nothing to do with a database, so it can be imported and pinned by a test that needs
// no environment at all. Everything that branches on a goal's kind asks these predicates, so "is this
// a streak?" has ONE answer in the codebase instead of a dozen `=== "habit"` comparisons.

export type GoalKind = "tree" | "habit" | "both";

export const GOAL_KINDS: GoalKind[] = ["tree", "habit", "both"];

/**
 * A goal that keeps a STREAK, derived from the evidence ledger (`goal_evidence`).
 *
 * `both` is the new one: a goal whose milestone tree moves `progress` while a streak is counted
 * beside it. The streak is never stored in `progress` — it is read from the ledger — so the two
 * numbers never fight over one column.
 */
export function kindHasStreak(kind: string | null | undefined): boolean {
  return kind === "habit" || kind === "both";
}

/** A goal whose `progress` is owned by an ordered milestone tree. (A plain streak owns its own.) */
export function kindHasTree(kind: string | null | undefined): boolean {
  return kind === "tree" || kind === "both";
}

/** One goal, both natures — his "Zähler und Meilenstein in einem Ziel". */
export function isBothKind(kind: string | null | undefined): boolean {
  return kind === "both";
}

/** Coerce a stored or model-supplied value to a known kind, so a typo can never pick the wrong reader. */
export function parseGoalKind(value: unknown, fallback: GoalKind = "tree"): GoalKind {
  return typeof value === "string" && (GOAL_KINDS as string[]).includes(value)
    ? (value as GoalKind)
    : fallback;
}
