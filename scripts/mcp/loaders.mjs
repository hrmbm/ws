// 1:1 Production Data Loaders for HR&GA Workspace VPS MCP Gateway
// Mirrors ops-core.js, driver-reports.js, ops-pa-views.js, ops-stationery-views.js, and admin-contracts.js
// so MCP calculations and reports match the web app identically.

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
  processStaffAttendancePeriod,
  processStaffMealAllowanceReport,
  groupMealReportByDepartment,
  getStaffPayrollPeriodWindow,
  getWeeklyMealPeriodWindow
} from '../../assets/js/features/attendance/attendance-logic.js';
import {
  PA_EVALUATOR_MAPPINGS_KEY,
  normalizePaEvaluatorMappings,
  indexMonthlyRecapsByNik,
  aggregateOneYearAttendanceForEmployee,
  buildPaRecordSummary
} from '../../assets/js/features/pa/pa-logic.js';
import {
  normalizeStationeryItems,
  resolveCanonicalSloc,
  buildStationeryReports,
  computeNextPurchasePlanWindow,
  buildPurchasePlanSuggestions,
  buildPurchaseRequisitionWorkspaceRows
} from '../../assets/js/features/stationery/stationery-logic.js';
import {
  DEFAULT_CONTRACT_SETTINGS
} from '../../assets/js/features/contracts/contract-logic.js';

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

function parseMaybeJson(raw) {
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return raw; }
  }
  return raw;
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

function shiftIsoDate(isoDate, deltaDays) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return d.toISOString().slice(0, 10);
}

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

  // Fallback to portal_settings mirror (matches ops-core.js)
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

export async function loadStaffAttendancePeriodBundle(sb, { periodKey }) {
  const settings = await loadOpsSettings(sb);
  const win = getStaffPayrollPeriodWindow(periodKey, settings);
  const padStart = shiftIsoDate(win.startDate, -2);
  const padEnd = shiftIsoDate(win.endDate, 2);

  const [employees, evRes, calRes, holRes, leaveRes, revRes, mealRes] = await Promise.all([
    loadAllEmployees(sb),
    fetchAllRows(sb, 'attendance_raw_events', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'attendance_calendar_days'),
    fetchAllRows(sb, 'staff_conditional_holidays'),
    fetchAllRows(sb, 'employee_leave_balances'),
    fetchAllRows(sb, 'staff_attendance_reviews', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'staff_meal_overrides', q => q.gte('work_date', padStart).lte('work_date', padEnd))
  ]);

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
  return { computed, settings, window: win };
}

export async function loadStaffMealReportBundle(sb, { anchorDateIso, endDateIso = '' }) {
  const settings = await loadOpsSettings(sb);
  const win = getWeeklyMealPeriodWindow(anchorDateIso, settings, endDateIso);
  const padStart = shiftIsoDate(win.startDate, -2);
  const padEnd = shiftIsoDate(win.endDate, 2);

  const [employees, evRes, calRes, holRes, leaveRes, revRes, mealRes] = await Promise.all([
    loadAllEmployees(sb),
    fetchAllRows(sb, 'attendance_raw_events', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'attendance_calendar_days'),
    fetchAllRows(sb, 'staff_conditional_holidays'),
    fetchAllRows(sb, 'employee_leave_balances'),
    fetchAllRows(sb, 'staff_attendance_reviews', q => q.gte('work_date', padStart).lte('work_date', padEnd)),
    fetchAllRows(sb, 'staff_meal_overrides', q => q.gte('work_date', padStart).lte('work_date', padEnd))
  ]);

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
  return { mealRep, groupedMeal, settings, window: win };
}

