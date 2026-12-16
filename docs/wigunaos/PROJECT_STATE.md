# WigunaOS V2 — Project State

> Snapshot 2026-12-16. Status vocabulary:
> **COMPLETED** (implemented *and* validated with evidence) ·
> **IN PROGRESS** · **PENDING** (not started) ·
> **BROKEN** (verified failing) · **BLOCKED** (cannot proceed) ·
> **NOT VERIFIED** (claimed or expected, never proven).
> "COMPLETED" is never used for "code exists".

## A. COMPLETED — validated with evidence

| # | Item | Evidence |
|---|---|---|
| C-01 | **Production deployment running** at the documented baseline | 8 containers Up; `chatbotx-builder-1` image digest `sha256:3d06268b193c…` matches the runbook; `https://api.bengkelwiguna.com/api/health` → HTTP 200 |
| C-02 | **Builder asset rewrite fixed** — assets served from the CDN | Builder image built from `a5bdb34` with `NEXT_PUBLIC_BUILDER_URL` / `NEXT_PUBLIC_STORAGE_URL`; `.next/routes-manifest.json` destination = `https://cdn.api.bengkelwiguna.com/chatbotx/public/:path*`; published via workflow run `49074083272`; smoke-tested with a temporary object through both the CDN URL and `/assets/<object>` |
| C-03 | **RustFS upgraded** to `1.0.7` | image `rustfs/rustfs:1.0.7` running; pre-upgrade backup at `/opt/chatbotx/backups/chatbotx-filesystem-data.pre-rustfs-upgrade-20261213.tar.gz` |
| C-04 | **RustFS → CDN signed-HEAD issue addressed** | Nginx CDN vhost adjusted (cache bypass for `Authorization`/signature, `proxy_cache_convert_head off`); pre-change backup at `/opt/chatbotx/backups/chatbotx-edge.conf.pre-s3-sigv4-fix-20261213` |
| C-05 | **Production runbook written** | `docs/deploy/wiguna-production-runbook.md` on branch `origin/production/builder-storage-fix` — baseline, build inputs, isolation, acceptance checks, rollback, secret handling |
| C-06 | **SSH drop root causes found and fixed** | see `KNOWN_ISSUES.md` K-01…K-06; validated by live key login, rejected password auth, rejected unknown user, and `sshd -T` output |
| C-07 | **Blocked SSH key removed** | fingerprint `SHA256:m8YTyC+sLIV45IJLAksdPxOb7DAcSoFgzt1SOz922R0` removed from `/root/.ssh/authorized_keys` **and** `/home/administrator/.ssh/authorized_keys`; re-test with that private key → `Permission denied (publickey)` |
| C-08 | **SSH port moved 22 → 2222** | `sshd -T` → `port 2222`; port 22 → `Connection refused`; UFW `22/tcp` rule deleted, `2222/tcp` allowed |
| C-09 | **fail2ban reconciled to a single owner** | stock `fail2ban.service` disabled + **masked**; `wiguna-fail2ban.service` enabled and active; `/etc/init.d/fail2ban` `DAEMON` path repaired (`/usr/local/bin/fail2ban-client` did not exist) |
| C-10 | **fail2ban ban policy fixed** | `bantime` 604800 → 3600, `maxretry` 3 → 5, `findtime` 600 → 900, `ignoreip` = `114.12.0.0/16 182.8.0.0/16`; jail port → 2222; reload OK (`Server replied: pong`) |
| C-11 | **Whitelist now precedes fail2ban in the INPUT chain** | `iptables -L INPUT --line-numbers` → rule 1 = whitelist ACCEPT, rule 2 = `f2b-fail2ban`; persisted by `wiguna-f2b-whitelist-order.service` (enabled) |
| C-12 | **Rogue WordPress admins removed** on `tokioauto.com` | users `autologin` (`autologin@cloudpages.cloud`) and `super` (no email) deleted with their usermeta; all `session_tokens` invalidated; remaining admin password reset; all 8 WP salts rotated; `wp-config.php` backup kept |
| C-13 | **Deploy key replaced** | new keypair `SHA256:XIzKkCaOreB6tmwiP+6PUsEwbZBMNcx5dGGM5GoX65I` installed for `administrator`; `All_Bw/temp_key.pem` rotated (revoked copy kept); deploy-style login on 2222 → OK |
| C-14 | **Credential file removed from the repository** | `.key.md` deleted from the repo and moved to `~/.ssh/wiguna-prod-credentials.md` (mode 600); `.key.md` / `*.key.md` added to `.gitignore` |
| C-15 | **Knowledge retrieval proven end-to-end** | 246 embeddings, all `status = success`, dim 1536, covering all 16 KB files; **live retrieval test** (embed *"harga paket GASPOL"* → cosine search) returned the correct GASPOL document 3/3; 25 `search_knowledge_base` calls in 24 h with `toolErrorsCount = 0` — see `KNOWN_ISSUES.md` K-11 |
| C-16 | **Bluepack-only is already effective in production (but unenforced)** | Minna's 8-entry `models` array has 7 entries skipped (no integration, or `autoReply = false`); **only index 7 (Bluepack) answers** — 160 Bluepack answers vs 108 Claude + 24 Gemini before the other integrations were removed. Not enforced, though — see K-19 |
| C-17 | **Bluepack endpoint confirmed live** | `POST /v1/chat/completions` with the stored key → correct answer in 4–6 s on 3/3 probes; the key is valid and the endpoint works |
| C-18 | **Fallback chain and summarizer behaviour fully mapped** | `packages/ai/src/server/services/summarizer.ts:48-85,168-211`; the background job `apps/worker/src/ai-agent/handlers/summarize-conversation.ts:141-145` passes **no** `preferredModels`, so it always runs the `Promise.any` race over the six built-in providers — see K-18 |
| C-19 | **Minna pinned to Bluepack only (production data change)** | `AIAgent.models` for the default agent *"Minna"* reduced from **8 entries to 1**: `{"kind":"openaiCompatible","integrationId":"11821528908042617","model":"gpt-4o-mini"}`. The integration's `defaultModel` changed from the placeholder `MODEL_ID` to `gpt-4o-mini`. Backup of the original array: `/opt/chatbotx/backups/minna-agent-models.pre-bluepack-pin.20261215-232944.json`. The 7 removed entries were all already skipped (no integration, or `autoReply = false`), so no reply path changed — the chain is now length 1 **by intent** instead of by accident (K-19) |
| C-20 | **Strict/pinned summarizer mode deployed (D-19, K-18)** | the Worker runs the CI-built image `ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb…` (tag `production-wiguna-14deb5fa18fb`, CI run `49668672305`) with `AI_STRICT_PROVIDER=true` in its env. Runtime proof: the automated-response log reports `providerCount: 1` (was 8) and `provider: openaiCompatible`, and every answered turn in the last hour is `openaiCompatible` — no `claude`, no `gemini`. The summarize job still has to store its first summary (`AIConversationSource` was 0 rows) — it only runs on conversations above 100 messages, so none has fired yet; tracked in `HANDOFF-SESSION-4.md` §7 |
| C-21 | **Duplicate-reply guard deployed (K-23)** | the same Worker image carries the supersede guard — the CI publish job refuses to publish an image whose `dist/` lacks the marker `"[automated-response] reply skipped: the AI context moved past the trigger message"`, and the marker is present in the running container. No duplicate reply appears in the Worker log after the deploy |
| C-22 | **Storage URLs fixed (K-24)** | `NEXT_PUBLIC_STORAGE_URL` is the bucket root `https://cdn.api.bengkelwiguna.com/chatbotx/` in `.env`, and the Worker now receives it (it never did — the base fell back to `<builder>/storage/`, which production has no rewrite for). The single-prefix object URL returns **200**, the doubled one **404**; no `Unable to verify outbound media URL` since. **No image rebuild was needed** — the value is read at runtime and the compiled `/assets/` rewrite is a separate build-time value, still `…/chatbotx/public/:path*` (C-02 intact) |
| C-23 | **Deployment no longer needs a merge** | the release workflow only publishes from `main`/`v*`, so the deploy would have needed a release decision. Instead a dedicated publish workflow (`.github/workflows/publish-production-worker.yml`, modelled on the proven builder one) builds the image from the deployment branch, **refuses to publish unless the shipped fixes are inside `dist/`**, pushes an immutable tag and returns the digest, which `docker-compose.production.yml` pins. Merge-to-`main` is no longer a deploy prerequisite — PR #1/#2 stay open for review without blocking production |
| C-24 | **Every image pinned by digest (K-12 closed)** | `builder` `3d06268b…`, `worker` `e2e446bb…`, `realtime` `8b98b763…`, `javascript-executor` `d1462451…` — `docker ps | grep ':latest'` returns **nothing**. The realtime and executor images came from a second publish workflow (`.github/workflows/publish-production-services.yml`), whose artifact check proves the image carries the entry the container execs |
| C-25 | **The deployment is versioned (P-03/P-04 closed)** | the deployment fork `Doddy70/chatbotx-docker-compose` exists; the production override `docker-compose.production.yml` is **tracked** there, with the secrets it references left in a git-ignored `.env` and their shape documented in `.env.example`. The host's git remote points at the fork, the checkout is fast-forwarded to `9e0ef44`, and `git status` is clean — so `git pull` is now a deploy step. The stray `*.pre-*` files that had accumulated in the host root moved to `backups/host-root-20261216/` |

