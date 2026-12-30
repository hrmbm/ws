// Pure Performance Appraisal & 1-Year Attendance Aggregation Logic
// Exact alignment with Master Form PA/Form (2).xlsx (Sheet: Baru)

import { compactNik, normKey, processStaffAttendancePeriod, getStaffPayrollPeriodWindow } from '../attendance/attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  normalizeCompanyEntity,
  normalizeLoginIdentifier,
  isEmployeeActive
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import { DEFAULT_PA_RUBRIC_CONFIG, normalizePaSettings } from '../attendance/ops-settings-logic.js?v=20261124-hrga-workspace-22';
import { summarizeAssistanceDisciplinaryCountsByNik } from '../assistance/assistance-logic.js?v=20261124-hrga-workspace-22';

export const PA_DEFAULT_HRD_REVIEWER = 'Diana Anita Sari';
export const PA_EVALUATOR_MAPPINGS_KEY = 'pa_evaluator_mappings_v1';
export const DEMO_PA_EVALUATOR_MAPPINGS_KEY = 'hrga_demo_pa_evaluator_mappings_v1';

export function toProperCaseName(raw = '') {
  const trimmed = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  return trimmed.split(' ').map(word => {
    if (/^[A-Za-z]\.(?:[A-Za-z]\.)+$/.test(word)) {
      return word.toUpperCase();
    }
    return word.replace(/[A-Za-zÀ-ÖØ-öø-ÿ]+/g, seg => {
      const lower = seg.toLowerCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  }).join(' ');
}

export function normalizePaEvaluatorMappings(raw = {}) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  const byDepartment = {};
  const byEmployeeNik = {};
  const rawDepts = safe.byDepartment && typeof safe.byDepartment === 'object' ? safe.byDepartment : {};
  for (const [deptKey, val] of Object.entries(rawDepts)) {
    const cleanDept = String(deptKey || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (!cleanDept || !val || typeof val !== 'object') continue;
    const p1 = toProperCaseName(val.penilai_1 ?? val.penilai1 ?? '');
    const p2 = toProperCaseName(val.penilai_2 ?? val.penilai2 ?? '');
    if (p1 || p2) {
      byDepartment[cleanDept] = { penilai_1: p1, penilai_2: p2 };
    }
  }
  const rawEmps = safe.byEmployeeNik && typeof safe.byEmployeeNik === 'object' ? safe.byEmployeeNik : {};
  for (const [nikKey, val] of Object.entries(rawEmps)) {
    const cleanNik = compactNik(nikKey);
    if (!cleanNik || !val || typeof val !== 'object') continue;
    const p1 = toProperCaseName(val.penilai_1 ?? val.penilai1 ?? '');
    const p2 = toProperCaseName(val.penilai_2 ?? val.penilai2 ?? '');
    if (p1 || p2) {
      byEmployeeNik[cleanNik] = { penilai_1: p1, penilai_2: p2 };
    }
  }
  return { byDepartment, byEmployeeNik };
}

export function resolveEvaluatorNamesForEmployee(employee = {}, mappings = null) {
  const normMap = normalizePaEvaluatorMappings(mappings || {});
  const empNik = compactNik(employee?.employee_no || employee?.norm_nik || '');
  const deptKey = String(employee?.department || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const byEmp = empNik ? normMap.byEmployeeNik[empNik] : null;
  const byDept = deptKey ? normMap.byDepartment[deptKey] : null;
  return {
    penilai_1: toProperCaseName(byEmp?.penilai_1 || byDept?.penilai_1 || ''),
    penilai_2: toProperCaseName(byEmp?.penilai_2 || byDept?.penilai_2 || '')
  };
}

export const PA_MONTH_NAMES_ID = [
  'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
  'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'
];

export const PA_MONTH_NAMES_DISPLAY = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export const PA_ASPECTS = [
  {
    key: 'aspect_1',
    number: 1,
    title: 'Pencapaian Output & Efektivitas Kerja',
    subtitle: 'Penyelesaian target tepat waktu, tepat jumlah dan menjalankan pekerjaan dengan efektif',
    min: 1,
    max: 25,
    isDiscipline: false,
    owner: 'user',
    tiers: [
      { key: 'kurang', label: 'Kurang', min: 1, max: 5, text: 'Tidak pernah bisa mencapai target outup yang telah ditetapkan baik terget individu maupun target kelompok yang dipimpinnya' },
      { key: 'cukup', label: 'Cukup', min: 11, max: 15, text: 'Mencapai target output yang telah ditetpkan baik target individu maupun target kelompok yang dipimpinnya' },
      { key: 'baik', label: 'Baik', min: 21, max: 25, text: 'Mencapai output melebihi target yang telah ditetapkan baik target individu maupun target kelompok yang dipimpinnya' }
    ],
    excelGroups: [
      { label: 'Kurang', rangeText: '1 - 5', desc: 'Tidak pernah bisa mencapai target outup yang telah ditetapkan baik terget individu maupun target kelompok yang dipimpinnya' },
      { label: 'Cukup', rangeText: '11 - 15', desc: 'Mencapai target output yang telah ditetpkan baik target individu maupun target kelompok yang dipimpinnya' },
      { label: 'Baik', rangeText: '21 - 25', desc: 'Mencapai output melebihi target yang telah ditetapkan baik target individu maupun target kelompok yang dipimpinnya' }
    ]
  },
  {
    key: 'aspect_2',
    number: 2,
    title: 'Kualitas Output',
    subtitle: 'Akurasi dan ketepatan mengikuti standard kualitas yang berlaku',
    min: 1,
    max: 25,
    isDiscipline: false,
    owner: 'user',
    tiers: [
      { key: 'kurang', label: 'Kurang', min: 1, max: 5, text: 'Kualitas output jelek sampai mendapatkan komplain dari pihak buyer atau customer (*customer = pihak lain yang menggunakan hasil kerja kita)' },
      { key: 'cukup', label: 'Cukup', min: 11, max: 15, text: 'Kualitas output terkadang tidak sesuai standard dan mendapatkan komplain dari QC inspector di sectionnya' },
      { key: 'baik', label: 'Baik', min: 21, max: 25, text: 'Kualitas output sesuai dengan standard kualitas yang telah ditetapkan' }
    ],
    excelGroups: [
      { label: 'Kurang', rangeText: '1 - 5', desc: 'Kualitas output jelek sampai mendapatkan komplain dari pihak buyer atau customer\n*customer = pihak lain yang menggunakan hasil kerja kita' },
      { label: 'Cukup', rangeText: '11 - 15', desc: 'Kualitas output terkadang tidak sesuai standard dan mendapatkan komplain dari QC inspector di sectionnya' },
      { label: 'Baik', rangeText: '21 - 25', desc: 'Kualitas output sesuai dengan standard kualitas yang telah ditetapkan' }
    ]
  },
  {
    key: 'aspect_3',
    number: 3,
    title: 'Problem Solving',
    subtitle: 'Kemampuan mencari solusi atas hambatan pekerjaan sehari - hari',
    min: 1,
    max: 10,
    isDiscipline: false,
    owner: 'user',
    tiers: [
      { key: 'kurang', label: 'Kurang', min: 1, max: 2, text: 'Tidak pernah menawarkan alternatif solusi atau menyelesaikan persoalan pekerjaannya secara mandiri dan lebih cenderung untuk menyalahkan keadaan atau pihak lain ketika menemui persoalan' },
      { key: 'cukup', label: 'Cukup', min: 5, max: 6, text: 'Mampu menemukan alternatif solusi atas persoalan pekerjaan yang dihadapi sehari - hari walaupun kadang masih ragu mengambil keputusan' },
      { key: 'baik', label: 'Baik', min: 9, max: 10, text: 'Mampu menemukan alternatif solusi atas persoalan pekerjaan yang dihadapi sehari - hari dan berani mengambil keputusan solusi secara mandiri' }
    ],
    excelGroups: [
      { label: 'Kurang', rangeText: '1 - 2', desc: 'Tidak pernah menawarkan alternatif solusi atau menyelesaikan persoalan pekerjaannya secara mandiri dan lebih cenderung untuk menyalahkan keadaan atau pihak lain ketika menemui persoalan' },
      { label: 'Cukup', rangeText: '5 - 6', desc: 'Mampu menemukan alternatif solusi atas persoalan pekerjaan yang dihadapi sehari - hari walaupun kadang masih ragu mengambil keputusan' },
      { label: 'Baik', rangeText: '9 - 10', desc: 'Mampu menemukan alternatif solusi atas persoalan pekerjaan yang dihadapi sehari - hari dan berani mengambil keputusan solusi secara mandiri' }
    ]
  },
  {
    key: 'aspect_4',
    number: 4,
    title: 'Kepatuhan Terhadap Sistem',
    subtitle: 'Disiplin terhadap SOP, dan standard kerja yang telah ditetapkan',
    min: 1,
    max: 10,
    isDiscipline: false,
    owner: 'user',
    tiers: [
      { key: 'kurang', label: 'Kurang', min: 1, max: 2, text: 'Sering melanggar SOP dan melanggar standard kerja dengan alasan yang tidak bisa dipertanggung jawabkan' },
      { key: 'cukup', label: 'Cukup', min: 5, max: 6, text: 'Terkadang melangar SOP dan atau standard kerja dalam kondisi terpaksa dengan alasan yang bisa dipertanggung jawabkan' },
      { key: 'baik', label: 'Baik', min: 9, max: 10, text: 'Taat SOP dan standard kerja yang telah ditetapkan' }
    ],
    excelGroups: [
      { label: 'Kurang', rangeText: '1 - 2', desc: 'Sering melanggar SOP dan melanggar standard kerja dengan alasan yang tidak bisa dipertanggung jawabkan' },
      { label: 'Cukup', rangeText: '5 - 6', desc: 'Terkadang melangar SOP dan atau standard kerja dalam kondisi terpaksa dengan alasan yang bisa dipertanggung jawabkan' },
      { label: 'Baik', rangeText: '9 - 10', desc: 'Taat SOP dan standard kerja yang telah ditetapkan' }
    ]
  },
  {
    key: 'aspect_5',
    number: 5,
    title: 'Kolaborasi Lintas Fungsi',
    subtitle: 'Kolaborasi, komunikasi dan kerja sama dengan pekerja lain khususnya di bagian lain',
    min: 1,
    max: 10,
    isDiscipline: false,
    owner: 'user',
    tiers: [
      { key: 'kurang', label: 'Kurang', min: 1, max: 2, text: 'Sulit menjalin kolaborasi dan kerja sama dengan rekan kerja baik dibagiannya maupun karyawan dibagian lain' },
      { key: 'cukup', label: 'Cukup', min: 5, max: 6, text: 'Mampu berkolaborasi dan berkomunikasi dengan baik baik dengan rekan kerja di bagainnya maupun di bagian lain' },
      { key: 'baik', label: 'Baik', min: 9, max: 10, text: 'Tidak hanya mampu berkolaborasi dan berkomunikasi dengan rekan kerja tetapi mampu menjadi jembatan kolaborasi lintas bagian' }
    ],
    excelGroups: [
      { label: 'Kurang', rangeText: '1 - 2', desc: 'Sulit menjalin kolaborasi dan kerja sama dengan rekan kerja baik dibagiannya maupun karyawan dibagian lain' },
      { label: 'Cukup', rangeText: '5 - 6', desc: 'Mampu berkolaborasi dan berkomunikasi dengan baik baik dengan rekan kerja di bagainnya maupun di bagian lain' },
      { label: 'Baik', rangeText: '9 - 10', desc: 'Tidak hanya mampu berkolaborasi dan berkomunikasi dengan rekan kerja tetapi mampu menjadi jembatan kolaborasi lintas bagian' }
    ]
  },
  {
    key: 'aspect_6',
    number: 6,
    title: 'Disiplin',
    subtitle: 'Tingkat kehadiran dan keterlambatan',
    min: 1,
    max: 20,
    isDiscipline: true,
    owner: 'hr_auto',
    tiers: [
      { key: 'kurang', label: 'Kurang', min: 1, max: 4, text: 'Datang terlambat 5x atau lebih didalam 1 bulan / Izin tidak bekerja 3x atau lebih didalam 1 bulan / Izin datang siang atau pulang lebih cepat 3x atau lebih didalam 1 bulan' },
      { key: 'cukup', label: 'Cukup', min: 9, max: 12, text: 'Datang terlambat maksimal 3x didalam 1 bulan / Izin tidak bekerja maksimal 2x didalam 1 bulan / Izin datang siang atau pulang lebih cepat maksimal 2x didalam 1 bulan' },
      { key: 'baik', label: 'Baik', min: 17, max: 20, text: 'Datang terlambat hanya 1x didalam 1 bulan atau tidak pernah sama sekali / Tidak pernah mengajukan izin tidak bekerja didalam 1 bulan / Izin datang siang atau pulang lebih cepat hanya 1x didalam 1 bulan' }
    ],
    excelGroups: [
      { label: 'Kurang', rangeText: '1 - 4', desc: 'Datang terlambat 5x atau lebih didalam 1 bulan\nIzin tidak bekerja 3x atau lebih didalam 1 bulan\nIzin datang siang atau pulang lebih cepat 3x atau lebih didalam 1 bulan' },
      { label: 'Cukup', rangeText: '9 - 12', desc: 'Datang terlambat maksimal 3x didalam 1 bulan\nIzin tidak bekerja maksimal 2x didalam 1 bulan\nIzin datang siang atau pulang lebih cepat maksimal 2x didalam 1 bulan' },
      { label: 'Baik', rangeText: '17 - 20', desc: 'Datang terlambat hanya 1x didalam 1 bulan atau tidak pernah sama sekali\nTidak pernah mengajukan izin tidak bekerja didalam 1 bulan\nIzin datang siang atau pulang lebih cepat hanya 1x didalam 1 bulan' }
    ]
  }
];

export const PA_ABSENCE_FIELDS = [
  { key: 'terlambat', label: 'Terlambat' },
  { key: 'mangkir', label: 'Mangkir' },
  { key: 'sdr', label: 'SDR' },
  { key: 'ds', label: 'Dtg Siang' },
  { key: 'p_gaji', label: 'P. Gaji' },
  { key: 'p_cuti', label: 'P. Cuti' },
  { key: 'pulang_awal', label: 'Plg awal / Stgh hari' },
  { key: 'cuti', label: 'Cuti' },
  { key: 'cuti_ist', label: 'Cuti Ist' }
];

export const PA_WARNING_TYPES = [
  { key: 'tgrn_tertulis', label: 'TgrnTertulis' },
  { key: 'sp1', label: 'SP 1' },
  { key: 'sp2', label: 'SP 2' },
  { key: 'sp3', label: 'SP 3' }
];

export function extractPaRubricConfig(paSettingsOrOps = null) {
  if (!paSettingsOrOps || typeof paSettingsOrOps !== 'object') return DEFAULT_PA_RUBRIC_CONFIG;
  if (paSettingsOrOps.pa && typeof paSettingsOrOps.pa === 'object') {
    return normalizePaSettings(paSettingsOrOps.pa);
  }
  if (
    paSettingsOrOps.aspects
    || paSettingsOrOps.disiplinRules
    || paSettingsOrOps.stepThresholds
    || paSettingsOrOps.cutoffEnabled !== undefined
    || paSettingsOrOps.cutoffMonth !== undefined
    || paSettingsOrOps.cutoffDay !== undefined
  ) {
    return normalizePaSettings(paSettingsOrOps);
  }
  return DEFAULT_PA_RUBRIC_CONFIG;
}

export function resolveConfiguredPaAspects(paSettingsOrOps = null) {
  const cfg = extractPaRubricConfig(paSettingsOrOps);
  return PA_ASPECTS.map(base => {
    const bounds = cfg.aspects?.[base.key];
    if (!bounds) return base;
    const tiers = (base.tiers || []).map(t => {
      const b = bounds[t.key];
      return b ? { ...t, min: b.min, max: b.max } : t;
    });
    const excelGroups = (base.excelGroups || []).map((g, idx) => {
      const t = tiers[idx];
      return t ? { ...g, rangeText: `${t.min} - ${t.max}` } : g;
    });
    return {
      ...base,
      min: tiers[0]?.min ?? base.min,
      max: tiers[tiers.length - 1]?.max ?? base.max,
      tiers,
      excelGroups
    };
  });
}

export function resolvePaWarningsIndex(assistanceRecords = [], year = 2026) {
  const numYear = Number(year) || 2026;
  const rawMap = summarizeAssistanceDisciplinaryCountsByNik(assistanceRecords, {
    startDate: `${numYear}-01-01`,
    endDate: `${numYear + 1}-01-05`
  });
  const byNik = new Map();
  for (const [nk, counts] of rawMap.entries()) {
    byNik.set(compactNik(nk), {
      tgrn_tertulis: Number(counts?.teguranLisan || 0),
      sp1: Number(counts?.sp1 || 0),
      sp2: Number(counts?.sp2 || 0),
      sp3: Number(counts?.sp3 || 0)
    });
  }
  return byNik;
}

export function parseIndonesianMonthIndex(raw = '') {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const m = Math.trunc(raw);
    return m >= 1 && m <= 12 ? m : 0;
  }
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return 0;
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 12 ? n : 0;
  }
  const map = {
    JAN: 1, JANUARI: 1, JANUARY: 1,
    FEB: 2, FEBRUARI: 2, FEBRUARY: 2, PEB: 2, PEBRUARI: 2,
    MAR: 3, MARET: 3, MARCH: 3,
    APR: 4, APRIL: 4,
    MEI: 5, MAY: 5,
    JUN: 6, JUNI: 6, JUNE: 6,
    JUL: 7, JULI: 7, JULY: 7,
    AGU: 8, AGT: 8, AGUSTUS: 8, AUG: 8, AUGUST: 8,
    SEP: 9, SEPT: 9, SEPTEMBER: 9,
    OKT: 10, OKTOBER: 10, OCT: 10, OCTOBER: 10,
    NOV: 11, NOP: 11, NOVEMBER: 11, NOPEMBER: 11,
    DES: 12, DESEMBER: 12, DEC: 12, DECEMBER: 12
  };
  return map[s] || 0;
}

export function normalizeMonthlyRecapRow(raw = {}, fallbackMeta = {}) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  const empNo = String(safe.employee_no ?? safe.NIK ?? safe.nik ?? fallbackMeta.employee_no ?? '').trim();
  const norm = compactNik(safe.norm_nik || empNo);
  const year = Number(safe.year ?? safe.TAHUN ?? safe.tahun ?? fallbackMeta.year ?? 2026) || 2026;
  const month = parseIndonesianMonthIndex(safe.month ?? safe.BULAN ?? safe.bulan ?? fallbackMeta.month ?? 0);
  const toNum = v => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
  };
  const rawPg = safe.pg_days ?? safe.PG ?? safe.pg;
  const pgNum = (rawPg === null || rawPg === undefined || rawPg === '') ? null : toNum(rawPg);
  return {
    year,
    month,
    employee_no: empNo,
    norm_nik: norm,
    employee_name: String(safe.employee_name ?? safe.NAMA ?? safe.nama ?? fallbackMeta.employee_name ?? '').trim(),
    department: String(safe.department ?? safe.DEPARTEMENT ?? safe.departement ?? safe.BAGIAN ?? safe.bagian ?? fallbackMeta.department ?? '').trim(),
    company_entity: normalizeCompanyEntity(safe.company_entity ?? safe.PT ?? fallbackMeta.company_entity ?? 'MITRA'),
    h_days: toNum(safe.h_days ?? safe.H ?? safe.h ?? 0),
    s_days: toNum(safe.s_days ?? safe.S ?? safe.s ?? 0),
    i_days: toNum(safe.i_days ?? safe.I ?? safe.i ?? 0),
    a_days: toNum(safe.a_days ?? safe.A ?? safe.a ?? 0),
    t_days: toNum(safe.t_days ?? safe.T ?? safe.t ?? 0),
    pa_days: toNum(safe.pa_days ?? safe.PA ?? safe.pa ?? 0),
    p_days: toNum(safe.p_days ?? safe.P ?? safe.p ?? 0),
    ct_days: toNum(safe.ct_days ?? safe.CT ?? safe.ct ?? 0),
    ci_days: toNum(safe.ci_days ?? safe.CI ?? safe.ci ?? 0),
    pc_days: toNum(safe.pc_days ?? safe.PC ?? safe.pc ?? 0),
    l_days: toNum(safe.l_days ?? safe.L ?? safe.l ?? 0),
    ds_days: toNum(safe.ds_days ?? safe.DS ?? safe.ds ?? 0),
    pg_days: pgNum,
    keterangan: String(safe.keterangan ?? safe.KETERANGAN ?? '').trim(),
    source: String(safe.source || fallbackMeta.source || 'hrms_getAbsensi').trim(),
    synced_at: safe.synced_at || new Date().toISOString()
  };
}

