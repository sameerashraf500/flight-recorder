# Flight Recorder — project guide for Claude

Open-source observability tool for AI agents. It records every step of an agent run
(LLM calls, tool calls), shows cost, latency and errors, and scores each run with an
LLM-as-judge.

- **Target users:** AI automation agencies and freelancers who build agents for clients.
- **Goal:** a deployed, working MVP in 2 days (project started 2026-12-12).
- **User's machine:** Windows. Project root is this folder. Git is installed.

## Stack (do not change without asking the user)

- **Web app + API:** Next.js (App Router, TypeScript strict), Tailwind, shadcn/ui, Recharts
- **Database:** Postgres on Supabase (free tier), Drizzle ORM with the `postgres` (postgres-js)
  driver. `DATABASE_URL` is the Supabase transaction pooler URL (port 6543), so the
  client uses `prepare: false`. (Switched from Neon on 2026-12-12 at the user's request;
  note the free tier pauses a project after 7 days without activity.)
- **SDK:** Python package in `/sdk` (httpx), published later to PyPI
- **LLM judge:** pluggable provider via env `JUDGE_PROVIDER` (`groq` default, `gemini` and
  `anthropic` optional). Groq uses its OpenAI-compatible endpoint with `GROQ_API_KEY`.
- **Deploy:** Vercel, connected to a GitHub repo

## MVP scope (only these)

1. Python SDK with `init()` and `@trace` decorator, nested spans, background batching
2. `POST /api/ingest` with API key auth, saves runs + spans, computes token cost
3. Runs list page (status, duration, cost, eval score)
4. Run detail page with waterfall trace timeline + span side panel
5. LLM-as-judge eval per run (score 1-10 + reason)
6. Overview dashboard (totals + cost and latency charts)
7. A demo agent that sends real traces

**Out of scope for now:** run replay, alerts, failure clustering, JS SDK, billing, full auth.

## Data model (three tables)

- **projects**(id, name, api_key_hash, created_at)
- **runs**(id, project_id, name, status, started_at, ended_at, total_tokens, cost_usd,
  eval_score, eval_reason)
- **spans**(id, run_id, parent_id, kind [`llm` | `tool` | `step`], name, input jsonb,
  output jsonb, tokens_in, tokens_out, cost_usd, error, started_at, ended_at)

## Ingest API contract (`POST /api/ingest`)

- Header `Authorization: Bearer <api key>`; the server hashes the key and looks up the project.
- Body `{ "runs": [...], "spans": [...] }` (max 500 runs, 2000 spans, 1 MB). Snake_case fields.
- run: `id` (uuid, made by SDK), `name`, `status` (`running|success|error`), `started_at`,
  `ended_at?` (ISO 8601 with timezone).
- span: `id`, `run_id`, `parent_id?`, `kind` (`llm|tool|step`), `name`, `model?` (only for
  cost, not stored), `input?`, `output?`, `tokens_in?`, `tokens_out?`, `error?`,
  `started_at`, `ended_at?`.
- Upsert by id: send a run at start, send it again at end. A span's run must be in the
  same batch or already saved. Cost comes from `web/lib/pricing.ts`; run totals are
  recomputed from its spans.
- Responses: 200 `{ok, runs, spans}`, 400 `{error, details}`, 401, 413, 500.
- Test: `web/scripts/sample-run-start.json` then `sample-run-end.json` with `curl.exe`.

## How we work

- Work in small steps. After each step: run it, test it, fix errors, then `git commit`
  with a clear message.
- Whenever the user must do something themselves (create an account, get an API key,
  log in, click something in a website, paste a secret into `.env`): STOP and tell them
  exactly what to do, step by step, in simple **Roman Urdu**. Then wait for them to say
  "done".
- Never ask the user to paste secrets into chat. Tell them which variable name to put in
  `.env` and they add it themselves. Keep `.env.example` up to date with empty values.
- Never commit `.env`. Never force-push. Ask before deleting files.
- After each step, briefly explain in Roman Urdu what was built, so the user learns and
  can explain it in interviews.

## Coding guidelines (from andrej-karpathy-skills)

Source: https://github.com/multica-ai/andrej-karpathy-skills — bias toward caution over
speed; for trivial tasks use judgment.

1. **Think before coding.** State assumptions. If there are multiple interpretations or
   something is unclear, say so and ask instead of picking silently. Push back if a
   simpler approach exists.
