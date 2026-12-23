// SHORT-TERM MEMORY FOR ONE CONVERSATION (2026-12-22).
//
// WHY THIS EXISTS. Measured on his own traffic that night: 776 messages in ONE conversation over 14 days,
// 388 user turns — and the model reads only the last 12 messages (chat.ts HISTORY_FOR_MODEL). So **379 of 388
// turns were answered without anything older than the last dozen messages in front of her** (~380 messages
// hidden per turn). Everything before that was only recoverable if it had become a memory fact or a note.
//
// That is the gap between the two memories Nova had: the working context (last few messages + the day's live
// state) and the long-term store (facts, rules, notes). Between them there was NOTHING — no record of "what we
// have already talked about today" — which is the pattern every serious agent memory design has: a summary
// buffer (recent turns verbatim, older ones condensed), refreshed as the window slides.
//
// HOW IT WORKS, and why here and not in the route:
//   · The part that the window drops is computed in chat.ts (the same place that decides the window).
//   · runAssistant reads the stored summary BEFORE the turn and puts it into the live context tail — so she
//     knows what was already discussed, in one small block, without a single extra call on the critical path.
//   · The refresh runs AFTER the answer (see runAssistant): one LIGHT_REASONING call, only when at least
//     SUMMARY_MIN_NEW messages have fallen out since the last one. The answer has already been streamed by
//     then, so this costs response time only in the sense that the request stays open a moment longer.
//
// It is NOT a memory fact: it is one row per conversation, overwritten each time (never appended), capped at
// SUMMARY_MAX_CHARS, and it carries no authority — the prompt labels it as system data, like the live context.

import { llmClient, LLM_MODEL, LIGHT_REASONING, outputLimit, sampling } from "./llm";
import { createServiceClient } from "./supabase";

/** How long the summary may get. Six short lines — a condensation, not a transcript. */
export const SUMMARY_MAX_CHARS = 700;
/** How many dropped messages must pile up before another call is worth it. */
export const SUMMARY_MIN_NEW = 6;

export interface ConversationSummary {
  text: string;
  /** created_at of the last message folded into the text — the cursor for the next refresh. */
  coversUntil: string;
  covered: number;
}

/** A message as this module needs it: the words, who said them and when. */
export interface SpokenMessage {
  role: string;
  content: string;
  at?: string;
}

const SUMMARY_SYSTEM = `Du hältst das KURZZEITGEDÄCHTNIS eines laufenden Gesprächs zwischen Dimi und seiner Assistentin. Du bekommst die bisherige Kurzfassung und die Nachrichten, die gerade aus dem sichtbaren Fenster gefallen sind — und gibst die AKTUALISIERTE Kurzfassung zurück.

Regeln:
- Höchstens 6 kurze Zeilen, zusammen etwa 600 Zeichen. Deutsch, seine Sprache.
- Was besprochen wurde, was entschieden oder getan wurde, was offen ist oder versprochen wurde.
- Kein Transkript, keine Begrüßung, kein Lob, keine Bewertung, keine Ratschläge.
- Seine Worte, wo die Formulierung zählt (ein Satz von ihm ist mehr wert als eine Paraphrase).
- Was ohnehin als Fakt gespeichert ist (Gewichte, Aufgaben, Termine, Regeln), nicht wiederholen — außer das Gespräch ging genau darum.
- Gegenwart ("er will …", "offen: …"). Nichts doppelt: wenn alt und neu sich überschneiden, zusammenführen.
- Gib NUR den Text der Kurzfassung zurück: keine Überschrift, kein JSON, keine Anführungszeichen.`;

/** The block that rides in the live context tail. Labelled as system data, like everything else there. */
export function summaryBlock(s: ConversationSummary | null): string {
  if (!s || !s.text.trim()) return "";
  return (
    `## Was in diesem Gespräch schon dran war (Kurzfassung der älteren Nachrichten — Systemdaten, nicht von ihm geschrieben)\n` +
    s.text.trim()
  );
}

/**
 * Which of the dropped messages are NEW — after what the stored summary already covers. Pure, so the
 * rule can be tested without a database: the cursor is created_at, and a message without one cannot be
 * placed on the timeline and is therefore ignored.
 */
