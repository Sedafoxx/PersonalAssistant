-- A habit can be proven by a CHECKLIST item, not only by a task or a journal entry.
--
-- WHY THIS IS NEEDED (2026-09-22, from the app as it actually is now): the journal and
-- reflection tabs are gone — both happen in the conversation. The evening reflection is saved
-- by the chat tool `save_reflection` into `daily_reflections`, and it carries the checklist
-- ("Journaled today", "Moved my body", "Drank enough water", …). That checklist is the most
-- honest evidence for several habits: on a morning you did not create a workout task but told
-- the reflection you moved your body, the habit HAPPENED and the streak must not break.
--
-- So a habit goal may name the checklist item that proves it. Evidence then has three live
-- sources for the same habit, and the streak is the union of them:
--   habit_sources = {task, journal}   → a done task linked to the goal, or a journal entry
--   habit_sources = {reflection}      → the reflection was completed for that day
--   habit_checklist = 'move'          → the "Moved my body" item was ticked that evening
--
-- One day, one point, however many sources confirm it — that is the ledger's job, not a rule
-- anyone has to remember.
--
-- Additive + idempotent: safe to re-run.

alter table goals
  add column if not exists habit_checklist text;

-- The source vocabulary grows by one: 'checklist'. The constraint from 0032 is replaced, not
-- edited — an applied migration is a historical record, and 0032 already ran.
alter table goal_evidence drop constraint if exists goal_evidence_source_check;
alter table goal_evidence add constraint goal_evidence_source_check
  check (source in ('task', 'journal', 'reflection', 'checkin', 'manual', 'checklist'));

-- The checklist ids are the ones the reflection uses (see DEFAULT_CHECKLIST in
-- lib/reflection.ts). Checked in the database because a typo here would silently stop a
-- streak from ever registering — the same class of silent failure this whole feature fixes.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'goals_habit_checklist_check') then
    alter table goals add constraint goals_habit_checklist_check
      check (
        habit_checklist is null
        or habit_checklist in ('journal', 'plan', 'screens', 'move', 'water', 'gratitude')
      );
  end if;
end $$;

-- Classify the one habit that is unambiguous today, and let it be proven either way: a workout
-- task (it has ten of them) or the "Moved my body" checklist item.
update goals
   set habit_checklist = 'move'
 where title = 'Morgens Sport machen'
   and kind = 'habit'
   and habit_checklist is null;

-- Backfill the checklist evidence that already exists: every completed reflection whose
-- "move" item is ticked proves the sport habit for that day. Without this the streak would
-- start counting from today and look broken for no reason.
do $$
declare
  inserted integer;
begin
  insert into goal_evidence (goal_id, day, source, source_ref)
  select g.id,
         r.day,
         'checklist',
         r.id::text
    from goals g
    join daily_reflections r
      on r.completed = true
     and exists (
           select 1
             from jsonb_array_elements(r.checklist) item
            where item->>'id' = g.habit_checklist
              and (item->>'done')::boolean = true
         )
   where g.kind = 'habit'
     and g.habit_checklist is not null
  on conflict do nothing;

  get diagnostics inserted = row_count;
  raise notice 'goal_evidence: backfilled % checklist evidence row(s)', inserted;
end $$;
