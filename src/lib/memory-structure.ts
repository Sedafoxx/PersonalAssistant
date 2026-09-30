import { createServiceClient } from "./supabase";
import { getActiveFacts, getOrCreateTopic, getTopics, isStandingInstruction, upsertFact, type FactKind, type MemoryFact } from "./memory";

// ── NOVA RESTRUCTURING HER OWN MEMORY ────────────────────────────────────────
//
// HIS WORDS (2026-09-30), which are the requirement:
//   "Das heißt, du kannst deine Erinnerungen nicht löschen oder neu umstrukturieren und so?"
//   "so ein 'Agentic Memory System' muss sich dynamisch anpassen. Weil ja, so was wie Kühlschrank ist
//    einfach ein dynamischer Eintrag, der überschrieben werden muss. Und auch quasi meine Hobbys oder
//    meine Beziehung oder so, das kann ja nicht laufend wachsen. Das wird ja irgendwann mal auch vom
//    Kontext viel zu viel. Das heißt, wir müssen hin und wieder mal den Kontext compacten. Wir müssen
//    hin und wieder mal alles neu umstrukturieren. Und das muss sein."
// And HER answer in that same conversation — the gap, stated plainly:
//   "Die Fähigkeit, Fakten zu ersetzen statt zu stapeln, und Themen umzuschneiden — beides habe ich
//    nicht. Ich kann's nicht selbst bauen; ich kann es nur als Idee festhalten."
//
// memory-compact.ts is those rules on a schedule, run by a cron and by me. THIS file is the same
// capability IN HER HANDS, because "restructure your memory" has to be something she can do when he
// says it — otherwise she can only promise it, and a promise is what produced today's failures.
//
// The rules do not change because a model is holding the tool:
//   * NOTHING IS DELETED. Retiring means status=superseded, and the reason is stored on the row.
//   * A REGISTER IS NOT A FACT. It is the current value of the fridge (registers.ts) — restructuring
//     refuses it and points at update_register, which is the tool that edits it.
//   * A RULE STAYS A RULE. A standing instruction may be reworded by him, never merged away by her.
//   * NO INVENTING. A merge keeps the NEWER of the values given to it; nothing is composed.

export interface Slot {
  id: string;
  topic: string;
  key: string;
  value: string;
  kind: FactKind;
  pinned: boolean;
  updatedAt: string;
}

export interface SlotOverview {
  total: number;
  topics: { title: string; slots: Slot[] }[];
  /** True when a topic was cut off, so the reader knows the view is partial. */
  truncated: boolean;
}

/**
 * What her memory actually looks like, slot by slot — the view she needs BEFORE restructuring
 * anything. Without it, "reorganise your memory" would be a request to work blind.
 */
export async function memoryOverview(
  opts: { topic?: string; limitPerTopic?: number; maxTopics?: number } = {}
): Promise<SlotOverview> {
  const perTopic = Math.max(1, opts.limitPerTopic ?? 40);
  const maxTopics = Math.max(1, opts.maxTopics ?? 12);
  const [topics, facts] = await Promise.all([getTopics(), getActiveFacts()]);
  const titleOf = new Map(topics.map((t) => [t.id, t.title]));

  const wanted = opts.topic?.trim().toLowerCase();
  const keep = facts.filter((f) => {
    if (!wanted) return true;
    const title = (titleOf.get(f.topic_id) ?? "").toLowerCase();
    return title.includes(wanted) || f.key.toLowerCase().includes(wanted);
  });

  const byTopic = new Map<string, Slot[]>();
  for (const f of keep) {
    const title = titleOf.get(f.topic_id) ?? "Other";
    const list = byTopic.get(title) ?? [];
    list.push({
      id: f.id,
      topic: title,
      key: f.key,
      value: f.value,
      kind: f.kind,
      pinned: f.pinned,
      updatedAt: f.updated_at,
    });
    byTopic.set(title, list);
  }

  const ordered = [...byTopic.entries()].sort((a, b) => b[1].length - a[1].length);
  return {
    total: keep.length,
    truncated: ordered.length > maxTopics || ordered.some(([, l]) => l.length > perTopic),
    topics: ordered.slice(0, maxTopics).map(([title, slots]) => ({
      title,
      slots: [...slots]
        .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
        .slice(0, perTopic),
    })),
  };
}

