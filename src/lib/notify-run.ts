import webPush from "web-push";
import { createServiceClient } from "./supabase";
import { dueReminders, markNotified } from "./reminders";
import { getItems, updateItem } from "./db";
import { hasEntryToday } from "./journal";
import { hasReflectionToday } from "./reflection";
import { getGoalReview } from "./coach";
import { generateSuggestions } from "./suggestions";
import { daysUntil } from "./dates";
import { captureCheck } from "./commitments";
import { expireStaleHabitTodos, resolveFinishedTodos } from "./day";
import { listLoops, staleLoops } from "./loops";
import { latestReview, formatReviewForMorning, type ReviewObservation } from "./review";

export type NotifyKind = "morning" | "evening" | "goal_review";

interface Sub {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Push one payload to every subscription, pruning endpoints the push service rejects.
 *
 * Extracted 2026-09-27 for the backup alarm: two senders with two pruning rules would eventually
 * disagree about which devices are still alive, and the alarm's only job is to be believable.
 */
export async function pushToAll(payload: object): Promise<number> {
  webPush.setVapidDetails(
    `mailto:${process.env.VAPID_EMAIL}`,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );
  const db = createServiceClient();
  const { data: subs } = await db.from("push_subscriptions").select("*");
  if (!subs || subs.length === 0) return 0;

  let sent = 0;
  for (const sub of subs as Sub[]) {
    try {
      await webPush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload)
      );
      sent++;
    } catch {
      await db.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
    }
  }
  return sent;
}

