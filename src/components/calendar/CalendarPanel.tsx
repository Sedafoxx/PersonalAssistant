"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  OPTION_KINDS,
  optionTimeLabel,
  type EventOption,
  type OptionKind,
  type OptionStatus,
} from "@/lib/options";
import { WeekView } from "./WeekView";

// THE CALENDAR TAB — built from his note of 2026-10-10 ("App-Idee: Event-Tab mit Poster-Analyse").
//
// The idea in his words: options are "MÖGLICHKEITEN", not appointments — "So verstopfen unverbindliche
// Ideen nicht den Kalender." So the ONE thing this screen must never do is make an option look like a
// booking. That is why the two are rendered differently on purpose:
//   * an APPOINTMENT is a filled chip — a commitment, something he has already agreed to;
//   * an OPTION is a dashed, dimmer chip with a small "Option" marker — an invitation he has not taken up.
// A month grid, because "sollte ich am Samstag dahin?" is a question about a week, not about a list.

interface CalEvent {
  id: string;
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location: string | null;
  htmlLink: string | null;
}

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const MONTHS = [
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

const STATUS_LABEL: Record<OptionStatus, string> = {
  idea: "Idee",
  planned: "Geplant",
  attended: "War dort",
  skipped: "Ausgelassen",
};

const KIND_LABEL: Record<OptionKind, string> = {
  concert: "Konzert",
  market: "Markt",
  talk: "Vortrag",
  exhibition: "Ausstellung",
  sport: "Sport",
  food: "Essen",
  meetup: "Treffen",
  other: "Event",
};

// --- local date helpers (the app's day is a local day; see lib/dates) --------

function iso(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function monthFirst(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** Monday of the week the 1st falls in — the grid always starts on a Monday, like a paper calendar. */
function gridStart(first: Date): Date {
  const offset = (first.getDay() + 6) % 7; // Mon=0 … Sun=6
  return addDays(first, -offset);
}

/** Which app-day an event falls on. All-day events already carry a plain date. */
function eventDay(e: CalEvent): string | null {
  if (!e.start) return null;
  if (e.allDay) return e.start.slice(0, 10);
  const d = new Date(e.start);
  return Number.isNaN(d.getTime()) ? null : iso(d);
}

function eventTime(e: CalEvent): string {
  if (e.allDay || !e.start) return "ganztags";
  const d = new Date(e.start);
  return Number.isNaN(d.getTime())
    ? ""
    : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function CalendarPanel() {
  // THE WEEK IS THE DEFAULT (2026-10-14). His ask was explicit — "i actually want a week view Monday to
  // Sunday. Not like it is today" — so the tab opens on the week and the month is one tap away, rather than
  // the other way round. The month grid below is untouched: it works, and a rewrite would have risked it.
  const [view, setView] = useState<"week" | "month">("week");
  const [cursor, setCursor] = useState<Date>(() => monthFirst(new Date()));
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [options, setOptions] = useState<EventOption[]>([]);
  const [connected, setConnected] = useState(true);
  const [selected, setSelected] = useState<string>(() => iso(new Date()));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({ title: "", day: "", time: "", location: "", kind: "other" });
  const [adding, setAdding] = useState(false);

  const days = useMemo(() => {
    const start = gridStart(cursor);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [cursor]);

  const from = iso(days[0]);
  const to = iso(days[41]);

  // ONLY THE NEWEST RANGE MAY PAINT (2026-11-02). Same class as the week view: moving the month twice quickly
  // starts two requests, and whichever RESOLVES last wins — so the older range can land on top of the newer one.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const [cal, opts] = await Promise.all([
        fetch(`/api/calendar?from=${from}&to=${to}`).then((r) => r.json()),
        fetch(`/api/options?from=${from}&to=${to}`).then((r) => r.json()),
      ]);
      if (seq !== loadSeq.current) return; // a newer month was asked for — this answer is history
      setEvents((cal?.events ?? []) as CalEvent[]);
      setConnected(cal?.connected !== false);
      setOptions((opts?.options ?? []) as EventOption[]);
    } catch (err) {
      if (seq === loadSeq.current) setError((err as Error).message);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  // Indexed by day, so each cell and the day panel do one lookup instead of a filter per render.
  const eventsByDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    for (const e of events) {
      const d = eventDay(e);
      if (!d) continue;
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return m;
  }, [events]);

  const optionsByDay = useMemo(() => {
    const m = new Map<string, EventOption[]>();
    for (const o of options) m.set(o.day, [...(m.get(o.day) ?? []), o]);
    return m;
  }, [options]);

  const today = iso(new Date());

  async function addOption() {
    if (!form.title.trim()) return;
    try {
      const res = await fetch("/api/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title,
          day: form.day || selected,
          start_time: form.time || null,
          location: form.location || null,
          kind: form.kind,
        }),
      });
      if (!res.ok) throw new Error((await res.json())?.error ?? "konnte nicht angelegt werden");
      setForm({ title: "", day: "", time: "", location: "", kind: "other" });
      setAdding(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function setStatus(o: EventOption, status: OptionStatus) {
    await fetch("/api/options", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: o.id, status }),
    }).catch(() => null);
    await load();
  }

  async function remove(o: EventOption) {
    await fetch(`/api/options?id=${o.id}`, { method: "DELETE" }).catch(() => null);
    await load();
  }

  const dayEvents = eventsByDay.get(selected) ?? [];
  const dayOptions = optionsByDay.get(selected) ?? [];

  if (view === "week") {
    return <WeekView onSwitchToMonth={() => setView("month")} onChanged={() => void load()} />;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Month header */}
      <div className="flex items-center gap-2 border-b-[3px] border-black px-3 py-2">
        <button
          className="dg-btn dg-btn-quiet h-8 w-8"
          onClick={() => setCursor(monthFirst(addDays(cursor, -1)))}
          aria-label="voriger Monat"
        >
          ‹
        </button>
        <span className="dg-title dg-outline text-[11px] text-dg-lime">
          {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}
        </span>
        <button
          className="dg-btn dg-btn-quiet h-8 w-8"
          onClick={() => setCursor(monthFirst(addDays(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1), 0)))}
          aria-label="nächster Monat"
        >
          ›
        </button>
        <button className="dg-btn dg-btn-quiet ml-1 h-8 px-2 text-[9px]" onClick={() => { setCursor(monthFirst(new Date())); setSelected(today); }}>
          Heute
        </button>
        <button className="dg-btn dg-btn-quiet h-8 px-2 text-[9px]" onClick={() => setView("week")}>
          Woche
        </button>
        <button className="dg-btn dg-btn-lime ml-auto h-8 px-2 text-[9px]" onClick={() => setAdding((a) => !a)}>
          + Option
        </button>
      </div>

      {(!connected || error) && (
        <div className="border-b border-dg-ink px-3 py-1.5 text-[10px] text-dg-bevel">
          {error
            ? `Fehler: ${error}`
            : "Google Kalender ist nicht verbunden — Optionen funktionieren trotzdem."}
        </div>
      )}

      {/* Add form — an option is a possibility, so it needs very little: a name and a day. */}
      {adding && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-dg-ink px-3 py-2">
          <input
            className="dg-input min-w-[10rem] flex-1 px-2 py-1 text-[11px]"
            placeholder="Event (z.B. Flohmarkt Karlsplatz)"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <input
            type="date"
            className="dg-input px-2 py-1 text-[11px]"
            value={form.day || selected}
            onChange={(e) => setForm({ ...form, day: e.target.value })}
          />
          <input
            type="time"
            className="dg-input px-2 py-1 text-[11px]"
            value={form.time}
            onChange={(e) => setForm({ ...form, time: e.target.value })}
          />
          <input
            className="dg-input min-w-[8rem] px-2 py-1 text-[11px]"
            placeholder="Ort (optional)"
            value={form.location}
            onChange={(e) => setForm({ ...form, location: e.target.value })}
          />
          <select
            className="dg-input px-2 py-1 text-[11px]"
            value={form.kind}
            onChange={(e) => setForm({ ...form, kind: e.target.value })}
          >
            {OPTION_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <button className="dg-btn dg-btn-lime h-8 px-2 text-[9px]" onClick={addOption}>
            Anlegen
          </button>
        </div>
      )}

      {/* Grid */}
      <div className="min-h-0 flex-1 overflow-auto p-2">
        <div className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map((w) => (
            <div key={w} className="pb-1 text-center text-[9px] uppercase tracking-wide text-dg-bevel">
              {w}
            </div>
          ))}
          {days.map((d) => {
            const key = iso(d);
            const inMonth = d.getMonth() === cursor.getMonth();
            const evs = eventsByDay.get(key) ?? [];
            const opts = optionsByDay.get(key) ?? [];
            const isToday = key === today;
            const isSel = key === selected;
            const shown = [...evs.map((e) => ({ kind: "event" as const, e })), ...opts.map((o) => ({ kind: "option" as const, o }))];
            return (
              <button
                key={key}
                onClick={() => setSelected(key)}
                className={`min-h-[74px] rounded-sm border p-1 text-left align-top ${
                  isSel ? "border-dg-lime" : "border-dg-ink"
                } ${inMonth ? "bg-dg-panel" : "bg-dg-ink/40 opacity-60"}`}
              >
                <div className={`mb-1 flex items-center gap-1 text-[9px] ${isToday ? "text-dg-lime" : "text-dg-bevel"}`}>
                  <span className={isToday ? "dg-title" : ""}>{d.getDate()}</span>
                  {isToday && <span className="text-[8px]">heute</span>}
                </div>
                <div className="flex flex-col gap-0.5">
                  {shown.slice(0, 3).map((row, i) =>
                    row.kind === "event" ? (
                      <span key={`e${i}`} className="truncate bg-dg-green/25 px-1 text-[9px] text-white">
                        {row.e.title}
                      </span>
                    ) : (
                      <span key={`o${i}`} className="truncate border border-dashed border-dg-lime/60 px-1 text-[9px] text-dg-lime/90">
                        {row.o.title}
                      </span>
                    )
                  )}
                  {shown.length > 3 && <span className="text-[8px] text-dg-bevel">+{shown.length - 3}</span>}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected day */}
      <div className="max-h-[42%] overflow-auto border-t-[3px] border-black px-3 py-2">
        <div className="mb-1 flex items-center gap-2">
          <span className="dg-title dg-outline text-[10px] text-white">{selected}</span>
          {loading && <span className="text-[9px] text-dg-bevel">lädt…</span>}
        </div>

        {dayEvents.length === 0 && dayOptions.length === 0 && (
          <p className="text-[10px] text-dg-bevel">Nichts an diesem Tag.</p>
        )}

        {dayEvents.map((e) => (
          <div key={e.id} className="mb-1 flex items-center gap-2 text-[11px]">
            <span className="w-12 flex-shrink-0 text-dg-bevel">{eventTime(e)}</span>
            <span className="flex-1 truncate">{e.title}</span>
            {e.location && <span className="truncate text-[9px] text-dg-bevel">{e.location}</span>}
          </div>
        ))}

        {dayOptions.map((o) => (
          <div key={o.id} className="mb-1 border border-dashed border-dg-lime/50 px-2 py-1">
            <div className="flex items-center gap-2 text-[11px]">
              <span className="w-12 flex-shrink-0 text-dg-bevel">{optionTimeLabel(o) || "—"}</span>
              <span className="flex-1 truncate text-dg-lime">{o.title}</span>
              <span className="text-[9px] text-dg-bevel">
                Option · {KIND_LABEL[o.kind]} · {STATUS_LABEL[o.status]}
              </span>
            </div>
            {(o.location || o.note) && (
              <div className="mt-0.5 truncate text-[9px] text-dg-bevel">
                {o.location}
                {o.location && o.note ? " · " : ""}
                {o.note}
              </div>
            )}
            <div className="mt-1 flex gap-1.5">
              <button className="dg-btn dg-btn-quiet px-1.5 py-0.5 text-[8px]" onClick={() => setStatus(o, "planned")}>
                merk ich mir
              </button>
              <button className="dg-btn dg-btn-quiet px-1.5 py-0.5 text-[8px]" onClick={() => setStatus(o, "skipped")}>
                nicht mehr
              </button>
              <button className="dg-btn dg-btn-quiet px-1.5 py-0.5 text-[8px]" onClick={() => remove(o)}>
                löschen
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
