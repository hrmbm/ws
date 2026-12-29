import { $, $$, esc, formatAppError, parseSortableDateMs, renderChunkedRows, getVisibleTableRowCheckboxes, isDataTableRowVisible } from '../../core/common.js?v=20261124-hrga-workspace-22';
import { DEMO_KEYS, DEMO_STAGE1_SEED_IDS, writeDemoJson } from '../../core/demo-adapter.js?v=20261124-hrga-workspace-22';
import {
  INTERVIEW_STAGES,
  INTERVIEW_STAGE_LABELS,
  DEFAULT_INTERVIEW_PICS,
  findDefaultInterviewer,
  resolveInviteStatusTone,
  getInterviewDecisionsForStage,
  normalizeInterviewDecision,
  normalizeLeadRecommendation,
  buildDuplicateCandidatePayload,
  buildDuplicatedDiscPayload,
  buildDuplicatedInterviewPayloads,
  buildDuplicatedInvitePayload,
  deriveCandidateProgress,
  resolveLeadUnifiedStatus,
  findMatchingApplicantForLead,
  mergeCvScreeningsWithAuto,
  aggregateCvScreeningBySource,
  resolveCvScreeningDate,
  filterTrackingRowsByDateRange,
  formatDateRangeLabel,
  buildRecruitmentConclusionSummary,
  buildConclusionSummaryFromTrackingRows,
  normalizeEmployeeRecordUppercase,
  formatDmyDash,
  isRootAdminAccount,
  paginateRows,
  stripAddressTypePrefix,
  findStage1LeadById,
  deleteStage1LeadRemote,
  getLocalTodayIso,
  getLocalCurrentMonthKey,
  getMonthDateBounds,
  collectAvailableMonthKeys,
  detectMonthKeyFromDateRange,
  filterRecordsByMonthPeriod,
  buildCandidateWhatsAppHref,
  buildStage1WhatsAppFinalInterviewPayload,
  extractLeadQaAnswers
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import { normalizeSalaryTier, resolveStoredPkwtType } from '../../features/contracts/contract-logic.js?v=20261124-hrga-workspace-22';
import { DEFAULT_VACANCIES, normalizeDistrictToken, recalculateLeadScore } from '../../features/recruitment/vacancy-logic.js?v=20261124-hrga-workspace-22';

const STAGE1_GEOCODE_CACHE_KEY = 'hrga_stage1_geocode_cache_v1';
const INITIAL_PERIOD_MONTH = getLocalCurrentMonthKey();

let invitedPeriodMonth = INITIAL_PERIOD_MONTH;
let invitedActiveCard = 'invited';
let stage1PeriodMonth = INITIAL_PERIOD_MONTH;
let stage2PeriodMonth = INITIAL_PERIOD_MONTH;
let stage3PeriodMonth = INITIAL_PERIOD_MONTH;
let interviewPeriodMonth = INITIAL_PERIOD_MONTH;
let interviewActiveStage = INTERVIEW_STAGES[0];
let interviewSearchQuery = '';
let trackingPeriodMonth = INITIAL_PERIOD_MONTH;
let cvScreeningDateRange = getMonthDateBounds(INITIAL_PERIOD_MONTH);
let trackingDateRange = getMonthDateBounds(INITIAL_PERIOD_MONTH);
let stage1ActiveCard = 'record';
let stage1MapFilters = { query: '', position: '', city: '', tone: '' };
let stage1MapInstance = null;
let leafletModulePromise = null;
let stage1GeocodeInFlight = false;

let editingApplicantId = null;
let adminEditorBinding = null;

const leadScoreMemo = new WeakMap();
const interviewRowSearchCache = new WeakMap();
const selectedStage1Ids = new Set();
const selectedInterviewIds = new Set();
let stage2FieldKeysMemo = null;
let unifiedInterviewCandidatesMemo = null;
let interviewByIdMapMemo = null;

export function hasSelectedStage1Ids() {
  return selectedStage1Ids.size > 0;
}

export function hasSelectedInterviewIds() {
  return selectedInterviewIds.size > 0;
}

export function resetRecruitStageUiState() {
  destroyStage1Map();
  const curMonth = getLocalCurrentMonthKey();
  invitedPeriodMonth = curMonth;
  invitedActiveCard = 'invited';
  stage1PeriodMonth = curMonth;
  stage2PeriodMonth = curMonth;
  stage3PeriodMonth = curMonth;
  interviewPeriodMonth = curMonth;
  interviewActiveStage = INTERVIEW_STAGES[0];
  interviewSearchQuery = '';
  trackingPeriodMonth = curMonth;
  cvScreeningDateRange = { startDate: '', endDate: '' };
  trackingDateRange = { startDate: '', endDate: '' };
  stage1ActiveCard = 'record';
  stage1MapFilters = { query: '', position: '', city: '', tone: '' };
  editingApplicantId = null;
  adminEditorBinding = null;
  selectedStage1Ids.clear();
  selectedInterviewIds.clear();
  stage2FieldKeysMemo = null;
  unifiedInterviewCandidatesMemo = null;
  interviewByIdMapMemo = null;
}

const ALL_BULK_INTERVIEW_DECISIONS = [
  ...new Set(
    INTERVIEW_STAGES.flatMap(st => getInterviewDecisionsForStage(st))
      .filter(d => d !== 'Accepted')
  )
];

function buildBulkTransferDecisionOptionsHtml(selectedStage = '') {
  const list = selectedStage
    ? getInterviewDecisionsForStage(selectedStage).filter(d => !(selectedStage === 'Final Interview' && d === 'Accepted'))
    : ALL_BULK_INTERVIEW_DECISIONS;
  return `<option value="">Update status…</option>${list.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}`;
}

/* ============================================================================
 * STAGE 1 — LEAD REGISTER & GEOSPATIAL MAP
 * ============================================================================ */
function getLeadScoreDisplay(row, ctx) {
  const { vacancies, scoringConfig } = ctx.getRecruitConfig();
  const recruitConfigRevision = ctx.getRecruitConfigRevision();
  if (row && typeof row === 'object') {
    const memo = leadScoreMemo.get(row);
    if (
      memo &&
      memo.rev === recruitConfigRevision &&
      memo.pos === row.position &&
      memo.rec === row.recommendation &&
      memo.exp === row.experience_details
    ) {
      return memo.display;
    }
  }
  const activeVacancies = Array.isArray(vacancies) && vacancies.length ? vacancies : DEFAULT_VACANCIES;
  const sc = recalculateLeadScore(row, activeVacancies, scoringConfig);
  const display = (!sc || typeof sc !== 'object' || sc.totalScore === undefined)
    ? {
        html: '<span class="status-pill muted">—</span>',
        searchText: '',
        scoring: null
      }
    : (() => {
        const pts = Number(sc.totalScore || 0);
        const maxPts = Number(sc.maxScore || 0);
        const pct = Number(sc.percentageScore ?? (maxPts > 0 ? Math.round((pts / maxPts) * 100) : 0));
        const qualified = Boolean(sc.recommended);
        const disqualified = Boolean(sc.disqualified);
        const badgeTone = disqualified ? 'gray' : (qualified ? (sc.needsReview ? 'blue' : 'green') : 'gold');
        const badgeLabel = disqualified ? 'Disqualified' : (qualified ? (sc.needsReview ? 'Lulus · Review' : 'Qualified') : 'Below Min');
        return {
          html: `<div class="score-cell-stack"><span><b>${esc(pts)}</b>/${esc(maxPts)} (${esc(pct)}%)</span><span class="status-pill ${badgeTone}">${badgeLabel}</span></div>`,
          searchText: `${pts} ${maxPts} ${pct}% ${badgeLabel}`,
          scoring: sc
        };
      })();
  if (row && typeof row === 'object') {
    leadScoreMemo.set(row, {
      rev: recruitConfigRevision,
      pos: row.position,
      rec: row.recommendation,
      exp: row.experience_details,
      display
    });
  }
  return display;
}

function readStage1GeocodeCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(STAGE1_GEOCODE_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeStage1GeocodeCache(cache) {
  try {
    localStorage.setItem(STAGE1_GEOCODE_CACHE_KEY, JSON.stringify(cache || {}));
  } catch {}
}

function injectStylesheetOnce(href, selectorMatch) {
  if (typeof document === 'undefined') return Promise.resolve();
  if (document.querySelector(selectorMatch)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error(`Failed to load CSS: ${href}`));
    };
    document.head.append(link);
  });
}

function loadClassicScript(src) {
  if (typeof document === 'undefined') return Promise.reject(new Error('Document unavailable'));
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && window.L?.map) {
      resolve(window.L);
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      if (window.L?.map) resolve(window.L);
      else reject(new Error(`Leaflet global missing after loading ${src}`));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`Failed to load script: ${src}`));
    };
    document.head.append(script);
  });
}

async function loadLeafletLib() {
  if (typeof window !== 'undefined' && window.L?.map) {
    return window.L;
  }
  const baseHref = typeof document !== 'undefined' ? document.baseURI : location.href;
  const localCssHref = new URL('./assets/vendor/leaflet/leaflet.css?v=1.9.4', baseHref).href;
  const localJsHref = new URL('./assets/vendor/leaflet/leaflet.js?v=1.9.4', baseHref).href;
  const cdnCssHref = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
  const cdnJsHref = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';

  const boot = async () => {
    try {
      await Promise.all([
        injectStylesheetOnce(localCssHref, 'link[href*="assets/vendor/leaflet/leaflet.css"]'),
        loadClassicScript(localJsHref)
      ]);
      if (window.L?.map) return window.L;
      throw new Error('Local Leaflet initialized without window.L');
    } catch {
      await Promise.all([
        injectStylesheetOnce(cdnCssHref, 'link[href*="leaflet@1.9.4/dist/leaflet.css"]'),
        loadClassicScript(cdnJsHref)
      ]);
      if (window.L?.map) return window.L;
      throw new Error('Gagal memuat Leaflet lokal maupun CDN');
    }
  };

  leafletModulePromise = (leafletModulePromise ?? boot()).catch(err => {
    leafletModulePromise = null;
    throw err;
  });
  return leafletModulePromise;
}

export function destroyStage1Map() {
  if (stage1MapInstance) {
    try { stage1MapInstance.remove(); } catch {}
    stage1MapInstance = null;
  }
}

