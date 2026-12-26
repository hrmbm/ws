import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  APP_BUILD,
  CACHE_SCHEMA_VERSION,
  stableHashString,
  broadcastCacheInvalidation,
  subscribeCacheInvalidation,
  OPS_WATERMARK_DOMAINS,
  computeDomainWatermarkSig,
  diffOpsWatermarks,
  createSwrResourceStore
} from '../assets/js/data-store.js';
import {
  getDomainWatermarkSig,
  fetchOpsWatermarks,
  reconcileOpsWithWatermarks,
  computeDriverPayrollDataSig,
  assistanceBundleStore,
  driverPayrollStore,
  invalidateAssistanceCache,
  invalidateDriverPayrollCache,
  invalidateOpsStateCache
} from '../assets/js/views/ops-core.js';

test('CP-68.5: data-store computes domain watermark signatures, detects diffs cleanly, and runs SWR store with IDB/RAM reconciliation', async () => {
  const wm1 = {
    attendance_raw_events: { count: 100, max_ts: '2026-12-25T10:00:00Z' },
    staff_attendance_reviews: { count: 5, max_ts: '2026-12-25T09:00:00Z' },
    staff_meal_overrides: { count: 2, max_ts: '2026-12-25T08:00:00Z' },
    stationery_items: { count: 40, max_ts: '2026-12-24T12:00:00Z' },
    stationery_movements: { count: 15, max_ts: '2026-12-24T12:00:00Z' },
    settings: {
      keys: {
        hrga_ops_settings_v1: '2026-12-25T07:00:00Z',
        hrga_driver_adjustments_v1: '2026-12-24T07:00:00Z',
        hrga_driver_checksheet_overrides_v1: '2026-12-24T07:00:00Z'
      }
    }
  };
  const wm2Same = JSON.parse(JSON.stringify(wm1));
  assert.deepEqual(diffOpsWatermarks(wm1, wm2Same), []);

  // Small edit on stationery_movements should invalidate ONLY stationery
  const wm3Stationery = JSON.parse(JSON.stringify(wm1));
  wm3Stationery.stationery_movements.count = 16;
  wm3Stationery.stationery_movements.max_ts = '2026-12-26T01:00:00Z';
  assert.deepEqual(diffOpsWatermarks(wm1, wm3Stationery), ['stationery']);

  // Settings change propagates across dependent domains without touching contracts/permissions
  const wm4Settings = JSON.parse(JSON.stringify(wm1));
  wm4Settings.settings.keys.hrga_ops_settings_v1 = '2026-12-26T02:00:00Z';
  const changedFromSettings = diffOpsWatermarks(wm1, wm4Settings);
  assert.ok(changedFromSettings.includes('settings'));
  assert.ok(changedFromSettings.includes('staff_comp'));
  assert.ok(changedFromSettings.includes('driver_payroll'));
  assert.ok(changedFromSettings.includes('pa'));
  assert.ok(!changedFromSettings.includes('contracts'));

  // SwrResourceStore deduplicates in-flight fetches & handles watermark mismatch background updates
  const store = createSwrResourceStore({ ttlMs: 60000, swrMaxMs: 300000, maxRamEntries: 4 });
  let fetchCount = 0;
  const fetcher = async () => {
    fetchCount += 1;
    await new Promise(r => setTimeout(r, 15));
    return { v: fetchCount, build: APP_BUILD, schema: CACHE_SCHEMA_VERSION };
  };
  const [a, b] = await Promise.all([
    store.getOrFetch('k1', fetcher, { watermarkSig: 'sig-1', settingsSig: 'set-1' }),
    store.getOrFetch('k1', fetcher, { watermarkSig: 'sig-1', settingsSig: 'set-1' })
  ]);
  assert.equal(fetchCount, 1);
  assert.deepEqual(a, b);

  // Matching signatures return warm RAM immediately with 0 fetches
  const warmHit = await store.getOrFetch('k1', fetcher, { watermarkSig: 'sig-1', settingsSig: 'set-1' });
  assert.equal(fetchCount, 1);
  assert.equal(warmHit.v, 1);

  // Watermark mismatch triggers non-blocking SWR background update and calls onBackgroundUpdate
  let bgUpdated = null;
  const swrHit = await store.getOrFetch('k1', fetcher, {
    watermarkSig: 'sig-2',
    settingsSig: 'set-1',
    onBackgroundUpdate: next => { bgUpdated = next; }
  });
  assert.equal(swrHit.v, 1);
  await new Promise(r => setTimeout(r, 40));
  assert.equal(fetchCount, 2);
  assert.equal(bgUpdated?.v, 2);

  // BroadcastChannel helper runs cleanly without keeping Node event loop alive
  let received = null;
  const unsub = subscribeCacheInvalidation(msg => { received = msg; });
  assert.equal(typeof unsub, 'function');
  const sent = broadcastCacheInvalidation(['stationery'], 'test');
  assert.equal(typeof sent, 'boolean');
  unsub();
  assert.equal(received, null); // BroadcastChannel posts across tabs, not same channel instance
  assert.ok(computeDomainWatermarkSig(wm1, OPS_WATERMARK_DOMAINS.driver_payroll));
});

