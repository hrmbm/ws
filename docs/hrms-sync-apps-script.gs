/**
 * HR&GA Workspace <-> HRMS Delta Bridge (Google Apps Script)
 * Version: 2.0 (Direct doPost Bridge — replaces legacy /callback Cloud Relay)
 *
 * Script Properties (Project Settings -> Script Properties):
 *   - BRIDGE_SECRET         (optional but recommended shared secret token)
 *   - SHEET_EMPLOYEES       (default: "Employees")
 *   - SHEET_LEAVES          (default: "Cuti")
 *   - SHEET_ATTENDANCE      (default: "Absensi")
 *   - SHEET_BRIDGE_LOG      (default: "BridgeLog")
 *
 * Supported POST actions (JSON body):
 *   - bridge_ping
 *   - bridge_pull_employees
 *   - bridge_push_employees_delta
 *   - bridge_pull_leaves
 *   - bridge_push_leaves_delta
 *   - bridge_pull_attendance
 *   - bridge_push_attendance_delta
 */

var BRIDGE_VERSION = '2.0.0-delta';

var EMPLOYEE_HEADERS = [
  'NAMA',
  'NIK',
  'DEPARTEMENT',
  'TGL MASUK',
  'JABATAN',
  'MULAI KONTRAK',
  'KONTRAK BERAKHIR',
  'ALAMAT',
  'NIK2',
  'TEMPAT LAHIR',
  'TANGGAL LAHIR',
  'NO. TELP',
  'STATUS',
  'PENDIDIKAN',
  'JENIS KELAMIN',
  'AGAMA',
  'HOME BASE',
  'PLANT',
  'INACTIVATED DATE',
  'REASON',
  'REMARKS',
  'UPDATED AT'
];

var LEAVE_HEADERS = [
  'NIK',
  'NAME',
  'PLANT',
  'JOIN DATE',
  'JOIN MONTH',
  'ANNUAL QUOTA',
  'JOINT LEAVE',
  'AVAILABLE LEAVE',
  'CT 1',
  'CT 2',
  'CT 3',
  'CT 4',
  'CT 5',
  'CT 6',
  'REMAINING LEAVE',
  'NEXT RENEWAL',
  'LEAVE PERIOD',
  'PC COUNT',
  'PC DATES',
  'TAKEN ENTRIES JSON',
  'UPDATED AT'
];

var ATTENDANCE_HEADERS = [
  'BULAN',
  'TAHUN',
  'NIK',
  'NAMA',
  'DEPARTEMENT',
  'S',
  'I',
  'A',
  'T',
  'PA',
  'CT',
  'PC',
  'L',
  'DS',
  'KETERANGAN',
  'UPDATED AT'
];

function getBridgeProp_(key, fallback) {
  var val = PropertiesService.getScriptProperties().getProperty(key);
  return val && String(val).trim() ? String(val).trim() : fallback;
}

function normNik_(val) {
  return String(val == null ? '' : val).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function verifySecret_(payload) {
  var expected = PropertiesService.getScriptProperties().getProperty('BRIDGE_SECRET');
  if (!expected) return true;
  var provided = String(payload && (payload.bridgeSecret || payload.secret || payload.token) || '').trim();
  return provided && provided === String(expected).trim();
}

function getOrCreateSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers && headers.length) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    }
  } else if (headers && headers.length && sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readHeaderMap_(sheet, expectedHeaders) {
  var lastCol = Math.max(sheet.getLastColumn(), expectedHeaders.length);
  var rawHeaders = sheet.getLastRow() >= 1
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0]
    : [];
  var map = {};
  for (var i = 0; i < rawHeaders.length; i++) {
    var h = String(rawHeaders[i] || '').trim().toUpperCase();
    if (h && !map[h]) map[h] = i + 1;
  }
  // Append any missing expected headers so new fields like PC COUNT / PC DATES are never dropped
  var nextCol = rawHeaders.length;
  for (var j = 0; j < expectedHeaders.length; j++) {
    var req = String(expectedHeaders[j] || '').trim().toUpperCase();
    if (!map[req]) {
      nextCol += 1;
      sheet.getRange(1, nextCol).setValue(expectedHeaders[j]);
      map[req] = nextCol;
    }
  }
  return map;
}

