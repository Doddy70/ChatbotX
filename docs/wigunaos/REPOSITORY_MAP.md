# WigunaOS V2 — Repository Map

> Verified 2026-12-15 via `git status`, `git remote -v`, `git fetch upstream`,
> `git rev-list --left-right --count`, and the GitHub REST API.

## 1. Repositories

| # | Role | URL | Local checkout | State |
|---|---|---|---|---|
| 1 | Development fork | `https://github.com/Doddy70/ChatbotX` | `c:\Users\pc\Documents\GitHub\chatbotx_repo\ChatbotX` | active, branch `main` |
| 2 | Upstream | `https://github.com/ChatbotXIO/ChatbotX` | remote `upstream` (fetch-only in practice) | ahead of us by 10 commits |
| 3 | Deployment (official) | `https://github.com/ChatbotXIO/chatbotx-docker-compose` | `/opt/chatbotx` on the production host | tracks upstream `main` @ `2a947fd` |
| 4 | Deployment (fork) | `https://github.com/Doddy70/chatbotx-docker-compose` | — | **DOES NOT EXIST** (verified via GitHub API: the `Doddy70` account has no such repo) |

Other `Doddy70` repositories (context, not part of WigunaOS V2 code):
`diagnosa-wiguna`, `gofishinew`, `MRAWiguna`, `wacrm` (fork), `Web-LP-Autospa`,
`wiguna-app` (fork).

## 2. Remotes and branches — development fork

```
origin   https://github.com/Doddy70/ChatbotX.git
upstream https://github.com/ChatbotXIO/ChatbotX.git
```

| Branch | Tip commit | vs `main` | Purpose |
|---|---|---|---|
| `main` | `b9d059497` | — | Upstream-tracking baseline; **0 commits ahead of upstream** |
| `origin/production/builder-storage-fix` | `0629df437` | 7 ahead / 6 behind | Builder storage-URL repair + production runbook (the only branch carrying production work) |
| `origin/fix/builder-public-storage-build-args` | `5addf0f43` | 5 ahead / 0 behind | Isolated builder image rewrite validation (later, cleaner variant) |

## 3. Commit baselines

| Item | Value |
|---|---|
| `main` tip | `b9d059497` — `fix(telegram): keep incoming messages whose file is over the 20 MB getFile limit (#1926)` |
| `upstream/main` tip | `6b5e7ad65` — `fix(licensing): point default license refresh URL at the portal API (#1944)` |
| **Divergence** | `git rev-list --left-right --count upstream/main...HEAD` → **10 behind, 0 ahead** |
| Merge base | `b9d059497` (= current `main`) |
| Production app source revision | `a5bdb34df1c2854bf62857cf37be436274a355e8` (ChatbotX v1.28.0) |
| Production compose revision | `2a947fd36b0e1837593d4fee6d4b813abfd37945` |

**Critical implication.** The fork's `main` is *not* ahead of upstream at all — every commit
in it is an upstream commit. The WigunaOS-specific work so far lives only in the two
`fix/…` / `production/…` branches, and the production host runs a source revision
(`a5bdb34`) that is **not** on `main`.

> There is therefore no "WigunaOS release line" yet. Reconciling
> `a5bdb34` + the builder-storage branches into a maintained WigunaOS branch is
> outstanding work — see `PROJECT_STATE.md` (P-01).

## 4. Divergence report — fork vs upstream

- `main` = upstream as of `b9d059497`. **No local-only commits.**
- Upstream has since landed 10 commits (`6b5e7ad65`): WhatsApp document filename,
  Meta Business Suite orders, licensing quota/portal work, and others.
- Merging upstream into `main` is mechanical (fast-forward) but **must not** be done
  implicitly — see `.agents/rules/git.md`. Merge into the WigunaOS branch once it exists.

## 5. Local modification report

| Item | State (2026-12-15, before this branch) |
|---|---|
| Working tree | clean |
| Uncommitted changes | none |
| Stashes | none |
| Untracked files | `.key.md` (private key + panel password) — **moved out of the repo and git-ignored** |
| `get-ai-integrations.ts.pre-wiguna` | **DOES NOT EXIST** |
| Local edits to `get-ai-integrations.ts` | **DOES NOT EXIST** — the file is upstream-identical and contains only `hasAIIntegration()` |

The handover described local Bluepack-related edits to `get-ai-integrations.ts` plus a
`.pre-wiguna` comparison file. **Neither is present.** The current
`apps/builder/src/features/integrations/queries/get-ai-integrations.ts` is a 12-line file
that only checks whether a workspace has any provider integration; it does not insert
built-in providers. Treat the handover note as **unverified history**, not as work in
progress to preserve.

## 6. Key paths — development fork

```
apps/builder/src/orpc.ts                        oRPC router (public API surface)
apps/builder/src/features/<feature>/api/public.ts  public API procedures (invariant 23)
apps/builder/next.config.ts                     storage/asset rewrite (build-time)
apps/builder/docker/Dockerfile                  builder image build
packages/ai/src/schemas/ai-model.ts             aiProviders enum (6 built-ins)
packages/ai/src/core/factory.ts                 provider → factory + credential env var
packages/ai/src/openai-compatible/presets.ts    OpenAI-compatible provider presets
packages/ai/src/models/registry.ts              model registry + fallback priority
packages/ai/src/server/retrieval/               knowledge retrieval
packages/database/src/schema/                   Drizzle schema (+ relations/index.ts)
packages/business/                               service layer (only data path for apps/)
packages/filesystem/src/lib/uploader.ts         S3-compatible upload
packages/ui/src/components/uploader/            direct-upload button
integrations/whatsapp/                          WhatsApp channel adapter
docs/agents/invariants.md                       27 invariants
.agents/skills/                                 task → skill runbooks
.agents/rules/                                  data-access, git, no-dynamic-import
```

## 7. Key paths — production host

```
/opt/chatbotx/docker-compose.yml                 base compose (tracked, upstream)
/opt/chatbotx/docker-compose.production.yml      production override (UNTRACKED, mode 600)
/opt/chatbotx/.env                               secrets (UNTRACKED, mode 600)
/opt/chatbotx/backups/                           pre-change backups
/www/server/panel/vhost/nginx/api.bengkelwiguna.com.conf   ChatbotX edge vhost
/www/server/panel/vhost/nginx/chatbotx-edge.conf           CDN + realtime vhosts
/www/wwwroot/bengkelwiguna-frontend/             Next.js public site (PM2)
/www/wwwroot/backend.bengkelwiguna.com/          WordPress headless CMS
/www/wwwroot/tokioauto.com/                      WordPress (Elementor)
```

Untracked production files (`.env`, `docker-compose.production.yml`, `backups/`) are
**intentionally** not in git; the deployment fork does not exist yet, so there is
nowhere safe to commit them.

## 8. CI/CD

- `.github/workflows/` — upstream CI (lint, typecheck, test shards) plus WigunaOS additions
  only on the `production/builder-storage-fix` branch:
  `publish-production-builder.yml`, `validate-production-builder.yml`,
  `validate-builder-image.yml`.
- The production Builder image
  `ghcr.io/doddy70/chatbotx-builder:production-a5bdb34-storagefix-92715e15bd04`
  (`sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29`) was published
  from `publish-production-builder.yml` (workflow run `49074083272`).
- A release workflow pushes `ghcr.io/chatbotxio/chatbotx-*` images.
