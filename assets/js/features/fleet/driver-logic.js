// Pure Driver Eligibility, Period Window, Schedule & Reconciliation, Checksheet Grid, Tariff Lookup, Payroll & Audit Engine
import { DEFAULT_OPS_SETTINGS, normalizeOpsSettings, calculateEkstraMeal, getDriverPlottingOptions } from '../attendance/ops-settings-logic.js?v=20261124-hrga-workspace-22';
import { compactNik, normKey, pad2, parseExcelOrTextDate, isEmployeeExcludedFromReport } from '../attendance/attendance-logic.js?v=20261124-hrga-workspace-22';

export { getDriverPlottingOptions };

export const DRIVER_CHECKSHEET_OVERRIDES_KEY = 'hrga_driver_checksheet_overrides_v1';

export const DRIVER_SECTION_CODES = {
  Support: 'S',
  Indoor: 'I',
  Outdoor: 'O',
  Radin: 'R'
};

export function getDriverSectionToCodeMap(settings = DEFAULT_OPS_SETTINGS) {
  const map = {};
  for (const p of getDriverPlottingOptions(settings)) {
    map[p.section] = p.code;
  }
  return map;
}

export function getDriverCodeToSectionMap(settings = DEFAULT_OPS_SETTINGS) {
  const map = {};
  for (const p of getDriverPlottingOptions(settings)) {
    map[p.code] = p.section;
  }
  return map;
}

export function getDefaultDriverPlottingCode(settings = DEFAULT_OPS_SETTINGS) {
  const opts = getDriverPlottingOptions(settings);
  if (opts.some(p => p.code === 'S')) return 'S';
  return opts[0]?.code || 'S';
}

export function normalizeDriverChecksheetCode(value = '', settings = DEFAULT_OPS_SETTINGS) {
  const code = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return '';
  const validCodes = getDriverPlottingOptions(settings).map(p => p.code);
  return validCodes.includes(code) ? code : '';
}

export const CHECKSHEET_TIME_SLOTS = [
  { id: 'slot_00_05', label: '_____ - 05:59', startMin: 0, endMin: 359 },
  { id: 'slot_06', label: '06:00 - 06:59', startMin: 360, endMin: 419 },
  { id: 'slot_07', label: '07:00 - 07:59', startMin: 420, endMin: 479 },
  { id: 'slot_08', label: '08:00 - 08:59', startMin: 480, endMin: 539 },
  { id: 'slot_09', label: '09:00 - 09:59', startMin: 540, endMin: 599 },
  { id: 'slot_10', label: '10:00 - 10:59', startMin: 600, endMin: 659 },
  { id: 'slot_11', label: '11:00 - 11:59', startMin: 660, endMin: 719 },
  { id: 'slot_12', label: '12:00 - 12:59', startMin: 720, endMin: 779 },
  { id: 'slot_13', label: '13:00 - 13:59', startMin: 780, endMin: 839 },
  { id: 'slot_14', label: '14:00 - 14:59', startMin: 840, endMin: 899 },
  { id: 'slot_15', label: '15:00 - 15:59', startMin: 900, endMin: 959 },
  { id: 'slot_16', label: '16:00 - 16:59', startMin: 960, endMin: 1019 },
  { id: 'slot_17_end', label: '17:00 - _____', startMin: 1020, endMin: 1439 }
];

export function timeToMinutes(hhmm = '') {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + (Number(m[3] || 0) / 60);
}

export function floorStep(val, step = 0.5) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const inv = 1 / step;
  return Math.floor((n + 1e-9) * inv) / inv;
}

export function floorHalfHour(hours) {
  return floorStep(hours, 0.5);
}

export function roundHalfHour(hours) {
  return floorHalfHour(hours);
}

export function isEligibleDriver(emp = {}, settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const pos = normKey(emp?.position || '');
  const kw = normKey(cfg.requiredPositionKeyword || 'SOPIR');
  const isDriverPos = pos.includes(kw) || pos.includes('DRIVER');
  if (!isDriverPos) return false;
  const name = normKey(emp?.full_name || emp?.driver_name || '');
  const excluded = (cfg.excludedDriverNames || ['SIKUS']).map(x => normKey(x)).filter(Boolean);
  if (excluded.some(ex => name === ex || name.split(/\s+/).includes(ex))) {
    return false;
  }
  return true;
}

export function getEligibleDrivers(employees = [], settings = DEFAULT_OPS_SETTINGS, options = {}) {
  const reportKey = String(options?.reportKey || '').trim();
  return (employees || [])
    .filter(e => isEligibleDriver(e, settings) && (!reportKey || !isEmployeeExcludedFromReport(e, settings, reportKey)))
    .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')));
}

function isValidIsoDateStr(value = '') {
  const s = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const dt = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === s;
}

