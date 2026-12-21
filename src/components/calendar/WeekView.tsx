"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OPTION_KINDS, type OptionKind } from "@/lib/options";
import { type Slot, type SlotKind, type WeekWindow } from "@/lib/week";
import { laneLayout, type Lane } from "@/lib/day-lanes";
import { shiftIsoDay, weekMonday } from "@/lib/dates";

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
// TWO THINGS HE REPORTED ON 2026-12-07, fixed here:
//
//   · "wenn ich scrollen will, verschieb ich manchmal events. normalerweise sollt ich zum verschieben ein event
//     halten und dann erst wirds verschiebbar." — TRUE, and it was a design mistake: `pointerdown` armed a move
//     immediately and the block carried `touch-none`, so a scroll gesture that STARTS on a block could never
//     scroll. Now the touch gesture is: HOLD (260 ms) → armed (a small vibration says so) → the block follows the
//     finger; a swipe before that is a scroll and stays one, because nothing calls preventDefault until armed.
//     The mouse keeps dragging on movement — a mouse cannot scroll a list by dragging.
//   · "ich brauch einen day view weil manchmal gibt es parallele events wo ich dann nix sehe wenn sie übereinander
//     sind." — a naive calendar draws two 18:00 blocks on the same pixels and the second one is invisible. The day
//     view is ONE column at full width, and both views now lay overlapping blocks side by side (lib/day-lanes).
//
// The click-target is the SLOT, not the day: clicking 15:00 in Thursday's column opens the dialog prefilled
// with Thursday 15:00. That is the whole interaction, and it is why the grid is made of half-hour rows.

const DAY_ABBR = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/** "Mo" … "So" for a `YYYY-MM-DD`, so ONE column and SEVEN columns are labelled by the same rule. */
function weekdayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return DAY_ABBR[(d.getUTCDay() + 6) % 7] ?? "";
}

/** Today, as the calendar means it (a local calendar day, not lib/dates' 04:00 logical day). */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const START_HOUR = 6;
const END_HOUR = 23;
const ROW_MINUTES = 30;
const ROW_H = 24; // px per half hour — compact enough for 17 hours to fit a phone screen with scrolling
const ROWS = ((END_HOUR - START_HOUR) * 60) / ROW_MINUTES;
/** How long a finger must stay put on a block before it becomes movable (his report, 2026-12-07). */
const LONG_PRESS_MS = 260;
/** Movement (px) before a touch counts as a SCROLL rather than a hold — comfortably above a shaky thumb. */
const SCROLL_SLOP = 10;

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

/** One gesture in flight. The `from*` and `*Min` fields are the ORIGIN, so every move is computed absolutely
 *  and a dropped frame cannot accumulate drift. */
interface DragState {
  slot: Slot;
  mode: "move" | "resize";
  fromX: number;
  fromY: number;
  startMin: number;
  endMin: number;
  dayIndex: number;
  day: string;
  start: number;
  end: number;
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
  /** Week or ONE day (his ask of 2026-12-07: parallel events must not hide each other). */
  const [view, setView] = useState<"week" | "day">("week");
  /** The day the day-view shows. Its week is what gets requested, so stepping past Sunday loads the next week. */
  const [day, setDay] = useState<string>(() => todayIso());

