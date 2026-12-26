import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readFile = rel => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

test('Phase 66 CP-1: ITB maps to I by default across normalization, ReHolz mapping, and monitoring aggregation', async () => {
  const { normalizeReholzAttendanceCode, normalizeStaffAttendanceCode } = await import('../assets/js/attendance-logic.js');
  const { mapReholzLiveStatusCode, aggregateReholzMonitoringRecords } = await import('../assets/js/reholz-sync.js');

  assert.equal(normalizeReholzAttendanceCode('ITB'), 'I');
  assert.equal(normalizeReholzAttendanceCode('itb'), 'I');
  assert.equal(normalizeStaffAttendanceCode('ITB', { isReholz: true }), 'I');
  assert.equal(normalizeStaffAttendanceCode('ITB', { isReholz: false }), 'I');

  assert.equal(mapReholzLiveStatusCode({ time_off: 'ITB', status_approval: 'VALID' }), 'I');
  assert.equal(mapReholzLiveStatusCode({ kode_cuti: 'ITB', status_approval: 'APPROVED' }), 'I');
  assert.equal(mapReholzLiveStatusCode({ ket: 'ITB' }), 'I');
  // Punched row with free-text ket should stay H, not be coerced into CI
  assert.equal(mapReholzLiveStatusCode({ jam_masuk: '07:20', ket: 'Terlambat macet di tol' }), 'H');

  const events = aggregateReholzMonitoringRecords(
    [
      {
        employee_id: 'R-101',
        employee_name: 'Siti Aminah',
        date: '2026-12-21',
        time_off: 'ITB',
        status_approval: 'VALID'
      }
    ],
    new Map(),
    { byNik: new Map(), byName: new Map() },
    new Map()
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].raw_code, 'I');
  assert.equal(events[0].source_status, 'I');
  assert.equal(events[0].raw_payload.reholzRawCode, 'ITB');
});

