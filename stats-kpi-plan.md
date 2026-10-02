# Stats window & KPI plan — 2026-10-02 (rev 2: life-wide)

Written in answer to: *"review my chats and see what kpis make sense. plan for now and give me a proposal
on how to restructure the stat window."* — and revised after his correction:

> *"my personal kpi's can also be my social life, my health life and so on. in fact they need to be to
> manage me best as a human being."*

**What was wrong in rev 1, plainly:** I read the live career conversation and made work the headline, with
role KPIs as one family among four. That gets it backwards. His own idea says *"KPI-Board: mich selbst als
Firma managen"* — **he is the company**, and work is one department. A board that measures work well and
health badly is a performance review, not self-management. Rev 2 is dimension-first; the measurements below
stand, only the frame changes.

Evidence: [`scripts/_probe-chat-themes.mjs`](scripts/_probe-chat-themes.mjs:1),
[`scripts/_probe-stats-truth.mjs`](scripts/_probe-stats-truth.mjs:1). Re-runnable, so nothing here has to be
taken on faith.

---

## 1. What the chats say (and what they do not)

**633 of his own messages in 60 days, on 39 of 60 days (~16/day).** He uses this daily, so the window he
opens to understand himself is load-bearing.

| theme | share | which dimension |
|---|---|---|
| Planung/Zeit | 22% | all — the glue |
| Arbeit/Karriere | 10% | **work** |
| App/Bug/Wunsch | 10% | the tool itself |
| Essen/Vorräte | 7% | **health / home** |
| Beziehung/Theresa | 6% | **relationships** |
| Sport/Körper | 5% | **health** |
| Lesen | 4% | **growth** |
| Musik, Stimmung, Freunde, Fokus, Geld, Schlaf | 1–2% each | **creativity, state, relationships, money, sleep** |

He already talks about every dimension. The app counts almost none of them. The 18:26–19:01 career
conversation is **one input at ~10%**, not the brief — it is simply the one that happened to be live, and
the one where he could name a number and a person who judges it.

---

## 2. What the database already holds, per dimension

```
health        Morgens Sport machen 28/30d · Gesund essen 29/30d · Regelmäßig Sport machen 4d (quiet)
relationships In unsere Beziehung investieren (1/1 ms, finished) · Zeit mit Freunden genießen 9d
growth        Eine Seite lesen 20d, avg 1.45, max 10
work          Richtung Führungsrolle entwickeln 4/5 ms, 2 dated   ← the only real tree
home          In mein Zuhause investieren 0/0 ms
projects      In eigene Projekte investieren 0/0 ms, progress 2
money         NOTHING. No goal, no evidence, no number. The dimension is invisible.
```

Cross-cutting, already computable: **execution rate** 67 → 83 → 50 → 83 → 89 → **45 → 44%** (planned vs
finished, 7 days), **goals with real evidence this week 7/9**, **6 of 8 open deadlines already past** (and
several structurally wrong — a daily reflection living as a one-off todo since 04.08, a goal as a task
twice), habits **124 evidence days in 30d**, and **239 tool calls / 33 tools** with the calendar at 26 —
he already lives in the calendar through chat.

**The gap that matters:** the dimensions themselves are not represented in the data model. Goals carry no
dimension, KPIs have no home, and money has literally zero rows. So the first structural change is not a
chart — it is giving a KPI a *place in the life* it belongs to.

---

## 3. The dimension set (his own words, made explicit)

His journal idea already names the categories: *Health, Work, Relationships, Money, Personal Growth,
Fun/Leisure*. His goals add Home and Projects. Proposal — **seven departments**, fixed in code (not a
table, so they cannot drift):

| # | dimension | what "good" means here | today's coverage |
|---|---|---|---|
| 1 | **Gesundheit** | not dropping — sleep, body, food | strong habit data, no sleep KPI |
| 2 | **Beziehung & Freunde** | regular contact, not intensity | 1 quiet goal, 9 friend days |
| 3 | **Arbeit & Wirkung** | outcomes others can see | 1 tree, 2 dated milestones |
| 4 | **Projekte & Kreativität** | something shipped | 0 milestones, progress 2 |
| 5 | **Zuhause** | it stays livable | 0/0 |
| 6 | **Wachstum & Lernen** | reps with depth | reading, with amounts |
| 7 | **Geld** | awareness at minimum | **nothing at all** |

Dimension 7 is not an oversight to fix later; it is the proof that a board can be blind. Naming it is
better than pretending the set is complete.

---

