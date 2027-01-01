// Core Shared Operational State Adapter, Domain Bundle Loader, RPC Hydration, and Helper Utilities
import {
  DEFAULT_OPS_SETTINGS,
  DEFAULT_CANONICAL_SLOCS,
  DEFAULT_WEEKDAY_OVERTIME_TARIFF,
  DEFAULT_HOLIDAY_OVERTIME_TARIFF,
  STAFF_ATTENDANCE_CODE_ORDER,
  DEFAULT_STAFF_CODEBOOK,
  DEFAULT_PA_RUBRIC_CONFIG,
  normalizeOpsSettings,
  normalizePaSettings,
  calculateEkstraMeal,
  calculateEkstraMealUnits,
  buildAttendanceCodeAliasLookup
} from '../../features/attendance/ops-settings-logic.js?v=20261124-hrga-workspace-22';
import {
  compactNik,
  normKey,
  consolidateCrossSourceEvents,
  shiftMonthKey,
  getStaffPayrollPeriodWindow,
  getStaffPayrollPeriodKeyForDate,
  isEmployeeExcludedFromAttendance,
  isEmployeeExcludedFromMeal,
  isEmployeeExcludedFromReport,
  normalizeLeaveDbStatus,
  normalizeUuidOrNull,
  reconcileAnnualLeaveRecords,
  processStaffAttendancePeriod,
  computeStaffDayOvertimeHours,
  evaluateStaffArrivalStatus,
  evaluateStaffDepartureStatus,
  resolveStaffDayMealEligibility,
  resolveStaffWorkSchedule,
  countPendingStaffForSelectedDate,
  scoreAttendanceRecordCompleteness,
  normalizeStaffAttendanceCode
} from '../../features/attendance/attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  fetchReholzLiveAttendanceBundle,
  mergeAttendanceEventLists,
  invalidateReholzSyncCache
} from '../../features/attendance/reholz-sync.js?v=20261124-hrga-workspace-22';
import {
  normalizeCompanyEntity,
  getLocalTodayIso,
  getLocalCurrentMonthKey,
  getCurrentDriverHalfPeriod,
  isEmployeeActive
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import {
  fetchPortalSettingCached,
  savePortalSettingsBatch
} from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  cacheGet,
  swrCacheGet,
  cacheSet,
  cacheSetMany,
  cacheGetMany,
  cacheDelete,
  cacheDeleteMany,
  cacheDeleteByPrefix,
  stableHashString,
  broadcastCacheInvalidation,
  subscribeCacheInvalidation,
  OPS_WATERMARK_DOMAINS,
  OPS_PERIOD_MANIFEST_IDB_KEY,
  makePeriodRevisionKey,
  normalizePeriodManifest,
  extractPeriodManifestFromWatermarks,
  diffPeriodManifest,
  isPeriodColdCandidate,
  computeDomainWatermarkSig,
  diffOpsWatermarks,
  createSwrResourceStore,
  createDebouncedIdbWriter
} from '../../core/data-store.js?v=20261124-hrga-workspace-22';
import {
  HRMS_CONNECTOR_SETTINGS_KEY,
  DEMO_HRMS_CONNECTOR_KEY,
  normalizeHrmsConnectorConfig,
  callHrmsCloudRelayEndpoint
} from '../../features/attendance/hrms-sync-logic.js?v=20261124-hrga-workspace-22';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from '../../core/config.js?v=20261124-hrga-workspace-22';
import { isConfigured as isSupabaseConfigured } from '../../core/supabase.js?v=20261124-hrga-workspace-22';
import {
  PA_EVALUATOR_MAPPINGS_KEY,
  DEMO_PA_EVALUATOR_MAPPINGS_KEY,
  PA_MONTH_NAMES_ID,
  normalizeMonthlyRecapList,
  normalizePaEvaluatorMappings,
  buildPaRecordSummary,
  resolvePaCutoffDate
} from '../../features/pa/pa-logic.js?v=20261124-hrga-workspace-22';
import {
  loadOutboxQueue,
  enqueueOutboxMutation,
  flushOutboxQueue,
  startOutboxAutoFlush,
  applyPendingOutboxOverlaysToState,
  applyOutboxToStaffComputed,
  applyOutboxToStaffMeal,
  getOutboxConflictsSync,
  getOutboxConflict,
  dismissOutboxConflict,
  resolveOutboxConflictOverwrite,
  isOutboxNetworkError
} from '../../core/outbox.js?v=20261124-hrga-workspace-22';
import {
  applyRowDeltasToList,
  recomputeStaffSummaryMetrics
} from '../../core/delta-sync.js?v=20261124-hrga-workspace-22';

// Heavy domain chunks (~251 KB combined) lazy-loaded only when their views or actions are opened
let _seedModP = null;
let _drvLogicModP = null;
let _drvRepModP = null;
let _stkLogicModP = null;
let _cachedSeedEmployees = [];

export const loadOpsSeedModule = () => (_seedModP ??= import('../../features/attendance/ops-seed-data.js?v=20261124-hrga-workspace-22'));
export const loadDriverLogicModule = () => (_drvLogicModP ??= import('../../features/fleet/driver-logic.js?v=20261124-hrga-workspace-22'));
export const loadDriverReportsModule = () => (_drvRepModP ??= import('../../features/fleet/driver-reports.js?v=20261124-hrga-workspace-22'));
export const loadStationeryLogicModule = () => (_stkLogicModP ??= import('../../features/stationery/stationery-logic.js?v=20261124-hrga-workspace-22'));

export function getCachedSeedEmployees() {
  return _cachedSeedEmployees;
}

export function setCachedSeedEmployees(rows = []) {
  if (Array.isArray(rows)) _cachedSeedEmployees = rows;
}

export function isEligibleDriverCheck(emp = {}, settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const pos = normKey(emp?.position || '');
  const kw = normKey(cfg.requiredPositionKeyword || 'SOPIR');
  if (!pos.includes(kw) && !pos.includes('DRIVER')) return false;
  const name = normKey(emp?.full_name || emp?.driver_name || '');
  const excluded = (cfg.excludedDriverNames || ['SIKUS']).map(x => normKey(x)).filter(Boolean);
  return !excluded.some(ex => name === ex || name.split(/\s+/).includes(ex));
}

export function buildFallbackStationeryDepts(rawDepts = [], canonicalSlocs = DEFAULT_CANONICAL_SLOCS) {
  const norm = v => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const byName = new Map();
  if (Array.isArray(rawDepts)) {
    rawDepts.forEach((d, idx) => {
      const name = norm(typeof d === 'string' ? d : d?.name);
      if (!name) return;
      const code = /^\d{3}$/.test(String(d?.dept_code || '').trim())
        ? String(d.dept_code).trim()
        : String(101 + idx).padStart(3, '0');
      byName.set(name, { id: d?.id || `dept-${code}`, dept_code: code, name });
    });
  }
  const sourceNames = Array.isArray(canonicalSlocs) && canonicalSlocs.length
    ? canonicalSlocs.map(norm).filter(Boolean)
    : [...DEFAULT_CANONICAL_SLOCS];
  let maxCode = 100;
  for (const d of byName.values()) {
    const num = Number(String(d.dept_code || '').replace(/\D/g, ''));
    if (num > maxCode) maxCode = num;
  }
  for (const name of sourceNames) {
    if (!byName.has(name)) {
      maxCode = Math.min(999, maxCode + 1);
      const nextCode = String(maxCode).padStart(3, '0');
      byName.set(name, { id: `dept-${nextCode}`, dept_code: nextCode, name });
    }
  }
  return [...byName.values()];
}

export const DEMO_OPS_STORAGE_KEY = 'hrga_demo_ops_v3';
export const OPS_SETTINGS_KEY = 'hrga_ops_settings_v1';
export const DRIVER_ADJUSTMENTS_KEY = 'hrga_driver_adjustments_v1';
export const DRIVER_CHECKSHEET_OVERRIDES_KEY = 'hrga_driver_checksheet_overrides_v1';
export const DRIVER_CHECKSHEET_OVERRIDES_PREFIX = 'hrga_driver_checksheet_overrides_v1::';
export const STATIONERY_PLAN_MANUAL_KEY = 'hrga_atk_purchase_plan_manual_v1';
export const STATIONERY_PR_DRAFTS_KEY = 'hrga_atk_pr_drafts_v1';
export const STATIONERY_STOCK_DRAFTS_KEY = 'hrga_atk_stock_drafts_v1';
export const STATIONERY_DEPTS_KEY = 'hrga_atk_departments_v1';
export const STATIONERY_MATERIAL_META_KEY = 'hrga_atk_material_meta_v1';
export const STAFF_MONTHLY_RECAPS_KEY = 'hrga_staff_monthly_recaps_v1';
export const PA_RECORDS_SETTINGS_KEY = 'hrga_pa_records_v1';
export { PA_EVALUATOR_MAPPINGS_KEY, DEMO_PA_EVALUATOR_MAPPINGS_KEY, normalizeOpsSettings };
export const ATK_STOCK_CLEANUP_KEY = 'hrga_atk_stock_reset_v22';
export const OPS_STATE_IDB_KEY = 'ops_state_snapshot';
export const OPS_PART_PREFIX = 'ops_part::';
export const OPS_WATERMARKS_IDB_KEY = 'ops_watermarks_v1';
export const OPS_WARM_HINT_KEY = 'hrga_ops_warm_v1';
export const OPS_STATE_TTL_MS = 120000;
export const OPS_STATE_IDB_MAX_AGE_MS = 15 * 60 * 1000;
const OPS_WATERMARK_MIN_TTL_MS = 15000;

export function markOpsWarmHint(active = true) {
  try {
    if (active) localStorage.setItem(OPS_WARM_HINT_KEY, '1');
    else localStorage.removeItem(OPS_WARM_HINT_KEY);
  } catch {}
}

export function hasLocalOpsWarmHint() {
  try {
    return localStorage.getItem(OPS_WARM_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function readStoredDemoHrmsConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_HRMS_CONNECTOR_KEY) || 'null');
    return normalizeHrmsConnectorConfig(raw || {});
  } catch {
    return normalizeHrmsConnectorConfig({});
  }
}

export function writeStoredDemoHrmsConfig(cfg = {}) {
  const norm = normalizeHrmsConnectorConfig(cfg);
  try {
    localStorage.setItem(DEMO_HRMS_CONNECTOR_KEY, JSON.stringify(norm));
    if (norm.webAppUrl) localStorage.setItem('hrga_hrms_webapp_url_v1', norm.webAppUrl);
  } catch {}
  return norm;
}

export const OPS_ALL_DOMAINS = ['settings', 'attendance', 'driver', 'vehicle', 'stationery'];

export function normalizeOpsDomainKey(domain = 'all') {
  const key = String(domain || 'all').trim().toLowerCase();
  if (['attendance', 'attendance_upload', 'driver', 'driver_schedule', 'vehicle', 'stationery', 'settings'].includes(key)) {
    return key;
  }
  return 'all';
}

export function expandOpsDomainTargets(domain = 'all') {
  const key = normalizeOpsDomainKey(domain);
  if (key === 'all') return [...OPS_ALL_DOMAINS, 'attendance_upload', 'driver_schedule'];
  if (key === 'settings') return ['settings'];
  if (key === 'attendance') return ['settings', 'attendance', 'attendance_upload'];
  if (key === 'driver') return ['settings', 'driver', 'driver_schedule'];
  return ['settings', key];
}

export function isMissingOpsRpcError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || code === '404' || msg.includes('could not find the function') || msg.includes('does not exist');
}

export function resolveOpsCutoffIso(daysBack = 180) {
  const d = new Date();
  d.setDate(d.getDate() - Math.max(7, Number(daysBack) || 180));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

let opsStateCache = null;
let opsStateCacheAt = 0;
let opsStateCacheMode = '';
let opsStateLoadedDomains = new Set();
const opsStateInflight = new Map();
let opsStateRevalidatePromise = null;
const opsStateIdbWriter = createDebouncedIdbWriter(350);
let opsDataRevision = 0;
let opsStateMutationEpoch = 0;

let opsWatermarksCache = null;
let opsWatermarksAt = 0;
let opsWatermarksInflight = null;
let opsPeriodManifestCache = null;
let opsPeriodManifestAt = 0;
let opsPeriodManifestInflight = null;
let opsSettingsSigMemoKey = null;
let opsSettingsSigMemoVal = '';
let opsCalcSettingsSigMemoKey = null;
let opsCalcSettingsSigMemoVal = '';

export function getOpsStateCache() {
  return opsStateCache;
}

export function getCachedOpsSettings() {
  return opsStateCache?.settings || DEFAULT_OPS_SETTINGS;
}

export function getSettingsSig(settings = null) {
  const target = settings || getCachedOpsSettings();
  if (target === opsSettingsSigMemoKey && opsSettingsSigMemoVal) {
    return opsSettingsSigMemoVal;
  }
  const sig = stableHashString(target || {});
  opsSettingsSigMemoKey = target;
  opsSettingsSigMemoVal = sig;
  return sig;
}

export function splitDriverChecksheetOverridesByMonth(overrides = {}) {
  const byMonth = new Map();
  if (!overrides || typeof overrides !== 'object') return byMonth;
  for (const [nik, dateMap] of Object.entries(overrides)) {
    if (!nik || !dateMap || typeof dateMap !== 'object') continue;
    for (const [dateKey, slotObj] of Object.entries(dateMap)) {
      if (!dateKey || !slotObj || typeof slotObj !== 'object' || !Object.keys(slotObj).length) continue;
      const m = String(dateKey).slice(0, 7);
      const monthKey = /^\d{4}-\d{2}$/.test(m) ? m : 'undated';
      let bucket = byMonth.get(monthKey);
      if (!bucket) {
        bucket = {};
        byMonth.set(monthKey, bucket);
      }
      if (!bucket[nik]) bucket[nik] = {};
      bucket[nik][dateKey] = slotObj;
    }
  }
  return byMonth;
}

export function mergeDriverChecksheetOverrideMaps(...maps) {
  const out = {};
  for (const src of maps) {
    if (!src || typeof src !== 'object') continue;
    for (const [nik, dateMap] of Object.entries(src)) {
      if (!nik || !dateMap || typeof dateMap !== 'object') continue;
      if (!out[nik]) out[nik] = {};
      for (const [dateKey, slotObj] of Object.entries(dateMap)) {
        if (!dateKey || !slotObj || typeof slotObj !== 'object') continue;
        if (Object.keys(slotObj).length) {
          out[nik][dateKey] = { ...(out[nik][dateKey] || {}), ...slotObj };
        }
      }
    }
  }
  return out;
}

export function getStaffCalcSettingsSig(settings = null) {
  const norm = normalizeOpsSettings(settings || getCachedOpsSettings() || {});
  return stableHashString({
    attendance: norm.attendance,
    cuti: norm.cuti,
    reholz: {
      enabled: norm.reholz?.enabled !== false
    }
  });
}

export function getDriverCalcSettingsSig(settings = null) {
  const norm = normalizeOpsSettings(settings || getCachedOpsSettings() || {});
  const drv = norm.driver || {};
  return stableHashString({
    attendanceDriverExempt: norm.attendance?.exemptDriverLateFlag,
    attendanceCutoff: { start: norm.attendance?.cutoffStartDay, end: norm.attendance?.cutoffEndDay },
    requiredPositionKeyword: drv.requiredPositionKeyword,
    excludedDriverNames: drv.excludedDriverNames,
    defaultMonthlyWage: drv.defaultMonthlyWage,
    workingDayDivisor: drv.workingDayDivisor,
    defaultDailyWage: drv.defaultDailyWage,
    normalWorkHours: drv.normalWorkHours,
    weekdayNormalHours: drv.weekdayNormalHours,
    saturdayNormalHours: drv.saturdayNormalHours,
    normalFloorUnitHours: drv.normalFloorUnitHours,
    overtimeRoundStepHours: drv.overtimeRoundStepHours,
    overtimeDeptRoundStepHours: drv.overtimeDeptRoundStepHours,
    overtimeDeptRoundingMode: drv.overtimeDeptRoundingMode,
    overtimeDeptConserveTotal: drv.overtimeDeptConserveTotal,
    overtimeBreakThresholdHours: drv.overtimeBreakThresholdHours,
    overtimeBreakDeductionHours: drv.overtimeBreakDeductionHours,
    bpjsDefaultAmount: drv.bpjsDefaultAmount,
    bpjsPeriodRule: drv.bpjsPeriodRule,
    claimDailyBase: drv.claimDailyBase,
    claimHoursDivisor: drv.claimHoursDivisor,
    bkkFeeRate: drv.bkkFeeRate,
    pphFeeRate: drv.pphFeeRate,
    extraWeekdayHalfHourIncrement: drv.extraWeekdayHalfHourIncrement,
    extraHolidayHalfHourIncrement: drv.extraHolidayHalfHourIncrement,
    driverMealEnabled: drv.driverMealEnabled,
    driverMealAmount: drv.driverMealAmount,
    driverMealExcludeHolidays: drv.driverMealExcludeHolidays,
    driverMealExcludeSaturday: drv.driverMealExcludeSaturday,
    driverMealAllowSinglePunch: drv.driverMealAllowSinglePunch,
    driverEkstraMealEnabled: drv.driverEkstraMealEnabled,
    plottingOptions: drv.plottingOptions,
    sections: drv.sections,
    checksheetCodes: drv.checksheetCodes,
    weekdayOvertimeTariff: drv.weekdayOvertimeTariff,
    holidayOvertimeTariff: drv.holidayOvertimeTariff
  });
}

export function getPaCalcSettingsSig(settings = null) {
  const norm = normalizeOpsSettings(settings || getCachedOpsSettings() || {});
  return stableHashString({
    pa: norm.pa,
    reportTotals: {
      includeHInReportTotals: norm.attendance?.includeHInReportTotals,
      staffReportTotalColumns: norm.attendance?.staffReportTotalColumns,
      reportPotMultiplier: norm.attendance?.reportPotMultiplier,
      reportPotPgMultiplier: norm.attendance?.reportPotPgMultiplier,
      reportExclusions: norm.attendance?.reportExclusions?.attendance || []
    }
  });
}

export function getStationeryCalcSettingsSig(settings = null) {
  const norm = normalizeOpsSettings(settings || getCachedOpsSettings() || {});
  const { prConfig: _omitPr, ...calcStk } = norm.stationery || {};
  return stableHashString(calcStk);
}

export function getCalcSettingsSig(settings = null) {
  const target = settings || getCachedOpsSettings();
  if (target === opsCalcSettingsSigMemoKey && opsCalcSettingsSigMemoVal) {
    return opsCalcSettingsSigMemoVal;
  }
  const sig = stableHashString({
    staff: getStaffCalcSettingsSig(target),
    driver: getDriverCalcSettingsSig(target),
    pa: getPaCalcSettingsSig(target),
    stationery: getStationeryCalcSettingsSig(target)
  });
  opsCalcSettingsSigMemoKey = target;
  opsCalcSettingsSigMemoVal = sig;
  return sig;
}

export function getLastOpsWatermarks() {
  return opsWatermarksCache;
}

export function getLastOpsPeriodManifest() {
  return opsPeriodManifestCache;
}

export function getPeriodManifestEntry(domain = '', periodKey = 'global', manifest = opsPeriodManifestCache) {
  const revs = manifest?.revisions || opsPeriodManifestCache?.revisions || null;
  if (!revs || typeof revs !== 'object') return null;
  return revs[makePeriodRevisionKey(domain, periodKey)] || null;
}

export function getDomainPeriodRev(domain = '', periodKey = 'global', manifest = opsPeriodManifestCache) {
  const targetManifest = manifest || opsPeriodManifestCache;
  const entry = getPeriodManifestEntry(domain, periodKey, targetManifest);
  const globalEntry = getPeriodManifestEntry(domain, 'global', targetManifest);
  if (entry || globalEntry) {
    const eRev = entry ? `${entry.rev}:${entry.is_posted ? 1 : 0}:${entry.updated_at || ''}` : '0';
    const gRev = globalEntry ? `${globalEntry.rev}:${globalEntry.updated_at || ''}` : '0';
    return `m:${eRev}|g:${gRev}`;
  }
  return '';
}

export function isDomainPeriodCold(domain = '', periodKey = '', manifest = opsPeriodManifestCache) {
  return isPeriodColdCandidate(periodKey, {
    todayIso: getLocalTodayIso(),
    manifestEntry: getPeriodManifestEntry(domain, periodKey, manifest)
  });
}

export function getDomainWatermarkSig(domain = 'settings', wm = opsWatermarksCache) {
  const target = wm || opsWatermarksCache;
  if (!target || typeof target !== 'object') return '';
  const selectors = OPS_WATERMARK_DOMAINS[domain];
  return selectors ? computeDomainWatermarkSig(target, selectors) : '';
}

export async function fetchOpsWatermarks(sb, { force = false, timeoutMs = 8000 } = {}) {
  if (!sb || typeof sb.rpc !== 'function') return opsWatermarksCache;
  if (!force && opsWatermarksCache && (Date.now() - opsWatermarksAt) < OPS_WATERMARK_MIN_TTL_MS) {
    return opsWatermarksCache;
  }
  if (!force && opsWatermarksInflight) return opsWatermarksInflight;
  opsWatermarksInflight = (async () => {
    try {
      const res = await safeRpcCall(sb, 'get_ops_watermarks_rpc', {}, { timeoutMs });
      if (!res?.error && res?.data && typeof res.data === 'object') {
        opsWatermarksCache = res.data;
        opsWatermarksAt = Date.now();
        cacheSet(OPS_WATERMARKS_IDB_KEY, res.data).catch(() => {});
        const embeddedManifest = extractPeriodManifestFromWatermarks(res.data);
        if (embeddedManifest) {
          opsPeriodManifestCache = embeddedManifest;
          opsPeriodManifestAt = Date.now();
          cacheSet(OPS_PERIOD_MANIFEST_IDB_KEY, embeddedManifest).catch(() => {});
        }
        return opsWatermarksCache;
      }
    } catch {}
    return opsWatermarksCache;
  })().finally(() => {
    opsWatermarksInflight = null;
  });
  return opsWatermarksInflight;
}

export async function fetchOpsPeriodManifest(sb, { force = false, timeoutMs = 8000, watermarks = null, probeRpc = false } = {}) {
  const wm = watermarks || opsWatermarksCache;
  const embedded = extractPeriodManifestFromWatermarks(wm);
  if (embedded && !force) {
    opsPeriodManifestCache = embedded;
    opsPeriodManifestAt = Date.now();
    cacheSet(OPS_PERIOD_MANIFEST_IDB_KEY, embedded).catch(() => {});
    return opsPeriodManifestCache;
  }
  if (!sb || typeof sb.rpc !== 'function') return opsPeriodManifestCache;
  if (!force && opsPeriodManifestCache && (Date.now() - opsPeriodManifestAt) < OPS_WATERMARK_MIN_TTL_MS) {
    return opsPeriodManifestCache;
  }
  // Only invoke get_ops_period_revisions_rpc when server advertises support (via watermark.period_revisions) or probeRpc is explicitly set (prevents live HTTP 404 when SQL migration is pending)
  const serverSupportsManifestRpc = Boolean(probeRpc || (wm && Object.prototype.hasOwnProperty.call(wm, 'period_revisions')));
  if (!serverSupportsManifestRpc) {
    if (embedded) {
      opsPeriodManifestCache = embedded;
      opsPeriodManifestAt = Date.now();
    }
    return opsPeriodManifestCache;
  }
  if (!force && opsPeriodManifestInflight) return opsPeriodManifestInflight;
  opsPeriodManifestInflight = (async () => {
    try {
      const res = await safeRpcCall(sb, 'get_ops_period_revisions_rpc', {}, { timeoutMs });
      if (!res?.error && res?.data && typeof res.data === 'object') {
        opsPeriodManifestCache = normalizePeriodManifest({ ...res.data, source: 'rpc' });
        opsPeriodManifestAt = Date.now();
        cacheSet(OPS_PERIOD_MANIFEST_IDB_KEY, opsPeriodManifestCache).catch(() => {});
        return opsPeriodManifestCache;
      }
    } catch {}
    if (embedded) {
      opsPeriodManifestCache = embedded;
      opsPeriodManifestAt = Date.now();
    }
    return opsPeriodManifestCache;
  })().finally(() => {
    opsPeriodManifestInflight = null;
  });
  return opsPeriodManifestInflight;
}

export function hasWarmOpsCache() {
  return Boolean(opsStateCacheAt);
}

export function isOpsDomainLoaded(domain) {
  return opsStateLoadedDomains.has(domain);
}

export function hasWarmOpsView(view = '') {
  const v = String(view || '');
  if (!v) return false;
  if (v === 'vehicleDatabase' || v === 'vehicleExpenses' || v === 'vehicleManagement' || v === 'attendanceSuite' || v === 'holidayDutyReport') {
    return true;
  }
  if (opsStateCache) {
    if (v === 'opsSettings') return opsStateLoadedDomains.has('settings');
    if (v.startsWith('stationery')) return opsStateLoadedDomains.has('stationery');
    if (v.startsWith('attendance') || v === 'attendanceReport' || v === 'mealAllowanceReport') {
      return opsStateLoadedDomains.has('attendance') || opsStateLoadedDomains.has('settings');
    }
    if (v === 'driverSalaryReport' || v === 'driverChecksheetReport' || v === 'vehicleReports') {
      return opsStateLoadedDomains.has('driver') || opsStateLoadedDomains.has('vehicle') || opsStateLoadedDomains.has('settings');
    }
    if (v === 'performanceAppraisal') return paBundleCache.size > 0 || monthlyRecapsCache.size > 0 || opsStateLoadedDomains.has('settings');
    if (v === 'employeeAssistance') return opsStateLoadedDomains.has('attendance') || opsStateLoadedDomains.has('settings');
    return true;
  }
  if (v === 'performanceAppraisal' && paBundleCache.size > 0) return true;
  return hasLocalOpsWarmHint();
}

export function getOpsDataRevision() {
  return opsDataRevision;
}

export function bumpOpsDataRevision() {
  opsDataRevision++;
  return opsDataRevision;
}

function buildOpsStateIdbMeta(state = null) {
  return {
    sliceRev: 3,
    watermarkSig: getDomainWatermarkSig('settings'),
    settingsSig: getCalcSettingsSig(state?.settings)
  };
}

function groupRowsByMonthPartition(rows = [], dateFieldCandidates = ['work_date']) {
  const buckets = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue;
    let rawDate = '';
    for (const f of dateFieldCandidates) {
      if (row[f]) {
        rawDate = String(row[f]);
        break;
      }
    }
    const m = rawDate.slice(0, 7);
    const monthKey = /^\d{4}-\d{2}$/.test(m) ? m : 'undated';
    let list = buckets.get(monthKey);
    if (!list) {
      list = [];
      buckets.set(monthKey, list);
    }
    list.push(row);
  }
  return buckets;
}

export async function persistRawEventPartitions(rows = []) {
  if (typeof indexedDB === 'undefined' || !Array.isArray(rows) || !rows.length) return [];
  const buckets = groupRowsByMonthPartition(rows, ['work_date']);
  const meta = buildOpsStateIdbMeta(opsStateCache);
  const entries = [];
  const months = [];
  for (const [m, list] of buckets.entries()) {
    months.push(m);
    entries.push({ key: `${OPS_PART_PREFIX}raw_events::${m}`, value: list, meta });
  }
  if (entries.length) {
    await cacheSetMany(entries).catch(() => {});
  }
  return months.sort();
}

export async function persistOpsStatePartitions(state, { loadedDomains = null, rawEventMonths = null } = {}) {
  if (!state || typeof state !== 'object' || typeof indexedDB === 'undefined') return;
  const meta = buildOpsStateIdbMeta(state);
  const domainsArr = Array.isArray(loadedDomains)
    ? [...new Set(loadedDomains)]
    : (Array.isArray(state._loadedDomains) ? [...new Set(state._loadedDomains)] : [...opsStateLoadedDomains]);
  const domainSet = new Set(domainsArr);
  const entries = [];

  const drvSchedBuckets = (domainSet.has('driver') || domainSet.has('driver_schedule'))
    ? groupRowsByMonthPartition(state.driverSchedules || [], ['work_date'])
    : new Map();
  const drvScheduleMonths = drvSchedBuckets.size
    ? [...drvSchedBuckets.keys()].sort()
    : (Array.isArray(state._driverScheduleMonths) ? state._driverScheduleMonths : []);

  const stkMoveBuckets = domainSet.has('stationery')
    ? groupRowsByMonthPartition(state.stationeryMovements || [], ['tx_date', 'created_at'])
    : new Map();
  const stationeryMoveMonths = stkMoveBuckets.size
    ? [...stkMoveBuckets.keys()].sort()
    : (Array.isArray(state._stationeryMoveMonths) ? state._stationeryMoveMonths : []);

  const csBuckets = (domainSet.has('driver') || domainSet.has('driver_schedule') || domainSet.has('settings'))
    ? splitDriverChecksheetOverridesByMonth(state.driverChecksheetOverrides || {})
    : new Map();
  const driverChecksheetMonths = csBuckets.size
    ? [...csBuckets.keys()].sort()
    : (Array.isArray(state._driverChecksheetMonths) ? state._driverChecksheetMonths : []);

  let savedRawMonths = Array.isArray(rawEventMonths)
    ? [...new Set(rawEventMonths)]
    : (Array.isArray(state._rawEventMonths) ? [...new Set(state._rawEventMonths)] : []);
  if (Array.isArray(state.rawEvents) && state.rawEvents.length > 0 && (state._rawEventsIncluded || domainSet.has('attendance_upload'))) {
    const rawBuckets = groupRowsByMonthPartition(state.rawEvents, ['work_date']);
    const monthSet = new Set(savedRawMonths);
    for (const [m, list] of rawBuckets.entries()) {
      monthSet.add(m);
      entries.push({ key: `${OPS_PART_PREFIX}raw_events::${m}`, value: list, meta });
    }
    savedRawMonths = [...monthSet].sort();
  }
  state._driverScheduleMonths = drvScheduleMonths;
  state._driverChecksheetMonths = driverChecksheetMonths;
  state._stationeryMoveMonths = stationeryMoveMonths;
  state._rawEventMonths = savedRawMonths;

  entries.push({
    key: `${OPS_PART_PREFIX}meta`,
    value: {
      _loadedDomains: domainsArr,
      _truncated: state._truncated || null,
      rawEventStats: state.rawEventStats || null,
      driverScheduleMonths: drvScheduleMonths,
      driverChecksheetMonths,
      stationeryMoveMonths,
      rawEventMonths: savedRawMonths,
      savedAt: Date.now()
    },
    meta
  });

  if (domainSet.has('settings') || state.settings) {
    entries.push({
      key: `${OPS_PART_PREFIX}settings`,
      value: {
        settings: state.settings,
        hrmsConfig: state.hrmsConfig || readStoredDemoHrmsConfig(),
        settingsUpdatedAt: (state._settingsUpdatedAt && typeof state._settingsUpdatedAt === 'object') ? state._settingsUpdatedAt : {}
      },
      meta
    });
  }

  if (domainSet.has('attendance') || domainSet.has('driver') || (Array.isArray(state.calendarDays) && state.calendarDays.length)) {
    entries.push({
      key: `${OPS_PART_PREFIX}calendar`,
      value: {
        calendarDays: Array.isArray(state.calendarDays) ? state.calendarDays : [],
        conditionalHolidays: Array.isArray(state.conditionalHolidays) ? state.conditionalHolidays : []
      },
      meta
    });
  }

  if (domainSet.has('attendance') || domainSet.has('attendance_upload')) {
    entries.push({
      key: `${OPS_PART_PREFIX}attendance_meta`,
      value: {
        uploadBatches: Array.isArray(state.uploadBatches) ? state.uploadBatches : [],
        staffReviews: Array.isArray(state.staffReviews) ? state.staffReviews : [],
        staffMealOverrides: Array.isArray(state.staffMealOverrides) ? state.staffMealOverrides : [],
        cutiBalances: Array.isArray(state.cutiBalances) ? state.cutiBalances : []
      },
      meta
    });
  }

  if (domainSet.has('driver') || domainSet.has('driver_schedule')) {
    entries.push({
      key: `${OPS_PART_PREFIX}driver_meta`,
      value: {
        driverReconciliations: Array.isArray(state.driverReconciliations) ? state.driverReconciliations : [],
        driverAdjustments: state.driverAdjustments || { kurangGajiByDriver: {} }
      },
      meta
    });
    for (const [m, list] of drvSchedBuckets.entries()) {
      entries.push({ key: `${OPS_PART_PREFIX}driver_schedules::${m}`, value: list, meta });
    }
    for (const [m, bucketObj] of csBuckets.entries()) {
      entries.push({ key: `${OPS_PART_PREFIX}drv_checksheet::${m}`, value: bucketObj, meta });
    }
  }

  if (domainSet.has('stationery')) {
    entries.push({
      key: `${OPS_PART_PREFIX}stationery_master`,
      value: {
        stationeryItems: Array.isArray(state.stationeryItems) ? state.stationeryItems : [],
        stationeryDepartments: Array.isArray(state.stationeryDepartments) ? state.stationeryDepartments : [],
        stationeryPlanManual: state.stationeryPlanManual || {},
        stationeryPrDrafts: Array.isArray(state.stationeryPrDrafts) ? state.stationeryPrDrafts : [],
        stationeryStockDrafts: Array.isArray(state.stationeryStockDrafts) ? state.stationeryStockDrafts : []
      },
      meta
    });
    for (const [m, list] of stkMoveBuckets.entries()) {
      entries.push({ key: `${OPS_PART_PREFIX}stationery_moves::${m}`, value: list, meta });
    }
  }

  await cacheSetMany(entries).catch(() => {});
  // Purge legacy monolithic 2.1 MB snapshot if present
  cacheDelete(OPS_STATE_IDB_KEY).catch(() => {});
}

