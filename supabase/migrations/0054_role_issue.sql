-- THE WEEKLY ISSUE (2026-12-13). His ask: "ich dachte eher an ein schön designten feed, also so wie als wär
-- ich auf einer Website … das ist quasi meine Zeitschrift … ich scrolle die Beiträge durch und manche sind kurz
-- und manche haben bilder … Sonntag abend, und der Radar soll schauen was in den letzten 7 Tagen passiert ist".
--
-- ONE ROW PER WEEK, NOT ONE ROW PER ARTICLE. A magazine is finished: it has a cover line, a lead story, two or
-- three short pieces and an end. Modelling that as "articles with a week tag" would let the app keep adding to
-- last week's issue — which is exactly the feed behaviour he is replacing. So the issue is written ONCE and
-- then it is history; a later re-run replaces the whole row rather than appending to it.
--
-- `role_news` STAYS THE RAW MATERIAL. The daily radar writes ~3 items a day; the issue groups and edits them.
-- Keeping them apart is what makes "did the issue miss something the radar had?" answerable, and it means the
-- Sunday run does not have to re-search the internet for stories the week already found.
--
-- `body` and `sources` are JSONB rather than tables because nothing ever queries into them: the UI reads one
-- issue whole, and a schema for paragraphs would be four joins for a page that is rendered in one loop.

create table if not exists role_issue (
  week_start date primary key,
  title text not null,
  dek text,
  lead jsonb not null,
  sections jsonb not null default '[]'::jsonb,
  closing text,
  greeting text,
  sources jsonb not null default '[]'::jsonb,
  item_count integer not null default 0,
  created_at timestamptz not null default now()
);

comment on column role_issue.lead is
  '{"headline","dek","body","url","outlet","published_at","image","sources":[…]}: the one story that gets the top.';
comment on column role_issue.sections is
  '[{"name","items":[{"headline","body","url","outlet","published_at"}]}] — short pieces, grouped by ressort.';
comment on column role_issue.greeting is
  'One or two sentences from Nova about HIM that week. NULL when nothing in the data supported one — never invented.';
comment on column role_issue.item_count is
  'How many radar items the issue was built from, so a thin week is visible after the fact instead of being felt.';

create index if not exists role_issue_week_idx on role_issue (week_start desc);
