import { llmClient, LLM_MODEL, LIGHT_REASONING } from "./llm";
import { createServiceClient } from "./supabase";
import { getJournalEntries } from "./journal";
import { getGoals } from "./goals";
import { getItems } from "./db";
import { getRecentChat } from "./chat-log";

// This was its own lazy client on OPENAI_API_KEY alone, with no baseURL and a hardcoded "gpt-4o" at the
// call site — the one module that did not follow the LLM_* switch (found in the 2026-10-03 refactor
// review). Generating feature suggestions is a text call like the others, so it goes through the shared
// client now, which is still lazy for the reason the removed comment gave: never construct at module load.
const openai = llmClient;

export type SuggestionStatus = "new" | "building" | "done" | "dismissed";
export type SuggestionCategory =
  | "feature"
  | "ux"
  | "workflow"
  | "automation"
  | "content";

const SUGGESTION_COLS =
  "id,title,category,rationale,evidence,acceptance,effort,priority,area,status,created_at,updated_at";

export type SuggestionEffort = "small" | "medium" | "large";
export type SuggestionPriority = "low" | "medium" | "high";

export interface Suggestion {
  id: string;
  title: string;
  category: SuggestionCategory;
  rationale: string | null;
  evidence: string | null;
  acceptance: string | null; // how we'll know it's done
  effort: string | null; // small | medium | large
  priority: string | null; // low | medium | high
  area: string | null; // chat | journal | coach | items | calendar | notifications | other
  status: SuggestionStatus;
  created_at: string;
  updated_at: string;
}

export async function getSuggestions(
  status?: SuggestionStatus
): Promise<Suggestion[]> {
  const db = createServiceClient();
  let q = db.from("suggestions").select(SUGGESTION_COLS);
  if (status) q = q.eq("status", status);
  q = q.order("created_at", { ascending: false });
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as Suggestion[];
}

export async function updateSuggestionStatus(
  id: string,
  status: SuggestionStatus
): Promise<Suggestion> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("suggestions")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(SUGGESTION_COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`No suggestion found with id "${id}"`);
  return data as Suggestion;
}

// --- context building ------------------------------------------------------

// Compact, token-bounded digest of how the user has been using the app.
async function buildUsageDigest(): Promise<string> {
  const [entries, items, goals, chat] = await Promise.all([
    getJournalEntries(30),
    getItems({}),
    getGoals(),
    getRecentChat(40).catch(() => []),
  ]);

  const parts: string[] = [];

  // Journal: mood + topics + summary capture recurring themes.
  if (entries.length) {
    const lines = entries
      .slice(0, 25)
      .map(
        (e) =>
          `- [${e.mood ?? "?"}] ${e.summary ?? e.raw_text.slice(0, 120)}` +
          (e.topics?.length ? ` (topics: ${e.topics.join(", ")})` : "")
      );
    parts.push(`## Journal entries (${entries.length} total, recent first)\n${lines.join("\n")}`);
  }

  // Items: counts by type/status + a sample, plus stale active todos. Two types since 2026-10-03 —
  // notes and ideas were merged at his request, so counting them apart would report a distinction the
  // app no longer has (and would show "idea: 0" forever, since the rows were migrated).
  if (items.length) {
    const byType = (t: string) => items.filter((i) => i.type === t);
    const counts = ["todo", "note"]
      .map((t) => `${t}: ${byType(t).length}`)
      .join(", ");
    const doneTodos = items.filter((i) => i.type === "todo" && i.status === "done").length;
    const now = Date.now();
    const staleTodos = items
      .filter(
        (i) =>
          i.type === "todo" &&
          i.status === "active" &&
          now - new Date(i.created_at).getTime() > 14 * 864e5
      )
      .slice(0, 10)
      .map((i) => `- ${i.title}`);
    const sample = items.slice(0, 20).map((i) => `- [${i.type}/${i.status}] ${i.title}`);
    parts.push(
      `## Items (${counts}; ${doneTodos} todos completed)\n${sample.join("\n")}` +
        (staleTodos.length
          ? `\n\nStale active todos (>14d, never completed):\n${staleTodos.join("\n")}`
          : "")
    );
  }

  // Goals: progress + status reveal what's stalling.
  if (goals.length) {
    const lines = goals.map(
      (g) =>
        `- ${g.title} — ${g.progress}${g.target ? `/${g.target}` : ""} [${g.status}]`
    );
    parts.push(`## Goals\n${lines.join("\n")}`);
  }

  // Chat: where the user reaches for the assistant, and where it may fall short.
  if (chat.length) {
    const lines = chat
      .slice(-30)
      .map((m) => `${m.role === "user" ? "U" : "A"}: ${m.content.slice(0, 160)}`);
    parts.push(`## Recent chat\n${lines.join("\n")}`);
  }

  return parts.join("\n\n") || "No usage data yet.";
}

// --- generation ------------------------------------------------------------

