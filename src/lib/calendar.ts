import { getCalendarClient } from './google-auth'

const TZ = 'Europe/Vienna'

export type CalEvent = {
  id: string
  title: string
  start: string | null
  end: string | null
  allDay: boolean
  location: string | null
  description: string | null
  htmlLink: string | null
}

function mapEvent(e: {
  id?: string | null
  summary?: string | null
  start?: { dateTime?: string | null; date?: string | null } | null
  end?: { dateTime?: string | null; date?: string | null } | null
  location?: string | null
  description?: string | null
  htmlLink?: string | null
}): CalEvent {
  return {
    id: e.id ?? '',
    title: e.summary ?? '(no title)',
    start: e.start?.dateTime ?? e.start?.date ?? null,
    end: e.end?.dateTime ?? e.end?.date ?? null,
    allDay: !e.start?.dateTime,
    location: e.location ?? null,
    description: e.description ?? null,
    htmlLink: e.htmlLink ?? null,
  }
}

/**
 * Do two event titles name the SAME appointment?
 *
 * Pure and deliberately blunt: lowercased, punctuation and filler words dropped, then a substring
 * test either way. "Hausarzt anrufen", "Hausarzt-Termin" and "beim Hausarzt anrufen" are one
 * appointment to a human, and the calendar is where that costs him real time — on 2026-09-29 he had
 * to say out loud: "Bitte sag diese anderen Hausarzttermine ab, hier am Mittwoch und am Donnerstag,
 * weg aus meinem Kalender."
 */
/** Words that say how an appointment is worded, not what it is about. */
const TITLE_FILLER = new Set([
  "termin",
  "anrufen",
  "der",
  "die",
  "das",
  "und",
  "mit",
  "bei",
  "zum",
  "zur",
  "the",
  "and",
  "for",
  "about",
]);

/** The HEAD of a title: its first meaningful word, lowercased. "Beim Hausarzt anrufen" → "hausarzt". */
function titleHead(s: string): string {
  const words = s
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  // Four characters cannot identify an appointment ("dani", "beim", "songs") and matching on them
  // would collide unrelated events, so the head has to be substantial.
  return words.find((w) => w.length >= 5 && !TITLE_FILLER.has(w)) ?? "";
}

/**
 * Do two event titles name the SAME appointment?
 *
 * The HEAD is what matters: "Hausarzt anrufen", "Hausarzt-Termin" and "Beim Hausarzt anrufen" are one
 * appointment to a human, and the calendar is where that costs him real time — on 2026-09-29 he had
 * to say out loud: "Bitte sag diese anderen Hausarzttermine ab, hier am Mittwoch und am Donnerstag,
 * weg aus meinem Kalender."
 *
 * Deliberately NOT "any shared word": "Dani mischen" and "Kilian Songs mischen" share a verb and are
 * different evenings. The head of each has to agree (prefix-wise, so "hausarzt"/"hausarzttermin"
 * still match).
 */
export function titlesLookSame(a: string, b: string): boolean {
  const x = titleHead(a);
  const y = titleHead(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(y) || y.startsWith(x);
}

/** The first upcoming event whose title names the same appointment, if any. */
export function findExistingSameTitle(events: CalEvent[], title: string): CalEvent | null {
  return events.find((e) => titlesLookSame(e.title, title)) ?? null;
}

/** Upcoming events from now, default next 7 days, max 20. */
export async function listUpcomingEvents(opts?: {
  daysAhead?: number
  maxResults?: number
  calendarId?: string
}): Promise<CalEvent[]> {
  const calendar = await getCalendarClient()
  const now = new Date()
  const timeMax = new Date(now)
  timeMax.setDate(timeMax.getDate() + (opts?.daysAhead ?? 7))

  const res = await calendar.events.list({
    calendarId: opts?.calendarId ?? 'primary',
    timeMin: now.toISOString(),
    timeMax: timeMax.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: opts?.maxResults ?? 20,
  })

  return (res.data.items ?? []).map(mapEvent)
}

/** Create an event. Times = ISO strings (with offset) or 'YYYY-MM-DD' for all-day. */
export async function createEvent(input: {
  title: string
  start: string
  end: string
  allDay?: boolean
  location?: string
  description?: string
  calendarId?: string
}): Promise<CalEvent> {
  const calendar = await getCalendarClient()

  const startObj = input.allDay ? { date: input.start } : { dateTime: input.start, timeZone: TZ }
  const endObj = input.allDay ? { date: input.end } : { dateTime: input.end, timeZone: TZ }

  const res = await calendar.events.insert({
    calendarId: input.calendarId ?? 'primary',
    requestBody: {
      summary: input.title,
      location: input.location,
      description: input.description,
      start: startObj,
      end: endObj,
    },
  })

  return mapEvent(res.data)
}

/** Patch an existing event. Only provided fields change. */
export async function updateEvent(input: {
  eventId: string
  title?: string
  start?: string
  end?: string
  allDay?: boolean
  location?: string
  description?: string
  calendarId?: string
}): Promise<CalEvent> {
  const calendar = await getCalendarClient()

  const body: Record<string, unknown> = {}
  if (input.title !== undefined) body.summary = input.title
  if (input.location !== undefined) body.location = input.location
  if (input.description !== undefined) body.description = input.description
  if (input.start !== undefined) {
    body.start = input.allDay ? { date: input.start } : { dateTime: input.start, timeZone: TZ }
  }
  if (input.end !== undefined) {
    body.end = input.allDay ? { date: input.end } : { dateTime: input.end, timeZone: TZ }
  }

  const res = await calendar.events.patch({
    calendarId: input.calendarId ?? 'primary',
    eventId: input.eventId,
    requestBody: body,
  })

  return mapEvent(res.data)
}

/** Delete an event. */
export async function deleteEvent(eventId: string, calendarId = 'primary'): Promise<void> {
  const calendar = await getCalendarClient()
  await calendar.events.delete({ calendarId, eventId })
}

/**
 * The events in a DATE RANGE (inclusive), for the calendar tab's window.
 *
 * `listUpcomingEvents` only knows "from now, N days ahead", which cannot draw a month grid — a grid
 * needs the days BEFORE today in the visible month too. The range is given in local days and widened to
 * the whole day on both ends, so an event at 23:00 on the last day is still included.
 */
export async function listEventsInRange(
  from: string,
  to: string,
  maxResults = 250
): Promise<CalEvent[]> {
  const calendar = await getCalendarClient()
  const res = await calendar.events.list({
    calendarId: 'primary',
    timeMin: new Date(`${from}T00:00:00`).toISOString(),
    timeMax: new Date(`${to}T23:59:59`).toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults,
  })
  return (res.data.items ?? []).map(mapEvent)
}
