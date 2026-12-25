// THE FOUR HORIZONS AND THE VORSATZ (2026-12-25, his ask).
//
//   "im today tab, ich will die daily componente, die weekly componente, die monthly und die yearly. und jedes
//    dieser sections soll einerseits todos enthalten können und andererseits, wenn ich ziele hab, die kein todo
//    haben, dann will ich dass qualitativ da was steht also ein vorsatz oder sowas."
//   "vorsätze sind halt sachen, die nicht todos sind. also zB ich will overall offener sein gegenüber menschen.
//    das kann man nicht messen aber ich kann das täglich lesen und mir dessen bewusst werden."
//
// So two different things live in one section:
//   TODOS — work, with a checkbox. Four buckets, one per horizon: planned_for (day), planned_week (week),
//           planned_month (month), planned_year (year). A todo sits in exactly ONE of them.
//   VORSATZ — a direction that is NOT measurable and has NO checkbox. It belongs to a horizon and is READ
//           there, every day. Giving it a tick box or a target would turn it into a thing to fail at, which
//           is the same reason the daily affirmation and the weekly lines have none.
//
// Pure helpers first (no imports), then the small store. The clauses are additive and idempotent (0062).

import { createServiceClient } from "./supabase";

export type Horizon = "day" | "week" | "month" | "year";

export const HORIZONS: Horizon[] = ["day", "week", "month", "year"];

/** Coerce anything to a horizon; an unknown value is the DAY (the narrowest, like parseHabitPeriod). */
export function parseHorizon(value: unknown): Horizon {
  return value === "week" || value === "month" || value === "year" || value === "day"
    ? value
    : "day";
}

/** The month bucket key: YYYY-MM. `monthKey("2026-12-25") === "2026-12"`. Pure. */
export function monthKey(day: string): string {
  return day.slice(0, 7);
}

/** The year bucket key: YYYY. `yearKey("2026-12-25") === "2026"`. Pure. */
export function yearKey(day: string): string {
  return day.slice(0, 4);
}

/** The month before `month` (YYYY-MM). Pure; walks the year. */
export function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The year before `year`. Pure. */
export function prevYear(year: string): string {
  return String(Number(year) - 1);
}

/**
 * THE BUCKET KEY OF A MONTH/YEAR TODO (2026-12-25). "2027-01" for a month todo, "2027" for a year todo — the
 * narrower bucket wins, exactly as it does in the lanes. Pure.
 */
export function bucketKey(i: { planned_month?: string | null; planned_year?: string | null }): string | null {
  return i.planned_month ?? i.planned_year ?? null;
}

/**
 * WHERE A BUCKET SITS IN TIME, for sorting a list that spans months and years (the "Later" lane). A month is its
 * first day; a YEAR todo is "sometime this year", so it comes AFTER every month of that year — sorting the raw
 * keys put "2027" before "2027-01", which reads as "the year first, then January". Pure.
 */
export function bucketSortKey(i: { planned_month?: string | null; planned_year?: string | null }): string {
  if (i.planned_month) return `${i.planned_month}-01`;
  if (i.planned_year) return `${i.planned_year}-12-31`;
  return "9999-12-31";
}

const MONTH_NAMES = [
  "Jänner",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

/**
 * How a future bucket reads to him: "Jänner 2027" (month key) or "2027" (year key) — the date a todo in the
 * "Later" lane carries, because "later" without a date is the someday list again. Pure; anything unparseable
 * comes back as null. `whenLabel({ planned_month: "2027-01" }) === "Jänner 2027"`.
 */
export function whenLabel(i: { planned_month?: string | null; planned_year?: string | null }): string | null {
  const key = bucketKey(i);
  if (!key) return null;
  if (/^\d{4}-\d{2}$/.test(key)) {
    const [y, m] = key.split("-").map(Number);
    const name = MONTH_NAMES[m - 1];
    return name ? `${name} ${y}` : key;
  }
  return /^\d{4}$/.test(key) ? key : null;
}

export interface Vow {
  id: string;
  horizon: Horizon;
  text: string;
}

export interface VowsByHorizon {
  day: string[];
  week: string[];
  month: string[];
  year: string[];
}

/** The lines of one horizon out of a full list — what a section renders. Pure. */
export function linesOf(vows: Vow[], horizon: Horizon): string[] {
  return vows.filter((v) => v.horizon === horizon).map((v) => v.text);
}

export function emptyVows(): VowsByHorizon {
  return { day: [], week: [], month: [], year: [] };
}

/**
 * Every active Vorsatz, oldest first per horizon (he reads them in the order he wrote them). Best-effort: a
 * missing table must never cost him his Today tab, so a failure returns an empty list.
 */
export async function getVows(): Promise<Vow[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("vows")
      .select("id,horizon,text")
      .eq("active", true)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return ((data ?? []) as { id: string; horizon: string; text: string }[]).map((r) => ({
      id: r.id,
      horizon: parseHorizon(r.horizon),
      text: r.text,
    }));
  } catch {
    return [];
  }
}

export async function getVowsByHorizon(): Promise<VowsByHorizon> {
  const vows = await getVows();
  const out = emptyVows();
  for (const v of vows) out[v.horizon].push(v.text);
  return out;
}

export interface AddVowResult {
  vow: Vow | null;
  /** The same line already sits in that horizon — nothing was written twice. */
  duplicate: boolean;
  error?: string;
}

/** Save one Vorsatz. Trimmed, capped at 300 characters, idempotent on the same text in the same horizon. */
export async function addVow(horizon: Horizon, raw: string): Promise<AddVowResult> {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!text) return { vow: null, duplicate: false, error: "a Vorsatz needs a line of text" };
  const db = createServiceClient();
  const { data: existing, error: readErr } = await db
    .from("vows")
    .select("id,horizon,text")
    .eq("horizon", horizon)
    .eq("active", true);
  if (readErr) return { vow: null, duplicate: false, error: readErr.message };
  const hit = ((existing ?? []) as { id: string; horizon: string; text: string }[]).find(
    (v) => v.text.toLowerCase() === text.toLowerCase()
  );
  if (hit) return { vow: { id: hit.id, horizon, text: hit.text }, duplicate: true };

  const { data, error } = await db
    .from("vows")
    .insert({ horizon, text })
    .select("id,horizon,text")
    .maybeSingle();
  if (error) return { vow: null, duplicate: false, error: error.message };
  const row = data as { id: string; horizon: string; text: string };
  return { vow: { id: row.id, horizon, text: row.text }, duplicate: false };
}

/** Take a Vorsatz off his list without deleting the row (so it can be restored by hand). */
export async function archiveVow(id: string): Promise<boolean> {
  const db = createServiceClient();
  const { error } = await db
    .from("vows")
    .update({ active: false, updated_at: new Date().toISOString() })
    .eq("id", id);
  return !error;
}
