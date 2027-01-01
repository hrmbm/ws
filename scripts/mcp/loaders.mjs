// 1:1 Production Data Loaders for HR&GA Workspace VPS MCP Gateway
// Directly delegates filtering, aggregation, normalization, and summary logic
// to the web app's own exported functions so MCP reports stay dynamically synced.

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_OPS_SETTINGS,
  normalizeOpsSettings
} from '../../assets/js/features/attendance/ops-settings-logic.js';
import {
  DRIVER_CHECKSHEET_OVERRIDES_KEY,
  getEligibleDrivers,
  getDriverPeriodWindow,
  calculateDriverPayrollPeriod
} from '../../assets/js/features/fleet/driver-logic.js';
import {
  compactNik,
  processStaffAttendancePeriod,
  processStaffMealAllowanceReport,
  groupMealReportByDepartment,
  getStaffPayrollPeriodWindow,
  getWeeklyMealPeriodWindow
} from '../../assets/js/features/attendance/attendance-logic.js';
import {
  getStaffEmployeesList
} from '../../assets/js/views/ops/ops-core.js';
import {
  PA_EVALUATOR_MAPPINGS_KEY,
  normalizePaEvaluatorMappings,
  indexMonthlyRecapsByNik,
  resolvePaCutoffDate,
  resolvePaWarningsIndex,
  aggregateOneYearAttendanceForEmployee,
  buildPaRecordSummary
} from '../../assets/js/features/pa/pa-logic.js';
import {
  normText,
  parseStationeryPriceNumber,
  normalizeStationeryItems,
  resolveCanonicalSloc,
  buildStationeryReports,
  computeNextPurchasePlanWindow,
  buildPurchasePlanSuggestions,
  enrichStockPeriodikWithPlan,
  sortStockPeriodikByFrequency,
  buildPurchaseRequisitionWorkspaceRows,
  buildNextPrDraftCode,
  normalizeStationeryPrRecords
} from '../../assets/js/features/stationery/stationery-logic.js';
import {
  enrichPrRowsWithLivePrices
} from '../../assets/js/views/ops/ops-stationery-views.js';
import {
  DEFAULT_CONTRACT_SETTINGS
} from '../../assets/js/features/contracts/contract-logic.js';
import {
  DEFAULT_VACANCIES
} from '../../assets/js/features/recruitment/vacancy-logic.js';
import {
  isEmployeeActive,
  buildWorkspaceIndexes,
  mergeCvScreeningsWithAuto,
  buildUnifiedTrackingRows,
  filterTrackingRowsByDateRange,
  formatDateRangeLabel,
  buildRecruitmentConclusionSummary,
  buildConclusionSummaryFromTrackingRows
} from '../../assets/js/app/workspace-logic.js';

export const OPS_SETTINGS_KEY = 'hrga_ops_settings_v1';
export const DRIVER_ADJUSTMENTS_KEY = 'hrga_driver_adjustments_v1';
export const STAFF_MONTHLY_RECAPS_KEY = 'hrga_staff_monthly_recaps_v1';
export const PA_RECORDS_SETTINGS_KEY = 'hrga_pa_records_v1';
export const STATIONERY_PLAN_MANUAL_KEY = 'hrga_atk_purchase_plan_manual_v1';
export const STATIONERY_PR_DRAFTS_KEY = 'hrga_atk_pr_drafts_v1';
export const STATIONERY_DEPTS_KEY = 'hrga_atk_departments_v1';
export const STATIONERY_MATERIAL_META_KEY = 'hrga_atk_material_meta_v1';
export const CONTRACT_SETTINGS_KEY = 'contract_settings';
export const CONTRACT_TEMPLATE_OVERRIDES_KEY = 'contract_template_overrides';
export const JOB_VACANCIES_CONFIG_KEY = 'job_vacancies_config';
export const RECRUITMENT_SCORING_CONFIG_KEY = 'recruitment_scoring_config';
export const APPLICATION_POSITIONS_KEY = 'application_positions';

function parseMaybeJson(raw) {
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return raw; }
  }
  return raw;
}

function shiftIsoDate(isoDate, deltaDays) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return d.toISOString().slice(0, 10);
}

