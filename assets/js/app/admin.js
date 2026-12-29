import { supabase, isConfigured } from '../core/supabase.js?v=20261124-hrga-workspace-22';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../core/config.js?v=20261124-hrga-workspace-22';
import { $, $$, esc, idDate, formatAppError, fetchPortalSettingCached, invalidatePortalSettingsCache, savePortalSettingsBatch, renderChunkedRows } from '../core/common.js?v=20261124-hrga-workspace-22';
import { DEMO_KEYS, DEMO_STAGE1_SEED_IDS, detectDemoMode, readDemoJson } from '../core/demo-adapter.js?v=20261124-hrga-workspace-22';
import { createRealtimeInvalidator } from '../core/realtime.js?v=20261124-hrga-workspace-22';
import {
  readDeltaCursorSync,
  writeDeltaCursorSync,
  advanceDeltaCursorSync,
  fetchWorkspaceDeltas,
  applyRowDeltasToList,
  groupChangesByTable
} from '../core/delta-sync.js?v=20261124-hrga-workspace-22';
import {
  cacheGet,
  cacheSet,
  cacheDelete,
  cacheGetMany,
  cacheSetMany,
  cacheDeleteMany,
  clearAllWorkspaceCache,
  OPS_WATERMARK_DOMAINS,
  computeDomainWatermarkSig
} from '../core/data-store.js?v=20261124-hrga-workspace-22';
import {
  buildFreshReloadUrl,
  resetAllBrowserCachesAndStorage,
  fetchServerAssetVersion,
  fetchStaticDeployVersion,
  hasBuildMismatch,
  performLoopSafeReload
} from '../core/cache.js?v=20261124-hrga-workspace-22';
import {
  normalizeInterviewDecision,
  normalizeLeadRecommendation,
  normalizeLoginIdentifier,
  validateLoginIdentifier,
  validatePin,
  deriveCandidateProgress,
  resolveLeadUnifiedStatus,
  buildInvitedCandidatesViewRows,
  aggregateCvScreeningBySource,
  buildUnifiedTrackingRows,
  resolveSharedDiscForApplicant,
  resolveSharedInterviewsForApplicant,
  normalizeCompanyEntity,
  isEmployeeActive,
  formatDmyDash,
  isRootAdminAccount,
  maskPin,
  buildTrackingExportRows,
  buildConclusionExportRows,
  matchTransferredToOsCandidates,
  buildWorkspaceIndexes,
  getMemoizedDiscResult,
  paginateRows,
  getLocalTodayIso,
  getLocalCurrentMonthKey,
  formatMonthPeriodOptionLabel,
  collectAvailableMonthKeys,
  normalizeUserMenuPermissions,
  resolveAllowedViewsForProfile,
  isViewAllowedForProfile,
  normalizeUserPaScopes,
  getStoredPaScopeForUser,
  resolvePaScopeForProfile
} from './workspace-logic.js?v=20261124-hrga-workspace-22';
// Heavy modal builders are lazy-loaded via loadAdminModalsModule() when a modal opens.
function bindSafeModalClose(modal, onClose, { closeOnBackdrop = false } = {}) {
  let pointerStartedOnBackdrop = false;
  modal.addEventListener('pointerdown', event => {
    pointerStartedOnBackdrop = event.target === modal;
  });
  modal.addEventListener('click', event => {
    if (!closeOnBackdrop) return;
    const hasSelection = Boolean(window.getSelection?.()?.toString());
    if (pointerStartedOnBackdrop && event.target === modal && !hasSelection) {
      onClose();
    }
    pointerStartedOnBackdrop = false;
  });
  const keyHandler = event => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
      onClose();
    }
  };
  document.addEventListener('keydown', keyHandler);
  return keyHandler;
}
import {
  DEFAULT_CONTRACT_SETTINGS,
  DEMO_PKWT_TYPE_SETTINGS_KEY,
  buildContractWorkspaceQueue,
  buildDashboardAttentionItems,
  normalizeContractWorkflowRecord,
  normalizePkwtType,
  parseNumericCurrency,
  resolveStoredPkwtType
} from '../features/contracts/contract-logic.js?v=20261124-hrga-workspace-22';
import {
  APPLY_INFO_SOURCES,
  DEFAULT_VACANCIES,
  DEFAULT_RECRUITMENT_SCORING_CONFIG,
  normalizeVacancy,
  normalizeVacancyList,
  normalizeRecruitmentScoringConfig,
  extractActivePositionNames,
  extractAllPositionNames,
  normalizeDistrictToken
} from '../features/recruitment/vacancy-logic.js?v=20261124-hrga-workspace-22';
import {
  DEFAULT_APPLY_SCHEMA,
  DEFAULT_STAGE2_SCHEMA,
  normalizeApplySchema,
  normalizeStage2Schema
} from '../portals/form-schema.js?v=20261124-hrga-workspace-22';
// ops-seed-data.js, stationery-logic.js, driver-logic.js, and lead-map-logic.js
// are dynamically imported on demand so Login & Dashboard boot stays minimal.
const FALLBACK_PERMANENT_MAP_PINS = [
  { id: 'office-pasuruan', name: 'Kantor Pasuruan', lat: -7.622228, lng: 112.709341, active: true },
  { id: 'office-surabaya', name: 'Kantor Surabaya', lat: -7.295438, lng: 112.706691, active: true }
];

const CONTRACT_SETTINGS_STORAGE_KEY = 'hrga_contract_settings_v1';

function readSavedContractSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CONTRACT_SETTINGS_STORAGE_KEY) || 'null');
    return parsed && typeof parsed === 'object'
      ? { ...DEFAULT_CONTRACT_SETTINGS, ...parsed }
      : { ...DEFAULT_CONTRACT_SETTINGS };
  } catch {
    return { ...DEFAULT_CONTRACT_SETTINGS };
  }
}

function writeSavedContractSettings(settings = {}) {
  try {
    const current = readSavedContractSettings();
    localStorage.setItem(CONTRACT_SETTINGS_STORAGE_KEY, JSON.stringify({
      ...current,
      companyId: settings.companyId ?? current.companyId,
      prevUmkYear: Number(settings.prevUmkYear) || current.prevUmkYear,
      prevUmkAmount: parseNumericCurrency(settings.prevUmkAmount ?? current.prevUmkAmount),
      currUmkYear: Number(settings.currUmkYear) || current.currUmkYear,
      currUmkAmount: parseNumericCurrency(settings.currUmkAmount ?? current.currUmkAmount),
      governorDecreeNo: settings.governorDecreeNo ?? current.governorDecreeNo,
      overtimeWeekdayRate: parseNumericCurrency(settings.overtimeWeekdayRate ?? current.overtimeWeekdayRate),
      overtimeHolidayRate: parseNumericCurrency(settings.overtimeHolidayRate ?? current.overtimeHolidayRate),
      paydayDay: Number(settings.paydayDay) || current.paydayDay,
      signingCity: settings.signingCity ?? current.signingCity,
      hrName: settings.hrName ?? current.hrName,
      hrSignatureTitle: settings.hrSignatureTitle ?? current.hrSignatureTitle,
      lastDocSequence: Number(settings.lastDocSequence ?? current.lastDocSequence) || 0
    }));
  } catch {}
}

const _lazyModPromises = new Map();
const memoizeImport = (specifier, onLoad) => () => {
  if (!_lazyModPromises.has(specifier)) {
    const p = import(specifier)
      .then(mod => (typeof onLoad === 'function' ? onLoad(mod) : mod))
      .catch(err => {
        _lazyModPromises.delete(specifier);
        throw err;
      });
    _lazyModPromises.set(specifier, p);
  }
  return _lazyModPromises.get(specifier);
};

const loadAdminModalsModule = memoizeImport('./admin-modals.js?v=20261124-hrga-workspace-22');
const loadOpsSeedDataModule = memoizeImport('../features/attendance/ops-seed-data.js?v=20261124-hrga-workspace-22');
const loadStationeryLogicModule = memoizeImport('../features/stationery/stationery-logic.js?v=20261124-hrga-workspace-22');
const loadDriverLogicModule = memoizeImport('../features/fleet/driver-logic.js?v=20261124-hrga-workspace-22');

let leadMapModRef = null;
const loadLeadMapModule = memoizeImport('../features/recruitment/lead-map-logic.js?v=20261124-hrga-workspace-22', mod => {
  leadMapModRef = mod;
  return mod;
});

const loadPrintModule = memoizeImport('../core/print.js?v=20261124-hrga-workspace-22');
const loadTrackingXlsxClientModule = memoizeImport('../features/recruitment/tracking-xlsx-client.js?v=20261124-hrga-workspace-22');
const loadApplicantModule = memoizeImport('../portals/applicant.js?v=20261124-hrga-workspace-22');
const loadContractModalModule = memoizeImport('../features/contracts/contract-modal.js?v=20261124-hrga-workspace-22');

let opsViewsModuleRef = null;
const loadOpsViewsModule = memoizeImport('./ops-views.js?v=20261124-hrga-workspace-22', mod => {
  opsViewsModuleRef = mod;
  return mod;
});

const loadOpsAssistanceModule = memoizeImport('../views/ops/ops-assistance-views.js?v=20261124-hrga-workspace-22');
const loadAdminContractsModule = memoizeImport('../views/admin/admin-contracts.js?v=20261124-hrga-workspace-22');
const loadAdminContractSettingsModule = memoizeImport('../views/admin/admin-contract-settings.js?v=20261124-hrga-workspace-22');
const loadAdminSystemImportModule = memoizeImport('../views/admin/admin-system-import.js?v=20261124-hrga-workspace-22');
const loadAdminRecruitmentSettingsModule = memoizeImport('../views/admin/admin-recruitment-settings.js?v=20261124-hrga-workspace-22');

let adminPrintModRef = null;
const loadAdminPrintModule = memoizeImport('../views/admin/admin-print.js?v=20261124-hrga-workspace-22', mod => {
  adminPrintModRef = mod;
  return mod;
});

const loadAdminUsersModule = memoizeImport('../views/admin/admin-users.js?v=20261124-hrga-workspace-22');

let adminRecruitStagesRef = null;
const loadAdminRecruitStagesModule = memoizeImport('../views/admin/admin-recruit-stages.js?v=20261124-hrga-workspace-22', mod => {
  adminRecruitStagesRef = mod;
  return mod;
});

const loadAdminEmployeesModule = memoizeImport('../views/admin/admin-employees.js?v=20261124-hrga-workspace-22');
const loadHrmsSyncLogicModule = memoizeImport('../features/attendance/hrms-sync-logic.js?v=20261124-hrga-workspace-22');
const loadActivityLogModule = memoizeImport('../core/activity-log.js?v=20261124-hrga-workspace-22');
function logWorkspaceActivity(opts = {}, actorOverride = null) {
  const ctxArg = actorOverride || { isDemoMode, supabase, profile: currentAdminProfile };
  loadActivityLogModule().then(mod => mod.recordWorkspaceActivity(ctxArg, opts)).catch(() => {});
}

let hrmsConnectorConfig = null;
async function loadHrmsConnectorConfig(force = false) {
  const mod = await loadHrmsSyncLogicModule();
  if (!force && hrmsConnectorConfig) return hrmsConnectorConfig;
  if (isDemoMode || !supabase) {
    try {
      const raw = JSON.parse(localStorage.getItem(mod.DEMO_HRMS_CONNECTOR_KEY) || 'null');
      hrmsConnectorConfig = mod.normalizeHrmsConnectorConfig(raw || {});
    } catch {
      hrmsConnectorConfig = mod.normalizeHrmsConnectorConfig({});
    }
    return hrmsConnectorConfig;
  }
  try {
    const { data, error } = await fetchPortalSettingCached(supabase, mod.HRMS_CONNECTOR_SETTINGS_KEY, { ttlMs: 120000 });
    if (!error && data?.value && typeof data.value === 'object') {
      hrmsConnectorConfig = mod.normalizeHrmsConnectorConfig(data.value);
      return hrmsConnectorConfig;
    }
  } catch {}
  try {
    const raw = JSON.parse(localStorage.getItem(mod.DEMO_HRMS_CONNECTOR_KEY) || 'null');
    hrmsConnectorConfig = mod.normalizeHrmsConnectorConfig(raw || {});
  } catch {
    hrmsConnectorConfig = mod.normalizeHrmsConnectorConfig({});
  }
  return hrmsConnectorConfig;
}

async function saveHrmsConnectorConfig(nextConfig = {}) {
  const mod = await loadHrmsSyncLogicModule();
  const norm = mod.normalizeHrmsConnectorConfig({
    ...(nextConfig || {}),
    updatedAt: new Date().toISOString()
  });
  hrmsConnectorConfig = norm;
  try {
    localStorage.setItem(mod.DEMO_HRMS_CONNECTOR_KEY, JSON.stringify(norm));
    if (norm.webAppUrl) localStorage.setItem('hrga_hrms_webapp_url_v1', norm.webAppUrl);
  } catch {}
  if (!isDemoMode && supabase) {
    const { error } = await savePortalSettingsBatch(supabase, [
      { key: mod.HRMS_CONNECTOR_SETTINGS_KEY, value: norm }
    ]);
    if (error) throw error;
  }
  return norm;
}

async function getPortalUsersForOps() {
  if (Array.isArray(portalUsers) && portalUsers.length) return portalUsers;
  if (isDemoMode || !supabase) return readLocalDemoUsers();
  const res = await Promise.resolve(supabase.rpc('list_portal_users'));
  if (!res?.error && Array.isArray(res?.data)) {
    portalUsers = res.data;
    return res.data;
  }
  return [];
}

let xlsxLibPromise = null;
const loadXlsxLib = () => (xlsxLibPromise ??= (() => {
  const isStaticPagesHost = typeof location !== 'undefined' && /\.github\.io$/i.test(location.hostname || '');
  const cdnLoad = () => import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
  if (isStaticPagesHost) return cdnLoad();
  const localHref = new URL('./vendor/xlsx.mjs', document.baseURI).href;
  return import(localHref)
    .then(m => (m.read ? m : m.default || m))
    .catch(() => cdnLoad());
})());

let idlePreloadStarted = false;
let idleOpsPrewarmStarted = false;
function hasLocalOpsWarmFlag() {
  try { return localStorage.getItem('hrga_ops_warm_v1') === '1'; } catch { return false; }
}
function scheduleIdleOpsPrewarm() {
  if (idleOpsPrewarmStarted || !currentAdminProfile) return;
  idleOpsPrewarmStarted = true;
  const run = () => {
    if (!currentAdminProfile) return;
    void loadHrmsConnectorConfig().catch(() => {});
    void loadOpsViewsModule().then(mod => {
      const ctx = buildOpsCtx(activeNavSeq);
      if (!isDemoMode && supabase) {
        void mod?.reconcileOpsWithWatermarks?.(ctx).catch(() => {});
      }
      void mod?.preloadOpsState?.(ctx, { domain: 'settings' }).catch(() => {});
    }).catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2200 });
  } else {
    setTimeout(run, 850);
  }
}
function scheduleIdleModulePreload() {
  if (idlePreloadStarted) return;
  idlePreloadStarted = true;
  const warm = () => {
    void loadAdminModalsModule().catch(() => {});
    scheduleIdleOpsPrewarm();
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warm, { timeout: 3000 });
  } else {
    setTimeout(warm, 1400);
  }
}

const loginView = $('#login-view');
const shell = $('#admin-shell');
const content = $('#admin-content');
const sidebarEl = $('#workspace-sidebar');
const sidebarBackdrop = $('#sidebar-backdrop');

let applicants = [];
let stage1Leads = [];
let employees = [];
let interviews = [];
let invitedCandidates = [];
let dismissedInvitedKeys = [];
let cvScreenings = [];
let portalUsers = [];
let contractSettings = readSavedContractSettings();
let contractHistory = [];
let contractWorkflowMap = new Map();
let contractPkwtTypes = {};
let contractWorkspaceLoaded = false;
let contractTablesMissing = false;
let interviewsTableMissing = false;
let invitedTableMissing = false;
let cvScreeningsTableMissing = false;
let lastDataFetchedAt = 0;
let dataRevision = 0;
let recruitConfigRevision = 0;
let lastSavedSliceSigs = {};
let loadedSlices = new Set();
let applicantsHydrationLevel = 'none';
let stage1HydrationLevel = 'none';
let lastWatermarks = null;
let dashboardBundleSnapshot = null;
let dashboardBundleFetchedAt = 0;
let inflightRefreshPromise = null;
let bgRevalidatePromise = null;

const INITIAL_PERIOD_MONTH = getLocalCurrentMonthKey();
let activeView = 'dashboard';
let adminDisplayName = 'HR Admin';
let currentUserId = null;
let currentAdminProfile = {
  userId: null,
  username: '',
  employeeNik: '',
  displayName: 'HR Admin',
  role: 'Superadmin',
  isRootAdmin: false
};
let stage2PositionsCache = [];

const DATA_CACHE_TTL_MS = 5 * 60 * 1000;
const SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1000;
const SIDEBAR_STATE_KEY = 'hrga_sidebar_collapse_v1';
const SESSION_PROFILE_KEY = 'hrga_session_profile_v1';
const PRINTED_CONTRACTS_KEY = 'hrga_printed_contracts_v1';
const DEMO_CONTRACT_HISTORY_KEY = DEMO_KEYS.contractHistory;
const DEMO_RECRUITMENT_SETTINGS_KEY = DEMO_KEYS.recruitmentSettings;
const DEMO_DISMISSED_INVITED_KEY = DEMO_KEYS.dismissedInvited;
const USER_MENU_PERMISSIONS_KEY = 'user_menu_permissions_v1';
const DEMO_USER_MENU_PERMISSIONS_KEY = DEMO_KEYS.userMenuPermissions;
const USER_PA_SCOPES_KEY = 'user_pa_scopes_v1';
const DEMO_USER_PA_SCOPES_KEY = DEMO_KEYS.userPaScopes;
const DEMO_PORTAL_USERS_KEY = DEMO_KEYS.portalUsers;
const ROOT_ADMIN_VIEWS = new Set(['userManagement']);
let userMenuPermissions = {};
let userMenuPermissionsLoaded = false;
let userPaScopes = {};
let userPaScopesLoaded = false;
let employeeSubTab = 'directory';
let lastEmployeeDelta = null;

function loadPrintedContractsMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(PRINTED_CONTRACTS_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      return new Map(Object.entries(raw));
    }
  } catch {}
  return new Map();
}

function savePrintedContractsMap() {
  try {
    localStorage.setItem(PRINTED_CONTRACTS_KEY, JSON.stringify(Object.fromEntries(printedContractsMap.entries())));
  } catch {}
}

let printedContractsMap = loadPrintedContractsMap();

const TITLES = {
  dashboard: 'Dashboard',
  invited: 'Invited',
  stage1: 'Lead Register',
  stage2: 'Candidate List',
  stage3: 'DISC Assessment',
  interview: 'Interview Pipeline',
  tracking: 'Tracking & Report',
  employees: 'Employee Directory',
  contracts: 'Contracts',
  print: 'Application Print',
  settings: 'Template & OCR Settings',
  recruitmentSettings: 'Recruitment Settings',
  opsSettings: 'Operations & Formulas',
  userManagement: 'User Management',
  contractSettings: 'Contract Settings',
  systemImport: 'Data Import',
  attendanceSuite: 'Attendance Suite',
  attendanceUpload: 'Attendance Upload Center',
  attendanceCalendar: 'Calendar Settings',
  attendanceStaffLeave: 'Annual Leave',
  attendanceStaffHoliday: 'Conditional Holiday Schedule',
  attendanceStaffManagement: 'Attendance Management',
  attendanceReport: 'Daily Attendance Conclusion',
  mealAllowanceReport: 'Meal Allowance Report',
  driverSalaryReport: 'Driver Cost Summary',
  driverChecksheetReport: "Driver's Time Checksheets",
  holidayDutyReport: 'Holiday Duty',
  performanceAppraisal: 'Performance Appraisal',
  employeeAssistance: 'Employee Asistance',
  paPortal: 'Portal /PA',
  stationeryInput: 'Stock Movement Input',
  stationeryStock: 'Report ATK',
  stationeryReports: 'Purchase Plan Suggestion',
  stationeryMaterials: 'Material Management',
  vehicleManagement: 'Vehicle Management',
  vehicleDatabase: 'Vehicle Database',
  vehicleExpenses: 'Vehicle Expenses',
  vehicleReports: 'Vehicle Reports'
};

const isDemoMode = detectDemoMode();

async function seedDemoWorkspaceData() {
  const storedLeads = readDemoJson(DEMO_KEYS.stage1Leads, []);
  const storedDismissed = readDemoJson(DEMO_DISMISSED_INVITED_KEY, []);
  dismissedInvitedKeys = (Array.isArray(storedDismissed) ? storedDismissed : []).map(k => String(k || '').trim()).filter(Boolean);

  const rawDismissedStage1 = readDemoJson(DEMO_KEYS.dismissedStage1, []);
  const dismissedDemoStage1Ids = (Array.isArray(rawDismissedStage1) ? rawDismissedStage1 : []).map(id => String(id || '').trim()).filter(Boolean);

  const { buildRecruitDemoWorkspaceSeed } = await loadOpsSeedDataModule();
  const seeded = buildRecruitDemoWorkspaceSeed({
    storedLeads: Array.isArray(storedLeads) ? storedLeads : [],
    dismissedDemoStage1Ids
  });
  stage1Leads = seeded.stage1Leads;
  invitedCandidates = [];
  applicants = seeded.applicants;
  employees = seeded.employees;
  interviews = seeded.interviews;
  contractSettings = readSavedContractSettings();
  const histRaw = readDemoJson(DEMO_CONTRACT_HISTORY_KEY, []);
  contractHistory = Array.isArray(histRaw) ? histRaw : [];
  contractPkwtTypes = readDemoJson(DEMO_PKWT_TYPE_SETTINGS_KEY, {});
  contractWorkflowMap = new Map();
  bumpDataRevision();
  lastDataFetchedAt = Date.now();
}


function say(message, isError = false) {
  let element = $('#admin-toast');
  if (!element) {
    element = document.createElement('div');
    element.id = 'admin-toast';
    element.className = 'admin-toast';
    document.body.append(element);
  }
  element.textContent = message;
  element.classList.toggle('is-error', Boolean(isError));
  element.classList.remove('hidden');
  clearTimeout(element._hideTimer);
  element._hideTimer = setTimeout(() => element.classList.add('hidden'), isError ? 5200 : 3600);
}

const WORKSPACE_SLICE_KEYS = {
  meta: 'ws_v2_meta',
  applicants: 'ws_v2_applicants',
  employees: 'ws_v2_employees',
  stage1: 'ws_v2_stage1',
  interviews: 'ws_v2_interviews',
  invited: 'ws_v2_invited',
  screenings: 'ws_v2_screenings'
};

const WORKSPACE_CACHE_SCHEMA_REV = '20261224-hrga-phase62-v1';

const ALL_RECRUIT_SLICES = ['applicants', 'employees', 'stage1', 'interviews', 'invited', 'screenings', 'dismissed'];

function getRequiredSlicesForView(view = 'dashboard') {
  const v = String(view || 'dashboard');
  if (v === 'employees') return ['employees'];
  if (v === 'stage1') return ['stage1', 'invited', 'applicants', 'interviews', 'employees'];
  if (v === 'invited') return ['invited', 'screenings', 'stage1', 'applicants'];
  if (v === 'stage2') return ['applicants', 'employees', 'interviews', 'invited', 'stage1'];
  if (v === 'stage3') return ['applicants', 'employees', 'interviews', 'stage1', 'invited'];
  if (v === 'interview') return ['interviews', 'applicants', 'stage1', 'employees'];
  if (v === 'tracking') return ['applicants', 'stage1', 'interviews', 'employees', 'invited', 'screenings'];
  if (v === 'contracts' || v === 'contractSettings') return ['employees', 'interviews', 'applicants'];
  if (v === 'print') return ['applicants', 'employees', 'interviews', 'stage1', 'invited'];
  if (v === 'systemImport') return [...ALL_RECRUIT_SLICES];
  if (v === 'attendanceStaffManagement' || v === 'attendanceReport' || v === 'mealAllowanceReport' || v === 'holidayDutyReport') {
    return [];
  }
  if (v === 'driverSalaryReport' || v === 'driverChecksheetReport') {
    return ['employees'];
  }
  if (v === 'employeeAssistance') {
    return [];
  }
  if (v === 'performanceAppraisal') {
    return ['employees'];
  }
  if (v === 'vehicleReports' || v === 'vehicleDatabase' || v === 'vehicleExpenses' || v === 'vehicleManagement' || v === 'attendanceSuite' || v === 'paPortal') {
    return [];
  }
  if (v.startsWith('attendance') || v.startsWith('stationery') || v === 'opsSettings') {
    return ['employees'];
  }
  if (v === 'dashboard') {
    return ['employees', 'applicants', 'stage1', 'interviews', 'invited'];
  }
  return [];
}

function getSliceHydrationNeedsForView(view = 'dashboard') {
  return {
    includeAnswers: view === 'stage3' || view === 'systemImport',
    includeFullForm: view === 'stage2' || view === 'systemImport',
    includeStage1Details: view === 'stage1' || view === 'systemImport'
  };
}