## 4. Five KINDS of KPI — this is what makes it "managing a human being"

A life cannot be managed with only throughput. The families, and *why each exists*:

1. **Guardrail — the floor.** Sleep, seeing friends, the body, time alone. **Social and health fail by
   neglect, not by lack of ambition**, so the alarm must sit on the floor ("no friend contact in 10 days"),
   not on a target. This is the family that would have caught "In unsere Beziehung investieren" going quiet
   while the habit streak charts all looked green.
2. **Throughput — the reps.** Habit days, pages, workouts, calls. What the app mostly has now.
3. **Outcome — a result in the world.** Milestones done, use cases shipped, salary talks. Not effort.
4. **State — how it actually felt.** Mood, energy, stress. The only family that says whether the rest is
   *working*: 29 days of "Gesund essen" and a mood line going down is a different fact from 29 days and
   mood flat. **[`getMoodHistory`](src/lib/coach.ts:1) already exists and is already plotted and never once
   correlated with anything.**
5. **Allocation — where the week went.** Per dimension, from planned tasks (and later calendar hours). The
   honest P&L, and the only way an imbalance becomes visible instead of merely felt.

**Rule:** a dimension counts as *managed* only if it has at least one **guardrail or state** KPI. Outcomes
alone let you be productive and fall apart, which is the failure mode this whole app exists to prevent.

---

## 5. The window, dimension-first

**Today:** 852 lines, eleven sections, four different kinds of thing — a game layer (XP, life-stat chips),
two unjudged charts (planned-vs-done 14d, mood 14d), **milestone CRUD**, and two admin panels (the memory
notebook, the tool log). You open "Stats" to see how your life is going and land in a maintenance drawer.

**Proposed, three bands:**

- **Band 1 — The life verdict (one row per dimension, seven rows).** Each: the lead number, a trend arrow,
  and one word — *on track · quiet · slipping · no data*. Two rules make it honest: the **worst trend is
  called out at the top** ("Gesundheit is the one slipping this week"), because the failure mode of any
  board is optimising the number that is easy to raise; and **"no data" is a state, not a zero** — money
  shows up as a gap, loudly, instead of a comfortable 0%.
- **Band 2 — Per dimension.** Goals with their milestones (career tree first only because it has dates),
  habits with days **and amounts** (the ledger already stores *one page* vs *ten*), guardrails with their
  floor, and the "gone quiet" line. Merge *today's wins* into *moved forward today* — the same card twice.
- **Band 3 — The record (collapsed).** Mood stays (the only real state signal). XP folds to a thin strip
  beside the coin balance — the coins already are the scoreboard, so XP is a second, weaker one. Milestone
  editing moves to Goals. Notebook and tool log go behind one "System" disclosure, or their own small tab:
  they are the assistant's bookkeeping, not his performance.
- **Band 4 — Balance.** One line: share of the week's planned work per dimension. A week at 90% work and
  0% friends is a fact that currently only shows up as a feeling.

---

## 6. The primitive (dimension-aware, migration `0043`)

```
dimensions  — static in code: 7 fixed ids, label, colour, default cadence
kpi         id, dimension, name, unit ("count" | "hours" | "€" | "%"), kind (guardrail|throughput|outcome|state),
            direction (up|down), floor, target, period (week|month|quarter), active
kpi_values  id, kpi_id, period_start, value, note, created_at
```

Four rules, each earned from a failure mode:

- **No data ≠ zero.** An empty period renders "nothing recorded".
- **Guardrails alarm on the floor**, outcomes on the target. Same table, different reading.
- **One tap to record**, never a form — his own instruction: *"komm mal runter mit dem Anlegen"*.
- **The coach can log a value**, so "zwei Gehaltsgespräche" said in chat becomes a fact rather than a
  sentence that dies in the transcript.

---

## 7. Build order

1. **No schema: the dimension verdict band.** `lib/kpis.ts` → `getLifeKpis()`: per-dimension lead number
   from what exists today (habit days + amounts, milestone progress + next date, goals with evidence,
   execution rate), plus quiet/no-data states. Ship it above the current sections; nothing removed. His
   question gets answered on day one, and it is reversible.
2. **No schema: separate the kinds.** CRUD to Goals, XP demoted, notebook + tool log behind "System".
3. **`0043`: the KPI primitive + one-tap recorder + a coach tool.** Now guardrails, state and money become
   real instead of implied — this is the step that makes it a *life* board rather than a habit board.
4. **Data hygiene: the deadline list.** Clear the zombies; a deadline KPI on today's table would be
   measuring its own dirt.
