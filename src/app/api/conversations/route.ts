import { NextResponse } from "next/server";
import { listConversations } from "@/lib/conversations";

// GET /api/conversations -> { conversations: [{ id, title, created_at, updated_at, turns }] }
//
// The list that makes a conversation findable from ANY device. Before this existed the
// only way to reach your own history was the id in your browser's localStorage, so a phone
// and a laptop were two different lives — 946 rows spread over 14 threads.
//
// Newest activity first, because that is how someone looks for "the thing I was just
// doing". Reads are best-effort (an empty list beats an error page), but a genuine failure
// still returns 500 so a broken query cannot masquerade as "you have no conversations".
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const conversations = await listConversations(100);
    return NextResponse.json({ conversations });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
