// HR&GA VPS MCP Policy Engine, Auth, Rate Limiter, Redaction & Two-Step Preview Store
import crypto from 'node:crypto';
import path from 'node:path';

const SENSITIVE_KEY_RE = /(pass(?:word)?|pin(?:_encrypted)?|token|secret|apikey|api_key|authorization|service_role|private_key|cookie|credential)/i;

export const IMMUTABLE_T3_ACTIONS = new Set([
  'auth.create_user', 'auth.update_user', 'auth.delete_user', 'auth.reset_password',
  'recruitment.delete_candidate', 'recruitment.update_scoring_global',
  'employees.delete_employee', 'employees.bulk_overwrite',
  'pkwt.bulk_unpost', 'pkwt.delete_history', 'pkwt.update_template_legal',
  'attendance.delete_batch', 'attendance.replace_all',
  'leave.reset_annual_quota', 'leave.bulk_approve',
  'staff.update_standard_hours',
  'driver.update_tariff', 'driver.update_bpjs', 'driver.update_rounding_rules',
  'assistance.delete_record',
  'pa.update_global_rubric', 'pa.delete_final',
  'stationery.clear_all', 'stationery.delete_item_with_history',
  'hrms.post_directory', 'hrms.post_attendance', 'hrms.post_leave', 'hrms.reconcile_force',
  'settings.update_settings',
  'import.replace_all',
  'agent.update_policy', 'agent.toggle_kill_switch', 'agent.delete_logs', 'agent.manage_tokens'
]);

const DEFAULT_POLICIES = new Map([
  ['auth', { can_read: true, can_write: false, can_export: false }],
  ['recruitment', { can_read: true, can_write: true, can_export: true }],
  ['employees', { can_read: true, can_write: true, can_export: true }],
  ['pkwt', { can_read: true, can_write: true, can_export: true }],
  ['attendance', { can_read: true, can_write: true, can_export: true }],
  ['leave', { can_read: true, can_write: true, can_export: true }],
  ['staff', { can_read: true, can_write: true, can_export: true }],
  ['driver', { can_read: true, can_write: true, can_export: true }],
  ['assistance', { can_read: true, can_write: true, can_export: true }],
  ['pa', { can_read: true, can_write: true, can_export: true }],
  ['stationery', { can_read: true, can_write: true, can_export: true }],
  ['hrms', { can_read: true, can_write: false, can_export: false }],
  ['settings', { can_read: true, can_write: false, can_export: false }],
  ['import', { can_read: true, can_write: true, can_export: true }],
  ['agent', { can_read: true, can_write: false, can_export: true }]
]);

export function sha256Hex(value = '') {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

export function stableStateHash(data) {
  const canonical = JSON.stringify(data, (_k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.keys(v).sort().reduce((acc, k) => {
        acc[k] = v[k];
        return acc;
      }, {});
    }
    return v;
  });
  return sha256Hex(canonical);
}

export function redactSensitive(input, depth = 0) {
  if (input === null || input === undefined) return input;
  if (depth > 4) return '[truncated]';
  if (typeof input === 'string') {
    return input.length > 500 ? `${input.slice(0, 497)}...` : input;
  }
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  if (typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 30).map(item => redactSensitive(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(input)) {
      if (count >= 40) break;
      if (SENSITIVE_KEY_RE.test(String(k))) {
        out[String(k).slice(0, 64)] = '[REDACTED]';
      } else {
        out[String(k).slice(0, 64)] = redactSensitive(v, depth + 1);
      }
      count += 1;
    }
    return out;
  }
  return String(input).slice(0, 200);
}

export function computeDiff(beforeObj = {}, afterObj = {}) {
  const b = beforeObj && typeof beforeObj === 'object' ? beforeObj : {};
  const a = afterObj && typeof afterObj === 'object' ? afterObj : {};
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const diff = {};
  for (const k of keys) {
    if (SENSITIVE_KEY_RE.test(k)) continue;
    const bv = b[k];
    const av = a[k];
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      diff[k] = {
        before: redactSensitive(bv ?? null),
        after: redactSensitive(av ?? null)
      };
    }
  }
  return diff;
}

