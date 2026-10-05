# The Android app: apps until done

His note (2026-10-05):

> "App für die nächste Coding Session: bekommt Adminrechte über das Handy. Der Agent kann Apps sperren
>  und freigeben, gekoppelt an erfüllte To-Dos — z.B. Instagram bleibt gesperrt, bis eine Aufgabe abgehakt
>  ist. Ziel: sofort merken, keine Verhandlungsmöglichkeit."

This file is the plan and, more usefully, the list of decisions only he can make. Everything below marked
**I decide** is already settled; the numbered **DECISION** items are the ones I will not guess at.

## What already exists (built 2026-10-05, live)

Both endpoints are token-gated (`WIDGET_TOKEN`) and need no Google session:

| Endpoint | Answers |
|---|---|
| `GET /api/widget/block?token=…` | `BLOCKED`/`FREE`, the reason, and the ONE task that would unblock him. `?rule=required\|progress`, `?format=json` |
| `GET /api/widget/todos?token=…` | today's open todos as text or JSON (already used by the KWGT widget) |

So the **policy** half is done and deployed. This app is the **mechanism** half: the part that actually
stops Instagram from opening. That cannot live on a server.

## What the app is

A small Kotlin/Compose app, sideloaded, three jobs:

1. **Watch what comes to the foreground** (`AccessibilityService`, no root, no special hardware).
2. **Show a blocking screen** for the apps he picked, when the day is not satisfied: full screen, the ONE
   task, and nothing else to press except a tick. Not a dismissible dialog — the point is that there is no
   negotiation.
3. **Know whether the day is satisfied**: poll `/api/widget/block` (WorkManager every ~15 min, plus on
   screen unlock and on every blocked launch) and keep the last answer cached, because a phone in a lift
   still has to behave sanely.

Plus a settings screen where he picks the blocked apps **from the list of apps installed on the phone** —
which is why he does not have to send me any package names.

## DECISIONS I need from him

Each has my recommendation. "All as recommended" is a complete answer.

1. **Offline behaviour — the one that matters most.** Airplane mode must not be a bypass, but a dead server
   must not lock him out of his phone all day.
   *Recommend:* fail **closed** using the last cached answer, and after 12 hours without a successful
   fetch fail **open** with a visible notice ("Nova unreachable since 14:00") — so silence never looks like
   permission, and the escape hatch exists but is announced rather than free.
2. **Can he tick the task ON the blocking screen?** This is the difference between "go to the browser,
   find the task, tick it" and one tap.
   *Recommend:* yes. It needs one new endpoint (`POST /api/widget/tick`) — the first token endpoint that
   **writes**. That is a real escalation of what that token can do and it is his call, not mine.
3. **Which rule, and any time window.** `required` (blocked while a required task is open — the app already
   draws that line) or `progress` (blocked until anything is ticked at all). And should the blocker be off
   before 07:00 / after 22:00?
   *Recommend:* `required` during 07:00–23:00, `progress` never. A blocker that interrupts the wind-down he
   specifically asked for would be self-defeating.
4. **Blocking style.**
   a. Full-screen overlay + send him Home (recommended: works on every Android since 5, no root, shows the
      task).
   b. AccessibilityService only (send Home, no screen): cruder, no explanation, feels broken.
   *Recommend:* (a).
5. **Sideload or Play Store.** Play's policy restricts using Accessibility for app-blocking, and review
   takes weeks for a personal tool.
   *Recommend:* sideload — built locally, installed over USB or from a link.
6. **How it gets built.** Either (a) Android Studio on his Windows machine (he runs one `gradlew install`
   and the app appears on the phone over USB), or (b) a GitHub Actions workflow that builds the APK and
   gives him a download link (no Android Studio at all, but then the code needs a GitHub repo).
   *Recommend:* (a), because he is going to iterate on this and a 10-minute CI round trip per change will
   kill it. (b) can be added later if he ever wants to install on a second phone.
7. **Where the code lives.** `android/` inside this repo (Next.js, Vercel, one history) or a sibling repo
   `nova-android` (Gradle and Android noise out of the web app's way).
   *Recommend:* sibling repo. This repo deploys to production on every push, and a Gradle project in it is
   a liability for no benefit.
8. **v1 scope.** My proposal: the blocker + a "today" screen (the same tasks the blocking screen names) +
   the tick. NOT the feed, goals, journal or memory — those exist in the web app he already has open.

## What I do NOT need from him

Package names (the app reads the installed list and he ticks what he wants), icons, a design, or a Play
Store account.

## The honest risks, in advance

- **The service can be killed by the phone.** Samsung, Xiaomi, Huawei and others aggressively stop
  background services; the fix is an exemption he has to grant by hand ("don't optimise this app"). If the
  blocker ever "stops working", that is the first suspect, and the app should show its own health rather
  than fail silently.
- **A determined bypass exists**: safe mode, uninstalling, or revoking the accessibility permission. This is
  a tool against his own moment of weakness, not a lock against a determined adversary — and it should say
  so rather than pretending to be unbreakable.
- **Battery:** polling every 15 minutes is what WorkManager is for, but a blocking screen on every launch
  needs the cached answer to be correct, which is why decision 1 matters more than the rest.
- **Order of work:** (1) today screen + polling, so the app is useful before it is annoying; (2) the
  blocking service and the settings screen; (3) tick-from-the-blocking-screen. Stage 1 is one session;
  stage 2 is the one with the risk in it.

## What I can start on immediately, without any of the above

The stage-1 app skeleton (Kotlin + Compose + Gradle, the client for the two endpoints, the "today" screen),
in whichever repo he prefers — and the `POST /api/widget/tick` endpoint once decision 2 is answered.
