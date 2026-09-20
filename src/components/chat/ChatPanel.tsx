"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { MessageBubble, type Message, type Choices } from "./MessageBubble";
import { useVoiceInput } from "@/lib/useVoiceInput";

const CHOICES_MARKER = "[[CHOICES]]";

// Split a raw assistant payload into visible text + optional choice buttons.
function splitChoices(raw: string): { text: string; choices?: Choices } {
  const idx = raw.indexOf(CHOICES_MARKER);
  if (idx === -1) return { text: raw };
  const text = raw.slice(0, idx).trim();
  const json = raw.slice(idx + CHOICES_MARKER.length).trim();
  try {
    const parsed = JSON.parse(json) as Choices;
    if (Array.isArray(parsed.options) && parsed.options.length > 0) {
      return { text, choices: parsed };
    }
  } catch {
    // marker not fully streamed yet — show text, hold buttons
  }
  return { text };
}

const WELCOME: Message = {
  role: "assistant",
  content:
    "Hey! I'm Nova. Tell me what's on your mind — I'll help you capture todos, notes, and ideas, set reminders, keep everything organized, remember what matters, and search the web when I need to.",
};

const TEXT_EXTS = /\.(txt|md|csv|json|ts|tsx|js|jsx|py|sql|html|css|log|ini|yml|yaml|xml)$/i;
const MAX_ATTACH_CHARS = 50000;

