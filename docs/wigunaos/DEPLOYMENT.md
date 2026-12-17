# WigunaOS V2 — Deployment

> Production topology and operating procedures for the ChatbotX deployment on the aaPanel
> host `83.147.38.178`. No secret values appear in this document; `.env` and the production
> compose override are untracked, mode-600 files on the host.

## 1. Hosts and domains

| Role | Value |
|---|---|
| Production host | `83.147.38.178` (`bengkel-wiguna.localdomain`), aaPanel + Ubuntu + UFW |
| Deployment directory | `/opt/chatbotx` |
| Application | `https://api.bengkelwiguna.com` (health: `/api/health`) |
| Public assets (CDN) | `https://cdn.api.bengkelwiguna.com/chatbotx/public/` |
| Realtime | `wss://ws.api.bengkelwiguna.com` |
| Administration | SSH **port 2222** (was 22), key-only, `PermitRootLogin prohibit-password` |
| Panel | aaPanel, port 8888 |

Nginx vhosts live in `/www/server/panel/vhost/nginx/`; the ChatbotX ones are
`api.bengkelwiguna.com.conf` and `chatbotx-edge.conf` (which serves **both**
`ws.api.bengkelwiguna.com` and `cdn.api.bengkelwiguna.com`).

## 2. Services

| Container | Image | Digest / tag | Notes |
|---|---|---|---|
| `chatbotx-builder-1` | `ghcr.io/doddy70/chatbotx-builder` | `sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29` | pinned; built from `a5bdb34` with the CDN rewrite baked in |
| `chatbotx-worker-1` | `ghcr.io/chatbotxio/chatbotx-worker:latest` | `sha256:5235ff2844bf…` | **`:latest` — not pinned** (K-12) |
| `chatbotx-realtime-1` | `ghcr.io/chatbotxio/chatbotx-realtime:latest` | `sha256:5329fae50475…` | **`:latest` — not pinned** |
| `chatbotx-javascript-executor-1` | `ghcr.io/chatbotxio/chatbotx-javascript-executor:latest` | `sha256:851a2326127b…` | **`:latest` — not pinned**; internal network only, read-only, capability-dropped |
| `chatbotx-filesystem-1` | `rustfs/rustfs:1.0.7` | `sha256:69bd3c4d8d79…` | S3-compatible; loopback only |
| `chatbotx-postgres-1` | `timescale/timescaledb-ha:pg18.4-ts2.27.2-all` | — | pgvector; not published to a host port |
| `chatbotx-redis-1` | `redis:8.8.0-alpine` | — | cache + BullMQ broker + realtime streams |
| `chatbotx-mailhog-1` | `mailhog/mailhog:v1.0.1` | — | mail sink |

Compose project name: `chatbotx`. Compose files:
`/opt/chatbotx/docker-compose.yml` (tracked, upstream) +
`/opt/chatbotx/docker-compose.production.yml` (**untracked**, mode 600).

## 3. Isolation model

- Builder is bound to `127.0.0.1:3123`; Nginx publishes it.
- RustFS is bound to loopback; the CDN vhost proxies to it.
- Realtime is bound to loopback; the WebSocket vhost proxies to it.
- PostgreSQL and Redis are **not** published to host ports.
- The JavaScript Executor stays on the internal Docker network only, with no host port.

## 4. Deployment procedure

ChatbotX is deployed as a **Builder-only** release when the change is confined to the
Builder; that is the safest class of change and the pattern used on 2026-12-13.

**Before deploying**

1. Source CI green: type checks, lint, all test shards.
2. Build the image from the recorded source baseline.
3. Extract `.next/routes-manifest.json` from the candidate image and confirm the rewrite
   destination is exactly `https://cdn.api.bengkelwiguna.com/chatbotx/public/:path*`
   (rejected if it contains a double slash in the path, or points at `localhost`/`127.0.0.1`).
4. Publish, record the **immutable tag and digest**.
5. Confirm the production host can pull the image *before* touching Compose.
6. Back up the current compose override and `.env` (to `/opt/chatbotx/backups/`).

**Deploying**

7. Update the image reference in `docker-compose.production.yml` to the **digest**.
8. Recreate **only** the affected service (`docker compose up -d --no-deps builder`).
9. Leave the Worker on the official `worker standalone` default command and Realtime on its
   production image entrypoint.

