// Strictly Read-Only Reholz Supabase Reader & Completeness-Based Attendance Merger
// Reholz uses custom NIK + PIN session RPC (login_pin) and SECURITY DEFINER hr_get_* read RPCs
// (direct table SELECTs return 0 rows under RLS). Only whitelisted read-only RPCs are called.
import { callReholzReadRpc, isReholzConfigured } from '../../core/supabase.js?v=20261124-hrga-workspace-22';
import {
  compactNik,
  normKey,
  normalizeTimeString,
  parseExcelOrTextDate,
  scoreAttendanceRecordCompleteness,
  normalizeReholzAttendanceCode,
  isMappedKnownAttendanceCode
} from './attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  swrCacheGet,
  cacheSet,
  cacheGetMany,
  cacheSetMany,
  cacheDeleteByPrefix
} from '../../core/data-store.js?v=20261124-hrga-workspace-22';

const REHOLZ_CACHE_TTL_MS = 4 * 60 * 1000;
const REHOLZ_DIR_TTL_MS = 5 * 60 * 1000;
const REHOLZ_PENDING_TTL_MS = 2 * 60 * 1000;
const REHOLZ_LEAVE_TTL_MS = 5 * 60 * 1000;
const REHOLZ_IDB_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REHOLZ_FINALIZED_IDB_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const REHOLZ_IDB_PREFIX = 'swr_reholz::';
const REHOLZ_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const reholzWindowCache = new Map();
const reholzWindowInflight = new Map();
const reholzAuthInflight = new Map();
const reholzDirCache = new Map();
const reholzDirInflight = new Map();
const reholzPendingCache = new Map();
const reholzPendingInflight = new Map();
const reholzLeaveCache = new Map();
const reholzLeaveInflight = new Map();
const reholzMonitoringCache = new Map();
const reholzMonitoringInflight = new Map();
const reholzDayCache = new Map();
const REHOLZ_MAX_WINDOW_CACHE = 12;
const REHOLZ_MAX_DIR_CACHE = 6;
const REHOLZ_MAX_PENDING_CACHE = 6;
const REHOLZ_MAX_LEAVE_CACHE = 16;
const REHOLZ_MAX_MON_CACHE = 6;
const REHOLZ_MAX_CRED_DAY_MAPS = 6;
const REHOLZ_MAX_DAYS_PER_CRED = 120;
let reholzCacheEpoch = 0;

function lruSet(map, key, value, maxEntries) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}
let reholzSessionToken = '';
let reholzSessionCredKey = '';
let reholzSessionExpiresAt = 0;
let reholzFailedAuthKey = '';
let reholzFailedAuthError = '';
let reholzDeltaRpcUnavailable = false;

function isMissingReholzDeltaRpcError(errObj = null) {
  if (!errObj) return false;
  const code = String(errObj.code || '').toUpperCase();
  const msg = String(errObj.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || code === '404' || msg.includes('hr_get_attendance_delta_cells');
}

function cleanIsoDate(raw = '') {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return parseExcelOrTextDate(s) || '';
}

function cleanTimeVal(raw = '') {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || /^null$/i.test(s)) return '';
  const isoTime = s.match(/T(\d{2}:\d{2}(?::\d{2})?)/);
  if (isoTime) return normalizeTimeString(isoTime[1]);
  const dtTime = s.match(/^\d{4}-\d{2}-\d{2}\s+(\d{2}:\d{2}(?::\d{2})?)/);
  if (dtTime) return normalizeTimeString(dtTime[1]);
  return normalizeTimeString(s);
}

function isRejectedStatus(val = '') {
  const up = normKey(val);
  return Boolean(up && /TOLAK|REJECT|BATAL|CANCEL/.test(up));
}

export function getReholzReaderCredentials(reholzSettings = {}) {
  const employeeId = String(reholzSettings?.readerEmployeeId || reholzSettings?.readerEmail || '').trim();
  const pin = String(reholzSettings?.readerPin ?? reholzSettings?.readerPassword ?? '').trim();
  return { employeeId, pin };
}

export function hasReholzReaderCredentials(reholzSettings = {}) {
  const { employeeId, pin } = getReholzReaderCredentials(reholzSettings);
  return Boolean(employeeId && pin);
}

function extractReholzNoteTag(note = '', tagKey = '') {
  const s = String(note || '');
  if (!s || !tagKey) return '';
  const re = new RegExp(`\\[\\[${tagKey}=([^\\]]+)\\]\\]`, 'i');
  const m = s.match(re);
  return m ? normKey(m[1]) : '';
}

export function isReholzApprovedRecord(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const stApproval = normKey(row.status_approval || row.approval_status || row.status_persetujuan || '');
  const stAtasan = normKey(row.status_atasan || '');
  const stHr = normKey(row.status_hr || '');
  const isApprovedToken = v => /^(VALID|DISETUJUI|APPROVED|AUTO[_\s-]*APPROVED|ACC|SELESAI)$/.test(v);
  if (isApprovedToken(stApproval)) return true;
  if (isApprovedToken(stHr)) return true;
  if (isApprovedToken(stAtasan) && (!stHr || isApprovedToken(stHr))) return true;
  return false;
}

export function isReholzPendingApprovalRecord(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const stApproval = normKey(row.status_approval || '');
  if (/^(VALID|DISETUJUI|APPROVED|AUTO[_\s-]*APPROVED|ACC|SELESAI)$/.test(stApproval)) {
    return false;
  }
  const stAtasan = normKey(row.status_atasan || '');
  const stHr = normKey(row.status_hr || '');
  if (stAtasan === 'PENDING' || (stAtasan === 'DISETUJUI' && (!stHr || stHr === 'PENDING'))) {
    return true;
  }
  const fields = [
    row.status_approval,
    row.approval_status,
    row.status_persetujuan,
    row.status_atasan,
    row.status_hr,
    row.status_clockin,
    row.status_clock_in,
    row.status_clockout,
    row.status_clock_out,
    row.clock_in_status,
    row.clock_out_status,
    row.status,
    row.approval,
    row.state
  ];
  for (const val of fields) {
    const up = normKey(val);
    if (!up) continue;
    if (/MENUNGGU|PENDING|WAITING|DIAJUKAN|BELUM\s*DISETUJUI|BUTUH\s*PERSETUJUAN/.test(up)) {
      return true;
    }
  }
  if (row.pending_approval === true || row.needs_approval === true || row.menunggu_persetujuan === true) {
    return true;
  }
  return false;
}

function extractReholzCandidateToken(row = {}, leaveRow = null, { isLeaveRecord = false, settings = null } = {}) {
  const noteMode = extractReholzNoteTag(row.note || '', 'RHMODE');
  const noteAtt = extractReholzNoteTag(row.note || '', 'RHATT');
  if (normKey(row.attendance_mode || '') === 'PIKET' || noteMode === 'PIKET') {
    return { kind: 'code', token: 'PIKET', mapped: 'P' };
  }
  const isLeave = Boolean(isLeaveRecord || (!row.type && !row.tipe && (row.kode_cuti || row.tanggal_mulai)));
  if (isLeave && isReholzPendingApprovalRecord(row)) {
    return { kind: 'pending', token: 'MENUNGGU_PERSETUJUAN', mapped: 'MENUNGGU_PERSETUJUAN' };
  }
  const explicitCandidates = [
    noteAtt,
    row.attendance_code,
    row.time_off,
    row.timeOff,
    row.kode_cuti,
    row.kode_absen,
    row.kode,
    row.att_code,
    row.status_kehadiran,
    row.status_absen,
    row.jenis_ijin,
    row.jenis_cuti,
    leaveRow?.kode_cuti,
    leaveRow?.jenis_cuti,
    leaveRow?.tipe_cuti,
    leaveRow?.kode
  ];
  for (const cand of explicitCandidates) {
    const up = normKey(cand);
    if (!up || up === '-' || up === '—') continue;
    if (/^MENUNGGU/.test(up) || /PENDING\s*APPROVAL|WAITING\s*APPROVAL/.test(up)) {
      return { kind: 'pending', token: up, mapped: 'MENUNGGU_PERSETUJUAN' };
    }
    if (up !== 'ON TIME' && up !== 'ONTIME' && up !== 'ON_TIME') {
      return { kind: 'code', token: up, mapped: normalizeReholzAttendanceCode(up, settings) };
    }
  }
  if (!isReholzApprovedRecord(row) && (isReholzPendingApprovalRecord(row) || (leaveRow && isReholzPendingApprovalRecord(leaveRow)))) {
    return { kind: 'pending', token: 'MENUNGGU_PERSETUJUAN', mapped: 'MENUNGGU_PERSETUJUAN' };
  }
  const hasPunches = Boolean(
    cleanTimeVal(row.jam_masuk || row.clock_in || row.check_in || row.waktu_masuk || '') ||
    cleanTimeVal(row.jam_pulang || row.clock_out || row.check_out || row.waktu_pulang || '')
  );
  for (const cand of [row.ket, row.keterangan]) {
    const up = normKey(cand);
    if (!up || up === '-' || up === '—') continue;
    if (up === 'ON TIME' || up === 'ONTIME' || up === 'ON_TIME') continue;
    if (hasPunches && !isMappedKnownAttendanceCode(up, settings)) continue;
    return { kind: 'code', token: up, mapped: normalizeReholzAttendanceCode(up, settings) };
  }
  if (hasPunches) {
    return { kind: 'punch', token: '', mapped: 'H' };
  }
  return { kind: 'empty', token: '', mapped: '' };
}

