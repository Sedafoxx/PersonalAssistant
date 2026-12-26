# PersonalAssistant

Personal AI assistant project.

## Working on this repo (agents)

Read **`AGENT_STYLE.md`** before your first edit — a review of one long session with the rules that follow
from it, and the two tools that do most of the work:

- `npm run patch plans/patch.json [--apply]` — an all-or-nothing patch: if one block does not match, **nothing**
  is written, and it prints the closest lines in the file instead of making you guess.
- `npm run ship [-- --deploy]` — `tsc`, the cheap tier, the eval (only if the behaviour hash moved), the guard,
  and optionally the deploy, with one summary at the end.

**Topic docs** (one file per subject, written for the next agent):

- **`docs/TRAINING.md`** — his training state (63 kg, chest press 50 kg × 9 × 3, e1RM ≈ 64–65 kg), the realistic
  12-month projection, the 3×/week plan on HIS four machines, and the rules for how Nova stores gym numbers
  (memory key `chest_press` in topic `Sport`, `kind="state"`, never pinned, one ledger day per session).
- **`docs/PI_LIGHT.md`** — Raspberry Pi → Bluetooth → EGLO Connect.z lamps.
- **`docs/HOST_CODING_AGENT.md`** — hosting the coding-agent worker for free.

## Alexa (Echo Dot) voice control

An Alexa skill backend lives in this repo so an Echo Dot can talk to the same
assistant brain the web app uses — lists, todos, calendar, goals.

- Say: _"Alexa, tell personal assistant to add milk to my grocery list"_
- All intents/sample utterances live in `skill-package/` (no Alexa console
  editing needed).
- Full setup + the 3 manual steps (Vercel deploy, Amazon login, enable) are in
  **`ALEXA_SETUP.md`**.
- Local test without an Echo: `npm run ask:smoke`

## LLM provider (OpenAI → DeepSeek)

The assistant brain in `src/lib/chat.ts` is provider-agnostic. It calls any
**OpenAI-compatible** chat endpoint based on three env vars:

| Env var | To use DeepSeek |
|---|---|
| `LLM_BASE_URL` | `https://api.deepseek.com` |
| `LLM_API_KEY` | your DeepSeek API key (from platform.deepseek.com) |
| `LLM_MODEL` | `deepseek-chat` |

Defaults (if unset): OpenAI (`https://api.openai.com/v1`, `gpt-4o`, key from
`OPENAI_API_KEY`). Set these in `.env.local` for local dev and in the Vercel
project's environment variables, then redeploy.

Notes:
- Use **`deepseek-chat`** (V3), not `deepseek-reasoner` (R1) — R1 does not
  support the function/tool calling this assistant relies on.
- **Embeddings** (`src/lib/embeddings.ts`) and **voice transcription**
  (`src/app/api/transcribe/route.ts`) stay on OpenAI — DeepSeek offers no
  embedding or speech-to-text API, and the pgvector column is sized for
  `text-embedding-3-small` (1536 dims).

## Web search, file upload & conversation memory

- **Web search** — the assistant can call `search_web` (Tavily) and `fetch_url`
  (read a page) for current/live info. Set `TAVILY_API_KEY` (free tier at
  tavily.com) in `.env.local` and in Vercel. Without a key it replies
  "web search is not configured".
- **File upload** — the 📎 button in the chat attaches a file. Plain-text files
  (txt/md/csv/json/code) are read client-side; **PDF/DOCX** are parsed
  server-side at `/api/upload` (via `pdf-parse` + `mammoth`). The file's text is
  fed to the model as context.
- **Conversation memory** — each browser keeps a persistent `client_id`
  (localStorage). Chat history is stored per client in `chat_messages`, and the
  last ~40 turns are loaded with every request, so the assistant remembers the
  conversation across page reloads. Migration `0007_conversation_memory.sql`
  adds the `client_id` column (`npm run migrate`).

## Coding agent (chat → it builds code)

Your assistant can act as a coding agent: read/edit files, run commands, and
commit/push to git. Because Vercel is serverless (no filesystem/shell), the
actual work runs in a small local **worker** where the repo lives — your
Codespace or laptop.

- `npm run agent` starts the worker ([`scripts/coding-agent-server.mjs`](scripts/coding-agent-server.mjs))
  on `127.0.0.1:8787`, protected by `CODING_AGENT_TOKEN`.
- The assistant's `code_*` tools (`code_read_file`, `code_write_file`,
  `code_list_dir`, `code_run_command`, `code_git`) talk to it via
  `CODING_AGENT_URL`.
- Chat with the assistant in the app **running locally / in the Codespace** and
  ask it to build or change something — it edits files, verifies, and commits.

Env (in `.env.local`, same machine as the worker):
- `CODING_AGENT_URL=http://127.0.0.1:8787`
- `CODING_AGENT_TOKEN=<any secret>`

Test: `npm run agent` in one terminal, `npm run agent:test` in another.

Security: the worker can run arbitrary commands and edit files on the machine
it runs on — only run it on machines you trust, and keep the token secret. On
the deployed Vercel app (no worker), the tools simply report they're unavailable.
