// AN AFFIRMATION THAT FITS THE DAY — and one for the week (his ask, 2026-12-08).
//
// His words: "the affirmation is always the same. do you see that? I want an affirmation matching my morning intention.
// also i want some kind of weekly affirmation matching my weekly reflection and intention on sundays. this affirmation
// or maybe qualitative goals rather is displayed in the today tab above the weekly todos."
//
// What the old pool could not do: MATCH. Ten sentences, rotated by a hash of the date, five of them about the same
// thing — so even a fresh line has nothing to do with the day. A sentence that fits "stolz sein auf meine Wirkung" has
// to be WRITTEN, and only one thing knows what the day is about: the intention he saved an hour earlier.
//
// THE HONESTY RULES, because a generated sentence in a block he reads every morning is a small claim about him:
//   · It is written FROM his intention and in the TONE of his own sentences — never a generic affirmation.
//   · No intention that day → NO line (the pool rotates exactly as before). Nothing is invented from nothing.
//   · It is stored per day, so the Today tab, the widget and the lock screen show the same sentence all day, and the
//     block says who wrote it (`author: "nova"`). `intention_ref` keeps the words it came from.
//   · Two or three lines for the week, not a plan: no checkbox, no target number. A week goal with a tick box is one
//     more thing to fail at, which is what the daily block already avoids on purpose.

import { llmClient, LLM_MODEL, outputLimit, sampling, LIGHT_REASONING } from "./llm";
import { logicalDay } from "./dates";
import { createServiceClient } from "./supabase";
import { getAffirmations } from "./affirmations";
import { getIntention } from "./intention";
import { getReflection } from "./reflection";

export interface DayAffirmationRow {
  day: string;
  text: string;
  author: string;
  intentionRef: string | null;
}

export interface WeekGoalsRow {
  weekStart: string;
  lines: string[];
  author: string;
  /** False when the shown lines are from an EARLIER week (he skipped the Sunday reflection). */
  isCurrent: boolean;
}

/** Monday of the week containing `day`, as YYYY-MM-DD. Pure. */
export function weekStartOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

/** A sentence, trimmed, without the quotes a model likes to add, capped. Empty stays empty. */
export function cleanLine(raw: unknown, max = 160): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“„'`»]+/, "")
    .replace(/["“”'`«]+$/, "")
    .trim()
    .slice(0, max);
}

/**
 * The week's lines from whatever the model sent — a JSON array, a bullet list, or one paragraph of short lines.
 * Caps at three, drops empties and duplicates: "1-3 qualitative lines" is a limit, not a preference.
 */
export function parseGoalLines(raw: string, max = 3): string[] {
  const text = String(raw ?? "").trim();
  if (!text) return [];
  let candidates: string[] = [];
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
      if (Array.isArray(parsed)) candidates = parsed.map((v) => String(v));
    } catch {
      // fall through to the line split
    }
  }
  if (candidates.length === 0) {
    candidates = text
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""))
      .map((l) => l.replace(/^["“„'`]+|["“”'`]+$/g, ""));
  }
  const out: string[] = [];
  for (const c of candidates) {
    const line = cleanLine(c, 140);
    if (!line) continue;
    if (out.some((o) => o.toLowerCase() === line.toLowerCase())) continue;
    out.push(line);
    if (out.length === max) break;
  }
  return out;
}

/** What the Today block, the lock screen and her context show for a day. */
export interface DayAffirmationView {
  text: string | null;
  /** How many sentences he keeps — so the block can say "10 Sätze" without a second query. */
  count: number;
  /** "nova" when the line was written for the day, "affirmations" when it is his rotating pool. */
  source: string | null;
  author: "nova" | "dimi" | null;
  day: string;
  week: WeekGoalsRow | null;
}

/**
 * THE LINE FOR THE DAY, composed (2026-12-08): Nova's sentence when there is one, his rotating pool otherwise.
 *
 * Composed here and not inside `affirmationOfDay` on purpose — lib/affirmations.ts stays the POOL and knows nothing
 * about intentions, so there is no import cycle and one function owns the precedence.
 */
export async function affirmationForToday(day = logicalDay()): Promise<DayAffirmationView> {
  const { affirmationForDay } = await import("./affirmations");
  const [own, list, week] = await Promise.all([
    getDayAffirmation(day).catch(() => null),
    getAffirmations(),
    getWeekGoals(day).catch(() => null),
  ]);
  return {
    text: own?.text ?? affirmationForDay(list, day),
    count: list.length,
    source: own ? "nova" : list.length ? "affirmations" : null,
    author: (own?.author as "nova" | "dimi" | undefined) ?? null,
    day,
    week,
  };
}

/** One day's line, or null when Nova has not written one (the pool is the fallback). */
export async function getDayAffirmation(day: string): Promise<DayAffirmationRow | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("day_affirmations")
    .select("day,text,author,intention_ref")
    .eq("day", day)
    .maybeSingle();
  if (error) return null;
  const row = data as { day: string; text: string; author: string; intention_ref: string | null } | null;
  if (!row?.text) return null;
  return { day: row.day, text: row.text, author: row.author, intentionRef: row.intention_ref };
}

