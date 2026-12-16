import { NextRequest, NextResponse } from "next/server";
import { getRoleIssue, weekNews } from "@/lib/role-issue";
import { logicalDay, weekMonday } from "@/lib/dates";

// THE MAGAZINE, FOR THE TAB (2026-12-13).
//
// One response with everything the page needs: the current issue, the shelf under it, and the week so far
// ("diese Woche unterwegs") — which is why the tab is never empty, even on a Tuesday, and why the tab can be a
// reading page rather than a list of links waiting for Sunday.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const day = req.nextUrl.searchParams.get("day") ?? logicalDay();
  try {
    const [issue, week] = await Promise.all([getRoleIssue(day), weekNews(day)]);
    // `thisWeek` lets the tab tell "the edition is from Sunday and is still this week's" apart from "you are
    // reading last week's edition on a Wednesday" — the second case used to look exactly like the first.
    return NextResponse.json({ ...issue, week, thisWeek: weekMonday(day) });
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the issue: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
