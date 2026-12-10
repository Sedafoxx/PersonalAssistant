"use client";

import { useCallback, useEffect, useState } from "react";
import type { LifeKpis } from "@/lib/kpi-rules";
import { MemoryPanel } from "@/components/memory/MemoryPanel";
import { ToolLogPanel } from "@/components/tools/ToolLogPanel";
import { LifeVerdict, type WeekWordsView } from "@/components/stats/LifeVerdict";

// THE STATS WINDOW, REWORKED (2026-12-06).
//
// His words: "the On Track and Quiet rectangles are out of bound. and also there are so many random stats. i think
// a rework is long overdue. look at the current state of this app and rework a more suitable stat window."
//
// THE STATE OF THE APP, measured before anything was removed (scripts/_probe-stats-live.ts):
//   · `journal_entries` — the source of the five "Life stats" categories — last written 2026-09-06, three months
//     ago. Those bars were a fossil: five coloured rectangles that could never move again.
//   · the "Phone" card read `app_usage`, written by the Android app, which is discontinued; the query does not even
//     resolve in this project, so the card said "nothing recorded today" forever.
//   · "Today at a glance", "Today's wins" and "Moved forward today" were three cards about the same day.
//   · meanwhile the ONE store that knows what he did — `goal_evidence.note`, which holds "Beinpresse 3×12 @ 90 kg"
//     — was not on the tab at all, and the eight live streaks were only visible one tap deep inside a goal editor.
//
// So this page answers three questions, in this order, and nothing else:
//   1. AM I CONSISTENT?  → the verdict (this week against his own 28-day rate) and every streak with its week.
//   2. WHAT DID I DO?    → the 14-day planned-vs-done shape, and the ledger's own notes, day by day.
//   3. HOW WAS I?        → the mood line, with the reflection streak that feeds it.
// Everything that is bookkeeping (memory, tool log) and everything that is editing (goals, milestones) sits behind
// a closed door at the bottom — it is the record, not the readout.

interface Milestone {
  id: string;
  goal_id: string;
  title: string;
  target_date: string | null;
  position: number;
  done: boolean;
  done_at: string | null;
  created_at: string;
}

/** A habit's number: a streak computed from the evidence ledger (lib/habits.ts). */
interface HabitSummaryView {
  streak: number;
  last7: number;
  last30: number;
  total: number;
  lastDay: string | null;
  bySource?: Record<string, number>;
  /** Whether the streak counts days or weeks ("mindestens einmal die Woche"). */
  period?: "day" | "week" | "month";
  /** The amount a period must reach to count (1 = "a page"). null/undefined = any amount. */
  target?: number | null;
  /** Days in the CURRENT period (2026-12-05): "diese Woche 2/3". */
  periodDone?: number;
  /** Weekdays this habit rests on (0=Sun…6=Sat), 2026-12-06. */
  restDays?: number[];
  /** Days of the current Mon–Sun week with evidence, and how many days that week HAS (rest days excluded). */
  weekDone?: number;
  weekActiveDays?: number;
  restToday?: boolean;
  /** What was recorded on the most recent counting day — "one page" vs "twenty". */
  lastAmount?: number;
  recentNotes?: { day: string; note: string }[];
}

interface GoalWithMilestones {
  id: string;
  title: string;
  description: string | null;
  cadence: string | null;
  target: number | null;
  progress: number;
  status: string;
  /** 'habit' has no milestone tree (progress = evidence days); 'both' has a tree AND a streak. */
  kind?: "tree" | "habit" | "both";
  created_at: string;
  updated_at: string;
  milestones: Milestone[];
}

/** One day of the ledger that carries a note — "what I actually did" (lib/stats-notes.ts). */
interface LedgerNoteView {
  day: string;
  goal: string;
  note: string;
}

interface Overview {
  reflectionStreak: number;
  goals: GoalWithMilestones[];
  /** Habit streaks by goal id — absent means no habit goals exist yet. */
  habits?: Record<string, HabitSummaryView>;
  ledgerNotes: LedgerNoteView[];
  /** This week's reflections, quoted — "it is more of a feeling and how i report" (2026-12-06). */
  weekWords: WeekWordsView[];
  taskTrend: { day: string; planned: number; done: number }[];
  mood: { day: string; mood: number | null }[];
  today: { planned: number; done: number };
  /** The life board (lib/kpis.ts): consistency per dimension and the one goal that went quiet. */
  kpis?: LifeKpis | null;
}

