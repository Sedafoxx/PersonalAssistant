// Take Apple Podcasts out of the feed pool.
//
// WHY: the user cannot play them ("the feed shows apple podcasts. remove those, i cannot listen to
// them"). The SOURCE is gone (src/lib/feed-sources.ts — the keyless iTunes search that produced
// them is deleted, and searchPodcasts now returns nothing instead of substituting it), and new
// rows are refused at the write path. That leaves the rows already stored, which is what this does.
//
// It HIDES rather than deletes — status 'hidden' is a state, not a removal, and it is the same
// state a "not for me" produces, so the row, its title and its history stay inspectable and the
// change is reversible with one update. Rows the user has already answered are left alone: a 'done'
// or a 'hidden' row is a record of a decision he made, and rewriting his answer is not cleanup.
//
// Run: npm run feed:apple:retire            (dry run — report only)
//      npm run feed:apple:retire -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { isApplePodcastUrl } from "../src/lib/feed-sources";

const APPLY = process.argv.includes("--apply");

interface Row {
  id: string;
  url: string;
  kind: string;
  platform: string;
  title: string;
  status: string;
}

const line = (s = "") => console.log(`  ${s}`);

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply to write)\n");

  const { data, error } = await db
    .from("feed_items")
    .select("id,url,kind,platform,title,status")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];

  const apple = rows.filter((r) => isApplePodcastUrl(r.url));
  const byStatus = new Map<string, number>();
  for (const r of apple) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);

  line(`${rows.length} item(s) in the pool, ${apple.length} from Apple Podcasts`);
  for (const [status, n] of [...byStatus].sort()) line(`  ${status}: ${n}`);

  // Only untouched rows are hidden. 'done' is an answer, 'hidden' is already hidden.
  const targets = apple.filter((r) => r.status === "new" || r.status === "saved");

  console.log(`\n1. hide the unanswered ones (${targets.length})`);
  let hidden = 0;
  let problems = 0;
  for (const row of targets) {
    line(`[${row.status}] ${row.platform} · ${row.title.slice(0, 62)}`);
    line(`         ${row.url.slice(0, 90)}`);
    if (!APPLY) continue;
    const { error: upErr } = await db
      .from("feed_items")
      .update({ status: "hidden", updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (upErr) {
      line(`  FAILED: ${upErr.message}`);
      problems++;
      continue;
    }
    const { data: after } = await db
      .from("feed_items")
      .select("status,url,title")
      .eq("id", row.id)
      .maybeSingle();
    const a = after as { status?: string; url?: string; title?: string } | null;
    // Only the status may move: the URL is the identity, and a title is what he would recognise.
    const ok = a?.status === "hidden" && a?.url === row.url && a?.title === row.title;
    line(ok ? "  hidden: status=hidden, url and title untouched (verified)" : `  UNEXPECTED: ${JSON.stringify(a)}`);
    if (!ok) problems++;
    else hidden++;
  }

  // The answered rows are reported so "why is Apple still in there" has an answer.
  const left = apple.filter((r) => r.status === "done" || r.status === "hidden");
  if (left.length) {
    console.log(`\n2. left as they are (${left.length}) — already answered, so his answer stands:`);
    for (const r of left) line(`[${r.status}] ${r.title.slice(0, 62)}`);
  }

  console.log("\n3. what stops the next one");
  line("the iTunes source is deleted; searchPodcasts returns no episodes without a Spotify token");
  line("saveCandidates refuses an Apple URL at the write path, and logs the refusal");

  if (!APPLY) {
    console.log(`\nNothing was written. ${targets.length} row(s) would be hidden (never deleted).`);
    return;
  }

  const { count } = await db.from("feed_items").select("id", { count: "exact", head: true });
  console.log(`\nitems after: ${count ?? "?"} (was ${rows.length} — hiding cannot change this)`);
  const ok = (count ?? 0) === rows.length;
  console.log(ok ? "no item was deleted — verified" : "UNEXPECTED: the row count moved");
  console.log(`${hidden} hidden, ${problems} problem(s).`);
  if (!ok || problems) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