export function escapeHtml(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveConfinedReportPath(baseDir, subParts = []) {
  const root = path.resolve(baseDir || path.join(process.cwd(), 'reports-out'));
  const sanitizedParts = (Array.isArray(subParts) ? subParts : [subParts])
    .map(p => String(p || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.{2,}/g, '_').trim())
    .filter(Boolean);
  const candidate = path.resolve(root, ...sanitizedParts);
  if (!candidate.startsWith(root + path.sep)) {
    throw new Error('Blocked path outside HRGA_REPORTS_DIR boundary');
  }
  return { root, filePath: candidate };
}

export class SlidingRateLimiter {
  constructor(defaultPerMin = 30) {
    this.defaultPerMin = defaultPerMin;
    this.buckets = new Map();
  }

  check(key = 'global', limitOverride = null) {
    const limit = Math.max(1, Number(limitOverride) || this.defaultPerMin);
    const now = Date.now();
    const windowMs = 60_000;
    const arr = (this.buckets.get(key) || []).filter(ts => now - ts < windowMs);
    if (arr.length >= limit) {
      return { allowed: false, limit, current: arr.length };
    }
    arr.push(now);
    this.buckets.set(key, arr);
    return { allowed: true, limit, current: arr.length };
  }
}

const memPreviews = new Map();

export async function createPendingPreview({
  supabase,
  moduleKey,
  action,
  targetType = '',
  targetId = '',
  stateHash,
  payload,
  diff,
  tokenId = null,
  ttlMinutes = 15
}) {
  const expiresAt = new Date(Date.now() + Math.max(1, Number(ttlMinutes) || 15) * 60_000).toISOString();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('agent_pending_previews')
        .insert({
          module_key: moduleKey,
          action,
          target_type: targetType,
          target_id: targetId,
          state_hash: stateHash,
          payload: redactSensitive(payload || {}),
          diff: redactSensitive(diff || {}),
          token_id: tokenId || null,
          status: 'pending',
          expires_at: expiresAt
        })
        .select('preview_id,expires_at')
        .single();
      if (!error && data?.preview_id) {
        return { previewId: data.preview_id, expiresAt: data.expires_at, store: 'supabase' };
      }
    } catch {}
  }
  const previewId = crypto.randomUUID();
  memPreviews.set(previewId, {
    preview_id: previewId,
    module_key: moduleKey,
    action,
    target_type: targetType,
    target_id: targetId,
    state_hash: stateHash,
    payload: payload || {},
    diff: diff || {},
    token_id: tokenId || null,
    status: 'pending',
    expires_at: expiresAt
  });
  return { previewId, expiresAt, store: 'memory' };
}

export async function consumePendingPreview({ supabase, previewId, expectedModule, expectedAction, currentStateHash }) {
  if (!previewId) return { ok: false, reason: 'previewId wajib disertakan untuk commit Tier 2.' };
  let row = null;
  let fromDb = false;

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('agent_pending_previews')
        .select('*')
        .eq('preview_id', previewId)
        .maybeSingle();
      if (!error && data) {
        row = data;
        fromDb = true;
      }
    } catch {}
  }
  if (!row) row = memPreviews.get(previewId) || null;
  if (!row) return { ok: false, reason: 'previewId tidak ditemukan atau sudah kedaluwarsa.' };
  if (row.status !== 'pending') return { ok: false, reason: `previewId sudah berstatus ${row.status}.` };
  if (new Date(row.expires_at).getTime() < Date.now()) {
    if (fromDb) {
      await supabase.from('agent_pending_previews').update({ status: 'expired' }).eq('preview_id', previewId);
    } else {
      row.status = 'expired';
    }
    return { ok: false, reason: 'previewId sudah melewati batas TTL, jalankan dryRun ulang.' };
  }
  if (row.module_key !== expectedModule || row.action !== expectedAction) {
    return { ok: false, reason: 'previewId tidak cocok dengan modul/aksi target.' };
  }
  if (currentStateHash && row.state_hash && row.state_hash !== currentStateHash) {
    return { ok: false, reason: 'Data berubah sejak dryRun terakhir; jalankan dryRun ulang.' };
  }

  if (fromDb) {
    await supabase
      .from('agent_pending_previews')
      .update({ status: 'committed', committed_at: new Date().toISOString() })
      .eq('preview_id', previewId);
  } else {
    row.status = 'committed';
  }
  return { ok: true, preview: row };
}

