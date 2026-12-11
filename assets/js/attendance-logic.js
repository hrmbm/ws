// Pure Attendance Normalization, Upload Deduplication, Cuti, Directory Delta & Staff Payroll Attendance Logic
import {
  DEFAULT_OPS_SETTINGS,
  STAFF_ATTENDANCE_CODE_ORDER,
  DEFAULT_STAFF_CODEBOOK,
  normalizeOpsSettings,
  calculateEkstraMeal
} from './ops-settings-logic.js';
import {
  normalizeCompanyEntity,
  isReholzCompanyEntity,
  normalizeHomeBase,
  parseExternalDateToIso,
  formatDmyDash
} from './workspace-logic.js';

export {
  normalizeCompanyEntity,
  isReholzCompanyEntity,
  normalizeHomeBase,
  STAFF_ATTENDANCE_CODE_ORDER,
  DEFAULT_STAFF_CODEBOOK
};

export function normKey(v = '') {
  return String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function compactNik(v = '') {
  return String(v || '').trim().replace(/\s+/g, '').toUpperCase();
}

export function pad2(n) {
  return String(Math.trunc(Number(n) || 0)).padStart(2, '0');
}

export function excelSerialToIsoDate(serial, { minYear = 1900, maxYear = 2100 } = {}) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 1000 || n > 100000) return null;
  // Excel epoch: 1899-12-30 in UTC to avoid TZ drift
  const wholeDays = Math.floor(n + 1e-6);
  const ms = Date.UTC(1899, 11, 30) + wholeDays * 86400000;
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  if (yyyy < minYear || yyyy > maxYear) return null;
  return `${yyyy}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function parseExcelOrTextDate(raw) {
  return parseExternalDateToIso(raw, { allowExcelSerial: true });
}

export function parseAttendanceDateTime(raw, { minYear = 2000, maxYear = 2100, preferDmy = false } = {}) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const isoDate = excelSerialToIsoDate(Math.floor(raw), { minYear, maxYear });
    if (!isoDate) return null;
    const frac = raw - Math.floor(raw);
    const totalSec = Math.round(frac * 86400) % 86400;
    const hh = Math.floor(totalSec / 3600);
    const mm = Math.floor((totalSec % 3600) / 60);
    const ss = totalSec % 60;
    return { date: isoDate, time: `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}` };
  }

  const str = String(raw).trim();
  if (!str) return null;

  // Slash format M/D/YYYY or D/M/YYYY h:mm[:ss] [AM|PM] (sheet-level preferDmy resolves ambiguous 01..12 dates)
  const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const yyyy = Number(slashMatch[3]);
    if (yyyy < minYear || yyyy > maxYear) return null;
    let hh = Number(slashMatch[4]);
    const mm = Number(slashMatch[5]);
    const ss = Number(slashMatch[6] || 0);
    const ampm = (slashMatch[7] || '').toUpperCase();
    if (ampm === 'PM' && hh < 12) hh += 12;
    if (ampm === 'AM' && hh === 12) hh = 0;
    let month = p1;
    let day = p2;
    if (p1 > 12 && p2 <= 12) {
      day = p1;
      month = p2;
    } else if (p2 > 12 && p1 <= 12) {
      month = p1;
      day = p2;
    } else if (preferDmy && !ampm) {
      day = p1;
      month = p2;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return {
      date: `${yyyy}-${pad2(month)}-${pad2(day)}`,
      time: `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`
    };
  }

  // ISO style YYYY-MM-DD HH:mm[:ss]
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const yyyy = Number(isoMatch[1]);
    if (yyyy < minYear || yyyy > maxYear) return null;
    const time = isoMatch[4] !== undefined
      ? `${pad2(isoMatch[4])}:${pad2(isoMatch[5])}:${pad2(isoMatch[6] || 0)}`
      : '';
    return { date: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`, time };
  }

  // DD-MM-YYYY HH:mm[:ss]
  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (dmyMatch) {
    const yyyy = Number(dmyMatch[3]);
    if (yyyy < minYear || yyyy > maxYear) return null;
    return {
      date: `${dmyMatch[3]}-${pad2(dmyMatch[2])}-${pad2(dmyMatch[1])}`,
      time: `${pad2(dmyMatch[4])}:${pad2(dmyMatch[5])}:${pad2(dmyMatch[6] || 0)}`
    };
  }

  const onlyDate = parseExcelOrTextDate(str);
  if (onlyDate) {
    const yyyy = Number(onlyDate.slice(0, 4));
    if (yyyy >= minYear && yyyy <= maxYear) return { date: onlyDate, time: '' };
  }
  return null;
}

export function normalizeTimeString(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return '';
  return `${pad2(m[1])}:${pad2(m[2])}:${pad2(m[3] || 0)}`;
}

export function timeToSeconds(raw) {
  const norm = normalizeTimeString(raw);
  if (!norm) return null;
  const [hh, mm, ss] = norm.split(':').map(Number);
  return hh * 3600 + mm * 60 + ss;
}

export function isTimeAfter(hms, cutoffHms) {
  if (!hms || !cutoffHms) return false;
  return normalizeTimeString(hms) > normalizeTimeString(cutoffHms);
}

function normalizeSettingsFast(settings = DEFAULT_OPS_SETTINGS) {
  if (settings && settings._isNormalizedOpsSettings === true) return settings;
  const norm = normalizeOpsSettings(settings);
  try {
    Object.defineProperty(norm, '_isNormalizedOpsSettings', { value: true, enumerable: false });
  } catch {}
  return norm;
}

const REHOLZ_H_CODES = new Set([
  'H', 'H_LIBUR', 'HADIR', 'M',
  'DL1', 'DL2', 'DL3', 'DL4', 'DLL',
  'P', 'P1', 'P2', 'P3', 'P4', 'PL'
]);
const REHOLZ_L_CODES = new Set(['L', 'O', 'OFF', 'LIBUR', 'SDL1', 'SDL2', 'SDL3', 'SDL4', 'SDLL']);
const REHOLZ_S_CODES = new Set(['S', 'SDR', 'STD', 'SDR-DL1', 'SDR-DL2', 'SDR-DL3', 'SDR-DL4', 'SDR-DLL']);
const REHOLZ_I_CODES = new Set(['I', 'ITB', 'BPJS']);
const REHOLZ_CT_CODES = new Set(['CT', 'CI']);

export function normalizeReholzAttendanceCode(raw = '') {
  const code = normKey(raw);
  if (!code || code === '-' || code === '—') return '';
  if (REHOLZ_H_CODES.has(code)) return 'H';
  if (REHOLZ_L_CODES.has(code)) return 'L';
  if (REHOLZ_S_CODES.has(code)) return 'S';
  if (REHOLZ_CT_CODES.has(code)) return 'CT';
  if (REHOLZ_I_CODES.has(code)) return 'I';
  if (code === 'PC') return 'PA';
  if (code === 'A' || code === 'T' || code === 'PA' || code === 'DS' || code === 'PERLU_PEMERIKSAAN_HR') {
    return code;
  }
  // Kode izin lain di luar pemetaan di atas = Cuti Istimewa -> masuk ke CT
  return 'CT';
}

export function isReholzEmployeeRecord(emp = null, ev = null) {
  if (emp && (isReholzCompanyEntity(emp.company_entity || '') || /RADIN|REHOLZ/.test(String(emp.department || '').toUpperCase()))) {
    return true;
  }
  if (ev) {
    if (ev.source_type === 'radin_xlsx') return true;
    const rawOrg = `${ev.department || ''} ${ev.home_base || ''} ${ev.raw_payload?.org || ''} ${ev.raw_payload?.branch || ''}`.toUpperCase();
    if (/RADIN|REHOLZ/.test(rawOrg)) return true;
  }
  return false;
}

export function isReholzKetOntime(ev = null) {
  const ket = String(ev?.raw_payload?.ket ?? ev?.ket ?? '').trim();
  return /^on\s*[\s_-]*time$/i.test(ket);
}

export function normalizeStaffAttendanceCode(raw = '', { isReholz = false } = {}) {
  const code = normKey(raw);
  if (!code) return '';
  if (REHOLZ_H_CODES.has(code)) return 'H';
  if (REHOLZ_L_CODES.has(code)) return 'L';
  if (REHOLZ_S_CODES.has(code)) return 'S';
  if (REHOLZ_CT_CODES.has(code)) return 'CT';
  if (REHOLZ_I_CODES.has(code)) return 'I';
  if (code === 'PC') return 'PA';
  if (STAFF_ATTENDANCE_CODE_ORDER.includes(code)) return code;
  if (code === 'PERLU_PEMERIKSAAN_HR' || code === '-' || code === '—') return code;
  return isReholz ? 'CT' : code;
}

export function computeSimpleHashHex(input = '') {
  const s = typeof input === 'string' ? input : JSON.stringify(input);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function findHeaderRowIndex(rows, requiredPatterns, maxScan = 40) {
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const cells = Array.isArray(rows[i]) ? rows[i].map(c => normKey(c)).filter(Boolean) : [];
    if (!cells.length) continue;
    const line = cells.join('|');
    if (requiredPatterns.every(rx => cells.some(c => rx.test(c)) || rx.test(line))) return i;
  }
  return -1;
}

function detectSlashDmyInColumn(rows = [], start = 0, colIdx = 3) {
  let dmyEvidence = 0;
  let mdyEvidence = 0;
  for (let r = start; r < rows.length; r++) {
    const raw = rows[r]?.[colIdx];
    if (typeof raw !== 'string') continue;
    const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (!m) continue;
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    if (p1 > 12 && p2 <= 12) dmyEvidence++;
    else if (p2 > 12 && p1 <= 12) mdyEvidence++;
  }
  return dmyEvidence > 0 && mdyEvidence === 0;
}

export function parseLaporanTransaksiRows(aoa = []) {
  const idx = findHeaderRowIndex(aoa, [/NIK/, /NAMA/, /WAKTU/]);
  const start = idx >= 0 ? idx + 1 : 0;
  const header = idx >= 0 ? aoa[idx].map(normKey) : ['NO. ID', 'NIK', 'NAMA', 'WAKTU', 'STATUS', 'STATUS BARU', 'PENGECUALIAN', 'OPERASI'];
  const col = key => header.findIndex(h => h === key || h.includes(key));
  const cNoId = col('NO. ID');
  const cNik = col('NIK');
  const cNama = col('NAMA');
  const cWaktu = col('WAKTU');
  const cStatus = col('STATUS');
  const cStatusNew = col('STATUS BARU');
  const cExc = col('PENGECUALIAN');
  const timeColIdx = cWaktu >= 0 ? cWaktu : 3;
  const preferDmy = detectSlashDmyInColumn(aoa, start, timeColIdx);

  const parsed = [];
  for (let r = start; r < aoa.length; r++) {
    const row = aoa[r];
    if (!Array.isArray(row) || !row.some(v => String(v ?? '').trim() !== '')) continue;
    const rawTime = row[timeColIdx];
    const dt = parseAttendanceDateTime(rawTime, { minYear: 2000, preferDmy });
    if (!dt) continue;
    const rawNik = String((cNik >= 0 ? row[cNik] : row[1]) ?? '').trim();
    const rawPin = String((cNoId >= 0 ? row[cNoId] : row[0]) ?? '').trim();
    const nama = String((cNama >= 0 ? row[cNama] : row[2]) ?? '').trim();
    const st = String((cStatus >= 0 ? row[cStatus] : row[4]) ?? '').trim();
    const stNew = String((cStatusNew >= 0 ? row[cStatusNew] : row[5]) ?? '').trim();
    const exc = String((cExc >= 0 ? row[cExc] : row[6]) ?? '').trim();
    const effective = (stNew || st).toLowerCase();
    const isOut = effective.includes('keluar') || effective.includes('out');
    parsed.push({
      source_type: 'mitra_transaksi',
      employee_no: rawNik || rawPin,
      machine_pin: rawPin,
      employee_name: nama,
      work_date: dt.date,
      punch_time: dt.time,
      direction: isOut ? 'OUT' : 'IN',
      raw_code: exc && exc.toUpperCase() !== 'OK' ? exc : (stNew || st || 'IN'),
      raw_payload: { st, stNew, exc }
    });
  }
  return parsed;
}

export function parseDataPresensiRows(aoa = []) {
  const idx = findHeaderRowIndex(aoa, [/NAMA/, /TGL\/WAKTU|WAKTU/]);
  const start = idx >= 0 ? idx + 1 : 0;
  const header = idx >= 0 ? aoa[idx].map(normKey) : ['DEPARTEMEN', 'NAMA', 'NO.ID', 'TGL/WAKTU', 'LOKASI ID', 'NO.PIN', 'KODE VERIFIKASI', 'NO.KARTU'];
  const col = rx => header.findIndex(h => rx.test(h));
  const cDept = col(/DEPARTEMEN/);
  const cNama = col(/^NAMA$/);
  const cNoId = col(/NO\.?ID/);
  const cWaktu = col(/TGL\/WAKTU|WAKTU/);
  const cPin = col(/NO\.?PIN/);

  const parsed = [];
  for (let r = start; r < aoa.length; r++) {
    const row = aoa[r];
    if (!Array.isArray(row) || !row.some(v => String(v ?? '').trim() !== '')) continue;
    const dt = parseAttendanceDateTime(cWaktu >= 0 ? row[cWaktu] : row[3]);
    if (!dt) continue;
    const rawPin = String((cNoId >= 0 ? row[cNoId] : row[2]) ?? '').trim();
    const empNik = String((cPin >= 0 ? row[cPin] : row[5]) ?? '').trim();
    const nama = String((cNama >= 0 ? row[cNama] : row[1]) ?? '').trim();
    const dept = String((cDept >= 0 ? row[cDept] : row[0]) ?? '').trim();
    parsed.push({
      source_type: 'mitra_presensi',
      employee_no: empNik || rawPin,
      machine_pin: rawPin,
      employee_name: nama,
      department: dept,
      work_date: dt.date,
      punch_time: dt.time,
      direction: dt.time >= '12:00:00' ? 'OUT' : 'IN',
      raw_code: 'M',
      raw_payload: { dept, rawPin, empNik }
    });
  }
  return parsed;
}

