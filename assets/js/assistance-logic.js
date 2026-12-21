// Pure business logic for Attendance Suite -> Employee Asistance (unit-tested via node:test)

export const ASSISTANCE_FOLLOW_UP_TYPES = [
  'Engagement',
  'Teguran Lisan',
  'SP1',
  'SP2',
  'SP3'
];

export const ASSISTANCE_ALERT_RULES = {
  S: {
    code: 'S',
    label: 'Sakit >= 3 Hari',
    minDays: 3
  },
  A: {
    code: 'A',
    label: 'Mangkir (A) >= 1 Hari',
    minDays: 1
  }
};

function normNikToken(raw = '') {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function normIsoDateToken(raw = '') {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return '';
}

export function normalizeFollowUpType(raw = '', noteHint = '') {
  const clean = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return 'Engagement';
  if (clean === 'engagement') return 'Engagement';
  if (clean === 'teguran lisan' || clean === 'teguran' || clean === 't. lisan' || clean === 't.lisan') return 'Teguran Lisan';
  if (/^sp\s*1\b/.test(clean) || clean === 'surat peringatan 1') return 'SP1';
  if (/^sp\s*2\b/.test(clean) || clean === 'surat peringatan 2') return 'SP2';
  if (/^sp\s*3\b/.test(clean) || clean === 'surat peringatan 3') return 'SP3';
  if (clean === 'surat peringatan' || clean === 'sp') {
    const hint = String(noteHint || '').trim().toLowerCase();
    if (/\bsp\s*3\b/.test(hint)) return 'SP3';
    if (/\bsp\s*2\b/.test(hint)) return 'SP2';
    return 'SP1';
  }
  const matched = ASSISTANCE_FOLLOW_UP_TYPES.find(t => t.toLowerCase() === clean);
  return matched || 'Engagement';
}

export function normalizeFollowUpList(raw = [], legacyFeedback = null) {
  let list = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const normalized = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const typeRaw = String(item.type || item.jenis || '').trim();
    const dateRaw = normIsoDateToken(item.date || item.tanggal || '');
    const noteRaw = String(item.note || item.catatan || '').trim();
    const feedbackRaw = String(item.feedback ?? item.feed_back ?? '').trim();
    const feedbackDateRaw = normIsoDateToken(item.feedback_date || item.feedbackDate || '');
    if (!typeRaw && !dateRaw && !noteRaw && !feedbackRaw && !feedbackDateRaw) continue;
    normalized.push({
      type: normalizeFollowUpType(typeRaw, noteRaw),
      date: dateRaw,
      note: noteRaw,
      feedback: feedbackRaw,
      feedback_date: feedbackDateRaw
    });
  }
  if (legacyFeedback && normalized.length) {
    const hasPerItemFeedback = normalized.some(f => f.feedback || f.feedback_date);
    const lFb = String(legacyFeedback.feedback || '').trim();
    const lDt = normIsoDateToken(legacyFeedback.feedback_date || '');
    if (!hasPerItemFeedback && (lFb || lDt)) {
      const targetIdx = normalized.length - 1;
      normalized[targetIdx] = {
        ...normalized[targetIdx],
        feedback: lFb,
        feedback_date: lDt
      };
    }
  }
  return normalized;
}

export function deriveRecordLegacyFeedback(followUps = []) {
  const list = normalizeFollowUpList(followUps);
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].feedback || list[i].feedback_date) {
      return {
        feedback: list[i].feedback || '',
        feedback_date: list[i].feedback_date || null
      };
    }
  }
  return { feedback: '', feedback_date: null };
}