function computeListSignature(list, mode = 'default') {
  if (!Array.isArray(list) || !list.length) return '0';
  let h = 2166136261;
  if (mode === 'screenings') {
    let sum = 0;
    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      const cnt = Number(row?.screening_count || 0);
      sum += cnt;
      const s = `${row?.id || i}:${row?.updated_at || row?.created_at || ''}:${row?.screening_date || ''}:${cnt}:${row?.source || ''}:${row?.position || ''}`;
      for (let j = 0; j < s.length; j += 1) {
        h ^= s.charCodeAt(j);
        h = Math.imul(h, 16777619);
      }
    }
    return `${list.length}:${sum}:${(h >>> 0).toString(36)}`;
  }
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const discCount = Array.isArray(item?.disc_submissions)
      ? item.disc_submissions.length
      : (item?.disc_submissions ? 1 : 0);
    const discStamp = Array.isArray(item?.disc_submissions)
      ? (item.disc_submissions[0]?.completed_at || item.disc_submissions[0]?.id || '')
      : (item?.disc_submissions?.completed_at || item?.disc_submissions?.id || '');
    const empCount = Array.isArray(item?.employees) ? item.employees.length : (item?.employees ? 1 : 0);
    const s = `${item?.id || i}:${item?.updated_at || item?.created_at || ''}:${item?.stage || item?.status || ''}:${item?.position || item?.applied_position || ''}:${item?.recommendation || ''}:${item?.interview_stage || ''}:${item?.interview_date || ''}:${item?.decision || ''}:${item?.work_start_date || ''}:${item?.invite_date || ''}:${item?.join_date || ''}:${discCount}:${discStamp}:${empCount}`;
    for (let j = 0; j < s.length; j += 1) {
      h ^= s.charCodeAt(j);
      h = Math.imul(h, 16777619);
    }
  }
  return `${list.length}:${(h >>> 0).toString(36)}`;
}

function getSliceStateMap() {
  const metaValue = {
    schemaRev: WORKSPACE_CACHE_SCHEMA_REV,
    loadedSlices: [...loadedSlices],
    applicantsHydrationLevel,
    stage1HydrationLevel,
    watermarks: lastWatermarks,
    deltaSeq: readDeltaCursorSync(),
    dashboardBundleSnapshot,
    dashboardBundleFetchedAt,
    dismissedInvitedKeys,
    interviewsTableMissing,
    invitedTableMissing,
    cvScreeningsTableMissing
  };
  const metaSig = [
    WORKSPACE_CACHE_SCHEMA_REV,
    applicantsHydrationLevel,
    stage1HydrationLevel,
    [...loadedSlices].sort().join(','),
    dismissedInvitedKeys.length,
    dismissedInvitedKeys[0] || '',
    interviewsTableMissing ? 1 : 0,
    invitedTableMissing ? 1 : 0,
    cvScreeningsTableMissing ? 1 : 0
  ].join(':');
  return {
    meta: { value: metaValue, sig: metaSig },
    applicants: { value: applicants, sig: computeListSignature(applicants) },
    employees: { value: employees, sig: computeListSignature(employees) },
    stage1: { value: stage1Leads, sig: computeListSignature(stage1Leads) },
    interviews: { value: interviews, sig: computeListSignature(interviews) },
    invited: { value: invitedCandidates, sig: computeListSignature(invitedCandidates) },
    screenings: { value: cvScreenings, sig: computeListSignature(cvScreenings, 'screenings') }
  };
}

function bumpDataRevision() {
  dataRevision += 1;
  workspaceIndexesCache = null;
  invitedRowsMemo = null;
  trackingRowsMemo = null;
}

async function syncWorkspaceSliceCache(targetSlices = null) {
  const stateMap = getSliceStateMap();
  const names = Array.isArray(targetSlices) && targetSlices.length
    ? targetSlices
    : Object.keys(WORKSPACE_SLICE_KEYS);
  const dirtyEntries = [];
  for (const name of names) {
    const key = WORKSPACE_SLICE_KEYS[name];
    const entry = stateMap[name];
    if (!key || !entry) continue;
    if (lastSavedSliceSigs[name] === entry.sig) continue;
    dirtyEntries.push({ key, value: entry.value, name, sig: entry.sig });
  }
  if (!dirtyEntries.length) return false;
  const ok = await cacheSetMany(dirtyEntries.map(({ key, value }) => ({ key, value }))).catch(() => false);
  if (ok) {
    for (const item of dirtyEntries) {
      lastSavedSliceSigs[item.name] = item.sig;
    }
  }
  return ok;
}

const sliceFetchEpoch = new Map();
let dashboardBundleEpoch = 0;
let dashboardBundleInflight = null;

function bumpSliceFetchEpoch(sliceNames = []) {
  const list = Array.isArray(sliceNames) && sliceNames.length ? sliceNames : ALL_RECRUIT_SLICES;
  for (const name of list) {
    sliceFetchEpoch.set(name, (sliceFetchEpoch.get(name) || 0) + 1);
  }
}

function invalidateWorkspaceSlices(sliceNames = [], { invalidateContractWorkspace = false } = {}) {
  const targets = Array.isArray(sliceNames) && sliceNames.length ? sliceNames : [];
  if (!targets.length) return Promise.resolve(false);
  bumpSliceFetchEpoch(targets);
  const deleteKeys = [WORKSPACE_SLICE_KEYS.meta];
  for (const name of targets) {
    loadedSlices.delete(name);
    delete lastSavedSliceSigs[name];
    if (WORKSPACE_SLICE_KEYS[name]) {
      deleteKeys.push(WORKSPACE_SLICE_KEYS[name]);
    }
    if (name === 'applicants') {
      applicantsHydrationLevel = 'none';
    } else if (name === 'stage1') {
      stage1HydrationLevel = 'none';
    }
  }
  lastDataFetchedAt = 0;
  lastWatermarks = null;
  dashboardBundleSnapshot = null;
  dashboardBundleFetchedAt = 0;
  dashboardBundleEpoch += 1;
  dashboardBundleInflight = null;
  bumpDataRevision();
  if (invalidateContractWorkspace) {
    contractWorkspaceLoaded = false;
  }
  return cacheDeleteMany(deleteKeys).catch(() => {});
}

function invalidateDataCache() {
  bumpSliceFetchEpoch(ALL_RECRUIT_SLICES);
  dashboardBundleEpoch += 1;
  dashboardBundleInflight = null;
  lastDataFetchedAt = 0;
  lastSavedSliceSigs = {};
  loadedSlices = new Set();
  applicantsHydrationLevel = 'none';
  stage1HydrationLevel = 'none';
  lastWatermarks = null;
  writeDeltaCursorSync(0);
  dashboardBundleSnapshot = null;
  dashboardBundleFetchedAt = 0;
  bumpDataRevision();
  contractWorkspaceLoaded = false;
  return cacheDeleteMany([...Object.values(WORKSPACE_SLICE_KEYS), 'workspace_snapshot']).catch(() => {});
}

function isMissingSchemaError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) ||
    msg.includes('does not exist') ||
    msg.includes('could not find the');
}


function fmtAge(applicant) {
  return applicant?.application_data?.umur ? `${esc(applicant.application_data.umur)} yrs` : '—';
}

function header(_title, _subtitle, actions = '') {
  return actions ? `<div class="page-intro"><div class="page-actions">${actions}</div></div>` : '';
}

function tableToolbar(placeholder = 'Search…', title = 'List', extraHtml = '') {
  return `<div class="panel-head"><h3>${esc(title)}</h3><div class="table-search">${extraHtml}<input id="table-search" type="search" placeholder="${esc(placeholder)}"></div></div>`;
}

function buildMonthPeriodSelectHtml(selectId, selectedMonth, availableMonths = [], ariaLabel = 'Filter periode bulan') {
  const normalizedSelected = String(selectedMonth || '').trim();
  const monthSet = new Set(Array.isArray(availableMonths) ? availableMonths : []);
  const curMonth = getLocalCurrentMonthKey();
  if (/^\d{4}-\d{2}$/.test(curMonth)) monthSet.add(curMonth);
  const sortedMonths = [...monthSet].sort((a, b) => b.localeCompare(a));
  const optionsHtml = [
    ...(normalizedSelected === 'custom'
      ? ['<option value="custom" selected>Rentang Kustom</option>']
      : []),
    ...sortedMonths.map(monthKey => `<option value="${esc(monthKey)}"${normalizedSelected === monthKey ? ' selected' : ''}>${esc(formatMonthPeriodOptionLabel(monthKey))}</option>`),
    `<option value="all"${normalizedSelected === 'all' ? ' selected' : ''}>All Periode</option>`
  ].join('');
  return `<select id="${esc(selectId)}" class="select period-month-select" aria-label="${esc(ariaLabel)}">${optionsHtml}</select>`;
}

function emptyRow(columns, message = 'No data available') {
  return `<tr><td colspan="${columns}" class="table-empty">${esc(message)}</td></tr>`;
}

let workspaceIndexesCache = null;
let invitedRowsMemo = null;
let trackingRowsMemo = null;

function getWorkspaceIndexes() {
  if (!workspaceIndexesCache) {
    workspaceIndexesCache = buildWorkspaceIndexes({
      applicants,
      employees,
      interviews,
      invitedCandidates,
      stage1Leads
    });
  }
  return workspaceIndexesCache;
}

function getMemoizedInvitedRows() {
  if (invitedRowsMemo && invitedRowsMemo.rev === dataRevision) {
    return invitedRowsMemo.rows;
  }
  const rows = buildInvitedCandidatesViewRows({
    manualInvites: invitedCandidates,
    applicants,
    stage1Leads,
    indexes: getWorkspaceIndexes(),
    dismissedKeys: dismissedInvitedKeys
  });
  invitedRowsMemo = { rev: dataRevision, rows };
  return rows;
}

function getMemoizedTrackingRows() {
  const revKey = `${dataRevision}|${recruitConfigRevision}`;
  if (trackingRowsMemo && trackingRowsMemo.rev === revKey) {
    return trackingRowsMemo.rows;
  }
  const activeVacancies = Array.isArray(recruitVacancies) && recruitVacancies.length
    ? recruitVacancies
    : DEFAULT_VACANCIES;
  const rows = buildUnifiedTrackingRows({
    applicants,
    stage1Leads,
    interviews,
    employees,
    invitedCandidates,
    indexes: getWorkspaceIndexes(),
    vacancies: activeVacancies,
    scoringConfig: recruitScoringConfig
  });
  trackingRowsMemo = { rev: revKey, rows };
  return rows;
}

function debounce(fn, delay = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function renderPaginationFooter(slotEl, paged, onPageChange) {
  if (!slotEl) return;
  if (!paged || paged.totalItems <= 0) {
    slotEl.innerHTML = '';
    return;
  }
  const sizeVal = paged.pageSize === 'all' ? 'all' : String(paged.pageSize);
  slotEl.innerHTML = `<div class="table-pagination">
    <div class="pagination-info">Showing ${paged.startIndex}–${paged.endIndex} of ${paged.totalItems}</div>
    <div class="pagination-controls">
      <label>Rows:
        <select class="select page-size-select" data-pg-size aria-label="Rows per page">
          <option value="25" ${sizeVal === '25' ? 'selected' : ''}>25</option>
          <option value="50" ${sizeVal === '50' ? 'selected' : ''}>50</option>
          <option value="100" ${sizeVal === '100' ? 'selected' : ''}>100</option>
          <option value="150" ${sizeVal === '150' ? 'selected' : ''}>150</option>
          <option value="all" ${sizeVal === 'all' ? 'selected' : ''}>All Rows</option>
        </select>
      </label>
      <button type="button" class="btn btn-sm btn-primary pagination-nav-btn" data-pg-prev ${paged.page <= 1 ? 'disabled' : ''}>&larr; Prev</button>
      <span class="pagination-page-label">Page ${paged.page} / ${paged.totalPages}</span>
      <button type="button" class="btn btn-sm btn-primary pagination-nav-btn" data-pg-next ${paged.page >= paged.totalPages ? 'disabled' : ''}>Next &rarr;</button>
    </div>
  </div>`;
  slotEl.querySelector('[data-pg-size]')?.addEventListener('change', e => {
    const val = e.target.value;
    onPageChange(1, val === 'all' ? 'all' : Number(val));
  });
  slotEl.querySelector('[data-pg-prev]')?.addEventListener('click', () => {
    if (paged.page > 1) onPageChange(paged.page - 1, paged.pageSize);
  });
  slotEl.querySelector('[data-pg-next]')?.addEventListener('click', () => {
    if (paged.page < paged.totalPages) onPageChange(paged.page + 1, paged.pageSize);
  });
}

function getEmployeeForApplicant(applicant) {
  const rel = Array.isArray(applicant?.employees) ? applicant.employees[0] : applicant?.employees;
  if (rel) return rel;
  return getWorkspaceIndexes().employeeByApplicantId.get(applicant?.id) || null;
}

function getDiscForApplicant(applicant) {
  return resolveSharedDiscForApplicant(applicant, applicants, getWorkspaceIndexes());
}

function getInterviewsForApplicant(applicantId, applicantObj = null) {
  const idx = getWorkspaceIndexes();
  const target = applicantObj || idx.applicantById.get(applicantId) || null;
  if (!target) return idx.interviewsByApplicantId.get(applicantId) || [];
  return resolveSharedInterviewsForApplicant(target, applicants, interviews, idx);
}

const APPLICATION_FIELD_LABELS = {
  nama: 'Full Name', nik: 'NIK', posisi: 'Applied Position', tempat_lahir: 'Birth Place', tanggal_lahir: 'Birth Date',
  gender: 'Gender', tinggi: 'Height (cm)', berat: 'Weight (kg)', gol_darah: 'Blood Type', agama: 'Religion',
  warga_negara: 'Nationality', telepon: 'WhatsApp / Phone', email: 'Email', alamat_provinsi: 'ID Card Province',
  alamat_kota_nama: 'ID Card City / Regency', alamat_kecamatan: 'District', alamat_desa: 'Village',
  alamat_tipe: 'Address Type', alamat_jalan: 'Street / Hamlet', alamat_rt: 'RT', alamat_rw: 'RW', alamat_kodepos: 'Postal Code',
  domisili_berbeda: 'Different Domicile', domisili: 'Domicile Address', status_kawin: 'Marital Status', hobby: 'Hobbies & Interests',
  ayah_nama: "Father's Name", ayah_umur: "Father's Age", ayah_pendidikan: "Father's Education", ayah_pekerjaan: "Father's Occupation",
  ibu_nama: "Mother's Name", ibu_umur: "Mother's Age", ibu_pendidikan: "Mother's Education", ibu_pekerjaan: "Mother's Occupation",
  saudara_count: 'Siblings Count', anak_count: 'Children Count', bahasa_count: 'Languages Count', kerja_count: 'Work History Count',
  pendidikan_terakhir: 'Latest Education', mulai_kerja: 'Available Start Date', gaji_harapan: 'Expected Salary',
  fasilitas_harapan: 'Expected Benefits', referensi1_nama: 'Emergency Contact Name', referensi1_alamat: 'Emergency Contact Address',
  referensi1_telepon: 'Emergency Contact Phone', referensi1_pekerjaan: 'Emergency Contact Occupation', referensi1_hubungan: 'Emergency Contact Relationship',
  jawaban1: 'Company Knowledge', jawaban2: 'Self Description', jawaban3: 'Planned Contribution',
  setuju: 'Declaration Agreement'
};

function applicationFieldLabel(key) {
  if (APPLICATION_FIELD_LABELS[key]) return APPLICATION_FIELD_LABELS[key];
  const repeat = String(key).match(/^(saudara|anak|bahasa|kerja)(\d+)_(.+)$/);
  if (repeat) {
    const [, group, index, field] = repeat;
    const groups = { saudara: 'Sibling', anak: 'Child', bahasa: 'Language', kerja: 'Work Experience' };
    const labels = {
      nama: 'Name', lp: 'Gender', umur: 'Age', pendidikan: 'Education', pekerjaan: 'Occupation',
      bicara: 'Speaking', baca: 'Reading', tulis: 'Writing', lainnya: 'Language Name',
      perusahaan: 'Company Name', periode_mulai: 'Start', periode_selesai: 'End',
      jabatan: 'Position', usaha: 'Industry', jumlah: 'Employees', atasan: 'Supervisor',
      gaji: 'Last Salary', alasan: 'Reason for Leaving'
    };
    const number = group === 'saudara' ? Number(index) - 1 : Number(index);
    return `${groups[group]} ${number} · ${labels[field] || field.replace(/_/g, ' ')}`;
  }
  const langMatch = String(key).match(/^bahasa(\d+)$/);
  if (langMatch) {
    return `Language ${Number(langMatch[1])}`;
  }
  return String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase());
}

function displayApplicationValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(displayApplicationValue).join(', ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => `${applicationFieldLabel(key)}: ${displayApplicationValue(item)}`)
      .join(' · ');
  }
  return String(value);
}

