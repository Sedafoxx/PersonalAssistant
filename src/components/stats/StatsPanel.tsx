"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { STAT_KEYS, type StatKey } from "@/lib/stats";
import type { LifeKpis } from "@/lib/kpi-rules";
// Type-only, so the server module (and the Supabase client inside it) never reaches the browser bundle.
import type { UsageSummary } from "@/lib/usage";
import { MemoryPanel } from "@/components/memory/MemoryPanel";
import { ToolLogPanel } from "@/components/tools/ToolLogPanel";
import { LifeVerdict } from "@/components/stats/LifeVerdict";

// The Stats tab: milestones CRUD per active goal plus a hand-rolled metrics
// dashboard (SVG / CSS only — no chart dependency). One call to
// /api/stats/overview on mount, with explicit loading + error states so the
// panel never renders against undefined data.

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
  /** Whether the streak counts days or weeks (his "mindestens einmal die Woche"). */
  period?: "day" | "week";
  /** The amount a period must reach to count (1 = "a page"). null/undefined = any amount. */
  target?: number | null;
  /** What was recorded on the most recent counting day — "one page" vs "twenty". */
  lastAmount?: number;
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

interface Overview {
  life: {
    totalXp: number;
    level: number;
    xpIntoLevel: number;
    xpForNextLevel: number;
    streak: number;
    statTotals: Record<StatKey, number>;
    entryCount: number;
    tasksXp: number;
    tasksCompleted: number;
  };
  reflectionStreak: number;
  goals: GoalWithMilestones[];
  /** Habit streaks by goal id — absent means no habit goals exist yet. */
  habits?: Record<string, HabitSummaryView>;
  /**
   * Today's phone usage, measured by the app on the device (lib/usage.ts). Null means the tab could not
   * read it, which the panel shows as such rather than as a day without phone use.
   */
  usage?: UsageSummary | null;
  taskTrend: { day: string; planned: number; done: number }[];
  mood: { day: string; mood: number | null }[];
  today: { planned: number; done: number };
  movementToday: DayMovement;
  /**
   * The life board (lib/kpis.ts): consistency per life dimension, the one goal that went quiet, and
   * planned-vs-done split by origin. Optional because the API sources it best-effort.
   */
  kpis?: LifeKpis | null;
  /** The coin balance, so XP can sit beside the scoreboard that actually buys something. */
  coins?: number | null;
  // Today's wins — the summary the Coach tab used to render. Optional in the
  // type on purpose: the card renders from whatever the API managed to gather.
  wins?: {
    habits_done: number;
    habits_total: number;
    reflection_completed: boolean;
    todos_completed: number;
    journaled: boolean;
    mood: number | null;
    lines: string[];
  };
}

interface GoalMovement {
  goal_id: string;
  goal_title: string;
  tasks_done: number;
  tasks_open: number;
  milestones_done: number;
}

interface DayMovement {
  day: string;
  goals: GoalMovement[];
  goalsMoved: number;
  tasksDone: number;
  milestonesDone: number;
}

const STAT_META: Record<StatKey, { label: string; color: string }> = {
  health: { label: "Health", color: "bg-rose-500" },
  focus: { label: "Focus", color: "bg-dg-green" },
  social: { label: "Social", color: "bg-amber-500" },
  creativity: { label: "Creativity", color: "bg-fuchsia-500" },
  discipline: { label: "Discipline", color: "bg-emerald-500" },
};

const MOOD_EMOJI = ["", "😞", "🙁", "😐", "🙂", "😄"];

