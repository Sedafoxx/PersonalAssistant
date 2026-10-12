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

POST /api/widget/reminders?token=INGEST_TOKEN
  { "scheduled": ["<id>", "<id>"] }
→ { "ok": true, "acknowledged": 2, "note": "These reminders are now the phone's; the server will not push them." }
```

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
4. **Permissions and settings the user must grant**, each with a plain explanation in the app:
   `POST_NOTIFICATIONS` (Android 13+), `SCHEDULE_EXACT_ALARM` (12+), `RECEIVE_BOOT_COMPLETED`, and the
   battery-optimisation exemption (without it the OEM kills the sync — and ask the user to exempt the app,
   do not assume).
5. **Re-schedule after reboot.** Android drops all alarms on restart: the `BOOT_COMPLETED` receiver must
   re-sync and re-arm everything, otherwise every reminder set for tomorrow is silently gone. This is the
   single most likely way this feature fails, which is why it is a numbered step and not a footnote.
6. **Health line** in the app: last successful sync, how many alarms are armed, whether exact alarms are
   permitted. A reminder system that stopped working silently is worse than none.

## What I still need from Dimi

1. **The repo as a folder in this workspace** (`nova-android/`) so I can write the Kotlin directly — as
   agreed: the code lives in the sibling repo, and the folder makes it reachable from here.
2. **`INGEST_TOKEN`** must be set in the deployment (it already is, for the usage uploads) — the app's
   `Prefs.token` is exactly that value, so no new setup screen is needed.
3. Confirmation that **notification permission + the battery exemption** are acceptable asks on his phone.
   There is no way around them; Android gives no silent channel for this, and pretending otherwise would be
   the dishonest version of "reliable".

## Honest limits

* In extreme Doze (`setExactAndAllowWhileIdle` is rate-limited to once per ~9 minutes per app), delivery can
  be a few minutes late. It is the closest Android gets to a guarantee, and it is stated here so nobody is
  surprised later.
* A phone that is **powered off** at the fire time shows the reminder after boot — provided step 5 is done.
* iOS cannot do any of this (no exact alarms, no background scheduling) — the same limit the blocking idea
  in `ANDROID_APP_PLAN.md` runs into.