function discGraphSvg(result) {
  const series = [['G1', result.g1, '#3b68d8'], ['G2', result.g2, '#26977d'], ['G3', result.g3, '#c69b54']];
  const xs = [24, 92, 160, 228];
  const y = value => Math.round(76 - (Math.max(-8, Math.min(8, Number(value) || 0)) + 8) * 3.35);
  const lines = series.map(([_name, values, color]) => {
    const points = values.map((value, index) => `${xs[index]},${y(value)}`).join(' ');
    return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>${values.map((value, index) => `<circle cx="${xs[index]}" cy="${y(value)}" r="3" fill="${color}"/>`).join('')}`;
  }).join('');
  return `<div class="disc-mini-graph"><svg viewBox="0 0 252 104" role="img" aria-label="DISC score chart for D, I, S, C"><line x1="15" y1="49" x2="237" y2="49" stroke="#cbd4e1" stroke-dasharray="3 4"/><line x1="15" y1="15" x2="237" y2="15" stroke="#edf0f5"/><line x1="15" y1="83" x2="237" y2="83" stroke="#edf0f5"/>${lines}${['D', 'I', 'S', 'C'].map((letter, index) => `<text x="${xs[index]}" y="99" text-anchor="middle">${letter}</text>`).join('')}</svg><div class="disc-graph-legend"><span><i class="g1"></i>G1</span><span><i class="g2"></i>G2</span><span><i class="g3"></i>G3</span></div></div>`;
}

function resolveCandidateBrandKey(record = {}) {
  const expBrand = String(record?.experience_details?._brand || record?.experience_details?._company || '').trim().toLowerCase();
  if (expBrand === 'reholz') return 'reholz';
  const appBrand = String(record?.application_data?._brand || record?.application_data?._company || '').trim().toLowerCase();
  if (appBrand === 'reholz') return 'reholz';
  return 'mitra';
}

function candidateBrandBadgeHtml(record) {
  return resolveCandidateBrandKey(record) === 'reholz'
    ? ' <span class="brand-tag-reholz">ReHolz</span>'
    : '';
}

function applicantRowHtml(applicant, action = 'print', idx = getWorkspaceIndexes()) {
  const employee = getEmployeeForApplicant(applicant);
  const disc = getDiscForApplicant(applicant);
  const progress = deriveCandidateProgress(applicant, getInterviewsForApplicant(applicant.id, applicant), employee, null, { applicants, indexes: idx, sharedDisc: disc });
  let graph = '<span class="status-pill gray">No graph yet</span>';
  let personality = '—';
  if (disc?.answers) {
    const result = getMemoizedDiscResult(disc);
    if (result) {
      const natural = result.pola[2];
      graph = discGraphSvg(result);
      personality = `<b>${esc(natural.title)}</b><small class="table-subline">${esc(natural.nama)} · Dominant ${esc(result.hurufDominan)}</small>`;
    } else {
      graph = '<span class="status-pill gray">Check result</span>';
      personality = 'Needs review';
    }
  }
  const fullName = applicant.full_name || '';
  const posText = applicant.position || '—';
  const nameHtml = fullName.length > 34
    ? `<b class="cell-clamp-2" title="${esc(fullName)}">${esc(fullName)}</b>`
    : `<b>${esc(fullName)}</b>`;
  const posHtml = posText !== '—' && posText.length > 34
    ? `<div class="cell-clamp-2" title="${esc(posText)}">${esc(posText)}</div>`
    : esc(posText);
  return `<tr><td>${nameHtml}<small class="table-subline">${esc(applicant.nik)}${candidateBrandBadgeHtml(applicant)}</small></td>
    <td>${posHtml}</td><td>${fmtAge(applicant)}</td>
    <td><span class="status-pill ${progress.tone}">${esc(progress.label)}</span></td>
    ${action === 'both' ? `<td>${graph}</td><td>${personality}</td>` : ''}
    <td><div class="row-actions"><button class="icon-btn" data-print="${esc(applicant.id)}">Print</button></div></td></tr>`;
}

function applicantRows(rows, action = 'print') {
  if (!rows.length) return emptyRow(action === 'both' ? 7 : 5);
  const idx = getWorkspaceIndexes();
  return rows.map(applicant => applicantRowHtml(applicant, action, idx)).join('');
}

function bindSearch(selector, rerender, delay = 180) {
  const input = $(selector);
  if (!input) return;
  const run = debounce(() => rerender(input.value.trim().toLowerCase()), delay);
  input.addEventListener('input', run);
}

async function fetchAllPagedRows(buildPageQuery, pageSize = 1000, maxPages = 25) {
  const allRows = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const res = await buildPageQuery(from, to);
    if (res.error) return res;
    const batch = Array.isArray(res.data) ? res.data : [];
    allRows.push(...batch);
    if (batch.length < pageSize) {
      return { data: allRows, error: null, truncated: false };
    }
  }
  console.warn(`fetchAllPagedRows reached cap (${maxPages} pages x ${pageSize} rows); dataset may be truncated.`);
  return { data: allRows, error: null, truncated: true };
}

async function fetchEmployees() {
  const cols = 'id,applicant_id,employee_no,full_name,department,position,employment_status,join_date,contract_start_date,contract_end_date,address,ktp_nik,birth_place,birth_date,phone,education,gender,religion,home_base,company_entity,salary,salary_tier,notes,created_at,updated_at';
  const res = await fetchAllPagedRows((from, to) =>
    supabase.from('employees').select(cols).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
  );
  if (res.error) throw res.error;
  return res.data || [];
}

function hasSufficientStage1Hydration(view = 'dashboard') {
  const { includeStage1Details } = getSliceHydrationNeedsForView(view);
  if (stage1HydrationLevel === 'full') return true;
  if (includeStage1Details) return false;
  return stage1HydrationLevel !== 'none';
}

function buildSlimStage1ExperienceDetails(row = {}) {
  const scoring = row.exp_ts !== null && row.exp_ts !== undefined && row.exp_ts !== ''
    ? {
        totalScore: Number(row.exp_ts) || 0,
        maxScore: Number(row.exp_ms) || 0,
        percentageScore: Number(row.exp_pct) || 0,
        recommended: row.exp_rec === 'true' || row.exp_rec === true,
        disqualified: row.exp_disq === 'true' || row.exp_disq === true
      }
    : null;
  return {
    _slim: true,
    ...(row.exp_brand ? { _brand: row.exp_brand } : {}),
    ...(row.exp_company ? { _company: row.exp_company } : {}),
    ...(scoring ? { _scoring: scoring } : {})
  };
}

async function fetchStage1Applications({ includeStage1Details = false } = {}) {
  const wantFull = Boolean(includeStage1Details);
  const cols = wantFull
    ? 'id,full_name,position,source,city,district,whatsapp,experience_details,cv_path,cv_filename,recommendation,recommendation_notes,status,created_at'
    : 'id,full_name,position,source,city,district,whatsapp,cv_path,cv_filename,recommendation,recommendation_notes,status,created_at,exp_brand:experience_details->>_brand,exp_company:experience_details->>_company,exp_ts:experience_details->"_scoring"->>"totalScore",exp_ms:experience_details->"_scoring"->>"maxScore",exp_pct:experience_details->"_scoring"->>"percentageScore",exp_rec:experience_details->"_scoring"->>"recommended",exp_disq:experience_details->"_scoring"->>"disqualified"';
  const res = await fetchAllPagedRows((from, to) =>
    supabase.from('candidate_stage1_applications')
      .select(cols)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (res.error) throw res.error;
  stage1HydrationLevel = wantFull ? 'full' : 'slim';
  return (res.data || []).map(raw => {
    const item = wantFull
      ? raw
      : {
          id: raw.id,
          full_name: raw.full_name,
          position: raw.position,
          source: raw.source,
          city: raw.city,
          district: raw.district,
          whatsapp: raw.whatsapp,
          cv_path: raw.cv_path,
          cv_filename: raw.cv_filename,
          recommendation: raw.recommendation,
          recommendation_notes: raw.recommendation_notes,
          status: raw.status,
          created_at: raw.created_at,
          experience_details: buildSlimStage1ExperienceDetails(raw)
        };
    return {
      ...item,
      source: item.source || '',
      recommendation: normalizeLeadRecommendation(
        item.recommendation || (
          item.status === 'invited' ? 'Recommended'
            : item.status === 'rejected' ? 'Not Recommended'
              : 'Pending'
        )
      )
    };
  });
}

async function hydrateSingleStage1Detail(leadId) {
  const existing = stage1Leads.find(item => String(item.id) === String(leadId));
  if (!leadId || isDemoMode || !supabase) return existing || null;
  if (existing && existing.experience_details && !existing.experience_details._slim) {
    return existing;
  }
  const { data, error } = await supabase
    .from('candidate_stage1_applications')
    .select('id,full_name,position,source,city,district,whatsapp,experience_details,cv_path,cv_filename,recommendation,recommendation_notes,status,created_at')
    .eq('id', leadId)
    .maybeSingle();
  if (!error && data) {
    const normalized = {
      ...data,
      source: data.source || '',
      recommendation: normalizeLeadRecommendation(
        data.recommendation || (
          data.status === 'invited' ? 'Recommended'
            : data.status === 'rejected' ? 'Not Recommended'
              : 'Pending'
        )
      )
    };
    const idx = stage1Leads.findIndex(item => String(item.id) === String(leadId));
    if (idx >= 0) {
      stage1Leads[idx] = { ...stage1Leads[idx], ...normalized };
      bumpDataRevision();
      return stage1Leads[idx];
    }
    stage1Leads.unshift(normalized);
    bumpDataRevision();
    return normalized;
  }
  return existing || null;
}

async function fetchInterviewsSafe() {
  const res = await fetchAllPagedRows((from, to) =>
    supabase.from('candidate_interviews')
      .select('*')
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (res.error) {
    if (isMissingSchemaError(res.error)) {
      interviewsTableMissing = true;
      return [];
    }
    throw res.error;
  }
  interviewsTableMissing = false;
  return res.data || [];
}

async function fetchInvitedSafe() {
  const res = await fetchAllPagedRows((from, to) =>
    supabase.from('invited_candidates')
      .select('*')
      .order('invite_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (res.error) {
    if (isMissingSchemaError(res.error)) {
      invitedTableMissing = true;
      return [];
    }
    throw res.error;
  }
  invitedTableMissing = false;
  return res.data || [];
}

async function fetchCvScreeningsSafe() {
  const res = await fetchAllPagedRows((from, to) =>
    supabase.from('cv_screenings')
      .select('*')
      .order('source', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (res.error) {
    if (isMissingSchemaError(res.error)) {
      cvScreeningsTableMissing = true;
      return [];
    }
    throw res.error;
  }
  cvScreeningsTableMissing = false;
  return res.data || [];
}

async function fetchDismissedInvitedSafe() {
  try {
    const { data, error } = await fetchPortalSettingCached(supabase, 'invited_dismissed_keys', { ttlMs: 120000 });
    if (error) return [];
    return Array.isArray(data?.value) ? data.value.map(v => String(v || '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

async function persistDismissedInvitedKeys(nextKeys = []) {
  const clean = [...new Set((nextKeys || []).map(v => String(v || '').trim()).filter(Boolean))];
  dismissedInvitedKeys = clean;
  if (isDemoMode || !supabase) {
    try {
      localStorage.setItem(DEMO_DISMISSED_INVITED_KEY, JSON.stringify(clean));
    } catch {}
    return;
  }
  try {
    await savePortalSettingsBatch(supabase, { key: 'invited_dismissed_keys', value: clean });
  } catch (err) {
    console.warn('Unable to persist dismissed invited keys:', err);
  }
}

function stripEmbeddedKtpPhoto(rows = []) {
  return (rows || []).map(row => {
    if (row?.application_data && row.application_data.ktp_foto) {
      const copy = { ...row.application_data };
      delete copy.ktp_foto;
      return { ...row, application_data: copy };
    }
    return row;
  });
}

function mergeHydrationLevel(currentLevel, includeAnswers, includeFullForm) {
  if (currentLevel === 'all') return 'all';
  if (includeAnswers && includeFullForm) return 'all';
  if (currentLevel === 'disc' && includeFullForm) return 'all';
  if (currentLevel === 'full_form' && includeAnswers) return 'all';
  if (includeAnswers) return 'disc';
  if (includeFullForm) return 'full_form';
  return currentLevel === 'none' ? 'slim' : currentLevel;
}

function hasSufficientApplicantHydration(view = 'dashboard') {
  const { includeAnswers, includeFullForm } = getSliceHydrationNeedsForView(view);
  if (applicantsHydrationLevel === 'all') return true;
  if (includeAnswers && applicantsHydrationLevel !== 'disc') return false;
  if (includeFullForm && applicantsHydrationLevel !== 'full_form') return false;
  return applicantsHydrationLevel !== 'none';
}

function isMissingRpcFunctionError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || code === 'PGRST203' || code === '404' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist') ||
    msg.includes('list_applicants_lean');
}

async function fetchApplicantsLean({ includeAnswers = false, includeFullForm = false } = {}) {
  try {
    const pageLimit = 2000;
    const rpcAll = [];
    for (let page = 0; page < 15; page += 1) {
      let rpcRes = await supabase.rpc('list_applicants_lean', {
        p_include_answers: Boolean(includeAnswers),
        p_include_full_form: Boolean(includeFullForm),
        p_limit: pageLimit,
        p_offset: page * pageLimit
      });
      if (page === 0 && rpcRes?.error && isMissingRpcFunctionError(rpcRes.error)) {
        rpcRes = await supabase.rpc('list_applicants_lean');
      }
      const { data, error } = rpcRes || {};
      if (!error && Array.isArray(data)) {
        rpcAll.push(...data);
        if (data.length < pageLimit) {
          applicantsHydrationLevel = mergeHydrationLevel(applicantsHydrationLevel, includeAnswers, includeFullForm);
          return stripEmbeddedKtpPhoto(rpcAll).map(row => (
            includeFullForm && row?.application_data
              ? { ...row, application_data: { ...row.application_data, _fullFormHydrated: true } }
              : row
          ));
        }
        continue;
      }
      if (error && !isMissingSchemaError(error) && !isMissingRpcFunctionError(error)) {
        throw error;
      }
      break;
    }
  } catch (err) {
    if (!isMissingSchemaError(err) && !isMissingRpcFunctionError(err)) {
      throw err;
    }
  }
  const discSelect = includeAnswers
    ? 'disc_submissions(id,answers,completed_at)'
    : 'disc_submissions(id,completed_at)';
  const selectCols = includeFullForm
    ? `id,full_name,nik,position,stage,application_data,cv_path,ktp_path,created_at,updated_at,${discSelect},employees(id)`
    : `id,full_name,nik,position,stage,application_data,cv_path,ktp_path,created_at,updated_at,${discSelect},employees(id)`;
  const candidateResult = await fetchAllPagedRows((from, to) =>
    supabase.from('applicants')
      .select(selectCols)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (candidateResult.error) throw candidateResult.error;
  applicantsHydrationLevel = mergeHydrationLevel(applicantsHydrationLevel, includeAnswers, Boolean(includeFullForm));
  return stripEmbeddedKtpPhoto(candidateResult.data || []).map(row => (
    includeFullForm && row?.application_data
      ? { ...row, application_data: { ...row.application_data, _fullFormHydrated: true } }
      : row
  ));
}

async function hydrateSingleApplicantDetail(applicantId, { requireAnswers = false, requireFullForm = true } = {}) {
  const existing = applicants.find(a => a.id === applicantId);
  if (!applicantId || isDemoMode || !supabase) return existing || null;
  const hasFull = Boolean(existing?.application_data?._fullFormHydrated);
  const existingDisc = Array.isArray(existing?.disc_submissions) ? existing.disc_submissions[0] : existing?.disc_submissions;
  const hasAnswers = !existingDisc || Boolean(existingDisc.answers);
  if ((!requireFullForm || hasFull) && (!requireAnswers || hasAnswers)) {
    return existing || null;
  }

  let detailed = null;
  try {
    const { data, error } = await supabase.rpc('get_applicant_detail', { p_applicant_id: applicantId });
    if (!error && data && typeof data === 'object') {
      detailed = data;
    }
  } catch {}

  if (!detailed) {
    const { data, error } = await supabase.from('applicants')
      .select('id,full_name,nik,position,stage,application_data,cv_path,ktp_path,created_at,updated_at,disc_submissions(id,answers,completed_at),employees(id)')
      .eq('id', applicantId)
      .maybeSingle();
    if (!error && data) detailed = data;
  }

  if (detailed) {
    const cleanRow = stripEmbeddedKtpPhoto([detailed])[0];
    if (cleanRow?.application_data) {
      cleanRow.application_data = { ...cleanRow.application_data, _fullFormHydrated: true };
    }
    const idx = applicants.findIndex(a => a.id === applicantId);
    if (idx >= 0) {
      applicants[idx] = { ...applicants[idx], ...cleanRow };
    } else {
      applicants.unshift(cleanRow);
    }
    bumpDataRevision();
    return idx >= 0 ? applicants[idx] : cleanRow;
  }
  return existing || null;
}

function computeSnapshotSignature() {
  return Object.values(getSliceStateMap()).map(entry => entry.sig).join('|');
}

function hydrateSnapshotIntoMemory(snapshot, savedAt) {
  if (!snapshot) return false;
  const hasExplicitSlices = Array.isArray(snapshot.loadedSlices);
  const snapSlices = hasExplicitSlices ? new Set(snapshot.loadedSlices) : new Set();
  if (!hasExplicitSlices) {
    if (Array.isArray(snapshot.applicants) && snapshot.applicants.length) snapSlices.add('applicants');
    if (Array.isArray(snapshot.employees) && snapshot.employees.length) snapSlices.add('employees');
    if (Array.isArray(snapshot.stage1Leads) && snapshot.stage1Leads.length) snapSlices.add('stage1');
    if (Array.isArray(snapshot.interviews) && snapshot.interviews.length) snapSlices.add('interviews');
    if (Array.isArray(snapshot.invitedCandidates) && snapshot.invitedCandidates.length) snapSlices.add('invited');
    if (Array.isArray(snapshot.dismissedInvitedKeys) && snapshot.dismissedInvitedKeys.length) snapSlices.add('dismissed');
    if (Array.isArray(snapshot.cvScreenings) && snapshot.cvScreenings.length) snapSlices.add('screenings');
  }
  const canHydrate = (slice, arr) => Array.isArray(arr) && snapSlices.has(slice) && !loadedSlices.has(slice);
  const didHydrateApplicants = canHydrate('applicants', snapshot.applicants);
  if (didHydrateApplicants) applicants = snapshot.applicants;
  if (canHydrate('employees', snapshot.employees)) employees = snapshot.employees;
  if (canHydrate('stage1', snapshot.stage1Leads)) stage1Leads = snapshot.stage1Leads;
  if (canHydrate('interviews', snapshot.interviews)) interviews = snapshot.interviews;
  if (canHydrate('invited', snapshot.invitedCandidates)) invitedCandidates = snapshot.invitedCandidates;
  if (canHydrate('dismissed', snapshot.dismissedInvitedKeys)) dismissedInvitedKeys = snapshot.dismissedInvitedKeys;
  if (canHydrate('screenings', snapshot.cvScreenings)) cvScreenings = snapshot.cvScreenings;
  if (snapSlices.has('interviews')) interviewsTableMissing = Boolean(snapshot.interviewsTableMissing);
  if (snapSlices.has('invited')) invitedTableMissing = Boolean(snapshot.invitedTableMissing);
  if (snapSlices.has('screenings')) cvScreeningsTableMissing = Boolean(snapshot.cvScreeningsTableMissing);
  for (const s of snapSlices) loadedSlices.add(s);
  if (didHydrateApplicants) {
    if (snapshot.applicantsHydrationLevel) {
      applicantsHydrationLevel = snapshot.applicantsHydrationLevel;
    } else if (applicants.length) {
      applicantsHydrationLevel = 'all';
    }
  }
  if (canHydrate('stage1', snapshot.stage1Leads) || snapSlices.has('stage1')) {
    if (snapshot.stage1HydrationLevel) {
      stage1HydrationLevel = snapshot.stage1HydrationLevel;
    } else if (stage1Leads.length) {
      stage1HydrationLevel = stage1Leads.some(r => r?.experience_details?._slim) ? 'slim' : 'full';
    }
  }
  if (snapshot.watermarks && !lastWatermarks) lastWatermarks = snapshot.watermarks;
  if (Number(snapshot.deltaSeq) > 0) advanceDeltaCursorSync(snapshot.deltaSeq);
  if (snapshot.dashboardBundleSnapshot && !dashboardBundleSnapshot) {
    dashboardBundleSnapshot = snapshot.dashboardBundleSnapshot;
    dashboardBundleFetchedAt = snapshot.dashboardBundleFetchedAt || savedAt || Date.now();
  }
  const sigMap = getSliceStateMap();
  const nextSavedSigs = { ...lastSavedSliceSigs };
  for (const [k, v] of Object.entries(sigMap)) {
    if (k === 'meta') {
      if (!snapshot._hadStaleSliceMeta && !loadedSlices.size) nextSavedSigs.meta = v.sig;
    } else if (snapSlices.has(k)) {
      nextSavedSigs[k] = v.sig;
    }
  }
  lastSavedSliceSigs = nextSavedSigs;
  if (snapSlices.size || snapshot.dashboardBundleSnapshot) {
    bumpDataRevision();
    if (!lastDataFetchedAt) lastDataFetchedAt = savedAt || Date.now();
  }
  return true;
}

async function loadCachedWorkspaceSnapshot(targetView = null) {
  const sliceEntries = await cacheGetMany(Object.values(WORKSPACE_SLICE_KEYS), { maxAgeMs: SNAPSHOT_MAX_AGE_MS });
  const metaEntry = sliceEntries?.[WORKSPACE_SLICE_KEYS.meta];
  if (metaEntry?.value) {
    const meta = metaEntry.value || {};
    if (meta.schemaRev !== WORKSPACE_CACHE_SCHEMA_REV) {
      writeDeltaCursorSync(0);
      return { hit: false, stale: true, savedAt: 0 };
    }
    const hasMetaSlices = Array.isArray(meta.loadedSlices);
    const candidateSlices = hasMetaSlices
      ? meta.loadedSlices
      : (sliceEntries[WORKSPACE_SLICE_KEYS.applicants]?.value || sliceEntries[WORKSPACE_SLICE_KEYS.employees]?.value
          ? ALL_RECRUIT_SLICES
          : []);
    const storedSlices = candidateSlices.filter(s => {
      if (s === 'dismissed') return true;
      const val = sliceEntries[WORKSPACE_SLICE_KEYS[s]]?.value;
      if (!Array.isArray(val)) return false;
      if ((s === 'employees' || s === 'interviews') && val.length === 0) return false;
      return true;
    });
    const snapshot = {
      applicants: sliceEntries[WORKSPACE_SLICE_KEYS.applicants]?.value || [],
      employees: sliceEntries[WORKSPACE_SLICE_KEYS.employees]?.value || [],
      stage1Leads: sliceEntries[WORKSPACE_SLICE_KEYS.stage1]?.value || [],
      interviews: sliceEntries[WORKSPACE_SLICE_KEYS.interviews]?.value || [],
      invitedCandidates: sliceEntries[WORKSPACE_SLICE_KEYS.invited]?.value || [],
      cvScreenings: sliceEntries[WORKSPACE_SLICE_KEYS.screenings]?.value || [],
      loadedSlices: storedSlices,
      _hadStaleSliceMeta: storedSlices.length !== candidateSlices.length,
      applicantsHydrationLevel: meta.applicantsHydrationLevel || (sliceEntries[WORKSPACE_SLICE_KEYS.applicants]?.value ? 'slim' : 'none'),
      stage1HydrationLevel: meta.stage1HydrationLevel || (sliceEntries[WORKSPACE_SLICE_KEYS.stage1]?.value ? 'slim' : 'none'),
      watermarks: meta.watermarks || null,
      dashboardBundleSnapshot: meta.dashboardBundleSnapshot || null,
      dashboardBundleFetchedAt: meta.dashboardBundleFetchedAt || 0,
      dismissedInvitedKeys: meta.dismissedInvitedKeys || [],
      interviewsTableMissing: meta.interviewsTableMissing,
      invitedTableMissing: meta.invitedTableMissing,
      cvScreeningsTableMissing: meta.cvScreeningsTableMissing
    };
    const entriesList = Object.values(WORKSPACE_SLICE_KEYS).map(k => sliceEntries[k]).filter(Boolean);
    const savedAt = entriesList.reduce((min, e) => Math.min(min, e.savedAt || Date.now()), Date.now());
    const stale = entriesList.some(e => e.stale);
    hydrateSnapshotIntoMemory(snapshot, savedAt);

    if (targetView === 'dashboard' && dashboardBundleSnapshot) {
      return { hit: true, stale, savedAt };
    }
    const required = targetView ? getRequiredSlicesForView(targetView) : ['applicants'];
    const coversView = required.every(s => s === 'dismissed' || loadedSlices.has(s))
      && (!required.includes('applicants') || hasSufficientApplicantHydration(targetView || 'stage2'))
      && (!required.includes('stage1') || hasSufficientStage1Hydration(targetView || 'invited'));
    return { hit: coversView, stale, savedAt };
  }
  const legacyCached = await cacheGet('workspace_snapshot', { maxAgeMs: SNAPSHOT_MAX_AGE_MS });
  if (legacyCached?.value && hydrateSnapshotIntoMemory(legacyCached.value, legacyCached.savedAt)) {
    lastSavedSliceSigs = {};
    void syncWorkspaceSliceCache().then(() => cacheDelete('workspace_snapshot')).catch(() => {});
    const req = targetView ? getRequiredSlicesForView(targetView) : ['applicants'];
    const legacyHit = (targetView === 'dashboard' && Boolean(dashboardBundleSnapshot))
      || (req.every(s => s === 'dismissed' || loadedSlices.has(s))
        && (!req.includes('applicants') || hasSufficientApplicantHydration(targetView || 'stage2'))
        && (!req.includes('stage1') || hasSufficientStage1Hydration(targetView || 'invited')));
    return { hit: legacyHit, stale: Boolean(legacyCached.stale), savedAt: legacyCached.savedAt };
  }
  return { hit: false, stale: true, savedAt: 0 };
}

async function refreshWorkspaceSlices(sliceNames = [], options = {}) {
  if (isDemoMode || !supabase) {
    bumpDataRevision();
    return { changed: true };
  }
  const targets = new Set(Array.isArray(sliceNames) && sliceNames.length ? sliceNames : []);
  if (!targets.size) return { changed: false };
  const myEpochs = new Map();
  for (const s of targets) {
    const next = (sliceFetchEpoch.get(s) || 0) + 1;
    sliceFetchEpoch.set(s, next);
    myEpochs.set(s, next);
  }
  const isSliceCurrent = s => sliceFetchEpoch.get(s) === myEpochs.get(s);
  const reqNavSeq = options?.navSeq;
  const isNavCurrent = () => reqNavSeq === undefined || reqNavSeq === activeNavSeq;

  const prevSig = computeSnapshotSignature();
  const tasks = [];
  const committedSlices = [];
  if (targets.has('applicants')) {
    tasks.push(fetchApplicantsLean(options).then(rows => {
      if (!isSliceCurrent('applicants')) return;
      applicants = rows;
      loadedSlices.add('applicants');
      committedSlices.push('applicants');
    }));
  }
  if (targets.has('employees')) {
    tasks.push(fetchEmployees().then(rows => {
      if (!isSliceCurrent('employees')) return;
      employees = rows;
      loadedSlices.add('employees');
      committedSlices.push('employees');
    }));
  }
  if (targets.has('stage1')) {
    const includeStage1Details = Boolean(options?.includeStage1Details) || stage1HydrationLevel === 'full';
    tasks.push(fetchStage1Applications({ includeStage1Details }).then(rows => {
      if (!isSliceCurrent('stage1')) return;
      stage1Leads = rows;
      loadedSlices.add('stage1');
      committedSlices.push('stage1');
    }));
  }
  if (targets.has('interviews')) {
    tasks.push(fetchInterviewsSafe().then(rows => {
      if (!isSliceCurrent('interviews')) return;
      interviews = rows;
      loadedSlices.add('interviews');
      committedSlices.push('interviews');
    }));
  }
  if (targets.has('invited')) {
    tasks.push(fetchInvitedSafe().then(rows => {
      if (!isSliceCurrent('invited')) return;
      invitedCandidates = rows;
      loadedSlices.add('invited');
      committedSlices.push('invited');
    }));
    tasks.push(fetchDismissedInvitedSafe().then(keys => {
      if (!isSliceCurrent('invited')) return;
      dismissedInvitedKeys = keys;
      loadedSlices.add('dismissed');
      committedSlices.push('dismissed');
    }));
  }
  if (targets.has('screenings')) {
    tasks.push(fetchCvScreeningsSafe().then(rows => {
      if (!isSliceCurrent('screenings')) return;
      cvScreenings = rows;
      loadedSlices.add('screenings');
      committedSlices.push('screenings');
    }));
  }
  if (targets.has('dismissed') && !targets.has('invited')) {
    tasks.push(fetchDismissedInvitedSafe().then(keys => {
      if (!isSliceCurrent('dismissed')) return;
      dismissedInvitedKeys = keys;
      loadedSlices.add('dismissed');
      committedSlices.push('dismissed');
    }));
  }
  const baselineSeqPromise = (!readDeltaCursorSync() && typeof supabase.rpc === 'function')
    ? fetchWorkspaceDeltas({ supabase, sinceSeq: 0, limit: 1 }).catch(() => null)
    : Promise.resolve(null);
  const totalTasks = Math.max(1, tasks.length);
  let completedTasks = 0;
  const trackedTasks = tasks.map(t => Promise.resolve(t).finally(() => {
    completedTasks += 1;
    if (isNavCurrent()) options?.onProgress?.(completedTasks, totalTasks);
  }));
  const [, baselineProbe] = await Promise.all([Promise.all(trackedTasks), baselineSeqPromise]);
  if (!committedSlices.length) return { changed: false, stale: true };
  if (baselineProbe?.headSeq > 0) {
    advanceDeltaCursorSync(baselineProbe.headSeq);
  }
  bumpDataRevision();
  lastDataFetchedAt = Date.now();
  const changed = computeSnapshotSignature() !== prevSig;
  if (changed) {
    void syncWorkspaceSliceCache(['meta', ...new Set(committedSlices)]);
  }
  return { changed };
}

async function fetchDashboardBundleRpc() {
  if (isDemoMode || !supabase || typeof supabase.rpc !== 'function') return null;
  if (dashboardBundleInflight) return dashboardBundleInflight;
  const myEpoch = ++dashboardBundleEpoch;
  const p = (async () => {
    try {
      const { data, error } = await supabase.rpc('get_workspace_dashboard_bundle', {
        p_month: getLocalCurrentMonthKey()
      });
      if (error || !data || typeof data !== 'object') return null;
      if (myEpoch !== dashboardBundleEpoch) return null;
      dashboardBundleSnapshot = data;
      dashboardBundleFetchedAt = Date.now();
      if (data.opsSummary && typeof data.opsSummary === 'object') {
        writeCachedDashboardSummary(data.opsSummary);
      }
      lastDataFetchedAt = dashboardBundleFetchedAt;
      void syncWorkspaceSliceCache(['meta']);
      return data;
    } catch {
      return null;
    }
  })().finally(() => {
    if (dashboardBundleInflight === p) dashboardBundleInflight = null;
  });
  dashboardBundleInflight = p;
  return p;
}

async function fetchAndCacheFreshSnapshot(options = {}) {
  if (inflightRefreshPromise) return inflightRefreshPromise;
  const prevSignature = computeSnapshotSignature();
  const myEpochs = new Map();
  for (const s of ALL_RECRUIT_SLICES) {
    const next = (sliceFetchEpoch.get(s) || 0) + 1;
    sliceFetchEpoch.set(s, next);
    myEpochs.set(s, next);
  }
  inflightRefreshPromise = (async () => {
    const baselineSeqPromise = (!readDeltaCursorSync() && typeof supabase.rpc === 'function')
      ? fetchWorkspaceDeltas({ supabase, sinceSeq: 0, limit: 1 }).catch(() => null)
      : Promise.resolve(null);
    const [appRows, empRows, leadRows, intRows, invRows, scrRows, dismissedKeys, baselineProbe] = await Promise.all([
      fetchApplicantsLean({ includeAnswers: Boolean(options.includeAnswers), includeFullForm: Boolean(options.includeFullForm) }),
      fetchEmployees(),
      fetchStage1Applications({ includeStage1Details: Boolean(options.includeStage1Details) }),
      fetchInterviewsSafe(),
      fetchInvitedSafe(),
      fetchCvScreeningsSafe(),
      fetchDismissedInvitedSafe(),
      baselineSeqPromise
    ]);
    if (sliceFetchEpoch.get('applicants') === myEpochs.get('applicants')) {
      applicants = appRows;
      loadedSlices.add('applicants');
    }
    if (sliceFetchEpoch.get('employees') === myEpochs.get('employees')) {
      employees = empRows;
      loadedSlices.add('employees');
    }
    if (sliceFetchEpoch.get('stage1') === myEpochs.get('stage1')) {
      stage1Leads = leadRows;
      loadedSlices.add('stage1');
    }
    if (sliceFetchEpoch.get('interviews') === myEpochs.get('interviews')) {
      interviews = intRows;
      loadedSlices.add('interviews');
    }
    if (sliceFetchEpoch.get('invited') === myEpochs.get('invited')) {
      invitedCandidates = invRows;
      dismissedInvitedKeys = dismissedKeys;
      loadedSlices.add('invited');
      loadedSlices.add('dismissed');
    }
    if (sliceFetchEpoch.get('screenings') === myEpochs.get('screenings')) {
      cvScreenings = scrRows;
      loadedSlices.add('screenings');
    }
    if (baselineProbe?.headSeq > 0) {
      advanceDeltaCursorSync(baselineProbe.headSeq);
    }
    bumpDataRevision();
    lastDataFetchedAt = Date.now();
    const changed = computeSnapshotSignature() !== prevSignature;
    void syncWorkspaceSliceCache();
    return { changed };
  })().finally(() => {
    inflightRefreshPromise = null;
  });
  return inflightRefreshPromise;
}

let lastContractsWatermarkSig = '';

async function probeAndSyncChangedSlices() {
  let changed = false;
  if (!isDemoMode && supabase && typeof supabase.rpc === 'function') {
    let baselineHeadSeq = 0;
    try {
      const hydration = getSliceHydrationNeedsForView(activeView);
      const curSeq = readDeltaCursorSync();
      if (curSeq > 0) {
        const deltaRes = await fetchWorkspaceDeltas({
          supabase,
          sinceSeq: curSeq,
          includeAnswers: hydration.includeAnswers,
          includeFullForm: hydration.includeFullForm
        });
        if (deltaRes.headSeq > 0) baselineHeadSeq = deltaRes.headSeq;
        if (deltaRes.ok && !deltaRes.resetRequired) {
          if (!deltaRes.changes.length) {
            if (activeView === 'dashboard' && !loadedSlices.has('applicants')) {
              const prevDash = JSON.stringify(dashboardBundleSnapshot || {});
              const nextDash = await fetchDashboardBundleRpc();
              return { changed: Boolean(nextDash && JSON.stringify(nextDash) !== prevDash), opsChangedDomains: [] };
            }
            lastDataFetchedAt = Date.now();
            void syncWorkspaceSliceCache(['meta']);
            return { changed: false, opsChangedDomains: [] };
          }

          const byTable = groupChangesByTable(deltaRes.changes);
          const patchRes = applyRowDeltasToWorkspace(byTable, hydration);

          if (patchRes.patchedSlices.size) {
            bumpDataRevision();
            lastDataFetchedAt = Date.now();
            changed = true;
            void syncWorkspaceSliceCache(['meta', ...patchRes.patchedSlices]);
          }
          if (patchRes.contractNeedsReload) {
            contractWorkspaceLoaded = false;
            if (activeView === 'contracts' || activeView === 'contractSettings') changed = true;
          } else if (patchRes.contractTouched && (activeView === 'contracts' || activeView === 'contractSettings')) {
            changed = true;
          }

          if (patchRes.dirtySlices.size) {
            const res = await refreshWorkspaceSlices([...patchRes.dirtySlices], hydration);
            if (res?.changed) changed = true;
          }

          let opsChangedDomains = [];
          if (patchRes.opsChangesMap.size) {
            const opsMod = opsViewsModuleRef || (activeView.startsWith('attendance') || activeView.startsWith('stationery') || activeView.startsWith('driver') || activeView === 'performanceAppraisal' || activeView === 'employeeAssistance' ? await loadOpsViewsModule().catch(() => null) : null);
            if (typeof opsMod?.applyOpsRowDeltas === 'function') {
              const opsPatch = await opsMod.applyOpsRowDeltas(patchRes.opsChangesMap, buildOpsCtx(activeNavSeq));
              opsChangedDomains = Array.isArray(opsPatch?.changedDomains) ? opsPatch.changedDomains : [];
            } else if (typeof opsMod?.reconcileOpsWithWatermarks === 'function') {
              const opsWmRes = await opsMod.reconcileOpsWithWatermarks(buildOpsCtx(activeNavSeq)).catch(() => null);
              opsChangedDomains = opsWmRes?.changedDomains || [];
            }
          }

          if (deltaRes.nextSeq > 0) advanceDeltaCursorSync(deltaRes.nextSeq);
          lastDataFetchedAt = Date.now();
          void syncWorkspaceSliceCache(['meta']);
          return { changed, opsChangedDomains };
        }
      } else {
        const probeRes = await fetchWorkspaceDeltas({ supabase, sinceSeq: 0, limit: 1 }).catch(() => null);
        if (probeRes?.headSeq > 0) baselineHeadSeq = probeRes.headSeq;
      }

      const opsWmPromise = (activeView === 'contracts' || activeView === 'contractSettings' || opsViewsModuleRef)
        ? loadOpsViewsModule().then(m => m?.reconcileOpsWithWatermarks?.(buildOpsCtx(activeNavSeq))).catch(() => null)
        : Promise.resolve(null);
      const [{ data, error }, opsWmRes] = await Promise.all([
        supabase.rpc('get_workspace_watermarks'),
        opsWmPromise
      ]);
      if (opsWmRes?.watermarks) {
        const nextContractSig = computeDomainWatermarkSig(opsWmRes.watermarks, OPS_WATERMARK_DOMAINS.contracts);
        if (lastContractsWatermarkSig && nextContractSig && nextContractSig !== lastContractsWatermarkSig) {
          contractWorkspaceLoaded = false;
          if (activeView === 'contracts' || activeView === 'contractSettings') changed = true;
        }
        if (nextContractSig) lastContractsWatermarkSig = nextContractSig;
      }
      if (!error && data && typeof data === 'object') {
        const wmEq = (a, b) => a && b && Number(a.count) === Number(b.count) && String(a.max_ts || '') === String(b.max_ts || '') && Number(a.total || 0) === Number(b.total || 0);
        const dirty = [];
        if (loadedSlices.has('applicants') && (!wmEq(data.applicants, lastWatermarks?.applicants) || !wmEq(data.disc, lastWatermarks?.disc))) {
          dirty.push('applicants');
        }
        if (loadedSlices.has('employees') && !wmEq(data.employees, lastWatermarks?.employees)) dirty.push('employees');
        if (loadedSlices.has('stage1') && !wmEq(data.stage1, lastWatermarks?.stage1)) dirty.push('stage1');
        if (loadedSlices.has('interviews') && !wmEq(data.interviews, lastWatermarks?.interviews)) dirty.push('interviews');
        if (loadedSlices.has('invited') && !wmEq(data.invited, lastWatermarks?.invited)) dirty.push('invited');
        if (loadedSlices.has('screenings') && !wmEq(data.screenings, lastWatermarks?.screenings)) dirty.push('screenings');
        lastWatermarks = data;

        if (activeView === 'dashboard' && !loadedSlices.has('applicants')) {
          const prevDash = JSON.stringify(dashboardBundleSnapshot || {});
          const nextDash = await fetchDashboardBundleRpc();
          if (baselineHeadSeq > 0) writeDeltaCursorSync(baselineHeadSeq);
          return { changed: changed || Boolean(nextDash && JSON.stringify(nextDash) !== prevDash), opsChangedDomains: opsWmRes?.changedDomains || [] };
        }
        if (!dirty.length) {
          if (baselineHeadSeq > 0) writeDeltaCursorSync(baselineHeadSeq);
          lastDataFetchedAt = Date.now();
          void syncWorkspaceSliceCache(['meta']);
          return { changed, opsChangedDomains: opsWmRes?.changedDomains || [] };
        }
        const res = await refreshWorkspaceSlices(dirty, hydration);
        if (baselineHeadSeq > 0) writeDeltaCursorSync(baselineHeadSeq);
        return { changed: changed || Boolean(res?.changed), opsChangedDomains: opsWmRes?.changedDomains || [] };
      }
    } catch {}
  }

  if (activeView === 'dashboard' && !loadedSlices.has('applicants')) {
    const bundle = await fetchDashboardBundleRpc();
    if (bundle) return { changed: true };
  }
  const activeSlices = loadedSlices.size ? [...loadedSlices] : getRequiredSlicesForView(activeView);
  const res = await refreshWorkspaceSlices(activeSlices, getSliceHydrationNeedsForView(activeView));
  changed = Boolean(res?.changed);
  return { changed };
}

function triggerBackgroundRevalidate() {
  if (bgRevalidatePromise || inflightRefreshPromise) return;
  bgRevalidatePromise = probeAndSyncChangedSlices()
    .then(async result => {
      const hasOpsChanges = Array.isArray(result?.opsChangedDomains) && result.opsChangedDomains.length > 0;
      if (result && !result.changed && !hasOpsChanges) return;
      const activeTag = document.activeElement?.tagName;
      const isEditingInContent = Boolean(
        document.activeElement &&
        (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT')
      );
      const hasOpenModal = Boolean($('.modal-backdrop:not(.hidden)'));
      const hasSearchValue = $$('#table-search, #contract-search, #stage1-map-search, #vacancy-search, #district-search, input[type="search"]').some(
        inp => Boolean(inp?.value?.trim())
      );
      const autoRefreshViews = new Set(['dashboard', 'invited', 'stage1', 'stage2', 'stage3', 'interview', 'tracking', 'employees', 'contracts', 'contractSettings', 'print']);
      if (!isEditingInContent && !hasOpenModal && !hasSearchValue && !isUserBusyInContent() && !shell.classList.contains('hidden')) {
        if (result?.changed && autoRefreshViews.has(activeView)) {
          if (activeView === 'dashboard') {
            await renderDashboard({
              isDemoMode,
              supabase,
              profile: currentAdminProfile,
              getEmployees: () => employees,
              getLastDelta: () => lastEmployeeDelta,
              setLastDelta: d => { lastEmployeeDelta = d; }
            });
          }
          else if (activeView === 'invited') await renderInvitedView();
          else if (activeView === 'stage1' && !adminRecruitStagesRef?.hasSelectedStage1Ids?.()) await renderStage1();
          else if (activeView === 'stage2') await renderStage2();
          else if (activeView === 'stage3') await renderStage3();
          else if (activeView === 'interview' && !adminRecruitStagesRef?.hasSelectedInterviewIds?.()) await renderInterviewView();
          else if (activeView === 'tracking') await renderTrackingView();
          else if (activeView === 'employees') await renderEmployees();
          else if (activeView === 'contracts') await renderContractsView();
          else if (activeView === 'contractSettings') await renderContractSettings();
          else if (activeView === 'print' && !adminPrintModRef?.hasSelectedPrintIds?.()) await renderPrint();
        } else if (hasOpsChanges && (activeView.startsWith('attendance') || activeView.startsWith('stationery') || activeView === 'attendanceReport' || activeView === 'mealAllowanceReport' || activeView === 'driverSalaryReport' || activeView === 'driverChecksheetReport' || activeView === 'performanceAppraisal' || activeView === 'employeeAssistance')) {
          await loadView(activeView, false);
        }
      }
    })
    .catch(() => {})
    .finally(() => { bgRevalidatePromise = null; });
}

async function refreshData(force = false, options = {}) {
  const targetView = options?.view || activeView || 'dashboard';
  const reqNavSeq = options?.navSeq ?? activeNavSeq;
  const isNavCurrent = () => reqNavSeq === activeNavSeq;
  const reportPct = pct => {
    if (isNavCurrent()) options?.onProgress?.(pct);
  };
  if (isDemoMode) {
    if (!lastDataFetchedAt || force) await seedDemoWorkspaceData();
    loadedSlices = new Set(ALL_RECRUIT_SLICES);
    applicantsHydrationLevel = 'all';
    stage1HydrationLevel = 'full';
    reportPct(95);
    return { changed: true };
  }

  const required = getRequiredSlicesForView(targetView);
  const hydration = getSliceHydrationNeedsForView(targetView);

  if (!force && !lastDataFetchedAt) {
    const cached = await loadCachedWorkspaceSnapshot(targetView);
    if (!isNavCurrent()) return { changed: false, aborted: true };
    if (cached.hit) {
      reportPct(85);
      if (cached.stale || (Date.now() - cached.savedAt) >= DATA_CACHE_TTL_MS) {
        triggerBackgroundRevalidate();
      }
      return { changed: false, fromCache: true };
    }
  }

  // Dashboard fast path: try single-roundtrip summary RPC when full recruitment slices aren't loaded yet.
  if (targetView === 'dashboard' && (!loadedSlices.has('applicants') || force)) {
    if (!force && dashboardBundleSnapshot && dashboardBundleFetchedAt && (Date.now() - dashboardBundleFetchedAt) < DATA_CACHE_TTL_MS) {
      reportPct(95);
      return { changed: false };
    }
    const bundle = await fetchDashboardBundleRpc();
    if (!isNavCurrent()) return { changed: false, aborted: true };
    if (bundle) {
      reportPct(95);
      return { changed: true };
    }
  }

  const missingSlices = force
    ? required
    : required.filter(slice => {
        if (!loadedSlices.has(slice)) return true;
        if (slice === 'applicants' && !hasSufficientApplicantHydration(targetView)) return true;
        if (slice === 'stage1' && !hasSufficientStage1Hydration(targetView)) return true;
        return false;
      });

  if (missingSlices.length) {
    await refreshWorkspaceSlices(missingSlices, {
      ...hydration,
      navSeq: reqNavSeq,
      onProgress: (done, total) => {
        const pct = Math.min(92, Math.round(32 + (done / Math.max(1, total)) * 58));
        reportPct(pct);
      }
    });
    return { changed: isNavCurrent() };
  }

  if (isNavCurrent() && (Date.now() - lastDataFetchedAt) >= DATA_CACHE_TTL_MS) {
    triggerBackgroundRevalidate();
  }
  reportPct(92);
  return { changed: false };
}

const DASHBOARD_SUMMARY_CACHE_KEY = 'hrga_ops_dash_summary_v2';
try { localStorage.removeItem('hrga_ops_dash_summary_v1'); } catch {}

function readCachedDashboardSummary() {
  try {
    const raw = JSON.parse(localStorage.getItem(DASHBOARD_SUMMARY_CACHE_KEY) || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

function writeCachedDashboardSummary(summary) {
  try {
    localStorage.setItem(DASHBOARD_SUMMARY_CACHE_KEY, JSON.stringify(summary || {}));
  } catch {}
}

function applyDashboardOpsSummaryToDom(summary, attWarnIcon) {
  if (!summary || activeView !== 'dashboard') return;
  const drvHeroEl = $('#dash-hero-driver-count');
  if (drvHeroEl) drvHeroEl.textContent = String(summary.driverCount ?? 0);

  const patchCard = (moduleKey, statLine, attentionCount, attentionNote) => {
    const card = content.querySelector(`.dash-module-box[data-module-key="${moduleKey}"]`);
    if (!card) return;
    const count = Number(attentionCount || 0);
    card.classList.toggle('has-attention', count > 0);
    const statEl = card.querySelector('.dash-module-stat');
    if (statEl) statEl.textContent = statLine;

    const topEl = card.querySelector('.dash-module-top');
    if (topEl) {
      let badge = topEl.querySelector('.dash-module-att-badge');
      if (count > 0) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'dash-module-att-badge';
          topEl.append(badge);
        }
        badge.innerHTML = `${attWarnIcon} Attention: ${count}`;
      } else if (badge) {
        badge.remove();
      }
    }

    const glassEl = card.querySelector('.dash-module-glass');
    if (glassEl) {
      let alertEl = glassEl.querySelector('.dash-module-alert');
      if (count > 0 && attentionNote) {
        if (!alertEl) {
          alertEl = document.createElement('p');
          alertEl.className = 'dash-module-alert';
          glassEl.append(alertEl);
        }
        alertEl.textContent = attentionNote;
      } else if (alertEl) {
        alertEl.remove();
      }
    }
  };

  patchCard(
    'staff-attendance',
    `${summary.staffCount || 0} active staff non-driver`,
    summary.staffPendingSelectedDate,
    summary.staffPendingSelectedDate > 0 ? `${summary.staffPendingSelectedDate} pending (${formatDmyDash(summary.staffFocusDate)})` : ''
  );
  patchCard(
    'drivers-command',
    `${summary.driverCount || 0} active drivers · Payroll & Checksheet`,
    summary.driverAnomalyCount,
    summary.driverAnomalyCount > 0 ? `${summary.driverAnomalyCount} attendance anomalies` : ''
  );
  patchCard(
    'vehicle-management',
    `${summary.vehicleCount || 0} active fleet units · ${summary.vehicleScheduleCount || 0} trips`,
    0,
    ''
  );
  patchCard(
    'stationery-atk',
    `${summary.atkItemCount || 0} ATK items · ${summary.atkDraftCount || 0} PR drafts`,
    summary.atkNeedBuyCount || 0,
    (summary.atkNeedBuyCount || 0) > 0 ? `${summary.atkNeedBuyCount} items need restock` : ''
  );
}

async function renderDashboard(opsCtx = null) {
  const useBundleOnly = !loadedSlices.has('applicants') && Boolean(dashboardBundleSnapshot);
  const bundle = useBundleOnly ? dashboardBundleSnapshot : null;
  const total = useBundleOnly ? Number(bundle.totalCandidates || 0) : applicants.length;
  const stage1 = useBundleOnly ? Number(bundle.totalLeads || 0) : stage1Leads.length;
  const hired = useBundleOnly ? Number(bundle.totalEmployees || 0) : employees.filter(e => isEmployeeActive(e)).length;
  const submitted = useBundleOnly
    ? Number(bundle.submittedForms || 0)
    : applicants.filter(a => ['application_submitted', 'disc_completed', 'stage4_pending', 'os_sent', 'hired'].includes(a.stage)).length;

  const baseAttention = useBundleOnly
    ? []
    : buildDashboardAttentionItems({
        employees,
        interviews,
        applicants,
        stage1Leads,
        invitedCandidates,
        contractRequests: [],
        isRootAdmin: isRootAdminAccount(currentAdminProfile)
      });

  const contractQueue = useBundleOnly
    ? {
        expiringCount: Number(bundle.expiringContracts || 0),
        finalInterviewCount: Number(bundle.passFinalInterview || 0),
        rows: new Array(Number(bundle.expiringContracts || 0) + Number(bundle.passFinalInterview || 0))
      }
    : buildContractWorkspaceQueue({
        employees,
        interviews,
        applicants
      });

  const cachedOps = (useBundleOnly && bundle?.opsSummary) ? bundle.opsSummary : readCachedDashboardSummary();
  const activeNonDriverStaffCount = employees.filter(e =>
    isEmployeeActive(e) &&
    !/SOPIR|DRIVER/i.test(String(e.position || '')) &&
    !/SOPIR|DRIVER/i.test(String(e.department || '')) &&
    !/ADMIN/i.test(String(e.employee_no || '')) &&
    !/\bSIKUS\b/i.test(String(e.full_name || ''))
  ).length;
  const activeDriverCount = employees.filter(e =>
    isEmployeeActive(e) &&
    (/SOPIR|DRIVER/i.test(String(e.position || '')) || /SOPIR|DRIVER/i.test(String(e.department || ''))) &&
    !/\bSIKUS\b/i.test(String(e.full_name || ''))
  ).length;
  const baseOpsSummary = {
    staffCount: useBundleOnly ? Number(cachedOps?.staffCount || 0) : activeNonDriverStaffCount,
    staffPendingSelectedDate: Number(cachedOps?.staffPendingSelectedDate || 0),
    staffFocusDate: String(cachedOps?.staffFocusDate || ''),
    driverCount: useBundleOnly ? Number(cachedOps?.driverCount || 0) : activeDriverCount,
    driverAnomalyCount: Number(cachedOps?.driverAnomalyCount || 0),
    vehicleCount: Number(cachedOps?.vehicleCount || 0),
    vehicleScheduleCount: Number(cachedOps?.vehicleScheduleCount || 0),
    atkItemCount: Number(cachedOps?.atkItemCount || 0),
    atkNeedBuyCount: Number(cachedOps?.atkNeedBuyCount || 0),
    atkDraftCount: Number(cachedOps?.atkDraftCount || 0)
  };
  const opsSummary = cachedOps ? { ...baseOpsSummary, ...cachedOps } : baseOpsSummary;

  const recruitmentAttentionCount = useBundleOnly
    ? Number(bundle.recruitmentAttentionCount ?? bundle.leadsRecommended ?? 0)
    : baseAttention
        .filter(it => ['leads-recommended', 'candidates-awaiting-disc', 'candidates-awaiting-interview', 'invited-sync'].includes(it.id))
        .reduce((sum, it) => sum + it.count, 0);

  const pkwtAttentionCount = contractQueue.rows.length;

  const moduleCards = [
    {
      key: 'recruitment',
      title: 'Recruitment',
      reportLabel: 'Tracking & Report',
      targetView: 'tracking',
      imgSrc: 'assets/img/dash_recruitment_grads_1795673203042.jpg',
      imgAlt: 'University graduates celebrating career readiness in bright glass atrium',
      lazyImg: false,
      iconSvg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
      statLine: `${total} candidates · ${stage1} leads · ${submitted} forms`,
      attentionCount: recruitmentAttentionCount,
      attentionNote: recruitmentAttentionCount > 0 ? `${recruitmentAttentionCount} items need follow-up` : ''
    },
    {
      key: 'pkwt-contracts',
      title: 'PKWT & Contracts',
      reportLabel: 'Contracts',
      targetView: 'contracts',
      imgSrc: 'assets/img/dash_pkwt_contracts_1795673205288.jpg',
      imgAlt: 'Clean sunlit oak contract desk with legal agreements and fountain pen',
      lazyImg: false,
      iconSvg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m9 15 2 2 4-4"/></svg>',
      statLine: `${contractQueue.expiringCount} expiring · ${contractQueue.finalInterviewCount} pass interview`,
      attentionCount: pkwtAttentionCount,
      attentionNote: pkwtAttentionCount > 0 ? `${pkwtAttentionCount} PKWT need setup/renewal` : ''
    },
    {
      key: 'staff-attendance',
      title: 'Daily Attendance Conclusion',
      reportLabel: 'Daily Attendance Conclusion',
      targetView: 'attendanceReport',
      imgSrc: 'assets/img/dash_staff_bright_1795673204438.jpg',
      imgAlt: 'Sunlit modern bright corporate workspace desk',
      lazyImg: true,
      iconSvg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
      statLine: `${opsSummary.staffCount} active staff non-driver`,
      attentionCount: opsSummary.staffPendingSelectedDate,
      attentionNote: opsSummary.staffPendingSelectedDate > 0
        ? `${opsSummary.staffPendingSelectedDate} pending (${formatDmyDash(opsSummary.staffFocusDate)})`
        : ''
    },
    {
      key: 'drivers-command',
      title: 'Driver Reports & Checksheets',
      reportLabel: 'Driver Cost Summary',
      targetView: 'driverSalaryReport',
      imgSrc: 'assets/img/dash_drivers_bus_park_1795673204702.jpg',
      imgAlt: 'Luxury white executive charter buses parked neatly in sunlit depot',
      lazyImg: true,
      iconSvg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
      statLine: `${opsSummary.driverCount} active drivers · Payroll & Checksheet`,
      attentionCount: opsSummary.driverAnomalyCount,
      attentionNote: opsSummary.driverAnomalyCount > 0
        ? `${opsSummary.driverAnomalyCount} attendance anomalies`
        : ''
    },
    {
      key: 'vehicle-management',
      title: 'Vehicle Management',
      reportLabel: 'Vehicle Reports',
      targetView: 'vehicleReports',
      imgSrc: 'assets/img/dash_vehicle_supercar_1795673204825.jpg',
      imgAlt: 'Pearl white modern supercar parked at sunlit travertine architectural pavilion',
      lazyImg: true,
      iconSvg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13" rx="2"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>',
      statLine: `${opsSummary.vehicleCount} active fleet units · ${opsSummary.vehicleScheduleCount} trips`,
      attentionCount: 0,
      attentionNote: ''
    },
    {
      key: 'stationery-atk',
      title: 'ATK / Stationery',
      reportLabel: 'Purchase Plan',
      targetView: 'stationeryReports',
      imgSrc: 'assets/img/dash_atk_stationery_1795673206455.jpg',
      imgAlt: 'Bright sunlit organized office stationery supplies and paper reams',
      lazyImg: true,
      iconSvg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
      statLine: `${opsSummary.atkItemCount || 0} ATK items · ${opsSummary.atkDraftCount || 0} PR drafts`,
      attentionCount: opsSummary.atkNeedBuyCount || 0,
      attentionNote: (opsSummary.atkNeedBuyCount || 0) > 0
        ? `${opsSummary.atkNeedBuyCount} items need restock`
        : ''
    }
  ];

  const allowedSet = resolveAllowedViewsForProfile(currentAdminProfile, userMenuPermissions);
  const visibleModuleCards = moduleCards.filter(card => allowedSet.has(card.targetView));

  const todayWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(new Date());
  const todayLabel = `${todayWeekday}, ${formatDmyDash(getLocalTodayIso())}`;

  const attWarnIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

  content.innerHTML = `
    <div class="dashboard-onepage">
      <section class="dashboard-atelier-hero" aria-label="Workspace overview">
        <picture class="img-picture-contents">
          <img class="atelier-hero-img" src="assets/img/interior-atelier-banner.jpg" alt="PT. Mitra Binamandiri Makmur showroom and interior studio" width="1200" height="670" referrerpolicy="no-referrer" fetchpriority="high" decoding="async">
        </picture>
        <div class="atelier-hero-scrim" aria-hidden="true"></div>
        <div class="atelier-hero-content">
          <p class="atelier-hero-kicker">PT. Mitra Binamandiri Makmur · ${esc(todayLabel)}</p>
          <h1 class="atelier-hero-title">Welcome, ${esc(adminDisplayName)}</h1>
          <div class="atelier-hero-meta">
            <span><b>${hired}</b> active employees</span>
            <span aria-hidden="true">·</span>
            <span><b>${total}</b> recorded candidates</span>
            <span aria-hidden="true">·</span>
            <span><b id="dash-hero-driver-count">${opsSummary.driverCount}</b> active drivers</span>
          </div>
        </div>
        <div class="atelier-hero-actions">
          <button type="button" id="refresh-dashboard" class="atelier-reset-btn">Refresh &#8635;</button>
          <button
            type="button"
            id="dashboard-hard-reset-btn"
            class="atelier-reset-btn"
            aria-label="Hapus semua cache dan mulai sesi baru"
          >&#8635; Reset Cache &amp; Sesi Baru</button>
        </div>
      </section>

      <div class="dash-section-head">
        <h2>Operational Modules</h2>
        <span>${visibleModuleCards.length} integrated HR &amp; GA modules</span>
      </div>

      <section class="dashboard-menu-grid" aria-label="Operational Modules">
        ${visibleModuleCards.map(card => {
          return `
          <button type="button" class="dash-module-box ${card.attentionCount > 0 ? 'has-attention' : ''}" data-view="${esc(card.targetView)}" data-module-key="${esc(card.key)}">
            <picture class="img-picture-contents">
              <img class="dash-module-bg" src="${esc(card.imgSrc)}" alt="${esc(card.imgAlt)}" width="760" height="567" referrerpolicy="no-referrer" decoding="async" ${card.lazyImg ? 'loading="lazy"' : 'fetchpriority="high"'}>
            </picture>
            <div class="dash-module-scrim" aria-hidden="true"></div>
            <div class="dash-module-inner">
              <div class="dash-module-top">
                <span class="dash-module-eyebrow">${esc(card.reportLabel)}</span>
                ${card.attentionCount > 0
                  ? `<span class="dash-module-att-badge">${attWarnIcon} Attention: ${card.attentionCount}</span>`
                  : ''}
              </div>
              <div class="dash-module-bottom dash-module-glass">
                <div class="dash-module-headline-row">
                  <div class="dash-module-title-wrap">
                    <span class="dash-module-icon">${card.iconSvg}</span>
                    <div class="dash-module-copy">
                      <h3 class="dash-module-title">${esc(card.title)}</h3>
                      <p class="dash-module-stat">${esc(card.statLine)}</p>
                    </div>
                  </div>
                  <span class="dash-module-cta">Open <span aria-hidden="true">↗</span></span>
                </div>
                ${card.attentionCount > 0 ? `<p class="dash-module-alert">${esc(card.attentionNote)}</p>` : ''}
              </div>
            </div>
          </button>
        `;
        }).join('')}
      </section>
    </div>
  `;

  $$('#admin-content [data-view]').forEach(button => button.addEventListener('click', () => loadView(button.dataset.view)));
  $('#refresh-dashboard')?.addEventListener('click', () => {
    invalidateDataCache();
    opsViewsModuleRef?.invalidateOpsStateCache?.();
    void loadView('dashboard', true);
  });
  $('#dashboard-hard-reset-btn')?.addEventListener('click', async event => {
    const resetBtn = event.currentTarget;
    const { openConfirmDialog } = await loadAdminModalsModule();
    const confirmed = await openConfirmDialog({
      title: 'Hapus Cache & Mulai Sesi Baru?',
      message: 'Semua cache yang membandel (Cache Storage, Service Worker, IndexedDB, localStorage, sessionStorage) serta sesi aktif akan dihapus bersih dan aplikasi dimulai ulang dari awal.',
      confirmLabel: 'Hapus Cache & Mulai Baru',
      danger: true
    });
    if (!confirmed) return;

    const prevLabel = resetBtn.textContent;
    resetBtn.disabled = true;
    resetBtn.textContent = 'Menghapus Cache…';
    try {
      await resetAllBrowserCachesAndStorage({
        onBeforeClear: () => {
          invalidateDataCache();
          workspaceIndexesCache = null;
          opsViewsModuleRef?.invalidateOpsStateCache?.();
          printedContractsMap.clear();
          currentAdminProfile = null;
          currentUserId = null;
        },
        onSignOut: () => (isDemoMode ? null : supabase?.auth?.signOut?.({ scope: 'local' }))
      });
      location.replace(buildFreshReloadUrl(location.href, { preserveDemo: isDemoMode }));
    } catch (error) {
      console.error('Hard cache reset failed:', error);
      resetBtn.disabled = false;
      resetBtn.textContent = prevLabel;
    }
  });

  // Hydrate live operational badges asynchronously only when bundle RPC wasn't used.
  if (!useBundleOnly) {
    const resolvedOpsCtx = opsCtx || {
      isDemoMode,
      supabase,
      profile: currentAdminProfile,
      getEmployees: () => employees
    };
    Promise.resolve().then(async () => {
      const opsMod = await loadOpsViewsModule();
      if (!opsMod?.getDashboardModuleSummary) return;
      const freshOpsSummary = await opsMod.getDashboardModuleSummary(resolvedOpsCtx);
      if (freshOpsSummary && typeof freshOpsSummary === 'object') {
        writeCachedDashboardSummary(freshOpsSummary);
        applyDashboardOpsSummaryToDom(freshOpsSummary, attWarnIcon);
      }
    }).catch(() => {});
  }

  scheduleIdleModulePreload();
}

/* ============================================================================
 * LEAD REGISTER (stage1) — Connected live status synced with Candidate List
 * ============================================================================ */
async function loadPositionList() {
  if (stage2PositionsCache.length) return stage2PositionsCache;
  if (recruitConfigLoaded && Array.isArray(recruitVacancies) && recruitVacancies.length) {
    stage2PositionsCache = extractAllPositionNames(recruitVacancies);
    return stage2PositionsCache;
  }
  if (isDemoMode || !supabase) {
    const stored = readDemoRecruitmentStore();
    const rawVacs = Array.isArray(stored.job_vacancies_config) && stored.job_vacancies_config.length
      ? stored.job_vacancies_config
      : DEFAULT_VACANCIES;
    stage2PositionsCache = extractAllPositionNames(rawVacs);
    return stage2PositionsCache;
  }
  const cached = await cacheGet('positions_list', { maxAgeMs: 10 * 60 * 1000 });
  if (cached?.value?.length && !cached.stale) {
    stage2PositionsCache = cached.value;
    return stage2PositionsCache;
  }
  const { data, error } = await fetchPortalSettingCached(supabase, 'job_vacancies_config', { ttlMs: 120000 });
  if (error) throw error;
  const rawVacs = Array.isArray(data?.value) && data.value.length ? data.value : DEFAULT_VACANCIES;
  stage2PositionsCache = extractAllPositionNames(rawVacs);
  cacheSet('positions_list', stage2PositionsCache).catch(() => {});
  return stage2PositionsCache;
}

/* ============================================================================
 * RECRUITMENT STAGE VIEWS (Lazy-Loaded: Stage 1/2/3, Invited, Interview, Tracking)
 * ============================================================================ */
function buildAdminRecruitStagesCtx() {
  return {
    content,
    isDemoMode,
    supabase,
    currentUserId,
    getCurrentAdminProfile: () => currentAdminProfile,
    getActiveView: () => activeView,
    getDataRevision: () => dataRevision,
    getRecruitConfigRevision: () => recruitConfigRevision,
    getLoadedSlices: () => loadedSlices,
    getSchemaFlags: () => ({
      interviewsTableMissing,
      invitedTableMissing,
      cvScreeningsTableMissing
    }),
    getApplicants: () => applicants,
    setApplicants: list => { applicants = list; },
    getStage1Leads: () => stage1Leads,
    setStage1Leads: list => { stage1Leads = list; },
    getEmployees: () => employees,
    setEmployees: list => { employees = list; },
    getInterviews: () => interviews,
    setInterviews: list => { interviews = list; },
    getInvitedCandidates: () => invitedCandidates,
    setInvitedCandidates: list => { invitedCandidates = list; },
    getDismissedInvitedKeys: () => dismissedInvitedKeys,
    getCvScreenings: () => cvScreenings,
    setCvScreenings: list => { cvScreenings = list; },
    getContractPkwtTypes: () => contractPkwtTypes,
    getRecruitConfig: () => ({
      loaded: recruitConfigLoaded,
      vacancies: recruitVacancies,
      scoringConfig: recruitScoringConfig,
      applySchema: recruitApplySchema,
      permanentMapPins: recruitPermanentMapPins
    }),
    setRecruitActiveTab: val => { recruitActiveTab = val; },
    getStage2PositionsCache: () => stage2PositionsCache,
    loadPositionList,
    loadRecruitmentConfig,
    loadContractWorkspaceState,
    persistPkwtTypeRefs,
    persistDismissedInvitedKeys,
    getActiveUmkThreshold,
    buildContractRecordFromInterview,
    openPkwtForRecord,
    getWorkspaceIndexes,
    invalidateWorkspaceIndexes: () => { workspaceIndexesCache = null; },
    getMemoizedInvitedRows,
    getMemoizedTrackingRows,
    getEmployeeForApplicant,
    getDiscForApplicant,
    getInterviewsForApplicant,
    applicantRowHtml,
    applicationFieldLabel,
    displayApplicationValue,
    candidateBrandBadgeHtml,
    resolveCandidateBrandKey,
    buildMonthPeriodSelectHtml,
    renderPaginationFooter,
    header,
    tableToolbar,
    emptyRow,
    debounce,
    bindSearch,
    bindPrint,
    bindSafeModalClose,
    hydrateSingleApplicantDetail,
    hydrateSingleStage1Detail,
    refreshWorkspaceSlices,
    syncWorkspaceSliceCache,
    bumpDataRevision,
    isMissingSchemaError,
    say,
    loadView,
    loadAdminModalsModule,
    loadLeadMapModule,
    loadPrintModule,
    loadTrackingXlsxClientModule,
    loadApplicantModule
  };
}

async function renderStage1() {
  const { renderStage1View } = await loadAdminRecruitStagesModule();
  return renderStage1View(buildAdminRecruitStagesCtx());
}
async function renderStage2() {
  const { renderStage2View } = await loadAdminRecruitStagesModule();
  return renderStage2View(buildAdminRecruitStagesCtx());
}
async function renderStage3() {
  const { renderStage3View } = await loadAdminRecruitStagesModule();
  return renderStage3View(buildAdminRecruitStagesCtx());
}
async function renderInvitedView() {
  const { renderInvitedViewModule } = await loadAdminRecruitStagesModule();
  return renderInvitedViewModule(buildAdminRecruitStagesCtx());
}
async function renderInterviewView() {
  const { renderInterviewViewModule } = await loadAdminRecruitStagesModule();
  return renderInterviewViewModule(buildAdminRecruitStagesCtx());
}
async function renderTrackingView() {
  const { renderTrackingViewModule } = await loadAdminRecruitStagesModule();
  return renderTrackingViewModule(buildAdminRecruitStagesCtx());
}

/* ============================================================================
 * EMPLOYEE DIRECTORY & CONTRACTS (Lazy-Loaded View Controllers)
 * ============================================================================ */
function buildAdminEmployeesCtx() {
  return {
    content,
    isDemoMode,
    supabase,
    isConfigured,
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    getCurrentAdminProfile: () => currentAdminProfile,
    getEmployees: () => employees,
    setEmployees: list => { employees = list; },
    getApplicants: () => applicants,
    getWorkspaceIndexes,
    invalidateWorkspaceIndexes: () => { workspaceIndexesCache = null; },
    invalidateWorkspaceSlices,
    syncWorkspaceSliceCache,
    bumpDataRevision,
    logWorkspaceActivity,
    header,
    tableToolbar,
    emptyRow,
    renderPaginationFooter,
    bindSearch,
    say,
    loadView,
    loadXlsxLib,
    loadAdminModalsModule,
    loadHrmsSyncLogicModule,
    loadHrmsConnectorConfig,
    saveHrmsConnectorConfig,
    openPkwtForRecord
  };
}

async function renderEmployees() {
  const { renderEmployeesView } = await loadAdminEmployeesModule();
  return renderEmployeesView(buildAdminEmployeesCtx());
}

function buildAdminContractsControllerCtx() {
  return {
    content,
    isDemoMode,
    supabase,
    currentUserId,
    getActiveView: () => activeView,
    getCurrentAdminProfile: () => currentAdminProfile,
    getLoadedSlices: () => loadedSlices,
    getEmployees: () => employees,
    setEmployees: list => { employees = list; },
    getInterviews: () => interviews,
    setInterviews: list => { interviews = list; },
    getApplicants: () => applicants,
    setApplicants: list => { applicants = list; },
    getContractSettings: () => contractSettings,
    setContractSettings: next => { contractSettings = next; },
    getContractHistory: () => contractHistory,
    setContractHistory: next => { contractHistory = next; },
    getContractWorkflowMap: () => contractWorkflowMap,
    setContractWorkflowMap: next => { contractWorkflowMap = next; },
    getContractPkwtTypes: () => contractPkwtTypes,
    setContractPkwtTypes: next => { contractPkwtTypes = next; },
    getContractWorkspaceLoaded: () => contractWorkspaceLoaded,
    setContractWorkspaceLoaded: val => { contractWorkspaceLoaded = Boolean(val); },
    getContractTablesMissing: () => contractTablesMissing,
    setContractTablesMissing: val => { contractTablesMissing = Boolean(val); },
    getPrintedContractsMap: () => printedContractsMap,
    savePrintedContractsMap,
    readSavedContractSettings,
    writeSavedContractSettings,
    refreshWorkspaceSlices,
    invalidateWorkspaceSlices,
    syncWorkspaceSliceCache,
    bumpDataRevision,
    logWorkspaceActivity,
    isMissingSchemaError,
    getActiveUmkThreshold,
    header,
    emptyRow,
    debounce,
    say,
    loadView,
    loadAdminModalsModule,
    loadContractModalModule
  };
}

async function persistPkwtTypeRefs(refs = {}, pkwtType = 'pkwt') {
  const { persistPkwtTypeRefsData } = await loadAdminContractsModule();
  return persistPkwtTypeRefsData(buildAdminContractsControllerCtx(), refs, pkwtType);
}

async function loadContractWorkspaceState(force = false) {
  const { loadContractWorkspaceData } = await loadAdminContractsModule();
  return loadContractWorkspaceData(buildAdminContractsControllerCtx(), force);
}

async function saveContractSettingsState(nextSettings) {
  const { saveContractSettingsData } = await loadAdminContractsModule();
  return saveContractSettingsData(buildAdminContractsControllerCtx(), nextSettings);
}

async function cancelAppliedContract(historyId) {
  const { cancelAppliedContractData } = await loadAdminContractsModule();
  return cancelAppliedContractData(buildAdminContractsControllerCtx(), historyId);
}

function getActiveUmkThreshold() {
  const umk = parseNumericCurrency(contractSettings?.currUmkAmount);
  return umk > 0 ? umk : DEFAULT_CONTRACT_SETTINGS.currUmkAmount;
}

function buildContractRecordFromInterview(intv, cand = null) {
  const app = (intv.applicant_id && applicants.find(a => a.id === intv.applicant_id)) || cand?.applicantRef || null;
  const appData = app?.application_data || {};
  const emp = (intv.applicant_id && employees.find(e => e.applicant_id === intv.applicant_id)) ||
    (intv.assigned_nik && employees.find(e => String(e.employee_no || '').trim().toUpperCase() === String(intv.assigned_nik || '').trim().toUpperCase())) ||
    null;
  return {
    queueKey: intv?.id ? `intv:${intv.id}` : '',
    sourceType: 'final_interview',
    employeeId: emp?.id || null,
    applicantId: intv.applicant_id || null,
    interviewId: intv.id || null,
    fullName: intv.candidate_name || emp?.full_name || app?.full_name || '',
    employeeNik: intv.assigned_nik || emp?.employee_no || '',
    ktpNik: intv.candidate_nik || emp?.ktp_nik || app?.nik || '',
    department: intv.official_department || emp?.department || '',
    position: intv.official_position || emp?.position || intv.applied_position || app?.position || '',
    homeBase: emp?.home_base || 'PASURUAN',
    companyEntity: normalizeCompanyEntity(emp?.company_entity || 'MITRA'),
    address: emp?.address || appData.alamat_asal || appData.domisili || '',
    phone: intv.candidate_whatsapp || emp?.phone || appData.telepon || '',
    salary: intv.salary ?? emp?.salary ?? null,
    salaryTier: intv.salary_tier || emp?.salary_tier || '',
    pkwtType: normalizePkwtType(intv?.pkwt_type || intv?.pkwtType || resolveStoredPkwtType(contractPkwtTypes, {
      interviewId: intv?.id || null,
      employeeId: emp?.id || null,
      applicantId: intv?.applicant_id || null,
      employeeNik: intv?.assigned_nik || emp?.employee_no || ''
    })),
    contractStartDate: intv.contract_start_date || intv.work_start_date || emp?.contract_start_date || '',
    contractEndDate: intv.contract_end_date || emp?.contract_end_date || '',
    durationMonths: intv.contract_duration_months || 12,
    contractNumber: intv.contract_number || '',
    workStartDate: intv.work_start_date || intv.contract_start_date || ''
  };
}

async function openPkwtForRecord(record, existingWorkflow = null) {
  const { openPkwtForRecordData } = await loadAdminContractsModule();
  return openPkwtForRecordData(buildAdminContractsControllerCtx(), record, existingWorkflow);
}

async function renderContractsView(forceRefresh = false) {
  const { renderContractsEntry } = await loadAdminContractsModule();
  return renderContractsEntry(buildAdminContractsControllerCtx(), forceRefresh);
}

/* ============================================================================
 * SYSTEM SETTINGS -> CONTRACT SETTINGS (A. PKWT & B. Contract Cancellation)
 * ============================================================================ */
async function saveContractTemplateOverridesState(nextOverrides) {
  const { saveContractTemplateOverridesData } = await loadAdminContractsModule();
  return saveContractTemplateOverridesData(buildAdminContractsControllerCtx(), nextOverrides);
}

async function renderContractSettings(force = false) {
  const mod = await loadAdminContractSettingsModule();
  await mod.renderContractSettingsView(content, {
    loadContractWorkspaceState,
    getContractSettings: () => contractSettings,
    getContractHistory: () => contractHistory,
    saveContractSettingsState,
    cancelAppliedContract,
    saveContractTemplateOverridesState,
    loadAdminModalsModule,
    loadContractModalModule,
    say
  }, force);
}

/* ============================================================================
 * SYSTEM SETTINGS -> DATA IMPORT (Candidate List & Lead Register XLSX/CSV)
 * ============================================================================ */
function buildOpsCtx(navSeq = activeNavSeq) {
  return {
    isDemoMode,
    supabase,
    profile: currentAdminProfile,
    getEmployees: () => employees,
    getPortalUsers: getPortalUsersForOps,
    getLastDelta: () => lastEmployeeDelta,
    setLastDelta: d => { lastEmployeeDelta = d; },
    getHrmsConfig: loadHrmsConnectorConfig,
    onSaveHrmsConfig: saveHrmsConnectorConfig,
    onHrmsConfigUpdated: cfg => { hrmsConnectorConfig = cfg; },
    getUserMenuPermissions: () => loadUserMenuPermissions(),
    getUserPaScopes: () => loadUserPaScopes(),
    isNavCurrent: () => navSeq === activeNavSeq,
    reportLoadProgress: pct => advanceWorkspaceProgress(pct, navSeq),
    setSubProgress: pct => setWorkspaceLoadProgress(pct),
    finishSubProgress: () => finishWorkspaceProgress(activeNavSeq),
    runWithProgress: async (fn, startPct = 22) => {
      const seq = activeNavSeq;
      setWorkspaceLoadProgress(startPct);
      try {
        return await fn(pct => advanceWorkspaceProgress(pct, seq));
      } finally {
        finishWorkspaceProgress(seq);
      }
    },
    saveUserPaScopesAndMenuPerms: async (nextPaScopes, nextMenuPerms = null) => {
      if (nextMenuPerms) await persistUserMenuPermissions(nextMenuPerms);
      await persistUserPaScopes(nextPaScopes);
      applyAdminProfileUi(currentAdminProfile);
    }
  };
}

async function renderSystemImport(opsCtx = null) {
  const mod = await loadAdminSystemImportModule();
  await mod.renderSystemImportView(content, {
    isDemoMode,
    supabase,
    profile: currentAdminProfile,
    loadXlsxLib,
    loadStationeryLogicModule,
    loadDriverLogicModule,
    loadOpsViewsModule,
    getApplicants: () => applicants,
    setApplicants: next => { applicants = next; },
    getStage1Leads: () => stage1Leads,
    setStage1Leads: next => { stage1Leads = next; },
    getEmployees: () => employees,
    loadRecruitmentConfig,
    getRecruitVacancies: () => recruitVacancies,
    persistRecruitVacancies,
    bumpDataRevision,
    refreshWorkspaceSlices,
    loadView,
    buildOpsCtx,
    say
  }, opsCtx);
}

/* ============================================================================
 * SYSTEM SETTINGS -> RECRUITMENT SETTINGS (/apply & /form Configuration)
 * ============================================================================ */
let recruitActiveTab = 'overview';
let recruitVacancies = normalizeVacancyList(DEFAULT_VACANCIES);
let recruitScoringConfig = normalizeRecruitmentScoringConfig(DEFAULT_RECRUITMENT_SCORING_CONFIG);
let recruitApplySchema = normalizeApplySchema(DEFAULT_APPLY_SCHEMA);
let recruitFormSchema = normalizeStage2Schema(DEFAULT_STAGE2_SCHEMA);
let recruitConfigLoaded = false;
let recruitOcrEnabled = false;
let recruitTemplateError = null;
let recruitPermanentMapPins = FALLBACK_PERMANENT_MAP_PINS.map(p => ({ ...p }));

function readDemoRecruitmentStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_RECRUITMENT_SETTINGS_KEY) || 'null');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeDemoRecruitmentStore(patch) {
  const prev = readDemoRecruitmentStore();
  try {
    localStorage.setItem(DEMO_RECRUITMENT_SETTINGS_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {}
}

function getRecruitApplySources() {
  const srcField = recruitApplySchema.fields.find(f => f.id === 'infoSource');
  return Array.isArray(srcField?.options) && srcField.options.length
    ? srcField.options
    : [...APPLY_INFO_SOURCES];
}

async function loadRecruitmentConfig(force = false, { includeTemplates = false } = {}) {
  const needsTemplates = Boolean(includeTemplates);
  if (recruitConfigLoaded && !force && !needsTemplates) return;
  if (isDemoMode || !supabase) {
    if (!recruitConfigLoaded || force) {
      const stored = readDemoRecruitmentStore();
      recruitVacancies = normalizeVacancyList(Array.isArray(stored.job_vacancies_config) && stored.job_vacancies_config.length ? stored.job_vacancies_config : DEFAULT_VACANCIES);
      recruitScoringConfig = normalizeRecruitmentScoringConfig(stored.recruitment_scoring_config || DEFAULT_RECRUITMENT_SCORING_CONFIG);
      recruitApplySchema = normalizeApplySchema(stored.apply_form_schema || DEFAULT_APPLY_SCHEMA);
      const activeVacPositions = extractActivePositionNames(recruitVacancies);
      const allVacPositions = extractAllPositionNames(recruitVacancies);
      const syncedPositions = activeVacPositions.length ? activeVacPositions : allVacPositions;
      let demoForm = stored.stage2_form_schema || structuredClone(DEFAULT_STAGE2_SCHEMA);
      if (syncedPositions.length) {
        demoForm = { ...demoForm, positions: syncedPositions };
      }
      recruitFormSchema = normalizeStage2Schema(demoForm);
      if (allVacPositions.length) {
        stage2PositionsCache = [...allVacPositions];
      }
      recruitOcrEnabled = stored.ktp_ocr_enabled === true;
      recruitPermanentMapPins = stored.leads_map_permanent_pins === undefined
        ? FALLBACK_PERMANENT_MAP_PINS.map(p => ({ ...p }))
        : (leadMapModRef ? leadMapModRef.resolvePermanentMapPins(stored.leads_map_permanent_pins) : (Array.isArray(stored.leads_map_permanent_pins) ? stored.leads_map_permanent_pins : FALLBACK_PERMANENT_MAP_PINS.map(p => ({ ...p }))));
      recruitConfigLoaded = true;
      recruitConfigRevision += 1;
    }
    if (needsTemplates && adminPrintModRef) {
      await adminPrintModRef.loadPrintTemplates(buildAdminPrintCtx()).catch(() => {});
    }
    recruitTemplateError = null;
    return;
  }

  const configPromise = (!recruitConfigLoaded || force)
    ? supabase
        .from('portal_settings')
        .select('key,value')
        .in('key', ['job_vacancies_config', 'recruitment_scoring_config', 'apply_form_schema', 'stage2_form_schema', 'application_positions', 'ktp_ocr_enabled', 'leads_map_permanent_pins'])
    : Promise.resolve({ data: null, error: null });
  const tplPromise = needsTemplates
    ? loadAdminPrintModule().then(mod => mod.loadPrintTemplates(buildAdminPrintCtx())).catch(err => err)
    : Promise.resolve(recruitTemplateError);

  const [{ data, error }, tplErr] = await Promise.all([configPromise, tplPromise]);
  if (error) throw error;

  if (Array.isArray(data)) {
    const settingsMap = Object.fromEntries(data.map(row => [row.key, row.value]));
    const sbVacancies = Array.isArray(settingsMap.job_vacancies_config) ? settingsMap.job_vacancies_config : [];
    recruitVacancies = normalizeVacancyList(sbVacancies.length ? sbVacancies : DEFAULT_VACANCIES);
    recruitScoringConfig = normalizeRecruitmentScoringConfig(settingsMap.recruitment_scoring_config || DEFAULT_RECRUITMENT_SCORING_CONFIG);
    recruitApplySchema = normalizeApplySchema(settingsMap.apply_form_schema || DEFAULT_APPLY_SCHEMA);

    const activeVacPositions = extractActivePositionNames(recruitVacancies);
    const allVacPositions = extractAllPositionNames(recruitVacancies);
    const syncedPositions = activeVacPositions.length ? activeVacPositions : allVacPositions;
    let baseForm = settingsMap.stage2_form_schema || structuredClone(DEFAULT_STAGE2_SCHEMA);
    if (syncedPositions.length) {
      baseForm = { ...baseForm, positions: syncedPositions };
    }
    recruitFormSchema = normalizeStage2Schema(baseForm);
    if (allVacPositions.length) {
      stage2PositionsCache = [...allVacPositions];
    }
    recruitOcrEnabled = settingsMap.ktp_ocr_enabled === true;
    recruitPermanentMapPins = settingsMap.leads_map_permanent_pins === undefined
      ? FALLBACK_PERMANENT_MAP_PINS.map(p => ({ ...p }))
      : (leadMapModRef ? leadMapModRef.resolvePermanentMapPins(settingsMap.leads_map_permanent_pins) : (Array.isArray(settingsMap.leads_map_permanent_pins) ? settingsMap.leads_map_permanent_pins : FALLBACK_PERMANENT_MAP_PINS.map(p => ({ ...p }))));
    recruitConfigLoaded = true;
    recruitConfigRevision += 1;
  }
  if (needsTemplates) {
    recruitTemplateError = tplErr || null;
  }
}

async function persistRecruitScoringConfig(nextScoring) {
  const clean = normalizeRecruitmentScoringConfig(nextScoring);
  if (isDemoMode || !supabase) {
    writeDemoRecruitmentStore({ recruitment_scoring_config: clean });
  } else {
    const { error } = await savePortalSettingsBatch(supabase, {
      key: 'recruitment_scoring_config',
      value: clean
    });
    if (error) throw error;
  }
  recruitScoringConfig = clean;
  recruitConfigRevision += 1;
  return clean;
}

async function persistRecruitVacancies(nextList) {
  const clean = normalizeVacancyList(nextList);
  if (!clean.length) throw new Error('At least one vacancy is required.');
  const activePositions = extractActivePositionNames(clean);
  if (!activePositions.length) {
    throw new Error('At least one vacancy must stay Active for /apply.');
  }
  const allPositions = extractAllPositionNames(clean);
  const nextFormSchema = normalizeStage2Schema({
    ...(recruitFormSchema || DEFAULT_STAGE2_SCHEMA),
    positions: activePositions
  });
  if (isDemoMode || !supabase) {
    writeDemoRecruitmentStore({
      job_vacancies_config: clean,
      application_positions: allPositions,
      stage2_form_schema: nextFormSchema
    });
  } else {
    const { error } = await savePortalSettingsBatch(supabase, [
      { key: 'job_vacancies_config', value: clean },
      { key: 'application_positions', value: allPositions },
      { key: 'stage2_form_schema', value: nextFormSchema }
    ]);
    if (error) throw error;
  }
  recruitVacancies = clean;
  recruitFormSchema = nextFormSchema;
  stage2PositionsCache = [...allPositions];
  cacheSet('positions_list', stage2PositionsCache).catch(() => {});
  recruitConfigRevision += 1;
}

async function persistRecruitApplySchema(nextSchema) {
  const clean = normalizeApplySchema(nextSchema);
  if (isDemoMode || !supabase) {
    writeDemoRecruitmentStore({ apply_form_schema: clean });
  } else {
    const { error } = await savePortalSettingsBatch(supabase, {
      key: 'apply_form_schema',
      value: clean
    });
    if (error) throw error;
  }
  recruitApplySchema = clean;
  recruitConfigRevision += 1;
}

async function persistRecruitFormSchema(nextSchema) {
  const activePositions = extractActivePositionNames(recruitVacancies.length ? recruitVacancies : DEFAULT_VACANCIES);
  const allPositions = extractAllPositionNames(recruitVacancies.length ? recruitVacancies : DEFAULT_VACANCIES);
  const clean = normalizeStage2Schema({
    ...(nextSchema || {}),
    positions: activePositions.length ? activePositions : allPositions
  });
  if (!clean.infoSources.length) throw new Error('At least one /form information source is required.');

  if (isDemoMode || !supabase) {
    writeDemoRecruitmentStore({
      stage2_form_schema: clean
    });
  } else {
    const { error } = await savePortalSettingsBatch(supabase, [
      { key: 'stage2_form_schema', value: clean }
    ]);
    if (error) throw error;
  }
  recruitFormSchema = clean;
  stage2PositionsCache = [...allPositions];
  recruitConfigRevision += 1;
}

async function persistRecruitPermanentMapPins(nextPins) {
  const { normalizePermanentMapPins } = await loadLeadMapModule();
  const clean = normalizePermanentMapPins(nextPins);
  if (isDemoMode || !supabase) {
    writeDemoRecruitmentStore({ leads_map_permanent_pins: clean });
  } else {
    const { error } = await savePortalSettingsBatch(supabase, {
      key: 'leads_map_permanent_pins',
      value: clean
    });
    if (error) throw error;
  }
  recruitPermanentMapPins = clean;
  recruitConfigRevision += 1;
  return clean;
}

async function renderRecruitmentSettings(force = false) {
  const [mod, printMod] = await Promise.all([
    loadAdminRecruitmentSettingsModule(),
    loadAdminPrintModule()
  ]);
  const printCtx = buildAdminPrintCtx();
  return mod.renderRecruitmentSettingsView(content, {
    isDemoMode,
    supabase,
    say,
    bindSafeModalClose,
    loadAdminModalsModule,
    loadLeadMapModule,
    loadXlsxLib,
    loadPrintTemplates: () => printMod.loadPrintTemplates(printCtx),
    loadRecruitmentConfig: (f = false) => loadRecruitmentConfig(f, { includeTemplates: true }),
    writeDemoRecruitmentStore,
    templateManagerHtml: err => printMod.templateManagerHtml(err),
    bindTemplateManager: (migrationMissing, onUpdated) => printMod.bindTemplateManager(printCtx, migrationMissing, onUpdated),
    getRecruitActiveTab: () => recruitActiveTab,
    setRecruitActiveTab: val => { recruitActiveTab = val; },
    getRecruitConfigRevision: () => recruitConfigRevision,
    getRecruitVacancies: () => recruitVacancies,
    getRecruitScoringConfig: () => recruitScoringConfig,
    getRecruitApplySchema: () => recruitApplySchema,
    getRecruitFormSchema: () => recruitFormSchema,
    getRecruitApplySources,
    getRecruitOcrEnabled: () => recruitOcrEnabled,
    setRecruitOcrEnabled: val => { recruitOcrEnabled = Boolean(val); },
    getRecruitTemplateError: () => recruitTemplateError,
    setRecruitTemplateError: val => { recruitTemplateError = val; },
    getRecruitPermanentMapPins: () => recruitPermanentMapPins,
    persistRecruitScoringConfig,
    persistRecruitVacancies,
    persistRecruitApplySchema,
    persistRecruitFormSchema,
    persistRecruitPermanentMapPins,
    matchTransferredToOsCandidates,
    getTransferredOsData: async (forceSlices = false) => {
      const needed = ['applicants', 'stage1Leads', 'invitedCandidates', 'interviews', 'employees'];
      if (!isDemoMode && supabase) {
        const toLoad = forceSlices ? needed : needed.filter(s => !loadedSlices.has(s));
        if (toLoad.length) {
          await refreshWorkspaceSlices(toLoad).catch(() => {});
        }
      }
      return {
        applicants,
        stage1Leads,
        invitedCandidates,
        interviews,
        employees,
        indexes: getWorkspaceIndexes(),
        todayIso: getLocalTodayIso()
      };
    },
    upsertTransferredToOsInterviews: async ({
      entries = [],
      interviewer = {},
      stage = 'Final Interview',
      interviewDate = ''
    } = {}) => {
      const cleanStage = ['Final Interview', 'HR 1'].includes(stage) ? stage : 'Final Interview';
      const cleanDate = String(interviewDate || getLocalTodayIso()).slice(0, 10);
      const picEmpId = interviewer?.employeeId || null;
      const picNik = String(interviewer?.nik || '').trim();
      const picName = String(interviewer?.name || '').trim();
      if (!picName) throw new Error('Interviewer wajib dipilih atau diisi.');
      const safeEntries = (Array.isArray(entries) ? entries : []).filter(Boolean);
      if (!safeEntries.length) throw new Error('Belum ada kandidat yang dipilih untuk diunggah.');

      const nowIso = new Date().toISOString();
      let savedCount = 0;

      for (let i = 0; i < safeEntries.length; i += 1) {
        const cand = safeEntries[i];
        const existingSameStage = interviews.find(row =>
          row.interview_stage === cleanStage && (
            (cand.applicant_id && String(row.applicant_id || '') === String(cand.applicant_id)) ||
            (cand.stage1_id && String(row.stage1_id || '') === String(cand.stage1_id)) ||
            (!cand.applicant_id && !cand.stage1_id && String(row.candidate_name || '').trim().toLowerCase() === String(cand.candidate_name || '').trim().toLowerCase())
          )
        ) || null;

        const basePayload = {
          source_type: cand.source_type || (cand.applicant_id ? 'applicant' : cand.stage1_id ? 'stage1' : 'manual'),
          applicant_id: cand.applicant_id || null,
          stage1_id: cand.stage1_id || null,
          candidate_name: String(cand.candidate_name || '').trim(),
          candidate_nik: String(cand.candidate_nik || '').trim(),
          candidate_whatsapp: String(cand.candidate_whatsapp || '').trim(),
          applied_position: String(cand.applied_position || '').trim(),
          interview_stage: cleanStage,
          interview_date: cleanDate,
          pic_employee_id: picEmpId,
          pic_nik: picNik,
          pic_name: picName,
          notes: existingSameStage?.notes || 'Uploaded via Transferred to OS Settings',
          decision: 'Transferred to OS',
          rejection_reason_category: '',
          rejection_reason_detail: '',
          work_start_date: null,
          salary: null,
          salary_tier: existingSameStage?.salary_tier || 'umk_or_above',
          contract_duration_months: null,
          contract_start_date: null,
          contract_end_date: null,
          official_position: '',
          official_department: '',
          assigned_nik: '',
          contract_number: '',
          updated_at: nowIso
        };

        if (isDemoMode || !supabase) {
          const savedRow = {
            ...basePayload,
            id: existingSameStage?.id || `intv-os-${Date.now()}-${i}`,
            created_at: existingSameStage?.created_at || nowIso
          };
          const idx = interviews.findIndex(r => String(r.id) === String(savedRow.id));
          if (idx >= 0) interviews[idx] = savedRow;
          else interviews.unshift(savedRow);
        } else {
          if (interviewsTableMissing) {
            throw new Error('Tabel candidate_interviews belum tersedia di database.');
          }
          const persist = body => (existingSameStage?.id
            ? supabase.from('candidate_interviews').update(body).eq('id', existingSameStage.id).select('*').single()
            : supabase.from('candidate_interviews').insert({ ...body, created_by: currentUserId }).select('*').single());

          const { data: savedRow, error } = await persist(basePayload);
          if (error) throw error;
          const finalRow = savedRow || { ...basePayload, id: existingSameStage?.id || `intv-os-${Date.now()}-${i}` };
          const idx = interviews.findIndex(r => String(r.id) === String(finalRow.id));
          if (idx >= 0) interviews[idx] = finalRow;
          else interviews.unshift(finalRow);

          if (cand.applicant_id) {
            const appRef = applicants.find(a => a.id === cand.applicant_id);
            if (appRef && appRef.stage !== 'hired') {
              await supabase.from('applicants')
                .update({ stage: 'os_sent', updated_at: nowIso })
                .eq('id', cand.applicant_id)
                .then(async res => {
                  if (res?.error) {
                    await supabase.from('applicants')
                      .update({ stage: 'stage4_pending', updated_at: nowIso })
                      .eq('id', cand.applicant_id);
                  }
                });
            }
          }
        }

        if (cand.applicant_id) {
          const appIdx = applicants.findIndex(a => String(a.id) === String(cand.applicant_id));
          if (appIdx >= 0 && applicants[appIdx].stage !== 'hired') {
            applicants[appIdx] = { ...applicants[appIdx], stage: 'os_sent', updated_at: nowIso };
          }
        }
        savedCount += 1;
      }

      workspaceIndexesCache = null;
      bumpDataRevision();
      if (!isDemoMode && supabase) {
        void syncWorkspaceSliceCache(['interviews', 'applicants', 'meta']);
      }
      return { savedCount };
    }
  }, force);
}







function readLocalDemoUsers() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_PORTAL_USERS_KEY) || 'null');
    if (Array.isArray(raw) && raw.length) return raw;
  } catch {}
  return [
    { username: 'ST 210608', employee_nik: 'ST 210608', display_name: 'Diana Anita Sari', role: 'Superadmin', last_login: new Date().toISOString(), is_root_admin: true },
    { username: 'ST 250112', employee_nik: 'ST 250112', display_name: 'Hendra Wijaya', role: 'HR Staff', last_login: new Date().toISOString(), is_root_admin: false }
  ];
}

function writeLocalDemoUsers(list = []) {
  try {
    localStorage.setItem(DEMO_PORTAL_USERS_KEY, JSON.stringify(Array.isArray(list) ? list : []));
  } catch {}
}

async function loadUserMenuPermissions(force = false, { backgroundRefresh = false } = {}) {
  if (userMenuPermissionsLoaded && !force) return userMenuPermissions;
  let storedLocal = {};
  let hasStoredLocal = false;
  try {
    const raw = localStorage.getItem(DEMO_USER_MENU_PERMISSIONS_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        storedLocal = normalizeUserMenuPermissions(parsed);
        hasStoredLocal = true;
      }
    }
  } catch {}

  if (isDemoMode || !supabase) {
    userMenuPermissions = storedLocal;
    userMenuPermissionsLoaded = true;
    return userMenuPermissions;
  }

  const refreshFromServer = async () => {
    const { data, error } = await fetchPortalSettingCached(supabase, USER_MENU_PERMISSIONS_KEY, { ttlMs: 120000 });
    if (!error && data?.value && typeof data.value === 'object') {
      const normalized = normalizeUserMenuPermissions(data.value);
      const changed = JSON.stringify(normalized) !== JSON.stringify(userMenuPermissions);
      userMenuPermissions = normalized;
      try {
        localStorage.setItem(DEMO_USER_MENU_PERMISSIONS_KEY, JSON.stringify(userMenuPermissions));
      } catch {}
      return changed;
    }
    return false;
  };

  if (!force && hasStoredLocal && backgroundRefresh) {
    userMenuPermissions = storedLocal;
    userMenuPermissionsLoaded = true;
    void refreshFromServer()
      .then(changed => {
        if (changed && currentAdminProfile) applyAdminProfileUi(currentAdminProfile);
      })
      .catch(() => {});
    return userMenuPermissions;
  }

  try {
    const updated = await refreshFromServer();
    if (!updated && !Object.keys(userMenuPermissions).length) {
      userMenuPermissions = storedLocal;
    }
  } catch {
    userMenuPermissions = storedLocal;
  }
  userMenuPermissionsLoaded = true;
  return userMenuPermissions;
}

async function persistUserMenuPermissions(nextMap = {}) {
  const clean = normalizeUserMenuPermissions(nextMap);
  userMenuPermissions = clean;
  userMenuPermissionsLoaded = true;
  try {
    localStorage.setItem(DEMO_USER_MENU_PERMISSIONS_KEY, JSON.stringify(clean));
  } catch {}
  if (isDemoMode || !supabase) return;
  const { error } = await savePortalSettingsBatch(supabase, {
    key: USER_MENU_PERMISSIONS_KEY,
    value: clean
  });
  if (error) throw error;
}

async function loadUserPaScopes(force = false, { backgroundRefresh = false } = {}) {
  if (userPaScopesLoaded && !force) return userPaScopes;
  let storedLocal = {};
  let hasStoredLocal = false;
  try {
    const raw = localStorage.getItem(DEMO_USER_PA_SCOPES_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        storedLocal = normalizeUserPaScopes(parsed);
        hasStoredLocal = true;
      }
    }
  } catch {}

  if (isDemoMode || !supabase) {
    userPaScopes = storedLocal;
    userPaScopesLoaded = true;
    return userPaScopes;
  }

  const refreshFromServer = async () => {
    const { data, error } = await fetchPortalSettingCached(supabase, USER_PA_SCOPES_KEY, { ttlMs: 120000 });
    if (!error && data?.value && typeof data.value === 'object') {
      const normalized = normalizeUserPaScopes(data.value);
      const changed = JSON.stringify(normalized) !== JSON.stringify(userPaScopes);
      userPaScopes = normalized;
      try {
        localStorage.setItem(DEMO_USER_PA_SCOPES_KEY, JSON.stringify(userPaScopes));
      } catch {}
      return changed;
    }
    return false;
  };

  if (!force && hasStoredLocal && backgroundRefresh) {
    userPaScopes = storedLocal;
    userPaScopesLoaded = true;
    void refreshFromServer()
      .then(changed => {
        if (changed && currentAdminProfile) applyAdminProfileUi(currentAdminProfile);
      })
      .catch(() => {});
    return userPaScopes;
  }

  try {
    const updated = await refreshFromServer();
    if (!updated && !Object.keys(userPaScopes).length) {
      userPaScopes = storedLocal;
    }
  } catch {
    userPaScopes = storedLocal;
  }
  userPaScopesLoaded = true;
  return userPaScopes;
}

async function persistUserPaScopes(nextMap = {}) {
  const clean = normalizeUserPaScopes(nextMap);
  userPaScopes = clean;
  userPaScopesLoaded = true;
  try {
    localStorage.setItem(DEMO_USER_PA_SCOPES_KEY, JSON.stringify(clean));
  } catch {}
  if (isDemoMode || !supabase) return;
  const { error } = await savePortalSettingsBatch(supabase, {
    key: USER_PA_SCOPES_KEY,
    value: clean
  });
  if (error) throw error;
}

/* ============================================================================
 * USER MANAGEMENT & APPLICATION PRINT (Lazy-Loaded Views)
 * ============================================================================ */
function buildAdminUsersCtx() {
  return {
    content,
    isDemoMode,
    supabase,
    getCurrentAdminProfile: () => currentAdminProfile,
    getEmployees: () => employees,
    setEmployees: list => { employees = list; },
    fetchEmployees,
    getPortalUsers: () => portalUsers,
    setPortalUsers: list => { portalUsers = list; },
    loadUserMenuPermissions,
    loadUserPaScopes,
    getUserMenuPermissions: () => userMenuPermissions,
    getUserPaScopes: () => userPaScopes,
    persistUserMenuPermissions,
    persistUserPaScopes,
    readLocalDemoUsers,
    writeLocalDemoUsers,
    isMissingSchemaError,
    applyAdminProfileUi,
    loadAdminModalsModule,
    loadView,
    logWorkspaceActivity,
    say,
    header,
    tableToolbar,
    emptyRow,
    bindSearch
  };
}

async function renderUserManagement() {
  const { renderUserManagementView } = await loadAdminUsersModule();
  return renderUserManagementView(buildAdminUsersCtx());
}

function buildAdminPrintCtx() {
  return {
    content,
    isDemoMode,
    supabase,
    currentUserId,
    getApplicants: () => applicants,
    getWorkspaceIndexes,
    getInterviewsForApplicant,
    getEmployeeForApplicant,
    candidateBrandBadgeHtml,
    resolveCandidateBrandKey,
    buildMonthPeriodSelectHtml,
    hydrateSingleApplicantDetail,
    getDiscForApplicant,
    loadPrintModule,
    bindSafeModalClose,
    loadView,
    setRecruitActiveTab: val => { recruitActiveTab = val; },
    header,
    tableToolbar,
    emptyRow,
    bindSearch,
    renderPaginationFooter,
    say
  };
}

async function renderPrint() {
  const { renderPrintView } = await loadAdminPrintModule();
  return renderPrintView(buildAdminPrintCtx());
}

function bindPrint() {
  const tbody = $('#candidate-rows');
  if (!tbody || tbody.dataset.printBound === '1') return;
  tbody.dataset.printBound = '1';
  tbody.addEventListener('click', event => {
    const button = event.target.closest('[data-print]');
    if (!button) return;
    void loadAdminPrintModule()
      .then(({ triggerPrintForApplicantId }) => triggerPrintForApplicantId(buildAdminPrintCtx(), button.dataset.print, button))
      .catch(error => say(formatAppError(error, 'Unable to load print module.')));
  });
}

function renderPlaceholder(title) {
  content.innerHTML = `<section class="panel placeholder-panel"><div><div class="placeholder-symbol" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg></div><h2>${esc(title || 'Module In Development')}</h2><p>This module is prepared for integrated HR&amp;GA operations.</p></div></section>`;
}

function upsertArrayRowByKey(list, keyField, row, { prepend = true, merge = true } = {}) {
  if (!Array.isArray(list) || !row || typeof row !== 'object') return false;
  const keyVal = row[keyField];
  if (keyVal === undefined || keyVal === null || keyVal === '') return false;
  const idx = list.findIndex(item => item?.[keyField] === keyVal);
  if (idx >= 0) {
    list[idx] = merge ? { ...list[idx], ...row } : row;
  } else if (prepend) {
    list.unshift(row);
  } else {
    list.push(row);
  }
  return true;
}

function removeArrayRowByKey(list, keyField, keyVal) {
  if (!Array.isArray(list) || keyVal === undefined || keyVal === null || keyVal === '') return false;
  const idx = list.findIndex(item => item?.[keyField] === keyVal);
  if (idx < 0) return false;
  list.splice(idx, 1);
  return true;
}

function mapDbContractHistoryRow(row = {}) {
  return {
    id: row.id,
    requestId: row.request_id ?? row.requestId ?? null,
    employeeId: row.employee_id ?? row.employeeId ?? null,
    createdEmployeeId: row.created_employee_id ?? row.createdEmployeeId ?? null,
    applicantId: row.applicant_id ?? row.applicantId ?? null,
    interviewId: row.interview_id ?? row.interviewId ?? null,
    fullName: row.full_name ?? row.fullName ?? '',
    employeeNik: row.employee_nik ?? row.employeeNik ?? '',
    position: row.position ?? '',
    contractNumber: row.contract_number ?? row.contractNumber ?? '',
    docSequence: row.doc_sequence ?? row.docSequence ?? '',
    contractStartDate: row.contract_start_date ?? row.contractStartDate ?? '',
    contractEndDate: row.contract_end_date ?? row.contractEndDate ?? '',
    salary: Number(row.salary ?? 0) || 0,
    status: row.status || 'applied',
    previousSnapshot: row.previous_snapshot ?? row.previousSnapshot ?? {},
    appliedBy: row.applied_by_name ?? row.appliedBy ?? 'Administrator',
    appliedAt: row.created_at ?? row.appliedAt ?? new Date().toISOString(),
    cancelledBy: row.cancelled_by_name ?? row.cancelledBy ?? null,
    cancelledAt: row.cancelled_at ?? row.cancelledAt ?? null
  };
}

function applyRowDeltasToWorkspace(changesByTable = new Map(), { includeFullForm = false } = {}) {
  const patchedSlices = new Set();
  const dirtySlices = new Set();
  const opsChangesMap = new Map();
  let contractTouched = false;
  let contractNeedsReload = false;

  for (const [table, changes] of changesByTable.entries()) {
    if (!Array.isArray(changes) || !changes.length) continue;

    if (table === 'employees') {
      if (!loadedSlices.has('employees')) continue;
      const res = applyRowDeltasToList(employees, changes, { keyField: 'id' });
      if (res.changed) patchedSlices.add('employees');
      if (loadedSlices.has('applicants')) {
        for (const ch of changes) {
          const empAppId = ch?.row?.applicant_id;
          if (empAppId) {
            const appRow = applicants.find(a => a.id === empAppId);
            if (appRow) {
              appRow.employees = ch.op === 'DELETE' ? [] : [{ id: ch.row.id || ch.pk }];
              patchedSlices.add('applicants');
            }
          }
        }
      }
      continue;
    }

    if (table === 'candidate_stage1_applications') {
      if (!loadedSlices.has('stage1')) continue;
      const res = applyRowDeltasToList(stage1Leads, changes, { keyField: 'id' });
      if (res.changed) patchedSlices.add('stage1');
      continue;
    }

    if (table === 'candidate_interviews') {
      if (!loadedSlices.has('interviews')) continue;
      const res = applyRowDeltasToList(interviews, changes, { keyField: 'id' });
      if (res.changed) patchedSlices.add('interviews');
      continue;
    }

    if (table === 'invited_candidates') {
      if (!loadedSlices.has('invited')) continue;
      const res = applyRowDeltasToList(invitedCandidates, changes, { keyField: 'id' });
      if (res.changed) patchedSlices.add('invited');
      continue;
    }

    if (table === 'cv_screenings') {
      if (!loadedSlices.has('screenings')) continue;
      const res = applyRowDeltasToList(cvScreenings, changes, { keyField: 'id' });
      if (res.changed) patchedSlices.add('screenings');
      continue;
    }

    if (table === 'applicants') {
      if (!loadedSlices.has('applicants')) continue;
      const res = applyRowDeltasToList(applicants, changes, {
        keyField: 'id',
        transformRow: (row, prev) => {
          const clean = stripEmbeddedKtpPhoto([row])[0];
          if (includeFullForm && clean?.application_data) {
            clean.application_data = { ...clean.application_data, _fullFormHydrated: true };
          }
          return {
            ...clean,
            disc_submissions: clean.disc_submissions !== undefined ? clean.disc_submissions : (prev?.disc_submissions || []),
            employees: clean.employees !== undefined ? clean.employees : (prev?.employees || [])
          };
        }
      });
      if (res.changed) patchedSlices.add('applicants');
      continue;
    }

    if (table === 'disc_submissions') {
      if (!loadedSlices.has('applicants')) continue;
      for (const ch of changes) {
        if (ch.op === 'DELETE') {
          const pk = String(ch.pk || '');
          const hit = applicants.find(a => {
            const ds = Array.isArray(a.disc_submissions) ? a.disc_submissions[0] : a.disc_submissions;
            return ds && String(ds.id || '') === pk;
          });
          if (hit) {
            hit.disc_submissions = [];
            patchedSlices.add('applicants');
          }
        } else if (ch.row?.applicant_id) {
          const hit = applicants.find(a => a.id === ch.row.applicant_id);
          if (hit) {
            hit.disc_submissions = [{
              id: ch.row.id || ch.pk,
              completed_at: ch.row.completed_at,
              ...(ch.row.answers !== undefined ? { answers: ch.row.answers } : {})
            }];
            patchedSlices.add('applicants');
          } else {
            dirtySlices.add('applicants');
          }
        }
      }
      continue;
    }

    if (table === 'contract_workflow_records') {
      if (contractWorkspaceLoaded) {
        for (const ch of changes) {
          const qKey = String(ch?.row?.queue_key || ch?.pk || '').trim();
          if (!qKey) { contractNeedsReload = true; continue; }
          if (ch.op === 'DELETE' || !ch.row) {
            if (contractWorkflowMap.delete(qKey)) contractTouched = true;
          } else {
            const norm = normalizeContractWorkflowRecord(ch.row);
            if (norm.queueKey) {
              contractWorkflowMap.set(norm.queueKey, norm);
              contractTouched = true;
            }
          }
        }
      }
      continue;
    }

    if (table === 'contract_history') {
      if (contractWorkspaceLoaded) {
        const res = applyRowDeltasToList(contractHistory, changes, {
          keyField: 'id',
          transformRow: row => mapDbContractHistoryRow(row)
        });
        if (res.changed) contractTouched = true;
      }
      continue;
    }

    if (table === 'contract_update_requests') {
      if (contractWorkspaceLoaded) contractNeedsReload = true;
      continue;
    }

    if (table === 'portal_settings') {
      const keys = changes.map(c => c?.row?.key || c?.pk).filter(Boolean);
      if (keys.length) invalidatePortalSettingsCache(keys);
      for (const ch of changes) {
        const k = String(ch?.row?.key || ch?.pk || '');
        const val = ch?.row?.value;
        if (k === 'invited_dismissed_keys' && Array.isArray(val)) {
          dismissedInvitedKeys = val.map(v => String(v || '').trim()).filter(Boolean);
          patchedSlices.add('dismissed');
        } else if ((k === 'job_vacancies_config' || k === 'recruitment_scoring_config')) {
          recruitConfigLoaded = false;
          stage2PositionsCache = [];
        } else if (k === 'contract_settings' && val && typeof val === 'object') {
          contractSettings = { ...DEFAULT_CONTRACT_SETTINGS, ...contractSettings, ...val };
          contractTouched = true;
        } else if (k === 'contract_pkwt_types_v1' && val && typeof val === 'object') {
          contractPkwtTypes = val;
          contractTouched = true;
        } else if (k === 'contract_template_overrides' || k === 'contract_settings_v1') {
          if (contractWorkspaceLoaded) contractNeedsReload = true;
        }
      }
      opsChangesMap.set(table, changes);
      continue;
    }

    opsChangesMap.set(table, changes);
  }

  return {
    patchedSlices,
    dirtySlices,
    opsChangesMap,
    contractTouched,
    contractNeedsReload
  };
}

function applyRealtimeRowEventsToWorkspace(events = []) {
  const patchedSlices = new Set();
  const dirtySlices = new Set();
  const dirtyOpsTables = new Set();
  let contractTouched = false;
  let contractNeedsReload = false;

  for (const evt of events || []) {
    if (!evt || !evt.table) continue;
    const table = evt.table;
    const op = String(evt.eventType || '').toUpperCase();
    const row = evt.newRow && typeof evt.newRow === 'object' ? evt.newRow : null;
    const oldRow = evt.oldRow && typeof evt.oldRow === 'object' ? evt.oldRow : null;

    if (table === 'employees') {
      if (!loadedSlices.has('employees')) continue;
      if (op === 'DELETE' && oldRow?.id) {
        if (removeArrayRowByKey(employees, 'id', oldRow.id)) patchedSlices.add('employees');
      } else if (row?.id && row.employee_no !== undefined) {
        upsertArrayRowByKey(employees, 'id', row);
        patchedSlices.add('employees');
      } else {
        dirtySlices.add('employees');
      }
      continue;
    }

    if (table === 'candidate_stage1_applications') {
      if (!loadedSlices.has('stage1')) continue;
      if (op === 'DELETE' && oldRow?.id) {
        if (removeArrayRowByKey(stage1Leads, 'id', oldRow.id)) patchedSlices.add('stage1');
      } else if (row?.id && row.full_name !== undefined) {
        upsertArrayRowByKey(stage1Leads, 'id', row);
        patchedSlices.add('stage1');
      } else {
        dirtySlices.add('stage1');
      }
      continue;
    }

    if (table === 'candidate_interviews') {
      if (!loadedSlices.has('interviews')) continue;
      if (op === 'DELETE' && oldRow?.id) {
        if (removeArrayRowByKey(interviews, 'id', oldRow.id)) patchedSlices.add('interviews');
      } else if (row?.id && row.applicant_id !== undefined) {
        upsertArrayRowByKey(interviews, 'id', row);
        patchedSlices.add('interviews');
      } else {
        dirtySlices.add('interviews');
      }
      continue;
    }

    if (table === 'invited_candidates') {
      if (!loadedSlices.has('invited')) continue;
      if (op === 'DELETE' && oldRow?.id) {
        if (removeArrayRowByKey(invitedCandidates, 'id', oldRow.id)) patchedSlices.add('invited');
      } else if (row?.id && row.full_name !== undefined) {
        upsertArrayRowByKey(invitedCandidates, 'id', row);
        patchedSlices.add('invited');
      } else {
        dirtySlices.add('invited');
      }
      continue;
    }

    if (table === 'cv_screenings') {
      if (!loadedSlices.has('screenings')) continue;
      if (op === 'DELETE' && oldRow?.id) {
        if (removeArrayRowByKey(cvScreenings, 'id', oldRow.id)) patchedSlices.add('screenings');
      } else if (row?.id && row.screening_date !== undefined) {
        upsertArrayRowByKey(cvScreenings, 'id', row);
        patchedSlices.add('screenings');
      } else {
        dirtySlices.add('screenings');
      }
      continue;
    }

    if (table === 'applicants') {
      if (!loadedSlices.has('applicants')) continue;
      if (op === 'DELETE' && oldRow?.id) {
        if (removeArrayRowByKey(applicants, 'id', oldRow.id)) patchedSlices.add('applicants');
      } else if (row?.id && row.full_name !== undefined) {
        const clean = stripEmbeddedKtpPhoto([row])[0];
        const existingIdx = applicants.findIndex(a => a.id === clean.id);
        if (existingIdx >= 0) {
          const prev = applicants[existingIdx];
          applicants[existingIdx] = {
            ...prev,
            ...clean,
            disc_submissions: prev.disc_submissions,
            employees: prev.employees
          };
        } else {
          applicants.unshift({ ...clean, disc_submissions: [], employees: [] });
        }
        patchedSlices.add('applicants');
      } else {
        dirtySlices.add('applicants');
      }
      continue;
    }

    if (table === 'disc_submissions') {
      if (!loadedSlices.has('applicants')) continue;
      const appId = row?.applicant_id || oldRow?.applicant_id;
      if (appId) {
        const appRow = applicants.find(a => a.id === appId);
        if (appRow) {
          if (op === 'DELETE') {
            appRow.disc_submissions = [];
          } else if (row?.id) {
            appRow.disc_submissions = [{
              id: row.id,
              completed_at: row.completed_at,
              ...(row.answers !== undefined ? { answers: row.answers } : {})
            }];
          }
          patchedSlices.add('applicants');
          continue;
        }
      }
      dirtySlices.add('applicants');
      continue;
    }

    if (table === 'contract_workflow_records') {
      if (contractWorkspaceLoaded) {
        const qKey = String(row?.queue_key || oldRow?.queue_key || '').trim();
        if (op === 'DELETE' && qKey) {
          contractWorkflowMap.delete(qKey);
          contractTouched = true;
        } else if (row && qKey) {
          const norm = normalizeContractWorkflowRecord(row);
          if (norm.queueKey) {
            contractWorkflowMap.set(norm.queueKey, norm);
            contractTouched = true;
          } else {
            contractNeedsReload = true;
          }
        } else {
          contractNeedsReload = true;
        }
      }
      continue;
    }

    if (table === 'contract_history') {
      if (contractWorkspaceLoaded) {
        if (op === 'DELETE' && oldRow?.id) {
          if (removeArrayRowByKey(contractHistory, 'id', oldRow.id)) contractTouched = true;
        } else if (row?.id && (row.employee_id !== undefined || row.employee_nik !== undefined || row.contract_number !== undefined)) {
          upsertArrayRowByKey(contractHistory, 'id', mapDbContractHistoryRow(row));
          contractTouched = true;
        } else {
          contractNeedsReload = true;
        }
      }
      continue;
    }

    if (table === 'contract_update_requests') {
      if (contractWorkspaceLoaded) contractNeedsReload = true;
      continue;
    }

    if (table === 'portal_settings' && row?.key) {
      invalidatePortalSettingsCache([row.key]);
      dirtyOpsTables.add('portal_settings');
      if (row.key === 'contract_settings_v1' || row.key === 'contract_template_overrides') contractNeedsReload = true;
      if (row.key === 'contract_settings' && row.value && typeof row.value === 'object') {
        contractSettings = { ...DEFAULT_CONTRACT_SETTINGS, ...contractSettings, ...row.value };
        contractTouched = true;
      }
      if (row.key === 'contract_pkwt_types_v1' && row.value && typeof row.value === 'object') {
        contractPkwtTypes = row.value;
        contractTouched = true;
      }
      continue;
    }

    dirtyOpsTables.add(table);
  }

  return {
    patchedSlices,
    dirtySlices,
    dirtyOpsTables,
    contractTouched,
    contractNeedsReload
  };
}

const realtimeInvalidator = createRealtimeInvalidator({
  getSupabase: () => supabase,
  isDemoMode: () => isDemoMode,
  onInvalidate: ({ domain, view, tables, events }) => {
    if (!domain || !currentAdminProfile) return;
    const patchRes = Array.isArray(events) && events.length
      ? applyRealtimeRowEventsToWorkspace(events)
      : { patchedSlices: new Set(), dirtySlices: new Set(), dirtyOpsTables: new Set(), contractTouched: false, contractNeedsReload: false };

    if (domain === 'recruit') {
      const sliceMap = {
        applicants: 'applicants',
        candidate_stage1_applications: 'stage1',
        candidate_interviews: 'interviews',
        invited_candidates: 'invited',
        cv_screenings: 'screenings',
        disc_submissions: 'applicants'
      };
      const mappedSlices = tables.map(t => sliceMap[t]).filter(Boolean);
      const invalidSlices = [...new Set([
        ...patchRes.dirtySlices,
        ...mappedSlices.filter(s => !patchRes.patchedSlices.has(s))
      ])];
      if (invalidSlices.length) {
        invalidateWorkspaceSlices(invalidSlices);
      } else if (patchRes.patchedSlices.size) {
        bumpDataRevision();
        lastDataFetchedAt = Date.now();
        void syncWorkspaceSliceCache(['meta', ...patchRes.patchedSlices]);
      }
    } else if (domain === 'employees') {
      if (patchRes.dirtySlices.has('employees') || (!patchRes.patchedSlices.has('employees') && tables.includes('employees'))) {
        invalidateWorkspaceSlices(['employees']);
      } else if (patchRes.patchedSlices.has('employees')) {
        bumpDataRevision();
        lastDataFetchedAt = Date.now();
        void syncWorkspaceSliceCache(['meta', 'employees']);
      }
    } else if (domain === 'contracts') {
      if (patchRes.patchedSlices.has('employees')) {
        bumpDataRevision();
        void syncWorkspaceSliceCache(['meta', 'employees']);
      }
      if (patchRes.contractNeedsReload || (!patchRes.contractTouched && !patchRes.patchedSlices.has('employees'))) {
        contractWorkspaceLoaded = false;
      }
    } else if (domain === 'ops-att') {
      if (patchRes.patchedSlices.has('employees')) {
        bumpDataRevision();
        void syncWorkspaceSliceCache(['meta', 'employees']);
      }
      const opsTables = tables.filter(t => t !== 'employees' || patchRes.dirtySlices.has('employees'));
      if (opsTables.length) {
        if (typeof opsViewsModuleRef?.invalidateOpsTables === 'function') {
          opsViewsModuleRef.invalidateOpsTables(opsTables, { events });
        } else {
          opsViewsModuleRef?.invalidateOpsDomain?.('attendance');
        }
      }
    } else if (domain === 'ops-stationery') {
      if (typeof opsViewsModuleRef?.invalidateOpsTables === 'function') {
        opsViewsModuleRef.invalidateOpsTables(tables, { events });
      } else {
        opsViewsModuleRef?.invalidateOpsDomain?.('stationery');
      }
    } else if (domain === 'ops-driver') {
      if (typeof opsViewsModuleRef?.invalidateOpsTables === 'function') {
        opsViewsModuleRef.invalidateOpsTables(tables, { events });
      } else {
        opsViewsModuleRef?.invalidateOpsDomain?.('driver');
      }
    } else if (domain === 'ops-pa') {
      if (typeof opsViewsModuleRef?.invalidateOpsTables === 'function') {
        opsViewsModuleRef.invalidateOpsTables(tables, { events });
      } else {
        opsViewsModuleRef?.invalidateOpsDomain?.('pa');
      }
    } else if (domain === 'ops-assistance') {
      if (typeof opsViewsModuleRef?.invalidateOpsTables === 'function') {
        opsViewsModuleRef.invalidateOpsTables(tables, { events });
      } else {
        opsViewsModuleRef?.invalidateOpsDomain?.('assistance');
      }
    }

    if (view && view === activeView && !isUserBusyInContent() && !document.hidden) {
      void loadView(activeView, false);
    }
  }
});

/* ============================================================================
 * ROUTING, COLLAPSIBLE SIDEBAR & AUTH
 * ============================================================================ */
function setMobileSidebarOpen(open) {
  if (!sidebarEl || !sidebarBackdrop) return;
  sidebarEl.classList.toggle('is-open', open);
  sidebarBackdrop.classList.toggle('hidden', !open);
  $('#mobile-nav-toggle')?.setAttribute('aria-expanded', String(open));
}

function initSidebarAccordions() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SIDEBAR_STATE_KEY) || '{}') || {}; } catch {}

  $$('[data-collapse-target]').forEach(toggle => {
    const targetId = toggle.dataset.collapseTarget;
    const body = document.getElementById(targetId);
    if (!body) return;
    const isCollapsed = saved[targetId] === true;
    toggle.setAttribute('aria-expanded', String(!isCollapsed));
    body.hidden = isCollapsed;

    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      const nextExpanded = !expanded;
      toggle.setAttribute('aria-expanded', String(nextExpanded));
      body.hidden = !nextExpanded;
      saved[targetId] = !nextExpanded;
      try { localStorage.setItem(SIDEBAR_STATE_KEY, JSON.stringify(saved)); } catch {}
    });
  });

  $('#mobile-nav-toggle')?.addEventListener('click', () => {
    setMobileSidebarOpen(!sidebarEl?.classList.contains('is-open'));
  });
  $('#mobile-nav-close')?.addEventListener('click', () => setMobileSidebarOpen(false));
  sidebarBackdrop?.addEventListener('click', () => setMobileSidebarOpen(false));
}

function resolveInitialViewFromLocation() {
  try {
    const rawHash = String(location.hash || '').replace(/^#/, '').trim();
    if (!rawHash) return 'dashboard';
    const candidate = rawHash.startsWith('view=')
      ? decodeURIComponent(rawHash.slice(5).split('&')[0] || '')
      : rawHash.split('/')[0];
    return candidate && TITLES[candidate] ? candidate : 'dashboard';
  } catch {
    return 'dashboard';
  }
}

function prewarmModuleForView(view) {
  const v = String(view || 'dashboard');
  if (v === 'contractSettings') {
    void loadAdminContractSettingsModule().catch(() => {});
  } else if (v === 'employees') {
    void loadAdminEmployeesModule().catch(() => {});
  } else if (v === 'contracts') {
    void loadAdminContractsModule().catch(() => {});
  } else if (v === 'invited' || v === 'stage1' || v === 'stage2' || v === 'stage3' || v === 'interview' || v === 'tracking') {
    void loadAdminRecruitStagesModule().catch(() => {});
  } else if (v === 'systemImport') {
    void loadAdminSystemImportModule().catch(() => {});
  } else if (v === 'recruitmentSettings' || v === 'settings') {
    void loadAdminRecruitmentSettingsModule().catch(() => {});
    void loadAdminPrintModule().catch(() => {});
  } else if (v === 'print') {
    void loadAdminPrintModule().catch(() => {});
  } else if (v === 'userManagement') {
    void loadAdminUsersModule().catch(() => {});
  } else if (v === 'employeeAssistance') {
    void loadOpsAssistanceModule().catch(() => {});
  } else if (
    v.startsWith('attendance') || v.startsWith('stationery') || v === 'opsSettings' ||
    v === 'vehicleReports' || v === 'performanceAppraisal' || v === 'attendanceReport' ||
    v === 'mealAllowanceReport' || v === 'driverSalaryReport' || v === 'driverChecksheetReport' ||
    v === 'holidayDutyReport'
  ) {
    void loadOpsViewsModule().catch(() => {});
  }
}

let activeNavSeq = 0;
let wsProgressPct = 0;
let wsProgressHideTimer = null;

function setWorkspaceLoadProgress(pct = 0) {
  const bar = document.getElementById('workspace-load-progress');
  const fill = document.getElementById('workspace-load-progress-fill');
  const label = document.getElementById('workspace-load-progress-pct');
  if (!bar || !fill || !label) return;
  clearTimeout(wsProgressHideTimer);
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  wsProgressPct = clamped;
  bar.classList.remove('hidden', 'is-done');
  bar.setAttribute('aria-valuenow', String(clamped));
  fill.style.width = `${clamped}%`;
  label.textContent = `${clamped}%`;
}

function advanceWorkspaceProgress(pct, navSeq = activeNavSeq) {
  if (navSeq !== activeNavSeq) return;
  const next = Math.max(wsProgressPct, Math.min(99, Math.round(Number(pct) || 0)));
  if (next > wsProgressPct) setWorkspaceLoadProgress(next);
}

function finishWorkspaceProgress(navSeq = activeNavSeq) {
  if (navSeq !== activeNavSeq) return;
  setWorkspaceLoadProgress(100);
  const bar = document.getElementById('workspace-load-progress');
  if (!bar) return;
  clearTimeout(wsProgressHideTimer);
  wsProgressHideTimer = setTimeout(() => {
    if (navSeq !== activeNavSeq) return;
    bar.classList.add('is-done');
    wsProgressHideTimer = setTimeout(() => {
      if (navSeq !== activeNavSeq) return;
      bar.classList.add('hidden');
      bar.classList.remove('is-done');
      wsProgressPct = 0;
    }, 150);
  }, 50);
}

function renderInstantOpsSkeleton(viewTitle) {
  content.innerHTML = `<div class="ws-instant-shell">
    <div class="card ops-card">
      <div class="ops-head"><div><h2>${esc(viewTitle)}</h2></div></div>
      <div style="display:grid;gap:10px;margin-top:14px">
        <div class="ws-instant-skel-row" style="width:42%"></div>
        <div class="ws-instant-skel-row" style="width:100%"></div>
        <div class="ws-instant-skel-row" style="width:88%"></div>
      </div>
    </div>
  </div>`;
}

function isUserBusyInContent() {
  const activeEl = document.activeElement;
  if (activeEl && content.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName)) {
    return true;
  }
  if ($('.modal-backdrop:not(.hidden)')) return true;
  return $$('#table-search, #contract-search, #stage1-map-search, #vacancy-search, #district-search, input[type="search"]').some(
    inp => content.contains(inp) && Boolean(inp?.value?.trim())
  );
}

async function loadView(view, forceRefresh = false) {
  if (view === 'paPortal') {
    window.location.assign('./pa/');
    return;
  }
  if (view === 'settings') {
    recruitActiveTab = 'form-fields';
    return loadView('recruitmentSettings', forceRefresh);
  }
  if (view === 'attendanceStaffReports') view = 'attendanceReport';
  else if (view === 'attendanceDriverReports') view = 'driverSalaryReport';
  else if (view === 'attendanceDriverSchedule' || view === 'attendanceDriverManagement') view = 'attendanceStaffManagement';
  const navSeq = ++activeNavSeq;
  adminRecruitStagesRef?.destroyStage1Map?.();
  document.getElementById('ops-atk-modal')?.remove();
  document.getElementById('ops-atk-edit-modal')?.remove();
  document.getElementById('stage1-lead-detail-modal')?.remove();
  document.getElementById('ast-entry-modal')?.remove();
  activeView = view;
  realtimeInvalidator.syncView(view);
  if (typeof history?.replaceState === 'function' && TITLES[view]) {
    const nextHash = `#${view}`;
    if (location.hash !== nextHash && location.hash !== '#top') {
      try { history.replaceState(null, '', nextHash); } catch {}
    }
  }
  setMobileSidebarOpen(false);
  $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  const resolvedTitle = TITLES[view] || 'Dashboard';
  $('#page-title').textContent = resolvedTitle;

  if (!isViewAllowedForProfile(view, currentAdminProfile, userMenuPermissions)) {
    const allowedSet = resolveAllowedViewsForProfile(currentAdminProfile, userMenuPermissions);
    const firstAllowed = [...allowedSet][0];
    if (view === 'dashboard' && firstAllowed && firstAllowed !== 'dashboard') {
      return loadView(firstAllowed, forceRefresh);
    }
    content.innerHTML = `<section class="panel placeholder-panel"><div>
      <div class="placeholder-symbol" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div>
      <h2>Access Restricted</h2>
      <p>Menu ini tidak diaktifkan untuk akun Anda.</p>
      ${firstAllowed ? `<button type="button" class="btn btn-secondary" id="access-go-first">Buka Menu Tersedia</button>` : ''}
    </div></section>`;
    $('#access-go-first')?.addEventListener('click', () => loadView(firstAllowed, false));
    finishWorkspaceProgress(navSeq);
    return;
  }

  setWorkspaceLoadProgress(12);
  const dataViews = new Set([
    'dashboard', 'invited', 'stage1', 'stage2', 'stage3', 'interview', 'tracking',
    'employees', 'contracts', 'contractSettings', 'systemImport', 'print',
    'opsSettings', 'attendanceUpload', 'attendanceCalendar', 'attendanceStaffLeave', 'attendanceStaffHoliday',
    'attendanceStaffManagement', 'attendanceReport', 'mealAllowanceReport', 'driverSalaryReport',
    'driverChecksheetReport', 'holidayDutyReport', 'performanceAppraisal', 'employeeAssistance',
    'stationeryInput', 'stationeryStock', 'stationeryReports', 'stationeryMaterials', 'vehicleReports'
  ]);
  const viewRequired = getRequiredSlicesForView(view);
  const checkViewHasData = () => !forceRefresh && (
    (view === 'dashboard' && dashboardBundleSnapshot && !loadedSlices.has('applicants')) ||
    (viewRequired.every(s => s === 'dismissed' || loadedSlices.has(s)) &&
      (!viewRequired.includes('applicants') || hasSufficientApplicantHydration(view)) &&
      (!viewRequired.includes('stage1') || hasSufficientStage1Hydration(view)))
  );
  let viewHasData = checkViewHasData();

  if (dataViews.has(view) && !viewHasData && !forceRefresh && !isDemoMode) {
    await loadCachedWorkspaceSnapshot(view).catch(() => {});
    if (navSeq !== activeNavSeq) return;
    viewHasData = checkViewHasData();
    advanceWorkspaceProgress(24, navSeq);
  }

  const computeActiveViewSignature = () => {
    if (view === 'dashboard') {
      return dashboardBundleSnapshot
        ? `bundle:${JSON.stringify(dashboardBundleSnapshot)}:${loadedSlices.has('applicants') ? dataRevision : 0}`
        : `dash:${dataRevision}:${employees.length}:${applicants.length}:${stage1Leads.length}`;
    }
    const sliceMap = getSliceStateMap();
    const base = viewRequired.map(s => `${s}:${sliceMap[s]?.sig || '0'}`).join('|');
    return view === 'stage1' ? `${base}|rc:${recruitConfigRevision}` : base;
  };

  const opsCtx = buildOpsCtx(navSeq);
  const resolveOpsDomainForView = v => {
    if (v.startsWith('stationery')) return 'stationery';
    if (v.startsWith('attendanceDriver') || v === 'driverSalaryReport' || v === 'driverChecksheetReport') return 'driver';
    if (v === 'attendanceStaffManagement' || v === 'attendanceStaffReports' || v === 'attendanceReport' || v === 'mealAllowanceReport' || v === 'holidayDutyReport') return 'settings';
    if (v.startsWith('attendance')) return 'attendance';
    if (v === 'vehicleReports') return 'vehicle';
    if (v === 'opsSettings') return 'settings';
    return 'all';
  };
  const needsOpsModule = view.startsWith('attendance') || view.startsWith('stationery') || view === 'opsSettings' || view === 'vehicleReports' || view === 'performanceAppraisal' || view === 'attendanceReport' || view === 'mealAllowanceReport' || view === 'driverSalaryReport' || view === 'driverChecksheetReport' || view === 'holidayDutyReport';

  const renderClientViewImmediate = async (forceContractReload = false) => {
    if (view === 'dashboard') await renderDashboard(opsCtx);
    else if (view === 'invited') await renderInvitedView();
    else if (view === 'stage1') await renderStage1();
    else if (view === 'stage2') await renderStage2();
    else if (view === 'stage3') await renderStage3();
    else if (view === 'interview') await renderInterviewView();
    else if (view === 'tracking') await renderTrackingView();
    else if (view === 'employees') await renderEmployees();
    else if (view === 'contracts') await renderContractsView(forceContractReload);
    else if (view === 'contractSettings') await renderContractSettings(forceRefresh);
    else if (view === 'recruitmentSettings') await renderRecruitmentSettings(forceRefresh);
    else if (view === 'systemImport') await renderSystemImport(opsCtx);
    else if (view === 'print') await renderPrint();
    else if (view === 'userManagement') await renderUserManagement();
  };

  const isClientInstantView = new Set([
    'dashboard', 'invited', 'stage1', 'stage2', 'stage3', 'interview', 'tracking',
    'employees', 'contracts', 'contractSettings', 'recruitmentSettings', 'systemImport', 'print', 'userManagement'
  ]).has(view);

  const shouldRenderCachedClientImmediate = isClientInstantView && (!dataViews.has(view) || viewHasData);
  const beforeViewSig = shouldRenderCachedClientImmediate ? computeActiveViewSignature() : '';
  const opsWarmNoSkeleton = !isClientInstantView && !forceRefresh && Boolean(
    opsViewsModuleRef?.hasWarmOpsView?.(view) || (needsOpsModule && !isDemoMode && hasLocalOpsWarmFlag())
  );

  if (shouldRenderCachedClientImmediate) {
    try {
      await renderClientViewImmediate(false);
    } catch {}
    if (navSeq !== activeNavSeq) return;
    advanceWorkspaceProgress(34, navSeq);
  } else if (!opsWarmNoSkeleton) {
    renderInstantOpsSkeleton(resolvedTitle);
    advanceWorkspaceProgress(28, navSeq);
  } else {
    advanceWorkspaceProgress(28, navSeq);
  }

  const prewarmOpsPromise = needsOpsModule
    ? loadOpsViewsModule().then(mod => {
        if (navSeq !== activeNavSeq) return mod;
        advanceWorkspaceProgress(52, navSeq);
        if (forceRefresh) mod?.invalidateOpsDomain?.(resolveOpsDomainForView(view));
        else void mod?.preloadOpsState?.(opsCtx, {
          domain: resolveOpsDomainForView(view),
          view,
          includeRawEvents: view === 'attendanceUpload' || view === 'attendanceDriverManagement'
        });
        return mod;
      }).catch(() => null)
    : null;

  try {
    if (dataViews.has(view)) {
      const configTask = (view === 'stage1' && (!recruitConfigLoaded || forceRefresh))
        ? loadRecruitmentConfig(forceRefresh).catch(() => {})
        : null;
      const tasks = [refreshData(forceRefresh, {
        view,
        navSeq,
        onProgress: pct => advanceWorkspaceProgress(pct, navSeq)
      })];
      if (prewarmOpsPromise) tasks.push(prewarmOpsPromise);
      if (configTask) tasks.push(configTask);
      await Promise.all(tasks);
      if (navSeq !== activeNavSeq) return;
      advanceWorkspaceProgress(90, navSeq);

      if (isClientInstantView) {
        const shouldRepaint = !shouldRenderCachedClientImmediate || forceRefresh || computeActiveViewSignature() !== beforeViewSig;
        if (shouldRepaint && !isUserBusyInContent()) {
          await renderClientViewImmediate(forceRefresh);
        }
        finishWorkspaceProgress(navSeq);
        return;
      }
    }

    if (navSeq !== activeNavSeq) return;
    if (view === 'opsSettings') await (await loadOpsViewsModule()).renderOpsSettingsView(content, opsCtx);
    else if (view === 'attendanceUpload') await (await loadOpsViewsModule()).renderAttendanceUploadView(content, opsCtx);
    else if (view === 'attendanceCalendar') await (await loadOpsViewsModule()).renderAttendanceCalendarView(content, opsCtx);
    else if (view === 'attendanceStaffLeave') await (await loadOpsViewsModule()).renderStaffLeaveView(content, opsCtx);
    else if (view === 'attendanceStaffHoliday') await (await loadOpsViewsModule()).renderStaffHolidayView(content, opsCtx);
    else if (view === 'attendanceStaffManagement') await (await loadOpsViewsModule()).renderStaffManagementView(content, opsCtx);
    else if (view === 'attendanceReport') await (await loadOpsViewsModule()).renderStaffReportsView(content, opsCtx, { mode: 'absensi' });
    else if (view === 'mealAllowanceReport') await (await loadOpsViewsModule()).renderStaffReportsView(content, opsCtx, { mode: 'uang_makan' });
    else if (view === 'holidayDutyReport') {
      const mod = await loadOpsViewsModule();
      if (typeof mod.renderHolidayDutyReportView === 'function') await mod.renderHolidayDutyReportView(content, opsCtx);
      else await mod.renderStaffReportsView(content, opsCtx, { mode: 'holiday_duty' });
    }
    else if (view === 'performanceAppraisal') await (await loadOpsViewsModule()).renderStaffPerformanceAppraisalView(content, opsCtx);
    else if (view === 'employeeAssistance') await (await loadOpsAssistanceModule()).renderEmployeeAssistanceView(content, opsCtx);
    else if (view === 'driverSalaryReport') await (await loadOpsViewsModule()).renderDriverReportsView(content, opsCtx, { mode: 'upah' });
    else if (view === 'driverChecksheetReport') await (await loadOpsViewsModule()).renderDriverReportsView(content, opsCtx, { mode: 'checksheet' });
    else if (view === 'stationeryInput') await (await loadOpsViewsModule()).renderStationeryInputView(content, opsCtx);
    else if (view === 'stationeryStock') await (await loadOpsViewsModule()).renderStationeryStockView(content, opsCtx);
    else if (view === 'stationeryReports') await (await loadOpsViewsModule()).renderStationeryReportsView(content, opsCtx);
    else if (view === 'stationeryMaterials') await (await loadOpsViewsModule()).renderStationeryMaterialsView(content, opsCtx);
    else if (view === 'vehicleReports') await (await loadOpsViewsModule()).renderVehicleReportsView(content, opsCtx);
    else if (isClientInstantView) { /* already rendered */ }
    else if (TITLES[view]) renderPlaceholder(TITLES[view]);
    else renderPlaceholder('Page not found');
    finishWorkspaceProgress(navSeq);
  } catch (error) {
    console.error('[loadView]', view, error);
    if (navSeq !== activeNavSeq) return;
    finishWorkspaceProgress(navSeq);
    content.innerHTML = `<section class="panel placeholder-panel"><div><div class="placeholder-symbol" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><h2>Unable to load data</h2><p>${esc(formatAppError(error, 'Check your Supabase connection.'))}</p><button id="retry-load" class="btn btn-secondary" style="margin-top:18px">Retry</button></div></section>`;
    $('#retry-load')?.addEventListener('click', () => loadView(view, true));
  }
}

function readCachedSessionProfile() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_PROFILE_KEY) || 'null');
  } catch {
    return null;
  }
}