export async function loadRuntimePolicy({ supabase, envAgentToken = '' }) {
  const defaultCtrl = {
    enabled: true,
    kill_switch_active: false,
    rate_limit_per_min: Math.max(1, Number(process.env.HRGA_MCP_RATE_LIMIT_PER_MIN) || 30),
    max_write_batch_rows: Math.max(1, Number(process.env.HRGA_MCP_MAX_BATCH_ROWS) || 50),
    preview_ttl_minutes: 15
  };

  if (!supabase) {
    return {
      control: defaultCtrl,
      policies: DEFAULT_POLICIES,
      tokenInfo: { id: null, label: 'env-local', allowed_modules: null },
      tokenError: null
    };
  }

  let control = defaultCtrl;
  let policies = new Map(DEFAULT_POLICIES);
  let tokenInfo = null;
  let tokenError = null;

  try {
    const [ctrlRes, polRes] = await Promise.all([
      supabase.from('agent_control_state').select('*').eq('id', 'global').maybeSingle(),
      supabase.from('agent_module_policies').select('*')
    ]);
    if (ctrlRes.data) control = { ...defaultCtrl, ...ctrlRes.data };
    if (Array.isArray(polRes.data) && polRes.data.length) {
      polRes.data.forEach(p => policies.set(p.module_key, p));
    }
  } catch {}

  if (envAgentToken) {
    const hash = sha256Hex(envAgentToken);
    try {
      const { data: tok, error } = await supabase
        .from('agent_tokens')
        .select('id,label,allowed_modules,is_active,expires_at')
        .eq('token_hash', hash)
        .maybeSingle();
      if (!error && tok) {
        if (!tok.is_active) {
          tokenError = 'Token agent telah dicabut.';
        } else if (tok.expires_at && new Date(tok.expires_at).getTime() < Date.now()) {
          tokenError = 'Token agent sudah kadaluarsa.';
        } else {
          tokenInfo = tok;
          void supabase
            .from('agent_tokens')
            .update({ last_used_at: new Date().toISOString() })
            .eq('id', tok.id);
        }
      } else if (!error && !tok) {
        // Table exists but token hash not registered
        tokenError = 'Token agent tidak terdaftar atau tidak valid.';
      } else {
        // Migration table not created yet — permit fallback label in bootstrap mode
        tokenInfo = { id: null, label: 'hermes-vps-bootstrap', allowed_modules: null };
      }
    } catch {
      tokenInfo = { id: null, label: 'hermes-vps-bootstrap', allowed_modules: null };
    }
  } else {
    tokenError = 'HRGA_AGENT_TOKEN belum diatur di environment VPS.';
  }

  return { control, policies, tokenInfo, tokenError };
}