5. **Later, and only this system can do it:** correlate state against throughput ("mood tracks sleep, not
   output") — because it is the only place that holds both numbers.

---

## 8. Risks

- **Optimising the visible dimension.** Mitigated only by the worst-trend callout and by guardrails sitting
  next to outcomes. If the board only ever shows one number, it will bend his week around that number.
- **Coverage illusion.** A dimension with throughput but no guardrail looks healthy while the floor is
  failing. Hence the §4 rule and the loud "no data" state (money today).
- **Manual KPIs rot.** Without a stale rule the board becomes a graveyard of zeros. Hence cadence + "nothing
  recorded".
- **This is a life board.** It holds sleep, friends, mood, money. It stays his: no sharing surface, no
  external reader built in — the department-executive view is a *filter on work*, not a second audience.

---

## 9. Open questions (the ones data cannot answer)

1. **Are these seven the right departments** — and is anything missing that money-shaped blindness would
   hide (energy? solitude? contribution?).
2. **Which guardrails get a floor he would accept being nagged about** — sleep hours, friend contact every
   10 days, workouts per week? A guardrail he resents gets ignored, and then the floor is worse than none.
3. **State KPIs:** is mood (1–5, already recorded) enough, or does energy deserve its own one-tap number?
4. **Work stays one of seven** — and the department-executive numbers are the work dimension's outcome
   KPIs, not a separate board.
5. **XP: demote or delete.** My recommendation is demote: coins already pay for things, but XP is the
   long-horizon number and deleting a scoreboard people like is a bad trade for tidiness.

---

# Rev 3 — decisions taken, and what the data changed (2026-10-02, evening)

He answered the interview. Three of his answers changed the design, and one measurement changed my mind.

**1. The lens is consistency.** *"judge the streak, focus on consistency always."* So every dimension's
lead number is **days it happened out of days possible**, never a score, level or percentage of a target.
This settles the reading question too: the streak of days (20/30), not the depth (avg 1.45 pages, max 10) —
a run of one-page days beats one heroic ten-page day, which is what the ledger already stores.

**2. Work is DISABLED, not guessed.** *"the kpi i need to figure out. it is my next milestone here. you can
maybe disable the work stat for now."* So `Arbeit & Wirkung` renders as **not defined** with his own reason
on it and its next dated milestone (2026-10-09) beside it — no invented number. Money stays out of the
working set until he decides, but the "no data" mechanism exists so it can be added as a named gap later.

**3. The one call-out names a GOAL, not a department.** This came from a *failing test*, not a preference:
with a department-level check, "Morgens Sport machen" collapsing from 21 straight days to one was invisible
while "Gesund essen" was still going — the department read "on track" while a habit died. "Gesundheit is
slipping" is also too vague to act on tonight. `Morgens Sport machen: 1/7 after 21/28` is not.

**4. The state family is reported as measured, not assumed.** Mood lives in `coach_checkins`, *not* in the
reflections (which have no mood column at all), and there are 16 readings in 28 days — enough to be an
instrument, barely. `energy` is dead (1 reading in 60 days) so it is dropped rather than asked for again.
The board says `n von 28 Tagen erfasst` and refuses to draw a line when there are too few readings, because
a confident line through four points is the same class of lie as a percentage of nothing.

**5. The denominator was never 44%.** The board splits generated habit todos from his own plans (22 of 30
generated in 28 days — the app's litter, not his week). His real 28-day execution rate is **108/125 = 86%**,
with the last two days genuinely weak (45% and 44%) — a real recent dip inside a strong month, which is a
different and more useful statement than the one I first made. This is also the split surfaced in the UI.

**6. Days, not rows — the number that moved the most.** His habit streaks looked like 29/30 days; they are
**16 distinct days**, because task, checklist and manual entries all write the same day. My earlier probe
counted rows and called them days. Consistency is days, and it is roughly half of what the row count
suggested. Found only because the board's number disagreed with the probe's.

**What is built and live in this step:** `src/lib/kpi-rules.ts` (all rules, imports nothing, 29 assertions
in `npm run kpis:test`), `src/lib/kpis.ts` (the only half allowed to read the database),
`src/components/stats/LifeVerdict.tsx` (band 1), served by `/api/stats/overview`. Nothing below it was
removed yet — band 2 and 3 (per-dimension detail, and the collapsed record with XP demoted, milestone CRUD
moved to Goals, mood kept) are the next step, along with `0043` for the KPIs that need recording.