async function resolveUnresolvedLeadDistricts(ctx, unresolvedQueries = [], onResolved = null) {
  if (stage1GeocodeInFlight || !Array.isArray(unresolvedQueries) || !unresolvedQueries.length) return;
  const cache = readStage1GeocodeCache();
  const pending = unresolvedQueries.filter(item => item?.districtKey && item?.query && !Object.prototype.hasOwnProperty.call(cache, item.districtKey));
  if (!pending.length) return;

  stage1GeocodeInFlight = true;
  let updated = false;
  try {
    for (const item of pending.slice(0, 5)) {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=id&q=${encodeURIComponent(item.query)}`;
        const resp = await fetch(url, { headers: { Accept: 'application/json' } });
        if (resp.ok) {
          const hits = await resp.json();
          if (Array.isArray(hits) && hits[0]?.lat && hits[0]?.lon) {
            cache[item.districtKey] = {
              lat: Number(hits[0].lat),
              lng: Number(hits[0].lon),
              precision: 'nominatim'
            };
            updated = true;
          } else {
            cache[item.districtKey] = null;
          }
        }
      } catch {
        break;
      }
    }
    writeStage1GeocodeCache(cache);
    if (updated && typeof onResolved === 'function' && ctx.getActiveView() === 'stage1' && stage1ActiveCard === 'map') {
      onResolved();
    }
  } finally {
    stage1GeocodeInFlight = false;
  }
}

function parseQuickLeadLoc(row = {}) {
  const rawCity = String(row.city || '').trim();
  const rawDistrict = String(row.district || '').trim();
  if (/^area\s*lain$/i.test(rawCity) && rawDistrict.includes(',')) {
    const parts = rawDistrict.split(',').map(p => p.trim()).filter(Boolean);
    return { city: parts[1] || rawCity, district: parts[0] || rawDistrict };
  }
  return { city: rawCity, district: rawDistrict };
}

function openSignedDocumentInNewTab(ctx, bucket, path, label, button) {
  const { supabase, say } = ctx;
  const tab = window.open('about:blank', '_blank');
  if (!tab) { say('Document tab was blocked by your browser. Please allow pop-ups and retry.'); return; }
  try {
    tab.opener = null;
    tab.document.title = `Preparing ${label}`;
    tab.document.body.innerHTML = `<p style="font:14px Arial,sans-serif;padding:24px;color:#243238">Preparing document…</p>`;
  } catch {}
  const original = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'Opening…'; }
  supabase.storage.from(bucket).createSignedUrl(path, 300).then(({ data, error }) => {
    if (error) throw error;
    if (!data?.signedUrl) throw new Error(`Unable to generate link for ${label}.`);
    tab.location.replace(data.signedUrl);
  }).catch(error => {
    try { tab.close(); } catch {}
    say(formatAppError(error, `Unable to open ${label}.`));
  }).finally(() => {
    if (button) { button.disabled = false; button.textContent = original || `Open ${label}`; }
  });
}

function syncDemoStage1LeadStorage(ctx) {
  if (!ctx.isDemoMode) return;
  const stage1Leads = ctx.getStage1Leads();
  const customOnly = stage1Leads.filter(item => !DEMO_STAGE1_SEED_IDS.has(String(item.id)));
  writeDemoJson(DEMO_KEYS.stage1Leads, customOnly);
  const presentIds = new Set(stage1Leads.map(item => String(item.id)));
  const dismissed = [...DEMO_STAGE1_SEED_IDS].filter(id => !presentIds.has(id));
  writeDemoJson(DEMO_KEYS.dismissedStage1, dismissed);
}

async function openStage1LeadDetailById(ctx, leadId, entries, activeVacancies) {
  const matched = entries.find(e => String(e.row.id) === String(leadId));
  if (!matched) return;
  let targetLead = matched.row;
  if (targetLead?.experience_details?._slim && typeof ctx.hydrateSingleStage1Detail === 'function') {
    const detailed = await ctx.hydrateSingleStage1Detail(targetLead.id).catch(() => null);
    if (detailed) targetLead = detailed;
  }
  const cfg = ctx.getRecruitConfig();
  const [{ openStage1LeadDetailModal }] = await Promise.all([
    ctx.loadAdminModalsModule(),
    cfg.loaded ? Promise.resolve() : ctx.loadRecruitmentConfig().catch(() => {})
  ]);
  const latestCfg = ctx.getRecruitConfig();
  openStage1LeadDetailModal({
    lead: targetLead,
    vacancies: Array.isArray(latestCfg.vacancies) && latestCfg.vacancies.length ? latestCfg.vacancies : activeVacancies,
    applySchema: latestCfg.applySchema,
    scoringConfig: latestCfg.scoringConfig,
    statusLabel: matched.unified.label,
    statusTone: matched.unified.tone,
    onEdit: () => triggerStage1EditById(ctx, targetLead.id)
  });
}

async function triggerStage1EditById(ctx, leadId) {
  const record = findStage1LeadById(ctx.getStage1Leads(), leadId);
  if (!record) return;
  const [{ openStage1LeadModal }, positions] = await Promise.all([
    ctx.loadAdminModalsModule(),
    ctx.loadPositionList().catch(() => ctx.getStage2PositionsCache())
  ]);
  openStage1LeadModal({
    lead: record,
    positions,
    onSave: async payload => {
      const { isDemoMode, supabase, say } = ctx;
      if (isDemoMode || !supabase) {
        const nextLeads = ctx.getStage1Leads().map(item => (String(item.id) === String(record.id)
          ? {
              ...item,
              full_name: payload.full_name,
              position: payload.position,
              source: payload.source,
              whatsapp: payload.whatsapp,
              recommendation: payload.recommendation
            }
          : item));
        ctx.setStage1Leads(nextLeads);
        syncDemoStage1LeadStorage(ctx);
        ctx.bumpDataRevision();
        say(`Updated lead record for ${payload.full_name}.`);
        renderStage1View(ctx);
        return;
      }
      const updatePayload = {
        full_name: payload.full_name,
        position: payload.position,
        whatsapp: payload.whatsapp,
        source: payload.source,
        recommendation: payload.recommendation
      };
      const { data: updatedRows, error } = await supabase
        .from('candidate_stage1_applications')
        .update(updatePayload)
        .eq('id', record.id)
        .select('*');
      if (error) throw error;
      if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
        throw new Error('Perubahan Lead Register tidak tersimpan di database (0 baris diperbarui). Jalankan database/migrations/20261126_hrga_v11_stage1_delete_rls.sql di Supabase SQL Editor.');
      }
      const nextLeads = [...ctx.getStage1Leads()];
      const lIdx = nextLeads.findIndex(l => l.id === record.id);
      if (lIdx >= 0) {
        nextLeads[lIdx] = { ...nextLeads[lIdx], ...(updatedRows[0] || updatePayload) };
        ctx.setStage1Leads(nextLeads);
        ctx.bumpDataRevision();
        void ctx.syncWorkspaceSliceCache(['stage1', 'meta']);
      } else {
        await ctx.refreshWorkspaceSlices(['stage1']);
      }
      say(`Updated lead record for ${payload.full_name}.`);
      renderStage1View(ctx);
    }
  });
}

function getStage1EntrySearchText(entry, ctx) {
  if (entry._search !== null) return entry._search;
  const { row, scoreDisplay, tempatTinggal, unified, qaAnswers } = entry;
  const qaSearchText = (qaAnswers || []).map(q => `${q.question} ${q.answer}`).join(' ');
  entry._search = `${row.full_name} ${row.position} ${row.source || ''} ${row.whatsapp} ${tempatTinggal} ${scoreDisplay.searchText} ${unified.label} ${ctx.resolveCandidateBrandKey(row)} ${qaSearchText}`.toLowerCase();
  return entry._search;
}

async function triggerStage1WhatsAppFinalInterview(ctx, record) {
  if (!record?.id) return;
  const { isDemoMode, supabase, say, currentUserId } = ctx;
  const flags = ctx.getSchemaFlags();
  const idx = ctx.getWorkspaceIndexes();
  const applicants = ctx.getApplicants();
  const interviews = ctx.getInterviews();
  const invitedCandidates = ctx.getInvitedCandidates();
  const employees = ctx.getEmployees();

  const linkedApplicant = findMatchingApplicantForLead(record, {
    applicants,
    interviews,
    invitedCandidates,
    indexes: idx
  });
  const existingFinal = interviews.find(i =>
    i.interview_stage === 'Final Interview' && (
      String(i.stage1_id || '') === String(record.id) ||
      (linkedApplicant?.id && String(i.applicant_id || '') === String(linkedApplicant.id))
    )
  ) || null;
  const payload = buildStage1WhatsAppFinalInterviewPayload(
    record,
    employees,
    getLocalTodayIso(),
    linkedApplicant,
    existingFinal
  );
  const nowIso = new Date().toISOString();

  const applyLocalState = savedRow => {
    const curInterviews = ctx.getInterviews();
    const existingIdx = curInterviews.findIndex(i => String(i.id) === String(savedRow.id));
    if (existingIdx >= 0) curInterviews[existingIdx] = savedRow;
    else curInterviews.unshift(savedRow);
    const curApps = ctx.getApplicants();
    if (linkedApplicant?.id && linkedApplicant.stage !== 'hired') {
      const appIdx = curApps.findIndex(a => String(a.id) === String(linkedApplicant.id));
      if (appIdx >= 0) curApps[appIdx] = { ...curApps[appIdx], stage: 'os_sent', updated_at: nowIso };
    }
    ctx.invalidateWorkspaceIndexes();
    const statusCell = document.querySelector(`[data-stage1-status="${record.id}"]`);
    if (statusCell) {
      statusCell.innerHTML = `<span class="status-pill gold">Final Interview · Transferred to OS</span>`;
    }
  };

  try {
    if (isDemoMode || !supabase) {
      const demoRow = {
        ...payload,
        id: payload.id || `intv-wa-${Date.now()}`,
        updated_at: nowIso,
        created_at: existingFinal?.created_at || nowIso
      };
      applyLocalState(demoRow);
      say(`Status ${record.full_name} diperbarui ke Final Interview (Transferred to OS) · PIC ${payload.pic_name}.`);
      return;
    }
    if (flags.interviewsTableMissing) {
      say('Tabel candidate_interviews belum tersedia di database.');
      return;
    }

    const { id: existingId, ...rawBody } = payload;
    const body = { ...rawBody, updated_at: nowIso };
    const persistRecord = b => (existingId
      ? supabase.from('candidate_interviews').update(b).eq('id', existingId).select('*').single()
      : supabase.from('candidate_interviews').insert({ ...b, created_by: currentUserId }).select('*').single());

    const { data: savedRow, error } = await persistRecord(body);
    if (error) throw error;

    if (linkedApplicant?.id && linkedApplicant.stage !== 'hired') {
      const { error: osErr } = await supabase.from('applicants')
        .update({ stage: 'os_sent', updated_at: nowIso })
        .eq('id', linkedApplicant.id);
      if (osErr) {
        await supabase.from('applicants')
          .update({ stage: 'stage4_pending', updated_at: nowIso })
          .eq('id', linkedApplicant.id);
      }
    }
    applyLocalState(savedRow || { ...rawBody, id: existingId || `intv-wa-${Date.now()}`, updated_at: nowIso });
    ctx.bumpDataRevision();
    void ctx.syncWorkspaceSliceCache(['interviews', 'applicants', 'meta']);
    say(`Status ${record.full_name} diperbarui ke Final Interview (Transferred to OS) · PIC ${payload.pic_name}.`);
  } catch (err) {
    say(formatAppError(err, 'Gagal memperbarui status ke Final Interview (Transferred to OS).'));
  }
}

function bindStage1Actions(ctx) {
  const tbody = $('#stage1-rows');
  if (!tbody || tbody.dataset.stage1Bound === '1') return;
  tbody.dataset.stage1Bound = '1';

  tbody.addEventListener('click', async event => {
    const stage1Leads = ctx.getStage1Leads();
    const waEl = event.target.closest('[data-stage1-wa]');
    if (waEl) {
      const record = findStage1LeadById(stage1Leads, waEl.dataset.stage1Wa);
      if (record) void triggerStage1WhatsAppFinalInterview(ctx, record);
      return;
    }

    const cvBtn = event.target.closest('[data-stage1-cv]');
    if (cvBtn) {
      const record = findStage1LeadById(stage1Leads, cvBtn.dataset.stage1Cv);
      if (!record?.cv_path) { ctx.say('CV file path not found.'); return; }
      openSignedDocumentInNewTab(ctx, 'candidate-stage1-cv', record.cv_path, 'CV', cvBtn);
      return;
    }

    const editBtn = event.target.closest('[data-stage1-edit]');
    if (editBtn) {
      triggerStage1EditById(ctx, editBtn.dataset.stage1Edit);
      return;
    }

    const delBtn = event.target.closest('[data-stage1-delete]');
    if (delBtn) {
      const record = findStage1LeadById(stage1Leads, delBtn.dataset.stage1Delete);
      if (!record) return;
      const { openConfirmDialog } = await ctx.loadAdminModalsModule();
      const confirmed = await openConfirmDialog({
        title: 'Delete Lead Record',
        message: `Delete lead ${record.full_name}${record.position ? ` (${record.position})` : ''} from Lead Register?`,
        confirmLabel: 'Delete',
        danger: true
      });
      if (!confirmed) return;
      delBtn.disabled = true;
      delBtn.textContent = 'Deleting…';
      try {
        if (ctx.isDemoMode || !ctx.supabase) {
          ctx.setStage1Leads(ctx.getStage1Leads().filter(item => String(item.id) !== String(record.id)));
          syncDemoStage1LeadStorage(ctx);
          ctx.bumpDataRevision();
          ctx.say(`Deleted lead ${record.full_name}.`);
          renderStage1View(ctx);
          return;
        }
        await deleteStage1LeadRemote(ctx.supabase, record);
        ctx.setStage1Leads(ctx.getStage1Leads().filter(item => String(item.id) !== String(record.id)));
        ctx.bumpDataRevision();
        void ctx.syncWorkspaceSliceCache(['stage1', 'meta']);
        ctx.say(`Deleted lead ${record.full_name}.`);
        renderStage1View(ctx);
      } catch (error) {
        delBtn.disabled = false;
        delBtn.textContent = 'Delete';
        ctx.say(formatAppError(error, 'Failed to delete lead record.'));
      }
    }
  });
}

function renderStage1RecordCard(ctx, host, entries, activeVacancies) {
  let maxQaFound = 3;
  for (let i = 0; i < entries.length; i++) {
    const len = Array.isArray(entries[i].qaAnswers) ? entries[i].qaAnswers.length : 0;
    if (len > maxQaFound) maxQaFound = len;
  }
  const maxQCount = Math.min(15, maxQaFound);
  const totalCols = 9 + maxQCount;

  const entryById = new Map(entries.map(e => [String(e.row.id), e]));
  for (const id of [...selectedStage1Ids]) {
    if (!entryById.has(id)) selectedStage1Ids.delete(id);
  }

  const renderLeadRow = ({ row, unified, scoreDisplay, tempatTinggal, qaAnswers }) => {
    const selected = selectedStage1Ids.has(String(row.id));
    const waHref = buildCandidateWhatsAppHref(row.whatsapp);
    let qCells = '';
    for (let idx = 0; idx < maxQCount; idx++) {
      const qa = qaAnswers?.[idx];
      if (!qa) {
        qCells += '<td>—</td>';
      } else {
        qCells += `<td class="col-wide-cell col-qa-cell" title="${esc(`${qa.question}: ${qa.answer}`)}"><small class="table-subline qa-question-line">${esc(qa.question)}</small><div class="qa-answer-line">${esc(qa.answer)}</div></td>`;
      }
    }
    const locVal = tempatTinggal || '-';
    const locHtml = locVal !== '-' && (locVal.length > 36 || locVal.includes('\n'))
      ? `<div class="cell-clamp-2" title="${esc(locVal)}">${esc(locVal)}</div>`
      : esc(locVal);
    return `<tr data-stage1-row="${esc(row.id)}" class="emp-row-clickable">
      <td class="recruit-col-check"><input type="checkbox" data-stage1-check="${esc(row.id)}"${selected ? ' checked' : ''} aria-label="Pilih ${esc(row.full_name)}"></td>
      <td><b>${esc(row.full_name)}</b>${ctx.candidateBrandBadgeHtml(row)}${row.whatsapp ? `<small class="table-subline">${esc(row.whatsapp)}</small>` : ''}</td>
      <td>${esc(row.position || '-')}</td>
      <td>${esc(row.source || '-')}</td>
      <td data-stage1-score="${esc(row.id)}">${scoreDisplay.html}</td>
      <td><div class="row-actions">
        ${waHref
          ? `<a href="${esc(waHref)}" target="_blank" rel="noopener noreferrer" class="icon-btn" data-stage1-wa="${esc(row.id)}">WhatsApp</a>`
          : `<button type="button" class="icon-btn" data-stage1-wa="${esc(row.id)}" disabled>WhatsApp</button>`}
        <button type="button" class="icon-btn" data-stage1-edit="${esc(row.id)}">Edit</button>
        <button type="button" class="icon-btn danger" data-stage1-delete="${esc(row.id)}">Delete</button>
      </div></td>
      <td>${row.cv_path ? `<button class="icon-btn" data-stage1-cv="${esc(row.id)}">Open CV</button>` : '-'}</td>
      <td data-stage1-status="${esc(row.id)}"><span class="status-pill ${unified.tone}">${esc(unified.label)}</span></td>
      <td>${locHtml}</td>
      ${qCells}
    </tr>`;
  };

  let currentQuery = '';
  let currentPage = 1;
  let currentPageSize = 150;

  let qHeadersHtml = '';
  for (let i = 0; i < maxQCount; i++) qHeadersHtml += `<th>Q${i + 1}</th>`;
  host.innerHTML = `<section class="panel table-panel">${ctx.tableToolbar('Search name / position / source / tempat tinggal / status…', 'Lead Register')}
    <div id="stage1-bulk-bar" class="bulk-action-bar hidden">
      <span class="bulk-action-count" id="stage1-bulk-count">0 dipilih</span>
      <select id="stage1-bulk-stage" class="select" aria-label="Pilih Interview">
        <option value="">Interview…</option>
        ${INTERVIEW_STAGES.map(st => `<option value="${esc(st)}">${esc(INTERVIEW_STAGE_LABELS[st] || st)}</option>`).join('')}
      </select>
      <select id="stage1-bulk-decision" class="select" aria-label="Update status">
        ${buildBulkTransferDecisionOptionsHtml('')}
      </select>
      <input id="stage1-bulk-notes" class="input bulk-note-input" type="text" maxlength="300" placeholder="Keterangan (opsional)…">
      <button type="button" class="btn btn-primary btn-sm" id="stage1-bulk-apply">Apply</button>
      <button type="button" class="btn btn-secondary btn-sm" id="stage1-bulk-clear">Clear</button>
    </div>
    <div class="table-wrap recruitment-data-scroll"><table class="data-table recruitment-wide-table">
      <thead><tr><th class="recruit-col-check"><input type="checkbox" id="stage1-select-all" aria-label="Pilih semua"></th><th>APPLICANT NAME</th><th>POSITION</th><th>SOURCE</th><th>SCORE</th><th>ACTION</th><th>CV</th><th>STATUS</th><th>TEMPAT TINGGAL</th>${qHeadersHtml}</tr></thead>
      <tbody id="stage1-rows"></tbody>
    </table></div><div id="stage1-pager"></div></section>`;

  const syncStage1BulkUi = () => {
    const bar = $('#stage1-bulk-bar');
    const countEl = $('#stage1-bulk-count');
    const selectAll = $('#stage1-select-all');
    const totalSelected = selectedStage1Ids.size;
    if (bar) bar.classList.toggle('hidden', totalSelected === 0);
    if (countEl) countEl.textContent = `${totalSelected} dipilih`;
    if (selectAll) {
      const visibleCheckboxes = getVisibleTableRowCheckboxes($('#stage1-rows'), 'input[data-stage1-check]', { flush: false });
      const checkedCount = visibleCheckboxes.filter(cb => {
        const sid = String(cb.dataset.stage1Check || '');
        return sid && selectedStage1Ids.has(sid);
      }).length;
      selectAll.checked = visibleCheckboxes.length > 0 && checkedCount === visibleCheckboxes.length;
      selectAll.indeterminate = checkedCount > 0 && checkedCount < visibleCheckboxes.length;
    }
  };

  const bulkStageSel = $('#stage1-bulk-stage');
  const bulkDecisionSel = $('#stage1-bulk-decision');
  bulkStageSel?.addEventListener('change', () => {
    if (!bulkDecisionSel) return;
    const prev = bulkDecisionSel.value;
    bulkDecisionSel.innerHTML = buildBulkTransferDecisionOptionsHtml(bulkStageSel.value || '');
    if (prev && [...bulkDecisionSel.options].some(o => o.value === prev)) {
      bulkDecisionSel.value = prev;
    }
  });

  $('#stage1-select-all')?.addEventListener('change', e => {
    const checked = Boolean(e.target.checked);
    const visibleCheckboxes = getVisibleTableRowCheckboxes($('#stage1-rows'), 'input[data-stage1-check]', { flush: true });
    for (const cb of visibleCheckboxes) {
      const sid = String(cb.dataset.stage1Check || '');
      if (sid) {
        if (checked) selectedStage1Ids.add(sid);
        else selectedStage1Ids.delete(sid);
      }
      cb.checked = checked;
    }
    syncStage1BulkUi();
  });

  $('#stage1-rows')?.closest('table')?.addEventListener('tablefilterchange', () => {
    const tbody = $('#stage1-rows');
    if (tbody) {
      for (let i = 0; i < tbody.rows.length; i += 1) {
        const tr = tbody.rows[i];
        if (isDataTableRowVisible(tr)) continue;
        const cb = tr.querySelector('input[data-stage1-check]');
        if (cb) {
          const sid = String(cb.dataset.stage1Check || '');
          if (sid) selectedStage1Ids.delete(sid);
          cb.checked = false;
        }
      }
    }
    syncStage1BulkUi();
  });

  $('#stage1-bulk-clear')?.addEventListener('click', () => {
    selectedStage1Ids.clear();
    $$('#stage1-rows input[data-stage1-check]').forEach(cb => {
      cb.checked = false;
    });
    syncStage1BulkUi();
  });

  const normMatchText = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const findExistingInterviewForStage1Entry = (interviewsList, leadRow, linkedApp, stageName) => {
    const leadName = normMatchText(leadRow?.full_name);
    const leadPos = normMatchText(leadRow?.position);
    return interviewsList.find(item => {
      if (!item || item.interview_stage !== stageName) return false;
      if (leadRow?.id && item.stage1_id && String(item.stage1_id) === String(leadRow.id)) return true;
      if (linkedApp?.id && item.applicant_id && String(item.applicant_id) === String(linkedApp.id)) return true;
      if (!item.stage1_id && !item.applicant_id) {
        const iName = normMatchText(item.candidate_name);
        const iPos = normMatchText(item.applied_position);
        return Boolean(leadName && iName === leadName && (!leadPos || !iPos || iPos === leadPos));
      }
      return false;
    }) || null;
  };

  $('#stage1-bulk-apply')?.addEventListener('click', async () => {
    const targets = [...selectedStage1Ids].map(id => entryById.get(id)).filter(Boolean);
    if (!targets.length) return;
    const nextStage = String(bulkStageSel?.value || '').trim();
    const nextDec = normalizeInterviewDecision(bulkDecisionSel?.value || '');
    const noteInput = String($('#stage1-bulk-notes')?.value || '').trim();
    if (!nextStage) {
      ctx.say('Pilih tahap interview terlebih dahulu.', true);
      bulkStageSel?.focus();
      return;
    }
    if (!nextDec) {
      ctx.say('Pilih update status terlebih dahulu.', true);
      bulkDecisionSel?.focus();
      return;
    }
    const flags = ctx.getSchemaFlags();
    const stageLabel = INTERVIEW_STAGE_LABELS[nextStage] || nextStage;
    const applyBtn = $('#stage1-bulk-apply');
    if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = 'Saving…'; }
    try {
      const nowIso = new Date().toISOString();
      const todayIso = getLocalTodayIso();
      const idx = ctx.getWorkspaceIndexes();
      const employees = typeof ctx.getEmployees === 'function' ? ctx.getEmployees() : [];
      const invitedCandidates = ctx.getInvitedCandidates();
      const defaultPic = findDefaultInterviewer(nextStage, employees);
      const fallbackPicName = defaultPic?.name || DEFAULT_INTERVIEW_PICS[nextStage]?.name || '';
      const curInterviews = [...ctx.getInterviews()];
      const curApps = [...ctx.getApplicants()];
      const appStageSyncMap = new Map();

      const resolveNextApplicantStage = (currentStage = '') => {
        if (currentStage === 'hired') return '';
        if (nextDec === 'Transferred to OS' || nextDec === 'Sent to OS') return 'os_sent';
        if (nextDec === 'Withdrawn from Process' || nextDec === 'Rejected') return 'rejected';
        if (nextDec === 'Holded') return 'stage4_pending';
        if (['application_submitted', 'disc_completed'].includes(currentStage)) return 'stage4_pending';
        return '';
      };

      const resolveLinkedAppForEntry = entry => entry.unified?.linkedApplicant || findMatchingApplicantForLead(entry.row, {
        applicants: curApps,
        interviews: curInterviews,
        invitedCandidates,
        indexes: idx
      });

      const buildInterviewPayloadForLead = (leadRow, linkedApp) => ({
        source_type: linkedApp?.id ? 'applicant' : 'stage1',
        applicant_id: linkedApp?.id || null,
        stage1_id: leadRow.id,
        candidate_name: String(leadRow.full_name || linkedApp?.full_name || '—').trim(),
        candidate_nik: String(linkedApp?.nik || '').trim(),
        candidate_whatsapp: String(leadRow.whatsapp || linkedApp?.application_data?.telepon || '').trim(),
        applied_position: String(leadRow.position || linkedApp?.position || '').trim(),
        interview_stage: nextStage,
        interview_date: todayIso,
        pic_employee_id: defaultPic?.employeeId || null,
        pic_nik: defaultPic?.nik || '',
        pic_name: fallbackPicName,
        notes: noteInput || '',
        decision: nextDec,
        rejection_reason_category: '',
        rejection_reason_detail: '',
        work_start_date: null,
        salary: null,
        salary_tier: 'umk_or_above',
        contract_duration_months: null,
        contract_start_date: null,
        contract_end_date: null,
        official_position: '',
        official_department: '',
        assigned_nik: '',
        contract_number: '',
        updated_at: nowIso
      });

      if (ctx.isDemoMode || !ctx.supabase) {
        targets.forEach((entry, nIdx) => {
          const leadRow = entry.row;
          const linkedApp = resolveLinkedAppForEntry(entry);
          const existing = findExistingInterviewForStage1Entry(curInterviews, leadRow, linkedApp, nextStage);
          if (existing) {
            const iIdx = curInterviews.findIndex(item => String(item.id) === String(existing.id));
            if (iIdx >= 0) {
              curInterviews[iIdx] = {
                ...curInterviews[iIdx],
                stage1_id: existing.stage1_id || leadRow.id,
                applicant_id: existing.applicant_id || linkedApp?.id || null,
                decision: nextDec,
                notes: noteInput || existing.notes || '',
                updated_at: nowIso
              };
            }
          } else {
            const payload = buildInterviewPayloadForLead(leadRow, linkedApp);
            curInterviews.unshift({
              id: `intv-demo-s1-${Date.now()}-${nIdx}`,
              ...payload,
              created_at: nowIso
            });
          }
          if (linkedApp?.id) {
            const aIdx = curApps.findIndex(a => a.id === linkedApp.id);
            if (aIdx >= 0) {
              const nextAppStage = resolveNextApplicantStage(curApps[aIdx].stage);
              if (nextAppStage) curApps[aIdx] = { ...curApps[aIdx], stage: nextAppStage, updated_at: nowIso };
            }
          }
        });
        ctx.setInterviews(curInterviews);
        ctx.setApplicants(curApps);
        selectedStage1Ids.clear();
        ctx.invalidateWorkspaceIndexes();
        ctx.bumpDataRevision();
        ctx.say(`${targets.length} kandidat ditransfer ke ${stageLabel} → ${nextDec}.`);
        renderStage1View(ctx);
        return;
      }

      if (flags.interviewsTableMissing) {
        throw new Error('Table candidate_interviews is not available in Supabase yet.');
      }

      const updates = [];
      const inserts = [];
      for (const entry of targets) {
        const leadRow = entry.row;
        const linkedApp = resolveLinkedAppForEntry(entry);
        const existing = findExistingInterviewForStage1Entry(curInterviews, leadRow, linkedApp, nextStage);
        if (existing?.id) {
          updates.push({
            id: existing.id,
            patch: {
              stage1_id: existing.stage1_id || leadRow.id,
              applicant_id: existing.applicant_id || linkedApp?.id || null,
              decision: nextDec,
              notes: noteInput || existing.notes || '',
              updated_at: nowIso
            }
          });
        } else {
          inserts.push({
            ...buildInterviewPayloadForLead(leadRow, linkedApp),
            created_by: ctx.currentUserId
          });
        }
        if (linkedApp?.id) {
          const appRef = curApps.find(a => a.id === linkedApp.id);
          const nextAppStage = appRef ? resolveNextApplicantStage(appRef.stage) : '';
          if (nextAppStage) {
            const bucket = appStageSyncMap.get(nextAppStage) || [];
            bucket.push(linkedApp.id);
            appStageSyncMap.set(nextAppStage, bucket);
          }
        }
      }

      if (updates.length) {
        await Promise.all(updates.map(async u => {
          const { data: updRow, error } = await ctx.supabase
            .from('candidate_interviews')
            .update(u.patch)
            .eq('id', u.id)
            .select('*')
            .maybeSingle();
          if (error) throw error;
          const iIdx = curInterviews.findIndex(item => String(item.id) === String(u.id));
          if (iIdx >= 0) curInterviews[iIdx] = { ...curInterviews[iIdx], ...(updRow || u.patch) };
        }));
      }

      if (inserts.length) {
        const { data: insRows, error } = await ctx.supabase
          .from('candidate_interviews')
          .insert(inserts)
          .select('*');
        if (error) throw error;
        if (Array.isArray(insRows) && insRows.length) {
          curInterviews.unshift(...insRows);
        }
      }

      let didSyncApplicants = false;
      for (const [nextAppStage, ids] of appStageSyncMap.entries()) {
        const uniqueIds = [...new Set(ids)];
        if (!uniqueIds.length) continue;
        const { error: appErr } = await ctx.supabase
          .from('applicants')
          .update({ stage: nextAppStage, updated_at: nowIso })
          .in('id', uniqueIds);
        if (!appErr) {
          didSyncApplicants = true;
          for (const appId of uniqueIds) {
            const aIdx = curApps.findIndex(a => a.id === appId);
            if (aIdx >= 0 && curApps[aIdx].stage !== 'hired') {
              curApps[aIdx] = { ...curApps[aIdx], stage: nextAppStage, updated_at: nowIso };
            }
          }
        }
      }

      ctx.setInterviews(curInterviews);
      if (didSyncApplicants) ctx.setApplicants(curApps);
      selectedStage1Ids.clear();
      ctx.invalidateWorkspaceIndexes();
      ctx.bumpDataRevision();
      void ctx.syncWorkspaceSliceCache(didSyncApplicants ? ['interviews', 'applicants', 'meta'] : ['interviews', 'meta']);
      ctx.say(`${targets.length} kandidat ditransfer ke ${stageLabel} → ${nextDec}.`);
      renderStage1View(ctx);
    } catch (err) {
      ctx.say(formatAppError(err, 'Gagal mentransfer kandidat ke tahap interview.'), true);
    } finally {
      if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = 'Apply'; }
    }
  });

  const paint = () => {
    const filtered = currentQuery ? entries.filter(e => getStage1EntrySearchText(e, ctx).includes(currentQuery)) : entries;
    const paged = paginateRows(filtered, currentPage, currentPageSize);
    currentPage = paged.page;
    renderChunkedRows($('#stage1-rows'), paged.items, renderLeadRow, {
      initialCount: 22,
      chunkSize: 28,
      emptyHtml: ctx.emptyRow(totalCols, 'No lead records yet'),
      onComplete: syncStage1BulkUi
    });
    syncStage1BulkUi();
    ctx.renderPaginationFooter($('#stage1-pager'), paged, (nextPage, nextSize) => {
      currentPage = nextPage;
      currentPageSize = nextSize;
      paint();
    });
    bindStage1Actions(ctx);
  };

  $('#stage1-rows')?.addEventListener('change', event => {
    const cb = event.target.closest('input[data-stage1-check]');
    if (!cb) return;
    const id = String(cb.dataset.stage1Check || '');
    if (!id) return;
    if (cb.checked) selectedStage1Ids.add(id);
    else selectedStage1Ids.delete(id);
    syncStage1BulkUi();
  });

  $('#stage1-rows')?.addEventListener('click', async event => {
    if (!event.target.closest('input[data-stage1-check], button, a, select, .row-actions')) {
      const checkCell = event.target.closest('td.recruit-col-check');
      if (checkCell) {
        const cb = checkCell.querySelector('input[data-stage1-check]');
        if (cb) {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
    }
    if (event.target.closest('button, a, input, select, .row-actions, .recruit-col-check')) return;
    const tr = event.target.closest('tr[data-stage1-row]');
    if (!tr) return;
    await openStage1LeadDetailById(ctx, tr.dataset.stage1Row, entries, activeVacancies);
  });

  paint();
  ctx.bindSearch('#table-search', query => {
    currentQuery = query;
    currentPage = 1;
    paint();
  });
}

async function mountStage1LeafletMap(ctx, { host, dataset, officePins = [], entries, activeVacancies, leadMapMod = null }) {
  const mapEl = $('#stage1-leads-map', host);
  if (!mapEl) return null;
  const [L, resolvedMapMod] = await Promise.all([
    loadLeafletLib(),
    leadMapMod ? Promise.resolve(leadMapMod) : ctx.loadLeadMapModule()
  ]);
  const { formatLeadPinName, resolveLeadClusterScreenPlacements } = resolvedMapMod;
  if (!document.body.contains(mapEl)) return null;

  destroyStage1Map();
  const map = L.map(mapEl, { zoomControl: true, attributionControl: true });
  stage1MapInstance = map;

  const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  });
  let tileErrorShown = false;
  tileLayer.on('tileerror', () => {
    if (tileErrorShown) return;
    tileErrorShown = true;
    $('#stage1-map-tile-note', host)?.classList.remove('hidden');
  });
  tileLayer.addTo(map);

  const markerLayer = L.layerGroup().addTo(map);
  const canEditMapPins = isRootAdminAccount(ctx.getCurrentAdminProfile());
  let activeDataset = dataset;
  let allFitLatLngs = [];
  let fixedOfficeMeta = [];
  let clusterMarkersMeta = [];

  const repositionJejerMarkers = () => {
    const zoom = map.getZoom();
    const fixedPinsPx = fixedOfficeMeta.map(pin => {
      const pt = map.latLngToLayerPoint([pin.lat, pin.lng]);
      return { id: pin.id, name: pin.name, x: pt.x, y: pt.y };
    });
    const clustersPx = clusterMarkersMeta.map(cluster => {
      const pt = map.latLngToLayerPoint([cluster.lat, cluster.lng]);
      return { districtKey: cluster.districtKey, x: pt.x, y: pt.y, items: cluster.items };
    });
    const { placementsByClusterKey } = resolveLeadClusterScreenPlacements({
      fixedPins: fixedPinsPx,
      clusters: clustersPx,
      zoom
    });
    for (const cluster of clusterMarkersMeta) {
      const centerPt = map.latLngToLayerPoint([cluster.lat, cluster.lng]);
      const offsets = placementsByClusterKey[cluster.districtKey] || [];
      cluster.items.forEach((item, idx) => {
        const off = offsets[idx] || { dx: 0, dy: 0 };
        item.marker.setLatLng(map.layerPointToLatLng([centerPt.x + off.dx, centerPt.y + off.dy]));
      });
    }
  };

  const fitAll = () => {
    if (!allFitLatLngs.length) {
      map.setView([-7.55, 112.72], 9);
    } else if (allFitLatLngs.length === 1) {
      map.setView(allFitLatLngs[0], 13);
    } else {
      const bounds = L.latLngBounds(allFitLatLngs);
      map.fitBounds(bounds, { padding: [58, 58], maxZoom: 13 });
    }
    repositionJejerMarkers();
  };

  const drawMarkers = nextDataset => {
    activeDataset = nextDataset;
    markerLayer.clearLayers();
    allFitLatLngs = [];
    fixedOfficeMeta = [];
    clusterMarkersMeta = [];

    for (const pin of (officePins || [])) {
      const lat = Number(pin.lat);
      const lng = Number(pin.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      allFitLatLngs.push([lat, lng]);
      fixedOfficeMeta.push({ id: pin.id, name: pin.name, lat, lng });

      const officeIcon = L.divIcon({
        className: 'lead-pin-wrap lead-office-pin-wrap',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        popupAnchor: [0, -34],
        html: `<div class="lead-office-pin" data-permanent-pin="${esc(pin.id)}" title="${esc(pin.name)}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/><path d="M9 9v.01"/><path d="M9 12v.01"/><path d="M9 15v.01"/></svg><span>${esc(pin.name)}</span></div>`
      });

      const officeMarker = L.marker([lat, lng], {
        icon: officeIcon,
        zIndexOffset: 900,
        title: `${pin.name} (${lat}, ${lng})`
      }).addTo(markerLayer);

      const officePopupHtml = `
        <div class="lead-map-popup">
          <div class="lead-map-popup-head">
            <strong>${esc(pin.name)}</strong>
            <span class="status-pill blue">Pin Permanen</span>
          </div>
          <div class="lead-map-popup-meta">
            <div><b>Lintang:</b> ${esc(String(lat))}</div>
            <div><b>Bujur:</b> ${esc(String(lng))}</div>
          </div>
          ${canEditMapPins ? `<div class="lead-map-popup-actions"><button type="button" class="btn btn-secondary btn-xs" data-popup-edit-pins="1">Ubah di Recruitment Settings</button></div>` : ''}
        </div>
      `;
      officeMarker.bindPopup(officePopupHtml, { maxWidth: 290, minWidth: 220 });
    }

    for (const cluster of activeDataset.districtClusters) {
      allFitLatLngs.push([cluster.lat, cluster.lng]);
      if (cluster.count > 1) {
        L.circleMarker([cluster.lat, cluster.lng], {
          radius: Math.min(72, 22 + Math.min(cluster.count, 5) * 9),
          color: '#0d5c6b',
          weight: 1.5,
          dashArray: '4 4',
          opacity: 0.45,
          fillColor: '#0d5c6b',
          fillOpacity: 0.06,
          interactive: false
        }).addTo(markerLayer);
      }

      const clusterEntry = {
        districtKey: cluster.districtKey,
        lat: cluster.lat,
        lng: cluster.lng,
        items: []
      };

      for (const item of cluster.items) {
        const { entry, location, pinTone, lat, lng, districtIndex, districtTotal } = item;
        const lead = entry.row;
        const pinName = formatLeadPinName(lead.full_name, 16);

        const icon = L.divIcon({
          className: 'lead-pin-wrap lead-pin-named-wrap',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          popupAnchor: [0, -32],
          html: `<div class="lead-pin-marker lead-pin-named tone-${esc(pinTone.tone)}" title="${esc(lead.full_name)}"><span>${esc(pinName)}</span></div>`
        });

        const marker = L.marker([lat, lng], {
          icon,
          title: `${lead.full_name || 'Kandidat'} (${location.displayLabel})`
        }).addTo(markerLayer);

        clusterEntry.items.push({
          marker,
          name: pinName,
          label: pinName,
          districtIndex,
          districtTotal
        });

        const scoreText = entry.scoreDisplay?.scoring
          ? `${entry.scoreDisplay.scoring.totalScore}/${entry.scoreDisplay.scoring.maxScore} (${entry.scoreDisplay.scoring.percentageScore}%)`
          : '—';
        const jejerInfo = districtTotal > 1
          ? `<div class="lead-map-popup-jejer">Kandidat #${districtIndex + 1} dari ${districtTotal} di kecamatan ini</div>`
          : '';

        const popupHtml = `
          <div class="lead-map-popup">
            <div class="lead-map-popup-head">
              <strong>${esc(lead.full_name || 'Kandidat')}</strong>
              <span class="status-pill ${esc(pinTone.tone)}">${esc(pinTone.label)}</span>
            </div>
            <div class="lead-map-popup-meta">
              <div><b>Posisi:</b> ${esc(lead.position || '-')}</div>
              <div><b>Kecamatan:</b> ${esc(location.displayLabel)}</div>
              <div><b>Skor:</b> ${esc(scoreText)} · <b>Sumber:</b> ${esc(lead.source || '-')}</div>
              ${lead.whatsapp ? `<div><b>WhatsApp:</b> ${esc(lead.whatsapp)}</div>` : ''}
            </div>
            ${jejerInfo}
            <div class="lead-map-popup-actions">
              <button type="button" class="btn btn-primary btn-xs" data-popup-qa="${esc(lead.id)}">Detail Q&amp;A</button>
              <button type="button" class="btn btn-secondary btn-xs" data-popup-edit="${esc(lead.id)}">Edit</button>
              ${lead.cv_path ? `<button type="button" class="btn btn-secondary btn-xs" data-popup-cv="${esc(lead.id)}">Open CV</button>` : ''}
            </div>
          </div>
        `;

        marker.bindTooltip(`${esc(lead.full_name)} · ${esc(lead.position || '-')} (${esc(location.district || location.displayLabel)})`, {
          direction: 'top',
          offset: [0, -30]
        });
        marker.bindPopup(popupHtml, { maxWidth: 310, minWidth: 240 });
      }

      clusterMarkersMeta.push(clusterEntry);
    }
    fitAll();
  };

  map.on('zoomend viewreset', repositionJejerMarkers);

  map.on('popupopen', event => {
    const popupEl = event.popup?.getElement?.();
    if (!popupEl) return;
    popupEl.querySelector('[data-popup-qa]')?.addEventListener('click', ev => {
      const id = ev.currentTarget.dataset.popupQa;
      openStage1LeadDetailById(ctx, id, entries, activeVacancies);
    });
    popupEl.querySelector('[data-popup-edit]')?.addEventListener('click', ev => {
      const id = ev.currentTarget.dataset.popupEdit;
      map.closePopup();
      triggerStage1EditById(ctx, id);
    });
    popupEl.querySelector('[data-popup-cv]')?.addEventListener('click', ev => {
      const id = ev.currentTarget.dataset.popupCv;
      const record = findStage1LeadById(ctx.getStage1Leads(), id);
      if (!record?.cv_path) { ctx.say('CV file path not found.'); return; }
      openSignedDocumentInNewTab(ctx, 'candidate-stage1-cv', record.cv_path, 'CV', ev.currentTarget);
    });
    popupEl.querySelector('[data-popup-edit-pins]')?.addEventListener('click', () => {
      map.closePopup();
      ctx.setRecruitActiveTab('map-pins');
      ctx.loadView('recruitmentSettings');
    });
  });

  drawMarkers(activeDataset);
  setTimeout(() => {
    try {
      map.invalidateSize();
      repositionJejerMarkers();
    } catch {}
  }, 80);

  $('#stage1-map-fit', host)?.addEventListener('click', () => {
    $$('[data-map-cluster], [data-map-office]', host).forEach(el => el.classList.remove('is-selected'));
    fitAll();
  });

  return {
    updateDataset: drawMarkers,
    focusOffice: (officeId, btn) => {
      const pin = fixedOfficeMeta.find(p => p.id === officeId);
      if (!pin) return;
      $$('[data-map-cluster], [data-map-office]', host).forEach(el => el.classList.toggle('is-selected', el === btn));
      map.setView([pin.lat, pin.lng], 13, { animate: true });
      repositionJejerMarkers();
    },
    focusCluster: (districtKey, btn) => {
      const cluster = activeDataset.districtClusters.find(c => c.districtKey === districtKey);
      if (!cluster) return;
      $$('[data-map-cluster], [data-map-office]', host).forEach(el => el.classList.toggle('is-selected', el === btn));
      map.setView([cluster.lat, cluster.lng], 13, { animate: true });
      repositionJejerMarkers();
    }
  };
}

