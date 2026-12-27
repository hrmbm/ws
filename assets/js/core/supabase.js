import { createClient } from '../../vendor/supabase-js.esm.js?v=20261124-hrga-workspace-22';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  REHOLZ_SUPABASE_URL,
  REHOLZ_SUPABASE_ANON_KEY
} from './config.js?v=20261124-hrga-workspace-22';

const configured = SUPABASE_URL.startsWith('https://') &&
  !SUPABASE_URL.includes('YOUR-PROJECT') &&
  SUPABASE_PUBLISHABLE_KEY.length > 30 &&
  !SUPABASE_PUBLISHABLE_KEY.includes('YOUR_SUPABASE');

export const supabase = configured
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;
export const isConfigured = configured;

export const isReholzConfigured = Boolean(
  REHOLZ_SUPABASE_URL?.startsWith('https://') &&
  String(REHOLZ_SUPABASE_ANON_KEY || '').length > 30
);

let _publicSupabaseClient = null;
export function createPublicSupabaseClient() {
  if (!configured) return null;
  if (_publicSupabaseClient) return _publicSupabaseClient;
  _publicSupabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'hrga-public-anon-client'
    }
  });
  return _publicSupabaseClient;
}

const REHOLZ_BLOCKED_TABLE_METHODS = new Set(['insert', 'update', 'upsert', 'delete']);
const REHOLZ_ALLOWED_TABLES = new Set(['karyawan', 'absensi', 'pengajuan_cuti', 'settings']);
export const REHOLZ_ALLOWED_RPCS = new Set([
  'login_pin',
  'logout',
  'hr_get_employee_directory',
  'hr_get_attendance_monitoring',
  'hr_get_attendance_delta_cells',
  'hr_get_leave_list_v2',
  'hr_get_pending_approval_tracking',
  'hr_get_working_calendar',
  'hr_attendance_recap',
  'hr_monthly_report'
]);

function wrapReadOnlyQueryBuilder(builder) {
  return new Proxy(builder, {
    get(target, prop, receiver) {
      if (REHOLZ_BLOCKED_TABLE_METHODS.has(String(prop))) {
        return () => {
          throw new Error(`ReHolz database bersifat READ-ONLY (metode "${String(prop)}" dilarang).`);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      if (typeof val === 'function') {
        return (...args) => {
          const next = val.apply(target, args);
          if (next && typeof next === 'object' && typeof next.then !== 'function' && typeof next.select === 'function') {
            return wrapReadOnlyQueryBuilder(next);
          }
          return next;
        };
      }
      return val;
    }
  });
}

let _reholzClient = null;
export function getReholzClient() {
  if (!isReholzConfigured) return null;
  if (_reholzClient) return _reholzClient;
  const rawClient = createClient(REHOLZ_SUPABASE_URL, REHOLZ_SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'hrga-reholz-readonly-client'
    }
  });
  _reholzClient = {
    auth: {
      getSession: (...args) => rawClient.auth.getSession(...args),
      getUser: (...args) => rawClient.auth.getUser(...args),
      signInWithPassword: (...args) => rawClient.auth.signInWithPassword(...args),
      signOut: (...args) => rawClient.auth.signOut(...args),
      refreshSession: (...args) => rawClient.auth.refreshSession(...args),
      onAuthStateChange: (...args) => rawClient.auth.onAuthStateChange(...args)
    },
    from(table) {
      const clean = String(table || '').trim();
      if (!REHOLZ_ALLOWED_TABLES.has(clean)) {
        throw new Error(`Akses tabel ReHolz dibatasi hanya baca untuk tabel yang diizinkan (${clean}).`);
      }
      return wrapReadOnlyQueryBuilder(rawClient.from(clean));
    },
    rpc(fnName, params = {}) {
      const clean = String(fnName || '').trim();
      if (!REHOLZ_ALLOWED_RPCS.has(clean)) {
        throw new Error(`ReHolz database bersifat READ-ONLY (RPC "${clean}" dilarang).`);
      }
      return rawClient.rpc(clean, params);
    }
  };
  return _reholzClient;
}

export async function callReholzReadRpc(fnName, params = {}, { timeoutMs = 12000 } = {}) {
  const clean = String(fnName || '').trim();
  if (!REHOLZ_ALLOWED_RPCS.has(clean)) {
    throw new Error(`ReHolz database bersifat READ-ONLY (RPC "${clean}" dilarang).`);
  }
  const client = getReholzClient();
  if (!client) {
    return { data: null, error: { message: 'Konfigurasi Reholz tidak tersedia.' } };
  }
  const ms = Number(timeoutMs);
  if (!Number.isFinite(ms) || ms <= 0) {
    try {
      return await client.rpc(clean, params);
    } catch (err) {
      return { data: null, error: { message: err?.message || 'Gagal membaca data Reholz.', isNetworkError: true } };
    }
  }
  let timer = null;
  try {
    const rpcPromise = Promise.resolve(client.rpc(clean, params)).catch(err => ({
      data: null,
      error: { message: err?.message || 'Gagal membaca data Reholz.', isNetworkError: true }
    }));
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => {
        resolve({ data: null, error: { message: 'Koneksi ke Reholz melebihi batas waktu.', isTimeout: true } });
      }, ms);
    });
    return await Promise.race([rpcPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function requireSupabase() {
  if (!supabase) throw new Error('Supabase configuration is missing.');
  return supabase;
}

