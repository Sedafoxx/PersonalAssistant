-- AFFIRMATIONS THAT FIT THE DAY (his report, 2026-12-08): "the affirmation is always the same. do you see that? can you
-- fix that? I want an affirmation matching my morning intention. also i want some kind of weekly affirmation matching my
-- weekly reflection and intention on sundays. this affirmation or maybe qualitative goals rather is displayed in the
-- today tab above the weekly todos."
--
-- The pool (`affirmations`, migration 0050) stays his: ten sentences he wrote, rotating by a hash of the day. What it
-- cannot do is MATCH anything — half of the pool is about the same thing (self-image), and a hash knows nothing about
-- his intention. So two small, dated tables sit beside it:
--
--   · day_affirmations — ONE line per day, written by Nova from that day's intention, stored so the day is stable and
--     the widget/lock screen show the same sentence all day. `author` keeps it honest: the sentence is hers, and the
--     block says so. `intention_ref` is the sentence it was written from, so a wrong line can be traced.
--   · week_goals — 1-3 qualitative lines per ISO week (Monday as the key), written after the Sunday reflection, shown
--     above the week list on Today. No checkboxes on purpose: these are a direction, not more tasks.
--
-- Nothing is invented when there is nothing to build on: no intention that day → no row (the pool rotates as before).

create table if not exists day_affirmations (
  day date primary key,
  text text not null,
  -- 'nova' = written from his intention; 'dimi' = he edited it by hand.
  author text not null default 'nova',
  -- The intention sentence it was written from (impact or focus), kept for exactly one reason: a wrong line must be
  -- traceable to the words it came from.
  intention_ref text,
  created_at timestamptz not null default now()
);

create table if not exists week_goals (
  week_start date primary key,
  lines text[] not null,
  author text not null default 'nova',
  -- Which day's reflection the lines were written after (Sunday, normally).
  source_day date,
  created_at timestamptz not null default now(),
  constraint week_goals_lines check (array_length(lines, 1) between 1 and 3)
);

comment on table day_affirmations is
  'One affirmation per day, written by Nova from that day''s intention. Absent = nothing to build on; the rotating pool is the fallback.';
comment on table week_goals is
  '1-3 qualitative lines per week, written after the Sunday reflection and shown above the week list on Today.';
