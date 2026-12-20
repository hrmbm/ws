import { createClient } from '../vendor/supabase-js.esm.js?v=20261124-hrga-workspace-22';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js?v=20261124-hrga-workspace-22';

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

export function requireSupabase() {
  if (!supabase) throw new Error('Supabase configuration is missing.');
  return supabase;
}
