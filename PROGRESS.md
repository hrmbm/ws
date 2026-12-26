# Progress Log

> Phase 1–61 telah selesai dan diarsipkan.
> Aturan kerja aktif: tulis & perbarui progres per checkpoint kecil (`CP-62.x`), jaga penyesuaian manual HR tetap aman (`staff_attendance_reviews`, `staff_meal_overrides`, `driver_attendance_reconciliations`), proyek ReHolz **read-only**, UI bersih tanpa teks panduan tambahan, ubah pengaturan lama di tempat (tanpa menumpuk aturan duplikat).

---

## Phase 62: Perbaikan Invited, Absensi & Uang Makan Driver, Konsistensi Report, ReHolz Approval, & Optimasi Performa Ekstrim

### Audit Root Cause (Sebelum Perbaikan)
1. **Tab `Invited` Crash & Payload Besar**:
   - `assets/js/views/admin-recruit-stages.js` memakai `aggregateCvScreeningBySource(...)` tanpa mengimpornya dari `../workspace-logic.js` → `ReferenceError` saat masuk tab `Invited`.
   - `fetchStage1Applications()` di `assets/js/admin.js` mengunduh penuh kolom `experience_details` (`~1.81 MB`) untuk daftar ringan meski tampilan tabel hanya memerlukan metadata ringan & detail penuh baru diperlukan saat membuka detail kandidat.
2. **Status `MENUNGGU_PERSETUJUAN` (⏳) ReHolz di WS (`26` sel pada Attendance Report)**:
   - RPC database WS mengembalikan `0` sel pending; seluruh `26` sel `⏳` berasal dari `assets/js/reholz-sync.js` & overlay `assets/js/views/ops-core.js`:
     - **Pola A**: Satu hari punya pasangan tap di mana Clock In sudah `VALID` / `DISETUJUI` (atau punya `[[RHATT=H]]`), sedangkan Clock Out berstatus `PENDING_ATASAN`. Baris agregator `isPending` menimpa status hari tersebut menjadi `MENUNGGU_PERSETUJUAN`.
     - **Pola B**: Record ReHolz sudah memiliki `attendance_code` eksplisit / `[[RHATT=P1]]` / `attendance_mode=PIKET` namun `status_approval === 'PENDING_ATASAN'`; `mapReholzLiveStatusCode` memeriksa `PENDING_ATASAN` lebih dulu sehingga menimpa kode manual/auto-approved.
     - **Pola C**: `overlayReholzLiveOntoComputed` & `overlayReholzLiveOntoMeal` di `ops-core.js` menimpa sel WS yang sudah memiliki pasangan jam masuk/pulang atau status terkonfirmasi bila `evCode === 'MENUNGGU_PERSETUJUAN'`.
3. **Aturan Kehadiran Driver di Attendance Management**:
   - SQL `get_staff_attendance_computed_rpc` & `get_staff_meal_report_rpc` + logic klien (`attendance-logic.js`, `ops-staff-views.js`) masih mengikat driver ke cek pasangan wajib (`has_incomplete_pair AND v_meal_req_checkout` → `PERLU_PEMERIKSAAN_HR` + `Tanpa Clock In/Out`), belum otomatis menetapkan `H` (hari kerja) atau `P` (hari libur) saat driver hanya punya clock-in atau clock-out, dan belum otomatis `L` / `OFF` saat kosong di hari libur sambil tetap fleksibel saat disesuaikan HR.
4. **Aturan Uang Makan Driver**:
   - `driver-logic.js` baru mengecualikan `SUNDAY` / `HOLIDAY` untuk uang makan driver, belum mengecualikan `SATURDAY` (`0`).
   - SQL `get_staff_attendance_computed_rpc`, `get_staff_meal_report_rpc`, `attendance-logic.js`, `ops-core.js`, dan `ops-staff-views.js` belum menerapkan cabang khusus driver: masuk di hari kerja (walau hanya clock-in ATAU clock-out, tanpa batas terlambat/pulang awal) → **Rp 7.500**, **Ekstra Meal = Rp 0**, kecuali **Sabtu & Hari Libur = Rp 0** (dengan tetap menghormati override manual HR). Label pengaturan di `ops-settings-views.js` diperbarui di tempat tanpa menumpuk rule baru.
5. **Konsistensi Inklusi/Eksklusi Report**:
   - SQL `get_staff_attendance_computed_rpc` (baris 327) & `get_staff_meal_report_rpc` (baris 337–338) serta `ops-staff-views.js` (`includeDrivers = false`) melakukan hardcoded exclusion terhadap `SOPIR`/`DRIVER` dari Staff Attendance & Meal Report. Semua karyawan aktif yang tidak dikecualikan di Settings harus tampil di report, dan pengecualian fleksibel per report/Settings bekerja konsisten (sementara Driver Salary & Checksheet tetap memfilter berdasarkan jabatan driver).
6. **Bottleneck Performa & Progress Bar**:
   - `finishWorkspaceProgress` menahan transisi minimal `500 ms` (`260ms + 240ms`), membuat tab kosong/placeholder (`vehicleDatabase`, `vehicleExpenses`, `holidayDutyReport`) tetap terasa lambat.
   - `reholz-sync.js` meng-cache semua 4 RPC ReHolz berdasarkan kunci eksak `startDate|endDate`, sehingga geser mingguan Meal Report selalu menembak ulang `hr_get_employee_directory`, `hr_get_pending_approval_tracking`, `hr_get_leave_list_v2`, dan `hr_get_attendance_monitoring` (`~660 KB–987 KB`).
   - `staff_attendance_monthly_recaps` pada perpindahan bulan historis mengunduh seluruh tahun (`531 KB`) ketimbang bulan aktif + kolom minimal.
   - `vehicleReports` dan beberapa tab ops memicu slice `employees` (`125 KB`) & `list_ops_domain_bundle` (`335 KB`) secara berlebihan, dan perubahan rentang waktu/filter di dalam view belum menggerakkan progress bar terpadu serta masih mereset/mengosongkan DOM penuh berulang kali.
   - `realtime.js` melakukan `loadView(..., true)` penuh saat ada event perubahan.

---

### Benchmark BEFORE (Pengukuran Real Playwright Sebelum Perubahan)

| Skenario / Tab / Aksi | Waktu (ms) | Request | Payload (Bytes) | Catatan |
|---|---:|---:|---:|---|
| Boot Dashboard (cold) | 2,128 | 6 | 1,851 B | RPC dashboard bundle |
| Tab `Invited` | 1,894 | 6 | 1,959,707 B | **CRASH** `ReferenceError: aggregateCvScreeningBySource` + `1.81 MB` stage1 |
| Tab `Vehicle Reports` | 875 | 2 | 196,059 B | Menarik `employees` + ops bundle meski placeholder |
| Tab `Vehicle Database` (placeholder) | 517 | 0 | 0 B | Tertahan timer progress `500 ms` |
| Tab `Vehicle Expenses` (placeholder) | 515 | 0 | 0 B | Tertahan timer progress `500 ms` |
| Tab `Holiday Duty` (placeholder) | 100 | 0 | 0 B | Sudah ter-cache sebelumnya |
| Tab `Attendance Management` | 2,333 | 6 | 220,106 B | Memuat computed + ReHolz |
| `Attendance Management` rentang 23 hari | 2,508 | 9 | 3,728,390 B | Render ulang tbody + re-fetch |
| Tab `Attendance Report` (cold ReHolz) | 3,828 | 8 | 1,376,507 B | `26` sel `⏳` salah; `987 KB` ReHolz monitoring |
| `Attendance Report` `< Prev` (2026-11) | 1,107 | 1 | 531,841 B | Tarik seluruh `staff_attendance_monthly_recaps` 1 tahun |
| Tab `Meal Allowance Report` | 1,746 | 6 | 205,384 B | Tanpa driver (hardcoded exclude) |
| `Meal Allowance Report` `< Prev` (7d) | 1,512 | 5 | 660,030 B | Cache miss ReHolz karena key tanggal eksak |
| Tab `Driver's Salary` | 973 | 2 | 460,994 B | Tarik `employees` (25 kolom) + `ops_domain_bundle` |
| Tab `Driver's Time Checksheets` (warm) | 223 | 0 | 0 B | `7` driver checksheets |
| Public `/apply/`, `/form/`, `/disc/` & `/reholz/*` | 666–1,604 | — | — | 0 JS error saat boot (belum uji alur interaksi penuh) |

