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



