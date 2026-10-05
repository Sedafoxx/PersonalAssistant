import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import { isDayString } from "./day";

// ── WHAT HIS PHONE IS DOING ──────────────────────────────────────────────────
//
// His words (2026-10-05), when I asked what the app should do first:
//   "in the first step i just want NOVA to see how i use my phone, like which apps i use when. and of
//    course the widgets. No blocking behaviour for now."
//
// So this module is the SERVER half of being a witness: it accepts what the phone reports, stores it as
// sessions (migration 0045 explains why sessions and not a daily number), and turns it into something the
// assistant can actually read out loud. The phone half is an Android app using UsageStatsManager.
//
// Two rules shape the code:
//
//   * THE PHONE CANNOT BE TRUSTED TO BE EXACT, AND MUST NOT BE TRUSTED TO BE UNIQUE. It uploads a rolling
//     window and re-sends what it is unsure about, so writes are idempotent on (package, started_at) and
//     the summary says how many sessions it saw rather than pretending the count is a fact about his life.
//   * A SUMMARY IS FOR A QUESTION, NOT A DASHBOARD. It answers "which apps, when, how long" in the shape a
//     sentence needs: totals, a ranked list, the 24 hours, and when the day started and ended.

/** What the phone sends for one session. Only `package` and `started_at` are required. */
export interface UsageSessionInput {
  package: string;
  app_label?: string | null;
  started_at: string;
  ended_at?: string | null;
  duration_seconds?: number | null;
  /**
   * The phone's UTC offset in minutes when this session started (+120 = UTC+2). Optional but IMPORTANT:
   * without it the summary falls back to USAGE_TZ, and a fallback is a guess about where he was.
   */
  tz_offset_minutes?: number | null;
}

export interface UsageRow {
  package: string;
  app_label: string | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  tz_offset_minutes: number | null;
  day: string;
}

/** Where he is, when the phone did not say. Overridable per deployment. */
export function configuredTimeZone(): string {
  const tz = process.env.USAGE_TZ?.trim();
  return tz && tz.length > 0 ? tz : "Europe/Vienna";
}

/**
 * Which hour of HIS day a moment belongs to.
 *
 * Two inputs, and the order matters: an explicit offset from the phone is exact and is what a travelled
 * phone needs; the configured zone is a fallback for uploads that did not carry one. This is the function
 * whose absence made the summary claim 01:00 for something that happened at 23:00 — see migration 0046.
 */
export function hourOfDay(
  ms: number,
  tzOffsetMinutes: number | null | undefined,
  timeZone = configuredTimeZone()
): number | null {
  if (!Number.isFinite(ms)) return null;
  if (typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)) {
    // Shifting the instant by the offset and reading it as UTC gives the local hour without a library.
    return (new Date(ms + tzOffsetMinutes * 60000).getUTCHours() + 24) % 24;
  }
  try {
    const label = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      hour12: false,
    }).format(new Date(ms));
    const hour = Number.parseInt(label, 10);
    return Number.isFinite(hour) ? hour % 24 : null;
  } catch {
    // An invalid USAGE_TZ must not lose the summary: say nothing about the hour rather than lie.
    return null;
  }
}

/**
 * A session longer than this is a clock artifact, not a session: Android reports a foreground interval
 * that can span a reboot, a timezone change or a phone that was simply asleep with an app visible. The
 * cap keeps one bad row from claiming his whole day, and it is applied at WRITE time so no reader has to
 * remember it.
 */
export const MAX_SESSION_SECONDS = 12 * 60 * 60;

/** The whole window the phone may upload in one call. Bigger than a day is a bug on the client. */
export const MAX_SESSIONS_PER_UPLOAD = 1000;

/**
 * Normalise one reported session, or return null when it cannot be used.
 *
 * Returning null rather than throwing is deliberate: a broken row must not cost him the other 200
 * sessions in the same upload, and the caller reports how many were dropped so the app can be fixed
 * instead of quietly half-working.
 */
export function normaliseSession(
  input: UsageSessionInput,
  fallbackDay: string,
  defaultTzOffsetMinutes: number | null = null
): (UsageRow & { dropped?: undefined }) | null {
  const pkg = typeof input.package === "string" ? input.package.trim() : "";
  const startedMs = Date.parse(String(input.started_at ?? ""));
  if (!pkg || !Number.isFinite(startedMs)) return null;

  const endedMs = input.ended_at ? Date.parse(String(input.ended_at)) : NaN;
  let seconds: number;
  if (Number.isFinite(endedMs) && endedMs > startedMs) {
    seconds = Math.round((endedMs - startedMs) / 1000);
  } else if (typeof input.duration_seconds === "number" && Number.isFinite(input.duration_seconds)) {
    seconds = Math.round(input.duration_seconds);
  } else {
    // An open session (the app is in the foreground right now): worth recording with no length rather than
    // discarding, because "what is he doing right now" is the most interesting question there is.
    seconds = 0;
  }
  seconds = Math.max(0, Math.min(seconds, MAX_SESSION_SECONDS));

  const day = isDayString(fallbackDay) ? fallbackDay : logicalDay(new Date(startedMs));

  const offset =
    typeof input.tz_offset_minutes === "number" && Number.isFinite(input.tz_offset_minutes)
      ? Math.round(input.tz_offset_minutes)
      : defaultTzOffsetMinutes;

  return {
    package: pkg,
    app_label: typeof input.app_label === "string" && input.app_label.trim() ? input.app_label.trim() : null,
    started_at: new Date(startedMs).toISOString(),
    ended_at: Number.isFinite(endedMs) && endedMs > startedMs ? new Date(endedMs).toISOString() : null,
    duration_seconds: seconds,
    tz_offset_minutes: offset,
    day,
  };
}

