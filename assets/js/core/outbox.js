// IndexedDB Persistent Outbox Queue + Exponential Backoff + Per-Cell Conflict Detection (HOT Tier)
import {
  cacheGet,
  cacheSet,
  cacheDelete
} from './cache.js?v=20261124-hrga-workspace-22';
import {
  compactNik
} from '../features/attendance/attendance-logic.js?v=20261124-hrga-workspace-22';

export const OPS_OUTBOX_QUEUE_KEY = 'ops_outbox_queue_v1';
export const OPS_OUTBOX_CONFLICTS_KEY = 'ops_outbox_conflicts_v1';

let ramQueue = [];
let ramConflicts = {};
let outboxLoaded = false;
let loadPromise = null;
let flushInflightPromise = null;
let retryTimer = null;
let autoFlushStarted = false;
let registeredGetCtx = null;
let registeredAfterFlush = null;

function notifyOutboxUpdated(detail = {}) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ops:outbox-updated', {
      detail: {
        pendingCount: ramQueue.length,
        conflictCount: Object.keys(ramConflicts).length,
        ...detail
      }
    }));
  }
}

export function computeOutboxBackoffMs(retryCount = 0) {
  const n = Math.max(0, Number(retryCount) || 0);
  return Math.min(30000, 2000 * (2 ** n));
}

export function isOutboxNetworkError(err = null) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (!err) return true;
  }
  if (!err) return false;
  if (err.isNetworkError || err.isTimeout || err.status === 0) return true;
  const code = String(err.code || '').toUpperCase();
  if (code === 'NETWORK_ERROR' || code === 'ECONNABORTED' || code === 'FETCH_ERROR') return true;
  const msg = String(err.message || err.details || err.hint || err || '').toLowerCase();
  return /failed to fetch|networkerror|network request failed|network|fetch|offline|timeout|batas waktu|abort|econn|502|503|504|load failed|err_internet_disconnected/.test(msg);
}

async function persistQueue() {
  if (typeof indexedDB === 'undefined') return true;
  if (!ramQueue.length) {
    await cacheDelete(OPS_OUTBOX_QUEUE_KEY).catch(() => {});
    return true;
  }
  return cacheSet(OPS_OUTBOX_QUEUE_KEY, ramQueue, { sliceRev: 1 }).catch(() => false);
}

async function persistConflicts() {
  if (typeof indexedDB === 'undefined') return true;
  if (!Object.keys(ramConflicts).length) {
    await cacheDelete(OPS_OUTBOX_CONFLICTS_KEY).catch(() => {});
    return true;
  }
  return cacheSet(OPS_OUTBOX_CONFLICTS_KEY, ramConflicts, { sliceRev: 1 }).catch(() => false);
}

