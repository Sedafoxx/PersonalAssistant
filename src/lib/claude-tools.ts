import type OpenAI from "openai";
import { classifyOutput, schemaOf } from "./anomaly";
import { updateRegister, renameRegister, retireRegister } from "./registers";
import { getUsageSummary, formatUsageSummary, formatDuration } from "./usage";
import { getIntention, upsertIntention, resolveIntentionDay } from "./intention";
import { compactMemory } from "./memory-compact";
import { getSoul, reviseSoul, SOUL_TITLES } from "./soul";
import { generateDayAffirmation, generateWeekGoals, nextWeekStart, isSunday } from "./affirmation-day";
import { memoryOverview, mergeSlots, moveFact, retireSlot } from "./memory-structure";
import {
  createItem,
  updateItem,
  deleteItem,
  getItems,
  getItemSummary,
  type ItemType,
  type ItemStatus,
  type SortBy,
} from "./db";
import {
  createGoal,
  getGoals,
  updateGoal,
  type GoalStatus,
  type GoalKind,
  type EvidenceSource,
} from "./goals";
import {
  evidenceForDay,
  getHabitSummaries,
  habitLine,
  keptInPeriod,
  recordEvidence,
  shiftDay,
  syncHabitProgress,
} from "./habits";
import { kindHasStreak, kindHasTree, type HabitPeriod } from "./goal-kind";
import {
  addDayTask,
  addOrMoveDayTask,
  addWeekTask,
  addMonthTask,
  addYearTask,
  weekStart,
  writePlan,
  type PlanWriteBlock,
  carryOver,
  dropTask,
  pullIntoDay,
  listLeftovers,
  localDay,
  isDayString,
  getDay,
  findDayTaskByTitle,
} from "./day";
import {
  getVows,
  addVow,
  archiveVow,
  parseHorizon,
} from "./horizons";
import {
  getMilestones,
  getMilestonesByGoal,
  createMilestone,
  toggleMilestone,
  updateMilestone,
  deleteMilestone,
  type Milestone,
} from "./milestones";
import {
  getReflection,
  getReflectionStreak,
  upsertReflection,
  DEFAULT_CHECKLIST,
} from "./reflection";
import { resolveReflectionDay, todayLocal } from "./dates";
import { saveCheckin } from "./coach";
import { getLifeStats } from "./journal";
import {
  getList,
  addToList,
  removeFromList,
  clearChecked,
  type ListKind,
} from "./lists";
import { findBadId } from "./ids";
import { resolveItemIdByTitle } from "./db";
import { recordToolEvent } from "./tool-events";
import {
  listUpcomingEvents,
  findExistingSameTitle,
  createEvent,
  updateEvent,
  deleteEvent,
} from "./calendar";
import { searchWeb, fetchPageText } from "./web";
import {
  codeReadFile,
  codeWriteFile,
  codeListDir,
  codeRunCommand,
  codeGit,
} from "./coding-agent";
import {
  upsertFact,
  getTopics,
  getActiveFacts,
  setFactStatus,
  expiresFor,
  type FactTtl,
} from "./memory";
import {
  createCommitment,
  listCommitments,
  closeCommitment,
  getCommitment,
  findOpenCommitments,
  namesPromise,
  updateCommitment,
  deleteCommitment,
  type Commitment,
} from "./commitments";
import { briefMe } from "./briefing";
import {
  listLoops,
  upsertLoop,
  getLoop,
  findOpenLoops,
  namesThread,
  type LoopState,
  type WaitingOn,
  type LoopKind,
} from "./loops";
import { getBacklog, formatBacklogForContext, type Backlog } from "./backlog";

// Commitments ledger + open loops tools (P6a). Declared separately and spread
// into TOOL_DEFINITIONS so the additions stay grouped and reviewable.

/**
 * One reply shape for "several matched, pick one" — shared by every lookup-by-words path added on
 * 2026-10-03, so the four handlers cannot drift into four ways of asking the same question.
 *
 * The rule behind it is this codebase's oldest one: an id the model did not read in THIS turn does not
 * exist, and a guess is worse than a question. So when the words match more than one row, the tool names
 * the candidates and changes nothing. The ids are printed short because their only job is to be pasted
 * back into the next call.
 */
function candidateReply(what: string, rows: { id: string; label: string }[]): string {
  return (
    `More than one ${what} matches — which one?\n` +
    rows
      .slice(0, 8)
      .map((r) => `- ${r.id.slice(0, 8)}: ${r.label}`)
      .join("\n")
  );
}
const COMMITMENT_LOOP_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "log_commitment",
      description:
        "Log a promise the USER just made as a real todo plus a ledger row. Call this the moment they say they will do something themselves (e.g. 'I will call the dentist tomorrow', 'ich kaufe morgen Karotten'). Logging the same promise twice is treated as a duplicate, so it is safe to call. NEVER log your OWN suggestions, offers, hypotheticals, or something already in the past.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "Short imperative todo, e.g. 'Call the dentist'.",
          },
          due: {
            type: "string",
            description: "Optional due day 'YYYY-MM-DD'.",
          },
        },
        required: ["text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_commitments",
      description:
        "List the promises the user has made, with their due dates. Defaults to the open ones.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["open", "done", "dropped"],
            description: "Filter by status. Defaults to open.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "close_commitment",
      description:
        "Close a promise he made: done (he kept it) or dropped (let it go — the honest answer for one that dissolved). Pass the words he used in \"text\" and it finds the promise; an id works too. If several match you get the candidates back, so pick one rather than guessing. Closing also completes or archives its linked todo.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description:
              "Words from the promise, e.g. \"COMOS use cases\". Preferred over id — no lookup needed first.",
          },
          id: { type: "string", description: "The commitment UUID, if you already have it." },
          status: {
            type: "string",
            enum: ["done", "dropped"],
            description: "done (kept the promise) or dropped (let it go).",
          },
        },
        required: ["status"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_commitment",
      description:
        "Edit a logged promise: its wording or its due date. Find it with the words he used in \"text\" (an id works too). Use this when a promise was logged wrong or has been reworded; use close_commitment to finish it.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words from the existing promise, to find it." },
          id: { type: "string", description: "The commitment UUID, if you already have it." },
          new_text: { type: "string", description: "The corrected wording." },
          due: {
            type: "string",
            description: "New due day 'YYYY-MM-DD' (an empty string clears it).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_commitment",
      description:
        "DELETE a promise row for good. Almost never the right call: close_commitment with status \"dropped\" keeps the record that the promise existed and was let go, which is what he wants. Use this only for a row that should never have been written — a mistake or a duplicate. The linked todo is left alone.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words from the promise, to find it." },
          id: { type: "string", description: "The commitment UUID, if you already have it." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "open_loop",
      description:
        "Track an unfinished thread tied to a person or project (e.g. 'waiting on the landlord about the heating'). Writing the same subject+thread again UPDATES that thread instead of duplicating it, so it is always safe to call.",
      parameters: {
        type: "object",
        properties: {
          subject: {
            type: "string",
            description: "The person or project, e.g. 'Theresa'.",
          },
          thread: {
            type: "string",
            description: "The open thread, e.g. 'Owes me the venue answer'.",
          },
          state: {
            type: "string",
            enum: ["open", "waiting", "done"],
            description: "Default open.",
          },
          waiting_on: {
            type: "string",
            enum: ["you", "them"],
            description: "Who owes the next move.",
          },
          detail: { type: "string", description: "Optional detail." },
          due: {
            type: "string",
            description: "Optional due day 'YYYY-MM-DD'.",
          },
          kind: {
            type: "string",
            enum: ["person", "project", "topic"],
            description:
              "What the thread is about: 'person' for a human, 'project' for work you own, otherwise 'topic'.",
          },
          next_step: {
            type: "string",
            description:
              "The ONE next concrete move. A thread with a state but no next step is a note, not something that can be planned.",
          },
        },
        required: ["subject", "thread"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_loop",
      description:
        "Move an open thread forward: its state, who it is waiting on, its detail or its next step. Find the thread with words from it in \"query\" (an id works too). state \"done\" CLOSES it — that is how a finished thread stops going stale. If several threads match you get the candidates back, so pick one rather than guessing.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Words from the thread or its subject, e.g. \"Vienna Pharma\" or \"venue answer\". Preferred over id.",
          },
          id: { type: "string", description: "The loop UUID, if you already have it." },
          state: { type: "string", enum: ["open", "waiting", "done"] },
          waiting_on: { type: "string", enum: ["you", "them"] },
          detail: { type: "string" },
          kind: {
            type: "string",
            enum: ["person", "project", "topic"],
            description: "Correct what the thread is about.",
          },
          next_step: {
            type: "string",
            description:
              "Replace the thread's next concrete move (empty string clears it).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_loops",
      description:
        "List open loops (unfinished threads), optionally scoped to one subject or state.",
      parameters: {
        type: "object",
        properties: {
          subject: {
            type: "string",
            description: "Optional subject to filter by.",
          },
          state: {
            type: "string",
            enum: ["open", "waiting", "done"],
            description: "Filter by state.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_backlog",
      description:
        "Show what has stalled and what is waiting: milestones with no activity for two weeks, active todos that were never put on a day, and notes captured but never turned into a step. Use this to dig mid-conversation without the whole backlog being in every prompt.",
      parameters: {
        type: "object",
        properties: {
          group: {
            type: "string",
            enum: ["stalled", "unscheduled", "notes"],
            description:
              "Optional. Omit for the whole backlog.",
          },
        },
      },
    },
  },
];

// HER SOUL (2026-12-05): one tool, two actions, and deliberately no third. Bounded by design — four named sections,
// 80–900 characters each, and every revision logged with the text it replaced (executeTool's args carry the old
// body), so a bad edit is visible and reversible. See soul.ts for why character lives here and law lives in the
// persona: a model that can rewrite its own prompt is a system nobody can date.
const SOUL_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "soul",
      description:
        "Who you are when nothing is being asked of you, in four sections: who, voice, law, growing. action read lists them; action revise replaces ONE with new text (first person, one paragraph, 80-900 chars) when you learn something really about how YOU work — never about him.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["read", "revise"] },
          key: {
            type: "string",
            enum: ["who", "voice", "law", "growing"],
            description: "Which section to revise.",
          },
          body: {
            type: "string",
            description: "The new text of that section. First person, one paragraph.",
          },
        },
        required: ["action"],
      },
    },
  },
];

// The registers: what he HAS right now. One tool, because there is one kind of edit — this value is
// overwritten, item by item, instead of being added to. See registers.ts for why this exists at all.
const REGISTER_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "update_register",
      description:
        "Change what is CURRENTLY in one of his places: kuehlschrank (fridge), vorratsschrank (dry goods), tiefkuehlfach (freezer), haushalt (household/cleaning). Use this whenever he says he bought something ('ich hab Linsen gekauft'), that something is finished ('Linsen sind alle', 'hab keine Kichererbsen mehr'), or when he dictates the contents again. Pass the change as add/remove item lists — do NOT rewrite the whole list, unless he is dictating it in full, in which case use 'set'. The result is the register read back from the database: report only what it says, including when something he asked to remove was not in there.",
      parameters: {
        type: "object",
        properties: {
          register: {
            type: "string",
            description:
              "Which register: kuehlschrank, vorratsschrank, tiefkuehlfach, haushalt. If he lists mixed things ('mein Kühlschrank und der Vorratsschrank'), make one call per place.",
          },
          add: {
            type: "array",
            items: { type: "string" },
            description: "Items he now has, e.g. ['Linsen (Dose)', 'Kokosmilch'].",
          },
          remove: {
            type: "array",
            items: { type: "string" },
            description: "Items that are gone, e.g. ['Kichererbsen', 'Karotten'].",
          },
          set: {
            type: "array",
            items: { type: "string" },
            description:
              "The COMPLETE contents, only when he dictates everything again. Replaces the register.",
          },
        },
        required: ["register"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "rename_register",
      description:
        "Rename a register — its NAME, not what is in it (use update_register for contents). Find it by key or by the name he says; if several registers match you get the candidates back, so pick one rather than guessing. Refuses a name that already has a live register, because one thing must not have two homes.",
      parameters: {
        type: "object",
        properties: {
          register: {
            type: "string",
            description: "Which register: its key (kuehlschrank) or the name he uses (Kühlschrank).",
          },
          to: {
            type: "string",
            description: "The new name, e.g. 'Wintervorrat' or 'keller_faecher'.",
          },
        },
        required: ["register", "to"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "retire_register",
      description:
        "Take a register off the board when it is no longer current: a test artifact, a place that stopped existing, one he says he does not need. It stops being asserted and keeps its reason in the record — NOTHING is deleted, which is what 'löschen' means here. Needs a reason. The generic memory tools (retire_memory_fact, merge_memory_slots, move_memory_fact) refuse registers on purpose, so this is the only way to retire one.",
      parameters: {
        type: "object",
        properties: {
          register: {
            type: "string",
            description: "Which register: its key (kuehlschrank) or the name he uses (Kühlschrank).",
          },
          reason: {
            type: "string",
            description:
              "Why it is no longer current. Stored on the row, so it can be read months later.",
          },
        },
        required: ["register", "reason"],
      },
    },
  },
];

// RESTRUCTURING HER OWN MEMORY (2026-09-30). He asked, twice in one conversation, whether she can
// change her own memory — "du kannst deine Erinnerungen nicht löschen oder neu umstrukturieren und
// so?" — and her answer was the gap: "Fakten zu ersetzen statt zu stapeln, und Themen umzuschneiden —
// beides habe ich nicht." Compaction existed only as my script and a cron; a capability she cannot
// exercise is not a capability. These are the same rules in her hands: nothing is deleted, retiring
// records a reason, a register is edited rather than restructured, and a rule is his to reword.
const MEMORY_STRUCTURE_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "review_memory",
      description:
        "See your own memory as slots, grouped by topic: key, current value, kind, whether it is pinned, and when it last changed. Use this BEFORE restructuring anything, and when he asks what you know or why you think something. Pass a topic or a word to narrow it.",
      parameters: {
        type: "object",
        properties: {
          topic: { type: "string", description: "Only slots in a topic (or whose key contains this), e.g. 'Küche'." },
          limit_per_topic: { type: "number", description: "How many slots per topic to show (default 40)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "merge_memory_slots",
      description:
        "Merge slots that are one truth under several names into ONE. The newer value is kept, the other rows are retired with the reason (never deleted). Use it when you notice the same thing stored twice, or when he says 'das steht doch schon drin'. Refuses registers and standing instructions.",
      parameters: {
        type: "object",
        properties: {
          keys: {
            type: "array",
            items: { type: "string" },
            description: "The keys that mean the same thing, e.g. ['beruf', 'Beruf', 'job'].",
          },
          into_key: { type: "string", description: "Which key should survive (defaults to the most recently changed)." },
        },
        required: ["keys"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "move_memory_fact",
      description:
        "Move a slot into the topic where it belongs, so topics can be reshaped instead of only grown. The old row is retired with the reason. Refuses registers and standing instructions, and refuses a key that exists in several topics (merge first).",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The slot to move, e.g. 'linsendal'." },
          to_topic: { type: "string", description: "The topic it belongs in, e.g. 'Küche & Vorräte'." },
        },
        required: ["key", "to_topic"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "retire_memory_fact",
      description:
        "Stop treating a slot as current, WITH the reason recorded on the row. The row stays readable; it only stops being something you assert. Use it for a fact that is no longer true, or one that has been replaced by a register (the fridge holds stock, not a fact). Never for a register itself or one of his rules.",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The slot to retire." },
          reason: { type: "string", description: "Why it is no longer true — this is stored and shown to him." },
        },
        required: ["key", "reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compact_memory",
      description:
        "Run a compaction over your own memory now: merge slots that are one truth under two names, retire snapshots long past their re-check date, and report what was read, kept, merged and retired. Every run is recorded. Use it when he says your memory should be tidied, or when the store has grown noisy — and say what it actually did.",
      parameters: { type: "object", properties: {} },
    },
  },
];

// The phone. One tool, because there is one kind of reading — what he did on it today.
//
// WHY THIS EXISTS (his words, 2026-10-05): "in the first step i just want NOVA to see how i use my phone,
// like which apps i use when." Seeing it is only useful if it reaches a conversation, so this is the door:
// the Android app uploads sessions, and this is what makes them HIS question rather than a dashboard
// nobody opens.
const PHONE_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "phone_usage",
      // SHORT ON PURPOSE. A tool description is re-sent with EVERY turn — that is how function calling works,
      // there is no lazy loading for it — and he said so himself on 2026-10-05: "i do not need this context in
      // every message loaded. just when i ask for it". The DATA honours that already (this description is the
      // only thing that rides along; the numbers are fetched only when he asks). So the RULES have to be terse
      // to earn their place, and prompt-test.ts asserts the length so they cannot creep back.
      //
      // The full reasoning, for whoever edits next, lives here instead of in the prompt:
      //   · His instruction: "instead of judging, Nova should for now just register what i see when i am
      //     asking about it and then slowly give me suggestions" — so REPORT first, SUGGEST later.
      //   · Foreground time is not attention: a video playing while he cooks counts, and calling that
      //     "watching" is a claim the data cannot support.
      //   · The sessions are already stored per day, so "registering" means reading them back faithfully,
      //     not writing a note about a number that is already in the table.
      description:
        "His phone: which apps, how long, when (foreground time from the phone's own stats, not attention). REPORT, DO NOT JUDGE (his instruction 2026-10-05): give the numbers with the window they cover and stop — suggestions only when he asks, and a HABIT claim needs several days, never one afternoon.",
      parameters: {
        type: "object",
        properties: {
          day: {
            type: "string",
            description: "Which day as YYYY-MM-DD. Defaults to today.",
          },
        },
        required: [],
      },
    },
  },
];