export interface RecordUsageResult {
  received: number;
  stored: number;
  dropped: number;
  note: string;
}

/**
 * Store what the phone reported. Idempotent: a session already known (same package, same start) is ignored
 * rather than added, so a retry after a flaky connection cannot inflate his screen time.
 */
export async function recordUsageSessions(
  sessions: UsageSessionInput[],
  opts: { day?: string; now?: Date; tzOffsetMinutes?: number | null } = {}
): Promise<RecordUsageResult> {
  const list = Array.isArray(sessions) ? sessions : [];
  const fallbackDay = isDayString(opts.day) ? opts.day : logicalDay(opts.now ?? new Date());
  // One offset for the whole upload is enough for the common case (a phone that has not moved), and a
  // per-session offset still wins for the rare upload that spans a moved phone.
  const uploadOffset =
    typeof opts.tzOffsetMinutes === "number" && Number.isFinite(opts.tzOffsetMinutes)
      ? Math.round(opts.tzOffsetMinutes)
      : null;

  const rows = list
    .map((s) => normaliseSession(s, fallbackDay, uploadOffset))
    .filter((r): r is UsageRow => r !== null);

  if (rows.length === 0) {
    return {
      received: list.length,
      stored: 0,
      dropped: list.length,
      note: list.length === 0 ? "no sessions in the upload" : "every session was unusable (package or start time)",
    };
  }

  const db = createServiceClient();
  const { data, error } = await db
    .from("app_usage_sessions")
    .upsert(rows, { onConflict: "package,started_at", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(error.message);

  const stored = ((data ?? []) as { id: string }[]).length;
  return {
    received: list.length,
    stored,
    dropped: list.length - rows.length,
    note:
      `${stored} new session(s) stored for ${rows[rows.length - 1]?.day ?? fallbackDay}` +
      (list.length - rows.length ? `, ${list.length - rows.length} unusable` : "") +
      (rows.length - stored ? `, ${rows.length - stored} already known` : ""),
  };
}

// ── reading it back ──────────────────────────────────────────────────────────

export interface UsageAppTotal {
  package: string;
  label: string;
  seconds: number;
  sessions: number;
}

export interface UsageSummary {
  day: string;
  /** Foreground time in total, the number a person means by "screen time". */
  totalSeconds: number;
  sessions: number;
  apps: UsageAppTotal[];
  /** Foreground seconds per hour of the LOCAL day the phone was in (index 0 = midnight). */
  byHour: number[];
  firstAt: string | null;
  lastAt: string | null;
  busiestHour: number | null;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest ? `${h}h ${rest}min` : `${h}h`;
}

/** "Instagram" or, when the phone did not send a label, the last meaningful part of the package. */
export function appName(row: { package: string; app_label: string | null }): string {
  if (row.app_label) return row.app_label;
  const parts = row.package.split(".").filter(Boolean);
  const last = parts[parts.length - 1] ?? row.package;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/**
 * Turn stored sessions into the shape a sentence needs. Pure, so the rules are testable without a phone.
 *
 * The hours are bucketed by the clock time in the session's own timestamp: if the phone reports local
 * times, this is his day; the code does not pretend to know his timezone beyond what the phone sent.
 */
export function summariseUsage(
  rows: UsageRow[],
  day: string,
  opts: { timeZone?: string } = {}
): UsageSummary {
  const timeZone = opts.timeZone ?? configuredTimeZone();
  const byPackage = new Map<string, UsageAppTotal>();
  const byHour = new Array(24).fill(0) as number[];
  // A PACKAGE CAN ARRIVE NAMED TWICE, AND TWO PACKAGES CAN WEAR THE SAME NAME — both seen in his first
  // real data (2026-10-05): one package showed up as "Android" in an early upload and by its real name
  // later, and two different system packages both read "Android" in the same summary. The label is
  // whatever the phone said at that moment, so it is treated as evidence rather than as a name: the newest
  // non-null label per package wins, and colliding names get disambiguated below.
  const latestLabel = new Map<string, { at: string; label: string }>();
  let totalSeconds = 0;
  let firstAt: string | null = null;
  let lastAt: string | null = null;

  for (const row of rows) {
    const seconds = Math.max(0, row.duration_seconds ?? 0);
    totalSeconds += seconds;

    const key = row.package;
    const existing = byPackage.get(key);
    if (existing) {
      existing.seconds += seconds;
      existing.sessions += 1;
    } else {
      byPackage.set(key, { package: key, label: appName(row), seconds, sessions: 1 });
    }

    if (row.app_label) {
      const prev = latestLabel.get(key);
      if (!prev || row.started_at >= prev.at) latestLabel.set(key, { at: row.started_at, label: row.app_label });
    }

    const startMs = Date.parse(row.started_at);
    if (Number.isFinite(startMs)) {
      // HIS hour, from the phone's own offset when it sent one (migration 0046).
      const hour = hourOfDay(startMs, row.tz_offset_minutes, timeZone);
      if (hour !== null) byHour[hour] += seconds;
      if (!firstAt || startMs < Date.parse(firstAt)) firstAt = row.started_at;
      const endIso = row.ended_at ?? row.started_at;
      const endMs = Date.parse(endIso);
      if (!lastAt || (Number.isFinite(endMs) && endMs > Date.parse(lastAt))) lastAt = endIso;
    }
  }

  const apps = [...byPackage.values()].sort((a, b) =>
    b.seconds !== a.seconds ? b.seconds - a.seconds : a.label.localeCompare(b.label)
  );

  // The newest label the phone gave for that package, when it ever gave one.
  for (const app of apps) {
    const best = latestLabel.get(app.package);
    if (best) app.label = best.label;
  }

  // AND WHEN TWO APPS SHARE A NAME, SAY WHICH IS WHICH. Two identical rows reading "Android 7 min" and
  // "Android 3 min" look like a bug in the summary and teach nothing; the package's own last segment is
  // enough to tell them apart without turning the line into a package list.
  const labelCounts = new Map<string, number>();
  for (const app of apps) labelCounts.set(app.label, (labelCounts.get(app.label) ?? 0) + 1);
  for (const app of apps) {
    if ((labelCounts.get(app.label) ?? 0) > 1) {
      const segment = app.package.split(".").filter(Boolean).pop() ?? app.package;
      app.label = `${app.label} (${segment})`;
    }
  }

  let busiestHour: number | null = null;
  for (let h = 0; h < 24; h++) {
    if (byHour[h] > 0 && (busiestHour === null || byHour[h] > byHour[busiestHour])) busiestHour = h;
  }

  return { day, totalSeconds, sessions: rows.length, apps, byHour, firstAt, lastAt, busiestHour };
}

/** Read a day's worth of sessions and summarise them. `day` defaults to the app's own logical day. */
export async function getUsageSummary(day?: string): Promise<UsageSummary> {
  const target = isDayString(day) ? day : logicalDay();
  const db = createServiceClient();
  const { data, error } = await db
    .from("app_usage_sessions")
    .select("package,app_label,started_at,ended_at,duration_seconds,tz_offset_minutes,day")
    .eq("day", target)
    .order("started_at", { ascending: true })
    .limit(2000);
  if (error) throw new Error(error.message);
  return summariseUsage((data ?? []) as UsageRow[], target);
}

function clockLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/**
 * The summary as sentences — what the assistant reads out and what the endpoint returns as text.
 *
 * It says "top apps are what took the most time" rather than "your most used apps", because a session
 * length is foreground time, not attention: a video playing while he cooks is in here too. The honest
 * frame is the one that will not embarrass either of us later.
 */
export function formatUsageSummary(summary: UsageSummary): string {
  if (summary.sessions === 0) {
    return `No phone usage recorded for ${summary.day}.`;
  }

  const fmt = (iso: string) =>
    new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" });

  // THE FIRST LINE STATES WHAT IT COVERS, and that is not decoration. The first real summary read
  // "2026-10-05: 25 min of screen time across 35 session(s)" — a sentence that sounds like a whole day and
  // was in fact the 62 minutes since the app was installed that evening. The number was right and the claim
  // was false, which is the failure mode this whole project keeps running into: a figure that does not say
  // what it excludes. Recorded-from and recorded-to remove the ambiguity in six words.
  const window =
    summary.firstAt && summary.lastAt
      ? `, recorded from ${fmt(summary.firstAt)} to ${fmt(summary.lastAt)}`
      : "";

  const lines: string[] = [
    `${summary.day}: ${formatDuration(summary.totalSeconds)} of screen time across ${summary.sessions} session(s)${window}.`,
  ];

  const top = summary.apps.slice(0, 5);
  lines.push(
    `Top apps (most foreground time): ${top
      .map((a) => `${a.label} ${formatDuration(a.seconds)}`)
      .join(", ")}.`
  );
  if (summary.busiestHour !== null) {
    lines.push(
      `Busiest hour ${clockLabel(summary.busiestHour)} (${formatDuration(summary.byHour[summary.busiestHour])}), his local time.`
    );
  }
  return lines.join(" ");
}
