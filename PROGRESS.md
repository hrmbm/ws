# Progress Log

## Phase 1: AI Studio Migration
- [x] Inspected project files and identified Node.js Express static application (`server.js`).
- [x] Removed `bun.lock`, verified `.env.example` (`PORT=3000`) and port 3000 binding (`0.0.0.0:3000`).
- [x] Confirmed baseline dependencies (`express`, `leaflet`, `xlsx`) and server boot.

## Phase 2: Deep Codebase Audit & Analysis (15 User Requirements)
- [x] **Req #1 (Candidate List Import — All Columns)**:
  - Audited `workspace-logic.js` (`CANDIDATE_IMPORT_HEADERS`, `parseCandidateImportRows`), `admin.js` (`STAGE2_FIELD_ORDER`, `renderSystemImport`), and `applicant.js` (`collect`).
  - Identified that `CANDIDATE_IMPORT_HEADERS` currently covers only 14 basic fields instead of all Candidate List (`applicants` + `application_data`) fields (identity, KTP address breakdown, domicile, parents, siblings 2–4, spouse, children 1–3, education SD–Universitas, languages 1–4, hobbies, work experience 1–3, salary/benefits/start readiness, emergency reference, Q&A 1–3, agreement, stage, source).
- [x] **Req #2 (All Table Searches Stop After 1 Character)**:
  - Audited every table/filter search binding across `admin.js` and `ops-views.js`.
  - Root cause found in 7 views where `input` handlers replace `host.innerHTML` completely on keystroke (destroying the `<input type="search">` element & cursor):
    1. `ops-views.js`: `#ops-staff-search` (`renderStaffManagementView`)
    2. `ops-views.js`: `#ops-srep-search` (`renderStaffReportsView`)
    3. `ops-views.js`: `#ops-atk-search` (`renderStationeryStockView`)
    4. `ops-views.js`: `#ops-plan-search` (`renderStationeryReportsView`)
    5. `ops-views.js`: `#mat-search` (`renderStationeryMaterialsView`)
    6. `admin.js`: `#stage1-map-search` (`renderStage1MapCard` — also tears down Leaflet map)
    7. Verified `#vacancy-search`, `#district-search`, `#contract-search`, `#ops-atk-mv-search`, and `bindSearch()` views. Also checked `triggerBackgroundRevalidate()` focus/search guards.
- [x] **Req #3 (Stock Movement Order Workflow)**:
  - Audited `ops-views.js` (`renderStationeryInputView`, `openTransactionModal`), `stationery-logic.js`, and Supabase `stationery_movements` / `stationery_items` schema.
  - Planned order-header architecture: table columns `Nomor Order Barang` (auto-generated `OB-YYYYMMDD-NNN`), `Tanggal`, `Departemen`, `Jumlah Item` (auto), `Status` (`posted` / `draft`), `Aksi` (`Edit` = all users for `draft`, `Unpost` = Root Admin only for `posted`, plus view details).
  - Historical movements normalized cleanly into `posted` orders grouped per date & department. Modal `Simpan` replaced by **Post** (+ **Simpan Draft**), locking posted orders until Root Admin clicks **Unpost**.
- [x] **Req #4 (Searchable Candidate Dropdowns)**:
  - Audited candidate & PIC dropdowns in `admin-modals.js` (`openInterviewModal` `candidate_key` & `pic_value`, `openInvitedModal` `linked_applicant_id`) and `admin.js`.
  - Designed reusable `enhanceSearchableSelect` combobox widget synced seamlessly with native `<select>` elements.
- [x] **Req #5 & #6 (Contract Salary Rule & Guidance Removal)**:
  - Audited `contract-modal.js` (`#pkwt-umk-tier-hint` + `select[name="salaryTier"]`), `admin-modals.js` (`#int-salary-tier-hint` + `select[name="salary_tier"]`), and `contract-logic.js`.
  - Confirmed exact hint text to remove and dropdown options to restrict strictly to `5 rangkap` (`below_umk`) and `1 rangkap` (`umk_or_above`) with zero extra text.
- [x] **Req #7 & #15 (Clean UI)**:
  - Grepped helper/guidance text across `index.html`, `admin.js`, `admin-modals.js`, `contract-modal.js`, and `ops-views.js` for removal of unnecessary instructional copy.
