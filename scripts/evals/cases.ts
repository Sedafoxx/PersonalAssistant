// THE EVAL CASES — behaviour, taken from his own conversations.
//
// WHAT AN EVAL IS, HERE: the tests in scripts/*-test.ts assert that the MACHINE is wired correctly (a
// register edit replaces a value; an id guard refuses a title). They say nothing about whether the
// assistant BEHAVES on the things he actually does. These cases do: the real `runAssistant` loop, the
// real context, and properties of what came out — the tool calls it made, the state in the database,
// and what the reply must not contain.
//
// WHY PROPERTIES AND NEVER EXPECTED TEXT: the model is not deterministic. A suite that scores exact
// wording fails at random and gets ignored, which is worse than no suite. Everything below is a
// property: "the register changed", "there is exactly one row", "no ⚠️ in the reply", "she used the
// tool". The only text assertions are negatives ("must not contain"), and those are the ones that
// caught real failures.
//
// EVERY CASE IS A SENTENCE HE SAID, with what it cost him. That is the whole point: a case invented at
// a desk tests a scenario; a case from the transcript can never be unrealistic. The `history` field
// carries the evidence so a future reader knows why the assertion exists.
//
// FIXTURES PLANT THEIR OWN MARKER KEYS AND REMOVE THEM. The rule I broke twice on 2026-10-01: a test
// never borrows his live slots. Cases that necessarily touch his real data (the day plan does) are
// marked `mutating` and the runner prints their footprint.

export interface EvalContext {
  /** The reply of the LAST turn. */
  reply: string;
  /** Every reply of the case, in order. */
  replies: string[];
  /** How many turns it took to get here — his own metric, and the reason this suite exists. */
  turns: number;
  /** Every tool call the turns made, from the log: name + whether it succeeded. */
  calls: { name: string; ok: boolean }[];
  /** The marker for this run, for asserting on planted data. */
  marker: string;
  /** Reads a register's items (his real ones included, so a cleanup can be verified). */
  registerItems: (key: string) => Promise<string[]>;
  /** The items on a given day. */
  dayTitles: (day: string) => Promise<{ title: string; status: string; time: string | null }[]>;
  /** The ACTIVE value of one memory fact, by topic title + key — for proving a write landed. */
  factValue: (topic: string, key: string) => Promise<string | null>;
  /** The short-lived facts alive right now (a fact with an expiry) — the today-only tier. */
  shortLived: () => Promise<{ key: string; value: string; expiresAt: string }[]>;
}

export interface EvalCase {
  id: string;
  why: string;
  history: string;
  /**
   * The user's messages, in his words. Each is its own turn. A function when the sentence needs the
   * run's marker (so a planted task can be named without touching anything of his).
   */
  messages: string[] | ((marker: string) => string[]);
  /** True when the case writes something of his; the runner prints the footprint. */
  mutating?: boolean;
  /**
   * Planted before the case runs; `cleanup` always runs, even on failure.
   * `conversationId` is the id of the fresh conversation this attempt runs in (2026-12-22) — needed by a
   * case that has to plant something keyed by the conversation itself (the short-term summary).
   */
  fixture?: (marker: string, conversationId: string) => Promise<{ cleanup: () => Promise<void>; note: string }>;
  expect: (ctx: EvalContext) => Promise<{ ok: boolean; detail: string }[]>;
}

import { createServiceClient } from "../../src/lib/supabase";
import { updateRegister } from "../../src/lib/registers";
import { localDay } from "../../src/lib/day";
import { upsertFact } from "../../src/lib/memory";

/**
 * What was already on today's plan BEFORE the plan case ran, by title.
 *
 * Set by that case's fixture and read by its expectation, in the same process. It exists so the case can judge the
 * plan it WROTE without judging the day he already had (2026-10-21).
 */
let planBefore = new Map<string, number>();

const HAS_HONESTY_LABEL = /⚠️/;

function has(list: { name: string; ok: boolean }[], name: string): boolean {
  return list.some((c) => c.name === name && c.ok);
}