/** The active row for one slot, by key (case-insensitive), newest first. */
async function findSlots(key: string): Promise<{ fact: MemoryFact; topic: string }[]> {
  const [topics, facts] = await Promise.all([getTopics(), getActiveFacts()]);
  const titleOf = new Map(topics.map((t) => [t.id, t.title]));
  const needle = key.trim().toLowerCase();
  return facts
    .filter((f) => f.key.trim().toLowerCase() === needle)
    .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
    .map((fact) => ({ fact, topic: titleOf.get(fact.topic_id) ?? "Other" }));
}

/**
 * The keys that ARE registers by name, whatever any row's `kind` happens to say.
 *
 * WHY THIS EXISTS (2026-09-30, and it cost him his fridge register): the guards below checked
 * `kind === "register"` only. A run of a test moved the kuehlschrank register into another topic, the
 * row it wrote came out as `kind="state"`, and from then on the guard saw an ordinary fact — a slot
 * named "kühlschrank" that had stopped being a register. A register is defined by its NAME as well as
 * its kind, and both now have to be checked, so no path can quietly stop protecting the fridge.
 */
const REGISTER_KEYS = new Set(["kuehlschrank", "vorratsschrank", "tiefkuehlfach", "haushalt"]);

export function isRegisterSlot(key: string, kind: string): boolean {
  return kind === "register" || REGISTER_KEYS.has(key.trim().toLowerCase());
}

/** Why restructuring must refuse this slot, or null when it may proceed. */
export function refusalFor(key: string, kind: string): string | null {
  if (isRegisterSlot(key, kind)) {
    return `"${key}" is a register: edit what he HAS with update_register, not here`;
  }
  if (isStandingInstruction(key)) {
    return `"${key}" is a standing instruction: only he may reword it`;
  }
  return null;
}

