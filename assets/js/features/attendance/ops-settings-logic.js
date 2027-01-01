// Flexible Operational Settings, General Work Schedules, Driver Payroll Rules & Report Signatories

export const DEFAULT_WEEKDAY_OVERTIME_TARIFF = [
  { hours: 0, amount: 0 },
  { hours: 1, amount: 18000 },
  { hours: 1.5, amount: 27000 },
  { hours: 2, amount: 36000 },
  { hours: 2.5, amount: 45000 },
  { hours: 3, amount: 57000 },
  { hours: 3.5, amount: 67500 },
  { hours: 4, amount: 78000 },
  { hours: 4.5, amount: 88500 },
  { hours: 5, amount: 104000 },
  { hours: 5.5, amount: 117000 },
  { hours: 6, amount: 130000 },
  { hours: 6.5, amount: 143000 },
  { hours: 7, amount: 156000 },
  { hours: 7.5, amount: 169000 },
  { hours: 8, amount: 182000 },
  { hours: 8.5, amount: 195000 },
  { hours: 9, amount: 208000 },
  { hours: 9.5, amount: 221000 },
  { hours: 10, amount: 234000 },
  { hours: 10.5, amount: 247000 },
  { hours: 11, amount: 260000 },
  { hours: 11.5, amount: 273000 },
  { hours: 12, amount: 286000 },
  { hours: 12.5, amount: 299000 },
  { hours: 13, amount: 312000 },
  { hours: 13.5, amount: 325000 },
  { hours: 14, amount: 338000 },
  { hours: 14.5, amount: 351000 },
  { hours: 15, amount: 364000 }
];

export const DEFAULT_HOLIDAY_OVERTIME_TARIFF = [
  { hours: 0, amount: 0 },
  { hours: 1, amount: 21000 },
  { hours: 1.5, amount: 31500 },
  { hours: 2, amount: 42000 },
  { hours: 2.5, amount: 52500 },
  { hours: 3, amount: 63000 },
  { hours: 3.5, amount: 73500 },
  { hours: 4, amount: 87000 },
  { hours: 4.5, amount: 99000 },
  { hours: 5, amount: 111000 },
  { hours: 5.5, amount: 123000 },
  { hours: 6, amount: 135000 },
  { hours: 6.5, amount: 147000 },
  { hours: 7, amount: 164000 },
  { hours: 7.5, amount: 178500 },
  { hours: 8, amount: 193000 },
  { hours: 8.5, amount: 207500 },
  { hours: 9, amount: 222000 },
  { hours: 9.5, amount: 236500 },
  { hours: 10, amount: 251000 },
  { hours: 10.5, amount: 265500 },
  { hours: 11, amount: 280000 },
  { hours: 11.5, amount: 294500 },
  { hours: 12, amount: 309000 }
];

export const DEFAULT_CANONICAL_SLOCS = [
  'HR GA',
  'INVENTORY & GUDANG',
  'PURCHASING',
  'PPC INDOOR',
  'PPC OUTDOOR',
  'MAINTENANCE',
  'QC INDOOR',
  'QC OUTDOOR',
  'PRODUKSI INDOOR',
  'PRODUKSI OUTDOOR',
  'R & D',
  'F & A',
  'MARKETING SERVICE',
  'RADIN MITRA LESTARI',
  'FOTOCOPY'
];

export const DEFAULT_SLOC_ALIASES = {
  GUDANG: 'INVENTORY & GUDANG',
  MARKETING: 'MARKETING SERVICE',
  'MARKETING & OPERATION': 'MARKETING SERVICE',
  RADIN: 'RADIN MITRA LESTARI',
  REHOLZ: 'RADIN MITRA LESTARI',
  'PT RADIN MITRA LESTARI': 'RADIN MITRA LESTARI',
  'PT. RADIN MITRA LESTARI': 'RADIN MITRA LESTARI',
  FINANCE: 'F & A',
  'FINANCE & ACCOUNTING': 'F & A',
  'R&D': 'R & D',
  HRGA: 'HR GA',
  'CONSTRUCTION INSTALATION': 'PRODUKSI OUTDOOR'
};

export const DEFAULT_WORK_SCHEDULES = {
  pasuruan: {
    label: 'Home Base Pasuruan (PT MBM)',
    weekdayStart: '07:30',
    weekdayEnd: '17:00',
    saturdayStart: '07:30',
    saturdayEnd: '12:00'
  },
  surabayaJakarta: {
    label: 'Home Base Surabaya & Jakarta (PT MBM)',
    weekdayStart: '08:00',
    weekdayEnd: '17:00',
    saturdayStart: '08:00',
    saturdayEnd: '12:00'
  },
  kilnDryPersonnel: [
    {
      employee_no: 'ST 130116',
      full_name: 'ABD. KHAMID',
      position: 'MMD',
      weekdayStart: '07:00',
      weekdayEnd: '16:30',
      saturdayStart: '07:00',
      saturdayEnd: '11:30',
      notes: 'Jadwal Khusus Per Personil'
    },
    {
      employee_no: 'ST 061105',
      full_name: 'CHOIRIL',
      position: 'MMD',
      weekdayStart: '07:30',
      weekdayEnd: '17:00',
      saturdayStart: '07:30',
      saturdayEnd: '12:00',
      notes: 'Jadwal Khusus Per Personil'
    },
    {
      employee_no: 'ST 061107',
      full_name: 'JUWADI',
      position: 'MMD',
      weekdayStart: '08:00',
      weekdayEnd: '17:30',
      saturdayStart: '08:00',
      saturdayEnd: '12:30',
      notes: 'Jadwal Khusus Per Personil'
    }
  ],
  manualExceptions: [],
  radinPolicy: {
    mode: 'hold_face_clockin',
    notes: 'PT Radin Mitra Lestari menggunakan mesin clock-in wajah dan aturan tersendiri (status hold — siap menyesuaikan kolom pada tahap Staff Reports).'
  }
};

