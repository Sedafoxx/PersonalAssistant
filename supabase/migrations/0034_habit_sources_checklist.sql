-- Widen `goals.habit_sources` to include 'checklist'.
--
-- CAUGHT BY THE TEST, not by reading: 0032 created the constraint when the source vocabulary
-- was {task, journal, reflection, checkin, manual}, and 0033 added 'checklist' only to the
-- goal_evidence constraint. So a habit declaring the checklist item that proves it was rejected
-- by the database — the feature's whole point, blocked by a list I forgot to update in both
-- places. `npm run habits:test` failed on the very first habit goal it created, which is the
-- cheapest possible moment to find it.
--
-- Additive + idempotent: safe to re-run.

alter table goals drop constraint if exists goals_habit_sources_check;
alter table goals add constraint goals_habit_sources_check
  check (
    habit_sources <@ array['task', 'journal', 'reflection', 'checklist', 'checkin', 'manual']::text[]
  );
