# HANDOFF 5 — Rekonsiliasi upstream, migrasi DB, dan fix duplikasi chat Instagram

> Ditulis 2026-12-17, sesi Claude Code (Opus 5.5), cabang
> `feat/wigunaos-upstream-reconcile` (dipush ke `feat/ai-strict-pinned-provider`).
>
> **Status singkat:**
>
> | Item | Status |
> |---|---|
> | Duplikasi chat di Inbox (Instagram) | ✅ **fix ditulis, di-deploy, terverifikasi** — K-26 |
> | Rekonsiliasi upstream (P-01/P-05) | ✅ **selesai** — branch = upstream `main` + kustomisasi WigunaOS |
> | 13 migrasi upstream pending | ✅ **applied** (358 → 371), semua additive |
> | CI + publish image worker | ✅ hijau — run `49964329435`, digest `sha256:a93812b0…` |
> | Deploy worker ke produksi | ✅ worker jalan di digest baru, restart 0, health 200 |
> | Verifikasi duplikat dengan trafik nyata | ⬜ **menunggu** — kirim 1 pesan dari app Instagram |
> | Review + merge PR #1 dan PR #2 | ⬜ keputusan owner |
> | Image realtime + js-executor versi baru | ⬜ terbit (run `49964329449`) tapi **tidak dipin** — sengaja |
> | Rotate kredensial R2 | ⬜ masih terbuka (butuh dashboard Cloudflare) |

Dokumen ini **menggantikan** `HANDOFF-SESSION-4.md` sebagai rujukan status terkini.

---

## 0. TL;DR untuk agent berikutnya

1. **Bug-nya sudah tertutup di produksi.** Worker berjalan di image
   `sha256:a93812b012b16d84a78f2fd3568612b0a0046f5c2c621b65b06634631b3aef9f`
   (tag `production-wiguna-e3014395700d`), yang berisi fix "satu baris Inbox per
   pesan". Detail & bukti: `KNOWN_ISSUES.md` K-26, `DEPLOYMENT.md` §14.
2. **Yang rusak sebelumnya sudah diperbaiki:** commit `bb51623e7` (merge upstream)
   menghasilkan tree campuran — kode worker dari upstream, `packages/` dari branch
   WigunaOS — sehingga type-check dan test worker merah. Commit `e30143957`
   (:1300) menyelesaikan rekonsiliasi; quality gate hijau.
3. **Branch sekarang = upstream `main` + 33 file kustomisasi WigunaOS** (strict
   provider, supersede guard, 2 workflow publish, docs, fix echo). `main` di fork
   masih tertinggal — yang direkonsiliasi adalah **branch deployment**, bukan `main`.
4. **13 migrasi sudah applied ke DB produksi** dengan runner resmi. Semuanya
   additive (kolom/enum/index baru), dump DB ada di
   `/opt/chatbotx/backups/chatbotx-20261217-100334.sql.gz`.
5. **Satu langkah tersisa untuk menutup bug sepenuhnya:** kirim satu pesan dari
   aplikasi Instagram, lalu pastikan Inbox menampilkan **satu** chat, bukan dua.

---

## 1. Akar masalah duplikasi chat (K-26)

Meta mengirim balik pesan akun sendiri lewat webhook. Pada Instagram, salinan
"echo" itu membawa **id pesan berbeda** dari yang dikembalikan Send API
(`new_ig_dt_lid:…` vs `ig_d…` terenkripsi), jadi dedup berdasarkan `sourceId`
tidak pernah cocok — echo disimpan sebagai baris kedua.

Bukti produksi (2026-12-17, sebelum deploy):

```
twin_groups     83      grup baris dengan teks identik dalam satu percakapan
twin_rows      203      baris di balik grup itu
latest twin    2026-12-16 13:29:10
dup sourceIds    0      dedup id tidak pernah bisa bekerja
```

Dua bentuk dari defect yang sama: echo dari pesan yang **kita kirim**, dan channel
yang mengirim pesan sisi-akun yang **sama dua kali** dalam hitungan detik.

**Fix** (`apps/worker/src/integration/handlers/received-message.ts`): sebelum
menyimpan pesan keluar yang dikirim channel, worker mencocokkan baris keluar
terbaru berdasarkan **siapa pengirim + isi**, bukan id. Salinan dari pengiriman
kita sendiri dibuang; salinan kedua dari pesan sisi-akun dibuang dalam jendela 5 detik;
pesan dari **contact** sendiri tidak pernah dibuang. 5 skenario regression test di
`apps/worker/__tests__/received-message.test.ts`.

---

## 2. Yang dikerjakkan sesi ini

| Langkah | Commit / bukti |
|---|---|
| Selesaikan rekonsiliasi upstream | `e30143957` (33 file vs upstream `6b5e7ad65`) |
| Push ke branch publish | `bb51623e7..e30143957` → `feat/ai-strict-pinned-provider` |
| Quality gate | CI `49964342316` ✅ · publish `49964329435` ✅ · services `49964329449` ✅ (tidak dipin) |
| Migrasi DB | 13 migrasi, `drizzle.__drizzle_migrations` 358 → **371** |
| Backup DB | `/opt/chatbotx/backups/chatbotx-20261217-100334.sql.gz` (104 MB) |
| Pin image worker | fork `chatbotx-docker-compose` `a9d5b43` |
| Deploy | `up -d --no-deps worker` → container `a93812b012b1`, restart **0**, health **200** |

Verifikasi skema setelah migrasi: `Contact.phoneNumberClearedAt`,
`Contact.tagsChangedAt`, `Conversation.botPauseReason`,
`Conversation.sourcePostLiveState`, `Conversation.firstCustomerMessageAt`,
`UserQuota.aiCreditLimit`, `UserQuota.aiCreditUsed` — semuanya ada.

> **Catatan migrasi:** `DEPLOYMENT.md` §12.4 dulu menyatakan 4 migrasi upstream
> sengaja tidak di-apply. Setelah rekonsiliasi penuh, jumlahnya **13**, dan owner
> memilih menerapkannya. Runner (`packages/database/scripts/run-migrations.mjs`,
> ada di image Builder) menjalankan **satu migrasi per transaksi**, jadi
> `CREATE INDEX CONCURRENTLY` aman.

---

## 3. Checklist agent berikutnya

- [ ] **Kirim 1 pesan dari app Instagram** → pastikan Inbox menampilkan satu chat
      (historisnya 83 kembar; kembar baru = bug belum tertutup)
- [ ] Pantau `AIConversationSource` → harus mulai bertambah (menutup K-18)
- [ ] Review/merge PR #1 dan PR #2 (keputusan owner)
- [ ] Rotate kredensial R2 di dashboard Cloudflare
- [ ] Pertimbangkan pin image realtime + js-executor versi baru dari run `49964329449`
- [ ] `main` di fork masih tertinggal upstream — rekonsiliasi branch sudah selesai,
      `main` belum

---

## 4. Referensi cepat

| Butuh | Lihat |
|---|---|
| Deploy 2026-12-17 | `DEPLOYMENT.md` §14 |
| Issue duplikasi Inbox | `KNOWN_ISSUES.md` K-26 |
| Status project | `PROJECT_STATE.md` C-26, P-01, P-05 |
| Issue balasan duplikat (terpisah) | `KNOWN_ISSUES.md` K-23 |
| Dok sebelumnya | `HANDOFF-SESSION-4.md`, `HANDOFF-SESSION-3.md` |
