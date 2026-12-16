// THE WEEKLY ISSUE'S RULES, ASSERTED (2026-12-13).
//
// What must never be left to the model: which links are the same story, which story gets to be the lead, what
// happens when the JSON is junk or points at a story that does not exist, and where the shelf ends. All pure —
// no model call, no database — so it belongs in the cheap tier.
//
// The two failures this suite is built around, both seen in the radar's first days:
//   · the same news from three outlets counted as three items (a link list, not a magazine);
//   · a reply that looks like JSON but is not an issue (half a magazine written into the table).
import {
  clipProse,
  groundedIn,
  looksPaywalled,
  groupStories,
  issueWindow,
  normalizeExtras,
  parseIssueReply,
  renderStories,
  splitIssues,
  storyOverlap,
  toParagraphs,
} from "../src/lib/role-issue";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? `  (${detail})` : ""}`);
  }
}

interface Row {
  day: string;
  rank: number;
  title: string;
  url: string;
  outlet: string | null;
  published_at: string | null;
  why: string;
  tag: string | null;
  score: number;
}

function row(title: string, outlet: string, score = 4, why = "Betrifft deine Rolle: pruefen."): Row {
  return {
    day: "2026-12-08",
    rank: 1,
    title,
    url: `https://${outlet}/a`,
    outlet,
    published_at: "2026-12-08",
    why,
    tag: "register",
    score,
  };
}

// Long enough to clear the 400-character floor the live run forced (his report: "die artikel sind schon viel zu
// kurz also ich lerne praktisch nix daraus"): a lead now has to carry facts, consequence and next step.
const LEAD_BODY =
  "Ab dem zweiten Dezember gelten die neuen Pflichten auch fuer Systeme, die schon laufen. Das betrifft zum " +
  "Beispiel Empfehlungssysteme, die seit zwei Jahren im Einsatz sind, und jede Schnittstelle, die Texte " +
  "generiert. Fuer dich heisst das: die Kennzeichnung muss fuer Nutzer sichtbar sein, die Nachweise muessen " +
  "auffindbar bleiben, und die Verantwortung liegt bei dem Team, das das System betreibt. In dieser Woche " +
  "solltest du eine Liste der Systeme anlegen, die Texte oder Bilder erzeugen, und mit der Rechtsabteilung " +
  "klaeren, welche Nachweise in welcher Form aufbewahrt werden muessen.";

console.log("storyOverlap — the same news from two houses");
check("identical headlines are 1", storyOverlap("EU AI Act Pflichten ab August", "EU AI Act Pflichten ab August") === 1);
check(
  "a reworded headline of the same story overlaps strongly",
  storyOverlap("EU AI Act: Pflichten gelten ab August für Unternehmen", "Ab August gelten die EU AI Act Pflichten") > 0.45
);
check("unrelated headlines do not overlap", storyOverlap("Tennis drills for beginners", "EU AI Act Pflichten ab August") < 0.2);

console.log("\ngroupStories — stories, not links");
const grouped = groupStories([
  row("EU AI Act: Pflichten gelten ab August für Unternehmen", "heise.de", 5),
  row("Ab August gelten die EU AI Act Pflichten", "euractiv.com", 4),
  row("AI strategy: proprietary intelligence rivals cannot rent", "cio.com", 4),
]);
check("three links become two stories", grouped.length === 2);
check("the corroborating outlet is a source of the same story", grouped.find((s) => s.title.includes("Pflichten"))?.sources.length === 2);
check("the highest score decides the headline", grouped[0].score === 5 && grouped[0].title.includes("Pflichten"));
check("a single-source story is kept", grouped.some((s) => s.title.includes("proprietary")));

const sameScore = groupStories([
  row("Eine Geschichte aus einem Haus", "a.de", 4),
  row("Eine andere Geschichte ohne Bezug", "b.de", 4),
  row("Die dritte Meldung der Woche", "c.de", 4),
]);
check("equal scores keep their order rather than shuffling", sameScore.map((s) => s.title)[0].includes("Eine Geschichte"));
check("the same URL cannot appear twice as two sources", (() => {
  const a = row("Titel mit genug Worten", "x.de");
  const b = { ...a, title: "Titel mit genug anderen Worten hier" };
  const g = groupStories([a, b]);
  return g[0].sources.length === 1;
})());

