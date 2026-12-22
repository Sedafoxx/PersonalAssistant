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
// 60 SECONDS WAS TOO SMALL, AND THE LEDGER SAYS SO (2026-11-30). Today's turns were measured call by call: a
// SINGLE model call took 38.5s, 41.2s, 54s, 64.3s, 92s and 136.4s, with 2,590-25,908 reasoning tokens. Any turn
// needing two such calls could not finish in 60 seconds — it was killed by construction, and the queue re-ran the
// whole thing: the "20 minutes for one message" turn in his log is exactly that (route died at 45.7s after asking
// for a tool, job finished it at 1058s). The ceiling is now 300, the same number `/api/jobs/run` has shipped with
// for weeks (that route exists to finish turns that did not fit, so the plan demonstrably allows it).
//
// The turn job's `notBefore` below is coupled to this number — see there. Raising one without the other brings back
// the double answer of 2026-10-20.
export const maxDuration = 300;
import { buildAssistantContext, extractMemories } from "@/lib/coach";
import { logChatMessages, getThread, getConversationWindow, newestMessageAt } from "@/lib/chat-log";
import { contentForModel, parseMedia } from "@/lib/media";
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
  const { message, conversation_id, client_id, media: mediaInput } = await req.json();

  // A PICTURE IS A PICTURE (2026-11-23, his ask: "i want this to happen in the background while the user sees
  // the image as an image in the chat"). The client has already stored the bytes through POST /api/media; all
  // that arrives here is a REFERENCE to them plus the vision model's reading. `parseMedia` refuses anything
  // that is not one of our own paths.
  const media = parseMedia(mediaInput);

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
  // The row carries HIS WORDS and the picture. The reading lives in `media.description` — it is not pasted into
  // the message any more, because that is exactly what made his bubble show a transcript instead of a photo.
  // The MODEL still receives it: see contentForModel below and in the history loop.
  const userRowIds = userText || media
    ? await logChatMessages([{ role: "user" as const, content: userText, media }], {
        conversationId,
        clientId: client_id ? String(client_id) : null,
        startedAt: turnStartedAt,
      })
    : [];
  const userRowId = userRowIds[0] ?? null;
  // What the model is asked. A photo-only turn has no words, so it gets the sentence the composer used to add.
  const turnForModel = media ? contentForModel(userText, media) : userText;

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
        // THE JOB MUST NOT EXIST AS A SECOND ANSWER WHILE THE STREAM IS ALIVE (2026-10-20 — he got two replies 11
        // seconds apart, one of them contradicting the other). That is why this is DERIVED from the ceiling rather
        // than being a round number: the route may work for `maxDuration` seconds, so the queue may not claim this
        // turn before that plus a margin for the stream to close and write its row. With 60 + 90 it was 90s; now
        // that the ceiling is 300 it is 360, or the guard would fire in the middle of a healthy turn and run it
        // twice. A turn that genuinely dies therefore waits six minutes for its fallback — the trade for no longer
        // dying at all on the calls that take 40-136 seconds.
        notBefore: new Date(Date.now() + (maxDuration + 60) * 1_000),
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
        // `media` rides along so the readings of older pictures can be put back in front of his words — see
        // contentForModel. Typed loosely on purpose: contentForModel validates what it is given.
        // THE HISTORY AND THE GROUNDING ARE INDEPENDENT — SO THEY RUN AT THE SAME TIME (2026-11-30).
        //
        // Measured on his messages: the first model call did not start until 7-16s after he pressed send, and the
        // grounding alone (`buildAssistantContext`: registers, goals, streaks, today, due, week, journal, threads)
        // costs 1.8s warm and 6.3s cold. It was awaited AFTER the history query, one round trip after another, for no
        // reason — neither reads what the other writes. Every second here is silence with a spinner on screen, and
        // it is the cheapest second to remove: no model, no new behaviour, the same prompt as before.
        //
        // `before` = the instant he pressed send, so the row written above is not fed back as history. Both are
        // best-effort: an unreadable history or a missing coach table must never cost the user their answer.
        const [history, userContext] = await Promise.all([
          getConversationWindow(conversationId, {
            days: 2,
            maxTurns: 40,
            before: new Date(turnStartedAt).toISOString(),
          }).catch(() => [] as { role: string; content: string; created_at: string; media?: unknown }[]),
          // The user's own message is the retrieval intent for memory (M1): the facts that reach the prompt are the
          // ones relevant to what they just asked, instead of every fact Nova happens to hold.
          buildAssistantContext({ intent: userText }).catch(() => undefined),
        ]);
        const context: { role: "user" | "assistant"; content: string; at?: string }[] = [
          // A photo sent yesterday is still a photo he refers to: the stored reading is put back in front of
          // his words, so the history the model reads is the SAME as before this change.
          // `at` rides along since 2026-12-22: it is the cursor the short-term memory (conversation-summary.ts)
          // uses to know which messages have fallen out of the model's window and still need to be folded in.
          ...history.map((m) => ({
            role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
            content: contentForModel(m.content, m.media),
            at: m.created_at,
          })),
          { role: "user", content: turnForModel || " " },
        ];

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

        // PER-STEP PROGRESS, NOT ONE STATIC LINE (2026-11-30). The line above says "Nova arbeitet…" and then nothing
        // changes for as long as the turn runs — up to a minute and a half on the calls measured today. The loop
        // knows what it is doing at every step, so it now says it: thinking, running which tools, checking its own
        // answer. Still a STATUS (the same marker, stripped by the client, never stored): progress, never words in
        // her mouth.
        let sent = "";
        const text = await runAssistant(context, {
          userContext,
          // Every tool call this turn makes is recorded against this conversation, so a claim like
          // "steht drauf" can be checked against what was actually called (migration 0038).
          conversationId,
          onProgress: (label) => {
            // `null` = the answer is arriving; the panel should stop showing a status line.
            if (label === null) return;
            try {
              controller.enqueue(encoder.encode(`\u200b[[WORK]] ${label}\n`));
            } catch {
              // the client went away; the turn still finishes and is still delivered by the queue
            }
          },
          // THE ANSWER AS IT IS WRITTEN (2026-11-30). Each delta goes straight out, so the bubble fills while the
          // model is still generating instead of appearing 40 seconds later in one block. `sent` is what he has
          // already seen; the block below appends only what streaming did NOT deliver.
          onText: (delta) => {
            try {
              sent += delta;
              controller.enqueue(encoder.encode(delta));
            } catch {
              // the client went away mid-answer; the finished text is still stored below
            }
          },
        });
        // WHAT IS LEFT OVER. The honesty label, a reserved choice marker, or the whole answer when the provider sent
        // nothing streamed (then `sent` is empty and everything is new). On a REPAIR round the visible text and the
        // returned text disagree by design — he already saw both half-answers, so nothing is repeated.
        if (!sent) {
          controller.enqueue(encoder.encode(text));
        } else if (text.startsWith(sent)) {
          const rest = text.slice(sent.length);
          if (rest) controller.enqueue(encoder.encode(rest));
        }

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
      // `?head=1` — "has anything landed since I last looked?" (2026-12-09). His report: "manchmal ist eine Nachricht
      // von Nova schon ready, aber ich muss den browser refreshen". The panel polls this while an answer is owed (the
      // answer can be written by the queue or by another device, so its own stream cannot be trusted to announce it).
      // One row, one column: cheap enough to ask every few seconds, and it re-reads the thread only when it moved.
      if (params.get("head") === "1") {
        return NextResponse.json({
          at: await newestMessageAt(conversationId),
          conversation_id: conversationId,
        });
      }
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
