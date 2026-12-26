import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readFile = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Phase 59 CP-1: Single Supabase config in config.js and strictly read-only Reholz guard', async () => {
  const cfg = await import('../assets/js/config.js');
  assert.equal(cfg.SUPABASE_URL, 'https://osjikdsebniwnzancsjl.supabase.co');
  assert.equal(cfg.REHOLZ_SUPABASE_URL, 'https://qfnlnaaamgbdfpapalvc.supabase.co');
  assert.equal(cfg.SUPABASE_CONFIGS.reholz.readOnly, true);

  const supabaseSrc = readFile('assets/js/supabase.js');
  assert.match(supabaseSrc, /from '\.\/config\.js/);
  assert.match(supabaseSrc, /REHOLZ_BLOCKED_TABLE_METHODS/);
  assert.match(supabaseSrc, /getReholzClient/);

  const reholzSyncSrc = readFile('assets/js/reholz-sync.js');
  assert.doesNotMatch(reholzSyncSrc, /\.from\([^)]+\)\.(insert|update|upsert|delete)\s*\(/);
  assert.doesNotMatch(reholzSyncSrc, /\.rpc\s*\(/);
});

test('Phase 59 CP-2: Instant view transition loading bar with 0-100% support', () => {
  const indexHtml = readFile('index.html');
  assert.match(indexHtml, /id="workspace-load-progress"/);
  assert.match(indexHtml, /id="workspace-load-progress-pct"/);

  const adminSrc = readFile('assets/js/admin.js');
  assert.match(adminSrc, /advanceWorkspaceProgress/);
  assert.match(adminSrc, /activeNavSeq/);
});

test('Phase 59 CP-3: Auto CV Screening strictly follows Invited and HR Test without pulling Final Interview', async () => {
  const {
    buildAutoDailyCvScreenings,
    buildRecruitmentConclusionSummary,
    buildConclusionSummaryFromTrackingRows
  } = await import('../assets/js/workspace-logic.js');

  const stage1Leads = [
    { id: 's1-1', full_name: 'Lead One', position: 'Staff Admin', source: 'JobStreet', created_at: '2026-12-01T08:00:00Z' }
  ];
  const invitedCandidates = [
    { id: 'inv-1', candidate_name: 'Invited Two', applied_position: 'Staff Admin', source: 'JobStreet', invite_date: '2026-12-01' }
  ];
  const applicants = [
    { id: 'app-1', full_name: 'App Three', position: 'Staff Admin', stage: 'disc_completed', created_at: '2026-12-01T09:00:00Z', application_data: { sumber_informasi: 'JobStreet', posisi: 'Staff Admin' } }
  ];
  // Final interview candidate carried over from previous month with no Stage 1 / Invite / HR Test in December
  const interviews = [
    { id: 'int-carry', interview_stage: 'Final Interview', applied_position: 'Staff Admin', candidate_name: 'Carry Over Final', interview_date: '2026-12-10', decision: 'Accepted' }
  ];

  const auto = buildAutoDailyCvScreenings({ stage1Leads, applicants, invitedCandidates });
  assert.equal(auto.length, 1);
  assert.equal(auto[0].screening_count, 3);

  const summary = buildRecruitmentConclusionSummary({
    positions: ['Staff Admin'],
    cvScreenings: [],
    invitedCandidates,
    stage1Leads,
    applicants,
    interviews,
    employees: [],
    startDate: '2026-12-01',
    endDate: '2026-12-31'
  });
  const staffRow = summary.rows.find(r => r.position === 'Staff Admin');
  assert.ok(staffRow);
  assert.equal(staffRow.finalInterviewCount, 1);
  assert.equal(staffRow.cvScreeningCount, 3);

  const fromRows = buildConclusionSummaryFromTrackingRows({
    rows: [
      {
        trackingKey: 'tr-carry',
        position: 'Staff Admin',
        invited: false,
        hrTestDone: false,
        finalInt: { decision: 'Accepted', date: '2026-12-10' }
      }
    ],
    positions: ['Staff Admin'],
    cvScreenings: [],
    invitedCandidates: [],
    stage1Leads: [],
    applicants: [],
    startDate: '2026-12-01',
    endDate: '2026-12-31'
  });
  const carryRow = fromRows.rows.find(r => r.position === 'Staff Admin');
  assert.ok(carryRow);
  assert.equal(carryRow.cvScreeningCount, 0);
  assert.equal(carryRow.finalInterviewCount, 1);
});

