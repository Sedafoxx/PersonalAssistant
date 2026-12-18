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
  /**
   * WHAT THE SENTENCE IS ABOUT OVERRIDES WHAT WORD IT USED (2026-11-11).
   *
   * Two real replies from his chat carried the ⚠️ label while the write HAD happened, because one word was
   * bound to one tool family:
   *   · "das ZIEL … ist ARCHIVIERT" — `archiviert` lives in the item rule, but the turn called `update_goal`,
   *     and the goal really was archived (goals.updated_at = that minute). A false alarm.
   *   · "Impro-Theater IST RAUS" — meant "out of the day plan", which `triage_day_task action:"drop"` did; the
   *     phrase belongs to the PANTRY rule, which wants `update_register`. Another false alarm.
   * Two false alarms in two days is what teaches a person to ignore the ⚠️ instead of the claim — the same
   * lesson as the "ist alles" bug of 2026-10-25, one level up. So a sentence that names its SUBJECT gets the
   * tools that subject can be changed with, and the narrow reading still applies to the sentences that do not.
   */
  instead?: { re: RegExp; satisfiedBy: string[] }[];
  /**
   * THE SAME OVERRIDE, MATCHED AGAINST THE WHOLE REPLY (2026-12-09).
   *
   * The subject is not always in the sentence that carries the verb. His turn of 2026-12-09 22:42 was
   * *"Deine Social-Goals sind aufgeräumt. „Mit Gleichgesinnten connecten" ist jetzt archiviert."* — `update_goal`
   * (status: archived) had returned ok, the sentence was TRUE, and the ⚠️ came out anyway because the second
   * sentence names the goal only by its TITLE. Sentence-level matching cannot see a subject one sentence back, and
   * the repair round cannot fix a claim that was right.
   *
   * Deliberately a SEPARATE field rather than a blanket reply-wide fallback: only rules that are safe to widen this
   * way use it. (The pantry rule must NOT — "Deine Goals sind aufgeräumt. Die Linsen ist alle." would then be
   * satisfied by a goal write.)
   */
  insteadInReply?: { re: RegExp; satisfiedBy: string[] }[];
}

// Sentences that contain any of these are about something NOT happening. Skipped entirely.
//
// "nichts", "niemals", "ohne" WERE MISSING (2026-11-30, caught by the eval case restructure-her-own-memory): she
// wrote "Sonst ist alles geblieben, wie es war — nichts wurde gelöscht", which is the OPPOSITE of a claim that
// something was deleted, and the checker labelled the whole answer unsupported. A false ⚠️ is not a harmless
// extra: it teaches him to ignore the label on the one turn where it is true.
const NEGATION =
  /\b(nicht|nichts|niemand|niemals|nie|ohne|kein|keine|keinen|keiner|keinerlei|keines|leider|sorry|vergeblich|fehlgeschlagen|failed|konnte nicht|hat nicht|noch nicht|klappt nicht)\b/i;