export async function loadOutboxQueue({ force = false } = {}) {
  if (outboxLoaded && !force) return ramQueue;
  if (loadPromise && !force) return loadPromise;
  loadPromise = (async () => {
    if (typeof indexedDB !== 'undefined') {
      const [qEntry, cEntry] = await Promise.all([
        cacheGet(OPS_OUTBOX_QUEUE_KEY, { maxAgeMs: 0 }).catch(() => null),
        cacheGet(OPS_OUTBOX_CONFLICTS_KEY, { maxAgeMs: 0 }).catch(() => null)
      ]);
      ramQueue = Array.isArray(qEntry?.value) ? qEntry.value.filter(x => x && typeof x === 'object' && x.opKey) : [];
      ramConflicts = (cEntry?.value && typeof cEntry.value === 'object' && !Array.isArray(cEntry.value))
        ? { ...cEntry.value }
        : {};
    }
    outboxLoaded = true;
    return ramQueue;
  })().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

export async function loadOutboxConflicts({ force = false } = {}) {
  await loadOutboxQueue({ force });
  return ramConflicts;
}

export function getOutboxQueueSync() {
  return [...ramQueue];
}

export function getOutboxConflictsSync() {
  return { ...ramConflicts };
}

export function getOutboxConflict(opKey = '') {
  return (opKey && ramConflicts[opKey]) ? ramConflicts[opKey] : null;
}

export async function dismissOutboxConflict(opKey = '') {
  await loadOutboxQueue();
  if (!opKey || !ramConflicts[opKey]) return false;
  delete ramConflicts[opKey];
  await persistConflicts();
  notifyOutboxUpdated({ dismissedOpKey: opKey });
  return true;
}

export async function enqueueOutboxMutation({
  entityType = '',
  opKey = '',
  periodKey = 'global',
  table = '',
  op = 'upsert',
  payload = null,
  baseUpdatedAt = '',
  baseRev = '',
  cellMeta = null,
  forceOverwrite = false
} = {}) {
  if (!opKey || !table) return null;
  await loadOutboxQueue();

  // Clear any prior resolved/stale conflict on the same cell when user deliberately edits again
  if (ramConflicts[opKey]) {
    delete ramConflicts[opKey];
    await persistConflicts();
  }

  const existingIdx = ramQueue.findIndex(item => item.opKey === opKey);
  const prevItem = existingIdx >= 0 ? ramQueue[existingIdx] : null;
  const now = Date.now();
  const nextItem = {
    id: prevItem?.id || `ob-${now}-${Math.random().toString(36).slice(2, 7)}`,
    entityType: String(entityType || prevItem?.entityType || table),
    opKey: String(opKey),
    periodKey: String(periodKey || prevItem?.periodKey || 'global'),
    table: String(table),
    op: String(op || 'upsert'),
    payload,
    baseUpdatedAt: prevItem ? String(prevItem.baseUpdatedAt || '') : String(baseUpdatedAt || ''),
    baseRev: prevItem ? String(prevItem.baseRev || '') : String(baseRev || ''),
    cellMeta: cellMeta || prevItem?.cellMeta || null,
    forceOverwrite: Boolean(forceOverwrite || prevItem?.forceOverwrite),
    createdAt: prevItem?.createdAt || new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    retryCount: 0,
    nextAttemptAt: 0,
    lastError: ''
  };

  // Preserve earliest baseEmpOv when coalescing multiple offline edits to the same driver checksheet month
  if (prevItem && table === 'portal_settings' && op === 'upsert_setting_month' && prevItem.payload?.baseEmpOv && nextItem.payload) {
    nextItem.payload = {
      ...nextItem.payload,
      baseEmpOv: prevItem.payload.baseEmpOv
    };
  }

  if (existingIdx >= 0) {
    ramQueue[existingIdx] = nextItem;
  } else {
    ramQueue.push(nextItem);
  }
  await persistQueue();
  notifyOutboxUpdated({ enqueued: nextItem.opKey });
  return nextItem;
}

function normalizeChecksheetCellVal(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim().toUpperCase();
}

export function detectChecksheetMonthMergeAndConflict({
  baseEmpOv = {},
  nextEmpOv = {},
  serverMap = {},
  nik = '',
  forceOverwrite = false
} = {}) {
  const nk = compactNik(nik);
  const safeServer = (serverMap && typeof serverMap === 'object' && !Array.isArray(serverMap))
    ? JSON.parse(JSON.stringify(serverMap))
    : {};
  const existingServerKey = Object.keys(safeServer).find(k => compactNik(k) === nk) || nk;
  const serverEmp = (safeServer[existingServerKey] && typeof safeServer[existingServerKey] === 'object')
    ? safeServer[existingServerKey]
    : {};
  const safeBase = (baseEmpOv && typeof baseEmpOv === 'object') ? baseEmpOv : {};
  const safeNext = (nextEmpOv && typeof nextEmpOv === 'object') ? nextEmpOv : {};

  const touchedDates = new Set([...Object.keys(safeBase), ...Object.keys(safeNext)]);
  const conflicts = [];
  const mergedEmp = JSON.parse(JSON.stringify(serverEmp));

  for (const dk of touchedDates) {
    const baseSlots = (safeBase[dk] && typeof safeBase[dk] === 'object') ? safeBase[dk] : {};
    const nextSlots = (safeNext[dk] && typeof safeNext[dk] === 'object') ? safeNext[dk] : {};
    const servSlots = (mergedEmp[dk] && typeof mergedEmp[dk] === 'object') ? { ...mergedEmp[dk] } : {};
    const allSlots = new Set([...Object.keys(baseSlots), ...Object.keys(nextSlots)]);

    for (const sk of allSlots) {
      const bVal = normalizeChecksheetCellVal(baseSlots[sk]);
      const nVal = normalizeChecksheetCellVal(nextSlots[sk]);
      if (bVal === nVal) continue; // User did not change this cell

      const sVal = normalizeChecksheetCellVal(servSlots[sk]);
      if (!forceOverwrite && sVal !== bVal && sVal !== nVal) {
        conflicts.push({
          nik: nk,
          dateKey: dk,
          slotKey: sk,
          baseVal: bVal,
          localVal: nVal,
          serverVal: sVal
        });
        continue;
      }
      if (nVal) {
        servSlots[sk] = nVal;
      } else {
        delete servSlots[sk];
      }
    }

    if (Object.keys(servSlots).length) {
      mergedEmp[dk] = servSlots;
    } else {
      delete mergedEmp[dk];
    }
  }

  if (conflicts.length) {
    return { ok: false, conflicts, mergedMonthMap: null };
  }

  if (Object.keys(mergedEmp).length) {
    safeServer[existingServerKey] = mergedEmp;
  } else {
    delete safeServer[existingServerKey];
  }
  return { ok: true, conflicts: [], mergedMonthMap: safeServer };
}

function scheduleOutboxRetry(delayMs = 2000) {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (!ramQueue.length) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    const ctx = typeof registeredGetCtx === 'function' ? registeredGetCtx() : null;
    if (ctx && !ctx.isDemoMode && ctx.supabase) {
      void flushOutboxQueue(ctx, { onAfterFlush: registeredAfterFlush });
    }
  }, Math.max(500, Number(delayMs) || 2000));
}

