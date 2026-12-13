# Bengkel Wiguna ChatbotX production runbook

This runbook records the isolated Builder storage-URL repair for the self-hosted
ChatbotX 1.28.0 deployment on `api.bengkelwiguna.com`.

## Production baseline

- Application source revision: `a5bdb34df1c2854bf62857cf37be436274a355e8`
- Production host: `83.147.38.178`
- Compose project directory: `/opt/chatbotx`
- Builder public URL: `https://api.bengkelwiguna.com`
- Public storage URL: `https://cdn.api.bengkelwiguna.com/chatbotx/public/`
- Realtime URL: `wss://ws.api.bengkelwiguna.com`

The running Builder, Worker, Realtime and JavaScript Executor images were
verified to carry OCI revision `a5bdb34df1c2854bf62857cf37be436274a355e8`
and version `1.28.0`. The storage repair must remain based on this revision;
do not silently upgrade the application source as part of this fix.

## Required Builder build inputs

The public URLs are consumed by `apps/builder/next.config.ts` during
`next build`. Runtime environment variables cannot repair a compiled Next.js
rewrite manifest.

Build the image with:

- `NEXT_PUBLIC_BUILDER_URL`
- `NEXT_PUBLIC_STORAGE_URL`

Normalize trailing slashes before constructing the `/assets/:path*` rewrite.
The required manifest destination is exactly:

```text
https://cdn.api.bengkelwiguna.com/chatbotx/public/:path*
```

A build is rejected if the destination differs, contains a double slash in the
path, or points to `localhost` / `127.0.0.1`.

## Production topology and isolation

- Builder host port is bound to `127.0.0.1:3123`; Nginx serves
  `api.bengkelwiguna.com`.
- RustFS is bound to loopback only; Nginx serves the separate CDN vhost.
- Realtime is bound to loopback only; Nginx serves the separate WebSocket vhost.
- PostgreSQL and Redis are not published to host ports.
- JavaScript Executor must remain on its internal-only network, read-only,
  capability-dropped, and without a host-published port.
- Keep the Worker on the official `worker standalone` default command.
- Keep Realtime on its production image entrypoint.
- Do not modify unrelated Nginx virtual hosts or other websites.

## Database safety

This storage URL repair does not require a database schema change. Do not
introduce a newer application revision or run an unrelated migration as part of
this release.

The newer Conversation Message Floor upgrade procedure is a separate change
and must be scheduled and executed independently if/when that newer source
revision is intentionally adopted.

## Release acceptance checks

Before deployment:

1. Source CI: type checks, lint and all test shards pass.
2. Build the Builder image from the production baseline.
3. Extract `.next/routes-manifest.json` from the candidate image.
4. Verify the exact CDN destination above.
5. Publish only after manifest verification.
6. Record the immutable image tag and digest.
7. Confirm the production host can pull the image before changing Compose.

After deployment:

1. Builder health endpoint returns HTTP 200.
2. `/assets/<known-existing-object>` returns the same bytes as the CDN object.
3. Upload and download a real test asset through ChatbotX/RustFS and the CDN.
4. Sign-in and dashboard work.
5. Worker, Realtime, JavaScript Executor, PostgreSQL, Redis and RustFS remain
   healthy.
6. Nginx configuration test passes.
7. Check other Bengkel Wiguna websites remain unchanged and reachable.

## Rollback

Record the previous Builder image reference and digest before deployment.
Rollback by restoring that exact reference in the production Compose override
and recreating only the Builder service. Do not roll back PostgreSQL, Redis,
RustFS, Worker or Realtime for this isolated Builder-only release.

## Secret handling

Never commit `.env`, database credentials, auth secrets, encryption keys,
executor tokens, realtime secrets, or S3 credentials. Keep the production
Compose override and secret backups outside the application source repository
until a dedicated deployment repository is established. Only sanitized
`.env.example` templates belong in Git.

## Deployment record — 2026-12-13

### Published Builder image

- Image tag: `ghcr.io/doddy70/chatbotx-builder:production-a5bdb34-storagefix-92715e15bd04`
- Immutable reference:
  `ghcr.io/doddy70/chatbotx-builder@sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29`
- Source baseline: `a5bdb34df1c2854bf62857cf37be436274a355e8`
- Publishing workflow run: `49074083272` — success.
- Production baseline manifest workflow run: `49073276365` — success.
- PR quality checks: type checks, lint and all eight test shards — success.

The published image was pulled on the production host by digest. Its
`.next/routes-manifest.json` was independently inspected on that host and
contained the exact expected CDN destination.

### Production deployment result

The Builder-only deployment completed on 2026-12-13.

- New Builder image digest:
  `sha256:3d06268b193c0bf92fe711388776a0d8b1eaee88c56967b54889935067450e29`
- Previous rollback image:
  `ghcr.io/chatbotxio/chatbotx-builder@sha256:2d16552790253dc5e8d1e313ef3dab00df6811928ee287d3f1bb2095c8bbde80`
- New Builder container became healthy with zero restarts.
- `GET /api/health` returned HTTP 200.
- `GET /auth/sign-in` returned HTTP 200.
- Realtime `/health` and `/ready` endpoints both returned HTTP 200 through `ws.api.bengkelwiguna.com`.
- A temporary object uploaded to RustFS was served through both the CDN URL and
  the production `/assets/deployment-smoke.txt` route with identical bytes.
  The temporary object was removed after the test.
- The running Builder manifest was re-read after deployment and matched the
  exact CDN destination.
- Builder migration and seed commands were disabled for this Builder-only
  restart; neither ran.
- PostgreSQL, Redis, RustFS, Worker, Realtime, JavaScript Executor and MailHog
  container identities were unchanged.
- Nginx configuration was not changed; `nginx -t` passed.
- Other website checks remained at their pre-deployment status:
  `bengkelwiguna.com` HTTP 200, `crm.bengkelwiguna.com` HTTP 200, and
  `bwapp.bengkelwiguna.com` HTTP 307.

### Remaining operational governance

The runtime storage defect is fixed and the Builder is running the validated
image. Two non-runtime tasks remain:

1. The dedicated fork of
   `ChatbotXIO/chatbotx-docker-compose` has not yet been created. The current
   production checkout still tracks the official upstream main branch at
   `2a947fd36b0e1837593d4fee6d4b813abfd37945`.
2. The production override and `.env` remain local, untracked files under
   `/opt/chatbotx`. `.env` must remain secret and untracked. The override
   should be moved into the dedicated deployment fork after that fork exists.

The connected GitHub actions available to this implementation session do not
include a Fork Repository or Create Repository operation. Do not attempt to
replace this with a commit to the upstream repository.

A human authenticated sign-in and dashboard workflow test is also still
recommended. The public sign-in page itself returns HTTP 200, but no user
credentials were used or changed during this deployment.