- [x] **Req #8 (User Management Flexible Menu Permissions)**:
  - Audited `renderUserManagement` (`admin.js`), `openUserModal` (`admin-modals.js`), `applyAdminProfileUi`, `renderDashboard`, `loadView`, and sidebar groups (`index.html`).
  - Designed per-user checklist permissions persisted via `portal_settings` (`user_menu_permissions_v1`) + Demo localStorage fallback, enforced in sidebar, dashboard cards, and route guard.
- [x] **Req #9 & #10 (Lead Register Columns & WhatsApp -> Final Interview Sent to OS)**:
  - Audited `renderStage1` / `renderStage1RecordCard` (`admin.js`) and `resolveLeadUnifiedStatus` / `deriveCandidateProgress` (`workspace-logic.js`).
  - Confirmed column order: `Applicant Name`, `Position`, `Source`, `Score`, `Action` (`Edit`, `Delete`, `WhatsApp`), `CV`, `Status`, `Tempat Tinggal`, `Q1`, `Q2`, `Q3`, ...
  - Planned WhatsApp click action: opens WhatsApp link AND auto-upserts `Final Interview` record (`decision: 'Sent to OS'`, `pic_name: 'Samsul Hariyadi'`, blank other fields), immediately updating status badge.
- [x] **Req #11 (Performance & UX Optimization)**:
  - Audited partial DOM rendering vs full re-renders, Leaflet tear-downs on filter, debounced inputs, sticky columns, and asset sizes.
- [x] **Req #13 & #14 (PWA Installability & Automatic Live Updates)**:
  - Read `pwa_integration` skill. Audited `index.html`, `sw.js`, `assets/js/cache.js`, `server.js`.
  - Planned `/manifest.webmanifest`, standard `192x192` / `512x512` / maskable PNG icons + `180x180` apple-touch-icon, `server.js` `.webmanifest` MIME type, in-app Install PWA button + prompt modal, and automatic update detection (`/api/version` polling, `BroadcastChannel`, SW `SKIP_WAITING` + `controllerchange`, loop-safe reload).
- [x] **Pre-existing Test Check**:
  - Identified pre-existing date mismatch in `tests/ops-logic.test.mjs:598` (missing `tx_date: '2026-11-10'` causing IN transaction to fall into December instead of November `2026-11`).

## Phase 3: Implementation Status
- [x] Step 2: Fix all table searches & add searchable candidate dropdowns (`common.js`, `workspace.css`, `admin-modals.js`, `contract-modal.js`, `ops-views.js`, `admin.js`)
- [x] Step 3: Full Candidate List Import, Lead Register columns & WhatsApp auto-OS, Contract 1/5 rangkap & hint removal (`workspace-logic.js`, `admin.js`, `admin-modals.js`, `contract-modal.js`)
- [x] Step 4: Stock Movement Order workflow (Post / Draft / Root Admin Unpost & legacy normalization)
- [x] Step 5: User Management flexible menu permissions, Clean UI & performance optimizations
- [x] Step 6: PWA manifest/icons, Install App button & auto-update across all users
- [x] Step 7: Unit tests updated and verified cleanly (`82/82` passed via `node --test tests/*.mjs`: `46/46` recruitment & portal tests + `36/36` ops & stationery tests)

## Phase 4: Build, Lint & Runtime Verification
- [x] Verified syntax across `server.js`, `sw.js`, and all `assets/js/*.js` modules (`node --check`, fixed duplicate variable declaration in `ops-views.js` `renderStaffManagementView`).
- [x] Verified Candidate List import sample extended fields, Stock Movement Order Barang Post/Draft/Unpost workflow, SLOC alias search, and Lead Register WhatsApp Final Interview (`Sent to OS`, PIC `Samsul Hariyadi`) regression tests.
- [x] Executed `compile_applet` + `lint_applet` (passed), restarted dev server cleanly, and verified HTTP 200 & MIME headers on `/` (`text/html`), `/manifest.webmanifest` (`application/manifest+json`), `/sw.js` (`application/javascript`, `no-store`), `/api/version`, and `/assets/img/pwa-192.png` (`image/png`).

