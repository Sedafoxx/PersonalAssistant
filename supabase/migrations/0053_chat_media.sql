-- PICTURES IN THE CHAT (2026-11-23). His words: "when i send an image it is converted to text i think. i want
-- this to happen in the background while the user sees the image as an image in the chat."
--
-- Until now the upload produced TEXT and that text was the message, so the picture never existed anywhere: his
-- bubble showed "[Picture: …]" and a transcript of the image, and after a reload even that was all there was.
--
-- THE SPLIT THIS INTRODUCES:
--   · `media` on the message row is what the SCREEN uses — name, mime, storage path and the vision model's
--     reading of it. The bubble renders the picture and his own words; the reading stays invisible.
--   · THE MODEL still receives the reading, exactly as it used to: `chat/route.ts` turns `media` back into the
--     "[Picture: …] this is what it saw" block when it builds the history. One source of truth, two audiences.
--
-- WHY A BUCKET AND NOT A data: URL IN THE COLUMN: a phone photo is hundreds of kB; base64 in `chat_messages`
-- would be paid for on every history load and on every context rebuild. The bucket holds the bytes once and a
-- path is 60 characters.
--
-- The reading is stored WITH the picture on purpose: re-reading an image to answer "what was on that poster?"
-- would cost a vision call per turn, and a single edited file on a phone would change history retroactively.

alter table chat_messages add column if not exists media jsonb;

comment on column chat_messages.media is
  'A picture or file attached to this turn: {path, mime, name, description}. The description is what the model '
  'sees; the screen shows the image itself (path → /api/media/<path>).';

-- A private bucket. The app uploads with the service role and reads through /api/media/<path>, which sits behind
-- the login like everything else — a public bucket would make every photo he ever sent reachable by URL alone.
insert into storage.buckets (id, name, public)
values ('chat-media', 'chat-media', false)
on conflict (id) do nothing;
