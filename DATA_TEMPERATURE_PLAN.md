# Data Temperature Audit & Arsitektur Cache/Sync — HR&GA Workspace

Dokumen ini memetakan **seluruh data di semua modul** `hrmbm.github.io/ws` (GitHub Pages + Supabase `osjikdsebniwnzancsjl` + ReHolz Supabase `qfnlnaaamgbdfpapalvc` **read-only**) ke dalam 3 suhu data:

- **COLD (Immutable / Posted / Referensi Stabil)** — Jarang atau nyaris tidak berubah. Ideal disimpan permanen di IndexedDB berbasis **nomor revisi (`rev`) / manifest kecil**, **0 KB refetch & 0 ms rekalkulasi** selama `rev` tidak naik.
- **WARM (Periode Aktif / Semi-Statis)** — Berubah berkala atau hanya pada rentang terbuka (bulan berjalan / kandidat aktif / stok aktif). Ideal pakai **partisi per bulan/slice + delta sync (`updated_at > cursor`)** atau watermark spesifik.
- **HOT (Offline-First / Mutasi Langsung)** — Sering diedit interaktif oleh HR/Admin. Ideal pakai **Optimistic UI (0 ms) + Outbox Queue di IndexedDB** yang mengirim ke Supabase di belakang layar dengan retry & deteksi konflik per sel.

> Silakan koreksi langsung bagian mana pun yang aturan bisnisnya belum sesuai (misal: kapan sebuah bulan/data dianggap final, atau modul mana yang butuh offline-first).

---

## Ringkasan Inventaris Data per Modul

### 1. Modul Absensi Staff & Kehadiran (`Attendance`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan (Adjustment) | Strategi Ideal |
|---|---|---|---|---|
| `attendance_calendar_days` (hari libur/kalender per tahun) | **COLD** | Ditetapkan per tahun, nyaris tidak berubah setelah awal tahun. | HR menambah/mengubah hari libur nasional/cuti bersama. | Cache per `year` dengan `rev` di manifest. |
| `staff_conditional_holidays` (libur kondisional) | **COLD** | Jarang berubah setelah ditetapkan. | HR tambah/edit/hapus libur kondisional. | Cache per `year` dengan `rev` di manifest. |
| `attendance_identity_aliases` (pemetaan ID mesin → NIK) | **COLD** | Jarang berubah kecuali ada mesin baru atau NIK baru yang belum ter-map. | Upload absensi baru + mapping identitas manual (`map_attendance_identity_rpc`). | Cache full table ringan (`rev`-gated). |
| `attendance_upload_batches` (riwayat batch upload) | **COLD** (batch lama `completed`/`failed`) / **WARM** (batch sedang diupload) | Log historis upload tidak berubah setelah selesai. | Upload baru (`ingest_attendance_batch_rpc`) atau purge (`purge_uploaded_attendance_rpc`). | Simpan ringkasan riwayat; hanya muat ulang saat upload/purge. |
| `attendance_raw_events` — **hari/bulan lampau yang sudah lengkap clock-in & clock-out / posted** | **COLD (On-Demand)** | Event log mesin historis nyaris tidak pernah berubah. **Tidak perlu dibawa untuk buka Report.** | Re-upload/purge batch pada tanggal tersebut. | Partisi per `monthKey` di IDB; muat **on-demand** hanya saat buka detail log punch / upload / rekonsiliasi. |
| `attendance_raw_events` — **hari berjalan / tanggal 1 punch / belum lengkap** | **WARM** | Masih bisa bertambah saat mesin upload punch berikutnya. | Upload absensi baru. | Tarik delta hanya untuk tanggal terbuka / belum lengkap (`dirty dates`). |
| `staff_attendance_monthly_recaps` (`swr_recaps::*`) — **bulan lampau yang sudah tutup buku** | **COLD** | Rekap bulanan lampau (`posted`) sudah final. | Adjustment khusus / pull ulang dari HRMS / edit review di bulan itu. | Snapshot permanen per `monthKey` dengan `rev`; **0 recompute**. |
| `staff_attendance_monthly_recaps` — **bulan berjalan** | **WARM** | Bisa bergeser sampai tutup buku. | Review baru, upload absensi, atau perubahan settings. | Revalidasi berbasis watermark/delta per bulan. |
| `staff_attendance_reviews` (koreksi/alasan/override HR) | **HOT** (saat diedit di Attendance Management) → **COLD** (setelah tanggal/bulan posted) | Ini sumber utama kerja interaktif HR. | HR edit status/catatan/alasan manual. | **Optimistic write (0 ms) + IDB Outbox Queue** di bulan aktif; jika menyentuh bulan lampau → bump `rev` bulan itu saja. |
| `staff_meal_overrides` (override uang makan manual HR) | **HOT** (saat diedit) → **COLD** (setelah periode posted) | Diubah langsung dari laporan uang makan. | HR override nominal/status uang makan. | **Optimistic write + Outbox**; bump `rev` periode terkait saat disave. |
| `employee_leave_balances` & `delete_employee_leave_date_rpc` | **WARM** (tahun berjalan) / **COLD** (tahun lampau) | Berubah saat cuti dipakai/disesuaikan. | Input/hapus cuti atau reset saldo tahunan. | Partisi per `year`; invalidate per NIK saat ada perubahan. |
| `get_staff_attendance_computed_rpc` / `get_staff_attendance_summary_rpc` (`swr_staff_comp::*`) | **COLD** (periode posted & hari lengkap) / **WARM** (hari pending / bulan berjalan) | Mayoritas sel bulan lalu atau hari 2-punch lengkap tidak berubah lagi. | Perubahan `raw_events`, `reviews`, `calendar`, atau `ops_settings`. | Pisahkan **sel final (`rev`-locked)** vs **sel terbuka (`dirty`)**; simpan sel final ringkas (compact) tanpa re-fetch. |
| `get_staff_meal_report_rpc` (`swr_staff_meal::*`) | **COLD** (periode posted) / **WARM** (periode aktif) | Nominal makan hari lengkap sudah pasti. | `staff_meal_overrides`, `reviews`, atau perubahan tarif makan di Settings. | Snapshot compact per periode dengan `rev`; update parsial per NIK bila ada override. |

