// CLOSE THE STALE NOTES — the ones whose work is already in the app.
//
// He asked for this on 2026-10-03 after the notes review: the board was claiming finished work is open, and
// this app has already written down why that is harmful ("an open list of ideas that are already built is
// not a backlog, it is a document that lies about the state of the app" — scripts/resolve-suggestion.ts).
//
// THE RULES THIS SCRIPT FOLLOWS, all of them learned from this repo's own history:
//   1. Match by EXACT title and type='note' — never a pattern, so a neighbouring row cannot be caught.
//      If a title matches zero rows or more than one, stop and say so rather than guessing.
//   2. Never delete. The row keeps its title, its content and its tags; it gains a dated closure block that
//      names WHY, and its status leaves the board (archived = put away, which is what these are — a note is
//      not a task, so "done" would claim he completed something he merely captured).
//   3. CLOSING MUST NOT DROP AN OPEN WISH. Three of these notes carry one live request inside otherwise
//      shipped work; those sentences are extracted into their own notes FIRST (with provenance), then the
//      original is closed.
//   4. Every write is read back afterwards, and the whole run prints what it changed, so this is auditable
//      rather than trusted.
//
// The driver is wrapped in main() because this repo is CJS: package.json has no "type": "module", so tsx
// transpiles to CJS and top-level await is rejected. Every .ts script here follows that shape.
//
// Run: node --env-file=.env.local --import tsx scripts/close-stale-notes.ts

import { createServiceClient } from "../src/lib/supabase";
import { createItem } from "../src/lib/db";

const DAY = "2026-10-03";

interface Closure {
  title: string;
  /** Why it leaves the board — the evidence, not an opinion. */
  reason: string;
}

const CLOSURES: Closure[] = [
  {
    title: "To-Do-System überarbeiten: fällige To-dos ohne planned_for fehlen im Today-Tab",
    reason:
      "UMGESETZT am 2026-10-03 (f6bed17). Die Ursache war nicht planned_for, sondern der Vergleich: due_date ist ein timestamptz und wurde als String mit einem Datum verglichen, also war \"2026-10-03T12:00:00+00:00\" <= \"2026-10-03\" FALSCH — die Sicherheitsnetz-Regel hat noch nie gegriffen, für kein einziges fälliges Item. Jetzt löst dueDay() beide Formen auf den lokalen Tag auf (Netz + Sortierung in day.ts, TodayPanel-Hervorhebung, ItemDetail), und der Fall ist mit Assertions gepinnt (npm run due:test).",
  },
  {
    title: "Memory compacten: Fakten überschreiben statt stapeln, Topics neu zuschneiden",
    reason:
      "UMGESETZT. Überschreiben statt stapeln ist die Mechanik von memory_facts: status superseded/pending_removal plus superseded_by als FK — ein Fakt wird abgelöst, nicht angehäuft. Dazu die Verdichtung: src/lib/memory-compact.ts, die Tabelle memory_compaction_runs (jeder Lauf wird protokolliert) und npm run memory:compact; Topics werden über memory-consolidate/merge-memory-slots neu zugeschnitten. Der Vorräte-Fall ist zusätzlich als Register gelöst (registers.ts), damit 'Kichererbsen' nie wieder als aktuell gelesen wird.",
  },
  {
    title: "Living User Memory: Assistant ordnet, rephrasiert & pflegt Einträge selbst",
    reason:
      "GRÖSSTENTEILS UMGESETZT — und der eigene STATUS-Abschnitt in dieser Notiz ('im Code geprueft am 2026-09-17') ist inzwischen falsch: Commitments-Ledger FEHLT → existiert (commitments + lib/commitments.ts + log_commitment); Nightly Review FEHLT → existiert (memory_reviews + lib/review.ts + Cron); Open Loops TEILWEISE → existiert als eigener Datensatz mit Zustand (open_loops + lib/loops.ts). Auch das Küchen-Inventar-Beispiel ist gebaut (Register). Die noch offene Design-Frage (Schutzregeln fürs Überschreiben/Löschen) wurde vor dem Schließen als eigene Notiz extrahiert.",
  },
  {
    title: "Some goals should just be streak counters",
    reason:
      "UMGESETZT. goals.kind kennt \"habit\" neben \"tree\", Ziele lassen sich umstellen, Streaks werden aus Evidenz gerechnet und kennen Mengen (0036_streak_amounts: 'eine Seite vs. 20 Seiten'), Habit-Todos landen automatisch im Tag. Der noch offene Rest — der tote Journal-Streak bei 0 — wurde vor dem Schließen als eigene Notiz extrahiert.",
  },
  {
    title: "Proactive Life Coach Mode (self-enhancing assistant)",
    reason:
      "UMGESETZT in der Substanz. Die eigene NEXT ACTION dieser Notiz ('a single morning/evening check-in that reads today's goals, asks 1-2 questions, logs mood, and proposes one next action') läuft: Coach-Check-ins (coach_checkins), Morgen-Brief und Abend-Reflexion, Tagesplan mit Blöcken, Mood-Tracking, Habit-Streaks, Memory und echte Trigger per Benachrichtigung. Was fehlt, ist nicht der Coach, sondern das Gedächtnis seiner Vorschläge — vor dem Schließen als eigene Notiz extrahiert.",
  },
  {
    title: "Adaptive self-organizing journal AI",
    reason:
      "UMGESETZT. Die KEY-UPGRADE-Liste dieser Notiz ist im Code: Einträge werden kategorisiert und angereichert (journal.ts ENRICH_SYSTEM), Erinnerungen an Personen/Situationen entstehen daraus (journal_memories), neue Kategorien legt das System selbst an (journal_categories.is_auto, ENRICH_SYSTEM.suggested_new_category), Einträge werden an Ziele gebunden, und Mood/Topics fließen in Stats und Feed.",
  },
  {
    title: "Debug mode: let the assistant read/apply code changes in my VS Code",
    reason:
      "UMGESETZT als lokale Brücke: src/lib/coding-agent.ts, scripts/coding-agent-server.mjs, npm run agent, abgesichert durch npm run agent:test. Der zweite Teil der Notiz (Kalender-Zugriff erweitern) ist ebenfalls da: Termine lesen, anlegen, verschieben, löschen, mit Konfliktprüfung. Voraussetzung bleibt, dass der lokale Prozess läuft — die Brücke ist bewusst kein Server-Feature.",
  },
];