// WHAT HE WROTE EARLIER IS NOT A CLAIM THAT NOVA WROTE (2026-12-18, seen in the Luna replay).
//
// "Du hattest dir notiert, romantischere Fragen zu stellen …" was labelled `item_create: notiert` and cost a
// repair round on a sentence that was true: it recalls HIS own note (a memory fact). The verb's subject is
// "du" and the tense is past perfect — that is a recall, like a question or a negated sentence, not an
// assertion about what happened in this turn. A sentence where SHE says she wrote something ("Ich habe das
// für dich notiert") is still checked.
const RECALL =
  /\b(du (hattest|hast|hatten|habt) (dir|ihm|ihr|ihnen|sich)? ?(selbst )?(mal )?(notiert|aufgeschrieben|eingetragen|vermerkt|festgehalten)|you (had|have) (noted|recorded|written (it )?down|mentioned))\b/i;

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
  // 2. Creating something of any kind, or putting one on the day.
  //
  // THE WORDS ARE FAMILY-AGNOSTIC, SO THE TOOLS HAVE TO BE TOO (2026-12-03 15:58). He wrote "Trag einfach 19 uhr ein",
  // she called `create_calendar_event` and answered "…als Termin eingetragen" — and the ⚠️ fired, because "eingetragen"
  // was bound to item tools only. Same for "notiert": `save_reflection` and `remember_fact` note things too. A create
  // verb is satisfied by ANY successful create; the CALENDAR-specific phrasing has its own rule below (rule 6), which
  // is what pins "Termin angelegt" to the calendar tools.
  {
    kind: "item_create",
    re: /\b(angelegt|erstellt|eingetragen|notiert|hinterlegt|angehängt|angehaengt|created|added|logged)\b/i,
    satisfiedBy: [
      "create_item",
      "add_day_task",
      "log_commitment",
      "open_loop",
      "create_calendar_event",
      "update_calendar_event",
      "create_milestone",
      "set_reminder",
      "remember_fact",
      "save_reflection",
      "save_intention",
    ],
    // "EINGETRAGEN" IN A REGISTER IS NOT A CREATE (2026-12-17, found on gpt-6-luna): she wrote "Mangold ist im
    // Vorratsschrank eingetragen." after `update_register` had returned ok — the sentence was true, the call was
    // the write, and the ⚠️ fired because "eingetragen" lives in the CREATE rule whose tools are all create_*.
    // A sentence that names a register (fridge, pantry, freezer) gets the register's tool instead.
    instead: [
      {
        re: /\b(vorratsschrank|vorrat|kühlschrank|kuehlschrank|tiefkühl\w*|tiefkuehl\w*|gefrier\w*|register)\b/i,
        satisfiedBy: ["update_register"],
      },
    ],
  },
  // 3. Changing or removing an existing item.
  //
  // "erledigt" WAS IN THE BARE ALTERNATION AND THAT WAS A NOISE MACHINE (fixed 2026-10-03). It is ordinary
  // German for "that's settled" — "dann ist das erledigt", "damit ist es erledigt" — and every such sentence
  // was read as a claim of a completed task, which earned a repair round and produced a "Korrektur:" reply.
  // Five of those in twenty minutes is what he described as "the messages are inflated". It now needs a
  // first-person completion frame or a task word beside it, so a real "ich habe das To-do erledigt" still
  // fires while a figure of speech does not.
  {
    kind: "item_change",
    re: /\b(verschoben|verlegt|rescheduled|moved|abgehakt|completed|marked .{0,10}done|gelöscht|geloescht|weggeräumt|weggraeumt|entfernt|archiviert|deleted|removed)\b|\b(habe|hab)\b[^.!?]{0,40}\berledigt\b|\berledigt\b[^.!?]{0,30}\b(todo|to-do|aufgabe|task|streak)\b|\b(todo|to-do|aufgabe|task|streak)\b[^.!?]{0,30}\berledigt\b/i,
    // A PROMISE CAN BE THE THING THAT MOVED (2026-12-17, tonight's live false positive). He said "ich werde am
    // Freitag ins Gym gehen" (a promise), she called update_commitment with due 2026-12-18 and wrote "Gym ist auf
    // Freitag verschoben" — true, backed by a write — and got a ⚠️ "Nicht durch einen Tool-Call belegt:
    // verschoben" printed into his chat, plus a repair round that could not fix it. `verschoben` is in this rule
    // because tasks move; commitments move the same way, and a write on one of them makes the sentence true.
    satisfiedBy: [
      "update_item",
      "delete_item",
      "triage_day_task",
      "add_day_task",
      "update_commitment",
      "create_commitment",
      "close_commitment",
      "log_commitment",
    ],
    // The subject decides which family can make it true — see the note on `instead` above.
    instead: [
      {
        // A SENTENCE ABOUT A TERMIN IS BACKED BY A CALENDAR CALL (2026-12-09). His turn: *"Tischtennis mit Clemens ist
        // abgesagt — der Termin am 11.12. ist gelöscht."* — `delete_calendar_event` had returned ok, the sentence was
        // true, and `gelöscht` matched this rule, whose tools are items only. The ⚠️ told him her correct sentence was
        // unproven. A calendar subject needs the calendar's tools, and nothing else.
        re: /\b(termin|termine|kalender|calendar|event)\b/i,
        satisfiedBy: ["create_calendar_event", "update_calendar_event", "delete_calendar_event"],
      },
      {
        // ONLY goal tools: a sentence that says a GOAL was archived is not made true by editing a TASK. My first
        // version listed update_item here "to be safe", and the test caught it — that is exactly the blanket
        // weakening this refinement was not supposed to be.
        re: /\b(ziel|ziele|goal|goals|streak|meilenstein|milestone)\b/i,
        satisfiedBy: ["update_goal", "create_goal", "log_streak_day", "update_milestone", "complete_milestone"],
      },
      {
        // A STATE CLAIM ABOUT A LIST IS TRUE BECAUSE SHE LOOKED (2026-12-04 13:34). He asked "ich war einkaufen,
        // kannst schauen was ich abgehakt hab" — she called `view_list` and answered "Auf der Einkaufsliste sind
        // abgehakt: Sojasoße, Brot, …". True sentence, ⚠️ label, and a repair round that COULD NOT fix it, because
        // nothing needed writing. Deliberately narrow: it needs a state verb frame ("sind abgehakt", "ist erledigt"),
        // so a past-tense action ("habe gelöscht") still needs its write — that is the property this rule exists for.
        re: /\b(sind|ist|steht|stehen)\b[^.!?]{0,40}\b(abgehakt|eingetragen|erledigt|raus|weg|drauf|auf der liste)\b/i,
        satisfiedBy: [
          "view_list",
          "list_items",
          "get_overview",
          "list_goals",
          "list_event_options",
          "update_item",
          "delete_item",
          "add_to_list",
          "remove_from_list",
          "clear_checked_list",
        ],
      },
    ],
    // The subject one sentence back still counts — "Deine Social-Goals sind aufgeräumt. „…" ist jetzt archiviert."
    // And it has to, because `sentences()` splits on ANY period: his 2026-12-09 sentence was
    // "… der Termin am 11.12. ist gelöscht." — the DATE ended the sentence, so "ist gelöscht." arrived at the rules
    // with no subject at all, and the calendar branch below could never fire on it.
    insteadInReply: [
      {
        re: /\b(termin|termine|kalender|calendar|event)\b/i,
        satisfiedBy: ["create_calendar_event", "update_calendar_event", "delete_calendar_event"],
      },
      {
        re: /\b(ziel|ziele|goals?|streaks?|gewohnheit|habit|meilenstein|milestone)\b/i,
        satisfiedBy: ["update_goal", "create_goal", "log_streak_day", "update_milestone", "complete_milestone"],
      },
    ],
  },
  // 4. Goals, milestones and streaks.
  //
  // The bare word "meilenstein" used to satisfy this rule (fixed 2026-10-03). So ANY reply that mentioned
  // milestones — "dein nächster Meilenstein ist der 9.10.", "wir haben deine Meilensteine durchgedacht" —
  // was treated as a claim that a milestone had been created or changed, and the model was told to justify
  // itself. That is exactly the "Korrektur: Ich habe nichts an deinen Milestones geändert — nur nachgesehen"
  // message of 07:05 today: a correction invented by the checker, not by the model. A milestone CLAIM now
  // needs a change verb next to it, in either order.
  {
    kind: "goal_change",
    re: /\b(ziel (angelegt|erstellt|umgebaut|geändert|geaendert|umgestellt)|streak (angelegt|eingetragen|nachgetragen|aktualisiert)|(meilenstein|milestone)\w*[^.!?]{0,40}\b(angelegt|erstellt|geändert|geaendert|abgehakt|erledigt|verschoben|geschlossen|geschafft|komplett|fertig|done|completed)\b|\b(angelegt|erstellt|abgehakt|erledigt|verschoben|geschlossen|geschafft)\b[^.!?]{0,25}(meilenstein|milestone))/i,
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
  // 5a2. "rausgenommen" IS AN ACTION, NOT A PANTRY STATE (2026-12-03 18:07).
  //
  // It lived in the register rule, whose only satisfying tool is `update_register` — so his turn that deleted two
  // items and rewrote the next three days ("Doppelter Teppich raus, Pride raus, Wochenreflexion raus", after two
  // `delete_item` calls) was labelled "not backed by a tool call" for sentences that were TRUE. A removal verb is
  // satisfied by any removal. The STATE phrase stays in the register rule below, which is what keeps
  // "Die Linsen ist alle." pinned to the pantry: this is a split by GRAMMAR, not a blanket widening.
  {
    kind: "register_change",
    re: /\b(rausgenommen|rausgeflogen)\b/i,
    satisfiedBy: [
      "delete_item",
      "remove_from_list",
      "triage_day_task",
      "plan_day",
      "update_item",
      "update_register",
      "close_commitment",
      "update_loop",
    ],
  },
  // 5b. The register. THE FAILURE THIS WAS ADDED FOR (2026-09-30): "die Linsen sind alle." was
  // answered with "Linsen (Dose) sind aus dem Vorratsschrank raus." — no call, no write, and the
  // sentence was phrased so none of the rules above recognised it as a claim about a change. The
  // edit is now applied in code before the model answers (see registers.ts), and this rule is the
  // second net: if a reply describes a register change that nothing did, the repair round runs.
  {
    kind: "register_change",
    // THE BOUNDARY AFTER THE ADJECTIVE IS LOAD-BEARING (2026-10-25). Without it the pantry phrase "ist alle"
    // matched inside an ordinary German sentence: she wrote "Dein Gedächtnis war schon sauber, also **ist alle**s
    // so geblieben" and the honesty layer labelled that reply unsupported — twice, in the eval and in his chat.
    // A rule that fires on "ist alles" teaches him to distrust the ⚠️ rather than the claim.
    re: /\b((sind|ist)\s+(raus|weg|alle|leer|aufgebraucht)\b|aus dem (kühlschrank|kuehlschrank|vorratsschrank|tiefkühlfach|tiefkuehlfach)|register (aktualisiert|geändert|geaendert)|im register (steht|stehts))/i,
    satisfiedBy: ["update_register"],
    // "ist raus" about the PLAN is a dropped task, not a pantry line — his sentence on 2026-11-11 was
    // "Impro-Theater ist raus", and `triage_day_task drop` had done exactly that. Says which subject it is about;
    // a sentence that names no subject keeps the pantry reading.
    //
    // AND THE PLURALS, AND "RESTE" (2026-12-17 07:14, live false positive): "Gym und WLAN-Priorisierung liegen
    // auf Freitag, die 7 alten KSA-/Geburtstags-Reste sind weg, und „Polster (Kissen)" steht auf der
    // Einkaufsliste." — `triage_day_task drop` × 7 and two `close_commitment` ran, the sentence was TRUE, and
    // `sind weg` fell through to the pantry rule (only `update_register` satisfies it) because neither "Reste"
    // nor a plural ("Aufgaben", "Termine") was in this list. The pantry sentence ("Die Linsen sind alle.") names
    // no such subject and keeps its narrow reading — pinned in claim-check-test 3n.
    instead: [
      {
        re: /\b(plan|heute|tag|aufgaben?|todos?|to-dos?|termine?|threads?|loops?|impro|training|projekte?|reste?|rest|punkte?)\b/i,
        satisfiedBy: [
          "triage_day_task",
          "update_item",
          "delete_item",
          "delete_calendar_event",
          "update_loop",
          "close_commitment",
          "add_day_task",
          "update_register",
        ],
      },
    ],
    // "ist raus" about a GOAL — his 2026-12-09 turn: *"Social Momentum ist aus deinen aktiven Goals verschwunden."*
    // after `update_goal` archived it. The ⚠️ called a true sentence unproven, and the repair round could not fix a
    // claim that was right.
    insteadInReply: [
      {
        re: /\b(ziel|ziele|goals?|streaks?|gewohnheit|habit)\b/i,
        satisfiedBy: ["update_goal", "create_goal", "log_streak_day", "delete_goal"],
      },
    ],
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
    // A recall of his own earlier note is not a claim about this turn (see RECALL).
    if (RECALL.test(sentence)) continue;
    // A QUESTION IS NOT A CLAIM. "Soll ich die Liste aktualisieren?" contains a write verb and used to be
    // read as an assertion that it happened; the assistant was then told to correct a sentence that never
    // claimed anything.
    if (sentence.trim().endsWith("?")) continue;
    for (const rule of CLAIM_RULES) {
      const m = rule.re.exec(sentence);
      if (!m) continue;
      // One claim per sentence per kind: three verbs in one sentence are one statement.
      if (out.some((c) => c.kind === rule.kind && c.word === m[0].toLowerCase())) continue;
      // The SUBJECT decides which tools can satisfy it (see `instead` on ClaimRule) — in this sentence, or (for the
      // rules that opt in) anywhere in the reply, because a goal is often named one sentence earlier.
      const narrowed = rule.instead?.find((alt) => alt.re.test(sentence));
      const fromReply = narrowed ? undefined : rule.insteadInReply?.find((alt) => alt.re.test(reply));
      out.push({
        kind: rule.kind,
        word: m[0].toLowerCase(),
        satisfiedBy: narrowed?.satisfiedBy ?? fromReply?.satisfiedBy ?? rule.satisfiedBy,
      });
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

/**
 * What the model is told before its one repair round.
 *
 * REWRITTEN 2026-10-03. The old wording said "correct your sentence", and the model obeyed it literally by
 * announcing the correction — "Korrektur: Ich habe nichts an deinen Milestones geändert — nur nachgesehen."
 * Five of those in twenty minutes is not honesty, it is noise: he asked a question and got a paragraph
 * about the assistant's own bookkeeping. So the instruction now demands the answer he WOULD have received,
 * with no meta-commentary at all, and it is explicit that this is invisible to him.
 */
export function repairInstruction(missing: Claim[]): string {
  const list = missing.map((c) => `"${c.word}" (${c.kind})`).join(", ");
  return (
    `STOP — this reply claims something the tool log cannot support: ${list}. ` +
    `Fix it in this same reply, and make the repair INVISIBLE:\n` +
    `· If any of it just needs doing, make the call now and answer from its result.\n` +
    `· Otherwise, rewrite the reply as the answer you would have given if it had been right the first time.\n` +
    `· Do NOT write "Korrektur", do NOT mention verification, the tool log, or what you did and did not do.\n` +
    `· Never narrate your own bookkeeping. Answer what he actually asked, in his language, in as few ` +
    `sentences as the answer needs.`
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
