# R3-004 — Audit Runtime WebSocket Realtime Supabase

- **Status:** `AUDITED-CONFIRMED` (probe khusus decoder frame array Phoenix v2.0.0)
- **URL:** `wss://osjikdsebniwnzancsjl.supabase.co/realtime/v1/websocket?apikey=[REDACTED]&vsn=2.0.0`

## Hasil Pengamatan Live

| Metrik | Nilai Runtime |
|---|---|
| Status koneksi | `open` (sebelum & sesudah reload), `errors: 0`, `closeCode: null` |
| Waktu buka pertama | `5.824 ms` (setelah bootstrap) |
| Waktu buka pasca reload | `296 ms` |
| Frame terkirim / diterima (sesi penuh 34 menu) | **96 sent / 187 recv** |
| Topic yang di-join | **`realtime:hrga-inv-recruit`** (1 channel) |
| Status `phx_reply` | **`ok`** (`reason: ""`, `postgresChangesCount: 4`) |
| Tabel yang didaftarkan di `phx_join` | `*:public.applicants`, `*:public.lead_pool`, `*:public.interviews`, `*:public.cv_screenings` |

## Temuan & Catatan Penting

1. **Decoder awal (`runtime-profile.mjs`) gagal membaca `topics` karena Supabase Realtime v2 memakai format array Phoenix (`[join_ref, ref, topic, event, payload]`), bukan JSON object.** Probe lanjutan (`probe-ws-subportals.mjs`) berhasil memverifikasi join aktual di atas.
2. **Hanya 1 channel (`realtime:hrga-inv-recruit`) yang aktif.** Tidak ada subscription aktif untuk tabel-tabel Ops (`employees`, `attendance_*`, `stationery_*`, `driver_*`, `performance_appraisals`).
3. **Verifikasi nama tabel:** Server Realtime mengembalikan `phx_reply: ok` untuk 4 tabel (`applicants`, `lead_pool`, `interviews`, `cv_screenings`). Namun **tidak ada event `postgres_changes` yang diterima selama sesi read-only**. Perlu verifikasi di dashboard Supabase Replication apakah `lead_pool` & `interviews` benar-benar ada di publication (Supabase Realtime sering membalas `ok` meski tabel tidak ter-publish dan hanya diam tanpa mengirim event).
4. **Dampak performa:** WebSocket tidak menyebabkan error atau CPU freeze (96 frame heartbeat/control dalam ~2,5 menit adalah normal). Namun **tidak adanya live sync untuk modul Ops mendorong aplikasi bergantung pada polling watermark (`get_ops_watermarks_rpc`, 3×) & refetch berulang `portal_settings` (22×)**.
