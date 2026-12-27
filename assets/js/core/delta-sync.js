// Universal Row-Level & Cell-Level Delta Sync Cursor + Patch Engine

const DELTA_CURSOR_STORAGE_KEY = 'hrga_ws_delta_cursor_v1';
let memoryDeltaSeq = 0;

export function readDeltaCursorSync() {
  if (memoryDeltaSeq > 0) return memoryDeltaSeq;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = JSON.parse(localStorage.getItem(DELTA_CURSOR_STORAGE_KEY) || 'null');
      const seq = Number(raw?.seq || raw || 0);
      if (Number.isFinite(seq) && seq >= 0) {
        memoryDeltaSeq = seq;
        return seq;
      }
    }
  } catch {}
  return memoryDeltaSeq;
}

export function writeDeltaCursorSync(seq = 0) {
  const clean = Math.max(0, Math.floor(Number(seq) || 0));
  memoryDeltaSeq = clean;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DELTA_CURSOR_STORAGE_KEY, JSON.stringify({ seq: clean, savedAt: Date.now() }));
    }
  } catch {}
  return clean;
}

export function advanceDeltaCursorSync(candidateSeq = 0) {
  const current = readDeltaCursorSync();
  const next = Math.max(0, Math.floor(Number(candidateSeq) || 0));
  if (next > current) return writeDeltaCursorSync(next);
  return current;
}

export function resetDeltaCursorForTests() {
  memoryDeltaSeq = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(DELTA_CURSOR_STORAGE_KEY);
    }
  } catch {}
}

export function applyRowDeltasToList(
  list,
  changes = [],
  { keyField = 'id', prepend = true, merge = true, transformRow = null } = {}
) {
  if (!Array.isArray(list) || !Array.isArray(changes) || !changes.length) {
    return { changed: false, added: 0, updated: 0, deleted: 0 };
  }
  let added = 0;
  let updated = 0;
  let deleted = 0;

  // Build quick key -> index lookup
  const idxMap = new Map();
  for (let i = 0; i < list.length; i += 1) {
    const k = list[i]?.[keyField];
    if (k !== undefined && k !== null && k !== '') {
      idxMap.set(String(k), i);
    }
  }

  for (const ch of changes) {
    if (!ch || typeof ch !== 'object') continue;
    const op = String(ch.op || '').toUpperCase();
    const row = ch.row && typeof ch.row === 'object' ? ch.row : null;
    const pk = String(ch.pk ?? row?.[keyField] ?? '');
    if (!pk) continue;

    if (op === 'DELETE' || !row) {
      if (idxMap.has(pk)) {
        const rmIdx = idxMap.get(pk);
        list.splice(rmIdx, 1);
        deleted += 1;
        // Rebuild trailing indices cleanly after splice
        idxMap.clear();
        for (let i = 0; i < list.length; i += 1) {
          const k = list[i]?.[keyField];
          if (k !== undefined && k !== null && k !== '') idxMap.set(String(k), i);
        }
      }
      continue;
    }

    const existingIdx = idxMap.has(pk) ? idxMap.get(pk) : -1;
    const prevRow = existingIdx >= 0 ? list[existingIdx] : null;
    const nextRow = typeof transformRow === 'function' ? transformRow(row, prevRow) : row;
    if (!nextRow || typeof nextRow !== 'object') continue;

    if (existingIdx >= 0) {
      list[existingIdx] = merge ? { ...prevRow, ...nextRow } : nextRow;
      updated += 1;
    } else if (prepend) {
      list.unshift(nextRow);
      idxMap.clear();
      for (let i = 0; i < list.length; i += 1) {
        const k = list[i]?.[keyField];
        if (k !== undefined && k !== null && k !== '') idxMap.set(String(k), i);
      }
      added += 1;
    } else {
      idxMap.set(pk, list.length);
      list.push(nextRow);
      added += 1;
    }
  }

  return {
    changed: (added + updated + deleted) > 0,
    added,
    updated,
    deleted
  };
}

export function applyRowDeltasToMap(map, changes = [], { transformRow = null } = {}) {
  if (!(map instanceof Map) || !Array.isArray(changes) || !changes.length) {
    return { changed: false, added: 0, updated: 0, deleted: 0 };
  }
  let added = 0;
  let updated = 0;
  let deleted = 0;

  for (const ch of changes) {
    if (!ch || typeof ch !== 'object') continue;
    const op = String(ch.op || '').toUpperCase();
    const pk = String(ch.pk || '');
    const row = ch.row && typeof ch.row === 'object' ? ch.row : null;
    if (!pk) continue;

    if (op === 'DELETE' || !row) {
      if (map.delete(pk)) deleted += 1;
      continue;
    }
    const prev = map.get(pk) || null;
    const nextVal = typeof transformRow === 'function' ? transformRow(row, prev) : row;
    if (!nextVal) continue;
    map.set(pk, nextVal);
    if (prev) updated += 1;
    else added += 1;
  }

  return {
    changed: (added + updated + deleted) > 0,
    added,
    updated,
    deleted
  };
}

function isMissingDeltaRpcError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || code === '404' || msg.includes('get_workspace_deltas_rpc');
}

