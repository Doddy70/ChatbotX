# WigunaOS V2 — Known Issues

> Severity is stated, evidence is given, and the root cause is marked **PROVEN** when it was
> demonstrated, or **SUSPECTED** when it is a hypothesis. "Fixed" items are retained so the
> reasoning is not lost.

---
## K-01 — SSH sessions blocked for 7 days by fail2ban — **PROVEN ROOT CAUSE** · FIXED

**Symptom.** SSH connections "keep dropping"; in the worst case the operator cannot log in
at all for a week.

**Root cause (proven).** The `sshd` jail in `/etc/fail2ban/jail.local` had
`bantime = 604800` (7 days) with `maxretry = 3` and `findtime = 600`.

**Why an ordinary user hits it.** The stock fail2ban `sshd` filter matches *aborted* sessions
as failures — see `mdre-normal-other` in `/etc/fail2ban/filter.d/sshd.conf`:

```
^<F-NOFAIL>(?:Connection (?:closed|reset)|Disconnect(?:ed|ing))</F-NOFAIL>%(__authng_user)s <ADDR>...
```

A `Ctrl+C` during authentication, a client-side timeout, a wrong username, or a probe that
disconnects all count toward the 3-strike budget. Three such events inside 10 minutes =
a 7-day ban.

**Evidence.** `fail2ban-client get sshd bantime` → `604800`; `get sshd maxretry` → `3`;
`status sshd` → `Total banned: 318`, `Currently banned: 252` at the time of investigation.

**Fix.** `bantime` → 3600, `maxretry` → 5, `findtime` → 900, plus `ignoreip` for the
operator's ISP ranges (K-02). Reloaded; 3 bans inside the ignore range were released on
reload (249 → then 204 as older bans expired).

---
## K-02 — Operator IP changes between sessions — **PROVEN** · MITIGATED

