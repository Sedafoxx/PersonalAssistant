// THE POLICY HALF OF "APPS UNTIL DONE" — his note of 2026-10-05:
//
//   "App für die nächste Coding Session: bekommt Adminrechte über das Handy. Der Agent kann Apps sperren
//    und freigeben, gekoppelt an erfüllte To-Dos — z.B. Instagram bleibt gesperrt, bis eine Aufgabe
//    abgehakt ist. Ziel: sofort merken, keine Verhandlungsmöglichkeit."
//
// WHAT THIS FILE IS, AND WHAT IT IS NOT. Deciding WHETHER he may open a distracting app is a question
// about his day, and his day lives here — so the decision belongs in this repo, where it can be tested
// (this file is pure: no database, no clock, no network). BLOCKING the app is a question about the phone,
// and it cannot happen here:
//
//   · Android: an app with an AccessibilityService or UsageStats + overlay can do it, or a free
//     automation app (MacroDroid) can read /api/widget/block with the existing WIDGET_TOKEN and show a
//     blocking screen when the answer is BLOCKED. No server can press that button for him.
//   · iOS: it cannot be done at all. Apple gives no third-party API to block another app, which is why
//     "no negotiation" is an Android-only promise and saying otherwise would be a lie he would discover
//     at 23:00 with the app already open.
//
// THE TWO RULES, both taken from his own words rather than invented:
//   · "required" (default) — blocked while a task he marked as REQUIRED for today is still open. The app
//     already draws exactly this distinction in its own header ("Required 3/5"), so the rule and the
//     screen agree instead of being two opinions.
//   · "progress" — blocked until he has ticked ANY task today ("bis eine Aufgabe abgehakt ist"). Stricter
//     in the way he described, and livable when the day has no required tasks yet.

import type { Item } from "./db";

export type BlockRule = "required" | "progress";

export interface DayCounts {
  total: number;
  done: number;
  open: number;
  requiredOpen: number;
}

export interface BlockState {
  /** The one word a phone automation has to read. */
  blocked: boolean;
  rule: BlockRule;
  /** Why, in one line, for the blocking screen he actually looks at. */
  reason: string;
  requiredOpen: number;
  open: number;
  done: number;
  /** The ONE task that would unblock him — the smallest honest ask to put on that screen. */
  nextTask: string | null;
}

/** An unknown or missing rule is the default, never an error: a phone automation must not be able to
 *  unlock itself by sending `?rule=` wrong. */
export function parseRule(value: string | null | undefined): BlockRule {
  return value === "progress" ? "progress" : "required";
}

/**
 * What the day says about the apps.
 *
 * `nextTask` is chosen the way the day itself is ordered: required tasks first, then priority, then the
 * time he planned it for, then the order he put it in. It is the task the blocking screen names, so it has
 * to be the one he would agree with — not the alphabetically smallest.
 */
export function blockState(day: { today: Item[]; counts: DayCounts }, rule: BlockRule): BlockState {
  const { counts } = day;
  const open = day.today.filter((i) => i.status !== "done");

  const blocked = rule === "progress" ? counts.done === 0 : counts.requiredOpen > 0;

  const candidates = rule === "progress" ? open : open.filter((i) => i.required);
  const ranked = candidates
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (rule === "progress" && a.item.required !== b.item.required) {
        return a.item.required ? -1 : 1;
      }
      const pa = a.item.priority ?? 3;
      const pb = b.item.priority ?? 3;
      if (pa !== pb) return pa - pb;
      const ta = a.item.planned_time ?? "99:99";
      const tb = b.item.planned_time ?? "99:99";
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.index - b.index;
    });
  const nextTask = ranked.length ? ranked[0].item.title : null;

  const reason = blocked
    ? rule === "progress"
      ? counts.done === 0 && counts.total > 0
        ? `nothing done yet today${nextTask ? ` — start with: ${nextTask}` : ""}`
        : "nothing planned for today yet"
      : `${counts.requiredOpen} required task${counts.requiredOpen === 1 ? "" : "s"} still open${nextTask ? ` — next: ${nextTask}` : ""}`
    : "today's conditions are met";

  return {
    blocked,
    rule,
    reason,
    requiredOpen: counts.requiredOpen,
    open: counts.open,
    done: counts.done,
    nextTask,
  };
}

/** The line a phone automation reads: one word, then the reason. Kept dumb on purpose. */
export function blockLine(state: BlockState): string {
  return state.blocked ? `BLOCKED ${state.reason}` : `FREE ${state.reason}`;
}
