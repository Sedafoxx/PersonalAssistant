"use client";

import { useEffect, useState } from "react";

// THE AFFIRMATION BLOCK — his ask of 2026-10-09, in his words: "Affirmationen sollen als Block oben im
// Today-Tab erscheinen, gespeist aus einer Notiz".
//
// It sits ABOVE the tasks and it is deliberately quiet: no checkbox, no priority, no count to optimise. An
// affirmation that looks like a task becomes one more thing to fail at, which is the opposite of the idea.
// The note it comes from is named, so the sentence is never mysterious — and if there is no note, this
// renders NOTHING (an empty frame would be a daily reproach about a note he has not written yet).

interface Affirmation {
  text: string | null;
  count: number;
  source: string | null;
  day: string;
}

export function AffirmationBlock({ day }: { day: string }) {
  const [data, setData] = useState<Affirmation | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/affirmations?day=${day}`)
      .then((r) => r.json())
      .then((d: Affirmation) => {
        if (alive) setData(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day]);

  if (!data?.text) return null;

  return (
    <div className="mb-3 border-l-[3px] border-dg-lime/60 bg-dg-panel/60 px-3 py-2">
      <p className="text-[13px] leading-relaxed text-dg-lime/90">„{data.text}“</p>
      <p className="mt-1 text-[9px] text-dg-bevel">
        aus deiner Notiz „{data.source}“{data.count > 1 ? ` · ${data.count} Sätze` : ""}
      </p>
    </div>
  );
}
