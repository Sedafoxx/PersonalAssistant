// Id validation at the tool boundary.
//
// WHY THIS EXISTS. On 2026-09-25 and again on 2026-09-26 the raw Postgres message
//
//   "Invalid input syntax for type uuid"
//
// reached the chat window. The model had passed a placeholder ("leadership_case_id") or an id it
// half-remembered from an earlier turn, the write threw, and the text of the throw became the
// reply — the user had to tell the assistant that the assistant had errored:
//
//   "Siehst du, was du mir da gibst? Kannst du bitte deine eigenen Errors handeln?"  (25.09.)
//   "Du hattest gerade einen Input-Syntax-Type-Error."                                (26.09.)
//
// A UUID check is not paranoia about ids. It is the difference between a message the model can act
// on ("that is not an id — look it up") and a database error it can only repeat. Refusing the call
// BEFORE the query also means nothing half-happened in the database, which is what makes the
// error message honest when it says "nothing was written".

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): boolean {
  return typeof value === "string" && UUID.test(value.trim());
}

/**
 * Every argument whose value must be a real id from THIS app's database.
 *
 * Checked on every tool that declares one of these keys, whatever the tool is — so a tool added
 * later with a `goal_id` is covered without anyone remembering to add it here.
 *
 * `event_id` is deliberately ABSENT: those are Google Calendar ids, opaque strings like
 * "abc123@google.com", and they are not UUIDs. Guarding them would break the calendar tools.
 */
const ID_KEYS = [
  "id",
  "item_id",
  "goal_id",
  "milestone_id",
  "conversation_id",
  "loop_id",
  "commitment_id",
  "topic_id",
];

export interface BadId {
  key: string;
  value: string;
}

/** The first id-shaped argument that is not a UUID, or null when they are all usable. */
export function findBadId(input: Record<string, unknown>): BadId | null {
  for (const key of ID_KEYS) {
    const value = input[key];
    // Absent, null and empty are all legitimate: nearly every one of these is optional.
    if (value === undefined || value === null || value === "") continue;
    if (!isUuid(value)) return { key, value: String(value).slice(0, 80) };
  }
  return null;
}
