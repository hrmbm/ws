# Laporan Network, Supabase, Storage & Service Worker

- **Total sesi (cold → login → 33 cold → 33 warm → leak 3× → rapid nav → warm reload → `/pa/`):** **297 request**, **2,31 MB encoded**
- **0 page errors**, **0 Supabase HTTP error**, **10 HTTP 404** (semuanya aset `.webp` yang tidak ada!)

## 1. Sumber Lambat Jaringan

- **`POST /functions/v1/admin-login`:** **3.145 ms** + `OPTIONS` **×3 (831 ms)** = ~4 detik hanya untuk login!
- **`GET /rest/v1/portal_settings`:** **22× across 9 fase = 7.804 ms kumulatif** (data hanya 39,6 KB!).
- **`POST /rest/v1/rpc/list_ops_domain_bundle`:** 4× = **3.939 ms** / **600,5 KB**.
- **`POST /rest/v1/rpc/get_staff_attendance_computed_rpc`:** 3× = **3.229 ms** (max 1.545 ms).
- **`GET /rest/v1/candidate_stage1_applications`:** 4× = **2.776 ms** / **473,8 KB**.
- **`POST /rest/v1/rpc/list_applicants_lean`:** 3× = **2.436 ms** / **350,9 KB**.
- **`POST /rest/v1/rpc/get_pa_workspace_bundle_rpc`:** 1× = **2.337 ms** / **137,6 KB**.
- **`POST /rest/v1/rpc/get_staff_meal_report_rpc`:** 2× = **2.329 ms** (max 1.870 ms).
- **Backend kedua ReHolz (`qfnlnaaamgbdfpapalvc.supabase.co`):** `hr_get_leave_list_v2` (1.838 ms), `hr_get_attendance_monitoring` (1.644 ms, 123 KB), `login_pin` (1.214 ms), `hr_get_employee_directory` (461 ms), `hr_get_pending_approval_tracking` (451 ms).

## 2. Aset Statis, SW & Header Cache

- **Brotli (`br`) aktif pada 40/40 aset HTML/JS/CSS** (sangat baik).
- **Warm reload sangat hemat bandwidth:** SW melayani **33/33** aset statis (**2,1 KB** jaringan).
- **Kekurangan:**
  - **Double-fetch 2×–3× saat cold load** akibat instalasi `sw.js` paralel (`admin.js` ×3, `cache.js` ×3, 16 file lain ×2).
  - **34/40 aset ber-`?v=...` memakai `Cache-Control: no-cache, must-revalidate, max-age=0`** alih-alih `immutable`.
  - **Split ES module graph:** `ops-settings-logic.js` & `workspace-logic.js` diunduh **2×** (bare vs `?v=...`).
  - **10 HTTP 404** untuk `.webp` (`login-architecture.webp`, `interior-atelier-banner.webp`, 6× `dash_*.webp`).
  - Cache API SW hanya menyimpan **4 entry** sementara `/healthz` menyebut `cachedAssets: 93`.

## 3. Penyimpanan Lokal & Realtime

- **`localStorage`:** 7,4 KB (10 key) — sehat.
- **IndexedDB `hrga-workspace-cache-db`:** **66 entry = 6,81 MB** (terbesar: `ops_part::raw_events::2026-12` **1,54 MB**, `swr_pa_bundle::live|2026` **936 KB**, `ws_v2_stage1` **656 KB**). Perlu pisahkan store `outbox` dari cache epemeral dan batasi pertumbuhan `swr_reholz::day::*` (~60 KB/hari).
- **WebSocket Realtime:** Terhubung normal (`open`, 0 error, 96 sent / 187 recv), join **`realtime:hrga-inv-recruit`** (`status: "ok"`, 4 tabel: `applicants`, `lead_pool`, `interviews`, `cv_screenings`), **0 subscription Ops**, **0 event diterima** selama sesi.
