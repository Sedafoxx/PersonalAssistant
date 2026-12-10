// THE ANOMALY DETECTOR'S OWN SEMANTICS, PINNED — with the four drifts the original project demonstrates.
//
// He asked whether github.com/minogin/ai-anomaly-detector can make development of Nova more robust, because the evals
// are end-to-end only. The port lives in src/lib/anomaly.ts; this file is its test, and it deliberately reproduces the
// ORIGINAL'S examples so the two cannot quietly disagree:
//
//   1.1  `feedback` became `**feedback**`   → the parser falls back to another branch
//   1.2  a JSON field got nested            → same type, different schema
//   1.3  a branch disappeared               → a step is never visited again
//   and the routing measure: 30/30/40 → 60/20/20 is 30% of traffic that now ends somewhere else.
//
// Both directions are pinned: it must catch each drift, and it must stay SILENT on the cases where firing would be
// noise (too few samples, an identical corpus, a set change reported once and not twice).
//
// Run: npm run anomaly:test

import {
  buildProfile,
  classifyOutput,
  compareProfiles,
  formatReport,
  jsonSchema,
  routingDrift,
  schemaOf,
  type Checkpoint,
  type Finding,
  type OutputForm,
} from "../src/lib/anomaly";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const cp = (step: string, form: OutputForm, next: string, schema: string | null = null, ok = true): Checkpoint => ({
  step,
  form,
  schema,
  next,
  ok,
  example: step,
});

const kinds = (findings: Finding[], kind: string, step?: string): Finding[] =>
  findings.filter((f) => f.kind === kind && (!step || f.step === step));

