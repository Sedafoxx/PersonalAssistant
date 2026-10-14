-- JOBS: the work that does not have to happen inside his waiting time (his ask, 2026-10-14).
--
-- HIS WORDS: "sometimes i need to wait as a user. is there a way to do parallel processing? where like
-- something is running in the background and i as user get a quick response? like imagine Nova has an
-- assistant that does things for her and gets back to me once she told her assistant what to do."
--
-- WHY A TABLE AND NOT A BACKGROUND FUNCTION: measured on this plan, a Vercel cron may only run ONCE A DAY
-- ("Hobby accounts are limited to daily cron jobs"), so nothing on the server can drive a worker by itself.
-- The work therefore has to be PULLED by something that pokes it — the open tab, the phone, or the morning
-- and evening runs — and that means the queue must be durable, claimable exactly once, and survivable by a
-- worker that dies mid-job.
--
-- THE THREE RULES THAT MAKE A QUEUE TRUSTWORTHY, and none of them is optional:
--
--   1. A CLAIM IS ATOMIC. Two pokers must never run the same job: `for update skip locked` inside one
--      transaction, so the second caller simply takes the next row (or nothing) instead of racing.
--   2. A DEAD WORKER'S JOB COMES BACK. A serverless function can be killed mid-flight (that is what the
--      timeout in /api/chat did), so a claim is a LEASE with an expiry. An expired lease is reclaimed at the
--      start of the next claim — a job that vanished silently is the failure mode nobody notices.
--   3. RETRIES ARE COUNTED, NOT INFINITE. `attempts` is incremented at claim time; the runner gives up at a
--      cap and records the error, so a job that cannot succeed stops costing money and says why.
create table if not exists jobs (
  id              uuid primary key default gen_random_uuid(),
  -- What kind of work: the key into JOB_RUNNERS (src/lib/job-runners.ts). An unknown kind FAILS rather than
  -- being ignored, so a typo is a visible error and not a job that sits in the queue for ever.
  kind            text not null,
  payload         jsonb not null default '{}'::jsonb,
  status          text not null default 'queued',   -- queued | running | done | failed
  attempts        int not null default 0,
  -- When the current claim expires. Null while queued; set at claim time.
  lease_until     timestamptz,
  result          text,
  error           text,
  -- WHERE THE ANSWER BELONGS. The job posts its result into this conversation, which is what makes the
  -- "assistant" metaphor literal: she says "ich kümmere mich", and the answer arrives in the same thread.
  conversation_id uuid,
  -- Who asked for it: "chat" | "phone" | "morning" | "evening". Provenance for the one question that
  -- matters when something runs unexpectedly ("where did this come from?").
  requested_by    text,
  -- The completion push went out. Idempotent delivery, the same rule as reminders: one job, one buzz.
  notified_at     timestamptz,
  created_at      timestamptz not null default now(),
  started_at      timestamptz,
  finished_at     timestamptz
);

-- The claim query: oldest queued first.
create index if not exists jobs_queued_idx on jobs (created_at) where status = 'queued';
-- The reclaim sweep: expired leases.
create index if not exists jobs_lease_idx on jobs (lease_until) where status = 'running';
-- The client's question: "is anything of mine still running?"
create index if not exists jobs_conversation_idx on jobs (conversation_id, created_at desc);

-- CLAIM ONE JOB. Returns zero rows when there is nothing to do, which is the normal case and must be cheap.
create or replace function claim_job(lease_minutes int default 10)
returns setof jobs
language plpgsql
as $$
declare
  claimed_id uuid;
begin
  -- 2 (above): a worker that died mid-job left status='running' with an expired lease. Put it back in line
  -- BEFORE claiming, so a killed function cannot strand its work. attempts is already counted, so a job
  -- that kills its worker every time still runs out of attempts instead of looping for ever.
  update jobs
     set status = 'queued', lease_until = null
   where status = 'running'
     and lease_until is not null
     and lease_until < now();

  -- 1 (above): exactly one, oldest first, and skip whatever another caller holds right now.
  select id into claimed_id
    from jobs
   where status = 'queued'
   order by created_at
   for update skip locked
   limit 1;

  if claimed_id is null then
    return;
  end if;

  update jobs
     set status       = 'running',
         attempts     = attempts + 1,
         started_at   = now(),
         lease_until  = now() + make_interval(mins => lease_minutes),
         error        = null
   where id = claimed_id;

  return query select * from jobs where id = claimed_id;
end;
$$;

comment on table jobs is
  'Work pulled by a poker (open tab, phone, morning/evening run), claimed atomically with a lease, and answered into a conversation.';
comment on function claim_job(int) is
  'Reclaims expired leases, then claims the oldest queued job atomically. Zero rows = nothing to do.';