export function parseRadinAttendanceRows(aoa = []) {
  const idx = findHeaderRowIndex(aoa, [/EMPLOYEE ID/, /DATE/, /FULL NAME/]);
  const start = idx >= 0 ? idx + 1 : 0;
  const header = idx >= 0 ? aoa[idx].map(normKey) : [];
  const col = rx => header.findIndex(h => rx.test(h));
  const cId = idx >= 0 ? col(/EMPLOYEE ID/) : 0;
  const cDate = idx >= 0 ? col(/^DATE/) : 1;
  const cName = idx >= 0 ? col(/FULL NAME/) : 2;
  const cCode = idx >= 0 ? col(/ATTENDANCE CODE/) : 3;
  const cIn = idx >= 0 ? col(/^CHECK IN$/) : 4;
  const cOut = idx >= 0 ? col(/^CHECK OUT$/) : 5;
  const cOff = idx >= 0 ? col(/TIME OFF CODE/) : 12;
  const cOrg = idx >= 0 ? col(/ORGANIZATION/) : 17;
  const cKet = idx >= 0 ? col(/^(KET|KETERANGAN|REMARK|NOTE)$/) : -1;

  const parsed = [];
  const tariffLegendRx = /^(uang\s+makan|pulsa\s+per\s+hari|transport\s+per\s+hari|tarif\s+piket)/i;
  for (let r = start; r < aoa.length; r++) {
    const row = aoa[r];
    if (!Array.isArray(row) || !row.some(v => String(v ?? '').trim() !== '')) continue;
    const nik = String(row[cId >= 0 ? cId : 0] ?? '').trim();
    const name = String(row[cName >= 0 ? cName : 2] ?? '').trim();
    if (tariffLegendRx.test(nik) || tariffLegendRx.test(name)) continue;
    const workDate = parseExcelOrTextDate(row[cDate >= 0 ? cDate : 1]);
    if (!workDate || workDate < '2000-01-01' || workDate > '2100-12-31') continue;
    const attCode = normKey(row[cCode >= 0 ? cCode : 3]) || 'H';
    const checkIn = normalizeTimeString(row[cIn >= 0 ? cIn : 4]);
    const checkOut = normalizeTimeString(row[cOut >= 0 ? cOut : 5]);
    const timeOffCode = normKey(row[cOff >= 0 ? cOff : 12]);
    const org = String(row[cOrg >= 0 ? cOrg : 17] ?? '').trim();
    const ket = cKet >= 0 ? String(row[cKet] ?? '').trim() : '';
    const mappedCode = normalizeReholzAttendanceCode(timeOffCode || attCode || 'H') || 'H';
    parsed.push({
      source_type: 'radin_xlsx',
      employee_no: nik,
      employee_name: name,
      department: org,
      work_date: workDate,
      check_in: checkIn,
      check_out: checkOut,
      raw_code: mappedCode,
      source_status: mappedCode === 'H' ? ((checkIn || checkOut) ? 'M' : 'H') : mappedCode,
      raw_payload: { attCode, timeOffCode, org, ket }
    });
  }
  return parsed;
}

function cleanSyncPunchTime(raw) {
  const txt = String(raw ?? '').trim();
  if (!txt || /^belum\s+clock\s*(in|out)$/i.test(txt) || txt === '-' || txt === '—') return '';
  return normalizeTimeString(txt);
}

export function parseLaporanAbsensiSyncRows(aoa = []) {
  const idx = findHeaderRowIndex(aoa, [
    /^(ID KARYAWAN|NIK KARYAWAN|NIK|EMPLOYEE ID)$/,
    /^(TANGGAL|TGL|DATE)$/,
    /^(CLOCK IN|CLOCK OUT|JAM MASUK|JAM PULANG|JAM KELUAR|KODE PRESENSI|JADWAL CLOCK IN|NAMA LENGKAP|NAMA KARYAWAN)$/
  ]);
  const start = idx >= 0 ? idx + 1 : 0;
  const header = idx >= 0
    ? aoa[idx].map(normKey)
    : [
        'ID KARYAWAN', 'NAMA LENGKAP', 'CABANG', 'ORGANISASI', 'JABATAN',
        'TANGGAL', 'SHIFT', 'KODE SHIFT', 'LABEL SHIFT',
        'JADWAL CLOCK IN', 'JADWAL CLOCK OUT', 'KODE PRESENSI',
        'KODE TIME OFF', 'RINCIAN TIME OFF PER JAM', 'CLOCK IN', 'CLOCK OUT',
        'KET', 'KODE JABATAN', 'AREA'
      ];
  const col = rx => header.findIndex(h => rx.test(h));
  const cId = col(/^(ID KARYAWAN|NIK KARYAWAN|NIK|EMPLOYEE ID)$/);
  const cName = col(/^(NAMA LENGKAP|NAMA KARYAWAN|NAMA|FULL NAME)$/);
  const cBranch = col(/^(CABANG|BRANCH|HOME BASE)$/);
  const cOrg = col(/^(ORGANISASI|DEPARTEMEN|DEPARTMENT|ORG)$/);
  const cPos = col(/^(JABATAN|POSITION)$/);
  const cDate = col(/^(TANGGAL|TGL|DATE)$/);
  const cShift = col(/^SHIFT$/);
  const cShiftCode = col(/^KODE SHIFT$/);
  const cCode = col(/^(KODE PRESENSI|ATTENDANCE CODE)$/);
  const cTimeOff = col(/^(KODE TIME OFF|TIME OFF CODE)$/);
  const cIn = col(/^(CLOCK IN|CHECK IN|JAM MASUK)$/);
  const cOut = col(/^(CLOCK OUT|CHECK OUT|JAM PULANG|JAM KELUAR)$/);
  const cKet = col(/^(KET|KETERANGAN)$/);

  const parsed = [];
  for (let r = start; r < aoa.length; r++) {
    const row = aoa[r];
    if (!Array.isArray(row) || !row.some(v => String(v ?? '').trim() !== '')) continue;
    const workDate = parseExcelOrTextDate(row[cDate >= 0 ? cDate : 5]);
    if (!workDate || workDate < '2000-01-01' || workDate > '2100-12-31') continue;
    const nik = String(row[cId >= 0 ? cId : 0] ?? '').trim();
    const name = String(row[cName >= 0 ? cName : 1] ?? '').trim();
    if (!nik && !name) continue;
    const branch = String(row[cBranch >= 0 ? cBranch : 2] ?? '').trim();
    const org = String(row[cOrg >= 0 ? cOrg : 3] ?? '').trim();
    const pos = String(row[cPos >= 0 ? cPos : 4] ?? '').trim();
    const shiftRaw = String(row[cShift >= 0 ? cShift : 6] ?? '').trim();
    const shiftCode = String(row[cShiftCode >= 0 ? cShiftCode : 7] ?? '').trim();
    const rawCodeVal = String(row[cCode >= 0 ? cCode : 11] ?? '').trim();
    const rawTimeOffVal = String(row[cTimeOff >= 0 ? cTimeOff : 12] ?? '').trim();
    const checkIn = cleanSyncPunchTime(row[cIn >= 0 ? cIn : 14]);
    const checkOut = cleanSyncPunchTime(row[cOut >= 0 ? cOut : 15]);
    const ket = String(row[cKet >= 0 ? cKet : 16] ?? '').trim();

    const codeUpper = normKey(rawCodeVal);
    const timeOffUpper = normKey(rawTimeOffVal);
    const isDashCode = !codeUpper || codeUpper === '-' || codeUpper === '—';
    const isDashOff = !timeOffUpper || timeOffUpper === '-' || timeOffUpper === '—';
    const isDayOffShift = /DAYOFF|OFF|LIBUR/i.test(shiftRaw) || /DAYOFF/i.test(shiftCode);
    const isReholzHint = /RADIN|REHOLZ/i.test(`${branch} ${org}`);

    let effectiveCode = '';
    let sourceStatus = '';
    if (!isDashOff) {
      effectiveCode = normalizeReholzAttendanceCode(timeOffUpper);
      sourceStatus = effectiveCode;
    } else if (!isDashCode) {
      effectiveCode = normalizeStaffAttendanceCode(codeUpper, { isReholz: isReholzHint });
      if (effectiveCode === 'H' && (checkIn || checkOut)) {
        sourceStatus = 'M';
      } else {
        sourceStatus = effectiveCode;
      }
    } else if (checkIn || checkOut) {
      effectiveCode = 'H';
      sourceStatus = 'M';
    } else if (isDayOffShift) {
      effectiveCode = 'L';
      sourceStatus = 'L';
    } else {
      effectiveCode = '-';
      sourceStatus = 'PERLU_PEMERIKSAAN_HR';
    }

    parsed.push({
      source_type: 'laporan_absensi_sync',
      employee_no: nik,
      employee_name: name,
      department: org,
      home_base: branch,
      position: pos,
      work_date: workDate,
      check_in: checkIn,
      check_out: checkOut,
      raw_code: effectiveCode,
      source_status: sourceStatus,
      raw_payload: { branch, org, pos, shift: shiftRaw, shiftCode, rawCode: rawCodeVal, timeOff: rawTimeOffVal, ket }
    });
  }
  return parsed;
}

export function detectAttendanceWorkbookSource(sheets = []) {
  const list = Array.isArray(sheets) ? sheets : [];
  for (const item of list) {
    const sheetName = String(item?.sheetName || item?.name || '').trim();
    const aoa = Array.isArray(item?.aoa) ? item.aoa : [];
    if (!aoa.length) continue;

    const matchCells = (rxList) => {
      for (let i = 0; i < Math.min(aoa.length, 40); i++) {
        const rawRow = Array.isArray(aoa[i]) ? aoa[i] : [];
        const cols = rawRow.map(c => normKey(c)).filter(Boolean);
        if (cols.length < 2) continue;
        if (rxList.every(rx => cols.some(col => rx.test(col)))) {
          return i;
        }
      }
      return -1;
    };

    const radinHdr = matchCells([
      /^EMPLOYEE ID$/,
      /^DATE/,
      /^FULL NAME$/
    ]);
    if (radinHdr >= 0) {
      return {
        sourceType: 'radin_xlsx',
        sheetName,
        headerRowIndex: radinHdr,
        aoa,
        label: 'Karyawan Radin Export (.xlsx)'
      };
    }

    const syncHdr = matchCells([
      /^(ID KARYAWAN|NIK KARYAWAN|NIK|EMPLOYEE ID)$/,
      /^(TANGGAL|TGL|DATE)$/,
      /^(CLOCK IN|CLOCK OUT|JAM MASUK|JAM PULANG|JAM KELUAR|KODE PRESENSI|JADWAL CLOCK IN|NAMA LENGKAP|NAMA KARYAWAN)$/
    ]);
    if (syncHdr >= 0) {
      return {
        sourceType: 'laporan_absensi_sync',
        sheetName,
        headerRowIndex: syncHdr,
        aoa,
        label: 'Laporan Absensi Sync (Kolom ID Karyawan / Tanggal / Clock In-Out)'
      };
    }

    const transaksiHdr = matchCells([
      /^(NIK|NO\.?\s*ID)$/,
      /^NAMA$/,
      /^WAKTU$/
    ]);
    if (transaksiHdr >= 0) {
      return {
        sourceType: 'mitra_transaksi',
        sheetName,
        headerRowIndex: transaksiHdr,
        aoa,
        label: 'Laporan Transaksi (.xls / .xlsx)'
      };
    }

    const presensiHdr = matchCells([
      /^NAMA$/,
      /^(TGL\s*\/\s*WAKTU|NO\.?\s*PIN|NO\.?\s*ID)$/
    ]);
    if (presensiHdr >= 0) {
      return {
        sourceType: 'mitra_presensi',
        sheetName,
        headerRowIndex: presensiHdr,
        aoa,
        label: 'Data Presensi Mesin (.xls / .xlsx)'
      };
    }
  }
  return null;
}

export function parseAttendanceRowsBySource(sourceType = 'mitra_transaksi', aoa = []) {
  if (sourceType === 'laporan_absensi_sync') return parseLaporanAbsensiSyncRows(aoa);
  if (sourceType === 'mitra_presensi') return parseDataPresensiRows(aoa);
  if (sourceType === 'radin_xlsx') return parseRadinAttendanceRows(aoa);
  return parseLaporanTransaksiRows(aoa);
}

export function sanitizePunchPair(checkInRaw = '', checkOutRaw = '') {
  let checkIn = normalizeTimeString(checkInRaw || '');
  let checkOut = normalizeTimeString(checkOutRaw || '');
  if (checkIn && checkOut && checkIn === checkOut) {
    if (checkIn >= '12:00:00') {
      checkIn = '';
    } else {
      checkOut = '';
    }
  }
  return { check_in: checkIn, check_out: checkOut };
}

export function foldDailyPunchTimes({
  rawIn = '',
  rawOut = '',
  inPunches = [],
  outPunches = [],
  allPunches = []
} = {}) {
  const san = sanitizePunchPair(rawIn, rawOut);
  let checkIn = san.check_in;
  let checkOut = san.check_out;

  const inList = [...new Set((inPunches || []).map(normalizeTimeString).filter(Boolean))].sort();
  const outList = [...new Set((outPunches || []).map(normalizeTimeString).filter(Boolean))].sort();
  const allList = [...new Set([...(allPunches || []), checkIn, checkOut].map(normalizeTimeString).filter(Boolean))].sort();

  const hasMorningIn = Boolean(
    (checkIn && checkIn < '12:00:00')
    || inList.some(t => t < '12:00:00')
    || allList.some(t => t < '12:00:00')
  );

  if (!checkIn && !checkOut) {
    if (inList.length && outList.length) {
      const firstIn = inList[0];
      const lastOut = outList[outList.length - 1];
      const spanSec = Math.abs((timeToSeconds(lastOut) || 0) - (timeToSeconds(firstIn) || 0));
      if (!hasMorningIn && firstIn >= '12:00:00' && lastOut >= '12:00:00' && spanSec < 3600) {
        checkIn = '';
        checkOut = lastOut >= firstIn ? lastOut : firstIn;
      } else {
        checkIn = firstIn;
        checkOut = lastOut;
      }
    } else if (allList.length > 1) {
      const minPunch = allList[0];
      const maxPunch = allList[allList.length - 1];
      const spanSec = (timeToSeconds(maxPunch) || 0) - (timeToSeconds(minPunch) || 0);
      if (!hasMorningIn && minPunch >= '12:00:00' && spanSec < 3600) {
        checkIn = '';
        checkOut = maxPunch;
      } else {
        checkIn = minPunch;
        checkOut = maxPunch;
      }
    } else if (outList.length === 1 && !inList.length) {
      checkOut = outList[0];
    } else if (inList.length === 1 && !outList.length) {
      if (inList[0] >= '15:00:00') checkOut = inList[0];
      else checkIn = inList[0];
    } else if (allList.length === 1) {
      if (allList[0] >= '15:00:00') checkOut = allList[0];
      else checkIn = allList[0];
    }
  } else {
    if (!checkIn && inList.length) {
      const candIn = inList[0];
      if (!hasMorningIn && candIn >= '12:00:00') {
        const refOut = checkOut || outList[outList.length - 1] || candIn;
        const spanSec = Math.abs((timeToSeconds(refOut) || 0) - (timeToSeconds(candIn) || 0));
        if (spanSec < 3600) {
          checkOut = refOut >= candIn ? refOut : candIn;
        } else {
          checkIn = candIn;
        }
      } else {
        checkIn = candIn;
      }
    }
    if (!checkOut && outList.length) checkOut = outList[outList.length - 1];
  }

  return sanitizePunchPair(checkIn, checkOut);
}

