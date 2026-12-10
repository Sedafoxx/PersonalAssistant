// WHAT HE SAID ABOUT HIS WEEK — the qualitative half of the Stats tab (2026-12-06).
//
// His correction, after seeing the reworked tab: "look at gesundheit 5/7 days etc like the stats of this week. this is
// obviously wrong... and maybe just do qualitative instead of quantitative because not everything can be measured in
// x/7. it is more of a feeling and how i report. review this section please."
//
// He is right, and the data proves it twice:
//   1. The number was WRONG AS A MEASURE: "Gesundheit 5/7" was one goal ("Gesund essen") out of eight live habits —
//      the gym week (3/3), the stretching, the meditation were invisible to the board because the department map
//      matched exact titles from an older goal set. A 5/7 that leaves out the three gym sessions is not a health
//      score, it is a wiring mistake shown in a large font.
//   2. Even measured correctly, "x/7" cannot say what a week was like. His own sentences can: "3× im Gym, in der
//      Arbeit was vorangebracht, mit den Kollegen connected und aufs Wohlbefinden gehört" (29.11.) or "Morgenintention
//      vergessen — in die Frühstücksroutine einbauen" (5.12.).
//
// So this reads his reflections and nothing else: the completed ones from the last seven days, each with its day,
// mood and the two sentences he actually typed.

import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";

export interface WeekWords {
  day: string;
  wentWell: string | null;
  improve: string | null;
}

/**
 * The reflection row as this reader needs it.
 *
 * NO `mood` HERE, and that is not an omission: `daily_reflections` has no mood column — the number lives in
 * `coach_checkins` and is read by getMoodHistory(). Asking for it fails the whole query ("column … does not
 * exist"), which is exactly what the first version of this file did; the tab then showed "not described this week"
 * while five completed reflections sat in the table.
 */
interface Row {
  day: string;
  went_well: string | null;
  could_improve: string | null;
  completed: boolean;
}

function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * The last `days` completed reflections, newest first — with one honesty guard: a quote that is IDENTICAL to the
 * previous day's is dropped. The evening form pre-fills from the last reflection, and on 2026-12-02 and 2026-12-04
 * that produced two days carrying 12-01's and 12-03's words verbatim. A tab that says "what you said" must not
 * repeat a sentence as if he had said it twice.
 */
export async function recentReflectionWords(days = 7): Promise<WeekWords[]> {
  const db = createServiceClient();
  const today = logicalDay();
  const from = shiftDay(today, -(days - 1));
  const { data, error } = await db
    .from("daily_reflections")
    .select("day,went_well,could_improve,completed")
    .gte("day", from)
    .lte("day", today)
    .eq("completed", true)
    .order("day", { ascending: false });
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Row[];
  const out: WeekWords[] = [];
  let previous: string | null = null;
  for (const r of rows) {
    const went = (r.went_well ?? "").trim() || null;
    const improve = (r.could_improve ?? "").trim() || null;
    // Same sentence as the newer day → it was carried over by the form, not said again.
    const repeated = went != null && previous != null && went === previous;
    if (!repeated) {
      out.push({ day: r.day, wentWell: went, improve });
      if (went) previous = went;
    } else if (improve) {
      // The words were carried over, but the intention may still be new — keep the note, not the quote.
      out.push({ day: r.day, wentWell: null, improve });
    }
  }
  return out;
}