// One identity, and it has a name: Nova. The assistant and the coach were never
// two people — the UI implied it for a while, and the header said so out loud
// ("Assistant and coach, one conversation"). There is one welcome because there
// is one partner, and the persona itself lives in the server prompt.
function randomId(): string {
  return (
    window.crypto?.randomUUID?.() ??
    `c-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

// Read (or lazily create) the base per-browser id used for assistant history.
function getBaseClientId(): string {
  if (typeof window === "undefined") return "server";
  try {
    let id = localStorage.getItem("pa:clientId");
    if (!id) {
      id = randomId();
      localStorage.setItem("pa:clientId", id);
    }
    return id;
  } catch {
    return "anon";
  }
}

// Which conversation this browser was last in — a CONVENIENCE, not the address.
//
// The conversation itself lives on the server now (see lib/conversations.ts), and this
// pointer is always verified against the server's list before it is used. That is the
// difference that matters: a stale pointer can cost you one click, but it can no longer
// strand your history on the device that wrote it, which is what 14 separate browser ids
// and 946 rows were doing.
const LAST_CONVERSATION_KEY = "pa:conversationId";

interface ConversationRow {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
  turns?: number;
}

/** Sidebar label: the first user message, or an honest placeholder. */
function labelOf(c: ConversationRow): string {
  if (c.title) return c.title;
  return `New conversation · ${c.created_at.slice(0, 10)}`;
}

/** Coarse relative time — the sidebar wants "3h", not a timestamp. */
function agoOf(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(mins)) return "";
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  return iso.slice(0, 10);
}

export function ChatPanel({ onItemsChange }: { onItemsChange: () => void }) {
  // One identity: there is no mode to pick any more.
  const [messages, setMessages] = useState<Message[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [attachedFile, setAttachedFile] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [multiSel, setMultiSel] = useState<Record<number, string[]>>({});
  // null means "the next message starts a new conversation": the id is assigned by the
  // SERVER and comes back in a response header. The client never mints identity.
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [listOpen, setListOpen] = useState(false);

  const {
    recording,
    transcribing,
    error: voiceError,
    toggle: toggleRecording,
  } = useVoiceInput((t) =>
    setInput((prev) => (prev ? `${prev} ${t}` : t).trim())
  );

  // The opening brief: the state of the world for a genuinely fresh chat.
  //
  // DISPLAY ONLY, and that is the whole point. It is never persisted and never
  // sent to the model, so the thread stays empty and the model's first turn is
  // still the user's. If it were a message, the assistant would open the day by
  // replying to its own greeting.
  const [brief, setBrief] = useState<{ text: string } | null>(null);
  // Fire it at most ONCE per mount: fetching is not something a render (or a
  // switch back to an empty thread) is allowed to trigger again.
  const briefFetchedRef = useRef(false);

  // Ask for the brief, then show it only if it has something to say. Failures
  // land on the same path as an empty brief — no bubble — because a greeting is
  // never worth an error message.
  const loadBrief = useCallback(async () => {
    if (briefFetchedRef.current) return;
    briefFetchedRef.current = true;
    try {
      const res = await fetch("/api/brief");
      const data = await res.json();
      const text = typeof data?.brief?.text === "string" ? data.brief.text.trim() : "";
      if (data?.brief?.hasContent && text) setBrief({ text });
    } catch {
      // no brief bubble
    }
  }, []);

  // The server's list of conversations. This is the thing that travels between devices:
  // the list is authoritative, and everything below is a view onto it.
  const loadConversations = useCallback(async (): Promise<ConversationRow[]> => {
    try {
      const res = await fetch("/api/conversations");
      const data = await res.json();
      const rows: ConversationRow[] = Array.isArray(data?.conversations)
        ? data.conversations
        : [];
      setConversations(rows);
      return rows;
    } catch {
      return [];
    }
  }, []);

  /**
   * Open a conversation and render its stored turns. Passing null means "start a new
   * one" — the screen clears and the server assigns an id on the first message.
   *
   * `allowBrief` is only true when the user is genuinely landing in an empty conversation
   * (mount with no history, or an explicit New chat). Opening an old empty conversation
   * should not fire the daily brief as if the day had restarted.
   */
  const openConversation = useCallback(
    async (id: string | null, opts: { allowBrief?: boolean } = {}) => {
      setConversationId(id);
      setMultiSel({});
      if (!id) {
        setMessages([WELCOME]);
        setBrief(null);
        if (opts.allowBrief) void loadBrief();
        return;
      }
      try {
        try {
          localStorage.setItem(LAST_CONVERSATION_KEY, id);
        } catch {
          // storage unavailable: the list is on the server, so nothing is lost
        }
        const res = await fetch(`/api/chat?conversation_id=${encodeURIComponent(id)}`);
        const data = await res.json();
        const rows: { role: string; content: string }[] = Array.isArray(data?.messages)
          ? data.messages
          : [];
        const restored: Message[] = rows
          .filter((r) => r.role === "user" || r.role === "assistant")
          .map((r) => ({ role: r.role as "user" | "assistant", content: r.content }));
        setMessages(restored.length > 0 ? restored : [WELCOME]);
        // Only a genuinely empty conversation gets a brief. Fire-and-forget: the chat
        // renders immediately either way, and a failure simply shows no bubble.
        if (restored.length === 0 && opts.allowBrief) {
          void loadBrief();
        } else {
          setBrief(null);
        }
      } catch {
        // History is best-effort; show the welcome on failure. No brief either: an
        // unknown history is not a fresh chat.
        setMessages([WELCOME]);
        setBrief(null);
      }
    },
    [loadBrief]
  );

  // Restore the conversation list, then land in the right conversation.
  //
  // Which one? The last one this browser was in, IF the server still lists it — and
  // otherwise the most recent. Never trusting the pointer blind is the whole point: an id
  // left over from another device, or a conversation that is gone, must not leave you
  // staring at an empty screen while your history sits one click away in the sidebar.
  //
  // `?prompt=…` is how notifications hand over: the evening reflection nudge and
  // the weekly goal check-in both open the conversation with their opener
  // pre-filled. It PRE-FILLS the message rather than sending it, deliberately:
  // auto-sending would have to race the history restore, and sendText closes over
  // the `messages` of this render — so it would wipe the conversation it had just
  // loaded. Prefilling also lets you edit the opener before sending.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await loadConversations();
      if (cancelled) return;
      let wanted: string | null = null;
      try {
        wanted = localStorage.getItem(LAST_CONVERSATION_KEY);
      } catch {
        wanted = null;
      }
      const pick =
        wanted && rows.some((c) => c.id === wanted) ? wanted : (rows[0]?.id ?? null);
      let prefilled = false;
      try {
        prefilled =
          new URLSearchParams(window.location.search).get("prompt") === "reflection";
      } catch {
        // no query string available
      }
      await openConversation(pick, { allowBrief: !prefilled });
      if (cancelled) return;
      try {
        const q = new URLSearchParams(window.location.search).get("prompt");
        if (q === "reflection") setInput("I want to do my evening reflection.");
        if (q === "goals") setInput("I want to do my weekly goal check-in.");
      } catch {
        // no query string available
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadConversations, openConversation]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // A new conversation. Nothing is deleted and the old one stays in the sidebar, so this
  // needs no confirmation any more — it is a door, not a shredder. (It used to mint a
  // fresh browser id, which is precisely how conversations became unfindable elsewhere.)
  function newChat() {
    if (loading) return;
    setConversationId(null);
    setMessages([WELCOME]);
    setMultiSel({});
    setAttachedFile(null);
    setFileError(null);
    // A new chat is the daily case this brief exists for: show today's again
    // rather than leaving a stale one from the previous conversation on screen.
    setBrief(null);
    void loadBrief();
    void loadConversations();
    inputRef.current?.focus();
  }

  function send() {
    const text = input.trim();
    if ((!text && !attachedFile) || loading) return;
    setInput("");
    sendText(text);
  }

  // Reads a file into text: plain-text types client-side, everything else
  // (PDF/DOCX/…) via the server parser at /api/upload.
  async function handleFile(file: File) {
    setFileError(null);
    try {
      let text: string;
      if (TEXT_EXTS.test(file.name)) {
        if (file.size > 4 * 1024 * 1024) {
          setFileError("Text file too large (max 4 MB).");
          return;
        }
        text = await file.text();
      } else {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (!res.ok) {
          setFileError(data.error ?? "Upload failed");
          return;
        }
        text = data.text ?? "";
      }
      if (!text.trim()) {
        setFileError("No readable text found in that file.");
        return;
      }
      setAttachedFile({
        name: file.name,
        text: text.slice(0, MAX_ATTACH_CHARS),
      });
    } catch (e) {
      setFileError(e instanceof Error ? e.message : "Could not read file");
    }
  }

  async function sendText(raw: string) {
    if (loading) return;

    const attach = attachedFile;
    if (attach) setAttachedFile(null);
    const displayText =
      raw.trim() || (attach ? `(attached file: ${attach.name})` : "");
    if (!displayText) return;

    // Fold the file content into the user message as context for the model.
    let message = raw.trim();
    if (attach) {
      const fileBlock = `[Attached file: ${attach.name}]\n\`\`\`\n${attach.text}\n\`\`\`\n\n`;
      message = message
        ? `${fileBlock}${message}`
        : `${fileBlock}Please read the attached file and help me with it.`;
    }

    // Mark any pending choice prompt as answered so its buttons disappear.
    const cleared = messages.map((m) =>
      m.choices && !m.answered ? { ...m, answered: true } : m
    );
    const userMessage: Message = { role: "user", content: displayText };
    setMessages([...cleared, userMessage]);
    setLoading(true);

    try {
      // We send only the new message + which conversation it belongs to. The server owns
      // the history, so this is what makes the same conversation continue on another
      // device. `client_id` still goes along as provenance ("this thread started on that
      // browser"), but it addresses nothing.
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          ...(conversationId ? { conversation_id: conversationId } : {}),
          client_id: getBaseClientId(),
        }),
      });

      if (!res.body) throw new Error("No response body");

      // Adopt the server's conversation id. On the first message of a new chat this is
      // where we learn it; afterwards it is the same id and only the list needs a refresh
      // (the new title, and the new ordering).
      const assigned = res.headers.get("X-Conversation-Id");
      if (assigned && assigned !== conversationId) {
        setConversationId(assigned);
        try {
          localStorage.setItem(LAST_CONVERSATION_KEY, assigned);
        } catch {
          // storage unavailable — the server's list is the authority anyway
        }
      }
      void loadConversations();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let assistantText = "";

      setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        assistantText += decoder.decode(value, { stream: true });
        const { text: visible, choices } = splitChoices(assistantText);
        setMessages((prev) => [
          ...prev.slice(0, -1),
          { role: "assistant", content: visible, choices },
        ]);
      }

      onItemsChange();
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "Something went wrong. Please try again." },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function pickSingle(option: string) {
    if (loading) return;
    sendText(option);
  }

  function toggleMulti(idx: number, option: string) {
    setMultiSel((prev) => {
      const cur = prev[idx] ?? [];
      const next = cur.includes(option)
        ? cur.filter((o) => o !== option)
        : [...cur, option];
      return { ...prev, [idx]: next };
    });
  }

  function confirmMulti(idx: number) {
    const sel = multiSel[idx] ?? [];
    if (sel.length === 0 || loading) return;
    setMultiSel((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    sendText(sel.join(", "));
  }

  function handleKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const current = conversations.find((c) => c.id === conversationId) ?? null;

  return (
    <div className="flex h-full">
      {/* Conversations. The list comes from the server, so it is the SAME list on every
          device — that is what makes "continue on my phone" work. Collapsed by default on
          small screens (the ☰ toggle in the header), always visible from md up. */}
      <aside
        className={`${listOpen ? "flex" : "hidden"} md:flex flex-col w-56 shrink-0 border-r border-white/5 bg-white/[0.02]`}
      >
        <div className="px-3 py-2 border-b border-white/5 flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wide text-gray-500">
            Conversations
          </span>
          <button
            onClick={newChat}
            disabled={loading}
            title="Start a new conversation (this one stays in the list)"
            className="text-sm text-gray-400 hover:text-gray-200 disabled:opacity-40"
          >
            ✚
          </button>
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {conversations.length === 0 && (
            <p className="px-3 py-2 text-[11px] text-gray-600">Nothing yet.</p>
          )}
          {conversations.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                void openConversation(c.id);
                setListOpen(false);
              }}
              className={`w-full text-left px-3 py-2 transition-colors hover:bg-white/5 ${
                c.id === conversationId ? "bg-indigo-600/20" : ""
              }`}
            >
              <div className="text-[12px] text-gray-300 leading-snug">{labelOf(c)}</div>
              <div className="text-[10px] text-gray-600">
                {agoOf(c.updated_at)}
                {typeof c.turns === "number" ? ` · ${c.turns} turns` : ""}
              </div>
            </button>
          ))}
        </div>
      </aside>

      <div className="flex flex-col flex-1 min-w-0">
      {/* Where you are, plus the two ways out: list (small screens) and new chat */}
      <div className="px-4 pt-3 border-b border-white/5">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => setListOpen((v) => !v)}
            title="Conversations"
            className="md:hidden text-sm text-gray-400 hover:text-gray-200"
          >
            ☰
          </button>
          <p className="text-xs text-gray-500 truncate">
            Nova · {current ? labelOf(current) : "new conversation"}
          </p>
          <button
            onClick={newChat}
            disabled={loading}
            title="Start a new conversation (this one stays in the list)"
            className="px-3 py-1 rounded-md text-xs font-medium text-gray-400 hover:text-gray-200 bg-white/5 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            ✚ New chat
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* The opening brief. Deliberately NOT a MessageBubble: no avatar, no
            reply semantics, quieter than anything the assistant says — it is a
            read of the record, not a turn in the conversation. Display-only, so
            it never reaches history or the model. */}
        {brief && (
          <div className="mb-3">
            <div className="flex items-center gap-2 px-1 mb-1">
              <span className="text-[10px] uppercase tracking-wide text-gray-500">
                Brief
              </span>
              <span className="text-[10px] text-gray-600">read from your record</span>
            </div>
            <div className="max-w-[80%] px-3.5 py-2.5 rounded-xl border border-white/5 bg-white/[0.02] text-xs leading-relaxed text-gray-400 whitespace-pre-wrap">
              {brief.text}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i}>
            <MessageBubble message={m} />
            {m.choices && !m.answered && (
              <div className="ml-9 mb-3 -mt-1 flex flex-wrap gap-2">
                {m.choices.mode === "single"
                  ? m.choices.options.map((opt) => (
                      <button
                        key={opt}
                        onClick={() => pickSingle(opt)}
                        disabled={loading}
                        className="px-3 py-1.5 rounded-full text-sm bg-indigo-600/20 border border-indigo-500/40 text-indigo-200 hover:bg-indigo-600/40 disabled:opacity-40 transition-colors"
                      >
                        {opt}
                      </button>
                    ))
                  : (
                    <>
                      {m.choices.options.map((opt) => {
                        const sel = (multiSel[i] ?? []).includes(opt);
                        return (
                          <button
                            key={opt}
                            onClick={() => toggleMulti(i, opt)}
                            disabled={loading}
                            className={`px-3 py-1.5 rounded-full text-sm border transition-colors disabled:opacity-40 ${
                              sel
                                ? "bg-indigo-600 border-indigo-500 text-white"
                                : "bg-indigo-600/10 border-indigo-500/40 text-indigo-200 hover:bg-indigo-600/30"
                            }`}
                          >
                            {sel ? "✓ " : ""}
                            {opt}
                          </button>
                        );
                      })}
                      <button
                        onClick={() => confirmMulti(i)}
                        disabled={loading || (multiSel[i] ?? []).length === 0}
                        className="px-3 py-1.5 rounded-full text-sm bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-30 transition-colors"
                      >
                        Confirm
                      </button>
                    </>
                  )}
              </div>
            )}
          </div>
        ))}
        {loading && messages[messages.length - 1]?.content === "" && (
          <div className="flex justify-start mb-3">
            <div className="w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center text-xs font-bold mr-2 flex-shrink-0 mt-1">
              AI
            </div>
            <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl rounded-bl-sm px-4 py-3">
              <div className="flex gap-1">
                <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:0ms]" />
                <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-4 pb-4 pt-2 border-t border-white/5">
        {/* Attached file chip */}
        {attachedFile && (
          <div className="mb-2 flex items-center gap-2 bg-indigo-600/10 border border-indigo-500/30 rounded-lg px-3 py-1.5 text-xs text-indigo-200">
            <span>📎 {attachedFile.name}</span>
            <span className="text-indigo-400/70">
              ({Math.round(attachedFile.text.length / 1024)} KB loaded)
            </span>
            <button
              onClick={() => setAttachedFile(null)}
              className="ml-auto text-indigo-300 hover:text-white"
              aria-label="Remove file"
            >
              ✕
            </button>
          </div>
        )}
        {fileError && (
          <div className="mb-2 text-xs text-red-400">{fileError}</div>
        )}

        <div className="flex gap-2 items-end bg-[#1a1a1a] border border-white/10 rounded-2xl px-4 py-3 focus-within:border-indigo-500/50 transition-colors">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            aria-label="Attach file"
            title="Attach a file (txt, pdf, docx, csv, code…)"
            className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKey}
            placeholder={
              recording
                ? "Listening… tap mic to stop"
                : transcribing
                ? "Transcribing…"
                : "Message your assistant…"
            }
            rows={1}
            className="flex-1 bg-transparent text-sm text-gray-100 placeholder-gray-500 resize-none outline-none max-h-40 overflow-y-auto leading-relaxed"
            style={{ height: "auto" }}
            onInput={(e) => {
              const t = e.currentTarget;
              t.style.height = "auto";
              t.style.height = `${t.scrollHeight}px`;
            }}
            disabled={loading}
          />
          <button
            onClick={toggleRecording}
            disabled={loading || (transcribing && !recording)}
            aria-label={recording ? "Stop recording" : "Record voice"}
            className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              recording
                ? "bg-red-600 hover:bg-red-500 animate-pulse"
                : "bg-white/10 hover:bg-white/20"
            }`}
          >
            {transcribing ? (
              <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z" />
                <path d="M19 11a7 7 0 0 1-14 0H3a9 9 0 0 0 8 8.94V23h2v-3.06A9 9 0 0 0 21 11h-2z" />
              </svg>
            )}
          </button>
          <button
            onClick={send}
            disabled={loading || (!input.trim() && !attachedFile)}
            className="flex-shrink-0 w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
            </svg>
          </button>
        </div>
        <p
          className={`text-xs mt-1.5 text-center ${
            voiceError || fileError ? "text-red-400" : "text-gray-600"
          }`}
        >
          {(voiceError ?? fileError) ??
            "Enter to send · Shift+Enter for new line · 🎤 to dictate · 📎 to attach a file"}
        </p>
      </div>
      </div>
    </div>
  );
}
