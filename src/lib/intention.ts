import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";

// ── THE MORNING INTENTION ────────────────────────────────────────────────────
//
// His note (2026-10-05, "Intentional Journaling: Morgen-Intention + Abend-Reflexion", from a podcast):
// instead of only defining to-dos, ask what the day is FOR.
//
// THE SHAPE OF THIS FEATURE FOLLOWS THE REFLECTION'S, deliberately. The evening reflection became
// conversation-driven — the panel is read-only and the conversation asks, listens and records it — and his
// note asks for the same here: "als eigener kleiner Schritt (wie die Abend-Reflexion) ... damit nur EINE
// Frage kommt". A form with four fields is four questions at once and a fifth to-do; a conversation asks
// one, hears the answer, and asks the next only if it still has time and relevance.
//
// SO THE QUESTIONS LIVE IN THIS FILE, in one place, and are used by BOTH the UI (to show what was recorded,
// read-only) and the prompts (to ask them). Two copies of a question is how the screen and the
// conversation start disagreeing about what the ritual is.

/** The four morning questions, in his words, with what each one is for. */
export const MORNING_QUESTIONS: { key: keyof IntentionFields; ask: string; why: string }[] = [
  {
    key: "impact",
    ask: "Worauf willst du heute stolz sein — in einem Satz?",
    why: "One sentence, because the evening has to be able to read it back and compare.",
  },
  {
    key: "focus",
    ask: "Worum geht es heute wirklich?",
    why: "ONE thing, not ten — this is the answer that makes the day's plan a choice instead of a queue.",
  },
  {
    key: "gratitude",
    ask: "Wofür bist du gerade dankbar?",
    why: "1–3 things, in the MORNING: gratitude at night is a summary, gratitude at dawn is a stance.",
  },
  {
    key: "not_today",
    ask: "Was machst du heute bewusst NICHT?",
    why: "Protection for the day, and the piece that is easiest to lose to whatever arrives.",
  },
];

export interface EveningQuestion {
  key: "impact_check" | "went_well" | "could_improve" | "autopilot";
  ask: string;
  why: string;
}

/**
 * The evening additions, in the order his note demands: the check FIRST, then the day, then its shape.
 *
 * The order is the point and not a preference. "Hat das von heute früh geklappt?" is only askable while the
 * morning's sentence is still in the room; asked after twenty minutes about what went well, it is a quiz
 * question about a line nobody remembers.
 */
export const EVENING_QUESTIONS: EveningQuestion[] = [
  {
    key: "impact_check",
    ask: "Hat das von heute früh geklappt — und was hat es verändert?",
    why: "Asked FIRST, while the morning sentence is still in the room.",
  },
  { key: "went_well", ask: "Was ist heute gut gelaufen?", why: "Concrete things, not a mood." },
  { key: "could_improve", ask: "Was weniger?", why: "Without turning it into self-criticism." },
  {
    key: "autopilot",
    ask: "Wo warst du heute im Autopilot — und wo bewusst?",
    why: "The one that can be acted on tomorrow: a moment, not a verdict.",
  },
];

/**
 * Which day an intention belongs to.
 *
 * PURE, AND EXTRACTED FOR A REASON: the first version of this logic lived inside the tool handler, where it
 * accepted an explicit date but silently ignored the word "tomorrow" — so setting tomorrow's intention at
 * 22:12 wrote it onto TODAY, and looked like it worked. Nova's own answer is what surfaced it ("It's 22:12 —
 * the morning intention is for the start of a day"). Nothing inside a tool handler can be tested without
 * writing to his real table, so the rule belongs here, where a test can hold it.
 */
export function resolveIntentionDay(dayArg: string | undefined, today: string): string {
  const clean = dayArg?.trim().toLowerCase();
  const shift = (days: number): string => {
    const [y, m, d] = today.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };
  if (clean === "yesterday") return shift(-1);
  if (clean === "tomorrow") return shift(1);
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  if (clean && DAY_RE.test(clean)) return clean;
  return today;
}

export interface IntentionFields {
  impact: string | null;
  focus: string | null;
  gratitude: string[];
  not_today: string | null;
  completed: boolean;
}

export interface DailyIntention extends IntentionFields {
  id: string;
  day: string;
  created_at: string;
  updated_at: string;
}

