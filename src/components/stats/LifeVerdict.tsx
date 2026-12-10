import type { LifeKpis } from "@/lib/kpi-rules";

// THE WEEK, IN HIS WORDS (2026-12-06) — the second rework of this card, and the one he asked for.
//
// His correction of the first rework: "look at gesundheit 5/7 days etc like the stats of this week. this is obviously
// wrong... and maybe just do qualitative instead of quantitative because not everything can be measured in x/7. it
// is more of a feeling and how i report."
//
// He was right twice, and the data said so:
//   · "Gesundheit 5/7" counted ONE goal ("Gesund essen") because the department map matched exact titles from an
//     older goal set — his gym week (3 of 3), the stretching, the meditation were not in it at all. A number that
//     leaves out the gym is not a health score.
//   · And even measured correctly, x/7 cannot say what a week WAS. His own sentence can: "3× im Gym, in der Arbeit
//     was vorangebracht, mit den Kollegen connected und aufs Wohlbefinden gehört".
//
// So the department list is GONE. What remains is:
//   1. what he actually reported this week (his reflections, quoted, newest first, with the odd promise he made),
//   2. the one goal the ledger says went quiet — the only number that earns its place, because it is actionable,
//   3. what today is missing (so the evening reflection can ask instead of inventing),
//   4. planned-vs-done as ONE line, and how well the mood instrument is actually covered.
//
// The habits keep their own honest measures in the Streaks card below — each in its own period ("diese Woche 3/3"),
// never averaged into a department.

function shortDay(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString("de-AT", { day: "numeric", month: "short" });
}

function clip(text: string, max = 240): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export interface WeekWordsView {
  day: string;
  wentWell: string | null;
  improve: string | null;
}

export function LifeVerdict({
  kpis,
  weekWords,
}: {
  kpis: LifeKpis | null | undefined;
  weekWords?: WeekWordsView[];
}) {
  if (!kpis) return null;
  const { execution, state, gaps, worst } = kpis;

  const words = (weekWords ?? []).filter((w) => w.wentWell || w.improve);
  const quotes = words.filter((w) => w.wentWell).slice(0, 2);
  const intention = words.find((w) => w.improve);

  return (
    <section className="dg-panel p-4 border-l-2 border-l-dg-cyan">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-3">
        <p className="text-[11px] uppercase tracking-wide text-dg-bevel">Diese Woche</p>
        <p className="text-[10px] text-dg-bevel-dark">
          {words.length > 0 ? `${words.length} von 7 Abenden beschrieben` : "deine Abendreflexionen, nicht ein Score"}
        </p>
      </div>

      {/* 1 — HIS OWN WORDS. This is the section: what the week was like, reported by him, not averaged. */}
      {quotes.length === 0 ? (
        <p className="text-xs text-dg-bevel leading-relaxed">
          Diese Woche ist noch nicht beschrieben. Sag Nova abends, wie der Tag war — daraus entsteht dieser Block,
          und keine Zahl ersetzt ihn.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {quotes.map((q) => (
            <li key={q.day} className="border-l border-dg-ink pl-2.5">
              <p className="text-[10px] uppercase tracking-wide text-dg-bevel-dark">{shortDay(q.day)}</p>
              <p className="text-xs text-dg-muted leading-relaxed break-words">{clip(q.wentWell ?? "")}</p>
            </li>
          ))}
        </ul>
      )}

      {intention?.improve && (
        <p className="mt-3 text-xs text-dg-cyan/90 leading-relaxed break-words">
          <span className="text-dg-bevel-dark uppercase text-[10px] tracking-wide mr-1.5">Vorsatz</span>
          {clip(intention.improve, 200)}
        </p>
      )}

      {/* 2 — THE ONE NUMBER THAT IS WORTH SAYING OUT LOUD, because a goal that went quiet is actionable. */}
      {worst ? (
        <div className="mt-3 px-3 py-2 border border-amber-500/30 bg-amber-500/10">
          <p className="text-xs text-amber-200 leading-relaxed">
            <span className="font-semibold">{worst.title}</span> ist diese Woche still geblieben: {worst.days7} von 7
            Tagen, davor {worst.days28} von 28.
          </p>
        </div>
      ) : (
        <div className="mt-3 px-3 py-2 border border-emerald-500/25 bg-emerald-500/[0.07]">
          <p className="text-xs text-emerald-200">
            Nichts ist diese Woche still geblieben — keine Gewohnheit unter ihrer eigenen Rate.
          </p>
        </div>
      )}

      {/* 3 — WHAT TODAY IS MISSING, published so the evening reflection can ask about it instead of a form. */}
      {(gaps.length > 0 || !state.moodToday) && (
        <p className="mt-2 text-[10px] text-dg-cyan/80 leading-relaxed">
          Für heute fehlt noch:{" "}
          {[...gaps.map((g) => g.title), ...(state.moodToday ? [] : ["Stimmung"])].join(" · ")} — Nova fragt in der
          Abendreflexion danach.
        </p>
      )}

      {/* 4 — the two measured things that DO hold: how much of the plan got done, and whether the mood is an
          instrument yet. Both are one line, and neither pretends to describe a life. */}
      <div className="mt-3 pt-3 border-t border-dg-ink space-y-1">
        <p className="text-[10px] text-dg-bevel">
          Planung, 28 Tage: {execution.byYou.done} von {execution.byYou.planned} erledigt
          {execution.byYou.rate != null && ` (${Math.round(execution.byYou.rate * 100)}%)`}
          {execution.generated.planned > 0 && (
            <span className="text-dg-bevel-dark">
              {" "}
              · {execution.generated.planned} automatische Streak-Todos zählen nicht mit
            </span>
          )}
        </p>
        <p className={`text-[10px] ${state.usable ? "text-dg-bevel" : "text-amber-200/80"}`}>
          Stimmung: {state.readings28} von 28 Tagen erfasst
          {state.usable ? " — genug, um sie gegen die Woche zu lesen." : " — noch kein Instrument, also keine Linie."}
        </p>
      </div>
    </section>
  );
}
