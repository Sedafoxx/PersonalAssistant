// THROWAWAY: does the week make a magazine? (2026-12-13)
//
// An issue can only be judged by reading it — the shape is asserted by role-issue-test, but whether the lead is
// the right story and whether the short pieces say something is an editorial judgement. So: build the current
// week's issue against the production model and print it exactly as the tab would render it.
//
// Run against DeepSeek (the production model):
//   node scripts/_run-as-deepseek.mjs node --env-file=.env.local --import tsx scripts/_probe-role-issue.ts
import { getRoleIssue, refreshRoleIssue, weekNews } from "../src/lib/role-issue";

async function main(): Promise<void> {
  const started = Date.now();
  const result = await refreshRoleIssue();
  console.log(
    `\n${result.weekStart}: ${result.itemCount} radar items → ${result.storyCount} stories → ` +
      `${result.sections} section(s), wrote=${result.wrote}, ${((Date.now() - started) / 1000).toFixed(1)}s\n`
  );

  const { current, shelf } = await getRoleIssue();
  if (!current) {
    console.log("no issue to read");
    return;
  }
  console.log(`=== ${current.title}`);
  console.log(`    ${current.dek ?? ""}`);
  if (current.greeting) console.log(`\n[Gruss] ${current.greeting}`);
  console.log(`\n[Aufmacher] ${current.lead.headline}  (${current.lead.outlet ?? "?"}, Bild: ${current.lead.image ? "ja" : "nein"})`);
  console.log(current.lead.body);
  for (const section of current.sections) {
    console.log(`\n[${section.name}]`);
    for (const item of section.items) {
      console.log(`- ${item.headline}  (${item.outlet ?? "?"})`);
      console.log(`  ${item.body}`);
    }
  }
  if (current.closing) console.log(`\n[Schluss] ${current.closing}`);
  console.log(`\nQuellen: ${current.sources.length} · gebaut aus ${current.itemCount} Einträgen · Regal: ${shelf.length}`);

  const week = await weekNews();
  console.log(`\n"diese Woche unterwegs": ${week.length} Zeile(n)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
