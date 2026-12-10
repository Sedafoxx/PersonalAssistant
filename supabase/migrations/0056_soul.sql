-- HER SOUL (2026-12-05). His ask: "does nova have a soul.md like you do? if not, create soul.md but do not upload
-- it to github. and have nova work on her persona."
--
-- Why a table and not a file: soul.md lives at the repo root and is GITIGNORED on his instruction, so it is NOT in
-- the deployed bundle — a file cannot be what she reads at runtime. The table is the truth she gets in her context;
-- soul.md is a local mirror she (and he) can read and diff. See lib/soul.ts and `npm run soul`.
--
-- A CLOSED SET OF FOUR SECTIONS, one row each: a soul that grows a row per insight becomes a second memory, and
-- memory already exists. These four are the ones a person can actually keep current.

create table if not exists soul (
  key text primary key,
  body text not null,
  -- Who last touched it: "nova" when she revised it in conversation, "session" when the review turn wrote it,
  -- "dimi" when he edited it by hand.
  author text not null default 'nova',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint soul_key_closed check (key in ('who', 'voice', 'law', 'growing'))
);