**After deploying**

10. `GET /api/health` → 200.
11. `GET /auth/sign-in` → 200.
12. `/assets/<known-object>` returns the same bytes as the CDN object.
13. Upload and download a real test asset through ChatbotX → RustFS → CDN.
14. Realtime `/health` and `/ready` → 200 through `ws.api.bengkelwiguna.com`.
15. Worker, Realtime, JS Executor, PostgreSQL, Redis, RustFS remain healthy.
16. `nginx -t` passes.
17. Other sites on the box are unchanged: `bengkelwiguna.com` 200,
    `crm.bengkelwiguna.com` 200, `bwapp.bengkelwiguna.com` 307.
18. A human sign-in + dashboard workflow test (still outstanding — NV-02).

## 5. Database safety

The Builder-only storage repair required **no** schema change. Rules for future changes:

- Never run `db:migrate` automatically. Generate and inspect the SQL, then wait for
  explicit approval.
- Never introduce a newer application revision together with an unrelated migration.
- A newer source revision (e.g. the Conversation Message Floor upgrade) is a **separate,
  independently scheduled** change.

## 6. Backup

| What | Where | When |
|---|---|---|
| Compose override + `.env` | `/opt/chatbotx/` (`.pre-<change>-<date>` siblings) | before every change |
| RustFS object data | `/opt/chatbotx/backups/chatbotx-filesystem-data.pre-rustfs-upgrade-20261213.tar.gz` | before storage changes |
| Resolved compose | `/opt/chatbotx/backups/compose-resolved.pre-rustfs-upgrade-20261213.yaml` | before storage changes |
| Edge vhost | `/opt/chatbotx/backups/chatbotx-edge.conf.pre-s3-sigv4-fix-20261213` | before Nginx changes |
| WordPress config | `<site>/wp-config.php.pre-cleanup-<timestamp>` | before salt rotation |
| SSH config | `/etc/ssh/sshd_config.pre-wiguna-20261215-204036`, `/etc/ssh/sshd_config.d/50-cloud-init.conf.pre-wiguna-20261215-204036`, `/etc/ssh/sshd_config.bak-port-<ts>` | before hardening |
| fail2ban jail | `/etc/fail2ban/jail.local.pre-wiguna-20261215-204036` | before policy change |
| Authorized keys | `/root/.ssh/authorized_keys.pre-block-<ts>`, `/home/administrator/.ssh/authorized_keys.pre-block-<ts>` | before key removal |

**Postgres has no configured backup job on this host.** That is a gap — a database dump
schedule must be added before the platform holds real customer data.

## 7. Rollback

- **Builder-only release**: restore the previous image *reference and digest* in
  `docker-compose.production.yml`, then recreate only the Builder service. Do **not** roll
  back PostgreSQL, Redis, RustFS, Worker or Realtime.
- **SSH hardening**: restore the three `/etc/ssh/…pre-wiguna-…` files, remove
  `/etc/ssh/sshd_config.d/10-wiguna-hardening.conf`, `systemctl reload ssh`, then re-add
  `Port 22` to `/etc/ssh/sshd_config` and `ufw allow 22/tcp` if the old port is needed.
- **fail2ban**: restore `/etc/fail2ban/jail.local.pre-wiguna-20261215-204036` and reload
  via the aaPanel socket.
- **WordPress**: restore `wp-config.php.pre-cleanup-<timestamp>` (this reverts the salt
  rotation, so all sessions become invalid again — expected).

## 8. Health checks

```bash
# containers
docker compose ls                      # chatbotx running(8)
docker ps --format '{{.Names}} {{.Status}}'

# application
curl -s -o /dev/null -w '%{http_code}\n' https://api.bengkelwiguna.com/api/health   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://api.bengkelwiguna.com/auth/sign-in  # 200

# realtime (through the WS vhost)
curl -s -o /dev/null -w '%{http_code}\n' https://ws.api.bengkelwiguna.com/health
curl -s -o /dev/null -w '%{http_code}\n' https://ws.api.bengkelwiguna.com/ready

# web tier
nginx -t
```

## 9. Security posture of the host (2026-12-15)

