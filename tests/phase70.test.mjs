import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizePeriodManifest,
  extractPeriodManifestFromWatermarks,
  diffPeriodManifest,
  isPeriodColdCandidate,
  createSwrResourceStore
} from '../assets/js/data-store.js';
import {
  getStaffCalcSettingsSig,
  getDriverCalcSettingsSig,
  getPaCalcSettingsSig,
  splitDriverChecksheetOverridesByMonth,
  mergeDriverChecksheetOverrideMaps,
  staffCacheKeyMatchesPeriods,
  driverCacheKeyMatchesPeriods
} from '../assets/js/views/ops-core.js';
import { DEFAULT_OPS_SETTINGS } from '../assets/js/ops-settings-logic.js';
import {
  isReholzDayFinalized,
  collectPendingDates,
  enumerateIsoDates
} from '../assets/js/reholz-sync.js';
import {
  computeOutboxBackoffMs,
  isOutboxNetworkError,
  enqueueOutboxMutation,
  getOutboxQueueSync,
  getOutboxConflictsSync,
  getOutboxConflict,
  dismissOutboxConflict,
  detectChecksheetMonthMergeAndConflict,
  flushOutboxQueue,
  resolveOutboxConflictOverwrite,
  applyOutboxToStaffComputed,
  applyOutboxToStaffMeal,
  resetOutboxForTests
} from '../assets/js/outbox.js';

test('CP-70.1: period manifest migration, normalization, diffing, and cold period candidacy', () => {
  const sql = fs.readFileSync('database/migrations/20261226_phase70_period_revisions_manifest.sql', 'utf8');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.ops_period_revisions'));
  assert.ok(sql.includes('get_ops_period_revisions_rpc'));
  assert.ok(sql.includes('mark_ops_period_posted_rpc'));
  assert.ok(sql.includes('bump_ops_period_revision'));

  const prev = normalizePeriodManifest({
    revisions: {
      'staff_comp::2026-11': { domain: 'staff_comp', period_key: '2026-11', rev: 3, is_posted: true, updated_at: '2026-12-01T00:00:00Z' },
      'staff_comp::2026-12': { domain: 'staff_comp', period_key: '2026-12', rev: 7, is_posted: false, updated_at: '2026-12-26T00:00:00Z' }
    }
  });
  const next = extractPeriodManifestFromWatermarks({
    period_revisions: {
      'staff_comp::2026-11': { domain: 'staff_comp', period_key: '2026-11', rev: 3, is_posted: true, updated_at: '2026-12-01T00:00:00Z' },
      'staff_comp::2026-12': { domain: 'staff_comp', period_key: '2026-12', rev: 8, is_posted: false, updated_at: '2026-12-26T01:00:00Z' }
    }
  });
  const diff = diffPeriodManifest(prev, next);
  assert.equal(diff.length, 1);
  assert.equal(diff[0].domain, 'staff_comp');
  assert.equal(diff[0].period_key, '2026-12');
  assert.equal(diff[0].nextRev, 8);

  assert.equal(isPeriodColdCandidate('2026-11', { todayIso: '2026-12-26', manifestEntry: { is_posted: true } }), true);
  assert.equal(isPeriodColdCandidate('2026-10', { todayIso: '2026-12-26' }), true);
  assert.equal(isPeriodColdCandidate('2026-12', { todayIso: '2026-12-26' }), false);
});

test('CP-70.2: ops-core splits ops_state_snapshot into partitioned keys and keeps rawEvents out of Reports', () => {
  const src = fs.readFileSync('assets/js/views/ops-core.js', 'utf8');
  assert.ok(src.includes("const OPS_PART_PREFIX = 'ops_part::';"));
  assert.ok(src.includes('persistOpsStatePartitions'));
  assert.ok(src.includes('readOpsStatePartitionsFromIdb'));
  assert.ok(src.includes('loadRawEventsOnDemand'));
  assert.ok(src.includes('cacheDelete(OPS_STATE_IDB_KEY)'));
  assert.ok(src.includes("state.rawEvents = [];"));
  assert.ok(!src.includes("from './cache.js?v=0'"));

  const staffViewSrc = fs.readFileSync('assets/js/views/ops-staff-views.js', 'utf8');
  assert.ok(staffViewSrc.includes('loadRawEventsOnDemand'));
});