> **Perlu diluruskan oleh user:** Apakah ada tanggal cut-off resmi (misal tgl 5 bulan berikutnya, atau tombol manual "Post / Tutup Periode") yang menentukan kapan bulan absensi dianggap `COLD` penuh? Dan untuk hari lengkap (clock-in + clock-out ada + tanpa pending ReHolz), apakah aman otomatis dianggap beku setelah **H+2 / H+3**?

---

### 2. Modul Driver & Armada (`Driver Reports`, `Checksheet`, `Vehicle`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan (Adjustment) | Strategi Ideal |
|---|---|---|---|---|
| `driver_daily_schedules` — **periode (`P1`/`P2`) lampau / posted** | **COLD** | Jadwal driver lampau yang sudah dibayar tidak berubah. | Adjustment khusus HR. | Partisi per `monthKey|halfPeriod` dengan `rev`. |
| `driver_daily_schedules` — **periode aktif / mendatang** | **WARM / HOT** | Dijadwalkan/diubah HR & admin. | Input/edit jadwal driver (`vehicle_no`, rute, tugas). | Optimistic local update + sync delta per periode. |
| `driver_attendance_reconciliations` | **HOT** (anomali yang belum selesai) → **COLD** (setelah resolved & posted) | Anomali punch diselesaikan satu per satu oleh HR. | HR rekonsiliasi punch driver. | Outbox / optimistic write; tandai baris resolved sebagai final. |
| `portal_settings: hrga_driver_checksheet_overrides_v1` | **HOT** (saat HR input plotting checksheet) → **COLD** (periode posted) | Format input gaya Excel yang diedit langsung per sel/driver. | HR ubah plotting (`Support`/`Indoor`/`Outdoor`/`Radin`/dll.). | **Optimistic write + Outbox Queue** (batched/debounced per save agar mengetik cepat tidak spam jaringan), **partisi per `monthKey`** supaya tidak tumbuh jadi 1 JSON besar! |
| `portal_settings: hrga_driver_adjustments_v1` (kurang gaji / penyesuaian) | **HOT** (periode aktif) → **COLD** (periode posted) | Penyesuaian payroll per periode. | HR simpan penyesuaian upah driver. | Partisi per `monthKey|halfPeriod` dengan `rev`. |
| Hasil `calculateDriverPayrollPeriod` (`swr_drv_payroll::*`) | **COLD** (periode posted) / **WARM** (periode aktif) | Saat ini sudah berbagi key berdasarkan hash ID driver terurut (`P1`+`P2` = `995 KB`). | Perubahan jadwal, rekonsiliasi, checksheet override, adjustments, atau tarif driver. | Simpan permanen per `monthKey|halfPeriod` saat `posted`; hanya hitung ulang 1 periode/driver yang `dirty`. |
| Vehicle Reports (diturunkan dari `driver_daily_schedules.vehicle_no`) | **COLD** (bulan lampau) / **WARM** (bulan berjalan) | Mengikuti data jadwal driver. | Perubahan jadwal driver. | Reuse partisi jadwal driver tanpa fetch tambahan. |