export function summarizeAssistanceDisciplinaryCountsByNik(records = [], { startDate = '', endDate = '' } = {}) {
  const map = new Map();
  const winStart = normIsoDateToken(startDate);
  const winEnd = normIsoDateToken(endDate);
  const hasWindow = Boolean(winStart && winEnd);

  const inWindow = (isoDate, periodKey = '') => {
    if (!hasWindow) return true;
    if (isoDate) return isoDate >= winStart && isoDate <= winEnd;
    const parts = String(periodKey || '').split('__');
    if (parts.length === 2) {
      const pStart = normIsoDateToken(parts[0]);
      const pEnd = normIsoDateToken(parts[1]);
      if (pStart && pEnd) return pStart <= winEnd && pEnd >= winStart;
    }
    return false;
  };

  for (const rec of (Array.isArray(records) ? records : [])) {
    if (!rec || typeof rec !== 'object') continue;
    if (String(rec.status || '').trim().toLowerCase() === 'dismissed') continue;
    const nk = normNikToken(rec.norm_nik || rec.employee_no);
    if (!nk) continue;
    const followUps = normalizeFollowUpList(rec.follow_ups);
    if (!followUps.length) continue;

    for (const fu of followUps) {
      if (!inWindow(fu.date, rec.period_key)) continue;
      let key = '';
      if (fu.type === 'Teguran Lisan') key = 'teguranLisan';
      else if (fu.type === 'SP1') key = 'sp1';
      else if (fu.type === 'SP2') key = 'sp2';
      else if (fu.type === 'SP3') key = 'sp3';
      if (!key) continue;
      if (!map.has(nk)) {
        map.set(nk, { teguranLisan: 0, sp1: 0, sp2: 0, sp3: 0 });
      }
      map.get(nk)[key] += 1;
    }
  }
  return map;
}

export function buildAutoAlertKey({ norm_nik = '', employee_no = '', period_key = '', trigger_code = '' } = {}) {
  const nik = normNikToken(norm_nik || employee_no);
  const code = String(trigger_code || '').trim().toUpperCase();
  const pKey = String(period_key || '').trim();
  if (!nik || !code || code === 'MANUAL') return '';
  return `${nik}::${pKey}::${code}`;
}