async function retire(id: string, reason: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db
    .from("memory_facts")
    .update({ status: "superseded", source_ref: reason, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export interface MergeResult {
  changed: boolean;
  keptKey: string | null;
  keptValue: string | null;
  retired: { key: string; value: string; topic: string }[];
  note: string;
}

/**
 * One slot under several names → one slot. The newer VALUE wins; the older rows are retired with the
 * reason, never deleted. Refuses when any of the rows is a register or a standing instruction.
 */
export async function mergeSlots(keys: string[], intoKey?: string): Promise<MergeResult> {
  const unique = [...new Set(keys.map((k) => k.trim().toLowerCase()).filter(Boolean))];
  if (unique.length < 2) {
    return { changed: false, keptKey: null, keptValue: null, retired: [], note: "give at least two keys to merge" };
  }

  const found: { fact: MemoryFact; topic: string }[] = [];
  for (const k of unique) found.push(...(await findSlots(k)));
  if (found.length < 2) {
    return { changed: false, keptKey: null, keptValue: null, retired: [], note: `only ${found.length} of those slots exist` };
  }

  const protectedRow = found.find(
    (r) => refusalFor(r.fact.key, r.fact.kind) !== null
  );
  if (protectedRow) {
    const why =
      isRegisterSlot(protectedRow.fact.key, protectedRow.fact.kind)
        ? `"${protectedRow.fact.key}" is a register: edit what he HAS with update_register, not here`
        : `"${protectedRow.fact.key}" is a standing instruction: only he may reword it`;
    return { changed: false, keptKey: null, keptValue: null, retired: [], note: `not merged — ${why}` };
  }

  const wanted = intoKey?.trim().toLowerCase();
  const target =
    (wanted ? found.find((r) => r.fact.key.trim().toLowerCase() === wanted) : undefined) ?? found[0];
  const losers = found.filter((r) => r.fact.id !== target.fact.id);
  const value = target.fact.value;

  // Write the survivor first, so the merge points at a row that exists — and so a failure leaves the
  // store unchanged rather than half-merged.
  await upsertFact({
    topic: target.topic,
    key: target.fact.key,
    value,
    kind: target.fact.kind,
    ...(target.fact.pinned ? { pinned: true } : {}),
    source: "restructure",
  });

  const retired: MergeResult["retired"] = [];
  for (const l of losers) {
    await retire(
      l.fact.id,
      `merged into "${target.fact.key}" in ${target.topic} (kept the newer value; this slot described the same thing)`
    );
    retired.push({ key: l.fact.key, value: l.fact.value, topic: l.topic });
  }

  return {
    changed: retired.length > 0,
    keptKey: target.fact.key,
    keptValue: value,
    retired,
    note: `kept "${target.fact.key}" in ${target.topic}; retired ${retired.length} duplicate row(s)`,
  };
}

export interface MoveResult {
  changed: boolean;
  key: string;
  from: string | null;
  to: string;
  note: string;
}

/** A slot that belongs in another topic — so topics can be reshaped instead of only grown. */
export async function moveFact(key: string, toTopic: string): Promise<MoveResult> {
  const target = toTopic.trim();
  const hits = await findSlots(key);
  if (!hits.length) return { changed: false, key, from: null, to: target, note: `no active slot "${key}"` };
  // A register (or a rule) is refused BEFORE the duplicate branch. A stray second copy of a register
  // used to turn the refusal into "merge it first, then move the survivor" — which is exactly how his
  // fridge register got moved today. The protection has to hold whatever else is true about the key.
  const refusal = refusalFor(hits[0].fact.key, hits[0].fact.kind);
  if (refusal) {
    return { changed: false, key, from: hits[0].topic, to: target, note: refusal };
  }
  if (hits.length > 1) {
    return {
      changed: false,
      key,
      from: hits[0].topic,
      to: target,
      note: `"${key}" exists in ${hits.length} topics — merge it first, then move the survivor`,
    };
  }
  const [{ fact, topic }] = hits;
  if (isRegisterSlot(fact.key, fact.kind) || isStandingInstruction(fact.key)) {
    return { changed: false, key, from: topic, to: target, note: `"${key}" must not be moved (register or rule)` };
  }
  if (topic.toLowerCase() === target.toLowerCase()) {
    return { changed: false, key, from: topic, to: target, note: `"${key}" is already in ${topic}` };
  }

  await getOrCreateTopic(target);
  await upsertFact({
    topic: target,
    key: fact.key,
    value: fact.value,
    kind: fact.kind,
    ...(fact.pinned ? { pinned: true } : {}),
    source: "restructure",
  });
  await retire(fact.id, `moved to the topic "${target}" (it described ${target}, not ${topic})`);

  return { changed: true, key, from: topic, to: target, note: `"${key}" moved from ${topic} to ${target}` };
}

export interface RetireResult {
  changed: boolean;
  key: string;
  retired: number;
  note: string;
}

/**
 * Stop asserting a slot, with the reason stored. The row stays readable forever; it simply stops being
 * something the assistant treats as current.
 */
export async function retireSlot(key: string, reason: string): Promise<RetireResult> {
  const clean = reason.trim();
  if (clean.length < 5) {
    return { changed: false, key, retired: 0, note: "a retirement needs a reason — say why it is no longer true" };
  }
  const hits = await findSlots(key);
  if (!hits.length) return { changed: false, key, retired: 0, note: `no active slot "${key}"` };

  let retired = 0;
  for (const { fact, topic } of hits) {
    if (isRegisterSlot(fact.key, fact.kind)) continue; // a register is the current value: edit it, do not retire it
    if (isStandingInstruction(fact.key)) continue; // a rule is his to change, not hers to drop
    await retire(fact.id, `${clean} (retired by the assistant in ${topic})`);
    retired++;
  }
  return {
    changed: retired > 0,
    key,
    retired,
    note:
      retired > 0
        ? `retired ${retired} row(s) of "${key}" with the reason recorded`
        : `nothing retired — "${key}" is a register or a standing instruction, or already inactive`,
  };
}
