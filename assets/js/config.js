// Isi dari Supabase Dashboard → Project Settings → API Keys.
// Gunakan Project URL dan Publishable/Anon key untuk browser.
// Jangan pernah menaruh Secret key / service_role key di file ini.
export const SUPABASE_URL = 'https://osjikdsebniwnzancsjl.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_JL1o4nFRe3qpsG3h6060Aw_hGT8j2Wu';

// ReHolz Supabase (Hanya READ-ONLY: karyawan, absensi, pengajuan_cuti, settings)
export const REHOLZ_SUPABASE_URL = 'https://qfnlnaaamgbdfpapalvc.supabase.co';
export const REHOLZ_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFmbmxuYWFhbWdiZGZwYXBhbHZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1NTA4NjQsImV4cCI6MjExMTEyNjg2NH0.Lv1G6JWnllMwKNoSeBXP9wToU_fkdt4Q-WKnOet0_Mc';

export const SUPABASE_CONFIGS = Object.freeze({
  workspace: Object.freeze({
    url: SUPABASE_URL,
    key: SUPABASE_PUBLISHABLE_KEY
  }),
  reholz: Object.freeze({
    url: REHOLZ_SUPABASE_URL,
    anonKey: REHOLZ_SUPABASE_ANON_KEY,
    readOnly: true
  })
});

export const MAX_CV_BYTES = Number.MAX_SAFE_INTEGER;
export const CV_BUCKET = 'candidate-files';
export const CV_PATH_PREFIX = 'candidate-cv';
export const TEMPLATE_URL = './templates/application-master.html';
export const DEFAULT_MASTER_REVISION = '20261120-mbm-exec-v5';
export const REHOLZ_TEMPLATE_URL = './templates/application-master-reholz.html';
export const REHOLZ_MASTER_REVISION = '20261120-reholz-exec-v3';

