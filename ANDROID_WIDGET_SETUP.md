# Android widget: your todos on the home screen (KWGT, no paid apps)

> **THE NATIVE WIDGET EXISTS NOW (2026-10-06) — try it first.**
> The Nova Android app declares a real widget ("Nova todos"), so it appears in the picker under **Nova** and
> needs no KWGT, no formulas and no Pro unlock. Build and install it once: see `nova-android/README.md`.
>
> This document stays because it still works, and because it is the honest explanation of the difference:
> the recipe below appears under **KWGT**, never under **Nova** — a launcher lists widgets that an installed
> app declares, and the KWGT app is what declares that one. That is why a "Nova" entry was missing from the
> picker even though the todo endpoint had been live for weeks.

## His affirmation, on the widget and on the lock screen (2026-10-19)

> **The server side is proven; the app side is not compiled.** There is no Android toolchain on the machine that
> wrote this, so the Kotlin below was reviewed line by line and not built. Run `./gradlew assembleDebug` in
> `nova-android` before trusting it — that is the one step nobody could do from here.

**Why not a lock-screen widget:** Android phones do not allow them. Android 14 added lock-screen widgets for
*tablets*; on a phone the launcher owns the lock screen and no app may place a widget there. What every phone
*does* show there is a **notification** — so that is the surface used, built with `VISIBILITY_PUBLIC` so the
sentence is readable without unlocking.

### What exists now

| piece | where |
|---|---|
| the sentence for today | `GET /api/widget/affirmation?token=…` — plain text |
| the same, structured | `…&format=json` → `{ text, day, total, line, pinned }` |
| one specific line of the note | `…&line=2` → his own: *"Ich muss nicht gefallen, um zu genügen."* |
| the home-screen widget | `TodoWidget` shows the sentence above the todos |
| the lock screen | `AffirmationAlarm` posts it at **08:00**, silent, replaced daily, readable without unlocking |

The token is the one the app already holds (`WIDGET_TOKEN` or `INGEST_TOKEN`) — no second secret to paste, the
same decision the todos endpoint made.

Stable within the day: the sentence is chosen by hashing the day, so a widget refreshing every 15 minutes never
flickers. A note with no lines returns nothing at all — never a placeholder, because the words on his lock screen
must be his.

### Try it from the phone's browser

```
https://personal-assistant-two-pi.vercel.app/api/widget/affirmation?token=YOUR_TOKEN
https://personal-assistant-two-pi.vercel.app/api/widget/affirmation?token=YOUR_TOKEN&format=json&line=2
```

`401` names what was compared (`WIDGET_TOKEN` / `INGEST_TOKEN`), so a wrong token is a fact and not a guess.

### The two knobs — one visible line each, deliberately

- `TodoWidget.AFFIRMATION_LINE` — `null` = today's line (rotates like the Today tab); `2` = always his sentence.
- `AffirmationAlarm.PINNED_LINE` — currently **2**: a lock screen is an *anchor*, so it does not rotate. `null`
  gives it the day's line instead.

### The minute, and surviving a reboot

`AffirmationAlarm.DEFAULT_HOUR/MINUTE` = 08:00 (his morning ritual). Every app launch re-arms it — idempotent —
and `BOOT_COMPLETED` / `MY_PACKAGE_REPLACED` re-arm it after a restart, because Android drops every alarm on
boot. A one-shot exact alarm that re-arms itself is the only exact alarm Android offers.

### If it does not appear

1. `adb logcat -s NovaAffirm` — every step logs: armed (with the exact time and whether it is exact), fetched,
   posted, or why not.
2. Notifications allowed for Nova (Android 13+). Without it nothing is posted, and nothing pretends otherwise.
3. Nothing in the `Affirmationen` note → nothing shown. Deliberate.

## Shipping a new version to the phone (2026-10-19)

No store, no Firebase. The **web deployment is the update channel**:

```bat
:: 1. bump versionCode/versionName in nova-android\app\build.gradle.kts, then build
cd ..\nova-android
set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
.\gradlew.bat assembleDebug

:: 2. publish: copies the APK to public\nova.apk, writes public\app-version.json
cd ..\PersonalAssistant
node scripts\publish-apk.mjs --notes "Was neu ist"

:: 3. deploy
npm run ship -- --deploy
```

The app then tells him **once per new version** — its 30-minute upload worker also reads `/app-version.json`,
compares `versionCode` and posts a notification; tapping it downloads the APK. Nothing is announced twice, so it
informs rather than nags.

- **The APK is not in git.** `.gitignore` holds `public/nova.apk`; `.vercelignore` does not, and the Vercel CLI
  uploads the working directory rather than the git tree — that is what `.vercelignore`'s own note already
  records. ~10 MB per deploy.
- **`versionCode` is the switch.** An APK that is not bumped cannot be announced. `publish-apk.mjs` refuses to
  publish when the built APK's own metadata disagrees with `build.gradle.kts`.
- **The signature must match.** An update signed by a different key is refused by Android. Today it is the debug
  key from this machine; a second machine means a second key and refused installs — that is the moment to
  introduce a keystore (or a store).
