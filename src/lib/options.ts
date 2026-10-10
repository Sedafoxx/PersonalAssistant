// EVENT OPTIONS — "an event he might go to", the thing his note of 2026-10-10 asked for.
//
// The whole point, in his words: "Das Event wird als MÖGLICHKEIT im Kalender eingetragen — als Option,
// nicht als gebuchter Termin. So verstopfen unverbindliche Ideen nicht den Kalender."
//
// So this module deliberately never writes a task, never writes a commitment, and never books a Google
// event. It stores a POSSIBILITY with a day (and optionally a time and place), and the one thing it must
// make easy is exactly what he described: on the day itself, look and say "man könnte dort hingehen".
//
// The pure helpers are separate from the queries so the test can pin the behaviour without a database —
// the same split the habit/streak code uses.

import { createServiceClient } from "./supabase";

export type OptionKind =
  | "concert"
  | "market"
  | "talk"
  | "exhibition"
  | "sport"
  | "food"
  | "meetup"
  | "other";

export type OptionStatus = "idea" | "planned" | "attended" | "skipped";

export const OPTION_KINDS: OptionKind[] = [
  "concert",
  "market",
  "talk",
  "exhibition",
  "sport",
  "food",
  "meetup",
  "other",
];

export const OPTION_STATUSES: OptionStatus[] = ["idea", "planned", "attended", "skipped"];

export interface EventOption {
  id: string;
  title: string;
  /** The APP day (04:00 boundary), as YYYY-MM-DD. */
  day: string;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  kind: OptionKind;
  /** The analysed poster text, or his comment — free text, never rendered raw in the grid. */
  note: string | null;
  source: string;
  status: OptionStatus;
  created_at: string;
  updated_at: string;
}

const COLS =
  "id,title,day,start_time,end_time,location,kind,note,source,status,created_at,updated_at";

// --- pure helpers -----------------------------------------------------------

/** Coerce a model- or form-supplied kind; anything unknown is "other", never an error. */
export function parseKind(value: unknown): OptionKind {
  return typeof value === "string" && (OPTION_KINDS as string[]).includes(value)
    ? (value as OptionKind)
    : "other";
}

/** Coerce a status; anything unknown is "idea" — an option is a possibility by default. */
export function parseStatus(value: unknown): OptionStatus {
  return typeof value === "string" && (OPTION_STATUSES as string[]).includes(value)
    ? (value as OptionStatus)
    : "idea";
}

/** "19:30", "19:30–22:00", or "" when the poster named no time. */
export function optionTimeLabel(o: { start_time: string | null; end_time?: string | null }): string {
  const start = (o.start_time ?? "").slice(0, 5);
  if (!start) return "";
  const end = (o.end_time ?? "").slice(0, 5);
  return end ? `${start}–${end}` : start;
}

/** An option still worth mentioning: its day has not passed, and it was not skipped or attended. */
export function isOpenOption(o: Pick<EventOption, "day" | "status">, today: string): boolean {
  return o.day >= today && (o.status === "idea" || o.status === "planned");
}

/** Day, then time (untimed last within the day), then title — the order a person reads a week. */
export function sortOptions(list: EventOption[]): EventOption[] {
  return [...list].sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    const at = a.start_time ?? "99:99";
    const bt = b.start_time ?? "99:99";
    if (at !== bt) return at < bt ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
}

export interface OptionsByDay {
  day: string;
  options: EventOption[];
}

/** Group into day buckets, each bucket sorted — what the grid renders. */
export function groupOptionsByDay(list: EventOption[]): OptionsByDay[] {
  const map = new Map<string, EventOption[]>();
  for (const o of sortOptions(list)) {
    const bucket = map.get(o.day) ?? [];
    bucket.push(o);
    map.set(o.day, bucket);
  }
  return [...map.entries()].map(([day, options]) => ({ day, options }));
}

/** One line for the assistant's context: "Option: Flohmarkt (market) Sa 11.10. 09:00 @ Karlsplatz". */
export function optionLine(o: EventOption, today: string): string {
  const bits: string[] = [];
  const time = optionTimeLabel(o);
  if (time) bits.push(time);
  if (o.location) bits.push(`@ ${o.location}`);
  if (o.kind && o.kind !== "other") bits.push(`[${o.kind}]`);
  if (o.day > today) bits.push(o.day);
  const tail = bits.length ? ` — ${bits.join(" ")}` : "";
  return `${o.title}${tail}`;
}

// --- queries ----------------------------------------------------------------

