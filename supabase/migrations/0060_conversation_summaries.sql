-- SHORT-TERM MEMORY FOR ONE CONVERSATION (2026-12-22).
--
-- Measured that night: 776 messages in ONE conversation over 14 days, 388 user turns — and the model reads
-- only the last 12 messages (chat.ts HISTORY_FOR_MODEL). So 98 % of his turns were answered without anything
-- older than the last dozen messages in front of her; everything before that was recoverable only if it had
-- become a memory fact or a note. This table is the layer between the two: a rolling summary of the part of
-- the conversation that has fallen out of the window — the "summary buffer" pattern.
--
-- One row per conversation. `covers_until` is the created_at of the last message folded into the text, so the
-- next refresh knows which messages are new (chat_messages.created_at is the cursor; no extra ids needed).
-- `messages_covered` is for the report, not for logic.
--
-- Additive and idempotent. No foreign key on purpose: a conversation row can be deleted without a summary
-- blocking it, and an orphan summary is harmless (it is only read by conversation_id).

create table if not exists conversation_summaries (
  conversation_id uuid primary key,
  text text not null,
  covers_until timestamptz not null,
  messages_covered integer not null default 0,
  updated_at timestamptz not null default now()
);

comment on table conversation_summaries is
  'Rolling summary of the older part of one conversation (the part the model no longer sees). Short-term memory.';
