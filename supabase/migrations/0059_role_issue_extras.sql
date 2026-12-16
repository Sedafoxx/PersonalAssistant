-- THE ISSUE GETS ROOM TO BREATHE (2026-12-16, his ask: "mach dieses magazin länger. probier ein paar mehr dinge
-- aus und soo und ich kann dir dann feedback geben was ich mehr mag und was weniger. overall ist es mir jedenfalls
-- zu kurz").
--
-- The extra editorial modules (Kurz & wichtig, Zahl der Woche, Zitat, Begriff der Woche, "Probier das") live in
-- ONE jsonb column instead of five columns: this is the part he is still giving feedback on, and a shape that can
-- lose a module without a migration is the point. NULL = an issue from before this existed (the panel simply
-- renders nothing for it).
--
-- Additive and idempotent.

alter table role_issue add column if not exists extras jsonb;

comment on column role_issue.extras is
  'Editorial extras of an issue: briefs, callout, quote, term, tryThis. Nullable — older issues have none.';
