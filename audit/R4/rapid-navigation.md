# R4-003 — Stress Test Navigasi Cepat & Request Cancellation

- **Status:** `AUDITED-CONFIRMED`
- **Skenario:** Klik 5 view terberat berturut-turut (`attendanceReport`, `mealAllowanceReport`, `stage1`, `attendanceStaffManagement`, `performanceAppraisal`) dengan jeda 100 ms antar klik.

## Metrik Runtime

| Metrik | Nilai |
|---|---:|
| Total Wall Time | **5.359 ms** |
| Jumlah Long Task (≥50 ms) | **72 Long Task!** |
| Total Durasi Long Task | **19.669 ms** *(akumulasi attributed/overlapping entries saat antrean main thread jenuh)* |
| Long Task Terpanjang | **2.138 ms** (freeze penuh > 2 detik!) |
| Request Jaringan Baru | 0 (seluruh data sudah cached — murni backlog CPU + DOM!) |
| Request Canceled (`AbortController`) | **0** |

## Dampak Nyata bagi Pengguna

Ketika pengguna salah klik menu atau berpindah cepat antar menu yang datanya **sudah ada di memori**, **UI membeku total hingga 2,1 detik dalam satu frame** karena:
1. Tidak ada pembatalan render/komputasi untuk view lama (`requestIdleCallback` / chunked render tetap jalan setelah view ditinggalkan — terbukti di `driver-reports.js:2036` dan `common.js:834` `renderChunkedRows`).
2. Tidak ada memoization hasil komputasi `normalizeOpsSettings` / `buildAttendanceCodeAliasLookup` sehingga kelima view memicu ulang loop CPU yang sama berturut-turut.
3. Tidak ada `AbortController` pembatalan request lintas menu saat navigasi cepat pada kunjungan cold.
