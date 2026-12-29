import { TEMPLATE_URL, DEFAULT_MASTER_REVISION } from '../../core/config.js?v=20261124-hrga-workspace-22';
import { $, $$, esc, idDate, formatAppError, savePortalSettingsBatch, renderChunkedRows, getVisibleTableRowCheckboxes, isDataTableRowVisible } from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  deriveCandidateProgress,
  collectAvailableMonthKeys,
  filterRecordsByMonthPeriod,
  paginateRows,
  getLocalCurrentMonthKey
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';

let printTemplates = [];
let printPeriodMonth = getLocalCurrentMonthKey();
let defaultMasterSyncPromise = null;
let pendingPrintRecord = null;
let pendingPrintSourceButton = null;
let pendingBulkPrintRecords = null;
const selectedPrintIds = new Set();

export function hasSelectedPrintIds() {
  return selectedPrintIds.size > 0;
}

export function resetPrintState() {
  printTemplates = [];
  defaultMasterSyncPromise = null;
  pendingPrintRecord = null;
  pendingPrintSourceButton = null;
  pendingBulkPrintRecords = null;
  selectedPrintIds.clear();
  document.getElementById('bulk-zip-ready-toast')?.remove();
}

function formatZipByteSize(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function showBulkZipReadyToast(res) {
  document.getElementById('admin-toast')?.classList.add('hidden');
  document.getElementById('bulk-zip-ready-toast')?.remove();
  if (!res?.downloadUrl) return;
  const headerLink = document.getElementById('bulk-zip-download-link');
  const sizeLabel = res.sizeBytes ? ` · ${formatZipByteSize(res.sizeBytes)}` : '';
  if (headerLink) {
    headerLink.href = res.downloadUrl;
    headerLink.download = res.zipFileName || 'applicant-print.zip';
    headerLink.textContent = `Unduh ${res.zipFileName} ↓`;
    headerLink.classList.remove('hidden');
  }
  const toast = document.createElement('div');
  toast.id = 'bulk-zip-ready-toast';
  toast.className = 'admin-toast admin-toast-action';
  const failNote = res.failed?.length ? ` (${res.failed.length} gagal)` : '';
  toast.innerHTML = `<span><b>${esc(res.zipFileName)}</b> (${res.count} PDF${esc(sizeLabel)}${esc(failNote)})</span>` +
    `<a class="toast-download-btn" href="${esc(res.downloadUrl)}" download="${esc(res.zipFileName)}" rel="noopener">Download ZIP ↓</a>` +
    `<button type="button" class="toast-close-btn" aria-label="Tutup">×</button>`;
  toast.querySelector('.toast-close-btn')?.addEventListener('click', () => toast.remove());
  document.body.append(toast);
}

function printRowHtml(ctx, applicant, idx, selected = false) {
  const applicants = ctx.getApplicants();
  const progress = deriveCandidateProgress(
    applicant,
    ctx.getInterviewsForApplicant(applicant.id, applicant),
    ctx.getEmployeeForApplicant(applicant),
    null,
    { applicants, indexes: idx }
  );
  return `<tr><td class="print-col-check"><input type="checkbox" data-print-check="${esc(applicant.id)}"${selected ? ' checked' : ''} aria-label="Pilih ${esc(applicant.full_name)}"></td>
    <td><b>${esc(applicant.full_name)}</b><small class="table-subline">${esc(applicant.nik)}${ctx.candidateBrandBadgeHtml(applicant)}</small></td>
    <td>${esc(applicant.position || '—')}</td>
    <td><span class="status-pill ${progress.tone}">${esc(progress.label)}</span></td>
    <td><button class="icon-btn print-doc-btn-lit ${esc(progress.tone || 'blue')}" data-print="${esc(applicant.id)}">Print Application · CV · DISC</button></td></tr>`;
}

function versionedTemplateUrl() {
  const sep = TEMPLATE_URL.includes('?') ? '&' : '?';
  return `${TEMPLATE_URL}${sep}v=${encodeURIComponent(DEFAULT_MASTER_REVISION)}`;
}

function sanitizeAndValidateTemplate(html, baselineHtml) {
  const parser = new DOMParser();
  const candidateDoc = parser.parseFromString(html, 'text/html');
  const baselineDoc = parser.parseFromString(baselineHtml, 'text/html');
  const form = candidateDoc.querySelector('#applicationForm');
  if (!form) throw new Error('Master HTML must contain a form element with id="applicationForm".');
  const baselineNames = new Set([...baselineDoc.querySelectorAll('#applicationForm [name]')].map(el => el.getAttribute('name')).filter(Boolean));
  const newNames = new Set([...form.querySelectorAll('[name]')].map(el => el.getAttribute('name')).filter(Boolean));
  const missing = [...baselineNames].filter(name => !newNames.has(name));
  if (missing.length) {
    throw new Error(`Uploaded master removes ${missing.length} required field(s). All name attributes must be preserved.`);
  }
  candidateDoc.querySelectorAll('script,iframe,object,embed,base,meta[http-equiv=refresh]').forEach(el => el.remove());
  candidateDoc.querySelectorAll('*').forEach(el => {
    [...el.attributes].forEach(attr => {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      if (['href', 'src', 'action', 'formaction'].includes(attr.name.toLowerCase()) && /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
    });
  });
  candidateDoc.querySelectorAll('form').forEach(el => el.removeAttribute('action'));
  return {
    html: '<!doctype html>\n' + candidateDoc.documentElement.outerHTML,
    schemaVersion: candidateDoc.querySelector('meta[name="form-schema-version"]')?.content || 'custom'
  };
}

async function markDefaultMasterSynced(ctx) {
  if (!ctx.supabase || !ctx.currentUserId) return;
  try {
    await savePortalSettingsBatch(ctx.supabase, {
      key: 'default_master_revision',
      value: DEFAULT_MASTER_REVISION
    });
  } catch {}
}

async function storeAndActivateTemplate(ctx, html, filename) {
  const baselineResponse = await fetch(versionedTemplateUrl(), { cache: 'no-store' });
  if (!baselineResponse.ok) throw new Error('Unable to load default master for field validation.');
  const validated = sanitizeAndValidateTemplate(html, await baselineResponse.text());
  const { data, error } = await ctx.supabase.from('print_templates').insert({
    source_filename: filename,
    schema_version: validated.schemaVersion,
    html_content: validated.html,
    is_active: false,
    uploaded_by: ctx.currentUserId
  }).select('id').single();
  if (error) throw error;
  const { error: activateError } = await ctx.supabase.rpc('activate_print_template', { p_template_id: data.id });
  if (activateError) throw activateError;
}

async function syncDefaultPrintMaster(ctx) {
  if (!ctx.supabase || !ctx.currentUserId) return;
  if (defaultMasterSyncPromise) return defaultMasterSyncPromise;
  defaultMasterSyncPromise = (async () => {
    const { data: setting, error: settingError } = await ctx.supabase
      .from('portal_settings').select('value').eq('key', 'default_master_revision').maybeSingle();
    if (settingError || setting?.value === DEFAULT_MASTER_REVISION) return;
    const response = await fetch(versionedTemplateUrl(), { cache: 'no-store' });
    if (!response.ok) return;
    await storeAndActivateTemplate(ctx, await response.text(), 'Master bawaan repository');
    await markDefaultMasterSynced(ctx);
  })().catch(() => { defaultMasterSyncPromise = null; });
  return defaultMasterSyncPromise;
}

export async function loadPrintTemplates(ctx) {
  if (ctx.isDemoMode || !ctx.supabase) {
    printTemplates = [];
    return null;
  }
  await syncDefaultPrintMaster(ctx).catch(error => {
    console.warn('Automatic default template sync skipped:', error);
  });
  const { data, error } = await ctx.supabase.from('print_templates')
    .select('id,source_filename,schema_version,is_active,created_at')
    .order('created_at', { ascending: false }).limit(30);
  if (error) { printTemplates = []; return error; }
  printTemplates = data || [];
  return null;
}

export function templateManagerHtml(migrationError = null) {
  const active = printTemplates.find(t => t.is_active);
  const currentName = active?.source_filename || 'Built-in repository master';
  const isRepoDefault = !active || active.source_filename === 'Master bawaan repository' || active.source_filename === 'Built-in repository master';
  const currentMeta = isRepoDefault
    ? 'Default Mitra & ReHolz print masters ready'
    : `Updated ${idDate(active.created_at)}`;
  const history = printTemplates.length ? printTemplates.map(template => `<tr>
    <td><b>${esc(template.source_filename)}</b><small class="table-subline">${esc(template.schema_version || '—')}</small></td>
    <td data-sort-value="${esc(template.created_at || '')}">${idDate(template.created_at)}</td>
    <td>${template.is_active ? '<span class="status-pill green">Active</span>' : '<span class="status-pill gray">Archived</span>'}</td>
    <td>${template.is_active ? '' : `<button class="icon-btn" data-template-activate="${esc(template.id)}">Activate</button>`}</td>
  </tr>`).join('') : '';
  const controls = migrationError
    ? `<div class="form-error template-error">Template version history is unavailable.</div>`
    : `<div class="template-current"><div><small>ACTIVE MASTER</small><b>${esc(currentName)}</b><span>${esc(currentMeta)}</span></div>
        <button class="btn btn-secondary" id="restore-template">Restore Default Master</button></div>
      <form id="template-upload-form" class="template-upload">
        <div class="template-upload-copy"><b>Upload custom master</b><span>Upload HTML file. Existing form field <code>name</code> attributes must remain intact.</span></div>
        <input id="template-file" class="input" type="file" accept=".html,text/html" required>
        <button class="btn btn-primary" type="submit">Save &amp; Activate</button>
      </form>
      <div class="template-history"><div class="template-history-title">Saved template history</div><div class="table-wrap"><table class="data-table"><thead><tr><th>MASTER FILE</th><th>DATE</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>${history || '<tr><td colspan="4" class="empty-row">No custom template versions yet.</td></tr>'}</tbody></table></div></div>`;
  return `<section class="panel template-manager">
    <div class="panel-head"><div><h3>Application Master HTML</h3></div><span class="status-pill ${active ? 'green' : 'blue'}">${isRepoDefault ? 'Built-in Master · Active' : 'Saved Version'}</span></div>
    <div class="template-manager-body">${controls}</div>
  </section>`;
}

export function bindTemplateManager(ctx, migrationMissing, onUpdated = null) {
  if (migrationMissing) return;
  const refreshTemplatesView = async () => {
    if (typeof onUpdated === 'function') {
      await onUpdated();
    } else {
      ctx.setRecruitActiveTab('form-fields');
      await ctx.loadView('recruitmentSettings', true);
    }
  };
  $('#template-upload-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (ctx.isDemoMode || !ctx.supabase) {
      ctx.say('Demo mode active: upload/activation of custom Master HTML applies in connected Supabase mode.');
      return;
    }
    const file = $('#template-file').files?.[0];
    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (!file) return;
    button.disabled = true;
    button.textContent = 'Validating…';
    try {
      await storeAndActivateTemplate(ctx, await file.text(), file.name);
      await markDefaultMasterSynced(ctx);
      const { invalidateMasterHtmlCache } = await ctx.loadPrintModule();
      await invalidateMasterHtmlCache();
      ctx.say('New Master HTML activated.');
      await refreshTemplatesView();
    } catch (error) { ctx.say(formatAppError(error, 'Failed to save Master HTML.')); }
    finally { button.disabled = false; button.textContent = 'Save & Activate'; }
  });
  $('#restore-template')?.addEventListener('click', async () => {
    if (ctx.isDemoMode || !ctx.supabase) {
      ctx.say('Built-in repository master is already active in Demo mode.');
      return;
    }
    const button = $('#restore-template');
    button.disabled = true;
    button.textContent = 'Restoring…';
    try {
      const response = await fetch(versionedTemplateUrl(), { cache: 'no-store' });
      if (!response.ok) throw new Error('Default master file not found.');
      await storeAndActivateTemplate(ctx, await response.text(), 'Master bawaan repository');
      await markDefaultMasterSynced(ctx);
      const { invalidateMasterHtmlCache } = await ctx.loadPrintModule();
      await invalidateMasterHtmlCache();
      ctx.say('Default master restored and activated.');
      await refreshTemplatesView();
    } catch (error) { ctx.say(formatAppError(error, 'Failed to restore default master.')); }
    finally { button.disabled = false; button.textContent = 'Restore Default Master'; }
  });
  $$('[data-template-activate]').forEach(button => button.addEventListener('click', async () => {
    if (ctx.isDemoMode || !ctx.supabase) return;
    button.disabled = true;
    try {
      const { error } = await ctx.supabase.rpc('activate_print_template', { p_template_id: button.dataset.templateActivate });
      if (error) throw error;
      await markDefaultMasterSynced(ctx);
      const { invalidateMasterHtmlCache } = await ctx.loadPrintModule();
      await invalidateMasterHtmlCache();
      ctx.say('Selected master version activated.');
      await refreshTemplatesView();
    } catch (error) { ctx.say(formatAppError(error, 'Failed to activate template version.')); button.disabled = false; }
  }));
}

