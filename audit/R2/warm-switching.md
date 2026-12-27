# R2-007 — Profiling Pass Kedua (Warm View Switching)

- **Status:** `AUDITED-CONFIRMED` (seluruh 33 view dikunjungi ulang dengan cache memory + IDB hangat)

## Anomali Kritis: Cache Tidak Menghentikan Freeze CPU!

Pada aplikasi SPA yang sehat, perpindahan ke view yang **sudah pernah dibuka** (0 request jaringan) seharusnya < 50 ms tanpa Long Task. Pada aplikasi ini, **18 dari 33 view tetap mengalami Long Task pada kunjungan kedua (warm)** — dan **4 view justru LEBIH LAMBAT saat warm**!

| View | Cold Req | Cold LT | Warm Req | Warm LT | Delta Warm vs Cold |
|---|---:|---:|---:|---:|---|
| `performanceAppraisal` | 5 | 1.011 ms | 0 | **2.215 ms** | **+1.204 ms (2,2× lebih lambat!)** |
| `driverChecksheetReport` | 7 | 481 ms | 0 | **1.099 ms** | **+618 ms (2,3× lebih lambat!)** |
| `employees` | 1 | 215 ms | 0 | **405 ms** | **+190 ms (1,9× lebih lambat!)** |
| `attendanceReport` | 5 | 3.493 ms | 0 | **1.583 ms** | masih freeze **1,6 detik** |
| `stage1` | 10 | 1.593 ms | 0 | **897 ms** | masih freeze **0,9 detik** |
| `mealAllowanceReport` | 2 | 2.368 ms | 1 | **852 ms** | masih freeze **0,85 detik** |
| `attendanceUpload` | 0 | 1.865 ms | 0 | **729 ms** | masih freeze **0,73 detik** |
| `invited` | 13 | 835 ms | 0 | **681 ms** | masih freeze **0,68 detik** |
| `tracking` | 0 | 1.584 ms | 0 | **677 ms** | masih freeze **0,68 detik** |
| `attendanceStaffManagement` | 13 | 861 ms | 0 | **621 ms** | masih freeze **0,62 detik** |
| `attendanceStaffLeave` | 2 | 568 ms | 0 | **520 ms** | masih freeze **0,52 detik** |
| `stage2` | 1 | 1.308 ms | 0 | **321 ms** | turun 75% |
| `print` | 1 | 742 ms | 0 | **246 ms** | turun 67% |

## Total Long Task Warm Pass

- Total 33 view warm: **11.981 ms** Long Task hanya untuk berpindah antar halaman yang datanya **sudah ada di memori**!
- Penyebabnya jelas: **cache yang ada hanya men-cache payload mentah (atau HTML snapshot), BUKAN hasil komputasi normalisasi settings/kode absensi/lookup map, dan tetap merender ulang ratusan baris DOM besar tanpa virtualisasi.**
- **Anomali tambahan:** `userManagement` tetap menembak **3 request** saat warm; `mealAllowanceReport`, `recruitmentSettings`, `contractSettings` masing-masing **1 request** saat warm.