## Phase 5: Report ATK, Purchase Plan & Stock Movement Table Refinements
- [x] Audited `workspace.css` & `ops-views.js`:
  - `.atk-compact-table` used `width: 100%` without outer grid lines, causing `Nama Item` to expand into all remaining width (~700px) in `1. Report Stock Periodik` and `Purchase Plan Suggestion` and leaving rows without separating borders.
  - `.atk-matrix-table.atk-matrix-fit` used `width: 1%` on `.col-dept-fit` with `min-width: 100%`, causing uneven department column widths across departments and between Tab 2 (`Barang Keluar Per Departemen`) and Tab 3 (`Barang Terfavorit`).
  - `renderStationeryInputView` lacked grid lines matching the report tables and needed a second `Rincian Barang` card showing `Tanggal`, `Type`, `Departemen`, `Item`, `Qty`, `Satuan`, `Keterangan`, `Status` with separating lines.
- [x] Apply CSS width constraints, consistent `104px` department columns across Tab 2 & 3, and row/cell grid borders across Report Stock Periodik, Purchase Plan Suggestion, and Stock Movement Input.
- [x] Add `flattenStationeryOrderLines` / `filterStationeryOrderLines` and render the `Rincian Barang` card in Stock Movement Input with partial search filtering.
- [x] Executed full unit test suite (`83/83` passed via `node --test tests/*.mjs`), `node --check` on all JS modules, `compile_applet` + `lint_applet`, and restarted dev server cleanly.

## Phase 6: Row-Only Table Borders, Sidebar Install Cleanup & Stock Movement Switcher Cards
- [x] Audited CSS (`workspace.css`, `app.css`), `index.html`, `driver-reports.js`, and `ops-views.js`:
  - Found vertical `border-right` lines in `.stf-matrix-table`, `.stf-meal-table`, `.atk-matrix-table`, `.atk-compact-table`, and `.atk-grid-table`; Candidate List (`.data-table`) uses horizontal `border-bottom` row lines only.
  - Identified `#pwa-install-btn-sidebar` directly above `#logout-btn` (`Sign Out`) in `/index.html`.
  - Reviewed `renderDriverReportsView` `.drv-report-cards` 2-card switcher pattern to switch between `1. Order Barang` and `2. Rincian Barang` in `renderStationeryInputView` so only 1 table renders at a time.
- [x] Remove vertical column borders across all screen tables and ensure horizontal row lines consistently.
- [x] Remove `#pwa-install-btn-sidebar` above Sign Out (keeping topbar & login PWA install triggers).
- [x] Convert `renderStationeryInputView` to render top clickable `.drv-report-cards` switcher cards + single active table.
- [x] Executed full unit test suite (`83/83` passed via `node --test tests/*.mjs`), `node --check` on all JS modules, `compile_applet` + `lint_applet`, and restarted dev server cleanly.

## Phase 7: Reholz Candidate Portals & HRMS Two-Way Sync Audit
- [x] **Audit Part 1 — Reholz Theme & Candidate Portals (`/reholz/apply`, `/reholz/form`, `/reholz/disc`)**:
  - Inspected `templates/application-master-reholz.html`, `assets/contracts/company-masters.json`, `assets/css/app.css`, and `assets/css/mitra-theme.css`.
  - Confirmed exact Reholz palette: Forest Green `#007850`, Deep Forest `#004C33` / `#003D29`, Light Mint `#EAF3ED` / `#F4FAF6`, Canvas `#F4F8F5`, Amber/Brass `#B77932`, Inks `#1E2B23` / `#33463A` / `#5E6E63`, Borders `#DCE7DE` / `#9CC2AB`.
  - Confirmed original PNG logos (`assets/img/logo-reholz-green.png`, `assets/img/logo-reholz-light.png`) exist and MUST be used directly without SVG rewriting (`tests/logic.test.mjs:1130-1131`).
  - Checked `/apply/index.html`, `/form/index.html`, `/disc/index.html`, `assets/js/applicant.js`, `assets/js/disc.js`, `assets/js/vacancy-logic.js`, and `assets/js/admin.js`:
    - `apply/index.html` has unit test assertions checking inline token strings (`isQuestionVisible`, `createPublicSupabaseClient`, `submit_stage1_application_public`, etc.), so `/apply/index.html` stays intact while adding lightweight `?brand=reholz` detection and creating `/reholz/apply/index.html`, `/reholz/form/index.html`, `/reholz/disc/index.html` (plus `/apply/reholz`, `/form/reholz`, `/disc/reholz` routes in `server.js`).
    - Stage 2 `applicant.js` links `../disc/` on completion, which automatically routes `/reholz/form/` -> `/reholz/disc/`!
    - Stage 1 & Stage 2 submissions tag `_brand: 'reholz'` inside `experience_details` / `application_data` (plus Stage 1 WhatsApp header `PT. RADIN MITRA LESTARI (REHOLZ)`), so all candidates land in the same unified Dashboard/Lead Register/Candidate List/DISC Assessment without requiring SQL schema changes.
    - `admin.js` Recruitment Portal Overview & Share Vacancy modal will offer Brand switch (`Mitra` vs `ReHolz`) to copy/open `/apply/`, `/form/`, `/disc/` or `/reholz/apply/`, `/reholz/form/`, `/reholz/disc/`.