console.log("\nrenderStories — the model sees numbers, never URLs");
const rendered = renderStories(grouped);
check("every story is numbered from 1", rendered.split("\n").some((l) => l.startsWith("1. ")) && rendered.split("\n").some((l) => l.startsWith("2. ")));
check("the outlet and date are in the block", rendered.includes("heise.de") && rendered.includes("2026-12-08"));
check("the radar's own reason travels with it", rendered.includes("Warum es im Radar stand"));
// THE EXCERPT (2026-12-13, his report: "die artikel sind schon viel zu kurz"): the writer must get the article,
// not only its headline — and must be told plainly when there is none, so it writes shorter instead of guessing.
const withExcerpt = renderStories(grouped, ["Ein langer Artikeltext mit Zahlen und Fristen.", null]);
check("the article excerpt reaches the writer", withExcerpt.includes("Ein langer Artikeltext mit Zahlen und Fristen."));
check("a missing excerpt is named, not silent", withExcerpt.includes("Auszug: nicht lesbar"));

console.log("\nparseIssueReply — a reply that looks like JSON is not an issue");
const good = JSON.stringify({
  title: "Was diese Woche wirklich gilt",
  dek: "Eine Woche, in der die Pflichten konkret wurden.",
  lead: { i: 1, headline: "Der Aufmacher", body: LEAD_BODY },
  sections: [{ name: "Regulierung", items: [{ i: 2, headline: "Kurz", body: "Zwei Saetze, die reichen." }] }],
  closing: "Naechste Woche: die Nachweise.",
  greeting: "Du warst diese Woche nah an dem Thema, das jetzt gilt.",
});
const parsed = parseIssueReply(`Hier das Heft: ${good}`, 3);
check("a good reply parses", parsed !== null && parsed.title === "Was diese Woche wirklich gilt");
check("the lead keeps its index", parsed?.lead.i === 1);
check("a section keeps its short piece", parsed?.sections[0]?.items[0]?.i === 2);
check("the greeting survives", parsed?.greeting?.startsWith("Du warst") === true);

// THE PARAGRAPH BREAKS (2026-12-13): a 1,382-character lead came out of the database with zero line breaks,
// because `clip()` collapsed all whitespace. These two keep it from happening again — and from being printed as
// one wall when the model sends none.
check("clipProse keeps a paragraph break", clipProse("Erster Absatz.\n\nZweiter Absatz.") === "Erster Absatz.\n\nZweiter Absatz.");
check("clipProse collapses spaces but not line breaks", clipProse("A  b\n\n\n\nC") === "A b\n\nC");
check("toParagraphs leaves an existing structure alone", toParagraphs("A.\n\nB.") === "A.\n\nB.");
const wall =
  "Der erste Satz beschreibt den Sachverhalt ausführlich und mit Zahlen aus dem Artikel. Der zweite Satz nennt " +
  "die Frist und die Folge für das Unternehmen. Der dritte Satz sagt, was diese Woche konkret zu tun ist. Der " +
  "vierte Satz ordnet das für die eigene Rolle ein. Der fünfte Satz beschreibt das Risiko im Betrieb. Der sechste " +
  "Satz schliesst den Gedanken ab.";
check("a wall of six sentences becomes two paragraphs", toParagraphs(wall, 2).split("\n\n").length === 2);
check("…and three by default", toParagraphs(wall).split("\n\n").length === 3);
check("a short block stays one block", toParagraphs("Kurz und gut.") === "Kurz und gut.");

