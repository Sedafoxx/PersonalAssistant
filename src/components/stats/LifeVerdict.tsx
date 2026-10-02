import type { LifeKpis } from "@/lib/kpi-rules";

// BANDS 1 AND 2 of the Stats tab: the verdict, and the detail underneath it.
//
// His words: "mich selbst als Firma managen", "my personal kpi's can also be my social life, my health life
// and so on. in fact they need to be to manage me best as a human being", and on how to judge them: "judge
// the streak, focus on consistency always".
//
// Decisions this component exists to enforce, all of them reversible only on purpose:
//   1. CONSISTENCY is the number — days it happened out of days possible, never a score or a level.
//   2. The ONE call-out names a GOAL, not a department. "Morgens Sport machen: 1/7 after 27/28" can be acted
//      on tonight; "Gesundheit is slipping" cannot. (This came out of a failing test: a department stays
//      green while a habit inside it dies.)
//   3. BAND 2 IS OPENABLE, NOT OPEN. Every department expands to its goals — because the quiet goal under a
//      healthy department is the whole reason band 1 points at a goal and not a score.
//   4. "No data" and "not defined" are states, not zeros. Work stays UNDEFINED until he defines its KPI,
//      and money is absent until he decides about it.
//   5. The mood instrument is reported as measured (16 of 28 days is an instrument, barely), and what is
//      missing today is named as a thing Nova will ask about at the evening reflection — his invitation.

const STATE_STYLE: Record<string, string> = {
  "on-track": "text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
  quiet: "text-amber-300 bg-amber-500/10 border-amber-500/30",
  slipping: "text-red-300 bg-red-500/10 border-red-500/30",
  "no-data": "text-dg-bevel bg-white/[0.02] border-dg-ink",
  undefined: "text-dg-bevel bg-white/[0.02] border-dashed border-dg-ink",
};

const STATE_WORD: Record<string, string> = {
  "on-track": "on track",
  quiet: "quiet",
  slipping: "slipping",
  "no-data": "no data",
  undefined: "not defined",
};

function TrendArrow({ trend }: { trend: number | null }) {
  if (trend == null) return <span className="text-dg-bevel-dark">·</span>;
  // ±3 share points is noise: a week is 7 days, so half a day moved is already 7 points.
  if (Math.abs(trend) < 0.03) return <span className="text-dg-bevel">→</span>;
  return trend > 0 ? <span className="text-emerald-400">↗</span> : <span className="text-red-400">↘</span>;
}

