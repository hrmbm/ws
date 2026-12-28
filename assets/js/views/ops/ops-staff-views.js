// Operational Staff Views: Staff Attendance Management & Staff Reports (Absensi + Uang Makan)
import {
  DEFAULT_OPS_SETTINGS,
  STAFF_ATTENDANCE_CODE_ORDER,
  DEFAULT_STAFF_CODEBOOK,
  formatStaffMealCellBadge,
  calculateEkstraMeal,
  calculateEkstraMealUnits,
  resolveStaffReportSummaryColumns,
  computeStaffReportSummaryMetrics,
  formatReportMetricNumber
} from '../../features/attendance/ops-settings-logic.js?v=20261124-hrga-workspace-22';
import * as assistanceLogic from '../../features/assistance/assistance-logic.js?v=20261124-hrga-workspace-22';
const summarizeAssistanceDisciplinaryCountsByNik = typeof assistanceLogic.summarizeAssistanceDisciplinaryCountsByNik === 'function'
  ? assistanceLogic.summarizeAssistanceDisciplinaryCountsByNik
  : () => new Map();
import {
  compactNik,
  processStaffAttendancePeriod,
  getStaffPayrollPeriodWindow,
  shiftMonthKey,
  getStaffPayrollPeriodKeyForDate,
  processStaffMealAllowanceReport,
  getWeeklyMealPeriodWindow,
  shiftIsoDate,
  normalizeStaffAttendanceCode,
  consolidateCrossSourceEvents,
  resolveStaffWorkSchedule,
  resolveStaffDayMealEligibility,
  computeStaffDayOvertimeHours,
  resolveEmployeeMealException,
  evaluateStaffArrivalStatus,
  evaluateStaffDepartureStatus,
  groupMealReportByDepartment,
  groupMealReportRowsByTitik,
  isReholzEmployeeRecord,
  isReholzKetOntime,
  isEmployeeExcludedFromReport,
  getStaffAdjustmentPriorityRank
} from '../../features/attendance/attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  paginateRows,
  getLocalTodayIso,
  isRootAdminAccount,
  formatDmyDash,
  getEmployeeEffectiveWindow
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import {
  formatAppError,
  renderChunkedRows,
  normalizeTime24Hm,
  formatTime24Typing
} from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from '../../core/config.js?v=20261124-hrga-workspace-22';
import { isConfigured as isSupabaseConfigured } from '../../core/supabase.js?v=20261124-hrga-workspace-22';
import { recordWorkspaceActivity } from '../../core/activity-log.js?v=20261124-hrga-workspace-22';
import {
  HRMS_RELAY_POST_ENABLED,
  canUserPostToHrms,
  buildHrmsAttendanceRecapPostPayload,
  normalizeHrmsConnectorConfig,
  hasCompleteHrmsConnectorConfig,
  callHrmsCloudRelayEndpoint,
  queueAnnualLeaveDeltaToHrms
} from '../../features/attendance/hrms-sync-logic.js?v=20261124-hrga-workspace-22';
import {
  PA_MONTH_NAMES_ID,
  PA_MONTH_NAMES_DISPLAY
} from '../../features/pa/pa-logic.js?v=20261124-hrga-workspace-22';
import {
  loadOpsState,
  loadRawEventsOnDemand,
  isOpsDomainLoaded,
  getCachedOpsSettings,
  readStoredDemoHrmsConfig,
  callStaffComputedRpc,
  callStaffMealRpc,
  hydrateStaffMealRpcPayload,
  invalidateStaffRpcCaches,
  invalidateStaffReportAndMealCaches,
  invalidateOpsDomain,
  invalidatePaWorkspaceCaches,
  syncOpsStateCache,
  saveDemoOpsState,
  ensureLiveEmployeesLoaded,
  loadMonthlyAttendanceRecaps,
  pullAndSaveMonthlyRecapsFromHrms,
  loadEmployeeAssistanceRecords,
  withTimeoutRace,
  getAllKnownEmployees,
  getStaffEmployeesList,
  STAFF_CODE_CLASS_MAP,
  LEWAT_HARI_TAG,
  isLewatHariReason,
  fetchNextDayMorningPunchMap,
  syncPcLeaveAdjustmentsBatch,
  enrichOpsStateWithReholzLive,
  overlayReholzLiveOntoComputed,
  overlayReholzLiveOntoMeal,
  renderOpsPager,
  bindDebouncedInput,
  buildEntitySelectOptionsHtml,
  mountOpsModal,
  loadDriverReportsModule,
  loadXlsx,
  esc,
  fmtIdr,
  showInlineBanner,
  exportSheetXlsx,
  enqueueOutboxMutation,
  flushOutboxQueue,
  loadOutboxQueue,
  getOutboxConflict,
  resolveOutboxConflictOverwrite,
  dismissOutboxConflict,
  applyLocalStaffCellPatchesToStores
} from './ops-core.js?v=20261124-hrga-workspace-22';
import { broadcastCacheInvalidation } from '../../core/data-store.js?v=20261124-hrga-workspace-22';

const dmyCache = new Map();
function formatDmyFast(iso) {
  if (!iso) return '-';
  let cached = dmyCache.get(iso);
  if (!cached) {
    cached = formatDmyDash(iso);
    if (dmyCache.size > 4096) dmyCache.clear();
    dmyCache.set(iso, cached);
  }
  return cached;
}

