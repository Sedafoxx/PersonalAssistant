-- When an item was last CHOSEN as one of the day's picks.
--
-- `surfaced_day` says which day an item was picked FOR, and buildShortlist() has always written
-- it — but it says nothing about WHICH ranking run put it there. That only became load-bearing on
-- 2026-09-24, when the Feed tab started reading the day back instead of re-ranking it on every
-- open: several runs in one day (the refresh cron, a manual refresh, a top-up, the test suite)
-- each stamp six items, so "today's six" is only well defined as the newest six STAMPS. Measured
-- live the same evening: the read-back returned 24 items and 519 minutes against a 45-minute
-- budget, because every stamp the day had ever received counted as a pick.
--
-- updated_at cannot carry this: every other writer on this table moves it. This column is written
-- by the pick itself and by nothing else.
--
-- Additive and idempotent. Rows stamped BEFORE this migration keep picked_at NULL and are
-- deliberately not backfilled — they were picked for their day, but by an unknown run, so the
-- first read after deploying re-ranks once and writes a real stamp.

alter table if exists public.feed_items
  add column if not exists picked_at timestamptz;

comment on column public.feed_items.picked_at is
  'When this item was last chosen as one of the day''s picks (written by the ranking run only).';

-- The read-back is "the newest picks for this day", which is exactly this index.
create index if not exists feed_items_picked_idx
  on public.feed_items (surfaced_day, picked_at desc);