export function mapReholzLiveStatusCode(row = {}, leaveRow = null, { isLeaveRecord = false, settings = null } = {}) {
  return extractReholzCandidateToken(row, leaveRow, { isLeaveRecord, settings }).mapped;
}

function fingerprintCredentials(employeeId = '', pin = '') {
  const src = `${employeeId.toUpperCase()}|${pin}`;
  let h = 2166136261;
  for (let i = 0; i < src.length; i++) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${employeeId.toUpperCase()}|${(h >>> 0).toString(16)}`;
}

function isTransientReholzRpcError(errObj = null) {
  if (!errObj) return false;
  if (errObj.isTimeout || errObj.isNetworkError) return true;
  const msg = String(errObj.message || errObj || '').toLowerCase();
  return /timeout|batas waktu|network|fetch|abort|failed to fetch|econn|502|503|504/.test(msg);
}

async function ensureReholzPinSession(reholzSettings = {}, { force = false, rpcFn = null } = {}) {
  const { employeeId, pin } = getReholzReaderCredentials(reholzSettings);
  if (!employeeId || !pin) {
    return { ok: false, authenticated: false, token: '', error: 'NIK dan PIN reader Reholz belum lengkap.' };
  }
  const credKey = fingerprintCredentials(employeeId, pin);
  const now = Date.now();
  if (!force && reholzSessionToken && reholzSessionCredKey === credKey && now < reholzSessionExpiresAt) {
    return { ok: true, authenticated: true, token: reholzSessionToken, error: '' };
  }
  // Avoid auto-locking Reholz account on repeated bad credentials (only locked on explicit auth rejection, never transient network errors)
  if (!force && reholzFailedAuthKey === credKey) {
    return { ok: false, authenticated: false, token: '', error: reholzFailedAuthError || 'Login NIK/PIN Reholz gagal.', isCredentialFailure: true };
  }
  if (!force && reholzAuthInflight.has(credKey)) {
    return reholzAuthInflight.get(credKey);
  }
  const authTask = (async () => {
    try {
      const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 180) : 'hrga-ws-reader';
      const loginParams = {
        p_employee_id: employeeId,
        p_pin: pin,
        p_device_id: 'hrga-ws-reader',
        p_user_agent: ua
      };
      const res = typeof rpcFn === 'function'
        ? await rpcFn('login_pin', loginParams)
        : await callReholzReadRpc('login_pin', loginParams);
      const payload = res?.data;
      if (res?.error || !payload?.success || !payload?.token) {
        reholzSessionToken = '';
        reholzSessionCredKey = '';
        reholzSessionExpiresAt = 0;
        const transient = isTransientReholzRpcError(res?.error) && !payload;
        const msg = payload?.message || res?.error?.message || 'Login NIK/PIN Reholz gagal.';
        if (!transient && (payload?.success === false || /pin|nik|password|kunci|lock|salah|invalid/i.test(msg))) {
          reholzFailedAuthKey = credKey;
          reholzFailedAuthError = msg;
        }
        return { ok: false, authenticated: false, token: '', error: msg, transient };
      }
      reholzSessionToken = String(payload.token);
      reholzSessionCredKey = credKey;
      reholzSessionExpiresAt = Date.now() + REHOLZ_SESSION_TTL_MS;
      reholzFailedAuthKey = '';
      reholzFailedAuthError = '';
      return {
        ok: true,
        authenticated: true,
        token: reholzSessionToken,
        role: String(payload.role || ''),
        error: ''
      };
    } catch (err) {
      reholzSessionToken = '';
      reholzSessionCredKey = '';
      reholzSessionExpiresAt = 0;
      const msg = err?.message || 'Gagal autentikasi Reholz.';
      // Network/thrown exception is transient — never lock credentials permanently for the session
      return { ok: false, authenticated: false, token: '', error: msg, transient: true };
    } finally {
      if (reholzAuthInflight.get(credKey) === authTask) {
        reholzAuthInflight.delete(credKey);
      }
    }
  })();
  reholzAuthInflight.set(credKey, authTask);
  return authTask;
}

function buildEmployeeLookup(employees = []) {
  const byNik = new Map();
  const byName = new Map();
  for (const emp of employees || []) {
    const nk = compactNik(emp?.employee_no || '');
    const nm = normKey(emp?.full_name || emp?.employee_name || '');
    if (nk && !byNik.has(nk)) byNik.set(nk, emp);
    if (nm && !byName.has(nm)) byName.set(nm, emp);
  }
  return { byNik, byName };
}

export function aggregateReholzMonitoringRecords(records = [], empMap = new Map(), wsLookup = { byNik: new Map(), byName: new Map() }, leaveByEmpDate = new Map(), { settings = null } = {}) {
  const byEmpDate = new Map();
  for (const rec of records || []) {
    if (!rec || typeof rec !== 'object') continue;
    if (isRejectedStatus(rec.status_approval || '')) continue;
    const workDate = cleanIsoDate(rec.date || rec.tanggal || rec.work_date || '');
    if (!workDate) continue;

    const rhzEmp = empMap.get(String(rec.employee_id || rec.nik || rec.karyawan_id || '')) || null;
    const rawNik = rec.employee_id || rec.nik || rhzEmp?.employee_id || rhzEmp?.nik || '';
    const rawName = rec.employee_name || rec.nama || rhzEmp?.nama || '';
    const nk = compactNik(rawNik);
    const nm = normKey(rawName);
    const wsEmp = (nk && wsLookup.byNik.get(nk)) || (nm && wsLookup.byName.get(nm)) || null;
    const employeeNo = wsEmp?.employee_no || String(rawNik || '').trim();
    const employeeName = wsEmp?.full_name || String(rawName || '').trim();
    if (!employeeNo && !employeeName) continue;

    const empKey = compactNik(employeeNo) || normKey(employeeName);
    const key = `${empKey}|${workDate}`;
    const punchTime = cleanTimeVal(rec.time || rec.jam || '');
    const typeUp = normKey(rec.type || rec.tipe || '');
    const isIn = /CLOCK\s*IN|MASUK|^IN$/.test(typeUp);
    const isOut = /CLOCK\s*OUT|PULANG|^OUT$/.test(typeUp);
    const isPending = isReholzPendingApprovalRecord(rec);
    const isApproved = isReholzApprovedRecord(rec);
    const candInfo = extractReholzCandidateToken(rec, null, { isLeaveRecord: false, settings });
    const mappedCode = candInfo.mapped;
    const explicitResolved = Boolean(mappedCode && mappedCode !== 'MENUNGGU_PERSETUJUAN');

    let bucket = byEmpDate.get(key);
    if (!bucket) {
      bucket = {
        wsEmp,
        rhzEmp,
        employeeNo,
        employeeName,
        empKey,
        workDate,
        checkIn: '',
        checkOut: '',
        hasPending: false,
        hasApprovedPunch: false,
        hasExplicitResolution: false,
        hasPiket: false,
        codes: [],
        rawTokens: [],
        notes: [],
        branch: rec.employee_branch_snapshot || rec.location_setting_name || rhzEmp?.branch || wsEmp?.home_base || '',
        shift: rec.shift_label || rec.shift_name || '',
        statusApproval: ''
      };
      byEmpDate.set(key, bucket);
    }
    if (isIn && punchTime && (!bucket.checkIn || punchTime < bucket.checkIn)) bucket.checkIn = punchTime;
    if (isOut && punchTime && (!bucket.checkOut || punchTime > bucket.checkOut)) bucket.checkOut = punchTime;
    if (isPending) bucket.hasPending = true;
    if (isApproved) bucket.hasApprovedPunch = true;
    if (explicitResolved) bucket.hasExplicitResolution = true;
    if (mappedCode === 'P') bucket.hasPiket = true;
    if (mappedCode && mappedCode !== 'MENUNGGU_PERSETUJUAN' && mappedCode !== 'H') {
      bucket.codes.push(mappedCode);
      if (candInfo.token) bucket.rawTokens.push(candInfo.token);
    }
    if (rec.note) bucket.notes.push(String(rec.note).trim());
    if (rec.status_approval && (!bucket.statusApproval || isApproved)) bucket.statusApproval = String(rec.status_approval);
    if (!bucket.branch && (rec.employee_branch_snapshot || rec.location_setting_name)) {
      bucket.branch = rec.employee_branch_snapshot || rec.location_setting_name;
    }
  }

  const events = [];
  for (const b of byEmpDate.values()) {
    const leaveRow = leaveByEmpDate.get(`${b.empKey}|${b.workDate}`) || null;
    const leavePending = leaveRow ? isReholzPendingApprovalRecord(leaveRow) : false;
    const isResolvedByPunchOrManual = Boolean(b.hasPiket || b.codes.length || b.hasApprovedPunch || b.hasExplicitResolution);
    const isPending = !isResolvedByPunchOrManual && (b.hasPending || leavePending);
    let rawCode = '';
    let reholzRawCode = '';
    if (b.hasPiket) {
      rawCode = 'P';
      reholzRawCode = b.rawTokens[0] || 'PIKET';
    } else if (b.codes.length) {
      rawCode = b.codes[0];
      reholzRawCode = b.rawTokens[0] || b.codes[0];
    } else if (b.hasApprovedPunch || b.hasExplicitResolution) {
      rawCode = 'H';
    } else if (isPending) {
      rawCode = 'MENUNGGU_PERSETUJUAN';
    } else if (leaveRow) {
      const leaveCand = extractReholzCandidateToken(leaveRow, leaveRow, { isLeaveRecord: true, settings });
      rawCode = leaveCand.mapped;
      reholzRawCode = leaveCand.token || rawCode;
    } else if (b.checkIn || b.checkOut) {
      rawCode = 'H';
    }

    events.push({
      id: `reholz-live-${b.empKey}-${b.workDate}`,
      employee_id: b.wsEmp?.id || null,
      employee_no: b.employeeNo,
      employee_name: b.employeeName,
      work_date: b.workDate,
      check_in: b.checkIn,
      check_out: b.checkOut,
      raw_code: rawCode,
      source_status: rawCode,
      source_type: 'reholz_live',
      source_priority: 3,
      created_at: new Date().toISOString(),
      raw_payload: {
        org: 'REHOLZ',
        branch: b.branch,
        shift: b.shift,
        ket: b.notes.filter(Boolean).join(' | '),
        timeOff: leaveRow?.kode_cuti || leaveRow?.keterangan_cuti || '',
        rawCode,
        ...(reholzRawCode ? { reholzRawCode } : {}),
        approvalStatus: isPending ? 'MENUNGGU_PERSETUJUAN' : (b.statusApproval || ''),
        isPendingApproval: isPending,
        _reholzLive: true
      }
    });
  }
  return events;
}

function expandLeaveDateRangeRows(leaveRows = [], empMap = new Map(), wsLookup = { byNik: new Map(), byName: new Map() }, { settings = null } = {}) {
  const byEmpDate = new Map();
  const syntheticEvents = [];
  for (const lr of leaveRows || []) {
    if (!lr || typeof lr !== 'object') continue;
    if (isRejectedStatus(lr.cancel_status || '') || isRejectedStatus(lr.status_atasan || '') || isRejectedStatus(lr.status_hr || '') || isRejectedStatus(lr.status || '')) {
      continue;
    }
    const rhzEmp = empMap.get(String(lr.employee_id || lr.nik || lr.karyawan_id || '')) || null;
    const rawNik = lr.employee_id || lr.nik || rhzEmp?.employee_id || rhzEmp?.nik || '';
    const rawName = lr.nama || lr.full_name || rhzEmp?.nama || '';
    const nk = compactNik(rawNik);
    const nm = normKey(rawName);
    const wsEmp = (nk && wsLookup.byNik.get(nk)) || (nm && wsLookup.byName.get(nm)) || null;
    const empKey = compactNik(wsEmp?.employee_no || rawNik) || nm;
    if (!empKey) continue;

    const startD = cleanIsoDate(lr.tanggal_mulai || lr.start_date || lr.tanggal || '');
    const endD = cleanIsoDate(lr.tanggal_selesai || lr.end_date || startD) || startD;
    if (!startD) continue;

    const isPending = isReholzPendingApprovalRecord(lr);
    const leaveCand = isPending
      ? { mapped: 'MENUNGGU_PERSETUJUAN', token: 'MENUNGGU_PERSETUJUAN' }
      : extractReholzCandidateToken(lr, lr, { isLeaveRecord: true, settings });
    const rawLeaveCode = leaveCand.mapped;
    const reholzRawCode = leaveCand.token || rawLeaveCode;
    let cur = new Date(`${startD}T00:00:00Z`);
    const end = new Date(`${endD}T00:00:00Z`);
    for (let guard = 0; guard < 31 && cur <= end; guard++) {
      const iso = cur.toISOString().slice(0, 10);
      byEmpDate.set(`${empKey}|${iso}`, lr);
      if (rawLeaveCode) {
        syntheticEvents.push({
          id: `reholz-cuti-${empKey}-${iso}`,
          employee_id: wsEmp?.id || null,
          employee_no: wsEmp?.employee_no || String(rawNik || '').trim(),
          employee_name: wsEmp?.full_name || String(rawName || '').trim(),
          work_date: iso,
          check_in: '',
          check_out: '',
          raw_code: rawLeaveCode,
          source_status: rawLeaveCode,
          source_type: 'reholz_live',
          source_priority: 4,
          created_at: lr.submitted_at || lr.timestamp || new Date().toISOString(),
          raw_payload: {
            org: 'REHOLZ',
            timeOff: lr.kode_cuti || lr.keterangan_cuti || rawLeaveCode,
            rawCode: rawLeaveCode,
            ...(reholzRawCode ? { reholzRawCode } : {}),
            approvalStatus: isPending ? 'MENUNGGU_PERSETUJUAN' : (lr.status_hr || lr.status_atasan || ''),
            isPendingApproval: isPending,
            _reholzLive: true
          }
        });
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  return { byEmpDate, syntheticEvents };
}

function resolveDefaultDateWindow(startDate = '', endDate = '') {
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const effEnd = cleanIsoDate(endDate) || todayIso;
  let effStart = cleanIsoDate(startDate);
  if (!effStart) {
    const d = new Date(`${effEnd}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 45);
    effStart = d.toISOString().slice(0, 10);
  }
  if (effStart > effEnd) effStart = effEnd;
  const diffDays = Math.round((new Date(`${effEnd}T00:00:00Z`) - new Date(`${effStart}T00:00:00Z`)) / 86400000);
  if (diffDays > 400) {
    const clamped = new Date(`${effEnd}T00:00:00Z`);
    clamped.setUTCDate(clamped.getUTCDate() - 400);
    effStart = clamped.toISOString().slice(0, 10);
  }
  return { effStart, effEnd };
}

