-- THE AFFIRMATIONS GET THEIR OWN HOME (2026-10-20).
--
-- Until today the sentences lived as lines in a note called "Affirmationen", and the whole feature — the block at
-- the top of Today, the home-screen widget, the 08:00 lock-screen notification — READ THAT NOTE.
--
-- On 2026-10-20 the note was deleted. Nothing else broke, and everything broke: the block rendered nothing, the
-- widget showed nothing, the lock screen would have posted nothing, because the code refuses to invent a sentence.
-- His own reaction when he understood the design: "es soll natürlich im hintergrund passieren. als ob ich eine
-- affirmationsnote haben will für etwas was im backend passieren sollte."
--
-- So: a table. Not an item, not a note, nothing he can see or delete by accident — and one that the assistant can
-- write to (`add_affirmation`) and that the widget, the lock screen and the Today block all read through the same
-- function they already called.
--
-- WHY `created_at` IS SET EXPLICITLY IN THE SEED: the widget and the lock screen pin their sentence by POSITION
-- (`/api/widget/affirmation?line=2`), and the app on his phone already asks for line 2. Deterministic timestamps
-- make "line 2" mean the same thing today and after any future insert.
create table if not exists affirmations (
    id         uuid        primary key default gen_random_uuid(),
    text       text        not null check (length(btrim(text)) > 0),
    created_at timestamptz not null default now(),
    -- Retire rather than delete: a sentence he stops using is still a sentence he wrote.
    archived   boolean     not null default false
);

create index if not exists affirmations_live_idx
    on affirmations (created_at)
    where archived = false;

-- HIS SENTENCES, RECOVERED RATHER THAN INVENTED.
--
-- The first three are the lines the note held — read out of the database on 2026-10-19 by
-- `scripts/_probe-affirmation-endpoint.ts` (3 lines, in this order) and confirmed through the live endpoint, which
-- returned the second one for `&line=2`. The fourth came in through `add_affirmation` on 2026-10-20 at 05:04
-- local, recorded in `tool_events` with exactly this text.
--
-- Order matters: line 2 is "Ich muss nicht gefallen, um zu genügen." — the sentence he named in the request, and
-- what the installed app is pinned to.
insert into affirmations (text, created_at)
select v.text, v.created_at
from (
    values
        ('Ich baue Dinge, nicht nur ich verwalte sie.',                                  timestamptz '2026-10-09 08:00:00+02'),
        ('Ich muss nicht gefallen, um zu genügen.',                                      timestamptz '2026-10-09 08:00:01+02'),
        ('Ich baue jeden Tag ein kleines Stück weiter, statt alles auf einmal zu wollen.', timestamptz '2026-10-09 08:00:02+02'),
        ('Was heute klein aussieht, ist das Fundament von morgen.',                      timestamptz '2026-10-20 05:04:22+02')
) as v(text, created_at)
where not exists (
    select 1 from affirmations a where lower(btrim(a.text)) = lower(btrim(v.text))
);
