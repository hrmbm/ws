# R3-001 — Breakdown Seluruh Request Supabase (Primary + ReHolz)

- **Status:** `AUDITED-CONFIRMED` (seluruh 297 request runtime dicatat, total 2,31 MB termasuk aset)
- **Catatan Keamanan:** Semua `apikey`, token JWT, query `key=`, dan PII **diredaksi**.

## Top Endpoint Supabase Berdasarkan Total Waktu (Kumulatif)

| Project | Jenis | Endpoint (diredaksi) | Jml | Total ms | Avg ms | Max ms | Ukuran | Status |
|---|---|---|---:|---:|---:|---:|---:|---|
| Primary | REST | `GET /rest/v1/portal_settings` | **22** | **7.804** | 355 | — | 39,6 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/list_ops_domain_bundle` | 4 | **3.939** | 985 | **1.694** | **600,5 KB** | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_staff_attendance_computed_rpc` | 3 | **3.229** | 1.076 | **1.545** | 29,5 KB | 200 |
| Primary | Edge Fn | `POST /functions/v1/admin-login` | 1 | **3.145** | **3.145** | **3.145** | 1,3 KB | 200 |
| Primary | REST | `GET /rest/v1/candidate_stage1_applications` | 4 | **2.776** | 694 | 1.198 | **473,8 KB** | 200 |
| Primary | RPC | `POST /rest/v1/rpc/list_applicants_lean` | 3 | **2.436** | 812 | 938 | **350,9 KB** | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_pa_workspace_bundle_rpc` | 1 | **2.337** | **2.337** | **2.337** | **137,6 KB** | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_staff_meal_report_rpc` | 2 | **2.329** | 1.165 | **1.870** | 28,2 KB | 200 |
| ReHolz | RPC | `POST /rest/v1/rpc/hr_get_leave_list_v2` | 2 | **1.838** | 919 | 1.286 | 4,9 KB | 200 |
| ReHolz | RPC | `POST /rest/v1/rpc/hr_get_attendance_monitoring` | 2 | **1.644** | 822 | 1.370 | 123,4 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_employee_assistance_bundle_rpc` | 1 | **1.444** | 1.444 | 1.444 | 9,3 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_my_admin_profile` | 3 | **1.375** | 458 | 652 | 2,7 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_ops_watermarks_rpc` | 3 | **1.285** | 428 | 754 | 6,5 KB | 200 |
| ReHolz | RPC | `POST /rest/v1/rpc/login_pin` | 1 | **1.214** | 1.214 | 1.214 | 1,1 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/get_workspace_dashboard_bundle` | 2 | 977 | 489 | 742 | 2,2 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/is_portal_admin` | 2 | 881 | 441 | 618 | 1,5 KB | 200 |
| Primary | REST | `GET /rest/v1/staff_attendance_monthly_recaps` | 2 | 870 | 435 | 484 | 48,4 KB | 200 |
| Primary | Edge Fn | `OPTIONS /functions/v1/admin-login` | 3 | 831 | 277 | 386 | 0,4 KB | 200 |
| Primary | REST | `GET /rest/v1/employees` | 2 | 698 | 349 | 390 | 36,2 KB | 200 |
| Primary | REST | `GET /rest/v1/performance_appraisals` | 1 | 610 | 610 | 610 | 21,4 KB | 200 |
| Primary | Auth | `GET /auth/v1/user` | 1 | 549 | 549 | 549 | 1,1 KB | 200 |
| Primary | REST | `GET /rest/v1/print_templates` | 2 | 483 | 242 | 262 | 2,4 KB | 200 |
| Primary | REST | `GET /rest/v1/employee_assistance_records` | 2 | 466 | 233 | 250 | 2,6 KB | 200 |
| ReHolz | RPC | `POST /rest/v1/rpc/hr_get_employee_directory` | 1 | 461 | 461 | 461 | 10,5 KB | 200 |
| ReHolz | RPC | `POST /rest/v1/rpc/hr_get_pending_approval_tracking` | 1 | 451 | 451 | 451 | 1,4 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/list_portal_users` | 2 | 438 | 219 | 232 | 2,2 KB | 200 |
| ReHolz | RPC | `OPTIONS /rest/v1/rpc/login_pin` | 1 | 350 | 350 | 350 | 0,0 KB | 200 |
| Primary | RPC | `POST /rest/v1/rpc/log_workspace_activity_rpc` | 1 | 279 | 279 | 279 | 0,9 KB | 200 |
| Primary | REST | `GET /rest/v1/attendance_raw_events` | 1 | 256 | 256 | 256 | 0,8 KB | 200 |
| Primary | REST | `GET /rest/v1/invited_candidates` | 1 | 218 | 218 | 218 | 2,7 KB | 200 |

*(Catatan: `qfnlnaaamgbdfpapalvc.supabase.co` adalah backend Supabase **kedua** milik ReHolz yang dipanggil langsung dari browser setelah login Admin; lihat R5-004 untuk catatan keamanan terkait.)*

## Pengamatan Kunci

- **0 request gagal pada Supabase** (semua status `200`).
- **Latensi baseline per request ~250–600 ms** + overhead **CORS `OPTIONS` preflight ~200–386 ms** untuk setiap endpoint lintas origin.
- **Tiga payload terbesar:** `list_ops_domain_bundle` (**600,5 KB**), `candidate_stage1_applications` (**473,8 KB**), dan `list_applicants_lean` (**350,9 KB**).
- **Endpoint paling mahal untuk 1 klik:** `admin-login` (**3.145 ms**), `get_pa_workspace_bundle_rpc` (**2.337 ms**), `get_staff_meal_report_rpc` (**1.870 ms**), dan `list_ops_domain_bundle` (**1.694 ms**).