export const STAFF_ATTENDANCE_CODE_ORDER = ['H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'DS', 'PG'];

export const DEFAULT_STAFF_REPORT_TOTAL_COLUMNS = ['S', 'I', 'A', 'T', 'PA', 'CT', 'CI', 'PC', 'L', 'DS'];

export const DEFAULT_STAFF_CODEBOOK = {
  H: 'Hadir',
  S: 'Sakit',
  I: 'Ijin Tidak Masuk Kerja',
  A: 'Mangkir',
  T: 'Terlambat',
  PA: 'Pulang Awal',
  P: 'Piket',
  CT: 'Cuti Tahunan',
  CI: 'Cuti Istimewa',
  PC: 'Potong Cuti',
  L: 'Diliburkan',
  OFF: 'Off / Hari Libur',
  DS: 'Datang Siang',
  PG: 'Potong Gaji'
};

export const ATTENDANCE_CODE_MAPPING_ORDER = [
  'H', 'S', 'I', 'A', 'T', 'PA', 'P', 'CT', 'CI', 'PC', 'L', 'OFF', 'DS', 'PG', 'MENUNGGU_PERSETUJUAN'
];

export const REHOLZ_UNKNOWN_CODE_TARGET_OPTIONS = ['CI', 'I', 'S', 'CT', 'PG', 'A', 'PC', 'RAW'];

export const DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET = 'CI';

export const DEFAULT_ATTENDANCE_CODE_MAPPINGS = {
  H: ['H', 'H_LIBUR', 'HADIR', 'M', 'DL1', 'DL2', 'DL3', 'DL4', 'DLL'],
  S: ['S', 'SDR', 'STD', 'SDR-DL1', 'SDR-DL2', 'SDR-DL3', 'SDR-DL4', 'SDR-DLL'],
  I: ['I', 'ITB', 'BPJS'],
  A: ['A'],
  T: ['T'],
  PA: ['PA'],
  P: ['P', 'P1', 'P2', 'P3', 'P4', 'PL', 'PIKET', 'SDL P', 'SDLP', 'SDL-P', 'SDL_P', 'HOLIDAY DUTY', 'HOLIDAY_DUTY', 'HD'],
  CT: ['CT', 'CUTI', 'CUTI TAHUNAN'],
  CI: ['CI', 'CBA', 'CH', 'CIH', 'CIM', 'CK', 'CKA', 'CKM', 'CKTN', 'CL', 'CM', 'CMA', 'CRM', 'CTPDP', 'CTSPB', 'DLKA1', 'DLKA2', 'DLKA3', 'DLKA4', 'OTL'],
  PC: ['PC'],
  L: ['L', 'SDL1', 'SDL2', 'SDL3', 'SDL4', 'SDLL'],
  OFF: ['O', 'OFF', 'LIBUR', 'DAYOFF', 'DAY OFF'],
  DS: ['DS'],
  PG: ['PG', 'POTONG GAJI', 'POTONG_GAJI'],
  MENUNGGU_PERSETUJUAN: ['MENUNGGU_PERSETUJUAN', 'MENUNGGU PERSETUJUAN', 'PENDING APPROVAL', 'WAITING APPROVAL', 'WAITING', 'MENUNGGU']
};

export function normalizeAttendanceCodeToken(raw = '') {
  return String(raw ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function parseMappingTokenList(val) {
  const arr = Array.isArray(val)
    ? val
    : (typeof val === 'string' ? val.split(/[,;\n\r]+/) : []);
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const tok = normalizeAttendanceCodeToken(item);
    if (!tok || tok === '-' || tok === '—' || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

const _codeMappingsCache = new WeakMap();
let _defaultCodeMappings = null;

export function normalizeAttendanceCodeMappings(raw = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (_defaultCodeMappings) return _defaultCodeMappings;
  } else if (_codeMappingsCache.has(raw)) {
    return _codeMappingsCache.get(raw);
  }
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const explicitKeys = new Set(
    ATTENDANCE_CODE_MAPPING_ORDER.filter(code => src[code] !== undefined)
  );
  const parsedExplicit = new Map();
  const claimed = new Set();

  for (const code of ATTENDANCE_CODE_MAPPING_ORDER) {
    if (!explicitKeys.has(code)) continue;
    const list = [];
    for (const tok of parseMappingTokenList(src[code])) {
      if (claimed.has(tok)) continue;
      claimed.add(tok);
      list.push(tok);
    }
    parsedExplicit.set(code, list);
  }

  const out = {};
  for (const code of ATTENDANCE_CODE_MAPPING_ORDER) {
    if (explicitKeys.has(code)) {
      out[code] = parsedExplicit.get(code) || [];
    } else {
      const defList = DEFAULT_ATTENDANCE_CODE_MAPPINGS[code] || [code];
      out[code] = defList
        .map(normalizeAttendanceCodeToken)
        .filter(tok => tok && !claimed.has(tok));
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    _defaultCodeMappings = out;
  } else {
    _codeMappingsCache.set(raw, out);
  }
  return out;
}

export function getAttendanceCodeMappings(settings = null) {
  const rawMappings = settings?.attendance?.codeMappings ?? settings?.codeMappings ?? null;
  return normalizeAttendanceCodeMappings(rawMappings);
}

const _aliasLookupCache = new WeakMap();
let _defaultAliasLookup = null;

export function buildAttendanceCodeAliasLookup(settingsOrMappings = null) {
  if (!settingsOrMappings || typeof settingsOrMappings !== 'object') {
    if (_defaultAliasLookup) return _defaultAliasLookup;
  } else if (_aliasLookupCache.has(settingsOrMappings)) {
    return _aliasLookupCache.get(settingsOrMappings);
  }
  const isWrappedSettings = Boolean(settingsOrMappings && typeof settingsOrMappings === 'object' && 'attendance' in settingsOrMappings);
  const rawAtt = isWrappedSettings ? settingsOrMappings.attendance : settingsOrMappings;
  const mappings = normalizeAttendanceCodeMappings(rawAtt?.codeMappings ?? rawAtt ?? null);
  const rawUnknown = normalizeAttendanceCodeToken(
    rawAtt?.reholzUnknownCodeTarget ?? DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET
  );
  const unknownReholzTarget = REHOLZ_UNKNOWN_CODE_TARGET_OPTIONS.includes(rawUnknown)
    ? rawUnknown
    : DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET;

  const aliasToCanonical = new Map();
  const setsByCode = new Map();
  for (const targetCode of ATTENDANCE_CODE_MAPPING_ORDER) {
    const list = Array.isArray(mappings[targetCode]) ? mappings[targetCode] : [];
    const set = new Set();
    for (const tok of list) {
      const clean = normalizeAttendanceCodeToken(tok);
      if (!clean) continue;
      set.add(clean);
      if (!aliasToCanonical.has(clean)) {
        aliasToCanonical.set(clean, targetCode);
      }
    }
    setsByCode.set(targetCode, set);
  }
  const result = {
    mappings,
    aliasToCanonical,
    setsByCode,
    unknownReholzTarget
  };
  if (!settingsOrMappings || typeof settingsOrMappings !== 'object') {
    _defaultAliasLookup = result;
  } else {
    _aliasLookupCache.set(settingsOrMappings, result);
  }
  return result;
}


export const DEFAULT_SIGNATORIES = {
  summary: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    rightLabel: 'DISETUJUI',
    rightNik: 'ST 210608',
    rightName: 'DIANA ANITA SARI',
    rightTitle: 'KA. DEPT HR & GA'
  },
  support: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    midLabel: 'DISETUJUI',
    midNik: 'ST 210608',
    midName: 'DIANA ANITA SARI',
    midTitle: 'KA. DEPT HR & GA',
    rightLabel: 'DIKETAHUI',
    rightNik: 'ST 060916',
    rightName: 'ANDRIANTO',
    rightTitle: 'PURCHASING & MAINTENANCE MANAGER'
  },
  indoor: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    midLabel: 'DISETUJUI',
    midNik: 'ST 210608',
    midName: 'DIANA ANITA SARI',
    midTitle: 'KA. DEPT HR & GA',
    rightLabel: 'DIKETAHUI',
    rightNik: 'ST 150701',
    rightName: 'MOHAMMAD SOFI',
    rightTitle: 'KABAG PPC INDOOR'
  },
  outdoor: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    midLabel: 'DISETUJUI',
    midNik: 'ST 210608',
    midName: 'DIANA ANITA SARI',
    midTitle: 'KA. DEPT HR & GA',
    rightLabel: 'DIKETAHUI',
    rightNik: 'ST 110903',
    rightName: 'YOYOK W',
    rightTitle: 'KEPALA DEPARTEMEN PPC OUTDOOR'
  },
  department: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    midLabel: 'DISETUJUI',
    midNik: 'ST 210608',
    midName: 'DIANA ANITA SARI',
    midTitle: 'KA. DEPT HR & GA',
    rightLabel: 'DIKETAHUI',
    rightNik: '',
    rightName: 'DIKETAHUI',
    rightTitle: 'KA. DEPT TERKAIT'
  },
  radin: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    midLabel: 'DISETUJUI',
    midNik: 'ST 210608',
    midName: 'DIANA ANITA SARI',
    midTitle: 'KA. DEPT HR & GA',
    rightLabel: 'DIKETAHUI',
    rightNik: 'ST 000002',
    rightName: 'FLORENCIA IRENA',
    rightTitle: 'PT RADIN MITRA LESTARI'
  },
  checksheet: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    rightLabel: 'MENGETAHUI',
    rightNik: 'ST 210608',
    rightName: 'DIANA ANITA SARI',
    rightTitle: 'KA. DEPT HR & GA'
  },
  staffReport: {
    leftLabel: 'DIBUAT OLEH',
    leftNik: 'ST 260501',
    leftName: 'AYUK NUR KHOTIFAH',
    leftTitle: 'STAFF HR & GA',
    rightLabel: 'DISETUJUI',
    rightNik: 'ST 210608',
    rightName: 'DIANA ANITA SARI',
    rightTitle: 'KA. DEPT HR & GA'
  }
};

export const DEFAULT_PA_RUBRIC_CONFIG = {
  aspects: {
    aspect_1: { kurang: { min: 1, max: 5 }, cukup: { min: 11, max: 15 }, baik: { min: 21, max: 25 } },
    aspect_2: { kurang: { min: 1, max: 5 }, cukup: { min: 11, max: 15 }, baik: { min: 21, max: 25 } },
    aspect_3: { kurang: { min: 1, max: 2 }, cukup: { min: 5, max: 6 }, baik: { min: 9, max: 10 } },
    aspect_4: { kurang: { min: 1, max: 2 }, cukup: { min: 5, max: 6 }, baik: { min: 9, max: 10 } },
    aspect_5: { kurang: { min: 1, max: 2 }, cukup: { min: 5, max: 6 }, baik: { min: 9, max: 10 } },
    aspect_6: { kurang: { min: 1, max: 4 }, cukup: { min: 9, max: 12 }, baik: { min: 17, max: 20 } }
  },
  disiplinRules: {
    tRateKurang: 3.5,
    paRateKurang: 3,
    izinRateKurang: 3,
    aMinKurang: 3,
    tRateBaik: 1.05,
    paRateBaik: 1.05,
    izinRateBaik: 0.25,
    aMaxBaik: 0,
    pgMaxBaik: 0,
    iMaxBaik: 0,
    sp2Sp3TriggersKurang: true,
    tgrnSp1DisallowsBaik: true
  },
  stepThresholds: {
    plus3: 92,
    plus2: 84,
    plus1: 75,
    zero: 65
  },
  cutoffEnabled: true,
  cutoffMonth: 12,
  cutoffDay: 25
};

export const DEFAULT_MEAL_TITIK_GROUPS = [
  { name: 'HR&GA', members: ['DIANA ANITA SARI', 'WENDYS SINAR PRIAMBODO', 'AYUK NUR KOTIFAH', 'SAMSUL HARIYADI'] },
  { name: 'PURCHASING', members: ['ANDRIANTO', 'RORO CICILIA DEWAYANI', 'FIFI NOFITA', 'DEVI SEPTIA NINGSIH', 'ABD. KHAMID', 'CHOIRIL', 'JUWADI'] },
  { name: 'R&D', members: ['DIAN HARI P', 'LUTFIYAN ELFARUDIN', 'SUWARDI', 'DIAH RACHMAWATI', 'DINDA PUNGKY KUSUMANING ATI', 'IIB ASYHADI ACHMADULLOH', 'MOHAMMAD NUR HAYRUBI', 'ZUMROTUL ULA', 'ACHMAD URFANDI', 'BAYU PRIAMBUDI'] },
  { name: 'EXIM - MARKETING', members: ['WAHYU AISYAH', 'VIVI SINTIASARI', 'KOMARUDIN', 'NUR LAILI RAMADHANI', 'MANILLATUL URSIYAH', 'ELISABETH KIRANA ANGESTI PRASETYA'] },
  { name: 'F&A', members: ['MISWANDOKO', 'PRIAGUNG JATMIKO', 'FIRMAN FIRLANA', 'JONI PURWITO', 'CHOIRUL ANAM', 'PRIZKY ZACHARIAS SOPAMENA', 'WINARDIANTO HADI SUSILAH', 'RISCA EVI DAMAYANTI', 'NUR ISTRIAWATI NINGSIH', 'RYAN JONATHAN SUGIHARTO'] },
  { name: 'PPIC OUTDOOR', members: ['YOYOK W', 'MUHAMMAD BURHAN', 'PUTRI RAHMA MAULIDA', 'BOY SAMUEL SUGITANTOEI', 'EKO HERMAWAN', 'SILFI ROIHANAH'] },
  { name: 'GUDANG', members: ['AGNES MARIA MIEKE CANDRA SARI', 'LUKMAN HAKIM', 'AHMAD ALI ASHAR'] },
  { name: 'PPC INDOOR', members: ['EKO WAHYONO', 'CHABIBULLOH', 'MOHAMMAD SOFI', 'MUHAMMAD UMAR FARUQ', 'SUMIDIYANTO', 'WIDYANTO ZAKA FIRMANSYAH', 'DANI CALVIN FERDYANTO', 'RADEN ADI SUSANTO'] },
  { name: 'DRIVER', members: ['BUDI HARTOYO', 'SUGENG PURWANTO', 'SURYANTO', 'TEGUH SUSANTO', 'ACHMAD FAUZI', 'MUHAMMAD FATKHAN', 'M. KHUSEN'] },
  { name: 'QC OUTDOOR', members: ['BUDI SANTOSO', 'AKHMAD SOLIKAN', 'JOKO SETYO SAPUTRO', 'MUHAMMAD RIFKY AMIRULLOH', 'MASKUR', 'KRIS HANDOYO', 'YUSUF DAVID PRATWIJAYA', 'ADAM FEBRIANSYAH', 'SILVESTER DIMAS SENOAJI MARIONO', 'ABDUL AJIS', 'MOKH. NUR FAIZIN', 'NUR HASAN', 'SUYITNO', 'RUDI HARTONO', 'SUNARDI NANANG'] },
  { name: 'QC INDOOR', members: ['AHMAD SAIKHU', 'ROCHAMIM', 'SUTADI', 'HENDIK PUSPITO', 'MOHAMAD ARIF RAHMAN'] }
];

