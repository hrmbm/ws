import {
  DISTRICTS_BY_CITY,
  DEFAULT_VACANCIES,
  DEFAULT_RECRUITMENT_SCORING_CONFIG,
  normalizeVacancyList,
  normalizeRecruitmentScoringConfig,
  calculateCandidateScore,
  isQuestionVisible,
  shuffleQuestionOptions,
  buildStage1WhatsAppUrl
} from './vacancy-logic.js?v=20261124-hrga-workspace-22';
import {
  DEFAULT_APPLY_SCHEMA,
  normalizeApplySchema
} from './form-schema.js?v=20261124-hrga-workspace-22';
import {
  safeUuidV4,
  inferStage1CvFileMetaAsync,
  inspectPdfUploadHeader,
  formatCandidateUploadError,
  uploadCandidateFileWithResilience,
  reportCandidatePortalEvent,
  flushPendingCandidatePortalLogs
} from './common.js?v=20261124-hrga-workspace-22';

const BUILD = '20261124-hrga-workspace-22';
const UPLOAD_RELAY_URL = new URL('../../api/public/candidate-upload', import.meta.url).href;
const LOG_RELAY_URL = new URL('../../api/public/candidate-log', import.meta.url).href;
const DEMO_RECRUITMENT_KEY = 'hrga_demo_recruitment_v1';
const DEMO_STAGE1_LEADS_KEY = 'hrga_demo_stage1_leads_v1';

const isDemoMode = (() => {
  try { return new URLSearchParams(location.search).get('demo') === '1'; }
  catch { return false; }
})();

const activeBrand = (() => {
  const fromBody = String(document.body?.dataset?.brand || '').trim().toLowerCase();
  if (fromBody === 'reholz') return 'reholz';
  if (document.body?.classList?.contains('brand-reholz')) return 'reholz';
  try {
    const fromQuery = new URLSearchParams(location.search).get('brand');
    if (String(fromQuery || '').trim().toLowerCase() === 'reholz') return 'reholz';
  } catch {}
  return location.pathname.toLowerCase().includes('/reholz/') ? 'reholz' : 'mitra';
})();

function applyReholzStage1BrandingIfNeeded() {
  if (activeBrand !== 'reholz') return;
  document.body.classList.add('brand-reholz');
  document.body.dataset.brand = 'reholz';
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', '#007850');
  if (!document.querySelector('link[href*="reholz-theme.css"]')) {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = new URL('../css/reholz-theme.css?v=' + BUILD, import.meta.url).href;
    document.head.appendChild(l);
  }
  const logoImg = document.querySelector('.candidate-topbar-brand img');
  if (logoImg) {
    logoImg.classList.remove('brand-logo-dark');
    logoImg.src = new URL('../img/logo-reholz-green.png', import.meta.url).href;
    logoImg.alt = 'ReHolz · PT Radin Mitra Lestari';
  }
  const brandSpan = document.querySelector('.candidate-topbar-brand span');
  if (brandSpan) brandSpan.textContent = 'PT Radin Mitra Lestari';
  document.title = 'Application Portal | ReHolz · PT Radin Mitra Lestari';
}
applyReholzStage1BrandingIfNeeded();

const $ = id => document.getElementById(id);
const form = $('applicationForm');
const steps = [...document.querySelectorAll('.step')];
let current = 0;
let configuredVacancies = normalizeVacancyList(DEFAULT_VACANCIES);
let applySchema = normalizeApplySchema(DEFAULT_APPLY_SCHEMA);
let scoringConfig = normalizeRecruitmentScoringConfig(DEFAULT_RECRUITMENT_SCORING_CONFIG);
const shuffledOptionCache = new Map();

function getDisplayOptionsForQuestion(vacancyId, q) {
  const opts = Array.isArray(q?.options) ? q.options : [];
  if (q?.type !== 'dropdown' || q?.shuffleOptions === false || opts.length <= 1) return opts;
  const cacheKey = `${vacancyId || 'vac'}:${q.id}`;
  if (!shuffledOptionCache.has(cacheKey)) {
    shuffledOptionCache.set(cacheKey, shuffleQuestionOptions(opts));
  }
  return shuffledOptionCache.get(cacheKey);
}

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readDemoRecruitmentConfig() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DEMO_RECRUITMENT_KEY) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveDemoStage1Lead(record) {
  try {
    const existing = JSON.parse(localStorage.getItem(DEMO_STAGE1_LEADS_KEY) || '[]');
    const next = [record, ...(Array.isArray(existing) ? existing : [])];
    localStorage.setItem(DEMO_STAGE1_LEADS_KEY, JSON.stringify(next));
  } catch {}
}