function shortDay(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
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

  const { life } = data;
  const xpPct =
    life.xpForNextLevel > 0
      ? Math.round((life.xpIntoLevel / life.xpForNextLevel) * 100)
      : 0;
  const maxStat = Math.max(1, ...STAT_KEYS.map((k) => life.statTotals[k] ?? 0));
  const maxTrend = Math.max(1, ...data.taskTrend.map((t) => Math.max(t.planned, t.done)));

  // NOT imported from lib/usage on purpose: that module pulls in the Supabase service client, and this is a
  // client component. Six lines duplicated here is cheaper than a database client in the browser bundle.
  const phoneDuration = (seconds: number): string => {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return `${s}s`;
    const mins = Math.round(s / 60);
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    return mins % 60 ? `${h}h ${mins % 60}min` : `${h}h`;
  };
  const phoneClock = (iso: string | null): string =>
    iso ? new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" }) : "?";
  const usage = data?.usage ?? null;
  const phonePeak = usage ? Math.max(1, ...usage.byHour) : 1;

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="px-4 py-4 pb-16 max-w-xl mx-auto space-y-4">
        {/* THE VERDICT FIRST. Everything below this is detail — and the detail was already here, which is
            why the tab felt like a drawer: numbers without an opinion. */}
        <LifeVerdict kpis={data.kpis} />

        {/* Level + XP — DEMOTED, not deleted. The coin economy is the scoreboard that buys something, so XP
            sits on one line beside the balance instead of owning a panel at the top of a tab about his life.
            Still the long-horizon number; no longer the headline. */}
        <section className="dg-panel px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="text-sm font-bold text-dg-cyan">Lv {life.level}</span>
            <span className="text-[11px] text-dg-bevel tabular-nums truncate">
              {life.totalXp} XP · {life.xpIntoLevel}/{life.xpForNextLevel} bis Lv {life.level + 1}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {typeof data.coins === "number" && (
              <span className="text-sm text-amber-300 tabular-nums" title="Münzen (Rewards)">
                ◈ {data.coins}
              </span>
            )}
            <div className="w-16 h-1.5 bg-dg-panel-hi overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 transition-all"
                style={{ width: `${xpPct}%` }}
              />
            </div>
          </div>
        </section>

        {/* The streak that is still real. "Journal streak" used to sit beside it: a counter over
            journal_entries, and nothing has written to that table since the evening reflection
            replaced the journal — so it was a number frozen at its last value, on a screen whose
            own label ("no journal") contradicted it. Removed rather than repaired: there is no
            journal left to keep a streak for. */}
        {/* A STREAK OF ZERO IS NOT A STAT (2026-10-03). His note asked for exactly this: "der tote
            Journal-Streak bei 0 soll weg". The dead journal_entries counter is already gone (see the note
            above); what remained was this tile showing a bare 0 on a screen whose whole job is to show what
            is moving. Nothing moving, no tile. It reappears the moment there is a real streak. */}
        {data.reflectionStreak > 0 && (
          <section className="grid grid-cols-1 gap-3">
            <div className="dg-panel p-4 text-center">
              <p className="text-2xl">🌙</p>
              <p className="text-2xl font-bold text-dg-cyan tabular-nums">
                {data.reflectionStreak}
              </p>
              <p className="text-[11px] text-dg-bevel mt-0.5">Reflection streak</p>
            </div>
          </section>
        )}

        {/* Today at a glance */}
        <section className="dg-panel p-4">
          <p className="text-[11px] uppercase tracking-wide text-dg-bevel mb-2">
            Today — planned vs done
          </p>
          <p className="text-sm text-dg-muted">
            <span className="font-semibold text-dg-cyan tabular-nums">
              {data.today.done}
            </span>{" "}
            of{" "}
            <span className="font-semibold text-white tabular-nums">
              {data.today.planned}
            </span>{" "}
            tasks complete.
          </p>
        </section>

        {/* Today's wins. This was the Coach tab's "wins card": the numbers were
            still being computed for a screen that no longer existed, which is the
            worst of both worlds — a summary nobody could see. It belongs here,
            next to the rest of the record. */}
        <section className="dg-panel p-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] uppercase tracking-wide text-dg-bevel">
              {"Today's wins"}
            </p>
            {data.wins && (
              <p className="text-[10px] text-dg-bevel-dark tabular-nums">
                {data.wins.habits_done}/{data.wins.habits_total} habits
                {data.wins.journaled ? " · journaled" : ""}
                {data.wins.reflection_completed ? " · reflected" : ""}
              </p>
            )}
          </div>
          {!data.wins || data.wins.lines.length === 0 ? (
            <p className="text-xs text-dg-bevel-dark">
              Nothing logged yet today — the first small thing counts.
            </p>
          ) : (
            <ul className="space-y-1">
              {data.wins.lines.map((line, i) => (
                <li key={i} className="text-xs text-dg-muted leading-relaxed">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Moved forward today — across life dimensions */}
        <MovementToday movement={data.movementToday} />
        {/* Milestones — COLLAPSED, and deliberately not moved: there is no Goals tab to move it to
            (TABS is chat, today, feed, lists, rewards, stats — checked, not assumed), and inventing one is
            his decision, not mine. So the editing surface stays but stops being the third thing he sees on
            a screen that is supposed to tell him how his life is going. */}
        <details>
          <summary className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2 cursor-pointer">
            Goals and milestones — bearbeiten
          </summary>
          {data.goals.length === 0 ? (
            <div className="dg-panel px-4 py-8 text-center">
              <p className="text-sm text-dg-bevel">No active goals yet.</p>
              <p className="text-xs text-dg-bevel-dark mt-1">
                Add milestones once a goal exists to break it into steps.
              </p>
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

        {/* Planned vs done — 14 days */}
        <section className="dg-panel p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-[11px] uppercase tracking-wide text-dg-bevel">
              Planned vs done — 14 days
            </p>
            <div className="flex items-center gap-2 text-[10px] text-dg-bevel">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-dg-green" />
                planned
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-emerald-500" />
                done
              </span>
            </div>
          </div>
          {data.taskTrend.length === 0 ? (
            <p className="text-xs text-dg-bevel-dark">No task activity in this window.</p>
          ) : (
            <>
              <div className="flex items-end gap-1 h-24">
                {data.taskTrend.map((t) => (
                  <div
                    key={t.day}
                    className="flex-1 flex items-end justify-center gap-0.5 h-full"
                    title={`${t.day} · planned ${t.planned}, done ${t.done}`}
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
                {data.taskTrend.reduce((s, t) => s + t.planned, 0)} planned ·{" "}
                {data.taskTrend.reduce((s, t) => s + t.done, 0)} done over 14 days.
              </p>
            </>
          )}
        </section>

        {/* The phone — what it actually did, measured by the app ON the device.
+            Two deliberate choices in this block: the window is stated, because a total without its coverage
+            is how "25 min" read like a whole day when it was one hour; and the hours are shown, because
+            "when" is the question he actually asked ("which apps i use when"). */}
        <section className="dg-panel p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-[11px] uppercase tracking-wide text-dg-bevel">Phone</p>
            {!!usage && usage.sessions > 0 && (
              <span className="text-[11px] text-dg-muted tabular-nums">
                {phoneDuration(usage.totalSeconds)}
              </span>
            )}
          </div>

          {!usage || usage.sessions === 0 ? (
            <p className="text-xs text-dg-bevel leading-relaxed">
              Nothing recorded for today yet. The app uploads every ~30 minutes — “nothing recorded” is not
              the same as “no phone use”.
            </p>
          ) : (
            <>
              <p className="text-xs text-dg-muted mb-3">
                {usage.sessions} session(s), {phoneClock(usage.firstAt)}–{phoneClock(usage.lastAt)}. Measured
                foreground time, not attention: a video playing while you cook counts here too.
              </p>

              <ul className="space-y-1.5">
                {usage.apps.slice(0, 6).map((a) => (
                  <li key={a.package} className="flex items-center gap-2">
                    <span className="w-24 shrink-0 truncate text-xs text-dg-muted">{a.label}</span>
                    <span className="h-2 flex-1 bg-dg-panel-hi overflow-hidden">
                      <span
                        className="block h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500"
                        style={{
                          width: `${Math.max(
                            2,
                            Math.round((a.seconds / Math.max(1, usage.apps[0].seconds)) * 100)
                          )}%`,
                        }}
                      />
                    </span>
                    <span className="w-14 shrink-0 text-right text-[10px] text-dg-bevel tabular-nums">
                      {phoneDuration(a.seconds)}
                    </span>
                  </li>
                ))}
              </ul>

              {/* The 24 hours, so a day's shape is visible and not just its size. */}
              <div className="mt-4 flex items-end gap-[2px] h-12">
                {usage.byHour.map((seconds, hour) => (
                  <span
                    key={hour}
                    title={`${String(hour).padStart(2, "0")}:00 — ${phoneDuration(seconds)}`}
                    className="flex-1 h-full bg-dg-well flex items-end"
                  >
                    <span
                      className="block w-full bg-dg-cyan"
                      style={{ height: `${Math.round((seconds / phonePeak) * 100)}%` }}
                    />
                  </span>
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[9px] text-dg-bevel-dark tabular-nums">
                <span>00</span>
                <span>06</span>
                <span>12</span>
                <span>18</span>
                <span>23</span>
              </div>
            </>
          )}
        </section>

        {/* Life stats */}
        <section className="dg-panel p-4">
          <p className="text-[11px] uppercase tracking-wide text-dg-bevel mb-3">
            Life stats
          </p>
          <div className="space-y-2">
            {STAT_KEYS.map((k) => {
              const v = life.statTotals[k] ?? 0;
              const w = Math.round((v / maxStat) * 100);
              return (
                <div key={k} className="flex items-center gap-2">
                  <span className="w-20 text-xs text-dg-muted">{STAT_META[k].label}</span>
                  <div className="flex-1 h-2 bg-dg-well overflow-hidden">
                    <div
                      className={`h-full ${STAT_META[k].color} transition-all`}
                      style={{ width: `${w}%` }}
                    />
                  </div>
                  <span className="w-8 text-right text-xs text-dg-bevel tabular-nums">
                    {v}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Mood */}
        <section className="dg-panel p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-[11px] uppercase tracking-wide text-dg-bevel">
              Mood — last 14 days
            </p>
            <span className="text-[10px] text-dg-bevel">1 😞 → 5 😄</span>
          </div>
          {data.mood.length === 0 ? (
            <p className="text-xs text-dg-bevel-dark">No mood check-ins yet.</p>
          ) : (
            <>
              <MoodLine mood={data.mood} />
              <div className="flex justify-between mt-1 text-[10px] text-dg-bevel-dark">
                <span>{shortDay(data.mood[0].day)}</span>
                <span>{shortDay(data.mood[data.mood.length - 1].day)}</span>
              </div>
              <p className="mt-2 text-xs text-dg-bevel tabular-nums">
                {data.mood.filter((m) => m.mood != null).length} of {data.mood.length} days
                logged
                {(() => {
                  const logged = data.mood.filter((m) => m.mood != null);
                  if (logged.length === 0) return "";
                  const avg =
                    logged.reduce((s, m) => s + (m.mood ?? 0), 0) / logged.length;
                  return ` · average ${avg.toFixed(1)} ${MOOD_EMOJI[Math.round(avg)] ?? ""}`;
                })()}
              </p>
            </>
          )}
        </section>

        {/* THE RECORD, behind one door. Both of these are the assistant's own bookkeeping — what it
            remembers, and what it actually did — and leaving them open by default is why this tab read as a
            maintenance drawer rather than a readout about his life. Nothing removed, one tap away. */}
        <details className="dg-panel p-4">
          <summary className="text-[11px] uppercase tracking-wide text-dg-bevel cursor-pointer">
            System — was Nova sich merkt, und was es tatsächlich getan hat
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

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// Plain-text rendering of a goal's counts — the accessible fallback so the
// numbers stay readable without relying on the coloured chips.
function movementSummary(g: GoalMovement): string {
  const parts: string[] = [];
  if (g.tasks_done > 0) parts.push(`${g.tasks_done} done`);
  if (g.tasks_open > 0) parts.push(`${g.tasks_open} open`);
  if (g.milestones_done > 0) parts.push(plural(g.milestones_done, "milestone"));
  return `${g.goal_title}: ${parts.join(", ")}`;
}

const CHIP_TONES = {
  done: "bg-emerald-500/15 text-emerald-300",
  open: "bg-dg-panel-hi text-dg-muted",
  milestone: "bg-dg-green/15 text-dg-cyan",
} as const;

function Chip({
  tone,
  children,
}: {
  tone: keyof typeof CHIP_TONES;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] tabular-nums ${CHIP_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

// Which parts of life moved today — one compact, full-width row per goal, so
// the counts read at a glance on a phone. Only non-zero counts render as chips,
// the list is capped so it stays scannable, and every row has a text fallback.
const MOVEMENT_CAP = 6;

function MovementToday({ movement }: { movement: DayMovement }) {
  const shown = movement.goals.slice(0, MOVEMENT_CAP);
  const hidden = Math.max(0, movement.goals.length - shown.length);

  return (
    <section className="dg-panel p-4">
      <p className="text-[11px] uppercase tracking-wide text-dg-bevel mb-2">
        Moved forward today
      </p>

      {movement.goalsMoved === 0 ? (
        <p className="text-sm text-dg-muted">
          Nothing has moved yet today — there is still time. One small step will
          show up here.
        </p>
      ) : (
        <>
          <p className="text-sm text-dg-muted">
            <span className="font-semibold text-dg-cyan tabular-nums">
              {movement.goalsMoved} dimension
              {movement.goalsMoved === 1 ? "" : "s"} moved today
            </span>
          </p>
          <p className="mt-1 text-xs text-dg-bevel tabular-nums">
            {plural(movement.tasksDone, "task")} done
            {movement.milestonesDone > 0
              ? ` · ${plural(movement.milestonesDone, "milestone")} done`
              : ""}
          </p>

          <ul className="mt-3 space-y-1">
            {shown.map((g) => (
              <li
                key={g.goal_id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-[40px] bg-white/[0.03] px-3 py-2"
              >
                <span className="text-sm text-white leading-snug flex-1 min-w-0 break-words">
                  {g.goal_title}
                </span>
                <span className="sr-only">{movementSummary(g)}</span>
                <span
                  aria-hidden="true"
                  className="flex flex-wrap items-center gap-1"
                >
                  {g.tasks_done > 0 && (
                    <Chip tone="done">{g.tasks_done} done</Chip>
                  )}
                  {g.tasks_open > 0 && (
                    <Chip tone="open">{g.tasks_open} open</Chip>
                  )}
                  {g.milestones_done > 0 && (
                    <Chip tone="milestone">
                      {plural(g.milestones_done, "milestone")}
                    </Chip>
                  )}
                </span>
              </li>
            ))}
          </ul>

          {hidden > 0 && (
            <p className="mt-2 text-xs text-dg-bevel">+{hidden} more</p>
          )}
        </>
      )}
    </section>
  );
}

// A local Metric() used to sit here, never referenced since the life board replaced the old tile row.
// Deleted 2026-10-03 (he asked): dead code on a screen under active change is a lie about what renders.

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

  // A 'habit' keeps only a streak; a 'both' goal (his "Punkt 2") keeps a milestone tree AND a streak,
  // so it shows BOTH the progress bar and the streak line — not one instead of the other.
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
        <h4 className="text-sm font-medium text-white leading-snug">
          {goal.title}
          {hasStreak && (
            <span className="ml-1.5 align-middle text-[10px] px-1.5 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-200">
              {isBoth ? "habit + milestones" : "habit"}
            </span>
          )}
        </h4>
        <span className="text-xs text-dg-bevel tabular-nums flex-shrink-0">
          {isBoth
            ? `${habit?.streak ?? 0}${habit?.period === "week" ? "w" : "d"} · ${progress}/${total}`
            : hasStreak
              ? `${habit?.streak ?? 0}${habit?.period === "week" ? "w" : "d"}`
              : `${progress}/${total}`}
        </span>
      </div>

      {/* A streak is derived from the evidence ledger — the days it actually happened. A progress bar
          would imply a finish line, which is the same category error as the dead evening-reflection
          counter this replaced. A 'both' goal gets the bar TOO: its milestones really do have an end. */}
      {hasStreak && (
        <p className="mt-2 text-[11px] text-dg-bevel">
          {habit && habit.total > 0
            ? `🔥 ${habit.streak}-day streak · ${habit.last30}/30 days · ${habit.total} total · from ${
                Object.keys(habit.bySource ?? {}).length
              } source(s)${
                habit.target
                  ? ` · needs ${habit.target}/day${habit.lastAmount ? ` (last: ${habit.lastAmount})` : ""}`
                  : ""
              }`
            : "No evidence yet — a done task, the reflection, or its checklist item counts."}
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

      {/* Steps exist for a habit too (2026-09-24). His own gap list asked for exactly that — "Kein
          Ziel mit Meilensteinen UND Streak gleichzeitig … Zähler und Meilenstein in einem Ziel" — so
          the number above stays the streak while the steps are still visible. The first row says
          which is which, instead of leaving it to be inferred from a missing progress bar. */}
      {goal.milestones.length > 0 && (
        <ul className="mt-3 space-y-1">
          {hasStreak && !hasTree && (
            <li className="text-[10px] uppercase tracking-wide text-dg-bevel-dark px-2">
              Steps — they do not move the number above
            </li>
          )}
          {goal.milestones.map((m) => (
            <li key={m.id} className=" bg-white/[0.03] px-2 py-1.5">
              {editingId === m.id ? (
                <div className="flex flex-col gap-2">
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Milestone title"
                    className="h-10 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan"
                  />
                  <div className="flex gap-2 items-center">
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="h-10 flex-1 bg-transparent text-xs text-dg-muted outline-none border border-dg-bevel-dark px-2"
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
                    className="flex-shrink-0 w-10 h-10 -my-1.5 flex items-center justify-center"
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
                  <button
                    onClick={() => startEdit(m)}
                    className="flex-1 min-w-0 text-left py-1"
                  >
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
                    className="flex-shrink-0 w-10 h-10 flex items-center justify-center text-dg-bevel-dark hover:text-dg-red-hi transition-colors"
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

      {/* Milestones belong to a tree. A 'both' goal HAS a tree (that is its "Punkt 2"), so it gets the
          box; only a plain habit does not, because a habit with a tree is how the two ways of counting
          progress got mixed up in the first place. */}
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
            className="flex-shrink-0 h-10 px-3 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-xs font-medium text-white transition-colors"
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

// Hand-rolled SVG line chart for mood. Gaps (null) break the line; each logged
// point gets a dot so a glance still reads the shape.
function MoodLine({ mood }: { mood: { day: string; mood: number | null }[] }) {
  const W = 320;
  const H = 80;
  const pad = 6;
  const n = mood.length;
  const x = (i: number) => (n <= 1 ? W / 2 : pad + (i / (n - 1)) * (W - pad * 2));
  const y = (v: number) => H - pad - ((v - 1) / 4) * (H - pad * 2);

  // Build contiguous segments so null days do not draw a misleading line.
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
      aria-label="Mood over the last 14 days"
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
        m.mood == null ? null : (
          <circle key={m.day} cx={x(i)} cy={y(m.mood)} r="2.5" fill="#c7d2fe" />
        )
      )}
    </svg>
  );
}
