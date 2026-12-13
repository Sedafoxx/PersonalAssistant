// THROWAWAY: what does the role radar actually produce — and WHY those three? (2026-12-12)
//
// The whole feature is the sentence next to each headline, and a sentence can only be judged by reading it.
// Two modes, because the interesting question is not "what was kept" but "what was rejected and at which score":
//   (default)   discover → score → print EVERY scored candidate with its score, then the three that would be kept
//   --persist   the real pipeline (refreshRoleRadar), which writes today's rows and prints the briefing
//
// Run against DeepSeek (the production model) with the helper, because .env.local points at gpt-6-luna and the
// harness fixes for that family live on another branch:
//   node scripts/_run-as-deepseek.mjs "node --env-file=.env.local --import tsx scripts/_probe-role-radar.ts [--persist]"
import {
  ROLE,
  ROLE_QUERIES,
  chooseTop,
  discoverRoleCandidates,
  getRoleRadar,
  refreshRoleRadar,
  scoreRoleCandidates,
} from "../src/lib/role-radar";

function printBriefing(day: string, items: Awaited<ReturnType<typeof getRoleRadar>>["items"], isToday: boolean): void {
  console.log(`\nread back (${day}, isToday=${isToday}):`);
  for (const item of items) {
    console.log(`\n${item.rank}. ${item.title}`);
    console.log(
      `   ${item.outlet ?? "?"}${item.published_at ? ` · ${String(item.published_at).slice(0, 10)}` : ""} · ${item.tag} · ${item.score}/5`
    );
    console.log(`   → ${item.why}`);
    console.log(`   ${item.url}`);
  }
  if (!items.length) console.log("   (nothing kept — every candidate scored below the floor)");
}

async function main(): Promise<void> {
  const persist = process.argv.includes("--persist");
  console.log(`role: ${ROLE}\n`);
  console.log(`queries: ${ROLE_QUERIES.length}`);
  for (const q of ROLE_QUERIES) console.log(`  · ${q}`);
  console.log();

  const started = Date.now();
  const candidates = await discoverRoleCandidates();
  console.log(`discovered: ${candidates.length} candidate(s) in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  const scored = await scoreRoleCandidates(candidates);
  console.log(`scored: ${scored.length}\n`);

  const byScore = [...scored].sort((a, b) => b.score - a.score);
  for (const s of byScore) {
    console.log(`  ${s.score}/5  ${(s.tag ?? "?").padEnd(8)}  ${s.title.replace(/\s+/g, " ").slice(0, 84)}`);
    if (s.score >= 4) console.log(`        → ${s.why}`);
  }
  const chosen = chooseTop(scored);
  console.log(`\nwould keep ${chosen.length}:`);
  for (const c of chosen) console.log(`  · [${c.score}] ${c.title.slice(0, 70)} — ${c.why}`);
  console.log(`\ntotal ${((Date.now() - started) / 1000).toFixed(1)}s`);

  if (persist) {
    const result = await refreshRoleRadar();
    console.log(`\npersisted ${result.stored} row(s) for ${result.day}`);
    const radar = await getRoleRadar(result.day);
    printBriefing(radar.day, radar.items, radar.isToday);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