function readSheetObjects_(sheet, headerMap) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var keys = Object.keys(headerMap);
  var out = [];
  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    var obj = { _rowNumber: r + 2 };
    var hasAny = false;
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      var colIdx = headerMap[key] - 1;
      var val = colIdx < row.length ? row[colIdx] : '';
      if (val instanceof Date) {
        val = Utilities.formatDate(val, Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd');
      }
      if (String(val == null ? '' : val).trim() !== '') hasAny = true;
      obj[key] = val == null ? '' : val;
    }
    if (hasAny) out.push(obj);
  }
  return out;
}

function writeRowByHeaderMap_(sheet, rowNumber, headerMap, record) {
  var lastCol = sheet.getLastColumn();
  var current = rowNumber > 1 && rowNumber <= sheet.getLastRow()
    ? sheet.getRange(rowNumber, 1, 1, lastCol).getValues()[0]
    : new Array(lastCol).fill('');
  var keys = Object.keys(record || {});
  for (var i = 0; i < keys.length; i++) {
    var key = String(keys[i] || '').trim().toUpperCase();
    if (!headerMap[key]) continue;
    current[headerMap[key] - 1] = record[keys[i]] == null ? '' : record[keys[i]];
  }
  sheet.getRange(rowNumber, 1, 1, lastCol).setValues([current]);
}

function appendBridgeLog_(action, status, count, note) {
  try {
    var sh = getOrCreateSheet_(
      getBridgeProp_('SHEET_BRIDGE_LOG', 'BridgeLog'),
      ['TIMESTAMP', 'ACTION', 'STATUS', 'COUNT', 'NOTE']
    );
    sh.appendRow([new Date().toISOString(), action, status, Number(count || 0), String(note || '')]);
  } catch (err) {
    // Logging must never block sync
  }
}

function normalizeEmployeePatch_(entry, nowIso) {
  var d = entry && (entry.data || entry.proposedRow || entry) || {};
  return {
    'NAMA': d.NAMA != null ? d.NAMA : (d.full_name || d.nama || ''),
    'NIK': d.NIK != null ? d.NIK : (d.employee_no || d.nik || ''),
    'DEPARTEMENT': d.DEPARTEMENT != null ? d.DEPARTEMENT : (d.department || ''),
    'TGL MASUK': d['TGL MASUK'] != null ? d['TGL MASUK'] : (d.join_date || ''),
    'JABATAN': d.JABATAN != null ? d.JABATAN : (d.position || ''),
    'MULAI KONTRAK': d['MULAI KONTRAK'] != null ? d['MULAI KONTRAK'] : (d.contract_start_date || ''),
    'KONTRAK BERAKHIR': d['KONTRAK BERAKHIR'] != null ? d['KONTRAK BERAKHIR'] : (d.contract_end_date || ''),
    'ALAMAT': d.ALAMAT != null ? d.ALAMAT : (d.address || ''),
    'NIK2': d.NIK2 != null ? d.NIK2 : (d.ktp_nik || ''),
    'TEMPAT LAHIR': d['TEMPAT LAHIR'] != null ? d['TEMPAT LAHIR'] : (d.birth_place || ''),
    'TANGGAL LAHIR': d['TANGGAL LAHIR'] != null ? d['TANGGAL LAHIR'] : (d.birth_date || ''),
    'NO. TELP': d['NO. TELP'] != null ? d['NO. TELP'] : (d.phone || ''),
    'STATUS': d.STATUS != null ? d.STATUS : (d.employment_status || ''),
    'PENDIDIKAN': d.PENDIDIKAN != null ? d.PENDIDIKAN : (d.education || ''),
    'JENIS KELAMIN': d['JENIS KELAMIN'] != null ? d['JENIS KELAMIN'] : (d.gender || ''),
    'AGAMA': d.AGAMA != null ? d.AGAMA : (d.religion || ''),
    'HOME BASE': d['HOME BASE'] != null ? d['HOME BASE'] : (d.home_base || ''),
    'PLANT': d.PLANT != null ? d.PLANT : (d.PERUSAHAAN || d.company_entity || d.plant || ''),
    'INACTIVATED DATE': d['INACTIVATED DATE'] != null ? d['INACTIVATED DATE'] : (d.inactivated_date || ''),
    'REASON': d.REASON != null ? d.REASON : (d.inactivation_reason || ''),
    'REMARKS': d.REMARKS != null ? d.REMARKS : (d.inactivation_remarks || d.remarks || ''),
    'UPDATED AT': nowIso
  };
}

