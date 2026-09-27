"use client";

import { useCallback, useState } from "react";

// "What I actually did" — the tool log, readable by him.
//
// HE ASKED FOR THIS BY NAME (2026-09-26):
//   "dass diese Events, die da getriggert werden, dass die geloggt werden irgendwo, damit man
//    besser debuggen kann. Weil es kann ja nicht sein, dass du irgendwelche Tools vorgibst zu
//    callen und die dann nicht gecallt werden. Das ist doch verrückt."
//
// So this is deliberately NOT a developer panel: it lists what was called, in order, with the
// arguments as the model sent them and the reason when it failed. A turn that called nothing shows
// nothing — which is the answer to "did it really do that?" in the one case that matters.
//
// Collapsed by default, and it fetches on first open: a log nobody is looking at should cost
// nothing.

interface ToolEvent {
  id: string;
  conversation_id: string | null;
  turn_id: string | null;
  name: string;
  args: Record<string, unknown> | null;
  ok: boolean;
  error: string | null;
  result_chars: number | null;
  duration_ms: number | null;
  created_at: string;
}

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString([], { day: "2-digit", month: "short" })} ${time}`;
}

/** The args, short enough for one line: the wrong id is the interesting part and it is short. */
function argsLine(args: Record<string, unknown> | null): string {
  if (!args) return "";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (text === undefined) continue;
    parts.push(`${key}=${text.length > 60 ? `${text.slice(0, 60)}…` : text}`);
  }
  return parts.join(" · ");
}

export function ToolLogPanel() {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<ToolEvent[] | null>(null);
  const [summary, setSummary] = useState<{ total: number; failed: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/tool-events?limit=80");
      const data = await res.json();
      setEvents(Array.isArray(data?.events) ? (data.events as ToolEvent[]) : []);
      setSummary(data?.summary ?? { total: 0, failed: 0 });
      setError(typeof data?.note === "string" ? data.note : null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  function toggle(): void {
    const next = !open;
    setOpen(next);
    if (next) void load();
  }

  const failed = events?.filter((e) => !e.ok).length ?? 0;

  return (
    <section className="bg-[#1a1a1a] border border-white/10 rounded-xl p-4">
      <button onClick={toggle} className="w-full text-left flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-200">What I actually did</h2>
          <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
            Every tool call, with what it was given and whether it worked. A claim with no row here
            never happened.
            {summary ? (
              <>
                {" "}
                Last 24 h: <span className="tabular-nums">{summary.total}</span> call
                {summary.total === 1 ? "" : "s"}
                {summary.failed > 0 ? (
                  <>
                    , <span className="text-amber-300 tabular-nums">{summary.failed}</span> failed
                  </>
                ) : (
                  ", none failed"
                )}
                .
              </>
            ) : null}
          </p>
        </div>
        <span className="text-xs text-gray-500 flex-shrink-0 mt-0.5">{open ? "Hide" : "Show"}</span>
      </button>

      {open && (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] text-gray-500">
              {events ? `${events.length} row(s)${failed ? `, ${failed} failed` : ""}` : ""}
            </span>
            <button
              onClick={() => void load()}
              disabled={loading}
              className="text-[11px] text-gray-500 hover:text-gray-300 underline disabled:opacity-50"
            >
              {loading ? "Loading…" : "Reload"}
            </button>
          </div>

          {error && <p className="text-xs text-amber-300 mb-2">{error}</p>}

          {events && events.length === 0 && (
            <p className="text-xs text-gray-500">
              Nothing has been called yet. That is also the honest answer to &ldquo;did it do
              that?&rdquo; when it did nothing.
            </p>
          )}

          <ul className="space-y-1.5">
            {(events ?? []).map((e) => (
              <li
                key={e.id}
                className={`rounded-lg px-2.5 py-2 text-[11px] leading-snug border ${
                  e.ok
                    ? "bg-white/5 border-white/5"
                    : "bg-red-600/10 border-red-500/25"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 tabular-nums flex-shrink-0">
                    {when(e.created_at)}
                  </span>
                  <span
                    className={`font-medium ${e.ok ? "text-gray-200" : "text-red-300"}`}
                  >
                    {e.name}
                  </span>
                  {!e.ok && <span className="text-red-300">failed</span>}
                  {e.duration_ms !== null && (
                    <span className="text-gray-600 tabular-nums ml-auto flex-shrink-0">
                      {e.duration_ms} ms
                    </span>
                  )}
                </div>
                {argsLine(e.args) && (
                  <p className="text-gray-500 mt-0.5 break-words">{argsLine(e.args)}</p>
                )}
                {e.error && <p className="text-red-300/90 mt-0.5 break-words">{e.error}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
