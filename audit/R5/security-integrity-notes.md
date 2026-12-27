# R5-004 — Catatan Keamanan & Integritas Terkait yang Teramati Saat Runtime

- **Status:** `AUDITED-CONFIRMED` (read-only observation; **tidak ada eksploitasi atau modifikasi data produksi**)
- **Redaksi:** Seluruh API key, JWT, PIN, cookie, dan data pribadi karyawan diredaksi.

## 1. Koneksi Langsung Browser ke Backend Supabase Kedua (ReHolz)

- Saat membuka menu Absensi (`attendanceStaffManagement`, `attendanceReport`, `attendanceStaffLeave`), browser menembak **langsung** ke project Supabase eksternal kedua (`qfnlnaaamgbdfpapalvc.supabase.co`):
  - `POST /rest/v1/rpc/login_pin` (1×, 1.214 ms)
  - `POST /rest/v1/rpc/hr_get_leave_list_v2` (2×, 1.838 ms)
  - `POST /rest/v1/rpc/hr_get_attendance_monitoring` (2×, 1.644 ms)
  - `POST /rest/v1/rpc/hr_get_employee_directory` (1×, 461 ms)
  - `POST /rest/v1/rpc/hr_get_pending_approval_tracking` (1×, 451 ms)
- **Catatan:** Dari sisi arsitektur & performa, panggilan lintas backend ini menambah CORS preflight + latensi 0,5–1,4 detik langsung dari browser. Dari sisi keamanan, pastikan hak akses RPC ReHolz memakai least-privilege dan token sesi tidak disimpan di log/URL.

## 2. Temuan Kode Keamanan yang Masih Berlaku (Dari Inspeksi Sebelumnya)

- `supabase/functions/hrms-proxy/index.ts:813-816`: parameter `body.webAppUrl` berpotensi menjadi credential relay override jika tidak divalidasi allowlist host ketat.
- `server.js:1213-1411, 1966-2068`: endpoint `/api/hrms/*` belum memverifikasi JWT Supabase pada layer Express.
- `server.js:2328`: limit body JSON `250mb` berisiko DoS memori pada proses Node.js; `server.js:210,220,282-283` menggunakan kompresi gzip/brotli sinkron.
- `assets/js/cache.js:361-378` & `assets/js/admin.js:4080`: `ops_outbox_queue_v1` tersimpan di store `kv` yang sama dengan cache epemeral dan ikut terhapus saat logout / clear cache → **risiko kehilangan data mutasi offline/tertunda**.
- `assets/js/admin.js:150-235`: 19 lazy loader me-memoize Promise yang rejected (jika sekali gagal jaringan, menu tersebut terkunci error sampai reload penuh).

## 3. Verifikasi Kebersihan Audit

- **0 request mutasi (POST write / PATCH / DELETE)** dijalankan terhadap tabel data produksi; hanya login autentikasi & pembacaan (`GET` / read RPC) selama profiling.
- **0 nilai PIN, JWT, API key, atau PII** ditulis di laporan `audit/`.
