// Unified SWR + IndexedDB Watermark Reconciliation + In-Flight Deduplication + Epoch-Safe Data Store over cache.js

import {
  APP_BUILD,
  CACHE_SCHEMA_VERSION,
  getRuntimeAssetVersion,
  stableHashString,
  broadcastCacheInvalidation,
  subscribeCacheInvalidation,
  cacheGet,
  swrCacheGet,
  cacheSet,
  cacheDelete,
  cacheDeleteByPrefix,
  cacheGetMany,
  cacheSetMany,
  cacheDeleteMany,
  clearAllWorkspaceCache
} from './cache.js?v=20261124-hrga-workspace-22';

export {
  APP_BUILD,
  CACHE_SCHEMA_VERSION,
  getRuntimeAssetVersion,
  stableHashString,
  broadcastCacheInvalidation,
  subscribeCacheInvalidation,
  cacheGet,
  swrCacheGet,
  cacheSet,
  cacheDelete,
  cacheDeleteByPrefix,
  cacheGetMany,
  cacheSetMany,
  cacheDeleteMany,
  clearAllWorkspaceCache
};

export const OPS_WATERMARK_DOMAINS = Object.freeze({
  settings: ['settings:hrga_ops_settings_v1', 'settings:hrms_connector_config_v1', 'settings:hrga_driver_adjustments_v1', 'settings:hrga_driver_checksheet_overrides_v1'],
  staff_comp: ['attendance_raw_events', 'staff_attendance_reviews', 'attendance_calendar_days', 'staff_conditional_holidays', 'employee_leave_balances', 'settings:hrga_ops_settings_v1'],
  staff_meal: ['attendance_raw_events', 'staff_attendance_reviews', 'staff_meal_overrides', 'attendance_calendar_days', 'staff_conditional_holidays', 'employee_leave_balances', 'settings:hrga_ops_settings_v1'],
  monthly_recaps: ['staff_attendance_monthly_recaps', 'attendance_raw_events', 'staff_attendance_reviews', 'settings:hrga_ops_settings_v1'],
  driver_payroll: ['driver_daily_schedules', 'driver_attendance_reconciliations', 'attendance_raw_events', 'attendance_calendar_days', 'settings:hrga_ops_settings_v1', 'settings:hrga_driver_adjustments_v1', 'settings:hrga_driver_checksheet_overrides_v1'],
  pa: ['performance_appraisals', 'staff_attendance_monthly_recaps', 'employee_assistance_records', 'attendance_raw_events', 'staff_attendance_reviews', 'settings:hrga_ops_settings_v1', 'settings:hrga_pa_evaluator_mappings_v1', 'settings:user_pa_scopes_v1'],
  stationery: ['stationery_items', 'stationery_movements', 'settings:hrga_ops_settings_v1', 'settings:hrga_atk_departments_v1', 'settings:hrga_atk_purchase_plan_manual_v1', 'settings:hrga_atk_pr_drafts_v1', 'settings:hrga_atk_stock_drafts_v1', 'settings:hrga_atk_material_meta_v1'],
  assistance: ['employee_assistance_records', 'attendance_raw_events', 'staff_attendance_reviews', 'settings:hrga_ops_settings_v1'],
  contracts: ['contract_workflow_records', 'contract_history', 'settings:contract_settings', 'settings:contract_pkwt_types_v1'],
  permissions: ['settings:user_menu_permissions_v1', 'settings:user_pa_scopes_v1']
});

export function computeDomainWatermarkSig(watermarks = null, selectors = []) {
  if (!watermarks || typeof watermarks !== 'object') return '';
  const list = Array.isArray(selectors) ? selectors : [];
  const parts = [];
  for (const sel of list) {
    if (sel.startsWith('settings:')) {
      const k = sel.slice('settings:'.length);
      const val = watermarks?.settings?.keys?.[k] || '';
      parts.push(`${sel}=${val}`);
    } else {
      const info = watermarks[sel];
      if (info && typeof info === 'object') {
        parts.push(`${sel}=${info.count ?? 0}:${info.max_ts || ''}`);
      } else {
        parts.push(`${sel}=none`);
      }
    }
  }
  return stableHashString(parts.join('|'));
}