test('Phase 59 CP-4: Attendance Suite restructured into Operations (6) & Reports (6), Drivers removed', async () => {
  const indexHtml = readFile('index.html');
  assert.match(indexHtml, /Attendance Suite/);
  assert.match(indexHtml, /id="subgroup-operations"/);
  assert.match(indexHtml, /id="subgroup-reports"/);
  assert.doesNotMatch(indexHtml, /id="subgroup-drivers"/);
  assert.doesNotMatch(indexHtml, /data-view="attendanceDriverSchedule"/);
  assert.doesNotMatch(indexHtml, /data-view="attendanceDriverManagement"/);

  for (const viewName of [
    'employees', 'contracts', 'attendanceStaffLeave', 'attendanceUpload',
    'attendanceStaffManagement', 'performanceAppraisal', 'employeeAssistance',
    'attendanceReport', 'mealAllowanceReport', 'driverSalaryReport',
    'driverChecksheetReport', 'holidayDutyReport'
  ]) {
    assert.match(indexHtml, new RegExp(`data-view="${viewName}"`));
  }

  const { expandLegacyMenuView } = await import('../assets/js/workspace-logic.js');
  assert.deepEqual(expandLegacyMenuView('attendanceStaffReports'), ['attendanceReport', 'mealAllowanceReport', 'holidayDutyReport']);
  assert.deepEqual(expandLegacyMenuView('attendanceDriverReports'), ['driverSalaryReport', 'driverChecksheetReport']);
  assert.deepEqual(expandLegacyMenuView('attendanceDriverSchedule'), ['attendanceStaffManagement']);
});

test('Phase 59 CP-5: Flexible per-report employee exclusions work across all 5 reports', async () => {
  const { REPORT_EXCLUSION_KEYS, normalizeOpsSettings } = await import('../assets/js/ops-settings-logic.js');
  const { isEmployeeExcludedFromReport } = await import('../assets/js/attendance-logic.js');
  const { getEligibleDrivers } = await import('../assets/js/driver-logic.js');

  assert.deepEqual(
    REPORT_EXCLUSION_KEYS.map(x => x.key),
    ['attendance', 'mealAllowance', 'driverChecksheet', 'driverSalary', 'holidayDuty']
  );

  const settings = normalizeOpsSettings({
    attendance: {
      reportExclusions: {
        attendance: [{ employee_no: 'ST 1001', full_name: 'Excluded Att', reason: 'Exempt' }],
        driverSalary: [{ employee_no: 'DR 2001', full_name: 'Driver Excl', reason: 'Outsourced' }]
      }
    }
  });

  const empAtt = { employee_no: 'ST 1001', full_name: 'Excluded Att' };
  assert.equal(isEmployeeExcludedFromReport(empAtt, settings, 'attendance'), true);
  assert.equal(isEmployeeExcludedFromReport(empAtt, settings, 'mealAllowance'), false);

  const drivers = [
    { employee_no: 'DR 2001', full_name: 'Driver Excl', position: 'Driver', status: 'Aktif' },
    { employee_no: 'DR 2002', full_name: 'Driver Active', position: 'Driver', status: 'Aktif' }
  ];
  const eligibleSalary = getEligibleDrivers(drivers, settings, { reportKey: 'driverSalary' });
  const eligibleChecksheet = getEligibleDrivers(drivers, settings, { reportKey: 'driverChecksheet' });
  assert.deepEqual(eligibleSalary.map(d => d.employee_no), ['DR 2002']);
  assert.deepEqual(eligibleChecksheet.map(d => d.employee_no).sort(), ['DR 2001', 'DR 2002']);
});