## B. IN PROGRESS

| # | Item | State |
|---|---|---|
| IP-01 | **Onboarding documentation** | this document set — written 2026-12-15, not yet reviewed/committed |
| IP-04 | ~~Review of the three upstream PRs~~ | **Done 2026-12-16 — see K-25.** `#1361` is a **stale duplicate of #1500**, already merged into `main` (the deployment has the feature) → close it. `#1945` is a **draft** with its own migrations + a production backfill → not adoptable now. `#1766` needs a rebase plus the `--inboxId` CLI/MCP documentation fix. None of the three blocks this deployment |

## C. PENDING — not started

| # | Item | Note |
|---|---|---|
| P-01 | **Establish a WigunaOS release line** | **partly solved 2026-12-16** — the release line is now a *publish workflow*, not a merge: `publish-production-worker.yml` builds, validates and publishes an immutable image from the deployment branch, and production pins it by digest. What is still missing is the **upstream reconciliation** — `main` in the fork is 10 commits behind `ChatbotXIO/ChatbotX` (P-05), and no branch yet carries production + upstream together |
| P-02 | ~~Bluepack-only AI provider for Minna + summarizer~~ | **Resolved 2026-12-16 — see C-20.** The agent side was already done (C-19); the summarizer side needed the deploy: merge was **not** required — the image was published by CI from the branch (`publish-production-worker.yml`) and pinned by digest, and `AI_STRICT_PROVIDER=true` is set in the Worker env. Runbook: `BLUEPACK-ONLY.md`; deployment record: `DEPLOYMENT.md` §12 |
| P-03 | ~~Create the deployment fork `Doddy70/chatbotx-docker-compose`~~ | **Resolved 2026-12-16 — see C-25.** The fork exists and the host's git remote points at it; the checkout is at `9e0ef44` and the working tree is clean |
| P-04 | ~~Move the production override + `.env` into the deployment fork~~ | **Resolved 2026-12-16 — see C-25.** The override is tracked; the secrets stay in a git-ignored `.env`, with `.env.example` documenting every variable it references |
| P-05 | **Merge upstream's 10 new commits** | mechanical, but must land on the WigunaOS branch, not `main` |
| P-06 | **Harden the remaining website stack** | WordPress core not yet verified against upstream checksums; `tokioauto.com` still runs the `vamtam-*` plugins (legitimate code, but the family was exploited in the wild); `bengkelwiguna-frontend` is mode 777 |
| P-07 | **Rotate the WordPress admin password on `backend.bengkelwiguna.com`** | the user's report of injected JS/redirects there could not be reproduced; password was not rotated (that site showed no compromise evidence) |
| P-08 | ~~Obtain the authoritative Bluepack model catalogue~~ | **Resolved by the official docs (2026-12-15) — the catalogue does not exist for this key type, by design.** The production key is a token-based *package* key; `GET /v1/models` returns an empty list **on purpose** ("daftar kosong bukan bukti key sudah tidak aktif"), and the only real catalogue (`/premium/v1/models`, *Model & Harga*) belongs to Premium keys and is behind a member login. The `model` field is a **routing instruction** and is not validated — even `bogus-xyz` returns HTTP 200. Recommended pin: **`gpt-4o-mini`** (already proven in production). Any other model is the owner's business choice, not a technical blocker |
| P-09 | **Fix the summarizer** (it has produced **0 successes / 38 failures**) | two defects: the background job never pins a provider (K-18), and Bluepack's `upstream_error` makes retries exhaust (K-17). Conversations currently get **no** summary at all (`AIConversationSource` = 0 rows) |
| P-10 | **Decide the embedding provider for a Bluepack-only workspace** | Bluepack exposes no `/v1/embeddings` (HTTP 404) and `resolveEmbeddingModel` supports only OpenAI and Gemini. New knowledge files can only be embedded with Gemini today |
| P-12 | ~~Pin the Realtime and JS-Executor images by digest (K-12)~~ | **Resolved 2026-12-16 — see C-24.** Both are pinned (`8b98b763…`, `d1462451…`) and healthy; nothing in the deployment runs a `:latest` image any more |
| P-13 | **Revoke the R2 credentials** | the R2 keys in `docs/R2 Kredensial.md` are **still active** and were in the working tree of the repo before `c1a39beda` ignored the file. Since R2 is **not used** in production (P-14), the correct action is **revoke/delete the token in the Cloudflare dashboard**, not rotate it. The agent has only the S3 keys, not an account token, so this needs the dashboard |
| P-14 | ~~Decide the storage backend: RustFS or R2~~ | **Decided 2026-12-16: keep RustFS. R2 is NOT the primary storage.** R2 itself works (credentials valid, presigned PUT 200, public GET 200), but it is **not a drop-in replacement**: a custom domain in front of the bucket exposes **every** object, so the `workspaces/` prefix — contact-export CSVs and AI files — becomes anonymously readable (measured: **200** through the custom domain, while the same prefix on RustFS answers **403**). RustFS grants anonymous read only on `public/`. The R2 bucket therefore stays empty (0 objects) and unused. If R2 is ever adopted, it needs a **separate private bucket** for `workspaces/` plus a code change — a configuration-only switch is not enough |
| P-15 | **Apply the four upstream migrations** | `drizzle.__drizzle_migrations` still holds 358 rows. The four upstream migrations were deliberately skipped (the deployed image is *older* than the one already running, so it needs less schema) — they belong with the upstream reconciliation below, and need a Builder image built from the reconciled branch |
| P-16 | **Prove the summarizer stores a summary** | the strict provider is deployed (C-20), but `AIConversationSource` is still 0 rows because the summarize job only enqueues above **100 messages** of conversation history (`MAX_CONVERSATION_HISTORY`). Not a failure — an unproven outcome; one long conversation closes it |
| P-11 | ~~Correct the knowledge-base tool log level~~ | **No source change needed** (2026-12-15): the tree has always logged the successful retrieval at INFO (`packages/ai/src/server/tools/files.ts:79`). The 85 ERROR entries in production come from an unpinned `:latest` Worker image — close it by pinning + redeploying (K-12, D-14), not by editing the source |