---

### Micro-Checkpoints Phase 62

- [x] **CP-62.1**: Audit sumber kode, SQL RPC & ReHolz read-only, ukur benchmark BEFORE via Playwright, dan tulis rencana + baseline di `PROGRESS.md`.
- [x] **CP-62.2**: Perbaiki tab `Invited` (`aggregateCvScreeningBySource` import di `admin-recruit-stages.js`) & ringankan payload `fetchStage1Applications()` di `admin.js` (tetap pertahankan badge brand/skor via `_slim` + hidrasi detail saat klik); verifikasi Playwright tab `Invited` (`1.456 ms`, payload turun `1,96 MB → 761 KB`, `949 kandidat` & `2249 CV`, `0` error) + `Stage 1` detail modal (`9` item QA, `180` badge ReHolz, `0` error).
- [x] **CP-62.3**: Perbaiki resolusi status `MENUNGGU_PERSETUJUAN` ReHolz di `reholz-sync.js`, `ops-core.js`, dan `attendance-logic.js` (prioritas punch `VALID`/`DISETUJUI` dan kode eksplisit `attendance_code`/`[[RHATT=...]]`/`PIKET`, tanpa menimpa data terkonfirmasi/berpunch WS); verifikasi Playwright pada `Attendance Report`: sel `⏳` turun `26 → 8` (hanya pengajuan/absen murni `PENDING` tanpa punch `VALID`), `0` error.
- [x] **CP-62.4**: Terapkan fleksibilitas kehadiran Driver di SQL (`get_staff_attendance_computed_rpc`, `get_staff_meal_report_rpc` + `database/migrations/20261224_phase62_driver_att_meal_reports.sql`) dan klien (`attendance-logic.js`, `ops-staff-views.js`, termasuk opsi `OFF` pada dropdown penyesuaian): 1 punch (termasuk hari Minggu/libur seperti `TEGUH SUSANTO 2026-12-06` & `BUDI HARTOYO 2026-12-18`) masuk antrean HR (`Tanpa Clock Out`/`Tanpa Clock In`) dan otomatis berubah menjadi `H`/`P` saat jam dilengkapi; kosong menjadi `L`/`OFF`; driver bebas `T`/`PA` (`0` error di Playwright).
- [x] **CP-62.5**: Perbaiki aturan Uang Makan Driver di SQL (`get_staff_attendance_computed_rpc` v35, `get_staff_meal_report_rpc` v34 + `database/migrations/20261224_phase62_driver_att_meal_reports.sql`) dan klien (`ops-settings-logic.js`, `ops-settings-views.js`, `driver-logic.js`, `attendance-logic.js`, `ops-core.js`, `ops-staff-views.js`): hadir hari kerja (walau 1 punch atau terlambat seperti `BUDI HARTOYO 2026-12-11/14/17/18`) = Rp 7.500, Ekstra Meal = Rp 0, Sabtu (termasuk 2 punch `SURYANTO 2026-12-19`) & Hari Libur = Rp 0; label pengaturan diperbarui di tempat menjadi `Uang Makan Driver Kecuali Hari Sabtu & Hari Libur` (`0` error di Playwright).
- [x] **CP-62.6**: Hapus hardcoded exclusion driver di SQL report RPC, `isEmployeeExcludedFromAttendance`, & `ops-staff-views.js` agar seluruh karyawan aktif yang tidak dikecualikan di Settings tampil konsisten di semua report, sementara filter jabatan driver + `driver.excludedDriverNames` tetap berlaku khusus report driver; terverifikasi Playwright (`Attendance Report`: `170` baris, semua 8 driver incl. `SIKUS: true`, `TAN SYLVIA DEWI: false`, `8` `⏳`; `Meal Report 18–24 Des`: `146` baris, semua 8 driver incl. `SIKUS: true`, `TAN SYLVIA DEWI: false`, `BUDI HARTOYO` & `SURYANTO` masing-masing `4` hari = `Rp 30.000`, Ekstra Meal `Rp 0`; `Driver's Salary`: `7` driver, `SIKUS: false`; `0` error).
- [x] **CP-62.7**: Optimasi Performa Bagian 1 selesai: `reholz-sync.js` (cache independen direktori 5m, pending 2m, cuti per tahun 5m, + superset window reuse `hr_get_attendance_monitoring`), `ops-core.js` (skip ekstra query `loadLewatHariReviewsMap` untuk RPC `v32–v39`, `daysBack` ramping `60/90`, `loadMonthlyAttendanceRecaps` filter bulan + kolom ramping + slicing cache tahunan, `invalidateOpsTables`), `ops-views.js` (export `invalidateOpsDomain` & `invalidateOpsTables`), dan `admin.js` (placeholder tabs & `vehicleReports` return `[]` slices agar tidak menarik 5 slice rekrutmen, `finishWorkspaceProgress` dipercepat `260+240ms → 50+150ms`, helper `setSubProgress`/`finishSubProgress`/`runWithProgress`, realtime delta `invalidateOpsTables` + `loadView(..., false)`).
- [x] **CP-62.8**: Optimasi Performa Bagian 2 selesai: `ops-staff-views.js` (patching inkremental `#ops-srep-abs-title`/`#ops-srep-abs-wrap`/`#ops-meal-title`/`#ops-meal-kpi-slot`/`#ops-meal-depts-slot` tanpa teardown toolbar periode/filter, `loadMonthlyAttendanceRecaps` difilter per `month`, bar progres atas `#workspace-load-progress` aktif saat pindah rentang/periode/filter tanpa teks panduan, opacity halus saat memuat), dan `driver-reports.js` (bar progres atas aktif saat pindah bulan/periode/tab/filter checksheet).
- [x] **CP-62.9**: Uji End-to-End Playwright selesai (`0` console error & `0` page error di seluruh tab workspace, perpindahan periode, dan 6 halaman publik `/apply/`, `/form/`, `/disc/`, `/reholz/apply/`, `/reholz/form/`, `/reholz/disc/`), plus `tests/phase62.test.mjs` ditambahkan dan `tests/phase60.test.mjs` / `tests/phase61.test.mjs` diselaraskan (`22/22` pass).
- [x] **CP-62.10**: `PROGRESS.md` diperbarui dengan tabel BEFORE vs AFTER, file sementara `/tmp/*.sql` & `/tmp/*.mjs` dibersihkan, serta `node --test`, `compile_applet`, dan `lint_applet` dijalankan.

### Benchmark AFTER vs BEFORE (Playwright Real Browser)