The operator's public IP rotates across `114.12.2.0/24`, `114.12.6.0/24` and `182.8.0/24`
(24 addresses were individually whitelisted in aaPanel's ipset). Any new address that
happened to be banned — or was never whitelisted — behaved as a random outage.

**Fix.** `ignoreip = 127.0.0.1/8 ::1 114.12.0.0/16 182.8.0.0/16` on the `sshd` jail, plus
the whitelist ACCEPT rule moved ahead of the fail2ban chain (K-04).

---
## K-03 — Legitimate sessions counted as attacks (whitelist ordered after fail2ban) — **PROVEN** · FIXED

**Root cause (proven).** `iptables -L INPUT --line-numbers` showed:

```
1  f2b-fail2ban
2  DROP     … aapanel.ipv4.blacklist
3  ACCEPT   … aapanel.ipv4.whitelist     <-- whitelist evaluated AFTER the ban chain
```

OpenSSH's own `MaxStartups` random-drop (see K-05) and fail2ban's REJECT both land before
the whitelist is consulted, so a whitelisted, legitimate operator could still be refused.

**Fix.** The whitelist ACCEPT was inserted as INPUT rule 1 and the rule persisted by
`wiguna-f2b-whitelist-order.service` (enabled, oneshot, runs after `network-online` and
`fail2ban.service`).

---
## K-04 — Brute-force traffic on SSH port 22 — **PROVEN** · FIXED

The host was reachable on the default SSH port and accumulated 318 bans from scanner
traffic, which both triggered K-01 and saturated the unauthenticated-connection pool.

**Fix.** SSH moved to **2222** (port 22 removed from `sshd_config`, UFW rule for 22 deleted,
`2222/tcp` allowed); the fail2ban jail port follows to 2222; `MaxStartups` raised to
`50:30:100`; `LoginGraceTime` 120 → 30; `MaxAuthTries` 6 → 4; `PasswordAuthentication no`;
`X11Forwarding no`; `ClientAliveInterval 300` / `ClientAliveCountMax 2`.

**Residual.** 22/tcp is still allowed in the aaPanel panel firewall (`IN_BT` chain is
empty, so it is not a live rule) — harmless, but a future panel edit could re-open it.

---
## K-05 — `MaxStartups` random connection drops under scanner load — **PROVEN (mechanism)** · MITIGATED

**Root cause (proven mechanism, plausible trigger).** `sshd -T` reported
`maxstartups 10:30:100` (the default). With hundreds of bots connecting constantly, once
10 unauthenticated connections are in flight OpenSSH starts dropping new connections
randomly — which presents to a legitimate user exactly as "the SSH connection keeps
dropping". No `drop connection #N from` lines appeared in the 14-day journal, so this was
not the *dominant* cause on this host, but it was a real amplifier and is now removed.

**Fix.** `MaxStartups 50:30:100`.

---
## K-06 — Duplicate fail2ban owners; the systemd unit could never succeed — **PROVEN** · FIXED

`systemctl status fail2ban` showed `Active: failed (Result: exit-code)` since 2026-12-14,
with the control process failing to reach the socket. Root cause: aaPanel's plugin owns the
socket (`socket = /www/server/panel/plugin/fail2ban/fail2ban.sock` in
`/etc/fail2ban/fail2ban.conf`) and started its own instance; the stock systemd unit tried to
start a second instance on the same path. Underneath that, `/etc/init.d/fail2ban` pointed
`DAEMON` at `/usr/local/bin/fail2ban-client`, **which does not exist** — so aaPanel's own
"restart fail2ban" path was also broken.

**Fix.** Stock unit disabled **and masked**; new `wiguna-fail2ban.service` is the single
boot owner (same command line as aaPanel's plugin, idempotent); `/etc/init.d/fail2ban`
`DAEMON` repaired to `/www/server/panel/pyenv/bin/fail2ban-client`.

---
## K-07 — Foreign SSH key accepted on the production host — **PROVEN** · FIXED

`/root/.ssh/authorized_keys` and `/home/administrator/.ssh/authorized_keys` both contained
fingerprint `SHA256:m8YTyC+sLIV45IJLAksdPxOb7DAcSoFgzt1SOz922R0`
(comment `root@server.bengkelwiguna.com`). The matching private key existed locally at
`Documents/GitHub/All_Bw/temp_key.pem` and `autospa/.cache/live_key3.pem` — it was the key
used by the website deploy pipeline.

Per explicit instruction (2026-12-15) this key is **blocked**: it was removed from both
`authorized_keys` files and re-tested (`Permission denied (publickey)`). A replacement
deploy keypair was created and the local `temp_key.pem` rotated (revoked copy retained as
`temp_key.pem.revoked-20261215`).

**Residual.** `autospa/.cache/live_key3.pem` still holds the revoked key — it is a cache
file in another project and was deliberately left untouched. It is now inert.

---
## K-08 — Credentials stored inside the repository working tree — **PROVEN** · FIXED

`.key.md` (aaPanel root password + production SSH private key) sat in the repository root,
untracked but **not** git-ignored — one `git add .` away from being committed.

**Fix.** Moved to `~/.ssh/wiguna-prod-credentials.md` (mode 600), removed from the repo,
and `.key.md` / `*.key.md` added to `.gitignore`.

---
## K-09 — Compromised WordPress administrator accounts on `tokioauto.com` — **PROVEN** · FIXED

Two administrator accounts existed that the site owner confirmed were **not** theirs:

| Login | Email | Created | Notes |
|---|---|---|---|
| `autologin` | `autologin@cloudpages.cloud` | 2026-02-11 | had an active `session_tokens` row — it had been logged in |
| `super` | *(empty)* | 2026-09-08 | administrator, no email |

`cloudpages.cloud` is characteristic of Cloudflare Pages phishing/backdoor campaigns.

**Fix.** Both users and their usermeta deleted; all `session_tokens` invalidated; the
remaining admin (`Auto Detailing`) password reset (new password stored root-only at
`/root/.secure/tokioauto-wp-admin.txt`, mode 600, never printed); all eight WP salts
rotated to invalidate all cookies and nonces. `wp-config.php` backed up before the change.

**Residual.** `tokioauto.com` still runs `vamtam-elementor-integration-b` and
`vamtam-importers-e`. Their file contents are legitimate (they fetch
`updates.vamtam.com` / `vamtam.com`), but the Vamtam updater was the delivery mechanism in
a real-world WordPress campaign. Not removed, because it is a functioning plugin on a live
site and removal could break the front end — **recommended for review** (P-06).

---
## K-10 — Reported JS injection / redirect on `backend.bengkelwiguna.com` — **NOT REPRODUCIBLE** · OPEN

**Reported symptom.** The site owner observed redirects/adverts and injected JavaScript on
`backend.bengkelwiguna.com`.

**Everything checked, and its result**

| Surface | Result |
|---|---|
| WordPress DB `wp_options` | no `base64` / `eval` / `atob` / `document.write` / injected `<script>` |
| `wp_posts.post_content` | only one post, contains legitimate article markup |
| `wp_postmeta` | only legitimate YouTube oEmbed iframes |
| `wp_users` | one user only (`superadmin`, info@bengkelwiguna.com) |
| `wp-content/` files | no obfuscated payload; matches were legitimate plugins (ACF Pro, rank-math, mcp-adapter, bw-headless-cms) |
| `wp-content/uploads` | zero PHP files |
| Theme `headless-wp-theme-1` | clean (the `template-parts\content.php` filenames are a Windows zip-extraction artifact, present on the sibling site too) |
| Nginx vhost | no `sub_filter`, no injected `return 30x` |
| Public HTML (`/` and `/blog`, `/produk`) | no injected hosts; only GTM/YouTube/Facebook/Instagram |
| WordPress REST API | clean content |
| Next.js frontend `src/` | no `eval`/`atob`/`document.write`; external hosts all legitimate |
| GTM container `GTM-WKKBRC8X` | loads only standard Google Ads/GA4 endpoints |

**Assessment.** With no server-side artefact, the most likely explanations are: the
injection lives **outside this host** (a compromised GTM/Google Ads account, CDN, or DNS),
or it was already remediated before this audit. **Not verified** either way — it cannot be
confirmed without the exact URL and the client's observed redirect target (BL-01).

---
## K-11 — Knowledge retrieval verified working end-to-end (2026-12-15) — **RESOLVED**

The handover recorded a `No embedding provider configured` log and a `processAIFile` job
that later "completed". A completed job does not prove embeddings were produced or
recalled. **This has now been proven with a live retrieval test.**

**Verified facts (production, 2026-12-15)**

| Check | Result |
|---|---|
| `AIEmbedding` rows | **246**, every one with `status = success` |
| Embedding dimension | **1536** (`gemini-embedding-001`, Gemini's `outputDimensionality`) |
| Coverage | all **16** knowledge files have chunks (6–47 chunks per file) |
| Ingestion window | 2026-12-13 09:40 → 15:11 UTC, all `processingRun.status = success`, `error = null` |
| Chunking | `{"strategy":"markdown","chunkSize":1000,"overlapSize":200,"chunkerVersion":1}` |
| **Live retrieval test** | embedded the question *"Berapa harga paket GASPOL dan apa saja isinya?"* via Gemini, then cosine-searched `AIEmbedding` in SQL → **top 3 hits all from `KB_Promo_04_Paket_GASPOL_Bengkel_Wiguna.pdf`** (cosine 0.2514 / 0.2603 / 0.2682), returning the correct GASPOL price and upgrade content |
| Retrieval in the live agent | 25 `search_knowledge_base` tool calls in the last 24 h, `toolErrorsCount = 0`, `toolResultsCount` 1–2 |

**Conclusion.** The knowledge path (upload → extract → chunk → embed → store → retrieve →
answer) **works**. The earlier `No embedding provider configured` message refers to the
*fallback* path only: `resolveEmbeddingModel` prefers OpenAI, finds no `IntegrationOpenai`
row, and falls through to the Gemini integration. That is by design, not a defect.

**Related constraint — embeddings cannot move to Bluepack.** `resolveEmbeddingModel`
(`packages/ai/src/server/embedding-model.ts`) supports exactly two providers: `openai` and
`gemini`. Bluepack exposes **no `/v1/embeddings` endpoint** (verified: HTTP 404 on
`/v1/embeddings`, `/embeddings`). A strictly Bluepack-only workspace therefore **cannot
embed new knowledge** unless Bluepack adds an embeddings API. See K-16.

---
## K-12 — No pinned digests for the Worker, Realtime and JS-Executor images — **PROVEN** · **FIXED 2026-12-16**

The Builder runs a pinned digest (`sha256:3d06268b193c…`), but `chatbotx-worker`,
`chatbotx-realtime` and `chatbotx-javascript-executor` run `:latest` tags. A rebuild of the
upstream image would change production behaviour without a deliberate deployment. **Not
changed** — pinning them requires a deliberate release decision.

---


**Fixed 2026-12-16.** Every application image is now pinned to an immutable digest:

| Service | Digest |
|---|---|
| `builder` | `sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29` |
| `worker` | `sha256:e2e446bb886aa66aeb3172ab90b191397d4ebb4b91983f58a272554f95da3632` |
| `realtime` | `sha256:8b98b7633083099535f1d1f36f6bb034dd5fe0000afd4c84e83bba4e66d95e80` |
| `javascript-executor` | `sha256:d1462451f54edf5cfe295d48287253e63a4af36f91dae991a73c0dd44622ab9f` |

The last three come from the CI publish workflows (C-23), each of which refuses to publish
an image whose artifact does not carry what the container needs. A digest is the
deployment's unit of reproducibility: a tag can be re-pushed under the deployment at any
time, a digest cannot. The digests are recorded in the deployment fork's
`docker-compose.production.yml`, which is now tracked (C-24).

**Nothing in the deployment runs an unpinned image any more** — verified with
`docker ps --format '{{.Image}}' | grep ':latest'` → no match.

---
## K-13 — `bengkelwiguna-frontend` is world-writable — **OPEN**

`/www/wwwroot/bengkelwiguna-frontend` is `drwxrwxrwx` (mode 777) and owned by
`administrator`. Any process that can write there can alter the public site, including
injecting JavaScript into the pages that render WordPress content — the exact symptom
reported in K-10. **Not changed** because the deploy pipeline (`rsync`, PM2) depends on the
current ownership and permissions.

---
## K-14 — `systemd fail2ban` mask and the aaPanel panel UI can diverge — **OPEN, LOW**

Because the stock unit is masked and `wiguna-fail2ban.service` owns the process, the
aaPanel panel's "restart fail2ban" button goes through `/etc/init.d/fail2ban`, which now
works again but is a **second** lifecycle path for the same socket. If aaPanel ever
rewrites that init script, the mask may need revisiting.

---
## K-15 — `autospa/.cache/live_key3.pem` still holds a revoked key — **OPEN, LOW**

See K-07. The key is inert (removed from the server), but the local file should be cleaned
up by its owning project.
---

## K-16 — Bluepack has no embeddings endpoint and no model catalogue — **PROVEN** · PARTIALLY CLOSED 2026-12-15

**Verified 2026-12-15 against `https://ai.bluepack.my.id/v1`:**

| Check | Result |
|---|---|
| `GET /v1/models` | HTTP 200 but **`{"data":[],"models":[]}`** — empty catalogue |
| `POST /v1/embeddings` | **HTTP 404** |
| `POST /v1/chat/completions` | works (`gpt-4o-mini` returned `"OK"` in 4–6 s on 3/3 calls) |
| `GET /v1/usage` | `{"quota_mode":"token","token_limit":115000000,"token_remaining":93252463,"expires_at":"2027-01-12","percent_token":19}` |
| Intermittent failure | one call returned `{"error":{"message":"Model provider temporarily unavailable. Please try again.","type":"upstream_error"}}` while the next calls succeeded |

**Consequences**

1. **Embeddings must stay on Gemini** (K-11).
2. **Bluepack is intermittently unavailable**, which is the direct cause of K-17.

### The empty catalogue is by design (verified 2026-12-15)

The official documentation (`https://ai.bluepack.my.id/docs/api/models`,
`/docs/paket/multitools`, `/docs/base-urls`, `/docs/products`) states:

- the production key is a **token-based package key** (*Token Based / MultiTools*:
  "Unit token paket", protocol **Chat Completions**, base URL `https://ai.bluepack.my.id/v1`);
- for that key type both package routes — `GET /v1/models` and `GET /codex/v1/models` —
  return `{"data":[],"models":[]}`, and the docs say explicitly:
  **"daftar kosong bukan bukti key sudah tidak aktif"** (an empty list is not proof the
  key is dead);
- the **catalogue that does exist** is `GET /premium/v1/models`, which lists the models
  active in a **Premium** key's scope with their `protocols` — and the portal page
  *Model & Harga* (`/member/premium?view=models`) is **behind a member login**. This
  deployment uses a package key, so it is not the applicable catalogue;
- for Chat Completions on a package key the model is taken from
  `docs/api/chat-completions`: *"Gunakan `bluepack-test` untuk uji HTTP dengan key paket
  yang mendukung Chat Completions. Ini alias untuk pengujian, bukan nama model
  upstream."*

**Model ids for a package key are therefore a routing instruction, not a catalogue
lookup.** Verified live against the production key on 2026-12-15:

| Requested `model` | HTTP | Response `model` | Note |
|---|---|---|---|
| `gpt-4o-mini` | 200 | `gpt-4o-mini` | **proven in production** (160 Bluepack answers) |
| `claude-sonnet-4-6` | 200 | `claude-sonnet-4-6` | accepted |
| `gpt-5.4-mini` | 200 | `gpt-5.4-mini` | accepted |
| `bluepack-test` | 200 | `bluepack-test` | documented test alias |
| `bogus-xyz` | **200** | `bogus-xyz` | **the field is not validated** — the gateway forwards it and echoes it back |
| *(empty)* | 200 | **`claude-3-5-sonnet-20241022`** | the gateway substitutes its own default when the field is empty |

**Consequences**

- The empty `GET /v1/models` is **not a defect to fix** and not evidence of a broken
  key — it is the documented behaviour of a package key. P-08 is therefore **not
  blocking**: the recommended pin is `gpt-4o-mini` (already proven), and any other
  model is a **business choice by the owner** from the portal's *Model & Harga*, not a
  technical lookup.
- The `MODEL_ID` placeholder (K-20) does not break requests precisely because the field
  is not validated — but it is meaningless to an operator and should still be replaced.

---
## K-17 — Bluepack upstream instability → 100 % summarizer failure and 20–115 s agent latency — **PROVEN** · OPEN

**Evidence (production, last 96 h)**

| Signal | Value |
|---|---|
| `[summarizer] Failed to generate summary` | **38 occurrences, 0 successes** (provider `claude` 23, `openaiCompatible` 6, `gemini` 4 in the sampled window) |
| Error kinds | `AI_APICallError` (Anthropic, when Claude was still connected) and `AI_RetryError / maxRetriesExceeded` on `https://ai.bluepack.my.id/v1/chat/completions` |
| Agent latency, answered turns (n=26) | min **20.3 s**, median **54.4 s**, p90 **102.2 s**, max **114.7 s** |
| Direct Bluepack probe (3 calls) | 4 s, 6 s, 5 s — fast and correct |
| Bluepack error seen in the same window | `Model provider temporarily unavailable` (`upstream_error`) |

**Root cause.** Bluepack answers the agent correctly but is slow and intermittently
unavailable. The AI SDK retries until `maxRetriesExceeded`, which is why a single
summarizer call can take tens of seconds and then fail outright. The observed
`upstream_error` is a provider-side condition, not a credential or configuration problem
(the same key succeeds seconds later).

**Impact.** Conversation summarisation is **not working at all** in this deployment: no
summary is produced, `AIConversationSource` has **0 rows**, and no table stores a
conversation summary for Minna's 423 conversations. 338 of them have
`aiContextLastMessageId` set, so the agent context is being maintained by other means,
but the summarised-history feature is effectively off.

**Not a Bluepack-only problem.** The same summarizer code path failed for `claude` and
`gemini` before Bluepack existed, so the summarizer has been unreliable on this workspace
independently of the provider choice. This is a pre-existing defect in the summarizer
path (K-18), which the provider change only exposes more clearly.

---
## K-18 — Summarizer falls back to any built-in provider, and the background job never pins one — **PROVEN (code) + CONFIRMED (runtime)** · **FIXED IN CODE 2026-12-15 — DEPLOYED 2026-12-16**

**Code path** (`packages/ai/src/server/services/summarizer.ts`)

1. `resolvePreferredProviderResult` (L168-211) walks `preferredModels` and returns the
   first that has an `autoReply: true` integration — **if none matches it returns `null`**.
2. `summarizeConversation` (L72-85) then evaluates
   `preferredProviderResult ?? legacyProviderResult ?? openaiCompatibleAutoReply`.
3. `legacyProviderResult` (L53-70) is a **`Promise.any` race over all six built-in
   providers** (`openai`, `gemini`, `claude`, `deepseek`, `openrouter`, `muse`) — a race,
   not an ordered scan, so the winner is whichever DB read resolves first.
4. **The background job never pins a provider.** `apps/worker/src/ai-agent/handlers/summarize-conversation.ts:141-145`
   calls `summarizeConversation` **without** `preferredModels` (the job payload carries
   only `{ conversationId }`), so it always takes the legacy race.

**Runtime confirmation.** Summarizer failures are logged with provider `claude` and
`gemini` — i.e. the race did select non-pinned providers. The handover's claim that "the
summarizer can select a legacy provider" is therefore **true**, and it is the mechanism
behind the "no implicit fallback" requirement.

**This is the single most important gap for the Bluepack-only target.** Pinning
`AIAgent.models` to one entry is *not* sufficient on its own; the summarizer needs an
explicit pin plus a strict mode that fails instead of silently degrading.

### Resolution in code (2026-12-15, branch `docs/wigunaos-onboarding`)

Implemented, **not deployed** — production still runs the old summarizer until a release
carries this change (see P-01/P-05).

| Change | File |
|---|---|
| `summarizeConversation` accepts `strictProvider`; in strict mode it uses **only** the pinned model, skips the six-provider `Promise.any` race *and* the OpenAI-compatible auto-reply fallback, and logs an error when the pinned provider is unavailable (the previous summary is kept) | `packages/ai/src/server/services/summarizer.ts` |
| `aiContextService.getOrInitContext` forwards `strictProvider` to the inline summarization | `packages/ai/src/server/services/ai-context-service.ts` |
| The background job resolves the **default AI Agent's pinned models** itself and passes them as `preferredModels` | `apps/worker/src/ai-agent/lib/pinned-models.ts`, `apps/worker/src/ai-agent/handlers/summarize-conversation.ts` |
| The two inline paths (automated response, generate-text-agent step) pass the same pin and the same flag | `apps/worker/src/integration/handlers/automated-response/index.ts`, `apps/worker/src/integration/handlers/generate-text-agent/index.ts` |
| Opt-in switch, **default off** ⇒ every existing workspace keeps the historical chain | `AI_STRICT_PROVIDER` in `apps/worker/src/env.ts` |

Strict mode applies only to a workspace whose default AI Agent pins at least one model;
a workspace without a pin keeps the old behaviour (and logs nothing). Tests:
`packages/ai/__tests__/summarizer-strict-provider.test.ts`,
`apps/worker/__tests__/summarize-conversation-strict-provider.test.ts`.

**Live confirmation that the race is still running in production (2026-12-15, after
the code was committed but before it was deployed).** The deployed Worker — the
unpinned `:latest` image (K-12) — still logs the six-provider race:

| Summarizer target in the last 48 h | Occurrences |
|---|---|
| `https://api.anthropic.com/v1/messages` (`provider: claude`) | 23 |
| `https://generativelanguage.googleapis.com/…/gemini-3.5-flash` (`provider: gemini`) | 12 |
| `https://ai.bluepack.my.id/v1/chat/completions` (`provider: openaiCompatible`) | 20 |
| `[summarizer] Failed to generate summary` | **33** |

So the fix is **implemented but not in effect**: closing this gap requires deploying a
release that contains it (P-01/P-05) and setting `AI_STRICT_PROVIDER=true`.

**Deployed 2026-12-16 — the race is gone.** The Worker now runs the CI-built image
`ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb…` with `AI_STRICT_PROVIDER=true` in
its environment. Runtime evidence, same log line as above but after the deploy:

```
{"provider":"openaiCompatible","modelId":"gpt-4o-mini","providerIndex":0,
 "providerCount":1,"durationMs":28982,"responded":true,
 "msg":"[automated-response] fallback chain provider attempt (slow)"}
```

`providerCount` was **8** before (the eight-entry chain of the old agent
configuration) and is **1** now — the chain holds exactly the pinned model, and
the provider that answered is the pinned one. Over the first hour after the
deploy, every answered turn in `AnalyticsBotMessageEvent` carries
`aiProvider = openaiCompatible`; no `claude` and no `gemini` turn appears.

**Still open.** The strict mode makes the summarizer *use* the pinned provider, but
no summary has been stored yet (`AIConversationSource` was still 0 rows when this
entry was written) and no `[summarizer]` line appeared in the log within the first
minutes after the deploy. The reason is not a failure: the summarize job is
enqueued only when a conversation's history passes **100 messages**
(`MAX_CONVERSATION_HISTORY = 100`, `packages/ai/src/constants/index.ts:163`;
checked at `ai-context-service.ts:488`), and no production conversation has
reached that length since the deploy — so **no summarize job ran at all**. The
remaining proof needs one conversation above the threshold; that is tracked in
`HANDOFF-SESSION-4.md` §7, not closed here.

---
## K-19 — The fallback chain silently reorders itself by configuration, not by intent — **PROVEN (runtime)** · **FIXED 2026-12-15 (production data change)**

`AIAgent.models` for Minna is an **ordered list of 8 entries**, and the runtime tries
them in order, skipping any whose provider has no integration or whose integration has
`autoReply = false` (`apps/worker/src/lib/ai/reply-model.ts:41-92`).

**Observed production state (2026-12-15)**

| Idx | Entry | Integration state | Result |
|---|---|---|---|
| 0 | `gemini-3.5-flash` (gemini) | row exists, `autoReply = false` | **skipped** |
| 1 | `gpt-5.4-mini` (openai) | no `IntegrationOpenai` row | **skipped** |
| 2 | `claude-sonnet-4-6` (claude) | no `IntegrationClaude` row | **skipped** |
| 3 | `deepseek-flash` (deepseek) | no row | **skipped** |
| 4 | `openai/gpt-5.4-mini` (openrouter) | no row | **skipped** |
| 5 | `muse-spark-1.3` (muse) | no row | **skipped** |
| 6 | openaiCompatible `nvidia/llama-3.3-nemotron-super-49b-v1.5` | `enabled = false`, `autoReply = false` | **skipped** |
| 7 | openaiCompatible `gpt-4o-mini` (Bluepack, integration `11821528908042617`) | `enabled = true`, `autoReply = true` | **answers** |

**Conclusion — the target is already effectively in place, but only by accident.**
Production agent replies are served **100 % by Bluepack** today: every other entry is
skipped. But nothing *enforces* it:

- flipping `autoReply` on the Gemini integration would put Gemini **first** in the chain
  (it already answered 3 times on 2026-12-14 at `providerIndex = 0`);
- Claude answered 50 turns on 2026-12-14 before its integration row was removed — the
  provider set is mutable at runtime from the builder UI;
- the summarizer ignores the chain entirely (K-18).

**Recommended fix (T-01):** replace the 8-entry array with a single Bluepack entry and
add an explicit strict/pinned setting, so the behaviour is intentional and survives
configuration changes elsewhere.

### Applied 2026-12-15 (production data change)

`AIAgent.models` for the default agent *"Minna"* was reduced from **8 entries to 1**:

```json
[{"kind":"openaiCompatible","integrationId":"11821528908042617","model":"gpt-4o-mini"}]
```

The integration's `defaultModel` was changed from the placeholder `MODEL_ID` to
`gpt-4o-mini` (K-20). The original array is backed up at
`/opt/chatbotx/backups/minna-agent-models.pre-bluepack-pin.20261215-232944.json`
— restoring it is a single `UPDATE`.

**No reply path changed:** all 7 removed entries were already skipped (no integration
row, or `autoReply = false`), and the Gemini integration is still `autoReply = false`
(id `11823229255816396`). What changed is that the chain is now length 1 **by intent**:
flipping `autoReply` on Gemini can no longer put Gemini in front of Bluepack, because
Gemini is no longer in the list.

The **summarizer** half of this gap is separate and still open — it ignores the chain
entirely and runs its own race (K-18).

---
## K-20 — `MODEL_ID` placeholder stored as Bluepack's default model — **PROVEN** · OPEN (cosmetic, not a failure)

`IntegrationOpenaiCompatible.defaultModel` for Bluepack = **`MODEL_ID`** (a literal
placeholder, not a model id — it is the placeholder from Bluepack's own cURL example).
The agent's own `models` array supplies an explicit `gpt-4o-mini`, so normal replies are
unaffected — but `packages/ai/src/server/services/summarizer.ts` reads
`integration.defaultModel` in its third fallback branch, so a path that reached it would
request a model named `MODEL_ID`.

**Correction (verified live 2026-12-15):** the request **would not have failed**. The
Bluepack gateway does not validate the `model` field — a nonsense name (`bogus-xyz`)
returns HTTP 200 with the name echoed back (see K-16). So this is a **cosmetic/
operability** defect, not a live failure: the placeholder is meaningless to an operator
reading the integration card, and it hides which model the workspace actually uses.

**Fix:** set `defaultModel` to the model the workspace is pinned to — `gpt-4o-mini`
unless the owner chooses another one from *Model & Harga* in the member portal. This is
the same value that belongs in the agent's `models` array (see `BLUEPACK-ONLY.md`).

---
## K-21 — 85 knowledge-base tool successes are logged at ERROR level — **PROVEN (production logs)** · **CORRECTED 2026-12-15 — NOT IN THIS TREE** · OPEN (deployment)

The worker logs `{"level":"ERROR", "msg":"[knowledge-base] tool: formatted output "}`
**85 times in 48 h** alongside 1 × `"[knowledge-base] tool: no results found"`. These are
**successful** retrievals (the 25 `search_knowledge_base` calls reported
`toolErrorsCount = 0`). The message text is a success path; only the level is wrong.

**Impact:** log-based alerting and any on-call triage will show a wall of false ERROR
entries from a **working** feature. Fix the level in the knowledge-base tool logger.

### Correction (2026-12-15, verified in the repository)

**This tree does not have the defect.** `packages/ai/src/server/tools/files.ts:79` logs the
successful retrieval with `logger.info(...)` — and it always has: the string
`"[knowledge-base] tool: formatted output sent to AI"` was introduced in `65488ec76` at
INFO level, and the file was not changed afterwards. The only `logger.error` in that file
is the `catch` block around the tool setup (a real failure).

**Therefore the ERROR entries come from a deployed image built from a *different* tree** —
consistent with K-12: the Worker runs the unpinned `:latest` tag, so it can drift from the
reviewed source. The fix is **not** a source change; it is pinning and redeploying the
Worker image (D-14 / P-01), then confirming the log level in the new build.

**Consequence for D-21/P-11:** the planned one-line log-level change is **not needed** in
this repository — there is nothing to change. The production symptom is a deployment-drift
problem, which makes K-12 (unpinned Worker/Realtime/JS-Executor images) the actual root
cause to close.

---
## K-22 — Bluepack is wired in as `openaiCompatible` with preset `custom` — **VERIFIED** · NOTE

The Bluepack connection exists as `IntegrationOpenaiCompatible` (integration
`11821528907977611`, satellite `11821528908042617`), preset `custom`, baseURL
`https://ai.bluepack.my.id/v1`, named *"Bluepack Multi Tools"*.

This is the **cheap and correct shape** for the target: no new provider enum, no new
table, no migration. The `custom` preset is the only one that allows a free-form model id
(`allowCustomModelId: true` in `packages/ai/src/openai-compatible/presets.ts`), which is
exactly what an OpenAI-compatible endpoint with a non-public model catalogue needs.

**Consequence for planning:** Track A (OpenAI-compatible preset) is sufficient for the
Bluepack-only goal. Track B (first-class built-in provider) would require a new enum
member, a new table, a migration, and updates to every `Record<AIProvider, …>` map — for
no functional gain. **Recommendation: stay on Track A** (see `DECISION_LOG.md` D-18).

---
## K-23 — One Instagram question was answered twice — **PROVEN (production data)** · **FIXED IN CODE 2026-12-15 — DEPLOYED 2026-12-16**

**Symptom.** On 2026-12-15 a customer asked one question on Instagram and the bot answered
it twice (conversation `11825173874565394`, contact inbox `11825173874434135`).

**Timeline (production `Message` rows).**

```
14:28:55.157  contact  "Min"                                     ← inbound #1
14:28:55.318  user     "Halo, terima kasih sudah menghubungi..."  (default reply)
14:29:14.856  contact  "Klo cek pake shaking machine brp biayanya?" ← inbound #2
14:30:52.706  bot      "Biaya cek kaki-kaki dengan Kyoto..."       ← BALASAN #1
14:31:16.669  bot      "Biaya cek kaki-kaki pakai Kyoto..."        ← BALASAN #2 (duplikat)
```

**Root cause (proven, not a hypothesis).** Three explanations were checked against the
production data, and two were ruled out:

1. *A duplicated Instagram webhook* — ruled out: `GROUP BY contactInboxId, sourceId HAVING
   count(*) > 1` over the last 5 days returns **0 rows**, and the two replies were
   triggered by **two different** message ids.
2. *A retried job* — ruled out: the worker log between 14:30:50 and 14:31:40 holds no error
   and no retry.
3. *The actual cause*: **the AI context is read from the database while the job runs, with
   no upper bound** (`findAIContextMessages` takes only a marker and a lower time bound).
   The job of inbound #1 started at 14:30:00 — *after* inbound #2 was already stored — so
   its context contained inbound #2 and the model answered **inbound #2**. The job of
   inbound #2 then ran and answered the same question again.

**Consequence.** Provider latency is what widens the window: a fast provider usually
answers before the next customer message arrives. Bluepack at 20–115 s (K-17) makes the
overlap the normal case, so this is a Bluepack-triggered incident over a generic defect —
the layer that has to hold the invariant is the shared automated-response path, not the
Instagram integration.

**Fix (this tree).** A supersede guard in the shared automated-response path
(`apps/worker/src/integration/handlers/automated-response/`): before the AI reply is sent,
the job compares the AI context it is about to use with the message that triggered it.

- The context holds a **customer** message newer than the trigger → the answer this job
  would produce is the answer to that newer message, and the newer job sends it too → the
  job stops. One inbound message, one reply.
- The context holds an **outgoing** message newer than the trigger → the customer was
  already answered → a retried job does not answer a second time.

The guard reads the same context the model reads, so it needs no extra query, and it is
content-agnostic: two different messages with identical text are both answered, and the
same question asked later is answered again. It returns before the default-reply fallback,
so a silenced job does not send a canned line either.

**Deployed 2026-12-16.** The Worker image built by CI from this branch
(`ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb…`, tag
`production-wiguna-14deb5fa18fb`) now runs in production, pinned by digest in
`docker-compose.production.yml`. The guard is inside the running container
(`grep` on `/app/apps/worker/dist` finds the marker string
`"[automated-response] reply skipped: the AI context moved past the trigger
message"`), and the CI job refuses to publish an image that does not contain
it. The duplicate itself cannot be forced on demand — it needs a slow provider
*and* a second customer message inside the window — so the runtime proof is
the artifact check plus the absence of any duplicate reply in the Worker log
since the deploy. See `HANDOFF-SESSION-4.md` §3.

---

## K-24 — Image upload URLs carry the `public/` prefix twice, and the Worker had no storage base at all — **PROVEN (live curl against production)** · **FIXED IN PRODUCTION 2026-12-16**

**Symptom.** Images uploaded or referenced by the platform resolve to a URL that
404s, and outbound media (WhatsApp images) fails with
`Unable to verify outbound media URL` (`downloadFailed`, HTTP 404).

**Root cause (proven, not a hypothesis).** `NEXT_PUBLIC_STORAGE_URL` in
production is

```
https://cdn.api.bengkelwiguna.com/chatbotx/public/
```

but every stored object key **already** starts with `public/` — e.g.
`public/space/<workspaceId>/media-library/<id>` and
`public/instagram/<workspaceId>/<integrationId>/<date>/<id>.jpg`.
`getPublicFileUrl` (`packages/utils/src/storage.ts`) joins the key onto the
base, so the base's `public/` is duplicated → `/chatbotx/public/public/...`.

The base that the code expects is the **bucket root** (`…/chatbotx/`), not
`…/chatbotx/public/`. The code says so explicitly: *"e.g. the bucket in
`https://cdn.example.com/chatbotx/`"*. The presigned URLs
(`packages/filesystem/src/lib/uploader.ts`) and the `/storage/:path*` rewrite
(`apps/builder/next.config.ts`) both build `S3_ENDPOINT + "/" + S3_BUCKET + key`
— the bucket root.

**Second defect, found on 2026-12-16 — the Worker never received the variable
at all.** `x-common-vars` in the production `docker-compose.yml` does not
define `NEXT_PUBLIC_STORAGE_URL`, and the `worker` block of
`docker-compose.production.yml` did not add it either. So in the Worker the
storage base fell back to `deriveUrls()`' default —
`NEXT_PUBLIC_BUILDER_URL + "/storage/"` = `https://api.bengkelwiguna.com/storage/`
(`packages/business/src/platform/derive-urls.ts`). Production has **no
`/storage/:path*` rewrite**: `next.config.ts` returns only `alwaysRewrites`
when `NODE_ENV !== "development"`, and the production image's
`routes-manifest.json` confirms it (`/assets/`, `/t/template`,
`/zalo_verifier` — no `/storage/`). Every Worker-generated media URL therefore
404'd for a second, independent reason.

That is why the Worker's `Unable to verify outbound media URL` was **not** the
doubled prefix: the Worker was not even building a prefixed URL. Both defects
had to be fixed for the media path to work.

**Live evidence (2026-12-16).** Key
`public/space/11820687832524386/media-library/DSVrUM0tcug3JkbZ6kYZ1797246913561`:

| URL | Result |
|---|---|
| `https://cdn…/chatbotx/public/` + key (what the app builds) | **404** |
| `https://cdn…/chatbotx/` + key | **200** |
| `http://127.0.0.1:9000/chatbotx/` + key (direct to RustFS) | **200** |
| `https://api…/assets/` + key (Builder rewrite) | **404** |
| `https://api…/assets/` + key without the `public/` prefix | **200** |

The object itself is present and the storage service is healthy — only the URL
the application builds is wrong.

**Consequence.** `packages/business/src/outbound-media/service.ts` re-hosts a
media URL with `getPublicFileUrl(path, storageUrl)`; the duplicated prefix makes
the re-host fetch 404, so a WhatsApp image never goes out. Production worker log
(48 h) shows this repeatedly:
`UploadValidationError: Failed to download file: 404 … "Unable to verify
outbound media URL"`.

**Fix (two env values, no code change, no image rebuild).**

```
# production .env
NEXT_PUBLIC_STORAGE_URL=https://cdn.api.bengkelwiguna.com/chatbotx/
```

plus the Worker must actually receive the variable, so
`docker-compose.production.yml` gains it in the `worker` block:

```yaml
  worker:
    environment:
      NEXT_PUBLIC_STORAGE_URL: ${NEXT_PUBLIC_STORAGE_URL}
```

**The Builder image does not have to be rebuilt — corrected on 2026-12-16.**
An earlier revision of this entry claimed the opposite ("this value is baked
into the Builder image at build time … the Builder image must be rebuilt").
That is wrong for the runtime paths, and it was verified on the running system:

- `integrationContextEnv()` reads `runtimeEnv: process.env`
  (`packages/business/src/integration-context/keys.ts`) — the storage base is
  read at **runtime**, not inlined.
- The browser gets the same runtime value: `PublicEnvScript`
  (`apps/builder/src/components/public-env-script.tsx`) injects
  `process.env[key]` into the page per request.
- The `/assets/` rewrite is compiled at build time from the **build argument**
  of the image build (`publish-production-builder.yml` passes
  `NEXT_PUBLIC_STORAGE_URL` as `--build-arg`), so it is a *separate* value
  from the runtime env. The production image's rewrite stays
  `https://cdn.api.bengkelwiguna.com/chatbotx/public/:path*` — unchanged by
  this fix, which is exactly what C-02 validated.

So the deployed Builder container was recreated with the new env and kept its
image digest `sha256:3d06268b…` — no rebuild, no downtime beyond the restart.

**Status: FIXED in production on 2026-12-16.** Evidence:

| Check | Result |
|---|---|
| `NEXT_PUBLIC_STORAGE_URL` in the Builder and Worker containers | `https://cdn.api.bengkelwiguna.com/chatbotx/` |
| `window.__ENV` served to the browser | the same bucket-root value |
| `https://cdn…/chatbotx/public/space/…/media-library/…` | **200** |
| `https://cdn…/chatbotx/public/public/space/…/media-library/…` | **404** (the old, broken shape) |
| Worker log after the fix | no `Unable to verify outbound media URL` |
| Builder / Worker restart count | 0 |

The doubled prefix could not be repaired in place for URLs already handed out:
the `File` table stores the **key** (`path`), not the URL, so every media URL
is recomputed on read and now resolves correctly — no data migration was
needed.

**Related findings.**

- `NEXT_PUBLIC_ASSET_URL` is set in production but **read by no code** (verified
  by grep across `apps/`, `packages/`, `integrations/`) — dead config that
  invites exactly this confusion. The official docs use it for the
  `/assets/` rewrite base, which expects a key **without** the `public/`
  prefix. It is also the natural place to put the `/assets/` base if the
  rewrite is ever decoupled from the storage base — for now the compiled
  rewrite and `NEXT_PUBLIC_ASSET_URL` agree, so no change is required.
- The official R2 guide (`chatbotx.io/docs/configuration/r2`) documents
  `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_ACCESS_KEY` /
  `CLOUDFLARE_SECRET_ACCESS_KEY` / `CLOUDFLARE_BUCKETNAME` /
  `CLOUDFLARE_REGION`, but **no code reads those names** — the code reads
  `S3_ENDPOINT` / `S3_BUCKET` / `S3_REGION` / `S3_ACCESS_KEY_ID` /
  `S3_SECRET_ACCESS_KEY`. R2 is S3-compatible, so it is configured through the
  `S3_*` names; that mapping is undocumented and should be added.
- **R2 is not a drop-in replacement for the current storage, and was rejected on
  2026-12-16 (P-14).** It works — the credentials are valid, a presigned PUT
  returns 200, and an anonymous GET through the custom domain returns 200 — but a
  custom domain in front of an R2 bucket exposes **every** object in it. Measured
  against the same bucket:

  | Key prefix | R2 custom domain | RustFS (current) |
  |---|---|---|
  | `public/…` | **200** | **200** (anonymous read is granted on this prefix) |
  | `workspaces/…` (contact-export CSVs, AI files) | **200** | **403** |

  The `workspaces/` prefix holds workspace-scoped exports
  (`packages/business/src/contact-export/service.ts:81`,
  `packages/business/src/ai-file/service.ts:574`,
  `packages/business/src/leaderboard/service.ts:676`), so switching to R2 would
  make contact data anonymously fetchable by anyone who knows the key. The R2
  bucket was left **empty** (0 objects) and is unused. Adopting R2 later needs a
  **separate private bucket** for `workspaces/` plus a code change — it is not a
  configuration-only switch.
- `docs/R2 Kredensial.md` held live R2 keys and was **not** git-ignored; it is
  ignored now (`c1a39beda`). Since R2 is **not** used in production (P-14), the
  right action is to **revoke** the token in the Cloudflare dashboard, not to
  rotate it. The agent has only the S3 keys, not an account token, so this still
  needs the dashboard (P-13).

**Status: FIXED in production on 2026-12-16** (env only, no code change). The
R2-as-primary-storage plan is **closed**: it was rejected on 2026-12-16 (P-14) —
RustFS stays the only storage backend, R2 stays empty and unused, and the R2
credentials are to be revoked rather than rotated (P-13). The superseded plan is
described in `HANDOFF-SESSION-3.md` §4.5 and `HANDOFF-SESSION-4.md` §6.

---
## K-25 — Three upstream PRs reviewed on 2026-12-16 — none is adoptable as-is

Reviewed against the deployment branch (`feat/ai-strict-pinned-provider`), which is
10 commits behind `ChatbotXIO/ChatbotX` `main`.

### K-25.1 — PR #1361 `fix(automations): scope comment and story automations by inbox`

**Verdict: do not merge — it is already in `main`.** The PR is a **stale duplicate of
PR #1500** (`sung17`), which was merged into `main` on 2026-10-16 as commit `e710b3dc7`,
from the *same branch and the same head SHA* (`20eff57ccc9d8983fa5aa70d972399257dbd4755`).
`e710b3dc7` is already an ancestor of the deployment branch — **the deployment has this
feature**. Nothing needs to be cherry-picked.

The PR's own diff view is also misleading: GitHub serves a pre-rebase snapshot from
2026-09-28, so the "+46 932 additions" is almost entirely a **full-schema Drizzle
`snapshot.json`**, not real code. Merging the branch's snapshot would install a stale
schema state; the real head diff is 114 files / +56 984. `main` has since reworked the
same area (37 files, +3 722), so the branch conflicts on 41 paths — a rebase would be a
re-implementation, not a rebase.

**Actions:** close as a duplicate of #1500. If the open design questions are still
wanted, they belong in **fresh, small PRs against current `main`**:

| # | Open question | Why it matters |
|---|---|---|
| a | `ON DELETE CASCADE` on `CommentAutomation.inboxId` / `IgStoryAutomation.inboxId` | disconnecting an inbox **deletes the automation row** (the alternative, `set null`, would silently widen it to every account). A product decision plus a UI warning. |
| b | Post/story ids are not validated against the scope | a scoped automation can point at another account's post and then never fires — a silent no-op. Reject at write time. |
| c | CLI README completeness | `--inboxId` is documented only on the `*-posts/media/stories` listing operations, not on **create/update/list** of `fb-comments`, `ig-comments`, `ig-stories`, `threads-comments`, `tiktok-comments` — the flag the whole feature depends on. |
| d | End-to-end worker test | the tests assert only the argument passed to `findActiveAutomations`; nothing proves that a comment on account B does not trigger an automation scoped to account A. |

### K-25.2 — PR #1945 `feat(ads): bring ads tools and reports into one Ads section`

**Verdict: not adoptable now.** It is a **draft**, 489 files, +37 543/−9 944, and it
carries its own rollout: `db:migrate` + a **data backfill**
(`pnpm --filter worker backfill:meta-ads-facebook-user-id`) + enabling a new member
permission, then deploying worker and builder. The "production build on the final
commit" box is unticked. Adopting it means adopting a large surface (new Ads pages,
public API, CLI/MCP, a new permission, Graph API v27.0 changes, an ads export that
hides phone numbers) **together with** a backfill on production data — a different
project from the one this deployment is in.

### K-25.3 — PR #1766 `feat(inbox): show and filter the page or number a conversation came from`

**Verdict: needs a rebase and a documentation fix before it can be adopted.** It is
**CONFLICTING** (stale since 2026-11-24) and it **changes the public API** — it adds
`inboxId` to the conversation-list query, private and public. That triggers invariant 23:
the CLI and MCP surfaces have to follow. The review confirms the drift — `apps/cli/README.md`
still documents the old `chatbotx conversations list` flag set with **no `--inboxId`**, and
the MCP guide does not mention `originInbox`.

**Actions for the author:** rebase onto current `main` (conflicts in
`conversation-filter.tsx` and `list-conversations.query.ts`), add `--inboxId` to the CLI
README's conversation-list flags, and mention `originInbox` in the MCP guide.

**Nothing here blocks this deployment.** All three are upstream features, not fixes for
anything open in the WigunaOS incident record.

---
## K-26 — Every Instagram chat appeared twice in the Inbox — **PROVEN (production data)** · **FIXED IN CODE 2026-12-17 — DEPLOYED 2026-12-17**

**Symptom.** The Inbox showed each Instagram conversation as two chats. The customer
answered once, the bot replied once, and the thread appeared in the Inbox twice.

**Root cause (proven, from the production rows).** Meta delivers the account's own
messages back through the webhook. On Instagram the echoed copy carries a **different
message id** than the one the Send API returned (`new_ig_dt_lid:…` instead of the
encrypted `ig_d…`), so the `sourceId` dedup could never match it — the echo was stored as
a second row. Two shapes of the same defect were found:

1. the echo of a message **ChatbotX sent** (the bot's own reply, or a reply an inbox
   member typed in the Instagram app), and
2. the channel delivering the **same account-side message twice** within seconds, each
   copy with its own id (an Instagram greeting arrives twice, seconds apart).

The `sourceId` dedup was never the right tool for this: it cannot tell "our own send"
from "a message the account sent outside ChatbotX". What does tell them apart is **who
sent it**.

**Evidence (production, 2026-12-17).** Rows with `senderType = 'user'` and no `senderId`
are channel-delivered account messages. Grouping them by conversation and text:

```
twin_groups    83      (83 groups of rows with identical text in one conversation)
twin_rows     203      (rows behind those groups)
latest twin    2026-12-16 13:29:10
dup sourceIds   0      (the id dedup never fired — it could not)
```

**Fix.** In `apps/worker/src/integration/handlers/received-message.ts`, before a
channel-delivered outgoing message is stored, the worker looks at the recent outgoing rows
of the conversation (one lookup, shared with the existing echo check) and matches by
**content plus sender**, not by id:

- a copy of one of **our** sends is dropped — the row we already have stands;
- a second copy of an **account-side** message the channel delivered twice is dropped
  within a 5-second window (a person typing the same thing twice in the Instagram app is
  not that fast);
- a **contact's** own message is never dropped.

Regression coverage: `apps/worker/__tests__/received-message.test.ts` — 5 scenarios (our
send, an inbox member's send, the channel's double delivery, a later account-side
message, and a contact's message).

**Deployed 2026-12-17** — image
`ghcr.io/doddy70/chatbotx-worker@sha256:a93812b012b16d84a78f2fd3568612b0a0046f5c2c621b65b06634631b3aef9f`
(tag `production-wiguna-e3014395700d`), CI run `49964329435`. The historical twins stay
in the database — the fix prevents new ones; it does not rewrite history.
