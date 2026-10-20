// AFFIRMATIONS — the block at the top of Today, fed by HIS OWN TABLE.
//
// THE SPEC IS HIS, and it is short. From memory (2026-10-09 and 2026-10-10), in his words:
//   * "Affirmationen sollen als Block oben im Today-Tab erscheinen, gespeist aus einer Notiz"
//   * "Affirmationen werden ohne Rückfrage passend in die Tagesplanung geschrieben"
//   * and one line he already keeps: "Ich baue Dinge, nicht nur ich verwalte sie."
//
// THE SOURCE CHANGED ON 2026-10-20, and his words are the reason. It used to be a note ("Affirmationen"), which
// worked until the note was deleted — and then the block, the widget and the lock screen all went silent, because
// nothing may invent a sentence. His reaction when he understood it: "es soll natürlich im hintergrund passieren.
// als ob ich eine affirmationsnote haben will für etwas was im backend passieren sollte."
//
// So the sentences live in the `affirmations` table (migration 0050): not an item, nothing he can see, and one
// function for every reader — the Today block, the widget and the 08:00 lock-screen notification. `parseAffirmations`
// stays because it is the right way to read a note ONCE, if an old one ever needs importing.
//
// NOTHING IS INVENTED. If the table is empty, every caller renders nothing rather than a placeholder sentence that
// would be mine, not his.

import { logicalDay } from "./dates";
import { createServiceClient } from "./supabase";

/**
 * One sentence per line, tolerated with bullets, numbering and wrapping quotes, because that is how a note written
 * on a phone looks. A Markdown heading is a heading, never a sentence. Only used for importing an old note now.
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
 * Stable matters more than clever: a sentence that changed on every render would be noise, and one that never
 * changed would stop being read. The hash is over the day string, so the same day always gives the same sentence —
 * no clock, no randomness, nothing to store.
 */
export function affirmationForDay(list: string[], day: string): string | null {
  if (list.length === 0) return null;
  let h = 7;
  for (const ch of day) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/** The clean form of a sentence: trimmed, without wrapping quotes. Empty when there is nothing left. */
function clean(text: string): string {
  return String(text ?? "")
    .trim()
    .replace(/^["“„'`]+/, "")
    .replace(/["“”'`]+$/, "")
    .trim();
}

/**
 * His sentences, oldest first. THE ORDER IS THE API: the widget and the lock screen pin a sentence by position
 * (`?line=2`), so the order must be stable — `created_at` ascending is, and new sentences are always appended.
 */
export async function getAffirmations(): Promise<string[]> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("affirmations")
      .select("text")
      .eq("archived", false)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? [])
      .map((r) => String((r as { text: string }).text ?? "").trim())
      .filter((t) => t.length > 0);
  } catch {
    // An unreadable table must never break the Today tab; it renders nothing instead.
    return [];
  }
}

/**
 * Add a sentence — THE MISSING HALF, and the one he noticed on 2026-10-12.
 *
 * He asked for a new affirmation, she answered *"Steht als Affirmation für heute"*, and the tool log for that turn
 * contains no call that could have stored it: the block was READ-ONLY, so the Today tab kept showing the previous
 * sentence. A feature that can be CLAIMED but not written is worse than no feature — it makes the assistant look
 * like it did something.
 *
 * The sentence is APPENDED, never replaced; an identical one is a no-op rather than a duplicate; and the write is
 * READ BACK, because a write nobody verified is a claim.
 */
export async function addAffirmation(text: string): Promise<{ added: string; count: number }> {
  const cleanText = clean(text);
  if (!cleanText) throw new Error("an affirmation needs words");

  const db = createServiceClient();
  const before = await getAffirmations();
  if (before.some((l) => l.toLowerCase() === cleanText.toLowerCase())) {
    return { added: cleanText, count: before.length };
  }

  const { error } = await db.from("affirmations").insert({ text: cleanText });
  if (error) throw new Error(error.message);

  // Read back: the table has to actually hold it, or this throws and the assistant cannot claim it.
  const after = await getAffirmations();
  if (!after.some((l) => l.toLowerCase() === cleanText.toLowerCase())) {
    throw new Error("the affirmations table did not keep the line");
  }
  return { added: cleanText, count: after.length };
}

export interface AffirmationOfDay {
  text: string | null;
  /** How many sentences he keeps — so the block can say "1 von 4" without a second query. */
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
    source: list.length ? "affirmations" : null,
    day,
  };
}
