"use client";

import { useEffect, useState } from "react";

// THE WEEK, AS QUALITATIVE LINES — above the week list on Today (his ask, 2026-12-08).
//
// His words: "i want some kind of weekly affirmation matching my weekly reflection and intention on sundays. this
// affirmation or maybe qualitative goals rather is displayed in the today tab above the weekly todos."
//
// DELIBERATELY NOT A CHECKLIST. The week list below it is work; these lines are a direction. A week goal with a tick
// box becomes another thing to fail at — the daily affirmation has no checkbox for the same reason. So: no state, no
// interaction, and if this week has no lines yet the LAST week's are shown WITH their date, so a stale line never
// pretends to be this week's.

interface Week {
  weekStart: string;
  lines: string[];
  author: string;
  isCurrent: boolean;
}

function rangeLabel(weekStart: string): string {
  const from = new Date(`${weekStart}T00:00:00`);
  const to = new Date(from);
  to.setDate(to.getDate() + 6);
  const fmt = (d: Date) => d.toLocaleDateString("de-AT", { day: "numeric", month: "numeric" });
  return `${fmt(from)}.–${fmt(to)}.`;
}

export function WeekGoalsBlock({ day }: { day: string }) {
  const [week, setWeek] = useState<Week | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/affirmations?day=${day}`)
      .then((r) => r.json())
      .then((d: { week?: Week | null }) => {
        if (alive) setWeek(d?.week ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day]);

  if (!week || week.lines.length === 0) return null;

  return (
    <section className="mb-3 border-l-[3px] border-dg-cyan/50 bg-dg-panel/40 px-3 py-2">
      <p className="text-[9px] uppercase tracking-wide text-dg-bevel">
        {week.isCurrent ? "Diese Woche" : `Letzte Woche · ${rangeLabel(week.weekStart)}`}
        <span className="normal-case text-dg-bevel-dark"> · Richtung, keine Aufgaben</span>
      </p>
      <ul className="mt-1 space-y-0.5">
        {week.lines.map((line, i) => (
          <li key={i} className="text-[13px] leading-relaxed text-dg-cyan/90 break-words">
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}
