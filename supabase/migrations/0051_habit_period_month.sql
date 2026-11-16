-- A STREAK THAT COUNTS MONTHS (2026-11-16).
--
-- His request: "ich will im today tab meine tages, wochen und monatsstreaks als so duolingo flammen sehen …
-- und bau bitte eine monatsstreak ein, ich hab da eine streak namens 'mit gleichgesinnten connecten', also wo ich
-- auf eine messe oder vortrag gehe z.B."
--
-- Until now the period was a two-value switch (`day`, `week`, migration 0045): the target and the streak were read
-- per day or per week, and "monthly" existed only as a CADENCE on the goal (a label, not a counter). A monthly
-- streak needs the counter, so 'month' becomes a third period — the same dimension, one value wider.
--
-- Additive and idempotent: the constraint is dropped and re-added, existing rows keep their value ('day'/'week' are
-- still valid), so this is safe to re-run.

alter table goals drop constraint if exists goals_habit_period_check;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'goals_habit_period_check') then
    alter table goals add constraint goals_habit_period_check
      check (habit_period in ('day', 'week', 'month'));
  end if;
end $$;

-- "Mit Gleichgesinnten connecten" becomes what he means by it: ONE outing per month counts, and the streak counts
-- MONTHS. It was `kind='tree'` with `cadence='monthly'`, i.e. a milestone tree that happened to say "monthly" —
-- the flame grid would have shown it as a project, not a streak.
--
-- `habit_target = 1` because one fair or talk is the whole month. The old `progress` (1) is a stored counter and
-- the ledger is the truth (see lib/habits.ts): if the history was never recorded as evidence, the streak starts at
-- 0 today and that is honest — a streak nobody wrote down cannot be counted.
update goals
   set kind = 'habit',
       habit_period = 'month',
       habit_target = 1,
       status = 'active'
 where lower(title) like '%gleichgesinnten%';