export async function loadPaEnrichedBundle(sb, { year, employeeNo = '' } = {}) {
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
  const evaluatorMappings = normalizePaEvaluatorMappings(settingsMap.get(PA_EVALUATOR_MAPPINGS_KEY) || {});

  const [paRes, employees, recapsRes, assistRes, calRes, holRes] = await Promise.all([
    fetchAllRows(sb, 'performance_appraisals', q => q.eq('appraisal_year', numYear)),
    loadAllEmployees(sb),
    loadStaffMonthlyRecaps(sb, { year: numYear }),
    fetchAllRows(sb, 'employee_assistance_records'),
    fetchAllRows(sb, 'attendance_calendar_days'),
    fetchAllRows(sb, 'staff_conditional_holidays')
  ]);

  let paRows = paRes.data || [];
  if (!paRows.length) {
    const mirror = settingsMap.get(PA_RECORDS_SETTINGS_KEY);
    if (Array.isArray(mirror)) {
      paRows = mirror.filter(r => Number(r?.appraisal_year || r?.year) === numYear);
    }
  }

  const empByNik = new Map();
  for (const e of employees) {
    const k = String(e.employee_no || '').replace(/\D+/g, '') || String(e.employee_no || '').trim().toUpperCase();
    if (k) empByNik.set(k, e);
  }
  const recapsIndex = indexMonthlyRecapsByNik(recapsRes.rows || [], numYear);
  const cleanFilterNik = String(employeeNo || '').trim().toUpperCase();

  const filtered = cleanFilterNik
    ? paRows.filter(r => String(r.employee_no || '').trim().toUpperCase() === cleanFilterNik)
    : paRows;

  const records = filtered.map(rec => {
    const k = String(rec.employee_no || '').replace(/\D+/g, '') || String(rec.employee_no || '').trim().toUpperCase();
    const emp = empByNik.get(k) || {};
    const oneYearAtt = aggregateOneYearAttendanceForEmployee({
      employee: emp.employee_no ? emp : rec,
      year: numYear,
      recapsIndex,
      monthlyRecaps: recapsRes.rows || [],
      calendarDays: calRes.data || [],
      conditionalHolidays: holRes.data || [],
      opsSettings: settings,
      paSettings: settings.pa
    });
    return buildPaRecordSummary(rec, emp, oneYearAtt, evaluatorMappings, settings.pa);
  });

  return { records, settings, evaluatorMappings, assistanceRecords: assistRes.data || [] };
}