---

### 3. Integrasi Eksternal ReHolz (`qfnlnaaamgbdfpapalvc` — **100% READ-ONLY**)

| RPC ReHolz | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `login_pin` (token sesi baca ReHolz) | **WARM (Session)** | Berlaku sampai expired. | Token expired / reload. | Inflight mutex + simpan sementara di memori/session (sudah sebagian diterapkan). |
| `hr_get_employee_directory` (`swr_reholz::dir::*`) | **COLD / WARM** | Daftar karyawan ReHolz berubah hanya saat ada karyawan masuk/keluar/mutasi. | Ada karyawan baru/resign di ReHolz. | Cache IDB TTL panjang (mis. 6–24 jam) + manual refresh. |
| `hr_get_leave_list_v2` (`swr_reholz::leave::*`) — **tahun lampau** | **COLD** | Daftar cuti tahun lalu sudah final. | Sangat jarang (koreksi historis). | Cache permanen per `year`; tidak perlu di-fetch ulang setiap buka report. |
| `hr_get_leave_list_v2` — **tahun berjalan** | **WARM** | Bertambah saat ada pengajuan/approval cuti baru. | Pengajuan/approval cuti baru di ReHolz. | Cache SWR + refresh di background non-blocking (jangan blokir paint awal report). |
| `hr_get_pending_approval_tracking` (`swr_reholz::pending::*`) | **WARM / HOT** | Selalu berubah saat atasan approve/reject pengajuan. | Approval/reject di ReHolz. | Background SWR pendek (mis. 2–5 menit) — **tidak pernah blokir paint tabel**. |
| `hr_get_attendance_monitoring` (`swr_reholz::win::*`) — **rentang tanggal lampau yang sudah final** | **COLD** | Kehadiran masa lalu yang sudah lengkap & approved nyaris tidak berubah. | Koreksi approval telat di ReHolz. | Simpan di IDB per **tanggal (`date`)** atau **minggu**; **berhenti menarik ulang tanggal yang sudah final** saat buka report baru! |
| `hr_get_attendance_monitoring` — **rentang terbuka / pending** | **WARM** | Masih bisa berubah selama ada pending approval / hari berjalan. | Pengajuan koreksi / approval di ReHolz. | Fetch hanya untuk **rentang sempit hari yang masih `dirty`/pending**. |

> **Catatan Kritis:** ReHolz adalah **read-only** dan tidak menyediakan cursor `updated_at` / tabel replikasi. Artinya, strategi terbaik adalah **narrow date-window caching di sisi client** + selalu **non-blocking background overlay**.

---

### 4. Modul Performance Appraisal (`performanceAppraisal` & Portal `/pa/`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `performance_appraisals` — **tahun lampau (`< currentYear`)** | **COLD** | Penilaian tahun lalu sudah terkirim/final. | Unlock/revisi khusus admin. | Snapshot per `year` dengan `rev` di manifest. |
| `performance_appraisals` — **tahun berjalan** | **HOT** (saat penilai mengisi di `/pa/` atau HR input manual) | Form penilaian diisi bertahap lalu dikirim. | Penilai simpan draft / submit penilaian. | Optimistic draft lokal + outbox save; bump `rev` saat submit. |
| `get_pa_workspace_bundle_rpc` (`swr_pa_bundle::*`) — **rekap kehadiran Jan–Nov** | **COLD** | Bulan-bulan yang sudah lewat tidak berubah lagi. | Adjustment absensi bulan lampau. | Simpan ringkasan hitungan per bulan (`{ employee_no, counts }`) — **jangan simpan `decemberRows.days` penuh di IDB** (sudah memangkas `~3.0 MB → 935 KB`). |
| `portal_settings: hrga_pa_evaluator_mappings_v1` & `user_pa_scopes_v1` | **COLD** | Jarang berubah (struktur organisasi / penilai PA). | Admin ubah mapping penilai atau hak akses `/pa/`. | Cache IDB berbasis watermark `settings`. |
| `portal_settings: hrga_pa_records_v1` | **WARM** | Ringkasan/metadata catatan PA. | Input/submit PA baru. | Cache per `year` berbasis watermark. |

