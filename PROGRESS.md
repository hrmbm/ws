# Progress Log

## Phase 1–61: Fondasi Workspace, Rekrutmen, Kontrak, & Suite Operasional
Fondasi aplikasi HR&GA Workspace dibangun untuk PT. Mitra Binamandiri Makmur beserta portal kandidat Mitra (`/apply/`, `/form/`, `/disc/`) dan ReHolz (`/reholz/*`) di atas Arsitektur ES Modules tanpa bundler untuk GitHub Pages serta backend Express (`server.js`) dan Supabase (`osjikdsebniwnzancsjl`), lengkap dengan autentikasi PIN, manajemen kontrak PKWT/PB, direktori karyawan, kalender kerja, pengelolaan absensi & cuti tahunan, payroll driver, manajemen ATK/stationery, bantuan karyawan, penilaian kinerja (`/pa/`), serta integrasi baca-saja (*read-only*) terhadap proyek ReHolz (`qfnlnaaamgbdfpapalvc`).

## Phase 62–65: Perbaikan Tab Invited, Fleksibilitas Absensi/Makan Driver, & Penyelarasan ATK
Tab `Invited` diperbaiki dari crash `aggregateCvScreeningBySource` dengan payload daftar yang diringankan (~62%), resolusi status `MENUNGGU_PERSETUJUAN` ReHolz diselaraskan agar tidak menimpa tap/kode valid, dan aturan kehadiran serta uang makan driver diterapkan konsisten pada SQL (`get_staff_attendance_computed_rpc`, `get_staff_meal_report_rpc`) maupun logika klien (1 tap masuk antrean pemeriksaan HR tanpa penalti `T`/`PA`, hadir Sen–Jum = Rp 7.500, Sabtu/Minggu/libur = Rp 0). Selain itu, hardcoded exclusion driver pada laporan staff dihapus, dukungan checksheet kosong serta tabel harga preset ATK (`stationery_items`) diaktifkan, dan pemuatan antar-menu serta sub-progress bar mulai dipercepat.

## Phase 66: Pemetaan Kode Presensi Fleksibel, `ITB → I`, & Pemindahan Menu PA
Sistem pemetaan kode absensi fleksibel (`codeMappings` & `reholzUnknownCodeTarget`) ditambahkan pada menu `Operations & Formulas → Cuti & Kode Absensi` dan terhubung langsung ke parser upload, normalizer ReHolz (`ITB → I` tanpa meninggalkan kode mentah pada `Daily Attendance Conclusion` maupun `Meal Allowance`), serta penyusunan kalkulasi ulang metrik rekap tanpa menimpa override manual HR. Posisi menu `Performance Appraisal` pada sidebar juga dipindahkan dari grup Operations ke Reports tepat di bawah `Holiday Duty`.

## Phase 67: Kelengkapan Data Historis Absensi, PDF Konklusi Fleksibel, & Akurasi PA
Pembacaan rekap historis sebelum Desember 2026 (`loadMonthlyAttendanceRecaps`) dilengkapi menjadi 12 kode penuh (`H, S, I, A, T, PA, P, CT, CI, PC, L, DS`) dengan penarikan langsung dari HRMS (`/api/hrms/pull-attendance`), fallback ke data harian lokal, serta fitur **Report PDF** dengan filter periode (Bulanan, Tahunan, Custom) dan cakupan (Semua, Per Departemen, Per Orang). Kalkulasi `Performance Appraisal` ikut diperbaiki dengan hidrasi kode Settings, overlay ReHolz, sinkronisasi `ensureLiveEmployeesLoaded`, batas timeout 12–15 detik pada RPC/query, dan pencegahan caching data kosong/gagal.

## Phase 68: Optimasi GitHub Pages, Aset WebP, Watermark RPC, & SWR IndexedDB
Strategi caching `sw.js` diperbarui menjadi SWR untuk aset ber-versi pada host produksi, seluruh 8 gambar besar mendapat optimasi preload/dimensi, dan migrasi `get_ops_watermarks_rpc()` + penambahan key `hrga_driver_checksheet_overrides_v1` pada `list_ops_domain_bundle` diterapkan di Supabase. Lapisan SWR terpadu (`cache.js` & `data-store.js`) diaktifkan untuk laporan absensi, uang makan, driver payroll (berbagi hash ID driver), ATK, PA (`/pa/`), serta lazy panel rendering pada `Operations & Formulas` yang memangkas node DOM awal hingga ~94%.