function isoDateToUtcDayNumber(iso = '') {
  const s = normIsoDateToken(iso);
  if (!s) return NaN;
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return NaN;
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function extractConsecutiveDateStreakDates(dates = [], minDays = 3) {
  const minLen = Math.max(1, Number(minDays || 1));
  const uniqueDates = [...new Set((Array.isArray(dates) ? dates : []).map(normIsoDateToken).filter(Boolean))].sort();
  if (!uniqueDates.length) return [];

  const streaks = [];
  let current = [uniqueDates[0]];
  let prevDay = isoDateToUtcDayNumber(uniqueDates[0]);

  for (let i = 1; i < uniqueDates.length; i++) {
    const dt = uniqueDates[i];
    const dayNum = isoDateToUtcDayNumber(dt);
    if (Number.isFinite(dayNum) && Number.isFinite(prevDay) && dayNum === prevDay + 1) {
      current.push(dt);
    } else {
      if (current.length >= minLen) streaks.push(...current);
      current = [dt];
    }
    prevDay = dayNum;
  }
  if (current.length >= minLen) streaks.push(...current);
  return streaks;
}

export function detectAssistanceCandidatesFromPeriodResult(periodResult = {}, { periodKey = '' } = {}) {
  const summaries = Array.isArray(periodResult?.summaries) ? periodResult.summaries : [];
  const pKey = String(
    periodKey ||
    (periodResult?.window?.startDate && periodResult?.window?.endDate
      ? `${periodResult.window.startDate}__${periodResult.window.endDate}`
      : '')
  ).trim();
  const out = [];

  for (const s of summaries) {
    if (!s || typeof s !== 'object') continue;
    const empNo = String(s.employee_no || '').trim();
    const normNik = normNikToken(s.norm_nik || empNo);
    const empName = String(s.employee_name || '').trim();
    const dept = String(s.department || '').trim();
    const days = Array.isArray(s.days) ? s.days : [];
    const sDates = [];
    const aDates = [];

    for (const d of days) {
      const code = String(d?.code || d?.final_code || d?.auto_code || '').trim().toUpperCase();
      const dt = normIsoDateToken(d?.work_date || '');
      if (!dt) continue;
      if (code === 'S') sDates.push(dt);
      else if (code === 'A') aDates.push(dt);
    }

    const consecutiveSDates = extractConsecutiveDateStreakDates(sDates, ASSISTANCE_ALERT_RULES.S.minDays);
    const uniqueADates = [...new Set(aDates)].sort();

    if (consecutiveSDates.length >= ASSISTANCE_ALERT_RULES.S.minDays) {
      out.push({
        employee_id: s.employee_id || null,
        employee_no: empNo,
        norm_nik: normNik,
        employee_name: empName,
        department: dept,
        alert_type: ASSISTANCE_ALERT_RULES.S.label,
        alert_source: 'auto',
        trigger_code: 'S',
        trigger_count: consecutiveSDates.length,
        trigger_dates: consecutiveSDates,
        period_key: pKey
      });
    }

    if (uniqueADates.length >= ASSISTANCE_ALERT_RULES.A.minDays) {
      out.push({
        employee_id: s.employee_id || null,
        employee_no: empNo,
        norm_nik: normNik,
        employee_name: empName,
        department: dept,
        alert_type: ASSISTANCE_ALERT_RULES.A.label,
        alert_source: 'auto',
        trigger_code: 'A',
        trigger_count: uniqueADates.length,
        trigger_dates: uniqueADates,
        period_key: pKey
      });
    }
  }

  return out.sort((x, y) => {
    const codeCmp = String(x.trigger_code || '').localeCompare(String(y.trigger_code || ''));
    if (codeCmp !== 0) return codeCmp;
    const cntDiff = Number(y.trigger_count || 0) - Number(x.trigger_count || 0);
    if (cntDiff !== 0) return cntDiff;
    return String(x.employee_name || '').localeCompare(String(y.employee_name || ''), 'id');
  });
}

export function mergeAssistanceRecordsAndCandidates(
  savedRecords = [],
  candidates = [],
  { periodKey = '', includeAllSaved = false } = {}
) {
  const safeSaved = Array.isArray(savedRecords) ? savedRecords : [];
  const safeCands = Array.isArray(candidates) ? candidates : [];
  const activePeriodKey = String(periodKey || '').trim();

  const savedByAutoKey = new Map();
  const dismissedKeys = new Set();
  const rows = [];

  for (const rec of safeSaved) {
    if (!rec || typeof rec !== 'object') continue;
    const normalizedFollowUps = normalizeFollowUpList(rec.follow_ups, {
      feedback: rec.feedback,
      feedback_date: rec.feedback_date
    });
    const derivedFb = deriveRecordLegacyFeedback(normalizedFollowUps);
    const normalized = {
      ...rec,
      norm_nik: normNikToken(rec.norm_nik || rec.employee_no),
      follow_ups: normalizedFollowUps,
      trigger_dates: Array.isArray(rec.trigger_dates) ? [...rec.trigger_dates] : [],
      feedback: String(rec.feedback || derivedFb.feedback || '').trim(),
      feedback_date: normIsoDateToken(rec.feedback_date || derivedFb.feedback_date || ''),
      notes: String(rec.notes || '').trim(),
      status: String(rec.status || 'open').trim() || 'open',
      isUnsavedAuto: false
    };

    const autoKey = normalized.alert_source === 'auto'
      ? buildAutoAlertKey(normalized)
      : '';

    if (normalized.status === 'dismissed') {
      if (autoKey) dismissedKeys.add(autoKey);
      continue;
    }

    if (autoKey) {
      savedByAutoKey.set(autoKey, normalized);
    }

    const matchesPeriod = !activePeriodKey || !normalized.period_key || normalized.period_key === activePeriodKey;
    if (includeAllSaved || matchesPeriod) {
      rows.push(normalized);
    }
  }

  for (const cand of safeCands) {
    if (!cand || typeof cand !== 'object') continue;
    const candPeriodKey = String(cand.period_key || activePeriodKey).trim();
    const autoKey = buildAutoAlertKey({ ...cand, period_key: candPeriodKey });
    if (!autoKey || dismissedKeys.has(autoKey)) continue;

    const existing = savedByAutoKey.get(autoKey);
    if (existing) {
      existing.trigger_count = Number(cand.trigger_count || existing.trigger_count || 0);
      existing.trigger_dates = Array.isArray(cand.trigger_dates) ? [...cand.trigger_dates] : existing.trigger_dates;
      if (!existing.employee_name && cand.employee_name) existing.employee_name = cand.employee_name;
      if (!existing.department && cand.department) existing.department = cand.department;
      continue;
    }

    rows.push({
      id: `auto::${autoKey}`,
      employee_id: cand.employee_id || null,
      employee_no: String(cand.employee_no || '').trim(),
      norm_nik: normNikToken(cand.norm_nik || cand.employee_no),
      employee_name: String(cand.employee_name || '').trim(),
      department: String(cand.department || '').trim(),
      alert_type: String(cand.alert_type || '').trim(),
      alert_source: 'auto',
      trigger_code: String(cand.trigger_code || '').trim().toUpperCase() || 'A',
      trigger_count: Number(cand.trigger_count || 0),
      trigger_dates: Array.isArray(cand.trigger_dates) ? [...cand.trigger_dates] : [],
      period_key: candPeriodKey,
      follow_ups: [],
      feedback: '',
      feedback_date: '',
      notes: '',
      status: 'open',
      isUnsavedAuto: true
    });
  }

  return rows.sort((a, b) => {
    const aHasFollow = Array.isArray(a.follow_ups) && a.follow_ups.length > 0 ? 1 : 0;
    const bHasFollow = Array.isArray(b.follow_ups) && b.follow_ups.length > 0 ? 1 : 0;
    if (aHasFollow !== bHasFollow) return aHasFollow - bHasFollow;
    const aAuto = a.alert_source === 'auto' ? 0 : 1;
    const bAuto = b.alert_source === 'auto' ? 0 : 1;
    if (aAuto !== bAuto) return aAuto - bAuto;
    const nameCmp = String(a.employee_name || '').localeCompare(String(b.employee_name || ''), 'id');
    if (nameCmp !== 0) return nameCmp;
    return String(a.alert_type || '').localeCompare(String(b.alert_type || ''), 'id');
  });
}

function formatDmyShort(iso = '') {
  const s = normIsoDateToken(iso);
  if (!s) return '';
  const [y, m, d] = s.split('-');
  return `${d}-${m}-${y}`;
}

export function formatFollowUpsText(followUps = []) {
  const list = normalizeFollowUpList(followUps);
  if (!list.length) return '-';
  return list
    .map((item, idx) => {
      const dt = item.date ? formatDmyShort(item.date) : '';
      const base = dt ? `${item.type} (${dt})` : item.type;
      const withNote = item.note ? `${base} - ${item.note}` : base;
      return list.length > 1 ? `${idx + 1}. ${withNote}` : withNote;
    })
    .join('\n');
}

export function formatFeedbackText(record = {}) {
  const list = normalizeFollowUpList(record?.follow_ups, {
    feedback: record?.feedback,
    feedback_date: record?.feedback_date
  });
  if (list.length && list.some(item => item.feedback || item.feedback_date)) {
    return list
      .map((item, idx) => {
        const fb = String(item.feedback || '').trim();
        const dt = formatDmyShort(item.feedback_date || '');
        const line = fb && dt ? `${fb} (${dt})` : (fb || dt || '-');
        return list.length > 1 ? `${idx + 1}. ${line}` : line;
      })
      .join('\n');
  }
  const fb = String(record?.feedback || '').trim();
  const dt = formatDmyShort(record?.feedback_date || '');
  if (!fb && !dt) return '-';
  if (fb && dt) return `${fb} (${dt})`;
  return fb || dt;
}

export function buildAssistanceExportAoa(rows = []) {
  const header = [
    'No',
    'Nama',
    'NIK',
    'Jenis Alert',
    'Jenis Tindak lanjut / tanggal',
    'Feed back / tanggal',
    'Keterangan'
  ];
  const body = (Array.isArray(rows) ? rows : []).map((row, idx) => {
    const datesText = Array.isArray(row.trigger_dates) && row.trigger_dates.length
      ? ` (${row.trigger_dates.map(formatDmyShort).filter(Boolean).join(', ')})`
      : '';
    return [
      idx + 1,
      String(row.employee_name || '-'),
      String(row.employee_no || '-'),
      `${String(row.alert_type || '-')}${datesText}`,
      formatFollowUpsText(row.follow_ups),
      formatFeedbackText(row),
      String(row.notes || '-')
    ];
  });
  return [header, ...body];
}