function ensurePrintBrandModal(ctx) {
  let modal = $('#print-brand-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'print-brand-modal';
  modal.className = 'modal-backdrop hidden';
  modal.innerHTML = `<section class="print-brand-modal-card" role="dialog" aria-modal="true" aria-labelledby="print-brand-modal-title">
    <div class="employee-modal-head">
      <div><small>DOCUMENT PRINT EDITION</small><h2 id="print-brand-modal-title">Select company template for printing</h2></div>
      <button type="button" class="modal-close" id="print-brand-close" aria-label="Close">×</button>
    </div>
    <div class="print-brand-candidate" id="print-brand-candidate"></div>
    <div class="print-brand-grid" id="print-brand-grid">
      <button type="button" class="print-brand-option hidden" data-print-brand="auto">
        <div class="print-brand-option-banner"><span class="print-brand-auto-label">AUTO BRAND</span><span class="print-brand-option-tag">Mitra / ReHolz</span></div>
        <div class="print-brand-option-body"><b>Sesuai Brand Kandidat</b><small>Otomatis memilih template Mitra atau ReHolz untuk tiap kandidat.</small><span class="print-brand-cta">Download ZIP ↓</span></div>
      </button>
      <button type="button" class="print-brand-option" data-print-brand="mitra">
        <div class="print-brand-option-banner"><img src="./assets/img/logo-mitra.png" alt="PT. Mitra Binamandiri Makmur"><span class="print-brand-option-tag">Executive Navy</span></div>
        <div class="print-brand-option-body"><b>PT. Mitra Binamandiri Makmur</b><small>Official Mitra application form, attached CV, and D.I.S.C. Assessment Report.</small><span class="print-brand-cta">Print Mitra Edition ↗</span></div>
      </button>
      <button type="button" class="print-brand-option" data-print-brand="reholz">
        <div class="print-brand-option-banner"><img src="./assets/img/logo-reholz-light.png" alt="ReHolz · PT Radin Mitra Lestari"><span class="print-brand-option-tag">Forest &amp; Amber</span></div>
        <div class="print-brand-option-body"><b>PT Radin Mitra Lestari (ReHolz)</b><small>Official ReHolz application form, attached CV, and D.I.S.C. Assessment Report.</small><span class="print-brand-cta">Print ReHolz Edition ↗</span></div>
      </button>
    </div>
  </section>`;
  document.body.append(modal);
  const close = () => {
    modal.classList.add('hidden');
    pendingPrintRecord = null;
    pendingBulkPrintRecords = null;
    pendingPrintSourceButton = null;
  };
  $('#print-brand-close', modal).addEventListener('click', close);
  ctx.bindSafeModalClose(modal, close, { closeOnBackdrop: true });
  $$('[data-print-brand]', modal).forEach(optionBtn => {
    optionBtn.addEventListener('click', () => {
      const bulkRecords = pendingBulkPrintRecords;
      const record = pendingPrintRecord;
      const sourceBtn = pendingPrintSourceButton;
      const chosen = optionBtn.dataset.printBrand;
      if (!bulkRecords && !record) return;
      modal.classList.add('hidden');
      pendingPrintRecord = null;
      pendingBulkPrintRecords = null;
      pendingPrintSourceButton = null;
      const originalText = sourceBtn?.textContent || '';
      if (sourceBtn) { sourceBtn.disabled = true; sourceBtn.textContent = 'Preparing…'; }
      if (bulkRecords) {
        ctx.loadPrintModule()
          .then(({ exportBulkApplicationsZip }) => exportBulkApplicationsZip(bulkRecords, {
            brandMode: chosen === 'reholz' || chosen === 'mitra' ? chosen : 'auto',
            resolveBrand: ctx.resolveCandidateBrandKey,
            hydrateRecord: async rec => {
              const h = await ctx.hydrateSingleApplicantDetail(rec.id, { requireAnswers: true, requireFullForm: true }).catch(() => null);
              const merged = h || rec;
              const sharedDisc = ctx.getDiscForApplicant(merged);
              return sharedDisc ? { ...merged, disc_submissions: [sharedDisc] } : merged;
            },
            onProgress: ({ index, total, phase }) => {
              if (!sourceBtn) return;
              sourceBtn.textContent = phase === 'zip' ? 'Membuat ZIP…' : `PDF ${index}/${total}…`;
            }
          }))
          .then(res => {
            showBulkZipReadyToast(res);
          })
          .catch(error => ctx.say(formatAppError(error, 'Gagal membuat file ZIP PDF lamaran.')))
          .finally(() => { if (sourceBtn) { sourceBtn.disabled = false; sourceBtn.textContent = originalText; } });
        return;
      }
      const brand = chosen === 'reholz' ? 'reholz' : 'mitra';
      ctx.loadPrintModule()
        .then(({ printApplication }) => printApplication(record, { brand }))
        .catch(error => ctx.say(formatAppError(error, 'Unable to prepare document.')))
        .finally(() => { if (sourceBtn) { sourceBtn.disabled = false; sourceBtn.textContent = originalText; } });
    });
  });
  return modal;
}

export function openPrintBrandModal(ctx, record, sourceButton = null) {
  const modal = ensurePrintBrandModal(ctx);
  pendingBulkPrintRecords = null;
  pendingPrintRecord = record;
  pendingPrintSourceButton = sourceButton;
  const detectedBrand = ctx.resolveCandidateBrandKey(record);
  const candidateEl = $('#print-brand-candidate', modal);
  if (candidateEl) {
    candidateEl.innerHTML = `<div><b>${esc(record.full_name || '—')}${ctx.candidateBrandBadgeHtml(record)}</b><span>${esc(record.position || 'Position unspecified')}</span></div><span class="print-brand-nik">${esc(record.nik || '—')}</span>`;
  }
  $('#print-brand-grid', modal)?.classList.remove('is-bulk-mode');
  $('[data-print-brand="auto"]', modal)?.classList.add('hidden');
  const mCta = $('[data-print-brand="mitra"] .print-brand-cta', modal);
  const rCta = $('[data-print-brand="reholz"] .print-brand-cta', modal);
  if (mCta) mCta.textContent = 'Print Mitra Edition ↗';
  if (rCta) rCta.textContent = 'Print ReHolz Edition ↗';
  $$('[data-print-brand]', modal).forEach(btn => {
    btn.classList.toggle('is-active-brand', btn.dataset.printBrand === detectedBrand);
  });
  modal.classList.remove('hidden');
  $(`[data-print-brand="${detectedBrand}"]`, modal)?.focus();
}

export function openBulkPrintBrandModal(ctx, records, sourceButton = null) {
  const modal = ensurePrintBrandModal(ctx);
  pendingPrintRecord = null;
  pendingBulkPrintRecords = records;
  pendingPrintSourceButton = sourceButton;
  const candidateEl = $('#print-brand-candidate', modal);
  if (candidateEl) {
    candidateEl.innerHTML = `<div><b>${records.length} kandidat terpilih</b><span>ZIP berisi PDF terpisah dengan nama &quot;Nama - Bagian.pdf&quot;</span></div><span class="print-brand-nik">${esc(idDate(new Date()))}</span>`;
  }
  $('#print-brand-grid', modal)?.classList.add('is-bulk-mode');
  $('[data-print-brand="auto"]', modal)?.classList.remove('hidden');
  const mCta = $('[data-print-brand="mitra"] .print-brand-cta', modal);
  const rCta = $('[data-print-brand="reholz"] .print-brand-cta', modal);
  if (mCta) mCta.textContent = 'Download ZIP (Mitra) ↓';
  if (rCta) rCta.textContent = 'Download ZIP (ReHolz) ↓';
  $$('[data-print-brand]', modal).forEach(btn => {
    btn.classList.toggle('is-active-brand', btn.dataset.printBrand === 'auto');
  });
  modal.classList.remove('hidden');
  $('[data-print-brand="auto"]', modal)?.focus();
}

export async function triggerPrintForApplicantId(ctx, targetId, button = null) {
  let record = ctx.getApplicants().find(a => a.id === targetId);
  if (!record) return;
  const prevText = button?.textContent || '';
  if (button) {
    button.disabled = true;
    button.textContent = 'Loading…';
  }
  try {
    const hydrated = await ctx.hydrateSingleApplicantDetail(targetId, { requireAnswers: true, requireFullForm: true });
    if (hydrated) record = hydrated;
  } catch {} finally {
    if (button) {
      button.disabled = false;
      button.textContent = prevText;
    }
  }
  const sharedDisc = ctx.getDiscForApplicant(record);
  const printRecord = sharedDisc ? { ...record, disc_submissions: [sharedDisc] } : record;
  openPrintBrandModal(ctx, printRecord, button);
}

export function bindPrintRows(ctx) {
  const tbody = $('#candidate-rows');
  if (!tbody || tbody.dataset.printBound === '1') return;
  tbody.dataset.printBound = '1';
  tbody.addEventListener('click', event => {
    const button = event.target.closest('[data-print]');
    if (!button) return;
    void triggerPrintForApplicantId(ctx, button.dataset.print, button);
  });
}

export function renderPrintView(ctx) {
  const applicants = ctx.getApplicants();
  const validApplicantIds = new Set(applicants.map(a => String(a.id)));
  for (const existingId of [...selectedPrintIds]) {
    if (!validApplicantIds.has(String(existingId))) {
      selectedPrintIds.delete(existingId);
    }
  }
  const idx = ctx.getWorkspaceIndexes();
  const availableMonths = collectAvailableMonthKeys(applicants.map(a => a.created_at));
  const periodApplicants = filterRecordsByMonthPeriod(applicants, printPeriodMonth, a => a.created_at);
  const indexedPrint = periodApplicants.map(a => ({ applicant: a, _search: null }));
  const getPrintSearch = item => {
    if (item._search === null) {
      const a = item.applicant;
      item._search = `${a.full_name} ${a.nik} ${a.position} ${ctx.resolveCandidateBrandKey(a)}`.toLowerCase();
    }
    return item._search;
  };

  const monthFilterHtml = ctx.buildMonthPeriodSelectHtml('print-month-filter', printPeriodMonth, availableMonths, 'Periode Application Print');
  ctx.content.innerHTML = ctx.header('Application Print', '', '<div class="print-head-actions"><a class="btn btn-secondary hidden" id="bulk-zip-download-link" download rel="noopener"></a><button class="btn btn-primary hidden" id="bulk-print-zip">Print ZIP (0)</button><button class="btn btn-secondary" id="refresh-print">Refresh &#8635;</button></div>') + `
    <section class="panel table-panel">${ctx.tableToolbar('Search candidates…', 'Application Print', monthFilterHtml)}<div class="table-wrap"><table class="data-table">
      <thead><tr><th class="print-col-check"><input type="checkbox" id="print-select-all" aria-label="Pilih semua kandidat"></th><th>APPLICANT</th><th>POSITION</th><th>STAGE</th><th>DOCUMENTS</th></tr></thead>
      <tbody id="candidate-rows"></tbody>
    </table></div><div id="print-pager"></div></section>`;

  let currentFiltered = periodApplicants;
  let currentVisible = periodApplicants;

  const syncBulkUi = () => {
    const bulkBtn = $('#bulk-print-zip');
    if (bulkBtn) {
      bulkBtn.classList.toggle('hidden', selectedPrintIds.size === 0);
      if (!bulkBtn.disabled) bulkBtn.textContent = `Print ZIP (${selectedPrintIds.size})`;
    }
    const selAll = $('#print-select-all');
    if (selAll) {
      const visibleCheckboxes = getVisibleTableRowCheckboxes($('#candidate-rows'), 'input[data-print-check]', { flush: false });
      const checkedCount = visibleCheckboxes.filter(cb => {
        const sid = String(cb.dataset.printCheck || '');
        return sid && selectedPrintIds.has(sid);
      }).length;
      selAll.checked = visibleCheckboxes.length > 0 && checkedCount === visibleCheckboxes.length;
      selAll.indeterminate = checkedCount > 0 && checkedCount < visibleCheckboxes.length;
    }
  };

  $('#refresh-print')?.addEventListener('click', () => {
    selectedPrintIds.clear();
    ctx.loadView('print', true);
  });
  $('#print-month-filter')?.addEventListener('change', e => {
    printPeriodMonth = e.target.value || 'all';
    selectedPrintIds.clear();
    renderPrintView(ctx);
  });
  $('#print-select-all')?.addEventListener('change', e => {
    const on = Boolean(e.target.checked);
    const tbody = $('#candidate-rows');
    const visibleCheckboxes = getVisibleTableRowCheckboxes(tbody, 'input[data-print-check]', { flush: true });
    visibleCheckboxes.forEach(cb => {
      const sid = String(cb.dataset.printCheck || '');
      if (sid) {
        if (on) selectedPrintIds.add(sid); else selectedPrintIds.delete(sid);
      }
      cb.checked = on;
    });
    syncBulkUi();
  });
  $('#candidate-rows')?.closest('table')?.addEventListener('tablefilterchange', () => {
    const tbody = $('#candidate-rows');
    if (tbody) {
      for (let i = 0; i < tbody.rows.length; i += 1) {
        const tr = tbody.rows[i];
        if (isDataTableRowVisible(tr)) continue;
        const cb = tr.querySelector('input[data-print-check]');
        if (cb) {
          const sid = String(cb.dataset.printCheck || '');
          if (sid) selectedPrintIds.delete(sid);
          cb.checked = false;
        }
      }
    }
    syncBulkUi();
  });
  $('#bulk-print-zip')?.addEventListener('click', () => {
    const recs = applicants.filter(a => selectedPrintIds.has(String(a.id)));
    if (!recs.length) return;
    openBulkPrintBrandModal(ctx, recs, $('#bulk-print-zip'));
  });

  let printQuery = '';
  let printPage = 1;
  let printPageSize = 150;

  const paintPrint = () => {
    currentFiltered = printQuery
      ? indexedPrint.filter(item => getPrintSearch(item).includes(printQuery)).map(item => item.applicant)
      : periodApplicants;
    const paged = paginateRows(currentFiltered, printPage, printPageSize);
    printPage = paged.page;
    currentVisible = paged.items;
    renderChunkedRows($('#candidate-rows'), paged.items, applicant => printRowHtml(ctx, applicant, idx, selectedPrintIds.has(String(applicant.id))), {
      initialCount: 25,
      chunkSize: 35,
      emptyHtml: ctx.emptyRow(5, printPeriodMonth === 'all' ? 'No data available' : 'No application records in this period'),
      onComplete: syncBulkUi
    });
    const tbody = $('#candidate-rows');
    if (tbody && tbody.dataset.checkBound !== '1') {
      tbody.dataset.checkBound = '1';
      tbody.addEventListener('click', event => {
        if (event.target.closest('input[data-print-check], [data-print], button, a')) return;
        const cell = event.target.closest('td.print-col-check');
        if (!cell) return;
        const cb = cell.querySelector('input[data-print-check]');
        if (!cb) return;
        cb.checked = !cb.checked;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      });
      tbody.addEventListener('change', event => {
        const cb = event.target.closest('[data-print-check]');
        if (!cb) return;
        const id = String(cb.dataset.printCheck || '');
        if (!id) return;
        if (cb.checked) selectedPrintIds.add(id); else selectedPrintIds.delete(id);
        syncBulkUi();
      });
    }
    bindPrintRows(ctx);
    syncBulkUi();
    ctx.renderPaginationFooter($('#print-pager'), paged, (nextPage, nextSize) => {
      printPage = nextPage;
      printPageSize = nextSize;
      paintPrint();
    });
  };

  paintPrint();
  ctx.bindSearch('#table-search', query => {
    printQuery = query;
    printPage = 1;
    paintPrint();
  });
}
