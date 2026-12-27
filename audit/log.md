# Runtime Audit Log — HR&GA Workspace

- 2026-12-27 | R1-001 | Folder audit lama dihapus atas izin pengguna. Audit runtime baru diinisialisasi. Chromium headless-shell 1247 terdeteksi; server port 3000 `/healthz` OK (build `20261124-hrga-workspace-22`).

- `2026-12-27T13:20:17Z` — **Profiler run lengkap (`EXIT=0`)**: 297 request, 2,31 MB, seluruh 34 menu cold + 33 warm + leak 3× + rapid nav + warm reload + `/pa/` tersimpan di `audit/_data/runtime-raw.json` & `runtime-requests.json`.
- `2026-12-27T13:21:29Z` — **CDP CPU Profiler (`EXIT=0`)**: 14 view terberat diprofiling → menemukan akar masalah utama `buildAttendanceCodeAliasLookup` & `normalizeOpsSettings` uncached di loop serta split ES module graph (`bare` vs `?v=`).
- `2026-12-27T13:22:16Z` — **WebSocket v2 & Sub-portals probe (`EXIT=0`)**: konfirmasi live join `realtime:hrga-inv-recruit` (4 tabel) dan 5 sub-portal tanpa meta asset version.
- `2026-12-27T13:26:00Z` — **`R1-002` s/d `R6-003` selesai**: seluruh laporan fase `R1`–`R6`, `FULL_RUNTIME_AUDIT.md`, `VIEW_BENCHMARK_TABLE.md`, `NETWORK_AND_SUPABASE_REPORT.md`, `MEMORY_AND_LONG_TASK_REPORT.md`, dan `PROPOSED_SPEEDUP_PLAN.md` tertulis.
