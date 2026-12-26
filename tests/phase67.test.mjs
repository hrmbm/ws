import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  normalizeMonthlyRecapRow,
  aggregateOneYearAttendanceForEmployee,
  calculateDisciplineScore
} from '../assets/js/pa-logic.js';
import {
  hydrateStaffComputedRpcPayload,
  loadMonthlyAttendanceRecaps,
  pullAndSaveMonthlyRecapsFromHrms,
  loadPaWorkspaceBundle,
  safeRpcCall,
  withTimeoutRace,
  invalidatePaWorkspaceCaches
} from '../assets/js/views/ops-core.js';
import {
  fetchReholzLiveAttendanceBundle,
  invalidateReholzSyncCache
} from '../assets/js/reholz-sync.js';
import {
  CONCLUSION_PDF_CODES,
  normalizeRecapRowTwelveCodes,
  buildConclusionReportDataset,
  buildConclusionReportPdfHtml
} from '../assets/js/views/ops-staff-views.js';

function createMockRecapsSupabase({ slimFailsWithColumnError = false, rows = [], portalFallbackRows = null, rpcResponder = null } = {}) {
  const upserted = [];
  const builderForTable = table => {
    let selectedCols = '*';
    let filterEqs = {};
    const b = {
      select(cols) {
        selectedCols = cols || '*';
        return b;
      },
      eq(k, v) {
        filterEqs[k] = v;
        return b;
      },
      neq() { return b; },
      order() { return b; },
      range(from, to) {
        return b;
      },
      maybeSingle() {
        if (table === 'portal_settings') {
          if (filterEqs.key === 'hrga_staff_monthly_recaps_v1') {
            return Promise.resolve({
              data: portalFallbackRows !== null ? { value: portalFallbackRows } : null,
              error: null
            });
          }
          if (filterEqs.key === 'hrga_hrms_connector_v1') {
            return Promise.resolve({ data: { value: { webAppUrl: 'https://hrms.example.com/exec' } }, error: null });
          }
        }
        return Promise.resolve({ data: null, error: null });
      },
      upsert(chunk) {
        upserted.push(...chunk);
        return Promise.resolve({ error: null });
      },
      then(onFulfilled, onRejected) {
        if (table === 'staff_attendance_monthly_recaps') {
          if (slimFailsWithColumnError && selectedCols !== '*') {
            return Promise.resolve({
              data: null,
              error: { code: '42703', message: 'column staff_attendance_monthly_recaps.p_days does not exist' }
            }).then(onFulfilled, onRejected);
          }
          const filtered = rows.filter(r =>
            (filterEqs.year === undefined || Number(r.year) === Number(filterEqs.year)) &&
            (filterEqs.month === undefined || Number(r.month) === Number(filterEqs.month))
          );
          return Promise.resolve({ data: filtered, error: null }).then(onFulfilled, onRejected);
        }
        return Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected);
      }
    };
    return b;
  };
  return {
    upserted,
    from: builderForTable,
    rpc(fnName, params) {
      if (typeof rpcResponder === 'function') return rpcResponder(fnName, params);
      if (fnName === 'upsert_staff_monthly_recaps') {
        upserted.push(...(params?.p_rows || []));
        return Promise.resolve({ data: { ok: true }, error: null });
      }
      return Promise.resolve({ data: null, error: { code: '42883', message: 'function not found' } });
    }
  };
}

