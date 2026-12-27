# R2-004 — Profiling Runtime Menu Ops Absensi, Staf, Cuti & Kalender

- **Status:** `AUDITED-CONFIRMED` (cold + warm + CDP CPU profile)
- **Menu:** `attendanceStaffLeave`, `attendanceUpload`, `attendanceStaffManagement`, `attendanceReport`, `mealAllowanceReport`, `attendanceCalendar`, `attendanceStaffHoliday`

| View | Cold Req | Cold KB | Net Span | Cold LT (jml) | Script | Layout (jml) | Recalc | Rows | HTML KB | Warm LT | Nodes | Heap MB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `attendanceReport` | 5 | 134,2 | **3.241 ms** | **3.493 ms** (×10) | **351 ms** | 234 ms (7) | 68 ms | 45 | 128,2 | **1.583 ms** | **203.354** | 39,45 |
| `mealAllowanceReport` | 2 | 7,5 | 459 ms | **2.368 ms** (×7) | **298 ms** | 152 ms (5) | 44 ms | 146 | 226,1 | **852 ms** | **220.555** | 40,83 |
| `attendanceUpload` | 0 | 0,0 | 0 ms | **1.865 ms** (×8) | **337 ms** | **609 ms** (7) | **274 ms** | 175 | **1.627,0** | **729 ms** | **138.721** | 12,48 |
| `attendanceStaffManagement` | 13 | 27,7 | **2.323 ms** | **861 ms** (×3) | 162 ms | 53 ms (13) | **344 ms** | 1 | 6,9 | **621 ms** | **190.614** | 25,95 |
| `attendanceStaffLeave` | 2 | 256,5 | 1.245 ms | **568 ms** (×6) | 21 ms | 121 ms (7) | 34 ms | 164 | 175,9 | **520 ms** | 9.123 | 9,64 |
| `attendanceStaffHoliday` | 0 | 0,0 | 0 ms | 57 ms (×1) | 3 ms | 3 ms (3) | 8 ms | 1 | 19,8 | 0 ms | **282.299** | 43,40 |
| `attendanceCalendar` | 0 | 0,0 | 0 ms | 0 ms | 5 ms | 10 ms (3) | 11 ms | 31 | 31,0 | 0 ms | **281.108** | 34,01 |

## Ini Pusat Keluhan "Lemot di Semua Sisi"

4 dari 5 view terberat di seluruh aplikasi berada di kelompok Ops Absensi:

1. **`attendanceReport` (terlambat #1):**
   - **3.493 ms Long Task** (cold) dan tetap **1.583 ms** (warm dengan **0 request**!).
   - CPU profiler menangkap `normalizeStaffAttendanceCode` (`attendance-logic.js:402`) = **782,4 ms** total, karena `resolveCodeLookupArg` (`attendance-logic.js:288`) memanggil `buildAttendanceCodeAliasLookup` (`ops-settings-logic.js:254`) **berulang kali tanpa cache** untuk setiap sel karyawan × hari!
   - `normalizeAttendanceCodeToken` (**297,1 ms self**), `normalizeAttendanceCodeMappings` (**195,4 ms self**), `buildAttendanceCodeAliasLookup` (**184,8 ms self**), `parseMappingTokenList` (**120,3 ms self**).
   - Network span **3.241 ms** juga tinggi (termasuk panggilan lintas Supabase ReHolz + `get_staff_attendance_computed_rpc`).
2. **`mealAllowanceReport` (terlambat #2):**
   - **2.368 ms Long Task** (cold) hanya dengan **7,5 KB** jaringan!
   - CPU profiler: `hydrateStaffMealRpcPayload` (`ops-core.js:1684`) = **1.563,3 ms** total, `normalizeOpsSettings` (`ops-settings-logic.js:989`) = **1.197,8 ms** total, `calculateEkstraMealUnits` (`ops-settings-logic.js:1284`) = **872,1 ms** total, `normalizeMealTitikGroups` (`ops-settings-logic.js:437`) = **458,1 ms + 223,6 ms self** (dipanggil dari **2 instance ES module berbeda**!).
3. **`attendanceUpload` (HTML Monster!):**
   - **0 request jaringan**, namun menghasilkan **1.627 KB string HTML** (`1,63 MB`!) → **138.721 DOM nodes**, **609 ms Layout**, **274 ms RecalcStyle**, **1.865 ms Long Task** (cold), dan **729 ms** (warm)!
4. **`attendanceStaffManagement`:**
   - **2.323 ms network span** (13 request, termasuk ReHolz live sync) + **505,6 ms CPU** di `overlayReholzLiveOntoComputed` (`ops-core.js:3572`) karena memanggil `normalizeStaffAttendanceCode` di dalam loop bersarang `summaries × days` tanpa `lookup` yang sudah dihitung sekali.
5. **`attendanceStaffLeave`:**
   - `256,5 KB` payload (`hr_get_leave_list_v2`), **568 ms** cold LT & **520 ms** warm LT, `renderStaffLeaveView` (**376,0 ms** total CPU).