---

### 5. Modul Employee Assistance (`employeeAssistance`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `employee_assistance_records` (`status = closed / resolved / dismissed`) | **COLD** | Kasus pembinaan yang sudah selesai tidak berubah. | Buka ulang kasus manual. | Partisi arsip per `year` (on-demand jika user pilih "Semua Riwayat"). |
| `employee_assistance_records` (`status = active / open`) | **HOT / WARM** | Di-follow-up & diberi feedback oleh HR. | Tambah follow-up, feedback, ubah status. | Optimistic update + IDB cache `active` saja untuk tampilan default. |
| `get_employee_assistance_bundle_rpc` (`swr_ast_bundle::*` auto-alert dari absensi) | **WARM** (periode aktif) / **COLD** (periode lampau) | Auto-alert bergantung pada pola absensi periode tsb. | Upload absensi / edit review di periode terkait. | Cache per `start__end`; tidak perlu di-load saat membuka menu lain (seperti `mealAllowanceReport`). |

---

### 6. Modul ATK / Stationery (`stationeryInput`, `stationeryStock`, `stationeryReports`, `stationeryMaterials`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `stationery_items` (master barang ATK) | **COLD** | Master katalog (~118 item) jarang berubah. | Tambah/edit/hapus master barang atau update harga. | Cache IDB berbasis watermark `stationery_items`. |
| `portal_settings: hrga_atk_departments_v1`, `hrga_atk_material_meta_v1` | **COLD** | Master departemen & metadata material stabil. | Admin ubah master/harga ATK. | Cache bersama domain `settings`. |
| `stationery_movements` — **bulan lampau / tutup buku** | **COLD** | Transaksi keluar-masuk bulan lalu sudah final. | Koreksi/hapus transaksi lama. | Partisi per `monthKey` + saldo awal akhir bulan (`closing_balance`). |
| `stationery_movements` — **bulan berjalan** | **HOT / WARM** | Diinput harian (`record_stationery_transaction`). | Input order/penerimaan/pengambilan ATK. | Optimistic insert + outbox (atau RPC langsung + patch lokal tanpa refetch semua 649 baris). |
| `get_stationery_periodik_bundle` (Report Stock Periodik) | **COLD** (bulan lampau) / **WARM** (bulan berjalan) | Mengikuti `stationery_movements`. | Transaksi baru / ubah master item. | Memo/snapshot per `monthKey` dengan `rev`. |
| `portal_settings: hrga_atk_pr_drafts_v1`, `hrga_atk_stock_drafts_v1`, `hrga_atk_purchase_plan_manual_v1` | **HOT** | Draft kerja harian admin GA. | Admin edit rencana pembelian / draft PR / opname. | Simpan lokal instan + debounced sync ke Supabase. |

---

### 7. Modul Karyawan & Kontrak (`employees`, `contracts`, `contractSettings`, `print`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `employees` (`ws_v2_employees`, ~172 baris, ~123 KB) | **COLD / WARM** | Daftar karyawan aktif jarang berubah setiap hari. | Add/edit karyawan atau sync HRMS (`replace_employees_from_hrms_rpc`). | Cache IDB permanen + delta/watermark check (`count + max_ts`). |
| `contract_history` (kontrak yang sudah di-print/posted) | **COLD** | Arsip dokumen kontrak historis tidak berubah. | Post kontrak baru atau `unpost_contract_workflow_rpc`. | Snapshot per `year` / watermark `contracts`. |
| `contract_workflow_records` (`drafted` / antrean aktif) | **HOT / WARM** | Antrean proses pembuatan & cetak kontrak. | Buat draft, post, atau unpost kontrak. | Cache IDB + patch baris saat aksi (tanpa reload seluruh histori). |
| `print_templates`, `portal_settings: contract_settings`, `contract_template_overrides`, `contract_pkwt_types_v1`, `default_master_revision` | **COLD** | Template & master perusahaan jarang berubah. | Admin edit template/pengaturan kontrak. | Cache IDB permanen berbasis watermark `settings`. |

---