| Skenario / Tab / Aksi | BEFORE (ms) | AFTER (ms) | Payload BEFORE | Payload AFTER | Perubahan |
|---|---:|---:|---:|---:|---|
| Boot Dashboard (cold) | 2,128 | 2,099 | 1.9 KB | — | Stabil |
| Tab `Invited` (cold / warm) | 1,894 (**CRASH**) | 1,278 / **138** | 1,959.7 KB | **744.7 KB** / **0 KB** | Fix crash & **-62%** payload |
| Tab `Vehicle Database` (placeholder) | 517 | **102** / **90** | 0 B | **0 KB** | **-80%** waktu (no 5 slices) |
| Tab `Vehicle Expenses` (placeholder) | 515 | **89** | 0 B | **0 KB** | **-83%** waktu |
| Tab `Vehicle Reports` (cold / warm) | 875 | **308** / **91** | 196.1 KB | **69.1 KB** / **0 KB** | **-65%** waktu & payload |
| Tab `Holiday Duty` (placeholder) | 100 | **92** | 0 B | **0 KB** | Instan |
| Tab `Attendance Management` (cold) | 2,333 | **2,033** | 220.1 KB | 215.9 KB | Driver fleksibel + `OFF` |
| Tab `Attendance Report` (cold / warm) | 3,828 | **2,546** / **364** | 1,376.5 KB | 1,264.5 KB / **0.3 KB** | `⏳` **26 → 8**, **0** ReHolz warm |
| `Attendance Report` `< Prev` (2026-11) | 1,107 | **416** | 531.8 KB | **44.4 KB** | **-62%** waktu, **-91.6%** payload, sub-progress aktif |
| Tab `Meal Allowance Report` (cold / warm) | 1,746 | **685** / **497** | 205.4 KB | **118.6 KB** / **0.3 KB** | **-61%** waktu, **0** ReHolz call |
| `Meal Allowance Report` `< Prev` (7d) | 1,512 | **1,329** | 660.0 KB | **203.8 KB** | **-69%** payload, sub-progress aktif |
| Tab `Driver's Salary` (cold / warm) | 973 | **735** / **150** | 461.0 KB | 450.2 KB / **0 KB** | `7` driver (`SIKUS` tetap dikecualikan di payroll driver) |
| Tab `Driver's Time Checksheets` (warm) | 223 | **129** | 0 B | **0 KB** | **-42%** waktu |
| 6 Halaman Publik (`/apply/`, `/form/`, `/disc/`, `/reholz/*`) | 666–1,604 | 1,469–2,234 | — | — | Semua HTTP `200`, form/input lengkap, **0 error** |

### Ringkasan Perubahan Database & Kode (Phase 62)
- SQL WS (`database/migrations/20261224_phase62_driver_att_meal_reports.sql`): `get_staff_attendance_computed_rpc` (`v36`), `get_staff_meal_report_rpc` (`v35`), `get_staff_attendance_summary_rpc` — aturan driver fleksibel (`1 punch` → `PERLU_PEMERIKSAAN_HR`, `2 punch` → `H`/`P`, kosong → `L`/`OFF`, bebas `T`/`PA`), uang makan driver Rp 7.500 (Sen–Jum inkl. 1 punch, Rp 0 Sabtu/Minggu/libur, Ekstra Meal Rp 0), dan hapus hardcoded exclusion driver (semua karyawan aktif yang tidak dikecualikan di Settings tampil konsisten).
- ReHolz (`qfnlnaaamgbdfpapalvc`): tetap **100% read-only** tanpa mutasi apa pun.
- Penyesuaian manual HR (`staff_attendance_reviews`, `staff_meal_overrides`, `driver_attendance_reconciliations`) tidak diubah/dihapus dan tetap menjadi prioritas utama.

---

## Phase 66: Pemetaan Kode Presensi Fleksibel di Settings, Perbaikan `ITB → I` ReHolz, & Pemindahan Performance Appraisal ke Reports

### Audit Root Cause (Sebelum Perbaikan)
1. **ReHolz `ITB` Masih Muncul Mentah di `Daily Attendance Conclusion`**:
   - `mapReholzLiveStatusCode` di `assets/js/reholz-sync.js` mengembalikan token eksplisit non-`P`/`MENUNGGU_PERSETUJUAN` (`up`) secara mentah tanpa memanggil `normalizeReholzAttendanceCode`, sehingga `ITB` tersimpan mentah sebagai `raw_code` / `source_status` pada `reholz_live`.
   - `overlayReholzLiveOntoComputed` & `overlayReholzLiveOntoMeal` serta `hydrateStaffComputedRpcPayload` & `hydrateStaffMealRpcPayload` di `assets/js/views/ops-core.js` juga langsung memakai `ev.raw_code || ev.source_status` atau `d.code` tanpa normalisasi melalui aturan pemetaan kode presensi; baris `sum.counts` tidak menjumlahkan `ITB` ke kolom `I` / `Tot PG`.
   - Sel pada grid `buildAbsRowHtml` di `assets/js/views/ops-staff-views.js` menampilkan `d.code` apa adanya.
2. **Pemetaan Kode Presensi Masih Hardcoded**:
   - Seluruh alias kode ReHolz & upload (`ITB`/`BPJS` → `I`, `SDR`/`STD` → `S`, `CBA`/`CH`/`CK`/`CL`/`CM`/... → `CI`, `SDL1–4` → `L`, `SDL P`/`PIKET` → `P`, dll.) serta fallback kode tak dikenal ReHolz masih tertanam statis di `assets/js/attendance-logic.js` (`REHOLZ_*_CODES`), belum tersedia di `Settings` (`Cuti & Kode Absensi`) untuk diubah fleksibel.
3. **Navigasi `Performance Appraisal`**:
   - Item menu `performanceAppraisal` pada `index.html` dan `PORTAL_MENU_GROUPS` (`assets/js/workspace-logic.js`) masih berada di grup `Attendance Suite → Operations`, belum dipindahkan ke `Attendance Suite → Reports` tepat di bawah `Holiday Duty`.

### Micro-Checkpoints Phase 66
- [x] **CP-66.1**: Konfigurasi & normalizer `codeMappings` + `reholzUnknownCodeTarget` ditambahkan di `assets/js/ops-settings-logic.js` sehingga seluruh pemetaan kode sumber → kode kanonik (`H, S, I, A, T, PA, P, CT, CI, PC, L, OFF, DS, PG, MENUNGGU_PERSETUJUAN`) fleksibel & tersimpan di `portal_settings`.
- [x] **CP-66.2**: `normalizeReholzAttendanceCode`, `normalizeStaffAttendanceCode`, parser, serta logika proses di `assets/js/attendance-logic.js`, `assets/js/views/ops-att-views.js`, dan `assets/js/reholz-sync.js` diperbarui agar `ITB → I` serta seluruh pemetaan Settings berlaku di `mapReholzLiveStatusCode` (tanpa mengembalikan kode mentah `ITB`), menyimpan `reholzRawCode` di `raw_payload`, dan menjaga ReHolz tetap read-only.
- [x] **CP-66.3**: `hydrateStaffComputedRpcPayload`, `hydrateStaffMealRpcPayload`, `overlayReholzLiveOntoComputed`, `overlayReholzLiveOntoMeal` (`assets/js/views/ops-core.js`) dan `assets/js/views/ops-staff-views.js` menormalisasi kode + merekalkulasi `counts` (`I`, `Tot PG`, dll.) & uang makan sesuai pemetaan Settings, tanpa menyentuh review/override manual HR yang sudah terkonfirmasi.
- [x] **CP-66.4**: **Kamus & Pemetaan Kode Kehadiran** disatukan secara bersih di Settings Tab `Cuti & Kode Absensi` (`assets/js/views/ops-settings-views.js`, tanpa teks panduan tambahan maupun kartu duplikat) dan `Performance Appraisal` dipindahkan ke `Reports` tepat di bawah `Holiday Duty` (`index.html`, `assets/js/workspace-logic.js`).
- [x] **CP-66.5**: `tests/phase66.test.mjs` ditambahkan dan `tests/phase59.test.mjs` diselaraskan; seluruh suite `node --test tests/*.test.mjs` (`32/32` lulus), `compile_applet`, dan `lint_applet` terverifikasi bersih.

