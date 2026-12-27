# R3-005 — Audit Runtime Service Worker, Header Cache & Kompresi

- **Status:** `AUDITED-CONFIRMED`

## Status Service Worker & Cache API

- **Controlled:** `true`
- **Script:** `/sw.js?v=20261124-hrga-workspace-22-438f779a15` (`active: activated`, scope `http://127.0.0.1:3000/`)
- **Cache API:** `hrga-workspace-app-assets-20261124-hrga-workspace-22-438f779a15` (**4 entries**!)
  - Catatan: `/healthz` melaporkan `cachedAssets: 93`, sedangkan Cache API browser hanya menyimpan **4 entry** setelah sesi — perlu investigasi apakah SW melakukan runtime caching selektif / fallback non-precache atau ada ketidaksesuaian manifest.
- **Warm reload:** **33/33** aset statis dilayani dari Service Worker (`fromSW=33`, total transfer jaringan hanya **2,1 KB**).

## Kompresi & Header Cache (40 aset HTML/JS/CSS pada `cold_unauth`)

- **Content-Encoding:** **Brotli (`br`) aktif pada 40/40 aset** (0 aset > 1 KB tanpa kompresi).
- **Cache-Control:**
  - `no-cache, must-revalidate, max-age=0`: **34 aset** (JS/CSS berversi `?v=...`!)
  - `no-store, no-cache, must-revalidate, max-age=0`: **4 aset** (HTML & API)
  - `public, max-age=604800, stale-while-revalidate=86400`: **2 aset** (`supabase-js.esm.js`)

## Masalah yang Ditemukan

1. **Aset `.js`/`.css` sudah memakai query versi `?v=20261124-hrga-workspace-22-438f779a15`, tetapi server tetap mengirim `no-cache, must-revalidate, max-age=0`**, menghambat browser HTTP cache langsung (harus revalidasi/menunggu SW).
2. **Double-fetch pada cold first visit:** Saat `sw.js` baru terpasang di background, file seperti `admin.js` dan `cache.js` terunduh **3×** dan 16 file lain terunduh **2×**.
3. **Sub-portal tidak memakai tag versi `pk-asset-version` / `pk-static-build`** (lihat R4-004).
