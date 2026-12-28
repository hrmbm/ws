import { $, $$, esc, formatAppError, renderChunkedRows, savePortalSettingsBatch } from '../../core/common.js?v=20261124-hrga-workspace-22';
import { DEMO_KEYS, readDemoJson, writeDemoJson } from '../../core/demo-adapter.js?v=20261124-hrga-workspace-22';
import { fetchWorkspaceDeltas, applyRowDeltasToList, groupChangesByTable } from '../../core/delta-sync.js?v=20261124-hrga-workspace-22';
import { formatDmyDash, isRootAdminAccount } from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import {
  CONTRACT_WORKFLOW_STORAGE_KEY,
  DEFAULT_CONTRACT_SETTINGS,
  PKWT_TYPE_SETTINGS_KEY,
  DEMO_PKWT_TYPE_SETTINGS_KEY,
  DOC_TRACKING_FIELDS,
  buildContractWorkspaceQueue,
  buildContractHistoryMatrix,
  formatContractCode,
  getContractPackageInfo,
  getPkwtTypeLabel,
  normalizeContractWorkflowRecord,
  normalizeContractTemplateOverrides,
  normalizeDocTrackingStatus,
  computeNextPostedDocSequence,
  buildDirectContractSyncPayloads,
  applyContractCancellationRollback,
  applyPkwtTypeToMap
} from '../../features/contracts/contract-logic.js?v=20261124-hrga-workspace-22';

function saveDemoWorkflowMap(map) {
  try {
    localStorage.setItem(CONTRACT_WORKFLOW_STORAGE_KEY, JSON.stringify([...map.values()]));
  } catch {}
}

function readDemoWorkflowMap() {
  const map = new Map();
  try {
    const raw = JSON.parse(localStorage.getItem(CONTRACT_WORKFLOW_STORAGE_KEY) || '[]');
    if (Array.isArray(raw)) {
      for (const item of raw) {
        const norm = normalizeContractWorkflowRecord(item);
        if (norm.queueKey) map.set(norm.queueKey, norm);
      }
    }
  } catch {}
  return map;
}

export async function fetchContractWorkflowMap({ isDemoMode, supabase }) {
  if (isDemoMode || !supabase) return readDemoWorkflowMap();
  const map = new Map();
  const pageSize = 500;
  const maxPages = 20;
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const { data, error } = await supabase
      .from('contract_workflow_records')
      .select('*')
      .order('updated_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) return page === 0 ? null : map;
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows) {
      const norm = normalizeContractWorkflowRecord(row);
      if (norm.queueKey) map.set(norm.queueKey, norm);
    }
    if (rows.length < pageSize) break;
    if (page === maxPages - 1) {
      console.warn('fetchContractWorkflowMap reached cap (10,000 rows); older workflows omitted.');
    }
  }
  return map;
}

export async function persistContractDraft({
  isDemoMode,
  supabase,
  workflowMap,
  record,
  config,
  payload,
  printed = false,
  actorName = 'HR Admin'
}) {
  const queueKey = record.queueKey
    || (record.employeeId ? `exp:${record.employeeId}` : record.interviewId ? `intv:${record.interviewId}` : `name:${record.fullName}`);
  if (!queueKey) throw new Error('Unable to resolve contract queue key.');
  const existing = workflowMap.get(queueKey) || null;
  if (existing && existing.workflowStatus === 'posted') {
    throw new Error('PKWT sudah Posted. Unpost oleh Root Admin terlebih dahulu.');
  }
  const nowIso = new Date().toISOString();
  const startDate = String(payload?.signingDate || config?.signingDate || record.contractStartDate || '').trim().slice(0, 10) || null;
  const endDate = String(payload?.endDate || config?.endDate || record.contractEndDate || '').trim().slice(0, 10) || null;
  const docSequence = String(payload?.docSequence || config?.docSequence || '').trim();
  const contractNumber = String(payload?.no_pkwt || config?.contractNumber || (docSequence ? formatContractCode(docSequence, startDate || nowIso, 'PKWT') : '')).trim();
  const cleanPayload = payload && typeof payload === 'object' ? { ...payload } : {};
  delete cleanPayload.reholzLogoUrl;
  const nextDocStatus = normalizeDocTrackingStatus({
    ...(existing?.docStatus || {}),
    ...(printed ? { printed: true } : {})
  });
  const employeeNik = String(config?.employeeNik || record.employeeNik || existing?.employeeNik || '').trim();
  const rowPayload = {
    queue_key: queueKey,
    workflow_status: 'drafted',
    source_type: record.sourceType || existing?.sourceType || 'final_interview',
    employee_id: record.employeeId || existing?.employeeId || null,
    applicant_id: record.applicantId || existing?.applicantId || null,
    interview_id: record.interviewId || existing?.interviewId || null,
    history_id: existing?.historyId || null,
    full_name: String(config?.employeeName || record.fullName || existing?.fullName || '').trim(),
    employee_nik: employeeNik,
    position: String(config?.employeePosition || record.position || existing?.position || '').trim(),
    department: String(config?.employeeDepartment || record.department || existing?.department || '').trim(),
    doc_sequence: docSequence,
    contract_number: contractNumber,
    contract_start_date: startDate,
    contract_end_date: endDate,
    duration_months: Number(config?.durationMonths || record.durationMonths) || 12,
    pkwt_type: config?.pkwtType || record.pkwtType || 'pkwt',
    salary_tier: config?.salaryTier || record.salaryTier || 'umk_or_above',
    salary: config?.cashWageAmount !== undefined ? Number(config.cashWageAmount) : (record.salary ?? null),
    draft_config: config && typeof config === 'object' ? config : {},
    draft_payload: cleanPayload,
    record_snapshot: {
      ktpNik: record.ktpNik || '',
      homeBase: record.homeBase || 'PASURUAN',
      companyEntity: record.companyEntity || 'MITRA',
      address: config?.employeeAddress || record.address || '',
      phone: record.phone || ''
    },
    doc_status: nextDocStatus,
    drafted_at: nowIso,
    drafted_by: actorName
  };

  let saved;
  if (isDemoMode || !supabase) {
    saved = normalizeContractWorkflowRecord({ ...rowPayload, updated_at: nowIso });
    workflowMap.set(queueKey, saved);
    saveDemoWorkflowMap(workflowMap);
  } else {
    const { data, error } = await supabase
      .from('contract_workflow_records')
      .upsert(rowPayload, { onConflict: 'queue_key' })
      .select('*')
      .single();
    if (error) throw error;
    saved = normalizeContractWorkflowRecord(data);
    workflowMap.set(queueKey, saved);
  }
  return saved;
}

export async function postContractWorkflow({
  isDemoMode,
  supabase,
  workflowMap,
  queueKey,
  actorName = 'HR Admin',
  syncToDirectory
}) {
  const existing = workflowMap.get(queueKey);
  if (!existing || existing.workflowStatus !== 'drafted') {
    throw new Error('Only a Drafted PKWT can be posted.');
  }
  if (!existing.docSequence && !existing.contractNumber) {
    throw new Error('Document Sequence No. is required before posting.');
  }
  if (!existing.draftConfig || !existing.draftPayload) {
    throw new Error('Klik Edit dan Save Draft terlebih dahulu sebelum melakukan Post.');
  }
  const nowIso = new Date().toISOString();
  const synced = await syncToDirectory(queueKey, {
    queueKey,
    record: {
      ...(existing.recordSnapshot || {}),
      queueKey,
      sourceType: existing.sourceType,
      employeeId: existing.employeeId,
      applicantId: existing.applicantId,
      interviewId: existing.interviewId,
      fullName: existing.fullName,
      employeeNik: existing.employeeNik,
      position: existing.position,
      department: existing.department,
      pkwtType: existing.pkwtType,
      salaryTier: existing.salaryTier,
      salary: existing.salary,
      contractStartDate: existing.contractStartDate,
      contractEndDate: existing.contractEndDate,
      durationMonths: existing.durationMonths,
      contractNumber: existing.contractNumber
    },
    config: existing.draftConfig || {},
    payload: existing.draftPayload || {}
  });
  const patch = {
    workflow_status: 'posted',
    history_id: synced?.id || existing.historyId || null,
    employee_id: synced?.employeeId || existing.employeeId || null,
    employee_nik: synced?.employeeNik || existing.employeeNik || '',
    contract_number: synced?.contractNumber || existing.contractNumber || '',
    contract_start_date: synced?.contractStartDate || existing.contractStartDate || null,
    contract_end_date: synced?.contractEndDate || existing.contractEndDate || null,
    posted_at: nowIso,
    posted_by: actorName
  };
  let saved;
  if (isDemoMode || !supabase) {
    saved = normalizeContractWorkflowRecord({ ...existing, ...patch, updated_at: nowIso });
    workflowMap.set(queueKey, saved);
    saveDemoWorkflowMap(workflowMap);
  } else {
    const { data, error } = await supabase
      .from('contract_workflow_records')
      .update(patch)
      .eq('queue_key', queueKey)
      .eq('workflow_status', 'drafted')
      .select('*')
      .single();
    if (error) throw error;
    saved = normalizeContractWorkflowRecord(data);
    workflowMap.set(queueKey, saved);
  }
  return { saved, synced };
}

