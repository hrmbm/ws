# Rencana Optimasi Terprioritas (Hanya Rekomendasi — Belum Diubah)

> **Catatan:** Sesuai aturan audit 100% read-only, **tidak ada satu pun baris kode proyek yang diubah**. Rencana ini diurutkan dari **dampak terbesar / usaha terkecil** berdasarkan bukti runtime terukur.

## Gelombang 1 — Quick Wins (Estimasi pangkas 60–80% freeze CPU & error!)

1. **Memoize `normalizeOpsSettings`, `buildAttendanceCodeAliasLookup`, & `normalizeMealTitikGroups` dengan `WeakMap` + kirim `lookup` sekali sebelum loop**
   - File: `assets/js/ops-settings-logic.js`, `assets/js/attendance-logic.js:288-306`, `assets/js/views/ops-core.js:1559,1684,3572`, `assets/js/stationery-logic.js:317-318`.
   - Dampak terukur: memangkas **~780 ms** di `attendanceReport`, **~1.200–1.500 ms** di `mealAllowanceReport`, **~480 ms** di `attendanceStaffManagement`, **~380 ms** di `performanceAppraisal` (warm!), dan **85% CPU** di `stationeryStock`!
2. **Satukan import ES module (hapus bare import tanpa `?v=` atau gunakan importmap / tanpa query mismatch)**
   - File: `assets/js/attendance-logic.js:18,26`, `assets/js/stationery-logic.js:2-3`, `assets/js/driver-logic.js:2`.
   - Dampak: menghentikan browser memuat & menjalankan `ops-settings-logic.js` dan `workspace-logic.js` **2×** (sekaligus menyatukan `WeakMap` cache!).
3. **Cache `portal_settings` in-flight + TTL per sesi**
   - Dampak: memangkas **22× `GET` (`7.804 ms` kumulatif) + 13× `OPTIONS`** menjadi **1× fetch**.
4. **Hapus/perbaiki referensi `.webp` yang 404 (atau sediakan file `.webp`-nya)**
   - File: `index.html:34,40`, `assets/js/admin.js:2130,2163`.
   - Dampak: **0 HTTP 404** pada cold load, dashboard, dan warm reload.
5. **Hentikan background prefetch `driver-reports.js:2033-2046` saat view sudah berganti**
   - Simpan token navigasi/view aktif (bukan sekadar `host.isConnected`).
   - Dampak: menghapus **186 ms CPU leak** lintas view (terbukti di `contracts`).

## Gelombang 2 — Percepatan Rendering & Navigasi (Estimasi pangkas 70% Layout/GC)

6. **Paginasi / Virtualisasi tabel besar** pada `attendanceUpload` (`1.627 KB HTML`), `tracking` (`710` baris / `854 KB`), `stage1` (`787 KB`), `stage2` (`472 KB`), dan `invited` (`825` baris / `519 KB`).
   - Target: maks **50–100 baris** ter-render di DOM pada satu waktu → memangkas Layout **400–600 ms** dan menjaga DOM nodes **< 10.000**.
7. **Memoize hasil `parseExternalDateToIso`** dengan `Map` kecil (berbatas LRU) pada render `tracking` / `invited`.
8. **Tambahkan pembatalan navigasi (`navSeq` + `AbortController`)** untuk chunked rendering (`renderChunkedRows`) & fetch RPC saat user berpindah cepat antar menu.
9. **Cache hasil terhidrasi (bukan hanya raw RPC)** di `ops-core.js` / `driver-reports.js` sehingga kunjungan warm benar-benar < 50 ms.

## Gelombang 3 — Percepatan Login, Server & Ketahanan Data

10. **Optimasi `POST /functions/v1/admin-login` (`3.145 ms`) & kurangi waterfall bootstrap** (gabung `get_my_admin_profile` + `portal_settings` + `dashboard_bundle`, cegah double-call `get_workspace_dashboard_bundle`).
11. **Perbaiki `sw.js` agar tidak double-fetch saat install paralel**, sinkronkan `cachedAssets`, dan pasang `Cache-Control: public, max-age=31536000, immutable` pada aset ber-`?v=...` di `server.js`.
12. **Pisahkan object store `outbox` dari cache epemeral `kv` di IndexedDB**, terapkan batas LRU pada `reholz-sync.js` & `swr_reholz::day::*`, dan jangan hapus outbox saat logout/clear cache.
13. **Lengkapi `scripts/stamp-version.mjs`** agar men-stamp `/pa/`, `/apply/`, `/form/`, `/disc/`, `/reholz/*`.
14. **Verifikasi publication Supabase Realtime** untuk `lead_pool` & `interviews`, serta pertimbangkan keamanan `/api/hrms/*`, `body.webAppUrl` di `hrms-proxy`, dan `250mb` JSON limit di `server.js`.
