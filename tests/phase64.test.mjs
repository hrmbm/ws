import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_OPS_SETTINGS,
  normalizeOpsSettings,
  getDriverPlottingOptions
} from '../assets/js/ops-settings-logic.js';
import {
  buildDriverTimeChecksheetData,
  applyDriverChecksheetOverrides,
  normalizeDriverChecksheetCode,
  getDefaultDriverPlottingCode,
  calculateDriverPayrollPeriod
} from '../assets/js/driver-logic.js';

test('Phase 64: Dynamic driver plottingOptions normalize, add, rename, remove and stay synced', () => {
  const def = normalizeOpsSettings({});
  assert.deepEqual(getDriverPlottingOptions(def), [
    { code: 'S', section: 'Support' },
    { code: 'I', section: 'Indoor' },
    { code: 'O', section: 'Outdoor' },
    { code: 'R', section: 'Radin' }
  ]);
  assert.equal(getDefaultDriverPlottingCode(def), 'S');

  // Add P = Proyek, rename Radin -> RML, remove Outdoor
  const custom = normalizeOpsSettings({
    driver: {
      plottingOptions: [
        { code: 's', section: 'Support' },
        { code: 'i', section: 'Indoor' },
        { code: 'r', section: 'RML' },
        { code: 'p', section: 'Proyek' },
        { code: 'P', section: 'Duplikat' } // duplicate code must be ignored
      ]
    }
  });
  assert.deepEqual(getDriverPlottingOptions(custom), [
    { code: 'S', section: 'Support' },
    { code: 'I', section: 'Indoor' },
    { code: 'R', section: 'RML' },
    { code: 'P', section: 'Proyek' }
  ]);
  assert.deepEqual(custom.driver.sections, ['Support', 'Indoor', 'RML', 'Proyek']);
  assert.deepEqual(custom.driver.checksheetCodes, {
    S: 'SUPPORT',
    I: 'INDOOR',
    R: 'RML',
    P: 'PROYEK'
  });
  assert.equal(normalizeDriverChecksheetCode('p', custom), 'P');
  assert.equal(normalizeDriverChecksheetCode('o', custom), '');

  // Backward compatibility when old saved settings only have sections/checksheetCodes
  const legacy = normalizeOpsSettings({
    driver: {
      sections: ['Support', 'Indoor', 'Outdoor', 'Radin'],
      checksheetCodes: { S: 'SUPPORT', I: 'INDOOR', O: 'OUTDOOR', R: 'RADIN' }
    }
  });
  assert.equal(legacy.driver.plottingOptions.length, 4);
  assert.equal(legacy.driver.plottingOptions[3].code, 'R');
});

