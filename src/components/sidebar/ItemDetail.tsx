"use client";

import { useEffect } from "react";
import { type Item } from "@/lib/db";
import { linkify } from "@/lib/linkify";
import { countdownLabel, dueDay } from "@/lib/dates";

// "idea" removed with the type merge of 2026-10-03 — same hand-edit as ItemCard, for the same reason
// (the Record<string, string> key type hides it from tsc).
const TYPE_COLORS: Record<string, string> = {
  todo: "bg-blue-500/20 text-blue-300",
  note: "bg-emerald-500/20 text-emerald-300",
};

// Read-only detail overlay. Renders the full content with clickable links —
// the gap the edit form can't fill, since URLs in a textarea aren't tappable.
export function ItemDetail({
  item,
  onClose,
  onEdit,
}: {
  item: Item;
  onClose: () => void;
  onEdit: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-dg-ink p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[80vh] overflow-y-auto bg-[#161616] border border-dg-bevel-dark"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-2 px-5 pt-5 pb-3 border-b border-dg-ink">
          <span
            className={`text-[10px] font-medium px-1.5 py-0.5 ${TYPE_COLORS[item.type]}`}
          >
            {item.type}
          </span>
          <div className="flex-1" />
          <button
            onClick={onEdit}
            className="text-[11px] text-dg-muted hover:text-dg-cyan px-2 py-1"
          >
            Edit
          </button>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-dg-bevel hover:text-white"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="px-5 py-4">
          <h3 className="text-base font-semibold text-white leading-snug break-words">
            {linkify(item.title)}
          </h3>

          {item.content ? (
            <p className="mt-3 text-sm text-dg-muted leading-relaxed whitespace-pre-wrap break-words">
              {linkify(item.content)}
            </p>
          ) : (
            <p className="mt-3 text-sm text-dg-bevel-dark italic">No additional details.</p>
          )}

          {item.tags?.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {item.tags.map((t) => (
                <span
                  key={t}
                  className="text-[10px] px-2 py-0.5 bg-dg-well text-dg-muted"
                >
                  #{t}
                </span>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-dg-bevel-dark">
            {item.due_date && (
              <span>
                {countdownLabel(item.due_date)}
                {countdownLabel(item.due_date) ? " · " : "Due "}
                {/* Never `new Date(`${due_date}T00:00:00`)` directly: with a timestamptz value that string
                    is unparseable and the label rendered "Invalid Date". dueDay() gives the plain day. */}
                {new Date(`${dueDay(item.due_date)}T00:00:00`).toLocaleDateString(
                  undefined,
                  { weekday: "short", day: "numeric", month: "short" }
                )}
              </span>
            )}
            <span>Created {new Date(item.created_at).toLocaleDateString()}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
