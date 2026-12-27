# R5-002 — Korelasi Akar Masalah View Lambat ke Baris Kode

- **Status:** `AUDITED-CONFIRMED` (bukti CDP CPU Profiler + pembacaan langsung baris kode)

## 1. Penyebab Utama #1: Uncached `buildAttendanceCodeAliasLookup()` di Loop `karyawan × hari`

- **Bukti Runtime (CDP CPU Profiler):**
  - `attendanceReport`: `normalizeStaffAttendanceCode` **782,4 ms total** (`normalizeAttendanceCodeToken` **297,1 ms self**, `normalizeAttendanceCodeMappings` **195,4 ms self**, `buildAttendanceCodeAliasLookup` **184,8 ms self**, `parseMappingTokenList` **120,3 ms self**).
  - `attendanceStaffManagement`: `overlayReholzLiveOntoComputed` **505,6 ms total**, `normalizeStaffAttendanceCode` **482,3 ms**.
  - `performanceAppraisal`: `hydrateStaffComputedRpcPayload` **398,2 ms total**, `normalizeStaffAttendanceCode` **382,3 ms** (membuat **warm LT 2.215 ms**!).
- **Baris Kode Eksak:**
  - `assets/js/views/ops-core.js:3597-3600` — di dalam loop `for (const sum of computed.summaries) { for (const d of sum.days) { ... } }`, memanggil `normalizeStaffAttendanceCode(curRaw, { isReholz, settings: effSettings })` **tanpa meneruskan `lookup` yang sudah dihitung sekali!**
  - `assets/js/attendance-logic.js:288-306` (`resolveCodeLookupArg`) — **tidak memiliki `WeakMap` cache**; langsung memanggil `buildAttendanceCodeAliasLookup(settingsObj)` dari nol pada setiap panggilan!
  - `assets/js/ops-settings-logic.js:197-286` — setiap panggilan membangun ulang 19 `Set`, 1 `Map`, dan menjalankan regex/split/trim/uppercase untuk seluruh alias kode!

## 2. Penyebab Utama #2: Uncached `normalizeOpsSettings()` & `normalizeMealTitikGroups()` di Tight Loop

- **Bukti Runtime (CDP CPU Profiler):**
  - `mealAllowanceReport`: `hydrateStaffMealRpcPayload` **1.563,3 ms**, `normalizeOpsSettings` **1.197,8 ms**, `calculateEkstraMealUnits` **872,1 ms**, `normalizeMealTitikGroups` **458,1 ms + 223,6 ms self** (2 instance module!).
  - `stationeryStock`: **309,2 ms dari 362,1 ms total render (85,4%)** habis di `resolveCanonicalSloc` → `normalizeOpsSettings`!
  - `driverChecksheetReport`: `normalizeOpsSettings` **256,6 ms** (self `normalizeMealTitikGroups` **89,1 ms**).
- **Baris Kode Eksak:**
  - `assets/js/ops-settings-logic.js:989` (`normalizeOpsSettings`) — **tidak memiliki memoization / `WeakMap`**.
  - `assets/js/ops-settings-logic.js:437` (`normalizeMealTitikGroups`) — membangun ulang array + `Set` + regex uppercase untuk seluruh nama karyawan titik makan setiap dipanggil.
  - `assets/js/ops-settings-logic.js:1284-1291` (`calculateEkstraMealUnits`) — memanggil `normalizeOpsSettings(settingsOrAttCfg)` ulang untuk setiap sel hari karyawan!
  - `assets/js/stationery-logic.js:317-318` (`resolveCanonicalSloc`) — memanggil `normalizeOpsSettings(settings)` ulang hanya untuk membaca `cfg.stationery.canonicalSlocs`!

## 3. Penyebab Utama #3: HTML Monster & Tanpa Virtualisasi Tabel

- **Bukti Runtime:**
  - `attendanceUpload`: **1.627 KB HTML**, **138.721 DOM nodes**, **609 ms Layout**, **274 ms Recalc**, **1.865 ms LT** (0 request!).
  - `tracking`: **854 KB HTML**, **710 baris**, **598 ms Layout**, **21 Long Tasks (1.584 ms)** + `parseExternalDateToIso` (`workspace-logic.js:318`, **80,9 ms** total).
  - `stage1`: **787 KB HTML**, **461 ms Layout (49 pass)**, **1.593 ms LT**.
  - `stage2`: **472 KB HTML**, **572 ms Layout (21 pass)**, **1.308 ms LT**.
  - `invited`: **519 KB HTML**, **825 baris**, **414 ms Layout (66 pass)**, **835 ms LT**.
- **Baris Kode Eksak:** `assets/js/views/ops-att-views.js:417`, `assets/js/views/admin-recruit-stages.js:1619,1751,2887`, `assets/js/workspace-logic.js:318,1150,1724`, `assets/js/common.js:762,834` (`renderChunkedRows`).

## 4. Penyebab #4: Background Prefetch Bocor Lintas View

- **Bukti Runtime:** Saat membuka `contracts` (modul Kontrak), CPU profiler merekam `runPrefetch` dari `driver-reports.js` memakan **186 ms CPU + 52 ms GC**.
- **Baris Kode Eksak:** `assets/js/driver-reports.js:2033-2046` (`scheduleAdjacentDriverPrefetch`) — hanya memeriksa `if (!host.isConnected)`, **bukan apakah view aktif masih `driverChecksheetReport` / `driverSalaryReport`**, sehingga prefetch tetap dieksekusi setelah user pindah menu!
