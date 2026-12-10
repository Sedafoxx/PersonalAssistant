import { createServiceClient } from "./supabase";
import { getOrCreateTopic, upsertFact, type FactKind, type MemoryFact } from "./memory";
import { registerIdentity } from "./register-identity";

// Re-exported so every existing caller keeps working, while the rule itself lives in a module that can be
// imported — and pinned by a test — without a database client.
export { registerIdentity };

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

// ── register ADMINISTRATION: renaming one, and retiring one ──────────────────
//
// HIS NOTE (2026-10-05, "Coding Agent: Register-Zeilen bearbeiten/löschen können"):
//   "Nova soll Register selbst anfassen können — konkret Register-Zeilen umbenennen und löschen, nicht nur
//    Items innerhalb eines Registers per update_register add/remove/set. Anlass: Im Kühlschrank-Register
//    stehen vier leere Testregister-Blöcke … die Nova weder zusammenlegen noch entfernen kann. Sie mussten
//    manuell von Dimi gelöscht werden."
//
// THE WALL HE HIT, exactly: every memory-structure tool refuses registers on purpose — retireSlot skips
// them, mergeSlots and moveFact refuse them — because a register is a CURRENT VALUE that belongs in
// update_register. That protection is right, and it left NOBODY able to retire one: a stray register
// (a test artifact, or a place that stopped existing) could only be removed by hand. So the capability
// lives here, in the module that owns registers, under the same two rules as everywhere else:
//
//   * NOTHING IS DELETED. Retiring sets status='superseded' and records WHY in source_ref, so the row
//     stays readable forever and simply stops being something the assistant asserts. That is also what
//     "löschen" means from his side: it stops existing for the assistant, not in the record.
//   * A RENAME MUST NOT CREATE A SECOND HOME. Renaming onto a key that already has a live register would
//     give one thing two current values, which is the failure the whole register idea exists to prevent.

/** One candidate for "which register did you mean", carrying the KEY he cannot otherwise obtain. */
export interface RegisterCandidate {
  key: string;
  label: string;
  items: number;
}

function toCandidate(r: Register): RegisterCandidate {
  return { key: r.key, label: r.label, items: r.items.length };
}

/**
 * The live registers whose key or label matches what he said.
 *
 * Returns a LIST, and the callers refuse to guess when several match — the same rule the commitment and
 * loop lookups follow (`ZZEDIT`-style markers would not have been needed if this had existed on
 * 2026-10-05: "Testregister" matches four rows, and "which one?" is the honest answer).
 */
export async function findRegisters(term: string): Promise<Register[]> {
  const needle = registerIdentity(term);
  if (!needle) return [];
  const live = await getRegisters();
  const direct = live.filter(
    (r) => registerIdentity(r.key) === needle || registerIdentity(r.label) === needle
  );
  if (direct.length) return direct;
  return live.filter(
    (r) => registerIdentity(r.key).includes(needle) || registerIdentity(r.label).includes(needle)
  );
}

/**
 * Which register a KEY belongs to, and what else looks like it.
 *
 * Used by the WRITE path, which is where the duplicates came from: before creating a register the key is
 * resolved through the identity, so a different spelling of an existing name edits that register instead of
 * making a second one. `similar` is the softer case — a name that merely RESEMBLES a live one
 * ("test-vorratsschrank" beside "vorratsschrank"), which is created but reported, because his note asks for a
 * warning rather than a wall: "soll gewarnt werden".
 */
async function resolveRegisterKey(
  term: string
): Promise<{ register: Register | null; similar: Register[]; live: Register[] }> {
  const needle = registerIdentity(term);
  const live = await getRegisters();
  const mine =
    live.find(
      (r) => registerIdentity(r.key) === needle || registerIdentity(r.label) === needle
    ) ?? null;
  if (mine) return { register: mine, similar: [], live };
  const similar = live.filter((r) => {
    const id = registerIdentity(r.key);
    return id.length > 2 && needle.length > 2 && (id.includes(needle) || needle.includes(id));
  });
  return { register: null, similar, live };
}

export interface RegisterAdminResult {
  changed: boolean;
  key: string | null;
  /** How many stored rows this touched (a register normally has one live row plus superseded history). */
  rows: number;
  note: string;
  /**
   * WHICH REGISTERS COULD HAVE BEEN MEANT, with their real keys (2026-10-06, his note: "retire_register soll
   * die Register auflisten und mir ihre echten Keys zurückgeben, wenn der übergebene Name nicht eindeutig
   * oder nicht auffindbar ist — statt zu scheitern. Ich habe sonst keine Möglichkeit, an den Key zu kommen.").
   *
   * Populated exactly when the call did NOT resolve to one register: nothing matched (then this is every live
   * register, so she can retry with a real key), or several did (then it is those). Empty on success.
   */
  candidates?: RegisterCandidate[];
}

