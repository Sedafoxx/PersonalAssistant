-- A JOB MAY NOT BE CLAIMED BEFORE ITS TIME (2026-10-20).
--
-- The duplicate answer he saw: 22:01:47 and 22:01:58, two replies to one question, the first admitting it did not
-- know and the second asserting the opposite.
--
-- The mechanism: the chat route registers a `chat_turn` job BEFORE it calls the model (so a killed stream still
-- gets answered), and any poke — his own tab, his phone, the evening run — could claim that job WHILE the inline
-- turn was still streaming. The runner's "is there already an answer?" check looks for an ASSISTANT ROW, and at
-- that moment there is none, because the stream has not written it yet. So both paths answered.
--
-- The fix is a start time, not a cleverer check: a claimed job is now also gated on `not_before`. The route sets
-- it to +90 seconds — the stream's ceiling is 60 — so the queue can only ever answer a turn that is genuinely
-- dead. The window closes by construction instead of by racing.
--
-- It is also the honest place for the idea: "do this later" belongs on the row, not in a sleep inside a worker.
alter table jobs
    add column if not exists not_before timestamptz;

comment on column jobs.not_before is
    'Do not claim before this instant (2026-10-20). NULL = claimable now. Used by chat_turn so the queue cannot answer a turn that its own stream is still writing.';

-- The claim query filters on it, so the index follows the same shape as the status one.
create index if not exists jobs_not_before_idx
    on jobs (not_before)
    where status = 'queued';

-- THE SAME FUNCTION, WITH ONE MORE CONDITION. Replaced rather than patched in TypeScript on purpose: the claim
-- must stay ONE transaction (see the note in 0049), or two pokers arriving together both think they had the job.
create or replace function claim_job(lease_minutes int default 10)
returns setof jobs
language plpgsql
as $$
declare
  claimed_id uuid;
begin
  -- A worker that died mid-job left status='running' with an expired lease. Put it back in line BEFORE claiming,
  -- so a killed function cannot strand its work. attempts is already counted, so a job that kills its worker
  -- every time still runs out of attempts instead of looping for ever.
  update jobs
     set status = 'queued', lease_until = null
   where status = 'running'
     and lease_until is not null
     and lease_until < now();

  -- Exactly one, oldest first, skipping whatever another caller holds right now — and never one whose time has
  -- not come yet.
  select id into claimed_id
    from jobs
   where status = 'queued'
     and (not_before is null or not_before <= now())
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

comment on function claim_job(int) is
    'Reclaims expired leases, then claims the oldest queued job whose not_before has passed. Zero rows = nothing to do.';