test('CP-68.4 & CP-68.5: SQL migration, ops-core watermark reconciliation, & driver/assistance SWR stores work consistently', async () => {
  const migrationSql = fs.readFileSync('database/migrations/20261226_phase68_ops_watermarks_and_bundle.sql', 'utf8');
  assert.match(migrationSql, /create or replace function public\.get_ops_watermarks_rpc\(\)/i);
  assert.match(migrationSql, /hrga_driver_checksheet_overrides_v1/);
  assert.match(migrationSql, /create index if not exists/i);

  invalidateOpsStateCache();
  let callCount = 0;
  let currentWm = {
    attendance_raw_events: { count: 10, max_ts: '2026-12-25T10:00:00Z' },
    stationery_movements: { count: 3, max_ts: '2026-12-25T10:00:00Z' },
    employee_assistance_records: { count: 1, max_ts: '2026-12-25T10:00:00Z' },
    settings: { keys: { hrga_ops_settings_v1: '2026-12-25T10:00:00Z' } }
  };
  const mockSb = {
    rpc: async fnName => {
      if (fnName === 'get_ops_watermarks_rpc') {
        callCount += 1;
        return { data: JSON.parse(JSON.stringify(currentWm)), error: null };
      }
      return { data: null, error: null };
    }
  };

  const wmLoaded = await fetchOpsWatermarks(mockSb, { force: true });
  assert.equal(wmLoaded.attendance_raw_events.count, 10);
  assert.ok(getDomainWatermarkSig('assistance'));

  // Seed assistanceBundleStore & driverPayrollStore and verify watermark reconciliation evicts changed domains cleanly
  assistanceBundleStore.set('2026-12-06|2026-12-10|ALL', { sample: 1 });
  driverPayrollStore.set('driverSalary|2026-12|H1|h1', { drivers: [] });
  assert.ok(assistanceBundleStore.get('2026-12-06|2026-12-10|ALL'));
  assert.ok(driverPayrollStore.get('driverSalary|2026-12|H1|h1'));

  currentWm = {
    ...currentWm,
    employee_assistance_records: { count: 2, max_ts: '2026-12-26T01:00:00Z' }
  };
  const diffRes = await reconcileOpsWithWatermarks({ supabase: mockSb, isDemoMode: false }, { force: true });
  assert.ok(diffRes.changedDomains.includes('assistance'));
  assert.ok(diffRes.changedDomains.includes('pa'));
  assert.equal(assistanceBundleStore.get('2026-12-06|2026-12-10|ALL'), null);
  assert.ok(driverPayrollStore.get('driverSalary|2026-12|H1|h1'), 'unrelated driverPayrollStore should stay warm');

  const sigA = computeDriverPayrollDataSig({ driverChecksheetOverrides: { '1|2026-12-01': 'S' } }, [{ employee_no: 'KT 1' }]);
  const sigB = computeDriverPayrollDataSig({ driverChecksheetOverrides: { '1|2026-12-01': 'O' } }, [{ employee_no: 'KT 1' }]);
  assert.notEqual(sigA, sigB);

  invalidateAssistanceCache({ evictIdb: false, broadcast: false });
  invalidateDriverPayrollCache({ evictIdb: false, broadcast: false });
  assert.ok(callCount >= 2);
  assert.equal(stableHashString('a'), stableHashString('a'));
});