export function enumerateIsoDates(startDate = '', endDate = '') {
  const s = cleanIsoDate(startDate);
  const e = cleanIsoDate(endDate);
  if (!s || !e || s > e) return [];
  const out = [];
  let cur = new Date(`${s}T00:00:00Z`);
  const end = new Date(`${e}T00:00:00Z`);
  for (let guard = 0; guard < 410 && cur <= end; guard++) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

const reholzCellCache = new Map();

function getCredDayMap(credKey = '') {
  let map = reholzDayCache.get(credKey);
  if (!map) {
    map = new Map();
    lruSet(reholzDayCache, credKey, map, REHOLZ_MAX_CRED_DAY_MAPS);
  }
  return map;
}

function getCredCellDayMap(credKey = '') {
  let map = reholzCellCache.get(credKey);
  if (!map) {
    map = new Map();
    lruSet(reholzCellCache, credKey, map, REHOLZ_MAX_CRED_DAY_MAPS);
  }
  return map;
}

export function extractReholzRecordEmpKey(rec = {}) {
  if (!rec || typeof rec !== 'object') return '';
  return compactNik(rec.employee_id || rec.nik || rec.karyawan_id || rec.employee_no || '')
    || normKey(rec.employee_name || rec.nama || rec.full_name || '');
}

export function collectPendingDates(leaveRows = [], pendingRows = []) {
  const dates = new Set();
  for (const lr of leaveRows || []) {
    if (!lr || typeof lr !== 'object') continue;
    if (isRejectedStatus(lr.cancel_status || '') || isRejectedStatus(lr.status_atasan || '') || isRejectedStatus(lr.status_hr || '') || isRejectedStatus(lr.status || '')) {
      continue;
    }
    if (!isReholzPendingApprovalRecord(lr)) continue;
    const s = cleanIsoDate(lr.tanggal_mulai || lr.start_date || lr.tanggal || '');
    const e = cleanIsoDate(lr.tanggal_selesai || lr.end_date || s) || s;
    for (const d of enumerateIsoDates(s, e)) dates.add(d);
  }
  for (const pr of pendingRows || []) {
    if (!pr || typeof pr !== 'object') continue;
    const s = cleanIsoDate(pr.date || pr.tanggal || pr.work_date || pr.tanggal_mulai || pr.start_date || '');
    const e = cleanIsoDate(pr.tanggal_selesai || pr.end_date || s) || s;
    for (const d of enumerateIsoDates(s, e)) dates.add(d);
  }
  return dates;
}

export function collectPendingCellKeys(leaveRows = [], pendingRows = [], empMap = new Map()) {
  const pairKeys = new Set();
  const ambiguousDates = new Set();

  const resolveEmpKey = row => {
    const rawId = String(row?.employee_id || row?.nik || row?.karyawan_id || '');
    const rhzEmp = (rawId && empMap?.get?.(rawId)) || null;
    const nik = row?.employee_id || row?.nik || rhzEmp?.employee_id || rhzEmp?.nik || '';
    const nm = row?.nama || row?.full_name || row?.employee_name || rhzEmp?.nama || '';
    return compactNik(nik) || normKey(nm);
  };

  for (const lr of leaveRows || []) {
    if (!lr || typeof lr !== 'object') continue;
    if (isRejectedStatus(lr.cancel_status || '') || isRejectedStatus(lr.status_atasan || '') || isRejectedStatus(lr.status_hr || '') || isRejectedStatus(lr.status || '')) {
      continue;
    }
    if (!isReholzPendingApprovalRecord(lr)) continue;
    const s = cleanIsoDate(lr.tanggal_mulai || lr.start_date || lr.tanggal || '');
    const e = cleanIsoDate(lr.tanggal_selesai || lr.end_date || s) || s;
    const ek = resolveEmpKey(lr);
    for (const d of enumerateIsoDates(s, e)) {
      if (ek) pairKeys.add(`${ek}|${d}`);
      else ambiguousDates.add(d);
    }
  }

  for (const pr of pendingRows || []) {
    if (!pr || typeof pr !== 'object') continue;
    const s = cleanIsoDate(pr.date || pr.tanggal || pr.work_date || pr.tanggal_mulai || pr.start_date || '');
    const e = cleanIsoDate(pr.tanggal_selesai || pr.end_date || s) || s;
    const ek = resolveEmpKey(pr);
    for (const d of enumerateIsoDates(s, e)) {
      if (ek) pairKeys.add(`${ek}|${d}`);
      else ambiguousDates.add(d);
    }
  }

  return { pairKeys, ambiguousDates };
}

export function classifyReholzCellState(cellRecords = [], dateIso = '', todayIso = '', { hasPendingLeave = false, dayWasLoadedBefore = false } = {}) {
  const iso = cleanIsoDate(dateIso);
  if (!iso) return 'open';
  const refToday = cleanIsoDate(todayIso) || new Date().toISOString().slice(0, 10);
  if (iso >= refToday) return 'open';
  if (hasPendingLeave) return 'open';

  const recs = Array.isArray(cellRecords) ? cellRecords : [];
  let hasIn = false;
  let hasOut = false;
  let hasExplicitCode = false;

  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    if (!rec || typeof rec !== 'object') continue;
    if (isRejectedStatus(rec.status_approval || '')) continue;
    const isApproved = isReholzApprovedRecord(rec);
    const isPending = !isApproved && isReholzPendingApprovalRecord(rec);
    if (isPending) return 'open';

    const cand = extractReholzCandidateToken(rec, null, { isLeaveRecord: false });
    if (cand.mapped === 'MENUNGGU_PERSETUJUAN') return 'open';

    const punchTime = cleanTimeVal(rec.time || rec.jam || '');
    const typeUp = normKey(rec.type || rec.tipe || '');
    const isIn = /CLOCK\s*IN|MASUK|^IN$/.test(typeUp);
    const isOut = /CLOCK\s*OUT|PULANG|^OUT$/.test(typeUp);
    if (isIn && punchTime) hasIn = true;
    if (isOut && punchTime) hasOut = true;
    if (cand.kind === 'code' && cand.mapped && cand.mapped !== 'H' && cand.mapped !== 'MENUNGGU_PERSETUJUAN') {
      hasExplicitCode = true;
    }
  }

  if ((hasIn || hasOut) && !(hasIn && hasOut) && !hasExplicitCode) {
    return 'open';
  }
  if ((hasIn && hasOut) || hasExplicitCode) {
    return 'fixed';
  }
  const diffDays = Math.round((new Date(`${refToday}T00:00:00Z`) - new Date(`${iso}T00:00:00Z`)) / 86400000);
  if (!recs.length) {
    return (dayWasLoadedBefore || diffDays >= 2) ? 'fixed' : 'open';
  }
  return 'fixed';
}