| Control | State |
|---|---|
| SSH port | 2222 (22 closed in UFW and sshd) |
| SSH auth | key-only (`PasswordAuthentication no`, `KbdInteractiveAuthentication no`); root key-only |
| Brute force | fail2ban `sshd` jail: bantime 3600, maxretry 5, findtime 900, `ignoreip` for the operator's ranges |
| Firewall | UFW `INPUT` policy DROP; `2222/tcp` allowed; `22/tcp` removed |
| Rule order | whitelist ACCEPT precedes the fail2ban chain; persisted by `wiguna-f2b-whitelist-order.service` |
| fail2ban ownership | `wiguna-fail2ban.service` (enabled) is the single boot owner; stock unit masked |
| Credentials | out of the repository (`~/.ssh/wiguna-prod-credentials.md`, mode 600) |
| Blocked key | `SHA256:m8YTyC+sLIV45IJLAksdPxOb7DAcSoFgzt1SOz922R0` removed and re-tested dead |

**Residual gaps.** WordPress sites still run as `www` with Wordfence-style plugins only
where installed; `bengkelwiguna-frontend` is mode 777 (K-13); the `IN_BT` panel chain
still lists 22/tcp as an allowed port in the panel's own model (K-04 residual).

## 10. Deployment record — 2026-12-13 (Builder-only storage repair)

- Source baseline: `a5bdb34df1c2854bf62857cf37be436274a355e8` (ChatbotX 1.28.0)
- Published image: `ghcr.io/doddy70/chatbotx-builder:production-a5bdb34-storagefix-92715e15bd04`
  (`sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29`)
- Publishing workflow run: `49074083272` — success. Manifest validation run: `49073276365` — success.
- Rollback image recorded: `ghcr.io/chatbotxio/chatbotx-builder@sha256:2d16552790253dc5e8d1e313ef3dab00df6811928ee287d3f1bb2095c8bbde80`
- Builder became healthy with zero restarts; `/api/health` 200; `/auth/sign-in` 200;
  realtime `/health` + `/ready` 200; a temporary object served identically through the CDN
  and `/assets/…`; Nginx unchanged; other sites unchanged.
- Migrations and seed were disabled for that restart; neither ran.

## 11. Deployment record — 2026-12-15 (security hardening)

- SSH: port 22 → 2222, password auth disabled, `MaxStartups` raised, `LoginGraceTime` and
  `MaxAuthTries` tightened, keepalive enabled, `X11Forwarding` off.
- fail2ban: 7-day ban → 1 hour, 3 strikes → 5, operator ranges ignored, jail port 2222,
  single boot owner, broken init script repaired.
- iptables: whitelist promoted above the fail2ban chain, with boot persistence.
- Keys: `SHA256:m8YTyC+…` removed from root and administrator; new deploy key installed.
- WordPress (`tokioauto.com`): rogue admins `autologin` and `super` deleted, sessions
  invalidated, admin password reset, salts rotated.
- Repository: `.key.md` removed and git-ignored.
- All changes validated live; no site or container was disturbed.

## 12. Deployment record — 2026-12-16 (Worker image, strict provider, storage URL)

### 12.1 Method — CI publishes, the host pins the digest

The release workflow (`release.yml`) only publishes from `main` or a `v*` tag, so
merging a fix branch was treated as a release decision and **was not required**.
The deployment reused the method that produced the running Builder image
(§10): a dedicated publish workflow builds the image, validates the artifact,
pushes an immutable tag to GHCR and returns the digest, which the compose
override pins.

- New workflow: `.github/workflows/publish-production-worker.yml` (branch
  `feat/ai-strict-pinned-provider`), modelled on `publish-production-builder.yml`.
- It runs the shared quality gate first (`ci.yml` as a reusable workflow — the
  same gate `release.yml` uses), then builds `apps/worker/docker/Dockerfile`
  for `linux/amd64`, then **refuses to publish** unless the shipped fixes are
  inside `dist/`: the marker strings
  `"[automated-response] reply skipped: the AI context moved past the trigger
  message"` and `"[summarizer] strict provider mode: the pinned provider is
  unavailable"`.

### 12.2 What was deployed

