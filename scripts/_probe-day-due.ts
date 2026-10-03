// DOES THE TODAY TAB SEE IT NOW? The unit test proves the comparison; this proves the thing he looks at.
// It calls the real getDay() — the same function the tab uses — and prints the three lists it returns.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-day-due.ts

import { getDay } from "../src/lib/day";

async function main() {
  const view = await getDay();
  console.log(`day: ${view.date}   counts: ${JSON.stringify(view.counts)}\n`);

  console.log(`TODAY (planned) — ${view.today.length}`);
  for (const i of view.today) console.log(`   ${i.status.padEnd(8)} ${i.title.slice(0, 50)}`);

  console.log(`\nDUE / OVERDUE (the safety net) — ${view.due.length}`);
  for (const i of view.due) console.log(`   ${String(i.due_date).slice(0, 10)}  ${i.title.slice(0, 50)}`);

  const dueTitles = view.due.map((i) => i.title.toLowerCase());
  console.log(
    `\n"Wohnung aufräumen" visible in due: ${dueTitles.some((t) => t.includes("aufräumen")) ? "YES" : "NO"}` +
      `\n"To-dos in der App durchgehen" visible in due: ${dueTitles.some((t) => t.includes("durchgehen")) ? "YES" : "NO"}`
  );

  console.log(`\nBACKLOG — ${view.backlog.length}`);
  for (const i of view.backlog.slice(0, 6)) console.log(`   ${i.title.slice(0, 50)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
