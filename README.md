# Meridian — Vetic Calling Agent Dashboard

The persistence + observability layer for the [Vetic voice agent](https://github.com/tanishqd1216-source/vetic-call-analysis) — a LiveKit-based AI agent that handles outbound service-recovery calls and inbound support calls for a pet-grooming business. This repo is deliberately separate from the agent itself: the agent stays a "wrap, don't replace" text-in/audio-out process, and this is the missing piece around it — real call-history persistence, a proper dashboard, an ERP-style department/agent picker, and CRM/MCP integration management. Internally called the Vetic dashboard; branded "Meridian" only in the UI's own marketing chrome.

## Architecture

- **`backend/`** — Express 5 + TypeScript, Prisma 7 ORM, Postgres (Neon in production). Zod-validated routes, pino structured logging.
- **`frontend/`** — Next.js 16 (App Router, Turbopack), Tailwind, TypeScript. A public marketing site plus an auth-gated app shell.

## What's actually in here

| Area | Routes / pages | Notes |
|---|---|---|
| **Call observability** | `/calls-history`, `/calls-history/:callId`; `POST /api/events`, `GET /api/calls*` | Real call history ingested from the LiveKit agent's own event reporting — per-turn latency breakdown (EOU/STT/LLM-TTFT/TTS-TTFB), token counts, business fields (owner/pet/service/clinic/city). Ingestion needs a company API key; reads need a session and only return that company's calls. |
| **ERP department/agent picker** | `/erp`, `/erp/departments/:id/agents/:id/launch`; `GET /api/departments*` | Launches the agent's own webcall console (`webcall_server.py`) inside an iframe rather than reimplementing call placement. Departments and agents belong to a company. |
| **CRM / MCP integrations** | `/erp/integrations`; `GET/POST/PATCH/DELETE /api/integrations`, `GET /api/agent/integrations` | AES-256-GCM-encrypted connection config, loaded by the LiveKit agent at call start (`integrations_loader.py` in the agent repo). Admins manage connections on the Integrations page. |
| **Agent API keys** | `/erp/integrations`; `GET/POST/DELETE /api/api-keys` | Per-company machine credentials for the voice agent, sent as `X-Api-Key`. Scopes: `events:write`, `integrations:read`, `agents:read`, `simulations:run`, `calls:review` (the default five) and `agents:write` (opt-in, for publishing definitions). The plaintext is shown once at creation; only a SHA-256 is stored. Revoking takes effect immediately. |
| **Agent Studio (agent definitions)** | `/erp/agents`, `/erp/agents/:id`; `GET/PUT /api/agent/definitions/:key` (API key), `GET/POST /api/agents/:id/definition`, `POST /api/agents/:id/definition/activate`, `PATCH /api/agents/:id` (session) | The versioned JSON document the voice agent runs a call from: prompts, greeting, tools, voice, turn-taking (`agent_definition.py` in the agent repo). Versions are append-only; publishing makes the new one active and activating an earlier one is the rollback. Only admins publish or roll back. An agent is addressed by its `key` (`vetic_inbound`, `vetic_outbound`), unique per company. Nothing is published until `tools/sync_agent_definitions.py` in the agent repo is run or the API is called, and until then the agent runs the definition built into its own code. The Studio page lists every agent, shows the live definition as a form (prompt, spoken lines, tools, voice, turn-taking), lets an admin publish an edit as a new version, and rolls back from the version history. The form's field list mirrors the agent repo's format in `frontend/lib/agent-definition.ts`; a field added there must be added here too. |
| **Test calls (simulation runs)** | "Test calls" section on `/erp/agents/:id`; `POST/GET /api/agents/:id/simulations`, `GET /api/simulations/:id`, `POST /api/simulations/:id/cancel` (session), `POST /api/agent/simulations/claim` and `/:id/progress`, `/:id/cases`, `/:id/finish` (API key) | Tests a draft before it is published. The Studio queues a run for the draft in the form; the test runner in the agent repo (`tools/simulation_runner.py`) claims it, plays the agent's golden-set conversations against the draft and reports each case as it finishes, so results appear while the run is in progress. Only admins start or stop a run. A run never changes what calls use. Runs need a runner process to be running; the page says when none has checked in during the last minute. A run left "running" for 30 minutes is marked failed. Only agents with a golden set in the agent repo can be tested, which today is the two Vetic agents. Publishing is not blocked on a test run; the publish box only says whether the exact draft was tested. |
| **Transcripts and call reviews** | Review and transcript on `/calls-history/:callId`, a Review column on `/calls-history`; `transcript` events on `POST /api/events`, `POST /api/agent/reviews/claim` and `/api/agent/reviews/:callId` (API key) | The agent sends each spoken line as a `transcript` event during the call. Phone numbers, written or spoken as digit words, are replaced with `[number]` before a line is stored (`src/lib/redact.ts`). When speech-to-text splits a number across two caller lines, the first piece (for example "my number is 90") is too short to recognise on its own; it is stored as heard and masked as soon as the next line arrives, and the transcript is checked again when the call ends and before it is handed to the reviewer. The call reviewer in the agent repo (`tools/call_reviewer.py`) claims each finished call 20 seconds after it ends and reports a summary, the caller's sentiment, whether the issue was resolved (gpt-4o-mini) and a PASS / FAIL / N/A grade for each business rule (gpt-5). For an inbound call the review also names the category of what the caller rang about, worked out from the caller's own words, and that becomes the call's category; the agent is meant to report one during the call but never has on a real inbound call. A failed review is retried up to 3 times; one left running 10 minutes is handed out again. Calls without a transcript, including every call from before transcripts were recorded, are not reviewed. |
| **Insights** | `/insights`; `GET /api/insights?days=7\|30\|90` | Figures computed from the company's own calls and reviews: calls per day, average call length, response times (median and 90th percentile), caller sentiment, issues resolved (counting only calls where the caller stated an issue), and how often each rule was broken on the calls it applied to. Nothing is estimated or seeded. |
| **People and invites** | `/erp/people`, `/invite/:token`; `GET /api/users`, `PATCH/DELETE /api/users/:id`, `POST /api/invites`, `DELETE /api/invites/:id`, `GET /api/invites/lookup/:token`, `POST /api/invites/accept` | An admin invites an email address with a role and gets a one-time link, valid 7 days, to send however they like; the dashboard sends no email. The invited person opens it, sets a name and a password of at least 10 characters, and is signed in. Only a SHA-256 of the link's token is stored, and inviting the same address again revokes the earlier link. An admin can change someone's role or remove them (which signs them out everywhere), but not themselves, so a company always keeps an admin. An email address is one account in one company. |
| **Audit log** | `/erp/audit`; `GET /api/audit?action=&before=&limit=` (admin) | One row per administrative action, per company, never edited: sign-ins, failed sign-ins and sign-outs; invites, joins, role changes and removals; API keys created and revoked; connections added, changed and removed; agent keys set and definitions published or rolled back; and the company's creation. Each row keeps who did it (as named at the time), what it was done to, and the caller's address. Secrets are never recorded: a changed connection lists which settings changed, not their values. Calls are not in it; they have their own history. |
| **The Meridian admin** | `/platform`; `GET /api/platform/companies`, `POST /api/platform/open` | One login for whoever runs the platform: a user with `platformAdmin` set (`admin@meridian` in the seed), who belongs to the platform's own company, "Meridian". After signing in they land on the list of every company, with its people, agents and calls counted. **Open** puts that company in their session (`Session.actingCompanyId`): from then on every page and every company-scoped route answers for the opened company and treats them as its admin, so there is no second set of screens. A banner says which company they are in, and **Back to all companies** returns them to their own. Opening a company is written to that company's audit log (`platform.entered`), and everything they do inside it is recorded with the actor type `platform` and their address, so a company can tell its own people's actions from Meridian's. It is per session; a new sign-in starts at home. A company's own admins (such as `operator@vetic.in`) see none of this: to them these routes answer 404. `platformAdmin` cannot be granted through the app or an invite, only in the database. |
| **Creating a company** | `/platform` (the Meridian admin, signed in), `/platform/new-company`; `POST /api/platform/companies` (a Meridian admin's session, or `X-Platform-Secret`) | For whoever runs the platform. Creates a tenant with the standard departments and agents (`src/lib/companyDefaults.ts`, shared with the seed) and returns an invite link for its first admin; nobody is given a password. Without a Meridian admin's session it works only with `PLATFORM_ADMIN_SECRET`, at least 24 characters; with none configured the route answers 404. There is no public sign-up. |
| **Rate limits** | every route below | Fixed windows counted in Postgres (`RateLimitBucket`), because the backend runs as serverless functions that share no memory. Failed sign-ins: 10 per address and 50 per caller address in 15 minutes, then 429 until the window passes, even for the right password; successful sign-ins are not counted. API keys: 1,200 requests a minute per key across every machine route. Invite links: 30 lookups or accepts per caller address in 15 minutes. Company creation: 10 attempts per caller address an hour, counted before the secret is checked. Each is tunable with a `RATE_LIMIT_*` variable. If the counter table cannot be reached, requests are let through rather than locking everyone out. |
| **Auth** | `/` (login), `POST /api/auth/*` | Real bcrypt + opaque-session auth (not a stub). Users have a role: `admin` (manages integrations and API keys), `operator`, `viewer`. The schema is multi-tenant and every query is company-scoped, but nothing exposes provisioning a company or user yet; `prisma/seed.ts` creates one demo tenant with one admin. |
| **Marketing site** | `/capabilities/*`, `/industries/*`, `/use-cases/*`, `/developers/*`, `/book-demo`, etc. | Public, unauthenticated. Shows hardcoded stats and sample testimonials that are not computed from real data. Every page carries a visible note saying they are illustrative (`components/marketing/IllustrativeNote.tsx`); replace them with computed figures before dropping the note. |

## Where evaluation lives

Evaluation is part of this dashboard: an automatic review of every call (summary, sentiment, resolved, and a grade per business rule), the Insights page, and test calls in Agent Studio. LangSmith is not used for any of it. The comparison and the reasons are in the agent repo's [`EVAL_TOOLING_DECISION.md`](https://github.com/tanishqd1216-source/vetic-call-analysis/blob/main/EVAL_TOOLING_DECISION.md).

History: this dashboard used to have a different `/evals` section (Prisma models `PromptVersion`/`EvalRun`/`EvalResult`, backed by `tests/eval/run_eval.py` in the agent repo POSTing results here). That was retired in September 2026, when golden-set runs, the historical backfill and experiment comparison moved to LangSmith (`run_langsmith_eval.py`, `langsmith_setup_datasets.py`, `langsmith_backfill.py` in the agent repo's `livekit_agent/tests/eval/`). Those scripts remain as an optional path for golden-set runs only. See the agent repo's `CASE_STUDY.md` for what that harness found.

`backup-before-evals-drop-20260915/` preserves the pre-decommission state — the full raw row data from the three dropped tables, plus copies of every source file that was deleted or edited during the decommission — kept since this repo had no git history to fall back on at the time this happened.

## Running locally

```bash
# backend
cd backend
cp .env.example .env   # fill in DATABASE_URL, JWT/session secrets, etc.
npm install
npm run build           # prisma generate + tsc
npm run dev              # tsx watch src/index.ts, default port 4000

# frontend (separate terminal)
cd frontend
cp .env.local.example .env.local
npm install
npm run dev              # next dev, default port 3000
```

`backend/prisma/seed.ts` provisions one demo company, one admin user (`operator@vetic.in`), the platform's own company "Meridian" with the Meridian admin (`admin@meridian`, same starting password; change both before anyone else can reach the site) and, the first time it runs, one agent API key that it prints once — run `npx prisma db seed` after your first migration. Put that key in the agent repo's `livekit_agent/.env` as `MERIDIAN_API_KEY`; without a key the agent's call events are rejected with 401.

## Deployment

The frontend is hosted on Vercel at https://frontend-indol-two-80.vercel.app (project root: `frontend/`). It replaces the ngrok tunnel to a developer machine that was used before.

Vercel only runs the Next.js app. It renders pages on the server and calls the backend from there, so these must be set in the Vercel project's environment variables, and each must be a public HTTPS URL:

| Variable | Value |
|---|---|
| `API_BASE_URL` | The deployed backend. Without it every login fails, because the default is `localhost:4000`. |
| `WEBCALL_URL` | The deployed `webcall_server.py`. Without it the agent Launch pages load an empty console. Read at build time, so redeploy after changing it. |
| `WEBCALL_SHARED_SECRET` | The same value the webcall server is started with. Required once the console is reachable over a network. |
| `NEXT_PUBLIC_SITE_URL` | `https://frontend-indol-two-80.vercel.app` |

The backend and the voice agent are not on Vercel and need their own host. On the backend, add the Vercel URL to `ALLOWED_ORIGINS`.

### Running everything in containers

`docker-compose.yml` starts the whole product: Postgres, the backend, the frontend and, optionally, the calling console and both voice-agent workers.

```bash
cp .env.docker.example .env      # then fill in the three required values
docker compose up --build -d     # database, backend, frontend
docker compose run --rm backend npm run db:seed:prod   # first run only: demo company, login and an agent API key
```

Open http://localhost:3000 and sign in with the login the seed prints.

To add the calling console and the agents, check out [vetic-call-analysis](https://github.com/tanishqd1216-source/vetic-call-analysis) next to this repository, put the LiveKit, Sarvam and OpenAI credentials and the seed's `MERIDIAN_API_KEY` in `.env`, then:

```bash
docker compose --profile agent up --build -d
```

| Service | Image | Notes |
|---|---|---|
| `db` | `postgres:16` | Data in the `db-data` volume. Swap for a managed Postgres by changing `DATABASE_URL`. |
| `backend` | `backend/Dockerfile` | Applies pending migrations on start (`RUN_MIGRATIONS=false` to skip). Health check on `/health`. |
| `frontend` | `frontend/Dockerfile` | Only needed when not using Vercel. `WEBCALL_URL` is a build argument because Next.js bakes the console proxy target into the build. |
| `webcall` | agent repo's `livekit_agent/Dockerfile` | The calling console. Not published on a host port; see below. |
| `agent-inbound`, `agent-outbound` | same image | Long-running LiveKit workers. They must stay up to take calls. |

**How the console is protected.** `webcall_server.py` can place calls and change agent settings and has no login of its own. The frontend's `proxy.ts` checks the user's session with the backend on every console request (`/webcall`, `/inbound`, `/outbound`, `/token`, `/recording`, `/live`, `/api/*`) and only then forwards it, adding the `WEBCALL_SHARED_SECRET` header that the console requires. So the console answers only to a logged-in dashboard user, whether it runs in compose or behind Vercel. A confirmed session is cached for 30 seconds, so a logout can take that long to cut off the console.

**Before exposing this to the internet:** put the frontend behind HTTPS (the session cookie is marked `Secure` in production, so login does not work over plain HTTP except on `localhost`), do not publish the backend port unless the agents run elsewhere, and change the seeded password.


```bash
cd backend
npm test                 # unit tests only
TEST_DATABASE_URL="postgresql://..." npm test   # plus the API integration suite
```

The integration suite (`src/__tests__/api.integration.test.ts`) runs the real Express app against a real Postgres and covers authentication, role checks and tenant isolation (company A cannot read or write company B's calls, departments, integrations or keys). It needs an empty database with migrations applied (`DATABASE_URL=$TEST_DATABASE_URL npx prisma migrate deploy`) and only ever uses `TEST_DATABASE_URL`, never `DATABASE_URL`. CI (`.github/workflows/ci.yml`) runs typecheck, both test suites and both builds on every push.

## Upgrading an existing database

Migration `20261130200000_tenant_scoping_roles_api_keys` adds a required `companyId` to `Call`, `Department` and `Agent`, and a `role` to `User`. Existing rows are assigned to the oldest company and existing users become `admin`, since everything before it was single-tenant. After deploying it, create an agent API key and set `MERIDIAN_API_KEY` on the agent, or its events will be rejected.

## Known open issues

- Marketing figures and testimonials are illustrative, not derived from real `Call` data (labelled as such on the site).
- No UI or API to create a company or invite users; tenants are provisioned through the seed script or the database.
- `callId` is unique across all companies. A second company reusing another's `callId` gets a 409 rather than its own row.
- No rate limiting on `POST /api/auth/login` or `POST /api/events`.

## License

Released under the [MIT License](LICENSE).
