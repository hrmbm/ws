# R5-001 — Korelasi Akar Masalah Startup, Login & Dashboard ke Baris Kode

- **Status:** `AUDITED-CONFIRMED` (bukti runtime × pembacaan kode)

| # | Bukti Runtime | Lokasi Kode | Akar Masalah |
|---|---|---|---|
| 1 | 2× `404` `login-architecture.webp` (cold), 7× `404` `dash_*.webp` / `interior-atelier-banner.webp` (bootstrap), 1× `404` (warm reload) | `index.html:34,40`; `assets/js/admin.js:2130,2163` | HTML & JS memaksa `<link rel="preload">` / `<source type="image/webp">` ke file `.webp` yang **tidak pernah ada** di `assets/img/` (hanya `.jpg`). |
| 2 | `cold_unauth`: `admin.js` **×3**, `cache.js` **×3**, 16 aset JS/CSS lain **×2** | `sw.js` (install/precache) | Service Worker terinstal paralel saat browser masih mengunduh aset yang sama pada first load, memicu unduhan ganda 2×–3×. |
| 3 | `login_bootstrap`: `timeToShellMs` **4.723 ms** (`admin-login` **3.145 ms** + 3× `OPTIONS` **831 ms**) | Edge Function `admin-login` + alur login `assets/js/admin.js` | Cold start / latency verifikasi `admin-login` di server + waterfall serial `get_my_admin_profile` → `get_workspace_dashboard_bundle` (**×2**) → `portal_settings` (**×3**). |
| 4 | Split ES module graph: `ops-settings-logic.js` & `workspace-logic.js` dimuat **×2** (di `login_bootstrap`, `subportal_pa`, dan CPU stack traces) | Bare import: `assets/js/attendance-logic.js:18,26`, `assets/js/stationery-logic.js:2-3`, `assets/js/driver-logic.js:2` vs `?v=` import di `assets/js/views/*.js`, `admin.js`, `pa-logic.js`, `driver-reports.js` | URL berbeda query string dianggap **2 modul ESM terpisah** oleh browser → 2× unduh, 2× parse, dan **cache/state internal modul terpecah**! |
| 5 | 34/40 aset statis ber-`?v=` tetap `Cache-Control: no-cache, must-revalidate, max-age=0` | `server.js` (header static cache) | Tidak memanfaatkan `immutable` untuk aset versioned; membebani revalidasi jika SW belum aktif. |
| 6 | Sub-portal (`/pa/`, `/apply/`, `/form/`, `/disc/`, `/reholz/apply/`) tanpa `pk-asset-version` / `pk-static-build` | `scripts/stamp-version.mjs:66-107` | Skrip stamping hanya menyentuh sebagian file root, melewatkan sub-portal sehingga risiko cache/version skew meningkat. |
