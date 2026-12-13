"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Item } from "@/lib/db";
import { StreakGrid } from "./StreakGrid";
import { ItemDetail } from "@/components/sidebar/ItemDetail";
import { AffirmationBlock } from "@/components/today/AffirmationBlock";
import { WeekGoalsBlock } from "@/components/today/WeekGoalsBlock";
import { RoleRadarBlock } from "@/components/today/RoleRadarBlock";
import { countdownLabel, dueDay, logicalDay } from "@/lib/dates";

// The Today window: the agreed tasks for the day, the auto-surfaced due /
// overdue items, and the collapsed backlog you can pull from in one tap.
//
// Every write goes through the existing /api/day route (or /api/items/[id]
// for the ItemDetail edit affordance) — no new endpoints. Mobile-first: the
// whole panel scrolls with momentum, and every control is at least ~40px.

interface DayView {
  date: string;
  today: Item[];
  /** "Sometime this week" — no day, so it can never also be in `today`. Optional: an older payload has none. */
  week?: Item[];
  due: Item[];
  backlog: Item[];
  counts: { total: number; done: number; open: number; requiredOpen: number };
}

interface MilestoneRef {
  id: string;
  title: string;
}

type Filter = "all" | "needed" | "optional";

const PRIORITY_LABEL: Record<number, string> = {
  1: "P1",
  2: "P2",
  3: "P3",
  4: "P4",
  5: "P5",
};

/** How long a leaving row takes to collapse. The CSS transition and the delayed removal share this number. */
const EXIT_MS = 220;

const PRIORITY_COLOR: Record<number, string> = {
  1: "bg-red-500/20 text-red-300",
  2: "bg-orange-500/20 text-dg-gold",
  3: "bg-dg-green/20 text-dg-cyan",
  4: "bg-dg-panel-hi text-dg-muted",
  5: "bg-dg-panel-hi text-dg-bevel",
};

// The day the user is living, from the shared rule in dates.ts. Before 04:00
// local this is the day that just ended, so a late night does not silently start
// planning tomorrow's list while you are still finishing today's.
function localDay(): string {
  return logicalDay();
}