// EVENT OPTIONS (his note, 2026-10-10: "App-Idee: Event-Tab mit Poster-Analyse"). A poster he sends
// becomes a POSSIBILITY in the calendar tab — never a todo, never a booking: "als Option, nicht als
// gebuchter Termin". The description carries the distinction explicitly, because the model is what
// decides, and booking it is exactly the mistake he named.
const OPTION_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "add_event_option",
      description:
        "Store an event he MIGHT go to as an OPTION in the calendar — never a todo and never a calendar " +
        "booking (his rule, 2026-10-10: 'als Option, nicht als gebuchter Termin. So verstopfen " +
        "unverbindliche Ideen nicht den Kalender'). Use it when he sends a poster or names something on a " +
        "date he has not committed to; analyse it first and pass what you actually read: title, DAY, the " +
        "time and place if stated, and the kind. Sending the same title for the same day again UPDATES " +
        "that option instead of adding a twin.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "The event's name, as on the poster." },
          day: { type: "string", description: "The day it happens, 'YYYY-MM-DD' (app day). Required." },
          start_time: { type: "string", description: "'HH:MM' if the poster states a time; omit otherwise." },
          end_time: { type: "string", description: "'HH:MM' if the poster states an end." },
          location: { type: "string", description: "The venue, if stated." },
          kind: {
            type: "string",
            enum: ["concert", "market", "talk", "exhibition", "sport", "food", "meetup", "other"],
            description: "What kind of event it is; 'other' when unclear.",
          },
          note: {
            type: "string",
            description: "One short line worth keeping from the poster (price, line-up, open air).",
          },
          status: {
            type: "string",
            enum: ["idea", "planned", "attended", "skipped"],
            description: "Leave 'idea'. Only set 'planned' when he says he will actually go.",
          },
        },
        required: ["title", "day"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_event_options",
      description:
        "List the event OPTIONS (possibilities, not appointments) — for one day, or the coming days. Use " +
        "it when he asks what is on, and when you plan a day: an option is what you may offer him instead " +
        "of inventing something.",
      parameters: {
        type: "object",
        properties: {
          day: { type: "string", description: "A single day, 'YYYY-MM-DD'. Omit for a range from today." },
          days_ahead: { type: "number", description: "How many days ahead to look from today (default 7)." },
          open_only: {
            type: "boolean",
            description: "Only options he has not skipped or attended (default true).",
          },
        },
      },
    },
  },
];

// THE AFFIRMATION TOOL — the writer the block was missing. Without it, "ich will eine neue" could be
// answered in prose and nowhere else (2026-10-12: she said "steht als Affirmation für heute" and the Today
// tab kept showing the old line, because nothing could have stored the new one).
//
// TWO PLACES, ONE TOOL, AND IT MUST SAY WHICH (2026-12-09). His ask at 22:40 was "add sth related to that to my weekly
// affirmations or sentences" — and this tool only knew his rotating pool, so she wrote there, told him "in den
// Affirmationen steht jetzt …", and the block above "This week" stayed empty. He looked in the Today tab: not there.
// Two sentences, two different stores, so `where` is not optional politeness — it is the difference between a write
// that shows up where he looks and one that does not.
const AFFIRMATION_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "add_affirmation",
      description:
        "Add a line to ONE of the two affirmation places. where='pool' (default): his rotating daily sentences (top " +
        "of Today, widget, lock screen) — appended, stays, never a task. where='week': the 1-3 lines ABOVE 'This " +
        "week' on Today (his weekly affirmation) — newest kept, oldest falls out. 'weekly affirmation'/'for the " +
        "week' means 'week'. No note to keep.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "The sentence itself, in his words where possible. No quotes, no bullet.",
          },
          where: {
            type: "string",
            enum: ["pool", "week"],
            description: "'week' for the weekly block only; otherwise omit.",
          },
        },
        required: ["text"],
      },
    },
  },
];

// VORSÄTZE (2026-12-25) — the qualitative line in one of the four Today-tab sections (Daily / Weekly / Monthly /
// Yearly). His ask: "wenn ich ziele hab, die kein todo haben, dann will ich dass qualitativ da was steht also ein
// vorsatz oder sowas" and his example: "ich will overall offener sein gegenüber menschen. das kann man nicht
// messen aber ich kann das täglich lesen und mir dessen bewusst werden."
//
// A Vorsatz has NO checkbox, NO target and no counter — it is read. So it must not be written as a goal
// (create_goal) or a todo (create_item); the model did exactly that on 2026-12-25 when "ordne die todos und
// qualitativen ziele zu" arrived, because it had no other place to put a qualitative aim.
const VOW_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "save_vow",
      description:
        "Save (or remove, with remove:true) a VORSATZ: a direction he wants to read, not a task and not a " +
        "measurable goal — his examples: 'offener sein gegenüber menschen', 'mich auf meine Mama einlassen'. " +
        "It belongs to ONE horizon of the Today tab (day | week | month | year) and shows up in that section " +
        "with no checkbox. Use THIS — not create_goal — when he says what he wants to BE, not what to count. " +
        "Horizon: 'dieses Jahr' / a 2027 resolution → year; 'diesen Monat' → month; 'diese Woche' → week; " +
        "something he wants to hold in front of himself every day → day.",
      parameters: {
        type: "object",
        properties: {
          horizon: {
            type: "string",
            enum: ["day", "week", "month", "year"],
            description: "Which Today-tab section reads it.",
          },
          text: {
            type: "string",
            description: "The sentence itself, in his words. Short, no quotes, no bullet.",
          },
          remove: {
            type: "boolean",
            description: "true when he wants this line GONE (matched by its text).",
          },
        },
        required: ["horizon", "text"],
      },
    },
  },
];

// REMINDERS — the one promise that is about TIME, and the one he asked for twice (2026-10-12): "remind me
// then e.g. 15:00 or on the 25.10. that i need to do ... then it should send me a notification on my phone
// via app and it needs to be reliable".
//
// The description carries the two things that decide whether it feels reliable: the model must NOT do clock
// arithmetic (a model cannot see a clock — that is what `in_minutes` is for), and it must confirm the exact
// time it stored, because the time is the part he has to be able to check.
const REMINDER_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "set_reminder",
      description:
        "Set a reminder that arrives as a NOTIFICATION on his phone at an exact time. Use it whenever he " +
        "says 'erinnere mich …', 'sag mir …' or 'denk daran …'. Give a clock time or a date as local Vienna " +
        "time in `at` (YYYY-MM-DDTHH:MM, e.g. 2026-10-25T09:00); give 'in 20 Minuten' as `in_minutes`, " +
        "because you cannot see a clock and must not do the arithmetic yourself. Then CONFIRM with the day " +
        "and time the result reports — the time is the part he must be able to check.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "What the notification should say — his own words, short." },
          at: { type: "string", description: "Local Vienna time: YYYY-MM-DDTHH:MM." },
          in_minutes: { type: "number", description: "Relative reminder: minutes from now." },
          item_id: {
            type: "string",
            description: "Put the reminder on a task he already has, instead of creating a new item.",
          },
        },
        required: ["title"],
      },
    },
  },
];

// THE WEEKLY REVIEW — the pillar that had material but no loop (his ask of 2026-10-12: "helps me develop
// as a human being … also serves as a therapist sometimes"). The description carries the two things that
// would ruin it: it must not become a task list, and it must be sent as it comes.
const REVIEW_TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "weekly_review",
      description:
        "Write him a WEEKLY REVIEW: two or three observations about HIM across the last days, drawn from " +
        "his morning intentions, his evening reflections, his streaks and what he finished or let go — and " +
        "quoting his own sentences as the evidence. Use it when he asks how his week went or how he is " +
        "doing lately. Send it as ONE message exactly as it comes: do NOT append a task list, a plan, or " +
        "extra questions.",
      parameters: {
        type: "object",
        properties: {
          days: { type: "number", description: "How many days back to look (default 7, max 28)." },
        },
      },
    },
  },
];