/**
 * Write the line for `day` from his intention — ONCE. A second call is a read, because the sentence must not change
 * under him during the day (the widget refreshes every 15 minutes).
 */
export async function generateDayAffirmation(day = logicalDay()): Promise<DayAffirmationRow | null> {
  const existing = await getDayAffirmation(day);
  if (existing) return existing;

  const intention = await getIntention(day);
  const parts = [intention?.impact, intention?.focus, intention?.not_today].filter(
    (p): p is string => !!p && p.trim().length > 0
  );
  if (!parts.length) return null; // nothing to build on — the pool rotates as before

  const intentionText = parts.join(" · ").slice(0, 400);

  // THE BUDGET AND THE SHAPE ARE MEASURED, not guessed (2026-12-08, deepseek-v4-pro — a REASONING model):
  //   · max_tokens 90 → completion_tokens 90, ALL of them `reasoning_tokens`, content "" and finish_reason "length":
  //     the sentence was never written and the block silently fell back to the pool. 3,000 is headroom, not length.
  //   · giving the answer's SHAPE ("Form: 'Ich …'") cut the deliberation from 1,973 reasoning tokens / 24.7 s to
  //     816 / 10.2 s for the same quality — the model stops counting characters it was told how to start.
  //   · quoting the pool cost another ~1,000 reasoning tokens with no better line: the intention IS his voice.
  //
  // TWO ATTEMPTS, AND A WARNING (2026-12-09, his report: "ich hab heute keine custom affirmation bekommen"). The
  // ledger says exactly what happened: `llm_call` at 07:03:14 with `maxTokens: 3000`, `outputForm: "EMPTY"` — the model
  // thought and wrote NOTHING, `cleanLine("")` returned "", this function returned null, and the `.catch(() => null)`
  // in the tool dispatch swallowed it. No row, no error, no retry, and nothing anywhere saying why his morning block
  // was the generic one. A second attempt costs one call; a missing sentence costs the feature.
  const system =
    "Du bist Nova. Aus DIMIs Intention von heute schreibst du EINE Affirmation: ein Satz, erste Person, Präsens, " +
    "höchstens 120 Zeichen, Deutsch. Form: 'Ich …'. Antworte NUR mit dem Satz — keine Anführungszeichen, keine Erklärung.";

  let line = "";
  for (const budget of [3000, 6000]) {
    const res = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      ...LIGHT_REASONING,
      ...sampling(0.6),
      ...outputLimit(budget),
      messages: [
        { role: "system", content: system },
        { role: "user", content: `Intention heute: ${intentionText}` },
      ],
    });
    line = cleanLine(res.choices[0]?.message?.content, 140);
    if (line) break;
    console.warn(`[affirmation] the model wrote nothing at ${budget} tokens for ${day} — retrying`);
  }
  if (!line) {
    // Still nothing: the pool rotates, which is honest — but say it out loud, because "no sentence and no log" is how
    // this bug survived a whole morning.
    console.warn(`[affirmation] no sentence for ${day} after two attempts — the rotating pool stands in`);
    return null;
  }

  const db = createServiceClient();
  const { error } = await db
    .from("day_affirmations")
    .insert({ day, text: line, author: "nova", intention_ref: intentionText.slice(0, 200) });
  // A race (two readers generating at once) is not an error: the row that won is the day's sentence.
  if (error && !/duplicate key/i.test(error.message)) throw new Error(error.message);
  return getDayAffirmation(day);
}

