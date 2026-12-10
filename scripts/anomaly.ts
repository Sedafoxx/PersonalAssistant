// RECORD WHAT THE TURN'S STEPS DID, AND DIFF TWO VERSIONS OF IT.
//
// The analysis lives in src/lib/anomaly.ts (ported from github.com/minogin/ai-anomaly-detector, see the header there).
// This is the recorder: it turns the ledger into a versioned PROFILE — per step, which output forms and JSON schemas
// occurred, and where the turn went next — and then reports what changed between two profiles.
//
// WHY THE LEDGER AND NOT A NEW FILE PER CALL. The original writes one file per checkpoint under
// `.ai-anomaly-detector/`, because its host app has no trace store. Nova has one: `tool_events`, with the step name,
// ok/duration, the turn it belongs to, and — since today — the output's FORM and SCHEMA under `args.__result`. Using it
// means the profile is a projection of what actually ran, not a second record that can disagree with it.
//
// Run:
//   npm run anomaly                     record the last 7 days, then diff against the stored baseline (if any)
//   npm run anomaly -- --baseline       record the last 7 days AS the baseline
//   npm run anomaly -- --days=30        a longer corpus
//   npm run anomaly -- --reference=2026-12-01   diff against a named profile
//
// A profile is stored under .anomaly/<label>.json. The label defaults to the behaviour hash of the current code, which
// is the same hash the eval guard uses — so "which code produced this corpus" is not a guess.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildProfile,
  compareProfiles,
  formatReport,
  type Checkpoint,
  type OutputForm,
  type Profile,
} from "../src/lib/anomaly";
import { behaviorHash } from "./evals/behavior-files.mjs";
import { createServiceClient } from "../src/lib/supabase";

const DIR = ".anomaly";
const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : fallback;
};
const days = Number(flag("days", "7"));
const asBaseline = argv.includes("--baseline");
const label = flag("label", asBaseline ? "baseline" : behaviorHash());
const referenceArg = flag("reference", asBaseline ? "" : "baseline");

interface EventRow {
  name: string;
  ok: boolean;
  conversation_id: string | null;
  turn_id: string | null;
  created_at: string;
  args: Record<string, unknown> | null;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);

async function main(): Promise<void> {
  const db = createServiceClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await db
    .from("tool_events")
    .select("name,ok,conversation_id,turn_id,created_at,args")
    .gte("created_at", since)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const events = (data ?? []) as EventRow[];

  // A step's output form comes from the two places that record it: tool results carry `args.__result`, model calls
  // carry `args.outputForm`. Rows written before this instrumentation existed have neither, and are COUNTED AS SKIPPED
  // rather than guessed at — an invented form would be a finding about the guess, not about the app.
  const formOf = (e: EventRow): OutputForm | null => {
    const res = e.args?.__result as { form?: string } | undefined;
    if (res?.form) return res.form as OutputForm;
    const out = e.args?.outputForm;
    if (typeof out === "string") return out as OutputForm;
    return null;
  };
  const schemaOfEvent = (e: EventRow): string | null => {
    const res = e.args?.__result as { schema?: string } | undefined;
    return typeof res?.schema === "string" ? res.schema : null;
  };
  const exampleOf = (e: EventRow): string | undefined => {
    const args = e.args ?? {};
    // The FORM is what matters; a short, non-identifying example makes a report readable. Args are inputs, so the
    // example is the step's own name plus its shape — never the model's text, which does not belong in a report.
    const keys = Object.keys(args).filter((k) => k !== "__result").slice(0, 3);
    return clip(`${e.name}(${keys.join(",")})`, 60);
  };

  // Routing: the next step of the SAME turn. `turn_id` is what makes this exact instead of a time-guess.
  const byTurn = new Map<string, EventRow[]>();
  let skipped = 0;
  for (const e of events) {
    if (!formOf(e)) {
      skipped++;
      continue;
    }
    const key = e.turn_id ?? `${e.conversation_id ?? "none"}:${e.created_at.slice(0, 16)}`;
    const list = byTurn.get(key) ?? [];
    list.push(e);
    byTurn.set(key, list);
  }

  const checkpoints: Checkpoint[] = [];
  for (const list of byTurn.values()) {
    // A turn's own ordering is already by created_at; keep the last step pointing at "(end)".
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      checkpoints.push({
        step: e.name,
        form: formOf(e) as OutputForm,
        schema: schemaOfEvent(e),
        next: list[i + 1]?.name ?? "(end)",
        ok: e.ok,
        example: exampleOf(e),
      });
    }
  }

  if (!checkpoints.length) {
    console.log(
      `\nno checkpoints in the last ${days} day(s): ${skipped} event(s) predate the shape instrumentation (2026-12-04).\n` +
        `Run the app (or the cheap tier) once, then try again.`
    );
    return;
  }

  const profile = buildProfile(label, checkpoints);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, `${label}.json`), JSON.stringify(profile, null, 2));

  const steps = Object.entries(profile.steps).sort(([, a], [, b]) => b.total - a.total);
  console.log(
    `\nrecorded ${checkpoints.length} checkpoint(s) from ${events.length} event(s) — ${days} day(s), label "${label}"` +
      (skipped ? `  (${skipped} skipped: no shape)` : "")
  );
  console.log(`${steps.length} step(s) → ${join(DIR, `${label}.json`)}`);
  for (const [step, s] of steps.slice(0, 14)) {
    const forms = Object.entries(s.forms)
      .map(([f, n]) => `${f}×${n}`)
      .join(" ");
    console.log(`  ${String(s.total).padStart(4)}× ${step.padEnd(24)} ${forms}${s.failed ? `  (${s.failed} failed)` : ""}`);
  }
  if (steps.length > 14) console.log(`  … ${steps.length - 14} more`);

  // ---- the comparison -------------------------------------------------------------
  if (asBaseline) {
    console.log(`\nstored as the baseline. The next change can now be diffed against it.`);
    return;
  }

  let reference: Profile | null = null;
  if (referenceArg) {
    const asFile = referenceArg.endsWith(".json") ? referenceArg : join(DIR, `${referenceArg}.json`);
    if (existsSync(asFile)) {
      reference = JSON.parse(readFileSync(asFile, "utf8")) as Profile;
    } else {
      const available = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".json")) : [];
      console.log(
        `\nno reference "${referenceArg}" — nothing to diff against.\n` +
          `  store one with: npm run anomaly -- --baseline` +
          (available.length ? `\n  profiles on disk: ${available.join(", ")}` : "")
      );
      return;
    }
  }

  if (reference) {
    const findings = compareProfiles(profile, reference);
    console.log(`\n${formatReport(profile, reference, findings)}`);
    if (findings.some((f) => f.severity === "HIGH")) {
      console.log(`\nHIGH findings mean an intermediate step changed SHAPE. Treat it like a red eval, not like noise.`);
    }
  }
}

main().catch((err) => {
  console.error("anomaly recorder failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