const _mealTitikGroupsCache = new WeakMap();
let _defaultMealTitikGroups = null;
const _titikMemberIndexCache = new WeakMap();

export function normalizeMealTitikGroups(raw = []) {
  const useDefault = !Array.isArray(raw) || raw.length === 0;
  if (useDefault) {
    if (_defaultMealTitikGroups) return _defaultMealTitikGroups;
  } else if (_mealTitikGroupsCache.has(raw)) {
    return _mealTitikGroupsCache.get(raw);
  }
  const src = useDefault ? DEFAULT_MEAL_TITIK_GROUPS : raw;
  const out = [];
  const seenGroup = new Set();
  for (const g of src) {
    if (!g || typeof g !== 'object') continue;
    const name = String(g.name || g.titik || '').trim().toUpperCase();
    if (!name || seenGroup.has(name)) continue;
    seenGroup.add(name);
    const rawMembers = Array.isArray(g.members)
      ? g.members
      : String(g.members || '').split(/[\n,;]+/);
    const members = [];
    const seenM = new Set();
    for (const m of rawMembers) {
      const clean = String(m || '').trim().replace(/\s+/g, ' ').toUpperCase();
      if (!clean || seenM.has(clean)) continue;
      seenM.add(clean);
      members.push(clean);
    }
    out.push({ name, members });
  }
  const result = out.length ? out : structuredClone(DEFAULT_MEAL_TITIK_GROUPS);
  if (useDefault) {
    _defaultMealTitikGroups = result;
  } else {
    _mealTitikGroupsCache.set(raw, result);
  }
  return result;
}

function getTitikMemberIndex(list) {
  if (_titikMemberIndexCache.has(list)) return _titikMemberIndexCache.get(list);
  const byName = new Map();
  const byCompact = new Map();
  for (const grp of list) {
    for (const member of grp.members || []) {
      const cleanMem = String(member || '').trim().replace(/\s+/g, ' ').toUpperCase();
      if (!cleanMem) continue;
      if (!byName.has(cleanMem)) byName.set(cleanMem, grp.name);
      const compactMem = cleanMem.replace(/[^A-Z0-9]/g, '');
      if (compactMem && !byCompact.has(compactMem)) byCompact.set(compactMem, grp.name);
    }
  }
  const idx = { byName, byCompact };
  _titikMemberIndexCache.set(list, idx);
  return idx;
}

export function resolveEmployeeTitikGroupName(empOrRow = {}, titikGroups = DEFAULT_MEAL_TITIK_GROUPS) {
  const nameKey = String(empOrRow?.employee_name || empOrRow?.full_name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  if (nameKey) {
    const list = normalizeMealTitikGroups(titikGroups);
    const { byName, byCompact } = getTitikMemberIndex(list);
    if (byName.has(nameKey)) return byName.get(nameKey);
    const compactName = nameKey.replace(/[^A-Z0-9]/g, '');
    if (compactName && byCompact.has(compactName)) return byCompact.get(compactName);
  }
  const fallbackDept = String(empOrRow?.department || '').trim().toUpperCase() || 'LAINNYA';
  return fallbackDept;
}

export const DEFAULT_DRIVER_PLOTTING_OPTIONS = [
  { code: 'S', section: 'Support' },
  { code: 'I', section: 'Indoor' },
  { code: 'O', section: 'Outdoor' },
  { code: 'R', section: 'Radin' }
];

function toTitleSectionLabel(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === s.toUpperCase() && s.length > 3) {
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  }
  return s;
}

export function normalizeDriverPlottingOptions(rawOptions, fallbackChecksheetCodes = null, fallbackSections = null) {
  const seenCodes = new Set();
  const seenSecs = new Set();
  const out = [];
  const push = (rawCode, rawSec) => {
    const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2);
    const section = String(rawSec || '').trim();
    if (!code || !section) return;
    const secLow = section.toLowerCase();
    if (seenCodes.has(code) || seenSecs.has(secLow)) return;
    seenCodes.add(code);
    seenSecs.add(secLow);
    out.push({ code, section });
  };

  if (Array.isArray(rawOptions) && rawOptions.length) {
    for (const item of rawOptions) {
      if (!item || typeof item !== 'object') continue;
      push(item.code, item.section ?? item.label ?? item.name);
    }
    if (out.length) return out;
  }

  const codeMap = fallbackChecksheetCodes && typeof fallbackChecksheetCodes === 'object'
    ? fallbackChecksheetCodes
    : {};
  const secList = Array.isArray(fallbackSections) && fallbackSections.length
    ? fallbackSections.map(x => String(x || '').trim()).filter(Boolean)
    : [];

  if (secList.length) {
    const secToCode = new Map();
    for (const [k, v] of Object.entries(codeMap)) {
      const ck = String(k || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2);
      const sv = String(v || '').trim().toLowerCase();
      if (ck && sv && !secToCode.has(sv)) secToCode.set(sv, ck);
    }
    for (const sec of secList) {
      const low = sec.toLowerCase();
      let code = secToCode.get(low) || '';
      if (!code) {
        const def = DEFAULT_DRIVER_PLOTTING_OPTIONS.find(d => d.section.toLowerCase() === low);
        code = def?.code || sec.replace(/[^A-Za-z0-9]/g, '').charAt(0).toUpperCase();
      }
      if (seenCodes.has(code)) {
        const clean = sec.toUpperCase().replace(/[^A-Z0-9]/g, '');
        code = clean.slice(0, 2);
      }
      push(code, sec);
    }
    if (out.length) return out;
  }

  if (Object.keys(codeMap).length) {
    for (const [k, v] of Object.entries(codeMap)) {
      const match = DEFAULT_DRIVER_PLOTTING_OPTIONS.find(d => d.section.toLowerCase() === String(v || '').trim().toLowerCase());
      push(k, match ? match.section : toTitleSectionLabel(v));
    }
    if (out.length) return out;
  }

  return DEFAULT_DRIVER_PLOTTING_OPTIONS.map(p => ({ ...p }));
}

export function getDriverPlottingOptions(settings = DEFAULT_OPS_SETTINGS) {
  const drv = settings?.driver && typeof settings.driver === 'object' ? settings.driver : {};
  return normalizeDriverPlottingOptions(drv.plottingOptions, drv.checksheetCodes, drv.sections);
}

