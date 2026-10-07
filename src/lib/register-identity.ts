// THE IDENTITY OF A REGISTER NAME (2026-10-06).
//
// His note, word for word: "Aliase: Kühlschrank / kuehlschrank / fridge sollten gar nicht erst
// unterscheidbar sein. Ein Register, ein Name, alles andere wird zugeordnet." And the damage that made him
// write it: "Vier Register mit demselben Inhalt in derselben Woche waren offensichtlich versehentlich und
// hätten nie entstehen dürfen."
//
// Those four came through a specific hole: the lookup matched `key_norm`, the LOWER-CASED KEY, so
// "kuehlschrank" never found a register stored as "Kühlschrank" — the write went ahead and created a second
// home. Umlauts are not decoration in German; they are how the word is typed on a laptop and how it is typed
// on a phone, and those two spellings have to be ONE register.
//
// WHY THIS IS ITS OWN FILE, and not a function inside registers.ts: registers.ts imports the database client
// at module load, so anything living there cannot be tested without credentials — and a rule about how names
// compare has nothing to do with a database. Here it is importable, pure, and pinned by its own test that
// needs no environment at all.
//
// WHAT IT DELIBERATELY DOES NOT DO: translate synonyms. "fridge" is a different WORD, not a different
// spelling, and inventing a dictionary here would be guessing — that part of his wish needs an alias table he
// can read and correct, which is a decision rather than a fix.

/**
 * The identity of a register name: umlauts transliterated (ü→ue, ö→oe, ä→ae, ß→ss), everything that is not a
 * letter or digit dropped. "Kühlschrank", "kuehlschrank" and "KUEHL-SCHRANK" are ONE identity.
 */
export function registerIdentity(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "");
}