export async function fetchAllRows(sb, table, configure = null, { pageSize = 1000, maxRows = 10000 } = {}) {
  const out = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    let q = sb.from(table).select('*');
    if (typeof configure === 'function') q = configure(q) || q;
    if (typeof q.range === 'function') {
      q = q.range(offset, offset + pageSize - 1);
    } else if (typeof q.limit === 'function') {
      q = q.limit(pageSize);
    }
    const { data, error } = await q;
    if (error) {
      return { data: out, error };
    }
    if (!Array.isArray(data) || !data.length) break;
    out.push(...data);
    if (typeof q.range !== 'function' || data.length < pageSize) break;
  }
  return { data: out, error: null };
}

export async function loadPortalSettingsBundle(sb, keys = []) {
  const map = new Map();
  if (!sb || !keys.length) return map;
  try {
    const { data } = await sb
      .from('portal_settings')
      .select('key,value,updated_at')
      .in('key', keys);
    for (const row of Array.isArray(data) ? data : []) {
      map.set(row.key, parseMaybeJson(row.value));
    }
  } catch {}
  return map;
}

export async function loadOpsSettings(sb) {
  if (!sb) return normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  const map = await loadPortalSettingsBundle(sb, [OPS_SETTINGS_KEY]);
  const raw = map.get(OPS_SETTINGS_KEY);
  if (raw && typeof raw === 'object') return normalizeOpsSettings(raw);
  return normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
}

export async function loadMergedDriverChecksheetOverrides(sb) {
  const merged = {};
  if (!sb) return merged;
  const mergeInto = src => {
    if (!src || typeof src !== 'object') return;
    for (const [empNik, dtMap] of Object.entries(src)) {
      if (!empNik || !dtMap || typeof dtMap !== 'object') continue;
      if (!merged[empNik]) merged[empNik] = {};
      for (const [dk, slotObj] of Object.entries(dtMap)) {
        if (dk && slotObj && typeof slotObj === 'object' && Object.keys(slotObj).length) {
          merged[empNik][dk] = { ...(merged[empNik][dk] || {}), ...slotObj };
        }
      }
    }
  };
  const prefix = `${DRIVER_CHECKSHEET_OVERRIDES_KEY}::`;
  try {
    const [legacyRes, monthRes] = await Promise.all([
      sb.from('portal_settings').select('key,value').eq('key', DRIVER_CHECKSHEET_OVERRIDES_KEY).maybeSingle(),
      sb.from('portal_settings').select('key,value').like('key', `${prefix}%`)
    ]);
    if (legacyRes?.data?.value) mergeInto(parseMaybeJson(legacyRes.data.value));
    for (const row of Array.isArray(monthRes?.data) ? monthRes.data : []) {
      if (row?.value) mergeInto(parseMaybeJson(row.value));
    }
  } catch {}
  return merged;
}

export async function loadAllEmployees(sb) {
  const { data } = await fetchAllRows(sb, 'employees', q =>
    typeof q.order === 'function' ? q.order('full_name', { ascending: true }) : q
  , { maxRows: 5000 });
  return data || [];
}

