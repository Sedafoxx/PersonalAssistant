import { NextResponse } from "next/server";
import { getActiveConversationId, listConversations } from "@/lib/conversations";

// GET /api/conversations -> { conversations: [...], activeId }
//
// The list that makes a conversation findable from ANY device. Before this existed the
// only way to reach your own history was the id in your browser's localStorage, so a phone
// and a laptop were two different lives — 946 rows spread over 14 threads.
//
// `activeId` is the part that was still missing after that (2026-09-22): the list alone let a
// device LOOK its own history up, but the choice of which conversation to open was still made
// from a browser-local pointer, so a device that had last opened an older thread kept opening it
// while the other device talked in a newer one. The server now names the current conversation and
// every device opens that one; the local pointer survives only as a fallback for the moment when
// there is no pointer at all.
//
// Newest activity first, because that is how someone looks for "the thing I was just
// doing". Reads are best-effort (an empty list beats an error page), but a genuine failure
// still returns 500 so a broken query cannot masquerade as "you have no conversations".
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [conversations, activeId] = await Promise.all([
      listConversations(100),
      getActiveConversationId(),
    ]);
    return NextResponse.json({ conversations, activeId });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