export function mergePunchWindows(oldInRaw = '', oldOutRaw = '', incInRaw = '', incOutRaw = '') {
  const oldSan = sanitizePunchPair(oldInRaw, oldOutRaw);
  const incSan = sanitizePunchPair(incInRaw, incOutRaw);
  const oldIn = oldSan.check_in;
  const oldOut = oldSan.check_out;
  const incIn = incSan.check_in;
  const incOut = incSan.check_out;

  const inCandidates = [];
  const outCandidates = [];
  if (oldOut) outCandidates.push(oldOut);
  if (incOut) outCandidates.push(incOut);

  if (oldIn && oldIn < '12:00:00') inCandidates.push(oldIn);
  if (incIn && incIn < '12:00:00') inCandidates.push(incIn);

  if (!inCandidates.length) {
    // Only afternoon/evening check_in candidates exist: treat >= 15:00 or tight cluster as checkout
    const latePool = [oldIn, incIn].filter(Boolean).sort();
    if (latePool.length) {
      const minLate = latePool[0];
      const maxLate = latePool[latePool.length - 1];
      const refOut = outCandidates.length ? [...outCandidates].sort()[outCandidates.length - 1] : maxLate;
      const spanToOut = Math.abs((timeToSeconds(refOut) || 0) - (timeToSeconds(minLate) || 0));
      if (minLate >= '15:00:00' || (minLate >= '12:00:00' && spanToOut < 3600 && outCandidates.length > 0)) {
        outCandidates.push(...latePool);
      } else {
        inCandidates.push(minLate);
        if (maxLate !== minLate) outCandidates.push(maxLate);
      }
    }
  } else {
    // Morning check_in exists; promote any stray afternoon check_in >= 12:00 into outCandidates
    if (oldIn && oldIn >= '12:00:00') outCandidates.push(oldIn);
    if (incIn && incIn >= '12:00:00') outCandidates.push(incIn);
  }

  const finalIn = inCandidates.length ? inCandidates.sort()[0] : '';
  const finalOut = outCandidates.length ? outCandidates.sort()[outCandidates.length - 1] : '';
  return sanitizePunchPair(finalIn, finalOut);
}