async function renderStage1MapCard(ctx, host, entries, activeVacancies) {
  destroyStage1Map();

  const leadMapMod = await ctx.loadLeadMapModule();
  if (!document.body.contains(host) || ctx.getActiveView() !== 'stage1' || stage1ActiveCard !== 'map') return;

  const {
    DEFAULT_PERMANENT_MAP_PINS,
    resolvePermanentMapPins,
    resolveLeadDistrictLocation,
    buildLeadMapDataset,
    filterLeadMapEntries
  } = leadMapMod;

  const resolvedEntries = entries.map(entry => ({
    ...entry,
    location: resolveLeadDistrictLocation(entry.row)
  }));

  const positionOptions = [...new Set(resolvedEntries.map(e => String(e.row.position || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
  const cityOptions = [...new Set(resolvedEntries.map(e => String(e.location?.city || e.location?.rawCity || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));

  if (!['', 'green', 'gold'].includes(stage1MapFilters.tone)) {
    stage1MapFilters.tone = '';
  }
  const { permanentMapPins } = ctx.getRecruitConfig();
  const activeOfficePins = resolvePermanentMapPins(
    Array.isArray(permanentMapPins) ? permanentMapPins : DEFAULT_PERMANENT_MAP_PINS
  ).filter(pin => pin && pin.active !== false && Number.isFinite(Number(pin.lat)) && Number.isFinite(Number(pin.lng)));

  const buildSidebarHtml = dataset => {
    const officePinsHtml = activeOfficePins.length
      ? `<div class="leads-map-office-section">
          <div class="leads-map-side-subhead">
            <span>Pin Lokasi Kantor (Permanen)</span>
            <span>${activeOfficePins.length}</span>
          </div>
          <div class="leads-map-office-list">
            ${activeOfficePins.map(pin => `
              <button type="button" class="leads-map-office-item" data-map-office="${esc(pin.id)}">
                <span class="leads-map-office-dot" aria-hidden="true"></span>
                <span class="leads-map-office-copy">
                  <strong>${esc(pin.name)}</strong>
                  <small>${esc(Number(pin.lat).toFixed(6))}, ${esc(Number(pin.lng).toFixed(6))}</small>
                </span>
              </button>
            `).join('')}
          </div>
        </div>`
      : '';

    const clusterRowsHtml = dataset.districtClusters.length
      ? dataset.districtClusters.map(cluster => `
          <button type="button" class="leads-map-cluster-item" data-map-cluster="${esc(cluster.districtKey)}">
            <div class="leads-map-cluster-main">
              <strong>${esc(cluster.district !== '-' ? cluster.district : cluster.label)}</strong>
              <small>${esc(cluster.city !== '-' ? cluster.city : 'Area lain')}${cluster.precision === 'city_fallback' ? ' · pusat kota' : ''}</small>
            </div>
            <div class="leads-map-cluster-metrics">
              <span class="leads-map-count-pill">${cluster.count} lead${cluster.count > 1 ? 's' : ''}</span>
            </div>
          </button>
        `).join('')
      : '<div class="leads-map-empty-side">Tidak ada titik kecamatan yang cocok dengan filter saat ini.</div>';

    const unmappedHtml = dataset.unmappedLeads.length
      ? `<div class="leads-map-unmapped">
          <div class="leads-map-unmapped-title">Lokasi Belum Terpetakan (${dataset.unmappedLeads.length})</div>
          <div class="leads-map-unmapped-list">
            ${dataset.unmappedLeads.slice(0, 12).map(({ entry, location }) => `
              <button type="button" class="leads-map-unmapped-row" data-map-detail="${esc(entry.row.id)}">
                <span><b>${esc(entry.row.full_name)}</b> · ${esc(entry.row.position || '-')}</span>
                <small>${esc(location.displayLabel)}</small>
              </button>
            `).join('')}
          </div>
        </div>`
      : '';

    return `${officePinsHtml}
      <div class="leads-map-side-head">
        <h3>Sebaran Kecamatan</h3>
        <span>${dataset.districtClusters.length} titik</span>
      </div>
      <div class="leads-map-cluster-list">${clusterRowsHtml}</div>
      ${unmappedHtml}`;
  };

  const computeCurrentDataset = () => {
    const filteredEntries = filterLeadMapEntries(resolvedEntries, stage1MapFilters);
    return buildLeadMapDataset(filteredEntries, readStage1GeocodeCache());
  };

  let currentDataset = computeCurrentDataset();
  const badgeEl = $('#stage1-map-tab-badge');
  if (badgeEl) badgeEl.textContent = `${currentDataset.districtClusters.length} kecamatan`;

  host.innerHTML = `
    <section class="panel leads-map-panel">
      <div class="leads-map-toolbar">
        <div class="leads-map-filters">
          <input id="stage1-map-search" class="input" type="search" placeholder="Cari nama, kecamatan, kota, posisi…" value="${esc(stage1MapFilters.query)}">
          <select id="stage1-map-pos" class="select" aria-label="Filter posisi">
            <option value="">Semua Posisi</option>
            ${positionOptions.map(pos => `<option value="${esc(pos)}" ${stage1MapFilters.position === pos ? 'selected' : ''}>${esc(pos)}</option>`).join('')}
          </select>
          <select id="stage1-map-city" class="select" aria-label="Filter kota atau kabupaten">
            <option value="">Semua Kota / Kab</option>
            ${cityOptions.map(city => `<option value="${esc(city)}" ${stage1MapFilters.city === city ? 'selected' : ''}>${esc(city)}</option>`).join('')}
          </select>
          <select id="stage1-map-tone" class="select" aria-label="Filter status kelayakan">
            <option value="">Semua Status</option>
            <option value="green" ${stage1MapFilters.tone === 'green' ? 'selected' : ''}>Qualified</option>
            <option value="gold" ${stage1MapFilters.tone === 'gold' ? 'selected' : ''}>Below Min</option>
          </select>
        </div>
        <div class="leads-map-actions">
          <span class="leads-map-summary-pill">${currentDataset.mappedLeads.length} terpetakan · ${currentDataset.districtClusters.length} kecamatan${activeOfficePins.length ? ` · ${activeOfficePins.length} kantor` : ''}</span>
          <button type="button" class="btn btn-secondary btn-xs" id="stage1-map-fit">Reset Zoom</button>
        </div>
      </div>

      <div class="leads-map-legend" aria-label="Legenda warna pin">
        <span class="leads-legend-item"><i class="lead-dot office"></i>Pin Kantor Permanen</span>
        <span class="leads-legend-item"><i class="lead-dot green"></i>Qualified</span>
        <span class="leads-legend-item"><i class="lead-dot gold"></i>Below Min</span>
      </div>

      <div class="leads-map-layout">
        <div class="leads-map-canvas-wrap">
          <div id="stage1-leads-map" class="leads-map-canvas" data-testid="stage1-leads-map" aria-label="Peta persebaran leads per kecamatan"></div>
          <div id="stage1-map-tile-note" class="leads-map-tile-note hidden">Peta dasar OpenStreetMap tidak terjangkau — pin kecamatan tetap ditampilkan pada koordinat geografis.</div>
        </div>
        <aside class="leads-map-sidebar" aria-label="Daftar Kecamatan & Kantor">${buildSidebarHtml(currentDataset)}</aside>
      </div>
    </section>
  `;

  let mapController = null;
  const applyFilterChange = () => {
    currentDataset = computeCurrentDataset();
    const tabBadge = $('#stage1-map-tab-badge');
    if (tabBadge) tabBadge.textContent = `${currentDataset.districtClusters.length} kecamatan`;
    const summaryPill = $('.leads-map-summary-pill', host);
    if (summaryPill) {
      summaryPill.textContent = `${currentDataset.mappedLeads.length} terpetakan · ${currentDataset.districtClusters.length} kecamatan${activeOfficePins.length ? ` · ${activeOfficePins.length} kantor` : ''}`;
    }
    const sidebarEl = $('.leads-map-sidebar', host);
    if (sidebarEl) {
      sidebarEl.innerHTML = buildSidebarHtml(currentDataset);
    }
    mapController?.updateDataset(currentDataset);
  };

  $('.leads-map-sidebar', host)?.addEventListener('click', event => {
    const detailBtn = event.target.closest('[data-map-detail]');
    if (detailBtn) {
      openStage1LeadDetailById(ctx, detailBtn.dataset.mapDetail, entries, activeVacancies);
      return;
    }
    const officeBtn = event.target.closest('[data-map-office]');
    if (officeBtn) {
      mapController?.focusOffice(officeBtn.dataset.mapOffice, officeBtn);
      return;
    }
    const clusterBtn = event.target.closest('[data-map-cluster]');
    if (clusterBtn) {
      mapController?.focusCluster(clusterBtn.dataset.mapCluster, clusterBtn);
    }
  });

  const debouncedMapSearch = ctx.debounce(() => applyFilterChange(), 140);
  $('#stage1-map-search', host)?.addEventListener('input', event => {
    stage1MapFilters.query = event.target.value;
    debouncedMapSearch();
  });
  $('#stage1-map-pos', host)?.addEventListener('change', event => {
    stage1MapFilters.position = event.target.value;
    applyFilterChange();
  });
  $('#stage1-map-city', host)?.addEventListener('change', event => {
    stage1MapFilters.city = event.target.value;
    applyFilterChange();
  });
  $('#stage1-map-tone', host)?.addEventListener('change', event => {
    stage1MapFilters.tone = event.target.value;
    applyFilterChange();
  });

  mountStage1LeafletMap(ctx, {
    host,
    dataset: currentDataset,
    officePins: activeOfficePins,
    entries: resolvedEntries,
    activeVacancies,
    leadMapMod
  }).then(ctrl => {
    mapController = ctrl || null;
  }).catch(err => {
    console.error('Failed to mount Leaflet map:', err);
    const mapEl = $('#stage1-leads-map', host);
    if (mapEl) {
      mapEl.innerHTML = `<div class="leads-map-empty-side" style="padding:32px">Gagal memuat peta Leaflet: ${esc(err?.message || 'Unknown error')}</div>`;
    }
  });

  if (currentDataset.unresolvedQueries.length) {
    resolveUnresolvedLeadDistricts(ctx, currentDataset.unresolvedQueries, () => {
      if (document.body.contains(host) && ctx.getActiveView() === 'stage1' && stage1ActiveCard === 'map') {
        applyFilterChange();
      }
    }).catch(() => {});
  }
}

export function renderStage1View(ctx) {
  destroyStage1Map();
  const idx = ctx.getWorkspaceIndexes();
  const { vacancies, scoringConfig, applySchema } = ctx.getRecruitConfig();
  const activeVacancies = Array.isArray(vacancies) && vacancies.length ? vacancies : DEFAULT_VACANCIES;
  const stage1Leads = ctx.getStage1Leads();
  const applicants = ctx.getApplicants();
  const interviews = ctx.getInterviews();
  const employees = ctx.getEmployees();
  const invitedCandidates = ctx.getInvitedCandidates();

  const availableMonths = collectAvailableMonthKeys(stage1Leads.map(r => r.created_at));
  const filteredLeads = filterRecordsByMonthPeriod(stage1Leads, stage1PeriodMonth, r => r.created_at);
  const quickDistrictKeys = new Set();
  const entries = filteredLeads.map(row => {
    const scoreDisplay = getLeadScoreDisplay(row, ctx);
    const manualRec = normalizeLeadRecommendation(row.recommendation);
    const effectiveLead = scoreDisplay.scoring
      ? {
          ...row,
          recommendation: scoreDisplay.scoring.recommended
            ? (manualRec === 'Not Recommended' ? 'Not Recommended' : 'Recommended')
            : 'Not Recommended'
        }
      : row;
    const unified = resolveLeadUnifiedStatus(effectiveLead, {
      applicants,
      interviews,
      employees,
      invitedCandidates,
      indexes: idx
    });
    const quickLoc = parseQuickLeadLoc(row);
    const dNorm = normalizeDistrictToken(quickLoc.district);
    const cNorm = normalizeDistrictToken(quickLoc.city);
    if (dNorm || cNorm) quickDistrictKeys.add(`${cNorm}|${dNorm}`);
    const tempatTinggal = [quickLoc.city, quickLoc.district].filter(Boolean).join(' — ');
    const qaAnswers = extractLeadQaAnswers(row, {
      vacancies: activeVacancies,
      applySchema,
      scoringConfig,
      scoring: scoreDisplay.scoring
    });
    return {
      row,
      unified,
      scoreDisplay,
      location: quickLoc,
      tempatTinggal,
      qaAnswers,
      _search: null
    };
  });

  const recordCountLabel = `${entries.length} lead${entries.length === 1 ? '' : 's'}`;
  const mapCountLabel = `${quickDistrictKeys.size} kecamatan`;

  ctx.content.innerHTML =
    ctx.header('Lead Register', '',
      ctx.buildMonthPeriodSelectHtml('stage1-month-filter', stage1PeriodMonth, availableMonths, 'Periode Lead Register') +
      '<button class="btn btn-secondary" id="refresh-stage1">Refresh ↻</button>'
    ) +
    `<section class="stage1-card-switch" role="tablist" aria-label="Lead Register Views">
      <button type="button" class="stage1-switch-card ${stage1ActiveCard === 'record' ? 'is-active' : ''}" data-stage1-card="record" role="tab" aria-selected="${stage1ActiveCard === 'record'}">
        <span class="stage1-switch-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        </span>
        <span class="stage1-switch-copy">
          <span class="stage1-switch-head">
            <strong>Leads Record</strong>
            <span class="stage1-switch-badge">${esc(recordCountLabel)}</span>
          </span>
        </span>
      </button>
      <button type="button" class="stage1-switch-card ${stage1ActiveCard === 'map' ? 'is-active' : ''}" data-stage1-card="map" role="tab" aria-selected="${stage1ActiveCard === 'map'}">
        <span class="stage1-switch-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>
        </span>
        <span class="stage1-switch-copy">
          <span class="stage1-switch-head">
            <strong>Leads Map</strong>
            <span class="stage1-switch-badge" id="stage1-map-tab-badge">${esc(mapCountLabel)}</span>
          </span>
        </span>
      </button>
    </section>
    <div id="stage1-card-host"></div>`;

  $('#stage1-month-filter')?.addEventListener('change', e => {
    stage1PeriodMonth = e.target.value || 'all';
    selectedStage1Ids.clear();
    renderStage1View(ctx);
  });
  $('#refresh-stage1')?.addEventListener('click', () => {
    selectedStage1Ids.clear();
    ctx.loadView('stage1', true);
  });

  const renderActiveCard = () => {
    const host = $('#stage1-card-host');
    if (!host) return;
    $$('[data-stage1-card]').forEach(btn => {
      const isAct = btn.dataset.stage1Card === stage1ActiveCard;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });
    if (stage1ActiveCard === 'map') {
      void renderStage1MapCard(ctx, host, entries, activeVacancies);
    } else {
      destroyStage1Map();
      renderStage1RecordCard(ctx, host, entries, activeVacancies);
    }
  };

  $$('[data-stage1-card]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextCard = btn.dataset.stage1Card === 'map' ? 'map' : 'record';
      if (stage1ActiveCard === nextCard) return;
      stage1ActiveCard = nextCard;
      renderActiveCard();
    });
  });

  renderActiveCard();
}

/* ============================================================================
 * STAGE 2 (CANDIDATE LIST) & STAGE 3 (DISC ASSESSMENT)
 * ============================================================================ */
const STAGE2_FIELD_ORDER = [
  'tempat_lahir', 'tanggal_lahir', 'gender', 'gol_darah', 'agama', 'warga_negara',
  'alamat_provinsi', 'alamat_kota_nama', 'alamat_kecamatan', 'alamat_desa', 'alamat_jalan', 'alamat_rt', 'alamat_rw', 'alamat_kodepos', 'domisili_berbeda', 'domisili',
  'telepon', 'email', 'tinggi', 'berat',
  'ayah_nama', 'ayah_umur', 'ayah_pendidikan', 'ayah_pekerjaan', 'ibu_nama', 'ibu_umur', 'ibu_pendidikan', 'ibu_pekerjaan',
  'saudara_count', 'saudara2_nama', 'saudara2_lp', 'saudara2_umur', 'saudara2_pendidikan', 'saudara2_pekerjaan',
  'saudara3_nama', 'saudara3_lp', 'saudara3_umur', 'saudara3_pendidikan', 'saudara3_pekerjaan',
  'saudara4_nama', 'saudara4_lp', 'saudara4_umur', 'saudara4_pendidikan', 'saudara4_pekerjaan',
  'status_kawin', 'pasangan_nama', 'pasangan_lp', 'pasangan_umur', 'pasangan_pendidikan', 'pasangan_pekerjaan', 'anak_count',
  'anak1_nama', 'anak1_lp', 'anak1_umur', 'anak1_pendidikan', 'anak1_pekerjaan',
  'anak2_nama', 'anak2_lp', 'anak2_umur', 'anak2_pendidikan', 'anak2_pekerjaan',
  'anak3_nama', 'anak3_lp', 'anak3_umur', 'anak3_pendidikan', 'anak3_pekerjaan',
  'pendidikan_terakhir', 'sd_instansi', 'sd_kota', 'sd_lulus', 'smp_instansi', 'smp_kota', 'smp_lulus',
  'sma_instansi', 'sma_kota', 'sma_jurusan', 'sma_lulus', 'diploma_instansi', 'diploma_kota', 'diploma_jurusan', 'diploma_lulus',
  'universitas_instansi', 'universitas_kota', 'universitas_jurusan', 'universitas_lulus',
  'bahasa_count', 'bahasa1', 'bahasa1_bicara', 'bahasa1_baca', 'bahasa1_tulis', 'bahasa1_lainnya',
  'bahasa2', 'bahasa2_bicara', 'bahasa2_baca', 'bahasa2_tulis', 'bahasa2_lainnya',
  'bahasa3', 'bahasa3_bicara', 'bahasa3_baca', 'bahasa3_tulis', 'bahasa3_lainnya',
  'bahasa4', 'bahasa4_bicara', 'bahasa4_baca', 'bahasa4_tulis', 'bahasa4_lainnya', 'hobby', 'kerja_count',
  ...[1, 2, 3].flatMap(i => ['perusahaan', 'periode_mulai', 'periode_selesai', 'jabatan', 'usaha', 'jumlah', 'atasan', 'gaji', 'alasan'].map(key => `kerja${i}_${key}`)),
  'mulai_kerja', 'gaji_harapan', 'fasilitas_harapan',
  'referensi1_nama', 'referensi1_alamat', 'referensi1_telepon', 'referensi1_pekerjaan', 'referensi1_hubungan',
  'jawaban1', 'jawaban2', 'jawaban3', 'setuju'
];
const STAGE2_FIELD_RANK = new Map(STAGE2_FIELD_ORDER.map((key, index) => [key, index]));
const STAGE2_COMPACT_FIELDS = new Set(['tanggal_lahir', 'gender', 'gol_darah', 'agama', 'warga_negara', 'tinggi', 'berat', 'alamat_rt', 'alamat_rw', 'alamat_kodepos', 'domisili_berbeda', 'saudara_count', 'anak_count', 'bahasa_count', 'kerja_count', 'setuju', 'mulai_kerja']);

function stage2FieldKeys(rows, applicationFieldLabel) {
  const excluded = new Set([
    'nama', 'nik', 'posisi', 'ktp_foto', 'ktp_path', 'cv_path', 'alamat_asal', 'alamat_tipe',
    'alamat_provinsi_id', 'alamat_kota_id', 'alamat_kecamatan_id', 'alamat_desa_id',
    'alamat_kota_jenis', 'alamat_wilayah_type', 'umur', 'nama_terang',
    'saudara1_nama', 'saudara1_lp', 'saudara1_umur', 'saudara1_pendidikan', 'saudara1_pekerjaan',
    '__form_step', '__saved_at', '__cv_filename', '__cv_path', '__duplicated_from_id', '__duplicated_from_position'
  ]);
  const keys = new Set();
  rows.forEach(row => Object.keys(row.application_data || {}).forEach(key => {
    if (excluded.has(key) || key.startsWith('_') || key.endsWith('_id')) return;
    keys.add(key);
  }));
  return [...keys].sort((a, b) => {
    const ra = STAGE2_FIELD_RANK.get(a);
    const rb = STAGE2_FIELD_RANK.get(b);
    if (ra !== undefined || rb !== undefined) return (ra ?? Number.MAX_SAFE_INTEGER) - (rb ?? Number.MAX_SAFE_INTEGER);
    const ma = a.match(/^(saudara|anak|bahasa|kerja)(\d+)_/);
    const mb = b.match(/^(saudara|anak|bahasa|kerja)(\d+)_/);
    if (ma && mb && ma[1] === mb[1] && Number(ma[2]) !== Number(mb[2])) return Number(ma[2]) - Number(mb[2]);
    return applicationFieldLabel(a).localeCompare(applicationFieldLabel(b), 'en', { numeric: true, sensitivity: 'base' });
  });
}

function getMemoizedStage2FieldKeys(ctx, rows, monthKey = 'all') {
  const rev = ctx.getDataRevision();
  if (stage2FieldKeysMemo && stage2FieldKeysMemo.rev === rev && stage2FieldKeysMemo.monthKey === monthKey) {
    return stage2FieldKeysMemo.keys;
  }
  const keys = stage2FieldKeys(rows, ctx.applicationFieldLabel);
  stage2FieldKeysMemo = { rev, monthKey, keys };
  return keys;
}

function stage2CellClass(key) {
  if (STAGE2_COMPACT_FIELDS.has(key) || /^(saudara|anak)\d+_(lp|umur)$|_lulus$|_umur$|_periode_(mulai|selesai)$/.test(key)) return 'col-compact-cell';
  if (/^(telepon|email|referensi\d+_telepon)$/.test(key)) return 'col-contact-cell';
  if (/^(alamat_jalan|domisili|hobby|fasilitas_harapan|jawaban\d+|referensi\d+_alamat)$|^kerja\d+_(perusahaan|jabatan|usaha|alasan)$/.test(key)) return 'col-wide-cell';
  return '';
}

function stage2RowHtml(ctx, row, keys, idx = ctx.getWorkspaceIndexes(), keyClasses = null) {
  const data = row.application_data || {};
  const pos = row.position || data.posisi || '—';
  const progress = deriveCandidateProgress(row, ctx.getInterviewsForApplicant(row.id, row), ctx.getEmployeeForApplicant(row), null, { applicants: ctx.getApplicants(), indexes: idx });
  const fullName = row.full_name || '';
  const nameHtml = fullName.length > 34
    ? `<b class="cell-clamp-2" title="${esc(fullName)}">${esc(fullName)}</b>`
    : `<b>${esc(fullName)}</b>`;
  const posHtml = pos !== '—' && (pos.length > 34 || pos.includes('\n'))
    ? `<div class="cell-clamp-2" title="${esc(pos)}">${esc(pos)}</div>`
    : esc(pos);
  let dynCells = '';
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const rawVal = key === 'alamat_jalan'
      ? stripAddressTypePrefix(data.alamat_jalan, data.alamat_tipe)
      : data[key];
    const val = ctx.displayApplicationValue(rawVal);
    const cls = keyClasses ? keyClasses[i] : stage2CellClass(key);
    const clsAttr = cls ? ` class="${cls}"` : '';
    if (val === '—' || (val.length <= 34 && !val.includes('\n'))) {
      dynCells += `<td${clsAttr}>${esc(val)}</td>`;
    } else {
      dynCells += `<td${clsAttr}><div class="cell-clamp-2" title="${esc(val)}">${esc(val)}</div></td>`;
    }
  }
  return `<tr><td>${nameHtml}<small class="table-subline">${esc(row.nik)}${ctx.candidateBrandBadgeHtml(row)}</small></td>
    <td>${posHtml}</td>
    ${dynCells}
    <td>${row.ktp_path ? `<button class="icon-btn" data-stage2-ktp="${esc(row.id)}">Open ID Card</button>` : '—'}</td>
    <td>${row.cv_path ? `<button class="icon-btn" data-stage2-cv="${esc(row.id)}">Open CV</button>` : '—'}</td>
    <td><span class="status-pill ${progress.tone}">${esc(progress.label)}</span></td>
    <td><div class="row-actions stage2-actions">
      <button class="icon-btn" data-stage2-edit="${esc(row.id)}">Edit</button>
      <button class="icon-btn" data-stage2-dup="${esc(row.id)}">Duplicate</button>
      <button class="icon-btn danger" data-stage2-delete="${esc(row.id)}">Delete</button>
    </div></td></tr>`;
}

function candidateEditModal(ctx) {
  let modal = $('#candidate-edit-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'candidate-edit-modal';
  modal.className = 'modal-backdrop hidden';
  modal.innerHTML = `<section class="employee-modal-card candidate-edit-card" role="dialog" aria-modal="true" aria-labelledby="candidate-edit-title">
    <div class="employee-modal-head candidate-edit-head"><div><small>RECRUITMENT · CANDIDATE REVIEW</small><h2 id="candidate-edit-title">Edit Candidate</h2><p id="candidate-edit-summary"></p></div><button type="button" class="modal-close" id="candidate-edit-close" aria-label="Close">×</button></div>
    <div id="candidate-edit-form-slot" class="candidate-edit-form-slot"></div>
    <div id="candidate-edit-error" class="form-error candidate-edit-error" role="alert"></div>
    <div class="employee-modal-actions candidate-edit-footer"><button type="button" class="btn btn-secondary" id="candidate-edit-cancel">Cancel</button><button type="button" class="btn btn-primary" id="candidate-edit-save">Save Changes</button></div>
  </section>`;
  document.body.append(modal);
  const close = () => { modal.classList.add('hidden'); editingApplicantId = null; adminEditorBinding = null; };
  $('#candidate-edit-close', modal).addEventListener('click', close);
  $('#candidate-edit-cancel', modal).addEventListener('click', close);
  ctx.bindSafeModalClose(modal, close, { closeOnBackdrop: false });
  $('#candidate-edit-save', modal).addEventListener('click', () => saveStage2Candidate(ctx));
  return modal;
}

async function openStage2CandidateEditor(ctx, applicant) {
  const modal = candidateEditModal(ctx);
  editingApplicantId = applicant.id;
  adminEditorBinding = null;
  const values = {
    ...(applicant.application_data || {}),
    nama: applicant.full_name || applicant.application_data?.nama || '',
    nik: applicant.nik || applicant.application_data?.nik || '',
    posisi: applicant.position || applicant.application_data?.posisi || '',
    cv_path: applicant.cv_path || '',
    ktp_path: applicant.ktp_path || ''
  };
  $('#candidate-edit-title', modal).textContent = `Edit · ${applicant.full_name || 'Unnamed'}`;
  $('#candidate-edit-summary', modal).textContent = `${values.nik} · ${values.posisi} · Five sections matching the candidate application form`;
  $('#candidate-edit-error', modal).textContent = '';
  const { renderAdminEditorMarkup, bindAdminEditorForm } = await ctx.loadApplicantModule();
  $('#candidate-edit-form-slot', modal).innerHTML = renderAdminEditorMarkup(values, ctx.getStage2PositionsCache());
  modal.classList.remove('hidden');

  const form = $('#admin-candidate-form', modal);
  $$('[data-admin-document]', modal).forEach(button => button.addEventListener('click', () => {
    const current = ctx.getApplicants().find(item => item.id === editingApplicantId);
    if (!current) return;
    const isKtp = button.dataset.adminDocument === 'ktp';
    const path = isKtp ? current.ktp_path : current.cv_path;
    if (!path) { ctx.say(`${isKtp ? 'ID card photo' : 'CV'} is unavailable.`); return; }
    openSignedDocumentInNewTab(ctx, isKtp ? 'candidate-identity' : 'candidate-files', path, isKtp ? 'ID Card' : 'CV', button);
  }));
  adminEditorBinding = await bindAdminEditorForm(form, values);
}

async function saveStage2Candidate(ctx) {
  const { supabase, say } = ctx;
  const applicants = ctx.getApplicants();
  const modal = $('#candidate-edit-modal');
  const errorBox = $('#candidate-edit-error', modal);
  const save = $('#candidate-edit-save', modal);
  const applicant = applicants.find(item => item.id === editingApplicantId);
  const form = $('#admin-candidate-form', modal);
  if (!applicant || !form || !adminEditorBinding) {
    errorBox.textContent = 'Editor form is not ready. Close and reopen the candidate record.';
    return;
  }
  const fullName = String(form.elements.namedItem('nama')?.value || '').trim();
  const nik = String(form.elements.namedItem('nik')?.value || '').replace(/\D/g, '');
  const position = String(form.elements.namedItem('posisi')?.value || '').trim();
  if (fullName.length < 2) { errorBox.textContent = 'Full name must be at least 2 characters.'; adminEditorBinding.goToStep(0); form.elements.namedItem('nama')?.focus(); return; }
  if (!/^\d{16}$/.test(nik)) { errorBox.textContent = 'ID Card NIK must be exactly 16 digits.'; adminEditorBinding.goToStep(0); form.elements.namedItem('nik')?.focus(); return; }
  if (!position) { errorBox.textContent = 'Applied position is required.'; adminEditorBinding.goToStep(0); form.elements.namedItem('posisi')?.focus(); return; }
  if (applicants.some(item => item.id !== applicant.id && item.nik === nik && String(item.position || '').toLowerCase() === position.toLowerCase())) {
    errorBox.textContent = 'A candidate record with this NIK and position already exists.';
    adminEditorBinding.goToStep(0);
    form.elements.namedItem('nik')?.focus();
    return;
  }
  let baseAppData = applicant.application_data || {};
  try {
    const { data: fullRow } = await supabase.from('applicants').select('application_data').eq('id', applicant.id).maybeSingle();
    if (fullRow?.application_data) baseAppData = fullRow.application_data;
  } catch {}
  const { collectAdminEditorData } = await ctx.loadApplicantModule();
  const nextData = collectAdminEditorData(form, baseAppData);
  nextData.nama = fullName;
  nextData.nik = nik;
  nextData.posisi = position;
  errorBox.textContent = '';
  save.disabled = true;
  save.textContent = 'Saving…';
  try {
    const nowIso = new Date().toISOString();
    const { data: updatedApp, error } = await supabase.from('applicants').update({
      full_name: fullName,
      nik,
      position,
      application_data: nextData,
      updated_at: nowIso
    }).eq('id', applicant.id).select('id,full_name,nik,position,stage,application_data,cv_path,ktp_path,created_at,updated_at').maybeSingle();
    if (error) throw error;
    const curApps = [...ctx.getApplicants()];
    const aIdx = curApps.findIndex(a => a.id === applicant.id);
    if (aIdx >= 0) {
      const mergedData = { ...(updatedApp?.application_data || nextData), _fullFormHydrated: true };
      curApps[aIdx] = {
        ...curApps[aIdx],
        ...(updatedApp || { full_name: fullName, nik, position, updated_at: nowIso }),
        application_data: mergedData
      };
      ctx.setApplicants(curApps);
      ctx.bumpDataRevision();
      void ctx.syncWorkspaceSliceCache(['applicants', 'meta']);
    } else {
      await ctx.refreshWorkspaceSlices(['applicants']);
    }
    say(`Updated record for ${fullName}.`);
    modal.classList.add('hidden');
    editingApplicantId = null;
    adminEditorBinding = null;
    renderStage2View(ctx);
  } catch (saveError) {
    errorBox.textContent = formatAppError(saveError, 'Failed to save candidate record.');
  } finally {
    save.disabled = false;
    save.textContent = 'Save Changes';
  }
}

function bindStage2DocumentActions(ctx) {
  const tbody = $('#candidate-rows');
  if (!tbody || tbody.dataset.docBound === '1') return;
  tbody.dataset.docBound = '1';
  tbody.addEventListener('click', event => {
    const applicants = ctx.getApplicants();
    const ktpBtn = event.target.closest('[data-stage2-ktp]');
    if (ktpBtn) {
      const record = applicants.find(item => item.id === ktpBtn.dataset.stage2Ktp);
      if (!record?.ktp_path) { ctx.say('ID Card file path not found.'); return; }
      openSignedDocumentInNewTab(ctx, 'candidate-identity', record.ktp_path, 'ID Card', ktpBtn);
      return;
    }
    const cvBtn = event.target.closest('[data-stage2-cv]');
    if (cvBtn) {
      const record = applicants.find(item => item.id === cvBtn.dataset.stage2Cv);
      if (!record?.cv_path) { ctx.say('CV file path not found.'); return; }
      openSignedDocumentInNewTab(ctx, 'candidate-files', record.cv_path, 'CV', cvBtn);
    }
  });
}

function bindStage2CandidateActions(ctx) {
  const tbody = $('#candidate-rows');
  if (!tbody || tbody.dataset.candBound === '1') return;
  tbody.dataset.candBound = '1';
  tbody.addEventListener('click', async event => {
    const { supabase, say, currentUserId } = ctx;
    const flags = ctx.getSchemaFlags();
    const editBtn = event.target.closest('[data-stage2-edit]');
    if (editBtn) {
      const targetId = editBtn.dataset.stage2Edit;
      let applicant = ctx.getApplicants().find(item => item.id === targetId);
      if (!applicant) return;
      try {
        const [, hydrated] = await Promise.all([
          ctx.loadPositionList(),
          ctx.hydrateSingleApplicantDetail(targetId, { requireAnswers: false, requireFullForm: true })
        ]);
        if (hydrated) applicant = hydrated;
        await openStage2CandidateEditor(ctx, applicant);
      } catch (error) {
        say(formatAppError(error, 'Unable to open candidate editor.'));
      }
      return;
    }

    const dupBtn = event.target.closest('[data-stage2-dup]');
    if (dupBtn) {
      const applicants = ctx.getApplicants();
      const applicant = applicants.find(item => item.id === dupBtn.dataset.stage2Dup);
      if (!applicant) return;
      const [{ openDuplicateCandidateModal }, positions] = await Promise.all([
        ctx.loadAdminModalsModule(),
        ctx.loadPositionList().catch(() => ctx.getStage2PositionsCache())
      ]);
      openDuplicateCandidateModal({
        applicant,
        positions,
        onSave: async newPosition => {
          const curApplicants = ctx.getApplicants();
          const payload = buildDuplicateCandidatePayload(applicant, newPosition, curApplicants);
          let insertRes = await supabase.from('applicants').insert(payload).select('*').single();
          if (insertRes.error && ctx.isMissingSchemaError(insertRes.error)) {
            const { duplicated_from: _drop, ...fallbackPayload } = payload;
            insertRes = await supabase.from('applicants').insert(fallbackPayload).select('*').single();
          }
          if (insertRes.error) {
            if (String(insertRes.error.message || '').includes('applicants_nik_unique')) {
              throw new Error('Database still enforces unique NIK across positions. Run SQL migration v2/v3 in Supabase SQL Editor.');
            }
            throw insertRes.error;
          }
          const inserted = insertRes.data;
          if (inserted?.id) {
            const sourceDisc = ctx.getDiscForApplicant(applicant);
            const discPayload = buildDuplicatedDiscPayload(sourceDisc, inserted.id);
            if (discPayload) {
              await supabase.from('disc_submissions').insert(discPayload).then(() => {}, () => {});
            }

            const intPayloads = buildDuplicatedInterviewPayloads(ctx.getInterviewsForApplicant(applicant.id, applicant), inserted, currentUserId);
            if (intPayloads.length && !flags.interviewsTableMissing) {
              const { error: intErr } = await supabase.from('candidate_interviews').insert(intPayloads);
              if (intErr) console.warn('Partial interview clone skipped:', intErr);
            }

            const sourceInvite = ctx.getInvitedCandidates().find(inv => inv.linked_applicant_id === applicant.id);
            const invitePayload = buildDuplicatedInvitePayload(sourceInvite, inserted, currentUserId);
            if (invitePayload && !flags.invitedTableMissing) {
              await supabase.from('invited_candidates').insert(invitePayload).then(() => {}, () => {});
            }
          }
          await ctx.refreshWorkspaceSlices(['applicants', 'interviews', 'invited']);
          say(`${applicant.full_name} duplicated to ${newPosition} with existing progress carried over.`);
          renderStage2View(ctx);
        }
      });
      return;
    }

    const delBtn = event.target.closest('[data-stage2-delete]');
    if (delBtn) {
      const applicant = ctx.getApplicants().find(item => item.id === delBtn.dataset.stage2Delete);
      if (!applicant) return;
      if (ctx.getEmployees().some(employee => employee.applicant_id === applicant.id)) {
        say('Candidate is already linked to Employee Directory. Remove or update the employee record first.');
        return;
      }
      const { openConfirmDialog } = await ctx.loadAdminModalsModule();
      const confirmed = await openConfirmDialog({
        title: 'Delete Candidate',
        message: `Delete candidate ${applicant.full_name} (NIK ${applicant.nik})?`,
        confirmLabel: 'Delete',
        danger: true
      });
      if (!confirmed) return;
      delBtn.disabled = true;
      delBtn.textContent = 'Deleting…';
      try {
        const { error } = await supabase.from('applicants').delete().eq('id', applicant.id);
        if (error) throw error;
        ctx.setApplicants(ctx.getApplicants().filter(item => item.id !== applicant.id));
        ctx.bumpDataRevision();
        void ctx.syncWorkspaceSliceCache(['applicants']);
        say(`Deleted candidate ${applicant.full_name}.`);
        renderStage2View(ctx);
      } catch (error) {
        delBtn.disabled = false;
        delBtn.textContent = 'Delete';
        say(formatAppError(error, 'Failed to delete candidate.'));
      }
    }
  });
}

function getStage2SearchText(ctx, item) {
  if (item._search !== null) return item._search;
  const row = item.row;
  item._search = `${row.full_name || ''} ${row.nik || ''} ${row.position || ''} ${ctx.resolveCandidateBrandKey(row)} ${Object.entries(row.application_data || {}).filter(([k]) => k !== 'alamat_tipe').map(([k, v]) => (k === 'alamat_jalan' ? stripAddressTypePrefix(v, row.application_data?.alamat_tipe) : v)).join(' ')}`.toLowerCase();
  return item._search;
}

export function renderStage2View(ctx) {
  const idx = ctx.getWorkspaceIndexes();
  const baseRows = ctx.getApplicants().filter(row => row.stage !== 'stage1_pending');
  const availableMonths = collectAvailableMonthKeys(baseRows.map(r => r.created_at));
  const allRows = filterRecordsByMonthPeriod(baseRows, stage2PeriodMonth, r => r.created_at);
  const keys = getMemoizedStage2FieldKeys(ctx, allRows, stage2PeriodMonth);
  const keyClasses = keys.map(stage2CellClass);
  const indexedRows = allRows.map(row => ({ row, _search: null }));
  const headerCells = [
    '<th>APPLICANT</th>',
    '<th>POSITION</th>',
    ...keys.map((key, i) => {
      const cls = keyClasses[i];
      return `<th${cls ? ` class="${cls}"` : ''}>${esc(ctx.applicationFieldLabel(key).toUpperCase())}</th>`;
    }),
    '<th>ID CARD</th>', '<th>CV</th>', '<th>STATUS</th>', '<th>ACTIONS</th>'
  ].join('');
  const monthFilterHtml = ctx.buildMonthPeriodSelectHtml('stage2-month-filter', stage2PeriodMonth, availableMonths, 'Periode Candidate List');
  ctx.content.innerHTML = ctx.header('Candidate List', '', '<button class="btn btn-secondary" id="refresh-stage2">Refresh ↻</button>') +
    `<section class="panel table-panel stage2-candidate-panel">${ctx.tableToolbar('Search name / NIK / position…', 'Candidate List', monthFilterHtml)}
      <div class="table-wrap recruitment-data-scroll"><table class="data-table recruitment-wide-table"><thead><tr>${headerCells}</tr></thead><tbody id="candidate-rows"></tbody></table></div><div id="stage2-pager"></div></section>`;
  $('#refresh-stage2')?.addEventListener('click', () => ctx.loadView('stage2', true));
  $('#stage2-month-filter')?.addEventListener('change', e => {
    stage2PeriodMonth = e.target.value || 'all';
    renderStage2View(ctx);
  });

  let currentQuery = '';
  let currentPage = 1;
  let currentPageSize = 150;

  const paint = () => {
    const filtered = currentQuery
      ? indexedRows.filter(item => getStage2SearchText(ctx, item).includes(currentQuery)).map(item => item.row)
      : allRows;
    const paged = paginateRows(filtered, currentPage, currentPageSize);
    currentPage = paged.page;
    renderChunkedRows($('#candidate-rows'), paged.items, row => stage2RowHtml(ctx, row, keys, idx, keyClasses), {
      initialCount: 16,
      chunkSize: 16,
      emptyHtml: ctx.emptyRow(6 + keys.length, stage2PeriodMonth === 'all' ? 'No candidate forms' : 'No candidate forms in this period')
    });
    ctx.renderPaginationFooter($('#stage2-pager'), paged, (nextPage, nextSize) => {
      currentPage = nextPage;
      currentPageSize = nextSize;
      paint();
    });
    bindStage2DocumentActions(ctx);
    bindStage2CandidateActions(ctx);
  };
  paint();
  ctx.bindSearch('#table-search', query => {
    currentQuery = query;
    currentPage = 1;
    paint();
  });
}

export function renderStage3View(ctx) {
  const idx = ctx.getWorkspaceIndexes();
  const discDateOf = row => ctx.getDiscForApplicant(row)?.completed_at || row.created_at;
  const baseRows = ctx.getApplicants().filter(row => ctx.getDiscForApplicant(row) || row.stage === 'disc_completed' || row.stage === 'hired');
  const availableMonths = collectAvailableMonthKeys(baseRows.map(discDateOf));
  const rows = filterRecordsByMonthPeriod(baseRows, stage3PeriodMonth, discDateOf);
  const indexedRows = rows.map(row => ({ row, _search: null }));
  const getStage3Search = item => {
    if (item._search === null) {
      const r = item.row;
      item._search = `${r.full_name || ''} ${r.nik || ''} ${r.position || ''} ${ctx.resolveCandidateBrandKey(r)}`.toLowerCase();
    }
    return item._search;
  };
  const monthFilterHtml = ctx.buildMonthPeriodSelectHtml('stage3-month-filter', stage3PeriodMonth, availableMonths, 'Periode DISC Assessment');
  ctx.content.innerHTML = ctx.header('DISC Assessment', '', '<button class="btn btn-secondary" id="refresh-stage3">Refresh &#8635;</button>') +
    `<section class="panel table-panel">${ctx.tableToolbar('Search candidates…', 'DISC Assessment', monthFilterHtml)}<div class="table-wrap recruitment-data-scroll"><table class="data-table recruitment-wide-table disc-assessment-table">
      <thead><tr><th>APPLICANT / NIK</th><th>POSITION</th><th>AGE</th><th>STATUS</th><th>DISC GRAPHS (G1 · G2 · G3)</th><th>PERSONALITY / NATURAL PATTERN</th><th>ACTIONS</th></tr></thead>
      <tbody id="candidate-rows"></tbody></table></div><div id="stage3-pager"></div></section>`;

  $('#refresh-stage3')?.addEventListener('click', () => ctx.loadView('stage3', true));
  $('#stage3-month-filter')?.addEventListener('change', e => {
    stage3PeriodMonth = e.target.value || 'all';
    renderStage3View(ctx);
  });

  let currentQuery = '';
  let currentPage = 1;
  let currentPageSize = 150;

  const paint = () => {
    const filtered = currentQuery
      ? indexedRows.filter(item => getStage3Search(item).includes(currentQuery)).map(item => item.row)
      : rows;
    const paged = paginateRows(filtered, currentPage, currentPageSize);
    currentPage = paged.page;
    renderChunkedRows($('#candidate-rows'), paged.items, row => ctx.applicantRowHtml(row, 'both', idx), {
      initialCount: 16,
      chunkSize: 16,
      emptyHtml: ctx.emptyRow(7, stage3PeriodMonth === 'all' ? 'No data available' : 'No DISC assessments in this period')
    });
    ctx.renderPaginationFooter($('#stage3-pager'), paged, (nextPage, nextSize) => {
      currentPage = nextPage;
      currentPageSize = nextSize;
      paint();
    });
    ctx.bindPrint();
  };
  paint();
  ctx.bindSearch('#table-search', query => {
    currentQuery = query;
    currentPage = 1;
    paint();
  });
}

/* ============================================================================
 * INVITED VIEW — 2-Card Switcher (Invited Candidates / CV Screening)
 * ============================================================================ */
function invitedCandidateRowHtml(row) {
  const statusTone = resolveInviteStatusTone(row.status);
  return `<tr data-inv-row="${esc(row.rowKey)}">
    <td style="white-space:nowrap" data-sort-value="${esc(row.inviteDate || '')}"><span class="interview-date-meta">${esc(formatDmyDash(row.inviteDate || ''))}</span></td>
    <td><b>${esc(row.candidateName)}</b>${row.notes ? `<small class="table-subline">${esc(row.notes)}</small>` : ''}</td>
    <td>${esc(row.appliedPosition)}${row.isDuplicated ? '<small class="table-subline">Duplicated position</small>' : ''}</td>
    <td>${esc(row.source)}</td>
    <td><span class="status-pill ${statusTone}">${esc(row.status)}</span></td>
    <td><div class="row-actions">
      <button type="button" class="icon-btn" data-inv-edit="${esc(row.rowKey)}">Edit</button>
      <button type="button" class="icon-btn danger" data-inv-delete="${esc(row.rowKey)}">Delete</button>
    </div></td>
  </tr>`;
}

export function renderInvitedViewModule(ctx) {
  const idx = ctx.getWorkspaceIndexes();
  const flags = ctx.getSchemaFlags();
  const applicants = ctx.getApplicants();
  const stage1Leads = ctx.getStage1Leads();
  const invitedCandidates = ctx.getInvitedCandidates();
  const cvScreenings = ctx.getCvScreenings();

  const allBuiltRows = ctx.getMemoizedInvitedRows();
  const screeningMergedList = mergeCvScreeningsWithAuto({
    manualScreenings: cvScreenings,
    stage1Leads,
    applicants,
    invitedCandidates,
    indexes: idx
  });
  const availableMonths = collectAvailableMonthKeys([
    ...allBuiltRows.map(r => r.inviteDate),
    ...screeningMergedList.map(s => resolveCvScreeningDate(s)),
    cvScreeningDateRange.startDate,
    cvScreeningDateRange.endDate
  ]);
  const effectiveInviteMonth = invitedPeriodMonth === 'custom' ? 'all' : invitedPeriodMonth;
  const allRows = filterRecordsByMonthPeriod(allBuiltRows, effectiveInviteMonth, r => r.inviteDate);
  const inviteRowByKey = new Map(allBuiltRows.map(r => [r.rowKey, r]));
  const indexedInviteRows = allRows.map(r => ({ row: r, _search: null }));
  const getInviteSearch = item => {
    if (item._search === null) {
      const r = item.row;
      item._search = `${r.inviteDate} ${r.candidateName} ${r.appliedPosition} ${r.source} ${r.status} ${r.notes}`.toLowerCase();
    }
    return item._search;
  };
  const getAggregatedScreeningSummary = () => aggregateCvScreeningBySource(ctx.getCvScreenings(), {
    ...cvScreeningDateRange,
    stage1Leads: ctx.getStage1Leads(),
    applicants: ctx.getApplicants(),
    invitedCandidates: ctx.getInvitedCandidates(),
    indexes: ctx.getWorkspaceIndexes()
  });
  let screeningSummary = getAggregatedScreeningSummary();
  const linkedApplicantIds = new Set(invitedCandidates.map(i => i.linked_applicant_id).filter(Boolean));

  const migrationBanner = (!ctx.isDemoMode && (flags.invitedTableMissing || flags.cvScreeningsTableMissing))
    ? `<div class="upload-preview-box" style="margin-bottom:14px;border-color:#fca5a5;background:#fef2f2;color:#991b1b">Supabase tables <code>invited_candidates</code> / <code>cv_screenings</code> are not created yet. Run <code>database/migrations/20261121_hrga_workspace_v3.sql</code> and <code>v4</code> in Supabase SQL Editor.</div>`
    : '';

  const screeningRowHtml = item => `<tr>
        <td style="white-space:nowrap" data-sort-value="${esc(item.screeningDate || '')}">${item.screeningDate ? `<span class="interview-date-meta">${esc(formatDmyDash(item.screeningDate))}</span>` : '-'}</td>
        <td><b>${esc(item.position || '-')}</b></td>
        <td><b>${esc(item.source)}</b>${item.notes ? `<small class="table-subline">${esc(item.notes)}</small>` : ''}</td>
        <td><span class="status-pill blue">${item.screeningCount}</span> ${item.isAuto ? '<span class="status-pill teal">Auto</span>' : '<span class="status-pill gray">Manual</span>'}</td>
        <td><div class="row-actions">
          <button type="button" class="icon-btn" data-scr-edit="${esc(item.rowKey)}">Edit</button>
          ${item.id ? `<button type="button" class="icon-btn danger" data-scr-delete="${esc(item.id)}">Delete</button>` : ''}
        </div></td>
      </tr>`;

  const emptyScreeningMsg = () => (cvScreeningDateRange.startDate || cvScreeningDateRange.endDate)
    ? 'No CV screening counts in this period'
    : 'No CV screening counts added yet';

  const invitedCountLabel = `${allRows.length} kandidat`;
  const screeningCountLabel = `${screeningSummary.totalCount} CV`;

  ctx.content.innerHTML = ctx.header('Invited', '',
    ctx.buildMonthPeriodSelectHtml('invited-month-filter', invitedPeriodMonth, availableMonths, 'Periode Invited & CV Screening') +
    '<button type="button" class="btn btn-secondary" id="refresh-invited">Refresh ↻</button>' +
    '<button type="button" class="btn btn-primary" id="add-invited-candidate">+ Add to List</button>'
  ) + migrationBanner + `
    <section class="stage1-card-switch" role="tablist" aria-label="Invited Views">
      <button type="button" class="stage1-switch-card ${invitedActiveCard === 'invited' ? 'is-active' : ''}" data-invited-card="invited" role="tab" aria-selected="${invitedActiveCard === 'invited'}">
        <span class="stage1-switch-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>
        </span>
        <span class="stage1-switch-copy">
          <span class="stage1-switch-head">
            <strong>Invited Candidates</strong>
            <span class="stage1-switch-badge" id="invited-tab-badge">${esc(invitedCountLabel)}</span>
          </span>
        </span>
      </button>
      <button type="button" class="stage1-switch-card ${invitedActiveCard === 'screening' ? 'is-active' : ''}" data-invited-card="screening" role="tab" aria-selected="${invitedActiveCard === 'screening'}">
        <span class="stage1-switch-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        </span>
        <span class="stage1-switch-copy">
          <span class="stage1-switch-head">
            <strong>CV Screening</strong>
            <span class="stage1-switch-badge" id="screening-tab-badge">${esc(screeningCountLabel)}</span>
          </span>
        </span>
      </button>
    </section>
    <div id="invited-card-host"></div>`;

  $('#refresh-invited')?.addEventListener('click', () => ctx.loadView('invited', true));
  $('#invited-month-filter')?.addEventListener('change', e => {
    const val = e.target.value || 'all';
    invitedPeriodMonth = val;
    cvScreeningDateRange = getMonthDateBounds(val);
    renderInvitedViewModule(ctx);
  });

  const openInviteEditor = async (existingRow = null) => {
    const [{ openInvitedCandidateModal }, positions] = await Promise.all([
      ctx.loadAdminModalsModule(),
      ctx.loadPositionList().catch(() => ctx.getStage2PositionsCache())
    ]);
    openInvitedCandidateModal({
      existing: existingRow,
      positions,
      applicants: ctx.getApplicants(),
      linkedApplicantIds,
      onSave: async payload => {
        const nowIso = new Date().toISOString();
        const recordPayload = {
          invite_date: payload.invite_date,
          candidate_name: payload.candidate_name,
          applied_position: payload.applied_position,
          source: payload.source,
          status: payload.status,
          linked_applicant_id: payload.linked_applicant_id,
          linked_stage1_id: payload.linked_stage1_id || null,
          notes: payload.notes,
          updated_at: nowIso
        };
        const curDismissed = ctx.getDismissedInvitedKeys();
        if (ctx.isDemoMode || !ctx.supabase) {
          const curInv = ctx.getInvitedCandidates();
          if (payload.id) {
            ctx.setInvitedCandidates(curInv.map(item => (item.id === payload.id ? { ...item, ...recordPayload } : item)));
            ctx.say(`Updated invite record for ${payload.candidate_name}.`);
          } else {
            ctx.setInvitedCandidates([{ id: `inv-demo-${Date.now()}`, ...recordPayload, created_at: nowIso }, ...curInv]);
            const cleanDismissed = curDismissed.filter(k =>
              k !== (payload.linked_applicant_id ? `app:${payload.linked_applicant_id}` : '') &&
              k !== (payload.linked_stage1_id ? `stage1:${payload.linked_stage1_id}` : '')
            );
            if (cleanDismissed.length !== curDismissed.length) {
              await ctx.persistDismissedInvitedKeys(cleanDismissed);
            }
            ctx.say(`Added ${payload.candidate_name} to Invited Candidates.`);
          }
          ctx.bumpDataRevision();
          renderInvitedViewModule(ctx);
          return;
        }
        if (flags.invitedTableMissing) {
          throw new Error('Run database/migrations/20261121_hrga_workspace_v3.sql in Supabase SQL Editor first.');
        }
        const curInv = [...ctx.getInvitedCandidates()];
        if (payload.id) {
          const { data: updInv, error } = await ctx.supabase
            .from('invited_candidates')
            .update(recordPayload)
            .eq('id', payload.id)
            .select('*')
            .maybeSingle();
          if (error) throw error;
          const idx = curInv.findIndex(i => i.id === payload.id);
          if (idx >= 0) curInv[idx] = { ...curInv[idx], ...(updInv || recordPayload) };
          else if (updInv) curInv.unshift(updInv);
          ctx.setInvitedCandidates(curInv);
          ctx.bumpDataRevision();
          void ctx.syncWorkspaceSliceCache(['invited', 'meta']);
          ctx.say(`Updated invite record for ${payload.candidate_name}.`);
        } else {
          const { data: insInv, error } = await ctx.supabase
            .from('invited_candidates')
            .insert({
              ...recordPayload,
              created_by: ctx.currentUserId
            })
            .select('*')
            .maybeSingle();
          if (error) throw error;
          if (insInv) {
            curInv.unshift(insInv);
            ctx.setInvitedCandidates(curInv);
          }
          const cleanDismissed = curDismissed.filter(k =>
            k !== (payload.linked_applicant_id ? `app:${payload.linked_applicant_id}` : '') &&
            k !== (payload.linked_stage1_id ? `stage1:${payload.linked_stage1_id}` : '')
          );
          if (cleanDismissed.length !== curDismissed.length) {
            await ctx.persistDismissedInvitedKeys(cleanDismissed);
          }
          if (!insInv) {
            await ctx.refreshWorkspaceSlices(['invited', 'dismissed']);
          } else {
            ctx.bumpDataRevision();
            void ctx.syncWorkspaceSliceCache(['invited', 'dismissed', 'meta']);
          }
          ctx.say(`Added ${payload.candidate_name} to Invited Candidates.`);
        }
        renderInvitedViewModule(ctx);
      }
    });
  };

  const bindInviteRowActions = () => {
    const tbody = $('#invited-rows');
    if (!tbody || tbody.dataset.invBound === '1') return;
    tbody.dataset.invBound = '1';
    tbody.addEventListener('click', async event => {
      const editBtn = event.target.closest('[data-inv-edit]');
      if (editBtn) {
        const target = inviteRowByKey.get(editBtn.dataset.invEdit);
        if (target) openInviteEditor(target);
        return;
      }
      const delBtn = event.target.closest('[data-inv-delete]');
      if (!delBtn) return;
      const rowKey = delBtn.dataset.invDelete;
      const target = inviteRowByKey.get(rowKey);
      if (!target) return;
      const confirmMsg = target.isManual
        ? `Delete invited record for ${target.candidateName}?`
        : `Remove ${target.candidateName} from Invited Candidates list? (The candidate profile in Candidate List / Lead Register will remain intact.)`;
      const { openConfirmDialog } = await ctx.loadAdminModalsModule();
      const ok = await openConfirmDialog({
        title: 'Delete Invited Candidate',
        message: confirmMsg,
        confirmLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      try {
        const extraDismissed = [];
        if (!target.isManual) extraDismissed.push(target.rowKey);
        if (target.linkedApplicantId) extraDismissed.push(`app:${target.linkedApplicantId}`);
        if (target.linkedStage1Id) extraDismissed.push(`stage1:${target.linkedStage1Id}`);

        if (ctx.isDemoMode || !ctx.supabase) {
          if (target.isManual && target.manualId) {
            ctx.setInvitedCandidates(ctx.getInvitedCandidates().filter(i => i.id !== target.manualId));
          }
          if (extraDismissed.length) {
            await ctx.persistDismissedInvitedKeys([...ctx.getDismissedInvitedKeys(), ...extraDismissed]);
          }
          ctx.bumpDataRevision();
          ctx.say(`Removed ${target.candidateName} from Invited Candidates.`);
          renderInvitedViewModule(ctx);
          return;
        }
        if (target.isManual && target.manualId) {
          const { error } = await ctx.supabase.from('invited_candidates').delete().eq('id', target.manualId);
          if (error) throw error;
          ctx.setInvitedCandidates(ctx.getInvitedCandidates().filter(i => i.id !== target.manualId));
        }
        if (extraDismissed.length) {
          await ctx.persistDismissedInvitedKeys([...ctx.getDismissedInvitedKeys(), ...extraDismissed]);
        }
        ctx.bumpDataRevision();
        void ctx.syncWorkspaceSliceCache(['invited', 'meta']);
        ctx.say(`Removed ${target.candidateName} from Invited Candidates.`);
        renderInvitedViewModule(ctx);
      } catch (err) {
        ctx.say(formatAppError(err, 'Failed to delete invited candidate.'));
      }
    });
  };

  const openScreeningEditor = async (existing = null) => {
    const [{ openCvScreeningModal }, positions] = await Promise.all([
      ctx.loadAdminModalsModule(),
      ctx.loadPositionList().catch(() => ctx.getStage2PositionsCache())
    ]);
    openCvScreeningModal({
      existing,
      positions,
      onSave: async payload => {
        const curScreenings = ctx.getCvScreenings();
        const matchedExisting = payload.id
          ? curScreenings.find(s => s.id === payload.id)
          : curScreenings.find(s =>
              String(s.position || '').trim().toLowerCase() === payload.position.toLowerCase() &&
              String(s.source || '').trim().toLowerCase() === payload.source.toLowerCase() &&
              resolveCvScreeningDate(s) === payload.screening_date
            );
        const recordPayload = {
          screening_date: payload.screening_date,
          position: payload.position,
          source: payload.source,
          screening_count: payload.screening_count,
          notes: payload.notes,
          updated_by: ctx.currentUserId,
          updated_at: `${payload.screening_date}T12:00:00.000Z`
        };
        if (ctx.isDemoMode || !ctx.supabase) {
          if (matchedExisting?.id) {
            ctx.setCvScreenings(curScreenings.map(s => (s.id === matchedExisting.id ? { ...s, ...recordPayload } : s)));
          } else {
            ctx.setCvScreenings([...curScreenings, { id: `scr-demo-${Date.now()}`, ...recordPayload }]);
          }
          ctx.bumpDataRevision();
          ctx.say(`CV screening count saved for ${payload.position} (${payload.source}).`);
          renderInvitedViewModule(ctx);
          return;
        }
        if (flags.cvScreeningsTableMissing) {
          throw new Error('Run database/migrations/20261121_hrga_workspace_v3.sql & v4 in Supabase SQL Editor first.');
        }
        const stripMissingCols = (src, err) => {
          const msg = String(err?.message || '').toLowerCase();
          const out = { ...src };
          if (msg.includes('screening_date')) delete out.screening_date;
          if (msg.includes('position')) delete out.position;
          return out;
        };
        let savedScrRow = null;
        if (matchedExisting?.id) {
          let { data: updScr, error } = await ctx.supabase.from('cv_screenings').update(recordPayload).eq('id', matchedExisting.id).select('*').maybeSingle();
          if (error && ctx.isMissingSchemaError(error)) {
            const compatPayload = stripMissingCols(recordPayload, error);
            ({ data: updScr, error } = await ctx.supabase.from('cv_screenings').update(compatPayload).eq('id', matchedExisting.id).select('*').maybeSingle());
          }
          if (error) throw error;
          savedScrRow = updScr || { ...matchedExisting, ...recordPayload };
        } else {
          let { data: insScr, error } = await ctx.supabase.from('cv_screenings').insert(recordPayload).select('*').maybeSingle();
          if (error && ctx.isMissingSchemaError(error)) {
            const compatPayload = stripMissingCols(recordPayload, error);
            if (!('position' in compatPayload)) {
              ({ data: insScr, error } = await ctx.supabase.from('cv_screenings').upsert(compatPayload, { onConflict: 'source' }).select('*').maybeSingle());
            } else {
              ({ data: insScr, error } = await ctx.supabase.from('cv_screenings').insert(compatPayload).select('*').maybeSingle());
            }
          }
          if (error) {
            const msg = String(error.message || '').toLowerCase();
            if (msg.includes('cv_screenings_source_key')) {
              throw new Error('Run database/migrations/20261121_hrga_workspace_v4.sql in Supabase SQL Editor to store screenings by Position & Source.');
            }
            if (msg.includes('cv_screenings_position_source_unique')) {
              throw new Error('Run database/migrations/20261206_hrga_v13_cv_screening_date.sql in Supabase SQL Editor to store multiple screening dates for the same Position & Source.');
            }
            throw error;
          }
          savedScrRow = insScr;
        }
        if (savedScrRow?.id) {
          const nextScr = [...curScreenings];
          const sIdx = nextScr.findIndex(s => s.id === savedScrRow.id);
          if (sIdx >= 0) nextScr[sIdx] = { ...nextScr[sIdx], ...savedScrRow };
          else nextScr.unshift(savedScrRow);
          ctx.setCvScreenings(nextScr);
          ctx.bumpDataRevision();
          void ctx.syncWorkspaceSliceCache(['screenings', 'meta']);
        } else {
          await ctx.refreshWorkspaceSlices(['screenings']);
        }
        ctx.say(`CV screening count saved for ${payload.position} (${payload.source}).`);
        renderInvitedViewModule(ctx);
      }
    });
  };

  const bindScreeningActions = () => {
    const tbody = $('#screening-rows');
    if (!tbody || tbody.dataset.scrBound === '1') return;
    tbody.dataset.scrBound = '1';
    tbody.addEventListener('click', async event => {
      const editBtn = event.target.closest('[data-scr-edit]');
      if (editBtn) {
        const item = screeningSummary.items.find(s => s.rowKey === editBtn.dataset.scrEdit);
        if (item) openScreeningEditor(item);
        return;
      }
      const delBtn = event.target.closest('[data-scr-delete]');
      if (!delBtn) return;
      const id = delBtn.dataset.scrDelete;
      const { openConfirmDialog } = await ctx.loadAdminModalsModule();
      const ok = await openConfirmDialog({
        title: 'Delete CV Screening Entry',
        message: 'Remove this CV screening entry?',
        confirmLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      try {
        if (ctx.isDemoMode || !ctx.supabase) {
          ctx.setCvScreenings(ctx.getCvScreenings().filter(s => s.id !== id));
          ctx.bumpDataRevision();
          ctx.say('CV screening entry removed.');
          renderInvitedViewModule(ctx);
          return;
        }
        const { error } = await ctx.supabase.from('cv_screenings').delete().eq('id', id);
        if (error) throw error;
        ctx.setCvScreenings(ctx.getCvScreenings().filter(s => s.id !== id));
        ctx.bumpDataRevision();
        void ctx.syncWorkspaceSliceCache(['screenings', 'meta']);
        ctx.say('CV screening entry removed.');
        renderInvitedViewModule(ctx);
      } catch (err) {
        ctx.say(formatAppError(err, 'Failed to delete CV screening entry.'));
      }
    });
  };

  $('#add-invited-candidate')?.addEventListener('click', () => openInviteEditor(null));

  let invQuery = '';
  let invPage = 1;
  let invPageSize = 150;
  let scrQuery = '';
  let scrPage = 1;
  let scrPageSize = 150;

  const renderInvitedCardHost = () => {
    const host = $('#invited-card-host');
    if (!host) return;
    $$('[data-invited-card]').forEach(btn => {
      const isAct = btn.dataset.invitedCard === invitedActiveCard;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });

    if (invitedActiveCard === 'screening') {
      const hasScrRange = Boolean(cvScreeningDateRange.startDate || cvScreeningDateRange.endDate);
      host.innerHTML = `<section class="panel table-panel cv-screening-panel">
        <div class="panel-head">
          <div><h3>CV Screening</h3><small class="subtle">Total: <b id="screening-total">${screeningSummary.totalCount}</b></small></div>
          <div class="cv-screening-actions">
            <div class="date-range-filter" aria-label="Filter tanggal CV Screening">
              <input id="scr-date-from" type="date" value="${esc(cvScreeningDateRange.startDate)}" aria-label="Tanggal mulai CV Screening" title="Dari tanggal">
              <span class="date-range-sep">–</span>
              <input id="scr-date-to" type="date" value="${esc(cvScreeningDateRange.endDate)}" aria-label="Tanggal akhir CV Screening" title="Sampai tanggal">
              <button type="button" class="btn btn-secondary btn-xs${hasScrRange ? '' : ' hidden'}" id="scr-date-reset">All Periode</button>
            </div>
            <input id="table-search" class="scr-search-input" type="search" placeholder="Search position / source / notes…" value="${esc(scrQuery)}">
            <button type="button" class="btn btn-secondary btn-xs" id="add-cv-screening">+ Add Screening</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>DATE</th><th>POSITION</th><th>SOURCE</th><th>SCREENING COUNT</th><th>ACTIONS</th></tr></thead>
            <tbody id="screening-rows"></tbody>
          </table>
        </div>
        <div id="screening-pager"></div>
      </section>`;

      const syncTopMonthSelectFromRange = () => {
        const detected = detectMonthKeyFromDateRange(cvScreeningDateRange);
        invitedPeriodMonth = detected;
        const sel = $('#invited-month-filter');
        if (!sel) return;
        if (detected === 'custom' && !sel.querySelector('option[value="custom"]')) {
          const opt = document.createElement('option');
          opt.value = 'custom';
          opt.textContent = 'Rentang Kustom';
          sel.insertBefore(opt, sel.firstChild);
        } else if (detected !== 'custom') {
          sel.querySelector('option[value="custom"]')?.remove();
        }
        sel.value = detected;
      };

      const paintScreenings = () => {
        screeningSummary = getAggregatedScreeningSummary();
        const totalEl = $('#screening-total');
        if (totalEl) totalEl.textContent = String(screeningSummary.totalCount);
        const badgeEl = $('#screening-tab-badge');
        if (badgeEl) badgeEl.textContent = `${screeningSummary.totalCount} CV`;
        const q = scrQuery;
        const filtered = q
          ? screeningSummary.items.filter(s => `${s.screeningDate || ''} ${s.position || ''} ${s.source || ''} ${s.notes || ''}`.toLowerCase().includes(q))
          : screeningSummary.items;
        const paged = paginateRows(filtered, scrPage, scrPageSize);
        scrPage = paged.page;
        renderChunkedRows($('#screening-rows'), paged.items, screeningRowHtml, {
          initialCount: 25,
          chunkSize: 40,
          emptyHtml: ctx.emptyRow(5, emptyScreeningMsg())
        });
        ctx.renderPaginationFooter($('#screening-pager'), paged, (nextPage, nextSize) => {
          scrPage = nextPage;
          scrPageSize = nextSize;
          paintScreenings();
        });
        const resetEl = $('#scr-date-reset');
        if (resetEl) resetEl.classList.toggle('hidden', !cvScreeningDateRange.startDate && !cvScreeningDateRange.endDate);
        bindScreeningActions();
      };

      paintScreenings();
      $('#add-cv-screening')?.addEventListener('click', () => openScreeningEditor(null));
      $('#scr-date-from')?.addEventListener('change', e => {
        cvScreeningDateRange = { ...cvScreeningDateRange, startDate: e.target.value || '' };
        syncTopMonthSelectFromRange();
        scrPage = 1;
        paintScreenings();
      });
      $('#scr-date-to')?.addEventListener('change', e => {
        cvScreeningDateRange = { ...cvScreeningDateRange, endDate: e.target.value || '' };
        syncTopMonthSelectFromRange();
        scrPage = 1;
        paintScreenings();
      });
      $('#scr-date-reset')?.addEventListener('click', () => {
        invitedPeriodMonth = 'all';
        cvScreeningDateRange = { startDate: '', endDate: '' };
        if ($('#scr-date-from')) $('#scr-date-from').value = '';
        if ($('#scr-date-to')) $('#scr-date-to').value = '';
        syncTopMonthSelectFromRange();
        scrPage = 1;
        paintScreenings();
      });
      ctx.bindSearch('#table-search', query => {
        scrQuery = query;
        scrPage = 1;
        paintScreenings();
      });
      return;
    }

    host.innerHTML = `<section class="panel table-panel">
      ${ctx.tableToolbar('Search date / name / position / source / status…', 'Invited Candidates')}
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>DATE</th><th>NAME</th><th>APPLIED POSITION</th><th>SOURCE</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
          <tbody id="invited-rows"></tbody>
        </table>
      </div>
      <div id="invited-pager"></div>
    </section>`;
    if ($('#table-search') && invQuery) $('#table-search').value = invQuery;

    const paintInvited = () => {
      const filtered = invQuery
        ? indexedInviteRows.filter(item => getInviteSearch(item).includes(invQuery)).map(item => item.row)
        : allRows;
      const paged = paginateRows(filtered, invPage, invPageSize);
      invPage = paged.page;
      renderChunkedRows($('#invited-rows'), paged.items, row => invitedCandidateRowHtml(row), {
        initialCount: 40,
        chunkSize: 55,
        emptyHtml: ctx.emptyRow(6, effectiveInviteMonth === 'all' ? 'No invited candidates recorded yet' : 'No invited candidates in this period')
      });
      ctx.renderPaginationFooter($('#invited-pager'), paged, (nextPage, nextSize) => {
        invPage = nextPage;
        invPageSize = nextSize;
        paintInvited();
      });
      bindInviteRowActions();
    };
    paintInvited();
    ctx.bindSearch('#table-search', query => {
      invQuery = query;
      invPage = 1;
      paintInvited();
    });
  };

  $$('[data-invited-card]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextCard = btn.dataset.invitedCard === 'screening' ? 'screening' : 'invited';
      if (invitedActiveCard === nextCard) return;
      invitedActiveCard = nextCard;
      renderInvitedCardHost();
    });
  });

  renderInvitedCardHost();
}

/* ============================================================================
 * INTERVIEW PIPELINE (5-Card Switcher)
 * ============================================================================ */
function buildUnifiedInterviewCandidates(ctx) {
  const rev = ctx.getDataRevision();
  if (unifiedInterviewCandidatesMemo && unifiedInterviewCandidatesMemo.rev === rev) {
    return unifiedInterviewCandidatesMemo.list;
  }
  const applicants = ctx.getApplicants();
  const stage1Leads = ctx.getStage1Leads();
  const fromApplicants = [];
  for (let i = 0; i < applicants.length; i += 1) {
    const a = applicants[i];
    if (!a) continue;
    fromApplicants.push({
      key: `applicant:${a.id}`,
      source_type: 'applicant',
      applicant_id: a.id,
      stage1_id: null,
      candidate_name: a.full_name,
      candidate_nik: a.nik || '',
      candidate_whatsapp: a.application_data?.telepon || '',
      applied_position: a.position || a.application_data?.posisi || '',
      applicantRef: a
    });
  }
  const fromLead = [];
  for (let i = 0; i < stage1Leads.length; i += 1) {
    const s = stage1Leads[i];
    if (!s) continue;
    fromLead.push({
      key: `stage1:${s.id}`,
      source_type: 'stage1',
      applicant_id: null,
      stage1_id: s.id,
      candidate_name: s.full_name,
      candidate_nik: '',
      candidate_whatsapp: s.whatsapp || '',
      applied_position: s.position || '',
      applicantRef: null
    });
  }
  const list = [...fromApplicants, ...fromLead];
  unifiedInterviewCandidatesMemo = { rev, list };
  return list;
}

function getInterviewByIdMap(ctx) {
  const rev = ctx.getDataRevision();
  if (interviewByIdMapMemo && interviewByIdMapMemo.rev === rev) {
    return interviewByIdMapMemo.map;
  }
  const interviews = ctx.getInterviews();
  const map = new Map();
  for (let i = 0; i < interviews.length; i += 1) {
    const row = interviews[i];
    if (row && row.id !== undefined && row.id !== null) {
      map.set(String(row.id), row);
    }
  }
  interviewByIdMapMemo = { rev, map };
  return map;
}

function getInterviewRowSearchText(ctx, r) {
  if (!r || typeof r !== 'object') return '';
  const rev = ctx.getDataRevision();
  const cached = interviewRowSearchCache.get(r);
  if (cached && cached.rev === rev) return cached.text;
  const text = `${r.candidate_name || ''} ${r.applied_position || ''} ${r.pic_name || ''} ${r.decision || ''} ${r.notes || ''} ${r.official_department || ''} ${r.assigned_nik || ''}`.toLowerCase();
  interviewRowSearchCache.set(r, { rev, text });
  return text;
}

function interviewStageRowHtml(row, isFinal, selected = false) {
  const dec = normalizeInterviewDecision(row.decision);
  const tone = dec === 'Recommended' || dec === 'Accepted'
    ? 'green'
    : dec === 'Not Recommended' || dec === 'Rejected' || dec === 'Withdrawn from Process'
      ? 'gray'
      : 'gold';
  const dateRaw = row.interview_date || String(row.created_at || '').slice(0, 10);
  const dateLabel = formatDmyDash(dateRaw);
  let extra = esc(row.notes || '-');
  if (isFinal) {
    if (dec === 'Rejected') {
      extra = `${esc(row.rejection_reason_category)}${row.rejection_reason_detail ? ` · ${esc(row.rejection_reason_detail)}` : ''}`;
    } else if (dec === 'Accepted') {
      const period = row.contract_start_date && row.contract_end_date
        ? `${formatDmyDash(row.contract_start_date)} to ${formatDmyDash(row.contract_end_date)}`
        : '-';
      const deptPart = row.official_department ? ` · ${esc(row.official_department)}` : '';
      const contractPart = row.contract_number ? ` · Contract ${esc(row.contract_number)}` : '';
      extra = `${esc(row.official_position || row.applied_position)}${deptPart} · NIK ${esc(row.assigned_nik)}${contractPart} · ${period}`;
    }
  }
  const actionButtons = [
    `<button type="button" class="icon-btn" data-interview-edit="${esc(row.id)}">Edit</button>`
  ];
  if (isFinal && dec === 'Accepted') {
    actionButtons.push(`<button type="button" class="icon-btn pkwt-inline-btn" data-interview-pkwt="${esc(row.id)}">Print PKWT</button>`);
  }
  actionButtons.push(`<button type="button" class="icon-btn danger" data-interview-delete="${esc(row.id)}">Delete</button>`);
  const actionHtml = `<div class="row-actions">${actionButtons.join('')}</div>`;
  return `<tr data-int-row="${esc(row.id)}">
    <td class="recruit-col-check"><input type="checkbox" data-int-check="${esc(row.id)}"${selected ? ' checked' : ''} aria-label="Pilih ${esc(row.candidate_name)}"></td>
    <td><b>${esc(row.candidate_name)}</b></td>
    <td>${esc(row.applied_position || '-')}</td>
    <td style="white-space:nowrap" data-sort-value="${esc(dateRaw)}"><span class="interview-date-meta">${esc(dateLabel)}</span></td>
    <td>${esc(row.pic_name || '-')}</td>
    <td><span class="status-pill ${tone}">${esc(dec)}</span></td>
    <td style="max-width:260px;white-space:normal">${extra}</td>
    <td>${actionHtml}</td>
  </tr>`;
}

export function renderInterviewViewModule(ctx) {
  void ctx.loadAdminModalsModule().catch(() => {});
  const flags = ctx.getSchemaFlags();
  const interviews = ctx.getInterviews();
  const banner = flags.interviewsTableMissing
    ? `<div class="upload-preview-box" style="margin-bottom:14px;border-color:#fca5a5;background:#fef2f2;color:#991b1b">Table <code>candidate_interviews</code> is not available in Supabase yet. Run <code>database/migrations/20261121_hrga_workspace_v3.sql</code> in Supabase SQL Editor.</div>`
    : '';
  const interviewDateOf = row => row.interview_date || row.created_at || row.updated_at;
  const availableMonths = collectAvailableMonthKeys(interviews.map(interviewDateOf));
  const periodInterviews = filterRecordsByMonthPeriod(interviews, interviewPeriodMonth, interviewDateOf);
  const stageRowsMap = new Map(INTERVIEW_STAGES.map(stage => [stage, []]));
  for (const row of periodInterviews) {
    const bucket = stageRowsMap.get(row.interview_stage);
    if (bucket) bucket.push(row);
  }
  for (const bucket of stageRowsMap.values()) {
    bucket.sort((a, b) => {
      const tA = parseSortableDateMs(a.updated_at || a.interview_date || a.created_at) || 0;
      const tB = parseSortableDateMs(b.updated_at || b.interview_date || b.created_at) || 0;
      return tB - tA;
    });
  }
  if (!INTERVIEW_STAGES.includes(interviewActiveStage)) {
    interviewActiveStage = INTERVIEW_STAGES[0];
  }

  const stageCardsHtml = INTERVIEW_STAGES.map(stage => {
    const isAct = interviewActiveStage === stage;
    const count = stageRowsMap.get(stage)?.length || 0;
    const iconSvg = stage === 'Final Interview'
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
    return `<button type="button" class="stage1-switch-card interview-stage-switch-card ${stage === 'Final Interview' ? 'is-final-stage' : ''} ${isAct ? 'is-active' : ''}" data-interview-stage-card="${esc(stage)}" role="tab" aria-selected="${isAct}">
      <span class="stage1-switch-icon" aria-hidden="true">${iconSvg}</span>
      <span class="stage1-switch-copy">
        <span class="stage1-switch-head">
          <strong>${esc(INTERVIEW_STAGE_LABELS[stage])}</strong>
          <span class="stage1-switch-badge">${count}</span>
        </span>
      </span>
    </button>`;
  }).join('');

  ctx.content.innerHTML = ctx.header('Interview Pipeline', '',
    ctx.buildMonthPeriodSelectHtml('interview-month-filter', interviewPeriodMonth, availableMonths, 'Periode Interview Pipeline') +
    '<button class="btn btn-secondary" id="refresh-interview">Refresh ↻</button>'
  ) +
    banner +
    `<section class="stage1-card-switch interview-card-switch" role="tablist" aria-label="Interview Stages">${stageCardsHtml}</section>` +
    `<div id="interview-card-host"></div>`;

  $('#refresh-interview')?.addEventListener('click', () => {
    selectedInterviewIds.clear();
    ctx.loadView('interview', true);
  });
  $('#interview-month-filter')?.addEventListener('change', e => {
    interviewPeriodMonth = e.target.value || 'all';
    selectedInterviewIds.clear();
    renderInterviewViewModule(ctx);
  });

  const openForStage = async (stage, existing = null) => {
    try {
      await ctx.loadContractWorkspaceState(false).catch(() => {});
      const { openInterviewModal } = await ctx.loadAdminModalsModule();
      const candidates = buildUnifiedInterviewCandidates(ctx);
      const contractPkwtTypes = ctx.getContractPkwtTypes();
      const existingWithPkwt = existing
        ? {
            ...existing,
            pkwt_type: resolveStoredPkwtType(contractPkwtTypes, {
              interviewId: existing.id,
              applicantId: existing.applicant_id,
              employeeNik: existing.assigned_nik,
              fallback: existing.pkwt_type
            })
          }
        : null;
      openInterviewModal({
        stage,
        existing: existingWithPkwt,
        candidates,
        employees: ctx.getEmployees(),
        interviews: ctx.getInterviews(),
        currUmkAmount: ctx.getActiveUmkThreshold(),
        onPrintPkwt: (draftRow, cand) => {
          ctx.openPkwtForRecord(ctx.buildContractRecordFromInterview(draftRow, cand));
        },
        onSave: async (payloadOrEntries, selectedCand) => {
          const entries = (Array.isArray(payloadOrEntries) ? payloadOrEntries : [payloadOrEntries]).filter(Boolean);
          if (!entries.length) return;
          const nowIso = new Date().toISOString();
          const curApplicants = ctx.getApplicants();
          const curEmployees = ctx.getEmployees();
          const curInterviews = ctx.getInterviews();
          const buildFinalEmpPayload = payload => {
            const app = selectedCand?.applicantRef || curApplicants.find(a => a.id === payload.applicant_id);
            const appData = app?.application_data || {};
            const genderRaw = appData.gender || '';
            const genderNormalized = genderRaw === 'L' ? 'Laki-laki' : genderRaw === 'P' ? 'Perempuan' : genderRaw;
            const baseNotes = payload.notes || `Passed Final Interview (${payload.pic_name})`;
            return normalizeEmployeeRecordUppercase({
              applicant_id: payload.applicant_id || null,
              employee_no: payload.assigned_nik,
              full_name: payload.candidate_name,
              department: payload.official_department || '',
              position: payload.official_position || payload.applied_position,
              employment_status: 'KONTRAK',
              join_date: payload.work_start_date,
              contract_start_date: payload.contract_start_date,
              contract_end_date: payload.contract_end_date,
              address: appData.alamat_asal || appData.domisili || '',
              ktp_nik: payload.candidate_nik || app?.nik || appData.nik || '',
              birth_place: appData.tempat_lahir || '',
              birth_date: appData.tanggal_lahir || null,
              phone: payload.candidate_whatsapp || appData.telepon || '',
              education: appData.pendidikan_terakhir || '',
              gender: genderNormalized,
              religion: appData.agama || '',
              salary: payload.salary,
              salary_tier: normalizeSalaryTier(payload.salary_tier, payload.salary, ctx.getActiveUmkThreshold()),
              notes: baseNotes,
              updated_at: nowIso
            });
          };

          const finalEntries = entries.filter(item => (item.interview_stage || stage) === 'Final Interview');
          const hasFinalEntry = finalEntries.length > 0;
          const savedStageLabels = [];

          if (ctx.isDemoMode) {
            for (let i = 0; i < entries.length; i += 1) {
              const payload = entries[i];
              const rowStage = payload.interview_stage || stage;
              const dec = normalizeInterviewDecision(payload.decision);
              const demoRow = {
                id: payload.id || `intv-demo-${Date.now()}-${i}`,
                ...payload,
                interview_stage: rowStage,
                decision: dec,
                updated_at: nowIso
              };
              const idx = curInterviews.findIndex(item => item.id === demoRow.id);
              if (idx >= 0) curInterviews[idx] = demoRow;
              else curInterviews.unshift(demoRow);
              savedStageLabels.push(INTERVIEW_STAGE_LABELS[rowStage] || rowStage);

              if (rowStage === 'Final Interview' && dec === 'Accepted') {
                await ctx.persistPkwtTypeRefs({
                  interviewId: demoRow.id,
                  applicantId: demoRow.applicant_id,
                  employeeNik: demoRow.assigned_nik
                }, payload.pkwt_type);
                const empFields = buildFinalEmpPayload(payload);
                const nikKey = String(empFields.employee_no || '').trim().toUpperCase();
                const existingEmpIdx = curEmployees.findIndex(e =>
                  (payload.applicant_id && e.applicant_id === payload.applicant_id) ||
                  (nikKey && String(e.employee_no || '').trim().toUpperCase() === nikKey)
                );
                if (existingEmpIdx >= 0) {
                  curEmployees[existingEmpIdx] = { ...curEmployees[existingEmpIdx], ...empFields };
                } else {
                  curEmployees.unshift({ id: `emp-demo-${Date.now()}-${i}`, ...empFields });
                }
                if (payload.applicant_id) {
                  const appIdx = curApplicants.findIndex(a => a.id === payload.applicant_id);
                  if (appIdx >= 0) curApplicants[appIdx] = { ...curApplicants[appIdx], stage: 'hired' };
                }
              } else if (rowStage === 'Final Interview' && payload.applicant_id) {
                const nextAppStage = (dec === 'Rejected' || dec === 'Withdrawn from Process')
                  ? 'rejected'
                  : (dec === 'Transferred to OS' || dec === 'Sent to OS')
                    ? 'os_sent'
                    : 'stage4_pending';
                const appIdx = curApplicants.findIndex(a => a.id === payload.applicant_id);
                if (appIdx >= 0) curApplicants[appIdx] = { ...curApplicants[appIdx], stage: nextAppStage };
              } else if (payload.applicant_id && (dec === 'Transferred to OS' || dec === 'Sent to OS')) {
                const appIdx = curApplicants.findIndex(a => a.id === payload.applicant_id);
                if (appIdx >= 0 && curApplicants[appIdx].stage !== 'hired') curApplicants[appIdx] = { ...curApplicants[appIdx], stage: 'os_sent' };
              } else if (payload.applicant_id && (dec === 'Withdrawn from Process' || dec === 'Rejected')) {
                const appIdx = curApplicants.findIndex(a => a.id === payload.applicant_id);
                if (appIdx >= 0 && curApplicants[appIdx].stage !== 'hired') curApplicants[appIdx] = { ...curApplicants[appIdx], stage: 'rejected' };
              }
            }
            ctx.bumpDataRevision();
            const acceptedFinal = finalEntries.find(item => normalizeInterviewDecision(item.decision) === 'Accepted');
            if (acceptedFinal) {
              ctx.say(`${acceptedFinal.candidate_name} accepted & added to Employee Directory.`);
            } else {
              ctx.say(entries.length > 1
                ? `Saved ${entries.length} interview records (${savedStageLabels.join(', ')}).`
                : `Saved ${savedStageLabels[0]} record.`);
            }
            renderInterviewViewModule(ctx);
            return;
          }

          if (flags.interviewsTableMissing) {
            throw new Error('Please run database/migrations/20261121_hrga_workspace_v3.sql in Supabase SQL Editor first.');
          }

          let toastMessage = '';
          const orderedEntries = [
            ...entries.filter(item => (item.interview_stage || stage) !== 'Final Interview'),
            ...finalEntries
          ];

          for (const payload of orderedEntries) {
            const rowStage = payload.interview_stage || stage;
            const dec = normalizeInterviewDecision(payload.decision);
            const recordPayload = {
              source_type: payload.source_type,
              applicant_id: payload.applicant_id,
              stage1_id: payload.stage1_id,
              candidate_name: payload.candidate_name,
              candidate_nik: payload.candidate_nik,
              candidate_whatsapp: payload.candidate_whatsapp,
              applied_position: payload.applied_position,
              interview_stage: rowStage,
              interview_date: payload.interview_date,
              pic_employee_id: payload.pic_employee_id || null,
              pic_nik: payload.pic_nik,
              pic_name: payload.pic_name,
              notes: payload.notes,
              decision: dec,
              rejection_reason_category: payload.rejection_reason_category,
              rejection_reason_detail: payload.rejection_reason_detail,
              work_start_date: payload.work_start_date,
              salary: payload.salary,
              salary_tier: payload.salary_tier || 'umk_or_above',
              contract_duration_months: payload.contract_duration_months,
              contract_start_date: payload.contract_start_date,
              contract_end_date: payload.contract_end_date,
              official_position: payload.official_position,
              official_department: payload.official_department || '',
              assigned_nik: payload.assigned_nik,
              contract_number: payload.contract_number || '',
              updated_at: nowIso
            };

            const persistRecord = async body => {
              if (payload.id) {
                return ctx.supabase.from('candidate_interviews').update(body).eq('id', payload.id).select('id').maybeSingle();
              }
              return ctx.supabase.from('candidate_interviews').insert({ ...body, created_by: ctx.currentUserId }).select('id').maybeSingle();
            };

            const { data: savedIntv, error } = await persistRecord(recordPayload);
            if (error) throw error;
            savedStageLabels.push(INTERVIEW_STAGE_LABELS[rowStage] || rowStage);

            if (rowStage === 'Final Interview') {
              if (dec === 'Accepted') {
                await ctx.persistPkwtTypeRefs({
                  interviewId: savedIntv?.id || payload.id,
                  applicantId: payload.applicant_id,
                  employeeNik: payload.assigned_nik
                }, payload.pkwt_type).catch(() => {});
                const empPayload = buildFinalEmpPayload(payload);
                const { error: empErr } = await ctx.supabase.from('employees').upsert(empPayload, { onConflict: 'employee_no' });
                if (empErr) throw empErr;
                if (payload.applicant_id) {
                  await ctx.supabase.from('applicants').update({ stage: 'hired', updated_at: nowIso }).eq('id', payload.applicant_id);
                }
                toastMessage = `${payload.candidate_name} accepted & added to Employee Directory.`;
              } else if (dec === 'Rejected' && payload.applicant_id) {
                await ctx.supabase.from('applicants').update({ stage: 'rejected', updated_at: nowIso }).eq('id', payload.applicant_id);
                toastMessage = `Final Interview decision (${payload.candidate_name}: Rejected) saved.`;
              } else if (dec === 'Holded' && payload.applicant_id) {
                await ctx.supabase.from('applicants').update({ stage: 'stage4_pending', updated_at: nowIso }).eq('id', payload.applicant_id);
                toastMessage = `Final Interview decision (${payload.candidate_name}: Holded) saved.`;
              } else if ((dec === 'Transferred to OS' || dec === 'Sent to OS') && payload.applicant_id) {
                const { error: osErr } = await ctx.supabase.from('applicants').update({ stage: 'os_sent', updated_at: nowIso }).eq('id', payload.applicant_id);
                if (osErr) {
                  await ctx.supabase.from('applicants').update({ stage: 'stage4_pending', updated_at: nowIso }).eq('id', payload.applicant_id);
                }
                toastMessage = `${payload.candidate_name} marked as Transferred to OS.`;
              } else if (dec === 'Withdrawn from Process' && payload.applicant_id) {
                await ctx.supabase.from('applicants').update({ stage: 'rejected', updated_at: nowIso }).eq('id', payload.applicant_id);
                toastMessage = `Final Interview decision (${payload.candidate_name}: Withdrawn from Process) saved.`;
              } else {
                toastMessage = 'Final Interview result saved.';
              }
            } else if (payload.applicant_id && !hasFinalEntry) {
              const decPre = normalizeInterviewDecision(payload.decision);
              if (decPre === 'Transferred to OS' || decPre === 'Sent to OS') {
                const { error: osErr } = await ctx.supabase.from('applicants').update({ stage: 'os_sent', updated_at: nowIso }).eq('id', payload.applicant_id);
                if (osErr) {
                  await ctx.supabase.from('applicants').update({ stage: 'stage4_pending', updated_at: nowIso }).eq('id', payload.applicant_id);
                }
                toastMessage = `${payload.candidate_name} marked as Transferred to OS.`;
              } else if (decPre === 'Withdrawn from Process' || decPre === 'Rejected') {
                await ctx.supabase.from('applicants').update({ stage: 'rejected', updated_at: nowIso }).eq('id', payload.applicant_id);
                toastMessage = `${payload.candidate_name} marked as ${decPre}.`;
              } else {
                const app = curApplicants.find(a => a.id === payload.applicant_id);
                if (app && ['application_submitted', 'disc_completed'].includes(app.stage)) {
                  await ctx.supabase.from('applicants').update({ stage: 'stage4_pending', updated_at: nowIso }).eq('id', payload.applicant_id);
                }
              }
            }
          }

          ctx.say(toastMessage || (entries.length > 1
            ? `Saved ${entries.length} interview records (${savedStageLabels.join(', ')}).`
            : `Saved ${savedStageLabels[0]} record.`));

          await ctx.refreshWorkspaceSlices(hasFinalEntry ? ['interviews', 'employees', 'applicants'] : ['interviews', 'applicants']);
          renderInterviewViewModule(ctx);
        }
      });
    } catch (err) {
      console.error('Failed to open interview modal:', err);
      ctx.say(formatAppError(err, 'Gagal membuka form interview.'), true);
    }
  };

  let interviewPage = 1;
  let interviewPageSize = 150;

  const renderActiveInterviewStageHost = () => {
    const host = $('#interview-card-host');
    if (!host) return;
    $$('[data-interview-stage-card]').forEach(btn => {
      const isAct = btn.dataset.interviewStageCard === interviewActiveStage;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });
    const stage = interviewActiveStage;
    const isFinal = stage === 'Final Interview';
    const stageRows = stageRowsMap.get(stage) || [];
    const byId = getInterviewByIdMap(ctx);
    const stageRowIdSet = new Set(stageRows.map(r => String(r.id)));
    for (const id of [...selectedInterviewIds]) {
      if (!stageRowIdSet.has(id)) selectedInterviewIds.delete(id);
    }

    const bulkDecisions = getInterviewDecisionsForStage(stage).filter(d => !(isFinal && d === 'Accepted'));
    const addBtnHtml = `<button type="button" class="btn btn-primary btn-xs" data-interview-add="${esc(stage)}">+ Add Candidate</button>`;
    host.innerHTML = `<section class="panel table-panel ${isFinal ? 'is-final' : ''}">
      ${ctx.tableToolbar('Search candidate / position / PIC / decision / notes…', INTERVIEW_STAGE_LABELS[stage], addBtnHtml)}
      <div id="interview-bulk-bar" class="bulk-action-bar hidden">
        <span class="bulk-action-count" id="interview-bulk-count">0 dipilih</span>
        <select id="interview-bulk-decision" class="select" aria-label="Keputusan massal">
          <option value="">Ubah keputusan…</option>
          ${bulkDecisions.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
        </select>
        <input id="interview-bulk-notes" class="input bulk-note-input" type="text" maxlength="300" placeholder="Keterangan (opsional)…">
        <button type="button" class="btn btn-primary btn-sm" id="interview-bulk-apply">Apply</button>
        <button type="button" class="btn btn-danger btn-sm" id="interview-bulk-delete">Hapus</button>
        <button type="button" class="btn btn-secondary btn-sm" id="interview-bulk-clear">Clear</button>
      </div>
      <div class="table-wrap recruitment-data-scroll">
        <table class="data-table">
          <thead><tr><th class="recruit-col-check"><input type="checkbox" id="interview-select-all" aria-label="Pilih semua"></th><th>CANDIDATE</th><th>POSITION</th><th>DATE</th><th>PIC</th><th>DECISION</th><th>NOTES</th><th>ACTION</th></tr></thead>
          <tbody id="interview-rows"></tbody>
        </table>
      </div>
      <div id="interview-pager"></div>
    </section>`;
    if ($('#table-search') && interviewSearchQuery) $('#table-search').value = interviewSearchQuery;

    const syncInterviewBulkUi = () => {
      const bar = $('#interview-bulk-bar');
      const countEl = $('#interview-bulk-count');
      const selectAll = $('#interview-select-all');
      const totalSelected = selectedInterviewIds.size;
      if (bar) bar.classList.toggle('hidden', totalSelected === 0);
      if (countEl) countEl.textContent = `${totalSelected} dipilih`;
      if (selectAll) {
        const visibleCheckboxes = getVisibleTableRowCheckboxes($('#interview-rows'), 'input[data-int-check]', { flush: false });
        const checkedCount = visibleCheckboxes.filter(cb => {
          const id = String(cb.dataset.intCheck || '');
          return id && selectedInterviewIds.has(id);
        }).length;
        selectAll.checked = visibleCheckboxes.length > 0 && checkedCount === visibleCheckboxes.length;
        selectAll.indeterminate = checkedCount > 0 && checkedCount < visibleCheckboxes.length;
      }
    };

    host.querySelector('[data-interview-add]')?.addEventListener('click', ev => {
      const btn = ev.currentTarget;
      void openForStage(btn.dataset.interviewAdd || stage, null);
    });

    $('#interview-select-all')?.addEventListener('change', e => {
      const checked = Boolean(e.target.checked);
      const visibleCheckboxes = getVisibleTableRowCheckboxes($('#interview-rows'), 'input[data-int-check]', { flush: true });
      for (const cb of visibleCheckboxes) {
        const id = String(cb.dataset.intCheck || '');
        if (id) {
          if (checked) selectedInterviewIds.add(id);
          else selectedInterviewIds.delete(id);
        }
        cb.checked = checked;
      }
      syncInterviewBulkUi();
    });

    $('#interview-rows')?.closest('table')?.addEventListener('tablefilterchange', () => {
      const tbody = $('#interview-rows');
      if (tbody) {
        for (let i = 0; i < tbody.rows.length; i += 1) {
          const tr = tbody.rows[i];
          if (isDataTableRowVisible(tr)) continue;
          const cb = tr.querySelector('input[data-int-check]');
          if (cb) {
            const id = String(cb.dataset.intCheck || '');
            if (id) selectedInterviewIds.delete(id);
            cb.checked = false;
          }
        }
      }
      syncInterviewBulkUi();
    });

    $('#interview-bulk-clear')?.addEventListener('click', () => {
      selectedInterviewIds.clear();
      $$('#interview-rows input[data-int-check]').forEach(cb => {
        cb.checked = false;
      });
      syncInterviewBulkUi();
    });

    $('#interview-bulk-delete')?.addEventListener('click', async () => {
      const targets = [...selectedInterviewIds].map(id => byId.get(id)).filter(Boolean);
      if (!targets.length) return;
      const stageLabel = INTERVIEW_STAGE_LABELS[stage] || stage;
      const { openDangerPasswordModal } = await ctx.loadAdminModalsModule();
      openDangerPasswordModal({
        kicker: 'VERIFIKASI PASSWORD',
        title: `Hapus Data ${stageLabel}`,
        message: `${targets.length} data kandidat terpilih di ${stageLabel} akan dihapus permanen.`,
        confirmLabel: 'Hapus',
        cancelLabel: 'Batal',
        onConfirm: async () => {
          const targetIds = targets.map(t => t.id).filter(Boolean);
          const targetIdSet = new Set(targetIds.map(id => String(id)));
          if (!ctx.isDemoMode && ctx.supabase) {
            if (flags.interviewsTableMissing) {
              throw new Error('Table candidate_interviews is not available in Supabase yet.');
            }
            for (let i = 0; i < targetIds.length; i += 50) {
              const chunk = targetIds.slice(i, i + 50);
              const { error } = await ctx.supabase
                .from('candidate_interviews')
                .delete()
                .in('id', chunk);
              if (error) throw error;
            }
          }
          ctx.setInterviews(ctx.getInterviews().filter(item => !targetIdSet.has(String(item.id))));
          for (const sid of targetIdSet) selectedInterviewIds.delete(sid);
          ctx.invalidateWorkspaceIndexes();
          ctx.bumpDataRevision();
          if (!ctx.isDemoMode && ctx.supabase) {
            void ctx.syncWorkspaceSliceCache(['interviews', 'meta']);
          }
          ctx.say(`${targets.length} data interview dihapus dari ${stageLabel}.`);
          renderInterviewViewModule(ctx);
        }
      });
    });

    $('#interview-bulk-apply')?.addEventListener('click', async () => {
      const targets = [...selectedInterviewIds].map(id => byId.get(id)).filter(Boolean);
      if (!targets.length) return;
      const nextDec = normalizeInterviewDecision($('#interview-bulk-decision')?.value || '');
      const noteInput = String($('#interview-bulk-notes')?.value || '').trim();
      if (!nextDec) {
        ctx.say('Pilih keputusan terlebih dahulu.', true);
        $('#interview-bulk-decision')?.focus();
        return;
      }
      const applyBtn = $('#interview-bulk-apply');
      if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = 'Saving…'; }
      try {
        const nowIso = new Date().toISOString();
        const curInterviews = [...ctx.getInterviews()];
        const curApplicants = [...ctx.getApplicants()];
        const nextAppStage = (nextDec === 'Transferred to OS' || nextDec === 'Sent to OS')
          ? 'os_sent'
          : (nextDec === 'Withdrawn from Process' || nextDec === 'Rejected')
            ? 'rejected'
            : (nextDec === 'Holded')
              ? 'stage4_pending'
              : '';
        const appIdsToSync = [];

        if (ctx.isDemoMode || !ctx.supabase) {
          for (const t of targets) {
            const mergedNote = noteInput || t.notes || '';
            const iIdx = curInterviews.findIndex(item => String(item.id) === String(t.id));
            if (iIdx >= 0) curInterviews[iIdx] = { ...curInterviews[iIdx], decision: nextDec, notes: mergedNote, updated_at: nowIso };
            if (nextAppStage && t.applicant_id) {
              const aIdx = curApplicants.findIndex(a => a.id === t.applicant_id);
              if (aIdx >= 0 && curApplicants[aIdx].stage !== 'hired') {
                curApplicants[aIdx] = { ...curApplicants[aIdx], stage: nextAppStage, updated_at: nowIso };
              }
            }
          }
          ctx.setInterviews(curInterviews);
          ctx.setApplicants(curApplicants);
          selectedInterviewIds.clear();
          ctx.bumpDataRevision();
          ctx.say(`${targets.length} kandidat diperbarui → ${nextDec}.`);
          renderInterviewViewModule(ctx);
          return;
        }

        if (flags.interviewsTableMissing) {
          throw new Error('Table candidate_interviews is not available in Supabase yet.');
        }

        await Promise.all(targets.map(async t => {
          const patch = {
            decision: nextDec,
            notes: noteInput || t.notes || '',
            updated_at: nowIso
          };
          const { data: updRow, error } = await ctx.supabase
            .from('candidate_interviews')
            .update(patch)
            .eq('id', t.id)
            .select('*')
            .maybeSingle();
          if (error) throw error;
          const iIdx = curInterviews.findIndex(item => String(item.id) === String(t.id));
          if (iIdx >= 0) curInterviews[iIdx] = { ...curInterviews[iIdx], ...(updRow || patch) };
          if (nextAppStage && t.applicant_id) {
            const appRef = curApplicants.find(a => a.id === t.applicant_id);
            if (appRef && appRef.stage !== 'hired') appIdsToSync.push(t.applicant_id);
          }
        }));

        const uniqueAppIds = [...new Set(appIdsToSync)];
        if (uniqueAppIds.length && nextAppStage) {
          const { error: appErr } = await ctx.supabase
            .from('applicants')
            .update({ stage: nextAppStage, updated_at: nowIso })
            .in('id', uniqueAppIds);
          if (!appErr) {
            for (const appId of uniqueAppIds) {
              const aIdx = curApplicants.findIndex(a => a.id === appId);
              if (aIdx >= 0 && curApplicants[aIdx].stage !== 'hired') {
                curApplicants[aIdx] = { ...curApplicants[aIdx], stage: nextAppStage, updated_at: nowIso };
              }
            }
          }
        }

        ctx.setInterviews(curInterviews);
        if (uniqueAppIds.length) ctx.setApplicants(curApplicants);
        selectedInterviewIds.clear();
        ctx.bumpDataRevision();
        void ctx.syncWorkspaceSliceCache(uniqueAppIds.length ? ['interviews', 'applicants', 'meta'] : ['interviews', 'meta']);
        ctx.say(`${targets.length} kandidat diperbarui → ${nextDec}.`);
        renderInterviewViewModule(ctx);
      } catch (err) {
        ctx.say(formatAppError(err, 'Gagal memperbarui keputusan massal.'), true);
      } finally {
        if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = 'Apply'; }
      }
    });

    $('#interview-rows')?.addEventListener('change', event => {
      const cb = event.target.closest('input[data-int-check]');
      if (!cb) return;
      const id = String(cb.dataset.intCheck || '');
      if (!id) return;
      if (cb.checked) selectedInterviewIds.add(id);
      else selectedInterviewIds.delete(id);
      syncInterviewBulkUi();
    });

    $('#interview-rows')?.addEventListener('click', async event => {
      if (!event.target.closest('input[data-int-check], button, a')) {
        const cell = event.target.closest('td.recruit-col-check');
        if (cell) {
          const cb = cell.querySelector('input[data-int-check]');
          if (cb) {
            cb.checked = !cb.checked;
            cb.dispatchEvent(new Event('change', { bubbles: true }));
          }
          return;
        }
      }
      const editBtn = event.target.closest('[data-interview-edit]');
      if (editBtn) {
        const existing = byId.get(String(editBtn.dataset.interviewEdit || ''));
        if (existing) {
          void openForStage(existing.interview_stage || stage, existing);
        } else {
          ctx.say('Data interview tidak ditemukan untuk diedit.', true);
        }
        return;
      }
      const pkwtBtn = event.target.closest('[data-interview-pkwt]');
      if (pkwtBtn) {
        const existing = byId.get(String(pkwtBtn.dataset.interviewPkwt || ''));
        if (existing) ctx.openPkwtForRecord(ctx.buildContractRecordFromInterview(existing));
        return;
      }
      const delBtn = event.target.closest('[data-interview-delete]');
      if (delBtn) {
        const targetRow = byId.get(String(delBtn.dataset.interviewDelete || ''));
        if (!targetRow) return;
        try {
          const { openConfirmDialog } = await ctx.loadAdminModalsModule();
          const stageLabel = INTERVIEW_STAGE_LABELS[targetRow.interview_stage] || targetRow.interview_stage || 'Interview';
          const confirmed = await openConfirmDialog({
            title: `Hapus ${stageLabel}`,
            message: `Hapus data ${targetRow.candidate_name || 'kandidat'} (${targetRow.applied_position || 'Unspecified'}) dari ${stageLabel}? Kandidat akan kembali tersedia di dropdown tahap ini.`,
            confirmLabel: 'Hapus',
            danger: true
          });
          if (!confirmed) return;
          if (ctx.isDemoMode || !ctx.supabase) {
            ctx.setInterviews(ctx.getInterviews().filter(item => String(item.id) !== String(targetRow.id)));
            ctx.bumpDataRevision();
          } else {
            const { error } = await ctx.supabase.from('candidate_interviews').delete().eq('id', targetRow.id);
            if (error) throw error;
            ctx.setInterviews(ctx.getInterviews().filter(item => String(item.id) !== String(targetRow.id)));
            ctx.bumpDataRevision();
            void ctx.syncWorkspaceSliceCache(['interviews', 'meta']);
          }
          selectedInterviewIds.delete(String(targetRow.id));
          renderInterviewViewModule(ctx);
          ctx.say(`${targetRow.candidate_name || 'Candidate'} removed from ${stageLabel}.`);
        } catch (err) {
          ctx.say(formatAppError(err, 'Failed to delete interview record.'), true);
        }
      }
    });

    const paintStage = () => {
      const q = interviewSearchQuery;
      const filtered = q
        ? stageRows.filter(row => getInterviewRowSearchText(ctx, row).includes(q))
        : stageRows;
      const paged = paginateRows(filtered, interviewPage, interviewPageSize);
      interviewPage = paged.page;
      renderChunkedRows($('#interview-rows'), paged.items, row => interviewStageRowHtml(row, isFinal, selectedInterviewIds.has(String(row.id))), {
        initialCount: 40,
        chunkSize: 55,
        emptyHtml: ctx.emptyRow(8, interviewPeriodMonth === 'all' ? 'No candidates recorded' : 'No candidates recorded in this month'),
        onComplete: syncInterviewBulkUi
      });
      syncInterviewBulkUi();
      ctx.renderPaginationFooter($('#interview-pager'), paged, (nextPage, nextSize) => {
        interviewPage = nextPage;
        interviewPageSize = nextSize;
        paintStage();
      });
    };

    paintStage();
    ctx.bindSearch('#table-search', query => {
      interviewSearchQuery = query;
      interviewPage = 1;
      paintStage();
    });
  };

  $$('[data-interview-stage-card]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextStage = btn.dataset.interviewStageCard;
      if (!nextStage || !INTERVIEW_STAGES.includes(nextStage) || interviewActiveStage === nextStage) return;
      interviewActiveStage = nextStage;
      selectedInterviewIds.clear();
      interviewPage = 1;
      renderActiveInterviewStageHost();
    });
  });

  renderActiveInterviewStageHost();
}

