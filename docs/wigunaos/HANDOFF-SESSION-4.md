# HANDOFF 4 — Deploy Worker ke produksi lewat CI, dan perbaikan storage URL

> Ditulis 2026-12-16, sesi Claude Code (Opus 5.5), cabang
> `feat/ai-strict-pinned-provider`.
>
> **Status singkat:**
>
> | Item | Status |
> |---|---|
> | Deploy image Worker (fix duplikat balasan + strict provider) | ✅ **selesai & terverifikasi** |
> | `AI_STRICT_PROVIDER=true` aktif di produksi | ✅ terverifikasi (`providerCount: 1`) |
> | Perbaikan URL media (doble prefix + worker tanpa storage base) | ✅ **selesai & terverifikasi** |
> | Image Worker dipin by digest | ✅ `sha256:e2e446bb…` |
> | Image realtime + js-executor dipin by digest (K-12) | ✅ **selesai** — tidak ada lagi image `:latest` |
> | Deployment fork + override ter-versioned (P-03/P-04) | ✅ **selesai** — `git pull` kini jadi langkah deploy |
> | Review 3 PR upstream (#1361/#1945/#1766) | ✅ selesai — verdict di `KNOWN_ISSUES.md` K-25 |
> | Migrasi 4 upstream | ⬜ **sengaja tidak** applied (alasan di §5) |
> | Summary pertama tersimpan (`AIConversationSource`) | ⬜ menunggu trafik (bagian 7) |
> | Rotate kredensial R2 | ⬜ masih terbuka (butuh dashboard Cloudflare) |
> | Review + merge PR #1 dan #2 | ⬜ keputusan owner (tidak di-merge sendiri) |
>
> Dokumen ini **menggantikan** `HANDOFF-SESSION-3.md` sebagai rujukan status
> terkini. (Catatan: file `HANDOFF-SESSION-4.md` yang disebut owner belum pernah
> ada — sesi ini yang membuatnya.)

---

## 0. TL;DR untuk agent berikutnya

1. **Deploy sudah selesai.** Worker produksi sekarang memakai image
   `ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb…` (tag
   `production-wiguna-14deb5fa18fb`, CI run `49668672305`) — guard anti-duplikat
   dan strict provider **sudah aktif**.
2. **Merge ke `main` ternyata tidak diperlukan.** `release.yml` memang hanya
   publish dari `main`/tag `v*`, tapi sudah ada pola yang terbukti: workflow
   publish khusus per-branch → build → validasi artifact → push tag immutable
   ke GHCR → host pin digest. Pola itu yang dipakai di sini
   (`.github/workflows/publish-production-worker.yml`), sehingga **PR #2 tidak
   perlu di-merge untuk deploy**.
3. **Storage URL diperbaiki tanpa rebuild image Builder.** Nilai
   `NEXT_PUBLIC_STORAGE_URL` dibaca **runtime**, bukan di-bake (bukti di §4.3).
   Image Builder tetap `sha256:3d06268b…` (validasi C-02 utuh).
4. **Dua cacat storage, bukan satu** — Worker ternyata **tidak pernah
   menerima** `NEXT_PUBLIC_STORAGE_URL` sama sekali, jadi ia memakai fallback
   `<builder>/storage/` yang tidak ada rewrite-nya di produksi. Detail + bukti
   di §4.
5. **Semua image sudah ter-pin by digest** (K-12 tertutup) dan **deployment
   sekarang ter-versioned** di fork `Doddy70/chatbotx-docker-compose` — `git pull`
   di host adalah langkah deploy.
6. **Tiga PR upstream sudah direview** (K-25): #1361 ternyata **duplikat basi** dari
   #1500 yang sudah merged — deployment kita sudah punya fiturnya; #1945 draft dengan
   backfill data produksi; #1766 butuh rebase + perbaikan dokumentasi CLI/MCP.
7. **Yang tersisa:** summary pertama, rotasi kredensial R2, rekonsiliasi
   upstream (10 commit), dan review PR #1/#2.

---

## 1. Environment (tidak berubah dari handoff sebelumnya)

```bash
export PATH="/c/Users/pc/.local:$PATH"     # WAJIB: pnpm ada di sini (hook pre-commit)
export NODE_OPTIONS="--max-old-space-size=8192"
```

| Kebutuhan | Cara |
|---|---|
| `gh` tanpa login | `tok=$(printf 'protocol=https\nhost=github.com\n\n' \| git credential fill 2>/dev/null \| sed -n 's/^password=//p')` lalu `GH_TOKEN="$tok" gh …` |
| Akses produksi | `ssh -p 2222 -i ~/.ssh/83.147.38.178_id_ed25519 -o BatchMode=yes root@83.147.38.178` |
| DB produksi | `docker exec chatbotx-postgres-1 psql -U chatbotx -d chatbotx -tA -c "…"` |
| Edit file di host | tulis script python lokal → `base64 -w0` → decode di host → jalankan (menghindari masalah quoting) |

> **Jebakan yang costing waktu:** `python3` di host dengan string heredoc containing
> `${VAR}` mudah salah parse; pakai teknik base64 di atas. Selain itu, saat
> menyunting YAML compose, jangan mempartisi file dengan string blok — blok
> `worker:` diikuti blok `realtime:` dan lain-lain, sehingga penghitungan marker
> jadi salah. Use regex baris (`^  <service>:`) untuk batas blok.

---

## 2. Metode CI yang dipakai — dan kenapa ini benar

### 2.1 Preseden yang sudah terbukti

Branch `production/builder-storage-fix` di fork `Doddy70/ChatbotX` punya dua
workflow yang **tidak ada** di checkout lokal (`docs/wigunaos/`):

| Workflow | Isi |
|---|---|
| `validate-production-builder.yml` | build image tanpa push → cek `routes-manifest.json` → PASS/FAIL |
| `publish-production-builder.yml` | build → validasi manifest → push tag immutable `production-a5bdb34-storagefix-<sha12>` → **ambil digest** → verifikasi digest |

Run `49074083272` (push ke branch itu) menghasilkan image
`ghcr.io/doddy70/chatbotx-builder@sha256:3d06268b…` — **yang masih jalan di
produksi sampai hari ini**. Jadi pola "publish dari branch → pin digest" bukan
hal baru; ini yang dipakai lagi untuk Worker.

### 2.2 Workflow baru: `.github/workflows/publish-production-worker.yml`

Commit `14deb5fa1` (push ke `feat/ai-strict-pinned-provider`). Isi:

1. **Gerbang mutu** — `uses: ./.github/workflows/ci.yml` (reusable workflow yang
   sama dengan yang dipakai `release.yml`). 11 job: types (apps/packages),
   lint, 8 shard test.
2. **Build kandidat** — `docker buildx build --platform linux/amd64 --file
   apps/worker/docker/Dockerfile --output type=docker,dest=…` lalu `docker load`.
   **Tanpa build-arg** — Worker membaca seluruh env saat runtime.
3. **Validasi artifact (inti dari workflow ini)** — Worker di-bundle tsdown,
   jadi pembuktiannya lewat *marker string*, bukan nama file:
   - `"[automated-response] reply skipped: the AI context moved past the trigger message"`
   - `"[summarizer] strict provider mode: the pinned provider is unavailable"`

   Kalau salah satu tidak ada di `dist/`, image **tidak dipublish**.
4. **Publish** — tag `production-wiguna-<sha12>` → `ghcr.io/doddy70/chatbotx-worker`.
5. **Verifikasi digest** setelah push (docker pull → bandingkan digest).

Run `49668672305` → **success**.

### 2.3 Yang TIDAK dipakai, dan kenapa

- `release.yml` — hanya publish dari `main`/tag `v*`; merge adalah keputusan
  release, dan tidak perlu untuk deploy ini.
- Build di host — host punya Node 22 (repo butuh ≥ 24) dan tanpa pnpm.
- `workflow_dispatch` pada `release.yml` — hanya menjalankan gate, tidak push
  image.

---

## 3. Yang di-deploy ke produksi (2026-12-16)

```yaml
# /opt/chatbotx/docker-compose.production.yml
  worker:
    image: ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb886aa66aeb3172ab90b191397d4ebb4b91983f58a272554f95da3632
    environment:
      AI_STRICT_PROVIDER: "true"
      NEXT_PUBLIC_STORAGE_URL: ${NEXT_PUBLIC_STORAGE_URL}   # baru
```

```bash
# /opt/chatbotx/.env
NEXT_PUBLIC_STORAGE_URL=https://cdn.api.bengkelwiguna.com/chatbotx/   # bucket root
```

Backup: `backups/docker-compose.production.yml.pre-worker-20261216-060709`,
`backups/.env.pre-worker-20261216-060709`.

Perintah (hanya Builder + Worker yang disentuh):

```bash
docker compose -f docker-compose.yml -f docker-compose.production.yml pull worker
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps worker
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps builder
```

### 3.1 Bukti

| Cek | Hasil |
|---|---|
| Container Worker | `e2e446bb886a`, restart count **0** |
| Container Builder | `3d06268b193c` (**image sama**, recreate karena env), healthy, restart 0 |
| `GET /api/health` | **200** |
| Log Worker | `"provider":"openaiCompatible","providerCount":1` (sebelumnya 8) |
| `AnalyticsBotMessageEvent` 1 jam pertama | 6 balasan, `aiProvider` = `openaiCompatible` **semua** |
| Marker guard di container yang jalan | ada di `/app/apps/worker/dist` |
| `AI_STRICT_PROVIDER` di container | `true` |
| `NEXT_PUBLIC_STORAGE_URL` di Builder + Worker | `https://cdn.api.bengkelwiguna.com/chatbotx/` |
| `window.__ENV` yang dikirim ke browser | nilai bucket root yang sama |
| Objek CDN prefix tunggal | **200** |
| Objek CDN prefix ganda | **404** (bentuk lama yang rusak) |
| `Unable to verify outbound media URL` sejak fix | **0** |

### 3.2 Rollback

```bash
cd /opt/chatbotx
cp backups/docker-compose.production.yml.pre-worker-20261216-060709 docker-compose.production.yml
cp backups/.env.pre-worker-20261216-060709 .env
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --no-deps worker
```

Rollback penuh mengembalikan `:latest` upstream + storage URL lama → **dua cacat
yang diperbaiki ikut kembali**. Kalau hanya ingin menurunkan image tapi
mempertahankan perbaikan storage: biarkan env, ubah hanya baris `image:`.

---

## 4. Perbaikan storage URL — koreksi terhadap HANDOFF-3 §4

### 4.1 Dua cacat, bukan satu

Handoff-3 menyimpulkan "akar masalahnya satu variabel env". Setelah diverifikasi
langsung di host dan di kode, ada **dua** cacat yang berbeda:

| # | Cacat | Gejala | Perbaikan |
|---|---|---|---|
| 1 | `NEXT_PUBLIC_STORAGE_URL` berisi base ber-`/public/`, sementara key objek **sudah** berisi `public/` | Builder membuat URL `…/chatbotx/public/public/…` → 404 | base = bucket root `…/chatbotx/` |
| 2 | **Worker tidak pernah menerima** `NEXT_PUBLIC_STORAGE_URL` (`x-common-vars` di compose base tidak menyatakannya; block `worker` di override juga tidak) | storage base fallback = `NEXT_PUBLIC_BUILDER_URL + "/storage/"`, dan **produksi tidak punya rewrite `/storage/`** (`next.config.ts` hanya mengembalikan `alwaysRewrites` saat `NODE_ENV !== development`; `routes-manifest.json` image produksi mengonfirmasi: hanya `/assets/`, `/t/template`, `/zalo_verifier`) → semua URL media Worker 404 | tambahkan `NEXT_PUBLIC_STORAGE_URL` ke block `worker` |

Cacat #2 inilah yang sebenarnya menghasilkan
`UploadValidationError: Failed to download file: 404` di log Worker — bukan
prefix ganda, karena Worker memang tidak pernah membangun URL ber-prefix.

### 4.2 Bukti

- `Tenant.storageUrl` di DB = **NULL** → default dari env yang berlaku (tidak
  perlu ubah data).
- `deriveUrls()` (`packages/business/src/platform/derive-urls.ts`):
  `storageBaseUrl ? normalized + "/" : appUrl + "/storage/"`.
- `integrationContextEnv()` (`packages/business/src/integration-context/keys.ts`)
  → `runtimeEnv: process.env`.

### 4.3 Builder **tidak** perlu di-rebuild — koreksi atas HANDOFF-3

Handoff-3 menyatakan "env di-bake ke image Builder, jadi harus rebuild".
Ini **tidak benar** untuk jalur runtime, dan sudah dibuktikan di sistem yang
jalan:

- `integrationContextEnv()` membaca `process.env` saat **runtime** →
  `getPublicFileUrl` di sisi server memakai nilai baru begitu container recreate.
- `PublicEnvScript` (`apps/builder/src/components/public-env-script.tsx`)
  menyuntik `process.env[key]` ke halaman **per request** → sisi browser juga
  dapat nilai baru tanpa rebuild.
- Yang memang di-bake adalah rewrite `/assets/` — tapi dari **build-arg** image
  build, bukan dari env runtime. Rewrite produksi tetap
  `https://cdn.api.bengkelwiguna.com/chatbotx/public/:path*` (nilai yang
  divalidasi di C-02) **dan tidak berubah** oleh fix ini.

Bukti di server: halaman `/auth/sign-in` (200) memuat
`NEXT_PUBLIC_STORAGE_URL":"https://cdn.api.bengkelwiguna.com/chatbotx/"`.

### 4.4 `NEXT_PUBLIC_ASSET_URL` tetap dead config — **jangan diubah**

Env itu tidak dibaca kode mana pun (grep nol di `apps/`, `packages/`,
`integrations/`). Nilai repo variable GitHub
`NEXT_PUBLIC_STORAGE_URL=https://cdn.api.bengkelwiguna.com/chatbotx/public/`
dipakai **hanya sebagai build-arg** untuk rewrite `/assets/`, dan itu
**memang yang benar** — sesuai bukti handoff-3 ( `/assets/` + key tanpa
`public/` → 200). Mengubahnya jadi bucket root justru akan merusak rewrite
yang sudah divalidasi C-02. Biarkan.

---

## 5. Migrasi — sengaja tidak applied

`drizzle.__drizzle_migrations` tetap **358** baris. Empat migrasi upstream
(`20261210054810_instance_setting_deployment_quota`,
`20261211060122_usage_period_start_idx`,
`20261211062122_workspace_deletion_bot_messages_total`,
`20261211092035_deployment_bot_messages_bigint`) tidak dijalankan. Alasan:

1. Migrasi dijalankan oleh **entrypoint Builder** (`RUN_DB_MIGRATE`), bukan
   worker — flag `RUN_DB_MIGRATE` di environment Worker tidak dibaca apa pun.
2. Image Builder produksi dibangun dari baseline `a5bdb34` dan **tidak memuat**
   file migrasi tersebut → tidak bisa diapply tanpa rebuild Builder.
3. **Tidak dibutuhkan**: image yang sebelumnya jalan
   (`ghcr.io/chatbotxio/chatbotx-worker:latest`, dari upstream `main` — 10
   commit lebih baru dari branch ini) sudah berjalan dengan 358 migrasi tanpa
   insiden. Branch ini lebih tua → lebih sedikit menuntut skema.

Penerapan migrasi adalah bagian dari rekonsiliasi upstream (P-01/P-05) dan
memerlukan image Builder yang dibangun dari branch yang sudah direkonsiliasi.

---

## 6. Yang masih terbuka

| Item | Status / catatan |
|---|---|
| **Image realtime + js-executor belum dipin** | ✅ **Closed 2026-12-16** — K-12. `publish-production-services.yml` publishes them from the deployment branch with a per-service artifact check (realtime has no build step, so its entry file is the probe; the executor is tsdown-bundled, so `dist/index.mjs` is). Digests `8b98b763…` and `d1462451…`; both healthy, 0 restarts. **No `:latest` image runs in production any more** |
| **Override produksi tidak ter-versioned** | ✅ **Closed 2026-12-16** — P-03/P-04. The deployment fork `Doddy70/chatbotx-docker-compose` now tracks `docker-compose.production.yml`; `.env` stays git-ignored and `.env.example` documents every variable. The host's remote points at the fork, the checkout is at `9e0ef44`, `git status` is clean, and the stray `*.pre-*` files moved to `backups/host-root-20261216/` |
| **Review 3 PR upstream** | ✅ **Done** — `KNOWN_ISSUES.md` K-25. #1361 = stale duplicate of #1500 (already merged; the deployment has the feature) → close it. #1945 = draft with migrations + a production backfill → not adoptable now. #1766 = rebase + the `--inboxId` CLI/MCP doc fix |
| **Rotate kredensial R2** | `docs/R2 Kredensial.md` sempat berisi key aktif dan sudah di-gitignore (`c1a39beda`), tapi **key-nya masih aktif** — rotate di dashboard Cloudflare. Bucket R2 masih 0 objek; server S3 yang dipakai produksi adalah CDN → RustFS, bukan R2 |
| **Migrasi ke R2** | ✅ **R2 sudah diverifikasi berfungsi** (2026-12-16, boto3 langsung ke bucket): kredensial valid dengan `S3_REGION=auto`, presigned PUT → **200**, public GET lewat custom domain `s3.vizuality.my.id` → **200** untuk semua User-Agent server (node/undici/curl/python-requests/Go/kosong). ⚠️ `CLOUDFLARE_REGION` di file kredensial berisi label dashboard (`Asia-Pacific (APAC)`), **bukan** region S3 — pakai `auto`. Bucket masih **0 objek** (data produksi = 3023 objek / 348 MB di RustFS: 2965 `public/`, 40 `workspaces/`). Urutan: rotate key → set CORS → copy objek → publish image Builder baru (rewrite `/assets/` di-*bake*) → ganti env → recreate. **Worker tidak perlu rebuild** (env runtime). Risiko: bucket R2 di balik custom domain mengekspos **seluruh** objek, sedangkan RustFS hanya mengizinkan baca anonim pada prefix `public/` — 40 objek `workspaces/…` (import flow, AI files) jadi publik. Detail: HANDOFF-3 §4.5 |
| **Rekonsiliasi upstream** | `main` fork tertinggal **10 commit** dari `ChatbotXIO/ChatbotX` (P-05). Tidak ada branch yang membawa produksi + upstream bersama |
| **PR #1** (`fix/builder-public-storage-build-args`) | masih OPEN. Nilainya **benar** untuk build-arg rewrite `/assets/` (lihat §4.4) — jangan diubah hanya karena berbeda dengan env runtime |
| **PR #2** (`feat/ai-strict-pinned-provider`) | masih OPEN, CI hijau, `MERGEABLE`. **Tidak perlu merge untuk deploy** — sudah dideploy lewat digest. Merge tetap keputusan owner (menyatukan branch ke `main` adalah langkah release) |
| **Review PR upstream #1766 / #1196** | tetap seperti HANDOFF-3 §6 (rebase + `--inboxId` di README CLI untuk #1766) |
| **`NEXT_PUBLIC_ASSET_URL`** | dead config; boleh dihapus dari env atau didokumentasikan perannya — **tidak** ada urgensi |

---

## 7. Yang perlu dipantau (belum terbukti)

| Yang harus dilihat | Cara | Kenapa belum terbukti |
|---|---|---|
| **Summary pertama tersimpan** | `select count(*) from "AIConversationSource";` (tadi masih **0**) | Job summarize hanya di-enqueue saat konteks percakapan melewati ambang **100 pesan** (`MAX_CONVERSATION_HISTORY = 100`, `packages/ai/src/constants/index.ts:163`; diperiksa di `ai-context-service.ts:488`). Percakapan produksi normal jauh di bawah ambang itu, jadi **tidak ada job yang jalan** sejak deploy — itu explains the silence, bukan tanda kegagalan. Butuh satu percakapan >100 pesan; log `[summarizer]` juga belum muncul. Ini menutup K-18, bukan C-20 |
| **Tidak ada balasan duplikat** | log Worker `reply skipped: the AI context moved past the trigger message` | Duplikat butuh provider lambat + pesan customer kedua dalam jendela yang sama — tidak bisa dipaksa on-demand |
| **Media WhatsApp keluar lagi** | log Worker `Unable to verify outbound media URL` = 0 ✓ (sudah terpenuhi) | perlu trafik outbound media nyata |

> Catatan: strict mode membuat summarizer **tidak** jatuh ke provider lain.
> Kalau Bluepack sedang tidak tersedia, log-nya
> `"[summarizer] strict provider mode: the pinned provider is unavailable"`
> di level **ERROR** dan summary lama dipertahankan — itu perilaku yang
> dimaksud (K-18), bukan regresi.

---

## 8. Referensi cepat

| Butuh | Lihat |
|---|---|
| Workflow publish baru | `.github/workflows/publish-production-worker.yml` (commit `14deb5fa1`) |
| Workflow publish preseden (builder) | `.github/workflows/publish-production-builder.yml` di branch `production/builder-storage-fix` |
| Run CI publish | `49668672305` (success) |
| Image Worker | `ghcr.io/doddy70/chatbotx-worker@sha256:e2e446bb886aa66aeb3172ab90b191397d4ebb4b91983f58a272554f95da3632` |
| Override compose | `/opt/chatbotx/docker-compose.production.yml` (untracked, mode 600) |
| Env produksi | `/opt/chatbotx/.env` (untracked, mode 600) |
| Backup pre-deploy | `/opt/chatbotx/backups/*.pre-worker-20261216-060709` |
| Record deploy | `docs/wigunaos/DEPLOYMENT.md` §12 |
| Status issue | `docs/wigunaos/KNOWN_ISSUES.md` K-18, K-23, K-24 |
| Status proyek | `docs/wigunaos/PROJECT_STATE.md` C-20, C-21, C-22, P-01, P-02 |
| Dok sebelumnya | `HANDOFF-SESSION-3.md` (prinsip & investigasi), `HANDOFF-INSTAGRAM-DUPLICATE-AND-BLUEPACK.md` (akar masalah Instagram) |

---

## 9. Checklist agent berikutnya

- [ ] Pantau `AIConversationSource` → harus mulai bertambah (menutup K-18)
- [ ] Rotate kredensial R2 di dashboard Cloudflare (prasyarat, bukan opsional)
- [ ] Tentukan: R2 jadi storage utama, atau tetap RustFS? (hanya R2 yang perlu migrasi objek) — R2 sudah terbukti berfungsi
- [ ] Rekonsiliasi 10 commit upstream ke branch WigunaOS (P-05) → lalu apply 4 migrasi dengan image Builder baru
- [ ] Review/merge PR #1 dan PR #2 (keputusan owner)
- [ ] Update `PROJECT_STATE.md` (P-05, P-03/P-04 deployment fork) setelah rekonsiliasi
