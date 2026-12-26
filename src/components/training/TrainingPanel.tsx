"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// THE TRAINING TAB (2026-12-26, his ask: "ich will einen trainingstab mit zielen usw und tracking und auch
// diesem bild zur motivation").
//
// It is the HISTORY half of training. Nova's half is memory_facts (docs/TRAINING.md §5): she keeps the latest
// number of each lift so she can talk about it, this tab keeps the ledger so he can SEE the curve. The form
// writes only to training_log — nothing here touches a memory fact, and nothing here invents a plan.
//
// The picture is not decoration with a number under it: the +4 kg line travels WITH the render, because a
// render is not a measurement and the number must never be quoted without that sentence.

interface LiftView {
  id: number;
  day: string;
  weightKg: number;
  reps: number | null;
  sets: number | null;
  note: string | null;
  e1rmLow: number | null;
  e1rmHigh: number | null;
}

interface ExerciseView {
  key: string;
  label: string;
  last: LiftView | null;
  best: LiftView | null;
  history: LiftView[];
  next: string | null;
  count: number;
}

interface WeightView {
  id: number;
  day: string;
  weightKg: number;
  note: string | null;
}

interface WeekWeight {
  week: string;
  avg: number;
  count: number;
}

interface GoalView {
  title: string;
  period: string;
  periodDone: number;
  target: number | null;
  streak: number;
  lastDay: string | null;
  recentNotes: { day: string; note: string }[];
}

interface ProjectionRow {
  when: string;
  weight: string;
  work: string;
  e1rm: string;
}

interface Overview {
  today: string;
  imagePath: string | null;
  imageUrl: string | null;
  goal: GoalView | null;
  exercises: ExerciseView[];
  catalog: { key: string; label: string }[];
  weights: WeightView[];
  weightWeeks: WeekWeight[];
  latestWeight: number | null;
  weekAvgWeight: WeekWeight | null;
  projection: ProjectionRow[];
  plan: string[];
  motivationNote: string;
}

function kg(n: number): string {
  const r = Math.round(n * 100) / 100;
  if (Number.isInteger(r)) return String(r);
  const one = Math.round(r * 10) / 10;
  if (Math.abs(one - r) < 1e-9) return one.toFixed(1).replace(".", ",");
  return r.toFixed(2).replace(".", ",");
}

/** "2026-12-26" → "26.12." — the year is noise inside one training block. */
function dayLabel(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
}

function setLine(l: LiftView): string {
  const reps = l.reps ? ` × ${l.reps}` : "";
  const sets = l.sets ? ` × ${l.sets}` : "";
  return `${kg(l.weightKg)} kg${reps}${sets}`;
}

const SCROLL = "h-full overflow-y-auto overscroll-contain";