export interface CreateOptionInput {
  title: string;
  day: string;
  start_time?: string | null;
  end_time?: string | null;
  location?: string | null;
  kind?: OptionKind | string;
  note?: string | null;
  source?: string;
  status?: OptionStatus | string;
}

/**
 * Add an option. Re-adding the same title on the same day UPDATES the row instead of creating a twin —
 * the poster is often sent twice, and the second send usually carries better detail (a time, a venue).
 */
export async function createOption(input: CreateOptionInput): Promise<EventOption> {
  const db = createServiceClient();
  const row = {
    title: input.title.trim(),
    day: input.day,
    start_time: input.start_time?.slice(0, 5) ?? null,
    end_time: input.end_time?.slice(0, 5) ?? null,
    location: input.location?.trim() || null,
    kind: parseKind(input.kind),
    note: input.note?.trim() || null,
    source: input.source ?? "chat",
    status: parseStatus(input.status),
  };

  // LOOK UP, THEN WRITE. The DB's unique index is on (day, lower(btrim(title))) — an EXPRESSION index,
  // which PostgREST's `onConflict` cannot name, so an upsert is refused outright ("no unique or
  // exclusion constraint matching the ON CONFLICT specification"). Found by options-test on 2026-10-10.
  // Doing the two steps here also means the code and the constraint agree on what "the same option"
  // means, instead of the code guessing at a conflict target.
  const { data: existing } = await db
    .from("event_options")
    .select("id")
    .eq("day", row.day)
    .ilike("title", row.title)
    .maybeSingle();

  const id = (existing as { id: string } | null)?.id;
  if (id) {
    // MERGE, do not overwrite: the second send of a poster usually brings BETTER detail, but a field it
    // omits (a time, a venue) must not be wiped by the null the second call carries for it.
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(row)) if (v !== null) patch[k] = v;
    const { data: updated, error: upErr } = await db
      .from("event_options")
      .update(patch)
      .eq("id", id)
      .select(COLS)
      .maybeSingle();
    if (upErr) throw new Error(upErr.message);
    return updated as EventOption;
  }

  const { data: inserted, error } = await db
    .from("event_options")
    .insert(row)
    .select(COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return inserted as EventOption;
}

export interface ListOptionsQuery {
  from?: string;
  to?: string;
  day?: string;
  /** Include attended/skipped (default: everything — the grid should show what happened too). */
  openOnly?: boolean;
}

export async function listOptions(q: ListOptionsQuery = {}): Promise<EventOption[]> {
  try {
    const db = createServiceClient();
    let query = db.from("event_options").select(COLS);
    if (q.day) query = query.eq("day", q.day);
    if (q.from) query = query.gte("day", q.from);
    if (q.to) query = query.lte("day", q.to);
    if (q.openOnly) query = query.in("status", ["idea", "planned"]);
    const { data, error } = await query.order("day", { ascending: true }).limit(500);
    if (error) throw new Error(error.message);
    return sortOptions((data ?? []) as EventOption[]);
  } catch {
    return []; // an unreadable calendar section must never break a page
  }
}

/** The options for one day — the call the day planner makes ("man könnte dort hingehen"). */
export async function listOptionsForDay(day: string): Promise<EventOption[]> {
  return listOptions({ day });
}

export async function getOption(id: string): Promise<EventOption | null> {
  const db = createServiceClient();
  const { data, error } = await db.from("event_options").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as EventOption | null) ?? null;
}

export interface UpdateOptionInput {
  title?: string;
  day?: string;
  start_time?: string | null;
  end_time?: string | null;
  location?: string | null;
  kind?: OptionKind | string;
  note?: string | null;
  status?: OptionStatus | string;
}

export async function updateOption(id: string, patch: UpdateOptionInput): Promise<EventOption> {
  const db = createServiceClient();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.title !== undefined) row.title = patch.title.trim();
  if (patch.day !== undefined) row.day = patch.day;
  if (patch.start_time !== undefined) row.start_time = patch.start_time?.slice(0, 5) ?? null;
  if (patch.end_time !== undefined) row.end_time = patch.end_time?.slice(0, 5) ?? null;
  if (patch.location !== undefined) row.location = patch.location?.trim() || null;
  if (patch.kind !== undefined) row.kind = parseKind(patch.kind);
  if (patch.note !== undefined) row.note = patch.note?.trim() || null;
  if (patch.status !== undefined) row.status = parseStatus(patch.status);

  const { data, error } = await db
    .from("event_options")
    .update(row)
    .eq("id", id)
    .select(COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`No event option with id "${id}"`);
  return data as EventOption;
}

export async function deleteOption(id: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db.from("event_options").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