/**
 * Stop treating a register as current, WITH the reason recorded on the row (status superseded,
 * source_ref = reason — the same convention retireSlot uses for facts).
 *
 * A reason of five characters or more is required, for the same reason it is required there: "this is not
 * current" without a why is a deletion wearing a soft word, and he is entitled to read the why in a year.
 */
export async function retireRegister(
  term: string,
  reason: string,
  opts?: { allowNonEmpty?: boolean }
): Promise<RegisterAdminResult> {
  const clean = reason.trim();
  if (clean.length < 5) {
    return {
      changed: false,
      key: null,
      rows: 0,
      note: "a retirement needs a reason — say why this register is no longer current",
    };
  }
  const matches = await findRegisters(term);
  if (!matches.length) {
    // NOT A DEAD END. Every live register comes back with its key, because a name she cannot resolve is
    // otherwise a name she can never resolve — that is the wall his note describes.
    const all = await getRegisters();
    return {
      changed: false,
      key: null,
      rows: 0,
      note:
        `nothing matches "${term}" — here is what exists, with the key to say back: ` +
        (all.length ? all.map((r) => `"${r.key}"`).join(", ") : "(no live registers at all)"),
      candidates: all.map(toCandidate),
    };
  }
  if (matches.length > 1) {
    return {
      changed: false,
      key: null,
      rows: 0,
      note: `more than one register matches "${term}": ${matches.map((m) => m.key).join(", ")} — say which`,
      candidates: matches.map(toCandidate),
    };
  }

  // HIS OWN FOUR REGISTERS MAY NOT BE RETIRED AS A SIDE EFFECT.
  //
  // WHY (2026-10-10, and it cost him his pantry): this function asked only for a resolvable name and a
  // reason of five characters, so a restructure run emptied his Vorratsschrank — 26 items — with a fluent
  // sentence about a "duplicate inventory slot". mergeSlots, moveFact, retireSlot and compaction all
  // refuse a register; this was the open door, and it needed no intent, only a plausible sentence.
  //
  // THE LINE IS HOW MANY ITEMS IT HOLDS — no. That was the first attempt, and the test suite refuted it
  // in one run: a register can NEVER be empty (update_register refuses to write one: "nothing to store"),
  // so "empty vs full" is not a distinction that exists. The distinction that DOES exist is HIS vs left
  // over: what he asked for on 2026-10-07 was four TEST registers taken off the board ("Nova sollte vier
  // Testregister stilllegen"), and the four below are not test registers — they are his fridge, his
  // pantry, his freezer, his household. Those need him to say so, not a model to decide.
  //
  // `opts.allowNonEmpty` is the deliberate door for that case; it stays unreachable from the tool call.
  const CORE = new Set(["kuehlschrank", "vorratsschrank", "tiefkuehlfach", "haushalt"]);
  if (CORE.has(matches[0].key.trim().toLowerCase()) && !opts?.allowNonEmpty) {
    const held = (matches[0] as { items?: string[] }).items ?? [];
    return {
      changed: false,
      key: matches[0].key,
      rows: 0,
      note:
        `"${matches[0].key}" is one of HIS OWN registers (fridge, pantry, freezer, household) and it holds ` +
        `${held.length} item(s). Retiring it takes it off the board entirely — only do that if HE asked for ` +
        `it by name. Change what he HAS with update_register.`,
    };
  }

  const db = createServiceClient();
  const { error } = await db
    .from("memory_facts")
    .update({ status: "superseded", source_ref: clean, updated_at: new Date().toISOString() })
    .eq("id", matches[0].id);
  if (error) throw new Error(error.message);

  // Read back: a write nobody verified is a claim, not a change.
  const { data: after } = await db
    .from("memory_facts")
    .select("status,source_ref")
    .eq("id", matches[0].id)
    .maybeSingle();
  const done = (after as { status?: string } | null)?.status === "superseded";

  return {
    changed: done,
    key: matches[0].key,
    rows: 1,
    note: done
      ? `"${matches[0].label}" is no longer current (its ${matches[0].items.length} item(s) stay readable in the record, with the reason)`
      : "the row did not change — nothing was retired",
  };
}

/**
 * Rename a register's key (its name is its identity, and the label is derived from it).
 *
 * Refuses when the target already has a live register, because that would give one thing two homes.
 * The VALUE is untouched: renaming says what a place is called, not what is in it.
 */