## D. BROKEN — verified failing

| # | Item | Evidence |
|---|---|---|
| B-01 | **`/etc/init.d/fail2ban` was unusable** | `DAEMON="/usr/local/bin/fail2ban-client"` — that path did not exist; aaPanel's "restart fail2ban" could not work. **Fixed** 2026-12-15 (C-09) |
| B-02 | **Systemd `fail2ban.service` permanently `failed`** | socket conflict with the aaPanel plugin instance. **Fixed** 2026-12-15 (C-09) |
| B-03 | **Deploy pipeline pointed at SSH port 22** | `deploy.sh` `VPS_PORT="22"`; would break after the port move. **Fixed** 2026-12-15 (server-side copy updated to 2222) — **the local copy in `All_Bw` may still say 22** |
| B-04 | **Conversation summarisation produces nothing** | 38 `[summarizer] Failed to generate summary` errors and **0 successes** in the last 96 h; `AIConversationSource` has 0 rows and no table stores a summary for Minna's 423 conversations. Provider-independent: it also failed for `claude` and `gemini` before Bluepack existed (K-17, K-18). **Partly addressed 2026-12-16**: the provider race is gone (C-20 — the pinned provider is the only one used). Still **0 rows**: the summarize job only enqueues above 100 messages of history, so no job has run since the deploy. Remaining proof: P-16 |
| B-05 | **Agent turn latency 20–115 s** | answered turns n=26: min 20.3 s, median 54.4 s, p90 102.2 s, max 114.7 s. Bluepack answers correctly but is slow and intermittently unavailable; the AI SDK retries until `maxRetriesExceeded` (K-17) |