export function isReholzDayFinalized(dayRecords = [], dateIso = '', todayIso = '', { pendingDates = null } = {}) {
  const iso = cleanIsoDate(dateIso);
  if (!iso) return false;
  const refToday = cleanIsoDate(todayIso) || new Date().toISOString().slice(0, 10);
  if (iso >= refToday) return false;
  if (pendingDates && typeof pendingDates.has === 'function' && pendingDates.has(iso)) {
    return false;
  }
  const diffDays = Math.round((new Date(`${refToday}T00:00:00Z`) - new Date(`${iso}T00:00:00Z`)) / 86400000);
  if (!Array.isArray(dayRecords) || !dayRecords.length) {
    return diffDays >= 2;
  }

  const empRecords = new Map();
  for (let i = 0; i < dayRecords.length; i++) {
    const rec = dayRecords[i];
    if (!rec || typeof rec !== 'object') continue;
    const empKey = extractReholzRecordEmpKey(rec) || `row_${i}`;
    let list = empRecords.get(empKey);
    if (!list) {
      list = [];
      empRecords.set(empKey, list);
    }
    list.push(rec);
  }

  for (const recs of empRecords.values()) {
    if (classifyReholzCellState(recs, iso, refToday, { dayWasLoadedBefore: true }) === 'open') {
      return false;
    }
  }
  return true;
}

function remapReholzCachedEvents(events = [], settings = null) {
  if (!settings || !Array.isArray(events) || !events.length) return events;
  return events.map(ev => {
    const rawToken = ev?.raw_payload?.reholzRawCode;
    if (!rawToken || ev?.raw_payload?.isPendingApproval || ev.raw_code === 'MENUNGGU_PERSETUJUAN') return ev;
    const remapped = normalizeReholzAttendanceCode(rawToken, settings);
    if (!remapped || remapped === ev.raw_code) return ev;
    return {
      ...ev,
      raw_code: remapped,
      source_status: remapped,
      raw_payload: { ...(ev.raw_payload || {}), rawCode: remapped }
    };
  });
}

