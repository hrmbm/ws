# R2-003 — Profiling Runtime Menu Karyawan, Kontrak & Users

- **Status:** `AUDITED-CONFIRMED` (cold + warm + CDP CPU profile)
- **Menu:** `employees`, `contracts`, `userManagement`, `contractSettings`, `systemImport`

| View | Cold Req | Cold KB | Net Span | Cold LT (jml) | Script | Layout (jml) | Recalc | Rows | HTML KB | Warm LT | Nodes | Heap MB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `employees` | 1 | 0,0 | 13 ms | 215 ms (×3) | 44 ms | 143 ms (8) | 31 ms | 172 | 249,3 | **405 ms** | 72.856 | 12,98 |
| `contracts` | **14** | 8,9 | 747 ms | 0 ms | 10 ms | 21 ms (11) | 8 ms | 19 | 23,5 | 0 ms | 73.907 | 15,09 |
| `userManagement` | 5 | 3,2 | 426 ms | 0 ms | 8 ms | 10 ms (15) | 9 ms | 3 | 9,0 | 0 ms | 265.843 | 30,21 |
| `contractSettings` | 3 | 0,0 | 127 ms | 0 ms | 8 ms | 43 ms (14) | 30 ms | 11 | 38,3 | 0 ms | 267.680 | 31,87 |
| `systemImport` | 1 | 0,0 | 15 ms | 0 ms | 5 ms | 7 ms (14) | 8 ms | 0 | 24,6 | 0 ms | **283.175** | **45,00** |

## Temuan Penting

1. **Spam `portal_settings` pada `contracts`:** 14 request hanya untuk 8,9 KB data! Di antaranya **4× `GET /rest/v1/portal_settings` + 4× `OPTIONS /rest/v1/portal_settings`** dalam 1 kali buka view.
2. **CPU leak lintas view (`driver-reports.js:2036`):** Pada CDP CPU profile saat membuka `contracts`, background `scheduleAdjacentDriverPrefetch` (`runPrefetch`) tetap jalan di belakang layar dan memanggil `calculateDriverPayrollPeriod` → `normalizeOpsSettings` (total **186,0 ms**, GC **52,0 ms**) walaupun pengguna sedang berada di halaman Kontrak!
3. **`employees` warm switching justru lebih berat (405 ms LT vs 215 ms cold)** dengan `143 ms` layout untuk 172 baris (`249,3 KB` HTML).
4. **Akumulasi DOM Node & Heap:** Saat mencapai `systemImport` (halaman kosong 0 baris!), total `Nodes` Chromium mencapai **283.175 node** dan `JSEventListeners` **1.970** (heap **45,00 MB**). Ini akibat akumulasi node/tree dari view-view berat yang baru dikunjungi sebelumnya sebelum major GC berjalan.
