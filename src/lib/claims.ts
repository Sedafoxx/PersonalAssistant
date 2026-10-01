// Does the reply claim something the turn never did?
//
// THE COMPLAINT (2026-09-26, and the reason the tool log exists):
//   "Und wieder behauptest du irgendwas, was nicht passiert ist. ... Weil es kann ja nicht sein,
//    dass du irgendwelche Tools vorgibst zu callen und die dann nicht gecallt werden."
//
// The persona now SAYS not to do this, and every call is recorded — but until this file, nothing
// CHECKED. A rule that only lives in a prompt is a rule the model can forget, which is exactly what
// happened twice in one conversation: "Beide drauf" for two items that were on no list, and
// "steht drauf" said with no read behind it.
//
// This is the pure half of the answer: given a reply and the calls the turn actually made, which
// claims have nothing behind them? The harness (runAssistant) uses it to ask for ONE repair round —
// the model either does the thing or corrects its own words — and, if it still does not line up, to
// append an honest line. Honesty as graceful degradation: a claim that cannot be supported is
// LABELLED, never silently trusted, and never allowed to delete a real answer.
//
// Deliberately conservative. It only looks at sentences that do not negate themselves (a reply that
// says "das ist nicht durchgegangen" is already honest and must not be flagged), and it only claims
// to know about six families of writes — the ones the user actually caught being wrong.

export interface TurnCall {
  name: string;
  ok: boolean;
}

export type ClaimKind =
  | "list_add"
  | "item_create"
  | "item_change"
  | "goal_change"
  | "memory_write"
  | "register_change"
  | "calendar_write";

interface ClaimRule {
  kind: ClaimKind;
  re: RegExp;
  /** The tool whose SUCCESS is what makes this claim true. */
  satisfiedBy: string[];
}

// Sentences that contain any of these are about something NOT happening. Skipped entirely.
const NEGATION =
  /\b(nicht|kein|keine|keinen|keiner|leider|sorry|vergeblich|fehlgeschlagen|failed|konnte nicht|hat nicht|noch nicht|klappt nicht)\b/i;

const CLAIM_RULES: ClaimRule[] = [
  // 1. A list WRITE. The exact failure of 26.09. ("Beide drauf", nothing on the list).
  {
    kind: "list_add",
    re: /\b(draufgeschrieben|drauf geschrieben|raufgeschrieben|auf die liste geschrieben|auf die liste gesetzt|auf die liste gepackt|auf die (einkaufs|shopping)liste (gesetzt|geschrieben)|hinzugefügt|added .{0,20}(to|on) (the|your) (grocery|shopping)? ?list)\b/i,
    satisfiedBy: ["add_to_list"],
  },
  {
    kind: "list_add",
    re: /\b(stehen (jetzt )?(auf|drauf)|steht (jetzt )?drauf|ist (jetzt )?auf der liste|sind (jetzt )?auf der liste)\b/i,
    // A state claim: a read satisfies it, and so does a verified write.
    satisfiedBy: ["add_to_list", "remove_from_list", "clear_checked_list", "view_list"],
  },
  // 2. Creating an item of any kind, or putting one on the day.
  {
    kind: "item_create",
    re: /\b(angelegt|erstellt|eingetragen|notiert|hinterlegt|angehängt|angehaengt|created|added|logged)\b/i,
    satisfiedBy: ["create_item", "add_day_task", "log_commitment", "open_loop"],
  },
  // 3. Changing or removing an existing item.
  {
    kind: "item_change",
    re: /\b(verschoben|verlegt|rescheduled|moved|abgehakt|erledigt|completed|marked .{0,10}done|gelöscht|geloescht|geloescht|weggeräumt|weggraeumt|entfernt|archiviert|deleted|removed)\b/i,
    satisfiedBy: ["update_item", "delete_item", "triage_day_task", "add_day_task"],
  },
  // 4. Goals, milestones and streaks.
  {
    kind: "goal_change",
    re: /\b(ziel (angelegt|erstellt|umgebaut|geändert|geaendert|umgestellt)|streak (angelegt|eingetragen|nachgetragen|aktualisiert)|meilenstein|milestone)\b/i,
    satisfiedBy: [
      "create_goal",
      "update_goal",
      "log_streak_day",
      "create_milestone",
      "update_milestone",
      "complete_milestone",
      "delete_milestone",
    ],
  },
  // 5. Memory.
  {
    kind: "memory_write",
    re: /\b(gemerkt|gemerkt habe|habe mir gemerkt|ins gedächtnis|ins gedaechtnis|vergessen lassen|remembered|forgot)\b/i,
    satisfiedBy: ["remember_fact", "forget_fact"],
  },
  // 5b. The register. THE FAILURE THIS WAS ADDED FOR (2026-09-30): "die Linsen sind alle." was
  // answered with "Linsen (Dose) sind aus dem Vorratsschrank raus." — no call, no write, and the
  // sentence was phrased so none of the rules above recognised it as a claim about a change. The
  // edit is now applied in code before the model answers (see registers.ts), and this rule is the
  // second net: if a reply describes a register change that nothing did, the repair round runs.
  {
    kind: "register_change",
    re: /\b((sind|ist)\s+(raus|weg|alle|leer|aufgebraucht)|rausgenommen|rausgeflogen|aus dem (kühlschrank|kuehlschrank|vorratsschrank|tiefkühlfach|tiefkuehlfach)|register (aktualisiert|geändert|geaendert)|im register (steht|stehts))/i,
    satisfiedBy: ["update_register"],
  },
  // 6. Calendar.
  {
    kind: "calendar_write",
    re: /\b(termin (angelegt|eingetragen|verschoben|gelöscht|geloescht)|eingetragen im kalender|booked|rescheduled the (event|meeting))\b/i,
    satisfiedBy: ["create_calendar_event", "update_calendar_event", "delete_calendar_event"],
  },
];