export const INTENTION_COLS = "id,day,impact,focus,gratitude,not_today,completed,created_at,updated_at";

/**
 * Clean what he said into a list: trim, drop blanks, drop duplicates (case-insensitively), and cap at
 * three. A gratitude list that grows to eleven entries stops being a stance and becomes an inventory.
 */
export function normaliseGratitude(items: unknown): string[] {
  if (!Array.isArray(items)) {
    if (typeof items === "string" && items.trim()) return [items.trim()];
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= 3) break;
  }
  return out;
}

/** A day's intention, or null when the morning has not happened yet. */
export async function getIntention(day: string): Promise<DailyIntention | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("daily_intentions")
    .select(INTENTION_COLS)
    .eq("day", day)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as unknown as DailyIntention;
  return { ...row, gratitude: normaliseGratitude(row.gratitude) };
}

export interface UpsertIntentionInput {
  day: string;
  impact?: string | null;
  focus?: string | null;
  gratitude?: unknown;
  not_today?: string | null;
  completed?: boolean;
}

export async function upsertIntention(input: UpsertIntentionInput): Promise<DailyIntention> {
  const db = createServiceClient();
  const row: Record<string, unknown> = {
    day: input.day,
    updated_at: new Date().toISOString(),
  };
  // Only what was actually said is written: asking for the intention and getting an empty impact must not
  // erase an impact recorded an hour earlier.
  if (input.impact !== undefined) row.impact = input.impact?.trim() || null;
  if (input.focus !== undefined) row.focus = input.focus?.trim() || null;
  if (input.gratitude !== undefined) row.gratitude = normaliseGratitude(input.gratitude);
  if (input.not_today !== undefined) row.not_today = input.not_today?.trim() || null;
  if (input.completed !== undefined) row.completed = input.completed;

  const { data, error } = await db
    .from("daily_intentions")
    .upsert(row, { onConflict: "day" })
    .select(INTENTION_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const saved = data as unknown as DailyIntention;
  return { ...saved, gratitude: normaliseGratitude(saved.gratitude) };
}

export async function getIntentionHistory(limit = 14): Promise<DailyIntention[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("daily_intentions")
    .select(INTENTION_COLS)
    .order("day", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as DailyIntention[]).map((r) => ({
    ...r,
    gratitude: normaliseGratitude(r.gratitude),
  }));
}

/**
 * What he has been grateful for lately, newest first, flattened across the days.
 *
 * His note asks for this explicitly ("eine Liste, die sich über die Wochen aufbaut — Muster werden
 * sichtbar"), and the pattern only appears once the days are read together: one "Kaffee am Balkon" means
 * nothing, seven of them is a fact about what actually makes his mornings good.
 */
export async function getGratitudeLog(days = 30): Promise<{ day: string; items: string[] }[]> {
  const history = await getIntentionHistory(days);
  return history
    .filter((i) => i.gratitude.length > 0)
    .map((i) => ({ day: i.day, items: i.gratitude }));
}

/**
 * The line that belongs in her context during the day.
 *
 * Why this exists at all: an intention recorded at 08:00 and then forgotten is worse than none, because he
 * spent two minutes on it. One line is cheap enough to ride along and is the difference between a coach
 * who knew what today was about and one who finds out at night.
 */
export function formatIntentionLine(intention: DailyIntention | null): string {
  if (!intention) return "";
  const parts: string[] = [];
  if (intention.impact) parts.push(`stolz sein will er heute auf: ${intention.impact}`);
  if (intention.focus) parts.push(`worauf es ankommt: ${intention.focus}`);
  if (intention.not_today) parts.push(`bewusst NICHT heute: ${intention.not_today}`);
  if (intention.gratitude.length) parts.push(`dankbar: ${intention.gratitude.join(", ")}`);
  if (!parts.length) return "";
  return `Heutige Intention (am Morgen von ihm gesetzt): ${parts.join("; ")}.`;
}

/** Today's intention line, best-effort — a context failure must never cost him a turn. */
export async function todayIntentionLine(): Promise<string> {
  try {
    const intention = await getIntention(logicalDay());
    return formatIntentionLine(intention);
  } catch {
    return "";
  }
}
