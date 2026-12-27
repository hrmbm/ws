# R4-002 — Stress Test Kebocoran Memori, DOM & Listener (3 Siklus)

- **Status:** `AUDITED-CONFIRMED`
- **Target 5 view terberat:** `attendanceReport`, `mealAllowanceReport`, `stage1`, `attendanceStaffManagement`, `performanceAppraisal`

## Hasil 3 Siklus Navigasi Berulang

| Siklus | Heap Sebelum | Heap Sesudah | DOM Nodes Sebelum | DOM Nodes Sesudah | Listeners Sebelum | Listeners Sesudah |
|---:|---:|---:|---:|---:|---:|---:|
| Awal sesi (login) | — | 5,72 MB | — | 1.907 | — | 180 |
| Puncak cold pass (`systemImport` / `stationeryInput`) | — | **51,47 MB** | — | **283.175** | — | **1.970** |
| Siklus 1 | 51,33 MB | 41,85 MB | 63.727 | **124.795** | 370 | 446 |
| Siklus 2 | 41,85 MB | 28,37 MB | 124.795 | 65.937 | 446 | 245 |
| Siklus 3 | 28,37 MB | **28,50 MB** | 65.937 | **63.775** | 245 | **262** |

## Interpretasi Akurat (Membedakan Leak Permanen vs Bloat Sementara)

1. **Tidak terbukti kebocoran memori monotonik tak terbatas** setelah GC berjalan: heap stabil di **~28,5 MB**, node stabil di **~63.775**, listener stabil di **~245–262** pada siklus 2–3 (turun dari puncak siklus 1: 51,33 MB / 124.795 node / 446 listener).
2. **NAMUN baseline idle sangat membengkak ("DOM/Memory Bloat"):**
   - Dibandingkan setelah login (`5,72 MB` / `1.907` nodes), berada dalam sesi kerja normal **5× lipat heap (28,5–51,5 MB)** dan **33×–148× lipat DOM nodes (63.775–283.175 nodes)**!
   - Sebelum major GC terpaksa berjalan (di tengah browsing normal antar 34 menu), jumlah node menumpuk sampai **283.175 nodes & 1.970 listeners** — ini memperlambat **setiap `querySelectorAll`, style recalculation, dan layout pass** di browser pengguna (khususnya laptop kantor RAM 4–8 GB).
3. **Catatan kode terkait:** `reholz-sync.js` memiliki 6 `Map` cache tanpa batas ukuran (LRU/eviction) sehingga pada pemakaian seharian lintas bulan, memori JS akan terus tumbuh.
