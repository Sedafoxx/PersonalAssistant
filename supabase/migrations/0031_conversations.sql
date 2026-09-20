-- Conversations (2026-09-20): a conversation is a real object, not a side effect of
-- which browser you were holding.
--
-- THE BUG THIS FIXES. Chat history was already stored server-side, but its ADDRESS was
-- not: `chat_messages.client_id` is a random id the browser keeps in localStorage
-- (pa:clientId), so every device was a different conversation — 946 rows spread over 14
-- ids, six of them from switching devices — and the UI had no way to find a thread it had
-- not started itself. Memory (facts) travelled because it is keyed by topic/key; the
-- conversation did not.
--
-- So: `conversations` owns identity, `chat_messages.conversation_id` is the link, and the
-- rows that already exist are grouped back into the threads they actually belonged to.
--
-- `client_id` STAYS and is still written, for two reasons: it is provenance ("this thread
-- started on that browser"), and the legacy readers (suggestions, the commitment capture
-- check) read across it. It is no longer used for addressing anything.
--
-- Additive + idempotent: safe to re-run, and the data migration refuses to run twice.

create table if not exists conversations (
  id               uuid primary key default gen_random_uuid(),
  -- Nullable on purpose: a conversation created before its first message has no honest
  -- title yet, and inventing one is worse than showing "New conversation".
  title            text,
  -- Which browser/device started it. Provenance only — never an address.
  origin_client_id text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- The sidebar is "newest activity first", so that is the index.
create index if not exists conversations_updated_idx on conversations (updated_at desc);

alter table chat_messages
  add column if not exists conversation_id uuid references conversations(id) on delete set null;

-- `on delete set null`, not cascade: the transcript is the audit trail for what the
-- assistant said. Losing a conversation row must never take the messages with it — that
-- is exactly how 14 memory rows died earlier today.
create index if not exists chat_messages_conversation_idx
  on chat_messages (conversation_id, created_at);

-- --- grouping the existing rows ---------------------------------------------
-- The thread a historical row belonged to, derived from its client_id:
--   "<id>:coach" and "<id>" are ONE conversation (the old coach persona was a thread
--     prefix, not a separate conversation, and the app already merged them when reading)
--   NULL rows are the pre-0007 history, which had no id at all
--   test/probe ids (live-search-test, deploy-smoke-1, live-mem-*) are grouped into one
--     "tests" conversation so they are not stranded, and do not fill the sidebar
create or replace function chat_thread_key(cid text) returns text
language sql immutable as $$
  select case
    when cid is null then '(none)'
    when cid ~* 'test|smoke|live-mem|_probe' then '(tests)'
    else regexp_replace(cid, ':coach$', '')
  end
$$;

do $$
declare
  thread record;
  conv_id uuid;
  first_user text;
begin
  -- Refuse to run twice: the migration keyed on "conversation_id is null" would otherwise
  -- swallow any future row that legitimately arrives without a conversation.
  if exists (select 1 from chat_messages where conversation_id is not null) then
    raise notice 'conversations: already migrated, nothing to do';
    return;
  end if;
  if not exists (select 1 from chat_messages) then
    return;
  end if;

  for thread in
    select
      chat_thread_key(client_id) as key,
      min(created_at) as started_at,
      max(created_at) as last_at
    from chat_messages
    group by 1
    order by 2
  loop
    -- Title from the first thing the USER said. A conversation titled after the
    -- assistant's greeting would make every entry in the sidebar look the same.
    select left(content, 60)
      into first_user
      from chat_messages
     where chat_thread_key(client_id) = thread.key
       and role = 'user'
       and content <> ''
     order by created_at
     limit 1;

    insert into conversations (title, origin_client_id, created_at, updated_at)
    values (
      coalesce(nullif(first_user, ''), 'Recovered history'),
      case when thread.key in ('(none)', '(tests)') then null else thread.key end,
      thread.started_at,
      thread.last_at
    )
    returning id into conv_id;

    update chat_messages
       set conversation_id = conv_id
     where conversation_id is null
       and chat_thread_key(client_id) = thread.key;

    raise notice 'conversations: % (%), % rows',
      coalesce(nullif(first_user, ''), 'Recovered history'),
      thread.key,
      (select count(*) from chat_messages where conversation_id = conv_id);
  end loop;
end $$;
