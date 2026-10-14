"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { OPTION_KINDS, type OptionKind } from "@/lib/options";
import { type Slot, type SlotKind, type WeekWindow } from "@/lib/week";

// THE WEEK VIEW — his ask of 2026-10-14: "in the calendar i actually want a week view Monday to Sunday. Not
// like it is today. and i wanna be able to add items like slots via click and then a dialog box appears like
// in google cal ... and then i can insert reminders and todos and options or like optional events".
//
// TWO THINGS DECIDE WHETHER THIS SCREEN IS TRUSTWORTHY, and both are visual:
//
//   1. AN OPTION MUST NEVER LOOK LIKE AN APPOINTMENT. That rule predates this screen (his note of
//      2026-10-10: "So verstopfen unverbindliche Ideen nicht den Kalender") and it is kept here in PIXELS,
//      not in words: an appointment is a filled block, a todo is an outlined one, a reminder carries a bell,
//      and an option is dashed and dimmer. Nobody has to read a label to tell them apart.
//   2. THE COLUMNS HAVE TO FIT A PHONE. He reads this on a phone, so the seven days share the width rather
//      than scrolling sideways: no fixed column width, `minmax(0,1fr)` everywhere, truncated titles, 9px
//      labels. A week that needs horizontal scrolling is a week he will not look at.
//
// The click-target is the SLOT, not the day: clicking 15:00 in Thursday's column opens the dialog prefilled
// with Thursday 15:00. That is the whole interaction, and it is why the grid is made of half-hour rows.

const DAY_ABBR = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const START_HOUR = 6;
const END_HOUR = 23;
const ROW_MINUTES = 30;
const ROW_H = 24; // px per half hour — compact enough for 17 hours to fit a phone screen with scrolling
const ROWS = ((END_HOUR - START_HOUR) * 60) / ROW_MINUTES;

const KIND_LABEL: Record<SlotKind, string> = {
  event: "Termin",
  todo: "Todo",
  reminder: "Erinnerung",
  option: "Option",
};

const STATUS_LABEL: Record<string, string> = {
  idea: "Idee",
  planned: "Geplant",
  attended: "War dort",
  skipped: "Ausgelassen",
};

