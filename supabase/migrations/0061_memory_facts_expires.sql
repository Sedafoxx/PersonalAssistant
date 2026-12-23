-- SHORT-TERM FACTS: A FACT THAT IS TRUE ONLY FOR A WHILE (2026-12-23).
--
-- The gap: the memory store had only long-term facts. Everything the extractor saw per turn went in as
-- "state" — so "workout_heute = Push-Tag", "nächstes_gerät = Schulterpresse", "geraeteverfuegbarkeit = …"
-- became permanent rows in the Sport topic, 584 active facts in all, and the topics had to be cleaned by
-- hand. Those are session scratch: true today, worthless tomorrow.
--
-- `expires_at` is that tier. NULL = long-term (every fact before this migration, and every durable rule).
-- Set = the fact is visible while the moment lasts and gone afterwards — getActiveFacts() stops returning
-- it, the prompt drops it, the nightly compaction buries it (status superseded, the row stays).
--
-- Deliberately a COLUMN and not a new kind: `kind` answers "how sure/durable is this claim", `expires_at`
-- answers "until when is it shown". A short-lived fact is still a state fact.

alter table memory_facts add column if not exists expires_at timestamptz;

create index if not exists memory_facts_expires_idx on memory_facts (expires_at) where expires_at is not null;

comment on column memory_facts.expires_at is
  'Short-term memory: the fact is shown until this instant and retired afterwards. NULL = long-term.';
