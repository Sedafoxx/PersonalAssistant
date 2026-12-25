"use client";

import { useState, type ReactNode } from "react";
import type { Item } from "@/lib/db";

// ONE HORIZON SECTION ON TODAY (2026-12-25).
//
// The week section of 2026-11-22 was the prototype: a bucket todo has no day, it is collected here, a tick stays
// visible until the bucket is over, and "Today" pulls it into the day in ONE write. His ask of 2026-12-25 made
// that shape the shape of the tab:
//
//   "im today tab, ich will die daily componente, die weekly componente, die monthly und die yearly. und jedes
//    dieser sections soll einerseits todos enthalten können und andererseits, wenn ich ziele hab, die kein todo
//    haben, dann will ich dass qualitativ da was steht also ein vorsatz oder sowas."
//
// So the SAME block is used for week, month and year — one place owns the cap, the "show all" toggle, the tick
// and the add field, instead of three copies that drift. `vows` is the qualitative strip that sits above the
// todos in the section (a direction, no checkbox — see VowLines).

export function BucketSection({
  title,
  items,
  emptyHint,
  addPlaceholder,
  onToggle,
  onOpen,
  onToToday,
  onAdd,
  vows,
  collapseAfter = 5,
}: {
  title: string;
  items: Item[];
  emptyHint: string;
  addPlaceholder: string;
  onToggle: (item: Item) => void;
  onOpen: (item: Item) => void;
  onToToday: (item: Item) => void;
  onAdd: (title: string) => Promise<void>;
  /** The Vorsatz strip of this horizon (VowLines). Optional: a section can exist without one. */
  vows?: ReactNode;
  collapseAfter?: number;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const done = items.filter((i) => i.status === "done").length;

  async function add() {
    const clean = text.trim();
    if (!clean || adding) return;
    setAdding(true);
    try {
      await onAdd(clean);
      setText("");
    } finally {
      setAdding(false);
    }
  }

  return (
    <section>
      <h3 className="mb-2 flex items-center justify-between px-1 text-[11px] uppercase tracking-wide text-dg-bevel">
        <span>{title}</span>
        {items.length > 0 && (
          <span className="normal-case text-dg-bevel-dark">
            {done}/{items.length} done
          </span>
        )}
      </h3>

      {vows}

      {items.length === 0 ? (
        <p className="dg-panel px-4 py-4 text-xs text-dg-bevel">{emptyHint}</p>
      ) : (
        <ul className="space-y-1.5">
          {(open ? items : items.slice(0, collapseAfter)).map((item) => {
            const isDone = item.status === "done";
            return (
              <li key={item.id} className="dg-panel flex items-center gap-2 px-3 py-2.5">
                <button
                  onClick={() => onToggle(item)}
                  aria-label={isDone ? "Mark as not done" : "Mark as done"}
                  className={`flex h-9 w-9 flex-shrink-0 items-center justify-center border transition-colors ${
                    isDone
                      ? "border-dg-cyan/40 bg-dg-green/20 text-dg-cyan"
                      : "border-dg-bevel-dark text-dg-bevel hover:border-dg-cyan hover:text-white"
                  }`}
                >
                  <svg width="12" height="10" viewBox="0 0 10 8" fill="none">
                    <path
                      d="M1 4l2.5 2.5L9 1.5"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button onClick={() => onOpen(item)} className="min-w-0 flex-1 text-left">
                  <span
                    className={`block text-sm truncate ${
                      isDone ? "line-through text-dg-bevel" : "text-white"
                    }`}
                  >
                    {item.title}
                  </span>
                </button>
                {!isDone && (
                  <button
                    onClick={() => onToToday(item)}
                    title="Pull it into today's list"
                    className="h-9 flex-shrink-0 bg-dg-well px-2.5 text-[11px] text-dg-cyan transition-colors hover:text-white"
                  >
                    Today
                  </button>
                )}
              </li>
            );
          })}
          {items.length > collapseAfter && (
            <li>
              <button
                onClick={() => setOpen((o) => !o)}
                className="w-full py-2 text-[11px] text-dg-cyan transition-colors hover:text-white"
              >
                {open ? "show less" : `show all ${items.length}`}
              </button>
            </li>
          )}
        </ul>
      )}

      <div className="mt-2 flex items-center gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          placeholder={addPlaceholder}
          className="h-10 min-w-0 flex-1 border border-dg-bevel-dark bg-transparent px-3 text-sm text-white placeholder-gray-500 outline-none transition-colors focus:border-dg-cyan"
        />
        <button
          onClick={() => void add()}
          disabled={!text.trim() || adding}
          className="flex h-10 w-10 flex-shrink-0 items-center justify-center bg-dg-green transition-colors hover:bg-dg-lime disabled:opacity-40"
          aria-label={`Add for ${title}`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M12 5v14M5 12h14" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </section>
  );
}