export function diffOpsWatermarks(prevWm = null, nextWm = null) {
  if (!nextWm || typeof nextWm !== 'object') return [];
  if (!prevWm || typeof prevWm !== 'object') return Object.keys(OPS_WATERMARK_DOMAINS);
  const changedDomains = [];
  for (const [domain, selectors] of Object.entries(OPS_WATERMARK_DOMAINS)) {
    if (computeDomainWatermarkSig(prevWm, selectors) !== computeDomainWatermarkSig(nextWm, selectors)) {
      changedDomains.push(domain);
    }
  }
  return changedDomains;
}

export function createDebouncedIdbWriter(delayMs = 350) {
  const pending = new Map();
  let timer = null;
  const flush = () => {
    timer = null;
    if (!pending.size) return;
    const batch = [...pending.values()];
    pending.clear();
    const run = () => {
      if (batch.length === 1) {
        const { key, value, meta } = batch[0];
        cacheSet(key, value, meta).catch(() => {});
      } else {
        cacheSetMany(batch).catch(() => {});
      }
    };
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(run, { timeout: 1200 });
    } else {
      run();
    }
  };
  return {
    schedule: (key, value, meta = null) => {
      if (!key) return;
      pending.set(key, { key, value, meta });
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flushNow: flush,
    cancel: () => {
      pending.clear();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }
  };
}