async function readOpsStatePartitionsFromIdb(requiredTargets = [], { baseState = null, includeRawEvents = false } = {}) {
  if (typeof indexedDB === 'undefined') return null;
  const metaEntry = await cacheGet(`${OPS_PART_PREFIX}meta`, { maxAgeMs: OPS_STATE_IDB_MAX_AGE_MS }).catch(() => null);
  const metaVal = metaEntry?.value;
  if (!metaVal || typeof metaVal !== 'object') return null;
  const storedDomains = Array.isArray(metaVal._loadedDomains) ? metaVal._loadedDomains : [];
  const storedSet = new Set(storedDomains);
  const reqTargets = Array.isArray(requiredTargets) && requiredTargets.length ? requiredTargets : ['settings'];
  if (!reqTargets.every(d => storedSet.has(d))) return null;

  const needAtt = reqTargets.includes('attendance') || reqTargets.includes('attendance_upload');
  const needDrv = reqTargets.includes('driver') || reqTargets.includes('driver_schedule');
  const needStk = reqTargets.includes('stationery');
  const needCal = needAtt || needDrv || storedSet.has('attendance') || storedSet.has('driver');

  const keysToFetch = [`${OPS_PART_PREFIX}settings`];
  if (needCal) keysToFetch.push(`${OPS_PART_PREFIX}calendar`);
  if (needAtt) keysToFetch.push(`${OPS_PART_PREFIX}attendance_meta`);
  const drvMonths = Array.isArray(metaVal.driverScheduleMonths) ? metaVal.driverScheduleMonths : [];
  const csMonths = Array.isArray(metaVal.driverChecksheetMonths) ? metaVal.driverChecksheetMonths : [];
  if (needDrv) {
    keysToFetch.push(`${OPS_PART_PREFIX}driver_meta`);
    for (const m of drvMonths) keysToFetch.push(`${OPS_PART_PREFIX}driver_schedules::${m}`);
    for (const m of csMonths) keysToFetch.push(`${OPS_PART_PREFIX}drv_checksheet::${m}`);
  }
  const stkMonths = Array.isArray(metaVal.stationeryMoveMonths) ? metaVal.stationeryMoveMonths : [];
  if (needStk) {
    keysToFetch.push(`${OPS_PART_PREFIX}stationery_master`);
    for (const m of stkMonths) keysToFetch.push(`${OPS_PART_PREFIX}stationery_moves::${m}`);
  }
  const rawMonths = Array.isArray(metaVal.rawEventMonths) ? metaVal.rawEventMonths : [];
  if (includeRawEvents) {
    for (const m of rawMonths) keysToFetch.push(`${OPS_PART_PREFIX}raw_events::${m}`);
  }

  const fetched = await cacheGetMany(keysToFetch, { maxAgeMs: OPS_STATE_IDB_MAX_AGE_MS }).catch(() => null);
  if (!fetched || typeof fetched !== 'object') return null;
  const setEntry = fetched[`${OPS_PART_PREFIX}settings`]?.value;
  if (!setEntry?.settings) return null;

  const nextState = baseState && typeof baseState === 'object' ? { ...baseState } : buildEmptyLiveOpsState();
  nextState.settings = normalizeOpsSettings(setEntry.settings);
  if (setEntry.hrmsConfig) nextState.hrmsConfig = normalizeHrmsConnectorConfig(setEntry.hrmsConfig);
  if (setEntry.settingsUpdatedAt && typeof setEntry.settingsUpdatedAt === 'object') {
    nextState._settingsUpdatedAt = { ...(nextState._settingsUpdatedAt || {}), ...setEntry.settingsUpdatedAt };
  }
  if (metaVal._truncated) nextState._truncated = metaVal._truncated;
  if (metaVal.rawEventStats) nextState.rawEventStats = metaVal.rawEventStats;
  nextState._driverScheduleMonths = drvMonths;
  nextState._driverChecksheetMonths = csMonths;
  nextState._stationeryMoveMonths = stkMonths;
  nextState._rawEventMonths = rawMonths;

  const calVal = fetched[`${OPS_PART_PREFIX}calendar`]?.value;
  if (calVal) {
    if (Array.isArray(calVal.calendarDays)) nextState.calendarDays = calVal.calendarDays;
    if (Array.isArray(calVal.conditionalHolidays)) nextState.conditionalHolidays = calVal.conditionalHolidays;
  }

  if (needAtt) {
    const attVal = fetched[`${OPS_PART_PREFIX}attendance_meta`]?.value;
    if (!attVal) return null;
    if (Array.isArray(attVal.uploadBatches)) nextState.uploadBatches = attVal.uploadBatches;
    if (Array.isArray(attVal.staffReviews)) nextState.staffReviews = attVal.staffReviews;
    if (Array.isArray(attVal.staffMealOverrides)) nextState.staffMealOverrides = attVal.staffMealOverrides;
    if (Array.isArray(attVal.cutiBalances)) nextState.cutiBalances = attVal.cutiBalances;
  }

  if (needDrv) {
    const drvVal = fetched[`${OPS_PART_PREFIX}driver_meta`]?.value;
    if (!drvVal) return null;
    if (Array.isArray(drvVal.driverReconciliations)) nextState.driverReconciliations = drvVal.driverReconciliations;
    if (drvVal.driverAdjustments) nextState.driverAdjustments = drvVal.driverAdjustments;
    const csParts = [];
    if (drvVal.driverChecksheetOverrides && typeof drvVal.driverChecksheetOverrides === 'object') {
      csParts.push(drvVal.driverChecksheetOverrides);
    }
    for (const m of csMonths) {
      const part = fetched[`${OPS_PART_PREFIX}drv_checksheet::${m}`]?.value;
      if (part && typeof part === 'object') csParts.push(part);
    }
    nextState.driverChecksheetOverrides = mergeDriverChecksheetOverrideMaps(...csParts);
    const mergedScheds = [];
    for (const m of drvMonths) {
      const part = fetched[`${OPS_PART_PREFIX}driver_schedules::${m}`]?.value;
      if (Array.isArray(part)) mergedScheds.push(...part);
    }
    nextState.driverSchedules = mergedScheds;
  }

  if (needStk) {
    const stkVal = fetched[`${OPS_PART_PREFIX}stationery_master`]?.value;
    if (!stkVal) return null;
    if (Array.isArray(stkVal.stationeryItems)) nextState.stationeryItems = stkVal.stationeryItems;
    if (Array.isArray(stkVal.stationeryDepartments)) nextState.stationeryDepartments = stkVal.stationeryDepartments;
    if (stkVal.stationeryPlanManual) nextState.stationeryPlanManual = stkVal.stationeryPlanManual;
    if (Array.isArray(stkVal.stationeryPrDrafts)) nextState.stationeryPrDrafts = stkVal.stationeryPrDrafts;
    if (Array.isArray(stkVal.stationeryStockDrafts)) nextState.stationeryStockDrafts = stkVal.stationeryStockDrafts;
    const mergedMoves = [];
    for (const m of stkMonths) {
      const part = fetched[`${OPS_PART_PREFIX}stationery_moves::${m}`]?.value;
      if (Array.isArray(part)) mergedMoves.push(...part);
    }
    nextState.stationeryMovements = mergedMoves;
  }

  if (includeRawEvents) {
    const mergedRaw = [];
    for (const m of rawMonths) {
      const part = fetched[`${OPS_PART_PREFIX}raw_events::${m}`]?.value;
      if (Array.isArray(part)) mergedRaw.push(...part);
    }
    nextState.rawEvents = mergedRaw;
    nextState._rawEventsIncluded = true;
  } else {
    nextState.rawEvents = [];
    nextState._rawEventsIncluded = false;
  }

  return {
    state: nextState,
    loadedDomains: storedDomains,
    savedAt: metaEntry.savedAt || metaVal.savedAt || Date.now(),
    stale: Boolean(metaEntry.stale)
  };
}

let _opsPartitionPersistTimer = null;
export function scheduleOpsStateIdbPersist(state) {
  markOpsWarmHint(true);
  void buildOpsStateIdbMeta(state);
  if (_opsPartitionPersistTimer) clearTimeout(_opsPartitionPersistTimer);
  _opsPartitionPersistTimer = setTimeout(() => {
    _opsPartitionPersistTimer = null;
    void persistOpsStatePartitions(state);
  }, 260);
}

function listYearMonthsInRange(startDate = '', endDate = '') {
  const s = String(startDate || '').slice(0, 7);
  const e = String(endDate || startDate || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(s)) return [];
  const out = [];
  let [y, m] = s.split('-').map(Number);
  const [ey, em] = /^\d{4}-\d{2}$/.test(e) ? e.split('-').map(Number) : [y, m];
  for (let guard = 0; guard < 24 && (y < ey || (y === ey && m <= em)); guard++) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export async function loadRawEventsOnDemand(ctx, {
  state = null,
  months = [],
  startDate = '',
  endDate = '',
  attachToState = false,
  force = false
} = {}) {
  const targetState = state || opsStateCache;
  const monthSet = new Set(
    (Array.isArray(months) ? months : [months])
      .map(m => String(m || '').slice(0, 7))
      .filter(m => /^\d{4}-\d{2}$/.test(m))
  );
  for (const m of listYearMonthsInRange(startDate, endDate)) monthSet.add(m);
  if (!monthSet.size) monthSet.add(getLocalCurrentMonthKey());
  const sortedMonths = [...monthSet].sort();

  if (ctx?.isDemoMode || !ctx?.supabase) {
    const src = Array.isArray(targetState?.rawEvents) ? targetState.rawEvents : [];
    return src.filter(ev => {
      const wd = String(ev?.work_date || '').slice(0, 10);
      if (startDate && wd && wd < startDate) return false;
      if (endDate && wd && wd > endDate) return false;
      return sortedMonths.includes(wd.slice(0, 7));
    });
  }

  const loadedByMonth = new Map();
  const missingMonths = [];
  if (!force && typeof indexedDB !== 'undefined') {
    const keys = sortedMonths.map(m => `${OPS_PART_PREFIX}raw_events::${m}`);
    const idbRes = await cacheGetMany(keys, { maxAgeMs: OPS_STATE_IDB_MAX_AGE_MS }).catch(() => null);
    for (const m of sortedMonths) {
      const hit = idbRes && typeof idbRes === 'object' ? idbRes[`${OPS_PART_PREFIX}raw_events::${m}`] : null;
      if (hit && Array.isArray(hit.value) && !hit.stale) {
        loadedByMonth.set(m, hit.value);
      } else {
        missingMonths.push(m);
      }
    }
  } else {
    missingMonths.push(...sortedMonths);
  }

  if (missingMonths.length) {
    const minM = missingMonths[0];
    const maxM = missingMonths[missingMonths.length - 1];
    const [ey, em] = maxM.split('-').map(Number);
    const lastDay = new Date(Date.UTC(ey, em, 0)).getUTCDate();
    const minIso = startDate && startDate.slice(0, 7) === minM ? startDate : `${minM}-01`;
    const maxIso = endDate && endDate.slice(0, 7) === maxM ? endDate : `${maxM}-${String(lastDay).padStart(2, '0')}`;
    const fetched = await fetchPagedRawEventsRange(ctx.supabase, minIso, maxIso, 5000);
    if (Array.isArray(fetched.data)) {
      const buckets = groupRowsByMonthPartition(fetched.data, ['work_date']);
      for (const m of missingMonths) {
        const list = buckets.get(m) || [];
        loadedByMonth.set(m, list);
      }
      if (fetched.data.length) {
        void persistRawEventPartitions(fetched.data);
      }
    }
  }

  const combined = [];
  for (const m of sortedMonths) {
    const list = loadedByMonth.get(m);
    if (Array.isArray(list)) combined.push(...list);
  }
  const filtered = (startDate || endDate)
    ? combined.filter(ev => {
        const wd = String(ev?.work_date || '').slice(0, 10);
        if (startDate && wd < startDate) return false;
        if (endDate && wd > endDate) return false;
        return true;
      })
    : combined;

  if (attachToState && targetState && typeof targetState === 'object') {
    const merged = mergeAttendanceEventLists(Array.isArray(targetState.rawEvents) ? targetState.rawEvents : [], filtered);
    targetState.rawEvents = merged;
    targetState._rawEventsIncluded = true;
  }
  return filtered;
}

const STAFF_RPC_TTL_MS = 180000;
const STAFF_RPC_SWR_MAX_MS = 600000;
export const LEWAT_HARI_TAG = '[LEWAT_HARI]';
export function isLewatHariReason(reason = '') {
  return /\[LEWAT_HARI\]/i.test(String(reason || ''));
}

const COMP_DAY_DEFAULTS = Object.freeze({
  code: '',
  check_in: '',
  check_out: '',
  uploaded_check_in: '',
  uploaded_check_out: '',
  review_reason: '',
  is_confirmed: false,
  getsMealAllowance: false,
  mealAmount: 0,
  mealOverridden: false,
  mealReason: '',
  overtimeHours: 0,
  ekstraMealAmount: 0,
  isLewatHari: false,
  isOvernight: false
});

function compactDayCell(d, meta) {
  if (!d || typeof d !== 'object') return null;
  const out = {};
  for (const k of Object.keys(d)) {
    const v = d[k];
    if (v === undefined || v === null) continue;
    if (k === 'work_date' && meta?.dateStr && v === meta.dateStr) continue;
    if (k === 'dayNum' && meta?.dayNum !== undefined && v === meta.dayNum) continue;
    if (k === 'dayShort' && meta?.dayShort && v === meta.dayShort) continue;
    if (k === 'isSunday' && Boolean(v) === Boolean(meta?.isSunday)) continue;
    if (k === 'isHoliday' && Boolean(v) === Boolean(meta?.isHoliday)) continue;
    if (k === 'isOffDay' && Boolean(v) === Boolean(meta?.isOffDay)) continue;
    if (k === 'ruleFlags' && Array.isArray(v) && !v.length) continue;
    if (k in COMP_DAY_DEFAULTS && v === COMP_DAY_DEFAULTS[k]) continue;
    if (k === 'eligible' && v === false) continue;
    if (k === 'amount' && v === 0) continue;
    if (k === 'overtimeMealAmount' && v === 0) continue;
    if (k === 'combinedAmount' && v === 0) continue;
    if (k === 'ekstraUnits' && v === 0) continue;
    if (k === 'manualOverride' && v === false) continue;
    if (k === 'attCode' && v === '') continue;
    if (k === 'source_type' && v === '') continue;
    if (k === 'status' && v === '') continue;
    out[k] = v;
  }
  return out;
}

function expandDayCell(d, meta, defaults) {
  const base = {
    ...(meta ? {
      work_date: meta.dateStr || '',
      dayNum: meta.dayNum ?? 0,
      dayShort: meta.dayShort || '',
      isSunday: Boolean(meta.isSunday),
      isHoliday: Boolean(meta.isHoliday),
      isOffDay: Boolean(meta.isOffDay)
    } : {}),
    ...defaults
  };
  if (d && typeof d === 'object') Object.assign(base, d);
  if (!Array.isArray(base.ruleFlags)) base.ruleFlags = [];
  return base;
}

function compactStaffCompForIdb(val) {
  if (!val || !Array.isArray(val.summaries)) return val;
  const metas = Array.isArray(val.window?.dayMeta) ? val.window.dayMeta : [];
  return {
    ...val,
    __compact: 1,
    summaries: val.summaries.map(s => ({
      ...s,
      days: Array.isArray(s?.days) ? s.days.map((d, i) => compactDayCell(d, metas[i])) : []
    }))
  };
}

function expandStaffCompFromIdb(val) {
  if (!val || !val.__compact || !Array.isArray(val.summaries)) return val;
  const metas = Array.isArray(val.window?.dayMeta) ? val.window.dayMeta : [];
  const { __compact, ...rest } = val;
  return {
    ...rest,
    summaries: val.summaries.map(s => ({
      ...s,
      days: Array.isArray(s?.days) ? s.days.map((d, i) => expandDayCell(d, metas[i], COMP_DAY_DEFAULTS)) : []
    }))
  };
}

const MEAL_DAY_DEFAULTS = Object.freeze({
  attCode: '',
  check_in: '',
  check_out: '',
  eligible: false,
  amount: 0,
  mealAmount: 0,
  ekstraMealAmount: 0,
  overtimeMealAmount: 0,
  combinedAmount: 0,
  overtimeHours: 0,
  ekstraUnits: 0,
  manualOverride: false,
  mealReason: '',
  isLewatHari: false,
  isOvernight: false
});

function compactStaffMealForIdb(val) {
  if (!val || !Array.isArray(val.rows)) return val;
  const metas = Array.isArray(val.window?.dayMeta) ? val.window.dayMeta : [];
  return {
    ...val,
    __compact: 1,
    rows: val.rows.map(r => ({
      ...r,
      days: Array.isArray(r?.days) ? r.days.map((d, i) => compactDayCell(d, metas[i])) : []
    }))
  };
}

function expandStaffMealFromIdb(val) {
  if (!val || !val.__compact || !Array.isArray(val.rows)) return val;
  const metas = Array.isArray(val.window?.dayMeta) ? val.window.dayMeta : [];
  const { __compact, ...rest } = val;
  return {
    ...rest,
    rows: val.rows.map(r => ({
      ...r,
      days: Array.isArray(r?.days) ? r.days.map((d, i) => expandDayCell(d, metas[i], MEAL_DAY_DEFAULTS)) : []
    }))
  };
}

const STAFF_RPC_IDB_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const staffCompStore = createSwrResourceStore({
  ttlMs: STAFF_RPC_TTL_MS,
  swrMaxMs: STAFF_RPC_IDB_MAX_AGE_MS,
  persistPrefix: 'swr_staff_comp::',
  persistMaxAgeMs: STAFF_RPC_IDB_MAX_AGE_MS,
  sliceRev: 3,
  maxRamEntries: 36,
  serializeForIdb: compactStaffCompForIdb,
  deserializeFromIdb: expandStaffCompFromIdb
});
const STAFF_COMP_WINDOW_CACHE_MAX = 8;
const _staffCompWindowCache = new Map();
const _staffCompWindowInflight = new Map();

function recordStaffCompWindowCache(cacheKey, value, metaSig) {
  if (!value || !Array.isArray(value.summaries)) return;
  const parts = String(cacheKey || '').split('|');
  const startDate = parts[0] || '';
  const endDate = parts[1] || '';
  const entity = parts[2] || 'ALL';
  const mode = parts[3] || 'full';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return;
  if (_staffCompWindowCache.has(cacheKey)) _staffCompWindowCache.delete(cacheKey);
  _staffCompWindowCache.set(cacheKey, {
    startDate,
    endDate,
    entity,
    mode,
    metaSig,
    savedAt: Date.now(),
    value
  });
  while (_staffCompWindowCache.size > STAFF_COMP_WINDOW_CACHE_MAX) {
    const oldest = _staffCompWindowCache.keys().next().value;
    if (oldest === undefined) break;
    _staffCompWindowCache.delete(oldest);
  }
}

function sliceStaffCompFromWindowCache({ startDate, endDate, entity, mode, metaSig }) {
  const now = Date.now();
  let best = null;
  let bestSpan = Infinity;
  for (const entry of _staffCompWindowCache.values()) {
    if (entry.entity !== entity || entry.mode !== mode) continue;
    if (entry.metaSig !== metaSig) continue;
    if ((now - entry.savedAt) >= STAFF_RPC_TTL_MS) continue;
    if (entry.startDate <= startDate && entry.endDate >= endDate) {
      const span = Math.round((Date.parse(`${entry.endDate}T00:00:00Z`) - Date.parse(`${entry.startDate}T00:00:00Z`)) / 86400000);
      if (span < bestSpan) {
        bestSpan = span;
        best = entry;
      }
    }
  }
  if (!best) return null;
  const src = best.value;
  return {
    ...src,
    window: {
      ...(src.window || {}),
      startDate,
      endDate
    },
    summaries: src.summaries.map(sum => ({
      ...sum,
      days: (sum.days || [])
        .filter(d => d && d.work_date >= startDate && d.work_date <= endDate)
        .map(d => ({ ...d }))
    }))
  };
}
const staffMealStore = createSwrResourceStore({
  ttlMs: STAFF_RPC_TTL_MS,
  swrMaxMs: STAFF_RPC_IDB_MAX_AGE_MS,
  persistPrefix: 'swr_staff_meal::',
  persistMaxAgeMs: STAFF_RPC_IDB_MAX_AGE_MS,
  sliceRev: 3,
  maxRamEntries: 36,
  serializeForIdb: compactStaffMealForIdb,
  deserializeFromIdb: expandStaffMealFromIdb
});
const lewatHariStore = createSwrResourceStore({ ttlMs: STAFF_RPC_TTL_MS, swrMaxMs: STAFF_RPC_TTL_MS });
const assistanceStore = createSwrResourceStore({
  ttlMs: 300000,
  swrMaxMs: STAFF_RPC_IDB_MAX_AGE_MS,
  persistPrefix: 'swr_assistance::',
  persistMaxAgeMs: STAFF_RPC_IDB_MAX_AGE_MS,
  sliceRev: 1,
  maxRamEntries: 8
});
export const assistanceBundleStore = createSwrResourceStore({
  ttlMs: 300000,
  swrMaxMs: STAFF_RPC_IDB_MAX_AGE_MS,
  persistPrefix: 'swr_ast_bundle::',
  persistMaxAgeMs: STAFF_RPC_IDB_MAX_AGE_MS,
  sliceRev: 1,
  maxRamEntries: 16
});
export const driverPayrollStore = createSwrResourceStore({
  ttlMs: 300000,
  swrMaxMs: STAFF_RPC_IDB_MAX_AGE_MS,
  persistPrefix: 'swr_drv_payroll::',
  persistMaxAgeMs: STAFF_RPC_IDB_MAX_AGE_MS,
  sliceRev: 1,
  maxRamEntries: 24
});

function resolveTargetPeriodWindow(periodKey = '', settings = null) {
  const pk = String(periodKey || '').trim();
  if (/^\d{4}-\d{2}$/.test(pk)) {
    return getStaffPayrollPeriodWindow(pk, settings || getCachedOpsSettings());
  }
  return null;
}

export function staffCacheKeyMatchesPeriods(cacheKey = '', periodKeys = [], settings = null) {
  const list = (Array.isArray(periodKeys) ? periodKeys : [periodKeys]).map(x => String(x || '').trim()).filter(Boolean);
  if (!list.length) return true;
  const parts = String(cacheKey || '').split('|');
  const first = parts[0] || '';
  const second = parts[1] || '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(first)) {
    const startDt = first;
    const endDt = /^\d{4}-\d{2}-\d{2}$/.test(second) ? second : startDt;
    for (const pk of list) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(pk)) {
        if (pk >= startDt && pk <= endDt) return true;
        continue;
      }
      const win = resolveTargetPeriodWindow(pk, settings);
      if (win && startDt <= win.endDate && endDt >= win.startDate) return true;
    }
    return false;
  }
  return list.some(pk => cacheKey.includes(pk));
}

export function driverCacheKeyMatchesPeriods(cacheKey = '', periodKeys = []) {
  const list = (Array.isArray(periodKeys) ? periodKeys : [periodKeys]).map(x => String(x || '').trim()).filter(Boolean);
  if (!list.length) return true;
  const parts = String(cacheKey || '').split('|');
  const ym = parts[1] || '';
  const half = parts[2] || '';
  return list.some(pk => {
    const normPk = pk.trim();
    if (/^\d{4}-\d{2}$/.test(normPk)) return ym === normPk;
    const m = normPk.match(/^(\d{4}-\d{2})[-|](P1|P2|FULL)$/i);
    if (m) return ym === m[1] && half.toUpperCase() === m[2].toUpperCase();
    return cacheKey.includes(normPk);
  });
}

export function invalidateStaffRpcCaches({ periodKeys = null, evictIdb = true, preserveCold = false } = {}) {
  const targets = Array.isArray(periodKeys) ? periodKeys.filter(Boolean) : (periodKeys ? [periodKeys] : null);
  const effSettings = getCachedOpsSettings();
  const isTargetKey = k => {
    if (targets && targets.length && !staffCacheKeyMatchesPeriods(k, targets, effSettings)) return false;
    if (preserveCold) {
      const parts = String(k || '').split('|');
      const endDt = /^\d{4}-\d{2}-\d{2}$/.test(parts[1] || '') ? parts[1] : parts[0];
      if (/^\d{4}-\d{2}-\d{2}$/.test(endDt)) {
        const pk = getStaffPayrollPeriodKeyForDate(endDt, effSettings);
        if (isDomainPeriodCold('staff_comp', pk)) return false;
      }
    }
    return true;
  };
  if (targets && targets.length || preserveCold) {
    staffCompStore.invalidate(isTargetKey, { evictIdb });
    staffMealStore.invalidate(isTargetKey, { evictIdb });
    for (const k of [..._staffCompWindowCache.keys()]) {
      if (isTargetKey(k)) _staffCompWindowCache.delete(k);
    }
    for (const k of [..._staffCompWindowInflight.keys()]) {
      if (isTargetKey(k)) _staffCompWindowInflight.delete(k);
    }
  } else {
    staffCompStore.clear({ evictIdb });
    staffMealStore.clear({ evictIdb });
    _staffCompWindowCache.clear();
    _staffCompWindowInflight.clear();
  }
  lewatHariStore.clear();
  bumpOpsDataRevision();
}

export function invalidateStaffReportAndMealCaches({ periodKeys = null, evictIdb = true } = {}) {
  const targets = Array.isArray(periodKeys) ? periodKeys.filter(Boolean) : (periodKeys ? [periodKeys] : null);
  const effSettings = getCachedOpsSettings();
  staffCompStore.invalidate(k => {
    if (k.endsWith('|manage')) return false;
    if (targets && targets.length) return staffCacheKeyMatchesPeriods(k, targets, effSettings);
    return true;
  }, { evictIdb });
  for (const k of [..._staffCompWindowCache.keys()]) {
    if (k.endsWith('|manage')) continue;
    if (!targets || !targets.length || staffCacheKeyMatchesPeriods(k, targets, effSettings)) {
      _staffCompWindowCache.delete(k);
    }
  }
  if (targets && targets.length) {
    staffMealStore.invalidate(k => staffCacheKeyMatchesPeriods(k, targets, effSettings), { evictIdb });
  } else {
    staffMealStore.clear({ evictIdb });
  }
  lewatHariStore.clear();
  bumpOpsDataRevision();
}

export function invalidateAssistanceCache({ evictIdb = true, broadcast = false } = {}) {
  assistanceStore.clear({ evictIdb });
  assistanceBundleStore.clear({ evictIdb });
  bumpOpsDataRevision();
  if (broadcast) {
    broadcastCacheInvalidation(['assistance', 'pa'], 'assistance');
  }
}

export function invalidateDriverPayrollCache({ evictIdb = true, broadcast = false, periodKeys = null, periodKey = '', preserveCold = false } = {}) {
  const list = Array.isArray(periodKeys) ? periodKeys : (periodKey ? [periodKey] : []);
  const cleanTargets = list.map(x => String(x || '').trim()).filter(Boolean);
  if (cleanTargets.length || preserveCold) {
    driverPayrollStore.invalidate(k => {
      if (cleanTargets.length && !driverCacheKeyMatchesPeriods(k, cleanTargets)) return false;
      if (preserveCold) {
        const parts = String(k || '').split('|');
        if (parts[1] && parts[2] && isDomainPeriodCold('driver_payroll', `${parts[1]}|${parts[2]}`)) return false;
      }
      return true;
    }, { evictIdb });
  } else {
    driverPayrollStore.clear({ evictIdb });
  }
  bumpOpsDataRevision();
  if (broadcast) {
    broadcastCacheInvalidation(['driver', 'driver_payroll'], 'driver-payroll');
  }
}

function scopeChecksheetOverridesByMonth(ov = {}, monthKey = '') {
  const monthList = Array.isArray(monthKey)
    ? monthKey.map(m => String(m || '').slice(0, 7)).filter(Boolean)
    : (monthKey ? [String(monthKey).slice(0, 7)] : []);
  if (!monthList.length) return ov;
  const prefixes = monthList.map(m => `${m}-`);
  const scoped = {};
  for (const [nik, dateMap] of Object.entries(ov || {})) {
    if (!dateMap || typeof dateMap !== 'object') continue;
    const matchedDates = {};
    for (const [dKey, val] of Object.entries(dateMap)) {
      const k = String(dKey);
      if (prefixes.some(p => k.startsWith(p))) matchedDates[dKey] = val;
    }
    if (Object.keys(matchedDates).length) scoped[nik] = matchedDates;
  }
  return scoped;
}

function scopeDriverAdjustmentsByPeriod(adj = {}, monthKey = '', halfPeriod = '', customStartDate = '', customEndDate = '') {
  const monthList = Array.isArray(monthKey)
    ? monthKey.map(m => String(m || '').slice(0, 7)).filter(Boolean)
    : (monthKey ? [String(monthKey).slice(0, 7)] : []);
  if (!monthList.length && !customStartDate) return adj;
  const out = {};
  if (adj && typeof adj === 'object') {
    if (String(halfPeriod || '').toUpperCase() === 'CUSTOM' && customStartDate && customEndDate) {
      const customKey = `CUSTOM_${customStartDate}_sd_${customEndDate}`;
      if (adj[customKey]) out[customKey] = adj[customKey];
    }
    for (const ym of monthList) {
      const pTag = halfPeriod ? `${ym}-${halfPeriod}` : ym;
      if (adj[pTag]) out[pTag] = adj[pTag];
      if (adj[`${ym}|${halfPeriod}`]) out[`${ym}|${halfPeriod}`] = adj[`${ym}|${halfPeriod}`];
      if (adj[ym]) out[ym] = adj[ym];
    }
    if (adj.kurangGajiByDriver) out.kurangGajiByDriver = adj.kurangGajiByDriver;
  }
  return out;
}

export function computeDriverPayrollDataSig(state = {}, eligibleDrivers = [], { excludeRawLen = false, monthKey = '', halfPeriod = '', customStartDate = '', customEndDate = '' } = {}) {
  const schAll = Array.isArray(state?.driverSchedules) ? state.driverSchedules : [];
  const recAll = Array.isArray(state?.driverReconciliations) ? state.driverReconciliations : [];
  const raw = Array.isArray(state?.rawEvents) ? state.rawEvents : [];
  const cal = Array.isArray(state?.calendarDays) ? state.calendarDays : [];
  const rawOv = state?.driverChecksheetOverrides && typeof state.driverChecksheetOverrides === 'object' ? state.driverChecksheetOverrides : {};
  const rawAdj = state?.driverAdjustments && typeof state.driverAdjustments === 'object' ? state.driverAdjustments : {};
  const isCustom = String(halfPeriod || '').toUpperCase() === 'CUSTOM' && customStartDate && customEndDate;
  const ymList = isCustom
    ? listYearMonthsInRange(customStartDate, customEndDate)
    : (monthKey ? [String(monthKey).slice(0, 7)] : []);
  const matchesMonth = wd => {
    if (!ymList.length) return true;
    const s = String(wd || '');
    return ymList.some(ym => s.startsWith(ym));
  };
  const sch = ymList.length ? schAll.filter(r => matchesMonth(r?.work_date)) : schAll;
  const rec = ymList.length ? recAll.filter(r => matchesMonth(r?.work_date)) : recAll;
  const ov = ymList.length ? scopeChecksheetOverridesByMonth(rawOv, ymList) : rawOv;
  const adj = ymList.length ? scopeDriverAdjustmentsByPeriod(rawAdj, ymList, halfPeriod, customStartDate, customEndDate) : rawAdj;
  const latestRecTs = rec.reduce((max, r) => {
    const ts = String(r?.updated_at || '');
    return ts > max ? ts : max;
  }, '');
  const revAll = Array.isArray(state?.staffReviews) ? state.staffReviews : [];
  const rev = ymList.length ? revAll.filter(r => matchesMonth(r?.work_date)) : revAll;
  const latestRevTs = rev.reduce((max, r) => {
    const ts = String(r?.confirmed_at || r?.updated_at || '');
    return ts > max ? ts : max;
  }, '');
  const revConfCount = rev.reduce((n, r) => n + (r?.is_confirmed ? 1 : 0), 0);
  const latestSchId = sch.length ? String(sch[0]?.id || sch[sch.length - 1]?.id || '') : '';
  return stableHashString({
    schLen: sch.length,
    latestSchId,
    recLen: rec.length,
    latestRecTs,
    revLen: rev.length,
    revConfCount,
    latestRevTs,
    rawLen: excludeRawLen ? (state?.rawEventStats?.rawEventCount ?? 'wm') : raw.length,
    calLen: cal.length,
    drvLen: Array.isArray(eligibleDrivers) ? eligibleDrivers.length : 0,
    ov,
    adj
  });
}

