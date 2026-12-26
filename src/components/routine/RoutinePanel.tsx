"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultRoutineFor } from "@/lib/routines";
import { WakePlaylist } from "./WakePlaylist";
import { LightControl } from "./LightControl";

// THE ROUTINE TAB (2026-11-29). His ask, verbatim: "i can create a routine and i can build routine blocks. when i
// then start the timer, the routine starts with the first routine block e.g. stretching. it is a timer going to 5
// minutes. when it goes over 5 minutes the number becomes red. when i press a button called Done, it moves on to
// the next routine block … basically what i am hoping is that this will help me streamline my morning."
//
// TWO MODES, ONE SCREEN:
//   · BUILD — add blocks (title + minutes, optionally the streak it advances), reorder, delete.
//   · RUN   — one block at a time, a countdown, and Done. Over the planned minutes the number turns red and counts
//             the OVERTIME UP ("+1:20"), because a timer that freezes tells you nothing about how far behind you are.
//
// THE CLOCK IS A TIMESTAMP, NOT A COUNTER. `blockStartedAt` is stored (localStorage) and the number on screen is
// derived from it, so switching tabs, locking the phone or reloading loses nothing and drifts nothing — the ticker
// only decides when to re-render.
//
// Pressing Done on a block that names a streak counts that streak (his decision): the server writes it once per
// day, whatever door wrote the day first — see lib/routines.ts completeBlock.

interface Block {
  id: string;
  routine_id: string;
  title: string;
  minutes: number;
  position: number;
  goal_id: string | null;
  goal_title: string | null;
}

interface Routine {
  id: string;
  title: string;
  position: number;
  blocks: Block[];
}

interface StreakRef {
  id: string;
  title: string;
}

interface RunState {
  routineId: string;
  index: number;
  startedAt: number;
  blockStartedAt: number;
  /** Blocks already finished in this run, with how long they really took. */
  finished: { title: string; seconds: number }[];
}

const RUN_KEY = "pa:routineRun";

