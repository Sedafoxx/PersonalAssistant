// REMINDERS, pinned — "it needs to be reliable" (his words, twice, 2026-10-12).
//
// Reliability here is four properties, and each one is a failure he would FEEL:
//
//   1. THE EXACT MINUTE. A Vercel cron cannot hit 15:00 (the schedules are fixed at 08:00, 20:00, 04:00 …),
//      so the exact alarm lives on the phone. What the server owes the phone is a time it can trust, which
//      means the Vienna↔UTC conversion must be DST-correct — not "+2 hours". The switch-day check below is
//      the one that proves it: 24.10. and 25.10.2026 differ by exactly one hour.
//   2. ONE INTENTION, ONE BUZZ. `markNotified` is idempotent (a second call is a no-op), and a reminder the
//      PHONE has taken (`scheduled_at`) is excluded from the server's delivery query — otherwise a push
//      minutes after the phone's own alarm would arrive, and that is exactly what "unreliable" feels like.
//   3. NO SILENT DEAD REMINDER. A time in the past is refused with the current time in the message, so the
//      model can correct itself instead of storing something that will never fire.
//   4. THE OLD DOUBLE-BUZZ CANNOT COME BACK. The previous sweep "cleared" the reminder with `undefined`
//      (= leave it alone), so a due reminder stayed due and fired on EVERY run. The test reads the source
//      to assert the sweep goes through dueReminders + markNotified.
//
// Live: it creates real rows and deletes them again. No model calls.
//
// Run: npm run reminders:test

import { createServiceClient } from "../src/lib/supabase";
import {
  cancelReminder,
  completeReminder,
  dueReminders,
  localToUtc,
  markNotified,
  markScheduled,
  nextReminders,
  setReminder,
  snoozeReminder,
  speakTime,
  upcomingReminders,
  utcToLocal,
} from "../src/lib/reminders";
import { readFileSync } from "node:fs";

let pass = 0;
let fail = 0;
const created: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

async function insertRaw(notification_time: string, extra: Record<string, unknown> = {}): Promise<string> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("items")
    .insert({ type: "todo", title: "REMINDER-TEST", status: "active", notification_time, ...extra })
    .select("id")
    .maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "could not insert a test reminder");
  const id = (data as { id: string }).id;
  created.push(id);
  return id;
}

