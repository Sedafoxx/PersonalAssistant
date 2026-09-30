// Fill the kitchen registers from what he dictated — so the register starts from HIS words rather
// than from an empty slot he has to fill a third time.
//
// ON 2026-09-24 he listed the whole kitchen twice in one evening, because the first list had gone
// nowhere: "ich hab dir eigentlich mal meine Sachen im Kühlschrank aufgezählt aber ich kann das gern
// nochmal machen wenn du dich kurz neu organisieren musst." Then he corrected it in the same breath
// ("Karotten und Kichererbsen gibt es nicht") and added the freezer ("in der Tiefkühltruhe:
// Gefrorenes Gemüse, Spinat und Beeren").
//
// This script turns that dictation into three registers, once. From then on the register is edited
// item by item ("Linsen sind alle") and never re-dictated.
//
// Run: npm run registers:seed          (writes)
//      npm run registers:seed -- --dry (shows what it would write)

import { getRegister, updateRegister } from "../src/lib/registers";

const DRY = process.argv.includes("--dry");

// His words of 2026-09-24, split by where the things actually live. Long-life items go to the pantry,
// the freezer to the freezer; the fridge keeps what he named as being in it. Items he explicitly said
// are NOT there (Kichererbsen, Karotten) are absent by design — the register lists what he HAS, and a
// missing line is the whole point.
const SEED: { key: string; items: string[] }[] = [
  {
    key: "kuehlschrank",
    items: [
      "Kokosmilch",
      "Paprika",
      "Zitronen",
      "Gurke",
      "Zwetschgen (Pflaumen)",
      "Tofu Natur",
      "Knoblauch",
      "Hummus",
      "Pesto Rosso",
      "saure Gürkchen",
      "Ketchup",
      "getrocknete Tomaten",
      "Oliven",
      "Bio Soja Drink",
      "Prosecco",
      "Soja Joghurt (nur noch wenig)",
    ],
  },
  {
    key: "vorratsschrank",
    items: [
      "Linsen (Dose)",
      "Haferflocken (Blatt)",
      "Mais",
      "Basmati Reis",
      "Fleckerl",
      "Spaghetti",
      "Schokolade",
      "Fladenbrot (Weizenvollkornmehl)",
      "Nüsse",
      "Zwiebeln",
      "Pfeffer",
      "Sojasauce",
      "Cayenne Pfeffer",
      "Curry",
      "Kurkuma",
      "Kreuzkümmel (gemahlen)",
      "Kümmelsamen",
      "Sesam",
      "Kerne",
      "Paprikapulver",
      "Ahornsirup",
      "Zucker",
      "Hafermilch",
    ],
  },
  {
    key: "tiefkuehlfach",
    items: ["Gefrorenes Gemüse", "Spinat", "Beeren"],
  },
];

async function main(): Promise<void> {
  console.log("The kitchen registers, from his dictation of 2026-09-24.");
  for (const { key, items } of SEED) {
    const before = await getRegister(key);
    if (DRY) {
      console.log(
        `\n${key}: would set ${items.length} item(s)` +
          (before ? ` (replacing ${before.items.length})` : " (new)")
      );
      console.log(items.map((i) => `  - ${i}`).join("\n"));
      continue;
    }
    const result = await updateRegister(key, { set: items });
    console.log(
      `\n${result.register.label} (${result.register.key}): ${result.register.items.length} item(s)` +
        (result.created ? " — created" : ` — replaced ${result.previous.length}`)
    );
    // Read back from the database, not from what we just sent.
    const check = await getRegister(key);
    const ok =
      !!check &&
      check.items.length === items.length &&
      items.every((i) => check.items.some((c) => c.toLowerCase() === i.toLowerCase()));
    console.log(`  read back: ${check?.items.length ?? 0} item(s), matches what was sent: ${ok}`);
    if (!ok) process.exitCode = 1;
    console.log(check?.items.map((i) => `  - ${i}`).join("\n") ?? "  (nothing)");
  }
  console.log(
    "\nFrom here it is edited, not re-dictated: 'Linsen sind alle' removes a line, and nothing " +
      "asks him for an inventory again."
  );
}

main().catch((err) => {
  console.error("seed-registers failed:", err);
  process.exitCode = 1;
});