const SYSTEM = `You are a product analyst + tech lead improving a single-user personal-assistant web app (chat to capture todos/notes/ideas, a journal with mood/XP gamification, goals, a proactive life coach, a day planner, push reminders, voice input, Google Calendar).

Given the user's real usage data, write CLEAR, ACTIONABLE CHANGE REQUESTS a coding agent can implement directly. Ground every request in an observed pattern — not generic product advice. Each request must be specific enough to implement without further clarification.

Return ONLY JSON: {"suggestions":[{"title","category","rationale","evidence","acceptance","effort","priority","area"}]}
- "title": short imperative headline (e.g. "Auto-create todos from journal mentions").
- "category": one of feature | ux | workflow | automation | content.
- "rationale": one or two sentences on why it helps this user.
- "evidence": the specific data pattern that prompted it (quote/paraphrase the signal).
- "acceptance": 1-3 bullet-style criteria ("- ...; - ...") describing exactly how we'll know it's done.
- "effort": small | medium | large.
- "priority": low | medium | high.
- "area": chat | journal | coach | items | calendar | notifications | other.

WHAT THIS APP ALREADY HAS — authoritative. A request for any of these is a bug in your output, not a new idea:
- Chat with tools: create/update/delete todos, notes, calendar events; voice input; file upload; every tool call is logged and visible to the user under Stats ("What I actually did").
- Day planning: a Today view, time blocks, leftover triage (carry/reschedule/drop), and a todo for every habit streak.
- Goals: milestones AND habit streaks (counted days, targets, evidence from tasks/journal/reflection), progress recomputed from evidence.
- Feed: interests derived from his own goals/memory/journal, daily ranked picks, a scrollable pool at the same bar, an in-app reader, and Done / Not-for-me feedback that teaches the ranker.
- Memory: living facts with topics, supersession instead of accumulation, retrieval by intent, staleness labels, and a "What I remember" panel where he can correct it.
- Journal + evening reflection with mood, XP/level and daily wins; commitments ledger; open loops/threads; shopping lists.
- Push notifications: morning brief, evening reflection nudge, WEEKLY GOAL REVIEW, due-item reminders, stale-memory check, and a backup alarm.
- Google Calendar read/write; deadlines with countdowns; a nightly review that writes observations; an Alexa skill; a daily cloud backup with restore.
- Money is a SEPARATE offline workspace (finances/), not part of this web app — in-app banking is genuinely not built.

Rules:
- Propose 3-6 requests. Quality over quantity. If data is thin, propose fewer.
- Be concrete and buildable, not vague ("improve UX" is bad; "show a mood-trend sparkline above the journal" is good).
- Each request must be self-contained: a developer could implement it from the title + rationale + acceptance alone.
- NEVER propose a capability from the list above as if it were missing. When the evidence points at something that already exists, propose a CHANGE to it (a better default, a missing case, a screen that hides it) — and say so in the rationale.
- Do NOT repeat or lightly reword any suggestion in the "Already suggested" list.`;

interface RawSuggestion {
  title?: string;
  category?: string;
  rationale?: string;
  evidence?: string;
  acceptance?: string;
  effort?: string;
  priority?: string;
  area?: string;
}

const CATEGORIES: SuggestionCategory[] = [
  "feature",
  "ux",
  "workflow",
  "automation",
  "content",
];

// Analyze usage, propose new suggestions, store the non-duplicate ones.
// Returns the suggestions actually inserted.
export async function generateSuggestions(): Promise<Suggestion[]> {
  const digest = await buildUsageDigest();

  // Dedup context: titles of every suggestion still on the board (not dismissed/done).
  const existing = await getSuggestions();
  const open = existing.filter(
    (s) => s.status === "new" || s.status === "building"
  );
  const existingTitles = new Set(open.map((s) => s.title.toLowerCase().trim()));
  const alreadyBlock = open.length
    ? `\n\nAlready suggested (do not repeat):\n${open.map((s) => `- ${s.title}`).join("\n")}`
    : "";

  const res = await openai().chat.completions.create({
    model: LLM_MODEL,
    ...LIGHT_REASONING,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `# Usage data\n\n${digest}${alreadyBlock}` },
    ],
  });

  const raw = res.choices[0].message.content ?? "{}";
  let parsed: { suggestions?: RawSuggestion[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const EFFORTS = ["small", "medium", "large"];
  const PRIORITIES = ["low", "medium", "high"];
  const AREAS = ["chat", "journal", "coach", "items", "calendar", "notifications", "other"];
  const rows = (parsed.suggestions ?? [])
    .map((s) => ({
      title: (s.title ?? "").trim(),
      category: (CATEGORIES.includes(s.category as SuggestionCategory)
        ? s.category
        : "feature") as SuggestionCategory,
      rationale: (s.rationale ?? "").trim() || null,
      evidence: (s.evidence ?? "").trim() || null,
      acceptance: (s.acceptance ?? "").trim() || null,
      effort: EFFORTS.includes(String(s.effort)) ? String(s.effort) : null,
      priority: PRIORITIES.includes(String(s.priority)) ? String(s.priority) : null,
      area: AREAS.includes(String(s.area)) ? String(s.area) : null,
    }))
    .filter(
      (s) => s.title.length > 0 && !existingTitles.has(s.title.toLowerCase())
    );

  if (rows.length === 0) return [];

  const db = createServiceClient();
  const { data, error } = await db
    .from("suggestions")
    .insert(rows)
    .select(SUGGESTION_COLS);
  if (error) throw new Error(error.message);
  return (data ?? []) as Suggestion[];
}
