"use client";

import { useState } from "react";

// THE VORSATZ LINES OF ONE HORIZON (2026-12-25, his ask).
//
//   "vorsätze sind halt sachen, die nicht todos sind. also zB ich will overall offener sein gegenüber menschen.
//    das kann man nicht messen aber ich kann das täglich lesen und mir dessen bewusst werden."
//
// So: NO checkbox, no counter, no "done". A direction is read, not ticked — the same rule the daily affirmation
// and the weekly lines follow. Adding one is a small inline input behind "+ Vorsatz", so the four sections do not
// grow four permanent text fields.

export interface VowRow {
  id: string;
  horizon: string;
  text: string;
}

const PLACEHOLDER: Record<string, string> = {
  day: "Vorsatz für heute…",
  week: "Vorsatz für diese Woche…",
  month: "Vorsatz für diesen Monat…",
  year: "Vorsatz für dieses Jahr…",
};

export function VowLines({
  horizon,
  vows,
  onAdd,
  onRemove,
}: {
  horizon: "day" | "week" | "month" | "year";
  vows: VowRow[];
  onAdd: (horizon: "day" | "week" | "month" | "year", text: string) => Promise<boolean>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const mine = vows.filter((v) => v.horizon === horizon);

  async function submit() {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const ok = await onAdd(horizon, clean);
      if (ok) {
        setText("");
        setOpen(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-2">
      {mine.length > 0 && (
        <ul className="mb-2 space-y-0.5 border-l-[3px] border-dg-cyan/50 bg-dg-panel/40 px-3 py-2">
          {mine.map((v) => (
            <li key={v.id} className="flex items-start gap-2">
              <span className="flex-1 break-words text-[13px] leading-relaxed text-dg-cyan/90">{v.text}</span>
              <button
                onClick={() => void onRemove(v.id)}
                aria-label={`Vorsatz entfernen: ${v.text}`}
                title="Vorsatz entfernen"
                className="flex-shrink-0 px-1 text-[11px] text-dg-bevel hover:text-red-300"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <div className="flex items-center gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void submit()}
            placeholder={PLACEHOLDER[horizon]}
            autoFocus
            className="min-w-0 flex-1 h-9 border border-dg-bevel-dark bg-transparent px-2 text-xs text-white placeholder-gray-500 outline-none transition-colors focus:border-dg-cyan"
          />
          <button
            onClick={() => void submit()}
            disabled={!text.trim() || busy}
            className="h-9 flex-shrink-0 bg-dg-well px-3 text-[11px] text-dg-cyan transition-colors hover:text-white disabled:opacity-40"
          >
            Save
          </button>
          <button
            onClick={() => {
              setOpen(false);
              setText("");
            }}
            className="h-9 flex-shrink-0 px-2 text-[11px] text-dg-bevel hover:text-white"
          >
            cancel
          </button>
        </div>
      ) : (
        <button
          onClick={() => setOpen(true)}
          className="py-1 text-[11px] text-dg-bevel transition-colors hover:text-dg-cyan"
        >
          + Vorsatz
        </button>
      )}
    </div>
  );
}