export function normalizeMonthlyRecapList(rows = [], fallbackMeta = {}) {
  const map = new Map();
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const item = normalizeMonthlyRecapRow(r, fallbackMeta);
    if (!item.norm_nik || !item.month || !item.year) continue;
    const key = `${item.year}|${String(item.month).padStart(2, '0')}|${item.norm_nik}`;
    map.set(key, item);
  }
  return [...map.values()].sort((a, b) =>
    a.year - b.year || a.month - b.month || String(a.employee_name || '').localeCompare(String(b.employee_name || ''), 'id')
  );
}

export function getAllowedAspectScores(aspectOrKey = '', paSettings = null) {
  const aspects = resolveConfiguredPaAspects(paSettings);
  const spec = typeof aspectOrKey === 'object' && aspectOrKey
    ? aspectOrKey
    : aspects.find(a => a.key === aspectOrKey);
  if (!spec) return [];
  const allowed = [];
  for (const tier of (spec.tiers || [])) {
    for (let v = Number(tier.min); v <= Number(tier.max); v++) {
      allowed.push(v);
    }
  }
  return allowed;
}

export function clampAspectScore(aspectKey = '', val, paSettings = null) {
  const aspects = resolveConfiguredPaAspects(paSettings);
  const spec = aspects.find(a => a.key === aspectKey);
  if (!spec) return null;
  if (val === null || val === undefined || val === '') return null;
  const raw = Math.round(Number(val));
  if (!Number.isFinite(raw)) return null;
  const bounded = Math.max(spec.min, Math.min(spec.max, raw));
  const allowed = getAllowedAspectScores(spec);
  if (!allowed.length || allowed.includes(bounded)) return bounded;
  let best = allowed[0];
  let bestDist = Math.abs(best - bounded);
  for (let i = 1; i < allowed.length; i++) {
    const d = Math.abs(allowed[i] - bounded);
    if (d < bestDist || (d === bestDist && allowed[i] > best)) {
      best = allowed[i];
      bestDist = d;
    }
  }
  return best;
}

