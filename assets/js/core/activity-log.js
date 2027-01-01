// Centralized Unified Workspace Activity Logger (Human Web + Hermes Agent VPS)
// Supports append-only Supabase RPC with localStorage demo fallback and strict redaction.

export const DEMO_ACTIVITY_LOGS_KEY = 'hrga_demo_activity_logs_v1';
const DEMO_MAX_LOGS = 500;
const SENSITIVE_KEY_RE = /(pass(?:word)?|pin(?:_encrypted)?|token|secret|apikey|api_key|authorization|service_role|private_key|cookie|credential)/i;

export const ACTIVITY_MODULE_LABELS = {
  auth: 'Autentikasi',
  recruitment: 'Rekrutmen',
  employees: 'Employee Directory',
  pkwt: 'PKWT & Kontrak',
  attendance: 'Absensi & Kalender',
  leave: 'Annual Leave',
  staff: 'Staff & Report',
  driver: 'Driver & Payroll',
  assistance: 'Employee Assistance',
  pa: 'Performance Appraisal',
  stationery: 'Stationery / ATK',
  hrms: 'Cloud Relay HRMS',
  settings: 'System Settings',
  users: 'Manajemen User',
  import: 'Import Data',
  agent: 'Agent Control'
};

export const ACTIVITY_STATUS_LABELS = {
  success: 'Berhasil',
  dry_run: 'Dry-Run',
  blocked: 'Ditolak',
  failed: 'Gagal'
};

export const ACTIVITY_SOURCE_LABELS = {
  web: 'Web',
  hermes_vps: 'Hermes VPS'
};

export function sanitizeActivityDetails(input, depth = 0) {
  if (input === null || input === undefined) return undefined;
  if (depth > 4) return '[truncated]';
  if (typeof input === 'string') {
    return input.length > 500 ? `${input.slice(0, 497)}...` : input;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  if (typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 30).map(item => sanitizeActivityDetails(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(input)) {
      if (count >= 40) break;
      if (SENSITIVE_KEY_RE.test(String(k))) {
        out[String(k).slice(0, 64)] = '[REDACTED]';
        count += 1;
        continue;
      }
      const cleanVal = sanitizeActivityDetails(v, depth + 1);
      if (cleanVal !== undefined) {
        out[String(k).slice(0, 64)] = cleanVal;
        count += 1;
      }
    }
    return out;
  }
  return String(input).slice(0, 200);
}

function normalizeStatus(rawStatus = 'success') {
  const s = String(rawStatus || 'success').trim().toLowerCase();
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'blocked' || s === 'denied' || s === 'forbidden') return 'blocked';
  if (s === 'dry_run' || s === 'dry-run' || s === 'preview') return 'dry_run';
  return 'success';
}

function resolveActor(ctxOrActor = {}) {
  const src = ctxOrActor && typeof ctxOrActor === 'object' ? ctxOrActor : {};
  const prof = src.profile && typeof src.profile === 'object' ? src.profile : src;
  return {
    username: String(prof.username || src.actor_username || '').trim(),
    nik: String(prof.employeeNik || prof.employee_nik || src.actor_nik || '').trim().toUpperCase(),
    name: String(prof.displayName || prof.display_name || src.actor_name || '').trim()
  };
}

