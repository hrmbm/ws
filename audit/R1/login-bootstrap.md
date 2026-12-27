# R1-003 — Login Admin Nyata & Bootstrap Dashboard

- **Status:** `AUDITED-CONFIRMED` (runtime Playwright + CDP terhadap Supabase live, **read-only**)
- **Akun:** Admin (kredensial/PIN **diredaksi**, tidak disimpan di laporan mana pun)
- **Tanggal:** 2026-12-27

## Ringkasan Metrik Utama

| Metrik | Nilai Runtime | Keterangan |
|---|---:|---|
| Time to Shell (`#login-view` hilang + `#admin-nav` siap) | **4.723 ms** | Hampir 5 detik hanya untuk masuk dashboard |
| Total wall time (termasuk network settle 1.800 ms) | **7.293 ms** | |
| Total Request | **46** | Edge Fn: 4, Auth: 2, RPC: 13, REST: 6, Img: 7, JS: 13, Other: 1 |
| Total Encoded Bytes | **70,3 KB** | Bandwidth kecil; **latensi round-trip jaringan & serial waterfall** adalah penyebab utama |
| HTTP 404 | **7** | `interior-atelier-banner.webp` + 6 file `dash_*.webp` |
| Long Task (≥50 ms) | **0** | Didominasi waktu tunggu jaringan (bukan CPU freeze) |
| Script / Layout / RecalcStyle | **29 ms / 108 ms / 44 ms** | 51 layout, 82 recalc |
| Heap / DOM Nodes / Listeners | **5,72 MB / 1.907 / 180** | |

## Request Paling Lambat saat Login & Bootstrap

| Jenis | Status | Durasi | Ukuran | Endpoint (diredaksi) |
|---|---|---:|---:|---|
| `edge_fn` | 200 | **3.145 ms** | 1,3 KB | `POST /functions/v1/admin-login` |
| `supabase_rpc` | 200 | **742 ms** | 1,1 KB | `POST /rest/v1/rpc/get_workspace_dashboard_bundle` |
| `supabase_auth` | 200 | **549 ms** | 1,1 KB | `GET /auth/v1/user` |
| `supabase_rest` | 200 | **539 ms** | 1,1 KB | `GET /rest/v1/portal_settings?select=value&key=[REDACTED]` |
| `supabase_rpc` | 200 | **498 ms** | 0,9 KB | `POST /rest/v1/rpc/get_my_admin_profile` |
| `edge_fn` | 200 | **386 ms** | 0,4 KB | `OPTIONS /functions/v1/admin-login` |

## Duplikasi Request Intra-Phase

- `OPTIONS /functions/v1/admin-login` — **3×** (831 ms total)
- `GET /rest/v1/portal_settings` — **3×** + `OPTIONS` **3×**
- `POST /rest/v1/rpc/get_workspace_dashboard_bundle` — **2×**
- `GET /assets/js/ops-settings-logic.js` — **2×** (indikasi awal split ES module graph: versi bare vs `?v=...`)

## 7 File Gambar Dashboard 404

Semua card dashboard meminta `.webp` yang tidak tersedia di `assets/img/` (`assets/js/admin.js:2130, 2163`):
- `interior-atelier-banner.webp`
- `dash_recruitment_grads_1795673203042.webp`
- `dash_pkwt_contracts_1795673205288.webp`
- `dash_staff_bright_1795673204438.webp`
- `dash_drivers_bus_park_1795673204702.webp`
- `dash_vehicle_supercar_1795673204825.webp`
- `dash_atk_stationery_1795673206455.webp`

## Akar Masalah Terukur

67% dari `timeToShellMs` (4.723 ms) dihabiskan oleh **`POST /functions/v1/admin-login` (3.145 ms)** + preflight OPTIONS (386 ms), disusul waterfall serial `get_my_admin_profile` → `get_workspace_dashboard_bundle` (2×) → `portal_settings` (3×).