test('CP-67.1: loadMonthlyAttendanceRecaps falls back to select(*) on column mismatch, preserves all 12 codes, and skips poisoned error cache', async () => {
  invalidatePaWorkspaceCaches();
  const sampleRow = {
    year: 2026,
    month: 10,
    employee_no: 'KT 101',
    norm_nik: 'KT101',
    employee_name: 'Budi Santoso',
    department: 'FINANCE',
    company_entity: 'MITRA',
    h_days: 22,
    s_days: 1,
    i_days: 1,
    a_days: 0,
    t_days: 2,
    pa_days: 0,
    p_days: 1,
    ct_days: 0,
    ci_days: 1,
    pc_days: 0,
    l_days: 4,
    ds_days: 1,
    pg_days: 1,
    keterangan: 'Rekap Oktober'
  };

  // Fallback select('*') when slim query fails on schema mismatch
  const sbFallback = createMockRecapsSupabase({ slimFailsWithColumnError: true, rows: [sampleRow] });
  const loaded = await loadMonthlyAttendanceRecaps(
    { isDemoMode: false, supabase: sbFallback },
    { year: 2026, month: 10, force: true }
  );
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].h_days, 22);
  assert.equal(loaded[0].p_days, 1);
  assert.equal(loaded[0].ci_days, 1);

  const twelve = normalizeRecapRowTwelveCodes(loaded[0]);
  assert.deepEqual(twelve, {
    H: 22, S: 1, I: 1, A: 0, T: 2, PA: 0, P: 1, CT: 0, CI: 1, PC: 0, L: 4, DS: 1
  });

  // Errored read must NOT poison monthlyRecapsCache (subsequent call sees recovered data even with force=false)
  let shouldFail = true;
  const flakySb = {
    from(table) {
      const b = {
        select() { return b; },
        eq() { return b; },
        order() { return b; },
        range() { return b; },
        maybeSingle() {
          if (shouldFail) return Promise.resolve({ data: null, error: { message: 'Temporary DB timeout' } });
          return Promise.resolve({ data: null, error: null });
        },
        then(res, rej) {
          if (shouldFail) {
            return Promise.resolve({ data: null, error: { message: 'Temporary DB timeout' } }).then(res, rej);
          }
          return Promise.resolve({ data: [sampleRow], error: null }).then(res, rej);
        }
      };
      return b;
    }
  };
  const firstFail = await loadMonthlyAttendanceRecaps({ isDemoMode: false, supabase: flakySb }, { year: 2026, month: 10 });
  assert.equal(firstFail.length, 0);
  assert.match(String(firstFail._fetchError || ''), /Temporary DB timeout/);

  shouldFail = false;
  const secondRecovered = await loadMonthlyAttendanceRecaps({ isDemoMode: false, supabase: flakySb }, { year: 2026, month: 10 });
  assert.equal(secondRecovered.length, 1);
  assert.equal(secondRecovered[0].h_days, 22);
});