export async function getOrComputeDriverPayrollCached(ctx, state, {
  monthKey,
  halfPeriod,
  customStartDate = '',
  customEndDate = '',
  reportKey = 'driverSalary',
  eligibleDrivers = [],
  calculateDriverPayrollPeriod,
  force = false,
  onBackgroundUpdate = null
} = {}) {
  if (typeof calculateDriverPayrollPeriod !== 'function') return null;
  const isCustom = String(halfPeriod || '').toUpperCase() === 'CUSTOM' && customStartDate && customEndDate;
  const targetMonths = isCustom
    ? listYearMonthsInRange(customStartDate, customEndDate)
    : (monthKey ? [String(monthKey).slice(0, 7)] : []);
  const runCalc = async () => {
    let scopedRaw = Array.isArray(state?.rawEvents) && state.rawEvents.length ? state.rawEvents : [];
    const loadedMonthsSet = new Set(Array.isArray(state?._rawEventMonths) ? state._rawEventMonths : []);
    const missingRawMonths = targetMonths.filter(m => !loadedMonthsSet.has(m));
    if ((!scopedRaw.length || missingRawMonths.length) && !ctx?.isDemoMode && ctx?.supabase && targetMonths.length) {
      const fetchedRaw = await loadRawEventsOnDemand(ctx, {
        state,
        months: missingRawMonths.length ? missingRawMonths : targetMonths,
        startDate: isCustom ? customStartDate : '',
        endDate: isCustom ? customEndDate : '',
        attachToState: false,
        force
      }).catch(() => []);
      if (Array.isArray(fetchedRaw) && fetchedRaw.length) {
        scopedRaw = scopedRaw.length ? mergeAttendanceEventLists(scopedRaw, fetchedRaw) : fetchedRaw;
      }
      if (state && typeof state === 'object' && !state._rawEventsIncluded) {
        state._rawEventMonths = [...new Set([...loadedMonthsSet, ...targetMonths])].sort();
      }
    }
    return calculateDriverPayrollPeriod({
      monthKey,
      halfPeriod,
      customStartDate,
      customEndDate,
      drivers: eligibleDrivers,
      schedules: state?.driverSchedules || [],
      rawEvents: scopedRaw,
      reconciliations: state?.driverReconciliations || [],
      staffReviews: state?.staffReviews || [],
      adjustmentsByPeriod: state?.driverAdjustments,
      checksheetOverrides: state?.driverChecksheetOverrides || {},
      calendarDays: state?.calendarDays || [],
      settings: state?.settings
    });
  };
  const modeTag = (ctx?.isDemoMode || !ctx?.supabase) ? 'demo' : 'live';
  const drvSig = stableHashString(
    (Array.isArray(eligibleDrivers) ? eligibleDrivers : [])
      .map(d => String(d?.id || d?.employee_no || '').trim())
      .filter(Boolean)
      .sort()
      .join(',')
  );
  const customScope = isCustom ? `CUSTOM_${customStartDate}_sd_${customEndDate}` : '';
  const key = isCustom
    ? `${modeTag}|${customScope}|${drvSig}`
    : `${modeTag}|${monthKey}|${halfPeriod}|${drvSig}`;
  const targetPk = isCustom ? customScope : `${monthKey}|${halfPeriod}`;
  const periodRev = modeTag === 'live'
    ? (isCustom
        ? targetMonths.map(m => getDomainPeriodRev('driver_payroll', m)).filter(Boolean).join(',')
        : (getDomainPeriodRev('driver_payroll', targetPk) || getDomainPeriodRev('driver_payroll', monthKey)))
    : '';
  const coldImmutable = modeTag === 'live'
    ? (isCustom
        ? (targetMonths.length > 0 && targetMonths.every(m => isDomainPeriodCold('driver_payroll', m)))
        : (isDomainPeriodCold('driver_payroll', targetPk) || isDomainPeriodCold('driver_payroll', monthKey)))
    : false;
  const wmPart = modeTag === 'live' ? getDomainWatermarkSig('driver_payroll') : '';
  const dataSig = computeDriverPayrollDataSig(state, eligibleDrivers, {
    excludeRawLen: modeTag === 'live' && (Boolean(wmPart) || coldImmutable),
    monthKey,
    halfPeriod,
    customStartDate,
    customEndDate
  });
  const watermarkSig = `${wmPart}|${dataSig}`;
  const settingsSig = getDriverCalcSettingsSig(state?.settings);

  return driverPayrollStore.getOrFetch(key, runCalc, {
    force,
    watermarkSig,
    settingsSig,
    periodRev,
    coldImmutable,
    strictWatermark: !coldImmutable,
    onBackgroundUpdate,
    shouldPersist: val => Boolean(val && Array.isArray(val.summaryRows))
  });
}

export async function loadEmployeeAssistanceRecords(ctx, { force = false, onBackgroundUpdate = null } = {}) {
  if (ctx?.isDemoMode || !ctx?.supabase) {
    try {
      const raw = JSON.parse(localStorage.getItem('hrga_demo_employee_assistance_v1') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }
  const rows = await assistanceStore.getOrFetch('active', async () => {
    try {
      const qRes = await withTimeoutRace(
        ctx.supabase
          .from('employee_assistance_records')
          .select('id,employee_id,employee_no,norm_nik,employee_name,department,alert_type,alert_source,trigger_code,trigger_count,trigger_dates,period_key,follow_ups,feedback,feedback_date,notes,status,created_by,updated_by,created_at,updated_at')
          .neq('status', 'dismissed')
          .order('updated_at', { ascending: false }),
        DEFAULT_RPC_TIMEOUT_MS,
        { data: null, error: { message: 'Timeout' } }
      );
      if (!qRes?.error && Array.isArray(qRes?.data)) {
        return qRes.data;
      }
      const fallbackRes = await withTimeoutRace(
        ctx.supabase
          .from('employee_assistance_records')
          .select('employee_no,norm_nik,period_key,follow_ups,status'),
        DEFAULT_RPC_TIMEOUT_MS,
        { data: null, error: { message: 'Timeout' } }
      );
      if (!fallbackRes?.error && Array.isArray(fallbackRes?.data)) {
        return fallbackRes.data;
      }
    } catch {}
    return null;
  }, {
    force,
    watermarkSig: getDomainWatermarkSig('assistance'),
    settingsSig: getSettingsSig(),
    onBackgroundUpdate,
    shouldPersist: val => Array.isArray(val)
  });
  return Array.isArray(rows) ? rows : [];
}

export async function loadLewatHariReviewsMap(sb, startDate, endDate, { force = false } = {}) {
  if (!sb || typeof sb.from !== 'function' || !startDate || !endDate) return new Map();
  const cacheKey = `${startDate}|${endDate}`;
  const res = await lewatHariStore.getOrFetch(cacheKey, async () => {
    try {
      const query = sb
        .from('staff_attendance_reviews')
        .select('employee_no, work_date, final_code, check_in_time, check_out_time, reason, is_confirmed')
        .gte('work_date', startDate)
        .lte('work_date', endDate)
        .ilike('reason', `%${LEWAT_HARI_TAG}%`);
      const qRes = await Promise.resolve(query).then(r => r, () => null);
      if (!qRes?.error && Array.isArray(qRes?.data)) {
        const out = new Map();
        for (const row of qRes.data) {
          if (!row?.employee_no || !row?.work_date) continue;
          out.set(`${compactNik(row.employee_no)}|${String(row.work_date).slice(0, 10)}`, row);
        }
        return out;
      }
    } catch {}
    return null;
  }, { force });
  return res || new Map();
}

export async function fetchNextDayMorningPunchMap(sb, nextDates = [], employeeNos = []) {
  const out = new Map();
  if (!sb || typeof sb.from !== 'function') return out;
  const cleanDates = [...new Set((Array.isArray(nextDates) ? nextDates : [nextDates]).map(d => String(d || '').slice(0, 10)).filter(Boolean))];
  if (!cleanDates.length) return out;
  try {
    let q = sb
      .from('attendance_raw_events')
      .select('employee_no, work_date, check_in, check_out, source_type')
      .in('work_date', cleanDates);
    const cleanNiks = [...new Set((Array.isArray(employeeNos) ? employeeNos : []).map(x => String(x || '').trim()).filter(Boolean))];
    if (cleanNiks.length && cleanNiks.length <= 50) {
      q = q.in('employee_no', cleanNiks);
    }
    const res = await Promise.resolve(q).then(r => r, () => null);
    if (!res?.error && Array.isArray(res?.data)) {
      for (const ev of res.data) {
        if (!ev?.employee_no || !ev?.work_date) continue;
        const times = [String(ev.check_in || '').trim(), String(ev.check_out || '').trim()]
          .map(t => t.slice(0, 8))
          .filter(t => /^\d{2}:\d{2}/.test(t) && t < '12:00:00')
          .sort();
        if (!times.length) continue;
        const k = `${compactNik(ev.employee_no)}|${String(ev.work_date).slice(0, 10)}`;
        const prev = out.get(k);
        if (!prev || times[0] < prev) out.set(k, times[0].slice(0, 5));
      }
    }
  } catch {}
  return out;
}

const UTC_DAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function recomputeStaffSummaryCounts(days = []) {
  const counts = {
    H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0, P: 0,
    CT: 0, CI: 0, PC: 0, L: 0, DS: 0, PG: 0,
    MENUNGGU_PERSETUJUAN: 0, PENDING: 0
  };
  for (const d of days || []) {
    const c = String(d?.code || '').trim().toUpperCase();
    if (c === 'PERLU_PEMERIKSAAN_HR') counts.PENDING += 1;
    else if (Object.prototype.hasOwnProperty.call(counts, c)) counts[c] += 1;
  }
  return counts;
}

export function hydrateStaffComputedRpcPayload(data, settings = null, lewatHariMap = null) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.summaries)) return data;
  const effSettings = normalizeOpsSettings(settings || getCachedOpsSettings());
  const codeLookup = buildAttendanceCodeAliasLookup(effSettings);
  const win = data.window && typeof data.window === 'object' ? data.window : {};
  const holidaySet = new Set(Array.isArray(win.holidayDates) ? win.holidayDates : []);
  const dayMetaByDate = new Map();

  if (Array.isArray(win.dayMeta)) {
    for (const metaEntry of win.dayMeta) {
      if (!metaEntry || typeof metaEntry !== 'object') continue;
      const cleanIso = String(metaEntry.dateStr || metaEntry.work_date || '');
      if (!cleanIso) continue;
      const dt = new Date(`${cleanIso}T00:00:00Z`);
      const dow = Number.isNaN(dt.getTime()) ? 0 : dt.getUTCDay();
      const isSun = metaEntry.isSunday ?? (dow === 0);
      const isHol = Boolean(metaEntry.isHoliday) || holidaySet.has(cleanIso);
      if (isHol) holidaySet.add(cleanIso);
      metaEntry.dateStr = cleanIso;
      if (!('dayNum' in metaEntry)) metaEntry.dayNum = Number(cleanIso.slice(8, 10) || 0);
      if (!('monthNum' in metaEntry)) metaEntry.monthNum = Number(cleanIso.slice(5, 7) || 0);
      if (!('dayShort' in metaEntry)) metaEntry.dayShort = UTC_DAY_SHORT[dow];
      metaEntry.isSunday = Boolean(isSun);
      metaEntry.isHoliday = isHol;
      if (!('isOffDay' in metaEntry)) metaEntry.isOffDay = Boolean(isSun || isHol);
      dayMetaByDate.set(cleanIso, metaEntry);
    }
  } else {
    const rawDayMeta = win.dayMeta && typeof win.dayMeta === 'object' ? win.dayMeta : {};
    for (const iso of Array.isArray(win.dates) ? win.dates : []) {
      const cleanIso = String(iso || '');
      if (!cleanIso) continue;
      const metaEntry = rawDayMeta[cleanIso] || {};
      const dt = new Date(`${cleanIso}T00:00:00Z`);
      const dow = Number.isNaN(dt.getTime()) ? 0 : dt.getUTCDay();
      const isSun = Boolean(metaEntry.isSunday ?? (dow === 0));
      const isHol = Boolean(metaEntry.isHoliday) || holidaySet.has(cleanIso);
      if (isHol) holidaySet.add(cleanIso);
      dayMetaByDate.set(cleanIso, {
        dateStr: cleanIso,
        dayNum: metaEntry.dayNum ?? Number(cleanIso.slice(8, 10) || 0),
        monthNum: metaEntry.monthNum ?? Number(cleanIso.slice(5, 7) || 0),
        dayShort: metaEntry.dayShort ?? UTC_DAY_SHORT[dow],
        isSunday: isSun,
        isHoliday: isHol,
        isOffDay: Boolean(metaEntry.isOffDay ?? (isSun || isHol))
      });
    }
  }

  for (const s of data.summaries) {
    if (!s || !Array.isArray(s.days)) continue;
    const nk = compactNik(s.employee_no || '');
    const isReholzEmp = /REHOLZ|RADIN/i.test(String(s.company_entity || s.department || ''));
    let countsDirty = false;
    for (const d of s.days) {
      if (!d || typeof d !== 'object') continue;
      const iso = String(d.work_date || '');
      let m = dayMetaByDate.get(iso);
      if (!m && iso) {
        const dt = new Date(`${iso}T00:00:00Z`);
        const dow = Number.isNaN(dt.getTime()) ? 0 : dt.getUTCDay();
        m = {
          dateStr: iso,
          dayNum: Number(iso.slice(8, 10) || 0),
          monthNum: Number(iso.slice(5, 7) || 0),
          dayShort: UTC_DAY_SHORT[dow],
          isSunday: dow === 0,
          isHoliday: holidaySet.has(iso),
          isOffDay: dow === 0 || holidaySet.has(iso)
        };
        dayMetaByDate.set(iso, m);
      }
      if (!('dayNum' in d)) d.dayNum = m?.dayNum ?? Number(iso.slice(8, 10) || 0);
      if (!('dayShort' in d)) d.dayShort = m?.dayShort ?? '';
      d.isSunday = Boolean(('isSunday' in d ? d.isSunday : false) || m?.isSunday);
      d.isHoliday = Boolean(('isHoliday' in d ? d.isHoliday : false) || m?.isHoliday || holidaySet.has(iso));
      const rawCode = String(d.code || '').trim().toUpperCase();
      if (rawCode && rawCode !== '-' && rawCode !== '—' && rawCode !== 'PERLU_PEMERIKSAAN_HR' && rawCode !== 'MENUNGGU_PERSETUJUAN') {
        const isReholzRow = Boolean(d.source_type === 'radin_xlsx' || d.source_type === 'reholz_live' || isReholzEmp);
        const normCode = normalizeStaffAttendanceCode(rawCode, {
          isReholz: isReholzRow && !d.is_confirmed,
          settings: effSettings,
          lookup: codeLookup
        });
        if (normCode && normCode !== rawCode) {
          d.code = normCode;
          countsDirty = true;
        }
      }
      d.isOffDay = Boolean(
        ('isOffDay' in d ? d.isOffDay : false) ||
        d.isSunday ||
        d.isHoliday ||
        String(d.code || '').trim().toUpperCase() === 'OFF'
      );
      if (!('check_in' in d)) d.check_in = '';
      if (!('check_out' in d)) d.check_out = '';
      if (!('uploaded_check_in' in d)) d.uploaded_check_in = '';
      if (!('uploaded_check_out' in d)) d.uploaded_check_out = '';
      if (!('review_reason' in d)) d.review_reason = '';
      if (!('ruleFlags' in d)) d.ruleFlags = [];
      if (!('is_confirmed' in d)) d.is_confirmed = false;
      if (!('getsMealAllowance' in d)) d.getsMealAllowance = false;
      if (!('mealAmount' in d)) d.mealAmount = 0;
      if (!('mealOverridden' in d)) d.mealOverridden = false;
      if (!('mealReason' in d)) d.mealReason = '';
      if (!('overtimeHours' in d)) d.overtimeHours = 0;
      if (!('ekstraMealAmount' in d)) d.ekstraMealAmount = 0;

      const lhRev = lewatHariMap instanceof Map ? lewatHariMap.get(`${nk}|${iso}`) : null;
      const isLh = Boolean(d.isLewatHari || d.isOvernight || isLewatHariReason(d.review_reason) || lhRev);
      if (lhRev) {
        if (lhRev.check_out_time) d.check_out = String(lhRev.check_out_time).slice(0, 8);
        if (lhRev.check_in_time && !d.check_in) d.check_in = String(lhRev.check_in_time).slice(0, 8);
        if (lhRev.reason) d.review_reason = lhRev.reason;
      }
      d.isLewatHari = isLh;
      d.isOvernight = isLh;
    }
    if (countsDirty && s.counts) {
      s.counts = { ...s.counts, ...recomputeStaffSummaryCounts(s.days) };
    }
  }
  return data;
}

export function hydrateStaffMealRpcPayload(data, settings = null, lewatHariMap = null) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.rows)) return data;
  const effSettings = normalizeOpsSettings(settings || getCachedOpsSettings());
  const attCfg = effSettings.attendance;
  const win = data.window && typeof data.window === 'object' ? data.window : {};
  const holidaySet = new Set(Array.isArray(win.holidayDates) ? win.holidayDates : []);
  const dayMetaByDate = new Map();

  if (Array.isArray(win.dayMeta)) {
    for (const metaEntry of win.dayMeta) {
      if (!metaEntry || typeof metaEntry !== 'object') continue;
      const iso = String(metaEntry.dateStr || metaEntry.work_date || '');
      if (!iso) continue;
      const dt = new Date(`${iso}T00:00:00Z`);
      const dow = Number.isNaN(dt.getTime()) ? 0 : dt.getUTCDay();
      const isSun = Boolean(metaEntry.isSunday ?? (dow === 0));
      const isHol = Boolean(metaEntry.isHoliday) || holidaySet.has(iso);
      if (isHol) holidaySet.add(iso);
      metaEntry.dateStr = iso;
      if (!('dayNum' in metaEntry)) metaEntry.dayNum = Number(iso.slice(8, 10) || 0);
      if (!('monthNum' in metaEntry)) metaEntry.monthNum = Number(iso.slice(5, 7) || 0);
      if (!('dayShort' in metaEntry)) metaEntry.dayShort = UTC_DAY_SHORT[dow];
      metaEntry.isSunday = isSun;
      metaEntry.isHoliday = isHol;
      metaEntry.isOffDay = Boolean(metaEntry.isOffDay || isSun || isHol);
      dayMetaByDate.set(iso, metaEntry);
    }
  }

  const dailyBuckets = new Map();
  let grandEligibleDays = 0;
  let grandAmount = 0;
  let grandEkstra = 0;
  let grandCombined = 0;

  const nonWorkingCodes = new Set(['S', 'I', 'A', 'CT', 'CI', 'PC', 'DS', 'PG', 'L', 'OFF']);

  for (const r of data.rows) {
    if (!r || typeof r !== 'object') continue;
    const nk = compactNik(r.employee_no || '');
    const rNameKey = normKey(r.employee_name || '');
    const mealEx = Array.isArray(attCfg.mealExceptions)
      ? attCfg.mealExceptions.find(x =>
          (nk && x.employee_no && compactNik(x.employee_no) === nk) ||
          (rNameKey && x.full_name && normKey(x.full_name) === rNameKey)
        ) || null
      : null;
    const isReholzSby = attCfg.exemptReholzSurabayaFromMeal !== false &&
      /REHOLZ|RADIN/i.test(String(r.company_entity || r.department || '')) &&
      /SURABAYA/i.test(String(r.home_base || ''));
    const exBlocksEkstra = mealEx ? (mealEx.mode === 'none' && !mealEx.includeEkstraMeal) : isReholzSby;

    let empEligible = 0;
    let empAmount = 0;
    let empEkstra = 0;

    if (Array.isArray(r.days)) {
      for (const d of r.days) {
        if (!d || typeof d !== 'object') continue;
        const iso = String(d.work_date || '');
        let m = dayMetaByDate.get(iso);
        if (!m && iso) {
          const dt = new Date(`${iso}T00:00:00Z`);
          const dow = Number.isNaN(dt.getTime()) ? 0 : dt.getUTCDay();
          m = {
            dateStr: iso,
            dayNum: Number(iso.slice(8, 10) || 0),
            monthNum: Number(iso.slice(5, 7) || 0),
            dayShort: UTC_DAY_SHORT[dow],
            dow,
            isSunday: dow === 0,
            isHoliday: holidaySet.has(iso),
            isOffDay: dow === 0 || holidaySet.has(iso)
          };
          dayMetaByDate.set(iso, m);
        }
        const dt = iso ? new Date(`${iso}T00:00:00Z`) : null;
        const dow = m?.dow ?? d.dow ?? (dt && !Number.isNaN(dt.getTime()) ? dt.getUTCDay() : 1);
        if (!('dayNum' in d)) d.dayNum = m?.dayNum ?? Number(iso.slice(8, 10) || 0);
        if (!('monthNum' in d)) d.monthNum = m?.monthNum ?? Number(iso.slice(5, 7) || 0);
        if (!('dayShort' in d)) d.dayShort = m?.dayShort ?? UTC_DAY_SHORT[dow];
        if (!('check_in' in d)) d.check_in = '';
        if (!('check_out' in d)) d.check_out = '';
        if (!('reason' in d)) d.reason = '';
        if (!('overtimeHours' in d)) d.overtimeHours = 0;

        const lhRev = lewatHariMap instanceof Map ? lewatHariMap.get(`${nk}|${iso}`) : null;
        const isLewatHari = Boolean(d.isLewatHari || d.isOvernight || isLewatHariReason(d.reason || d.review_reason) || lhRev);
        if (lhRev) {
          if (lhRev.check_out_time) d.check_out = String(lhRev.check_out_time).slice(0, 8);
          if (lhRev.check_in_time && !d.check_in) d.check_in = String(lhRev.check_in_time).slice(0, 8);
          if (lhRev.reason) d.reason = lhRev.reason;
        }
        d.isLewatHari = isLewatHari;
        d.isOvernight = isLewatHari;

        const rawAttUp = String(d.attCode || '').trim().toUpperCase();
        const isReholzMealRow = Boolean(d.source_type === 'radin_xlsx' || d.source_type === 'reholz_live' || /REHOLZ|RADIN/i.test(String(r.company_entity || r.department || '')));
        const codeUp = (rawAttUp && rawAttUp !== '-' && rawAttUp !== '—' && rawAttUp !== 'PERLU_PEMERIKSAAN_HR' && rawAttUp !== 'MENUNGGU_PERSETUJUAN')
          ? (normalizeStaffAttendanceCode(rawAttUp, { isReholz: isReholzMealRow && !d.manualOverride, settings: effSettings }) || rawAttUp)
          : rawAttUp;
        if (codeUp && codeUp !== rawAttUp) {
          d.attCode = codeUp;
        }
        const isSun = Boolean(d.isSunday ?? m?.isSunday);
        const isHol = Boolean(d.isHoliday || m?.isHoliday || holidaySet.has(iso));
        const isOff = Boolean(d.isOffDay || isSun || isHol || codeUp === 'OFF');

        d.isSunday = isSun;
        d.isHoliday = isHol;
        d.isOffDay = isOff;

        if (isOff) {
          d.eligible = false;
          d.amount = 0;
          d.mealAmount = 0;
          d.ekstraMealAmount = 0;
          d.overtimeMealAmount = 0;
          d.combinedAmount = 0;
          d.overtimeHours = 0;
          d.ekstraUnits = 0;
          d.attCode = 'OFF';
          d.reason = 'Libur';
        } else {
          const isAbsence = nonWorkingCodes.has(codeUp);
          let eligible = (!d.manualOverride && isAbsence) ? false : Boolean(d.eligible);
          let amt = (!d.manualOverride && isAbsence) ? 0 : Math.round(Number(d.amount ?? d.mealAmount ?? 0));
          const hasCompletePunch = attCfg.mealRequireCheckout === false
            ? Boolean(d.check_in || d.check_out)
            : Boolean(d.check_in && d.check_out);

          // For overnight [LEWAT_HARI] edits where SQL may have treated early morning check_out as PA/forfeit, recalculate meal eligibility safely
          if (isLewatHari && !isAbsence && hasCompletePunch && !exBlocksEkstra && !eligible) {
            const synthEmp = {
              employee_no: r.employee_no,
              full_name: r.employee_name,
              department: r.department,
              home_base: r.home_base,
              company_entity: r.company_entity
            };
            const synthSched = resolveStaffWorkSchedule(synthEmp, iso, effSettings);
            const arrEval = evaluateStaffArrivalStatus({ checkInTime: d.check_in, scheduleStart: d.scheduleStart || synthSched.startTime || '07:30', settings: effSettings });
            const depEval = evaluateStaffDepartureStatus({ checkOutTime: d.check_out, scheduleEnd: d.scheduleEnd || synthSched.endTime || (dow === 6 ? '12:00' : '17:00'), workDate: iso, isOvernight: true, settings: effSettings });
            const resolved = resolveStaffDayMealEligibility({
              employee: synthEmp,
              workDate: iso,
              dow,
              isOffDay: false,
              attCode: codeUp || 'H',
              checkIn: d.check_in,
              checkOut: d.check_out,
              arrivalEval: arrEval,
              departureEval: depEval,
              settings: effSettings
            });
            eligible = Boolean(resolved.eligible);
            amt = Math.round(Number(resolved.amount || 0));
          }

          let otHours = 0;
          let eksAmt = 0;
          const isDriverRow = Boolean(r.is_driver) || /SOPIR|DRIVER/i.test(String(r.position || '')) || /SOPIR|DRIVER/i.test(String(r.department || ''));
          const drvBlocksEkstra = isDriverRow && effSettings.driver?.driverEkstraMealEnabled !== true;
          if (!isAbsence && hasCompletePunch) {
            if (d.check_in && d.check_out) {
              otHours = computeStaffDayOvertimeHours({
                isOffDay: false,
                isSaturday: dow === 6,
                checkIn: d.check_in,
                checkOut: d.check_out,
                scheduleEnd: d.scheduleEnd || (dow === 6 ? '12:00' : '17:00'),
                isOvernight: isLewatHari,
                settings: effSettings
              });
            } else {
              otHours = Number(d.overtimeHours || 0);
            }
            if (!exBlocksEkstra && !drvBlocksEkstra && attCfg.ekstraMealEnabled !== false) {
              eksAmt = calculateEkstraMeal(otHours, effSettings);
            }
          }

          d.eligible = eligible;
          d.attCode = String(d.attCode || '') || '-';
          d.amount = amt;
          d.mealAmount = amt;
          d.overtimeHours = otHours;
          d.ekstraMealAmount = eksAmt;
          d.overtimeMealAmount = eksAmt;
          d.combinedAmount = amt + eksAmt;
          d.ekstraUnits = calculateEkstraMealUnits(d, effSettings);

          if (eligible) empEligible += 1;
          empAmount += amt;
          empEkstra += eksAmt;

          if (iso) {
            const b = dailyBuckets.get(iso) || { eligibleCount: 0, totalAmount: 0, ekstraMealCount: 0, totalEkstraMealAmount: 0, totalCombinedAmount: 0 };
            if (eligible) b.eligibleCount += 1;
            b.totalAmount += amt;
            if (eksAmt > 0) b.ekstraMealCount += 1;
            b.totalEkstraMealAmount += eksAmt;
            b.totalCombinedAmount += amt + eksAmt;
            dailyBuckets.set(iso, b);
          }
        }
      }

      r.totalEligibleDays = empEligible;
      r.totalAmount = empAmount;
      r.totalMealAmount = empAmount;
      r.totalEkstraMealAmount = empEkstra;
      r.totalOvertimeMealAmount = empEkstra;
      r.totalCombinedAmount = empAmount + empEkstra;
    }

    grandEligibleDays += Number(r.totalEligibleDays || 0);
    grandAmount += Number(r.totalAmount || 0);
    grandEkstra += Number(r.totalEkstraMealAmount || 0);
    grandCombined += Number(r.totalCombinedAmount ?? ((r.totalAmount || 0) + (r.totalEkstraMealAmount || 0)));
  }

  if (Array.isArray(data.dailyTotals)) {
    for (const dt of data.dailyTotals) {
      if (!dt || typeof dt !== 'object') continue;
      const b = dailyBuckets.get(String(dt.dateStr || '')) || { eligibleCount: 0, totalAmount: 0, ekstraMealCount: 0, totalEkstraMealAmount: 0, totalCombinedAmount: 0 };
      dt.eligibleCount = b.eligibleCount;
      dt.totalAmount = b.totalAmount;
      dt.ekstraMealCount = b.ekstraMealCount;
      dt.totalEkstraMealAmount = b.totalEkstraMealAmount;
      dt.totalCombinedAmount = b.totalCombinedAmount;
    }
  }

  if ('grandTotalEligibleDays' in data) data.grandTotalEligibleDays = grandEligibleDays;
  if ('grandTotalAmount' in data) data.grandTotalAmount = grandAmount;
  if ('grandTotalEkstraMealAmount' in data) data.grandTotalEkstraMealAmount = grandEkstra;
  if ('grandTotalCombinedAmount' in data) data.grandTotalCombinedAmount = grandCombined;
  return data;
}

const DEFAULT_RPC_TIMEOUT_MS = 15000;

