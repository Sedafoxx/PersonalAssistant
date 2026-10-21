import { NextRequest, NextResponse } from "next/server";
import { runAssistant } from "@/lib/chat";

// THE PLATFORM TIMEOUT IS A REAL FAILURE MODE, AND IT WAS THE DEFAULT ONE (2026-10-14).
//
// His report: "sometimes i get an error message and sometimes i need to wait as a user". Both are the same
// bug. The route below runs the ENTIRE turn — the agent loop, every tool call, the thinking model's
// reasoning — inside one streaming response, and it declared no `maxDuration`, so the platform default
// applied (a few seconds). A turn that takes 30+ seconds was therefore killed mid-flight, and what reached
// him was a truncated stream or an error, not an answer.
//
// 60 seconds is what this plan allows and what the other slow routes here already declare (`/api/upload`,
// `/api/transcribe`, `/api/suggestions/generate`, `/api/notifications/send*` all set exactly this), so the
// chat is brought in line with the codebase rather than given a special number.
export const maxDuration = 60;
import { buildAssistantContext, extractMemories } from "@/lib/coach";
import { logChatMessages, getThread, getConversationWindow } from "@/lib/chat-log";
import { createConversation, getConversation as getConversationMeta, setActiveConversation, setTitleIfEmpty, touchConversation } from "@/lib/conversations";