/* ============================================================================
 * TRACKING & REPORT
 * ============================================================================ */
function trackingStageCellHtml(cell) {
  if (!cell) return '<span class="status-pill gray">-</span>';
  const dec = normalizeInterviewDecision(cell.decision);
  const tone = ['Recommended', 'Accepted'].includes(dec)
    ? 'green'
    : ['Not Recommended', 'Rejected', 'Withdrawn from Process'].includes(dec)
      ? 'gray'
      : 'gold';
  const dateText = cell.date ? formatDmyDash(cell.date) : '';
  const noteText = String(cell.notes || '').trim();
  return `<div class="tracking-stage-cell">
    <span class="status-pill ${tone}" title="${esc(cell.picName || '')}">${esc(dec)}</span>
    ${dateText ? `<small class="tracking-date-sub">${esc(dateText)}</small>` : ''}
    ${noteText ? `<small class="stage-note" title="${esc(noteText)}">${esc(noteText)}</small>` : ''}
  </div>`;
}

function getTrackingRowSearch(r) {
  if (r._search !== undefined) return r._search;
  r._search = `${r.name} ${r.position} ${r.inviteSource} ${r.inviteStatus} ${r.hrTestLabel || ''} ${r.hrPretestLabel || ''} ${r.decision} ${r.rejectionReason}`.toLowerCase();
  return r._search;
}