export function evaluateToolAccess({ tool, runtimePolicy, rateLimiter, isCommit = false }) {
  const { control, policies, tokenInfo, tokenError } = runtimePolicy;
  if (tokenError) {
    return { allowed: false, status: 'blocked', reason: tokenError };
  }
  if (!control.enabled || control.kill_switch_active) {
    return { allowed: false, status: 'blocked', reason: 'Agent dihentikan oleh Kill Switch global.' };
  }
  if (tool.riskTier === 'T3' || IMMUTABLE_T3_ACTIONS.has(`${tool.module}.${tool.action}`)) {
    return { allowed: false, status: 'blocked', reason: `Aksi Tier 3 (${tool.module}.${tool.action}) diblokir permanen dari agent.` };
  }
  if (Array.isArray(tokenInfo?.allowed_modules) && !tokenInfo.allowed_modules.includes(tool.module)) {
    return { allowed: false, status: 'blocked', reason: `Token tidak memiliki cakupan modul "${tool.module}".` };
  }
  const modPol = policies.get(tool.module) || { can_read: false, can_write: false, can_export: false };
  if (tool.accessKind === 'read' && !modPol.can_read) {
    return { allowed: false, status: 'blocked', reason: `Izin baca modul "${tool.module}" dimatikan.` };
  }
  if (tool.accessKind === 'export' && !modPol.can_export) {
    return { allowed: false, status: 'blocked', reason: `Izin ekspor laporan modul "${tool.module}" dimatikan.` };
  }
  if (tool.accessKind === 'write' && isCommit && !modPol.can_write) {
    return { allowed: false, status: 'blocked', reason: `Izin tulis modul "${tool.module}" dimatikan.` };
  }
  const rl = rateLimiter.check(`${tokenInfo?.id || 'env'}:${tool.accessKind}`, control.rate_limit_per_min);
  if (!rl.allowed) {
    return { allowed: false, status: 'blocked', reason: `Rate limit tercapai (${rl.limit}/menit).` };
  }
  return { allowed: true, status: 'ok', reason: null };
}

export async function writeStrictAuditLog({
  supabase,
  actorLabel = 'hermes-vps',
  module,
  action,
  status,
  summary,
  targetType = '',
  targetId = '',
  errorMessage = null,
  details = {},
  riskTier = 'T1',
  requestId = '',
  policyReason = null,
  durationMs = null,
  beforeAfterDiff = null
}) {
  if (!supabase) return { ok: false, skipped: true };
  try {
    const cleanDetails = redactSensitive(details || {});
    const cleanDiff = beforeAfterDiff ? redactSensitive(beforeAfterDiff) : null;
    let res = await supabase.rpc('log_workspace_activity_rpc', {
      p_module: module,
      p_action: action,
      p_status: status,
      p_summary: String(summary || `${module}: ${action}`).slice(0, 400),
      p_target_type: targetType,
      p_target_id: targetId,
      p_error_message: errorMessage ? String(errorMessage).slice(0, 600) : null,
      p_details: cleanDetails,
      p_actor_username: actorLabel,
      p_actor_nik: 'AGENT',
      p_actor_name: `Hermes (${actorLabel})`,
      p_actor_type: 'agent',
      p_source: 'hermes_vps',
      p_risk_tier: riskTier,
      p_request_id: requestId,
      p_policy_reason: policyReason,
      p_duration_ms: durationMs,
      p_before_after_diff: cleanDiff
    });
    if (res?.error && /function .*log_workspace_activity_rpc/i.test(String(res.error?.message || ''))) {
      await supabase.rpc('log_workspace_activity_rpc', {
        p_module: module,
        p_action: action,
        p_status: status === 'failed' ? 'failed' : 'success',
        p_summary: String(summary || `${module}: ${action}`).slice(0, 400),
        p_target_type: targetType,
        p_target_id: targetId,
        p_error_message: errorMessage || policyReason || null,
        p_details: {
          ...cleanDetails,
          actor_type: 'agent',
          source: 'hermes_vps',
          risk_tier: riskTier,
          original_status: status,
          ...(cleanDiff ? { diff: cleanDiff } : {})
        },
        p_actor_username: actorLabel,
        p_actor_nik: 'AGENT',
        p_actor_name: `Hermes (${actorLabel})`
      });
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