export async function withTimeoutRace(promiseOrFn, timeoutMs = DEFAULT_RPC_TIMEOUT_MS, timeoutValue = null) {
  const targetPromise = typeof promiseOrFn === 'function' ? Promise.resolve().then(promiseOrFn) : Promise.resolve(promiseOrFn);
  const ms = Number(timeoutMs);
  if (!Number.isFinite(ms) || ms <= 0) {
    return targetPromise.catch(() => timeoutValue);
  }
  let timer = null;
  try {
    const safePromise = targetPromise.catch(() => timeoutValue);
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => resolve(timeoutValue), ms);
    });
    return await Promise.race([safePromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function safeRpcCall(sb, fnName, params, { timeoutMs = DEFAULT_RPC_TIMEOUT_MS } = {}) {
  if (!sb || typeof sb.rpc !== 'function') return Promise.resolve(null);
  try {
    return withTimeoutRace(
      sb.rpc(fnName, params),
      timeoutMs,
      { data: null, error: { message: `Permintaan ${fnName} melebihi batas waktu.`, isTimeout: true } }
    );
  } catch {
    return Promise.resolve(null);
  }
}

let _lastOpsOutboxCtx = null;

async function handleOutboxFlushedBatch({ ctx: flushCtx, tables = [], periodKeys = [], flushedItems = [] } = {}) {
  const effCtx = flushCtx || _lastOpsOutboxCtx;
  const tblSet = new Set(tables || []);
  const pKeys = Array.isArray(periodKeys) && periodKeys.length ? periodKeys : null;
  const staffPairs = [];
  let hasDriverSettingFlush = false;
  if (opsStateCache && effCtx) {
    for (const it of flushedItems || []) {
      if (it?.table === 'portal_settings' && it?.op === 'upsert_setting_month' && it?.mergedMonthMap && it?.payload?.ym) {
        hasDriverSettingFlush = true;
        const merged = mergeDriverChecksheetOverrideMaps(opsStateCache.driverChecksheetOverrides || {}, it.mergedMonthMap);
        opsStateCache.driverChecksheetOverrides = merged;
        if (it.payload.key && it.updatedAt) {
          if (!opsStateCache._settingsUpdatedAt || typeof opsStateCache._settingsUpdatedAt !== 'object') {
            opsStateCache._settingsUpdatedAt = {};
          }
          opsStateCache._settingsUpdatedAt[it.payload.key] = String(it.updatedAt);
        }
      }
      if ((it?.table === 'staff_attendance_reviews' || it?.table === 'staff_meal_overrides') && it?.payload?.employee_no && it?.payload?.work_date) {
        staffPairs.push({
          employee_no: it.payload.employee_no,
          work_date: String(it.payload.work_date).slice(0, 10)
        });
      }
      if (it?.table === 'portal_settings' && String(it?.payload?.key || '').startsWith('hrga_driver_')) {
        hasDriverSettingFlush = true;
      }
    }
    syncOpsStateCache(opsStateCache, effCtx);
  } else {
    for (const it of flushedItems || []) {
      if ((it?.table === 'staff_attendance_reviews' || it?.table === 'staff_meal_overrides') && it?.payload?.employee_no && it?.payload?.work_date) {
        staffPairs.push({
          employee_no: it.payload.employee_no,
          work_date: String(it.payload.work_date).slice(0, 10)
        });
      }
      if (it?.table === 'portal_settings' && String(it?.payload?.key || '').startsWith('hrga_driver_')) {
        hasDriverSettingFlush = true;
      }
    }
  }
  if (tblSet.has('staff_attendance_reviews') || tblSet.has('staff_meal_overrides')) {
    invalidateStaffReportAndMealCaches({ periodKeys: pKeys, evictIdb: true });
    if (staffPairs.length && effCtx?.supabase) {
      void patchStaffComputedCells(effCtx.supabase, staffPairs, { forceFallbackInvalidate: true }).catch(() => {});
    } else {
      invalidateStaffRpcCaches({ periodKeys: pKeys, evictIdb: true });
    }
    if (tblSet.has('staff_attendance_reviews')) {
      const years = [...new Set(staffPairs.map(p => p.work_date.slice(0, 4)).filter(y => /^\d{4}$/.test(y)))];
      invalidatePaWorkspaceCaches({ years: years.length ? years : null, evictIdb: true });
      invalidateDriverPayrollCache({ periodKeys: pKeys, evictIdb: true });
    }
    broadcastCacheInvalidation(['staff_comp', 'staff_meal', ...(tblSet.has('staff_attendance_reviews') ? ['pa', 'driver_payroll'] : [])], 'outbox-flush');
  }
  if (hasDriverSettingFlush || tblSet.has('driver_daily_schedules') || tblSet.has('driver_attendance_reconciliations')) {
    invalidateDriverPayrollCache({ periodKeys: pKeys, evictIdb: true });
    broadcastCacheInvalidation(['driver', 'driver_payroll'], 'outbox-flush-driver');
  }
}

export function initOpsOutboxAutoFlush(getCtxFn = null) {
  const effGetter = typeof getCtxFn === 'function' ? getCtxFn : () => _lastOpsOutboxCtx;
  return startOutboxAutoFlush(effGetter, { onAfterFlush: handleOutboxFlushedBatch });
}

export async function callStaffComputedRpc(sb, { startDate, endDate, entity = 'ALL', mode = 'full', force = false, timeoutMs = DEFAULT_RPC_TIMEOUT_MS, onBackgroundUpdate = null } = {}) {
  if (!sb || typeof sb.rpc !== 'function' || !startDate || !endDate) return null;
  await loadOutboxQueue().catch(() => []);
  const normEntity = entity || 'ALL';
  const normMode = mode || 'full';
  const key = `${startDate}|${endDate}|${normEntity}|${normMode}`;
  const effSettings = getCachedOpsSettings();
  const startPk = getStaffPayrollPeriodKeyForDate(startDate, effSettings);
  const endPk = getStaffPayrollPeriodKeyForDate(endDate, effSettings);
  const targetPk = (startPk === endPk || normMode === 'report') ? endPk : '';
  const periodRev = targetPk ? getDomainPeriodRev('staff_comp', targetPk) : '';
  const coldImmutable = Boolean(targetPk && normMode === 'report' && isDomainPeriodCold('staff_comp', targetPk));
  const wmSig = getDomainWatermarkSig('staff_comp');
  const calcSetSig = getStaffCalcSettingsSig(effSettings);
  const windowMetaSig = `${wmSig}|${calcSetSig}`;
  if (!force) {
    const sliced = sliceStaffCompFromWindowCache({
      startDate,
      endDate,
      entity: normEntity,
      mode: normMode,
      metaSig: windowMetaSig
    });
    if (sliced) {
      return applyOutboxToStaffComputed(sliced);
    }
    for (const [inKey, inEntry] of _staffCompWindowInflight.entries()) {
      if (inKey === key) continue;
      if (inEntry.entity === normEntity && inEntry.mode === normMode && inEntry.metaSig === windowMetaSig
        && inEntry.startDate <= startDate && inEntry.endDate >= endDate) {
        const awaited = await inEntry.promise.catch(() => null);
        if (awaited && Array.isArray(awaited.summaries)) {
          const slicedAwaited = sliceStaffCompFromWindowCache({
            startDate,
            endDate,
            entity: normEntity,
            mode: normMode,
            metaSig: windowMetaSig
          });
          if (slicedAwaited) return applyOutboxToStaffComputed(slicedAwaited);
        }
      }
    }
  }
  const fetchPromise = staffCompStore.getOrFetch(key, async () => {
    let rpcRes = await safeRpcCall(sb, 'get_staff_attendance_computed_rpc', {
      p_start_date: startDate,
      p_end_date: endDate,
      p_entity: normEntity,
      p_mode: normMode
    }, { timeoutMs });
    if (rpcRes?.error && isMissingOpsRpcError(rpcRes.error)) {
      rpcRes = await safeRpcCall(sb, 'get_staff_attendance_computed_rpc', {
        p_start_date: startDate,
        p_end_date: endDate,
        p_entity: normEntity
      }, { timeoutMs });
    }
    if (!rpcRes?.error && rpcRes?.data && Array.isArray(rpcRes.data.summaries)) {
      const ver = String(rpcRes.data.version || '');
      const hasNativeLewatHari = /^v3[2-9]$/.test(ver);
      const lhMap = hasNativeLewatHari
        ? null
        : await loadLewatHariReviewsMap(sb, startDate, endDate, { force });
      return hydrateStaffComputedRpcPayload(rpcRes.data, getCachedOpsSettings(), lhMap);
    }
    return null;
  }, {
    force,
    watermarkSig: wmSig,
    settingsSig: calcSetSig,
    periodRev,
    coldImmutable,
    onBackgroundUpdate,
    shouldPersist: val => Boolean(val && Array.isArray(val.summaries))
  });
  _staffCompWindowInflight.set(key, {
    startDate,
    endDate,
    entity: normEntity,
    mode: normMode,
    metaSig: windowMetaSig,
    promise: fetchPromise
  });
  const res = await fetchPromise.finally(() => {
    const cur = _staffCompWindowInflight.get(key);
    if (cur && cur.promise === fetchPromise) _staffCompWindowInflight.delete(key);
  });
  if (res && Array.isArray(res.summaries)) {
    recordStaffCompWindowCache(key, res, windowMetaSig);
  }
  return res ? applyOutboxToStaffComputed({
    ...res,
    summaries: res.summaries.map(sum => ({ ...sum, days: (sum.days || []).map(d => ({ ...d })) }))
  }) : null;
}

export async function callStaffMealRpc(sb, { anchorDate, endDate = '', entity = 'ALL', force = false, timeoutMs = DEFAULT_RPC_TIMEOUT_MS, onBackgroundUpdate = null } = {}) {
  if (!sb || typeof sb.rpc !== 'function' || !anchorDate) return null;
  await loadOutboxQueue().catch(() => []);
  const normEntity = entity || 'ALL';
  const cleanEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(endDate || '').trim()) ? String(endDate).trim() : '';
  const key = `${anchorDate}|${cleanEnd}|${normEntity}`;
  const effSettings = getCachedOpsSettings();
  const mealPk = getStaffPayrollPeriodKeyForDate(cleanEnd || anchorDate, effSettings);
  const periodRev = mealPk ? getDomainPeriodRev('staff_meal', mealPk) : '';
  const coldImmutable = Boolean(mealPk && isDomainPeriodCold('staff_meal', mealPk));
  const res = await staffMealStore.getOrFetch(key, async () => {
    const rpcRes = await safeRpcCall(sb, 'get_staff_meal_report_rpc', {
      p_anchor_date: anchorDate,
      p_entity: normEntity,
      p_end_date: cleanEnd || null
    }, { timeoutMs });
    if (!rpcRes?.error && rpcRes?.data && Array.isArray(rpcRes.data.rows)) {
      const winStart = rpcRes.data.window?.startDate || '';
      const winEnd = rpcRes.data.window?.endDate || '';
      const ver = String(rpcRes.data.version || '');
      const hasNativeLewatHari = /^v3[2-9]$/.test(ver);
      const lhMap = (!hasNativeLewatHari && winStart && winEnd)
        ? await loadLewatHariReviewsMap(sb, winStart, winEnd, { force })
        : null;
      return hydrateStaffMealRpcPayload(rpcRes.data, getCachedOpsSettings(), lhMap);
    }
    return null;
  }, {
    force,
    watermarkSig: getDomainWatermarkSig('staff_meal'),
    settingsSig: getStaffCalcSettingsSig(effSettings),
    periodRev,
    coldImmutable,
    onBackgroundUpdate,
    shouldPersist: val => Boolean(val && Array.isArray(val.rows))
  });
  return res ? applyOutboxToStaffMeal(res, getCachedOpsSettings()) : null;
}

function overlayComputedDayCell(prevDay = {}, incomingDay = {}, { mode = 'full', isReholzEmp = false, settings = DEFAULT_OPS_SETTINGS, codeLookup = null } = {}) {
  const workDate = String(incomingDay?.work_date || prevDay?.work_date || '').slice(0, 10);
  const dt = workDate ? new Date(`${workDate}T00:00:00Z`) : null;
  const dow = dt && !Number.isNaN(dt.getTime()) ? dt.getUTCDay() : 1;
  const metaBase = {
    work_date: workDate,
    dayNum: prevDay?.dayNum ?? (workDate ? Number(workDate.slice(8, 10) || 0) : 0),
    dayShort: prevDay?.dayShort || UTC_DAY_SHORT[dow] || '',
    isSunday: Boolean(('isSunday' in (incomingDay || {})) ? incomingDay.isSunday : (prevDay?.isSunday ?? (dow === 0))),
    isHoliday: Boolean(('isHoliday' in (incomingDay || {})) ? incomingDay.isHoliday : prevDay?.isHoliday),
    isOffDay: Boolean(('isOffDay' in (incomingDay || {})) ? incomingDay.isOffDay : prevDay?.isOffDay)
  };
  let next;
  if (mode === 'report') {
    next = {
      ...(prevDay && typeof prevDay === 'object' ? prevDay : {}),
      ...metaBase,
      ...(incomingDay && typeof incomingDay === 'object' ? incomingDay : {})
    };
  } else if (mode === 'manage') {
    next = {
      ...COMP_DAY_DEFAULTS,
      ...metaBase,
      ...(prevDay?.source_type ? { source_type: prevDay.source_type } : {}),
      ...(incomingDay && typeof incomingDay === 'object' ? incomingDay : {})
    };
    if (!Array.isArray(next.ruleFlags)) next.ruleFlags = [];
  } else {
    next = {
      ...COMP_DAY_DEFAULTS,
      ...metaBase,
      ...(prevDay && typeof prevDay === 'object' ? prevDay : {}),
      ...(incomingDay && typeof incomingDay === 'object' ? incomingDay : {})
    };
    if (!Array.isArray(next.ruleFlags)) next.ruleFlags = [];
  }
  const rawCode = String(next.code || '').trim().toUpperCase();
  if (rawCode && rawCode !== '-' && rawCode !== '—' && rawCode !== 'PERLU_PEMERIKSAAN_HR' && rawCode !== 'MENUNGGU_PERSETUJUAN') {
    const isReholzRow = Boolean(next.source_type === 'radin_xlsx' || next.source_type === 'reholz_live' || isReholzEmp);
    const normCode = normalizeStaffAttendanceCode(rawCode, {
      isReholz: isReholzRow && !next.is_confirmed,
      settings,
      lookup: codeLookup
    });
    if (normCode) next.code = normCode;
  }
  next.isOffDay = Boolean(
    ('isOffDay' in (incomingDay || {}) ? incomingDay.isOffDay : prevDay?.isOffDay) ||
    next.isSunday ||
    next.isHoliday ||
    String(next.code || '').trim().toUpperCase() === 'OFF'
  );
  const isLh = Boolean(next.isLewatHari || next.isOvernight || isLewatHariReason(next.review_reason || ''));
  next.isLewatHari = isLh;
  next.isOvernight = isLh;
  return next;
}

function patchStaffComputedPayloadCells(payload, cellByEmpDate, { mode = 'manage', settings = DEFAULT_OPS_SETTINGS, codeLookup = null } = {}) {
  if (!payload || !Array.isArray(payload.summaries) || !cellByEmpDate.size) return { payload, touchedCount: 0 };
  let touchedCount = 0;
  let anyChanged = false;
  const nextSummaries = payload.summaries.map(sum => {
    if (!sum || !Array.isArray(sum.days)) return sum;
    const nk = compactNik(sum.employee_no || '');
    if (!nk) return sum;
    const isReholzEmp = /REHOLZ|RADIN/i.test(String(sum.company_entity || sum.department || ''));
    let empTouched = false;
    const nextDays = sum.days.map(d => {
      if (!d || !d.work_date) return d;
      const wd = String(d.work_date).slice(0, 10);
      const cell = cellByEmpDate.get(`${nk}|${wd}`);
      if (!cell) return d;
      empTouched = true;
      touchedCount += 1;
      return overlayComputedDayCell(d, cell, { mode, isReholzEmp, settings, codeLookup });
    });
    if (!empTouched) return sum;
    anyChanged = true;
    return recomputeStaffSummaryMetrics({ ...sum, days: nextDays }, settings?.attendance || settings);
  });
  if (!anyChanged) return { payload, touchedCount: 0 };
  return { payload: { ...payload, summaries: nextSummaries }, touchedCount };
}

export function applyLocalStaffCellPatchesToStores(cellPatches = [], { settings = null, modes = ['manage'], persist = true } = {}) {
  const list = Array.isArray(cellPatches) ? cellPatches : [];
  if (!list.length) return { patchedStores: 0, patchedCells: 0, periodKeys: [] };
  const effSettings = normalizeOpsSettings(settings || getCachedOpsSettings());
  const attSettings = effSettings.attendance || {};
  const modeSet = Array.isArray(modes) && modes.length ? new Set(modes) : null;
  const patchMap = new Map();
  const touchedDates = new Set();
  const periodKeysSet = new Set();

  for (const p of list) {
    const nk = compactNik(p?.employee_no || p?.nik || '');
    const wd = String(p?.work_date || p?.workDate || '').slice(0, 10);
    if (!nk || !/^\d{4}-\d{2}-\d{2}$/.test(wd)) continue;
    patchMap.set(`${nk}|${wd}`, p);
    touchedDates.add(wd);
    const pk = getStaffPayrollPeriodKeyForDate(wd, effSettings);
    if (pk) periodKeysSet.add(pk);
  }
  if (!patchMap.size) return { patchedStores: 0, patchedCells: 0, periodKeys: [] };

  const appliesToWindow = (startDate, endDate, mode) => {
    if (modeSet && !modeSet.has(mode)) return false;
    if (!startDate || !endDate) return false;
    for (const wd of touchedDates) {
      if (wd >= startDate && wd <= endDate) return true;
    }
    return false;
  };

  let patchedStores = 0;
  let patchedCells = 0;
  const applyLocalPatchToPayload = payload => {
    if (!payload || !Array.isArray(payload.summaries)) return { payload, touched: 0 };
    let empAny = false;
    let count = 0;
    const nextSummaries = payload.summaries.map(sum => {
      if (!sum || !Array.isArray(sum.days)) return sum;
      const nk = compactNik(sum.employee_no || '');
      let rowDirty = false;
      const nextDays = sum.days.map(d => {
        const wd = String(d?.work_date || '').slice(0, 10);
        const p = nk && wd ? patchMap.get(`${nk}|${wd}`) : null;
        if (!p) return d;
        rowDirty = true;
        count += 1;
        const patchedDay = { ...d };
        if ('code' in p && p.code !== undefined) patchedDay.code = p.code;
        if ('check_in' in p && p.check_in !== undefined) patchedDay.check_in = p.check_in;
        if ('check_out' in p && p.check_out !== undefined) patchedDay.check_out = p.check_out;
        if ('is_confirmed' in p && p.is_confirmed !== undefined) patchedDay.is_confirmed = Boolean(p.is_confirmed);
        if ('isLewatHari' in p && typeof p.isLewatHari === 'boolean') {
          patchedDay.isLewatHari = p.isLewatHari;
          patchedDay.isOvernight = p.isLewatHari;
        }
        if ('review_reason' in p && p.review_reason !== undefined) patchedDay.review_reason = p.review_reason;
        if ('mealRow' in p) {
          patchedDay.mealOverridden = Boolean(p.mealRow);
          if (p.mealRow) {
            patchedDay.getsMealAllowance = Boolean(p.mealRow.eligible);
            patchedDay.mealReason = p.mealRow.reason || patchedDay.mealReason || '';
          } else {
            patchedDay.mealReason = p.review_reason || '';
          }
        }
        return patchedDay;
      });
      if (!rowDirty) return sum;
      empAny = true;
      return recomputeStaffSummaryMetrics({ ...sum, days: nextDays }, attSettings);
    });
    return empAny ? { payload: { ...payload, summaries: nextSummaries }, touched: count } : { payload, touched: 0 };
  };

  for (const [key, entry] of staffCompStore.entries()) {
    if (!entry?.data || !Array.isArray(entry.data.summaries)) continue;
    const [winStart = '', winEnd = '', , winMode = 'full'] = String(key || '').split('|');
    if (!appliesToWindow(winStart, winEnd, winMode)) continue;
    const res = applyLocalPatchToPayload(entry.data);
    if (res.touched > 0) {
      patchedStores += 1;
      patchedCells += res.touched;
      staffCompStore.set(key, res.payload, {
        watermarkSig: entry.watermarkSig,
        settingsSig: entry.settingsSig,
        periodRev: entry.periodRev,
        coldImmutable: entry.coldImmutable,
        persist
      });
    }
  }
  for (const [key, wEntry] of _staffCompWindowCache.entries()) {
    if (!wEntry?.value || !appliesToWindow(wEntry.startDate, wEntry.endDate, wEntry.mode || 'full')) continue;
    const res = applyLocalPatchToPayload(wEntry.value);
    if (res.touched > 0) {
      _staffCompWindowCache.set(key, { ...wEntry, value: res.payload, savedAt: Date.now() });
    }
  }
  if (patchedStores > 0) {
    bumpOpsDataRevision();
  }
  return { patchedStores, patchedCells, periodKeys: [...periodKeysSet] };
}

export async function patchStaffComputedCells(sb, pairs = [], {
  entity = '',
  mode = '',
  settings = null,
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  forceFallbackInvalidate = true
} = {}) {
  const pairByKey = new Map();
  const touchedDates = new Set();
  for (const item of Array.isArray(pairs) ? pairs : []) {
    const empNo = String(item?.employee_no || item?.nik || '').trim();
    const nk = compactNik(empNo);
    const wd = String(item?.work_date || item?.workDate || '').slice(0, 10);
    if (!nk || !/^\d{4}-\d{2}-\d{2}$/.test(wd)) continue;
    if (!pairByKey.has(`${nk}|${wd}`)) {
      pairByKey.set(`${nk}|${wd}`, { employee_no: empNo, work_date: wd });
      touchedDates.add(wd);
    }
  }
  const cleanPairs = [...pairByKey.values()];
  if (!cleanPairs.length) return { ok: true, patchedCells: 0, patchedStores: 0 };

  const effSettings = normalizeOpsSettings(settings || getCachedOpsSettings());
  const codeLookup = buildAttendanceCodeAliasLookup(effSettings);
  const touchedPeriodKeys = [...new Set([...touchedDates].map(d => getStaffPayrollPeriodKeyForDate(d, effSettings)).filter(Boolean))];

  const keyCoversAnyDate = key => {
    const [ws = '', we = '', ent = 'ALL', mod = 'full'] = String(key || '').split('|');
    if (entity && ent !== entity) return false;
    if (mode && mod !== mode) return false;
    if (!ws || !we) return false;
    for (const wd of touchedDates) {
      if (wd >= ws && wd <= we) return true;
    }
    return false;
  };

  const matchedStoreKeys = [];
  const targetsByEntMode = new Map();
  for (const [key, entry] of staffCompStore.entries()) {
    if (!entry?.data?.summaries || !keyCoversAnyDate(key)) continue;
    matchedStoreKeys.push(key);
    const [, , ent = 'ALL', mod = 'full'] = String(key).split('|');
    targetsByEntMode.set(`${ent}|${mod}`, { entity: ent, mode: mod });
  }
  const matchedWindowKeys = [];
  for (const [key, wEntry] of _staffCompWindowCache.entries()) {
    if (!wEntry?.value?.summaries || !keyCoversAnyDate(key)) continue;
    matchedWindowKeys.push(key);
    const ent = wEntry.entity || 'ALL';
    const mod = wEntry.mode || 'full';
    targetsByEntMode.set(`${ent}|${mod}`, { entity: ent, mode: mod });
  }

  if (!targetsByEntMode.size) {
    return { ok: true, patchedCells: 0, patchedStores: 0 };
  }
  if (!sb || typeof sb.rpc !== 'function') {
    if (forceFallbackInvalidate) {
      invalidateStaffRpcCaches({ periodKeys: touchedPeriodKeys.length ? touchedPeriodKeys : null, preserveCold: true, evictIdb: true });
    }
    return { ok: false, patchedCells: 0, patchedStores: 0 };
  }

  let totalPatchedCells = 0;
  let totalPatchedStores = 0;
  let hadError = false;
  const newWmSig = getDomainWatermarkSig('staff_comp');

  for (const target of targetsByEntMode.values()) {
    const rpcRes = await safeRpcCall(sb, 'get_staff_attendance_computed_delta_rpc', {
      p_pairs: cleanPairs,
      p_entity: target.entity,
      p_mode: target.mode
    }, { timeoutMs });
    if (rpcRes?.error || !rpcRes?.data || !Array.isArray(rpcRes.data.cells)) {
      hadError = true;
      continue;
    }
    const cellMap = new Map();
    for (const c of rpcRes.data.cells) {
      const nk = compactNik(c?.employee_no || c?.nik_key || '');
      const wd = String(c?.work_date || '').slice(0, 10);
      if (nk && wd && c?.day && typeof c.day === 'object') {
        cellMap.set(`${nk}|${wd}`, c.day);
      }
    }
    if (!cellMap.size) continue;

    for (const key of matchedStoreKeys) {
      const [, , ent = 'ALL', mod = 'full'] = String(key).split('|');
      if (ent !== target.entity || mod !== target.mode) continue;
      const entry = staffCompStore.get(key);
      if (!entry?.data) continue;
      const patched = patchStaffComputedPayloadCells(entry.data, cellMap, {
        mode: target.mode,
        settings: effSettings,
        codeLookup
      });
      if (patched.touchedCount > 0) {
        totalPatchedStores += 1;
        totalPatchedCells += patched.touchedCount;
        staffCompStore.set(key, patched.payload, {
          watermarkSig: newWmSig || entry.watermarkSig,
          settingsSig: entry.settingsSig,
          periodRev: entry.periodRev,
          coldImmutable: entry.coldImmutable,
          persist: true
        });
      }
    }
    for (const key of matchedWindowKeys) {
      const wEntry = _staffCompWindowCache.get(key);
      if (!wEntry?.value) continue;
      if ((wEntry.entity || 'ALL') !== target.entity || (wEntry.mode || 'full') !== target.mode) continue;
      const patched = patchStaffComputedPayloadCells(wEntry.value, cellMap, {
        mode: target.mode,
        settings: effSettings,
        codeLookup
      });
      if (patched.touchedCount > 0) {
        _staffCompWindowCache.set(key, {
          ...wEntry,
          value: patched.payload,
          savedAt: Date.now()
        });
      }
    }
  }

  if (hadError && forceFallbackInvalidate) {
    invalidateStaffRpcCaches({ periodKeys: touchedPeriodKeys.length ? touchedPeriodKeys : null, preserveCold: true, evictIdb: true });
    return { ok: false, patchedCells: totalPatchedCells, patchedStores: totalPatchedStores, fallbackInvalidated: true };
  }
  if (totalPatchedStores > 0) {
    bumpOpsDataRevision();
  }
  return { ok: !hadError, patchedCells: totalPatchedCells, patchedStores: totalPatchedStores };
}

export function invalidateOpsStateCache() {
  opsStateMutationEpoch += 1;
  if (_opsPartitionPersistTimer) {
    clearTimeout(_opsPartitionPersistTimer);
    _opsPartitionPersistTimer = null;
  }
  opsStateIdbWriter.cancel();
  opsStateCache = null;
  opsStateCacheAt = 0;
  opsStateCacheMode = '';
  opsStateLoadedDomains = new Set();
  opsStateInflight.clear();
  opsStateRevalidatePromise = null;
  opsWatermarksCache = null;
  opsWatermarksAt = 0;
  opsPeriodManifestCache = null;
  opsPeriodManifestAt = 0;
  opsSettingsSigMemoKey = null;
  opsSettingsSigMemoVal = '';
  opsCalcSettingsSigMemoKey = null;
  opsCalcSettingsSigMemoVal = '';
  markOpsWarmHint(false);
  invalidateStaffRpcCaches();
  invalidateAssistanceCache({ evictIdb: true, broadcast: false });
  invalidateDriverPayrollCache({ evictIdb: true, broadcast: false });
  invalidatePaWorkspaceCaches();
  cacheDelete(OPS_STATE_IDB_KEY).catch(() => {});
  cacheDeleteByPrefix('ops_part::').catch(() => {});
  cacheDelete(OPS_WATERMARKS_IDB_KEY).catch(() => {});
  cacheDelete(OPS_PERIOD_MANIFEST_IDB_KEY).catch(() => {});
}

export function invalidateOpsDomain(domains = [], { broadcast = true, periodKeys = null, preserveCold = false } = {}) {
  opsStateMutationEpoch += 1;
  const list = Array.isArray(domains) ? domains : [domains];
  const expanded = new Set(list.flatMap(d => expandOpsDomainTargets(d)));
  expanded.forEach(d => {
    if (d !== 'settings' || list.includes('settings')) {
      opsStateLoadedDomains.delete(d);
    }
  });
  opsStateInflight.delete('all');
  list.forEach(d => opsStateInflight.delete(normalizeOpsDomainKey(d)));
  expanded.forEach(d => opsStateInflight.delete(normalizeOpsDomainKey(d)));
  if (opsStateCache && typeof opsStateCache === 'object') {
    opsStateCache._loadedDomains = [...opsStateLoadedDomains];
  }
  if (expanded.has('attendance') || expanded.has('attendance_upload') || expanded.has('settings')) {
    invalidateStaffRpcCaches({ periodKeys, preserveCold, evictIdb: true });
    assistanceBundleStore.clear({ evictIdb: true });
  } else {
    bumpOpsDataRevision();
  }
  if (expanded.has('driver') || expanded.has('driver_schedule') || expanded.has('settings')) {
    invalidateDriverPayrollCache({ periodKeys, preserveCold, evictIdb: true, broadcast: false });
  }
  if (list.includes('assistance') || list.includes('settings')) {
    assistanceStore.clear({ evictIdb: true });
    assistanceBundleStore.clear({ evictIdb: true });
  }
  if (list.includes('pa') || list.includes('settings')) {
    invalidatePaWorkspaceCaches();
  }
  if (broadcast) {
    broadcastCacheInvalidation(list, 'ops-domain');
  }
}

export function invalidateOpsTables(tables = [], { broadcast = true, periodKeys = null, preserveCold = false } = {}) {
  const set = new Set(Array.isArray(tables) ? tables : [tables]);
  let touched = false;
  const broadcastDomains = [];
  if (set.has('staff_attendance_reviews')) {
    invalidateStaffReportAndMealCaches({ periodKeys });
    invalidateDriverPayrollCache({ periodKeys, preserveCold, evictIdb: true, broadcast: false });
    opsStateLoadedDomains.delete('attendance');
    broadcastDomains.push('staff_comp', 'staff_meal', 'driver_payroll');
    touched = true;
  }
  if (set.has('staff_meal_overrides')) {
    if (Array.isArray(periodKeys) && periodKeys.length) {
      staffMealStore.invalidate(k => staffCacheKeyMatchesPeriods(k, periodKeys, getCachedOpsSettings()), { evictIdb: true });
    } else {
      staffMealStore.clear();
    }
    opsStateLoadedDomains.delete('attendance');
    broadcastDomains.push('staff_meal');
    touched = true;
  }
  if (set.has('attendance_upload_batches') || set.has('attendance_raw_events')) {
    invalidateStaffRpcCaches({ periodKeys, preserveCold });
    opsStateLoadedDomains.delete('attendance');
    opsStateLoadedDomains.delete('attendance_upload');
    broadcastDomains.push('attendance', 'staff_comp', 'staff_meal');
    touched = true;
  }
  if (set.has('ops_settings') || set.has('portal_settings')) {
    invalidateOpsDomain(['settings', 'attendance', 'driver', 'stationery'], { broadcast: false, periodKeys, preserveCold });
    broadcastDomains.push('settings', 'attendance', 'driver', 'stationery', 'pa');
    touched = true;
  }
  if (set.has('stationery_items') || set.has('stationery_movements')) {
    invalidateOpsDomain('stationery', { broadcast: false });
    broadcastDomains.push('stationery');
    touched = true;
  }
  if (set.has('driver_schedules') || set.has('driver_daily_schedules') || set.has('driver_attendance_reconciliations') || set.has('driver_vehicle_daily_logs')) {
    invalidateOpsDomain('driver', { broadcast: false, periodKeys, preserveCold });
    broadcastDomains.push('driver', 'driver_payroll');
    touched = true;
  }
  if (set.has('performance_appraisals') || set.has('staff_attendance_monthly_recaps')) {
    invalidatePaWorkspaceCaches();
    broadcastDomains.push('pa', 'monthly_recaps');
    touched = true;
  }
  if (set.has('employee_assistance_records')) {
    assistanceStore.clear({ evictIdb: true });
    assistanceBundleStore.clear({ evictIdb: true });
    invalidatePaWorkspaceCaches();
    broadcastDomains.push('assistance', 'pa');
    touched = true;
  }
  if (touched) {
    bumpOpsDataRevision();
    if (broadcast && broadcastDomains.length) {
      broadcastCacheInvalidation([...new Set(broadcastDomains)], 'ops-tables');
    }
  }
}

const DOMAIN_TO_STATE_TARGETS = {
  settings: ['settings', 'attendance', 'driver', 'stationery'],
  staff_comp: ['attendance'],
  staff_meal: ['attendance'],
  monthly_recaps: [],
  driver_payroll: ['driver'],
  pa: [],
  stationery: ['stationery'],
  assistance: [],
  attendance: ['attendance']
};

function keyMatchesManifestPeriod(key = '', periodKey = '', domain = '') {
  const k = String(key || '');
  const pk = String(periodKey || '').trim();
  if (!pk || pk === 'global' || pk === 'settings' || pk === 'master') return true;
  if (domain === 'staff_comp' || domain === 'staff_meal') {
    return staffCacheKeyMatchesPeriods(k, [pk], getCachedOpsSettings());
  }
  if (domain === 'driver_payroll') {
    return driverCacheKeyMatchesPeriods(k, [pk]);
  }
  if (k.includes(pk)) return true;
  const ym = pk.slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(ym) && k.includes(ym)) return true;
  if (/^\d{4}$/.test(pk) && k.includes(`|${pk}`)) return true;
  return false;
}

function invalidateStoreByManifestPeriods(store, domain, changedPeriods = []) {
  const domEntries = (changedPeriods || []).filter(c => c.domain === domain);
  const hasServerManifestPeriods = domEntries.length > 0 && !domEntries.some(c => c.period_key === 'global' || c.period_key === 'settings');
  if (hasServerManifestPeriods) {
    store.invalidate(k => domEntries.some(c => keyMatchesManifestPeriod(k, c.period_key, domain)), { evictIdb: true });
    return true;
  }
  return false;
}

export async function reconcileOpsWithWatermarks(ctx, { force = false } = {}) {
  if (!ctx?.supabase || ctx?.isDemoMode || typeof ctx.supabase.rpc !== 'function') {
    return { changedDomains: [], changedPeriods: [], watermarks: null, manifest: null };
  }
  const prevWm = opsWatermarksCache || (await cacheGet(OPS_WATERMARKS_IDB_KEY, { maxAgeMs: 7 * 24 * 60 * 60 * 1000 }).catch(() => null))?.value || null;
  const prevManifest = opsPeriodManifestCache || (await cacheGet(OPS_PERIOD_MANIFEST_IDB_KEY, { maxAgeMs: 7 * 24 * 60 * 60 * 1000 }).catch(() => null))?.value || null;
  const nextWm = await fetchOpsWatermarks(ctx.supabase, { force });
  const nextManifest = extractPeriodManifestFromWatermarks(nextWm) || await fetchOpsPeriodManifest(ctx.supabase, { force, watermarks: nextWm });
  if (!nextWm) return { changedDomains: [], changedPeriods: [], watermarks: prevWm, manifest: prevManifest };
  if (!prevWm) {
    return { changedDomains: [], changedPeriods: [], watermarks: nextWm, manifest: nextManifest, initialized: true };
  }
  const changedPeriods = (prevManifest && nextManifest) ? diffPeriodManifest(prevManifest, nextManifest) : [];
  const changedDomains = diffOpsWatermarks(prevWm, nextWm);
  if (!changedDomains.length && !changedPeriods.length) {
    return { changedDomains: [], changedPeriods: [], watermarks: nextWm, manifest: nextManifest };
  }
  for (const dom of changedDomains) {
    if (dom === 'settings') {
      opsStateLoadedDomains.delete('settings');
      const prevSet = opsStateCache?.settings || DEFAULT_OPS_SETTINGS;
      const calcKeyChanged = prevWm?.settings?.keys?.hrga_ops_settings_v1 !== nextWm?.settings?.keys?.hrga_ops_settings_v1;
      if (calcKeyChanged) {
        // Keep COLD periods intact unless the calc settings signature actually differs when settings are reloaded
        invalidateStaffRpcCaches({ preserveCold: true, evictIdb: true });
        invalidateDriverPayrollCache({ preserveCold: true, evictIdb: true, broadcast: false });
        assistanceStore.clear({ evictIdb: true });
        assistanceBundleStore.clear({ evictIdb: true });
        paBundleCache.clear();
        void getCalcSettingsSig(prevSet);
      } else {
        if (!invalidateStoreByManifestPeriods(driverPayrollStore, 'driver_payroll', changedPeriods)) {
          invalidateDriverPayrollCache({ preserveCold: true, evictIdb: true, broadcast: false });
        }
      }
    } else if (dom === 'staff_comp') {
      if (!invalidateStoreByManifestPeriods(staffCompStore, 'staff_comp', changedPeriods)) {
        invalidateStaffRpcCaches({ preserveCold: true, evictIdb: true });
      }
      assistanceBundleStore.clear({ evictIdb: true });
      opsStateLoadedDomains.delete('attendance');
    } else if (dom === 'staff_meal') {
      if (!invalidateStoreByManifestPeriods(staffMealStore, 'staff_meal', changedPeriods)) {
        staffMealStore.invalidate(k => {
          const parts = String(k || '').split('|');
          const refDt = /^\d{4}-\d{2}-\d{2}$/.test(parts[1] || '') ? parts[1] : parts[0];
          const pk = /^\d{4}-\d{2}-\d{2}$/.test(refDt) ? getStaffPayrollPeriodKeyForDate(refDt, getCachedOpsSettings()) : '';
          return !pk || !isDomainPeriodCold('staff_meal', pk);
        }, { evictIdb: true });
      }
      opsStateLoadedDomains.delete('attendance');
    } else if (dom === 'monthly_recaps') {
      const recEntries = changedPeriods.filter(c => c.domain === 'monthly_recaps');
      if (recEntries.length) {
        for (const k of [...monthlyRecapsCache.keys()]) {
          if (recEntries.some(c => keyMatchesManifestPeriod(k, c.period_key, 'monthly_recaps'))) {
            monthlyRecapsCache.delete(k);
            cacheDelete(`swr_recaps::${k}`).catch(() => {});
          }
        }
      } else {
        monthlyRecapsCache.clear();
        cacheDeleteByPrefix('swr_recaps::').catch(() => {});
      }
    } else if (dom === 'driver_payroll') {
      opsStateLoadedDomains.delete('driver');
      if (!invalidateStoreByManifestPeriods(driverPayrollStore, 'driver_payroll', changedPeriods)) {
        invalidateDriverPayrollCache({ preserveCold: true, evictIdb: true, broadcast: false });
      }
    } else if (dom === 'pa') {
      const paEntries = changedPeriods.filter(c => c.domain === 'pa');
      if (paEntries.length && !paEntries.some(c => c.period_key === 'settings' || c.period_key === 'global')) {
        for (const c of paEntries) {
          const yr = String(c.period_key || '').slice(0, 4);
          if (/^\d{4}$/.test(yr)) {
            paRecordsCache.delete(`live|${yr}`);
            paBundleCache.delete(`live|${yr}`);
            cacheDeleteByPrefix(`swr_pa_bundle::live|${yr}`).catch(() => {});
          }
        }
      } else {
        invalidatePaWorkspaceCaches();
        cacheDeleteByPrefix('swr_pa_').catch(() => {});
      }
    } else if (dom === 'stationery') {
      opsStateLoadedDomains.delete('stationery');
    } else if (dom === 'assistance') {
      assistanceStore.clear({ evictIdb: true });
      assistanceBundleStore.clear({ evictIdb: true });
      paBundleCache.clear();
    }
    const targets = DOMAIN_TO_STATE_TARGETS[dom] || [];
    for (const t of targets) opsStateLoadedDomains.delete(t);
  }
  if (opsStateCache && typeof opsStateCache === 'object') {
    opsStateCache._loadedDomains = [...opsStateLoadedDomains];
    if (changedDomains.includes('settings') || changedDomains.includes('staff_comp') || changedDomains.includes('staff_meal') || changedDomains.includes('driver_payroll') || changedDomains.includes('stationery')) {
      opsStateCacheAt = 0;
    }
  }
  bumpOpsDataRevision();
  return { changedDomains, changedPeriods, prevWm, nextWm, watermarks: nextWm, prevManifest, nextManifest, manifest: nextManifest };
}

