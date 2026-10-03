# Refactor review — 2026-10-03

Requested with: *"review this app. i am thinking probably a refactor in some areas is in order."*

Every number below comes from [`scripts/_probe-code-shape.mjs`](scripts/_probe-code-shape.mjs) (read-only, no DB,
no network: `node scripts/_probe-code-shape.mjs`), so the argument can be re-run rather than believed. Two of my
first-run numbers were **wrong and are corrected here** — `\bSYSTEM\b` cannot match inside `SYSTEM_PROMPT`
(underscore is a word character) and the import ranking counted `./supabase` and `@/lib/supabase` as two
different modules. A review arguing from a broken instrument is worse than no review.

## The shape

| | |
|---|---|
| files / lines | 221 / 50,744 |
| `src/` | 113 files, 29,917 lines |
| `scripts/` | 108 files, 20,827 lines |
| of which tests/evals | **40 files, 11,123 lines (22% of the repo)** |
| biggest files | `feed.ts` 3009 · `claude-tools.ts` 2859 · `coach.ts` 1317 · `memory.ts` 1289 · `day.ts` 1028 · `StatsPanel.tsx` 872 |
| most-imported module | `src/lib/supabase` (36 importers) |
| coupling | **221 `createServiceClient()` call sites across 84 files**; **52 `JSON.parse` sites across 30 files** |

---

## 1. The model client is copied nine times, and one copy ignores the provider switch

Eight modules repeat the same lazy construction:

[`chat.ts:17`](src/lib/chat.ts:17) · [`coach.ts:98`](src/lib/coach.ts:98) · [`commitments.ts:42`](src/lib/commitments.ts:42) ·
[`feed.ts:265`](src/lib/feed.ts:265) · [`journal.ts:17`](src/lib/journal.ts:17) ·
[`memory-consolidate.ts:20`](src/lib/memory-consolidate.ts:20) · [`memory.ts:290`](src/lib/memory.ts:290) ·
[`review.ts:53`](src/lib/review.ts:53)

```ts
_client = new OpenAI({
  apiKey: process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY,
  baseURL: process.env.LLM_BASE_URL || undefined,
});
```

The ninth, [`suggestions.ts:12`](src/lib/suggestions.ts:12), is different: `new OpenAI({ apiKey: process.env.OPENAI_API_KEY })`
— no `LLM_BASE_URL`, no `LLM_API_KEY`. So switching provider (which [`.env.local.example`](.env.local.example:3)
documents as a supported move: *"LLM provider (OpenAI-compatible). For DeepSeek"*) silently leaves feature
suggestions on OpenAI. Embeddings and transcription legitimately need OpenAI — the env file says so — but
suggestions is text generation and is the odd one out.

**Fix:** one `src/lib/llm.ts` exporting `llmClient()` and `llmModel()`. Nine small edits, one file added.
**Effort** ~1h · **Risk** low · **Value** removes a silent provider split and makes the next model swap one line.

## 2. Nine system prompts and no shared voice — which is how today's bug was possible

Prompt sites, with their exported constants: `feed.ts` (3), `coach.ts` (3), `journal.ts` (3), `memory.ts`,
`chat.ts`, `commitments.ts`, `review.ts`, `memory-consolidate.ts`, `suggestions.ts` — **13 prompt constants in
9 files**.

Today he complained that replies were inflated and full of self-corrections. The fix added a VOICE block (no
narration, no "Korrektur:", no tool inventories, no success flags) to [`assistantSystemPrompt`](src/lib/chat.ts:157)
— **in `chat.ts` only**. The other twelve prompts are still free to produce exactly the register he objected
to, in the coach's plan, the reflection, the nightly review and the brief.

**Fix:** a `src/lib/voice.ts` holding the register rules once, composed into every prompt. The rules are text,
so `prompt:test` can assert that every prompt carries them — which is how this stops being a memory.
**Effort** ~2h · **Risk** low (prompt text only) · **Value** the same bug class cannot reappear in the other five doors.

## 3. 221 direct database calls in 84 files, and no data layer

`createServiceClient()` appears **221 times in 84 files**; `src/lib/supabase` has 36 importers. Every module
knows the tables' shape and queries them itself.

The cost is measurable from today: merging two item types touched **10 files**, and `tsc` could only find four
of them — the rest were untyped strings (a JSON-schema enum, an `.eq("type","idea")`, a colour map keyed by
`Record<string, string>`). A repository layer would have made that a one-file change.

**Fix, and this one must be incremental:** a `src/lib/repo/items.ts` that is the only module that knows what an
item row is, adopted by new code and by whichever file is being touched anyway. Not a big bang: 221 call sites
rewritten in one pass is how a working app stops working.
**Effort** first slice ~half a day, then opportunistic · **Risk** medium · **Value** high, but only over months.

## 4. Model output is parsed, never validated — 52 sites in 30 files

`JSON.parse` runs on model replies in 30 files including the feed ranker, the day planner, memory curation and
the review. The entire claims/verification thread — one repair round, the honesty label, the tool log — exists
because a model reply was trusted once. The same trust is extended at 52 sites with no guard.