export const DEFAULT_OPS_SETTINGS = {
  attendance: {
    timezone: 'Asia/Jakarta',
    cutoffStartDay: 6,
    cutoffEndDay: 5,
    mitraLateCutoffTime: '07:30:59',
    radinLateCutoffTime: '08:00:59',
    lateThresholdMinutes: 1, // >= 1 menit dari jadwal masuk (07:30:59 tepat, 07:31:00 terlambat)
    earlyLeaveThresholdMinutes: 1, // >= 1 menit sebelum jam pulang jadwal -> PA (Pulang Awal)
    lateAndEarlyPriority: 'T', // 'T' | 'PA' saat terlambat dan pulang awal di hari yang sama
    mealThresholdMinutes: 6, // >= 6 menit dari jadwal masuk (07:35:59 dapat uang makan, 07:36:00 tidak)
    mealAllowanceEnabled: true, // master aktif/nonaktif uang makan reguler
    mealAllowanceAmount: 10000, // Rp 10.000 per hari
    earlyLeaveMealForfeitEnabled: true, // Senin-Jumat pulang < earlyLeaveMealCutoffTime uang makan hangus
    earlyLeaveMealCutoffTime: '15:00', // Senin-Jumat pulang < 15:00 uang makan hangus
    saturdayMealEnabled: true, // apakah hari Sabtu bisa mendapat uang makan
    saturdayMealRequireCutoff: true, // jika false, hadir Sabtu otomatis dapat tarif Sabtu tanpa batas jam pulang
    saturdayMealCutoffTime: '15:00', // Sabtu tidak dapat uang makan kecuali pulang >= 15:00
    saturdayMealAllowanceAmount: 7500, // Rp 7.500 jika Sabtu pulang >= 15:00
    holidayMealEnabled: false, // uang makan saat masuk di hari libur/off-day terjadwal
    holidayMealAmount: 10000,
    mealRequireCheckout: true, // wajib memiliki tap masuk & tap pulang lengkap untuk mendapat uang makan
    ekstraMealEnabled: true, // master aktif/nonaktif ekstra meal lembur
    ekstraMealMinHours: 2, // minimal jam lembur untuk blok ekstra meal ke-1
    ekstraMealWeekdayStartTime: '17:00', // anchor jam mulai lembur ekstra meal Senin-Jumat
    ekstraMealSaturdayStartTime: '15:00', // anchor jam mulai lembur ekstra meal Sabtu
    ekstraMealFirst2hAmount: 6000, // blok 2 jam ke-1 (Sen-Jum 17-19, Sab 15-17)
    ekstraMealSecond2hAmount: 6000, // blok 2 jam ke-2 (Sen-Jum 19-21, Sab 17-19)
    ekstraMealThird2hAmount: 8000, // blok 2 jam ke-3 (Sen-Jum 21-23, Sab 19-21)
    ekstraMealNext2hAmount: 10000, // blok 2 jam ke-4 & kelipatan 2 jam berikutnya (23-01, dst)
    mealPeriodStartDay: 5, // 5 = Jumat (0=Min..6=Sab)
    mealPeriodLengthDays: 7, // 7 hari -> Jumat s/d Kamis
    mealAutoOnManualHadir: false, // jika false, manual H tanpa jam masuk butuh override uang makan atau jam masuk <= batas
    mealExceptions: [], // pengecualian permanen per karyawan: tidak dapat (none) atau tarif nominal khusus (custom_amount)
    mealExceptionsManaged: false, // true setelah daftar pengecualian dikelola/disimpan eksplisit dari tabel Settings
    excludedEmployees: [], // pengecualian staff dari antrian & rekap absensi (mis. Direktur)
    reportExclusions: {
      attendance: [],
      mealAllowance: [],
      driverSalary: [],
      driverChecksheet: [],
      holidayDuty: []
    },
    exemptReholzSurabayaFromMeal: true, // kecualikan seluruh karyawan PT Radin Mitra Lestari (ReHolz) Surabaya dari uang makan
    exemptDriverLateFlag: true,
    workingDaysBasis: 26,
    maxPaidDaysCap: 25,
    latePenaltyWeight: 0.25,
    holidayCreditWeight: 0.5,
    warningAbsenceThreshold: 0.05,
    autoMarkNoPunchAs: 'PERLU_PEMERIKSAAN_HR', // 'PERLU_PEMERIKSAAN_HR' | 'A' | 'L'
    preserveConfirmedReviews: true,
    includeHInReportTotals: false,
    staffReportTotalColumns: [...DEFAULT_STAFF_REPORT_TOTAL_COLUMNS],
    reportSummaryShowPg: true,
    reportSummaryShowTotL: true,
    reportSummaryShowH: false,
    reportSummaryShowPot: true,
    reportSummaryShowTotal: false,
    reportPotMultiplier: 0.5,
    reportPotPgMultiplier: 1,
    mealTitikGroups: structuredClone(DEFAULT_MEAL_TITIK_GROUPS),
    sourcePriority: ['mitra_transaksi', 'laporan_absensi_sync', 'mitra_presensi', 'radin_xlsx', 'reholz_live'],
    workSchedules: structuredClone(DEFAULT_WORK_SCHEDULES),
    codebook: { ...DEFAULT_STAFF_CODEBOOK },
    codeMappings: structuredClone(DEFAULT_ATTENDANCE_CODE_MAPPINGS),
    reholzUnknownCodeTarget: DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET
  },
  reholz: {
    enabled: true,
    readerEmployeeId: '',
    readerPin: '',
    readerEmail: '',
    readerPassword: ''
  },
  cuti: {
    defaultAnnualQuota: 12,
    cutiBersamaDeduction: 6,
    enableConfirmationGate: true,
    confirmationDaysThreshold: 40,
    allowCarryOver: false,
    autoConvertPendingToApproved: false
  },
  driver: {
    payrollRulesConfirmed: true,
    requiredPositionKeyword: 'SOPIR',
    excludedDriverNames: ['SIKUS'],
    defaultMonthlyWage: 3675000,
    workingDayDivisor: 25,
    defaultDailyWage: 147000,
    normalWorkHours: 8,
    weekdayNormalHours: 8,
    saturdayNormalHours: 5,
    normalFloorUnitHours: 1,
    overtimeRoundStepHours: 0.5,
    overtimeDeptRoundStepHours: 0.5,
    overtimeDeptRoundingMode: 'largest_remainder', // 'largest_remainder' | 'prioritize_largest'
    overtimeDeptConserveTotal: true,
    overtimeBreakThresholdHours: 8,
    overtimeBreakDeductionHours: 1,
    bpjsDefaultAmount: 207507,
    bpjsPeriodRule: 'period2_only', // 'period2_only' | 'always' | 'none'
    claimDailyBase: 36900,
    claimHoursDivisor: 7,
    bkkFeeRate: 0.10,
    pphFeeRate: 0.02,
    extraWeekdayHalfHourIncrement: 13000,
    extraHolidayHalfHourIncrement: 14500,
    driverMealEnabled: true,
    driverMealAmount: 7500,
    driverMealExcludeHolidays: true,
    driverMealExcludeSaturday: true,
    driverMealAllowSinglePunch: true,
    driverEkstraMealEnabled: false,
    payrollPeriodPresets: ['1-15', '16-end'],
    sections: ['Support', 'Indoor', 'Outdoor', 'Radin'],
    reportLocationLabel: 'PASURUAN',
    plottingOptions: structuredClone(DEFAULT_DRIVER_PLOTTING_OPTIONS),
    checksheetCodes: {
      S: 'SUPPORT',
      I: 'INDOOR',
      O: 'OUTDOOR',
      R: 'RADIN'
    },
    sectionHighlightColor: '#ffff00',
    signatories: structuredClone(DEFAULT_SIGNATORIES),
    weekdayOvertimeTariff: structuredClone(DEFAULT_WEEKDAY_OVERTIME_TARIFF),
    holidayOvertimeTariff: structuredClone(DEFAULT_HOLIDAY_OVERTIME_TARIFF)
  },
  stationery: {
    allowNegativeStock: false,
    requireApprovalForAdjustment: true,
    canonicalSlocs: [...DEFAULT_CANONICAL_SLOCS],
    slocAliases: { ...DEFAULT_SLOC_ALIASES },
    studyWindowMonths: 3,
    purchaseHorizon: '2w',
    safetyStockMultiplier: 1.0,
    fastMovingMinOutQty: 15,
    fastMovingMinFreq: 3,
    mediumMovingMinOutQty: 5,
    scoringMode: 'legacy_excel',
    scoringWeightQty: 0.6,
    scoringWeightFreq: 0.4,
    frequencyTiers: {
      veryFastMaxRank: 10,
      veryFastLabel: 'Very Fast Moving',
      fastMaxRank: 30,
      fastLabel: 'Fast Moving',
      slowMaxRank: 50,
      slowLabel: 'Slow Moving',
      verySlowLabel: 'Very Slow Moving'
    },
    prConfig: {
      prTitle: 'PURCHASE REQUISITION',
      attachmentTitle: 'LAMPIRAN PURCHASE REQUISITION',
      draftPrefix: 'PR',
      defaultDraftTitle: 'Purchase Requisition ATK',
      locationLabel: 'Pasuruan',
      preparedLabel: 'Dibuat oleh,',
      approvedLabel: 'Menyetujui,',
      showApprovedSignature: false,
      signatureLayout: 'columns',
      defaultPreparedNik: 'ST 260501',
      defaultPreparedName: 'AYUK NUR KHOTIFAH',
      defaultPreparedTitle: 'STAFF HR & GA',
      defaultApprovedNik: '',
      defaultApprovedName: 'SAMSUL HARIYADI',
      defaultApprovedTitle: 'HR & GA MANAGER',
      qtyPrintMode: 'purchase_unit'
    }
  },
  pa: structuredClone(DEFAULT_PA_RUBRIC_CONFIG)
};

function sanitizeNum(val, fallback, min = -Infinity, max = Infinity) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeTimeHms(val, fallback) {
  const raw = String(val || '').trim();
  if (/^\d{2}:\d{2}:\d{2}$/.test(raw)) return raw;
  if (/^\d{2}:\d{2}$/.test(raw)) return `${raw}:59`;
  return fallback;
}

function sanitizeTimeHm(val, fallback) {
  const raw = String(val || '').trim();
  const m = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return fallback;
  return `${String(Math.min(23, Math.max(0, Number(m[1])))).padStart(2, '0')}:${String(Math.min(59, Math.max(0, Number(m[2])))).padStart(2, '0')}`;
}

function normalizeTariffRows(rows, fallback) {
  if (!Array.isArray(rows) || !rows.length) return structuredClone(fallback);
  const cleaned = rows
    .map(r => ({
      hours: sanitizeNum(r?.hours, -1, 0, 24),
      amount: Math.round(sanitizeNum(r?.amount, -1, 0))
    }))
    .filter(r => r.hours >= 0 && r.amount >= 0)
    .sort((a, b) => a.hours - b.hours);
  return cleaned.length ? cleaned : structuredClone(fallback);
}

function normalizeWorkSchedules(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const def = DEFAULT_WORK_SCHEDULES;
  const normBlock = (blk, fb) => ({
    label: String(blk?.label || fb.label).trim() || fb.label,
    weekdayStart: sanitizeTimeHm(blk?.weekdayStart, fb.weekdayStart),
    weekdayEnd: sanitizeTimeHm(blk?.weekdayEnd, fb.weekdayEnd),
    saturdayStart: sanitizeTimeHm(blk?.saturdayStart, fb.saturdayStart),
    saturdayEnd: sanitizeTimeHm(blk?.saturdayEnd, fb.saturdayEnd)
  });
  const rawCustomPersonnel = Array.isArray(src.customPersonnel)
    ? src.customPersonnel
    : (Array.isArray(src.kilnDryPersonnel) ? src.kilnDryPersonnel : null);
  const kiln = rawCustomPersonnel
    ? rawCustomPersonnel
        .filter(x => x && (x.employee_no || x.full_name))
        .map(x => ({
          employee_no: String(x.employee_no || '').trim(),
          full_name: String(x.full_name || '').trim(),
          position: String(x.position || '').trim(),
          ...(x.homeBase ? { homeBase: String(x.homeBase).trim() } : {}),
          weekdayStart: sanitizeTimeHm(x.weekdayStart, '07:30'),
          weekdayEnd: sanitizeTimeHm(x.weekdayEnd, '17:00'),
          saturdayStart: sanitizeTimeHm(x.saturdayStart, '07:30'),
          saturdayEnd: sanitizeTimeHm(x.saturdayEnd, '12:00'),
          notes: String(x.notes || '').trim()
        }))
    : structuredClone(def.kilnDryPersonnel);
  const exceptions = Array.isArray(src.manualExceptions)
    ? src.manualExceptions
        .filter(x => x && (x.employee_no || x.full_name))
        .map((x, idx) => ({
          id: String(x.id || `exc-${idx + 1}`).trim(),
          employee_no: String(x.employee_no || '').trim(),
          full_name: String(x.full_name || '').trim(),
          homeBase: String(x.homeBase || 'CUSTOM').trim(),
          weekdayStart: sanitizeTimeHm(x.weekdayStart, '07:30'),
          weekdayEnd: sanitizeTimeHm(x.weekdayEnd, '17:00'),
          saturdayStart: sanitizeTimeHm(x.saturdayStart, '07:30'),
          saturdayEnd: sanitizeTimeHm(x.saturdayEnd, '12:00'),
          reason: String(x.reason || '').trim()
        }))
    : [];
  return {
    pasuruan: normBlock(src.pasuruan, def.pasuruan),
    surabayaJakarta: normBlock(src.surabayaJakarta, def.surabayaJakarta),
    kilnDryPersonnel: kiln,
    manualExceptions: exceptions,
    radinPolicy: {
      mode: String(src.radinPolicy?.mode || def.radinPolicy.mode).trim(),
      notes: String(src.radinPolicy?.notes || def.radinPolicy.notes).trim()
    }
  };
}

