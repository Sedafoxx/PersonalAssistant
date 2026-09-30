-- 0039: a REGISTER is a memory slot that is kept CURRENT, not accumulated.
--
-- THE COMPLAINT, in his words (2026-09-30), after the same conversation four times in one week:
--   "so ein 'Agentic Memory System' muss sich dynamisch anpassen. Weil so was wie Kühlschrank ist
--    einfach ein dynamischer Eintrag, der überschrieben werden muss. Und auch quasi meine Hobbys oder
--    meine Beziehung oder so, das kann ja nicht laufend wachsen. Das wird ja irgendwann mal auch vom
--    Kontext viel zu viel. Das heißt, wir müssen hin und wieder mal den Kontext compacten."
-- And twice in the same week, which is the operative rule:
--   "wenn ich dann sag, linsen sind alle, dann sind sie halt alle. bis dahin stehts im register."
--
-- Until now every fact was an EVENT: a new value superseded the old one, the old one stayed in the
-- table forever, and the only way to know the current state of the fridge was to reason about which
-- of four overlapping pantry facts was newest. That is why he had to dictate his fridge twice in one
-- evening ("ich hab dir eigentlich mal meine Sachen im Kühlschrank aufgezählt ..."), and why he was
-- offered chickpeas five days after telling us there were none.
--
-- A register is the missing type: ONE live slot per thing, whose VALUE is the current contents, which
-- is injected into every turn instead of being retrieved by luck, which is edited item by item
-- ("Linsen sind alle" removes one line), and which is never read as history.
--
-- Additive + idempotent: safe to re-run.

-- The kind column was constrained to three values when facts were only ever events. A register is a
-- fourth kind of truth, and it needs to be nameable — an unnamed label is one the app can only
-- display wrongly.
alter table memory_facts drop constraint if exists memory_facts_kind_check;
alter table memory_facts add constraint memory_facts_kind_check
  check (kind in ('durable', 'state', 'derived', 'register'));

-- "Every register, right now" is asked on EVERY turn, so it must not be a scan of the fact table.
create index if not exists memory_facts_register_idx
  on memory_facts (key) where status = 'active' and kind = 'register';

-- The compaction ledger.
--
-- The periodic pass is allowed to merge slots and retire what is no longer true, and he is entitled
-- to see exactly what it did rather than to trust that it was careful. Every run records what it
-- read, kept, merged and retired, and the reasons — the same promise the janitor pass already makes
-- in memory-consolidate.ts ("dropping is expected and is REPORTED with a reason"), kept in the
-- database so a run can be judged after the fact instead of only in a terminal nobody saved.
--
-- retired = the row was superseded by a newer truth. Nothing is deleted: the old rows stay readable,
-- they simply stop being active. Compaction decides what is CURRENT, never what exists.
create table if not exists memory_compaction_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  scope text not null default 'all',
  read_count int not null default 0,
  kept int not null default 0,
  merged int not null default 0,
  retired int not null default 0,
  details jsonb,
  error text
);

create index if not exists memory_compaction_runs_started_idx
  on memory_compaction_runs (started_at desc);