test('CP-70.3: calc-only settings sigs ignore display fields, checksheet splits by month, & period eviction is granular', async () => {
  const base = JSON.parse(JSON.stringify(DEFAULT_OPS_SETTINGS));
  const editedSignatories = JSON.parse(JSON.stringify(DEFAULT_OPS_SETTINGS));
  editedSignatories.driver.signatories = { leftName: 'Direktur Baru', leftTitle: 'GM', rightName: 'Admin Baru', rightTitle: 'HRGA' };
  editedSignatories.reportLocationLabel = 'Sidoarjo';
  assert.equal(getStaffCalcSettingsSig(base), getStaffCalcSettingsSig(editedSignatories));
  assert.equal(getDriverCalcSettingsSig(base), getDriverCalcSettingsSig(editedSignatories));
  assert.equal(getPaCalcSettingsSig(base), getPaCalcSettingsSig(editedSignatories));

  const editedTariff = JSON.parse(JSON.stringify(DEFAULT_OPS_SETTINGS));
  editedTariff.driver.weekdayOvertimeTariff = [{ hours: 1, amount: 99999 }];
  assert.notEqual(getDriverCalcSettingsSig(base), getDriverCalcSettingsSig(editedTariff));
  assert.equal(getStaffCalcSettingsSig(base), getStaffCalcSettingsSig(editedTariff));

  const split = splitDriverChecksheetOverridesByMonth({
    DRV01: {
      '2026-11-10': { '08:00': 'S' },
      '2026-12-05': { '09:00': 'I' }
    }
  });
  assert.deepEqual([...split.keys()].sort(), ['2026-11', '2026-12']);
  const merged = mergeDriverChecksheetOverrideMaps(split.get('2026-11'), split.get('2026-12'));
  assert.equal(merged.DRV01['2026-11-10']['08:00'], 'S');
  assert.equal(merged.DRV01['2026-12-05']['09:00'], 'I');

  assert.equal(staffCacheKeyMatchesPeriods('2026-12-06|2027-01-05|ALL|report', ['2026-12'], DEFAULT_OPS_SETTINGS), true);
  assert.equal(staffCacheKeyMatchesPeriods('2026-11-06|2026-12-05|ALL|report', ['2026-12'], DEFAULT_OPS_SETTINGS), false);
  assert.equal(driverCacheKeyMatchesPeriods('live|2026-12|P2|drv_hash', ['2026-12']), true);
  assert.equal(driverCacheKeyMatchesPeriods('live|2026-11|P2|drv_hash', ['2026-12']), false);

  let fetches = 0;
  const store = createSwrResourceStore({ ttlMs: 10, swrMaxMs: 20, persistPrefix: 'test_cold_70::' });
  const a = await store.getOrFetch('cold_k', async () => { fetches += 1; return { ok: true }; }, { periodRev: '5', coldImmutable: true });
  const b = await store.getOrFetch('cold_k', async () => { fetches += 1; return { ok: false }; }, { periodRev: '5', coldImmutable: true });
  assert.equal(fetches, 1);
  assert.deepEqual(a, { ok: true });
  assert.deepEqual(b, { ok: true });
  // Bumping server periodRev replaces only this key
  const c = await store.getOrFetch('cold_k', async () => { fetches += 1; return { ok: 'updated' }; }, { periodRev: '6', coldImmutable: true });
  assert.equal(fetches, 2);
  assert.deepEqual(c, { ok: 'updated' });
});

