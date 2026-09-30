import { createServiceClient } from "./supabase";
import { getOrCreateTopic, upsertFact, type FactKind, type MemoryFact } from "./memory";

// ── REGISTERS ────────────────────────────────────────────────────────────────
//
// A register is a memory slot that is kept CURRENT instead of accumulated: "Kühlschrank", holding
// what is in the fridge right now.
//
// HIS WORDS (2026-09-30), after the same conversation four times in one week:
//   "ich dachte halt an so einen Eintrag namens Kühlschrank und wenn dann halt Kichererbsen alle
//    sind, dann entfernst du Kichererbsen von dort ... dann musst du nicht immer die ganze Historie
//    checken."
// And the rule he gave on 2026-09-24, which this file exists to obey:
//   "wenn ich dann sag, linsen sind alle, dann sind sie halt alle. bis dahin stehts im register."
//
// Three properties, and all three are needed:
//
//   1. ONE live slot. An edit REPLACES the value. The previous value is superseded — kept, never
//      read again (nothing is deleted anywhere in this app). The current truth has exactly one home.
//   2. ALWAYS in the context, never retrieved. A register that has to be found by a similarity search
//      is a register that gets missed, and a missed fridge is what produced an offer of chickpeas five
//      days after he said there were none. Registers are cheap (a few hundred characters) and they are
//      the difference between a conversation and a quiz.
//   3. EDITABLE ITEM BY ITEM, in code. "Linsen sind alle" removes a LINE. The model does not rewrite
//      the whole list from memory, because one bad rewrite silently loses his pantry — it says what
//      changed and the code applies it to the value that is actually stored.
//
// The value is one item per line: readable in the memory panel, diffable in the log, and an edit is a
// line operation rather than a parsing problem.

export const REGISTER_KIND: FactKind = "register";

/** The registers that exist by name, with the topic they live under. Any key can become one. */
export const REGISTERS: Record<string, { label: string; topic: string }> = {
  kuehlschrank: { label: "Kühlschrank", topic: "Küche & Vorräte" },
  vorratsschrank: { label: "Vorratsschrank", topic: "Küche & Vorräte" },
  tiefkuehlfach: { label: "Tiefkühlfach", topic: "Küche & Vorräte" },
  haushalt: { label: "Haushalt & Drogerie", topic: "Küche & Vorräte" },
};

export interface Register {
  key: string;
  label: string;
  topic: string;
  items: string[];
  updatedAt: string;
  id: string;
}

// ── pure helpers (no database, so the rules can be tested directly) ──────────

/** One item per line; blank lines and list markers are not items. */
export function parseRegisterItems(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.replace(/^\s*[-*·]\s*/, "").trim())
    .filter((line) => line.length > 0);
}

export function renderRegisterValue(items: string[]): string {
  return items.map((i) => `- ${i}`).join("\n");
}

/**
 * Compare items the way a person does: case, spacing and umlauts must not matter, because "Zwiebeln"
 * and "zwiebel" are the same onion and a register that keeps both is a register that lies.
 */
