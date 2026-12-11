// THE WEEKLY REVIEW — the one pillar that had material but no loop.
//
// WHAT HE ASKED FOR (2026-10-12, in his own framing): "a personal assistant for everyday live that
// organises me, my thoughts but also helps me develop as a human being and become a better person and also
// serves as a therapist sometimes."
//
// The first two he already has: the day and the notes. The third needed exactly ONE thing — something that
// looks at what he has been writing and doing OVER TIME and speaks to him about it. Everything it needs is
// already stored, written by him: the morning intentions (impact / focus / gratitude / not-today, from his
// podcast note of 2026-10-05), the evening reflections (impact check / went well / could improve /
// autopilot), the habit streaks, and what he finished or let go of.
//
// FOUR RULES THAT ARE NOT STYLE CHOICES:
//   1. IT IS NOT A REPORT. He has said "stop summarising me". A summary lists everything; a review chooses
//      what mattered. This file assembles the material and then asks for two or three OBSERVATIONS and at
//      most one question.
//   2. IT QUOTES HIM. His sentences are the evidence, and his own words are the only ones that can carry a
//      claim about him without it being my invention.
//   3. IT NEVER BECOMES A TASK LIST. No plan, no to-dos, no "next steps" — that is the day's job, and a
//      review that ends in work is just another Monday.
//   4. IT IS NOT A CLINICIAN. It may be a good reflective companion; it must not diagnose. If something in
//      the week reads as serious, it says a human should hear it — that boundary is stated to the model and
//      asserted by its test.
//
// No new tables: the sources are existing getters, and the review itself is a message he can respond to.

import { logicalDay } from "./dates";
import { getGoals } from "./goals";
import { getHabitSummaries, habitLine, keptInPeriod, shiftDay } from "./habits";
import { getIntentionHistory, type DailyIntention } from "./intention";
import { LIGHT_REASONING, llmClient, LLM_MODEL, outputLimit } from "./llm";
import { getReflectionHistory, type DailyReflection } from "./reflection";
import { createServiceClient } from "./supabase";

export interface WeekHabit {
  title: string;
  line: string;
  kept: boolean;
}

export interface WeekSources {
  from: string;
  to: string;
  days: number;
  intentions: DailyIntention[];
  reflections: DailyReflection[];
  habits: WeekHabit[];
  done: string[];
  dropped: string[];
}

/** Pull the window's material. Read-only, and every step best-effort: a thin week must not throw. */
export async function gatherWeek(days = 7, end = logicalDay()): Promise<WeekSources> {
  const from = shiftDay(end, -(Math.max(2, days) - 1));

  const inWindow = (day: string | null | undefined): boolean => !!day && day >= from && day <= end;

  let intentions: DailyIntention[] = [];
  let reflections: DailyReflection[] = [];
  let habits: WeekHabit[] = [];
  const done: string[] = [];
  const dropped: string[] = [];

  try {
    intentions = (await getIntentionHistory(40)).filter((i) => inWindow(i.day));
  } catch {
    // no intentions readable
  }
  try {
    // Only COMPLETED evenings: a half-written reflection is not something to hold up to him.
    reflections = (await getReflectionHistory(40)).filter((r) => r.completed && inWindow(r.day));
  } catch {
    // no reflections readable
  }
  try {
    const goals = await getGoals("active");
    // getHabitSummaries answers with a MAP keyed by goal id — one query for all of them, which is why it
    // is shaped that way (found by the compiler, not by a runtime surprise).
    const summaries = await getHabitSummaries(goals.map((g) => g.id));
    habits = goals
      .map((g) => {
        const s = summaries.get(g.id);
        if (!s || !s.lastDay) return null; // no evidence yet is not a habit to hold up to him
        // THE WINDOW APPLIES TO HABITS TOO. Without this, looking back at a week he did not use would
        // still report today's streaks — and "there is nothing to review" could never be said honestly.
        if (!inWindow(s.lastDay)) return null;
        return { title: g.title, line: habitLine(s), kept: keptInPeriod(s, end) };
      })
      .filter((h): h is WeekHabit => !!h);
  } catch {
    // no habits readable
  }
  try {
    const db = createServiceClient();
    const { data } = await db
      .from("items")
      .select("title,status")
      .eq("type", "todo")
      .gte("planned_for", from)
      .lte("planned_for", end)
      .in("status", ["done", "archived"]);
    for (const row of (data ?? []) as { title: string; status: string }[]) {
      if (row.status === "done") done.push(row.title);
      else dropped.push(row.title);
    }
  } catch {
    // the week still reads
  }

  return { from, to: end, days: Math.max(2, days), intentions, reflections, habits, done, dropped };
}

/** Is there anything at all to look back on? */
export function hasMaterial(s: WeekSources): boolean {
  return s.intentions.length > 0 || s.reflections.length > 0 || s.done.length > 0 || s.habits.length > 0;
}

