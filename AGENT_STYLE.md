# How to work in this repo without making it heavy

A working agreement, written 2026-10-14 from an honest review of one long session (the calendar + reminders +
queue day). It exists because the work was good and the *process* was chunky: the value came from a few
disciplines, and a lot of the time went to overhead that was entirely self-inflicted.

If you are an agent starting here, read this page before your first edit. It is four minutes and it saves hours.

**Get the shape of the repo in ONE call instead of exploring by hand:** `node scripts/code-map.mjs` (the file
map) and `node scripts/system-map.mjs` (how the app is wired, route by route). Both already exist. A fresh
session that skips them spends a dozen reads rediscovering what they print.

## The tools that do most of the work

- **`npm run patch plans/patch.json [--apply]`** — an all-or-nothing patch. Every block must match exactly
  once in its file, or **nothing is written anywhere**, and instead of "no sufficiently similar match" you get
  the closest lines in the file with line numbers. Use it whenever you would otherwise hand-write a
  search/replace, especially in a file another session may have touched.
- **`npm run ship [-- --deploy]`** — the whole gate in one call: `tsc`, the cheap test tier, the eval (only if
  the behaviour hash moved — the guard decides for you), the guard, and optionally the deploy. One summary at
  the end. `--fast` skips the cheap tier.

## What actually cost time (measured, not felt)

| Thing | Count in one day | Cost each |
|---|---|---|
| An edit that did not match, then a re-read, then a retry | ~9 | 2 round trips |
| A guessed line number on a file another session was editing | 4 | 3 round trips (it had drifted) |
| An edit written from memory (a stray import, an empty replacement that broke JSX, a branch rewritten) | 3 | 2–4 round trips |
| `eval` + `guard` + `deploy` for ONE behaviour change | 4 × 10 min | 40 min of waiting |
| `vercel --prod` (a deploy per finished edit) | ~8 | 16 min of waiting |
| A plausible diagnosis that the tests refuted | 1 | the change + the revert + an eval |

And the things that were **cheap and always right**: a twenty-line throwaway probe before a diagnosis (4 of 4
that day), and one live check against production instead of trusting a local green.

## The rules

1. **Read the exact region first, then anchor.** Never write a search/replace from memory — one `read_file` or
   `search_files` on the region, then the edit. This alone removes the largest cost above.
2. **One edit, one intent.** When a batch of edits is unavoidable, make it all-or-nothing: a half-applied
   batch hides which part landed and costs a read to find out. `npm run patch` enforces this.
3. **No diagnosis without raw evidence.** When a symptom is ambiguous, write the probe that prints the truth
   (the day's rows, the raw model response, the week's blocks) *before* changing code. Right 4/4 when used;
   wrong 1/1 when skipped.
4. **Group the expensive loop.** The eval + guard + deploy cycle is ~10 minutes of wall time, so all behaviour
   edits for one feature go in together and ship once — not a deploy per edit, and not an eval per edit (the
   guard tells you whether the last eval still applies).
5. **A comment earns its place by naming a regression or a measurement.** "Why 6000 tokens and not 8000:
   measured 45s vs 64s against a 60s ceiling" is worth ten lines. Restating what the code says is not.
6. **Lead with the answer.** Answer first, evidence second, caveats third.
7. **Prove it in production with one cheap call** — a 401/200 pair, a row that exists, a message that arrived.
   A local green proves the code, not the deployment.
8. **`_probe-*` is a shelf, not a bin.** Keep the ones that are reusable diagnostics; delete the ones that
   answered a single question.
9. **Another session edits this repo.** Files drift between reads: prefer unique anchors over line numbers and
   re-read anything that appears in "recently modified".
10. **Commit shape matters less than deploy shape.** Group by feature and say what changed and why.

## Ask before you build (from 2026-10-19)

A QUESTION GETS AN ANSWER, NOT A RELEASE. He asked *"how can i now add the affirmation thing?"* — a request for
steps — and got a published 1.2 instead: a build, a publish, a deploy, and an explanation of a release he never
asked for and then had to install. The answer was four lines long. Everything else was overhead I invented.

Three kinds of request, three different responses:

| He says | You do |
|---|---|
| **A question** ("how do I…", "why does…", "what happens if…") | Answer it, with the exact commands or rows. **Stop there.** |
| **A change, clearly scoped** ("build the queue", "fix the slider") | Two or three lines of plan — what, where, what it costs — then build after his yes. |
| **A vague wish** ("would be nice if…", "maybe we should…") | Two or three OPTIONS with their costs, in one message. Decide together, then build. |

**When anything is unclear, ask again.** One round trip of a question is cheaper than a release nobody wanted —
and he has said this out loud: *"if anything is unclear you just keep asking."*

**Never bump a version, publish a binary or deploy as a side effect of answering something else.** Those are
decisions, not implementation details; the version number in particular is what his phone compares, so changing
it is a user-visible act.

## The two things that must NOT be streamlined

- **The probe-and-verify step.** Every real find in that session came from it; every wrong turn came from
  skipping it.
- **The honest caveat.** "The code is complete, but it only buzzes once you install the app and grant two
  permissions" is the sentence that keeps everything else trustworthy. Say it every time, even when it is not
  the answer someone wanted.
