# AUDIT RUNTIME LENGKAP — HR&GA WORKSPACE (`hrmbm/ws`)

- **Tanggal:** 2026-12-27
- **Mode:** **100% READ-ONLY** (tidak ada kode proyek atau data produksi yang diubah)
- **Metode:** Playwright Chromium Headless + Chrome DevTools Protocol (`Performance`, `Network`, `Profiler` CPU sampling, `PerformanceObserver('longtask')`, decoder WebSocket Phoenix v2.0.0)
- **Akun Pengujian:** Admin (kredensial/PIN, JWT, API key, dan PII **diredaksi penuh**)
- **Cakupan:** Cold unauth `/`, Login & Dashboard Bootstrap, **seluruh 33 view operasional/admin (cold + warm)**, 3-cycle memory/listener stress, rapid navigation stress, warm reload `/`, IndexedDB/`localStorage`/SW/header, WebSocket Realtime, dan 5 sub-portal (`/pa/`, `/apply/`, `/form/`, `/disc/`, `/reholz/apply/`).

---

## Ringkasan Eksekutif: Mengapa Aplikasi Terasa "Lemot di Semua Sisi"?

Pengukuran runtime membuktikan **bukan satu masalah tunggal**, melainkan **4 akar masalah yang saling menumpuk**:

1. **Komputasi normalisasi settings & kode absensi berulang tanpa cache (`ops-settings-logic.js`, `attendance-logic.js`)** — **Penyebab #1 freeze CPU di hampir semua view Ops & PA.**
   - `buildAttendanceCodeAliasLookup()` dan `normalizeOpsSettings()` dibangun ulang **ribuan kali** di dalam loop `karyawan × hari` (dan bahkan di loop lokasi ATK!).
   - Terukur langsung oleh CDP CPU Profiler:
     - `attendanceReport`: `normalizeStaffAttendanceCode` **782,4 ms** (LT cold **3.493 ms**, warm **1.583 ms**)
     - `mealAllowanceReport`: `normalizeOpsSettings` **1.197,8 ms** + `calculateEkstraMealUnits` **872,1 ms** + `normalizeMealTitikGroups` **681,7 ms self** (LT cold **2.368 ms**)
     - `attendanceStaffManagement`: `overlayReholzLiveOntoComputed` **505,6 ms** (LT cold **861 ms**)
     - `performanceAppraisal`: `hydrateStaffComputedRpcPayload` **398,2 ms** (LT warm **2.215 ms — 2,2× lebih lambat dari cold!**)
     - `stationeryStock`: **309,2 ms dari 362,1 ms (85,4%)** habis hanya untuk `resolveCanonicalSloc → normalizeOpsSettings`!
2. **HTML Monster & tidak adanya virtualisasi tabel** — **Penyebab #2 freeze Layout/Recalc & DOM Bloat.**
   - `attendanceUpload` (0 request!): **1.627 KB HTML**, **138.721 DOM nodes**, **609 ms Layout**, **274 ms Recalc**, **1.865 ms LT**.
   - `tracking` (0 request!): **854 KB HTML**, **710 baris**, **598 ms Layout**, **21 LT / 1.584 ms**.
   - `stage1`: **787 KB HTML**, **461 ms Layout (49 pass)**, **1.593 ms LT**.
   - `stage2`: **472 KB HTML**, **572 ms Layout (21 pass)**, **1.308 ms LT**.
   - `invited`: **519 KB HTML**, **825 baris**, **414 ms Layout (66 pass)**, **835 ms LT**.
   - Puncak DOM nodes selama sesi mencapai **283.175 nodes** & **1.970 listeners** (baseline login hanya 1.907 nodes!), stabil di **63.775 nodes / 28,5 MB heap** setelah GC.
   - Rapid navigation (100 ms antar klik) memicu **72 Long Tasks** (max **2.138 ms** freeze penuh).
3. **Network Waterfall, Login Lambat & Request Duplikat** — **Penyebab #3 rasa lambat saat membuka aplikasi & berpindah modul.**
   - Login ke dashboard (`timeToShellMs`): **4.723 ms**, didominasi `POST /functions/v1/admin-login` (**3.145 ms**) + 3× `OPTIONS` (**831 ms**).
   - `GET /rest/v1/portal_settings` dipanggil **22× di 9 fase** (**7.804 ms kumulatif**, 13× `OPTIONS`) untuk hanya 39,6 KB data.
   - Payload terbesar: `list_ops_domain_bundle` (**600,5 KB / avg 985 ms**), `candidate_stage1_applications` (**473,8 KB**), `list_applicants_lean` (**350,9 KB**), `get_pa_workspace_bundle_rpc` (**2.337 ms**).
   - Backend kedua ReHolz (`qfnlnaaamgbdfpapalvc.supabase.co`) dipanggil langsung dari browser (0,45–1,84 s per RPC).
