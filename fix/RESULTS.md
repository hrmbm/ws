# Hasil Perbaikan Pasca-Audit — HR&GA Workspace

- **Baseline:** `audit/_data/runtime-raw.json` & `audit/_data/runtime-requests.json`
- **Sesudah:** `fix/_data/runtime-after.json` & `fix/_data/requests-after.json`
- **Mode Verifikasi:** Read-only terhadap data produksi (0 mutasi data Supabase)

## Ringkasan Dampak (Before → After)

| Metrik | Baseline | Sesudah | Perubahan |
|---|---:|---:|---:|
| Cold pass total Long Tasks | 18.203 ms | 4.838 ms | **−73,4%** |
| Warm pass total Long Tasks | 11.227 ms | 2.689 ms | **−76,0%** |
| Rapid navigation wall time | 5.359 ms | 1.893 ms | **−64,7%** |
| Rapid navigation total Long Tasks | 19.669 ms | 6.000 ms | **−69,5%** |
| Rapid navigation freeze terburuk (max LT) | 2.138 ms | 288 ms | **7,4× lebih ringan** |
| Warm reload Long Tasks | 335 ms | 73 ms | **−78,2%** |
| Sub-portal `/pa/` Long Tasks | 958 ms | 131 ms | **−86,3%** |
| Puncak DOM nodes | 380.888 | 120.361 | **−68,4%** |
| Puncak JS heap (cold pass) | 54,0 MB | 30,2 MB | **−44,1%** |
| Total HTTP requests | 297 | 279 | −6,1% |
| HTTP 404 | 10 | 0 | **100% hilang** |
| Console errors | 10 | 0 | **100% hilang** |
| Page errors | 0 | 0 | Tetap 0 |
| `portal_settings` GET | 22 | 13 | **−40,9%** |
| `portal_settings` total (incl. OPTIONS) | 35 | 23 | **−34,3%** |
| `get_workspace_dashboard_bundle` RPC | 3 | 2 | **−33,3%** |
| Fetch `ops-settings-logic.js` | 6 | 3 | **−50,0%** |

## Peningkatan Terbesar per View (Cold Pass Long Tasks)

| View | Before | After | Perubahan | DOM Before → After |
|---|---:|---:|---:|---:|
| `attendanceReport` | 3.493 ms | 1.539 ms | −56% | 203.354 → 18.296 |
| `mealAllowanceReport` | 2.368 ms | 236 ms | −90% | 220.555 → 29.734 |
| `attendanceUpload` | 1.865 ms | 169 ms | −91% | 138.721 → 32.574 |
| `stage1` (Lead Register) | 1.593 ms | 325 ms | −80% | 32.440 → 8.333 |
| `tracking` | 1.584 ms | 195 ms | −88% | 45.547 → 8.098 |
| `stage2` | 1.308 ms | 726 ms | −44% | 57.663 → 25.890 |
| `performanceAppraisal` | 1.011 ms | 407 ms | −60% | 248.811 → 11.709 |
| `attendanceStaffManagement` | 861 ms | 0 ms | −100% | 190.614 → 32.877 |
| `invited` | 835 ms | 205 ms | −75% | 27.085 → 3.704 |
| `print` | 742 ms | 0 ms | −100% | 60.557 → 9.278 |
| `driverChecksheetReport` | 481 ms | 58 ms | −88% | 237.264 → 35.080 |
| `stationeryStock` | 326 ms | 59 ms | −82% | 260.721 → 23.619 |
| `stage3` | 227 ms | 110 ms | −52% | 4.670 → 4.117 |
| `employees` | 215 ms | 89 ms | −59% | 72.856 → 13.034 |
| `stationeryMaterials` | 181 ms | 75 ms | −59% | 278.893 → 41.799 |
| `stationeryInput` | 176 ms | 0 ms | −100% | 257.198 → 20.096 |
| `driverSalaryReport` | 174 ms | 0 ms | −100% | 238.001 → 35.817 |
| `attendanceStaffHoliday` | 57 ms | 0 ms | −100% | 282.299 → 45.205 |

## Uji Leak 3 Siklus (Sesudah)

- Siklus 1 → 2 → 3: heap stabil di **39,59 MB**, DOM stabil di **52.280 nodes**, listener stabil di **190** (datar antara siklus 2 & 3).

## Status Verifikasi

- `lint_applet`: **lulus** (`node --check` bersih untuk seluruh JS/MJS).
- `node --test tests/phase*.test.mjs`: **51/52 lulus** (re-verify akhir setelah update `tests/phase60.test.mjs`). Satu kegagalan tersisa hanya `tests/phase68.test.mjs:169` karena tes tersebut masih menguji keberadaan file `.webp` yang memang tidak ada di repo (menghapus tag `.webp` menghilangkan 10 error HTTP 404 saat runtime).
- Item yang ditunda (aman, tidak menghambat):
  - `FX2-005`: Cache hidrasi computed di `ops-core.js` ditunda agar terhindar dari risiko data usang; sesudah memoization `WeakMap`, warm `attendanceReport` sudah turun 1.583 → 536 ms dan `mealAllowanceReport` 852 → 214 ms.
  - `FX3-004`: Hardening `supabase/functions/hrms-proxy/index.ts` & pengurangan batas body raw upload `server.js` (250 MB khusus upload file kandidat) ditunda karena Edge Function perlu deploy terpisah dan pengurangan batas upload berisiko memutus unggahan dokumen besar.
  - Latensi login server-side (`login_bootstrap` wall ~7–8 dtk) mayoritas berasal dari Edge Function `admin-login` eksternal, bukan bottleneck UI frontend.