export async function unpostContractWorkflow({
  isDemoMode,
  supabase,
  workflowMap,
  queueKey,
  isRootAdmin,
  actorName = 'Administrator',
  cancelHistoryIfApplied
}) {
  if (!isRootAdmin) {
    throw new Error('Only Root Admin can unpost a posted contract.');
  }
  const existing = workflowMap.get(queueKey);
  if (!existing || existing.workflowStatus !== 'posted') {
    throw new Error('Posted PKWT record not found.');
  }
  const prevHistoryId = existing.historyId || null;
  let saved;
  const nowIso = new Date().toISOString();
  if (isDemoMode || !supabase) {
    saved = normalizeContractWorkflowRecord({
      ...existing,
      workflow_status: 'drafted',
      history_id: null,
      unposted_at: nowIso,
      unposted_by: actorName,
      updated_at: nowIso
    });
    workflowMap.set(queueKey, saved);
    saveDemoWorkflowMap(workflowMap);
  } else {
    const { data, error } = await supabase.rpc('unpost_contract_workflow_rpc', { p_queue_key: queueKey });
    if (error) throw error;
    saved = normalizeContractWorkflowRecord(data);
    workflowMap.set(queueKey, saved);
  }
  if (prevHistoryId && typeof cancelHistoryIfApplied === 'function') {
    await cancelHistoryIfApplied(prevHistoryId);
    if (!isDemoMode && supabase) {
      await supabase
        .from('contract_workflow_records')
        .update({ history_id: null })
        .eq('queue_key', queueKey);
    }
    saved = { ...saved, historyId: null };
    workflowMap.set(queueKey, saved);
    if (isDemoMode || !supabase) saveDemoWorkflowMap(workflowMap);
  }
  return saved;
}

export async function updateContractDocTracking({
  isDemoMode,
  supabase,
  workflowMap,
  queueKey,
  docStatus
}) {
  const existing = workflowMap.get(queueKey);
  if (!existing) throw new Error('Contract record not found.');
  const cleanStatus = normalizeDocTrackingStatus(docStatus);
  const nowIso = new Date().toISOString();
  if (isDemoMode || !supabase) {
    const saved = { ...existing, docStatus: cleanStatus, updatedAt: nowIso };
    workflowMap.set(queueKey, saved);
    saveDemoWorkflowMap(workflowMap);
    return saved;
  }
  const { data, error } = await supabase
    .from('contract_workflow_records')
    .update({ doc_status: cleanStatus })
    .eq('queue_key', queueKey)
    .select('*')
    .single();
  if (error) throw error;
  const saved = normalizeContractWorkflowRecord(data);
  workflowMap.set(queueKey, saved);
  return saved;
}

let activeContractCard = 'draft';

function parseSeqSort(val = '') {
  const m = String(val || '').match(/(\d{1,6})/);
  return m ? Number(m[1]) || 0 : 0;
}

function buildMergedDraftRows(queueRows, workflowMap) {
  const rows = [];
  const seenKeys = new Set();

  for (const row of queueRows) {
    const wf = workflowMap.get(row.queueKey) || null;
    seenKeys.add(row.queueKey);
    rows.push({
      ...row,
      workflowStatus: wf ? wf.workflowStatus : '',
      workflowRecord: wf,
      contractNumber: wf?.contractNumber || row.contractNumber || '',
      contractStartDate: wf?.contractStartDate || row.contractStartDate || '',
      contractEndDate: wf?.contractEndDate || row.contractEndDate || '',
      pkwtType: wf?.pkwtType || row.pkwtType || 'pkwt',
      salaryTier: wf?.salaryTier || row.salaryTier || '',
      salary: wf?.salary ?? row.salary ?? null,
      employeeNik: wf?.employeeNik || row.employeeNik || ''
    });
  }

  // Keep posted/drafted workflow rows visible even after contract renewal extends their end date out of the 2-month queue.
  for (const wf of workflowMap.values()) {
    if (!wf || !wf.queueKey || seenKeys.has(wf.queueKey)) continue;
    const isFinal = wf.sourceType === 'final_interview';
    rows.push({
      queueKey: wf.queueKey,
      priorityGroup: wf.workflowStatus === 'posted' ? 3 : 1,
      sourceType: isFinal ? 'final_interview' : 'expiring_contract',
      sourceBadge: isFinal ? 'Final Interview Passed' : 'Contract Renewal',
      sourceTone: isFinal ? 'green' : 'blue',
      daysRemaining: null,
      bucket: isFinal ? 'final_interview' : 'renewal',
      employeeId: wf.employeeId || null,
      applicantId: wf.applicantId || null,
      interviewId: wf.interviewId || null,
      fullName: wf.fullName || '—',
      employeeNik: wf.employeeNik || '',
      ktpNik: wf.recordSnapshot?.ktpNik || '',
      department: wf.department || '',
      position: wf.position || '',
      homeBase: wf.recordSnapshot?.homeBase || 'PASURUAN',
      companyEntity: wf.recordSnapshot?.companyEntity || 'MITRA',
      address: wf.recordSnapshot?.address || '',
      phone: wf.recordSnapshot?.phone || '',
      salary: wf.salary ?? null,
      salaryTier: wf.salaryTier || 'umk_or_above',
      pkwtType: wf.pkwtType || 'pkwt',
      contractStartDate: wf.contractStartDate || '',
      contractEndDate: wf.contractEndDate || '',
      durationMonths: wf.durationMonths || 12,
      contractNumber: wf.contractNumber || '',
      workStartDate: wf.contractStartDate || '',
      workflowStatus: wf.workflowStatus,
      workflowRecord: wf
    });
  }

  return rows;
}

function buildTrackingRows(workflowMap) {
  return [...workflowMap.values()]
    .filter(wf => wf && wf.workflowStatus === 'posted' && wf.contractNumber)
    .sort((a, b) => {
      const tsA = Date.parse(a.postedAt || a.updatedAt || '') || 0;
      const tsB = Date.parse(b.postedAt || b.updatedAt || '') || 0;
      if (tsB !== tsA) return tsB - tsA;
      return parseSeqSort(b.docSequence || b.contractNumber) - parseSeqSort(a.docSequence || a.contractNumber);
    });
}

function renderDocStatusPills(docStatus) {
  const normalized = normalizeDocTrackingStatus(docStatus);
  const active = DOC_TRACKING_FIELDS.filter(f => normalized[f.key]);
  if (!active.length) return '<span class="subtle">—</span>';
  return `<div class="contracts-doc-status-list">${active.map(f => `<span class="status-pill ${f.tone}">${esc(f.label)}</span>`).join('')}</div>`;
}