async function flushSingleOutboxItem(sb, item) {
  const payload = item?.payload;

  if (item.table === 'staff_attendance_reviews' && item.op === 'upsert') {
    const checkRes = await sb
      .from('staff_attendance_reviews')
      .select('id,employee_no,work_date,final_code,check_in_time,check_out_time,reason,is_confirmed,confirmed_by,confirmed_at,updated_at')
      .eq('employee_no', payload.employee_no)
      .eq('work_date', payload.work_date)
      .maybeSingle();
    if (checkRes?.error) {
      return { status: isOutboxNetworkError(checkRes.error) ? 'network_error' : 'error', error: checkRes.error };
    }
    const serverRow = checkRes?.data || null;
    const serverTs = String(serverRow?.updated_at || serverRow?.confirmed_at || '');
    const isIdempotent = Boolean(serverRow && payload?.confirmed_at && String(serverRow.confirmed_at || '') === String(payload.confirmed_at));
    const hasConflict = Boolean(
      !item.forceOverwrite &&
      serverRow &&
      !isIdempotent &&
      (
        (item.baseUpdatedAt && serverTs && serverTs !== item.baseUpdatedAt) ||
        (!item.baseUpdatedAt && Boolean(serverRow.is_confirmed))
      )
    );
    if (hasConflict) {
      return {
        status: 'conflict',
        serverRow,
        serverUpdatedAt: serverTs
      };
    }
    const writeRes = await sb
      .from('staff_attendance_reviews')
      .upsert(payload, { onConflict: 'employee_no,work_date' });
    if (writeRes?.error) {
      return { status: isOutboxNetworkError(writeRes.error) ? 'network_error' : 'error', error: writeRes.error };
    }
    return { status: 'flushed' };
  }

  if (item.table === 'staff_meal_overrides') {
    const empNo = payload?.employee_no;
    const workDate = payload?.work_date;
    let checkRes = null;
    if (empNo && workDate) {
      checkRes = await sb
        .from('staff_meal_overrides')
        .select('id,employee_no,work_date,eligible,reason,updated_at')
        .eq('employee_no', empNo)
        .eq('work_date', workDate)
        .maybeSingle();
    } else if (payload?.id) {
      checkRes = await sb
        .from('staff_meal_overrides')
        .select('id,employee_no,work_date,eligible,reason,updated_at')
        .eq('id', payload.id)
        .maybeSingle();
    }
    if (checkRes?.error) {
      return { status: isOutboxNetworkError(checkRes.error) ? 'network_error' : 'error', error: checkRes.error };
    }
    const serverRow = checkRes?.data || null;
    const serverTs = String(serverRow?.updated_at || '');
    const isIdempotent = Boolean(serverRow && payload?.updated_at && serverTs === String(payload.updated_at));
    const hasConflict = Boolean(
      !item.forceOverwrite &&
      serverRow &&
      !isIdempotent &&
      (
        (item.baseUpdatedAt && serverTs && serverTs !== item.baseUpdatedAt) ||
        (!item.baseUpdatedAt && item.op === 'upsert')
      )
    );
    if (hasConflict) {
      return {
        status: 'conflict',
        serverRow,
        serverUpdatedAt: serverTs
      };
    }
    let writeRes = null;
    if (item.op === 'delete') {
      if (empNo && workDate) {
        writeRes = await sb.from('staff_meal_overrides').delete().eq('employee_no', empNo).eq('work_date', workDate);
      } else if (payload?.id) {
        writeRes = await sb.from('staff_meal_overrides').delete().eq('id', payload.id);
      } else {
        return { status: 'flushed' };
      }
    } else {
      writeRes = await sb.from('staff_meal_overrides').upsert(payload, { onConflict: 'employee_no,work_date' });
    }
    if (writeRes?.error) {
      return { status: isOutboxNetworkError(writeRes.error) ? 'network_error' : 'error', error: writeRes.error };
    }
    return { status: 'flushed' };
  }

  if (item.table === 'portal_settings' && item.op === 'upsert_setting_month') {
    const checkRes = await sb
      .from('portal_settings')
      .select('key,value,updated_at')
      .eq('key', payload.key)
      .maybeSingle();
    if (checkRes?.error) {
      return { status: isOutboxNetworkError(checkRes.error) ? 'network_error' : 'error', error: checkRes.error };
    }
    const serverRow = checkRes?.data || null;
    const serverTs = String(serverRow?.updated_at || '');
    const mergeRes = detectChecksheetMonthMergeAndConflict({
      baseEmpOv: payload.baseEmpOv || {},
      nextEmpOv: payload.nextEmpOv || {},
      serverMap: serverRow?.value || {},
      nik: payload.nik,
      forceOverwrite: Boolean(item.forceOverwrite)
    });
    if (!mergeRes.ok) {
      return {
        status: 'conflict',
        serverRow,
        serverUpdatedAt: serverTs,
        cellConflicts: mergeRes.conflicts
      };
    }
    const nextUpdatedAt = new Date().toISOString();
    const writeRes = await sb
      .from('portal_settings')
      .upsert([{ key: payload.key, value: mergeRes.mergedMonthMap, updated_at: nextUpdatedAt }], { onConflict: 'key' });
    if (writeRes?.error) {
      return { status: isOutboxNetworkError(writeRes.error) ? 'network_error' : 'error', error: writeRes.error };
    }
    return { status: 'flushed', mergedMonthMap: mergeRes.mergedMonthMap, updatedAt: nextUpdatedAt };
  }

  return { status: 'error', error: { message: `Unsupported outbox item: ${item.table}/${item.op}` } };
}