4. **Split ES Module Graph, 10× HTTP 404 `.webp` & SW Double-Fetch.**
   - `ops-settings-logic.js` dan `workspace-logic.js` di-import sebagian dengan `?v=20261124-hrga-workspace-22` dan sebagian bare → browser memuat & mengeksekusi **2 instance terpisah** (terlihat di network & CPU stack trace!).
   - **10 HTTP 404** untuk `.webp` yang tidak ada (`login-architecture.webp`, `interior-atelier-banner.webp`, 6× `dash_*.webp`).
   - Cold load menggandakan unduhan 18 aset statis (`admin.js` **×3**, `cache.js` **×3**, dll.) akibat instalasi `sw.js` paralel.
   - Prefetch `driver-reports.js:2036` bocor ke view lain (`contracts` terkena **186 ms CPU**).

---

## Ringkasan Indeks Dokumen Audit Lengkap

- **Fase R1 (Startup, Login, Warm Reload):**
  - `audit/R1/cold-unauth-load.md`
  - `audit/R1/login-bootstrap.md`
  - `audit/R1/warm-reload.md`
- **Fase R2 (Benchmark 34 Menu Cold & Warm):**
  - `audit/R2/menu-inventory.md`
  - `audit/R2/views-recruitment.md`
  - `audit/R2/views-hr-admin.md`
  - `audit/R2/views-ops-attendance.md`
  - `audit/R2/views-ops-driver.md`
  - `audit/R2/views-ops-other.md`
  - `audit/R2/warm-switching.md`
  - `audit/R2/SUMMARY.md`
- **Fase R3 (Network, Supabase, Storage, Realtime, SW):**
  - `audit/R3/supabase-breakdown.md`
  - `audit/R3/duplicate-requests.md`
  - `audit/R3/idb-storage-usage.md`
  - `audit/R3/realtime-runtime.md`
  - `audit/R3/sw-cache-headers.md`
- **Fase R4 (CDP Long Tasks, Leak, Rapid Nav, Sub-Portal):**
  - `audit/R4/cdp-long-tasks.md`
  - `audit/R4/memory-listener-leak.md`
  - `audit/R4/rapid-navigation.md`
  - `audit/R4/subportals-runtime.md`
- **Fase R5 (Korelasi Kode & Keamanan):**
  - `audit/R5/root-cause-startup.md`
  - `audit/R5/root-cause-views.md`
  - `audit/R5/root-cause-network-cache.md`
  - `audit/R5/security-integrity-notes.md`
- **Fase R6 (Register & Rencana Perbaikan):**
  - `audit/R6/bottleneck-register.md`
  - `audit/VIEW_BENCHMARK_TABLE.md`
  - `audit/NETWORK_AND_SUPABASE_REPORT.md`
  - `audit/MEMORY_AND_LONG_TASK_REPORT.md`
  - `audit/PROPOSED_SPEEDUP_PLAN.md`

---

## Ringkasan 5 Aksi Perbaikan Paling Berdampak (Rekomendasi)

1. **`WeakMap` memoization** pada `normalizeOpsSettings`, `buildAttendanceCodeAliasLookup`, `normalizeMealTitikGroups` + kirim `lookup` sekali di luar loop (`ops-settings-logic.js`, `attendance-logic.js`, `ops-core.js`, `stationery-logic.js`).
2. **Satukan URL import ES module** (hapus mismatch bare vs `?v=...`) agar tidak ada 2 instance modul terpisah.
3. **Dedupe & cache `portal_settings` in-memory** (hilangkan **22× `GET` / 7,8 detik**).
4. **Paginasi / virtualisasi tabel besar** (`attendanceUpload`, `tracking`, `stage1`, `stage2`, `invited`) untuk memangkas **400–600 ms layout** & **>100K DOM nodes**.
5. **Perbaiki `admin-login` (3,1 s) + hapus 10× 404 `.webp` + batalkan prefetch `driver-reports.js` saat pindah view**.