export async function renderContractsViewModule(content, ctx) {
  const {
    header,
    emptyRow,
    debounce,
    say,
    isRootAdmin,
    getEmployees,
    getInterviews,
    getApplicants,
    getContractPkwtTypes,
    getContractWorkflowMap,
    getContractHistory = () => [],
    getActiveUmkThreshold,
    openPkwtForRecord,
    postContractWorkflowRecord,
    unpostContractWorkflowRecord,
    saveContractDocTracking,
    loadAdminModalsModule,
    loadContractModalModule,
    onRefresh,
    onRerender
  } = ctx;

  const employees = getEmployees();
  const queue = buildContractWorkspaceQueue({
    employees,
    interviews: getInterviews(),
    applicants: getApplicants(),
    pkwtTypesMap: getContractPkwtTypes()
  });
  const workflowMap = getContractWorkflowMap();
  const contractHistory = typeof getContractHistory === 'function' ? getContractHistory() : [];
  const mergedRows = buildMergedDraftRows(queue.rows, workflowMap);
  const rowByKey = new Map(mergedRows.map(r => [r.queueKey, r]));
  const trackingRows = buildTrackingRows(workflowMap);
  const trackingByKey = new Map(trackingRows.map(r => [r.queueKey, r]));
  const historyMatrix = buildContractHistoryMatrix({
    employees,
    contractHistory,
    workflowRecords: [...workflowMap.values()]
  });
  const activeUmk = getActiveUmkThreshold();

  const expiringCount = mergedRows.filter(r => r.sourceType === 'expiring_contract').length;
  const finalCount = mergedRows.filter(r => r.sourceType === 'final_interview').length;
  const draftedCount = mergedRows.filter(r => r.workflowStatus === 'drafted').length;
  const postedCount = trackingRows.length;

  let currentFilter = 'all';
  let currentQuery = '';
  let trackingQuery = '';
  let historyQuery = '';

  const cardSelectorHtml = `
    <div class="drv-report-cards contracts-mode-cards" role="tablist" aria-label="Contracts views">
      <button type="button" role="tab" class="drv-report-card ${activeContractCard === 'draft' ? 'is-active' : ''}"
        aria-selected="${activeContractCard === 'draft'}" data-contracts-card="draft">
        <div class="drv-report-card-eyebrow">PKWT</div>
        <div class="drv-report-card-title">Draft PKWT</div>
        <div class="drv-report-card-meta">${mergedRows.length} data · ${draftedCount} drafted</div>
      </button>
      <button type="button" role="tab" class="drv-report-card ${activeContractCard === 'tracking' ? 'is-active' : ''}"
        aria-selected="${activeContractCard === 'tracking'}" data-contracts-card="tracking">
        <div class="drv-report-card-eyebrow">TRACKING MANUAL</div>
        <div class="drv-report-card-title">Tracking Kontrak</div>
        <div class="drv-report-card-meta">${postedCount} posted</div>
      </button>
      <button type="button" role="tab" class="drv-report-card ${activeContractCard === 'history' ? 'is-active' : ''}"
        aria-selected="${activeContractCard === 'history'}" data-contracts-card="history">
        <div class="drv-report-card-eyebrow">RIWAYAT</div>
        <div class="drv-report-card-title">Riwayat Kontrak</div>
        <div class="drv-report-card-meta">${historyMatrix.rows.length} karyawan</div>
      </button>
    </div>
  `;

  const draftPanelHtml = `
    <section class="panel table-panel" id="contracts-draft-panel">
      <div class="table-toolbar contracts-toolbar">
        <div class="contracts-filter-tabs" role="tablist" aria-label="Filter contracts">
          <button type="button" class="contracts-tab is-active" data-contract-tab="all">All (${mergedRows.length})</button>
          <button type="button" class="contracts-tab" data-contract-tab="expiring">Expiring 2 Months (${expiringCount})</button>
          <button type="button" class="contracts-tab" data-contract-tab="final">Final Interview Passed (${finalCount})</button>
        </div>
        <div class="table-search">
          <input id="contract-search" type="search" placeholder="Search name / NIK / position…">
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>EMPLOYEE / CANDIDATE</th>
              <th>PRIORITY &amp; SOURCE</th>
              <th>POSITION &amp; DEPT</th>
              <th>CONTRACT PERIOD</th>
              <th>DOCUMENT PACKAGE</th>
              <th>STATUS</th>
              <th>ACTIONS</th>
            </tr>
          </thead>
          <tbody id="contract-rows"></tbody>
        </table>
      </div>
    </section>
  `;

  const trackingPanelHtml = `
    <section class="panel table-panel" id="contracts-tracking-panel">
      <div class="table-toolbar contracts-toolbar">
        <div class="table-search">
          <input id="contract-tracking-search" type="search" placeholder="Search No PKWT / NIK / Nama…">
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>NO PKWT</th>
              <th>NIK</th>
              <th>NAMA KARYAWAN</th>
              <th>STATUS DOKUMEN</th>
              <th>ACTIONS</th>
            </tr>
          </thead>
          <tbody id="contract-tracking-rows"></tbody>
        </table>
      </div>
    </section>
  `;

  const historyHeaders = Array.from(
    { length: historyMatrix.maxContracts },
    (_, i) => `<th class="ch-col-span">KONTRAK ${i + 1}</th>`
  ).join('');

  const historyPanelHtml = `
    <section class="panel table-panel" id="contracts-history-panel">
      <div class="table-toolbar contracts-toolbar">
        <div class="table-search">
          <input id="contract-history-search" type="search" placeholder="Search name / NIK / dept / No PKWT…">
        </div>
      </div>
      <div class="table-wrap contract-history-wrap">
        <table class="data-table contract-history-table">
          <thead>
            <tr>
              <th class="ch-col-emp">EMPLOYEE</th>
              <th class="ch-col-meta">DEPT / POSITION</th>
              ${historyHeaders}
            </tr>
          </thead>
          <tbody id="contract-history-rows"></tbody>
        </table>
      </div>
    </section>
  `;

  const activePanelHtml = activeContractCard === 'tracking'
    ? trackingPanelHtml
    : activeContractCard === 'history'
      ? historyPanelHtml
      : draftPanelHtml;

  content.innerHTML = header('Contracts', '', '<button class="btn btn-secondary" id="refresh-contracts">Refresh ↻</button>')
    + cardSelectorHtml
    + activePanelHtml;

  $('#refresh-contracts')?.addEventListener('click', () => onRefresh());

  $$('[data-contracts-card]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextCard = btn.dataset.contractsCard === 'tracking'
        ? 'tracking'
        : btn.dataset.contractsCard === 'history'
          ? 'history'
          : 'draft';
      if (nextCard === activeContractCard) return;
      activeContractCard = nextCard;
      onRerender();
    });
  });

  if (activeContractCard === 'tracking') {
    const trackingRowHtml = item => `
      <tr>
        <td><b>${esc(item.contractNumber)}</b></td>
        <td>${esc(item.employeeNik || '—')}</td>
        <td>${esc(item.fullName || '—')}</td>
        <td>${renderDocStatusPills(item.docStatus)}</td>
        <td>
          <button type="button" class="btn btn-secondary btn-xs" data-edit-tracking="${esc(item.queueKey)}">Edit</button>
        </td>
      </tr>
    `;

    const applyTrackingFilter = () => {
      const filtered = trackingRows.filter(item => {
        if (!trackingQuery) return true;
        const hay = `${item.contractNumber} ${item.employeeNik} ${item.fullName}`.toLowerCase();
        return hay.includes(trackingQuery);
      });
      const tbody = $('#contract-tracking-rows');
      if (tbody) {
        renderChunkedRows(tbody, filtered, trackingRowHtml, {
          initialCount: 25,
          chunkSize: 40,
          emptyHtml: emptyRow(5, 'No posted PKWT contracts yet')
        });
      }
    };

    $('#contract-tracking-rows')?.addEventListener('click', async event => {
      const editBtn = event.target.closest('[data-edit-tracking]');
      if (!editBtn) return;
      const item = trackingByKey.get(editBtn.dataset.editTracking);
      if (!item) return;
      try {
        const { openContractTrackingModal } = await loadContractModalModule();
        openContractTrackingModal({
          item,
          onSave: async nextDocStatus => {
            await saveContractDocTracking(item.queueKey, nextDocStatus);
            say(`Status dokumen ${item.contractNumber} diperbarui.`);
            await onRerender();
          }
        });
      } catch (err) {
        say(formatAppError(err, 'Failed to open document tracking modal.'));
      }
    });

    $('#contract-tracking-search')?.addEventListener('input', debounce(event => {
      trackingQuery = event.target.value.trim().toLowerCase();
      applyTrackingFilter();
    }, 160));

    applyTrackingFilter();
    return;
  }

  if (activeContractCard === 'history') {
    const statusLabelMap = {
      active: { text: 'Active', tone: 'blue' },
      upcoming: { text: 'Upcoming', tone: 'green' },
      expired: { text: 'Expired', tone: 'red' },
      completed: { text: 'Ended', tone: 'gray' }
    };
    const renderSpanCell = span => {
      if (!span) return '<td class="ch-col-span ch-empty-cell">—</td>';
      const rangeText = span.contractStartDate && span.contractEndDate
        ? `${formatDmyDash(span.contractStartDate)} → ${formatDmyDash(span.contractEndDate)}`
        : (span.contractStartDate ? `${formatDmyDash(span.contractStartDate)} → —` : (span.contractEndDate ? `— → ${formatDmyDash(span.contractEndDate)}` : '—'));
      const badge = statusLabelMap[span.status] || statusLabelMap.completed;
      const pkwtLine = span.contractNumber
        ? `<div class="ch-span-no" title="${esc(span.contractNumber)}">${esc(span.contractNumber)}</div>`
        : '';
      return `<td class="ch-col-span">
        <div class="ch-span-card is-${esc(span.status)}">
          <div class="ch-span-range">${esc(rangeText)}</div>
          ${pkwtLine}
          <div class="ch-span-foot">
            <span class="status-pill ${badge.tone}">${esc(badge.text)}</span>
            <span class="ch-span-dur">${esc(span.durationLabel || '')}</span>
          </div>
        </div>
      </td>`;
    };

    const historyRowHtml = row => {
      const cells = Array.from(
        { length: historyMatrix.maxContracts },
        (_, i) => renderSpanCell(row.spans[i] || null)
      ).join('');
      const metaParts = [row.department, row.position].filter(Boolean);
      return `<tr>
        <td class="ch-col-emp">
          <div class="ch-emp-name" title="${esc(row.fullName)}">${esc(row.fullName)}</div>
          <div class="ch-emp-nik">${esc(row.employeeNik || '—')}</div>
        </td>
        <td class="ch-col-meta">${esc(metaParts.join(' · ') || '—')}</td>
        ${cells}
      </tr>`;
    };

    const colSpan = 2 + historyMatrix.maxContracts;
    const applyHistoryFilter = () => {
      const filtered = historyMatrix.rows.filter(row => {
        if (!historyQuery) return true;
        const numbers = row.spans.map(s => `${s.contractNumber} ${s.contractStartDate} ${s.contractEndDate}`).join(' ');
        const hay = `${row.fullName} ${row.employeeNik} ${row.department} ${row.position} ${numbers}`.toLowerCase();
        return hay.includes(historyQuery);
      });
      const tbody = $('#contract-history-rows');
      if (tbody) {
        renderChunkedRows(tbody, filtered, historyRowHtml, {
          initialCount: 30,
          chunkSize: 50,
          emptyHtml: emptyRow(colSpan, 'No contract history yet')
        });
      }
    };

    $('#contract-history-search')?.addEventListener('input', debounce(event => {
      historyQuery = event.target.value.trim().toLowerCase();
      applyHistoryFilter();
    }, 160));

    applyHistoryFilter();
    return;
  }

  const getContractSearch = row => {
    if (row._search !== undefined) return row._search;
    row._search = `${row.fullName} ${row.employeeNik} ${row.position} ${row.department} ${row.sourceBadge} ${row.contractNumber} ${getPkwtTypeLabel(row.pkwtType)} ${row.workflowStatus}`.toLowerCase();
    return row._search;
  };

  const contractRowHtml = row => {
    const pkg = getContractPackageInfo(row.salaryTier || '', row.salary, activeUmk, row.pkwtType);
    const periodText = row.contractStartDate && row.contractEndDate
      ? `${formatDmyDash(row.contractStartDate)} → ${formatDmyDash(row.contractEndDate)}`
      : (row.contractEndDate ? `Ends ${formatDmyDash(row.contractEndDate)}` : 'Pending start date');
    const urgencySub = row.workflowStatus === 'posted'
      ? (row.contractNumber || 'Posted')
      : (typeof row.daysRemaining === 'number'
        ? (row.daysRemaining < 0 ? `${Math.abs(row.daysRemaining)}d overdue` : `${row.daysRemaining}d remaining`)
        : 'New hire PKWT');
    const pkwtSubHtml = pkg.pkwtType === 'pkwt_harian_lepas'
      ? `<small class="table-subline">${esc(pkg.pkwtLabel)}</small>`
      : '';
    const packageBadge = `<span class="status-pill ${pkg.meetsUmk ? 'green' : 'gold'}">${esc(pkg.packageLabel)} (${pkg.documentCount} Doc${pkg.documentCount === 1 ? '' : 's'})</span>${pkwtSubHtml}`;

    const statusHtml = row.workflowStatus === 'posted'
      ? '<span class="status-pill green">Posted</span>'
      : (row.workflowStatus === 'drafted'
        ? '<span class="status-pill gold">Drafted</span>'
        : '<span class="subtle">—</span>');

    let actionsHtml = '';
    if (row.workflowStatus === 'drafted') {
      actionsHtml = `<div class="contracts-action-group">
        <button type="button" class="btn btn-secondary btn-xs" data-edit-pkwt="${esc(row.queueKey)}">Edit</button>
        <button type="button" class="btn btn-primary btn-xs" data-post-pkwt="${esc(row.queueKey)}">Post</button>
      </div>`;
    } else if (row.workflowStatus === 'posted') {
      actionsHtml = isRootAdmin
        ? `<button type="button" class="btn btn-secondary btn-xs contracts-unpost-btn" data-unpost-pkwt="${esc(row.queueKey)}">Unpost</button>`
        : '<span class="subtle">—</span>';
    } else {
      actionsHtml = `<button type="button" class="btn btn-primary btn-xs" data-configure-pkwt="${esc(row.queueKey)}">Configure PKWT</button>`;
    }

    const rowClickable = row.workflowStatus !== 'posted';
    return `<tr class="${row.priorityGroup === 1 ? 'contract-priority-row ' : ''}${rowClickable ? 'contract-row-clickable' : ''}" data-contract-row="${esc(row.queueKey)}">
      <td>
        <b>${esc(row.fullName)}</b>
        <small class="table-subline">${esc(row.employeeNik || 'No NIK assigned')}</small>
      </td>
      <td>
        <span class="status-pill ${esc(row.sourceTone)}">${esc(row.sourceBadge)}</span>
        <small class="table-subline">${esc(urgencySub)}</small>
      </td>
      <td>
        <b>${esc(row.position || '—')}</b>
        <small class="table-subline">${esc(row.department || 'No department')}</small>
      </td>
      <td data-sort-value="${esc(row.contractEndDate || row.contractStartDate || '')}">
        <span>${esc(periodText)}</span>
        ${row.contractNumber ? `<small class="table-subline">${esc(row.contractNumber)}</small>` : ''}
      </td>
      <td>${packageBadge}</td>
      <td>${statusHtml}</td>
      <td>${actionsHtml}</td>
    </tr>`;
  };

  const applyFilter = () => {
    const filtered = mergedRows.filter(row => {
      if (currentFilter === 'expiring' && row.sourceType !== 'expiring_contract') return false;
      if (currentFilter === 'final' && row.sourceType !== 'final_interview') return false;
      if (!currentQuery) return true;
      return getContractSearch(row).includes(currentQuery);
    });
    const tbody = $('#contract-rows');
    if (tbody) {
      renderChunkedRows(tbody, filtered, contractRowHtml, {
        initialCount: 25,
        chunkSize: 35,
        emptyHtml: emptyRow(7, 'No expiring contracts (2-month window) or Final Interview passed candidates')
      });
    }
  };

  $('#contract-rows')?.addEventListener('click', async event => {
    const postBtn = event.target.closest('[data-post-pkwt]');
    if (postBtn) {
      event.stopPropagation();
      const qKey = postBtn.dataset.postPkwt;
      const rec = rowByKey.get(qKey);
      if (!rec) return;
      try {
        const { openConfirmDialog } = await loadAdminModalsModule();
        const confirmed = await openConfirmDialog({
          title: 'Post PKWT',
          message: `Post ${rec.contractNumber || 'PKWT'} untuk ${rec.fullName}?`,
          confirmLabel: 'Post',
          cancelLabel: 'Cancel'
        });
        if (!confirmed) return;
        postBtn.disabled = true;
        postBtn.textContent = 'Posting…';
        await postContractWorkflowRecord(qKey);
        say(`PKWT ${rec.contractNumber || ''} (${rec.fullName}) Posted.`);
        await onRerender();
      } catch (err) {
        postBtn.disabled = false;
        postBtn.textContent = 'Post';
        say(formatAppError(err, 'Failed to post PKWT.'));
      }
      return;
    }

    const unpostBtn = event.target.closest('[data-unpost-pkwt]');
    if (unpostBtn) {
      event.stopPropagation();
      if (!isRootAdmin) return;
      const qKey = unpostBtn.dataset.unpostPkwt;
      const rec = rowByKey.get(qKey);
      if (!rec) return;
      try {
        const { openConfirmDialog } = await loadAdminModalsModule();
        const confirmed = await openConfirmDialog({
          title: 'Unpost PKWT',
          message: `Kembalikan ${rec.contractNumber || 'PKWT'} (${rec.fullName}) ke status Drafted?`,
          confirmLabel: 'Unpost',
          cancelLabel: 'Cancel',
          danger: true
        });
        if (!confirmed) return;
        unpostBtn.disabled = true;
        unpostBtn.textContent = 'Unposting…';
        await unpostContractWorkflowRecord(qKey);
        say(`PKWT ${rec.contractNumber || ''} (${rec.fullName}) dikembalikan ke Drafted.`);
        await onRerender();
      } catch (err) {
        unpostBtn.disabled = false;
        unpostBtn.textContent = 'Unpost';
        say(formatAppError(err, 'Failed to unpost PKWT.'));
      }
      return;
    }

    const editBtn = event.target.closest('[data-edit-pkwt]');
    if (editBtn) {
      event.stopPropagation();
      const rec = rowByKey.get(editBtn.dataset.editPkwt);
      if (rec) openPkwtForRecord(rec, rec.workflowRecord || null);
      return;
    }

    const cfgBtn = event.target.closest('[data-configure-pkwt]');
    if (cfgBtn) {
      event.stopPropagation();
      const rec = rowByKey.get(cfgBtn.dataset.configurePkwt);
      if (rec) openPkwtForRecord(rec, rec.workflowRecord || null);
      return;
    }

    const tr = event.target.closest('tr[data-contract-row]');
    if (tr) {
      const rec = rowByKey.get(tr.dataset.contractRow);
      if (rec && rec.workflowStatus !== 'posted') {
        openPkwtForRecord(rec, rec.workflowRecord || null);
      }
    }
  });

  $$('[data-contract-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      currentFilter = tab.dataset.contractTab || 'all';
      $$('[data-contract-tab]').forEach(t => t.classList.toggle('is-active', t === tab));
      applyFilter();
    });
  });

  $('#contract-search')?.addEventListener('input', debounce(event => {
    currentQuery = event.target.value.trim().toLowerCase();
    applyFilter();
  }, 160));

  applyFilter();
}

