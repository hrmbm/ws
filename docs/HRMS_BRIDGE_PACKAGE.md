# HRMS Delta Bridge Package

This package replaces the legacy `/callback` Cloud Relay with a direct `doPost` Google Apps Script bridge (`docs/hrms-sync-apps-script.gs`). Auto-relay is currently **disabled** (`HRMS_AUTO_RELAY_ENABLED = false`) until this script is deployed in HRMS.

## 1. Script Properties (Google Apps Script)

| Property | Default | Description |
| --- | --- | --- |
| `BRIDGE_SECRET` | _(recommended)_ | Shared secret verified on every `doPost` call |
| `SHEET_EMPLOYEES` | `Employees` | Target tab for Employee Directory |
| `SHEET_LEAVES` | `Cuti` | Target tab for Annual Leave (includes `PC COUNT`, `PC DATES`, `TAKEN ENTRIES JSON`) |
| `SHEET_ATTENDANCE` | `Absensi` | Target tab for Daily Attendance Conclusion monthly recaps |
| `SHEET_BRIDGE_LOG` | `BridgeLog` | Append-only bridge audit log |

Deploy as **Web app** (`Execute as: Me`, `Who has access: Anyone`).

## 2. Workspace Tables Connected to HRMS

| Module | Workspace Table (Supabase) | Match Key | Bridge Sheet | Delta Action |
| --- | --- | --- | --- | --- |
| Employee Directory | `employees` | `employee_no` (`NIK`) | `Employees` | `bridge_push_employees_delta` |
| Annual Leave | `employee_leave_balances` + `staff_attendance_reviews` (`final_code = 'PC'`) | `employee_no` (`NIK`) | `Cuti` | `bridge_push_leaves_delta` |
| Daily Attendance Conclusion | `staff_attendance_monthly_recaps` + `staff_attendance_reviews` | `NIK\|BULAN\|TAHUN` | `Absensi` | `bridge_push_attendance_delta` |

## 3. Delta Payload Contracts

### A. Employee Directory (`bridge_push_employees_delta`)
Send only created, updated, inactivated, or reactivated rows:
```json
{
  "action": "bridge_push_employees_delta",
  "bridgeSecret": "<secret>",
  "items": [
    {
      "op": "update",
      "nik": "ST 130116",
      "changes": [{ "header": "PLANT", "from": "MITRA", "to": "REHOLZ" }]
    },
    {
      "op": "inactivate",
      "nik": "ST 130200",
      "inactivated_date": "2026-11-15",
      "inactivation_reason": "Resign",
      "inactivation_remarks": "Moved"
    },
    {
      "op": "reactivate",
      "nik": "ST 130200",
      "employment_status": "KONTRAK",
      "contract_start_date": "2026-12-01",
      "remarks": "Rehired"
    }
  ]
}
```

### B. Annual Leave (`bridge_push_leaves_delta`)
Always preserves **both** `CT` and `PC` (`pcCount`, `pcDates`, `takenEntries`):
```json
{
  "action": "bridge_push_leaves_delta",
  "bridgeSecret": "<secret>",
  "entries": [
    {
      "nik": "ST 130116",
      "nama": "BUDI",
      "plant": "PT Mitra Binamandiri Makmur",
      "tanggalMasuk": "05-11-2020",
      "bulanMasuk": "November",
      "jumlahCuti": 12,
      "cutiBerjalan": 4,
      "cutiBisaDiambil": 8,
      "ct1": "2026-11-10",
      "ct2": "",
      "ct3": "",
      "ct4": "",
      "ct5": "",
      "ct6": "",
      "pcCount": 1,
      "pcDates": ["2026-11-18"],
      "takenEntries": [
        { "date": "2026-11-10", "source": "CT", "reason": "Cuti Tahunan (CT)" },
        { "date": "2026-11-18", "source": "PC", "reason": "Potong Cuti (PC)" }
      ],
      "sisaCuti": 6,
      "terbitCutiBaru": "05/11/27",
      "periodeCuti": "2026 - 2027"
    }
  ]
}
```

### C. Daily Attendance Conclusion (`bridge_push_attendance_delta`)
Send only rows whose counts changed in the active period:
```json
{
  "action": "bridge_push_attendance_delta",
  "bridgeSecret": "<secret>",
  "bulan": "DESEMBER",
  "tahun": "2026",
  "entries": [
    {
      "nik": "ST 130116",
      "nama": "BUDI",
      "departement": "PRODUCTION",
      "s": 1,
      "i": 0,
      "a": 0,
      "t": 2,
      "pa": 0,
      "ct": 1,
      "pc": 1,
      "l": 0,
      "ds": 0,
      "keterangan": ""
    }
  ]
}
```

## 4. Background Delta Sync Flow (when enabled)

1. Mutation occurs in Workspace (`employees`, `employee_leave_balances`, or `staff_attendance_reviews`).
2. Local DB save succeeds first (Supabase remains source of truth).
3. Only the changed row(s)/field(s) are queued to the server endpoint (never the full table).
4. Server POSTs the delta JSON directly to the deployed GS Web App `doPost` URL with `BRIDGE_SECRET`.
5. `LockService` serializes writes per batch and logs result to `BridgeLog`.
