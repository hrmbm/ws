# R4-001 — Metrik CDP Long Tasks, Script, Layout & RecalcStyle

- **Status:** `AUDITED-CONFIRMED` (gabungan `Performance.getMetrics` + `PerformanceObserver('longtask')` + CDP `Profiler`)

## Peringkat Long Task Terparah (Cold Pass)

| View | Total LT | Jumlah LT | Max LT | Script ms | Layout ms (jml) | Recalc ms | Active JS (CPU Prof) | GC ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `attendanceReport` | **3.493 ms** | 10 | — | **351** | 234 (7) | 68 | **2.054,2 ms** | **79,7** |
| `mealAllowanceReport` | **2.368 ms** | 7 | — | **298** | 152 (5) | 44 | **3.733,3 ms** | **84,3** |
| `attendanceUpload` | **1.865 ms** | 8 | — | **337** | **609 (7)** | **274** | 530,5 ms | 0,0 |
| `stage1` | **1.593 ms** | 15 | — | 92 | **461 (49)** | 111 | 898,6 ms | 47,7 |
| `tracking` | **1.584 ms** | **21** | — | 118 | **598 (24)** | 124 | 1.212,7 ms | 20,2 |
| `stage2` | **1.308 ms** | 10 | — | 101 | **572 (21)** | 127 | **2.113,2 ms** | **61,0** |
| `performanceAppraisal` | **1.011 ms** | 3 | — | 10 | 91 (19) | 40 | 1.153,4 ms | 32,3 |
| `attendanceStaffManagement` | **861 ms** | 3 | — | 162 | 53 (13) | **344** | 1.351,5 ms | 10,8 |
| `invited` | **835 ms** | 12 | — | 94 | **414 (66)** | 115 | 861,3 ms | 2,8 |
| `print` | **742 ms** | 7 | — | 32 | **301 (14)** | 30 | 942,1 ms | 0,0 |
| `attendanceStaffLeave` | **568 ms** | 6 | — | 21 | 121 (7) | 34 | 1.202,8 ms | 4,3 |
| `driverChecksheetReport` | **481 ms** | 4 | — | 57 | 54 (32) | 23 | 993,9 ms | 13,8 |

## Dua Jenis Freeze Berbeda yang Terbukti

1. **Freeze CPU murni (Algorithmic/Uncached Settings Normalization):**
   - Terjadi di `attendanceReport`, `mealAllowanceReport`, `performanceAppraisal`, `attendanceStaffManagement`, `driverChecksheetReport`, `stationeryStock`.
   - Stack panas identik: `normalizeOpsSettings` (`ops-settings-logic.js:989`), `normalizeMealTitikGroups` (`:437`), `buildAttendanceCodeAliasLookup` (`:254`), `normalizeAttendanceCodeMappings` (`:216`), `normalizeAttendanceCodeToken` (`:197`).
   - Total CPU hilang untuk normalisasi konfigurasi yang seharusnya **dihitung 1 kali (< 1 ms)** mencapai **> 3.500 ms** lintas view!
2. **Freeze DOM/Layout/GC (Huge HTML Rendering Without Virtualization):**
   - Terjadi di `attendanceUpload` (**1,63 MB HTML, 609 ms layout, 274 ms recalc**), `tracking` (**854 KB HTML, 598 ms layout**), `stage2` (**472 KB HTML, 572 ms layout, 1.741 ms native program time**), `stage1` (**787 KB HTML, 461 ms layout, 49 pass**), `invited` (**519 KB HTML, 414 ms layout, 66 pass**), `print` (**301 ms layout**).
   - Selain itu `rapid_nav` memicu **72 Long Tasks / 19.669 ms**!