export function mapDbHistoryToLocal(row = {}) {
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

let contractWorkspaceInflight = null;
let contractDeltaSeq = 0;

export async function loadContractWorkspaceData(ctx, force = false) {
  if (!force && ctx.getContractWorkspaceLoaded() && !ctx.isDemoMode && ctx.supabase) return;
  if (!force && contractWorkspaceInflight) return contractWorkspaceInflight;
  const task = (async () => {
    const modalMod = await ctx.loadContractModalModule().catch(() => null);
    const localOverrides = modalMod?.readSavedContractTemplateOverrides
      ? modalMod.readSavedContractTemplateOverrides()
      : {};
    if (ctx.isDemoMode || !ctx.supabase) {
      ctx.setContractSettings({ ...ctx.readSavedContractSettings(), templateOverrides: localOverrides });
      const storedHist = readDemoJson(DEMO_KEYS.contractHistory, []);
      if (Array.isArray(storedHist)) ctx.setContractHistory(storedHist);
      const storedTypes = readDemoJson(DEMO_PKWT_TYPE_SETTINGS_KEY, {});
      ctx.setContractPkwtTypes(storedTypes && typeof storedTypes === 'object' ? storedTypes : {});
      ctx.setContractWorkflowMap((await fetchContractWorkflowMap({ isDemoMode: true, supabase: null })) || new Map());
      return;
    }

    if (!force && contractDeltaSeq > 0 && ctx.getContractWorkflowMap().size > 0) {
      try {
        const deltaRes = await fetchWorkspaceDeltas({
          supabase: ctx.supabase,
          sinceSeq: contractDeltaSeq,
          tables: ['contract_workflow_records', 'contract_history', 'contract_update_requests', 'portal_settings']
        });
        if (deltaRes.ok && !deltaRes.resetRequired) {
          let needFullReload = false;
          if (deltaRes.changes.length) {
            const byTable = groupChangesByTable(deltaRes.changes);
            const wfMap = ctx.getContractWorkflowMap();
            for (const ch of byTable.get('contract_workflow_records') || []) {
              const qKey = String(ch?.row?.queue_key || ch?.pk || '').trim();
              if (!qKey) { needFullReload = true; break; }
              if (ch.op === 'DELETE' || !ch.row) wfMap.delete(qKey);
              else {
                const norm = normalizeContractWorkflowRecord(ch.row);
                if (norm.queueKey) wfMap.set(norm.queueKey, norm);
              }
            }
            const histChanges = byTable.get('contract_history') || [];
            if (!needFullReload && histChanges.length && !ctx.getContractTablesMissing()) {
              const nextHist = [...ctx.getContractHistory()];
              applyRowDeltasToList(nextHist, histChanges, {
                keyField: 'id',
                transformRow: row => mapDbHistoryToLocal(row)
              });
              ctx.setContractHistory(nextHist);
            }
            if ((byTable.get('contract_update_requests') || []).length) {
              needFullReload = true;
            }
            for (const ch of byTable.get('portal_settings') || []) {
              const k = String(ch?.row?.key || ch?.pk || '');
              const val = ch?.row?.value;
              if (k === 'contract_settings' && val && typeof val === 'object') {
                const curOverrides = ctx.getContractSettings()?.templateOverrides || localOverrides;
                const nextSettings = { ...DEFAULT_CONTRACT_SETTINGS, ...val, templateOverrides: curOverrides };
                ctx.setContractSettings(nextSettings);
                ctx.writeSavedContractSettings(nextSettings);
              } else if (k === PKWT_TYPE_SETTINGS_KEY && val && typeof val === 'object') {
                ctx.setContractPkwtTypes(val);
              } else if (k === 'contract_template_overrides' && val && typeof val === 'object') {
                const nextOverrides = normalizeContractTemplateOverrides(val);
                if (modalMod?.writeSavedContractTemplateOverrides) modalMod.writeSavedContractTemplateOverrides(nextOverrides);
                ctx.setContractSettings({ ...DEFAULT_CONTRACT_SETTINGS, ...ctx.getContractSettings(), templateOverrides: nextOverrides });
              } else if (k === 'contract_history' && ctx.getContractTablesMissing() && Array.isArray(val)) {
                ctx.setContractHistory(val);
              }
            }
          }
          if (!needFullReload) {
            if (deltaRes.nextSeq > contractDeltaSeq) contractDeltaSeq = deltaRes.nextSeq;
            ctx.setContractWorkspaceLoaded(true);
            return;
          }
        }
      } catch {}
    }

    try {
      const [psBatchRes, histTableRes, wfMap, deltaProbe] = await Promise.all([
        ctx.supabase.from('portal_settings').select('key,value').in('key', [
          'contract_settings',
          'contract_template_overrides',
          'contract_history',
          PKWT_TYPE_SETTINGS_KEY
        ]),
        ctx.supabase.from('contract_history').select('*').order('created_at', { ascending: false }).limit(2000),
        fetchContractWorkflowMap({ isDemoMode: false, supabase: ctx.supabase }),
        fetchWorkspaceDeltas({ supabase: ctx.supabase, sinceSeq: 0, limit: 1 }).catch(() => null)
      ]);
      const psByKey = new Map();
      for (const row of Array.isArray(psBatchRes?.data) ? psBatchRes.data : []) {
        if (row?.key) psByKey.set(row.key, row.value);
      }
      const settingsRes = { data: psByKey.has('contract_settings') ? { value: psByKey.get('contract_settings') } : null };
      const tplOverrideRes = { data: psByKey.has('contract_template_overrides') ? { value: psByKey.get('contract_template_overrides') } : null };
      const histSettingRes = { data: psByKey.has('contract_history') ? { value: psByKey.get('contract_history') } : null };
      const pkwtTypeRes = { data: psByKey.has(PKWT_TYPE_SETTINGS_KEY) ? { value: psByKey.get(PKWT_TYPE_SETTINGS_KEY) } : null };

      const remoteOverrides = tplOverrideRes?.data?.value && typeof tplOverrideRes.data.value === 'object'
        ? normalizeContractTemplateOverrides(tplOverrideRes.data.value)
        : localOverrides;
      if (tplOverrideRes?.data?.value && modalMod?.writeSavedContractTemplateOverrides) {
        modalMod.writeSavedContractTemplateOverrides(remoteOverrides);
      }

      if (settingsRes?.data?.value && typeof settingsRes.data.value === 'object') {
        const nextSettings = { ...DEFAULT_CONTRACT_SETTINGS, ...settingsRes.data.value, templateOverrides: remoteOverrides };
        ctx.setContractSettings(nextSettings);
        ctx.writeSavedContractSettings(nextSettings);
      } else {
        ctx.setContractSettings({ ...ctx.readSavedContractSettings(), templateOverrides: remoteOverrides });
      }

      if (histTableRes.error) {
        ctx.setContractTablesMissing(true);
        ctx.setContractHistory(Array.isArray(histSettingRes?.data?.value) ? histSettingRes.data.value : []);
      } else {
        ctx.setContractTablesMissing(false);
        ctx.setContractHistory((histTableRes.data || []).map(mapDbHistoryToLocal));
      }
      ctx.setContractPkwtTypes(
        pkwtTypeRes?.data?.value && typeof pkwtTypeRes.data.value === 'object'
          ? pkwtTypeRes.data.value
          : {}
      );
      if (wfMap instanceof Map) ctx.setContractWorkflowMap(wfMap);
      if (deltaProbe?.headSeq > 0) contractDeltaSeq = deltaProbe.headSeq;
      ctx.setContractWorkspaceLoaded(true);
    } catch {
      ctx.setContractSettings({ ...ctx.readSavedContractSettings(), templateOverrides: localOverrides });
    }
  })().finally(() => {
    if (contractWorkspaceInflight === task) contractWorkspaceInflight = null;
  });
  contractWorkspaceInflight = task;
  return task;
}

export async function persistPkwtTypeRefsData(ctx, refs = {}, pkwtType = 'pkwt') {
  const nextMap = applyPkwtTypeToMap(ctx.getContractPkwtTypes(), { ...refs, pkwtType });
  ctx.setContractPkwtTypes(nextMap);
  if (ctx.isDemoMode || !ctx.supabase) {
    writeDemoJson(DEMO_PKWT_TYPE_SETTINGS_KEY, nextMap);
    return;
  }
  const { error } = await savePortalSettingsBatch(ctx.supabase, {
    key: PKWT_TYPE_SETTINGS_KEY,
    value: nextMap
  });
  if (error) throw error;
}

export async function saveContractSettingsData(ctx, nextSettings) {
  const merged = { ...DEFAULT_CONTRACT_SETTINGS, ...ctx.getContractSettings(), ...nextSettings };
  ctx.setContractSettings(merged);
  ctx.writeSavedContractSettings(merged);
  if (ctx.isDemoMode || !ctx.supabase) return;
  const { error } = await savePortalSettingsBatch(ctx.supabase, {
    key: 'contract_settings',
    value: merged
  });
  if (error) throw error;
}

async function saveContractHistoryFallbackData(ctx) {
  const history = ctx.getContractHistory();
  if (ctx.isDemoMode || !ctx.supabase) {
    writeDemoJson(DEMO_KEYS.contractHistory, history);
    return;
  }
  const { error } = await savePortalSettingsBatch(ctx.supabase, {
    key: 'contract_history',
    value: history
  });
  if (error) throw error;
}

export async function saveContractTemplateOverridesData(ctx, nextOverrides) {
  const clean = normalizeContractTemplateOverrides(nextOverrides);
  ctx.setContractSettings({ ...DEFAULT_CONTRACT_SETTINGS, ...ctx.getContractSettings(), templateOverrides: clean });
  const modalMod = await ctx.loadContractModalModule().catch(() => null);
  modalMod?.writeSavedContractTemplateOverrides?.(clean);
  modalMod?.clearContractTemplateCache?.();
  if (ctx.isDemoMode || !ctx.supabase) return;
  const { error } = await savePortalSettingsBatch(ctx.supabase, {
    key: 'contract_template_overrides',
    value: clean
  });
  if (error) throw error;
}

export async function syncPrintedContractToDirectoryData(ctx, queueKey, draftOverride = null) {
  const printedContractsMap = ctx.getPrintedContractsMap();
  const printed = draftOverride || printedContractsMap.get(queueKey);
  if (!printed) {
    throw new Error('Configure and save the PKWT contract draft first.');
  }

  const employees = ctx.getEmployees();
  const interviews = ctx.getInterviews();
  const applicants = ctx.getApplicants();
  const profile = ctx.getCurrentAdminProfile();
  const { isDemoMode, supabase } = ctx;

  const queue = buildContractWorkspaceQueue({ employees, interviews, applicants });
  const rec = queue.rows.find(r => r.queueKey === queueKey) || printed.record || {};
  const currentEmployee = (rec.employeeId && employees.find(e => e.id === rec.employeeId)) ||
    (rec.applicantId && employees.find(e => e.applicant_id === rec.applicantId)) ||
    (rec.employeeNik && employees.find(e =>
      String(e.employee_no || '').trim().toUpperCase() === String(rec.employeeNik || '').trim().toUpperCase()
    )) ||
    null;
  const currentInterview = (rec.interviewId && interviews.find(i => i.id === rec.interviewId)) || null;
  const nowIso = new Date().toISOString();

  const sync = buildDirectContractSyncPayloads({
    record: { ...rec, queueKey },
    config: printed.config || {},
    payload: printed.payload || {},
    currentEmployee,
    currentInterview,
    appliedBy: profile?.displayName || 'HR Admin',
    appliedAt: nowIso
  });

  const empFields = {
    ...sync.employeePayload,
    updated_at: nowIso
  };

  let targetEmployeeId = currentEmployee?.id || rec.employeeId || null;
  let createdEmployeeId = null;

  if (isDemoMode || !supabase) {
    if (targetEmployeeId) {
      const idx = employees.findIndex(e => e.id === targetEmployeeId);
      if (idx >= 0) employees[idx] = { ...employees[idx], ...empFields };
    } else {
      const byNikIdx = employees.findIndex(e =>
        String(e.employee_no || '').trim().toUpperCase() === String(empFields.employee_no || '').trim().toUpperCase()
      );
      if (byNikIdx >= 0) {
        targetEmployeeId = employees[byNikIdx].id;
        employees[byNikIdx] = { ...employees[byNikIdx], ...empFields };
      } else {
        targetEmployeeId = `emp-demo-${Date.now()}`;
        createdEmployeeId = targetEmployeeId;
        employees.unshift({ id: targetEmployeeId, ...empFields });
      }
    }
    if (sync.interviewPatch?.id) {
      const iIdx = interviews.findIndex(i => i.id === sync.interviewPatch.id);
      if (iIdx >= 0) interviews[iIdx] = { ...interviews[iIdx], ...sync.interviewPatch };
    }
    if (sync.applicantId) {
      const aIdx = applicants.findIndex(a => a.id === sync.applicantId);
      if (aIdx >= 0) applicants[aIdx] = { ...applicants[aIdx], stage: 'hired' };
    }
  } else {
    let savedEmployeeRow = null;
    if (targetEmployeeId) {
      const { data: updEmp, error } = await supabase
        .from('employees')
        .update({ ...empFields })
        .eq('id', targetEmployeeId)
        .select('*')
        .single();
      if (error) throw error;
      savedEmployeeRow = updEmp || { id: targetEmployeeId, ...empFields };
    } else {
      const existingByNik = employees.find(e =>
        String(e.employee_no || '').trim().toUpperCase() === String(empFields.employee_no || '').trim().toUpperCase()
      );
      const { data: upserted, error } = await supabase.from('employees')
        .upsert({ ...empFields }, { onConflict: 'employee_no' })
        .select('*')
        .single();
      if (error) throw error;
      targetEmployeeId = upserted?.id || existingByNik?.id || null;
      if (!existingByNik && targetEmployeeId) createdEmployeeId = targetEmployeeId;
      savedEmployeeRow = upserted || (targetEmployeeId ? { id: targetEmployeeId, ...empFields } : null);
    }
    if (savedEmployeeRow?.id) {
      const eIdx = employees.findIndex(e => e.id === savedEmployeeRow.id);
      if (eIdx >= 0) employees[eIdx] = { ...employees[eIdx], ...savedEmployeeRow };
      else employees.unshift(savedEmployeeRow);
      ctx.setEmployees([...employees]);
    }
    if (sync.interviewPatch?.id) {
      const patchBody = { ...sync.interviewPatch };
      delete patchBody.id;
      const { data: updIntv } = await supabase
        .from('candidate_interviews')
        .update(patchBody)
        .eq('id', sync.interviewPatch.id)
        .select('*')
        .maybeSingle();
      const iIdx = interviews.findIndex(i => i.id === sync.interviewPatch.id);
      if (iIdx >= 0) {
        interviews[iIdx] = { ...interviews[iIdx], ...(updIntv || patchBody) };
        ctx.setInterviews([...interviews]);
      }
    }
    if (sync.applicantId) {
      await supabase.from('applicants')
        .update({ stage: 'hired', updated_at: nowIso })
        .eq('id', sync.applicantId);
      const aIdx = applicants.findIndex(a => a.id === sync.applicantId);
      if (aIdx >= 0) {
        applicants[aIdx] = {
          ...applicants[aIdx],
          stage: 'hired',
          updated_at: nowIso,
          ...(targetEmployeeId ? { employees: [{ id: targetEmployeeId }] } : {})
        };
        ctx.setApplicants?.([...applicants]);
      }
    }
  }

  const historyEntry = {
    ...sync.historyEntry,
    employeeId: targetEmployeeId,
    createdEmployeeId
  };

  if (isDemoMode || !supabase || ctx.getContractTablesMissing()) {
    ctx.setContractHistory([historyEntry, ...ctx.getContractHistory()]);
    await saveContractHistoryFallbackData(ctx);
  } else {
    const { data: hData, error: hErr } = await supabase.from('contract_history').insert({
      request_id: null,
      employee_id: targetEmployeeId,
      created_employee_id: createdEmployeeId,
      applicant_id: historyEntry.applicantId || null,
      interview_id: historyEntry.interviewId || null,
      full_name: historyEntry.fullName,
      employee_nik: historyEntry.employeeNik,
      position: historyEntry.position,
      contract_number: historyEntry.contractNumber,
      doc_sequence: historyEntry.docSequence,
      contract_start_date: historyEntry.contractStartDate || null,
      contract_end_date: historyEntry.contractEndDate || null,
      salary: historyEntry.salary || 0,
      status: 'applied',
      previous_snapshot: historyEntry.previousSnapshot || {},
      applied_by: ctx.currentUserId || null,
      applied_by_name: historyEntry.appliedBy
    }).select('*').single();

    if (hErr && ctx.isMissingSchemaError(hErr)) {
      ctx.setContractTablesMissing(true);
      ctx.setContractHistory([historyEntry, ...ctx.getContractHistory()]);
      await saveContractHistoryFallbackData(ctx);
    } else if (hErr) {
      throw hErr;
    } else if (hData) {
      historyEntry.id = hData.id;
      ctx.setContractHistory([mapDbHistoryToLocal(hData), ...ctx.getContractHistory()]);
    }
  }

  printedContractsMap.set(queueKey, { ...printed, syncedAt: nowIso });
  ctx.savePrintedContractsMap();
  await persistPkwtTypeRefsData(ctx, {
    interviewId: sync.interviewPatch?.id || rec.interviewId,
    employeeId: targetEmployeeId,
    applicantId: sync.applicantId,
    employeeNik: sync.employeePayload?.employee_no
  }, sync.pkwtType).catch(() => {});
  ctx.bumpDataRevision?.();
  void ctx.syncWorkspaceSliceCache?.(['employees', 'interviews', 'applicants', 'meta']);
  ctx.logWorkspaceActivity({
    module: 'pkwt',
    action: 'apply_contract',
    status: 'success',
    target_type: 'contract',
    target_id: String(historyEntry.contractNumber || historyEntry.employeeNik || ''),
    summary: `Apply kontrak PKWT ${historyEntry.contractNumber || ''} untuk ${historyEntry.fullName || ''} (${historyEntry.employeeNik || ''})`.trim(),
    details: { position: historyEntry.position, start: historyEntry.contractStartDate, end: historyEntry.contractEndDate }
  });
  return historyEntry;
}

export async function cancelAppliedContractData(ctx, historyId) {
  const profile = ctx.getCurrentAdminProfile();
  if (!isRootAdminAccount(profile)) {
    throw new Error('Only Administrator / Root Admin can cancel applied contracts.');
  }
  const contractHistory = ctx.getContractHistory();
  const entry = contractHistory.find(h => h.id === historyId);
  if (!entry) throw new Error('Contract history record not found.');

  const employees = ctx.getEmployees();
  const interviews = ctx.getInterviews();
  const rollback = applyContractCancellationRollback(entry, { employees, interviews });
  const nowIso = new Date().toISOString();
  const { isDemoMode, supabase } = ctx;

  if (isDemoMode || !supabase) {
    let nextEmployees = rollback.updatedEmployees;
    if (rollback.createdEmployeeToDelete) {
      nextEmployees = nextEmployees.filter(e => e.id !== rollback.createdEmployeeToDelete);
    }
    ctx.setEmployees(nextEmployees);
    ctx.setInterviews(rollback.updatedInterviews);
  } else {
    if (rollback.createdEmployeeToDelete) {
      const { error } = await supabase.from('employees').delete().eq('id', rollback.createdEmployeeToDelete);
      if (error) throw error;
    } else if (rollback.employeeId && rollback.employeeRestore) {
      const { error } = await supabase.from('employees')
        .update({ ...rollback.employeeRestore, updated_at: nowIso })
        .eq('id', rollback.employeeId);
      if (error) throw error;
    }
    if (rollback.interviewId && rollback.interviewRestore) {
      const { error } = await supabase.from('candidate_interviews')
        .update({ ...rollback.interviewRestore, updated_at: nowIso })
        .eq('id', rollback.interviewId);
      if (error) throw error;
    }
    let finalEmployees = rollback.updatedEmployees;
    if (rollback.createdEmployeeToDelete) {
      finalEmployees = finalEmployees.filter(e => e.id !== rollback.createdEmployeeToDelete);
    }
    ctx.setEmployees(finalEmployees);
    ctx.setInterviews(rollback.updatedInterviews);
  }

  entry.status = 'cancelled';
  entry.cancelledBy = profile?.displayName || 'Administrator';
  entry.cancelledAt = nowIso;

  if (isDemoMode || !supabase || ctx.getContractTablesMissing()) {
    await saveContractHistoryFallbackData(ctx);
  } else {
    const { error } = await supabase.from('contract_history').update({
      status: 'cancelled',
      cancelled_by: ctx.currentUserId || null,
      cancelled_by_name: entry.cancelledBy,
      cancelled_at: nowIso
    }).eq('id', entry.id);
    if (error) throw error;
  }
  ctx.bumpDataRevision?.();
  void ctx.syncWorkspaceSliceCache?.(['employees', 'interviews', 'applicants', 'meta']);
  const contractWorkflowMap = ctx.getContractWorkflowMap();
  if (contractWorkflowMap.size) {
    for (const wf of contractWorkflowMap.values()) {
      if (wf.historyId === entry.id && wf.workflowStatus === 'posted') {
        wf.workflowStatus = 'drafted';
        wf.historyId = null;
        if (!isDemoMode && supabase) {
          await supabase.from('contract_workflow_records').update({ workflow_status: 'drafted', history_id: null }).eq('queue_key', wf.queueKey);
        }
      }
    }
  }
  ctx.logWorkspaceActivity({
    module: 'pkwt',
    action: 'cancel_contract',
    status: 'success',
    target_type: 'contract',
    target_id: String(entry.contractNumber || entry.employeeNik || entry.id),
    summary: `Batalkan kontrak PKWT ${entry.contractNumber || ''} (${entry.fullName || ''})`.trim()
  });
}

export async function openPkwtForRecordData(ctx, record, existingWorkflow = null) {
  if (!ctx.getContractWorkspaceLoaded()) await loadContractWorkspaceData(ctx, false);
  const qKey = record?.queueKey || (record?.employeeId ? `exp:${record.employeeId}` : record?.interviewId ? `intv:${record.interviewId}` : '');
  const workflowMap = ctx.getContractWorkflowMap();
  const wf = existingWorkflow || (qKey ? workflowMap.get(qKey) : null) || null;
  if (wf?.workflowStatus === 'posted') {
    ctx.say('PKWT sudah berstatus Posted. Unpost oleh Root Admin terlebih dahulu.');
    return;
  }
  const contractSettings = ctx.getContractSettings();
  const nextDocSequence = computeNextPostedDocSequence({
    workflowRecords: workflowMap,
    contractHistory: ctx.getContractHistory(),
    lastDocSequence: contractSettings?.lastDocSequence || 0
  });
  const saveDraftAndRefresh = async ({ record: rec, config, payload, printed }) => {
    const profile = ctx.getCurrentAdminProfile();
    const saved = await persistContractDraft({
      isDemoMode: ctx.isDemoMode,
      supabase: ctx.supabase,
      workflowMap,
      record: rec,
      config,
      payload,
      printed,
      actorName: profile?.displayName || 'HR Admin'
    });
    ctx.getPrintedContractsMap().set(saved.queueKey, {
      queueKey: saved.queueKey,
      record: { ...rec, pkwtType: config.pkwtType },
      config,
      payload,
      printedAt: printed ? new Date().toISOString() : null
    });
    ctx.savePrintedContractsMap();
    await persistPkwtTypeRefsData(ctx, {
      interviewId: rec.interviewId,
      employeeId: rec.employeeId,
      applicantId: rec.applicantId,
      employeeNik: config.employeeNik || rec.employeeNik
    }, config.pkwtType).catch(() => {});
    ctx.say(printed ? `PKWT ${saved.contractNumber} dicetak & disimpan sebagai Drafted.` : `Draft PKWT ${saved.contractNumber} disimpan.`);
    if (ctx.getActiveView() === 'contracts') await renderContractsEntry(ctx);
  };
  try {
    const modalMod = await ctx.loadContractModalModule();
    let settings = ctx.getContractSettings();
    if (!settings?.templateOverrides) {
      settings = { ...DEFAULT_CONTRACT_SETTINGS, ...settings, templateOverrides: modalMod.readSavedContractTemplateOverrides() };
      ctx.setContractSettings(settings);
    }
    const wfSeqDigits = wf?.workflowStatus === 'drafted' && !wf.draftConfig
      ? String(wf.docSequence || '').replace(/[^\d]/g, '')
      : '';
    const effectiveNextDocSeq = wfSeqDigits ? wfSeqDigits.padStart(3, '0') : nextDocSequence;
    await modalMod.openPkwtConfigModal({
      record,
      contractSettings: settings,
      nextDocSequence: effectiveNextDocSeq,
      initialConfig: wf?.draftConfig || null,
      onSaveDraft: args => saveDraftAndRefresh({ ...args, printed: false }),
      onAfterPrint: args => saveDraftAndRefresh({ ...args, printed: true })
    });
  } catch (err) {
    ctx.say(formatAppError(err, 'Unable to open PKWT configuration.'));
  }
}

export async function renderContractsEntry(ctx, forceRefresh = false) {
  const loadedSlices = ctx.getLoadedSlices();
  if (!ctx.isDemoMode && ctx.supabase && (!loadedSlices.has('employees') || !loadedSlices.has('interviews'))) {
    const missing = ['employees', 'interviews', 'applicants'].filter(s => !loadedSlices.has(s));
    if (missing.length) await ctx.refreshWorkspaceSlices(missing);
  }
  await loadContractWorkspaceData(ctx, Boolean(forceRefresh));
  const profile = ctx.getCurrentAdminProfile();
  const rootAdmin = isRootAdminAccount(profile);
  const contractWorkflowMap = ctx.getContractWorkflowMap();
  await renderContractsViewModule(ctx.content, {
    header: ctx.header,
    emptyRow: ctx.emptyRow,
    debounce: ctx.debounce,
    say: ctx.say,
    isRootAdmin: rootAdmin,
    getEmployees: ctx.getEmployees,
    getInterviews: ctx.getInterviews,
    getApplicants: ctx.getApplicants,
    getContractPkwtTypes: ctx.getContractPkwtTypes,
    getContractWorkflowMap: () => contractWorkflowMap,
    getContractHistory: ctx.getContractHistory,
    getActiveUmkThreshold: ctx.getActiveUmkThreshold,
    openPkwtForRecord: (rec, wf) => openPkwtForRecordData(ctx, rec, wf),
    postContractWorkflowRecord: async queueKey => {
      const { saved } = await postContractWorkflow({
        isDemoMode: ctx.isDemoMode,
        supabase: ctx.supabase,
        workflowMap: contractWorkflowMap,
        queueKey,
        actorName: profile?.displayName || 'HR Admin',
        syncToDirectory: (qKey, draftOverride) => syncPrintedContractToDirectoryData(ctx, qKey, draftOverride)
      });
      const seqNum = Number(String(saved.docSequence || '').replace(/\D/g, '')) || 0;
      if (seqNum > (Number(ctx.getContractSettings().lastDocSequence) || 0)) {
        await saveContractSettingsData(ctx, { lastDocSequence: seqNum }).catch(() => {});
      }
    },
    unpostContractWorkflowRecord: async queueKey => {
      await unpostContractWorkflow({
        isDemoMode: ctx.isDemoMode,
        supabase: ctx.supabase,
        workflowMap: contractWorkflowMap,
        queueKey,
        isRootAdmin: rootAdmin,
        actorName: profile?.displayName || 'Administrator',
        cancelHistoryIfApplied: async hId => {
          const hit = ctx.getContractHistory().find(h => h.id === hId && h.status === 'applied');
          if (hit) await cancelAppliedContractData(ctx, hId);
        }
      });
    },
    saveContractDocTracking: async (queueKey, docStatus) => {
      await updateContractDocTracking({
        isDemoMode: ctx.isDemoMode,
        supabase: ctx.supabase,
        workflowMap: contractWorkflowMap,
        queueKey,
        docStatus
      });
    },
    loadAdminModalsModule: ctx.loadAdminModalsModule,
    loadContractModalModule: ctx.loadContractModalModule,
    onRefresh: () => ctx.loadView('contracts', true),
    onRerender: () => renderContractsEntry(ctx)
  });
}