function writeCachedSessionProfile(profile) {
  try {
    localStorage.setItem(SESSION_PROFILE_KEY, JSON.stringify(profile));
  } catch {}
}

function applyAdminProfileUi(profile) {
  currentAdminProfile = profile;
  currentUserId = profile.userId;
  adminDisplayName = profile.displayName || 'HR Admin';
  const nameEl = $('#admin-name');
  if (nameEl) nameEl.textContent = adminDisplayName;
  const roleEl = $('#admin-role-label');
  if (roleEl) roleEl.textContent = profile.isRootAdmin ? 'Root Admin' : (profile.role || 'Superadmin');

  const allowedSet = resolveAllowedViewsForProfile(profile, userMenuPermissions);
  const paScope = resolvePaScopeForProfile(profile, userMenuPermissions, userPaScopes);
  const paPortalLink = $('#topbar-pa-portal-link');
  if (paPortalLink) {
    paPortalLink.classList.toggle('hidden', !paScope.allowed);
  }
  if (sidebarEl) {
    sidebarEl.querySelectorAll('#admin-nav [data-view]').forEach(btn => {
      const viewName = btn.dataset.view;
      const isAllowed = viewName === 'userManagement'
        ? Boolean(profile.isRootAdmin)
        : allowedSet.has(viewName);
      btn.classList.toggle('hidden', !isAllowed);
    });
    sidebarEl.querySelectorAll('.nav-subgroup-toggle').forEach(toggle => {
      const targetId = toggle.dataset.collapseTarget;
      const body = targetId ? document.getElementById(targetId) : null;
      const hasVisible = Boolean(body && [...body.querySelectorAll('[data-view]')].some(el => !el.classList.contains('hidden')));
      toggle.classList.toggle('hidden', !hasVisible);
      if (body) body.classList.toggle('hidden', !hasVisible);
    });
    sidebarEl.querySelectorAll('.nav-accordion').forEach(groupEl => {
      const hasVisibleBtn = [...groupEl.querySelectorAll('[data-view]')].some(el => !el.classList.contains('hidden'));
      groupEl.classList.toggle('hidden', !hasVisibleBtn);
    });
  }
}