function handlePushEmployeesDelta_(items) {
  var sheet = getOrCreateSheet_(getBridgeProp_('SHEET_EMPLOYEES', 'Employees'), EMPLOYEE_HEADERS);
  var headerMap = readHeaderMap_(sheet, EMPLOYEE_HEADERS);
  var rows = readSheetObjects_(sheet, headerMap);
  var rowByNik = {};
  for (var i = 0; i < rows.length; i++) {
    var nk = normNik_(rows[i]['NIK']);
    if (nk) rowByNik[nk] = rows[i]._rowNumber;
  }

  var nowIso = new Date().toISOString();
  var added = 0;
  var updated = 0;
  var inactivated = 0;
  var errors = [];

  for (var idx = 0; idx < items.length; idx++) {
    var item = items[idx] || {};
    var op = String(item.op || item.action || 'upsert').toLowerCase();
    var mapped = normalizeEmployeePatch_(item, nowIso);
    var nk = normNik_(mapped['NIK'] || item.nik);
    if (!nk) {
      errors.push({ index: idx, error: 'Missing NIK' });
      continue;
    }

    var targetRow = rowByNik[nk] || 0;
    if (op === 'inactivate') {
      mapped['STATUS'] = 'NONAKTIF';
      if (targetRow) {
        writeRowByHeaderMap_(sheet, targetRow, headerMap, {
          'STATUS': 'NONAKTIF',
          'INACTIVATED DATE': mapped['INACTIVATED DATE'],
          'REASON': mapped['REASON'],
          'REMARKS': mapped['REMARKS'],
          'UPDATED AT': nowIso
        });
        inactivated += 1;
      } else {
        targetRow = sheet.getLastRow() + 1;
        writeRowByHeaderMap_(sheet, targetRow, headerMap, mapped);
        rowByNik[nk] = targetRow;
        inactivated += 1;
      }
      continue;
    }

    if (op === 'reactivate') {
      if (targetRow) {
        writeRowByHeaderMap_(sheet, targetRow, headerMap, {
          'STATUS': mapped['STATUS'] || 'KONTRAK',
          'MULAI KONTRAK': mapped['MULAI KONTRAK'],
          'KONTRAK BERAKHIR': mapped['KONTRAK BERAKHIR'],
          'INACTIVATED DATE': '',
          'REASON': '',
          'REMARKS': mapped['REMARKS'] || '',
          'UPDATED AT': nowIso
        });
        updated += 1;
      }
      continue;
    }

    if (targetRow) {
      // Delta patch: if item.changes is provided, update only changed columns
      if (Array.isArray(item.changes) && item.changes.length) {
        var deltaObj = { 'UPDATED AT': nowIso };
        for (var c = 0; c < item.changes.length; c++) {
          var ch = item.changes[c];
          var hdr = String(ch.header || '').trim().toUpperCase();
          if (hdr === 'PERUSAHAAN') hdr = 'PLANT';
          if (hdr && headerMap[hdr]) deltaObj[hdr] = ch.to == null ? '' : ch.to;
        }
        writeRowByHeaderMap_(sheet, targetRow, headerMap, deltaObj);
      } else {
        writeRowByHeaderMap_(sheet, targetRow, headerMap, mapped);
      }
      updated += 1;
    } else {
      targetRow = sheet.getLastRow() + 1;
      writeRowByHeaderMap_(sheet, targetRow, headerMap, mapped);
      rowByNik[nk] = targetRow;
      added += 1;
    }
  }

  appendBridgeLog_('bridge_push_employees_delta', errors.length ? 'partial' : 'ok', added + updated + inactivated, 'added=' + added + ',updated=' + updated + ',inactivated=' + inactivated);
  return { ok: true, bridgeVersion: BRIDGE_VERSION, added: added, updated: updated, inactivated: inactivated, errors: errors };
}

