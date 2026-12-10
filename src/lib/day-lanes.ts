// PARALLEL EVENTS MUST BE SEEN (his report, 2026-12-07).
//
// His words: "ausserdem brauch ich einen day view weil manchmal gibt es parallele events wo ich dann nix sehe wenn sie
// übereinander sind".
//
// A calendar that positions every block at `left-0 right-[1px]` draws two 18:00 blocks EXACTLY on top of each other:
// the later one wins, the earlier one is simply invisible, and there is no way to tell something is missing. The fix is
// the one Google Calendar uses — split the day into LANES: blocks that overlap sit side by side, each with a share of
// the column width.
//
// The rule, in one sentence: sort by start; a block joins the FIRST lane whose last block has already ended, otherwise
// it opens a new lane; every block in the same overlap cluster shares the cluster's lane count, so widths line up.
//
// Pure and client-safe (no Supabase, no clock): the layout is the thing worth testing, not the divs.

export interface LaneSlot {
  id: string;
  /** `HH:MM`, or null for an untimed block (which never overlaps anything on the clock). */
  start: string | null;
  end: string | null;
}

export interface Lane {
  /** 0-based index of the lane this block sits in. */
  lane: number;
  /** How many lanes its overlap cluster needed — the divisor for the width. */
  lanes: number;
}

/** "15:30" → minutes since midnight; null → null. */
function minutesOf(time: string | null): number | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Lane index + lane count for every block of ONE day.
 *
 * A block with no duration still occupies a moment (15 minutes), because two reminders at 09:00 must not share a
 * pixel either. An untimed block (start null) is ignored — it belongs to the all-day row above the grid.
 */
export function laneLayout(slots: LaneSlot[]): Map<string, Lane> {
  const timed = slots
    .map((s) => {
      const start = minutesOf(s.start);
      const end = minutesOf(s.end);
      if (start === null) return null;
      // A zero-length or backwards block would otherwise overlap nothing and hide behind its neighbour.
      const safeEnd = end !== null && end > start ? end : start + 15;
      return { id: s.id, start, end: safeEnd };
    })
    .filter((s): s is { id: string; start: number; end: number } => s !== null)
    // Earlier first; at the same minute the LONGER block leads, so a 3-hour appointment gets the left lane and the
    // 15-minute reminder beside it, rather than the other way round.
    .sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));

  const out = new Map<string, Lane>();
  let cluster: { id: string; start: number; end: number }[] = [];
  let clusterEnd = -1;

  const flush = (): void => {
    if (!cluster.length) return;
    const laneEnds: number[] = [];
    const placed: { id: string; lane: number }[] = [];
    for (const s of cluster) {
      let lane = laneEnds.findIndex((end) => end <= s.start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(s.end);
      } else {
        laneEnds[lane] = s.end;
      }
      placed.push({ id: s.id, lane });
    }
    // EVERY member of the cluster gets the cluster's lane count, not its own: that is what makes the columns line up
    // instead of each block guessing a width.
    for (const p of placed) out.set(p.id, { lane: p.lane, lanes: laneEnds.length });
    cluster = [];
    clusterEnd = -1;
  };

  for (const s of timed) {
    if (cluster.length && s.start >= clusterEnd) flush();
    cluster.push(s);
    clusterEnd = Math.max(clusterEnd, s.end);
  }
  flush();
  return out;
}