export function buildActivityLogEntry(ctxOrActor = {}, opts = {}) {
  const actor = resolveActor(ctxOrActor);
  const status = normalizeStatus(opts.status);
  const cleanMod = String(opts.module || 'system').trim().toLowerCase() || 'system';
  const cleanAct = String(opts.action || 'action').trim() || 'action';
  const cleanErr = opts.error_message || opts.errorMessage || opts.error;
  const errStr = cleanErr ? String(cleanErr?.message || cleanErr).trim().slice(0, 600) : null;
  const cleanSummary = String(opts.summary || `${cleanMod}: ${cleanAct}`).trim().slice(0, 400);
  const cleanDetails = sanitizeActivityDetails(opts.details || {});
  const rawActorType = String(opts.actor_type || opts.actorType || ctxOrActor?.actorType || 'human').trim().toLowerCase();
  const actorType = rawActorType === 'agent' ? 'agent' : 'human';
  const rawSource = String(opts.source || ctxOrActor?.source || (actorType === 'agent' ? 'hermes_vps' : 'web')).trim().toLowerCase();
  const source = rawSource === 'hermes_vps' || rawSource === 'mcp' || rawSource === 'agent' ? 'hermes_vps' : 'web';
  const rawTier = String(opts.risk_tier || opts.riskTier || 'T2').trim().toUpperCase();
  const riskTier = rawTier === 'T1' || rawTier === 'T3' ? rawTier : 'T2';
  const rawDiff = opts.before_after_diff ?? opts.beforeAfterDiff ?? null;
  const cleanDiff = rawDiff && typeof rawDiff === 'object' ? sanitizeActivityDetails(rawDiff) : null;
  const dur = opts.duration_ms ?? opts.durationMs;
  const durationMs = Number.isFinite(Number(dur)) && Number(dur) >= 0 ? Math.round(Number(dur)) : null;

  return {
    module: cleanMod,
    action: cleanAct,
    status,
    summary: cleanSummary,
    target_type: String(opts.target_type || opts.targetType || '').trim().slice(0, 80),
    target_id: String(opts.target_id || opts.targetId || '').trim().slice(0, 120),
    error_message: errStr || null,
    details: cleanDetails && typeof cleanDetails === 'object' && !Array.isArray(cleanDetails) ? cleanDetails : {},
    actor_username: actor.username,
    actor_nik: actor.nik,
    actor_name: actor.name,
    actor_type: actorType,
    source,
    risk_tier: riskTier,
    request_id: String(opts.request_id || opts.requestId || '').trim().slice(0, 80),
    policy_reason: opts.policy_reason || opts.policyReason
      ? String(opts.policy_reason || opts.policyReason).trim().slice(0, 300)
      : null,
    duration_ms: durationMs,
    before_after_diff: cleanDiff
  };
}

export function readDemoActivityLogs() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_ACTIVITY_LOGS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeDemoActivityLogs(rows = []) {
  try {
    localStorage.setItem(DEMO_ACTIVITY_LOGS_KEY, JSON.stringify((rows || []).slice(0, DEMO_MAX_LOGS)));
  } catch {}
}