// Chat contract: POST { message: string, conversation_id?: string, client_id?: string }.
//
// The client sends only the NEW user message; the server reconstructs the conversation
// from history and answers with full context. History is addressed by `conversation_id`,
// which the SERVER owns — that is what lets the same conversation continue on another
// device. `client_id` is still accepted (a browser that has not reloaded yet keeps sending
// it) and stored as provenance, but it addresses nothing.
//
// `mode` is gone: there is one persona and one conversation.
export async function POST(req: NextRequest) {
  const { message, conversation_id, client_id } = await req.json();

  // Resolve the conversation BEFORE the stream is created, so its id can go out in a
  // response header. The client needs that id to keep talking to the same thread, and a
  // header reaches it even though the body is a stream.
  //
  // An unknown id is not an error: it is a stale tab, a link from an older install, or a
  // brand-new chat. Making a conversation here is friendlier than failing the turn, and
  // the header tells the client what to use from now on.
  const requested = typeof conversation_id === "string" && conversation_id ? conversation_id : null;
  let conversationId: string;
  try {
    const known = requested ? await getConversationMeta(requested) : null;
    conversationId = known
      ? known.id
      : (await createConversation({ originClientId: client_id ? String(client_id) : null })).id;
  } catch (err) {
    return NextResponse.json(
      { error: `could not resolve the conversation: ${(err as Error).message}` },
      { status: 500 }
    );
  }

  // Claim the pointer: THIS is the conversation the user is in now, so every other device opens
  // it instead of whatever thread that device happened to leave behind. Done before the stream so
  // a turn that dies half-way still leaves the pointer correct — and harmless if it fails, because
  // setActiveConversation is best-effort and the id also travels back in a header.
  await setActiveConversation(conversationId);

  // THE TURN'S CLOCK AND HIS SENTENCE, BEFORE ANYTHING IS STREAMED (2026-10-15, moved out of the stream
  // 2026-10-18).
  //
  // His report: "sometimes i send a message and it just starts thinking, then i switch tab, and then it says
  // error and then i refresh and my message is gone." Both rows used to be written at the END of a turn, so a
  // turn that died left NOTHING behind. Now his sentence exists before the model is called — and it is written
  // HERE rather than inside the stream for two further reasons: a stream that never starts cannot lose it, and
  // the row id is known while the response headers are built, so the client can hand it to the queue when the
  // answer does not arrive (see /api/jobs/enqueue).
  const turnStartedAt = Date.now();
  const userText = String(message ?? "").trim();
  const userRowIds = userText
    ? await logChatMessages([{ role: "user" as const, content: userText }], {
        conversationId,
        clientId: client_id ? String(client_id) : null,
        startedAt: turnStartedAt,
      })
    : [];
  const userRowId = userRowIds[0] ?? null;

  // THE TURN IS REGISTERED BEFORE IT RUNS (2026-10-18).
  //
  // The first version of this safety net lived in the BROWSER: if the stream died, the panel enqueued the turn.
  // His next attempt proved that wrong — his message was saved, the stream was killed at the 60-second ceiling,
  // and NO job ever existed, because a killed stream does not reliably throw in the browser (it can end
  // cleanly, with an empty body). No client can be trusted to notice this.
  //
  // So the work is registered HERE, before the model is called — the same principle as writing his sentence
  // first: what must survive is created before the part that can die. If this request finishes normally, the
  // runner finds the answer already in the conversation and delivers nothing (see job-runners.chat_turn).
  // Best-effort: a queue failure must never break the turn itself.
  let turnJobQueued = false;
  if (userRowId) {
    try {
      const { enqueueJob } = await import("@/lib/jobs");
      const { job } = await enqueueJob({
        kind: "chat_turn",
        conversationId,
        payload: { userMessageId: userRowId, clientId: client_id ? String(client_id) : null },
        requestedBy: "chat",
        dedupe: false,
        // 90 seconds: this request has 60 to answer the turn in-line, and the queue's job must not exist as a
        // second answer to the same question if the stream is still alive (2026-10-20 — he got two replies 11
        // seconds apart, one of them contradicting the other).
        notBefore: new Date(Date.now() + 90_000),
      });
      turnJobQueued = !!job;
    } catch (err) {
      console.error("[chat] could not register the background retry:", err instanceof Error ? err.message : err);
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {

        // The model's window is the last TWO APP-DAYS of this conversation, capped at 40 turns
        // (2026-10-09, his ask: "you fetched all messages instead of just the 2 days"). The chat is
        // divided by day in the UI, so the context is bounded by the same unit instead of a raw turn
        // count that means a week when he writes little. The merge with `${id}:coach` that used to
        // happen here is gone: that history is part of the conversation now (migration 0031 folded it
        // in), so there is nothing to merge at read time.
        let history: { role: string; content: string; created_at: string }[] = [];
        try {
          // `before` = the instant he pressed send, so the row written above is not fed back as history.
          history = await getConversationWindow(conversationId, {
            days: 2,
            maxTurns: 40,
            before: new Date(turnStartedAt).toISOString(),
          });
        } catch {
          history = []; // an unreadable history must not cost the user their answer
        }
        const context: { role: "user" | "assistant"; content: string }[] = [
          ...history.map((m) => ({
            role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
            content: m.content,
          })),
          { role: "user", content: userText || " " },
        ];

        // Always feed the live coach context digest (goals, mood, open actions,
        // people, per-goal notes) into the prompt, best-effort.
        //
        // The user's own message is the retrieval intent for memory (M1): the
        // facts that reach the prompt are the ones relevant to what they just
        // asked, instead of every fact Nova happens to hold.
        let userContext: string | undefined;
        try {
          userContext = await buildAssistantContext({ intent: userText });
        } catch {
          userContext = undefined; // coach tables may not exist yet
        }

        // SAY THAT SHE IS WORKING, BEFORE THE WORK (2026-10-14).
        //
        // The turn below runs to completion before a single byte of the real answer is enqueued, so the
        // bubble stayed empty for 30-45 seconds and the app looked frozen — his second complaint in the
        // same sentence as the error. This one line is not the answer and is never stored (the log below
        // writes only `text`): it is a STATUS, marked so the client can render it as a state under the
        // composer instead of as something the assistant said.
        //
        // The marker survives a reload as nothing at all, which is the correct behaviour for a progress
        // signal. Per-step progress ("lese deinen Tag…", "lege die Aufgabe an…") needs a callback from the
        // agent loop; this is the first honest version, not the whole of it.
        controller.enqueue(encoder.encode(`\u200b[[WORK]] Nova arbeitet…\n`));

        const text = await runAssistant(context, {
          userContext,
          // Every tool call this turn makes is recorded against this conversation, so a claim like
          // "steht drauf" can be checked against what was actually called (migration 0038).
          conversationId,
        });
        controller.enqueue(encoder.encode(text));

        // Only the ANSWER is written here now: his message already exists (see the top of this function).
        // Strip the choice-button marker from storage.
        const reply = text.split("[[CHOICES]]")[0].trim();
        if (reply) {
          await logChatMessages([{ role: "assistant" as const, content: reply }], {
            conversationId,
            clientId: client_id ? String(client_id) : null,
          });
        }

        // Title it from the first user message (only if it is still untitled), and mark it
        // as the most recent conversation so the sidebar orders by activity. Both are
        // best-effort: a turn must never fail because a label did not stick.
        if (userText) {
          await setTitleIfEmpty(conversationId, userText);
        }
        await touchConversation(conversationId);

        // Extract durable memory from the exchange so the assistant remembers what
        // was discussed (best-effort). The user message's row id is passed as
        // provenance, so a fact can be traced back to the sentence that produced it
        // rather than being an unattributed assertion.
        if (userText && reply) {
          try {
            await extractMemories(userText, reply, { sourceRef: userRowIds[0] ?? null });
          } catch {
            // non-fatal
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unknown error";
        // Say it in his language, and say what SURVIVED: his message is already saved above, so a failed
        // turn is now "ask me again" rather than "your words are gone". The full error goes to the log,
        // because a person reading a chat bubble is not a person reading a stack trace.
        console.error("[chat] turn failed:", msg);
        controller.enqueue(
          encoder.encode(
            `Das hat nicht geklappt (${msg.slice(0, 120)}). Deine Nachricht ist gespeichert — schick sie gern nochmal.`
          )
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // How the client learns which conversation it is in — including right after "New
      // chat", where the id does not exist until the first message is sent.
      "X-Conversation-Id": conversationId,
      // Which row his sentence became (2026-10-18): the panel needs it to ask the QUEUE to finish this turn if
      // the stream dies before an answer exists. One message, one retry — never two answers for one question.
      "X-User-Message-Id": userRowId ?? "",
      // "1" when a chat_turn job is registered for this turn: the panel keeps poking the queue while it is
      // owed. The panel does not DECIDE anything with it — the queue and its delivery are server-side.
      "X-Turn-Job": turnJobQueued ? "1" : "0",
    },
  });
}

// GET /api/chat?conversation_id=<id> -> { messages, conversation_id }
//
// The panel calls this to restore the visible thread, on any device. A missing id — or a
// conversation that does not exist — is not an error: it answers with an empty list and
// 200, because "you have no history yet" is a normal state, not a failure.
//
// The legacy `?client_id=` branch below is kept for a tab that is already open (it keeps
// sending its old id until it reloads). Nothing else should use it.
export async function GET(req: NextRequest) {
  try {
    const params = new URL(req.url).searchParams;
    const conversationId = params.get("conversation_id");
    if (conversationId) {
      const messages = await getConversationWindow(conversationId, { days: 2, maxTurns: 200 }).catch(
        () => []
      );
      return NextResponse.json({ messages, conversation_id: conversationId });
    }

    const clientId = params.get("client_id");
    if (!clientId) return NextResponse.json({ messages: [] });

    // Merge the legacy coach thread into the restored view exactly as the POST
    // path merges it for the model. Without this the screen would show a shorter
    // conversation than the assistant is actually answering from, which would
    // look like history had been lost when it had not.
    const [primary, legacy] = await Promise.all([
      getThread(clientId, 200),
      getThread(`${clientId}:coach`, 200).catch(() => []),
    ]);
    const messages = [...primary, ...legacy].sort((a, b) =>
      a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0
    );
    return NextResponse.json({ messages: messages.slice(-200) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
