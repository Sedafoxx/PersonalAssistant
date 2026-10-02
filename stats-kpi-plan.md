# Stats window & KPI plan — 2026-10-02

Written in answer to: *"review my chats and see what kpis make sense. plan for now and give me a proposal
on how to restructure the stat window."*

Everything below is measured, not assumed. Two probes produced it:
[`scripts/_probe-chat-themes.mjs`](scripts/_probe-chat-themes.mjs:1) (his own words, 60 days) and
[`scripts/_probe-stats-truth.mjs`](scripts/_probe-stats-truth.mjs:1) (what the database can already answer).
Both are re-runnable, so any number here can be re-checked instead of believed.

---

## 1. What the chats actually say

**633 of his own messages in 60 days, on 39 of 60 days (~16/day).** He uses this thing daily; the window
he opens to understand himself is therefore not a toy.

| theme | share |
|---|---|
| Planung/Zeit | 22% |
| Arbeit/Karriere | 10% |
| App/Bug/Wunsch | 10% |
| Essen/Vorräte | 7% |
| Beziehung/Theresa | 6% |
| Sport/Körper | 5% |
| Lesen | 4% |
| Musik, Stimmung, Freunde, Fokus, Geld, Schlaf | 1–2% each |

**And the last twelve messages are the real brief** — 18:26–19:01 today, a live career conversation:

> *"denken wir mal meine Meilensteine durch in meinem Job. … oder meine KPIs oder so. Was schlägst du vor?"*
> *"ich will die KPIs vom department executive und ich will mit ihm reden wie ich das erreichen kann was er sich erwünscht"*
> *"ich hab schon diese rolle. ich bin der ai typ für COMOS und fürs Process engineering Department, AI Champion"*
> *"So, komm mal ein bisschen runter mit dem Anlegen und so. Denk einfach nur mit mir mit … quasi deine Coachrolle."*

Three things follow. The KPI question is **career-shaped, not habit-shaped**. He wants numbers he can take
into a conversation with a department executive. And he explicitly does **not** want the app to answer a
question by creating twelve items — the last line is a correction of the assistant's behaviour, and it is
evidence about how this feature should behave.

---

## 2. What the database can already answer

**Tool use, 30 days — 239 real calls, 33 distinct tools.** The honest list of what the app is *for*:

```
  17  update_item            15  list_calendar_events     10  list_loops
  16  search_items           14  update_register           9  delete_item
  12  create_item            11  get_overview              7  triage_day_task
```

Calendar read + write is 26 calls — more than I would have guessed, which matters for idea #3 (own calendar
view): he is already living in it through chat.

`verification` appears 36 times with `ok = false`, all of them. That is not a broken tool: it is the
honesty net ([`src/lib/chat.ts`](src/lib/chat.ts:270)) recording every time the assistant claimed work that
no successful call backed, each of which triggered a repair round. One repair writes more than one row, so
36 rows is an upper bound on incidents — group by `turn_id` for the true count. Either way it is a metric
about **the assistant**, and it belongs next to the tool log, not in his performance window.

**Goals: 10 active, and only one of them can be "funnelled".**

```
tree   Richtung Führungsrolle entwickeln   4/5 milestones, 2 dated   ← the live conversation
tree   In unsere Beziehung investieren     1/1 (finished, still active)
tree   In mein Zuhause investieren         0/0
tree   In eigene Projekte investieren      0/0
habit  Morgens Sport machen                28/30 days — strongest
habit  Gesund essen                        29/30 days
habit  Eine Seite lesen                    20 days, avg 1.45, max 10
habit  Zeit mit Freunden genießen          9 days
habit  Regelmäßig Sport machen             4 days  ← the quiet one
```

**Eight milestones exist in the whole system, two of them dated.** His idea asks for *"Funnel pro Ziel"*;
the honest answer is that there is no funnel data to read, because a funnel has to be *defined* first —
which is precisely the conversation he was having with the coach at 18:27.

**Deadlines: 8 open, 6 already past.** And the overdue list is polluted:

```
LATE 2026-08-04  Tägliche Abend-Reflexion ausfüllen (Habit + Journaling)   ← a habit living as a one-off todo
LATE 2026-09-14  Prepare Monday grocery list (cheap vegan)                 ← a weekly ritual from September
LATE 2026-09-14  Visit the gallery (closes tomorrow — last day!)           ← expired event, still "due"
LATE 2026-09-27  Regelmäßig Sport machen  (×2)                             ← a goal, as a task
```

So a "deadlines" KPI cannot be built on this table until the zombies are cleared — otherwise the number
would be measuring its own dirt.

**Execution rate** (planned vs finished) — the number his idea predicted would exist:

```
26.09  4/6   67%      30.09  8/9   89%
27.09  10/12 83%      01.10  5/11  45%   ← planned 11, finished 5
28.09  2/4   50%      02.10  4/9   44%
29.09  5/6   83%
```

**Goals with evidence this week: 7/9** — not the 4/9 he assumed. The two quiet ones are
*Regelmäßig Sport machen* and *In unsere Beziehung investieren*.

---

## 3. The diagnosis, in three lines

1. **The window shows effort and refuses to judge it.** Eleven sections of raw counts; not one of them says
   whether a number is good, bad, or gone quiet. He has to do the interpretation himself, every time.
2. **The one number he asked for is computable today and is not shown**: "did this week move the things I
   said matter?" — it came out as 7/9 in a five-line script.
3. **His career KPIs cannot be derived from anything here.** "Entscheider, die den AI-Case gesehen haben"
   is a fact about the world that nobody recorded. No restructure invents it; it needs one small new
   primitive (below). This is the single most important thing to be clear about, because a KPI board that
   silently invents numbers is worse than no board.

---

## 4. The KPIs that make sense

Each one carries **where it comes from** and **what would make it lie** — the second column is the point.

### A. Self-management (computable now, nothing new to record)

| # | KPI | Source | Cadence | How it would lie |
|---|---|---|---|---|
| A1 | **Execution rate** — finished / planned | `items.planned_for` + `status` | week, with trend | **If auto-created habit todos count as "planned"**, the denominator inflates and a good week looks bad. Must be split out explicitly ("planned by you" vs "created for you"). |
| A2 | **Over-planning flag** — planned blocks vs a 7-day median | same | daily | A week with 3 planned items scores 100% and teaches nothing; the flag needs a floor. |
| A3 | **Goals with real evidence** | `goal_evidence` (+ `items.milestone_id`) | week | "Evidence" must mean *movement*, not *a checkbox was ticked* — a habit day with amount 1 vs 10 is not the same event. |
| A4 | **Deadline risk** — open items with a due date, zombies excluded | `items.due_date` | week | Currently lies: 6 of 8 are stale or mis-modelled. Fix the data first. |

### B. Per-goal movement (computable, mostly unshown — this is where his 18:27 conversation lands)

| # | KPI | Source |
|---|---|---|
| B1 | **Tree goals**: milestones done + **the next dated milestone** | `goal_milestones` — the career goal has 2 dated ones |
| B2 | **Habit goals**: days this week, and the **amount** (avg / max) | `goal_evidence.amount` — *Eine Seite lesen* reads avg 1.45, max 10, which is the "one page vs twenty" distinction the schema already stores |
| B3 | **Quiet flag**: a goal with no evidence this week | derived — 2 of 9 today |

### C. Outcome / role KPIs — needs one new primitive

His own list, verbatim: *"Funnel pro Ziel statt Streak: Führungsrolle → 'Entscheider, die den KI-Case
gesehen haben' · Input-Metriken: Gehaltsgespräche/Monat (Ziel €3.000), COMOS-Use-Cases/Woche"*.

These are **manual counters with a cadence**. Minimal shape (migration `0043`):

```
kpi          id, name, unit ("count" | "€" | "%"), direction (up|down), target, period (week|month|quarter), active
kpi_values   id, kpi_id, period_start, value, note, created_at
```

Two rules that keep it from turning into a graveyard:

- **"No data" is a state, not a zero.** A KPI with no value in the current period renders as *"nothing
  recorded"*, never as 0% — a zero would read as failure when it is only silence.