async function loadRecruitmentConfig() {
  if (isDemoMode) {
    const demoCfg = readDemoRecruitmentConfig();
    const rawVac = demoCfg?.job_vacancies_config || demoCfg?.vacancies;
    const rawSchema = demoCfg?.apply_form_schema || demoCfg?.applySchema;
    const rawScoring = demoCfg?.recruitment_scoring_config || demoCfg?.scoringConfig;
    if (Array.isArray(rawVac) && rawVac.length) configuredVacancies = normalizeVacancyList(rawVac);
    if (rawSchema && typeof rawSchema === 'object') applySchema = normalizeApplySchema(rawSchema);
    if (rawScoring && typeof rawScoring === 'object') scoringConfig = normalizeRecruitmentScoringConfig(rawScoring);
    renderStep1Fields();
    applyUrlPrefill();
    return;
  }

  try {
    const { supabase, isConfigured, createPublicSupabaseClient } = await import(`./supabase.js?v=${BUILD}`);
    const client = createPublicSupabaseClient?.() || supabase;
    if (isConfigured && client) {
      const { data, error } = await client
        .from('portal_settings')
        .select('key,value')
        .in('key', ['job_vacancies_config', 'apply_form_schema', 'application_positions', 'recruitment_scoring_config']);
      if (error) throw error;
      const map = Object.fromEntries((data || []).map(row => [row.key, row.value]));
      if (Array.isArray(map.job_vacancies_config) && map.job_vacancies_config.length) {
        configuredVacancies = normalizeVacancyList(map.job_vacancies_config);
      } else if (Array.isArray(map.application_positions) && map.application_positions.length) {
        configuredVacancies = normalizeVacancyList(DEFAULT_VACANCIES, map.application_positions);
      }
      if (map.apply_form_schema && typeof map.apply_form_schema === 'object') {
        applySchema = normalizeApplySchema(map.apply_form_schema);
      }
      if (map.recruitment_scoring_config && typeof map.recruitment_scoring_config === 'object') {
        scoringConfig = normalizeRecruitmentScoringConfig(map.recruitment_scoring_config);
      }
      void flushPendingCandidatePortalLogs({ client, relayLogUrl: LOG_RELAY_URL });
    } else {
      const fallback = readDemoRecruitmentConfig();
      const rawVac = fallback?.job_vacancies_config || fallback?.vacancies;
      const rawSchema = fallback?.apply_form_schema || fallback?.applySchema;
      const rawScoring = fallback?.recruitment_scoring_config || fallback?.scoringConfig;
      if (Array.isArray(rawVac) && rawVac.length) configuredVacancies = normalizeVacancyList(rawVac);
      if (rawSchema) applySchema = normalizeApplySchema(rawSchema);
      if (rawScoring) scoringConfig = normalizeRecruitmentScoringConfig(rawScoring);
    }
  } catch (error) {
    console.warn('Recruitment config menggunakan konfigurasi lokal:', error);
    const fallback = readDemoRecruitmentConfig();
    const rawVac = fallback?.job_vacancies_config || fallback?.vacancies;
    const rawSchema = fallback?.apply_form_schema || fallback?.applySchema;
    const rawScoring = fallback?.recruitment_scoring_config || fallback?.scoringConfig;
    if (Array.isArray(rawVac) && rawVac.length) configuredVacancies = normalizeVacancyList(rawVac);
    if (rawSchema) applySchema = normalizeApplySchema(rawSchema);
    if (rawScoring) scoringConfig = normalizeRecruitmentScoringConfig(rawScoring);
  }

  renderStep1Fields();
  applyUrlPrefill();
}

function getActiveVacancies() {
  const active = configuredVacancies.filter(v => v.active !== false);
  return active.length ? active : configuredVacancies;
}

function findVacancyByPosition(name) {
  const needle = String(name || '').trim().toLowerCase();
  return configuredVacancies.find(v => String(v.name || v.position || '').trim().toLowerCase() === needle) || null;
}