## Phase 69: Perbaikan Live Driver Reports, Race Guard Antar-Menu, & Kompresi IDB
Crash runtime `driver-logic.js` saat `dayOv` bernilai `null`, error HTTP 400 kolom `p_days` pada `staff_attendance_monthly_recaps`, dan kebocoran tampilan (*view bleeding*) saat perpindahan menu cepat diselesaikan melalui guard `ctx.isNavCurrent()` di seluruh view ops. Seluruh panggilan ReHolz dideduplikasi secara inflight (`login_pin`, direktori, pending, cuti, monitoring), payload cache `swr_staff_comp`, `swr_staff_meal`, dan `swr_pa_bundle` dikompresi lossless di IndexedDB, serta laporan langsung merender data WS terlebih dahulu sembari melakukan overlay ReHolz di latar belakang.

## Phase 70: Arsitektur Data Temperature (`COLD`/`WARM`/`HOT`), Manifest Periode, & Outbox Queue
Blob monolitik `ops_state_snapshot` (~2,14 MB) dipecah menjadi partisi per domain dan bulan (`ops_part::*`) agar tabel laporan tidak memuat `rawEvents` mentah ke RAM, disertai tabel manifest `ops_period_revisions` dan trigger SQL untuk menandai periode `COLD` vs `WARM` tanpa invalidasi global akibat perubahan setting non-kalkulasi (`signatories`, `prConfig`). Lapisan ReHolz dipersempit hingga penyimpanan per tanggal (`swr_reholz::day::*`), dan `outbox.js` dibangun untuk antrean tulis persisten offline-first (`HOT`) lengkap dengan deteksi konflik sel (`staff_attendance_reviews`, `staff_meal_overrides`, `hrga_driver_checksheet_overrides_v1`).

## Phase 71–72: Row-Level & Cell-Level Delta Sync + Supabase Realtime
Mekanisme sinkronisasi inkremental diterapkan lintas modul menggunakan tabel `sync_revisions` + publikasi `supabase_realtime` pada 30 tabel WS, RPC delta universal `get_workspace_deltas_rpc`, RPC kalkulasi sel terdampak `get_staff_attendance_computed_delta_rpc`, serta RPC baca aditif non-destruktif `hr_get_attendance_delta_cells` pada ReHolz. Melalui mesin `delta-sync.js`, router realtime per baris (`realtime.js`, `admin.js`, `ops-core.js`), klasifikasi sel `FIXED` vs `OPEN` di `reholz-sync.js`, dan write-through cache lokal pada mutasi HR/Attendance/ATK/Driver/Assistance, perpindahan tanggal maupun penyegaran status hanya menarik delta baris/sel terbuka yang benar-benar berubah.

## Phase 73 (State Saat Ini): Pembersihan & Reorganisasi Arsitektur Repositori
Repositori telah dibersihkan dari seluruh file uji sementara, artefak audit, catatan fix/plan usang, tumpukan migrasi SQL yang telah diterapkan di database live, dan sisa berkas tak terpakai, serta struktur kode ditata ulang berdasarkan fungsi dan fitur (`assets/js/core/`, `assets/js/app/`, `assets/js/portals/`, `assets/js/features/*`, `assets/js/views/admin/*`, `assets/js/views/ops/*`, dan `templates/xlsx/`) dengan seluruh jalur impor, template, build, service worker, dan runtime aplikasi aktif terverifikasi utuh.