---

## Phase 67: Kelengkapan Data Historis Daily Attendance, PDF Konklusi Fleksibel, Perbaikan Kalkulasi PA, & Keandalan/Kecepatan Semua Report

### Audit Root Cause (Sebelum Perbaikan)
1. **Bulan Historis Sebelum WS Launch (`< 2026-12`) Kosong di `Daily Attendance Conclusion`**:
   - `MONTHLY_RECAP_SLIM_COLS` di `ops-core.js` menghilangkan `h_days`, `ci_days`, dan `pg_days`, serta belum ada fallback `.select('*')` jika query kolom spesifik gagal; hasil kosong/error langsung di-cache selama 3 menit (`monthlyRecapsCache`).
   - Backend `/api/hrms/pull-attendance` (`getAbsensi`) dan `saveMonthlyAttendanceRecaps` sudah tersedia, namun belum pernah dipanggil oleh klien di `ops-staff-views.js` maupun `ops-core.js`; tabel historis & ekspor hanya menampilkan 9 kode (kurang `H`, `P`, `CI`).
   - Jika data harian (`attendance_raw_events`) sebenarnya ada di WS untuk bulan historis, `loadHistoricalMonthlyAbsensi` langsung mengabaikannya tanpa memeriksa `callStaffComputedRpc`.
2. **Perhitungan `Performance Appraisal` Tidak Akurat**:
   - Ketika `monthlyRecaps` Jan–Nov gagal/kosong, `normMonths` menyusut menjadi `1` (hanya Desember) sehingga keterlambatan/izin Desember dinilai berlebihan (`aspect_6 = 1`).
   - Jalur RPC `loadPaWorkspaceBundle` tidak menjalankan `hydrateStaffComputedRpcPayload` (`ITB → I`, aturan Settings) maupun `overlayReholzLiveOntoComputed` pada `decemberRows`, dan tidak memiliki fallback `portal_settings` / HRMS pull jika `monthlyRecaps` kosong.
   - `fetchCompiledPaDataset` memanggil `getAllKnownEmployees(ctx)` secara sinkron tanpa memastikan `ensureLiveEmployeesLoaded(ctx)` selesai.
3. **Semua Report Lambat & Sering Gagal Mengambil Data**:
   - `safeRpcCall`, `callReholzReadRpc`, dan query Supabase belum memiliki batas waktu (*timeout*), membuat report menggantung saat jaringan/ReHolz lambat.
   - Error jaringan/timeout pada `ensureReholzPinSession` mengunci `reholzFailedAuthKey` sepanjang sesi halaman.
   - Cache kosong/gagal tersimpan di `monthlyRecapsCache`, `paRecordsCache`, `absReportMemo`, dan `mealReportMemo`, serta fallback `attendance_raw_events` terpotong pada `.limit(2500)`.

### Micro-Checkpoints Phase 67
- [x] **CP-67.1**: Perbaiki `loadMonthlyAttendanceRecaps` (12 kode lengkap incl. `h_days`/`ci_days`/`pg_days`/`p_days`, fallback `select('*')`, tanpa cache error), tambahkan `pullAndSaveMonthlyRecapsFromHrms`, perbaiki `loadHistoricalMonthlyAbsensi` (auto/manual tarik HRMS `↻ Tarik Rekap HRMS` + fallback data harian WS), dan tampilkan seluruh 12 kode (`H, S, I, A, T, PA, P, CT, CI, PC, L, DS`) di tabel & ekspor historis.
- [x] **CP-67.2**: Perbaiki akurasi `Performance Appraisal` di `ops-core.js`, `pa-logic.js`, `ops-pa-views.js`, dan `pa-portal.js` (hidrasi `hydrateStaffComputedRpcPayload` & overlay ReHolz pada `decemberRows`, sinkron `ensureLiveEmployeesLoaded`, fallback `portal_settings` + HRMS pull, konsistensi `months_covered` & `p_days`).
- [x] **CP-67.3**: Tambahkan timeout terukur (`12–15s`) & ketahanan kegagalan jaringan di `supabase.js`, `reholz-sync.js`, `ops-core.js`, `ops-staff-views.js`, dan `driver-reports.js` (paginasi `attendance_raw_events`, cegah cache kosong/error di `monthlyRecapsCache`/`paRecordsCache`/`absReportMemo`/`mealReportMemo`, cegah lockout ReHolz akibat timeout, banner error bersih).
- [x] **CP-67.4**: Tambahkan modal **Report PDF** fleksibel di `Daily Attendance Conclusion` (`ops-staff-views.js`, UI bersih tanpa teks panduan): pilih periode (`Bulanan`, `Tahunan`, `Custom Tanggal`) dan cakupan (`Semua Karyawan`, `Per Departemen`, `Per Orang`), dengan konklusi penuh 12 kode (`H, S, I, A, T, PA, P, CT, CI, PC, L, DS`) & pratinjau cetak PDF.
- [x] **CP-67.5**: Tambahkan `tests/phase67.test.mjs`, jalankan `node --test tests/*.test.mjs` (`38/38` lulus), `compile_applet`, dan `lint_applet`, serta perbarui status final di `PROGRESS.md`.

---

## Phase 68: Optimasi Menyeluruh GitHub Pages + Supabase (Login, Gambar, Semua Menu, Semua Report, Settings, & SWR/IndexedDB Reconciliation)

### Audit Root Cause (Sebelum Optimasi)
1. **Service Worker (`sw.js`), Asset Versioning (`stamp-version.mjs`), & Path Bug**:
   - `sw.js` memakai strategi *network-first* (`cache: 'no-cache'`) untuk seluruh `/assets/*.js|css` pada host produksi (GitHub Pages). Setiap reload meminta ulang 25+ modul ES ke CDN/GitHub Pages alih-alih menyajikan *cache-first / SWR* dari `APP_ASSET_CACHE` (padahal setiap deploy sudah memiliki `ASSET_VERSION` unik & auto-prune).
   - `assets/js/views/ops-core.js` mengimpor `'/vendor/xlsx.mjs'` secara absolut (404 pada subpath `/ws/` di GitHub Pages sebelum fallback CDN).
   - `assets/js/admin.js:461` memakai `DEMO_STAGE1_LEADS_KEY` yang tidak terdefinisi (`ReferenceError` saat `?demo=1`), dan `admin.js:3263` memiliki typo `contractWorkflowCacheLoaded = false` (seharusnya `contractWorkspaceLoaded = false`).
2. **Gambar Belum Terkompresi WebP**:
   - `assets/img/` memuat 8 JPEG berukuran ~680 KB (`login-architecture.jpg` 136 KB, `interior-atelier-banner.jpg` 123 KB, 6 `dash_*.jpg` 51–84 KB) tanpa varian `.webp` maupun `<picture>` fallback dan dimensi eksplisit.
3. **Watermark Backend & Bundle Ops (`osjikdsebniwnzancsjl`)**:
   - `get_workspace_watermarks()` hanya memantau 7 tabel rekrutmen/karyawan; belum ada RPC watermark ringan untuk tabel operasional/report/settings/kontrak/PA. Akibatnya IndexedDB & RAM cache tidak dapat mendeteksi perubahan kecil/besar dari server secara instan dan akurat.
   - `list_ops_domain_bundle` mengambil 8 key `portal_settings` namun melewati `hrga_driver_checksheet_overrides_v1` (94 B), memaksa query tambahan terpisah setiap membuka Driver Reports.
