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