- **A cadence prompt, not a form.** He said *"komm mal runter mit dem Anlegen"*: recording must be one tap
  from the board (and the coach must be able to log a value through a tool, so "did two salary talks" said
  in chat becomes a fact instead of a sentence).

### D. About the assistant (belongs in the tool log, not his Stats)

Honesty events (36 rows / 30d), tool failure rate by name (`close_commitment` 4 of 5 **failed** — worth a
bug), latency, cost. These are engineering health, not personal KPIs; mixing them is part of why the
window feels like a drawer.

---

## 5. Restructuring the window

**What is in it now** (11 sections, four different kinds of thing): XP/level bar · reflection streak ·
today planned/done · today's wins · moved-forward-today · **milestone CRUD** · planned-vs-done 14 days ·
life-stat chips · mood 14 days · **the memory notebook** · **the tool log**.

Four problems, each with an example from the data:

1. **No verdict anywhere.** The 14-day bar chart shows 45% yesterday and says nothing; the user is left to
   notice it. The one glance that should be automatic is manual.
2. **Admin inside a readout.** The memory notebook and the tool log are the assistant's bookkeeping. He
   opens "Stats" to see how life is going and lands in a maintenance drawer.
3. **CRUD inside a readout.** Editing milestones is a worksurface; it belongs under Goals, where the goal
   lives.
4. **Two currencies for one reward.** XP/level plus the coin economy (Rewards). The coins are the real one —
   they buy the room — so the XP bar is now a second, less meaningful scoreboard.

**Proposed shape — three bands, top to bottom, "how am I doing → what moved → the record":**

- **Band 1 — This week (the verdict).** Four lines, each a number *plus a one-word judgement*:
  execution rate with trend (*"45% — over-planning"*), goals with evidence (*"7/9 — two gone quiet"*),
  the next dated milestone, deadline risk. This band must be readable in five seconds and must be the
  reason the tab exists.
- **Band 2 — Per goal.** The career tree first (it is the live one, with its two dates), then habits with
  days *and* amounts, then a single "quiet" line naming what went silent. Merge *today's wins* into
  *moved forward today* — they are the same card twice.
- **Band 3 — The record (collapsed by default).** Mood stays (only genuine *state* signal). XP/level
  collapses to a thin strip beside the coin balance. Milestone CRUD moves to Goals. The memory notebook and
  tool log move behind one disclosure ("System") or get their own small tab.
- **Band 4 (new, only after C exists)** — Role KPIs, manual, with the "nothing recorded" state.

---

## 6. Build order (what I would do, in this order)

1. **No schema: the verdict band.** `lib/kpis.ts` with `getWeekKpis()` — execution rate (split "planned by
   you" / "created for you"), goals with evidence, quiet goals, next dated milestone. Ship as band 1 above
   the existing sections; nothing removed yet. *Reversible, and it answers his actual question on day one.*
2. **No schema: separate the kinds.** Move CRUD to Goals, collapse XP, put memory + tool log behind
   "System". Now the window has one purpose.
3. **Schema `0043`: the KPI primitive** + one-tap recorder + a coach tool. Then the career KPIs become real
   — but only after he answers §7.1, because the KPI names must be his, not mine.
4. **Data hygiene: the deadline list.** Clear the zombie rows (habits as todos, expired one-offs), then
   A4 can be shown without lying.

Steps 1–2 touch only presentation and add one read-only endpoint; step 3 is the only migration, and step 4
is cleanup of his own data, which I would do with him rather than to him.

---

## 7. Open questions (the ones I cannot answer from data)

1. **Which 2–3 numbers does the department executive actually look at?** I can build the mechanism, but the
   names have to be his — a KPI I invent is a KPI he will not defend in that meeting.
2. **Should auto-created habit todos count as "planned"?** Right now they probably do, which makes A1 read
   worse than his week really was. My recommendation: exclude by default, show the split.
3. **Does XP survive?** My recommendation is to demote it, not delete it: coins already do the job, but XP
   is the long-horizon number and deleting a scoreboard people like is a bad trade for tidiness.
