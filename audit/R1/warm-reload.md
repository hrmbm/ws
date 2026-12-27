# R1-004 — Warm Reload `/` (Sesi Aktif & Cache Terisi)

- **Status:** `AUDITED-CONFIRMED` (runtime Playwright + CDP setelah seluruh 34 menu dikunjungi)
- **Tanggal:** 2026-12-27

## Ringkasan Metrik Utama

| Metrik | Cold Unauth | Warm Reload (Auth) | Keterangan |
|---|---:|---:|---|
| Wall time (incl. settle 1.200 ms) | 1.918 ms | **2.932 ms** | Lebih lambat karena restore sesi + bootstrap Supabase |
| TTFB | 7 ms | **8 ms** | |
| DOM Interactive | 124 ms | **173 ms** | |
| DOMContentLoaded / Load | 128 ms / 149 ms | **203 ms / 203 ms** | |
| First Paint / FCP | 312 ms | **320 ms** | |
| Total Request | 52 | **46** | |
| Total Encoded Bytes | 358,0 KB | **11,0 KB** | SW melayani **33/33** aset statis (2,1 KB jaringan) |
| Long Task (≥50 ms) | 0 | **2** (**335 ms**, max **196 ms**) | |
| Heap setelah reload | 3,28 MB | **35,25 MB** | (angka CDP delta counter negatif karena reset renderer saat `page.reload()`) |
| DOM Nodes / Listeners | 1.410 / 88 | **27.917 / 103** | Masih sangat tinggi segera setelah reload |

## Status Service Worker & Disk Cache

- `warm_reload static`: **33 aset**, **33 dari Service Worker** (`fromSW=33`), **2 dari disk**, **0 HTTP 304**, total hanya **2,1 KB** transfer.
- **Catatan:** Meskipun statis sangat cepat lewat SW, **`GET /rest/v1/portal_settings` kembali dipanggil 5× dalam satu fase reload** dan `login-architecture.webp` kembali **404 (1×)**.

## Penilaian

Layer cache statis Service Worker bekerja baik pada warm reload (2,1 KB untuk 33 file). Kelambatan pada warm reload bukan berasal dari unduhan aset, melainkan **duplikasi 5× `portal_settings` + `27.917` DOM nodes & `335 ms` Long Tasks** segera sesudah halaman kembali dimuat.
