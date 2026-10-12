// Throwaway runner: put the streak rows from days that are over to bed, using the REAL function the plan
// now calls — so what is fixed here is exactly what will happen from now on.
//
// Run: node --env-file=.env.local --import tsx scripts/_sweep-stale-day-tasks.ts [YYYY-MM-DD]
import { localDay, sweepStaleHabitTodos } from "../src/lib/day";

async function main(): Promise<void> {
  const day = process.argv[2] ?? localDay();
  console.log(`sweeping streak rows from days before ${day} …`);
  const { archived } = await sweepStaleHabitTodos(day);
  console.log(`\n${archived.length} row(s) archived:`);
  for (const t of archived) console.log(`  - ${t}`);
}

void main();