test('Phase 66 CP-2: Flexible codeMappings & unknown fallback in Settings normalize dynamically', async () => {
  const {
    ATTENDANCE_CODE_MAPPING_ORDER,
    normalizeOpsSettings,
    getAttendanceCodeMappings
  } = await import('../assets/js/ops-settings-logic.js');
  const { normalizeReholzAttendanceCode, normalizeStaffAttendanceCode } = await import('../assets/js/attendance-logic.js');

  assert.deepEqual(
    ATTENDANCE_CODE_MAPPING_ORDER,
    ['H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'OFF', 'DS', 'PG', 'MENUNGGU_PERSETUJUAN']
  );

  const customSettings = normalizeOpsSettings({
    attendance: {
      codeMappings: {
        S: ['S', 'ITB']
      },
      reholzUnknownCodeTarget: 'PG'
    }
  });

  const resolvedMappings = getAttendanceCodeMappings(customSettings);
  assert.equal(resolvedMappings.S.includes('ITB'), true);
  assert.equal(resolvedMappings.I.includes('ITB'), false);
  assert.equal(normalizeReholzAttendanceCode('ITB', customSettings), 'S');
  assert.equal(normalizeStaffAttendanceCode('ITB', { isReholz: false, settings: customSettings }), 'S');
  assert.equal(normalizeReholzAttendanceCode('KODE_BARU', customSettings), 'PG');

  const rawSettings = normalizeOpsSettings({
    attendance: { reholzUnknownCodeTarget: 'RAW' }
  });
  assert.equal(normalizeReholzAttendanceCode('KODE_BARU', rawSettings), 'KODE_BARU');
});

test('Phase 66 CP-3: RPC hydration & ReHolz live overlays normalize ITB -> I, recompute counts/meal, and respect confirmed HR locks', async () => {
  const { normalizeOpsSettings } = await import('../assets/js/ops-settings-logic.js');
  const {
    hydrateStaffComputedRpcPayload,
    hydrateStaffMealRpcPayload,
    overlayReholzLiveOntoComputed,
    overlayReholzLiveOntoMeal
  } = await import('../assets/js/views/ops-core.js');

  const settings = normalizeOpsSettings({});
  const computedRpc = hydrateStaffComputedRpcPayload({
    window: {
      holidayDates: [],
      dayMeta: [{ dateStr: '2026-12-21', dayNum: 21, monthNum: 12, dayShort: 'Sen', isSunday: false, isHoliday: false, isOffDay: false }]
    },
    summaries: [
      {
        employee_no: 'RD 1001',
        employee_name: 'Karyawan ReHolz',
        company_entity: 'PT. RADIN MITRA LESTARI',
        counts: { H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0, P: 0, CT: 0, CI: 0, PC: 0, L: 0, DS: 0, PG: 0, PENDING: 0 },
        days: [
          { work_date: '2026-12-21', code: 'ITB', is_confirmed: false, source_type: 'reholz_live' }
        ]
      }
    ]
  }, settings);

  assert.equal(computedRpc.summaries[0].days[0].code, 'I');
  assert.equal(computedRpc.summaries[0].counts.I, 1);

  const mealRpc = hydrateStaffMealRpcPayload({
    window: {
      holidayDates: [],
      dayMeta: [{ dateStr: '2026-12-21', dayNum: 21, monthNum: 12, dayShort: 'Sen', isSunday: false, isHoliday: false, isOffDay: false }]
    },
    rows: [
      {
        employee_no: 'RD 1001',
        employee_name: 'Karyawan ReHolz',
        company_entity: 'PT. RADIN MITRA LESTARI',
        days: [
          {
            work_date: '2026-12-21',
            attCode: 'ITB',
            eligible: true,
            amount: 10000,
            mealAmount: 10000,
            manualOverride: false,
            source_type: 'reholz_live'
          }
        ]
      }
    ],
    dailyTotals: [{ dateStr: '2026-12-21', eligibleCount: 1, totalAmount: 10000 }],
    grandTotalEligibleDays: 1,
    grandTotalAmount: 10000
  }, settings);

  assert.equal(mealRpc.rows[0].days[0].attCode, 'I');
  assert.equal(mealRpc.rows[0].days[0].eligible, false);
  assert.equal(mealRpc.rows[0].days[0].amount, 0);
  assert.equal(mealRpc.rows[0].totalAmount, 0);
  assert.equal(mealRpc.dailyTotals[0].totalAmount, 0);
  assert.equal(mealRpc.grandTotalAmount, 0);

  // Overlay ReHolz live event with custom Settings mapping (ITB -> S) & confirmed day protection
  const customSettings = normalizeOpsSettings({ attendance: { codeMappings: { S: ['S', 'ITB'] } } });
  const overlaidComputed = overlayReholzLiveOntoComputed({
    summaries: [
      {
        employee_no: 'RD 1002',
        company_entity: 'REHOLZ',
        counts: { H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0, P: 0, CT: 0, CI: 0, PC: 0, L: 0, DS: 0, PG: 0, PENDING: 0 },
        days: [
          { work_date: '2026-12-21', code: 'PERLU_PEMERIKSAAN_HR', is_confirmed: false, isOffDay: false },
          { work_date: '2026-12-22', code: 'H', is_confirmed: true, isOffDay: false }
        ]
      }
    ]
  }, [
    {
      employee_no: 'RD 1002',
      work_date: '2026-12-21',
      raw_code: 'I',
      source_status: 'I',
      source_type: 'reholz_live',
      raw_payload: { reholzRawCode: 'ITB' }
    },
    {
      employee_no: 'RD 1002',
      work_date: '2026-12-22',
      raw_code: 'I',
      source_status: 'I',
      source_type: 'reholz_live',
      raw_payload: { reholzRawCode: 'ITB' }
    }
  ], customSettings);

  assert.equal(overlaidComputed.summaries[0].days[0].code, 'S');
  assert.equal(overlaidComputed.summaries[0].counts.S, 1);
  assert.equal(overlaidComputed.summaries[0].days[1].code, 'H');

  const overlaidMeal = overlayReholzLiveOntoMeal({
    rows: [
      {
        employee_no: 'RD 1002',
        company_entity: 'REHOLZ',
        days: [
          { work_date: '2026-12-21', attCode: 'ITB', eligible: true, amount: 7500, mealAmount: 7500, manualOverride: false, isOffDay: false }
        ]
      }
    ],
    dailyTotals: [{ dateStr: '2026-12-21', eligibleCount: 1, totalAmount: 7500 }]
  }, [], customSettings);

  assert.equal(overlaidMeal.rows[0].days[0].attCode, 'S');
  assert.equal(overlaidMeal.rows[0].days[0].eligible, false);
  assert.equal(overlaidMeal.rows[0].days[0].amount, 0);
  assert.equal(overlaidMeal.grandTotalAmount, 0);
});

test('Phase 66 CP-4: Settings exposes unified code mapping UI & Performance Appraisal moved under Reports -> Holiday Duty', async () => {
  const settingsView = readFile('assets/js/views/ops-settings-views.js');
  assert.match(settingsView, /id="set-att-reholz-unknown"/);
  assert.match(settingsView, /id="set-att-map-\$\{c\}"/);
  assert.match(settingsView, /id="set-att-cb-\$\{c\}"/);
  assert.match(settingsView, /Kamus &amp; Pemetaan Kode Kehadiran/);
  assert.doesNotMatch(settingsView, /<h3>Kamus Kode Kehadiran/);

  const indexHtml = readFile('index.html');
  const opsMatch = indexHtml.match(/id="subgroup-operations"[\s\S]*?<\/div>/);
  const repMatch = indexHtml.match(/id="subgroup-reports"[\s\S]*?<\/div>/);
  assert.ok(opsMatch && repMatch);
  assert.doesNotMatch(opsMatch[0], /data-view="performanceAppraisal"/);
  assert.match(repMatch[0], /data-view="holidayDutyReport"[\s\S]*?data-view="performanceAppraisal"/);

  const { PORTAL_MENU_GROUPS } = await import('../assets/js/workspace-logic.js');
  const attGroup = PORTAL_MENU_GROUPS.find(g => g.id === 'attendance');
  assert.ok(attGroup);
  const views = attGroup.items.map(i => i.view);
  const hdIdx = views.indexOf('holidayDutyReport');
  const paIdx = views.indexOf('performanceAppraisal');
  assert.ok(hdIdx >= 0 && paIdx === hdIdx + 1);
  assert.equal(attGroup.items[paIdx].label, 'Reports · Performance Appraisal');
});
