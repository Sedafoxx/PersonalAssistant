-- HABIT GOALS and the evidence ledger behind their streaks.
--
-- THE BUG THIS FIXES, measured on 2026-09-22: a goal's `progress` advanced through exactly
-- two channels — a journal entry the journal AI judged to advance it, or its milestones. The
-- evening reflection is written to `daily_reflections`, which is neither, so the goal
-- "Tägliche Abend-Reflexion" showed a counter that could NEVER move, however many
-- reflections were completed (8 in 14 days), while the real streak lived in a different
-- computation. His words: "es gibt halt grad eine tote Journal streak bei 0. die soll weg"
-- and, on what should count instead: "every source should be tracked".
--
-- So two things change:
--   1. A goal can be a HABIT (`kind = 'habit'`): a counter for something you do repeatedly,
--      where a milestone tree is meaningless. `habit_sources` lists which kinds of evidence
--      count for it.
--   2. Evidence becomes a LEDGER rather than a number. Every event that shows the habit
--      happened is one row, so the streak is COMPUTED from what actually occurred and can
--      never drift from it — the same reason the memory store supersedes instead of
--      counting.
--
-- WHY A LEDGER AND NOT A COUNTER: the old design could not answer "which journal entry
-- advanced this goal?" — `incrementGoalProgress` added 1 and forgot the source, so nothing
-- could be re-derived, audited or undone. One row per event also makes a replayed write
-- harmless: the unique index means an event can be recorded twice without counting twice.
--
-- Additive + idempotent: safe to re-run. The backfill refuses to run twice.

-- --- 1. the goal type --------------------------------------------------------
alter table goals
  add column if not exists kind text not null default 'tree';
alter table goals
  add column if not exists habit_sources text[] not null default array['task','journal']::text[];

do $$
begin
  -- Checked in the database rather than trusted to callers. `kind` decides whether progress
  -- is counted or derived, so a typo would silently pick the wrong reader.
  if not exists (select 1 from pg_constraint where conname = 'goals_kind_check') then
    alter table goals add constraint goals_kind_check check (kind in ('tree', 'habit'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'goals_habit_sources_check') then
    alter table goals add constraint goals_habit_sources_check
      check (habit_sources <@ array['task','journal','reflection','checkin','manual']::text[]);
  end if;
end $$;

-- --- 2. the evidence ledger --------------------------------------------------
create table if not exists goal_evidence (
  id         uuid primary key default gen_random_uuid(),
  goal_id    uuid not null references goals(id) on delete cascade,
  -- The day the habit happened for, as the user lives it (logicalDay, not UTC midnight).
  day        date not null,
  -- Which kind of event proves it. `task` = a done todo linked to the goal, `journal` = an
  -- entry the journal AI attributed to it, `reflection` = the evening reflection completed
  -- (for the reflection habit), `checkin` = the morning check-in, `manual` = a tap.
  source     text not null check (source in ('task','journal','reflection','checkin','manual')),
  -- The row that proves it (item id, journal entry id, reflection id, day string for a tap).
  -- NOT NULL on purpose: an event without a source row cannot be audited or undone, and the
  -- uniqueness below needs something to be unique about.
  source_ref text not null,
  created_at timestamptz not null default now()
);

-- One event, one row. This is what makes recording idempotent: a retried write, a re-run of
-- a backfill, or a task ticked twice all collapse into the same evidence.
create unique index if not exists goal_evidence_event
  on goal_evidence (goal_id, source, source_ref);

-- The streak reads "this goal's days, newest first" and nothing else.
create index if not exists goal_evidence_goal_day_idx
  on goal_evidence (goal_id, day desc);

-- --- 3. classify what already exists -----------------------------------------
-- Deliberately minimal, and deliberately NOT automatic. Whether a goal is a habit or a tree
-- is a judgement about the goal, not something to infer from whether a cadence happens to be
-- set: his idea is that the app should ASK when a goal is created, and for existing goals
-- this marks only the one that is unambiguously a daily habit.
update goals
   set kind = 'habit',
       habit_sources = array['task','journal']::text[]
 where title = 'Morgens Sport machen'
   and kind = 'tree';

-- --- 4. backfill the evidence ledger from what already proves the habit -------
-- Tasks are the one source that was already linked (items.goal_id), so their history is
-- recoverable exactly. Journal evidence is NOT: the old write path added a number and stored
-- no link, so which entry advanced which goal is unrecoverable — that history starts now,
-- and the number that was counted stays on `goals.progress` untouched.
--
-- The day is `planned_for` when the task was planned, else the UTC date of the completion.
-- For a task finished in the small hours that can land on the previous day; the BACKFILL
-- accepts that (it is history), while the live writer uses logicalDay() and does not.
do $$
declare
  inserted integer;
begin
  if exists (select 1 from goal_evidence) then
    raise notice 'goal_evidence: already backfilled, nothing to do';
    return;
  end if;

  insert into goal_evidence (goal_id, day, source, source_ref)
  select i.goal_id,
         coalesce(i.planned_for, (i.updated_at)::date),
         'task',
         i.id::text
    from items i
   where i.type = 'todo'
     and i.status = 'done'
     and i.goal_id is not null
     and i.planned_for is not null
  on conflict do nothing;

  get diagnostics inserted = row_count;
  raise notice 'goal_evidence: backfilled % task evidence row(s)', inserted;
end $$;
