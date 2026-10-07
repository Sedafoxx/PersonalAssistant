// ONE REGISTER, ONE IDENTITY — pinned, without a database.
//
// His note (2026-10-06, "An den Coding Agent: Register-Handling verbessern"), word for word:
//
//   "Aliase: Kühlschrank / kuehlschrank / fridge sollten gar nicht erst unterscheidbar sein. Ein Register,
//    ein Name, alles andere wird zugeordnet."
//   "Beim Anlegen eines Registers mit einem Namen, der einem bestehenden ähnelt (z.B. Test-Vorratsschrank vs.
//    Vorratsschrank), soll gewarnt werden. Vier Register mit demselben Inhalt in derselben Woche waren
//    offensichtlich versehentlich und hätten nie entstehen dürfen."
//
// Those four registers came from a specific hole: the lookup matched the LOWER-CASED KEY, so "kuehlschrank"
// never found a register stored as "Kühlschrank", and the write created a second home. The identity function
// is the fix, and it is pure — so it is pinned here, with no database and no cleanup afterwards.
//
// What this does NOT claim: "fridge" is a different WORD, not a different spelling. Translating it needs an
// alias table he can see, which is a decision (test 6 states that plainly rather than pretending otherwise).
//
// Run: npm run register:identity:test

// Imported from its own module ON PURPOSE: registers.ts pulls in the database client at import time, so a
// test that reads it from there cannot run without credentials. This file needs no environment at all, which
// is also the proof that the rule is pure.
import { registerIdentity } from "../src/lib/register-identity";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) pass++;
  else fail++;
}

function main(): void {
  console.log("One register, one identity.\n");

  check(
    "1. German umlauts and ß normalise to the form a phone keyboard can actually type",
    registerIdentity("Kühlschrank") === registerIdentity("kuehlschrank") &&
      registerIdentity("Kühlschrank") === registerIdentity("KUEHLSCHRANK") &&
      registerIdentity("Vorräte") === registerIdentity("vorraete") &&
      registerIdentity("Straße") === registerIdentity("strasse"),
    `${registerIdentity("Kühlschrank")} / ${registerIdentity("Vorräte")} / ${registerIdentity("Straße")}`
  );

  check(
    "2. punctuation, spaces and case are not identity",
    registerIdentity("Kühlschrank") === registerIdentity(" kühl-schrank ") &&
      registerIdentity("Test Register 1") === registerIdentity("test_register-1"),
    `${registerIdentity("kühl-schrank")} / ${registerIdentity("test_register-1")}`
  );

  // THE CASE THAT MADE HIM WRITE THE NOTE: four registers, same content, one week, because these two were
  // treated as different names.
  check(
    "3. 'Kühlschrank' and 'kuehlschrank' are ONE identity — the hole the four duplicates came through",
    registerIdentity("Kühlschrank") === registerIdentity("kuehlschrank"),
    `${registerIdentity("Kühlschrank")} === ${registerIdentity("kuehlschrank")}`
  );

  check(
    "4. genuinely different registers stay different",
    registerIdentity("Kühlschrank") !== registerIdentity("Vorratsschrank") &&
      registerIdentity("kuehlschrank") !== registerIdentity("vorratsschrank"),
    `${registerIdentity("Kühlschrank")} vs ${registerIdentity("Vorratsschrank")}`
  );

  // The resemblance case from his note: a variant name is NOT the same identity (it may be legitimate), which
  // is exactly why the write path warns instead of silently merging.
  check(
    "5. 'Test-Vorratsschrank' is not 'Vorratsschrank' — resemblance is warned about, not merged",
    registerIdentity("Test-Vorratsschrank") !== registerIdentity("Vorratsschrank") &&
      registerIdentity("Test-Vorratsschrank").includes(registerIdentity("Vorratsschrank")),
    `${registerIdentity("Test-Vorratsschrank")} contains ${registerIdentity("Vorratsschrank")}`
  );

  check(
    "6. 'fridge' is a different WORD and is deliberately NOT mapped — that needs an alias table he can see",
    registerIdentity("fridge") !== registerIdentity("kühlschrank"),
    `${registerIdentity("fridge")} vs ${registerIdentity("Kühlschrank")}`
  );

  check(
    "7. nothing in, nothing out — an empty term cannot match every register",
    registerIdentity("") === "" && registerIdentity("   ") === "" && registerIdentity("---") === ""
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
