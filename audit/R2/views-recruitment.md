# R2-002 — Profiling Runtime Menu Rekrutmen & Core

- **Status:** `AUDITED-CONFIRMED` (cold + warm + CDP CPU profile)
- **Menu:** `invited`, `stage1`, `stage2`, `stage3`, `interview`, `tracking`, `print`, `recruitmentSettings`

| View | Cold Req | Cold KB | Net Span | Cold LT (jml) | Script | Layout (jml) | Recalc | Rows | HTML KB | Warm LT | Nodes | Heap MB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `stage1` | 10 | 384,0 | 1.584 ms | **1.593 ms** (×15) | 92 ms | **461 ms** (49) | 111 ms | 274 | **787,3** | 897 ms | 32.440 | 8,66 |
| `tracking` | 0 | 0,0 | 0 ms | **1.584 ms** (×21) | 118 ms | **598 ms** (24) | 124 ms | **710** | **854,4** | 677 ms | 45.547 | 9,40 |
| `stage2` | 1 | 274,6 | 924 ms | **1.308 ms** (×10) | 101 ms | **572 ms** (21) | 127 ms | 59 | **472,4** | 321 ms | 57.663 | 14,55 |
| `invited` | 13 | 177,1 | 1.341 ms | **835 ms** (×12) | 94 ms | **414 ms** (66) | 115 ms | **825** | **518,7** | 681 ms | 27.085 | 6,34 |
| `print` | 1 | 0,0 | 92 ms | **742 ms** (×7) | 32 ms | **301 ms** (14) | 30 ms | 59 | 34,8 | 246 ms | 60.557 | 9,56 |
| `stage3` | 1 | 41,2 | 574 ms | 227 ms (×3) | 36 ms | 56 ms (21) | 38 ms | 59 | 132,6 | 82 ms | 4.670 | 7,92 |
| `interview` | 0 | 0,0 | 0 ms | 0 ms | 8 ms | 5 ms (3) | 7 ms | 1 | 9,2 | 0 ms | 4.894 | 9,58 |
| `recruitmentSettings` | 5 | 2,0 | 555 ms | 0 ms | 14 ms | 12 ms (11) | 15 ms | 0 | 14,8 | 0 ms | 268.170 | 32,77 |

## Highlight CPU Profiler

- **`tracking`** (0 request!): **1.584 ms Long Task** (21 chunk!) dan **598 ms Layout**. CPU top: `parseExternalDateToIso` (`workspace-logic.js:318`, self **49,3 ms**, total **80,9 ms**), `normalizeIsoDateOnly` (`workspace-logic.js:1150`, total **85,7 ms**), `computeListSignature` (`admin.js:588`, self **45,0 ms**), dan `filterTrackingRowsByDateRange` (`workspace-logic.js:1724`, total **69,4 ms**).
- **`stage1` & `stage2`**: Dominan **HTML raksasa + GC + Layout thrashing** (`787,3 KB` / 49 layout di `stage1`, `472,4 KB` / **572 ms** layout di `stage2`). `stage2` CPU menunjukkan `programNativeMs: 1.741 ms`, `gcMs: 61 ms`, `processResponse` (`supabase-js.esm.js`) 56,6 ms, `computeListSignature` 48,2 ms.
- **`invited`**: **825 baris** di-render tanpa virtualisasi → **414 ms Layout (66 layout pass!)**. CPU top: `renderInvitedViewModule` (`admin-recruit-stages.js:1751`, total **155,6 ms**), `mergeCvScreeningsWithAuto` (62,5 ms), `buildAutoDailyCvScreenings` (53,6 ms), `buildInvitedCandidatesViewRows` (51,7 ms). Duplikasi `OPTIONS candidate_stage1_applications` (×2).
- **`print`**: Meskipun HTML hanya `34,8 KB`, layout memakan **301 ms** (14 pass) dan `renderPrintView` (`admin-print.js:422`) memakan **57,3 ms**.

## Kesimpulan

Di modul Rekrutmen, lambatnya BUKAN karena Supabase lambat saja, melainkan **merender ratusan baris ke HTML `472–854 KB` tanpa pagination/virtualisasi**, memicu **414–598 ms Layout & 15–21 Long Task** bahkan pada **0 network request** (`tracking`).