const MOOD_EMOJI = ["", "😞", "🙁", "😐", "🙂", "😄"];

function shortDay(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString("de-AT", { day: "numeric", month: "short" });
}

/** "3 Wochen" / "9 Tage" — a streak counts PERIODS, so the unit has to say which one. */
function streakWords(streak: number, period: HabitSummaryView["period"]): string {
  if (period === "week") return `${streak} ${streak === 1 ? "Woche" : "Wochen"}`;
  if (period === "month") return `${streak} ${streak === 1 ? "Monat" : "Monate"}`;
  return `${streak} ${streak === 1 ? "Tag" : "Tage"}`;
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="dg-panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-3">
        <p className="text-[11px] uppercase tracking-wide text-dg-bevel">{title}</p>
        {hint && <p className="text-[10px] text-dg-bevel-dark">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export function StatsPanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/stats/overview");
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const json = (await res.json()) as Overview;
      setData(json);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-dg-cyan border-t-transparent animate-spin" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="px-4 py-4 max-w-xl mx-auto">
          <div className="bg-dg-red/10 border border-red-500/30 p-4 text-sm text-red-300">
            <p>Could not load your stats: {error}</p>
            <button
              onClick={() => {
                setLoading(true);
                fetchOverview();
              }}
              className="mt-2 text-xs underline"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const maxTrend = Math.max(1, ...data.taskTrend.map((t) => Math.max(t.planned, t.done)));
  const planned14 = data.taskTrend.reduce((s, t) => s + t.planned, 0);
  const done14 = data.taskTrend.reduce((s, t) => s + t.done, 0);

  const habitRows = data.goals
    .filter((g) => g.kind === "habit" || g.kind === "both")
    .map((goal) => ({ goal, summary: data.habits?.[goal.id] ?? null }))
    .sort((a, b) => (b.summary?.streak ?? 0) - (a.summary?.streak ?? 0));

  const moodLogged = data.mood.filter((m) => m.mood != null);
  const moodAvg =
    moodLogged.length > 0
      ? moodLogged.reduce((s, m) => s + (m.mood ?? 0), 0) / moodLogged.length
      : null;

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="px-4 py-4 pb-16 max-w-xl mx-auto space-y-4">
        {/* 1a — THE WEEK, IN HIS WORDS. Not a department score: the sentences he typed in the evening, the odd
            promise he made, and the ONE goal the ledger says went quiet. */}
        <LifeVerdict kpis={data.kpis} weekWords={data.weekWords} />

        {/* 1b — THE STREAKS, all of them, on one screen. They used to be buried one tap deep in the goal editor,
            which is why the tab could feel like a drawer: the numbers that ARE the habit system were invisible. */}
        <Section
          title="Streaks"
          hint={`${habitRows.length} Ziele · ${data.reflectionStreak} Tage Reflexion`}
        >
          {habitRows.length === 0 ? (
            <p className="text-sm text-dg-bevel">
              Noch kein Ziel mit Streak. Sag Nova &bdquo;ich will 3× pro Woche ins Gym&ldquo; — sie legt es an.
            </p>
          ) : (
            <ul className="space-y-3">
              {habitRows.map(({ goal, summary }) => {
                const s = summary;
                const periodDone = s?.periodDone ?? 0;
                const target = s?.target ?? null;
                // THE DENOMINATOR DEPENDS ON THE HABIT (2026-12-06). A weekly target says "3/3"; a DAILY habit with
                // rest days says "3/5" — five ACTIVE weekdays, because the weekend is off. Before this, "3 von 5" was
                // a weekly target that only counted once the week was over, which is the mechanic he reported missing.
                const week =
                  s && target
                    ? `diese Woche ${Math.min(periodDone, target)}/${target}`
                    : s && s.restDays?.length
                      ? `diese Woche ${s.weekDone ?? 0}/${s.weekActiveDays ?? 7}`
                      : s
                        ? `${s.last7}/7 Tage`
                        : "noch keine Daten";
                const restNote = s?.restDays?.length
                  ? s.restToday
                    ? "heute frei"
                    : `${s.restDays.map((d) => ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][d]).join("+")} frei`
                  : null;
                const pct = s ? Math.min(100, Math.round((s.last30 / 30) * 100)) : 0;
                return (
                  <li key={goal.id} className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="min-w-0 flex-1 truncate text-sm text-white">{goal.title}</span>
                      {s && (
                        <span className="shrink-0 text-xs tabular-nums text-amber-200">
                          🔥 {streakWords(s.streak, s.period)}
                        </span>
                      )}
                      <span className="shrink-0 text-[11px] tabular-nums text-dg-bevel">{week}</span>
                      {restNote && <span className="shrink-0 text-[10px] text-dg-bevel-dark">{restNote}</span>}
                    </div>
                    <div className="mt-1 h-1.5 bg-dg-well overflow-hidden">
                      <div
                        className="h-full bg-emerald-500/80 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {s?.recentNotes?.[0] && (
                      <p className="mt-1 text-[10px] text-dg-bevel-dark truncate">
                        zuletzt {shortDay(s.recentNotes[0].day)}: {s.recentNotes[0].note}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {/* 2a — THE SHAPE OF THE FORTNIGHT: what was planned, what got finished. One chart, one line of numbers. */}
        <Section title="Erledigt" hint="14 Tage">
          {data.taskTrend.length === 0 ? (
            <p className="text-xs text-dg-bevel-dark">Keine Aufgaben in diesem Fenster.</p>
          ) : (
            <>
              <div className="flex items-end gap-1 h-24">
                {data.taskTrend.map((t) => (
                  <div
                    key={t.day}
                    className="flex-1 flex items-end justify-center gap-0.5 h-full"
                    title={`${t.day} · geplant ${t.planned}, erledigt ${t.done}`}
                  >
                    <div
                      className="w-1/2 bg-dg-green/70"
                      style={{ height: `${(t.planned / maxTrend) * 100}%`, minHeight: "2px" }}
                    />
                    <div
                      className="w-1/2 bg-emerald-500/80"
                      style={{ height: `${(t.done / maxTrend) * 100}%`, minHeight: "2px" }}
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-between mt-1 text-[10px] text-dg-bevel-dark">
                <span>{shortDay(data.taskTrend[0].day)}</span>
                <span>{shortDay(data.taskTrend[data.taskTrend.length - 1].day)}</span>
              </div>
              <p className="mt-2 text-xs text-dg-bevel tabular-nums">
                {done14} von {planned14} erledigt in 14 Tagen · heute {data.today.done}/{data.today.planned}
              </p>
              <p className="mt-1 flex items-center gap-3 text-[10px] text-dg-bevel-dark">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-dg-green/70" /> geplant
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 bg-emerald-500/80" /> erledigt
                </span>
              </p>
            </>
          )}
        </Section>

        {/* 2b — WHAT ACTUALLY HAPPENED, in her own notes: "Beinpresse 3×12 @ 90 kg". This is the card the tab was
            missing; it is also the answer to the question he actually asks ("was hab ich am Chest-Tag gemacht"). */}
        <Section title="Notiert" hint="aus dem Ledger, pro Tag eine Zeile">
          {data.ledgerNotes.length === 0 ? (
            <p className="text-xs text-dg-bevel leading-relaxed">
              Noch keine Details — sie entstehen im Chat („hab heute Beine gemacht: 12×40, 12×50, 12×70&ldquo;),
              nicht in einem Formular.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {data.ledgerNotes.map((n) => (
                <li key={`${n.day}|${n.goal}`} className="flex gap-2.5">
                  <span className="shrink-0 w-11 pt-0.5 text-[10px] tabular-nums text-dg-bevel-dark">
                    {shortDay(n.day)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[9px] uppercase tracking-wide text-dg-bevel-dark">{n.goal}</p>
                    <p className="text-xs text-dg-muted leading-relaxed break-words">{n.note}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {/* 3 — HOW I WAS. The mood is an instrument only when it has readings, and the line says how many it has. */}
        <Section
          title="Stimmung"
          hint={
            moodLogged.length > 0
              ? `${moodLogged.length}/${data.mood.length} Tage${
                  moodAvg != null ? ` · Ø ${moodAvg.toFixed(1)} ${MOOD_EMOJI[Math.round(moodAvg)] ?? ""}` : ""
                }`
              : "14 Tage"
          }
        >
          {data.mood.length === 0 ? (
            <p className="text-xs text-dg-bevel-dark">Noch keine Abendreflexion.</p>
          ) : (
            <>
              <MoodLine mood={data.mood} />
              <div className="flex justify-between mt-1 text-[10px] text-dg-bevel-dark">
                <span>{shortDay(data.mood[0].day)}</span>
                <span>{shortDay(data.mood[data.mood.length - 1].day)}</span>
              </div>
            </>
          )}
        </Section>

        {/* THE EDITING, behind a door: goals and milestones are a workspace, not a statistic. */}
        <details>
          <summary className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2 cursor-pointer">
            Ziele & Meilensteine — bearbeiten
          </summary>
          {data.goals.length === 0 ? (
            <div className="dg-panel px-4 py-8 text-center">
              <p className="text-sm text-dg-bevel">Noch kein aktives Ziel.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.goals.map((goal) => (
                <GoalCard
                  key={goal.id}
                  goal={goal}
                  habit={data.habits?.[goal.id] ?? null}
                  onChanged={fetchOverview}
                />
              ))}
            </div>
          )}
        </details>

        {/* THE BOOKKEEPING, behind a door: what she remembers, and what she actually did. */}
        <details className="dg-panel p-4">
          <summary className="text-[11px] uppercase tracking-wide text-dg-bevel cursor-pointer">
            System — was Nova sich merkt, und was sie tatsächlich getan hat
          </summary>
          <div className="mt-3 space-y-4">
            <MemoryPanel />
            <ToolLogPanel />
          </div>
        </details>
      </div>
    </div>
  );
}

function GoalCard({
  goal,
  habit,
  onChanged,
}: {
  goal: GoalWithMilestones;
  habit: HabitSummaryView | null;
  onChanged: () => Promise<void> | void;
}) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");

  // A 'habit' keeps only a streak; a 'both' goal (his "Punkt 2") keeps a milestone tree AND a streak, so it shows
  // BOTH the progress bar and the streak — not one instead of the other.
  const hasStreak = goal.kind === "habit" || goal.kind === "both";
  const hasTree = goal.kind !== "habit";
  const isBoth = goal.kind === "both";
  const total = goal.target && goal.target > 0 ? goal.target : goal.milestones.length;
  const progress = goal.progress ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((progress / total) * 100)) : 0;

  async function addMilestone() {
    const clean = input.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      await fetch("/api/milestones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal_id: goal.id, title: clean }),
      });
      setInput("");
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function toggle(m: Milestone) {
    setBusy(true);
    try {
      await fetch(`/api/milestones/${m.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done: !m.done }),
      });
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function remove(m: Milestone) {
    setBusy(true);
    try {
      await fetch(`/api/milestones/${m.id}`, { method: "DELETE" });
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  function startEdit(m: Milestone) {
    setEditingId(m.id);
    setEditTitle(m.title);
    setEditDate(m.target_date ?? "");
  }

  async function saveEdit(id: string) {
    setBusy(true);
    try {
      await fetch(`/api/milestones/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editTitle.trim() || undefined,
          target_date: editDate || null,
        }),
      });
      setEditingId(null);
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dg-panel p-4">
      <div className="flex items-start justify-between gap-2">
        <h4 className="min-w-0 text-sm font-medium text-white leading-snug break-words">
          {goal.title}
          {hasStreak && (
            <span className="ml-1.5 align-middle text-[10px] px-1.5 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-200">
              {isBoth ? "habit + milestones" : "habit"}
            </span>
          )}
        </h4>
        <span className="shrink-0 text-xs text-dg-bevel tabular-nums">
          {isBoth
            ? `${habit?.streak ?? 0}${habit?.period === "week" ? "w" : "d"} · ${progress}/${total}`
            : hasStreak
              ? `${habit?.streak ?? 0}${habit?.period === "week" ? "w" : "d"}`
              : `${progress}/${total}`}
        </span>
      </div>

      {hasStreak && (
        <p className="mt-2 text-[11px] text-dg-bevel leading-relaxed">
          {habit && habit.total > 0
            ? `🔥 ${streakWords(habit.streak, habit.period)} · ${habit.last30}/30 Tage · ${habit.total} gesamt${
                habit.target ? ` · Vorgabe ${habit.target}` : ""
              }`
            : "Noch keine Evidenz — ein erledigter Task, die Reflexion oder ein Häkchen zählt."}
        </p>
      )}
      {hasTree && (
        <div className="mt-2 h-2 bg-dg-panel-hi overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {goal.milestones.length > 0 && (
        <ul className="mt-3 space-y-1">
          {hasStreak && !hasTree && (
            <li className="text-[10px] uppercase tracking-wide text-dg-bevel-dark px-2">
              Schritte — sie bewegen die Zahl oben nicht
            </li>
          )}
          {goal.milestones.map((m) => (
            <li key={m.id} className="bg-white/[0.03] px-2 py-1.5">
              {editingId === m.id ? (
                <div className="flex flex-col gap-2">
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Milestone title"
                    className="h-10 min-w-0 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan"
                  />
                  <div className="flex gap-2 items-center">
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="h-10 flex-1 min-w-0 bg-transparent text-xs text-dg-muted outline-none border border-dg-bevel-dark px-2"
                    />
                    <button
                      onClick={() => saveEdit(m.id)}
                      disabled={busy}
                      className="h-10 px-3 bg-dg-green text-white text-xs font-medium disabled:opacity-40"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditingId(null)}
                      className="h-10 px-3 bg-dg-well text-dg-muted text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => toggle(m)}
                    aria-label={m.done ? "Mark undone" : "Mark done"}
                    className="shrink-0 w-10 h-10 -my-1.5 flex items-center justify-center"
                  >
                    <span
                      className={`w-5 h-5 border flex items-center justify-center ${
                        m.done ? "bg-dg-green border-indigo-600" : "border-gray-600"
                      }`}
                    >
                      {m.done && (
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
                  <button onClick={() => startEdit(m)} className="flex-1 min-w-0 text-left py-1">
                    <span
                      className={`block text-sm truncate ${
                        m.done ? "line-through text-dg-bevel-dark" : "text-white"
                      }`}
                    >
                      {m.title}
                    </span>
                    {m.target_date && (
                      <span className="block text-[10px] text-dg-bevel mt-0.5">
                        Target {m.target_date}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => remove(m)}
                    aria-label="Delete milestone"
                    className="shrink-0 w-10 h-10 flex items-center justify-center text-dg-bevel-dark hover:text-dg-red-hi transition-colors"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {hasTree && (
        <div className="mt-3 flex gap-2 items-center">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addMilestone()}
            placeholder="Add a milestone…"
            className="flex-1 min-w-0 h-10 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan"
          />
          <button
            onClick={addMilestone}
            disabled={!input.trim() || busy}
            className="shrink-0 h-10 px-3 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-xs font-medium text-white transition-colors"
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

// Hand-rolled SVG line chart for mood. Gaps (null) break the line; each logged point gets a dot so a glance still
// reads the shape.
function MoodLine({ mood }: { mood: { day: string; mood: number | null }[] }) {
  const W = 320;
  const H = 80;
  const pad = 6;
  const n = mood.length;
  const x = (i: number) => (n <= 1 ? W / 2 : pad + (i / (n - 1)) * (W - pad * 2));
  const y = (v: number) => H - pad - ((v - 1) / 4) * (H - pad * 2);

  const segments: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] = [];
  mood.forEach((m, i) => {
    if (m.mood == null) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push({ x: x(i), y: y(m.mood) });
    }
  });
  if (current.length) segments.push(current);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-20"
      preserveAspectRatio="none"
      role="img"
      aria-label="Stimmung der letzten 14 Tage"
    >
      {[1, 3, 5].map((v) => (
        <line
          key={v}
          x1={0}
          x2={W}
          y1={y(v)}
          y2={y(v)}
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="1"
        />
      ))}
      {segments.map((seg, i) => (
        <polyline
          key={i}
          fill="none"
          stroke="#818cf8"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={seg.map((p) => `${p.x},${p.y}`).join(" ")}
        />
      ))}
      {mood.map((m, i) =>
        m.mood == null ? null : <circle key={m.day} cx={x(i)} cy={y(m.mood)} r="2.5" fill="#c7d2fe" />
      )}
    </svg>
  );
}