test('CP-67.1: pullAndSaveMonthlyRecapsFromHrms pulls via cloud relay, normalizes 12 codes, and saves to DB', async () => {
  invalidatePaWorkspaceCaches();
  const sb = createMockRecapsSupabase();
  let capturedCall = null;
  const res = await pullAndSaveMonthlyRecapsFromHrms(
    {
      isDemoMode: false,
      supabase: sb,
      employees: [
        { employee_no: 'KT 201', full_name: 'Siti Aminah', department: 'HRGA', company_entity: 'MITRA' }
      ]
    },
    {
      year: 2026,
      months: [11],
      hrmsConfig: { webAppUrl: 'https://script.google.com/macros/s/test/exec' },
      force: true,
      callRelayFn: async req => {
        capturedCall = req;
        return {
          ok: true,
          rows: [
            {
              TAHUN: 2026,
              BULAN: 'NOVEMBER',
              NIK: 'KT 201',
              NAMA: 'Siti Aminah',
              H: 21,
              S: 0,
              I: 1,
              A: 0,
              T: 1,
              PA: 0,
              P: 2,
              CT: 1,
              CI: 0,
              PC: 0,
              L: 4,
              DS: 0
            }
          ]
        };
      }
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.count, 1);
  assert.equal(capturedCall.action, 'pull_attendance');
  assert.deepEqual(capturedCall.payload.months, ['NOVEMBER']);
  assert.equal(sb.upserted.length, 1);
  assert.equal(sb.upserted[0].p_days, 2);
  assert.equal(sb.upserted[0].h_days, 21);
});

test('CP-67.2: PA bundle & aggregation normalize Reholz ITB -> I and include all covered months + December', async () => {
  invalidatePaWorkspaceCaches();
  const emp = { employee_no: 'R 301', full_name: 'Rina Reholz', department: 'MARKETING', company_entity: 'REHOLZ' };
  const janNovRecaps = Array.from({ length: 11 }, (_, idx) => normalizeMonthlyRecapRow({
    year: 2026,
    month: idx + 1,
    employee_no: 'R 301',
    employee_name: 'Rina Reholz',
    h_days: 22,
    t_days: 0,
    i_days: 0,
    p_days: 1
  }));
  assert.equal(janNovRecaps[0].p_days, 1);

  const hydrated = hydrateStaffComputedRpcPayload({
    window: { startDate: '2026-12-06', endDate: '2027-01-05', holidayDates: [] },
    summaries: [
      {
        employee_no: 'R 301',
        employee_name: 'Rina Reholz',
        company_entity: 'REHOLZ',
        counts: { H: 15, ITB: 2, I: 0 },
        days: [
          { work_date: '2026-12-07', code: 'H', source_type: 'reholz_live' },
          { work_date: '2026-12-08', code: 'ITB', source_type: 'reholz_live' },
          { work_date: '2026-12-09', code: 'ITB', source_type: 'reholz_live' }
        ]
      }
    ]
  });

  const decSummary = hydrated.summaries[0];
  assert.equal(decSummary.days[1].code, 'I');
  assert.equal(decSummary.counts.I, 2);

  const agg = aggregateOneYearAttendanceForEmployee(emp, {
    year: 2026,
    monthlyRecaps: janNovRecaps,
    decemberSummaryRow: decSummary
  });
  assert.equal(agg.months_covered.length, 12);
  assert.ok(agg.months_covered.includes(12));
  assert.equal(agg.p_gaji, 2);
  // Across 12 covered months, 2x I + 4x T -> Cukup (9), whereas 1 covered month wrongly yields Kurang (1)
  const discScore12 = calculateDisciplineScore(agg, { monthsWithData: agg.months_covered.length });
  const discScore12WithT = calculateDisciplineScore({ ...agg, terlambat: 4 }, { monthsWithData: agg.months_covered.length });
  const discScoreBroken1 = calculateDisciplineScore({ ...agg, terlambat: 4 }, { monthsWithData: 1 });
  assert.equal(discScore12, 9);
  assert.equal(discScore12WithT, 9);
  assert.equal(discScoreBroken1, 1);
  // Zero I/A/T across 12 covered months yields Baik (20)
  assert.equal(calculateDisciplineScore({ terlambat: 6, mangkir: 0, ds: 0, p_gaji: 0, p_cuti: 0, pulang_awal: 0 }, { monthsWithData: 12 }), 20);

  // Also test loadPaWorkspaceBundle hydrates decemberRows cleanly on RPC path
  const sbBundle = createMockRecapsSupabase({
    rows: janNovRecaps,
    rpcResponder: fnName => {
      if (fnName === 'get_pa_workspace_bundle_rpc') {
        return Promise.resolve({
          data: {
            evaluatorMappings: {},
            opsSettings: { reholz: { enabled: false } },
            monthlyRecaps: janNovRecaps,
            paRecords: [],
            assistanceRecords: [],
            decemberRows: [
              {
                employee_no: 'R 301',
                employee_name: 'Rina Reholz',
                company_entity: 'REHOLZ',
                counts: { H: 15, ITB: 2, I: 0 },
                days: [
                  { work_date: '2026-12-08', code: 'ITB', source_type: 'reholz_live' },
                  { work_date: '2026-12-09', code: 'ITB', source_type: 'reholz_live' }
                ]
              }
            ]
          },
          error: null
        });
      }
      return Promise.resolve({ data: null, error: null });
    }
  });
  const bundle = await loadPaWorkspaceBundle({ isDemoMode: false, supabase: sbBundle }, { year: 2026, force: true });
  assert.equal(bundle.decemberRows.length, 1);
  assert.equal(bundle.decemberRows[0].counts.I, 2);
  assert.equal(bundle.decemberRows[0].days[0].code, 'I');
});

test('CP-67.3: bounded timeouts resolve quickly without locking Reholz PIN auth on transient errors', async () => {
  const hangingSb = {
    rpc: () => new Promise(() => {}) // never resolves
  };
  const started = Date.now();
  const rpcRes = await safeRpcCall(hangingSb, 'get_staff_attendance_computed_rpc', {}, { timeoutMs: 40 });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1000, `safeRpcCall should time out quickly, took ${elapsed}ms`);
  assert.equal(rpcRes?.error?.isTimeout, true);

  const raceFallback = await withTimeoutRace(() => new Promise(() => {}), 30, 'TIMED_OUT');
  assert.equal(raceFallback, 'TIMED_OUT');

  // Reholz transient network timeout on login_pin must NOT lock reholzFailedAuthKey
  invalidateReholzSyncCache();
  let loginAttempt = 0;
  const rhSettings = { enabled: true, readerEmployeeId: 'R 999', readerPin: '1234' };
  const flakyReholzRpc = async fnName => {
    if (fnName === 'login_pin') {
      loginAttempt++;
      if (loginAttempt === 1) {
        return { data: null, error: { message: 'Koneksi ke Reholz melebihi batas waktu.', isTimeout: true } };
      }
      return { data: { success: true, token: 'tok-ok', role: 'hr' }, error: null };
    }
    if (fnName === 'hr_get_employee_directory') return { data: { list: [] }, error: null };
    if (fnName === 'hr_get_attendance_monitoring') return { data: { records: [] }, error: null };
    if (fnName === 'hr_get_pending_approval_tracking') return { data: { records: [] }, error: null };
    if (fnName === 'hr_get_leave_list_v2') return { data: { list: [] }, error: null };
    return { data: null, error: null };
  };

  const firstTry = await fetchReholzLiveAttendanceBundle({
    startDate: '2026-12-06',
    endDate: '2026-12-10',
    reholzSettings: rhSettings,
    rpcFn: flakyReholzRpc
  });
  assert.equal(firstTry.ok, false);
  assert.equal(firstTry.authError, '');

  const secondTry = await fetchReholzLiveAttendanceBundle({
    startDate: '2026-12-06',
    endDate: '2026-12-10',
    reholzSettings: rhSettings,
    rpcFn: flakyReholzRpc
  });
  assert.equal(secondTry.ok, true);
  assert.equal(loginAttempt, 2);

  // Explicit credential failure SHOULD lock the session key (preventing account lockout)
  invalidateReholzSyncCache();
  let badAttempt = 0;
  const badReholzRpc = async fnName => {
    if (fnName === 'login_pin') {
      badAttempt++;
      return { data: { success: false, message: 'PIN salah' }, error: null };
    }
    return { data: null, error: null };
  };
  const bad1 = await fetchReholzLiveAttendanceBundle({ reholzSettings: rhSettings, rpcFn: badReholzRpc });
  const bad2 = await fetchReholzLiveAttendanceBundle({ reholzSettings: rhSettings, rpcFn: badReholzRpc });
  assert.equal(bad1.ok, false);
  assert.equal(bad1.authError, 'PIN salah');
  assert.equal(bad2.ok, false);
  assert.equal(badAttempt, 1);
});

