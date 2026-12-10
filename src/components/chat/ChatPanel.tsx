"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { MessageBubble, type Message, type Choices } from "./MessageBubble";
import { useVoiceInput } from "@/lib/useVoiceInput";
import { MAX_UPLOAD_BYTES, shrinkImage, tooBigMessage, uploadFailureMessage } from "@/lib/image-shrink";
import { BRIEF_DAY_KEY, shouldShowBrief, turnDay } from "@/lib/brief-day";
import { logicalDay } from "@/lib/dates";
import { dayDividerLabels } from "@/lib/chat-days";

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

// The first message of a chat that has no history. It is the one line that greets him by name,
// so it says hello and asks what the day holds — the capability list it used to carry was Nova
// describing herself to a user who built her.
const WELCOME: Message = {
  role: "assistant",
  content: "Hey Dimi, wie gehts dir? Was machen wir heute?",
};

const TEXT_EXTS = /\.(txt|md|csv|json|ts|tsx|js|jsx|py|sql|html|css|log|ini|yml|yaml|xml)$/i;
const MAX_ATTACH_CHARS = 50000;
// A PICTURE IS READ, NOT LOADED (2026-10-27). His request: "der Assistent soll Bilder erkennen können (Fotos von
// Postern, Kassenbons, Screenshots)". The reading already existed — lib/images.ts sends the bytes to a vision model
// and returns TEXT, and /api/upload has routed images there since 2026-10-10 — so what was missing was a way to get
// a picture IN. The chat on his phone is this web app (the APK is widgets and reminders, no chat screen), and its
// file input offered a file browser, no camera. Hence the button below.
const IMAGE_RE = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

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

// There is NO conversations list in this UI, on purpose: the current conversation loads by
// itself on every device, and a history browser is noise in something you use daily. The
// conversations still exist in the database (grouped, titled, recoverable) — they are just
// not a screen.

