# R3-002 — Deteksi Request Duplikat & Redundan saat Runtime

- **Status:** `AUDITED-CONFIRMED` (41 pola duplikasi intra-phase terdeteksi otomatis)

## Top Duplikasi Intra-Phase (Dalam 1 Aksi Navigasi/Load)

| Jumlah | Fase | Request |
|---:|---|---|
| **×5** | `warm_reload` | `GET /rest/v1/portal_settings` |
| **×4** | `view_cold:contracts` | `GET /rest/v1/portal_settings` + **×4 `OPTIONS`** |
| **×3** | `cold_unauth` | `GET /assets/js/admin.js`, `GET /assets/js/cache.js` |
| **×3** | `login_bootstrap` | `OPTIONS /functions/v1/admin-login`, `GET /rest/v1/portal_settings`, `OPTIONS /rest/v1/portal_settings` |
| **×3** | `subportal_pa` | `GET /rest/v1/portal_settings`, `OPTIONS /rest/v1/portal_settings` |
| **×2** | `cold_unauth` | 16 file statis (`app.css`, `mitra-theme.css`, `workspace.css`, `supabase.js`, `supabase-js.esm.js`, `config.js`, `common.js`, `demo-adapter.js`, `realtime.js`, `data-store.js`, `workspace-logic.js`, `contract-logic.js`, `vacancy-logic.js`, `form-schema.js`, `hris-renderer.js`, `disc-engine.js`, `/api/version`) |
| **×2** | `login_bootstrap` | `POST /rest/v1/rpc/get_workspace_dashboard_bundle`, `GET /assets/js/ops-settings-logic.js` |
| **×2** | `view_cold:invited` | `OPTIONS /rest/v1/candidate_stage1_applications` |
| **×2** | `subportal_pa` | `GET /assets/js/workspace-logic.js`, `GET /assets/js/ops-settings-logic.js`, `GET/OPTIONS /rest/v1/staff_attendance_monthly_recaps` |

## Duplikasi Lintas Fase (Cross-Phase)

| Jumlah | Fase Berbeda | Total ms | Total KB | Endpoint |
|---:|---:|---:|---:|---|
| **×22** | 9 fase | **7.804 ms** | 39,6 KB | `GET /rest/v1/portal_settings` |
| **×13** | 6 fase | 212 ms | 0,0 KB | `OPTIONS /rest/v1/portal_settings` |
| **×4** | 4 fase | 3.939 ms | 600,5 KB | `POST /rest/v1/rpc/list_ops_domain_bundle` |
| **×4** | 2 fase | 2.776 ms | 473,8 KB | `GET /rest/v1/candidate_stage1_applications` |
| **×3** | 3 fase | 3.229 ms | 29,5 KB | `POST /rest/v1/rpc/get_staff_attendance_computed_rpc` |
| **×3** | 3 fase | 2.436 ms | 350,9 KB | `POST /rest/v1/rpc/list_applicants_lean` |
| **×3** | 3 fase | 1.375 ms | 2,7 KB | `POST /rest/v1/rpc/get_my_admin_profile` |
| **×3** | 3 fase | 1.285 ms | 6,5 KB | `POST /rest/v1/rpc/get_ops_watermarks_rpc` |

## Dampak Nyata

- **`portal_settings` saja memakan 7,8 detik waktu kumulatif** untuk data total **39,6 KB** karena tidak ada in-flight deduplication/caching global per sesi untuk kunci pengaturan portal.
- **Split ES module graph (`?v=` vs bare import)** memaksa browser mengunduh & mengeksekusi ulang `ops-settings-logic.js` dan `workspace-logic.js` **2×** pada bootstrap dan `/pa/`!
- **Service Worker install** menggandakan unduhan 18 aset statis saat first-time load.
