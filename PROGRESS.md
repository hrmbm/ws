# Progress Log

> Phase 1–60 telah selesai diterapkan dan diarsipkan dari log aktif.
> Aturan kerja per CP: edit/simpan perubahan langsung per checkpoint kecil, lalu update status `[x]` di file ini tanpa menunggu seluruh stage selesai.

---

## Phase 61: Performa Tab, Konsistensi Cache/Versi & Simplifikasi Codebase

### Stage 0 — Cleanup File & Reset Progress
- [x] **CP-0.1**: Hapus file usang tidak terpakai (`bun.lock`, `scripts/normalize-rekap.mjs`, `Master Form PA/pa.pdf`, `public/assets/aistudio/PURCHASE_REQUISITION___PR-202611-001_701f50fa.pdf`); pertahankan template runtime (`Lengkap.xlsx`, `Ringkas.xlsx`, `Master Form PA/Form (2).xlsx`).
- [x] **CP-0.2**: Reset `PROGRESS.md` menjadi rencana & micro-checkpoint Phase 61.

---

### Stage 1 — Quick Wins: Hilangkan Request & Render Ganda Saat Pindah Tab
- [x] **CP-1.1**: Deduplikasi in-flight `loadOpsState()` per `domain` menggunakan `Map` di `assets/js/views/ops-core.js` (saat ini hanya `domain === 'all'`).
- [x] **CP-1.2**: Perbaiki selector `#main-content` → `#admin-content` di `preloadOpsState()` (`assets/js/views/ops-core.js`) agar `dataset` filter terbaca.
- [x] **CP-1.3**: Perbaiki argumen `loadOpsState(ctx, false, { domain: 'all' })` di `assets/js/views/ops-assistance-views.js`.
- [x] **CP-1.4**: Perbaiki validasi cache `cacheGet()` & `cacheGetMany()` di `assets/js/cache.js` (`&&` → `||` agar `build` dan `schema` wajib cocok).
- [x] **CP-1.5**: Samakan query `?v=` pada import di `assets/js/supabase.js` dan `assets/js/common.js` (hapus `?v=20261221-53` agar tidak memicu double-load modul terhadap `index.html`).
- [x] **CP-1.6**: Hapus render penuh ganda di `loadView()` (`assets/js/admin.js`): render cache/skeleton sekali saat masuk tab, repaint ulang hanya bila slice view aktif berubah.
- [x] **CP-1.7**: Hilangkan pemanggilan ulang `loadContractWorkspaceState()` saat double render di `renderContractsView()` (`assets/js/admin.js`).
- [x] **CP-1.8**: Hapus preload modul admin sebelum login di `index.html`; muat modul workspace setelah sesi login valid.

---

### Stage 2 — Race Safety, Paralelisasi Query & Payload Ringan
- [x] **CP-2.1**: Tambahkan generation guard / `AbortController` pada `refreshWorkspaceSlices()` & `refreshData()` (`assets/js/admin.js`) sebelum menulis array global dan IndexedDB.
- [x] **CP-2.2**: Tambahkan generation guard / pembatalan write pada `fetchFreshLiveOpsState()` & `loadOpsState()` (`assets/js/views/ops-core.js`).
- [x] **CP-2.3**: Paralelkan query `employee_assistance_records` di `renderStaffReportsView()` (`assets/js/views/ops-staff-views.js`) ke dalam `Promise.all` awal.
- [x] **CP-2.4**: Tambahkan TTL memory/IDB cache singkat pada `enrichOpsStateWithReholzLive()` (`assets/js/reholz-sync.js` / `ops-core.js`) agar pindah tab absensi tidak selalu menunggu round-trip proyek ReHolz.
- [x] **CP-2.5**: Set `includeFullForm: false` untuk daftar `stage2` / `stage3` / `print` (`assets/js/admin.js`); ambil form penuh per kandidat via `hydrateSingleApplicantDetail()`.
- [x] **CP-2.6**: Tambahkan penanda `truncated` / `hasMore` pada `fetchAllPagedRows()` (`assets/js/admin.js`), `admin-contracts.js`, dan query fallback di `ops-core.js`.

---

### Stage 3 — Main-Thread Responsiveness, Batch Write & Deploy/SW
- [x] **CP-3.1**: Batch mutasi `ops-stationery-views.js` & `ops-assistance-views.js` (ubah loop `await` sekuensial menjadi batch request/RPC).
- [x] **CP-3.2**: Tambahkan windowing/pagination ringan pada preview tabel import di `admin-system-import.js` & `admin-recruitment-settings.js`.
- [x] **CP-3.3**: Optimalkan `pa-xlsx-client.js` & `tracking-xlsx-client.js` (chunking/Worker) agar ekspor multi-sheet tidak membekukan UI.
- [x] **CP-3.4**: Turunkan concurrency bulk print PDF (`assets/js/print.js`) & pastikan cleanup buffer canvas segera setelah slice.
- [x] **CP-3.5**: Satukan aturan cache `sw.js` dan integrasikan `scripts/stamp-version.mjs` ke `.github/workflows/jekyll-gh-pages.yml` (hapus race commit paralel `stamp-version.yml`).
- [x] **CP-3.6**: Tambahkan subscription Supabase Realtime invalidation ringan per domain aktif (opsional setelah query minimal stabil).

---

### Stage 4 — Simplifikasi Codebase & Pengurangan Baris Kode (~90.079 LOC)
- [x] **CP-4.1**: Buat adapter tunggal Demo Mode (`assets/js/demo-adapter.js`) dan hapus cabang `isDemoMode` / `localStorage` duplikat di view & `admin.js`.
- [x] **CP-4.2**: Konsolidasikan layer cache (`cache.js`, `admin.js` snapshot, `opsStateCache`, `staffCompRpcStore`) ke satu store terpadu (`assets/js/data-store.js`).
- [x] **CP-4.3**: Ekstrak renderer view rekrutmen (`stage1`, `stage2`, `stage3`, `invited`, `interview`, `tracking`) dari `admin.js` ke `assets/js/views/admin-recruit-stages.js` (lazy-loaded).
- [x] **CP-4.4**: Ekstrak renderer `employees` & `contracts` dari `admin.js` ke modul view terpisah (`admin.js` hanya shell/auth/router).
- [x] **CP-4.5**: Ekstrak helper UI tabel, filter bar, dan delegated action untuk memangkas duplikasi di `ops-stationery-views.js`, `ops-staff-views.js`, `ops-settings-views.js`, dan `ops-att-views.js`.
- [x] **CP-4.6**: Pensiunkan fallback skema kolom DB legacy (`fetchEmployeesSafe`, `fetchStage1Safe`, dll.) yang sudah tidak dipakai dan pangkas dead CSS di `workspace.css` & `app.css`.

---

### Stage 5 — Verifikasi Akhir
- [x] **CP-5.1**: Jalankan `node --test tests/*.mjs`, `node scripts/stamp-version.mjs`, `compile_applet` + `lint_applet`, dan verifikasi live route.