async function resolveAdminProfileFromServer(session) {
  const meta = session?.user?.user_metadata || {};
  let username = meta.username || '';
  let employeeNik = meta.employee_nik || '';
  let displayName = meta.display_name || '';
  let role = 'Superadmin';
  let isRootAdmin = false;

  const rpcProfile = await supabase.rpc('get_my_admin_profile').then(res => res, () => ({ data: null, error: true }));
  const rpcProfileRow = !rpcProfile.error && rpcProfile.data
    ? (Array.isArray(rpcProfile.data) ? rpcProfile.data[0] : (typeof rpcProfile.data === 'object' ? rpcProfile.data : null))
    : null;
  if (rpcProfileRow) {
    username = rpcProfileRow.username || username;
    employeeNik = rpcProfileRow.employee_nik || employeeNik;
    displayName = rpcProfileRow.display_name || displayName;
    role = rpcProfileRow.role || role;
    isRootAdmin = Boolean(rpcProfileRow.is_root_admin);
  }

  if (rpcProfile.error || !displayName) {
    const userRow = await supabase
      .from('admin_users')
      .select('display_name,role')
      .eq('user_id', session.user.id)
      .maybeSingle()
      .then(res => res, () => ({ data: null }));
    if (!displayName && userRow?.data?.display_name) {
      displayName = userRow.data.display_name;
    }
    if (userRow?.data?.role && role === 'Superadmin') {
      role = userRow.data.role;
    }
  }

  displayName = displayName || session.user.email || 'HR Admin';
  isRootAdmin = isRootAdmin || isRootAdminAccount({ username, employeeNik, displayName });

  return {
    userId: session.user.id,
    username,
    employeeNik,
    displayName,
    role,
    isRootAdmin
  };
}