export async function flushOutboxQueue(ctx = null, {
  force = false,
  onAfterFlush = null,
  onConflict = null,
  allowWhenNavigatorOffline = false
} = {}) {
  if (!ctx || ctx.isDemoMode || !ctx.supabase) {
    return { flushed: 0, conflicts: 0, remaining: ramQueue.length, offline: false };
  }
  await loadOutboxQueue();
  if (!ramQueue.length) {
    return { flushed: 0, conflicts: 0, remaining: 0, offline: false };
  }
  if (!allowWhenNavigatorOffline && typeof navigator !== 'undefined' && navigator.onLine === false) {
    scheduleOutboxRetry(2000);
    return { flushed: 0, conflicts: 0, remaining: ramQueue.length, offline: true };
  }
  if (flushInflightPromise) return flushInflightPromise;

  const afterFlushCb = onAfterFlush || registeredAfterFlush;
  flushInflightPromise = (async () => {
    let flushedCount = 0;
    let conflictCount = 0;
    let pausedOffline = false;
    const flushedItems = [];
    const conflictItems = [];
    const touchedTables = new Set();
    const touchedPeriods = new Set();

    let idx = 0;
    while (idx < ramQueue.length) {
      const item = ramQueue[idx];
      if (!force && item.nextAttemptAt && Date.now() < item.nextAttemptAt) {
        idx += 1;
        continue;
      }

      let res;
      try {
        res = await flushSingleOutboxItem(ctx.supabase, item);
      } catch (err) {
        res = { status: isOutboxNetworkError(err) ? 'network_error' : 'error', error: err };
      }

      if (res.status === 'flushed') {
        ramQueue.splice(idx, 1);
        flushedCount += 1;
        flushedItems.push({ ...item, mergedMonthMap: res.mergedMonthMap || null, updatedAt: res.updatedAt || null });
        touchedTables.add(item.table);
        if (item.periodKey && item.periodKey !== 'global') touchedPeriods.add(item.periodKey);
        continue;
      }

      if (res.status === 'conflict') {
        ramQueue.splice(idx, 1);
        conflictCount += 1;
        const conflictRecord = {
          opKey: item.opKey,
          entityType: item.entityType,
          table: item.table,
          periodKey: item.periodKey,
          cellMeta: item.cellMeta || null,
          localPayload: item.payload,
          serverRow: res.serverRow || null,
          baseUpdatedAt: item.baseUpdatedAt || '',
          serverUpdatedAt: res.serverUpdatedAt || '',
          cellConflicts: res.cellConflicts || null,
          detectedAt: new Date().toISOString()
        };
        ramConflicts[item.opKey] = conflictRecord;
        conflictItems.push(conflictRecord);
        if (typeof onConflict === 'function') {
          try { onConflict(conflictRecord); } catch {}
        }
        continue;
      }

      // Network error or transient server error: keep in queue with exponential backoff
      const nextRetry = Number(item.retryCount || 0) + 1;
      const delayMs = computeOutboxBackoffMs(nextRetry - 1);
      item.retryCount = nextRetry;
      item.nextAttemptAt = Date.now() + delayMs;
      item.lastError = String(res.error?.message || 'Koneksi terputus');
      if (res.status === 'network_error' || isOutboxNetworkError(res.error)) {
        pausedOffline = true;
        break;
      }
      if (nextRetry >= 5) {
        // After 5 non-network failures, surface in conflicts store without infinite loop
        ramQueue.splice(idx, 1);
        const errConflict = {
          opKey: item.opKey,
          entityType: item.entityType,
          table: item.table,
          periodKey: item.periodKey,
          cellMeta: item.cellMeta || null,
          localPayload: item.payload,
          serverRow: null,
          errorMessage: item.lastError,
          detectedAt: new Date().toISOString()
        };
        ramConflicts[item.opKey] = errConflict;
        conflictCount += 1;
        conflictItems.push(errConflict);
      } else {
        idx += 1;
      }
    }

    await persistQueue();
    if (conflictItems.length) await persistConflicts();

    if (flushedCount > 0 && typeof afterFlushCb === 'function') {
      try {
        await afterFlushCb({
          ctx,
          flushedItems,
          tables: [...touchedTables],
          periodKeys: [...touchedPeriods]
        });
      } catch {}
    }

    if (ramQueue.length) {
      const nextDelay = ramQueue.reduce((min, it) => {
        const rem = Math.max(500, Number(it.nextAttemptAt || Date.now() + 2000) - Date.now());
        return Math.min(min, rem);
      }, 30000);
      scheduleOutboxRetry(nextDelay);
    } else if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    if (flushedCount > 0 || conflictCount > 0 || pausedOffline) {
      notifyOutboxUpdated({ flushedCount, conflictCount, pausedOffline, periodKeys: [...touchedPeriods] });
    }

    return {
      flushed: flushedCount,
      conflicts: conflictCount,
      remaining: ramQueue.length,
      offline: pausedOffline,
      periodKeys: [...touchedPeriods],
      tables: [...touchedTables]
    };
  })().finally(() => {
    flushInflightPromise = null;
  });
  return flushInflightPromise;
}