test('Phase 64: Cascade step-fill propagates anchor downward without overwriting next anchor or locked slots', () => {
  const settings = normalizeOpsSettings({
    ...DEFAULT_OPS_SETTINGS,
    driver: {
      ...DEFAULT_OPS_SETTINGS.driver,
      payrollRulesConfirmed: true,
      defaultDailyWage: 100000
    }
  });
  const driver = {
    id: 'drv-c1',
    employee_no: 'KT 9001',
    full_name: 'AHMAD DRIVER',
    position: 'SOPIR',
    is_active: true
  };
  const rawEvents = [
    { employee_no: 'KT 9001', work_date: '2026-12-09', check_in: '07:00', check_out: '17:00', source_type: 'fingerprint' }
  ];
  const schedules = [];

  // Type only 07:00 = S and 12:00 = I
  const ov1 = {
    KT9001: {
      '2026-12-09': {
        slot_07: 's',
        slot_12: 'i'
      }
    }
  };
  const p1 = calculateDriverPayrollPeriod({
    monthKey: '2026-12',
    halfPeriod: 'P1',
    drivers: [driver],
    schedules,
    rawEvents,
    checksheetOverrides: ov1,
    settings
  });
  const cs1 = p1.checksheets[0];
  const dIdx = cs1.dayMeta.findIndex(d => d.dateStr === '2026-12-09');
  const cellAt = id => cs1.timeRows.find(r => r.id === id)?.cells[dIdx];
  const anchorAt = id => {
    const rIdx = cs1.timeRows.findIndex(r => r.id === id);
    return Boolean(cs1.anchorMask?.[rIdx]?.[dIdx]);
  };

  // Locked before 07:00 and from 17:00 onward
  assert.equal(cellAt('slot_06'), '');
  assert.equal(cellAt('slot_17_end'), '');
  // 07..11 cascaded from S
  for (const id of ['slot_07', 'slot_08', 'slot_09', 'slot_10', 'slot_11']) {
    assert.equal(cellAt(id), 'S', `expected ${id} = S`);
  }
  // 12..16 cascaded from I
  for (const id of ['slot_12', 'slot_13', 'slot_14', 'slot_15', 'slot_16']) {
    assert.equal(cellAt(id), 'I', `expected ${id} = I`);
  }
  assert.equal(anchorAt('slot_07'), true);
  assert.equal(anchorAt('slot_08'), false);
  assert.equal(anchorAt('slot_12'), true);
  assert.equal(anchorAt('slot_13'), false);

  // Cost summary reflects 5 normal hrs S (0.625 -> 0.63), 3 normal hrs I (0.375 -> 0.38), 2 OT hrs I
  assert.equal(p1.deptTotals.Support.presentDays, 0.63);
  assert.equal(p1.deptTotals.Indoor.presentDays, 0.38);
  assert.equal(p1.deptTotals.Support.normalPay, 62500);
  assert.equal(p1.deptTotals.Indoor.normalPay, 37500);
  assert.equal(p1.deptTotals.Indoor.overtimeHours, 2);
  assert.equal(
    p1.deptTotals.Support.grossPay + p1.deptTotals.Indoor.grossPay + p1.deptTotals.Outdoor.grossPay + p1.deptTotals.Radin.grossPay,
    p1.summaryTotals.grossPay
  );

  // Change 07:00 -> R keeps 12..16 as I
  const ov2 = {
    KT9001: {
      '2026-12-09': {
        slot_07: 'R',
        slot_12: 'I'
      }
    }
  };
  const cs2 = applyDriverChecksheetOverrides(cs1._raw, ov2, settings);
  assert.equal(cs2.timeRows.find(r => r.id === 'slot_07').cells[dIdx], 'R');
  assert.equal(cs2.timeRows.find(r => r.id === 'slot_11').cells[dIdx], 'R');
  assert.equal(cs2.timeRows.find(r => r.id === 'slot_12').cells[dIdx], 'I');
  assert.equal(cs2.timeRows.find(r => r.id === 'slot_16').cells[dIdx], 'I');

  // Clear 12:00 -> reverts 12..16 back to R
  const ov3 = {
    KT9001: {
      '2026-12-09': {
        slot_07: 'R'
      }
    }
  };
  const cs3 = applyDriverChecksheetOverrides(cs1._raw, ov3, settings);
  assert.equal(cs3.timeRows.find(r => r.id === 'slot_12').cells[dIdx], 'R');
  assert.equal(cs3.timeRows.find(r => r.id === 'slot_16').cells[dIdx], 'R');

  // Absent day stays locked even if anchor exists
  const csAbsent = buildDriverTimeChecksheetData({
    driver,
    periodWindow: cs1.periodWindow,
    driverDayRows: [],
    calendarMap: new Map(),
    settings
  });
  const csAbsentOv = applyDriverChecksheetOverrides(csAbsent, { KT9001: { '2026-12-10': { slot_07: 'I' } } }, settings);
  const absIdx = csAbsentOv.dayMeta.findIndex(d => d.dateStr === '2026-12-10');
  assert.equal(csAbsentOv.timeRows.find(r => r.id === 'slot_07').cells[absIdx], '');
  assert.equal(csAbsentOv.timeRows.find(r => r.id === 'slot_12').cells[absIdx], '');
});

test('Phase 64: Custom plotting code flows accurately into Driver Cost Summary and reconciles', () => {
  const settings = normalizeOpsSettings({
    ...DEFAULT_OPS_SETTINGS,
    driver: {
      ...DEFAULT_OPS_SETTINGS.driver,
      payrollRulesConfirmed: true,
      defaultDailyWage: 100000,
      plottingOptions: [
        { code: 'S', section: 'Support' },
        { code: 'I', section: 'Indoor' },
        { code: 'P', section: 'Proyek' }
      ]
    }
  });
  const driver = {
    id: 'drv-p1',
    employee_no: 'KT 9002',
    full_name: 'BUDI PROYEK',
    position: 'SOPIR',
    is_active: true
  };
  const payroll = calculateDriverPayrollPeriod({
    monthKey: '2026-12',
    halfPeriod: 'P1',
    drivers: [driver],
    schedules: [],
    rawEvents: [
      { employee_no: 'KT 9002', work_date: '2026-12-09', check_in: '07:00', check_out: '15:00', source_type: 'fingerprint' }
    ],
    checksheetOverrides: {
      KT9002: {
        '2026-12-09': {
          slot_07: 'S',
          slot_11: 'p'
        }
      }
    },
    settings
  });
  assert.equal(payroll.deptTotals.Support.presentDays, 0.5);
  assert.equal(payroll.deptTotals.Support.normalPay, 50000);
  assert.equal(payroll.deptTotals.Proyek.presentDays, 0.5);
  assert.equal(payroll.deptTotals.Proyek.normalPay, 50000);
  assert.equal(payroll.deptTotals.Indoor.normalPay, 0);
  const sumDeptGross = settings.driver.sections.reduce((s, k) => s + payroll.deptTotals[k].grossPay, 0);
  assert.equal(sumDeptGross, payroll.summaryTotals.grossPay);
});