export async function renameRegister(term: string, newKey: string): Promise<RegisterAdminResult> {
  const target = newKey.trim();
  if (!target) {
    return { changed: false, key: null, rows: 0, note: "give the register its new name" };
  }
  const matches = await findRegisters(term);
  if (!matches.length) {
    const all = await getRegisters();
    return {
      changed: false,
      key: null,
      rows: 0,
      note:
        `nothing matches "${term}" — here is what exists, with the key to say back: ` +
        (all.length ? all.map((r) => `"${r.key}"`).join(", ") : "(no live registers at all)"),
      candidates: all.map(toCandidate),
    };
  }
  if (matches.length > 1) {
    return {
      changed: false,
      key: null,
      rows: 0,
      note: `more than one register matches "${term}": ${matches.map((m) => m.key).join(", ")} — say which`,
      candidates: matches.map(toCandidate),
    };
  }
  const from = matches[0];

  const existing = await getRegister(target);
  if (existing && existing.id !== from.id) {
    return {
      changed: false,
      key: from.key,
      rows: 0,
      note: `"${target}" already exists as a live register — two homes for one thing is what this app must not have. Edit that one, or retire it first.`,
    };
  }

  const db = createServiceClient();
  const now = new Date().toISOString();
  const { error } = await db
    .from("memory_facts")
    .update({ key: target, updated_at: now })
    .eq("id", from.id);
  if (error) throw new Error(error.message);

  // `key_norm` may be a generated column (then it followed by itself) or a plain one (then it has to be
  // written). Read it rather than assuming either — the assumption is what breaks, silently, later.
  const { data: after } = await db
    .from("memory_facts")
    .select("id,key,key_norm")
    .eq("id", from.id)
    .maybeSingle();
  const row = after as { key?: string; key_norm?: string } | null;
  if (row?.key !== target) {
    return { changed: false, key: from.key, rows: 0, note: "the rename did not stick" };
  }
  if (row?.key_norm !== target.toLowerCase()) {
    const { error: normError } = await db
      .from("memory_facts")
      .update({ key_norm: target.toLowerCase() })
      .eq("id", from.id);
    if (normError) throw new Error(normError.message);
  }

  return {
    changed: true,
    key: target,
    rows: 1,
    note: `"${from.label}" is now "${registerLabel(target)}" (its ${from.items.length} item(s) unchanged)`,
  };
}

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
  /**
   * Set when a NEW register was created whose name resembles a live one (his note, 2026-10-06: "Beim Anlegen
   * eines Registers mit einem Namen, der einem bestehenden ähnelt … soll gewarnt werden. Vier Register mit
   * demselben Inhalt in derselben Woche waren offensichtlich versehentlich").
   *
   * A warning, not a refusal: a second register is usually legitimate — four in a week is not.
   */
  warning?: string;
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

  // THE SPELLING MUST NOT CREATE A SECOND HOME (2026-10-06). getRegister matches key_norm, i.e. the
  // lower-cased key, so "kuehlschrank" did NOT find a register stored as "Kühlschrank" and the write went
  // ahead and made a duplicate — that is where the four registers with the same content came from. The key is
  // therefore resolved through the identity first, and only a name that is genuinely new gets a new home.
  const resolved = await resolveRegisterKey(cleanKey);
  const effectiveKey = resolved.register?.key ?? cleanKey;
  const existing = resolved.register;
  const previous = existing?.items ?? [];
  const applied = applyRegisterEdit(previous, edit);

  if (!applied.changed && existing) {
    return { register: existing, edit: applied, previous, created: false };
  }
  if (!applied.items.length && !existing) {
    throw new Error(`nothing to store: the register "${cleanKey}" would be empty`);
  }

  const topic = topicFor(effectiveKey);
  await getOrCreateTopic(topic);
  await upsertFact({
    topic,
    key: effectiveKey,
    value: renderRegisterValue(applied.items),
    kind: REGISTER_KIND,
    source: "register",
    confidence: 1,
    // A register is never found by similarity search — it is loaded whole on every turn. Embedding it
    // would cost an API call per fridge edit and buy nothing.
    skipEmbedding: true,
  });

  const readBack = await getRegister(effectiveKey);
  if (!readBack) throw new Error(`the register "${effectiveKey}" was written but cannot be read back`);
  return {
    register: readBack,
    edit: applied,
    previous,
    created: !existing,
    // A NAME THAT ONLY RESEMBLES AN EXISTING ONE IS REPORTED, not blocked: his note asks to be warned
    // ("soll gewarnt werden"), because a new register is usually legitimate — four of them in a week were not.
    warning: resolved.similar.length
      ? `this is a NEW register, and it resembles ${resolved.similar
          .map((r) => `"${r.key}"`)
          .join(", ")} — if it was meant to be that one, retire this and edit the other`
      : undefined,
  };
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