export async function resolveOutboxConflictOverwrite(opKey = '', ctx = null, { onAfterFlush = null } = {}) {
  await loadOutboxQueue();
  const c = ramConflicts[opKey];
  if (!c) return { ok: false };
  delete ramConflicts[opKey];
  await persistConflicts();
  await enqueueOutboxMutation({
    entityType: c.entityType,
    opKey: c.opKey,
    periodKey: c.periodKey,
    table: c.table,
    op: c.table === 'portal_settings' ? 'upsert_setting_month' : 'upsert',
    payload: c.localPayload,
    baseUpdatedAt: c.serverUpdatedAt || '',
    cellMeta: c.cellMeta,
    forceOverwrite: true
  });
  if (ctx) {
    return flushOutboxQueue(ctx, { force: true, onAfterFlush });
  }
  return { ok: true, queued: true };
}

export function startOutboxAutoFlush(getCtx = null, { onAfterFlush = null } = {}) {
  if (typeof getCtx === 'function') registeredGetCtx = getCtx;
  if (typeof onAfterFlush === 'function') registeredAfterFlush = onAfterFlush;
  if (!autoFlushStarted) {
    autoFlushStarted = true;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', () => {
        const ctx = typeof registeredGetCtx === 'function' ? registeredGetCtx() : null;
        if (ctx && !ctx.isDemoMode && ctx.supabase) {
          void flushOutboxQueue(ctx, { force: true, onAfterFlush: registeredAfterFlush });
        }
      });
    }
  }
  return loadOutboxQueue().then(q => {
    if (q.length && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      const ctx = typeof registeredGetCtx === 'function' ? registeredGetCtx() : null;
      if (ctx && !ctx.isDemoMode && ctx.supabase) {
        void flushOutboxQueue(ctx, { force: true, onAfterFlush: registeredAfterFlush });
      }
    }
    return q;
  });
}

