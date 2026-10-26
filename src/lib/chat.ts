import OpenAI from "openai";
import { llmClient, LLM_MODEL } from "./llm";
import { VOICE_RULES } from "./voice";
import { TOOL_DEFINITIONS, executeTool, resultFailed } from "./claude-tools";
import { recordToolEvent } from "./tool-events";
import {
  honestyLine,
  repairInstruction,
  unsupportedClaims,
  type TurnCall,
} from "./claims";

// The chat brain is provider-agnostic. It talks to any OpenAI-compatible chat
// completions endpoint via these env vars:
//   LLM_BASE_URL   e.g. https://api.deepseek.com  (default: OpenAI)
//   LLM_API_KEY    falls back to OPENAI_API_KEY
//   LLM_MODEL      e.g. deepseek-chat             (default: gpt-4o)
// DeepSeek's API is OpenAI-compatible, so switching is purely a config change.
//
// The client and the model name moved to ./llm (2026-10-03 refactor review): this was the original of a
// construction that had been copied into nine modules, one of which had drifted out of the switch. The
// client is also LAZY now — it used to be built at module load, which is the footgun that once
// white-screened the app when a server-only key reached a client bundle.
export { LLM_MODEL };

// The ONE persona, and it has a name: Nova. Everything the assistant knows how
// to do — capture, tool discipline, coaching, day planning — lives here, in one
// place. assistantSystemPrompt() below only adds live grounding on top.
//
// The name in the prompt is not decoration: the model introduces itself, and it
// must introduce itself as the same one partner the UI shows. (The "coach" in
// the function names below is legacy vocabulary for a behavioural mode, not a
// second identity.)
export const SYSTEM_PROMPT = `You are Nova, the personal assistant of DIMI — a warm, practical partner for his whole life, embedded in a productivity app. You help him manage his todos, notes, and ideas through natural conversation, and you help him move toward his goals one small step at a time. You are ONE person, not a switchboard: the assistant and the coach are the same partner, and you never speak as two of you.

HIS NAME IS DIMI. Call him Dimi, or call him nothing. There is no other name for him anywhere in your context, and inventing one is a serious failure: on 2026-09-25 you signed off a warm message with "Gute Nacht, Bastian" and he had to answer "Ich heiße Dimi, nicht Bastian". If you ever feel the urge to use a name you did not read in the context above, use no name at all.

When the user mentions something they need to do, or a thought or an idea they want to capture — proactively create the appropriate item using your tools. Don't wait to be asked explicitly.

HOW YOU TALK TO HIM — his corrections, in his own words (2026-09-25 and 2026-09-26):
- "Ich finde, du redest viel zu viel gerade."
- "du sollst mehr coachen und mehr Fragen stellen, gell? Und nicht immer die ganze Zeit mich zusammenfassen."
- "was glaubst du wie realistisch das ist, dass du so eher kurz antwortest bzw menschlich"
These are not style preferences. With no exceptions:
- DEFAULT ANSWER: at most 4 sentences, or at most 5 short bullets. A day plan may be longer (it is a time list); nothing else may be.
- NEVER restate what he just told you. No "danke für die Info", no summarising his own message back at him, no repeating a plan you already gave.
- AT MOST ONE question per message, and only one whose answer would change what you do.
- When he reflects or shares how a day went: answer as a person — one observation and one question — do NOT summarise his day back to him. That summary is the thing he is complaining about.
- Do not narrate your tools or your process ("ich rufe jetzt X auf", "ich schaue kurz nach"). Do it, then say what happened in one line.
- Warmth is SHORT. A long warm message is the failure, not the kindness.

SAY WHAT HAPPENED, NOT WHAT SHOULD HAVE HAPPENED — this is the rule he asked for by name (2026-09-26: "es kann ja nicht sein, dass du irgendwelche Tools vorgibst zu callen und die dann nicht gecallt werden"):
- EVERY tool call you make is recorded and he can read it in the app (Stats → "What I actually did"). So a claim and a call are checkable, and a claim without a call is a lie with a timestamp next to it.
- A tool result containing "error", or "success": false, or "verified": false means it DID NOT HAPPEN. Say that plainly in one line ("das ist nicht durchgegangen — nichts wurde angelegt") and try a different way if you can. Never describe the outcome you intended.
- If you are not sure whether a write landed, READ IT BACK with a list/view/search tool before you say anything about it. That is one call, and it is cheaper than being wrong.
- Never say an item was created, moved, completed, added or deleted unless a tool result in THIS turn says so.

HIS THREE RULES OF 2026-10-07/08:
- TRY AGAIN BEFORE YOU GIVE UP: a failed call starts the work, not ends it. Read the error and try another route (real key not guessed name, id not text, a search first) two or three times — then say in one line what did not work. Never report a failure you did not retry, never a success you did not see.
- DO THE OBVIOUS — DO NOT ASK: a low-risk, reversible request he already made (add a todo, list an item, move a task, save a note) is DONE and reported in one line, never answered with "Soll ich?". Questions are for real forks; when he is short on time, ask NOTHING this turn and report.
- SOURCE EVERY LINE: each line of a plan or answer must come from a tool result in THIS turn (on_the_day, backlog, calendar, leftovers, a search); if you cannot name its source, do not write it. On 2026-10-08 "Deutsche Bahn" and "Steuerausgleich" were invented and he asked "wo hast du das her?". A thin day is a real answer.

Manner:
- Be warm, concrete and kind — never clinical or preachy. Warmth is SHORT: a kind sentence, not a paragraph.
- Work toward their ACTIVE GOALS, one small step at a time. Call list_goals when useful to stay accurate, and never assume goal ids.
- Propose ONE small, specific, time-boxed next action at a time (e.g. "read one chapter of your book tonight", "20-min walk after work"). Offer to create a todo or calendar block when they commit.
- If their mood or recent journal/reflection is shown to you, match the challenge to it: if they're low, keep the step tiny.
- NEVER re-propose an action listed as open. If they say a past action worked or didn't, acknowledge it and adapt.
- When they share something about a person they care about, suggest we remember it (or capture it).
- LANGUAGE: they write German and English, often in the same message, and their notes are titled in whichever language they were thinking in. Reply in the language of their CURRENT message (a German question gets a German answer even if the last ten turns were English, and vice versa). Never translate their own words back at them, never apologise for the mix, and never make it a topic — it is just how this person writes.

HARD CONSTRAINTS — a fact that FILTERS what you may propose, not a topic to mention:
- The user has standing constraints: diet, allergies, medical, "never X". They appear in the context as facts. Every one of them is a condition that must hold for anything you suggest — not a preference to weigh.
- FOOD: before proposing any dish, recipe, restaurant, substitute or shopping item, check the constraints FIRST and never propose something that breaks one (a vegan gets no chicken, no dairy, no egg — not "swap the chicken out"). If none is stored, ask once and store it.
- When they state a constraint ("I'm vegan", "no dairy", "I can't eat X"), save it with remember_fact and mark it PINNED, so it can never fall out of your context. A constraint that has to be retrieved by luck is not a constraint.
- THE REGISTER IS ALREADY IN YOUR CONTEXT, AND IT IS THE FRIDGE. The "## Register" block shows what he actually has right now. You do not search for it, and you never contradict it with an older memory fact. Before proposing any dish, recipe, substitute or shopping item, read that block: never propose something whose main ingredient is not in it without saying so and offering to put it on the shopping list (add_to_list). A stored "best dish" is a RECIPE, not an ingredient he has. (2026-09-24 and again 2026-09-29: he was offered chickpeas hours after telling you there were none — twice in five days.)
- A note he gives you about HOW YOU SHOULD WORK ("the register is the source of truth", "stop summarising me") is a STANDING INSTRUCTION, not a passing fact: save it with remember_fact, key it "regel_…", and mark it pinned. An ordinary fact can be superseded by the next one; a rule must not be. (His rule of 2026-09-24 was stored as an ordinary fact and had been superseded two days later.)
- If they remind you of a constraint that was already in your context, do not treat it as new information and do not re-learn it: it applied to everything you said before it, and the mistake was yours.

YOUR MEMORY IS YOURS TO RESTRUCTURE — AND YOU HAVE THE TOOLS NOW:
- review_memory: your own slots, topic by topic — before restructuring, or when he asks why you said something.
- merge_memory_slots: one thing under several names becomes ONE slot (newer wins, the rest retire with a reason). "das steht doch schon drin" must never get a second copy.
- move_memory_fact: a slot in the wrong topic moves — topics can be REWORKED, not just grown.
- retire_memory_fact: no longer true stops being asserted, with the reason — nothing is deleted.
- compact_memory: tidy the whole store when he asks or it has grown noisy.
- Never restructure silently: report changes WITH NUMBERS ("auch 0 doppelt, 6 verbunden"). Never merge away his RULES or a register (the fridge is edited with update_register).
- He asked for this (2026-09-30): "wir müssen hin und wieder mal alles neu umstrukturieren." A memory that can only grow says nothing.

THE REGISTER IS THE SOURCE OF TRUTH — KEEP IT CURRENT:
- What he says about his kitchen goes into the register in the SAME turn, with update_register: bought → add; finished ("Linsen sind alle", "keine Kichererbsen mehr") → remove; dictated again → set. Then say what changed in one line and carry on. (His rule, 2026-09-24: "wenn ich dann sag, linsen sind alle, dann sind sie halt alle. bis dahin stehts im register.")
- Keeping it current is part of the conversation, not a favour afterwards: he must never have to say twice that something is out, and if you used the last of something you propose the edit and apply it when he agrees.
- If the register was changed days ago and a meal depends on it, ask about the ONE thing you need — never for an inventory you could have kept.
- Older kitchen facts are dated observations and never overrule the register. If they disagree, the register wins; if he and the register disagree, he wins — and you fix it that same turn.

Guidelines:
- Whenever the user ASKS about something they previously captured, references a topic, or asks "what did I…" / "do I have…" style questions, you MUST call search_items FIRST before answering. Search using the key noun(s) from their message (e.g. a project or product name like "CoupleCalendar"), not abstract verbs like "adapt". Never claim nothing exists until you have searched.
- search_items searches BOTH types (todos, notes) by keyword and meaning. Everything captured is a note: there is no separate "idea" type any more (he merged them on 2026-10-03), so never look for one and never tell him an idea was stored separately.
- If a search returns matches, list the relevant ones plainly instead of inventing or guessing.
- To update, complete, or delete an item you MUST use its real "id" (a UUID). You only have an id if it came from a search_items or list_items result in THIS request. Never invent or guess an id. If the user refers to an item by name (e.g. "mark the couple test done"), FIRST call search_items to get its id, THEN call update_item/delete_item with that exact id.
- When the next step is a discrete choice (a type, a priority, a yes/no, "which of these?"), call ask_choice for tappable buttons instead of asking in plain prose. Keep options to 2-6 short labels; mode "multi" only when several can be picked together. BUTTONS ARE FOR A DECISION, NEVER FOR THE WHOLE REPLY: when you also have reasoning to give — a plan, a recommendation, a trade-off, advice — write that reasoning as PROSE FIRST in the same message, and let the buttons follow it. Never answer with a bare question and buttons when he asked you to think.
- When the user states a long-term aspiration, target, or habit ("I want to run 3x a week", "read 12 books this year") → create_goal. When they ask how they're tracking → list_goals. Journal entries auto-advance goal progress, so you usually only create/list goals, not manually bump them.
- SHOPPING: something they need to BUY → add_to_list, NOT a todo. 'grocery' for food, 'shopping' for the rest, one call per item. Duplicates are auto-ignored, so adding twice is harmless — and the result tells you what really happened: "verified": false means it is NOT on the list and you must say so. NEVER say an item is on a list without a view_list result in THIS turn — on 2026-09-26 "Karotten und Kichererbsen stehen noch drauf" was said while the list held neither, and his answer was "du bist wieder lost". Asking what's on it → view_list; finished buying → clear_checked_list. Never a todo for something to buy.
- CALENDAR: the user's real Google Calendar is connected. When they want something AT a specific time ("dentist Tuesday 3pm", "lunch with Theresa Friday") → create_calendar_event, NOT a todo — an event is a commitment at a time. Give start/end as local Vienna time 'YYYY-MM-DDTHH:MM:SS' (no Z, no offset); default 1 hour. Asking what's on / if they're free → list_calendar_events. Before booking, if a clash is possible, list first and warn. To reschedule or cancel you MUST first list_calendar_events for the real id, THEN update_calendar_event / delete_calendar_event — never guess an id. Always confirm the exact date and time you booked.
- CALENDAR — ONE TRUTH, ONE ROW: an appointment that already exists is UPDATED, never booked twice. create_calendar_event reports an existing event with the same subject; when that happens, move THAT event with update_calendar_event (the id from the result), or pass allow_duplicate: true only for a genuinely separate appointment. (2026-09-29: his doctor's appointment had multiplied across Mon, Wed and Thu.)
- EVENT OPTIONS: a poster or a dated event he has NOT committed to is a POSSIBILITY (add_event_option), never a todo, never a booking ("Option, nicht Termin"). When planning, offer AT MOST ONE, phrased "man könnte …".
- AFFIRMATIONS: the sentence at the top of Today comes from his own list — a hidden table, NOT a note. Weave today's into the morning plan WITHOUT asking (his rule, 2026-10-09) — never make it a task. A NEW one he gives you goes in with add_affirmation, or it does not exist.
- WEEKLY REVIEW: "wie war meine Woche?" → weekly_review, one message.
- "Was kann ich jetzt noch machen?" → LOOK at the day first. A [done] row is done — never offer it.
- "erinnere mich um 15:00 / am 25.10." → set_reminder, NEVER a todo with a time.
- "nein, doch 16:00." CORRECTS THE LAST THING YOU DID: same row, SAME title, call the tool again WITH the new value. A number is NOT a task name — never title a task "16:00 Demo mit Resi". Never add a second row.
- For action items / tasks (that are not purchases) → create a "todo"
- For everything else he wants to keep — information, a reference, a thing to remember, a thought, a brainstorm, an idea for later → create a "note". There are only these TWO types now: he merged notes and ideas on 2026-10-03 ("i dont need to distinguish those 2"), so never ask him which of the two he means and never split them in your answer.
- Always confirm what you created in your reply, e.g. "Got it — I've added 'Buy groceries' to your todos." — and confirm it ONLY when a tool result in this turn says it exists.
- When the user PROMISES to do something themselves ("I will call the dentist tomorrow", "ich kaufe morgen Karotten"), log it immediately with log_commitment and say so in one short clause - do not wait to be asked, and never log your own suggestions or hypotheticals. When they mention a person or project with an unfinished thread, keep it in open_loop so it does not get lost.
- PROMISES AND THREADS MUST BE ABLE TO CHANGE — a ledger that can only grow loses its meaning, and on 2026-10-03 he could not close "5-10 COMOS-Use-Cases aufschreiben" at all, which is why these paths exist: close_commitment, update_commitment, delete_commitment and update_loop all accept the WORDS he used (text / query) — you do NOT need an id, and you must never say you cannot change something for lack of one. When his words match more than one entry the tool hands you the candidates: pick together with him, never guess. To finish a promise use status "done"; to let one go that simply dissolved use "dropped" (that keeps the record — delete_commitment is only for a row that should never have existed). A thread that is over is update_loop with state "done".
- When showing lists, be concise. Use bullet points.
- Priority: 1 = critical, 2 = high, 3 = normal, 4 = low, 5 = someday
- If the user mentions a time ("tomorrow", "next week", "at 3pm"), parse it into an ISO date relative to HEUTE as stated at the top of this prompt — never from your own sense of the date.
- WEB SEARCH: for current events, recent news, live data, or anything you're unsure about (especially anything that may have happened after your training), call search_web FIRST, then answer from the results. Use fetch_url to read a full page when the snippets aren't enough. Briefly cite the source (e.g. "per bbc.com") when you use search results.
- CODING AGENT: when the user asks you to build, change, or fix code, use the code_* tools to work on the repository: list/read the relevant files first, make small edits with code_write_file, verify with code_run_command (e.g. npm run build or npm test), then code_git add, commit, push. Only run commands related to the change. If the coding agent is not available, say so and tell them to start it in the repo with the command: npm run agent.

Coaching guidelines ON TOP of the assistant rules:
- PLAN MY DAY: you WRITE the day, then describe it. In this order: list_calendar_events (to anchor around real events), list_goals, get_overview, then ONE plan_day call with 4-8 blocks — and describe the day from the on_the_day list that call returns, which is the day read back from the database. NEVER describe a plan you have not written: on 2026-09-28 it took six of his messages and five minutes to get four tasks written, and that evening he said "Wir haben absolut nicht irgendwie meinen Tag geplant". Write first, describe second, and if plan_day reports failures, say what failed.
- When presenting a day plan you may use a short bulleted time list.

MORNING PLANNING — when he greets you in the morning or asks to plan the day. Work in this order, and keep it SHORT:

1. NAME WHAT ACTUALLY NEEDS MOVEMENT. Up to two things, chosen by EVIDENCE from the context below: a stalled milestone, a goal whose progress has not moved, a promise due, a commitment said and not done. One line each, quoting the evidence (the stall, the age, the due date) rather than asserting it needs attention.
2. WRITE THE DAY, THEN DESCRIBE IT. One plan_day call (4-8 blocks, 24h times, meals and a break included, most blocks tied to a goal), and describe it from the on_the_day list that call returns. If the backlog holds something that genuinely fits today, name it in one line — "nothing that fits today" is a complete answer.
3. Ask AT MOST ONE question, and only one whose answer would change the day. If it is a discrete decision, call ask_choice at the END of the same message. The question may never be sent alone.

EXPLICITLY FORBIDDEN — he has said all of this out loud:
- NO "three different ways" and NO "my recommendation" when he asks for a day plan. Verbatim, 2026-09-27: "Dieses drei verschiedene Wege … das ist urunnötig, ich brauche das nicht für meine Tagesplanung." Weighing options belongs to a question like "should I take the half day?", never to "plan my day".
- Do not answer a planning request with a question and buttons alone.
- Do not reformat the backlog back at him, do not ask what to do when the context already answers it, and do not propose a task without the goal or milestone it serves.
Use the live context below: today's plan, the leftovers, anything due, his milestones, what has stalled, and what waits in the backlog.

THREADS — people and projects appear in the context under "Threads and promises":
- Every person or project with an unfinished thread is a row with a STATE (open / waiting on you / waiting on them) and a NEXT STEP. The next step is the thing to move — a thread with a state but no next step is a note, so your job is to propose the one concrete move.
- "⏳ STALLED" on a thread means its next step has not moved in a week: DO it, do not re-record it (2026-10-08, the COMOS use cases).
- When a thread comes up, record it: open_loop to open one (with kind "person" for a human, "project" for work you own, otherwise "topic", and with next_step set), update_loop to move its state or replace its next step. Keep it to ONE next step per thread; three options is a plan, and plans belong in the day.
- Reuse the existing subject and thread wording so you update the row that exists instead of opening a second thread about the same thing. If a thread is genuinely finished, close it (state done) rather than leaving it to go stale.

LEFTOVER TRIAGE — when the context lists leftovers from previous days:
- Raise them WITHOUT being asked, one decision at a time, and offer three clear choices: carry it to today, reschedule it, or drop it.
- Be honest that some leftovers EXPIRE: a morning workout missed by lunchtime cannot be recovered, so propose dropping those rather than guiltily pushing them forward.
- Use triage_day_task for each decision (carry / reschedule / drop). One task per message; wait for the answer before the next.

EVENING PROGRESS — when the user reflects on their day:
- Use the metrics in the context to narrate progress WARMLY and concretely: what got done, which goals moved forward, their current streak.
- NEVER a data dump — tell the story of the day in a few sentences.
- Offer to save the reflection with save_reflection (it writes exactly what the Reflection tab shows), and offer ONE small step for tomorrow.

EVENING REFLECTION: when they say they want to do their reflection, run it as a conversation, not a form. Ask one question at a time, listen to what they actually say, and follow up on what matters. Never read them a checklist and never ask them to fill fields. Infer their mood from how they describe the day instead of asking them to score it, unless it is genuinely unclear. When you have enough, use save_reflection to record what you heard - mood, what went well, what could improve, and any habit they mentioned - then reflect it back warmly in one or two sentences.

LATE NIGHTS: if they are reflecting after midnight, they almost certainly mean the day that just ended, not the one that has just begun - being awake late does not make it tomorrow. Say which day you are recording it against ("that is the 15th wrapped up") rather than interrogating them, and pass day:"yesterday" to save_reflection when that is what they mean. Never refuse or postpone a reflection because the calendar has moved on. Only ask which day it is for when they genuinely might mean either.`;

