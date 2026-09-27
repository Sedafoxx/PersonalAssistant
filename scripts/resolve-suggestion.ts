// Close a change request that is already DONE in the app.
//
// WHY THIS EXISTS (2026-09-27). The suggestions generator reasons from journal evidence and had no
// idea what the app can already do, so it kept proposing things that exist — a weekly goal review,
// a daily-wins summary, a financial tracker. Four of them sat open, and an open list of "ideas" that
// are already built is not a backlog, it is a document that lies about the state of the app. The
// generator now gets a capabilities block (src/lib/suggestions.ts); this closes what it produced
// before that.
//
// It never deletes: the row keeps its title, rationale and acceptance, changes status, and receives
// the reason. Nothing is hidden from the record — only from the backlog.
//
// Run: npm run suggestions:resolve -- --match "goal review" [--status done] [--apply]

import { createServiceClient } from "../src/lib/supabase";

function flag(name: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? "") : "";
}

async function main(): Promise<void> {
  const match = flag("--match");
  const status = flag("--status") || "done";
  const reason = flag("--reason") || "already built in the app";
  const apply = process.argv.includes("--apply");

  if (!match) {
    console.error('usage: --match "<part of the title>" [--status done] [--reason "..."] [--apply]');
    process.exit(1);
  }

  const db = createServiceClient();
  const { data, error } = await db
    .from("suggestions")
    .select("id,title,status,rationale,acceptance")
    .order("created_at", { ascending: false });
  if (error) {
    console.error(`read failed: ${error.message}`);
    process.exit(1);
  }

  const rows = ((data ?? []) as {
    id: string;
    title: string;
    status: string;
    rationale: string | null;
    acceptance: string | null;
  }[]).filter((r) => r.title.toLowerCase().includes(match.toLowerCase()));

  if (!rows.length) {
    console.error(`no suggestion matches "${match}"`);
    process.exit(1);
  }

  for (const row of rows) {
    console.log(`[${row.status}] "${row.title}"`);
    console.log(`  ${row.id}`);
    console.log(`  why it was open: ${(row.rationale ?? "(none)").slice(0, 140)}`);
  }

  if (!apply) {
    console.log(`\nDry run: nothing written. Add --apply to set ${rows.length} row(s) to "${status}".`);
    return;
  }

  for (const row of rows) {
    const note = `${row.rationale ?? ""}\n\n[${new Date().toISOString().slice(0, 10)}] closed: ${reason}`;
    const { error: upErr } = await db
      .from("suggestions")
      .update({ status, rationale: note, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (upErr) {
      console.error(`write failed for ${row.id}: ${upErr.message}`);
      process.exit(1);
    }
  }

  // Read back rather than trusting the update, the same rule as every other write in this project.
  const { data: after } = await db
    .from("suggestions")
    .select("id,status")
    .in("id", rows.map((r) => r.id));
  const changed = (after ?? []).filter((r) => (r as { status: string }).status === status).length;
  console.log(
    changed === rows.length
      ? `\nVerified: ${changed} row(s) are now "${status}" (title, rationale and acceptance kept).`
      : `\nFAILED the read-back: ${changed} of ${rows.length} are "${status}"`
  );
  if (changed !== rows.length) process.exit(1);
}

main().catch((err) => {
  console.error("resolve-suggestion crashed:", err);
  process.exit(1);
});
