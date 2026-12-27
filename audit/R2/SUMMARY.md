# R2-008 — Ringkasan & Peringkat View Paling Lambat

- **Status:** `AUDITED-CONFIRMED` (peringkat berbasis Long Task + Net Span + CPU aktif)

## Top 12 View Paling Berat (Cold Pass)

| Rank | View | Cold LT | Warm LT | Net Span | Req | KB | HTML KB | Penyebab Utama |
|---:|---|---:|---:|---:|---:|---:|---:|---|
| 1 | `attendanceReport` | **3.493 ms** | **1.583 ms** | **3.241 ms** | 5 | 134,2 | 128,2 | `normalizeStaffAttendanceCode` → rebuild alias lookup berulang + RPC + ReHolz |
| 2 | `mealAllowanceReport` | **2.368 ms** | **852 ms** | 459 ms | 2 | 7,5 | 226,1 | `normalizeOpsSettings` + `calculateEkstraMealUnits` + `normalizeMealTitikGroups` di loop |
| 3 | `performanceAppraisal` | **1.011 ms** | **2.215 ms** | **2.359 ms** | 5 | **426,9** | 155,7 | Payload 427 KB (`2,3 s` RPC) + `hydrateAndOverlayPaDecemberRows` CPU loop |
| 4 | `attendanceUpload` | **1.865 ms** | **729 ms** | 0 ms | 0 | 0,0 | **1.627,0** | 1,63 MB HTML → 138K DOM nodes, 609 ms layout, 274 ms recalc |
| 5 | `stage1` | **1.593 ms** | **897 ms** | 1.584 ms | 10 | 384,0 | **787,3** | Payload 384 KB + HTML 787 KB (49 layout pass, 461 ms) |
| 6 | `tracking` | **1.584 ms** | **677 ms** | 0 ms | 0 | 0,0 | **854,4** | 710 baris tanpa virtualisasi + `parseExternalDateToIso` + 598 ms layout |
| 7 | `attendanceStaffManagement` | **861 ms** | **621 ms** | **2.323 ms** | 13 | 27,7 | 6,9 | ReHolz sync 2,3 s + `overlayReholzLiveOntoComputed` uncached lookup loop |
| 8 | `stage2` | **1.308 ms** | 321 ms | 924 ms | 1 | 274,6 | **472,4** | 572 ms layout + `processResponse` + GC churn (`1.741 ms` native) |
| 9 | `invited` | **835 ms** | **681 ms** | 1.341 ms | 13 | 177,1 | **518,7** | 825 baris tanpa virtualisasi (66 layout pass, 414 ms) |
| 10 | `driverChecksheetReport` | **481 ms** | **1.099 ms** | 1.158 ms | 7 | 43,1 | 100,6 | `normalizeOpsSettings` di kalkulasi driver payroll (256 ms) + prefetch bocor |
| 11 | `attendanceStaffLeave` | **568 ms** | **520 ms** | 1.245 ms | 2 | 256,5 | 175,9 | `hr_get_leave_list_v2` 256 KB + `reconcileAnnualLeaveRecords` |
| 12 | `print` | **742 ms** | 246 ms | 92 ms | 1 | 0,0 | 34,8 | 301 ms layout (14 pass) |

## Pola Global

1. **8/12 view terlambat menderita CPU bottleneck di `ops-settings-logic.js`** (`normalizeOpsSettings`, `buildAttendanceCodeAliasLookup`, `normalizeMealTitikGroups`, `normalizeAttendanceCodeToken`).
2. **5/12 view terlambat merender HTML 472 KB – 1.627 KB** (ratusan baris sekaligus tanpa virtualisasi/pagination).
3. **Warm pass tetap membeku (11.981 ms total LT)** — membuktikan masalah terbesar ada di layer **komputasi + rendering JS**, bukan semata koneksi internet!