export async function fetchReholzLiveAttendanceBundle({
  startDate = '',
  endDate = '',
  employees = [],
  reholzSettings = {},
  settings = null,
  force = false,
  rpcFn = null,
  todayIso = ''
} = {}) {
  if (!isReholzConfigured || reholzSettings?.enabled === false) {
    return { ok: false, events: [], karyawan: [], pengajuanCuti: [], pendingTracking: [], settingsRows: [], fromCache: false };
  }
  if (!hasReholzReaderCredentials(reholzSettings)) {
    return { ok: false, events: [], karyawan: [], pengajuanCuti: [], pendingTracking: [], settingsRows: [], fromCache: false };
  }

  const effToday = cleanIsoDate(todayIso) || new Date().toISOString().slice(0, 10);
  const currentYear = Number(effToday.slice(0, 4)) || new Date().getUTCFullYear();
  const { effStart, effEnd } = resolveDefaultDateWindow(startDate, endDate);
  const { employeeId, pin } = getReholzReaderCredentials(reholzSettings);
  const credKey = fingerprintCredentials(employeeId, pin);
  const cacheKey = `${effStart}|${effEnd}|${credKey}`;
  const now = Date.now();
  const cached = reholzWindowCache.get(cacheKey);
  if (!force && cached && (cached.allDaysFinalized && effEnd < effToday || (now - cached.savedAt) < REHOLZ_CACHE_TTL_MS)) {
    return { ...cached.value, events: remapReholzCachedEvents(cached.value.events, settings), fromCache: true };
  }
  // Superset window reuse: if an already-cached fresh bundle covers [effStart, effEnd], slice events in memory
  if (!force) {
    for (const [k, entry] of reholzWindowCache.entries()) {
      if (!(entry.allDaysFinalized && effEnd < effToday) && (now - entry.savedAt) >= REHOLZ_CACHE_TTL_MS) continue;
      const parts = k.split('|');
      const kStart = parts[0];
      const kEnd = parts[1];
      const kCred = parts.slice(2).join('|');
      if (kCred !== credKey || !kStart || !kEnd) continue;
      if (kStart <= effStart && kEnd >= effEnd) {
        const slicedEvents = remapReholzCachedEvents((entry.value.events || []).filter(ev => {
          const wd = ev?.work_date || '';
          return wd >= effStart && wd <= effEnd;
        }), settings);
        return {
          ...entry.value,
          events: slicedEvents,
          fromCache: true
        };
      }
    }
  }
  if (!force && reholzWindowInflight.has(cacheKey)) {
    return reholzWindowInflight.get(cacheKey);
  }

  const runBundleFetch = async () => {
    const myEpoch = reholzCacheEpoch;
    const authState = await ensureReholzPinSession(reholzSettings, { force, rpcFn });
    if (!authState.authenticated || !authState.token) {
      return {
        ok: false,
        events: [],
        karyawan: [],
        pengajuanCuti: [],
        pendingTracking: [],
        settingsRows: [],
        fromCache: false,
        authError: authState.transient ? '' : (authState.error || 'Login NIK/PIN Reholz gagal.'),
        error: authState.error || 'Login NIK/PIN Reholz gagal.'
      };
    }

    const token = authState.token;
    const startYear = Number(effStart.slice(0, 4)) || new Date().getUTCFullYear();
    const endYear = Number(effEnd.slice(0, 4)) || startYear;
    const years = startYear === endYear ? [startYear] : [startYear, endYear];
    const ts = Date.now();

    const cachedDir = !force ? reholzDirCache.get(credKey) : null;
    let idbDirEntry = null;
    if (!force && !cachedDir && !rpcFn) {
      idbDirEntry = await swrCacheGet(`${REHOLZ_IDB_PREFIX}dir::${credKey}`, {
        maxAgeMs: REHOLZ_IDB_MAX_AGE_MS,
        swrFreshMs: REHOLZ_DIR_TTL_MS,
        expectedSliceRev: 1
      }).catch(() => null);
      if (idbDirEntry?.value && Array.isArray(idbDirEntry.value) && myEpoch === reholzCacheEpoch) {
        lruSet(reholzDirCache, credKey, { savedAt: idbDirEntry.savedAt || ts, rows: idbDirEntry.value }, REHOLZ_MAX_DIR_CACHE);
      }
    }
    const effDir = cachedDir || (idbDirEntry?.value ? { savedAt: idbDirEntry.savedAt || ts, rows: idbDirEntry.value } : null);
    const useDirCache = Boolean(effDir && (ts - effDir.savedAt) < REHOLZ_DIR_TTL_MS);

    const cachedPending = !force ? reholzPendingCache.get(credKey) : null;
    let idbPendingEntry = null;
    if (!force && !cachedPending && !rpcFn) {
      idbPendingEntry = await swrCacheGet(`${REHOLZ_IDB_PREFIX}pending::${credKey}`, {
        maxAgeMs: REHOLZ_IDB_MAX_AGE_MS,
        swrFreshMs: REHOLZ_PENDING_TTL_MS,
        expectedSliceRev: 1
      }).catch(() => null);
      if (idbPendingEntry?.value && Array.isArray(idbPendingEntry.value) && myEpoch === reholzCacheEpoch) {
        lruSet(reholzPendingCache, credKey, { savedAt: idbPendingEntry.savedAt || ts, rows: idbPendingEntry.value }, REHOLZ_MAX_PENDING_CACHE);
      }
    }
    const effPending = cachedPending || (idbPendingEntry?.value ? { savedAt: idbPendingEntry.savedAt || ts, rows: idbPendingEntry.value } : null);
    const usePendingCache = Boolean(effPending && (ts - effPending.savedAt) < REHOLZ_PENDING_TTL_MS);

    const buildCellEntryFromRecords = (dayRecs = [], d = '', { pendingPairKeys = null, ambiguousDates = null, savedAt = ts, prevEntry = null, partialRefresh = false } = {}) => {
      const incomingByEmp = new Map();
      for (let i = 0; i < (dayRecs || []).length; i++) {
        const rec = dayRecs[i];
        if (!rec || typeof rec !== 'object') continue;
        const ek = extractReholzRecordEmpKey(rec) || `row_${i}`;
        let list = incomingByEmp.get(ek);
        if (!list) {
          list = [];
          incomingByEmp.set(ek, list);
        }
        list.push(rec);
      }

      const cells = new Map();
      if (partialRefresh && prevEntry?.cells instanceof Map) {
        for (const [ek, prevCell] of prevEntry.cells.entries()) {
          const isPendingForEmp = Boolean(pendingPairKeys?.has(`${ek}|${d}`) || ambiguousDates?.has(d));
          if (prevCell?.state === 'fixed' && d < effToday && !isPendingForEmp) {
            cells.set(ek, prevCell);
          }
        }
      }

      for (const [ek, recs] of incomingByEmp.entries()) {
        if (partialRefresh && cells.has(ek)) continue;
        const hasPendingLeave = Boolean(pendingPairKeys?.has(`${ek}|${d}`) || ambiguousDates?.has(d));
        const state = classifyReholzCellState(recs, d, effToday, { hasPendingLeave, dayWasLoadedBefore: true });
        cells.set(ek, { state, savedAt, records: recs });
      }

      let finalized = d < effToday && !ambiguousDates?.has(d);
      if (finalized) {
        for (const [ek, cell] of cells.entries()) {
          if (cell.state === 'open' || pendingPairKeys?.has(`${ek}|${d}`)) {
            finalized = false;
            break;
          }
        }
        if (!cells.size) {
          const diffDays = Math.round((new Date(`${effToday}T00:00:00Z`) - new Date(`${d}T00:00:00Z`)) / 86400000);
          if (diffDays < 2) finalized = false;
        }
      }
      const records = [];
      for (const cell of cells.values()) {
        for (const r of cell.records || []) records.push(r);
      }
      return { savedAt, finalized, cells, records };
    };

    const serializeDayCellEntry = (d, entry) => {
      const cellsObj = {};
      if (entry?.cells instanceof Map) {
        for (const [ek, cell] of entry.cells.entries()) {
          cellsObj[ek] = { state: cell.state, savedAt: cell.savedAt, records: cell.records || [] };
        }
      }
      return { date: d, savedAt: entry.savedAt, finalized: Boolean(entry.finalized), cells: cellsObj };
    };

    const hydrateDayCellEntry = (d, rawVal, fallbackSavedAt = 0) => {
      if (!rawVal || typeof rawVal !== 'object') return null;
      if (rawVal.cells && typeof rawVal.cells === 'object' && !Array.isArray(rawVal.cells)) {
        const cells = new Map();
        const records = [];
        for (const [ek, cell] of Object.entries(rawVal.cells)) {
          const recs = Array.isArray(cell?.records) ? cell.records : [];
          const st = cell?.state === 'fixed' && d < effToday ? 'fixed' : 'open';
          cells.set(ek, { state: st, savedAt: Number(cell?.savedAt || rawVal.savedAt || fallbackSavedAt), records: recs });
          for (const r of recs) records.push(r);
        }
        return {
          savedAt: Number(rawVal.savedAt || fallbackSavedAt),
          finalized: Boolean(rawVal.finalized) && d < effToday,
          cells,
          records
        };
      }
      if (Array.isArray(rawVal.records)) {
        return buildCellEntryFromRecords(rawVal.records, d, { savedAt: Number(rawVal.savedAt || fallbackSavedAt) });
      }
      return null;
    };

    // Per-cell monitoring cache: FIXED cells (< effToday with complete punches/approved codes) never refetch
    const allDates = enumerateIsoDates(effStart, effEnd);
    const dayMap = getCredDayMap(credKey);
    const cellDayMap = getCredCellDayMap(credKey);
    if (!force && !rpcFn && allDates.length) {
      const missingRamDates = allDates.filter(d => !cellDayMap.has(d) && !dayMap.has(d));
      if (missingRamDates.length) {
        const cellIdbKeys = missingRamDates.map(d => `${REHOLZ_IDB_PREFIX}daycells::${credKey}::${d}`);
        const legacyIdbKeys = missingRamDates.map(d => `${REHOLZ_IDB_PREFIX}day::${credKey}::${d}`);
        const idbDays = await cacheGetMany([...cellIdbKeys, ...legacyIdbKeys], { maxAgeMs: REHOLZ_FINALIZED_IDB_MAX_AGE_MS }).catch(() => ({}));
        for (const d of missingRamDates) {
          const cellHit = idbDays?.[`${REHOLZ_IDB_PREFIX}daycells::${credKey}::${d}`];
          const legHit = idbDays?.[`${REHOLZ_IDB_PREFIX}day::${credKey}::${d}`];
          const hit = cellHit?.value ? cellHit : legHit;
          const hydrated = hit?.value ? hydrateDayCellEntry(d, hit.value, Number(hit.savedAt || 0)) : null;
          if (hydrated && (hydrated.finalized || (ts - Number(hit.savedAt || 0)) < REHOLZ_IDB_MAX_AGE_MS) && myEpoch === reholzCacheEpoch) {
            lruSet(cellDayMap, d, hydrated, REHOLZ_MAX_DAYS_PER_CRED);
            lruSet(dayMap, d, { savedAt: hydrated.savedAt, finalized: hydrated.finalized, records: hydrated.records }, REHOLZ_MAX_DAYS_PER_CRED);
          }
        }
      }
    }

    // Use already-available pending tracking/leave caches to pinpoint OPEN cells before launching RPCs
    const preKnownPending = collectPendingCellKeys(
      years.flatMap(yr => reholzLeaveCache.get(`${credKey}|${yr}`)?.rows || []),
      effPending?.rows || []
    );

    const unloadedDates = [];
    const dirtyDates = [];
    const dirtyCellPairs = [];
    let cachedFixedCellsCount = 0;

    for (const d of allDates) {
      const cellEntry = !force ? (cellDayMap.get(d) || (dayMap.get(d) ? hydrateDayCellEntry(d, dayMap.get(d), dayMap.get(d).savedAt) : null)) : null;
      if (!cellEntry) {
        unloadedDates.push(d);
        dirtyDates.push(d);
        continue;
      }
      if (!cellDayMap.has(d)) {
        lruSet(cellDayMap, d, cellEntry, REHOLZ_MAX_DAYS_PER_CRED);
      }
      const isWarmRecent = (ts - Number(cellEntry.savedAt || 0)) < REHOLZ_CACHE_TTL_MS;
      let dayNeedsRefresh = d >= effToday && !isWarmRecent;
      let dayFixedCount = 0;
      const seenEmpKeys = new Set();

      for (const [ek, cell] of cellEntry.cells.entries()) {
        seenEmpKeys.add(ek);
        const pendingPair = preKnownPending.pairKeys.has(`${ek}|${d}`) || preKnownPending.ambiguousDates.has(d);
        if (cell.state === 'fixed' && d < effToday && !pendingPair) {
          dayFixedCount += 1;
          cachedFixedCellsCount += 1;
          continue;
        }
        if (!isWarmRecent || pendingPair) {
          dirtyCellPairs.push({ empKey: ek, workDate: d });
          dayNeedsRefresh = true;
        }
      }

      // Any newly known pending leave/tracking cell not yet present on this date forces an OPEN cell fetch
      for (const pairKey of preKnownPending.pairKeys) {
        if (!pairKey.endsWith(`|${d}`)) continue;
        const ek = pairKey.slice(0, pairKey.length - d.length - 1);
        if (!seenEmpKeys.has(ek) && !isWarmRecent) {
          dirtyCellPairs.push({ empKey: ek, workDate: d });
          dayNeedsRefresh = true;
        }
      }

      if (d < effToday && !isWarmRecent && !cellEntry.finalized && !dirtyCellPairs.some(p => p.workDate === d) && preKnownPending.ambiguousDates.has(d)) {
        dayNeedsRefresh = true;
      }

      if (dayNeedsRefresh || (!cellEntry.finalized && d < effToday && !isWarmRecent && !dayFixedCount)) {
        dirtyDates.push(d);
      }
    }

    const unloadedDatesSet = new Set(unloadedDates);
    const dirtySet = new Set(dirtyDates);
    const dirtyStart = dirtyDates.length ? dirtyDates[0] : '';
    const dirtyEnd = dirtyDates.length ? dirtyDates[dirtyDates.length - 1] : '';

    let cachedMonRows = null;
    if (!dirtyDates.length) {
      cachedMonRows = allDates.flatMap(d => (cellDayMap.get(d) || dayMap.get(d))?.records || []);
    } else if (!force) {
      for (const entry of reholzMonitoringCache.get(credKey) || []) {
        if ((ts - entry.savedAt) < REHOLZ_CACHE_TTL_MS && entry.start <= dirtyStart && entry.end >= dirtyEnd) {
          cachedMonRows = entry.rows.filter(rec => {
            const wd = cleanIsoDate(rec?.date || rec?.tanggal || rec?.work_date || '');
            return wd >= dirtyStart && wd <= dirtyEnd;
          });
          break;
        }
      }
    }

    const parseRpcArray = (res, fieldName) => {
      if (res.status !== 'fulfilled') return { rows: [], error: res.reason?.message || 'RPC gagal', unauthorized: false };
      const err = res.value?.error;
      if (err) {
        const msg = err.message || 'RPC ditolak';
        const unauth = err.code === '42501' || /unauthorized|sesi|expired/i.test(msg);
        return { rows: [], error: msg, unauthorized: unauth };
      }
      const payload = res.value?.data;
      const rows = Array.isArray(payload?.[fieldName]) ? payload[fieldName] : [];
      return { rows, error: '', unauthorized: false };
    };

    const callDedupRpc = (map, key, rpcName, params) => {
      if (!force && !rpcFn && map.has(key)) return map.get(key);
      const p = (typeof rpcFn === 'function'
        ? Promise.resolve(rpcFn(rpcName, params))
        : Promise.resolve(callReholzReadRpc(rpcName, params))
      ).finally(() => {
        if (map.get(key) === p) map.delete(key);
      });
      if (!rpcFn) map.set(key, p);
      return p;
    };

    // Strictly whitelisted read-only SECURITY DEFINER RPCs (only fetch uncached/dirty slices, deduplicated inflight)
    const dirPromise = useDirCache
      ? Promise.resolve({ __cached: true, rows: effDir.rows })
      : callDedupRpc(reholzDirInflight, credKey, 'hr_get_employee_directory', { p_token: token });

    const dirEmpIdByKey = new Map();
    for (const k of effDir?.rows || []) {
      const kId = String(k.employee_id || k.nik || k.id || '').trim();
      const kNk = compactNik(k.employee_id || k.nik || '') || normKey(k.nama || '');
      if (kId && kNk && !dirEmpIdByKey.has(kNk)) dirEmpIdByKey.set(kNk, kId);
    }

    const canUsePairsOnly = Boolean(
      !force &&
      !reholzDeltaRpcUnavailable &&
      unloadedDates.length === 0 &&
      dirtyDates.length > 0 &&
      dirtyDates.every(d => d < effToday) &&
      dirtyCellPairs.length > 0 &&
      dirtyCellPairs.length <= 400 &&
      !dirtyDates.some(d => preKnownPending.ambiguousDates.has(d))
    );
    const resolvedPairsPayload = canUsePairsOnly
      ? dirtyCellPairs
          .map(p => ({
            employee_id: dirEmpIdByKey.get(p.empKey) || p.empKey,
            date: p.workDate
          }))
          .filter(p => p.employee_id && p.date)
      : [];

    const fetchMonitoringSmart = async () => {
      if (reholzDeltaRpcUnavailable) {
        return callDedupRpc(
          reholzMonitoringInflight,
          `${credKey}|${dirtyStart || effStart}|${dirtyEnd || effEnd}`,
          'hr_get_attendance_monitoring',
          { p_token: token, p_start_date: dirtyStart, p_end_date: dirtyEnd }
        );
      }
      const deltaParams = resolvedPairsPayload.length > 0
        ? {
            p_token: token,
            p_start_date: dirtyStart,
            p_end_date: dirtyEnd,
            p_pairs: resolvedPairsPayload,
            p_only_open: true
          }
        : {
            p_token: token,
            p_start_date: dirtyStart,
            p_end_date: dirtyEnd,
            p_pairs: null,
            p_only_open: Boolean(!force && unloadedDates.length === 0 && dirtyDates.every(d => d < effToday))
          };
      const deltaKey = resolvedPairsPayload.length > 0
        ? `${credKey}|pairs|${resolvedPairsPayload.length}|${dirtyStart}|${dirtyEnd}`
        : `${credKey}|delta|${dirtyStart}|${dirtyEnd}|${deltaParams.p_only_open ? 'open' : 'all'}`;
      const res = await callDedupRpc(reholzMonitoringInflight, deltaKey, 'hr_get_attendance_delta_cells', deltaParams);
      const missingOrStub = Boolean(
        (res?.error && isMissingReholzDeltaRpcError(res.error)) ||
        (!res?.error && (!res?.data || (res.data?.success !== false && !Array.isArray(res.data?.records))))
      );
      if (missingOrStub) {
        reholzDeltaRpcUnavailable = true;
        return callDedupRpc(
          reholzMonitoringInflight,
          `${credKey}|${dirtyStart || effStart}|${dirtyEnd || effEnd}`,
          'hr_get_attendance_monitoring',
          { p_token: token, p_start_date: dirtyStart, p_end_date: dirtyEnd }
        );
      }
      return res;
    };

    const monPromise = cachedMonRows !== null
      ? Promise.resolve({ __cached: true, rows: cachedMonRows })
      : fetchMonitoringSmart();
    const pendingPromise = usePendingCache
      ? Promise.resolve({ __cached: true, rows: effPending.rows })
      : callDedupRpc(reholzPendingInflight, credKey, 'hr_get_pending_approval_tracking', { p_token: token });
    const leavePromises = await Promise.all(years.map(async yr => {
      const lk = `${credKey}|${yr}`;
      const isColdLeaveYear = yr < currentYear;
      let cLeave = !force ? reholzLeaveCache.get(lk) : null;
      if (!force && !cLeave && !rpcFn) {
        const idbL = await swrCacheGet(`${REHOLZ_IDB_PREFIX}leave::${lk}`, {
          maxAgeMs: isColdLeaveYear ? REHOLZ_FINALIZED_IDB_MAX_AGE_MS : REHOLZ_IDB_MAX_AGE_MS,
          swrFreshMs: REHOLZ_LEAVE_TTL_MS,
          coldImmutable: isColdLeaveYear,
          expectedSliceRev: 1
        }).catch(() => null);
        if (idbL?.value && Array.isArray(idbL.value) && myEpoch === reholzCacheEpoch) {
          cLeave = { savedAt: idbL.savedAt || ts, rows: idbL.value, cold: isColdLeaveYear };
          lruSet(reholzLeaveCache, lk, cLeave, REHOLZ_MAX_LEAVE_CACHE);
        }
      }
      if (cLeave && (isColdLeaveYear || (ts - cLeave.savedAt) < REHOLZ_LEAVE_TTL_MS)) {
        return { __cached: true, rows: cLeave.rows };
      }
      return callDedupRpc(reholzLeaveInflight, lk, 'hr_get_leave_list_v2', { p_token: token, p_year: yr });
    }));

    const [dirRes, monRes, pendingRes, ...leaveResList] = await Promise.allSettled([
      dirPromise,
      monPromise,
      pendingPromise,
      ...leavePromises
    ]);

    const unwrap = (settled, fieldName) => {
      if (settled.status === 'fulfilled' && settled.value?.__cached) {
        return { rows: settled.value.rows, error: '', unauthorized: false, cached: true };
      }
      return { ...parseRpcArray(settled, fieldName), cached: false };
    };

    const dirParsed = unwrap(dirRes, 'list');
    const monParsed = unwrap(monRes, 'records');
    const pendParsed = unwrap(pendingRes, 'records');
    const leaveParsedList = leaveResList.map(r => unwrap(r, 'list'));

    const anyUnauthorized = dirParsed.unauthorized || monParsed.unauthorized || leaveParsedList.some(x => x.unauthorized);
    if (anyUnauthorized) {
      reholzSessionToken = '';
      reholzSessionCredKey = '';
      reholzSessionExpiresAt = 0;
    }

    const doneAt = Date.now();
    const isEpochFresh = myEpoch === reholzCacheEpoch;
    if (isEpochFresh && !dirParsed.cached && !dirParsed.error) {
      lruSet(reholzDirCache, credKey, { savedAt: doneAt, rows: dirParsed.rows }, REHOLZ_MAX_DIR_CACHE);
      if (!rpcFn) void cacheSet(`${REHOLZ_IDB_PREFIX}dir::${credKey}`, dirParsed.rows, { sliceRev: 1 }).catch(() => {});
    }
    if (isEpochFresh && !pendParsed.cached && !pendParsed.error) {
      lruSet(reholzPendingCache, credKey, { savedAt: doneAt, rows: pendParsed.rows }, REHOLZ_MAX_PENDING_CACHE);
      if (!rpcFn) void cacheSet(`${REHOLZ_IDB_PREFIX}pending::${credKey}`, pendParsed.rows, { sliceRev: 1 }).catch(() => {});
    }

    const karyawan = dirParsed.rows;
    const empMap = new Map();
    for (const k of karyawan) {
      const kId = String(k.employee_id || k.nik || k.id || '');
      if (kId) empMap.set(kId, k);
    }
    const pendingTracking = pendParsed.rows;
    const pengajuanCuti = leaveParsedList.flatMap(x => x.rows);
    const pendingDates = collectPendingDates(pengajuanCuti, pendingTracking);
    const { pairKeys: pendingPairKeys, ambiguousDates } = collectPendingCellKeys(pengajuanCuti, pendingTracking, empMap);

    if (!monParsed.error && dirtyStart && dirtyEnd) {
      if (isEpochFresh && !monParsed.cached) {
        const list = (reholzMonitoringCache.get(credKey) || []).filter(e => (doneAt - e.savedAt) < REHOLZ_CACHE_TTL_MS && !(e.start === dirtyStart && e.end === dirtyEnd));
        list.unshift({ start: dirtyStart, end: dirtyEnd, savedAt: doneAt, rows: monParsed.rows });
        if (list.length > 6) list.length = 6;
        lruSet(reholzMonitoringCache, credKey, list, REHOLZ_MAX_MON_CACHE);
      }

      const recsByDate = new Map();
      for (const rec of monParsed.rows || []) {
        const wd = cleanIsoDate(rec?.date || rec?.tanggal || rec?.work_date || '');
        if (!wd) continue;
        let bucket = recsByDate.get(wd);
        if (!bucket) {
          bucket = [];
          recsByDate.set(wd, bucket);
        }
        bucket.push(rec);
      }
      const idbCellDayBatch = [];
      for (const d of enumerateIsoDates(dirtyStart, dirtyEnd)) {
        const prevCellEntry = !force ? cellDayMap.get(d) : null;
        if (!force && !dirtySet.has(d) && prevCellEntry?.finalized) continue;
        const dayRecs = recsByDate.get(d) || [];
        const isPartial = !force && !unloadedDatesSet.has(d) && d < effToday && Boolean(prevCellEntry);
        const nextEntry = buildCellEntryFromRecords(dayRecs, d, {
          pendingPairKeys,
          ambiguousDates,
          savedAt: doneAt,
          prevEntry: prevCellEntry,
          partialRefresh: isPartial
        });
        if (isEpochFresh) {
          lruSet(cellDayMap, d, nextEntry, REHOLZ_MAX_DAYS_PER_CRED);
          lruSet(dayMap, d, { savedAt: nextEntry.savedAt, finalized: nextEntry.finalized, records: nextEntry.records }, REHOLZ_MAX_DAYS_PER_CRED);
        }
        if (!monParsed.cached && !rpcFn) {
          idbCellDayBatch.push({
            key: `${REHOLZ_IDB_PREFIX}daycells::${credKey}::${d}`,
            value: serializeDayCellEntry(d, nextEntry),
            meta: { sliceRev: 3, isPosted: nextEntry.finalized }
          });
        }
      }
      if (idbCellDayBatch.length && !rpcFn) {
        void cacheSetMany(idbCellDayBatch).catch(() => {});
      }
    }

    leaveParsedList.forEach((lp, idx) => {
      if (isEpochFresh && !lp.cached && !lp.error) {
        const yr = years[idx];
        const lk = `${credKey}|${yr}`;
        const isColdLeaveYear = yr < currentYear;
        lruSet(reholzLeaveCache, lk, { savedAt: doneAt, rows: lp.rows, cold: isColdLeaveYear }, REHOLZ_MAX_LEAVE_CACHE);
        if (!rpcFn) void cacheSet(`${REHOLZ_IDB_PREFIX}leave::${lk}`, lp.rows, { sliceRev: 1, isPosted: isColdLeaveYear }).catch(() => {});
      }
    });

    const monitoringRecords = dirtyDates.length && !monParsed.error
      ? allDates.flatMap(d => (cellDayMap.get(d) || dayMap.get(d))?.records || [])
      : (!dirtyDates.length ? cachedMonRows : monParsed.rows);
    const allDaysFinalized = Boolean(
      allDates.length > 0 &&
      effEnd < effToday &&
      allDates.every(d => (cellDayMap.get(d) || dayMap.get(d))?.finalized && !pendingDates.has(d))
    );

    const queryErrors = [
      dirParsed.error && `employee_directory: ${dirParsed.error}`,
      monParsed.error && `attendance_monitoring: ${monParsed.error}`,
      ...leaveParsedList.map((lp, idx) => lp.error && `leave_list_${years[idx]}: ${lp.error}`)
    ].filter(Boolean);

    const wsLookup = buildEmployeeLookup(employees);
    const { byEmpDate: leaveByEmpDate, syntheticEvents: leaveEvents } = expandLeaveDateRangeRows(pengajuanCuti, empMap, wsLookup, { settings });
    const absEvents = aggregateReholzMonitoringRecords(monitoringRecords, empMap, wsLookup, leaveByEmpDate, { settings });

    const filteredLeaveEvents = leaveEvents.filter(ev => {
      if (startDate && ev.work_date < startDate) return false;
      if (endDate && ev.work_date > endDate) return false;
      return true;
    });
    const filteredAbsEvents = absEvents.filter(ev => {
      if (startDate && ev.work_date < startDate) return false;
      if (endDate && ev.work_date > endDate) return false;
      return true;
    });

    const mergedReholzEvents = mergeAttendanceEventLists(filteredAbsEvents, filteredLeaveEvents);
    const criticalFailed = Boolean(dirParsed.error && monParsed.error);
    const value = {
      ok: !criticalFailed,
      events: mergedReholzEvents,
      karyawan,
      pengajuanCuti,
      pendingTracking,
      settingsRows: [],
      allDaysFinalized,
      deltaPlan: {
        totalDates: allDates.length,
        unloadedDateCount: unloadedDates.length,
        dirtyDateCount: dirtyDates.length,
        dirtyPairsCount: dirtyCellPairs.length,
        cachedFixedCellsCount
      },
      fromCache: Boolean(dirParsed.cached && monParsed.cached && pendParsed.cached && leaveParsedList.every(x => x.cached)),
      ...(queryErrors.length ? { queryErrors, error: queryErrors.join('; ') } : {})
    };
    if (!queryErrors.length) {
      if (isEpochFresh) {
        lruSet(reholzWindowCache, cacheKey, { savedAt: Date.now(), allDaysFinalized, value }, REHOLZ_MAX_WINDOW_CACHE);
      }
      if (isEpochFresh && !rpcFn && value.ok) {
        const slimWindow = {
          ok: value.ok,
          events: value.events,
          settingsRows: [],
          allDaysFinalized,
          fromCache: true
        };
        void cacheSet(`${REHOLZ_IDB_PREFIX}win::${cacheKey}`, slimWindow, { sliceRev: 2, isPosted: allDaysFinalized }).catch(() => {});
      }
    }
    return value;
  };

  if (!force && !rpcFn) {
    const idbHit = await swrCacheGet(`${REHOLZ_IDB_PREFIX}win::${cacheKey}`, {
      maxAgeMs: effEnd < effToday ? REHOLZ_FINALIZED_IDB_MAX_AGE_MS : REHOLZ_IDB_MAX_AGE_MS,
      swrFreshMs: REHOLZ_CACHE_TTL_MS,
      coldImmutable: false,
      expectedSliceRev: 2
    }).catch(() => null);
    if (idbHit?.value?.ok && Array.isArray(idbHit.value.events)) {
      const isColdWindowHit = Boolean(idbHit.value.allDaysFinalized && effEnd < effToday);
      lruSet(reholzWindowCache, cacheKey, {
        savedAt: idbHit.savedAt || Date.now(),
        allDaysFinalized: isColdWindowHit,
        value: idbHit.value
      }, REHOLZ_MAX_WINDOW_CACHE);
      if (idbHit.stale && !isColdWindowHit && !reholzWindowInflight.has(cacheKey)) {
        const bgPromise = runBundleFetch().finally(() => {
          if (reholzWindowInflight.get(cacheKey) === bgPromise) {
            reholzWindowInflight.delete(cacheKey);
          }
        });
        reholzWindowInflight.set(cacheKey, bgPromise);
        void bgPromise.catch(() => {});
      }
      return {
        ...idbHit.value,
        events: remapReholzCachedEvents(idbHit.value.events, settings),
        fromCache: true,
        fromIdb: true,
        coldHit: isColdWindowHit
      };
    }
  }

  const promise = runBundleFetch().finally(() => {
    if (reholzWindowInflight.get(cacheKey) === promise) {
      reholzWindowInflight.delete(cacheKey);
    }
  });
  reholzWindowInflight.set(cacheKey, promise);
  return promise;
}

