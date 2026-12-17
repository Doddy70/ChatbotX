# WigunaOS V2 — Project Context

> Living document. Every claim here is traceable to a commit, a file, a log line, or a
> live check. Anything not verified is labelled **NOT VERIFIED**.
> Last updated: 2026-12-15 (production host clock).

## 1. Purpose

WigunaOS V2 is a controlled fork of the open-source **ChatbotX** platform, adapted to the
operational needs of **Bengkel Wiguna** (Depok, Indonesia). The platform is developed
"in place" — the standard ChatbotX feature set is preserved unless a WigunaOS requirement
justifies a change.

**Primary goals**

1. A stable WhatsApp Business API customer-service channel for Bengkel Wiguna.
2. **Minna** — the named AI assistant for automotive consultation, service recommendation,
   customer relationship, booking, and lead generation.
3. An agent-first platform: every capability reachable through the public API, CLI and MCP
   server — not only through the web UI.
4. A production deployment that is reproducible, backed up, and safely revertible.

## 2. Business context

| Item | Value |
|---|---|
| Company | Bengkel Wiguna |
| Location | Depok, Indonesia |
| Primary channel | WhatsApp Business API (Cloud API) |
| Primary assistant | Minna |
| Primary use cases | Customer service, automotive consultation, service recommendation, CRM, booking, lead generation |
| Production application | `https://api.bengkelwiguna.com` |
| Public site | `https://bengkelwiguna.com` |
| WordPress headless CMS | `https://backend.bengkelwiguna.com` |

## 3. Platform overview

ChatbotX is a pnpm + Turborepo monorepo.

- **Apps** (`apps/`): `builder` (Next.js 16 / React 19 web UI), `worker` (BullMQ background
  jobs), `realtime` (uWebSockets.js gateway over Redis Streams), `cli` (`chatbotx`), `mcp-server`,
  `javascript-executor` (isolated-vm flow-step sandbox).
- **Packages** (`packages/`): `database` (Drizzle + PostgreSQL/Timescale + pgvector), `business`
  (service layer), `ai` (provider abstraction, agents, knowledge/RAG), `filesystem` (S3-compatible
  storage), `auth`, `ui`, `worker-config`, `realtime-protocol`, `events`, `logger`, and ~20 more.
- **Integrations** (`integrations/`): 34 channel/vendor adapters — whatsapp, messenger,
  instagram, threads, telegram, tiktok, zalo, zalo-personal, line, webchat, smtp, voice,
  google-sheets, shopify, woocommerce, openai, and others.
- **Database**: Drizzle ORM over PostgreSQL (production image uses TimescaleDB HA).
- **Auth**: better-auth. **Queue/cache**: Redis + BullMQ. **Storage**: S3-compatible (RustFS
  in production). **Realtime**: Redis Streams → uWebSockets.js.

The canonical agent-first rule for this codebase is **invariant 23**
(`docs/agents/invariants.md`): every new feature or operation — including result-returning
ones — ships a public API procedure in `features/<x>/api/public.ts` **before** the UI, and
both paths call the same function.

## 4. Repository references

| Role | Repository | Notes |
|---|---|---|
| Development fork | `https://github.com/Doddy70/ChatbotX` | branch `main`; source of truth for WigunaOS work |
| Upstream | `https://github.com/ChatbotXIO/ChatBotX` | read-only reference; never push, never force-push |
| Deployment (official) | `https://github.com/ChatbotXIO/chatbotx-docker-compose` | production checkout at `/opt/chatbotx` |
| Deployment (fork) | **does not exist** | NOT CREATED — confirmed via the GitHub API on 2026-12-15 |

See `REPOSITORY_MAP.md` for branches, baselines and divergence.

## 5. System architecture (production)

The production host `83.147.38.178` (`bengkel-wiguna.localdomain`) is an **aaPanel** box that
hosts *three* stacks at once:

1. **ChatbotX** — 8 Docker containers under `/opt/chatbotx` (see `DEPLOYMENT.md`).
2. **Websites** — aaPanel-managed Nginx + PHP-FPM vhosts (`bengkelwiguna.com`,
   `backend.bengkelwiguna.com`, `tokioauto.com`, `autospajakarta.com`, `crm`, `promo`,
   `bwapp`, `mail`).
3. **WigunaOS V2 tooling** — `wigunaos-studio.service`, `wigunaos-hermes-gateway.service`,
   `wigunaos-hermes-agent-ws-relay.service`, `site_total.service`, plus a Node/PM2 CRM
   (`wacrm`) and the Next.js frontend `bengkelwiguna-frontend`.

Consequence: **a vulnerability in any one stack can reach the others.** SSH hardening and
container isolation are therefore part of the platform's security model, not a side task.

## 6. Integrations in production

| Integration | Where | State |
|---|---|---|
| WhatsApp Business API | ChatbotX | Active (primary channel) |
| Google Sheets / Ads / Calendar | ChatbotX `integrations/*` | Present in source |
| Meta (Messenger/IG) | ChatbotX `integrations/*` | Present in source |
| SMTP / Roundcube | `mail.bengkelwiguna.com` | Active, separate stack |
| WordPress (headless CMS) | `backend.bengkelwiguna.com` | Active — feeds `bengkelwiguna.com` |
| wacrm CRM | PM2 app on the host | Active |

## 7. Constraints

- **Never** push to upstream; never force-push; never commit to `main` directly
  (`.agents/rules/git.md`).
- **Never** commit `.env` or credential files. `.key.md` is now git-ignored
  (2026-12-15) and lives outside the repository at `~/.ssh/wiguna-prod-credentials.md`.
- **Never** run `db:migrate` without explicit user approval.
- Every public-API change must be followed by the `cli-mcp-docs` skill so CLI/MCP stay in sync.
- Production changes follow the sequence: check state → back up → prepare rollback →
  validate → deploy the smallest change → health check → smoke test → record.
- The **Bluepack-only** AI target (Minna + summarizer on Bluepack, no implicit fallback to
  Gemini/Claude/OpenAI) is **approved as a target but NOT YET IMPLEMENTED** — see
  `PROJECT_STATE.md`.