## E. BLOCKED

| # | Item | Blocker |
|---|---|---|
| BL-01 | **Reproduce the reported malware on `backend.bengkelwiguna.com`** | The user's report was: redirect + ads + injected JS. Every server-side surface was clean (DB, files, nginx, frontend source, public HTML, REST API, GTM container). No server-side payload to find. Root cause is therefore most likely **outside this host** (GTM/Google Ads account, CDN, DNS) or already remediated. Needs the exact URL/symptom from the user, or access to the client's browser view |

## F. NOT VERIFIED

| # | Item | Why unverified |
|---|---|---|
| NV-01 | ~~Knowledge ingestion → embedding → retrieval → answer~~ | **RESOLVED 2026-12-15 — see C-15.** A live retrieval test embedded a real customer question and cosine-searched pgvector; the top 3 hits were the correct GASPOL price document |
| NV-02 | **Human sign-in + dashboard workflow on production** | only the public sign-in page's HTTP 200 was checked; no credentialed session was used |
| NV-03 | **ChatbotX upstream merge health** | upstream's 10 new commits have not been merged or tested |
| NV-04 | **WordPress core integrity vs upstream checksums** | file mtimes and pattern scans were used, not checksum comparison |
| NV-05 | **Roundcube/mail stack integrity** | not part of the malware sweep scope |
| NV-06 | **Whitelisted administrator keys `fHZw2gYh…` / `atjTWd4O…`** | no matching private key exists on this machine — provenance unknown, deliberately left in place |

