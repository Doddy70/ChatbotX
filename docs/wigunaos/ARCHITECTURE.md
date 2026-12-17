# WigunaOS V2 — Architecture

> Scope: the WigunaOS V2 deployment (ChatbotX + websites on one aaPanel host) and the ChatbotX
> code paths WigunaOS depends on. Verified 2026-12-15.

## 1. Components

### 1.1 Production host — `83.147.38.178`

| Layer | Component | Binding | Purpose |
|---|---|---|---|
| OS | Ubuntu + aaPanel + UFW (`INPUT` policy DROP) | — | Host OS, panel, firewall |
| Web | Nginx (aaPanel vhosts) | `80`, `443`, `8888` (panel) | TLS termination, static/PHP, CDN vhost, WS vhost |
| App | aaPanel-managed PHP-FPM pools (`www`) | unix socket | WordPress + CRM sites |
| App | PM2 / Node | `127.0.0.1:3090` | `bengkelwiguna-frontend` (Next.js) |
| App | Docker Compose project `chatbotx` | see `DEPLOYMENT.md` | ChatbotX stack (8 containers) |
| Storage | RustFS 1.0.7 (S3-compatible) | loopback only | object storage for ChatbotX |
| Media | MailHog | internal | transactional mail sink in production |
| Security | fail2ban (aaPanel plugin socket), UFW, iptables | — | brute-force mitigation |
| Security | sshd | `0.0.0.0:2222` (was `22`) | administration |

### 1.2 ChatbotX containers

| Container | Image | Role |
|---|---|---|
| `chatbotx-builder-1` | `ghcr.io/doddy70/chatbotx-builder` (`sha256:3d06268b…`) | Next.js UI + public API surface |
| `chatbotx-worker-1` | `ghcr.io/chatbotxio/chatbotx-worker:latest` | BullMQ jobs: chat, AI, triggers, webhooks, analytics, sequences |
| `chatbotx-realtime-1` | `ghcr.io/chatbotxio/chatbotx-realtime:latest` | uWebSockets.js gateway over Redis Streams |
| `chatbotx-javascript-executor-1` | `ghcr.io/chatbotxio/chatbotx-javascript-executor:latest` | isolated-vm sandbox for flow-step JS (internal network only) |
| `chatbotx-filesystem-1` | `rustfs/rustfs:1.0.7` | S3-compatible object storage |
| `chatbotx-postgres-1` | `timescale/timescaledb-ha:pg18.4-ts2.27.2-all` | primary DB + pgvector |
| `chatbotx-redis-1` | `redis:8.8.0-alpine` | cache, queue broker, realtime streams |
| `chatbotx-mailhog-1` | `mailhog/mailhog:v1.0.1` | mail sink |

### 1.3 Code-level components (ChatbotX source)

```
apps/builder      Next.js UI + oRPC router (public API surfaces live in features/*/api/public.ts)
apps/worker       BullMQ consumers
apps/realtime     uWebSockets.js gateway
apps/cli          `chatbotx` CLI
apps/mcp-server   MCP server over the public API
apps/javascript-executor  isolated-vm sandbox
packages/database Drizzle schema, relations, migrations
packages/business Service layer (the only layer apps/ may call for data access)
packages/ai       Provider abstraction, agent runtime, knowledge ingestion/retrieval
packages/filesystem  S3-compatible uploader/downloader
integrations/*    Channel & vendor adapters
```

**Layering rule (invariant 9).** `action | API handler → service (@chatbotx.io/business) →
repository (@chatbotx.io/database/repositories) → DB`. Code in `apps/` and `integrations/`
never imports `db` directly; it is lint-enforced.

## 2. Data flow — inbound WhatsApp message

```
WhatsApp Cloud API
  → Meta webhook → Nginx vhost (api.bengkelwiguna.com)
  → builder oRPC route / channel webhook handler
  → integration adapter (integrations/whatsapp) normalises payload
  → business service: contact/conversation upsert
  → database (Postgres)
  → event bus (packages/events) → worker queue (BullMQ over Redis)
  → worker: agent execution (packages/ai) → provider call
  → outbound message via WhatsApp adapter → Meta API
  → realtime event → uWebSockets.js → browser (inbox live updates)
```

## 3. API flow

- The Builder exposes an **oRPC** router (`apps/builder/src/orpc.ts`) that also generates
  **OpenAPI**. Feature APIs live under `apps/builder/src/features/<feature>/api/`.
- Every feature/operation that agents need is exposed publicly via
  `features/<x>/api/public.ts`; the UI and the public API call the **same** function
  (invariant 23).