test('CP-70.4: ReHolz finalized day detection skips complete past days and never drops pending or incomplete days', () => {
  const days = enumerateIsoDates('2026-12-10', '2026-12-12');
  assert.deepEqual(days, ['2026-12-10', '2026-12-11', '2026-12-12']);

  const pendingSet = collectPendingDates([
    { start_date: '2026-12-14', end_date: '2026-12-15', status_atasan: 'PENDING' }
  ], [
    { date: '2026-12-11', status_approval: 'MENUNGGU_PERSETUJUAN' }
  ]);
  assert.equal(pendingSet.has('2026-12-11'), true);
  assert.equal(pendingSet.has('2026-12-14'), true);
  assert.equal(pendingSet.has('2026-12-15'), true);

  // Past day with complete in/out punches and no pending -> finalized COLD
  assert.equal(isReholzDayFinalized([
    { employee_id: 'E1', date: '2026-12-10', type: 'CLOCK IN', time: '08:00', status_approval: 'VALID' },
    { employee_id: 'E1', date: '2026-12-10', type: 'CLOCK OUT', time: '17:00', status_approval: 'VALID' }
  ], '2026-12-10', '2026-12-26', { pendingDates: pendingSet }), true);

  // Same punches but in pendingSet -> NOT finalized
  assert.equal(isReholzDayFinalized([
    { employee_id: 'E1', date: '2026-12-11', type: 'CLOCK IN', time: '08:00', status_approval: 'VALID' },
    { employee_id: 'E1', date: '2026-12-11', type: 'CLOCK OUT', time: '17:00', status_approval: 'VALID' }
  ], '2026-12-11', '2026-12-26', { pendingDates: pendingSet }), false);

  // Missing clock_out on past workday -> NOT finalized
  assert.equal(isReholzDayFinalized([
    { employee_id: 'E1', date: '2026-12-10', type: 'CLOCK IN', time: '08:00', status_approval: 'VALID' }
  ], '2026-12-10', '2026-12-26', { pendingDates: new Set() }), false);

  // Today -> never finalized (WARM)
  assert.equal(isReholzDayFinalized([
    { employee_id: 'E1', date: '2026-12-26', type: 'CLOCK IN', time: '08:00', status_approval: 'VALID' },
    { employee_id: 'E1', date: '2026-12-26', type: 'CLOCK OUT', time: '17:00', status_approval: 'VALID' }
  ], '2026-12-26', '2026-12-26', { pendingDates: new Set() }), false);

  const rhSrc = fs.readFileSync('assets/js/reholz-sync.js', 'utf8');
  assert.ok(!/\.from\([^)]*\)\.(insert|upsert|update|delete)\(/.test(rhSrc), 'ReHolz remains 100% read-only');
});