/** "15:30" → minutes since midnight; "" → null. */
function minutes(time: string | null): number | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function clock(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function dayNumber(day: string): string {
  return day.slice(8, 10);
}

function shortDate(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
}

/** How a block is drawn. Colour AND shape, because colour alone fails on a phone in sunlight. */
function blockClass(slot: Slot): string {
  const base = "absolute left-0 right-[1px] z-10 overflow-hidden rounded-[2px] px-1 py-[1px] text-[9px] leading-[11px] cursor-pointer";
  if (slot.finished) return `${base} opacity-45 line-through`;
  switch (slot.kind) {
    case "event":
      return `${base} bg-dg-lime text-black font-medium`;
    case "todo":
      return `${base} border-[1.5px] border-dg-green text-white`;
    case "reminder":
      return `${base} border border-dg-gold text-dg-gold`;
    case "option":
      return `${base} border border-dashed border-dg-bevel text-dg-bevel`;
  }
}

interface DialogState {
  mode: "new" | "edit";
  kind: SlotKind;
  id?: string;
  wasKind?: SlotKind;
  wasId?: string;
  title: string;
  day: string;
  start: string;
  end: string;
  note: string;
  optionKind: OptionKind;
  status: string;
}

export function WeekView({
  onSwitchToMonth,
  onChanged,
}: {
  onSwitchToMonth: () => void;
  /** So the month grid and the Today tab know something moved while this view was open. */
  onChanged?: () => void;
}) {
  const [monday, setMonday] = useState<string>("");
  const [week, setWeek] = useState<WeekWindow | null>(null);
  /** The seven days, sent by the route (the server owns the week arithmetic — see load below). */
  const [days, setDays] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [saving, setSaving] = useState(false);

  const today = useMemo(() => {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/week${monday ? `?monday=${monday}` : ""}`);
      const data = (await res.json()) as WeekWindow & { days?: string[]; monday?: string; error?: string };
      if (data.error) throw new Error(data.error);
      setWeek(data);
      setDays(data.days ?? []);
      // The server owns "which Monday", so the first load learns it from the answer (the client never
      // recomputes week arithmetic in a second place).
      if (data.monday) setMonday(data.monday);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [monday]);

  useEffect(() => {
    void load();
  }, [load]);

  const slots = week?.slots ?? [];

  const byDay = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const slot of slots) map.set(slot.day, [...(map.get(slot.day) ?? []), slot]);
    return map;
  }, [slots]);

  const thisWeek = days.includes(today);

  function moveWeek(delta: number) {
    const anchor = monday || today;
    const d = new Date(`${anchor}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta * 7);
    setMonday(d.toISOString().slice(0, 10));
  }

  function openNew(day: string, startMinutes: number) {
    setDialog({
      mode: "new",
      kind: "event",
      title: "",
      day,
      start: clock(startMinutes),
      end: clock(Math.min(startMinutes + 60, END_HOUR * 60)),
      note: "",
      optionKind: "other",
      status: "idea",
    });
  }

  function openEdit(slot: Slot) {
    setDialog({
      mode: "edit",
      kind: slot.kind,
      id: slot.id,
      wasKind: slot.kind,
      wasId: slot.id,
      title: slot.title,
      day: slot.day,
      start: slot.start ?? "09:00",
      end: slot.end ?? "",
      note: slot.meta.note ?? "",
      optionKind: (slot.meta.optionKind as OptionKind) ?? "other",
      status: slot.meta.optionStatus ?? "idea",
    });
  }

  async function save() {
    if (!dialog || !dialog.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const body = {
        kind: dialog.kind,
        title: dialog.title.trim(),
        day: dialog.day,
        start: dialog.kind === "reminder" ? dialog.start : dialog.start || null,
        end: dialog.kind === "event" || dialog.kind === "option" ? dialog.end || null : null,
        note: dialog.note || null,
        optionKind: dialog.kind === "option" ? dialog.optionKind : undefined,
        status: dialog.kind === "option" ? dialog.status : undefined,
        ...(dialog.mode === "edit" ? { id: dialog.id, wasKind: dialog.wasKind, wasId: dialog.wasId } : {}),
      };
      const res = await fetch("/api/slot", {
        method: dialog.mode === "edit" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "konnte nicht speichern");
      setDialog(null);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!dialog?.id || !dialog.kind) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/slot?kind=${dialog.kind}&id=${dialog.id}`, { method: "DELETE" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "konnte nicht löschen");
      setDialog(null);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const rangeLabel = days.length === 7 ? `${shortDate(days[0])} – ${shortDate(days[6])}` : "diese Woche";

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* ---- the week header: navigation, today, the view switch ---- */}
      <div className="flex items-center gap-1 border-b-[3px] border-black px-2 py-2">
        <button className="dg-btn dg-btn-quiet h-8 w-7 text-[11px]" onClick={() => moveWeek(-1)} aria-label="vorige Woche">
          ‹
        </button>
        <button className="dg-btn dg-btn-quiet h-8 w-7 text-[11px]" onClick={() => moveWeek(1)} aria-label="nächste Woche">
          ›
        </button>
        <button
          className="dg-btn dg-btn-quiet ml-1 h-8 px-2 text-[9px]"
          onClick={() => setMonday(today)}
          disabled={thisWeek}
        >
          Heute
        </button>
        <span className="dg-title dg-outline ml-1 truncate text-[10px] text-dg-lime">{rangeLabel}</span>
        <button className="dg-btn dg-btn-quiet ml-auto h-8 px-2 text-[9px]" onClick={onSwitchToMonth}>
          Monat
        </button>
      </div>

      {(error || week?.connected === false || loading) && (
        <div className="border-b border-dg-ink px-3 py-1.5 text-[10px] text-dg-bevel">
          {error
            ? error
            : week?.connected === false
              ? `Google ist nicht verbunden — Termine fehlen, Todos, Erinnerungen und Optionen stehen. (${week.reason ?? ""})`
              : "lädt…"}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {/* ---- the day header: seven narrow columns, Monday first ---- */}
        <div className="sticky top-0 z-20 grid grid-cols-[30px_repeat(7,minmax(0,1fr))] border-b border-dg-ink bg-black/95">
          <div />
          {days.map((day, i) => (
            <button
              key={day}
              className={`border-l border-dg-ink/60 px-0.5 py-1 text-center text-[9px] ${
                day === today ? "bg-dg-lime/15 text-dg-lime" : "text-dg-bevel"
              }`}
              onClick={() => openNew(day, 9 * 60)}
              title={`${day}: 09:00 anlegen`}
            >
              <span className="block leading-[11px]">{DAY_ABBR[i]}</span>
              <span className="block text-[10px] leading-[12px]">{dayNumber(day)}</span>
            </button>
          ))}
        </div>

        {/* ---- all-day blocks: an appointment with no clock, an untimed todo ---- */}
        <div className="grid grid-cols-[30px_repeat(7,minmax(0,1fr))] border-b border-dg-ink/60">
          <div className="px-0.5 text-right text-[8px] leading-[16px] text-dg-bevel-dark">ganz</div>
          {days.map((day) => (
            <div key={day} className="border-l border-dg-ink/60 px-[1px] py-[1px]">
              {(byDay.get(day) ?? [])
                .filter((s) => s.allDay)
                .map((s) => (
                  <div
                    key={s.id}
                    className={`mb-[1px] truncate rounded-[2px] px-1 text-[9px] leading-[13px] ${
                      s.kind === "option"
                        ? "border border-dashed border-dg-bevel text-dg-bevel"
                        : s.kind === "event"
                          ? "bg-dg-lime text-black"
                          : "border-[1.5px] border-dg-green text-white"
                    } ${s.finished ? "opacity-45 line-through" : ""}`}
                    onClick={() => openEdit(s)}
                  >
                    {s.title}
                  </div>
                ))}
            </div>
          ))}
        </div>

        {/* ---- the time grid ---- */}
        <div className="grid grid-cols-[30px_repeat(7,minmax(0,1fr))]" style={{ height: ROWS * ROW_H }}>
          {/* hour labels */}
          <div className="relative">
            {Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i).map((h) => (
              <div
                key={h}
                className="absolute right-[2px] text-[8px] text-dg-bevel-dark"
                style={{ top: ((h - START_HOUR) * 60 * ROW_H) / ROW_MINUTES - 4 }}
              >
                {h}
              </div>
            ))}
          </div>

          {days.map((day) => {
            const timed = (byDay.get(day) ?? []).filter((s) => !s.allDay);
            return (
              <div key={day} className="relative border-l border-dg-ink/60">
                {/* the click targets: one per half hour */}
                {Array.from({ length: ROWS }, (_, r) => {
                  const minutesAt = START_HOUR * 60 + r * ROW_MINUTES;
                  return (
                    <div
                      key={r}
                      className={`cursor-pointer hover:bg-white/5 ${
                        minutesAt % 60 === 0 ? "border-t border-dg-ink/60" : "border-t border-dg-ink/20"
                      }`}
                      style={{ height: ROW_H }}
                      onClick={() => openNew(day, minutesAt)}
                    />
                  );
                })}

                {/* the blocks */}
                {timed.map((slot) => {
                  const startMin = minutes(slot.start) ?? START_HOUR * 60;
                  const endMin = minutes(slot.end) ?? startMin + 30;
                  const top = ((startMin - START_HOUR * 60) / ROW_MINUTES) * ROW_H;
                  const height = Math.max(ROW_H - 2, ((endMin - startMin) / ROW_MINUTES) * ROW_H - 2);
                  return (
                    <div
                      key={slot.id}
                      className={blockClass(slot)}
                      style={{ top: Math.max(0, top), height }}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit(slot);
                      }}
                      title={`${slot.start ?? ""} ${slot.title} (${KIND_LABEL[slot.kind]})`}
                    >
                      {slot.kind === "reminder" ? "🔔 " : ""}
                      <span className="font-medium">{slot.start ?? ""}</span> {slot.title}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {dialog && (
        <div className="absolute inset-0 z-40 flex items-end bg-black/60 p-2 sm:items-center sm:justify-center">
          <div className="max-h-[85vh] w-full overflow-auto border-[3px] border-black bg-dg-ink p-3 sm:max-w-md">
            <div className="mb-2 flex items-center justify-between">
              <span className="dg-title dg-outline text-[11px] text-dg-lime">
                {dialog.mode === "new" ? "Neuer Eintrag" : "Eintrag ändern"}
              </span>
              <button className="dg-btn dg-btn-quiet h-7 px-2 text-[10px]" onClick={() => setDialog(null)}>
                ✕
              </button>
            </div>

            {/* WHAT it is — the four kinds, and the shape of the block follows immediately */}
            <div className="mb-2 grid grid-cols-4 gap-1">
              {(Object.keys(KIND_LABEL) as SlotKind[]).map((kind) => (
                <button
                  key={kind}
                  className={`dg-btn h-8 px-1 text-[9px] ${dialog.kind === kind ? "dg-btn-lime" : "dg-btn-quiet"}`}
                  onClick={() =>
                    setDialog((d) =>
                      d
                        ? {
                            ...d,
                            kind,
                            end: kind === "reminder" ? "" : d.end,
                          }
                        : d
                    )
                  }
                >
                  {KIND_LABEL[kind]}
                </button>
              ))}
            </div>

            <input
              autoFocus
              className="mb-2 w-full border border-dg-bevel-dark bg-black px-2 py-1.5 text-[12px] text-white"
              placeholder={dialog.kind === "reminder" ? "Woran erinnern?" : "Titel"}
              value={dialog.title}
              onChange={(e) => setDialog((d) => (d ? { ...d, title: e.target.value } : d))}
              onKeyDown={(e) => {
                if (e.key === "Enter") void save();
              }}
            />

            <div className="mb-2 flex items-center gap-2">
              <input
                type="date"
                className="border border-dg-bevel-dark bg-black px-1 py-1 text-[11px] text-white"
                value={dialog.day}
                onChange={(e) => setDialog((d) => (d ? { ...d, day: e.target.value } : d))}
              />
              <input
                type="time"
                className="border border-dg-bevel-dark bg-black px-1 py-1 text-[11px] text-white"
                value={dialog.start}
                onChange={(e) => setDialog((d) => (d ? { ...d, start: e.target.value } : d))}
              />
              {dialog.kind !== "reminder" && (
                <>
                  <span className="text-[10px] text-dg-bevel">bis</span>
                  <input
                    type="time"
                    className="border border-dg-bevel-dark bg-black px-1 py-1 text-[11px] text-white"
                    value={dialog.end}
                    onChange={(e) => setDialog((d) => (d ? { ...d, end: e.target.value } : d))}
                  />
                </>
              )}
            </div>

            {dialog.kind === "option" && (
              <div className="mb-2 flex items-center gap-2">
                <select
                  className="border border-dg-bevel-dark bg-black px-1 py-1 text-[10px] text-white"
                  value={dialog.optionKind}
                  onChange={(e) => setDialog((d) => (d ? { ...d, optionKind: e.target.value as OptionKind } : d))}
                >
                  {OPTION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <select
                  className="border border-dg-bevel-dark bg-black px-1 py-1 text-[10px] text-white"
                  value={dialog.status}
                  onChange={(e) => setDialog((d) => (d ? { ...d, status: e.target.value } : d))}
                >
                  {Object.keys(STATUS_LABEL).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <textarea
              className="mb-2 w-full border border-dg-bevel-dark bg-black px-2 py-1 text-[11px] text-white"
              rows={2}
              placeholder="Notiz (optional)"
              value={dialog.note}
              onChange={(e) => setDialog((d) => (d ? { ...d, note: e.target.value } : d))}
            />

            <p className="mb-2 text-[9px] leading-[13px] text-dg-bevel-dark">
              {dialog.kind === "event"
                ? "Wird ein echter Termin in deinem Google Kalender."
                : dialog.kind === "todo"
                  ? "Landet als Aufgabe an diesem Tag, mit der Uhrzeit."
                  : dialog.kind === "reminder"
                    ? "Klingelt auf die Minute — als Alarm am Handy, offline."
                    : "Eine Möglichkeit: gestrichelt, sie verpflichtet zu nichts."}
            </p>

            <div className="flex items-center gap-2">
              <button className="dg-btn dg-btn-lime h-9 flex-1 text-[11px]" onClick={() => void save()} disabled={saving || !dialog.title.trim()}>
                {saving ? "speichert…" : "Speichern"}
              </button>
              {dialog.mode === "edit" && (
                <button className="dg-btn dg-btn-quiet h-9 px-3 text-[11px]" onClick={() => void remove()} disabled={saving}>
                  Löschen
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