interface Extraction {
  title: string;
  content: string;
  tags: string[];
}

// The open wishes found inside the notes being closed. Quoted from his own text, with provenance named, so
// the new note is traceable to the sentence it came from rather than looking like a fresh idea of mine.
const EXTRACTIONS: Extraction[] = [
  {
    title: "Memory: Schutzregeln fürs Überschreiben und Löschen festlegen",
    tags: ["memory", "feature", "app"],
    content:
      "Offene Design-Frage aus der geschlossenen Notiz \"Living User Memory\" — das Feature existiert, die Regel fehlt.\n\nWortlaut: \"OFFENE DESIGN-FRAGEN 2. Autonomie-Grad: Wie viel darf der Assistant beim Überschreiben vs. Löschen selbst tun? Braucht Schutzregeln.\"\n\nBraucht eine Entscheidung, keinen Code: dass Nova Fakten still überschreibt, ist gebaut (superseded_by). Offen ist, ob sie auch löschen oder auf 'pending_removal' setzen darf, ohne zu fragen — memory_facts kennt den Zustand, aber nichts löst ihn aus.\n\nExtrahiert vom Coding-Agent am 2026-10-03 aus der Notiz oben, damit deren Schließung diese offene Frage nicht mitnimmt.",
  },
  {
    title: "Coach-Loop schließen: Suggestion-Outcome-Store",
    tags: ["assistant", "coach", "feature", "app"],
    content:
      "Offener Rest der Coach-Vision: der Coach schlägt vor und plant, aber nirgends steht, was er vorgeschlagen hat und ob es passiert ist.\n\nWortlaut: \"FEEDBACK LOOP store: capture 'this worked / this didn't' to refine.\" Und: \"3. USER does it & reports back / marks done 4. ASSISTANT reflects on outcome, adjusts the plan, proposes the next action\" — Schritt 4 hat heute nur den Chat als Gedächtnis.\n\nGenau dieser geschlossene Kreis ist es, was die Notiz 'coaching' nennt statt 'to-do store'. Vorhanden ist fast alles (goals, milestones, habits, check-ins, Plan); es fehlt die Zeile 'vorgeschlagen am X, Ergebnis Y'.\n\nExtrahiert vom Coding-Agent am 2026-10-03 aus 'Proactive Life Coach Mode'.",
  },
  {
    title: "Toten Journal-Streak bei 0 entfernen",
    tags: ["app", "habits", "stats"],
    content:
      "Offener Rest: der Journal-Streak, der bei 0 herumsteht und nichts aussagt, soll weg.\n\nWortlaut: \"inkl. 'remove journal streak' — der tote Journal-Streak bei 0 soll weg\".\n\nIm Code geprüft am 2026-10-03: getReflectionStreak() existiert weiterhin und wird in Stats und in der Abend-Narration gezeigt (scripts/archive-reflection-goal.ts hat nur das zweite ZIEL dafür archiviert, nicht den Streak). Die Frage ist konkret: soll ein 0-Streak überhaupt angezeigt werden, oder erst ab dem ersten Tag?\n\nExtrahiert vom Coding-Agent am 2026-10-03 aus 'Some goals should just be streak counters'.",
  },
];