test('Phase 64: UI uses Excel-like input without brush toolbar and includes Settings plotting editor', () => {
  const reportsSrc = fs.readFileSync('assets/js/driver-reports.js', 'utf8');
  const settingsSrc = fs.readFileSync('assets/js/views/ops-settings-views.js', 'utf8');
  assert.doesNotMatch(reportsSrc, /drv-cs-brush-bar/);
  assert.doesNotMatch(reportsSrc, /Mode Klik/);
  assert.match(reportsSrc, /cs-edit-cell-input/);
  assert.match(reportsSrc, /syncGridDom/);
  assert.match(reportsSrc, /ArrowDown/);
  assert.match(reportsSrc, /ArrowUp/);
  assert.match(reportsSrc, /ArrowLeft/);
  assert.match(reportsSrc, /ArrowRight/);
  assert.match(reportsSrc, /e\.key === 'Enter'/);
  assert.match(reportsSrc, /e\.key === 'Tab'/);
  assert.match(settingsSrc, /drv-plot-tbody/);
  assert.match(settingsSrc, /drv-plot-add/);
  assert.match(reportsSrc, /<tfoot>/);
  assert.match(reportsSrc, /auditTotals/);
  assert.match(reportsSrc, /Math\.floor\(\(\(Number\(totals\[code\] \|\| 0\)\) \+ 1e-9\) \* 2\) \/ 2/);
  assert.match(reportsSrc, /cs-col-day/);
  const cssSrc = fs.readFileSync('assets/css/workspace.css', 'utf8');
  assert.match(cssSrc, /table-layout:\s*fixed/);
  assert.match(cssSrc, /min\(1320px/);
});

test('Phase 64: Driver reconciliation anomalies exclude NO_SCHEDULE on complete punches and keep real unresolved punch issues', async () => {
  const { reconcileDriverSchedulesAndAttendance } = await import('../assets/js/driver-logic.js');
  const settings = normalizeOpsSettings({
    ...DEFAULT_OPS_SETTINGS,
    driver: { ...DEFAULT_OPS_SETTINGS.driver, payrollRulesConfirmed: true }
  });
  const driver = { employee_no: 'KT 777', full_name: 'RUDI', position: 'SOPIR', is_active: true };
  const rec = reconcileDriverSchedulesAndAttendance({
    monthKey: '2026-12',
    halfPeriod: 'P1',
    drivers: [driver],
    schedules: [],
    rawEvents: [
      // Complete punch without manual schedule -> must NOT be anomaly
      { employee_no: 'KT 777', work_date: '2026-12-08', check_in: '07:00', check_out: '17:00', source_type: 'fingerprint' },
      // Missing checkout inside period -> MUST be anomaly
      { employee_no: 'KT 777', work_date: '2026-12-09', check_in: '07:00', check_out: '', source_type: 'fingerprint' },
      // Missing checkin inside period -> MUST be anomaly
      { employee_no: 'KT 777', work_date: '2026-12-10', check_in: '', check_out: '17:00', source_type: 'fingerprint' },
      // Outside period (P2) -> must NOT be counted in P1
      { employee_no: 'KT 777', work_date: '2026-12-20', check_in: '07:00', check_out: '', source_type: 'fingerprint' }
    ],
    reconciliations: [],
    settings
  });
  assert.equal(rec.anomalies.length, 2);
  assert.deepEqual(rec.anomalies.map(a => a.anomalyType).sort(), ['MISSING_CHECKIN', 'MISSING_CHECKOUT']);
});

test('Phase 64: Custom Rentang works across month/year boundaries and guards >31 days', async () => {
  const { getDriverPeriodWindow, calculateDriverPayrollPeriod } = await import('../assets/js/driver-logic.js');
  const win = getDriverPeriodWindow('2026-12', 'P1', '2026-12-29', '2027-01-03');
  assert.equal(win.isCustomRange, true);
  assert.equal(win.halfPeriod, 'CUSTOM');
  assert.deepEqual(win.dates, ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(win.headerLabel, '29-12-2026 s/d 03-01-2027');

  // >31 days falls back to standard month/half
  const overWin = getDriverPeriodWindow('2026-12', 'P1', '2026-11-01', '2026-12-15');
  assert.equal(overWin.isCustomRange, false);
  assert.equal(overWin.halfPeriod, 'P1');

  const settings = normalizeOpsSettings({
    ...DEFAULT_OPS_SETTINGS,
    driver: { ...DEFAULT_OPS_SETTINGS.driver, payrollRulesConfirmed: true, defaultDailyWage: 100000, bpjsPeriodRule: 'none' }
  });
  const payroll = calculateDriverPayrollPeriod({
    monthKey: '2026-12',
    halfPeriod: 'P1',
    customStartDate: '2026-12-29',
    customEndDate: '2027-01-03',
    drivers: [{ employee_no: 'KT 1', full_name: 'BUDI', position: 'SOPIR', is_active: true }],
    rawEvents: [
      { employee_no: 'KT 1', work_date: '2026-12-30', check_in: '07:00', check_out: '15:00', source_type: 'fingerprint' },
      { employee_no: 'KT 1', work_date: '2027-01-02', check_in: '07:00', check_out: '12:00', source_type: 'fingerprint' },
      { employee_no: 'KT 1', work_date: '2026-12-10', check_in: '07:00', check_out: '15:00', source_type: 'fingerprint' } // outside custom range
    ],
    settings
  });
  assert.equal(payroll.summaryTotals.presentDays, 2);
  assert.equal(payroll.summaryTotals.normalPay, 200000);
  assert.equal(payroll.checksheets[0].dayMeta.length, 6);
});
