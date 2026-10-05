# The Android app: Nova sees the phone

> His scope change, 2026-10-05, after reading the first version of this plan:
>
> "for the blocking behaviour: in the first step i just want NOVA to see how i use my phone, like which
>  apps i use when. and of course the widgets. No blocking behaviour for now."

So v1 is a **witness, not a jailer** — and that is the better first step for a technical reason worth
keeping: reading usage is Android's *sanctioned* mechanism (`UsageStatsManager`, the API Digital Wellbeing
itself uses) and needs one permission he grants by hand. Blocking would have needed an
`AccessibilityService`: fragile, killed by OEM battery managers, and hostile to Play policy. He picked the
route with the smaller blast radius. The blocking idea is kept at the bottom of this file, unchanged, for
when he wants it.

## What is already built and live (server side)

| Piece | What it does |
|---|---|
| `app_usage_sessions` (migrations 0045, 0046) | one row per app session: package, label, start, end, seconds, the app's logical day, the phone's UTC offset. Unique on (package, started_at) so a re-upload cannot double-count |
| `POST /api/widget/usage?token=…` | the phone uploads a batch. Gated by **INGEST_TOKEN** — a second, separate token, so a WIDGET_TOKEN that leaks out of a KWGT formula can only *read* |
| `GET /api/widget/usage?token=…` | the day back as one line of text or JSON. Gated by WIDGET_TOKEN, like the other widgets |
| [`phone_usage`](src/lib/claude-tools.ts:526) | the tool that puts it in a conversation: "what did my phone look like today" |
| `app_usage_daily` view | the roll-up, readable in the SQL editor |
| [`usage:test`](scripts/usage-test.ts:1) | 16 checks: normalising, capping, idempotent uploads, and the honest summary |

**One bug this caught, worth knowing about:** the first version bucketed hours using the *server's* clock.
Vercel runs UTC, so every "when" in every summary would have been shifted two hours in summer — the feature
would have been quietly lying about exactly the thing he asked for ("which apps i use *when*"). The hour is
now computed from the offset the phone reports, with `USAGE_TZ` (default `Europe/Vienna`) as the fallback,
and the test pins all three paths.

## What the phone app must do (the spec I will build to)

1. **Ask for Usage access** (`Settings.ACTION_USAGE_ACCESS_SETTINGS`) and say plainly what it is for. It
   cannot be granted silently; that is Android's design and the app must not pretend otherwise.
2. **Read sessions** from `UsageStatsManager` (`queryEvents` for `ACTIVITY_RESUMED`/`PAUSED`) for the last
   N hours, grouping them into per-app foreground intervals.
3. **Upload in batches** to `POST /api/widget/usage?tz_offset_minutes=…` with `{ sessions: [...] }`, on
   WorkManager every ~30 min, on boot, and when the phone comes back on wifi. Re-sending is safe by design,
   so the app does not need to be clever about a cursor — but it should keep one anyway to stay small.
4. **Show its own health**: the last successful upload, the number of sessions pending. A witness that
   stopped watching silently is worse than no witness, and this is the single most likely failure (OEM
   battery optimisation, which he must exempt the app from by hand).
5. **Widgets.** KWGT already shows today's todos from `/api/widget/todos` and keeps working untouched. A
   native home-screen widget is a *later* possibility (it would remove the KWGT dependency), not part of v1.

## What I still need from him (small list now, no blocking decisions)

1. **Where the code lives**: a sibling repo `nova-android` (my recommendation — this repo deploys to
   production on every push and a Gradle project in it is risk for no benefit) or `android/` in here.
2. **Android Studio**: is it installed on the Windows machine? If not, that is the one setup step, and I
   will write the install-and-run steps into the repo's README rather than describing them here.
3. **Upload cadence**: is 30 minutes fine (cheap, and "when" is still accurate because the *session times*
   come from the phone, not from the upload time)? My recommendation: 30 minutes, plus an immediate upload
   when the app is opened.
4. **One step he has to do himself, now**: add `INGEST_TOKEN` to the deployment
   (`vercel env add INGEST_TOKEN production`) with a value from
   `node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"`. Without it the upload endpoint
   answers 503 and says exactly that.

## Deferred: blocking (the original note, unchanged)

His note "Adminrechte übers Handy, Apps an erfüllte To-Dos koppeln" is not abandoned, only second. When he
wants it, the decisions were: offline behaviour (fail closed from cache, fail open after 12h with a visible
notice), whether the blocking screen may tick the task (via a **writing** token endpoint), the rule
(`required` vs `progress`) and any night window, and the blocking style (full-screen overlay + send Home).
The policy half is already live: [`GET /api/widget/block`](src/app/api/widget/block/route.ts:1).

**iOS cannot do any of that**, which is worth repeating while it is still cheap to know.
