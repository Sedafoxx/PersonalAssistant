# Reminders: how "erinnere mich um 15:00" reaches his phone

> His ask, twice, 2026-10-12: *"i want the personal assistant to be able to send me notifications like when
> i say, remind me then e.g. 15:00 or on the 25.10. that i need to do ... then it should send me a
> notification on my phone via app and it needs to be reliable..."*

This document is the contract between the **server** (this repo) and the **Nova Android app**
(`nova-android`, the sibling repo). Read the *why* in each half before changing either side.

## Why the phone fires it, and not a cron

The Vercel crons are fixed times — 08:00, 20:00, 04:00, 03:00, 02:00, 07:00, Sunday 17:00. A reminder set
for **15:00 can only be delivered by the next cron**, which is hours late. More retries, more logging or a
bigger sender does not fix that: a fixed schedule cannot hit an arbitrary minute.

The exact minute therefore lives where a timer can be held — **on the phone**:

```
AlarmManager.setExactAndAllowWhileIdle(RTC_WAKEUP, fireAtMillis, pendingIntent)
```

That fires at the minute, offline, with no Firebase and no server awake. The server's job is to hand the
phone a list it can trust and to **stay quiet** once the phone has taken it.

## The server contract (already built and live)

```
GET /api/widget/reminders?token=INGEST_TOKEN[&format=text]
→ {
    "count": 2,
    "now": "2026-10-12T20:02:00.000Z",
    "reminders": [
      { "id": "…", "title": "Rechnung bezahlen", "at": "2026-10-13T13:00:00.000Z",
        "local": "2026-10-13T15:00", "when": "13.10. 15:00", "scheduled": false }
    ]
  }
```

POST /api/widget/reminders?token=INGEST_TOKEN
  { "scheduled": ["<id>", "<id>"] }
→ { "ok": true, "acknowledged": 2, "note": "These reminders are now the phone's; the server will not push them." }