function trackingRowHtml(r) {
  const hrTestLabel = r.hrTestLabel || (r.hrTestDone ? 'DISC Completed' : '');
  const hrTestTone = r.hrTestTone || (r.hrTestDone ? 'green' : 'gray');
  return `<tr data-tracking-id="${esc(r.id)}">
    <td><b>${esc(r.name)}</b></td>
    <td>${esc(r.position || '-')}</td>
    <td>${esc(r.inviteSource || '-')}</td>
    <td data-sort-value="${esc(r.inviteDate || '')}"><div class="tracking-stage-cell">
      <span class="status-pill ${resolveInviteStatusTone(r.inviteStatus === 'Lead Register' ? 'custom' : r.inviteStatus)}">${esc(r.inviteStatus)}</span>
      ${r.inviteDate ? `<small class="tracking-date-sub">${esc(formatDmyDash(r.inviteDate))}</small>` : ''}
    </div></td>
    <td data-sort-value="${esc(r.formSubmittedDate || '')}">${r.formSubmittedDate
      ? `<div class="tracking-stage-cell"><span class="status-pill green">Submitted</span><small class="tracking-date-sub">${esc(formatDmyDash(r.formSubmittedDate))}</small></div>`
      : '<span class="status-pill gray">-</span>'}</td>
    <td data-sort-value="${esc(r.hrTestDate || '')}">${hrTestLabel
      ? `<div class="tracking-stage-cell"><span class="status-pill ${esc(hrTestTone)}">${esc(hrTestLabel)}</span>${r.hrTestDate ? `<small class="tracking-date-sub">${esc(formatDmyDash(r.hrTestDate))}</small>` : ''}</div>`
      : '<span class="status-pill gray">-</span>'}</td>
    <td data-sort-value="${esc(r.hr1?.date || '')}">${trackingStageCellHtml(r.hr1)}</td>
    <td data-sort-value="${esc(r.hr2?.date || '')}">${trackingStageCellHtml(r.hr2)}</td>
    <td data-sort-value="${esc(r.user1?.date || '')}">${trackingStageCellHtml(r.user1)}</td>
    <td data-sort-value="${esc(r.user2?.date || '')}">${trackingStageCellHtml(r.user2)}</td>
    <td data-sort-value="${esc(r.finalInt?.date || '')}">${trackingStageCellHtml(r.finalInt)}</td>
    <td>
      <span class="status-pill ${r.decisionTone}">${esc(r.decision)}</span>
      ${r.rejectionReason ? `<small class="tracking-reason-sub">${esc(r.rejectionReason)}</small>` : ''}
    </td>
    <td style="white-space:nowrap" data-sort-value="${esc(r.decisionDate || '')}">${r.decisionDate ? `<span class="interview-date-meta">${esc(formatDmyDash(r.decisionDate))}</span>` : '-'}</td>
    <td style="white-space:nowrap" data-sort-value="${esc(r.joinDate || '')}">${r.joinDate ? `<span class="interview-date-meta">${esc(formatDmyDash(r.joinDate))}</span>` : '-'}</td>
  </tr>`;
}