function alnumNik(v = '') {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function resolveAttendanceEmployeeFallback(rawNik = '', rawName = '', employees = [], identityAliases = []) {
  const empList = Array.isArray(employees) ? employees : [];
  const rawCompact = compactNik(rawNik);
  const rawAlnum = alnumNik(rawNik);
  const rawNameNorm = normKey(rawName);
  const isSecurityVendorId = /^S[-_ ]?MBM/i.test(String(rawNik || '').trim());

  const empByCompact = new Map();
  const empByAlnum = new Map();
  const empById = new Map();
  for (const e of empList) {
    if (!e?.employee_no) continue;
    empByCompact.set(compactNik(e.employee_no), e);
    empByAlnum.set(alnumNik(e.employee_no), e);
    if (e.id) empById.set(String(e.id), e);
  }

  // Tier 1: Compact or alphanumeric NIK match
  if (rawCompact && empByCompact.has(rawCompact)) return empByCompact.get(rawCompact);
  if (rawAlnum && empByAlnum.has(rawAlnum)) return empByAlnum.get(rawAlnum);

  // Tier 2: Active persisted alias match
  if (rawCompact && Array.isArray(identityAliases)) {
    const alias = identityAliases.find(a =>
      a && a.is_active !== false && compactNik(a.raw_nik_compact || a.raw_nik) === rawCompact
    );
    if (alias) {
      const byTargetNik = empByCompact.get(compactNik(alias.target_employee_no || ''));
      if (byTargetNik) return byTargetNik;
      if (alias.employee_id && empById.has(String(alias.employee_id))) return empById.get(String(alias.employee_id));
    }
  }

  // Tier 3: Unique full-name fallback (multi-word or >= 8 chars, never auto-merging S-MBM* vendor security IDs)
  if (!isSecurityVendorId && rawNameNorm) {
    const words = rawNameNorm.split(/\s+/).filter(Boolean);
    if (words.length >= 2 || rawNameNorm.length >= 8) {
      const matches = empList.filter(e => normKey(e.full_name) === rawNameNorm);
      if (matches.length === 1) return matches[0];
    }
  }
  return null;
}

export function buildAttendanceBatchResult({
  filename = 'upload.xlsx',
  sourceType = 'mitra_transaksi',
  rawPunches = [],
  existingEvents = [],
  existingReviews = [],
  employees = [],
  identityAliases = [],
  settings = DEFAULT_OPS_SETTINGS
}) {
  const cfg = normalizeSettingsFast(settings);
  const priorityList = cfg.attendance.sourcePriority;
  const priorityOf = src => {
    const i = priorityList.indexOf(src);
    return i >= 0 ? i + 1 : 9;
  };

  const confirmedReviewSet = new Set(
    (existingReviews || [])
      .filter(r => r && r.is_confirmed === true && r.employee_no && r.work_date)
      .map(r => `${compactNik(r.employee_no)}|${String(r.work_date).slice(0, 10)}`)
  );

  // Group raw punches by (canonical or raw employee_no + work_date + sourceType)
  const dailyMap = new Map();
  const exceptions = [];

  for (const row of rawPunches) {
    const rawDisplayNik = row.employee_no || row.machine_pin || '';
    const emp = resolveAttendanceEmployeeFallback(rawDisplayNik, row.employee_name || '', employees, identityAliases);
    const displayNik = emp ? emp.employee_no : rawDisplayNik;
    const isReholzEmp = isReholzEmployeeRecord(emp, row);
    const reholzTimeOff = String(row.raw_payload?.timeOff || '').trim();
    const reholzRawAtt = String(row.raw_payload?.attCode || row.raw_payload?.rawCode || '').trim();
    const hasReholzOff = Boolean(reholzTimeOff && reholzTimeOff !== '-' && reholzTimeOff !== '—');
    const hasReholzAtt = Boolean(reholzRawAtt && reholzRawAtt !== '-' && reholzRawAtt !== '—');
    let resolvedRawCode = row.raw_code || 'M';
    let resolvedSourceStatus = row.source_status || row.raw_code || 'M';
    if (isReholzEmp && (sourceType === 'radin_xlsx' || sourceType === 'laporan_absensi_sync' || hasReholzOff || hasReholzAtt)) {
      if (hasReholzOff) {
        resolvedRawCode = normalizeReholzAttendanceCode(reholzTimeOff);
        resolvedSourceStatus = resolvedRawCode;
      } else if (hasReholzAtt) {
        resolvedRawCode = normalizeReholzAttendanceCode(reholzRawAtt);
        resolvedSourceStatus = resolvedRawCode === 'H' && (row.check_in || row.check_out || row.punch_time) ? 'M' : resolvedRawCode;
      } else if (row.raw_code && row.raw_code !== '-' && row.raw_code !== '—') {
        resolvedRawCode = normalizeReholzAttendanceCode(row.raw_code) || row.raw_code;
        resolvedSourceStatus = resolvedRawCode === 'H' && (row.check_in || row.check_out || row.punch_time)
          ? 'M'
          : (row.source_status || resolvedRawCode);
      }
    }
    if (!row.work_date || row.work_date < '2000-01-01') {
      exceptions.push({
        employee_no: displayNik,
        employee_name: row.employee_name || '',
        work_date: '',
        reason: 'Format tanggal tidak valid'
      });
      continue;
    }

    const key = `${compactNik(displayNik)}|${row.work_date}|${sourceType}`;
    let entry = dailyMap.get(key);
    if (!entry) {
      const hasEmployeeMatch = Boolean(emp);
      const preJoin = emp?.join_date && row.work_date < emp.join_date;
      entry = {
        id: `ev-${computeSimpleHashHex(key)}`,
        source_type: sourceType,
        source_priority: priorityOf(sourceType),
        employee_id: emp?.id || null,
        employee_no: displayNik,
        employee_name: emp?.full_name || row.employee_name || '',
        work_date: row.work_date,
        check_in: '',
        check_out: '',
        _inPunches: [],
        _outPunches: [],
        _allPunches: [],
        raw_code: resolvedRawCode,
        source_status: resolvedSourceStatus,
        is_exception: !hasEmployeeMatch || Boolean(preJoin),
        exception_reason: !hasEmployeeMatch
          ? `NIK/PIN "${displayNik}" belum terdaftar di Employee Directory`
          : (preJoin ? `Absensi sebelum Tgl Masuk (${emp.join_date})` : ''),
        raw_payload: row.raw_payload || {}
      };
      dailyMap.set(key, entry);
    }

    const rowPair = sanitizePunchPair(row.check_in || '', row.check_out || '');
    const punchT = normalizeTimeString(row.punch_time || '');
    if (rowPair.check_in) {
      entry._inPunches.push(rowPair.check_in);
      entry._allPunches.push(rowPair.check_in);
    }
    if (rowPair.check_out) {
      entry._outPunches.push(rowPair.check_out);
      entry._allPunches.push(rowPair.check_out);
    }
    if (punchT) {
      entry._allPunches.push(punchT);
      if (row.direction === 'OUT') entry._outPunches.push(punchT);
      else if (row.direction === 'IN') entry._inPunches.push(punchT);
    }
  }

  const scoreRawEventCompleteness = ev => {
    const san = sanitizePunchPair(ev?.check_in || '', ev?.check_out || '');
    const hasIn = san.check_in ? 2 : 0;
    const hasOut = san.check_out ? 2 : 0;
    const stat = String(ev?.source_status || '').trim().toUpperCase();
    const hasStatus = stat && stat !== '-' && stat !== 'PERLU_PEMERIKSAAN_HR' ? 1 : 0;
    return hasIn + hasOut + hasStatus;
  };

  const existingFp = new Set();
  const existingByFp = new Map();
  const existingByKey = new Map();
  for (const ex of existingEvents || []) {
    if (!ex) continue;
    if (ex.fingerprint) {
      existingFp.add(ex.fingerprint);
      existingByFp.set(ex.fingerprint, ex);
    }
    if (!ex.work_date || !ex.employee_no) continue;
    const k = `${compactNik(ex.employee_no)}|${String(ex.work_date).slice(0, 10)}|${ex.source_type || sourceType}`;
    const prev = existingByKey.get(k);
    if (!prev || scoreRawEventCompleteness(ex) > scoreRawEventCompleteness(prev)) {
      existingByKey.set(k, ex);
    }
  }

  const buildCanonicalFp = ev =>
    `${compactNik(ev.employee_no)}|${ev.work_date}|${ev.source_type}|${ev.check_in || ''}|${ev.check_out || ''}|${ev.raw_code || ''}`;
  const isWeakStatus = val => {
    const s = String(val || '').trim().toUpperCase();
    return !s || s === '-' || s === '—' || s === 'PERLU_PEMERIKSAAN_HR';
  };

  const accepted = [];
  const updated = [];
  const hrLockedSkipped = [];
  let duplicateCount = 0;

  for (const [key, ev] of dailyMap.entries()) {
    const folded = foldDailyPunchTimes({
      rawIn: ev.check_in,
      rawOut: ev.check_out,
      inPunches: ev._inPunches,
      outPunches: ev._outPunches,
      allPunches: ev._allPunches
    });
    ev.check_in = folded.check_in;
    ev.check_out = folded.check_out;
    delete ev._inPunches;
    delete ev._outPunches;
    delete ev._allPunches;

    // Protect HR manually confirmed rows from being overwritten by any new upload
    const empDateKey = `${compactNik(ev.employee_no)}|${ev.work_date}`;
    if (confirmedReviewSet.has(empDateKey)) {
      hrLockedSkipped.push({
        employee_no: ev.employee_no,
        employee_name: ev.employee_name,
        work_date: ev.work_date,
        reason: 'Sudah disesuaikan manual HR'
      });
      continue;
    }

    const existingEv = existingByKey.get(key) || existingByFp.get(buildCanonicalFp(ev)) || null;
    if (existingEv) {
      const oldInRaw = normalizeTimeString(existingEv.check_in || '');
      const oldOutRaw = normalizeTimeString(existingEv.check_out || '');
      const mergedPair = mergePunchWindows(oldInRaw, oldOutRaw, ev.check_in, ev.check_out);
      const mergedIn = mergedPair.check_in;
      const mergedOut = mergedPair.check_out;

      const oldRaw = String(existingEv.raw_code || '');
      const oldStatus = String(existingEv.source_status || '');
      const incRaw = String(ev.raw_code || '');
      const incStatus = String(ev.source_status || '');

      let mergedRaw = oldRaw;
      let mergedStatus = oldStatus;
      if (!isWeakStatus(incStatus)) {
        mergedRaw = incRaw || oldRaw;
        mergedStatus = incStatus;
      } else if ((mergedIn || mergedOut) && isWeakStatus(oldStatus)) {
        mergedRaw = !isWeakStatus(incRaw) ? incRaw : 'H';
        mergedStatus = mergedRaw === 'H' ? 'M' : mergedRaw;
      } else if (!oldStatus) {
        mergedRaw = incRaw;
        mergedStatus = incStatus;
      }

      const oldKet = normKey(existingEv.raw_payload?.ket || '');
      const incKet = normKey(ev.raw_payload?.ket || '');
      const oldOrigCode = normKey(existingEv.raw_payload?.rawCode || existingEv.raw_payload?.attCode || '');
      const incOrigCode = normKey(ev.raw_payload?.rawCode || ev.raw_payload?.attCode || '');
      const changedPayload = Boolean((incKet && incKet !== oldKet) || (incOrigCode && incOrigCode !== oldOrigCode));

      const changedPunches = mergedIn !== oldInRaw || mergedOut !== oldOutRaw;
      const changedStatus = mergedRaw !== oldRaw || mergedStatus !== oldStatus;
      const changedException = Boolean(existingEv.is_exception) && !ev.is_exception;

      if (!changedPunches && !changedStatus && !changedException && !changedPayload) {
        duplicateCount++;
        continue;
      }

      const mergedPayload = {
        ...(existingEv.raw_payload && typeof existingEv.raw_payload === 'object' ? existingEv.raw_payload : {}),
        ...(ev.raw_payload && typeof ev.raw_payload === 'object' ? ev.raw_payload : {})
      };
      const mergedEv = {
        ...existingEv,
        ...ev,
        id: existingEv.id,
        check_in: mergedIn,
        check_out: mergedOut,
        raw_code: mergedRaw,
        source_status: mergedStatus,
        raw_payload: mergedPayload,
        is_exception: ev.is_exception,
        exception_reason: ev.is_exception ? ev.exception_reason : ''
      };
      let nextFp = buildCanonicalFp(mergedEv);
      if (existingFp.has(nextFp) && nextFp !== existingEv.fingerprint) {
        nextFp = `${nextFp}|${existingEv.id}`;
      }
      if (existingEv.fingerprint) existingFp.delete(existingEv.fingerprint);
      mergedEv.fingerprint = nextFp;
      existingFp.add(nextFp);
      existingByKey.set(key, mergedEv);

      if (mergedEv.is_exception) {
        exceptions.push({
          employee_no: mergedEv.employee_no,
          employee_name: mergedEv.employee_name,
          work_date: mergedEv.work_date,
          reason: mergedEv.exception_reason
        });
      }
      updated.push(mergedEv);
      continue;
    }

    let fp = buildCanonicalFp(ev);
    if (existingFp.has(fp)) {
      duplicateCount++;
      continue;
    }
    ev.fingerprint = fp;
    existingFp.add(fp);
    existingByKey.set(key, ev);

    if (ev.is_exception) {
      exceptions.push({
        employee_no: ev.employee_no,
        employee_name: ev.employee_name,
        work_date: ev.work_date,
        reason: ev.exception_reason
      });
    }
    accepted.push(ev);
  }

  const allTouched = [...accepted, ...updated];
  const dates = allTouched.map(a => a.work_date).filter(Boolean).sort();
  const batch = {
    id: `batch-${computeSimpleHashHex(`${filename}|${Date.now()}|${allTouched.length}`)}`,
    source_type: sourceType,
    filename,
    file_hash: computeSimpleHashHex(JSON.stringify(rawPunches.slice(0, 200)) + filename),
    period_start: dates[0] || null,
    period_end: dates[dates.length - 1] || null,
    row_count: rawPunches.length,
    inserted_count: accepted.length + updated.length,
    duplicate_count: duplicateCount,
    exception_count: exceptions.length,
    status: exceptions.length ? 'partial_exceptions' : 'completed',
    created_at: new Date().toISOString()
  };

  return {
    batch,
    accepted,
    updated,
    continuedCount: updated.length,
    duplicateCount,
    hrLockedSkipped,
    hrLockedSkippedCount: hrLockedSkipped.length,
    exceptions
  };
}

export function consolidateCrossSourceEvents(rawEvents = [], sourcePriority = [], rangeStart = '', rangeEnd = '') {
  const prio = Array.isArray(sourcePriority) && sourcePriority.length
    ? sourcePriority
    : DEFAULT_OPS_SETTINGS.attendance.sourcePriority;
  const priorityIndex = src => {
    const idx = prio.indexOf(src);
    return idx >= 0 ? idx : 99;
  };
  const isWeakStatus = val => {
    const s = String(val || '').trim().toUpperCase();
    return !s || s === '-' || s === '—' || s === 'PERLU_PEMERIKSAAN_HR';
  };

  const buckets = new Map();
  for (const ev of rawEvents || []) {
    if (!ev || ev.is_exception === true) continue;
    const wd = String(ev.work_date || '').slice(0, 10);
    if (!wd) continue;
    if (rangeStart && wd < rangeStart) continue;
    if (rangeEnd && wd > rangeEnd) continue;
    const nikKey = compactNik(ev.employee_no || '');
    if (!nikKey) continue;
    const k = `${nikKey}|${wd}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(ev);
  }

  const eventMap = new Map();
  for (const [k, list] of buckets.entries()) {
    const ordered = [...list].sort((a, b) => {
      const aSan = sanitizePunchPair(a.check_in, a.check_out);
      const aStrong = !isWeakStatus(a.source_status || a.raw_code);
      const bSan = sanitizePunchPair(b.check_in, b.check_out);
      const bStrong = !isWeakStatus(b.source_status || b.raw_code);
      const aUse = (aSan.check_in || aSan.check_out || aStrong) ? 0 : 1;
      const bUse = (bSan.check_in || bSan.check_out || bStrong) ? 0 : 1;
      if (aUse !== bUse) return aUse - bUse;
      return priorityIndex(a.source_type) - priorityIndex(b.source_type);
    });

    const primary = ordered[0];
    let mergedIn = '';
    let mergedOut = '';
    let bestRawCode = '';
    let bestSourceStatus = '';
    let anyReholzOntime = false;
    let mergedPayload = {};

    for (const ev of ordered) {
      const merged = mergePunchWindows(mergedIn, mergedOut, ev.check_in || '', ev.check_out || '');
      mergedIn = merged.check_in;
      mergedOut = merged.check_out;
      if (isReholzKetOntime(ev)) anyReholzOntime = true;
      if (ev.raw_payload && typeof ev.raw_payload === 'object') {
        mergedPayload = { ...ev.raw_payload, ...mergedPayload };
      }
      if (!bestSourceStatus && !isWeakStatus(ev.source_status || ev.raw_code)) {
        bestSourceStatus = ev.source_status || ev.raw_code || '';
        bestRawCode = ev.raw_code || bestSourceStatus;
      }
    }
    if (anyReholzOntime && !mergedPayload.ket) {
      mergedPayload.ket = 'Ontime';
    }
    if (!bestSourceStatus) {
      bestSourceStatus = primary.source_status || '';
      bestRawCode = primary.raw_code || '';
    }

    eventMap.set(k, {
      ...primary,
      check_in: mergedIn,
      check_out: mergedOut,
      raw_code: bestRawCode,
      source_status: bestSourceStatus,
      raw_payload: mergedPayload
    });
  }
  return eventMap;
}

export function shiftIsoDate(isoDate = '2026-11-06', deltaDays = 0) {
  const baseMs = Date.parse(`${String(isoDate || '2026-11-06').slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return '2026-11-06';
  const next = new Date(baseMs + Math.round(Number(deltaDays) || 0) * 86400000);
  return next.toISOString().slice(0, 10);
}

const ID_DAY_SHORTS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const ID_DAY_FULL = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function formatShortIdDate(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const dow = d.getUTCDay();
  return `${ID_DAY_FULL[dow]}, ${formatDmyDash(isoDate)}`;
}

export function getWeeklyMealPeriodWindow(anchorDateIso = '2026-11-06', settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).attendance;
  const startDow = cfg.mealPeriodStartDay ?? 5; // Default 5 = Jumat
  const lengthDays = Math.max(1, cfg.mealPeriodLengthDays ?? 7);
  const cleanAnchor = /^\d{4}-\d{2}-\d{2}$/.test(String(anchorDateIso || '').trim())
    ? String(anchorDateIso).trim()
    : '2026-11-06';
  const anchorDow = new Date(`${cleanAnchor}T00:00:00Z`).getUTCDay();
  const backDays = (anchorDow - startDow + 7) % 7;
  const startDate = shiftIsoDate(cleanAnchor, -backDays);

  const dates = [];
  const dayMeta = [];
  for (let i = 0; i < lengthDays; i++) {
    const dateStr = shiftIsoDate(startDate, i);
    const d = new Date(`${dateStr}T00:00:00Z`);
    const dow = d.getUTCDay();
    dates.push(dateStr);
    dayMeta.push({
      dateStr,
      dayNum: d.getUTCDate(),
      monthNum: d.getUTCMonth() + 1,
      dow,
      dayShort: ID_DAY_SHORTS[dow],
      dayFull: ID_DAY_FULL[dow],
      isSunday: dow === 0
    });
  }
  const endDate = dates[dates.length - 1];
  return {
    startDate,
    endDate,
    dates,
    dayMeta,
    label: `${formatShortIdDate(startDate)} s/d ${formatShortIdDate(endDate)}`
  };
}

export function getStaffPayrollPeriodWindow(periodKey = '2026-11', settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).attendance;
  const match = String(periodKey || '').match(/^(\d{4})-(\d{2})$/);
  const year = match ? Number(match[1]) : 2026;
  const month = match ? Number(match[2]) : 11;
  const startMonth = month === 1 ? 12 : month - 1;
  const startYear = month === 1 ? year - 1 : year;
  const startDate = `${startYear}-${pad2(startMonth)}-${pad2(cfg.cutoffStartDay)}`;
  const endDate = `${year}-${pad2(month)}-${pad2(cfg.cutoffEndDay)}`;

  const dates = [];
  const dayMeta = [];
  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    const dow = cur.getUTCDay();
    dates.push(iso);
    dayMeta.push({
      dateStr: iso,
      dayNum: cur.getUTCDate(),
      monthNum: cur.getUTCMonth() + 1,
      dow,
      dayShort: ID_DAY_SHORTS[dow],
      isSunday: dow === 0
    });
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return { periodKey: `${year}-${pad2(month)}`, startDate, endDate, dates, dayMeta };
}

export function shiftMonthKey(periodKey = '2026-12', deltaMonths = 0) {
  const m = String(periodKey || '').match(/^(\d{4})-(\d{2})$/);
  const baseY = m ? Number(m[1]) : 2026;
  const baseM = m ? Number(m[2]) - 1 : 11;
  const d = new Date(Date.UTC(baseY, baseM + Math.trunc(Number(deltaMonths) || 0), 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

export function getStaffPayrollPeriodKeyForDate(isoDate = '2026-12-09', settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).attendance;
  const clean = String(isoDate || '').trim().slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return shiftMonthKey('2026-12', 0);
  const baseKey = `${m[1]}-${m[2]}`;
  const day = Number(m[3]);
  const startDay = Number(cfg.cutoffStartDay || 6);
  const endDay = Number(cfg.cutoffEndDay || 5);
  if (startDay > endDay && day >= startDay) {
    return shiftMonthKey(baseKey, 1);
  }
  return baseKey;
}

export function processStaffAttendancePeriod({
  periodKey = '2026-11',
  employees = [],
  rawEvents = [],
  calendarDays = [],
  holidaySchedules = [],
  leaveBalances = [],
  existingReviews = [],
  mealOverrides = [],
  settings = DEFAULT_OPS_SETTINGS,
  dateRange = null
}) {
  const cfg = normalizeSettingsFast(settings);
  const attCfg = cfg.attendance;
  const win = getStaffPayrollPeriodWindow(periodKey, cfg);
  const rangeStart = dateRange?.startDate ? String(dateRange.startDate).slice(0, 10) : win.startDate;
  const rangeEnd = dateRange?.endDate ? String(dateRange.endDate).slice(0, 10) : win.endDate;
  const calByDate = new Map(calendarDays.map(c => [c.cal_date, c]));
  const reviewMap = new Map(
    existingReviews
      .filter(r => r && r.work_date && r.employee_no)
      .map(r => [`${compactNik(r.employee_no)}|${r.work_date}`, r])
  );
  const mealOvMap = new Map(
    mealOverrides
      .filter(m => m && m.work_date && m.employee_no)
      .map(m => [`${compactNik(m.employee_no)}|${m.work_date}`, m])
  );
  const leaveByNik = new Map(leaveBalances.map(l => [compactNik(l.employee_no), l]));
  const holidayScheduleSet = new Set(
    holidaySchedules.map(h => `${compactNik(h.employee_no)}|${h.work_date}`)
  );

  const eventMap = consolidateCrossSourceEvents(rawEvents, attCfg.sourcePriority, rangeStart, rangeEnd);

  const summaries = [];
  const dailyRecords = [];

  for (const emp of employees) {
    const nikKey = compactNik(emp.employee_no);
    const isDriver = /SOPIR|DRIVER/i.test(String(emp.position || '')) || /SOPIR|DRIVER/i.test(String(emp.department || ''));
    const isReholzEmp = isReholzEmployeeRecord(emp, null);

    const counts = {
      H: 0,
      S: 0,
      I: 0,
      A: 0,
      T: 0,
      PA: 0,
      CT: 0,
      L: 0,
      DS: 0,
      PENDING: 0
    };
    let scheduledWorkDays = 0;
    const empDays = [];

    const mealEx = resolveEmployeeMealException(emp, cfg);

    for (let di = 0; di < win.dates.length; di++) {
      const dateStr = win.dates[di];
      if (dateStr < rangeStart || dateStr > rangeEnd) continue;
      const meta = win.dayMeta[di];
      if (emp.join_date && dateStr < emp.join_date) {
        empDays.push({
          work_date: dateStr,
          dayNum: meta.dayNum,
          dayShort: meta.dayShort,
          isOffDay: false,
          isSunday: meta.isSunday,
          isHoliday: false,
          code: '-',
          locked: true,
          source_type: '',
          ruleFlags: [],
          note: 'Belum bergabung'
        });
        continue;
      }

      const cal = calByDate.get(dateStr);
      const dayOfWeek = meta.dow;
      const isWeekend = dayOfWeek === 0 || cal?.day_type === 'WEEKEND';
      const isHoliday = cal?.day_type === 'HOLIDAY' || cal?.day_type === 'CUTI_BERSAMA';
      const isScheduledHolidayWork = holidayScheduleSet.has(`${nikKey}|${dateStr}`);
      const isOffDay = isWeekend || (isHoliday && !isScheduledHolidayWork);

      const schedule = resolveStaffWorkSchedule(emp, dateStr, cfg);
      const ev = eventMap.get(`${nikKey}|${dateStr}`);
      const review = reviewMap.get(`${nikKey}|${dateStr}`);
      const mealOverride = mealOvMap.get(`${nikKey}|${dateStr}`) || null;

      const checkIn = normalizeTimeString(review?.check_in_time || '') || ev?.check_in || '';
      const checkOut = normalizeTimeString(review?.check_out_time || '') || ev?.check_out || '';
      const reholzOntime = (isReholzEmp || isReholzEmployeeRecord(emp, ev)) && isReholzKetOntime(ev);

      const rawArrivalEval = checkIn
        ? evaluateStaffArrivalStatus({
            checkInTime: checkIn,
            scheduleStart: schedule.startTime,
            settings: cfg,
            manualMealOverride: mealOverride
          })
        : null;
      const arrivalEval = rawArrivalEval && reholzOntime
        ? {
            ...rawArrivalEval,
            isLate: false,
            code: 'H',
            getsMealAllowance: mealOverride && typeof mealOverride.eligible === 'boolean' ? mealOverride.eligible : true,
            mealReason: mealOverride?.reason || 'Ket Reholz: Ontime'
          }
        : rawArrivalEval;
      const rawDepartureEval = checkOut
        ? evaluateStaffDepartureStatus({
            checkOutTime: checkOut,
            scheduleEnd: schedule.endTime,
            workDate: dateStr,
            settings: cfg
          })
        : null;
      const departureEval = rawDepartureEval && reholzOntime
        ? {
            ...rawDepartureEval,
            isEarlyLeave: false,
            isEarlyMealForfeit: false,
            code: 'H'
          }
        : rawDepartureEval;

      const hasIncompletePair = Boolean(checkIn) !== Boolean(checkOut);
      const ruleFlags = [];
      const isLateByRule = !reholzOntime && !(isDriver && attCfg.exemptDriverLateFlag) && Boolean(arrivalEval?.isLate);
      const isEarlyByRule = !reholzOntime && !(isDriver && attCfg.exemptDriverLateFlag) && Boolean(departureEval?.isEarlyLeave);
      if (isLateByRule) ruleFlags.push('T');
      if (isEarlyByRule) ruleFlags.push('PA');
      if (hasIncompletePair && attCfg.mealRequireCheckout !== false) {
        ruleFlags.push(checkIn ? 'Tanpa Clock Out' : 'Tanpa Clock In');
      }

      let finalCode = '';
      let isConfirmed = false;
      let needsReview = false;

      if (attCfg.preserveConfirmedReviews && review?.is_confirmed && review.final_code) {
        finalCode = normalizeStaffAttendanceCode(review.final_code, { isReholz: isReholzEmp });
        isConfirmed = true;
      } else if (review && review.is_confirmed === false && review.final_code === 'PERLU_PEMERIKSAAN_HR') {
        finalCode = 'PERLU_PEMERIKSAAN_HR';
        isConfirmed = false;
        needsReview = true;
      } else if (ev) {
        const isReholz = isReholzEmp || isReholzEmployeeRecord(emp, ev);
        const rawNorm = normalizeStaffAttendanceCode(ev.source_status || ev.raw_code, { isReholz });
        if (['S', 'I', 'A', 'CT', 'L', 'DS'].includes(rawNorm)) {
          finalCode = rawNorm;
        } else if (checkIn && checkOut) {
          if (isOffDay || reholzOntime) {
            finalCode = 'H';
          } else if (isLateByRule && isEarlyByRule) {
            finalCode = attCfg.lateAndEarlyPriority === 'PA' ? 'PA' : 'T';
          } else if (isLateByRule) {
            finalCode = 'T';
          } else if (isEarlyByRule) {
            finalCode = 'PA';
          } else {
            finalCode = 'H';
          }
        } else if (hasIncompletePair && attCfg.mealRequireCheckout !== false && !reholzOntime) {
          finalCode = 'PERLU_PEMERIKSAAN_HR';
          needsReview = true;
        } else if (checkIn || checkOut) {
          if (isOffDay || reholzOntime) {
            finalCode = 'H';
          } else if (isLateByRule && isEarlyByRule) {
            finalCode = attCfg.lateAndEarlyPriority === 'PA' ? 'PA' : 'T';
          } else if (isLateByRule) {
            finalCode = 'T';
          } else if (isEarlyByRule) {
            finalCode = 'PA';
          } else {
            finalCode = 'H';
          }
        } else if (rawNorm === 'H') {
          finalCode = 'H';
        } else if (['T', 'PA'].includes(rawNorm)) {
          finalCode = reholzOntime ? 'H' : rawNorm;
        } else {
          finalCode = attCfg.autoMarkNoPunchAs;
          needsReview = finalCode === 'PERLU_PEMERIKSAAN_HR';
        }
      } else if (review?.final_code) {
        finalCode = normalizeStaffAttendanceCode(review.final_code);
        isConfirmed = Boolean(review.is_confirmed);
      } else if (isOffDay) {
        finalCode = 'L';
      } else {
        finalCode = attCfg.autoMarkNoPunchAs;
        needsReview = finalCode === 'PERLU_PEMERIKSAAN_HR';
      }

      if (!isOffDay) scheduledWorkDays++;

      if (finalCode === 'PERLU_PEMERIKSAAN_HR') {
        counts.PENDING++;
      } else if (Object.prototype.hasOwnProperty.call(counts, finalCode)) {
        counts[finalCode]++;
      }

      const mealResolution = resolveStaffDayMealEligibility({
        employee: emp,
        workDate: dateStr,
        dow: meta.dow,
        isOffDay,
        attCode: finalCode,
        checkIn,
        checkOut,
        arrivalEval,
        departureEval,
        mealOverride,
        settings: cfg
      });
      const staffOtHours = computeStaffDayOvertimeHours({
        isOffDay,
        isSaturday: schedule.isSaturday,
        checkIn,
        checkOut,
        scheduleEnd: schedule.endTime
      });
      const exBlocksEkstra = mealEx?.mode === 'none' && !mealEx.includeEkstraMeal;
      const hasCompletePunchForOt = attCfg.mealRequireCheckout === false || Boolean(checkIn && checkOut);
      const ekstraMealAmount = !exBlocksEkstra && hasCompletePunchForOt && (['H', 'T', 'PA'].includes(finalCode) || (isOffDay && checkIn && checkOut))
        ? calculateEkstraMeal(staffOtHours, cfg)
        : 0;

      const rec = {
        employee_no: emp.employee_no,
        work_date: dateStr,
        dayNum: meta.dayNum,
        dayShort: meta.dayShort,
        isOffDay,
        isSunday: meta.isSunday,
        isHoliday,
        check_in: checkIn,
        check_out: checkOut,
        scheduleStart: schedule.startTime,
        scheduleEnd: schedule.endTime,
        ruleFlags,
        getsMealAllowance: mealResolution.eligible,
        mealAmount: mealResolution.amount,
        mealReason: mealResolution.reason,
        mealOverridden: mealResolution.overridden,
        overtimeHours: staffOtHours,
        ekstraMealAmount,
        raw_code: ev?.raw_code || '',
        code: finalCode,
        is_confirmed: isConfirmed,
        needs_review: needsReview,
        review_reason: review?.reason || '',
        source_type: ev?.source_type || (isOffDay ? 'calendar' : 'none')
      };
      empDays.push(rec);
      dailyRecords.push(rec);
    }

    const totalPresent = counts.H + counts.T + counts.PA + counts.DS;
    const totalHadir = Math.round((counts.H + counts.T + counts.PA + counts.DS + counts.CT) * 100) / 100;
    const absenPotong = counts.A;
    const totalPotonganHari = Math.round((absenPotong + counts.T * attCfg.latePenaltyWeight) * 100) / 100;
    const bobotKetidakhadiran = Math.round((absenPotong + counts.S + counts.I + counts.T * attCfg.latePenaltyWeight) * 100) / 100;
    const basis = scheduledWorkDays > 0 ? Math.min(scheduledWorkDays, attCfg.workingDaysBasis) : attCfg.workingDaysBasis;
    const effectivePaidDays = Math.min(attCfg.maxPaidDaysCap, Math.max(0, totalHadir - totalPotonganHari));
    const presencePct = basis > 0 ? Math.round((totalHadir / basis) * 10000) / 100 : 100;
    const absenceRatio = basis > 0 ? bobotKetidakhadiran / basis : 0;
    const evalStatus = absenceRatio > attCfg.warningAbsenceThreshold ? 'Perhatian / Surat Peringatan' : 'Baik';
    const leaveBal = leaveByNik.get(nikKey) || null;

    summaries.push({
      period_key: win.periodKey,
      employee_no: emp.employee_no,
      employee_name: emp.full_name,
      department: emp.department || '',
      position: emp.position || '',
      home_base: emp.home_base || 'PASURUAN',
      company_entity: normalizeCompanyEntity(emp.company_entity || 'MITRA'),
      is_driver: isDriver,
      scheduled_days: scheduledWorkDays,
      counts,
      totalPresent,
      totalHadir,
      absenPotong,
      totalPotonganHari,
      bobotKetidakhadiran,
      effectivePaidDays: Math.round(effectivePaidDays * 100) / 100,
      presencePct,
      evalStatus,
      remainingLeave: leaveBal ? leaveBal.remaining_leave : null,
      leaveCandidate: Boolean(counts.A > 0 && leaveBal && Number(leaveBal.remaining_leave) > 0),
      days: empDays
    });
  }

  return { window: win, summaries, dailyRecords };
}

export function processStaffMealAllowanceReport({
  anchorDateIso = '2026-11-06',
  employees = [],
  rawEvents = [],
  calendarDays = [],
  holidaySchedules = [],
  existingReviews = [],
  mealOverrides = [],
  settings = DEFAULT_OPS_SETTINGS
} = {}) {
  const cfg = normalizeSettingsFast(settings);
  const attCfg = cfg.attendance;
  const win = getWeeklyMealPeriodWindow(anchorDateIso, cfg);
  const dailyAmount = Math.round(Number(attCfg.mealAllowanceAmount || 0));

  const calByDate = new Map(calendarDays.map(c => [c.cal_date, c]));
  const reviewMap = new Map(
    existingReviews
      .filter(r => r && r.work_date && r.employee_no)
      .map(r => [`${compactNik(r.employee_no)}|${r.work_date}`, r])
  );
  const mealOvMap = new Map(
    mealOverrides
      .filter(m => m && m.work_date && m.employee_no)
      .map(m => [`${compactNik(m.employee_no)}|${m.work_date}`, m])
  );
  const holidayScheduleSet = new Set(
    holidaySchedules.map(h => `${compactNik(h.employee_no)}|${h.work_date}`)
  );

  const eventMap = consolidateCrossSourceEvents(rawEvents, attCfg.sourcePriority, win.startDate, win.endDate);

  const dailyTotals = win.dates.map(dateStr => ({
    dateStr,
    eligibleCount: 0,
    totalAmount: 0,
    ekstraMealCount: 0,
    totalEkstraMealAmount: 0,
    totalCombinedAmount: 0
  }));
  const rows = [];
  let grandTotalEligibleDays = 0;
  let grandTotalAmount = 0;
  let grandTotalEkstraMealAmount = 0;
  let grandTotalCombinedAmount = 0;

  for (const emp of employees) {
    const nikKey = compactNik(emp.employee_no);
    const isReholzEmp = isReholzEmployeeRecord(emp, null);
    const mealEx = resolveEmployeeMealException(emp, cfg);
    const days = [];
    let empEligibleDays = 0;
    let empTotalAmount = 0;
    let empTotalEkstraMealAmount = 0;

    for (let di = 0; di < win.dates.length; di++) {
      const dateStr = win.dates[di];
      const meta = win.dayMeta[di];
      const cal = calByDate.get(dateStr);
      const isWeekend = meta.dow === 0 || cal?.day_type === 'WEEKEND';
      const isHoliday = cal?.day_type === 'HOLIDAY' || cal?.day_type === 'CUTI_BERSAMA';
      const isScheduledHolidayWork = holidayScheduleSet.has(`${nikKey}|${dateStr}`);
      const isOffDay = isWeekend || (isHoliday && !isScheduledHolidayWork);

      const schedule = resolveStaffWorkSchedule(emp, dateStr, cfg);
      const ev = eventMap.get(`${nikKey}|${dateStr}`);
      const review = reviewMap.get(`${nikKey}|${dateStr}`);
      const override = mealOvMap.get(`${nikKey}|${dateStr}`) || null;
      const checkIn = normalizeTimeString(review?.check_in_time || '') || ev?.check_in || '';
      const checkOut = normalizeTimeString(review?.check_out_time || '') || ev?.check_out || '';
      const reholzOntime = (isReholzEmp || isReholzEmployeeRecord(emp, ev)) && isReholzKetOntime(ev);

      let attCode = '';
      if (attCfg.preserveConfirmedReviews && review?.is_confirmed && review.final_code) {
        attCode = normalizeStaffAttendanceCode(review.final_code, { isReholz: isReholzEmp });
      } else if (ev) {
        const isReholz = isReholzEmp || isReholzEmployeeRecord(emp, ev);
        const rawNorm = normalizeStaffAttendanceCode(ev.source_status || ev.raw_code, { isReholz });
        if (['S', 'I', 'A', 'CT', 'L', 'DS'].includes(rawNorm)) attCode = rawNorm;
        else if (checkIn || checkOut) attCode = 'H';
      } else if (review?.final_code) {
        attCode = normalizeStaffAttendanceCode(review.final_code, { isReholz: isReholzEmp });
      } else if (isOffDay) {
        attCode = 'L';
      }

      const rawArrivalEval = checkIn
        ? evaluateStaffArrivalStatus({
            checkInTime: checkIn,
            scheduleStart: schedule.startTime,
            settings: cfg
          })
        : null;
      const arrivalEval = rawArrivalEval && reholzOntime
        ? {
            ...rawArrivalEval,
            isLate: false,
            code: 'H',
            getsMealAllowance: true,
            mealReason: 'Ket Reholz: Ontime'
          }
        : rawArrivalEval;
      const rawDepartureEval = checkOut
        ? evaluateStaffDepartureStatus({
            checkOutTime: checkOut,
            scheduleEnd: schedule.endTime,
            workDate: dateStr,
            settings: cfg
          })
        : null;
      const departureEval = rawDepartureEval && reholzOntime
        ? {
            ...rawDepartureEval,
            isEarlyLeave: false,
            isEarlyMealForfeit: false,
            code: 'H'
          }
        : rawDepartureEval;

      let eligible = false;
      let overridden = false;
      let reason = '';
      let amount = 0;

      if (emp.join_date && dateStr < emp.join_date) {
        eligible = false;
        reason = 'Belum bergabung';
      } else {
        const res = resolveStaffDayMealEligibility({
          employee: emp,
          workDate: dateStr,
          dow: meta.dow,
          isOffDay,
          attCode,
          checkIn,
          checkOut,
          arrivalEval,
          departureEval,
          mealOverride: override,
          settings: cfg
        });
        eligible = res.eligible;
        overridden = res.overridden;
        reason = res.reason;
        amount = res.amount;
      }

      const staffOtHours = emp.join_date && dateStr < emp.join_date
        ? 0
        : computeStaffDayOvertimeHours({
            isOffDay,
            isSaturday: schedule.isSaturday,
            checkIn,
            checkOut,
            scheduleEnd: schedule.endTime
          });
      const exBlocksEkstra = mealEx?.mode === 'none' && !mealEx.includeEkstraMeal;
      const hasCompletePunchForOt = attCfg.mealRequireCheckout === false || Boolean(checkIn && checkOut);
      const canGetOtMeal = !exBlocksEkstra &&
        hasCompletePunchForOt &&
        !(emp.join_date && dateStr < emp.join_date) &&
        !['S', 'I', 'A', 'CT', 'DS'].includes(attCode);
      const ekstraMealAmount = canGetOtMeal ? calculateEkstraMeal(staffOtHours, cfg) : 0;

      if (eligible) {
        empEligibleDays++;
        empTotalAmount += amount;
        dailyTotals[di].eligibleCount++;
        dailyTotals[di].totalAmount += amount;
      }
      if (ekstraMealAmount > 0) {
        empTotalEkstraMealAmount += ekstraMealAmount;
        dailyTotals[di].ekstraMealCount++;
        dailyTotals[di].totalEkstraMealAmount += ekstraMealAmount;
      }
      dailyTotals[di].totalCombinedAmount += amount + ekstraMealAmount;

      days.push({
        work_date: dateStr,
        dayShort: meta.dayShort,
        dayNum: meta.dayNum,
        dow: meta.dow,
        isOffDay,
        check_in: checkIn,
        check_out: checkOut,
        scheduleStart: schedule.startTime,
        scheduleEnd: schedule.endTime,
        attCode: attCode || (isOffDay ? 'L' : ''),
        eligible,
        amount,
        overtimeHours: staffOtHours,
        ekstraMealAmount,
        combinedAmount: amount + ekstraMealAmount,
        overridden,
        reason
      });
    }

    const empTotalCombined = empTotalAmount + empTotalEkstraMealAmount;
    grandTotalEligibleDays += empEligibleDays;
    grandTotalAmount += empTotalAmount;
    grandTotalEkstraMealAmount += empTotalEkstraMealAmount;
    grandTotalCombinedAmount += empTotalCombined;

    rows.push({
      employee_no: emp.employee_no,
      employee_name: emp.full_name,
      department: emp.department || '',
      home_base: emp.home_base || 'PASURUAN',
      company_entity: normalizeCompanyEntity(emp.company_entity || 'MITRA'),
      mealException: mealEx || null,
      days,
      totalEligibleDays: empEligibleDays,
      totalAmount: empTotalAmount,
      totalEkstraMealAmount: empTotalEkstraMealAmount,
      totalCombinedAmount: empTotalCombined
    });
  }

  return {
    window: win,
    dailyAmount,
    saturdayAmount: Math.round(Number(attCfg.saturdayMealAllowanceAmount ?? 7500)),
    rows,
    dailyTotals,
    grandTotalEligibleDays,
    grandTotalAmount,
    grandTotalEkstraMealAmount,
    grandTotalCombinedAmount
  };
}

export function groupMealReportByDepartment(mealReport = null) {
  const base = mealReport && typeof mealReport === 'object'
    ? mealReport
    : {
        window: { dayMeta: [] },
        dailyAmount: 0,
        saturdayAmount: 0,
        rows: [],
        dailyTotals: [],
        grandTotalEligibleDays: 0,
        grandTotalAmount: 0,
        grandTotalEkstraMealAmount: 0,
        grandTotalCombinedAmount: 0
      };
  const dayCount = Array.isArray(base.window?.dayMeta) ? base.window.dayMeta.length : 0;
  const groupsMap = new Map();

  for (const row of base.rows || []) {
    const rawDept = String(row?.department || '').trim().toUpperCase() || 'TANPA DEPARTEMEN';
    const isReholz = isReholzCompanyEntity(row?.company_entity || '') || /RADIN|REHOLZ/.test(rawDept);
    const displayDept = isReholz
      ? (rawDept.includes('PT RADIN MITRA LESTARI') ? rawDept : `${rawDept} - PT Radin Mitra Lestari`)
      : rawDept;
    const groupKey = `${isReholz ? 'REHOLZ' : 'MITRA'}|${rawDept}`;

    if (!groupsMap.has(groupKey)) {
      groupsMap.set(groupKey, {
        department: displayDept,
        rawDepartment: rawDept,
        company_entity: isReholz ? 'REHOLZ' : 'MITRA',
        isReholz,
        rows: [],
        dailyTotals: Array.from({ length: dayCount }, (_, i) => ({
          work_date: base.window?.dayMeta?.[i]?.dateStr || '',
          eligibleCount: 0,
          totalAmount: 0,
          ekstraMealCount: 0,
          totalEkstraMealAmount: 0,
          totalCombinedAmount: 0
        })),
        totalEligibleDays: 0,
        totalAmount: 0,
        totalEkstraMealAmount: 0,
        totalCombinedAmount: 0
      });
    }
    const g = groupsMap.get(groupKey);
    g.rows.push(row);
    g.totalEligibleDays += Number(row.totalEligibleDays || 0);
    g.totalAmount += Number(row.totalAmount || 0);
    g.totalEkstraMealAmount += Number(row.totalEkstraMealAmount || 0);
    g.totalCombinedAmount += Number(row.totalCombinedAmount ?? row.totalAmount ?? 0);

    (row.days || []).forEach((d, idx) => {
      const dt = g.dailyTotals[idx];
      if (!dt) return;
      if (d.eligible) {
        dt.eligibleCount += 1;
        dt.totalAmount += Number(d.amount || 0);
      }
      if ((d.ekstraMealAmount || 0) > 0) {
        dt.ekstraMealCount += 1;
        dt.totalEkstraMealAmount += Number(d.ekstraMealAmount || 0);
      }
      dt.totalCombinedAmount += Number(d.amount || 0) + Number(d.ekstraMealAmount || 0);
    });
  }

  const departments = [...groupsMap.values()].sort((a, b) => {
    if (a.isReholz !== b.isReholz) return a.isReholz ? 1 : -1;
    if (a.rawDepartment === 'TANPA DEPARTEMEN' && b.rawDepartment !== 'TANPA DEPARTEMEN') return 1;
    if (b.rawDepartment === 'TANPA DEPARTEMEN' && a.rawDepartment !== 'TANPA DEPARTEMEN') return -1;
    return a.rawDepartment.localeCompare(b.rawDepartment, 'id');
  });

  return {
    departments,
    global: base
  };
}

export function computeEmployeeDirectoryDelta(incomingRows = [], existingEmployees = []) {
  const existingByNik = new Map(existingEmployees.map(e => [compactNik(e.employee_no), e]));
  const incomingKeys = new Set();
  const compareFields = [
    'full_name',
    'department',
    'position',
    'employment_status',
    'join_date',
    'contract_start_date',
    'contract_end_date',
    'address',
    'phone',
    'home_base',
    'company_entity'
  ];

  const items = [];
  let newCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  let conflictCount = 0;

  for (const row of incomingRows) {
    const nikKey = compactNik(row.employee_no || '');
    if (!nikKey) continue;
    if (incomingKeys.has(nikKey)) {
      conflictCount++;
      items.push({
        kind: 'conflict',
        employee_no: row.employee_no,
        full_name: row.full_name,
        reason: 'NIK duplikat di file snapshot baru',
        diffs: [],
        incoming: row,
        existing: existingByNik.get(nikKey) || null
      });
      continue;
    }
    incomingKeys.add(nikKey);
    const existing = existingByNik.get(nikKey);
    if (!existing) {
      newCount++;
      items.push({
        kind: 'new',
        employee_no: row.employee_no,
        full_name: row.full_name,
        reason: 'Karyawan baru di snapshot',
        diffs: compareFields.filter(f => row[f]).map(f => ({ field: f, from: '', to: row[f] })),
        incoming: row,
        existing: null
      });
      continue;
    }

    const diffs = [];
    for (const f of compareFields) {
      let a = String(existing[f] ?? '').trim();
      let b = String(row[f] ?? '').trim();
      if (f === 'home_base') {
        a = normalizeHomeBase(a || 'PASURUAN');
        b = normalizeHomeBase(b || 'PASURUAN');
      } else if (f === 'company_entity') {
        a = normalizeCompanyEntity(a || 'MITRA');
        b = normalizeCompanyEntity(b || 'MITRA');
      }
      if (a !== b) diffs.push({ field: f, from: a, to: b });
    }
    if (diffs.length) {
      changedCount++;
      items.push({
        kind: 'changed',
        employee_no: row.employee_no,
        full_name: row.full_name,
        reason: `${diffs.length} kolom berubah`,
        diffs,
        incoming: row,
        existing
      });
    } else {
      unchangedCount++;
      items.push({
        kind: 'unchanged',
        employee_no: row.employee_no,
        full_name: row.full_name,
        reason: 'Identik',
        diffs: [],
        incoming: row,
        existing
      });
    }
  }

  let notFoundCount = 0;
  for (const ex of existingEmployees) {
    const key = compactNik(ex.employee_no);
    if (key && !incomingKeys.has(key)) {
      notFoundCount++;
      items.push({
        kind: 'not_found',
        employee_no: ex.employee_no,
        full_name: ex.full_name,
        reason: 'Tidak ada pada snapshot terbaru (mungkin resign / tidak diekspor)',
        diffs: [],
        incoming: null,
        existing: ex
      });
    }
  }

  return {
    items,
    summary: { newCount, changedCount, unchangedCount, conflictCount, notFoundCount }
  };
}

export function parseCutiSpreadsheetRows(aoa = [], employees = [], settings = DEFAULT_OPS_SETTINGS, sheet = null) {
  const cfg = normalizeOpsSettings(settings).cuti;
  const headerIdx = findHeaderRowIndex(aoa, [/NAMA/, /CUTI/]);
  const start = headerIdx >= 0 ? headerIdx + 2 : 2;
  const empByName = new Map(employees.map(e => [normKey(e.full_name), e]));
  const rows = [];
  const errors = [];
  let seenNumericNo = false;

  for (let i = start; i < aoa.length; i++) {
    const r = aoa[i];
    if (!Array.isArray(r) || !r[1]) continue;
    const rawName = String(r[1] || '').trim();
    if (!rawName || /^JUMLAH|^TOTAL/i.test(rawName)) continue;

    if (Number.isFinite(Number(r[0])) && String(r[0] ?? '').trim() !== '') {
      seenNumericNo = true;
    }

    // Detect spreadsheet formula errors (#REF! etc.) both from string values, SheetJS cell metadata, or blank No column
    const rowNum = i + 1;
    const sheetHasErr = sheet
      ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'].some(col => {
        const cell = sheet[`${col}${rowNum}`];
        return cell && (cell.t === 'e' || /^#(REF|VALUE|NAME|DIV|N\/A)/i.test(String(cell.w || cell.v || '')));
      })
      : false;
    const rowHasRefErr = sheetHasErr
      || r.some(cell => typeof cell === 'string' && /^#(REF|VALUE|NAME|DIV|N\/A)!/i.test(cell.trim()))
      || (seenNumericNo && String(r[0] ?? '').trim() === '');
    if (rowHasRefErr) {
      errors.push(`Baris ${rowNum} (${rawName}) mengandung error Excel (#REF!), nilai dihitung ulang bersih oleh sistem.`);
    }

    const emp = empByName.get(normKey(rawName)) || null;
    const joinDate = parseExcelOrTextDate(r[3]);
    const renewalDate = parseExcelOrTextDate(r[15]);
    const annualQuota = Number.isFinite(Number(r[5])) ? Number(r[5]) : cfg.defaultAnnualQuota;
    const bersama = Number.isFinite(Number(r[6])) ? Number(r[6]) : cfg.cutiBersamaDeduction;

    const diambilDates = [];
    for (let c = 8; c <= 13; c++) {
      const parsedCt = parseExcelOrTextDate(r[c]);
      if (parsedCt) diambilDates.push(parsedCt);
    }

    const remaining = Math.max(0, annualQuota - bersama - diambilDates.length);
    rows.push({
      id: `cuti-imp-${i}`,
      employee_no: emp?.employee_no || '',
      employee_name: rawName,
      pt_entity: emp ? normalizeCompanyEntity(emp.company_entity) : normalizeCompanyEntity(r[2] || 'MITRA'),
      join_date: joinDate,
      period_label: String(r[16] || '').trim(),
      annual_quota: annualQuota,
      cuti_bersama_used: bersama,
      diambil_dates: diambilDates,
      pending_dates: [],
      remaining_leave: remaining,
      renewal_date: renewalDate,
      unmatched_employee: !emp
    });
  }

  return { rows, errors };
}

export function evaluateCutiConfirmationGate(leaveRow, referenceDateIso = '2026-11-23', settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeOpsSettings(settings).cuti;
  if (!cfg.enableConfirmationGate || !leaveRow?.renewal_date) {
    return { requiresConfirmation: false, daysUntilRenewal: null };
  }
  const refMs = Date.parse(`${referenceDateIso}T00:00:00Z`);
  const renMs = Date.parse(`${leaveRow.renewal_date}T00:00:00Z`);
  if (!Number.isFinite(refMs) || !Number.isFinite(renMs)) {
    return { requiresConfirmation: false, daysUntilRenewal: null };
  }
  const days = Math.round((renMs - refMs) / 86400000);
  const requiresConfirmation = days <= cfg.confirmationDaysThreshold;
  return { requiresConfirmation, daysUntilRenewal: days };
}

export function addMinutesToScheduleCutoff(hhmm = '07:30', thresholdMinutes = 1) {
  const m = String(hhmm || '07:30').trim().match(/^(\d{1,2}):(\d{2})/);
  const baseMin = m ? (Number(m[1]) * 60 + Number(m[2])) : (7 * 60 + 30);
  const offset = Math.max(0, Math.round(Number(thresholdMinutes) || 0) - 1);
  const totalMin = Math.min(23 * 60 + 59, baseMin + offset);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${pad2(hh)}:${pad2(mm)}:59`;
}

export function resolveStaffWorkSchedule(emp = {}, workDate = '2026-11-02', settings = DEFAULT_OPS_SETTINGS) {
  const cfg = normalizeSettingsFast(settings);
  const ws = cfg.attendance.workSchedules;
  const dow = workDate ? new Date(`${workDate}T00:00:00Z`).getUTCDay() : 1;
  const isSaturday = dow === 6;
  const isSunday = dow === 0;
  const nikKey = compactNik(emp?.employee_no || '');
  const nameKey = normKey(emp?.full_name || '');
  const isReholz = isReholzCompanyEntity(emp?.company_entity || '') ||
    /RADIN|REHOLZ/.test(String(emp?.department || '').toUpperCase());

  // 1. PT Radin Mitra Lestari (ReHolz) — holds phase 2 regardless of Pasuruan / Surabaya station
  if (isReholz) {
    return {
      ruleSource: 'radin_hold',
      homeBase: 'PT RADIN MITRA LESTARI (REHOLZ)',
      isSunday,
      isSaturday,
      startTime: '08:00',
      endTime: isSaturday ? '12:00' : '17:00',
      note: ws.radinPolicy.notes
    };
  }

  // 2. Manual per-employee exception takes top priority for PT MBM Staff
  const manual = (ws.manualExceptions || []).find(ex =>
    (ex.employee_no && compactNik(ex.employee_no) === nikKey) ||
    (ex.full_name && normKey(ex.full_name) === nameKey)
  );
  if (manual) {
    return {
      ruleSource: 'manual_exception',
      homeBase: manual.homeBase || 'Pengecualian Manual',
      isSunday,
      isSaturday,
      startTime: isSaturday ? manual.saturdayStart : manual.weekdayStart,
      endTime: isSaturday ? manual.saturdayEnd : manual.weekdayEnd,
      note: manual.reason || 'Pengecualian manual jadwal staff'
    };
  }

  // 3. Kiln Dry MMD per-person schedule
  const kiln = (ws.kilnDryPersonnel || []).find(k =>
    (k.employee_no && compactNik(k.employee_no) === nikKey) ||
    (k.full_name && normKey(k.full_name) === nameKey)
  );
  if (kiln) {
    return {
      ruleSource: 'kiln_dry_mmd',
      homeBase: 'Kiln Dry (MMD)',
      isSunday,
      isSaturday,
      startTime: isSaturday ? kiln.saturdayStart : kiln.weekdayStart,
      endTime: isSaturday ? kiln.saturdayEnd : kiln.weekdayEnd,
      note: kiln.notes || 'Jadwal Khusus Kiln Dry'
    };
  }

  // 4. Surabaya & Jakarta vs Pasuruan Home Base (PT. Mitra Binamandiri Makmur)
  const canonHomeBase = normalizeHomeBase(emp?.home_base || '');
  const isSbyJkt = canonHomeBase === 'SURABAYA' || canonHomeBase === 'JAKARTA' ||
    /SURABAYA|\bSBY\b|JAKARTA|\bJKT\b/.test(`${emp?.position || ''} ${emp?.address || ''}`.toUpperCase());
  const block = isSbyJkt ? ws.surabayaJakarta : ws.pasuruan;
  return {
    ruleSource: isSbyJkt ? 'surabaya_jakarta' : 'pasuruan',
    homeBase: block.label,
    isSunday,
    isSaturday,
    startTime: isSaturday ? block.saturdayStart : block.weekdayStart,
    endTime: isSaturday ? block.saturdayEnd : block.weekdayEnd,
    note: ''
  };
}

export function computeStaffDayOvertimeHours({
  isOffDay = false,
  isSaturday = false,
  checkIn = '',
  checkOut = '',
  scheduleEnd = '17:00',
  ekstraAnchorEnd = ''
} = {}) {
  let outSec = timeToSeconds(checkOut);
  const inSec = timeToSeconds(checkIn);
  if (inSec === null || outSec === null) return 0;
  if (outSec < 6 * 3600 && inSec >= 6 * 3600) {
    outSec += 86400;
  }
  if (isOffDay) {
    if (outSec <= inSec) return 0;
    return Math.round(((outSec - inSec) / 3600) * 100) / 100;
  }
  // Hari Sabtu maupun Senin-Jumat Ekstra Meal dihitung mulai anchor 17:00
  // (19:00 = 2j -> 6rb, 21:00 = 4j -> +8rb, 23:00 = 6j -> +10rb, +2j stlh 23:00 = +10rb)
  const effectiveAnchor = ekstraAnchorEnd || (isSaturday ? '17:00' : scheduleEnd);
  const endSec = timeToSeconds(effectiveAnchor);
  if (endSec === null || outSec <= endSec) return 0;
  return Math.round(((outSec - endSec) / 3600) * 100) / 100;
}

export function isReholzSurabayaEmployee(employee = null) {
  if (!employee) return false;
  const entity = normalizeCompanyEntity(employee.company_entity || '');
  const deptUpper = String(employee.department || '').toUpperCase();
  const isReholz = entity === 'REHOLZ' || /RADIN|REHOLZ/.test(deptUpper);
  if (!isReholz) return false;
  const rawHb = String(employee.home_base || employee.branch || employee.cabang || '').trim();
  if (!rawHb) return false;
  return normalizeHomeBase(rawHb) === 'SURABAYA';
}

export function isEmployeeExcludedFromAttendance(employee = null, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  if (!employee) return false;
  if (/ADMIN/i.test(String(employee.employee_no || ''))) return true;
  const cfg = settingsOrAttCfg?.attendance ? normalizeOpsSettings(settingsOrAttCfg) : null;
  const att = cfg ? cfg.attendance : settingsOrAttCfg;
  const drv = cfg ? cfg.driver : settingsOrAttCfg?.driver;

  const excludedNames = Array.isArray(drv?.excludedDriverNames) ? drv.excludedDriverNames : [];
  const nameKey = normKey(employee.full_name || employee.employee_name || '');
  if (nameKey && excludedNames.some(ex => {
    const x = normKey(ex);
    return x && (nameKey === x || nameKey.split(/\s+/).includes(x));
  })) {
    return true;
  }

  const list = Array.isArray(att?.mealExceptions) ? att.mealExceptions : [];
  const nikKey = compactNik(employee.employee_no || '');
  const exRow = list.find(ex =>
    (nikKey && ex.employee_no && compactNik(ex.employee_no) === nikKey) ||
    (nameKey && ex.full_name && normKey(ex.full_name) === nameKey)
  );
  return Boolean(exRow?.excludeAttendance);
}

export function buildDefaultReholzSurabayaMealExceptions(employees = []) {
  const seen = new Set();
  const rows = [];
  const sorted = [...(employees || [])].sort((a, b) =>
    String(a?.full_name || a?.employee_name || '').localeCompare(String(b?.full_name || b?.employee_name || ''), 'id')
  );
  for (const emp of sorted) {
    if (!emp || /ADMIN/i.test(String(emp.employee_no || ''))) continue;
    if (!isReholzSurabayaEmployee(emp)) continue;
    const nikKey = compactNik(emp.employee_no || '');
    if (!nikKey || seen.has(nikKey)) continue;
    seen.add(nikKey);
    rows.push({
      id: `mexc-rhz-${nikKey}`,
      employee_no: String(emp.employee_no || '').trim(),
      full_name: String(emp.full_name || emp.employee_name || '').trim(),
      mode: 'none',
      weekdayAmount: 0,
      saturdayAmount: 0,
      includeEkstraMeal: false,
      excludeAttendance: false,
      reason: 'Reholz Surabaya (Dikecualikan Uang Makan)',
      autoRule: 'reholz_surabaya'
    });
  }
  return rows;
}

export function resolveEmployeeMealException(employee = null, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  if (!employee) return null;
  const att = settingsOrAttCfg?.attendance
    ? normalizeSettingsFast(settingsOrAttCfg).attendance
    : settingsOrAttCfg;
  const list = Array.isArray(att?.mealExceptions) ? att.mealExceptions : [];
  const nikKey = compactNik(employee.employee_no || '');
  const nameKey = normKey(employee.full_name || employee.employee_name || '');
  const manualMatch = list.length
    ? (list.find(ex =>
        (nikKey && ex.employee_no && compactNik(ex.employee_no) === nikKey) ||
        (nameKey && ex.full_name && normKey(ex.full_name) === nameKey)
      ) || null)
    : null;
  if (manualMatch) return manualMatch;
  if (!att?.mealExceptionsManaged && att?.exemptReholzSurabayaFromMeal !== false && isReholzSurabayaEmployee(employee)) {
    return {
      employee_no: employee.employee_no || '',
      full_name: employee.full_name || employee.employee_name || '',
      mode: 'none',
      weekdayAmount: 0,
      saturdayAmount: 0,
      includeEkstraMeal: false,
      excludeAttendance: false,
      reason: 'Reholz Surabaya (Dikecualikan Uang Makan)',
      autoRule: 'reholz_surabaya'
    };
  }
  return null;
}

export function isEmployeeExcludedFromMeal(employee = null, settingsOrAttCfg = DEFAULT_OPS_SETTINGS) {
  if (!employee) return false;
  if (isEmployeeExcludedFromAttendance(employee, settingsOrAttCfg)) return true;
  const ex = resolveEmployeeMealException(employee, settingsOrAttCfg);
  if (!ex) return false;
  return ex.mode === 'none' && !ex.includeEkstraMeal;
}

export function resolveStaffDayMealEligibility({
  employee = null,
  workDate = '',
  dow = null,
  isOffDay = false,
  attCode = '',
  checkIn = '',
  checkOut = '',
  arrivalEval = null,
  departureEval = null,
  mealOverride = null,
  settings = DEFAULT_OPS_SETTINGS
} = {}) {
  const attCfg = normalizeSettingsFast(settings).attendance;
  const resolvedDow = typeof dow === 'number'
    ? dow
    : (workDate ? new Date(`${workDate}T00:00:00Z`).getUTCDay() : 1);
  const mealEx = employee ? resolveEmployeeMealException(employee, attCfg) : null;
  const hasCustomAmount = mealEx?.mode === 'custom_amount';
  const weekdayAmount = hasCustomAmount
    ? Math.max(0, Math.round(Number(mealEx.weekdayAmount ?? 0)))
    : Math.round(Number(attCfg.mealAllowanceAmount ?? 10000));
  const saturdayAmount = hasCustomAmount
    ? Math.max(0, Math.round(Number(mealEx.saturdayAmount ?? 0)))
    : Math.round(Number(attCfg.saturdayMealAllowanceAmount ?? 7500));
  const holidayAmount = hasCustomAmount
    ? weekdayAmount
    : Math.round(Number(attCfg.holidayMealAmount ?? attCfg.mealAllowanceAmount ?? 10000));
  const customHint = hasCustomAmount
    ? `Tarif Khusus${mealEx.reason ? ` (${mealEx.reason})` : ''}`
    : '';

  if (mealOverride && typeof mealOverride.eligible === 'boolean') {
    const rawEligible = Boolean(mealOverride.eligible);
    const amount = rawEligible ? (resolvedDow === 6 ? saturdayAmount : weekdayAmount) : 0;
    const eligible = rawEligible && amount > 0;
    return {
      eligible,
      overridden: true,
      amount,
      reason: mealOverride.reason || (eligible ? 'Override Manual: Dapat' : 'Override Manual: Tidak Dapat')
    };
  }

  if (mealEx?.mode === 'none') {
    return {
      eligible: false,
      overridden: false,
      exceptionMode: 'none',
      amount: 0,
      reason: mealEx.reason
        ? `Pengecualian Karyawan: ${mealEx.reason}`
        : 'Pengecualian Karyawan (Tidak Dapat Uang Makan)'
    };
  }

  if (attCfg.mealAllowanceEnabled === false) {
    return {
      eligible: false,
      overridden: false,
      amount: 0,
      reason: 'Uang Makan Reguler Dinonaktifkan'
    };
  }

  if (['S', 'I', 'A', 'CT', 'DS'].includes(attCode)) {
    return { eligible: false, overridden: false, amount: 0, reason: `Status ${attCode}` };
  }

  if ((attCode === 'L' && !checkIn && !checkOut) || isOffDay) {
    const completeHolPair = attCfg.mealRequireCheckout === false ? Boolean(checkIn || checkOut) : Boolean(checkIn && checkOut);
    if (attCfg.holidayMealEnabled && completeHolPair) {
      if (holidayAmount <= 0) {
        return { eligible: false, overridden: false, amount: 0, reason: customHint || 'Tarif Libur Rp 0' };
      }
      return {
        eligible: true,
        overridden: false,
        amount: holidayAmount,
        reason: customHint || `Masuk Hari Libur (Rp ${holidayAmount.toLocaleString('id-ID')})`
      };
    }
    return { eligible: false, overridden: false, amount: 0, reason: 'Libur' };
  }

  if (attCode === 'H' && attCfg.mealAutoOnManualHadir && !checkIn && !checkOut) {
    if (weekdayAmount <= 0) {
      return { eligible: false, overridden: false, amount: 0, reason: customHint || 'Tarif Khusus Rp 0' };
    }
    return { eligible: true, overridden: false, amount: weekdayAmount, reason: customHint || 'Hadir Manual (H)' };
  }

  if (attCfg.mealRequireCheckout !== false && (!checkIn || !checkOut)) {
    return {
      eligible: false,
      overridden: false,
      amount: 0,
      reason: !checkIn
        ? (!checkOut ? 'Belum ada jam masuk & pulang' : 'Tanpa Clock In (Uang Makan Hangus)')
        : 'Tanpa Clock Out (Uang Makan Hangus)'
    };
  }

  // Hari Sabtu: fleksibel aktif/nonaktif & syarat jam pulang >= cutoff
  if (resolvedDow === 6) {
    if (attCfg.saturdayMealEnabled === false) {
      return {
        eligible: false,
        overridden: false,
        amount: 0,
        reason: 'Uang makan hari Sabtu dinonaktifkan'
      };
    }
    const satCutoff = normalizeTimeString(`${attCfg.saturdayMealCutoffTime || '15:00'}:00`);
    const satCutoffSec = timeToSeconds(satCutoff);
    const outSec = timeToSeconds(checkOut);
    const satPresent = Boolean(checkIn || checkOut || (attCode === 'H' && attCfg.mealAutoOnManualHadir));
    if (attCfg.saturdayMealRequireCutoff === false && satPresent) {
      if (saturdayAmount <= 0) {
        return { eligible: false, overridden: false, amount: 0, reason: customHint || 'Tarif Khusus Sabtu Rp 0' };
      }
      return {
        eligible: true,
        overridden: false,
        amount: saturdayAmount,
        reason: customHint || `Sabtu hadir (Tanpa batas jam pulang · Rp ${saturdayAmount.toLocaleString('id-ID')})`
      };
    }
    if (outSec !== null && satCutoffSec !== null && outSec >= satCutoffSec) {
      if (saturdayAmount <= 0) {
        return { eligible: false, overridden: false, amount: 0, reason: customHint || 'Tarif Khusus Sabtu Rp 0' };
      }
      return {
        eligible: true,
        overridden: false,
        amount: saturdayAmount,
        reason: customHint || `Sabtu pulang >= ${String(attCfg.saturdayMealCutoffTime || '15:00')} (Rp ${saturdayAmount.toLocaleString('id-ID')})`
      };
    }
    return {
      eligible: false,
      overridden: false,
      amount: 0,
      reason: checkOut
        ? `Sabtu pulang < ${String(attCfg.saturdayMealCutoffTime || '15:00')} (Tidak dapat uang makan)`
        : 'Hari Sabtu (Tidak dapat uang makan)'
    };
  }

  // Senin - Jumat: pulang < cutoff uang makan hangus (bila aturan aktif)
  if (attCfg.earlyLeaveMealForfeitEnabled !== false) {
    const earlyCutoff = normalizeTimeString(`${attCfg.earlyLeaveMealCutoffTime || '15:00'}:00`);
    const earlyCutoffSec = timeToSeconds(earlyCutoff);
    const outSec = timeToSeconds(checkOut);
    if (outSec !== null && earlyCutoffSec !== null && outSec < earlyCutoffSec) {
      return {
        eligible: false,
        overridden: false,
        amount: 0,
        reason: `Pulang < ${String(attCfg.earlyLeaveMealCutoffTime || '15:00')} (Uang Makan Hangus)`
      };
    }
  }

  if (checkIn) {
    const evalArrival = arrivalEval || evaluateStaffArrivalStatus({ checkInTime: checkIn, settings: attCfg });
    const eligible = Boolean(evalArrival?.getsMealAllowance) && weekdayAmount > 0;
    return {
      eligible,
      overridden: false,
      amount: eligible ? weekdayAmount : 0,
      reason: eligible && customHint
        ? `${evalArrival?.mealReason || 'Hadir'} · ${customHint}`
        : (evalArrival?.mealReason || (weekdayAmount <= 0 ? (customHint || 'Tarif Khusus Rp 0') : ''))
    };
  }

  if (attCode === 'H' && attCfg.mealAutoOnManualHadir) {
    if (weekdayAmount <= 0) {
      return { eligible: false, overridden: false, amount: 0, reason: customHint || 'Tarif Khusus Rp 0' };
    }
    return { eligible: true, overridden: false, amount: weekdayAmount, reason: customHint || 'Hadir Manual (H)' };
  }

  return { eligible: false, overridden: false, amount: 0, reason: 'Tidak ada jam masuk' };
}

export function evaluateStaffDepartureStatus({
  checkOutTime = '',
  scheduleEnd = '17:00',
  workDate = '',
  settings = DEFAULT_OPS_SETTINGS
} = {}) {
  const cfg = normalizeSettingsFast(settings).attendance;
  const normOut = normalizeTimeString(checkOutTime);
  const endSec = timeToSeconds(scheduleEnd);
  if (!normOut || endSec === null) {
    return { hasPunch: false, isEarlyLeave: false, isEarlyMealForfeit: false, isSaturdayMealEligible: false, code: '' };
  }
  const outSec = timeToSeconds(normOut);
  const thrSec = Math.max(0, Math.round(Number(cfg.earlyLeaveThresholdMinutes ?? 1))) * 60;
  const isEarlyLeave = thrSec === 0 ? (outSec < endSec) : (outSec <= endSec - thrSec);
  const dow = workDate ? new Date(`${workDate}T00:00:00Z`).getUTCDay() : null;
  const earlyMealSec = timeToSeconds(`${cfg.earlyLeaveMealCutoffTime || '15:00'}:00`);
  const satMealSec = timeToSeconds(`${cfg.saturdayMealCutoffTime || '15:00'}:00`);
  const isEarlyMealForfeit = dow !== 6 && earlyMealSec !== null && outSec < earlyMealSec;
  const isSaturdayMealEligible = dow === 6 && satMealSec !== null && outSec >= satMealSec;
  return {
    hasPunch: true,
    isEarlyLeave,
    isEarlyMealForfeit,
    isSaturdayMealEligible,
    code: isEarlyLeave ? 'PA' : 'H',
    earlyCutoffSec: endSec - thrSec
  };
}

export function evaluateStaffArrivalStatus({
  checkInTime = '',
  scheduleStart = '07:30',
  settings = DEFAULT_OPS_SETTINGS,
  manualMealOverride = null // null | { eligible: boolean, reason: string }
} = {}) {
  const cfg = normalizeSettingsFast(settings).attendance;
  const normIn = normalizeTimeString(checkInTime);
  const lateCutoff = addMinutesToScheduleCutoff(scheduleStart, cfg.lateThresholdMinutes);
  const mealCutoff = addMinutesToScheduleCutoff(scheduleStart, cfg.mealThresholdMinutes);

  if (!normIn) {
    return {
      hasPunch: false,
      isLate: false,
      code: 'PENDING',
      lateCutoff,
      mealCutoff,
      getsMealAllowance: manualMealOverride ? Boolean(manualMealOverride.eligible) : false,
      mealOverridden: Boolean(manualMealOverride),
      mealReason: manualMealOverride?.reason || 'Belum ada jam masuk'
    };
  }

  const isLate = isTimeAfter(normIn, lateCutoff);
  const autoMeal = !isTimeAfter(normIn, mealCutoff);
  const getsMealAllowance = manualMealOverride && typeof manualMealOverride.eligible === 'boolean'
    ? manualMealOverride.eligible
    : autoMeal;

  return {
    hasPunch: true,
    isLate,
    code: isLate ? 'T' : 'H',
    lateCutoff,
    mealCutoff,
    getsMealAllowance,
    mealOverridden: Boolean(manualMealOverride),
    mealReason: manualMealOverride?.reason || (autoMeal ? `Tap <= ${mealCutoff} (Dapat Uang Makan)` : `Tap > ${mealCutoff} (Tidak Dapat Uang Makan)`)
  };
}

export function getIndonesianNationalHolidaysPreset(year = 2026) {
  const y = Number(year) || 2026;
  const presets = {
    2026: [
      { cal_date: '2026-01-01', day_type: 'HOLIDAY', label: 'Tahun Baru 2026 Masehi', notes: 'Libur Nasional' },
      { cal_date: '2026-01-16', day_type: 'HOLIDAY', label: 'Isra Mikraj Nabi Muhammad SAW', notes: 'Libur Nasional' },
      { cal_date: '2026-02-17', day_type: 'HOLIDAY', label: 'Tahun Baru Imlek 2577 Kongzili', notes: 'Libur Nasional' },
      { cal_date: '2026-03-19', day_type: 'HOLIDAY', label: 'Hari Suci Nyepi (Tahun Baru Saka 1948)', notes: 'Libur Nasional' },
      { cal_date: '2026-03-20', day_type: 'HOLIDAY', label: 'Hari Raya Idul Fitri 1447 H (Hari 1)', notes: 'Libur Nasional' },
      { cal_date: '2026-03-21', day_type: 'HOLIDAY', label: 'Hari Raya Idul Fitri 1447 H (Hari 2)', notes: 'Libur Nasional' },
      { cal_date: '2026-04-03', day_type: 'HOLIDAY', label: 'Wafat Yesus Kristus', notes: 'Libur Nasional' },
      { cal_date: '2026-05-01', day_type: 'HOLIDAY', label: 'Hari Buruh Internasional', notes: 'Libur Nasional' },
      { cal_date: '2026-05-14', day_type: 'HOLIDAY', label: 'Kenaikan Yesus Kristus', notes: 'Libur Nasional' },
      { cal_date: '2026-05-27', day_type: 'HOLIDAY', label: 'Hari Raya Idul Adha 1447 H', notes: 'Libur Nasional' },
      { cal_date: '2026-05-31', day_type: 'HOLIDAY', label: 'Hari Raya Waisak 2570 BE', notes: 'Libur Nasional' },
      { cal_date: '2026-06-01', day_type: 'HOLIDAY', label: 'Hari Lahir Pancasila', notes: 'Libur Nasional' },
      { cal_date: '2026-06-16', day_type: 'HOLIDAY', label: '1 Muharam Tahun Baru Islam 1448 H', notes: 'Libur Nasional' },
      { cal_date: '2026-08-17', day_type: 'HOLIDAY', label: 'Proklamasi Kemerdekaan RI', notes: 'Libur Nasional' },
      { cal_date: '2026-08-25', day_type: 'HOLIDAY', label: 'Maulid Nabi Muhammad SAW', notes: 'Libur Nasional' },
      { cal_date: '2026-12-25', day_type: 'HOLIDAY', label: 'Kelahiran Yesus Kristus (Natal)', notes: 'Libur Nasional' }
    ]
  };
  if (presets[y]) return presets[y];
  return [
    { cal_date: `${y}-01-01`, day_type: 'HOLIDAY', label: `Tahun Baru ${y} Masehi`, notes: 'Libur Nasional' },
    { cal_date: `${y}-05-01`, day_type: 'HOLIDAY', label: 'Hari Buruh Internasional', notes: 'Libur Nasional' },
    { cal_date: `${y}-06-01`, day_type: 'HOLIDAY', label: 'Hari Lahir Pancasila', notes: 'Libur Nasional' },
    { cal_date: `${y}-08-17`, day_type: 'HOLIDAY', label: 'Proklamasi Kemerdekaan RI', notes: 'Libur Nasional' },
    { cal_date: `${y}-12-25`, day_type: 'HOLIDAY', label: 'Hari Raya Natal', notes: 'Libur Nasional' }
  ];
}

export function parseHolidayImportRows(aoa = []) {
  if (!Array.isArray(aoa) || !aoa.length) return [];
  const headerIdx = findHeaderRowIndex(aoa, [/TANGGAL|DATE/, /KETERANGAN|NAMA|LIBUR|LABEL/]);
  const start = headerIdx >= 0 ? headerIdx + 1 : 0;
  const header = headerIdx >= 0 ? aoa[headerIdx].map(normKey) : [];
  const findCol = rx => (header.length ? header.findIndex(h => rx.test(h)) : -1);
  const cDate = findCol(/TANGGAL|DATE/);
  const cLabel = findCol(/KETERANGAN|NAMA|LIBUR|LABEL/);
  const cType = findCol(/JENIS|TIPE|TYPE/);
  const cNotes = findCol(/ALASAN|CATATAN|NOTE/);

  const rows = [];
  for (let i = start; i < aoa.length; i++) {
    const r = aoa[i];
    if (!Array.isArray(r) || !r.some(v => String(v ?? '').trim() !== '')) continue;
    const rawDate = cDate >= 0 ? r[cDate] : r[0];
    const calDate = parseExcelOrTextDate(rawDate);
    if (!calDate) continue;
    const label = String((cLabel >= 0 ? r[cLabel] : r[1]) ?? '').trim();
    const rawType = normKey(cType >= 0 ? r[cType] : (r[2] || 'HOLIDAY'));
    let dayType = 'HOLIDAY';
    if (/CUTI/.test(rawType)) dayType = 'CUTI_BERSAMA';
    else if (/WEEKEND|MINGGU/.test(rawType)) dayType = 'WEEKEND';
    else if (/WORKING|KERJA|NORMAL/.test(rawType)) dayType = 'WORKING';
    const notes = String((cNotes >= 0 ? r[cNotes] : r[3]) ?? '').trim() || 'Import Hari Besar Nasional';
    rows.push({
      cal_date: calDate,
      day_type: dayType,
      label: label || 'Hari Besar Nasional',
      notes
    });
  }
  return rows;
}

export function resolveDefaultStaffFocusDate({
  windowDates = [],
  dayMeta = [],
  rawEvents = [],
  todayIso = ''
} = {}) {
  const validDates = new Set(windowDates || []);
  const cleanToday = String(todayIso || '').trim().slice(0, 10);
  if (cleanToday && validDates.has(cleanToday)) {
    return cleanToday;
  }
  const eventDates = (rawEvents || [])
    .map(ev => String(ev?.work_date || '').slice(0, 10))
    .filter(d => d && validDates.has(d))
    .sort();
  if (eventDates.length) {
    return eventDates[eventDates.length - 1];
  }
  const workdays = (dayMeta || []).filter(m => !m.isSunday);
  if (workdays.length) {
    return workdays[workdays.length - 1].dateStr;
  }
  return (windowDates && windowDates[0]) || '2026-11-05';
}

export function countPendingStaffForSelectedDate({
  summaries = [],
  focusDate = 'ALL'
} = {}) {
  const cleanFocus = String(focusDate || 'ALL').trim();
  let count = 0;
  for (const row of summaries || []) {
    const validDays = (row?.days || []).filter(d => d.code !== '-');
    if (!validDays.length) continue;
    let targetDay = null;
    if (cleanFocus && cleanFocus !== 'ALL') {
      targetDay = row.days.find(d => d.work_date === cleanFocus) || null;
    } else {
      targetDay =
        validDays.find(d => d.code === 'PERLU_PEMERIKSAAN_HR' || d.code === 'T' || d.code === 'PA') ||
        validDays[0];
    }
    if (targetDay && targetDay.code === 'PERLU_PEMERIKSAAN_HR' && !targetDay.is_confirmed) {
      count += 1;
    }
  }
  return count;
}


