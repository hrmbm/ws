# Rencana Perbaikan Pasca-Audit — HR&GA Workspace (`hrmbm/ws`)

- **Aturan Mutlak:**
  1. **DILARANG mengubah data produksi Supabase** (verifikasi hanya read-only).
  2. **Clean UI:** jangan menambah panduan, banner, tooltip, atau teks bantuan yang tidak perlu.
  3. **Perubahan bedah & aman:** pertahankan seluruh perilaku bisnis, payroll, absensi, dan export yang sudah ada.
  4. **Satu checkpoint = satu langkah kecil** agar mudah dilanjutkan antar sesi/model tanpa mengulang pekerjaan.
  5. Baseline pembanding tetap utuh di folder `audit/`.

## Gelombang 1 — Quick Wins (Dampak Besar, Risiko Rendah)
- `FX1-001` — Inisialisasi `fix/PLAN.md`, `fix/PROGRESS.md`, `fix/checkpoints.json`, `fix/log.md`.
- `FX1-002` — Hapus referensi `.webp` 404 di `index.html` & `assets/js/admin.js` (gunakan `.jpg` yang tersedia).
- `FX1-003` — Samakan import ES module bare vs `?v=` (`attendance-logic.js`, `stationery-logic.js`, `driver-logic.js`) agar tidak terbentuk 2 instance modul.
- `FX1-004` — Memoize `normalizeOpsSettings()`, `normalizeMealTitikGroups()`, dan `buildAttendanceCodeAliasLookup()` di `assets/js/ops-settings-logic.js` menggunakan cache aman berbasis `WeakMap` + tanda `_isNormalizedOpsSettings` (tetap clone/aman jika mutasi eksternal terjadi — cek dulu pemakaiannya!).
- `FX1-005` — Memoize `resolveCodeLookupArg()` di `assets/js/attendance-logic.js` dan optimalkan `calculateEkstraMealUnits()` agar tidak memanggil `normalizeOpsSettings()` ulang per sel.
- `FX1-006` — Oper `lookup` sekali di luar loop pada `overlayReholzLiveOntoComputed` & `hydrateStaffComputedRpcPayload` di `assets/js/views/ops-core.js`, dan `cfg` sekali di `buildStationeryReports` / `resolveCanonicalSloc` di `assets/js/stationery-logic.js`.
- `FX1-007` — Hentikan kebocoran prefetch `scheduleAdjacentDriverPrefetch` di `assets/js/driver-reports.js` saat view aktif sudah berubah.
- `FX1-008` — Tambahkan in-flight deduplication + TTL memory cache terpusat untuk `GET portal_settings` (menghapus 22× request redundan).
- `FX1-009` — Memoize `parseExternalDateToIso` (Map LRU kecil) di `assets/js/workspace-logic.js` untuk mempercepat `tracking` & `invited`.
- `FX1-010` — Verifikasi runtime read-only Gelombang 1 (`runtime-profile.mjs` & `cpu-profile-hotviews.mjs` dibandingkan baseline `audit/`) + `lint_applet`.

## Gelombang 2 — Optimasi Rendering, Navigasi & SW/Cache
- `FX2-001` — Paginasi/potong render awal tabel raksasa `attendanceUpload` (1,63 MB HTML → ringan) tanpa mengubah fitur upload/filter.
- `FX2-002` — Paginasi ringan / windowing `tracking` (710 baris) & `invited` (825 baris) dengan UI bersih.
- `FX2-003` — Paginasi/windowing `stage1` & `stage2` untuk memangkas 461–572 ms layout.
- `FX2-004` — Tambahkan token navigasi pembatalan pada `renderChunkedRows` (`assets/js/common.js`) & pencegahan double-call `get_workspace_dashboard_bundle` saat login.
- `FX2-005` — Cache hasil hidrasi computed di `ops-core.js` agar warm switching `performanceAppraisal` & `attendanceReport` < 100 ms.
- `FX2-006` — Perbaiki `sw.js` double-fetch saat install paralel & header `Cache-Control` `immutable` untuk aset ber-`?v=` di `server.js`.
- `FX2-007` — Lengkapi `scripts/stamp-version.mjs` agar men-stamp sub-portal `/pa/`, `/apply/`, `/form/`, `/disc/`, `/reholz/*`.
- `FX2-008` — Verifikasi runtime read-only Gelombang 2 vs Gelombang 1 & baseline `audit/`.

## Gelombang 3 — Ketahanan Data, Memori & Audit Akhir
- `FX3-001` — Pisahkan object store `outbox` dari cache epemeral `kv` di `assets/js/cache.js` & jangan hapus outbox saat logout/clear cache (`admin.js`).
- `FX3-002` — Tambahkan batas LRU pada 6 `Map` di `assets/js/reholz-sync.js` & epoch pembatalan pada `invalidateReholzSyncCache()`.
- `FX3-003` — Perbaiki 19 lazy loader di `assets/js/admin.js` agar tidak mengunci Promise rejected selamanya.
- `FX3-004` — Perketat `hrms-proxy` (`webAppUrl` allowlist), batas JSON `server.js`, dan kompresi asinkron bila aman.
- `FX3-005` — Verifikasi runtime final read-only, jalankan unit test yang ada, `compile_applet` + `lint_applet`, dan ringkas perbandingan Before vs After di `fix/RESULTS.md`.