/**
 * The week's qualitative lines: the CURRENT week if Sunday's reflection produced them, otherwise the most recent week
 * that has any — with its date, so a stale line never pretends to be this week's.
 */
export async function getWeekGoals(day = logicalDay()): Promise<WeekGoalsRow | null> {
  const db = createServiceClient();
  const current = weekStartOf(day);
  const { data, error } = await db
    .from("week_goals")
    .select("week_start,lines,author")
    .lte("week_start", current)
    .order("week_start", { ascending: false })
    .limit(1);
  if (error) return null;
  const row = ((data ?? []) as { week_start: string; lines: string[]; author: string }[])[0];
  if (!row?.lines?.length) return null;
  return { weekStart: row.week_start, lines: row.lines.slice(0, 3), author: row.author, isCurrent: row.week_start === current };
}

/**
 * Write the week's 1-3 lines from the week that was lived. Returns null when that week holds nothing to read — an empty
 * week is not a reason to invent a direction.
 *
 * `weekStart` is the week the lines are FOR, and it is the KEY, so the Sunday evening reflection on 6.12. writes the
 * week of 7.12. (`nextWeekStart`), not the week 30.11.–6.12. it just summed up. That is also what makes the block read
 * "Diese Woche" on Monday instead of "Letzte Woche" for lines written for the week ahead. The DATA, on the other hand,
 * is always the seven days BEFORE the key — the week he actually said those things in.
 */
export async function generateWeekGoals(
  weekStart = weekStartOf(logicalDay()),
  sourceDay = logicalDay()
): Promise<WeekGoalsRow | null> {
  const db = createServiceClient();
  const { data: existing } = await db.from("week_goals").select("week_start").eq("week_start", weekStart).maybeSingle();
  if (existing) return getWeekGoals(weekStart);

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${weekStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 7 + i);
    return d.toISOString().slice(0, 10);
  });
  const [reflections, intentions] = await Promise.all([
    Promise.all(days.map((d) => getReflection(d).catch(() => null))),
    Promise.all(days.map((d) => getIntention(d).catch(() => null))),
  ]);

  const said = reflections
    .filter((r) => r && (r.went_well || r.could_improve))
    .map((r) => `${r!.day}: ${[r!.went_well, r!.could_improve].filter(Boolean).join(" → ")}`);
  const wanted = intentions
    .filter((i) => i && (i.impact || i.focus))
    .map((i) => `${i!.day}: ${[i!.impact, i!.focus].filter(Boolean).join(" · ")}`);
  if (!said.length && !wanted.length) return null;

  // THE SHAPE IS THE LEVER, measured on his own week (2026-12-08, deepseek-v4-pro — reasoning model):
  //   · "formuliere 1 bis 3 qualitative Zeilen" → 3,000 tokens ALL spent reasoning, content "", finish "length": 49.9 s
  //     for nothing, and the block above "This week" stayed invisible.
  //   · "GENAU ZWEI Sätze" + one example → 11.5 s, 634 reasoning tokens, two grounded lines ("Ich frage mehr und höre
  //     zu." came straight from his own "beim Hosten mehr Fragen stellen"). Two is the shape the block renders; the
  //     1-3 cap in `parseGoalLines` still holds, so a third line from anywhere is not thrown away.
  const system =
    "Du bist Nova. Antworte mit GENAU ZWEI kurzen deutschen Sätzen für DIMIs kommende Woche: erste Person, höchstens " +
    "90 Zeichen, eine Richtung aus seiner Woche — keine Aufgaben, keine Zahlen. Form: " +
    '["Ich mache weiter, was gewirkt hat.","Ich frage mehr und höre zu."] — nur dieses JSON-Array, sonst nichts.';
  const ask = `Was er diese Woche gesagt hat:\n${said.join("\n") || "(nichts)"}\n\n` +
    `Was er sich morgens vorgenommen hatte:\n${wanted.join("\n") || "(nichts)"}`;

  // ONE retry with double the budget: an empty answer is the failure mode above, not a missing week. Without it the
  // Sunday would silently produce nothing and the block would show last week's lines as if the reflection never landed.
  let lines: string[] = [];
  for (const budget of [3000, 6000]) {
    const res = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      ...LIGHT_REASONING,
      ...sampling(0.5),
      ...outputLimit(budget),
      messages: [
        { role: "system", content: system },
        { role: "user", content: ask },
      ],
    });
    lines = parseGoalLines(res.choices[0]?.message?.content ?? "");
    if (lines.length) break;
    console.warn(`[affirmation] the model wrote no week lines at ${budget} tokens for ${weekStart} — retrying`);
  }
  if (!lines.length) {
    console.warn(`[affirmation] no week lines for ${weekStart} after two attempts — the block stays as it was`);
    return null;
  }

  const { error } = await db
    .from("week_goals")
    .insert({ week_start: weekStart, lines, author: "nova", source_day: sourceDay });
  if (error && !/duplicate key/i.test(error.message)) throw new Error(error.message);
  return getWeekGoals(weekStart);
}