| Item | Value |
|---|---|
| Source commit | `14deb5fa18fb` (branch `feat/ai-strict-pinned-provider`) |
| Image | `ghcr.io/doddy70/chatbotx-worker:production-wiguna-14deb5fa18fb` |
| Digest (pinned in the override) | `sha256:e2e446bb886aa66aeb3172ab90b191397d4ebb4b91983f58a272554f95da3632` |
| CI run | `49668672305` — success (11 quality-gate jobs + build + publish + digest verification) |
| Worker env added | `AI_STRICT_PROVIDER=true`, `NEXT_PUBLIC_STORAGE_URL=${NEXT_PUBLIC_STORAGE_URL}` |
| `.env` changed | `NEXT_PUBLIC_STORAGE_URL` → `https://cdn.api.bengkelwiguna.com/chatbotx/` (bucket root) |
| Builder | **same image** (`sha256:3d06268b…`), recreated for the env change only |
| Backups | `/opt/chatbotx/backups/docker-compose.production.yml.pre-worker-20261216-060709`, `.env.pre-worker-20261216-060709` |

Commands that touched the host:

```bash
docker compose -f docker-compose.yml -f docker-compose.production.yml pull worker
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps worker
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps builder
```

Only the Worker and the Builder were touched — Postgres, Redis, RustFS,
realtime, MailHog and the JavaScript executor were left running.

### 12.3 Validation

| Check | Expected | Result |
|---|---|---|
| Worker container | new image, no restart | `e2e446bb886a`, restart count **0** |
| Builder container | healthy, same image | healthy, restart count **0**, digest `3d06268b193c` |
| `GET /api/health` | 200 | **200** |
| Worker log | pinned provider only | `providerCount: 1`, `provider: openaiCompatible` |
| Answered turns, first hour | `openaiCompatible` only | 6 turns, all `openaiCompatible` |
| Strict-mode marker in the running container | present | present in `/app/apps/worker/dist` |
| `AI_STRICT_PROVIDER` in the container env | `true` | `true` |
| `NEXT_PUBLIC_STORAGE_URL` in Builder + Worker | bucket root | `https://cdn.api.bengkelwiguna.com/chatbotx/` |
| `window.__ENV` served to the browser | bucket root | bucket root |
| CDN object, single prefix | 200 | **200** |
| CDN object, doubled prefix | 404 | **404** |
| Worker log after the fix | no media 404 | **0** occurrences of `Unable to verify outbound media URL` |

### 12.4 Migrations — deliberately not applied

`drizzle.__drizzle_migrations` still holds **358** rows. Four upstream migrations
(`20261210054810_instance_setting_deployment_quota`,
`20261211060122_usage_period_start_idx`,
`20261211062122_workspace_deletion_bot_messages_total`,
`20261211092035_deployment_bot_messages_bigint`) are not applied, and that is
deliberate:

- The migrations run from the **Builder** container's entrypoint
  (`RUN_DB_MIGRATE`), not from the Worker — the `RUN_DB_MIGRATE` flag in the
  Worker environment is read by nothing.
- The Builder image in production was built at the `a5bdb34` baseline and does
  not contain those four migration files, so they cannot be applied from it
  without a Builder rebuild.
- They are **not needed**: the image that was running before this deployment
  (`ghcr.io/chatbotxio/chatbotx-worker:latest`, built from upstream `main` — ten
  commits *newer* than this branch) had been running against the same 358
  migrations without incident. This branch asks less of the schema than what
  already ran.

Applying them later is part of the upstream reconciliation (P-01/P-05) and needs
a Builder image built from the reconciled branch.

### 12.5 Rollback

```bash
# restore the previous override and env, then recreate
cp /opt/chatbotx/backups/docker-compose.production.yml.pre-worker-20261216-060709 \
   /opt/chatbotx/docker-compose.production.yml
cp /opt/chatbotx/backups/.env.pre-worker-20261216-060709 /opt/chatbotx/.env
cd /opt/chatbotx && docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps worker
```

Rolling back restores `ghcr.io/chatbotxio/chatbotx-worker:latest` (the unpinned
upstream image) and the old storage URL — i.e. the two defects this deployment
fixed return with it. A rollback that keeps the fixes but drops the image is
also possible: keep the env changes and set only the `image:` line back.

## 13. Deployment record — 2026-12-16 (service image pinning, deployment fork)

### 13.1 The remaining two images, pinned by digest (K-12)

`chatbotx-realtime` and `chatbotx-javascript-executor` still ran
`ghcr.io/chatbotxio/…:latest`. A second publish workflow
(`.github/workflows/publish-production-services.yml`) publishes them the same way as
the Worker: build from the deployment branch → prove the artifact carries what the
container execs → push an immutable tag → report the digest.