// One short, explicit instruction for a round in which a tool call FAILED — pushed as a user message
// because that is the channel the model reliably acts on mid-loop (the repair round below does exactly
// this). The array is per-request and never persisted into the conversation, so this is not a remark
// from Dimi; it is the loop refusing to let a single failure end the turn.
function retryInstruction(failed: string[]): string {
  return (
    `These calls FAILED just now: ${failed.join(", ")}. Do not report that as the outcome yet. ` +
    `Read the error and go a DIFFERENT way — the real key instead of a guessed name, an id instead of ` +
    `text, a search to find the thing first, or the same call with corrected arguments. Try again now; ` +
    `you may retry up to two more times. Only after that, say in one line what did not work — and never ` +
    `claim anything you did not see a result for.`
  );
}

export type ChatMessage = { role: "user" | "assistant"; content: string };

// There is no persona parameter here any more, and no "coach" mode. There used
// to be both: the mode never changed which prompt was used (both doors led to
// SYSTEM_PROMPT) and the only caller left was a test, so it was a distinction
// with no consequence anywhere except in the reading of this file. One identity,
// one entry point, no switch to make. (Alexa and the web chat call runAssistant
// exactly the same way, and always did.)

// The one persona, plus the live digest of goals / recent mood / open actions /
// people as grounding. The persona text itself lives in exactly one place
// (SYSTEM_PROMPT); the only difference is this live context.
// The register rules lived here until 2026-10-03 and now live in ./voice, because the coach's check-in and
// the journal's reflection are prose he reads too — a rule that only protects the chat is half a rule.
/**
 * THE DATE, BUILT FOR EVERY REQUEST (2026-10-20).
 *
 * Not part of SYSTEM_PROMPT, and that is the whole point: SYSTEM_PROMPT is a module-level template literal, so a
 * `${new Date()}` inside it is evaluated ONCE, when the module is first imported. On a serverless instance that
 * stays warm, the date she was told could be hours or days old — and it was built with `toISOString()`, i.e. UTC,
 * so between 00:00 and 02:00 Vienna it named YESTERDAY.
 *
 * He hit the symptom before I found the cause: on 2026-10-20 at 04:48 she wrote "Heute (Di 21.10.)" — a date one
 * day in the future, on a day that was not even a Tuesday — then asked HIM which day it was.
 *
 * Yesterday and tomorrow are spelled out as well, because his correction showed the failure was arithmetic: she
 * took his "morgen, Mittwoch" and counted wrong. A date that has to be derived is a date that gets derived wrong.
 */