export async function fetchWorkspaceDeltas({
  supabase,
  sinceSeq = null,
  tables = null,
  limit = 500,
  includeAnswers = false,
  includeFullForm = false,
  maxPages = 6
} = {}) {
  if (!supabase || typeof supabase.rpc !== 'function') {
    return { ok: false, unsupported: true, headSeq: 0, nextSeq: 0, resetRequired: false, changes: [] };
  }

  let cursor = sinceSeq === null || sinceSeq === undefined ? readDeltaCursorSync() : Number(sinceSeq || 0);
  const allChanges = [];
  let headSeq = cursor;
  let nextSeq = cursor;
  let resetRequired = false;

  for (let page = 0; page < maxPages; page += 1) {
    const { data, error } = await supabase.rpc('get_workspace_deltas_rpc', {
      p_since_seq: cursor,
      p_tables: Array.isArray(tables) && tables.length ? tables : null,
      p_limit: limit,
      p_include_answers: Boolean(includeAnswers),
      p_include_full_form: Boolean(includeFullForm)
    });
    if (error) {
      return {
        ok: false,
        unsupported: isMissingDeltaRpcError(error),
        error,
        headSeq: cursor,
        nextSeq: cursor,
        resetRequired: false,
        changes: []
      };
    }
    if (!data || typeof data !== 'object') {
      return { ok: false, unsupported: false, headSeq: cursor, nextSeq: cursor, resetRequired: false, changes: [] };
    }

    headSeq = Math.max(headSeq, Number(data.head_seq || 0));
    nextSeq = Math.max(nextSeq, Number(data.next_seq || headSeq || 0));
    if (data.reset_required) {
      resetRequired = true;
      break;
    }
    const batch = Array.isArray(data.changes) ? data.changes : [];
    for (const c of batch) allChanges.push(c);

    if (!data.has_more || !batch.length || nextSeq <= cursor) {
      break;
    }
    cursor = nextSeq;
  }

  if (!resetRequired && nextSeq > 0) {
    advanceDeltaCursorSync(nextSeq);
  }

  return {
    ok: true,
    unsupported: false,
    headSeq,
    nextSeq,
    resetRequired,
    changes: allChanges
  };
}

export function groupChangesByTable(changes = []) {
  const map = new Map();
  for (const ch of changes || []) {
    const t = String(ch?.table || '');
    if (!t) continue;
    let bucket = map.get(t);
    if (!bucket) {
      bucket = [];
      map.set(t, bucket);
    }
    bucket.push(ch);
  }
  return map;
}

export function recomputeStaffSummaryMetrics(empSummary = {}, attSettings = {}) {
  if (!empSummary || !Array.isArray(empSummary.days)) return empSummary;
  const counts = {
    H: 0, S: 0, I: 0, A: 0, T: 0, PA: 0,
    CT: 0, CI: 0, PC: 0, L: 0, OFF: 0, DS: 0, P: 0, PG: 0,
    MENUNGGU_PERSETUJUAN: 0,
    PENDING: 0
  };
  let scheduledDays = 0;
  for (const d of empSummary.days) {
    if (!d) continue;
    const code = String(d.code || '').trim();
    if (code === 'PERLU_PEMERIKSAAN_HR') {
      counts.PENDING += 1;
    } else if (Object.prototype.hasOwnProperty.call(counts, code)) {
      counts[code] += 1;
    }
    const isOffOrPre = code === '-' || Boolean(d.isOffDay);
    if (!isOffOrPre) scheduledDays += 1;
  }

  const workBasis = Math.max(1, Number(attSettings?.workingDaysBasis ?? 26) || 26);
  const maxPaidCap = Math.max(1, Number(attSettings?.maxPaidDaysCap ?? 25) || 25);
  const lateWeight = Math.max(0, Number(attSettings?.latePenaltyWeight ?? 0.25) || 0.25);
  const warnThreshold = Math.max(0, Number(attSettings?.warningAbsenceThreshold ?? 0.05) || 0.05);

  const totalPresent = counts.H + counts.T + counts.PA + counts.DS;
  const totalHadir = Math.round((totalPresent + counts.CT + counts.CI + counts.PC) * 100) / 100;
  const absenPotong = counts.A;
  const totalPotonganHari = Math.round((counts.A + counts.T * lateWeight) * 100) / 100;
  const bobotKetidakhadiran = Math.round((counts.A + counts.S + counts.I + counts.T * lateWeight) * 100) / 100;
  const effectivePaidDays = Math.round(Math.min(maxPaidCap, Math.max(0, totalHadir - totalPotonganHari)) * 100) / 100;
  const basis = scheduledDays > 0 ? Math.min(scheduledDays, workBasis) : workBasis;
  const presencePct = basis > 0 ? Math.round((totalHadir / basis) * 10000) / 100 : 100;
  const evalStatus = (basis > 0 ? (bobotKetidakhadiran / basis) : 0) > warnThreshold
    ? 'Perhatian / Surat Peringatan'
    : 'Baik';

  return {
    ...empSummary,
    scheduled_days: scheduledDays || empSummary.scheduled_days || 0,
    counts,
    totalPresent,
    totalHadir,
    absenPotong,
    totalPotonganHari,
    bobotKetidakhadiran,
    effectivePaidDays,
    presencePct,
    evalStatus
  };
}
