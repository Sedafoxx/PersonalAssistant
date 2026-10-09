-- A STREAK THAT COUNTS WEEKS, NOT ONLY DAYS.
--
-- His request, 2026-10-07: "dieses regelmäßig Sportmachen, das sollte eigentlich eine Wochenstreak
-- sein und keine Tagesstreak … ich will es nur mindestens einmal die Woche Sport machen. … Und auch
-- quasi Freunde treffen, habe ich nur einmal die Woche dieses Ziel. Diese zwei Sachen müssen in
-- Wochenstreaks umgewandelt werden."
--
-- Until now a streak was day-based with a DAILY amount (`habit_target`, migration 0036): the counter
-- could say "1 per day", never "at least once a week", so a weekly goal kept counting DAYS per week.
-- This adds the missing dimension — the PERIOD — so the target and the streak are read per day or per
-- week. It is orthogonal to `kind`: a goal can be a weekly habit, a weekly tree+streak, etc.
--
-- Backfill is a no-op on purpose: every existing goal is `'day'`, which is exactly how it has been
-- counting all along. Additive + idempotent: safe to re-run.
alter table goals
  add column if not exists habit_period text not null default 'day';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'goals_habit_period_check') then
    alter table goals add constraint goals_habit_period_check check (habit_period in ('day', 'week'));
  end if;
end $$;