  // ---- drag and resize (2026-10-14, his "we need drag or resize") ----
  //
  // MOUSE: movement drags. A mouse cannot scroll a list by dragging, so nothing has to be learned.
  //
  // TOUCH: HOLD FIRST (his report of 2026-12-07 — "wenn ich scrollen will, verschieb ich manchmal events.
  // normalerweise sollt ich zum verschieben ein event halten und dann erst wirds verschiebbar"). The touch
  // gesture is handled by native, NON-PASSIVE listeners on the grid (see the effect below), because that is the
  // only way to decide at the moment of movement whether it is a scroll or a move:
  //   · a touch that moves more than SCROLL_SLOP before the hold ends → it is a SCROLL, we do nothing at all and
  //     the browser scrolls the grid natively (nothing was prevented, nothing was captured);
  //   · a touch that stays still for LONG_PRESS_MS → ARMED: the block is faded-in-place with a preview, a short
  //     vibration says "you can move it now", and from then on every touchmove is prevented and drags.
  // The old code armed the move on touchstart AND put `touch-none` on the block, so a scroll that began on a block
  // could never scroll — it moved the appointment instead. That was the bug.
  //
  // TAP: a touch that never moves and never arms opens the dialog, exactly like a mouse click.
  //
  // WHAT CAN BE DRAGGED: anything with a clock — a Termin, Todo, Erinnerung or Option. An all-day block has no
  // time to move, so its dialog owns its day (and its own rule about what an all-day block means).
  const gridRef = useRef<HTMLDivElement | null>(null);
  /** The whole view — the swipe of the week is listened for here, not on the grid (2026-12-21). */
  const rootRef = useRef<HTMLDivElement | null>(null);
  const movedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const dragRef = useRef<DragState | null>(null);
  // WHY THE DRAGGED BLOCK IS NEVER REMOVED FROM THE TREE (2026-10-14, the second attempt):
  //
  // The first version filtered the dragged block out of the list so the preview could stand in its place —
  // and that unmounted the very element holding the pointer capture. The browser releases a capture when its
  // element leaves the DOM, so the FIRST pointermove killed the gesture: the block jumped once and then
  // followed nothing. On a phone that reads as "I cannot drag at all", which is exactly what he reported.
  //
  // Two rules now: take the capture on `currentTarget` (the block or the grip, never the inner <span> the
  // finger happened to land on), and keep the dragged block MOUNTED — faded, with the preview drawn on top
  // of it. A capture that survives the re-render is the whole trick.
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragging = drag !== null;