**The two buttons: Erledigt / +10 Min** (added 2026-10-25 — his ask: *"weil die Erinnerung sonst immer wieder
kommt und sich nicht quittieren lässt"*).

POST /api/widget/reminders?token=INGEST_TOKEN
  { "action": "done",   "id": "<id>" }
→ { "ok": true, "action": "done", "id": "…", "title": "…", "status": "done", "completed_todo": true }

POST /api/widget/reminders?token=INGEST_TOKEN
  { "action": "snooze", "id": "<id>", "minutes": 10 }
→ { "ok": true, "action": "snooze", "id": "…", "at": "2026-10-25T08:53:00.000Z",
    "local": "2026-10-25T09:53", "when": "heute 09:53", "minutes": 10 }

```
* **`done`** retires the alarm and clears both receipts, so the reminder vanishes from *every* reader (due,
  upcoming, next). Two different things become "done", deliberately: a **todo** is finished (`status = "done"`,
  it leaves the day as well); a **note** only loses its alarm — nobody marks a thought "done".
* **`snooze`** moves `notification_time` forward (default 10, clamped **1…1440** minutes) and resets both
  receipts so the phone re-arms. A reminder whose task is already finished answers **404** and stays finished: a
  stale notification tapped out of habit must not resurrect work.
* Both are writes and therefore need **`INGEST_TOKEN`** only.
* **Reading** accepts `WIDGET_TOKEN` **or** `INGEST_TOKEN` — the app already holds the ingest token, and a
  second secret for the same owner reading his own data is a second thing to get wrong.
* **Acknowledging is a WRITE and needs `INGEST_TOKEN` only**, so a read token that leaks out of a KWGT
  formula cannot silence reminders it never scheduled.
* The list is a **window: 24 hours back to 30 days ahead**, always active rows only. The look-back is
  deliberate: a phone that was off all day still receives yesterday's reminder on the next sync instead of
  losing it.
* `at` is UTC, `local` is `YYYY-MM-DDTHH:MM` in Vienna, and `when` is the human label. **The app must never
  do zone maths to label a notification** — the conversion is DST-correct on the server and is pinned by a
  test that checks 24.10. and 25.10.2026 (the switch day) differ by exactly one hour.

### The two receipts, and why there are two

| Column | Meaning | What it prevents |
|---|---|---|
| `items.notified_at` | the **server** pushed it | the same reminder buzzing again on the next run (the old code passed `undefined`, which means "leave it", so a due reminder stayed due and fired **every** run) |
| `items.scheduled_at` | the **phone** took it | a push arriving minutes **after** the phone's own alarm — two notifications for one intention is exactly what "unreliable" feels like |

So: **one intention, one buzz.** The server only pushes reminders the phone has *not* acknowledged, which
makes the server path a safety net for "no app installed / phone off for days" — the only job a fixed
schedule can honestly do here.

## What the app has to do (the checklist for `nova-android`)

1. **Sync** (`ReminderSyncWorker`, WorkManager — every ~30 min, on boot, on app open, and after a network
   change): `GET` the list, and for every row schedule an alarm, then `POST` the ids it took.
2. **Schedule** each reminder with `setExactAndAllowWhileIdle`, `requestCode = id.hashCode()` so a moved
   reminder **replaces** its own alarm instead of stacking a second one. Guard with
   `canScheduleExactAlarms()` (Android 12+) and ask for `SCHEDULE_EXACT_ALARM` when it returns false —
   without it, fall back to `setAndAllowWhileIdle` and say so in the app's health line rather than
   pretending to be exact.
3. **Fire** (`ReminderReceiver`, a `BroadcastReceiver`): build the notification — channel
   `nova_reminders`, `IMPORTANCE_HIGH`, title `Erinnerung`, text = the reminder's title, tap → open the app
   (`PendingIntent.getActivity`, `FLAG_IMMUTABLE`).
   **Plus the two actions he asked for** (2026-10-25): `addAction(0, "Erledigt", donePI)` and
   `addAction(0, "+10 Min", snoozePI)`, both `PendingIntent.getBroadcast` into `ReminderActionReceiver` with
   `EXTRA_ID = id` (and `EXTRA_MINUTES = 10` for the snooze), flags `FLAG_IMMUTABLE or FLAG_UPDATE_CURRENT`.
   The controls must live on the NOTIFICATION, not only inside the app — "sich nicht quittieren lässt" is the
   complaint this answers.
3b. **Handle the tap** (`ReminderActionReceiver`, a `BroadcastReceiver`):
   1. cancel this reminder's local alarm (`AlarmManager.cancel` with the **same** `requestCode = id.hashCode()`)
      and `NotificationManagerCompat.cancel(id.hashCode())` — so it cannot buzz again even if the network is down;
   2. `POST {"action": "done" | "snooze", "id": id}` (add `"minutes": 10` for a snooze) to
      `/api/widget/reminders?token=…` — this is the only report the server ever gets;
   3. on a snooze, arm the new alarm from the response's `at` **immediately**; the next sync would also do it, but
      a phone that is offline for an hour must not lose the snooze;
   4. if the POST fails, keep the action in a small pending list (Room/DataStore) and replay it on the next
      `ReminderSyncWorker` run. The local alarm is cancelled regardless: **he must never see one reminder twice**.
4. **Permissions and settings the user must grant**, each with a plain explanation in the app:
   `POST_NOTIFICATIONS` (Android 13+), `SCHEDULE_EXACT_ALARM` (12+), `RECEIVE_BOOT_COMPLETED`, and the
   battery-optimisation exemption (without it the OEM kills the sync — and ask the user to exempt the app,
   do not assume).
5. **Re-schedule after reboot.** Android drops all alarms on restart: the `BOOT_COMPLETED` receiver must
   re-sync and re-arm everything, otherwise every reminder set for tomorrow is silently gone. This is the
   single most likely way this feature fails, which is why it is a numbered step and not a footnote.
6. **Health line** in the app: last successful sync, how many alarms are armed, whether exact alarms are
   permitted. A reminder system that stopped working silently is worse than none.

## What the app now does (built 2026-10-12, compiles clean)

| File (`nova-android/app/src/main/java/at/dimi/nova/`) | What it is |
|---|---|
| [`reminder/Reminder.kt`](../nova-android/app/src/main/java/at/dimi/nova/reminder/Reminder.kt) | the row as the server describes it, parsed once; a row without an id or a readable instant is dropped rather than guessed at |
| [`reminder/ReminderSyncWorker.kt`](../nova-android/app/src/main/java/at/dimi/nova/reminder/ReminderSyncWorker.kt) | the sync (`GET` → arm alarms → `POST` the ack), the same WorkManager + `HttpURLConnection` shape as the usage uploader, plus `schedule()`/`runNow()` |
| [`reminder/ReminderAlarms.kt`](../nova-android/app/src/main/java/at/dimi/nova/reminder/ReminderAlarms.kt) | the exact alarm per reminder (`requestCode = id.hashCode()`), the notification channel, the receiver that fires, and the **boot receiver** that re-arms everything after a restart |
| `AndroidManifest.xml` | `POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`, and the two receivers |
| `MainActivity.kt` | asks for notifications on first open, and shows a card that names each missing permission in words instead of assuming it |
| `data/Prefs.kt`, `NovaConfig.kt` | the health fields (last sync, how many, what happened, whether exact was allowed) and the 30-minute interval |

Order of operations inside the sync, on purpose: **arm first, acknowledge second.** An acknowledged reminder
is one the server will not push, so acking before arming would lose the buzz entirely if the alarm failed.

## What Dimi has to do now

1. **Build and install it once** — Android Studio → Run, or `gradlew.bat installDebug` with the phone
   attached. (Building from a terminal needs `JAVA_HOME` set to Android Studio's own JDK:
   `C:\Program Files\Android\Android Studio\jbr`.)
2. **Grant the two permissions the card asks for**, each with one tap: Benachrichtigungen, and Exakte Alarme.
   Android gives no silent channel for this — pretending otherwise would be the dishonest version of
   "reliable".
3. **Exempt Nova from battery optimisation** (the card names it when it matters). Without it the OEM kills
   the sync, and a reminder system that stopped silently is worse than none.
4. **Test it**: ask in the chat for *"erinnere mich in 5 Minuten an den Test"*, wait — the buzz arrives at the
   minute. Then **reboot the phone** and ask for one 10 minutes out: that is the case the boot receiver
   exists for, and the one that fails silently when it is missing.

## Honest limits

* In extreme Doze (`setExactAndAllowWhileIdle` is rate-limited to once per ~9 minutes per app), delivery can
  be a few minutes late. It is the closest Android gets to a guarantee, and it is stated here so nobody is
  surprised later.
* A phone that is **powered off** at the fire time shows the reminder after boot — provided step 5 is done.
* iOS cannot do any of this (no exact alarms, no background scheduling) — the same limit the blocking idea
  in `ANDROID_APP_PLAN.md` runs into.