export function ChatPanel({ onItemsChange }: { onItemsChange: () => void }) {
  // One identity: there is no mode to pick any more.
  const [messages, setMessages] = useState<Message[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  // `path`/`url` are set for a PICTURE that has been stored (2026-11-23): the bytes live in the private bucket and
  // the message references them, so the bubble can show the image instead of a transcript. `text` is the vision
  // model's reading — it still goes to the model, and never into the bubble.
  const [attachedFile, setAttachedFile] = useState<{
    name: string;
    text: string;
    path?: string;
    url?: string;
  } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  // TYPING WHILE SHE IS STILL WORKING (2026-10-26). His words: "when NOVA replied and is still working, i cannot
  // type into the message box field. like it is locked. but NOVA can work in the background and queue the
  // messages, right?"
  //
  // Right — and the queue lives HERE, not on the server. A second POST while a turn is streaming would be two
  // turns reading the same history at once, which is precisely how he once got two contradictory replies 11
  // seconds apart (2026-10-20). So the box never locks: Enter during a turn parks the message, and it goes out
  // the moment the current turn is finished, one after another.
  const [queued, setQueued] = useState<string[]>([]);
  const drainingRef = useRef(false);
  // The status the server streams while the turn runs ("Nova arbeitet…"). A STATE, not a message: it is
  // shown under the composer and disappears the moment the real answer starts arriving.
  const [workStatus, setWorkStatus] = useState<string | null>(null);
  // True while something of his is still owed in the background — the panel pokes the queue and keeps the
  // status line honest until the answer lands (see the effect below).
  const [jobWatch, setJobWatch] = useState(false);
  // THE SENTENCE SHOWN WHILE THE ANSWER IS OWED (2026-12-09). His report: "manchmal ist eine Nachricht von Nova schon
  // ready, aber ich muss den browser refreshen — ich will sie sofort sehen wenn sie da ist." A state and not a chat
  // bubble on purpose: a placeholder message would bury the state machine (the thread must keep ENDING on his
  // message while an answer is owed, or nothing can tell "answered" from "still waiting").
  const [waiting, setWaiting] = useState<string | null>(null);
  // HOW LONG HAS SHE BEEN WORKING (2026-10-28). His report: "ich schicke eine Antwort ab, dann kommt irgendwie kein
  // feedback und dann schick ich nochmal was ein und 5 min später refreshe ich und ich hab anscheinend eine antwort
  // gekriegt dazwischen". Nothing was lost — the silence was the problem, and a spinner with no number on it is
  // indistinguishable from a frozen page.
  const [busySeconds, setBusySeconds] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The rear camera, separately — `capture` on one input would apply to every upload. */
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [multiSel, setMultiSel] = useState<Record<number, string[]>>({});
  // null means "the next message starts a new conversation": the id is assigned by the
  // SERVER and comes back in a response header. The client never mints identity.
  const [conversationId, setConversationId] = useState<string | null>(null);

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

  /**
   * The server's list of conversations — fetched at startup and never rendered.
   *
   * It is still what makes "my current conversation is always loaded" work on a device
   * that has never seen this history: the newest entry in this list IS the conversation
   * you were just in. No list in the UI needed.
   */
  const loadConversations = useCallback(
    async (): Promise<{
      rows: { id: string; updated_at: string }[];
      activeId: string | null;
    }> => {
      try {
        const res = await fetch("/api/conversations");
        const data = await res.json();
        return {
          rows: Array.isArray(data?.conversations) ? data.conversations : [],
          activeId: typeof data?.activeId === "string" ? data.activeId : null,
        };
      } catch {
        return { rows: [], activeId: null };
      }
    },
    []
  );

  /**
   * Today's brief, at most once per logical day per device.
   *
   * It used to be gated on an EMPTY conversation — which quietly tied the daily brief to the New-chat button.
   * The button is gone (2026-10-06) because he says he will never start a new chat, so the gate moved to the
   * DAY: the brief returns when the thread's newest turn belongs to an earlier day, which is what "today's
   * brief" always meant. The rule itself lives in lib/brief-day.ts, pure and tested, so it is not buried in
   * a component that only a browser can exercise.
   */
  const maybeBrief = useCallback(
    (newestTurnAt: string | null) => {
      const readMarker = (): string | null => {
        try {
          return localStorage.getItem(BRIEF_DAY_KEY);
        } catch {
          return null;
        }
      };
      const today = logicalDay();
      if (
        !shouldShowBrief({ today, lastTurnDay: turnDay(newestTurnAt), lastBriefedDay: readMarker() })
      ) {
        setBrief(null);
        return;
      }
      try {
        localStorage.setItem(BRIEF_DAY_KEY, today);
      } catch {
        // Storage unavailable: the brief may repeat, which is better than never appearing.
      }
      void loadBrief();
    },
    [loadBrief]
  );

  /**
   * Open a conversation and render its stored turns. Passing null means "start a new
   * one" — the screen clears and the server assigns an id on the first message.
   *
   * `allowBrief` is false only when a notification pre-filled an opener. WHETHER a brief appears is
   * then decided by maybeBrief above, from the day rather than from the conversation's emptiness.
   */
  const openConversation = useCallback(
    async (id: string | null, opts: { allowBrief?: boolean } = {}) => {
      setConversationId(id);
      setMultiSel({});
      // A re-read of the thread answers the wait by definition — whether the answer came from the stream, the queue or
      // another device.
      setWaiting(null);
      if (!id) {
        setMessages([WELCOME]);
        setBrief(null);
        if (opts.allowBrief) maybeBrief(null);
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
        const rows: { role: string; content: string; created_at?: string }[] = Array.isArray(
          data?.messages
        )
          ? data.messages
          : [];
        const restored: Message[] = rows
          .filter((r) => r.role === "user" || r.role === "assistant")
          // `at` rides along so the day dividers can group the thread: it is the server's timestamp for a
          // stored turn, and absent for one he sends from this screen (which inherits the previous turn's day).
          // A stored picture comes back as a picture: `media.path` → /api/media/<path>, which sits behind the login.
          .map((r) => {
            const media = (r as { media?: { path?: unknown; name?: unknown } | null }).media;
            const path = media && typeof media.path === "string" ? media.path : "";
            return {
              role: r.role as "user" | "assistant",
              content: r.content,
              at: r.created_at,
              ...(path
                ? {
                    media: {
                      path,
                      url: `/api/media/${path}`,
                      name: typeof media?.name === "string" ? media.name : undefined,
                    },
                  }
                : {}),
            };
          });
        setMessages(restored.length > 0 ? restored : [WELCOME]);
        // A THREAD THAT ENDS ON HIS OWN MESSAGE IS NOT FINISHED (2026-10-28) — it is a turn that is still owed an
        // answer, usually because the 60-second ceiling killed the stream and the queue is finishing it. Watching
        // the queue here is what makes the answer appear on its own after a reload, instead of him discovering it
        // five minutes later by refreshing: exactly what he described.
        if (restored.length > 0 && restored[restored.length - 1].role === "user") setJobWatch(true);
        // The NEWEST turn says which day this thread last belonged to, and that is what decides the brief.
        // Fire-and-forget: the chat renders immediately either way, and a failure simply shows no bubble.
        if (opts.allowBrief) maybeBrief(rows[rows.length - 1]?.created_at ?? null);
        else setBrief(null);
      } catch {
        // History is best-effort; show the welcome on failure. No brief either: an
        // unknown history is not a fresh chat.
        setMessages([WELCOME]);
        setBrief(null);
      }
    },
    [maybeBrief]
  );

  // Restore the conversation list, then land in the right conversation.
  //
  // Which one? The last one this browser was in, IF the server still lists it — and
  // otherwise the most recent. Never trusting the pointer blind is the whole point: an id
  // left over from another device, or a conversation that is gone, must not leave you
  // staring at an empty screen when your conversation is one query away.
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
      const { rows, activeId } = await loadConversations();
      if (cancelled) return;
      let wanted: string | null = null;
      try {
        wanted = localStorage.getItem(LAST_CONVERSATION_KEY);
      } catch {
        wanted = null;
      }
      // THE SERVER'S ACTIVE CONVERSATION WINS. That is what "the same conversation on every
      // device" means, and it is the fix for the 2026-09-22 bug where this laptop opened
      // yesterday's thread because yesterday's id was the one it happened to have stored.
      //
      // The local pointer is only a fallback for the case where the server has no pointer yet
      // (a fresh install, or the app_state table not migrated yet), and `rows[0]` — the newest by
      // activity — is the last resort. Note the ordering is deliberate and narrow: the pointer can
      // no longer OUTVOTE the server, which is precisely what it used to do.
      const pick =
        activeId ??
        (wanted && rows.some((c) => c.id === wanted) ? wanted : (rows[0]?.id ?? null));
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

  // WHERE THE DAYS BREAK (2026-10-06), his ask: "when a new day starts, could you insert a little date
  // separator like in whats app in the chat?" Now that the thread never ends, this label is the only thing
  // that separates "yesterday" from "an hour ago". Recomputed when the thread changes, never per render.
  const dayLabels = useMemo(() => dayDividerLabels(messages), [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // ...AND WHEN THE COMPOSER GROWS, which is the half that was missing. His words, twice on
  // 2026-10-02: "Das Chatfenster ist zu klein. Es soll beim Tippen expandieren und automatisch zur
  // letzten Zeile scrollen, damit man ... die eigene letzte Nachricht prüfen/korrigieren kann."
  //
  // The scroll above fires on NEW MESSAGES, and typing adds none — so while he wrote a long message
  // the composer grew, the message list was squeezed by that much, and his own last line slid out of
  // view with nothing re-anchoring it. That is the whole bug: not a missing scroll, an un-repeated one.
  // THE COMPOSER SHRINKS AGAIN (2026-10-26), his second ask: "when i send a message, the message box needs to
  // resize as soon as the field becomes empty".
  //
  // The growth used to live in onInput, which only fires on a HUMAN keystroke — so every programmatic
  // setInput("") (the message just sent, a cleared voice transcript, the prefilled opener) left the box sitting
  // at its last height, empty and tall. Driving it from the VALUE instead of the event gives both directions one
  // source of truth, and it runs before the measurement effect below so that one sees the settled height.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  const composerHeight = useRef(0);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const grew = el.scrollHeight > composerHeight.current;
    composerHeight.current = el.scrollHeight;
    if (grew) bottomRef.current?.scrollIntoView({ block: "end" });
  }, [input]);

  // NO newChat() ANY MORE (2026-10-06): "i will never start a new chat, right? we will do one thread?" —
  // correct, and the app already behaves that way underneath: the model reads the last 40 turns
  // (getConversationTurns), so a thread that never ends keeps its tail instead of growing a context, and the
  // durable things (facts, registers, compacted memory) live outside the transcript entirely.
  //
  // Deleting it also removes the only action in this panel that could lose his place on screen, and the
  // confirm() dialog that had to apologise for it. What the button was doing invisibly — being the daily
  // trigger for the brief — is now the day's job: see maybeBrief above.

  function send() {
    const text = input.trim();
    if (!text && !attachedFile) return;

    // SHE IS BUSY: park it instead of swallowing it. The old `|| loading` guard is why the box felt locked —
    // the message was simply dropped, so the only way to say anything was to wait. Text queues; a file cannot
    // (it is content for ONE message and the attach button is disabled mid-turn anyway), so with a file and no
    // text there is nothing sensible to hold.
    if (loading) {
      if (!text) return;
      setQueued((q) => [...q, text]);
      setInput("");
      return;
    }

    setInput("");
    sendText(text);
  }

  // DRAIN THE QUEUE — one turn at a time, never two at once.
  //
  // `loading` going false is the trigger, and the ref keeps a re-render (or React's double-invoked effects in
  // development) from sending the same parked message twice.
  useEffect(() => {
    if (loading || drainingRef.current) return;
    const next = queued[0];
    if (!next) return;
    drainingRef.current = true;
    setQueued((q) => q.slice(1));
    void sendText(next).finally(() => {
      drainingRef.current = false;
    });
    // sendText is re-created every render; depending on it would re-run this effect on each one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, loading]);

  // THE CLOCK BEHIND "Nova arbeitet… 34 s" (2026-10-28). It runs while a turn streams AND while an unanswered
  // message is being finished in the background, because the second state is the one that used to look like a
  // frozen page.
  useEffect(() => {
    if (!loading && !jobWatch && !waiting) {
      setBusySeconds(0);
      return;
    }
    setBusySeconds(0);
    const id = setInterval(() => setBusySeconds((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [loading, jobWatch, waiting]);

  // Reads a file into text: plain-text types client-side, everything else
  // (PDF/DOCX/…) via the server parser at /api/upload.
  // ---- THE BACKGROUND WATCH (2026-10-14) ----
  //
  // A turn can now hand work to the queue ("Nova has an assistant"): the tool returns at once and the answer
  // arrives later as its own message. Something has to POKE that queue, and on this plan no cron may run more
  // than once a day — so while this tab is open, it pokes. Every poke also reports how much is still owed;
  // when nothing is, the watch stops and the thread reloads, which is how the finished answer appears.
  useEffect(() => {
    if (!jobWatch || !conversationId) return;
    let cancelled = false;

    const tick = async () => {
      try {
        const res = await fetch("/api/jobs/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversation_id: conversationId }),
        });
        const data = (await res.json()) as { pending?: number; finished?: { id: string }[] };
        if (cancelled) return;
        if ((data.pending ?? 0) === 0) {
          setJobWatch(false);
          if ((data.finished?.length ?? 0) > 0) {
            await openConversation(conversationId, { allowBrief: false });
          }
        }
      } catch {
        // A failed poke is not something he needs to see: the next tick tries again, and the phone or the
        // morning run would pick the job up anyway.
      }
    };

    void tick();
    const id = setInterval(tick, 8000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [jobWatch, conversationId, openConversation]);

  // ---- THE THREAD WATCH: "sofort sehen, wenn sie da ist" (2026-12-09, his report) ----
  //
  // The panel used to learn about an answer from ONE door: its own stream. There are three — the stream, the QUEUE (a
  // chat_turn job that outlives the request) and ANOTHER DEVICE (his phone pokes /api/widget/jobs, the morning run
  // finishes the queue). The ledger shows what that costs: 88 chat_turn jobs in three days, a dozen of them STARTED
  // four to ten hours after the turn, i.e. the answer was written while no tab was watching. The row existed; the
  // screen never knew; a refresh re-read it. That is his symptom, exactly.
  //
  // So while an answer is OWED, ask the cheapest question there is — "what is the newest row?" (one row, no thread, no
  // model) — and re-read the thread only when that timestamp MOVES. The first answer is the baseline (his own
  // message, already on screen). The tab also asks once more the moment it becomes visible again: a suspended phone
  // is precisely when the answer lands unseen.
  const awaitingAnswer =
    loading || jobWatch || waiting !== null || messages[messages.length - 1]?.role === "user";

  useEffect(() => {
    if (!awaitingAnswer || !conversationId) return;
    let cancelled = false;
    let seen: string | null = null;
    let reloads = 0;
    const startedAt = Date.now();

    const check = async (): Promise<void> => {
      if (cancelled) return;
      // A wait that never resolves must not poll for ever — longer than any turn, so a real answer always wins.
      if (Date.now() - startedAt > 25 * 60_000 || reloads > 3) return;
      try {
        const res = await fetch(`/api/chat?head=1&conversation_id=${encodeURIComponent(conversationId)}`);
        const data = (await res.json()) as { at?: string | null };
        if (cancelled || !data.at) return;
        if (seen === null) {
          seen = data.at; // the row already on screen
          return;
        }
        if (data.at !== seen) {
          seen = data.at;
          reloads += 1;
          await openConversation(conversationId, { allowBrief: false });
        }
      } catch {
        // A failed check is nothing he needs to see: the next one tries again (and the visible tab checks last).
      }
    };

    void check();
    const id = window.setInterval(() => void check(), 3000);
    const onVisible = (): void => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [awaitingAnswer, conversationId, openConversation]);

  async function handleFile(file: File) {
    setFileError(null);
    try {
      let text: string;
      if (TEXT_EXTS.test(file.name)) {
        if (file.size > MAX_UPLOAD_BYTES) {
          setFileError("Text file too large (max 4 MB).");
          return;
        }
        text = await file.text();
      } else if (IMAGE_RE.test(file.name)) {
        // A PICTURE IS STORED, THEN READ (2026-11-23). His words: "when i send an image it is converted to text i
        // think. i want this to happen in the background while the user sees the image as an image in the chat."
        //
        // So the bytes go to /api/media (a private bucket), the reading comes back as `text`, and the SCREEN gets
        // a path + url. The bubble renders the photo; `text` is handed to the model as media.description. Still
        // shrunk first: a camera picture is 3–8 MB and the platform accepts ~4.5 MB of request body.
        const prepared = await shrinkImage(file);
        if (prepared.size > MAX_UPLOAD_BYTES) {
          setFileError(tooBigMessage(prepared.size));
          return;
        }
        const fd = new FormData();
        fd.append("file", prepared);
        const res = await fetch("/api/media", { method: "POST", body: fd });
        // NEVER assume JSON (2026-11-22): a platform 413 or a proxy page is not ours, and res.json() on it threw
        // the platform's message into his face instead of naming the problem.
        const raw = await res.text();
        let parsed: { path?: unknown; url?: unknown; text?: unknown; warning?: unknown } = {};
        try {
          parsed = JSON.parse(raw) as { path?: unknown; url?: unknown; text?: unknown; warning?: unknown };
        } catch {
          // not our JSON — uploadFailureMessage() says what the status means
        }
        if (!res.ok || typeof parsed.path !== "string") {
          setFileError(uploadFailureMessage(res.status, raw, prepared.size));
          return;
        }
        const path = parsed.path;
        setAttachedFile({
          name: file.name,
          text: typeof parsed.text === "string" ? parsed.text : "",
          path,
          url: typeof parsed.url === "string" ? parsed.url : `/api/media/${path}`,
        });
        if (typeof parsed.warning === "string") {
          // The picture IS stored; only the reading failed. Saying that is better than a silent empty description.
          setFileError(`Das Bild ist gespeichert, aber lesen ging nicht: ${parsed.warning}`);
        }
        return;
      } else {
        const prepared = await shrinkImage(file);
        if (prepared.size > MAX_UPLOAD_BYTES) {
          setFileError(tooBigMessage(prepared.size));
          return;
        }
        const fd = new FormData();
        fd.append("file", prepared);
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        const raw = await res.text();
        let parsed: { error?: unknown; text?: unknown } = {};
        try {
          parsed = JSON.parse(raw) as { error?: unknown; text?: unknown };
        } catch {
          // not our JSON — uploadFailureMessage() says what the status means
        }
        if (!res.ok) {
          setFileError(uploadFailureMessage(res.status, raw, prepared.size));
          return;
        }
        text = typeof parsed.text === "string" ? parsed.text : "";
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
    const isPicture = !!attach?.path;

    // A PICTURE IS A PICTURE (2026-11-23): when the composer stored the bytes, the message is HIS WORDS plus the
    // image — the vision model's reading travels as `media.description` and never appears on screen. A DOCUMENT
    // still travels as text, because a PDF has no thumbnail and its text IS the content.
    const media =
      attach && isPicture
        ? { path: attach.path as string, name: attach.name, url: attach.url, description: attach.text }
        : undefined;

    const displayText = raw.trim() || (attach && !isPicture ? `(attached file: ${attach.name})` : "");
    if (!displayText && !media) return;

    let message = raw.trim();
    if (attach && !isPicture) {
      const fileBlock = `[Attached file: ${attach.name}]\n\`\`\`\n${attach.text}\n\`\`\`\n\n`;
      message = message
        ? `${fileBlock}${message}`
        : `${fileBlock}Please read the attached file and help me with it.`;
    }

    // Mark any pending choice prompt as answered so its buttons disappear.
    const cleared = messages.map((m) =>
      m.choices && !m.answered ? { ...m, answered: true } : m
    );
    const userMessage: Message = {
      role: "user",
      content: displayText,
      ...(media
        ? { media: { path: media.path, url: media.url ?? `/api/media/${media.path}`, name: media.name } }
        : {}),
    };
    setMessages([...cleared, userMessage]);
    // Whether the server registered a background job for this turn (2026-10-18). The panel only uses it to
    // decide whether to keep poking the queue — the recovery itself is server-side, so it works even if this
    // tab dies with the stream.
    let turnJobQueued = false;
    setLoading(true);
    setWaiting(null);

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
          // The picture is REFERENCED, not re-sent: the bytes are already stored, and the reading goes with it so
          // the row the server writes carries what the model needs (lib/media.ts).
          ...(media
            ? { media: { path: media.path, name: media.name, description: media.description } }
            : {}),
          ...(conversationId ? { conversation_id: conversationId } : {}),
          client_id: getBaseClientId(),
        }),
      });

      turnJobQueued = res.headers.get("X-Turn-Job") === "1";

      if (!res.body) throw new Error("No response body");

      // Adopt the server's conversation id. On the first message of a new chat this is
      // where we learn it; afterwards it is the same id, and nothing needs refreshing —
      // there is no list on screen to keep in sync.
      const assigned = res.headers.get("X-Conversation-Id");
      if (assigned && assigned !== conversationId) {
        setConversationId(assigned);
        try {
          localStorage.setItem(LAST_CONVERSATION_KEY, assigned);
        } catch {
          // storage unavailable — the server's list is the authority anyway
        }
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let assistantText = "";
      // The marker the server puts in front of its progress line (see /api/chat). Parsed here, never shown
      // as text, and never stored: the database keeps the answer alone.
      const WORK_MARKER = "\u200b[[WORK]] ";

      setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        assistantText += decoder.decode(value, { stream: true });
        const { text: visible, choices } = splitChoices(assistantText);

        // Split the stream into the STATUS (lines while she works) and the ANSWER, so the status is rendered as a
        // state instead of as words in her mouth.
        //
        // MORE THAN ONE STATUS ARRIVES NOW (2026-11-30): the loop reports each step — thinking, which tools, checking
        // its own answer — so the line moves while the turn runs instead of sitting still for a minute. The LAST
        // status is the current one, and EVERY marker line is removed from the answer: the first version used
        // indexOf, which with several markers would have left the earlier status lines inside her reply.
        const statuses = [...visible.matchAll(/\u200b\[\[WORK\]\] ([^\n]*)\n?/g)].map((m) => m[1]);
        const content = visible.replace(/\u200b\[\[WORK\]\] [^\n]*\n?/g, "");
        // ONCE WORDS ARE ON SCREEN THE STATUS HAS DONE ITS JOB (2026-11-30): the answer now ARRIVES as it is written,
        // so the streaming text is the progress and a "Nova arbeitet… 34 s" line beside it would only contradict it.
        // Until the first word arrives that line is the only sign of life, and the newest status is the true one.
        const newestStatus = statuses.length ? statuses[statuses.length - 1].trim() || null : null;
        setWorkStatus(content.trim() ? null : newestStatus);

        setMessages((prev) => [
          ...prev.slice(0, -1),
          { role: "assistant", content, choices },
        ]);
      }

      // AN EMPTY STREAM IS A DEAD STREAM (2026-12-09). A killed connection can end CLEANLY with no body — the note at
      // the top of /api/chat has known this since 2026-10-18 — and this path used to treat that as a finished turn: an
      // empty bubble stayed on screen and the queue's answer was never announced. Send it through the failure path,
      // which re-reads the thread and keeps waiting.
      if (!assistantText.trim()) throw new Error("the stream ended without an answer");

      onItemsChange();
      // The turn is over, but something may have been handed to the background (a delegated review, for
      // instance). Watching costs one cheap request when nothing is pending, and it is what makes the answer
      // appear on its own.
      setJobWatch(true);
    } catch {
      // NOT A DEAD END ANYMORE (2026-10-15). His report: "sometimes i send a message and it just starts
      // thinking, then i switch tab, and then it says error and then i refresh and my message is gone." The
      // route now saves his sentence the moment it arrives, so the right move is to RE-READ the thread rather
      // than apologise over it: his message is on the server, and an answer that landed after the stream died
      // is on the server too. If that re-read itself fails, his own bubble stays on screen regardless.
      let restored: Message[] | null = null;
      try {
        const res = await fetch(`/api/chat${conversationId ? `?conversation_id=${conversationId}` : ""}`);
        const data = (await res.json()) as { messages?: Message[] };
        if (Array.isArray(data.messages)) restored = data.messages;
      } catch {
        // best-effort: the notice below is still honest, and his bubble is still on screen
      }
      // It may simply have ARRIVED without the stream surviving to say so — then there is nothing to apologise
      // for, and nothing to retry.
      const alreadyAnswered =
        !!restored && restored.length > 0 && restored[restored.length - 1].role === "assistant";

      // THE QUEUE IS ALREADY FINISHING THIS TURN (2026-10-18). The route registers a chat_turn job BEFORE it
      // calls the model and says so in `X-Turn-Job`, so the answer still arrives when the stream is killed at
      // the 60-second ceiling — and even when this tab is closed, because the delivery and the push are
      // server-side. Deliberately NOTHING is sent from here: noticing a dead stream in the browser is exactly
      // what failed the first time (a killed stream can end cleanly and never throw).
      const queued = turnJobQueued;

      // THE WAIT IS A STATE, NOT A BUBBLE (2026-12-09). This used to push an assistant MESSAGE ("Das dauert länger…"),
      // which then sat in the thread as if she had said it — and, worse, made "the thread ends on his message" false,
      // which is the one signal that tells the panel an answer is still owed. The sentence is shown under the composer
      // instead, the empty bubble the stream opened is dropped, and the thread watch keeps asking whether it landed.
      setMessages((prev) => {
        const base = restored && restored.length > 0 ? restored : prev;
        const last = base[base.length - 1];
        return last && last.role === "assistant" && !last.content.trim() ? base.slice(0, -1) : base;
      });
      setWaiting(
        alreadyAnswered
          ? null
          : queued
            ? "Die Verbindung hat aufgegeben — ich rechne im Hintergrund weiter und melde mich, sobald ich fertig bin."
            : "Die Antwort ist nicht angekommen. Deine Nachricht ist gespeichert — schick sie gern nochmal."
      );
    } finally {
      setLoading(false);
      setWorkStatus(null);
      // ONLY NOW MAY THE QUEUE BE ASKED (2026-10-18). The watch must not start while the stream is live: the
      // very first poke would claim this turn's job, find no answer yet (the stream has not written one), and
      // run the SAME turn a second time — two answers and twice the cost, on every turn. After this point the
      // turn is either finished (the job then delivers nothing) or dead, and the job IS the answer.
      if (turnJobQueued) setJobWatch(true);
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

  return (
    <div className="flex flex-col h-full">
      {/* One identity, and no reset button. No list of past conversations either: the current one loads by
          itself on every device, which is the part that matters — and it never ends now, which is the point.
          The label is left as the whole header, which is honest: there is exactly one conversation. */}
      <div className="px-4 pt-3 border-b border-dg-ink">
        <p className="text-xs text-dg-bevel">Nova · one conversation</p>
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
              <span className="text-[10px] uppercase tracking-wide text-dg-bevel">
                Brief
              </span>
              <span className="text-[10px] text-dg-bevel-dark">read from your record</span>
            </div>
            <div className="max-w-[80%] px-3.5 py-2.5 border border-dg-ink bg-white/[0.02] text-xs leading-relaxed text-dg-muted whitespace-pre-wrap">
              {brief.text}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i}>
            {/* THE DAY DIVIDER: one quiet centred label the first time the day changes, and nothing on every
                other message. Same reasoning as WhatsApp's — it is orientation, not content. */}
            {dayLabels[i] && (
              <div className="flex items-center gap-2 my-3">
                <div className="flex-1 h-px bg-dg-ink" />
                <span className="text-[10px] uppercase tracking-wide text-dg-bevel">
                  {dayLabels[i]}
                </span>
                <div className="flex-1 h-px bg-dg-ink" />
              </div>
            )}
            <MessageBubble message={m} />
            {m.choices && !m.answered && (
              <div className="ml-9 mb-3 -mt-1 flex flex-wrap gap-2">
                {m.choices.mode === "single"
                  ? m.choices.options.map((opt) => (
                      <button
                        key={opt}
                        onClick={() => pickSingle(opt)}
                        disabled={loading}
                        className="px-3 py-1.5 text-sm bg-dg-green/20 border border-dg-cyan/40 text-indigo-200 hover:bg-dg-green/40 disabled:opacity-40 transition-colors"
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
                            className={`px-3 py-1.5 text-sm border transition-colors disabled:opacity-40 ${
                              sel
                                ? "bg-dg-green border-dg-cyan text-white"
                                : "bg-dg-green/10 border-dg-cyan/40 text-indigo-200 hover:bg-dg-green/30"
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
                        className="px-3 py-1.5 text-sm bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-30 transition-colors"
                      >
                        Confirm
                      </button>
                    </>
                  )}
              </div>
            )}
          </div>
        ))}
        {/* THE WAIT, MADE VISIBLE AND COUNTED (2026-10-28).
            It shows while a turn streams AND while a thread has an unanswered message and the queue is finishing it
            (a reload lands in that state). The second state is the one he was missing: nothing on screen, then an
            answer appearing from nowhere after a manual refresh. */}
        {(loading || waiting || (jobWatch && messages[messages.length - 1]?.role === "user")) && (
          <div className="flex justify-start mb-3">
            <div className="w-7 h-7 bg-dg-green flex items-center justify-center text-xs font-bold mr-2 flex-shrink-0 mt-1">
              AI
            </div>
            <div className="bg-dg-panel border border-dg-ink px-4 py-3">
              <div className="flex items-center gap-2">
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 bg-gray-500 animate-bounce [animation-delay:0ms]" />
                  <span className="w-1.5 h-1.5 bg-gray-500 animate-bounce [animation-delay:150ms]" />
                  <span className="w-1.5 h-1.5 bg-gray-500 animate-bounce [animation-delay:300ms]" />
                </div>
                <span className="text-xs text-dg-bevel">{busySeconds}s</span>
              </div>
              <p className="mt-1.5 text-xs text-dg-bevel">
                {waiting ??
                  (jobWatch && !loading
                    ? "die Verbindung gibt nach 60 s auf — sie rechnet im Hintergrund weiter und die Antwort erscheint hier von selbst"
                    : "sie liest deinen Tag und arbeitet an der Antwort")}
              </p>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-4 pb-4 pt-2 border-t border-dg-ink">
        {/* Attached file chip */}
        {attachedFile && (
          <div className="mb-2 flex items-center gap-2 bg-dg-green/10 border border-dg-cyan/30 px-3 py-1.5 text-xs text-indigo-200">
            {/* A photo shows ITSELF here too — the point of the whole change is that he sees the picture, not a
                line of text describing it. */}
            {attachedFile.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={attachedFile.url}
                alt={attachedFile.name}
                className="w-10 h-10 object-cover flex-shrink-0"
              />
            ) : (
              <span>📎</span>
            )}
            <span className="truncate">{attachedFile.name}</span>
            <span className="text-dg-cyan/70 flex-shrink-0">
              {attachedFile.path
                ? attachedFile.text
                  ? "gelesen"
                  : "ohne Text"
                : `(${Math.round(attachedFile.text.length / 1024)} KB loaded)`}
            </span>
            <button
              onClick={() => setAttachedFile(null)}
              className="ml-auto text-dg-cyan hover:text-white"
              aria-label="Remove file"
            >
              ✕
            </button>
          </div>
        )}
        {fileError && (
          <div className="mb-2 text-xs text-dg-red-hi">{fileError}</div>
        )}

        {/* WHAT IS PARKED, SO IT IS NOT SENT BY SURPRISE (2026-10-26). A queued message is invisible once the
            box clears, so it is listed here with its own ✕ — you can always take one back before it goes. */}
        {queued.length > 0 && (
          <div className="mb-2 space-y-1">
            {queued.map((q, i) => (
              <div
                key={`${i}-${q.slice(0, 16)}`}
                className="flex items-start gap-2 text-xs bg-dg-panel-hi/60 px-2 py-1.5 border-l-2 border-dg-cyan/50"
              >
                <span className="flex-shrink-0 text-dg-cyan">⏳ {i + 1}</span>
                <span className="flex-1 break-words text-gray-300">{q}</span>
                <button
                  onClick={() => setQueued((prev) => prev.filter((_, idx) => idx !== i))}
                  className="flex-shrink-0 text-dg-bevel hover:text-dg-red-hi"
                  aria-label="Remove queued message"
                  title="Do not send this one"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex gap-2 items-end dg-panel px-4 py-3 focus-within:border-dg-cyan transition-colors">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            // Without `accept` a phone shows a generic file browser and no Photos entry at all.
            accept="application/pdf,.docx,.txt,.md,.csv,.json,image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = "";
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            className="hidden"
            accept="image/*"
            // The rear camera, opened directly: a poster on a wall and a receipt on a table are the two cases, and
            // both start with "point the phone at it".
            capture="environment"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => cameraInputRef.current?.click()}
            disabled={loading}
            aria-label="Take a photo"
            title="Photo — poster, receipt, screenshot: she reads it"
            className="flex-shrink-0 w-8 h-8 flex items-center justify-center bg-dg-panel-hi hover:bg-dg-panel-hi disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            aria-label="Attach file"
            title="Attach a file or a picture (txt, pdf, docx, csv, code, photo…)"
            className="flex-shrink-0 w-8 h-8 flex items-center justify-center bg-dg-panel-hi hover:bg-dg-panel-hi disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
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
                : loading
                ? "She is still working — type ahead, Enter queues it"
                : "Message your assistant…"
            }
            rows={1}
            // max-h-40 was a fixed 160px, which is small for something he dictates into. A share of the
            // viewport lets it actually expand on a real screen while the message list keeps a floor.
            className="flex-1 bg-transparent text-sm text-white placeholder-gray-500 resize-none outline-none max-h-[45vh] overflow-y-auto leading-relaxed"
            style={{ height: "auto" }}
            // NO disabled={loading} ANY MORE (2026-10-26): locking the box made the app feel dead for the 30–45
            // seconds a turn takes, and it could not be typed into at all. The height is set by the effect on
            // `input`, so there is no onInput handler here to fall out of step with it.
          />
          <button
            onClick={toggleRecording}
            disabled={loading || (transcribing && !recording)}
            aria-label={recording ? "Stop recording" : "Record voice"}
            className={`flex-shrink-0 w-8 h-8 flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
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
            onClick={send}
            // Sending is no longer blocked by a running turn — that is what the queue is for. Only an empty
            // composer has nothing to send.
            disabled={!input.trim() && !attachedFile}
            className="flex-shrink-0 w-8 h-8 bg-dg-green hover:bg-dg-lime disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
            </svg>
          </button>
        </div>
        <p
          className={`text-xs mt-1.5 text-center ${
            voiceError || fileError ? "text-dg-red-hi" : "text-dg-bevel-dark"
          }`}
        >
          {(voiceError ?? fileError) ??
            (loading && workStatus
              ? workStatus
              : queued.length > 0
                ? `${queued.length} message${queued.length > 1 ? "s" : ""} queued — sent as soon as she is free`
                : waiting
                  ? `${waiting} (${busySeconds}s)`
                  : jobWatch
                    ? `Nova arbeitet im Hintergrund (${busySeconds}s) — die Antwort erscheint hier von selbst, du musst nicht neu laden`
                    : "Enter to send · Shift+Enter for new line · 🎤 to dictate · 📎 to attach a file or an event poster")}
        </p>
      </div>
    </div>
  );
}