const db = createServiceClient();

async function closeOne({ title, reason }: Closure): Promise<boolean> {
  const { data, error } = await db
    .from("items")
    .select("id,type,status,content,title")
    .eq("type", "note")
    .eq("title", title);

  if (error) {
    console.log(`  x ${title}\n    read failed: ${error.message}`);
    return false;
  }
  if (!data || data.length === 0) {
    console.log(`  x NOT FOUND (no note with this exact title): ${title}`);
    return false;
  }
  if (data.length > 1) {
    console.log(`  x AMBIGUOUS (${data.length} rows) — refusing to guess: ${title}`);
    return false;
  }

  const row = data[0];

  // RE-RUN SAFETY. The match is by title + type only, so without this a second run would append the closure
  // block to an already-closed note and quietly duplicate the record — a script that corrupts its own
  // history the moment someone runs it twice. Closed is closed.
  if (row.status === "archived" && String(row.content ?? "").includes(`GESCHLOSSEN ${DAY}`)) {
    console.log(`  ·  already closed by an earlier run, left alone: ${title.slice(0, 60)}`);
    return false;
  }

  const block = `\n\n— GESCHLOSSEN ${DAY} (Coding-Agent): ${reason}`;
  const { error: writeError } = await db
    .from("items")
    .update({
      status: "archived",
      content: `${row.content ?? ""}${block}`,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (writeError) {
    console.log(`  x write failed: ${writeError.message}`);
    return false;
  }

  // The verification is the point: a write that is not read back is a claim, not a change.
  const { data: after } = await db.from("items").select("status,content").eq("id", row.id).single();
  const ok = after?.status === "archived" && String(after?.content ?? "").includes(`GESCHLOSSEN ${DAY}`);
  console.log(
    `  ${ok ? "OK" : "XX"} ${ok ? "archived + reason recorded" : "WRITE DID NOT STICK"}: ${title.slice(0, 66)}`
  );
  return ok;
}

async function createIfAbsent(e: Extraction): Promise<void> {
  const { data: existing } = await db.from("items").select("id").eq("type", "note").eq("title", e.title);
  if (existing?.length) {
    console.log(`  ·  already exists, left alone: ${e.title}`);
    return;
  }
  try {
    // No cast: CreateItemInput really does declare content, priority and tags (db.ts:59), so these are
    // checked rather than hoped for. A cast would have hidden exactly the mismatch that drops a field.
    const created = await createItem({
      type: "note",
      title: e.title,
      content: e.content,
      tags: e.tags,
      priority: 3,
    });
    console.log(`  OK created: ${e.title}  (id ${String(created?.id ?? "?").slice(0, 8)})`);
  } catch (err) {
    console.log(`  XX create failed for "${e.title}": ${(err as Error).message}`);
  }
}

async function main(): Promise<void> {
  console.log(`\n=== EXTRACTING ${EXTRACTIONS.length} OPEN WISHES FIRST (so closing does not drop them) ===`);
  for (const e of EXTRACTIONS) await createIfAbsent(e);

  console.log(`\n=== CLOSING ${CLOSURES.length} STALE NOTES ===`);
  let closed = 0;
  for (const c of CLOSURES) {
    if (await closeOne(c)) closed++;
  }

  const { count: activeCount } = await db
    .from("items")
    .select("*", { count: "exact", head: true })
    .eq("type", "note")
    .eq("status", "active");
  const { count: archivedCount } = await db
    .from("items")
    .select("*", { count: "exact", head: true })
    .eq("type", "note")
    .eq("status", "archived");

  console.log(`\n=== RESULT ===`);
  console.log(`  closed: ${closed}/${CLOSURES.length}`);
  console.log(`  notes now: ${activeCount} active, ${archivedCount} archived (40 were active before this run)`);
}

main().catch((err) => {
  console.error("close-stale-notes crashed:", err);
  process.exit(1);
});