/** The week, in his own words, in the order he lived it. Aimed at the model, not at him. */
export function weekPrompt(s: WeekSources): string {
  const lines: string[] = [`WOCHE: ${s.from} bis ${s.to} (${s.days} Tage)`];

  if (!hasMaterial(s)) {
    lines.push(
      "",
      "In dieser Woche ist NICHTS aufgezeichnet: keine Morgen-Intention, keine Abendreflexion, keine",
      "erledigten Aufgaben. Es gibt nichts zu besprechen — sage das offen und erfinde nichts.",
    );
    return lines.join("\n");
  }

  if (s.intentions.length) {
    lines.push("", "MORGEN-INTENTIONEN (seine Sätze, wörtlich):");
    for (const i of s.intentions) {
      const bits = [
        i.impact ? `Impact: "${i.impact}"` : null,
        i.focus ? `Fokus: "${i.focus}"` : null,
        (i.gratitude ?? []).length ? `Dankbar: ${(i.gratitude ?? []).join(", ")}` : null,
        i.not_today ? `Nicht heute: "${i.not_today}"` : null,
      ].filter(Boolean);
      if (bits.length) lines.push(`  ${i.day} — ${bits.join(" | ")}`);
    }
  }

  if (s.reflections.length) {
    lines.push("", "ABENDREFLEXIONEN (seine Sätze, wörtlich):");
    for (const r of s.reflections) {
      const bits = [
        r.impact_check ? `Impact-Check: "${r.impact_check}"` : null,
        r.went_well ? `Gut: "${r.went_well}"` : null,
        r.could_improve ? `Besser: "${r.could_improve}"` : null,
        r.autopilot ? `Autopilot: "${r.autopilot}"` : null,
      ].filter(Boolean);
      if (bits.length) lines.push(`  ${r.day} — ${bits.join(" | ")}`);
    }
  }

  if (s.habits.length) {
    lines.push("", "STREAKS:");
    for (const h of s.habits) lines.push(`  ${h.title}: ${h.line}${h.kept ? " (diese Woche gehalten)" : ""}`);
  }

  if (s.done.length || s.dropped.length) {
    lines.push("", `ERLEDIGT (${s.done.length}): ${s.done.slice(0, 25).join(", ") || "–"}`);
    lines.push(`FALLEN GELASSEN (${s.dropped.length}): ${s.dropped.slice(0, 25).join(", ") || "–"}`);
  }

  return lines.join("\n");
}

/**
 * The instruction to the model. The negative constraints carry as much weight as the positive ones, and
 * each of them answers something he has actually said.
 */
export const REVIEW_SYSTEM = `Du schreibst den Wochenrückblick für Dimi — für ihn, nicht über ihn.

Ton: warm, direkt, zweite Person, Deutsch. Kein Coach-Sprech, keine Floskeln.

WAS DAS IST: zwei bis drei BEOBACHTUNGEN über ihn, quer über die Woche. Ein Muster, ein Widerspruch, eine
Sache, die sich wiederholt hat, etwas, das er über sich gesagt hat, ohne es zu merken. Wo du etwas behauptest,
belege es mit SEINEM Satz aus dem Material (wörtlich, kurz).

WAS ES NICHT IST:
- KEIN Bericht und keine Zusammenfassung. Er hat gesagt "stop summarising me". Eine Zusammenfassung zählt
  alles auf; ein Rückblick wählt aus, was zählt.
- KEINE Aufgabenliste, kein Plan, keine "nächsten Schritte", keine Bullet-Liste von Todos.
- KEINE Diagnose und keine klinischen Aussagen. Du bist kein Therapeut: du darfst spiegeln, benennen und
  fragen. Wenn etwas Ernstes im Material steht, sag, dass das ein Mensch hören sollte.
- KEINE erfundenen Muster. Wenn die Woche dünn ist, ist DAS die Beobachtung.

Länge: höchstens 250 Wörter, 2–3 Absätze, am Ende HÖCHSTENS eine Frage.`;

export interface WeeklyReviewResult {
  text: string;
  hadMaterial: boolean;
  sources: WeekSources;
}

/**
 * The review itself: assemble, then ONE model call. The material is never invented, and an empty week
 * produces an honest sentence rather than a generated one — an invented review about a week nobody wrote
 * down would be worse than none.
 */
export async function weeklyReview(days = 7, end = logicalDay()): Promise<WeeklyReviewResult> {
  const sources = await gatherWeek(days, end);
  if (!hasMaterial(sources)) {
    return {
      text:
        `Diese Woche (${sources.from} bis ${sources.to}) ist nichts aufgezeichnet — keine Intention, keine ` +
        `Abendreflexion, keine erledigte Aufgabe. Ich kann dir dazu nichts sagen, ohne es zu erfinden. ` +
        `Wollen wir mit einer Morgen-Intention anfangen?`,
      hadMaterial: false,
      sources,
    };
  }

  const res = await llmClient().chat.completions.create({
    model: LLM_MODEL,
    // LESS THINKING, ON PURPOSE (2026-10-25): this call needed 4 577 of its 6 000 tokens just to THINK, so the
    // answer lived in the last 400 — one harder week and the review comes back empty. "low" keeps the same words
    // (measured) and gives the answer room inside the same cap.
    ...LIGHT_REASONING,
    // 6000, and every number here was MEASURED on this thinking tier, because the reasoning tokens come out
    // of the SAME budget as the answer:
    //   · 700 → nothing at all. 3000 → nothing: `finish_reason: length`, 3000 reasoning tokens, EMPTY
    //     content (2026-10-12).
    //   · 8000 → a complete review in **64 seconds** (2026-10-14) — longer than a Hobby route's 60-second
    //     ceiling, so the job would be killed and only the queue's lease would save it.
    //   · 6000 → the same review in **45 seconds**: 4979 completion tokens, 4577 of them reasoning, 222 words
    //     of answer, `finish_reason: stop`.
    // The cap is therefore a PLATFORM constraint as much as a model one, and 6000 is the largest budget that
    // reliably finishes inside it.
    // (`outputLimit` because the field is called `max_completion_tokens` on gpt-5 and `max_tokens` here —
    // see the note in lib/llm.ts. Same number, same intent.)
    ...outputLimit(6000),
    messages: [
      { role: "system", content: REVIEW_SYSTEM },
      { role: "user", content: weekPrompt(sources) },
    ],
  });
  const text = (res.choices?.[0]?.message?.content ?? "").trim();
  if (!text) throw new Error("the weekly review came back empty");
  return { text, hadMaterial: true, sources };
}