export function normalizeMealExceptions(raw = []) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(x => x && (x.employee_no || x.employeeNo || x.full_name || x.fullName))
    .map((x, idx) => ({
      id: String(x.id || `mexc-${idx + 1}`).trim(),
      employee_no: String(x.employee_no ?? x.employeeNo ?? '').trim(),
      full_name: String(x.full_name ?? x.fullName ?? '').trim(),
      mode: x.mode === 'custom_amount' ? 'custom_amount' : 'none',
      weekdayAmount: Math.round(sanitizeNum(x.weekdayAmount, 0, 0, 1000000)),
      saturdayAmount: Math.round(sanitizeNum(x.saturdayAmount, 0, 0, 1000000)),
      includeEkstraMeal: Boolean(x.includeEkstraMeal),
      excludeAttendance: Boolean(x.excludeAttendance ?? x.excludeFromAttendance),
      reason: String(x.reason || '').trim(),
      ...(x.autoRule ? { autoRule: String(x.autoRule).trim() } : {})
    }));
}

export function normalizeExcludedAttendanceEmployees(raw = []) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach((x, idx) => {
    if (!x) return;
    const empNo = typeof x === 'string' ? x.trim() : String(x.employee_no ?? x.employeeNo ?? '').trim();
    const fullName = typeof x === 'string' ? '' : String(x.full_name ?? x.fullName ?? '').trim();
    if (!empNo && !fullName) return;
    const key = empNo.toUpperCase().replace(/[^A-Z0-9]/g, '') || fullName.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      id: String((typeof x === 'object' ? x.id : '') || `exatt-${idx + 1}`).trim(),
      employee_no: empNo,
      full_name: fullName,
      reason: typeof x === 'object' ? String(x.reason || '').trim() : ''
    });
  });
  return out;
}

export const REPORT_EXCLUSION_KEYS = [
  { key: 'attendance', label: 'Daily Attendance Conclusion' },
  { key: 'mealAllowance', label: 'Meal Allowance' },
  { key: 'driverChecksheet', label: "Driver's Time Checksheets" },
  { key: 'driverSalary', label: 'Driver Cost Summary' },
  { key: 'holidayDuty', label: 'Holiday Duty' }
];

export function normalizeReportExclusions(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const meta of REPORT_EXCLUSION_KEYS) {
    out[meta.key] = normalizeExcludedAttendanceEmployees(src[meta.key]);
  }
  return out;
}

function normalizeSignatories(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const def = DEFAULT_SIGNATORIES;
  const normTwo = (inp, fb) => ({
    leftLabel: String(inp?.leftLabel || fb.leftLabel).trim(),
    leftNik: String(inp?.leftNik ?? fb.leftNik).trim(),
    leftName: String(inp?.leftName || fb.leftName).trim(),
    leftTitle: String(inp?.leftTitle || fb.leftTitle).trim(),
    rightLabel: String(inp?.rightLabel || fb.rightLabel).trim(),
    rightNik: String(inp?.rightNik ?? fb.rightNik).trim(),
    rightName: String(inp?.rightName || fb.rightName).trim(),
    rightTitle: String(inp?.rightTitle || fb.rightTitle).trim()
  });
  const normThree = (inp, fb, legacyTwo = null) => {
    const merged = inp && typeof inp === 'object'
      ? inp
      : (legacyTwo && typeof legacyTwo === 'object'
          ? {
              leftLabel: legacyTwo.leftLabel || fb.leftLabel,
              leftNik: legacyTwo.leftNik ?? fb.leftNik,
              leftName: legacyTwo.leftName || fb.leftName,
              leftTitle: legacyTwo.leftTitle || fb.leftTitle,
              midLabel: legacyTwo.rightLabel || fb.midLabel,
              midNik: legacyTwo.rightNik ?? fb.midNik,
              midName: legacyTwo.rightName || fb.midName,
              midTitle: legacyTwo.rightTitle || fb.midTitle
            }
          : {});
    return {
      leftLabel: String(merged.leftLabel || fb.leftLabel).trim(),
      leftNik: String(merged.leftNik ?? fb.leftNik).trim(),
      leftName: String(merged.leftName || fb.leftName).trim(),
      leftTitle: String(merged.leftTitle || fb.leftTitle).trim(),
      midLabel: String(merged.midLabel || fb.midLabel).trim(),
      midNik: String(merged.midNik ?? fb.midNik).trim(),
      midName: String(merged.midName || fb.midName).trim(),
      midTitle: String(merged.midTitle || fb.midTitle).trim(),
      rightLabel: String(merged.rightLabel || fb.rightLabel).trim(),
      rightNik: String(merged.rightNik ?? fb.rightNik).trim(),
      rightName: String(merged.rightName || fb.rightName).trim(),
      rightTitle: String(merged.rightTitle || fb.rightTitle).trim()
    };
  };
  const support = normThree(src.support, def.support, src.department);
  const indoor = normThree(src.indoor, def.indoor, src.department);
  const outdoor = normThree(src.outdoor, def.outdoor, src.department);
  return {
    summary: normTwo(src.summary, def.summary),
    support,
    indoor,
    outdoor,
    department: normThree(src.department, support),
    radin: normThree(src.radin, def.radin),
    checksheet: normTwo(src.checksheet, def.checksheet),
    staffReport: normTwo(src.staffReport, def.staffReport)
  };
}

export function normalizePaSettings(rawPa = {}) {
  const src = rawPa && typeof rawPa === 'object' ? rawPa : {};
  const def = DEFAULT_PA_RUBRIC_CONFIG;
  const srcAspects = src.aspects && typeof src.aspects === 'object' ? src.aspects : {};
  const aspects = {};
  for (const [key, fb] of Object.entries(def.aspects)) {
    const inp = srcAspects[key] && typeof srcAspects[key] === 'object' ? srcAspects[key] : {};
    const kMin = Math.round(sanitizeNum(inp.kurang?.min, fb.kurang.min, 0, 100));
    const kMax = Math.max(kMin, Math.round(sanitizeNum(inp.kurang?.max, fb.kurang.max, kMin, 100)));
    const cMin = Math.max(kMax + 1, Math.round(sanitizeNum(inp.cukup?.min, fb.cukup.min, 0, 100)));
    const cMax = Math.max(cMin, Math.round(sanitizeNum(inp.cukup?.max, fb.cukup.max, cMin, 100)));
    const bMin = Math.max(cMax + 1, Math.round(sanitizeNum(inp.baik?.min, fb.baik.min, 0, 100)));
    const bMax = Math.max(bMin, Math.round(sanitizeNum(inp.baik?.max, fb.baik.max, bMin, 100)));
    aspects[key] = {
      kurang: { min: kMin, max: kMax },
      cukup: { min: cMin, max: cMax },
      baik: { min: bMin, max: bMax }
    };
  }
  const dr = src.disiplinRules && typeof src.disiplinRules === 'object' ? src.disiplinRules : {};
  const defDr = def.disiplinRules;
  const st = src.stepThresholds && typeof src.stepThresholds === 'object' ? src.stepThresholds : {};
  const defSt = def.stepThresholds;
  const zero = Math.round(sanitizeNum(st.zero, defSt.zero, 0, 100));
  const plus1 = Math.max(zero + 1, Math.round(sanitizeNum(st.plus1, defSt.plus1, 0, 100)));
  const plus2 = Math.max(plus1 + 1, Math.round(sanitizeNum(st.plus2, defSt.plus2, 0, 100)));
  const plus3 = Math.max(plus2 + 1, Math.round(sanitizeNum(st.plus3, defSt.plus3, 0, 100)));
  return {
    aspects,
    disiplinRules: {
      tRateKurang: sanitizeNum(dr.tRateKurang, defDr.tRateKurang, 0.1, 31),
      paRateKurang: sanitizeNum(dr.paRateKurang, defDr.paRateKurang, 0.1, 31),
      izinRateKurang: sanitizeNum(dr.izinRateKurang, defDr.izinRateKurang, 0.1, 31),
      aMinKurang: Math.round(sanitizeNum(dr.aMinKurang, defDr.aMinKurang, 1, 365)),
      tRateBaik: sanitizeNum(dr.tRateBaik, defDr.tRateBaik, 0, 31),
      paRateBaik: sanitizeNum(dr.paRateBaik, defDr.paRateBaik, 0, 31),
      izinRateBaik: sanitizeNum(dr.izinRateBaik, defDr.izinRateBaik, 0, 31),
      aMaxBaik: Math.round(sanitizeNum(dr.aMaxBaik, defDr.aMaxBaik, 0, 365)),
      pgMaxBaik: Math.round(sanitizeNum(dr.pgMaxBaik, defDr.pgMaxBaik, 0, 365)),
      iMaxBaik: Math.round(sanitizeNum(dr.iMaxBaik, defDr.iMaxBaik, 0, 365)),
      sp2Sp3TriggersKurang: dr.sp2Sp3TriggersKurang !== false,
      tgrnSp1DisallowsBaik: dr.tgrnSp1DisallowsBaik !== false
    },
    stepThresholds: { plus3, plus2, plus1, zero },
    cutoffEnabled: src.cutoffEnabled !== false,
    cutoffMonth: Math.round(sanitizeNum(src.cutoffMonth, def.cutoffMonth, 1, 12)),
    cutoffDay: Math.round(sanitizeNum(src.cutoffDay, def.cutoffDay, 1, 31))
  };
}

const _normOpsSettingsCache = new WeakMap();
let _defaultNormOpsSettings = null;

