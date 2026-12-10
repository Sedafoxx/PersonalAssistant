-- WHAT HAPPENED, NOT JUST THAT IT COUNTED (2026-12-05).
--
-- His complaint, from the gym thread: "kannst du in den chats nachschauen was wir am chest tag letzte woche gemacht
-- haben? wir haben fix min 4 übungen gemacht" — and Nova: "ich kann die Chats selbst nicht durchsuchen … die vierte
-- fehlt bei mir."
--
-- The ledger knew the DATES (goal_evidence) and the memory knew some CONTENT (free-text facts), but the two were never
-- connected: nothing could hold "on 2026-11-24 I did chest press 3×12 @ 17,5 kg, shoulder press 3×12 @ 12,5 kg, reverse
-- fly and a fourth I have forgotten". So the details of a day had nowhere to live, and the answer to a question about a
-- day had to be reconstructed from chat history that the assistant cannot read.
--
-- `note` is that place: one short line per day, in his words, next to the evidence that the day counted. It is
-- deliberately on the EVIDENCE row and not on the goal: the same goal has hundreds of days, each with its own content.

alter table goal_evidence add column if not exists note text;

comment on column goal_evidence.note is
  'What he said he did on that day, verbatim and short (habits.ts recordEvidence, log_streak_day). NULL for evidence that came from a ticked task, where the task title is the note.';
