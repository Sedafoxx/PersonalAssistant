import { NextRequest, NextResponse } from "next/server";
import { getRoleIssue } from "@/lib/role-issue";
import { logicalDay } from "@/lib/dates";

// THE MAGAZINE, FOR THE TAB (2026-12-13).
//
// One response with everything the page needs: the current issue and the shelf under it. The "week so far"
// column is gone (2026-12-16, his call: "gib diese weirde link sammlung im magazin tab oben weg. ich will nur
// ein schönes magazin lowkey") — the tab is the magazine, not a link list waiting for Sunday.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const day = req.nextUrl.searchParams.get("day") ?? logicalDay();
  try {
    const issue = await getRoleIssue(day);
    return NextResponse.json(issue);
  } catch (err) {
    return NextResponse.json(
      { error: `could not read the issue: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 }
    );
  }
}