function handlePushLeavesDelta_(entries) {
  var sheet = getOrCreateSheet_(getBridgeProp_('SHEET_LEAVES', 'Cuti'), LEAVE_HEADERS);
  var headerMap = readHeaderMap_(sheet, LEAVE_HEADERS);
  var rows = readSheetObjects_(sheet, headerMap);
  var rowByNik = {};
  for (var i = 0; i < rows.length; i++) {
    var nk = normNik_(rows[i]['NIK']);
    if (nk) rowByNik[nk] = rows[i]._rowNumber;
  }

  var nowIso = new Date().toISOString();
  var added = 0;
  var updated = 0;
  var errors = [];

  for (var idx = 0; idx < entries.length; idx++) {
    var e = entries[idx] || {};
    var nik = String(e.nik || e.NIK || '').trim();
    var nk = normNik_(nik);
    if (!nk) {
      errors.push({ index: idx, error: 'Missing NIK' });
      continue;
    }
    var pcDatesArr = Array.isArray(e.pcDates) ? e.pcDates : [];
    var pcCount = e.pcCount != null ? Number(e.pcCount) : pcDatesArr.length;
    var takenEntries = Array.isArray(e.takenEntries) ? e.takenEntries : [];
    var patch = {
      'NIK': nik,
      'NAME': e.nama || e.name || '',
      'PLANT': e.plant || '',
      'JOIN DATE': e.tanggalMasuk || e.joinDate || '',
      'JOIN MONTH': e.bulanMasuk || e.joinMonth || '',
      'ANNUAL QUOTA': Number(e.jumlahCuti != null ? e.jumlahCuti : (e.annualQuota || 0)),
      'JOINT LEAVE': Number(e.cutiBerjalan != null ? e.cutiBerjalan : (e.jointLeave || 0)),
      'AVAILABLE LEAVE': Number(e.cutiBisaDiambil != null ? e.cutiBisaDiambil : (e.availableLeave || 0)),
      'CT 1': e.ct1 || '',
      'CT 2': e.ct2 || '',
      'CT 3': e.ct3 || '',
      'CT 4': e.ct4 || '',
      'CT 5': e.ct5 || '',
      'CT 6': e.ct6 || '',
      'REMAINING LEAVE': Number(e.sisaCuti != null ? e.sisaCuti : (e.remainingLeave || 0)),
      'NEXT RENEWAL': e.terbitCutiBaru || e.nextRenewal || '',
      'LEAVE PERIOD': e.periodeCuti || e.leavePeriod || '',
      'PC COUNT': pcCount,
      'PC DATES': pcDatesArr.join(', '),
      'TAKEN ENTRIES JSON': JSON.stringify(takenEntries),
      'UPDATED AT': nowIso
    };
    var targetRow = rowByNik[nk] || 0;
    if (targetRow) {
      writeRowByHeaderMap_(sheet, targetRow, headerMap, patch);
      updated += 1;
    } else {
      targetRow = sheet.getLastRow() + 1;
      writeRowByHeaderMap_(sheet, targetRow, headerMap, patch);
      rowByNik[nk] = targetRow;
      added += 1;
    }
  }

  appendBridgeLog_('bridge_push_leaves_delta', errors.length ? 'partial' : 'ok', added + updated, 'added=' + added + ',updated=' + updated);
  return { ok: true, bridgeVersion: BRIDGE_VERSION, added: added, updated: updated, errors: errors };
}

function handlePushAttendanceDelta_(payload) {
  var sheet = getOrCreateSheet_(getBridgeProp_('SHEET_ATTENDANCE', 'Absensi'), ATTENDANCE_HEADERS);
  var headerMap = readHeaderMap_(sheet, ATTENDANCE_HEADERS);
  var rows = readSheetObjects_(sheet, headerMap);
  var rowByKey = {};
  for (var i = 0; i < rows.length; i++) {
    var k = normNik_(rows[i]['NIK']) + '|' + String(rows[i]['BULAN'] || '').trim().toUpperCase() + '|' + String(rows[i]['TAHUN'] || '').trim();
    if (k !== '||') rowByKey[k] = rows[i]._rowNumber;
  }

  var entries = Array.isArray(payload.entries) ? payload.entries : [];
  var bulanFallback = String(payload.bulan || '').trim().toUpperCase();
  var tahunFallback = String(payload.tahun || '').trim();
  var nowIso = new Date().toISOString();
  var added = 0;
  var updated = 0;
  var errors = [];

  for (var idx = 0; idx < entries.length; idx++) {
    var e = entries[idx] || {};
    var nik = String(e.nik || '').trim();
    var bulan = String(e.bulan || bulanFallback).trim().toUpperCase();
    var tahun = String(e.tahun || tahunFallback).trim();
    if (!nik || !bulan || !tahun) {
      errors.push({ index: idx, error: 'Missing NIK/BULAN/TAHUN' });
      continue;
    }
    var key = normNik_(nik) + '|' + bulan + '|' + tahun;
    var patch = {
      'BULAN': bulan,
      'TAHUN': tahun,
      'NIK': nik,
      'NAMA': e.nama || '',
      'DEPARTEMENT': e.departement || '',
      'S': Number(e.s || 0),
      'I': Number(e.i || 0),
      'A': Number(e.a || 0),
      'T': Number(e.t || 0),
      'PA': Number(e.pa || 0),
      'CT': Number(e.ct || 0),
      'PC': Number(e.pc || 0),
      'L': Number(e.l || 0),
      'DS': Number(e.ds || 0),
      'KETERANGAN': e.keterangan || '',
      'UPDATED AT': nowIso
    };
    var targetRow = rowByKey[key] || 0;
    if (targetRow) {
      writeRowByHeaderMap_(sheet, targetRow, headerMap, patch);
      updated += 1;
    } else {
      targetRow = sheet.getLastRow() + 1;
      writeRowByHeaderMap_(sheet, targetRow, headerMap, patch);
      rowByKey[key] = targetRow;
      added += 1;
    }
  }

  appendBridgeLog_('bridge_push_attendance_delta', errors.length ? 'partial' : 'ok', added + updated, 'added=' + added + ',updated=' + updated);
  return { ok: true, bridgeVersion: BRIDGE_VERSION, added: added, updated: updated, errors: errors };
}

