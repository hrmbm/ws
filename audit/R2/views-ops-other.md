# R2-006 — Profiling Runtime Menu Ops ATK, Assistance, PA & Settings

- **Status:** `AUDITED-CONFIRMED` (cold + warm + CDP CPU profile)
- **Menu:** `performanceAppraisal`, `employeeAssistance`, `stationeryInput`, `stationeryStock`, `stationeryReports`, `stationeryMaterials`, `opsSettings`

| View | Cold Req | Cold KB | Net Span | Cold LT (jml) | Script | Layout (jml) | Recalc | Rows | HTML KB | Warm LT | Nodes | Heap MB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `performanceAppraisal` | 5 | **426,9** | **2.359 ms** | **1.011 ms** (×3) | 10 ms | 91 ms (19) | 40 ms | 172 | 155,7 | **2.215 ms** | **248.811** | 40,98 |
| `employeeAssistance` | 3 | 9,3 | **1.598 ms** | 0 ms | 14 ms | 21 ms (17) | 18 ms | 1 | 10,7 | 0 ms | **191.034** | 26,21 |
| `stationeryStock` | 0 | 0,0 | 0 ms | **326 ms** (×3) | 12 ms | 33 ms (6) | 19 ms | 118 | 58,1 | 73 ms | **260.721** | 29,01 |
| `stationeryMaterials` | 0 | 0,0 | 0 ms | 181 ms (×3) | 20 ms | 81 ms (10) | 28 ms | 118 | 92,8 | 106 ms | **278.893** | 33,87 |
| `stationeryInput` | 1 | 0,0 | 20 ms | 176 ms (×1) | 23 ms | 74 ms (10) | 30 ms | 206 | 190,3 | 0 ms | **257.198** | **51,47** |
| `opsSettings` | 1 | 0,0 | 25 ms | 86 ms (×1) | 4 ms | 44 ms (12) | 37 ms | 4 | 139,5 | 52 ms | **273.416** | 33,53 |
| `stationeryReports` | 0 | 0,0 | 0 ms | 52 ms (×1) | 11 ms | 53 ms (5) | 20 ms | 118 | 83,7 | 0 ms | **265.615** | 29,30 |

## Bukti Paling Mengejutkan: `stationeryStock`!

CDP CPU Profiler membuktikan **85,4%** waktu render `stationeryStock` **BUKAN untuk menghitung stok ATK**:
```
362,1 ms  renderStationeryStockView
355,7 ms  paintStockTabBody
336,7 ms  buildStationeryReports
317,9 ms  resolveCanonicalSloc (assets/js/stationery-logic.js:317)
309,2 ms  normalizeOpsSettings (assets/js/ops-settings-logic.js:989)  <-- 85,4%!
```
Hanya untuk menormalisasi nama lokasi (`SLOC`) di dalam loop, `resolveCanonicalSloc()` memanggil `normalizeOpsSettings()` yang **juga menormalisasi grup titik makan driver (`normalizeMealTitikGroups`, 87 ms self) dan mapping kode absensi (`normalizeAttendanceCodeMappings`, 20 ms self)** pada setiap iterasi!

## `performanceAppraisal`

- Payload cold terbesar di seluruh app: **426,9 KB** (`get_pa_workspace_bundle_rpc` **2.337 ms**).
- **Warm LT justru 2× lebih buruk dari cold: 2.215 ms** (dengan **0 request**!) — dipicu oleh `hydrateAndOverlayPaDecemberRows` (`ops-core.js:4436`) → `hydrateStaffComputedRpcPayload` (**398,2 ms**) → `normalizeStaffAttendanceCode` (**382,3 ms**) → `buildAttendanceCodeAliasLookup` (**366,6 ms**)!
- `employeeAssistance` murni lambat jaringan (`1.598 ms` net span untuk **9,3 KB** — `get_employee_assistance_bundle_rpc` **1.444 ms**).