## Phase 74: Bulk Status Update Invited & Interview + Pagination Recruitment 150 Rows
- [x] **CP-1**: Perbarui CHECK constraint `invited_candidates.status` di Supabase agar mendukung `Withdrawn from Process`, `Transferred to OS`, dan status/keterangan kustom non-kosong.
- [x] **CP-2**: Perluas `INVITE_STATUSES` & `INTERVIEW_DECISIONS` di `workspace-logic.js` (`Transferred to OS` dan `Withdrawn from Process` di semua tahap interview), serta hormati status custom/withdrawn/OS di resolver Invited & Tracking.
- [x] **CP-3**: Perbarui `admin-modals.js` agar modal Edit Invited dan Interview mendukung semua opsi status/keputusan baru tanpa memaksa `No Response`/`Responded`.
- [x] **CP-4**: Ubah pagination footer (`admin.js`), styling tombol `Prev`/`Next` berwarna (`workspace.css`), dan default `150` rows di semua menu Recruitment (`admin-recruit-stages.js`, `admin-print.js`, `workspace-logic.js`).
- [x] **CP-5**: Tambahkan checkbox multi-select + bulk status bar pada menu **Invited** (mendukung baris manual & auto-linked).
- [x] **CP-6**: Tambahkan checkbox multi-select + bulk decision bar pada **semua tahap Interview** (`HR 1`, `HR 2`, `User 1`, `User 2`, `Final Interview`) + sinkronisasi `applicants.stage` untuk `Transferred to OS` / `Withdrawn from Process` di semua tahap.
- [x] **CP-7**: Verifikasi build, lint, logika resolver, dan smoke check endpoint/aset server (semua lulus tanpa error dan tanpa kredensial di repositori).

## Phase 75: Bulk Transfer Invited ke Tahap Interview
- [x] **CP-1**: Perluas `INTERVIEW_DECISIONS` di `workspace-logic.js` dengan `Rejected` dan `Holded` agar seluruh titik interview (`HR 1`, `HR 2`, `User 1`, `User 2`, `Final Interview`) mendukung semua opsi status tersebut.
- [x] **CP-2**: Ubah bulk bar di menu **Invited** menjadi dropdown **Interview** + dropdown **Update status** (tanpa mengubah status invite `Responded`/`No Response`) yang langsung insert/update ke `candidate_interviews` dan sinkronisasi `applicants.stage`.
- [x] **CP-3**: Perbarui resolver Tracking & progres kandidat agar menampilkan `Withdrawn from Process`, `Rejected`, `Holded` dari tahap non-final serta hasil interview untuk kandidat Invited standalone.
- [x] **CP-4**: Sinkronkan `Rejected` & `Holded` di simpan tunggal dan bulk pada seluruh tahap Interview (`admin-recruit-stages.js`).