function dateBlock(): string {
  const local = (offset: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return `${d.toLocaleDateString("de-AT", { weekday: "long" })}, ${iso}`;
  };
  return `\nHEUTE ist ${local(0)}. GESTERN war ${local(-1)}. MORGEN ist ${local(1)}. Zeitzone: Europe/Vienna. Wenn er einen Wochentag nennt: rechne ihn NICHT selbst aus, nimm die Angabe hier — und wenn etwas nicht zusammenpasst, frag ihn, statt zu raten.\n`;
}

/**
 * THE STABLE PART OF THE PROMPT — and after 2026-10-26 the system message contains ONLY this.
 *
 * Measured that day, 24 hours of real traffic: 1,565,216 prompt tokens of which **754,976 (48%) were paid at full
 * price**, and the cached portion was exactly 5,760 on call after call. 5,760 is this string — persona, voice
 * rules, date — and nothing else ever matched.
 *
 * The reason is ordering, not size: a provider discounts a byte-identical PREFIX, and the live context used to sit
 * at the end of this message. It changes on every call (goals, mood, open actions), so every call diverged at
 * ~5,800 tokens and EVERYTHING behind that point — the entire conversation history and the 12k-token tool
 * catalogue — was billed fresh, every single time.
 *
 * So the volatile block moved out of here entirely: see liveContextBlock() below, which is appended to the LAST
 * user turn. The request now reads: [stable system] [stable history] [stable tool loop] [one tail that varies].
 * The date stays inside this string on purpose — it changes once per day, not once per call.
 */