  // The live gesture, readable from anywhere. A window listener is captured ONCE at drag start, so a closure
  // reading `drag` from state would be a frame behind — and a frame behind is a block that lags the finger.
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);

  // THE LISTENERS LIVE ON THE WINDOW, not on the block (2026-10-14, the fix for "I cannot drag").
  //
  // Pointer capture is enough when nothing else happens; but anything that re-renders the block mid-gesture
  // releases it, and this screen re-renders for reasons that have nothing to do with the drag (a week refresh,
  // a saving flag, the dialog). Window listeners cannot be lost that way: the block may come and go, the drag
  // does not. The capture stays as well — belt and braces — but this is what makes it reliable on a phone.
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => onDragMove(e);
    const up = () => void endDrag();
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers read the live gesture from dragRef
  }, [dragging]);

  const today = useMemo(() => todayIso(), []);

  /** The columns on screen: seven days, or the ONE day of the day view. */
  const columns = useMemo(() => (view === "day" ? [day] : days), [view, day, days]);

  // The day view follows the day it shows: stepping to another week's Monday asks for that week.
  useEffect(() => {
    if (view !== "day") return;
    const wanted = weekMonday(day);
    if (wanted !== monday) setMonday(wanted);
  }, [view, day, monday]);

  // A LATE ANSWER MUST NOT WIN (2026-11-02). His report: "i hit the next week button and it jumps back and forth".
  // Two requests are enough to cause it: the one for the week he asked for a moment ago, and the one for the week
  // he is looking at now — whichever RESOLVES last paints the grid, so a slow first answer paints the old week
  // over the new one. Worse, this load() also WRITES `monday` from its own answer, so a stale response moves the
  // calendar back and then the next response moves it forward again: exactly the back-and-forth he saw.
  //
  // The sequence number makes the newest request the only one allowed to write anything.
  const loadSeq = useRef(0);

  // THE WEEK IS IN MEMORY ONCE IT HAS BEEN SEEN (2026-12-21, his report: "der calendar tab ist zach, weil die
  // events irgendwie erst geladen werden müssen von nächster woche. ich würd gern wie auf google cal so swipen
  // können und die cal einträge sind alle ready").
  //
  // Swiping is only pleasant when the next week is ALREADY there, so the load is no longer "one fetch per visit":
  //   · a week that was loaded once lives in a Map (keyed by the server's monday) and is painted IMMEDIATELY on
  //     the next visit — no "lädt…" flash between two weeks;
  //   · after every load the two neighbouring weeks are fetched in the background, so the first swipe or tap
  //     already has them;
  //   · a cached week is still revalidated silently (an appointment can have moved in Google meanwhile); only a
  //     week that is NOT cached shows the loading line, and an error is only reported when nothing is on screen.
  type WeekPayload = WeekWindow & { days?: string[]; monday?: string; error?: string };
  const cacheRef = useRef<Map<string, WeekPayload>>(new Map());

  const paint = useCallback((data: WeekPayload) => {
    setWeek(data);
    setDays(data.days ?? []);
    // The server owns "which Monday", so the first load learns it from the answer (the client never recomputes
    // week arithmetic in a second place).
    if (data.monday) setMonday(data.monday);
  }, []);

  const fetchWeek = useCallback(async (mondayKey: string): Promise<WeekPayload> => {
    const res = await fetch(`/api/week${mondayKey ? `?monday=${mondayKey}` : ""}`);
    const data = (await res.json()) as WeekPayload;
    if (data.error) throw new Error(data.error);
    if (data.monday) cacheRef.current.set(data.monday, data);
    return data;
  }, []);

  /** The weeks beside the one on screen, so a swipe does not have to wait. Never reports and never throws. */
  const prefetch = useCallback(
    async (mondayKey: string, deltaDays: number): Promise<void> => {
      if (!mondayKey) return;
      const d = new Date(`${mondayKey}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + deltaDays);
      const key = d.toISOString().slice(0, 10);
      if (cacheRef.current.has(key)) return;
      try {
        await fetchWeek(key);
      } catch {
        /* a prefetch that fails is simply a week that will be loaded when it is asked for */
      }
    },
    [fetchWeek]
  );

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const cached = monday ? cacheRef.current.get(monday) : undefined;
    if (cached) paint(cached); // there already — no spinner
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchWeek(monday);
      if (seq !== loadSeq.current) return; // a newer week was asked for — this answer is history
      paint(data);
      const here = data.monday ?? monday;
      void prefetch(here, -7);
      void prefetch(here, 7);
    } catch (err) {
      if (seq === loadSeq.current && !cached) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [monday, fetchWeek, paint, prefetch]);

  useEffect(() => {
    void load();
  }, [load]);

  // Memoised so the day index below does not rebuild on every render (the lint rule caught this one).
  const slots = useMemo(() => week?.slots ?? [], [week]);

  const byDay = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const slot of slots) map.set(slot.day, [...(map.get(slot.day) ?? []), slot]);
    return map;
  }, [slots]);

  /** One lane map per day, so a column with two 18:00 blocks draws them side by side (lib/day-lanes). */
  const lanesByDay = useMemo(() => {
    const map = new Map<string, Map<string, Lane>>();
    for (const [dayKey, list] of byDay) map.set(dayKey, laneLayout(list.filter((s) => !s.allDay)));
    return map;
  }, [byDay]);

  const thisWeek = days.includes(today);

  // ---- THE TOUCH GESTURE: hold to move, swipe to scroll (his report, 2026-12-07) ----
  //
  // Native listeners on the grid, not React props: React attaches touch listeners PASSIVELY, and a passive
  // listener cannot preventDefault — which is exactly the tool that decides "this touch is a move, not a scroll".
  //
  //   touchstart on a block → wait LONG_PRESS_MS (a timer). Nothing is captured, nothing is prevented.
  //   touchmove before the timer, past SCROLL_SLOP → it was a scroll: drop the press, and because nothing was
  //     prevented the grid scrolls as if the block were not there. THIS is the bug he reported.
  //   the timer fires → ARMED: beginDragAt(origin), a 12 ms vibration, and every following move is prevented and
  //     applied as a drag.
  //   touchend → armed: commit (endDrag). Not armed and never moved: it was a tap, so open the block.
  const pressRef = useRef<{
    slot: Slot;
    mode: "move" | "resize";
    x: number;
    y: number;
    armed: boolean;
    timer: number | null;
  } | null>(null);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;

    const clearPress = (): void => {
      const p = pressRef.current;
      if (p?.timer) window.clearTimeout(p.timer);
      pressRef.current = null;
    };

    const arm = (): void => {
      const p = pressRef.current;
      if (!p || p.armed) return;
      p.armed = true;
      p.timer = null;
      try {
        // The only signal a phone can give that the block is his to move now. iOS has no vibrate — silence is fine.
        navigator.vibrate?.(12);
      } catch {
        /* not available */
      }
      beginDragAt(p.slot, p.mode, p.x, p.y);
    };

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return; // a pinch belongs to the browser
      const target = e.target as HTMLElement | null;
      const node = target?.closest?.("[data-slot-id]") as HTMLElement | null;
      const id = node?.dataset.slotId;
      if (!id) return;
      const slot = slots.find((s) => s.id === id);
      if (!slot || slot.allDay) return;
      const mode: "move" | "resize" = target?.closest?.("[data-slot-grip]") ? "resize" : "move";
      const touch = e.touches[0];
      if (!touch) return;
      clearPress();
      pressRef.current = {
        slot,
        mode,
        x: touch.clientX,
        y: touch.clientY,
        armed: false,
        timer: window.setTimeout(arm, LONG_PRESS_MS),
      };
    };

    const onTouchMove = (e: TouchEvent): void => {
      const p = pressRef.current;
      const touch = e.touches[0];
      if (!p || !touch) return;
      if (!p.armed) {
        // Past the slop before the hold ended → a scroll. Let go of the press and touch nothing else.
        if (Math.abs(touch.clientY - p.y) > SCROLL_SLOP || Math.abs(touch.clientX - p.x) > SCROLL_SLOP) clearPress();
        return;
      }
      if (e.cancelable) e.preventDefault(); // the block owns this touch now; the grid must not scroll under it
      onDragMove(touch);
    };

    const onTouchEnd = (): void => {
      const p = pressRef.current;
      if (!p) return;
      const armed = p.armed;
      clearPress();
      if (armed) {
        void endDrag();
        return;
      }
      // A tap: open the block, and keep the synthetic click that follows from opening it a second time.
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      openEdit(p.slot);
    };

    const onTouchCancel = (): void => {
      clearPress();
      if (dragRef.current) {
        dragRef.current = null;
        setDrag(null);
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchCancel);
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers read live state through refs (same as the drag)
  }, [slots]);

  function moveWeek(delta: number) {
    // FUNCTIONAL, so two quick taps ADD UP instead of both computing from the same rendered value (which loses
    // one of them and makes the second tap look ignored). A button on a phone can fire twice for one touch.
    setMonday((prev) => {
      const anchor = prev || today;
      const d = new Date(`${anchor}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + delta * 7);
      return d.toISOString().slice(0, 10);
    });
  }

  // ---- SWIPE THE WEEK — THE PAGE FOLLOWS THE FINGER (2026-12-21) ----
  //
  // His asks: "ich würd gern wie auf google cal so swipen können und die cal einträge sind alle ready … auch im
  // browser?" and then "can the animation be more smooth? like as if i was holding the cal page?". The weeks are in
  // memory (see the cache above), so nothing waits; the swipe is what makes it feel like a sheet of paper:
  //   · touchmove: the grid translates with the finger, pixel for pixel, with no animation while dragging;
  //   · release past SWIPE_MIN: the page slides out to the side it was pushed to, the week swaps behind the
  //     animation, and the new page slides in from the other edge — one movement instead of a jump;
  //   · release before it: the page springs back (the same 180 ms transition);
  //   · a vertical drag is the browser's scroll and never touches the page; a finger that held an appointment long
  //     enough to arm a move (dragRef) never swipes the week;
  //   · TRACKPAD: a horizontal two-finger swipe (wheel deltaX) plays the same slide, throttled to one week;
  //   · The ‹ › buttons stay: navigating must never depend on discovering a gesture.
  const SWIPE_MIN = 56;
  const SLIDE_MS = 180;
  const swipeRef = useRef<(dir: 1 | -1) => void>(() => {});
  swipeRef.current = (dir) => {
    if (dragRef.current || dialog) return;
    if (view === "day") setDay((d) => shiftIsoDay(d, dir));
    else moveWeek(dir);
  };

  /** The page's live offset in px (0 = at rest) and whether a change of it is animated. */
  const [pan, setPan] = useState(0);
  const [panAnim, setPanAnim] = useState(false);
  /** The same number, readable inside the gesture without waiting for a render — a finger moves between frames. */
  const panRef = useRef(0);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const width = (): number => rootRef.current?.clientWidth ?? window.innerWidth;
    let start: { x: number; y: number; t: number } | null = null;
    let axis: "none" | "x" | "y" = "none";
    let wheelLock = 0;
    let pending: number | null = null;

    const panTo = (x: number, anim: boolean): void => {
      panRef.current = x;
      setPanAnim(anim);
      setPan(x);
    };

    const commit = (dir: 1 | -1): void => {
      const w = width();
      panTo(-dir * w, true); // the old page is pushed out to its edge
      pending = window.setTimeout(() => {
        pending = null;
        swipeRef.current(dir); // the week swaps behind the animation
        panTo(dir * w, false); // the new page waits just outside the other edge…
        requestAnimationFrame(() => requestAnimationFrame(() => panTo(0, true))); // …and slides in
      }, SLIDE_MS);
    };

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1 || pending !== null) {
        start = null; // a pinch belongs to the browser, and a slide in flight is not interrupted
        axis = "none";
        return;
      }
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, t: Date.now() };
      axis = "none";
    };
    const onTouchMove = (e: TouchEvent): void => {
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (axis === "none") {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return; // still a tap
        axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
      if (axis !== "x" || dragRef.current) return; // vertical: the scroll, not ours
      panTo(dx, false);
    };
    const onTouchEnd = (e: TouchEvent): void => {
      const s = start;
      const horizontal = axis === "x";
      start = null;
      axis = "none";
      if (!s || !horizontal) return;
      const dy = e.changedTouches[0].clientY - s.y;
      const dx = panRef.current;
      if (Math.abs(dy) > 80) {
        panTo(0, true);
        return;
      }
      if (Math.abs(dx) >= SWIPE_MIN) commit(dx < 0 ? 1 : -1);
      else panTo(0, true);
    };
    const onTouchCancel = (): void => {
      start = null;
      axis = "none";
      panTo(0, true);
    };
    const onWheel = (e: WheelEvent): void => {
      if (Math.abs(e.deltaX) < 24 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const now = Date.now();
      if (now < wheelLock || pending !== null) return;
      wheelLock = now + 500;
      commit(e.deltaX > 0 ? 1 : -1);
    };
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel);
    el.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
      el.removeEventListener("wheel", onWheel);
      if (pending !== null) window.clearTimeout(pending);
    };
  }, []);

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

  /**
   * One block: positioned, styled by its kind, draggable by its body and resizable from its bottom edge.
   *
   * NO `touch-none` (it was here until 2026-12-07 and it was the bug): a block that refuses the browser's touch
   * actions cannot be scrolled past, so every swipe that began on an appointment moved the appointment. The
   * gesture is decided in JS instead (see the touch effect above): nothing is prevented until the hold ends, so a
   * swipe scrolls, and only an armed gesture drags.
   *
   * `lane` is the parallel-events layout from lib/day-lanes: with two blocks at 18:00 each gets half the column,
   * so neither is invisible. With one block it is untouched (the full width).
   */
  function renderBlock(slot: Slot, lane?: Lane) {
    const startMin = minutes(slot.start) ?? START_HOUR * 60;
    const endMin = minutes(slot.end) ?? startMin + 30;
    const top = ((startMin - START_HOUR * 60) / ROW_MINUTES) * ROW_H;
    const height = Math.max(ROW_H - 2, ((endMin - startMin) / ROW_MINUTES) * ROW_H - 2);
    const isReminder = slot.kind === "reminder";
    const beingDragged = drag?.slot.id === slot.id;
    const laneStyle =
      lane && lane.lanes > 1
        ? {
            left: `${(lane.lane / lane.lanes) * 100}%`,
            width: `calc(${100 / lane.lanes}% - 1px)`,
            right: "auto",
          }
        : {};
    return (
      <div
        key={slot.id}
        data-slot-id={slot.id}
        className={`${blockClass(slot)} ${beingDragged ? "opacity-30" : ""}`}
        style={{ top: Math.max(0, top), height, ...laneStyle }}
        onPointerDown={(e) => beginDrag(e, slot, "move")}
        onPointerMove={onDragMove}
        onPointerUp={() => void endDrag()}
        onPointerCancel={() => setDrag(null)}
        onClick={(e) => {
          e.stopPropagation();
          if (suppressClickRef.current) return;
          openEdit(slot);
        }}
        title={`${slot.start ?? ""} ${slot.title} (${KIND_LABEL[slot.kind]})`}
      >
        {isReminder ? "🔔 " : ""}
        <span className="font-medium">{slot.start ?? ""}</span> {slot.title}
        {/* The grip. Only where there is a duration to change: a reminder is a moment, not a span, and 11px
            rather than 7 because a thumb is not a mouse pointer. `data-slot-grip` is what tells the touch gesture
            that this press is a RESIZE and not a move. */}
        {!isReminder && (
          <span
            data-slot-grip
            className="absolute bottom-0 left-0 right-0 h-[11px] cursor-ns-resize"
            onPointerDown={(e) => beginDrag(e, slot, "resize")}
            onPointerMove={onDragMove}
            onPointerUp={() => void endDrag()}
          />
        )}
      </div>
    );
  }

  const snap = (min: number) => Math.round(min / 15) * 15;

  /** How wide one column is right now — needed to turn a horizontal pixel move into a day change. */
  function columnWidth(): number {
    const rect = gridRef.current?.getBoundingClientRect();
    const count = Math.max(1, columns.length);
    return rect ? (rect.width - 30) / count : 44;
  }

  /**
   * Arm a gesture at a point. Shared by the mouse (origin = the pointerdown) and by the touch hold (origin = the
   * touch that started it), so both paths compute the move with identical maths.
   */
  function beginDragAt(
    slot: Slot,
    mode: "move" | "resize",
    x: number,
    y: number,
    capture?: { el: Element; pointerId: number }
  ) {
    if (slot.allDay) return;
    const startMin = minutes(slot.start) ?? START_HOUR * 60;
    const endMin = minutes(slot.end) ?? startMin + 30;
    // `currentTarget`, NOT `target`: the finger usually lands on the inner <span> (the time, the title), and
    // capturing on that would break the moment its text changes — which it does on every move.
    if (capture) (capture.el as HTMLElement).setPointerCapture?.(capture.pointerId);
    movedRef.current = false;
    setDrag({
      slot,
      mode,
      fromX: x,
      fromY: y,
      startMin,
      endMin,
      dayIndex: Math.max(0, days.indexOf(slot.day)),
      day: slot.day,
      start: startMin,
      end: endMin,
    });
  }

  /**
   * THE MOUSE PATH ONLY. A mouse cannot scroll a list by dragging, so arming on pointerdown costs nothing there —
   * and it keeps the desktop calendar feeling like every other one he knows. Touch is NOT handled here (it is the
   * hold-to-arm effect below), which is why the pointerType check is the first thing that happens.
   */
  function beginDrag(e: React.PointerEvent, slot: Slot, mode: "move" | "resize") {
    if (slot.allDay || e.pointerType !== "mouse") return;
    e.stopPropagation();
    e.preventDefault();
    beginDragAt(slot, mode, e.clientX, e.clientY, { el: e.currentTarget, pointerId: e.pointerId });
  }

  /** Both a React pointer event and a native one fit this — which is what lets the window listeners reuse it. */
  function onDragMove(e: { clientX: number; clientY: number }) {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.fromX;
    const dy = e.clientY - d.fromY;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    movedRef.current = true;

    const minuteDelta = snap((dy / ROW_H) * ROW_MINUTES);
    // ONE column means a sideways move means nothing: in the day view a block keeps its day and only moves in time.
    const dayDelta = columns.length > 1 ? Math.round(dx / columnWidth()) : 0;

    let next: DragState;
    if (d.mode === "resize") {
      // Resizing only moves the END, and never above a quarter of an hour: a zero-length block is not a
      // thing anyone can hit again to fix.
      next = { ...d, end: Math.max(d.startMin + 15, Math.min(END_HOUR * 60, d.endMin + minuteDelta)) };
    } else {
      const length = d.endMin - d.startMin;
      const start = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - length, d.startMin + minuteDelta));
      const dayIndex = Math.max(0, Math.min(columns.length - 1, d.dayIndex + dayDelta));
      next = { ...d, start, end: start + length, day: columns[dayIndex] ?? d.day };
    }
    // The ref advances immediately as well as the state: several pointermove events can land in one frame,
    // and each one must build on the last rather than on what React happened to have rendered.
    dragRef.current = next;
    setDrag(next);
  }

  async function endDrag() {
    // From the REF, not from state: a window listener closes over the render it was attached in, and by the
    // time the finger lifts that render is long gone.
    const d = dragRef.current;
    if (!d) return;
    const { slot, day, start, end } = d;
    const changed = day !== slot.day || clock(start) !== (slot.start ?? "") || clock(end) !== (slot.end ?? "");
    dragRef.current = null;
    setDrag(null);

    // A TAP, not a drag: open the dialog. (This is the same pointerup that ends a drag, which is why the
    // movement threshold lives in a ref rather than in state.)
    if (!movedRef.current) {
      suppressClickRef.current = false;
      openEdit(slot);
      return;
    }

    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);

    if (!changed) return;
    setSaving(true);
    try {
      const res = await fetch("/api/slot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: slot.kind,
          id: slot.id,
          day,
          start: clock(start),
          end: slot.kind === "event" || slot.kind === "option" ? clock(end) : undefined,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "konnte nicht verschieben");
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  /** The header's range: the week, or the day-view's ONE day (with its weekday, so "Di, 9.12." is unambiguous). */
  const rangeLabel =
    view === "day"
      ? `${weekdayLabel(day)}, ${shortDate(day)}`
      : days.length === 7
        ? `${shortDate(days[0])} – ${shortDate(days[6])}`
        : "diese Woche";

  /** Open the day view on the day he is most likely looking at: today if it is on screen, else the first column. */
  function openDayView() {
    setDay(days.includes(today) ? today : (days[0] ?? today));
    setView("day");
  }

  return (
    // touchAction "pan-y": the browser keeps the vertical scroll, horizontal movement reaches our swipe as a drag
    // instead of being eaten by a browser gesture (2026-12-21).
    <div ref={rootRef} className="relative flex h-full flex-col overflow-hidden" style={{ touchAction: "pan-y" }}>
      {/* ---- the header: navigation, today, week/day, month ---- */}
      <div className="flex items-center gap-1 border-b-[3px] border-black px-2 py-2">
        <button
          className="dg-btn dg-btn-quiet h-8 w-7 text-[11px]"
          onClick={() => (view === "day" ? setDay((d) => shiftIsoDay(d, -1)) : moveWeek(-1))}
          aria-label={view === "day" ? "voriger Tag" : "vorige Woche"}
        >
          ‹
        </button>
        <button
          className="dg-btn dg-btn-quiet h-8 w-7 text-[11px]"
          onClick={() => (view === "day" ? setDay((d) => shiftIsoDay(d, 1)) : moveWeek(1))}
          aria-label={view === "day" ? "nächster Tag" : "nächste Woche"}
        >
          ›
        </button>
        <button
          className="dg-btn dg-btn-quiet ml-1 h-8 px-2 text-[9px]"
          onClick={() => {
            setDay(today);
            setMonday(weekMonday(today));
          }}
          disabled={view === "day" ? day === today : thisWeek}
        >
          Heute
        </button>
        <span className="dg-title dg-outline ml-1 min-w-0 flex-1 truncate text-[10px] text-dg-lime">{rangeLabel}</span>
        {/* THE DAY VIEW — his ask of 2026-12-07: "ich brauch einen day view weil manchmal gibt es parallele events
            wo ich dann nix sehe wenn sie übereinander sind". */}
        <button
          className={`dg-btn h-8 px-2 text-[9px] ${view === "day" ? "dg-btn-lime" : "dg-btn-quiet"}`}
          onClick={openDayView}
        >
          Tag
        </button>
        <button
          className={`dg-btn h-8 px-2 text-[9px] ${view === "week" ? "dg-btn-lime" : "dg-btn-quiet"}`}
          onClick={() => setView("week")}
        >
          Woche
        </button>
        <button className="dg-btn dg-btn-quiet h-8 px-2 text-[9px]" onClick={onSwitchToMonth}>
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

      {/* THE PAGE ITSELF — this is what the finger moves. `pan` is 0 at rest; while dragging it is the finger's
          dx; on release it animates out, the week swaps, and the new page animates in from the other side. */}
      <div
        className="flex-1 overflow-auto"
        style={{
          transform: pan ? `translate3d(${pan}px, 0, 0)` : undefined,
          transition: panAnim ? `transform ${SLIDE_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1)` : "none",
          willChange: "transform",
        }}
      >
        {/* ---- the day header: seven narrow columns — or the ONE wide column of the day view ---- */}
        <div
          className="sticky top-0 z-20 grid border-b border-dg-ink bg-black/95"
          style={{ gridTemplateColumns: `30px repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))` }}
        >
          <div />
          {columns.map((columnDay) => (
            <button
              key={columnDay}
              className={`border-l border-dg-ink/60 px-0.5 py-1 text-center text-[9px] ${
                columnDay === today ? "bg-dg-lime/15 text-dg-lime" : "text-dg-bevel"
              }`}
              onClick={() => openNew(columnDay, 9 * 60)}
              title={`${columnDay}: 09:00 anlegen`}
            >
              <span className="block leading-[11px]">{weekdayLabel(columnDay)}</span>
              <span className="block text-[10px] leading-[12px]">{dayNumber(columnDay)}</span>
            </button>
          ))}
        </div>

        {/* ---- all-day blocks: an appointment with no clock, an untimed todo ---- */}
        <div
          className="grid border-b border-dg-ink/60"
          style={{ gridTemplateColumns: `30px repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))` }}
        >
          <div className="px-0.5 text-right text-[8px] leading-[16px] text-dg-bevel-dark">ganz</div>
          {columns.map((day) => (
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
        <div
          ref={gridRef}
          className="grid select-none"
          style={{
            gridTemplateColumns: `30px repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))`,
            height: ROWS * ROW_H,
          }}
          title="Zum Verschieben kurz halten, zum Scrollen wischen"
        >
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

          {columns.map((day) => {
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
                      // The pointerup that finishes a MOVE is a click as far as the DOM is concerned, and it
                      // lands on whatever cell the block was released over. Without this guard every drag
                      // would ALSO open the new-entry dialog on top of the move it just made.
                      onClick={() => {
                        if (suppressClickRef.current) return;
                        openNew(day, minutesAt);
                      }}
                    />
                  );
                })}

                {/* the blocks — each with its LANE, so two at 18:00 stand beside each other instead of on top */}
                {timed
                  // EVERY block renders, including the one being dragged — it is faded rather than removed
                  // (see the note above: removing it releases the pointer capture and kills the gesture),
                  // while the PREVIEW below shows where it is going.
                  .map((slot) => renderBlock(slot, lanesByDay.get(day)?.get(slot.id)))}

                {drag && drag.day === day && drag.slot.kind !== "reminder" && (
                  <div
                    className={`${blockClass(drag.slot)} opacity-70 ring-2 ring-dg-lime`}
                    style={{
                      top: Math.max(0, ((drag.start - START_HOUR * 60) / ROW_MINUTES) * ROW_H),
                      height: Math.max(ROW_H - 2, ((drag.end - drag.start) / ROW_MINUTES) * ROW_H - 2),
                    }}
                    title={`${clock(drag.start)} ${drag.slot.title}`}
                  >
                    <span className="font-medium">{clock(drag.start)}</span> {drag.slot.title}
                  </div>
                )}
                {drag && drag.day === day && drag.slot.kind === "reminder" && (
                  <div
                    className={`${blockClass(drag.slot)} opacity-70 ring-2 ring-dg-lime`}
                    style={{
                      top: Math.max(0, ((drag.start - START_HOUR * 60) / ROW_MINUTES) * ROW_H),
                      height: ROW_H - 2,
                    }}
                  >
                    🔔 <span className="font-medium">{clock(drag.start)}</span> {drag.slot.title}
                  </div>
                )}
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