Its artifact check differs per service, because the two images are built differently:
the Realtime image has **no build step** (it runs the TypeScript sources through
`tsx`), so the check is that the entry file is inside the image; the executor is
bundled by tsdown, so the check is that `dist/index.mjs` is inside the image. Both
also check the container entrypoint.

| Service | Image | Digest |
|---|---|---|
| `realtime` | `ghcr.io/doddy70/chatbotx-realtime:production-wiguna-f69218974c62` | `sha256:8b98b7633083099535f1d1f36f6bb034dd5fe0000afd4c84e83bba4e66d95e80` |
| `javascript-executor` | `ghcr.io/doddy70/chatbotx-javascript-executor:production-wiguna-f69218974c62` | `sha256:d1462451f54edf5cfe295d48287253e63a4af36f91dae991a73c0dd44622ab9f` |

CI run `49679206924` — success. On the host: `pull` then `up -d --no-deps` for the two
services. Both came back healthy with **0 restarts**, `/health` 200 on each, and no
ERROR lines in their logs.

**The deployment now runs no unpinned image at all** — `docker ps --format
'{{.Image}}' | grep ':latest'` returns nothing.

### 13.2 The deployment is versioned (P-03/P-04)

The production override lived only as an **untracked file on the host** — the
deployment was not reproducible and not reviewable, and a `git pull` on the host could
never change anything.

- Fork created: **`Doddy70/chatbotx-docker-compose`** (from `ChatbotXIO/chatbotx-docker-compose`).
- `docker-compose.production.yml` is now **tracked** in that fork. It contains no
  secret literal — every value is a `${VAR}` reference or an image digest (scanned
  before the commit).
- `.env` stays **untracked** (git-ignored) and is never in the repository.
- `.env.example` documents every variable the override references, with the two
  storage URLs spelled out and the difference explained — they are not
  interchangeable: `NEXT_PUBLIC_STORAGE_URL` is the **bucket root** (its keys already
  carry `public/`), while `NEXT_PUBLIC_ASSET_URL` is the base **with** `/public/`
  (the compiled `/assets/` rewrite expects a key without it).
- The host's `origin` remote was repointed from `chatbotxio/chatbotx-docker-compose`
  to the fork, the checkout was fast-forwarded to `9e0ef44`, and the override file was
  verified byte-identical before and after the switch.
- The stray `*.pre-*` files that had accumulated in the host root moved to
  `backups/host-root-20261216/`. The host working tree is now clean
  (`git status --short` → empty).

**Deploy procedure from now on:**

```bash
# on the host
cd /opt/chatbotx
git pull                                   # brings the new digests
docker compose -f docker-compose.yml -f docker-compose.production.yml pull <service>
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps <service>
```

Never recreate `postgres`, `redis` or `filesystem` as part of an image update.

---

## 14. Deployment record — 2026-12-17 (upstream reconciliation + the Instagram echo fix)

### 14.1 What changed

| Item | Value |
|---|---|
| Source commit | `e30143957` (branch `feat/ai-strict-pinned-provider`) |
| Compose override commit | `a9d5b43` (fork `Doddy70/chatbotx-docker-compose`) |
| Worker image | `ghcr.io/doddy70/chatbotx-worker:production-wiguna-e3014395700d` |
| Digest (pinned in the override) | `sha256:a93812b012b16d84a78f2fd3568612b0a0046f5c2c621b65b06634631b3aef9f` |
| CI run | `49964329435` — success (11 quality-gate jobs + build + publish + digest verification) |
| PR CI run | `49964342316` — success |
| Migrations applied | **13** (`drizzle.__drizzle_migrations` 358 → 371) |

This is the deployment that carries **upstream `main` reconciled into the WigunaOS
branch** (P-01/P-05). The branch is now upstream plus the WigunaOS customizations: the
strict AI provider (K-18), the automated-response supersede guard (K-23), the production
publish workflows, the docs — and the fix for the duplicated Instagram chats in the Inbox
(K-26).

### 14.2 Why the branch had to be reconciled first