// One notification run: pushes due item reminders, then a nudge depending on
// the time of day (morning = journal, evening = reflection), plus a best-effort
// self-improvement suggestions pass. Shared by the cron routes so morning and
// evening schedules hit the same logic with a different focus.
export async function runNotificationRun(kind: NotifyKind) {
  webPush.setVapidDetails(
    `mailto:${process.env.VAPID_EMAIL}`,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );

  const db = createServiceClient();
  const { data: subs } = await db.from("push_subscriptions").select("*");
  if (!subs || subs.length === 0) return { sent: 0 };

  // Push one payload to every subscription; prune expired ones. The implementation is pushToAll
  // below, so the backup alarm sends through the SAME path and prunes by the same rule.
  const pushAll = pushToAll;

  let sent = 0;

  // 0. Resolution sweep. Finished tasks whose day is over are put away here, at
  // the start of a run, so the day begins clean even if the app is never opened
  // on a phone. Best-effort like everything else: a failure leaves the items
  // visible and the next sweep picks them up.
  let resolvedTodos = 0;
  try {
    resolvedTodos = await resolveFinishedTodos();
    // And close yesterday's habit todos that never happened — the same sweep getDay runs when he opens
    // the tab, run here too so the books are closed even on a day he never looks.
    await expireStaleHabitTodos();
  } catch {
    // non-fatal
  }

  // 1. Reminders due now — and this is where "no cron can hit an arbitrary minute" is made survivable.
  //
  // WHAT WAS WRONG (found 2026-10-12 while building the reminder tool): the loop cleared the reminder with
  // `updateItem(item.id, { notification_time: undefined })`, and `undefined` in that patch means "leave it
  // alone" — so the time was never cleared and the same reminder was still due on the NEXT run, and the one
  // after that. A reminder that buzzes twice is not a reminder he trusts.
  //
  // The receipt is now the row's own stamp (`markNotified`), so delivery is idempotent, and a reminder the
  // PHONE has already taken for its exact alarm is skipped entirely (`dueReminders` excludes it): one
  // intention, one buzz. This path stays as the SAFETY NET for a reminder the phone never took — no app
  // installed, phone off for days — which is the only job a fixed schedule can honestly do here.
  const reminders = await dueReminders();
  for (const reminder of reminders) {
    const reached = await pushAll({
      title: "Erinnerung",
      body: reminder.title,
      icon: "/icon-192.png",
    });
    // Stamp only what actually reached a device. With no subscription this stays pending and is retried on
    // the next run rather than being swallowed — a missed reminder he never hears about is the worst of the
    // failure modes, and it is indistinguishable from silence.
    if (reached > 0) await markNotified(reminder.id);
  }

  let journalNudge = false;
  let reflectionNudge = false;
  let goalReviewNudge = false;
  let dueSoonNudge = false;
  // Morning-only memory sections (P6a). Each is best-effort: a failure leaves
  // that section out entirely rather than breaking the run.
  let uncaptured: { quote: string; suggested: string }[] = [];
  let waitingOnYou: { subject: string; thread: string }[] = [];
  let stale: { subject: string; thread: string }[] = [];
  let reviewObservations: ReviewObservation[] = [];
  let memoryNudge = false;

  if (kind === "goal_review") {
    // Weekly goal check-in: nudge a reflection, naming goals that need attention.
    try {
      const review = await getGoalReview();
      sent += await pushAll({
        title: "Weekly goal check-in",
        body: review.prompt,
        icon: "/icon-192.png",
        // Straight into the conversation with the check-in opener pre-filled.
        // The Coach tab is gone; a goal review is a conversation, not a screen.
        url: "/?tab=chat&prompt=goals",
      });
      goalReviewNudge = true;
    } catch {
      // non-fatal
    }
  } else if (kind === "evening") {
    // 2a. Evening reflection nudge — only if today's reflection isn't done yet.
    if (!(await hasReflectionToday())) {
      sent += await pushAll({
        title: "Evening reflection",
        body: "Time for your evening reflection — talk it through and I will record it.",
        icon: "/icon-192.png",
        // Straight into the conversation with the reflection opener pre-filled:
        // the Reflection tab no longer exists.
        url: "/?tab=chat&prompt=reflection",
      });
      reflectionNudge = true;
    }
  } else {
    // (The old "2b. Morning coach nudge" is GONE. It pushed a 2-min check-in into
    // the Coach tab, and both the tab and the check-in screen it opened no longer
    // exist — with no screen to write a check-in row, the "still open?" test was
    // permanently true, so this would have buzzed him every morning forever about
    // a form that isn't there. The morning is now one journal nudge, and the
    // planning he used that screen for happens by simply talking to Nova.)

    // 2c. Morning journal nudge — only if nothing logged today.
    if (!(await hasEntryToday())) {
      sent += await pushAll({
        title: "Daily journal",
        body: "What happened today? Tap to tell me — voice or text.",
        icon: "/icon-192.png",
        // The Journal tab is gone; journaling is just talking now.
        url: "/?tab=chat",
      });
      journalNudge = true;
    }
    // 2d. Deadline nudge — best-effort, mirroring the coach nudge's try/catch.
    // Only fires when something is overdue, due today, or due within 2 days.
    try {
      const todos = await getItems({
        type: "todo",
        status: "active",
        sort_by: "due_date",
      });
      const soon = todos
        .map((item) => ({ item, days: daysUntil(item.due_date) }))
        .filter(
          (entry): entry is { item: (typeof todos)[number]; days: number } =>
            entry.days !== null && entry.days <= 2
        )
        .sort((a, b) => a.days - b.days);

      if (soon.length > 0) {
        const parts = soon.slice(0, 3).map(({ item, days }) => {
          const when =
            days < 0
              ? `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} overdue`
              : days === 0
                ? "due today"
                : `due in ${days} day${days === 1 ? "" : "s"}`;
          return `${item.title} (${when})`;
        });
        const more = soon.length - parts.length;
        const body = more > 0 ? `${parts.join(", ")}, +${more} more` : parts.join(", ");

        sent += await pushAll({
          title: "Deadlines",
          body,
          icon: "/icon-192.png",
          url: "/?tab=today",
        });
        dueSoonNudge = true;
      }
    } catch {
      // non-fatal — a nudge failure must never break the run
    }

    // 2e. Memory check (morning only): promises made yesterday that never became
    // items, threads explicitly waiting on the user, and loops gone quiet. Each
    // part is independent and best-effort — a failure omits only its own section.
    //
    // The point of this section is the failure mode it exists for: the assistant
    // saying "noted" while nothing was actually written. So it reports what is
    // MISSING from the record, not what is in it.
    try {
      uncaptured = (await captureCheck()).uncaptured;
    } catch {
      // section omitted
    }
    try {
      waitingOnYou = (await listLoops({ state: "waiting", limit: 20 }))
        .filter((loop) => loop.waiting_on === "you")
        .map((loop) => ({ subject: loop.subject, thread: loop.thread }));
    } catch {
      // section omitted
    }
    try {
      stale = (await staleLoops()).map((loop) => ({
        subject: loop.subject,
        thread: loop.thread,
      }));
    } catch {
      // section omitted
    }

    // Last night's review (P6b). Best-effort, and deliberately still folded into
    // the ONE "Memory check" notification below rather than sent as its own
    // push: the morning is bounded at one memory push, so adding the nightly
    // review must not add a second buzz. An empty observations array — the
    // normal, clean-night case — leaves the message exactly as it was.
    let reviewLine = "";
    try {
      const review = await latestReview();
      reviewObservations = review?.observations ?? [];
      reviewLine = formatReviewForMorning(review);
    } catch {
      // section omitted
    }

    // One extra nudge, and only when there is something to say. Silence means the
    // record is complete and nothing is blocked on him.
    try {
      const lines: string[] = [];
      if (uncaptured.length > 0) {
        const names = uncaptured.slice(0, 2).map((entry) => entry.suggested || entry.quote);
        lines.push(`yesterday, said but never recorded: ${names.join(", ")}`);
      }
      if (waitingOnYou.length > 0) {
        const names = waitingOnYou.slice(0, 3).map((loop) => loop.thread);
        lines.push(`waiting on you: ${names.join(", ")}`);
      }
      if (reviewLine) lines.push(reviewLine);
      if (lines.length > 0) {
        sent += await pushAll({
          title: "Memory check",
          body: lines.join(" · "),
          icon: "/icon-192.png",
          // The notebook lives in the Stats tab now ("What I remember").
          url: "/?tab=stats",
        });
        memoryNudge = true;
      }
    } catch {
      // non-fatal — the summary fields below are still reported
    }
  }

  // 3. Daily self-improvement pass — learn from recent usage and add fresh
  // suggestions. Non-fatal: never let it break the notification run.
  let suggestionsAdded = 0;
  try {
    suggestionsAdded = (await generateSuggestions()).length;
  } catch {
    // ignore — suggestions are best-effort
  }

  // 4. THE FLOOR FOR THE BACKGROUND QUEUE (2026-10-14).
  //
  // On this plan no cron may run more than once a day, so the OPEN TAB and his PHONE are the fast pokers and
  // this is the slow one: a job queued while nothing was open still runs on the next morning or evening run,
  // and its answer is waiting in the conversation with a push beside it.
  //
  // At the END, and imported DYNAMICALLY, for two separate reasons: the run has a 60-second budget and his
  // morning message matters more than the job — if this overruns, the function dies and the claim's LEASE
  // puts the job back in line (that is what the lease is for); and a static import would be a cycle, since
  // job-runners pushes through this very file.
  let jobRan: string | null = null;
  try {
    const { runOneJob } = await import("./job-runners");
    jobRan = (await runOneJob()).ran;
  } catch {
    // Non-fatal, always: a queue problem must never cost him his morning.
  }

  return {
    sent,
    reminders: reminders.length,
    jobRan,
    // How many finished tasks this run put away. Reported rather than assumed, so
    // a run that resolved nothing is distinguishable from one that failed.
    resolvedTodos,
    journalNudge,
    reflectionNudge,
    dueSoonNudge,
    goalReviewNudge,
    suggestionsAdded,
    // Morning memory check (P6a). Always present, empty when there is nothing to
    // report — an absent field would be indistinguishable from a failed section.
    memoryNudge,
    uncaptured,
    waitingOnYou,
    staleLoops: stale,
    // Last night's review findings (P6b). Always present — an absent field would
    // be indistinguishable from a failed nightly review.
    reviewObservations,
  };
}