2. **Simplicity first.** Minimum code that solves the problem. No speculative features,
   no single-use abstractions, no unrequested configurability, no error handling for
   impossible cases. If 200 lines could be 50, rewrite it.
3. **Surgical changes.** Touch only what the task needs. Don't reformat or refactor
   adjacent code; match existing style. Remove only the orphans your own change created;
   mention other dead code instead of deleting it.
4. **Goal-driven execution.** Turn each task into a verifiable goal (a test, a command,
   a page that loads) and loop until it is verified. For multi-step work, state a short
   plan: `step → verify: check`.

## Status log

- 2026-12-12: Repo initialized (CLAUDE.md, .gitignore, .env.example). Node v24, Python
  3.11, Git 2.53 confirmed on the user's machine.
- 2026-12-12: Next.js 16 app scaffolded in `/web` with shadcn/ui (button, card, table,
  badge, sheet). Lint + build pass. `gh` CLI is not installed.
  - C: drive was full (0 MB free). For npm, set per command:
    `$env:npm_config_cache='D:\npm-cache'; $env:TEMP='D:\tmp'; $env:TMP='D:\tmp'`.
- 2026-12-12: GitHub repo https://github.com/sameerashraf500/flight-recorder (push via
  Git Credential Manager works). Vercel deploys `main` automatically (root dir `web`):
  https://web-ruby-rho-52.vercel.app
- 2026-12-12: Database on Supabase. Migration `0000` applied (3 tables, indexes, FKs) and
  seed created project "demo". `DATABASE_URL` is set in `web/.env.local` and in Vercel.
  The demo API key is in root `.env` as `FLIGHT_RECORDER_API_KEY` (only its hash is in
  the DB). Scripts in /web: `db:generate`, `db:migrate`, `db:seed`.
- 2026-12-12: `POST /api/ingest` done and tested locally (401/400/413/200, upsert, cost
  rollup). The DB holds one sample run (id `11111111-...`) with 3 spans for UI work.
  C: drive still full: write long command output to `D:\tmp` files.
- 2026-12-12: Python SDK in `/sdk` (package `flightrecorder`): `init`, `@trace`,
  `record_llm`, `flush`, `shutdown`; background batching thread; 10 pytest tests pass.
  Venv: `sdk\.venv` (install with `$env:PIP_CACHE_DIR='D:\pip-cache'`). Smoke-tested
  against the live Vercel API (run "sdk-smoke-test: order status" in the DB).
  SDK reads `FLIGHT_RECORDER_API_KEY` / `FLIGHT_RECORDER_ENDPOINT` from the environment
  (it does not load `.env` itself).
- 2026-12-12: Demo agent in `/demo` (research assistant: mock `web_search` tool + Groq
  `openai/gpt-oss-20b`). `sdk\.venv\Scripts\python demo\run_many.py` runs 15 questions,
  3 fail on purpose (tool timeout, empty search). Loads root `.env` (`GROQ_API_KEY`);
  `FLIGHT_RECORDER_ENDPOINT` defaults to localhost:3000. Ran locally: 15 runs saved.
  Start the dev server with `$env:TEMP='D:\tmp'` (C: full); the first ingest after start
  can exceed the SDK's 5s timeout but still saves.
- 2026-12-13: Runs list page `/runs` (server component, latest 100 runs, `<Suspense>` +
  `connection()` because `cacheComponents` is on). Home links to it. Fixed the Geist font
  (`--font-sans` pointed at itself).
  If `npm run build` crashes in PowerShell (`npm.ps1` NullReference), run it via `cmd /c`.
- 2026-12-13: Run detail page `/runs/[id]`: run facts, waterfall (spans in tree order,
  bars by kind, red on error) and a Sheet side panel with timing, tokens, cost, error,
  input/output JSON. Client part in `app/runs/[id]/waterfall.tsx`; badges shared in
  `components/run-badges.tsx`. Invalid or unknown ids give 404.
- 2026-12-13: LLM judge in `web/lib/judge.ts` (Groq `openai/gpt-oss-120b`, JSON
  `{score, reason}`, retries on 429). Ingest calls it with `after()` for runs that arrive
  finished and unscored. `npm run eval:backfill` scores old runs. Only `JUDGE_PROVIDER=groq`
  is implemented (gemini/anthropic log an error). `GROQ_API_KEY` + `JUDGE_PROVIDER` are in
  `web/.env.local`; Vercel needs them too. Tested locally: 32 runs scored (errors ~2/10).
