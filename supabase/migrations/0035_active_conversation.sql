-- One conversation, on every device.
--
-- THE BUG THIS CLOSES (measured 2026-09-22): migration 0031 made the ADDRESS of a conversation
-- server-owned, but the SELECTION stayed in the browser (`localStorage["pa:conversationId"]`).
-- ChatPanel preferred that local pointer whenever the server still listed the id, so a device that
-- had last opened yesterday's thread kept opening yesterday's thread — day after day — while the
-- phone talked in today's. "The same conversation across every device" was never actually
-- implemented; what was implemented was "the same ADDRESSING SCHEME". The data showed it plainly:
-- today's 20 turns all in one conversation, and a second device still pointing at the previous day.
--
-- The fix has to be server-side, because the requirement is server-side: ONE conversation is
-- current, and every device opens it. A one-row pointer is enough for a single user, and it needs
-- no per-device state at all — which also means clearing a browser's storage can no longer strand
-- the history.
--
-- `app_state` is deliberately generic key/value rather than a column on `conversations`: a
-- "which one is current" flag does not belong to the conversation, it belongs to the app, and
-- there will be more of these. Additive and idempotent (safe to re-run).
create table if not exists app_state (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

-- Seed it with the conversation that was ACTUALLY last used, so the first load after this
-- migration lands where the user left off. Deliberately the newest by `updated_at` (which every
-- turn bumps) rather than by `created_at`, so an empty conversation created by a stale tab cannot
-- win. `do nothing` keeps this honest on a re-run: it must never overwrite a live pointer.
insert into app_state (key, value, updated_at)
select 'active_conversation', c.id, c.updated_at
from conversations c
order by c.updated_at desc
limit 1
on conflict (key) do nothing;