test('Phase 59 CP-6 & CP-7: Reholz normalization (P & Menunggu Persetujuan), completeness merge & Attendance rules', async () => {
  const { mapReholzLiveStatusCode, isReholzPendingApprovalRecord, mergeAttendanceEventLists } = await import('../assets/js/reholz-sync.js');
  const { normalizeStaffAttendanceCode, processStaffAttendancePeriod } = await import('../assets/js/attendance-logic.js');
  const { normalizeOpsSettings } = await import('../assets/js/ops-settings-logic.js');

  assert.equal(isReholzPendingApprovalRecord({ status_approval: 'Menunggu Persetujuan' }), true);
  assert.equal(mapReholzLiveStatusCode({ status_approval: 'Pending Approval', jam_masuk: '08:05' }), 'MENUNGGU_PERSETUJUAN');

  assert.equal(mapReholzLiveStatusCode({ time_off: 'SDL P' }), 'P');
  assert.equal(mapReholzLiveStatusCode({ kode_absen: 'P2' }), 'P');
  assert.equal(normalizeStaffAttendanceCode('SDL P', { isReholz: true }), 'P');
  assert.equal(normalizeStaffAttendanceCode('PIKET', { isReholz: true }), 'P');

  const merged = mergeAttendanceEventLists(
    [{ employee_no: 'RH 01', employee_name: 'Rina', work_date: '2026-12-07', check_in: '07:55:00', check_out: '', raw_code: 'H', source_type: 'attendance_upload' }],
    [{ employee_no: 'RH 01', employee_name: 'Rina', work_date: '2026-12-07', check_in: '07:55:00', check_out: '17:05:00', raw_code: 'H', source_type: 'reholz_live' }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].check_in, '07:55:00');
  assert.equal(merged[0].check_out, '17:05:00');

  const settings = normalizeOpsSettings({});
  const result = processStaffAttendancePeriod({
    periodKey: '2026-12',
    dateRange: { startDate: '2026-12-06', endDate: '2026-12-07' },
    employees: [
      { id: 'e1', employee_no: 'DR 01', full_name: 'Budi Driver', position: 'Driver', company_entity: 'MMB', home_base: 'PASURUAN', join_date: '2025-01-01', status: 'Aktif' }
    ],
    calendarDays: [
      { cal_date: '2026-12-06', day_kind: 'SUNDAY', is_holiday: false },
      { cal_date: '2026-12-07', day_kind: 'WORKDAY', is_holiday: false }
    ],
    rawEvents: [
      { employee_no: 'DR 01', work_date: '2026-12-06', check_in: '09:30:00', check_out: '13:00:00', source_type: 'attendance_upload' },
      { employee_no: 'DR 01', work_date: '2026-12-07', check_in: '08:20:00', check_out: '17:00:00', source_type: 'attendance_upload' }
    ],
    existingReviews: [
      { employee_no: 'DR 01', work_date: '2026-12-07', final_code: 'CT', is_confirmed: true }
    ],
    settings
  });
  assert.equal(result.summaries.length, 1);
  const sundayCell = result.summaries[0].days.find(d => d.work_date === '2026-12-06');
  const mondayCell = result.summaries[0].days.find(d => d.work_date === '2026-12-07');
  assert.equal(sundayCell.code, 'P');
  assert.equal(mondayCell.code, 'CT');
  assert.equal(mondayCell.is_confirmed, true);

  const attViewsSrc = readFile('assets/js/views/ops-staff-views.js');
  assert.match(attViewsSrc, /d\.code === 'PERLU_PEMERIKSAAN_HR'/);
  assert.match(attViewsSrc, /getStaffEmployeesList\(ctx,\s*state\.settings,\s*entityFilter,\s*true\)/);
});

test('Phase 59 CP-8: Reports > Attendance red box on <= H-1 "-" cells & hourglass for Reholz pending', () => {
  const staffViewsSrc = readFile('assets/js/views/ops-staff-views.js');
  assert.match(staffViewsSrc, /att-cell-missing-red/);
  assert.match(staffViewsSrc, /att-cell-pending-reholz/);
  assert.match(staffViewsSrc, /⏳/);
  assert.match(staffViewsSrc, /renderHolidayDutyReportView/);

  const cssSrc = readFile('assets/css/workspace.css');
  assert.match(cssSrc, /\.att-cell-missing-red/);
  assert.match(cssSrc, /\.att-cell-pending-reholz/);
});