export interface Claim {
  kind: ClaimKind;
  /** The matched phrase, for the log and for the repair instruction. */
  word: string;
  satisfiedBy: string[];
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Every claim the reply makes, one per matching sentence. Negated sentences are not claims. */
export function findClaims(reply: string): Claim[] {
  const out: Claim[] = [];
  for (const sentence of sentences(reply)) {
    if (NEGATION.test(sentence)) continue;
    for (const rule of CLAIM_RULES) {
      const m = rule.re.exec(sentence);
      if (!m) continue;
      // One claim per sentence per kind: three verbs in one sentence are one statement.
      if (out.some((c) => c.kind === rule.kind && c.word === m[0].toLowerCase())) continue;
      out.push({ kind: rule.kind, word: m[0].toLowerCase(), satisfiedBy: rule.satisfiedBy });
    }
  }
  return out;
}

/**
 * The claims with NO successful call behind them.
 *
 * "Successful" is the whole point: a call that failed, or was refused before the database, does not
 * support a claim — it is the reason the user asked for this in the first place.
 */
export function unsupportedClaims(
  reply: string,
  calls: TurnCall[],
  /**
   * Effects a caller performed in CODE rather than as a tool call. A register edit is applied before
   * the model answers (registers.ts), so it satisfies a register claim without being a call the model
   * made — and the log records it separately, with the effect itself.
   */
  extraSatisfied: string[] = []
): Claim[] {
  const okNames = new Set([
    ...calls.filter((c) => c.ok).map((c) => c.name),
    ...extraSatisfied,
  ]);
  return findClaims(reply).filter((c) => !c.satisfiedBy.some((name) => okNames.has(name)));
}

// ── THE MIRROR: a write that happened, reported as a failure (2026-10-01) ────
//
// The check above catches a CLAIM with no call behind it. His conversation the night before showed the
// other direction, and it is just as confusing from where he sits:
//
//   21:03  three `update_register` calls all returned ok — Linsen, Kichererbsen, Spinat, Beeren,
//          Orangensaft, each in the right place — and her summary said
//          "Nicht durchgegangen — das Register hat nichts dazugewonnen."
//
// The work was done and the answer said it was not. He then repeated himself, which is the exact
// frustration this whole thread exists to remove. Nothing was lying: the model read the state wrong
// after writing it. But "I did it and told you I failed" is indistinguishable from failure for the
// person reading it, and it costs him the same second attempt.

const WRITE_TOOLS = new Set([
  "update_register",
  "create_item",
  "update_item",
  "delete_item",
  "add_day_task",
  "triage_day_task",
  "plan_day",
  "add_to_list",
  "remove_from_list",
  "create_calendar_event",
  "update_calendar_event",
  "delete_calendar_event",
  "remember_fact",
  "forget_fact",
  "log_streak_day",
  "save_reflection",
  "merge_memory_slots",
  "move_memory_fact",
  "retire_memory_fact",
]);

const DENIAL =
  /\b(nicht durchgegangen|nichts (durchgegangen|geschrieben|gespeichert|geändert|geaendert|dazugewonnen)|hat (nichts|nicht) (geklappt|funktioniert)|keine änderung|keine aenderung|konnte nicht (speichern|schreiben|anlegen|ändern|aendern)|ist nicht angekommen|nicht angelegt|fehlgeschlagen|failed to (save|write|create|update)|nothing was (written|saved|changed)|did ?n[o']t go through)\b/i;

export interface WriteMismatch {
  /** The denial sentence, for the repair instruction. */
  sentence: string;
  /** The tools whose calls SUCCEEDED in that same turn. */
  wrote: string[];
}

/**
 * Sentences that report a failed write in a turn where writes succeeded.
 *
 * Deliberately narrow: one successful write plus one negation of writing is a contradiction worth
 * naming; a reply that merely says "I changed nothing" about something IT was asked not to touch is
 * not. The caller decides what to do with it — the model gets one chance to fix its own words.
 */
export function writeMismatches(reply: string, calls: TurnCall[]): WriteMismatch[] {
  const wrote = [...new Set(calls.filter((c) => c.ok && WRITE_TOOLS.has(c.name)).map((c) => c.name))];
  if (!wrote.length) return [];
  return sentences(reply)
    .filter((s) => DENIAL.test(s))
    .map((sentence) => ({ sentence, wrote }));
}

/** What the model is told to fix a report that contradicts its own successful calls. */
export function writeMismatchInstruction(mismatches: WriteMismatch[]): string {
  const list = mismatches.map((m) => `"${m.sentence}"`).join(" | ");
  return (
    `STOP — your reply describes a write that FAILED while this same turn's calls SUCCEEDED ` +
    `(${mismatches[0].wrote.join(", ")}). Both cannot be true. The tool results are the truth: read ` +
    `them again, then say what actually changed in one sentence — or, if you really did not change ` +
    `anything, do not blame a call that worked. He has to be able to trust the difference between ` +
    `"done" and "not done"; saying "not done" about work that landed makes him do it twice.`
  );
}

/** What the model is told before its one repair round. */
export function repairInstruction(missing: Claim[]): string {
  const list = missing.map((c) => `"${c.word}" (${c.kind})`).join(", ");
  return (
    `STOP — verification found a problem with what you just wrote. You claimed: ${list}. ` +
    `The tool log for THIS turn contains no successful call that could have produced that, so right now it is a claim about work that did not happen. ` +
    `Do exactly one of these, in this same reply: (1) make the call now and then say what it returned, or (2) correct your sentence so it describes what actually happened. ` +
    `Never repeat the unsupported wording. Every call is recorded and he can read the log himself.`
  );
}

// Deliberately NOT imported from feed.ts: looksGerman lives there, and pulling the whole feed
// module graph into the chat path for a handful of words is not a trade worth making.
//
// It tests the REPLY (and the claim words), not the claim alone — the first version looked only at
// the matched verb, so "Ich habe das To-do angelegt" got an English warning. Caught by
// claim-check-test 4b on the first run.
const GERMAN_HINTS =
  /(^|\s)(ich|habe|hab|bin|ist|sind|wird|werden|nicht|kein|keine|dein|deine|dir|dich|jetzt|schon|leider|und|aber|angelegt|erstellt|eingetragen|notiert|verschoben|verlegt|abgehakt|erledigt|gelöscht|weggeräumt|entfernt|hinzugefügt|draufgeschrieben|steht|stehen|drauf|drin|streak|ziel|meilenstein|termin|liste)(\s|$)|[äöüß]/i;

/**
 * The honest line appended when the repair round did not fix it.
 *
 * `context` is the reply the claim came from, so the label is written in the language he is being
 * answered in rather than in the language of the matched verb.
 */
export function honestyLine(missing: Claim[], context = ""): string {
  const words = missing.map((c) => `"${c.word}"`).join(", ");
  const german = GERMAN_HINTS.test(`${context} ${words}`);
  return german
    ? `⚠️ Nicht durch einen Tool-Call belegt: ${words}. In diesem Turn gibt es dafür keinen erfolgreichen Aufruf — was wirklich passiert ist, steht unter Stats → „What I actually did“.`
    : `⚠️ Not backed by a tool call: ${words}. This turn has no successful call behind it — what actually happened is in Stats → "What I actually did".`;
}
