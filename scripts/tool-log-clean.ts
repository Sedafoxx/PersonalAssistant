// Clean the tool log of what the HARNESS wrote, not the app.
//
// WHY THIS EXISTS. The tool log is the record of what the APP did — he reads it in Stats, and its
// whole value is that every row means something happened to HIM. On 2026-09-29 the first run of the
// new `plan_day` test left 12 rows in it, because that run called the real tool before the test
// learned to tag its turns. Twelve rows of "the harness tried this" is exactly the noise that makes
// a log not worth reading.
//
// The test now tags every call with its own turn id and removes them again
// (scripts/atomic-writes-test.ts). This script is for the rows that predate that — and for any
// future probe that forgets.
//
// It is a dry run by default; `--apply` deletes. The filters are deliberately narrow so nothing the
// app did can be caught by accident:
//   --name=plan_day       only that tool (repeatable with commas: --name=plan_day,add_day_task)
//   --null-turn           only rows with NO turn id (every real chat turn has one)
//   --contains=atomic-    only rows whose recorded arguments contain that text
//   --before=2026-09-30   only rows strictly older than that day
//   --days=7              the window of the summary (default 7)
//
// Run: npm run log:clean
//      npm run log:clean -- --null-turn --name=plan_day
//      npm run log:clean -- --null-turn --name=plan_day --apply

import { createServiceClient } from "../src/lib/supabase";

const db = createServiceClient();

interface Row {
  id: string;
  name: string;
  ok: boolean;
  args: Record<string, unknown> | null;
  created_at: string;
  turn_id: string | null;
  conversation_id: string | null;
}

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`) || argv.includes(`--${name}=true`);
const param = (name: string): string | null => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

function preview(args: Record<string, unknown> | null): string {
  if (!args) return "";
  return JSON.stringify(args).replace(/\s+/g, " ").slice(0, 150);
}

async function summary(days: number): Promise<void> {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const { data, error } = await db
    .from("tool_events")
    .select("name,ok,turn_id")
    .gte("created_at", since)
    .limit(5000);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { name: string; ok: boolean; turn_id: string | null }[];
  const byName = new Map<string, { n: number; failed: number; noTurn: number }>();
  for (const r of rows) {
    const e = byName.get(r.name) ?? { n: 0, failed: 0, noTurn: 0 };
    e.n++;
    if (!r.ok) e.failed++;
    if (!r.turn_id) e.noTurn++;
    byName.set(r.name, e);
  }
  console.log(`The log, last ${days} day(s): ${rows.length} row(s)`);
  const sorted = [...byName].sort((a, b) => b[1].n - a[1].n);
  for (const [name, e] of sorted) {
    const bits = [`${e.n}`];
    if (e.failed) bits.push(`${e.failed} failed`);
    if (e.noTurn) bits.push(`${e.noTurn} without a turn`);
    console.log(`  ${name.padEnd(26)} ${bits.join(", ")}`);
  }
  if (rows.length >= 5000) console.log("  (capped at 5000 rows — raise the limit if this matters)");
}

async function main(): Promise<void> {
  const days = Number(param("days") ?? 7);
  await summary(days);

  const names = (param("name") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const contains = param("contains");
  const before = param("before");
  const nullTurn = flag("null-turn");
  const apply = flag("apply");

  if (!names.length && !contains && !before && !nullTurn) {
    console.log(
      "\nNo filter given, nothing to do. Narrow it first, for example:\n" +
        "  npm run log:clean -- --null-turn --name=plan_day"
    );
    return;
  }

  let query = db
    .from("tool_events")
    .select("id,name,ok,args,created_at,turn_id,conversation_id")
    .order("created_at", { ascending: true })
    .limit(2000);
  if (names.length === 1) query = query.eq("name", names[0]);
  if (names.length > 1) query = query.in("name", names);
  if (nullTurn) query = query.is("turn_id", null);
  if (before) query = query.lt("created_at", `${before}T00:00:00Z`);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const all = (data ?? []) as Row[];
  const rows = contains
    ? all.filter((r) => (r.args ? JSON.stringify(r.args).includes(contains) : false))
    : all;

  console.log(`\nMatching rows: ${rows.length}${all.length !== rows.length ? ` of ${all.length} fetched` : ""}`);
  for (const r of rows) {
    console.log(
      `  ${r.created_at.slice(0, 16).replace("T", " ")}  ${r.ok ? "ok  " : "FAIL"}  ${r.name}` +
        `${r.turn_id ? "" : "  [no turn]"}  ${preview(r.args)}`
    );
  }
  if (!rows.length) return;
  if (!apply) {
    console.log("\nDry run. Add --apply to delete exactly these rows.");
    return;
  }

  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { error: delError } = await db.from("tool_events").delete().in("id", ids.slice(i, i + 200));
    if (delError) throw new Error(delError.message);
  }
  const { count } = await db.from("tool_events").select("id", { count: "exact", head: true }).in("id", ids);
  console.log(`\nDeleted ${ids.length - (count ?? 0)} row(s); read back: ${count ?? 0} still there`);
  if ((count ?? 0) !== 0) {
    console.log("Not everything went — the log is still holding rows that were meant to go.");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("tool-log-clean failed:", err);
  process.exitCode = 1;
});
