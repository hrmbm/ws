# Laporan Long Task, CDP CPU Profile & Memori

## 1. Hotspot JS Exact (CDP `Profiler` Sampling)

| View | Active JS | Prog/Native | GC | Top Hotspot (File:Baris) | Waktu |
|---|---:|---:|---:|---|---:|
| `mealAllowanceReport` | **3.733 ms** | 1.028 ms | **84 ms** | `hydrateStaffMealRpcPayload` (`ops-core.js:1684`) → `normalizeOpsSettings` (`ops-settings-logic.js:989`) → `calculateEkstraMealUnits` (`:1284`) → `normalizeMealTitikGroups` (`:437` **2× module**) | **1.563 ms** / **1.198 ms** / **872 ms** / **682 ms self** |
| `attendanceReport` | **2.054 ms** | 557 ms | **80 ms** | `normalizeStaffAttendanceCode` (`attendance-logic.js:402`) → `resolveCodeLookupArg` (`:288`) → `buildAttendanceCodeAliasLookup` (`ops-settings-logic.js:254`) → `normalizeAttendanceCodeToken` (`:197`) | **782 ms** / **761 ms** / **297 ms self** |
| `stage2` | **2.113 ms** | **1.741 ms** | **61 ms** | GC + `processResponse` (`supabase-js.esm.js`) + `computeListSignature` (`admin.js:588`) + `cache.js:292` | 61 / 57 / 48 / 41 ms |
| `attendanceStaffManagement` | 1.352 ms | 446 ms | 11 ms | `overlayReholzLiveOntoComputed` (`ops-core.js:3572`) → `normalizeStaffAttendanceCode` → `buildAttendanceCodeAliasLookup` | **506 ms** / **482 ms** |
| `tracking` | 1.213 ms | 843 ms | 20 ms | `renderTrackingViewModule` (`admin-recruit-stages.js:2887`) → `normalizeIsoDateOnly` (`workspace-logic.js:1150`) → `parseExternalDateToIso` (`:318`) | 169 / 86 / 81 ms |
| `attendanceStaffLeave` | 1.203 ms | 766 ms | 4 ms | `renderStaffLeaveView` (`ops-att-views.js:1879`) → `getStaffEmployeesList` → `reconcileAnnualLeaveRecords` | 376 / 199 / 146 ms |
| `performanceAppraisal` | 1.153 ms | 533 ms | 32 ms | `hydrateAndOverlayPaDecemberRows` (`ops-core.js:4436`) → `hydrateStaffComputedRpcPayload` → `normalizeStaffAttendanceCode` | **402 ms** / **398 ms** / **382 ms** |
| `contracts` *(unrelated!)* | 1.084 ms | 749 ms | **52 ms** | **Prefetch bocor** `runPrefetch` (`driver-reports.js:2036`) → `normalizeOpsSettings` | **186 ms** |
| `driverChecksheetReport` | 994 ms | 585 ms | 14 ms | `normalizeOpsSettings` (`ops-settings-logic.js:989`) → `calculateDriverPayrollPeriod` | **257 ms** / **196 ms** |
| `stationeryStock` | 622 ms | 231 ms | 7 ms | `resolveCanonicalSloc` (`stationery-logic.js:317`) → **`normalizeOpsSettings`** (**85,4% total view!**) | **309 / 362 ms** |

## 2. Profil Memori, DOM Nodes & Listener

- **Awal setelah login:** `5,72 MB` heap | `1.907` DOM nodes | `180` listeners.
- **Puncak penjelajahan 34 menu:** **`51,47 MB` heap** (`stationeryInput`) | **`283.175` DOM nodes** (`systemImport`!) | **`1.970` listeners**.
- **Setelah 3 siklus stress + GC:** stabil di **`28,50 MB` heap** | **`63.775` DOM nodes** | **`262` listeners** (tidak ada leak monotonik tak terbatas, tetapi **33× bloat DOM** dibanding baseline login).
- **Rapid navigation (`100 ms` antar klik 5 view):** **72 Long Tasks** (max **2.138 ms** freeze penuh!).