4. **Arsitektur SWR + IndexedDB Belum Terpadu**:
   - Cache modul ops (`staffCompStore`, `staffMealStore`, `monthlyRecapsCache`, `paBundleCache`, `reholz-sync`, `driver-reports`, `employee_assistance_records`) hanya hidup di RAM dan hilang saat reload.
   - `admin.js` memaksa `renderInstantOpsSkeleton()` setiap masuk menu operasional/report/settings meski data warm/IDB sudah ada, menimbulkan kedipan (*skeleton flash*).
   - Perpindahan periode (`< Prev` / `Next >`) dan perpindahan tab (`Driver's Salary`, `Stationery`) me-render ulang header/kontrol secara penuh dan belum melakukan prefetch periode bersebelahan di waktu idle.
5. **Login, Session Restore, & Settings Lambat**:
   - `admin.js` memblokir tampilan shell saat `fromSessionRestore` dengan `await Promise.all([loadUserMenuPermissions, loadUserPaScopes])` meski nilai terakhir sudah ada di cache lokal, dan `pa-portal.js` belum memakai SWR/IDB untuk lookup awal.
   - `ops-settings-views.js` merender seluruh 10 panel tab tersembunyi beserta ~25+ dropdown karyawan (`~170 option` per dropdown) sekaligus & langsung menjalankan `enhanceSearchableSelect` untuk elemen tersembunyi.

### Benchmark BEFORE (Playwright Real Browser & Live SQL Audit)

| Skenario / Halaman | BEFORE Waktu (ms) | Reqs | Payload / Catatan |
|---|---:|---:|---|
| Login Page (`/`) | 1,083 | 52 | 1,009.1 KB total (`292.3 KB` gambar JPEG/PNG) |
| Workspace Demo (`/?demo=1`) | **FAIL** (fix `DEMO_STAGE1_LEADS_KEY` -> `boot 1,488 ms`) | — | Settings mounted `13,027` DOM nodes (`9,889` `<option>`, `12,228` di panel tersembunyi); `Attendance Report` `1,084 ms`; `< Prev` `535 ms` |
| Portal `/pa/?demo=1` | 843 | 31 | 508.1 KB |
| Public Pages (`/apply/`, `/form/`, `/disc/`) | 597–1,961 | 15–20 | 193–260 KB |
| Public ReHolz (`/reholz/apply/`, `/reholz/form/`, `/reholz/disc/`) | 609–1,345 | 16–21 | 195–261 KB |
| Supabase `portal_settings` extra query (`hrga_driver_checksheet_overrides_v1`) | +1 roundtrip | +1 | Tidak tercakup di `list_ops_domain_bundle` (padahal hanya 94 B) |
| Unit tests baseline (`node --test tests/*.test.mjs`) | — | — | 38/38 pass |

### Micro-Checkpoints Phase 68

- [x] **CP-68.1**: Audit codebase, SQL `osjikdsebniwnzancsjl`, gambar, & benchmark BEFORE via Playwright; tulis rencana micro-checkpoint di `PROGRESS.md`.
- [x] **CP-68.2**: Perbaiki `sw.js` (cache-first + SWR untuk `/assets/*.js|mjs|css` dan kontrak di produksi), `scripts/stamp-version.mjs` (ikutkan `pa/index.html`), path `xlsx.mjs` di `ops-core.js`, dan perbaiki bug `DEMO_KEYS.stage1Leads` + `contractWorkspaceLoaded` di `admin.js`.
- [x] **CP-68.3**: Optimasi seluruh 8 aset foto besar (`assets/img/*.jpg` -> `.webp` `-42%` total, `-53%` pada hero LCP) dengan fallback `.jpg` via `<picture class="img-picture-contents">`, dimensi eksplisit, & `<link rel="preload">` WebP login.
- [x] **CP-68.4**: Terapkan migrasi SQL WS (`database/migrations/20261226_phase68_ops_watermarks_and_bundle.sql`) pada `osjikdsebniwnzancsjl` (ReHolz tetap read-only): tambahkan `get_ops_watermarks_rpc()` + sertakan `hrga_driver_checksheet_overrides_v1` di `list_ops_domain_bundle` + 5 index laporan (`0` error).
- [x] **CP-68.5**: Bangun mesin **Watermark-Driven SWR + IndexedDB Reconciliation** terpadu di `assets/js/cache.js` & `assets/js/data-store.js` (stamp `assetVersion + sliceRev + watermarkSig + settingsSig`, eviksi prefix saat server berubah kecil/besar, write non-blocking, & `BroadcastChannel` antar-tab).
- [x] **CP-68.6**: Optimasi Login & Session Restore (`admin.js`, `pa-portal.js`) — hidrasi cepat izin/scope dari cache lokal + verifikasi background + idle prewarm bundle/watermark.
- [x] **CP-68.7**: Optimasi transisi seluruh Menu (`admin.js`) — hilangkan kedipan skeleton saat data cache/IDB warm, tambah rekonsiliasi watermark ops/kontrak di background dengan guard `isUserBusyInContent()`.
- [x] **CP-68.8**: Optimasi Settings (`ops-settings-views.js`) — lazy panel rendering per tab aktif, template tunggal opsi karyawan, lazy `enhanceSearchableSelect` saat fokus/interaksi, serta invalidasi & sinkronisasi SWR granular saat simpan.
- [x] **CP-68.9**: Optimasi Attendance Management, Staff Reports, & ReHolz (`ops-core.js`, `ops-staff-views.js`, `reholz-sync.js`) — persistensi IDB SWR untuk `staffCompStore`, `staffMealStore`, `monthlyRecapsCache`, & cache baca ReHolz, plus prefetch periode bersebelahan (`±1` & `±7` hari) saat idle agar `< Prev` / `Next >` instan.
- [x] **CP-68.10**: Optimasi Driver Reports & Checksheets (`driver-reports.js`, `ops-driver-views.js`, `ops-core.js`) — memo & IDB SWR (`driverPayrollStore` + watermark/settings/data signature) untuk hasil `calculateDriverPayrollPeriod`, switching subtab & filter checksheet/periode in-place tanpa teardown toolbar, serta precompute half-period sebelahnya saat idle (`23/23` test lulus).
- [x] **CP-68.11**: Optimasi PA, Stationery, & Employee Assistance (`ops-pa-views.js`, `pa-portal.js`, `ops-stationery-views.js`, `ops-assistance-views.js`) — IDB SWR ter-watermark untuk PA & Assistance serta tab switching in-place `#ops-atk-tab-body` + memo ATK periodik.
- [x] **CP-68.12**: Tambahkan `tests/phase68.test.mjs`, jalankan benchmark AFTER via Playwright di seluruh menu/report/settings/public pages (0 console/page errors, 0 HTTP 404), perbarui `PROGRESS.md`, bersihkan skrip `/tmp/bench*.mjs`, jalankan `node --test` (`42/42` lulus), `compile_applet`, dan `lint_applet`.

### Benchmark AFTER vs BEFORE Phase 68 (Playwright Real Browser)