export function renderTrackingViewModule(ctx) {
  const allRows = ctx.getMemoizedTrackingRows();
  const availableMonths = collectAvailableMonthKeys([
    ...allRows.flatMap(r => [r.inviteDate, r.formSubmittedDate, r.hrTestDate, r.hr1?.date, r.hr2?.date, r.user1?.date, r.user2?.date, r.finalInt?.date, r.decisionDate, r.joinDate]),
    trackingDateRange.startDate,
    trackingDateRange.endDate
  ]);
  trackingPeriodMonth = detectMonthKeyFromDateRange(trackingDateRange);

  let activeFilteredRows = filterTrackingRowsByDateRange(allRows, trackingDateRange);
  let trkQuery = '';
  let trkPage = 1;
  let trkPageSize = 150;

  const hasTrkRange = Boolean(trackingDateRange.startDate || trackingDateRange.endDate);
  const trackingDateFilterHtml = `<div class="date-range-filter" aria-label="Rentang tanggal Tracking & Report">
    ${ctx.buildMonthPeriodSelectHtml('trk-month-filter', trackingPeriodMonth, availableMonths, 'Periode bulan Tracking & Report')}
    <input id="trk-date-from" type="date" value="${esc(trackingDateRange.startDate)}" aria-label="Tanggal mulai Tracking" title="Dari tanggal">
    <span class="date-range-sep">–</span>
    <input id="trk-date-to" type="date" value="${esc(trackingDateRange.endDate)}" aria-label="Tanggal akhir Tracking" title="Sampai tanggal">
    <button type="button" class="btn btn-secondary btn-xs${hasTrkRange ? '' : ' hidden'}" id="trk-date-reset">All Periode</button>
  </div>`;

  ctx.content.innerHTML = ctx.header('Tracking & Report', '',
    '<button class="btn btn-secondary" id="refresh-tracking">Refresh ↻</button>' +
    '<button type="button" class="btn btn-primary" id="export-tracking">Export XLSX ↓</button>' +
    '<button type="button" class="btn btn-primary" id="print-tracking">Print Report ↗</button>'
  ) +
    `<section class="panel table-panel">${ctx.tableToolbar('Search name / position / source / status…', 'Tracking & Report', trackingDateFilterHtml)}
      <div class="table-wrap recruitment-data-scroll">
        <table class="data-table" id="tracking-table">
          <thead><tr>
            <th>NAME</th><th>POSITION</th><th>SOURCE</th><th>INVITE</th><th>FORM SUBMITTED</th><th>HR TEST</th>
            <th>HR 1 INTERVIEW</th><th>HR 2 INTERVIEW</th><th>USER 1 INTERVIEW</th><th>USER 2 INTERVIEW</th>
            <th>FINAL INTERVIEW</th><th>DECISION</th><th>DECISION DATE</th><th>JOIN DATE</th>
          </tr></thead>
          <tbody id="tracking-rows"></tbody>
        </table>
      </div><div id="tracking-pager"></div></section>`;

  const syncTrackingMonthSelect = () => {
    const detected = detectMonthKeyFromDateRange(trackingDateRange);
    trackingPeriodMonth = detected;
    const sel = $('#trk-month-filter');
    if (!sel) return;
    if (detected === 'custom' && !sel.querySelector('option[value="custom"]')) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = 'Rentang Kustom';
      sel.insertBefore(opt, sel.firstChild);
    } else if (detected !== 'custom') {
      sel.querySelector('option[value="custom"]')?.remove();
    }
    sel.value = detected;
  };

  const paintTracking = () => {
    const paged = paginateRows(activeFilteredRows, trkPage, trkPageSize);
    trkPage = paged.page;
    renderChunkedRows($('#tracking-rows'), paged.items, trackingRowHtml, {
      initialCount: 20,
      chunkSize: 30,
      emptyHtml: ctx.emptyRow(14, (trackingDateRange.startDate || trackingDateRange.endDate)
        ? 'No candidate tracking records in this period'
        : 'No candidate tracking records yet')
    });
    ctx.renderPaginationFooter($('#tracking-pager'), paged, (nextPage, nextSize) => {
      trkPage = nextPage;
      trkPageSize = nextSize;
      paintTracking();
    });
  };
  const applyTrackingFilters = () => {
    const dateFiltered = filterTrackingRowsByDateRange(allRows, trackingDateRange);
    activeFilteredRows = trkQuery ? dateFiltered.filter(r => getTrackingRowSearch(r).includes(trkQuery)) : dateFiltered;
    const resetEl = $('#trk-date-reset');
    if (resetEl) resetEl.classList.toggle('hidden', !trackingDateRange.startDate && !trackingDateRange.endDate);
    trkPage = 1;
    paintTracking();
  };
  applyTrackingFilters();

  const getTrackingOutputContext = () => {
    const tbl = $('#tracking-table');
    const activeFilterHeaders = tbl
      ? [...tbl.querySelectorAll('thead th.th-has-filter')].map(th => String(th.dataset.colTitle || th.textContent || '').trim()).filter(Boolean)
      : [];
    const hasColFilter = activeFilterHeaders.length > 0;
    let outputRows = activeFilteredRows;
    if (hasColFilter && tbl?.tBodies?.[0]) {
      const visibleIds = new Set(
        [...tbl.tBodies[0].querySelectorAll('tr[data-tracking-id]:not(.th-filter-hidden-row)')]
          .map(tr => tr.dataset.trackingId)
          .filter(Boolean)
      );
      outputRows = activeFilteredRows.filter(r => visibleIds.has(r.id));
    }
    const filterParts = [];
    const rawSearch = $('#table-search')?.value?.trim() || trkQuery;
    if (rawSearch) filterParts.push(rawSearch);
    if (activeFilterHeaders.length) filterParts.push(`Kolom: ${activeFilterHeaders.join(', ')}`);
    return {
      outputRows,
      isSubFiltered: Boolean(rawSearch || hasColFilter),
      filterLabel: filterParts.join(' · ')
    };
  };

  const buildSummaryForOutput = async () => {
    if (!ctx.getLoadedSlices().has('screenings') && !ctx.isDemoMode && ctx.supabase) {
      await ctx.refreshWorkspaceSlices(['screenings']).catch(() => {});
    }
    const positions = await ctx.loadPositionList().catch(() => ctx.getStage2PositionsCache());
    const { outputRows, isSubFiltered, filterLabel } = getTrackingOutputContext();
    const { vacancies, scoringConfig } = ctx.getRecruitConfig();
    const activeVacancies = Array.isArray(vacancies) && vacancies.length ? vacancies : DEFAULT_VACANCIES;
    const cvScreenings = ctx.getCvScreenings();
    const stage1Leads = ctx.getStage1Leads();
    const applicants = ctx.getApplicants();
    const invitedCandidates = ctx.getInvitedCandidates();
    const mergedScreenings = mergeCvScreeningsWithAuto({
      manualScreenings: cvScreenings,
      stage1Leads,
      applicants,
      invitedCandidates,
      indexes: ctx.getWorkspaceIndexes()
    });
    const summary = isSubFiltered
      ? buildConclusionSummaryFromTrackingRows({
          rows: outputRows,
          cvScreenings: mergedScreenings,
          startDate: trackingDateRange.startDate,
          endDate: trackingDateRange.endDate
        })
      : buildRecruitmentConclusionSummary({
          positions,
          cvScreenings,
          invitedCandidates,
          stage1Leads,
          applicants,
          interviews: ctx.getInterviews(),
          employees: ctx.getEmployees(),
          indexes: ctx.getWorkspaceIndexes(),
          vacancies: activeVacancies,
          scoringConfig,
          startDate: trackingDateRange.startDate,
          endDate: trackingDateRange.endDate
        });
    return { outputRows, filterLabel, summary };
  };

  $('#refresh-tracking')?.addEventListener('click', () => ctx.loadView('tracking', true));
  $('#export-tracking')?.addEventListener('click', async () => {
    const { openTrackingExportFormatModal } = await ctx.loadAdminModalsModule();
    const templateFormat = await openTrackingExportFormatModal();
    if (!templateFormat) return;
    const isRingkas = templateFormat === 'ringkas';
    const button = $('#export-tracking');
    if (button) {
      button.disabled = true;
      button.textContent = 'Preparing XLSX…';
    }
    try {
      const { outputRows, filterLabel, summary } = await buildSummaryForOutput();
      const fileName = `Tracking_${isRingkas ? 'Ringkas' : 'Lengkap'}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      const dateRangeLabel = formatDateRangeLabel(trackingDateRange);

      const { generateMasterTrackingXlsxBlob } = await ctx.loadTrackingXlsxClientModule();
      const blob = await generateMasterTrackingXlsxBlob({
        summary,
        rows: outputRows,
        filterQuery: filterLabel,
        dateRangeLabel,
        templateFormat
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      ctx.say(`Exported ${outputRows.length} tracking row(s) (${isRingkas ? 'Ringkas' : 'Lengkap'}).`);
    } catch (err) {
      ctx.say(formatAppError(err, 'Failed to export Tracking & Report XLSX.'));
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = 'Export XLSX ↓';
      }
    }
  });
  $('#print-tracking')?.addEventListener('click', async () => {
    try {
      const { outputRows, filterLabel, summary } = await buildSummaryForOutput();
      const { printTrackingReport } = await ctx.loadPrintModule();
      printTrackingReport({
        summary,
        rows: outputRows,
        filterQuery: filterLabel,
        dateRangeLabel: formatDateRangeLabel(trackingDateRange)
      });
    } catch (err) {
      ctx.say(formatAppError(err, 'Unable to prepare Tracking & Report print view.'));
    }
  });
  $('#trk-month-filter')?.addEventListener('change', e => {
    const val = e.target.value || 'all';
    trackingPeriodMonth = val;
    trackingDateRange = getMonthDateBounds(val);
    if ($('#trk-date-from')) $('#trk-date-from').value = trackingDateRange.startDate;
    if ($('#trk-date-to')) $('#trk-date-to').value = trackingDateRange.endDate;
    syncTrackingMonthSelect();
    applyTrackingFilters();
  });
  $('#trk-date-from')?.addEventListener('change', e => {
    trackingDateRange = { ...trackingDateRange, startDate: e.target.value || '' };
    syncTrackingMonthSelect();
    applyTrackingFilters();
  });
  $('#trk-date-to')?.addEventListener('change', e => {
    trackingDateRange = { ...trackingDateRange, endDate: e.target.value || '' };
    syncTrackingMonthSelect();
    applyTrackingFilters();
  });
  $('#trk-date-reset')?.addEventListener('click', () => {
    trackingPeriodMonth = 'all';
    trackingDateRange = { startDate: '', endDate: '' };
    if ($('#trk-date-from')) $('#trk-date-from').value = '';
    if ($('#trk-date-to')) $('#trk-date-to').value = '';
    syncTrackingMonthSelect();
    applyTrackingFilters();
  });
  ctx.bindSearch('#table-search', query => {
    trkQuery = query;
    applyTrackingFilters();
  });
}
