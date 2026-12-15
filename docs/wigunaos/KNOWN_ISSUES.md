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

## K-11 — Knowledge retrieval never proven end-to-end — **OPEN** · NOT VERIFIED

The handover records a `No embedding provider configured` log and a `processAIFile` job
that later "completed". A completed ingestion job only proves the job ran; it does not
prove an embedding was produced, stored in pgvector, or recalled at query time. No
retrieval test has been run against production. **Highest-priority functional gap** for
WigunaOS V2, because "Minna answers from our service documentation" is the core product
promise.

---

## K-12 — No pinned digests for the Worker, Realtime and JS-Executor images — **OPEN**

The Builder runs a pinned digest (`sha256:3d06268b193c…`), but `chatbotx-worker`,
`chatbotx-realtime` and `chatbotx-javascript-executor` run `:latest` tags. A rebuild of the
upstream image would change production behaviour without a deliberate deployment. **Not
changed** — pinning them requires a deliberate release decision.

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