test('CP-68.2 & CP-68.3: SW cache-first/SWR, asset stamping, WebP + <picture>, and admin/ops bug fixes are intact', () => {
  const swSrc = fs.readFileSync('sw.js', 'utf8');
  assert.match(swSrc, /isContractAsset/);
  assert.match(swSrc, /isImmutableMediaOrVendor/);
  assert.match(swSrc, /Production \(GitHub Pages\): serve versioned JS\/CSS via SWR/);

  const stampSrc = fs.readFileSync('scripts/stamp-version.mjs', 'utf8');
  assert.match(stampSrc, /pa\/index\.html/);

  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.match(indexHtml, /login-architecture\.webp/);
  assert.match(indexHtml, /<picture\s+class="img-picture-contents">/);
  assert.match(indexHtml, /type="image\/webp"/);

  for (const base of [
    'login-architecture',
    'interior-atelier-banner',
    'dash_atk_stationery_1795673206455',
    'dash_drivers_bus_park_1795673204702',
    'dash_pkwt_contracts_1795673205288',
    'dash_recruitment_grads_1795673203042',
    'dash_staff_bright_1795673204438',
    'dash_vehicle_supercar_1795673204825'
  ]) {
    assert.ok(fs.existsSync(`assets/img/${base}.webp`), `Missing WebP asset assets/img/${base}.webp`);
  }

  const adminSrc = fs.readFileSync('assets/js/admin.js', 'utf8');
  assert.doesNotMatch(adminSrc, /DEMO_STAGE1_LEADS_KEY/);
  assert.doesNotMatch(adminSrc, /contractWorkflowCacheLoaded/);
  assert.match(adminSrc, /reconcileOpsWithWatermarks/);
  assert.match(adminSrc, /hasWarmOpsView/);

  const coreSrc = fs.readFileSync('assets/js/views/ops-core.js', 'utf8');
  assert.doesNotMatch(coreSrc, /'\/vendor\/xlsx\.mjs'/);
  assert.match(coreSrc, /loadXlsx/);
});

test('CP-68.8–CP-68.11: Lazy settings, IDB SWR reports, ReHolz read-only cache, and in-place tab/filter switching contracts', () => {
  const settingsSrc = fs.readFileSync('assets/js/views/ops-settings-views.js', 'utf8');
  assert.match(settingsSrc, /mountedTabs\s*=\s*new Set/);
  assert.match(settingsSrc, /mountSettingsTab/);
  assert.match(settingsSrc, /hasSched/);
  assert.match(settingsSrc, /focusin/);
  assert.match(settingsSrc, /invalidateOpsDomain/);

  const staffSrc = fs.readFileSync('assets/js/views/ops-staff-views.js', 'utf8');
  assert.match(staffSrc, /prefetchTask/);
  assert.match(staffSrc, /ops-srep-abs-wrap/);
  assert.match(staffSrc, /ops-meal-depts-slot/);

  const reholzSrc = fs.readFileSync('assets/js/reholz-sync.js', 'utf8');
  assert.match(reholzSrc, /swrCacheGet/);
  assert.match(reholzSrc, /REHOLZ_IDB_PREFIX/);
  assert.match(reholzSrc, /hr_get_employee_directory/);

  const drvSrc = fs.readFileSync('assets/js/driver-reports.js', 'utf8');
  assert.match(drvSrc, /getOrComputeDriverPayrollCached/);
  assert.match(drvSrc, /drv-upah-body-slot/);
  assert.match(drvSrc, /drv-cs-grid-slot/);
  assert.match(drvSrc, /scheduleAdjacentDriverPrefetch/);

  const stkSrc = fs.readFileSync('assets/js/views/ops-stationery-views.js', 'utf8');
  assert.match(stkSrc, /getStationeryMemoSig/);
  assert.match(stkSrc, /ops-atk-input-body-slot/);
  assert.match(stkSrc, /ops-atk-tab-body/);
  assert.match(stkSrc, /ops-mat-body-slot/);

  const astSrc = fs.readFileSync('assets/js/views/ops-assistance-views.js', 'utf8');
  assert.match(astSrc, /assistanceBundleStore/);
  assert.match(astSrc, /hydrateFromIdb/);

  const paViewSrc = fs.readFileSync('assets/js/views/ops-pa-views.js', 'utf8');
  assert.match(paViewSrc, /broadcastCacheInvalidation/);

  const paPortalSrc = fs.readFileSync('assets/js/pa-portal.js', 'utf8');
  assert.match(paPortalSrc, /latestPaWatermarkSig/);
  assert.match(paPortalSrc, /swrCacheGet/);
});
