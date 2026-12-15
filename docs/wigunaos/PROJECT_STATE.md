# WigunaOS V2 — Project State

> Snapshot 2026-12-15. Status vocabulary:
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

## B. IN PROGRESS

| # | Item | State |
|---|---|---|
| IP-01 | **Onboarding documentation** | this document set — written 2026-12-15, not yet reviewed/committed |

## C. PENDING — not started

| # | Item | Note |
|---|---|---|
| P-01 | **Establish a WigunaOS release line** | `main` is upstream-identical; production runs `a5bdb34`; the builder-storage branches are unreconciled. No branch yet carries production + upstream together |
| P-02 | **Bluepack-only AI provider for Minna + summarizer** | `bluepack` appears **nowhere** in the source tree. Requires: provider registration, credential resolution, no implicit fallback to Gemini/Claude/OpenAI, summarizer provider pin, and isolation from other workspaces/agents |
| P-03 | **Create the deployment fork** `Doddy70/chatbotx-docker-compose` | not created; production checkout still tracks the official upstream repo |
| P-04 | **Move the production override + `.env` into the deployment fork** | blocked by P-03; secrets must stay untracked |
| P-05 | **Merge upstream's 10 new commits** | mechanical, but must land on the WigunaOS branch, not `main` |
| P-06 | **Harden the remaining website stack** | WordPress core not yet verified against upstream checksums; `tokioauto.com` still runs the `vamtam-*` plugins (legitimate code, but the family was exploited in the wild); `bengkelwiguna-frontend` is mode 777 |
| P-07 | **Rotate the WordPress admin password on `backend.bengkelwiguna.com`** | the user's report of injected JS/redirects there could not be reproduced; password was not rotated (that site showed no compromise evidence) |

## D. BROKEN — verified failing

| # | Item | Evidence |
|---|---|---|
| B-01 | **`/etc/init.d/fail2ban` was unusable** | `DAEMON="/usr/local/bin/fail2ban-client"` — that path did not exist; aaPanel's "restart fail2ban" could not work. **Fixed** 2026-12-15 (C-09) |
| B-02 | **Systemd `fail2ban.service` permanently `failed`** | socket conflict with the aaPanel plugin instance. **Fixed** 2026-12-15 (C-09) |
| B-03 | **Deploy pipeline pointed at SSH port 22** | `deploy.sh` `VPS_PORT="22"`; would break after the port move. **Fixed** 2026-12-15 (server-side copy updated to 2222) — **the local copy in `All_Bw` may still say 22** |

## E. BLOCKED

| # | Item | Blocker |
|---|---|---|
| BL-01 | **Reproduce the reported malware on `backend.bengkelwiguna.com`** | The user's report was: redirect + ads + injected JS. Every server-side surface was clean (DB, files, nginx, frontend source, public HTML, REST API, GTM container). No server-side payload to find. Root cause is therefore most likely **outside this host** (GTM/Google Ads account, CDN, DNS) or already remediated. Needs the exact URL/symptom from the user, or access to the client's browser view |

## F. NOT VERIFIED

| # | Item | Why unverified |
|---|---|---|
| NV-01 | **Knowledge ingestion → embedding → retrieval → answer** | The handover recorded `No embedding provider configured` and a `processAIFile` job that "completed". A completed job does not prove embeddings were produced or that retrieval returns context. **No end-to-end retrieval test has been run.** |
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
| Knowledge ingestion was "already completed" | **Only the job completed**; retrieval is unverified (NV-01) |
| Production runs `v1.28.0` / `a5bdb34` | **Confirmed** for the Builder image digest; worker/realtime/executor run `latest` tags, not pinned digests |
| Deployment fork not yet created | **Confirmed still not created** (P-03) |
| SSH connections "keep dropping" | **Root cause found** — a 7-day fail2ban ban after 3 aborted attempts, plus the whitelist rule being evaluated *after* the fail2ban chain (K-01…K-04) |
