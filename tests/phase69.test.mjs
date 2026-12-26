import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateDriverPayrollPeriod } from '../assets/js/driver-logic.js';
import { createSwrResourceStore } from '../assets/js/data-store.js';
import { DEFAULT_OPS_SETTINGS } from '../assets/js/ops-settings-logic.js';

test('calculateDriverPayrollPeriod handles partial checksheetOverrides without throwing on non-overridden dates', () => {
  const drivers = [
    { id: 'd1', employee_no: 'DRV001', full_name: 'BUDI DRIVER', department: 'DRIVER', position: 'SOPIR' }
  ];
  const rawEvents = [
    { employee_no: 'DRV001', work_date: '2026-12-02', check_in: '08:00', check_out: '17:00', raw_code: 'H' },
    { employee_no: 'DRV001', work_date: '2026-12-03', check_in: '08:00', check_out: '18:00', raw_code: 'H' }
  ];
  const overrides = {
    DRV001: {
      '2026-12-02': { '08:00': 'S' }
    }
  };
  const result = calculateDriverPayrollPeriod({
    monthKey: '2026-12',
    halfPeriod: 'P1',
    drivers,
    schedules: [],
    rawEvents,
    reconciliations: [],
    adjustmentsByPeriod: {},
    checksheetOverrides: overrides,
    calendarDays: [],
    settings: DEFAULT_OPS_SETTINGS
  });
  assert.ok(result && Array.isArray(result.summaryRows));
  assert.equal(result.summaryRows.length, 1);
  assert.ok(Array.isArray(result.checksheets) && result.checksheets.length === 1);
});

test('createSwrResourceStore supports serializeForIdb and deserializeFromIdb hooks', async () => {
  const store = createSwrResourceStore({
    ttlMs: 10000,
    swrMaxMs: 20000,
    persistPrefix: 'test_phase69::',
    serializeForIdb: val => ({ __c: 1, x: val.x * 2 }),
    deserializeFromIdb: val => ({ x: val.x / 2 })
  });
  const got = await store.getOrFetch('k1', async () => ({ x: 21 }));
  assert.deepEqual(got, { x: 21 });
  const gotRam = await store.getOrFetch('k1', async () => ({ x: 99 }));
  assert.deepEqual(gotRam, { x: 21 });
});

test('ops-core removes p_days from MONTHLY_RECAP_SLIM_COLS and compacts PA/staff caches', () => {
  const src = fs.readFileSync('assets/js/views/ops-core.js', 'utf8');
  const m = src.match(/const MONTHLY_RECAP_SLIM_COLS = '([^']+)'/);
  assert.ok(m, 'MONTHLY_RECAP_SLIM_COLS should exist');
  assert.ok(!m[1].split(',').includes('p_days'), 'MONTHLY_RECAP_SLIM_COLS must not include non-existent p_days');
  assert.ok(src.includes('serializeForIdb: compactStaffCompForIdb'));
  assert.ok(src.includes('deserializeFromIdb: expandStaffCompFromIdb'));
  assert.ok(src.includes('serializeForIdb: compactStaffMealForIdb'));
  assert.ok(src.includes('buildOpsStateIdbMeta(state)'));
});

test('reholz-sync deduplicates inflight RPCs and slims window IDB snapshots', () => {
  const src = fs.readFileSync('assets/js/reholz-sync.js', 'utf8');
  assert.ok(src.includes('reholzAuthInflight'));
  assert.ok(src.includes('reholzDirInflight'));
  assert.ok(src.includes('reholzPendingInflight'));
  assert.ok(src.includes('reholzLeaveInflight'));
  assert.ok(src.includes('reholzMonitoringInflight'));
  assert.ok(src.includes('expectedSliceRev: 2'));
});

test('ops views guard async DOM writes with ctx.isNavCurrent()', () => {
  const adminSrc = fs.readFileSync('assets/js/admin.js', 'utf8');
  assert.ok(adminSrc.includes('isNavCurrent: () => navSeq === activeNavSeq'));
  for (const fp of [
    'assets/js/views/ops-staff-views.js',
    'assets/js/driver-reports.js',
    'assets/js/views/ops-pa-views.js',
    'assets/js/views/ops-assistance-views.js',
    'assets/js/views/ops-stationery-views.js',
    'assets/js/views/ops-settings-views.js'
  ]) {
    const s = fs.readFileSync(fp, 'utf8');
    assert.ok(s.includes('ctx?.isNavCurrent'), `${fp} should guard with ctx?.isNavCurrent`);
  }
});