The merge commit that brought upstream in (`bb51623e7`) resolved its conflicts to the
WigunaOS side and left upstream's remaining files untracked, so the tree mixed both
versions: the worker code came from upstream while `packages/` stayed on ours. The
quality gate failed on the exports the worker expects (`reviewService`,
`resolveIdentityPhoneNumber`, `phoneNumberClearedAt`, …) — 23 type errors and the
worker test shard. Commit `e30143957` adds the rest of upstream's files and settles the
conflicts; the branch is now upstream `main` plus 33 files of WigunaOS work.

### 14.3 Migrations — applied this time

The four upstream migrations that §12.4 deliberately skipped were only the tip: with
upstream reconciled in, **13** migrations were pending. They were applied with the
official runner (`packages/database/scripts/run-migrations.mjs`, shipped in the Builder
image), one migration per transaction, so `CREATE INDEX CONCURRENTLY` statements run
outside a transaction:

```bash
docker run --rm --network chatbotx_main \
  -v /opt/chatbotx/db-migrate/drizzle:/app/migrate-runner/drizzle:ro \
  -e DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema:public" \
  ghcr.io/doddy70/chatbotx-builder@sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29 \
  migrate
```

Before it ran, the hashes of every migration file were compared with the rows in
`drizzle.__drizzle_migrations`: **all 358 applied migrations matched their files
exactly** (no upstream rename or edit), and exactly **13** were new. A full dump was
taken first: `/opt/chatbotx/backups/chatbotx-20261217-100334.sql.gz` (104 MB database).

The 13: `instance_setting_deployment_quota`, `usage_period_start_idx`,
`workspace_deletion_bot_messages_total`, `deployment_bot_messages_bigint`,
`inbox_filters_conversation_markers`, `inbox_filters_conversation_marker_indexes`,
`inbox_filters_source_activity_enum_values`, `inbox_filters_source_pair_check_and_text_reference`,
`contact_keyword_search`, `user_quota_ai_credit`, `ecommerce_orders_tiktok_events`,
`channel_order_activity_enum_values`, `channel_order_activity_pair_check`.

They are all additive: new columns, new enum values, new indexes. Verified afterwards —
`Contact.phoneNumberClearedAt`, `Contact.tagsChangedAt`, `Conversation.botPauseReason`,
`Conversation.sourcePostLiveState`, `Conversation.firstCustomerMessageAt`,
`UserQuota.aiCreditLimit` and `UserQuota.aiCreditUsed` all exist.

### 14.4 The deploy

```bash
cd /opt/chatbotx
cp docker-compose.production.yml backups/docker-compose.production.yml.pre-echo-fix-20261217-1015
git pull --ff-only                      # picks up the pinned digest a9d5b43
docker compose -f docker-compose.yml -f docker-compose.production.yml pull worker
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps worker
```

Only the Worker was recreated. The Builder, Realtime, JS-Executor, Postgres, Redis,
RustFS and MailHog were left running on their pinned digests — the publish workflow for
the service images also ran (`49964329449`) and published new digests, but they were
**not** pinned: this deployment is the worker and the schema it needs.

### 14.5 Validation

| Check | Expected | Result |
|---|---|---|
| Worker container | new digest, no restart | `a93812b012b1`, restart count **0** |
| `GET /api/health` | 200 | **200** |
| Worker log | no error | no `ERROR`/`FATAL`, no missing column or relation |
| Worker log | workers started | trigger worker, scheduler worker, dispatch consumer, sequence producer |
| Supersede-guard marker in the running image | present | present in `dist` |
| Strict-provider marker in the running image | present | present in `dist` |
| Migrations applied | 371 | **371** |
| Duplicate `sourceId` groups | 0 | **0** |
| Duplicate Inbox twins | 0 new | 83 historical groups / 203 rows, latest 2026-12-16 13:29 (before the fix) |

The last row is the one that still needs traffic to close: the twins in the database
predate the fix, and a new echo only happens when the account sends a message through
Instagram. **Send one message from the Instagram app and confirm the Inbox shows a
single chat.**

### 14.6 Rollback

```bash
cd /opt/chatbotx
cp backups/docker-compose.production.yml.pre-echo-fix-20261217-1015 docker-compose.production.yml
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps worker
```

Rolling the image back is safe: the 13 migrations are additive, so the previous worker
(`e2e446bb…`) keeps working against the migrated schema. Restoring the **schema** needs
the dump: `gunzip -c backups/chatbotx-20261217-100334.sql.gz | docker exec -i
chatbotx-postgres-1 psql -U chatbotx -d chatbotx`.
