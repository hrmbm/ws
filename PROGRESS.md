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
