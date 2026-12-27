# R2-005 — Profiling Runtime Menu Ops Driver & Kendaraan

- **Status:** `AUDITED-CONFIRMED` (cold + warm + CDP CPU profile)
- **Menu:** `driverChecksheetReport`, `driverSalaryReport`, `holidayDutyReport`, `vehicleDatabase`, `vehicleExpenses`, `vehicleReports`

| View | Cold Req | Cold KB | Net Span | Cold LT (jml) | Script | Layout (jml) | Recalc | Rows | HTML KB | Warm LT | Nodes | Heap MB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `driverChecksheetReport` | 7 | 43,1 | 1.158 ms | **481 ms** (×4) | 57 ms | 54 ms (32) | 23 ms | 147 | 100,6 | **1.099 ms** | **237.264** | 39,07 |
| `driverSalaryReport` | 0 | 0,0 | 0 ms | 174 ms (×2) | 56 ms | 9 ms (2) | 10 ms | 7 | 12,3 | 68 ms | **238.001** | 33,43 |
| `holidayDutyReport` | 0 | 0,0 | 0 ms | 0 ms | 4 ms | 5 ms (2) | 6 ms | 0 | 3,4 | 0 ms | **238.061** | 33,59 |
| `vehicleReports` | 1 | 0,4 | 10 ms | 0 ms | 4 ms | 5 ms (15) | 5 ms | 1 | 6,1 | 0 ms | **248.979** | 41,11 |
| `vehicleDatabase` | 0 | 0,0 | 0 ms | 0 ms | 13 ms | 4 ms (2) | 6 ms | 0 | 2,9 | 0 ms | **248.828** | 41,04 |
| `vehicleExpenses` | 0 | 0,0 | 0 ms | 0 ms | 4 ms | 1 ms (2) | 9 ms | 0 | 2,9 | 0 ms | **248.845** | 41,05 |

## Temuan Penting

1. **`driverChecksheetReport` warm lebih lambat dari cold (1.099 ms LT vs 481 ms LT!):**
   - CPU profiler menangkap `normalizeOpsSettings` (`ops-settings-logic.js:989`) = **256,6 ms** total (self `normalizeMealTitikGroups` **89,1 ms** + `normalizeOpsSettings` **41,4 ms**), dipanggil oleh `calculateDriverPayrollPeriod` (**195,7 ms**), `reconcileDriverSchedulesAndAttendance` (**130,2 ms**), dan `getEligibleDrivers` (**107,3 ms**).
   - Selain itu `scheduleAdjacentDriverPrefetch` (`driver-reports.js:2033-2046`) langsung menjadwalkan kalkulasi ulang periode sebelah (`P1`/`P2`) via `requestIdleCallback` yang **tidak dibatalkan saat pindah menu**, mencuri CPU pada view berikutnya (terbukti di `contracts`: 186 ms!).
2. **`vehicleDatabase`, `vehicleExpenses`, `vehicleReports`, `holidayDutyReport`** sangat ringan secara CPU (0 ms Long Task, 2,9–6,1 KB HTML); angka `238K–249K` DOM nodes & `41 MB` heap adalah warisan node dari view sebelumnya sebelum GC.
