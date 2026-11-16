# Handoff from task `01a129df`

Exported 2026-10-11T09:18:26.654Z — last 120 of 202 messages.
Source history was 1.5 MB.

> This is a transcript for context. Continue the work in a NEW task.

## 🤖 Assistant

Typechecking the client/shared.

- 🔧 `execute_command` {"command":"npx tsc --noEmit -p tsconfig.json","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Typecheck clean. Starting the server and running the Survive test plus all regressions.

- 🔧 `execute_command` {"command":"npx tsx server/index.ts","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":8}
- 🔧 `execute_command` {"command":"node test/survive-e2e.mjs && node test/fibbage-e2e.mjs && node test/e2e.mjs && node test/table-e2e.mjs","cwd":"c:/Users/dchy/Documents/VSCode/SedaBo
## 🤖 Assistant

All four games pass e2e. Building production and cleaning up.

- 🔧 `execute_command` {"command":"npm run build","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
- 🔧 `execute_command` {"command":"powershell -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
- 🔧 `update_todo_list` {"todos":"[x] Define Survive protocol (shared/survive.ts) + widen game union to 4 games\n[x] Author original statement + twist prompt banks (server/survivePromp
- 🔧 `attempt_completion` {"result":"Survive the Internet is built and wired in as the fourth game, using the same room/join infra as the tabletop, Quiplash, and Fibbage.\n\n## How it pl
## 🤖 Assistant

Now Trivia Murder Party — the biggest one. Starting with the protocol, question/minigame banks, engine, and widening the `game` union to five games.

- 🔧 `update_todo_list` {"todos":"[-] Define Trivia protocol (shared/trivia.ts) + widen game union to 5 games\n[ ] Author trivia question + estimation minigame banks (server/triviaQues
- 🔧 `write_to_file` {"path":"shared/trivia.ts","content":"// Trivia Murder Party-style protocol.\n// A horror trivia quiz: answer multiple-choice questions for money, and between\n
- 🔧 `write_to_file` {"path":"server/triviaQuestions.ts","content":"// Original Trivia Murder Party-style content.\n// QUESTIONS: multiple choice (engine shuffles, tracks correctnes
- 🔧 `write_to_file` {"path":"server/triviaRoom.ts","content":"import type {\n  TrivChoice,\n  TrivGuess,\n  TrivPhase,\n  TrivPlayer,\n  TrivResult,\n  TrivStatePublic,\n} from \".
- 🔧 `apply_diff` {"path":"shared/table.ts","diff":"<<<<<<< SEARCH\n:start_line:70\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive\"
- 🔧 `apply_diff` {"path":"shared/protocol.ts","diff":"<<<<<<< SEARCH\n:start_line:69\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"surviv
- 🔧 `apply_diff` {"path":"shared/fibbage.ts","diff":"<<<<<<< SEARCH\n:start_line:71\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive
- 🔧 `apply_diff` {"path":"shared/survive.ts","diff":"<<<<<<< SEARCH\n:start_line:72\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive
## 🤖 Assistant

Now the server routing for five games and the Trivia views.

- 🔧 `write_to_file` {"path":"server/index.ts","content":"import { createServer } from \"http\";\nimport { readFile } from \"fs/promises\";\nimport { join, extname, normalize } from
- 🔧 `write_to_file` {"path":"src/net/messages.ts","content":"// Client-side union of the game protocols. The server keeps a single room\n// registry that can host any of the SedaBo
- 🔧 `write_to_file` {"path":"src/views/TriviaHost.tsx","content":"import { useState } from \"react\";\nimport { useSocket } from \"../net/socket\";\nimport { Countdown } from \"./C
- 🔧 `write_to_file` {"path":"src/views/TriviaPlayer.tsx","content":"import { useState } from \"react\";\nimport { Countdown } from \"./Countdown\";\nimport type { AnyClient } from 
## 🤖 Assistant

Now the player/screen routers, landing, styles, README, engine guards, and the Trivia e2e test.

- 🔧 `apply_diff` {"path":"server/triviaRoom.ts","diff":"<<<<<<< SEARCH\n:start_line:203\n-------\n  private beginRound() {\n    this.clearTimer();\n    this.round++;\n    this.q
- 🔧 `write_to_file` {"path":"src/views/PlayerApp.tsx","content":"import { useState } from \"react\";\nimport { useSocket } from \"../net/socket\";\nimport { TablePlayer } from \"./
- 🔧 `write_to_file` {"path":"src/views/ScreenHost.tsx","content":"import { useState } from \"react\";\nimport { useSocket } from \"../net/socket\";\nimport { TableHost } from \"./T
- 🔧 `write_to_file` {"path":"src/App.tsx","content":"import { useState } from \"react\";\nimport { TableHost } from \"./views/TableHost\";\nimport { QuiplashHost } from \"./views/Q
- 🔧 `apply_diff` {"path":"src/styles.css","diff":"<<<<<<< SEARCH\n:start_line:242\n-------\n/* ===== Survive the Internet ===== */\n=======\n/* ===== Trivia Murder Party ===== *
- 🔧 `write_to_file` {"path":"test/trivia-e2e.mjs","content":"// End-to-end sim: 1 host + 3 players play a full Trivia Murder Party game.\n// Asserts question -> reveal (money/damag
- 🔧 `apply_diff` {"path":"README.md","diff":"<<<<<<< SEARCH\n:start_line:16\n-------\n- **🌐 Survive the Internet** — everyone writes a quotable statement, those quotes are shuf
- 🔧 `update_todo_list` {"todos":"[x] Define Trivia protocol (shared/trivia.ts) + widen game union to 5 games\n[x] Author trivia question + estimation minigame banks (server/triviaQues
## 🤖 Assistant

Typechecking.

- 🔧 `execute_command` {"command":"npx tsc --noEmit -p tsconfig.json","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Clean. Starting the server and running the Trivia test plus all regressions.

- 🔧 `execute_command` {"command":"npx tsx server/index.ts","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":8}
- 🔧 `execute_command` {"command":"node test/trivia-e2e.mjs && node test/survive-e2e.mjs && node test/fibbage-e2e.mjs && node test/e2e.mjs && node test/table-e2e.mjs","cwd":"c:/Users/
## 🤖 Assistant

All five games pass. Building production and cleaning up.

- 🔧 `execute_command` {"command":"npm run build","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
- 🔧 `execute_command` {"command":"powershell -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
- 🔧 `update_todo_list` {"todos":"[x] Define Trivia protocol (shared/trivia.ts) + widen game union to 5 games\n[x] Author trivia question + estimation minigame banks (server/triviaQues
- 🔧 `attempt_completion` {"result":"Trivia Murder Party is built and wired in as the fifth game, using the same room/join infra as the rest.\n\n## How it plays\n1. Landing screen now ha
## 🤖 Assistant

Now TKO (Tee K.O.). This one genuinely needs a phone drawing canvas, so I'll build that too. Starting with the protocol, engine, and widening the game union to six games.

- 🔧 `update_todo_list` {"todos":"[-] Define TKO protocol (shared/tko.ts) + widen game union to 6 games\n[ ] Build TkoRoom engine (server/tkoRoom.ts): draw → slogan → combine → bracket
- 🔧 `write_to_file` {"path":"shared/tko.ts","content":"// Tee K.O.-style protocol.\n// Step 1 everyone draws a doodle on their phone. Step 2 everyone writes a slogan.\n// The serve
- 🔧 `write_to_file` {"path":"server/tkoRoom.ts","content":"import type {\n  TkoMatchPublic,\n  TkoPhase,\n  TkoPlayer,\n  TkoResultPublic,\n  TkoShirtPublic,\n  TkoStatePublic,\n} 
- 🔧 `apply_diff` {"path":"shared/table.ts","diff":"<<<<<<< SEARCH\n:start_line:70\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive\"
- 🔧 `apply_diff` {"path":"shared/protocol.ts","diff":"<<<<<<< SEARCH\n:start_line:69\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"surviv
- 🔧 `apply_diff` {"path":"shared/fibbage.ts","diff":"<<<<<<< SEARCH\n:start_line:71\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive
- 🔧 `apply_diff` {"path":"shared/survive.ts","diff":"<<<<<<< SEARCH\n:start_line:72\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive
- 🔧 `apply_diff` {"path":"shared/trivia.ts","diff":"<<<<<<< SEARCH\n:start_line:76\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive\
## 🤖 Assistant

Now the server routing (six games) and the client union.

- 🔧 `write_to_file` {"path":"server/index.ts","content":"import { createServer } from \"http\";\nimport { readFile } from \"fs/promises\";\nimport { join, extname, normalize } from
- 🔧 `write_to_file` {"path":"src/net/messages.ts","content":"// Client-side union of the game protocols. The server keeps a single room\n// registry that can host any of the SedaBo
- 🔧 `write_to_file` {"path":"src/views/DrawCanvas.tsx","content":"import { useEffect, useRef, useState } from \"react\";\n\nconst COLORS = [\"#111111\", \"#e0245e\", \"#1d9bf0\", \
## 🤖 Assistant

Now the TKO views plus routing, styles, README, and the e2e test.

- 🔧 `write_to_file` {"path":"src/views/TkoHost.tsx","content":"import { useState } from \"react\";\nimport { useSocket } from \"../net/socket\";\nimport { Countdown } from \"./Coun
- 🔧 `write_to_file` {"path":"src/views/TkoPlayer.tsx","content":"import { useState } from \"react\";\nimport { Countdown } from \"./Countdown\";\nimport { DrawCanvas } from \"./Dra
- 🔧 `apply_diff` {"path":"src/views/PlayerApp.tsx","diff":"<<<<<<< SEARCH\n:start_line:6\n-------\nimport { TriviaPlayer } from \"./TriviaPlayer\";\nimport type { AnyClient, Any
- 🔧 `apply_diff` {"path":"src/views/ScreenHost.tsx","diff":"<<<<<<< SEARCH\n:start_line:6\n-------\nimport { TriviaHost } from \"./TriviaHost\";\nimport type { AnyClient, AnySer
- 🔧 `apply_diff` {"path":"src/App.tsx","diff":"<<<<<<< SEARCH\n:start_line:6\n-------\nimport { TriviaHost } from \"./views/TriviaHost\";\nimport { PlayerApp } from \"./views/Pl
- 🔧 `apply_diff` {"path":"src/styles.css","diff":"<<<<<<< SEARCH\n:start_line:242\n-------\n/* ===== Trivia Murder Party ===== */\n=======\n/* ===== Tee K.O. ===== */\n.drawwrap
## 🤖 Assistant

Now the README and the TKO e2e test.

- 🔧 `apply_diff` {"path":"README.md","diff":"<<<<<<< SEARCH\n:start_line:20\n-------\n- **🔪 Trivia Murder Party** — a horror trivia showdown. Answer multiple-choice questions f
- 🔧 `write_to_file` {"path":"test/tko-e2e.mjs","content":"// End-to-end sim: 1 host + 3 players play a full Tee K.O. game.\n// Asserts draw -> slogan -> combined shirts -> bracket 
- 🔧 `update_todo_list` {"todos":"[x] Define TKO protocol (shared/tko.ts) + widen game union to 6 games\n[x] Build TkoRoom engine (server/tkoRoom.ts): draw → slogan → combine → bracket
- 🔧 `execute_command` {"command":"npx tsc --noEmit -p tsconfig.json","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Clean. Starting the server and running the TKO test plus all regressions.

- 🔧 `execute_command` {"command":"npx tsx server/index.ts","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":8}
- 🔧 `execute_command` {"command":"node test/tko-e2e.mjs && node test/trivia-e2e.mjs && node test/survive-e2e.mjs && node test/fibbage-e2e.mjs && node test/e2e.mjs && node test/table-
## 🤖 Assistant

Found it: the match-result shirts call `pub()` without the credits flag. Fixing.

- 🔧 `apply_diff` {"path":"server/tkoRoom.ts","diff":"<<<<<<< SEARCH\n:start_line:274\n-------\n    this.result = { a: this.pub(this.shirts.get(m.a)!), b: this.pub(this.shirts.ge
- 🔧 `execute_command` {"command":"powershell -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
- 🔧 `execute_command` {"command":"npx tsx server/index.ts","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":8}
- 🔧 `execute_command` {"command":"node test/tko-e2e.mjs && node test/trivia-e2e.mjs && node test/survive-e2e.mjs && node test/fibbage-e2e.mjs && node test/e2e.mjs && node test/table-
## 🤖 Assistant

All six games pass. Building production.

- 🔧 `execute_command` {"command":"npm run build","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Build succeeds. Cleaning up and finalizing.

- 🔧 `execute_command` {"command":"powershell -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
- 🔧 `update_todo_list` {"todos":"[x] Define TKO protocol (shared/tko.ts) + widen game union to 6 games\n[x] Build TkoRoom engine (server/tkoRoom.ts): draw → slogan → combine → bracket
- 🔧 `attempt_completion` {"result":"Tee K.O. is built and wired in as the sixth game — including a real phone drawing canvas.\n\n## How it plays\n1. Landing screen now has **👕 Host Tee
## 🤖 Assistant

Fair question — let me be precise about what I actually ran versus what I didn't.

**What I ran myself (headless, against the real server over WebSockets):**

| Test | Scope | Result |
|---|---|---|
| [`test/e2e.mjs`](test/e2e.mjs:1) | Quiplash engine | ✅ PASS |
| [`test/table-e2e.mjs`](test/table-e2e.mjs:1) | Tabletop mechanics | ✅ PASS |
| [`test/games-e2e.mjs`](test/games-e2e.mjs:1) | Tabletop packs | ✅ PASS |
| [`test/online-e2e.mjs`](test/online-e2e.mjs:1) | Prod single-port + roles | ✅ PASS |
| [`test/fibbage-e2e.mjs`](test/fibbage-e2e.mjs:1) | Fibbage engine | ✅ PASS |
| [`test/survive-e2e.mjs`](test/survive-e2e.mjs:1) | Survive engine | ✅ PASS |
| [`test/trivia-e2e.mjs`](test/trivia-e2e.mjs:1) | Trivia engine | ✅ PASS |
| [`test/tko-e2e.mjs`](test/tko-e2e.mjs:1) | TKO engine | ✅ PASS |

Plus `tsc --noEmit` and `vite build`.

**What I did *not* test — and I should be upfront:**
- **No browser/UI testing at all.** None of the React views ([`QuiplashHost`](src/views/QuiplashHost.tsx:1), [`TkoPlayer`](src/views/TkoPlayer.tsx:1), [`DrawCanvas`](src/views/DrawCanvas.tsx:1), CSS, etc.) were ever rendered or clicked. The e2e tests are WebSocket protocol simulations — they validate the **server engines**, not the screens.
- **The TKO canvas is untested.** My test submits a hardcoded 1×1 PNG, not a real `canvas.toDataURL()` from actual drawing.
- These are **my own tests** (self-authored), not independent verification, and I only saw the client typecheck/build pass.
- I didn't run the other repo tests ([`test/allpacks-e2e.mjs`](test/allpacks-e2e.mjs:1), [`test/monopoly-e2e.mjs`](test/monopoly-e2e.mjs:1), [`test/shots.mjs`](test/shots.mjs:1)).

Let me look at what's left and actually run the remaining ones — especially the Playwright UI test, which is the real gap.

- 🔧 `read_file` {"path":"test/shots.mjs","mode":"slice","offset":1,"limit":120,"indentation":{"anchor_line":1,"max_levels":0,"max_lines":0,"include_siblings":false,"include_hea
- 🔧 `read_file` {"path":"test/live-check.mjs","mode":"slice","offset":1,"limit":60,"indentation":{"anchor_line":1,"max_levels":0,"max_lines":0,"include_siblings":false,"include
- 🔧 `execute_command` {"command":"npx playwright --version","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":60}
## 🤖 Assistant

Playwright **is** installed (v1.61.1), so I can actually close the UI gap. Let me write a browser smoke test that clicks through all six host screens, verifies player auto-detection, and exercises the real [`DrawCanvas`](src/views/DrawCanvas.tsx:1).

- 🔧 `write_to_file` {"path":"test/ui-smoke.mjs","content":"// Browser smoke test (Playwright): verifies the React UI actually renders for\n// every game, that player join auto-dete
- 🔧 `execute_command` {"command":"npm start","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":8}
## 🤖 Assistant

Production server is up. Running the browser UI smoke test.

- 🔧 `execute_command` {"command":"node test/ui-smoke.mjs","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

The tabletop lobby uses a different header (`.lobby-head`, not `.host-head`) — my assertion was wrong for that one. Fixing the test.

- 🔧 `apply_diff` {"path":"test/ui-smoke.mjs","diff":"<<<<<<< SEARCH\n:start_line:36\n-------\n    await page.getByRole(\"button\", { name: new RegExp(h.btn) }).click();\n    awa
- 🔧 `execute_command` {"command":"node test/ui-smoke.mjs","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Two players are needed to start, and the ws helper only added one. Fixing.

- 🔧 `apply_diff` {"path":"test/ui-smoke.mjs","diff":"<<<<<<< SEARCH\n:start_line:88\n-------\n    wsPlayer(code, \"Wing\"); // second player so the host can start\n=======\n    
- 🔧 `execute_command` {"command":"node test/ui-smoke.mjs","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

UI smoke passes — all six host screens render, player auto-detection works, and the real canvas draws + exports + submits. Now the last two repo tests I hadn't run.

- 🔧 `execute_command` {"command":"node test/allpacks-e2e.mjs && node test/monopoly-e2e.mjs","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":120}
## 🤖 Assistant

Cleaning up the server.

- 🔧 `execute_command` {"command":"powershell -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
- 🔧 `attempt_completion` {"result":"Honest answer: **partially — and I've now closed most of the gap.** Here's the precise accounting, including what I ran *just now* after you asked.\n
## 🤖 Assistant

Quick inventory of what's playable in SedaBox right now:

**Rule-enforced game engines (6):**
- 📺 **Tabletop** — a sandbox engine (cards, dice, boards, hands, money; rules are social)
- ✍️ **Quiplash**, 🤥 **Fibbage**, 🌐 **Survive the Internet**, 🔪 **Trivia Murder Party**, 👕 **Tee K.O.**

**Tabletop packs (16, load one from the host gallery):** Werewolf, Cards Against Humanity, Uno, Deck (52), Deck+Dice, Poker, Monopoly, Chess, Checkers, Connect 4, Reversi, Go, Scrabble, Yahtzee, Snakes & Ladders, Sandbox — plus an in-app **Custom deck** builder (one card per line).

Worth noting: the existing **Werewolf** entry is just a pack that *deals secret role cards* — the app enforces **mechanics, not rules**, so it's an informal paper-Mafia. There's **no actual imposter/social-deduction engine** yet. That's a genuinely new capability, and it fits our architecture well (we already do per-player secret state for Fibbage/Survive, and phased rooms for Trivia/TKO).

## Imposter game proposals (all very buildable here)

1. **Word Imposter** (Undercover / Chameleon / "Fakin' It" style) — *recommended, lowest effort, high fun.*
   Everyone gets the **same secret word**; one player (the imposter) gets a **similar but different** word. Players take turns giving a one-word clue on their phones, then discuss and vote. Crew wins if they expose the imposter; imposter wins if they survive (or can guess the real word). Reuses the private-state + phase machinery we already have.

2. **Spyfall** — everyone gets a **location + role**; the **spy** gets nothing and must bluff. Players ask/answer questions, then vote on the spy. Needs a small locations/roles content bank.

3. **Mafia / One-Night Werewolf engine** — proper roles (mafia, doctor, seer), a **night-action phase** (secret picks), then a **day discussion + lynch vote**. More moving parts (per-player night choices, role reveal), but the most "imposter-y" of the three.

4. **Among Us-lite** — tasks + sabotage + emergency meetings. Best skipped — it really needs a real-time movement map, which doesn't fit the phone/shared-screen model.

My recommendation is **#1 (Word Imposter)** first — it's a compact, complete social-deduction loop and shares ~the whole codebase pattern from Quiplash/Fibbage/Trivia.

- 🔧 `ask_followup_question` {"question":"Want me to build an imposter game? Which one?","follow_up":[{"text":"Build Word Imposter (shared secret word, one player gets a similar word; clue 
## 🤖 Assistant

You're right — let me verify the actual Jackbox titles rather than rely on memory.

- 🔧 `execute_command` {"command":"node -e \"fetch('https://en.wikipedia.org/wiki/The_Jackbox_Party_Pack').then(r=>r.text()).then(t=>{const s=t.replace(/<[^>]+>/g,' ').replace(/&#39;/
## 🤖 Assistant

Verified against Wikipedia's Jackbox pack listing — you're right, there are imposter/social-deduction games in Jackbox:

| Jackbox game | Pack | The imposter mechanic |
|---|---|---|
| **Push the Button** | 6 | Hidden **impostor(s)** among a spaceship crew; players do tasks, hold meetings, and vote to eject the imposter — very *Among Us*. |
| **Fakin' It** | 3 | Described as "a social deduction game… each round one player is randomly selected to be the **Faker**, and all players except the Faker are given instructions." The Faker must bluff through the tasks. |
| **Hypnotorious** | 10 | Hidden-identity/category deduction — figure out who shares your secret group. |
| **Roomerang** | 9 | Hidden roles and alliances. |

One nuance: the exact format you were describing — **everyone gets the same secret word, one player gets a *similar* word, take turns giving clues, then vote out the odd one** — isn't a Jackbox title; that's the classic party game **Undercover** (谁是卧底 / *Who is the Undercover*) and **The Chameleon**. Jackbox's closest equivalents are **Fakin' It** (one player lacks the info) and **Push the Button** (hidden traitor + vote).

All of these fit SedaBox's architecture, and we already have the two hard parts built:
- **Secret per-player state** (Fibbage's `mine` flags, Survive's private twist prompt) → use it to hand different players different words/roles.
- **Phased rooms + voting** (Trivia, Quiplash) → use it for clue turns and the eject vote.

The cheapest faithful build is the **Undercover / Chameleon** loop (my "Word Imposter"), which needs only a word-pair bank and the private-state plumbing we already have. **Fakin' It** is a close second (one Faker with no prompt). **Push the Button** is the heaviest — it needs a task minigame plus a meeting/eject flow.

- 🔧 `ask_followup_question` {"question":"Which imposter game should I build into SedaBox?","follow_up":[{"mode":"code","text":"Build Undercover / Chameleon — same secret word for all, one 
## 🤖 Assistant

On it — **Fakin' It**, with the signature pointing / fingers / face rounds. Let me verify the exact task types first so I build the right ones.

- 🔧 `execute_command` {"command":"node -e \"fetch('https://en.wikipedia.org/wiki/The_Jackbox_Party_Pack').then(r=>r.text()).then(t=>{const i=t.indexOf('Fakin&#39; It is for');const s
## 🤖 Assistant

Quoting issue with the apostrophe — retrying with a safe search string.

- 🔧 `execute_command` {"command":"node -e \"fetch('https://en.wikipedia.org/wiki/The_Jackbox_Party_Pack').then(r=>r.text()).then(t=>{const i=t.indexOf('social deduction game that is 
## 🤖 Assistant

The wikitext has tags inside that phrase — stripping tags first.

- 🔧 `execute_command` {"command":"node -e \"fetch('https://en.wikipedia.org/wiki/The_Jackbox_Party_Pack').then(r=>r.text()).then(t=>{let s=t.replace(/<[^>]+>/g,' ').replace(/&#39;/g,
## 🤖 Assistant

Confirmed from Wikipedia: **Fakin' It** (3–6 players) — each round one player is the **Faker**; everyone else gets the same instruction (a physical action like **raising a hand, pointing, or making a face**); the Faker must copy. Everyone then guesses the Faker; points go to correct guessers or to a Faker who escapes. That's exactly the pointing / fingers / face rounds you mentioned.

Building it now — starting with the protocol, prompt banks, engine, and widening the `game` union to seven games.

- 🔧 `update_todo_list` {"todos":"[-] Define Fakin' It protocol (shared/fakin.ts) + widen game union to 7 games\n[ ] Author point/fingers/face prompt banks (server/fakinPrompts.ts)\n[ 
- 🔧 `write_to_file` {"path":"shared/fakin.ts","content":"// Fakin' It-style protocol (Jackbox Party Pack 3).\n// Each round one player is secretly the FAKER. Everyone else is given
- 🔧 `write_to_file` {"path":"server/fakinPrompts.ts","content":"// Original Fakin' It-style content. Each round picks a random KIND (point / fingers\n// / face) and a matching inst
- 🔧 `write_to_file` {"path":"server/fakinRoom.ts","content":"import type {\n  FakinAnswerView,\n  FakinKind,\n  FakinPhase,\n  FakinPlayer,\n  FakinVoteView,\n  FakinStatePublic,\n
- 🔧 `apply_diff` {"path":"shared/table.ts","diff":"<<<<<<< SEARCH\n:start_line:70\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive\"
- 🔧 `apply_diff` {"path":"shared/protocol.ts","diff":"<<<<<<< SEARCH\n:start_line:69\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"surviv
- 🔧 `apply_diff` {"path":"shared/fibbage.ts","diff":"<<<<<<< SEARCH\n:start_line:71\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive
- 🔧 `apply_diff` {"path":"shared/survive.ts","diff":"<<<<<<< SEARCH\n:start_line:72\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive
- 🔧 `apply_diff` {"path":"shared/trivia.ts","diff":"<<<<<<< SEARCH\n:start_line:76\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive\
- 🔧 `apply_diff` {"path":"shared/tko.ts","diff":"<<<<<<< SEARCH\n:start_line:80\n-------\n  | { t: \"host_create\"; game?: \"table\" | \"quiplash\" | \"fibbage\" | \"survive\" |
## 🤖 Assistant

Now routing Fakin' It in the server and the client message union.

- 🔧 `apply_diff` {"path":"server/index.ts","diff":"<<<<<<< SEARCH\n:start_line:11\n-------\nimport { TkoRoom } from \"./tkoRoom.js\";\nimport { packList } from \"./packs.js\";\n
- 🔧 `write_to_file` {"path":"src/net/messages.ts","content":"// Client-side union of the game protocols. The server keeps a single room\n// registry that can host any of the SedaBo
## 🤖 Assistant

The multi-block diff partially applied. Let me read the current server file to see what landed.

- 🔧 `read_file` {"path":"server/index.ts","mode":"slice","offset":1,"limit":240,"indentation":{"anchor_line":1,"max_levels":0,"max_lines":0,"include_siblings":false,"include_he
## 🤖 Assistant

Let me check the message-case section (240–307).

- 🔧 `read_file` {"path":"server/index.ts","mode":"slice","offset":240,"limit":80,"indentation":{"anchor_line":240,"max_levels":0,"max_lines":0,"include_siblings":false,"include
## 🤖 Assistant

Now adding the Fakin' It message cases and host controls.

- 🔧 `apply_diff` {"path":"server/index.ts","diff":"<<<<<<< SEARCH\n:start_line:265\n-------\n      case \"vote_shirt\": if (e?.type === \"tko\" && conn.playerId) e.room.voteShir
## 🤖 Assistant

Now the Fakin' It views and wiring.

- 🔧 `write_to_file` {"path":"src/views/FakinHost.tsx","content":"import { useState } from \"react\";\nimport { useSocket } from \"../net/socket\";\nimport { Countdown } from \"./Co
- 🔧 `write_to_file` {"path":"src/views/FakinPlayer.tsx","content":"import { useState } from \"react\";\nimport { Countdown } from \"./Countdown\";\nimport type { AnyClient } from \
- 🔧 `apply_diff` {"path":"src/views/PlayerApp.tsx","diff":"<<<<<<< SEARCH\n:start_line:7\n-------\nimport { TkoPlayer } from \"./TkoPlayer\";\nimport type { AnyClient, AnyServer
- 🔧 `apply_diff` {"path":"src/views/ScreenHost.tsx","diff":"<<<<<<< SEARCH\n:start_line:7\n-------\nimport { TkoHost } from \"./TkoHost\";\nimport type { AnyClient, AnyServer, G
- 🔧 `apply_diff` {"path":"src/App.tsx","diff":"<<<<<<< SEARCH\n:start_line:7\n-------\nimport { TkoHost } from \"./views/TkoHost\";\nimport { PlayerApp } from \"./views/PlayerAp
- 🔧 `apply_diff` {"path":"src/styles.css","diff":"<<<<<<< SEARCH\n:start_line:242\n-------\n/* ===== Tee K.O. ===== */\n=======\n/* ===== Fakin' It ===== */\n.qcard.faker { bord
## 🤖 Assistant

Now the README, the UI-smoke host entry, and the Fakin' It e2e test.

- 🔧 `apply_diff` {"path":"README.md","diff":"<<<<<<< SEARCH\n:start_line:22\n-------\n- **👕 Tee K.O.** — draw a doodle on your phone, write a slogan, and the game shuffles draw
- 🔧 `apply_diff` {"path":"test/ui-smoke.mjs","diff":"<<<<<<< SEARCH\n:start_line:27\n-------\n  { btn: \"Host Tee K.O.\", logo: \"Tee K.O.\" },\n  { btn: \"Host tabletop\", logo
- 🔧 `write_to_file` {"path":"test/fakin-e2e.mjs","content":"// End-to-end sim: 1 host + 3 players play a full Fakin' It game.\n// Asserts the instruction stays secret (host + Faker
- 🔧 `update_todo_list` {"todos":"[x] Define Fakin' It protocol (shared/fakin.ts) + widen game union to 7 games\n[x] Author point/fingers/face prompt banks (server/fakinPrompts.ts)\n[x
## 🤖 Assistant

Typechecking.

- 🔧 `execute_command` {"command":"npx tsc --noEmit -p tsconfig.json","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Clean. Rebuilding the client (needed so the browser smoke test includes Fakin' It), then running everything.

- 🔧 `execute_command` {"command":"npm run build","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":180}
## 🤖 Assistant

Starting the production server and running the Fakin' It test plus the full regression + UI suite.

- 🔧 `execute_command` {"command":"npm start","cwd":"c:/Users/dchy/Documents/VSCode/SedaBox","timeout":8}
- 🔧 `execute_command` {"command":"node test/fakin-e2e.mjs && node test/tko-e2e.mjs && node test/trivia-e2e.mjs && node test/survive-e2e.mjs && node test/fibbage-e2e.mjs && node test/
## 🤖 Assistant

All green — Fakin' It e2e passes (4 players, mixed point/face/fingers rounds, faker rotation, unanimous catch) and the UI smoke now covers **7** host screens. Two tiny test cleanups, then I'll stop the server.

- 🔧 `apply_diff` {"path":"test/ui-smoke.mjs","diff":"<<<<<<< SEARCH\n:start_line:118\n-------\n  log(\"\\nPASS ✅  UI smoke: 6 host screens render, player auto-detect, TKO canvas
- 🔧 `apply_diff` {"path":"test/fakin-e2e.mjs","diff":"<<<<<<< SEARCH\n:start_line:76\n-------\n    if (host.state.prompt !== undefined) fail(\"host screen leaked the instruction
- 🔧 `execute_command` {"command":"powershell -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess
- 🔧 `update_todo_list` {"todos":"[x] Define Fakin' It protocol (shared/fakin.ts) + widen game union to 7 games\n[x] Author point/fingers/face prompt banks (server/fakinPrompts.ts)\n[x
- 🔧 `attempt_completion` {"result":"Fakin' It is built and wired in as the seventh game — the social-deduction one with the pointing / fingers / face rounds you described.\n\n## How it 