export async function recordWorkspaceActivity(ctx = {}, opts = {}) {
  try {
    const entry = buildActivityLogEntry(ctx, opts);
    const isDemo = Boolean(ctx?.isDemoMode || !ctx?.supabase || typeof ctx.supabase?.rpc !== 'function');
    if (isDemo) {
      const existing = readDemoActivityLogs();
      const row = {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        created_at: new Date().toISOString(),
        ...entry
      };
      writeDemoActivityLogs([row, ...existing]);
      return { ok: true, id: row.id, created_at: row.created_at, mode: 'demo' };
    }
    let res = await Promise.resolve(ctx.supabase.rpc('log_workspace_activity_rpc', {
      p_module: entry.module,
      p_action: entry.action,
      p_status: entry.status,
      p_summary: entry.summary,
      p_target_type: entry.target_type,
      p_target_id: entry.target_id,
      p_error_message: entry.error_message,
      p_details: entry.details,
      p_actor_username: entry.actor_username || null,
      p_actor_nik: entry.actor_nik || null,
      p_actor_name: entry.actor_name || null,
      p_actor_type: entry.actor_type,
      p_source: entry.source,
      p_risk_tier: entry.risk_tier,
      p_request_id: entry.request_id || '',
      p_policy_reason: entry.policy_reason || null,
      p_duration_ms: entry.duration_ms,
      p_before_after_diff: entry.before_after_diff
    }));
    // Graceful fallback if DB still runs legacy RPC signature before migration
    if (res?.error && /function .*log_workspace_activity_rpc/i.test(String(res.error?.message || ''))) {
      res = await Promise.resolve(ctx.supabase.rpc('log_workspace_activity_rpc', {
        p_module: entry.module,
        p_action: entry.action,
        p_status: entry.status === 'failed' ? 'failed' : 'success',
        p_summary: entry.summary,
        p_target_type: entry.target_type,
        p_target_id: entry.target_id,
        p_error_message: entry.error_message || entry.policy_reason,
        p_details: {
          ...entry.details,
          actor_type: entry.actor_type,
          source: entry.source,
          risk_tier: entry.risk_tier,
          original_status: entry.status,
          ...(entry.before_after_diff ? { diff: entry.before_after_diff } : {})
        },
        p_actor_username: entry.actor_username || null,
        p_actor_nik: entry.actor_nik || null,
        p_actor_name: entry.actor_name || null
      }));
    }
    if (res?.error) {
      return { ok: false, error: res.error };
    }
    return res?.data || { ok: true };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export async function fetchWorkspaceActivityLogs(ctx = {}, {
  limit = 50,
  offset = 0,
  module = 'all',
  status = 'all',
  actorType = 'all',
  dateFrom = '',
  dateTo = '',
  query = ''
} = {}) {
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 50));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const cleanMod = String(module || 'all').trim().toLowerCase();
  const cleanStatus = String(status || 'all').trim().toLowerCase();
  const cleanActor = String(actorType || 'all').trim().toLowerCase();
  const cleanQuery = String(query || '').trim().toLowerCase();
  const fromIso = dateFrom ? new Date(`${dateFrom}T00:00:00`).toISOString() : null;
  const toIso = dateTo ? new Date(`${dateTo}T23:59:59.999`).toISOString() : null;

  if (ctx?.isDemoMode || !ctx?.supabase || typeof ctx.supabase?.rpc !== 'function') {
    const all = readDemoActivityLogs();
    const filtered = all.filter(item => {
      const iActor = String(item.actor_type || item.details?.actor_type || 'human').toLowerCase();
      const iStatus = String(item.status || item.details?.original_status || 'success').toLowerCase();
      if (cleanMod && cleanMod !== 'all' && String(item.module || '').toLowerCase() !== cleanMod) return false;
      if (cleanStatus && cleanStatus !== 'all' && iStatus !== cleanStatus) return false;
      if (cleanActor && cleanActor !== 'all' && iActor !== cleanActor) return false;
      if (fromIso && item.created_at && new Date(item.created_at) < new Date(fromIso)) return false;
      if (toIso && item.created_at && new Date(item.created_at) > new Date(toIso)) return false;
      if (cleanQuery) {
        const hay = [
          item.summary,
          item.action,
          item.actor_name,
          item.actor_nik,
          item.actor_username,
          item.error_message,
          item.policy_reason,
          item.target_id,
          item.request_id
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(cleanQuery)) return false;
      }
      return true;
    });
    return {
      ok: true,
      total: filtered.length,
      limit: safeLimit,
      offset: safeOffset,
      rows: filtered.slice(safeOffset, safeOffset + safeLimit)
    };
  }

  let res = await Promise.resolve(ctx.supabase.rpc('list_workspace_activity_logs_rpc', {
    p_limit: safeLimit,
    p_offset: safeOffset,
    p_module: cleanMod === 'all' ? null : cleanMod,
    p_status: cleanStatus === 'all' ? null : cleanStatus,
    p_query: cleanQuery || null,
    p_actor_type: cleanActor === 'all' ? null : cleanActor,
    p_date_from: fromIso,
    p_date_to: toIso
  }));

  if (res?.error && /function .*list_workspace_activity_logs_rpc/i.test(String(res.error?.message || ''))) {
    res = await Promise.resolve(ctx.supabase.rpc('list_workspace_activity_logs_rpc', {
      p_limit: safeLimit,
      p_offset: safeOffset,
      p_module: cleanMod === 'all' ? null : cleanMod,
      p_status: cleanStatus === 'all' ? null : cleanStatus,
      p_query: cleanQuery || null
    }));
  }

  if (res?.error) throw res.error;
  return res?.data || { ok: true, total: 0, limit: safeLimit, offset: safeOffset, rows: [] };
}

export function formatActivityTimestamp(iso = '') {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(dt.getDate())}-${pad(dt.getMonth() + 1)}-${dt.getFullYear()} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

export function buildActivityLogsCsv(rows = []) {
  const escCsv = val => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const headers = [
    'created_at', 'actor_type', 'source', 'actor_name', 'actor_nik',
    'module', 'risk_tier', 'action', 'status', 'target_type', 'target_id',
    'duration_ms', 'summary', 'policy_reason', 'error_message', 'request_id'
  ];
  const lines = [headers.join(',')];
  (rows || []).forEach(r => {
    lines.push(headers.map(h => escCsv(r?.[h] ?? '')).join(','));
  });
  return lines.join('\r\n');
}