// PAYWALLS ANNOUNCE THEMSELVES (2026-12-13, measured: heise.de gave text for 0 of 2 probed items because both
// were premium). A labelled item may be a note; it may never be the cover story.
check("heise+ is a paywall", looksPaywalled("heise+ | Sechs Dateimanager im Test"));
check("a heise shop offer is one too", looksPaywalled("heise-Angebot: Jetzt im Abo"));
check("[premium] is a paywall", looksPaywalled("Zertrampelte Nachtblumen im Musikverein [premium]"));
check("(premium) too", looksPaywalled("Die Lage im Nahost-Konflikt (premium)"));
check("a normal headline is not", !looksPaywalled("EU AI Act: Was Unternehmen beachten müssen"));
check("heise without the plus is not", !looksPaywalled("heise online: Neue Studie veröffentlicht"));

check("junk returns null", parseIssueReply("kein json", 3) === null);
check(
  "an index that points at no story returns null (no magazine rather than half of one)",
  parseIssueReply(JSON.stringify({ title: "T", lead: { i: 9, headline: "H", body: LEAD_BODY }, sections: [] }), 3) === null
);
check(
  "a lead body under 400 characters returns null (a headline with a sentence is not an article)",
  parseIssueReply(JSON.stringify({ title: "T", lead: { i: 1, headline: "H", body: "zu kurz" }, sections: [] }), 3) === null
);
check(
  "a lead body just under the floor is still refused",
  parseIssueReply(
    JSON.stringify({ title: "T", lead: { i: 1, headline: "H", body: "Ein Satz mit genug Worten, aber ohne die Tiefe, die ein Aufmacher braucht. ".repeat(4).slice(0, 390) }, sections: [] }),
    3
  ) === null
);
check(
  "a section item pointing at the lead is dropped, not duplicated",
  (() => {
    const p = parseIssueReply(
      JSON.stringify({
        title: "T",
        lead: { i: 1, headline: "H", body: LEAD_BODY },
        sections: [{ name: "Regulierung", items: [{ i: 1, headline: "Nochmal", body: "Doppelt." }] }],
      }),
      3
    );
    return (p?.sections.length ?? 0) === 0;
  })()
);
check(
  "a greeting is optional and stays null when the model sends null",
  parseIssueReply(JSON.stringify({ title: "T", lead: { i: 1, headline: "H", body: LEAD_BODY }, sections: [], greeting: null }), 3)
    ?.greeting === null
);
check(
  "at most three sections survive",
  (() => {
    const p = parseIssueReply(
      JSON.stringify({
        title: "T",
        lead: { i: 1, headline: "H", body: LEAD_BODY },
        sections: [2, 3, 2, 3].map((i, n) => ({ name: `R${n}`, items: [{ i, headline: `K${n}`, body: "Text." }] })),
      }),
      3
    );
    return (p?.sections.length ?? 0) <= 3;
  })()
);

// THE EXTRAS (2026-12-16, his ask: "mach dieses magazin länger. probier ein paar mehr dinge aus und soo").
const withExtras = parseIssueReply(
  JSON.stringify({
    title: "T",
    lead: { i: 1, headline: "H", body: LEAD_BODY },
    sections: [{ name: "Regulierung", items: [{ i: 2, headline: "K", body: "Text im Ressort." }] }],
    extras: {
      briefs: [
        { i: 3, headline: "Kurz eins", body: "Ein bis zwei Saetze zu einer Meldung, die sonst nirgends steht." },
        { i: 2, headline: "Schon vergeben", body: "Diese Story steht schon im Ressort und darf nicht doppelt kommen." },
        { i: 9, headline: "Gibt es nicht", body: "Diese Story-Nummer existiert im Heft nicht und faellt raus." },
      ],
      callout: { label: "Zahl der Woche", text: "Rund 40 Prozent der Unternehmen haben noch keine KI-Richtlinie." },
      quote: { text: "Die Pflichten gelten auch für Systeme, die schon laufen.", source: "heise.de" },
      term: {
        name: "Agentic AI",
        text: "Software, die ein Ziel bekommt und die Schritte selbst waehlt, statt nur eine Antwort zu geben.",
      },
      tryThis: "Nimm dir eine halbe Stunde und schreib auf, welche drei Systeme bei euch Texte erzeugen.",
    },
  }),
  3
);
check("extras: a brief keeps its story number and text", withExtras?.extras.briefs.length === 1);
check(
  "extras: a brief pointing at a story already in the issue is dropped",
  !withExtras?.extras.briefs.some((b) => b.i === 2)
);
check("extras: a brief pointing at no story is dropped", !withExtras?.extras.briefs.some((b) => b.i === 9));
check("extras: the callout survives", withExtras?.extras.callout?.label === "Zahl der Woche");
check("extras: the quote survives with its source", withExtras?.extras.quote?.source === "heise.de");
check("extras: the term survives", withExtras?.extras.term?.name === "Agentic AI");
check("extras: tryThis survives", (withExtras?.extras.tryThis ?? "").startsWith("Nimm dir"));
check(
  "extras: a reply without extras has none (no crash, no empty boxes)",
  (() => {
    const p = parseIssueReply(JSON.stringify({ title: "T", lead: { i: 1, headline: "H", body: LEAD_BODY }, sections: [] }), 3);
    return p !== null && p.extras.briefs.length === 0 && p.extras.callout === null && p.extras.quote === null;
  })()
);