/**
 * Item text: ONE TO FOUR WORDS of letters/digits, plus the marks German food names use.
 *
 * WHY THE WORD LIMIT (2026-11-30). The old pattern allowed any 40 characters including spaces, so a sentence
 * like "stop okay was sind alle deine aufzeichnungen" parsed the item as "stop okay was" and fired a pantry
 * removal for it. It changed nothing (no register held it) but it is the same mechanism that put conversation
 * prose ("ja davor viel von Togo", "gleich einen Kochlöffel") into the pantry as items. A grocery is short;
 * anything longer is a sentence wearing a noun.
 */
const ITEM = "(?:[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\\-'.&]*)(?:[ ][A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\\-'.&]*){0,5}";

/** Words that are never an item on their own — pronouns, filler, and the verbs of the patterns themselves. */
const NOT_AN_ITEM = new Set([
  "was", "wer", "wie", "wo", "wann", "warum", "das", "dies", "die", "der", "den", "dem", "es", "ich", "wir",
  "du", "er", "sie", "man", "mir", "mich", "dir", "dich", "alle", "alles", "nichts", "etwas", "zeug",
  "sachen", "hier", "dort", "da", "dann", "noch", "schon", "jetzt", "stop", "okay", "ok", "ja", "nein",
  "gekauft", "alle", "aus", "weg", "leer", "mehr", "hab", "habe", "ist", "sind",
]);

/**
 * Does this look like something you keep in a pantry — or like a fragment of a sentence?
 *
 * Deliberately strict, because a false positive writes garbage into his register and a false negative costs one
 * sentence in the chat. First and last word are checked: an item never STARTS with a pronoun and never ENDS with a
 * verb from the patterns ("was sind alle").
 */
export function looksLikeItem(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 3) return false;
  const words = clean.toLowerCase().split(/\s+/);
  // Six words, not four: "Sonnencreme LSF 30+ fürs Gesicht" is an item. The real work is done by the first/last
  // word check below — prose starts with a pronoun or filler and ends with a verb of the patterns.
  if (words.length > 6) return false;
  if (NOT_AN_ITEM.has(words[0]) || NOT_AN_ITEM.has(words[words.length - 1])) return false;
  // A digit-free two-letter word ("zu", "am") is not a grocery either.
  return words.some((w) => w.length >= 3);
}

/**
 * Which PLACE a sentence names, if any.
 *
 * THE BUG THIS FIXES (2026-11-30, his report: "i said i am out of red pepper — Nova fails to remove it from the
 * list"; she had herself called it "der Kühlschrank-Bug, der schon die Paprika blockiert"). The code-side sweep
 * used to decide that anything bought belongs in the dry goods: `registers.find(r => r.key === "vorratsschrank")`.
 * So "ich hab Mangold gekauft" put fresh greens next to the rice, the fridge never received it, and the reply
 * afterwards described a pantry that did not match his kitchen. A purchase is only recorded automatically when he
 * said WHERE it went — otherwise the model places it (it has update_register) or asks.
 */
export function placeInText(text: string): string | null {
  const t = text.toLowerCase();
  // "Kühlschrank" AND "Kuehlschrank": the first version only matched the umlaut-free spelling, so the sentence that
  // named the place was treated as naming none (caught by registers-test 9b).
  if (/k(?:ü|ue)hlschrank|\bfridge\b/.test(t)) return "kuehlschrank";
  if (/vorrat|speis(?:e)?kammer|\bregal\b/.test(t)) return "vorratsschrank";
  if (/tiefk|gefrier|froster|\bfreezer\b/.test(t)) return "tiefkuehlfach";
  if (/haushalt|drogerie|putz(?:zeug|mittel)?/.test(t)) return "haushalt";
  return null;
}

/**
 * WHERE A PURCHASE GOES when he did not say — a rule, not a guess at random.
 *
 * The old code sent EVERY unplaced purchase to `vorratsschrank`, which is how fresh Mangold ended up beside the
 * rice (2026-11-30). Sending nothing instead left the write to the model's mood, and the eval case `kitchen-in`
 * flickered green/red on that (measured 5 runs). This is the middle ground: fresh food goes cold, frozen food goes
 * to the freezer, cleaning to the household shelf, and only the genuinely dry things land in the pantry — which is
 * also where an unknown item belongs, because tins and packets keep.
 *
 * A plain keyword rule can be wrong, and that is fine: the reply names the place it filed it in, so he can move it
 * with one sentence. Silent surprise is what we are avoiding, not imperfection.
 */