export function suggestPaStepFromScore(totalScore = 0, paSettings = null) {
  const n = Number(totalScore);
  if (!Number.isFinite(n) || n <= 0) return '';
  const st = extractPaRubricConfig(paSettings).stepThresholds;
  if (n >= st.plus3) return '+3';
  if (n >= st.plus2) return '+2';
  if (n >= st.plus1) return '+1';
  if (n >= st.zero) return '0';
  return '-1';
}

function parseJoinDateParts(raw = '') {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year >= 1950 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day, iso: `${m[1]}-${m[2]}-${m[3]}` };
    }
  }
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (year >= 1950 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day, iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
    }
  }
  return null;
}

export function resolvePaCutoffDate(year = 2026, paSettingsOrOps = null) {
  const numYear = Number(year) || 2026;
  const cfg = extractPaRubricConfig(paSettingsOrOps);
  const enabled = cfg.cutoffEnabled !== false;
  if (!enabled) {
    return {
      enabled: false,
      cutoffDate: null,
      maxMonth: 12,
      day: 31,
      label: `Penuh (s.d. 5 Jan ${numYear + 1})`
    };
  }
  const month = Math.max(1, Math.min(12, Math.round(Number(cfg.cutoffMonth) || 12)));
  const maxDayInMonth = new Date(Date.UTC(numYear, month, 0)).getUTCDate();
  const day = Math.max(1, Math.min(maxDayInMonth, Math.round(Number(cfg.cutoffDay) || 25)));
  const cutoffDate = `${numYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const monthLabel = PA_MONTH_NAMES_DISPLAY[month - 1] || `Bulan ${month}`;
  return {
    enabled: true,
    cutoffDate,
    maxMonth: month,
    day,
    label: `${day} ${monthLabel} ${numYear}`
  };
}

export function resolveEmployeeActiveMonths({
  employee = null,
  year = 2026,
  monthsCovered = null,
  paSettings = null
} = {}) {
  const numYear = Number(year) || 2026;
  const cutoff = resolvePaCutoffDate(numYear, paSettings);
  const endMonth = cutoff.enabled ? cutoff.maxMonth : 12;
  const joinParts = parseJoinDateParts(employee?.join_date || employee?.tanggal_masuk || employee?.hire_date || '');
  if (joinParts) {
    let monthsActive;
    if (joinParts.year < numYear) {
      monthsActive = endMonth;
    } else if (joinParts.year > numYear) {
      monthsActive = 1;
    } else {
      const includeJoinMonth = joinParts.day <= 15 ? 1 : 0;
      monthsActive = Math.max(1, Math.min(endMonth, endMonth - joinParts.month + includeJoinMonth));
    }
    return {
      monthsActive,
      monthsSource: 'join_date',
      joinDate: joinParts.iso,
      includeRule: joinParts.year === numYear ? (joinParts.day <= 15 ? 'tgl 1–15 ikut' : 'tgl 16–31 bln berikut') : '',
      endMonth
    };
  }
  const coveredCount = Array.isArray(monthsCovered) && monthsCovered.length > 0
    ? monthsCovered.length
    : endMonth;
  return {
    monthsActive: Math.max(1, Math.min(endMonth, coveredCount)),
    monthsSource: 'attendance_data',
    joinDate: '',
    includeRule: '',
    endMonth
  };
}

export function computeDisciplineAudit(
  att1Yr = {},
  {
    employee = null,
    year = 2026,
    monthsWithData = null,
    monthsSource = '',
    paSettings = null,
    attendanceSources = null
  } = {}
) {
  const numYear = Number(year) || 2026;
  const cutoff = resolvePaCutoffDate(numYear, paSettings);

  const t = Math.max(0, Number(att1Yr?.terlambat || 0));
  const pgRaw = att1Yr?.p_gaji;
  const itb = pgRaw === null || pgRaw === undefined || pgRaw === '' ? 0 : Math.max(0, Number(pgRaw) || 0);
  const ds = Math.max(0, Number(att1Yr?.ds ?? att1Yr?.itb ?? 0));
  const pa = Math.max(0, Number(att1Yr?.pulang_awal || 0));
  const dspa = Math.round((ds + pa) * 100) / 100;

  let monthsActive;
  let resolvedMonthsSource;
  let joinDate = '';
  let includeRule = '';

  if (Number.isFinite(Number(monthsWithData)) && Number(monthsWithData) > 0) {
    monthsActive = Math.max(1, Math.min(12, Math.round(Number(monthsWithData))));
    resolvedMonthsSource = monthsSource || 'manual';
    const joinParts = parseJoinDateParts(employee?.join_date || employee?.tanggal_masuk || '');
    if (joinParts) joinDate = joinParts.iso;
  } else {
    const info = resolveEmployeeActiveMonths({
      employee,
      year: numYear,
      monthsCovered: att1Yr?.months_covered,
      paSettings
    });
    monthsActive = info.monthsActive;
    resolvedMonthsSource = info.monthsSource;
    joinDate = info.joinDate;
    includeRule = info.includeRule;
  }

  const baikLimitT = monthsActive * 1;
  const kurangLimitT = monthsActive * 5;
  const baikLimitItb = 0;
  const kurangLimitItb = monthsActive * 3;
  const baikLimitDspa = monthsActive * 1;
  const kurangLimitDspa = monthsActive * 3;

  const scoreLabel = sc => (sc === 20 ? 'Baik' : (sc === 9 ? 'Cukup' : 'Kurang'));

  const scoreT = t <= baikLimitT ? 20 : (t >= kurangLimitT ? 1 : 9);
  const scoreItb = itb === 0 ? 20 : (itb >= kurangLimitItb ? 1 : 9);
  const scoreDspa = dspa <= baikLimitDspa ? 20 : (dspa >= kurangLimitDspa ? 1 : 9);

  const labelT = scoreLabel(scoreT);
  const labelItb = scoreLabel(scoreItb);
  const labelDspa = scoreLabel(scoreDspa);

  const finalScore = Math.min(scoreT, scoreItb, scoreDspa);
  const groupLabel = scoreLabel(finalScore);

  const worstReasons = [];
  if (scoreT === finalScore) worstReasons.push(`T (${t} → ${scoreT})`);
  if (scoreItb === finalScore) worstReasons.push(`ITB (${itb} → ${scoreItb})`);
  if (scoreDspa === finalScore) worstReasons.push(`DS+PA (${dspa} → ${scoreDspa})`);

  return {
    year: numYear,
    cutoff,
    monthsActive,
    monthsSource: resolvedMonthsSource,
    joinDate,
    includeRule,
    t,
    itb,
    ds,
    pa,
    dspa,
    baikLimitT,
    cukupLimitT: monthsActive * 3,
    kurangLimitT,
    baikLimitItb,
    cukupLimitItb: monthsActive * 2,
    kurangLimitItb,
    baikLimitDspa,
    cukupLimitDspa: monthsActive * 2,
    kurangLimitDspa,
    scoreT,
    scoreItb,
    scoreDspa,
    labelT,
    labelItb,
    labelDspa,
    worstReasons,
    finalScore,
    groupLabel,
    sources: attendanceSources || att1Yr?.sources || null
  };
}

export function calculateDisciplineScore(att1Yr = {}, options = {}) {
  return computeDisciplineAudit(att1Yr, options).finalScore;
}

export function indexMonthlyRecapsByNik(monthlyRecaps = [], year = 2026) {
  const numYear = Number(year) || 2026;
  const byNik = new Map();
  const byName = new Map();
  for (const row of (Array.isArray(monthlyRecaps) ? monthlyRecaps : [])) {
    if (!row || Number(row.year) !== numYear) continue;
    const rowNik = compactNik(row.norm_nik || row.employee_no || '');
    if (rowNik) {
      let arr = byNik.get(rowNik);
      if (!arr) {
        arr = [];
        byNik.set(rowNik, arr);
      }
      arr.push(row);
    } else {
      const rowName = normKey(row.employee_name || '');
      if (rowName) {
        let arr = byName.get(rowName);
        if (!arr) {
          arr = [];
          byName.set(rowName, arr);
        }
        arr.push(row);
      }
    }
  }
  return { year: numYear, byNik, byName };
}

export function aggregateOneYearAttendanceForEmployee(arg1 = {}, arg2 = null) {
  const opts = (arg2 && typeof arg2 === 'object')
    ? { ...arg2, employee: arg1 }
    : (arg1 && typeof arg1 === 'object' ? arg1 : {});
  const {
    employee = {},
    year = 2026,
    monthlyRecaps = [],
    recapsIndex = null,
    decemberSummaryRow = null,
    rawEvents = [],
    staffReviews = [],
    calendarDays = [],
    conditionalHolidays = [],
    opsSettings = null,
    paSettings = null
  } = opts;
  const nik = compactNik(employee?.employee_no || '');
  const nameKey = normKey(employee?.full_name || employee?.employee_name || '');
  const numYear = Number(year) || 2026;
  const effPaSettings = paSettings || opsSettings?.pa || null;
  const cutoff = resolvePaCutoffDate(numYear, effPaSettings);

  const totals = {
    terlambat: 0,
    mangkir: 0,
    sdr: 0,
    ds: 0,
    p_gaji: 0,
    p_cuti: 0,
    pulang_awal: 0,
    cuti: 0,
    cuti_ist: 0,
    present_days: 0,
    off_days: 0,
    months_covered: [],
    cutoff,
    sources: {
      recapMonths: [],
      hasDecember: false,
      decemberEndDate: '',
      cutoffDate: cutoff.cutoffDate,
      cutoffLabel: cutoff.label
    }
  };

  let pgTotal = 0;

  const maxRecapMonth = cutoff.enabled ? Math.min(11, cutoff.maxMonth) : 11;
  const monthMap = new Map();
  if (recapsIndex && Number(recapsIndex.year) === numYear && recapsIndex.byNik instanceof Map) {
    const matchedRows = (nik ? recapsIndex.byNik.get(nik) : null)
      || (nameKey && recapsIndex.byName instanceof Map ? recapsIndex.byName.get(nameKey) : null)
      || [];
    for (let i = 0; i < matchedRows.length; i++) {
      const row = matchedRows[i];
      const m = Number(row.month || 0);
      if (m >= 1 && m <= maxRecapMonth) monthMap.set(m, row);
    }
  } else {
    for (const row of (Array.isArray(monthlyRecaps) ? monthlyRecaps : [])) {
      if (Number(row?.year) !== numYear) continue;
      const rowNik = compactNik(row?.norm_nik || row?.employee_no || '');
      const rowName = normKey(row?.employee_name || '');
      const match = (nik && rowNik && rowNik === nik) || (!rowNik && nameKey && rowName === nameKey);
      if (!match) continue;
      const m = Number(row.month || 0);
      if (m >= 1 && m <= maxRecapMonth) {
        monthMap.set(m, row);
      }
    }
  }

  for (let m = 1; m <= maxRecapMonth; m++) {
    const rec = monthMap.get(m);
    if (!rec) continue;
    totals.months_covered.push(m);
    totals.sources.recapMonths.push(m);
    totals.terlambat += Number(rec.t_days ?? rec.T ?? 0);
    totals.mangkir += Number(rec.a_days ?? rec.A ?? 0);
    totals.sdr += Number(rec.s_days ?? rec.S ?? 0);
    totals.ds += Number(rec.ds_days ?? rec.DS ?? 0);
    pgTotal += Math.max(0, Number(rec.i_days ?? rec.I ?? 0) || 0);
    totals.p_cuti += Number(rec.pc_days ?? rec.PC ?? 0);
    totals.pulang_awal += Number(rec.pa_days ?? rec.PA ?? 0);
    totals.cuti += Number(rec.ct_days ?? rec.CT ?? 0);
    totals.cuti_ist += Number(rec.ci_days ?? rec.CI ?? 0);
    totals.present_days += Number(rec.h_days ?? rec.H ?? 0);
    totals.off_days += Number(rec.l_days ?? rec.L ?? 0);
  }

  const includeDecember = !cutoff.enabled || cutoff.maxMonth >= 12;
  if (includeDecember) {
    let decRow = decemberSummaryRow;
    if (!decRow && ((Array.isArray(rawEvents) && rawEvents.length) || (Array.isArray(staffReviews) && staffReviews.length))) {
      const decWin = getStaffPayrollPeriodWindow(`${numYear}-12`, opsSettings || undefined);
      const effEndDate = (cutoff.enabled && cutoff.cutoffDate && cutoff.cutoffDate < decWin.endDate)
        ? cutoff.cutoffDate
        : decWin.endDate;
      if (decWin.startDate <= effEndDate) {
        const report = processStaffAttendancePeriod({
          periodKey: `${numYear}-12`,
          employees: [employee],
          rawEvents,
          existingReviews: staffReviews,
          calendarDays,
          holidaySchedules: conditionalHolidays,
          ...(opsSettings ? { settings: opsSettings } : {}),
          dateRange: { startDate: decWin.startDate, endDate: effEndDate }
        });
        decRow = report?.summaries?.[0] || null;
      }
    }

    if (decRow) {
      let c = decRow.counts || null;
      let hasDec = false;
      let decLastDate = decRow.decWindowEnd || '';

      if (cutoff.enabled && cutoff.cutoffDate && Array.isArray(decRow.days) && decRow.days.length) {
        const filteredCounts = { H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0, CT: 0, CI: 0, PC: 0, L: 0, DS: 0 };
        for (let i = 0; i < decRow.days.length; i++) {
          const d = decRow.days[i];
          if (!d) continue;
          const dIso = String(d.work_date || d.date || '').slice(0, 10);
          if (dIso && dIso > cutoff.cutoffDate) continue;
          if (dIso && (!decLastDate || dIso > decLastDate)) decLastDate = dIso;
          const code = String(d.code || '').trim().toUpperCase();
          if (code && code !== '-' && code !== '—') hasDec = true;
          if (Object.prototype.hasOwnProperty.call(filteredCounts, code)) {
            filteredCounts[code] += 1;
          }
        }
        c = filteredCounts;
      } else if (c) {
        hasDec = (Array.isArray(decRow.days) && decRow.days.some(d => d && d.code && d.code !== '-' && d.code !== '—'))
          || Object.values(c).some(v => Number(v || 0) > 0);
      }

      if (c) {
        if (hasDec) {
          totals.months_covered.push(12);
          totals.sources.hasDecember = true;
          totals.sources.decemberEndDate = decLastDate || cutoff.cutoffDate || `${numYear + 1}-01-05`;
        }
        totals.terlambat += Number(c.T || 0);
        totals.mangkir += Number(c.A || 0);
        totals.sdr += Number(c.S || 0);
        totals.ds += Number(c.DS || 0);
        pgTotal += Math.max(0, Number(c.I || 0) || 0);
        totals.p_cuti += Number(c.PC || 0);
        totals.pulang_awal += Number(c.PA || 0);
        totals.cuti += Number(c.CT || 0);
        totals.cuti_ist += Number(c.CI || 0);
        totals.present_days += Number(c.H || 0);
        totals.off_days += Number(c.L || 0);
      }
    }
  }

  for (const k of ['terlambat', 'mangkir', 'sdr', 'ds', 'p_cuti', 'pulang_awal', 'cuti', 'cuti_ist', 'present_days', 'off_days']) {
    totals[k] = Math.round((Number(totals[k]) || 0) * 100) / 100;
  }
  totals.p_gaji = Math.round(pgTotal * 100) / 100;

  return totals;
}

export function buildPaRecordSummary(record = {}, employee = {}, oneYearAttendance = null, evaluatorMappings = null, paSettings = null) {
  const scores = record?.scores && typeof record.scores === 'object' ? record.scores : {};
  const a1 = clampAspectScore('aspect_1', record?.aspect_1 ?? scores.aspect_1, paSettings);
  const a2 = clampAspectScore('aspect_2', record?.aspect_2 ?? scores.aspect_2, paSettings);
  const a3 = clampAspectScore('aspect_3', record?.aspect_3 ?? scores.aspect_3, paSettings);
  const a4 = clampAspectScore('aspect_4', record?.aspect_4 ?? scores.aspect_4, paSettings);
  const a5 = clampAspectScore('aspect_5', record?.aspect_5 ?? scores.aspect_5, paSettings);

  const recDs = record?.attendance_1yr?.ds;
  const dsVal = (recDs !== null && recDs !== undefined && recDs !== '')
    ? (Number.isFinite(Number(recDs)) ? Number(recDs) : 0)
    : Number(oneYearAttendance?.ds ?? record?.attendance_1yr?.itb ?? oneYearAttendance?.itb ?? 0);

  const recPg = record?.attendance_1yr?.p_gaji;
  const rawPg = (recPg !== null && recPg !== undefined && recPg !== '')
    ? recPg
    : (oneYearAttendance?.p_gaji ?? 0);
  const pgVal = Number.isFinite(Number(rawPg)) ? Number(rawPg) : 0;

  const att = {
    terlambat: Number(record?.attendance_1yr?.terlambat ?? oneYearAttendance?.terlambat ?? 0),
    mangkir: Number(record?.attendance_1yr?.mangkir ?? oneYearAttendance?.mangkir ?? 0),
    sdr: Number(record?.attendance_1yr?.sdr ?? oneYearAttendance?.sdr ?? 0),
    ds: dsVal,
    p_gaji: pgVal,
    p_cuti: Number(record?.attendance_1yr?.p_cuti ?? oneYearAttendance?.p_cuti ?? 0),
    pulang_awal: Number(record?.attendance_1yr?.pulang_awal ?? oneYearAttendance?.pulang_awal ?? 0),
    cuti: Number(record?.attendance_1yr?.cuti ?? oneYearAttendance?.cuti ?? 0),
    cuti_ist: Number(record?.attendance_1yr?.cuti_ist ?? oneYearAttendance?.cuti_ist ?? 0)
  };
  const warnings = {
    tgrn_tertulis: Number(record?.warnings?.tgrn_tertulis || 0),
    sp1: Number(record?.warnings?.sp1 || 0),
    sp2: Number(record?.warnings?.sp2 || 0),
    sp3: Number(record?.warnings?.sp3 || 0)
  };

  const appraisalYear = Number(record?.appraisal_year || 2026);
  const attWithMeta = {
    ...att,
    months_covered: oneYearAttendance?.months_covered || record?.attendance_1yr?.months_covered || null,
    sources: oneYearAttendance?.sources || record?.attendance_1yr?.sources || null
  };
  const disciplineAudit = computeDisciplineAudit(attWithMeta, {
    employee,
    year: appraisalYear,
    paSettings,
    attendanceSources: attWithMeta.sources
  });
  const autoA6 = disciplineAudit.finalScore;
  const a6 = clampAspectScore('aspect_6', record?.aspect_6 ?? scores.aspect_6, paSettings) ?? autoA6;

  const userSubtotal = (a1 || 0) + (a2 || 0) + (a3 || 0) + (a4 || 0) + (a5 || 0);
  const userComplete = [a1, a2, a3, a4, a5].every(v => v !== null);
  const hasAnyScore = [a1, a2, a3, a4, a5].some(v => v !== null);
  const totalScore = userComplete
    ? (userSubtotal + a6)
    : (hasAnyScore ? (userSubtotal + a6) : (record?.total_score !== null && record?.total_score !== undefined ? Number(record.total_score) : null));
  const autoStep = totalScore !== null ? suggestPaStepFromScore(totalScore, paSettings) : '';
  const stepPlus = String(record?.step_plus ?? autoStep).trim() || autoStep;

  const mappedEvaluators = resolveEvaluatorNamesForEmployee(
    {
      employee_no: record?.norm_nik || record?.employee_no || employee?.employee_no || '',
      department: record?.department || employee?.department || ''
    },
    evaluatorMappings
  );
  const rawP1 = String(record?.penilai_1 ?? '').trim();
  const rawP2 = String(record?.penilai_2 ?? '').trim();
  const rawHrd = String(record?.hrd_reviewer ?? '').trim();

  return {
    appraisal_year: appraisalYear,
    employee_id: record?.employee_id || employee?.id || null,
    employee_no: String(record?.employee_no || employee?.employee_no || '').trim(),
    norm_nik: compactNik(record?.norm_nik || record?.employee_no || employee?.employee_no || ''),
    employee_name: String(record?.employee_name || employee?.full_name || '').trim(),
    department: String(record?.department || employee?.department || '').trim(),
    position: String(record?.position || employee?.position || '').trim(),
    company_entity: normalizeCompanyEntity(record?.company_entity || employee?.company_entity || 'MITRA'),
    aspect_1: a1,
    aspect_2: a2,
    aspect_3: a3,
    aspect_4: a4,
    aspect_5: a5,
    aspect_6: a6,
    auto_aspect_6: autoA6,
    discipline_audit: disciplineAudit,
    user_subtotal: userSubtotal,
    user_complete: userComplete,
    total_score: totalScore,
    step_plus: stepPlus,
    attendance_1yr: att,
    warnings,
    prev_year_label: String(record?.prev_year_label || '2025').trim(),
    prev_year_score: String(record?.prev_year_score || '').trim(),
    prev_year_step: String(record?.prev_year_step || '').trim(),
    penilai_1: toProperCaseName(rawP1) || mappedEvaluators.penilai_1 || '',
    penilai_2: toProperCaseName(rawP2) || mappedEvaluators.penilai_2 || '',
    hrd_reviewer: toProperCaseName(rawHrd) || PA_DEFAULT_HRD_REVIEWER,
    status: String(record?.status || 'draft').trim(),
    evaluator_notes: String(record?.evaluator_notes || '').trim(),
    hr_notes: String(record?.hr_notes || '').trim(),
    submitted_at: record?.submitted_at || null,
    finalized_at: record?.finalized_at || null,
    updated_at: record?.updated_at || null
  };
}

export function filterEmployeesForPaScope(employees = [], paScope = { allDepartments: false, departments: [], employeeNiks: [] }) {
  const list = (Array.isArray(employees) ? employees : []).filter(e =>
    e && isEmployeeActive(e) && !/ADMIN/i.test(String(e.employee_no || ''))
  );
  if (paScope?.allDepartments) return list;
  const allowedDepts = new Set(
    (Array.isArray(paScope?.departments) ? paScope.departments : [])
      .map(d => String(d || '').trim().replace(/\s+/g, ' ').toUpperCase())
      .filter(Boolean)
  );
  const allowedNiks = new Set(
    (Array.isArray(paScope?.employeeNiks) ? paScope.employeeNiks : [])
      .map(n => compactNik(n))
      .filter(Boolean)
  );
  if (allowedDepts.has('*')) return list;
  if (!allowedDepts.size && !allowedNiks.size) return [];
  return list.filter(emp => {
    const dept = String(emp.department || '').trim().replace(/\s+/g, ' ').toUpperCase();
    const empNik = compactNik(emp.employee_no || '');
    return (Boolean(dept) && allowedDepts.has(dept)) || (Boolean(empNik) && allowedNiks.has(empNik));
  });
}

export function normalizePaUserScopeKey(account = {}) {
  const candidates = [
    account?.employee_nik,
    account?.employeeNik,
    account?.username,
    account?.userId,
    account?.id
  ];
  for (const raw of candidates) {
    const norm = normalizeLoginIdentifier(raw || '');
    if (norm) return norm;
  }
  return '';
}