// ============================================================================
// 1. DRIVER PAYROLL & CHECKSHEET
// ============================================================================
export async function loadDriverPayrollBundle(sb, {
  monthKey,
  halfPeriod = 'P1',
  customStartDate = '',
  customEndDate = '',
  reportKey = 'driverSalary'
} = {}) {
  const settingsMap = await loadPortalSettingsBundle(sb, [OPS_SETTINGS_KEY, DRIVER_ADJUSTMENTS_KEY]);
  const rawOps = settingsMap.get(OPS_SETTINGS_KEY);
  const settings = rawOps && typeof rawOps === 'object'
    ? normalizeOpsSettings(rawOps)
    : normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  const adjustmentsByPeriod = settingsMap.get(DRIVER_ADJUSTMENTS_KEY) || {};

  const win = getDriverPeriodWindow(monthKey, halfPeriod, settings, customStartDate, customEndDate);
  const padStart = win?.startDate ? shiftIsoDate(win.startDate, -2) : '';
  const padEnd = win?.endDate ? shiftIsoDate(win.endDate, 2) : '';

  const [allEmployees, schRes, evRes, recRes, revRes, calRes, checksheetOverrides] = await Promise.all([
    loadAllEmployees(sb),
    fetchAllRows(sb, 'driver_daily_schedules', q => {
      if (padStart) q = q.gte('work_date', padStart);
      if (padEnd) q = q.lte('work_date', padEnd);
      return q;
    }),
    fetchAllRows(sb, 'attendance_raw_events', q => {
      if (padStart) q = q.gte('work_date', padStart);
      if (padEnd) q = q.lte('work_date', padEnd);
      return q;
    }),
    fetchAllRows(sb, 'driver_attendance_reconciliations', q => {
      if (padStart) q = q.gte('work_date', padStart);
      if (padEnd) q = q.lte('work_date', padEnd);
      return q;
    }),
    fetchAllRows(sb, 'staff_attendance_reviews', q => {
      if (padStart) q = q.gte('work_date', padStart);
      if (padEnd) q = q.lte('work_date', padEnd);
      return q;
    }),
    fetchAllRows(sb, 'attendance_calendar_days'),
    loadMergedDriverChecksheetOverrides(sb)
  ]);

  const drivers = getEligibleDrivers(allEmployees, settings, { reportKey });
  const payroll = calculateDriverPayrollPeriod({
    monthKey,
    halfPeriod,
    customStartDate: halfPeriod === 'CUSTOM' ? customStartDate : '',
    customEndDate: halfPeriod === 'CUSTOM' ? customEndDate : '',
    drivers,
    schedules: schRes.data || [],
    rawEvents: evRes.data || [],
    reconciliations: recRes.data || [],
    staffReviews: revRes.data || [],
    adjustmentsByPeriod,
    checksheetOverrides,
    calendarDays: calRes.data || [],
    settings
  });

  return { payroll, settings, drivers, window: payroll.window };
}

// ============================================================================
// 2. STAFF ATTENDANCE & MEAL ALLOWANCE (reuses ops-core getStaffEmployeesList)
// ============================================================================
export async function loadStaffMonthlyRecaps(sb, { year, month = null } = {}) {
  const numYear = Number(year);
  const numMonth = month !== null && month !== undefined ? Number(month) : null;
  let tableRows = [];
  try {
    const res = await fetchAllRows(sb, 'staff_attendance_monthly_recaps', q => {
      q = q.eq('year', numYear);
      if (numMonth) q = q.eq('month', numMonth);
      return q.order('norm_nik', { ascending: true });
    });
    if (!res.error && Array.isArray(res.data)) {
      tableRows = res.data;
    }
  } catch {}

  if (tableRows.length) return { rows: tableRows, source: 'table' };

  const map = await loadPortalSettingsBundle(sb, [STAFF_MONTHLY_RECAPS_KEY]);
  const arr = map.get(STAFF_MONTHLY_RECAPS_KEY);
  if (Array.isArray(arr) && arr.length) {
    const filtered = arr.filter(r =>
      Number(r?.year) === numYear && (!numMonth || Number(r?.month) === numMonth)
    );
    return { rows: filtered, source: 'portal_settings' };
  }
  return { rows: [], source: 'empty' };
}

export async function loadStaffAttendancePeriodBundle(sb, { periodKey, entityFilter = 'ALL' }) {
  const settings = await loadOpsSettings(sb);
  const win = getStaffPayrollPeriodWindow(periodKey, settings);
  const padStart = shiftIsoDate(win.startDate, -2);
  const padEnd = shiftIsoDate(win.endDate, 2);

  const [allEmployees, evRes, calRes, holRes, leaveRes, revRes, mealRes] = await Promise.all([
    loadAllEmployees(sb),
    fetchAllRows(sb, 'attendance_raw_events', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'attendance_calendar_days'),
    fetchAllRows(sb, 'staff_conditional_holidays'),
    fetchAllRows(sb, 'employee_leave_balances'),
    fetchAllRows(sb, 'staff_attendance_reviews', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'staff_meal_overrides', q => q.gte('work_date', padStart).lte('work_date', padEnd))
  ]);

  const employees = getStaffEmployeesList(
    { getEmployees: () => allEmployees },
    settings,
    entityFilter || 'ALL',
    true,
    { forMeal: false, reportKey: 'attendance' }
  );

  const computed = processStaffAttendancePeriod({
    periodKey,
    employees,
    rawEvents: evRes.data || [],
    calendarDays: calRes.data || [],
    holidaySchedules: holRes.data || [],
    leaveBalances: leaveRes.data || [],
    existingReviews: revRes.data || [],
    mealOverrides: mealRes.data || [],
    settings
  });
  return { computed, settings, window: win, employees };
}