async function main(): Promise<void> {
  console.log("Reminders: the exact minute, one buzz, and nothing swallowed.\n");

  try {
    // --- 1. THE ZONE, ON THE DAY THE ZONE CHANGES ---------------------------
    const before = localToUtc("2026-10-24T09:00"); // summer time (+02:00)
    const switchDay = localToUtc("2026-10-25T09:00"); // the switch is at 03:00 that night (+01:00)
    check(
      "1. 09:00 Vienna in summer is 07:00Z",
      before?.toISOString() === "2026-10-24T07:00:00.000Z",
      before?.toISOString() ?? "null"
    );
    check(
      "2. 09:00 Vienna ON THE SWITCH DAY is 08:00Z — the same code, one hour apart",
      switchDay?.toISOString() === "2026-10-25T08:00:00.000Z",
      switchDay?.toISOString() ?? "null"
    );
    check(
      "3. and back again: the stored instant reads as the time he said",
      switchDay ? utcToLocal(switchDay.toISOString()) === "2026-10-25T09:00" : false,
      switchDay ? utcToLocal(switchDay.toISOString()) : "null"
    );
    // 13.10. 07:00Z is 09:00 local on the THIRTEENTH — my first version of this line expected "morgen" from
    // an instant that is today at 09:00, and the code was right.
    check(
      "4. it is spoken the way he would say it",
      speakTime("2026-10-12T13:00:00.000Z", "2026-10-12") === "heute 15:00" &&
        speakTime("2026-10-13T07:00:00.000Z", "2026-10-12") === "morgen 09:00" &&
        speakTime("2026-10-25T08:00:00.000Z", "2026-10-12") === "25.10. 09:00",
      `${speakTime("2026-10-12T13:00:00.000Z", "2026-10-12")} · ${speakTime("2026-10-13T07:00:00.000Z", "2026-10-12")} · ${speakTime("2026-10-25T08:00:00.000Z", "2026-10-12")}`
    );

    // --- 2. A DEAD REMINDER IS REFUSED, WITH THE CLOCK IN THE MESSAGE --------
    const noTitle = await setReminder({ title: "   ", in_minutes: 10 });
    check("5. a reminder without a title is refused", !noTitle.ok, noTitle.error ?? "");

    const past = await setReminder({ title: "zu spät", at: "2020-01-01T09:00" });
    check(
      "6. a time in the past is refused, and the refusal says what time it is now",
      !past.ok && /already past/.test(past.error ?? "") && /\d{2}:\d{2}/.test(past.error ?? ""),
      past.error ?? ""
    );

    const nonsense = await setReminder({ title: "hmm", at: "übermorgen" });
    check(
      "7. an unreadable time is refused, and the message shows the format to use",
      !nonsense.ok && /2026-10-25T09:00/.test(nonsense.error ?? ""),
      nonsense.error ?? ""
    );

    const tooSoon = await setReminder({ title: "jetzt gleich", in_minutes: 0 });
    check("8. 'in 0 minutes' is refused (it would be a buzz for a moment already gone)", !tooSoon.ok, tooSoon.error ?? "");

    // --- 3. IT IS STORED, AND IT IS READ BACK -------------------------------
    const made = await setReminder({ title: "REMINDER-TEST anrufen", in_minutes: 120 });
    if (made.reminder) created.push(made.reminder.id);
    check(
      "9. a relative reminder is stored with a real instant",
      made.ok && !!made.reminder && Math.abs(new Date(made.reminder!.at).getTime() - (Date.now() + 120 * 60_000)) < 10_000,
      made.reminder ? `${made.reminder.local} (${made.reminder.at})` : (made.error ?? "")
    );
    check(
      "10. the confirmation repeats the day and time that were STORED",
      !!made.confirm && made.confirm.includes("REMINDER-TEST anrufen") && /\d{2}:\d{2}/.test(made.confirm),
      made.confirm ?? ""
    );

    const soon = await nextReminders(10);
    check(
      "11. it shows up in 'what is coming'",
      soon.some((r) => r.title === "REMINDER-TEST anrufen"),
      `${soon.length} upcoming`
    );
    const phone = await upcomingReminders();
    check(
      "12. the phone's list carries everything the app needs to label a buzz",
      phone.every((r) => r.id && r.title && r.at && r.local && r.local.length === 16),
      `${phone.length} row(s) for the app`
    );

    // --- 4. DELIVERY IS IDEMPOTENT, AND THE PHONE SILENCES THE SERVER -------
    const due = await insertRaw(new Date(Date.now() - 60_000).toISOString());
    const isDue = async (id: string) => (await dueReminders()).some((r) => r.id === id);
    check("13. a past-due reminder is delivered on the next run", await isDue(due), "1 due");

    const first = await markNotified(due);
    const second = await markNotified(due);
    check(
      "14. the stamp is idempotent: the first call delivers, the second does nothing",
      first === true && second === false,
      `first=${first}, second=${second}`
    );
    check("15. and once stamped it is never delivered again", !(await isDue(due)), "0 due");

    const taken = await insertRaw(new Date(Date.now() - 60_000).toISOString());
    await markScheduled([taken]);
    check(
      "16. a reminder the PHONE has taken is not pushed by the server (one intention, one buzz)",
      !(await isDue(taken)),
      "the phone's exact alarm owns it"
    );

    const cancelled = await cancelReminder(made.reminder?.id ?? "");
    check("17. cancelling takes the time off the row", cancelled === true);
    check(
      "18. and a cancelled reminder no longer appears on the phone",
      !(await upcomingReminders()).some((r) => r.id === made.reminder?.id),
      "gone from the list"
    );

    // --- 5. THE TWO MISTAKES THIS FEATURE ALREADY MADE CANNOT COME BACK -----
    const notifyRun = readFileSync(new URL("../src/lib/notify-run.ts", import.meta.url), "utf8");
    // The negative half must only match CODE, not the comment above the fix that quotes the old line —
    // line-anchored on `await updateItem(`, because every comment line in that file starts with `//`.
    check(
      "19. the sweep delivers through dueReminders + markNotified (not by 'clearing' a time that means 'leave it')",
      /dueReminders\(\)/.test(notifyRun) &&
        /markNotified\(/.test(notifyRun) &&
        !/^\s*(await )?updateItem\([^)]*notification_time/m.test(notifyRun),
      "read from src/lib/notify-run.ts"
    );

    const route = readFileSync(new URL("../src/app/api/widget/reminders/route.ts", import.meta.url), "utf8");
    check(
      "20. the phone's endpoint reads with either key and WRITES only with the ingest key",
      /WIDGET_TOKEN/.test(route) && /INGEST_TOKEN/.test(route) && /writeAuthorised/.test(route),
      "a leaked read token cannot acknowledge reminders"
    );

    const migration = readFileSync(new URL("../supabase/migrations/0048_reminders.sql", import.meta.url), "utf8");
    check(
      "21. the two receipts exist in the schema",
      /notified_at/.test(migration) && /scheduled_at/.test(migration),
      "0048_reminders.sql"
    );

    // --- 6. DONE AND SNOOZE — the two buttons he asked for, 2026-10-25 -----
    //
    // His words: "weil die Erinnerung sonst immer wieder kommt und sich nicht quittieren lässt." That was true:
    // dismissing a notification told the server NOTHING, so the row stayed active with a time in the past and the
    // safety net pushed it again on the next sync. These checks are the property that stops it — a handled
    // reminder must be invisible to EVERY reader (due, upcoming, next), not merely un-stamped.
    const db = createServiceClient();

    const todoId = await insertRaw(new Date(Date.now() - 5 * 60_000).toISOString());
    const done = await completeReminder(todoId);
    check(
      "22. DONE finishes the todo and retires the alarm (it cannot buzz again)",
      done?.completed === true &&
        done.status === "done" &&
        !(await isDue(todoId)) &&
        !(await upcomingReminders()).some((r) => r.id === todoId),
      `status=${done?.status}, completed=${done?.completed}`
    );
    check(
      "23. DONE is safe to send twice — a double tap is not an error",
      (await completeReminder(todoId))?.status === "done",
      "second call still answers done"
    );

    const noteId = await insertRaw(new Date(Date.now() - 5 * 60_000).toISOString(), { type: "note" });
    const noteDone = await completeReminder(noteId);
    check(
      "24. a NOTE with a time only loses the alarm — a thought is never marked 'done'",
      noteDone?.completed === false &&
        noteDone.status === "active" &&
        !(await isDue(noteId)) &&
        !(await upcomingReminders()).some((r) => r.id === noteId),
      `status=${noteDone?.status}, completed=${noteDone?.completed}`
    );

    // The state a snooze has to survive: both receipts set (the phone took it AND the server pushed it).
    const snoozeId = await insertRaw(new Date(Date.now() - 60 * 60_000).toISOString());
    await markScheduled([snoozeId]);
    await markNotified(snoozeId);
    const snoozed = await snoozeReminder(snoozeId, 10);
    const after = (
      await db.from("items").select("notification_time,notified_at,scheduled_at").eq("id", snoozeId).maybeSingle()
    ).data as { notification_time: string | null; notified_at: string | null; scheduled_at: string | null } | null;
    const ahead = snoozed ? Math.round((new Date(snoozed.at).getTime() - Date.now()) / 60_000) : -999;
    check(
      "25. SNOOZE moves the time forward and clears BOTH receipts, so the phone re-arms",
      ahead >= 9 &&
        ahead <= 11 &&
        after?.scheduled_at === null &&
        after?.notified_at === null &&
        !(await isDue(snoozeId)),
      `${ahead} min ahead, scheduled_at=${after?.scheduled_at}, notified_at=${after?.notified_at}`
    );
    check(
      "26. and the snoozed reminder is back on the phone's list at its new time",
      (await upcomingReminders()).some((r) => r.id === snoozeId),
      snoozed?.when ?? "missing"
    );
    check(
      "27. a snooze is clamped (0 → 1 min, a year → 24 h) and never resurrects a finished task",
      (await snoozeReminder(snoozeId, 0))?.minutes === 1 &&
        (await snoozeReminder(snoozeId, 999_999))?.minutes === 1440 &&
        (await snoozeReminder(todoId, 10)) === null,
      "finished tasks stay finished"
    );
  } finally {
    const db = createServiceClient();
    for (const id of created) await db.from("items").delete().eq("id", id);
    console.log(`\ncleanup: ${created.length} test row(s) removed`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
