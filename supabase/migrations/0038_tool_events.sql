-- Every tool call the assistant makes, recorded — so "I did X" can be checked against what
-- actually happened.
--
-- THE COMPLAINT THIS ANSWERS, in the user's words (2026-09-26):
--   "Und wieder behauptest du irgendwas, was nicht passiert ist. Idee für die nächste Coding
--    Session, dass diese Events, die da getriggert werden, dass die geloggt werden irgendwo,
--    damit man besser debuggen kann. Weil es kann ja nicht sein, dass du irgendwelche Tools
--    vorgibst zu callen und die dann nicht gecallt werden."
--
-- He is right, and until now the question was UNANSWERABLE: a call that failed, a call that was
-- never made, and a call that succeeded all left the same trace in the app — none. Two of the
-- incidents from those days are explained only by reading the code: add_to_list reported success
-- without reading anything back, and a failed write killed the whole turn instead of returning a
-- result to the model.
--
-- A row is written for EVERY call: the ones that reached the database, the ones refused before the
-- query (a made-up id), and the ones that threw. That is the point — the ABSENCE of a row is
-- information too, and it is the only way to tell "it was never called" from "it was called and
-- failed".
--
-- Additive and idempotent.

create table if not exists tool_events (
  id              uuid primary key default gen_random_uuid(),
  -- Nullable: the Alexa skill and any script call the same tools with no conversation.
  conversation_id uuid,
  -- One id per user message, so "what did the last turn actually do" is a single query.
  turn_id         uuid,
  name            text not null,
  -- The arguments EXACTLY as the model sent them. Kept whole, because half the value is seeing
  -- the wrong id the model made up.
  args            jsonb,
  ok              boolean not null,
  -- The plain-language message the model was given instead (and, when there was one, the raw error
  -- underneath it) — so a failure can be read without opening a log file.
  error           text,
  result_chars    integer,
  duration_ms     integer,
  created_at      timestamptz not null default now()
);

comment on table tool_events is
  'One row per tool call: what was asked for, whether it worked, and why not. Read in the app under Stats.';

create index if not exists tool_events_created_idx on tool_events (created_at desc);
create index if not exists tool_events_turn_idx on tool_events (turn_id);