export async function loadStaffMealReportBundle(sb, { anchorDateIso, endDateIso = '', entityFilter = 'ALL' }) {
  const settings = await loadOpsSettings(sb);
  const win = getWeeklyMealPeriodWindow(anchorDateIso, settings, endDateIso);
  const padStart = shiftIsoDate(win.startDate, -2);
  const padEnd = shiftIsoDate(win.endDate, 2);

  const [allEmployees, evRes, calRes, holRes, leaveRes, revRes, mealRes] = await Promise.all([
    loadAllEmployees(sb),
    fetchAllRows(sb, 'attendance_raw_events', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'attendance_calendar_days'),
    fetchAllRows(sb, 'staff_conditional_holidays'),
    fetchAllRows(sb, 'employee_leave_balances'),
    fetchAllRows(sb, 'staff_attendance_reviews', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'staff_meal_overrides', q => q.gte('work_date', padStart).lte('work_date', padEnd))
  ]);

  const employees = getStaffEmployeesList(
    { getEmployees: () => allEmployees },
    settings,
    entityFilter || 'ALL',
    true,
    { forMeal: true, reportKey: 'mealAllowance' }
  );

  const mealRep = processStaffMealAllowanceReport({
    anchorDateIso,
    endDateIso,
    employees,
    rawEvents: evRes.data || [],
    calendarDays: calRes.data || [],
    holidaySchedules: holRes.data || [],
    leaveBalances: leaveRes.data || [],
    existingReviews: revRes.data || [],
    mealOverrides: mealRes.data || [],
    settings
  });
  const groupedMeal = groupMealReportByDepartment(mealRep);
  return { mealRep, groupedMeal, settings, window: win, employees };
}