function renderStep1Fields() {
  const container = $('step1Fields');
  if (!container) return;
  const activeVacancies = getActiveVacancies();

  const html = applySchema.fields
    .filter(f => f.enabled !== false)
    .map(f => {
      const reqAttr = f.required ? 'required' : '';
      const reqStar = f.required ? '<span class="req-mark">*</span>' : '';

      if (f.id === 'position' || f.type === 'system_position') {
        const opts = activeVacancies
          .map(v => {
            const title = String(v.name || v.position || '').trim();
            return `<option value="${escHtml(title)}">${escHtml(title)}</option>`;
          })
          .join('');
        return `<div class="field" data-step1-field="position">
          <label for="position">${escHtml(f.label)}${reqStar}</label>
          <select id="position" required>
            <option value="">${escHtml(f.placeholder || 'Pilih posisi')}</option>
            ${opts}
          </select>
        </div>`;
      }

      if (f.id === 'infoSource' || f.type === 'system_source') {
        const opts = (f.options || [])
          .map(src => `<option value="${escHtml(src)}">${escHtml(src)}</option>`)
          .join('');
        return `<div class="field" data-step1-field="infoSource">
          <label for="infoSource">${escHtml(f.label)}${reqStar}</label>
          <select id="infoSource" ${reqAttr}>
            <option value="">${escHtml(f.placeholder || 'Pilih sumber informasi')}</option>
            ${opts}
          </select>
        </div>`;
      }

      if (f.id === 'name') {
        return `<div class="field" data-step1-field="name">
          <label for="name">${escHtml(f.label)}${reqStar}</label>
          <input id="name" type="text" maxlength="100" placeholder="${escHtml(f.placeholder || 'Nama sesuai identitas')}" required>
        </div>`;
      }

      if (f.id === 'location' || f.type === 'system_location') {
        const cityOpts = Object.keys(DISTRICTS_BY_CITY)
          .map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`)
          .join('');
        const rawLocLabel = String(f.label || '').trim();
        const cityLabel = (!rawLocLabel || rawLocLabel === 'Kabupaten / Kota & Kecamatan' || rawLocLabel === 'Kabupaten / Kota')
          ? 'Kabupaten / Kota (Tempat tinggal saat ini)'
          : rawLocLabel;
        const extraHint = /tempat tinggal/i.test(cityLabel)
          ? ''
          : '<div class="filehint" style="margin-top:4px">Tempat tinggal saat ini</div>';
        return `<div class="field" data-step1-field="location">
          <label for="city">${escHtml(cityLabel)}${reqStar}</label>
          <select id="city" ${reqAttr}>
            <option value="">${escHtml(f.placeholder || 'Pilih wilayah')}</option>
            ${cityOpts}
            <option value="Area lain">Area lain</option>
          </select>
          ${extraHint}
        </div>
        <div class="field" id="districtSelectWrap">
          <label for="district">Kecamatan${reqStar}</label>
          <select id="district" ${reqAttr}><option value="">Pilih kecamatan</option></select>
        </div>
        <div class="field hidden" id="districtOtherWrap">
          <label for="districtOther">Kecamatan / wilayah tempat tinggal${reqStar}</label>
          <input id="districtOther" type="text" placeholder="Tulis kecamatan / wilayah">
        </div>`;
      }

      if (f.id === 'whatsapp') {
        return `<div class="field" data-step1-field="whatsapp">
          <label for="whatsapp">${escHtml(f.label)}${reqStar}</label>
          <input id="whatsapp" type="tel" inputmode="tel" maxlength="20" minlength="8" placeholder="${escHtml(f.placeholder || 'Contoh: 081234567890')}" ${reqAttr}>
        </div>`;
      }

      const fieldId = `cf_${f.id}`;
      if (f.type === 'textarea') {
        return `<div class="field" data-custom-step1="${escHtml(f.id)}" data-custom-type="textarea" data-required="${f.required ? 'true' : 'false'}">
          <label for="${escHtml(fieldId)}">${escHtml(f.label)}${reqStar}</label>
          <textarea id="${escHtml(fieldId)}" maxlength="1200" placeholder="${escHtml(f.placeholder || '')}" ${reqAttr}></textarea>
        </div>`;
      }
      if (f.type === 'number') {
        return `<div class="field" data-custom-step1="${escHtml(f.id)}" data-custom-type="number" data-required="${f.required ? 'true' : 'false'}">
          <label for="${escHtml(fieldId)}">${escHtml(f.label)}${reqStar}</label>
          <input id="${escHtml(fieldId)}" type="number" placeholder="${escHtml(f.placeholder || '')}" ${reqAttr}>
        </div>`;
      }
      if (f.type === 'dropdown') {
        const opts = (f.options || []).map(opt => `<option value="${escHtml(opt)}">${escHtml(opt)}</option>`).join('');
        return `<div class="field" data-custom-step1="${escHtml(f.id)}" data-custom-type="dropdown" data-required="${f.required ? 'true' : 'false'}">
          <label for="${escHtml(fieldId)}">${escHtml(f.label)}${reqStar}</label>
          <select id="${escHtml(fieldId)}" ${reqAttr}>
            <option value="">${escHtml(f.placeholder || 'Pilih jawaban')}</option>
            ${opts}
          </select>
        </div>`;
      }
      if (f.type === 'radio') {
        const opts = (f.options || []).map(opt => `<label class="opt"><input type="radio" name="${escHtml(fieldId)}" value="${escHtml(opt)}"><span>${escHtml(opt)}</span></label>`).join('');
        return `<div class="field" data-custom-step1="${escHtml(f.id)}" data-custom-type="radio" data-required="${f.required ? 'true' : 'false'}">
          <div class="legend">${escHtml(f.label)}${reqStar}</div>
          <div class="options">${opts}</div>
        </div>`;
      }
      if (f.type === 'checkbox') {
        const opts = (f.options || []).map(opt => `<label class="opt"><input type="checkbox" name="${escHtml(fieldId)}" value="${escHtml(opt)}"><span>${escHtml(opt)}</span></label>`).join('');
        return `<div class="field" data-custom-step1="${escHtml(f.id)}" data-custom-type="checkbox" data-required="${f.required ? 'true' : 'false'}">
          <div class="legend">${escHtml(f.label)}${reqStar}</div>
          <div class="options">${opts}</div>
        </div>`;
      }
      return `<div class="field" data-custom-step1="${escHtml(f.id)}" data-custom-type="text" data-required="${f.required ? 'true' : 'false'}">
        <label for="${escHtml(fieldId)}">${escHtml(f.label)}${reqStar}</label>
        <input id="${escHtml(fieldId)}" type="text" maxlength="200" placeholder="${escHtml(f.placeholder || '')}" ${reqAttr}>
      </div>`;
    })
    .join('');

  container.innerHTML = html;

  const posEl = $('position');
  if (posEl) {
    posEl.addEventListener('change', () => {
      renderDynamicFields();
      updateStepMeta(current);
    });
  }

  const cityEl = $('city');
  if (cityEl) {
    cityEl.addEventListener('change', () => {
      const city = cityEl.value;
      const distEl = $('district');
      const distOtherEl = $('districtOther');
      const locField = applySchema.fields.find(f => f.id === 'location');
      const isLocReq = locField?.required !== false;

      if (distEl) distEl.innerHTML = '<option value="">Pilih kecamatan</option>';
      if (city === 'Area lain') {
        $('districtSelectWrap')?.classList.add('hidden');
        $('districtOtherWrap')?.classList.remove('hidden');
        if (distOtherEl) distOtherEl.required = isLocReq;
        if (distEl) distEl.required = false;
      } else {
        $('districtSelectWrap')?.classList.remove('hidden');
        $('districtOtherWrap')?.classList.add('hidden');
        if (distOtherEl) distOtherEl.required = false;
        if (distEl) distEl.required = isLocReq;
        (DISTRICTS_BY_CITY[city] || []).forEach(name => {
          const o = document.createElement('option');
          o.value = name;
          o.textContent = name;
          distEl?.appendChild(o);
        });
      }
    });
  }
}

function applyUrlPrefill() {
  const params = new URLSearchParams(location.search);
  const paramPos = (params.get('posisi') || '').trim();
  const paramSource = (params.get('sumber') || '').trim();

  if (paramPos && $('position')) {
    const matched = getActiveVacancies().find(v => String(v.name || v.position || '').trim().toLowerCase() === paramPos.toLowerCase());
    if (matched) {
      $('position').value = String(matched.name || matched.position || '').trim();
      renderDynamicFields();
      updateStepMeta(current);
    }
  }

  if (paramSource && $('infoSource')) {
    const srcField = applySchema.fields.find(f => f.id === 'infoSource');
    const matchedSrc = (srcField?.options || []).find(opt => opt.toLowerCase() === paramSource.toLowerCase());
    if (matchedSrc) {
      $('infoSource').value = matchedSrc;
    } else {
      const extraOpt = document.createElement('option');
      extraOpt.value = paramSource;
      extraOpt.textContent = paramSource;
      $('infoSource').appendChild(extraOpt);
      $('infoSource').value = paramSource;
    }
  }
}

function renderQuestionField(q, vacancyId = '') {
  const safeId = escHtml(q.id);
  const safeLabel = escHtml(q.label);
  const reqAttr = q.required ? 'required' : '';
  const reqStar = q.required ? '<span class="req-mark">*</span>' : '';
  const placeholder = escHtml(q.placeholder || '');

  if (q.type === 'dropdown') {
    const opts = getDisplayOptionsForQuestion(vacancyId, q)
      .map(o => `<option value="${escHtml(o.label)}">${escHtml(o.label)}</option>`)
      .join('');
    return `<div class="field" data-q-id="${safeId}" data-q-type="dropdown" data-q-req="${q.required ? 'true' : 'false'}">
      <label for="q_${safeId}">${safeLabel}${reqStar}</label>
      <select id="q_${safeId}" ${reqAttr}><option value="">Pilih jawaban</option>${opts}</select>
    </div>`;
  }
  if (q.type === 'radio') {
    const opts = (q.options || []).map(o => `<label class="opt"><input type="radio" name="q_${safeId}" value="${escHtml(o.label)}"><span>${escHtml(o.label)}</span></label>`).join('');
    return `<div class="field" data-q-id="${safeId}" data-q-type="radio" data-q-req="${q.required ? 'true' : 'false'}">
      <div class="legend">${safeLabel}${reqStar}</div>
      <div class="options">${opts}</div>
    </div>`;
  }
  if (q.type === 'checkbox') {
    const opts = (q.options || []).map(o => `<label class="opt"><input type="checkbox" name="q_${safeId}" value="${escHtml(o.label)}"><span>${escHtml(o.label)}</span></label>`).join('');
    return `<div class="field" data-q-id="${safeId}" data-q-type="checkbox" data-q-req="${q.required ? 'true' : 'false'}">
      <div class="legend">${safeLabel}${reqStar}</div>
      <div class="options">${opts}</div>
    </div>`;
  }
  if (q.type === 'textarea') {
    return `<div class="field" data-q-id="${safeId}" data-q-type="textarea" data-q-req="${q.required ? 'true' : 'false'}">
      <label for="q_${safeId}">${safeLabel}${reqStar}</label>
      <textarea id="q_${safeId}" maxlength="1200" placeholder="${placeholder}" ${reqAttr}></textarea>
    </div>`;
  }
  if (q.type === 'number') {
    return `<div class="field" data-q-id="${safeId}" data-q-type="number" data-q-req="${q.required ? 'true' : 'false'}">
      <label for="q_${safeId}">${safeLabel}${reqStar}</label>
      <input id="q_${safeId}" type="number" placeholder="${placeholder}" ${reqAttr}>
    </div>`;
  }
  return `<div class="field" data-q-id="${safeId}" data-q-type="text" data-q-req="${q.required ? 'true' : 'false'}">
    <label for="q_${safeId}">${safeLabel}${reqStar}</label>
    <input id="q_${safeId}" type="text" maxlength="250" placeholder="${placeholder}" ${reqAttr}>
  </div>`;
}

function readDynamicControlValues(vacancy) {
  const details = {};
  const questions = vacancy?.questions || [];
  for (const q of questions) {
    if (q.type === 'radio') {
      const checked = document.querySelector(`input[name="q_${q.id}"]:checked`);
      details[q.id] = checked ? checked.value : '';
    } else if (q.type === 'checkbox') {
      details[q.id] = [...document.querySelectorAll(`input[name="q_${q.id}"]:checked`)].map(el => el.value);
    } else {
      const el = $(`q_${q.id}`);
      if (el) details[q.id] = el.value.trim();
    }
  }
  return details;
}

function updateConditionalQuestions(event = null) {
  const dynHost = $('dynamicFields');
  if (!dynHost) return;
  const vacancy = findVacancyByPosition($('position')?.value || '');
  const questions = vacancy?.questions || [];
  if (!questions.length) return;
  const rawAnswers = readDynamicControlValues(vacancy);

  for (const q of questions) {
    const box = dynHost.querySelector(`[data-q-id="${CSS.escape(q.id)}"]`);
    if (!box) continue;
    const visible = isQuestionVisible(q, rawAnswers, questions);
    box.classList.toggle('hidden', !visible);
    box.querySelectorAll('input,select,textarea').forEach(ctrl => {
      ctrl.disabled = !visible;
    });
  }

  const changedBox = event?.target?.closest?.('[data-q-id]');
  if (changedBox && current === 1) {
    const changedQ = questions.find(q => q.id === changedBox.dataset.qId);
    if (changedQ && ['radio', 'dropdown', 'checkbox'].includes(changedQ.type)) {
      const rawVal = rawAnswers[changedQ.id];
      const selectedList = Array.isArray(rawVal)
        ? (event.target.checked ? [String(event.target.value || '').trim().toLowerCase()] : [])
        : [String(rawVal || '').trim().toLowerCase()].filter(Boolean);
      const triggeredSkip = selectedList.some(val =>
        (changedQ.options || []).some(opt => opt?.skipToUpload && String(opt.label || '').trim().toLowerCase() === val)
      );
      if (triggeredSkip) showStep(steps.length - 1);
    }
  }
}

let dynamicDelegationBound = false;
function renderDynamicFields() {
  const pos = $('position')?.value || '';
  const vacancy = findVacancyByPosition(pos);
  const questions = vacancy?.questions || [];
  const dynHost = $('dynamicFields');
  if (!dynHost) return;

  if (!dynamicDelegationBound) {
    dynHost.addEventListener('change', event => updateConditionalQuestions(event));
    dynHost.addEventListener('input', event => {
      const box = event.target?.closest?.('[data-q-id]');
      if (box && ['text', 'textarea', 'number'].includes(box.dataset.qType)) {
        updateConditionalQuestions();
      }
    });
    dynamicDelegationBound = true;
  }

  if (!questions.length) {
    dynHost.innerHTML = '<div class="field"><p style="color:var(--muted);font-size:13.5px;margin:0">Tidak ada pertanyaan tambahan untuk posisi ini.</p></div>';
    return;
  }

  dynHost.innerHTML = questions.map(q => renderQuestionField(q, vacancy?.id || pos)).join('');
  updateConditionalQuestions();
}

function showError(msg) {
  const box = $('errorBox');
  if (!box) return;
  box.textContent = msg;
  box.style.display = 'block';
  box.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
}

function setCvStatus(msg = '', tone = '') {
  const statusEl = $('cvStatus');
  const boxEl = $('cvFileBox');
  if (statusEl) {
    statusEl.textContent = msg;
    statusEl.className = 'file-status' + (tone === 'error' ? ' is-error' : tone === 'busy' ? ' is-busy' : '');
  }
  if (boxEl) {
    boxEl.classList.toggle('has-error', tone === 'error');
  }
}

function formatCvSize(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(Number(bytes || 0) / 1024))} KB`;
}

async function validateSelectedCvFile(file, { reportFailure = false } = {}) {
  if (!file) {
    return { ok: false, reason: 'Silakan unggah CV.' };
  }
  if (file.size === 0) {
    const reason = 'File CV kosong (0 byte). Simpan file ke perangkat lalu pilih ulang.';
    if (reportFailure) {
      void logStage1Failure('upload_cv_failed', reason, { phase: 'client_validation', fileName: file.name, fileSize: file.size, fileType: file.type || '' });
    }
    return { ok: false, reason };
  }
  const meta = await inferStage1CvFileMetaAsync(file);
  if (!meta.ok) {
    if (reportFailure) {
      void logStage1Failure('upload_cv_failed', meta.reason, { phase: 'client_validation', fileName: file.name, fileSize: file.size, fileType: file.type || '' });
    }
    return { ok: false, reason: meta.reason };
  }
  if (meta.ext === 'pdf') {
    const pdfCheck = await inspectPdfUploadHeader(file);
    if (!pdfCheck.valid) {
      if (reportFailure) {
        void logStage1Failure('upload_cv_failed', pdfCheck.reason, { phase: 'client_validation', fileName: file.name, fileSize: file.size, fileType: file.type || '' });
      }
      return { ok: false, reason: pdfCheck.reason };
    }
  }
  return { ok: true, meta };
}

async function logStage1Failure(action, errorMessage, details = {}, targetId = '', status = 'failed') {
  if (isDemoMode) return;
  try {
    const { supabase, createPublicSupabaseClient } = await import(`./supabase.js?v=${BUILD}`);
    const client = createPublicSupabaseClient?.() || supabase;
    await reportCandidatePortalEvent({
      client,
      portal: 'apply',
      action,
      status,
      summary: status === 'success'
        ? `Upload CV /apply pulih via ${details?.via || 'retry'}${details?.position ? ` (${details.position})` : ''}`
        : `Gagal ${action === 'upload_cv_failed' ? 'upload/validasi CV' : 'kirim lamaran'} /apply${details?.position ? ` (${details.position})` : ''}`,
      errorMessage,
      details: {
        brand: activeBrand,
        ...details
      },
      candidateName: $('name')?.value?.trim() || '',
      targetId,
      relayLogUrl: LOG_RELAY_URL
    });
  } catch {}
}

$('cv')?.addEventListener('change', async () => {
  $('errorBox').style.display = 'none';
  const file = $('cv')?.files?.[0];
  if (!file) {
    setCvStatus('');
    return;
  }
  const checked = await validateSelectedCvFile(file, { reportFailure: true });
  if (!checked.ok) {
    setCvStatus(checked.reason, 'error');
    showError(checked.reason);
    $('cv').value = '';
    if ($('confirm')) $('confirm').checked = false;
    return;
  }
  setCvStatus(`${file.name} (${formatCvSize(file.size)}) · Siap diunggah`);
});

function currentStepValid() {
  const stepEl = steps[current];
  const fields = [...stepEl.querySelectorAll('input,select,textarea')].filter(el => !el.disabled && el.offsetParent !== null);
  for (const el of fields) {
    if (el.type === 'radio' || el.type === 'checkbox') continue;
    if (el.id === 'whatsapp') {
      const cleanedWa = String(el.value || '').replace(/[^0-9+]/g, '');
      if (cleanedWa !== el.value) el.value = cleanedWa;
      const digits = cleanedWa.replace(/\D/g, '');
      if (el.required && digits.length < 8) {
        showError('Masukkan nomor WhatsApp aktif minimal 8 digit angka.');
        el.focus();
        return false;
      }
      if (digits.length > 0 && digits.length < 8) {
        showError('Nomor WhatsApp minimal 8 digit angka.');
        el.focus();
        return false;
      }
    }
    if (!el.checkValidity()) { el.reportValidity(); return false; }
  }

  for (const box of stepEl.querySelectorAll('[data-custom-type="radio"][data-required="true"]')) {
    if (box.classList.contains('hidden')) continue;
    const fId = box.dataset.customStep1;
    if (!box.querySelector(`input[name="cf_${fId}"]:checked`)) { showError('Pilih salah satu jawaban yang tersedia.'); return false; }
  }
  for (const box of stepEl.querySelectorAll('[data-custom-type="checkbox"][data-required="true"]')) {
    if (box.classList.contains('hidden')) continue;
    const fId = box.dataset.customStep1;
    if (!box.querySelector(`input[name="cf_${fId}"]:checked`)) { showError('Pilih minimal satu opsi yang tersedia.'); return false; }
  }
  for (const box of stepEl.querySelectorAll('[data-q-type="radio"][data-q-req="true"]')) {
    if (box.classList.contains('hidden')) continue;
    const qId = box.dataset.qId;
    if (!box.querySelector(`input[name="q_${qId}"]:checked`)) { showError('Pilih salah satu jawaban yang tersedia.'); return false; }
  }
  for (const box of stepEl.querySelectorAll('[data-q-type="checkbox"][data-q-req="true"]')) {
    if (box.classList.contains('hidden')) continue;
    const qId = box.dataset.qId;
    if (!box.querySelector(`input[name="q_${qId}"]:checked`)) { showError('Pilih minimal satu pilihan yang tersedia.'); return false; }
  }

  const confirmEl = $('confirm');
  if (confirmEl && current === steps.length - 1 && !confirmEl.checked) {
    confirmEl.reportValidity();
    return false;
  }
  return true;
}

function hasStep2Questions() {
  const pos = $('position')?.value || '';
  if (!pos) return true;
  const vacancy = findVacancyByPosition(pos);
  if (!vacancy) return true;
  return Array.isArray(vacancy.questions) && vacancy.questions.length > 0;
}

function getVisibleStepIndices() {
  return hasStep2Questions() ? [0, 1, 2] : [0, 2];
}

function updateStepMeta(index = current) {
  const visible = getVisibleStepIndices();
  const pos = Math.max(0, visible.indexOf(index));
  $('stepLabel').textContent = steps[index]?.dataset?.title || '';
  $('stepCount').textContent = `${pos + 1} / ${visible.length}`;
  $('progressBar').style.width = `${((pos + 1) / visible.length) * 100}%`;
}

function showStep(index) {
  current = index;
  steps.forEach((s, i) => s.classList.toggle('hidden', i !== index));
  updateStepMeta(index);
  $('backBtn').classList.toggle('hidden', index === 0);
  $('nextBtn').classList.toggle('hidden', index === steps.length - 1);
  $('submitBtn').classList.toggle('hidden', index !== steps.length - 1);
  $('errorBox').style.display = 'none';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function collectStep1CustomFields() {
  const custom = {};
  for (const f of applySchema.fields) {
    if (f.system || f.enabled === false) continue;
    if (f.type === 'radio') {
      const checked = document.querySelector(`input[name="cf_${f.id}"]:checked`);
      custom[f.id] = checked ? checked.value : '';
    } else if (f.type === 'checkbox') {
      custom[f.id] = [...document.querySelectorAll(`input[name="cf_${f.id}"]:checked`)].map(el => el.value);
    } else {
      const el = $(`cf_${f.id}`);
      if (el) custom[f.id] = el.value.trim();
    }
  }
  return custom;
}

function collectDynamicDetails(vacancy) {
  const raw = readDynamicControlValues(vacancy);
  const questions = vacancy?.questions || [];
  const details = {};
  for (const q of questions) {
    if (!isQuestionVisible(q, raw, questions)) continue;
    details[q.id] = raw[q.id] ?? (q.type === 'checkbox' ? [] : '');
  }
  return details;
}

function isRlsPolicyError(err) {
  const code = String(err?.code || '').trim();
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || err?.error || '');
  return code === '42501' || status === 403 || /row-level security|permission denied|violates .* policy/i.test(msg);
}

function isMissingColumnError(err) {
  const code = String(err?.code || '').trim().toUpperCase();
  const msg = String(err?.message || '');
  return ['PGRST204', '42703'].includes(code) || /schema cache|column .* does not exist|could not find the .* column/i.test(msg);
}

function showResult(whatsappUrl, scoring) {
  const showWaButton = !scoringConfig.requireQualificationForWa || !scoring || Boolean(scoring.recommended);
  $('formArea').classList.add('hidden');
  $('resultArea').classList.remove('hidden');
  $('resultSymbol').textContent = '✓';
  $('resultTitle').textContent = 'Lamaran Berhasil Terkirim';
  if (showWaButton) {
    $('resultStatus').textContent = 'WAJIB KONFIRMASI WA';
    $('resultStatus').className = 'status-required';
    $('waLink').classList.remove('hidden');
    $('waLink').href = whatsappUrl;
    $('waLink').textContent = 'Konfirmasi WhatsApp HR';
  } else {
    $('resultStatus').textContent = scoringConfig.nonQualifiedMessage;
    $('resultStatus').className = 'status-saved-only';
    $('waLink').classList.add('hidden');
    $('waLink').removeAttribute('href');
  }
}

$('nextBtn')?.addEventListener('click', () => {
  if (!currentStepValid()) return;
  if (current === 0 && !$('position')?.value) { showError('Pilih posisi yang dilamar.'); return; }
  const visible = getVisibleStepIndices();
  const pos = visible.indexOf(current);
  const nextIndex = visible[pos + 1] ?? (current + 1);
  showStep(Math.min(steps.length - 1, nextIndex));
});

$('backBtn')?.addEventListener('click', () => {
  const visible = getVisibleStepIndices();
  const pos = visible.indexOf(current);
  const prevIndex = pos > 0 ? visible[pos - 1] : Math.max(0, current - 1);
  showStep(prevIndex);
});

$('confirm')?.addEventListener('change', () => {
  if ($('confirm').checked) {
    if (!$('cv').files[0]) {
      const msg = 'Silakan unggah CV terlebih dahulu sebelum mencentang konfirmasi.';
      setCvStatus(msg, 'error');
      showError(msg);
      $('confirm').checked = false;
      return;
    }
    form.requestSubmit();
  }
});

let isStage1Submitting = false;

form?.addEventListener('submit', async e => {
  e.preventDefault();
  if (isStage1Submitting) return;
  if (current < steps.length - 1) { $('nextBtn').click(); return; }
  if (!currentStepValid()) { $('confirm').checked = false; return; }

  const file = $('cv').files[0];
  const fileValidation = await validateSelectedCvFile(file, { reportFailure: Boolean(file) });
  if (!fileValidation.ok) {
    setCvStatus(fileValidation.reason, 'error');
    showError(fileValidation.reason);
    $('confirm').checked = false;
    return;
  }
  if (!$('confirm').checked) { showError('Centang konfirmasi kebenaran data.'); return; }

  isStage1Submitting = true;
  $('submitBtn').disabled = true;
  $('submitBtn').textContent = 'Mengirim...';
  $('confirm').disabled = true;
  $('errorBox').style.display = 'none';
  setCvStatus(`Mengunggah ${file.name}…`, 'busy');

  const positionName = $('position')?.value || '';
  const id = safeUuidV4();
  let failStage = 'upload_cv_failed';
  let uploadAttempts = 0;

  try {
    const vacancy = findVacancyByPosition(positionName);
    const cityVal = $('city')?.value || '';
    const districtVal = cityVal === 'Area lain' ? ($('districtOther')?.value?.trim() || '') : ($('district')?.value || '');
    const infoSource = $('infoSource')?.value?.trim() || '';
    const vacancyDetails = collectDynamicDetails(vacancy);
    const customFields = collectStep1CustomFields();
    const scoring = vacancy ? calculateCandidateScore(vacancy, cityVal, districtVal, vacancyDetails, scoringConfig) : null;

    const brandTag = activeBrand === 'reholz'
      ? { _brand: 'reholz', _company: 'REHOLZ' }
      : { _brand: 'mitra', _company: 'MITRA' };

    const experiencePayload = {
      ...vacancyDetails,
      ...customFields,
      ...brandTag,
      ...(infoSource ? { sumber_informasi: infoSource } : {}),
      ...(scoring ? { _scoring: scoring } : {})
    };

    const baseRecord = {
      position: positionName,
      full_name: $('name')?.value.trim() || '',
      city: cityVal,
      district: districtVal,
      whatsapp: $('whatsapp')?.value.trim() || '',
      experience_details: experiencePayload,
      cv_filename: file.name,
      status: 'received'
    };

    if (!isDemoMode) {
      const { supabase, isConfigured, createPublicSupabaseClient } = await import(`./supabase.js?v=${BUILD}`);
      const publicClient = createPublicSupabaseClient?.() || supabase;
      if (!isConfigured || !publicClient) throw new Error('Server belum terhubung. Silakan coba kembali nanti.');
      const { ext, contentType } = fileValidation.meta;
      const path = `stage1-cv/${id}/cv.${ext}`;

      const uploadResult = await uploadCandidateFileWithResilience({
        client: publicClient,
        bucket: 'candidate-stage1-cv',
        path,
        file,
        contentType,
        relayUrl: UPLOAD_RELAY_URL
      });
      uploadAttempts = uploadResult.attempts || 0;
      let uploadError = uploadResult.ok ? null : uploadResult.error;

      if (uploadError && isRlsPolicyError(uploadError) && supabase) {
        const sess = await Promise.resolve(supabase.auth?.getSession?.()).catch(() => null);
        if (sess?.data?.session) {
          ({ error: uploadError } = await supabase.storage.from('candidate-stage1-cv').upload(path, file, { contentType, upsert: false }));
        }
      }
      if (uploadError) throw uploadError;
      if (uploadResult.via && uploadResult.via !== 'direct') {
        void logStage1Failure('upload_cv_recovered', null, {
          position: positionName,
          via: uploadResult.via,
          attempts: uploadAttempts,
          fileName: file.name,
          fileSize: file.size
        }, id, 'success');
      }

      failStage = 'submit_failed';
      setCvStatus(`${file.name} berhasil diunggah · Menyimpan lamaran…`, 'busy');

      const fullRecord = { ...baseRecord, cv_path: path };
      const extendedRecord = {
        ...fullRecord,
        ...(infoSource ? { source: infoSource } : {}),
        ...(scoring ? { recommendation: scoring.recommended ? 'Recommended' : 'Not Recommended' } : {})
      };

      let { error: insertError } = await publicClient.from('candidate_stage1_applications').insert(extendedRecord);
      if (insertError && isMissingColumnError(insertError)) {
        ({ error: insertError } = await publicClient.from('candidate_stage1_applications').insert(fullRecord));
      }
      if (insertError && isRlsPolicyError(insertError)) {
        const rpcRes = await Promise.resolve(publicClient.rpc('submit_stage1_application_public', { p_payload: extendedRecord })).catch(err => ({ error: err }));
        if (!rpcRes?.error) {
          insertError = null;
        } else if (supabase) {
          const sess = await Promise.resolve(supabase.auth?.getSession?.()).catch(() => null);
          if (sess?.data?.session) {
            let authRes = await supabase.from('candidate_stage1_applications').insert(extendedRecord);
            if (authRes?.error && isMissingColumnError(authRes.error)) {
              authRes = await supabase.from('candidate_stage1_applications').insert(fullRecord);
            }
            insertError = authRes?.error || null;
          }
        }
      }
      if (insertError) throw insertError;
      setCvStatus(`${file.name} (${formatCvSize(file.size)}) · Berhasil diunggah`);
    } else {
      saveDemoStage1Lead({
        id,
        ...baseRecord,
        source: infoSource,
        recommendation: scoring ? (scoring.recommended ? 'Recommended' : 'Not Recommended') : 'Pending',
        cv_path: `demo-cv/${id}/${file.name}`,
        created_at: new Date().toISOString()
      });
    }

    const whatsappUrl = buildStage1WhatsAppUrl({
      name: $('name')?.value.trim() || '',
      position: positionName,
      city: cityVal,
      district: districtVal,
      brand: activeBrand,
      experience: vacancyDetails,
      customFields
    }, vacancy, applySchema, id);

    showResult(whatsappUrl, scoring);
  } catch (err) {
    const friendly = formatCandidateUploadError(err, 'File CV gagal diproses. Silakan coba kembali.');
    setCvStatus(friendly, 'error');
    showError(friendly);
    void logStage1Failure(failStage, String(err?.message || err?.error || friendly), {
      position: positionName,
      fileName: file?.name || '',
      fileSize: file?.size || 0,
      fileType: file?.type || '',
      detectedExt: fileValidation?.meta?.ext || '',
      attempts: uploadAttempts,
      status: Number(err?.status || err?.statusCode || 0) || null,
      code: err?.code || null
    }, id);
    $('submitBtn').disabled = false;
    $('submitBtn').textContent = 'Kirim lamaran';
    $('confirm').disabled = false;
    $('confirm').checked = false;
  } finally {
    isStage1Submitting = false;
  }
});

try {
  const cacheMod = await import(`./cache.js?v=${BUILD}`).catch(() => null);
  if (cacheMod?.checkCandidatePortalUpdate) {
    void cacheMod.checkCandidatePortalUpdate({
      currentBuild: BUILD,
      apiVersionUrl: new URL('../../api/version', import.meta.url).href,
      staticVersionUrl: new URL('../../version.json', import.meta.url).href
    });
  }
} catch {}

await loadRecruitmentConfig();
showStep(0);
document.documentElement.dataset.applyReady = 'true';