## Phase 76: Employee Directory 2-Card, Attendance Window Blocking, Annual Leave English & PC Fix, HRMS Relay Disable, GS Bridge Package
- [x] **CP-1**: Tambahkan flag `HRMS_AUTO_RELAY_ENABLED = false` & `HRMS_LEAVE_POST_ENABLED = false` di `hrms-sync-logic.js` untuk menonaktifkan seluruh auto-relay (`queueAnnualLeaveDeltaToHrms`, `warmHrmsCloudRelay`, auto post).
- [x] **CP-2**: Nonaktifkan timer otomatis midnight reconcile & guard `/api/hrms/leave-sync-delta` + `/api/hrms/leave-reconcile-now` di `server.js` di balik env flag `HRMS_AUTO_RELAY_ENABLED`.
- [x] **CP-3**: Gate tombol manual `Post Directory ke HRMS`, `Post Cuti HRMS`, dan `Post ke HRMS` (Attendance) sampai GS Bridge baru diaktifkan; bersihkan banner/teks yang mengklaim auto-sync ke HRMS.
- [x] **CP-4**: Tambahkan helper lifecycle & metadata karyawan di `workspace-logic.js` (`getEmployeeInactivationMeta`, `setEmployeeInactivationMeta`, `classifyEmployeeDirectoryBucket`, `getEmployeeEffectiveWindow`), serta ganti header `Company` → `Plant` & dukung alias `Plant` pada import.
- [x] **CP-5**: Tambahkan modal `openInactivateEmployeeModal` (`Inactivated Date`, `Reason`: Resign / Contract Expired / Terminated / Other, `Remarks`) dan `openReactivateEmployeeModal` (`Rejoin Date`, `Remarks`) di `admin-modals.js`; ubah label `Company` → `Plant` di `openFullEmployeeModal`.
- [x] **CP-6**: Ubah `admin-employees.js` menjadi 2 kartu (`Active Employee` & `Inactive Employee`) dengan label hitam (`Inactive`), hijau (`Active from <date>`), merah (`Contract Expired` + tombol `Configure PKWT`), aksi Edit/Delete (Inactivate) di Active dan Edit/Delete (Permanent)/Reactivate di Inactive.
- [x] **CP-7**: Tambahkan sel `.att-cell-blocked-black` serta styling tabel Employee Directory nyaman dibaca (scroll horizontal + sticky Name) dan Annual Leave 17 kolom fit desktop di `workspace.css`.
- [x] **CP-8**: Perbarui `processStaffAttendancePeriod` (`attendance-logic.js`) dan `loadBackendAbsensi` + `buildAbsRowHtml` (`ops-staff-views.js`) agar memfilter karyawan di luar periode aktif/kontrak dan memblokir hitam hari sebelum aktif maupun sesudah keluar/berakhir kontrak.
- [x] **CP-9**: Perbarui tampilan Annual Leave (`ops-att-views.js`) menjadi 17 kolom bahasa Inggris (`No`, `Name`, `Plant`, `Join Date`, `Join Month`, `Annual Quota`, `Joint Leave`, `Available Leave`, `CT 1`–`CT 6`, `Remaining Leave`, `Next Renewal`, `Leave Period` + Actions) optimal tanpa scroll kanan di desktop, dengan chip `PC` & logika lintas modul tetap utuh.
- [x] **CP-10**: Perbaiki `buildCutiHrmsExportAoa` (`attendance-logic.js`) dan `buildHrmsLeavePostPayload` (`hrms-sync-logic.js`) agar data `PC` (`PC_COUNT`, `PC_DATES`, penanda `(PC)`, `takenEntries`) tidak pernah hilang saat export XLSX maupun payload sync.
- [x] **CP-11**: Tulis paket HRMS Bridge/GS baru (`docs/hrms-sync-apps-script.gs` & `docs/HRMS_BRIDGE_PACKAGE.md`) dengan arsitektur delta-only untuk 3 modul (`Employee Directory`, `Annual Leave` incl. PC, `Daily Attendance Conclusion`).
- [x] **CP-12**: Tambahkan kartu ke-3 **Riwayat Kontrak** di modul Contracts (`contract-logic.js` → `buildContractHistoryMatrix`, `admin-contracts.js`, `workspace.css`) dengan kolom `KONTRAK 1`, `KONTRAK 2`, ... melebar ke kanan otomatis setiap post/perpanjangan dari Draft PKWT, serta naikkan batas query `contract_history` ke 2000.
- [x] **CP-13**: Verifikasi menyeluruh (unit check Node untuk lifecycle, blocking absensi, export PC, auto-relay off, matrix riwayat kontrak, sintaks GS), `compile_applet`, `lint_applet`, `restart_dev_server`, dan smoke check `curl`.

## Phase 77: Filter-Aware Select-All Semua Tabel, Pindah Transfer Interview ke Lead Register, & Hapus Bulk Interview Berpassword
- [x] **CP-1**: Audit menyeluruh seluruh tabel ber-checkbox (`admin-print.js`, `admin-recruit-stages.js`, `admin-recruitment-settings.js`), alur Excel column header filter (`common.js`), dan modal password (`admin-modals.js`).
- [x] **CP-2**: Tambahkan helper filter-aware di `common.js` (`isDataTableRowVisible`, `getVisibleTableRowCheckboxes`) agar `Select All` hanya memproses baris yang lolos filter aktif & merender semua chunk sebelum seleksi.
- [x] **CP-3**: Perbarui `admin-print.js` (`#print-select-all`) dan `admin-recruitment-settings.js` (`#os-select-all` di tabel preview Transferred to OS) agar seleksi pojok kiri atas hanya mencentang baris terfilter dan merespons `tablefilterchange`.
- [x] **CP-4**: Hapus kolom checkbox, `#invited-select-all`, dan `#invited-bulk-bar` (transfer ke Interview) dari tab **Invited** di `admin-recruit-stages.js`.
- [x] **CP-5**: Tambahkan kolom checkbox filter-aware (`#stage1-select-all`, `data-stage1-check`) dan `#stage1-bulk-bar` (Stage Interview + Decision + Notes → `candidate_interviews` + sinkronisasi `applicants.stage`) di **Lead Register** (`admin-recruit-stages.js`) dengan UI bersih tanpa panduan tidak perlu.
- [x] **CP-6**: Perbarui **Interview Pipeline** (`admin-recruit-stages.js`) agar `#interview-select-all` filter-aware dan tambahkan tombol `Hapus` (`#interview-bulk-delete`) pada `#interview-bulk-bar` dengan otorisasi `openDangerPasswordModal` (password `8karakterH!`), hapus chunked ke Supabase & mode Demo.
- [x] **CP-7**: Audit kebersihan UI (tanpa panduan tidak perlu) pada view terkait, jalankan pengujian Node + `compile_applet` + `lint_applet` + smoke check server, lalu tandai seluruh checkpoint selesai.