export function listDriverMonthsInRange(startDate = '', endDate = '') {
  if (!isValidIsoDateStr(startDate) || !isValidIsoDateStr(endDate) || endDate < startDate) {
    return isValidIsoDateStr(startDate) ? [startDate.slice(0, 7)] : [];
  }
  const out = [];
  let [y, m] = startDate.slice(0, 7).split('-').map(Number);
  const endYm = endDate.slice(0, 7);
  for (let guard = 0; guard < 24; guard++) {
    const ym = `${String(y).padStart(4, '0')}-${pad2(m)}`;
    out.push(ym);
    if (ym >= endYm) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function isDriverPeriodBpjsDefaultActive(win = {}) {
  const half = String(win?.halfPeriod || '').trim().toUpperCase();
  if (half === 'P2' || half === 'FULL') return true;
  if (half === 'CUSTOM') {
    const sDay = Number(String(win?.startDate || '').slice(8, 10) || 0);
    const eDay = Number(String(win?.endDate || '').slice(8, 10) || 0);
    return sDay >= 16 || eDay >= 20;
  }
  return false;
}

export function getDriverPeriodWindow(monthKey = '2026-11', halfPeriod = 'P1', customStartDate = '', customEndDate = '') {
  const rawHalf = String(halfPeriod || 'P1').trim().toUpperCase();
  const cStart = String(customStartDate || '').trim();
  const cEnd = String(customEndDate || '').trim();
  if (rawHalf === 'CUSTOM' && isValidIsoDateStr(cStart) && isValidIsoDateStr(cEnd) && cEnd >= cStart) {
    const dates = [];
    const cur = new Date(`${cStart}T00:00:00Z`);
    const endMs = Date.parse(`${cEnd}T00:00:00Z`);
    for (let guard = 0; guard < 62 && cur.getTime() <= endMs; guard++) {
      dates.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    const [sYear, sMonth, sDay] = cStart.split('-').map(Number);
    const [eYear, eMonth, eDay] = cEnd.split('-').map(Number);
    const nextDate = new Date(Date.UTC(eYear, eMonth - 1, eDay + 1));
    const startDmy = `${pad2(sDay)}-${pad2(sMonth)}-${sYear}`;
    const endDmy = `${pad2(eDay)}-${pad2(eMonth)}-${eYear}`;
    const printDateLabel = `${pad2(nextDate.getUTCDate())}-${pad2(nextDate.getUTCMonth() + 1)}-${nextDate.getUTCFullYear()}`;
    return {
      periodKey: `CUSTOM_${cStart}_sd_${cEnd}`,
      monthKey: cStart.slice(0, 7),
      months: listDriverMonthsInRange(cStart, cEnd),
      year: sYear,
      month: sMonth,
      halfPeriod: 'CUSTOM',
      isCustom: true,
      customStartDate: cStart,
      customEndDate: cEnd,
      startDay: sDay,
      endDay: eDay,
      startDate: cStart,
      endDate: cEnd,
      dates,
      headerLabel: `${startDmy} s/d ${endDmy}`,
      checksheetLabel: `${startDmy} s/d ${endDmy}`,
      printDateLabel
    };
  }

  const m = String(monthKey || '2026-11').match(/^(\d{4})-(\d{2})/);
  const year = m ? Number(m[1]) : 2026;
  const month = m ? Number(m[2]) : 11;
  const half = rawHalf === 'P2' ? 'P2' : (rawHalf === 'FULL' ? 'FULL' : 'P1');
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startDay = half === 'P2' ? 16 : 1;
  const endDay = half === 'P1' ? 15 : daysInMonth;

  const dates = [];
  for (let d = startDay; d <= endDay; d++) {
    dates.push(`${year}-${pad2(month)}-${pad2(d)}`);
  }

  const nextDate = new Date(Date.UTC(year, month - 1, endDay + 1));
  const startDmy = `${pad2(startDay)}-${pad2(month)}-${year}`;
  const endDmy = `${pad2(endDay)}-${pad2(month)}-${year}`;
  const printDateLabel = `${pad2(nextDate.getUTCDate())}-${pad2(nextDate.getUTCMonth() + 1)}-${nextDate.getUTCFullYear()}`;
  const resolvedMonthKey = `${year}-${pad2(month)}`;

  return {
    periodKey: `${resolvedMonthKey}-${half}`,
    monthKey: resolvedMonthKey,
    months: [resolvedMonthKey],
    year,
    month,
    halfPeriod: half,
    isCustom: false,
    customStartDate: '',
    customEndDate: '',
    startDay,
    endDay,
    startDate: `${resolvedMonthKey}-${pad2(startDay)}`,
    endDate: `${resolvedMonthKey}-${pad2(endDay)}`,
    dates,
    headerLabel: `${startDmy} s/d ${endDmy}`,
    checksheetLabel: `${startDmy} s/d ${endDmy}`,
    printDateLabel
  };
}

export function getDriverDayRule(workDate, calendarMap = new Map(), settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const dow = new Date(`${workDate}T00:00:00Z`).getUTCDay();
  const cal = calendarMap instanceof Map ? calendarMap.get(workDate) : null;
  const isSunday = dow === 0;
  const isSaturday = dow === 6;
  const isNationalHoliday = cal?.day_type === 'HOLIDAY' || cal?.day_type === 'CUTI_BERSAMA';

  if (isSunday) {
    return {
      dayKind: isNationalHoliday ? 'SUNDAY_HOLIDAY' : 'SUNDAY',
      dayLabel: isNationalHoliday ? `Minggu / ${cal?.label || 'Hari Besar'}` : 'Minggu',
      normalQuotaHours: 0,
      isHolidayTariff: true,
      colorMark: isNationalHoliday ? 'red' : 'yellow'
    };
  }

  if (isNationalHoliday) {
    const quota = isSaturday ? cfg.saturdayNormalHours : cfg.weekdayNormalHours;
    return {
      dayKind: 'HOLIDAY',
      dayLabel: `Hari Besar (${cal?.label || 'Nasional'}) · Normal ${quota}j`,
      normalQuotaHours: quota,
      isHolidayTariff: true,
      colorMark: 'red'
    };
  }

  if (isSaturday) {
    return {
      dayKind: 'SATURDAY',
      dayLabel: `Sabtu (Normal ${cfg.saturdayNormalHours}j)`,
      normalQuotaHours: cfg.saturdayNormalHours,
      isHolidayTariff: false,
      colorMark: ''
    };
  }

  return {
    dayKind: 'WEEKDAY',
    dayLabel: `Senin–Jumat (Normal ${cfg.weekdayNormalHours}j)`,
    normalQuotaHours: cfg.weekdayNormalHours,
    isHolidayTariff: false,
    colorMark: ''
  };
}

export function calculateDurationMinutes(startDate, startTime, endDate, endTime, isOvernight = false) {
  const s = timeToMinutes(startTime);
  const e = timeToMinutes(endTime);
  if (s === null || e === null) return 0;

  let dayDiff = 0;
  if (startDate && endDate && endDate > startDate) {
    const msA = Date.parse(`${startDate}T00:00:00Z`);
    const msB = Date.parse(`${endDate}T00:00:00Z`);
    if (Number.isFinite(msA) && Number.isFinite(msB)) {
      dayDiff = Math.max(0, Math.round((msB - msA) / 86400000));
    }
  } else if (isOvernight || e < s) {
    dayDiff = 1;
  }

  return Math.max(0, dayDiff * 1440 + (e - s));
}

export function lookupOvertimeTariff(hoursInput, isHoliday = false, settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const h = floorHalfHour(hoursInput);
  if (h <= 0) return 0;

  const table = isHoliday ? cfg.holidayOvertimeTariff : cfg.weekdayOvertimeTariff;
  const exact = table.find(r => Math.abs(r.hours - h) < 0.001);
  if (exact) return Math.round(exact.amount);
  if (table.length === 0) return 0;

  const sorted = [...table].sort((a, b) => a.hours - b.hours);
  const last = sorted[sorted.length - 1];
  const inc = isHoliday ? cfg.extraHolidayHalfHourIncrement : cfg.extraWeekdayHalfHourIncrement;
  if (h > last.hours) {
    const extraSteps = Math.round((h - last.hours) / 0.5);
    return Math.round(last.amount + extraSteps * inc);
  }
  let lower = sorted[0];
  for (const row of sorted) {
    if (row.hours <= h) lower = row;
  }
  const extraSteps = Math.round((h - lower.hours) / 0.5);
  return Math.round(lower.amount + extraSteps * inc);
}

export function computeDriverDayMealAllowance({
  workDate = '',
  dayRule = null,
  punchIn = '',
  punchOut = '',
  rec = null,
  effIn = '',
  effOut = '',
  calendarMap = new Map(),
  settings = DEFAULT_OPS_SETTINGS
} = {}) {
  const cfg = normalizeOpsSettings(settings).driver;
  if (cfg.driverMealEnabled === false) return { days: 0, amount: 0, reason: 'Uang Makan Driver dinonaktifkan di Settings.' };

  const rule = dayRule || getDriverDayRule(workDate, calendarMap, settings);
  const isHolidayDay = rule?.dayKind === 'SUNDAY' || rule?.dayKind === 'HOLIDAY' || rule?.dayKind === 'SUNDAY_HOLIDAY';
  const isSaturdayDay = rule?.dayKind === 'SATURDAY' || (workDate ? new Date(`${workDate}T00:00:00Z`).getUTCDay() === 6 : false);
  if (cfg.driverMealExcludeHolidays !== false && isHolidayDay) {
    return { days: 0, amount: 0, reason: `Hari libur (${rule?.dayLabel || 'Libur'}): tidak mendapat Uang Makan.` };
  }
  if (cfg.driverMealExcludeSaturday !== false && isSaturdayDay) {
    return { days: 0, amount: 0, reason: 'Hari Sabtu: Driver tidak mendapat Uang Makan.' };
  }

  const hasIn = Boolean(String(punchIn || '').trim() || (rec?.resolved && String(effIn || '').trim()));
  const hasOut = Boolean(String(punchOut || '').trim() || (rec?.resolved && String(effOut || '').trim()));
  const hasAttendance = cfg.driverMealAllowSinglePunch !== false ? (hasIn || hasOut) : (hasIn && hasOut);
  if (!hasAttendance) {
    return { days: 0, amount: 0, reason: 'Belum ada clock-in atau clock-out.' };
  }

  const amount = Math.max(0, Math.round(Number(cfg.driverMealAmount ?? 7500) || 0));
  return {
    days: amount > 0 ? 1 : 0,
    amount,
    reason: hasIn && hasOut
      ? `Hadir (${rule?.dayLabel || 'Hari Kerja'}): Uang Makan Rp ${amount.toLocaleString('id-ID')}.`
      : `Hadir (1× tap ${hasIn ? 'Clock-In' : 'Clock-Out'}): Uang Makan Rp ${amount.toLocaleString('id-ID')}.`
  };
}

export function computeDriverDayMetrics({
  workDate,
  startTime,
  endTime,
  checkoutDate = '',
  isOvernight = false,
  hasPunchIn = undefined,
  hasPunchOut = undefined,
  calendarMap = new Map(),
  settings = DEFAULT_OPS_SETTINGS
}) {
  const cfg = normalizeOpsSettings(settings).driver;
  const dayRule = getDriverDayRule(workDate, calendarMap, settings);
  const totalMinutes = calculateDurationMinutes(workDate, startTime, checkoutDate || workDate, endTime, isOvernight);
  const totalHoursExact = Math.round((totalMinutes / 60) * 1000) / 1000;
  const quota = dayRule.normalQuotaHours;
  const auditSteps = [];

  const resolvedIn = hasPunchIn !== undefined ? Boolean(hasPunchIn) : Boolean(String(startTime || '').trim());
  const resolvedOut = hasPunchOut !== undefined ? Boolean(hasPunchOut) : Boolean(String(endTime || '').trim());
  const mealRes = computeDriverDayMealAllowance({
    workDate,
    dayRule,
    punchIn: resolvedIn ? (startTime || '00:00') : '',
    punchOut: resolvedOut ? (endTime || '00:00') : '',
    calendarMap,
    settings
  });

  if (totalMinutes <= 0) {
    if (mealRes.amount > 0) auditSteps.push(mealRes.reason);
    return {
      dayRule,
      totalMinutes: 0,
      totalHoursExact: 0,
      normalHours: 0,
      presentDays: 0,
      rawOvertimeHours: 0,
      breakDeductionHours: 0,
      overtimeHours: 0,
      normalPay: 0,
      overtimePay: 0,
      ekstraMealPay: 0,
      driverMealDays: mealRes.days,
      driverMealPay: mealRes.amount,
      auditSteps: mealRes.amount > 0
        ? ['Durasi kerja 0 menit (tidak ada jam masuk/pulang lengkap).', ...auditSteps]
        : ['Durasi kerja 0 menit (tidak ada jam masuk/pulang lengkap).']
    };
  }

  let normalHours = 0;
  let presentDays = 0;
  let rawOvertimeHours = 0;
  let breakDeductionHours = 0;
  let overtimeHours = 0;

  auditSteps.push(`Status hari: ${dayRule.dayLabel}. Total durasi kerja: ${(totalMinutes / 60).toFixed(2)} jam (${Math.floor(totalMinutes / 60)}j ${Math.round(totalMinutes % 60)}m).`);

  if (quota === 0) {
    // Minggu: seluruh jam masuk dihitung lembur hari libur
    rawOvertimeHours = floorStep(totalHoursExact, cfg.overtimeRoundStepHours);
    breakDeductionHours = rawOvertimeHours > cfg.overtimeBreakThresholdHours ? cfg.overtimeBreakDeductionHours : 0;
    overtimeHours = Math.max(0, rawOvertimeHours - breakDeductionHours);
    auditSteps.push(`Hari Minggu: jam normal = 0 hari; seluruh jam dibulatkan ke bawah kelipatan ${cfg.overtimeRoundStepHours}j = ${rawOvertimeHours}j lembur.`);
    if (breakDeductionHours > 0) {
      auditSteps.push(`Lembur kotor (${rawOvertimeHours}j) > ${cfg.overtimeBreakThresholdHours}j -> dikurangi istirahat ${breakDeductionHours}j = ${overtimeHours}j lembur bersih.`);
    }
  } else if (totalHoursExact < quota) {
    // Kurang dari kuota normal: pembulatan ke bawah kelipatan 1 jam, proporsional terhadap kuota
    const floored = floorStep(totalHoursExact, cfg.normalFloorUnitHours);
    normalHours = floored;
    presentDays = Math.round((floored / quota) * 10000) / 10000;
    auditSteps.push(`Kurang dari kuota normal ${quota}j -> dibulatkan ke bawah kelipatan ${cfg.normalFloorUnitHours}j = ${floored}j -> ${presentDays} hari hadir.`);
  } else {
    normalHours = quota;
    presentDays = 1;
    const excessHours = totalHoursExact - quota;
    rawOvertimeHours = floorStep(excessHours, cfg.overtimeRoundStepHours);
    breakDeductionHours = rawOvertimeHours > cfg.overtimeBreakThresholdHours ? cfg.overtimeBreakDeductionHours : 0;
    overtimeHours = Math.max(0, rawOvertimeHours - breakDeductionHours);
    auditSteps.push(`Mencapai kuota normal ${quota}j = 1 hari hadir (Rp ${cfg.defaultDailyWage.toLocaleString('id-ID')}). Kelebihan ${(excessHours).toFixed(2)}j -> floor ${cfg.overtimeRoundStepHours}j = ${rawOvertimeHours}j lembur kotor.`);
    if (breakDeductionHours > 0) {
      auditSteps.push(`Lembur kotor (${rawOvertimeHours}j) > ${cfg.overtimeBreakThresholdHours}j -> dikurangi istirahat ${breakDeductionHours}j = ${overtimeHours}j lembur bersih.`);
    }
  }

  const normalPay = Math.round(presentDays * cfg.defaultDailyWage);
  const overtimePay = lookupOvertimeTariff(overtimeHours, dayRule.isHolidayTariff, settings);
  const ekstraMealPay = cfg.driverEkstraMealEnabled === true ? calculateEkstraMeal(overtimeHours, settings) : 0;
  if (overtimeHours > 0) {
    auditSteps.push(`Tarif ${dayRule.isHolidayTariff ? 'Lembur Hari Minggu/Besar' : 'Lembur Hari Biasa'} (${overtimeHours}j) = Rp ${overtimePay.toLocaleString('id-ID')}.`);
  }
  if (ekstraMealPay > 0) {
    auditSteps.push(`Ekstra Meal lembur (${overtimeHours}j) = Rp ${ekstraMealPay.toLocaleString('id-ID')}.`);
  }
  if (mealRes.amount > 0) {
    auditSteps.push(mealRes.reason);
  }

  return {
    dayRule,
    totalMinutes,
    totalHoursExact,
    normalHours,
    presentDays,
    rawOvertimeHours,
    breakDeductionHours,
    overtimeHours,
    normalPay,
    overtimePay,
    ekstraMealPay,
    driverMealDays: mealRes.days,
    driverMealPay: mealRes.amount,
    auditSteps
  };
}

// Backward-compatible signature helper
export function computeDriverWorkHours(startTime, endTime, { normalWorkHours = 8, isHoliday = false, isSunday = false, isSaturday = false, settings = DEFAULT_OPS_SETTINGS } = {}) {
  const s = timeToMinutes(startTime);
  const e = timeToMinutes(endTime);
  if (s === null || e === null) return { totalHours: 0, normalHours: 0, overtimeHours: 0 };
  const diffMin = e >= s ? (e - s) : ((1440 - s) + e);
  const exactH = diffMin / 60;
  const totalHours = floorHalfHour(exactH);
  if (isSunday || (isHoliday && normalWorkHours === 0)) {
    const rawOt = floorHalfHour(exactH);
    const netOt = rawOt > 8 ? rawOt - 1 : rawOt;
    return { totalHours, normalHours: 0, overtimeHours: netOt };
  }
  const quota = isSaturday ? 5 : normalWorkHours;
  if (exactH < quota) {
    const floored = floorStep(exactH, 1);
    return { totalHours, normalHours: floored, overtimeHours: 0 };
  }
  const rawOt = floorHalfHour(exactH - quota);
  const netOt = rawOt > 8 ? rawOt - 1 : rawOt;
  return { totalHours, normalHours: quota, overtimeHours: netOt };
}

export function normalizeScheduleActivities(schedule = {}) {
  if (Array.isArray(schedule.activities) && schedule.activities.length) {
    return schedule.activities.map(a => ({
      start_time: String(a.start_time || schedule.start_time || '07:00').slice(0, 5),
      end_time: a.is_until_home ? '' : String(a.end_time || '').slice(0, 5),
      is_until_home: Boolean(a.is_until_home || !a.end_time || /PULANG/i.test(String(a.end_time))),
      activity: String(a.activity || schedule.destination || '').trim()
    }));
  }
  return [{
    start_time: String(schedule.start_time || '07:00').slice(0, 5),
    end_time: String(schedule.end_time || '').slice(0, 5),
    is_until_home: !schedule.end_time,
    activity: String(schedule.destination || schedule.notes || '').trim()
  }];
}

export function validateDriverSchedules(schedules = [], employees = [], settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const empByNik = new Map(employees.map(e => [compactNik(e.employee_no), e]));
  const empBySuffix = new Map();
  employees.forEach(e => {
    const suffix = compactNik(e.employee_no).replace(/^[A-Z]+/, '');
    if (suffix) empBySuffix.set(suffix, e);
  });

  const conflicts = [];
  const nikWarnings = [];
  const byNikDate = new Map();

  for (const row of schedules) {
    const nikKey = compactNik(row.employee_no || '');
    const exactEmp = empByNik.get(nikKey);
    if (!exactEmp) {
      const suffix = nikKey.replace(/^[A-Z]+/, '');
      const suggestion = empBySuffix.get(suffix);
      nikWarnings.push({
        scheduleId: row.id,
        employee_no: row.employee_no,
        driver_name: row.driver_name,
        work_date: row.work_date,
        suggestedNik: suggestion ? suggestion.employee_no : '',
        message: suggestion
          ? `Format NIK "${row.employee_no}" berbeda dengan direktori "${suggestion.employee_no}" (${suggestion.full_name})`
          : `NIK "${row.employee_no}" tidak ditemukan di Employee Directory`
      });
    } else if (!isEligibleDriver(exactEmp, settings)) {
      nikWarnings.push({
        scheduleId: row.id,
        employee_no: row.employee_no,
        driver_name: row.driver_name,
        work_date: row.work_date,
        message: `${exactEmp.full_name} bukan Sopir aktif atau masuk daftar pengecualian (${cfg.excludedDriverNames.join(', ')})`
      });
    }

    if (row.section && !cfg.sections.includes(row.section)) {
      nikWarnings.push({
        scheduleId: row.id,
        employee_no: row.employee_no,
        work_date: row.work_date,
        message: `Departemen "${row.section}" di luar daftar standar (${cfg.sections.join(', ')})`
      });
    }

    const acts = normalizeScheduleActivities(row);
    const firstStart = timeToMinutes(acts[0]?.start_time || row.start_time) ?? 420;
    const lastAct = acts[acts.length - 1];
    const lastEnd = lastAct?.is_until_home ? 1080 : (timeToMinutes(lastAct?.end_time || row.end_time) ?? 1020);
    const key = `${nikKey}|${row.work_date}`;
    const prevList = byNikDate.get(key) || [];
    for (const prev of prevList) {
      const overlaps = (prev.s < lastEnd && firstStart < prev.e) || (prev.s === firstStart && prev.e === lastEnd);
      if (overlaps) {
        conflicts.push({
          scheduleId: row.id,
          otherScheduleId: prev.row.id,
          employee_no: row.employee_no,
          driver_name: row.driver_name,
          work_date: row.work_date,
          message: `Jadwal bentrok pada ${row.work_date}: ${prev.row.section} (${prev.row.start_time || ''}-${prev.row.end_time || 'Pulang'}) vs ${row.section} (${acts[0]?.start_time || ''}-${lastAct?.is_until_home ? 'Pulang' : lastAct?.end_time})`
        });
      }
    }
    prevList.push({ row, s: firstStart, e: lastEnd });
    byNikDate.set(key, prevList);
  }

  return { valid: conflicts.length === 0, conflicts, nikWarnings };
}

function getScheduleBlocksRange(daySchedules = [], effStartMin, effEndMin, settings = DEFAULT_OPS_SETTINGS) {
  if (!daySchedules.length) return [];
  const secToCode = getDriverSectionToCodeMap(settings);
  const defaultCode = getDefaultDriverPlottingCode(settings);
  const rawSegments = [];
  for (const sch of daySchedules) {
    const acts = normalizeScheduleActivities(sch);
    for (const act of acts) {
      const s = timeToMinutes(act.start_time) ?? effStartMin;
      const e = act.is_until_home || !act.end_time ? effEndMin : (timeToMinutes(act.end_time) ?? effEndMin);
      const adjE = e <= s ? Math.max(effEndMin, s + 60) : e;
      rawSegments.push({
        section: sch.section || 'Support',
        code: secToCode[sch.section] || defaultCode,
        startMin: s,
        endMin: adjE,
        activity: act.activity || ''
      });
    }
  }
  rawSegments.sort((a, b) => a.startMin - b.startMin);
  return rawSegments;
}

function resolveSectionForMinute(minuteOffset, segments = [], fallbackSection = 'Support') {
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (minuteOffset >= seg.startMin && minuteOffset < seg.endMin) {
      return seg.section;
    }
  }
  if (segments.length) {
    if (minuteOffset < segments[0].startMin) return segments[0].section;
    return segments[segments.length - 1].section;
  }
  return fallbackSection;
}

export function allocateOvertimeHoursAcrossSections(totalOtHours, weightEntries = [], settings = DEFAULT_OPS_SETTINGS) {
  const result = {};
  const total = Math.max(0, Number(totalOtHours || 0));
  const cfg = normalizeOpsSettings(settings).driver;
  const rawStep = Number(cfg.overtimeDeptRoundStepHours);
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 0.5;
  const mode = cfg.overtimeDeptRoundingMode === 'prioritize_largest' ? 'prioritize_largest' : 'largest_remainder';
  const conserveTotal = cfg.overtimeDeptConserveTotal !== false;

  const active = (Array.isArray(weightEntries) ? weightEntries : [])
    .map((entry, idx) => ({
      section: entry?.section,
      weight: Math.max(0, Number(entry?.weight || 0)),
      origIdx: idx
    }))
    .filter(entry => entry.section && entry.weight > 0);

  if (!active.length || total <= 0) return result;
  if (active.length === 1) {
    result[active[0].section] = Math.round(total * 100) / 100;
    return result;
  }

  const sumW = active.reduce((acc, e) => acc + e.weight, 0);
  if (sumW <= 0) return result;

  if (!conserveTotal) {
    active.forEach(entry => {
      const exact = total * (entry.weight / sumW);
      const rounded = Math.round((exact / step) + 1e-9) * step;
      result[entry.section] = Math.round(rounded * 100) / 100;
    });
    return result;
  }

  const totalUnits = Math.floor((total / step) + 1e-9);
  const leftover = Math.round((total - totalUnits * step) * 1000) / 1000;

  const rows = active.map((entry, idx) => {
    const exactUnits = totalUnits * (entry.weight / sumW);
    const baseUnits = Math.floor(exactUnits + 1e-9);
    const frac = Math.max(0, exactUnits - baseUnits);
    return { ...entry, idx, baseUnits, frac, units: baseUnits };
  });

  const usedUnits = rows.reduce((acc, r) => acc + r.baseUnits, 0);
  let remUnits = Math.max(0, totalUnits - usedUnits);

  const ranked = [...rows].sort((a, b) => {
    if (mode === 'prioritize_largest') {
      if (Math.abs(b.weight - a.weight) > 1e-9) return b.weight - a.weight;
      if (Math.abs(b.frac - a.frac) > 1e-9) return b.frac - a.frac;
      return a.origIdx - b.origIdx;
    }
    if (Math.abs(b.frac - a.frac) > 1e-9) return b.frac - a.frac;
    if (Math.abs(b.weight - a.weight) > 1e-9) return b.weight - a.weight;
    return a.origIdx - b.origIdx;
  });

  for (let i = 0; i < remUnits; i++) {
    ranked[i % ranked.length].units += 1;
  }

  rows.forEach(r => {
    result[r.section] = Math.round(r.units * step * 1000) / 1000;
  });

  if (Math.abs(leftover) > 1e-6) {
    const target = [...rows].sort((a, b) => {
      if (Math.abs(b.weight - a.weight) > 1e-9) return b.weight - a.weight;
      if (b.units !== a.units) return b.units - a.units;
      return a.origIdx - b.origIdx;
    })[0];
    if (target) {
      result[target.section] = Math.round((result[target.section] + leftover) * 1000) / 1000;
    }
  }

  Object.keys(result).forEach(sec => {
    result[sec] = Math.round(result[sec] * 100) / 100;
  });

  return result;
}

function allocateDayAcrossDepartments({
  workDate,
  effIn,
  effOut,
  checkoutDate,
  isOvernight,
  daySchedules,
  metrics,
  settings
}) {
  const cfg = normalizeOpsSettings(settings).driver;
  const sections = cfg.sections;
  const secToCode = getDriverSectionToCodeMap(settings);
  const bySection = {};
  sections.forEach(sec => {
    bySection[sec] = {
      section: sec,
      code: secToCode[sec] || String(sec || '').charAt(0).toUpperCase(),
      normalMinutes: 0,
      overtimeMinutes: 0,
      presentDays: 0,
      normalHours: 0,
      overtimeHours: 0,
      normalPay: 0,
      overtimePay: 0,
      ekstraMealPay: 0
    };
  });

  if (metrics.totalMinutes <= 0) return bySection;

  const sMin = timeToMinutes(effIn) ?? 420;
  const eMinAbs = sMin + metrics.totalMinutes;
  const segments = getScheduleBlocksRange(daySchedules, sMin, eMinAbs, settings);
  const fallbackSection = sections.includes(daySchedules[0]?.section) ? daySchedules[0].section : (sections[0] || 'Support');

  const normalQuotaMin = Math.round(metrics.dayRule.normalQuotaHours * 60);
  const step = 15; // 15-min precision for department split
  for (let m = sMin; m < eMinAbs; m += step) {
    const slice = Math.min(step, eMinAbs - m);
    const mid = m + slice / 2;
    const sec = resolveSectionForMinute(mid, segments, fallbackSection);
    const target = bySection[sec] || bySection[fallbackSection] || bySection.Support || Object.values(bySection)[0];
    if (!target) continue;
    if (normalQuotaMin > 0 && (m - sMin) < normalQuotaMin) {
      target.normalMinutes += slice;
    } else {
      target.overtimeMinutes += slice;
    }
  }

  const totalNormalMin = Object.values(bySection).reduce((a, b) => a + b.normalMinutes, 0);
  const totalOtMin = Object.values(bySection).reduce((a, b) => a + b.overtimeMinutes, 0);

  // Allocate presentDays & normalPay proportionally so sums match metrics exactly
  let remDays = metrics.presentDays;
  let remNormalPay = metrics.normalPay;
  let remOtPay = metrics.overtimePay;

  const activeNormalSecs = Object.values(bySection).filter(s => s.normalMinutes > 0).sort((a, b) => b.normalMinutes - a.normalMinutes);
  activeNormalSecs.forEach((secObj, idx) => {
    if (idx === activeNormalSecs.length - 1) {
      secObj.presentDays = Math.round(remDays * 10000) / 10000;
      secObj.normalPay = Math.round(remNormalPay);
    } else {
      const ratio = totalNormalMin > 0 ? secObj.normalMinutes / totalNormalMin : 0;
      secObj.presentDays = Math.round(metrics.presentDays * ratio * 10000) / 10000;
      secObj.normalPay = Math.round(metrics.normalPay * ratio);
      remDays -= secObj.presentDays;
      remNormalPay -= secObj.normalPay;
    }
    secObj.normalHours = Math.round(secObj.presentDays * (metrics.dayRule.normalQuotaHours || 8) * 100) / 100;
  });

  const activeOtSecs = Object.values(bySection)
    .filter(s => s.overtimeMinutes > 0)
    .sort((a, b) => b.overtimeMinutes - a.overtimeMinutes);
  let remEkstraMealPay = Math.round(metrics.ekstraMealPay || 0);
  if (activeOtSecs.length === 1) {
    activeOtSecs[0].overtimeHours = metrics.overtimeHours;
    activeOtSecs[0].overtimePay = metrics.overtimePay;
    activeOtSecs[0].ekstraMealPay = remEkstraMealPay;
  } else if (activeOtSecs.length > 1) {
    const otAlloc = allocateOvertimeHoursAcrossSections(
      metrics.overtimeHours,
      activeOtSecs.map(s => ({ section: s.section, weight: s.overtimeMinutes })),
      settings
    );
    activeOtSecs.forEach(secObj => {
      secObj.overtimeHours = Number(otAlloc[secObj.section] || 0);
    });
    const totalAllocatedOt = activeOtSecs.reduce((acc, s) => acc + s.overtimeHours, 0);
    const paySecs = totalAllocatedOt > 0
      ? activeOtSecs.filter(s => s.overtimeHours > 0)
      : activeOtSecs;
    const payDenom = totalAllocatedOt > 0 ? totalAllocatedOt : totalOtMin;
    paySecs.forEach((secObj, idx) => {
      if (idx === paySecs.length - 1) {
        secObj.overtimePay = Math.round(remOtPay);
        secObj.ekstraMealPay = Math.round(remEkstraMealPay);
      } else {
        const w = totalAllocatedOt > 0 ? secObj.overtimeHours : secObj.overtimeMinutes;
        const ratio = payDenom > 0 ? w / payDenom : 0;
        secObj.overtimePay = Math.round(metrics.overtimePay * ratio);
        secObj.ekstraMealPay = Math.round((metrics.ekstraMealPay || 0) * ratio);
        remOtPay -= secObj.overtimePay;
        remEkstraMealPay -= secObj.ekstraMealPay;
      }
    });
  } else if (remEkstraMealPay > 0) {
    const targetSec = Object.values(bySection).sort((a, b) => (b.normalMinutes + b.overtimeMinutes) - (a.normalMinutes + a.overtimeMinutes))[0] || bySection[fallbackSection] || bySection.Support || Object.values(bySection)[0];
    if (targetSec) targetSec.ekstraMealPay = remEkstraMealPay;
  }

  return bySection;
}

export function reconcileDriverSchedulesAndAttendance({
  monthKey = '2026-11',
  halfPeriod = 'P1',
  customStartDate = '',
  customEndDate = '',
  drivers = [],
  schedules = [],
  rawEvents = [],
  reconciliations = [],
  staffReviews = [],
  calendarDays = [],
  settings = DEFAULT_OPS_SETTINGS
}) {
  const win = getDriverPeriodWindow(monthKey, halfPeriod, customStartDate, customEndDate);
  const calMap = new Map((calendarDays || []).map(c => [c.cal_date, c]));
  const recMap = new Map(
    (reconciliations || [])
      .filter(r => r && r.work_date && r.employee_no)
      .map(r => [`${compactNik(r.employee_no)}|${r.work_date}`, r])
  );
  const revMap = new Map();
  for (const rev of staffReviews || []) {
    if (!rev || !rev.work_date || !rev.employee_no) continue;
    const rk = `${compactNik(rev.employee_no)}|${rev.work_date}`;
    const prev = revMap.get(rk);
    const prevConf = Boolean(prev?.is_confirmed);
    const nextConf = Boolean(rev.is_confirmed);
    const prevTs = String(prev?.confirmed_at || prev?.updated_at || '');
    const nextTs = String(rev.confirmed_at || rev.updated_at || '');
    if (!prev || (nextConf && !prevConf) || (nextConf === prevConf && nextTs >= prevTs)) {
      revMap.set(rk, rev);
    }
  }
  const nonWorkingReviewCodes = new Set(['S', 'I', 'A', 'CT', 'CI', 'PC', 'L', 'DS', 'PG', 'OFF']);
  const nextIsoDay = iso => {
    const dt = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) return iso;
    dt.setUTCDate(dt.getUTCDate() + 1);
    return dt.toISOString().slice(0, 10);
  };

  // Deduplicate rawEvents per (nik, work_date) using source priority
  const attPriority = normalizeOpsSettings(settings).attendance.sourcePriority;
  const prio = s => {
    const i = attPriority.indexOf(s);
    return i >= 0 ? i : 99;
  };
  const eventMap = new Map();
  for (const ev of rawEvents || []) {
    if (!ev.work_date) continue;
    const k = `${compactNik(ev.employee_no)}|${ev.work_date}`;
    const prev = eventMap.get(k);
    if (!prev || prio(ev.source_type) < prio(prev.source_type)) {
      eventMap.set(k, ev);
    }
  }

  const schedMap = new Map();
  for (const sch of schedules || []) {
    if (!sch.work_date) continue;
    const k = `${compactNik(sch.employee_no)}|${sch.work_date}`;
    const list = schedMap.get(k) || [];
    list.push(sch);
    schedMap.set(k, list);
  }

  const rows = [];
  const anomalies = [];

  for (const drv of drivers) {
    const nikKey = compactNik(drv.employee_no);
    for (const workDate of win.dates) {
      const daySchedules = schedMap.get(`${nikKey}|${workDate}`) || [];
      const ev = eventMap.get(`${nikKey}|${workDate}`) || null;
      const rec = recMap.get(`${nikKey}|${workDate}`) || null;
      const rev = revMap.get(`${nikKey}|${workDate}`) || null;
      const revConfirmed = Boolean(rev?.is_confirmed);
      const revCode = String(rev?.final_code || '').trim().toUpperCase();
      const revIn = rev?.check_in_time ? String(rev.check_in_time).slice(0, 5) : '';
      const revOut = rev?.check_out_time ? String(rev.check_out_time).slice(0, 5) : '';
      const revIsNonWorking = revConfirmed && nonWorkingReviewCodes.has(revCode) && !revIn && !revOut;

      if (!daySchedules.length && !ev && !rec && !revConfirmed) continue;
      if (revIsNonWorking && !rec?.resolved) {
        const dayRuleZero = getDriverDayRule(workDate, calMap, settings);
        rows.push({
          key: `${nikKey}|${workDate}`,
          work_date: workDate,
          employee_no: drv.employee_no,
          driver_name: drv.full_name,
          schedules: daySchedules,
          rawEvent: ev,
          reconciliation: rec,
          staffReview: rev,
          punchIn: ev?.check_in ? String(ev.check_in).slice(0, 5) : '',
          punchOut: ev?.check_out ? String(ev.check_out).slice(0, 5) : '',
          scheduleStart: daySchedules[0] ? normalizeScheduleActivities(daySchedules[0])[0]?.start_time : '',
          scheduleEnd: '',
          effectiveIn: '',
          effectiveOut: '',
          checkoutDate: workDate,
          isOvernight: false,
          sourceUsed: 'staff_review',
          anomalyType: '',
          anomalyMessage: '',
          isResolved: true,
          metrics: {
            dayRule: dayRuleZero,
            totalMinutes: 0,
            breakDeductionHours: 0,
            presentDays: 0,
            normalHours: 0,
            overtimeHours: 0,
            normalPay: 0,
            overtimePay: 0,
            ekstraMealPay: 0,
            driverMealDays: 0,
            driverMealPay: 0
          },
          bySection: {}
        });
        continue;
      }

      const schStart = daySchedules[0] ? normalizeScheduleActivities(daySchedules[0])[0]?.start_time : '';
      const lastSch = daySchedules[daySchedules.length - 1];
      const lastActs = lastSch ? normalizeScheduleActivities(lastSch) : [];
      const schEnd = lastActs.length ? (lastActs[lastActs.length - 1].is_until_home ? '' : lastActs[lastActs.length - 1].end_time) : '';

      const punchIn = ev?.check_in ? String(ev.check_in).slice(0, 5) : '';
      const punchOut = ev?.check_out ? String(ev.check_out).slice(0, 5) : '';
      const hasReviewPunch = revConfirmed && Boolean(revIn || revOut);
      const revPendingCode = !revCode || revCode === 'PERLU_PEMERIKSAAN_HR' || revCode === 'PENDING' || revCode === 'MENUNGGU_PERSETUJUAN';
      const isResolvedByStaffReview = revConfirmed && !revPendingCode;

      let anomalyType = '';
      let anomalyMessage = '';
      const dayRuleForAnomaly = getDriverDayRule(workDate, calMap, settings);
      if (rec?.resolved || isResolvedByStaffReview) {
        anomalyType = '';
      } else if (punchIn && !punchOut) {
        anomalyType = 'MISSING_CHECKOUT';
        anomalyMessage = 'Clock-In ada tanpa Clock-Out (perlu disesuaikan di Attendance Management)';
      } else if (!punchIn && punchOut) {
        anomalyType = 'MISSING_CHECKIN';
        anomalyMessage = 'Clock-Out ada tanpa Clock-In (perlu disesuaikan di Attendance Management)';
      } else if (!punchIn && !punchOut && ev && !dayRuleForAnomaly.isHoliday && !dayRuleForAnomaly.isSunday) {
        anomalyType = 'EMPTY_PUNCH';
        anomalyMessage = 'Tidak ada Clock-In & Clock-Out (perlu disesuaikan di Attendance Management)';
      }

      const effIn = (rec?.resolved && rec?.actual_check_in) || (hasReviewPunch && revIn) || punchIn || schStart || '';
      const effOut = (rec?.resolved && rec?.actual_check_out) || (hasReviewPunch && revOut) || punchOut || schEnd || '';
      const revLooksOvernight = Boolean(
        !rec?.resolved && hasReviewPunch && effIn && effOut &&
        timeToMinutes(effOut) !== null && timeToMinutes(effIn) !== null &&
        timeToMinutes(effOut) < timeToMinutes(effIn)
      );
      const effOutDate = rec?.checkout_date || (revLooksOvernight ? nextIsoDay(workDate) : workDate);
      const isOvernight = Boolean(rec?.is_overnight || revLooksOvernight || (effOutDate && effOutDate > workDate));

      const metrics = computeDriverDayMetrics({
        workDate,
        startTime: effIn,
        endTime: effOut,
        checkoutDate: effOutDate,
        isOvernight,
        hasPunchIn: Boolean((rec?.resolved && effIn) || (revConfirmed && revIn) || punchIn || (isResolvedByStaffReview && effIn)),
        hasPunchOut: Boolean((rec?.resolved && effOut) || (revConfirmed && revOut) || punchOut || (isResolvedByStaffReview && effOut)),
        calendarMap: calMap,
        settings
      });

      const bySection = allocateDayAcrossDepartments({
        workDate,
        effIn,
        effOut,
        checkoutDate: effOutDate,
        isOvernight,
        daySchedules,
        metrics,
        settings
      });

      const row = {
        key: `${nikKey}|${workDate}`,
        work_date: workDate,
        employee_no: drv.employee_no,
        driver_name: drv.full_name,
        schedules: daySchedules,
        rawEvent: ev,
        reconciliation: rec,
        staffReview: rev,
        punchIn,
        punchOut,
        scheduleStart: schStart,
        scheduleEnd: schEnd,
        effectiveIn: effIn,
        effectiveOut: effOut,
        checkoutDate: effOutDate,
        isOvernight,
        sourceUsed: rec?.resolved ? 'abnormal_override' : (isResolvedByStaffReview ? 'staff_review' : (ev ? 'attendance_machine' : 'manual_schedule')),
        anomalyType,
        anomalyMessage,
        isResolved: Boolean(rec?.resolved || isResolvedByStaffReview),
        metrics,
        bySection
      };
      rows.push(row);
      if (anomalyType) anomalies.push(row);
    }
  }

  rows.sort((a, b) => a.work_date.localeCompare(b.work_date) || a.driver_name.localeCompare(b.driver_name));
  return { window: win, rows, anomalies };
}

export function buildDriverTimeChecksheetData({
  driver,
  periodWindow,
  driverDayRows = [],
  calendarMap = new Map(),
  settings = DEFAULT_OPS_SETTINGS
}) {
  const rowByDate = new Map(driverDayRows.map(r => [r.work_date, r]));
  const sections = normalizeOpsSettings(settings).driver.sections;

  const dayMeta = periodWindow.dates.map(dateStr => {
    const dayRule = getDriverDayRule(dateStr, calendarMap, settings);
    return {
      dateStr,
      dayNum: Number(dateStr.slice(8, 10)),
      colorMark: dayRule.colorMark, // 'yellow' | 'red' | ''
      dayKind: dayRule.dayKind
    };
  });

  const dayWindows = periodWindow.dates.map(dateStr => {
    const rec = rowByDate.get(dateStr);
    const isScheduleOnlyNoAttendance = Boolean(
      rec && !rec.punchIn && !rec.punchOut && !rec.rawEvent && !rec.isResolved && rec.sourceUsed === 'manual_schedule'
    );
    const hasAttendance = Boolean(
      rec && !isScheduleOnlyNoAttendance && rec.effectiveIn && rec.effectiveOut && Number(rec.metrics?.totalMinutes || 0) > 0
    );
    if (!hasAttendance) {
      return { dateStr, hasAttendance: false, effectiveIn: '', effectiveOut: '', startMin: null, endMin: null };
    }
    const sMin = timeToMinutes(rec.effectiveIn);
    if (sMin === null) {
      return { dateStr, hasAttendance: false, effectiveIn: '', effectiveOut: '', startMin: null, endMin: null };
    }
    const eMin = sMin + Number(rec.metrics.totalMinutes || 0);
    return {
      dateStr,
      hasAttendance: true,
      effectiveIn: String(rec.effectiveIn).slice(0, 5),
      effectiveOut: String(rec.effectiveOut).slice(0, 5),
      startMin: sMin,
      endMin: eMin
    };
  });

  const editableMask = CHECKSHEET_TIME_SLOTS.map(slot =>
    dayWindows.map(win => {
      if (!win.hasAttendance || win.startMin === null || win.endMin === null) return false;
      const ovStart = Math.max(slot.startMin, win.startMin);
      const ovEnd = Math.min(slot.endMin + 1, win.endMin);
      return ovEnd > ovStart;
    })
  );

  const timeRows = CHECKSHEET_TIME_SLOTS.map((slot, slotIdx) => {
    const secToCode = getDriverSectionToCodeMap(settings);
    const defaultCode = getDefaultDriverPlottingCode(settings);
    const defaultSec = sections[0] || 'Support';
    const cells = periodWindow.dates.map((dateStr, dayIdx) => {
      if (!editableMask[slotIdx][dayIdx]) return '';
      const rec = rowByDate.get(dateStr);
      const win = dayWindows[dayIdx];
      const ovStart = Math.max(slot.startMin, win.startMin);
      const ovEnd = Math.min(slot.endMin + 1, win.endMin);
      const segments = getScheduleBlocksRange(rec.schedules, win.startMin, win.endMin, settings);
      const sec = resolveSectionForMinute((ovStart + ovEnd) / 2, segments, rec.schedules[0]?.section || defaultSec);
      return secToCode[sec] || defaultCode;
    });
    return { ...slot, cells };
  });

  const normalRows = sections.map(sec => {
    const dailyValues = periodWindow.dates.map(dateStr => {
      const rec = rowByDate.get(dateStr);
      const val = rec?.bySection?.[sec]?.presentDays || 0;
      return val > 0 ? Math.round(val * 100) / 100 : 0;
    });
    const total = Math.round(dailyValues.reduce((a, b) => a + b, 0) * 100) / 100;
    return { section: sec, label: sec.toUpperCase(), dailyValues, total };
  });

  const overtimeRows = sections.map(sec => {
    const dailyValues = periodWindow.dates.map(dateStr => {
      const rec = rowByDate.get(dateStr);
      const val = rec?.bySection?.[sec]?.overtimeHours || 0;
      return val > 0 ? Math.round(val * 100) / 100 : 0;
    });
    const total = Math.round(dailyValues.reduce((a, b) => a + b, 0) * 100) / 100;
    return { section: sec, label: sec.toUpperCase(), dailyValues, total };
  });

  const baseDayMetrics = periodWindow.dates.map(dateStr => {
    const rec = rowByDate.get(dateStr);
    if (!rec?.metrics) return null;
    return {
      totalMinutes: Number(rec.metrics.totalMinutes || 0),
      presentDays: Number(rec.metrics.presentDays || 0),
      normalHours: Number(rec.metrics.normalHours || 0),
      overtimeHours: Number(rec.metrics.overtimeHours || 0),
      normalPay: Number(rec.metrics.normalPay || 0),
      overtimePay: Number(rec.metrics.overtimePay || 0),
      ekstraMealPay: Number(rec.metrics.ekstraMealPay || 0),
      driverMealDays: Number(rec.metrics.driverMealDays || 0),
      driverMealPay: Number(rec.metrics.driverMealPay || 0),
      dayRule: rec.metrics.dayRule || getDriverDayRule(dateStr, calendarMap, settings)
    };
  });

  return {
    driver,
    periodWindow,
    dayMeta,
    dayWindows,
    baseDayMetrics,
    editableMask,
    timeRows,
    normalRows,
    overtimeRows
  };
}

export function applyDriverChecksheetOverrides(cs, overridesByEmp = {}, settings = DEFAULT_OPS_SETTINGS) {
  if (!cs || !Array.isArray(cs.timeRows) || !Array.isArray(cs.dayMeta)) return cs;
  const cfg = normalizeOpsSettings(settings).driver;
  const codeToSection = getDriverCodeToSectionMap(settings);
  const fallbackSec = cfg.sections?.[0] || 'Support';
  const nik = String(cs.driver?.employee_no || '').trim();
  const nk = compactNik(nik);
  const empOv = (nk && overridesByEmp?.[nk]) || (nik && overridesByEmp?.[nik]) || null;

  const timeRows = cs.timeRows.map(tr => ({
    ...tr,
    cells: [...(tr.cells || [])]
  }));
  const anchorMask = timeRows.map(tr => (tr.cells || []).map(() => false));
  const normalRows = (cs.normalRows || []).map(nr => ({
    ...nr,
    dailyValues: [...(nr.dailyValues || [])]
  }));
  const overtimeRows = (cs.overtimeRows || []).map(or => ({
    ...or,
    dailyValues: [...(or.dailyValues || [])]
  }));

  let hasManualOverrides = false;
  if (empOv && typeof empOv === 'object') {
    for (let dayIdx = 0; dayIdx < cs.dayMeta.length; dayIdx++) {
      const meta = cs.dayMeta[dayIdx];
      const dateStr = meta?.dateStr || '';
      const dayOv = dateStr && empOv[dateStr] && typeof empOv[dateStr] === 'object' ? empOv[dateStr] : null;
      if (!dayOv) continue;

      let touchedDay = false;
      let activeAnchor = null;
      for (let rIdx = 0; rIdx < timeRows.length; rIdx++) {
        const slotId = timeRows[rIdx]?.id;
        const isEditable = Array.isArray(cs.editableMask?.[rIdx]) ? Boolean(cs.editableMask[rIdx][dayIdx]) : true;
        if (!isEditable) {
          if (Array.isArray(cs.editableMask?.[rIdx])) timeRows[rIdx].cells[dayIdx] = '';
          anchorMask[rIdx][dayIdx] = false;
          continue;
        }
        if (slotId && Object.prototype.hasOwnProperty.call(dayOv, slotId)) {
          const val = normalizeDriverChecksheetCode(dayOv[slotId], settings);
          activeAnchor = val;
          timeRows[rIdx].cells[dayIdx] = val;
          anchorMask[rIdx][dayIdx] = true;
          touchedDay = true;
        } else if (activeAnchor !== null) {
          timeRows[rIdx].cells[dayIdx] = activeAnchor;
          anchorMask[rIdx][dayIdx] = false;
        }
      }
      if (!touchedDay) continue;
      hasManualOverrides = true;

      const baseDay = Array.isArray(cs.baseDayMetrics) ? cs.baseDayMetrics[dayIdx] : null;
      const isSunday = meta.dayKind === 'SUNDAY' || meta.dayKind === 'SUNDAY_HOLIDAY';
      const isSaturday = new Date(`${dateStr}T00:00:00Z`).getUTCDay() === 6;
      const normalQuota = baseDay?.dayRule?.normalQuotaHours !== undefined
        ? Number(baseDay.dayRule.normalQuotaHours)
        : (isSunday ? 0 : (isSaturday ? Number(cfg.saturdayNormalHours || 5) : Number(cfg.weekdayNormalHours || 8)));

      const sections = cfg.sections || ['Support', 'Indoor', 'Outdoor', 'Radin'];
      const normalHoursBySec = {};
      const otHoursBySec = {};
      sections.forEach(sec => {
        normalHoursBySec[sec] = 0;
        otHoursBySec[sec] = 0;
      });

      let usedNormal = 0;
      let totalNormH = 0;
      let totalOtH = 0;
      for (let rIdx = 0; rIdx < timeRows.length; rIdx++) {
        const code = normalizeDriverChecksheetCode(timeRows[rIdx]?.cells?.[dayIdx], settings);
        if (!code) continue;
        const sec = codeToSection[code] || fallbackSec;
        if (!Object.prototype.hasOwnProperty.call(normalHoursBySec, sec)) {
          normalHoursBySec[sec] = 0;
          otHoursBySec[sec] = 0;
        }
        if (usedNormal < normalQuota) {
          const normSlice = Math.min(1, normalQuota - usedNormal);
          normalHoursBySec[sec] = (normalHoursBySec[sec] || 0) + normSlice;
          usedNormal += normSlice;
          totalNormH += normSlice;
          if (normSlice < 1) {
            const otSlice = 1 - normSlice;
            otHoursBySec[sec] = (otHoursBySec[sec] || 0) + otSlice;
            totalOtH += otSlice;
          }
        } else {
          otHoursBySec[sec] = (otHoursBySec[sec] || 0) + 1;
          totalOtH += 1;
        }
      }

      const totalSlots = totalNormH + totalOtH;
      const useAttendanceBase = Boolean(baseDay && baseDay.totalMinutes > 0 && totalSlots > 0);
      const dayPresentTotal = useAttendanceBase
        ? Number(baseDay.presentDays || 0)
        : (normalQuota > 0 && totalNormH > 0 ? Math.round((totalNormH / normalQuota) * 10000) / 10000 : 0);
      const dayOtTotal = useAttendanceBase
        ? Number(baseDay.overtimeHours || 0)
        : Math.round(totalOtH * 100) / 100;

      const distPresent = {};
      const distOt = {};
      sections.forEach(sec => {
        distPresent[sec] = 0;
        distOt[sec] = 0;
      });

      const activeNormSecs = sections
        .filter(sec => (normalHoursBySec[sec] || 0) > 0)
        .sort((a, b) => (normalHoursBySec[b] || 0) - (normalHoursBySec[a] || 0));
      if (activeNormSecs.length > 0 && totalNormH > 0 && dayPresentTotal > 0) {
        let remDays = dayPresentTotal;
        activeNormSecs.forEach((sec, idx) => {
          if (idx === activeNormSecs.length - 1) {
            distPresent[sec] = Math.round(remDays * 10000) / 10000;
          } else {
            const ratio = normalHoursBySec[sec] / totalNormH;
            const pDays = Math.round(dayPresentTotal * ratio * 10000) / 10000;
            distPresent[sec] = pDays;
            remDays -= pDays;
          }
        });
      }

      const activeOtSecs = sections
        .filter(sec => (otHoursBySec[sec] || 0) > 0)
        .sort((a, b) => (otHoursBySec[b] || 0) - (otHoursBySec[a] || 0));
      if (activeOtSecs.length > 0 && totalOtH > 0 && dayOtTotal > 0) {
        const otAlloc = allocateOvertimeHoursAcrossSections(
          dayOtTotal,
          activeOtSecs.map(sec => ({ section: sec, weight: otHoursBySec[sec] || 0 })),
          settings
        );
        activeOtSecs.forEach(sec => {
          distOt[sec] = Number(otAlloc[sec] || 0);
        });
      } else if (dayOtTotal > 0) {
        const targetSec = activeNormSecs[0] || fallbackSec;
        distOt[targetSec] = dayOtTotal;
      }

      normalRows.forEach(nr => {
        const val = distPresent[nr.section] || 0;
        nr.dailyValues[dayIdx] = val > 0 ? Math.round(val * 100) / 100 : 0;
      });
      overtimeRows.forEach(or => {
        const val = distOt[or.section] || 0;
        or.dailyValues[dayIdx] = val > 0 ? Math.round(val * 100) / 100 : 0;
      });
    }
  }

  normalRows.forEach(nr => {
    nr.total = Math.round((nr.dailyValues || []).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100;
  });
  overtimeRows.forEach(or => {
    or.total = Math.round((or.dailyValues || []).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100;
  });

  return {
    ...cs,
    dayWindows: cs.dayWindows,
    editableMask: cs.editableMask,
    anchorMask,
    timeRows,
    normalRows,
    overtimeRows,
    hasManualOverrides
  };
}

function buildEmptySectionMap(sections = [], settings = DEFAULT_OPS_SETTINGS) {
  const secToCode = getDriverSectionToCodeMap(settings);
  const map = {};
  sections.forEach(sec => {
    map[sec] = {
      section: sec,
      code: secToCode[sec] || String(sec || '').charAt(0).toUpperCase(),
      normalMinutes: 0,
      overtimeMinutes: 0,
      presentDays: 0,
      normalHours: 0,
      overtimeHours: 0,
      normalPay: 0,
      overtimePay: 0,
      ekstraMealPay: 0
    };
  });
  return map;
}

function applyChecksheetAllocationToDay({
  workDate,
  rawCs,
  mergedCs,
  dayIdx,
  dayRule,
  existingDay,
  cfg,
  settings,
  calMap
}) {
  const sections = cfg.sections || ['Support', 'Indoor', 'Outdoor', 'Radin'];
  const codeToSection = getDriverCodeToSectionMap(settings);
  const fallbackSec = sections[0] || 'Support';
  const normalQuota = dayRule.dayKind === 'SUNDAY' || dayRule.dayKind === 'SUNDAY_HOLIDAY'
    ? 0
    : (new Date(`${workDate}T00:00:00Z`).getUTCDay() === 6
      ? Number(cfg.saturdayNormalHours || 5)
      : Number(cfg.weekdayNormalHours || 8));

  const normalHoursBySec = {};
  const otHoursBySec = {};
  sections.forEach(sec => {
    normalHoursBySec[sec] = 0;
    otHoursBySec[sec] = 0;
  });

  let usedNormal = 0;
  let totalNormH = 0;
  let totalOtH = 0;
  for (let rIdx = 0; rIdx < (mergedCs.timeRows || []).length; rIdx++) {
    const code = normalizeDriverChecksheetCode(mergedCs.timeRows[rIdx]?.cells?.[dayIdx], settings);
    if (!code) continue;
    const sec = codeToSection[code] || fallbackSec;
    if (!Object.prototype.hasOwnProperty.call(normalHoursBySec, sec)) {
      normalHoursBySec[sec] = 0;
      otHoursBySec[sec] = 0;
    }
    if (usedNormal < normalQuota) {
      const normSlice = Math.min(1, normalQuota - usedNormal);
      normalHoursBySec[sec] += normSlice;
      usedNormal += normSlice;
      totalNormH += normSlice;
      if (normSlice < 1) {
        const otSlice = 1 - normSlice;
        otHoursBySec[sec] += otSlice;
        totalOtH += otSlice;
      }
    } else {
      otHoursBySec[sec] += 1;
      totalOtH += 1;
    }
  }

  const totalSlots = totalNormH + totalOtH;
  const fallbackMeal = existingDay?.metrics
    ? { days: existingDay.metrics.driverMealDays || 0, amount: existingDay.metrics.driverMealPay || 0 }
    : (totalSlots > 0
      ? computeDriverDayMealAllowance({ workDate, dayRule, punchIn: '07:00', punchOut: '17:00', calendarMap: calMap, settings })
      : { days: 0, amount: 0 });

  let nextMetrics;
  const bySection = buildEmptySectionMap(sections, settings);

  if (totalSlots <= 0) {
    nextMetrics = {
      dayRule,
      totalMinutes: 0,
      totalHoursExact: 0,
      normalHours: 0,
      presentDays: 0,
      rawOvertimeHours: 0,
      breakDeductionHours: 0,
      overtimeHours: 0,
      normalPay: 0,
      overtimePay: 0,
      ekstraMealPay: 0,
      driverMealDays: fallbackMeal.days,
      driverMealPay: fallbackMeal.amount,
      auditSteps: ['Alokasi Time Checksheet dikosongkan manual oleh HR.']
    };
    return { metrics: nextMetrics, bySection, totalSlots: 0 };
  }

  const preserveExistingTotals = Boolean(existingDay && existingDay.metrics.totalMinutes > 0 && totalSlots > 0);
  if (preserveExistingTotals) {
    nextMetrics = {
      ...existingDay.metrics,
      auditSteps: [...(existingDay.metrics.auditSteps || []), 'Alokasi departemen disesuaikan manual dari Time Checksheet.']
    };
  } else {
    const presentDays = normalQuota > 0 ? Math.round((totalNormH / normalQuota) * 10000) / 10000 : 0;
    const normalHours = Math.round(totalNormH * 100) / 100;
    const overtimeHours = Math.round(totalOtH * 100) / 100;
    const normalPay = Math.round(presentDays * cfg.defaultDailyWage);
    const overtimePay = lookupOvertimeTariff(overtimeHours, dayRule.isHolidayTariff, settings);
    const ekstraMealPay = cfg.driverEkstraMealEnabled === true ? calculateEkstraMeal(overtimeHours, settings) : 0;
    nextMetrics = {
      dayRule,
      totalMinutes: Math.round(totalSlots * 60),
      totalHoursExact: totalSlots,
      normalHours,
      presentDays,
      rawOvertimeHours: overtimeHours,
      breakDeductionHours: 0,
      overtimeHours,
      normalPay,
      overtimePay,
      ekstraMealPay,
      driverMealDays: fallbackMeal.days,
      driverMealPay: fallbackMeal.amount,
      auditSteps: [`Alokasi dihitung ulang dari Time Checksheet manual (${totalNormH}j normal, ${totalOtH}j lembur).`]
    };
  }

  sections.forEach(sec => {
    bySection[sec].normalMinutes = Math.round((normalHoursBySec[sec] || 0) * 60);
    bySection[sec].overtimeMinutes = Math.round((otHoursBySec[sec] || 0) * 60);
  });

  // Distribute presentDays & normalPay proportionally across overridden normal slots
  const activeNormSecs = sections
    .filter(sec => (normalHoursBySec[sec] || 0) > 0)
    .sort((a, b) => (normalHoursBySec[b] || 0) - (normalHoursBySec[a] || 0));
  if (activeNormSecs.length > 0 && totalNormH > 0) {
    let remDays = nextMetrics.presentDays;
    let remNormalPay = nextMetrics.normalPay;
    let remNormalHours = nextMetrics.normalHours;
    activeNormSecs.forEach((sec, idx) => {
      if (idx === activeNormSecs.length - 1) {
        bySection[sec].presentDays = Math.round(remDays * 10000) / 10000;
        bySection[sec].normalPay = Math.round(remNormalPay);
        bySection[sec].normalHours = Math.round(remNormalHours * 100) / 100;
      } else {
        const ratio = normalHoursBySec[sec] / totalNormH;
        const pDays = Math.round(nextMetrics.presentDays * ratio * 10000) / 10000;
        const nPay = Math.round(nextMetrics.normalPay * ratio);
        const nHrs = Math.round(nextMetrics.normalHours * ratio * 100) / 100;
        bySection[sec].presentDays = pDays;
        bySection[sec].normalPay = nPay;
        bySection[sec].normalHours = nHrs;
        remDays -= pDays;
        remNormalPay -= nPay;
        remNormalHours -= nHrs;
      }
    });
  }

  // Distribute overtimeHours, overtimePay & ekstraMealPay across overridden OT slots
  const activeOtSecs = sections
    .filter(sec => (otHoursBySec[sec] || 0) > 0)
    .sort((a, b) => (otHoursBySec[b] || 0) - (otHoursBySec[a] || 0));
  let remEkstraMealPay = Math.round(nextMetrics.ekstraMealPay || 0);
  if (activeOtSecs.length > 0 && totalOtH > 0) {
    const otAlloc = allocateOvertimeHoursAcrossSections(
      nextMetrics.overtimeHours,
      activeOtSecs.map(sec => ({ section: sec, weight: otHoursBySec[sec] || 0 })),
      settings
    );
    activeOtSecs.forEach(sec => {
      bySection[sec].overtimeHours = Number(otAlloc[sec] || 0);
    });
    const totalAllocatedOt = activeOtSecs.reduce((acc, sec) => acc + bySection[sec].overtimeHours, 0);
    const paySecs = totalAllocatedOt > 0
      ? activeOtSecs.filter(sec => bySection[sec].overtimeHours > 0)
      : activeOtSecs;
    const payDenom = totalAllocatedOt > 0 ? totalAllocatedOt : totalOtH;
    let remOtPay = nextMetrics.overtimePay;
    paySecs.forEach((sec, idx) => {
      if (idx === paySecs.length - 1) {
        bySection[sec].overtimePay = Math.round(remOtPay);
        bySection[sec].ekstraMealPay = Math.round(remEkstraMealPay);
      } else {
        const w = totalAllocatedOt > 0 ? bySection[sec].overtimeHours : otHoursBySec[sec];
        const ratio = payDenom > 0 ? w / payDenom : 0;
        const oPay = Math.round(nextMetrics.overtimePay * ratio);
        const ePay = Math.round((nextMetrics.ekstraMealPay || 0) * ratio);
        bySection[sec].overtimePay = oPay;
        bySection[sec].ekstraMealPay = ePay;
        remOtPay -= oPay;
        remEkstraMealPay -= ePay;
      }
    });
  } else if (nextMetrics.overtimeHours > 0 || nextMetrics.overtimePay > 0 || remEkstraMealPay > 0) {
    const fallbackSec = activeNormSecs[0] || sections[0] || 'Support';
    if (bySection[fallbackSec]) {
      bySection[fallbackSec].overtimeHours = nextMetrics.overtimeHours;
      bySection[fallbackSec].overtimePay = nextMetrics.overtimePay;
      bySection[fallbackSec].ekstraMealPay = remEkstraMealPay;
    }
  }

  return { metrics: nextMetrics, bySection, totalSlots };
}

export function calculateDriverPayrollPeriod({
  monthKey = '2026-11',
  halfPeriod = 'P1',
  customStartDate = '',
  customEndDate = '',
  drivers = [],
  schedules = [],
  rawEvents = [],
  reconciliations = [],
  staffReviews = [],
  adjustmentsByPeriod = {},
  checksheetOverrides = {},
  calendarDays = [],
  settings = DEFAULT_OPS_SETTINGS
}) {
  const cfg = normalizeOpsSettings(settings).driver;
  if (!cfg.payrollRulesConfirmed) {
    throw new Error('Aturan tarif gaji & lembur driver belum dikonfirmasi di System Settings.');
  }

  const calMap = new Map((calendarDays || []).map(c => [c.cal_date, c]));
  const reconciliation = reconcileDriverSchedulesAndAttendance({
    monthKey,
    halfPeriod,
    customStartDate,
    customEndDate,
    drivers,
    schedules,
    rawEvents,
    reconciliations,
    staffReviews,
    calendarDays,
    settings
  });

  const win = reconciliation.window;
  const periodAdj = adjustmentsByPeriod?.[win.periodKey] || adjustmentsByPeriod || {};
  const isPeriod2 = isDriverPeriodBpjsDefaultActive(win);
  const defaultBpjs = cfg.bpjsPeriodRule === 'always' || (cfg.bpjsPeriodRule === 'period2_only' && isPeriod2)
    ? cfg.bpjsDefaultAmount
    : 0;

  const rowsByNik = new Map();
  reconciliation.rows.forEach(r => {
    const k = compactNik(r.employee_no);
    const arr = rowsByNik.get(k) || [];
    arr.push(r);
    rowsByNik.set(k, arr);
  });

  const hasAnyChecksheetOv = checksheetOverrides && typeof checksheetOverrides === 'object' && Object.keys(checksheetOverrides).length > 0;
  const summaryRows = [];
  const deptTables = {};
  cfg.sections.forEach(sec => { deptTables[sec] = []; });
  const checksheets = [];

  for (const drv of drivers) {
    const nikKey = compactNik(drv.employee_no);
    const drvDays = rowsByNik.get(nikKey) || [];
    const empOv = hasAnyChecksheetOv
      ? ((nikKey && checksheetOverrides[nikKey]) || (drv.employee_no && checksheetOverrides[drv.employee_no]) || null)
      : null;

    const rawCs = buildDriverTimeChecksheetData({
      driver: drv,
      periodWindow: win,
      driverDayRows: drvDays,
      calendarMap: calMap,
      settings
    });
    const mergedCs = hasAnyChecksheetOv
      ? applyDriverChecksheetOverrides(rawCs, checksheetOverrides, settings)
      : applyDriverChecksheetOverrides(rawCs, {}, settings);
    mergedCs._raw = rawCs;

    if (empOv && typeof empOv === 'object' && mergedCs.hasManualOverrides) {
      const drvDayByDate = new Map(drvDays.map(d => [d.work_date, d]));
      for (let dayIdx = 0; dayIdx < mergedCs.dayMeta.length; dayIdx++) {
        const meta = mergedCs.dayMeta[dayIdx];
        const dateStr = meta?.dateStr || '';
        const dayOv = dateStr && empOv[dateStr] && typeof empOv[dateStr] === 'object' ? empOv[dateStr] : null;
        if (!dayOv) continue;
        const dayWin = mergedCs.dayWindows?.[dayIdx] || null;
        if (!dayWin?.hasAttendance) continue;
        const existingDay = drvDayByDate.get(dateStr) || null;
        if (!existingDay) continue;
        const touchedDay = (mergedCs.timeRows || []).some((tr, rIdx) => {
          const isEditable = Array.isArray(mergedCs.editableMask?.[rIdx]) ? Boolean(mergedCs.editableMask[rIdx][dayIdx]) : false;
          return isEditable && tr?.id && Object.prototype.hasOwnProperty.call(dayOv, tr.id);
        });
        if (!touchedDay) continue;

        const dayRule = getDriverDayRule(dateStr, calMap, settings);
        const applied = applyChecksheetAllocationToDay({
          workDate: dateStr,
          rawCs,
          mergedCs,
          dayIdx,
          dayRule,
          existingDay,
          cfg,
          settings,
          calMap
        });

        existingDay.metrics = applied.metrics;
        existingDay.bySection = applied.bySection;
        existingDay.hasChecksheetOverride = true;

        // Keep checksheet summary rows aligned with exact allocated cost days/OT
        mergedCs.normalRows.forEach(nr => {
          const val = applied.bySection[nr.section]?.presentDays || 0;
          nr.dailyValues[dayIdx] = val > 0 ? Math.round(val * 100) / 100 : 0;
        });
        mergedCs.overtimeRows.forEach(or => {
          const val = applied.bySection[or.section]?.overtimeHours || 0;
          or.dailyValues[dayIdx] = val > 0 ? Math.round(val * 100) / 100 : 0;
        });
      }

      mergedCs.normalRows.forEach(nr => {
        nr.total = Math.round((nr.dailyValues || []).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100;
      });
      mergedCs.overtimeRows.forEach(or => {
        or.total = Math.round((or.dailyValues || []).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100;
      });
      drvDays.sort((a, b) => a.work_date.localeCompare(b.work_date));
    }

    const adj = periodAdj[drv.employee_no] || periodAdj[nikKey] || {};

    let totalPresentDays = 0;
    let totalNormalHours = 0;
    let totalOvertimeHours = 0;
    let totalNormalPay = 0;
    let totalOvertimePay = 0;
    let totalEkstraMealPay = 0;
    let totalDriverMealDays = 0;
    let totalDriverMealPay = 0;

    const deptAgg = {};
    cfg.sections.forEach(sec => {
      deptAgg[sec] = { presentDays: 0, normalHours: 0, overtimeHours: 0, normalPay: 0, overtimePay: 0, ekstraMealPay: 0 };
    });

    for (const day of drvDays) {
      totalPresentDays += day.metrics.presentDays;
      totalNormalHours += day.metrics.normalHours;
      totalOvertimeHours += day.metrics.overtimeHours;
      totalNormalPay += day.metrics.normalPay;
      totalOvertimePay += day.metrics.overtimePay;
      totalEkstraMealPay += day.metrics.ekstraMealPay || 0;
      totalDriverMealDays += day.metrics.driverMealDays || 0;
      totalDriverMealPay += day.metrics.driverMealPay || 0;

      for (const sec of cfg.sections) {
        const s = day.bySection[sec];
        if (!s) continue;
        deptAgg[sec].presentDays += s.presentDays;
        deptAgg[sec].normalHours += s.normalHours;
        deptAgg[sec].overtimeHours += s.overtimeHours;
        deptAgg[sec].normalPay += s.normalPay;
        deptAgg[sec].overtimePay += s.overtimePay;
        deptAgg[sec].ekstraMealPay += s.ekstraMealPay || 0;
      }
    }

    // Prior shortfall can be entered per-department or as summary override
    const deptShortfalls = {};
    let totalShortfall = 0;
    if (adj.bySection && typeof adj.bySection === 'object') {
      cfg.sections.forEach(sec => {
        const val = Math.round(Number(adj.bySection[sec] || 0));
        deptShortfalls[sec] = val;
        totalShortfall += val;
      });
    } else {
      totalShortfall = Math.round(Number(adj.priorShortfall || 0));
      // Attribute summary shortfall to primary active section or Support
      const activeSec = cfg.sections.find(sec => deptAgg[sec].presentDays > 0 || deptAgg[sec].overtimeHours > 0) || cfg.sections[0] || 'Support';
      cfg.sections.forEach(sec => {
        deptShortfalls[sec] = sec === activeSec ? totalShortfall : 0;
      });
    }

    const bpjsAmount = adj.bpjsOverride !== undefined && adj.bpjsOverride !== null && adj.bpjsOverride !== ''
      ? Math.round(Number(adj.bpjsOverride || 0))
      : defaultBpjs;

    const roundedPresentDays = Math.round(totalPresentDays * 100) / 100;
    const roundedNormalHours = Math.round(totalNormalHours * 100) / 100;
    const roundedOtHours = Math.round(totalOvertimeHours * 100) / 100;
    const roundedNormalPay = Math.round(totalNormalPay);
    const roundedOtPay = Math.round(totalOvertimePay);
    // Uang Makan & Ekstra Meal dihitung di Meal Allowance, bukan di Driver Cost Summary
    const grossPay = roundedNormalPay + roundedOtPay + totalShortfall;
    const netPay = grossPay - bpjsAmount;

    summaryRows.push({
      employee_no: drv.employee_no,
      driver_name: drv.full_name,
      monthlyWage: cfg.defaultMonthlyWage,
      presentDays: roundedPresentDays,
      normalHours: roundedNormalHours,
      overtimeHours: roundedOtHours,
      normalPay: roundedNormalPay,
      overtimePay: roundedOtPay,
      ekstraMealPay: 0,
      driverMealDays: 0,
      driverMealPay: 0,
      priorShortfall: totalShortfall,
      grossPay,
      bpjsDeduction: bpjsAmount,
      netPay,
      days: drvDays
    });

    cfg.sections.forEach(sec => {
      const da = deptAgg[sec];
      const sf = deptShortfalls[sec] || 0;
      const dDays = Math.round(da.presentDays * 100) / 100;
      const dNormH = Math.round(da.normalHours * 100) / 100;
      const dOtH = Math.round(da.overtimeHours * 100) / 100;
      const dNormP = Math.round(da.normalPay);
      const dOtP = Math.round(da.overtimePay);
      const dGross = dNormP + dOtP + sf;
      if (dDays > 0 || dOtH > 0 || sf > 0 || dGross > 0) {
        deptTables[sec].push({
          employee_no: drv.employee_no,
          driver_name: drv.full_name,
          monthlyWage: cfg.defaultMonthlyWage,
          presentDays: dDays,
          normalHours: dNormH,
          overtimeHours: dOtH,
          normalPay: dNormP,
          overtimePay: dOtP,
          ekstraMealPay: 0,
          priorShortfall: sf,
          grossPay: dGross
        });
      }
    });

    checksheets.push(mergedCs);
  }

  reconciliation.rows.sort((a, b) => a.work_date.localeCompare(b.work_date) || a.driver_name.localeCompare(b.driver_name));

  const sumSummary = rows => rows.reduce((acc, r) => {
    acc.presentDays = Math.round((acc.presentDays + r.presentDays) * 100) / 100;
    acc.normalHours = Math.round((acc.normalHours + r.normalHours) * 100) / 100;
    acc.overtimeHours = Math.round((acc.overtimeHours + r.overtimeHours) * 100) / 100;
    acc.normalPay += r.normalPay;
    acc.overtimePay += r.overtimePay;
    acc.ekstraMealPay += r.ekstraMealPay || 0;
    acc.driverMealDays += r.driverMealDays || 0;
    acc.driverMealPay += r.driverMealPay || 0;
    acc.priorShortfall += r.priorShortfall;
    acc.grossPay += r.grossPay;
    acc.bpjsDeduction += r.bpjsDeduction || 0;
    acc.netPay += r.netPay ?? r.grossPay;
    return acc;
  }, { presentDays: 0, normalHours: 0, overtimeHours: 0, normalPay: 0, overtimePay: 0, ekstraMealPay: 0, driverMealDays: 0, driverMealPay: 0, priorShortfall: 0, grossPay: 0, bpjsDeduction: 0, netPay: 0 });

  const summaryTotals = sumSummary(summaryRows);
  const deptTotals = {};
  cfg.sections.forEach(sec => {
    deptTotals[sec] = sumSummary(deptTables[sec]);
  });

  return {
    window: win,
    reconciliation,
    summaryRows,
    summaryTotals,
    deptTables,
    deptTotals,
    checksheets
  };
}

// Backward-compatible legacy helpers kept so older tests/imports don't crash
export function generateDriverChecksheetGrid(schedules = [], startHour = 6, endHour = 22) {
  const hours = [];
  for (let h = startHour; h <= endHour; h++) hours.push(h);
  const rows = schedules.map(s => {
    const startMin = timeToMinutes(s.start_time) ?? 420;
    const endMin = timeToMinutes(s.end_time) ?? 900;
    const normalEndMin = startMin + ((Number(s.normal_hours) || 0) * 60);
    const cells = hours.map(h => {
      const slotMid = h * 60 + 30;
      if (slotMid < startMin || slotMid > endMin) return 'O';
      if (s.is_holiday || slotMid > normalEndMin) return 'L';
      if (h === 12) return 'I';
      return s.ritase_flag ? 'R' : 'S';
    });
    return { ...s, cells };
  });
  return { hours, rows };
}

const ONES_ID = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
function terbilangCore(n) {
  if (n < 12) return ONES_ID[n];
  if (n < 20) return `${terbilangCore(n - 10)} Belas`;
  if (n < 100) return `${terbilangCore(Math.floor(n / 10))} Puluh${n % 10 ? ` ${terbilangCore(n % 10)}` : ''}`;
  if (n < 200) return `Seratus${n % 100 ? ` ${terbilangCore(n % 100)}` : ''}`;
  if (n < 1000) return `${terbilangCore(Math.floor(n / 100))} Ratus${n % 100 ? ` ${terbilangCore(n % 100)}` : ''}`;
  if (n < 2000) return `Seribu${n % 1000 ? ` ${terbilangCore(n % 1000)}` : ''}`;
  if (n < 1000000) return `${terbilangCore(Math.floor(n / 1000))} Ribu${n % 1000 ? ` ${terbilangCore(n % 1000)}` : ''}`;
  if (n < 1000000000) return `${terbilangCore(Math.floor(n / 1000000))} Juta${n % 1000000 ? ` ${terbilangCore(n % 1000000)}` : ''}`;
  if (n < 1000000000000) return `${terbilangCore(Math.floor(n / 1000000000))} Miliar${n % 1000000000 ? ` ${terbilangCore(n % 1000000000)}` : ''}`;
  return String(n);
}

export function terbilangRupiah(amount) {
  const val = Math.round(Number(amount) || 0);
  if (val <= 0) return 'Nol Rupiah';
  return `${terbilangCore(val).replace(/\s+/g, ' ').trim()} Rupiah`;
}

// ============================================================================
// Driver Manual Schedule Spreadsheet Import & Driver Reference Catalog
// ============================================================================
export const DRIVER_SCHEDULE_IMPORT_HEADERS = [
  'Tanggal',
  'NIK',
  'Nama_Driver',
  'Departemen',
  'Jam_Mulai',
  'Jam_Selesai',
  'Sampai_Pulang',
  'Kegiatan',
  'No_Polisi',
  'Catatan'
];

export const DRIVER_REF_HEADERS = [
  'NIK',
  'Nama_Driver',
  'Jabatan',
  'Home_Base',
  'Departemen_Valid'
];

export const DRIVER_SCHEDULE_IMPORT_SAMPLE_ROWS = [
  {
    Tanggal: '2026-11-16',
    NIK: 'PR 190603',
    Nama_Driver: 'M. MUQORROBIN',
    Departemen: 'Support',
    Jam_Mulai: '07:00',
    Jam_Selesai: '12:00',
    Sampai_Pulang: 'TIDAK',
    Kegiatan: 'Antar Direksi ke Surabaya',
    No_Polisi: 'N 1234 AB',
    Catatan: 'Sesi pagi'
  },
  {
    Tanggal: '2026-11-16',
    NIK: 'PR 190603',
    Nama_Driver: 'M. MUQORROBIN',
    Departemen: 'Radin',
    Jam_Mulai: '13:00',
    Jam_Selesai: '',
    Sampai_Pulang: 'YA',
    Kegiatan: 'Kirim Dokumen ReHolz',
    No_Polisi: 'N 1234 AB',
    Catatan: 'Lanjut sampai pulang'
  }
];

function readScheduleCell(row, aliases = []) {
  if (!row || typeof row !== 'object') return '';
  for (const a of aliases) {
    if (a in row && row[a] !== undefined && row[a] !== null) return row[a];
  }
  const normAliases = aliases.map(a => a.toLowerCase().replace(/[^a-z0-9]/g, ''));
  for (const k of Object.keys(row)) {
    const nk = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normAliases.includes(nk) && row[k] !== undefined && row[k] !== null) return row[k];
  }
  return '';
}

function normalizeImportTimeHHMM(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const frac = ((raw % 1) + 1) % 1;
    const totalMin = Math.round(frac * 1440) % 1440;
    return `${pad2(Math.floor(totalMin / 60))}:${pad2(totalMin % 60)}`;
  }
  const str = String(raw).trim().replace(/\./g, ':');
  const m = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return '';
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${pad2(hh)}:${pad2(mm)}`;
}

function normalizeDriverSectionName(raw, allowedSections = ['Support', 'Indoor', 'Outdoor', 'Radin']) {
  const clean = String(raw || '').trim();
  if (!clean) return allowedSections[0] || 'Support';
  const low = clean.toLowerCase();
  const exact = allowedSections.find(s => s.toLowerCase() === low);
  if (exact) return exact;
  if (low.includes('radin') || low.includes('reholz')) return 'Radin';
  if (low.includes('indoor')) return 'Indoor';
  if (low.includes('outdoor')) return 'Outdoor';
  if (low.includes('support')) return 'Support';
  return clean;
}

export function buildDriverReferenceRows(employees = [], settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const drivers = getEligibleDrivers(employees, settings);
  const validDepts = (cfg.sections || ['Support', 'Indoor', 'Outdoor', 'Radin']).join(' / ');
  return drivers.map(d => ({
    NIK: d.employee_no || '',
    Nama_Driver: d.full_name || '',
    Jabatan: d.position || 'SOPIR',
    Home_Base: d.home_base || 'PASURUAN',
    Departemen_Valid: validDepts
  }));
}

export function parseDriverScheduleImportRows(rawRows = [], employees = [], settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).driver;
  const allowedSections = Array.isArray(cfg.sections) && cfg.sections.length
    ? cfg.sections
    : ['Support', 'Indoor', 'Outdoor', 'Radin'];

  const allEmps = Array.isArray(employees) ? employees : [];
  const empByNik = new Map();
  const empBySuffix = new Map();
  const empByName = new Map();
  for (const e of allEmps) {
    const ck = compactNik(e.employee_no || '');
    if (ck) {
      empByNik.set(ck, e);
      const suffix = ck.replace(/^[A-Z]+/, '');
      if (suffix && !empBySuffix.has(suffix)) empBySuffix.set(suffix, e);
    }
    const nk = normKey(e.full_name || '');
    if (nk && !empByName.has(nk)) empByName.set(nk, e);
  }

  const errors = [];
  const warnings = [];
  const grouped = new Map();
  let activityCount = 0;

  (Array.isArray(rawRows) ? rawRows : []).forEach((rawRow, idx) => {
    const rowNo = idx + 2;
    const rawDate = readScheduleCell(rawRow, ['Tanggal', 'Date', 'work_date']);
    const rawNik = String(readScheduleCell(rawRow, ['NIK', 'employee_no', 'No_Karyawan'])).trim();
    const rawName = String(readScheduleCell(rawRow, ['Nama_Driver', 'Nama', 'Driver', 'driver_name', 'full_name'])).trim();
    const rawSection = String(readScheduleCell(rawRow, ['Departemen', 'Department', 'Section', 'Bagian'])).trim();
    const rawStart = readScheduleCell(rawRow, ['Jam_Mulai', 'Mulai', 'Start_Time', 'start_time']);
    const rawEnd = readScheduleCell(rawRow, ['Jam_Selesai', 'Selesai', 'End_Time', 'end_time']);
    const rawUntilHome = String(readScheduleCell(rawRow, ['Sampai_Pulang', 'Pulang', 'Until_Home', 'is_until_home'])).trim();
    const activity = String(readScheduleCell(rawRow, ['Kegiatan', 'Activity', 'Tujuan', 'Destination'])).trim();
    const vehicleNo = String(readScheduleCell(rawRow, ['No_Polisi', 'Nopol', 'Vehicle_No', 'vehicle_no'])).trim();
    const notes = String(readScheduleCell(rawRow, ['Catatan', 'Notes', 'Keterangan'])).trim();

    if (!rawDate && !rawNik && !rawName && !activity) return;

    const workDate = parseExcelOrTextDate(rawDate);
    if (!workDate) {
      errors.push(`Baris ${rowNo}: format Tanggal "${rawDate}" tidak valid (gunakan YYYY-MM-DD atau DD/MM/YYYY).`);
      return;
    }

    const startTime = normalizeImportTimeHHMM(rawStart);
    if (!startTime) {
      errors.push(`Baris ${rowNo}: Jam_Mulai "${rawStart}" tidak valid (gunakan format HH:MM, misal 07:00).`);
      return;
    }

    const endTextUp = String(rawEnd ?? '').trim().toUpperCase();
    const untilUp = rawUntilHome.toUpperCase();
    const isUntilHome = ['YA', 'YES', 'TRUE', '1', 'PULANG', 'SELESAI'].includes(untilUp) || endTextUp === 'PULANG' || !String(rawEnd ?? '').trim();
    const endTime = isUntilHome ? '' : normalizeImportTimeHHMM(rawEnd);
    if (!isUntilHome && !endTime) {
      errors.push(`Baris ${rowNo}: Jam_Selesai "${rawEnd}" tidak valid (atau isi Sampai_Pulang = YA).`);
      return;
    }

    const nikComp = compactNik(rawNik);
    const nikSuffix = nikComp.replace(/^[A-Z]+/, '');
    const matchedEmp =
      (nikComp && empByNik.get(nikComp)) ||
      (nikSuffix && empBySuffix.get(nikSuffix)) ||
      (rawName && empByName.get(normKey(rawName))) ||
      null;

    const finalNik = matchedEmp?.employee_no || rawNik;
    const finalName = matchedEmp?.full_name || rawName || finalNik;
    if (!finalNik && !finalName) {
      errors.push(`Baris ${rowNo}: NIK atau Nama_Driver wajib diisi.`);
      return;
    }
    if (!matchedEmp) {
      warnings.push(`Baris ${rowNo}: Driver "${finalName || finalNik}" tidak cocok persis dengan direktori karyawan.`);
    }

    const section = normalizeDriverSectionName(rawSection, allowedSections);
    const groupKey = `${workDate}|${compactNik(finalNik) || normKey(finalName)}|${section}`;

    if (!grouped.has(groupKey)) {
      grouped.set(groupKey, {
        id: `ds-imp-${workDate.replace(/-/g, '')}-${compactNik(finalNik || finalName).replace(/[^A-Z0-9]/g, '') || idx}-${section.toLowerCase()}`,
        work_date: workDate,
        employee_no: finalNik,
        driver_name: finalName,
        section,
        activities: [],
        vehicle_no: vehicleNo,
        notes
      });
    }

    const entry = grouped.get(groupKey);
    entry.activities.push({
      start_time: startTime,
      end_time: isUntilHome ? '' : endTime,
      is_until_home: isUntilHome,
      activity: activity || notes || 'Operasional Driver'
    });
    if (vehicleNo && !entry.vehicle_no) entry.vehicle_no = vehicleNo;
    if (notes && !entry.notes) entry.notes = notes;
    activityCount++;
  });

  const rows = [...grouped.values()].map(item => {
    item.activities.sort((a, b) => a.start_time.localeCompare(b.start_time));
    const first = item.activities[0];
    const last = item.activities[item.activities.length - 1];
    return {
      ...item,
      start_time: first?.start_time || '07:00',
      end_time: last?.is_until_home ? '' : (last?.end_time || ''),
      destination: item.activities.map(a => a.activity).filter(Boolean).join(' + ')
    };
  }).sort((a, b) => (b.work_date || '').localeCompare(a.work_date || '') || (a.driver_name || '').localeCompare(b.driver_name || ''));

  const validation = validateDriverSchedules(rows, allEmps, settings);
  return {
    rows,
    activityCount,
    errors,
    warnings,
    conflicts: validation.conflicts
  };
}