export function createSwrResourceStore({
  ttlMs = 180000,
  swrMaxMs = 600000,
  persistPrefix = '',
  persistMaxAgeMs = 7 * 24 * 60 * 60 * 1000,
  sliceRev = 1,
  maxRamEntries = 80,
  serializeForIdb = null,
  deserializeFromIdb = null
} = {}) {
  const entries = new Map();
  const inflight = new Map();
  const idbWriter = persistPrefix ? createDebouncedIdbWriter(180) : null;
  let epoch = 0;

  const fullIdbKey = key => (persistPrefix ? `${persistPrefix}${key}` : '');

  const setRam = (key, data, meta = {}) => {
    if (entries.size >= maxRamEntries && !entries.has(key)) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey !== undefined) entries.delete(oldestKey);
    }
    entries.set(key, {
      data,
      at: meta.savedAt || Date.now(),
      epoch,
      watermarkSig: meta.watermarkSig || '',
      settingsSig: meta.settingsSig || ''
    });
  };

  const runFetch = (key, fetcher, {
    watermarkSig = '',
    settingsSig = '',
    prevData = null,
    onUpdate = null,
    shouldPersist = null
  } = {}) => {
    const existing = inflight.get(key);
    if (existing) return existing;
    const startEpoch = epoch;
    const task = Promise.resolve()
      .then(() => fetcher())
      .then(val => {
        if (val !== null && val !== undefined && startEpoch === epoch) {
          const nextWmSig = typeof watermarkSig === 'function' ? watermarkSig(val) : watermarkSig;
          const nextSetSig = typeof settingsSig === 'function' ? settingsSig(val) : settingsSig;
          setRam(key, val, { watermarkSig: nextWmSig, settingsSig: nextSetSig });
          if (idbWriter && (typeof shouldPersist !== 'function' || shouldPersist(val))) {
            const payload = typeof serializeForIdb === 'function' ? serializeForIdb(val) : val;
            idbWriter.schedule(fullIdbKey(key), payload, {
              sliceRev,
              watermarkSig: nextWmSig,
              settingsSig: nextSetSig
            });
          }
          if (typeof onUpdate === 'function') {
            try { onUpdate(val, prevData); } catch {}
          }
        }
        return val;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, task);
    return task;
  };

  return {
    get: key => entries.get(key) || null,
    set: (key, val, { watermarkSig = '', settingsSig = '', persist = true } = {}) => {
      if (val === null || val === undefined) return;
      setRam(key, val, { watermarkSig, settingsSig });
      if (persist && idbWriter) {
        const payload = typeof serializeForIdb === 'function' ? serializeForIdb(val) : val;
        idbWriter.schedule(fullIdbKey(key), payload, { sliceRev, watermarkSig, settingsSig });
      }
    },
    hydrateFromIdb: async (key, {
      expectedWatermarkSig = '',
      expectedSettingsSig = '',
      strictWatermark = false
    } = {}) => {
      if (!persistPrefix) return null;
      const ram = entries.get(key);
      if (ram && ram.epoch === epoch) {
        const wmMismatch = Boolean(expectedWatermarkSig && ram.watermarkSig && ram.watermarkSig !== expectedWatermarkSig);
        const setMismatch = Boolean(expectedSettingsSig && ram.settingsSig && ram.settingsSig !== expectedSettingsSig);
        if (!strictWatermark || (!wmMismatch && !setMismatch)) {
          return {
            value: ram.data,
            stale: wmMismatch || setMismatch || (Date.now() - ram.at) >= ttlMs,
            serverMismatch: wmMismatch || setMismatch,
            source: 'ram'
          };
        }
      }
      const idbHit = await swrCacheGet(fullIdbKey(key), {
        maxAgeMs: persistMaxAgeMs,
        swrFreshMs: ttlMs,
        expectedSliceRev: sliceRev,
        expectedWatermarkSig,
        expectedSettingsSig,
        strictWatermark
      });
      if (!idbHit || idbHit.value === undefined || idbHit.value === null) return null;
      const expanded = typeof deserializeFromIdb === 'function' ? deserializeFromIdb(idbHit.value) : idbHit.value;
      if (ram?.epoch === epoch || entries.get(key)?.epoch !== epoch) {
        setRam(key, expanded, {
          savedAt: idbHit.savedAt,
          watermarkSig: idbHit.watermarkSig,
          settingsSig: idbHit.settingsSig
        });
      }
      return { ...idbHit, value: expanded, source: 'idb' };
    },
    getOrFetch: async (key, fetcher, {
      force = false,
      watermarkSig = '',
      settingsSig = '',
      strictWatermark = false,
      onBackgroundUpdate = null,
      shouldPersist = null
    } = {}) => {
      const cached = entries.get(key);
      if (!force && cached && cached.epoch === epoch) {
        const age = Date.now() - cached.at;
        const wmMismatch = Boolean(watermarkSig && cached.watermarkSig && cached.watermarkSig !== watermarkSig);
        const setMismatch = Boolean(settingsSig && cached.settingsSig && cached.settingsSig !== settingsSig);
        if (!wmMismatch && !setMismatch && age < ttlMs) return cached.data;
        if (!strictWatermark && ((swrMaxMs > ttlMs && age < swrMaxMs) || wmMismatch || setMismatch)) {
          void runFetch(key, fetcher, {
            watermarkSig,
            settingsSig,
            prevData: cached.data,
            onUpdate: onBackgroundUpdate,
            shouldPersist
          }).catch(() => {});
          return cached.data;
        }
      }
      if (!force && persistPrefix) {
        const idbHit = await swrCacheGet(fullIdbKey(key), {
          maxAgeMs: persistMaxAgeMs,
          swrFreshMs: ttlMs,
          expectedSliceRev: sliceRev,
          expectedWatermarkSig: watermarkSig,
          expectedSettingsSig: settingsSig,
          strictWatermark
        });
        if (idbHit && idbHit.value !== undefined && idbHit.value !== null) {
          const expanded = typeof deserializeFromIdb === 'function' ? deserializeFromIdb(idbHit.value) : idbHit.value;
          setRam(key, expanded, {
            savedAt: idbHit.savedAt,
            watermarkSig: idbHit.watermarkSig,
            settingsSig: idbHit.settingsSig
          });
          if (idbHit.stale || idbHit.serverMismatch) {
            void runFetch(key, fetcher, {
              watermarkSig,
              settingsSig,
              prevData: expanded,
              onUpdate: onBackgroundUpdate,
              shouldPersist
            }).catch(() => {});
          }
          return expanded;
        }
      }
      return runFetch(key, fetcher, { watermarkSig, settingsSig, onUpdate: onBackgroundUpdate, shouldPersist });
    },
    invalidate: (predicate, { evictIdb = false } = {}) => {
      epoch += 1;
      const toDelete = [];
      if (typeof predicate === 'function') {
        for (const k of entries.keys()) {
          if (predicate(k)) {
            entries.delete(k);
            if (evictIdb && persistPrefix) toDelete.push(fullIdbKey(k));
          }
        }
        for (const k of inflight.keys()) {
          if (predicate(k)) inflight.delete(k);
        }
        if (toDelete.length) void cacheDeleteMany(toDelete).catch(() => {});
      } else {
        entries.clear();
        inflight.clear();
        idbWriter?.cancel?.();
        if (evictIdb && persistPrefix) void cacheDeleteByPrefix(persistPrefix).catch(() => {});
      }
    },
    clear: ({ evictIdb = false } = {}) => {
      epoch += 1;
      entries.clear();
      inflight.clear();
      idbWriter?.cancel?.();
      if (evictIdb && persistPrefix) void cacheDeleteByPrefix(persistPrefix).catch(() => {});
    },
    bumpEpoch: () => {
      epoch += 1;
      return epoch;
    },
    getEpoch: () => epoch
  };
}
