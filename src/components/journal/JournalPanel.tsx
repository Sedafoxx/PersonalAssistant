"use client";

import { useEffect, useRef, useState } from "react";
import { useVoiceInput } from "@/lib/useVoiceInput";
import { StatsBar, type LifeStatsView } from "./StatsBar";
import type { JournalEntry, Category, Memory } from "@/lib/journal";
import type { Goal } from "@/lib/goals";

type ReflMsg = { role: "user" | "assistant"; content: string };

// The user's local calendar date (YYYY-MM-DD) + UTC offset minutes, so the
// server knows which "today" to open a fresh daily reflection for.
function localDay(): string {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}
const tzOffset = typeof window === "undefined" ? 0 : new Date().getTimezoneOffset();

export function JournalPanel() {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [stats, setStats] = useState<LifeStatsView | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Guided reflection — a read-only conversation above the single composer.
  // Every entry you log is also your answer to the AI, which then asks the
  // next question. One input, one flow.
  const [reflectMsgs, setReflectMsgs] = useState<ReflMsg[]>([]);
  const [reflecting, setReflecting] = useState(false);
  const reflEndRef = useRef<HTMLDivElement>(null);
  // Guard so the auto-ask on open only fires once per journal mount.
  const didAutoAsk = useRef(false);

  const { recording, transcribing, error: voiceError, toggle } = useVoiceInput(
    (t) => setText((prev) => (prev ? `${prev} ${t}` : t).trim())
  );

  async function load() {
    try {
      const res = await fetch("/api/journal");
      const data = await res.json();
      if (data.entries) setEntries(data.entries);
      if (data.stats) setStats(data.stats);
      if (data.goals) setGoals(data.goals);
      if (data.categories) setCategories(data.categories);
      if (data.memories) setMemories(data.memories);
      // The app asks first: opening the journal auto-starts a guided
      // reflection, so the AI immediately greets you with a question.
      if (!didAutoAsk.current) {
        didAutoAsk.current = true;
        startReflect();
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    reflEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [reflectMsgs]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  }

  async function save() {
    const body = text.trim();
    if (!body || saving) return;
    setSaving(true);
    setReflecting(true);
    try {
      // 1. Log the entry.
      const res = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: body }),
      });
      const data = await res.json();
      if (data.entry) {
        setEntries((prev) => [data.entry, ...prev]);
        setText("");
      }
      if (data.stats) setStats(data.stats);
      if (data.categories) setCategories(data.categories);
      if (data.newCategory) {
        showToast(`New life area created: ${data.newCategory.name} ✦`);
      }
      const advanced: Goal[] = data.advancedGoals ?? [];
      if (advanced.length > 0) {
        setGoals((prev) =>
          prev.map((g) => advanced.find((a) => a.id === g.id) ?? g)
        );
        showToast(`Progress on: ${advanced.map((g) => g.title).join(", ")} ⬆`);
      }

      // 2. Continue the reflection — the logged entry is your answer to the
      // AI's question; feed it back so the AI can ask the next one.
      const history: ReflMsg[] = [
        ...reflectMsgs,
        { role: "user", content: body },
      ];
      setReflectMsgs(history);
      try {
        const rres = await fetch("/api/journal/reflect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ history, day: localDay(), tz_offset: tzOffset }),
        });
        const rdata = await rres.json();
        if (rdata.reply) {
          setReflectMsgs((prev) => [
            ...prev,
            { role: "assistant", content: rdata.reply },
          ]);
        }
        if (rdata.memory && rdata.memory.text) {
          setMemories((prev) => [
            {
              id: "",
              text: rdata.memory.text,
              category: rdata.memory.category ?? null,
              created_at: "",
            } as Memory,
            ...prev,
          ]);
        }
      } catch {
        // reflection failed — the entry is still logged
      }
    } catch {
      // ignore
    } finally {
      setSaving(false);
      setReflecting(false);
    }
  }

  async function startReflect() {
    setReflecting(true);
    setReflectMsgs([]);
    try {
      // A fresh session: empty history. The server opens today's daily
      // reflection instead of re-processing a previous one.
      const res = await fetch("/api/journal/reflect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ history: [], day: localDay(), tz_offset: tzOffset }),
      });
      const data = await res.json();
      if (data.reply) setReflectMsgs([{ role: "assistant", content: data.reply }]);
    } catch {
      // ignore
    } finally {
      setReflecting(false);
      setTimeout(() => taRef.current?.focus(), 50);
    }
  }

  return (
    <div className="flex flex-col h-full relative">
      {/* Toast */}
      {toast && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 bg-emerald-600 text-white text-xs">
          {toast}
        </div>
      )}

      {/* Scrollable content — the whole panel scrolls so it works on phones */}
      <div className="flex-1 overflow-y-auto overscroll-contain">
      {stats && <StatsBar stats={stats} />}

      {/* Life areas */}
      {categories.length > 0 && (
        <div className="px-4 py-3 border-b border-dg-ink">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[11px] uppercase tracking-wide text-dg-bevel">
              Life areas
            </p>
            <p className="text-[10px] text-dg-bevel-dark">✦ = created by the AI</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <span
                key={c.id}
                title={c.description ?? ""}
                className="text-[11px] px-2.5 py-1 bg-dg-green/15 border border-dg-cyan/30 text-indigo-200"
              >
                {c.is_auto && "✦ "}
                {c.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Memories */}
      {memories.length > 0 && (
        <div className="px-4 py-3 border-b border-dg-ink">
          <p className="text-[11px] uppercase tracking-wide text-dg-bevel mb-1.5">
            🧠 What I remember
          </p>
          <div className="space-y-1">
            {memories.slice(0, 8).map((m) => (
              <p key={m.id} className="text-xs text-dg-muted">
                {m.category ? (
                  <span className="text-dg-cyan mr-1">[{m.category}]</span>
                ) : null}
                {m.text}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Goals */}
      {goals.length > 0 && (
        <div className="px-4 py-3 border-b border-dg-ink space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-dg-bevel">Goals</p>
          {goals.map((g) => {
            const pct =
              g.target && g.target > 0
                ? Math.min(100, Math.round((g.progress / g.target) * 100))
                : null;
            return (
              <div key={g.id} className="text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-white">{g.title}</span>
                  <span className="text-xs text-dg-bevel">
                    {g.target ? `${g.progress}/${g.target}` : `${g.progress}`}
                  </span>
                </div>
                {pct !== null && (
                  <div className="h-1.5 mt-1 bg-dg-well overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Entry list */}
      <div className="px-4 py-4 space-y-3">
        {entries.length === 0 && (
          <p className="text-sm text-dg-bevel-dark text-center mt-8">
            No entries yet. Answer the AI below — speak or type.
          </p>
        )}
        {entries.map((e) => (
          <div
            key={e.id}
            className="bg-dg-panel border border-dg-ink px-4 py-3"
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-dg-bevel">
                {new Date(e.created_at).toLocaleString()}
              </span>
              <div className="flex items-center gap-2">
                {e.mood && <span className="text-xs text-dg-cyan">{e.mood}</span>}
                <span className="text-xs text-dg-gold">+{e.xp} XP</span>
              </div>
            </div>
            {e.summary && <p className="text-sm text-white">{e.summary}</p>}
            <p className="text-xs text-dg-bevel mt-1 whitespace-pre-wrap">
              {e.raw_text}
            </p>
            {(e.topics.length > 0 || e.categories.length > 0) && (
              <div className="flex flex-wrap gap-1 mt-2">
                {e.categories.map((c) => (
                  <span
                    key={`c-${c}`}
                    className="text-[10px] px-2 py-0.5 bg-dg-green/15 text-dg-cyan"
                  >
                    {c}
                  </span>
                ))}
                {e.topics.map((t) => (
                  <span
                    key={t}
                    className="text-[10px] px-2 py-0.5 bg-dg-well text-dg-muted"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Reflection transcript — the AI's question sits right above the input */}
      <div className="px-4 pt-3 border-t border-dg-ink">
        <div className="flex items-center justify-between mb-1.5">
          <p className="text-[11px] uppercase tracking-wide text-dg-bevel">
            💬 Your journal AI
          </p>
          {reflectMsgs.length > 0 && (
            <button
              onClick={startReflect}
              disabled={reflecting}
              className="text-[10px] text-dg-bevel hover:text-dg-muted disabled:opacity-40"
            >
              start over
            </button>
          )}
        </div>
        <div className="space-y-2 pr-1">
          {reflectMsgs.map((m, i) => (
            <div
              key={i}
              className={`max-w-[85%] px-3 py-2 text-sm whitespace-pre-wrap ${
                m.role === "assistant"
                  ? "bg-dg-green/15 border border-dg-cyan/20 text-white"
                  : "bg-dg-well border border-dg-bevel-dark text-white ml-auto"
              }`}
            >
              {m.content}
            </div>
          ))}
          {reflecting && (
            <div className="text-xs text-dg-bevel">thinking…</div>
          )}
          <div ref={reflEndRef} />
        </div>
      </div>

      </div>

      {/* Composer — the single input, pinned at the bottom */}
      <div className="px-4 pt-2 border-t border-dg-ink bg-dg-ink pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-2 items-end dg-panel px-4 py-3 focus-within:border-dg-cyan transition-colors">
          <textarea
            ref={taRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              recording
                ? "Listening… tap mic to stop"
                : transcribing
                ? "Transcribing…"
                : "Speak or type — the AI will ask you more…"
            }
            rows={1}
            className="flex-1 bg-transparent text-sm text-white placeholder-gray-500 resize-none outline-none max-h-40 overflow-y-auto leading-relaxed"
            onInput={(e) => {
              const t = e.currentTarget;
              t.style.height = "auto";
              t.style.height = `${t.scrollHeight}px`;
            }}
            disabled={saving}
          />
          <button
            onClick={toggle}
            disabled={saving || (transcribing && !recording)}
            aria-label={recording ? "Stop recording" : "Record voice"}
            className={`flex-shrink-0 w-8 h-8 flex items-center justify-center transition-colors disabled:opacity-40 ${
              recording
                ? "bg-dg-red hover:bg-red-500 animate-pulse"
                : "bg-dg-panel-hi hover:bg-dg-panel-hi"
            }`}
          >
            {transcribing ? (
              <span className="w-3 h-3 border-2 border-white/40 border-t-white animate-spin" />
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z" />
                <path d="M19 11a7 7 0 0 1-14 0H3a9 9 0 0 0 8 8.94V23h2v-3.06A9 9 0 0 0 21 11h-2z" />
              </svg>
            )}
          </button>
          <button
            onClick={save}
            disabled={saving || !text.trim()}
            className="flex-shrink-0 px-3 h-8 bg-dg-green hover:bg-dg-lime disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-xs font-medium transition-colors"
          >
            {saving ? "…" : "Send"}
          </button>
        </div>
        {voiceError ? (
          <p className="text-xs text-dg-red-hi mt-1.5 text-center">{voiceError}</p>
        ) : (
          <p className="text-xs text-dg-bevel-dark mt-1.5 text-center">
            {recording
              ? "Recording… speak as long as you like, tap mic to finish"
              : transcribing
              ? "Transcribing your last bit…"
              : "Each entry earns XP and the AI keeps the conversation going"}
          </p>
        )}
      </div>
    </div>
  );
}