## Phase 78: Custom Rentang Tanggal pada Time Checksheet & Driver Cost Summary
- [x] **CP-1**: Perluas `getDriverPeriodWindow`, `reconcileDriverSchedulesAndAttendance`, `calculateDriverPayrollPeriod`, serta helper `isDriverPeriodBpjsDefaultActive` & `listDriverMonthsInRange` di `driver-logic.js` untuk mendukung mode `CUSTOM` (termasuk lintas bulan).
- [x] **CP-2**: Perbarui `ops-core.js` (`computeDriverPayrollDataSig`, `getOrComputeDriverPayrollCached`, scoping override & adjustment) dan `ops-driver-views.js` agar cache terisolasi per rentang custom serta menarik `rawEvents` lintas bulan bila dibutuhkan.
- [x] **CP-3**: Tambahkan tombol **Custom Rentang**, opsi dropdown **Custom Rentang Tanggal**, dan modal pemilih tanggal (Dari/Sampai Tanggal + validasi maks 31 hari + Reset Periode, mengikuti pola Meal Allowance) pada **Driver's Time Checksheets** dan **Driver Cost Summary** di `driver-reports.js`.
- [x] **CP-4**: Verifikasi unit test Node (perhitungan custom sama bulan & lintas bulan, checksheet grid, BPJS/penyesuaian), `compile_applet`, `lint_applet`, dan smoke check server.

## Phase 79: Rumus Baru Disiplin PA (3 Kriteria), Cut-Off Settings, & 3 Kartu PA / Penyesuaian / Audit
- [x] **CP-1**: Tambahkan pengaturan `cutoffEnabled`, `cutoffMonth`, `cutoffDay` (default `25 Desember`) pada `DEFAULT_PA_RUBRIC_CONFIG` dan `normalizePaSettings` di `ops-settings-logic.js`.
- [x] **CP-2**: Terapkan rumus baru Aspek 6 (Disiplin) berbasis 3 kriteria murni (`T`, `ITB` dari kode `I`, `DS + PA`) dengan aturan bulan aktif `join_date` (tgl 15), rem batas merah, pembulatan, dan pengelompokan akhir (`1–8 → 1`, `9–16 → 9`, `17–20 → 20`) melalui `computeDisciplineAudit`, `resolveEmployeeActiveMonths`, dan `resolvePaCutoffDate` di `pa-logic.js`.
- [x] **CP-3**: Terapkan pemotongan *in-memory* sesuai cut-off PA pada `aggregateOneYearAttendanceForEmployee` (`pa-logic.js`), `hydrateAndOverlayPaDecemberRows` & `loadPaWorkspaceBundle` (`ops-core.js`), serta `fetchCompiledPaDataset` (`ops-pa-views.js`).
- [x] **CP-4**: Tambahkan kontrol cut-off ringkas (`Aktifkan Cut-Off`, `Tanggal`, `Bulan`) pada `ops-settings-views.js` lengkap dengan collector dan reset default.
- [x] **CP-5**: Tata tampilan PA menjadi 3 kartu sejajar (`PA`, `Penyesuaian`, `Audit`) dengan lazy rendering dan tombol cepat `Audit` per baris pada `ops-pa-views.js` & `workspace.css` (`.pa-report-cards`).
- [x] **CP-6**: Bangun lembar visual matematis `Audit` (`renderPaAuditDetailHtml`) yang menampilkan data asli, asal data, `join_date`, cut-off, bulan aktif `N`, persamaan step-by-step (`×`, `÷`, `+`, `−`, `=`), status batas merah, serta nilai akhir `A1–A5 + A6 = Total & Step`.
- [x] **CP-7**: Selaraskan portal `/pa/` (`join_date`, cut-off, `appraisal_year`), verifikasi unit test Node, `compile_applet`, `lint_applet`, `restart_dev_server`, dan smoke check `curl`.