- Authentication: `workspaceAuthorizedMidddleware` / `workspaceTokenAuthMidddleware`
  (three `d`s — intentional, invariant 1).
- The CLI (`apps/cli`) and MCP server (`apps/mcp-server`) are thin clients over the same
  public procedures, so any public-API change must be mirrored in CLI/MCP docs
  (`cli-mcp-docs` skill).

## 4. AI flow — agent execution

```
Agent definition (workspace scoped)
  → AI model config (provider, model, temperature…)
  → runtime selects provider via packages/ai/src/core/factory.ts
  → provider map: openai | gemini | claude | deepseek | openrouter | muse
  → credential resolution per provider (env var name map in factory.ts)
  → tools + knowledge retrieval (packages/ai/src/server/retrieval)
  → response (rich response schema) → channel adapter → WhatsApp
```

**Provider surface relevant to the Bluepack target**

| Concern | File |
|---|---|
| Provider enum (6 built-ins) | `packages/ai/src/schemas/ai-model.ts` |
| Provider → factory + credential env var | `packages/ai/src/core/factory.ts` |
| OpenAI-compatible presets (`custom`, `nim`, `lmstudio`, `heroku`, `clarifai`, `nearai`) | `packages/ai/src/openai-compatible/presets.ts` |
| Model registry & fallback priority | `packages/ai/src/models/registry.ts` |
| Fallback / guard prompt constants | `packages/ai/src/constants/index.ts` |
| "does this workspace have any AI provider?" | `apps/builder/src/features/integrations/queries/get-ai-integrations.ts` |

**Verified 2026-12-15:** the string `bluepack` does **not** occur anywhere in
`apps/`, `packages/`, or `integrations/`. The Bluepack-only target is therefore
**not implemented** — it starts from a clean tree, not from a half-finished patch.

## 5. Knowledge flow (RAG)

```
Upload → storage (S3/RustFS) → ingestion job (worker)
  → text extraction → chunking → embedding generation (provider)
  → vector persistence (pgvector) → retrieval at query time
  → injected into agent context → answer
```

The handover recorded a `No embedding provider configured` log and a `processAIFile` job
that "completed". A completed job does **not** prove embeddings or retrieval work; see
`KNOWN_ISSUES.md` (K-03) — still **NOT VERIFIED** end-to-end.

## 6. Channel flow

```
integrations/<channel> adapter
  → channel registry (packages/channel-registry)
  → message normalisation → conversation update → outbound dispatch
```

WhatsApp specifics observed in production: `api.bengkelwiguna.com` serves the ChatbotX
edge; `ws.api.bengkelwiguna.com` serves realtime; `cdn.api.bengkelwiguna.com` serves
public assets from RustFS through Nginx (separate vhost block in
`/www/server/panel/vhost/nginx/chatbotx-edge.conf`).

## 7. Storage flow

```
Upload (browser) → /api/presigned-upload → backend validates user+workspace
  → presigned PUT URL → browser PUT straight to RustFS
  → worker processes the object → CDN URL served via cdn.api.bengkelwiguna.com
```

The **Builder asset rewrite** is a build-time concern: `apps/builder/next.config.ts`
consumes `NEXT_PUBLIC_BUILDER_URL` / `NEXT_PUBLIC_STORAGE_URL` during `next build` and
writes the `/assets/:path*` rewrite into `.next/routes-manifest.json`. The required
destination is exactly:

```
https://cdn.api.bengkelwiguna.com/chatbotx/public/:path*
```

Runtime env vars cannot repair this — the manifest is compiled.

## 8. Website stack (WigunaOS web presence)

```
bengkelwiguna.com      → Nginx → 127.0.0.1:3090 (Next.js `bengkelwiguna-frontend`, PM2)
backend.bengkelwiguna.com → Nginx → PHP-FPM → WordPress (headless, theme headless-wp-theme-1)
  ↳ GraphQL/REST (wp-graphql, wp-rest-api-v2-menus) consumed by the frontend
  ↳ custom plugins: bengkel-wiguna-api, bw-booking-api, bw-headless-cms, abilities-api, mcp-adapter
tokioauto.com          → Nginx → PHP-FPM → WordPress (Elementor, Sucuri scanner)
crm.bengkelwiguna.com  → Nginx → PHP-FPM → Laravel (`artisan schedule:run`)
mail.bengkelwiguna.com → Nginx → PHP-FPM → Roundcube + Dovecot
```

The frontend renders WordPress content; content injected into WordPress therefore reaches
the public site — this is the coupling that matters for the malware question.