export async function applyPendingOutboxOverlaysToState(state = null) {
  if (!state || typeof state !== 'object') return state;
  await loadOutboxQueue();
  if (!ramQueue.length) return state;

  for (const item of ramQueue) {
    const p = item?.payload;
    if (!p) continue;

    if (item.table === 'staff_attendance_reviews' && item.op === 'upsert') {
      if (!Array.isArray(state.staffReviews)) state.staffReviews = [];
      const nk = compactNik(p.employee_no || '');
      const wd = String(p.work_date || '').slice(0, 10);
      const idx = state.staffReviews.findIndex(r => compactNik(r.employee_no || '') === nk && String(r.work_date || '').slice(0, 10) === wd);
      if (idx >= 0) state.staffReviews[idx] = { ...state.staffReviews[idx], ...p };
      else state.staffReviews.push(p);
    } else if (item.table === 'staff_meal_overrides') {
      if (!Array.isArray(state.staffMealOverrides)) state.staffMealOverrides = [];
      const nk = compactNik(p.employee_no || '');
      const wd = String(p.work_date || '').slice(0, 10);
      state.staffMealOverrides = state.staffMealOverrides.filter(m => {
        if (p.id && m.id === p.id) return false;
        if (nk && wd && compactNik(m.employee_no || '') === nk && String(m.work_date || '').slice(0, 10) === wd) return false;
        return true;
      });
      if (item.op === 'upsert') state.staffMealOverrides.push(p);
    } else if (item.table === 'portal_settings' && item.op === 'upsert_setting_month') {
      if (!state.driverChecksheetOverrides || typeof state.driverChecksheetOverrides !== 'object') {
        state.driverChecksheetOverrides = {};
      }
      const nk = compactNik(p.nik || '');
      const ymPrefix = `${p.ym}-`;
      const existing = { ...(state.driverChecksheetOverrides[nk] || {}) };
      for (const dk of Object.keys(existing)) {
        if (dk.startsWith(ymPrefix)) delete existing[dk];
      }
      for (const [dk, slotObj] of Object.entries(p.nextEmpOv || {})) {
        if (dk.startsWith(ymPrefix) && slotObj && typeof slotObj === 'object' && Object.keys(slotObj).length) {
          existing[dk] = slotObj;
        }
      }
      if (Object.keys(existing).length) state.driverChecksheetOverrides[nk] = existing;
      else delete state.driverChecksheetOverrides[nk];
    }
  }
  return state;
}