export function normalizeOpsSettings(raw = {}) {
  const isObj = Boolean(raw && typeof raw === 'object');
  if (!isObj) {
    if (_defaultNormOpsSettings) return _defaultNormOpsSettings;
  } else {
    if (raw._isNormalizedOpsSettings === true) return raw;
    if (_normOpsSettingsCache.has(raw)) return _normOpsSettingsCache.get(raw);
  }
  const src = isObj ? raw : {};
  const att = src.attendance || {};
  const cuti = src.cuti || {};
  const drv = src.driver || {};
  const stk = src.stationery || {};
  const paCfg = normalizePaSettings(src.pa || {});

  const defAtt = DEFAULT_OPS_SETTINGS.attendance;
  const defCuti = DEFAULT_OPS_SETTINGS.cuti;
  const defDrv = DEFAULT_OPS_SETTINGS.driver;
  const defStk = DEFAULT_OPS_SETTINGS.stationery;

  const monthlyWage = Math.round(sanitizeNum(drv.defaultMonthlyWage, defDrv.defaultMonthlyWage, 100000));
  const divisor = sanitizeNum(drv.workingDayDivisor, defDrv.workingDayDivisor, 1, 31);
  const weekdayNormalHours = sanitizeNum(drv.weekdayNormalHours ?? drv.normalWorkHours, defDrv.weekdayNormalHours, 1, 16);

  const normalizedCodebook = {};
  const legacyLabelUpgrades = {
    I: { 'Ijin tidak masuk kerja': DEFAULT_STAFF_CODEBOOK.I },
    CT: { Cuti: DEFAULT_STAFF_CODEBOOK.CT },
    DS: { 'DATANG SIANG': DEFAULT_STAFF_CODEBOOK.DS }
  };
  for (const code of [...STAFF_ATTENDANCE_CODE_ORDER, 'OFF']) {
    const rawLbl = String(att.codebook?.[code] || DEFAULT_STAFF_CODEBOOK[code] || '').trim();
    normalizedCodebook[code] = legacyLabelUpgrades[code]?.[rawLbl] || rawLbl || DEFAULT_STAFF_CODEBOOK[code];
  }
  const hasV34SummarySchema = att.reportSummaryShowPg !== undefined || att.reportPotPgMultiplier !== undefined;
  const includeHInReportTotals = Boolean(att.includeHInReportTotals);
  const defaultCols = includeHInReportTotals
    ? ['H', ...DEFAULT_STAFF_REPORT_TOTAL_COLUMNS]
    : [...DEFAULT_STAFF_REPORT_TOTAL_COLUMNS];
  const rawColsInit = Array.isArray(att.staffReportTotalColumns)
    ? [...new Set(att.staffReportTotalColumns.map(c => String(c || '').trim().toUpperCase()).filter(c => STAFF_ATTENDANCE_CODE_ORDER.includes(c)))]
    : [];
  let rawCols = rawColsInit;
  if (rawCols.length && (!rawCols.includes('CI') || !rawCols.includes('PC'))) {
    const withNewCodes = [...rawCols];
    const insertAnchor = withNewCodes.indexOf('CT');
    const missing = ['CI', 'PC'].filter(c => !withNewCodes.includes(c));
    if (insertAnchor >= 0) {
      withNewCodes.splice(insertAnchor + 1, 0, ...missing);
    } else {
      withNewCodes.push(...missing);
    }
    rawCols = withNewCodes;
  }

  const normalizedResult = {
    attendance: {
      timezone: String(att.timezone || defAtt.timezone).trim() || 'Asia/Jakarta',
      cutoffStartDay: Math.round(sanitizeNum(att.cutoffStartDay, defAtt.cutoffStartDay, 1, 28)),
      cutoffEndDay: Math.round(sanitizeNum(att.cutoffEndDay, defAtt.cutoffEndDay, 1, 28)),
      mitraLateCutoffTime: sanitizeTimeHms(att.mitraLateCutoffTime, defAtt.mitraLateCutoffTime),
      radinLateCutoffTime: sanitizeTimeHms(att.radinLateCutoffTime, defAtt.radinLateCutoffTime),
      lateThresholdMinutes: Math.round(sanitizeNum(att.lateThresholdMinutes, defAtt.lateThresholdMinutes, 0, 120)),
      earlyLeaveThresholdMinutes: Math.round(sanitizeNum(att.earlyLeaveThresholdMinutes, defAtt.earlyLeaveThresholdMinutes, 0, 240)),
      lateAndEarlyPriority: att.lateAndEarlyPriority === 'PA' ? 'PA' : 'T',
      mealThresholdMinutes: Math.round(sanitizeNum(att.mealThresholdMinutes, defAtt.mealThresholdMinutes, 1, 180)),
      mealAllowanceEnabled: att.mealAllowanceEnabled !== false,
      mealAllowanceAmount: Math.round(sanitizeNum(att.mealAllowanceAmount, defAtt.mealAllowanceAmount, 0, 1000000)),
      earlyLeaveMealForfeitEnabled: att.earlyLeaveMealForfeitEnabled !== false,
      earlyLeaveMealCutoffTime: sanitizeTimeHm(att.earlyLeaveMealCutoffTime, defAtt.earlyLeaveMealCutoffTime),
      saturdayMealEnabled: att.saturdayMealEnabled !== false,
      saturdayMealRequireCutoff: att.saturdayMealRequireCutoff !== false,
      saturdayMealCutoffTime: sanitizeTimeHm(att.saturdayMealCutoffTime, defAtt.saturdayMealCutoffTime),
      saturdayMealAllowanceAmount: Math.round(sanitizeNum(att.saturdayMealAllowanceAmount, defAtt.saturdayMealAllowanceAmount, 0, 1000000)),
      holidayMealEnabled: Boolean(att.holidayMealEnabled),
      holidayMealAmount: Math.round(sanitizeNum(att.holidayMealAmount, defAtt.holidayMealAmount, 0, 1000000)),
      mealRequireCheckout: att.mealRequireCheckout !== false,
      ekstraMealEnabled: att.ekstraMealEnabled !== false,
      ekstraMealMinHours: sanitizeNum(att.ekstraMealMinHours, defAtt.ekstraMealMinHours, 0.5, 12),
      ekstraMealWeekdayStartTime: sanitizeTimeHm(att.ekstraMealWeekdayStartTime, defAtt.ekstraMealWeekdayStartTime),
      ekstraMealSaturdayStartTime: sanitizeTimeHm(att.ekstraMealSaturdayStartTime, defAtt.ekstraMealSaturdayStartTime),
      ...(() => {
        const isLegacy3Tier = att.ekstraMealThird2hAmount === undefined && Number(att.ekstraMealSecond2hAmount) === 8000;
        return {
          ekstraMealFirst2hAmount: Math.round(sanitizeNum(att.ekstraMealFirst2hAmount, defAtt.ekstraMealFirst2hAmount, 0, 1000000)),
          ekstraMealSecond2hAmount: isLegacy3Tier
            ? defAtt.ekstraMealSecond2hAmount
            : Math.round(sanitizeNum(att.ekstraMealSecond2hAmount, defAtt.ekstraMealSecond2hAmount, 0, 1000000)),
          ekstraMealThird2hAmount: isLegacy3Tier
            ? defAtt.ekstraMealThird2hAmount
            : Math.round(sanitizeNum(att.ekstraMealThird2hAmount, defAtt.ekstraMealThird2hAmount, 0, 1000000)),
          ekstraMealNext2hAmount: Math.round(sanitizeNum(att.ekstraMealNext2hAmount, defAtt.ekstraMealNext2hAmount, 0, 1000000))
        };
      })(),
      mealPeriodStartDay: Math.round(sanitizeNum(att.mealPeriodStartDay, defAtt.mealPeriodStartDay, 0, 6)),
      mealPeriodLengthDays: Math.round(sanitizeNum(att.mealPeriodLengthDays, defAtt.mealPeriodLengthDays, 1, 14)),
      mealAutoOnManualHadir: Boolean(att.mealAutoOnManualHadir),
      mealExceptions: normalizeMealExceptions(att.mealExceptions),
      mealExceptionsManaged: Boolean(att.mealExceptionsManaged),
      excludedEmployees: normalizeExcludedAttendanceEmployees(att.excludedEmployees),
      reportExclusions: normalizeReportExclusions(att.reportExclusions),
      exemptReholzSurabayaFromMeal: att.exemptReholzSurabayaFromMeal !== false,
      exemptDriverLateFlag: att.exemptDriverLateFlag !== false,
      workingDaysBasis: sanitizeNum(att.workingDaysBasis, defAtt.workingDaysBasis, 1, 31),
      maxPaidDaysCap: sanitizeNum(att.maxPaidDaysCap, defAtt.maxPaidDaysCap, 1, 31),
      latePenaltyWeight: sanitizeNum(att.latePenaltyWeight, defAtt.latePenaltyWeight, 0, 2),
      holidayCreditWeight: sanitizeNum(att.holidayCreditWeight, defAtt.holidayCreditWeight, 0, 2),
      warningAbsenceThreshold: sanitizeNum(att.warningAbsenceThreshold, defAtt.warningAbsenceThreshold, 0, 1),
      autoMarkNoPunchAs: ['A', 'L', 'PERLU_PEMERIKSAAN_HR'].includes(att.autoMarkNoPunchAs)
        ? att.autoMarkNoPunchAs
        : 'PERLU_PEMERIKSAAN_HR',
      preserveConfirmedReviews: att.preserveConfirmedReviews !== false,
      includeHInReportTotals,
      staffReportTotalColumns: rawCols.length ? rawCols : defaultCols,
      reportSummaryShowPg: hasV34SummarySchema ? att.reportSummaryShowPg !== false : true,
      reportSummaryShowTotL: att.reportSummaryShowTotL !== false,
      reportSummaryShowH: hasV34SummarySchema ? Boolean(att.reportSummaryShowH) : false,
      reportSummaryShowPot: att.reportSummaryShowPot !== false,
      reportSummaryShowTotal: hasV34SummarySchema ? Boolean(att.reportSummaryShowTotal) : false,
      reportPotMultiplier: sanitizeNum(att.reportPotMultiplier, defAtt.reportPotMultiplier, 0, 5),
      reportPotPgMultiplier: sanitizeNum(att.reportPotPgMultiplier, defAtt.reportPotPgMultiplier, 0, 5),
      mealTitikGroups: normalizeMealTitikGroups(att.mealTitikGroups),
      sourcePriority: Array.isArray(att.sourcePriority) && att.sourcePriority.length
        ? att.sourcePriority.map(s => String(s || '').trim()).filter(Boolean)
        : [...defAtt.sourcePriority],
      workSchedules: normalizeWorkSchedules(att.workSchedules),
      codebook: normalizedCodebook,
      codeMappings: normalizeAttendanceCodeMappings(att.codeMappings),
      reholzUnknownCodeTarget: REHOLZ_UNKNOWN_CODE_TARGET_OPTIONS.includes(normalizeAttendanceCodeToken(att.reholzUnknownCodeTarget || ''))
        ? normalizeAttendanceCodeToken(att.reholzUnknownCodeTarget)
        : DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET
    },
    cuti: {
      defaultAnnualQuota: Math.round(sanitizeNum(cuti.defaultAnnualQuota, defCuti.defaultAnnualQuota, 0, 60)),
      cutiBersamaDeduction: Math.round(sanitizeNum(cuti.cutiBersamaDeduction, defCuti.cutiBersamaDeduction, 0, 30)),
      enableConfirmationGate: cuti.enableConfirmationGate !== false,
      confirmationDaysThreshold: Math.round(sanitizeNum(cuti.confirmationDaysThreshold, defCuti.confirmationDaysThreshold, 0, 365)),
      allowCarryOver: Boolean(cuti.allowCarryOver),
      autoConvertPendingToApproved: false
    },
    driver: {
      payrollRulesConfirmed: drv.payrollRulesConfirmed !== false,
      requiredPositionKeyword: String(drv.requiredPositionKeyword || defDrv.requiredPositionKeyword).trim().toUpperCase() || 'SOPIR',
      excludedDriverNames: Array.isArray(drv.excludedDriverNames)
        ? drv.excludedDriverNames.map(s => String(s || '').trim().toUpperCase()).filter(Boolean)
        : [...defDrv.excludedDriverNames],
      defaultMonthlyWage: monthlyWage,
      workingDayDivisor: divisor,
      defaultDailyWage: Math.round(sanitizeNum(drv.defaultDailyWage, Math.round(monthlyWage / divisor), 1000)),
      normalWorkHours: weekdayNormalHours,
      weekdayNormalHours,
      saturdayNormalHours: sanitizeNum(drv.saturdayNormalHours, defDrv.saturdayNormalHours, 1, 12),
      normalFloorUnitHours: sanitizeNum(drv.normalFloorUnitHours, defDrv.normalFloorUnitHours, 0.5, 4),
      overtimeRoundStepHours: sanitizeNum(drv.overtimeRoundStepHours, defDrv.overtimeRoundStepHours, 0.25, 1),
      overtimeDeptRoundStepHours: sanitizeNum(drv.overtimeDeptRoundStepHours, defDrv.overtimeDeptRoundStepHours, 0.25, 1),
      overtimeDeptRoundingMode: ['largest_remainder', 'prioritize_largest'].includes(drv.overtimeDeptRoundingMode)
        ? drv.overtimeDeptRoundingMode
        : defDrv.overtimeDeptRoundingMode,
      overtimeDeptConserveTotal: drv.overtimeDeptConserveTotal !== false,
      overtimeBreakThresholdHours: sanitizeNum(drv.overtimeBreakThresholdHours, defDrv.overtimeBreakThresholdHours, 1, 24),
      overtimeBreakDeductionHours: sanitizeNum(drv.overtimeBreakDeductionHours, defDrv.overtimeBreakDeductionHours, 0, 4),
      bpjsDefaultAmount: Math.round(sanitizeNum(drv.bpjsDefaultAmount, defDrv.bpjsDefaultAmount, 0)),
      bpjsPeriodRule: ['period2_only', 'always', 'none'].includes(drv.bpjsPeriodRule) ? drv.bpjsPeriodRule : defDrv.bpjsPeriodRule,
      claimDailyBase: Math.round(sanitizeNum(drv.claimDailyBase, defDrv.claimDailyBase, 0)),
      claimHoursDivisor: sanitizeNum(drv.claimHoursDivisor, defDrv.claimHoursDivisor, 1, 24),
      bkkFeeRate: sanitizeNum(drv.bkkFeeRate, defDrv.bkkFeeRate, 0, 1),
      pphFeeRate: sanitizeNum(drv.pphFeeRate, defDrv.pphFeeRate, 0, 1),
      extraWeekdayHalfHourIncrement: Math.round(sanitizeNum(drv.extraWeekdayHalfHourIncrement, defDrv.extraWeekdayHalfHourIncrement, 0)),
      extraHolidayHalfHourIncrement: Math.round(sanitizeNum(drv.extraHolidayHalfHourIncrement, defDrv.extraHolidayHalfHourIncrement, 0)),
      driverMealEnabled: drv.driverMealEnabled !== false,
      driverMealAmount: Math.round(sanitizeNum(drv.driverMealAmount, defDrv.driverMealAmount, 0, 500000)),
      driverMealExcludeHolidays: drv.driverMealExcludeHolidays !== false,
      driverMealExcludeSaturday: drv.driverMealExcludeSaturday !== false,
      driverMealAllowSinglePunch: drv.driverMealAllowSinglePunch !== false,
      driverEkstraMealEnabled: Boolean(drv.driverEkstraMealEnabled),
      payrollPeriodPresets: Array.isArray(drv.payrollPeriodPresets) && drv.payrollPeriodPresets.length
        ? drv.payrollPeriodPresets
        : [...defDrv.payrollPeriodPresets],
      ...(() => {
        const plottingOptions = normalizeDriverPlottingOptions(
          drv.plottingOptions,
          {
            ...defDrv.checksheetCodes,
            ...(drv.checksheetCodes && typeof drv.checksheetCodes === 'object' ? drv.checksheetCodes : {})
          },
          Array.isArray(drv.sections) && drv.sections.length
            ? drv.sections
            : (Array.isArray(drv.plottingOptions) && drv.plottingOptions.length ? null : defDrv.sections)
        );
        return {
          plottingOptions,
          sections: plottingOptions.map(p => p.section),
          checksheetCodes: Object.fromEntries(plottingOptions.map(p => [p.code, p.section.toUpperCase()]))
        };
      })(),
      reportLocationLabel: String(drv.reportLocationLabel || defDrv.reportLocationLabel).trim().toUpperCase() || 'PASURUAN',
      sectionHighlightColor: /^#[0-9a-fA-F]{3,8}$/.test(String(drv.sectionHighlightColor || '').trim())
        ? String(drv.sectionHighlightColor).trim()
        : (drv.sectionHighlightColor === '' ? '' : defDrv.sectionHighlightColor),
      signatories: normalizeSignatories(drv.signatories),
      weekdayOvertimeTariff: normalizeTariffRows(drv.weekdayOvertimeTariff, DEFAULT_WEEKDAY_OVERTIME_TARIFF),
      holidayOvertimeTariff: normalizeTariffRows(drv.holidayOvertimeTariff, DEFAULT_HOLIDAY_OVERTIME_TARIFF)
    },
    stationery: {
      allowNegativeStock: false,
      requireApprovalForAdjustment: stk.requireApprovalForAdjustment !== false,
      canonicalSlocs: Array.isArray(stk.canonicalSlocs) && stk.canonicalSlocs.length
        ? [...new Set(stk.canonicalSlocs.map(s => String(s || '').trim().toUpperCase()).filter(Boolean))]
        : [...defStk.canonicalSlocs],
      slocAliases: {
        ...defStk.slocAliases,
        ...(stk.slocAliases && typeof stk.slocAliases === 'object' ? stk.slocAliases : {})
      },
      studyWindowMonths: Math.round(sanitizeNum(stk.studyWindowMonths, defStk.studyWindowMonths, 1, 12)),
      purchaseHorizon: ['1w', '2w', '1m'].includes(stk.purchaseHorizon) ? stk.purchaseHorizon : defStk.purchaseHorizon,
      safetyStockMultiplier: sanitizeNum(stk.safetyStockMultiplier, defStk.safetyStockMultiplier, 0.5, 5),
      fastMovingMinOutQty: sanitizeNum(stk.fastMovingMinOutQty, defStk.fastMovingMinOutQty, 1),
      fastMovingMinFreq: sanitizeNum(stk.fastMovingMinFreq, defStk.fastMovingMinFreq, 1),
      mediumMovingMinOutQty: sanitizeNum(stk.mediumMovingMinOutQty, defStk.mediumMovingMinOutQty, 1),
      scoringMode: stk.scoringMode === 'weighted' ? 'weighted' : 'legacy_excel',
      scoringWeightQty: sanitizeNum(stk.scoringWeightQty, defStk.scoringWeightQty, 0, 1),
      scoringWeightFreq: sanitizeNum(stk.scoringWeightFreq, defStk.scoringWeightFreq, 0, 1),
      frequencyTiers: (() => {
        const ft = stk.frequencyTiers && typeof stk.frequencyTiers === 'object' ? stk.frequencyTiers : {};
        const dft = defStk.frequencyTiers;
        const veryFastMaxRank = Math.round(sanitizeNum(ft.veryFastMaxRank, dft.veryFastMaxRank, 1, 500));
        const fastMaxRank = Math.round(sanitizeNum(ft.fastMaxRank, dft.fastMaxRank, veryFastMaxRank + 1, 1000));
        const slowMaxRank = Math.round(sanitizeNum(ft.slowMaxRank, dft.slowMaxRank, fastMaxRank + 1, 2000));
        return {
          veryFastMaxRank,
          veryFastLabel: String(ft.veryFastLabel || dft.veryFastLabel).trim() || dft.veryFastLabel,
          fastMaxRank,
          fastLabel: String(ft.fastLabel || dft.fastLabel).trim() || dft.fastLabel,
          slowMaxRank,
          slowLabel: String(ft.slowLabel || dft.slowLabel).trim() || dft.slowLabel,
          verySlowLabel: String(ft.verySlowLabel || dft.verySlowLabel).trim() || dft.verySlowLabel
        };
      })(),
      prConfig: (() => {
        const pr = stk.prConfig && typeof stk.prConfig === 'object' ? stk.prConfig : {};
        const dpr = defStk.prConfig;
        return {
          prTitle: String(pr.prTitle || dpr.prTitle).trim() || dpr.prTitle,
          attachmentTitle: String(pr.attachmentTitle || dpr.attachmentTitle).trim() || dpr.attachmentTitle,
          draftPrefix: String(pr.draftPrefix || dpr.draftPrefix).trim().toUpperCase() || dpr.draftPrefix,
          defaultDraftTitle: String(pr.defaultDraftTitle || dpr.defaultDraftTitle).trim() || dpr.defaultDraftTitle,
          locationLabel: String(pr.locationLabel || dpr.locationLabel).trim() || dpr.locationLabel,
          preparedLabel: String(pr.preparedLabel || dpr.preparedLabel).trim() || dpr.preparedLabel,
          approvedLabel: String(pr.approvedLabel || dpr.approvedLabel).trim() || dpr.approvedLabel,
          showApprovedSignature: pr.showApprovedSignature === true,
          signatureLayout: 'columns',
          defaultPreparedNik: String(pr.defaultPreparedNik ?? dpr.defaultPreparedNik).trim(),
          defaultPreparedName: String(pr.defaultPreparedName || dpr.defaultPreparedName).trim() || dpr.defaultPreparedName,
          defaultPreparedTitle: String(pr.defaultPreparedTitle || dpr.defaultPreparedTitle).trim() || dpr.defaultPreparedTitle,
          defaultApprovedNik: String(pr.defaultApprovedNik ?? dpr.defaultApprovedNik).trim(),
          defaultApprovedName: String(pr.defaultApprovedName || dpr.defaultApprovedName).trim() || dpr.defaultApprovedName,
          defaultApprovedTitle: String(pr.defaultApprovedTitle || dpr.defaultApprovedTitle).trim() || dpr.defaultApprovedTitle,
          qtyPrintMode: pr.qtyPrintMode === 'converted_unit' ? 'converted_unit' : 'purchase_unit'
        };
      })()
    },
    pa: paCfg,
    reholz: (() => {
      const rhz = src.reholz && typeof src.reholz === 'object' ? src.reholz : {};
      const readerEmployeeId = String(rhz.readerEmployeeId || rhz.readerEmail || '').trim();
      const readerPin = String(rhz.readerPin ?? rhz.readerPassword ?? '');
      return {
        enabled: rhz.enabled !== false,
        readerEmployeeId,
        readerPin,
        readerEmail: String(rhz.readerEmail || readerEmployeeId || '').trim(),
        readerPassword: String(rhz.readerPassword ?? readerPin ?? '')
      };
    })()
  };
  try {
    Object.defineProperty(normalizedResult, '_isNormalizedOpsSettings', { value: true, enumerable: false });
  } catch {}
  if (!isObj) {
    _defaultNormOpsSettings = normalizedResult;
  } else {
    _normOpsSettingsCache.set(raw, normalizedResult);
  }
  return normalizedResult;
}

