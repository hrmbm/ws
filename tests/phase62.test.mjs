import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_OPS_SETTINGS,
  normalizeOpsSettings
} from '../assets/js/ops-settings-logic.js';
import {
  isEmployeeExcludedFromAttendance,
  resolveStaffDayMealEligibility,
  processStaffAttendancePeriod
} from '../assets/js/attendance-logic.js';
import {
  computeDriverDayMealAllowance,
  getEligibleDrivers
} from '../assets/js/driver-logic.js';
import {
  aggregateReholzMonitoringRecords,
  isReholzApprovedRecord,
  isReholzPendingApprovalRecord,
  mapReholzLiveStatusCode
} from '../assets/js/reholz-sync.js';

const BASE_SETTINGS = normalizeOpsSettings(DEFAULT_OPS_SETTINGS);

test('CP-62.3: ReHolz approved or explicit attendance codes are never downgraded to MENUNGGU_PERSETUJUAN', () => {
  assert.equal(isReholzApprovedRecord({ status_approval: 'VALID' }), true);
  assert.equal(isReholzApprovedRecord({ status_approval: 'DISETUJUI' }), true);
  assert.equal(isReholzApprovedRecord({ status_hr: 'APPROVED' }), true);
  assert.equal(isReholzPendingApprovalRecord({ status_approval: 'VALID', status_atasan: 'PENDING' }), false);
  assert.equal(mapReholzLiveStatusCode({ status_approval: 'VALID', type: 'CLOCK IN', jam_masuk: '07:20' }), 'H');
  assert.equal(mapReholzLiveStatusCode({ note: '[[RHATT=P]] [[RHMODE=PIKET]]', status_approval: 'PENDING' }), 'P');

  const events = aggregateReholzMonitoringRecords(
    [
      { employee_id: 'R1', employee_name: 'BUDI', date: '2026-12-18', type: 'CLOCK IN', time: '07:15', status_approval: 'VALID' },
      { employee_id: 'R1', employee_name: 'BUDI', date: '2026-12-18', type: 'CLOCK OUT', time: '17:05', status_approval: 'PENDING' },
      { employee_id: 'R2', employee_name: 'SITI', date: '2026-12-18', type: 'CLOCK IN', time: '07:30', status_approval: 'PENDING' }
    ],
    new Map([
      ['R1', { employee_id: 'R1', nama: 'BUDI' }],
      ['R2', { employee_id: 'R2', nama: 'SITI' }]
    ]),
    { byNik: new Map(), byName: new Map() },
    new Map()
  );
  const budi = events.find(e => e.employee_name === 'BUDI');
  const siti = events.find(e => e.employee_name === 'SITI');
  assert.equal(budi.raw_code, 'H');
  assert.equal(budi.raw_payload.isPendingApproval, false);
  assert.equal(siti.raw_code, 'MENUNGGU_PERSETUJUAN');
  assert.equal(siti.raw_payload.isPendingApproval, true);
});

test('CP-62.4: Driver flexible attendance (1 punch -> HR review, 2 punch -> H/P, empty -> L/OFF, no T/PA)', () => {
  const driver = {
    id: 'drv-1',
    employee_no: 'KT 120509',
    full_name: 'BUDI HARTOYO',
    department: 'GA',
    position: 'SOPIR',
    employment_status: 'PKWT',
    company_entity: 'MITRA',
    is_active: true
  };
  const out = processStaffAttendancePeriod({
    periodKey: '2026-12',
    employees: [driver],
    rawEvents: [
      // Friday single punch -> PERLU_PEMERIKSAAN_HR (no T/PA)
      { employee_no: 'KT 120509', employee_name: 'BUDI HARTOYO', work_date: '2026-12-18', check_in: '', check_out: '22:07', source_type: 'fingerprint' },
      // Sunday single punch -> PERLU_PEMERIKSAAN_HR
      { employee_no: 'KT 120509', employee_name: 'BUDI HARTOYO', work_date: '2026-12-06', check_in: '08:10', check_out: '', source_type: 'fingerprint' },
      // Monday late + complete punch -> H (never T/PA)
      { employee_no: 'KT 120509', employee_name: 'BUDI HARTOYO', work_date: '2026-12-14', check_in: '09:05', check_out: '17:30', source_type: 'fingerprint' },
      // Sunday complete punch -> P
      { employee_no: 'KT 120509', employee_name: 'BUDI HARTOYO', work_date: '2026-12-13', check_in: '07:30', check_out: '15:00', source_type: 'fingerprint' }
    ],
    calendarDays: [],
    holidaySchedules: [],
    leaveBalances: [],
    existingReviews: [],
    mealOverrides: [],
    settings: BASE_SETTINGS,
    dateRange: { startDate: '2026-12-06', endDate: '2026-12-20' }
  });
  const byDate = new Map(out.summaries[0].days.map(d => [d.work_date, d]));
  assert.equal(byDate.get('2026-12-18').code, 'PERLU_PEMERIKSAAN_HR');
  assert.equal(byDate.get('2026-12-06').code, 'PERLU_PEMERIKSAAN_HR');
  assert.equal(byDate.get('2026-12-14').code, 'H');
  assert.equal(byDate.get('2026-12-13').code, 'P');
  assert.equal(byDate.get('2026-12-16').code, 'L');
  assert.equal(byDate.get('2026-12-20').code, 'OFF');
  for (const d of out.summaries[0].days) {
    assert.notEqual(d.code, 'T');
    assert.notEqual(d.code, 'PA');
  }
});