// ============================================================================
// 3. PERFORMANCE APPRAISAL (mirrors fetchCompiledPaDataset in ops-pa-views.js)
// ============================================================================
export async function loadPaEnrichedBundle(sb, { year, employeeNo = '', includeEmpty = true } = {}) {
  const numYear = Number(year) || new Date().getFullYear();
  const settingsMap = await loadPortalSettingsBundle(sb, [
    OPS_SETTINGS_KEY,
    PA_EVALUATOR_MAPPINGS_KEY,
    PA_RECORDS_SETTINGS_KEY
  ]);
  const rawOps = settingsMap.get(OPS_SETTINGS_KEY);
  const settings = rawOps && typeof rawOps === 'object'
    ? normalizeOpsSettings(rawOps)
    : normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  const paSettings = settings.pa || null;
  const evaluatorMappings = normalizePaEvaluatorMappings(settingsMap.get(PA_EVALUATOR_MAPPINGS_KEY) || {});
  const paCutoff = resolvePaCutoffDate(numYear, paSettings);

  const [paRes, rawEmployees, recapsRes, assistRes, calRes, holRes] = await Promise.all([
    fetchAllRows(sb, 'performance_appraisals', q => q.eq('appraisal_year', numYear)),
    loadAllEmployees(sb),
    loadStaffMonthlyRecaps(sb, { year: numYear }),
    fetchAllRows(sb, 'employee_assistance_records'),
    fetchAllRows(sb, 'attendance_calendar_days'),
    fetchAllRows(sb, 'staff_conditional_holidays')
  ]);

  let paRecords = paRes.data || [];
  if (!paRecords.length) {
    const mirror = settingsMap.get(PA_RECORDS_SETTINGS_KEY);
    if (Array.isArray(mirror)) {
      paRecords = mirror.filter(r => Number(r?.appraisal_year || r?.year) === numYear);
    }
  }

  const assistanceRecords = assistRes.data || [];
  const calendarDays = calRes.data || [];
  const conditionalHolidays = holRes.data || [];
  const monthlyRecaps = recapsRes.rows || [];

  const recapsIndex = indexMonthlyRecapsByNik(monthlyRecaps, numYear);
  const warningsByNik = resolvePaWarningsIndex(assistanceRecords, numYear);

  // Load December live attendance data when December is within PA cutoff
  // and missing from saved monthly recaps (matches ops-pa-views.js fetchCompiledPaDataset).
  const hasDecRecap = monthlyRecaps.some(r => Number(r?.month) === 12);
  let rawEvents = [];
  let staffReviews = [];
  const decRowByNik = new Map();
  if (!paCutoff.enabled || paCutoff.maxMonth >= 12) {
    const decWin = getStaffPayrollPeriodWindow(`${numYear}-12`, settings);
    const padStart = shiftIsoDate(decWin.startDate, -2);
    const padEnd = shiftIsoDate(decWin.endDate, 2);
    const [evRes, revRes, leaveRes] = await Promise.all([
      fetchAllRows(sb, 'attendance_raw_events', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
      fetchAllRows(sb, 'staff_attendance_reviews', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
      hasDecRecap ? Promise.resolve({ data: [] }) : fetchAllRows(sb, 'employee_leave_balances')
    ]);
    rawEvents = evRes.data || [];
    staffReviews = revRes.data || [];
    if (!hasDecRecap && rawEmployees.length) {
      const decComputed = processStaffAttendancePeriod({
        periodKey: `${numYear}-12`,
        employees: rawEmployees,
        rawEvents,
        calendarDays,
        holidaySchedules: conditionalHolidays,
        leaveBalances: leaveRes.data || [],
        existingReviews: staffReviews,
        settings
      });
      for (const r of (decComputed?.summaries || decComputed?.summaryRows || [])) {
        const nk = compactNik(r?.employee_no || r?.norm_nik || '');
        if (nk) decRowByNik.set(nk, r);
      }
    }
  }

  const paByNik = new Map();
  for (const rec of paRecords) {
    const nk = compactNik(rec.norm_nik || rec.employee_no || '');
    if (nk) paByNik.set(nk, rec);
  }

  const activeEmployees = rawEmployees
    .filter(e => e && isEmployeeActive(e) && !/ADMIN/i.test(String(e.employee_no || '')))
    .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id'));

  const cleanFilterNik = compactNik(employeeNo || '');
  const targetEmployees = cleanFilterNik
    ? activeEmployees.filter(e => compactNik(e.employee_no || '') === cleanFilterNik)
    : activeEmployees;

  const records = [];
  for (const emp of targetEmployees) {
    const nikKey = compactNik(emp.employee_no || '');
    const saved = paByNik.get(nikKey) || null;
    if (!includeEmpty && !saved) continue;

    const decSummaryRow = decRowByNik.get(nikKey) || null;
    const oneYearAtt = aggregateOneYearAttendanceForEmployee({
      employee: emp,
      year: numYear,
      recapsIndex,
      decemberSummaryRow: decSummaryRow,
      rawEvents,
      staffReviews,
      calendarDays,
      conditionalHolidays,
      opsSettings: settings,
      paSettings
    });
    const syncedWarnings = warningsByNik.get(nikKey) || { tgrn_tertulis: 0, sp1: 0, sp2: 0, sp3: 0 };
    const hasLiveMonths = Array.isArray(oneYearAtt?.months_covered) && oneYearAtt.months_covered.length > 0;
    const isFinal = saved?.status === 'finalized';

    const summary = buildPaRecordSummary(
      saved
        ? {
            ...saved,
            appraisal_year: numYear,
            ...(hasLiveMonths && !isFinal ? { attendance_1yr: oneYearAtt, aspect_6: null } : {}),
            ...(!isFinal && assistanceRecords.length ? { warnings: syncedWarnings, aspect_6: null } : {})
          }
        : {
            appraisal_year: numYear,
            status: 'empty',
            warnings: syncedWarnings
          },
      emp,
      oneYearAtt,
      evaluatorMappings,
      paSettings
    );
    records.push(summary);
  }

  return { records, settings, evaluatorMappings, assistanceRecords };
}

// ============================================================================
// 4. STATIONERY / ATK (mirrors resolvePrRecordPrintContext in ops-stationery-views.js)
// ============================================================================
export async function loadStationeryBundle(sb, { monthKey = '', purchasePeriod = '', draftCode = '' } = {}) {
  const settingsMap = await loadPortalSettingsBundle(sb, [
    OPS_SETTINGS_KEY,
    STATIONERY_DEPTS_KEY,
    STATIONERY_PLAN_MANUAL_KEY,
    STATIONERY_PR_DRAFTS_KEY,
    STATIONERY_MATERIAL_META_KEY
  ]);
  const rawOps = settingsMap.get(OPS_SETTINGS_KEY);
  const settings = rawOps && typeof rawOps === 'object'
    ? normalizeOpsSettings(rawOps)
    : normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  const stkCfg = settings.stationery || DEFAULT_OPS_SETTINGS.stationery;
  const prCfg = stkCfg.prConfig || DEFAULT_OPS_SETTINGS.stationery.prConfig;

  const [itemsRes, movRes, allEmployees] = await Promise.all([
    fetchAllRows(sb, 'stationery_items', q => q.order('item_name', { ascending: true })),
    fetchAllRows(sb, 'stationery_movements', q => q.order('tx_date', { ascending: false }).order('created_at', { ascending: false })),
    loadAllEmployees(sb)
  ]);

  const items = normalizeStationeryItems(itemsRes.data || []);
  const ledger = (movRes.data || []).map(m => ({
    ...m,
    department: resolveCanonicalSloc(m.department || m.sloc || '', settings)
  }));
  const cleanMonth = String(monthKey || '').trim();
  const report = buildStationeryReports({ items, ledger, monthKey: cleanMonth, settings });

  const manualOverrides = settingsMap.get(STATIONERY_PLAN_MANUAL_KEY) || {};
  const materialMeta = settingsMap.get(STATIONERY_MATERIAL_META_KEY) || {};
  const rawPrDrafts = settingsMap.get(STATIONERY_PR_DRAFTS_KEY);
  const prRecords = normalizeStationeryPrRecords(Array.isArray(rawPrDrafts) ? rawPrDrafts : []);

  const todayIso = new Date().toISOString().slice(0, 10);
  const cleanDraftCode = String(draftCode || '').trim().toUpperCase();
  const matchedDraft = cleanDraftCode
    ? (prRecords.find(d =>
        String(d.draftCode || '').trim().toUpperCase() === cleanDraftCode ||
        String(d.id || '').trim().toUpperCase() === cleanDraftCode ||
        String(d.code || '').trim().toUpperCase() === cleanDraftCode
      ) || prRecords[0] || null)
    : (prRecords[0] || null);

  const effectivePeriod = String(purchasePeriod || matchedDraft?.purchasePeriod || stkCfg.purchaseHorizon || stkCfg.purchasePeriod || '1w').trim();
  const target = matchedDraft || {
    id: '',
    status: 'draft',
    draftCode: cleanDraftCode || buildNextPrDraftCode(prRecords, prCfg.draftPrefix || 'PR', todayIso),
    title: prCfg.defaultDraftTitle || 'Purchase Requisition ATK',
    docDate: todayIso,
    locationLabel: prCfg.locationLabel || 'Pasuruan',
    purchasePeriod: effectivePeriod,
    manualItemIds: [],
    rowOverrides: manualOverrides,
    snapshotRows: []
  };

  const planSuggestions = buildPurchasePlanSuggestions({
    items,
    ledger,
    purchasePeriod: target.purchasePeriod || effectivePeriod,
    referenceDate: new Date(),
    manualOverrides: target.rowOverrides && typeof target.rowOverrides === 'object' ? target.rowOverrides : {},
    settings
  });
  const planRows = Array.isArray(planSuggestions?.rows) ? planSuggestions.rows : [];
  const baseWindow = planSuggestions?.window || planSuggestions?.planWindow || computeNextPurchasePlanWindow(target.purchasePeriod || effectivePeriod, new Date());

  // Build stockPeriodikById using web app's exact enrichStockPeriodikWithPlan + sortStockPeriodikByFrequency
  const currentMonthKey = todayIso.slice(0, 7);
  const stockReportForPr = cleanMonth === currentMonthKey
    ? report
    : buildStationeryReports({ items, ledger, monthKey: currentMonthKey, settings });
  const enrichedPeriodik = sortStockPeriodikByFrequency(
    enrichStockPeriodikWithPlan({
      stockPeriodik: stockReportForPr.stockPeriodik,
      planRows
    }),
    stkCfg
  );
  const stockPeriodikById = new Map(enrichedPeriodik.map(s => [String(s.id), s]));

  const useSnapshot = target.status === 'posted' && Array.isArray(target.snapshotRows) && target.snapshotRows.length > 0;
  const wsResult = useSnapshot
    ? { rows: target.snapshotRows }
    : buildPurchaseRequisitionWorkspaceRows({
        planRows,
        manualItemIds: Array.isArray(target.manualItemIds) ? target.manualItemIds : [],
        rowOverrides: target.rowOverrides && typeof target.rowOverrides === 'object' ? target.rowOverrides : {},
        stationerySettings: stkCfg,
        defaultDecisionToSuggestion: true,
        stockPeriodikById
      });

  const periodWindow = useSnapshot
    ? {
        ...baseWindow,
        periodLabel: target.periodLabel || baseWindow.periodLabel,
        dateRangeLabel: target.dateRangeLabel || baseWindow.dateRangeLabel,
        requirementColumnLabel: target.requirementColumnLabel || baseWindow.requirementColumnLabel
      }
    : baseWindow;

  const reqRows = enrichPrRowsWithLivePrices(
    Array.isArray(wsResult?.rows) ? wsResult.rows : [],
    items,
    { parseStationeryPriceNumber, normText }
  );

  // Sync draft defaults with prConfig (mirrors syncDraftWithPrConfig in ops-stationery-views.js)
  const resolveEmpDefault = (nikCandidate, nameCandidate, fallbackTitle) => {
    const found = allEmployees.find(e =>
      (nikCandidate && compactNik(e.employee_no) === compactNik(nikCandidate)) ||
      (nameCandidate && String(e.full_name || '').trim().toUpperCase().includes(String(nameCandidate).trim().toUpperCase()))
    );
    return {
      nik: found?.employee_no || nikCandidate || '',
      name: found?.full_name || nameCandidate || '',
      title: found?.position || fallbackTitle || ''
    };
  };
  const draft = {
    ...target,
    draftCode: String(target.draftCode || '').trim() || buildNextPrDraftCode(prRecords, prCfg.draftPrefix || 'PR', target.docDate || todayIso),
    title: String(target.title || '').trim() || `${prCfg.defaultDraftTitle || 'Purchase Requisition ATK'} (${periodWindow.periodLabel})`,
    docDate: target.docDate || todayIso,
    locationLabel: prCfg.locationLabel || target.locationLabel || 'Pasuruan',
    preparedBy: resolveEmpDefault(prCfg.defaultPreparedNik, prCfg.defaultPreparedName, prCfg.defaultPreparedTitle),
    approvedBy: resolveEmpDefault(prCfg.defaultApprovedNik, prCfg.defaultApprovedName, prCfg.defaultApprovedTitle)
  };

  return { items, ledger, report, enrichedPeriodik, reqRows, draft, periodWindow, settings, prDrafts: prRecords, materialMeta };
}

// ============================================================================
// 5. CONTRACTS (loads company-masters.json alongside overrides)
// ============================================================================
export async function loadContractBundle(sb, { employeeNo = '', companyId = '' } = {}) {
  const settingsMap = await loadPortalSettingsBundle(sb, [
    CONTRACT_SETTINGS_KEY,
    CONTRACT_TEMPLATE_OVERRIDES_KEY
  ]);
  const rawSettings = settingsMap.get(CONTRACT_SETTINGS_KEY);
  const contractSettings = { ...DEFAULT_CONTRACT_SETTINGS, ...(rawSettings && typeof rawSettings === 'object' ? rawSettings : {}) };
  const templateOverrides = settingsMap.get(CONTRACT_TEMPLATE_OVERRIDES_KEY) || {};
  let employee = null;
  if (employeeNo) {
    const { data } = await sb
      .from('employees')
      .select('*')
      .eq('employee_no', String(employeeNo).trim().toUpperCase())
      .maybeSingle();
    employee = data || null;
  }

  let companyMasters = [];
  try {
    const rawMasters = await fs.readFile(path.resolve(process.cwd(), 'assets', 'contracts', 'company-masters.json'), 'utf8');
    const parsed = JSON.parse(rawMasters);
    if (Array.isArray(parsed)) companyMasters = parsed;
  } catch {}

  const desiredId = String(companyId || '').trim()
    || (/REHOLZ|RADIN/i.test(String(employee?.company_entity || '')) ? 'comp-rml' : 'comp-mbm');
  const companyMaster = companyMasters.find(m => m?.id === desiredId) || companyMasters[0] || null;

  return { contractSettings, templateOverrides, employee, companyMaster, companyMasters };
}

// ============================================================================
// 6. RECRUITMENT TRACKING (reuses buildUnifiedTrackingRows & conclusion builders)
// ============================================================================
export async function loadTrackingBundle(sb, {
  filterQuery = '',
  startDate = '',
  endDate = '',
  dateRangeLabel = ''
} = {}) {
  const [appsRes, empRes, stage1Res, intRes, invRes, scrRes, settingsMap] = await Promise.all([
    fetchAllRows(sb, 'applicants', q => q.order('created_at', { ascending: false })),
    loadAllEmployees(sb),
    fetchAllRows(sb, 'candidate_stage1_applications', q => q.order('created_at', { ascending: false })),
    fetchAllRows(sb, 'candidate_interviews'),
    fetchAllRows(sb, 'invited_candidates'),
    fetchAllRows(sb, 'cv_screenings'),
    loadPortalSettingsBundle(sb, [
      JOB_VACANCIES_CONFIG_KEY,
      RECRUITMENT_SCORING_CONFIG_KEY,
      APPLICATION_POSITIONS_KEY
    ])
  ]);

  const applicants = appsRes.data || [];
  const employees = empRes || [];
  const stage1Leads = stage1Res.data || [];
  const interviews = intRes.data || [];
  const invitedCandidates = invRes.data || [];
  const cvScreenings = scrRes.data || [];

  const rawVacancies = settingsMap.get(JOB_VACANCIES_CONFIG_KEY);
  const vacancies = Array.isArray(rawVacancies) && rawVacancies.length ? rawVacancies : DEFAULT_VACANCIES;
  const scoringConfig = settingsMap.get(RECRUITMENT_SCORING_CONFIG_KEY) || null;
  const rawPositions = settingsMap.get(APPLICATION_POSITIONS_KEY);
  const positions = Array.isArray(rawPositions) ? rawPositions : [];

  const indexes = buildWorkspaceIndexes({
    applicants,
    employees,
    interviews,
    invitedCandidates,
    stage1Leads
  });

  const allRows = buildUnifiedTrackingRows({
    applicants,
    stage1Leads,
    interviews,
    employees,
    invitedCandidates,
    indexes,
    vacancies,
    scoringConfig
  });

  const dateFiltered = filterTrackingRowsByDateRange(allRows, { startDate, endDate });
  const term = String(filterQuery || '').trim().toLowerCase();
  const outputRows = term
    ? dateFiltered.filter(r =>
        `${r.name} ${r.position} ${r.inviteSource} ${r.inviteStatus} ${r.hrTestLabel || ''} ${r.hrPretestLabel || ''} ${r.decision} ${r.rejectionReason}`
          .toLowerCase()
          .includes(term)
      )
    : dateFiltered;

  const mergedScreenings = mergeCvScreeningsWithAuto({
    manualScreenings: cvScreenings,
    stage1Leads,
    applicants,
    invitedCandidates,
    indexes
  });

  const summary = term
    ? buildConclusionSummaryFromTrackingRows({
        rows: outputRows,
        cvScreenings: mergedScreenings,
        startDate,
        endDate
      })
    : buildRecruitmentConclusionSummary({
        positions,
        cvScreenings,
        invitedCandidates,
        stage1Leads,
        applicants,
        interviews,
        employees,
        indexes,
        vacancies,
        scoringConfig,
        startDate,
        endDate
      });

  const resolvedDateRangeLabel = dateRangeLabel || formatDateRangeLabel({ startDate, endDate });

  return {
    summary,
    rows: outputRows,
    filterQuery,
    dateRangeLabel: resolvedDateRangeLabel
  };
}
