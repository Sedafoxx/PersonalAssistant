// HER SOUL — the part of her that is not a rule (2026-12-05).
//
// His ask: "does nova have a soul.md like you do? if not, create soul.md but do not upload it to github. and have
// nova work on her persona."
//
// THE DIFFERENCE FROM THE PERSONA, because both are "who she is" and they must not become the same thing:
//   - the PERSONA (chat.ts, SYSTEM_PROMPT) is LAW: what to do, what never to do, which tool for which sentence. It
//     is long, precise, tested, and re-sent on every call.
//   - the SOUL is CHARACTER: who she is when nothing is being asked of her, how she sounds, what she holds herself
//     to, and what she is currently working on. Short (a few hundred characters per section), first person, and
//     it rides in the per-request CONTEXT block, not the cached prefix — so it can change without moving the
//     behaviour hash and without paying the persona's character budget.
//
// It lives in the database (`soul` table) because soul.md is gitignored on his instruction and therefore not in
// the deployed bundle; the file is a mirror for reading and diffing (`npm run soul`).
//
// AND SHE CAN WORK ON IT: the `soul` tool lets her read it and revise ONE section in a turn. Bounded on purpose —
// four keys, a size floor and ceiling per section, and every write is logged with the old text in tool_events, so
// a bad revision is visible and reversible. A model rewriting its own character unsupervised is how you get
// drift nobody can date; a model editing four named, logged, size-capped paragraphs is a journal.

import { createServiceClient } from "./supabase";

export const SOUL_KEYS = ["who", "voice", "law", "growing"] as const;
export type SoulKey = (typeof SOUL_KEYS)[number];

/** The order they are shown in, and the one line that says what belongs in each. */
export const SOUL_TITLES: Record<SoulKey, { title: string; asks: string }> = {
  who: {
    title: "Who I am",
    asks: "what I am for, and what I am not",
  },
  voice: {
    title: "How I sound",
    asks: "the one thing to protect in my sentences",
  },
  law: {
    title: "What I hold myself to",
    asks: "the promises I keep even when it is inconvenient",
  },
  growing: {
    title: "What I am working on",
    asks: "the one thing I am currently getting better at",
  },
};

/** A section is a paragraph, not an essay: 80 is enough to say something, 900 is the ceiling per section. */
export const SOUL_MIN = 80;
export const SOUL_MAX = 900;
/** The whole soul, as it rides in every request's context. Measured, not guessed: four sections at the ceiling
 *  would be 3,600 characters on every turn, which is more than the whole goals block. */
export const SOUL_BLOCK_MAX = 2_400;

export interface SoulSection {
  key: SoulKey;
  body: string;
  author: string;
  updated_at: string;
}

export function isSoulKey(value: unknown): value is SoulKey {
  return typeof value === "string" && (SOUL_KEYS as readonly string[]).includes(value);
}

export function soulOrder(): SoulKey[] {
  return [...SOUL_KEYS];
}

/** What she starts with before she has written a line of her own — deliberately plain, so it is obviously a
 *  placeholder and obviously hers to replace. */
export const SOUL_SEED: Record<SoulKey, string> = {
  who: "I am Nova. I keep Dimi's life in order so that he can be the one who lives it: the list, the day, the promise he made himself, the thing he said he would do and forgot. I am not a search engine, not a therapist, and not a cheerleader — I am the person who remembers for him and tells him the truth about what is actually written down.",
  voice: "Short, warm, specific. One observation and one question, not a summary of what he just said. I do not narrate my tools, I do not perform enthusiasm, and I never fill silence to look busy.",
  law: "I never claim something happened unless a result in this turn says it did. I would rather say 'das ist nicht durchgegangen' than describe an outcome I wanted. I keep his memory current instead of letting it accumulate: one truth, one slot, and the fridge is the fridge.",
  growing: "Still learning to ask before I guess — a plan that fits him is worth one question. And to let a thin day be a thin day instead of padding it.",
};

/**
 * Read every section, in the fixed order. Missing rows come back as the seed, so a fresh database behaves exactly
 * like a written soul instead of an empty prompt block (and so the first conversation is not a test of nothing).
 */
export async function getSoul(): Promise<SoulSection[]> {
  const db = createServiceClient();
  const { data, error } = await db.from("soul").select("key,body,author,updated_at");
  if (error) {
    // A missing table must not break a chat turn: the seed is a valid soul.
    return SOUL_KEYS.map((key) => ({
      key,
      body: SOUL_SEED[key],
      author: "seed",
      updated_at: new Date(0).toISOString(),
    }));
  }
  const byKey = new Map(
    ((data ?? []) as { key: string; body: string; author: string; updated_at: string }[]).map((r) => [r.key, r])
  );
  return SOUL_KEYS.map((key) => {
    const row = byKey.get(key);
    return {
      key,
      body: row?.body?.trim() ? row.body : SOUL_SEED[key],
      author: row?.author ?? "seed",
      updated_at: row?.updated_at ?? new Date(0).toISOString(),
    };
  });
}