test('CP-70.5: outbox queues, coalesces earliest baseUpdatedAt, retries on network error, detects per-cell conflicts, and merges checksheet slots', async () => {
  resetOutboxForTests();
  assert.equal(computeOutboxBackoffMs(0), 2000);
  assert.equal(computeOutboxBackoffMs(1), 4000);
  assert.equal(computeOutboxBackoffMs(10), 30000);
  assert.equal(isOutboxNetworkError(new Error('Failed to fetch')), true);
  assert.equal(isOutboxNetworkError(new Error('permission denied')), false);

  // Enqueue twice for same cell: keeps earliest baseUpdatedAt
  await enqueueOutboxMutation({
    entityType: 'staff_review',
    opKey: 'rev::101::2026-12-20',
    periodKey: '2026-12',
    table: 'staff_attendance_reviews',
    op: 'upsert',
    payload: { employee_no: '101', work_date: '2026-12-20', final_code: 'I', is_confirmed: true },
    baseUpdatedAt: '2026-12-20T08:00:00Z'
  });
  await enqueueOutboxMutation({
    entityType: 'staff_review',
    opKey: 'rev::101::2026-12-20',
    periodKey: '2026-12',
    table: 'staff_attendance_reviews',
    op: 'upsert',
    payload: { employee_no: '101', work_date: '2026-12-20', final_code: 'S', is_confirmed: true },
    baseUpdatedAt: '2026-12-20T09:00:00Z'
  });
  const q = getOutboxQueueSync();
  assert.equal(q.length, 1);
  assert.equal(q[0].baseUpdatedAt, '2026-12-20T08:00:00Z');
  assert.equal(q[0].payload.final_code, 'S');

  // Overlay queued edit onto computed report payload
  const patchedComp = applyOutboxToStaffComputed({
    summaries: [{
      employee_no: '101',
      counts: { H: 0, S: 0, PERLU_PEMERIKSAAN_HR: 1 },
      days: [{ work_date: '2026-12-20', code: 'PERLU_PEMERIKSAAN_HR', is_confirmed: false }]
    }]
  });
  assert.equal(patchedComp.summaries[0].days[0].code, 'S');
  assert.equal(patchedComp.summaries[0].days[0].is_confirmed, true);
  assert.equal(patchedComp.summaries[0].counts.S, 1);

  // Network failure retains queue item with incremented retryCount
  const netFailSb = {
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ error: new Error('Failed to fetch') }) }) }) })
    })
  };
  const netRes = await flushOutboxQueue({ isDemoMode: false, supabase: netFailSb }, { force: true, allowWhenNavigatorOffline: true });
  assert.equal(netRes.offline, true);
  assert.equal(getOutboxQueueSync().length, 1);
  assert.equal(getOutboxQueueSync()[0].retryCount, 1);

  // Server changed by another admin -> conflict detected without silent overwrite
  let upsertCalled = false;
  const conflictSb = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { employee_no: '101', work_date: '2026-12-20', final_code: 'CT', is_confirmed: true, updated_at: '2026-12-20T10:30:00Z' }
            })
          })
        })
      }),
      upsert: async () => { upsertCalled = true; return { error: null }; }
    })
  };
  const confRes = await flushOutboxQueue({ isDemoMode: false, supabase: conflictSb }, { force: true, allowWhenNavigatorOffline: true });
  assert.equal(upsertCalled, false);
  assert.equal(confRes.conflicts, 1);
  assert.ok(getOutboxConflict('rev::101::2026-12-20'));

  // Force overwrite resolution succeeds
  const ovRes = await resolveOutboxConflictOverwrite('rev::101::2026-12-20', { isDemoMode: false, supabase: conflictSb });
  assert.equal(upsertCalled, true);
  assert.equal(ovRes.flushed, 1);
  assert.equal(Object.keys(getOutboxConflictsSync()).length, 0);

  // Checksheet 3-way merge: non-conflicting slots across different dates/drivers merge cleanly
  const cleanMerge = detectChecksheetMonthMergeAndConflict({
    baseEmpOv: { '2026-12-01': { '08:00': '' } },
    nextEmpOv: { '2026-12-01': { '08:00': 'S' } },
    serverMap: {
      DRV01: { '2026-12-02': { '09:00': 'I' } },
      DRV02: { '2026-12-01': { '08:00': 'O' } }
    },
    nik: 'DRV01'
  });
  assert.equal(cleanMerge.ok, true);
  assert.equal(cleanMerge.mergedMonthMap.DRV01['2026-12-01']['08:00'], 'S');
  assert.equal(cleanMerge.mergedMonthMap.DRV01['2026-12-02']['09:00'], 'I');
  assert.equal(cleanMerge.mergedMonthMap.DRV02['2026-12-01']['08:00'], 'O');

  // Same cell changed by another admin -> conflict reported
  const cellConflict = detectChecksheetMonthMergeAndConflict({
    baseEmpOv: { '2026-12-01': { '08:00': 'I' } },
    nextEmpOv: { '2026-12-01': { '08:00': 'S' } },
    serverMap: { DRV01: { '2026-12-01': { '08:00': 'O' } } },
    nik: 'DRV01'
  });
  assert.equal(cellConflict.ok, false);
  assert.equal(cellConflict.conflicts.length, 1);
  assert.equal(cellConflict.conflicts[0].serverVal, 'O');

  // Meal overlay patch
  await enqueueOutboxMutation({
    entityType: 'staff_meal',
    opKey: 'meal::101::2026-12-20',
    periodKey: '2026-12',
    table: 'staff_meal_overrides',
    op: 'upsert',
    payload: { id: 'meal-101-2026-12-20', employee_no: '101', work_date: '2026-12-20', eligible: true, updated_at: '2026-12-20T12:00:00Z' }
  });
  const patchedMeal = applyOutboxToStaffMeal({
    rows: [{
      employee_no: '101',
      rate: 25000,
      days: [{ dateStr: '2026-12-20', eligible: false, amount: 0, ekstraMealAmount: 0, combinedAmount: 0 }]
    }]
  }, DEFAULT_OPS_SETTINGS);
  assert.equal(patchedMeal.rows[0].days[0].eligible, true);
  assert.equal(patchedMeal.rows[0].totalEligibleDays, 1);
  assert.equal(patchedMeal.rows[0].totalAmount, 25000);

  await dismissOutboxConflict('non-existent');
  resetOutboxForTests();
});