export function TrainingPanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [kind, setKind] = useState<"lift" | "weight">("lift");
  const [exercise, setExercise] = useState("chest_press");
  const [weight, setWeight] = useState("");
  const [reps, setReps] = useState("");
  const [sets, setSets] = useState("3");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/training");
      const json = (await res.json()) as Overview & { error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? `Fehler ${res.status}`);
      setData(json);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The form starts where the last session ended — nobody wants to type "50" three times. The two halves keep
  // their OWN number: a machine prefills from its own last set, a weigh-in from the last reading on the scale.
  // (Before this guard, switching the form to "Gewicht" prefilled 50 kg — the chest press — instead of 63.)
  useEffect(() => {
    if (!data) return;
    if (kind === "weight") {
      if (data.latestWeight) setWeight(String(data.latestWeight));
      return;
    }
    const last = data.exercises.find((e) => e.key === exercise)?.last ?? null;
    if (last) {
      setWeight(String(last.weightKg));
      setReps(last.reps ? String(last.reps) : "");
      setSets(last.sets ? String(last.sets) : "3");
    }
  }, [data, exercise, kind]);

  function pickExercise(key: string) {
    setExercise(key);
    const last = data?.exercises.find((e) => e.key === key)?.last ?? null;
    if (last) {
      setWeight(String(last.weightKg));
      setReps(last.reps ? String(last.reps) : "");
      setSets(last.sets ? String(last.sets) : "3");
    } else {
      setWeight("");
      setReps("");
      setSets("3");
    }
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const body =
        kind === "weight"
          ? { kind, weightKg: Number(weight.replace(",", ".")), note }
          : {
              kind,
              exercise,
              weightKg: Number(weight.replace(",", ".")),
              reps: reps ? Number(reps) : null,
              sets: sets ? Number(sets) : null,
              note,
            };
      const res = await fetch("/api/training", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? `Fehler ${res.status}`);
      setNote("");
      setOk(kind === "weight" ? "Gewicht eingetragen." : "Satz eingetragen.");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const res = await fetch(`/api/training?id=${id}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? `Fehler ${res.status}`);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadPicture(file: File) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/training", { method: "POST", body: form });
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? `Fehler ${res.status}`);
      setOk("Motivationsbild geändert.");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className={`${SCROLL} px-4 py-6 max-w-xl mx-auto`}>
        <Header />
        {err ? (
          <p className="text-xs text-red-300">{err}</p>
        ) : (
          <div className="flex items-center justify-center h-24">
            <div className="w-5 h-5 border-2 border-dg-cyan border-t-transparent animate-spin" />
          </div>
        )}
      </div>
    );
  }

  const goal = data.goal;

  return (
    <div className={`${SCROLL} px-4 py-4 pb-16 max-w-xl mx-auto space-y-4`}>
      <Header />

      {/* ── the goal ─────────────────────────────────────────────────────── */}
      <section className="dg-panel p-3 space-y-1">
        <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Ziel</h3>
        {goal ? (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-white">{goal.title}</span>
              <span className="text-xs text-dg-lime shrink-0">
                {goal.target
                  ? `diese Woche ${Math.min(goal.periodDone, goal.target)}/${goal.target}`
                  : `diese Woche ${goal.periodDone}×`}
              </span>
            </div>
            <p className="text-[11px] text-dg-muted">
              {goal.streak > 0
                ? `${goal.streak} ${goal.period === "week" ? "Wochen" : "Tage"} in Folge`
                : "noch keine Serie"}
              {goal.lastDay ? ` · zuletzt ${dayLabel(goal.lastDay)}` : ""}
              {goal.recentNotes[0]?.note ? ` · ${goal.recentNotes[0].note.slice(0, 60)}` : ""}
            </p>
          </>
        ) : (
          <p className="text-xs text-dg-muted">
            Kein Trainings-Habit gefunden — Nova legt „Muskeln aufbauen“ mit 3×/Woche im Chat an.
          </p>
        )}
      </section>

      {/* ── the picture ──────────────────────────────────────────────────── */}
      <section className="dg-panel p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Motivation</h3>
          <button
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="dg-btn dg-btn-quiet h-8 px-2 text-[10px] disabled:opacity-40"
          >
            Bild ändern
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadPicture(f);
              e.target.value = "";
            }}
          />
        </div>
        {data.imageUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={data.imageUrl}
            alt="Motivationsbild"
            className="w-full h-auto border border-dg-bevel-dark"
          />
        ) : (
          <p className="text-[11px] text-dg-muted">
            Noch kein Bild — „Bild ändern“ legt das Zielbild in den privaten Speicher.
          </p>
        )}
        <p className="text-[11px] text-dg-bevel leading-relaxed">{data.motivationNote}</p>
      </section>

      {/* ── the form ─────────────────────────────────────────────────────── */}
      <section className="dg-panel p-3 space-y-2">
        <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Eintragen</h3>
        <div className="flex gap-1.5">
          <button
            onClick={() => setKind("lift")}
            className={`dg-btn h-9 px-3 text-[10px] ${kind === "lift" ? "dg-btn-lime" : "dg-btn-quiet"}`}
          >
            Übung
          </button>
          <button
            onClick={() => setKind("weight")}
            className={`dg-btn h-9 px-3 text-[10px] ${kind === "weight" ? "dg-btn-lime" : "dg-btn-quiet"}`}
          >
            Gewicht
          </button>
        </div>

        {kind === "lift" && (
          <label className="flex items-center gap-2 text-xs text-dg-muted">
            <span className="shrink-0">Gerät</span>
            <select
              value={exercise}
              onChange={(e) => pickExercise(e.target.value)}
              className="flex-1 h-10 bg-dg-well text-xs text-white outline-none px-2"
              aria-label="Übung"
            >
              {data.catalog.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="flex gap-2">
          <label className="flex-1 min-w-0">
            <span className="block text-[11px] text-dg-muted mb-1">
              {kind === "weight" ? "Körpergewicht (kg)" : "Gewicht (kg)"}
            </span>
            <input
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              inputMode="decimal"
              className="w-full h-10 bg-dg-well px-2 text-sm text-white outline-none"
              placeholder={kind === "weight" ? "63" : "50"}
            />
          </label>
          {kind === "lift" && (
            <>
              <label className="w-20">
                <span className="block text-[11px] text-dg-muted mb-1">Wdh</span>
                <input
                  value={reps}
                  onChange={(e) => setReps(e.target.value)}
                  inputMode="numeric"
                  className="w-full h-10 bg-dg-well px-2 text-sm text-white outline-none"
                  placeholder="9"
                />
              </label>
              <label className="w-20">
                <span className="block text-[11px] text-dg-muted mb-1">Sätze</span>
                <input
                  value={sets}
                  onChange={(e) => setSets(e.target.value)}
                  inputMode="numeric"
                  className="w-full h-10 bg-dg-well px-2 text-sm text-white outline-none"
                  placeholder="3"
                />
              </label>
            </>
          )}
        </div>

        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full h-10 bg-dg-well px-2 text-xs text-white outline-none"
          placeholder={
            kind === "weight" ? "Notiz (optional) — z. B. nüchtern" : "Notiz (optional) — z. B. leicht gefühlt"
          }
        />

        <button
          onClick={() => void submit()}
          disabled={busy || !weight}
          className="w-full h-11 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-sm text-white transition-colors"
        >
          Eintragen
        </button>
        {ok && <p className="text-[11px] text-dg-lime">{ok}</p>}
        {err && <p className="text-[11px] text-red-300">{err}</p>}
        <p className="text-[11px] text-dg-bevel">
          Sagst du ein neues Gewicht auch Nova im Chat, merkt sie sich den letzten Stand für ihre Antworten.
        </p>
      </section>

      {/* ── the machines ─────────────────────────────────────────────────── */}
      {data.exercises.length === 0 ? (
        <p className="text-xs text-dg-muted px-1">
          Noch kein Eintrag — die erste Einheit ist der Anfang der Kurve.
        </p>
      ) : (
        <div className="space-y-2">
          {data.exercises.map((ex) => (
            <section key={ex.key} className="dg-panel p-3 space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-sm text-white">{ex.label}</h3>
                <span className="text-[11px] text-dg-bevel shrink-0">
                  {ex.count} {ex.count === 1 ? "Eintrag" : "Einträge"}
                </span>
              </div>

              {ex.last && (
                <p className="text-xs text-dg-cyan">
                  zuletzt {setLine(ex.last)} · {dayLabel(ex.last.day)}
                  {ex.last.e1rmLow !== null && ex.last.e1rmHigh !== null
                    ? ` · e1RM ≈ ${kg(ex.last.e1rmLow)}–${kg(ex.last.e1rmHigh)} kg`
                    : ""}
                </p>
              )}

              {ex.best && ex.best.id !== ex.last?.id && (
                <p className="text-[11px] text-dg-muted">
                  Bestwert {setLine(ex.best)} · {dayLabel(ex.best.day)}
                  {ex.best.e1rmHigh !== null ? ` · e1RM ≈ ${kg(ex.best.e1rmHigh)} kg` : ""}
                </p>
              )}

              {ex.next && (
                <p className="text-[11px] text-dg-lime">nächster Schritt: {ex.next}</p>
              )}

              {ex.history.length > 1 && (
                <ul className="pt-1 space-y-0.5">
                  {ex.history.slice(1).map((h) => (
                    <li
                      key={h.id}
                      className="flex items-center justify-between gap-2 text-[11px] text-dg-muted"
                    >
                      <span className="truncate">
                        {dayLabel(h.day)} · {setLine(h)}
                        {h.note ? ` · ${h.note}` : ""}
                      </span>
                      <button
                        onClick={() => void remove(h.id)}
                        disabled={busy}
                        className="shrink-0 text-dg-bevel hover:text-red-300 disabled:opacity-40"
                        title="Eintrag löschen"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      {/* ── the scale ────────────────────────────────────────────────────── */}
      <section className="dg-panel p-3 space-y-1.5">
        <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Waage</h3>
        {data.weights.length === 0 ? (
          <p className="text-[11px] text-dg-muted">Noch keine Messung.</p>
        ) : (
          <>
            <p className="text-xs text-white">
              zuletzt {kg(data.weights[0].weightKg)} kg · {dayLabel(data.weights[0].day)}
            </p>
            {data.weekAvgWeight && (
              <p className="text-xs text-dg-cyan">
                Wochenschnitt {kg(data.weekAvgWeight.avg)} kg (Woche ab{" "}
                {dayLabel(data.weekAvgWeight.week)}
                {data.weekAvgWeight.count > 1 ? `, ${data.weekAvgWeight.count} Messungen` : ""})
              </p>
            )}
            {data.weightWeeks.length > 1 && (
              <ul className="pt-1 space-y-0.5">
                {data.weightWeeks.slice(1, 6).map((w) => (
                  <li key={w.week} className="text-[11px] text-dg-muted">
                    ab {dayLabel(w.week)} · {kg(w.avg)} kg
                    {w.count > 1 ? ` (${w.count})` : ""}
                  </li>
                ))}
              </ul>
            )}
            <ul className="pt-1 space-y-0.5">
              {data.weights.map((w) => (
                <li
                  key={w.id}
                  className="flex items-center justify-between gap-2 text-[11px] text-dg-bevel"
                >
                  <span className="truncate">
                    {dayLabel(w.day)} · {kg(w.weightKg)} kg{w.note ? ` · ${w.note}` : ""}
                  </span>
                  <button
                    onClick={() => void remove(w.id)}
                    disabled={busy}
                    className="shrink-0 hover:text-red-300 disabled:opacity-40"
                    title="Messung löschen"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-dg-bevel">
              Einzelwerte springen um ±1 kg — der Wochenschnitt ist die Zahl, die zählt.
            </p>
          </>
        )}
      </section>

      {/* ── where this goes ──────────────────────────────────────────────── */}
      <section className="dg-panel p-3 space-y-1.5">
        <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Projektion (3×/Woche)</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] text-dg-muted">
            <thead>
              <tr className="text-dg-bevel text-left">
                <th className="pr-3 py-1 font-normal">Zeit</th>
                <th className="pr-3 py-1 font-normal">Gewicht</th>
                <th className="pr-3 py-1 font-normal">Brustpresse</th>
                <th className="py-1 font-normal">e1RM</th>
              </tr>
            </thead>
            <tbody>
              {data.projection.map((p) => (
                <tr key={p.when} className="border-t border-dg-bevel-dark">
                  <td className="pr-3 py-1 text-white whitespace-nowrap">{p.when}</td>
                  <td className="pr-3 py-1 whitespace-nowrap">{p.weight}</td>
                  <td className="pr-3 py-1 whitespace-nowrap">{p.work}</td>
                  <td className="py-1 whitespace-nowrap">{p.e1rm}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-dg-bevel">
          Die gute Kurve. Stockt die Progression, endet Jahr 1 bei 78–85 kg Arbeitsgewicht — immer noch +55 %.
        </p>
      </section>

      {/* ── the plan ─────────────────────────────────────────────────────── */}
      <section className="dg-panel p-3 space-y-1.5">
        <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Plan</h3>
        <ol className="text-xs text-dg-muted list-decimal list-inside space-y-0.5">
          {data.plan.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
        <p className="text-[11px] text-dg-bevel">
          3 Sätze je Übung, 6–10 Wdh. Double progression: schaffst du bei allen 3 Sätzen 9–10 Wdh, geht
          +2,5 kg drauf und du fängst wieder bei 7–8 an.
        </p>
        <p className="text-[11px] text-dg-bevel">
          Essen: +250–400 kcal über Bedarf, 100–125 g Protein am Tag, +0,25–0,4 kg pro Woche auf der Waage.
        </p>
      </section>
    </div>
  );
}

function Header() {
  return (
    <div className="mb-3">
      <h2 className="text-sm font-semibold text-white">Training</h2>
      <p className="text-xs text-dg-muted mt-0.5">
        Was du gehoben hast, was die Waage sagt, und wohin die Kurve führt.
      </p>
    </div>
  );
}