export function calculateEkstraMeal(overtimeHours = 0, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  const isWrapped = Boolean(settingsOrAttCfg?.attendance);
  const rawAtt = isWrapped
    ? settingsOrAttCfg.attendance
    : (settingsOrAttCfg && typeof settingsOrAttCfg === 'object' ? settingsOrAttCfg : {});
  const att = isWrapped
    ? (settingsOrAttCfg._isNormalizedOpsSettings ? settingsOrAttCfg.attendance : normalizeOpsSettings(settingsOrAttCfg).attendance)
    : {
        ...DEFAULT_OPS_SETTINGS.attendance,
        ...rawAtt,
        ...(rawAtt.ekstraMealThird2hAmount === undefined && Number(rawAtt.ekstraMealSecond2hAmount) === 8000
          ? { ekstraMealSecond2hAmount: 6000, ekstraMealThird2hAmount: 8000 }
          : {})
      };
  if (att.ekstraMealEnabled === false) return 0;
  const h = Number(overtimeHours);
  const minHours = Math.max(0.5, Number(att.ekstraMealMinHours ?? 2) || 2);
  if (!Number.isFinite(h) || h < minHours - 1e-9) return 0;
  const blocks = 1 + Math.floor((h - minHours + 1e-9) / 2);
  if (blocks <= 0) return 0;
  const first2h = Math.round(Number(att.ekstraMealFirst2hAmount ?? 6000));
  const second2h = Math.round(Number(att.ekstraMealSecond2hAmount ?? 6000));
  const third2h = Math.round(Number(att.ekstraMealThird2hAmount ?? 8000));
  const next2h = Math.round(Number(att.ekstraMealNext2hAmount ?? 10000));
  if (blocks === 1) return first2h;
  if (blocks === 2) return first2h + second2h;
  if (blocks === 3) return first2h + second2h + third2h;
  return first2h + second2h + third2h + (blocks - 3) * next2h;
}