function verifyAdminAccessInBackground(session) {
  const prevPermsSig = JSON.stringify(userMenuPermissions || {});
  const prevPaSig = JSON.stringify(userPaScopes || {});
  Promise.all([
    supabase.rpc('is_portal_admin'),
    resolveAdminProfileFromServer(session),
    loadUserMenuPermissions(true).catch(() => null),
    loadUserPaScopes(true).catch(() => null)
  ]).then(async ([adminCheck, freshProfile]) => {
    if (adminCheck?.error || !adminCheck?.data) {
      await supabase.auth.signOut().catch(() => {});
      localStorage.removeItem(SESSION_PROFILE_KEY);
      shell.classList.add('hidden');
      loginView.classList.remove('hidden');
      $('#login-error').textContent = 'Admin session expired or access is inactive. Please sign in again.';
      return;
    }
    writeCachedSessionProfile(freshProfile);
    const changed = JSON.stringify(freshProfile) !== JSON.stringify(currentAdminProfile);
    const permsChanged = JSON.stringify(userMenuPermissions || {}) !== prevPermsSig;
    const paChanged = JSON.stringify(userPaScopes || {}) !== prevPaSig;
    if (changed || permsChanged || paChanged) {
      applyAdminProfileUi(freshProfile);
    }
    if (changed && activeView === 'userManagement') {
      renderUserManagement().catch(() => {});
    }
  }).catch(() => {});
}