test('CP-67.4: buildConclusionReportDataset & PDF HTML cover all 12 codes across monthly, yearly, custom, department, and employee scopes', () => {
  assert.deepEqual(CONCLUSION_PDF_CODES, ['H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'DS']);

  const employees = [
    { employee_no: 'KT 1', full_name: 'Andi', department: 'PRODUKSI', company_entity: 'MITRA' },
    { employee_no: 'KT 2', full_name: 'Bima', department: 'LOGISTIK', company_entity: 'MITRA' }
  ];
  const monthlyRecaps = [
    normalizeMonthlyRecapRow({
      year: 2026,
      month: 10,
      employee_no: 'KT 1',
      employee_name: 'Andi',
      department: 'PRODUKSI',
      h_days: 20, s_days: 1, i_days: 1, a_days: 0, t_days: 2, pa_days: 0, p_days: 1, ct_days: 1, ci_days: 0, pc_days: 0, l_days: 4, ds_days: 1
    }),
    normalizeMonthlyRecapRow({
      year: 2026,
      month: 10,
      employee_no: 'KT 2',
      employee_name: 'Bima',
      department: 'LOGISTIK',
      h_days: 23, p_days: 2, l_days: 5
    })
  ];
  const decWindow = {
    summaries: [
      {
        employee_no: 'KT 1',
        employee_name: 'Andi',
        department: 'PRODUKSI',
        company_entity: 'MITRA',
        days: [
          { work_date: '2026-12-07', code: 'H' },
          { work_date: '2026-12-08', code: 'ITB', source_type: 'reholz_live' },
          { work_date: '2026-12-09', code: 'P' },
          { work_date: '2026-12-10', code: 'DS' }
        ]
      }
    ]
  };

  // Yearly all employees blends historical recaps + Dec daily without double counting
  const yearlyDs = buildConclusionReportDataset({
    periodMode: 'yearly',
    year: 2026,
    scopeType: 'all',
    monthlyRecaps,
    dailyComputedWindows: [decWindow],
    employees
  });
  const andiYearly = yearlyDs.rows.find(r => r.employee_no === 'KT 1');
  assert.equal(andiYearly.counts.H, 21);
  assert.equal(andiYearly.counts.I, 2); // 1 from Oct recap + 1 ITB->I from Dec daily
  assert.equal(andiYearly.counts.P, 2); // 1 from Oct + 1 from Dec
  assert.equal(andiYearly.counts.DS, 2);
  assert.equal(andiYearly.counts.S, 1);
  assert.equal(andiYearly.counts.CT, 1);

  // Per Departemen filter + HTML multi-dept table & subtotals
  const deptDs = buildConclusionReportDataset({
    periodMode: 'yearly',
    year: 2026,
    scopeType: 'department',
    scopeValue: 'ALL',
    monthlyRecaps,
    dailyComputedWindows: [decWindow],
    employees
  });
  assert.equal(deptDs.departments.length, 2);
  const deptHtml = buildConclusionReportPdfHtml({ dataset: deptDs, periodLabel: 'Tahun 2026' });
  assert.match(deptHtml, /DAILY ATTENDANCE CONCLUSION \(PER DEPARTEMEN\)/);
  assert.match(deptHtml, /SUBTOTAL PRODUKSI/);
  assert.match(deptHtml, /SUBTOTAL LOGISTIK/);

  // Custom date range inside December daily window
  const customDs = buildConclusionReportDataset({
    periodMode: 'custom',
    startDate: '2026-12-07',
    endDate: '2026-12-09',
    scopeType: 'employee',
    scopeValue: 'KT 1',
    monthlyRecaps: [],
    dailyComputedWindows: [decWindow],
    employees
  });
  assert.equal(customDs.rows.length, 1);
  assert.equal(customDs.rows[0].counts.H, 1);
  assert.equal(customDs.rows[0].counts.I, 1);
  assert.equal(customDs.rows[0].counts.P, 1);
  assert.equal(customDs.rows[0].counts.DS, 0); // Dec 10 is outside Dec 7-9
  const empHtml = buildConclusionReportPdfHtml({ dataset: customDs, periodLabel: '07-12-2026 s/d 09-12-2026' });
  assert.match(empHtml, /DAILY ATTENDANCE CONCLUSION \(PER KARYAWAN\)/);
  assert.match(empHtml, /TOTAL KONKLUSI/);
});

test('CP-67.4: UI stays clean without unnecessary instructional guide text and includes Report PDF controls', () => {
  const staffViewsSrc = fs.readFileSync('assets/js/views/ops-staff-views.js', 'utf8');
  assert.match(staffViewsSrc, /ops-srep-conclusion-pdf/);
  assert.match(staffViewsSrc, /ops-srep-pull-hrms/);
  assert.match(staffViewsSrc, /concl-pdf-mode/);
  assert.match(staffViewsSrc, /concl-pdf-scope/);
  assert.doesNotMatch(staffViewsSrc, /Catatan:|Panduan:|Petunjuk:/);
});