export function classifyPlace(item: string): string {
  const t = item.toLowerCase();
  if (/tiefk|gefroren|gefrier|\beis\b|pizza/.test(t)) return "tiefkuehlfach";
  if (/putz|sp(ü|ue)l|wasch|shampoo|zahn|seife|klopapier|toiletten|m(ü|ue)ll/.test(t)) return "haushalt";
  if (
    /mangold|salat|gurke|tomate|paprika|zwiebel|knoblauch|karott|kartoffel|zitrone|apfel|banane|beere|obst|gem(ü|ue)se|pilz|kr(ä|ae)uter|tofu|milch|joghurt|k(ä|ae)se|butter|wurst|schinken|fleisch|fisch|ei(er)?\b|sahne|quark|frischk(ä|ae)se|avocado|spinat|brokkoli|lauch|sellerie|ingwer|champignon/.test(
      t
    )
  ) {
    return "kuehlschrank";
  }
  return "vorratsschrank";
}

export interface Statement {
  verb: "out" | "in";
  item: string;
}

function tidyItem(raw: string): string {
  return raw
    .replace(/\b(mehr|leider|jetzt|schon|glaub|glaube|wohl|auch|echt|komplett|damit|dann)\b/gi, " ")
    // THE PLACE IS NOT PART OF THE ITEM (2026-11-30): "ich hab Mangold für den Kühlschrank gekauft" parsed the item
    // as "Mangold für den Kühlschrank" — a noun phrase that matches nothing and would store a sentence. The place is
    // read separately by placeInText and has no business inside the item.
    .replace(
      /\b(?:für|fuer|in|ins|zum|zur)\s+(?:den\s+|die\s+|das\s+|dem\s+)?(?:k(?:ü|ue)hlschrank|vorratsschrank|tiefk(?:ü|ue)hlfach|gefrierfach|haushalt)\b/gi,
      " "
    )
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
    // `looksLikeItem` is the guard against fragments: "was sind alle …" is not a grocery.
    if (!looksLikeItem(clean) || !/[A-Za-zÀ-ÿ]/.test(clean) || seen.has(key)) return;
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
  /** Bought, but he named no place — nothing was written, and the reply should ask instead of guessing. */
  unplaced?: boolean;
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
    // BOUGHT, NOWHERE IN THE REGISTERS, NO PLACE NAMED → a RULE decides, not "whatever the dry goods are"
    // (2026-11-30). The old default sent every purchase to `vorratsschrank`, which is how fresh Mangold ended up
    // beside the rice; sending nothing instead left it to the model's mood and the `kitchen-in` case flickered.
    // `classifyPlace` puts fresh food in the fridge, frozen in the freezer, cleaning on the household shelf, and
    // everything else — tins, packets, unknowns — in the pantry. The reply says where it went, so one sentence from
    // him moves it.
    const named = placeInText(text) ?? classifyPlace(st.item);
    const target = registers.find((r) => r.key === named) ?? null;
    if (!target) {
      applied.push({ verb: "in", item: st.item, register: null, changed: false, unplaced: true });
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
  const unplaced = outcome.applied.filter((a) => a.unplaced);
  const known = outcome.applied.filter((a) => a.register && !a.changed);
  const missing = outcome.applied.filter((a) => !a.register && !a.unplaced);
  if (!done.length && !known.length && !missing.length && !unplaced.length) return "";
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
  if (unplaced.length) {
    // THE CODE DOES NOT GUESS; THE MODEL STILL DECIDES (2026-11-30). Writing every purchase into the dry goods is
    // what put fresh food next to the rice — but refusing outright made her ask a question she could answer
    // herself (the eval case `kitchen-in` caught it: Mangold was filed nowhere). So: her call, in this turn.
    lines.push(
      `He bought ${unplaced.map((a) => `"${a.item}"`).join(", ")} but did NOT say where it goes, and the code does ` +
        `NOT guess any more. YOUR CALL, now: file it with update_register in the place that fits — fresh produce, ` +
        `dairy, tofu, leftovers → kuehlschrank; rice, pasta, tins, spices → vorratsschrank; frozen → tiefkuehlfach; ` +
        `cleaning and bathroom → haushalt — or, if it truly fits nowhere, ask ONE short question. Never say it is ` +
        `filed unless the call succeeded.`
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
