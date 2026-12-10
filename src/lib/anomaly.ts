// ANOMALY DETECTION OVER THE TURN'S INTERMEDIATE STEPS (2026-12-04).
//
// WHY THIS EXISTS. He put it best: "we rely a lot on evals which is just end to end testing. we can implement the ai
// anomaly detections to monitor intermediate steps." He is right about the gap: an eval runs eight sentences and
// judges the answer, so a change that makes a tool return markdown instead of a bare word — or silently drops the
// branch that used to run — shows up as one red case at best, and as "she seems off" at worst. Today's own bugs are
// the proof: "eingetragen" satisfied by the wrong tool family, a plan that resurrected a dropped week row, a block
// naming a streak thrown away even when it had a time. Each was an INTERMEDIATE step changing, and nothing watched it.
//
// WHAT IT IS PORTED FROM. The model is github.com/minogin/ai-anomaly-detector (Kotlin/JVM, 0.3.x): record a
// checkpoint after each model/tool call — output form, JSON schema, where the code went next — and diff two recorded
// versions, reporting structural and routing drift with severities. That project cannot be imported here (JVM vs
// Next.js), so this is the same analysis in TypeScript, over the ledger Nova already keeps:
//
//   step      = the tool/step NAME (create_item, plan_day, llm_call, …)
//   output    = the tool's result string, classified structurally (never semantically — see "What it is not")
//   routing   = the next step of the same turn (from turn_id ordering), or "(end)"
//   version   = the behaviour hash of the code that produced the checkpoints, or an explicit label
//
// FAITHFUL TO THE ORIGINAL'S EDGES, on purpose: form/schema changes are yes/no (HIGH), routing needs a threshold and
// is SKIPPED below the minimum sample count (a threshold on three samples is noise dressed as a finding), target
// SET changes are reported as "transitions changed" and never also as a distribution change (one change, reported
// once), and it says what CHANGED, not whether it is worse.

export type Severity = "HIGH" | "MID" | "LOW";

export type OutputForm =
  | "JSON_OBJECT"
  | "JSON_ARRAY"
  | "INTEGER"
  | "DECIMAL"
  | "STRING"
  | "MARKDOWN"
  | "HTML"
  | "QUOTED_JSON_OBJECT"
  | "QUOTED_JSON_ARRAY"
  | "QUOTED_STRING"
  | "EMPTY"
  | "ERROR";

/**
 * WHAT SHAPE IS THIS OUTPUT? Structural only.
 *
 * The failure this class exists for (from the original's incident list): a classifier that answered `feedback` starts
 * answering `**feedback**`, the parser does not recognise the bold form, and the code quietly falls back to another
 * branch. The output still LOOKS reasonable to a human; the structure changed. Nothing here reads meaning.
 */
export function classifyOutput(raw: string | null | undefined): OutputForm {
  const text = (raw ?? "").trim();
  if (!text) return "EMPTY";
  if (/^(error|failed|fehlgeschlagen)\b/i.test(text) || text.startsWith("⚠️")) return "ERROR";

  const quoted = /^"(?:[^"\\]|\\.)*"$/.test(text) || /^'(?:[^'\\]|\\.)*'$/.test(text);
  if (quoted) {
    const inner = text.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    const innerTrim = inner.trim();
    if (/^\{[\s\S]*\}$/.test(innerTrim)) return "QUOTED_JSON_OBJECT";
    if (/^\[[\s\S]*\]$/.test(innerTrim)) return "QUOTED_JSON_ARRAY";
    return "QUOTED_STRING";
  }
  if (/^\{[\s\S]*\}$/.test(text)) {
    try {
      JSON.parse(text);
      return "JSON_OBJECT";
    } catch {
      /* not JSON: fall through to text forms */
    }
  }
  if (/^\[[\s\S]*\]$/.test(text)) {
    try {
      JSON.parse(text);
      return "JSON_ARRAY";
    } catch {
      /* same */
    }
  }
  if (/^-?\d+$/.test(text)) return "INTEGER";
  if (/^-?\d+\.\d+([eE][+-]?\d+)?$/.test(text) || /^-?\d+[eE][+-]?\d+$/.test(text)) return "DECIMAL";
  // A bare word is a STRING; formatting around it is what the original's parser could not survive.
  const firstLine = text.split("\n")[0];
  if (/^(#{1,6}\s|[-*+]\s|>\s|\d+\.\s)/.test(firstLine) || /\*\*|__|`/.test(text)) return "MARKDOWN";
  if (/^<([a-z]+)(\s|>|\/)/i.test(text)) return "HTML";
  return "STRING";
}

/**
 * THE FIELDS AND THEIR TYPES, RECURSIVELY — so `{"status":"ok"}` and `{"result":{"status":"ok"}}` differ, and so a
 * renamed field is a finding rather than an identical-looking object.
 */
export function jsonSchema(value: unknown, depth = 0): string {
  if (depth > 4) return "…";
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.length ? jsonSchema(value[0], depth + 1) : ""}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${jsonSchema(v, depth + 1)}`)
      .join(",")}}`;
  }
  return typeof value;
}

