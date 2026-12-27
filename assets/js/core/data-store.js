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

export const OPS_PERIOD_MANIFEST_IDB_KEY = 'ops_period_manifest_v1';

export function makePeriodRevisionKey(domain = '', periodKey = 'global') {
  return `${String(domain || '').trim().toLowerCase()}::${String(periodKey || 'global').trim()}`;
}

export function normalizePeriodManifest(raw = null) {
  const revisions = {};
  const srcRevs = (raw && typeof raw === 'object' && raw.revisions && typeof raw.revisions === 'object')
    ? raw.revisions
    : (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  for (const [k, entry] of Object.entries(srcRevs)) {
    if (!entry || typeof entry !== 'object') continue;
    const domain = String(entry.domain || k.split('::')[0] || '').trim().toLowerCase();
    const periodKey = String(entry.period_key || entry.periodKey || k.split('::').slice(1).join('::') || 'global').trim();
    if (!domain || !periodKey) continue;
    revisions[makePeriodRevisionKey(domain, periodKey)] = {
      domain,
      period_key: periodKey,
      rev: Number(entry.rev ?? 1) || 1,
      is_posted: Boolean(entry.is_posted ?? entry.isPosted),
      updated_at: String(entry.updated_at || entry.updatedAt || '')
    };
  }
  return {
    revisions,
    generated_at: String(raw?.generated_at || ''),
    source: String(raw?.source || (Object.keys(revisions).length ? 'server' : 'derived'))
  };
}

export function extractPeriodManifestFromWatermarks(watermarks = null) {
  if (!watermarks || typeof watermarks !== 'object') return null;
  if (watermarks.period_revisions && typeof watermarks.period_revisions === 'object') {
    return normalizePeriodManifest({ revisions: watermarks.period_revisions, source: 'watermark' });
  }
  return null;
}

export function diffPeriodManifest(prevManifest = null, nextManifest = null) {
  const prevRevs = normalizePeriodManifest(prevManifest).revisions;
  const nextRevs = normalizePeriodManifest(nextManifest).revisions;
  const changed = [];
  const allKeys = new Set([...Object.keys(prevRevs), ...Object.keys(nextRevs)]);
  for (const key of allKeys) {
    const p = prevRevs[key];
    const n = nextRevs[key];
    if (!p && n) {
      changed.push({ key, domain: n.domain, period_key: n.period_key, prevRev: 0, nextRev: n.rev, is_posted: n.is_posted });
      continue;
    }
    if (p && !n) {
      changed.push({ key, domain: p.domain, period_key: p.period_key, prevRev: p.rev, nextRev: 0, is_posted: false });
      continue;
    }
    if (p && n && (Number(p.rev) !== Number(n.rev) || p.updated_at !== n.updated_at || Boolean(p.is_posted) !== Boolean(n.is_posted))) {
      changed.push({ key, domain: n.domain, period_key: n.period_key, prevRev: p.rev, nextRev: n.rev, is_posted: n.is_posted });
    }
  }
  return changed;
}

export function isPeriodColdCandidate(periodKey = '', { todayIso = '', manifestEntry = null } = {}) {
  if (manifestEntry && typeof manifestEntry.is_posted === 'boolean') {
    if (manifestEntry.is_posted) return true;
  }
  const refIso = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || ''))
    ? String(todayIso)
    : new Date().toISOString().slice(0, 10);
  const curMonth = refIso.slice(0, 7);
  const curYear = Number(refIso.slice(0, 4));
  const pk = String(periodKey || '').trim();
  if (!pk) return false;
  if (/^\d{4}$/.test(pk)) {
    return Number(pk) < curYear;
  }
  const halfMatch = pk.match(/^(\d{4}-\d{2})\|(P1|P2)$/);
  if (halfMatch) {
    const [, ym, half] = halfMatch;
    if (ym < curMonth) {
      const [y, m] = ym.split('-').map(Number);
      const [cy, cm] = curMonth.split('-').map(Number);
      const monthsDiff = (cy - y) * 12 + (cm - m);
      if (monthsDiff >= 2) return true;
      return half === 'P1' || Number(refIso.slice(8, 10)) > 5;
    }
    if (ym === curMonth && half === 'P1') {
      return Number(refIso.slice(8, 10)) >= 20;
    }
    return false;
  }
  if (/^\d{4}-\d{2}$/.test(pk)) {
    const [y, m] = pk.split('-').map(Number);
    const [cy, cm] = curMonth.split('-').map(Number);
    const monthsDiff = (cy - y) * 12 + (cm - m);
    if (monthsDiff >= 2) return true;
    if (monthsDiff === 1) return Number(refIso.slice(8, 10)) > 10;
    return false;
  }
  return false;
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
      settingsSig: meta.settingsSig || '',
      periodRev: meta.periodRev !== undefined && meta.periodRev !== null ? String(meta.periodRev) : '',
      coldImmutable: Boolean(meta.coldImmutable)
    });
  };

  const runFetch = (key, fetcher, {
    watermarkSig = '',
    settingsSig = '',
    periodRev = '',
    coldImmutable = false,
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
          const nextPerRev = typeof periodRev === 'function' ? periodRev(val) : periodRev;
          setRam(key, val, {
            watermarkSig: nextWmSig,
            settingsSig: nextSetSig,
            periodRev: nextPerRev,
            coldImmutable
          });
          if (idbWriter && (typeof shouldPersist !== 'function' || shouldPersist(val))) {
            const payload = typeof serializeForIdb === 'function' ? serializeForIdb(val) : val;
            idbWriter.schedule(fullIdbKey(key), payload, {
              sliceRev,
              watermarkSig: nextWmSig,
              settingsSig: nextSetSig,
              periodRev: nextPerRev !== undefined && nextPerRev !== null ? String(nextPerRev) : '',
              isPosted: Boolean(coldImmutable)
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
    keys: () => [...entries.keys()],
    entries: () => [...entries.entries()],
    set: (key, val, { watermarkSig = '', settingsSig = '', periodRev = '', coldImmutable = false, persist = true } = {}) => {
      if (val === null || val === undefined) return;
      setRam(key, val, { watermarkSig, settingsSig, periodRev, coldImmutable });
      if (persist && idbWriter) {
        const payload = typeof serializeForIdb === 'function' ? serializeForIdb(val) : val;
        idbWriter.schedule(fullIdbKey(key), payload, {
          sliceRev,
          watermarkSig,
          settingsSig,
          periodRev: periodRev !== undefined && periodRev !== null ? String(periodRev) : '',
          isPosted: Boolean(coldImmutable)
        });
      }
    },
    hydrateFromIdb: async (key, {
      expectedWatermarkSig = '',
      expectedSettingsSig = '',
      expectedPeriodRev = '',
      coldImmutable = false,
      strictWatermark = false
    } = {}) => {
      if (!persistPrefix) return null;
      const ram = entries.get(key);
      if (ram && ram.epoch === epoch) {
        const revMismatch = Boolean(expectedPeriodRev && ram.periodRev && String(ram.periodRev) !== String(expectedPeriodRev));
        const setMismatch = Boolean(expectedSettingsSig && ram.settingsSig && ram.settingsSig !== expectedSettingsSig);
        const isColdLocked = Boolean(coldImmutable && !revMismatch && !setMismatch);
        const wmMismatch = Boolean(!isColdLocked && expectedWatermarkSig && ram.watermarkSig && ram.watermarkSig !== expectedWatermarkSig);
        if (!strictWatermark || isColdLocked || (!wmMismatch && !setMismatch && !revMismatch)) {
          return {
            value: ram.data,
            stale: !isColdLocked && (wmMismatch || setMismatch || revMismatch || (Date.now() - ram.at) >= ttlMs),
            serverMismatch: revMismatch || wmMismatch || setMismatch,
            coldHit: isColdLocked,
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
        expectedPeriodRev,
        coldImmutable,
        strictWatermark
      });
      if (!idbHit || idbHit.value === undefined || idbHit.value === null) return null;
      const expanded = typeof deserializeFromIdb === 'function' ? deserializeFromIdb(idbHit.value) : idbHit.value;
      if (ram?.epoch === epoch || entries.get(key)?.epoch !== epoch) {
        setRam(key, expanded, {
          savedAt: idbHit.savedAt,
          watermarkSig: idbHit.watermarkSig,
          settingsSig: idbHit.settingsSig,
          periodRev: idbHit.periodRev,
          coldImmutable
        });
      }
      return { ...idbHit, value: expanded, source: 'idb' };
    },
    getOrFetch: async (key, fetcher, {
      force = false,
      watermarkSig = '',
      settingsSig = '',
      periodRev = '',
      coldImmutable = false,
      strictWatermark = false,
      onBackgroundUpdate = null,
      shouldPersist = null
    } = {}) => {
      const cached = entries.get(key);
      if (!force && cached && cached.epoch === epoch) {
        const age = Date.now() - cached.at;
        const revMismatch = Boolean(periodRev && cached.periodRev && String(cached.periodRev) !== String(periodRev));
        const setMismatch = Boolean(settingsSig && cached.settingsSig && cached.settingsSig !== settingsSig);
        const isColdLocked = Boolean(coldImmutable && !revMismatch && !setMismatch);
        if (isColdLocked) return cached.data;
        const wmMismatch = Boolean(watermarkSig && cached.watermarkSig && cached.watermarkSig !== watermarkSig);
        if (!revMismatch && !wmMismatch && !setMismatch && age < ttlMs) return cached.data;
        if (!revMismatch && !strictWatermark && ((swrMaxMs > ttlMs && age < swrMaxMs) || wmMismatch || setMismatch)) {
          void runFetch(key, fetcher, {
            watermarkSig,
            settingsSig,
            periodRev,
            coldImmutable,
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
          expectedPeriodRev: periodRev,
          coldImmutable,
          strictWatermark
        });
        if (idbHit && idbHit.value !== undefined && idbHit.value !== null && !idbHit.periodRevMismatch) {
          const expanded = typeof deserializeFromIdb === 'function' ? deserializeFromIdb(idbHit.value) : idbHit.value;
          setRam(key, expanded, {
            savedAt: idbHit.savedAt,
            watermarkSig: idbHit.watermarkSig,
            settingsSig: idbHit.settingsSig,
            periodRev: idbHit.periodRev,
            coldImmutable
          });
          if (!idbHit.coldHit && (idbHit.stale || idbHit.serverMismatch)) {
            void runFetch(key, fetcher, {
              watermarkSig,
              settingsSig,
              periodRev,
              coldImmutable,
              prevData: expanded,
              onUpdate: onBackgroundUpdate,
              shouldPersist
            }).catch(() => {});
          }
          return expanded;
        }
      }
      return runFetch(key, fetcher, {
        watermarkSig,
        settingsSig,
        periodRev,
        coldImmutable,
        onUpdate: onBackgroundUpdate,
        shouldPersist
      });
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