export function mergeAttendanceEventLists(primaryEvents = [], secondaryEvents = []) {
  const byKey = new Map();
  const consider = ev => {
    if (!ev || !ev.work_date) return;
    const nk = compactNik(ev.employee_no || '') || normKey(ev.employee_name || '');
    if (!nk) return;
    const key = `${nk}|${String(ev.work_date).slice(0, 10)}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, ev);
      return;
    }
    const prevScore = scoreAttendanceRecordCompleteness(prev);
    const nextScore = scoreAttendanceRecordCompleteness(ev);
    if (nextScore > prevScore) {
      byKey.set(key, {
        ...ev,
        check_in: ev.check_in || prev.check_in || '',
        check_out: ev.check_out || prev.check_out || ''
      });
    } else if (!prev.check_in && ev.check_in) {
      byKey.set(key, { ...prev, check_in: ev.check_in });
    } else if (!prev.check_out && ev.check_out) {
      byKey.set(key, { ...prev, check_out: ev.check_out });
    }
  };
  for (const ev of primaryEvents || []) consider(ev);
  for (const ev of secondaryEvents || []) consider(ev);
  return [...byKey.values()];
}

export function invalidateReholzSyncCache({ evictIdb = true } = {}) {
  reholzCacheEpoch += 1;
  reholzWindowCache.clear();
  reholzWindowInflight.clear();
  reholzAuthInflight.clear();
  reholzDirCache.clear();
  reholzDirInflight.clear();
  reholzPendingCache.clear();
  reholzPendingInflight.clear();
  reholzLeaveCache.clear();
  reholzLeaveInflight.clear();
  reholzMonitoringCache.clear();
  reholzMonitoringInflight.clear();
  reholzDayCache.clear();
  reholzCellCache.clear();
  reholzSessionToken = '';
  reholzSessionCredKey = '';
  reholzSessionExpiresAt = 0;
  reholzFailedAuthKey = '';
  reholzFailedAuthError = '';
  reholzDeltaRpcUnavailable = false;
  if (evictIdb) {
    void cacheDeleteByPrefix(REHOLZ_IDB_PREFIX).catch(() => {});
  }
}