async function openAdmin(session, { fromSessionRestore = false } = {}) {
  const cachedProfile = readCachedSessionProfile();
  const initialRouteView = activeView === 'dashboard' ? resolveInitialViewFromLocation() : activeView;
  if (fromSessionRestore && cachedProfile?.userId === session.user.id) {
    activeView = initialRouteView || 'dashboard';
    prewarmModuleForView(activeView);
    const hasLocalPerms = (() => {
      try {
        return localStorage.getItem(DEMO_USER_MENU_PERMISSIONS_KEY) !== null && localStorage.getItem(DEMO_USER_PA_SCOPES_KEY) !== null;
      } catch { return false; }
    })();
    if (hasLocalPerms) {
      void loadUserMenuPermissions(false, { backgroundRefresh: true }).catch(() => {});
      void loadUserPaScopes(false, { backgroundRefresh: true }).catch(() => {});
      // Synchronously hydrate cached permissions/scopes before shell mount
      try {
        const mp = JSON.parse(localStorage.getItem(DEMO_USER_MENU_PERMISSIONS_KEY) || '{}');
        const ps = JSON.parse(localStorage.getItem(DEMO_USER_PA_SCOPES_KEY) || '{}');
        if (mp && typeof mp === 'object') { userMenuPermissions = normalizeUserMenuPermissions(mp); userMenuPermissionsLoaded = true; }
        if (ps && typeof ps === 'object') { userPaScopes = normalizeUserPaScopes(ps); userPaScopesLoaded = true; }
      } catch {}
    } else {
      await Promise.all([
        loadUserMenuPermissions(false, { backgroundRefresh: true }).catch(() => {}),
        loadUserPaScopes(false, { backgroundRefresh: true }).catch(() => {})
      ]);
    }
    const restoredPaScope = resolvePaScopeForProfile(cachedProfile, userMenuPermissions, userPaScopes);
    if (!cachedProfile.isRootAdmin && restoredPaScope.paOnly && activeView === 'dashboard') {
      window.location.replace('./pa/');
      return;
    }
    applyAdminProfileUi(cachedProfile);
    loginView.classList.add('hidden');
    shell.classList.remove('hidden');
    realtimeInvalidator.resume(activeView);
    await loadView(activeView, false);
    verifyAdminAccessInBackground(session);
    scheduleIdleOpsPrewarm();
    void loadOpsViewsModule().then(mod => mod?.initOpsOutboxAutoFlush?.(() => buildOpsCtx(activeNavSeq))).catch(() => {});
    return;
  }

  const targetView = initialRouteView || 'dashboard';
  activeView = targetView;
  prewarmModuleForView(targetView);
  const prewarmDashboard = targetView === 'dashboard'
    ? fetchDashboardBundleRpc().catch(() => null)
    : Promise.resolve(null);
  void prewarmDashboard;

  const [{ data: isAdmin, error }, profile] = await Promise.all([
    supabase.rpc('is_portal_admin'),
    resolveAdminProfileFromServer(session),
    loadUserMenuPermissions(true).catch(() => {}),
    loadUserPaScopes(true).catch(() => {})
  ]);
  if (error) {
    dashboardBundleSnapshot = null;
    dashboardBundleFetchedAt = 0;
    await supabase.auth.signOut();
    throw new Error('Signed in, but admin access verification failed.');
  }
  if (!isAdmin) {
    dashboardBundleSnapshot = null;
    dashboardBundleFetchedAt = 0;
    await supabase.auth.signOut();
    throw new Error('Signed in, but HR workspace privileges are not active for this account.');
  }
  writeCachedSessionProfile(profile);
  const paScope = resolvePaScopeForProfile(profile, userMenuPermissions, userPaScopes);
  if (!profile.isRootAdmin && paScope.paOnly && targetView === 'dashboard') {
    window.location.replace('./pa/');
    return;
  }
  applyAdminProfileUi(profile);
  loginView.classList.add('hidden');
  shell.classList.remove('hidden');
  realtimeInvalidator.resume(targetView);
  await loadView(targetView, false);
  scheduleIdleOpsPrewarm();
  void loadOpsViewsModule().then(mod => mod?.initOpsOutboxAutoFlush?.(() => buildOpsCtx(activeNavSeq))).catch(() => {});
}