test('Phase 59 CP-9: Driver Time Checksheets clickable editor popup applies S/I/O/R overrides accurately', async () => {
  const {
    buildDriverTimeChecksheetData,
    applyDriverChecksheetOverrides,
    getDriverPeriodWindow,
    normalizeDriverChecksheetCode
  } = await import('../assets/js/driver-logic.js');
  const { normalizeOpsSettings } = await import('../assets/js/ops-settings-logic.js');

  assert.equal(normalizeDriverChecksheetCode('s'), 'S');
  assert.equal(normalizeDriverChecksheetCode('r'), 'R');
  assert.equal(normalizeDriverChecksheetCode('X'), '');

  const settings = normalizeOpsSettings({});
  const driver = { employee_no: 'DR 99', full_name: 'Santoso', position: 'Driver', status: 'Aktif' };
  const periodWindow = getDriverPeriodWindow('2026-12', 'P1');
  const cs = buildDriverTimeChecksheetData({
    driver,
    periodWindow,
    driverDayRows: [
      {
        work_date: '2026-12-07',
        effectiveIn: '08:00',
        effectiveOut: '18:00',
        punchIn: '08:00',
        punchOut: '18:00',
        sourceUsed: 'attendance_machine',
        schedules: [],
        metrics: { totalMinutes: 600 },
        bySection: {}
      }
    ],
    calendarMap: new Map(),
    settings
  });
  const monMeta = cs.dayMeta.find(d => d.dateStr === '2026-12-07');
  assert.ok(monMeta);

  const overrides = {
    DR99: {
      '2026-12-07': {
        slot_06: 'I', // out of window -> must be ignored
        slot_08: 'S',
        slot_09: 'S',
        slot_10: 'I',
        slot_11: 'O',
        slot_12: 'O',
        slot_13: 'R',
        slot_14: 'S',
        slot_15: 'S',
        slot_16: 'O',
        slot_17_end: 'R'
      },
      '2026-12-08': {
        slot_08: 'R' // absent day -> must be ignored
      }
    }
  };
  const updated = applyDriverChecksheetOverrides(cs, overrides, settings);
  assert.equal(updated.hasManualOverrides, true);
  const monIdx = updated.dayMeta.findIndex(d => d.dateStr === '2026-12-07');
  const tueIdx = updated.dayMeta.findIndex(d => d.dateStr === '2026-12-08');
  const slot06 = updated.timeRows.find(r => r.id === 'slot_06');
  assert.equal(slot06.cells[monIdx], '');
  assert.equal(updated.timeRows.find(r => r.id === 'slot_08').cells[tueIdx], '');
  const normBySec = Object.fromEntries(updated.normalRows.map(r => [r.section, Number(r.dailyValues[monIdx] || 0)]));
  const otBySec = Object.fromEntries(updated.overtimeRows.map(r => [r.section, Number(r.dailyValues[monIdx] || 0)]));
  assert.deepEqual(normBySec, { Support: 0.5, Indoor: 0.13, Outdoor: 0.25, Radin: 0.13 });
  assert.deepEqual(otBySec, { Support: 0, Indoor: 0, Outdoor: 1, Radin: 1 });

  const drvReportsSrc = readFile('assets/js/driver-reports.js');
  const drvViewsSrc = readFile('assets/js/views/ops-driver-views.js');
  assert.match(drvReportsSrc, /openDriverChecksheetEditModal/);
  assert.match(drvReportsSrc, /DRIVER_CHECKSHEET_OVERRIDES_KEY/);
  assert.match(drvViewsSrc, /DRIVER_CHECKSHEET_OVERRIDES_KEY/);
});

test('Phase 59 CP-10: Clean categorized Settings with reportExclusions & Reholz read-only section', () => {
  const settingsViewSrc = readFile('assets/js/views/ops-settings-views.js');
  assert.match(settingsViewSrc, /ops-settings-layout/);
  assert.match(settingsViewSrc, /data-panel="reportExclusions"/);
  assert.match(settingsViewSrc, /data-panel="integrations"/);
  assert.match(settingsViewSrc, /id="set-reholz-enabled"/);
  assert.match(settingsViewSrc, /hrms:\s*'integrations'/);
  assert.doesNotMatch(settingsViewSrc, /resetReholzSafely/);
});
