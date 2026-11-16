// THE FLAME GRID (2026-11-16, his ask) — streaks as a Duolingo-style grid, one tap to mark today.
//
//   "ich will im today tab meine tages, wochen und monatsstreaks als so duolingo flammen sehen in einem raster …
//    die flamme fehlt wenn ich heute/die woche/den monat noch nix gemacht hab, sie ist da wenn ich's erledigt hab
//    und sie ist frozen wenn ich das letzte mal … geskippt hab … wenn ich drauf tipp dann hab ich's erledigt und
//    wenn ich nochmal drauftipp dann ist rückgängig. bei 3x die woche … will ich dass die flamme langsam größer
//    wird pro mal wo ich drauf drücke"
//
// The four states are decided on the server (lib/habits.streakView) because they are streak arithmetic, not
// styling: done · open (grey, waiting for him) · frozen (one period skipped and rescued by the ice — "eine 2.
// chance") · dead (two misses). This file only draws what it is told and sends the tap.
//
// The flame's SIZE carries the period's progress (1/3, 2/3, 3/3), the NUMBER under it carries the streak — his own
// example for a 3×-goal was "6 1/3": six weeks done and one of three days into the seventh.

import { useCallback, useEffect, useState } from "react";
import type { GoalOverview, GoalTile } from "@/lib/goal-overview";

const BUCKETS = [
  ["today", "Heute"],
  ["week", "Diese Woche"],
  ["month", "Dieser Monat"],
] as const;

/** A flame, drawn once and scaled. `frozen` shows ice instead — a snowflake reads as "gerettet" at a glance. */
function Flame({ size, ice }: { size: number; ice?: boolean }) {
  if (ice) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" className="text-sky-400" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
          <path d="M12 6.6 9.6 4.2M12 6.6l2.4-2.4M12 17.4l-2.4 2.4M12 17.4l2.4 2.4" />
        </g>
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.4c2.6 3.3 5.2 5.8 5.2 9.7a5.2 5.2 0 0 1-10.4 0c0-2 .9-3.5 2.1-4.8.3 1.7 1 2.5 1.9 3 .2-2.5-.4-4.8 1.2-7.9z"
        fill="currentColor"
      />
    </svg>
  );
}

function Tile({
  goal,
  busy,
  onToggle,
}: {
  goal: GoalTile;
  busy: boolean;
  onToggle: (id: string) => void;
}) {
  const done = goal.state === "done";
  const frozen = goal.state === "frozen";
  const dead = goal.state === "dead";
  const progress = Math.min(1, goal.target > 0 ? goal.stage / goal.target : 0);
  // 1 of 3 → a small flame, 3 of 3 → full size. Done is always full: the period is settled.
  const size = done || frozen ? 34 : Math.round(18 + 16 * progress);

  const label =
    goal.state === "done"
      ? `${goal.title}: erledigt`
      : goal.state === "frozen"
        ? `${goal.title}: eingefroren — eine Periode ausgelassen, du hast noch eine Chance`
        : goal.state === "dead"
          ? `${goal.title}: gerissen`
          : `${goal.title}: offen`;

  return (
    <button
      onClick={() => onToggle(goal.id)}
      disabled={busy}
      aria-label={label}
      title={label}
      className={`flex flex-col items-center gap-1 border px-1 py-2 transition-colors ${
        busy ? "opacity-40" : "hover:border-dg-cyan"
      } ${
        done
          ? "border-dg-lime/50 bg-dg-lime/10"
          : frozen
            ? "border-sky-500/40 bg-sky-500/5"
            : "border-dg-ink bg-dg-panel-hi/40"
      }`}
    >
      <span className="flex h-9 items-center justify-center text-[9px] leading-[11px] text-dg-bevel">
        {done || frozen ? (
          <Flame size={size} ice={frozen} />
        ) : dead ? (
          <span className="text-dg-bevel-dark">·</span>
        ) : progress > 0 ? (
          <span className="text-orange-400/70">
            <Flame size={size} />
          </span>
        ) : (
          <span className="h-6 w-6 rounded-full border border-dashed border-dg-ink/80" />
        )}
      </span>
      <span className={`w-full truncate text-center text-[9px] ${done ? "text-dg-lime" : "text-gray-200"}`}>
        {goal.title}
      </span>
      <span
        className={`tabular-nums text-[10px] ${
          done ? "text-dg-lime" : frozen ? "text-sky-300" : dead ? "text-dg-bevel-dark" : "text-white/70"
        }`}
      >
        {goal.label}
      </span>
    </button>
  );
}

export function StreakGrid({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<GoalOverview | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/goals/streaks");
      if (!res.ok) return;
      setData((await res.json()) as GoalOverview);
      setError(null);
    } catch {
      // A grid that cannot load is not worth an error banner over his day.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function toggle(id: string): Promise<void> {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch("/api/goals/streaks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goalId: id }),
      });
      const next = (await res.json()) as GoalOverview & { error?: string };
      if (!res.ok) {
        setError(next.error ?? "Der Tap ging nicht durch.");
        return;
      }
      setData(next); // the server returns the grid it just changed — no second guess about the state
      setError(null);
    } catch {
      setError("Der Tap ging nicht durch — keine Verbindung.");
    } finally {
      setBusyId(null);
    }
  }

  if (!data) return null;
  const total = data.today.length + data.week.length + data.month.length;
  if (total === 0) return null;

  return (
    <section className="mt-6 border-t border-dg-ink pt-3">
      <h3 className="mb-2 px-1 text-[11px] uppercase tracking-wide text-dg-bevel">Streaks</h3>
      {BUCKETS.map(([bucket, heading]) => {
        const rows = data[bucket];
        if (rows.length === 0) return null;
        return (
          <div key={bucket} className="mb-3">
            <p className="mb-1 px-1 text-[9px] uppercase tracking-wide text-dg-bevel-dark">{heading}</p>
            <div className="grid grid-cols-3 gap-1.5">
              {rows.map((g) => (
                <Tile key={g.id} goal={g} busy={busyId === g.id} onToggle={(id) => void toggle(id)} />
              ))}
            </div>
          </div>
        );
      })}
      {error && <p className="mt-1 px-1 text-[10px] text-dg-red-hi">{error}</p>}
      <p className="mt-1 px-1 text-[9px] text-dg-bevel-dark">
        Tippen meldet heute · nochmal tippen nimmt zurück · ❄ heißt: eine Periode ausgelassen, eine Chance bleibt
      </p>
    </section>
  );
}
