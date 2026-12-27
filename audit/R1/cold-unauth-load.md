# R1-002 — Cold Unauthenticated Load (`/`)

- **Status:** `AUDITED-CONFIRMED` (runtime Playwright + CDP, port 3000)
- **Target:** `http://127.0.0.1:3000/` (konteks browser baru tanpa cookie/sesi/IDB)
- **Tanggal:** 2026-12-27

## Ringkasan Metrik Utama

| Metrik | Nilai Runtime | Catatan |
|---|---:|---|
| Wall time (termasuk settle 1.200 ms) | **1.918 ms** | Waktu aktif sebelum idle ~718 ms |
| TTFB | **7 ms** | Server Express lokal |
| DOM Interactive | **124 ms** | |
| DOMContentLoaded | **128 ms** | |
| Load Event | **149 ms** | |
| First Paint / FCP | **312 ms** | |
| HTML Transfer Size | **33.426 B** | `index.html` |
| Total Request | **52** | JS: 32, CSS: 6, Img: 4, HTML: 2, Express API: 2, Other: 6 |
| Total Encoded Bytes | **358,0 KB** | Brotli aktif (`br` pada 40/40 aset HTML/JS/CSS) |
| HTTP 404 | **2** | `assets/img/login-architecture.webp` (dipanggil **2×**) |
| Long Task (≥50 ms) | **0** | Tidak ada freeze CPU saat login screen |
| Script / Layout / RecalcStyle | **27 ms / 19 ms / 8 ms** | 3 layout, 5 recalc |
| Heap / DOM Nodes / Listeners | **3,28 MB / 1.410 / 88** | Ringan sebelum login |

## Aset Terbesar (Cold Load)

| Ukuran (br) | Durasi | Cache-Control | Aset |
|---:|---:|---|---|
| 60,2 KB | 192 ms | `public, max-age=604800, stale-while-revalidate=86400` | `/assets/vendor/supabase-js.esm.js?v=...` |
| 41,7 KB | 191 ms | `no-cache, must-revalidate, max-age=0` | `/assets/js/admin.js?v=...` |
| 36,2 KB | 79 ms | `no-cache, must-revalidate, max-age=0` | `/assets/js/workspace-logic.js?v=...` |
| 28,6 KB | 31 ms | `no-cache, must-revalidate, max-age=0` | `/assets/css/workspace.css?v=...` |
| 21,8 KB | 180 ms | `no-cache, must-revalidate, max-age=0` | `/assets/js/common.js?v=...` |
| 18,1 KB | 12 ms | `no-cache, must-revalidate, max-age=0` | `/assets/js/disc-engine.js?v=...` |

## Temuan Kritis pada Cold Load

1. **Duplikasi unduhan 2×–3× akibat instalasi Service Worker paralel:** `admin.js` diunduh **3×**, `cache.js` **3×**, serta 16 file JS/CSS/HTML/API lain (`app.css`, `mitra-theme.css`, `workspace.css`, `supabase.js`, `supabase-js.esm.js`, `config.js`, `common.js`, `demo-adapter.js`, `realtime.js`, `data-store.js`, `workspace-logic.js`, `contract-logic.js`, `vacancy-logic.js`, `form-schema.js`, `hris-renderer.js`, `disc-engine.js`, `/api/version`) masing-masing **2×** saat halaman pertama kali dibuka.
2. **Preload & `<picture>` mengarah ke file `.webp` yang tidak ada (HTTP 404):** `index.html:34` (`<link rel="preload" as="image" type="image/webp" href="assets/img/login-architecture.webp">`) dan `index.html:40` (`<source srcset="assets/img/login-architecture.webp">`) keduanya gagal 404. Hanya file `.jpg` yang ada di `assets/img/`.
3. **Header `Cache-Control: no-cache, must-revalidate, max-age=0` pada 34/40 aset HTML/JS/CSS** walaupun URL sudah memiliki query versi `?v=...` (tidak `immutable`).