function main(): void {
  // --- 1. classification: structural only ----------------------------------------
  const forms: [string, OutputForm][] = [
    ["support", "STRING"],
    ["**feedback**", "MARKDOWN"],
    ["# Report", "MARKDOWN"],
    ["- item", "MARKDOWN"],
    ['{"riskLevel":"HIGH"}', "JSON_OBJECT"],
    ['[{"id":1}]', "JSON_ARRAY"],
    [JSON.stringify(JSON.stringify({ a: 1 })), "QUOTED_JSON_OBJECT"],
    ['"42"', "QUOTED_STRING"],
    ["42", "INTEGER"],
    ["0.95", "DECIMAL"],
    ["<p>text</p>", "HTML"],
    ["", "EMPTY"],
    ["⚠️ Nicht durch einen Tool-Call belegt", "ERROR"],
  ];
  const wrong = forms.filter(([text, expected]) => classifyOutput(text) !== expected);
  check(
    "1a. every form is classified as the original's taxonomy says",
    wrong.length === 0,
    wrong.length ? wrong.map(([t, e]) => `"${t}" ≠ ${e} (got ${classifyOutput(t)})`).join(" | ") : `${forms.length} forms`
  );

  // --- 2. schemas: a field added, removed, renamed or nested --------------------
  const a = jsonSchema({ status: "ok", count: 3 });
  const nested = jsonSchema({ result: { status: "ok", count: 3 } });
  check("2a. a flat object keeps its fields and types", a === "{count:number,status:string}", a);
  check("2b. nesting it is a DIFFERENT schema", a !== nested && nested.startsWith("{result:"), nested);
  const quotedObject = JSON.stringify(JSON.stringify({ status: "ok" }));
  check(
    "2c. schemaOf reads the quoted form too (the exact 1.1/1.2 combination)",
    schemaOf(quotedObject) === "{status:string}",
    schemaOf(quotedObject) ?? "(null)"
  );
  check("2d. a bare word has no schema to compare", schemaOf("support") === null, "null");

  // --- 3. DEMO 1.1: `feedback` became `**feedback**` ------------------------------
  const base11: Checkpoint[] = [];
  for (let i = 0; i < 6; i++) base11.push(cp("classify-query", "STRING", i % 2 ? "feedback" : "support"));
  const drift11 = [...base11.slice(0, 3), cp("classify-query", "MARKDOWN", "support"), cp("classify-query", "MARKDOWN", "support"), cp("classify-query", "MARKDOWN", "support")];
  const r11 = compareProfiles(buildProfile("1.1", drift11), buildProfile("1.0", base11));
  check(
    "3a. a bare word turning into markdown is a HIGH 'output form changed'",
    kinds(r11, "output form changed", "classify-query").length === 1,
    kinds(r11, "output form changed", "classify-query")[0]?.shown?.map((s) => `${s.label}: ${s.value}`).join(" → ") ?? "NOT FOUND"
  );
  check(
    "3b. …and one step producing two forms is reported as inconsistent",
    kinds(r11, "inconsistent output forms", "classify-query").length === 1,
    kinds(r11, "inconsistent output forms", "classify-query")[0]?.detail ?? "NOT FOUND"
  );

  // --- 4. DEMO 1.2: a JSON field got nested --------------------------------------
  const flat = "{count:number,status:string}";
  const wrapped = "{result:{count:number,status:string}}";
  const base12 = Array.from({ length: 4 }, () => cp("extract", "JSON_OBJECT", "(end)", flat));
  const drift12 = Array.from({ length: 4 }, () => cp("extract", "JSON_OBJECT", "(end)", wrapped));
  const r12 = compareProfiles(buildProfile("1.2", drift12), buildProfile("1.1b", base12));
  check(
    "4a. same form, different schema is a HIGH 'json schema changed'",
    kinds(r12, "json schema changed", "extract").length === 1,
    kinds(r12, "json schema changed", "extract")[0]?.detail ?? "NOT FOUND"
  );
  check("4b. …and the form itself is NOT reported (it did not change)", kinds(r12, "output form changed").length === 0, "silent");

  // --- 5. DEMO 1.3: a branch silently disappeared --------------------------------
  const base13 = [
    ...Array.from({ length: 3 }, () => cp("router", "STRING", "support")),
    ...Array.from({ length: 3 }, () => cp("router", "STRING", "feedback")),
    // The escalated branch ROUTED FROM router, and is its own step — that is the branch that vanishes.
    ...Array.from({ length: 3 }, () => cp("router", "STRING", "escalate")),
    ...Array.from({ length: 3 }, () => cp("escalate", "JSON_OBJECT", "(end)", "{ticket:string}")),
  ];
  const drift13 = [
    ...Array.from({ length: 3 }, () => cp("router", "STRING", "support")),
    ...Array.from({ length: 3 }, () => cp("router", "STRING", "feedback")),
  ];
  const r13 = compareProfiles(buildProfile("1.3", drift13), buildProfile("1.2b", base13));
  check(
    "5a. a step that is never visited again is MID 'step missing'",
    kinds(r13, "step missing", "escalate").length === 1,
    kinds(r13, "step missing", "escalate")[0]?.detail ?? "NOT FOUND"
  );
  check(
    "5b. …and its targets count as MID 'transitions changed'",
    kinds(r13, "transitions changed", "router").length === 1,
    kinds(r13, "transitions changed", "router")[0]?.detail ?? "NOT FOUND"
  );

  // --- 6. the routing measure, exactly as documented ------------------------------
  check(
    "6a. 30/30/40 → 60/20/20 is 30%",
    Math.abs(routingDrift({ a: 3, b: 3, c: 4 }, { a: 6, b: 2, c: 2 }) - 0.3) < 1e-9,
    String(routingDrift({ a: 3, b: 3, c: 4 }, { a: 6, b: 2, c: 2 }))
  );
  const shift = (a: number, b: number, c: number): Checkpoint[] => [
    ...Array.from({ length: a }, () => cp("router", "STRING", "x")),
    ...Array.from({ length: b }, () => cp("router", "STRING", "y")),
    ...Array.from({ length: c }, () => cp("router", "STRING", "z")),
  ];
  const rDist = compareProfiles(buildProfile("d2", shift(6, 2, 2)), buildProfile("d1", shift(3, 3, 4)));
  check(
    "6b. …and that fires as MID 'routing distribution changed'",
    kinds(rDist, "routing distribution changed", "router").length === 1,
    kinds(rDist, "routing distribution changed", "router")[0]?.detail ?? "NOT FOUND"
  );
  const rFew = compareProfiles(buildProfile("f2", shift(2, 0, 0)), buildProfile("f1", shift(0, 2, 0)));
  check(
    "6c. but two samples per version stay SILENT (a threshold on noise is a lie)",
    kinds(rFew, "routing distribution changed").length === 0,
    "below routingMinSamples"
  );
  const rSame = compareProfiles(buildProfile("s2", shift(3, 3, 4)), buildProfile("s1", shift(3, 3, 4)));
  check(
    "6d. an unchanged corpus reports nothing at all",
    rSame.length === 0,
    rSame.map((f) => f.kind).join(", ") || "no findings"
  );

  // --- 7. one change is reported once --------------------------------------------
  // A target appears/disappears → "transitions changed", and NOT also a distribution change.
  const rSet = compareProfiles(
    buildProfile("x2", [...shift(3, 3, 0), ...Array.from({ length: 2 }, () => cp("router", "STRING", "new"))]),
    buildProfile("x1", shift(3, 3, 4))
  );
  check(
    "7a. a target appearing is reported as transitions changed, NOT also as a distribution shift",
    kinds(rSet, "transitions changed", "router").length === 1 &&
      kinds(rSet, "routing distribution changed", "router").length === 0,
    rSet.map((f) => f.kind).join(", ")
  );

  // --- 8. the report is readable --------------------------------------------------
  const report = formatReport(buildProfile("1.1", drift11), buildProfile("1.0", base11), r11);
  check(
    "8a. the report names the step, both forms and the severity",
    /anomaly report: 1\.1 against 1\.0/.test(report) && /\[HIGH\] output form changed at 'classify-query'/.test(report) && /STRING/.test(report) && /MARKDOWN/.test(report),
    report.split("\n").find((l) => l.startsWith("[HIGH]")) ?? report.slice(0, 80)
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