export function LifeVerdict({ kpis }: { kpis: LifeKpis | null | undefined }) {
  if (!kpis) return null;
  const { execution, state, gaps } = kpis;

  return (
    <section className="dg-panel p-4 border-l-2 border-l-dg-cyan">
      <div className="flex items-baseline justify-between mb-3">
        <p className="text-[11px] uppercase tracking-wide text-dg-bevel">Diese Woche</p>
        <p className="text-[10px] text-dg-bevel-dark">7 Tage · Vergleich zur eigenen 28-Tage-Rate</p>
      </div>

      {/* THE ONE CALL-OUT. A goal with numbers, because that is what can be acted on tonight. */}
      {kpis.worst ? (
        <div className="mb-3 px-3 py-2 border border-amber-500/30 bg-amber-500/10">
          <p className="text-xs text-amber-200">
            <span className="font-semibold">{kpis.worst.title}</span> ist die eine Sache, die gerade
            abrutscht: {kpis.worst.days7}/7 diese Woche nach {kpis.worst.days28}/28.
          </p>
        </div>
      ) : (
        <div className="mb-3 px-3 py-2 border border-emerald-500/25 bg-emerald-500/[0.07]">
          <p className="text-xs text-emerald-200">
            Nichts rutscht gerade ab — keine Dimension unter ihrer eigenen Rate.
          </p>
        </div>
      )}

      {/* BAND 1 + BAND 2: one row per department, and its goals one tap down. */}
      <div>
        {kpis.dimensions.map((d) => (
          <details key={d.id} className="border-b border-dg-ink/60 last:border-0 group">
            <summary className="flex items-center gap-3 py-1.5 cursor-pointer list-none">
              <span className="text-sm text-dg-muted w-40 shrink-0 truncate">{d.label}</span>
              <span className="text-sm tabular-nums text-white w-20 shrink-0">{d.lead}</span>
              <TrendArrow trend={d.trend} />
              <span className="text-[10px] text-dg-bevel-dark group-open:hidden">▸</span>
              <span
                className={`ml-auto px-2 py-0.5 text-[10px] uppercase tracking-wide border ${STATE_STYLE[d.state]}`}
              >
                {STATE_WORD[d.state]}
              </span>
            </summary>
            <div className="pb-2 pl-1 space-y-1">
              {d.goals.length === 0 ? (
                <p className="text-[11px] text-dg-bevel-dark">Kein Ziel in dieser Dimension.</p>
              ) : (
                d.goals.map((g) => (
                  <div key={g.id} className="flex items-center gap-2 text-[11px]">
                    <span className="text-dg-bevel w-44 shrink-0 truncate">{g.title}</span>
                    <span className="tabular-nums text-dg-muted shrink-0">
                      {g.days7}/7 · {g.days28}/28
                    </span>
                    {/* The SIZE of the days, shown only when it carries information: a ledger where every
                        day is a 1 has nothing extra to say, and a column of "Σ9 · best 1" would be noise. */}
                    {g.amount28 > g.days28 && (
                      <span className="tabular-nums text-dg-bevel-dark shrink-0">
                        Σ{g.amount28} · bester Tag {g.bestDay}
                      </span>
                    )}
                    {g.nextDate && <span className="text-dg-cyan shrink-0">→ {g.nextDate}</span>}
                    {g.state === "quiet" && <span className="text-amber-300/80 shrink-0">still</span>}
                  </div>
                ))
              )}
            </div>
          </details>
        ))}
      </div>

      {kpis.dimensions.some((d) => d.note) && (
        <p className="mt-2 text-[10px] text-dg-bevel-dark">
          {kpis.dimensions
            .filter((d) => d.note)
            .map((d) => `${d.label}: ${d.note}`)
            .join(" · ")}
        </p>
      )}

      {/* What is missing today — published so the evening reflection can ask about it, instead of a form.
          His invitation: "Nova can ask me to supplement missing data for tracking either way. i invite it." */}
      {(gaps.length > 0 || !state.moodToday) && (
        <p className="mt-2 text-[10px] text-dg-cyan/80">
          Für heute fehlt noch:{" "}
          {[...gaps.map((g) => g.title), ...(state.moodToday ? [] : ["Stimmung"])].join(" · ")} — Nova fragt
          in der Abendreflexion danach.
        </p>
      )}

      {/* Planned vs done, split by who planned it. The app's own streak todos are MY litter, and mixing
          them in made a good week read like a bad one — the denominator question he left to me. */}
      <div className="mt-3 pt-3 border-t border-dg-ink">
        <div className="flex items-baseline justify-between">
          <p className="text-[11px] uppercase tracking-wide text-dg-bevel">Deine Planung, 28 Tage</p>
          <p className="text-sm text-white tabular-nums">
            {execution.byYou.done}/{execution.byYou.planned}
            {execution.byYou.rate != null && (
              <span className="text-dg-bevel"> · {Math.round(execution.byYou.rate * 100)}%</span>
            )}
          </p>
        </div>
        {execution.generated.planned > 0 && (
          <p className="mt-0.5 text-[10px] text-dg-bevel-dark">
            {execution.generated.planned} automatische Streak-Todos ({execution.generated.done} erledigt)
            zählen hier bewusst nicht mit — die legt die App an, nicht du.
          </p>
        )}
      </div>

      {/* The state instrument, measured rather than assumed. */}
      <div className="mt-3 pt-3 border-t border-dg-ink">
        {state.usable ? (
          <p className="text-[10px] text-dg-bevel">
            Stimmung: {state.readings28} von 28 Tagen erfasst — genug, um sie gegen die Woche zu lesen.
          </p>
        ) : (
          <p className="text-[10px] text-amber-200/80">
            Stimmung: nur {state.readings28} von 28 Tagen erfasst — noch kein Instrument, deshalb steht hier
            keine Linie. Die Dimensionen werden also an Taten gemessen, nicht an Tagesform.
          </p>
        )}
      </div>
    </section>
  );
}