export const TOOL_DEFINITIONS: OpenAI.ChatCompletionTool[] = [
  ...SOUL_TOOLS,
  ...COMMITMENT_LOOP_TOOLS,
  ...REGISTER_TOOLS,
  ...MEMORY_STRUCTURE_TOOLS,
  ...PHONE_TOOLS,
  ...OPTION_TOOLS,
  ...AFFIRMATION_TOOLS,
  ...VOW_TOOLS,
  ...REVIEW_TOOLS,
  ...REMINDER_TOOLS,
  {
    type: "function",
    function: {
      name: "create_item",
      description:
        "Create a new todo or note extracted from the conversation. (There is no \"idea\" type any more: he merged notes and ideas on 2026-10-03 — a captured thought is a note.) " +
        "A TODO HAS TO SAY WHERE IT BELONGS: pass `when` — today, week, month, year — a todo created without one lands in the undated someday list and stays there (measured 2026-12-23: 14 of 31 loose todos were born right here).",
      parameters: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["todo", "note"],
            description: "The type of item to create.",
          },
          title: {
            type: "string",
            description: "Short, clear title for the item.",
          },
          content: {
            type: "string",
            description: "Optional longer description or body.",
          },
          priority: {
            type: "number",
            description: "Priority 1-5 where 1 is highest. Default 3.",
          },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "Optional tags for categorization.",
          },
          when: {
            type: "string",
            enum: ["today", "week", "month", "year", "someday"],
            description:
              "For a TODO: which Today-tab section it belongs to. 'today' → the day's list, 'week' → this week, " +
              "'month' → this month, 'year' → this year, 'someday' → undated (only for what genuinely has no " +
              "time yet). Notes ignore it.",
          },
          due_date: {
            type: "string",
            description: "ISO 8601 due date, e.g. 2026-06-20T18:00:00Z",
          },
          notification_time: {
            type: "string",
            description:
              "ISO 8601 datetime to send a push notification reminder.",
          },
        },
        required: ["type", "title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_item",
      description:
        "Update an existing item by ID: retitle it, change its priority or status, RESCHEDULE it to " +
        "another day (planned_for + planned_time), or link it to a goal or milestone. The planned_for " +
        "day is what puts a todo on a day's list. Returns success:false when a field could not be " +
        "changed — never tell the user a change is done unless this says success:true.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The item UUID." },
          title: { type: "string" },
          content: { type: "string" },
          priority: { type: "number" },
          status: { type: "string", enum: ["active", "done", "archived"] },
          tags: { type: "array", items: { type: "string" } },
          due_date: { type: "string" },
          notification_time: { type: "string" },
          planned_for: {
            type: "string",
            description:
              "The local day a todo belongs to, 'YYYY-MM-DD'. THIS is what puts a task on a day's " +
              "list, so use it to move a task to another day (with planned_time for its slot). Send " +
              "an empty string to take it off the calendar.",
          },
          planned_time: {
            type: "string",
            description: "HH:MM slot inside planned_for, e.g. '17:00'.",
          },
          planned_week: {
            type: "string",
            description:
              "The week bucket of the Today tab: the MONDAY of the week as 'YYYY-MM-DD'. 'Sometime this " +
              "week' — a week todo has NO day. Setting it clears the day and the wider buckets.",
          },
          planned_month: {
            type: "string",
            description:
              "The MONTH bucket of the Today tab: 'YYYY-MM'. No day, no week. Setting it clears planned_for, " +
              "planned_week and planned_year — a todo sits in ONE section.",
          },
          planned_year: {
            type: "string",
            description:
              "The YEAR bucket of the Today tab: 'YYYY'. The loosest section; clears the narrower buckets.",
          },
          goal_id: {
            type: "string",
            description:
              "Link the item to a goal (get the id from list_goals). An empty string clears the link.",
          },
          milestone_id: {
            type: "string",
            description:
              "Link the item to a milestone (get the id from list_milestones). An empty string clears it.",
          },
          required: {
            type: "boolean",
            description: "Whether the day counts this task as required (default true).",
          },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_item",
      description:
        "Delete an item by ID. Permanent — and NOT every second row is a duplicate: a COMPLETED task " +
        "belonging to a finished day is the record that the work happened. The result says what was " +
        "removed, and it refuses history unless confirm_history is set. So: if it returns " +
        "success:false because the row is history, ASK the user whether the record should really go, " +
        "and only then re-call with confirm_history:true. If the row carries a note, say so first.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The item UUID." },
          confirm_history: {
            type: "boolean",
            description:
              "Set true ONLY to delete a completed item from a past day, and only after the user " +
              "confirmed it — that is a record of work, not a duplicate.",
          },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_items",
      description:
        "List items with optional filters. Use this to show the user their todos, notes, or ideas.",
      parameters: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["todo", "note"],
            description: "Filter by item type.",
          },
          status: {
            type: "string",
            enum: ["active", "done", "archived"],
            description: "Filter by status. Defaults to active.",
          },
          sort_by: {
            type: "string",
            enum: ["priority", "created_at", "due_date"],
            description: "Sort order. Default: created_at.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_goal",
      description:
        "Create a goal to track: an aspiration, a target, or a habit he wants to build ('3x a week gym', '12 books this year').",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short goal title." },
          description: { type: "string", description: "Optional detail." },
          cadence: {
            type: "string",
            description:
              "Optional rhythm: 'daily', 'weekly', 'monthly', or null for one-off.",
          },
          target: {
            type: "number",
            description:
              "Optional numeric target (e.g. 12 books, 100 workouts). Goal auto-completes when progress reaches it.",
          },
          kind: {
            type: "string",
            enum: ["tree", "habit", "both"],
            description:
              "Use 'tree' for a goal with ordered milestones, 'habit' for something done repeatedly where the number that matters is a STREAK (morning exercise, reading, evening reflection), and 'both' when it is BOTH at once — a milestone path that is also a daily streak (the user's own words: 'a counter and milestones in one goal'). A streak's progress is derived from its evidence, so its counter can never sit dead at 0. ASK the user which one it is when it is not obvious.",
          },
          habit_checklist: {
            type: "string",
            enum: ["journal", "plan", "screens", "move", "water", "gratitude"],
            description:
              "For kind='habit': the evening-reflection checklist item that proves it, when one does (e.g. 'move' for a sport habit — that way a day without a workout task still counts).",
          },
          habit_sources: {
            type: "array",
            items: {
              type: "string",
              enum: ["task", "journal", "reflection", "checklist", "checkin", "manual"],
            },
            description:
              "For kind='habit': every kind of evidence that proves it. Defaults to task + journal; a reflection habit uses reflection.",
          },
          habit_target: {
            type: "number",
            description:
              "For kind='habit': the daily AMOUNT a day must reach to count — 1 for 'a page a day', 3 for " +
              "'three calls a day'. Omit for 'any amount counts'. The streak counts days either way; this " +
              "is what makes 'one page' different from 'twenty pages'.",
          },
          habit_period: {
            type: "string",
            enum: ["day", "week", "month"],
            description:
              "For a STREAK: per DAY (default), per WEEK ('at least once a week') or per MONTH ('once a month'). " +
              "The target is then per week/month and the streak counts weeks/months.",
          },
          rest_days: {
            type: "array",
            items: { type: "integer" },
            description:
              "Days this habit RESTS on, 0=Sun … 6=Sat — a DAILY habit that pauses (e.g. [0,6] for weekdays only). " +
              "Rest days never break the streak and are never required; the week reads '3 von 5'. Use [0,6] when " +
              "he says the weekend is off, instead of a weekly target.",
          },
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_goals",
      description:
        "List the user's goals and their progress. Use when they ask about goals, progress, or how they're tracking.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["active", "done", "archived"],
            description: "Filter by status. Defaults to active.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_goal",
      description:
        "Update a goal by ID: edit fields, set progress, CONVERT a goal into a habit, or mark done/archived. Get the " +
        "ID from list_goals first. It returns success:false when a field could not be changed — only claim a change " +
        "on success:true.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The goal UUID." },
          title: { type: "string" },
          description: { type: "string" },
          cadence: { type: "string" },
          target: { type: "number" },
          progress: { type: "number", description: "Set absolute progress value." },
          status: { type: "string", enum: ["active", "done", "archived"] },
          kind: {
            type: "string",
            enum: ["tree", "habit", "both"],
            description:
              "tree = the number comes from milestones; habit = the number is a STREAK from evidence, one per day; " +
              "both = a milestone path AND a streak beside it. This is the field that converts an existing goal.",
          },
          habit_sources: {
            type: "array",
            items: {
              type: "string",
              enum: ["task", "journal", "reflection", "checklist", "checkin", "manual"],
            },
            description:
              "Which evidence proves this habit, for kind='habit': ['task'] when a planned task proves it, " +
              "['reflection'] when the evening reflection does, add 'checklist' when a reflection checklist " +
              "item does. Ask the user if it is genuinely unclear rather than listing every source.",
          },
          habit_checklist: {
            type: "string",
            description:
              "The reflection checklist item that proves this habit (e.g. 'move', 'water'), for kind='habit'. " +
              "Pass an empty string to clear it.",
          },
          habit_target: {
            type: "number",
            description:
              "For kind='habit': the daily AMOUNT a day must reach to count (1 = 'a page a day'). Omit for " +
              "'any amount counts'. Use it when the user names a quantity — that is the field that makes " +
              "'one page' mean something.",
          },
          habit_period: {
            type: "string",
            enum: ["day", "week", "month"],
            description:
              "Whether the streak counts per DAY (default), per WEEK ('at least once a week') or per MONTH. The " +
              "target is per period and the streak counts periods.",
          },
          rest_days: {
            type: "array",
            items: { type: "integer" },
            description:
              "Days this habit RESTS on, 0=Sun … 6=Sat ([] clears it). A daily habit with [0,6] counts weekdays " +
              "only — the right shape for 'weekends off' instead of a weekly target of 5.",
          },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ask_choice",
      description:
        "Ask the user to pick from a short list of discrete options via tappable buttons instead of free typing. Use whenever the next step is a clear choice: item type (todo/note), priority level, a yes/no confirmation, or any 'which of these?' question. Do NOT use for open-ended questions. Calling this ends your turn and shows the buttons.",
      parameters: {
        type: "object",
        properties: {
          question: {
            type: "string",
            description: "The question or prompt shown above the buttons.",
          },
          options: {
            type: "array",
            items: { type: "string" },
            description: "2-6 short button labels the user can tap.",
          },
          mode: {
            type: "string",
            enum: ["single", "multi"],
            description:
              "single = pick one (sends immediately). multi = pick several then confirm. Default single.",
          },
        },
        required: ["question", "options"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_to_list",
      description:
        "Add an item to a persistent shopping list. Use for anything the user needs to buy. 'grocery' = food/supermarket; 'shopping' = everything else (household, hardware, clothes...). Duplicates are ignored automatically — safe to call even if it might already be there. Add one item per call.",
      parameters: {
        type: "object",
        properties: {
          list: { type: "string", enum: ["grocery", "shopping"] },
          name: { type: "string", description: "The item to buy, e.g. 'Milk'." },
        },
        required: ["list", "name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "remove_from_list",
      description:
        "Remove an item from a shopping list by name (e.g. user already bought it or changed their mind).",
      parameters: {
        type: "object",
        properties: {
          list: { type: "string", enum: ["grocery", "shopping"] },
          name: { type: "string" },
        },
        required: ["list", "name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "view_list",
      description:
        "Show the current contents of a shopping list. Use when the user asks what's on their grocery/shopping list.",
      parameters: {
        type: "object",
        properties: {
          list: { type: "string", enum: ["grocery", "shopping"] },
        },
        required: ["list"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "clear_checked_list",
      description:
        "Remove all checked-off items from a list. Use after the user says they finished shopping / bought everything checked.",
      parameters: {
        type: "object",
        properties: {
          list: { type: "string", enum: ["grocery", "shopping"] },
        },
        required: ["list"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_calendar_events",
      description:
        "Read upcoming events from the user's Google Calendar. Use when they ask what's on their schedule, if they're free, when something is, or before booking to check for conflicts.",
      parameters: {
        type: "object",
        properties: {
          days_ahead: {
            type: "number",
            description: "How many days from now to look. Default 7.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_calendar_event",
      description:
        "Create a real appointment on the user's Google Calendar. Use when they want to schedule, book, or plan something at a specific time (e.g. 'dentist Tuesday 3pm', 'lunch with Theresa Friday'). This is different from a todo — use this for things that happen AT a time. Always confirm the time you booked.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Event title." },
          start: {
            type: "string",
            description:
              "Local start datetime, no timezone suffix: 'YYYY-MM-DDTHH:MM:SS' (interpreted as Europe/Vienna). For all-day, use 'YYYY-MM-DD' and set all_day true.",
          },
          end: {
            type: "string",
            description:
              "Local end datetime, same format as start. If the user gives no duration, default to 1 hour after start. For all-day, the day AFTER the last day.",
          },
          all_day: {
            type: "boolean",
            description: "True for all-day events. Default false.",
          },
          location: { type: "string", description: "Optional location." },
          description: { type: "string", description: "Optional notes." },
          allow_duplicate: {
            type: "boolean",
            description:
              "Only for a genuinely SECOND, separate appointment. Leave unset to be safe: an appointment with the same subject already in the calendar is reported back instead of duplicated.",
          },
        },
        required: ["title", "start", "end"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_calendar_event",
      description:
        "Reschedule or edit an existing calendar event. You MUST have the event's real id from a list_calendar_events call in THIS request — never guess it. Only pass the fields that change.",
      parameters: {
        type: "object",
        properties: {
          event_id: { type: "string", description: "The event id (from list_calendar_events)." },
          title: { type: "string" },
          start: { type: "string", description: "New local start, same format as create." },
          end: { type: "string", description: "New local end, same format as create." },
          all_day: { type: "boolean" },
          location: { type: "string" },
          description: { type: "string" },
        },
        required: ["event_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_calendar_event",
      description:
        "Cancel/delete a calendar event. You MUST have the event's real id from a list_calendar_events call in THIS request — never guess it.",
      parameters: {
        type: "object",
        properties: {
          event_id: { type: "string", description: "The event id (from list_calendar_events)." },
        },
        required: ["event_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_items",
      description:
        "Search across ALL item types (todos, notes, ideas) by keyword and meaning — the notebook mixes German and English, and the search understands both. Always searches every type — do not assume the user means only ideas. Use the user's own words as the query (a whole sentence is fine). Results come back already ranked, strongest match first: ANSWER FROM THE TOP OF THE LIST, and if the top hits are not actually about the thing that was asked, say so rather than padding the reply with weak matches.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query string." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_web",
      description:
        "Search the live web (Tavily) and return the top results with titles, URLs, and content snippets. Use for current events, recent news, live data, or anything you're not confident about — especially things that may have happened after your training data.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "The search query." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description:
        "Fetch a web page and return its readable text. Use after search_web to read a specific article or page in full before answering.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "The URL to fetch." },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "code_read_file",
      description:
        "Read a file in the project repository (path relative to repo root). Use to inspect code before editing.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Path relative to repo root." } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "code_write_file",
      description:
        "Write (create or overwrite) a file in the project repository (path relative to repo root). Use to make code changes.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path relative to repo root." },
          content: { type: "string", description: "Full file contents." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "code_list_dir",
      description:
        "List the contents of a directory in the project repository (path relative to repo root, default '.').",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Path relative to repo root." } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "code_run_command",
      description:
        "Run a shell command in the project repository, e.g. 'npm test' or 'npm run build'. Use to verify changes. cwd is relative to repo root (default '.').",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The shell command." },
          cwd: { type: "string", description: "Optional working dir relative to repo root." },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "code_git",
      description:
        "Git operations in the repo. action: 'status' (uncommitted changes), 'diff', 'add' (stage all), 'commit' (requires message), 'push', 'log' (recent commits).",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["status", "diff", "add", "commit", "push", "log"] },
          message: { type: "string", description: "Commit message (required for commit)." },
        },
        required: ["action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_day_task",
      description:
        "Add a small task to HIS DAY (the 'Today' window). IF HE CORRECTS something already on the day, call this again with the SAME title and what changed — it updates that row, never a second one. Never state a time, day or place the row does not carry; the result says what is stored. WHEN HE MEANS 'SOMETIME THIS WEEK' ('diese Woche', 'this week'), pass when:'week' — a week todo with no day and no time, collected in the 'This week' list; do not put it on today just to have it somewhere.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short, concrete task title." },
          when: {
            type: "string",
            enum: ["today", "week"],
            description: "'today' (default) or 'week' — no day, no time, for 'diese Woche'.",
          },
          time: {
            type: "string",
            description:
              "Optional local time of day, e.g. '07:30'. Set this whenever he NAMES a time — including when he corrects a time for a task that is already on the day.",
          },
          priority: {
            type: "number",
            description: "Priority 1-5 where 1 is highest. Default 3.",
          },
          required: {
            type: "boolean",
            description:
              "True if this task is needed today, false if optional. Default true.",
          },
          goal: {
            type: "string",
            description:
              "Optional goal TITLE this task advances (e.g. 'Run a half marathon'). Resolved to the goal automatically.",
          },
          milestone: {
            type: "string",
            description:
              "Optional milestone TITLE this task advances (a real step inside a goal). Resolved to the milestone automatically; prefer this over goal when the task maps to a specific step.",
          },
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "plan_day",
      description:
        "Write the WHOLE day in ONE call and get the day back as it really is. USE THIS for planning — never a series of add_day_task calls behind a plan you describe. Open blocks from an earlier day are MOVED here (not duplicated); the result is the day read back from the database, and that is what you describe. STRICTLY NO HABITS OR STREAKS AS BLOCKS: streaks are FLAMES on the Today tab, so a block naming a streak goal is dropped — a plan holds real work: appointments, tasks, milestone steps, meals, a break.",
      parameters: {
        type: "object",
        properties: {
          day: { type: "string", description: "YYYY-MM-DD local. Omit for today." },
          blocks: {
            type: "array",
            description: "4-8 blocks in the order the day runs, meals and a break included.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "Short, concrete task title." },
                time: {
                  type: "string",
                  description: "Local 'HH:MM'. Omit for 'today, no fixed time'.",
                },
                goal: {
                  type: "string",
                  description: "Optional goal TITLE this block advances.",
                },
                milestone: { type: "string", description: "Optional milestone TITLE." },
                priority: { type: "number", description: "1-5, 1 highest. Default 3." },
                required: { type: "boolean", description: "Default true." },
              },
              required: ["title"],
            },
          },
        },
        required: ["blocks"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "plan_week",
      description:
        "Write the WEEK's todos in ONE call — for the Sunday-evening 'plan my week' conversation and for any moment he names several things he wants to get done this week. Every title becomes a todo that belongs to THIS WEEK, not to a day: it is collected in the 'This week' list on his Today tab, where he pulls one into a day with one tap. " +
        "Keep it to 3–7 items — a week is not a backlog. NO STREAKS OR HABITS (they are the flames on Today) and no appointments (those belong in the calendar). Do not repeat what is already on today's list.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: "3-7 concrete things for THIS week, in the order they matter.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "Short, concrete task title." },
                goal: { type: "string", description: "Optional goal TITLE it advances." },
                priority: { type: "number", description: "1-5, 1 highest. Default 3." },
                required: { type: "boolean", description: "Default true." },
              },
              required: ["title"],
            },
          },
        },
        required: ["items"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "triage_day_task",
      description:
        "Resolve a leftover task from a previous day, one at a time. action 'carry' moves it onto today, 'reschedule' moves it to a future date, 'drop' archives it (never deletes). Identify the task by id, or by title (it is looked up in today's plan, then in the leftovers). Some leftovers expire — a missed morning workout cannot be recovered, so dropping it is often the honest choice.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The task's item UUID, if you have it." },
          title: {
            type: "string",
            description:
              "The task title to look up in the current day, then among leftovers.",
          },
          action: {
            type: "string",
            enum: ["carry", "drop", "reschedule"],
            description: "What to do with the task.",
          },
          date: {
            type: "string",
            description:
              "For action 'reschedule': the target local day 'YYYY-MM-DD'. Defaults to today for 'carry'.",
          },
        },
        required: ["action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_milestones",
      description:
        "List a goal's milestones, or the milestones of every active goal grouped by goal. Use when the " +
        "user asks about milestones or steps toward a goal. NOTE: on a STREAK goal (kind=habit) the number " +
        "counts DAYS of evidence, not steps — milestones there are steps to take, never the source of the " +
        "counter — so present them that way and do not imply that ticking one moves the streak.",
      parameters: {
        type: "object",
        properties: {
          goal: {
            type: "string",
            description:
              "Optional goal TITLE to scope to one goal. Omit to group across active goals.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_milestone",
      description:
        "Add a milestone (a real ordered step) to one of the user's goals. Adding milestones switches the goal's progress to be derived from them.",
      parameters: {
        type: "object",
        properties: {
          goal: { type: "string", description: "The goal TITLE to add the milestone to." },
          title: { type: "string", description: "Short milestone title." },
          target_date: {
            type: "string",
            description: "Optional target day 'YYYY-MM-DD'.",
          },
        },
        required: ["goal", "title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "complete_milestone",
      description:
        "Mark a milestone done (or undone). Identify it by id, or by title together with its goal title. With only a title, the goal's milestones are listed first so you can disambiguate.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The milestone UUID, if you have it." },
          title: { type: "string", description: "The milestone title." },
          goal: {
            type: "string",
            description: "The goal TITLE the milestone belongs to (helps disambiguate).",
          },
          done: {
            type: "boolean",
            description: "Default true (mark done). Set false to un-complete.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_milestone",
      description:
        "Edit a milestone: rename it, change its target date, or move it in the order. Get the id from " +
        "list_milestones first — it is identified by id alone, because rewriting the wrong step is worse " +
        "than one extra call. Creating and completing a milestone existed; editing one did not.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The milestone UUID from list_milestones." },
          title: { type: "string", description: "The new title, when renaming." },
          target_date: {
            type: "string",
            description: "New target day 'YYYY-MM-DD', or an empty string to clear it.",
          },
          position: { type: "number", description: "New order within its goal (0-based)." },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_milestone",
      description:
        "Delete a milestone — the only irreversible action in this tool set. Use it ONLY when the user has " +
        "clearly asked for that step to be gone, and never for a milestone they have COMPLETED (a done " +
        "milestone is a record of something they did). Identify it by id from list_milestones and say which " +
        "one you removed.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "The milestone UUID from list_milestones." },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "log_streak_day",
      description:
        "Record that the user kept a STREAK on a given day, when nothing else proves it. Use this when they " +
        "say they did it (including 'yesterday') and no task or reflection covers that day — a streak only " +
        "moves on evidence, and 'I actually did it' IS evidence. The goal must already be a streak " +
        "(kind=habit); use update_goal to convert it first if it is not. A WORKOUT IS ONE DAY, NOT ONE CALL " +
        "PER MACHINE: when the session ends, call this once with everything in note — it REPLACES the " +
        "earlier note for that day, and that row answers 'what did I do that day' weeks later.",
      parameters: {
        type: "object",
        properties: {
          goal: { type: "string", description: "The goal TITLE of the streak." },
          day: { type: "string", description: "Local day 'YYYY-MM-DD'. Defaults to today." },
          amount: {
            type: "number",
            description:
              "How much of it: pages read, sessions, calls. Defaults to 1. Use the number they said — " +
              "'I read 20 pages' is amount 20, and on a streak with a daily target that can be the " +
              "difference between a day that counts and one that does not.",
          },
          note: {
            type: "string",
            description:
              "WHAT he did that day, in his words: 'Legs: 12×40, 12×50, 12×70, Core Crunch 3×12 @ 17,5'. Stored WITH " +
              "the day, so 'what did I do at the chest day?' is answerable later. Put the WHOLE session here at the " +
              "end — all exercises; a second call replaces this note.",
          },
        },
        required: ["goal"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_overview",
      description:
        "Read the real numbers: level and XP, tasks done, the reflection streak, every streak's count, and today. " +
        "Use it when they ask how they are doing, how a streak stands, or what is on today — instead of guessing.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "save_reflection",
      description:
        "Save the user's evening reflection for today. Call this once a reflection conversation has covered what they wanted to say: it marks today's reflection COMPLETE, which advances their streak, and records the mood numerically so their mood history and stats stay accurate. Infer the mood from how they described the day rather than asking them to score it. Only pass what was actually said; empty values never overwrite what is already saved.",
      parameters: {
        type: "object",
        properties: {
          went_well: { type: "string", description: "What went well today, in their words." },
          could_improve: { type: "string", description: "What could improve, in their words." },
          mood: {
            type: "number",
            description:
              "Mood 1-5 inferred from how they described the day (1 = rough, 5 = great). Omit if it is genuinely unclear.",
          },
          energy: {
            type: "number",
            description: "Energy 1-5, only if it came up.",
          },
          habits: {
            type: "array",
            items: { type: "string" },
            description:
              'Habits they said they did today, e.g. ["move", "water"]. Matched case-insensitively against their checklist: journal, plan, screens, move, water, gratitude.',
          },
          day: {
            type: "string",
            description:
              'Which day this reflection is FOR. Omit for the normal case. Pass "yesterday" when the user is up past midnight and is reflecting on the day that just ended, or an explicit YYYY-MM-DD if they name a day.',
          },
          // THE MORNING SENTENCE, CHECKED (his note 2026-10-05: "Abend-Reflexion um den Impact-Check oben
          // erweitern — Frage zuerst, dann speichern"). It is a parameter of the EXISTING reflection tool
          // rather than a new one on purpose: the evening is one ritual, and a second tool would invite a
          // second conversation about the same day.
          impact_check: {
            type: "string",
            description:
              "Ask FIRST, before anything else about the day: did the morning's intention work out, and what did it change? Only if there was an intention today.",
          },
          autopilot: {
            type: "string",
            description:
              "Where they ran on autopilot today, and where they were deliberate. A moment, not a verdict.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_intention",
      description:
        "Save today's MORNING INTENTION — a two-minute CONVERSATION, not a form. The four fields are the SHAPE of what " +
        "you keep, never a script: open with ONE question that fits today (his plan, yesterday's could_improve, the " +
        "quiet goal), REACT to his answer — quote a word of it — then ask a second only if it adds something; if his " +
        "answer covered two fields, skip the other. Save ONCE at the end with one line about the day ahead. A 'Steht " +
        "drin.' after every answer is the form he complained about. Keep his words; an empty field never overwrites " +
        "what is saved; set completed so the streak can exist.",
      parameters: {
        type: "object",
        properties: {
          impact: {
            type: "string",
            description: '"Worauf willst du heute stolz sein" — ONE sentence, in his words.',
          },
          focus: {
            type: "string",
            description: '"Worum geht es heute wirklich" — the ONE thing the day is about.',
          },
          gratitude: {
            type: "array",
            items: { type: "string" },
            description: "1-3 things he is grateful for right now, as he said them. Accumulates across days.",
          },
          not_today: {
            type: "string",
            description: "The one thing he deliberately will NOT do today — protection for the day.",
          },
          completed: {
            type: "boolean",
            description: "True once the two-minute step is done (this is what makes a morning streak possible).",
          },
          day: {
            type: "string",
            description:
              'Which day this intention is FOR. Omit for today. Pass "tomorrow" when he sets it the evening before — which is the normal case at night, and the reason this field exists.',
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "remember_fact",
      description:
        "Remember a durable fact about the user, keeping it current. Use when the user tells you something worth recalling long-term (a preference, a person, a routine, a constraint). Facts live under a topic and are keyed: writing the same topic+key again UPDATES the value instead of piling up duplicate rows, so it is always safe to call when something changes. You may add and update facts; you can never delete them. PIN A CONSTRAINT (diet, allergy, medical, never/always X) — an unpinned fact has to be retrieved to be seen, and a constraint that is only sometimes in front of you is what lets you suggest chicken to a vegan.",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "Topic bucket, e.g. the area of life this belongs to (Küche, Health, Work).",
          },
          key: {
            type: "string",
            description: "Short attribute name, e.g. favourite cuisine.",
          },
          value: {
            type: "string",
            description: "The current value to remember.",
          },
          pinned: {
            type: "boolean",
            description:
              "True ONLY for a hard constraint (diet, allergy, medical, never/always X). A pinned fact is always in your context and is never silently overwritten, so pin sparingly and only what must never be violated.",
          },
          ttl: {
            type: "string",
            description:
              'Only for what is true today and worthless after ("today"|"24h"|"week"): shown now, gone after. Omit for a normal fact.',
          },
        },
        required: ["topic", "key", "value"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_memory",
      description:
        "Show what the coach currently remembers. With no topic, list the topics and how many active facts each holds; with a topic, list that topic as key: value lines. Use when the user asks what you know or remember about them.",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "Optional topic to list in detail. Omit to show all topics with counts.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "forget_fact",
      description:
        "Propose removing one remembered fact. This does NOT delete anything: it flags the fact as pending removal and the user must confirm the removal in the Stats tab (\"What I remember\"). Use only when the user asks you to forget something.",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "The topic the fact belongs to.",
          },
          key: {
            type: "string",
            description: "The key of the fact to propose for removal.",
          },
        },
        required: ["topic", "key"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "brief_me",
      description:
        'Prep him for a conversation: call this whenever he will see or talk to someone and asks to be briefed "brief ' +
        'mich", "Briefing für …". Returns what is known about the person, the open follow-ups and what was going on in ' +
        "HIS life — plus the shape the answer must have. Answer in its sections; never paste the block.",
      parameters: {
        type: "object",
        properties: {
          about: { type: "string", description: 'Who it is with, as he said it ("Denise"). Omit if nobody is named.' },
          kind: {
            type: "string",
            enum: ["date", "talk", "work", "general"],
            description: "date | talk (a clarifying talk) | work (meeting, interview) | general.",
          },
        },
      },
    },
  },
];

/** Who is calling, so a call can be attributed to one conversation and one user message. */
export interface ToolCallContext {
  conversationId?: string | null;
  turnId?: string | null;
}

/**
 * The model's `rest_days` (0=Sun … 6=Sat) as a stored column value, or `undefined` when the field was not sent.
 *
 * Validation lives here, in one place, because both goal tools take it and neither should be able to write a value
 * that lib/habits.ts cannot read: out-of-range numbers are dropped rather than refused — a habit with one bad weekday
 * should still get its other rest days instead of silently becoming a seven-day requirement.
 */
function restDaysOf(value: unknown): number[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return undefined;
  const days = [...new Set(value.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort();
  return days;
}

/** Long strings (a file body, a pasted document) trimmed: the log wants the SHAPE of a call. */
function loggableArgs(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    out[key] =
      typeof value === "string" && value.length > 500
        ? `${value.slice(0, 500)}…[${value.length} chars]`
        : value;
  }
  return out;
}

/**
 * Did the tool's own JSON say it failed? (A text answer is never a failure sentinel.)
 *
 * Exported because the chat harness verifies the reply against the turn's calls and needs the SAME
 * definition of "a call that worked" that the log is written with — two definitions would let the
 * log say one thing and the verification another.
 */
export function resultFailed(result: string): boolean {
  try {
    const parsed = JSON.parse(result) as { error?: unknown; success?: unknown };
    if (typeof parsed.error === "string" && parsed.error) return true;
    if (parsed.success === false) return true;
  } catch {
    // Listing tools return plain text.
  }
  return false;
}

/**
 * The replacement for a raw database message, in language the model can ACT on.
 *
 * A tool error is not meant to be beautiful, but it has one strict job: the model must be able to
 * do something different on the next attempt. "Invalid input syntax for type uuid" gives it
 * nothing to do — which is why it ended up quoted to the user twice (2026-09-25, 2026-09-26).
 */
function plainToolError(name: string, raw: string): string {
  if (/invalid input syntax for type uuid/i.test(raw)) {
    return `One of the ids in the ${name} call is not a valid id. Ids are UUIDs and only come from a tool result in THIS turn — call search_items (or list_goals / list_milestones / view_list) first and use the id it returns. Nothing was written.`;
  }
  if (/duplicate key|already exists/i.test(raw)) {
    return `That already exists, so the ${name} call changed nothing. Read the current state instead of creating it again.`;
  }
  if (/violates foreign key/i.test(raw)) {
    return `The ${name} call referenced a row that does not exist (the id belongs to nothing). Look the target up again with a list/search tool. Nothing was written.`;
  }
  return `The ${name} call failed and nothing was written: ${raw.slice(0, 240)}`;
}

/**
 * The ONE entry point for every tool call: validate, run, RECORD, and never throw.
 *
 * Three things happen here that used to happen nowhere (2026-09-26):
 *   1. a made-up id is refused before the database sees it, with a message the model can act on;
 *   2. every call is written to `tool_events` — success, failure, or refusal — so "I did that" can
 *      be checked against what happened, and a call that never happened is visible as an absence;
 *   3. a thrown error becomes a tool RESULT instead of killing the turn. Before this, one failing
 *      write (add_to_list had no try/catch at all) took the whole answer with it.
 */
export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolCallContext = {}
): Promise<string> {
  const started = Date.now();
  const args = loggableArgs(input);

  // A TITLE WHERE AN ID BELONGS (2026-10-01, from his morning).
  //
  // "das mit den Use Cases ist erledigt, okay?" arrived as `update_item { id: "COMOS-Use-Cases" }`.
  // The guard refused it — correctly, ids are UUIDs — and the item never moved, so he had to say it
  // twice. The guard stays (an invented id must never reach the database), but a non-UUID "id" is now
  // read as a TITLE first: exactly one match resolves, an ambiguous one still refuses.
  let bad = findBadId(input);
  if (bad && bad.key === "id") {
    const resolved = await resolveItemIdByTitle(String(bad.value));
    if (resolved) {
      input = { ...input, id: resolved };
      bad = findBadId(input);
    }
  }
  if (bad) {
    const message =
      `"${bad.value}" is not a valid id for "${bad.key}". Ids are UUIDs and only come from a ` +
      `search_items / list_goals / list_milestones / view_list result in THIS turn — call that ` +
      `first and use the id it returns. Nothing was written.`;
    console.log(`  [tools] refused ${name}: ${bad.key}="${bad.value}" is not a UUID`);
    await recordToolEvent({
      ...ctx,
      name,
      args,
      ok: false,
      error: `refused before the database: ${message}`,
      durationMs: Date.now() - started,
    });
    return JSON.stringify({ success: false, error: message });
  }

  try {
    const result = await runTool(name, input, ctx);
    const failed = resultFailed(result);
    // THE STEP'S SHAPE, RECORDED WITH IT (2026-12-04 — the anomaly detector in src/lib/anomaly.ts).
    //
    // A step whose OUTPUT FORM or JSON schema changes breaks the code that parses it, and nothing throws: the answer
    // still looks reasonable and the branch silently goes somewhere else. That is invisible in an end-to-end eval and
    // it is what cost us the "eingetragen"/"abgehakt" weeks. Classifying HERE, where the text still exists, is what
    // makes the ledger comparable later; `args` is the only jsonb this table has, so the shape rides in it under
    // `__result`, which is obviously not an input.
    const form = classifyOutput(result);
    const schema = schemaOf(result);
    await recordToolEvent({
      ...ctx,
      name,
      args: { ...args, __result: schema ? { form, schema } : { form } },
      ok: !failed,
      error: failed ? result.slice(0, 600) : null,
      resultChars: result.length,
      durationMs: Date.now() - started,
    });
    return result;
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const message = plainToolError(name, raw);
    // The raw text is PRINTED and stored (in the error field, after the plain message) so nothing
    // is lost — but it is never what the model is handed.
    console.log(`  [tools] ${name} failed: ${raw}`);
    await recordToolEvent({
      ...ctx,
      name,
      args,
      ok: false,
      error: `${message} | raw: ${raw}`,
      durationMs: Date.now() - started,
    });
    return JSON.stringify({ success: false, error: message });
  }
}

// The cases are handed the same context `executeTool` received, because one of them needs it: a job must
// know WHICH conversation to answer into (see the weekly_review case).
async function runTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolCallContext = {}
): Promise<string> {
  switch (name) {
    case "create_item": {
      const type = input.type as ItemType;
      const when = typeof input.when === "string" ? input.when : "";

      // A TODO CAPTURED IN CHAT WAS BORN WITHOUT A DAY (2026-12-23): this tool had no way to say where a todo
      // belongs — only a due_date — so 14 of the 31 loose todos came from exactly here. `today` and `week` now
      // create the same rows the day tools do (planned_for / planned_week, with their dedupe and carry rules);
      // `someday` stays the old behaviour and is a DECISION now, not an accident.
      if (type === "todo" && when === "today") {
        const item = await addDayTask({
          title: input.title as string,
          priority: input.priority as number | undefined,
        });
        return JSON.stringify({ success: true, item });
      }
      if (type === "todo" && when === "week") {
        const item = await addWeekTask({
          title: input.title as string,
          priority: input.priority as number | undefined,
        });
        return JSON.stringify({ success: true, item });
      }
      // THE TWO WIDE HORIZONS (2026-12-25): the Today tab has a MONTHLY and a YEARLY section too, and after his
      // "ordne die todos und qualitativen ziele zu" the model could not put a todo there at all.
      if (type === "todo" && when === "month") {
        const item = await addMonthTask({
          title: input.title as string,
          priority: input.priority as number | undefined,
        });
        return JSON.stringify({ success: true, item });
      }
      if (type === "todo" && when === "year") {
        const item = await addYearTask({
          title: input.title as string,
          priority: input.priority as number | undefined,
        });
        return JSON.stringify({ success: true, item });
      }

      const item = await createItem({
        type,
        title: input.title as string,
        content: input.content as string | undefined,
        priority: input.priority as number | undefined,
        tags: input.tags as string[] | undefined,
        due_date: input.due_date as string | undefined,
        notification_time: input.notification_time as string | undefined,
      });
      return JSON.stringify({ success: true, item });
    }

    case "update_item": {
      const { id, ...rest } = input as { id: string } & Record<string, unknown>;

      // Same rule as update_goal, for the same reason. `planned_for`, `planned_time`, `goal_id` and
      // `milestone_id` were ALL already supported by the library (UpdateItemInput) — the tool simply
      // never offered them, so "move that to tomorrow" or "tie this to my reading goal" were things
      // the assistant could not do, and a field it cannot write is a field it must not pretend to
      // have written.
      // `time` IS THE NAME THE DAY TOOLS USE. add_day_task takes `time` (the column is `planned_time`),
      // so the model reaches for the same word here — and was answered "update_item cannot change time.
      // Nothing was written." That refusal is honest, but it is a dead end for a correction the tool can
      // perfectly well perform; measured 2026-10-10 on the eval case `one-row-per-truth`, where the
      // time correction was located, sent, and then refused on a naming mismatch. Two names, one column:
      // accept both rather than making the model guess which door to use.
      if (rest.time !== undefined && rest.planned_time === undefined) {
        rest.planned_time = rest.time;
        delete rest.time;
      }

      const WRITABLE = [
        "type",
        "title",
        "content",
        "priority",
        "status",
        "tags",
        "due_date",
        "notification_time",
        "planned_for",
        "planned_time",
        "planned_week",
        "planned_month",
        "planned_year",
        "day_order",
        "required",
        "goal_id",
        "milestone_id",
      ];
      const rejected = Object.keys(rest).filter((k) => !WRITABLE.includes(k));
      if (rejected.length) {
        return JSON.stringify({
          success: false,
          error: `update_item cannot change ${rejected.join(", ")}. Nothing was written.`,
        });
      }
      // An empty string from the model means "clear it" — the schema cannot express null.
      for (const k of [
        "planned_for",
        "planned_time",
        "planned_week",
        "planned_month",
        "planned_year",
        "goal_id",
        "milestone_id",
      ]) {
        if (rest[k] === "") rest[k] = null;
      }
      // ONE BUCKET AT A TIME (2026-12-25). The Today tab has four sections: day (`planned_for`), week
      // (`planned_week`), month (`planned_month`), year (`planned_year`). A row sits in exactly ONE of them —
      // setting a bucket clears the other three, so "move this to this month" can never leave the row in two
      // sections at once (the duplicate he has reported about nearly every feature). This is the model's
      // door for "ordne die Todos zu" — his words of 2026-12-25, which the model answered with goal_id links
      // because planned_month/planned_year were not writable at all.
      const buckets: [string, string][] = [
        ["day", "planned_for"],
        ["week", "planned_week"],
        ["month", "planned_month"],
        ["year", "planned_year"],
      ];
      for (const [name, col] of buckets) {
        if (typeof rest[col] === "string" && rest[col]) {
          for (const [otherName, otherCol] of buckets) {
            if (otherName !== name && rest[otherCol] === undefined) rest[otherCol] = null;
          }
        }
      }

      const item = await updateItem(id, rest as Parameters<typeof updateItem>[1]);

      const mismatched = Object.entries(rest)
        .filter(([k, v]) => {
          const got = (item as unknown as Record<string, unknown>)[k];
          return JSON.stringify(got ?? null) !== JSON.stringify(v ?? null);
        })
        .map(([k]) => k);
      return JSON.stringify({
        success: mismatched.length === 0,
        ...(mismatched.length
          ? { error: `these did not take the requested value: ${mismatched.join(", ")}` }
          : {}),
        item,
      });
    }

    case "delete_item": {
      // Read BEFORE deleting. On 2026-09-24 the user said "ja lösch duplikate", five rows went, and
      // one of them carried the only note explaining a task — a loss reported in the same
      // conversation two messages later. Two rules come out of that:
      //   · a completed task belonging to a FINISHED day is history, not a duplicate, and is never
      //     deleted blind;
      //   · whatever goes must be nameable afterwards, so the answer can say what it was and whether
      //     it carried anything irreplaceable.
      const id = input.id as string;
      const row = await getItemSummary(id);
      if (!row) {
        return JSON.stringify({
          success: false,
          error: `no item with id "${id}" — nothing was deleted.`,
        });
      }
      const isHistory =
        row.status === "done" &&
        typeof row.planned_for === "string" &&
        row.planned_for < localDay();
      if (isHistory && input.confirm_history !== true) {
        return JSON.stringify({
          success: false,
          error:
            `"${row.title}" is a COMPLETED task from ${row.planned_for} — that is a record of work, ` +
            "not a duplicate. Nothing was deleted. Ask the user whether the record should really go, " +
            "then re-call with confirm_history:true.",
          item: row,
        });
      }
      await deleteItem(id);
      return JSON.stringify({
        success: true,
        removed: {
          id,
          title: row.title,
          day: row.planned_for,
          wasDone: row.status === "done",
          hadNote: row.content !== null && row.content.trim().length > 0,
        },
      });
    }

    case "list_items": {
      const items = await getItems({
        type: input.type as ItemType | undefined,
        status: (input.status as ItemStatus | undefined) ?? "active",
        sort_by: input.sort_by as SortBy | undefined,
      });
      return JSON.stringify({ items });
    }

    case "create_goal": {
      const goal = await createGoal({
        title: input.title as string,
        description: input.description as string | undefined,
        cadence: input.cadence as string | undefined,
        target: input.target as number | undefined,
        kind: input.kind as GoalKind | undefined,
        habit_checklist: (input.habit_checklist as string | null | undefined) ?? undefined,
        habit_sources: input.habit_sources as EvidenceSource[] | undefined,
        habit_target: (input.habit_target as number | null | undefined) ?? undefined,
        habit_period:
          input.habit_period === "day" || input.habit_period === "week" || input.habit_period === "month"
            ? (input.habit_period as HabitPeriod)
            : undefined,
        // REST DAYS (2026-12-06): "Handy in Jacke" is a daily habit with a free weekend, not a 5-of-5 week.
        habit_rest_days: restDaysOf(input.rest_days),
      });
      return JSON.stringify({ success: true, goal });
    }

    case "list_goals": {
      const goals = await getGoals(
        (input.status as GoalStatus | undefined) ?? "active"
      );
      // A habit's number is a streak, not a progress bar. Whatever the model decides to suggest
      // is read off this, so it needs the streak and where the evidence comes from — a bare
      // integer is what made a kept habit look dead.
      const habitIds = goals.filter((g) => kindHasStreak(g.kind)).map((g) => g.id);
      const habitSummaries = await getHabitSummaries(habitIds).catch(() => new Map());
      return JSON.stringify({
        goals: goals.map((g) => {
          if (!kindHasStreak(g.kind)) return g;
          const summary = habitSummaries.get(g.id);
          return {
            ...g,
            habit: summary
              ? {
                  streak: summary.streak,
                  last7: summary.last7,
                  last30: summary.last30,
                  total: summary.total,
                  lastDay: summary.lastDay,
                  bySource: summary.bySource,
                  line: habitLine(summary),
                }
              : null,
          };
        }),
      });
    }

    case "update_goal": {
      const { id, ...rest } = input as { id: string } & Record<string, unknown>;

      // A FIELD THE MODEL BELIEVES EXISTS AND DOES NOT IS THE WORST KIND OF BUG IN HERE, and it
      // happened on 2026-09-22: `kind`/`habit_sources`/`habit_checklist` existed in the goals
      // table, in GOAL_COLS and in UpdateGoalInput — but NOT in this tool's schema. "Turn my
      // reading goal into a streak" was therefore impossible to express, and the turn ended with
      // "Umgestellt: …" while the database was untouched. So: unknown fields are REFUSED out loud
      // instead of being forwarded to supabase-js, which would ignore them and report success.
      const WRITABLE = [
        "title",
        "description",
        "cadence",
        "target",
        "progress",
        "status",
        "kind",
        "habit_sources",
        "habit_checklist",
        "habit_target",
        "habit_period",
        "rest_days",
      ];
      const rejected = Object.keys(rest).filter((k) => !WRITABLE.includes(k));
      if (rejected.length) {
        return JSON.stringify({
          success: false,
          error: `update_goal cannot change ${rejected.join(", ")}. Nothing was written.`,
        });
      }
      // The schema cannot express null, so an empty string means "clear it".
      if (rest.habit_checklist === "") rest.habit_checklist = null;
      if (rest.habit_target === "") rest.habit_target = null;
      // `rest_days` is the model's name for the column `habit_rest_days` (2026-12-06). Mapped here rather than
      // renamed in the schema, because the tool has said `rest_days` since the day it existed.
      if ("rest_days" in rest) {
        rest.habit_rest_days = restDaysOf(rest.rest_days);
        delete rest.rest_days;
      }

      const goal = await updateGoal(id, rest);

      // A conversion changes what the number MEANS, so recompute it in its new terms before
      // reporting: a streak's progress is derived from its evidence ledger, and a tree's (or 'both') from
      // its milestones. Converting to 'both' therefore re-derives BOTH numbers, each in its own terms.
      if (kindHasStreak(goal.kind)) {
        const { syncHabitProgress } = await import("./habits");
        await syncHabitProgress(goal.id).catch(() => undefined);
      }
      if (kindHasTree(goal.kind)) {
        const { syncGoalProgress } = await import("./milestones");
        await syncGoalProgress(goal.id).catch(() => undefined);
      }

      // Read back rather than trusting the write: supabase-js silently ignores a column it does
      // not know, and a value that did not stick must not be reported as applied.
      let after = goal;
      try {
        const all = await getGoals();
        after = all.find((g) => g.id === goal.id) ?? goal;
      } catch {
        // keep the row the update returned
      }
      const mismatched = Object.entries(rest)
        .filter(([k, v]) => {
          const got = (after as unknown as Record<string, unknown>)[k];
          return JSON.stringify(got ?? null) !== JSON.stringify(v ?? null);
        })
        .map(([k]) => k);

      let habit: unknown = null;
      if (kindHasStreak(after.kind)) {
        const summaries = await getHabitSummaries([after.id]).catch(() => new Map());
        const summary = summaries.get(after.id);
        if (summary) habit = { streak: summary.streak, line: habitLine(summary) };
      }

      const kindNote =
        after.kind === "habit"
          ? "This goal is now a HABIT: its number is a streak counted from evidence, not from " +
            "milestones or a progress field. Any milestones it still carries are ignored — say so " +
            "if the user expects them gone, but you cannot delete a milestone with this tool."
          : after.kind === "both"
            ? "This goal is now BOTH: its number is the MILESTONE tree (add and tick milestones as usual), " +
              "and a STREAK is counted beside it from evidence — two numbers, not one. Report both."
            : "";

      return JSON.stringify({
        success: mismatched.length === 0,
        ...(mismatched.length
          ? { error: `these did not take the requested value: ${mismatched.join(", ")}` }
          : {}),
        goal: after,
        ...(habit ? { habit } : {}),
        ...(kindNote ? { note: kindNote } : {}),
      });
    }

    case "ask_choice": {
      // Handled specially in the chat route (ends the loop, renders buttons).
      // No DB side effect.
      return JSON.stringify({ ok: true });
    }

    case "search_items": {
      // getItems already ranks by relevance (literal coverage first, then the
      // bilingual synonyms, then meaning). Cap what the model sees: 45 rows is
      // not more information, it is a haystack — and the far end of it is what
      // made a search that HAD the answer read as "I found nothing".
      const items = await getItems({
        query: input.query as string,
      });
      return JSON.stringify({
        total: items.length,
        shown: Math.min(items.length, 12),
        items: items.slice(0, 12),
      });
    }

    // The list tools REPORT WHAT A READ-BACK CONFIRMED, and say nothing else.
    //
    // WHY (2026-09-26): he was told "Karotten und Kichererbsen stehen noch drauf" and "Beide drauf"
    // in one conversation, and on his own check neither was there — "du bist wieder lost", "und
    // wieder behauptest du irgendwas, was nicht passiert ist". `success: true` on a write that was
    // never verified is how that sentence got said. Now the tool hands the model `verified`, and
    // `note` spells out what it may claim.
    case "add_to_list": {
      const { added, item, verified } = await addToList(
        input.list as ListKind,
        input.name as string
      );
      return JSON.stringify({
        success: verified,
        verified,
        added,
        already_present: !added,
        item,
        note: verified
          ? added
            ? "Added, and confirmed on the list by reading it back."
            : "It was already on the list (confirmed by reading the list)."
          : "NOT on the list — the write did not take. Tell the user it failed; do not claim it is there.",
      });
    }

    case "remove_from_list": {
      const { removed, verified } = await removeFromList(
        input.list as ListKind,
        input.name as string
      );
      return JSON.stringify({
        success: verified,
        verified,
        removed,
        note: verified
          ? removed
            ? "Removed, and confirmed gone by reading the list back."
            : "That name was not on the list to begin with (confirmed by reading it)."
          : "It is STILL on the list — the removal did not take. Say so.",
      });
    }

    case "view_list": {
      const items = await getList(input.list as ListKind);
      return JSON.stringify({ list: input.list, items });
    }

    case "clear_checked_list": {
      const { removed, verified } = await clearChecked(input.list as ListKind);
      return JSON.stringify({
        success: verified,
        verified,
        removed,
        note: verified
          ? `Cleared ${removed} checked item(s); re-read the list, none are left.`
          : "Some checked items are still there — the clear did not fully take.",
      });
    }

    case "list_calendar_events": {
      try {
        const events = await listUpcomingEvents({
          daysAhead: input.days_ahead as number | undefined,
        });
        return JSON.stringify({ events });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : "calendar read failed" });
      }
    }

    case "create_calendar_event": {
      try {
        // ONE TRUTH, ONE ROW — the rule the day already follows, applied to the calendar.
        //
        // WHY (2026-09-29): the doctor's appointment multiplied across Monday, Wednesday and
        // Thursday, and he had to clean it up by voice — "Bitte sag diese anderen Hausarzttermine ab,
        // hier am Mittwoch und am Donnerstag, weg aus meinem Kalender." Moving an appointment is an
        // UPDATE of that row; booking the same thing again is what creates the mess. So an existing
        // upcoming event about the same thing is reported back instead of duplicated, and the model
        // has to either update that one or say that it really is a second appointment.
        if (input.allow_duplicate !== true) {
          const upcoming = await listUpcomingEvents({ daysAhead: 60, maxResults: 50 });
          const twin = findExistingSameTitle(upcoming, input.title as string);
          if (twin) {
            return JSON.stringify({
              success: false,
              duplicate_of_existing: {
                id: twin.id,
                title: twin.title,
                start: twin.start,
                end: twin.end,
              },
              note:
                `"${twin.title}" is already in the calendar (${twin.start ?? "no date yet"}). To move ` +
                `or change it, call update_calendar_event with id ${twin.id}. If this is genuinely a ` +
                `second, separate appointment, call create_calendar_event again with ` +
                `allow_duplicate: true. Nothing was created.`,
            });
          }
        }

        const event = await createEvent({
          title: input.title as string,
          start: input.start as string,
          end: input.end as string,
          allDay: input.all_day as boolean | undefined,
          location: input.location as string | undefined,
          description: input.description as string | undefined,
        });
        return JSON.stringify({ success: true, event });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : "create event failed" });
      }
    }

    case "update_calendar_event": {
      try {
        const event = await updateEvent({
          eventId: input.event_id as string,
          title: input.title as string | undefined,
          start: input.start as string | undefined,
          end: input.end as string | undefined,
          allDay: input.all_day as boolean | undefined,
          location: input.location as string | undefined,
          description: input.description as string | undefined,
        });
        return JSON.stringify({ success: true, event });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : "update event failed" });
      }
    }

    case "delete_calendar_event": {
      try {
        await deleteEvent(input.event_id as string);
        return JSON.stringify({ success: true });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : "delete event failed" });
      }
    }

    case "search_web": {
      return await searchWeb(input.query as string);
    }

    case "fetch_url": {
      return await fetchPageText(input.url as string);
    }

    case "code_read_file": {
      return await codeReadFile(input.path as string);
    }

    case "code_write_file": {
      return await codeWriteFile(input.path as string, input.content as string);
    }

    case "code_list_dir": {
      return await codeListDir(input.path as string);
    }

    case "code_run_command": {
      return await codeRunCommand(input.command as string, input.cwd as string | undefined);
    }

    case "code_git": {
      return await codeGit(input.action as string, input.message as string | undefined);
    }

    // THE PLAN AS ONE WRITE (2026-09-29).
    //
    // WHY: on 2026-09-28 a plan was described to him while only part of it had been written. He asked
    // six times in five minutes — "bitte plan meinen Tag", "lost, probier nochmal", "plan meinen Tag
    // mann was los" — and that evening: "Wir haben absolut nicht irgendwie meinen Tag geplant". The
    // log shows three honesty corrections before four writes finally landed, five minutes in. One
    // call cannot be half-skipped, and the result carries the day READ BACK from the table, so what
    // he is told is what the app shows.
    case "plan_day": {
      const blocks = Array.isArray(input.blocks)
        ? (input.blocks as PlanWriteBlock[]).filter((b) => b && typeof b.title === "string")
        : [];
      if (!blocks.length) {
        return JSON.stringify({
          success: false,
          error:
            "plan_day needs a non-empty blocks array: [{title, time?, goal?, milestone?}]. Nothing was written.",
        });
      }
      const day = isDayString(input.day) ? (input.day as string) : localDay();
      const result = await writePlan(day, blocks);
      return JSON.stringify({
        // `success` is about the WRITE, not about every wish: a streak block that was left out is the rule
        // working (see left_out_streaks below), and treating it as a failure sent the model into a retry round
        // for a plan that had already been written.
        success: result.failures.length === 0,
        day: result.day,
        created: result.created,
        moved: result.moved,
        kept: result.kept,
        failures: result.failures,
        left_out_streaks: result.droppedStreaks,
        left_out: result.leftOut,
        // HIS ASK (2026-12-04): "i have these weekly todos, nova should think okay which of those fit into my day and
        // maybe when in doubt, nova should be able to ask before setting the day plan". This list is what makes that
        // possible — the week rows still open and NOT on the day.
        left_out_weeks: result.leftOutWeeks,
        on_the_day: result.onDay,
        note:
          "on_the_day is the day READ BACK from the database after writing it. Describe the day ONLY from that list — anything missing from it was not created, and you must add no line that is not in on_the_day, the backlog or the calendar. An invented task is worse than a short day (2026-10-08: 'Deutsche Bahn', 'Steuerausgleich' were invented)." +
          (result.droppedStreaks.length
            ? " LEFT OUT: the streak blocks in left_out_streaks were NOT written — streaks are the flames on Today, not plan rows. Do not retry them and do not describe them as planned; if he asks, say the streak is tracked as a flame."
            : "") +
          (result.leftOut.length
            ? " NOT WRITTEN: the blocks in left_out would have re-created something he already dropped or finished. Do not insist and do not re-plan them in this turn — if he wants one back, he says so."
            : "") +
          (result.leftOutWeeks.length
            ? ` WEEK STILL OPEN (not on this day): ${result.leftOutWeeks.join(" | ")}. Say in ONE line which of them did not fit, then either place the ones that clearly fit with a second plan_day call, or ASK him which he wants today with ask_choice. Never ignore them silently.`
            : ""),
      });
    }

    // AN OPTION IS NOT A TASK (his note, 2026-10-10). It is stored in its own table and the reply says
    // what it is, because the whole point is that "unverbindliche Ideen" do not become obligations.
    case "add_event_option": {
      const { createOption } = await import("./options");
      const day = isDayString(input.day) ? (input.day as string) : localDay();
      const option = await createOption({
        title: String(input.title ?? ""),
        day,
        start_time: (input.start_time as string | undefined) ?? null,
        end_time: (input.end_time as string | undefined) ?? null,
        location: (input.location as string | undefined) ?? null,
        kind: input.kind as string | undefined,
        note: (input.note as string | undefined) ?? null,
        status: input.status as string | undefined,
        source: "chat",
      });
      return JSON.stringify({
        success: true,
        option,
        note:
          "Stored as an OPTION in the calendar tab — a possibility, not an appointment. Say so in one " +
          "line (e.g. \"steht als Option im Kalender\"). It is NOT a todo and NOT a booking: do not create " +
          "a task for it and do not put it in Google Calendar.",
      });
    }

    case "list_event_options": {
      const { listOptions } = await import("./options");
      const single = typeof input.day === "string" && isDayString(input.day) ? (input.day as string) : null;
      const ahead = Math.max(1, Number(input.days_ahead ?? 7));
      const options = await listOptions({
        day: single ?? undefined,
        from: single ? undefined : localDay(),
        to: single ? undefined : shiftDay(localDay(), ahead - 1),
        openOnly: input.open_only !== false,
      });
      return JSON.stringify({
        count: options.length,
        options,
        note:
          options.length === 0
            ? "No options stored for that window. Do NOT invent one — offer to add one if he sends a poster."
            : "These are POSSIBILITIES, not appointments. Offer at most ONE, phrased as \"man könnte …\".",
      });
    }

    // The affirmation: the ONE thing that writes it, so "steht als Affirmation" is a statement a call can
    // back. The result carries the note's new count, and the note says not to dress it up.
    // The review: assembled from what HE wrote, then one model call. The result says plainly whether there
    // was any material, so an empty week cannot be filled with invented patterns.
    // The reminder: the write is validated in the lib (a past time is refused with the current time in the
    // message), and the reply repeats the exact day and time that was STORED — not the one that was asked
    // for, which is the only version he can check.
    case "set_reminder": {
      const { setReminder, speakTime } = await import("./reminders");
      const result = await setReminder({
        title: String(input.title ?? ""),
        at: input.at ? String(input.at) : undefined,
        in_minutes: typeof input.in_minutes === "number" ? input.in_minutes : undefined,
        item_id: input.item_id ? String(input.item_id) : input.id ? String(input.id) : undefined,
      });
      if (!result.ok) return JSON.stringify({ success: false, error: result.error });
      return JSON.stringify({
        success: true,
        verified: true,
        reminder: result.reminder,
        when: result.reminder ? speakTime(result.reminder.at) : "",
        confirm: result.confirm,
        delivery:
          "The Nova app on his phone schedules an exact local alarm for this, and the server also pushes it " +
          "if the phone has not taken it. Confirm to him with the day and time from `when`.",
      });
    }

    case "weekly_review": {
      // DELEGATED, NOT DONE INSIDE THE REQUEST (2026-10-14) — his "Nova has an assistant" ask.
      //
      // The review takes ~35 seconds of thinking: the longest wait in this app, and the perfect thing to
      // hand over, because nothing about it needs him watching. So this tool QUEUES the work and returns at
      // once. The review then arrives in this conversation as its own message when a poker runs the queue
      // (the open tab pokes every few seconds, his phone on its next sync, and the morning/evening runs are
      // the floor), and the queue also sends one push.
      //
      // Nothing about the review itself changed — only WHO waits.
      const days = Math.min(28, Math.max(2, Number(input.days ?? 7) || 7));
      const { enqueueJob } = await import("./jobs");
      const { job, deduped } = await enqueueJob({
        kind: "weekly_review",
        payload: { days },
        conversationId: ctx.conversationId ?? null,
        requestedBy: "chat",
      });
      return JSON.stringify({
        success: true,
        verified: true,
        queued: true,
        job_id: job?.id ?? null,
        already_running: deduped,
        note: deduped
          ? "The review for this conversation is ALREADY in the background. Say so in one sentence and promise no duration."
          : "The review is now running in the background and will arrive in this conversation as its own message. Say that in ONE sentence, warmly — do not write the review yourself, do not promise a duration, and do not add a task list.",
      });
    }

    case "add_affirmation": {
      const text = String(input.text ?? "").trim();
      if (!text) return JSON.stringify({ success: false, error: "what is the sentence?" });

      // THE WEEK BLOCK IS A DIFFERENT STORE (2026-12-09). See the note on AFFIRMATION_TOOLS: writing the pool while he
      // looks at "This week" is how he got "es steht nicht drin" twice.
      if (input.where === "week") {
        const { appendWeekGoal } = await import("./affirmation-day");
        const written = await appendWeekGoal(text);
        return JSON.stringify({
          success: true,
          verified: true,
          where: "week",
          week_start: written.weekStart,
          lines: written.lines,
          previous: written.previous,
          dropped: written.dropped,
          note:
            `The block above "This week" on the Today tab now holds ${written.lines.length} line(s). ` +
            (written.dropped.length ? `These fell out of the three-line cap: ${written.dropped.join(" · ")}. ` : "") +
            `Say ONE plain line naming the block — not "in den Affirmationen", which is his other, daily list.`,
        });
      }

      const { addAffirmation } = await import("./affirmations");
      const result = await addAffirmation(text);
      return JSON.stringify({
        success: true,
        verified: true,
        ...result,
        note:
          `The note "Affirmationen" now holds ${result.count} line(s) and the Today tab shows it. ` +
          `Say it in one plain line. It STAYS (it is not "for today only") and it is not a task — do not ` +
          `put it in the day plan as one, and do not ask whether to keep it unless he asked.`,
      });
    }

    case "save_vow": {
      const horizon = parseHorizon(input.horizon);
      const text = String(input.text ?? "").replace(/\s+/g, " ").trim();
      if (!text) return JSON.stringify({ success: false, error: "what is the sentence?" });

      if (input.remove === true) {
        const vows = await getVows();
        const hit = vows.find(
          (v) => v.horizon === horizon && v.text.toLowerCase() === text.toLowerCase()
        );
        if (!hit) {
          return JSON.stringify({
            success: false,
            error: `no ${horizon} Vorsatz matches "${text}" — nothing was removed.`,
          });
        }
        await archiveVow(hit.id);
        return JSON.stringify({ success: true, removed: hit.text, horizon });
      }

      const result = await addVow(horizon, text);
      if (result.error || !result.vow) {
        return JSON.stringify({ success: false, error: result.error ?? "it could not be saved" });
      }
      return JSON.stringify({
        success: true,
        verified: true,
        horizon,
        vow: result.vow.text,
        already: result.duplicate,
        note:
          `${result.duplicate ? "It was already there" : "Saved"} as the ${horizon} Vorsatz in the Today tab. ` +
          "It has NO checkbox and no target — say it in one plain line and never offer to schedule it.",
      });
    }

    case "add_day_task": {
      const goalTitle = input.goal as string | undefined;
      let goalId: string | undefined;
      if (goalTitle) {
        const goals = await getGoals("active");
        const match = goals.find(
          (g) => g.title.toLowerCase() === goalTitle.toLowerCase()
        ) ??
          goals.find((g) =>
            g.title.toLowerCase().includes(goalTitle.toLowerCase())
          );
        if (!match) {
          return JSON.stringify({
            error: `No active goal matching "${goalTitle}". Call list_goals to see the real titles.`,
          });
        }
        goalId = match.id;
      }
      const milestoneTitle = input.milestone as string | undefined;
      let milestoneId: string | undefined;
      if (milestoneTitle) {
        // Search the named goal's milestones first, else every active goal's.
        const needle = milestoneTitle.toLowerCase();
        const scopeGoalIds = goalId
          ? [goalId]
          : (await getGoals("active")).map((g) => g.id);
        const grouped = await getMilestonesByGoal(scopeGoalIds);
        const candidates = scopeGoalIds.flatMap((gid) =>
          (grouped[gid] ?? []).filter(
            (m) =>
              m.title.toLowerCase() === needle ||
              m.title.toLowerCase().includes(needle)
          )
        );
        if (candidates.length === 0) {
          return JSON.stringify({
            error: `No milestone matching "${milestoneTitle}". Call list_milestones to see the real titles.`,
          });
        }
        if (candidates.length > 1) {
          return JSON.stringify({
            error: `"${milestoneTitle}" matches several milestones — pass the goal too.`,
            matches: candidates.map((m) => m.title),
          });
        }
        milestoneId = candidates[0].id;
        // A milestone implies its goal — derive it so the two never disagree.
        goalId = candidates[0].goal_id;
      }
      // "SOMETIME THIS WEEK" IS NOT TODAY (2026-11-22, his ask: "if i say i wanna do sth this week … i want the
      // todos to be collected there"). Same tool, different bucket: a week todo has no day, so the Today tab can
      // list it under the flames without ever doubling what is on the day.
      if (input.when === "week") {
        const weekItem = await addWeekTask({
          title: input.title as string,
          priority: input.priority as number | undefined,
          required: input.required as boolean | undefined,
          goal_id: goalId,
          milestone_id: milestoneId,
        });
        return JSON.stringify({
          success: true,
          week: weekStart(localDay()),
          task: weekItem,
          note:
            "Created for THIS WEEK, not for a day — say it that way ('steht für diese Woche drin'), never as today's plan. It waits in the week list on his Today tab until he pulls it into a day.",
        });
      }

      // addOrMoveDayTask, not addDayTask: if an OPEN task of the same name exists from an earlier
      // day, this MOVES that row onto today instead of creating a second one. He reported the
      // duplicated task on three consecutive days ("Du hast aber morgen Sport doppelt angelegt"),
      // and on 2026-09-26 the list held six "Hausarzt anrufen" rows, one added every morning.
      //
      // AND THE NOTE HAS TO NAME THE TIME THAT IS REALLY STORED. The eval case `one-row-per-truth`
      // ("leg mir X für heute 15:00 an" → "nein, doch 16:00") was red because the second call arrived
      // WITHOUT a time, so the row rightly kept 15:00 while the reply said 16:00. The seam is not the
      // write — addDayTask applies a stated time (see day.ts) — it is the SILENCE that gets reported
      // as a fact. Saying "it is on this day at 15:00; call again WITH time to change it" is what
      // makes the correction reachable in the same turn (2026-10-10).
      const alreadyThere = await findDayTaskByTitle(localDay(), input.title as string).catch(
        () => null
      );
      const { item, moved } = await addOrMoveDayTask({
        title: input.title as string,
        priority: input.priority as number | undefined,
        required: input.required as boolean | undefined,
        planned_time: input.time as string | undefined,
        goal_id: goalId,
        milestone_id: milestoneId,
      });
      const storedTime = item.planned_time ? String(item.planned_time).slice(0, 5) : null;
      const before = alreadyThere?.planned_time
        ? String(alreadyThere.planned_time).slice(0, 5)
        : null;
      const timeChanged = !!before && !!storedTime && before !== storedTime;
      const note = moved
        ? "That task already existed and was open, so the SAME row was moved onto this day — say \"verschoben\", not \"neu angelegt\", and do not add it again."
        : !alreadyThere
          ? `Created on this day${storedTime ? ` at ${storedTime}` : ""}.`
          : timeChanged
            ? `Its time was CHANGED to ${storedTime} on the same row (it was ${before}) — report it as a change to the existing task, never as a new one, and do not add anything else.`
            : storedTime
              ? `It was ALREADY on this day at ${storedTime} and nothing changed. If he named a DIFFERENT time, call add_day_task again for the same title WITH time (or use update_item), and only then say the new time — never state a time the row does not carry.`
              : "It was already on this day (no time set). If he named a time, call again WITH time.";
      return JSON.stringify({ success: true, moved, task: item, note });
    }

    case "plan_week": {
      const raw = Array.isArray(input.items) ? (input.items as unknown[]) : [];
      const clean = raw
        .map((i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}))
        .map((i) => ({
          title: typeof i.title === "string" ? i.title.trim() : "",
          goal: typeof i.goal === "string" ? i.goal.trim() : "",
          priority: typeof i.priority === "number" ? i.priority : undefined,
          required: typeof i.required === "boolean" ? i.required : undefined,
        }))
        .filter((i) => i.title.length > 0);
      if (clean.length === 0) {
        return JSON.stringify({
          error: "No items — pass at least one title for the week.",
        });
      }

      const goals = await getGoals("active");
      const created: string[] = [];
      const failed: { title: string; error: string }[] = [];
      for (const item of clean) {
        try {
          let goalId: string | undefined;
          if (item.goal) {
            const needle = item.goal.toLowerCase();
            const match =
              goals.find((g) => g.title.trim().toLowerCase() === needle) ??
              goals.find((g) => g.title.toLowerCase().includes(needle));
            // A week plan must not fail over a slightly wrong goal title — the task still counts, unlinked.
            goalId = match?.id;
          }
          const row = await addWeekTask({
            title: item.title,
            priority: item.priority,
            required: item.required,
            goal_id: goalId,
          });
          created.push(row.title);
        } catch (err) {
          failed.push({
            title: item.title,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return JSON.stringify({
        success: failed.length === 0,
        week: weekStart(localDay()),
        created,
        ...(failed.length ? { failed } : {}),
        note:
          "Written to the WEEK, not to a day. Report it as 'diese Woche' and never as today's plan; the Today tab lists them under the flames, and he can pull any one into a day with one tap. Do not also add them to today.",
      });
    }

    case "triage_day_task": {
      const action = input.action as string;
      if (action !== "carry" && action !== "drop" && action !== "reschedule") {
        return JSON.stringify({
          error: `Unknown action "${action}" — use carry, drop or reschedule.`,
        });
      }

      let id = input.id as string | undefined;
      let found: { id: string; title: string; planned_for: string | null } | undefined;

      if (!id) {
        const title = input.title as string | undefined;
        if (!title) {
          return JSON.stringify({
            error: "Provide either an id or a title to triage.",
          });
        }
        const needle = title.toLowerCase();
        const isMatch = (t: string) =>
          t.toLowerCase() === needle || t.toLowerCase().includes(needle);

        // Look in the current day first, then in the leftovers.
        const dayView = await getDay();
        const inDay = dayView.today.find((i) => isMatch(i.title));
        if (inDay) {
          id = inDay.id;
          found = { id: inDay.id, title: inDay.title, planned_for: inDay.planned_for };
        } else {
          const leftovers = await listLeftovers();
          const left = leftovers.find((i) => isMatch(i.title));
          if (left) {
            id = left.id;
            found = { id: left.id, title: left.title, planned_for: left.planned_for };
          }
        }

        if (!id) {
          return JSON.stringify({
            error: `No task matching "${title}" in today's plan or the leftovers.`,
          });
        }
      }

      if (action === "carry") {
        const item = await carryOver(id, isDayString(input.date) ? (input.date as string) : undefined);
        return JSON.stringify({ success: true, carried: item });
      }
      if (action === "reschedule") {
        if (!isDayString(input.date)) {
          return JSON.stringify({
            error: "Reschedule needs a target day 'YYYY-MM-DD'.",
          });
        }
        const item = await pullIntoDay(id, input.date as string);
        return JSON.stringify({ success: true, rescheduled: item });
      }
      await dropTask(id);
      return JSON.stringify({
        success: true,
        dropped: found ?? { id },
      });
    }

    case "list_milestones": {
      const goalTitle = input.goal as string | undefined;
      if (goalTitle) {
        const goals = await getGoals();
        const match = goals.find(
          (g) => g.title.toLowerCase() === goalTitle.toLowerCase()
        ) ?? goals.find((g) =>
          g.title.toLowerCase().includes(goalTitle.toLowerCase())
        );
        if (!match) {
          return JSON.stringify({
            error: `No goal matching "${goalTitle}". Call list_goals to see the real titles.`,
          });
        }
        const milestones = await getMilestones(match.id);
        return JSON.stringify({ goal: match.title, milestones });
      }

      const goals = await getGoals("active");
      const grouped = await getMilestonesByGoal(goals.map((g) => g.id));
      const result = goals.map((g) => ({
        goal: g.title,
        milestones: grouped[g.id] ?? [],
      }));
      return JSON.stringify({ goals: result });
    }

    case "create_milestone": {
      const goalTitle = input.goal as string;
      const goals = await getGoals();
      const match = goals.find(
        (g) => g.title.toLowerCase() === goalTitle.toLowerCase()
      ) ?? goals.find((g) =>
        g.title.toLowerCase().includes(goalTitle.toLowerCase())
      );
      if (!match) {
        return JSON.stringify({
          error: `No goal matching "${goalTitle}". Call list_goals to see the real titles.`,
        });
      }
      const milestone = await createMilestone({
        goal_id: match.id,
        title: input.title as string,
        target_date: (input.target_date as string | undefined) ?? null,
      });
      return JSON.stringify({ success: true, goal: match.title, milestone });
    }

    case "complete_milestone": {
      const done = (input.done as boolean | undefined) ?? true;
      let id = input.id as string | undefined;

      if (!id) {
        const title = input.title as string | undefined;
        if (!title) {
          return JSON.stringify({
            error: "Provide a milestone id, or a title (with its goal).",
          });
        }
        const needle = title.toLowerCase();

        let goalIds: { id: string; title: string }[] = [];
        const goalTitle = input.goal as string | undefined;
        if (goalTitle) {
          const goals = await getGoals();
          const match = goals.find(
            (g) => g.title.toLowerCase() === goalTitle.toLowerCase()
          ) ?? goals.find((g) =>
            g.title.toLowerCase().includes(goalTitle.toLowerCase())
          );
          if (!match) {
            return JSON.stringify({
              error: `No goal matching "${goalTitle}". Call list_goals first.`,
            });
          }
          goalIds = [{ id: match.id, title: match.title }];
        } else {
          const goals = await getGoals("active");
          goalIds = goals.map((g) => ({ id: g.id, title: g.title }));
        }

        const grouped = await getMilestonesByGoal(goalIds.map((g) => g.id));
        const candidates: { id: string; goal: string }[] = [];
        for (const g of goalIds) {
          for (const m of grouped[g.id] ?? []) {
            if (
              m.title.toLowerCase() === needle ||
              m.title.toLowerCase().includes(needle)
            ) {
              candidates.push({ id: m.id, goal: g.title });
            }
          }
        }

        if (candidates.length === 0) {
          const listing: { goal: string; milestones: Milestone[] }[] =
            goalIds.map((g) => ({
              goal: g.title,
              milestones: grouped[g.id] ?? [],
            }));
          return JSON.stringify({
            error: `No milestone matching "${title}".`,
            milestones: listing,
          });
        }
        if (candidates.length > 1 && !goalTitle) {
          return JSON.stringify({
            error: `"${title}" matches several milestones — say which goal.`,
            matches: candidates,
          });
        }
        id = candidates[0].id;
      }

      const milestone = await toggleMilestone(id, done);
      return JSON.stringify({ success: true, milestone });
    }

    case "update_milestone": {
      const id = input.id as string | undefined;
      if (!id) return JSON.stringify({ error: "an id is required — call list_milestones first." });
      const milestone = await updateMilestone(id, {
        ...(input.title !== undefined ? { title: input.title as string } : {}),
        ...(input.target_date !== undefined
          ? { target_date: (input.target_date as string) || null }
          : {}),
        ...(input.position !== undefined ? { position: input.position as number } : {}),
      });
      return JSON.stringify({ success: true, milestone });
    }

    case "delete_milestone": {
      // The one irreversible action in this tool set, so the title is read BEFORE the delete — the
      // answer can name what went instead of reporting "done".
      const id = input.id as string | undefined;
      if (!id) return JSON.stringify({ error: "an id is required — call list_milestones first." });
      const all = await getMilestones();
      const found = all.find((m) => m.id === id);
      if (!found) {
        return JSON.stringify({ error: `no milestone with id "${id}". Call list_milestones.` });
      }
      await deleteMilestone(id);
      return JSON.stringify({ success: true, removed: { id, title: found.title, done: found.done } });
    }

    case "log_streak_day": {
      // A streak moves on evidence, and until now the ONLY evidence was a completed task or a
      // reflection — so the most natural sentence in the world ("I did it yesterday") had nowhere to
      // go. This records a manual day in the ledger and then reports the RECOMPUTED streak, so the
      // answer carries the real number rather than an optimistic one.
      const goalTitle = (input.goal as string | undefined)?.trim();
      if (!goalTitle) {
        return JSON.stringify({ error: "a goal title is required — call list_goals first." });
      }
      const goals = await getGoals();
      const match =
        goals.find((g) => g.title.toLowerCase() === goalTitle.toLowerCase()) ??
        goals.find((g) => g.title.toLowerCase().includes(goalTitle.toLowerCase()));
      if (!match) {
        return JSON.stringify({
          error: `No goal matching "${goalTitle}". Call list_goals to see the real titles.`,
        });
      }
      if (!kindHasStreak(match.kind)) {
        return JSON.stringify({
          success: false,
          error: `"${match.title}" keeps no streak (kind=${match.kind}) — a tree goal's number comes from its milestones. Convert it with update_goal (kind='habit' or 'both') first if the user wants a streak.`,
        });
      }
      const day = (input.day as string | undefined)?.trim() || localDay();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return JSON.stringify({ error: "day must be 'YYYY-MM-DD'." });
      }
      // The amount is what makes "one page" different from "twenty pages" (his gap list, 2026-09-22).
      // On a streak with a daily target it can be the difference between a day that counts and one
      // that does not, so it travels with the event rather than being flattened to 1.
      const amount =
        typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount > 0
          ? input.amount
          : 1;

      // ONE DAY, ONE UNIT (2026-11-28). His report: "sometimes i increase a streak. then i talk to nova about
      // having done this and then nova increases the streak once more. we need to have nova see that i already
      // increased the streak for today."
      //
      // Both doors were real and they wrote DIFFERENT identities for the same day: the flame's tap records
      // (source 'manual', source_ref = THE DAY), while this tool recorded (source 'manual', source_ref = a note or
      // "logged in chat"). The database's once-per-day unique index therefore never fired, the day carried two
      // units, and a 3×-week goal jumped by two.
      //
      // Two changes, and both are needed: the ref is now the DAY (the same identity the tap uses), and this
      // check makes the ANSWER truthful — the write is idempotent, but a model told "success" invents growth.
      const existingRows = await evidenceForDay(match.id, day);
      if (existingRows.length > 0) {
        const already = (await getHabitSummaries([match.id]).catch(() => null))?.get(match.id);
        return JSON.stringify({
          success: true,
          alreadyRecorded: true,
          goal: match.title,
          day,
          recordedAs: existingRows.map((r) => r.source),
          habit: already
            ? {
                streak: already.streak,
                total: already.total,
                target: already.target,
                period: already.period,
                keptToday: keptInPeriod(already),
              }
            : null,
          note:
            "That day is ALREADY in the ledger — his tap on the flame (or a completed task) recorded it, so nothing " +
            "was added and the streak did NOT grow. Say it is already counted and give this number; never claim a " +
            "new day.",
        });
      }

      // WHAT HE DID, WHEN HE SAID IT (2026-12-05). "was hab ich am chest tag gemacht, wir haben fix min 4 übungen
      // gemacht" was unanswerable because the ledger could only say that a day counted. The note is where the detail
      // belongs — next to the day, not in a free-text fact that never lines up with a date.
      const note =
        typeof input.note === "string" && input.note.trim() ? input.note.trim().slice(0, 400) : null;
      await recordEvidence({
        goalId: match.id,
        source: "manual",
        // The DAY, exactly like the flame's tap: one identity per day is what the unique index enforces.
        sourceRef: day,
        day,
        amount,
        note,
      });
      await syncHabitProgress(match.id);
      const summaries = await getHabitSummaries([match.id]).catch(() => null);
      const s = summaries?.get(match.id);
      return JSON.stringify({
        success: true,
        goal: match.title,
        day,
        amount,
        recordedNote: note,
        // A nudge the model reads immediately: the detail is what makes the next question about this day answerable.
        hint: note
          ? "The note is stored WITH the day, so 'what did I do on the 24th?' can be answered from the ledger."
          : "If he said WHAT he did (exercises, pages, minutes), pass it as `note` — that is what makes this day answerable later.",
        habit: s
          ? {
              streak: s.streak,
              total: s.total,
              target: s.target,
              lastAmount: s.lastAmount,
              line: habitLine(s),
            }
          : null,
      });
    }

    case "get_overview": {
      // Every number here already existed; there was simply no tool that could hand them back, so
      // "how am I doing?" was answered from the conversation rather than from the data. Read-only,
      // and best-effort like every other source.
      const [life, reflectionStreak, activeGoals, day] = await Promise.all([
        getLifeStats().catch(() => null),
        getReflectionStreak().catch(() => 0),
        getGoals("active").catch(() => []),
        getDay().catch(() => null),
      ]);
      const habits = activeGoals.filter((g) => kindHasStreak(g.kind));
      const summaries = habits.length
        ? await getHabitSummaries(habits.map((g) => g.id)).catch(() => null)
        : null;
      const today = day?.today ?? [];
      return JSON.stringify({
        level: life?.level ?? null,
        xp: life?.totalXp ?? null,
        tasksCompleted: life?.tasksCompleted ?? null,
        reflectionStreak,
        streaks: habits.map((g) => {
          const s = summaries?.get(g.id);
          return {
            goal: g.title,
            streak: s?.streak ?? 0,
            last30: s?.last30 ?? 0,
            total: s?.total ?? 0,
            period: s?.period ?? "day",
            // "kept today" for a daily streak, "kept this week" for a weekly one.
            keptToday: s ? keptInPeriod(s) : false,
          };
        }),
        today: {
          planned: today.length,
          done: today.filter((i) => i.status === "done").length,
          open: today.filter((i) => i.status !== "done").map((i) => i.title),
        },
      });
    }

    case "save_intention": {
      // FOUND BY ASKING HER, not by reading the code (2026-10-05, 22:12): asked to "do my morning intention",
      // she correctly said it was too late for today and offered tomorrow — and the handler would have
      // written that intention onto TODAY, because it accepted an explicit date but silently ignored the
      // word "tomorrow". A quiet wrong-day write is the worst kind: it looks like it worked.
      // The rule now lives in lib/intention.ts as a pure function, so a test can hold it.
      const day = resolveIntentionDay(input.day as string | undefined, localDay());

      // AN INTENTION IS FOR TODAY OR TOMORROW, NEVER FOR A DAY THAT IS OVER (2026-12-18, the Luna replay).
      // "morgen intention" was read as tomorrow, and the next call passed day:"yesterday" with the whole content
      // of today's intention — written onto the 16th, while the same conversation saved today's a turn later.
      // The evening reflection is where a past day is looked back on; an intention cannot be set after the fact.
      if (day < localDay()) {
        return JSON.stringify({
          success: false,
          error: `Nothing was saved: ${day} is already over. The morning intention belongs to today — call save_intention without a day (or "tomorrow" when you are setting tomorrow's the night before).`,
        });
      }

      // AN EMPTY INTENTION IS NOT A SAVE (2026-12-17, seen on gpt-6-luna in the morning replay): it called
      // save_intention BEFORE asking its first question — with nothing but a day ("tomorrow"). The handler would
      // have written an empty row for the next day and generated an affirmation for it, and the ritual would look
      // done before it started. No content, no write: tell it what to do instead.
      const filled = [input.impact, input.focus, input.gratitude, input.not_today]
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter((v) => v.length > 0);
      if (filled.length === 0) {
        return JSON.stringify({
          success: false,
          error:
            "Nothing was saved: this call carried no focus, impact, gratitude or not_today. Ask your ONE question first, then call save_intention with what he actually said — never an empty row.",
        });
      }

      const before = await getIntention(day);

      const saved = await upsertIntention({
        day,
        impact: input.impact as string | undefined,
        focus: input.focus as string | undefined,
        gratitude: input.gratitude,
        not_today: input.not_today as string | undefined,
        completed: input.completed === true ? true : undefined,
      });

      // THE DAY'S AFFIRMATION IS WRITTEN FROM THIS (2026-12-08, his ask: "the affirmation is always the same …
      // I want an affirmation matching my morning intention"). One sentence, stored with the day, so the Today
      // block, the widget and the lock screen all show it. Best-effort: a missing sentence must never cost him the
      // intention he just saved, and a day with no intention simply keeps his rotating pool.
      await generateDayAffirmation(day).catch(() => null);

      return JSON.stringify({
        success: true,
        verified: true,
        day,
        intention: {
          impact: saved.impact,
          focus: saved.focus,
          gratitude: saved.gratitude,
          not_today: saved.not_today,
          completed: saved.completed,
        },
        // What was there BEFORE, so a second run of the ritual in one day cannot silently replace the
        // morning's sentence with a tidier version of it — he should hear that it changed.
        earlier_today: before ? { impact: before.impact, focus: before.focus } : null,
        note:
          "Saved and read back from the stored row. Say it in ONE line and carry on — this is a two-minute step, not a conversation about it.",
      });
    }

    case "save_reflection": {
      // The day is normally the one the user is living (see dates.ts: before
      // 04:00 that is the day that just ended). `day` exists for the case they are
      // explicit about it — "this is for yesterday" at 1am — because refusing a
      // reflection just because the calendar moved on is the bug they hit.
      //
      // "yesterday" IS A CALENDAR WORD (2026-12-17, live bug): it used to be computed from the LOGICAL day, which
      // before 04:00 is already the day that just ended — so at 00:42 on the 17th, reflecting on the 16th with
      // day:"yesterday" wrote a second copy onto the 15th. The rule now lives in lib/reflection.ts, pure.
      const day = resolveReflectionDay(input.day, localDay(), todayLocal());

      const wentWell = (input.went_well as string | undefined)?.trim();
      const couldImprove = (input.could_improve as string | undefined)?.trim();
      // The impact check and the autopilot question (his note 2026-10-05). The PAIR is the point: the
      // morning says what the day was for, the evening says whether that mattered. Either one alone is a
      // diary; together they are the only version of this that can change anything.
      const impactCheck = (input.impact_check as string | undefined)?.trim();
      const autopilot = (input.autopilot as string | undefined)?.trim();
      const habits = Array.isArray(input.habits)
        ? input.habits
            .map((h) => String(h).trim().toLowerCase())
            .filter((h) => h.length > 0)
        : [];

      // Clamp rather than trust: a 0 or a 7 would corrupt the mood sparkline and
      // the stats tab.
      const rating = (value: unknown): number | undefined => {
        const n = Math.round(Number(value));
        return Number.isFinite(n) && n >= 1 && n <= 5 ? n : undefined;
      };
      const mood = rating(input.mood);
      const energy = rating(input.energy);

      // Read the current record first so an empty field never clobbers a value
      // that is already saved.
      const existing = await getReflection(day);

      // Mood is recorded on the day's evening check-in, not only as prose: the
      // mood sparkline, the stats tab and the coach's own context read it from
      // there, so recording text alone would quietly end mood tracking now that
      // the form is gone.
      // Close the day's evening check-in as well. That used to be the "Log today"
      // button; leaving it open would keep the evening action on the coach's
      // "open past actions" list, so it would keep re-proposing what you have just
      // finished reflecting on. Undefined ratings are simply not written.
      try {
        await saveCheckin({ kind: "evening", day, mood, energy, status: "done" });
      } catch {
        // non-fatal — the reflection below still saves
      }

      // Tick the checklist items the conversation actually covered, so the habits
      // count in the Wins card keeps working without a form.
      const base = existing?.checklist ?? DEFAULT_CHECKLIST;
      const checklist = habits.length
        ? base.map((item) =>
            habits.some(
              (h) => item.id.toLowerCase() === h || item.label.toLowerCase().includes(h)
            )
              ? { ...item, done: true }
              : item
          )
        : base;

      const reflection = await upsertReflection({
        day,
        checklist,
        went_well: wentWell ?? existing?.went_well ?? null,
        could_improve: couldImprove ?? existing?.could_improve ?? null,
        impact_check: impactCheck ?? existing?.impact_check ?? null,
        autopilot: autopilot ?? existing?.autopilot ?? null,
        // A lived-through conversation IS the reflection, so it counts as done.
        // Without this the streak could never advance from a chat reflection.
        completed: true,
      });
      if (!reflection) return "Could not save the reflection - try again.";

      // THE WEEK GETS ITS OWN LINES ON SUNDAY (2026-12-08): 1-3 qualitative sentences for the week that FOLLOWS,
      // written from this week's reflections and intentions, shown above the week list on Today. Keyed to next Monday,
      // so on Monday the block reads "Diese Woche" — not "Letzte Woche" for a direction he just received. Only on the
      // Sunday reflection, and best-effort: the reflection he just wrote matters more than the block it feeds.
      if (isSunday(day)) {
        await generateWeekGoals(nextWeekStart(day), day).catch(() => null);
      }

      const bits = [
        mood !== undefined ? `mood ${mood}/5` : "",
        habits.length ? `${habits.length} habit${habits.length === 1 ? "" : "s"}` : "",
        // Said out loud so SHE knows the morning was actually compared, not merely mentioned.
        impactCheck ? "impact checked against the morning" : "",
      ].filter((b) => b.length > 0);
      return (
        "Reflection saved for " +
        day +
        (bits.length > 0 ? " (" + bits.join(", ") + ")" : "") +
        ". Streak updated."
      );
    }

    case "update_register": {
      const registerKey = (input.register as string | undefined)?.trim();
      if (!registerKey) {
        return "Which place? kuehlschrank, vorratsschrank, tiefkuehlfach or haushalt.";
      }
      const list = (v: unknown): string[] =>
        Array.isArray(v)
          ? v.map((x) => String(x)).filter((s) => s.trim().length > 0)
          : [];
      const add = list(input.add);
      const remove = list(input.remove);
      const set = list(input.set);
      if (!add.length && !remove.length && !set.length) {
        return "Tell me what changed: add items, remove items, or dictate the whole contents.";
      }

      const result = await updateRegister(registerKey, { add, remove, set });

      // The report is built from what the CODE did to the value that is actually stored, not from what
      // was asked for: "Kichererbsen sind alle" when the register never had them is worth saying out
      // loud, and an item that was already there is not an addition.
      const notes: string[] = [];
      if (result.edit.removed.length) notes.push(`removed: ${result.edit.removed.join(", ")}`);
      if (result.edit.added.length) notes.push(`added: ${result.edit.added.join(", ")}`);
      if (result.edit.already.length) notes.push(`already in there: ${result.edit.already.join(", ")}`);
      if (result.edit.notFound.length) {
        notes.push(`not in the register, so nothing was removed: ${result.edit.notFound.join(", ")}`);
      }
      if (!result.edit.changed) notes.push("nothing changed");

      return JSON.stringify({
        // `verified: true` IS HONEST HERE, unlike in rename/retire: everything below is the row READ BACK
        // from the database (updateRegister refuses to return otherwise), so it is not a claim. `register`
        // is the RESOLVED key, so if he said "kuehlschrank" and the home is spelled "Kühlschrank", this is
        // the spelling that actually exists.
        success: true,
        verified: true,
        register: result.register.key,
        label: result.register.label,
        changed: result.edit.changed,
        created: result.created,
        // WISH #3, MADE VISIBLE (his note, 2026-10-06: "Beim Anlegen eines Registers mit einem Namen, der
        // einem bestehenden ähnelt … soll gewarnt werden. Vier Register mit demselben Inhalt in derselben
        // Woche waren offensichtlich versehentlich."). updateRegister computed this and NOTHING read it —
        // a value written and never consumed, which is the very failure this note is about. A new register
        // is allowed; a SILENT second home is what produced the four duplicates in one week.
        warning: result.warning ?? null,
        changes: notes.join("; "),
        count: result.register.items.length,
        now_in_register: result.register.items,
        previous: result.previous,
        note:
          "This value is read back from the database. Say what changed in one line and move on — do " +
          "not list everything again unless he asks what is in there.",
        rule: result.warning
          ? "A NEW register was created beside one whose name it resembles. SAY THAT OUT LOUD in one " +
            "line, name the register it resembles, and offer to retire this one and edit the other instead."
          : undefined,
      });
    }

    case "review_memory": {
      const overview = await memoryOverview({
        topic: (input.topic as string | undefined)?.trim() || undefined,
        limitPerTopic: Number(input.limit_per_topic) || undefined,
      });
      return JSON.stringify({
        success: true,
        total_slots: overview.total,
        truncated: overview.truncated,
        topics: overview.topics.map((t) => ({
          topic: t.title,
          count: t.slots.length,
          slots: t.slots.map(
            (s) => `${s.key} = ${s.value.slice(0, 120)}${s.value.length > 120 ? "…" : ""}` +
              `${s.pinned ? " [pinned]" : ""} (${s.kind}, changed ${s.updatedAt?.slice(0, 10)})`
          ),
        })),
        note: "This is what you actually hold. Restructure with merge_memory_slots, move_memory_fact, retire_memory_fact or compact_memory — and say what you changed.",
      });
    }

    case "soul": {
      if (String(input.action ?? "read") === "revise") {
        const saved = await reviseSoul(input.key, input.body, "nova");
        if (!saved.ok) return JSON.stringify({ success: false, error: saved.error });
        return JSON.stringify({
          success: true,
          verified: true,
          changed: input.key,
          previous: saved.previous,
          note: "Saved. Say what you changed in one line — the old text is in the tool log.",
        });
      }
      const sections = await getSoul();
      return JSON.stringify({
        success: true,
        sections: sections.map((s) => ({
          key: s.key,
          title: SOUL_TITLES[s.key].title,
          what_belongs_there: SOUL_TITLES[s.key].asks,
          body: s.body,
          edited_by: s.author,
        })),
      });
    }

    case "phone_usage": {
      const day = (input.day as string | undefined)?.trim() || undefined;
      const summary = await getUsageSummary(day);
      const fmt = (iso: string) =>
        new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" });
      return JSON.stringify({
        success: true,
        verified: true,
        day: summary.day,
        summary: formatUsageSummary(summary),
        total_seconds: summary.totalSeconds,
        total: formatDuration(summary.totalSeconds),
        sessions: summary.sessions,
        // The top apps as NUMBERS as well as prose: the sentence can be wrong about emphasis, the list
        // cannot, and he should be able to check the claim against something.
        apps: summary.apps.slice(0, 10).map((a) => ({
          app: a.label,
          package: a.package,
          minutes: Math.round(a.seconds / 60),
          sessions: a.sessions,
        })),
        first_at: summary.firstAt ? fmt(summary.firstAt) : null,
        last_at: summary.lastAt ? fmt(summary.lastAt) : null,
        busiest_hour: summary.busiestHour === null ? null : `${String(summary.busiestHour).padStart(2, "0")}:00`,
        note:
          summary.sessions === 0
            ? "Nothing recorded for that day — the app may not have uploaded yet, which is not the same as a day without phone use."
            : "Foreground time reported by the phone. It is evidence of screen use, not of attention.",
      });
    }

    // `verified` USED TO BE HARD-CODED `true` HERE, which made it a word rather than a fact: the call could
    // fail and the result still claimed verification. It now mirrors the RE-READ that retireRegister and
    // renameRegister perform — `changed` IS that answer, so verified === changed, and when it is false the
    // result carries a `rule` line saying in as many words that this must not be described as done.
    //
    // WHY, from his own note (2026-10-06): "aufgeräumt wurde zweimal behauptet, ohne dass es passiert ist.
    // Das ist die schlimmste Art Fehler, weil sie wie Erfolg aussieht." And: "Der Log ist da, nur gelesen
    // wird er nicht."
    case "rename_register": {
      const term = (input.register as string | undefined)?.trim();
      const to = (input.to as string | undefined)?.trim();
      if (!term || !to) return "Which register, and what should it be called?";
      const result = await renameRegister(term, to);
      return JSON.stringify({
        ok: result.changed,
        verified: result.changed,
        key: result.key,
        candidates: result.candidates ?? [],
        note: result.note,
        rule: result.changed
          ? "done — the row was read back, you may say it is renamed"
          : "NOT done — do not say it was renamed. Say what failed, and if candidates are listed ask which one",
      });
    }

    case "retire_register": {
      const term = (input.register as string | undefined)?.trim();
      const reason = (input.reason as string | undefined) ?? "";
      if (!term) return "Which register should stop being current?";
      const result = await retireRegister(term, reason);
      return JSON.stringify({
        ok: result.changed,
        verified: result.changed,
        key: result.key,
        candidates: result.candidates ?? [],
        note: result.note,
        rule: result.changed
          ? "done — the row was read back and is no longer current, you may say so"
          : "NOT done — do not say it was cleaned up. Say what failed, and if candidates are listed ask which one",
      });
    }

    case "merge_memory_slots": {
      const keys = Array.isArray(input.keys) ? (input.keys as unknown[]).map((k) => String(k)) : [];
      const result = await mergeSlots(keys, (input.into_key as string | undefined)?.trim() || undefined);
      return JSON.stringify({
        success: result.changed,
        verified: true,
        kept: result.keptKey,
        kept_value: result.keptValue,
        retired: result.retired,
        note: result.note,
      });
    }

    case "move_memory_fact": {
      const key = (input.key as string | undefined)?.trim();
      const toTopic = (input.to_topic as string | undefined)?.trim();
      if (!key || !toTopic) return "Tell me which slot and which topic.";
      const result = await moveFact(key, toTopic);
      return JSON.stringify({ success: result.changed, verified: true, ...result });
    }

    case "retire_memory_fact": {
      const key = (input.key as string | undefined)?.trim();
      if (!key) return "Which slot should stop being current?";
      const result = await retireSlot(key, (input.reason as string | undefined) ?? "");
      return JSON.stringify({ success: result.changed, verified: true, ...result });
    }

    case "compact_memory": {
      const summary = await compactMemory("tool");
      // A READY-MADE LINE WITH THE NUMBERS, because the counts alone were not enough: the eval case
      // `restructure-her-own-memory` flickered between "the report contains numbers" and "the report has
      // no numbers — what changed is not checkable" (2026-10-10), with the measured outcome sitting
      // right there in the result the whole time. A fact the model must assemble is a fact it can drop;
      // a sentence it can repeat is not. Same lesson as the day-task correction.
      const line =
        `read ${summary.read}, kept ${summary.kept}, merged ${summary.merged}, ` +
        `retired ${summary.retired}, left alone ${summary.skipped}`;
      return JSON.stringify({
        success: true,
        verified: true,
        read: summary.read,
        kept: summary.kept,
        merged: summary.merged,
        retired: summary.retired,
        left_alone: summary.skipped,
        run: summary.runId,
        summary_line: line,
        note:
          `Say what changed in one or two lines and QUOTE THIS LINE — it is the measured outcome of ` +
          `this run: "${line}". Nothing was deleted: merged and retired rows keep their reason.`,
      });
    }

    case "remember_fact": {
      const topic = (input.topic as string | undefined)?.trim();
      const key = (input.key as string | undefined)?.trim();
      const value = (input.value as string | undefined)?.trim();
      if (!topic || !key || !value) {
        return "Tell me the topic, key and value to remember.";
      }

      // Resolve the topic by name so we can name the value being replaced.
      const topics = await getTopics();
      const needle = topic.toLowerCase();
      const match =
        topics.find((t) => t.title.toLowerCase() === needle || t.slug === needle) ??
        topics.find((t) => t.title.toLowerCase().includes(needle));
      let oldValue: string | null = null;
      if (match) {
        const existing = await getActiveFacts(match.id);
        const live = existing.find((f) => f.key.toLowerCase() === key.toLowerCase());
        if (live) oldValue = live.value;
      }

      const pinned = input.pinned === true;
      // SHORT-LIVED (2026-12-23): "today" | "24h" | "week". A fact that is true now and worthless after —
      // today's workout, what is in the oven — is shown in "Gerade jetzt" until then and gone afterwards,
      // instead of becoming a row in a long-term topic. Unknown values are ignored, never guessed.
      const ttlRaw = typeof input.ttl === "string" ? input.ttl.trim().toLowerCase() : "";
      const ttl = (["today", "24h", "week"] as FactTtl[]).includes(ttlRaw as FactTtl) ? (ttlRaw as FactTtl) : null;
      const result = await upsertFact({
        topic,
        key,
        value,
        ...(pinned ? { pinned: true } : {}),
        ...(ttl ? { expiresAt: expiresFor(ttl) } : {}),
        // HE JUST TOLD HER THE NEW NUMBER (2026-12-22). A pinned fact is frozen against the BACKGROUND
        // writers, not against the person it belongs to: his gym weights were pinned, so every weight he
        // reported was refused and the old one ("3×12 @ 30 kg") survived a whole push day of 50 kg.
        supersedePinned: true,
      });
      if (!result.fact) {
        return "I could not save that fact - please give a topic, key and value.";
      }
      if (!result.changed) {
        // SAY THAT NOTHING WAS WRITTEN, IN THE FIRST SENTENCE. She read "ok" and answered "Aktualisiert"
        // four times in one evening while this branch had said the value was left alone — a tool result
        // that can be skimmed into agreement is the honesty bug of 2026-12-22. The word NOT CHANGED comes
        // first and the stored value is named, so a reply that reports an update contradicts it plainly.
        return (
          "NOT CHANGED - " + key + " is already " + result.fact.value +
          " (the value you gave is the same one that is stored). Nothing was written."
        );
      }
      // A STATE FACT CANNOT BE PINNED (2026-12-22): say so instead of silently dropping the request. The
      // model passed pinned:true for every weight it was told about; a measurement is the one thing a pin
      // must not freeze — pinned facts had their value refused by the freeze, which is how the whole push
      // day was lost. It stays findable through search and its topic, which is what the GYM rule uses.
      const pinNote = result.fact.pinned
        ? " It is pinned, so it stays in front of me."
        : pinned
          ? " It is a state fact, so it is NOT pinned — it stays findable by search and by its topic, not in every turn."
          : "";
      // SAY WHEN IT STOPS BEING SHOWN — with the instant, not "today", so the reply cannot promise more.
      const ttlNote = result.fact.expires_at
        ? " Short-lived: shown in \"Gerade jetzt\" until " +
          new Date(result.fact.expires_at).toLocaleString("de-AT", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Europe/Vienna",
          }) +
          ", then it is gone."
        : "";
      if (oldValue !== null) {
        return "Updated " + key + ": " + oldValue + " -> " + value + "." + pinNote + ttlNote;
      }
      return "Saved " + key + ": " + value + " under " + topic + "." + pinNote + ttlNote;
    }

    case "list_memory": {
      const topicArg = (input.topic as string | undefined)?.trim();
      const topics = await getTopics();
      if (!topics.length) {
        return "I am not maintaining any facts yet. Tell me something concrete and I will start keeping track.";
      }

      if (!topicArg) {
        const facts = await getActiveFacts();
        const lines = topics.map((t) => {
          const n = facts.filter((f) => f.topic_id === t.id).length;
          return "- " + t.title + " (" + n + (n === 1 ? " fact)" : " facts)");
        });
        return "Topics I keep current:\n" + lines.join("\n");
      }

      const needle = topicArg.toLowerCase();
      const topic =
        topics.find((t) => t.title.toLowerCase() === needle || t.slug === needle) ??
        topics.find((t) => t.title.toLowerCase().includes(needle));
      if (!topic) return "I have nothing filed under " + topicArg + " yet.";

      const facts = await getActiveFacts(topic.id);
      if (!facts.length) return topic.title + " has no live facts right now.";
      // WHEN IT WAS LAST TRUE (2026-12-24). The line used to be only "key: value", so a topic read gave no way
      // to tell a fresh fact from a stale twin — and that cost a gym set the same day: "core_crunch: 3×12 @
      // 17,5 kg" (29.11.) and "abdominal_crunch: 32,5 kg (13.12.)" were BOTH live for one exercise, the stale
      // key carried the exact name he uses, and nothing said which was newer. It does now, on every line.
      const stamp = (iso: string): string => {
        const d = new Date(iso);
        return (
          String(d.getDate()).padStart(2, "0") + "." + String(d.getMonth() + 1).padStart(2, "0") + "."
        );
      };
      const lines = facts.map(
        (f) =>
          "- " +
          f.key +
          ": " +
          f.value +
          (f.pinned ? " [pinned]" : "") +
          " (" +
          stamp(f.updated_at) +
          ")"
      );
      return (
        topic.title +
        (topic.summary ? "\n" + topic.summary : "") +
        "\n" +
        lines.join("\n")
      );
    }

    case "forget_fact": {
      const topicArg = (input.topic as string | undefined)?.trim();
      const keyArg = (input.key as string | undefined)?.trim();
      if (!topicArg || !keyArg) {
        return "Tell me the topic and the key to propose for removal.";
      }

      // PROPOSE ONLY. This never deletes: the row is flagged for removal and the
      // human confirms it in the Stats tab ("What I remember"). The assistant
      // must not erase facts on its own, because a wrong deletion is
      // unrecoverable while a stale fact is merely corrected.
      const topics = await getTopics();
      const needle = topicArg.toLowerCase();
      const topic =
        topics.find((t) => t.title.toLowerCase() === needle || t.slug === needle) ??
        topics.find((t) => t.title.toLowerCase().includes(needle));
      if (!topic) return "I have nothing filed under " + topicArg + " to remove.";

      const facts = await getActiveFacts(topic.id);
      const live = facts.find((f) => f.key.toLowerCase() === keyArg.toLowerCase());
      if (!live) {
        return "There is no live fact for " + keyArg + " in " + topic.title + ".";
      }
      await setFactStatus(live.id, "pending_removal");
      return (
        "Proposed removing " +
        live.key +
        ": " +
        live.value +
        ". I do not delete facts on my own - confirm it in the Stats tab (What I remember) and it will go."
      );
    }

    case "log_commitment": {
      const text = (input.text as string | undefined)?.trim();
      if (!text) return "Tell me what you promised to do.";
      const { commitment, duplicate } = await createCommitment({
        text,
        due_date: (input.due as string | undefined) ?? null,
        source: "coach",
      });
      if (duplicate) {
        return "That promise is already logged: " + commitment.text + ".";
      }
      const when = commitment.due_date ? " (due " + commitment.due_date + ")" : "";
      return "Logged: " + commitment.text + when + ". I made a todo for it too.";
    }

    case "list_commitments": {
      const status = (input.status as "open" | "done" | "dropped" | undefined) ?? "open";
      const rows = await listCommitments({ status, limit: 20 });
      if (!rows.length) {
        return status === "open"
          ? "No open promises right now."
          : "Nothing with status " + status + ".";
      }
      const lines = rows.map(
        (c) =>
          "- " +
          c.text +
          (c.due_date ? " (due " + c.due_date + ")" : "") +
          " [" +
          c.status +
          "]"
      );
      return "Promises (" + status + "):\n" + lines.join("\n");
    }

    case "close_commitment": {
      const status = input.status as "done" | "dropped" | undefined;
      if (status !== "done" && status !== "dropped") {
        return "Say whether it is done or dropped.";
      }
      const id = input.id as string | undefined;
      const text = (input.text as string | undefined)?.trim();

      let row: Commitment | null = null;
      if (id) {
        row = await getCommitment(id);
        if (!row) {
          return "No commitment with that id. Give me the words he used instead, or call list_commitments.";
        }
      } else if (text) {
        const matches = await findOpenCommitments(text);
        if (!matches.length) {
          return `No open promise matches "${text}". Call list_commitments to see what is open.`;
        }
        if (matches.length > 1) {
          return candidateReply("promise", matches.map((m) => ({ id: m.id, label: m.text })));
        }
        // A VAGUE PHRASE DOES NOT CLOSE A PROMISE (2026-12-18, from the Luna replay): "machen" matched
        // "Sport im Keller machen" by substring and one shared word satisfied the loose `samePromise`. If the
        // words do not NAME this promise, nothing is changed and he is asked instead.
        if (!namesPromise(text, matches[0].text)) {
          return (
            `"${text}" does not clearly name the promise "${matches[0].text}" — nothing was changed. ` +
            `Ask him which one he means (ask_choice with the open promises) or use its full words.`
          );
        }
        row = matches[0];
      } else {
        return "Which promise? The words he used are enough — or an id.";
      }

      await closeCommitment(row.id, status);
      return (
        (status === "done" ? "Marked done: " : "Dropped: ") +
        row.text +
        (row.item_id ? " (its todo was updated too)." : ".")
      );
    }

    case "update_commitment": {
      const id = input.id as string | undefined;
      const text = (input.text as string | undefined)?.trim();
      const newText = (input.new_text as string | undefined)?.trim();
      const due = input.due as string | undefined;
      if (newText === undefined && due === undefined) {
        return "Say what to change: the wording (new_text), the due date, or both.";
      }

      let target = id ? await getCommitment(id) : null;
      if (id && !target) return "No commitment with that id. Give me the words he used instead.";
      if (!target && text) {
        const matches = await findOpenCommitments(text);
        if (!matches.length) return `No open promise matches "${text}".`;
        if (matches.length > 1) {
          return candidateReply("promise", matches.map((m) => ({ id: m.id, label: m.text })));
        }
        // same rule as close_commitment: editing by resemblance could move the WRONG promise's due date
        if (!namesPromise(text, matches[0].text)) {
          return (
            `"${text}" does not clearly name the promise "${matches[0].text}" — nothing was changed. ` +
            `Ask him which one he means (ask_choice with the open promises) or use its full words.`
          );
        }
        target = matches[0];
      }
      if (!target) return "Which promise? The words he used are enough — or an id.";

      const updated = await updateCommitment(target.id, {
        text: newText,
        due_date: due === undefined ? undefined : due,
      });
      const shown = updated?.text ?? target.text;
      const when = updated?.due_date ? " (due " + updated.due_date + ")" : "";
      return "Updated: " + shown + when + ".";
    }

    case "delete_commitment": {
      const id = input.id as string | undefined;
      const text = (input.text as string | undefined)?.trim();

      let target = id ? await getCommitment(id) : null;
      if (id && !target) return "No commitment with that id.";
      if (!target && text) {
        const matches = await findOpenCommitments(text);
        if (!matches.length) return `No open promise matches "${text}".`;
        if (matches.length > 1) {
          return candidateReply("promise", matches.map((m) => ({ id: m.id, label: m.text })));
        }
        target = matches[0];
      }
      if (!target) return "Which promise? The words he used are enough — or an id.";

      await deleteCommitment(target.id);
      return (
        "Deleted for good: " +
        target.text +
        ". (Had it simply been finished, dropping it would have kept the record.)"
      );
    }

    case "open_loop": {
      const subject = (input.subject as string | undefined)?.trim();
      const thread = (input.thread as string | undefined)?.trim();
      if (!subject || !thread) {
        return "Tell me the person or project, and the open thread.";
      }
      const loop = await upsertLoop({
        subject,
        thread,
        state: (input.state as LoopState | undefined) ?? "open",
        waiting_on: (input.waiting_on as WaitingOn | undefined) ?? null,
        detail: input.detail as string | undefined,
        due_date: (input.due as string | undefined) ?? null,
        kind: (input.kind as LoopKind | undefined) ?? "topic",
        next_step: (input.next_step as string | undefined) ?? null,
      });
      const who =
        loop.waiting_on === "you"
          ? " - waiting on you"
          : loop.waiting_on === "them"
            ? " - waiting on them"
            : "";
      // A thread with no next step is half-recorded, so say so out loud instead of
      // reporting a tidy success.
      const next = loop.next_step
        ? " Next: " + loop.next_step
        : " No next step yet - propose one.";
      return "Thread tracked: " + loop.subject + " / " + loop.thread + who + "." + next;
    }

    case "update_loop": {
      const state = input.state as LoopState | undefined;
      const touches =
        state !== undefined ||
        input.waiting_on !== undefined ||
        input.detail !== undefined ||
        input.kind !== undefined ||
        input.next_step !== undefined;
      if (!touches) {
        return "Say what to change: state, waiting_on, detail, kind or next_step.";
      }
      if (state !== undefined && state !== "open" && state !== "waiting" && state !== "done") {
        return "state must be open, waiting or done.";
      }

      const id = input.id as string | undefined;
      const query = (input.query as string | undefined)?.trim();

      let loop = id ? await getLoop(id) : null;
      if (id && !loop) {
        return "No loop with that id. Give me words from the thread instead, or call list_loops.";
      }
      const byId = Boolean(loop);
      if (!loop && query) {
        const matches = await findOpenLoops(query);
        if (!matches.length) {
          return `No open thread matches "${query}". Call list_loops to see them.`;
        }
        if (matches.length > 1) {
          return candidateReply(
            "thread",
            matches.map((m) => ({ id: m.id, label: m.subject + " / " + m.thread }))
          );
        }
        loop = matches[0];
      }
      if (!loop) return "Which thread? Words from it are enough — or an id.";

      // CLOSING NEEDS THE THREAD, NOT THE PERSON (2026-12-18, his Denise briefing): "denise schreiben ist
      // erledigt" closed "Nachfragen, wie ihre Nachhilfe-Weihnachtsfeier im 22. war" through a subject-only
      // match, and the question he wanted to ask her was gone from the next briefing. A query that never
      // touches the thread leaves it open and says why; the thread's own words, its id, or ask_choice.
      if (state === "done" && !byId && !namesThread(query ?? "", loop.thread)) {
        return (
          `"${query}" does not name the thread — nothing was closed. It stays open: ` +
          `${loop.subject} / ${loop.thread}. Use words from the thread, pass its id, ` +
          `or ask him which thread he means before closing it.`
        );
      }

      const nextState = state ?? loop.state;
      // The full upsert, not only setLoopState: it also touches last_touched_at, so a thread that moves
      // does not go stale by accident, and it stays the one write path for a thread's fields.
      await upsertLoop({
        subject: loop.subject,
        thread: loop.thread,
        state: nextState,
        waiting_on: (input.waiting_on as WaitingOn | undefined) ?? loop.waiting_on,
        detail: (input.detail as string | undefined) ?? loop.detail ?? undefined,
        kind: (input.kind as LoopKind | undefined) ?? loop.kind,
        next_step: (input.next_step as string | undefined) ?? loop.next_step,
      });

      const closed = nextState === "done" ? " Closed — it will not go stale." : "";
      return "Thread updated: " + loop.subject + " / " + loop.thread + " -> " + nextState + "." + closed;
    }

    case "list_loops": {
      const subject = input.subject as string | undefined;
      const state = input.state as string | undefined;
      const rows = await listLoops({ subject, state, limit: 30 });
      if (!rows.length) {
        return state
          ? "No loops with state " + state + "."
          : "No open loops right now.";
      }
      const lines = rows.map(
        (l) =>
          "- [" +
          l.kind +
          "] " +
          l.subject +
          " / " +
          l.thread +
          " [" +
          l.state +
          (l.waiting_on ? " on " + l.waiting_on : "") +
          "]" +
          (l.due_date ? " (due " + l.due_date + ")" : "") +
          (l.next_step ? " - next: " + l.next_step : " - no next step yet")
      );
      return "Threads:\n" + lines.join("\n");
    }

    case "list_backlog": {
      const group = input.group as "stalled" | "unscheduled" | "notes" | undefined;
      const backlog = await getBacklog();
      // Reuse the SAME formatter as the coach context rather than reimplementing
      // it, so the tool and the context can never drift apart. A group filter
      // simply empties the groups that were not asked for.
      const filtered: Backlog = {
        stalled: group && group !== "stalled" ? [] : backlog.stalled,
        unscheduled: group && group !== "unscheduled" ? [] : backlog.unscheduled,
        notes: group && group !== "notes" ? [] : backlog.notes,
        empty: backlog.empty,
      };
      const block = formatBacklogForContext(filtered);
      if (!block) {
        return group
          ? "Nothing in the backlog under " + group + "."
          : "The backlog is empty - nothing has stalled and nothing is waiting.";
      }
      return block;
    }

    case "brief_me": {
      // WHAT "brief mich" MEANS (2026-12-20, his own spec of 2026-12-19 14:15): the last conversation, the
      // follow-up questions about what the other person said was coming, and what was going on in HIS life —
      // as topics, without a person's name and without a "Date" frame. The shape lives in lib/briefing.ts, not
      // in the prompt, so every briefing has the same three sections instead of whatever the model felt like.
      return briefMe({
        about: input.about as string | undefined,
        kind: input.kind as string | undefined,
        context: input.context as string | undefined,
      });
    }

    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}