### 8. Modul Rekrutmen (`dashboard`, `invited`, `stage1`, `stage2`, `stage3`, `interview`, `tracking`, `recruitmentSettings`)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `portal_settings: job_vacancies_config`, `invited_dismissed_keys` | **COLD / WARM** | Lowongan & daftar yang di-dismiss jarang berubah. | Buka/tutup lowongan atau dismiss kandidat. | Cache IDB berbasis watermark. |
| `hrga_stage1_geocode_cache_v1` (koordinat peta wilayah) | **COLD** | Alamat kecamatan tidak berubah. | Kecamatan baru yang belum ada di cache. | Cache permanen lokal. |
| `applicants` (`ws_v2_applicants`), `candidate_stage1_applications`, `invited_candidates`, `cv_screenings`, `candidate_interviews`, `disc_submissions` — **kandidat `rejected`/`hired`/`archived`/lama** | **COLD** | Histori kandidat lama yang sudah selesai proses tidak berubah. | Edit manual ulang (sangat jarang). | Muat default **hanya kandidat aktif / terbaru**; arsip lama **on-demand**. |
| Kandidat **aktif dalam proses (`new`/`stage1`/`interview`)** | **WARM / HOT** | Diperbarui saat HR screening, jadwal interview, atau pelamar submit form publik. | Submit publik / update tahap oleh HR. | SWR + delta sync (`updated_at > cursor`) per slice; `get_applicant_detail` tetap **on-demand** saat modal dibuka. |
| `get_workspace_dashboard_bundle` (`hrga_ops_dash_summary_v2`) | **WARM** | Angka ringkas dashboard. | Perubahan data pelamar/karyawan/driver. | Paint instan dari cache lokal + background refresh ringan. |

---

### 9. Modul Sistem, Auth, Settings & Audit (`adminUsers`, `opsSettings`, `systemImport`, Activity Log)

| Data / Tabel / RPC | Suhu | Alasan Klasifikasi | Pemicu Perubahan | Strategi Ideal |
|---|---|---|---|---|
| `admin_users`, `list_portal_users`, `get_my_admin_profile`, `is_portal_admin` | **COLD** | Struktur akun admin & hak akses jarang berubah. | Admin tambah/edit user atau ubah role. | Cache sesi/profil di lokal + verifikasi background. |
| `portal_settings: user_menu_permissions_v1`, `hrga_ops_settings_v1`, `hrms_connector_config_v1` | **COLD** | Konfigurasi aplikasi jarang diubah setelah setup. | Admin klik Simpan di Settings. | Cache IDB berbasis watermark `settings`; invalidasi granular hanya domain terdampak (jangan hapus cache bulan `COLD` yang tidak ikut berubah jika pengaturannya spesifik, mis. nama penanda tangan!). |
| `list_workspace_activity_logs_rpc` | **COLD (On-Demand)** | Log audit historis hanya dibaca saat admin membuka log. | Setiap aksi admin (`log_workspace_activity_rpc`). | **Jangan pernah di-preload**; muat paginated hanya saat dibuka. |
| `get_ops_watermarks_rpc` & `get_workspace_watermarks` | **Manifest (Selalu Cek Ringan)** | Ukuran `< 2 KB`, menjadi "penjaga pintu" tunggal untuk memutuskan slice mana yang berubah. | Berubah setiap ada mutasi di server. | Perluas menjadi **per-period manifest** (mis. `rev` per `monthKey` untuk `staff_comp`, `staff_meal`, `driver_payroll`, `recaps`, `pa`, `stationery`). |

---

## Ringkasan Masalah Utama Arsitektur Saat Ini

1. **`ops_state_snapshot` masih 1 blob besar (~2.1 MB):** Menyimpan `rawEvents`, `driverSchedules`, `settings`, `stationery`, dll. dalam satu key IDB — menyebabkan baca/tulis/parse terlalu lebar saat hanya butuh 1 domain/bulan.
2. **Invalidasi masih terlalu kasar (`clear({ evictIdb: true })`):** Satu perubahan di bulan Desember atau 1 baris setting tidak seharusnya membuang cache bulan Oktober/November yang sudah `posted`/final.
3. **Belum ada manifest revisi per periode (`period_key`):** Saat ini watermark masih per tabel penuh (`attendance_raw_events max_ts`), sehingga 1 edit hari ini membuat *seluruh* cache laporan bulan lalu dianggap basi.
4. **Belum ada Outbox Queue offline-first:** Di `Attendance Management` dan `Driver Checksheet`, edit sel masih bergantung langsung pada roundtrip jaringan ke Supabase.