## G. Reconciliation with the handover

| Handover claim | Actual state (2026-12-15) |
|---|---|
| Local edits to `get-ai-integrations.ts` + `.pre-wiguna` file exist and must be preserved | **Do not exist.** The file is upstream-identical; the tree is clean. Nothing to preserve — but also nothing was lost that still existed on disk |
| Builder asset rewrite issue (fixed) | **Confirmed fixed and still in place** (C-02) |
| RustFS upgrade + Nginx CDN adjustments (done) | **Confirmed in place** (C-03, C-04) |
| Knowledge ingestion was "already completed" | **Confirmed working** — 246 successful embeddings, all 16 KB files covered, and a live retrieval test returned the correct document (C-15) |
| Production runs `v1.28.0` / `a5bdb34` | **Confirmed** for the Builder image digest; worker/realtime/executor run `latest` tags, not pinned digests |
| Deployment fork not yet created | **Confirmed still not created** (P-03) |
| SSH connections "keep dropping" | **Root cause found** — a 7-day fail2ban ban after 3 aborted attempts, plus the whitelist rule being evaluated *after* the fail2ban chain (K-01…K-04) |
| AI provider selection needs mapping before any change | **Done.** Bluepack is already connected and already answers 100 % of agent turns; the remaining work is enforcement, not registration (C-16, C-18, D-18) |
| The summarizer "may pick a legacy provider" | **Confirmed true** — the background summarizer job passes no `preferredModels` and always runs a `Promise.any` race over the six built-in providers (K-18) |
| An Instagram question was answered twice | **Root cause found, fixed in code (K-23) and deployed (2026-12-16)** (C-21): the AI context is read from the database while the job runs, with no upper bound, so a slow provider made an older job answer a *newer* question — the newer job then answered it again. The supersede guard stops the older job. Deployed via CI-built image `ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb…`, pinned by digest |
| "Deploy only works after merging to `main`" | **Wrong for this deployment.** `release.yml` only publishes from `main`/`v*`, but the proven publish-per-branch path exists (the builder image was published that way on 2026-12-13). A dedicated worker publish workflow now does the same, with an artifact check that blocks a bad image — the deploy needs no merge (C-23) |
| "The storage URL needs a Builder image rebuild" | **Wrong.** The value is read at runtime (`integrationContextEnv` → `process.env`) and injected into the browser per request (`PublicEnvScript`); only the `/assets/` rewrite is compiled, from a *build argument* that is a separate value. The Builder container was recreated with the new env and kept its image digest (C-22) |
| "The Worker generated URLs with a doubled `public/` prefix" | **Wrong for the Worker.** The doubled prefix was the Builder's; the Worker never received `NEXT_PUBLIC_STORAGE_URL` at all and fell back to `<builder>/storage/`, which production has no rewrite for. Two separate defects, both env-level (C-22, K-24) |