function doPost(e) {
  var payload = {};
  try {
    var raw = e && e.postData && e.postData.contents ? String(e.postData.contents) : '{}';
    payload = JSON.parse(raw);
  } catch (parseErr) {
    return jsonOut_({ ok: false, code: 'INVALID_JSON', error: 'Invalid JSON request body.' });
  }

  if (!verifySecret_(payload)) {
    return jsonOut_({ ok: false, code: 'UNAUTHORIZED', error: 'Invalid BRIDGE_SECRET.' });
  }

  var action = String(payload.action || '').trim().toLowerCase();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    return jsonOut_({ ok: false, code: 'BUSY', error: 'Bridge is busy. Retry delta batch.' });
  }

  try {
    if (action === 'bridge_ping') {
      return jsonOut_({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'bridge_pull_employees') {
      var empSheet = getOrCreateSheet_(getBridgeProp_('SHEET_EMPLOYEES', 'Employees'), EMPLOYEE_HEADERS);
      var empMap = readHeaderMap_(empSheet, EMPLOYEE_HEADERS);
      return jsonOut_({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        employees: readSheetObjects_(empSheet, empMap),
        pulledAt: new Date().toISOString()
      });
    }

    if (action === 'bridge_push_employees_delta') {
      var empItems = Array.isArray(payload.items) ? payload.items : [];
      return jsonOut_(handlePushEmployeesDelta_(empItems));
    }

    if (action === 'bridge_pull_leaves') {
      var leaveSheet = getOrCreateSheet_(getBridgeProp_('SHEET_LEAVES', 'Cuti'), LEAVE_HEADERS);
      var leaveMap = readHeaderMap_(leaveSheet, LEAVE_HEADERS);
      return jsonOut_({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        leaves: readSheetObjects_(leaveSheet, leaveMap),
        pulledAt: new Date().toISOString()
      });
    }

    if (action === 'bridge_push_leaves_delta') {
      var leaveEntries = Array.isArray(payload.entries) ? payload.entries : [];
      return jsonOut_(handlePushLeavesDelta_(leaveEntries));
    }

    if (action === 'bridge_pull_attendance') {
      var attSheet = getOrCreateSheet_(getBridgeProp_('SHEET_ATTENDANCE', 'Absensi'), ATTENDANCE_HEADERS);
      var attMap = readHeaderMap_(attSheet, ATTENDANCE_HEADERS);
      var allRows = readSheetObjects_(attSheet, attMap);
      var reqBulan = String(payload.bulan || '').trim().toUpperCase();
      var reqTahun = String(payload.tahun || '').trim();
      var filtered = allRows.filter(function (row) {
        if (reqBulan && String(row['BULAN'] || '').trim().toUpperCase() !== reqBulan) return false;
        if (reqTahun && String(row['TAHUN'] || '').trim() !== reqTahun) return false;
        return true;
      });
      return jsonOut_({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        rows: filtered,
        pulledAt: new Date().toISOString()
      });
    }

    if (action === 'bridge_push_attendance_delta') {
      return jsonOut_(handlePushAttendanceDelta_(payload));
    }

    return jsonOut_({ ok: false, code: 'UNKNOWN_ACTION', error: 'Unsupported action: ' + action });
  } catch (err) {
    appendBridgeLog_(action || 'unknown', 'error', 0, String(err && err.message || err));
    return jsonOut_({ ok: false, code: 'SCRIPT_ERROR', error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return jsonOut_({
    ok: true,
    bridgeVersion: BRIDGE_VERSION,
    message: 'HR&GA Workspace <-> HRMS Delta Bridge ready.'
  });
}
