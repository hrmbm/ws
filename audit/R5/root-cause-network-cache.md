# R5-003 — Korelasi Duplikasi Request, Cache/IDB & Realtime ke Kode

- **Status:** `AUDITED-CONFIRMED`

| # | Bukti Runtime | Lokasi Kode | Akar Masalah |
|---|---|---|---|
| 1 | `GET /rest/v1/portal_settings` **22×** across 9 fase (`7.804 ms`), **4×** dalam 1 klik `contracts`, **5×** dalam 1 `warm_reload` | Pemanggilan tersebar di `admin.js`, `ops-core.js`, `pa-logic.js`, dll. | Tidak ada single shared in-flight + TTL memory cache terpusat untuk `portal_settings` per sesi (ditambah split ESM module graph yang memecah cache antar `?v=` vs bare). |
| 2 | `IDB kv`: **66 entry / 6,81 MB**, `req.onsuccess` memakan **12–41 ms** per view | `assets/js/cache.js:80-99, 292, 361-378` | Semua cache epemeral (`ws_v2_*`, `swr_*`, `ops_part::*`) + `ops_outbox_queue_v1` dicampur dalam satu object store `kv`; `clearAllWorkspaceCache()` & logout berisiko menghapus outbox. |
| 3 | `swr_reholz::day::...` ~58–61 KB/hari menumpuk di IDB | `assets/js/reholz-sync.js:30-41, 557-568, 1065-1086` | 6 `Map` memori tanpa eviction (LRU), tidak ada epoch pembatalan pada `invalidateReholzSyncCache()`, dan 365-day empty day cold-immutable. |
| 4 | `data-store.js`: warm pass masih memicu **1–3 request** di `userManagement`, `mealAllowanceReport`, `recruitmentSettings`, `contractSettings` | `assets/js/data-store.js:245-248, 446-466` | Global `epoch` bump saat invalidasi parsial, FIFO alih-alih LRU, `idbWriter` tidak di-drop saat `invalidate(predicate)`. |
| 5 | WebSocket hanya join `realtime:hrga-inv-recruit` (0 subscription Ops; 0 event diterima pada 4 tabel `applicants`, `lead_pool`, `interviews`, `cv_screenings`) | `assets/js/realtime.js:35-44` | 6 nama tabel di `realtime.js` perlu diverifikasi terhadap publication Postgres aktual (tidak adanya error `phx_reply` tidak menjamin tabel ter-publish). |
| 6 | Warm `performanceAppraisal` (2.215 ms), `driverChecksheetReport` (1.099 ms), `attendanceReport` (1.583 ms) tetap lambat meski 0 request | `assets/js/views/ops-core.js`, `assets/js/driver-reports.js` | Cache hanya menyimpan payload mentah RPC, **tidak** menyimpan hasil komputasi terhidrasi & tidak melewati re-normalisasi settings/kode. |
