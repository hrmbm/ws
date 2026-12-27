# R2-001 — Inventaris Menu `[data-view]` di `#admin-nav`

- **Status:** `AUDITED-CONFIRMED` (ditemukan otomatis di DOM runtime setelah login Admin)
- **Total Menu:** **34** (`dashboard` + **33** view operasional/admin yang diprofiling cold & warm)

| # | `data-view` | Kelompok Domain (Audit) | Status Profiling |
|---:|---|---|---|
| 1 | `dashboard` | Core (diukur di R1-003) | Cold + Bootstrap |
| 2 | `invited` | Rekrutmen | Cold + Warm + CPU |
| 3 | `stage1` | Rekrutmen | Cold + Warm + Leak + CPU |
| 4 | `stage2` | Rekrutmen | Cold + Warm + CPU |
| 5 | `stage3` | Rekrutmen | Cold + Warm |
| 6 | `interview` | Rekrutmen | Cold + Warm |
| 7 | `tracking` | Rekrutmen | Cold + Warm + CPU |
| 8 | `print` | Rekrutmen / Print | Cold + Warm + CPU |
| 9 | `employees` | HR & Admin | Cold + Warm |
| 10 | `contracts` | HR & Admin | Cold + Warm + CPU |
| 11 | `userManagement` | HR & Admin | Cold + Warm |
| 12 | `contractSettings` | HR & Admin / Settings | Cold + Warm |
| 13 | `recruitmentSettings` | Rekrutmen / Settings | Cold + Warm |
| 14 | `systemImport` | HR & Admin / System | Cold + Warm |
| 15 | `attendanceStaffLeave` | Ops Absensi | Cold + Warm + CPU |
| 16 | `attendanceUpload` | Ops Absensi | Cold + Warm + CPU |
| 17 | `attendanceStaffManagement` | Ops Absensi | Cold + Warm + Leak + CPU |
| 18 | `attendanceReport` | Ops Absensi | Cold + Warm + Leak + CPU |
| 19 | `mealAllowanceReport` | Ops Absensi | Cold + Warm + Leak + CPU |
| 20 | `attendanceCalendar` | Ops Absensi | Cold + Warm |
| 21 | `attendanceStaffHoliday` | Ops Absensi | Cold + Warm |
| 22 | `driverChecksheetReport` | Ops Driver & Kendaraan | Cold + Warm + CPU |
| 23 | `driverSalaryReport` | Ops Driver & Kendaraan | Cold + Warm |
| 24 | `holidayDutyReport` | Ops Driver & Kendaraan | Cold + Warm |
| 25 | `vehicleDatabase` | Ops Driver & Kendaraan | Cold + Warm |
| 26 | `vehicleExpenses` | Ops Driver & Kendaraan | Cold + Warm |
| 27 | `vehicleReports` | Ops Driver & Kendaraan | Cold + Warm |
| 28 | `employeeAssistance` | Ops Lainnya | Cold + Warm |
| 29 | `performanceAppraisal` | Ops Lainnya (PA) | Cold + Warm + Leak + CPU |
| 30 | `stationeryInput` | Ops ATK | Cold + Warm |
| 31 | `stationeryStock` | Ops ATK | Cold + Warm + CPU |
| 32 | `stationeryReports` | Ops ATK | Cold + Warm |
| 33 | `stationeryMaterials` | Ops ATK | Cold + Warm |
| 34 | `opsSettings` | Ops Settings | Cold + Warm |

> Catatan metodologi: Profiler menambahkan padding idle `300 ms + 1.100 ms` (cold) dan `200 ms + 500 ms` (warm) untuk memastikan request selesai. Di semua tabel audit, **Long Task (`LT`)**, **ScriptDuration**, **LayoutDuration**, **Net Span**, dan **CDP CPU active time** digunakan sebagai metrik performa sejati (bukan `wallMs` mentah yang tercampur padding idle).