function patchYearScopedPaCaches(years = [], { monthlyChanges = null, paChanges = null, assistanceChanges = null } = {}) {
  const targetYears = (Array.isArray(years) ? years : []).map(y => String(y || '').trim()).filter(y => /^\d{4}$/.test(y));
  const settings = getCachedOpsSettings();
  const paSettings = settings?.pa || DEFAULT_PA_RUBRIC_CONFIG;

  for (const yr of targetYears) {
    const numYr = Number(yr);
    const cacheKey = `live|${numYr}`;
    if (monthlyChanges && monthlyChanges.length) {
      const mEntry = monthlyRecapsCache.get(cacheKey);
      if (mEntry && Array.isArray(mEntry.data)) {
        const scopedChanges = monthlyChanges
          .filter(ch => Number(ch?.row?.year || 0) === numYr || String(ch?.pk || '').startsWith(yr))
          .map(ch => ({ ...ch, _mk: ch?.row ? `${ch.row.year}|${ch.row.month}|${compactNik(ch.row.norm_nik || ch.row.employee_no || '')}` : String(ch?.pk || '') }));
        const idxMap = new Map(mEntry.data.map((r, i) => [`${r.year}|${r.month}|${compactNik(r.norm_nik || r.employee_no || '')}`, i]));
        const nextList = [...mEntry.data];
        for (const ch of scopedChanges) {
          const op = String(ch?.op || '').toUpperCase();
          if (op === 'DELETE' || !ch?.row) {
            const idx = idxMap.get(ch._mk);
            if (idx !== undefined) nextList.splice(idx, 1);
          } else {
            const norm = normalizeMonthlyRecapList([ch.row], { year: numYr })[0];
            if (!norm) continue;
            const k = `${norm.year}|${norm.month}|${compactNik(norm.norm_nik || norm.employee_no || '')}`;
            const idx = idxMap.get(k);
            if (idx !== undefined) nextList[idx] = norm;
            else { idxMap.set(k, nextList.length); nextList.push(norm); }
          }
        }
        monthlyRecapsCache.set(cacheKey, { ...mEntry, data: nextList, at: Date.now() });
        void cacheDelete(`swr_recaps::${cacheKey}`).catch(() => {});
      } else {
        monthlyRecapsCache.delete(cacheKey);
        void cacheDeleteByPrefix(`swr_recaps::${cacheKey}`).catch(() => {});
      }
    }

    if (paChanges && paChanges.length) {
      const pEntry = paRecordsCache.get(cacheKey);
      if (pEntry && Array.isArray(pEntry.raw)) {
        const scopedPa = paChanges.filter(ch => !ch?.row || Number(ch.row.appraisal_year || numYr) === numYr);
        const rawCopy = [...pEntry.raw];
        applyRowDeltasToList(rawCopy, scopedPa, { keyField: 'id', prepend: false, merge: true });
        paRecordsCache.set(cacheKey, {
          ...pEntry,
          raw: rawCopy,
          summarized: rawCopy.map(r => buildPaRecordSummary(r, null, null, null, paSettings)),
          at: Date.now()
        });
      }
    }

    const bEntry = paBundleCache.get(cacheKey);
    if (bEntry?.data && typeof bEntry.data === 'object') {
      const nextBundle = { ...bEntry.data };
      let bundleMutated = false;
      if (monthlyChanges?.length) {
        const mHit = monthlyRecapsCache.get(cacheKey);
        if (mHit && Array.isArray(mHit.data)) {
          nextBundle.monthlyRecaps = mHit.data;
          bundleMutated = true;
        } else {
          paBundleCache.delete(cacheKey);
          void cacheDeleteByPrefix(`swr_pa_bundle::${cacheKey}`).catch(() => {});
          continue;
        }
      }
      if (paChanges?.length) {
        const pHit = paRecordsCache.get(cacheKey);
        const mappings = nextBundle.evaluatorMappings || paMappingsCache || {};
        if (pHit && Array.isArray(pHit.raw)) {
          nextBundle.paRecords = pHit.raw.map(r => buildPaRecordSummary(r, null, null, mappings, paSettings));
          bundleMutated = true;
        } else {
          const list = [...(nextBundle.paRecords || [])];
          const scopedPa = paChanges.filter(ch => !ch?.row || Number(ch.row.appraisal_year || numYr) === numYr);
          applyRowDeltasToList(list, scopedPa, {
            keyField: 'id',
            prepend: false,
            transformRow: row => buildPaRecordSummary(row, null, null, mappings, paSettings)
          });
          nextBundle.paRecords = list;
          bundleMutated = true;
        }
      }
      if (assistanceChanges?.length && Array.isArray(nextBundle.assistanceRecords)) {
        const astList = [...nextBundle.assistanceRecords];
        applyRowDeltasToList(
          astList,
          assistanceChanges.map(ch => (ch?.row && String(ch.row.status || '').toLowerCase() === 'dismissed' ? { ...ch, op: 'DELETE' } : ch)),
          { keyField: 'id', prepend: true }
        );
        nextBundle.assistanceRecords = astList;
        bundleMutated = true;
      }
      if (bundleMutated) {
        paBundleCache.set(cacheKey, { ...bEntry, data: nextBundle, at: Date.now() });
        void cacheDeleteByPrefix(`swr_pa_bundle::${cacheKey}`).catch(() => {});
      }
    }
  }
}

export async function applyOpsRowDeltas(changesByTable, ctx = null) {
  const entries = changesByTable instanceof Map
    ? [...changesByTable.entries()]
    : Object.entries(changesByTable || {});
  if (!entries.length) {
    return { changedDomains: [], patchedTables: [], patchedPairsCount: 0 };
  }

  const map = new Map(entries);
  const changedDomains = new Set();
  const patchedTables = [];
  const staffCellPairs = [];
  const staffPeriodKeys = new Set();
  const driverPeriodKeys = new Set();
  const effSettings = normalizeOpsSettings(opsStateCache?.settings || DEFAULT_OPS_SETTINGS);
  let opsStateMutated = false;

  const pushStaffPair = (empNo, workDate) => {
    const cleanEmp = String(empNo || '').trim();
    const cleanDate = String(workDate || '').slice(0, 10);
    if (cleanEmp && /^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      staffCellPairs.push({ employee_no: cleanEmp, work_date: cleanDate });
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      const pk = getStaffPayrollPeriodKeyForDate(cleanDate, effSettings);
      if (pk) staffPeriodKeys.add(pk);
    }
  };

  if (map.has('staff_attendance_reviews')) {
    const chs = map.get('staff_attendance_reviews') || [];
    patchedTables.push('staff_attendance_reviews');
    changedDomains.add('staff_comp');
    changedDomains.add('staff_meal');
    changedDomains.add('driver_payroll');
    changedDomains.add('attendance');
    if (opsStateCache && Array.isArray(opsStateCache.staffReviews)) {
      const r = applyRowDeltasToList(opsStateCache.staffReviews, chs, { keyField: 'id', prepend: false, merge: true });
      if (r.changed) opsStateMutated = true;
    }
    for (const ch of chs) {
      if (ch?.row) pushStaffPair(ch.row.employee_no, ch.row.work_date);
      else if (ch?.pk) {
        const m = String(ch.pk).match(/^rev-(.+)-(\d{4}-\d{2}-\d{2})$/);
        if (m) pushStaffPair(m[1], m[2]);
      }
      if (ch?.row?.period_key) staffPeriodKeys.add(String(ch.row.period_key));
    }
    lewatHariStore.clear();
  }

  if (map.has('staff_meal_overrides')) {
    const chs = map.get('staff_meal_overrides') || [];
    patchedTables.push('staff_meal_overrides');
    changedDomains.add('staff_meal');
    changedDomains.add('attendance');
    if (opsStateCache && Array.isArray(opsStateCache.staffMealOverrides)) {
      const r = applyRowDeltasToList(opsStateCache.staffMealOverrides, chs, { keyField: 'id', prepend: false, merge: true });
      if (r.changed) opsStateMutated = true;
    }
    for (const ch of chs) {
      if (ch?.row) pushStaffPair(ch.row.employee_no, ch.row.work_date);
      else if (ch?.pk) {
        const m = String(ch.pk).match(/^meal-(.+)-(\d{4}-\d{2}-\d{2})$/);
        if (m) pushStaffPair(m[1], m[2]);
      }
    }
  }

  if (map.has('attendance_upload_batches')) {
    const chs = map.get('attendance_upload_batches') || [];
    patchedTables.push('attendance_upload_batches');
    changedDomains.add('attendance_upload');
    changedDomains.add('attendance');
    if (opsStateCache && Array.isArray(opsStateCache.uploadBatches)) {
      const r = applyRowDeltasToList(opsStateCache.uploadBatches, chs, { keyField: 'id', prepend: true, merge: true });
      if (r.changed) opsStateMutated = true;
    }
  }

  if (map.has('attendance_raw_events')) {
    const chs = map.get('attendance_raw_events') || [];
    patchedTables.push('attendance_raw_events');
    changedDomains.add('staff_comp');
    changedDomains.add('staff_meal');
    changedDomains.add('attendance');
    changedDomains.add('attendance_upload');
    if (opsStateCache && opsStateCache._rawEventsIncluded && Array.isArray(opsStateCache.rawEvents)) {
      const r = applyRowDeltasToList(opsStateCache.rawEvents, chs, { keyField: 'id', prepend: false, merge: true });
      if (r.changed) opsStateMutated = true;
    }
    for (const ch of chs) {
      if (ch?.row?.work_date) {
        const wd = String(ch.row.work_date).slice(0, 10);
        pushStaffPair(ch.row.employee_no, wd);
        if (/^\d{4}-\d{2}/.test(wd)) driverPeriodKeys.add(wd.slice(0, 7));
      }
    }
    assistanceBundleStore.clear({ evictIdb: true });
  }

  if (map.has('attendance_calendar_days')) {
    const chs = map.get('attendance_calendar_days') || [];
    patchedTables.push('attendance_calendar_days');
    changedDomains.add('staff_comp');
    changedDomains.add('staff_meal');
    changedDomains.add('driver_payroll');
    if (opsStateCache && Array.isArray(opsStateCache.calendarDays)) {
      const r = applyRowDeltasToList(opsStateCache.calendarDays, chs, { keyField: 'cal_date', prepend: false, merge: true });
      if (r.changed) opsStateMutated = true;
    }
    for (const ch of chs) {
      const dt = String(ch?.row?.cal_date || ch?.pk || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) {
        const pk = getStaffPayrollPeriodKeyForDate(dt, effSettings);
        if (pk) staffPeriodKeys.add(pk);
        driverPeriodKeys.add(dt.slice(0, 7));
      }
    }
    invalidateStaffRpcCaches({ periodKeys: staffPeriodKeys.size ? [...staffPeriodKeys] : null, preserveCold: true, evictIdb: true });
  }

  if (map.has('staff_conditional_holidays') || map.has('employee_leave_balances')) {
    const holChs = map.get('staff_conditional_holidays') || [];
    const cutiChs = map.get('employee_leave_balances') || [];
    if (holChs.length) patchedTables.push('staff_conditional_holidays');
    if (cutiChs.length) patchedTables.push('employee_leave_balances');
    changedDomains.add('staff_comp');
    changedDomains.add('staff_meal');
    changedDomains.add('attendance');
    if (opsStateCache) {
      if (holChs.length && Array.isArray(opsStateCache.conditionalHolidays)) {
        const r = applyRowDeltasToList(opsStateCache.conditionalHolidays, holChs, { keyField: 'id', prepend: false, merge: true });
        if (r.changed) opsStateMutated = true;
      }
      if (cutiChs.length && Array.isArray(opsStateCache.cutiBalances)) {
        const r = applyRowDeltasToList(opsStateCache.cutiBalances, cutiChs, { keyField: 'id', prepend: false, merge: true });
        if (r.changed) opsStateMutated = true;
      }
    }
    const holPeriods = holChs
      .map(ch => String(ch?.row?.holiday_date || '').slice(0, 10))
      .filter(dt => /^\d{4}-\d{2}-\d{2}$/.test(dt))
      .map(dt => getStaffPayrollPeriodKeyForDate(dt, effSettings))
      .filter(Boolean);
    holPeriods.forEach(pk => staffPeriodKeys.add(pk));
    invalidateStaffRpcCaches({ periodKeys: !cutiChs.length && staffPeriodKeys.size ? [...staffPeriodKeys] : null, preserveCold: true, evictIdb: true });
  }

  if (staffCellPairs.length) {
    const targetPeriods = staffPeriodKeys.size ? [...staffPeriodKeys] : null;
    invalidateStaffReportAndMealCaches({ periodKeys: targetPeriods, evictIdb: true });
    await patchStaffComputedCells(ctx?.supabase || null, staffCellPairs, {
      settings: effSettings,
      forceFallbackInvalidate: true
    });
  } else if (map.has('attendance_raw_events') && !map.has('attendance_calendar_days')) {
    const targetPeriods = staffPeriodKeys.size ? [...staffPeriodKeys] : null;
    invalidateStaffRpcCaches({ periodKeys: targetPeriods, preserveCold: true, evictIdb: true });
  }

  if (map.has('stationery_items') || map.has('stationery_movements') || map.has('stationery_slocs')) {
    const itemChs = map.get('stationery_items') || [];
    const moveChs = map.get('stationery_movements') || [];
    const slocChs = map.get('stationery_slocs') || [];
    if (itemChs.length) patchedTables.push('stationery_items');
    if (moveChs.length) patchedTables.push('stationery_movements');
    if (slocChs.length) patchedTables.push('stationery_slocs');
    changedDomains.add('stationery');
    if (opsStateCache) {
      if (itemChs.length && Array.isArray(opsStateCache.stationeryItems)) {
        const meta = readStoredMaterialMeta();
        const r = applyRowDeltasToList(opsStateCache.stationeryItems, itemChs, {
          keyField: 'id',
          prepend: false,
          merge: true,
          transformRow: row => mergeMaterialMeta([row], meta)[0] || row
        });
        if (r.changed) opsStateMutated = true;
      }
      if (moveChs.length && Array.isArray(opsStateCache.stationeryMovements)) {
        const r = applyRowDeltasToList(opsStateCache.stationeryMovements, moveChs, { keyField: 'id', prepend: true, merge: true });
        if (r.changed) opsStateMutated = true;
      }
      if (slocChs.length && Array.isArray(opsStateCache.stationeryDepartments)) {
        const r = applyRowDeltasToList(opsStateCache.stationeryDepartments, slocChs, { keyField: 'id', prepend: false, merge: true });
        if (r.changed) opsStateMutated = true;
      }
    }
  }

  const drvTables = ['driver_daily_schedules', 'driver_attendance_reconciliations', 'driver_time_checksheets', 'driver_payroll_runs', 'driver_payroll_lines'];
  let driverTouched = false;
  for (const tbl of drvTables) {
    if (!map.has(tbl)) continue;
    driverTouched = true;
    patchedTables.push(tbl);
    changedDomains.add('driver');
    changedDomains.add('driver_payroll');
    const chs = map.get(tbl) || [];
    if (opsStateCache) {
      if (tbl === 'driver_daily_schedules' && Array.isArray(opsStateCache.driverSchedules)) {
        const r = applyRowDeltasToList(opsStateCache.driverSchedules, chs, { keyField: 'id', prepend: true, merge: true });
        if (r.changed) opsStateMutated = true;
      } else if (tbl === 'driver_attendance_reconciliations' && Array.isArray(opsStateCache.driverReconciliations)) {
        const r = applyRowDeltasToList(opsStateCache.driverReconciliations, chs, { keyField: 'id', prepend: false, merge: true });
        if (r.changed) opsStateMutated = true;
      }
    }
    for (const ch of chs) {
      const ym = String(ch?.row?.work_date || ch?.row?.period_month || ch?.row?.period_key || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) driverPeriodKeys.add(ym);
    }
  }
  if (driverTouched || driverPeriodKeys.size) {
    invalidateDriverPayrollCache({
      periodKeys: driverPeriodKeys.size ? [...driverPeriodKeys] : null,
      preserveCold: !driverPeriodKeys.size,
      evictIdb: true,
      broadcast: false
    });
  }

  if (map.has('performance_appraisals') || map.has('staff_attendance_monthly_recaps')) {
    const paChs = map.get('performance_appraisals') || [];
    const mrChs = map.get('staff_attendance_monthly_recaps') || [];
    if (paChs.length) patchedTables.push('performance_appraisals');
    if (mrChs.length) patchedTables.push('staff_attendance_monthly_recaps');
    if (paChs.length) changedDomains.add('pa');
    if (mrChs.length) changedDomains.add('monthly_recaps');
    const yrSet = new Set();
    for (const ch of [...paChs, ...mrChs]) {
      const y = Number(ch?.row?.appraisal_year || ch?.row?.year || 0);
      if (y >= 2000) yrSet.add(String(y));
    }
    const yearsToPatch = yrSet.size ? [...yrSet] : [...paBundleCache.keys()].map(k => String(k).split('|')[1]).filter(Boolean);
    patchYearScopedPaCaches(yearsToPatch, { monthlyChanges: mrChs, paChanges: paChs });
  }

  if (map.has('employee_assistance_records')) {
    const astChs = map.get('employee_assistance_records') || [];
    patchedTables.push('employee_assistance_records');
    changedDomains.add('assistance');
    changedDomains.add('pa');
    const activeEntry = assistanceStore.get('active');
    if (activeEntry && Array.isArray(activeEntry.data)) {
      const nextActive = [...activeEntry.data];
      const normChs = astChs.map(ch =>
        (ch?.row && String(ch.row.status || '').toLowerCase() === 'dismissed') ? { ...ch, op: 'DELETE' } : ch
      );
      const r = applyRowDeltasToList(nextActive, normChs, { keyField: 'id', prepend: true, merge: true });
      if (r.changed) {
        assistanceStore.set('active', nextActive, {
          watermarkSig: getDomainWatermarkSig('assistance') || activeEntry.watermarkSig,
          settingsSig: activeEntry.settingsSig,
          persist: true
        });
      }
    }
    for (const [bKey, bEntry] of assistanceBundleStore.entries()) {
      if (!bEntry?.data || !Array.isArray(bEntry.data.records)) continue;
      const nextRecs = [...bEntry.data.records];
      const normChs = astChs.map(ch =>
        (ch?.row && String(ch.row.status || '').toLowerCase() === 'dismissed') ? { ...ch, op: 'DELETE' } : ch
      );
      const r = applyRowDeltasToList(nextRecs, normChs, { keyField: 'id', prepend: true, merge: true });
      if (r.changed) {
        assistanceBundleStore.set(bKey, { ...bEntry.data, records: nextRecs }, {
          watermarkSig: getDomainWatermarkSig('assistance') || bEntry.watermarkSig,
          settingsSig: bEntry.settingsSig,
          persist: true
        });
      }
    }
    const paYears = [...paBundleCache.keys()].map(k => String(k).split('|')[1]).filter(Boolean);
    if (paYears.length) {
      patchYearScopedPaCaches(paYears, { assistanceChanges: astChs });
    }
  }

  if (map.has('portal_settings')) {
    const setChs = map.get('portal_settings') || [];
    patchedTables.push('portal_settings');
    const drvSetMonths = new Set();
    let touchOpsSettings = false;
    let touchStationery = false;
    let touchDriverAll = false;
    let touchPa = false;
    let touchMonthlyRecaps = false;

    for (const ch of setChs) {
      const sKey = String(ch?.pk || ch?.row?.key || '').trim();
      const sRow = ch?.row && typeof ch.row === 'object' ? ch.row : null;
      if (!sKey) continue;
      if (sKey === OPS_SETTINGS_KEY) {
        touchOpsSettings = true;
        if (opsStateCache && sRow) applyOpsSettingsRows(opsStateCache, [sRow]);
        opsStateMutated = true;
      } else if (sKey.startsWith(DRIVER_CHECKSHEET_OVERRIDES_PREFIX)) {
        const ym = sKey.slice(DRIVER_CHECKSHEET_OVERRIDES_PREFIX.length).slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(ym)) drvSetMonths.add(ym);
        if (opsStateCache && sRow) {
          applyOpsSettingsRows(opsStateCache, [sRow]);
          opsStateMutated = true;
        }
      } else if (sKey === DRIVER_ADJUSTMENTS_KEY || sKey === DRIVER_CHECKSHEET_OVERRIDES_KEY) {
        touchDriverAll = true;
        if (opsStateCache && sRow) {
          applyOpsSettingsRows(opsStateCache, [sRow]);
          opsStateMutated = true;
        }
      } else if (sKey.startsWith('hrga_atk_')) {
        touchStationery = true;
        if (opsStateCache && sRow) {
          applyOpsSettingsRows(opsStateCache, [sRow], readStoredMaterialMeta());
          opsStateMutated = true;
        }
      } else if (sKey === PA_RECORDS_SETTINGS_KEY || sKey === PA_EVALUATOR_MAPPINGS_KEY || sKey === 'user_pa_scopes_v1') {
        touchPa = true;
        if (sKey === PA_EVALUATOR_MAPPINGS_KEY) invalidatePaEvaluatorMappingsCache();
      } else if (sKey === STAFF_MONTHLY_RECAPS_KEY) {
        touchMonthlyRecaps = true;
      } else if (sKey === HRMS_CONNECTOR_SETTINGS_KEY && sRow?.value && opsStateCache) {
        opsStateCache.hrmsConfig = normalizeHrmsConnectorConfig(sRow.value);
        opsStateMutated = true;
      }
    }

    if (touchOpsSettings) {
      changedDomains.add('settings');
      changedDomains.add('attendance');
      changedDomains.add('driver');
      changedDomains.add('stationery');
      changedDomains.add('pa');
      invalidateStaffRpcCaches({ preserveCold: true, evictIdb: true });
      invalidateDriverPayrollCache({ preserveCold: true, evictIdb: true, broadcast: false });
      assistanceBundleStore.clear({ evictIdb: true });
      paBundleCache.clear();
    }
    if (touchDriverAll || drvSetMonths.size) {
      changedDomains.add('driver');
      changedDomains.add('driver_payroll');
      invalidateDriverPayrollCache({
        periodKeys: !touchDriverAll && drvSetMonths.size ? [...drvSetMonths] : null,
        preserveCold: touchDriverAll,
        evictIdb: true,
        broadcast: false
      });
    }
    if (touchStationery) {
      changedDomains.add('stationery');
    }
    if (touchPa) {
      changedDomains.add('pa');
      invalidatePaWorkspaceCaches({ evictIdb: true });
    }
    if (touchMonthlyRecaps) {
      changedDomains.add('monthly_recaps');
      monthlyRecapsCache.clear();
      void cacheDeleteByPrefix('swr_recaps::').catch(() => {});
    }
  }

  if (opsStateMutated && opsStateCache) {
    opsStateCacheAt = Date.now();
    scheduleOpsStateIdbPersist(opsStateCache);
  }
  if (changedDomains.size || opsStateMutated) {
    bumpOpsDataRevision();
  }
  return {
    changedDomains: [...changedDomains],
    patchedTables,
    patchedPairsCount: staffCellPairs.length
  };
}

subscribeCacheInvalidation(msg => {
  const domains = Array.isArray(msg?.domains) ? msg.domains : [];
  if (!domains.length) return;
  const set = new Set(domains);
  const periodKeys = Array.isArray(msg?.periodKeys) ? msg.periodKeys : null;
  if (set.has('settings') || set.has('attendance')) {
    invalidateOpsDomain([...set].filter(d => OPS_ALL_DOMAINS.includes(d) || d === 'settings' || d === 'attendance'), { broadcast: false, periodKeys });
  }
  if (set.has('staff_comp')) {
    invalidateStaffRpcCaches({ periodKeys, evictIdb: true });
    assistanceBundleStore.clear({ evictIdb: true });
  }
  if (set.has('staff_meal')) {
    if (periodKeys && periodKeys.length) {
      staffMealStore.invalidate(k => staffCacheKeyMatchesPeriods(k, periodKeys, getCachedOpsSettings()), { evictIdb: true });
    } else {
      staffMealStore.clear({ evictIdb: true });
    }
  }
  if (set.has('monthly_recaps')) monthlyRecapsCache.clear();
  if (set.has('pa')) invalidatePaWorkspaceCaches();
  if (set.has('driver') || set.has('driver_payroll')) {
    opsStateLoadedDomains.delete('driver');
    invalidateDriverPayrollCache({ evictIdb: true, broadcast: false, periodKeys });
  }
  if (set.has('stationery')) opsStateLoadedDomains.delete('stationery');
  if (set.has('assistance')) {
    assistanceStore.clear({ evictIdb: true });
    assistanceBundleStore.clear({ evictIdb: true });
  }
});

export function syncOpsStateCache(state, ctx) {
  opsStateMutationEpoch += 1;
  opsStateCache = state;
  opsStateCacheAt = Date.now();
  opsStateCacheMode = ctx?.isDemoMode ? 'demo' : (ctx?.supabase ? 'live' : 'fallback');
  if (ctx?.isDemoMode || !ctx?.supabase) {
    opsStateLoadedDomains = new Set(expandOpsDomainTargets('all'));
  }
  state._loadedDomains = [...opsStateLoadedDomains];
  opsStateInflight.clear();
  opsStateRevalidatePromise = null;
  bumpOpsDataRevision();
  scheduleOpsStateIdbPersist(state);
}

export function buildOpsPaginationHtml(paged) {
  if (!paged || paged.totalItems <= 0) return '';
  const sizeVal = paged.pageSize === 'all' ? 'all' : String(paged.pageSize);
  return `<div class="table-pagination">
    <div class="pagination-info">Showing ${paged.startIndex}–${paged.endIndex} of ${paged.totalItems}</div>
    <div class="pagination-controls">
      <label>Rows:
        <select class="select page-size-select ops-page-size" aria-label="Rows per page">
          <option value="25" ${sizeVal === '25' ? 'selected' : ''}>25</option>
          <option value="50" ${sizeVal === '50' ? 'selected' : ''}>50</option>
          <option value="100" ${sizeVal === '100' ? 'selected' : ''}>100</option>
          <option value="all" ${sizeVal === 'all' ? 'selected' : ''}>All Rows</option>
        </select>
      </label>
      <button type="button" class="btn btn-sm btn-secondary ops-page-prev" ${paged.page <= 1 ? 'disabled' : ''}>Prev</button>
      <span class="pagination-page-label">Page ${paged.page} / ${paged.totalPages}</span>
      <button type="button" class="btn btn-sm btn-secondary ops-page-next" ${paged.page >= paged.totalPages ? 'disabled' : ''}>Next</button>
    </div>
  </div>`;
}

export function bindOpsPagination(slotEl, paged, onChange) {
  if (!slotEl || !paged || paged.totalItems <= 0) return;
  slotEl.querySelector('.ops-page-size')?.addEventListener('change', e => {
    const val = e.target.value;
    onChange(1, val === 'all' ? 'all' : Number(val));
  });
  slotEl.querySelector('.ops-page-prev')?.addEventListener('click', () => {
    if (paged.page > 1) onChange(paged.page - 1, paged.pageSize);
  });
  slotEl.querySelector('.ops-page-next')?.addEventListener('click', () => {
    if (paged.page < paged.totalPages) onChange(paged.page + 1, paged.pageSize);
  });
}

export function renderOpsPager(slotEl, paged, onChange) {
  if (!slotEl) return;
  slotEl.innerHTML = buildOpsPaginationHtml(paged);
  bindOpsPagination(slotEl, paged, onChange);
}

export function bindDebouncedInput(el, handler, delayMs = 120, eventName = 'input') {
  if (!el || typeof handler !== 'function') return () => {};
  let timer = null;
  el.addEventListener(eventName, e => {
    clearTimeout(timer);
    timer = setTimeout(() => handler(e), delayMs);
  });
  return () => clearTimeout(timer);
}

export function buildEntitySelectOptionsHtml(selected = 'ALL', { includeAll = true, allLabel = 'Semua Perusahaan' } = {}) {
  const cur = String(selected || (includeAll ? 'ALL' : 'MITRA')).toUpperCase();
  const opts = [];
  if (includeAll) opts.push(`<option value="ALL" ${cur === 'ALL' ? 'selected' : ''}>${allLabel}</option>`);
  opts.push(`<option value="MITRA" ${cur === 'MITRA' ? 'selected' : ''}>PT. Mitra Binamandiri Makmur</option>`);
  opts.push(`<option value="REHOLZ" ${cur === 'REHOLZ' ? 'selected' : ''}>PT. Radin Mitra Lestari</option>`);
  return opts.join('\n              ');
}

export function mountOpsModal({
  id,
  className = 'modal-backdrop',
  html = '',
  closeSelectors = [],
  focusSelector = '',
  closeOnBackdrop = true,
  requirePointerDownOnBackdrop = false,
  onEsc = null,
  onBackdropClick = null,
  onClose = null
} = {}) {
  if (id) document.getElementById(id)?.remove();
  const modal = document.createElement('div');
  if (id) modal.id = id;
  modal.className = className;
  modal.innerHTML = html;
  document.body.appendChild(modal);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', handleKeyDown);
    if (typeof onClose === 'function') {
      try { onClose(); } catch {}
    }
    modal.remove();
  };

  const handleKeyDown = e => {
    if (e.key !== 'Escape') return;
    if (typeof onEsc === 'function' && onEsc(e, close) === false) return;
    close();
  };
  document.addEventListener('keydown', handleKeyDown);

  let pointerDownBackdrop = false;
  if (requirePointerDownOnBackdrop) {
    modal.addEventListener('mousedown', e => {
      pointerDownBackdrop = e.target === modal;
    });
  }
  modal.addEventListener('click', e => {
    const isBackdrop = e.target === modal && (!requirePointerDownOnBackdrop || pointerDownBackdrop);
    pointerDownBackdrop = false;
    if (isBackdrop) {
      if (closeOnBackdrop) close();
      return;
    }
    if (typeof onBackdropClick === 'function') onBackdropClick(e);
  });

  (closeSelectors || []).forEach(sel => {
    modal.querySelector(sel)?.addEventListener('click', close);
  });

  if (focusSelector) {
    setTimeout(() => modal.querySelector(focusSelector)?.focus(), 25);
  }
  return { modal, close };
}

let xlsxModulePromise = null;
export async function loadXlsx() {
  if (!xlsxModulePromise) {
    const cdnLoad = () => import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/xlsx.mjs')
      .then(m => (m.read ? m : m.default || m));
    const isStaticPagesHost = typeof location !== 'undefined' && /\.github\.io$/i.test(location.hostname || '');
    if (isStaticPagesHost || typeof document === 'undefined') {
      xlsxModulePromise = cdnLoad();
    } else {
      const localHref = new URL('./vendor/xlsx.mjs', document.baseURI).href;
      xlsxModulePromise = import(localHref)
        .then(m => (m.read ? m : m.default || m))
        .catch(() => cdnLoad());
    }
  }
  return xlsxModulePromise;
}

export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtIdr(val) {
  return `Rp ${Math.round(Number(val || 0)).toLocaleString('id-ID')}`;
}

export function showFloatingSavedToast(msg, tone = 'info') {
  if (typeof document === 'undefined' || !document.body) return;
  let wrap = document.getElementById('ops-toast-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'ops-toast-wrap';
    wrap.className = 'ops-toast-wrap';
    document.body.appendChild(wrap);
  }
  const item = document.createElement('div');
  item.className = `ops-toast-item ops-toast-${tone}`;
  item.setAttribute('role', 'status');
  item.textContent = tone === 'ok' ? `✓ ${msg}` : msg;
  wrap.appendChild(item);
  setTimeout(() => {
    item.classList.add('is-leaving');
    setTimeout(() => item.remove(), 220);
  }, 4200);
}

export function showInlineBanner(host, msg, tone = 'info') {
  showFloatingSavedToast(msg, tone);
  if (!host) return;
  const old = host.querySelector('.ops-flash-banner');
  if (old) old.remove();
  const div = document.createElement('div');
  div.className = `ops-flash-banner ops-flash-${tone}`;
  div.setAttribute('role', 'status');
  div.textContent = tone === 'ok' ? `✓ ${msg}` : msg;
  host.prepend(div);
  setTimeout(() => div.remove(), 6000);
}

export async function openPrintHtml(title, bodyHtml, landscape = false) {
  const { openDomPrintPreview } = await loadDriverReportsModule();
  openDomPrintPreview({
    title,
    pagesHtml: `<div class="drv-pdf-sheet">${bodyHtml}</div>`,
    landscape
  });
}

export async function exportSheetXlsx(filename, sheetName, aoa) {
  const XLSX = await loadXlsx();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename);
}