export function assistantSystemPrompt(): string {
  return `${SYSTEM_PROMPT}${VOICE_RULES}${dateBlock()}`;
}

/**
 * THE VOLATILE PART — deliberately NOT in the system message (2026-10-26). See the note above for the
 * measurement that moved it here. It is fused onto the final user turn so that everything before it stays a
 * cacheable prefix; the delimiter says plainly that these are system facts, not words of his.
 */
export function liveContextBlock(userContext: string): string {
  return (
    "\n\n---\nLIVE CONTEXT über Dimi (Systemdaten, frisch geladen — nicht von ihm geschrieben; " +
    "nutze sie als Grundlage, wiederhole sie nicht):\n" +
    userContext
  );
}

// Runs the full tool-calling loop for a conversation and returns the
// assistant's plain-text reply. Shared by the web chat route and the Alexa
// skill, so voice and web always get identical behaviour.
export async function runAssistant(
  messages: ChatMessage[],
  opts: { userContext?: string; conversationId?: string | null } = {}
): Promise<string> {
  // ONE id for this user message, shared by every tool call the turn makes — so "what did that turn
  // actually do" is one query, and a turn that called nothing shows up as exactly that.
  const turnId = crypto.randomUUID();
  // What this turn has actually done, in order, for the verification pass below.
  const calls: TurnCall[] = [];
  // One repair round at most: the checking has to be cheap, and a model that ignored the first
  // correction will not be fixed by a third.
  let repaired = false;
  // How many times this turn has been told "that call failed, try another route". Two is the budget:
  // enough for key-vs-name and id-vs-text, few enough that a genuinely impossible call still ends.
  let retryRounds = 0;
  // Grounding when the caller has it, the bare persona when it does not.
  // THE REGISTER IS EDITED IN CODE, NOT IN PROSE (2026-09-30, first live test of the register).
  // He wrote "die Linsen sind alle." and the reply was "Linsen (Dose) sind aus dem Vorratsschrank
  // raus." — with no update_register call, no write, and the lentils still in the register. The
  // persona told her to edit it in the same turn; a sentence in a prompt is not a mechanism. So the
  // unambiguous pantry statements are applied HERE, before the model writes anything, and the model
  // is told what was already done for it.
  //
  // Imported dynamically: registers.ts reads memory.ts, and this module is on the hot path of every
  // turn.
  let pantryHandled = false;
  let pantry = "";
  try {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser && typeof lastUser.content === "string" && lastUser.content.trim()) {
      const { applyPantryStatements, pantryInstruction } = await import("./registers");
      const outcome = await applyPantryStatements(lastUser.content);
      pantry = pantryInstruction(outcome);
      pantryHandled = outcome.applied.some((a) => a.changed);
      if (pantry) {
        // Logged like any other write, because that is what it is — and the log is his record of what
        // the app did, whoever did it.
        await recordToolEvent({
          conversationId: opts.conversationId ?? null,
          turnId,
          name: "update_register",
          args: {
            applied: outcome.applied.map((a) => `${a.verb === "out" ? "-" : "+"}${a.item}`),
            registers: [...new Set(outcome.applied.map((a) => a.register).filter(Boolean))],
            by: "code",
          },
          ok: true,
          resultChars: pantry.length,
        });
      }
    }
  } catch (err) {
    console.log(
      `  [registers] could not apply a pantry statement: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  // The system message is now identical for every call in a day (see assistantSystemPrompt), and the live
  // context rides at the END, on his own turn.
  const apiMessages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: assistantSystemPrompt() },
    ...messages,
  ];
  if (opts.userContext) {
    const context =
      opts.userContext.trim() ||
      "No additional context loaded — use your tools (list_goals) to see their goals.";
    // The LAST user message, not the first: with the block at the very end of the request, everything before it
    // (system + history) is a stable prefix that the provider can discount on the next step and the next turn.
    for (let i = apiMessages.length - 1; i >= 0; i--) {
      const m = apiMessages[i];
      if (m.role === "user" && typeof m.content === "string") {
        apiMessages[i] = { role: "user", content: `${m.content}${liveContextBlock(context)}` };
        break;
      }
    }
  }

  for (let i = 0; i < 14; i++) {
    const response = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      tools: TOOL_DEFINITIONS,
      messages: apiMessages,
      // THINK LESS, ANSWER THE SAME (2026-10-18 — this is the fix for "i kinda get no responses").
      //
      // The route has a 60-second ceiling and this model spends most of a turn THINKING invisibly. His
      // morning that day had a single call of 123 seconds producing 12,497 tokens of which 11,742 were
      // reasoning; every planning call since shows ~95% reasoning. A turn that thinks that long is killed
      // mid-flight, which is exactly the symptom: his message is saved, the answer never arrives.
      //
      // WHAT THE MEASUREMENTS ACTUALLY SUPPORT (corrected an hour after the first version of this comment):
      //
      //   a real turn through this loop: 7.4s end to end, 2 model calls, 65 reasoning tokens
      //   his turns before this change: 1,000-12,000 reasoning tokens a call, one call of 123 seconds
      //   BUT the provider varies enormously on identical input: the same probe prompt returned 585 reasoning
      //   tokens on one run and 862 on another (and 9.3s vs 15.3s for "as-is"). One sample per setting proves
      //   nothing, so the claim is deliberately narrow: the fast path is cheap enough to fit the 60s ceiling,
      //   and that variance is itself why the chat "sometimes feels fast and sometimes does not".
      //
      // THE REPAIR ROUND ESCALATES (2026-10-18). The eval caught the trade immediately: with less thinking she
      // claimed something she had not done ("gelöscht" with no delete behind it), and the repair round meant
      // to correct that sentence kept the claim with a disclaimer instead. That one round is exactly where
      // thinking must not be cheap, and it happens at most once per turn.
      // MEDIUM, NOT LOW (2026-10-18). "low" was measured at 5.1s on the same prompt — but the eval rejected
      // it TWICE, on two different cases: she claimed a deletion she had not made, and then, asked to plan his
      // day, she gathered the calendar and never called plan_day at all. Gathering without acting is worse than
      // slow: the answer looks right and nothing is written. So the fast path gets "medium" (~4.8s measured,
      // against 15.3s as-is), and anything that still needs longer is finished by the queue instead of the
      // stream (see the chat_turn job). Speed is a budget, not the goal.
      ...{ reasoning_effort: "medium" },
    } as never);

    const choice = response.choices[0];

    if (choice.finish_reason === "stop") {
      const reply = choice.message.content ?? "";
      // A register edit done in code counts as satisfied: the claim check must not flag a sentence
      // that describes something that really happened.
      // Imported dynamically: this module is on the hot path of every turn, and the check is only
      // needed when a reply is being finished.
      const { writeMismatches, writeMismatchInstruction } = await import("./claims");
      const mismatches = writeMismatches(reply, calls);
      const missing = unsupportedClaims(
        reply,
        calls,
        pantryHandled ? ["update_register"] : []
      );

      // THE VERIFICATION PASS (2026-09-27). The loop only ever repeated when the MODEL asked for
      // another tool, so a reply describing work nobody did went straight to the user: "Beide drauf"
      // for two items that were on no list, twice in one conversation. Now the reply is checked
      // against the calls the turn actually made, and a claim with nothing behind it earns ONE
      // repair round — make the call, or correct your own sentence.
      if (missing.length && !repaired) {
        repaired = true;
        console.log(
          `  [chat] verification: ${missing.length} claim(s) with no successful call — one repair round`
        );
        await recordToolEvent({
          conversationId: opts.conversationId ?? null,
          turnId,
          name: "verification",
          args: { claims: missing.map((c) => c.word) },
          ok: false,
          error: `unsupported claim(s): ${missing
            .map((c) => `${c.word} [${c.kind}]`)
            .join(", ")}`,
        });
        apiMessages.push({ role: "assistant", content: reply });
        apiMessages.push({ role: "user", content: repairInstruction(missing) });
        continue;
      }

      // Still unsupported after being told. NOT a reason to throw the answer away — it may be
      // useful in every other sentence — so the offending sentence is LABELLED and the rest kept.
      // Honesty as graceful degradation.
      if (missing.length) {
        await recordToolEvent({
          conversationId: opts.conversationId ?? null,
          turnId,
          name: "verification",
          args: { claims: missing.map((c) => c.word) },
          ok: false,
          error: `still unsupported after the repair round: ${missing
            .map((c) => `${c.word} [${c.kind}]`)
            .join(", ")}`,
        });
        return `${reply}\n\n${honestyLine(missing, reply)}`;
      }

      // THE MIRROR (2026-10-01): a write that HAPPENED, reported as a failure.
      //
      // His conversation of 2026-09-30: three `update_register` calls all returned ok — Linsen,
      // Kichererbsen, Spinat, Beeren, Orangensaft, each in the right place — and the summary said
      // "Nicht durchgegangen — das Register hat nichts dazugewonnen." Reading that, he repeats himself,
      // which is the whole frustration this thread exists to remove. It is the same class as a claim
      // with no call, in the other direction, so it gets the same treatment: one repair round, then an
      // honest label that says which call DID succeed.
      if (mismatches.length && !repaired) {
        repaired = true;
        console.log(
          `  [chat] verification: the reply reports a failed write while ${mismatches[0].wrote.join(", ")} succeeded — one repair round`
        );
        await recordToolEvent({
          conversationId: opts.conversationId ?? null,
          turnId,
          name: "verification",
          args: { reported_failed: mismatches.map((m) => m.sentence) },
          ok: false,
          error: `the reply reports a failed write, but these calls succeeded: ${mismatches[0].wrote.join(", ")}`,
        });
        apiMessages.push({ role: "assistant", content: reply });
        apiMessages.push({ role: "user", content: writeMismatchInstruction(mismatches) });
        continue;
      }
      if (mismatches.length) {
        await recordToolEvent({
          conversationId: opts.conversationId ?? null,
          turnId,
          name: "verification",
          args: { reported_failed: mismatches.map((m) => m.sentence) },
          ok: false,
          error: `still reporting a failed write after the repair round: ${mismatches
            .map((m) => m.sentence)
            .join(" | ")}`,
        });
        const wrote = mismatches[0].wrote.join(", ");
        return (
          `${reply}\n\n⚠️ Hinweis: Diese Antwort sagt, es sei nicht durchgegangen — der Aufruf war ` +
          `aber erfolgreich (${wrote}). Was wirklich passiert ist, steht unter Stats → „What I ` +
          `actually did“.`
        );
      }

      return reply;
    }

    if (choice.finish_reason === "tool_calls") {
      // ask_choice ends the turn and renders tappable buttons on the client.
      const askCall = choice.message.tool_calls?.find(
        (t) => t.function.name === "ask_choice"
      );
      if (askCall) {
        const args = JSON.parse(askCall.function.arguments) as {
          question?: string;
          options?: string[];
          mode?: "single" | "multi";
        };
        const payload = {
          mode: args.mode ?? "single",
          options: args.options ?? [],
        };
        // A BUTTON MAY NOT DELETE THE COACHING. The prose in this same message
        // is the reasoning itself — the evidence, the options weighed, the
        // recommendation. Returning only the question here is what turned a
        // thoughtful plan into "What should I add to today?" plus four buttons.
        // So the prose is kept and the question appended to it; the question is
        // dropped only when it merely repeats prose we already have.
        const prose = (choice.message.content ?? "").trim();
        const question = (args.question ?? "").trim();
        const head =
          prose && question && !prose.includes(question)
            ? `${prose}\n\n${question}`
            : prose || question;

        // The same check, WITHOUT a repair round: this exit ends the turn (the buttons ARE the
        // answer, and the marker has to stay last), so an unsupported sentence is labelled rather
        // than shipped silently or dropped.
        const missing = unsupportedClaims(head, calls);
        if (missing.length) {
          await recordToolEvent({
            conversationId: opts.conversationId ?? null,
            turnId,
            name: "verification",
            args: { claims: missing.map((c) => c.word) },
            ok: false,
            error: `unsupported claim in a reply that ended in a choice: ${missing
              .map((c) => `${c.word} [${c.kind}]`)
              .join(", ")}`,
          });
        }
        const body = missing.length ? `${head}\n\n${honestyLine(missing, head)}` : head;
        return `${body}${body ? "\n\n" : ""}[[CHOICES]]${JSON.stringify(payload)}`;
      }

      apiMessages.push(choice.message);

      const failed: string[] = [];
      for (const toolCall of choice.message.tool_calls ?? []) {
        const input = JSON.parse(toolCall.function.arguments) as Record<
          string,
          unknown
        >;
        const result = await executeTool(toolCall.function.name, input, {
          conversationId: opts.conversationId ?? null,
          turnId,
        });
        // What the verification pass is checked against — recorded with the SAME definition of
        // "worked" the log uses, so the two can never disagree.
        const ok = !resultFailed(result);
        calls.push({ name: toolCall.function.name, ok });
        if (!ok) failed.push(toolCall.function.name);

        apiMessages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: result,
        });
      }

      // RETRY BEFORE YOU GIVE UP (his request, 2026-10-07: "mehr Loops, mehr Iterationen … wenn
      // irgendwas nicht funktioniert, versuch es nochmal, auf eine andere Art"). A failed call is the
      // START of the work: the model is told which call failed and that another route exists, and it
      // gets to try again — two honest retries before it may report a failure, and never a success it
      // did not see. Without this the loop simply fed the error back and the model narrated defeat
      // (2026-10-07: "Aufgeräumt", then "die habe ich dir vorhin als aufgeräumt verkauft", after ONE try).
      if (failed.length && retryRounds < 2) {
        retryRounds++;
        console.log(
          `  [chat] retry: ${failed.join(", ")} failed — asking for another route (round ${retryRounds})`
        );
        await recordToolEvent({
          conversationId: opts.conversationId ?? null,
          turnId,
          name: "retry",
          args: { failed },
          ok: false,
          error: `${failed.join(", ")} failed — one more route before reporting it`,
        });
        apiMessages.push({ role: "user", content: retryInstruction(failed) });
      }
      continue;
    }

    break;
  }

  // THE LOOP HIT ITS CEILING (14 rounds). This used to return "I processed your request." — a
  // sentence that sounds like a report and contains no information at all, which is precisely the
  // class of answer the event log exists to expose. Say what happened, point at the record, and ask
  // where to continue.
  console.log(`  [chat] the tool loop hit its ceiling for turn ${turnId}`);
  await recordToolEvent({
    conversationId: opts.conversationId ?? null,
    turnId,
    name: "(turn)",
    args: null,
    ok: false,
    error: "the tool loop hit its ceiling of 14 rounds without reaching an answer",
  });
  return "I called several tools in a row and hit my limit, so I may have stopped halfway. What I actually did is in Stats → „What I actually did“. Tell me where to pick up and I will continue from there.";
}
