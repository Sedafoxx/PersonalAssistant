// THE DRIFT REPORT'S OWN RULES, pinned (2026-11-09).
//
// A report that cries wolf gets ignored, and a report that stays silent is worse than none — so the rules that decide
// FLAG vs NOTE are checked like any other behaviour. The cases live next to the rules in scripts/drift.ts (they are
// the same file that produces the real report); this wrapper puts them in the cheap tier, where they cost nothing:
// no database, no model call, no network.
//
// Found live on its first run and now pinned: sixteen "tool DISAPPEARED" findings for a week in which he simply used
// the app a third as much. That is what the volume rule exists for (case 7).
//
// Run: node --import tsx scripts/drift-test.ts

import { selftest } from "./drift";

process.exit(selftest());
