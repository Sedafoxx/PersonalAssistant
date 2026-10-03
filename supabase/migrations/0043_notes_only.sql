-- 0043 — ONE CAPTURE TYPE: notes.
--
-- His words, 2026-10-03: "merge notes and ideas into just notes. i dont need to distinguish those 2."
--
-- The app had three item types (todo, note, idea) and the distinction between the last two never paid
-- for itself. The guidance for each overlapped — "information, references, or things to remember" vs
-- "brainstorming or creative thoughts" — so every captured thought cost him a decision with no
-- consequence behind it. The data agrees: 39 ideas, 1 note.
--
-- This moves the rows, then makes the merge TRUE OF THE TABLE rather than only of the code: without
-- the constraint below, a stale client, a replayed request or a hand-written insert could put 'idea'
-- back and nothing would notice until it showed up as an item with no colour and no filter button.
--
-- Nothing is deleted and no row loses anything: 'idea' becomes 'note'; title, content, tags, links,
-- day placement and timestamps are untouched. `updated_at` is deliberately NOT bumped — that column
-- means "he edited this", and a schema migration silently restamping 39 rows would turn a type change
-- into 39 fake edits.
--
-- The constraint is added only when no other type exists (checked, not assumed), so an unexpected
-- legacy value produces a warning naming the count instead of a failed migration.

update items
   set type = 'note'
 where type = 'idea';

do $$
declare
  stragglers integer;
begin
  select count(*) into stragglers from items where type not in ('todo', 'note');

  if stragglers = 0 then
    if not exists (select 1 from pg_constraint where conname = 'items_type_todo_or_note') then
      alter table items
        add constraint items_type_todo_or_note check (type in ('todo', 'note'));
    end if;
    raise notice '0043: items.type is now constrained to (todo, note)';
  else
    raise warning '0043: % item row(s) still have a type outside (todo, note) — constraint NOT added, look at them', stragglers;
  end if;
end $$;