export function normaliseItem(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Does an item in the register mean this term? A removal may be broader ("Linsen" for "Linsen (Dose)")
 * or narrower ("Kichererbsen Dose" for "Kichererbsen").
 */
/** The item without its qualifier: "Kichererbsen (Dose)" -> "kichererbsen". */
function headOf(text: string): string {
  return normaliseItem(text.replace(/\(.*?\)/g, " "));
}

export function itemMatches(item: string, term: string): boolean {
  // Compared twice: once as written, once without qualifiers — because "Kichererbse" has to reach an
  // item stored as "Kichererbsen (Dose)", and neither the qualifier nor the plural is part of the
  // thing being talked about.
  for (const [a, b] of [
    [normaliseItem(item), normaliseItem(term)],
    [headOf(item), headOf(term)],
  ] as const) {
    if (!a || !b) continue;
    if (a === b) return true;
    // A qualifier after the term is the same thing: "Linsen" is in "Linsen (Dose)".
    if (a.startsWith(`${b} `) || b.startsWith(`${a} `)) return true;
    // A German plural is the same thing: "Zwiebel" and "Zwiebeln" are one onion, not two vegetables.
    // A prefix counts only when both sides are long enough to mean something and the difference is at
    // most three characters — which keeps "Salz" out of "Salzstangerl" and "Mais" out of "Maiskolben"
    // while keeping "zwiebel"/"zwiebeln", "linse"/"linsen" and "kichererbse"/"kichererbsen" together.
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    if (short.length >= 4 && long.length - short.length <= 3 && long.startsWith(short)) return true;
  }
  return false;
}

export interface RegisterEdit {
  /** Whole new contents — a fresh dictation. Replaces everything. */
  set?: string[];
  add?: string[];
  remove?: string[];
}

export interface RegisterEditResult {
  items: string[];
  added: string[];
  removed: string[];
  /** Terms asked to be removed that were not in the register (so nothing was touched). */
  notFound: string[];
  /** Terms asked to be added that were already there. */
  already: string[];
  changed: boolean;
}

/**
 * Apply an edit to the current items and say exactly what it did.
 *
 * A removal is reported even when it matches nothing: "Kichererbsen sind alle" when the register never
 * had them is information, not a no-op — it means the register was already right or was never filled,
 * and the assistant must not claim it removed something it never found.
 */
export function applyRegisterEdit(current: string[], edit: RegisterEdit): RegisterEditResult {
  const added: string[] = [];
  const removed: string[] = [];
  const notFound: string[] = [];
  const already: string[] = [];

  if (edit.set) {
    const next: string[] = [];
    for (const raw of edit.set) {
      const item = raw.trim();
      if (!item) continue;
      if (next.some((n) => itemMatches(n, item))) {
        already.push(item);
        continue;
      }
      next.push(item);
    }
    const before = renderRegisterValue(current);
    const after = renderRegisterValue(next);
    return {
      items: next,
      added: next.filter((n) => !current.some((c) => itemMatches(c, n))),
      removed: current.filter((c) => !next.some((n) => itemMatches(n, c))),
      notFound: [],
      already,
      changed: before !== after,
    };
  }

  let items = [...current];

  for (const raw of edit.remove ?? []) {
    const term = raw.trim();
    if (!term) continue;
    const hits = items.filter((i) => itemMatches(i, term));
    if (!hits.length) {
      notFound.push(term);
      continue;
    }
    items = items.filter((i) => !itemMatches(i, term));
    removed.push(...hits);
  }

  for (const raw of edit.add ?? []) {
    const item = raw.trim();
    if (!item) continue;
    if (items.some((i) => itemMatches(i, item))) {
      already.push(item);
      continue;
    }
    items.push(item);
    added.push(item);
  }

  return {
    items,
    added,
    removed,
    notFound,
    already,
    changed: added.length > 0 || removed.length > 0,
  };
}

/** "3 hours ago" / "6 days ago" — a register that is a week old is not the same claim as today's. */
export function registerAge(updatedAt: string, now = Date.now()): string {
  const then = Date.parse(updatedAt);
  if (!Number.isFinite(then)) return "at an unknown time";
  const mins = Math.max(0, Math.round((now - then) / 60000));
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function registerLabel(key: string): string {
  const known = REGISTERS[key.toLowerCase()];
  if (known) return known.label;
  return key
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function topicFor(key: string): string {
  return REGISTERS[key.toLowerCase()]?.topic ?? "Küche & Vorräte";
}

function toRegister(row: MemoryFact): Register {
  return {
    key: row.key,
    label: registerLabel(row.key),
    topic: "",
    items: parseRegisterItems(row.value),
    updatedAt: row.updated_at,
    id: row.id,
  };
}

// ── the database side ────────────────────────────────────────────────────────

const REGISTER_COLS = "id,key,value,kind,updated_at,status,topic_id";

export async function getRegisters(): Promise<Register[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .select(REGISTER_COLS)
    .eq("kind", REGISTER_KIND)
    .eq("status", "active")
    .order("key", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as MemoryFact[]).map(toRegister);
}

export async function getRegister(key: string): Promise<Register | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .select(REGISTER_COLS)
    .eq("kind", REGISTER_KIND)
    .eq("status", "active")
    .eq("key_norm", key.trim().toLowerCase())
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toRegister(data as unknown as MemoryFact) : null;
}

export interface UpdateRegisterResult {
  register: Register;
  /** What the edit did, from the code that applied it — not from the model's memory of it. */
  edit: RegisterEditResult;
  previous: string[];
  created: boolean;
}

/**
 * Write a register. Reads the current value first, applies the edit to THAT, and reads the result back
 * before returning — so the answer to "is it in the register?" is never a promise.
 */
export async function updateRegister(
  key: string,
  edit: RegisterEdit
): Promise<UpdateRegisterResult> {
  const cleanKey = key.trim().slice(0, 200);
  if (!cleanKey) throw new Error("a register needs a key (e.g. kuehlschrank)");

  const existing = await getRegister(cleanKey);
  const previous = existing?.items ?? [];
  const applied = applyRegisterEdit(previous, edit);

  if (!applied.changed && existing) {
    return { register: existing, edit: applied, previous, created: false };
  }
  if (!applied.items.length && !existing) {
    throw new Error(`nothing to store: the register "${cleanKey}" would be empty`);
  }

  const topic = topicFor(cleanKey);
  await getOrCreateTopic(topic);
  await upsertFact({
    topic,
    key: cleanKey,
    value: renderRegisterValue(applied.items),
    kind: REGISTER_KIND,
    source: "register",
    confidence: 1,
    // A register is never found by similarity search — it is loaded whole on every turn. Embedding it
    // would cost an API call per fridge edit and buy nothing.
    skipEmbedding: true,
  });

  const readBack = await getRegister(cleanKey);
  if (!readBack) throw new Error(`the register "${cleanKey}" was written but cannot be read back`);
  return { register: readBack, edit: applied, previous, created: !existing };
}

// ── what the assistant sees ──────────────────────────────────────────────────

/**
 * The block injected into every turn. Kept small on purpose: the register is the one memory that is
 * ALWAYS paid for, so it has to be worth its characters — the current contents, with their age, and
 * nothing else.
 */
export function formatRegisters(registers: Register[], now = Date.now()): string {
  const shown = registers.filter((r) => r.items.length > 0);
  if (!shown.length) return "";
  const blocks = shown.map((r) => {
    const age = registerAge(r.updatedAt, now);
    return `### ${r.label} (changed ${age})\n${r.items.map((i) => `- ${i}`).join("\n")}`;
  });
  return (
    `## Register — what he HAS right now, not what he likes\n` +
    `These are current facts, kept in one place. Use them instead of asking, and never suggest ` +
    `something that is not in them without saying so. If he says something is out, remove it; if he ` +
    `says he bought something, add it.\n\n${blocks.join("\n\n")}`
  );
}

/** Everything the assistant gets on every turn. */
export async function registersForContext(): Promise<string> {
  try {
    return formatRegisters(await getRegisters());
  } catch {
    return "";
  }
}
