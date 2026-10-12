// AFFIRMATIONS — the block at the top of Today, fed by a note he owns.
//
// THE SPEC IS HIS, and it is short. From memory (2026-10-09 and 2026-10-10), in his words:
//   * "Affirmationen sollen als Block oben im Today-Tab erscheinen, gespeist aus einer Notiz"
//   * "Affirmationen werden ohne Rückfrage passend in die Tagesplanung geschrieben"
//   * and one line he already keeps: "Ich baue Dinge, nicht nur ich verwalte sie."
// The calendar note of 2026-10-10 also points here as related work ("Verwandt: Affirmationen im
// Today-Tab (eigene Notiz)").
//
// TWO DECISIONS WORTH NAMING:
//   1. THE SOURCE IS A NOTE, not a table of its own. He said so, and it is the only form he can edit from
//      his phone in ten seconds — which is what an affirmation needs. A dedicated table would mean a
//      screen, a form and a migration for a handful of sentences.
//   2. NOTHING IS INVENTED. This module reads what is in the note and picks one for the day. If the note
//      is missing or empty, the block renders nothing at all rather than a placeholder sentence that
//      would be mine, not his.

import { logicalDay } from "./dates";
import { createServiceClient } from "./supabase";

/** The note that feeds the block. Matched case-insensitively; a longer title containing the word works too. */
export const AFFIRMATION_NOTE = "Affirmationen";

const COLS = "id,title,content,status,updated_at";

/**
 * One affirmation per line. Bullets, numbering and wrapping quotes are tolerated, because the note is
 * written by hand on a phone — a stray "- " or a quoted sentence must not become part of the sentence.
 * A Markdown heading is a heading, never an affirmation.
 */
export function parseAffirmations(text: string | null | undefined): string[] {
  return String(text ?? "")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .map((line) => line.replace(/^["“„'`]+/, "").replace(/["“”'`]+$/, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

/**
 * The line for a given day: STABLE within the day and rotating across days.
 *
 * Stable matters more than clever: a sentence that changed on every render would be noise, and one that
 * never changed would stop being read. The hash is over the day string, so the same day always gives the
 * same sentence — no clock, no randomness, nothing to store.
 */
export function affirmationForDay(list: string[], day: string): string | null {
  if (list.length === 0) return null;
  let h = 7;
  for (const ch of day) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/** The note's lines, newest matching note first. Empty when there is no note yet. */
export async function getAffirmations(): Promise<string[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("items")
      .select(COLS)
      .eq("type", "note")
      .neq("status", "archived")
      .ilike("title", `%${AFFIRMATION_NOTE}%`)
      .order("updated_at", { ascending: false })
      .limit(5);
    if (error) throw new Error(error.message);

    const notes = (data ?? []) as { title: string; content: string | null }[];
    // An exact title wins; otherwise the newest note that merely mentions it.
    const exact = notes.find((n) => n.title.trim().toLowerCase() === AFFIRMATION_NOTE.toLowerCase());
    const source = exact ?? notes[0];
    return source ? parseAffirmations(source.content) : [];
  } catch {
    return []; // a missing note must never break the Today tab
  }
}

/**
 * Add a line to the note — THE MISSING HALF, and the one he noticed on 2026-10-12.
 *
 * He asked for a new affirmation, she answered *"Steht als Affirmation für heute"*, and the tool log for
 * that turn contains no call that could have stored it: the block is READ-ONLY, so the Today tab kept
 * showing the previous sentence. A feature that can be CLAIMED but not written is worse than no feature —
 * it makes the assistant look like it did something.
 *
 * The line is appended, never replaced: what he already keeps stays. An identical line is a no-op rather
 * than a duplicate, and the write is read back, because a note write nobody verified is a claim.
 */
export async function addAffirmation(text: string): Promise<{ added: string; count: number }> {
  const clean = String(text ?? "")
    .trim()
    .replace(/^["“„'`]+/, "")
    .replace(/["“”'`]+$/, "")
    .trim();
  if (!clean) throw new Error("an affirmation needs words");

  const db = createServiceClient();
  const { data, error } = await db
    .from("items")
    .select("id,title,content")
    .eq("type", "note")
    .neq("status", "archived")
    .ilike("title", `%${AFFIRMATION_NOTE}%`)
    .order("updated_at", { ascending: false })
    .limit(5);
  if (error) throw new Error(error.message);

  const notes = (data ?? []) as { id: string; title: string; content: string | null }[];
  const note =
    notes.find((n) => n.title.trim().toLowerCase() === AFFIRMATION_NOTE.toLowerCase()) ?? notes[0];
  const lines = parseAffirmations(note?.content);

  if (lines.some((l) => l.toLowerCase() === clean.toLowerCase())) {
    return { added: clean, count: lines.length };
  }

  const content = [...lines, clean].join("\n");
  if (note) {
    const { error: upErr } = await db
      .from("items")
      .update({ content, updated_at: new Date().toISOString() })
      .eq("id", note.id);
    if (upErr) throw new Error(upErr.message);
  } else {
    const { createItem } = await import("./db");
    await createItem({ type: "note", title: AFFIRMATION_NOTE, content });
  }

  // Read back: the note has to actually hold it, or this throws and the assistant cannot claim it.
  const after = await getAffirmations();
  if (!after.some((l) => l.toLowerCase() === clean.toLowerCase())) {
    throw new Error("the affirmation note did not keep the line");
  }
  return { added: clean, count: after.length };
}

export interface AffirmationOfDay {
  text: string | null;
  /** How many lines the note holds — so the block can say "1 von 26" without a second query. */
  count: number;
  source: string | null;
  day: string;
}

/** Today's affirmation, ready for the tab and for the assistant's context. */
export async function affirmationOfDay(day = logicalDay()): Promise<AffirmationOfDay> {
  const list = await getAffirmations();
  return {
    text: affirmationForDay(list, day),
    count: list.length,
    source: list.length ? AFFIRMATION_NOTE : null,
    day,
  };
}