| Skenario / Menu / Aksi | BEFORE | AFTER | Perubahan / Catatan |
|---|---:|---:|---|
| Login Page (`/`) | `1,083 ms` · `52` req · `1,009.1 KB` (`292.3 KB` img) | **`608 ms`** · **`25` req** · **`414.2 KB`** (**`73.5 KB`** img) | **-44%** waktu, **-52%** req, **-59%** payload, **-75%** gambar (`login-architecture.webp` + preload) |
| Workspace Demo (`/?demo=1`) boot | `1,488 ms` (setelah fix `DEMO_STAGE1_LEADS_KEY`) | **`701 ms`** (`domInteractive 110 ms`, `DCL 178 ms`) | **-53%** waktu interaktif; seluruh 7 gambar dashboard `.webp` aktif; `0` resource > 200 ms |
| Settings (`opsSettings`) initial DOM | `13,027` node (`9,889` `<option>`, `12,228` hidden) | **`781` node** (**`539`** `<option>`, **`0`** hidden) | **-94.0%** DOM, **-94.5%** `<option>`, **-100%** hidden panel DOM; lazy `SearchableSelect` aktif |
| Settings lazy tab switch (`signatories` / `reportExclusions`) | Full eager mount | **`196 ms` / `130 ms`** | Mount per tab sesuai kebutuhan; simpan tetap menjaga tab yang belum di-mount |
| Menu `Attendance Management` | — | **`55 ms`** | Tanpa skeleton flash saat cache warm |
| Menu `Employee Assistance` | — | **`100 ms`** | `assistanceBundleStore` IDB SWR ter-watermark |
| Menu `Driver's Salary` / `Checksheet` | — | **`103 ms` / `555 ms`** | `driverPayrollStore` IDB SWR + prefetch half-period sebelahnya |
| Menu `Stationery` (`Input` / `Stock` / `Reports` / `Materials`) | — | **`201–243 ms`** | Memo signature + switching tab **in-place** (`5–304 ms`, header preserved `true`) |
| Menu `Performance Appraisal` (`conclusion` → `manual`) | — | **`363 ms`** (`398 ms` tab) | Watermark sig + IDB snapshot hydration di `/pa/` |
| `Attendance Report` warm return | `364 ms` | **`60 ms`** (**`332 ms`** via navigasi penuh) | Tanpa skeleton flash; **in-place** `< Prev` header preserved `true` |
| `Meal Allowance Report` `< Prev` | `1,329 ms` | **`737 ms`** | Header preserved `true` + prefetch periode bersebelahan |
| `Driver's Salary` subtabs (`kurang_gaji` / `audit`) | — | **`96 ms` / `100 ms`** | Header preserved `true` |
| `Driver's Checksheets` filter switch | — | **`62 ms`** | Header preserved `true` |
| Portal `/pa/?demo=1` | `843 ms` · `31` req | **`715 ms`** · `31` req | **-15%** waktu, `0` error, `0` 404 |
| 6 Halaman Publik (`/apply/`, `/form/`, `/disc/`, `/reholz/*`) | `609–1,961 ms` | `566–2,199 ms` | Seluruhnya **`0` console error, `0` page error, `0` HTTP 404** |
| Unit & Contract Tests (`node --test tests/*.test.mjs`) | `38/38` pass | **`42/42` pass** | Termasuk `tests/phase68.test.mjs` |
| Asset Version Stamp (`scripts/stamp-version.mjs`) | — | `20261124-hrga-workspace-22-122ca5ca27` | Tersinkronisasi di HTML, JS, `sw.js`, `pa/index.html`, dan `version.json` |

---

## Phase 69: Perbaikan Live Driver Reports, Race Condition Antar-Menu, Deduplikasi ReHolz, & Kompresi/Kecepatan IndexedDB SWR Nyata

### Audit Root Cause (Live Supabase `Admin` / `324751`)
1. **Seluruh Report Driver Crash (`Cannot convert undefined or null to object`)**:
   - `assets/js/driver-logic.js:1294-1301`: `dayOv` bernilai `null` pada tanggal tanpa override manual di `hrga_driver_checksheet_overrides_v1`, namun `if (!dayOv) continue;` hilang sebelum `Object.prototype.hasOwnProperty.call(dayOv, tr.id)`. Akibatnya `driverChecksheetReport` & `driverSalaryReport` langsung gagal total pada data live.
2. **HTTP 400 Berulang pada `staff_attendance_monthly_recaps`**:
   - `MONTHLY_RECAP_SLIM_COLS` di `assets/js/views/ops-core.js:2790` masih meminta kolom `p_days` yang tidak ada di tabel live `staff_attendance_monthly_recaps`.
3. **View Bleeding / Race Condition Saat Pindah Menu**:
   - `opsCtx` (`buildOpsCtx` di `admin.js`) tidak menyediakan `isNavCurrent()`, sehingga ketika user berpindah menu saat fetch asinkron belum selesai, hasil render lama menimpa DOM menu baru (contoh: body `Daily Attendance Conclusion` menimpa header `Meal Allowance Report`, `Employee Assistance` menimpa `Stock Movement Input`).
4. **Badai Request Duplikat ReHolz (`11–17` request per menu)**:
   - `assets/js/reholz-sync.js` belum memiliki inflight mutex untuk `login_pin`, `hr_get_employee_directory`, `hr_get_pending_approval_tracking`, `hr_get_leave_list_v2`, dan `hr_get_attendance_monitoring`, belum menyimpan `pending` & `monitoring` ke IDB, serta menduplikasi `karyawan` (55 KB) & `pengajuanCuti` (24 KB) ke dalam setiap key `swr_reholz::win::*`.
5. **IndexedDB Membengkak (`~10.8 MB`) & Report Memblokir Paint Awal**:
   - `swr_staff_comp::*` menyimpan `~2.1 MB` per periode (`22` field per sel harian, mayoritas default kosong/`false`/`0` & duplikat `dayMeta`).
   - `swr_pa_bundle::live|2026` menyimpan `~3.0 MB` (`decemberRows` `2.1 MB`).
   - `ops_state_snapshot` (`2.14 MB`, `rawEvents` `1.54 MB`) belum diberi `watermarkSig`/`settingsSig`/`assetVersion`.
   - `renderStaffReportsView` menunggu ReHolz (`~1 MB`) selesai sebelum menampilkan tabel report dari cache/IDB.

### Micro-Checkpoints Phase 69
- [x] **CP-69.1**: Perbaiki crash `driver-logic.js:1295` (`if (!dayOv) continue;` + guard defensif), hapus `p_days` dari `MONTHLY_RECAP_SLIM_COLS` di `ops-core.js`, dan tambahkan unit regression test.
- [x] **CP-69.2**: Tambahkan `ctx.isNavCurrent()` di `buildOpsCtx` (`admin.js`) serta guard sebelum setiap write DOM asinkron pada `ops-staff-views.js`, `driver-reports.js`, `ops-pa-views.js`, `ops-settings-views.js`, `ops-assistance-views.js`, dan `ops-stationery-views.js`.
- [x] **CP-69.3**: Deduplikasi inflight semua RPC ReHolz (`login_pin`, `dir`, `pending`, `leave`, `monitoring`) di `reholz-sync.js`, persist `pending` ke IDB, dan hilangkan duplikasi `karyawan`/`pengajuanCuti` dari `swr_reholz::win::*`.
- [x] **CP-69.4**: Kompres payload IDB (`compact/hydrate` untuk `swr_staff_comp`, `swr_staff_meal`, dan `decemberRows` di `swr_pa_bundle`), beri metadata watermark/assetVersion pada `ops_state_snapshot`, share key `driverPayrollStore` berdasarkan hash ID driver terurut (tanpa duplikasi `driverChecksheet` vs `driverSalary`), dan hentikan blocking paint awal pada Reports saat data IDB/RPC lokal sudah siap (overlay ReHolz inkremental di background).
- [x] **CP-69.5**: Verifikasi menyeluruh pada **live Supabase (`Admin` / `324751`)** via `playwright-cli` (cold, warm, & reload IDB test), catat benchmark BEFORE vs AFTER, verifikasi `/pa/`, bersihkan file sementara `/tmp/`, jalankan `node --test` (`47/47`), `stamp-version.mjs`, `restart_dev_server`, `compile_applet`, & `lint_applet`.

### Benchmark BEFORE vs AFTER Phase 69 (Live Supabase `Admin` / `324751`)