// A QUOTE IS VERBATIM OR IT IS NOT THERE (2026-12-16): a model asked for a quote composes a plausible one, so
// the quote is checked against the excerpts we actually handed over.
const EXCERPT_TEXT =
  "Die neuen Pflichten gelten auch für Systeme, die seit zwei Jahren im Einsatz sind, sagte die Aufsichtsbehörde am " +
  "Dienstag. Betroffen sind unter anderem Empfehlungssysteme und jede Schnittstelle, die Texte generiert.";
check(
  "quote: a sentence from the excerpt is grounded",
  groundedIn("Die neuen Pflichten gelten auch für Systeme, die seit zwei Jahren im Einsatz sind", [EXCERPT_TEXT])
);
check(
  "quote: an invented sentence is not",
  !groundedIn("Die Behörde kündigte noch strengere Strafen für alle Anbieter an", [EXCERPT_TEXT])
);
check("quote: an empty excerpt cannot ground anything", !groundedIn("Die neuen Pflichten gelten auch für Systeme", [null]));
check("quote: a short snippet is not enough", !groundedIn("Die neuen Pflichten", [EXCERPT_TEXT]));

// Reading extras back from the database
const back = normalizeExtras({
  briefs: [{ headline: "A", body: "B" }],
  callout: null,
  quote: { text: "C", source: null },
  term: null,
  tryThis: "D",
});
check("normalizeExtras keeps what is there", back?.briefs.length === 1 && back?.quote?.text === "C" && back?.tryThis === "D");
check("normalizeExtras turns junk into an empty module", normalizeExtras({ briefs: "kaputt", callout: 7, term: { name: "x" } })?.callout === null);
check("normalizeExtras of null is null", normalizeExtras(null) === null);

console.log("\nsplitIssues — one issue current, the rest on the shelf");
const issues = [
  { weekStart: "2026-12-07", title: "Diese Woche" },
  { weekStart: "2026-11-30", title: "Letzte Woche" },
  { weekStart: "2026-11-23", title: "Vorletzte" },
];
const split = splitIssues(issues, "2026-12-07");
check("the matching week is current", split.current?.weekStart === "2026-12-07");
check("the others are on the shelf", split.shelf.length === 2);
check("with no match the newest is current", splitIssues(issues, "2026-12-14").current?.weekStart === "2026-12-07");
check("an empty table has no current issue", splitIssues([], "2026-12-07").current === null);
check(
  "the shelf is capped",
  splitIssues(
    Array.from({ length: 20 }, (_, i) => ({ weekStart: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, title: `w${i}` })),
    "2026-12-07"
  ).shelf.length <= 8
);

console.log("\nissueWindow — seven days, Monday to Sunday");
const window = issueWindow("2026-12-09");
check("a Wednesday's issue starts on that Monday", window.from === "2026-12-07");
check("and ends on Sunday", window.to === "2026-12-13");
check("a Monday is its own week start", issueWindow("2026-12-07").from === "2026-12-07");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) {
  console.log("FAILURES ABOVE");
  process.exitCode = 1;
}
