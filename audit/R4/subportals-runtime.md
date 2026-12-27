# R4-004 — Profiling Runtime Sub-Portal `/pa/` & Halaman Publik

- **Status:** `AUDITED-CONFIRMED` (probe runtime `/pa/`, `/apply/`, `/form/`, `/disc/`, `/reholz/apply/`)

## Ringkasan Pengukuran Sub-Portal

| Rute | HTTP | Wall ms (incl. 1.2s wait) | DCL | Load | Req | Transfer KB | `pk-asset-version` | `pk-static-build` | Scripts ber-`?v=` |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| `/pa/` (sesi auth) | 200 | 1.422 ms *(cold auth probe: **4.448 ms**)* | 205 ms | 205 ms | 37 *(51 cold)* | 0,0 *(103,2 KB cold)* | **(kosong)** | **(kosong)** | 1 / 1 |
| `/apply/` | 200 | 1.276 ms | 46 ms | 57 ms | 19 | 0,8 | **(kosong)** | **(kosong)** | 0 / 0 |
| `/form/` | 200 | 1.296 ms | 61 ms | 83 ms | 19 | 0,4 | **(kosong)** | **(kosong)** | 0 / 0 |
| `/disc/` | 200 | 1.300 ms | 84 ms | 84 ms | 15 | 0,4 | **(kosong)** | **(kosong)** | 1 / 1 |
| `/reholz/apply/` | 200 | 1.268 ms | 40 ms | 55 ms | 20 | 0,8 | **(kosong)** | **(kosong)** | 0 / 0 |

## Detail `/pa/` (Portal Penilaian Kinerja — Sesi Auth Penuh)

- **Wall time:** **4.448 ms** | **51 request** | **103,2 KB** | **3 Long Task (958 ms, max 349 ms)**.
- **Request paling lambat:**
  - `POST /rest/v1/rpc/get_staff_attendance_computed_rpc`: **1.545 ms** (10,6 KB)
  - `GET /rest/v1/performance_appraisals`: **610 ms** (21,9 KB)
  - `GET /rest/v1/staff_attendance_monthly_recaps` (offset 0): **484 ms** (26,1 KB)
  - `GET /rest/v1/staff_attendance_monthly_recaps` (offset 1000): **386 ms** (23,5 KB)
  - `GET /rest/v1/employees`: **308 ms** (10,5 KB)
- **Duplikasi di `/pa/`:**
  - `GET/OPTIONS /rest/v1/portal_settings` (**×3**)
  - `GET/OPTIONS /rest/v1/staff_attendance_monthly_recaps` (**×2** — karena paginasi offset 0 & 1000)
  - `GET /assets/js/workspace-logic.js` (**×2**) & `GET /assets/js/ops-settings-logic.js` (**×2**) — **split ES module graph**!

## Masalah Versi Aset

Semua 5 sub-portal (`/pa/`, `/apply/`, `/form/`, `/disc/`, `/reholz/apply/`) memiliki tag `<meta name="pk-asset-version">` dan `<meta name="pk-static-build">` **kosong**, sejalan dengan temuan bahwa `scripts/stamp-version.mjs:66-107` tidak men-stamp sub-portal.