export interface WeekGoalsWrite {
  weekStart: string;
  lines: string[];
  /** What stood there before, so she can say what changed instead of guessing. */
  previous: string[] | null;
  /** Lines that fell out of the three-line cap. */
  dropped: string[];
}

/**
 * WRITE THE WEEK'S LINES BY HAND (2026-12-09) — the half that was missing.
 *
 * His ask at 22:40: *"remove the social momentum streak and add sth related to that to my weekly affirmations or
 * sentences or sth."* She had ONE affirmation tool and it writes to his ROTATING POOL (his own daily sentences), so she
 * appended "Ich grüße jeden Tag drei neue Menschen" there, said *"In den Affirmationen steht jetzt …"*, and the block
 * above "This week" never changed — he opened the Today tab and it was not there. Twice.
 *
 * The week block is a different thing: a different key (`week_start`, not a day), written by the Sunday reflection, and
 * capped at three lines. This writes it for TODAY's week, returns what was there before, and names what fell out — a
 * direction is one to three sentences, never a growing wish list.
 */
export async function appendWeekGoal(line: string, day = logicalDay()): Promise<WeekGoalsWrite> {
  const text = cleanLine(line, 140);
  if (!text) throw new Error("a week line needs words");
  const weekStart = weekStartOf(day);
  const db = createServiceClient();
  const { data, error } = await db.from("week_goals").select("lines").eq("week_start", weekStart).maybeSingle();
  if (error) throw new Error(error.message);
  const previous = (data as { lines: string[] } | null)?.lines ?? null;
  // The same sentence twice is a no-op, not a second line.
  const kept = (previous ?? []).filter((l) => l.toLowerCase() !== text.toLowerCase());
  const merged = [...kept, text];
  const lines = merged.slice(-3);
  const dropped = merged.slice(0, Math.max(0, merged.length - 3));
  const { error: writeError } = await db
    .from("week_goals")
    .upsert({ week_start: weekStart, lines, author: "nova", source_day: day }, { onConflict: "week_start" });
  if (writeError) throw new Error(writeError.message);
  return { weekStart, lines, previous, dropped };
}

/** Sunday? (0 = Sunday.) The evening that writes the week. Pure. */
export function isSunday(day: string): boolean {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
}

/** The Monday AFTER the week containing `day` — the week a Sunday's reflection writes for. Pure. */
export function nextWeekStart(day: string): string {
  const d = new Date(`${weekStartOf(day)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}
