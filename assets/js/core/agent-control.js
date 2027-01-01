// Client API for Hermes Agent Control (Kill Switch, 15-Module Matrix, Hashed Token Management)
// Supports live Supabase tables and localStorage fallback when in demo mode or prior to migration.

export const AGENT_MODULE_CATALOG = [
  { key: 'auth', label: 'Autentikasi & User', defaultRead: true, defaultWrite: false, defaultExport: false, tier3: 'Kelola akun, role, reset password' },
  { key: 'recruitment', label: 'Rekrutmen & Pipeline', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Hapus permanen, ubah scoring global' },
  { key: 'employees', label: 'Employee Directory', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Hapus karyawan, overwrite massal' },
  { key: 'pkwt', label: 'PKWT & Kontrak', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Unpost massal, ubah template hukum' },
  { key: 'attendance', label: 'Absensi & Kalender', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Hapus batch upload, replace penuh' },
  { key: 'leave', label: 'Annual Leave', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Reset saldo tahunan massal' },
  { key: 'staff', label: 'Staff & Report', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Ubah aturan jam kerja standar' },
  { key: 'driver', label: 'Driver & Payroll', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Ubah tarif lembur, BPJS, pembulatan' },
  { key: 'assistance', label: 'Employee Assistance', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Hapus histori pembinaan' },
  { key: 'pa', label: 'Performance Appraisal', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Ubah rubrik global, hapus PA final' },
  { key: 'stationery', label: 'Stationery / ATK', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Kosongkan stok & ledger' },
  { key: 'hrms', label: 'Cloud Relay HRMS', defaultRead: true, defaultWrite: false, defaultExport: false, tier3: 'Seluruh post / push ke HRMS eksternal' },
  { key: 'settings', label: 'System Settings', defaultRead: true, defaultWrite: false, defaultExport: false, tier3: 'Ubah konfigurasi & tarif sistem' },
  { key: 'import', label: 'Import Data & Template', defaultRead: true, defaultWrite: true, defaultExport: true, tier3: 'Import mode replace all' },
  { key: 'agent', label: 'Agent Control & Log', defaultRead: true, defaultWrite: false, defaultExport: true, tier3: 'Ubah izin sendiri, hapus audit log' }
];

const DEMO_AGENT_KEY = 'hrga_demo_agent_control_v1';

function buildDefaultState() {
  return {
    control: {
      id: 'global',
      enabled: true,
      kill_switch_active: false,
      rate_limit_per_min: 30,
      max_write_batch_rows: 50,
      preview_ttl_minutes: 15,
      updated_at: new Date().toISOString(),
      updated_by: ''
    },
    policies: AGENT_MODULE_CATALOG.map(m => ({
      module_key: m.key,
      can_read: m.defaultRead,
      can_write: m.defaultWrite,
      can_export: m.defaultExport,
      high_risk_blocked: true
    })),
    tokens: []
  };
}

function readDemoStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_AGENT_KEY) || 'null');
    if (raw && raw.control && Array.isArray(raw.policies)) return raw;
  } catch {}
  return buildDefaultState();
}

function writeDemoStore(store) {
  try {
    localStorage.setItem(DEMO_AGENT_KEY, JSON.stringify(store));
  } catch {}
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function generatePlaintextAgentToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const body = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `hrga_agt_${body}`;
}

function isMissingRelationErr(err) {
  const msg = String(err?.message || err || '');
  return /relation .* does not exist|Could not find the table/i.test(msg);
}

export async function loadAgentControlBundle(ctx = {}) {
  const fallback = buildDefaultState();
  if (ctx?.isDemoMode || !ctx?.supabase) {
    const demo = readDemoStore();
    return { ...demo, storageMode: 'local', migrationNeeded: false };
  }

  try {
    const [ctrlRes, polRes, tokRes] = await Promise.all([
      ctx.supabase.from('agent_control_state').select('*').eq('id', 'global').maybeSingle(),
      ctx.supabase.from('agent_module_policies').select('*').order('module_key'),
      ctx.supabase.from('agent_tokens')
        .select('id,label,token_prefix,allowed_modules,is_active,expires_at,last_used_at,revoked_at,revoked_by,created_at,created_by')
        .order('created_at', { ascending: false })
    ]);

    if (ctrlRes.error && isMissingRelationErr(ctrlRes.error)) {
      return { ...readDemoStore(), storageMode: 'local', migrationNeeded: true };
    }
    if (polRes.error && isMissingRelationErr(polRes.error)) {
      return { ...readDemoStore(), storageMode: 'local', migrationNeeded: true };
    }

    const control = ctrlRes.data || fallback.control;
    const polMap = new Map((polRes.data || []).map(p => [p.module_key, p]));
    const policies = AGENT_MODULE_CATALOG.map(m => polMap.get(m.key) || {
      module_key: m.key,
      can_read: m.defaultRead,
      can_write: m.defaultWrite,
      can_export: m.defaultExport,
      high_risk_blocked: true
    });
    return {
      control,
      policies,
      tokens: Array.isArray(tokRes.data) ? tokRes.data : [],
      storageMode: 'supabase',
      migrationNeeded: false
    };
  } catch (err) {
    if (isMissingRelationErr(err)) {
      return { ...readDemoStore(), storageMode: 'local', migrationNeeded: true };
    }
    throw err;
  }
}

export async function saveAgentControlState(ctx = {}, patch = {}, storageMode = 'supabase') {
  const actor = String(ctx?.profile?.displayName || ctx?.profile?.username || 'admin');
  const next = {
    enabled: patch.enabled !== false,
    kill_switch_active: Boolean(patch.kill_switch_active),
    rate_limit_per_min: Math.max(1, Math.min(300, Number(patch.rate_limit_per_min) || 30)),
    max_write_batch_rows: Math.max(1, Math.min(500, Number(patch.max_write_batch_rows) || 50)),
    preview_ttl_minutes: Math.max(1, Math.min(120, Number(patch.preview_ttl_minutes) || 15)),
    updated_at: new Date().toISOString(),
    updated_by: actor
  };
  if (ctx?.isDemoMode || !ctx?.supabase || storageMode === 'local') {
    const store = readDemoStore();
    store.control = { ...store.control, ...next };
    writeDemoStore(store);
    return store.control;
  }
  const { data, error } = await ctx.supabase
    .from('agent_control_state')
    .upsert({ id: 'global', ...next }, { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function saveAgentModulePolicy(ctx = {}, policy = {}, storageMode = 'supabase') {
  const actor = String(ctx?.profile?.displayName || ctx?.profile?.username || 'admin');
  const row = {
    module_key: String(policy.module_key || '').trim(),
    can_read: Boolean(policy.can_read),
    can_write: Boolean(policy.can_write),
    can_export: Boolean(policy.can_export),
    // Tier 3 always stays locked by default on agent policy writes
    high_risk_blocked: true,
    updated_at: new Date().toISOString(),
    updated_by: actor
  };
  // Self-protection: never allow agent module to become writable by agent
  if (['auth', 'hrms', 'settings', 'agent'].includes(row.module_key)) {
    row.can_write = false;
  }
  if (ctx?.isDemoMode || !ctx?.supabase || storageMode === 'local') {
    const store = readDemoStore();
    const idx = store.policies.findIndex(p => p.module_key === row.module_key);
    if (idx >= 0) store.policies[idx] = { ...store.policies[idx], ...row };
    else store.policies.push(row);
    writeDemoStore(store);
    return row;
  }
  const { data, error } = await ctx.supabase
    .from('agent_module_policies')
    .upsert(row, { onConflict: 'module_key' })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function createAgentToken(ctx = {}, { label = '', allowedModules = null, expiresDays = 90 } = {}, storageMode = 'supabase') {
  const cleanLabel = String(label || '').trim().slice(0, 80);
  if (!cleanLabel) throw new Error('Label token wajib diisi.');
  const plaintext = generatePlaintextAgentToken();
  const tokenHash = await sha256Hex(plaintext);
  const tokenPrefix = plaintext.slice(0, 15);
  const modules = Array.isArray(allowedModules) && allowedModules.length
    ? allowedModules
    : AGENT_MODULE_CATALOG.map(m => m.key);
  const expiresAt = Number(expiresDays) > 0
    ? new Date(Date.now() + Number(expiresDays) * 86400000).toISOString()
    : null;
  const actor = String(ctx?.profile?.displayName || ctx?.profile?.username || 'admin');

  if (ctx?.isDemoMode || !ctx?.supabase || storageMode === 'local') {
    const store = readDemoStore();
    const row = {
      id: `tok-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label: cleanLabel,
      token_prefix: tokenPrefix,
      token_hash: tokenHash,
      allowed_modules: modules,
      is_active: true,
      expires_at: expiresAt,
      last_used_at: null,
      revoked_at: null,
      revoked_by: null,
      created_at: new Date().toISOString(),
      created_by: actor
    };
    store.tokens = [row, ...(store.tokens || [])];
    writeDemoStore(store);
    return { tokenRow: { ...row, token_hash: undefined }, plaintextToken: plaintext };
  }

  const { data, error } = await ctx.supabase
    .from('agent_tokens')
    .insert({
      label: cleanLabel,
      token_prefix: tokenPrefix,
      token_hash: tokenHash,
      allowed_modules: modules,
      is_active: true,
      expires_at: expiresAt,
      created_by: actor
    })
    .select('id,label,token_prefix,allowed_modules,is_active,expires_at,last_used_at,revoked_at,revoked_by,created_at,created_by')
    .single();
  if (error) throw error;
  return { tokenRow: data, plaintextToken: plaintext };
}

export async function revokeAgentToken(ctx = {}, tokenId = '', storageMode = 'supabase') {
  const actor = String(ctx?.profile?.displayName || ctx?.profile?.username || 'admin');
  const nowIso = new Date().toISOString();
  if (ctx?.isDemoMode || !ctx?.supabase || storageMode === 'local') {
    const store = readDemoStore();
    store.tokens = (store.tokens || []).map(t => t.id === tokenId
      ? { ...t, is_active: false, revoked_at: nowIso, revoked_by: actor }
      : t);
    writeDemoStore(store);
    return { ok: true };
  }
  const { error } = await ctx.supabase
    .from('agent_tokens')
    .update({ is_active: false, revoked_at: nowIso, revoked_by: actor })
    .eq('id', tokenId);
  if (error) throw error;
  return { ok: true };
}