- [x] **Audit Part 2 — Employee Directory <-> HRMS Sync & Approval Queue**:
  - Inspected `admin.js` (`renderEmployees`, lines 4113–4506), `workspace-logic.js` (`EMPLOYEE_TABLE_HEADERS`, `formatEmployeeExportRow`, `normalizeEmployeeRecordUppercase`), `ops-views.js` (`renderEmployeeExtensionsView`), and `attendance-logic.js` (`computeEmployeeDirectoryDelta`).
  - Inspected live HRMS Apps Script deployment (`https://script.google.com/.../exec`) read-only via `goog.script.init`:
    - Confirmed HRMS exposes internal `google.script.run` functions: `login(email, password, clientInfo)`, `getEmployees(token)`, `addEmployee(token, data)`, `updateEmployee(token, rowNumber, data)`, plus `doGet` (HTML UI) and `doPost` (currently WhatsApp webhook only).
    - Confirmed HRMS `preferredOrder` uses the exact same 18 employee columns as Workspace (`NAMA`, `NIK`, `DEPARTEMENT`, `TGL MASUK`, `JABATAN`, `MULAI KONTRAK`, `KONTRAK BERAKHIR`, `ALAMAT`, `NIK2`, `TEMPAT LAHIR`, `TANGGAL LAHIR`, `NO. TELP`, `STATUS`, `PENDIDIKAN`, `JENIS KELAMIN`, `AGAMA`, `HOME BASE`, `PERUSAHAAN`).
    - Confirmed HRMS topbar has `.topbar-date-tools` next to `#cutiReminderButton` for placing the HR&GA Sync Notification Bell & Diff Review Modal.
  - Architecture planned:
    - Workspace side: `server.js` proxy routes (`/api/hrms/pull`, `/api/hrms/post`) to avoid Apps Script CORS/302 issues and avoid storing credentials in client JS; pure logic module `assets/js/hrms-sync-logic.js` for 18-column normalization & diffing; modal in `admin-modals.js` + button **"Sinkronkan dengan HRMS"** in `admin.js` (`renderEmployees`) allowing field-level conflict resolution (`Workspace` vs `HRMS` vs `Skip`) and **Post** to HRMS queue (plus applying any chosen HRMS->Workspace updates locally).
    - HRMS side (code-only, no remote edits): deliver `docs/hrms-sync-apps-script.gs` & `docs/HRMS_SYNC_GUIDE.md` containing `doPost` sync API (`hrms_sync_pull` & `hrms_sync_post`), `_HRGA_SYNC_QUEUE` sheet storage, and HRMS UI notification bell + diff comparison + Approve/Reject modal.
- [x] Step 3: Created `assets/css/reholz-theme.css` (`#007850` / `#004C33` / `#B77932`, zero `backdrop-filter: blur`, natural PNG logo colors via `filter: none`), shared `assets/js/apply-stage1.js`, and dedicated `/reholz/apply/index.html`, `/reholz/form/index.html`, `/reholz/disc/index.html` portals using original `assets/img/logo-reholz-green.png`; updated `/apply/index.html`, `vacancy-logic.js` (`_brand`/`_company` filtering + `PT. RADIN MITRA LESTARI (REHOLZ)` WhatsApp format), `applicant.js`, `disc.js`, `admin.js` (`.brand-tag-reholz` badges, `dash-brand-filter`, `share-brand` Mitra/ReHolz switcher, excluding `_`-prefixed internal keys from Stage 2 dynamic columns), `workspace.css`, and `server.js` (`/reholz/*` cache headers, pre-warm cache, `/apply|form|disc/reholz` + missing-trailing-slash 302 redirects).
- [x] Step 4: Created `assets/js/hrms-sync-logic.js` (18-column normalization/mapper, `normalizeEmployeeMatchKey` compact NIK matcher, diff/identical/workspace-only/hrms-only engine, execution plan separator), `.env.example` blank placeholders, SSRF-validated `/api/hrms/pull` & `/api/hrms/post` proxy routes in `server.js`, interactive diff resolver modal `openHrmsSyncModal` in `admin-modals.js`, and **Sinkronkan dengan HRMS** button in `admin.js` (`renderEmployees`) + `.hrms-sync-*` styles in `workspace.css`.
- [x] Step 5: Drafted manual-paste Google Apps Script deliverables without modifying remote HRMS (`docs/hrms-sync-apps-script.gs` with `handleHrgaSyncPost_`, `_HRGA_SYNC_QUEUE` sheet storage, `getPendingHrmsSyncQueue`, `approveHrmsSyncBatch`, `rejectHrmsSyncBatch`; `docs/hrms-sync-ui-snippet.html` topbar notification bell `#hrgaSyncNotifBtn` + `#hrgaSyncModal`; `docs/HRMS_SYNC_GUIDE.md` 4-step guide). Zero credentials embedded anywhere in codebase.
- [x] Step 6: Fixed `normalizeEmployeeMatchKey` in `hrms-sync-logic.js` for spaced/short NIK matching across Workspace & HRMS, added unit & server integration assertions in `tests/logic.test.mjs`, passed all `node --check` checks and `90/90` tests via `node --test tests/*.mjs`.