export async function exportMultiSheetAoaXlsx(filename, sheets = []) {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  for (const sh of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(Array.isArray(sh?.aoa) ? sh.aoa : []);
    if (Array.isArray(sh?.cols) && sh.cols.length) ws['!cols'] = sh.cols;
    if (Array.isArray(sh?.rows) && sh.rows.length) ws['!rows'] = sh.rows;
    if (Array.isArray(sh?.merges) && sh.merges.length) ws['!merges'] = sh.merges;
    XLSX.utils.book_append_sheet(wb, ws, String(sh?.name || 'Sheet').slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

export async function exportMultiSheetObjectsXlsx(filename, sheets = []) {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  for (const sh of sheets) {
    const headers = Array.isArray(sh.headers) ? sh.headers : [];
    const rows = Array.isArray(sh.rows) ? sh.rows : [];
    const ws = XLSX.utils.json_to_sheet(rows, headers.length ? { header: headers } : undefined);
    const colsSource = headers.length ? headers : Object.keys(rows[0] || {});
    ws['!cols'] = colsSource.map(h => ({ wch: Math.max(14, String(h).length + 4) }));
    XLSX.utils.book_append_sheet(wb, ws, String(sh.name || 'Sheet').slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

export function downloadOpsCsvObjects(headers, rows, filename) {
  const escCsv = v => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.map(escCsv).join(','),
    ...(rows || []).map(r => headers.map(h => escCsv(r?.[h] ?? '')).join(','))
  ].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readOpsSpreadsheetObjects(file) {
  const name = String(file?.name || '');
  if (/\.csv$/i.test(name)) {
    const text = String(await file.text()).replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        if (row.some(c => c.trim() !== '')) rows.push(row);
        row = [];
        cell = '';
      } else cell += ch;
    }
    row.push(cell);
    if (row.some(c => c.trim() !== '')) rows.push(row);
    if (rows.length < 2) return [];
    const headers = rows[0].map(h => String(h || '').trim());
    return rows.slice(1).map(cols => {
      const obj = {};
      headers.forEach((h, idx) => { if (h) obj[h] = cols[idx] ?? ''; });
      return obj;
    });
  }
  const XLSX = await loadXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) throw new Error('File spreadsheet kosong.');
  return XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
}

// ============================================================================
// State Adapter (Demo LocalStorage + Live Supabase)
// ============================================================================
export function readStoredPlanManual() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATIONERY_PLAN_MANUAL_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function saveStoredPlanManual(map) {
  try {
    localStorage.setItem(STATIONERY_PLAN_MANUAL_KEY, JSON.stringify(map || {}));
  } catch {}
}

export function readStoredPrDrafts() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATIONERY_PR_DRAFTS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveStoredPrDrafts(drafts) {
  try {
    localStorage.setItem(STATIONERY_PR_DRAFTS_KEY, JSON.stringify(Array.isArray(drafts) ? drafts : []));
  } catch {}
}

export function readStoredStockDrafts() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATIONERY_STOCK_DRAFTS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveStoredStockDrafts(drafts) {
  try {
    localStorage.setItem(STATIONERY_STOCK_DRAFTS_KEY, JSON.stringify(Array.isArray(drafts) ? drafts : []));
  } catch {}
}

export function readStoredDepartments() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATIONERY_DEPTS_KEY) || 'null');
    return Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveStoredDepartments(depts) {
  try {
    localStorage.setItem(STATIONERY_DEPTS_KEY, JSON.stringify(depts || []));
  } catch {}
}

export function readStoredMaterialMeta() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATIONERY_MATERIAL_META_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function saveStoredMaterialMeta(meta) {
  try {
    localStorage.setItem(STATIONERY_MATERIAL_META_KEY, JSON.stringify(meta || {}));
  } catch {}
}

export function extractMaterialMetaMap(items = [], stkMod = null) {
  const normCode = stkMod?.normalizeMaterialCode || (v => String(v || '').trim());
  const defPUnit = stkMod?.deriveDefaultPurchaseUnit || ((_, u) => String(u || 'PCS').trim().toUpperCase());
  const out = {};
  for (const it of items || []) {
    const code = normCode(it?.item_code, 0);
    if (!code) continue;
    out[code] = {
      purchase_unit: String(it?.purchase_unit || defPUnit(it?.item_name || '', it?.unit || 'PCS')).trim().toUpperCase(),
      conversion_qty: Math.max(1, Number(it?.conversion_qty ?? 1) || 1),
      purchase_unit_price: Math.max(0, Math.round(Number(it?.purchase_unit_price ?? it?.purchaseUnitPrice ?? 0) || 0)),
      warehouse_capacity: Math.max(0, Math.round(Number(it?.warehouse_capacity ?? 0) || 0)),
      min_purchase_qty: Math.max(1, Number(it?.min_purchase_qty) || 1)
    };
  }
  return out;
}

export function mergeMaterialMeta(items = [], metaMap = {}, stkMod = null) {
  const normCode = stkMod?.normalizeMaterialCode || (v => String(v || '').trim());
  const normItems = stkMod?.normalizeStationeryItems || (arr => Array.isArray(arr) ? arr : []);
  return normItems(
    (items || []).map(it => {
      const code = normCode(it?.item_code, 0);
      const meta = (code && metaMap?.[code]) || (it?.item_code && metaMap?.[it.item_code]) || null;
      if (!meta) return it;
      const sqlPrice = it?.purchase_unit_price;
      const resolvedPrice = (sqlPrice !== undefined && sqlPrice !== null && Number(sqlPrice) > 0)
        ? Number(sqlPrice)
        : (meta.purchase_unit_price ?? sqlPrice ?? 0);
      return {
        ...it,
        purchase_unit: meta.purchase_unit || it.purchase_unit,
        conversion_qty: meta.conversion_qty ?? it.conversion_qty,
        purchase_unit_price: Math.max(0, Math.round(Number(resolvedPrice) || 0)),
        warehouse_capacity: meta.warehouse_capacity ?? it.warehouse_capacity,
        min_purchase_qty: meta.min_purchase_qty ?? it.min_purchase_qty
      };
    })
  );
}

export function toSqlStationeryItemRow(it) {
  return {
    id: String(it.id),
    item_code: String(it.item_code),
    item_name: String(it.item_name),
    unit: String(it.unit || 'PCS'),
    opening_stock: Number(it.opening_stock ?? 0),
    current_stock: Number(it.current_stock ?? 0),
    min_stock: Number(it.min_stock ?? 2),
    purchase_unit_price: Math.max(0, Math.round(Number(it.purchase_unit_price ?? 0) || 0)),
    is_active: it.is_active !== false,
    updated_at: new Date().toISOString()
  };
}

export function buildEmptyLiveOpsState() {
  const settings = normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  const stationeryDepartments = buildFallbackStationeryDepts([], settings.stationery.canonicalSlocs);
  settings.stationery.canonicalSlocs = stationeryDepartments.map(d => d.name);
  return {
    settings,
    calendarDays: [],
    uploadBatches: [],
    rawEvents: [],
    rawEventStats: null,
    staffReviews: [],
    staffMealOverrides: [],
    conditionalHolidays: [],
    cutiBalances: [],
    driverSchedules: [],
    driverReconciliations: [],
    driverAdjustments: { kurangGajiByDriver: {} },
    driverChecksheetOverrides: {},
    stationeryItems: [],
    stationeryDepartments,
    stationeryMovements: [],
    stationeryPlanManual: readStoredPlanManual(),
    stationeryPrDrafts: readStoredPrDrafts(),
    stationeryStockDrafts: readStoredStockDrafts(),
    hrmsConfig: readStoredDemoHrmsConfig()
  };
}

async function buildInitialDemoOpsState() {
  const [seedMod, stkMod] = await Promise.all([loadOpsSeedModule(), loadStationeryLogicModule()]);
  _cachedSeedEmployees = seedMod.SEED_EMPLOYEES;
  const settings = normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  const stationeryDepartments = stkMod.normalizeStationeryDepartments(seedMod.SEED_STATIONERY_DEPARTMENTS, settings.stationery.canonicalSlocs);
  settings.stationery.canonicalSlocs = stationeryDepartments.map(d => d.name);
  return {
    settings,
    calendarDays: structuredClone(seedMod.SEED_CALENDAR_DAYS),
    uploadBatches: structuredClone(seedMod.SEED_ATTENDANCE_BATCHES),
    rawEvents: structuredClone(seedMod.SEED_ATTENDANCE_EVENTS),
    rawEventStats: null,
    staffReviews: structuredClone(seedMod.SEED_STAFF_REVIEWS),
    staffMealOverrides: structuredClone(seedMod.SEED_STAFF_MEAL_OVERRIDES),
    conditionalHolidays: [],
    cutiBalances: structuredClone(seedMod.SEED_CUTI_BALANCES),
    driverSchedules: structuredClone(seedMod.SEED_DRIVER_SCHEDULES),
    driverReconciliations: structuredClone(seedMod.SEED_DRIVER_RECONCILIATIONS),
    driverAdjustments: structuredClone(seedMod.SEED_DRIVER_ADJUSTMENTS),
    driverChecksheetOverrides: {},
    stationeryItems: stkMod.normalizeStationeryItems(structuredClone(seedMod.SEED_STATIONERY_ITEMS)),
    stationeryDepartments,
    stationeryMovements: structuredClone(seedMod.SEED_STATIONERY_MOVEMENTS),
    stationeryPlanManual: readStoredPlanManual(),
    stationeryPrDrafts: readStoredPrDrafts(),
    stationeryStockDrafts: readStoredStockDrafts(),
    hrmsConfig: readStoredDemoHrmsConfig()
  };
}

export async function readDemoOpsState() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_OPS_STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      const [seedMod, stkMod] = await Promise.all([loadOpsSeedModule(), loadStationeryLogicModule()]);
      _cachedSeedEmployees = seedMod.SEED_EMPLOYEES;
      const settings = normalizeOpsSettings(raw.settings || DEFAULT_OPS_SETTINGS);
      const rawDepts = Array.isArray(raw.stationeryDepartments) && raw.stationeryDepartments.length
        ? raw.stationeryDepartments
        : (readStoredDepartments() || seedMod.SEED_STATIONERY_DEPARTMENTS);
      const stationeryDepartments = stkMod.normalizeStationeryDepartments(rawDepts, settings.stationery.canonicalSlocs);
      settings.stationery.canonicalSlocs = stationeryDepartments.map(d => d.name);

      let atkItems = stkMod.normalizeStationeryItems(
        Array.isArray(raw.stationeryItems) && raw.stationeryItems.length ? raw.stationeryItems : seedMod.SEED_STATIONERY_ITEMS
      );
      let atkMovements = Array.isArray(raw.stationeryMovements) ? raw.stationeryMovements : structuredClone(seedMod.SEED_STATIONERY_MOVEMENTS);

      if (!localStorage.getItem(ATK_STOCK_CLEANUP_KEY)) {
        atkItems = atkItems.map(it => ({ ...it, opening_stock: 0, current_stock: 0 }));
        atkMovements = [];
      }

      const nextState = {
        settings,
        calendarDays: Array.isArray(raw.calendarDays) ? raw.calendarDays : structuredClone(seedMod.SEED_CALENDAR_DAYS),
        uploadBatches: Array.isArray(raw.uploadBatches) ? raw.uploadBatches : structuredClone(seedMod.SEED_ATTENDANCE_BATCHES),
        rawEvents: Array.isArray(raw.rawEvents) ? raw.rawEvents : structuredClone(seedMod.SEED_ATTENDANCE_EVENTS),
        rawEventStats: null,
        staffReviews: Array.isArray(raw.staffReviews) ? raw.staffReviews : structuredClone(seedMod.SEED_STAFF_REVIEWS),
        staffMealOverrides: Array.isArray(raw.staffMealOverrides) ? raw.staffMealOverrides : structuredClone(seedMod.SEED_STAFF_MEAL_OVERRIDES),
        conditionalHolidays: Array.isArray(raw.conditionalHolidays) ? raw.conditionalHolidays : [],
        cutiBalances: Array.isArray(raw.cutiBalances) ? raw.cutiBalances : structuredClone(seedMod.SEED_CUTI_BALANCES),
        driverSchedules: Array.isArray(raw.driverSchedules) ? raw.driverSchedules : structuredClone(seedMod.SEED_DRIVER_SCHEDULES),
        driverReconciliations: Array.isArray(raw.driverReconciliations) ? raw.driverReconciliations : structuredClone(seedMod.SEED_DRIVER_RECONCILIATIONS),
        driverAdjustments: raw.driverAdjustments && typeof raw.driverAdjustments === 'object' ? raw.driverAdjustments : structuredClone(seedMod.SEED_DRIVER_ADJUSTMENTS),
        driverChecksheetOverrides: raw.driverChecksheetOverrides && typeof raw.driverChecksheetOverrides === 'object' ? raw.driverChecksheetOverrides : {},
        stationeryItems: atkItems,
        stationeryDepartments,
        stationeryMovements: atkMovements,
        stationeryPlanManual: raw.stationeryPlanManual && typeof raw.stationeryPlanManual === 'object'
          ? raw.stationeryPlanManual
          : readStoredPlanManual(),
        stationeryPrDrafts: Array.isArray(raw.stationeryPrDrafts)
          ? raw.stationeryPrDrafts
          : readStoredPrDrafts(),
        stationeryStockDrafts: Array.isArray(raw.stationeryStockDrafts)
          ? raw.stationeryStockDrafts
          : readStoredStockDrafts(),
        hrmsConfig: raw.hrmsConfig && typeof raw.hrmsConfig === 'object'
          ? normalizeHrmsConnectorConfig(raw.hrmsConfig)
          : readStoredDemoHrmsConfig()
      };
      if (!localStorage.getItem(ATK_STOCK_CLEANUP_KEY)) {
        localStorage.setItem(ATK_STOCK_CLEANUP_KEY, '1');
        saveDemoOpsState(nextState);
      }
      return nextState;
    }
  } catch {}
  localStorage.setItem(ATK_STOCK_CLEANUP_KEY, '1');
  const initial = await buildInitialDemoOpsState();
  saveDemoOpsState(initial);
  return initial;
}

export function saveDemoOpsState(nextState) {
  try {
    localStorage.setItem(DEMO_OPS_STORAGE_KEY, JSON.stringify(nextState));
  } catch {}
  bumpOpsDataRevision();
  return nextState;
}

export function applyOpsSettingsRows(state, settingsRows, materialMeta) {
  let deptRows = null;
  let nextMeta = materialMeta || readStoredMaterialMeta();
  if (Array.isArray(settingsRows)) {
    const opsRow = settingsRows.find(r => r.key === OPS_SETTINGS_KEY);
    const adjRow = settingsRows.find(r => r.key === DRIVER_ADJUSTMENTS_KEY);
    const csOvRow = settingsRows.find(r => r.key === DRIVER_CHECKSHEET_OVERRIDES_KEY);
    const csMonthRows = settingsRows
      .filter(r => String(r?.key || '').startsWith(DRIVER_CHECKSHEET_OVERRIDES_PREFIX) && r?.value && typeof r.value === 'object')
      .sort((a, b) => String(a.key).localeCompare(String(b.key)));
    const deptRow = settingsRows.find(r => r.key === STATIONERY_DEPTS_KEY);
    const planRow = settingsRows.find(r => r.key === STATIONERY_PLAN_MANUAL_KEY);
    const draftsRow = settingsRows.find(r => r.key === STATIONERY_PR_DRAFTS_KEY);
    const stockDraftsRow = settingsRows.find(r => r.key === STATIONERY_STOCK_DRAFTS_KEY);
    const matMetaRow = settingsRows.find(r => r.key === STATIONERY_MATERIAL_META_KEY);
    const hrmsRow = settingsRows.find(r => r.key === HRMS_CONNECTOR_SETTINGS_KEY);
    if (opsRow?.value) state.settings = normalizeOpsSettings(opsRow.value);
    if (adjRow?.value && typeof adjRow.value === 'object') state.driverAdjustments = adjRow.value;
    if ((csOvRow?.value && typeof csOvRow.value === 'object') || csMonthRows.length) {
      const mergedCs = mergeDriverChecksheetOverrideMaps(
        csOvRow?.value && typeof csOvRow.value === 'object' ? csOvRow.value : null,
        ...csMonthRows.map(r => r.value)
      );
      state.driverChecksheetOverrides = mergedCs;
      state._driverChecksheetMonths = [...splitDriverChecksheetOverridesByMonth(mergedCs).keys()].sort();
    }
    if (!state._settingsUpdatedAt || typeof state._settingsUpdatedAt !== 'object') {
      state._settingsUpdatedAt = {};
    }
    for (const r of settingsRows) {
      if (r?.key && r?.updated_at) state._settingsUpdatedAt[r.key] = String(r.updated_at);
    }
    if (Array.isArray(deptRow?.value)) deptRows = deptRow.value;
    if (planRow?.value && typeof planRow.value === 'object') state.stationeryPlanManual = planRow.value;
    if (Array.isArray(draftsRow?.value)) state.stationeryPrDrafts = draftsRow.value;
    if (Array.isArray(stockDraftsRow?.value)) state.stationeryStockDrafts = stockDraftsRow.value;
    if (matMetaRow?.value && typeof matMetaRow.value === 'object') {
      nextMeta = { ...nextMeta, ...matMetaRow.value };
    }
    if (hrmsRow?.value && typeof hrmsRow.value === 'object') {
      state.hrmsConfig = normalizeHrmsConnectorConfig(hrmsRow.value);
    }
  }
  state.stationeryDepartments = buildFallbackStationeryDepts(
    deptRows || readStoredDepartments(),
    state.settings.stationery.canonicalSlocs
  );
  state.settings.stationery.canonicalSlocs = state.stationeryDepartments.map(d => d.name);
  return nextMeta;
}