export function calculateEkstraMealUnits(day = {}, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  if (!day || typeof day !== 'object') return 0;
  const att = settingsOrAttCfg?.attendance
    ? (settingsOrAttCfg._isNormalizedOpsSettings ? settingsOrAttCfg.attendance : normalizeOpsSettings(settingsOrAttCfg).attendance)
    : {
        ...DEFAULT_OPS_SETTINGS.attendance,
        ...(settingsOrAttCfg && typeof settingsOrAttCfg === 'object' ? settingsOrAttCfg : {})
      };
  if (att.ekstraMealEnabled === false) return 0;
  const codeUp = String(day.attCode ?? day.code ?? '').trim().toUpperCase();
  if (day.isOffDay || day.isSunday || day.isHoliday || codeUp === 'OFF') return 0;
  const amt = Math.round(Number(day.ekstraMealAmount || 0));
  if (amt <= 0) return 0;

  const minHours = Math.max(0.5, Number(att.ekstraMealMinHours ?? 2) || 2);
  const ot = Number(day.overtimeHours);
  if (Number.isFinite(ot) && ot >= minHours - 1e-9) {
    return Math.max(1, 1 + Math.floor((ot - minHours + 1e-9) / 2));
  }

  const first2h = Math.max(1, Math.round(Number(att.ekstraMealFirst2hAmount ?? 6000)));
  const second2h = Math.max(1, Math.round(Number(att.ekstraMealSecond2hAmount ?? 6000)));
  const third2h = Math.max(1, Math.round(Number(att.ekstraMealThird2hAmount ?? 8000)));
  const next2h = Math.max(1, Math.round(Number(att.ekstraMealNext2hAmount ?? 10000)));
  if (amt <= first2h) return 1;
  if (amt <= first2h + second2h) return 2;
  if (amt <= first2h + second2h + third2h) return 3;
  return 3 + Math.max(1, Math.round((amt - first2h - second2h - third2h) / next2h));
}

export function formatStaffMealCellBadge(day = {}, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  if (!day || typeof day !== 'object') return '-';
  const codeRaw = String(day.attCode ?? day.code ?? '').trim();
  const codeUp = codeRaw.toUpperCase();
  if (day.isOffDay || day.isSunday || day.isHoliday || codeUp === 'OFF') {
    return 'OFF';
  }
  const exUnits = calculateEkstraMealUnits(day, settingsOrAttCfg);
  const hasUm = Boolean(day.eligible);
  if (hasUm && exUnits > 0) return `UM + Ex ${exUnits}`;
  if (hasUm) return 'UM';
  if (exUnits > 0) return `Ex ${exUnits}`;
  if (day.check_in || day.check_out) return '-';
  return codeRaw || '-';
}

export function formatReportMetricNumber(val = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function resolveStaffReportSummaryColumns(settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  const att = settingsOrAttCfg?.attendance
    ? normalizeOpsSettings(settingsOrAttCfg).attendance
    : normalizeOpsSettings({ attendance: settingsOrAttCfg && typeof settingsOrAttCfg === 'object' ? settingsOrAttCfg : {} }).attendance;
  const cols = [];
  if (att.reportSummaryShowPg !== false) cols.push({ key: 'TOT_PG', label: 'Tot PG' });
  if (att.reportSummaryShowTotL !== false) cols.push({ key: 'TOT_L', label: 'Tot L' });
  if (att.reportSummaryShowH === true) cols.push({ key: 'H', label: 'H' });
  if (att.reportSummaryShowPot !== false) cols.push({ key: 'TOTAL_POT', label: 'Tot Pot' });
  if (att.reportSummaryShowTotal === true) cols.push({ key: 'TOTAL', label: 'Total' });
  return {
    columns: cols,
    multiplier: sanitizeNum(att.reportPotMultiplier, 0.5, 0, 5),
    pgMultiplier: sanitizeNum(att.reportPotPgMultiplier, 1, 0, 5),
    showPg: att.reportSummaryShowPg !== false,
    showTotL: att.reportSummaryShowTotL !== false,
    showH: Boolean(att.reportSummaryShowH),
    showPot: att.reportSummaryShowPot !== false,
    showTotal: Boolean(att.reportSummaryShowTotal)
  };
}

export function computeStaffReportSummaryMetrics(countsOrRow = {}, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  const att = settingsOrAttCfg?.attendance
    ? normalizeOpsSettings(settingsOrAttCfg).attendance
    : normalizeOpsSettings({ attendance: settingsOrAttCfg && typeof settingsOrAttCfg === 'object' ? settingsOrAttCfg : {} }).attendance;
  const mult = sanitizeNum(att.reportPotMultiplier, 0.5, 0, 5);
  const pgMult = sanitizeNum(att.reportPotPgMultiplier, 1, 0, 5);
  const src = countsOrRow && typeof countsOrRow === 'object'
    ? (countsOrRow.counts && typeof countsOrRow.counts === 'object' ? countsOrRow.counts : countsOrRow)
    : {};
  const hRaw = Number(src.H ?? src.h_days ?? 0);
  const lRaw = Number(src.L ?? src.l_days ?? 0);
  const iSource = src.I ?? src.i_days ?? src.TOT_PG ?? src.PG ?? src.pg_days ?? src.pg ?? src.p_gaji ?? 0;
  const iRaw = Number(iSource);
  const H = Number.isFinite(hRaw) ? Math.round(hRaw * 100) / 100 : 0;
  const L = Number.isFinite(lRaw) ? Math.round(lRaw * 100) / 100 : 0;
  const TOT_PG = Number.isFinite(iRaw) ? Math.round((iRaw * pgMult) * 100) / 100 : 0;
  const TOT_L = Math.round((L * mult) * 100) / 100;
  const TOTAL_POT = Math.round((TOT_PG + TOT_L) * 100) / 100;
  const TOTAL = Math.round((H + TOTAL_POT) * 100) / 100;
  return {
    H,
    L,
    PG: TOT_PG,
    TOT_PG,
    TOT_L,
    POT: TOTAL_POT,
    TOTAL_POT,
    TOTAL,
    multiplier: mult,
    pgMultiplier: pgMult
  };
}