export async function loadStationeryBundle(sb, { monthKey = '', purchasePeriod = '1w', draftCode = '' } = {}) {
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

  const [itemsRes, movRes] = await Promise.all([
    fetchAllRows(sb, 'stationery_items', q => q.order('item_name', { ascending: true })),
    fetchAllRows(sb, 'stationery_movements', q => q.order('tx_date', { ascending: false }).order('created_at', { ascending: false }))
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
  const prDrafts = Array.isArray(settingsMap.get(STATIONERY_PR_DRAFTS_KEY)) ? settingsMap.get(STATIONERY_PR_DRAFTS_KEY) : [];
  const draft = draftCode
    ? (prDrafts.find(d => String(d.code || '').toUpperCase() === String(draftCode).trim().toUpperCase()) || prDrafts[0] || { code: draftCode })
    : (prDrafts[0] || { code: 'DRAFT', docDate: new Date().toISOString().slice(0, 10) });
  const effectivePeriod = purchasePeriod || settings.stationery?.purchasePeriod || '1w';
  const planSuggestions = buildPurchasePlanSuggestions({
    items,
    ledger,
    purchasePeriod: effectivePeriod,
    referenceDate: new Date(),
    manualOverrides,
    settings
  });
  const periodWindow = planSuggestions?.planWindow || computeNextPurchasePlanWindow(effectivePeriod, new Date());
  const draftRowOverrides = draft?.rowOverrides && typeof draft.rowOverrides === 'object' ? draft.rowOverrides : {};
  const draftManualIds = Array.isArray(draft?.manualItemIds) ? draft.manualItemIds : [];
  const wsResult = buildPurchaseRequisitionWorkspaceRows({
    planRows: Array.isArray(planSuggestions?.rows) ? planSuggestions.rows : [],
    manualItemIds: draftManualIds,
    rowOverrides: draftRowOverrides,
    stationerySettings: settings.stationery,
    defaultDecisionToSuggestion: Object.keys(draftRowOverrides).length === 0
  });
  const reqRows = Array.isArray(wsResult?.rows) ? wsResult.rows : [];

  return { items, ledger, report, reqRows, draft, periodWindow, settings, prDrafts, materialMeta };
}

export async function loadContractBundle(sb, { employeeNo = '' } = {}) {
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
  return { contractSettings, templateOverrides, employee };
}

export async function loadTrackingBundle(sb, { filterQuery = '', dateRangeLabel = '' } = {}) {
  const [appsRes, wfRes] = await Promise.all([
    fetchAllRows(sb, 'applicants', q => q.order('created_at', { ascending: false })),
    fetchAllRows(sb, 'contract_workflow_records').catch(() => ({ data: [] }))
  ]);
  const applicants = appsRes.data || [];
  const wfByAppId = new Map();
  for (const w of (wfRes?.data || [])) {
    if (w?.applicant_id) wfByAppId.set(w.applicant_id, w);
  }

  const term = String(filterQuery || '').trim().toLowerCase();
  const filtered = term
    ? applicants.filter(a => `${a.full_name || ''} ${a.position || ''} ${a.stage || ''} ${a.nik || ''}`.toLowerCase().includes(term))
    : applicants;

  const byPos = new Map();
  const totals = {
    cvScreeningCount: 0,
    invitedCount: 0,
    hrTestCount: 0,
    hrInterviewCount: 0,
    userInterviewCount: 0,
    finalInterviewCount: 0,
    transferredToOsCount: 0,
    acceptedCount: 0
  };
  const stageRows = [];
  for (const a of filtered) {
    const pos = String(a.position || 'Lainnya').trim() || 'Lainnya';
    const stage = String(a.stage || '').toLowerCase();
    if (!byPos.has(pos)) {
      byPos.set(pos, {
        position: pos,
        cvScreeningCount: 0,
        invitedCount: 0,
        hrTestCount: 0,
        hrInterviewCount: 0,
        userInterviewCount: 0,
        finalInterviewCount: 0,
        transferredToOsCount: 0,
        acceptedCount: 0
      });
    }
    const bucket = byPos.get(pos);
    bucket.cvScreeningCount += 1;
    totals.cvScreeningCount += 1;
    if (['invited', 'hr_test', 'stage2_submitted', 'hr_interview', 'user_interview', 'stage4_pending', 'final_interview', 'os_sent', 'hired'].includes(stage)) {
      bucket.invitedCount += 1; totals.invitedCount += 1;
    }
    if (['hr_test', 'stage2_submitted', 'hr_interview', 'user_interview', 'stage4_pending', 'final_interview', 'os_sent', 'hired'].includes(stage)) {
      bucket.hrTestCount += 1; totals.hrTestCount += 1;
    }
    if (['hr_interview', 'user_interview', 'stage4_pending', 'final_interview', 'os_sent', 'hired'].includes(stage)) {
      bucket.hrInterviewCount += 1; totals.hrInterviewCount += 1;
    }
    if (['user_interview', 'stage4_pending', 'final_interview', 'os_sent', 'hired'].includes(stage)) {
      bucket.userInterviewCount += 1; totals.userInterviewCount += 1;
    }
    if (['stage4_pending', 'final_interview', 'os_sent', 'hired'].includes(stage)) {
      bucket.finalInterviewCount += 1; totals.finalInterviewCount += 1;
    }
    if (stage === 'os_sent') {
      bucket.transferredToOsCount += 1; totals.transferredToOsCount += 1;
    }
    if (stage === 'hired' || wfByAppId.has(a.id)) {
      bucket.acceptedCount += 1; totals.acceptedCount += 1;
    }
    stageRows.push({
      id: a.id,
      fullName: a.full_name || '-',
      position: pos,
      stage: a.stage || '-',
      createdAt: a.created_at || '',
      nik: a.nik || ''
    });
  }

  const summaryRows = [...byPos.values()]
    .sort((a, b) => a.position.localeCompare(b.position))
    .map((r, idx) => ({ no: idx + 1, ...r }));

  return {
    summary: { rows: summaryRows, totals },
    rows: stageRows,
    filterQuery,
    dateRangeLabel
  };
}