export async function fetchStaffAttendanceSummaryRpc(sb, startDate, endDate, entity = 'ALL') {
  if (!sb || typeof sb.rpc !== 'function' || !startDate || !endDate) return null;
  try {
    const { data, error } = await sb.rpc('get_staff_attendance_summary_rpc', {
      p_start_date: startDate,
      p_end_date: endDate,
      p_entity: entity || 'ALL'
    });
    if (error || !data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}

export async function fetchStationeryPeriodikBundleRpc(sb, monthKey = null, horizon = '2w') {
  if (!sb || typeof sb.rpc !== 'function') return null;
  try {
    const { data, error } = await sb.rpc('get_stationery_periodik_bundle', {
      p_month: monthKey || null,
      p_horizon: horizon || '2w'
    });
    if (error || !data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}

async function fetchPagedRawEventsRange(sb, minDate = '', maxDate = '', maxRows = 10000) {
  const all = [];
  const pageSize = 1000;
  try {
    for (let offset = 0; offset < maxRows; offset += pageSize) {
      let evQuery = sb.from('attendance_raw_events').select('*');
      if (minDate && typeof evQuery.gte === 'function') evQuery = evQuery.gte('work_date', minDate);
      if (maxDate && typeof evQuery.lte === 'function') evQuery = evQuery.lte('work_date', maxDate);
      if (typeof evQuery.order === 'function') evQuery = evQuery.order('work_date', { ascending: false });
      const canRange = typeof evQuery.range === 'function';
      if (canRange) {
        evQuery = evQuery.range(offset, offset + pageSize - 1);
      } else if (typeof evQuery.limit === 'function') {
        evQuery = evQuery.limit(2500);
      }
      const res = await withTimeoutRace(evQuery, DEFAULT_RPC_TIMEOUT_MS, { data: null, error: { message: 'Timeout rawEvents' } });
      if (res?.error || !Array.isArray(res?.data) || !res.data.length) break;
      all.push(...res.data);
      if (!canRange || res.data.length < pageSize) break;
    }
    return { data: all, error: null };
  } catch (err) {
    return { data: all.length ? all : null, error: err };
  }
}

async function fetchPagedRawEvents(sb, cutoffIso, maxRows = 10000) {
  return fetchPagedRawEventsRange(sb, cutoffIso, '', maxRows);
}

export async function fetchFreshLiveOpsState(sb, domain = 'all', baseState = null, { onProgress = null, includeRawEvents = false } = {}) {
  const targetDomain = normalizeOpsDomainKey(domain);
  const loadedTargets = expandOpsDomainTargets(targetDomain);
  const state = baseState && typeof baseState === 'object' ? { ...baseState } : buildEmptyLiveOpsState();
  const currentDayOfMonth = Math.max(1, new Date().getDate());
  const daysBack = targetDomain === 'driver'
    ? currentDayOfMonth
    : (targetDomain === 'attendance' || targetDomain === 'attendance_upload')
      ? 65
      : (targetDomain === 'vehicle' ? 90 : 120);
  const cutoffIso = targetDomain === 'driver'
    ? `${getLocalCurrentMonthKey()}-01`
    : resolveOpsCutoffIso(daysBack);

  try {
    onProgress?.(52, 'Memuat data operasional...');
    if (typeof sb.rpc === 'function') {
      const rpcRes = await safeRpcCall(sb, 'list_ops_domain_bundle', { p_domain: targetDomain, p_days_back: daysBack }, { timeoutMs: 18000 });
      if (!rpcRes?.error && rpcRes?.data && typeof rpcRes.data === 'object') {
        const bundle = rpcRes.data;
        onProgress?.(86, 'Menyusun data operasional...');
        const materialMeta = applyOpsSettingsRows(state, bundle.settingsRows, readStoredMaterialMeta());
        if (Array.isArray(bundle.calendarDays)) state.calendarDays = bundle.calendarDays;
        if (Array.isArray(bundle.uploadBatches)) state.uploadBatches = bundle.uploadBatches;
        if (Array.isArray(bundle.rawEvents)) {
          if (bundle.rawEvents.length) {
            void persistRawEventPartitions(bundle.rawEvents).then(rawMonths => {
              if (rawMonths.length && opsStateCache) {
                opsStateCache._rawEventMonths = [...new Set([...(opsStateCache._rawEventMonths || []), ...rawMonths])].sort();
              }
            }).catch(() => {});
          }
          if (includeRawEvents || targetDomain === 'attendance_upload') {
            state.rawEvents = bundle.rawEvents;
            state._rawEventsIncluded = true;
          } else {
            state.rawEvents = [];
            state._rawEventsIncluded = false;
          }
        }
        if (bundle.rawEventStats && typeof bundle.rawEventStats === 'object') {
          state.rawEventStats = bundle.rawEventStats;
        } else if (bundle.rawEventCount !== undefined || bundle.readyEventCount !== undefined) {
          state.rawEventStats = {
            rawEventCount: Number(bundle.rawEventCount || 0),
            readyEventCount: Number(bundle.readyEventCount || 0)
          };
        } else if (targetDomain === 'all' || targetDomain === 'attendance' || targetDomain === 'attendance_upload') {
          state.rawEventStats = null;
        }
        if (Array.isArray(bundle.staffReviews)) state.staffReviews = bundle.staffReviews;
        if (Array.isArray(bundle.conditionalHolidays)) state.conditionalHolidays = bundle.conditionalHolidays;
        if (Array.isArray(bundle.cutiBalances)) state.cutiBalances = bundle.cutiBalances;
        if (Array.isArray(bundle.staffMealOverrides)) state.staffMealOverrides = bundle.staffMealOverrides;
        if (Array.isArray(bundle.driverSchedules)) state.driverSchedules = bundle.driverSchedules;
        if (Array.isArray(bundle.driverReconciliations)) state.driverReconciliations = bundle.driverReconciliations;
        if (Array.isArray(bundle.stationeryItems) && (bundle.stationeryItems.length || state.stationeryItems.length)) {
          const stkMod = await loadStationeryLogicModule();
          state.stationeryItems = bundle.stationeryItems.length
            ? mergeMaterialMeta(bundle.stationeryItems, materialMeta, stkMod)
            : mergeMaterialMeta(state.stationeryItems, materialMeta, stkMod);
        }
        if (Array.isArray(bundle.stationeryMovements)) state.stationeryMovements = bundle.stationeryMovements;
        state._fetchError = '';
        onProgress?.(94, 'Menampilkan halaman...');
        return { state, loadedTargets };
      }
      if (rpcRes?.error && !isMissingOpsRpcError(rpcRes.error)) {
        console.warn('Operational RPC bundle fallback:', rpcRes.error.message || rpcRes.error);
      }
    }

    const needCalendar = targetDomain === 'all' || targetDomain === 'attendance' || targetDomain === 'driver';
    const needAttendance = targetDomain === 'all' || targetDomain === 'attendance';
    const needUploadSlim = targetDomain === 'attendance_upload';
    const needDriver = targetDomain === 'all' || targetDomain === 'driver';
    const needVehicle = targetDomain === 'all' || targetDomain === 'driver' || targetDomain === 'driver_schedule' || targetDomain === 'vehicle';
    const needStationery = targetDomain === 'all' || targetDomain === 'stationery';

    const queryPlan = [];
    const runTask = (slotName, promise) => queryPlan.push([slotName, withTimeoutRace(promise, DEFAULT_RPC_TIMEOUT_MS, { data: null, error: { message: `Timeout ${slotName}`, isTimeout: true } })]);

    runTask('settings', sb.from('portal_settings').select('key,value,updated_at').in('key', [
      OPS_SETTINGS_KEY,
      DRIVER_ADJUSTMENTS_KEY,
      DRIVER_CHECKSHEET_OVERRIDES_KEY,
      STATIONERY_DEPTS_KEY,
      STATIONERY_PLAN_MANUAL_KEY,
      STATIONERY_PR_DRAFTS_KEY,
      STATIONERY_STOCK_DRAFTS_KEY,
      STATIONERY_MATERIAL_META_KEY,
      HRMS_CONNECTOR_SETTINGS_KEY
    ]));
    if (needDriver || targetDomain === 'settings' || targetDomain === 'all') {
      const csMonthQ = sb.from('portal_settings').select('key,value,updated_at');
      if (typeof csMonthQ.like === 'function') {
        runTask('checksheetMonthlySettings', csMonthQ.like('key', `${DRIVER_CHECKSHEET_OVERRIDES_PREFIX}%`));
      }
    }

    if (needCalendar) {
      runTask('calendarDays', sb.from('attendance_calendar_days').select('*').order('cal_date', { ascending: true }));
      queryPlan.push(['rawEvents', fetchPagedRawEvents(sb, cutoffIso, 10000)]);
    } else if (needUploadSlim) {
      runTask('uploadBatches', sb.from('attendance_upload_batches').select('*').order('created_at', { ascending: false }).limit(30));
      const excQuery = sb.from('attendance_raw_events').select('*');
      runTask('rawEvents', (typeof excQuery.eq === 'function' ? excQuery.eq('is_exception', true) : excQuery)
        .order('work_date', { ascending: false })
        .limit(500));
    }

    if (needAttendance) {
      runTask('uploadBatches', sb.from('attendance_upload_batches').select('*').order('created_at', { ascending: false }).limit(30));
      const revQuery = sb.from('staff_attendance_reviews').select('*');
      runTask('staffReviews', typeof revQuery.gte === 'function' ? revQuery.gte('work_date', cutoffIso) : revQuery);
      runTask('conditionalHolidays', sb.from('staff_conditional_holidays').select('*'));
      runTask('cutiBalances', sb.from('employee_leave_balances').select('*').order('employee_name', { ascending: true }));
      const mealQuery = sb.from('staff_meal_overrides').select('*');
      runTask('staffMealOverrides', typeof mealQuery.gte === 'function' ? mealQuery.gte('work_date', cutoffIso) : mealQuery);
    }

    if (needVehicle) {
      const drvQuery = sb.from('driver_daily_schedules').select('*');
      runTask('driverSchedules', (typeof drvQuery.gte === 'function' ? drvQuery.gte('work_date', cutoffIso) : drvQuery)
        .order('work_date', { ascending: false }));
    }

    if (needDriver) {
      const recQuery = sb.from('driver_attendance_reconciliations').select('*');
      runTask('driverReconciliations', typeof recQuery.gte === 'function' ? recQuery.gte('work_date', cutoffIso) : recQuery);
      if (!needAttendance) {
        const drvRevQuery = sb.from('staff_attendance_reviews').select('*');
        runTask('staffReviews', typeof drvRevQuery.gte === 'function' ? drvRevQuery.gte('work_date', cutoffIso) : drvRevQuery);
      }
    }

    if (needStationery) {
      runTask('stationeryItems', sb.from('stationery_items').select('*').order('item_name', { ascending: true }));
      runTask('stationeryMovements', sb.from('stationery_movements').select('*').order('tx_date', { ascending: false }).order('created_at', { ascending: false }).limit(5000));
    }

    let settledCount = 0;
    const totalTasks = Math.max(1, queryPlan.length);
    const settled = await Promise.allSettled(queryPlan.map(([, p]) => Promise.resolve(p).finally(() => {
      settledCount += 1;
      onProgress?.(55 + Math.round((settledCount / totalTasks) * 35), 'Memuat data...');
    })));
    const results = Object.create(null);
    const failedSlots = [];
    queryPlan.forEach(([name], i) => {
      const val = settled[i]?.status === 'fulfilled' ? settled[i].value : null;
      results[name] = val;
      if (!val || val.error) failedSlots.push(name);
    });

    const combinedSettingsRows = [
      ...(Array.isArray(results.settings?.data) ? results.settings.data : []),
      ...(Array.isArray(results.checksheetMonthlySettings?.data) ? results.checksheetMonthlySettings.data : [])
    ];
    const materialMeta = applyOpsSettingsRows(state, combinedSettingsRows, readStoredMaterialMeta());

    if (Array.isArray(results.calendarDays?.data)) state.calendarDays = results.calendarDays.data;
    if (Array.isArray(results.uploadBatches?.data)) state.uploadBatches = results.uploadBatches.data;
    const trunc = { ...(state._truncated || {}) };
    if (Array.isArray(results.rawEvents?.data)) {
      if (results.rawEvents.data.length) {
        const rawMonths = await persistRawEventPartitions(results.rawEvents.data);
        if (rawMonths.length) {
          state._rawEventMonths = [...new Set([...(state._rawEventMonths || []), ...rawMonths])].sort();
        }
      }
      if (includeRawEvents || needUploadSlim) {
        state.rawEvents = results.rawEvents.data;
        state._rawEventsIncluded = true;
      } else {
        state.rawEvents = [];
        state._rawEventsIncluded = false;
      }
      trunc.rawEvents = Boolean(needCalendar && results.rawEvents.data.length >= 10000);
      if (needCalendar) state.rawEventStats = null;
    }
    if (Array.isArray(results.staffReviews?.data)) state.staffReviews = results.staffReviews.data;
    if (Array.isArray(results.conditionalHolidays?.data)) state.conditionalHolidays = results.conditionalHolidays.data;
    if (Array.isArray(results.cutiBalances?.data)) state.cutiBalances = results.cutiBalances.data;
    if (Array.isArray(results.driverSchedules?.data)) state.driverSchedules = results.driverSchedules.data;
    if (needStationery) {
      const stkMod = await loadStationeryLogicModule();
      if (Array.isArray(results.stationeryItems?.data) && results.stationeryItems.data.length) {
        state.stationeryItems = mergeMaterialMeta(results.stationeryItems.data, materialMeta, stkMod);
      } else {
        state.stationeryItems = mergeMaterialMeta(state.stationeryItems, materialMeta, stkMod);
      }
      if (Array.isArray(results.stationeryMovements?.data)) {
        state.stationeryMovements = results.stationeryMovements.data;
        trunc.stationeryMovements = results.stationeryMovements.data.length >= 5000;
      }
    }
    if (Object.values(trunc).some(Boolean)) state._truncated = trunc;
    if (Array.isArray(results.driverReconciliations?.data)) state.driverReconciliations = results.driverReconciliations.data;
    if (Array.isArray(results.staffMealOverrides?.data)) state.staffMealOverrides = results.staffMealOverrides.data;
    state._fetchError = failedSlots.length === queryPlan.length
      ? 'Gagal mengambil data operasional dari server.'
      : '';
    onProgress?.(94, 'Menampilkan halaman...');
  } catch (err) {
    state._fetchError = err?.message || 'Gagal memuat data operasional.';
    console.warn('Operational schema check fallback:', err?.message || err);
  }
  return { state, loadedTargets };
}

export function triggerOpsBackgroundRevalidate(sb, modeKey, domain = 'all', { includeRawEvents = false } = {}) {
  if (opsStateRevalidatePromise || opsStateInflight.size > 0 || !sb) return;
  const targetDomain = normalizeOpsDomainKey(domain);
  const startEpoch = opsStateMutationEpoch;
  opsStateRevalidatePromise = fetchFreshLiveOpsState(sb, targetDomain, opsStateCache, { includeRawEvents })
    .then(async ({ state: fresh, loadedTargets }) => {
      if (startEpoch !== opsStateMutationEpoch) return opsStateCache;
      opsStateCache = fresh;
      opsStateCacheAt = Date.now();
      opsStateCacheMode = modeKey;
      loadedTargets.forEach(d => opsStateLoadedDomains.add(d));
      fresh._loadedDomains = [...opsStateLoadedDomains];
      bumpOpsDataRevision();
      await persistOpsStatePartitions(fresh, { loadedDomains: [...opsStateLoadedDomains] });
      return fresh;
    })
    .catch(() => null)
    .finally(() => {
      opsStateRevalidatePromise = null;
    });
}

export async function loadOpsState(ctx, force = false, options = {}) {
  if (ctx && typeof ctx === 'object') {
    _lastOpsOutboxCtx = ctx;
    if (!ctx.isDemoMode && ctx.supabase) void initOpsOutboxAutoFlush(() => _lastOpsOutboxCtx);
  }
  const domain = normalizeOpsDomainKey(options?.domain || 'all');
  const includeRawEvents = Boolean(options?.includeRawEvents || domain === 'attendance_upload');
  const requiredTargets = expandOpsDomainTargets(domain);
  const modeKey = ctx.isDemoMode ? 'demo' : (ctx.supabase ? 'live' : 'fallback');
  const hasAllDomainsLoaded = () => requiredTargets.every(d => opsStateLoadedDomains.has(d)) && (!includeRawEvents || opsStateCache?._rawEventsIncluded);
  const onProgress = typeof options?.onProgress === 'function' ? options.onProgress : ctx?.reportLoadProgress;

  if (!force && opsStateCache && opsStateCacheMode === modeKey && hasAllDomainsLoaded()) {
    await applyPendingOutboxOverlaysToState(opsStateCache).catch(() => {});
    if ((Date.now() - opsStateCacheAt) >= OPS_STATE_TTL_MS && modeKey === 'live') {
      triggerOpsBackgroundRevalidate(ctx.supabase, modeKey, domain, { includeRawEvents });
    }
    onProgress?.(92, 'Menampilkan data...');
    return opsStateCache;
  }
  if (ctx.isDemoMode || !ctx.supabase) {
    onProgress?.(55, 'Memuat data...');
    const demoState = await readDemoOpsState();
    opsStateCache = demoState;
    opsStateCacheAt = Date.now();
    opsStateCacheMode = modeKey;
    opsStateLoadedDomains = new Set(expandOpsDomainTargets('all'));
    onProgress?.(92, 'Menampilkan data...');
    return demoState;
  }
  const inflightKey = includeRawEvents ? `${domain}::raw` : domain;
  const inflight = opsStateInflight.get(inflightKey)
    || opsStateInflight.get('all')
    || (domain === 'settings' ? (opsStateInflight.get('attendance_upload::raw') || opsStateInflight.get('attendance::raw') || opsStateInflight.get('attendance')) : null);
  if (!force && inflight) {
    onProgress?.(60, 'Menyinkronkan data...');
    const res = await inflight;
    onProgress?.(92, 'Menampilkan data...');
    return res;
  }
  const sb = ctx.supabase;
  const startEpoch = opsStateMutationEpoch;
  const fetchTask = (async () => {
    if (!force) {
      onProgress?.(44, 'Memeriksa cache lokal...');
      const partHit = await readOpsStatePartitionsFromIdb(requiredTargets, {
        baseState: opsStateCache,
        includeRawEvents
      }).catch(() => null);
      if (startEpoch !== opsStateMutationEpoch && opsStateCache && hasAllDomainsLoaded()) {
        await applyPendingOutboxOverlaysToState(opsStateCache).catch(() => {});
        return opsStateCache;
      }
      if (partHit?.state) {
        await applyPendingOutboxOverlaysToState(partHit.state).catch(() => {});
        opsStateCache = partHit.state;
        opsStateCacheAt = partHit.savedAt || Date.now();
        opsStateCacheMode = modeKey;
        partHit.loadedDomains.forEach(d => opsStateLoadedDomains.add(d));
        opsStateCache._loadedDomains = [...opsStateLoadedDomains];
        if (hasAllDomainsLoaded()) {
          if (partHit.stale || (Date.now() - opsStateCacheAt) >= OPS_STATE_TTL_MS) {
            triggerOpsBackgroundRevalidate(sb, modeKey, domain, { includeRawEvents });
          }
          onProgress?.(92, 'Menampilkan dari cache...');
          return opsStateCache;
        }
      } else {
        // Opportunistically clean up legacy monolithic ops_state_snapshot key
        cacheDelete(OPS_STATE_IDB_KEY).catch(() => {});
      }
    }
    const { state, loadedTargets } = await fetchFreshLiveOpsState(sb, domain, opsStateCache, { onProgress, includeRawEvents });
    if (startEpoch !== opsStateMutationEpoch && opsStateCache && hasAllDomainsLoaded()) {
      await applyPendingOutboxOverlaysToState(opsStateCache).catch(() => {});
      return opsStateCache;
    }
    await applyPendingOutboxOverlaysToState(state).catch(() => {});
    opsStateCache = state;
    opsStateCacheAt = Date.now();
    opsStateCacheMode = modeKey;
    loadedTargets.forEach(d => opsStateLoadedDomains.add(d));
    state._loadedDomains = [...opsStateLoadedDomains];
    bumpOpsDataRevision();
    markOpsWarmHint(true);
    void persistOpsStatePartitions(state, { loadedDomains: [...opsStateLoadedDomains] });
    return state;
  })();

  const trackedPromise = fetchTask.finally(() => {
    if (opsStateInflight.get(inflightKey) === trackedPromise) {
      opsStateInflight.delete(inflightKey);
    }
  });
  opsStateInflight.set(inflightKey, trackedPromise);
  return trackedPromise;
}

export function preloadOpsState(ctx, options = {}) {
  const domainTask = loadOpsState(ctx, false, options).catch(() => null);
  const view = String(options?.view || '');
  if (!ctx?.isDemoMode && typeof ctx?.supabase?.rpc === 'function' && view) {
    const hostEl = typeof document !== 'undefined'
      ? (document.getElementById('admin-content') || document.getElementById('main-content'))
      : null;
    const todayIso = getLocalTodayIso();
    if (view === 'attendanceStaffManagement') {
      const df = hostEl?.dataset?.staffDateFrom || todayIso;
      const dtRaw = hostEl?.dataset?.staffDateTo || df;
      const dt = dtRaw < df ? df : dtRaw;
      const ent = hostEl?.dataset?.staffEntity || 'ALL';
      void callStaffComputedRpc(ctx.supabase, { startDate: df, endDate: dt, entity: ent, mode: 'manage' });
    } else if (view === 'attendanceStaffReports' || view === 'attendanceReport' || view === 'mealAllowanceReport') {
      const activeCard = view === 'mealAllowanceReport'
        ? 'uang_makan'
        : (view === 'attendanceReport' ? 'absensi' : (hostEl?.dataset?.staffRepCard || 'absensi'));
      const ent = activeCard === 'uang_makan'
        ? (hostEl?.dataset?.staffMealEntity || 'ALL')
        : (hostEl?.dataset?.staffRepEntity || 'ALL');
      if (activeCard === 'uang_makan') {
        const anchor = hostEl?.dataset?.staffMealAnchor || todayIso;
        void callStaffMealRpc(ctx.supabase, { anchorDate: anchor, entity: ent });
      } else {
        const seedSettings = opsStateCache?.settings || DEFAULT_OPS_SETTINGS;
        const periodKey = hostEl?.dataset?.staffRepPeriod || getStaffPayrollPeriodKeyForDate(todayIso, seedSettings);
        const absWin = getStaffPayrollPeriodWindow(periodKey, seedSettings);
        void callStaffComputedRpc(ctx.supabase, { startDate: absWin.startDate, endDate: absWin.endDate, entity: ent, mode: 'report' });
      }
    }
  }
  return domainTask;
}

let liveEmployeesCache = null;
let liveEmployeesFetchPromise = null;

export async function ensureLiveEmployeesLoaded(ctx) {
  const fromDir = Array.isArray(ctx?.getEmployees?.()) ? ctx.getEmployees() : [];
  if (fromDir.some(e => Boolean(normalizeUuidOrNull(e?.id)))) {
    liveEmployeesCache = fromDir;
    return fromDir;
  }
  if (ctx?.isDemoMode || !ctx?.supabase) {
    if (fromDir.length) return fromDir;
    if (!_cachedSeedEmployees.length) {
      const { SEED_EMPLOYEES } = await loadOpsSeedModule();
      _cachedSeedEmployees = SEED_EMPLOYEES;
    }
    return [..._cachedSeedEmployees];
  }
  if (Array.isArray(liveEmployeesCache) && liveEmployeesCache.some(e => Boolean(normalizeUuidOrNull(e?.id)))) {
    return liveEmployeesCache;
  }
  if (!liveEmployeesFetchPromise) {
    liveEmployeesFetchPromise = (async () => {
      try {
        const all = [];
        for (let offset = 0; offset < 5000; offset += 1000) {
          let q = ctx.supabase
            .from('employees')
            .select('id,applicant_id,employee_no,full_name,department,position,employment_status,join_date,home_base,company_entity');
          if (typeof q.order === 'function') q = q.order('created_at', { ascending: false }).order('id', { ascending: true });
          if (typeof q.range === 'function') q = q.range(offset, offset + 999);
          else if (typeof q.limit === 'function') q = q.limit(1000);
          const res = await q;
          if (res?.error || !Array.isArray(res?.data) || !res.data.length) break;
          all.push(...res.data);
          if (typeof q.range !== 'function' || res.data.length < 1000) break;
        }
        if (all.length) {
          liveEmployeesCache = all;
          return all;
        }
      } catch {}
      return fromDir;
    })().finally(() => {
      liveEmployeesFetchPromise = null;
    });
  }
  return liveEmployeesFetchPromise;
}

export function getAllKnownEmployees(ctx) {
  const fromDir = Array.isArray(ctx?.getEmployees?.()) ? ctx.getEmployees() : [];
  if (fromDir.length) return fromDir;
  if (!ctx?.isDemoMode && ctx?.supabase) {
    return Array.isArray(liveEmployeesCache) ? liveEmployeesCache : [];
  }
  return [..._cachedSeedEmployees];
}

export function renderBatchStatusBadge(status = '') {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'failed') return '<span class="pill danger">Gagal</span>';
  if (s === 'processing') return '<span class="pill gold">Diproses</span>';
  if (s === 'partial_exceptions') return '<span class="pill gold">Ada Pengecualian</span>';
  return '<span class="pill green">Tersimpan</span>';
}

export function chunkPunchesByEmpDate(punches, maxChunkSize = 1200) {
  if (!Array.isArray(punches) || !punches.length) return [];
  const groups = new Map();
  for (const p of punches) {
    const key = `${compactNik(p.employee_no || p.machine_pin || '') || normKey(p.employee_name || '')}|${p.work_date || ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const chunks = [];
  let current = [];
  for (const grp of groups.values()) {
    if (current.length > 0 && current.length + grp.length > maxChunkSize) {
      chunks.push(current);
      current = [];
    }
    current.push(...grp);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function getStaffEmployeesList(ctx, settings, entityFilter = 'ALL', includeDrivers = false, { forMeal = false, reportKey = '' } = {}) {
  return getAllKnownEmployees(ctx).filter(e => {
    if (!isEmployeeActive(e)) return false;
    if (isEmployeeExcludedFromAttendance(e, settings)) return false;
    if (!includeDrivers && (/SOPIR|DRIVER/i.test(String(e.position || '')) || isEligibleDriverCheck(e, settings))) return false;
    if (forMeal && isEmployeeExcludedFromMeal(e, settings)) return false;
    if (reportKey && isEmployeeExcludedFromReport(e, settings, reportKey)) return false;
    if (entityFilter && entityFilter !== 'ALL') {
      if (normalizeCompanyEntity(e.company_entity || 'MITRA') !== entityFilter) return false;
    }
    return true;
  });
}

export const STAFF_CODE_CLASS_MAP = {
  H: 'stf-code-h',
  P: 'stf-code-p',
  T: 'stf-code-warn',
  PA: 'stf-code-warn',
  DS: 'stf-code-warn',
  A: 'stf-code-danger',
  S: 'stf-code-info',
  I: 'stf-code-info',
  CT: 'stf-code-info',
  CI: 'stf-code-ci',
  PC: 'stf-code-pc',
  PG: 'stf-code-pg',
  L: 'stf-code-off',
  OFF: 'stf-code-off',
  MENUNGGU_PERSETUJUAN: 'stf-code-reholz-pending'
};

export function getStaffCodeClass(code) {
  return STAFF_CODE_CLASS_MAP[code] || 'stf-code-muted';
}

export async function enrichOpsStateWithReholzLive(state, ctx, { startDate = '', endDate = '', force = false, mergeIntoStateRawEvents = false } = {}) {
  if (!state || typeof state !== 'object') return { ok: false, addedCount: 0, events: [], error: '', authError: '' };
  const reholzCfg = state.settings?.reholz || {};
  if (reholzCfg.enabled === false) return { ok: false, addedCount: 0, events: [], error: '', authError: '' };
  const effSettings = state.settings || getCachedOpsSettings();
  const res = await fetchReholzLiveAttendanceBundle({
    startDate,
    endDate,
    employees: getAllKnownEmployees(ctx),
    reholzSettings: reholzCfg,
    settings: effSettings,
    force
  }).catch(err => ({ ok: false, events: [], error: err?.message || 'Gagal membaca data Reholz.' }));
  const errMsg = res?.authError || res?.error || '';
  if (!res?.ok || !Array.isArray(res.events) || !res.events.length) {
    return { ok: Boolean(res?.ok), addedCount: 0, events: [], error: errMsg, authError: res?.authError || '' };
  }
  if (mergeIntoStateRawEvents || state._rawEventsIncluded) {
    const prevEvents = Array.isArray(state.rawEvents) ? state.rawEvents : [];
    state.rawEvents = mergeAttendanceEventLists(prevEvents, res.events);
  }
  return { ok: true, addedCount: res.events.length, events: res.events, error: errMsg, authError: '' };
}

export function overlayReholzLiveOntoComputed(computed, reholzEvents = [], settings = null) {
  if (!computed || !Array.isArray(computed.summaries)) return computed;
  const effSettings = normalizeOpsSettings(settings || getCachedOpsSettings());
  const codeLookup = buildAttendanceCodeAliasLookup(effSettings);
  const byEmpDate = new Map();
  for (const ev of reholzEvents || []) {
    if (!ev || !ev.work_date) continue;
    const nk = compactNik(ev.employee_no || '');
    if (!nk) continue;
    const key = `${nk}|${String(ev.work_date).slice(0, 10)}`;
    const prev = byEmpDate.get(key);
    if (!prev || scoreAttendanceRecordCompleteness(ev) > scoreAttendanceRecordCompleteness(prev)) {
      byEmpDate.set(key, ev);
    }
  }

  for (const sum of computed.summaries) {
    if (!sum || !Array.isArray(sum.days)) continue;
    const nk = compactNik(sum.employee_no || '');
    const isReholzEmp = /REHOLZ|RADIN/i.test(String(sum.company_entity || sum.department || ''));
    let touched = false;
    for (const d of sum.days) {
      if (!d) continue;
      const curRaw = String(d.code || '').trim().toUpperCase();
      if (curRaw && curRaw !== '-' && curRaw !== '—' && curRaw !== 'PERLU_PEMERIKSAAN_HR' && curRaw !== 'MENUNGGU_PERSETUJUAN') {
        const isReholzRow = Boolean(d.source_type === 'radin_xlsx' || d.source_type === 'reholz_live' || isReholzEmp);
        const normCur = normalizeStaffAttendanceCode(curRaw, {
          isReholz: isReholzRow && !d.is_confirmed,
          settings: effSettings,
          lookup: codeLookup
        });
        if (normCur && normCur !== curRaw) {
          d.code = normCur;
          touched = true;
        }
      }
      if (d.is_confirmed || !nk || !byEmpDate.size) continue;
      const ev = byEmpDate.get(`${nk}|${String(d.work_date || '').slice(0, 10)}`);
      if (!ev) continue;
      const rawEvToken = String(ev.raw_payload?.reholzRawCode || ev.raw_code || ev.source_status || '').trim().toUpperCase();
      const evIsPending = Boolean(ev.raw_payload?.isPendingApproval || ev.raw_code === 'MENUNGGU_PERSETUJUAN' || rawEvToken === 'MENUNGGU_PERSETUJUAN');
      const evCode = evIsPending
        ? 'MENUNGGU_PERSETUJUAN'
        : normalizeStaffAttendanceCode(rawEvToken, { isReholz: true, settings: effSettings, lookup: codeLookup });
      const dayHasStatus = Boolean(d.code && !['-', '—', 'PERLU_PEMERIKSAAN_HR'].includes(d.code));
      const dayHasPunch = Boolean(d.check_in || d.check_out);
      if (evCode === 'MENUNGGU_PERSETUJUAN' && (dayHasStatus || dayHasPunch)) {
        continue;
      }
      const dayScore = (d.check_in ? 4 : 0) + (d.check_out ? 4 : 0) + (d.check_in && d.check_out ? 2 : 0)
        + (dayHasStatus ? 3 : 0);
      const evScore = scoreAttendanceRecordCompleteness(ev);
      const isOffDayFlag = Boolean(d.isOffDay || d.is_off_day);
      const resolvedEvCode = (isOffDayFlag && evCode === 'H') ? 'P' : evCode;
      const hasExplicitNonPunchReholzCode = Boolean(resolvedEvCode && resolvedEvCode !== 'H' && !dayHasPunch && ev.raw_payload?.reholzRawCode);
      if ((evCode === 'MENUNGGU_PERSETUJUAN' && !dayHasStatus && !dayHasPunch) || evCode === 'P' || evScore > dayScore || hasExplicitNonPunchReholzCode) {
        if (!d.check_in && ev.check_in) d.check_in = ev.check_in;
        if (!d.check_out && ev.check_out) d.check_out = ev.check_out;
        if ((evCode === 'MENUNGGU_PERSETUJUAN' && !dayHasStatus && !dayHasPunch) || resolvedEvCode === 'P' || !dayHasStatus || hasExplicitNonPunchReholzCode) {
          if (resolvedEvCode) d.code = resolvedEvCode;
          d.needs_review = false;
        }
        d.source_type = ev.source_type || 'reholz_live';
        touched = true;
      }
    }
    if (touched && sum.counts) {
      sum.counts = { ...sum.counts, ...recomputeStaffSummaryCounts(sum.days) };
    }
  }
  return computed;
}

export function overlayReholzLiveOntoMeal(mealReport, reholzEvents = [], settings = null) {
  if (!mealReport || !Array.isArray(mealReport.rows)) return mealReport;
  const effSettings = normalizeOpsSettings(settings || getCachedOpsSettings());
  const codeLookup = buildAttendanceCodeAliasLookup(effSettings);
  const nonWorkingCodes = new Set(['S', 'I', 'A', 'CT', 'CI', 'PC', 'DS', 'PG', 'L', 'OFF']);
  const byEmpDate = new Map();
  for (const ev of reholzEvents || []) {
    if (!ev || !ev.work_date) continue;
    const nk = compactNik(ev.employee_no || '');
    if (!nk) continue;
    const key = `${nk}|${String(ev.work_date).slice(0, 10)}`;
    const prev = byEmpDate.get(key);
    if (!prev || scoreAttendanceRecordCompleteness(ev) > scoreAttendanceRecordCompleteness(prev)) {
      byEmpDate.set(key, ev);
    }
  }

  let anyRowTouched = false;
  for (const row of mealReport.rows) {
    if (!row || !Array.isArray(row.days)) continue;
    const nk = compactNik(row.employee_no || '');
    const isReholzEmp = /REHOLZ|RADIN/i.test(String(row.company_entity || row.department || ''));
    let rowTouched = false;
    for (const d of row.days) {
      if (!d || d.manualOverride) continue;
      const rawAtt = String(d.attCode || '').trim().toUpperCase();
      if (rawAtt && rawAtt !== '-' && rawAtt !== '—' && rawAtt !== 'PERLU_PEMERIKSAAN_HR' && rawAtt !== 'MENUNGGU_PERSETUJUAN') {
        const isReholzRow = Boolean(d.source_type === 'radin_xlsx' || d.source_type === 'reholz_live' || isReholzEmp);
        const normAtt = normalizeStaffAttendanceCode(rawAtt, {
          isReholz: isReholzRow,
          settings: effSettings,
          lookup: codeLookup
        });
        if (normAtt && normAtt !== rawAtt) {
          d.attCode = normAtt;
          if (nonWorkingCodes.has(normAtt)) {
            d.eligible = false;
            d.amount = 0;
            d.mealAmount = 0;
            d.ekstraMealAmount = 0;
            d.overtimeMealAmount = 0;
            d.combinedAmount = 0;
            d.overtimeHours = 0;
            d.ekstraUnits = 0;
          }
          rowTouched = true;
        }
      }
      if (!nk || !byEmpDate.size) continue;
      const ev = byEmpDate.get(`${nk}|${String(d.work_date || '').slice(0, 10)}`);
      if (!ev) continue;
      const rawEvToken = String(ev.raw_payload?.reholzRawCode || ev.raw_code || ev.source_status || '').trim().toUpperCase();
      const evIsPending = Boolean(ev.raw_payload?.isPendingApproval || ev.raw_code === 'MENUNGGU_PERSETUJUAN' || rawEvToken === 'MENUNGGU_PERSETUJUAN');
      const evCode = evIsPending
        ? 'MENUNGGU_PERSETUJUAN'
        : normalizeStaffAttendanceCode(rawEvToken, { isReholz: true, settings: effSettings });
      const dayHasAtt = Boolean(d.attCode && !['-', '—', 'PERLU_PEMERIKSAAN_HR'].includes(d.attCode));
      const dayHasPunch = Boolean(d.check_in || d.check_out);
      if (evCode === 'MENUNGGU_PERSETUJUAN' && (dayHasAtt || dayHasPunch)) {
        continue;
      }
      const dayScore = (d.check_in ? 4 : 0) + (d.check_out ? 4 : 0) + (d.check_in && d.check_out ? 2 : 0)
        + (dayHasAtt ? 3 : 0);
      const evScore = scoreAttendanceRecordCompleteness(ev);
      const isOffDayFlag = Boolean(d.isOffDay || d.is_off_day);
      const resolvedEvCode = (isOffDayFlag && evCode === 'H') ? 'P' : evCode;
      const hasExplicitNonPunchReholzCode = Boolean(resolvedEvCode && resolvedEvCode !== 'H' && !dayHasPunch && ev.raw_payload?.reholzRawCode);
      if ((evCode === 'MENUNGGU_PERSETUJUAN' && !dayHasAtt && !dayHasPunch) || evCode === 'P' || evScore > dayScore || hasExplicitNonPunchReholzCode) {
        if (!d.check_in && ev.check_in) d.check_in = ev.check_in;
        if (!d.check_out && ev.check_out) d.check_out = ev.check_out;
        if ((evCode === 'MENUNGGU_PERSETUJUAN' && !dayHasAtt && !dayHasPunch) || resolvedEvCode === 'P' || !dayHasAtt || hasExplicitNonPunchReholzCode) {
          if (resolvedEvCode) {
            d.attCode = resolvedEvCode;
            if (nonWorkingCodes.has(resolvedEvCode)) {
              d.eligible = false;
              d.amount = 0;
              d.mealAmount = 0;
              d.ekstraMealAmount = 0;
              d.overtimeMealAmount = 0;
              d.combinedAmount = 0;
              d.overtimeHours = 0;
              d.ekstraUnits = 0;
            }
          }
        }
        d.source_type = ev.source_type || 'reholz_live';
        rowTouched = true;
      }
    }
    if (rowTouched) {
      anyRowTouched = true;
      row.totalEligibleDays = row.days.filter(x => x?.eligible).length;
      row.totalAmount = row.days.reduce((s, x) => s + Number(x?.amount ?? x?.mealAmount ?? 0), 0);
      row.totalMealAmount = row.totalAmount;
      row.totalEkstraMealAmount = row.days.reduce((s, x) => s + Number(x?.ekstraMealAmount ?? 0), 0);
      row.totalOvertimeMealAmount = row.totalEkstraMealAmount;
      row.totalCombinedAmount = row.totalAmount + row.totalEkstraMealAmount;
    }
  }
  if (anyRowTouched) {
    if (Array.isArray(mealReport.dailyTotals)) {
      mealReport.dailyTotals = mealReport.dailyTotals.map((dt, idx) => {
        let eligibleCount = 0;
        let totalAmount = 0;
        let ekstraMealCount = 0;
        let totalEkstraMealAmount = 0;
        let totalCombinedAmount = 0;
        for (const r of mealReport.rows) {
          const d = r.days?.[idx];
          if (!d) continue;
          if (d.eligible) eligibleCount += 1;
          const a = Number(d.amount ?? d.mealAmount ?? 0);
          const e = Number(d.ekstraMealAmount ?? 0);
          totalAmount += a;
          if (e > 0) ekstraMealCount += 1;
          totalEkstraMealAmount += e;
          totalCombinedAmount += Number(d.combinedAmount ?? (a + e));
        }
        return {
          ...dt,
          eligibleCount,
          totalAmount,
          ekstraMealCount,
          totalEkstraMealAmount,
          totalCombinedAmount
        };
      });
    }
    mealReport.grandTotalEligibleDays = mealReport.rows.reduce((s, r) => s + Number(r.totalEligibleDays || 0), 0);
    mealReport.grandTotalAmount = mealReport.rows.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
    mealReport.grandTotalEkstraMealAmount = mealReport.rows.reduce((s, r) => s + Number(r.totalEkstraMealAmount || 0), 0);
    mealReport.grandTotalCombinedAmount = mealReport.rows.reduce((s, r) => s + Number(r.totalCombinedAmount ?? r.totalAmount ?? 0), 0);
  }
  return mealReport;
}

export async function syncPcLeaveAdjustmentsBatch(ctx, state, changes = []) {
  if (!Array.isArray(changes) || !changes.length) return { updatedRows: [] };
  const isLiveDb = !ctx?.isDemoMode && Boolean(ctx?.supabase);
  const employees = isLiveDb ? await ensureLiveEmployeesLoaded(ctx) : getAllKnownEmployees(ctx);
  const empUuidByNik = new Map();
  for (const e of employees || []) {
    const nk = compactNik(e?.employee_no || '');
    const uuid = normalizeUuidOrNull(e?.id);
    if (nk && uuid && !empUuidByNik.has(nk)) empUuidByNik.set(nk, uuid);
  }
  const reconciled = reconcileAnnualLeaveRecords({
    employees,
    existingBalances: state.cutiBalances || [],
    staffReviews: state.staffReviews || [],
    settings: state.settings
  });
  const recByNik = new Map(reconciled.map(r => [compactNik(r.employee_no), r]));
  const touchedNiks = new Set(changes.map(c => compactNik(c.nik)).filter(Boolean));
  const upserts = [];
  const updatedReconciled = [];
  for (const nk of touchedNiks) {
    const rec = recByNik.get(nk);
    if (!rec) continue;
    const safeEmpId = isLiveDb
      ? (normalizeUuidOrNull(rec.employee_id) || empUuidByNik.get(nk) || null)
      : (rec.employee_id || null);
    const dbRow = {
      id: rec.id,
      employee_id: safeEmpId,
      employee_no: rec.employee_no,
      employee_name: rec.employee_name,
      pt_entity: rec.pt_entity,
      join_date: rec.join_date || null,
      period_label: rec.period_label,
      annual_quota: rec.annual_quota,
      cuti_bersama_used: rec.cuti_bersama_used,
      diambil_dates: rec.diambil_dates || [],
      pending_dates: rec.pending_dates || [],
      remaining_leave: rec.remaining_leave,
      renewal_date: rec.renewal_date || null,
      unmatched_employee: Boolean(rec.unmatched_employee),
      confirmation_required: Boolean(rec.confirmation_required),
      status: normalizeLeaveDbStatus(rec.status || '', rec.eligible_for_leave ?? (Number(rec.annual_quota || 0) > 0)),
      notes: rec.notes || '',
      updated_at: new Date().toISOString()
    };
    const existIdx = (state.cutiBalances || []).findIndex(b => compactNik(b.employee_no) === nk);
    if (existIdx >= 0) state.cutiBalances[existIdx] = { ...state.cutiBalances[existIdx], ...dbRow };
    else (state.cutiBalances ||= []).push(dbRow);
    upserts.push(dbRow);
    updatedReconciled.push({ ...dbRow, pc_dates: rec.pc_dates || [] });
  }
  if (!upserts.length) return { updatedRows: [] };
  if (ctx.isDemoMode || !ctx.supabase) {
    saveDemoOpsState(state);
    return { updatedRows: updatedReconciled };
  }
  try {
    const { error } = await ctx.supabase.from('employee_leave_balances').upsert(upserts, { onConflict: 'id' });
    if (error) {
      const noIdUpserts = upserts.map(({ id: _omit, ...rest }) => rest);
      await ctx.supabase.from('employee_leave_balances').upsert(noIdUpserts, { onConflict: 'employee_no,period_label' });
    }
  } catch {
    try {
      const noIdUpserts = upserts.map(({ id: _omit, ...rest }) => rest);
      await ctx.supabase.from('employee_leave_balances').upsert(noIdUpserts, { onConflict: 'employee_no,period_label' });
    } catch {}
  }
  return { updatedRows: updatedReconciled };
}

export async function getDashboardModuleSummary(ctx) {
  const currentMonthKey = getLocalCurrentMonthKey();
  if (!ctx?.isDemoMode && ctx?.supabase && !ctx?.forceClientSummary && !opsStateCacheAt) {
    try {
      const rpcRes = await safeRpcCall(ctx.supabase, 'get_workspace_dashboard_bundle', { p_month: currentMonthKey });
      if (!rpcRes?.error && rpcRes?.data?.opsSummary) {
        return rpcRes.data.opsSummary;
      }
    } catch {
      // Fall back to client computation below if RPC is unavailable
    }
  }
  const [
    state,
    { getEligibleDrivers, reconcileDriverSchedulesAndAttendance },
    { buildPurchasePlanSuggestions }
  ] = await Promise.all([
    loadOpsState(ctx, false, { domain: 'all', includeRawEvents: true }),
    loadDriverLogicModule(),
    loadStationeryLogicModule()
  ]);
  const staffFocusDate = getLocalTodayIso();
  const staffPeriodKey = getStaffPayrollPeriodKeyForDate(staffFocusDate, state.settings);
  const currentHalfPeriod = getCurrentDriverHalfPeriod();
  const allEmployees = getAllKnownEmployees(ctx);
  const staffEmployees = getStaffEmployeesList(ctx, state.settings, 'ALL', true);
  const computedStaff = processStaffAttendancePeriod({
    periodKey: staffPeriodKey,
    employees: staffEmployees,
    rawEvents: state.rawEvents,
    calendarDays: state.calendarDays,
    holidaySchedules: state.conditionalHolidays,
    leaveBalances: state.cutiBalances,
    existingReviews: state.staffReviews,
    mealOverrides: state.staffMealOverrides || [],
    settings: state.settings
  });
  const staffPendingSelectedDate = countPendingStaffForSelectedDate({
    summaries: computedStaff.summaries,
    focusDate: staffFocusDate
  });

  const eligibleDrivers = getEligibleDrivers(allEmployees, state.settings);
  const recDrivers = reconcileDriverSchedulesAndAttendance({
    monthKey: currentMonthKey,
    halfPeriod: currentHalfPeriod,
    drivers: eligibleDrivers,
    schedules: state.driverSchedules,
    rawEvents: state.rawEvents,
    reconciliations: state.driverReconciliations || [],
    staffReviews: state.staffReviews || [],
    calendarDays: state.calendarDays,
    settings: state.settings
  });

  const vehicleUnits = new Set(
    (state.driverSchedules || [])
      .map(s => String(s.vehicle_no || '').trim())
      .filter(Boolean)
  );

  const atkPlan = buildPurchasePlanSuggestions({
    items: state.stationeryItems,
    ledger: state.stationeryMovements,
    purchasePeriod: state.settings.stationery.purchaseHorizon || '1w',
    settings: state.settings
  });
  const atkNeedBuyCount = atkPlan.rows.filter(r => r.deficit > 0).length;
  const atkDraftCount = (state.stationeryPrDrafts || []).filter(
    d => String(d?.status || 'draft').trim().toLowerCase() !== 'posted'
  ).length;

  return {
    staffCount: staffEmployees.length,
    staffPendingSelectedDate,
    staffFocusDate,
    driverCount: eligibleDrivers.length,
    driverAnomalyCount: recDrivers.anomalies.length,
    vehicleCount: vehicleUnits.size,
    vehicleScheduleCount: (state.driverSchedules || []).length,
    atkItemCount: (state.stationeryItems || []).length,
    atkNeedBuyCount,
    atkDraftCount
  };
}

let monthlyRecapsCache = new Map();
let monthlyRecapsInflight = new Map();
let paRecordsCache = new Map();
let paRecordsInflight = new Map();
let paBundleCache = new Map();
let paBundleInflight = new Map();
const hrmsRecapAutoPullAttempted = new Set();

export function invalidatePaWorkspaceCaches({ years = null, evictIdb = true } = {}) {
  const yearSet = new Set(
    (Array.isArray(years) ? years : (years ? [years] : []))
      .map(y => String(y || '').trim())
      .filter(y => /^\d{4}$/.test(y))
  );
  if (yearSet.size) {
    const matchesYear = key => {
      const m = String(key || '').match(/^live\|(\d{4})(?:\||$)/);
      return !m || yearSet.has(m[1]);
    };
    for (const k of [...monthlyRecapsCache.keys()]) if (matchesYear(k)) monthlyRecapsCache.delete(k);
    for (const k of [...monthlyRecapsInflight.keys()]) if (matchesYear(k)) monthlyRecapsInflight.delete(k);
    for (const k of [...paRecordsCache.keys()]) if (matchesYear(k)) paRecordsCache.delete(k);
    for (const k of [...paRecordsInflight.keys()]) if (matchesYear(k)) paRecordsInflight.delete(k);
    for (const k of [...paBundleCache.keys()]) if (matchesYear(k)) paBundleCache.delete(k);
    for (const k of [...paBundleInflight.keys()]) if (matchesYear(k)) paBundleInflight.delete(k);
    if (evictIdb) {
      for (const yr of yearSet) {
        void cacheDeleteByPrefix(`swr_recaps::live|${yr}`).catch(() => {});
        void cacheDeleteByPrefix(`swr_pa_bundle::live|${yr}`).catch(() => {});
      }
    }
    return;
  }
  monthlyRecapsCache.clear();
  monthlyRecapsInflight.clear();
  paRecordsCache.clear();
  paRecordsInflight.clear();
  paBundleCache.clear();
  paBundleInflight.clear();
  hrmsRecapAutoPullAttempted.clear();
  monthlyRecapsSlimUnsupported = false;
  if (evictIdb) {
    void cacheDeleteByPrefix('swr_recaps::').catch(() => {});
    void cacheDeleteByPrefix('swr_pa_bundle::').catch(() => {});
  }
}

const MONTHLY_RECAP_SLIM_COLS = 'year,month,norm_nik,employee_no,employee_name,department,company_entity,h_days,s_days,i_days,a_days,t_days,pa_days,ct_days,ci_days,pc_days,l_days,ds_days,pg_days,keterangan';
let monthlyRecapsSlimUnsupported = false;

function attachFetchErrorMeta(arr, errMsg) {
  if (Array.isArray(arr) && errMsg) {
    Object.defineProperty(arr, '_fetchError', { value: String(errMsg), enumerable: false, configurable: true });
  }
  return arr;
}

export async function loadMonthlyAttendanceRecaps(ctx, { year = 2026, month = null, force = false, timeoutMs = DEFAULT_RPC_TIMEOUT_MS } = {}) {
  const numYear = Number(year) || 2026;
  const numMonth = Number.isFinite(Number(month)) && Number(month) >= 1 && Number(month) <= 12 ? Number(month) : null;
  const isDemo = Boolean(ctx?.isDemoMode || !ctx?.supabase);
  if (isDemo) {
    try {
      const raw = JSON.parse(localStorage.getItem(STAFF_MONTHLY_RECAPS_KEY) || '[]');
      return normalizeMonthlyRecapList(Array.isArray(raw) ? raw : []).filter(
        r => r.year === numYear && (!numMonth || Number(r.month) === numMonth)
      );
    } catch {
      return [];
    }
  }
  const fullYearKey = `live|${numYear}`;
  const cacheKey = numMonth ? `live|${numYear}|${numMonth}` : fullYearKey;
  const targetPk = numMonth ? `${numYear}-${String(numMonth).padStart(2, '0')}` : String(numYear);
  const expectedPeriodRev = getDomainPeriodRev('monthly_recaps', targetPk);
  const coldImmutable = isDomainPeriodCold('monthly_recaps', targetPk);
  if (!force) {
    const fullCached = monthlyRecapsCache.get(fullYearKey);
    if (fullCached && fullCached.sb === ctx.supabase && (coldImmutable || (Date.now() - fullCached.at < STAFF_RPC_TTL_MS))) {
      return numMonth ? fullCached.data.filter(r => Number(r.month) === numMonth) : fullCached.data;
    }
    const cached = monthlyRecapsCache.get(cacheKey);
    if (cached && cached.sb === ctx.supabase && (coldImmutable || (Date.now() - cached.at < STAFF_RPC_TTL_MS))) {
      return cached.data;
    }
    if (typeof indexedDB !== 'undefined') {
      const idbHit = await swrCacheGet(`swr_recaps::${cacheKey}`, {
        maxAgeMs: 7 * 24 * 60 * 60 * 1000,
        swrFreshMs: STAFF_RPC_TTL_MS,
        expectedSliceRev: 2,
        expectedWatermarkSig: getDomainWatermarkSig('monthly_recaps'),
        expectedSettingsSig: getStaffCalcSettingsSig(),
        expectedPeriodRev,
        coldImmutable
      }).catch(() => null);
      if (idbHit && Array.isArray(idbHit.value) && idbHit.value.length) {
        monthlyRecapsCache.set(cacheKey, { sb: ctx.supabase, data: idbHit.value, at: idbHit.savedAt || Date.now() });
        if (!idbHit.coldHit && (idbHit.stale || idbHit.serverMismatch) && !monthlyRecapsInflight.has(cacheKey)) {
          void loadMonthlyAttendanceRecaps(ctx, { year: numYear, month: numMonth, force: true, timeoutMs }).catch(() => []);
        }
        return idbHit.value;
      }
    }
  }
  if (!force && monthlyRecapsInflight.has(cacheKey)) {
    const inflight = monthlyRecapsInflight.get(cacheKey);
    if (inflight.sb === ctx.supabase) return inflight.promise;
  }

  const task = (async () => {
    const merged = [];
    let tableOk = false;
    let settingsOk = false;
    let lastError = '';

    const runTablePagedQuery = async cols => {
      const rows = [];
      const pageSize = 1000;
      let offset = 0;
      while (true) {
        let query = ctx.supabase
          .from('staff_attendance_monthly_recaps')
          .select(cols)
          .eq('year', numYear);
        if (numMonth && typeof query?.eq === 'function') {
          query = query.eq('month', numMonth);
        }
        query = query.order('month', { ascending: true });
        if (typeof query?.order === 'function') {
          query = query.order('norm_nik', { ascending: true });
        }
        const canRange = typeof query?.range === 'function';
        if (canRange) {
          query = query.range(offset, offset + pageSize - 1);
        }
        const res = await withTimeoutRace(query, timeoutMs, { data: null, error: { message: 'Timeout membaca rekap absensi.', isTimeout: true } });
        if (res?.error) {
          return { ok: false, rows, error: res.error };
        }
        if (!Array.isArray(res?.data)) {
          return { ok: false, rows, error: { message: 'Respon rekap absensi tidak valid.' } };
        }
        if (!res.data.length) break;
        rows.push(...res.data);
        if (!canRange || res.data.length < pageSize) break;
        offset += pageSize;
      }
      return { ok: true, rows, error: null };
    };

    try {
      let tRes = monthlyRecapsSlimUnsupported
        ? await runTablePagedQuery('*')
        : await runTablePagedQuery(MONTHLY_RECAP_SLIM_COLS);
      if (!tRes.ok && tRes.error && !tRes.error.isTimeout && !monthlyRecapsSlimUnsupported) {
        if (String(tRes.error?.code || '') === '42703' || /does not exist/i.test(String(tRes.error?.message || ''))) {
          monthlyRecapsSlimUnsupported = true;
        }
        // Fallback to select('*') when slim column list mismatches DB schema (e.g., p_days absent)
        tRes = await runTablePagedQuery('*');
      }
      if (tRes.ok) {
        tableOk = true;
        merged.push(...tRes.rows);
      } else if (tRes.error?.message) {
        lastError = tRes.error.message;
      }
    } catch (err) {
      lastError = err?.message || 'Gagal membaca tabel rekap absensi.';
    }

    if (!merged.length) {
      try {
        const sRes = await withTimeoutRace(
          ctx.supabase
            .from('portal_settings')
            .select('value')
            .eq('key', STAFF_MONTHLY_RECAPS_KEY)
            .maybeSingle(),
          timeoutMs,
          { data: null, error: { message: 'Timeout membaca fallback rekap absensi.' } }
        );
        if (!sRes?.error) {
          settingsOk = true;
          if (Array.isArray(sRes?.data?.value)) {
            merged.push(...sRes.data.value);
          }
        } else if (!lastError && sRes.error?.message) {
          lastError = sRes.error.message;
        }
      } catch (err) {
        if (!lastError) lastError = err?.message || 'Gagal membaca cadangan rekap absensi.';
      }
    }

    const list = normalizeMonthlyRecapList(merged).filter(
      r => r.year === numYear && (!numMonth || Number(r.month) === numMonth)
    );
    if (tableOk || settingsOk || list.length > 0) {
      monthlyRecapsCache.set(cacheKey, { sb: ctx.supabase, data: list, at: Date.now() });
      if (list.length > 0 && typeof indexedDB !== 'undefined') {
        void cacheSet(`swr_recaps::${cacheKey}`, list, {
          sliceRev: 2,
          watermarkSig: getDomainWatermarkSig('monthly_recaps'),
          settingsSig: getStaffCalcSettingsSig(),
          periodRev: expectedPeriodRev,
          isPosted: Boolean(coldImmutable)
        }).catch(() => {});
      }
    } else if (lastError) {
      attachFetchErrorMeta(list, lastError);
    }
    return list;
  })().finally(() => {
    monthlyRecapsInflight.delete(cacheKey);
  });
  monthlyRecapsInflight.set(cacheKey, { sb: ctx.supabase, promise: task });
  return task;
}

export async function pullAndSaveMonthlyRecapsFromHrms(ctx, {
  year = 2026,
  months = null,
  hrmsConfig = null,
  force = false,
  callRelayFn = callHrmsCloudRelayEndpoint
} = {}) {
  const numYear = Number(year) || 2026;
  const monthList = Array.isArray(months) && months.length
    ? months.map(m => (typeof m === 'number' ? PA_MONTH_NAMES_ID[m - 1] : String(m || '').trim().toUpperCase())).filter(Boolean)
    : [];
  const attemptKey = `${numYear}|${monthList.join(',') || 'ALL'}`;
  if (!force && hrmsRecapAutoPullAttempted.has(attemptKey)) {
    return { ok: false, skipped: true, count: 0, rows: [] };
  }

  let rawCfg = hrmsConfig || opsStateCache?.hrmsConfig || null;
  if (!rawCfg && typeof ctx?.getHrmsConfig === 'function') {
    rawCfg = await Promise.resolve(ctx.getHrmsConfig()).catch(() => null);
  }
  if (!rawCfg && !ctx?.isDemoMode && ctx?.supabase) {
    try {
      const sRes = await withTimeoutRace(
        fetchPortalSettingCached(ctx.supabase, HRMS_CONNECTOR_SETTINGS_KEY, { ttlMs: 120000 }),
        8000,
        null
      );
      if (sRes?.data?.value) rawCfg = sRes.data.value;
    } catch {}
  }
  if (!rawCfg) rawCfg = readStoredDemoHrmsConfig();
  const cfg = normalizeHrmsConnectorConfig(rawCfg || {});
  if (!cfg.webAppUrl) {
    return { ok: false, skipped: true, count: 0, rows: [], error: 'URL HRMS belum dikonfigurasi.' };
  }
  hrmsRecapAutoPullAttempted.add(attemptKey);

  try {
    const res = await withTimeoutRace(
      callRelayFn({
        proxyPath: 'api/hrms/pull-attendance',
        action: 'pull_attendance',
        webAppUrl: cfg.webAppUrl,
        payload: {
          action: 'hrms_sync_pull_attendance',
          email: cfg.email || '',
          password: cfg.password || '',
          year: String(numYear),
          ...(monthList.length ? { months: monthList } : {})
        },
        supabaseClient: ctx?.supabase || null,
        supabaseUrl: SUPABASE_URL,
        supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
        isSupabaseConfigured,
        baseHref: typeof import.meta?.url === 'string' ? new URL('../../../../', import.meta.url).href : ''
      }),
      25000,
      { ok: false, error: 'Tarik rekap HRMS melebihi batas waktu.' }
    );

    if (!res?.ok) {
      return { ok: false, count: 0, rows: [], error: res?.error || 'Gagal menarik rekap absensi dari HRMS.' };
    }
    const rawRows = Array.isArray(res.rows)
      ? res.rows
      : (Array.isArray(res.entries) ? res.entries : (Array.isArray(res.data) ? res.data : []));
    const empByNik = new Map(
      getAllKnownEmployees(ctx).map(e => [compactNik(e?.employee_no || ''), e])
    );
    const normalized = normalizeMonthlyRecapList(rawRows, { year: numYear, source: 'hrms_getAbsensi' }).map(r => {
      const emp = empByNik.get(compactNik(r.norm_nik || r.employee_no || ''));
      return emp
        ? {
            ...r,
            employee_name: emp.full_name || r.employee_name,
            department: emp.department || r.department,
            company_entity: normalizeCompanyEntity(emp.company_entity || r.company_entity || 'MITRA')
          }
        : r;
    });
    if (normalized.length) {
      await saveMonthlyAttendanceRecaps(ctx, normalized);
    }
    return { ok: true, count: normalized.length, rows: normalized, byMonth: res.byMonth || {} };
  } catch (err) {
    return { ok: false, count: 0, rows: [], error: err?.message || 'Gagal menarik rekap absensi dari HRMS.' };
  }
}

export async function saveMonthlyAttendanceRecaps(ctx, rawRows = []) {
  const normalized = normalizeMonthlyRecapList(rawRows);
  if (!normalized.length) return [];
  monthlyRecapsCache.clear();
  paBundleCache.clear();
  void cacheDeleteByPrefix('swr_recaps::').catch(() => {});
  void cacheDeleteByPrefix('swr_pa_bundle::').catch(() => {});
  broadcastCacheInvalidation(['monthly_recaps', 'pa'], 'monthly-recaps-save');
  if (ctx?.isDemoMode || !ctx?.supabase) {
    let existing = [];
    try {
      existing = JSON.parse(localStorage.getItem(STAFF_MONTHLY_RECAPS_KEY) || '[]');
    } catch { existing = []; }
    const combined = normalizeMonthlyRecapList([...(Array.isArray(existing) ? existing : []), ...normalized]);
    try { localStorage.setItem(STAFF_MONTHLY_RECAPS_KEY, JSON.stringify(combined)); } catch {}
    bumpOpsDataRevision();
    return normalized;
  }

  let savedToTable = false;
  try {
    if (typeof ctx.supabase.rpc === 'function') {
      const { error } = await ctx.supabase.rpc('upsert_staff_monthly_recaps', { p_rows: normalized });
      if (!error) savedToTable = true;
    }
    if (!savedToTable) {
      const chunkSize = 200;
      for (let i = 0; i < normalized.length; i += chunkSize) {
        const chunk = normalized.slice(i, i + chunkSize).map(r => ({
          ...r,
          updated_at: new Date().toISOString()
        }));
        const { error } = await ctx.supabase
          .from('staff_attendance_monthly_recaps')
          .upsert(chunk, { onConflict: 'year,month,norm_nik' });
        if (error) throw error;
      }
      savedToTable = true;
    }
  } catch {}

  if (!savedToTable) {
    let existing = [];
    try {
      const { data } = await ctx.supabase
        .from('portal_settings')
        .select('value')
        .eq('key', STAFF_MONTHLY_RECAPS_KEY)
        .maybeSingle();
      if (Array.isArray(data?.value)) existing = data.value;
    } catch {}
    const combined = normalizeMonthlyRecapList([...existing, ...normalized]);
    await savePortalSettingsBatch(ctx.supabase, [{ key: STAFF_MONTHLY_RECAPS_KEY, value: combined }]);
  }
  bumpOpsDataRevision();
  return normalized;
}

let paMappingsCache = null;
let paMappingsCacheAt = 0;
let paMappingsCacheMode = '';

export function invalidatePaEvaluatorMappingsCache() {
  paMappingsCache = null;
  paMappingsCacheAt = 0;
  paRecordsCache.clear();
  paBundleCache.clear();
}

export async function loadPaEvaluatorMappings(ctx, force = false) {
  const mode = ctx?.isDemoMode || !ctx?.supabase ? 'demo' : 'live';
  if (!force && paMappingsCache && paMappingsCacheMode === mode && Date.now() - paMappingsCacheAt < 60000) {
    return paMappingsCache;
  }
  let raw = {};
  if (mode === 'demo') {
    try {
      raw = JSON.parse(localStorage.getItem(DEMO_PA_EVALUATOR_MAPPINGS_KEY) || '{}');
    } catch {
      raw = {};
    }
  } else {
    try {
      const { data } = await ctx.supabase
        .from('portal_settings')
        .select('value')
        .eq('key', PA_EVALUATOR_MAPPINGS_KEY)
        .maybeSingle();
      raw = data?.value || {};
    } catch {
      raw = {};
    }
  }
  const normalized = normalizePaEvaluatorMappings(raw);
  paMappingsCache = normalized;
  paMappingsCacheAt = Date.now();
  paMappingsCacheMode = mode;
  return normalized;
}

export async function savePaEvaluatorMappings(ctx, rawMappings = {}) {
  const normalized = normalizePaEvaluatorMappings(rawMappings);
  const mode = ctx?.isDemoMode || !ctx?.supabase ? 'demo' : 'live';
  if (mode === 'demo') {
    try {
      localStorage.setItem(DEMO_PA_EVALUATOR_MAPPINGS_KEY, JSON.stringify(normalized));
    } catch {}
  } else {
    const { error } = await savePortalSettingsBatch(ctx.supabase, [
      { key: PA_EVALUATOR_MAPPINGS_KEY, value: normalized }
    ]);
    if (error) throw error;
  }
  paMappingsCache = normalized;
  paMappingsCacheAt = Date.now();
  paMappingsCacheMode = mode;
  paRecordsCache.clear();
  paBundleCache.clear();
  bumpOpsDataRevision();
  return normalized;
}

export async function loadPerformanceAppraisals(ctx, { year = 2026, evaluatorMappings = null, paSettings = null, force = false } = {}) {
  const numYear = Number(year) || 2026;
  if (ctx?.isDemoMode || !ctx?.supabase) {
    try {
      const raw = JSON.parse(localStorage.getItem(PA_RECORDS_SETTINGS_KEY) || '[]');
      return (Array.isArray(raw) ? raw : [])
        .filter(r => Number(r?.appraisal_year || 2026) === numYear)
        .map(r => buildPaRecordSummary(r, null, null, evaluatorMappings, paSettings));
    } catch {
      return [];
    }
  }

  const cacheKey = `live|${numYear}`;
  const cached = paRecordsCache.get(cacheKey);
  if (!force && cached && cached.sb === ctx.supabase && Date.now() - cached.at < STAFF_RPC_TTL_MS) {
    return (evaluatorMappings || paSettings)
      ? cached.raw.map(r => buildPaRecordSummary(r, null, null, evaluatorMappings, paSettings))
      : cached.summarized;
  }
  if (!force && paRecordsInflight.has(cacheKey)) {
    const inflight = paRecordsInflight.get(cacheKey);
    if (inflight.sb === ctx.supabase) {
      const rawRows = await inflight.promise;
      return rawRows.map(r => buildPaRecordSummary(r, null, null, evaluatorMappings, paSettings));
    }
  }

  const task = (async () => {
    let rows = [];
    let tableReadOk = false;
    let settingsReadOk = false;
    try {
      const pageSize = 1000;
      let offset = 0;
      while (true) {
        let query = ctx.supabase
          .from('performance_appraisals')
          .select('*')
          .eq('appraisal_year', numYear)
          .order('employee_name', { ascending: true });
        const canRange = typeof query?.range === 'function';
        if (canRange) {
          query = query.range(offset, offset + pageSize - 1);
        }
        const res = await withTimeoutRace(query, DEFAULT_RPC_TIMEOUT_MS, { data: null, error: { message: 'Timeout PA' } });
        if (res?.error || !Array.isArray(res?.data)) break;
        tableReadOk = true;
        if (!res.data.length) break;
        rows.push(...res.data);
        if (!canRange || res.data.length < pageSize) break;
        offset += pageSize;
      }
    } catch {}
    if (!tableReadOk || !rows.length) {
      try {
        const sRes = await withTimeoutRace(
          ctx.supabase
            .from('portal_settings')
            .select('value')
            .eq('key', PA_RECORDS_SETTINGS_KEY)
            .maybeSingle(),
          DEFAULT_RPC_TIMEOUT_MS,
          null
        );
        if (sRes && !sRes.error) {
          settingsReadOk = true;
          if (Array.isArray(sRes.data?.value) && sRes.data.value.length) {
            const map = new Map();
            for (const r of [...sRes.data.value, ...rows]) {
              if (Number(r?.appraisal_year || 2026) !== numYear) continue;
              const k = `${r.appraisal_year}|${compactNik(r.norm_nik || r.employee_no || '')}`;
              if (k) map.set(k, r);
            }
            rows = [...map.values()];
          }
        }
      } catch {}
    }
    const summarized = rows.map(r => buildPaRecordSummary(r, null, null, null, paSettings));
    if (tableReadOk || settingsReadOk || rows.length > 0) {
      paRecordsCache.set(cacheKey, { sb: ctx.supabase, raw: rows, summarized, at: Date.now() });
    }
    return rows;
  })().finally(() => {
    paRecordsInflight.delete(cacheKey);
  });
  paRecordsInflight.set(cacheKey, { sb: ctx.supabase, promise: task });

  const rawRows = await task;
  return (evaluatorMappings || paSettings)
    ? rawRows.map(r => buildPaRecordSummary(r, null, null, evaluatorMappings, paSettings))
    : (paRecordsCache.get(cacheKey)?.summarized || rawRows.map(r => buildPaRecordSummary(r, null, null, null, paSettings)));
}

async function hydrateAndOverlayPaDecemberRows(ctx, rawDecRows = [], decWindow = {}, opsSettings = DEFAULT_OPS_SETTINGS, { force = false, reholzEvents = null, cutoff = null } = {}) {
  if (cutoff?.enabled && cutoff.maxMonth < 12) return [];
  const rows = Array.isArray(rawDecRows) ? rawDecRows.map(r => ({
    ...r,
    days: Array.isArray(r?.days) ? r.days.map(d => ({ ...d })) : [],
    counts: r?.counts && typeof r.counts === 'object' ? { ...r.counts } : {}
  })) : [];
  if (!rows.length) return rows;

  const effEndDate = (cutoff?.enabled && cutoff.cutoffDate && decWindow?.endDate && cutoff.cutoffDate < decWindow.endDate)
    ? cutoff.cutoffDate
    : decWindow?.endDate;
  if (cutoff?.enabled && decWindow?.startDate && effEndDate && decWindow.startDate > effEndDate) {
    return [];
  }
  const effWindow = effEndDate ? { ...decWindow, endDate: effEndDate } : { ...decWindow };

  const calHolidays = (opsStateCache?.calendarDays || [])
    .filter(c => c?.cal_date && (c.day_type === 'HOLIDAY' || c.day_type === 'CUTI_BERSAMA'))
    .map(c => c.cal_date);
  const payload = {
    window: {
      ...effWindow,
      holidayDates: [...new Set([...(Array.isArray(effWindow?.holidayDates) ? effWindow.holidayDates : []), ...calHolidays])]
    },
    summaries: rows
  };
  hydrateStaffComputedRpcPayload(payload, opsSettings, null);
  let rhEvents = Array.isArray(reholzEvents) ? reholzEvents : null;
  if (!rhEvents && opsSettings?.reholz?.enabled !== false && effWindow?.startDate && effWindow?.endDate) {
    const rhRes = await fetchReholzLiveAttendanceBundle({
      startDate: effWindow.startDate,
      endDate: effWindow.endDate,
      employees: getAllKnownEmployees(ctx),
      reholzSettings: opsSettings.reholz || {},
      settings: opsSettings,
      force
    }).catch(() => ({ ok: false, events: [] }));
    rhEvents = Array.isArray(rhRes?.events) ? rhRes.events : [];
  }
  if (rhEvents?.length) {
    overlayReholzLiveOntoComputed(payload, rhEvents, opsSettings);
  }
  // In-memory cutoff trimming (prevents post-cutoff leakage without extra fetches)
  if (cutoff?.enabled && cutoff.cutoffDate) {
    for (const row of payload.summaries) {
      row.decWindowEnd = effWindow.endDate || cutoff.cutoffDate;
      if (Array.isArray(row.days) && row.days.length) {
        const trimmedDays = row.days.filter(d => {
          const dIso = String(d?.work_date || d?.date || '').slice(0, 10);
          return !dIso || dIso <= cutoff.cutoffDate;
        });
        row.days = trimmedDays;
        const recomputed = { H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0, CT: 0, CI: 0, PC: 0, L: 0, DS: 0 };
        for (const d of trimmedDays) {
          const code = String(d?.code || '').trim().toUpperCase();
          if (Object.prototype.hasOwnProperty.call(recomputed, code)) {
            recomputed[code] += 1;
          }
        }
        row.counts = recomputed;
      }
    }
  }
  return payload.summaries;
}

export async function loadPaWorkspaceBundle(ctx, { year = 2026, force = false } = {}) {
  const numYear = Number(year) || 2026;
  const isLiveRpc = !ctx?.isDemoMode && typeof ctx?.supabase?.rpc === 'function';
  if (isLiveRpc) {
    const cacheKey = `live|${numYear}`;
    const expectedPeriodRev = getDomainPeriodRev('pa', String(numYear));
    const coldImmutable = isDomainPeriodCold('pa', String(numYear));
    const expectedPaSetSig = getPaCalcSettingsSig();
    const cached = paBundleCache.get(cacheKey);
    if (!force && cached && cached.sb === ctx.supabase && (coldImmutable || (Date.now() - cached.at < STAFF_RPC_TTL_MS))) {
      return cached.data;
    }
    if (!force && typeof indexedDB !== 'undefined') {
      const idbBundle = await swrCacheGet(`swr_pa_bundle::${cacheKey}`, {
        maxAgeMs: STAFF_RPC_IDB_MAX_AGE_MS,
        swrFreshMs: STAFF_RPC_TTL_MS,
        expectedSliceRev: 2,
        expectedWatermarkSig: getDomainWatermarkSig('pa'),
        expectedSettingsSig: expectedPaSetSig,
        expectedPeriodRev,
        coldImmutable
      }).catch(() => null);
      if (idbBundle?.value && Array.isArray(idbBundle.value.monthlyRecaps)) {
        paBundleCache.set(cacheKey, { sb: ctx.supabase, data: idbBundle.value, at: idbBundle.savedAt || Date.now() });
        if (!idbBundle.coldHit && (idbBundle.stale || idbBundle.serverMismatch) && !paBundleInflight.has(cacheKey)) {
          void loadPaWorkspaceBundle(ctx, { year: numYear, force: true }).catch(() => null);
        }
        return idbBundle.value;
      }
    }
    if (!force && paBundleInflight.has(cacheKey)) {
      const inflight = paBundleInflight.get(cacheKey);
      if (inflight.sb === ctx.supabase) return inflight.promise;
    }

    const task = (async () => {
      const rpcRes = await safeRpcCall(ctx.supabase, 'get_pa_workspace_bundle_rpc', { p_year: numYear }, { timeoutMs: 15000 });
      if (!rpcRes?.error && rpcRes?.data && typeof rpcRes.data === 'object' && Array.isArray(rpcRes.data.monthlyRecaps)) {
        const raw = rpcRes.data;
        const evaluatorMappings = normalizePaEvaluatorMappings(raw.evaluatorMappings || {});
        const opsSettings = normalizeOpsSettings(raw.opsSettings || {});
        const paSettings = opsSettings.pa;
        let monthlyRecaps = normalizeMonthlyRecapList(raw.monthlyRecaps).filter(r => r.year === numYear);
        if (!monthlyRecaps.length) {
          monthlyRecaps = await loadMonthlyAttendanceRecaps(ctx, { year: numYear, force });
        }
        if (!monthlyRecaps.length && !ctx?.isDemoMode) {
          const pulled = await pullAndSaveMonthlyRecapsFromHrms(ctx, { year: numYear, hrmsConfig: raw.hrmsConfig || opsStateCache?.hrmsConfig, force });
          if (pulled?.ok && pulled.rows?.length) {
            monthlyRecaps = pulled.rows;
          }
        }
        const paRaw = Array.isArray(raw.paRecords) ? raw.paRecords : [];
        const paRecords = paRaw.map(r => buildPaRecordSummary(r, null, null, evaluatorMappings, paSettings));
        const paCutoff = resolvePaCutoffDate(numYear, paSettings);
        const decWindow = getStaffPayrollPeriodWindow(`${numYear}-12`, opsSettings);
        const rawDecRows = await hydrateAndOverlayPaDecemberRows(
          ctx,
          Array.isArray(raw.decemberRows) ? raw.decemberRows : [],
          decWindow,
          opsSettings,
          { force, cutoff: paCutoff }
        );
        const decemberRows = rawDecRows;
        const assistanceRecords = Array.isArray(raw.assistanceRecords) ? raw.assistanceRecords : [];
        const bundle = { evaluatorMappings, monthlyRecaps, paRecords, decemberRows, assistanceRecords, opsSettings, source: 'rpc' };

        paMappingsCache = evaluatorMappings;
        paMappingsCacheAt = Date.now();
        paMappingsCacheMode = 'live';
        monthlyRecapsCache.set(cacheKey, { sb: ctx.supabase, data: monthlyRecaps, at: Date.now() });
        paRecordsCache.set(cacheKey, {
          sb: ctx.supabase,
          raw: paRaw,
          summarized: paRaw.map(r => buildPaRecordSummary(r, null, null, null, paSettings)),
          at: Date.now()
        });
        paBundleCache.set(cacheKey, { sb: ctx.supabase, data: bundle, at: Date.now() });
        if (typeof indexedDB !== 'undefined' && (monthlyRecaps.length || paRecords.length || decemberRows.length)) {
          const idbBundlePayload = {
            ...bundle,
            decemberRows: rawDecRows.map(r => ({
              employee_no: r.employee_no || r.norm_nik || '',
              norm_nik: r.norm_nik || '',
              employee_name: r.employee_name || '',
              department: r.department || '',
              decWindowEnd: r.decWindowEnd || '',
              counts: r.counts || {}
            }))
          };
          void cacheSet(`swr_pa_bundle::${cacheKey}`, idbBundlePayload, {
            sliceRev: 2,
            watermarkSig: getDomainWatermarkSig('pa'),
            settingsSig: getPaCalcSettingsSig(opsSettings),
            periodRev: expectedPeriodRev,
            isPosted: Boolean(coldImmutable)
          }).catch(() => {});
        }
        return bundle;
      }
      return null;
    })().finally(() => {
      paBundleInflight.delete(cacheKey);
    });
    paBundleInflight.set(cacheKey, { sb: ctx.supabase, promise: task });

    const rpcBundle = await task;
    if (rpcBundle) return rpcBundle;
  }

  let opsSettings = DEFAULT_OPS_SETTINGS;
  let assistanceRecords = [];
  if (ctx?.isDemoMode || !ctx?.supabase) {
    try {
      const demo = JSON.parse(localStorage.getItem(DEMO_OPS_STORAGE_KEY) || '{}');
      opsSettings = normalizeOpsSettings(demo?.settings || {});
      assistanceRecords = Array.isArray(demo?.employeeAssistanceRecords) ? demo.employeeAssistanceRecords : [];
    } catch {}
  } else {
    try {
      const [setRes, eaRes] = await Promise.all([
        withTimeoutRace(fetchPortalSettingCached(ctx.supabase, OPS_SETTINGS_KEY, { ttlMs: 120000 }), DEFAULT_RPC_TIMEOUT_MS, null),
        withTimeoutRace(ctx.supabase.from('employee_assistance_records').select('*').neq('status', 'dismissed'), DEFAULT_RPC_TIMEOUT_MS, null)
      ]);
      if (setRes?.data?.value) opsSettings = normalizeOpsSettings(setRes.data.value);
      if (Array.isArray(eaRes?.data)) assistanceRecords = eaRes.data;
    } catch {}
  }

  const decWindow = getStaffPayrollPeriodWindow(`${numYear}-12`, opsSettings);
  const [evaluatorMappings, loadedRecaps, paRecords, decRpcRes] = await Promise.all([
    loadPaEvaluatorMappings(ctx, force),
    loadMonthlyAttendanceRecaps(ctx, { year: numYear, force }),
    loadPerformanceAppraisals(ctx, { year: numYear, paSettings: opsSettings.pa, force }),
    isLiveRpc
      ? Promise.resolve(callStaffComputedRpc(ctx.supabase, {
          startDate: decWindow.startDate,
          endDate: decWindow.endDate,
          entity: 'ALL',
          mode: 'report',
          force
        })).then(r => r, () => null)
      : Promise.resolve(null)
  ]);
  let monthlyRecaps = Array.isArray(loadedRecaps) ? loadedRecaps : [];
  if (!monthlyRecaps.length && !ctx?.isDemoMode) {
    const pulled = await pullAndSaveMonthlyRecapsFromHrms(ctx, { year: numYear, force });
    if (pulled?.ok && pulled.rows?.length) {
      monthlyRecaps = pulled.rows;
    }
  }
  const rawDecRows = Array.isArray(decRpcRes?.summaries)
    ? decRpcRes.summaries
    : (Array.isArray(decRpcRes?.rows)
      ? decRpcRes.rows
      : (Array.isArray(decRpcRes?.data?.rows) ? decRpcRes.data.rows : []));
  const decemberRows = await hydrateAndOverlayPaDecemberRows(
    ctx,
    rawDecRows,
    { ...decWindow, ...(decRpcRes?.window || {}) },
    opsSettings,
    { force }
  );
  return { evaluatorMappings, monthlyRecaps, paRecords, decemberRows, assistanceRecords, opsSettings, source: 'fallback' };
}

export async function savePerformanceAppraisal(ctx, rawRecord = {}, { paSettings = null } = {}) {
  const effPaSettings = paSettings || rawRecord?._paSettings || null;
  const summary = buildPaRecordSummary(rawRecord, {}, null, null, effPaSettings);
  const nowIso = new Date().toISOString();
  const payload = {
    appraisal_year: summary.appraisal_year,
    employee_id: normalizeUuidOrNull(summary.employee_id),
    employee_no: summary.employee_no,
    norm_nik: summary.norm_nik,
    employee_name: summary.employee_name,
    department: summary.department,
    position: summary.position,
    company_entity: summary.company_entity,
    scores: {
      aspect_1: summary.aspect_1,
      aspect_2: summary.aspect_2,
      aspect_3: summary.aspect_3,
      aspect_4: summary.aspect_4,
      aspect_5: summary.aspect_5,
      aspect_6: summary.aspect_6
    },
    aspect_1: summary.aspect_1,
    aspect_2: summary.aspect_2,
    aspect_3: summary.aspect_3,
    aspect_4: summary.aspect_4,
    aspect_5: summary.aspect_5,
    aspect_6: summary.aspect_6,
    attendance_1yr: summary.attendance_1yr,
    warnings: summary.warnings,
    prev_year_label: summary.prev_year_label,
    prev_year_score: summary.prev_year_score,
    prev_year_step: summary.prev_year_step,
    penilai_1: summary.penilai_1,
    penilai_2: summary.penilai_2,
    hrd_reviewer: summary.hrd_reviewer,
    total_score: summary.total_score,
    step_plus: summary.step_plus,
    status: ['draft', 'submitted', 'finalized'].includes(summary.status) ? summary.status : 'draft',
    evaluator_nik: String(rawRecord?.evaluator_nik || ctx?.profile?.employeeNik || ctx?.profile?.username || '').trim(),
    evaluator_name: String(rawRecord?.evaluator_name || ctx?.profile?.displayName || summary.penilai_1 || '').trim(),
    evaluator_notes: summary.evaluator_notes,
    hr_notes: summary.hr_notes,
    submitted_at: summary.status === 'submitted' || summary.status === 'finalized'
      ? (summary.submitted_at || nowIso)
      : summary.submitted_at,
    finalized_at: summary.status === 'finalized'
      ? (summary.finalized_at || nowIso)
      : summary.finalized_at,
    updated_at: nowIso
  };

  paRecordsCache.delete(`live|${payload.appraisal_year}`);
  paBundleCache.delete(`live|${payload.appraisal_year}`);
  void cacheDeleteByPrefix(`swr_pa_bundle::live|${payload.appraisal_year}`).catch(() => {});
  void cacheDeleteByPrefix(`swr_pa_portal_snapshot::${payload.appraisal_year}`).catch(() => {});
  broadcastCacheInvalidation(['pa'], 'pa-save');

  if (ctx?.isDemoMode || !ctx?.supabase) {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(PA_RECORDS_SETTINGS_KEY) || '[]'); } catch { list = []; }
    const next = Array.isArray(list) ? list.filter(r => !(Number(r.appraisal_year) === payload.appraisal_year && compactNik(r.norm_nik || r.employee_no) === payload.norm_nik)) : [];
    next.push(payload);
    try { localStorage.setItem(PA_RECORDS_SETTINGS_KEY, JSON.stringify(next)); } catch {}
    bumpOpsDataRevision();
    return buildPaRecordSummary(payload, {}, null, null, effPaSettings);
  }

  let savedToTable = false;
  try {
    const { data, error } = await ctx.supabase
      .from('performance_appraisals')
      .upsert(payload, { onConflict: 'appraisal_year,norm_nik' })
      .select()
      .maybeSingle();
    if (!error) {
      savedToTable = true;
      bumpOpsDataRevision();
      if (data) return buildPaRecordSummary(data, {}, null, null, effPaSettings);
    }
  } catch {}

  if (!savedToTable) {
    let list = [];
    try {
      const { data } = await ctx.supabase
        .from('portal_settings')
        .select('value')
        .eq('key', PA_RECORDS_SETTINGS_KEY)
        .maybeSingle();
      if (Array.isArray(data?.value)) list = data.value;
    } catch {}
    const next = list.filter(r => !(Number(r?.appraisal_year) === payload.appraisal_year && compactNik(r?.norm_nik || r?.employee_no) === payload.norm_nik));
    next.push(payload);
    await savePortalSettingsBatch(ctx.supabase, [{ key: PA_RECORDS_SETTINGS_KEY, value: next }]);
  }
  bumpOpsDataRevision();
  return buildPaRecordSummary(payload, {}, null, null, effPaSettings);
}

export {
  DEFAULT_OPS_SETTINGS,
  DEFAULT_PA_RUBRIC_CONFIG,
  normalizePaSettings,
  DEFAULT_WEEKDAY_OVERTIME_TARIFF,
  DEFAULT_HOLIDAY_OVERTIME_TARIFF,
  STAFF_ATTENDANCE_CODE_ORDER,
  DEFAULT_STAFF_CODEBOOK,
  consolidateCrossSourceEvents,
  scoreAttendanceRecordCompleteness,
  fetchReholzLiveAttendanceBundle,
  mergeAttendanceEventLists,
  invalidateReholzSyncCache,
  isEmployeeExcludedFromAttendance,
  isEmployeeExcludedFromReport,
  broadcastCacheInvalidation,
  subscribeCacheInvalidation,
  enqueueOutboxMutation,
  flushOutboxQueue,
  loadOutboxQueue,
  getOutboxConflictsSync,
  getOutboxConflict,
  dismissOutboxConflict,
  resolveOutboxConflictOverwrite,
  isOutboxNetworkError
};