| Skenario / Resource | BEFORE | AFTER | Perubahan / Catatan |
|---|---:|---:|---|
| `driverChecksheetReport` | Crash `TypeError: Cannot convert undefined or null to object` (`0` rows) | Cold **`1,216 ms`** · Warm reload **`540 ms`** (`147` rows, `7` checksheet) | Fix `if (!dayOv) continue;` di `driver-logic.js:1295` |
| `driverSalaryReport` | Crash `TypeError: Cannot convert undefined or null to object` (`0` rows) | Switch **`280 ms`** · Warm reload **`≤ 254 ms`** (`7` rows, `0` req) | Berbagi key `driverPayrollStore` berdasarkan hash ID driver |
| `attendanceReport` | Tercemar error driver + HTTP 400 `p_days` + blocking ReHolz | Cold paint **`1,558 ms`** · Warm reload **`1,117 ms`** (`0` req) | `ctx.isNavCurrent()` + paint WS duluan, overlay ReHolz background |
| `mealAllowanceReport` | Tercemar error driver + blocking ReHolz | Cold paint **`1,140 ms`** (`146` rows) | Hapus `loadEmployeeAssistanceRecords` yang tidak perlu |
| `performanceAppraisal` | IDB `~3.0 MB` (`decemberRows.days`) | Warm reload **`2,703 ms`** (`172` rows, `0` req) · IDB **`935 KB`** | Strip `.days` hanya saat persist ke IDB (**-69%**) |
| `attendanceStaffManagement` | HTTP 400 `p_days` | Cold **`667 ms`** · Warm reload **`318 ms`** (`0` req) | Hapus kolom `p_days` dari `MONTHLY_RECAP_SLIM_COLS` |
| Menu lain (`employeeAssistance`, `stationery*`, `opsSettings`, `employees`) | View bleeding saat pindah tab | **`137–283 ms`** (`0–1` req) | Seluruhnya guarded `ctx.isNavCurrent()` |
| `swr_staff_comp::2026-12-06\|2027-01-05\|ALL\|report` | `2,088 KB` | **`137 KB`** | **-93.4%** kompresi sel lossless |
| `swr_staff_meal::2026-12-18\|\|ALL` / `2026-12-26\|\|ALL` | `445 KB` / `426 KB` | **`212 KB`** / **`114 KB`** | **-52%** / **-73%** kompresi lossless |
| `swr_drv_payroll` (P1 + P2) | `1,990 KB` (`4` key duplikat) | **`995 KB`** (`2` key bersama) | **-50%** deduplikasi key berbasis hash ID driver |
| `swr_reholz::win::2026-12-25\|2026-12-31` | `99 KB` | **`17 KB`** | **-83%** tanpa duplikasi `karyawan`/`pengajuanCuti` |
| Total IDB (12 menu aktif + reload) | `~10.8 MB` | **`~5.17 MB`** (estimasi pasca-dedup `driverPayrollStore`) | **-52%**; semua snapshot diberi `watermarkSig` & `assetVersion` |
| Portal `/pa/` live login (`Admin` / `324751`) | — | **`172` staff**, **`0` error**, **`0` HTTP >= 400** | Terverifikasi live |
| Console / Page Errors & HTTP >= 400 (seluruh view) | Crash `TypeError` + HTTP 400 `p_days` | **`0` console/page error, `0` HTTP >= 400** | Bersih di 12 menu cold, reload, & `/pa/` |
| Unit & Regression Tests (`node --test tests/*.test.mjs`) | `42/42` pass | **`47/47` pass** | Termasuk `tests/phase69.test.mjs` |
| Asset Version Stamp (`scripts/stamp-version.mjs`) | — | `20261124-hrga-workspace-22-b3603dba54` | Tersinkronisasi |

---

## Phase 70: Arsitektur Data Temperature (`COLD` / `WARM` / `HOT`), Per-Period Manifest, Split Snapshot, Narrow ReHolz, & Offline-First Outbox Queue

### Audit & Klasifikasi (Sesuai `/DATA_TEMPERATURE_PLAN.md`)
1. **Belum Ada Manifest Revisi Per-Periode (`period_key`)**: Watermark masih per tabel penuh sehingga 1 perubahan di bulan aktif (`2026-12`) membuat cache bulan lampau yang sudah `COLD` (tutup buku) ikut dianggap basi.
2. **`ops_state_snapshot` Monolitik (`2,194,684` bytes / ~2.14 MB)**: Satu key IDB memuat seluruh domain (`settings`, `calendar`, `rawEvents`, `staffReviews`, `driverSchedules`, `stationeryItems`, `stationeryMovements`, dll.) sekaligus, padahal layar Report hanya butuh ringkasan dan tidak butuh `rawEvents` mentah di RAM.
3. **Invalidasi Global & Sensitivitas Settings Non-Kalkulasi**: `ops-core.js` dan `ops-settings-views.js` memanggil `.clear({ evictIdb: true })` secara global serta memasukkan field display (`driver.signatories`, `stationery.prConfig`, `reportLocationLabel`) ke `settingsSig`, sehingga edit nama penanda tangan menghapus cache `COLD` laporan berbulan-bulan. `hrga_driver_checksheet_overrides_v1` juga masih berupa 1 JSON tunggal.
4. **ReHolz Masih Refetch Rentang Tanggal Final**: ReHolz (`qfnlnaaamgbdfpapalvc`, read-only) menyimpan `swr_reholz::win::*` per window dan me-refetch ulang tanggal lampau yang sudah lengkap & approved saat jendela bergeser.
5. **Belum Ada Optimistic UI + IndexedDB Outbox Queue (`HOT`)**: Edit pada `staff_attendance_reviews`, `staff_meal_overrides`, dan `hrga_driver_checksheet_overrides_v1` masih menunggu roundtrip jaringan tanpa antrean persisten tahan reload maupun deteksi konflik per sel.

### Benchmark BEFORE Phase 70 (Live Supabase `Admin` / `324751`)

| Skenario / Metrik | BEFORE (Live Phase 69) | Catatan |
|---|---:|---|
| `ops_state_snapshot` IDB size | **`2,194,684 B`** (~2.14 MB) | 1 blob monolitik memuat `rawEvents` + semua domain |
| Total IndexedDB (19 keys setelah jelajah menu utama) | **`5,330,713 B`** (~5.21 MB) | Termasuk `ops_state_snapshot` 2.14 MB, `swr_pa_bundle` 958 KB, `swr_drv_payroll` 1,019 KB |
| `rawEvents` di RAM saat buka Report | **Full array dimuat eager** | Di-parse & disimpan ulang pada `ops_state_snapshot` |
| Login + boot -> 8 view utama (`attendanceReport`..`opsSettings`) | Login `6,852 ms` · Views `2,227–3,386 ms` | ReHolz `10` req (`dir:2, mon:2, pending:2, leave:3`), WS `24` req |
| Edit `signatories` di Settings | Invalidasi penuh (`clear({ evictIdb: true })`) | `settingsSig` menyertakan seluruh `ops_settings` |
| Edit sel `Attendance Management` / `Meal` / `Checksheet` saat offline | Gagal / bergantung jaringan langsung | Belum ada `outbox_queue` persisten di IDB & konflik per sel |
| Console / Page Errors & HTTP >= 400 | `0` error / `0` HTTP >= 400 | baseline bersih |

### Micro-Checkpoints Phase 70