## Phase 8: SPM Removal, GitHub Pages Path Audit, Static HRMS Fallback & UI Clean
- [x] Removed SPM Assessment completely (`/spm/index.html` deleted, removed sidebar link in `index.html`, removed `4:'spm/'` in `common.js`, removed `tahap-4` from `404.html`, removed `/spm` routes/prewarm from `server.js`, cleaned comments in `app.css` & `mitra-theme.css`, updated sidebar order assertion in `tests/logic.test.mjs`).
- [x] Audited GitHub Pages (`/ws/...`) compatibility & Mitra portals: confirmed `/apply/`, `/form/`, `/disc/` remain 100% intact for Mitra; replaced root-absolute `/reholz/disc/` in `applicant.js` with `new URL(..., new URL('../../', import.meta.url))` so `/ws/` subpath is never stripped; added GitHub Pages static host guard in `apply-stage1.js`; added `/apply|form|disc/reholz` and `/reholz` redirect support in `404.html`.
- [x] Audited live HRMS endpoint: verified unmodified HRMS `doPost` currently replies `{"success":true,"received":true,"message":"Tidak ada entry."}` and `doGet` serves HTML only (requiring `HrgaSync.gs` installation in Apps Script before live API sync works); updated `server.js` and `admin-modals.js` with clear unmodified-Apps-Script error detection + automatic direct CORS `text/plain` POST fallback when `/api/hrms/*` returns 404/405 on static hosts.
- [x] Applied UI Clean pass to `reholz/apply/index.html`, `admin.js`, and `admin-modals.js`, verified `90/90` tests + `compile_applet` + `lint_applet`.

## Phase 9: Rekap Workbook Normalization & Date Range Filters
- [x] Created `scripts/normalize-rekap.mjs` and generated manual Data Import workbooks:
  - `Normalized_Candidate_List_Import.xlsx` (`Candidate List`: 69 valid 16-digit NIK rows with `created_at` timestamps, KTP/domicile addresses, age, phone/education/work normalization; `Perlu_Review_KTP`: 4 excluded rows missing/invalid 16-digit NIK + 1 flagged birth-year anomaly).
  - `Normalized_DISC_Assessment_Import.xlsx` (`DISC Assessment`: 60 valid rows mapped to Q1..Q24 `A|B|C|D` + `Completed Date` verified 68/68 against source `Hasil`; `Perlu_Review_NIK`: 8 excluded rows lacking valid Applicant Form NIK match).
- [x] Added date range filtering (`Dari` – `Sampai` + Reset) for CV Screening (`#scr-date-from`, `#scr-date-to`, `DATE` column, `openCvScreeningModal` date field, migration `database/migrations/20261206_hrga_v13_cv_screening_date.sql`) and Tracking & Report (`#trk-date-from`, `#trk-date-to`, filtered Summary + Detail tables, XLSX export, and Print Report period header).
- [x] Updated unit & integration tests (`tests/logic.test.mjs`) verifying workbook round-trip parsing and date-range aggregation/report logic.
- [x] Updated all paginated tables (`admin.js`, `ops-views.js`, `workspace-logic.js`) and row-capped tables (Delta Check, Stock Movement Order/Rincian Barang) to default to **All Rows** (`'all'`).