const COMP_COUNT_CODES = ['H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'DS', 'PG'];

export function applyOutboxToStaffComputed(computed = null) {
  if (!computed || !Array.isArray(computed.summaries) || !ramQueue.length) return computed;
  const revItems = ramQueue.filter(it => it.table === 'staff_attendance_reviews' && it.op === 'upsert' && it.payload);
  if (!revItems.length) return computed;

  const byEmpDate = new Map();
  for (const it of revItems) {
    const nk = compactNik(it.payload.employee_no || '');
    const wd = String(it.payload.work_date || '').slice(0, 10);
    if (nk && wd) byEmpDate.set(`${nk}|${wd}`, it.payload);
  }
  if (!byEmpDate.size) return computed;

  for (const sum of computed.summaries) {
    if (!sum || !Array.isArray(sum.days)) continue;
    const nk = compactNik(sum.employee_no || '');
    let touched = false;
    for (const d of sum.days) {
      if (!d?.work_date) continue;
      const rev = byEmpDate.get(`${nk}|${String(d.work_date).slice(0, 10)}`);
      if (!rev) continue;
      d.code = String(rev.final_code || d.code || '');
      d.check_in = rev.check_in_time || '';
      d.check_out = rev.check_out_time || '';
      d.is_confirmed = Boolean(rev.is_confirmed);
      d.reason = rev.reason || '';
      d.source_status = 'OUTBOX_PENDING';
      touched = true;
    }
    if (touched) {
      const counts = {};
      for (const c of COMP_COUNT_CODES) counts[c] = 0;
      counts.MENUNGGU_PERSETUJUAN = 0;
      counts.PENDING = 0;
      for (const d of sum.days) {
        const uc = String(d?.code || '').trim().toUpperCase();
        if (uc === 'PERLU_PEMERIKSAAN_HR') counts.PENDING += 1;
        else if (Object.prototype.hasOwnProperty.call(counts, uc)) counts[uc] += 1;
      }
      sum.counts = counts;
    }
  }
  return computed;
}

export function applyOutboxToStaffMeal(mealReport = null, settings = null) {
  if (!mealReport || !Array.isArray(mealReport.rows) || !ramQueue.length) return mealReport;
  const mealItems = ramQueue.filter(it => it.table === 'staff_meal_overrides' && it.payload);
  if (!mealItems.length) return mealReport;

  const byEmpDate = new Map();
  for (const it of mealItems) {
    const nk = compactNik(it.payload.employee_no || '');
    const wd = String(it.payload.work_date || '').slice(0, 10);
    if (nk && wd) byEmpDate.set(`${nk}|${wd}`, it);
  }
  if (!byEmpDate.size) return mealReport;

  const defaultRate = Number(settings?.meal?.amountPerDay || settings?.attendance?.mealAllowancePerDay || 25000);
  for (const row of mealReport.rows) {
    const nk = compactNik(row.employee_no || '');
    let touched = false;
    for (const d of row.days || []) {
      const it = byEmpDate.get(`${nk}|${String(d?.dateStr || d?.work_date || '').slice(0, 10)}`);
      if (!it) continue;
      if (it.op === 'delete') {
        d.manualOverride = null;
      } else {
        const allow = Boolean(it.payload.eligible);
        d.eligible = allow;
        d.manualOverride = allow;
        d.amount = allow ? (Number(d.rate || row.rate || defaultRate) || defaultRate) : 0;
        d.combinedAmount = Number(d.amount || 0) + Number(d.ekstraMealAmount || 0);
      }
      touched = true;
    }
    if (touched) {
      row.totalEligibleDays = (row.days || []).filter(d => d?.eligible).length;
      row.totalAmount = (row.days || []).reduce((s, d) => s + Number(d?.amount || 0), 0);
      row.totalEkstraMealAmount = (row.days || []).reduce((s, d) => s + Number(d?.ekstraMealAmount || 0), 0);
      row.totalCombinedAmount = (row.days || []).reduce((s, d) => s + Number(d?.combinedAmount ?? d?.amount ?? 0), 0);
    }
  }
  return mealReport;
}

export function resetOutboxForTests() {
  ramQueue = [];
  ramConflicts = {};
  outboxLoaded = true;
  loadPromise = null;
  flushInflightPromise = null;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}
