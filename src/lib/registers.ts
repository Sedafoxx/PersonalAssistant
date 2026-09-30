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
// ── the sentence he actually says ────────────────────────────────────────────
//
// WHY THIS IS NOT LEFT TO THE MODEL (2026-09-30, the first live test of the register):
// He wrote "die Linsen sind alle." and the reply was "Linsen (Dose) sind aus dem Vorratsschrank raus."
// — describing a change that had NOT happened. No update_register call, no write: the register still
// held the lentils, and the sentence was phrased so the honesty check did not recognise it as a claim.
// The prompt told her to edit the register in the same turn, and a prompt has no teeth.
//
// So the unambiguous cases are now done in CODE, before the model writes anything: "X ist alle",
// "X sind alle", "ich hab keine X mehr", "X sind aus/leer/weg" remove the item, "ich hab X gekauft"
// adds it. The model no longer gets the chance to claim it instead of doing it — it gets told what
// was already done. Anything a pattern cannot read safely (a whole dictation, mixed lists) still goes
// through update_register, where it describes the change and the code applies it to the value.

/** Item text: letters, digits, spaces and the few marks German food names actually use. */
const ITEM = "[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 \\-'.&]{1,39}";

export interface Statement {
  verb: "out" | "in";
  item: string;
}

function tidyItem(raw: string): string {
  return raw
    .replace(/\b(mehr|leider|jetzt|schon|glaub|glaube|wohl|auch|echt|komplett|damit|dann)\b/gi, " ")
    // A sentence names the item with its article ("die Linsen"); the register stores the thing
    // ("Linsen (Dose)"). Found by running it end to end: "die Linsen sind alle" parsed the item as
    // "die Linsen" and therefore matched nothing — the bug was here, not in the pattern.
    .replace(
      /^\s*(der|die|das|den|dem|des|mein|meine|meinen|meiner|unser|unsere|dein|deine|eure|alle|alles)\s+/i,
      ""
    )
    .replace(/\s{2,}/g, " ")
    .replace(/^[-\s]+|[-\s]+$/g, "")
    // "ich hab keine Kichererbsen mehr." left the sentence's full stop on the item. Found by the test
    // that strips the words around the item: an item with punctuation is an item that never matches.
    .replace(/[.,;:!?]+$/g, "")
    .replace(/\s+$/g, "")
    .trim();
}

/**
 * The pantry statements in one message, read conservatively.
 *
 * Deliberately narrow: only an item followed by an unmistakable "gone" or "bought". A QUESTION must
 * never match ("hab ich noch Linsen?"), or the register would be edited by an answer instead of by him.
 */
export function pantryStatements(text: string): Statement[] {
  const out: Statement[] = [];
  const seen = new Set<string>();
  const add = (verb: "out" | "in", raw: string): void => {
    const clean = tidyItem(raw);
    const key = `${verb}:${normaliseItem(clean)}`;
    if (clean.length < 3 || !/[A-Za-zÀ-ÿ]/.test(clean) || seen.has(key)) return;
    seen.add(key);
    out.push({ verb, item: clean });
  };

  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = raw.trim();
    if (!s || s.endsWith("?")) continue;
    // Gone: "die Linsen sind alle", "Kichererbsen sind aus", "der Tofu ist leer/weg".
    let m = new RegExp(`(${ITEM})\\s+(?:sind|ist|is)\\s+(?:alle|aus|leer|weg|aufgebraucht|fertig)\\b`, "i").exec(s);
    if (m) add("out", m[1]);
    // Gone: "ich hab keine Kichererbsen mehr", "hab keinen Tofu".
    m = new RegExp(`\\bhabe?\\s+kei(?:ne|nen|n)\\s+(${ITEM})`, "i").exec(s);
    if (m) add("out", m[1]);
    // Bought: "ich hab Karotten gekauft", "habe Linsen gekauft".
    m = new RegExp(`\\bhabe?\\s+(${ITEM}?)\\s+gekauft\\b`, "i").exec(s);
    if (m) add("in", m[1]);
  }
  return out;
}

export interface AppliedStatement {
  verb: "out" | "in";
  item: string;
  /** The register it was found in, or null when no register holds it. */
  register: string | null;
  /** True when the stored value really changed. */
  changed: boolean;
}

export interface PantryOutcome {
  applied: AppliedStatement[];
}

/**
 * Apply the unambiguous statements of one message to the registers.
 *
 * A statement matching NOTHING is reported too (`register: null`): "die Kichererbsen sind alle" about
 * something no register has is information the reply should carry, not silence.
 */
export async function applyPantryStatements(text: string): Promise<PantryOutcome> {
  const statements = pantryStatements(text);
  if (!statements.length) return { applied: [] };

  const registers = await getRegisters();
  const applied: AppliedStatement[] = [];

  for (const st of statements) {
    const host = registers.find((r) => r.items.some((i) => itemMatches(i, st.item)));
    if (host) {
      if (st.verb === "out") {
        const result = await updateRegister(host.key, { remove: [st.item] });
        host.items = result.register.items;
        applied.push({ verb: "out", item: st.item, register: host.key, changed: result.edit.changed });
      } else {
        // He bought something he already has — no change, and saying so is the honest answer.
        applied.push({ verb: "in", item: st.item, register: host.key, changed: false });
      }
      continue;
    }
    if (st.verb === "out") {
      applied.push({ verb: "out", item: st.item, register: null, changed: false });
      continue;
    }
    // Bought and nowhere in the registers: the pantry is where bought dry goods live.
    const target = registers.find((r) => r.key === "vorratsschrank") ?? registers[0];
    if (!target) {
      applied.push({ verb: "in", item: st.item, register: null, changed: false });
      continue;
    }
    const result = await updateRegister(target.key, { add: [st.item] });
    target.items = result.register.items;
    applied.push({ verb: "in", item: st.item, register: target.key, changed: result.edit.changed });
  }

  return { applied };
}

/**
 * What the model is told about an edit that already happened. It is INSTRUCTED, not asked: the work
 * is done, and the job left is to say it in one line and stop.
 */
export function pantryInstruction(outcome: PantryOutcome): string {
  const done = outcome.applied.filter((a) => a.changed);
  const known = outcome.applied.filter((a) => a.register && !a.changed);
  const missing = outcome.applied.filter((a) => !a.register);
  if (!done.length && !known.length && !missing.length) return "";
  const lines: string[] = [];
  if (done.length) {
    lines.push(
      `ALREADY DONE FOR YOU, in code, before you answered: ${done
        .map((a) => `${a.verb === "out" ? 'removed' : 'added'} "${a.item}"`)
        .join(", ")}. Say it in one line and do not claim anything else changed.`
    );
  }
  if (known.length) {
    lines.push(
      `Already in the register, so nothing changed: ${known.map((a) => `"${a.item}"`).join(", ")}.`
    );
  }
  if (missing.length) {
    lines.push(
      `He said these changed and NO register holds them: ${missing
        .map((a) => `"${a.item}"`)
        .join(", ")} — say that plainly. Do not report a change that did not happen.`
    );
  }
  return `## A register edit happened this turn\n${lines.join("\n")}`;
}

export async function registersForContext(): Promise<string> {
  try {
    return formatRegisters(await getRegisters());
  } catch {
    return "";
  }
}