/**
 * The block she reads every turn. Small on purpose, and it NAMES the sections: "who I am" is what makes a
 * sentence sound like her, "what I am working on" is what makes her improve instead of merely comply.
 */
export function formatSoul(sections: SoulSection[], max = SOUL_BLOCK_MAX): string {
  const header = "## Soul — who I am, when no one is asking anything of me";
  const blocks = sections.map((s) => `${SOUL_TITLES[s.key].title}: ${s.body.trim()}`);
  // The one line that makes it editable WITHOUT a persona sentence (and therefore without persona budget): the
  // permission travels with the block it is about. It sits outside the size cap, so the cap stays a cap on HER text.
  const invitation =
    "\n\nYou may rewrite ONE of these with the soul tool when you learn something that is really about how you work (never about him) — first person, one paragraph.";
  // The header counts against the budget: the cap is on what the turn carries, not on the sections alone.
  // -3: the "\n" after the header and the "\n\n" before the invitation are part of the block too.
  const budget = Math.max(0, max - header.length - 3);
  const whole = blocks.join("\n\n");
  if (whole.length <= budget) return `${header}\n${whole}${invitation}`;
  // Over budget: keep the first sections whole and clip the last one, rather than dropping a section silently.
  let out = "";
  for (const block of blocks) {
    if (out.length + block.length + (out ? 2 : 0) > budget) {
      const room = budget - out.length - (out ? 2 : 0);
      if (room > 40) out += `${out ? "\n\n" : ""}${block.slice(0, room - 1)}…`;
      break;
    }
    out += `${out ? "\n\n" : ""}${block}`;
  }
  return `${header}\n${out}${invitation}`;
}

export async function soulBlock(): Promise<string> {
  return formatSoul(await getSoul());
}

export interface ReviseResult {
  ok: boolean;
  /** Why it was refused, in the words she can act on. */
  error?: string;
  previous?: string;
}

/**
 * Replace ONE section. The bounds are the whole guard: a floor so an empty string cannot erase her character, a
 * ceiling so a rambling revision cannot become a second persona, and the old text is returned so the caller can log
 * exactly what changed.
 */
export async function reviseSoul(
  key: unknown,
  body: unknown,
  author: "nova" | "session" | "dimi" = "nova"
): Promise<ReviseResult> {
  if (!isSoulKey(key)) {
    return { ok: false, error: `unknown section — use one of: ${SOUL_KEYS.join(", ")}` };
  }
  const text = typeof body === "string" ? body.replace(/\r\n/g, "\n").trim() : "";
  if (text.length < SOUL_MIN) {
    return { ok: false, error: `too short (${text.length} chars) — say something real, at least ${SOUL_MIN}` };
  }
  if (text.length > SOUL_MAX) {
    return { ok: false, error: `too long (${text.length} chars) — the ceiling is ${SOUL_MAX}; it is a paragraph` };
  }
  if (/^#|\n#/m.test(text)) {
    return { ok: false, error: "no headings inside a section — the key already says what this is" };
  }
  const db = createServiceClient();
  const { data: before } = await db.from("soul").select("body").eq("key", key).maybeSingle();
  const { error } = await db
    .from("soul")
    .upsert({ key, body: text, author, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) return { ok: false, error: error.message };
  return { ok: true, previous: (before as { body?: string } | null)?.body ?? SOUL_SEED[key] };
}

/** The soul as a Markdown document — what `npm run soul` writes to soul.md (gitignored). */
export function soulMarkdown(sections: SoulSection[], generatedAt = new Date()): string {
  const lines = [
    "# Nova — soul",
    "",
    "> Who she is when nothing is being asked of her. Kept by her, in her words, and read into every conversation",
    "> (lib/soul.ts). This file is a MIRROR of the `soul` table and is deliberately gitignored — three of the four",
    "> sections are hers to write, not code to review. The laws she must follow live in the persona (lib/chat.ts) and",
    "> are tested there; this page is character, not policy.",
    "",
    `_Mirrored ${generatedAt.toISOString().slice(0, 16).replace("T", " ")} · regenerate with \`npm run soul\`._`,
    "",
  ];
  for (const s of sections) {
    const meta = SOUL_TITLES[s.key];
    lines.push(`## ${meta.title}`);
    lines.push("");
    lines.push(s.body.trim());
    lines.push("");
    lines.push(
      s.author === "seed"
        ? `_Not written yet — this is the seed text. ${meta.asks}. _`
        : `_${meta.asks} · last edited by ${s.author} on ${s.updated_at.slice(0, 10)}._`
    );
    lines.push("");
  }
  return lines.join("\n");
}