- **First install is manual.** v1.0 has no update check, so this one has to be installed by hand — from the
  phone's browser at `/nova.apk`, or `adb install -r app\build\outputs\apk\debug\app-debug.apk`. Everything
  after it can announce itself.
- **Not automatic.** Without a store, the tap is his. If that ever matters more than the zero infrastructure,
  the honest upgrade is Play internal testing (auto-updates, needs a developer account) or Obtainium (watches a
  URL, still a tap-free-ish flow).

Turns your PersonalAssistant open todos into a live home-screen widget using
**KWGT** (free) + a small read-only endpoint in the app. No Tasker, no
subscription, no extra servers.

## How it works

- The app exposes a read-only endpoint that returns your **open todos as plain
  text** (highest priority first, with a short due date when one is set).
- KWGT fetches that text with its `$wg()$` function and renders it in a widget.
- The widget refreshes on Android's own schedule (roughly every 15–60 minutes) —
  fine for todos, and you can force a refresh by re-applying the widget.

The app URL used here is the project's **stable alias**
(`personal-assistant-two-pi.vercel.app`), so it keeps working after every
re-deploy — the random `*.vercel.app` URLs change, this one does not.

## Step 1 — Install KWGT

Play Store → search **"KWGT Kustom Widget Maker"** → Install (free).

## Step 2 — Check the endpoint works

Open this in your phone's browser (replace `YOUR_TOKEN` with the value of
`WIDGET_TOKEN` from the app's `.env.local`):

```
https://personal-assistant-two-pi.vercel.app/api/widget/todos?token=YOUR_TOKEN
```

You should see plain text like:

```
3 open todos

• Finish the project
• Buy milk (Mon)
• Call dentist
```

- `unauthorized` → the token in the URL is wrong.
- `404` → the endpoint isn't deployed yet; re-deploy the app.

## Step 3 — Build the widget in KWGT

1. Long-press an empty spot on your home screen → **Widgets** → **KWGT** →
   add a **4×2** (or **2×2**) widget (the blank one).
2. Tap the blank widget → the KWGT editor opens.
3. Tap the **＋** button → **Text** → OK (adds a text item).
4. Tap that text item → tap the **fx** formula field and paste:

   ```
   $wg("https://personal-assistant-two-pi.vercel.app/api/widget/todos?token=YOUR_TOKEN")$
   ```

   (The URL has no `&` — the endpoint returns text by default.)

5. Style it:
   - **Font size** ~16–20sp, **line spacing** a bit larger than default.
   - **Color**: `#E5E7EB` on a dark background, or `#111827` on light.
   - Set the widget **background** to match your theme (e.g. `#0F0F0F`,
     rounded corners ~20).
6. Tap the **✓** (apply) in the top-right to save. It should now show your todos.

> **If you get "invalid argument count" or it shows `...`:** your KWGT build
> either wants the `wu()` variant (try `$wu("...")$` instead of `$wg(...)$`),
> or web-fetch is gated behind the small one-time **KWGT Pro** unlock (~$2,
> still no Tasker). If KWGT keeps fighting you, skip it — the **WebView
> fallback** below needs no formulas and is fully free.

## Alternative — WebView widget (free, no KWGT formulas)

If KWGT's web-fetch is being difficult, use a purpose-built app that renders a
webpage as a home-screen widget. Two specific, free ones to look for in the
Play Store:

- **WebWormhole** — "put any website on your home screen as a live widget".
- **Wothan Web Widgets** — shows a website inside a home-screen widget.

(If neither shows up, search "web widget url" and pick one whose screenshots
show a website actually rendered inside a widget — not a bookmark/shortcut.)

1. Install one of the above and add its widget to your home screen.
2. Set the widget's URL to the pretty HTML page:
   ```
   https://personal-assistant-two-pi.vercel.app/api/widget/todos?token=YOUR_TOKEN&format=html
   ```
   (The `&` is fine in a WebView URL — it's only KWGT's formula parser that
   chokes on it.)
3. It renders a dark, app-styled list of your todos (numbered, with due dates)
   and refreshes on Android's schedule. If the widget app supports it, set the
   tap action to open the app:
   ```
   https://personal-assistant-two-pi.vercel.app
   ```

## Step 4 — Refresh

- KWGT re-fetches the URL whenever the widget refreshes. Android updates widgets
  roughly every 15–60 minutes depending on the device.
- Force a refresh: open the widget in the KWGT editor and tap **✓** again, or
  re-add the widget from the home screen.

## Step 5 — Make it tappable (optional)

In the KWGT editor: **Touch** → **＋** → **Launch** → **URL** → paste:

```
https://personal-assistant-two-pi.vercel.app
```

so tapping the widget opens the app in your browser.

## What the endpoint returns

```
GET /api/widget/todos?token=<WIDGET_TOKEN>
```
Plain text by default: first line = count, then one todo per line, highest
priority first, with a short due date when present. Pass `?format=json` to get
the same data as JSON for any other client. The endpoint is read-only and
requires the token.

## If it stops working

- Re-deploys do **not** break it (stable alias), but if you ever switch the
  stable alias or the token, update the formula in the KWGT editor.
- Token changed? Grab the new `WIDGET_TOKEN` from `.env.local` and paste it in.