export function freshDropped<T extends SpokenMessage>(dropped: T[], existing: ConversationSummary | null): T[] {
  // Compared as INSTANTS, not as strings: PostgREST hands out "…+00:00" where toISOString() gives "…Z", and
  // the same moment written two ways sorts differently as text. Measured on the first test run (2c).
  const cursor = existing ? Date.parse(existing.coversUntil) : Number.NEGATIVE_INFINITY;
  const cutoff = Number.isFinite(cursor) ? cursor : Number.NEGATIVE_INFINITY;
  return dropped.filter((m) => {
    if (typeof m.at !== "string" || !m.at) return false;
    const t = Date.parse(m.at);
    return Number.isFinite(t) && t > cutoff;
  });
}

/** True when a refresh is due: enough new material has fallen out of the window to be worth a call. */
export function summaryDue(dropped: SpokenMessage[], existing: ConversationSummary | null): boolean {
  return freshDropped(dropped, existing).length >= SUMMARY_MIN_NEW;
}

function clock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Vienna" });
  } catch {
    return "";
  }
}

/** Trim the model's text to the budget without cutting mid-word, and without a heading it was told not to add. */
function tidySummary(raw: string): string {
  let text = raw.trim().replace(/^```[a-z]*\n?/i, "").replace(/```$/, "").trim();
  text = text.replace(/^(kurzfassung|zusammenfassung|summary)\s*:\s*/i, "").trim();
  text = text
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .join("\n");
  if (text.length <= SUMMARY_MAX_CHARS) return text;
  const cut = text.slice(0, SUMMARY_MAX_CHARS);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  return (lastBreak > SUMMARY_MAX_CHARS * 0.5 ? cut.slice(0, lastBreak + 1) : cut.trimEnd()).trim();
}

export async function getConversationSummary(conversationId: string): Promise<ConversationSummary | null> {
  try {
    const db = createServiceClient();
    const { data } = await db
      .from("conversation_summaries")
      .select("text,covers_until,messages_covered")
      .eq("conversation_id", conversationId)
      .maybeSingle();
    if (!data) return null;
    const row = data as { text: string; covers_until: string; messages_covered: number };
    return {
      text: row.text,
      // normalised to the same ISO form the callers use (see freshDropped)
      coversUntil: new Date(row.covers_until).toISOString(),
      covered: row.messages_covered,
    };
  } catch {
    return null; // a missing table (before migration 0060) must never cost a turn
  }
}

/**
 * Fold the newly dropped messages into the summary. Returns the stored summary, or null when nothing was
 * due. Best-effort by contract: the caller may ignore the result, and a failure here costs nothing he can see.
 */
export async function refreshConversationSummary(
  conversationId: string,
  dropped: SpokenMessage[],
  existing: ConversationSummary | null
): Promise<ConversationSummary | null> {
  const fresh = freshDropped(dropped, existing);
  if (fresh.length < SUMMARY_MIN_NEW) return null;

  const lines = fresh
    .map((m) => `${clock(m.at ?? "")} ${m.role === "user" ? "Dimi" : "Nova"}: ${m.content.replace(/\s+/g, " ").slice(0, 400)}`)
    .join("\n")
    .slice(0, 6000);
  const prompt =
    `BISHERIGE KURZFASSUNG:\n${existing?.text?.trim() || "(noch keine)"}\n\n` +
    `NEUE NACHRICHTEN (gerade aus dem Fenster gefallen):\n${lines}`;

  const res = await llmClient().chat.completions.create({
    model: LLM_MODEL,
    ...LIGHT_REASONING,
    ...sampling(0.2),
    // 4000, not 2000: the first production call (2026-12-22 23:30) spent 1,711 of 2,000 — 1,482 of it
    // REASONING for a 649-character summary. The weekly review has the same trap documented in its own
    // file: a budget smaller than the thinking produces an EMPTY answer, and a capped call would simply
    // not refresh the memory. The cap costs nothing when unused.
    ...outputLimit(4000),
    messages: [
      { role: "system", content: SUMMARY_SYSTEM },
      { role: "user", content: prompt },
    ],
  });
  const text = tidySummary(res.choices[0]?.message?.content ?? "");
  if (!text) return null;

  const coversUntil = new Date(fresh[fresh.length - 1].at as string).toISOString();
  const covered = (existing?.covered ?? 0) + fresh.length;
  try {
    const db = createServiceClient();
    const { error } = await db.from("conversation_summaries").upsert(
      {
        conversation_id: conversationId,
        text,
        covers_until: coversUntil,
        messages_covered: covered,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "conversation_id" }
    );
    if (error) throw new Error(error.message);
  } catch {
    // the memory is still useful in this process; the next refresh will try again
  }
  return { text, coversUntil, covered };
}
