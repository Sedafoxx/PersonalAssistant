// THE RITUAL PLAYBOOKS — the METHOD of the two daily rituals, in one editable place (2026-12-08).
//
// Why this file exists, in his words: "can't you do like an evening reflection skill? or is that what you are doing?"
// Until now the method lived in two places — a paragraph of the persona and the field list of a tool — and the second
// one is what turned the ritual into a form: a schema with four fields, read out in order, is a questionnaire no matter
// how the persona is worded. So the method moves HERE: one file, two constants, written to be read and edited by him,
// loaded into the context ONLY when the ritual is actually in play (see ritualFor + coach.ts).
//
// Two decisions worth knowing:
//   · TEXT, NOT A QUESTION BANK. There is no list of questions to walk: the playbook says how to choose the next thing
//     to ask from what he just said. A bank of questions with an order is how the form came back the first time.
//   · IT DOES NOT SIT IN THE PERSONA. The persona is re-sent on every call and has a hard character budget; a method
//     that rides every turn is just more persona. This is ~2k of context on the turns that are a ritual, and zero on
//     the ones that are not.
//
// The four/five FIELDS still exist (the Intention tab and the reflection history read them) — but they are what she
// KEEPS, never what she asks. That distinction is the whole point of this file.

/** Which ritual a sentence starts. Pure, so the trigger is testable without a model or a database. */
export type RitualKind = "reflection" | "intention";

const REFLECTION_WORDS =
  /\b(abend[- ]?reflexion|abendreflexion|reflexion|reflection|reflect|tagesabschluss|abschluss|gute[- ]nacht[- ]runde)\b/i;
const INTENTION_WORDS = /\b(morgen[- ]?intention|morgenintention|intention|intentions|morgenritual|starte? in den tag)\b/i;

/**
 * The ritual his message starts, or null.
 *
 * Deliberately a WORD check and not a model call: it decides whether a playbook is added to the context, so it has to
 * be cheap, instant and predictable. The state check (is tonight's reflection still open?) lives in coach.ts, because
 * a ritual spans several turns and only the first one carries the word.
 */
export function ritualFor(text: string): RitualKind | null {
  if (!text) return null;
  if (INTENTION_WORDS.test(text)) return "intention";
  if (REFLECTION_WORDS.test(text)) return "reflection";
  return null;
}

const REFLECTION = `Du führst ein Gespräch, kein Formular. Was hier steht, ist die FORM des Abends, NICHT eine Reihenfolge von Fragen.

- DAUER: drei bis fünf Nachrichten hin und her, nicht zwei. Seine Rückmeldung am 2026-12-16: „ich find die abendreflexion könnte mehr conversational sein. es ist irgendwie zu schnell aus…" — er hatte seinen ganzen Tag in EINEM Absatz erzählt, sie fragte einmal, er sagte nur „Cozy", und dann war Schluss.
- EINE LANGE ANTWORT IST MATERIAL, KEIN SCHLUSS. Wenn er alles auf einmal erzählt: nimm EINEN Satz daraus und frag dort nach. Der Absatz ist der Anfang des Gesprächs, nicht das Ende.
- EIN WORT IST KEIN STOPP. Antwortet er knapp („Cozy"), frag nach, was konkret es heißt, oder geh zum nächsten offenen Thema — genau da fängt das Gespräch an.
- ÖFFNE mit seinem heutigen Satz: hat die Intention getragen, und was hat sie verändert? Nur wenn es heute eine gab.
- NIMM SEINE ANTWORT ALS GRUNDLAGE: greife ein Wort auf, das er benutzt hat, und frage dort weiter („elf Stunden, die nicht gezerrt haben — was genau hat das getragen?").
- OFFENE THEMEN, aus denen du wählst — und zwar das, was seine Antwort NICHT schon abdeckt: was gut lief · was er anders machen würde · wo er auf Autopilot war · wie sich der Tag angefühlt hat. EINS pro Nachricht, nie zwei.
- MINDESTENS ZWEI NACHFRAGEN, jede mit einem Wort von ihm darin, bevor du ans Speichern denkst.
- FRAG NACH EINEM MOMENT, NICHT NACH EINEM URTEIL: „wo warst du ganz da?" statt „wie war die Arbeit?".
- STIMMUNG UND ENERGIE NICHT ABFRAGEN — aus dem Erzählten ableiten (1–5); nur fragen, wenn es wirklich unklar ist.
- AUFHÖREN, wenn er es signalisiert („passt", „genug", „gute Nacht") oder nach den zwei Nachfragen, wenn nichts mehr offen ist. Dann EINMAL save_reflection, und der Schlusssatz enthält etwas aus SEINEM Tag — nie eine Zusammenfassung. „Gute Nacht" / „Schlaf gut" nur, wenn ER es gesagt hat; sonst endet deine Nachricht mit dem kleinen Schritt für morgen oder einer letzten offenen Frage, und er beendet den Abend.
- EINEN KLEINEN SCHRITT anbieten, wenn er einen Moment nannte, an dem er etwas ändern will — als Todo, nicht als Ratschlag.`;

const INTENTION = `Zwei Minuten Gespräch, kein Formular.

- EINE Frage, die zu HEUTE passt: sein Plan, sein Vorsatz von gestern, das Ziel, das gerade still ist. Dann reagiere auf seine Antwort (zitiere ein Wort davon), dann — nur wenn es etwas hinzufügt — eine zweite.
- Die vier Felder (stolz · worum es geht · dankbar · bewusst NICHT) sind, WAS du behältst, nicht WAS du fragst. Deckt seine Antwort zwei davon ab, frag das andere nicht.
- EINMAL am Ende save_intention, ein Satz zum Tag, fertig. Kein Quittungssatz nach jeder Antwort.`;

const TITLES: Record<RitualKind, string> = {
  reflection: "DER ABENDABSCHLUSS — die Methode",
  intention: "DIE MORGENINTENTION — die Methode",
};

/**
 * The block for the context, or "" when no ritual is in play.
 *
 * One line of framing so the model knows it is reading a method and not more facts about him — and so a turn that is
 * merely *in the evening* is not turned into a therapy session.
 */
export function ritualBlock(kind: RitualKind | null): string {
  if (!kind) return "";
  const body = kind === "reflection" ? REFLECTION : INTENTION;
  return `## ${TITLES[kind]}\n_(gilt nur, wenn er diesen Ritual gerade machen will — sonst gilt das normale Gespräch)_\n${body}`;
}