function prettyDate(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function TodayPanel({
  refreshKey,
  onItemsChange,
}: {
  /** Bumped by any other view that changed an item, so this one can refetch. */
  refreshKey: number;
  /** Tell the other views (the always-mounted Items list) that an item changed. */
  onItemsChange: () => void;
}) {
  const [view, setView] = useState<DayView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("");
  const [priority, setPriority] = useState(3);
  const [required, setRequired] = useState(true);
  const [adding, setAdding] = useState(false);
  const [backlogOpen, setBacklogOpen] = useState(false);
  // THIS WEEK (2026-11-22): its own small list, capped so it cannot push the day's list off the screen.
  const [weekOpen, setWeekOpen] = useState(false);
  const [weekTitle, setWeekTitle] = useState("");
  const [addingWeek, setAddingWeek] = useState(false);
  /** The last thing taken off today, so the app SAYS so. He tapped this button and reported "nothing
   *  happens" — the row did leave, but a control that leaves no trace reads as broken. */
  const [removed, setRemoved] = useState<string | null>(null);
  // Ids on their way out of today's list. The row MUST stay mounted while it collapses: filtering it out of
  // state first (what this did until 2026-10-03) leaves nothing to animate, so the row vanished between two
  // frames and everything below jumped up — the scroll jump in his note.
  const [exiting, setExiting] = useState<string[]>([]);
  const [detail, setDetail] = useState<Item | null>(null);
  const [milestones, setMilestones] = useState<Record<string, string>>({});
  // The streak grid (2026-11-16) owns its own data and its own taps — see components/today/StreakGrid.tsx.
  const scrollRef = useRef<HTMLDivElement>(null);

  const date = useMemo(localDay, []);

  // Milestone id → title, so a row attached to a milestone can show its name
  // instead of a generic "Goal" chip. Best-effort: a failure just means the
  // chips fall back to the goal marker.
  const fetchMilestones = useCallback(async () => {
    try {
      const res = await fetch("/api/milestones");
      if (!res.ok) return;
      const list = (await res.json()) as MilestoneRef[];
      const map: Record<string, string> = {};
      for (const m of list) map[m.id] = m.title;
      setMilestones(map);
    } catch {
      // ignore — the chips degrade gracefully
    }
  }, []);

  const fetchDay = useCallback(async () => {
    try {
      const res = await fetch(`/api/day?date=${date}`);
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = (await res.json()) as DayView;
      setView(data);
      setError(null);
      // Keep an open detail overlay in sync with the refreshed server row.
      setDetail((prev) =>
        prev ? data.today.find((i) => i.id === prev.id) ?? prev : null
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [date]);

  // refreshKey is a dependency so a change made in another view (the Items list, the chat)
  // shows up here too — both directions, not just the convenient one.
  useEffect(() => {
    fetchDay();
    fetchMilestones();
  }, [fetchDay, fetchMilestones, refreshKey]);

  async function patchDay(body: Record<string, unknown>): Promise<boolean> {
    try {
      const res = await fetch("/api/day", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      // Every day mutation funnels through here (tick, triage, reschedule, reorder), so
      // this is the one place that has to tell the other views: the Items list is mounted
      // the whole time and would otherwise keep showing the pre-click state.
      onItemsChange();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  async function addTask() {
    const clean = title.trim();
    if (!clean || adding) return;
    setAdding(true);
    try {
      const res = await fetch("/api/day", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: clean,
          priority,
          required,
          planned_time: time || undefined,
          planned_for: date,
        }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setTitle("");
      setTime("");
      setPriority(3);
      setRequired(true);
      await fetchDay();
      onItemsChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function toggleDone(item: Item) {
    const next = item.status === "done" ? "active" : "done";
    // Optimistic flip so the checkbox feels instant; the refetch reconciles.
    setView((prev) =>
      prev
        ? {
            ...prev,
            today: prev.today.map((i) =>
              i.id === item.id ? { ...i, status: next } : i
            ),
          }
        : prev
    );
    await patchDay({ id: item.id, status: next });
    await fetchDay();
  }

  // REMOVE IT FROM TODAY WITHOUT DELETING IT — his words: "i wanna be able to remove todos from the
  // today tab. that does not delete the todo but it just does not appear in the today tab anymore".
  //
  // The server decides what that means for the row it is handed, because it differs by kind: a plain
  // todo goes back to the backlog, while a HABIT todo has to be dropped for the day or the morning
  // sweep would recreate it seconds later. So this sends the ACTION and lets removeFromToday (lib/day.ts)
  // own the rule, instead of the client guessing at it.
  async function moveToBacklog(item: Item) {
    // THE ROW COLLAPSES INSTEAD OF VANISHING (2026-10-03). His note: "Beim Entfernen von To-dos/Ideen im
    // Today-Feed springt der View nach oben — kleine Exit-Animation statt Scroll-Sprung". The cause was
    // here: the row was filtered out of state in the same tick, React unmounted it between two frames, and
    // the list jumped up to fill the gap.
    //
    // Still OPTIMISTIC, and still said out loud — the collapse starts NOW (a control that appears to do
    // nothing is worse than one that is slow) and the confirmation names what happened and where the todo
    // went. If the server refuses, the row springs back and the error box says why: the animation is never
    // allowed to become the claim.
    setExiting((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));

    const ok = await patchDay({ id: item.id, action: "remove-from-today" });
    if (!ok) {
      setExiting((prev) => prev.filter((id) => id !== item.id));
      return;
    }

    setRemoved(item.title);
    // The refetch reconciles: a row the server KEPT (or re-created) simply reappears, and the error box
    // explains why if the request itself failed. It waits for the collapse to finish, so the server's list
    // cannot yank the row away mid-transition.
    window.setTimeout(() => {
      void fetchDay();
      setExiting((prev) => prev.filter((id) => id !== item.id));
    }, EXIT_MS);
  }

  async function planForToday(item: Item) {
    await patchDay({ id: item.id, planned_for: date });
    await fetchDay();
  }

  /** "Sometime this week" — the same door as any other write, with `week: true`. */
  async function addWeekTask() {
    const clean = weekTitle.trim();
    if (!clean || addingWeek) return;
    setAddingWeek(true);
    try {
      const res = await fetch("/api/day", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: clean, week: true }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setWeekTitle("");
      await fetchDay();
      onItemsChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAddingWeek(false);
    }
  }

  /** From the week list into today: one action, so `planned_week` is cleared in the same write. */
  async function weekToToday(item: Item) {
    const ok = await patchDay({ id: item.id, action: "week-to-today", date });
    if (ok) await fetchDay();
  }

  // Up/down chevrons rather than HTML5 drag: reliable on touch, and testable.
  async function move(index: number, delta: number) {
    if (!view) return;
    const ids = view.today.map((i) => i.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    const reordered = [...ids];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    // Update local state immediately, then persist the whole order.
    setView((prev) => {
      if (!prev) return prev;
      const byId = new Map(prev.today.map((i) => [i.id, i]));
      return {
        ...prev,
        today: reordered.map((id) => byId.get(id)!).filter(Boolean),
      };
    });
    await patchDay({ order: reordered, date });
    await fetchDay();
  }

  const weekList = view?.week ?? [];
  const weekDone = weekList.filter((i) => i.status === "done").length;

  const visibleToday = useMemo(() => {
    if (!view) return [];
    if (filter === "needed") return view.today.filter((i) => i.required);
    if (filter === "optional") return view.today.filter((i) => !i.required);
    return view.today;
  }, [view, filter]);

  const counts = view?.counts;
  const pct = counts && counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : 0;

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto overscroll-contain">
      <div className="px-4 py-4 pb-16 max-w-xl mx-auto space-y-4">
        {/* His ask of 2026-10-09, verbatim: "Affirmationen sollen als Block oben im Today-Tab erscheinen".
            Above the header, because "oben" means the first thing he sees — not below a progress bar that
            it is not part of. It renders nothing when the note is missing. */}
        <AffirmationBlock day={date} />

        {/* His follow-up to the affirmation block (2026-12-12: "ich brauch mehr den beruflichen kontext"): the
            three professional items of the morning, each with the sentence that says what it means for him.
            Right under the affirmation, because both are the same kind of "read this first" — and it renders
            nothing when today's run produced nothing, rather than showing an empty frame. */}
        <RoleRadarBlock day={date} />

        {/* Header */}
        <div className="dg-panel p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Today</h2>
              <p className="text-xs text-dg-muted mt-0.5 truncate">{prettyDate(date)}</p>
            </div>
            <div className="flex items-center gap-3 flex-shrink-0">
              <div className="text-right">
                <p className="text-lg font-bold text-dg-cyan tabular-nums leading-none">
                  {counts ? `${counts.done}/${counts.total}` : "–"}
                </p>
                <p className="text-[10px] text-dg-bevel mt-0.5">done</p>
              </div>
              <ProgressRing pct={pct} />
            </div>
          </div>

          {/* Thin progress bar (redundant on purpose — glancable on a phone). */}
          <div className="mt-3 h-1.5 bg-dg-panel-hi overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>

          {/* Filter chips */}
          <div className="mt-3 flex gap-1">
            {(
              [
                { label: "All", value: "all" },
                { label: "Needed", value: "needed" },
                { label: "Optional", value: "optional" },
              ] as { label: string; value: Filter }[]
            ).map((f) => (
              <button
                key={f.value}
                onClick={() => setFilter(f.value)}
                className={`flex-1 h-10 text-xs font-medium transition-colors ${
                  filter === f.value
                    ? "bg-dg-green text-white"
                    : "bg-dg-well text-dg-muted hover:text-white"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Quick add */}
        <div className="dg-panel p-3 space-y-2">
          <div className="flex gap-2 items-center">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addTask()}
              placeholder="Add a task for today…"
              className="flex-1 min-w-0 h-11 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan transition-colors"
            />
            <button
              onClick={addTask}
              disabled={!title.trim() || adding}
              className="flex-shrink-0 w-11 h-11 bg-dg-green hover:bg-dg-lime disabled:opacity-40 flex items-center justify-center transition-colors"
              aria-label="Add task"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="flex gap-2 items-center">
            <label className="flex items-center gap-1.5 h-10 px-2.5 bg-dg-well text-xs text-dg-muted">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" strokeLinecap="round" />
              </svg>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="bg-transparent text-xs text-dg-muted outline-none w-[74px]"
              />
            </label>
            <label className="flex items-center gap-1.5 h-10 px-2.5 bg-dg-well text-xs text-dg-muted flex-1">
              Priority
              <select
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="bg-transparent text-xs text-dg-muted outline-none flex-1"
              >
                {[1, 2, 3, 4, 5].map((p) => (
                  <option key={p} value={p} className="bg-dg-panel text-white">
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() => setRequired((r) => !r)}
              className={`h-10 px-3 text-xs font-medium transition-colors ${
                required
                  ? "bg-dg-green/20 text-indigo-200 border border-dg-cyan/30"
                  : "bg-dg-well text-dg-muted"
              }`}
            >
              {required ? "Needed" : "Optional"}
            </button>
          </div>
        </div>

        {error && (
          <div className="bg-dg-red/10 border border-red-500/30 p-3 text-xs text-red-300 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button onClick={fetchDay} className="underline flex-shrink-0">
              Retry
            </button>
          </div>
        )}

        {removed && (
          <div className="dg-well flex items-center justify-between gap-2 px-3 py-2">
            <span className="text-[11px] text-dg-cyan">
              “{removed}” is off today — the todo itself is still in your list.
            </span>
            <button onClick={() => setRemoved(null)} className="shrink-0 text-[11px] text-dg-bevel hover:text-white">
              ok
            </button>
          </div>
        )}

        {/* Today list */}
        <section>
          <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2">
            Planned
          </h3>
          {loading && !view ? (
            <div className="flex items-center justify-center h-20">
              <div className="w-5 h-5 border-2 border-dg-cyan border-t-transparent animate-spin" />
            </div>
          ) : visibleToday.length === 0 ? (
            <div className="dg-panel px-4 py-8 text-center">
              <p className="text-sm text-dg-bevel">
                {view && view.today.length > 0
                  ? "Nothing matches this filter."
                  : "Nothing planned yet today."}
              </p>
              <p className="text-xs text-dg-bevel-dark mt-1">
                Add a task above, or pull one from the backlog.
              </p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {visibleToday.map((item) => {
                const index = view ? view.today.findIndex((i) => i.id === item.id) : -1;
                return (
                  <TodoRow
                    key={item.id}
                    item={item}
                    exiting={exiting.includes(item.id)}
                    milestoneTitle={
                      item.milestone_id ? milestones[item.milestone_id] : undefined
                    }
                    onToggle={() => toggleDone(item)}
                    onOpen={() => setDetail(item)}
                    onMoveUp={() => move(index, -1)}
                    onMoveDown={() => move(index, 1)}
                    canMoveUp={index > 0}
                    canMoveDown={view ? index >= 0 && index < view.today.length - 1 : false}
                    onBacklog={() => moveToBacklog(item)}
                  />
                );
              })}
            </ul>
          )}
        </section>

        {/* Due / overdue */}
        {view && view.due.length > 0 && (
          <section>
            <h3 className="text-[11px] uppercase tracking-wide text-dg-gold/80 px-1 mb-2">
              Due / overdue
            </h3>
            <ul className="space-y-1.5">
              {view.due.map((item) => {
                // Same string-comparison trap as lib/day.ts: a timestamptz ("2026-10-03T12:00:00+00:00")
                // is never < "2026-10-03", so the overdue highlight could not fire either.
                const dueOn = dueDay(item.due_date);
                const overdue = dueOn != null && dueOn < date;
                const countdown = countdownLabel(item.due_date);
                return (
                  <li
                    key={item.id}
                    className="bg-dg-panel border border-amber-500/20 px-3 py-2.5 flex items-center gap-3"
                  >
                    <button
                      onClick={() => setDetail(item)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <span className="block text-sm text-white truncate">
                        {item.title}
                      </span>
                      <span
                        className={`block text-[11px] mt-0.5 ${
                          overdue ? "text-dg-red-hi" : "text-dg-gold/80"
                        }`}
                      >
                        {countdown ?? item.due_date}
                      </span>
                    </button>
                    <button
                      onClick={() => planForToday(item)}
                      className="flex-shrink-0 h-10 px-3 bg-amber-600/20 text-amber-200 border border-amber-500/30 text-xs font-medium hover:bg-amber-600/30 transition-colors"
                    >
                      Plan for today
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Backlog (collapsed by default) */}
        <section>
          <button
            onClick={() => setBacklogOpen((o) => !o)}
            className="w-full flex items-center justify-between dg-panel px-4 py-3 min-h-[44px] text-left"
          >
            <span className="flex items-center gap-2 text-sm text-dg-muted">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className={`transition-transform ${backlogOpen ? "rotate-90" : ""}`}
              >
                <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Backlog
            </span>
            <span className="text-xs text-dg-bevel">
              {view ? view.backlog.length : "–"}
            </span>
          </button>

          {backlogOpen && (
            <div className="mt-2">
              {view && view.backlog.length === 0 ? (
                <p className="text-xs text-dg-bevel-dark text-center py-6">
                  Backlog is empty — you are all caught up.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {(view?.backlog ?? []).map((item) => (
                    <li
                      key={item.id}
                      className="dg-panel px-3 py-2.5 flex items-center gap-3"
                    >
                      <button
                        onClick={() => setDetail(item)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <span className="block text-sm text-dg-muted truncate">
                          {item.title}
                        </span>
                        {item.due_date && (
                          <span className="block text-[11px] text-dg-bevel mt-0.5">
                            Due {item.due_date}
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => planForToday(item)}
                        className="flex-shrink-0 h-10 px-4 bg-dg-green hover:bg-dg-lime text-white text-xs font-medium transition-colors"
                      >
                        Today
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* THE FLAME GRID (2026-11-16) — his ask: "meine tages, wochen und monatsstreaks als so duolingo flammen
            in einem raster". It keeps the same place as the quiet list it replaces: LAST on the tab, below the day
            and below the backlog, so the day's list keeps its clarity. The grid owns its own data and its own taps
            (components/today/StreakGrid.tsx) — a tap is a write, and a write belongs next to the reading it changes. */}
        <StreakGrid refreshKey={refreshKey} />

        {/* DIESE WOCHE, QUALITATIV (2026-12-08). His ask: "some kind of weekly affirmation matching my weekly
            reflection and intention on sundays … displayed in the today tab above the weekly todos". Nova writes
            one to three lines on Sunday evening from the week's reflections and intentions; the block has no
            checkbox on purpose — a direction is not a task. Renders nothing until the first Sunday exists. */}
        <WeekGoalsBlock day={date} />

        {/* THIS WEEK. His ask, verbatim: "in the today tab, i want weekly todos … i want the todos to be
            collected there. so i guess after the streaks, another todo section for weekly stuff." So it sits
            directly after the flame grid, capped at five open rows — a week todo is not urgent by definition,
            and the day's list above must keep its clarity. A ticked row stays visible (done) until the week is
            over; "Today" moves it into the day in ONE write (planned_for set, planned_week cleared). */}
        <section>
          <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2 flex items-center justify-between">
            <span>This week</span>
            {weekList.length > 0 && (
              <span className="normal-case text-dg-bevel-dark">
                {weekDone}/{weekList.length} done
              </span>
            )}
          </h3>
          {weekList.length === 0 ? (
            <p className="dg-panel px-4 py-4 text-xs text-dg-bevel">
              Nothing for this week yet. Say “diese Woche …” im Chat, oder plan am Sonntag die Woche — es
              sammelt sich hier.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {(weekOpen ? weekList : weekList.slice(0, 5)).map((item) => {
                const done = item.status === "done";
                return (
                  <li key={item.id} className="dg-panel px-3 py-2.5 flex items-center gap-2">
                    <button
                      onClick={() => toggleDone(item)}
                      aria-label={done ? "Mark as not done" : "Mark as done"}
                      className={`flex-shrink-0 w-9 h-9 flex items-center justify-center border transition-colors ${
                        done
                          ? "bg-dg-green/20 border-dg-cyan/40 text-dg-cyan"
                          : "border-dg-bevel-dark text-dg-bevel hover:border-dg-cyan hover:text-white"
                      }`}
                    >
                      <svg width="12" height="10" viewBox="0 0 10 8" fill="none">
                        <path
                          d="M1 4l2.5 2.5L9 1.5"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                    <button onClick={() => setDetail(item)} className="flex-1 min-w-0 text-left">
                      <span
                        className={`block text-sm truncate ${
                          done ? "line-through text-dg-bevel" : "text-white"
                        }`}
                      >
                        {item.title}
                      </span>
                    </button>
                    {!done && (
                      <button
                        onClick={() => weekToToday(item)}
                        className="flex-shrink-0 h-9 px-2.5 bg-dg-well text-[11px] text-dg-cyan hover:text-white transition-colors"
                        title="Pull it into today's list"
                      >
                        Today
                      </button>
                    )}
                  </li>
                );
              })}
              {weekList.length > 5 && (
                <li>
                  <button
                    onClick={() => setWeekOpen((o) => !o)}
                    className="w-full py-2 text-[11px] text-dg-cyan hover:text-white transition-colors"
                  >
                    {weekOpen ? "show less" : `show all ${weekList.length}`}
                  </button>
                </li>
              )}
            </ul>
          )}
          <div className="mt-2 flex gap-2 items-center">
            <input
              value={weekTitle}
              onChange={(e) => setWeekTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addWeekTask()}
              placeholder="Add something for this week…"
              className="flex-1 min-w-0 h-10 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan transition-colors"
            />
            <button
              onClick={addWeekTask}
              disabled={!weekTitle.trim() || addingWeek}
              className="flex-shrink-0 w-10 h-10 bg-dg-green hover:bg-dg-lime disabled:opacity-40 flex items-center justify-center transition-colors"
              aria-label="Add for this week"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </section>
      </div>

      {detail && (
        <ItemDetail
          item={detail}
          onClose={() => setDetail(null)}
          onEdit={() => setDetail(null)}
        />
      )}
    </div>
  );
}

function ProgressRing({ pct }: { pct: number }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  const offset = c - (Math.min(100, Math.max(0, pct)) / 100) * c;
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4" />
      <circle
        cx="20"
        cy="20"
        r={r}
        fill="none"
        stroke="#6366f1"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        transform="rotate(-90 20 20)"
        className="transition-all"
      />
      <text
        x="20"
        y="20"
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-gray-300"
        fontSize="10"
        fontWeight="600"
      >
        {pct}%
      </text>
    </svg>
  );
}

function TodoRow({
  item,
  milestoneTitle,
  onToggle,
  onOpen,
  onMoveUp,
  onMoveDown,
  canMoveUp,
  canMoveDown,
  onBacklog,
  exiting,
}: {
  item: Item;
  milestoneTitle?: string;
  onToggle: () => void;
  onOpen: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onBacklog: () => void;
  /** True while this row is collapsing out of today's list (see EXIT_MS). */
  exiting: boolean;
}) {
  const done = item.status === "done";
  const priority = item.priority ?? 3;

  return (
    // max-h-0 with border-box box-sizing takes the padding with it, so the row collapses to nothing rather
    // than leaving a gap where it was.
    <li
      className={`dg-panel p-2 flex items-center gap-2 overflow-hidden transition-all ease-out ${
        exiting ? "max-h-0 opacity-0 -translate-x-2" : "max-h-40 opacity-100"
      }`}
      style={{ transitionDuration: `${EXIT_MS}ms` }}
      aria-hidden={exiting}
    >
      <button
        onClick={onToggle}
        className={`flex-shrink-0 w-10 h-10 flex items-center justify-center transition-colors ${
          done ? "text-dg-cyan" : "text-dg-bevel hover:text-dg-muted"
        }`}
        aria-label={done ? "Mark not done" : "Mark done"}
      >
        <span
          className={`w-5 h-5 border flex items-center justify-center ${
            done ? "bg-dg-green border-indigo-600" : "border-gray-600"
          }`}
        >
          {done && (
            <svg width="12" height="10" viewBox="0 0 10 8" fill="none">
              <path
                d="M1 4l3 3 5-6"
                stroke="white"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
      </button>

      {/* Row body opens the existing detail overlay. */}
      <button onClick={onOpen} className="flex-1 min-w-0 text-left py-1.5">
        <span
          className={`block text-sm truncate ${
            done ? "line-through text-dg-bevel-dark" : "text-white"
          }`}
        >
          {item.title}
        </span>
        <span className="flex flex-wrap items-center gap-1.5 mt-1">
          {item.planned_time && (
            <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 bg-dg-well text-dg-muted">
              {item.planned_time}
            </span>
          )}
          <span
            className={`text-[10px] px-1.5 py-0.5 ${
              PRIORITY_COLOR[priority] ?? PRIORITY_COLOR[3]
            }`}
          >
            {PRIORITY_LABEL[priority] ?? "P3"}
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 ${
              item.required
                ? "bg-dg-green/20 text-dg-cyan"
                : "bg-dg-well text-dg-bevel"
            }`}
          >
            {item.required ? "Needed" : "Optional"}
          </span>
          {milestoneTitle ? (
            <span className="text-[10px] px-1.5 py-0.5 bg-fuchsia-500/20 text-fuchsia-300 max-w-[10rem] truncate">
              {milestoneTitle}
            </span>
          ) : (
            item.goal_id && (
              <span className="text-[10px] px-1.5 py-0.5 bg-fuchsia-500/20 text-fuchsia-300">
                Goal
              </span>
            )
          )}
        </span>
      </button>

      {/* Reorder + backlog controls */}
      <div className="flex-shrink-0 flex flex-col items-center gap-0.5">
        <button
          onClick={onMoveUp}
          disabled={!canMoveUp}
          aria-label="Move up"
          className="w-9 h-8 bg-dg-well text-dg-muted hover:text-white disabled:opacity-25 flex items-center justify-center transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 15l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          onClick={onMoveDown}
          disabled={!canMoveDown}
          aria-label="Move down"
          className="w-9 h-8 bg-dg-well text-dg-muted hover:text-white disabled:opacity-25 flex items-center justify-center transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {/* NAMED, not an icon. He was looking straight at it and asked "how can i remove a todo from my
          today tab" — an unlabelled glyph with a tooltip is not a control on a phone. NOT TODAY also
          says what it does without saying "delete", because the todo is kept. */}
      <button
        onClick={onBacklog}
        aria-label="Remove from today — the todo itself is kept"
        title="Remove from today (the todo is kept)"
        className="dg-btn dg-btn-quiet flex-shrink-0 flex items-center gap-1 px-2 py-2 text-[9px]"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 7h18v12H3z" strokeLinejoin="round" />
          <path d="M3 11h18" />
          <path d="M9 3v4M15 3v4" strokeLinecap="round" />
        </svg>
        NOT TODAY
      </button>
    </li>
  );
}
