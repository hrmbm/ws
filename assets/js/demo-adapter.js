// Shared Demo Mode storage and detection adapter

export const DEMO_KEYS = {
  contractHistory: 'hrga_contract_history_demo_v1',
  pkwtTypes: 'hrga_demo_pkwt_types_v1',
  recruitmentSettings: 'hrga_demo_recruitment_v1',
  stage1Leads: 'hrga_demo_stage1_leads_v1',
  dismissedStage1: 'hrga_demo_dismissed_stage1_v1',
  dismissedInvited: 'hrga_dismissed_invited_v1',
  userMenuPermissions: 'hrga_demo_user_menu_perms_v1',
  userPaScopes: 'hrga_demo_user_pa_scopes_v1',
  portalUsers: 'hrga_demo_portal_users_v1',
  assistanceRecords: 'hrga_demo_employee_assistance_v1',
  opsState: 'hrga_demo_ops_v3'
};

export const DEMO_STAGE1_SEED_IDS = new Set([
  'lead-demo-1', 'lead-demo-2', 'lead-demo-3', 'lead-demo-4',
  'lead-demo-5', 'lead-demo-6', 'lead-demo-7', 'lead-demo-8'
]);

export function detectDemoMode(search = typeof location !== 'undefined' ? location.search : '') {
  try {
    const q = new URLSearchParams(search);
    return q.get('demo') === '1' || q.get('autostart') === '1';
  } catch {
    return false;
  }
}

export function readDemoJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

export function writeDemoJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function patchDemoJson(key, patch = {}) {
  const prev = readDemoJson(key, {});
  const next = { ...(prev && typeof prev === 'object' ? prev : {}), ...(patch && typeof patch === 'object' ? patch : {}) };
  writeDemoJson(key, next);
  return next;
}
