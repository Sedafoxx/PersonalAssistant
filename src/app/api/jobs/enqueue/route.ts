import { NextRequest, NextResponse } from "next/server";
import { enqueueJob, jobsForConversation } from "@/lib/jobs";

// A FAILED CHAT TURN GOES BACK IN LINE (2026-10-18).
//
// Why this door exists: the chat route answers inside a stream and has a 60-second ceiling. A turn that thinks
// longer than that is killed by the platform — which is not a bug to be fixed once, it is a budget to be
// respected. The route cannot enqueue its own retry (it is dead by the time it knows), so the CLIENT does:
// it knows the turn failed, and it knows which row its message became (the `X-User-Message-Id` header). The
// queue then finishes the turn and posts the answer into the conversation, where the panel's existing poller
// finds it — no new delivery mechanism, the same one the weekly review already uses.
//
// Session-gated like every other browser path (src/middleware.ts). ONE kind is accepted: `chat_turn`. An open
// enqueue would be a way to make the assistant spend money from outside the app.

export const dynamic = "force-dynamic";

const ALLOWED = new Set(["chat_turn"]);

export async function POST(req: NextRequest) {
  let body: {
    kind?: string;
    conversation_id?: string;
    user_message_id?: string;
    client_id?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const kind = String(body.kind ?? "chat_turn");
  if (!ALLOWED.has(kind)) {
    return NextResponse.json({ error: `kind "${kind}" is not enqueued from the browser` }, { status: 400 });
  }
  if (!body.conversation_id) {
    return NextResponse.json({ error: "conversation_id is required" }, { status: 400 });
  }
  if (!body.user_message_id) {
    return NextResponse.json({ error: "user_message_id is required" }, { status: 400 });
  }

  try {
    // IDEMPOTENT ON THE MESSAGE, NOT ON THE CONVERSATION.
    //
    // `enqueueJob`'s own dedupe is "same kind, same conversation, still queued" — which is right for the review
    // ("he asked for his week twice in a minute") and wrong here: two turns that both failed would collapse
    // into one job and the second question would never be answered. So the check is made on the message id and
    // the generic dedupe is skipped.
    const existing = (await jobsForConversation(body.conversation_id, 20)).find(
      (j) =>
        j.kind === kind &&
        (j.status === "queued" || j.status === "running") &&
        (j.payload as { userMessageId?: string }).userMessageId === body.user_message_id
    );
    if (existing) return NextResponse.json({ queued: existing.id, deduped: true });

    const { job } = await enqueueJob({
      kind,
      conversationId: body.conversation_id,
      payload: { userMessageId: body.user_message_id, clientId: body.client_id ?? null },
      requestedBy: "chat",
      dedupe: false,
    });

    // KNOWN WINDOW: if the original turn finished in the second between the client giving up and this job
    // running, the job will answer the same question again and he gets the reply twice. It is the harmless
    // direction to fail in (a duplicate answer, never a lost question), and the client only gets here after it
    // has re-read the thread and found no answer at all.
    return NextResponse.json({ queued: job?.id ?? null, deduped: false });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