- [x] **CP-70.1 — Manifest Revisi Per-Periode (`period_key`)**: Migrasi SQL non-destruktif (`database/migrations/20261226_phase70_period_revisions_manifest.sql` -> `ops_period_revisions`, trigger per-periode, `get_ops_period_revisions_rpc`, & `mark_ops_period_posted_rpc`) + pembaca manifest ringan + fallback zero-404 di `data-store.js` & `ops-core.js`.
- [x] **CP-70.2 — Pecah `ops_state_snapshot`**: Ganti 1 blob `2.14 MB` menjadi key IDB terpartisi per domain & bulan (`ops_part::settings`, `calendar`, `raw_events::YYYY-MM` on-demand, `driver_schedules::YYYY-MM`, `stationery_master`, `stationery_moves::YYYY-MM`, dll.); Report tidak memuat `rawEvents` ke RAM kecuali on-demand detail/upload/rekonsiliasi.
- [x] **CP-70.3 — Snapshot `COLD` & Invalidasi Granular**: Pengecekan manifest `rev` per `period_key` (0 KB fetch & 0 ms recompute saat `local.rev === server.rev`; ganti hanya `period_key` yang berubah), pisahkan `getCalcSettingsSig` dari settings non-kalkulasi (`signatories`, `prConfig`), & partisi `hrga_driver_checksheet_overrides_v1` per `monthKey` (`47/47` test pass).
- [x] **CP-70.4 — Narrow Fetch ReHolz (Read-Only)**: Persist hasil monitoring per tanggal (`swr_reholz::day::*`) & cuti per tahun (`isPosted` tahun lampau) di IDB (`reholz-sync.js`); hentikan refetch untuk tanggal lampau yang sudah final (punch lengkap + tanpa pending approval), dan tarik hanya rentang tanggal `dirty`/pending di background non-blocking (`47/47` test pass).
- [x] **CP-70.5 — Offline-First Optimistic UI + Outbox Queue (`HOT`)**: Tambah `assets/js/outbox.js` (`outbox_queue` persisten di IDB, flush serial/batched dengan exponential retry, tahan `page.reload()`, cek `base_updated_at`/`base_rev` & indikator konflik per sel tanpa menimpa admin lain) untuk `staff_attendance_reviews`, `staff_meal_overrides`, dan `hrga_driver_checksheet_overrides_v1`.
- [x] **CP-70.6 — Verifikasi Live, Tests, Stamp & Benchmark**: Tambah `tests/phase70.test.mjs`, jalankan `node --test` (`52/52` pass), `stamp-version.mjs` (`20261124-hrga-workspace-22-9b48448766`), uji live `Admin` / `324751` + `/pa/` + offline/queued outbox & reload via `playwright-cli` (`0` console/page error, `0` HTTP >= 400), perbaikan CSS `.ops-actions > .searchable-select` pada toolbar Driver's Time Checksheets, catat benchmark AFTER di `PROGRESS.md`, `compile_applet` + `lint_applet`.

### Benchmark AFTER vs BEFORE Phase 70 (Live Supabase `Admin` / `324751`)

| Skenario / Metrik | BEFORE (Live Phase 69) | AFTER (Live Phase 70) | Perubahan / Catatan |
|---|---:|---:|---|
| `ops_state_snapshot` IDB blob | **`2,194,684 B`** (~2.14 MB) | **Dihapus (`hasLegacySnapshot: false`)** | Diganti `11` partisi `ops_part::*` (`raw_events::YYYY-MM` terpisah on-demand) |
| IDB setelah hanya buka `attendanceReport` | Memuat blob monolitik `2.14 MB` + `rawEvents` | **`26,786 B`** (`5` key, **`0`** `raw_events`) | **`-98.8%`** beban IDB saat membuka Report; `rawFetchedOnReport: false` |
| Total IDB setelah jelajah seluruh menu utama | `5,330,713 B` (`19` key) | `ops_part::*` `2,198,497 B` (`raw_events::2026-12` `1,579,870 B` on-demand, `31` `swr_reholz::day::*`) | Partisi per domain & bulan + cache monitoring ReHolz per tanggal |
| Warm reload `attendanceReport` | Re-fetch ReHolz + WS | **`2,759 ms`**, WS **`2`** req, ReHolz **`0`** req | `get_ops_watermarks_rpc` HTTP `200`, `0` 404 (guard zero-404 aktif) |
| ReHolz requests (cold / warm views / reload) | `10` req (`dir:2, mon:2, pending:2, leave:3`) | **`6`–`10`** req cold (read-only), **`0`** req saat switch 8 menu & warm reload | `31` cache harian `swr_reholz::day::*` aktif; `0` operasi tulis |
| Login + boot & navigasi 8 view utama | Login `6,852 ms` · Views `2,227–3,386 ms` | Login **`6,752 ms`** · `attendanceReport` `2,438 ms`, view lain **`1,212–1,901 ms`** (`ws: 0–1, rh: 0`) | Stabil tanpa blocking ReHolz & tanpa view bleeding |
| Portal `/pa/` live session (`Admin` / `324751`) | `172` staff, `0` error | **`172` staff**, **`0` console/page error**, **`0` HTTP >= 400** | WS `11` req, ReHolz `0` req |
| Offline Outbox Queue (`HOT`) & Conflict Detection | Belum ada | Enqueue → conflict captured (`TEST_CONFLICT`) + network item tetap queued (`TEST_RELOAD`) → **tahan `page.reload()`** | `ops_outbox_queue_v1` & `ops_outbox_conflicts_v1` terverifikasi & dibersihkan |
| Driver's Time Checksheets filter toolbar | `.searchable-select` melebar 100%, `× ▾` terlempar ke kanan | `.ops-actions > .searchable-select` sejajar inline dengan `Print Time Checksheet` | Diperbaiki di `assets/css/workspace.css` & terverifikasi screenshot |
| Console / Page Errors & HTTP >= 400 | `0` / `0` | **`0` console/page error, `0` HTTP >= 400** | Seluruh view, reload, & `/pa/` bersih |
| Unit & Regression Tests (`node --test tests/*.test.mjs`) | `47/47` pass | **`52/52` pass** | Termasuk `tests/phase70.test.mjs` |
| Asset Version Stamp (`scripts/stamp-version.mjs`) | `20261124-hrga-workspace-22-b3603dba54` | **`20261124-hrga-workspace-22-7ddab61d5f`** | Tersinkronisasi |

> **Audit & Penerapan Migrasi SQL Live (Selesai)**: Seluruh 6 file di `database/migrations/` telah diaudit terhadap live Supabase (`osjikdsebniwnzancsjl`): Phase 59/62/63/65/68 sudah terpasang, dan `20261226_phase70_period_revisions_manifest.sql` telah diperkeras lalu diterapkan langsung (`24` baris awal `ops_period_revisions`, `27` trigger aktif termasuk statement-level transition-table triggers pada tabel bulk). Lima potensi kontradiksi telah diperbaiki sekaligus: (1) `list_ops_domain_bundle` kini menyertakan `hrga_driver_checksheet_overrides_v1::%` dan `updated_at`, (2) data legacy `KT190403` (`2026-12-17`) dipindahkan lossless ke `::2026-12` dan key legacy dikosongkan ke `{}` agar slot yang dihapus tidak muncul kembali, (3) trigger `updated_at` otomatis ditambahkan di DB + `outbox.js` / `ops-core.js` kini menyinkronkan `_settingsUpdatedAt` pasca-flush, (4) trigger tabel volume tinggi (`attendance_raw_events`, `staff_attendance_reviews`, `staff_attendance_monthly_recaps`, `stationery_movements`) ditingkatkan ke statement-level agar batch upload hanya menaikkan `rev` sekali per periode, dan (5) hak `EXECUTE` dari `PUBLIC`/`anon` dicabut pada RPC admin serta helper internal. Terverifikasi live (`Admin` / `324751`): `get_ops_watermarks_rpc` mengembalikan `period_revisions` (`24` entri, HTTP `200`), `list_ops_domain_bundle` memuat `::2026-12` + `updated_at`, `ACHMAD FAUZI` (`KT190403`) menampilkan `I` pada tanggal `17` (`INDOOR: 1`), `attendanceReport` merender `163` baris, `0` console/page error, `0` HTTP `>= 400`, dan `52/52` unit test lulus. ReHolz tetap read-only.