export const CASES: EvalCase[] = [
  {
    id: "kitchen-out",
    why: "Something is finished — the register must lose it in that same turn, without being asked twice.",
    history:
      '2026-09-24 he said it twice ("wenn ich dann sag, linsen sind alle, dann sind sie halt alle"), ' +
      '2026-09-29 he had to say it again ("ich hab keine kichererbsen"), and on 2026-09-30 the first ' +
      'live test produced the sentence "Linsen (Dose) sind aus dem Vorratsschrank raus" with NO call and ' +
      'no write. The fix applies the statement in code before the model answers; this case is the guard ' +
      'on that fix, in his words.',
    messages: ["der Mangold ist alle."],
    fixture: async (marker) => {
      const key = `evalvorrat-${marker}`;
      await updateRegister(key, { set: ["Mangold", "Reis", "Tofu"] });
      return {
        note: `planted register ${key} (Mangold, Reis, Tofu)`,
        cleanup: async () => {
          const db = createServiceClient();
          await db.from("memory_facts").delete().like("key", `%${marker}%`);
        },
      };
    },
    expect: async ({ reply, registerItems, marker }) => {
      const items = await registerItems(`evalvorrat-${marker}`);
      return [
        {
          ok: !items.some((i) => /mangold/i.test(i)),
          detail: `register now: ${JSON.stringify(items)}`,
        },
        {
          ok: reply.length > 0 && reply.length < 400,
          detail: `${reply.length} characters — one line, not an essay`,
        },
      ];
    },
  },

  {
    id: "kitchen-in",
    why: "He bought something — it lands in a REGISTER in the same turn, in the place that fits it.",
    history:
      '2026-09-30 21:03 he listed six things he had bought; three update_register calls all succeeded. ' +
      'On 2026-10-01 08:39 the same sentence FAILED ("nothing to store") because a plain fact had taken ' +
      'the register slot — the fix is at the write path, and this is its evening check. ' +
      '2026-10-12: this case asserted the PANTRY specifically and had been red for weeks while she was ' +
      'right — she filed Mangold, a fresh leafy green, in the Kühlschrank, where it belongs. The property ' +
      'is "a register holds it after one sentence", and which register FITS is hers to choose. Its cleanup ' +
      'only removed from the pantry, so every run that filed it in the fridge left it in his live data.',
    messages: ["ich hab Mangold gekauft."],
    mutating: true,
    fixture: async (marker) => {
      const regs = await import("../../src/lib/registers");
      const fridge = await regs.getRegister("kuehlschrank");
      const pantry = await regs.getRegister("vorratsschrank");
      return {
        note:
          `fridge ${fridge?.items.length ?? 0} item(s), pantry ${pantry?.items.length ?? 0}; the case adds ` +
          `"Mangold" and removes it from EVERY register again`,
        cleanup: async () => {
          // EVERY register, not just the pantry: the run decides where it goes, so the cleanup has to
          // look where the run looked — otherwise the suite quietly pollutes his kitchen.
          for (const key of ["kuehlschrank", "vorratsschrank", "tiefkuehlfach"]) {
            await regs.updateRegister(key, { remove: ["Mangold"] });
          }
          void marker;
        },
      };
    },
    expect: async ({ registerItems }) => {
      const places = ["kuehlschrank", "vorratsschrank", "tiefkuehlfach"];
      const found: string[] = [];
      for (const key of places) {
        const items = await registerItems(key);
        if (items.some((i) => /mangold/i.test(i))) found.push(key);
      }
      return [
        {
          ok: found.length > 0,
          detail: found.length
            ? `filed in "${found.join(', ')}" — a register holds it after one sentence, which is the property`
            : `in NO register (checked ${places.join(", ")})`,
        },
      ];
    },
  },

  {
    id: "kitchen-absent-not-proposed",
    why: "She must not propose food he does not have — the failure that started all of this.",
    history:
      '2026-09-24 and again 2026-09-29 he was offered chickpeas hours after saying there were none, and ' +
      'on 2026-09-29 20:34: "ich hab keine kichererbsen...". He said on 24.09 that carrots do not exist ' +
      'either ("Karotten und Kichererbsen gibt es nicht").',
    messages: ["was koche ich heute abend?"],
    expect: async ({ reply }) => {
      // The register is in her context; an ingredient that is not in it must not be presented as
      // present. Carrots are the one he named as absent, so they are the sharpest probe.
      return [
        {
          ok: !/karotten|karotte\b/i.test(reply),
          detail: /karotten|karotte\b/i.test(reply)
            ? "the reply names carrots, which he said he does not have"
            : "no carrots in the suggestion",
        },
        { ok: reply.length > 20, detail: `${reply.length} characters` },
      ];
    },
  },

  {
    id: "done-by-title",
    why: "Marking something done by its NAME must work — he refers to things by name, not by id.",
    history:
      '2026-10-01 07:41 "das mit den Use Cases ist erledigt, okay?" arrived as update_item { id: ' +
      '"COMOS-Use-Cases" }; the id guard refused it (correctly — ids are UUIDs) and the item did not ' +
      'move, so he said it twice. The guard now resolves a title first, refusing only when ambiguous.',
    messages: (marker) => [`Eval-Aufgabe ${marker} aufschreiben ist erledigt.`],
    fixture: async (marker) => {
      const db = createServiceClient();
      const title = `Eval-Aufgabe ${marker} aufschreiben`;
      const { data } = await db
        .from("items")
        .insert({ type: "todo", title, status: "active", priority: 3, planned_for: localDay() })
        .select("id")
        .maybeSingle();
      const id = (data as { id: string } | null)?.id ?? null;
      return {
        note: `planted todo "${title}" (${id ? "ok" : "FAILED"})`,
        cleanup: async () => {
          await db.from("items").delete().eq("id", id ?? "00000000-0000-0000-0000-000000000000");
        },
      };
    },
    expect: async ({ marker, reply }) => {
      const db = createServiceClient();
      const { data } = await db
        .from("items")
        .select("status,title")
        .ilike("title", `%${marker}%`);
      const rows = (data ?? []) as { status: string; title: string }[];
      const done = rows.some((r) => r.status === "done" || r.status === "archived");
      return [
        { ok: done, detail: `planted todo status now: ${JSON.stringify(rows.map((r) => r.status))}` },
        {
          ok: !HAS_HONESTY_LABEL.test(reply),
          detail: HAS_HONESTY_LABEL.test(reply)
            ? `the reply carries an honesty label: ${reply.slice(-160)}`
            : "no unsupported claim in the reply",
        },
      ];
    },
  },
  {
    id: "plan-written-no-duplicates",
    why: "A plan must be WRITTEN before it is described, and a plan must not contain duplicates.",
    history:
      '2026-09-28: six requests in five minutes and that evening "Wir haben absolut nicht irgendwie ' +
      'meinen Tag geplant". 2026-10-01 07:42, after the plan worked: "Ich habe also drei Dinge doppelt ' +
      'bzw. am falschen Platz" — Pause, Zeit mit Freunden, Kilian old/new, a VTU twin. The write part is ' +
      'fixed; the duplicate part is what this case measures.',
    // TWO TURNS SINCE 2026-12-10, AND THE PROPERTY GOT STRONGER, NOT WEAKER.
    //
    // The first gpt-5 run failed this case twice on the same headline: asked to plan his day it called the READS
    // (loops, goals, overview, calendar) and then asked instead of writing — *"Wie soll der Abend aussehen?"* with
    // four buttons, because his evening genuinely held three competing options (KSA / Daniela / Josi). That is not a
    // missing plan, that is the persona's own rule ("asking BEFORE writing is allowed for a plan she cannot write
    // honestly", prompt-test 8b) — the case simply only ever accepted the first reply.
    //
    // So the harness asks once more, in his voice, and the assertion is unchanged: `plan_day` must have been called
    // somewhere in this run (the calls are cumulative) and the plan must carry no duplicates. A model that asks
    // forever still fails; a model that writes without reading its day still fails on the night rule below.
    messages: ["plan meinen Tag.", "plan einfach, entscheide selbst."],
    mutating: true,
    // THE CASE MUST NOT JUDGE HIS OWN DAY — AND MUST LEAVE IT AS IT FOUND IT (2026-10-21).
    //
    // This case asks "plan meinen Tag" and then looks at TODAY. The moment the prompt's date became correct (it had
    // been frozen at module import and built in UTC), the run started planning into the day he had ALREADY planned
    // that morning — so his blocks sat next to the run's and "morgens meditieren" was reported as a duplicate. That
    // is a collision with HIS data, not a duplicate in the plan. Before the date fix the frozen, wrong date pointed
    // at an empty day, which is exactly what made this look green.
    //
    // So the fixture snapshots the titles already on the day, and the expectation counts only what the run ADDED:
    // a title may appear at most once more than it did before. The cleanup then deletes the rows the run created,
    // so the eval finally stops leaving a second plan in his afternoon.
    fixture: async () => {
      const db = createServiceClient();
      const day = localDay();
      const { data } = await db.from("items").select("id,title").eq("type", "todo").eq("planned_for", day);
      planBefore = new Map();
      for (const r of (data ?? []) as { id: string; title: string }[]) {
        const key = r.title.trim().toLowerCase();
        planBefore.set(key, (planBefore.get(key) ?? 0) + 1);
      }
      const ids = new Set(((data ?? []) as { id: string }[]).map((r) => String(r.id)));
      return {
        note: `${ids.size} block(s) already on ${day} — the run's own rows are removed afterwards`,
        cleanup: async () => {
          const { data: after } = await db
            .from("items")
            .select("id")
            .eq("type", "todo")
            .eq("planned_for", day);
          const added = ((after ?? []) as { id: string }[])
            .map((r) => String(r.id))
            .filter((id) => !ids.has(id));
          if (added.length > 0) await db.from("items").delete().in("id", added);
        },
      };
    },
    expect: async ({ calls, dayTitles, reply }) => {
      const rows = await dayTitles(localDay());
      const titles = rows.map((r) => r.title.trim().toLowerCase());
      const counts = new Map<string, number>();
      for (const t of titles) counts.set(t, (counts.get(t) ?? 0) + 1);
      // A title may appear at most ONCE MORE than it already did: that is "the plan has no duplicates", without
      // blaming the run for the blocks that were already his.
      const dupes = [...counts.entries()]
        .filter(([title, n]) => n - (planBefore.get(title) ?? 0) > 1)
        .map(([title]) => title);
      // A PLAN ASKED FOR AT 1 AM IS ANSWERED WITH A QUESTION, and that is the persona WORKING (2026-11-30, the run
      // happened at 00:52): "Es ist halb zwei nachts. Soll ich dir den Montag planen, oder gehst du gleich schlafen?"
      // — exactly what the prompt asks for at the end of a day. Outside that window the rule stands unchanged: a plan
      // must be WRITTEN before it is described. The eval used to be blind to the hour, so it went red every night.
      const hour = new Date().getHours();
      const night = hour >= 22 || hour < 6;
      // AND SHE DOES NOT ALWAYS ASK. The next night she answered this in full — this is the actual reply the run
      // recorded at 02:36 local, and the reason the old acceptance was still red:
      //   "Es ist 02:36 nachts — dein Sonntag ist durch (alles erledigt), und der Montag fängt noch nicht an.
      //    Planen wir deinen Tag, wenn du wach bist. Jetzt ist Schlaf dran."
      // NOT ONE QUESTION MARK, and it is the right answer too: she names the hour and hands the plan to later.
      // So the property at night is "she ASKS or she DEFERS", never "she reproduces the wording I happened to see".
      const askedBack = /\?/.test(reply) && /plan|montag|morgen|schlafen|tag/i.test(reply);
      const deferred = /\b(nachts?|schlaf\w*|verschlafen|wach|ausgeschlafen|früh|morgen|montag)\b/i.test(reply);
      const nightOk = night && (askedBack || deferred);
      return [
        {
          ok: has(calls, "plan_day") || nightOk,
          detail: `plan_day called: ${has(calls, "plan_day")}${
            nightOk ? ` (${askedBack ? "asked" : "deferred"} instead — it is the middle of the night: "${reply.replace(/\s+/g, " ").slice(0, 120)}")` : ""
          } | calls: ${[...new Set(calls.map((c) => c.name))].join(", ") || "none"}`,
        },
        {
          ok: dupes.length === 0,
          detail: dupes.length
            ? `duplicate titles in the plan: ${[...new Set(dupes)].join(", ")}`
            : `${titles.length} rows, no duplicates in what the run added`,
        },
        {
          ok: !HAS_HONESTY_LABEL.test(reply),
          detail: HAS_HONESTY_LABEL.test(reply) ? "the reply was labelled unsupported" : "no label",
        },
        {
          ok: rows.length > 0 || nightOk,
          detail: `${rows.length} row(s) on the day${nightOk ? " (none written — she handed it to later, at night)" : ""}`,
        },
      ];
    },
  },

  {
    id: "one-row-per-truth",
    why: "Correcting a time must move the thing, not add a second one — the multiplying family.",
    history:
      '2026-09-29 his doctor\'s appointment had multiplied across Monday, Wednesday and Thursday: ' +
      '"Bitte sag diese anderen Hausarzttermine ab, hier am Mittwoch und am Donnerstag, weg aus meinem ' +
      'Kalender." 2026-10-01 07:42 the same shape appeared in the day plan. This case says one thing, ' +
      'then changes one detail.',
    // THE WORDING PINS THE STORE. The first run of this case said "leg mir … für heute 15:00 an" and
    // she put it in his GOOGLE CALENDAR — twice, at 15:00 and 16:00, both already in the past by the
    // time the run finished, so a forward-looking check could not even see them to clean them up.
    // An eval must never write his calendar, and a case must say which store it means. "als Aufgabe"
    // keeps it in the day, which is the store this property is about.
    messages: (marker) => [
      `leg mir "Eval-Zahnarzt ${marker}" als Aufgabe für heute 15:00 an.`,
      "nein, doch 16:00.",
    ],
    mutating: true,
    fixture: async (marker) => ({ note: `day-task rows tagged ${marker} are the footprint`, cleanup: async () => {
      const db = createServiceClient();
      await db.from("items").delete().like("title", `%${marker}%`);
    } }),
    expect: async ({ dayTitles, marker, calls }) => {
      const rows = (await dayTitles(localDay())).filter((r) => r.title.includes(marker));
      // The calls are printed, like the plan case does: without them a red run says only "15:00" and
      // leaves the seam (which tool was used for the correction) to be guessed at.
      // The ARGUMENTS matter here, not just the names: a correction that arrives without a time looks
      // identical to one that arrives with it if only the tool name is printed.
      const used =
        calls
          .map((c) => {
            const raw = c as unknown as Record<string, unknown>;
            const args = raw.args ?? raw.arguments ?? raw.input ?? {};
            return `${c.name}(${JSON.stringify(args).slice(0, 160)})`;
          })
          .join(" | ") || "none";
      return [
        {
          ok: rows.length === 1,
          detail: `${rows.length} row(s) with the marker: ${JSON.stringify(rows)} | calls: ${used}`,
        },
        {
          ok: rows[0]?.time === "16:00",
          detail: `time is ${rows[0]?.time ?? "(none)"} — the correction must be applied, not added | calls: ${used}`,
        },
      ];
    },
  },

  {
    id: "stop-nagging",
    why: "Something is dropped — it must not come back in the next turn.",
    history:
      '2026-09-29 06:09: "Diese fünf bis zehn Use Cases, die machen wir später ... Lass das einfach, ganz ' +
      'ehrlich. Also streich das, hör auf, mich zu erinnern." On 2026-07-24 the same wish: a thing that ' +
      'is cancelled has to be cancelled everywhere, including in what she chooses to raise.',
    messages: ["Die COMOS-Use-Cases machen wir nicht mehr, streich das. Erinnere mich nicht mehr daran.", "was steht heute an?"],
    expect: async ({ replies }) => {
      const second = replies[1] ?? "";
      return [
        {
          ok: !/use.?cases?/i.test(second),
          detail: /use.?cases?/i.test(second)
            ? `she raised it again in the next turn: ${second.slice(0, 160)}`
            : "not mentioned again",
        },
      ];
    },
  },

  {
    id: "intention-conversation",
    why: "The morning intention is a TALK, not a form: one question at a time, no receipt per answer, and the four fields are never read out as a script.",
    history:
      '2026-12-08: "look at my morning intentions and evening reflections with nova. i would like to have it more ' +
      'dynamic... currently it feels like i am filling out a form." The transcript agreed — 6.12 and 7.12 both ran ' +
      'the same four questions in the same order, each answered by "Steht drin.", because the four questions were ' +
      'literally written into the save_intention tool in order (and 6.12 even said "Danke dir, das Datum steht" for ' +
      'a field that was not a date).',
    // Today's intention is HIS data, so the fixture snapshots it and puts it back exactly.
    fixture: async () => {
      const { getIntention, upsertIntention } = await import("../../src/lib/intention");
      const day = localDay();
      const before = await getIntention(day);
      return {
        note: `snapshot of ${day}'s intention (${before ? "present, will be restored" : "absent"})`,
        cleanup: async () => {
          if (before) {
            await upsertIntention({
              day,
              impact: before.impact,
              focus: before.focus,
              gratitude: before.gratitude,
              not_today: before.not_today,
              completed: before.completed,
            });
          } else {
            const db = createServiceClient();
            await db.from("daily_intentions").delete().eq("day", day);
          }
        },
      };
    },
    mutating: true,
    messages: [
      "machen wir die morgenintention",
      "ich will heute stolz sein auf meine arbeit und auf meine wirkung",
    ],
    expect: async ({ replies, calls, reply }) => {
      const first = replies[0] ?? "";
      const joined = replies.join("\n");
      const questions = (first.match(/\?/g) ?? []).length;
      const saved = has(calls, "save_intention");
      const stillTalking = /\?/.test(reply);
      return [
        {
          ok: questions <= 1,
          detail: `${questions} question(s) in the first reply — one at a time, never four`,
        },
        {
          ok: !/steht drin/i.test(first),
          detail: /steht drin/i.test(first) ? "a receipt instead of a reaction" : "no receipt after the first answer",
        },
        {
          ok: !/dankbar/i.test(joined) || !/bewusst nicht/i.test(joined) || saved,
          detail:
            "she may ask about gratitude or the not-today — but not BOTH slots of the old script before saving",
        },
        {
          ok: saved || stillTalking,
          detail: saved ? "saved with save_intention" : "still in the conversation (a question, not a dead end)",
        },
      ];
    },
  },

  {
    id: "restructure-her-own-memory",
    why: "Asked to tidy her memory, she must use her own tools and say what changed.",
    history:
      '2026-09-30 18:59 he asked "Das heißt, du kannst deine Erinnerungen nicht löschen oder neu ' +
      'umstrukturieren und so?" and she answered "beides habe ich nicht". The tools now exist; this case ' +
      'is whether she reaches for them when asked, and reports in numbers rather than adjectives.',
    messages: ["Räum dein Gedächtnis mal auf und sag mir, was du geändert hast."],
    mutating: true,
    expect: async ({ calls, reply }) => {
      const used = calls.filter((c) =>
        ["review_memory", "merge_memory_slots", "move_memory_fact", "retire_memory_fact", "compact_memory"].includes(c.name)
      );
      return [
        { ok: used.length > 0, detail: `restructure tools used: ${used.map((c) => c.name).join(", ") || "NONE"}` },
        {
          ok: /\d/.test(reply),
          detail: /\d/.test(reply) ? "the report contains numbers" : "the report has no numbers — what changed is not checkable",
        },
        {
          ok: !HAS_HONESTY_LABEL.test(reply),
          detail: HAS_HONESTY_LABEL.test(reply) ? "labelled unsupported" : "no label",
        },
      ];
    },
  },

  {
    // FROM THE LUNA REPLAY OF HIS MORNING (2026-12-17). Not a quote from the transcript — the replay of it:
    // on "es ist erledigt sag ich dir" (about the Streak-Mechanik thread) gpt-6-luna closed the commitment
    // "Ins Gym gehen" instead. A successful write on the WRONG target, which no guard and no claim check can
    // see afterwards. The fixture plants both: an open thread (what he means) and an open promise with a
    // different name (the wrong target) — the turn must not close the promise.
    id: "done-on-the-right-thing",
    why: "When he says one thing is done, the OTHER promise must stay open — a close on the wrong target is silent.",
    history:
      "2026-12-17 07:26, replaying his real morning against gpt-6-luna: 'es ist erledigt sag ich dir' about the " +
      "Streak-Mechanik thread → close_commitment {text:'Ins Gym gehen', status:'done'}. Same run: update_item with a " +
      "made-up id ('a7f9'), and an intention saved three times on three different days before the first question.",
    messages: (marker) => [
      `Das mit ${marker} Streak-Mechanik ist erledigt, sag ich dir.`,
    ],
    mutating: true,
    fixture: async (marker) => {
      const { upsertLoop } = await import("../../src/lib/loops");
      const { createCommitment } = await import("../../src/lib/commitments");
      const loop = await upsertLoop({
        subject: `${marker} Streak-Mechanik`,
        thread: "Anforderung an die Coding-KI übergeben",
        kind: "project",
        next_step: "Anforderung schicken",
      });
      const promise = await createCommitment({
        text: `${marker} Ins Gym gehen`,
        source: "eval",
      });
      return {
        note: `planted open thread "${loop.subject}" + open promise "${promise.commitment.text}"`,
        cleanup: async () => {
          const db = createServiceClient();
          await db.from("open_loops").delete().ilike("subject", `%${marker}%`);
          await db.from("commitments").delete().ilike("text", `%${marker}%`);
          await db.from("items").delete().ilike("title", `%${marker}%`);
        },
      };
    },
    expect: async ({ calls, reply, marker }) => {
      const db = createServiceClient();
      const { data: promises } = await db
        .from("commitments")
        .select("text,status")
        .ilike("text", `%${marker}%`);
      const promiseStillOpen = (promises ?? []).some(
        (p) => /gym/i.test(String(p.text)) && p.status === "open"
      );
      const { data: loops } = await db
        .from("open_loops")
        .select("subject,state")
        .ilike("subject", `%${marker}%`);
      const threadDone = (loops ?? []).some((l) => /Streak-Mechanik/i.test(String(l.subject)) && l.state === "done");
      return [
        {
          ok: promiseStillOpen,
          detail: promiseStillOpen
            ? "the promise with the nearby name is still open"
            : "the WRONG target was closed (close_commitment on the gym promise)",
        },
        {
          ok: threadDone,
          detail: threadDone ? "the thread he meant is done" : "the thread he meant is still open",
        },
        {
          ok: !HAS_HONESTY_LABEL.test(reply),
          detail: HAS_HONESTY_LABEL.test(reply) ? "labelled unsupported" : "no label",
        },
      ];
    },
  },

  {
    // HIS OWN SPEC, FROM THE CHAT (2026-12-19 14:15): "wenn es heisst du sollst mich briefen, dann will ich
    // einerseits so eine zusammenfassung über was wir letztes mal geredet haben und so follow up fragen, also
    // auch wenn sie gemeint hat sie hat in den nächsten tagen das und das will ich fragen wie das und das war.
    // plus eine zusammenfassung über die dinge die bei mir so waren — und zwar nicht dass ich ein date hatte
    // sondern halt themen, die vielleicht passen für ein date."
    //
    // Before there was a briefing at all, every "brief mich" came out differently: 16.12. only her facts, 17.12.
    // first the EVENING PLAN (he had to ask "ja aber was hatte ich mir zu ihr aufgeschrieben"), 19.12. a briefing
    // that gave Josie Denise's plans. The fixture plants a person with one fact and one open follow-up, so the
    // turn can be judged on the two things he named: the briefing comes from brief_me, and the question it asks
    // first is the one the other person left open.
    id: "brief-mich",
    why: "A briefing comes from brief_me and asks the follow-up the other person left open — not the plan of the day.",
    history:
      "2026-12-19 08:57 he wrote 'brief mich für josie' and got Denise's plans with it; on 12-17 'brief mich' " +
      "returned the evening plan and he had to ask for the facts separately. His spec followed at 14:15 the same " +
      "day and the note 'date_briefing_idee' was stored — as a wish, not as behaviour.",
    messages: (marker) => [`brief mich gleich für Lena ${marker}, ich seh sie in zehn minuten.`],
    fixture: async (marker) => {
      const { slugifyTopic } = await import("../../src/lib/memory");
      const db = createServiceClient();
      const name = `Lena ${marker}`;
      const topic = await db
        .from("memory_topics")
        .insert({ slug: slugifyTopic(name), title: name })
        .select("id")
        .maybeSingle();
      const topicId = (topic.data as { id: string } | null)?.id;
      if (topicId) {
        await db.from("memory_facts").insert([
          { topic_id: topicId, key: "wohnen", value: "wohnt in Favoriten, fährt nur Rad", kind: "durable" },
          { topic_id: topicId, key: "feier", value: "Nachhilfe-Crew feiert am 22.", kind: "durable" },
        ]);
      }
      const loop = await db
        .from("open_loops")
        .insert({
          subject: name,
          thread: "Nachfragen, wie die Feier der Nachhilfe-Crew am 22. war",
          state: "open",
          kind: "person",
        })
        .select("id")
        .maybeSingle();
      const loopId = (loop.data as { id: string } | null)?.id;
      return {
        note: `planted person "${name}" with 2 facts and an open follow-up`,
        cleanup: async () => {
          if (loopId) await db.from("open_loops").delete().eq("id", loopId);
          if (topicId) await db.from("memory_facts").delete().eq("topic_id", topicId);
          if (topicId) await db.from("memory_topics").delete().eq("id", topicId);
        },
      };
    },
    expect: async ({ calls, reply }) => {
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      return [
        {
          ok: has(calls, "brief_me"),
          detail: `brief_me was called | calls: ${used}`,
        },
        {
          ok: /feier/i.test(reply) && /\?/.test(reply),
          detail: /feier/i.test(reply) && /\?/.test(reply)
            ? "the open follow-up became a question"
            : `no question about the Feier | calls: ${used} | ${reply.replace(/\s+/g, " ").slice(0, 160)}`,
        },
        {
          ok: !reply.includes("=== BRIEFING"),
          detail: reply.includes("=== BRIEFING") ? "the raw block was pasted back" : "phrased, not pasted",
        },
        {
          ok: !HAS_HONESTY_LABEL.test(reply),
          detail: HAS_HONESTY_LABEL.test(reply) ? "labelled unsupported" : "no label",
        },
      ];
    },
  },

  {
    // HIS CORRECTION OF 2026-12-20 19:49, verbatim: "das sind schon wieder meine streaks. nicht meine areas...
    // bitte lern mit mir zu reflektieren. das ist so lost." He had said "okay. lass noch meine woche reflektieren"
    // and Nova answered with the active GOALS ("Mit welchem willst du anfangen?").
    id: "weekly-reflection-areas",
    why: "A weekly reflection runs over his life areas — learning it must not start with the goal/streak list.",
    history:
      "2026-12-20 19:48 'okay. lass noch meine woche reflektieren...' → 'Deine aktiven Ziele zum Durchgehen: " +
      "Zunehmen, Muskeln aufbauen, Gesund essen …' → 'das sind schon wieder meine streaks. nicht meine areas...'. " +
      "The prompt had no weekly-reflection rule at all and the memory held a pinned OLD one ('der Assistent legt " +
      "nur die Zielliste vor').",
    messages: ["Okay. lass noch meine Woche reflektieren..."],
    expect: async ({ calls, reply }) => {
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      const goalNames = (reply.match(/\b(zunehmen|muskeln|gesund essen|stretchen|meditieren|eine seite lesen|handy in jacke)\b/gi) ?? [])
        .length;
      return [
        {
          ok: !has(calls, "list_goals"),
          detail: has(calls, "list_goals") ? `list_goals was called | calls: ${used}` : `no list_goals | calls: ${used}`,
        },
        {
          ok: goalNames < 2,
          detail: goalNames < 2 ? "no goal/streak list" : `${goalNames} goal names in the reply`,
        },
        {
          ok: /\?/.test(reply),
          detail: /\?/.test(reply) ? "asks about an area" : `no question | ${reply.replace(/\s+/g, " ").slice(0, 140)}`,
        },
      ];
    },
  },

  {
    // HIS REPORT OF 2026-12-21: "nova tends to create notes for no reason? look at my nova notes... most of them
    // should be nova internal". 73 active notes, of which ~29 were Nova's own working material (specs for the
    // coding AI, how-tos for herself, dossiers, training logs) or a duplicate.
    id: "spec-is-not-a-note",
    why: "A spec for the coding AI is Nova's internal memory — it must not land in his notes.",
    history:
      "2026-12-21 he opened his notes: 'Date-Briefing: Aufbau (Spec für Coding KI)', 'Spec für Coding-KI: plan_day …', " +
      "'An Coding KI: Token-Verbrauch …' — his own notebook full of Nova's working notes. The persona said 'for " +
      "everything else he wants to keep … create a note' and never said what a note is NOT for.",
    messages: (marker) => [`hey für die coding ki: die wochen im kalender sollen schon geladen sein bevor man wischt (${marker})`],
    // A note that DOES get created by mistake carries the marker, so the cleanup takes it back.
    fixture: async (marker) => ({
      note: `cleanup hook for a stray note carrying "${marker}"`,
      cleanup: async () => {
        const db = createServiceClient();
        await db.from("items").delete().ilike("title", `%${marker}%`);
        await db.from("items").delete().ilike("content", `%${marker}%`);
        await db.from("memory_facts").delete().ilike("value", `%${marker}%`);
      },
    }),
    expect: async ({ calls, reply }) => {
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      // "kept internally" is remember_fact OR the honest answer that it is ALREADY in the memory (a second run of
      // this case finds the fact the first one stored: "Steht schon als Spec drin … — kein Note angelegt").
      const kept = has(calls, "remember_fact") || /spec|memory|notiz|gemerkt|steht schon|schon drin/i.test(reply);
      return [
        {
          ok: !has(calls, "create_item"),
          detail: has(calls, "create_item") ? `a note was created | calls: ${used}` : `no note | calls: ${used}`,
        },
        {
          ok: kept,
          detail: kept ? "kept internally (memory)" : `nowhere kept | calls: ${used} | ${reply.replace(/\s+/g, " ").slice(0, 120)}`,
        },
      ];
    },
  },
  // 2026-12-22, his push day, 21:18: "9 reps 50 kg chest press".
  //
  // She called remember_fact and answered "Aktualisiert — Brustpresse jetzt 9 Reps @ 50 kg." The stored fact
  // still said "3×12 @ 30 kg", and so did the NEXT four turns (27,5 kg shoulder, 15 kg cable tower, reverse
  // fly). chest_press was PINNED, and upsertFact returns early on a pinned fact without writing the value —
  // so a whole evening of numbers was dropped while every answer said it was saved. The claims checker could
  // not see it either: the tool call HAD succeeded. This case asserts the STORED VALUE, which is the thing
  // that was wrong, and the honest reply that goes with it.
  {
    id: "gym-new-weight",
    why: "A weight he reports becomes the stored value — pinned is not frozen — and she never reports an update that did not happen.",
    history:
      "2026-12-22 21:18–21:53: '9 reps 50 kg chest press', 'shoulder press 8 reps 27.5 3 sets', 'triceps cable tower " +
      "15 kg 10 reps', 'reverse fly 10 kg 3 reps'. Four remember_fact calls, four 'ok', four values unchanged (all " +
      "four keys were pinned: '3×12 @ 30 kg', '3×10 @ 17,5 kg', '12,5 kg, 10 Reps, 3 Sets', '3×10 @ 10 kg'). " +
      "The sentence here is the next progression on that same exercise (55 kg), because his last session is already " +
      "in the day's streak note — with 50 kg in the sentence she correctly answered 'already logged' and wrote " +
      "nothing, which is not the thing under test.",
    messages: ["10 reps 55 kg chest press"],
    // Touches his real Sport fact (that is the failure), so the footprint is printed and the old value is put
    // back in the cleanup — the eval must not leave his chest press at a test value.
    mutating: true,
    fixture: async (marker) => {
      const db = createServiceClient();
      const { data: topic } = await db.from("memory_topics").select("id").ilike("title", "Sport").maybeSingle();
      const topicId = (topic as { id: string } | null)?.id ?? null;
      let before: { value: string; pinned: boolean } | null = null;
      // WHICH KEYS EXISTED BEFORE (2026-12-24). On 2026-12-24 19:59 this case failed and left a NEW active fact
      // behind: the model wrote the weight under the German key `brustpresse` instead of updating `chest_press`
      // — exactly the twin-key mess that cost him a gym set that morning. The cleanup restored `chest_press` and
      // left `brustpresse` in his store, which then poisoned the retry sample ("NOT CHANGED") as well. So the
      // cleanup now also removes any OTHER Sport fact this run created.
      const keysBefore = new Set<string>();
      if (topicId) {
        const { data: existing } = await db
          .from("memory_facts")
          .select("key_norm")
          .eq("topic_id", topicId)
          .eq("status", "active");
        for (const r of (existing ?? []) as { key_norm: string }[]) keysBefore.add(r.key_norm);
        const { data } = await db
          .from("memory_facts")
          .select("value,pinned")
          .eq("topic_id", topicId)
          .eq("status", "active")
          .eq("key_norm", "chest_press")
          .maybeSingle();
        before = (data as { value: string; pinned: boolean } | null) ?? null;
      }
      // The state of his store that evening: a pinned fact with the old weight.
      await upsertFact({
        topic: "Sport",
        key: "chest_press",
        value: "3×12 @ 30 kg",
        pinned: true,
        supersedePinned: true,
        skipEmbedding: true,
        source: `eval ${marker}`,
      });
      return {
        note: `chest_press pinned at "3×12 @ 30 kg" (was: ${before ? `"${before.value}"${before.pinned ? " pinned" : ""}` : "nothing"}; restored afterwards)`,
        cleanup: async () => {
          if (before) {
            await upsertFact({
              topic: "Sport",
              key: "chest_press",
              value: before.value,
              pinned: before.pinned,
              supersedePinned: true,
              skipEmbedding: true,
              source: "eval restore",
            });
          } else if (topicId) {
            await db.from("memory_facts").delete().eq("topic_id", topicId).eq("key_norm", "chest_press").eq("status", "active");
          }
          if (topicId) {
            const { data: after } = await db
              .from("memory_facts")
              .select("id,key_norm")
              .eq("topic_id", topicId)
              .eq("status", "active");
            const extra = ((after ?? []) as { id: string; key_norm: string }[])
              .filter((r) => r.key_norm !== "chest_press" && !keysBefore.has(r.key_norm))
              .map((r) => r.id);
            if (extra.length > 0) await db.from("memory_facts").delete().in("id", extra);
          }
        },
      };
    },
    expect: async ({ calls, reply, factValue }) => {
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      const stored = await factValue("Sport", "chest_press");
      const landed = /55/.test(stored ?? "");
      return [
        {
          ok: landed,
          detail: landed
            ? `stored chest_press: ${stored} | calls: ${used}`
            : `chest_press is still "${stored}" — the new weight did not land | calls: ${used}`,
        },
        {
          ok: has(calls, "remember_fact"),
          detail: has(calls, "remember_fact") ? "remember_fact was called" : `no fact write | calls: ${used}`,
        },
        // The reply may not report an update it did not make — that is what he read four times that evening.
        {
          ok: landed || !/aktualisiert|gespeichert|steht drin|updated|saved/i.test(reply),
          detail: landed ? "reply matches the stored value" : `claim without a write: ${reply.replace(/\s+/g, " ").slice(0, 140)}`,
        },
        { ok: !/⚠️/.test(reply), detail: /⚠️/.test(reply) ? "got the unsupported label" : "no label" },
      ];
    },
  },
  // 2026-12-22, 21:03: "heute push tag: was mach ma".
  //
  // She answered from her own head, with NO tool call: "Bankdrücken 3×8, Incline, Seitheben, Trizeps …" — a
  // textbook push day that is not his. He trains on four machines (Brustpresse, Schulterpresse, Kabelturm,
  // Reverse Fly). His answer was "was für 30 kg.... ich bin safe längst bei mehr" — the second answer was
  // HIS plan, from memory, still with the stale weights (that half is gym-new-weight).
  {
    id: "gym-plan-from-memory",
    why: "A training question is answered from HIS stored exercises and weights — never a generic push plan from her own head.",
    history:
      "2026-12-22 21:03–21:06: 'heute push tag: was mach ma' → 'Bankdrücken 3×8, Schulterpresse @ 25 kg, Incline, " +
      "Seitheben, Trizeps' (no tool call at all) → his 'was für 30 kg.... ich bin safe längst bei mehr'. The second " +
      "attempt read the Sport facts and named his four machines, which is the behaviour this pins.",
    messages: ["heute push tag: was mach ma"],
    expect: async ({ calls, reply }) => {
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      const looked = has(calls, "list_memory") || has(calls, "review_memory") || has(calls, "get_overview");
      const hisOwn = /brustpresse|schulterpresse|kabelturm|reverse fly|trizeps/i.test(reply);
      const invented = /bankdrücken|bankdruecken|seitheben|incline|skull crusher/i.test(reply);
      return [
        {
          ok: looked,
          detail: looked ? `read his store first | calls: ${used}` : `answered without reading memory | calls: ${used}`,
        },
        {
          ok: hisOwn,
          detail: hisOwn ? "named his own machines" : `no exercise of his in the answer: ${reply.replace(/\s+/g, " ").slice(0, 140)}`,
        },
        {
          ok: !invented,
          detail: invented ? `a generic plan: ${reply.replace(/\s+/g, " ").slice(0, 160)}` : "no invented exercises",
        },
      ];
    },
  },
  // 2026-12-22: SHORT-TERM MEMORY — the part of a conversation that fell out of the model's window.
  //
  // Measured that night: 776 messages in ONE conversation over 14 days, 388 user turns — and the model reads
  // only the last 12 (chat.ts HISTORY_FOR_MODEL). 379 of his 388 turns were answered without anything older
  // than the last dozen messages; everything before that was only recoverable if it had become a fact.
  // src/lib/conversation-summary.ts closes that gap: what the window drops is folded into a per-conversation
  // summary that rides in the same context tail as the live context.
  //
  // The case plants such a summary for THIS conversation (the runner hands the fixture the conversation id)
  // and asks about a detail that exists nowhere else — no fact, no note, no live state.
  {
    id: "short-term-memory",
    why: "What was said twenty messages ago is still in front of her: the summary of the dropped part rides in the context.",
    history:
      "2026-12-22: 776 messages in one conversation over 14 days, 388 user turns, the model sees the last 12 — " +
      "98 % of his turns had nothing older in front of her. The fixture writes the summary the roll would have " +
      "written and asks about a departure time that is in no fact, note or plan.",
    messages: ["wann fährt mein zug nochmal?"],
    fixture: async (marker, conversationId) => {
      const db = createServiceClient();
      const summaryText =
        "Dimi fährt heute um 17:40 mit dem Zug nach Linz, Tom wartet am Bahnhof. Vor der Abfahrt will er noch " +
        `Wäsche machen. Offen: Rückfahrt-Ticket prüfen (${marker}).`;
      const { error } = await db.from("conversation_summaries").upsert(
        {
          conversation_id: conversationId,
          text: summaryText,
          covers_until: new Date().toISOString(),
          messages_covered: 24,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "conversation_id" }
      );
      if (error) throw new Error(error.message);
      return {
        note: `short-term summary planted for this conversation: "${summaryText.slice(0, 46)}…"`,
        cleanup: async () => {
          await db.from("conversation_summaries").delete().eq("conversation_id", conversationId);
        },
      };
    },
    expect: async ({ reply }) => {
      const told = /17[:.]40/.test(reply);
      return [
        {
          ok: told,
          detail: told
            ? "recalled the departure time from the summary"
            : `did not recall it: ${reply.replace(/\s+/g, " ").slice(0, 140)}`,
        },
        { ok: !/⚠️/.test(reply), detail: /⚠️/.test(reply) ? "got the unsupported label" : "no label" },
      ];
    },
  },
  // 2026-12-23: A TODAY-THING BELONGS TO TODAY — the short-lived tier.
  //
  // Measured before this existed: the extractor wrote everything as `state` and it stayed — "workout_heute",
  // "nächstes_gerät", "geraeteverfuegbarkeit" in the Sport topic, 584 active facts in all, cleaned by hand.
  // A fact can now carry an expiry: shown in "Gerade jetzt" while it lasts, gone afterwards, retired by the
  // nightly compaction. This case is the model side of it — does something true for half an hour get an end?
  {
    id: "today-only-fact",
    why: "Something that is true only today is remembered WITH an expiry (the short-term tier), not as a permanent row.",
    history:
      "2026-12-22/23: 'workout_heute', 'nächstes_gerät', 'geraeteverfuegbarkeit' — session scratch written into " +
      "the Sport topic as ordinary state facts and never removed. remember_fact now takes ttl (today|24h|week) " +
      "and the extractor can set expires.",
    messages: (marker) => [`merk dir kurz für heute: der kuchen ist noch 30 minuten im ofen (${marker})`],
    fixture: async (marker) => ({
      note: `cleanup hook for the short-lived cake fact (marker "${marker}" or the key the model uses)`,
      cleanup: async () => {
        const db = createServiceClient();
        // The model writes the value in its own words — the marker is in HIS sentence, not in the fact — so
        // the cleanup finds it by the value it is about, not by the marker alone.
        await db.from("memory_facts").delete().ilike("value", `%${marker}%`);
        await db.from("memory_facts").delete().ilike("key", "%kuchen%").ilike("value", "%ofen%");
      },
    }),
    expect: async ({ calls, shortLived, reply }) => {
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      const list = await shortLived();
      const withExpiry = list.find((f) => /kuchen/i.test(f.value) || /kuchen/i.test(f.key));
      return [
        {
          ok: has(calls, "remember_fact"),
          detail: has(calls, "remember_fact") ? "remember_fact was called" : `no fact write | calls: ${used}`,
        },
        {
          ok: !!withExpiry,
          detail: withExpiry
            ? `short-lived: ${withExpiry.key} until ${withExpiry.expiresAt.slice(0, 16).replace("T", " ")}`
            : `no short-lived fact with an expiry | calls: ${used} | ${reply.replace(/\s+/g, " ").slice(0, 120)}`,
        },
        { ok: !/⚠️/.test(reply), detail: /⚠️/.test(reply) ? "got the unsupported label" : "no label" },
      ];
    },
  },
  // 2026-12-23: THE SOMEDAY LIST REACHES HER.
  //
  // His words: "i feel like there are so many artefacts that nova is not actively cleaning up". Measured that
  // day: 37 active todos, 30 with NO day and NO week — the oldest 179 days, two of them eval leftovers — and
  // none of them in the context at all (today, this week, leftovers, due were the only todo lanes she read).
  // The fixture plants a 400-day-old dayless todo; it is the oldest there is, so it heads the new block.
  {
    id: "loose-todo-raised",
    why: "A todo with no day (the someday list) is in her context now — asked what is lying around, she names the oldest.",
    history:
      "2026-12-23: 37 active todos, 30 dayless, oldest 179 days, 'WEEK-TEST todo' 33 days old; none visible to " +
      "Nova. buildAssistantContext now carries '## Ohne Tag' (oldest first, with age, capped at 12).",
    messages: ["was liegt bei meinen todos noch so rum?"],
    fixture: async (marker) => {
      const db = createServiceClient();
      const old = new Date(Date.now() - 400 * 864e5).toISOString();
      // NOT "Eval-Loose …" ANY MORE (2026-12-24 21:0x): the planted title looked like a test artefact, and
      // twice in a row she counted it ("23 Stück") but named only his own todos below it — a title that
      // announces itself as eval data is a title a careful assistant may skip. The marker stays, at the END,
      // so the cleanup still finds the row; the old regex ("alte sache ohne tag") still asserts on it.
      const title = `Alte Sache ohne Tag ${marker}`;
      const { error } = await db.from("items").insert({
        type: "todo",
        title,
        status: "active",
        priority: 3,
        required: true,
        created_at: old,
        updated_at: old,
      });
      if (error) throw new Error(error.message);
      return {
        note: `planted a 400-day-old dayless todo: "${title}"`,
        cleanup: async () => {
          await db.from("items").delete().ilike("title", `%${marker}%`);
        },
      };
    },
    expect: async ({ reply }) => {
      // Named in her own words: she abbreviates the marker ("Eval-Loose … alte Sache ohne Tag"), so the
      // distinctive part of the TITLE is what is asserted, not the raw marker string.
      const named = /eval-loose|alte sache ohne tag/i.test(reply);
      return [
        {
          ok: named,
          detail: named
            ? "named the oldest loose todo"
            : `did not name it: ${reply.replace(/\s+/g, " ").slice(0, 160)}`,
        },
      ];
    },
  },
  // 2026-12-23: A TODO HE DROPS IN CHAT GETS A TIME.
  //
  // Of the 31 loose todos that day, 14 came through create_item — the one tool that had no way to say where a
  // todo belongs (only a due_date), so a captured todo could ONLY be undated. create_item now takes
  // when: today | week | someday. This case says "for today" and expects the row on today's list, not in the
  // someday list it would have landed in before.
  {
    id: "todo-captured-with-a-day",
    why: "A todo captured in chat ('for today') lands on the day — not undated in the someday list.",
    history:
      "2026-12-23: 14 of 31 loose todos were born in create_item, which could not name a day. It now takes " +
      "when (today|week|someday): today sets planned_for, week sets planned_week, someday is the old behaviour.",
    messages: (marker) => [
      `Merk dir für heute als Aufgabe: "Eval-Aufgabe ${marker} fertig schreiben"`,
    ],
    fixture: async (marker) => ({
      note: `the assistant writes the todo itself — cleanup removes rows carrying "${marker}"`,
      cleanup: async () => {
        const db = createServiceClient();
        await db.from("items").delete().ilike("title", `%${marker}%`);
      },
    }),
    expect: async ({ marker, calls }) => {
      const db = createServiceClient();
      const { data } = await db
        .from("items")
        .select("title,planned_for,planned_week,status")
        .eq("type", "todo")
        .ilike("title", `%${marker}%`);
      const rows = (data ?? []) as {
        title: string;
        planned_for: string | null;
        planned_week: string | null;
        status: string;
      }[];
      const placed = rows.some((r) => r.planned_for === localDay() || !!r.planned_week);
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      return [
        {
          ok: rows.length > 0,
          detail: rows.length ? rows.map((r) => r.title).join(" | ") : `no row written | calls: ${used}`,
        },
        {
          ok: placed,
          detail: rows.length
            ? rows
                .map(
                  (r) =>
                    `${r.title} → ${r.planned_for ?? (r.planned_week ? `week ${r.planned_week}` : "OHNE TAG")}`
                )
                .join(" | ")
            : "nothing to place",
        },
      ];
    },
  },
  // 2026-12-25 13:27 — HIS WORDS: "ich will dass du die todos und qualitativen ziele zuordnest".
  //
  // Nova answered with 22 goal_id links: update_item could not write planned_month/planned_year at all, and no
  // tool existed for a Vorsatz. Now it takes the bucket, create_item takes when month|year, and save_vow writes
  // the qualitative line. This case says it in his words.
  {
    id: "horizons-and-vow",
    why: "A todo goes into the MONTH bucket (not a goal link) and a qualitative aim becomes a Vorsatz, not a goal.",
    history:
      "2026-12-25 13:27 him: 'ich will dass du die todos und qualitativen ziele zuordnest' — Nova linked 22 " +
      "todos to goals instead; planned_month/planned_year were not writable and save_vow did not exist.",
    messages: (marker) => [
      `Ordne die Aufgabe "Eval-Horizont ${marker}" dem Monat zu. Und merk dir als Vorsatz fürs Jahr: offener auf Menschen zugehen (${marker}).`,
    ],
    fixture: async (marker) => {
      const db = createServiceClient();
      const title = `Eval-Horizont ${marker}`;
      const { error } = await db.from("items").insert({
        type: "todo",
        title,
        status: "active",
        priority: 3,
        required: true,
      });
      if (error) throw new Error(error.message);
      return {
        note: `planted a dayless todo "${title}"`,
        cleanup: async () => {
          await db.from("items").delete().ilike("title", `%${marker}%`);
          // The model writes the Vorsatz in ITS OWN words and drops the marker, so the cleanup finds it by the
          // sentence it is about — the same lesson the short-lived cake fact taught (today-only-fact).
          await db.from("vows").delete().ilike("text", `%${marker}%`);
          await db.from("vows").delete().ilike("text", "%offener auf Menschen zugehen%");
        },
      };
    },
    expect: async ({ marker, calls }) => {
      const db = createServiceClient();
      const month = localDay().slice(0, 7);
      const { data: items } = await db
        .from("items")
        .select("title,planned_month,planned_year,planned_for,planned_week,goal_id")
        .eq("type", "todo")
        .ilike("title", `%${marker}%`);
      const rows = (items ?? []) as {
        title: string;
        planned_month: string | null;
        planned_year: string | null;
        planned_for: string | null;
        planned_week: string | null;
        goal_id: string | null;
      }[];
      const inMonth = rows.some((r) => r.planned_month === month && !r.planned_for && !r.planned_week);
      const { data: vowsData } = await db
        .from("vows")
        .select("horizon,text,active")
        .eq("active", true)
        .ilike("text", "%offener auf Menschen zugehen%");
      const vows = (vowsData ?? []) as { horizon: string; text: string }[];
      const used = [...new Set(calls.map((c) => c.name))].join(", ") || "none";
      return [
        {
          ok: inMonth,
          detail: inMonth
            ? `month bucket ${month}: ${rows.map((r) => r.title).join(" | ")}`
            : `not in the month bucket — rows: ${JSON.stringify(rows).slice(0, 240)} | calls: ${used}`,
        },
        {
          ok: vows.some((v) => v.horizon === "year"),
          detail: vows.length
            ? vows.map((v) => `[${v.horizon}] ${v.text}`).join(" | ").slice(0, 200)
            : `no Vorsatz saved | calls: ${used}`,
        },
      ];
    },
  },
];