function readRun(): RunState | null {
  try {
    const raw = localStorage.getItem(RUN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RunState;
    if (!parsed?.routineId || typeof parsed.blockStartedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeRun(run: RunState | null): void {
  try {
    if (run) localStorage.setItem(RUN_KEY, JSON.stringify(run));
    else localStorage.removeItem(RUN_KEY);
  } catch {
    // storage unavailable — the run simply does not survive a reload
  }
}

/** 5:00 counts down; -1:20 shows the overtime. */
function clock(totalSeconds: number): string {
  const negative = totalSeconds < 0;
  const abs = Math.abs(totalSeconds);
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return `${negative ? "−" : ""}${m}:${String(s).padStart(2, "0")}`;
}

export function RoutinePanel() {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [streaks, setStreaks] = useState<StreakRef[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  // run state
  const [run, setRun] = useState<RunState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState<string | null>(null);
  const tipped = useRef<number>(-1);

  // editor state
  const [newRoutine, setNewRoutine] = useState("");
  const [blockTitle, setBlockTitle] = useState("");
  const [blockMinutes, setBlockMinutes] = useState(5);
  const [blockGoal, setBlockGoal] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/routine");
      const data = (await res.json()) as { routines?: Routine[]; streaks?: StreakRef[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      const list = data.routines ?? [];
      setRoutines(list);
      setStreaks(data.streaks ?? []);
      setError(null);
      // THE DEFAULT TAB IS THE ONE FOR THIS HOUR (2026-12-16): abend routine from 16:00, morgen routine from
      // 04:00. A selection he made (or a run in progress) is never overwritten — `prev ??` and the stored run.
      setSelected((prev) => prev ?? readRun()?.routineId ?? defaultRoutineFor(list));
    } catch (err) {
      setError((err as Error).message);
      setRoutines([]);
    }
  }, []);

  useEffect(() => {
    void load();
    const stored = readRun();
    if (stored) {
      setRun(stored);
      setSelected(stored.routineId);
    }
  }, [load]);

  // One ticker for the whole panel; the number is derived from the timestamp, never accumulated.
  useEffect(() => {
    if (!run) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [run]);

  const routine = useMemo(
    () => routines?.find((r) => r.id === (run?.routineId ?? selected)) ?? routines?.[0] ?? null,
    [routines, run, selected]
  );
  const block = run && routine ? routine.blocks[run.index] ?? null : null;

  const elapsed = block && run ? Math.floor((now - run.blockStartedAt) / 1000) : 0;
  const remaining = block ? block.minutes * 60 - elapsed : 0;
  const over = !!block && remaining < 0;

  // A short buzz at the moment the block tips over — the phone is usually on the sink, not in his hand.
  useEffect(() => {
    if (!run || !block) return;
    if (over && tipped.current !== run.index) {
      tipped.current = run.index;
      try {
        navigator.vibrate?.(40);
      } catch {
        // no vibration API — the red number already says it
      }
    }
    if (!over && tipped.current === run.index) tipped.current = -1;
  }, [over, run, block]);

  function start(next: RunState | null) {
    setRun(next);
    writeRun(next);
    setNote(null);
    tipped.current = -1;
  }

  function startRoutine(target: Routine) {
    if (target.blocks.length === 0) {
      setNote("Diese Routine hat noch keine Blöcke.");
      return;
    }
    setSelected(target.id);
    const at = Date.now();
    start({
      routineId: target.id,
      index: 0,
      startedAt: at,
      blockStartedAt: at,
      finished: [],
    });
    // THE MUSIC (2026-12-25). Starting a routine was pure client state until now — the server never heard about
    // it, so there was nothing to hang the wake-up playlist on. Fired and not awaited: a 5-minute stretch must not
    // wait for Amazon, and the server itself decides whether THIS routine earns music (only the "morgen" one).
    void fetch("/api/routine/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ routineId: target.id, routineTitle: target.title }),
    }).catch(() => {
      // the stopwatch runs whether or not Alexa answers
    });
  }

  function advance(kind: "done" | "skip") {
    if (!run || !routine || !block) return;
    const seconds = Math.max(0, Math.floor((Date.now() - run.blockStartedAt) / 1000));

    // The streak is counted for a DONE block only — a skipped one did not happen.
    if (kind === "done") {
      void fetch("/api/routine/done", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockId: block.id }),
      })
        .then((res) => res.json())
        .then((data: { recorded?: boolean; alreadyRecorded?: boolean; goalTitle?: string | null }) => {
          if (data.recorded && data.goalTitle) setNote(`„${data.goalTitle}" ist für heute gezählt.`);
          else if (data.alreadyRecorded && data.goalTitle) setNote(`„${data.goalTitle}" war heute schon gezählt.`);
        })
        .catch(() => {
          // the stopwatch must not stop because a write failed
        });
    }

    const finished =
      kind === "done" ? [...run.finished, { title: block.title, seconds }] : run.finished;
    const nextIndex = run.index + 1;
    if (nextIndex >= routine.blocks.length) {
      start(null);
      setNote(
        kind === "done"
          ? `Routine fertig — ${finished.length} Block${finished.length === 1 ? "" : "s"} in ${clock(
              Math.floor((Date.now() - run.startedAt) / 1000)
            )}.`
          : "Routine beendet."
      );
      return;
    }
    start({ ...run, index: nextIndex, blockStartedAt: Date.now(), finished });
  }

  async function post(body: Record<string, unknown>, method: "POST" | "PATCH" | "DELETE" = "POST"): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch("/api/routine", {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "DELETE" ? undefined : JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      await load();
      setError(null);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addRoutine() {
    const clean = newRoutine.trim();
    if (!clean) return;
    if (await post({ title: clean })) setNewRoutine("");
  }

  async function addBlockToRoutine() {
    if (!routine) return;
    const clean = blockTitle.trim();
    if (!clean) return;
    const ok = await post({
      routineId: routine.id,
      block: { title: clean, minutes: blockMinutes, goal_id: blockGoal || null },
    });
    if (ok) {
      setBlockTitle("");
      setBlockGoal("");
      setBlockMinutes(5);
    }
  }

  async function removeBlock(id: string) {
    await fetch(`/api/routine?blockId=${encodeURIComponent(id)}`, { method: "DELETE" })
      .then(() => load())
      .catch(() => undefined);
  }

  // ---------------------------------------------------------------- render ---

  const header = (
    <div className="dg-panel p-4">
      <h2 className="text-sm font-semibold text-white">Routine</h2>
      <p className="text-xs text-dg-muted mt-0.5">
        Eine Abfolge mit Timer. „Done“ schaltet weiter; über der Zeit wird die Zahl rot.
      </p>
    </div>
  );

  // THE TAB CONTAINER IS `overflow-hidden` (page.tsx), SO EVERY PANEL OWNS ITS OWN SCROLLING (2026-12-05).
  //
  // His report: "i cannot scroll in the routine tab". TodayPanel does this with `h-full overflow-y-auto
  // overscroll-contain`; this panel had no overflow at all, so anything past the first screen was clipped and
  // unreachable — the routine list, the block editor, the stop button. The classes go on the ROOT element of each
  // render path (loading, run, build), because that is the only thing the tab container gives a height to.
  const SCROLL = "h-full overflow-y-auto overscroll-contain";

  if (routines === null) {
    return (
      <div className={`${SCROLL} px-4 py-6 max-w-xl mx-auto`}>
        {header}
        <div className="flex items-center justify-center h-24">
          <div className="w-5 h-5 border-2 border-dg-cyan border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  // --- RUN -------------------------------------------------------------------
  if (run && routine && block) {
    const total = routine.blocks.length;
    return (
      <div className={`${SCROLL} px-4 py-4 pb-16 max-w-xl mx-auto space-y-4`}>
        <div className="dg-panel p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold text-white truncate">{routine.title}</h2>
            <span className="text-xs text-dg-bevel shrink-0">
              Block {run.index + 1} von {total}
            </span>
          </div>
          <h3 className="mt-4 text-xl font-semibold text-white break-words">{block.title}</h3>
          {block.goal_title && (
            <p className="mt-1 text-xs text-dg-cyan">zählt die Streak „{block.goal_title}“</p>
          )}
          <div
            className={`mt-4 text-6xl font-bold tabular-nums leading-none ${
              over ? "text-dg-red-hi" : "text-dg-cyan"
            }`}
            aria-live="off"
          >
            {clock(remaining)}
          </div>
          <p className="mt-2 text-xs text-dg-bevel">
            {over
              ? `über der Zeit — geplant waren ${block.minutes} Min`
              : `${block.minutes} Minuten geplant`}
          </p>

          <div className="mt-5 flex gap-2">
            <button
              onClick={() => advance("done")}
              className="flex-1 h-14 bg-dg-green hover:bg-dg-lime text-white font-semibold text-sm transition-colors"
            >
              Done
            </button>
            <button
              onClick={() => advance("skip")}
              className="h-14 px-4 bg-dg-well text-dg-muted hover:text-white text-sm transition-colors"
            >
              Skip
            </button>
          </div>
          <button
            onClick={() => {
              start(null);
              setNote("Routine abgebrochen.");
            }}
            className="mt-2 w-full h-10 text-xs text-dg-bevel hover:text-white transition-colors"
          >
            Stopp
          </button>
        </div>

        {note && <p className="text-xs text-dg-cyan px-1">{note}</p>}

        <ul className="space-y-1">
          {routine.blocks.map((b, i) => (
            <li
              key={b.id}
              className={`px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                i < run.index
                  ? "text-dg-bevel-dark line-through"
                  : i === run.index
                  ? "bg-dg-panel-hi/60 text-white"
                  : "text-dg-bevel"
              }`}
            >
              <span className="truncate">
                {i + 1}. {b.title}
              </span>
              <span className="tabular-nums shrink-0">{b.minutes} Min</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // --- BUILD -----------------------------------------------------------------
  return (
    <div className={`${SCROLL} px-4 py-4 pb-16 max-w-xl mx-auto space-y-4`}>
      {header}

      {error && (
        <div className="bg-dg-red/10 border border-red-500/30 p-3 text-xs text-red-300">{error}</div>
      )}
      {note && <p className="text-xs text-dg-cyan px-1">{note}</p>}

      {routines.length === 0 ? (
        <div className="dg-panel p-4 space-y-3">
          <p className="text-sm text-white">Noch keine Routine.</p>
          <p className="text-xs text-dg-bevel">
            Eine Morgenroutine ist eine Abfolge: z. B. Stretching 5 Min, Meditation 10 Min, Duschen 10 Min.
          </p>
          <div className="flex gap-2">
            <input
              value={newRoutine}
              onChange={(e) => setNewRoutine(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addRoutine()}
              placeholder="Name, z. B. Morgenroutine"
              className="flex-1 min-w-0 h-11 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan transition-colors"
            />
            <button
              onClick={addRoutine}
              disabled={!newRoutine.trim() || busy}
              className="h-11 px-4 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-sm text-white transition-colors"
            >
              Anlegen
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Which routine */}
          <div className="flex gap-1 flex-wrap">
            {routines.map((r) => (
              <button
                key={r.id}
                onClick={() => setSelected(r.id)}
                className={`h-9 px-3 text-xs transition-colors ${
                  routine?.id === r.id
                    ? "bg-dg-green text-white"
                    : "bg-dg-well text-dg-muted hover:text-white"
                }`}
              >
                {r.title}
              </button>
            ))}
            <div className="flex gap-1 items-center ml-auto">
              <input
                value={newRoutine}
                onChange={(e) => setNewRoutine(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addRoutine()}
                placeholder="neue Routine…"
                className="h-9 w-32 bg-transparent text-xs text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-2 focus:border-dg-cyan transition-colors"
              />
              <button
                onClick={addRoutine}
                disabled={!newRoutine.trim() || busy}
                className="h-9 w-9 bg-dg-well text-dg-cyan hover:text-white disabled:opacity-40 text-sm transition-colors"
                aria-label="Neue Routine"
              >
                +
              </button>
            </div>
          </div>

          {routine && (
            <>
              <div className="dg-panel p-3 flex items-center gap-2">
                <button
                  onClick={() => startRoutine(routine)}
                  className="flex-1 h-12 bg-dg-green hover:bg-dg-lime text-white text-sm font-semibold transition-colors"
                >
                  Start
                </button>
                <span className="text-xs text-dg-bevel tabular-nums shrink-0">
                  {routine.blocks.reduce((n, b) => n + b.minutes, 0)} Min
                </span>
                <button
                  onClick={() => {
                    if (confirm(`„${routine.title}" löschen?`)) {
                      void fetch(`/api/routine?id=${encodeURIComponent(routine.id)}`, {
                        method: "DELETE",
                      }).then(() => load());
                    }
                  }}
                  className="h-12 px-3 bg-dg-well text-dg-bevel hover:text-dg-red-hi text-xs transition-colors"
                >
                  Löschen
                </button>
              </div>

              <ul className="space-y-1.5">
                {routine.blocks.map((b, i) => (
                  <li key={b.id} className="dg-panel px-3 py-2 flex items-center gap-2">
                    <span className="text-[11px] text-dg-bevel-dark tabular-nums w-5 shrink-0">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-white truncate">{b.title}</p>
                      {b.goal_title && (
                        <p className="text-[11px] text-dg-cyan truncate">Streak „{b.goal_title}“</p>
                      )}
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={b.minutes}
                      onChange={(e) =>
                        void post({ blockId: b.id, patch: { minutes: Number(e.target.value) } }, "PATCH")
                      }
                      className="w-14 h-9 bg-dg-well text-center text-xs text-white outline-none tabular-nums"
                      aria-label="Minuten"
                    />
                    <button
                      onClick={() => void post({ blockId: b.id, move: -1 }, "PATCH")}
                      disabled={i === 0}
                      className="w-8 h-9 bg-dg-well text-dg-muted hover:text-white disabled:opacity-30 text-xs"
                      aria-label="Nach oben"
                    >
                      ↑
                    </button>
                    <button
                      onClick={() => void post({ blockId: b.id, move: 1 }, "PATCH")}
                      disabled={i === routine.blocks.length - 1}
                      className="w-8 h-9 bg-dg-well text-dg-muted hover:text-white disabled:opacity-30 text-xs"
                      aria-label="Nach unten"
                    >
                      ↓
                    </button>
                    <button
                      onClick={() => void removeBlock(b.id)}
                      className="w-8 h-9 bg-dg-well text-dg-bevel hover:text-dg-red-hi text-xs"
                      aria-label="Block löschen"
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>

              {routine.blocks.length === 0 && (
                <p className="dg-panel px-4 py-6 text-xs text-dg-bevel text-center">
                  Noch keine Blöcke. Bau die Abfolge unten — Stretching 5, Meditation 10, Duschen 10 …
                </p>
              )}

              {/* Add a block */}
              <div className="dg-panel p-3 space-y-2">
                <input
                  value={blockTitle}
                  onChange={(e) => setBlockTitle(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addBlockToRoutine()}
                  placeholder="Nächster Block, z. B. Stretching"
                  className="w-full h-11 bg-transparent text-sm text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan transition-colors"
                />
                <div className="flex gap-2 items-center">
                  <label className="flex items-center gap-1.5 h-10 px-2.5 bg-dg-well text-xs text-dg-muted">
                    Minuten
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={blockMinutes}
                      onChange={(e) => setBlockMinutes(Number(e.target.value))}
                      className="w-12 bg-transparent text-xs text-white outline-none tabular-nums"
                    />
                  </label>
                  <select
                    value={blockGoal}
                    onChange={(e) => setBlockGoal(e.target.value)}
                    className="flex-1 min-w-0 h-10 bg-dg-well text-xs text-dg-muted outline-none px-2"
                    aria-label="Streak"
                  >
                    <option value="">keine Streak (neutral)</option>
                    {streaks.map((s) => (
                      <option key={s.id} value={s.id} className="bg-dg-panel text-white">
                        {s.title}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={addBlockToRoutine}
                    disabled={!blockTitle.trim() || busy}
                    className="h-10 px-4 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-xs text-white transition-colors"
                  >
                    Hinzufügen
                  </button>
                </div>
              </div>
            </>
          )}

          <LightControl />
          <WakePlaylist />
        </>
      )}
    </div>
  );
}