## Phase 80: Rumus Disiplin PA Per-Kriteria Ketat (`MIN` / Nilai Terburuk Menang)
- [x] **CP-1**: Ganti rumus rata-rata & pengali `17` pada `computeDisciplineAudit` (`pa-logic.js`) menjadi evaluasi per kriteria sesuai teks form terhadap `N` bulan aktif (`T`: `≤ N×1 → 20`, `≥ N×5 → 1`, lainnya `→ 9`; `ITB/I`: `= 0 → 20`, `≥ N×3 → 1`, lainnya `→ 9`; `DS+PA`: `≤ N×1 → 20`, `≥ N×3 → 1`, lainnya `→ 9`) dengan hasil akhir `MIN(Nilai_T, Nilai_ITB, Nilai_DSPA)`.
- [x] **CP-2**: Perbarui kartu **Audit** (`ops-pa-views.js`) agar menampilkan operator batas persis sesuai form (`≤`, `= 0`, `> … – < …`, `≥`) dan penentuan `MIN(Nilai_T, Nilai_ITB, Nilai_DSPA)`.
- [x] **CP-3**: Verifikasi unit test Node, `compile_applet`, `lint_applet`, dan `restart_dev_server`.

## Phase 81: Penyesuaian Warna PDF PA (Header Abu-Abu Tetap, Sel Oranye Jadi Putih)
- [x] **CP-1**: Ubah seluruh sel oranye/peach (`#fbe5d6`) di `buildPaStandalonePrintStyle` (`ops-pa-views.js`) menjadi latar putih (`#ffffff`) dengan font hitam (`#000000`), sambil mempertahankan ke-6 header abu-abu (`#c0c0c0`).
- [x] **CP-2**: Hapus override latar global pada `.pa-master-grid th, .pa-master-grid td` agar spesifisitas CSS header abu-abu tetap berlaku.
- [x] **CP-3**: Verifikasi server (`/healthz`, `/`, `/pa/` → HTTP 200), `compile_applet`, dan `lint_applet`.

## Phase 82: Pembersihan Field Opsional Kontrak (KTP/NIK/Departemen/Catatan) & Perbaikan Foster Parenting Editor Master
- [x] **CP-1**: Hapus seluruh blok opsional `nik_karyawan`, `no_ktp`, `departemen`, dan `catatan_tambahan` dari keenam template master kontrak (`01-pkwt.html`, `01-pkwt-harian-lepas.html`, `02`–`05-pb-*.html`) agar tetap murni sesuai format konsultan perusahaan.
- [x] **CP-2**: Hapus checkbox *Optional Fields* di modal pembuatan kontrak (`contract-modal.js`) dan hapus keempat token tersebut dari `CONTRACT_TEMPLATE_PLACEHOLDERS` (`contract-logic.js`).
- [x] **CP-3**: Tambahkan `stripLegacyOptionalContractBlocks` di `contract-logic.js` (diterapkan di `normalizeContractTemplateOverrides`, `sanitizeEditedTemplateBodyHtml`, dan `loadContractTemplate`) untuk otomatis menyembuhkan override tersimpan yang sempat rusak akibat *foster parenting* tanpa menyentuh blok `is_reholz` / `is_standard_kop` / `kop_email`.
- [x] **CP-4**: Lindungi direktif `{{#if ...}}` / `{{/if}}` sebagai komentar HTML (`<!--TPL_IF:...-->`) saat dimuat ke `#cme-wysiwyg-stage` di `admin-contract-settings.js` agar editor Visual tidak pernah lagi melempar tag keluar dari `<table>`.