/** The schema of an output, when it is a JSON object/array; otherwise null (there are no fields to compare). */
export function schemaOf(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  const form = classifyOutput(text);
  const inner =
    form === "QUOTED_JSON_OBJECT" || form === "QUOTED_JSON_ARRAY" ? text.slice(1, -1).replace(/\\"/g, '"') : text;
  if (form !== "JSON_OBJECT" && form !== "JSON_ARRAY" && form !== "QUOTED_JSON_OBJECT" && form !== "QUOTED_JSON_ARRAY") {
    return null;
  }
  try {
    return jsonSchema(JSON.parse(inner));
  } catch {
    return null;
  }
}

/** One recorded intermediate step. `next` is where the workflow went afterwards — "(end)" for the last step. */
export interface Checkpoint {
  step: string;
  form: OutputForm;
  schema: string | null;
  next: string;
  ok: boolean;
  /** The first output of this form, cut short, for the report's "e.g." column. */
  example?: string;
}

export interface StepProfile {
  total: number;
  failed: number;
  forms: Partial<Record<OutputForm, number>>;
  schemas: Record<string, number>;
  examples: Partial<Record<OutputForm, string>>;
}

export interface Profile {
  version: string;
  /** When the corpus was recorded, so a report can say what it is talking about. */
  recordedAt: string;
  steps: Record<string, StepProfile>;
  /** step → target → count. Empty for a step that always ends the turn. */
  transitions: Record<string, Record<string, number>>;
}

export interface AnalyzerConfig {
  /** Share of traffic that may change destination before routing is reported (0..1). */
  routingThreshold: number;
  /** Below this many routings per version, proportions are noise — the check is skipped. */
  routingMinSamples: number;
  /** With many targets each carries a small share, so the measure stays small even for real change. */
  routingMaxTargets: number;
  includeExamples: boolean;
}

export const DEFAULT_CONFIG: AnalyzerConfig = {
  routingThreshold: 0.25,
  routingMinSamples: 5,
  routingMaxTargets: 10,
  includeExamples: true,
};

const EXAMPLE_CHARS = 60;

export function buildProfile(version: string, checkpoints: Checkpoint[], recordedAt = new Date().toISOString()): Profile {
  const steps: Record<string, StepProfile> = {};
  const transitions: Record<string, Record<string, number>> = {};
  for (const cp of checkpoints) {
    if (!cp.step) continue;
    const step = (steps[cp.step] ??= { total: 0, failed: 0, forms: {}, schemas: {}, examples: {} });
    step.total++;
    if (!cp.ok) step.failed++;
    step.forms[cp.form] = (step.forms[cp.form] ?? 0) + 1;
    if (cp.schema) step.schemas[cp.schema] = (step.schemas[cp.schema] ?? 0) + 1;
    if (!step.examples[cp.form] && cp.example) step.examples[cp.form] = cp.example.slice(0, EXAMPLE_CHARS);
    const target = cp.next || "(end)";
    const row = (transitions[cp.step] ??= {});
    row[target] = (row[target] ?? 0) + 1;
  }
  return { version, recordedAt, steps, transitions };
}

export interface Finding {
  severity: Severity;
  kind:
    | "output form changed"
    | "inconsistent output forms"
    | "json schema changed"
    | "transitions changed"
    | "step missing"
    | "new step"
    | "routing distribution changed";
  step: string;
  detail: string;
  /** "reference → current", e.g. { reference: "STRING", current: "STRING, MARKDOWN" }. */
  shown?: { label: string; value: string }[];
}

/** The share of routings that now end somewhere else: sum of |share difference| / 2. 0 = identical, 1 = all moved. */
export function routingDrift(reference: Record<string, number>, current: Record<string, number>): number {
  const targets = new Set([...Object.keys(reference), ...Object.keys(current)]);
  const sum = (row: Record<string, number>): number => Object.values(row).reduce((a, b) => a + b, 0);
  const refTotal = sum(reference);
  const curTotal = sum(current);
  if (!refTotal || !curTotal) return 0;
  let delta = 0;
  for (const t of targets) {
    delta += Math.abs((reference[t] ?? 0) / refTotal - (current[t] ?? 0) / curTotal);
  }
  return delta / 2;
}

/**
 * Compare a recorded version against a reference. Ordering is deliberate: the HIGH findings first, because a changed
 * output form is what breaks the code downstream, and a reader should not have to scroll past routing noise to see it.
 */
export function compareProfiles(
  current: Profile,
  reference: Profile,
  config: Partial<AnalyzerConfig> = {}
): Finding[] {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const findings: Finding[] = [];
  const share = (row: Record<string, number> | undefined): string => {
    const entries = Object.entries(row ?? {});
    const total = entries.reduce((a, [, n]) => a + n, 0);
    if (!total) return "";
    return entries
      .sort(([, a], [, b]) => b - a)
      .map(([t, n]) => `${t} ${Math.round((n / total) * 100)}%`)
      .join(", ");
  };

  for (const [step, ref] of Object.entries(reference.steps)) {
    const cur = current.steps[step];
    if (!cur) {
      findings.push({
        severity: "MID",
        kind: "step missing",
        step,
        detail: `visited ${ref.total}× in ${reference.version}, never in ${current.version} — a branch that used to run is gone`,
      });
      continue;
    }

    // 1. in-version inconsistency (HIGH): one step, several forms — the parser cannot be right for all of them.
    const curForms = Object.keys(cur.forms) as OutputForm[];
    const refForms = Object.keys(ref.forms) as OutputForm[];
    if (curForms.length > 1) {
      findings.push({
        severity: "HIGH",
        kind: "inconsistent output forms",
        step,
        detail: `${curForms.join(", ")} within ${current.version}: ${share(cur.forms as Record<string, number>)}`,
      });
    }

    // 2. the form itself changed (HIGH).
    const formChanged = curForms.filter((f) => !refForms.includes(f)).length > 0 ||
      refForms.filter((f) => !curForms.includes(f)).length > 0;
    if (formChanged) {
      const examples = cfg.includeExamples
        ? `  ${refForms.map((f) => `e.g. ${ref.examples[f] ?? ""}`).join(" | ")} → ${
            curForms.map((f) => `e.g. ${cur.examples[f] ?? ""}`).join(" | ")
          }`
        : "";
      findings.push({
        severity: "HIGH",
        kind: "output form changed",
        step,
        detail: examples,
        shown: [
          { label: "Reference", value: `${refForms.join(", ")}` },
          { label: "Current", value: `${curForms.join(", ")}` },
        ],
      });
    }

    // 3. same form, different shape (HIGH) — a field added, removed, renamed or nested.
    const refSchemas = Object.keys(ref.schemas);
    const curSchemas = Object.keys(cur.schemas);
    const schemaAdded = curSchemas.filter((s) => !refSchemas.includes(s));
    if (refSchemas.length && schemaAdded.length) {
      const missing = refSchemas.filter((s) => !curSchemas.includes(s));
      findings.push({
        severity: "HIGH",
        kind: "json schema changed",
        step,
        detail: [
          missing.length ? `no longer produced: ${missing.join(" | ")}` : "",
          schemaAdded.length ? `now also produced: ${schemaAdded.join(" | ")}` : "",
        ]
          .filter(Boolean)
          .join("; "),
      });
    }

    // 4. routing: SET changes first (no threshold), then the distribution — never both for one change.
    const refTargets = Object.keys(reference.transitions[step] ?? {});
    const curTargets = Object.keys(current.transitions[step] ?? {});
    const added = curTargets.filter((t) => !refTargets.includes(t));
    const removed = refTargets.filter((t) => !curTargets.includes(t));
    if (added.length || removed.length) {
      findings.push({
        severity: "MID",
        kind: "transitions changed",
        step,
        detail: [removed.length ? `no longer goes to: ${removed.join(", ")}` : "", added.length ? `now also goes to: ${added.join(", ")}` : ""]
          .filter(Boolean)
          .join("; "),
        shown: [
          { label: "Reference", value: share(reference.transitions[step]) },
          { label: "Current", value: share(current.transitions[step]) },
        ],
      });
    } else if (refTargets.length <= cfg.routingMaxTargets && refTargets.length > 1) {
      const refTotal = Object.values(reference.transitions[step] ?? {}).reduce((a, b) => a + b, 0);
      const curTotal = Object.values(current.transitions[step] ?? {}).reduce((a, b) => a + b, 0);
      if (refTotal >= cfg.routingMinSamples && curTotal >= cfg.routingMinSamples) {
        const drift = routingDrift(reference.transitions[step], current.transitions[step]);
        if (drift >= cfg.routingThreshold) {
          findings.push({
            severity: "MID",
            kind: "routing distribution changed",
            step,
            detail: `${Math.round(drift * 100)}% of routings now end somewhere else (threshold ${Math.round(
              cfg.routingThreshold * 100
            )}%, ${refTotal}/${curTotal} samples)`,
            shown: [
              { label: "Reference", value: share(reference.transitions[step]) },
              { label: "Current", value: share(current.transitions[step]) },
            ],
          });
        }
      }
    }
  }

  for (const step of Object.keys(current.steps)) {
    if (!reference.steps[step]) {
      findings.push({
        severity: "LOW",
        kind: "new step",
        step,
        detail: `not present in ${reference.version} (${current.steps[step].total}× in ${current.version})`,
      });
    }
  }

  const order: Record<Severity, number> = { HIGH: 0, MID: 1, LOW: 2 };
  return findings.sort((a, b) => order[a.severity] - order[b.severity] || a.step.localeCompare(b.step));
}

/** The report as text — the same shape as the original's CLI output, so it reads the same way in a terminal. */
export function formatReport(current: Profile, reference: Profile, findings: Finding[]): string {
  const lines: string[] = [];
  lines.push(`anomaly report: ${current.version} against ${reference.version}`);
  lines.push(
    `  current:   ${Object.keys(current.steps).length} step(s), recorded ${current.recordedAt.slice(0, 16).replace("T", " ")}`
  );
  lines.push(
    `  reference: ${Object.keys(reference.steps).length} step(s), recorded ${reference.recordedAt
      .slice(0, 16)
      .replace("T", " ")}`
  );
  lines.push("");
  if (!findings.length) {
    lines.push("no structural or routing drift found.");
    return lines.join("\n");
  }
  const counts = { HIGH: 0, MID: 0, LOW: 0 } as Record<Severity, number>;
  for (const f of findings) counts[f.severity]++;
  lines.push(`${findings.length} finding(s): ${counts.HIGH} HIGH, ${counts.MID} MID, ${counts.LOW} LOW`);
  for (const f of findings) {
    lines.push(`[${f.severity}] ${f.kind} at '${f.step}'`);
    for (const s of f.shown ?? []) lines.push(`  ${s.label}: ${s.value}`);
    if (f.detail) lines.push(`  ${f.detail}`);
  }
  return lines.join("\n");
}