**Fix:** one `parseModelJson(text, guard)` helper returning a typed result or null, so a malformed reply degrades
to "no answer" instead of `undefined.foo`. **No new dependency needed** (there is no zod in
[`package.json`](package.json:101); a hand-rolled guard keeps it that way — adding zod is a decision for him, not
a side effect of a refactor).
**Effort** helper ~1h, adoption per site · **Risk** low per site · **Value** high on the feed/plan paths.

## 5. The tests run against the live database — the biggest risk in the repo

40 test/eval files, 11,123 lines, every one invoked with `--env-file=.env.local` (service-role key, his real
project). [`test-all.mjs`](scripts/test-all.mjs:5) documents it in its own header: *"some write to the live
database (and clean up after themselves)"*. There is no CI (no `.github` directory).

So the safety net and the thing it protects share one database, and 22% of the code runs only when someone
remembers. The standing rule *"never touch his live slots from a test"* is a workaround for a missing isolation
boundary — a rule instead of a wall.

**A live instance, from the run on 2026-10-03** (`npm run test:fast`, 20/23): three suites were red and not one
of them was about code. `rewards-test` failed with *"every tier-1 item is already owned — nothing to test
with"* — he had simply collected the whole first rung, so the fixture evaporated. `memory-hygiene-test` failed
on allowlist keys (`Projekte › jakob_app`, `Küche & Vorräte › curry_gewuerzmischung`) that no longer exist in
his data. `memory-retrieval-test` failed on its 400-day probe. A test that goes red because the user did
something successful in the app is not testing the app — and this is what makes a suite that "only runs when
remembered" also unpleasant to run.

Options:

- **(b) transactional harness** — `BEGIN` / `ROLLBACK` around each suite, using the `DATABASE_URL` that
  `migrate.mjs` already parses. Cheapest real fix; covers the ~20 DB-only suites in the cheap tier.
- **(a) a second Supabase project** as `TEST_DATABASE_URL`. Cleanest, but a second dataset has to be kept
  alive, and the model-calling suites would still talk to real providers.
- **(c) status quo + more careful seeding** — what exists today; keeps the risk and keeps needing the rule.

**Recommend (b) first.** **Effort** ~1 day · **Risk** medium · **Value** the difference between a test suite you
can run casually and one you must be careful with.

## 6. God files

`feed.ts` 3009 (1979 code / 615 comment lines) · `claude-tools.ts` 2859 (2597 code — one `switch` plus every
tool schema in the app) · `coach.ts` 1317 · `memory.ts` 1289 · `day.ts` 1028 · `StatsPanel.tsx` 872 with **14
comment lines**, the least-documented large file in the repo.

`claude-tools.ts` is the mechanical win: split per tool family (items, day, goals, lists, calendar, memory),
keeping **one** exported registry — because the tool log, the claim checker and `executeTool` all key off that
same list, and drift between them is precisely what the verification net exists to catch. Split the file, not
the registry.
**Effort** ~half a day · **Risk** low-medium (it is the busiest module in the app) · **Value** readability of the
file that most needs it.

## 7. The base schema is not in the repo

Nothing in `supabase/migrations/` creates `items`, or its original `items_type_check`. I found that constraint
by reading `pg_constraint` after `0043` added a second one beside it — the same trap that would have let the
`idea` type return the next time anyone rebuilds from the original schema. Migrations here are diffs against a
schema that lives nowhere.

**Fix:** commit a schema baseline (`supabase db pull`, or `pg_dump --schema-only` of the live database) as the
reference the migrations diff against.
**Effort** ~30 min · **Risk** none · **Value** removes a whole class of "where did that constraint come from".
**Do this first.**

---

## What I would NOT refactor

- **The per-domain lib layout** (`goals`, `habits`, `lists`, `loops`, `commitments`, `reflection`, `registers`)
  is coherent: one concept per module, and each has an owner.
- **[`dates.ts`](src/lib/dates.ts:1)** (fan-in 11) is a healthy single authority — it is exactly why today's
  due-date bug was a one-file fix instead of a hunt.
- **The test suites' content.** They assert intent, not wording — *"a claim with no call behind it is caught"*,
  *"an earlier day passed by luck"*. Where they run is the problem; what they check is good.
- **The comments.** 615 comment lines in `feed.ts`, 202 in `feed-sources.ts`, and a header in
  `claims.ts` explaining which user sentence caused each rule. That is why a review like this is possible at
  all; a refactor that strips them would cost more than it saves.

## Recommended order

1. **Commit the schema baseline** — 30 minutes, removes the invisible-constraint class of surprise.
2. **`src/lib/llm.ts`** — a real inconsistency (suggestions ignores the provider switch), trivial to fix.
3. **`src/lib/voice.ts`** — kills today's complaint in all thirteen prompts instead of just the chat one.
4. **Test isolation for the cheap tier** — the largest risk reduction available.
5. **`claude-tools.ts` split** and **`repo/items.ts`** — as opportunistic work, next time a feature touches them.
