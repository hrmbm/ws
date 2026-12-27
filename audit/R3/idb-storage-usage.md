# R3-003 — Ukuran & Metadata IndexedDB & `localStorage` Runtime

- **Status:** `AUDITED-CONFIRMED` (snapshot pasca menjelajah seluruh 34 menu)
- **Catatan:** Nilai token auth / isi data pribadi **tidak dibaca/disimpan**; hanya ukuran byte & metadata kunci.

## `localStorage` (Total: 7.614 byte / ~7,4 KB)

| Ukuran (B) | Kunci |
|---:|---|
| 4.040 | `sb-osjikdsebniwnzancsjl-auth-token (auth)` |
| 1.522 | `hrga_demo_user_menu_perms_v1` |
| 728 | `hrga_contract_settings_v1` |
| 430 | `hrga_ops_dash_summary_v2` |
| 422 | `hrga_demo_user_pa_scopes_v1` |
| 318 | `hrga_session_profile_v1` |
| 74 | `portal-karir-static-build` |
| 74 | `hrga-deployed-asset-version` |
| 4 | `hrga_contract_templates_v1` |
| 2 | `hrga_ops_warm_v1` |

`localStorage` sangat sehat (~7,4 KB, jauh dari batas 5 MB).

## IndexedDB (`hrga-workspace-cache-db` v1)

- **Jumlah entry `kv`:** **66**
- **Total ukuran serialisasi JSON:** **6.971,6 KB (~6,81 MB)**

### Top 15 Entry Terbesar di `kv`

| Ukuran | Rev | Posted | Key |
|---:|---:|---|---|
| **1.541,6 KB** | 3 | false | `ops_part::raw_events::2026-12` |
| **935,6 KB** | 2 | false | `swr_pa_bundle::live\|2026` |
| **656,0 KB** | - | false | `ws_v2_stage1` |
| **605,9 KB** | 1 | true | `swr_drv_payroll::live\|2026-12\|P1\|vtr6hl-4ybty1` |
| **389,8 KB** | 1 | false | `swr_drv_payroll::live\|2026-12\|P2\|vtr6hl-4ybty1` |
| 273,8 KB | 2 | false | `swr_reholz::win::2026-12-06\|2027-01-05\|SFRD2345\|7ded1f04` |
| 259,8 KB | 3 | false | `ops_part::attendance_meta` |
| 212,8 KB | 3 | false | `swr_staff_meal::2026-12-18\|\|ALL` |
| 137,5 KB | 3 | false | `swr_staff_comp::2026-12-06\|2027-01-05\|ALL\|report` |
| 132,3 KB | - | false | `ws_v2_applicants` |
| 122,8 KB | - | false | `ws_v2_employees` |
| 114,0 KB | 3 | false | `swr_staff_meal::2026-12-27\|\|ALL` |
| 104,9 KB | 3 | false | `ops_part::stationery_moves::2026-11` |
| 100,0 KB | 3 | false | `swr_staff_comp::2026-12-27\|2026-12-27\|ALL\|manage` |
| 73,7 KB | 3 | false | `ops_part::stationery_moves::2026-10` |

*(Plus banyak entri `swr_reholz::day::...` ~58–61 KB per hari!)*

## Analisis Dampak Performa & Risiko

1. **Deserialisasi/serialization IDB terlihat di CPU profiler:** `req.onsuccess @ cache.js:292` memakan **40,8 ms** di `stage2`, **36,4 ms** di `driverChecksheetReport`, **19,8 ms** di `contracts`, dan **12,4 ms** di `stage1`.
2. **Skema `kv` mencampur cache epemeral (`ws_v2_*`, `swr_*`, `ops_part::*`) dalam satu object store dengan outbox antrean sinkronisasi (`ops_outbox_queue_v1`)** — berisiko kehilangan mutasi tertunda saat pembersihan cache (`cache.js:361-378`, `admin.js:4080`).
3. **Pertumbuhan tak terbatas `swr_reholz::day::...` (~60 KB/hari):** jika pengguna menjelajahi rentang bulan lama, `kv` akan cepat membengkak puluhan MB.
4. **Build version sama pada semua 66 entry** (`20261124-hrga-workspace-22-438f779a15`), menandakan cache aktif & dipakai — tetapi tidak mencegah freeze CPU saat warm view switching (lihat R2-007).