export async function renderStaffManagementView(host, ctx) {
  const todayIso = getLocalTodayIso();
  if (!host.dataset.staffDateFrom) host.dataset.staffDateFrom = todayIso;
  if (!host.dataset.staffDateTo) host.dataset.staffDateTo = host.dataset.staffDateFrom;
  let dateFrom = host.dataset.staffDateFrom || todayIso;
  let dateTo = host.dataset.staffDateTo || dateFrom;
  if (dateTo < dateFrom) {
    dateTo = dateFrom;
    host.dataset.staffDateTo = dateTo;
  }

  let entityFilter = host.dataset.staffEntity || 'ALL';
  const useLiveRpc = !ctx.isDemoMode && typeof ctx.supabase?.rpc === 'function';
  let state;
  let initialPrefetchedComputed = null;
  if (useLiveRpc) {
    const [loadedState, , prefetchedComp] = await Promise.all([
      loadOpsState(ctx, false, { domain: 'settings' }),
      loadOutboxQueue().catch(() => []),
      callStaffComputedRpc(ctx.supabase, {
        startDate: dateFrom,
        endDate: dateTo,
        entity: entityFilter,
        mode: 'manage'
      })
    ]);
    state = loadedState;
    initialPrefetchedComputed = prefetchedComp;
  } else {
    state = await loadOpsState(ctx, false, { domain: 'attendance' });
  }

  let periodKey = getStaffPayrollPeriodKeyForDate(dateFrom, state.settings);
  let statusFilter = host.dataset.staffStatus === 'AUTO_FLAG'
    ? 'PENDING'
    : (host.dataset.staffStatus || 'PENDING');
  host.dataset.staffStatus = statusFilter;
  const isSuperAdmin = Boolean(
    ctx?.profile?.isRootAdmin ||
    isRootAdminAccount(ctx?.profile || {}) ||
    /^superadmin$/i.test(String(ctx?.profile?.role || ''))
  );

  const attCfg = state.settings.attendance;
  const codebook = attCfg.codebook || DEFAULT_STAFF_CODEBOOK;
  const mealOvMap = new Map(
    (state.staffMealOverrides || [])
      .filter(m => m && m.employee_no && m.work_date)
      .map(m => [`${compactNik(m.employee_no)}|${m.work_date}`, m])
  );
  let rawEventByKeyCache = null;
  let rawEventCacheScope = '';
  const getRawEventByKey = () => {
    const scopeKey = `${dateFrom}|${dateTo}`;
    if (!rawEventByKeyCache || rawEventCacheScope !== scopeKey) {
      rawEventByKeyCache = consolidateCrossSourceEvents(state.rawEvents || [], attCfg.sourcePriority, dateFrom, dateTo);
      rawEventCacheScope = scopeKey;
    }
    return rawEventByKeyCache;
  };

  let employees = [];
  let empByNik = new Map();
  let computed = { window: null, summaries: [] };
  let summaryByNik = new Map();
  let dayLookup = {};
  let staffComputeSeq = 0;
  const priorityDayMemo = new Map();

  const isDateInRange = d => Boolean(d?.work_date && d.work_date >= dateFrom && d.work_date <= dateTo);
  const isStaffDayAttention = d => Boolean(
    d && !d.is_confirmed && d.code === 'PERLU_PEMERIKSAAN_HR'
  );

  const recomputeStaffRangeData = async ({ prefetchedComputed = null } = {}) => {
    const seq = ++staffComputeSeq;
    dateFrom = host.dataset.staffDateFrom || todayIso;
    dateTo = host.dataset.staffDateTo || dateFrom;
    if (dateTo < dateFrom) {
      dateTo = dateFrom;
      host.dataset.staffDateTo = dateTo;
    }
    periodKey = getStaffPayrollPeriodKeyForDate(dateFrom, state.settings);
    entityFilter = host.dataset.staffEntity || 'ALL';
    priorityDayMemo.clear();

    employees = getStaffEmployeesList(ctx, state.settings, entityFilter, true);
    empByNik = new Map(employees.map(e => [compactNik(e.employee_no), e]));

    let nextComputed = null;
    if (useLiveRpc) {
      const [rpcComputed, reholzRes] = await Promise.all([
        prefetchedComputed
          ? Promise.resolve(prefetchedComputed)
          : callStaffComputedRpc(ctx.supabase, {
              startDate: dateFrom,
              endDate: dateTo,
              entity: entityFilter,
              mode: 'manage'
            }),
        state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ')
          ? enrichOpsStateWithReholzLive(state, ctx, { startDate: dateFrom, endDate: dateTo })
          : Promise.resolve({ ok: false, events: [] })
      ]);
      if (seq !== staffComputeSeq) return;
      if (rpcComputed) {
        overlayReholzLiveOntoComputed(rpcComputed, reholzRes?.events || [], state.settings);
      }
      if ((state?.settings?.reholz?.readerEmployeeId || state?.settings?.reholz?.readerEmail) && (state?.settings?.reholz?.readerPin || state?.settings?.reholz?.readerPassword) && (reholzRes?.authError || reholzRes?.error)) {
        showInlineBanner(host, `Reholz: ${reholzRes.authError || reholzRes.error}`, 'err');
      }
      nextComputed = rpcComputed;
    }
    if (seq !== staffComputeSeq) return;

    if (!nextComputed) {
      if (!ctx.isDemoMode && (!isOpsDomainLoaded('attendance') || !state?._rawEventsIncluded)) {
        state = await loadOpsState(ctx, false, { domain: 'attendance', includeRawEvents: true });
        if (seq !== staffComputeSeq) return;
      }
      if (!ctx.isDemoMode && !(state.rawEvents || []).length) {
        await loadRawEventsOnDemand(ctx, { state, startDate: dateFrom, endDate: dateTo, attachToState: true });
        if (seq !== staffComputeSeq) return;
      }
      if (state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ')) {
        await enrichOpsStateWithReholzLive(state, ctx, { startDate: dateFrom, endDate: dateTo, mergeIntoStateRawEvents: true });
        if (seq !== staffComputeSeq) return;
      }
      const startPk = getStaffPayrollPeriodKeyForDate(dateFrom, state.settings);
      const endPk = getStaffPayrollPeriodKeyForDate(dateTo, state.settings);
      const periodKeysToCompute = [periodKey];
      if (!periodKeysToCompute.includes(startPk)) periodKeysToCompute.push(startPk);
      let cursorPk = startPk;
      for (let guard = 0; guard < 6 && cursorPk <= endPk; guard++) {
        if (!periodKeysToCompute.includes(cursorPk)) periodKeysToCompute.push(cursorPk);
        cursorPk = shiftMonthKey(cursorPk, 1);
      }

      const periodOutputs = periodKeysToCompute.map(pk =>
        processStaffAttendancePeriod({
          periodKey: pk,
          employees,
          rawEvents: state.rawEvents,
          calendarDays: state.calendarDays,
          holidaySchedules: state.conditionalHolidays,
          leaveBalances: state.cutiBalances,
          existingReviews: state.staffReviews,
          mealOverrides: state.staffMealOverrides || [],
          settings: state.settings,
          dateRange: { startDate: dateFrom, endDate: dateTo }
        })
      );
      const baseComputed = periodOutputs[0];
      const mergedDaysByNik = new Map();
      for (const out of periodOutputs) {
        for (const s of out.summaries) {
          const nk = compactNik(s.employee_no);
          if (!mergedDaysByNik.has(nk)) mergedDaysByNik.set(nk, new Map());
          const dMap = mergedDaysByNik.get(nk);
          for (const d of s.days) dMap.set(d.work_date, d);
        }
      }
      nextComputed = {
        window: baseComputed.window,
        summaries: baseComputed.summaries.map(s => {
          const nk = compactNik(s.employee_no);
          const mergedDays = [...(mergedDaysByNik.get(nk)?.values() || s.days)].sort((a, b) =>
            String(a.work_date).localeCompare(String(b.work_date))
          );
          return { ...s, days: mergedDays };
        })
      };
    }

    if (nextComputed && getAllKnownEmployees(ctx).length > 0) {
      nextComputed = {
        ...nextComputed,
        summaries: nextComputed.summaries.filter(s => empByNik.has(compactNik(s.employee_no)))
      };
    }

    computed = nextComputed;
    summaryByNik = new Map(computed.summaries.map(s => [compactNik(s.employee_no), s]));
    dayLookup = {};
    const needsRawFallback = computed.summaries.some(sum => (sum.days || []).some(d => d && d.code !== '-' && !('uploaded_check_in' in d)));
    if (needsRawFallback && !ctx.isDemoMode && (!isOpsDomainLoaded('attendance') || !state?._rawEventsIncluded)) {
      state = await loadOpsState(ctx, false, { domain: 'attendance', includeRawEvents: true });
      if (seq !== staffComputeSeq) return;
    }
    if (needsRawFallback && !ctx.isDemoMode && !(state.rawEvents || []).length) {
      await loadRawEventsOnDemand(ctx, { state, startDate: dateFrom, endDate: dateTo, attachToState: true });
      if (seq !== staffComputeSeq) return;
    }
    const fallbackRawMap = needsRawFallback ? getRawEventByKey() : null;
    for (const sum of computed.summaries) {
      const nk = compactNik(sum.employee_no);
      dayLookup[nk] = {};
      for (const d of sum.days) {
        const ov = mealOvMap.get(`${nk}|${d.work_date}`);
        const rawEv = fallbackRawMap ? fallbackRawMap.get(`${nk}|${d.work_date}`) : null;
        const upIn = 'uploaded_check_in' in d ? String(d.uploaded_check_in || '').slice(0, 5) : String(rawEv?.check_in || '').slice(0, 5);
        const upOut = 'uploaded_check_out' in d ? String(d.uploaded_check_out || '').slice(0, 5) : String(rawEv?.check_out || '').slice(0, 5);
        const mealModeVal = ov
          ? (ov.eligible ? 'allow' : 'deny')
          : (d.mealOverridden ? (d.getsMealAllowance ? 'allow' : 'deny') : 'auto');
        const mealReasonVal = ov?.reason || (d.mealOverridden ? (d.mealReason || '') : '') || d.review_reason || '';
        dayLookup[nk][d.work_date] = {
          code: d.code,
          isOffDay: Boolean(d.isOffDay || d.isSunday || d.isHoliday || String(d.code || '').toUpperCase() === 'OFF'),
          check_in: d.check_in || '',
          check_out: d.check_out || '',
          uploaded_check_in: upIn,
          uploaded_check_out: upOut,
          ruleFlags: d.ruleFlags || [],
          is_confirmed: Boolean(d.is_confirmed),
          isLewatHari: Boolean(d.isLewatHari || d.isOvernight || isLewatHariReason(d.review_reason)),
          mealMode: mealModeVal,
          mealReason: mealReasonVal,
          hasServerMealInfo: 'mealAmount' in d || 'ekstraMealAmount' in d,
          serverMealEligible: Boolean(d.getsMealAllowance),
          serverMealAmount: Number(d.mealAmount || 0),
          serverMealReason: String(d.mealReason || ''),
          serverOtHours: Number(d.overtimeHours || 0),
          serverEkstraAmount: Number(d.ekstraMealAmount || 0)
        };
      }
    }
  };

  await recomputeStaffRangeData({ prefetchedComputed: initialPrefetchedComputed });
  initialPrefetchedComputed = null;

  let neighborPrefetchTimer = 0;
  const prefetchedWindows = [];
  const scheduleNeighborWindowPrefetch = () => {
    if (!useLiveRpc) return;
    if (neighborPrefetchTimer) clearTimeout(neighborPrefetchTimer);
    neighborPrefetchTimer = setTimeout(() => {
      neighborPrefetchTimer = 0;
      if (!host.isConnected) return;
      if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
      const curSpanDays = Math.max(1, Math.round((Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86400000) + 1);
      if (curSpanDays > 14) return;
      const needEndCandidate = shiftIsoDate(dateTo, 1);
      const needEnd = needEndCandidate > todayIso ? todayIso : needEndCandidate;
      const needStart = shiftIsoDate(dateFrom, -4);
      const alreadyCovered = prefetchedWindows.some(w =>
        w.entity === entityFilter && w.start <= needStart && w.end >= needEnd
      );
      if (alreadyCovered) return;
      const pfEnd = needEnd;
      const pfStart = shiftIsoDate(pfEnd, -13);
      const entry = { start: pfStart, end: pfEnd, entity: entityFilter };
      prefetchedWindows.push(entry);
      if (prefetchedWindows.length > 6) prefetchedWindows.shift();
      const dropEntry = () => {
        const idx = prefetchedWindows.indexOf(entry);
        if (idx >= 0) prefetchedWindows.splice(idx, 1);
      };
      void callStaffComputedRpc(ctx.supabase, {
        startDate: pfStart,
        endDate: pfEnd,
        entity: entityFilter,
        mode: 'manage'
      }).catch(dropEntry);
      if (state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ')) {
        void enrichOpsStateWithReholzLive(state, ctx, { startDate: pfStart, endDate: pfEnd }).catch(() => {});
      }
    }, 180);
  };

  const nextMorningPunchCache = new Map();
  const findNextMorningLocal = (nik, workDate) => {
    const nextDate = shiftIsoDate(workDate, 1);
    const nk = compactNik(nik);
    const cacheKey = `${nk}|${nextDate}`;
    if (nextMorningPunchCache.has(cacheKey)) return nextMorningPunchCache.get(cacheKey);
    const candidates = [];
    for (const ev of state.rawEvents || []) {
      if (compactNik(ev?.employee_no || '') !== nk || String(ev?.work_date || '').slice(0, 10) !== nextDate) continue;
      for (const rawT of [ev.check_in, ev.check_out]) {
        const hm = normalizeTime24Hm(rawT || '');
        if (hm && hm < '12:00') candidates.push(hm);
      }
    }
    const sumNext = summaryByNik.get(nk)?.days?.find(d => d.work_date === nextDate);
    if (sumNext) {
      for (const rawT of [sumNext.uploaded_check_in, sumNext.check_in, sumNext.uploaded_check_out]) {
        const hm = normalizeTime24Hm(rawT || '');
        if (hm && hm < '12:00') candidates.push(hm);
      }
    }
    candidates.sort();
    if (candidates.length) {
      nextMorningPunchCache.set(cacheKey, candidates[0]);
      return candidates[0];
    }
    return '';
  };

  const resolveNextDayMorningPunch = async (nik, workDate) => {
    const localHit = findNextMorningLocal(nik, workDate);
    if (localHit) return localHit;
    const nextDate = shiftIsoDate(workDate, 1);
    const nk = compactNik(nik);
    const cacheKey = `${nk}|${nextDate}`;
    if (nextMorningPunchCache.has(cacheKey)) return nextMorningPunchCache.get(cacheKey);
    if (useLiveRpc) {
      const fetched = await fetchNextDayMorningPunchMap(ctx.supabase, [nextDate], [nik]);
      const hit = fetched.get(cacheKey) || '';
      nextMorningPunchCache.set(cacheKey, hit);
      return hit;
    }
    nextMorningPunchCache.set(cacheKey, '');
    return '';
  };

  const STAFF_DROPDOWN_CODES = [...STAFF_ATTENDANCE_CODE_ORDER, 'OFF'];
  const codeSelectOptsCache = new Map();
  const codeSelectOptionsHtml = selectedCode => {
    const cleanSel = selectedCode === 'LEWAT_HARI'
      ? 'LEWAT_HARI'
      : (STAFF_DROPDOWN_CODES.includes(selectedCode) ? selectedCode : '');
    if (codeSelectOptsCache.has(cleanSel)) return codeSelectOptsCache.get(cleanSel);
    const promptOpt = !cleanSel ? '<option value="" selected disabled>-- Pilih Kode --</option>' : '';
    const html = promptOpt + STAFF_DROPDOWN_CODES.map(c =>
      `<option value="${c}" ${cleanSel === c ? 'selected' : ''}>${c} — ${esc(codebook[c] || DEFAULT_STAFF_CODEBOOK[c] || c)}</option>`
    ).join('') +
      `<option value="LEWAT_HARI" ${cleanSel === 'LEWAT_HARI' ? 'selected' : ''}>Lewat Hari (Transaksi Hari Ini)</option>`;
    codeSelectOptsCache.set(cleanSel, html);
    return html;
  };

  const pendingEditsByKey = new Map();
  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;

  host.innerHTML = `
    <div class="ops-stack">
      <div class="card ops-card">
        <div class="ops-head">
          <div>
            <h2>Staff Attendance Management</h2>
          </div>
          <div class="ops-actions">
            <select id="ops-staff-entity" class="input" aria-label="Filter entitas staff">
              ${buildEntitySelectOptionsHtml(entityFilter)}
            </select>
            <button type="button" class="btn btn-secondary" id="ops-staff-refresh">↻ Refresh</button>
            <button type="button" class="btn btn-primary" id="ops-staff-save-all" disabled>Simpan Penyesuaian</button>
          </div>
        </div>

        <div class="ops-staff-controls-row">
          <div class="ops-field ops-field-stepper">
            <span>Tanggal</span>
            <div class="ops-period-stepper">
              <button type="button" class="btn btn-sm btn-secondary" id="ops-staff-focus-prev">&lt; Prev</button>
              <input id="ops-staff-date-from" type="date" class="input" value="${esc(dateFrom)}" aria-label="Dari tanggal">
              <span class="ops-range-sep">s/d</span>
              <input id="ops-staff-date-to" type="date" class="input" value="${esc(dateTo)}" aria-label="Sampai tanggal">
              <button type="button" class="btn btn-sm btn-secondary" id="ops-staff-focus-next">Next &gt;</button>
            </div>
          </div>
          <label class="ops-field"><span>Filter Status</span>
            <select id="ops-staff-status" class="input">
              <option value="PENDING" ${statusFilter === 'PENDING' ? 'selected' : ''}>Perlu Penyesuaian HR</option>
              <option value="REHOLZ_PENDING" ${statusFilter === 'REHOLZ_PENDING' ? 'selected' : ''}>Menunggu Persetujuan (Reholz)</option>
              <option value="PIKET" ${statusFilter === 'PIKET' ? 'selected' : ''}>Holiday Duty (P)</option>
              <option value="CONFIRMED" ${statusFilter === 'CONFIRMED' ? 'selected' : ''}>Sudah Disesuaikan Manual</option>
              <option value="ALL" ${statusFilter === 'ALL' ? 'selected' : ''}>Semua Karyawan (${computed.summaries.length})</option>
            </select>
          </label>
          <label class="ops-field"><span>Cari Nama / NIK</span>
            <input id="ops-staff-search" type="search" class="input" value="${esc(host.dataset.staffQuery || '')}" placeholder="Ketik nama atau NIK...">
          </label>
        </div>
      </div>

      <div id="ops-staff-kpis" class="kpi-grid ops-kpi-4"></div>

      <div class="card ops-card">
        <div class="table-wrap">
          <table data-no-filter="true">
            <thead>
              <tr>
                <th>NIK</th>
                <th>Nama</th>
                <th>Tanggal</th>
                <th>Jam Masuk / Pulang (24j)</th>
                <th>Penyesuaian Kehadiran</th>
                <th>Uang Makan</th>
                <th>Catatan</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody id="ops-staff-tbody"></tbody>
          </table>
        </div>
        <div id="ops-staff-pager"></div>
      </div>
    </div>
  `;

  let lastBulkCount = -1;
  const syncBulkSaveButton = () => {
    const bulkBtn = host.querySelector('#ops-staff-save-all');
    if (!bulkBtn) return;
    const count = pendingEditsByKey.size;
    if (count === lastBulkCount) return;
    lastBulkCount = count;
    bulkBtn.disabled = count === 0;
    bulkBtn.textContent = count > 0 ? `Simpan Penyesuaian (${count})` : 'Simpan Penyesuaian';
  };

  const updateKpiCards = (counts = null) => {
    const rangeLabel = dateFrom === dateTo
      ? formatDmyDash(dateFrom)
      : `${formatDmyDash(dateFrom)} s/d ${formatDmyDash(dateTo)}`;
    let totalUnifiedAttention = counts?.totalUnifiedAttention ?? 0;
    let totalReholzPending = counts?.totalReholzPending ?? 0;
    let totalLateEarly = counts?.totalLateEarly ?? 0;
    let totalConfirmed = counts?.totalConfirmed ?? 0;
    if (!counts) {
      for (const r of computed.summaries) {
        let hasAtt = false;
        let hasRhzPend = false;
        let hasLe = false;
        let hasConf = false;
        for (const d of r.days) {
          if (!isDateInRange(d)) continue;
          if (isStaffDayAttention(d)) hasAtt = true;
          if (d.code === 'MENUNGGU_PERSETUJUAN') hasRhzPend = true;
          if (!d.is_confirmed && !d.isOffDay && (d.code === 'T' || d.code === 'PA')) hasLe = true;
          if (d.is_confirmed) hasConf = true;
        }
        if (hasAtt) totalUnifiedAttention++;
        if (hasRhzPend) totalReholzPending++;
        if (hasLe) totalLateEarly++;
        if (hasConf) totalConfirmed++;
      }
    }

    const kpiBox = host.querySelector('#ops-staff-kpis');
    if (kpiBox) {
      kpiBox.innerHTML = `
        <div class="card kpi-card"><div class="kpi-label">Karyawan &amp; Driver</div><div class="kpi-val">${computed.summaries.length}</div></div>
        <div class="card kpi-card"><div class="kpi-label">Perlu Penyesuaian HR (${esc(rangeLabel)})</div><div class="kpi-val ${totalUnifiedAttention ? 'text-danger' : ''}">${totalUnifiedAttention}</div></div>
        <div class="card kpi-card"><div class="kpi-label">Menunggu Persetujuan</div><div class="kpi-val">${totalReholzPending}</div></div>
        <div class="card kpi-card"><div class="kpi-label">Disesuaikan Manual · T/PA (${totalLateEarly})</div><div class="kpi-val">${totalConfirmed}</div></div>
      `;
    }
    const allOpt = host.querySelector('#ops-staff-status option[value="ALL"]');
    if (allOpt) allOpt.textContent = `Semua Karyawan (${computed.summaries.length})`;
  };

  const renderRowStatusHtml = (nik, isConfirmed, workDate = '', dayCode = '') => {
    const nk = compactNik(nik);
    const editKey = workDate ? `${nk}|${workDate}` : '';
    const conflict = workDate
      ? (getOutboxConflict(`rev::${nk}::${workDate}`) || getOutboxConflict(`meal::${nk}::${workDate}`))
      : null;
    const conflictBadge = conflict
      ? `<button type="button" class="ops-cell-conflict" data-conflict-key="${esc(conflict.opKey)}" title="Konflik sinkronisasi — klik untuk selesaikan" aria-label="Konflik sinkronisasi">!</button>`
      : '';
    const isDirty = Boolean(editKey && pendingEditsByKey.has(editKey));
    if (isDirty) {
      const unsavePart = (isConfirmed && isSuperAdmin)
        ? ` <button type="button" class="btn btn-sm btn-secondary ops-rev-unsave" data-nik="${esc(nik)}" title="Kembalikan ke Perlu Penyesuaian HR">Unsave</button>`
        : '';
      return `<div class="ops-rev-actions"><span class="pill gold ops-rev-dirty-badge">Siap Simpan</span>${unsavePart}${conflictBadge}</div>`;
    }
    if (dayCode === 'MENUNGGU_PERSETUJUAN' && !isConfirmed) {
      return `<div class="ops-rev-actions"><span class="pill gold" title="Menunggu persetujuan di Reholz">⏳ Menunggu Persetujuan</span>${conflictBadge}</div>`;
    }
    if (isConfirmed) {
      if (!isSuperAdmin) {
        return `<div class="ops-rev-actions"><span class="pill green">Tersimpan</span>${conflictBadge}</div>`;
      }
      return `
        <div class="ops-rev-actions">
          <span class="pill green">Tersimpan</span>
          <button type="button" class="btn btn-sm btn-secondary ops-rev-unsave" data-nik="${esc(nik)}" title="Kembalikan ke Perlu Penyesuaian HR">Unsave</button>
          ${conflictBadge}
        </div>
      `;
    }
    if (dayCode === 'PERLU_PEMERIKSAAN_HR') {
      return `<div class="ops-rev-actions"><span class="pill danger">Perlu Penyesuaian</span>${conflictBadge}</div>`;
    }
    return `<div class="ops-rev-actions"><span class="pill muted">Otomatis</span>${conflictBadge}</div>`;
  };

  const renderPunchEditorHtml = (nik, empName, dInfo, readOnly, pendingOverride = null) => {
    const isLewatHari = pendingOverride
      ? pendingOverride.code === 'LEWAT_HARI'
      : Boolean(dInfo?.isLewatHari);
    const uploadedIn = normalizeTime24Hm(dInfo?.uploaded_check_in || '') || String(dInfo?.uploaded_check_in || '').slice(0, 5);
    const uploadedOut = normalizeTime24Hm(dInfo?.uploaded_check_out || '') || String(dInfo?.uploaded_check_out || '').slice(0, 5);
    const rawIn = uploadedIn || (pendingOverride ? pendingOverride.rawIn : String(dInfo?.check_in || '').slice(0, 5));
    const rawOut = pendingOverride
      ? (isLewatHari ? pendingOverride.rawOut : (uploadedOut || pendingOverride.rawOut))
      : (isLewatHari ? (String(dInfo?.check_out || '').slice(0, 5) || uploadedOut) : (uploadedOut || String(dInfo?.check_out || '').slice(0, 5)));
    const inVal = normalizeTime24Hm(rawIn) || String(rawIn || '').slice(0, 5);
    const outVal = normalizeTime24Hm(rawOut) || String(rawOut || '').slice(0, 5);
    const effCode = String(pendingOverride?.code || dInfo?.code || '').toUpperCase();
    const skipMissingHighlight = ['S', 'I', 'A', 'P', 'CT', 'CI', 'PC', 'L', 'OFF', 'PG', 'MENUNGGU_PERSETUJUAN'].includes(effCode);
    const inMissing = !skipMissingHighlight && !inVal;
    const outMissing = !skipMissingHighlight && !outVal;
    const inLocked = Boolean(readOnly || uploadedIn);
    const outLocked = Boolean(readOnly || (!isLewatHari && uploadedOut));
    return `
      <div class="ops-rev-time-pair">
        <input type="text" inputmode="numeric" maxlength="5" placeholder="HH:mm" autocomplete="off" class="input ops-rev-in ${inMissing ? 'is-missing' : ''} ${inLocked ? 'is-locked-punch' : ''}" data-nik="${esc(nik)}" value="${esc(inVal)}" ${inLocked ? 'disabled' : ''} title="${uploadedIn ? 'Jam Masuk dari Upload Attendance (Terkunci)' : 'Jam Masuk 24 Jam (HH:mm)'}" aria-label="Jam Masuk ${esc(empName)}">
        <span class="ops-rev-time-sep">–</span>
        <input type="text" inputmode="numeric" maxlength="5" placeholder="HH:mm" autocomplete="off" class="input ops-rev-out ${outMissing ? 'is-missing' : ''} ${outLocked ? 'is-locked-punch' : ''}" data-nik="${esc(nik)}" value="${esc(outVal)}" ${outLocked ? 'disabled' : ''} title="${isLewatHari ? 'Jam Keluar Pagi H+1 (Boleh edit manual)' : (uploadedOut ? 'Jam Pulang dari Upload Attendance (Terkunci)' : 'Jam Pulang 24 Jam (HH:mm)')}" aria-label="Jam Pulang ${esc(empName)}">
      </div>
      ${dInfo?.ruleFlags?.length ? `<div class="ops-meta-line">Aturan: ${esc(dInfo.ruleFlags.join(' + '))}</div>` : ''}
    `;
  };

  const pickEmployeePriorityDay = (row, mode) => {
    const memoKey = `${compactNik(row?.employee_no || '')}|${mode}|${dateFrom}|${dateTo}`;
    const cached = priorityDayMemo.get(memoKey);
    if (cached) return cached;
    const rangeValidDays = (row?.days || []).filter(d => d.code !== '-' && isDateInRange(d));
    const validDays = rangeValidDays.length ? rangeValidDays : (row?.days || []).filter(d => d.code !== '-');
    if (!validDays.length) {
      const res = { validDays, defaultDay: null, priorityRank: 9 };
      priorityDayMemo.set(memoKey, res);
      return res;
    }
    const candidates = mode === 'CONFIRMED'
      ? (validDays.some(d => d.is_confirmed) ? validDays.filter(d => d.is_confirmed) : validDays)
      : mode === 'REHOLZ_PENDING'
        ? (validDays.some(d => d.code === 'MENUNGGU_PERSETUJUAN') ? validDays.filter(d => d.code === 'MENUNGGU_PERSETUJUAN') : validDays)
        : mode === 'PIKET'
          ? (validDays.some(d => d.code === 'P') ? validDays.filter(d => d.code === 'P') : validDays)
          : (mode === 'PENDING' && validDays.some(d => isStaffDayAttention(d)) ? validDays.filter(d => isStaffDayAttention(d)) : validDays);
    let best = candidates[0];
    let bestRank = getStaffAdjustmentPriorityRank(best);
    for (let i = 1; i < candidates.length; i++) {
      const cand = candidates[i];
      const rank = getStaffAdjustmentPriorityRank(cand);
      if (
        rank < bestRank ||
        (rank === bestRank && Boolean(cand.is_confirmed) < Boolean(best.is_confirmed)) ||
        (rank === bestRank && Boolean(cand.is_confirmed) === Boolean(best.is_confirmed) && String(cand.work_date || '') < String(best.work_date || ''))
      ) {
        best = cand;
        bestRank = rank;
      }
    }
    const res = { validDays, defaultDay: best, priorityRank: bestRank };
    priorityDayMemo.set(memoKey, res);
    return res;
  };

  const renderMealPreviewHtml = (nik, workDate, dInfo = {}, pendingOverride = null) => {
    const nk = compactNik(nik);
    const empObj = empByNik.get(nk) || summaryByNik.get(nk) || { employee_no: nik, home_base: 'PASURUAN', company_entity: 'MITRA' };
    const isLewatHari = pendingOverride
      ? pendingOverride.code === 'LEWAT_HARI'
      : Boolean(dInfo?.isLewatHari);
    const uploadedIn = normalizeTime24Hm(dInfo?.uploaded_check_in || '') || String(dInfo?.uploaded_check_in || '').slice(0, 5);
    const uploadedOut = normalizeTime24Hm(dInfo?.uploaded_check_out || '') || String(dInfo?.uploaded_check_out || '').slice(0, 5);
    const rawIn = uploadedIn || (pendingOverride ? pendingOverride.rawIn : String(dInfo?.check_in || '').slice(0, 5));
    const rawOut = pendingOverride
      ? (isLewatHari ? pendingOverride.rawOut : (uploadedOut || pendingOverride.rawOut))
      : (isLewatHari ? (String(dInfo?.check_out || '').slice(0, 5) || uploadedOut) : (uploadedOut || String(dInfo?.check_out || '').slice(0, 5)));
    const hmIn = normalizeTime24Hm(rawIn);
    const hmOut = normalizeTime24Hm(rawOut);
    const effIn = hmIn ? `${hmIn}:00` : '';
    const effOut = hmOut ? `${hmOut}:00` : '';

    const rawSelCode = pendingOverride ? pendingOverride.code : (dInfo?.isLewatHari ? 'LEWAT_HARI' : (dInfo?.code || ''));
    const effCode = rawSelCode === 'LEWAT_HARI'
      ? (effIn && effOut ? (inferCodeFromTimes(nik, workDate, effIn, effOut, { isOvernight: true }) || 'H') : 'H')
      : normalizeStaffAttendanceCode(rawSelCode || '', { settings: state.settings });

    const dow = workDate ? new Date(`${workDate}T00:00:00Z`).getUTCDay() : 1;
    const isOffDay = Boolean(dInfo?.isOffDay || dow === 0 || effCode === 'OFF');
    const effMealMode = pendingOverride ? pendingOverride.mealMode : (dInfo?.mealMode || 'auto');

    let mealEligible = false;
    let mealAmount = 0;
    let mealReason = '';
    let otHours = 0;
    let ekstraAmt = 0;
    let cutoffHm = '';

    const canUseServerSnapshot = Boolean(!pendingOverride && dInfo?.hasServerMealInfo);
    if (canUseServerSnapshot) {
      mealEligible = Boolean(dInfo.serverMealEligible);
      mealAmount = Number(dInfo.serverMealAmount || 0);
      mealReason = String(dInfo.serverMealReason || '');
      otHours = Number(dInfo.serverOtHours || 0);
      ekstraAmt = Number(dInfo.serverEkstraAmount || 0);
      if (effIn && !mealEligible && mealReason && /Tap >|melewati batas/i.test(mealReason)) {
        const sched = resolveStaffWorkSchedule(empObj, workDate, state.settings);
        cutoffHm = (evaluateStaffArrivalStatus({ checkInTime: effIn, scheduleStart: sched.startTime, settings: state.settings })?.mealCutoff || '').slice(0, 5);
      }
    } else {
      const mealOverride = effMealMode === 'allow'
        ? { eligible: true, reason: 'Override Manual: Dapat' }
        : (effMealMode === 'deny' ? { eligible: false, reason: 'Override Manual: Tidak Dapat' } : null);
      const sched = resolveStaffWorkSchedule(empObj, workDate, state.settings);
      const ev = (state.rawEvents || []).length ? (getRawEventByKey().get(`${nk}|${workDate}`) || null) : null;
      const hasCustomSched = sched.ruleSource === 'manual_exception' || sched.ruleSource === 'custom_personnel';
      const reholzOntime = !hasCustomSched && isReholzEmployeeRecord(empObj, ev) && isReholzKetOntime(ev);
      const rawArrEval = effIn
        ? evaluateStaffArrivalStatus({ checkInTime: effIn, scheduleStart: sched.startTime, settings: state.settings, manualMealOverride: mealOverride })
        : null;
      cutoffHm = (rawArrEval?.mealCutoff || '').slice(0, 5);
      const arrivalEval = rawArrEval && reholzOntime ? { ...rawArrEval, isLate: false, code: 'H' } : rawArrEval;
      const rawDepEval = effOut
        ? evaluateStaffDepartureStatus({ checkOutTime: effOut, scheduleEnd: sched.endTime, workDate, isOvernight: isLewatHari, settings: state.settings })
        : null;
      const departureEval = rawDepEval && reholzOntime ? { ...rawDepEval, isEarlyLeave: false, isEarlyMealForfeit: false, code: 'H' } : rawDepEval;
      const mealRes = (isOffDay && !mealOverride)
        ? { eligible: false, amount: 0, reason: 'Libur' }
        : resolveStaffDayMealEligibility({
            employee: empObj,
            workDate,
            dow,
            isOffDay,
            attCode: effCode,
            checkIn: effIn,
            checkOut: effOut,
            arrivalEval,
            departureEval,
            mealOverride,
            settings: state.settings
          });
      mealEligible = Boolean(mealRes.eligible);
      mealAmount = Number(mealRes.amount || 0);
      mealReason = String(mealRes.reason || '');

      const mealEx = resolveEmployeeMealException(empObj, state.settings);
      const exBlocksEkstra = mealEx?.mode === 'none' && !mealEx.includeEkstraMeal;
      const isDriverEmp = Boolean(empObj?.is_driver) || /SOPIR|DRIVER/i.test(String(empObj?.position || '')) || /SOPIR|DRIVER/i.test(String(empObj?.department || ''));
      const drvBlocksEkstra = isDriverEmp && state.settings?.driver?.driverEkstraMealEnabled !== true;
      const hasCompletePunchForOt = attCfg.mealRequireCheckout === false || Boolean(effIn && effOut);
      otHours = (!isOffDay && effCode !== 'OFF')
        ? computeStaffDayOvertimeHours({
            isOffDay,
            isSaturday: sched.isSaturday,
            checkIn: effIn,
            checkOut: effOut,
            scheduleEnd: sched.endTime,
            isOvernight: isLewatHari,
            settings: state.settings
          })
        : 0;
      ekstraAmt = (!isOffDay && effCode !== 'OFF' && !exBlocksEkstra && !drvBlocksEkstra && hasCompletePunchForOt && ['H', 'T', 'PA'].includes(effCode))
        ? calculateEkstraMeal(otHours, state.settings)
        : 0;
    }

    const exUnits = ekstraAmt > 0 ? calculateEkstraMealUnits({ ekstraMealAmount: ekstraAmt, overtimeHours: otHours }, state.settings) : 0;
    const prefix = effMealMode === 'auto' ? 'Auto' : 'Manual';
    const cls = mealEligible
      ? 'ops-meal-prev-yes'
      : (ekstraAmt > 0 ? 'ops-meal-prev-ekstra' : 'ops-meal-prev-no');
    let text = '';
    if (mealEligible && ekstraAmt > 0) {
      text = `${prefix}: Dapat UM (${fmtIdr(mealAmount)}) · Ex ${exUnits} (${fmtIdr(ekstraAmt)})`;
    } else if (mealEligible) {
      text = `${prefix}: Dapat UM (${fmtIdr(mealAmount)})`;
    } else if (ekstraAmt > 0) {
      text = `${prefix}: Tidak Dapat UM · Ex ${exUnits} (${fmtIdr(ekstraAmt)})`;
    } else if (isOffDay) {
      text = 'Libur (Tidak dapat UM)';
    } else if (effMealMode === 'deny') {
      text = 'Manual: Tidak Dapat UM';
    } else if (mealReason && /Tap >|melewati batas/i.test(mealReason)) {
      text = `${prefix}: Tidak Dapat UM (${cutoffHm ? `Masuk > ${cutoffHm}` : 'Terlambat'})`;
    } else if (mealReason) {
      text = `${prefix}: ${mealReason}`;
    } else {
      text = `${prefix}: Tidak Dapat UM`;
    }
    return `<div class="ops-meta-line ops-meal-preview ${cls}" title="${esc(mealReason || text)}">${esc(text)}</div>`;
  };

  const buildStaffRowHtml = entry => {
    const { row, validDays, defaultDay } = entry;
    const selDate = defaultDay?.work_date || dateFrom;
    const selDay = (defaultDay && defaultDay.work_date === selDate)
      ? defaultDay
      : (row.days.find(d => d.work_date === selDate) || {});
    const nk = compactNik(row.employee_no);
    const dayRec = dayLookup[nk]?.[selDate] || selDay;
    const selOv = mealOvMap.get(`${nk}|${selDate}`);
    const pendingOv = pendingEditsByKey.get(`${nk}|${selDate}`) || null;
    const isRowLewatHari = Boolean(dayRec.isLewatHari || selDay.isLewatHari);
    const effectiveCode = pendingOv ? pendingOv.code : (isRowLewatHari ? 'LEWAT_HARI' : selDay.code);
    const effectiveMealMode = pendingOv ? pendingOv.mealMode : (selOv ? (selOv.eligible ? 'allow' : 'deny') : (dayRec.mealMode || 'auto'));
    const effectiveNote = pendingOv ? pendingOv.note : (selOv?.reason || dayRec.mealReason || selDay.review_reason || '');
    const rowReadOnly = Boolean(selDay.is_confirmed && !isSuperAdmin);

    return `
      <tr data-staff-nik="${esc(row.employee_no)}" data-staff-date="${esc(selDate)}" class="${pendingOv ? 'is-dirty-row' : ''}">
        <td class="nowrap"><code>${esc(row.employee_no)}</code></td>
        <td style="min-width:190px"><b>${esc(row.employee_name)}</b></td>
        <td>
          <select class="input ops-rev-date" style="min-width:170px" data-nik="${esc(row.employee_no)}" aria-label="Pilih tanggal untuk ${esc(row.employee_name)}">
            ${validDays.map(d => {
              const tag = d.code === 'PERLU_PEMERIKSAAN_HR'
                ? 'Belum'
                : (d.code === 'MENUNGGU_PERSETUJUAN' ? 'Menunggu Persetujuan' : d.code);
              return `<option value="${d.work_date}" ${selDate === d.work_date ? 'selected' : ''}>${formatDmyFast(d.work_date)} (${d.dayShort}) · ${tag}${d.is_confirmed ? ' ✓' : ''}</option>`;
            }).join('')}
          </select>
        </td>
        <td class="nowrap ops-rev-punch" data-nik="${esc(row.employee_no)}" style="font-variant-numeric:tabular-nums">
          ${renderPunchEditorHtml(row.employee_no, row.employee_name, dayRec, rowReadOnly, pendingOv)}
        </td>
        <td>
          <select class="input ops-rev-code" style="min-width:185px" data-nik="${esc(row.employee_no)}" ${rowReadOnly ? 'disabled' : ''} aria-label="Pilih kode kehadiran untuk ${esc(row.employee_name)}">
            ${codeSelectOptionsHtml(effectiveCode)}
          </select>
        </td>
        <td>
          <select class="input ops-rev-meal" style="min-width:160px" data-nik="${esc(row.employee_no)}" ${rowReadOnly ? 'disabled' : ''} aria-label="Status uang makan untuk ${esc(row.employee_name)}">
            <option value="auto" ${effectiveMealMode === 'auto' ? 'selected' : ''}>Auto (Sesuai Jam)</option>
            <option value="allow" ${effectiveMealMode === 'allow' ? 'selected' : ''}>Dapat (Manual)</option>
            <option value="deny" ${effectiveMealMode === 'deny' ? 'selected' : ''}>Tidak Dapat (Manual)</option>
          </select>
          ${renderMealPreviewHtml(row.employee_no, selDate, dayRec, pendingOv)}
        </td>
        <td>
          <input type="text" class="input ops-rev-note" style="min-width:150px" data-nik="${esc(row.employee_no)}" value="${esc(effectiveNote)}" ${rowReadOnly ? 'disabled' : ''} placeholder="Catatan / alasan">
        </td>
        <td class="ops-rev-action-cell">
          ${renderRowStatusHtml(row.employee_no, Boolean(selDay.is_confirmed), selDate, selDay.code)}
        </td>
      </tr>
    `;
  };

  const paintStaffRowsOnly = () => {
    const q = (host.dataset.staffQuery || '').trim().toLowerCase();
    statusFilter = host.dataset.staffStatus === 'AUTO_FLAG'
      ? 'PENDING'
      : (host.dataset.staffStatus || 'PENDING');

    let totalUnifiedAttention = 0;
    let totalReholzPending = 0;
    let totalLateEarly = 0;
    let totalConfirmed = 0;
    const preparedEntries = [];
    for (const row of computed.summaries) {
      let hasAtt = false;
      let hasRhzPend = false;
      let hasLe = false;
      let hasConf = false;
      const rangeValidDays = [];
      const matchingDays = [];
      const daysList = row.days || [];
      for (let i = 0; i < daysList.length; i++) {
        const d = daysList[i];
        if (!d || !isDateInRange(d)) continue;
        if (isStaffDayAttention(d)) hasAtt = true;
        if (d.code === 'MENUNGGU_PERSETUJUAN') hasRhzPend = true;
        if (!d.is_confirmed && !d.isOffDay && (d.code === 'T' || d.code === 'PA')) hasLe = true;
        if (d.is_confirmed) hasConf = true;
        if (d.code !== '-') {
          rangeValidDays.push(d);
          if (statusFilter === 'PENDING') {
            if (isStaffDayAttention(d)) matchingDays.push(d);
          } else if (statusFilter === 'REHOLZ_PENDING') {
            if (d.code === 'MENUNGGU_PERSETUJUAN') matchingDays.push(d);
          } else if (statusFilter === 'PIKET') {
            if (d.code === 'P') matchingDays.push(d);
          } else if (statusFilter === 'CONFIRMED') {
            if (d.is_confirmed) matchingDays.push(d);
          } else {
            matchingDays.push(d);
          }
        }
      }
      if (hasAtt) totalUnifiedAttention++;
      if (hasRhzPend) totalReholzPending++;
      if (hasLe) totalLateEarly++;
      if (hasConf) totalConfirmed++;

      if (q) {
        const hit = String(row.employee_name || '').toLowerCase().includes(q)
          || String(row.employee_no || '').toLowerCase().includes(q)
          || String(row.department || '').toLowerCase().includes(q);
        if (!hit) continue;
      }
      if (statusFilter === 'PENDING' && !hasAtt) continue;
      if (statusFilter === 'REHOLZ_PENDING' && !hasRhzPend) continue;
      if (statusFilter === 'PIKET' && !matchingDays.length) continue;
      if (statusFilter === 'CONFIRMED' && !hasConf) continue;

      let validDays = rangeValidDays;
      if (!matchingDays.length && statusFilter === 'ALL') {
        const fallbackPick = pickEmployeePriorityDay(row, statusFilter);
        if (!validDays.length) validDays = fallbackPick.validDays;
        if (fallbackPick.defaultDay) matchingDays.push(fallbackPick.defaultDay);
      }
      for (const dayObj of matchingDays) {
        preparedEntries.push({
          row,
          validDays,
          defaultDay: dayObj,
          priorityRank: getStaffAdjustmentPriorityRank(dayObj)
        });
      }
    }
    preparedEntries.sort((a, b) =>
      String(a.defaultDay?.work_date || '').localeCompare(String(b.defaultDay?.work_date || '')) ||
      (a.priorityRank - b.priorityRank) ||
      (Boolean(a.defaultDay?.is_confirmed) - Boolean(b.defaultDay?.is_confirmed)) ||
      String(a.row.employee_name || '').localeCompare(String(b.row.employee_name || ''), 'id')
    );

    updateKpiCards({ totalUnifiedAttention, totalReholzPending, totalLateEarly, totalConfirmed });

    const staffPage = Number(host.dataset.staffPage || 1) || 1;
    const staffSizeRaw = host.dataset.staffPageSize || '50';
    const staffSize = staffSizeRaw === 'all' ? 'all' : (Number(staffSizeRaw) || 50);
    const staffPaged = paginateRows(preparedEntries, staffPage, staffSize);
    const tbody = host.querySelector('#ops-staff-tbody');

    if (tbody) {
      const batchInit = staffSize === 'all' ? 25 : Math.min(50, staffPaged.items.length || 50);
      renderChunkedRows(tbody, staffPaged.items, buildStaffRowHtml, {
        initialCount: batchInit,
        chunkSize: 50,
        emptyHtml: '<tr><td colspan="8" class="empty">Tidak ada data karyawan sesuai filter saat ini.</td></tr>'
      });
    }

    renderOpsPager(host.querySelector('#ops-staff-pager'), staffPaged, (nextPage, nextSize) => {
      host.dataset.staffPage = String(nextPage);
      host.dataset.staffPageSize = String(nextSize);
      paintStaffRowsOnly();
    });
    syncBulkSaveButton();
  };

  paintStaffRowsOnly();
  scheduleNeighborWindowPrefetch();

  const applyDateRangeInPlace = async (nextFrom, nextTo) => {
    const cleanFrom = nextFrom || todayIso;
    const cleanTo = !nextTo || nextTo < cleanFrom ? cleanFrom : nextTo;
    if (cleanFrom === dateFrom && cleanTo === dateTo) return;
    host.dataset.staffDateFrom = cleanFrom;
    host.dataset.staffDateTo = cleanTo;
    host.dataset.staffPage = '1';
    const fromInp = host.querySelector('#ops-staff-date-from');
    const toInp = host.querySelector('#ops-staff-date-to');
    if (fromInp && fromInp.value !== cleanFrom) fromInp.value = cleanFrom;
    if (toInp && toInp.value !== cleanTo) toInp.value = cleanTo;
    ctx?.setSubProgress?.(25);
    const tbody = host.querySelector('#ops-staff-tbody');
    if (tbody) tbody.style.opacity = '0.55';
    try {
      await recomputeStaffRangeData();
      ctx?.setSubProgress?.(82);
      paintStaffRowsOnly();
      scheduleNeighborWindowPrefetch();
    } finally {
      if (tbody) tbody.style.opacity = '';
      ctx?.finishSubProgress?.();
    }
  };

  const applyDateRangeShift = direction => {
    const msA = Date.parse(`${dateFrom}T00:00:00Z`);
    const msB = Date.parse(`${dateTo}T00:00:00Z`);
    const spanDays = Number.isFinite(msA) && Number.isFinite(msB)
      ? Math.max(1, Math.round((msB - msA) / 86400000) + 1)
      : 1;
    applyDateRangeInPlace(shiftIsoDate(dateFrom, direction * spanDays), shiftIsoDate(dateTo, direction * spanDays));
  };

  host.querySelector('#ops-staff-focus-prev')?.addEventListener('click', () => applyDateRangeShift(-1));
  host.querySelector('#ops-staff-focus-next')?.addEventListener('click', () => applyDateRangeShift(1));

  const handleDateRangeInput = () => {
    const nextFrom = host.querySelector('#ops-staff-date-from')?.value || todayIso;
    const nextTo = host.querySelector('#ops-staff-date-to')?.value || nextFrom;
    applyDateRangeInPlace(nextFrom, nextTo);
  };
  host.querySelector('#ops-staff-date-from')?.addEventListener('change', handleDateRangeInput);
  host.querySelector('#ops-staff-date-to')?.addEventListener('change', handleDateRangeInput);

  host.querySelector('#ops-staff-entity')?.addEventListener('change', async e => {
    host.dataset.staffEntity = e.target.value || 'ALL';
    host.dataset.staffPage = '1';
    ctx?.setSubProgress?.(25);
    const tbody = host.querySelector('#ops-staff-tbody');
    if (tbody) tbody.style.opacity = '0.55';
    try {
      await recomputeStaffRangeData();
      ctx?.setSubProgress?.(82);
      paintStaffRowsOnly();
    } finally {
      if (tbody) tbody.style.opacity = '';
      ctx?.finishSubProgress?.();
    }
  });

  host.querySelector('#ops-staff-status')?.addEventListener('change', e => {
    host.dataset.staffStatus = e.target.value || 'PENDING';
    host.dataset.staffPage = '1';
    paintStaffRowsOnly();
  });

  bindDebouncedInput(host.querySelector('#ops-staff-search'), e => {
    host.dataset.staffQuery = e.target.value || '';
    host.dataset.staffPage = '1';
    paintStaffRowsOnly();
  }, 100);

  const inferCodeFromTimes = (nik, workDate, rawIn, rawOut, { isOvernight = false, allowSingle = false } = {}) => {
    const nk = compactNik(nik);
    const emp = empByNik.get(nk) || summaryByNik.get(nk);
    const dInfo = dayLookup[nk]?.[workDate] || null;
    const isDrv = Boolean(emp?.is_driver) || /SOPIR|DRIVER/i.test(String(emp?.position || '')) || /SOPIR|DRIVER/i.test(String(emp?.department || ''));
    if (!rawIn && !rawOut) {
      return isDrv && dInfo?.isOffDay ? 'OFF' : '';
    }
    if (!emp || !workDate) return '';
    if (isDrv) {
      if (rawIn && rawOut) return dInfo?.isOffDay ? 'P' : 'H';
      return allowSingle ? (dInfo?.isOffDay ? 'P' : 'H') : '';
    }
    if (dInfo?.isOffDay) return 'P';
    if (!rawIn || !rawOut) return '';
    const ev = (state.rawEvents || []).length ? (getRawEventByKey().get(`${nk}|${workDate}`) || null) : null;
    if (isReholzEmployeeRecord(emp, ev) && isReholzKetOntime(ev)) return 'H';
    const schedule = resolveStaffWorkSchedule(emp, workDate, state.settings);
    const arr = evaluateStaffArrivalStatus({ checkInTime: rawIn, scheduleStart: schedule.startTime, settings: state.settings });
    const dep = evaluateStaffDepartureStatus({ checkOutTime: rawOut, scheduleEnd: schedule.endTime, workDate, isOvernight, settings: state.settings });
    if (arr?.isLate && dep?.isEarlyLeave) return attCfg.lateAndEarlyPriority === 'PA' ? 'PA' : 'T';
    if (arr?.isLate) return 'T';
    if (dep?.isEarlyLeave) return 'PA';
    return 'H';
  };

  const captureRowEditState = (tr, { commitTimeFormat = false } = {}) => {
    if (!tr) return;
    const nik = tr.dataset.staffNik || '';
    const workDate = tr.querySelector('.ops-rev-date')?.value || '';
    if (!nik || !workDate) return;
    const inInp = tr.querySelector('.ops-rev-in');
    const outInp = tr.querySelector('.ops-rev-out');
    const codeSel = tr.querySelector('.ops-rev-code');
    const mealSel = tr.querySelector('.ops-rev-meal');
    const noteInp = tr.querySelector('.ops-rev-note');

    const nk = compactNik(nik);
    const empObj = empByNik.get(nk) || summaryByNik.get(nk);
    const isDrv = Boolean(empObj?.is_driver) || /SOPIR|DRIVER/i.test(String(empObj?.position || '')) || /SOPIR|DRIVER/i.test(String(empObj?.department || ''));
    const dInfo = dayLookup[nk]?.[workDate] || {};
    const uploadedIn = normalizeTime24Hm(dInfo.uploaded_check_in || '') || String(dInfo.uploaded_check_in || '').slice(0, 5);
    const uploadedOut = normalizeTime24Hm(dInfo.uploaded_check_out || '') || String(dInfo.uploaded_check_out || '').slice(0, 5);
    const isLewatHariCode = codeSel?.value === 'LEWAT_HARI';
    const lockOutByUpload = Boolean(!isLewatHariCode && uploadedOut);

    const typedIn = uploadedIn || (inInp?.value?.trim() || '');
    const typedOut = lockOutByUpload ? uploadedOut : (outInp?.value?.trim() || '');
    const normIn = normalizeTime24Hm(typedIn);
    const normOut = normalizeTime24Hm(typedOut);
    if (commitTimeFormat) {
      if (inInp) {
        if (normIn) inInp.value = normIn;
        inInp.classList.toggle('is-invalid-time', Boolean(!uploadedIn && typedIn && !normIn));
      }
      if (outInp) {
        if (normOut) outInp.value = normOut;
        outInp.classList.toggle('is-invalid-time', Boolean(!lockOutByUpload && typedOut && !normOut));
      }
    }

    const rawIn = uploadedIn || normIn || typedIn;
    const rawOut = lockOutByUpload ? uploadedOut : (normOut || typedOut);
    if (codeSel && !codeSel.dataset.manualCode) {
      if (normIn && normOut && (!codeSel.value || isDrv)) {
        const inferred = inferCodeFromTimes(nik, workDate, `${normIn}:00`, `${normOut}:00`);
        if (inferred) codeSel.value = inferred;
      } else if (isDrv && !rawIn && !rawOut) {
        codeSel.value = dInfo?.isOffDay ? 'OFF' : '';
      }
    }

    const code = codeSel?.value || '';
    const skipMissingHighlight = ['S', 'I', 'A', 'P', 'CT', 'CI', 'PC', 'L', 'OFF', 'PG', 'MENUNGGU_PERSETUJUAN'].includes(String(code).toUpperCase());
    if (inInp) inInp.classList.toggle('is-missing', !skipMissingHighlight && !rawIn);
    if (outInp) outInp.classList.toggle('is-missing', !skipMissingHighlight && !rawOut);

    const mealMode = mealSel?.value || 'auto';
    const note = noteInp?.value?.trim() || '';

    const origIn = String(dInfo.check_in || '').slice(0, 5);
    const origOut = String(dInfo.check_out || '').slice(0, 5);
    const origCode = dInfo.isLewatHari ? 'LEWAT_HARI' : (STAFF_DROPDOWN_CODES.includes(dInfo.code) ? dInfo.code : '');
    const origMeal = dInfo.mealMode || 'auto';
    const origNote = String(dInfo.mealReason || '').trim();

    const key = `${compactNik(nik)}|${workDate}`;
    const hasDiff = rawIn !== origIn || rawOut !== origOut || code !== origCode || mealMode !== origMeal || note !== origNote;
    const wasDirty = tr.classList.contains('is-dirty-row');

    if (hasDiff) {
      pendingEditsByKey.set(key, {
        nik,
        workDate,
        rawIn,
        rawOut,
        invalidTime: Boolean((!uploadedIn && typedIn && !normIn) || (!lockOutByUpload && typedOut && !normOut)),
        code,
        mealMode,
        note
      });
      if (!wasDirty) tr.classList.add('is-dirty-row');
    } else {
      pendingEditsByKey.delete(key);
      if (wasDirty) tr.classList.remove('is-dirty-row');
    }

    const mealPrevEl = mealSel?.closest('td')?.querySelector('.ops-meal-preview');
    if (mealPrevEl) {
      mealPrevEl.outerHTML = renderMealPreviewHtml(nik, workDate, dInfo, pendingEditsByKey.get(key) || null);
    }

    if (wasDirty !== hasDiff) {
      const actionCell = tr.querySelector('.ops-rev-action-cell');
      if (actionCell) {
        actionCell.innerHTML = renderRowStatusHtml(nik, Boolean(dInfo.is_confirmed), workDate, dInfo.code);
      }
    }
    syncBulkSaveButton();
  };

  const syncRowCellsForDate = (tr, nik, workDate) => {
    const nk = compactNik(nik);
    const dInfo = dayLookup[nk]?.[workDate];
    if (!tr || !dInfo) return;
    const pendingOv = pendingEditsByKey.get(`${nk}|${workDate}`) || null;
    const codeSel = tr.querySelector('.ops-rev-code');
    const mealSel = tr.querySelector('.ops-rev-meal');
    const noteInp = tr.querySelector('.ops-rev-note');
    const punchCell = tr.querySelector('.ops-rev-punch');
    const actionCell = tr.querySelector('.ops-rev-action-cell');
    const readOnly = Boolean(dInfo.is_confirmed && !isSuperAdmin);
    const empObj = empByNik.get(nk) || summaryByNik.get(nk);
    const dispName = empObj?.full_name || empObj?.employee_name || nik;
    tr.dataset.staffDate = workDate;
    tr.classList.toggle('is-dirty-row', Boolean(pendingOv));
    if (codeSel) {
      const selCode = pendingOv ? pendingOv.code : (dInfo.isLewatHari ? 'LEWAT_HARI' : dInfo.code);
      codeSel.innerHTML = codeSelectOptionsHtml(selCode);
      delete codeSel.dataset.manualCode;
      codeSel.disabled = readOnly;
    }
    if (mealSel) {
      mealSel.value = pendingOv ? pendingOv.mealMode : (dInfo.mealMode || 'auto');
      mealSel.disabled = readOnly;
      const mealPrevEl = mealSel.closest('td')?.querySelector('.ops-meal-preview');
      const nextPrevHtml = renderMealPreviewHtml(nik, workDate, dInfo, pendingOv);
      if (mealPrevEl) mealPrevEl.outerHTML = nextPrevHtml;
      else mealSel.insertAdjacentHTML('afterend', nextPrevHtml);
    }
    if (noteInp) {
      noteInp.value = pendingOv ? pendingOv.note : (dInfo.mealReason || '');
      noteInp.disabled = readOnly;
    }
    if (punchCell) {
      punchCell.innerHTML = renderPunchEditorHtml(nik, dispName, dInfo, readOnly, pendingOv);
    }
    if (actionCell) {
      actionCell.innerHTML = renderRowStatusHtml(nik, Boolean(dInfo.is_confirmed), workDate, dInfo.code);
    }
  };

  const staffTbody = host.querySelector('#ops-staff-tbody');
  staffTbody?.addEventListener('change', async e => {
    const sel = e.target.closest('.ops-rev-date');
    if (sel) {
      syncRowCellsForDate(sel.closest('tr'), sel.dataset.nik, sel.value);
      return;
    }

    const timeInp = e.target.closest('.ops-rev-in, .ops-rev-out');
    if (timeInp) {
      captureRowEditState(timeInp.closest('tr'), { commitTimeFormat: true });
      return;
    }

    const codeSel = e.target.closest('.ops-rev-code');
    if (codeSel) {
      codeSel.dataset.manualCode = codeSel.value ? '1' : '';
      const tr = codeSel.closest('tr');
      const nik = tr?.dataset.staffNik || '';
      const workDate = tr?.querySelector('.ops-rev-date')?.value || '';
      const nk = compactNik(nik);
      const dInfo = dayLookup[nk]?.[workDate] || {};
      const readOnly = Boolean(dInfo.is_confirmed && !isSuperAdmin);
      const outInp = tr?.querySelector('.ops-rev-out');
      const uploadedOut = normalizeTime24Hm(dInfo.uploaded_check_out || '') || String(dInfo.uploaded_check_out || '').slice(0, 5);
      if (outInp) {
        if (codeSel.value === 'LEWAT_HARI') {
          outInp.disabled = readOnly;
          outInp.classList.remove('is-locked-punch');
          outInp.title = 'Jam Keluar Pagi H+1 (Boleh edit manual)';
          const morningOut = await resolveNextDayMorningPunch(nik, workDate);
          if (morningOut) {
            outInp.value = morningOut;
          } else if (!dInfo.isLewatHari && (!outInp.value || outInp.value === uploadedOut)) {
            outInp.value = '';
          }
        } else {
          const outLocked = Boolean(readOnly || uploadedOut);
          outInp.disabled = outLocked;
          outInp.classList.toggle('is-locked-punch', outLocked);
          outInp.title = uploadedOut ? 'Jam Pulang dari Upload Attendance (Terkunci)' : 'Jam Pulang 24 Jam (HH:mm)';
          if (uploadedOut) outInp.value = uploadedOut;
        }
      }
      captureRowEditState(tr);
      return;
    }

    const rowInput = e.target.closest('.ops-rev-meal, .ops-rev-note');
    if (rowInput) {
      captureRowEditState(rowInput.closest('tr'));
    }
  });

  staffTbody?.addEventListener('input', e => {
    const timeInp = e.target.closest('.ops-rev-in, .ops-rev-out');
    if (timeInp) {
      const prev = timeInp.value;
      const formatted = formatTime24Typing(prev);
      if (formatted !== prev) timeInp.value = formatted;
      timeInp.classList.remove('is-invalid-time');
      captureRowEditState(timeInp.closest('tr'));
      return;
    }
    const noteInp = e.target.closest('.ops-rev-note');
    if (noteInp) captureRowEditState(noteInp.closest('tr'));
  });

  const updateRowSummaryState = ({ nik, workDate, nextCode, checkIn, checkOut, isConfirmed, isLewatHari, mealRow, reasonText }) => {
    const nk = compactNik(nik);
    for (const memoKey of priorityDayMemo.keys()) {
      if (memoKey.startsWith(`${nk}|`)) priorityDayMemo.delete(memoKey);
    }
    const sum = summaryByNik.get(nk);
    if (sum) {
      const dayObj = sum.days.find(d => d.work_date === workDate);
      if (dayObj) {
        const oldCode = String(dayObj.code || '').trim().toUpperCase();
        const newCode = String(nextCode || '').trim().toUpperCase();
        if (sum.counts && typeof sum.counts === 'object' && oldCode !== newCode) {
          const oldKey = oldCode === 'PERLU_PEMERIKSAAN_HR' ? 'PENDING' : oldCode;
          const newKey = newCode === 'PERLU_PEMERIKSAAN_HR' ? 'PENDING' : newCode;
          if (oldKey && Object.prototype.hasOwnProperty.call(sum.counts, oldKey)) {
            sum.counts[oldKey] = Math.max(0, Number(sum.counts[oldKey] || 0) - 1);
          }
          if (newKey && Object.prototype.hasOwnProperty.call(sum.counts, newKey)) {
            sum.counts[newKey] = Number(sum.counts[newKey] || 0) + 1;
          }
        }
        dayObj.code = nextCode;
        if (checkIn !== undefined) dayObj.check_in = checkIn;
        if (checkOut !== undefined) dayObj.check_out = checkOut;
        dayObj.is_confirmed = isConfirmed;
        if (typeof isLewatHari === 'boolean') {
          dayObj.isLewatHari = isLewatHari;
          dayObj.isOvernight = isLewatHari;
        }
        dayObj.review_reason = reasonText;
      }
    }
    if (dayLookup[nk]?.[workDate]) {
      dayLookup[nk][workDate].code = nextCode;
      if (checkIn !== undefined) dayLookup[nk][workDate].check_in = checkIn;
      if (checkOut !== undefined) dayLookup[nk][workDate].check_out = checkOut;
      dayLookup[nk][workDate].is_confirmed = isConfirmed;
      if (typeof isLewatHari === 'boolean') {
        dayLookup[nk][workDate].isLewatHari = isLewatHari;
      }
      dayLookup[nk][workDate].mealMode = mealRow ? (mealRow.eligible ? 'allow' : 'deny') : 'auto';
      dayLookup[nk][workDate].mealReason = mealRow?.reason || reasonText;
      dayLookup[nk][workDate].hasServerMealInfo = false;
    }
    if (mealRow) {
      mealOvMap.set(`${nk}|${workDate}`, mealRow);
    } else {
      mealOvMap.delete(`${nk}|${workDate}`);
    }
  };

  const openCellConflictPrompt = conflictKey => {
    const conflict = getOutboxConflict(conflictKey);
    if (!conflict) return;
    host.querySelector('#ops-staff-conflict-bar')?.remove();
    const stackEl = host.querySelector('.ops-stack') || host;
    const empLabel = conflict.cellMeta?.employeeName || conflict.cellMeta?.nik || conflict.localPayload?.employee_no || '';
    const dtLabel = conflict.cellMeta?.workDate ? formatDmyDash(conflict.cellMeta.workDate) : (conflict.localPayload?.work_date || '');
    const servRow = conflict.serverRow;
    const servDesc = servRow
      ? (conflict.table === 'staff_meal_overrides'
          ? (servRow.eligible ? 'Dapat UM' : 'Tidak Dapat UM')
          : `${servRow.final_code || '-'} (${String(servRow.check_in_time || '').slice(0, 5) || '--:--'}–${String(servRow.check_out_time || '').slice(0, 5) || '--:--'})`)
      : (conflict.errorMessage || 'Diubah admin lain');
    const localDesc = conflict.table === 'staff_meal_overrides'
      ? (conflict.localPayload?.eligible ? 'Dapat UM' : 'Tidak Dapat UM')
      : `${conflict.localPayload?.final_code || '-'} (${String(conflict.localPayload?.check_in_time || '').slice(0, 5) || '--:--'}–${String(conflict.localPayload?.check_out_time || '').slice(0, 5) || '--:--'})`;
    const bar = document.createElement('div');
    bar.id = 'ops-staff-conflict-bar';
    bar.className = 'ops-flash-banner ops-flash-error';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <span><b>Konflik ${esc(empLabel)} (${esc(dtLabel)}):</b> Perubahan Anda [<b>${esc(localDesc)}</b>] vs Server [<b>${esc(servDesc)}</b>]</span>
        <div class="ops-actions">
          <button type="button" class="btn btn-sm btn-primary" data-conflict-resolve="overwrite">Pakai Perubahan Saya</button>
          <button type="button" class="btn btn-sm btn-secondary" data-conflict-resolve="server">Pakai Data Server</button>
        </div>
      </div>
    `;
    stackEl.prepend(bar);
    bar.querySelector('[data-conflict-resolve="overwrite"]')?.addEventListener('click', async () => {
      bar.remove();
      await resolveOutboxConflictOverwrite(conflictKey, ctx);
      const nk = compactNik(conflict.localPayload?.employee_no || '');
      const wd = String(conflict.localPayload?.work_date || '').slice(0, 10);
      const tr = [...(staffTbody?.querySelectorAll('tr[data-staff-nik]') || [])].find(r => compactNik(r.dataset.staffNik) === nk);
      if (tr && wd) syncRowCellsForDate(tr, tr.dataset.staffNik, wd);
      showInlineBanner(host, `Perubahan Anda untuk ${empLabel} (${dtLabel}) diterapkan ke server.`, 'ok');
    });
    bar.querySelector('[data-conflict-resolve="server"]')?.addEventListener('click', async () => {
      bar.remove();
      const nk = compactNik(conflict.localPayload?.employee_no || '');
      const wd = String(conflict.localPayload?.work_date || '').slice(0, 10);
      if (servRow && conflict.table === 'staff_attendance_reviews') {
        const idx = state.staffReviews.findIndex(r => compactNik(r.employee_no) === nk && r.work_date === wd);
        if (idx >= 0) state.staffReviews[idx] = servRow;
        else state.staffReviews.push(servRow);
        const mealOv = mealOvMap.get(`${nk}|${wd}`) || null;
        const lewat = isLewatHariReason(servRow.reason);
        updateRowSummaryState({
          nik: servRow.employee_no,
          workDate: wd,
          nextCode: servRow.final_code,
          checkIn: servRow.check_in_time || '',
          checkOut: servRow.check_out_time || '',
          isConfirmed: Boolean(servRow.is_confirmed),
          isLewatHari: lewat,
          mealRow: mealOv,
          reasonText: servRow.reason || ''
        });
        applyLocalStaffCellPatchesToStores([{
          employee_no: servRow.employee_no,
          work_date: wd,
          code: servRow.final_code,
          check_in: servRow.check_in_time || '',
          check_out: servRow.check_out_time || '',
          is_confirmed: Boolean(servRow.is_confirmed),
          isLewatHari: lewat,
          mealRow: mealOv,
          review_reason: servRow.reason || ''
        }], { modes: ['manage'], settings: state.settings, persist: !ctx.isDemoMode });
      } else if (servRow && conflict.table === 'staff_meal_overrides') {
        state.staffMealOverrides = (state.staffMealOverrides || []).filter(m => !(compactNik(m.employee_no) === nk && m.work_date === wd));
        state.staffMealOverrides.push(servRow);
        const curDay = dayLookup[nk]?.[wd] || {};
        updateRowSummaryState({
          nik: servRow.employee_no,
          workDate: wd,
          nextCode: curDay.code || '',
          isConfirmed: Boolean(curDay.is_confirmed),
          mealRow: servRow,
          reasonText: servRow.reason || ''
        });
        applyLocalStaffCellPatchesToStores([{
          employee_no: servRow.employee_no,
          work_date: wd,
          mealRow: servRow
        }], { modes: ['manage'], settings: state.settings, persist: !ctx.isDemoMode });
      }
      const conflictPk = wd ? getStaffPayrollPeriodKeyForDate(wd, state.settings) : '';
      invalidateStaffReportAndMealCaches({ periodKeys: conflictPk ? [conflictPk] : null, evictIdb: Boolean(ctx.isDemoMode) });
      await dismissOutboxConflict(conflictKey);
      syncOpsStateCache(state, ctx);
      const tr = [...(staffTbody?.querySelectorAll('tr[data-staff-nik]') || [])].find(r => compactNik(r.dataset.staffNik) === nk);
      if (tr && wd) syncRowCellsForDate(tr, tr.dataset.staffNik, wd);
      updateKpiCards();
      showInlineBanner(host, `Menggunakan data server untuk ${empLabel} (${dtLabel}).`, 'ok');
    });
  };

  staffTbody?.addEventListener('click', async e => {
    const conflictBtn = e.target.closest('.ops-cell-conflict[data-conflict-key]');
    if (conflictBtn) {
      openCellConflictPrompt(conflictBtn.dataset.conflictKey);
      return;
    }
    const unsaveBtn = e.target.closest('.ops-rev-unsave');
    if (!unsaveBtn || !isSuperAdmin || unsaveBtn.disabled) return;
    const nik = unsaveBtn.dataset.nik;
    const tr = unsaveBtn.closest('tr');
    const workDate = tr?.querySelector('.ops-rev-date')?.value;
    if (!nik || !workDate) return;

    const nk = compactNik(nik);
    const prevRevRow = (state.staffReviews || []).find(r => compactNik(r.employee_no) === nk && r.work_date === workDate) || null;
    const prevMealRow = (state.staffMealOverrides || []).find(m => compactNik(m.employee_no) === nk && m.work_date === workDate) || null;
    const baseRevUpdatedAt = String(prevRevRow?.updated_at || prevRevRow?.confirmed_at || '');
    const baseMealUpdatedAt = String(prevMealRow?.updated_at || '');

    const revId = `rev-${nk}-${workDate}`;
    const prevRec = dayLookup[nk]?.[workDate] || {};
    const prevWasPc = normalizeStaffAttendanceCode(prevRec.code || '', { settings: state.settings }) === 'PC';
    const rawEv = (state.rawEvents || []).length ? getRawEventByKey().get(`${nk}|${workDate}`) : null;
    const empObj = empByNik.get(nk) || summaryByNik.get(nk);
    const dispName = empObj?.full_name || empObj?.employee_name || nik;
    const revReset = {
      id: revId,
      period_key: getStaffPayrollPeriodKeyForDate(workDate, state.settings),
      employee_no: nik,
      work_date: workDate,
      final_code: 'PERLU_PEMERIKSAAN_HR',
      check_in_time: '',
      check_out_time: '',
      reason: '',
      is_confirmed: false,
      confirmed_by: ctx.profile?.username || 'ADMIN',
      confirmed_at: new Date().toISOString()
    };

    const applyUnsaveInMemory = () => {
      pendingEditsByKey.delete(`${nk}|${workDate}`);
      const idx = state.staffReviews.findIndex(r => compactNik(r.employee_no) === nk && r.work_date === workDate);
      if (idx >= 0) state.staffReviews[idx] = revReset;
      else state.staffReviews.push(revReset);
      state.staffMealOverrides = (state.staffMealOverrides || []).filter(
        m => !(compactNik(m.employee_no) === nk && m.work_date === workDate)
      );
      updateRowSummaryState({
        nik,
        workDate,
        nextCode: 'PERLU_PEMERIKSAAN_HR',
        checkIn: rawEv?.check_in || prevRec.uploaded_check_in || '',
        checkOut: rawEv?.check_out || prevRec.uploaded_check_out || '',
        isConfirmed: false,
        mealRow: null,
        reasonText: ''
      });
    };

    // Optimistic 0 ms update
    applyUnsaveInMemory();
    const unsaveCheckIn = rawEv?.check_in || prevRec.uploaded_check_in || '';
    const unsaveCheckOut = rawEv?.check_out || prevRec.uploaded_check_out || '';
    applyLocalStaffCellPatchesToStores([{
      employee_no: nik,
      work_date: workDate,
      code: 'PERLU_PEMERIKSAAN_HR',
      check_in: unsaveCheckIn,
      check_out: unsaveCheckOut,
      is_confirmed: false,
      isLewatHari: false,
      mealRow: null,
      review_reason: ''
    }], { modes: ['manage'], settings: state.settings, persist: !ctx.isDemoMode });
    if (ctx.isDemoMode) {
      saveDemoOpsState(state);
      invalidateStaffReportAndMealCaches({ periodKeys: [revReset.period_key], evictIdb: true });
      invalidatePaWorkspaceCaches({ years: [workDate.slice(0, 4)], evictIdb: true });
    } else {
      await enqueueOutboxMutation({
        entityType: 'staff_review',
        opKey: `rev::${nk}::${workDate}`,
        periodKey: revReset.period_key,
        table: 'staff_attendance_reviews',
        op: 'upsert',
        payload: revReset,
        baseUpdatedAt: baseRevUpdatedAt,
        cellMeta: { nik, employeeName: dispName, workDate }
      });
      if (prevMealRow) {
        await enqueueOutboxMutation({
          entityType: 'staff_meal',
          opKey: `meal::${nk}::${workDate}`,
          periodKey: revReset.period_key,
          table: 'staff_meal_overrides',
          op: 'delete',
          payload: { id: prevMealRow.id || `meal-${nk}-${workDate}`, employee_no: nik, work_date: workDate },
          baseUpdatedAt: baseMealUpdatedAt,
          cellMeta: { nik, employeeName: dispName, workDate }
        });
      }
      syncOpsStateCache(state, ctx);
      invalidateStaffReportAndMealCaches({ periodKeys: [revReset.period_key], evictIdb: false });
      invalidatePaWorkspaceCaches({ years: [workDate.slice(0, 4)], evictIdb: false });
      void flushOutboxQueue(ctx);
    }
    if (prevWasPc) {
      void syncPcLeaveAdjustmentsBatch(ctx, state, [{ nik, workDate, action: 'remove' }]).then(pcRes => {
        if (pcRes?.updatedRows?.length) {
          void queueAnnualLeaveDeltaToHrms({
            changedRecords: pcRes.updatedRows,
            reason: 'pc_attendance_remove',
            action: 'pc_leave_sync',
            changeDetails: { nik, workDate, op: 'remove' },
            hrmsConfig: state.hrmsConfig || readStoredDemoHrmsConfig() || {},
            supabaseClient: ctx?.supabase || null,
            supabaseUrl: SUPABASE_URL,
            supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
            isSupabaseConfigured,
            actor: ctx?.profile || null
          });
        }
      }).catch(() => {});
    }

    updateKpiCards();
    syncBulkSaveButton();

    const activeSt = host.dataset.staffStatus || 'PENDING';
    if (activeSt === 'CONFIRMED' && tr) {
      setTimeout(() => {
        tr.remove();
        if (!staffTbody.querySelector('tr[data-staff-nik]')) {
          staffTbody.innerHTML = '<tr><td colspan="8" class="empty">Tidak ada data karyawan sesuai filter saat ini.</td></tr>';
        }
      }, 150);
    } else {
      const dateOpt = tr?.querySelector(`.ops-rev-date option[value="${workDate}"]`);
      if (dateOpt) {
        const baseMeta = dateOpt.textContent.split('·')[0].trim();
        dateOpt.textContent = `${baseMeta} · Belum`;
      }
      syncRowCellsForDate(tr, nik, workDate);
    }
    void recordWorkspaceActivity(ctx, {
      module: 'staff',
      action: 'unsave_attendance_review',
      status: 'success',
      target_type: 'staff_attendance_reviews',
      target_id: `${nik}|${workDate}`,
      summary: `Membuka kembali kunci absensi ${dispName} (${formatDmyDash(workDate)})`
    });
    showInlineBanner(host, `${dispName} (${formatDmyDash(workDate)}) dikembalikan ke Perlu Penyesuaian HR.`, 'ok');
  });

  host.querySelector('#ops-staff-refresh')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (btn) btn.disabled = true;
    try {
      invalidateOpsDomain(['attendance']);
      invalidateStaffRpcCaches();
      prefetchedWindows.length = 0;
      await loadOpsState(ctx, true, { domain: 'attendance' });
      await renderStaffManagementView(host, ctx);
    } finally {
      const nb = host.querySelector('#ops-staff-refresh');
      if (nb) nb.disabled = false;
    }
  });

  host.querySelector('#ops-staff-save-all')?.addEventListener('click', async e => {
    const bulkBtn = e.currentTarget;
    if (!bulkBtn || bulkBtn.disabled) return;
    staffTbody?.querySelectorAll('tr.is-dirty-row').forEach(tr => {
      captureRowEditState(tr, { commitTimeFormat: true });
    });
    const entries = [...pendingEditsByKey.values()];
    if (!entries.length) {
      showInlineBanner(host, 'Belum ada penyesuaian yang perlu disimpan.', 'warn');
      return;
    }

    const reviewsToSave = [];
    const mealRowsToSave = [];
    const mealRowsToDelete = [];
    const invalidNames = [];
    const normalizedEntries = [];
    const pcLeaveChanges = [];

    for (const entry of entries) {
      const nk = compactNik(entry.nik);
      const empObj = empByNik.get(nk) || summaryByNik.get(nk);
      const dispName = empObj?.full_name || empObj?.employee_name || entry.nik;
      if (entry.invalidTime) {
        invalidNames.push(`${dispName} (${formatDmyDash(entry.workDate)} — format jam 24j HH:mm)`);
        continue;
      }
      const dInfo = dayLookup[nk]?.[entry.workDate] || {};
      const isLewatHariEntry = entry.code === 'LEWAT_HARI';
      const lockedIn = normalizeTime24Hm(dInfo.uploaded_check_in || '') || String(dInfo.uploaded_check_in || '').slice(0, 5);
      const lockedOut = normalizeTime24Hm(dInfo.uploaded_check_out || '') || String(dInfo.uploaded_check_out || '').slice(0, 5);
      const effInRaw = lockedIn || entry.rawIn;
      const effOutRaw = isLewatHariEntry ? entry.rawOut : (lockedOut || entry.rawOut);
      const normIn = effInRaw ? normalizeTime24Hm(effInRaw) : '';
      const normOut = effOutRaw ? normalizeTime24Hm(effOutRaw) : '';
      if ((effInRaw && !normIn) || (effOutRaw && !normOut)) {
        invalidNames.push(`${dispName} (${formatDmyDash(entry.workDate)} — format jam 24j HH:mm)`);
        continue;
      }
      const manualIn = normIn ? `${normIn}:00` : '';
      const manualOut = normOut ? `${normOut}:00` : '';
      let finalCode = '';
      if (isLewatHariEntry) {
        if (!manualOut) {
          invalidNames.push(`${dispName} (${formatDmyDash(entry.workDate)} — isi jam keluar H+1)`);
          continue;
        }
        finalCode = manualIn
          ? (inferCodeFromTimes(entry.nik, entry.workDate, manualIn, manualOut, { isOvernight: true }) || 'H')
          : 'H';
      } else {
        finalCode = normalizeStaffAttendanceCode(entry.code || '', { settings: state.settings });
        const isDrvEntry = Boolean(empObj?.is_driver) || /SOPIR|DRIVER/i.test(String(empObj?.position || '')) || /SOPIR|DRIVER/i.test(String(empObj?.department || ''));
        if (!STAFF_DROPDOWN_CODES.includes(finalCode) && ((manualIn && manualOut) || isDrvEntry)) {
          finalCode = inferCodeFromTimes(entry.nik, entry.workDate, manualIn, manualOut, { allowSingle: isDrvEntry }) || (dInfo?.isOffDay ? 'OFF' : '');
        }
      }
      if (!entry.workDate || !STAFF_DROPDOWN_CODES.includes(finalCode)) {
        invalidNames.push(`${dispName} (${formatDmyDash(entry.workDate)})`);
        continue;
      }

      const prevCode = normalizeStaffAttendanceCode(dInfo.code || '', { settings: state.settings });
      if (finalCode === 'PC' || prevCode === 'PC') {
        pcLeaveChanges.push({
          nik: entry.nik,
          workDate: entry.workDate,
          action: finalCode === 'PC' ? 'add' : 'remove',
          reason: entry.note || 'Potong Cuti (Absensi)'
        });
      }

      const cleanNote = String(entry.note || '').trim();
      const baseReason = cleanNote || `Penyesuaian HR (${finalCode})`;
      const revReason = isLewatHariEntry
        ? (isLewatHariReason(baseReason) ? baseReason : `${LEWAT_HARI_TAG} ${baseReason}`)
        : baseReason.replace(/\[LEWAT_HARI\]\s*/gi, '').trim();

      const rev = {
        id: `rev-${compactNik(entry.nik)}-${entry.workDate}`,
        period_key: getStaffPayrollPeriodKeyForDate(entry.workDate, state.settings),
        employee_no: entry.nik,
        work_date: entry.workDate,
        final_code: finalCode,
        check_in_time: manualIn || '',
        check_out_time: manualOut || '',
        reason: revReason,
        is_confirmed: true,
        confirmed_by: ctx.profile?.username || 'ADMIN',
        confirmed_at: new Date().toISOString()
      };
      reviewsToSave.push(rev);

      const mealRow = entry.mealMode === 'auto'
        ? null
        : {
            id: `meal-${compactNik(entry.nik)}-${entry.workDate}`,
            employee_no: entry.nik,
            employee_name: dispName,
            work_date: entry.workDate,
            eligible: entry.mealMode === 'allow',
            reason: cleanNote || (entry.mealMode === 'allow' ? 'Adjust Manual: Dapat' : 'Adjust Manual: Tidak Dapat'),
            updated_at: new Date().toISOString()
          };
      if (mealRow) mealRowsToSave.push(mealRow);
      else mealRowsToDelete.push({ employee_no: entry.nik, work_date: entry.workDate });

      normalizedEntries.push({ entry, rev, mealRow, manualIn, manualOut, finalCode, isLewatHariEntry });
    }

    if (invalidNames.length) {
      showInlineBanner(
        host,
        `Periksa kode kehadiran / format jam 24j (HH:mm) untuk: ${invalidNames.slice(0, 3).join(', ')}${invalidNames.length > 3 ? ` (+${invalidNames.length - 3} lainnya)` : ''}.`,
        'error'
      );
      return;
    }

    const existingRevTsMap = new Map(
      (state.staffReviews || []).map(r => [`${compactNik(r.employee_no || '')}|${r.work_date}`, String(r.updated_at || r.confirmed_at || '')])
    );
    const existingMealMap = new Map(
      (state.staffMealOverrides || []).map(m => [`${compactNik(m.employee_no || '')}|${m.work_date}`, m])
    );

    const outboxOps = [];
    for (const item of normalizedEntries) {
      const { entry, rev, mealRow, manualIn, manualOut, finalCode, isLewatHariEntry } = item;
      const nk = compactNik(entry.nik);
      const cellKey = `${nk}|${entry.workDate}`;
      const empObj = empByNik.get(nk) || summaryByNik.get(nk);
      const dispName = empObj?.full_name || empObj?.employee_name || entry.nik;
      const baseRevUpdatedAt = existingRevTsMap.get(cellKey) || '';
      const prevMealRow = existingMealMap.get(cellKey) || null;
      const baseMealUpdatedAt = String(prevMealRow?.updated_at || '');

      const idx = state.staffReviews.findIndex(r => compactNik(r.employee_no) === nk && r.work_date === entry.workDate);
      if (idx >= 0) state.staffReviews[idx] = rev;
      else state.staffReviews.push(rev);

      state.staffMealOverrides = (state.staffMealOverrides || []).filter(
        m => !(compactNik(m.employee_no) === nk && m.work_date === entry.workDate)
      );
      if (mealRow) state.staffMealOverrides.push(mealRow);

      updateRowSummaryState({
        nik: entry.nik,
        workDate: entry.workDate,
        nextCode: finalCode,
        checkIn: manualIn,
        checkOut: manualOut,
        isConfirmed: true,
        isLewatHari: Boolean(isLewatHariEntry),
        mealRow,
        reasonText: rev.reason
      });
      pendingEditsByKey.delete(cellKey);

      if (!ctx.isDemoMode) {
        outboxOps.push({
          entityType: 'staff_review',
          opKey: `rev::${nk}::${entry.workDate}`,
          periodKey: rev.period_key,
          table: 'staff_attendance_reviews',
          op: 'upsert',
          payload: rev,
          baseUpdatedAt: baseRevUpdatedAt,
          cellMeta: { nik: entry.nik, employeeName: dispName, workDate: entry.workDate }
        });
        if (mealRow) {
          outboxOps.push({
            entityType: 'staff_meal',
            opKey: `meal::${nk}::${entry.workDate}`,
            periodKey: rev.period_key,
            table: 'staff_meal_overrides',
            op: 'upsert',
            payload: mealRow,
            baseUpdatedAt: baseMealUpdatedAt,
            cellMeta: { nik: entry.nik, employeeName: dispName, workDate: entry.workDate }
          });
        } else if (prevMealRow) {
          outboxOps.push({
            entityType: 'staff_meal',
            opKey: `meal::${nk}::${entry.workDate}`,
            periodKey: rev.period_key,
            table: 'staff_meal_overrides',
            op: 'delete',
            payload: { id: prevMealRow.id || `meal-${nk}-${entry.workDate}`, employee_no: entry.nik, work_date: entry.workDate },
            baseUpdatedAt: baseMealUpdatedAt,
            cellMeta: { nik: entry.nik, employeeName: dispName, workDate: entry.workDate }
          });
        }
      }
    }

    if (pcLeaveChanges.length) {
      void syncPcLeaveAdjustmentsBatch(ctx, state, pcLeaveChanges).then(pcRes => {
        if (pcRes?.updatedRows?.length) {
          void queueAnnualLeaveDeltaToHrms({
            changedRecords: pcRes.updatedRows,
            reason: 'pc_attendance_sync',
            action: 'pc_leave_sync',
            changeDetails: { count: pcLeaveChanges.length },
            hrmsConfig: state.hrmsConfig || readStoredDemoHrmsConfig() || {},
            supabaseClient: ctx?.supabase || null,
            supabaseUrl: SUPABASE_URL,
            supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
            isSupabaseConfigured,
            actor: ctx?.profile || null
          });
        }
      }).catch(() => {});
    }

    const localPatches = normalizedEntries.map(({ entry, rev, mealRow, manualIn, manualOut, finalCode, isLewatHariEntry }) => ({
      employee_no: entry.nik,
      work_date: entry.workDate,
      code: finalCode,
      check_in: manualIn,
      check_out: manualOut,
      is_confirmed: true,
      isLewatHari: Boolean(isLewatHariEntry),
      mealRow,
      review_reason: rev.reason
    }));
    const savedPeriodKeys = [...new Set(reviewsToSave.map(r => r.period_key).filter(Boolean))];
    const savedYears = [...new Set(reviewsToSave.map(r => String(r.work_date || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))];
    applyLocalStaffCellPatchesToStores(localPatches, {
      modes: ['manage'],
      settings: state.settings,
      persist: !ctx.isDemoMode
    });
    if (ctx.isDemoMode) {
      saveDemoOpsState(state);
      invalidateStaffReportAndMealCaches({ periodKeys: savedPeriodKeys.length ? savedPeriodKeys : null, evictIdb: true });
      invalidatePaWorkspaceCaches({ years: savedYears.length ? savedYears : null, evictIdb: true });
    } else {
      for (const opItem of outboxOps) {
        await enqueueOutboxMutation(opItem);
      }
      syncOpsStateCache(state, ctx);
      invalidateStaffReportAndMealCaches({ periodKeys: savedPeriodKeys.length ? savedPeriodKeys : null, evictIdb: false });
      invalidatePaWorkspaceCaches({ years: savedYears.length ? savedYears : null, evictIdb: false });
      void flushOutboxQueue(ctx);
    }

    bulkBtn.classList.remove('is-loading');
    lastBulkCount = -1;

    const rowsByKey = new Map();
    const rowsByCompactNik = new Map();
    staffTbody?.querySelectorAll('tr[data-staff-nik]').forEach(tr => {
      const rNk = compactNik(tr.dataset.staffNik || '');
      const rDt = tr.dataset.staffDate || tr.querySelector('.ops-rev-date')?.value || '';
      if (rNk && rDt) rowsByKey.set(`${rNk}|${rDt}`, tr);
      if (rNk) {
        if (!rowsByCompactNik.has(rNk)) rowsByCompactNik.set(rNk, []);
        rowsByCompactNik.get(rNk).push(tr);
      }
    });
    const activeSt = host.dataset.staffStatus || 'PENDING';
    const touchedNiks = new Set();
    let needFullRepaint = !staffTbody;
    for (const item of normalizedEntries) {
      const { entry, finalCode } = item;
      const nk = compactNik(entry.nik);
      touchedNiks.add(nk);
      const siblingRows = rowsByCompactNik.get(nk) || [];
      siblingRows.forEach(sib => {
        const sibOpt = sib.querySelector(`.ops-rev-date option[value="${entry.workDate}"]`);
        if (sibOpt) {
          const baseMeta = sibOpt.textContent.split('·')[0].trim();
          sibOpt.textContent = `${baseMeta} · ${finalCode} ✓`;
        }
      });
      const tr = rowsByKey.get(`${nk}|${entry.workDate}`);
      if (!tr) continue;
      if (activeSt === 'PENDING') {
        tr.remove();
        rowsByKey.delete(`${nk}|${entry.workDate}`);
        continue;
      }
      const dateSel = tr.querySelector('.ops-rev-date');
      if (dateSel) {
        syncRowCellsForDate(tr, entry.nik, dateSel.value);
      }
    }

    if (!needFullRepaint && staffTbody && !staffTbody.querySelector('tr[data-staff-nik]') && touchedNiks.size) {
      const staffSizeRaw = host.dataset.staffPageSize || 'all';
      if (staffSizeRaw !== 'all') {
        needFullRepaint = true;
      } else {
        staffTbody.innerHTML = '<tr><td colspan="8" class="empty">Tidak ada data karyawan sesuai filter saat ini.</td></tr>';
      }
    }

    if (needFullRepaint) {
      paintStaffRowsOnly();
    } else {
      updateKpiCards();
      syncBulkSaveButton();
    }
    void recordWorkspaceActivity(ctx, {
      module: 'staff',
      action: 'save_attendance_reviews',
      status: 'success',
      target_type: 'staff_attendance_reviews',
      summary: `Menyimpan ${reviewsToSave.length} penyesuaian absensi staff`,
      details: { savedCount: reviewsToSave.length, mealOverridesCount: mealRowsToSave.length, pcLeaveChangesCount: pcLeaveChanges.length }
    });
    showInlineBanner(host, `Berhasil menyimpan ${reviewsToSave.length} penyesuaian absensi staff.`, 'ok');
  });

  if (typeof window !== 'undefined') {
    const onOutboxSync = () => {
      if (!host.isConnected) {
        window.removeEventListener('ops:outbox-updated', onOutboxSync);
        return;
      }
      staffTbody?.querySelectorAll('tr[data-staff-nik]').forEach(tr => {
        const nik = tr.dataset.staffNik || '';
        const wd = tr.querySelector('.ops-rev-date')?.value || '';
        const dInfo = dayLookup[compactNik(nik)]?.[wd];
        const cell = tr.querySelector('.ops-rev-action-cell');
        if (dInfo && cell) {
          cell.innerHTML = renderRowStatusHtml(nik, Boolean(dInfo.is_confirmed), wd, dInfo.code);
        }
      });
    };
    window.addEventListener('ops:outbox-updated', onOutboxSync);
  }
}

export const CONCLUSION_PDF_CODES = ['H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'DS'];

function emptyTwelveCodeCounts() {
  return { H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0, P: 0, CT: 0, CI: 0, PC: 0, L: 0, DS: 0 };
}

function addTwelveCounts(target, src, factor = 1) {
  for (const code of CONCLUSION_PDF_CODES) {
    const val = Number(src?.[code] ?? src?.[`${code.toLowerCase()}_days`] ?? 0) || 0;
    target[code] = Math.round((target[code] + val * factor) * 100) / 100;
  }
}

function summarizeOverlapDays(winStart, winEnd, rangeStart, rangeEnd) {
  const s = winStart > rangeStart ? winStart : rangeStart;
  const e = winEnd < rangeEnd ? winEnd : rangeEnd;
  if (!s || !e || e < s) return 0;
  return Math.floor((new Date(`${e}T00:00:00Z`) - new Date(`${s}T00:00:00Z`)) / 86400000) + 1;
}

function listMonthKeysBetween(startDate, endDate) {
  const sYm = String(startDate || '').slice(0, 7);
  const eYm = String(endDate || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(sYm) || !/^\d{4}-\d{2}$/.test(eYm) || eYm < sYm) return [];
  const out = [];
  let cur = shiftMonthKey(sYm, -1);
  const endWithNext = shiftMonthKey(eYm, 1);
  while (cur <= endWithNext && out.length < 48) {
    out.push(cur);
    cur = shiftMonthKey(cur, 1);
  }
  return out;
}

export function normalizeRecapRowTwelveCodes(r = {}) {
  return {
    H: Number(r.h_days ?? r.H ?? 0) || 0,
    S: Number(r.s_days ?? r.S ?? 0) || 0,
    I: Number(r.i_days ?? r.I ?? 0) || 0,
    A: Number(r.a_days ?? r.A ?? 0) || 0,
    T: Number(r.t_days ?? r.T ?? 0) || 0,
    PA: Number(r.pa_days ?? r.PA ?? 0) || 0,
    P: Number(r.p_days ?? r.P ?? 0) || 0,
    CT: Number(r.ct_days ?? r.CT ?? 0) || 0,
    CI: Number(r.ci_days ?? r.CI ?? 0) || 0,
    PC: Number(r.pc_days ?? r.PC ?? 0) || 0,
    L: Number(r.l_days ?? r.L ?? 0) || 0,
    DS: Number(r.ds_days ?? r.DS ?? 0) || 0
  };
}

export function buildConclusionReportDataset({
  periodMode = 'monthly',
  startDate = '',
  endDate = '',
  periodKey = '',
  year = 2026,
  scopeType = 'all',
  scopeValue = '',
  entityFilter = 'ALL',
  monthlyRecaps = [],
  dailyComputedWindows = [],
  employees = [],
  settings = null
} = {}) {
  const effStart = String(startDate || '').slice(0, 10);
  const effEnd = String(endDate || '').slice(0, 10);
  const empByNik = new Map();
  for (const e of employees || []) {
    const nk = compactNik(e?.employee_no || '');
    if (!nk) continue;
    if (isEmployeeExcludedFromReport(e, settings, 'attendance')) continue;
    if (entityFilter && entityFilter !== 'ALL') {
      const ent = String(e.company_entity || 'MITRA').toUpperCase();
      if (ent !== entityFilter && !(entityFilter === 'REHOLZ' && /REHOLZ|RADIN/i.test(ent))) continue;
    }
    empByNik.set(nk, e);
  }

  const recapByEmpMonth = new Map();
  const monthsWithRecaps = new Set();
  for (const r of monthlyRecaps || []) {
    const yr = Number(r?.year || 0);
    const mo = Number(r?.month || 0);
    const nk = compactNik(r?.norm_nik || r?.employee_no || '');
    if (!yr || !mo || !nk) continue;
    const mk = `${yr}-${String(mo).padStart(2, '0')}`;
    monthsWithRecaps.add(mk);
    recapByEmpMonth.set(`${nk}|${mk}`, r);
    if (!empByNik.has(nk) && !isEmployeeExcludedFromReport({ employee_no: r.employee_no, full_name: r.employee_name }, settings, 'attendance')) {
      const ent = String(r.company_entity || 'MITRA').toUpperCase();
      if (!entityFilter || entityFilter === 'ALL' || ent === entityFilter) {
        empByNik.set(nk, {
          employee_no: r.employee_no || nk,
          full_name: r.employee_name || r.employee_no || nk,
          department: r.department || '-',
          company_entity: ent
        });
      }
    }
  }

  const dailyByEmpDate = new Map();
  const monthsWithDailyData = new Set();
  for (const winPayload of dailyComputedWindows || []) {
    const sums = Array.isArray(winPayload?.summaries) ? winPayload.summaries : [];
    for (const s of sums) {
      const nk = compactNik(s?.employee_no || '');
      if (!nk) continue;
      if (!empByNik.has(nk) && !isEmployeeExcludedFromReport({ employee_no: s.employee_no, full_name: s.employee_name }, settings, 'attendance')) {
        const ent = String(s.company_entity || 'MITRA').toUpperCase();
        if (!entityFilter || entityFilter === 'ALL' || ent === entityFilter) {
          empByNik.set(nk, {
            employee_no: s.employee_no || nk,
            full_name: s.employee_name || s.employee_no || nk,
            department: s.department || '-',
            company_entity: ent
          });
        }
      }
      for (const d of s.days || []) {
        const iso = String(d?.work_date || '').slice(0, 10);
        if (!iso) continue;
        const codeUp = normalizeStaffAttendanceCode(String(d.code || '').trim().toUpperCase(), {
          isReholz: Boolean(d.source_type === 'radin_xlsx' || d.source_type === 'reholz_live'),
          settings
        }) || String(d.code || '').trim().toUpperCase();
        if (CONCLUSION_PDF_CODES.includes(codeUp)) {
          monthsWithDailyData.add(getStaffPayrollPeriodKeyForDate(iso, settings));
        }
        dailyByEmpDate.set(`${nk}|${iso}`, { ...d, code: codeUp });
      }
    }
  }

  const candidatePeriodKeys = periodMode === 'monthly' && /^\d{4}-\d{2}$/.test(periodKey)
    ? [periodKey]
    : (periodMode === 'yearly'
        ? Array.from({ length: 12 }, (_, idx) => `${Number(year) || 2026}-${String(idx + 1).padStart(2, '0')}`)
        : listMonthKeysBetween(effStart, effEnd));

  const activePeriodKeys = [];
  for (const mk of candidatePeriodKeys) {
    if (periodMode === 'custom') {
      const win = getStaffPayrollPeriodWindow(mk, settings);
      const ovPayroll = summarizeOverlapDays(win.startDate, win.endDate, effStart, effEnd);
      const calStart = `${mk}-01`;
      const calLast = new Date(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)), 0).getDate();
      const calEnd = `${mk}-${String(calLast).padStart(2, '0')}`;
      const ovCal = summarizeOverlapDays(calStart, calEnd, effStart, effEnd);
      if (ovPayroll <= 0 && ovCal <= 0) continue;
    }
    activePeriodKeys.push(mk);
  }

  const rows = [];
  for (const [nk, emp] of empByNik.entries()) {
    const dept = String(emp.department || '-').trim() || '-';
    if (scopeType === 'department' && scopeValue && scopeValue !== 'ALL' && dept.toUpperCase() !== String(scopeValue).trim().toUpperCase()) {
      continue;
    }
    if (scopeType === 'employee' && scopeValue && compactNik(scopeValue) !== nk) {
      continue;
    }

    const totalCounts = emptyTwelveCodeCounts();
    const monthlyBreakdown = [];
    const seenDailyDates = new Set();

    for (const mk of activePeriodKeys) {
      const mCounts = emptyTwelveCodeCounts();
      const yrNum = Number(mk.slice(0, 4));
      const moNum = Number(mk.slice(5, 7));
      const isPreLaunch = yrNum < 2026 || (yrNum === 2026 && moNum <= 11);
      const win = getStaffPayrollPeriodWindow(mk, settings);
      const recapRow = recapByEmpMonth.get(`${nk}|${mk}`) || null;
      const hasDailyMonth = monthsWithDailyData.has(mk);

      let usedDaily = false;
      if (!isPreLaunch || (!monthsWithRecaps.has(mk) && hasDailyMonth)) {
        const rangeS = periodMode === 'custom' ? effStart : win.startDate;
        const rangeE = periodMode === 'custom' ? effEnd : win.endDate;
        for (const dt of win.dates) {
          if (rangeS && dt < rangeS) continue;
          if (rangeE && dt > rangeE) continue;
          if (seenDailyDates.has(dt)) continue;
          const cell = dailyByEmpDate.get(`${nk}|${dt}`);
          if (cell && CONCLUSION_PDF_CODES.includes(cell.code)) {
            seenDailyDates.add(dt);
            mCounts[cell.code] += 1;
            usedDaily = true;
          }
        }
      }

      let usedRecap = false;
      if (!usedDaily && recapRow && (isPreLaunch || !hasDailyMonth)) {
        let factor = 1;
        if (periodMode === 'custom') {
          const ovPayroll = summarizeOverlapDays(win.startDate, win.endDate, effStart, effEnd);
          const calStart = `${mk}-01`;
          const calLast = new Date(yrNum, moNum, 0).getDate();
          const calEnd = `${mk}-${String(calLast).padStart(2, '0')}`;
          const ovCal = summarizeOverlapDays(calStart, calEnd, effStart, effEnd);
          const bestOv = Math.max(ovPayroll, ovCal);
          const fullLen = Math.max(1, win.dates.length);
          if (bestOv <= 0) factor = 0;
          else if (bestOv >= Math.min(25, fullLen)) factor = 1;
          else factor = bestOv / fullLen;
        }
        if (factor > 0) {
          addTwelveCounts(mCounts, normalizeRecapRowTwelveCodes(recapRow), factor);
          usedRecap = true;
        }
      }

      if (usedDaily || usedRecap || CONCLUSION_PDF_CODES.some(c => mCounts[c] > 0)) {
        addTwelveCounts(totalCounts, mCounts, 1);
        monthlyBreakdown.push({
          periodKey: mk,
          label: `${PA_MONTH_NAMES_DISPLAY[moNum - 1] || mk} ${yrNum}`,
          counts: mCounts,
          source: usedDaily ? 'daily' : 'recap'
        });
      }
    }

    rows.push({
      nikKey: nk,
      employee_no: emp.employee_no || nk,
      employee_name: emp.full_name || emp.employee_no || nk,
      department: dept,
      company_entity: emp.company_entity || 'MITRA',
      counts: totalCounts,
      monthlyBreakdown
    });
  }

  rows.sort((a, b) =>
    scopeType === 'department'
      ? (a.department.localeCompare(b.department, 'id') || a.employee_name.localeCompare(b.employee_name, 'id'))
      : a.employee_name.localeCompare(b.employee_name, 'id')
  );

  const grandTotals = emptyTwelveCodeCounts();
  const deptMap = new Map();
  for (const r of rows) {
    addTwelveCounts(grandTotals, r.counts, 1);
    const dKey = r.department || '-';
    let grp = deptMap.get(dKey);
    if (!grp) {
      grp = { department: dKey, rows: [], totals: emptyTwelveCodeCounts() };
      deptMap.set(dKey, grp);
    }
    grp.rows.push(r);
    addTwelveCounts(grp.totals, r.counts, 1);
  }
  const departments = [...deptMap.values()].sort((a, b) => a.department.localeCompare(b.department, 'id'));

  return {
    periodMode,
    startDate: effStart,
    endDate: effEnd,
    periodKey,
    year,
    scopeType,
    scopeValue,
    entityFilter,
    codes: CONCLUSION_PDF_CODES,
    rows,
    departments,
    grandTotals
  };
}

export function buildConclusionReportPdfHtml({
  dataset,
  periodLabel = '',
  settings = null,
  signatoriesHtml = ''
} = {}) {
  const escFn = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtNum = v => {
    const n = Math.round((Number(v) || 0) * 100) / 100;
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  };
  const companyLabel = dataset?.entityFilter === 'REHOLZ'
    ? 'PT. RADIN MITRA LESTARI'
    : (dataset?.entityFilter === 'MITRA' ? 'PT. MITRA BINAMANDIRI MAKMUR' : 'PT. MITRA BINAMANDIRI MAKMUR');
  const scopeLabel = dataset?.scopeType === 'employee'
    ? 'PER KARYAWAN'
    : (dataset?.scopeType === 'department' ? 'PER DEPARTEMEN' : 'SEMUA KARYAWAN');
  const codeHeaders = CONCLUSION_PDF_CODES.map(c => `<th class="num stf-tot-th">${escFn(c)}</th>`).join('');
  const codebook = settings?.attendance?.codebook || DEFAULT_STAFF_CODEBOOK;
  const legendHtml = CONCLUSION_PDF_CODES
    .map(c => `<span><b>${c}</b> = ${escFn(codebook[c] || DEFAULT_STAFF_CODEBOOK[c] || c)}</span>`)
    .join('');

  let bodyHtml = '';
  if (!dataset?.rows?.length) {
    bodyHtml = `<table class="stf-print-table"><tbody><tr><td class="empty">Tidak ada data konklusi absensi pada periode dan cakupan yang dipilih.</td></tr></tbody></table>`;
  } else if (dataset.scopeType === 'employee' && dataset.rows.length === 1) {
    const empRow = dataset.rows[0];
    const mbRows = empRow.monthlyBreakdown || [];
    bodyHtml = `
      <div style="margin:6px 0 10px;font-size:12px;">
        <strong>${escFn(empRow.employee_name)}</strong> · NIK: <code>${escFn(empRow.employee_no)}</code> · Departemen: <strong>${escFn(empRow.department)}</strong>
      </div>
      <table class="stf-print-table" data-no-filter="true">
        <thead>
          <tr>
            <th>No</th>
            <th class="l">Periode</th>
            ${codeHeaders}
          </tr>
        </thead>
        <tbody>
          ${mbRows.length ? mbRows.map((m, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td class="l">${escFn(m.label)}</td>
              ${CONCLUSION_PDF_CODES.map(c => `<td class="num stf-tot-td">${fmtNum(m.counts[c])}</td>`).join('')}
            </tr>
          `).join('') : `
            <tr>
              <td>1</td>
              <td class="l">${escFn(periodLabel)}</td>
              ${CONCLUSION_PDF_CODES.map(c => `<td class="num stf-tot-td">${fmtNum(empRow.counts[c])}</td>`).join('')}
            </tr>
          `}
        </tbody>
        <tfoot>
          <tr>
            <th colspan="2" class="l">TOTAL KONKLUSI</th>
            ${CONCLUSION_PDF_CODES.map(c => `<th class="num">${fmtNum(empRow.counts[c])}</th>`).join('')}
          </tr>
        </tfoot>
      </table>
    `;
  } else if (dataset.scopeType === 'department') {
    const rekapDeptHtml = dataset.departments.length > 1 ? `
      <table class="stf-print-table" data-no-filter="true" style="margin-bottom:12px">
        <thead>
          <tr>
            <th>No</th>
            <th class="l">Departemen</th>
            <th class="num">Karyawan</th>
            ${codeHeaders}
          </tr>
        </thead>
        <tbody>
          ${dataset.departments.map((d, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td class="l"><b>${escFn(d.department)}</b></td>
              <td class="num">${d.rows.length}</td>
              ${CONCLUSION_PDF_CODES.map(c => `<td class="num stf-tot-td">${fmtNum(d.totals[c])}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
        <tfoot>
          <tr>
            <th colspan="2" class="l">GRAND TOTAL</th>
            <th class="num">${dataset.rows.length}</th>
            ${CONCLUSION_PDF_CODES.map(c => `<th class="num">${fmtNum(dataset.grandTotals[c])}</th>`).join('')}
          </tr>
        </tfoot>
      </table>
    ` : '';

    const deptDetailsHtml = dataset.departments.map(d => `
      <div style="margin-top:10px;">
        <div style="font-weight:700;font-size:11px;margin-bottom:4px;">DEPARTEMEN: ${escFn(d.department)} (${d.rows.length} karyawan)</div>
        <table class="stf-print-table" data-no-filter="true">
          <thead>
            <tr>
              <th>No</th>
              <th class="l">Nama</th>
              <th>NIK</th>
              ${codeHeaders}
            </tr>
          </thead>
          <tbody>
            ${d.rows.map((r, idx) => `
              <tr>
                <td>${idx + 1}</td>
                <td class="l"><b>${escFn(r.employee_name)}</b></td>
                <td class="nowrap"><code>${escFn(r.employee_no)}</code></td>
                ${CONCLUSION_PDF_CODES.map(c => `<td class="num stf-tot-td">${fmtNum(r.counts[c])}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
          <tfoot>
            <tr>
              <th colspan="3" class="l">SUBTOTAL ${escFn(d.department)}</th>
              ${CONCLUSION_PDF_CODES.map(c => `<th class="num">${fmtNum(d.totals[c])}</th>`).join('')}
            </tr>
          </tfoot>
        </table>
      </div>
    `).join('');
    bodyHtml = `${rekapDeptHtml}${deptDetailsHtml}`;
  } else {
    bodyHtml = `
      <table class="stf-print-table" data-no-filter="true">
        <thead>
          <tr>
            <th>No</th>
            <th class="l">Nama</th>
            <th>NIK</th>
            <th class="l">Departemen</th>
            ${codeHeaders}
          </tr>
        </thead>
        <tbody>
          ${dataset.rows.map((r, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td class="l"><b>${escFn(r.employee_name)}</b></td>
              <td class="nowrap"><code>${escFn(r.employee_no)}</code></td>
              <td class="l">${escFn(r.department)}</td>
              ${CONCLUSION_PDF_CODES.map(c => `<td class="num stf-tot-td">${fmtNum(r.counts[c])}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
        <tfoot>
          <tr>
            <th colspan="4" class="l">GRAND TOTAL (${dataset.rows.length} karyawan)</th>
            ${CONCLUSION_PDF_CODES.map(c => `<th class="num">${fmtNum(dataset.grandTotals[c])}</th>`).join('')}
          </tr>
        </tfoot>
      </table>
    `;
  }

  return `
    <div class="stf-pdf-sheet pkwt-print-sheet">
      <div class="drv-pdf-header">
        <div>${escFn(companyLabel)}</div>
        <div>DAILY ATTENDANCE CONCLUSION (${escFn(scopeLabel)})</div>
        <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${escFn(periodLabel)}</div>
      </div>
      ${bodyHtml}
      <div class="stf-print-legend">${legendHtml}</div>
      ${signatoriesHtml || ''}
    </div>
  `;
}

export async function renderStaffReportsView(host, ctx, options = {}) {
  const forcedMode = options?.mode === 'absensi' || options?.mode === 'uang_makan' || options?.mode === 'holiday_duty'
    ? options.mode
    : '';
  if (forcedMode === 'holiday_duty') {
    return renderHolidayDutyReportView(host, ctx);
  }
  if (forcedMode) {
    host.dataset.staffRepCard = forcedMode;
  }
  const isSingleReportMode = Boolean(forcedMode);
  const activeCardBoot = forcedMode || host.dataset.staffRepCard || 'absensi';
  const todayIsoBoot = getLocalTodayIso();
  const entityFilterBoot = (activeCardBoot === 'uang_makan' ? host.dataset.staffMealEntity : host.dataset.staffRepEntity) || 'ALL';
  const useLiveRpc = !ctx.isDemoMode && typeof ctx.supabase?.rpc === 'function';

  let state;
  let assistanceRecords = [];
  if (useLiveRpc) {
    const seedSettings = getCachedOpsSettings();
    const bootPeriod = host.dataset.staffRepPeriod || getStaffPayrollPeriodKeyForDate(todayIsoBoot, seedSettings);
    const bootMealAnchor = host.dataset.staffMealAnchor || todayIsoBoot;
    const bootMealEndDate = host.dataset.staffMealEndDate || '';
    const bootAbsWin = getStaffPayrollPeriodWindow(bootPeriod, seedSettings);

    const prefetchTask = activeCardBoot === 'uang_makan'
      ? callStaffMealRpc(ctx.supabase, { anchorDate: bootMealAnchor, endDate: bootMealEndDate, entity: entityFilterBoot })
      : callStaffComputedRpc(ctx.supabase, { startDate: bootAbsWin.startDate, endDate: bootAbsWin.endDate, entity: entityFilterBoot, mode: 'report' });

    const [, loadedState, loadedAssistance] = await Promise.all([
      ensureLiveEmployeesLoaded(ctx).catch(() => []),
      loadOpsState(ctx, false, { domain: 'settings' }),
      activeCardBoot === 'uang_makan' ? Promise.resolve([]) : loadEmployeeAssistanceRecords(ctx),
      prefetchTask
    ]);
    state = loadedState;
    assistanceRecords = loadedAssistance;
  } else {
    const [, loadedState, loadedAssistance] = await Promise.all([
      ensureLiveEmployeesLoaded(ctx).catch(() => []),
      loadOpsState(ctx, false, { domain: 'attendance' }),
      loadEmployeeAssistanceRecords(ctx)
    ]);
    state = loadedState;
    assistanceRecords = loadedAssistance;
  }
  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;

  const DISC_SUMMARY_COLS = [
    { key: 'teguranLisan', label: 'T. Lisan', isDisc: true },
    { key: 'sp1', label: 'SP1', isDisc: true },
    { key: 'sp2', label: 'SP2', isDisc: true },
    { key: 'sp3', label: 'SP3', isDisc: true }
  ];
  const buildCombinedSummaryCols = (cols = []) => {
    const out = [];
    let inserted = false;
    for (const c of cols) {
      out.push({ ...c, isDisc: false });
      if (c.key === 'TOTAL_POT') {
        DISC_SUMMARY_COLS.forEach(dc => out.push(dc));
        inserted = true;
      }
    }
    if (!inserted) {
      DISC_SUMMARY_COLS.forEach(dc => out.push(dc));
    }
    return out;
  };
  const emptyDiscCounts = () => ({ teguranLisan: 0, sp1: 0, sp2: 0, sp3: 0 });

  const attCfg = state.settings.attendance;
  const codebook = attCfg.codebook || DEFAULT_STAFF_CODEBOOK;
  const legendCodes = ['H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'OFF', 'DS', 'PG'];
  const summaryColsBoot = resolveStaffReportSummaryColumns(state.settings);
  const legendHtml = legendCodes
    .map(c => `<span><b>${c}</b> = ${esc(codebook[c] || DEFAULT_STAFF_CODEBOOK[c] || c)}</span>`)
    .join('')
    + `<span><b>⏳</b> = Menunggu Persetujuan</span>`
    + `<span><b>Tot Pot</b> = Tot PG (${esc(formatReportMetricNumber(summaryColsBoot.pgMultiplier))}×I) + Tot L (${esc(formatReportMetricNumber(summaryColsBoot.multiplier))}×L)</span>`;

  const reportHeading = forcedMode === 'absensi'
    ? 'Daily Attendance Conclusion'
    : (forcedMode === 'uang_makan' ? 'Meal Allowance Report' : 'Staff Reports');

  host.innerHTML = `
    <div class="ops-stack">
      <div class="card ops-card">
        <div class="ops-head">
          <div>
            <h2>${esc(reportHeading)}</h2>
          </div>
          <div class="ops-actions">
            <select id="ops-srep-entity" class="input" aria-label="Filter perusahaan laporan staff">
              ${buildEntitySelectOptionsHtml(entityFilterBoot)}
            </select>
            <input id="ops-srep-search" type="search" class="input" value="${esc(host.dataset.staffRepQuery || '')}" placeholder="Cari Nama / NIK...">
            <button type="button" class="btn btn-secondary" id="ops-srep-refresh">↻ Refresh</button>
            <span id="ops-srep-print-slot" class="ops-actions"></span>
            <button type="button" class="btn btn-primary" id="ops-srep-xlsx">Download Excel</button>
          </div>
        </div>

        ${isSingleReportMode ? '' : `
          <div class="drv-report-cards">
            <button type="button" class="drv-report-card ${(host.dataset.staffRepCard || 'absensi') === 'absensi' ? 'is-active' : ''}" data-staff-card="absensi">
              <div class="drv-report-card-eyebrow">LAPORAN 1</div>
              <div class="drv-report-card-title">Report Absensi Staff</div>
              <div class="drv-report-card-meta" id="ops-srep-meta-abs"></div>
            </button>
            <button type="button" class="drv-report-card ${host.dataset.staffRepCard === 'uang_makan' ? 'is-active' : ''}" data-staff-card="uang_makan">
              <div class="drv-report-card-eyebrow">LAPORAN 2</div>
              <div class="drv-report-card-title">Report Uang Makan &amp; Ekstra Meal</div>
              <div class="drv-report-card-meta" id="ops-srep-meta-meal"></div>
            </button>
          </div>
        `}
      </div>

      <div id="ops-srep-results" class="ops-stack"></div>
    </div>
  `;

  let currentReportCtx = null;
  const absReportMemo = new Map();
  const mealReportMemo = new Map();
  let reportPaintSeq = 0;

  let isInitialReportMount = true;
  const paintStaffReportResults = async ({ silentOverlay = false } = {}) => {
    const paintSeq = ++reportPaintSeq;
    const showSubProg = !isInitialReportMount && !silentOverlay;
    if (showSubProg) ctx?.setSubProgress?.(22);
    const prevResultsHost = host.querySelector('#ops-srep-results');
    if (showSubProg && prevResultsHost) prevResultsHost.style.opacity = '0.6';
    const activeCard = host.dataset.staffRepCard || 'absensi';
    const todayIso = getLocalTodayIso();
    const periodKey = host.dataset.staffRepPeriod || getStaffPayrollPeriodKeyForDate(todayIso, state.settings);
    host.dataset.staffRepPeriod = periodKey;
    const mealAnchor = host.dataset.staffMealAnchor || todayIso;
    const mealEndDate = host.dataset.staffMealEndDate || '';
    const entityFilter = (activeCard === 'uang_makan' ? host.dataset.staffMealEntity : host.dataset.staffRepEntity) || 'ALL';
    const entitySelEl = host.querySelector('#ops-srep-entity');
    if (entitySelEl && entitySelEl.value !== entityFilter) entitySelEl.value = entityFilter;
    const query = (host.dataset.staffRepQuery || '').trim().toLowerCase();

    const getFilteredEmployees = ({ forMeal = false, reportKey = '' } = {}) => {
      const resolvedKey = reportKey || (forMeal ? 'mealAllowance' : 'attendance');
      const employeesAll = getStaffEmployeesList(ctx, state.settings, entityFilter, true, { forMeal, reportKey: resolvedKey });
      return query
        ? employeesAll.filter(e =>
            String(e.full_name || '').toLowerCase().includes(query) ||
            String(e.employee_no || '').toLowerCase().includes(query) ||
            String(e.department || '').toLowerCase().includes(query)
          )
        : employeesAll;
    };

    const totalCols = attCfg.includeHInReportTotals && !attCfg.staffReportTotalColumns.includes('H')
      ? ['H', ...attCfg.staffReportTotalColumns]
      : [...attCfg.staffReportTotalColumns];
    const summaryColsMeta = resolveStaffReportSummaryColumns(state.settings);
    const summaryCols = summaryColsMeta.columns;
    const endCols = buildCombinedSummaryCols(summaryCols);

    const absWin = getStaffPayrollPeriodWindow(periodKey, state.settings);
    const mealWin = getWeeklyMealPeriodWindow(mealAnchor, state.settings, mealEndDate);
    const [repYearNum, repMonthNum] = periodKey.split('-').map(n => Number(n));
    const isHistoricalMonthlyMode = Boolean(
      activeCard === 'absensi' &&
      Number.isFinite(repYearNum) &&
      Number.isFinite(repMonthNum) &&
      ((repYearNum < 2026) || (repYearNum === 2026 && repMonthNum >= 1 && repMonthNum <= 11))
    );

    const loadHistoricalMonthlyAbsensi = async () => {
      const memoKey = `HIST|${periodKey}|${entityFilter}|${query}`;
      if (absReportMemo.has(memoKey)) return absReportMemo.get(memoKey);

      let allRecaps = await loadMonthlyAttendanceRecaps(ctx, { year: repYearNum, month: repMonthNum });
      let fetchError = allRecaps?._fetchError || '';

      if (!allRecaps.length && !fetchError && !ctx.isDemoMode) {
        const pullRes = await pullAndSaveMonthlyRecapsFromHrms(ctx, {
          year: repYearNum,
          months: [repMonthNum]
        }).catch(() => null);
        if (pullRes?.ok && pullRes.rows?.length) {
          allRecaps = await loadMonthlyAttendanceRecaps(ctx, { year: repYearNum, month: repMonthNum, force: true });
          fetchError = allRecaps?._fetchError || '';
        }
      }

      // If no HRMS monthly recap rows exist for this historical month, check if daily WS punches/computed exist
      if (!allRecaps.length && useLiveRpc) {
        const [rpcData, reholzRes] = await Promise.all([
          callStaffComputedRpc(ctx.supabase, {
            startDate: absWin.startDate,
            endDate: absWin.endDate,
            entity: entityFilter,
            mode: 'report'
          }),
          state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ')
            ? enrichOpsStateWithReholzLive(state, ctx, { startDate: absWin.startDate, endDate: absWin.endDate })
            : Promise.resolve({ ok: false, events: [] })
        ]);
        const hasDailyContent = Boolean(
          rpcData &&
          Array.isArray(rpcData.summaries) &&
          rpcData.summaries.some(s =>
            Array.isArray(s?.days) && s.days.some(d => d?.code && d.code !== '-' && d.code !== '—')
          )
        ) || Boolean(reholzRes?.events?.length);

        if (hasDailyContent && rpcData && Array.isArray(rpcData.summaries)) {
          const dailyHistComputed = {
            window: { ...absWin, ...(rpcData.window || {}) },
            summaries: rpcData.summaries
          };
          overlayReholzLiveOntoComputed(dailyHistComputed, reholzRes?.events || [], state.settings);
          const hasKnownDirectory = getAllKnownEmployees(ctx).length > 0;
          const activeStaffNiks = hasKnownDirectory
            ? new Set(getStaffEmployeesList(ctx, state.settings, entityFilter, true, { reportKey: 'attendance' }).map(e => compactNik(e.employee_no)))
            : null;
          const activeSummaries = dailyHistComputed.summaries.filter(r => {
            if (activeStaffNiks && !activeStaffNiks.has(compactNik(r.employee_no))) return false;
            return !isEmployeeExcludedFromReport({ employee_no: r.employee_no, full_name: r.employee_name }, state.settings, 'attendance');
          });
          const filteredSummaries = query
            ? activeSummaries.filter(r =>
                String(r.employee_name || '').toLowerCase().includes(query) ||
                String(r.employee_no || '').toLowerCase().includes(query) ||
                String(r.department || '').toLowerCase().includes(query)
              )
            : activeSummaries;
          const computedVal = { window: dailyHistComputed.window, summaries: filteredSummaries };
          const absTotalsVal = {};
          totalCols.forEach(c => {
            absTotalsVal[c] = filteredSummaries.reduce((s, r) => s + Number(r.counts?.[c] || 0), 0);
          });
          const summaryTotalsVal = { PG: 0, TOT_PG: 0, TOT_L: 0, H: 0, TOTAL_POT: 0, POT: 0, TOTAL: 0 };
          const discByNikVal = summarizeAssistanceDisciplinaryCountsByNik(assistanceRecords, { startDate: computedVal.window.startDate, endDate: computedVal.window.endDate });
          const discTotalsVal = emptyDiscCounts();
          filteredSummaries.forEach(r => {
            const sm = computeStaffReportSummaryMetrics(r.counts, state.settings);
            summaryTotalsVal.TOT_PG = Math.round((summaryTotalsVal.TOT_PG + sm.TOT_PG) * 100) / 100;
            summaryTotalsVal.PG = summaryTotalsVal.TOT_PG;
            summaryTotalsVal.TOT_L = Math.round((summaryTotalsVal.TOT_L + sm.TOT_L) * 100) / 100;
            summaryTotalsVal.H = Math.round((summaryTotalsVal.H + sm.H) * 100) / 100;
            summaryTotalsVal.TOTAL_POT = Math.round((summaryTotalsVal.TOTAL_POT + sm.TOTAL_POT) * 100) / 100;
            summaryTotalsVal.POT = summaryTotalsVal.TOTAL_POT;
            summaryTotalsVal.TOTAL = Math.round((summaryTotalsVal.TOTAL + sm.TOTAL) * 100) / 100;
            const dc = discByNikVal.get(compactNik(r.employee_no)) || emptyDiscCounts();
            discTotalsVal.teguranLisan += dc.teguranLisan;
            discTotalsVal.sp1 += dc.sp1;
            discTotalsVal.sp2 += dc.sp2;
            discTotalsVal.sp3 += dc.sp3;
          });
          const dailyHistVal = { computed: computedVal, absTotals: absTotalsVal, summaryTotals: summaryTotalsVal, discByNik: discByNikVal, discTotals: discTotalsVal };
          absReportMemo.set(memoKey, dailyHistVal);
          return dailyHistVal;
        }
      }

      const empByNik = new Map(
        getAllKnownEmployees(ctx).map(e => [compactNik(e?.employee_no || ''), e])
      );
      const monthRecaps = allRecaps
        .filter(r => Number(r.month) === repMonthNum)
        .map(r => {
          const emp = empByNik.get(compactNik(r.norm_nik || r.employee_no || '')) || null;
          return {
            ...r,
            employee_name: emp?.full_name || r.employee_name || r.employee_no,
            department: emp?.department || r.department || '-',
            company_entity: emp?.company_entity || r.company_entity || 'MITRA'
          };
        })
        .filter(r => {
          if (entityFilter && entityFilter !== 'ALL' && r.company_entity !== entityFilter) return false;
          const empMatch = empByNik.get(compactNik(r.norm_nik || r.employee_no || '')) || {
            employee_no: r.employee_no,
            full_name: r.employee_name
          };
          if (isEmployeeExcludedFromReport(empMatch, state.settings, 'attendance')) return false;
          if (query) {
            return (
              String(r.employee_name || '').toLowerCase().includes(query) ||
              String(r.employee_no || '').toLowerCase().includes(query) ||
              String(r.department || '').toLowerCase().includes(query)
            );
          }
          return true;
        })
        .sort((a, b) => String(a.employee_name || '').localeCompare(String(b.employee_name || ''), 'id'));

      const recapCodes = [...CONCLUSION_PDF_CODES];
      const totals = emptyTwelveCodeCounts();
      for (const r of monthRecaps) {
        addTwelveCounts(totals, normalizeRecapRowTwelveCodes(r), 1);
      }
      const summaryTotals = { PG: 0, TOT_PG: 0, TOT_L: 0, H: 0, TOTAL_POT: 0, POT: 0, TOTAL: 0 };
      const histStart = `${repYearNum}-${String(repMonthNum).padStart(2, '0')}-01`;
      const histLastDay = new Date(repYearNum, repMonthNum, 0).getDate();
      const histEnd = `${repYearNum}-${String(repMonthNum).padStart(2, '0')}-${String(histLastDay).padStart(2, '0')}`;
      const discByNik = summarizeAssistanceDisciplinaryCountsByNik(assistanceRecords, { startDate: histStart, endDate: histEnd });
      const discTotals = emptyDiscCounts();
      monthRecaps.forEach(r => {
        const sm = computeStaffReportSummaryMetrics(r, state.settings);
        summaryTotals.TOT_PG = Math.round((summaryTotals.TOT_PG + sm.TOT_PG) * 100) / 100;
        summaryTotals.PG = summaryTotals.TOT_PG;
        summaryTotals.TOT_L = Math.round((summaryTotals.TOT_L + sm.TOT_L) * 100) / 100;
        summaryTotals.H = Math.round((summaryTotals.H + sm.H) * 100) / 100;
        summaryTotals.TOTAL_POT = Math.round((summaryTotals.TOTAL_POT + sm.TOTAL_POT) * 100) / 100;
        summaryTotals.POT = summaryTotals.TOTAL_POT;
        summaryTotals.TOTAL = Math.round((summaryTotals.TOTAL + sm.TOTAL) * 100) / 100;
        const dc = discByNik.get(compactNik(r.employee_no)) || emptyDiscCounts();
        discTotals.teguranLisan += dc.teguranLisan;
        discTotals.sp1 += dc.sp1;
        discTotals.sp2 += dc.sp2;
        discTotals.sp3 += dc.sp3;
      });

      const val = {
        isHistoricalMonthly: true,
        monthLabel: `${PA_MONTH_NAMES_DISPLAY[repMonthNum - 1] || repMonthNum} ${repYearNum}`,
        recapCodes,
        monthlyRows: monthRecaps,
        monthlyTotals: totals,
        summaryTotals,
        discByNik,
        discTotals,
        computed: null,
        absTotals: totals,
        fetchError
      };
      if (!fetchError && monthRecaps.length > 0) {
        absReportMemo.set(memoKey, val);
      }
      return val;
    };

    const loadBackendAbsensi = async () => {
      if (isHistoricalMonthlyMode) {
        return loadHistoricalMonthlyAbsensi();
      }
      const memoKey = `${periodKey}|${entityFilter}|${query}`;
      if (absReportMemo.has(memoKey)) return absReportMemo.get(memoKey);

      let fullComputed = null;
      let reholzWarn = '';
      let reholzPendingBg = false;
      if (useLiveRpc) {
        const rhEnabled = state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ');
        const rhPromise = rhEnabled
          ? enrichOpsStateWithReholzLive(state, ctx, { startDate: absWin.startDate, endDate: absWin.endDate }).catch(err => ({ ok: false, events: [], error: err?.message }))
          : Promise.resolve({ ok: false, events: [] });
        const rpcData = await callStaffComputedRpc(ctx.supabase, {
          startDate: absWin.startDate,
          endDate: absWin.endDate,
          entity: entityFilter,
          mode: 'report'
        });
        let reholzRes = rhEnabled
          ? await Promise.race([rhPromise, new Promise(resolve => setTimeout(() => resolve(null), 80))])
          : { ok: false, events: [] };
        if (!reholzRes) {
          reholzPendingBg = true;
          reholzRes = { ok: false, events: [] };
          void rhPromise.then(doneRes => {
            if (!doneRes || (!doneRes.events?.length && !doneRes.error && !doneRes.authError)) return;
            if (paintSeq !== reportPaintSeq || !host.isConnected || (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent())) return;
            absReportMemo.delete(memoKey);
            void paintStaffReportResults({ silentOverlay: true });
          }).catch(() => {});
        }
        if (rpcData && Array.isArray(rpcData.summaries)) {
          fullComputed = {
            window: { ...absWin, ...(rpcData.window || {}) },
            summaries: rpcData.summaries
          };
          overlayReholzLiveOntoComputed(fullComputed, reholzRes?.events || [], state.settings);
          if (reholzRes?.authError || reholzRes?.error) {
            reholzWarn = `Reholz: ${reholzRes.authError || reholzRes.error}`;
            showInlineBanner(host, reholzWarn, 'err');
          }
        }
      }

      if (fullComputed) {
        const allKnownEmps = getAllKnownEmployees(ctx);
        const hasKnownDirectory = allKnownEmps.length > 0;
        const empWinByNikLocal = new Map(
          allKnownEmps.map(e => [compactNik(e?.employee_no || ''), getEmployeeEffectiveWindow(e)])
        );
        const activeStaffNiks = hasKnownDirectory
          ? new Set(getStaffEmployeesList(ctx, state.settings, entityFilter, true, { reportKey: 'attendance' }).map(e => compactNik(e.employee_no)))
          : null;
        const activeSummaries = fullComputed.summaries.filter(r => {
          const nk = compactNik(r.employee_no);
          const empWin = empWinByNikLocal.get(nk);
          if (empWin) {
            if (empWin.startDate && empWin.startDate > absWin.endDate) return false;
            if (empWin.endDate && empWin.endDate < absWin.startDate) return false;
            if (empWin.manuallyInactivated && !empWin.endDate) return false;
          } else if (activeStaffNiks && !activeStaffNiks.has(nk)) {
            return false;
          }
          return !isEmployeeExcludedFromReport({ employee_no: r.employee_no, full_name: r.employee_name }, state.settings, 'attendance');
        });
        const filteredSummaries = query
          ? activeSummaries.filter(r =>
              String(r.employee_name || '').toLowerCase().includes(query) ||
              String(r.employee_no || '').toLowerCase().includes(query) ||
              String(r.department || '').toLowerCase().includes(query)
            )
          : activeSummaries;
        const computedVal = { window: fullComputed.window, summaries: filteredSummaries };
        const absTotalsVal = {};
        totalCols.forEach(c => {
          absTotalsVal[c] = filteredSummaries.reduce((s, r) => s + Number(r.counts?.[c] || 0), 0);
        });
        const summaryTotalsVal = { PG: 0, TOT_PG: 0, TOT_L: 0, H: 0, TOTAL_POT: 0, POT: 0, TOTAL: 0 };
        const discByNikVal = summarizeAssistanceDisciplinaryCountsByNik(assistanceRecords, { startDate: computedVal.window.startDate, endDate: computedVal.window.endDate });
        const discTotalsVal = emptyDiscCounts();
        filteredSummaries.forEach(r => {
          const sm = computeStaffReportSummaryMetrics(r.counts, state.settings);
          summaryTotalsVal.TOT_PG = Math.round((summaryTotalsVal.TOT_PG + sm.TOT_PG) * 100) / 100;
          summaryTotalsVal.PG = summaryTotalsVal.TOT_PG;
          summaryTotalsVal.TOT_L = Math.round((summaryTotalsVal.TOT_L + sm.TOT_L) * 100) / 100;
          summaryTotalsVal.H = Math.round((summaryTotalsVal.H + sm.H) * 100) / 100;
          summaryTotalsVal.TOTAL_POT = Math.round((summaryTotalsVal.TOTAL_POT + sm.TOTAL_POT) * 100) / 100;
          summaryTotalsVal.POT = summaryTotalsVal.TOTAL_POT;
          summaryTotalsVal.TOTAL = Math.round((summaryTotalsVal.TOTAL + sm.TOTAL) * 100) / 100;
          const dc = discByNikVal.get(compactNik(r.employee_no)) || emptyDiscCounts();
          discTotalsVal.teguranLisan += dc.teguranLisan;
          discTotalsVal.sp1 += dc.sp1;
          discTotalsVal.sp2 += dc.sp2;
          discTotalsVal.sp3 += dc.sp3;
        });
        const val = { computed: computedVal, absTotals: absTotalsVal, summaryTotals: summaryTotalsVal, discByNik: discByNikVal, discTotals: discTotalsVal, reholzWarn };
        if (!reholzWarn && !reholzPendingBg) {
          absReportMemo.set(memoKey, val);
        }
        return val;
      }

      if (!ctx.isDemoMode && (!isOpsDomainLoaded('attendance') || !state?._rawEventsIncluded)) {
        state = await loadOpsState(ctx, false, { domain: 'attendance', includeRawEvents: true });
      }
      if (!ctx.isDemoMode && !(state.rawEvents || []).length) {
        await loadRawEventsOnDemand(ctx, { state, startDate: absWin.startDate, endDate: absWin.endDate, attachToState: true });
      }
      if (state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ')) {
        await enrichOpsStateWithReholzLive(state, ctx, { startDate: absWin.startDate, endDate: absWin.endDate, mergeIntoStateRawEvents: true });
      }
      const computedFallback = processStaffAttendancePeriod({
        periodKey,
        employees: getFilteredEmployees({ forMeal: false }),
        rawEvents: state.rawEvents,
        calendarDays: state.calendarDays,
        holidaySchedules: state.conditionalHolidays,
        leaveBalances: state.cutiBalances,
        existingReviews: state.staffReviews,
        mealOverrides: state.staffMealOverrides || [],
        settings: state.settings
      });
      const absTotalsFallback = {};
      totalCols.forEach(c => {
        absTotalsFallback[c] = computedFallback.summaries.reduce((s, r) => s + Number(r.counts?.[c] || 0), 0);
      });
      const summaryTotalsFallback = { PG: 0, TOT_PG: 0, TOT_L: 0, H: 0, TOTAL_POT: 0, POT: 0, TOTAL: 0 };
      const discByNikFallback = summarizeAssistanceDisciplinaryCountsByNik(assistanceRecords, { startDate: computedFallback.window.startDate, endDate: computedFallback.window.endDate });
      const discTotalsFallback = emptyDiscCounts();
      computedFallback.summaries.forEach(r => {
        const sm = computeStaffReportSummaryMetrics(r.counts, state.settings);
        summaryTotalsFallback.TOT_PG = Math.round((summaryTotalsFallback.TOT_PG + sm.TOT_PG) * 100) / 100;
        summaryTotalsFallback.PG = summaryTotalsFallback.TOT_PG;
        summaryTotalsFallback.TOT_L = Math.round((summaryTotalsFallback.TOT_L + sm.TOT_L) * 100) / 100;
        summaryTotalsFallback.H = Math.round((summaryTotalsFallback.H + sm.H) * 100) / 100;
        summaryTotalsFallback.TOTAL_POT = Math.round((summaryTotalsFallback.TOTAL_POT + sm.TOTAL_POT) * 100) / 100;
        summaryTotalsFallback.POT = summaryTotalsFallback.TOTAL_POT;
        summaryTotalsFallback.TOTAL = Math.round((summaryTotalsFallback.TOTAL + sm.TOTAL) * 100) / 100;
        const dc = discByNikFallback.get(compactNik(r.employee_no)) || emptyDiscCounts();
        discTotalsFallback.teguranLisan += dc.teguranLisan;
        discTotalsFallback.sp1 += dc.sp1;
        discTotalsFallback.sp2 += dc.sp2;
        discTotalsFallback.sp3 += dc.sp3;
      });
      const val = {
        computed: computedFallback,
        absTotals: absTotalsFallback,
        summaryTotals: summaryTotalsFallback,
        discByNik: discByNikFallback,
        discTotals: discTotalsFallback,
        fetchError: state?._fetchError || ''
      };
      if (!state?._fetchError) {
        absReportMemo.set(memoKey, val);
      }
      return val;
    };

    const loadBackendMeal = async () => {
      const memoKey = `${mealAnchor}|${mealEndDate}|${entityFilter}|${query}`;
      if (mealReportMemo.has(memoKey)) return mealReportMemo.get(memoKey);

      let fullMeal = null;
      let reholzWarn = '';
      let reholzMealPendingBg = false;
      if (useLiveRpc) {
        const rhEnabled = state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ');
        const rhPromise = rhEnabled
          ? enrichOpsStateWithReholzLive(state, ctx, { startDate: mealWin.startDate, endDate: mealWin.endDate }).catch(err => ({ ok: false, events: [], error: err?.message }))
          : Promise.resolve({ ok: false, events: [] });
        const mealData = await callStaffMealRpc(ctx.supabase, {
          anchorDate: mealAnchor,
          endDate: mealEndDate,
          entity: entityFilter
        });
        let reholzMealRes = rhEnabled
          ? await Promise.race([rhPromise, new Promise(resolve => setTimeout(() => resolve(null), 80))])
          : { ok: false, events: [] };
        if (!reholzMealRes) {
          reholzMealPendingBg = true;
          reholzMealRes = { ok: false, events: [] };
          void rhPromise.then(doneRes => {
            if (!doneRes || (!doneRes.events?.length && !doneRes.error && !doneRes.authError)) return;
            if (paintSeq !== reportPaintSeq || !host.isConnected || (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent())) return;
            mealReportMemo.delete(memoKey);
            void paintStaffReportResults({ silentOverlay: true });
          }).catch(() => {});
        }
        if (mealData && Array.isArray(mealData.rows)) {
          const calHolidayDates = (state.calendarDays || [])
            .filter(c => c?.cal_date && (c.day_type === 'HOLIDAY' || c.day_type === 'CUTI_BERSAMA'))
            .map(c => c.cal_date);
          fullMeal = hydrateStaffMealRpcPayload({
            ...mealData,
            window: {
              ...mealWin,
              ...(mealData.window || {}),
              holidayDates: [...new Set([
                ...(Array.isArray(mealData.window?.holidayDates) ? mealData.window.holidayDates : []),
                ...calHolidayDates
              ])]
            }
          }, state.settings);
          overlayReholzLiveOntoMeal(fullMeal, reholzMealRes?.events || [], state.settings);
        }
        if (reholzMealRes?.authError || reholzMealRes?.error) {
          reholzWarn = `Reholz: ${reholzMealRes.authError || reholzMealRes.error}`;
          showInlineBanner(host, reholzWarn, 'err');
        }
      }

      if (fullMeal) {
        let effMeal = fullMeal;
        const hasKnownDirectory = getAllKnownEmployees(ctx).length > 0;
        const activeMealNiks = hasKnownDirectory
          ? new Set(getStaffEmployeesList(ctx, state.settings, entityFilter, true, { forMeal: true, reportKey: 'mealAllowance' }).map(e => compactNik(e.employee_no)))
          : null;
        if (hasKnownDirectory || query || (state.settings?.attendance?.reportExclusions?.mealAllowance?.length || 0) > 0) {
          const rows = fullMeal.rows.filter(r => {
            if (activeMealNiks && !activeMealNiks.has(compactNik(r.employee_no))) return false;
            if (isEmployeeExcludedFromReport({ employee_no: r.employee_no, full_name: r.employee_name }, state.settings, 'mealAllowance')) return false;
            if (query) {
              return (
                String(r.employee_name || '').toLowerCase().includes(query) ||
                String(r.employee_no || '').toLowerCase().includes(query) ||
                String(r.department || '').toLowerCase().includes(query)
              );
            }
            return true;
          });
          const dailyTotals = (fullMeal.window?.dayMeta || []).map((meta, di) => {
            let eligibleCount = 0;
            let totalAmount = 0;
            let ekstraMealCount = 0;
            let totalEkstraMealAmount = 0;
            let totalCombinedAmount = 0;
            for (const row of rows) {
              const d = row.days?.[di];
              if (!d) continue;
              if (d.eligible) eligibleCount += 1;
              totalAmount += Number(d.amount || 0);
              if (Number(d.ekstraMealAmount || 0) > 0) ekstraMealCount += 1;
              totalEkstraMealAmount += Number(d.ekstraMealAmount || 0);
              totalCombinedAmount += Number(d.combinedAmount ?? (Number(d.amount || 0) + Number(d.ekstraMealAmount || 0)));
            }
            return {
              dateStr: meta.dateStr,
              eligibleCount,
              totalAmount,
              ekstraMealCount,
              totalEkstraMealAmount,
              totalCombinedAmount
            };
          });
          const grandTotalEligibleDays = rows.reduce((s, r) => s + Number(r.totalEligibleDays || 0), 0);
          const grandTotalAmount = rows.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
          const grandTotalEkstraMealAmount = rows.reduce((s, r) => s + Number(r.totalEkstraMealAmount || 0), 0);
          const grandTotalCombinedAmount = rows.reduce((s, r) => s + Number(r.totalCombinedAmount ?? r.totalAmount ?? 0), 0);
          effMeal = {
            ...fullMeal,
            rows,
            ...(dailyTotals.length ? { dailyTotals } : {}),
            grandTotalEligibleDays,
            grandTotalAmount,
            grandTotalEkstraMealAmount,
            grandTotalCombinedAmount
          };
        }
        const groupedMealVal = groupMealReportByDepartment(effMeal);
        const val = { mealRep: effMeal, groupedMeal: groupedMealVal, reholzWarn };
        if (!reholzWarn && !reholzMealPendingBg) {
          mealReportMemo.set(memoKey, val);
        }
        return val;
      }

      if (!ctx.isDemoMode && (!isOpsDomainLoaded('attendance') || !state?._rawEventsIncluded)) {
        state = await loadOpsState(ctx, false, { domain: 'attendance', includeRawEvents: true });
      }
      if (!ctx.isDemoMode && !(state.rawEvents || []).length) {
        await loadRawEventsOnDemand(ctx, { state, startDate: mealWin.startDate, endDate: mealWin.endDate, attachToState: true });
      }
      if (state?.settings?.reholz?.enabled !== false && (!entityFilter || entityFilter === 'ALL' || entityFilter === 'REHOLZ')) {
        await enrichOpsStateWithReholzLive(state, ctx, { startDate: mealWin.startDate, endDate: mealWin.endDate, mergeIntoStateRawEvents: true });
      }
      const mealRepFallback = processStaffMealAllowanceReport({
        anchorDateIso: mealAnchor,
        endDateIso: mealEndDate,
        employees: getFilteredEmployees({ forMeal: true }),
        rawEvents: state.rawEvents,
        calendarDays: state.calendarDays,
        holidaySchedules: state.conditionalHolidays,
        leaveBalances: state.cutiBalances,
        existingReviews: state.staffReviews,
        mealOverrides: state.staffMealOverrides || [],
        settings: state.settings
      });
      const groupedMealFallback = groupMealReportByDepartment(mealRepFallback);
      const val = { mealRep: mealRepFallback, groupedMeal: groupedMealFallback, fetchError: state?._fetchError || '' };
      if (!state?._fetchError) {
        mealReportMemo.set(memoKey, val);
      }
      return val;
    };

    const absResultsLoadingEl = host.querySelector('#ops-srep-results');
    if (absResultsLoadingEl && !absResultsLoadingEl.dataset.booted) {
      absResultsLoadingEl.dataset.booted = '1';
    }
    const absCtx = activeCard === 'absensi' ? await loadBackendAbsensi() : null;
    const mealCtx = activeCard === 'uang_makan' ? await loadBackendMeal() : null;
    if (paintSeq !== reportPaintSeq) return;
    if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
    if (absCtx?.fetchError || mealCtx?.fetchError) {
      showInlineBanner(host, absCtx?.fetchError || mealCtx?.fetchError, 'error');
    }

    const getComputedAbsensi = () => absCtx || absReportMemo.get(`${periodKey}|${entityFilter}|${query}`);
    const getComputedMeal = () => mealCtx || mealReportMemo.get(`${mealAnchor}|${mealEndDate}|${entityFilter}|${query}`);
    const computed = absCtx?.computed || null;
    const absTotals = absCtx?.absTotals || {};
    const mealRep = mealCtx?.mealRep || null;
    const rawSelectedMealDept = host.dataset.staffMealDept || 'ALL';
    const mealDeptNames = new Set((mealCtx?.groupedMeal?.departments || []).map(d => d.department));
    const selectedMealDept = (
      rawSelectedMealDept === 'ALL' ||
      rawSelectedMealDept === '__TITIK__' ||
      !mealCtx?.groupedMeal ||
      mealDeptNames.has(rawSelectedMealDept)
    ) ? rawSelectedMealDept : 'ALL';
    if (selectedMealDept !== rawSelectedMealDept) {
      host.dataset.staffMealDept = selectedMealDept;
    }
    const groupedMeal = mealCtx?.groupedMeal
      ? (selectedMealDept === '__TITIK__'
          ? groupMealReportRowsByTitik(mealRep, state.settings)
          : mealCtx.groupedMeal)
      : null;

    const calHolidayDates = new Set(
      (state.calendarDays || [])
        .filter(c => c?.cal_date && (c.day_type === 'HOLIDAY' || c.day_type === 'CUTI_BERSAMA'))
        .map(c => c.cal_date)
    );

    const resolveAbsHolidayAndOffCols = absData => {
      const holSet = new Set([
        ...calHolidayDates,
        ...(Array.isArray(absData?.window?.holidayDates) ? absData.window.holidayDates : [])
      ]);
      const metas = absData?.window?.dayMeta || [];
      const rows = absData?.summaries || [];
      const offColDates = new Set();
      metas.forEach((m, di) => {
        if (!m?.dateStr) return;
        if (m.isHoliday) holSet.add(m.dateStr);
        if (m.isSunday || m.isOffDay || holSet.has(m.dateStr)) {
          offColDates.add(m.dateStr);
          return;
        }
        if (rows.length > 0) {
          let offCount = 0;
          for (const row of rows) {
            const d = row.days?.[di];
            if (d && (d.isHoliday || d.isSunday || d.isOffDay || String(d.code || '').trim().toUpperCase() === 'OFF')) {
              offCount++;
            }
          }
          if (offCount >= Math.max(1, Math.ceil(rows.length * 0.8))) {
            offColDates.add(m.dateStr);
          }
        }
      });
      return { holSet, offColDates };
    };

    const absColMeta = computed ? resolveAbsHolidayAndOffCols(computed) : { holSet: calHolidayDates, offColDates: new Set() };
    const yesterdayIso = shiftIsoDate(todayIso, -1);
    const empWinByNik = new Map(
      getAllKnownEmployees(ctx).map(e => [compactNik(e?.employee_no || ''), getEmployeeEffectiveWindow(e)])
    );

    const buildAbsRowHtml = (r, forPrint = false, colMeta = absColMeta) => {
      const nameTd = forPrint ? 'l' : 'stf-sticky-name l';
      const nikTd = forPrint ? '' : 'stf-sticky-nik nowrap';
      const sunCls = forPrint ? 'stf-print-sun' : 'stf-col-sun';
      const empWin = empWinByNik.get(compactNik(r.employee_no)) || { startDate: '', endDate: '', manuallyInactivated: false };
      const days = r.days || [];
      let dayCells = '';
      for (let i = 0; i < days.length; i++) {
        const d = days[i];
        const isOutOfWindow = Boolean(
          d.isBlocked ||
          d.note === 'Belum bergabung' ||
          d.note === 'Belum aktif' ||
          d.note === 'Di luar masa kerja' ||
          d.source_type === 'pre_join' ||
          d.source_type === 'post_exit' ||
          (empWin.startDate && d.work_date && d.work_date < empWin.startDate) ||
          (empWin.endDate && d.work_date && d.work_date > empWin.endDate)
        );
        if (isOutOfWindow) {
          dayCells += `<td class="att-cell-blocked-black" title="${esc(formatDmyFast(d.work_date))} · Inactive"></td>`;
          continue;
        }
        const rawCode = String(d.code || '').trim().toUpperCase();
        const isMissingMarker = !rawCode || rawCode === '-' || rawCode === '—' || rawCode === 'PERLU_PEMERIKSAAN_HR';
        const disp = isMissingMarker
          ? ''
          : (rawCode === 'MENUNGGU_PERSETUJUAN'
              ? 'MENUNGGU_PERSETUJUAN'
              : (normalizeStaffAttendanceCode(rawCode, { isReholz: Boolean(d.source_type === 'radin_xlsx' || d.source_type === 'reholz_live') && !d.is_confirmed, settings: state.settings }) || rawCode));
        const isYellowDay = Boolean(
          d.isSunday ||
          d.isHoliday ||
          d.isOffDay ||
          colMeta.holSet.has(d.work_date) ||
          colMeta.offColDates.has(d.work_date) ||
          disp === 'OFF'
        );
        const bgCls = isYellowDay ? sunCls : '';
        if (disp === 'MENUNGGU_PERSETUJUAN') {
          dayCells += `<td class="${bgCls} ${STAFF_CODE_CLASS_MAP.MENUNGGU_PERSETUJUAN || 'stf-code-reholz-pending'} att-cell-pending-reholz" title="${esc(formatDmyFast(d.work_date))} · Menunggu Persetujuan">⏳</td>`;
          continue;
        }
        const isMissingRed = Boolean(isMissingMarker && d.work_date && d.work_date <= yesterdayIso);
        const codeCls = STAFF_CODE_CLASS_MAP[disp] || 'stf-code-muted';
        dayCells += `<td class="${bgCls} ${codeCls}${isMissingRed ? ' att-cell-missing-red' : ''}" title="${esc(formatDmyFast(d.work_date))} · ${esc(disp || 'Belum diisi')}">${esc(disp || '-')}</td>`;
      }
      let totCells = '';
      for (let j = 0; j < totalCols.length; j++) {
        totCells += `<td class="num stf-tot-td">${r.counts[totalCols[j]] || 0}</td>`;
      }
      if (endCols.length) {
        const sm = computeStaffReportSummaryMetrics(r.counts, state.settings);
        const dc = (absCtx?.discByNik || getComputedAbsensi()?.discByNik)?.get(compactNik(r.employee_no)) || emptyDiscCounts();
        for (let k = 0; k < endCols.length; k++) {
          const sc = endCols[k];
          if (sc.isDisc) {
            totCells += `<td class="num stf-tot-td stf-summary-end-td">${dc[sc.key] || 0}</td>`;
          } else {
            const val = formatReportMetricNumber(sm[sc.key] ?? 0);
            totCells += `<td class="num stf-tot-td stf-summary-end-td">${sc.key === 'TOTAL_POT' || sc.key === 'TOTAL' ? `<b>${val}</b>` : val}</td>`;
          }
        }
      }
      return `<tr><td class="${nameTd}"><b>${esc(r.employee_name)}</b></td><td class="${nikTd}"><code>${esc(r.employee_no)}</code></td>${dayCells}${totCells}</tr>`;
    };

    const summaryHeaderTooltip = c => {
      if (c.isDisc) return `Jumlah ${c.label} dari Employee Assistance`;
      if (c.key === 'TOT_PG' || c.key === 'PG') return 'Tot PG = Total I';
      if (c.key === 'TOT_L') return `Tot L = ${formatReportMetricNumber(summaryColsMeta.multiplier)} × L`;
      if (c.key === 'TOTAL_POT') return 'Tot Pot = Tot PG + Tot L';
      if (c.key === 'TOTAL') return 'H + Tot Pot';
      return 'Jumlah Hadir';
    };

    const buildAbsensiTableHtml = ({ forPrint = false } = {}) => {
      const absData = computed || getComputedAbsensi().computed;
      const totalsData = computed ? absTotals : getComputedAbsensi().absTotals;
      const sumTotals = absCtx?.summaryTotals || getComputedAbsensi().summaryTotals || { PG: 0, TOT_PG: 0, TOT_L: 0, H: 0, TOTAL_POT: 0, POT: 0, TOTAL: 0 };
      const discTotalsData = absCtx?.discTotals || getComputedAbsensi()?.discTotals || emptyDiscCounts();
      const colMeta = resolveAbsHolidayAndOffCols(absData);
      const cls = forPrint ? 'stf-print-table' : 'stf-matrix-table';
      const sunCls = forPrint ? 'stf-print-sun' : 'stf-col-sun';
      const totalSpanCount = 2 + absData.window.dayMeta.length + totalCols.length + endCols.length;
      const emptyAbsHtml = `<tr><td colspan="${totalSpanCount}" class="empty">Tidak ada data staff.</td></tr>`;
      return `
        <table class="${cls}" data-no-filter="true">
          <thead>
            <tr>
              <th rowspan="2" class="${forPrint ? 'l' : 'stf-sticky-name l'}">Nama</th>
              <th rowspan="2" class="${forPrint ? '' : 'stf-sticky-nik'}">NIK</th>
              <th colspan="${absData.window.dayMeta.length}">Tanggal (${esc(formatDmyDash(absData.window.startDate))} s/d ${esc(formatDmyDash(absData.window.endDate))})</th>
              <th colspan="${totalCols.length}">Total</th>
              ${endCols.map(c => `<th rowspan="2" class="num stf-tot-th stf-summary-end-th" title="${esc(summaryHeaderTooltip(c))}">${esc(c.label)}</th>`).join('')}
            </tr>
            <tr>
              ${absData.window.dayMeta.map(m => {
                const isSunOrHol = Boolean(
                  m.isSunday ||
                  m.isHoliday ||
                  m.isOffDay ||
                  colMeta.holSet.has(m.dateStr) ||
                  colMeta.offColDates.has(m.dateStr)
                );
                return `<th title="${esc(formatDmyDash(m.dateStr))} (${m.dayShort})" class="${isSunOrHol ? sunCls : ''}">${m.dayNum}</th>`;
              }).join('')}
              ${totalCols.map(c => `<th class="stf-tot-th">${esc(c)}</th>`).join('')}
            </tr>
          </thead>
          ${forPrint
            ? `<tbody>${absData.summaries.length ? absData.summaries.map(r => buildAbsRowHtml(r, true, colMeta)).join('') : emptyAbsHtml}</tbody>`
            : '<tbody id="ops-srep-abs-tbody"></tbody>'}
          ${absData.summaries.length ? `
            <tfoot>
              <tr>
                <th colspan="2" class="l">TOTAL</th>
                <th colspan="${absData.window.dayMeta.length}"></th>
                ${totalCols.map(c => `<th class="num">${totalsData[c] || 0}</th>`).join('')}
                ${endCols.map(c => `<th class="num stf-summary-end-td">${c.isDisc ? (discTotalsData[c.key] || 0) : esc(formatReportMetricNumber(sumTotals[c.key] || 0))}</th>`).join('')}
              </tr>
            </tfoot>
          ` : ''}
        </table>
      `;
    };

    const visibleMealDepts = groupedMeal
      ? (selectedMealDept === 'ALL' || selectedMealDept === '__TITIK__'
          ? groupedMeal.departments
          : groupedMeal.departments.filter(d => d.department === selectedMealDept))
      : [];

    const resolveMealOffColumns = mData => {
      const holSet = new Set([
        ...calHolidayDates,
        ...(Array.isArray(mData?.window?.holidayDates) ? mData.window.holidayDates : [])
      ]);
      const metas = mData?.window?.dayMeta || [];
      const allRows = mData?.rows || [];
      const offColDates = new Set();
      metas.forEach((m, di) => {
        if (!m?.dateStr) return;
        if (m.isHoliday) holSet.add(m.dateStr);
        if (m.isSunday || m.isOffDay || holSet.has(m.dateStr)) {
          offColDates.add(m.dateStr);
          return;
        }
        if (allRows.length > 0) {
          let offCount = 0;
          for (const row of allRows) {
            const d = row.days?.[di];
            if (d && (d.isOffDay || d.isSunday || d.isHoliday || String(d.attCode || '').trim().toUpperCase() === 'OFF')) {
              offCount++;
            }
          }
          if (offCount >= Math.max(1, Math.ceil(allRows.length * 0.8))) {
            offColDates.add(m.dateStr);
          }
        }
      });
      return { holSet, offColDates };
    };

    const buildMealRowHtml = (r, displayNo, mealColMeta = { holSet: calHolidayDates, offColDates: new Set() }) => {
      const hasCustomRate = r.mealException?.mode === 'custom_amount';
      const customTip = hasCustomRate
        ? `${r.mealException.reason || r.mealException.note || 'Tarif khusus'}: Sen-Jum ${fmtIdr(r.mealException.weekdayAmount)} / Sabtu ${fmtIdr(r.mealException.saturdayAmount)}`
        : r.employee_name;
      const exBadge = hasCustomRate
        ? `<span class="badge warn" title="${esc(customTip)}">Khusus</span>`
        : '';
      return `
      <tr>
        <td>${displayNo}</td>
        <td class="l"><div class="stf-meal-name-wrap" title="${esc(customTip)}"><span class="stf-meal-name-text">${esc(r.employee_name)}</span>${exBadge}</div></td>
        <td class="nowrap"><code>${esc(r.employee_no)}</code></td>
        ${r.days.map(d => {
          const isOffCell = Boolean(
            d.isOffDay ||
            d.isSunday ||
            d.isHoliday ||
            mealColMeta.holSet.has(d.work_date) ||
            mealColMeta.offColDates.has(d.work_date) ||
            String(d.attCode || '').trim().toUpperCase() === 'OFF'
          );
          const bgCls = isOffCell ? 'stf-col-sun' : '';
          if (isOffCell) {
            return `<td class="${bgCls} stf-meal-no" title="Libur"><div class="stf-meal-day-cell"><span>OFF</span></div></td>`;
          }
          const badgeText = formatStaffMealCellBadge(d, state.settings);
          const tapHint = d.check_in || d.check_out
            ? `<small>${esc((d.check_in || '--:--').slice(0, 5))}${d.check_out ? `–${esc(d.check_out.slice(0, 5))}` : ''}</small>`
            : '';
          const mainText = `<span>${esc(badgeText)}</span>${tapHint}`;
          const titleTip = `${d.reason || badgeText}${d.ekstraMealAmount > 0 ? ` | Ekstra Meal OT (${d.overtimeHours}j): ${fmtIdr(d.ekstraMealAmount)}` : ''}`;
          const mealCls = d.eligible ? 'stf-meal-yes' : (d.ekstraMealAmount > 0 ? 'stf-meal-ekstra' : 'stf-meal-no');
          return `<td class="${bgCls} ${mealCls}" title="${esc(titleTip)}"><div class="stf-meal-day-cell">${mainText}</div></td>`;
        }).join('')}
        <td class="num"><b>${r.totalEligibleDays}</b></td>
        <td class="num nowrap">${fmtIdr(r.totalAmount)}</td>
        <td class="num nowrap">${fmtIdr(r.totalEkstraMealAmount || 0)}</td>
        <td class="num nowrap"><b>${fmtIdr(r.totalCombinedAmount ?? r.totalAmount)}</b></td>
      </tr>`;
    };

    const buildMealTableHtml = ({
      deptObj = null,
      rows = mealRep?.rows || [],
      startNumber = 1
    } = {}) => {
      const mData = mealRep || getComputedMeal().mealRep;
      const mealColMeta = resolveMealOffColumns(mData);
      const dayCount = Math.max(1, mData.window.dayMeta.length);
      const dayColPct = (44 / dayCount).toFixed(4);
      const colgroupHtml = `
        <colgroup>
          <col style="width:3.5%">
          <col style="width:16%">
          <col style="width:8.5%">
          ${mData.window.dayMeta.map(() => `<col style="width:${dayColPct}%">`).join('')}
          <col style="width:6%">
          <col style="width:7.5%">
          <col style="width:7%">
          <col style="width:7.5%">
        </colgroup>
      `;
      const tbodyHtml = `<tbody>${rows.length ? rows.map((r, idx) => buildMealRowHtml(r, startNumber + idx, mealColMeta)).join('') : `<tr><td colspan="${7 + mData.window.dayMeta.length}" class="empty">Tidak ada data staff.</td></tr>`}</tbody>`;
      const tfootHtml = deptObj ? `
        <tfoot>
          <tr>
            <th colspan="3" class="l">SUBTOTAL ${esc(deptObj.department)}</th>
            ${(deptObj.dailyTotals || []).map(dt => `<th>${dt.eligibleCount || 0}</th>`).join('')}
            <th class="num">${deptObj.totalEligibleDays || 0}</th>
            <th class="num nowrap">${fmtIdr(deptObj.totalAmount)}</th>
            <th class="num nowrap">${fmtIdr(deptObj.totalEkstraMealAmount || 0)}</th>
            <th class="num nowrap">${fmtIdr(deptObj.totalCombinedAmount ?? deptObj.totalAmount)}</th>
          </tr>
        </tfoot>
      ` : '';
      return `
        <table class="stf-meal-table" data-no-filter="true">
          ${colgroupHtml}
          <thead>
            <tr>
              <th>No</th>
              <th class="l">Nama</th>
              <th>NIK</th>
              ${mData.window.dayMeta.map(m => {
                const isSunOrHol = Boolean(
                  m.isSunday ||
                  m.isHoliday ||
                  m.isOffDay ||
                  mealColMeta.holSet.has(m.dateStr) ||
                  mealColMeta.offColDates.has(m.dateStr)
                );
                return `
                <th class="${isSunOrHol ? 'stf-col-sun' : ''}">
                  ${esc(m.dayShort)}<br><small>${String(m.dayNum).padStart(2, '0')}/${String(m.monthNum).padStart(2, '0')}</small>
                </th>
              `;
              }).join('')}
              <th class="num">Total Hari</th>
              <th class="num">Uang Makan</th>
              <th class="num">Ekstra Meal OT</th>
              <th class="num">Total Terima</th>
            </tr>
          </thead>
          ${tbodyHtml}
          ${tfootHtml}
        </table>
      `;
    };

    const buildMealPrintSheetHtml = async ({ deptObj = null } = {}) => {
      const mCtx = mealCtx || getComputedMeal();
      const {
        renderTwoSignatoriesHtml,
        buildStaffMealDeptPrintBlockHtml,
        buildStaffMealGlobalPrintSheetHtml
      } = await loadDriverReportsModule();
      const companyLabel = deptObj
        ? (deptObj.isReholz || entityFilter === 'REHOLZ' ? 'PT. RADIN MITRA LESTARI' : 'PT. MITRA BINAMANDIRI MAKMUR')
        : (entityFilter === 'REHOLZ' ? 'PT. RADIN MITRA LESTARI' : 'PT. MITRA BINAMANDIRI MAKMUR');
      if (!deptObj) {
        return buildStaffMealGlobalPrintSheetHtml({
          mealRep: mCtx.mealRep,
          groupedMeal: mCtx.groupedMeal,
          settings: state.settings,
          companyLabel
        });
      }
      const stfSig = state.settings.driver.signatories.staffReport || state.settings.driver.signatories.summary;
      const loc = state.settings.driver.reportLocationLabel || 'PASURUAN';
      return `
        <div class="stf-pdf-sheet pkwt-print-sheet stf-pdf-sheet-compact">
          <div class="drv-pdf-header">
            <div>${esc(companyLabel)}</div>
            <div>REPORT UANG MAKAN &amp; EKSTRA MEAL STAFF</div>
            <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${esc(mCtx.mealRep.window.label)}</div>
            <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">DEPARTEMEN</span>: ${esc(deptObj.department)}</div>
          </div>
          ${buildStaffMealDeptPrintBlockHtml(deptObj, mCtx.mealRep.window.dayMeta, { showDeptHeader: false, settings: state.settings })}
          ${renderTwoSignatoriesHtml(stfSig, loc, formatDmyDash(mCtx.mealRep.window.endDate))}
        </div>
      `;
    };

    const isHistoricalView = Boolean(absCtx?.isHistoricalMonthly);
    const buildHistoricalAbsensiTableHtml = ({ forPrint = false } = {}) => {
      const hCtx = absCtx || {};
      const rows = hCtx.monthlyRows || [];
      const totals = hCtx.monthlyTotals || {};
      const sumTotals = hCtx.summaryTotals || { PG: 0, TOT_PG: 0, TOT_L: 0, H: 0, TOTAL_POT: 0, POT: 0, TOTAL: 0 };
      const discByNik = hCtx.discByNik || new Map();
      const discTotals = hCtx.discTotals || emptyDiscCounts();
      const cls = forPrint ? 'stf-print-table' : 'stf-matrix-table';
      const emptyLabel = hCtx.fetchError
        ? `Gagal mengambil data (${hCtx.fetchError}).`
        : `Belum ada data rekap absensi untuk bulan ${hCtx.monthLabel || periodKey}.`;
      const emptyMsg = rows.length
        ? ''
        : `<tr><td colspan="${17 + endCols.length}" class="empty">${esc(emptyLabel)}</td></tr>`;
      return `
        <table class="${cls}" data-no-filter="true">
          <thead>
            <tr>
              <th>No</th>
              <th class="l">Nama</th>
              <th>NIK</th>
              <th class="l">Departemen</th>
              ${CONCLUSION_PDF_CODES.map(c => `<th class="num stf-tot-th">${esc(c)}</th>`).join('')}
              <th class="l">Keterangan</th>
              ${endCols.map(c => `<th class="num stf-tot-th stf-summary-end-th" title="${esc(summaryHeaderTooltip(c))}">${esc(c.label)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${rows.length ? rows.map((r, idx) => {
              const sm = computeStaffReportSummaryMetrics(r, state.settings);
              const dc = discByNik.get(compactNik(r.employee_no)) || emptyDiscCounts();
              const nc = normalizeRecapRowTwelveCodes(r);
              return `
              <tr>
                <td>${idx + 1}</td>
                <td class="l"><b>${esc(r.employee_name)}</b></td>
                <td class="nowrap"><code>${esc(r.employee_no)}</code></td>
                <td class="l">${esc(r.department || '-')}</td>
                ${CONCLUSION_PDF_CODES.map(c => `<td class="num stf-tot-td">${nc[c] || 0}</td>`).join('')}
                <td class="l">${esc(r.keterangan || '-')}</td>
                ${endCols.map(c => c.isDisc
                  ? `<td class="num stf-tot-td stf-summary-end-td">${dc[c.key] || 0}</td>`
                  : `<td class="num stf-tot-td stf-summary-end-td">${c.key === 'TOTAL_POT' || c.key === 'TOTAL' ? `<b>${esc(formatReportMetricNumber(sm[c.key] ?? 0))}</b>` : esc(formatReportMetricNumber(sm[c.key] ?? 0))}</td>`
                ).join('')}
              </tr>`;
            }).join('') : emptyMsg}
          </tbody>
          ${rows.length ? `
            <tfoot>
              <tr>
                <th colspan="4" class="l">TOTAL (${rows.length} karyawan)</th>
                ${CONCLUSION_PDF_CODES.map(c => `<th class="num">${totals[c] || 0}</th>`).join('')}
                <th></th>
                ${endCols.map(c => `<th class="num stf-summary-end-td">${c.isDisc ? (discTotals[c.key] || 0) : esc(formatReportMetricNumber(sumTotals[c.key] || 0))}</th>`).join('')}
              </tr>
            </tfoot>
          ` : ''}
        </table>
      `;
    };

    currentReportCtx = {
      activeCard,
      periodKey,
      isHistoricalMonthly: isHistoricalView,
      historicalMonthLabel: absCtx?.monthLabel || periodKey,
      monthlyRows: absCtx?.monthlyRows || [],
      totalCols,
      summaryCols,
      endCols,
      discByNik: absCtx?.discByNik || new Map(),
      computed,
      mealRep,
      groupedMeal,
      visibleMealDepts,
      getComputedAbsensi,
      getComputedMeal,
      buildAbsensiTableHtml,
      buildHistoricalAbsensiTableHtml,
      buildMealPrintSheetHtml
    };

    host.querySelectorAll('[data-staff-card]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.staffCard === activeCard);
    });
    const absMeta = host.querySelector('#ops-srep-meta-abs');
    if (absMeta) {
      absMeta.textContent = isHistoricalView
        ? `Rekap Bulanan HRMS · ${absCtx?.monthLabel || periodKey}`
        : `Periode ${formatDmyDash(absWin.startDate)} s/d ${formatDmyDash(absWin.endDate)}`;
    }
    const mealMeta = host.querySelector('#ops-srep-meta-meal');
    if (mealMeta) {
      mealMeta.textContent = mealWin.label;
    }

    const hrmsCfgGate = normalizeHrmsConnectorConfig(state.hrmsConfig || readStoredDemoHrmsConfig() || {});
    const canPostAtt = canUserPostToHrms(ctx.profile, hrmsCfgGate);
    const printSlot = host.querySelector('#ops-srep-print-slot');
    if (printSlot) {
      printSlot.innerHTML = activeCard === 'absensi'
        ? `${!isHistoricalView && HRMS_RELAY_POST_ENABLED && canPostAtt ? '<button type="button" class="btn btn-secondary" id="ops-srep-post-hrms">Post ke HRMS</button>' : ''}${isHistoricalView ? '<button type="button" class="btn btn-secondary" id="ops-srep-pull-hrms">↻ Tarik Rekap HRMS</button>' : ''}<button type="button" class="btn btn-secondary" id="ops-srep-conclusion-pdf">Report PDF</button><button type="button" class="btn btn-primary" id="ops-srep-print">Cetak / PDF</button>`
        : `<button type="button" class="btn btn-primary" id="ops-srep-print-dept">Print Per Departemen</button>
           <button type="button" class="btn btn-primary" id="ops-srep-print-global">Print Global</button>`;
    }

    const deptCardsHtml = activeCard === 'uang_makan'
      ? (visibleMealDepts.length
          ? visibleMealDepts.map(dept => `
              <div class="card ops-card stf-meal-dept-card" data-meal-dept="${esc(dept.department)}">
                <div class="drv-upah-toolbar" style="margin-bottom:8px">
                  <div>
                    <h3>${esc(dept.department)}</h3>
                  </div>
                  <div class="ops-actions">
                    <button type="button" class="btn btn-sm btn-primary ops-meal-print-one-dept" data-dept="${esc(dept.department)}">Print Dept Ini</button>
                  </div>
                </div>
                <div class="table-wrap">
                  ${buildMealTableHtml({ deptObj: dept, rows: dept.rows, startNumber: 1 })}
                </div>
              </div>
            `).join('')
          : `<div class="card ops-card"><p class="ops-empty-hint">Tidak ada data staff pada departemen yang dipilih.</p></div>`)
      : '';

    const resultsHost = host.querySelector('#ops-srep-results');
    if (resultsHost) {
      if (showSubProg) ctx?.setSubProgress?.(76);
      const nextPanelKey = activeCard === 'absensi'
        ? (isHistoricalView ? 'abs-hist' : 'abs-live')
        : 'meal';
      const curPanelKey = resultsHost.dataset.panelKey || '';
      const canPatchInPlace = curPanelKey === nextPanelKey;

      if (canPatchInPlace && nextPanelKey === 'abs-live') {
        const titleEl = resultsHost.querySelector('#ops-srep-abs-title');
        if (titleEl) titleEl.textContent = `1. Report Absensi Staff — ${formatDmyDash(absWin.startDate)} s/d ${formatDmyDash(absWin.endDate)}`;
        const periodInp = resultsHost.querySelector('#ops-srep-period');
        if (periodInp && periodInp.value !== periodKey) periodInp.value = periodKey;
        const wrapEl = resultsHost.querySelector('#ops-srep-abs-wrap');
        if (wrapEl) wrapEl.innerHTML = buildAbsensiTableHtml({ forPrint: false });
        renderChunkedRows(
          resultsHost.querySelector('#ops-srep-abs-tbody'),
          computed.summaries,
          r => buildAbsRowHtml(r, false),
          {
            initialCount: 20,
            chunkSize: 25,
            emptyHtml: `<tr><td colspan="${2 + computed.window.dayMeta.length + totalCols.length + endCols.length}" class="empty">Tidak ada data staff.</td></tr>`
          }
        );
      } else if (canPatchInPlace && nextPanelKey === 'abs-hist') {
        const titleEl = resultsHost.querySelector('#ops-srep-abs-title');
        if (titleEl) titleEl.textContent = `1. Rekap Absensi Staff — ${absCtx?.monthLabel || periodKey}`;
        const periodInp = resultsHost.querySelector('#ops-srep-period');
        if (periodInp && periodInp.value !== periodKey) periodInp.value = periodKey;
        const wrapEl = resultsHost.querySelector('#ops-srep-abs-wrap');
        if (wrapEl) wrapEl.innerHTML = buildHistoricalAbsensiTableHtml({ forPrint: false });
      } else if (canPatchInPlace && nextPanelKey === 'meal') {
        const titleEl = resultsHost.querySelector('#ops-meal-title');
        if (titleEl) titleEl.textContent = `2. Report Uang Makan Staff (Per Departemen) — ${mealRep.window.label}`;
        const anchorInp = resultsHost.querySelector('#ops-meal-anchor');
        if (anchorInp && anchorInp.value !== mealRep.window.startDate) anchorInp.value = mealRep.window.startDate;
        const customBtn = resultsHost.querySelector('#ops-meal-custom-btn');
        if (customBtn) customBtn.className = `btn btn-sm ${mealEndDate ? 'btn-primary' : 'btn-secondary'}`;
        const deptSel = resultsHost.querySelector('#ops-meal-dept-filter');
        if (deptSel) {
          const deptsList = mealCtx?.groupedMeal?.departments || groupedMeal.departments;
          deptSel.innerHTML = `
            <option value="ALL" ${selectedMealDept === 'ALL' ? 'selected' : ''}>Semua Departemen (${deptsList.length})</option>
            <option value="__TITIK__" ${selectedMealDept === '__TITIK__' ? 'selected' : ''}>Per Titik Pembagian</option>
            ${deptsList.map(d => `<option value="${esc(d.department)}" ${selectedMealDept === d.department ? 'selected' : ''}>${esc(d.department)} (${d.rows.length})</option>`).join('')}
          `;
        }
        const kpiEl = resultsHost.querySelector('#ops-meal-kpi-slot');
        if (kpiEl) {
          kpiEl.innerHTML = `
            <div class="card kpi-card"><div class="kpi-label">Karyawan Staff</div><div class="kpi-val">${mealRep.rows.length}</div></div>
            <div class="card kpi-card"><div class="kpi-label">Total Uang Makan Reguler</div><div class="kpi-val">${fmtIdr(mealRep.grandTotalAmount)}</div></div>
            <div class="card kpi-card"><div class="kpi-label">Total Ekstra Meal OT</div><div class="kpi-val">${fmtIdr(mealRep.grandTotalEkstraMealAmount || 0)}</div></div>
            <div class="card kpi-card"><div class="kpi-label">Grand Total Terima</div><div class="kpi-val">${fmtIdr(mealRep.grandTotalCombinedAmount ?? mealRep.grandTotalAmount)}</div></div>
          `;
        }
        const deptsSlot = resultsHost.querySelector('#ops-meal-depts-slot');
        if (deptsSlot) deptsSlot.innerHTML = deptCardsHtml;
      } else {
        resultsHost.dataset.panelKey = nextPanelKey;
        resultsHost.innerHTML = activeCard === 'absensi' ? (isHistoricalView ? `
          <div class="card ops-card">
            <div class="drv-upah-toolbar">
              <div>
                <h3 id="ops-srep-abs-title">1. Rekap Absensi Staff — ${esc(absCtx?.monthLabel || periodKey)}</h3>
                <div class="stf-legend-row">${legendHtml}</div>
              </div>
              <div class="ops-actions">
                <div class="ops-period-stepper">
                  <button type="button" class="btn btn-sm btn-secondary" id="ops-srep-period-prev">&lt; Prev</button>
                  <input id="ops-srep-period" type="month" class="input" value="${esc(periodKey)}" aria-label="Pilih periode payroll absensi staff">
                  <button type="button" class="btn btn-sm btn-secondary" id="ops-srep-period-next">Next &gt;</button>
                </div>
              </div>
            </div>
            <div id="ops-srep-abs-wrap" class="table-wrap stf-matrix-wrap">
              ${buildHistoricalAbsensiTableHtml({ forPrint: false })}
            </div>
          </div>
        ` : `
          <div class="card ops-card">
            <div class="drv-upah-toolbar">
              <div>
                <h3 id="ops-srep-abs-title">1. Report Absensi Staff — ${esc(formatDmyDash(absWin.startDate))} s/d ${esc(formatDmyDash(absWin.endDate))}</h3>
                <div class="stf-legend-row">${legendHtml}</div>
              </div>
              <div class="ops-actions">
                <div class="ops-period-stepper">
                  <button type="button" class="btn btn-sm btn-secondary" id="ops-srep-period-prev">&lt; Prev</button>
                  <input id="ops-srep-period" type="month" class="input" value="${esc(periodKey)}" aria-label="Pilih periode payroll absensi staff">
                  <button type="button" class="btn btn-sm btn-secondary" id="ops-srep-period-next">Next &gt;</button>
                </div>
              </div>
            </div>
            <div id="ops-srep-abs-wrap" class="table-wrap stf-matrix-wrap">
              ${buildAbsensiTableHtml({ forPrint: false })}
            </div>
          </div>
        `) : `
          <div class="card ops-card">
            <div class="drv-upah-toolbar">
              <div>
                <h3 id="ops-meal-title">2. Report Uang Makan Staff (Per Departemen) — ${esc(mealRep.window.label)}</h3>
                <div class="stf-meal-legend">
                  <span><i class="stf-swatch stf-swatch-yes"></i>Dapat UM Reguler (UM / UM + Ex)</span>
                  <span><i class="stf-swatch stf-swatch-ekstra"></i>Hanya Ekstra OT (UM Reguler Rp 0)</span>
                  <span><i class="stf-swatch stf-swatch-off"></i>Libur (OFF)</span>
                </div>
              </div>
              <div class="ops-actions">
                <select id="ops-meal-dept-filter" class="input" aria-label="Filter departemen uang makan">
                  <option value="ALL" ${selectedMealDept === 'ALL' ? 'selected' : ''}>Semua Departemen (${mealCtx?.groupedMeal?.departments?.length ?? groupedMeal.departments.length})</option>
                  <option value="__TITIK__" ${selectedMealDept === '__TITIK__' ? 'selected' : ''}>Per Titik Pembagian</option>
                  ${(mealCtx?.groupedMeal?.departments || groupedMeal.departments).map(d => `<option value="${esc(d.department)}" ${selectedMealDept === d.department ? 'selected' : ''}>${esc(d.department)} (${d.rows.length})</option>`).join('')}
                </select>
                <div class="ops-period-stepper">
                  <button type="button" class="btn btn-sm btn-secondary" id="ops-meal-prev">&lt; Prev</button>
                  <input id="ops-meal-anchor" type="date" class="input" value="${esc(mealRep.window.startDate)}" aria-label="Pilih tanggal minggu uang makan">
                  <button type="button" class="btn btn-sm btn-secondary" id="ops-meal-next">Next &gt;</button>
                </div>
                <button type="button" class="btn btn-sm ${mealEndDate ? 'btn-primary' : 'btn-secondary'}" id="ops-meal-custom-btn" title="Pilih rentang tanggal custom (cut off / akhir tahun)">Custom Rentang</button>
              </div>
            </div>

            <div id="ops-meal-kpi-slot" class="kpi-grid ops-kpi-4" style="margin-top:12px">
              <div class="card kpi-card"><div class="kpi-label">Karyawan Staff</div><div class="kpi-val">${mealRep.rows.length}</div></div>
              <div class="card kpi-card"><div class="kpi-label">Total Uang Makan Reguler</div><div class="kpi-val">${fmtIdr(mealRep.grandTotalAmount)}</div></div>
              <div class="card kpi-card"><div class="kpi-label">Total Ekstra Meal OT</div><div class="kpi-val">${fmtIdr(mealRep.grandTotalEkstraMealAmount || 0)}</div></div>
              <div class="card kpi-card"><div class="kpi-label">Grand Total Terima</div><div class="kpi-val">${fmtIdr(mealRep.grandTotalCombinedAmount ?? mealRep.grandTotalAmount)}</div></div>
            </div>
          </div>
          <div id="ops-meal-depts-slot" class="ops-stack">${deptCardsHtml}</div>
        `;

        if (activeCard === 'absensi' && !isHistoricalView) {
          renderChunkedRows(
            resultsHost.querySelector('#ops-srep-abs-tbody'),
            computed.summaries,
            r => buildAbsRowHtml(r, false),
            {
              initialCount: 20,
              chunkSize: 25,
              emptyHtml: `<tr><td colspan="${2 + computed.window.dayMeta.length + totalCols.length + endCols.length}" class="empty">Tidak ada data staff.</td></tr>`
            }
          );
        }

        resultsHost.querySelector('#ops-srep-period')?.addEventListener('change', e => {
          host.dataset.staffRepPeriod = e.target.value || getStaffPayrollPeriodKeyForDate(todayIso, state.settings);
          paintStaffReportResults();
        });
        resultsHost.querySelector('#ops-srep-period-prev')?.addEventListener('click', () => {
          host.dataset.staffRepPeriod = shiftMonthKey(host.dataset.staffRepPeriod || periodKey, -1);
          paintStaffReportResults();
        });
        resultsHost.querySelector('#ops-srep-period-next')?.addEventListener('click', () => {
          host.dataset.staffRepPeriod = shiftMonthKey(host.dataset.staffRepPeriod || periodKey, 1);
          paintStaffReportResults();
        });
        resultsHost.querySelector('#ops-meal-dept-filter')?.addEventListener('change', e => {
          host.dataset.staffMealDept = e.target.value || 'ALL';
          paintStaffReportResults();
        });
        resultsHost.querySelector('#ops-meal-anchor')?.addEventListener('change', e => {
          if (e.target.value) {
            host.dataset.staffMealAnchor = e.target.value;
            host.dataset.staffMealEndDate = '';
            paintStaffReportResults();
          }
        });
        resultsHost.querySelector('#ops-meal-prev')?.addEventListener('click', () => {
          const curStart = currentReportCtx?.mealRep?.window?.startDate || mealRep.window.startDate;
          host.dataset.staffMealAnchor = shiftIsoDate(curStart, -7);
          host.dataset.staffMealEndDate = '';
          paintStaffReportResults();
        });
        resultsHost.querySelector('#ops-meal-next')?.addEventListener('click', () => {
          const curStart = currentReportCtx?.mealRep?.window?.startDate || mealRep.window.startDate;
          host.dataset.staffMealAnchor = shiftIsoDate(curStart, 7);
          host.dataset.staffMealEndDate = '';
          paintStaffReportResults();
        });
        resultsHost.querySelector('#ops-meal-custom-btn')?.addEventListener('click', () => {
          const curWin = currentReportCtx?.mealRep?.window || mealRep?.window || {};
          const curStart = curWin.startDate || host.dataset.staffMealAnchor || todayIso;
          const curEnd = curWin.endDate || curStart;
          const { modal, close: closeCustom } = mountOpsModal({
            id: 'ops-meal-custom-modal',
            closeSelectors: ['#ops-meal-custom-close', '#ops-meal-custom-cancel'],
            html: `
            <section class="employee-modal-card" style="max-width:440px" role="dialog" aria-modal="true" aria-labelledby="ops-meal-custom-title">
              <div class="employee-modal-head">
                <div><h2 id="ops-meal-custom-title">Custom Rentang Tanggal Uang Makan</h2></div>
                <button type="button" class="modal-close" id="ops-meal-custom-close" aria-label="Tutup">&times;</button>
              </div>
              <form id="ops-meal-custom-form" class="ops-stack" autocomplete="off">
                <div class="ops-form-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
                  <label class="ops-field"><span>Dari Tanggal</span>
                    <input id="ops-meal-custom-from" type="date" class="input" value="${esc(curStart)}" required>
                  </label>
                  <label class="ops-field"><span>Sampai Tanggal</span>
                    <input id="ops-meal-custom-to" type="date" class="input" value="${esc(curEnd)}" required>
                  </label>
                </div>
                <div id="ops-meal-custom-err" class="form-error"></div>
                <div class="employee-modal-actions" style="justify-content:space-between;margin-top:6px">
                  <button type="button" class="btn btn-secondary" id="ops-meal-custom-reset">Reset Mingguan</button>
                  <div style="display:flex;gap:8px">
                    <button type="button" class="btn btn-secondary" id="ops-meal-custom-cancel">Batal</button>
                    <button type="submit" class="btn btn-primary">Terapkan</button>
                  </div>
                </div>
              </form>
            </section>
          `
          });
          modal.querySelector('#ops-meal-custom-reset')?.addEventListener('click', () => {
            host.dataset.staffMealEndDate = '';
            closeCustom();
            paintStaffReportResults();
          });
          modal.querySelector('#ops-meal-custom-form')?.addEventListener('submit', ev => {
            ev.preventDefault();
            const dFrom = modal.querySelector('#ops-meal-custom-from')?.value || '';
            const dTo = modal.querySelector('#ops-meal-custom-to')?.value || '';
            const errBox = modal.querySelector('#ops-meal-custom-err');
            if (!dFrom || !dTo || dTo < dFrom) {
              if (errBox) errBox.textContent = 'Pastikan tanggal akhir sama dengan atau setelah tanggal awal.';
              return;
            }
            const spanDays = Math.round((new Date(`${dTo}T00:00:00Z`) - new Date(`${dFrom}T00:00:00Z`)) / 86400000) + 1;
            if (spanDays > 31) {
              if (errBox) errBox.textContent = 'Maksimal rentang custom adalah 31 hari.';
              return;
            }
            host.dataset.staffMealAnchor = dFrom;
            host.dataset.staffMealEndDate = dTo;
            closeCustom();
            paintStaffReportResults();
          });
        });
      }
      if (resultsHost) resultsHost.style.opacity = '';
      if (showSubProg && paintSeq === reportPaintSeq) ctx?.finishSubProgress?.();
      // Idle prefetch previous non-future WS period so < Prev renders instantaneously without triggering future bloat or ReHolz storms
      const scheduleAdjacentPrefetch = () => {
        if (paintSeq !== reportPaintSeq || !host.isConnected || (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent())) return;
        const todayLimit = getLocalTodayIso();
        if (activeCard === 'absensi') {
          const prevPk = shiftMonthKey(periodKey, -1);
          const [ay, am] = prevPk.split('-').map(Number);
          if (Number.isFinite(ay) && Number.isFinite(am)) {
            if ((ay < 2026) || (ay === 2026 && am >= 1 && am <= 11)) {
              if (useLiveRpc) void loadMonthlyAttendanceRecaps(ctx, { year: ay, month: am }).catch(() => []);
            } else if (useLiveRpc) {
              const adjWin = getStaffPayrollPeriodWindow(prevPk, state.settings);
              if (adjWin.startDate <= todayLimit) {
                void callStaffComputedRpc(ctx.supabase, { startDate: adjWin.startDate, endDate: adjWin.endDate, entity: entityFilter, mode: 'report' }).catch(() => null);
              }
            }
          }
        } else if (activeCard === 'uang_makan' && !mealEndDate && useLiveRpc) {
          const curStart = mealRep?.window?.startDate || mealAnchor;
          const prevAnchor = shiftIsoDate(curStart, -7);
          const prevWin = getWeeklyMealPeriodWindow(prevAnchor, state.settings, '');
          if (prevWin.startDate <= todayLimit) {
            void callStaffMealRpc(ctx.supabase, { anchorDate: prevAnchor, endDate: '', entity: entityFilter }).catch(() => null);
          }
        }
      };
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(scheduleAdjacentPrefetch, { timeout: 1500 });
      } else {
        setTimeout(scheduleAdjacentPrefetch, 220);
      }
    }
  };

  await paintStaffReportResults();
  isInitialReportMount = false;

  host.querySelectorAll('[data-staff-card]').forEach(btn => {
    btn.addEventListener('click', () => {
      host.dataset.staffRepCard = btn.dataset.staffCard;
      paintStaffReportResults();
    });
  });

  host.querySelector('#ops-srep-refresh')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (btn) btn.disabled = true;
    try {
      absReportMemo.clear();
      mealReportMemo.clear();
      invalidateOpsDomain(['settings', 'attendance']);
      invalidateStaffRpcCaches();
      invalidateStaffReportAndMealCaches();
      invalidatePaWorkspaceCaches();
      await loadOpsState(ctx, true, { domain: useLiveRpc ? 'settings' : 'attendance' });
      await renderStaffReportsView(host, ctx, options);
    } finally {
      const nb = host.querySelector('#ops-srep-refresh');
      if (nb) nb.disabled = false;
    }
  });

  host.querySelector('#ops-srep-entity')?.addEventListener('change', e => {
    const activeCard = host.dataset.staffRepCard || 'absensi';
    const val = e.target.value || 'ALL';
    if (activeCard === 'uang_makan') host.dataset.staffMealEntity = val;
    else host.dataset.staffRepEntity = val;
    paintStaffReportResults();
  });

  bindDebouncedInput(host.querySelector('#ops-srep-search'), e => {
    host.dataset.staffRepQuery = e.target.value || '';
    paintStaffReportResults();
  }, 140);

  host.querySelector('#ops-srep-xlsx')?.addEventListener('click', async () => {
    if (!currentReportCtx) return;
    const { activeCard, periodKey, isHistoricalMonthly, historicalMonthLabel, monthlyRows, totalCols, summaryCols = [], endCols = summaryCols, discByNik = new Map(), computed, mealRep, groupedMeal } = currentReportCtx;
    if (activeCard === 'absensi') {
      if (isHistoricalMonthly) {
        const aoa = [
          ['No', 'Nama', 'NIK', 'Departemen', ...CONCLUSION_PDF_CODES, 'Keterangan', ...endCols.map(c => c.label)],
          ...(monthlyRows || []).map((r, i) => {
            const sm = computeStaffReportSummaryMetrics(r, state.settings);
            const dc = discByNik.get(compactNik(r.employee_no)) || emptyDiscCounts();
            const nc = normalizeRecapRowTwelveCodes(r);
            return [
              i + 1,
              r.employee_name,
              r.employee_no,
              r.department || '-',
              ...CONCLUSION_PDF_CODES.map(c => nc[c] || 0),
              r.keterangan || '',
              ...endCols.map(c => (c.isDisc ? (dc[c.key] || 0) : (sm[c.key] ?? 0)))
            ];
          })
        ];
        await exportSheetXlsx(`Rekap_Absensi_HRMS_${historicalMonthLabel.replace(/\s+/g, '_')}.xlsx`, 'Rekap HRMS', aoa);
        return;
      }
      const aoa = [
        ['Nama', 'NIK', ...computed.window.dayMeta.map(m => `${String(m.dayNum).padStart(2, '0')}/${String(m.monthNum).padStart(2, '0')}`), ...totalCols, ...endCols.map(c => c.label)],
        ...computed.summaries.map(r => {
          const sm = computeStaffReportSummaryMetrics(r.counts, state.settings);
          const dc = discByNik.get(compactNik(r.employee_no)) || emptyDiscCounts();
          return [
            r.employee_name,
            r.employee_no,
            ...r.days.map(d => (
              d.code === 'MENUNGGU_PERSETUJUAN'
                ? 'Menunggu Persetujuan'
                : (d.code === 'PERLU_PEMERIKSAAN_HR' ? '' : (d.code || ''))
            )),
            ...totalCols.map(c => r.counts[c] || 0),
            ...endCols.map(c => (c.isDisc ? (dc[c.key] || 0) : (sm[c.key] ?? 0)))
          ];
        })
      ];
      await exportSheetXlsx(`Report_Absensi_Staff_${periodKey}.xlsx`, 'Report Absensi', aoa);
    } else {
      const XLSX = await loadXlsx();
      const wb = XLSX.utils.book_new();
      const deptDayHdr = mealRep.window.dayMeta.map(m => `${m.dayShort} ${String(m.dayNum).padStart(2, '0')}/${String(m.monthNum).padStart(2, '0')}`);
      const perDeptAoa = [
        ['Departemen', 'No', 'Nama', 'NIK', ...deptDayHdr, 'Total Hari', 'Uang Makan (Rp)', 'Ekstra Meal OT (Rp)', 'Total Diterima (Rp)']
      ];
      for (const dept of groupedMeal.departments) {
        dept.rows.forEach((r, i) => {
          perDeptAoa.push([
            dept.department,
            i + 1,
            r.employee_name,
            r.employee_no,
            ...r.days.map(d => (d.amount || 0) + (d.ekstraMealAmount || 0)),
            r.totalEligibleDays,
            r.totalAmount,
            r.totalEkstraMealAmount || 0,
            r.totalCombinedAmount ?? r.totalAmount
          ]);
        });
        perDeptAoa.push([
          `SUBTOTAL ${dept.department}`,
          '',
          `${dept.rows.length} staff`,
          '',
          ...dept.dailyTotals.map(dt => dt.totalCombinedAmount || 0),
          dept.totalEligibleDays,
          dept.totalAmount,
          dept.totalEkstraMealAmount || 0,
          dept.totalCombinedAmount || 0
        ]);
      }
      const wsDept = XLSX.utils.aoa_to_sheet(perDeptAoa);
      XLSX.utils.book_append_sheet(wb, wsDept, 'Per Departemen');

      const rekapAoa = [
        ['Departemen', 'Jumlah Staff', 'Total Hari Layak', 'Uang Makan Reguler (Rp)', 'Ekstra Meal OT (Rp)', 'Total Diterima (Rp)'],
        ...groupedMeal.departments.map(d => [
          d.department,
          d.rows.length,
          d.totalEligibleDays,
          d.totalAmount,
          d.totalEkstraMealAmount || 0,
          d.totalCombinedAmount || 0
        ]),
        [
          'GRAND TOTAL',
          mealRep.rows.length,
          mealRep.grandTotalEligibleDays,
          mealRep.grandTotalAmount,
          mealRep.grandTotalEkstraMealAmount || 0,
          mealRep.grandTotalCombinedAmount ?? mealRep.grandTotalAmount
        ]
      ];
      const wsRekap = XLSX.utils.aoa_to_sheet(rekapAoa);
      XLSX.utils.book_append_sheet(wb, wsRekap, 'Rekap Departemen');
      XLSX.writeFile(wb, `Report_Uang_Makan_${mealRep.window.startDate}_${mealRep.window.endDate}.xlsx`);
    }
  });

  host.querySelector('#ops-srep-print-slot')?.addEventListener('click', async event => {
    if (!currentReportCtx) return;
    const {
      periodKey,
      isHistoricalMonthly,
      historicalMonthLabel,
      computed,
      mealRep,
      visibleMealDepts,
      buildAbsensiTableHtml,
      buildHistoricalAbsensiTableHtml,
      buildMealPrintSheetHtml
    } = currentReportCtx;
    const postHrmsBtn = event.target.closest('#ops-srep-post-hrms');
    if (postHrmsBtn) {
      if (postHrmsBtn.disabled) return;
      const rawCfg = (typeof ctx.getHrmsConfig === 'function' ? await Promise.resolve(ctx.getHrmsConfig()).catch(() => null) : null)
        || state.hrmsConfig
        || readStoredDemoHrmsConfig()
        || {};
      const cfg = normalizeHrmsConnectorConfig(rawCfg);
      if (!canUserPostToHrms(ctx.profile, cfg)) {
        showInlineBanner(host, 'Mode Post ke HRMS hanya aktif untuk Root Admin atau admin yang diizinkan di System Settings.', 'error');
        return;
      }
      if (!hasCompleteHrmsConnectorConfig(cfg)) {
        showInlineBanner(host, 'Lengkapi URL, Email, dan Password HRMS pada System & Settings -> Integrasi HRMS terlebih dahulu.', 'warn');
        return;
      }
      const recap = buildHrmsAttendanceRecapPostPayload(computed, periodKey);
      if (!recap.count) {
        showInlineBanner(host, 'Belum ada data rekap absensi staff pada periode ini untuk dikirim ke HRMS.', 'warn');
        return;
      }
      const { openConfirmDialog } = await import('../../app/admin-modals.js?v=20261124-hrga-workspace-22');
      const confirmed = await openConfirmDialog({
        title: 'Post Rekap Absensi ke HRMS (Cloud Relay)',
        message: `Kirim rekap absensi ${recap.bulan} ${recap.tahun} (${recap.count} karyawan staff) ke HRMS melalui Cloud Relay?`,
        confirmLabel: 'Post ke HRMS'
      });
      if (!confirmed) return;

      postHrmsBtn.disabled = true;
      const origLabel = postHrmsBtn.textContent;
      postHrmsBtn.textContent = 'Mengirim ke HRMS…';
      try {
        const res = await callHrmsCloudRelayEndpoint({
          proxyPath: 'api/hrms/post-attendance',
          action: 'post_attendance',
          webAppUrl: cfg.webAppUrl,
          payload: {
            action: 'hrms_sync_post_attendance',
            email: cfg.email,
            password: cfg.password,
            submittedBy: ctx.profile?.employeeNik || ctx.profile?.username || 'ADMIN',
            bulan: recap.bulan,
            tahun: recap.tahun,
            periodKey: recap.periodKey,
            rows: recap.rows,
            entries: recap.entries
          },
          supabaseClient: ctx?.supabase || null,
          supabaseUrl: SUPABASE_URL,
          supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
          isSupabaseConfigured,
          baseHref: new URL('../../../../', import.meta.url).href
        });
        const summary = `Post Rekap Absensi ${recap.bulan} ${recap.tahun} (${res?.appliedCount ?? recap.count} karyawan) ke HRMS berhasil.`;
        void recordWorkspaceActivity(ctx, {
          module: 'hrms',
          action: 'post_attendance',
          status: 'success',
          target_type: 'staff_attendance_report',
          target_id: recap.periodKey,
          summary,
          details: { bulan: recap.bulan, tahun: recap.tahun, sentCount: recap.count, mode: res?.mode || 'cloud_relay' }
        });
        showInlineBanner(host, summary, 'ok');
      } catch (err) {
        const msg = formatAppError(err, 'Gagal mengirim Rekap Absensi ke HRMS.');
        void recordWorkspaceActivity(ctx, {
          module: 'hrms',
          action: 'post_attendance',
          status: 'failed',
          target_type: 'staff_attendance_report',
          target_id: recap.periodKey,
          summary: `Gagal post Rekap Absensi ${recap.bulan} ${recap.tahun} ke HRMS`,
          error_message: msg
        });
        showInlineBanner(host, msg, 'error');
      } finally {
        postHrmsBtn.disabled = false;
        postHrmsBtn.textContent = origLabel;
      }
      return;
    }
    const pullHrmsBtn = event.target.closest('#ops-srep-pull-hrms');
    if (pullHrmsBtn) {
      if (pullHrmsBtn.disabled) return;
      const pk = host.dataset.staffRepPeriod || periodKey;
      const [pullYearStr, pullMonthStr] = String(pk).split('-');
      const pullYear = Number(pullYearStr) || 2026;
      const pullMonth = Number(pullMonthStr) || 1;
      const origTxt = pullHrmsBtn.textContent;
      pullHrmsBtn.disabled = true;
      pullHrmsBtn.textContent = 'Menarik HRMS…';
      try {
        const res = await pullAndSaveMonthlyRecapsFromHrms(ctx, {
          year: pullYear,
          months: [pullMonth],
          force: true
        });
        if (!res?.ok) {
          showInlineBanner(host, res?.error || 'Gagal menarik rekap absensi dari HRMS.', 'error');
        } else {
          absReportMemo.clear();
          invalidatePaWorkspaceCaches();
          await paintStaffReportResults();
          showInlineBanner(host, `Rekap HRMS ${PA_MONTH_NAMES_DISPLAY[pullMonth - 1] || pullMonth} ${pullYear} (${res.count || 0} karyawan) diperbarui.`, 'ok');
        }
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal menarik rekap absensi dari HRMS.'), 'error');
      } finally {
        if (pullHrmsBtn.isConnected) {
          pullHrmsBtn.disabled = false;
          pullHrmsBtn.textContent = origTxt;
        }
      }
      return;
    }

    if (event.target.closest('#ops-srep-conclusion-pdf')) {
      const curPeriod = host.dataset.staffRepPeriod || periodKey || getStaffPayrollPeriodKeyForDate(getLocalTodayIso(), state.settings);
      const curWin = getStaffPayrollPeriodWindow(curPeriod, state.settings);
      const curYear = Number(curPeriod.slice(0, 4)) || 2026;
      const curEntity = host.dataset.staffRepEntity || 'ALL';
      const allKnownEmps = getStaffEmployeesList(ctx, state.settings, 'ALL', true, { reportKey: 'attendance' })
        .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id'));
      const deptNames = [...new Set(allKnownEmps.map(e => String(e.department || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));

      const { modal, close: closePdfModal } = mountOpsModal({
        id: 'ops-srep-conclusion-pdf-modal',
        closeSelectors: ['#concl-pdf-close', '#concl-pdf-cancel'],
        html: `
          <section class="employee-modal-card" style="max-width:520px" role="dialog" aria-modal="true" aria-labelledby="concl-pdf-title">
            <div class="employee-modal-head">
              <div><h2 id="concl-pdf-title">Report PDF Konklusi Absensi</h2></div>
              <button type="button" class="modal-close" id="concl-pdf-close" aria-label="Tutup">&times;</button>
            </div>
            <form id="concl-pdf-form" class="ops-stack" autocomplete="off">
              <div class="ops-form-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
                <label class="ops-field"><span>Periode</span>
                  <select id="concl-pdf-mode" class="select">
                    <option value="monthly" selected>Bulanan</option>
                    <option value="yearly">Tahunan</option>
                    <option value="custom">Custom Tanggal</option>
                  </select>
                </label>
                <label class="ops-field"><span>Perusahaan</span>
                  <select id="concl-pdf-entity" class="select">
                    ${buildEntitySelectOptionsHtml(curEntity)}
                  </select>
                </label>
              </div>
              <div id="concl-pdf-slot-monthly">
                <label class="ops-field"><span>Bulan</span>
                  <input id="concl-pdf-month" type="month" class="input" value="${esc(curPeriod)}">
                </label>
              </div>
              <div id="concl-pdf-slot-yearly" class="hidden">
                <label class="ops-field"><span>Tahun</span>
                  <input id="concl-pdf-year" type="number" min="2020" max="2099" class="input" value="${curYear}">
                </label>
              </div>
              <div id="concl-pdf-slot-custom" class="hidden">
                <div class="ops-form-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
                  <label class="ops-field"><span>Dari Tanggal</span>
                    <input id="concl-pdf-from" type="date" class="input" value="${esc(curWin.startDate)}">
                  </label>
                  <label class="ops-field"><span>Sampai Tanggal</span>
                    <input id="concl-pdf-to" type="date" class="input" value="${esc(curWin.endDate)}">
                  </label>
                </div>
              </div>
              <label class="ops-field"><span>Cakupan Laporan</span>
                <select id="concl-pdf-scope" class="select">
                  <option value="all" selected>Semua Karyawan</option>
                  <option value="department">Per Departemen</option>
                  <option value="employee">Per Orang</option>
                </select>
              </label>
              <div id="concl-pdf-slot-dept" class="hidden">
                <label class="ops-field"><span>Departemen</span>
                  <select id="concl-pdf-dept" class="select">
                    <option value="ALL">Semua Departemen (${deptNames.length})</option>
                    ${deptNames.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
                  </select>
                </label>
              </div>
              <div id="concl-pdf-slot-emp" class="hidden">
                <label class="ops-field"><span>Karyawan</span>
                  <select id="concl-pdf-emp" class="select">
                    ${allKnownEmps.map(e => `<option value="${esc(e.employee_no)}">${esc(e.full_name)} (${esc(e.employee_no)}) — ${esc(e.department || '-')}</option>`).join('')}
                  </select>
                </label>
              </div>
              <div id="concl-pdf-err" class="form-error"></div>
              <div class="employee-modal-actions" style="justify-content:flex-end;gap:8px;margin-top:6px">
                <button type="button" class="btn btn-secondary" id="concl-pdf-cancel">Batal</button>
                <button type="submit" class="btn btn-primary" id="concl-pdf-submit">Buat Report PDF</button>
              </div>
            </form>
          </section>
        `
      });

      const modeSel = modal.querySelector('#concl-pdf-mode');
      const scopeSel = modal.querySelector('#concl-pdf-scope');
      const toggleModeSlots = () => {
        const m = modeSel?.value || 'monthly';
        modal.querySelector('#concl-pdf-slot-monthly')?.classList.toggle('hidden', m !== 'monthly');
        modal.querySelector('#concl-pdf-slot-yearly')?.classList.toggle('hidden', m !== 'yearly');
        modal.querySelector('#concl-pdf-slot-custom')?.classList.toggle('hidden', m !== 'custom');
      };
      const toggleScopeSlots = () => {
        const sc = scopeSel?.value || 'all';
        modal.querySelector('#concl-pdf-slot-dept')?.classList.toggle('hidden', sc !== 'department');
        modal.querySelector('#concl-pdf-slot-emp')?.classList.toggle('hidden', sc !== 'employee');
      };
      modeSel?.addEventListener('change', toggleModeSlots);
      scopeSel?.addEventListener('change', toggleScopeSlots);

      modal.querySelector('#concl-pdf-form')?.addEventListener('submit', async ev => {
        ev.preventDefault();
        const errBox = modal.querySelector('#concl-pdf-err');
        const submitBtn = modal.querySelector('#concl-pdf-submit');
        if (errBox) errBox.textContent = '';

        const pMode = modeSel?.value || 'monthly';
        const pEntity = modal.querySelector('#concl-pdf-entity')?.value || 'ALL';
        const pScope = scopeSel?.value || 'all';
        const pScopeVal = pScope === 'department'
          ? (modal.querySelector('#concl-pdf-dept')?.value || 'ALL')
          : (pScope === 'employee' ? (modal.querySelector('#concl-pdf-emp')?.value || '') : '');

        let pStart = '';
        let pEnd = '';
        let pKey = '';
        let pYear = curYear;
        let pLabel = '';

        if (pMode === 'monthly') {
          pKey = modal.querySelector('#concl-pdf-month')?.value || curPeriod;
          if (!/^\d{4}-\d{2}$/.test(pKey)) {
            if (errBox) errBox.textContent = 'Pilih bulan terlebih dahulu.';
            return;
          }
          const w = getStaffPayrollPeriodWindow(pKey, state.settings);
          pYear = Number(pKey.slice(0, 4));
          const pMo = Number(pKey.slice(5, 7));
          pStart = w.startDate;
          pEnd = w.endDate;
          const isHistM = pYear < 2026 || (pYear === 2026 && pMo <= 11);
          pLabel = isHistM
            ? `${PA_MONTH_NAMES_DISPLAY[pMo - 1] || pMo} ${pYear}`
            : `${PA_MONTH_NAMES_DISPLAY[pMo - 1] || pMo} ${pYear} (${formatDmyDash(pStart)} s/d ${formatDmyDash(pEnd)})`;
        } else if (pMode === 'yearly') {
          pYear = Number(modal.querySelector('#concl-pdf-year')?.value || curYear);
          if (!Number.isFinite(pYear) || pYear < 2020 || pYear > 2099) {
            if (errBox) errBox.textContent = 'Masukkan tahun yang valid.';
            return;
          }
          pStart = `${pYear}-01-01`;
          pEnd = `${pYear + 1}-01-05`;
          pLabel = `Tahun ${pYear}`;
        } else {
          pStart = modal.querySelector('#concl-pdf-from')?.value || '';
          pEnd = modal.querySelector('#concl-pdf-to')?.value || '';
          if (!pStart || !pEnd || pEnd < pStart) {
            if (errBox) errBox.textContent = 'Tanggal akhir harus sama atau setelah tanggal awal.';
            return;
          }
          pYear = Number(pStart.slice(0, 4));
          pLabel = `${formatDmyDash(pStart)} s/d ${formatDmyDash(pEnd)}`;
        }

        if (pScope === 'employee' && !pScopeVal) {
          if (errBox) errBox.textContent = 'Pilih karyawan terlebih dahulu.';
          return;
        }

        const prevTxt = submitBtn?.textContent || 'Buat Report PDF';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Menyusun PDF…';
        }
        try {
          const yearsSet = new Set();
          for (let y = Number(pStart.slice(0, 4)); y <= Number(pEnd.slice(0, 4)); y++) {
            yearsSet.add(y);
          }
          const recapsPerYear = await Promise.all([...yearsSet].map(async yr => {
            let list = await loadMonthlyAttendanceRecaps(ctx, { year: yr });
            if (!list.length && !ctx.isDemoMode) {
              const pulled = await pullAndSaveMonthlyRecapsFromHrms(ctx, { year: yr }).catch(() => null);
              if (pulled?.ok && pulled.rows?.length) {
                list = await loadMonthlyAttendanceRecaps(ctx, { year: yr, force: true });
              }
            }
            return list;
          }));
          const allRecapsCombined = recapsPerYear.flat();
          const recapMonthsSet = new Set(allRecapsCombined.map(r => `${r.year}-${String(r.month).padStart(2, '0')}`));

          const periodKeysToCheck = pMode === 'monthly'
            ? [pKey]
            : (pMode === 'yearly'
                ? Array.from({ length: 12 }, (_, idx) => `${pYear}-${String(idx + 1).padStart(2, '0')}`)
                : listMonthKeysBetween(pStart, pEnd));
          const dailyWindowsToFetch = [];
          for (const mk of periodKeysToCheck) {
            const yrN = Number(mk.slice(0, 4));
            const moN = Number(mk.slice(5, 7));
            const isPre = yrN < 2026 || (yrN === 2026 && moN <= 11);
            if (!isPre || !recapMonthsSet.has(mk)) {
              const w = getStaffPayrollPeriodWindow(mk, state.settings);
              if (pMode !== 'custom' || summarizeOverlapDays(w.startDate, w.endDate, pStart, pEnd) > 0) {
                dailyWindowsToFetch.push({ mk, win: w });
              }
            }
          }

          const dailyComputedWindows = [];
          if (dailyWindowsToFetch.length) {
            if (useLiveRpc) {
              const minDailyStart = dailyWindowsToFetch[0].win.startDate;
              const maxDailyEnd = dailyWindowsToFetch[dailyWindowsToFetch.length - 1].win.endDate;
              const [rpcPayloads, reholzRes] = await Promise.all([
                Promise.all(dailyWindowsToFetch.map(({ win: w }) =>
                  callStaffComputedRpc(ctx.supabase, {
                    startDate: w.startDate,
                    endDate: w.endDate,
                    entity: pEntity,
                    mode: 'report'
                  }).catch(() => null)
                )),
                state?.settings?.reholz?.enabled !== false && (!pEntity || pEntity === 'ALL' || pEntity === 'REHOLZ')
                  ? enrichOpsStateWithReholzLive(state, ctx, { startDate: minDailyStart, endDate: maxDailyEnd }).catch(() => ({ ok: false, events: [] }))
                  : Promise.resolve({ ok: false, events: [] })
              ]);
              for (const payload of rpcPayloads) {
                if (payload && Array.isArray(payload.summaries)) {
                  const cloned = {
                    ...payload,
                    summaries: payload.summaries.map(s => ({ ...s, days: Array.isArray(s.days) ? s.days.map(d => ({ ...d })) : [], counts: { ...(s.counts || {}) } }))
                  };
                  if (reholzRes?.events?.length) {
                    overlayReholzLiveOntoComputed(cloned, reholzRes.events, state.settings);
                  }
                  dailyComputedWindows.push(cloned);
                }
              }
            } else {
              if (!ctx.isDemoMode && (!isOpsDomainLoaded('attendance') || !state?._rawEventsIncluded)) {
                state = await loadOpsState(ctx, false, { domain: 'attendance', includeRawEvents: true });
              }
              if (!ctx.isDemoMode && !(state.rawEvents || []).length) {
                await loadRawEventsOnDemand(ctx, { state, startDate: pStart, endDate: pEnd, attachToState: true });
              }
              for (const { mk } of dailyWindowsToFetch) {
                dailyComputedWindows.push(processStaffAttendancePeriod({
                  periodKey: mk,
                  employees: getStaffEmployeesList(ctx, state.settings, pEntity, true, { reportKey: 'attendance' }),
                  rawEvents: state.rawEvents,
                  calendarDays: state.calendarDays,
                  holidaySchedules: state.conditionalHolidays,
                  leaveBalances: state.cutiBalances,
                  existingReviews: state.staffReviews,
                  mealOverrides: state.staffMealOverrides || [],
                  settings: state.settings
                }));
              }
            }
          }

          const dataset = buildConclusionReportDataset({
            periodMode: pMode,
            startDate: pStart,
            endDate: pEnd,
            periodKey: pKey,
            year: pYear,
            scopeType: pScope,
            scopeValue: pScopeVal,
            entityFilter: pEntity,
            monthlyRecaps: allRecapsCombined,
            dailyComputedWindows,
            employees: getAllKnownEmployees(ctx),
            settings: state.settings
          });

          const { openDomPrintPreview, renderTwoSignatoriesHtml } = await loadDriverReportsModule();
          const stfSig = state.settings.driver.signatories.staffReport || state.settings.driver.signatories.summary;
          const loc = state.settings.driver.reportLocationLabel || 'PASURUAN';
          const signDateLabel = pEnd ? formatDmyDash(pEnd) : pLabel;
          const pagesHtml = buildConclusionReportPdfHtml({
            dataset,
            periodLabel: pLabel,
            settings: state.settings,
            signatoriesHtml: renderTwoSignatoriesHtml(stfSig, loc, signDateLabel)
          });
          closePdfModal();
          openDomPrintPreview({
            title: `Daily Attendance Conclusion — ${pLabel}`,
            pagesHtml,
            landscape: true
          });
        } catch (err) {
          if (errBox) errBox.textContent = formatAppError(err, 'Gagal menyusun Report PDF.');
        } finally {
          if (submitBtn && submitBtn.isConnected) {
            submitBtn.disabled = false;
            submitBtn.textContent = prevTxt;
          }
        }
      });
      return;
    }

    if (event.target.closest('#ops-srep-print')) {
      const { openDomPrintPreview, renderTwoSignatoriesHtml } = await loadDriverReportsModule();
      const stfSig = state.settings.driver.signatories.staffReport || state.settings.driver.signatories.summary;
      const loc = state.settings.driver.reportLocationLabel || 'PASURUAN';
      if (isHistoricalMonthly) {
        const sheetHtml = `
          <div class="stf-pdf-sheet pkwt-print-sheet">
            <div class="drv-pdf-header">
              <div>PT. MITRA BINAMANDIRI MAKMUR</div>
              <div>REKAP ABSENSI BULANAN STAFF (HRMS)</div>
              <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${esc(historicalMonthLabel)}</div>
            </div>
            ${buildHistoricalAbsensiTableHtml({ forPrint: true })}
            <div class="stf-print-legend">${legendHtml}</div>
            ${renderTwoSignatoriesHtml(stfSig, loc, historicalMonthLabel)}
          </div>
        `;
        openDomPrintPreview({
          title: `Rekap Absensi Staff HRMS — ${historicalMonthLabel}`,
          pagesHtml: sheetHtml,
          landscape: true
        });
        return;
      }
      const sheetHtml = `
        <div class="stf-pdf-sheet pkwt-print-sheet">
          <div class="drv-pdf-header">
            <div>PT. MITRA BINAMANDIRI MAKMUR</div>
            <div>REPORT ABSENSI STAFF</div>
            <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${esc(formatDmyDash(computed.window.startDate))} s/d ${esc(formatDmyDash(computed.window.endDate))}</div>
          </div>
          ${buildAbsensiTableHtml({ forPrint: true })}
          <div class="stf-print-legend">${legendHtml}</div>
          ${renderTwoSignatoriesHtml(stfSig, loc, formatDmyDash(computed.window.endDate))}
        </div>
      `;
      openDomPrintPreview({
        title: `Report Absensi Staff — ${periodKey}`,
        pagesHtml: sheetHtml,
        landscape: true
      });
    } else if (event.target.closest('#ops-srep-print-dept')) {
      if (!visibleMealDepts.length) {
        showInlineBanner(host, 'Tidak ada data departemen untuk dicetak.', 'warn');
        return;
      }
      const { openDomPrintPreview } = await loadDriverReportsModule();
      const pagesHtml = (await Promise.all(visibleMealDepts.map(dept => buildMealPrintSheetHtml({ deptObj: dept })))).join('');
      openDomPrintPreview({
        title: `Report Uang Makan Per Departemen — ${formatDmyDash(mealRep.window.startDate)} s/d ${formatDmyDash(mealRep.window.endDate)}`,
        pagesHtml,
        landscape: true
      });
    } else if (event.target.closest('#ops-srep-print-global')) {
      const { openDomPrintPreview } = await loadDriverReportsModule();
      openDomPrintPreview({
        title: `Report Uang Makan Staff (Global) — ${formatDmyDash(mealRep.window.startDate)} s/d ${formatDmyDash(mealRep.window.endDate)}`,
        pagesHtml: await buildMealPrintSheetHtml({ deptObj: null }),
        landscape: true
      });
    }
  });

  host.querySelector('#ops-srep-results')?.addEventListener('click', async event => {
    const deptBtn = event.target.closest('.ops-meal-print-one-dept');
    if (!deptBtn || !currentReportCtx) return;
    const { mealRep, groupedMeal, buildMealPrintSheetHtml } = currentReportCtx;
    const deptName = deptBtn.dataset.dept;
    const deptObj = groupedMeal.departments.find(d => d.department === deptName);
    if (!deptObj) return;
    const { openDomPrintPreview } = await loadDriverReportsModule();
    openDomPrintPreview({
      title: `Report Uang Makan ${deptObj.department} — ${formatDmyDash(mealRep.window.startDate)} s/d ${formatDmyDash(mealRep.window.endDate)}`,
      pagesHtml: await buildMealPrintSheetHtml({ deptObj }),
      landscape: true
    });
  });
}

export async function renderHolidayDutyReportView(host, ctx) {
  const todayIso = getLocalTodayIso();
  const state = await loadOpsState(ctx, false, { domain: 'settings' });
  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
  const periodKey = host.dataset.hdPeriod || getStaffPayrollPeriodKeyForDate(todayIso, state.settings);
  host.dataset.hdPeriod = periodKey;
  const win = getStaffPayrollPeriodWindow(periodKey, state.settings);

  host.innerHTML = `
    <div class="ops-stack">
      <div class="card ops-card">
        <div class="ops-head">
          <div>
            <h2>Holiday Duty</h2>
          </div>
          <div class="ops-actions">
            <div class="ops-period-stepper">
              <button type="button" class="btn btn-sm btn-secondary" id="ops-hd-prev">&lt; Prev</button>
              <input id="ops-hd-period" type="month" class="input" value="${esc(periodKey)}" aria-label="Pilih periode Holiday Duty">
              <button type="button" class="btn btn-sm btn-secondary" id="ops-hd-next">Next &gt;</button>
            </div>
            <button type="button" class="btn btn-secondary" id="ops-hd-refresh">↻ Refresh</button>
          </div>
        </div>
        <div class="empty-state" style="padding:28px 18px;border:1px dashed var(--line);border-radius:12px;margin-top:12px;text-align:center">
          <div style="font-size:15px;font-weight:700;color:var(--ink);margin-bottom:6px">Holiday Duty Report — Placeholder</div>
          <div class="subtle">Periode aktif: ${esc(formatDmyDash(win.startDate))} s/d ${esc(formatDmyDash(win.endDate))}</div>
        </div>
      </div>
    </div>
  `;

  host.querySelector('#ops-hd-period')?.addEventListener('change', e => {
    host.dataset.hdPeriod = e.target.value || getStaffPayrollPeriodKeyForDate(todayIso, state.settings);
    renderHolidayDutyReportView(host, ctx);
  });
  host.querySelector('#ops-hd-prev')?.addEventListener('click', () => {
    host.dataset.hdPeriod = shiftMonthKey(periodKey, -1);
    renderHolidayDutyReportView(host, ctx);
  });
  host.querySelector('#ops-hd-next')?.addEventListener('click', () => {
    host.dataset.hdPeriod = shiftMonthKey(periodKey, 1);
    renderHolidayDutyReportView(host, ctx);
  });
  host.querySelector('#ops-hd-refresh')?.addEventListener('click', async () => {
    invalidateOpsDomain(['settings', 'attendance']);
    await renderHolidayDutyReportView(host, ctx);
  });
}