test('CP-62.5: Simplified driver meal allowance (Rp 7.500 Mon-Fri incl. single punch, Rp 0 Sat/Sun/holiday, no Ekstra Meal)', () => {
  const settings = normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  assert.equal(settings.driver.driverMealExcludeSaturday, true);
  assert.equal(settings.driver.driverMealExcludeHolidays, true);

  assert.equal(computeDriverDayMealAllowance({ workDate: '2026-12-18', punchIn: '07:00', punchOut: '17:00', settings }).amount, 7500);
  assert.equal(computeDriverDayMealAllowance({ workDate: '2026-12-18', punchIn: '07:00', punchOut: '', settings }).amount, 7500);
  assert.equal(computeDriverDayMealAllowance({ workDate: '2026-12-18', punchIn: '', punchOut: '22:07', settings }).amount, 7500);
  assert.equal(computeDriverDayMealAllowance({ workDate: '2026-12-19', punchIn: '06:50', punchOut: '12:01', settings }).amount, 0); // Saturday
  assert.equal(computeDriverDayMealAllowance({ workDate: '2026-12-20', punchIn: '08:00', punchOut: '16:00', settings }).amount, 0); // Sunday
  assert.equal(computeDriverDayMealAllowance({ workDate: '2026-12-16', punchIn: '', punchOut: '', settings }).amount, 0); // Empty workday

  const drvEmp = { employee_no: 'KT 051164', full_name: 'SURYANTO', position: 'SOPIR', department: 'GA', company_entity: 'MITRA' };
  const fri = resolveStaffDayMealEligibility({ employee: drvEmp, workDate: '2026-12-18', dow: 5, isOffDay: false, attCode: 'H', checkIn: '', checkOut: '22:07', settings });
  const sat = resolveStaffDayMealEligibility({ employee: drvEmp, workDate: '2026-12-19', dow: 6, isOffDay: false, attCode: 'H', checkIn: '06:50', checkOut: '12:01', settings });
  const sun = resolveStaffDayMealEligibility({ employee: drvEmp, workDate: '2026-12-20', dow: 0, isOffDay: true, attCode: 'P', checkIn: '08:00', checkOut: '16:00', settings });
  assert.equal(fri.eligible, true);
  assert.equal(fri.amount, 7500);
  assert.equal(sat.eligible, false);
  assert.equal(sat.amount, 0);
  assert.equal(sun.eligible, false);
  assert.equal(sun.amount, 0);
});

test('CP-62.6: driver.excludedDriverNames does NOT exclude employees from general attendance reports', () => {
  const settings = normalizeOpsSettings({
    ...DEFAULT_OPS_SETTINGS,
    attendance: {
      ...DEFAULT_OPS_SETTINGS.attendance,
      excludedEmployees: [{ employee_no: 'ST 000000', full_name: 'TAN SYLVIA DEWI', reason: 'Direktur' }]
    },
    driver: {
      ...DEFAULT_OPS_SETTINGS.driver,
      excludedDriverNames: ['SIKUS']
    }
  });
  const sikus = { employee_no: 'ST 140807', full_name: 'SIKUS', position: 'SOPIR', department: 'GA', is_active: true, employment_status: 'PKWTT' };
  const sylvia = { employee_no: 'ST 000000', full_name: 'TAN SYLVIA DEWI', position: 'DIREKTUR', department: 'MGMT', is_active: true, employment_status: 'PKWTT' };
  const budi = { employee_no: 'KT 120509', full_name: 'BUDI HARTOYO', position: 'SOPIR', department: 'GA', is_active: true, employment_status: 'PKWT' };

  assert.equal(isEmployeeExcludedFromAttendance(sikus, settings), false);
  assert.equal(isEmployeeExcludedFromAttendance(sylvia, settings), true);
  const eligibleDrv = getEligibleDrivers([sikus, sylvia, budi], settings);
  assert.deepEqual(eligibleDrv.map(d => d.full_name), ['BUDI HARTOYO']);
});