---

## Prompt Siap Pakai untuk Hydrogen (AI Studio)

Salin blok prompt di bawah ini ke Hydrogen setelah kamu selesai mengoreksi aturan klasifikasi di atas (jika ada koreksi):

```markdown
Kita akan mengoptimalkan arsitektur caching, sinkronisasi, dan offline-first di repository `hrmbm.github.io/ws` (GitHub Pages statis + Supabase `osjikdsebniwnzancsjl` + ReHolz Supabase `qfnlnaaamgbdfpapalvc` yang **100% READ-ONLY**).

### Prinsip Arsitektur (WAJIB DIPATUHI — JANGAN PAKAI RxDB)
1. **Jangan** menginstal RxDB, PowerSync, ElectricSQL, atau menambah bundler berat; tetap pakai static ES modules + IndexedDB ringan (wrapper `assets/js/data-store.js` atau Dexie.js hanya jika benar-benar perlu) agar tetap 100% kompatibel dengan GitHub Pages statis.
2. Ikuti klasifikasi data di `/DATA_TEMPERATURE_PLAN.md` sebagai acuan utama:
   - **COLD (Immutable / Posted)**: Bulan/periode lampau yang sudah tutup buku & hari dengan clock-in + clock-out lengkap tanpa pending approval. Disimpan permanen per `period_key` / `monthKey` di IndexedDB dan **tidak pernah di-refetch atau dihitung ulang** kecuali `rev` di manifest berubah karena adjustment khusus.
   - **WARM (Periode Aktif / Open)**: Hanya tarik/revalidasi tanggal atau baris yang masih `dirty`/belum lengkap/pending.
   - **HOT (Offline-First)**: Untuk mutasi interaktif di `Attendance Management` (`staff_attendance_reviews`), `Meal Allowance` (`staff_meal_overrides`), dan `Driver Checksheet` (`hrga_driver_checksheet_overrides_v1`), terapkan **Optimistic UI (0 ms) + IndexedDB Outbox Queue** dengan retry otomatis dan deteksi konflik per sel (jangan pernah diam-diam menimpa perubahan admin lain).

### Aturan Keras (Non-Negotiable)
- **JANGAN** hardcode atau menulis Supabase access token, service role key, atau password DB di file repo mana pun.
- **JANGAN** melakukan operasi tulis apa pun ke ReHolz (`qfnlnaaamgbdfpapalvc`) — tetap 100% read-only; hanya persempit window fetch tanggalnya dan jalankan secara non-blocking background overlay.
- **JANGAN** menghilangkan, merusak, atau menimpa manual override HR (`staff_attendance_reviews`, `staff_meal_overrides`, `driver_attendance_reconciliations`, `hrga_driver_checksheet_overrides_v1`, `hrga_driver_adjustments_v1`).
- **JANGAN** menambah teks panduan, status debug, atau telemetry pill di UI — jaga UI tetap bersih.
- **WAJIB** tertib memperbarui `/PROGRESS.md` dengan micro-checkpoint sangat kecil (Phase 70+) dan tandai `[x]` hanya setelah terverifikasi.
- **WAJIB** mempertahankan seluruh unit test existing (`node --test tests/*.test.mjs`, saat ini `47/47` pass) dan tambahkan unit test baru untuk setiap mekanisme manifest, partisi, dan outbox queue.
- **WAJIB** uji langsung pada **live Supabase (`Admin` / `324751`)** menggunakan `playwright-cli` (bukan hanya `?demo=1`) untuk mengukur cold, warm, hard-reload, dan offline/queued edit — pastikan `0` console error, `0` page error, `0` HTTP >= 400.

### Urutan Micro-Phase yang Diharapkan (Kerjakan Satu per Satu, Jangan Lompat)
1. **CP-70.1 — Audit & Verifikasi Skema Manifest Per-Periode**
   - Buat migrasi SQL baru (jangan merusak tabel existing) untuk manifest revisi per domain & `period_key` (mis. `ops_period_revisions`: `domain`, `period_key`, `rev`, `is_posted`, `updated_at`) beserta RPC ringan `get_ops_period_revisions_rpc` (< 2 KB payload).
   - Pastikan setiap mutasi/adjustment pada tabel absensi, review, meal override, driver schedule, reconciliation, checksheet override, recaps, PA, atau stationery menaikkan `rev` **hanya pada `period_key` yang terdampak** (bukan membuang cache bulan lain).
2. **CP-70.2 — Pecah `ops_state_snapshot` (Hilangkan Blob 2.1 MB)**
   - Pisahkan penyimpanan IDB dari 1 blob `ops_state_snapshot` menjadi store/key terpartisi per domain & bulan (`settings`, `employees`, `calendar`, `raw_events::YYYY-MM` on-demand, `driver_schedules::YYYY-MM`, `stationery_master`, `stationery_moves::YYYY-MM`).
   - Pastikan membuka **Report** tidak lagi me-load atau mem-parse `raw_events` mentah ke RAM; `raw_events` hanya dimuat **on-demand** saat user membuka detail log punch / upload / rekonsiliasi.
3. **CP-70.3 — Snapshot `COLD` (Posted / Immutable) untuk Reports & PA**
   - Terapkan pengecekan manifest per `period_key` di `data-store.js` & `ops-core.js`:
     - Jika `local.rev === server.rev` untuk `period_key` tertentu → pakai cache IDB langsung (**0 KB fetch, 0 ms recompute**).
     - Jika ada adjustment khusus (revisi naik) → fetch & ganti **hanya `period_key` tersebut** secara mulus.
   - Jangan lakukan invalidasi global (`clear({ evictIdb: true })`) untuk edit yang hanya menyentuh 1 periode atau setting non-kalkulasi (mis. tanda tangan).
   - Terapkan partisi per `monthKey` juga untuk `hrga_driver_checksheet_overrides_v1` agar tidak tumbuh jadi satu JSON raksasa seiring waktu.
4. **CP-70.4 — Narrow Fetch ReHolz (Read-Only)**
   - Simpan hasil `hr_get_attendance_monitoring` & `hr_get_leave_list_v2` per tanggal/minggu/tahun di IDB.
   - Untuk tanggal lampau yang sudah final (clock-in & clock-out lengkap + tanpa pending approval), jangan refetch ulang dari ReHolz. Hanya tanyakan rentang tanggal `dirty`/pending di background tanpa memblokir paint awal.
5. **CP-70.5 — Offline-First Optimistic UI + Outbox Queue (`HOT`)**
   - Implementasikan `outbox_queue` di IndexedDB (`data-store.js` atau modul khusus `assets/js/outbox.js`) untuk:
     - `staff_attendance_reviews` (Attendance Management)
     - `staff_meal_overrides` (Meal Allowance Report)
     - `hrga_driver_checksheet_overrides_v1` (Driver Checksheet)
   - Perilaku wajib: edit sel → update RAM + IDB + UI **0 ms** (optimistic) → antre ke `outbox_queue` → flush serial/batched di background dengan exponential retry saat koneksi pulih.
   - Simpan `base_updated_at` / `base_rev`; jika server menolak karena versi lebih baru (konflik dua admin), jangan overwrite diam-diam — tampilkan indikator konflik ringan hanya pada sel tsb.
   - Antrean wajib tahan terhadap reload browser (`page.reload()`).
6. **CP-70.6 — Verifikasi Live, Test Regresi, Stamp & Cleanup**
   - Tambah `tests/phase70.test.mjs` yang menguji: manifest diff per `period_key`, `COLD` hit tanpa refetch, invalidasi tepat sasaran saat adjustment bulan lama, partisi `raw_events` on-demand, outbox retry & conflict detection.
   - Jalankan `node --test tests/*.test.mjs`, `node scripts/stamp-version.mjs`, restart dev server, verifikasi live via `playwright-cli` (`Admin` / `324751`) di seluruh menu + `/pa/` (termasuk simulasi disconnect/reconnect outbox pada demo atau test non-destruktif).
   - Catat tabel benchmark BEFORE vs AFTER di `/PROGRESS.md` (total IDB KB, cold load, warm reload, switching antar bulan `COLD` vs `WARM`, dan `0` error / `0` HTTP >= 400).
   - Jalankan `compile_applet` dan `lint_applet` bersamaan di akhir.

### Cara Mulai
- Sebelum menulis kode apa pun, baca `/DATA_TEMPERATURE_PLAN.md`, `/PROGRESS.md` (bagian Phase 68–69), `assets/js/data-store.js`, dan `assets/js/views/ops-core.js`.
- Tampilkan ringkasan rencana 3 bullet singkat untuk `CP-70.1`, lalu langsung eksekusi secara bertahap dan tertib.
```