$('#toggle-pin-visibility')?.addEventListener('click', () => {
  const input = $('#login-pin');
  const btn = $('#toggle-pin-visibility');
  if (!input || !btn) return;
  const visible = input.type === 'text';
  input.type = visible ? 'password' : 'text';
  btn.setAttribute('aria-pressed', String(!visible));
  btn.setAttribute('aria-label', visible ? 'Show PIN' : 'Hide PIN');
  btn.innerHTML = visible
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
});

let adminLoginPrewarmed = false;
function prewarmAdminLoginFunction() {
  if (adminLoginPrewarmed || isDemoMode || !isConfigured || !SUPABASE_URL) return;
  adminLoginPrewarmed = true;
  try {
    fetch(`${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/admin-login`, {
      method: 'OPTIONS',
      keepalive: true
    }).catch(() => {});
  } catch {}
}
$('#login-user')?.addEventListener('focus', prewarmAdminLoginFunction, { once: true });
$('#login-pin')?.addEventListener('focus', prewarmAdminLoginFunction, { once: true });

$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const rawUser = $('#login-user').value.trim();
  const pin = $('#login-pin').value.trim();
  const errorBox = $('#login-error');
  const button = event.currentTarget.querySelector('button[type="submit"]');
  errorBox.textContent = '';

  if (!isConfigured) { errorBox.textContent = 'Supabase configuration is missing.'; return; }
  if (!validateLoginIdentifier(rawUser)) {
    errorBox.textContent = 'Please enter a valid Employee NIK (at least 3 characters).';
    return;
  }
  if (!validatePin(pin)) {
    errorBox.textContent = 'PIN must be 4–12 numeric digits.';
    return;
  }

  const normalizedUser = normalizeLoginIdentifier(rawUser);
  window.__hrgaLoginInFlight = true;
  button.disabled = true;
  button.textContent = 'Checking…';
  try {
    const controller = new AbortController();
    const loginTimer = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/admin-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_PUBLISHABLE_KEY
        },
        body: JSON.stringify({ username: normalizedUser, pin }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(loginTimer);
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.session?.access_token || !result.session?.refresh_token) {
      throw new Error(result.error || 'Invalid Employee NIK or PIN.');
    }

    const { data, error } = await supabase.auth.setSession({
      access_token: result.session.access_token,
      refresh_token: result.session.refresh_token
    });
    if (error) throw error;
    await openAdmin(data.session, { fromSessionRestore: false });
    logWorkspaceActivity({
      module: 'auth',
      action: 'login',
      status: 'success',
      target_type: 'admin_session',
      target_id: normalizedUser,
      summary: `Login workspace (${normalizedUser})`
    });
    $('#login-pin').value = '';
  } catch (error) {
    console.error('NIK/PIN login failed:', error);
    logWorkspaceActivity({
      module: 'auth',
      action: 'login_failed',
      status: 'failed',
      target_type: 'admin_session',
      target_id: normalizedUser,
      summary: `Login gagal (${normalizedUser})`,
      error_message: formatAppError(error, 'Sign in failed.')
    }, { isDemoMode, supabase, profile: { username: normalizedUser, employeeNik: normalizedUser, displayName: normalizedUser } });
    errorBox.textContent = formatAppError(error, 'Sign in failed. Please check your Employee NIK and PIN.');
  } finally {
    window.__hrgaLoginInFlight = false;
    button.disabled = false;
    button.textContent = 'Sign In ↗';
  }
});

$('#admin-nav').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (button) loadView(button.dataset.view);
});

$('#logout-btn').addEventListener('click', () => {
  const actorSnapshot = currentAdminProfile ? { ...currentAdminProfile } : null;
  const logBeforeSignOut = actorSnapshot
    ? Promise.race([
        loadActivityLogModule().then(mod => mod.recordWorkspaceActivity(
          { isDemoMode, supabase, profile: actorSnapshot },
          {
            module: 'auth',
            action: 'logout',
            status: 'success',
            target_type: 'admin_session',
            target_id: String(actorSnapshot.employeeNik || actorSnapshot.username || ''),
            summary: `Logout workspace (${actorSnapshot.displayName || actorSnapshot.username || 'Admin'})`
          }
        )),
        new Promise(resolve => setTimeout(resolve, 900))
      ]).catch(() => {})
    : Promise.resolve();
  localStorage.removeItem(SESSION_PROFILE_KEY);
  try {
    localStorage.removeItem('hrga_ops_warm_v1');
    localStorage.removeItem('hrga_pa_portal_profile_v1');
    localStorage.removeItem('hrga_pa_portal_perms_v1');
  } catch {}
  idleOpsPrewarmStarted = false;
  lastContractsWatermarkSig = '';
  realtimeInvalidator.stop();
  invalidateDataCache();
  workspaceIndexesCache = null;
  opsViewsModuleRef?.invalidateOpsStateCache?.();
  adminPrintModRef?.resetPrintState?.();
  adminRecruitStagesRef?.resetRecruitStageUiState?.();
  currentAdminProfile = null;
  currentUserId = null;
  applicants = [];
  stage1Leads = [];
  employees = [];
  interviews = [];
  invitedCandidates = [];
  cvScreenings = [];
  portalUsers = [];
  contractHistory = [];
  contractWorkflowMap = new Map();
  contractPkwtTypes = {};
  activeView = 'dashboard';
  shell.classList.add('hidden');
  loginView.classList.remove('hidden');
  $('#login-pin').value = '';
  const loginButton = $('#login-form button[type="submit"]');
  if (loginButton) { loginButton.disabled = false; loginButton.textContent = 'Sign In ↗'; }
  void logBeforeSignOut.finally(() => {
    supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
  });
  invalidatePortalSettingsCache();
  clearAllWorkspaceCache({ preserveOutbox: true }).catch(() => {});
});

function setupPwaInstallAndAutoUpdate() {
  const installBtns = [...document.querySelectorAll('[data-pwa-install]')];
  const updateBanner = $('#pwa-update-banner');
  const isStandalone = () =>
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true;
  const isIOSDevice = () => /iphone|ipad|ipod/i.test(window.navigator?.userAgent || '');

  const syncInstallButtons = () => {
    const installed = isStandalone() || window.__hrgaPwaInstalled === true;
    installBtns.forEach(btn => btn.classList.toggle('hidden', installed));
  };
  syncInstallButtons();

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    window.__hrgaDeferredInstallPrompt = event;
    syncInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    window.__hrgaPwaInstalled = true;
    window.__hrgaDeferredInstallPrompt = null;
    syncInstallButtons();
    say('Aplikasi berhasil diinstall.');
  });

  installBtns.forEach(btn => {
    btn.addEventListener('click', async () => {
      const deferred = window.__hrgaDeferredInstallPrompt;
      if (deferred && typeof deferred.prompt === 'function') {
        try {
          await deferred.prompt();
          const choice = await deferred.userChoice;
          if (choice?.outcome === 'accepted') {
            window.__hrgaPwaInstalled = true;
            window.__hrgaDeferredInstallPrompt = null;
            syncInstallButtons();
            say('Aplikasi sedang diinstall…');
            return;
          }
        } catch {}
      }
      const { openPwaInstallGuideModal } = await loadAdminModalsModule();
      openPwaInstallGuideModal({ isIOS: isIOSDevice() });
    });
  });

  const baseBuild = document.querySelector('meta[name="pk-build"]')?.content || '';
  const metaAssetVer = document.querySelector('meta[name="pk-asset-version"]')?.content?.trim() || '';
  const ASSET_VER_KEY = 'hrga-deployed-asset-version';
  const currentBuild = (() => {
    if (metaAssetVer && metaAssetVer !== baseBuild) return metaAssetVer;
    try {
      return localStorage.getItem(ASSET_VER_KEY) || metaAssetVer || baseBuild;
    } catch {
      return metaAssetVer || baseBuild;
    }
  })();
  let updateTriggered = false;
  let updateChannel = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      updateChannel = new BroadcastChannel('hrga-app-updates');
      updateChannel.addEventListener('message', event => {
        const nextVer = String(event.data?.version || '').trim();
        if (nextVer && currentBuild && nextVer !== currentBuild) {
          void triggerClientAppUpdate(nextVer, false);
        }
      });
    }
  } catch {}

  const triggerClientAppUpdate = async (nextVersion, broadcast = true) => {
    if (updateTriggered || !currentBuild) return;
    const targetVer = String(nextVersion || '').trim();
    if (!targetVer || !hasBuildMismatch(currentBuild, targetVer)) return;
    updateTriggered = true;
    try { localStorage.setItem(ASSET_VER_KEY, targetVer); } catch {}
    if (broadcast && updateChannel) {
      try { updateChannel.postMessage({ type: 'NEW_VERSION', version: targetVer }); } catch {}
    }
    if (updateBanner) {
      updateBanner.classList.remove('hidden');
    }
    setTimeout(() => {
      void performLoopSafeReload({
        currentBuild,
        nextVersion: targetVer,
        currentHref: location.href,
        preserveDemo: true
      });
    }, 650);
  };

  let lastRemotePollAt = 0;
  const pollRemoteVersion = async (force = false) => {
    if (document.hidden || navigator.onLine === false || window.__hrgaLoginInFlight) return;
    const now = Date.now();
    if (!force && now - lastRemotePollAt < 15000) return;
    lastRemotePollAt = now;
    try {
      const remote =
        (await fetchServerAssetVersion({ versionUrl: './api/version' })) ||
        (await fetchStaticDeployVersion({ versionUrl: './version.json' }));
      if (remote && hasBuildMismatch(currentBuild, remote)) {
        await triggerClientAppUpdate(remote.assetVersion, true);
      }
    } catch {}
  };

  window.addEventListener('focus', () => void pollRemoteVersion(false));
  window.addEventListener('online', () => void pollRemoteVersion(true));
  setInterval(() => {
    if (!document.hidden && navigator.onLine !== false) void pollRemoteVersion(false);
  }, 60000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type === 'SW_UPDATED' && event.data?.version) {
        void triggerClientAppUpdate(event.data.version, true);
      }
    });
  }
}

async function init() {
  initSidebarAccordions();
  setupPwaInstallAndAutoUpdate();
  if (isDemoMode) {
    activeView = resolveInitialViewFromLocation();
    prewarmModuleForView(activeView);
    void loadHrmsConnectorConfig().catch(() => {});
    await Promise.all([
      loadUserMenuPermissions(true).catch(() => {}),
      loadUserPaScopes(true).catch(() => {})
    ]);
    const demoNonRoot = (() => {
      try { return new URLSearchParams(location.search).get('nonroot') === '1'; }
      catch { return false; }
    })();
    applyAdminProfileUi(demoNonRoot
      ? {
          userId: 'demo-staff',
          username: 'ST 250112',
          employeeNik: 'ST 250112',
          displayName: 'Hendra Wijaya',
          role: 'HR Staff',
          isRootAdmin: false
        }
      : {
          userId: 'demo-admin',
          username: 'ST 210608',
          employeeNik: 'ST 210608',
          displayName: 'Diana Anita Sari',
          role: 'Superadmin',
          isRootAdmin: true
        });
    await seedDemoWorkspaceData();
    loginView.classList.add('hidden');
    shell.classList.remove('hidden');
    await loadView(activeView || 'dashboard', false);
    return;
  }
  if (!isConfigured) {
    $('#login-error').textContent = 'Set Project URL and Publishable key in assets/js/config.js.';
    return;
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    try { await openAdmin(session, { fromSessionRestore: true }); }
    catch (error) { $('#login-error').textContent = formatAppError(error, 'Sign in session failed.'); }
  }
}

init().finally(() => {
  document.documentElement.dataset.adminReady = 'true';
});
