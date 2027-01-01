// Operations System Settings & Uploaded Attendance Purge View
import {
  compactNik,
  addMinutesToScheduleCutoff,
  buildDefaultReholzSurabayaMealExceptions,
  getStaffPayrollPeriodKeyForDate
} from '../../features/attendance/attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  normalizeCompanyEntity,
  formatCompanyEntityName,
  getLocalTodayIso,
  isEmployeeActive,
  formatDmyDash,
  verifyPinRevealPassword,
  isRootAdminAccount,
  normalizeLoginIdentifier,
  normalizeUserMenuPermissions,
  normalizeUserPaScopes,
  getStoredViewsForUser,
  getStoredPaScopeForUser,
  STANDARD_DEFAULT_MENU_VIEWS,
  resolvePaScopeForProfile
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import {
  PA_ASPECTS,
  filterEmployeesForPaScope,
  toProperCaseName,
  normalizePaEvaluatorMappings
} from '../../features/pa/pa-logic.js?v=20261124-hrga-workspace-22';
import {
  DEFAULT_CANONICAL_SLOCS,
  DEFAULT_PA_RUBRIC_CONFIG,
  DEFAULT_MEAL_TITIK_GROUPS,
  REPORT_EXCLUSION_KEYS,
  ATTENDANCE_CODE_MAPPING_ORDER,
  DEFAULT_ATTENDANCE_CODE_MAPPINGS,
  REHOLZ_UNKNOWN_CODE_TARGET_OPTIONS,
  DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET,
  getAttendanceCodeMappings,
  normalizeAttendanceCodeMappings,
  normalizeReportExclusions,
  normalizeMealTitikGroups,
  normalizeOpsSettings,
  normalizePaSettings,
  getDriverPlottingOptions
} from '../../features/attendance/ops-settings-logic.js?v=20261124-hrga-workspace-22';
import { invalidateReholzSyncCache } from '../../features/attendance/reholz-sync.js?v=20261124-hrga-workspace-22';
import {
  runHrmsLeavePullForSettings,
  runImportCutiXlsxForSettings
} from './ops-att-views.js?v=20261124-hrga-workspace-22';
import {
  formatAppError,
  savePortalSettingsBatch,
  enhanceSearchableSelect
} from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  HRMS_CONNECTOR_SETTINGS_KEY,
  normalizeHrmsConnectorConfig,
  canUserPostToHrms
} from '../../features/attendance/hrms-sync-logic.js?v=20261124-hrga-workspace-22';
import {
  ACTIVITY_MODULE_LABELS,
  ACTIVITY_STATUS_LABELS,
  ACTIVITY_SOURCE_LABELS,
  buildActivityLogsCsv,
  fetchWorkspaceActivityLogs,
  formatActivityTimestamp,
  recordWorkspaceActivity
} from '../../core/activity-log.js?v=20261124-hrga-workspace-22';
import {
  AGENT_MODULE_CATALOG,
  loadAgentControlBundle,
  saveAgentControlState,
  saveAgentModulePolicy,
  createAgentToken,
  revokeAgentToken
} from '../../core/agent-control.js?v=20261124-hrga-workspace-22';
import {
  OPS_SETTINGS_KEY,
  STATIONERY_DEPTS_KEY,
  DEFAULT_OPS_SETTINGS,
  DEFAULT_WEEKDAY_OVERTIME_TARIFF,
  DEFAULT_HOLIDAY_OVERTIME_TARIFF,
  STAFF_ATTENDANCE_CODE_ORDER,
  DEFAULT_STAFF_CODEBOOK,
  esc,
  writeStoredDemoHrmsConfig,
  buildFallbackStationeryDepts,
  saveStoredDepartments,
  loadOpsState,
  invalidateOpsStateCache,
  invalidateOpsDomain,
  invalidateStaffRpcCaches,
  invalidateDriverPayrollCache,
  invalidatePaWorkspaceCaches,
  getStaffCalcSettingsSig,
  getDriverCalcSettingsSig,
  getPaCalcSettingsSig,
  getStationeryCalcSettingsSig,
  saveDemoOpsState,
  syncOpsStateCache,
  getAllKnownEmployees,
  showInlineBanner,
  isMissingOpsRpcError,
  safeRpcCall,
  loadPaEvaluatorMappings,
  savePaEvaluatorMappings,
  invalidatePaEvaluatorMappingsCache,
  bindDebouncedInput,
  enqueueOutboxMutation,
  flushOutboxQueue
} from './ops-core.js?v=20261124-hrga-workspace-22';
import {
  cacheDeleteByPrefix,
  broadcastCacheInvalidation
} from '../../core/data-store.js?v=20261124-hrga-workspace-22';

export async function renderOpsSettingsView(host, ctx) {
  const state = await loadOpsState(ctx, false, { domain: 'settings' });
  const s = state.settings;
  const ws = s.attendance.workSchedules;
  const sig = s.driver.signatories;
  const hrmsCfg = normalizeHrmsConnectorConfig(state.hrmsConfig || {});
  const employees = getAllKnownEmployees(ctx)
    .filter(e => isEmployeeActive(e))
    .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')));
  const rawTab = String(host.dataset.opsSetTab || 'schedules').trim();
  const tabAlias = { hrms: 'integrations', cuti: 'codebook' };
  const activeTab = tabAlias[rawTab] || rawTab || 'schedules';
  const activeRepExclTab = host.dataset.opsRepExclTab || REPORT_EXCLUSION_KEYS[0].key;
  const repExclState = normalizeReportExclusions(s.attendance.reportExclusions || {});
  const totalRepExclCount = REPORT_EXCLUSION_KEYS.reduce((sum, meta) => sum + (repExclState[meta.key]?.length || 0), 0);
  const reholzCfg = s.reholz || { enabled: true, readerEmployeeId: '', readerPin: '', readerEmail: '', readerPassword: '' };
  const reholzEmpVal = reholzCfg.readerEmployeeId || reholzCfg.readerEmail || '';
  const reholzPinVal = reholzCfg.readerPin ?? reholzCfg.readerPassword ?? '';
  const effectiveMealExceptions = (!s.attendance.mealExceptionsManaged &&
    s.attendance.exemptReholzSurabayaFromMeal !== false &&
    !(s.attendance.mealExceptions || []).length)
    ? buildDefaultReholzSurabayaMealExceptions(employees)
    : (s.attendance.mealExceptions || []);
  const effectiveMealTitikGroups = normalizeMealTitikGroups(s.attendance.mealTitikGroups, DEFAULT_MEAL_TITIK_GROUPS);
  const codeMappings = getAttendanceCodeMappings(s);
  const reholzUnknownTarget = s.attendance.reholzUnknownCodeTarget || DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET;

  let baseEmpOptionsHtml = null;
  const getBaseEmpOptionsHtml = () => {
    if (baseEmpOptionsHtml !== null) return baseEmpOptionsHtml;
    baseEmpOptionsHtml = '<option value="">-- Pilih dari Employee Directory --</option>' + employees.map(e =>
      `<option value="${esc(e.employee_no)}" data-name="${esc(e.full_name)}" data-pos="${esc(e.position || '')}" title="${esc(formatCompanyEntityName(e.company_entity || ''))}">${esc(e.full_name)} (${esc(e.employee_no)} · ${esc(normalizeCompanyEntity(e.company_entity || ''))} · ${esc(e.home_base || 'PASURUAN')})</option>`
    ).join('');
    return baseEmpOptionsHtml;
  };
  const empByCompactNikAll = new Map(employees.map(e => [compactNik(e.employee_no || ''), e]));
  const empOptions = (selectedNik = '') => {
    const base = getBaseEmpOptionsHtml();
    const normSel = compactNik(selectedNik);
    if (!normSel) return base;
    const matched = empByCompactNikAll.get(normSel);
    if (!matched) return base;
    const needle = `value="${esc(matched.employee_no)}"`;
    return base.replace(needle, `${needle} selected`);
  };
  const activateLazySearchableSelect = sel => {
    if (!sel || sel._searchable || !sel.dataset?.searchablePh) return sel?._searchable || null;
    const ph = sel.dataset.searchablePh;
    delete sel.dataset.searchablePh;
    return enhanceSearchableSelect(sel, { placeholder: ph });
  };

  const buildMealExcRowHtml = (mex = {}) => `
    <tr class="meal-exc-row" data-auto-rule="${esc(mex.autoRule || '')}">
      <td><select class="input meal-exc-emp" data-searchable-ph="Ketik NIK / nama karyawan…">${empOptions(mex.employee_no || '')}</select></td>
      <td>
        <select class="input meal-exc-mode">
          <option value="none" ${mex.mode !== 'custom_amount' ? 'selected' : ''}>Tidak Dapat (Rp 0)</option>
          <option value="custom_amount" ${mex.mode === 'custom_amount' ? 'selected' : ''}>Nominal Khusus</option>
        </select>
      </td>
      <td><input type="number" min="0" class="input meal-exc-wd" value="${mex.mode === 'custom_amount' ? (mex.weekdayAmount ?? 0) : 0}" ${mex.mode !== 'custom_amount' ? 'disabled' : ''}></td>
      <td><input type="number" min="0" class="input meal-exc-sat" value="${mex.mode === 'custom_amount' ? (mex.saturdayAmount ?? 0) : 0}" ${mex.mode !== 'custom_amount' ? 'disabled' : ''}></td>
      <td>
        <label class="ops-check" style="margin:0;white-space:nowrap">
          <input type="checkbox" class="meal-exc-ekstra" ${mex.includeEkstraMeal ? 'checked' : ''}>
          <span>Tetap dapat OT</span>
        </label>
      </td>
      <td>
        <label class="ops-check" style="margin:0;white-space:nowrap">
          <input type="checkbox" class="meal-exc-att" ${mex.excludeAttendance ? 'checked' : ''}>
          <span>Kecualikan Absen</span>
        </label>
      </td>
      <td><input type="text" class="input meal-exc-reason" value="${esc(mex.reason || '')}" placeholder="Contoh: Tunjangan makan bulanan"></td>
      <td><button type="button" class="btn btn-sm btn-secondary meal-exc-del">Hapus</button></td>
    </tr>
  `;

  const buildMealTitikRowHtml = (grp = {}) => `
    <tr class="meal-titik-row">
      <td style="width:240px;vertical-align:top"><input type="text" class="input meal-titik-name" value="${esc(grp.name || '')}" placeholder="Contoh: HR&GA"></td>
      <td><textarea class="input meal-titik-members" rows="2" placeholder="Nama karyawan (pisah baris baru atau koma)">${esc((grp.members || []).join(', '))}</textarea></td>
      <td style="width:90px;vertical-align:top"><button type="button" class="btn btn-sm btn-secondary meal-titik-del">Hapus</button></td>
    </tr>
  `;

  const renderSigSelector = (prefix, roleLabel, nikVal, nameVal, titleVal) => `
    <div class="ops-sig-editor-box">
      <label class="ops-field"><span>Label Kolom</span><input type="text" class="input" id="${prefix}-label" value="${esc(roleLabel)}"></label>
      <label class="ops-field"><span>Pilih Karyawan (Directory)</span>
        <select class="input ops-sig-emp-pick" data-target-prefix="${prefix}" data-searchable-ph="Cari NIK / nama karyawan…">
          ${empOptions(nikVal)}
        </select>
      </label>
      <label class="ops-field"><span>Nama Penandatangan</span><input type="text" class="input" id="${prefix}-name" value="${esc(nameVal)}"></label>
      <label class="ops-field"><span>Jabatan Cetak</span><input type="text" class="input" id="${prefix}-title" value="${esc(titleVal)}"></label>
      <input type="hidden" id="${prefix}-nik" value="${esc(nikVal)}">
    </div>
  `;

  const buildRepExclRowHtml = (repKey, item = {}) => `
    <tr class="rep-excl-row" data-rep-key="${esc(repKey)}" data-emp-nik="${esc(item.employee_no || '')}" data-emp-name="${esc(item.full_name || '')}">
      <td class="nowrap"><code>${esc(item.employee_no || '-')}</code></td>
      <td class="nowrap"><b>${esc(item.full_name || '-')}</b></td>
      <td><input type="text" class="input rep-excl-reason" value="${esc(item.reason || '')}" placeholder="Alasan pengecualian"></td>
      <td><button type="button" class="btn btn-sm btn-secondary rep-excl-del">Hapus</button></td>
    </tr>
  `;

  const SETTINGS_PANEL_BUILDERS = {
    schedules: () => `
            <div class="card ops-card">
              <h3>Jadwal Kerja Standar</h3>
              <div class="ops-schedule-blocks" style="margin-top:12px">
                <div class="ops-subbox">
                  <h4>1. Home Base Pasuruan</h4>
                  <div class="ops-form-grid">
                    <label class="ops-field"><span>Senin – Jumat Masuk</span><input id="ws-pas-wd-s" type="time" class="input" value="${esc(ws.pasuruan.weekdayStart)}"></label>
                    <label class="ops-field"><span>Senin – Jumat Pulang</span><input id="ws-pas-wd-e" type="time" class="input" value="${esc(ws.pasuruan.weekdayEnd)}"></label>
                    <label class="ops-field"><span>Sabtu Masuk</span><input id="ws-pas-sat-s" type="time" class="input" value="${esc(ws.pasuruan.saturdayStart)}"></label>
                    <label class="ops-field"><span>Sabtu Pulang</span><input id="ws-pas-sat-e" type="time" class="input" value="${esc(ws.pasuruan.saturdayEnd)}"></label>
                  </div>
                </div>
                <div class="ops-subbox">
                  <h4>2. Home Base Surabaya &amp; Jakarta</h4>
                  <div class="ops-form-grid">
                    <label class="ops-field"><span>Senin – Jumat Masuk</span><input id="ws-sby-wd-s" type="time" class="input" value="${esc(ws.surabayaJakarta.weekdayStart)}"></label>
                    <label class="ops-field"><span>Senin – Jumat Pulang</span><input id="ws-sby-wd-e" type="time" class="input" value="${esc(ws.surabayaJakarta.weekdayEnd)}"></label>
                    <label class="ops-field"><span>Sabtu Masuk</span><input id="ws-sby-sat-s" type="time" class="input" value="${esc(ws.surabayaJakarta.saturdayStart)}"></label>
                    <label class="ops-field"><span>Sabtu Pulang</span><input id="ws-sby-sat-e" type="time" class="input" value="${esc(ws.surabayaJakarta.saturdayEnd)}"></label>
                  </div>
                </div>
              </div>
            </div>

            <div class="card ops-card">
              <div class="ops-head">
                <div><h3>Jadwal Khusus Per Personil</h3></div>
                <button type="button" class="btn btn-sm btn-secondary" id="ws-kiln-add">+ Tambah Jadwal Khusus</button>
              </div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Karyawan</th><th>Sen–Jum Masuk</th><th>Sen–Jum Pulang</th><th>Sabtu Masuk</th><th>Sabtu Pulang</th><th>Catatan</th><th>Aksi</th></tr></thead>
                  <tbody id="ws-kiln-tbody">
                    ${ws.kilnDryPersonnel.length ? ws.kilnDryPersonnel.map((k, idx) => `
                      <tr class="ws-kiln-row" data-idx="${idx}">
                        <td><select class="input ws-kiln-emp" data-searchable-ph="Ketik NIK / nama karyawan…">${empOptions(k.employee_no)}</select></td>
                        <td><input type="time" class="input ws-kiln-wds" value="${esc(k.weekdayStart)}"></td>
                        <td><input type="time" class="input ws-kiln-wde" value="${esc(k.weekdayEnd)}"></td>
                        <td><input type="time" class="input ws-kiln-ss" value="${esc(k.saturdayStart)}"></td>
                        <td><input type="time" class="input ws-kiln-se" value="${esc(k.saturdayEnd)}"></td>
                        <td><input type="text" class="input ws-kiln-note" value="${esc(k.notes || '')}" placeholder="Catatan"></td>
                        <td><button type="button" class="btn btn-sm btn-secondary ws-kiln-del">Hapus</button></td>
                      </tr>
                    `).join('') : '<tr class="ws-kiln-empty"><td colspan="7" class="empty">Belum ada jadwal khusus.</td></tr>'}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card ops-card">
              <div class="ops-head">
                <div><h3>Pengecualian Jadwal Manual</h3></div>
                <button type="button" class="btn btn-sm btn-secondary" id="ws-exc-add">+ Tambah Pengecualian</button>
              </div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Karyawan</th><th>Label Home Base</th><th>Sen–Jum Masuk</th><th>Sen–Jum Pulang</th><th>Sabtu Masuk</th><th>Sabtu Pulang</th><th>Alasan</th><th>Aksi</th></tr></thead>
                  <tbody id="ws-exc-tbody">
                    ${ws.manualExceptions.length ? ws.manualExceptions.map(ex => `
                      <tr class="ws-exc-row">
                        <td><select class="input ws-exc-emp" data-searchable-ph="Ketik NIK / nama karyawan…">${empOptions(ex.employee_no)}</select></td>
                        <td><input type="text" class="input ws-exc-hb" value="${esc(ex.homeBase || 'Pengecualian Manual')}"></td>
                        <td><input type="time" class="input ws-exc-wds" value="${esc(ex.weekdayStart)}"></td>
                        <td><input type="time" class="input ws-exc-wde" value="${esc(ex.weekdayEnd)}"></td>
                        <td><input type="time" class="input ws-exc-ss" value="${esc(ex.saturdayStart)}"></td>
                        <td><input type="time" class="input ws-exc-se" value="${esc(ex.saturdayEnd)}"></td>
                        <td><input type="text" class="input ws-exc-reason" value="${esc(ex.reason || '')}" placeholder="Alasan"></td>
                        <td><button type="button" class="btn btn-sm btn-secondary ws-exc-del">Hapus</button></td>
                      </tr>
                    `).join('') : '<tr class="ws-exc-empty"><td colspan="8" class="empty">Belum ada pengecualian manual.</td></tr>'}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card ops-card">
              <h3>Parameter Kehadiran &amp; Cutoff Payroll</h3>
              <div class="ops-form-grid" style="margin-top:10px">
                <label class="ops-field"><span>Batas Terlambat (&ge; N mnt dr masuk)</span><input id="set-att-late-min" type="number" class="input" value="${s.attendance.lateThresholdMinutes}"></label>
                <label class="ops-field"><span>Batas Pulang Awal PA (&ge; N mnt sblm pulang)</span><input id="set-att-early-min" type="number" class="input" value="${s.attendance.earlyLeaveThresholdMinutes}"></label>
                <label class="ops-field"><span>Prioritas Jika T &amp; PA Bersamaan</span>
                  <select id="set-att-late-pa-prio" class="input">
                    <option value="T" ${s.attendance.lateAndEarlyPriority === 'T' ? 'selected' : ''}>Terlambat (T) Didahulukan</option>
                    <option value="PA" ${s.attendance.lateAndEarlyPriority === 'PA' ? 'selected' : ''}>Pulang Awal (PA) Didahulukan</option>
                  </select>
                </label>
                <label class="ops-field"><span>Batas Tepat Waktu Mitra</span><input id="set-att-mitra-late" type="text" class="input" value="${esc(addMinutesToScheduleCutoff(ws.pasuruan.weekdayStart, s.attendance.lateThresholdMinutes))}"></label>
                <label class="ops-field"><span>Batas Tepat Waktu Radin (HH:MM:SS)</span><input id="set-att-radin-late" type="text" class="input" value="${esc(s.attendance.radinLateCutoffTime)}"></label>
                <label class="ops-field"><span>Hari Mulai Cutoff Payroll Staff</span><input id="set-att-start" type="number" class="input" value="${s.attendance.cutoffStartDay}"></label>
                <label class="ops-field"><span>Hari Akhir Cutoff Payroll Staff</span><input id="set-att-end" type="number" class="input" value="${s.attendance.cutoffEndDay}"></label>
                <label class="ops-field"><span>Basis Hari Kerja</span><input id="set-att-basis" type="number" class="input" value="${s.attendance.workingDaysBasis}"></label>
                <label class="ops-field"><span>Batas Maks Hari Dibayar</span><input id="set-att-cap" type="number" class="input" value="${s.attendance.maxPaidDaysCap}"></label>
                <label class="ops-field"><span>Bobot Potongan Terlambat (T)</span><input id="set-att-tweight" type="number" step="0.05" class="input" value="${s.attendance.latePenaltyWeight}"></label>
                <label class="ops-field"><span>Kredit Masuk Hari Libur</span><input id="set-att-hweight" type="number" step="0.05" class="input" value="${s.attendance.holidayCreditWeight}"></label>
                <label class="ops-field"><span>Ambang SP (Rasio Ketidakhadiran)</span><input id="set-att-warn" type="number" step="0.01" class="input" value="${s.attendance.warningAbsenceThreshold}"></label>
                <label class="ops-field"><span>Default Hari Tanpa Tap</span>
                  <select id="set-att-nopunch" class="input">
                    <option value="PERLU_PEMERIKSAAN_HR" ${s.attendance.autoMarkNoPunchAs === 'PERLU_PEMERIKSAAN_HR' ? 'selected' : ''}>Perlu Penyesuaian HR</option>
                    <option value="A" ${s.attendance.autoMarkNoPunchAs === 'A' ? 'selected' : ''}>Mangkir (A) Otomatis</option>
                    <option value="L" ${s.attendance.autoMarkNoPunchAs === 'L' ? 'selected' : ''}>Diliburkan (L) Otomatis</option>
                  </select>
                </label>
                <label class="ops-check"><input id="set-att-exempt-drv" type="checkbox" ${s.attendance.exemptDriverLateFlag ? 'checked' : ''}> <span>Kecualikan Driver dari flag Terlambat (T)</span></label>
                <label class="ops-check"><input id="set-att-lock-rev" type="checkbox" ${s.attendance.preserveConfirmedReviews ? 'checked' : ''}> <span>Kunci penyesuaian HR terkonfirmasi</span></label>
              </div>
            </div>
    `,
    meal: () => `
            <div class="card ops-card">
              <h3>Parameter Uang Makan &amp; Ekstra Meal Lembur</h3>
              <div class="ops-form-grid" style="margin-top:10px">
                <label class="ops-field"><span>Batas Hangus Uang Makan (&ge; N mnt)</span><input id="set-att-meal-min" type="number" class="input" value="${s.attendance.mealThresholdMinutes}"></label>
                <label class="ops-field"><span>Tarif Uang Makan Sen–Jum (Rp)</span><input id="set-att-meal-amt" type="number" class="input" value="${s.attendance.mealAllowanceAmount}"></label>
                <label class="ops-field"><span>Jam Min Pulang Sen–Jum Dapat Makan</span><input id="set-att-early-meal-cut" type="time" class="input" value="${esc(s.attendance.earlyLeaveMealCutoffTime || '15:00')}"></label>
                <label class="ops-field"><span>Jam Min Pulang Sabtu Dapat Makan</span><input id="set-att-sat-meal-cut" type="time" class="input" value="${esc(s.attendance.saturdayMealCutoffTime || '15:00')}"></label>
                <label class="ops-field"><span>Tarif Uang Makan Sabtu (Rp)</span><input id="set-att-sat-meal-amt" type="number" class="input" value="${s.attendance.saturdayMealAllowanceAmount ?? 7500}"></label>
                <label class="ops-field"><span>Tarif Uang Makan Hari Libur (Rp)</span><input id="set-att-hol-meal-amt" type="number" class="input" value="${s.attendance.holidayMealAmount ?? 10000}"></label>
                <label class="ops-field"><span>Min Jam OT Ekstra Meal (jam)</span><input id="set-att-em-min-hrs" type="number" step="0.5" min="0.5" max="12" class="input" value="${s.attendance.ekstraMealMinHours ?? 2}"></label>
                <label class="ops-field"><span>Mulai Hitung Ekstra Meal Sen–Jum</span><input id="set-att-em-wd-start" type="time" class="input" value="${esc(s.attendance.ekstraMealWeekdayStartTime || '17:00')}"></label>
                <label class="ops-field"><span>Mulai Hitung Ekstra Meal Sabtu</span><input id="set-att-em-sat-start" type="time" class="input" value="${esc(s.attendance.ekstraMealSaturdayStartTime || '15:00')}"></label>
                <label class="ops-field"><span>Ekstra Meal OT 2 Jam Ke-1 (Rp)</span><input id="set-att-em-1" type="number" class="input" value="${s.attendance.ekstraMealFirst2hAmount ?? 6000}"></label>
                <label class="ops-field"><span>Ekstra Meal OT 2 Jam Ke-2 (Rp)</span><input id="set-att-em-2" type="number" class="input" value="${s.attendance.ekstraMealSecond2hAmount ?? 6000}"></label>
                <label class="ops-field"><span>Ekstra Meal OT 2 Jam Ke-3 (Rp)</span><input id="set-att-em-3" type="number" class="input" value="${s.attendance.ekstraMealThird2hAmount ?? 8000}"></label>
                <label class="ops-field"><span>Ekstra Meal OT 2 Jam Ke-4+ (Rp)</span><input id="set-att-em-4" type="number" class="input" value="${s.attendance.ekstraMealNext2hAmount ?? 10000}"></label>
                <label class="ops-field"><span>Hari Mulai Periode Uang Makan</span>
                  <select id="set-att-meal-start" class="input">
                    <option value="5" ${Number(s.attendance.mealPeriodStartDay) === 5 ? 'selected' : ''}>Jumat (Jumat s/d Kamis)</option>
                    <option value="1" ${Number(s.attendance.mealPeriodStartDay) === 1 ? 'selected' : ''}>Senin (Senin s/d Minggu)</option>
                    <option value="6" ${Number(s.attendance.mealPeriodStartDay) === 6 ? 'selected' : ''}>Sabtu</option>
                    <option value="0" ${Number(s.attendance.mealPeriodStartDay) === 0 ? 'selected' : ''}>Minggu</option>
                  </select>
                </label>
                <label class="ops-field"><span>Panjang Siklus Uang Makan (hari)</span><input id="set-att-meal-len" type="number" min="1" max="14" class="input" value="${s.attendance.mealPeriodLengthDays}"></label>
                <label class="ops-check"><input id="set-att-meal-enabled" type="checkbox" ${s.attendance.mealAllowanceEnabled !== false ? 'checked' : ''}> <span>Aktifkan Uang Makan Reguler</span></label>
                <label class="ops-check"><input id="set-att-early-meal-enabled" type="checkbox" ${s.attendance.earlyLeaveMealForfeitEnabled !== false ? 'checked' : ''}> <span>Sen–Jum pulang &lt; batas jam hanguskan uang makan</span></label>
                <label class="ops-check"><input id="set-att-sat-meal-enabled" type="checkbox" ${s.attendance.saturdayMealEnabled !== false ? 'checked' : ''}> <span>Aktifkan Uang Makan Hari Sabtu</span></label>
                <label class="ops-check"><input id="set-att-sat-meal-req-cut" type="checkbox" ${s.attendance.saturdayMealRequireCutoff !== false ? 'checked' : ''}> <span>Sabtu wajib pulang &ge; jam batas</span></label>
                <label class="ops-check"><input id="set-att-hol-meal-enabled" type="checkbox" ${s.attendance.holidayMealEnabled ? 'checked' : ''}> <span>Dapat Uang Makan saat masuk Hari Libur</span></label>
                <label class="ops-check"><input id="set-att-meal-req-out" type="checkbox" ${s.attendance.mealRequireCheckout ? 'checked' : ''}> <span>Wajib memiliki tap pulang untuk Uang Makan</span></label>
                <label class="ops-check"><input id="set-att-em-enabled" type="checkbox" ${s.attendance.ekstraMealEnabled !== false ? 'checked' : ''}> <span>Aktifkan Ekstra Meal Lembur (OT)</span></label>
                <label class="ops-check"><input id="set-att-exempt-reholz-sby" type="checkbox" ${s.attendance.exemptReholzSurabayaFromMeal !== false ? 'checked' : ''}> <span>Kecualikan Semua Reholz Surabaya dari Uang Makan</span></label>
                <label class="ops-check"><input id="set-att-meal-manual-h" type="checkbox" ${s.attendance.mealAutoOnManualHadir ? 'checked' : ''}> <span>Otomatis Uang Makan saat manual H tanpa tap</span></label>
              </div>
            </div>

            <div class="card ops-card">
              <div class="ops-head" style="margin-bottom:8px">
                <div><h3>Pengecualian Uang Makan Per Karyawan</h3></div>
                <button type="button" class="btn btn-sm btn-secondary" id="meal-exc-add">+ Tambah Pengecualian</button>
              </div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Karyawan</th><th>Aturan Khusus</th><th>Nominal Sen–Jum (Rp)</th><th>Nominal Sabtu (Rp)</th><th>Ekstra Meal OT</th><th>Absen</th><th>Alasan / Catatan</th><th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody id="meal-exc-tbody">
                    ${effectiveMealExceptions.length ? effectiveMealExceptions.map(mex => buildMealExcRowHtml(mex)).join('') : '<tr class="meal-exc-empty"><td colspan="8" class="empty">Belum ada pengecualian uang makan.</td></tr>'}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card ops-card">
              <h3>Adjust Manual Uang Makan</h3>
              <div class="ops-form-grid" style="margin-top:8px">
                <label class="ops-field"><span>Karyawan</span><select id="meal-ov-emp" class="input" data-searchable-ph="Ketik NIK / nama karyawan…">${empOptions('')}</select></label>
                <label class="ops-field"><span>Tanggal</span><input id="meal-ov-date" type="date" class="input" value="${esc(getLocalTodayIso())}"></label>
                <label class="ops-field"><span>Status Uang Makan</span>
                  <select id="meal-ov-eligible" class="input">
                    <option value="true">Berikan Uang Makan (Override Ya)</option>
                    <option value="false">Cabut Uang Makan (Override Tidak)</option>
                  </select>
                </label>
                <label class="ops-field"><span>Alasan Manual</span><input id="meal-ov-reason" type="text" class="input" placeholder="Tugas luar pagi / Finger error"></label>
                <div class="ops-field ops-field-end"><button type="button" class="btn btn-sm btn-secondary" id="meal-ov-add">Simpan Adjust Uang Makan</button></div>
              </div>
              ${state.staffMealOverrides?.length ? `
                <div class="table-wrap" style="margin-top:8px">
                  <table>
                    <thead><tr><th>Tanggal</th><th>NIK</th><th>Nama</th><th>Status</th><th>Alasan</th><th>Aksi</th></tr></thead>
                    <tbody>
                      ${state.staffMealOverrides.map(m => `
                        <tr>
                          <td data-sort-value="${esc(m.work_date || '')}">${esc(formatDmyDash(m.work_date))}</td>
                          <td><code>${esc(m.employee_no)}</code></td>
                          <td>${esc(m.employee_name)}</td>
                          <td>${m.eligible ? '<span class="pill green">Dapat Uang Makan</span>' : '<span class="pill danger">Tidak Dapat</span>'}</td>
                          <td>${esc(m.reason || '-')}</td>
                          <td><button type="button" class="btn btn-sm btn-secondary meal-ov-del" data-id="${esc(m.id)}">Hapus</button></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              ` : ''}
            </div>

            <div class="card ops-card">
              <div class="ops-head" style="margin-bottom:8px">
                <div><h3>Titik Pembagian Uang Makan</h3></div>
                <button type="button" class="btn btn-sm btn-secondary" id="meal-titik-add">+ Tambah Titik</button>
              </div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Nama Titik Pembagian</th><th>Daftar Nama Karyawan</th><th>Aksi</th></tr></thead>
                  <tbody id="meal-titik-tbody">
                    ${effectiveMealTitikGroups.length ? effectiveMealTitikGroups.map(grp => buildMealTitikRowHtml(grp)).join('') : '<tr class="meal-titik-empty"><td colspan="3" class="empty">Belum ada Titik Pembagian.</td></tr>'}
                  </tbody>
                </table>
              </div>
            </div>
    `,
    reportExclusions: () => `
            <div class="card ops-card">
              <div class="ops-head">
                <div><h3>Pengecualian Karyawan Per Report</h3></div>
              </div>
              <div class="rep-excl-subtabs" role="tablist">
                ${REPORT_EXCLUSION_KEYS.map(meta => `
                  <button type="button" class="rep-excl-tab ${activeRepExclTab === meta.key ? 'active' : ''}" data-rep-excl-tab="${esc(meta.key)}">
                    <span>${esc(meta.label)}</span>
                    <span class="rep-excl-count" data-rep-excl-count="${esc(meta.key)}">${repExclState[meta.key]?.length || 0}</span>
                  </button>
                `).join('')}
              </div>

              ${REPORT_EXCLUSION_KEYS.map(meta => {
                const list = repExclState[meta.key] || [];
                return `
                  <div class="${activeRepExclTab === meta.key ? '' : 'hidden'}" data-rep-excl-panel="${esc(meta.key)}">
                    <div class="rep-excl-quickbar">
                      <label class="ops-field">
                        <span>Karyawan (Semua Staff &amp; Driver)</span>
                        <select id="rep-excl-pick-${esc(meta.key)}" class="input rep-excl-emp-pick" data-searchable-ph="Ketik NIK / nama karyawan…">${empOptions('')}</select>
                      </label>
                      <label class="ops-field">
                        <span>Alasan / Catatan</span>
                        <input id="rep-excl-reason-inp-${esc(meta.key)}" type="text" class="input" placeholder="Opsional">
                      </label>
                      <div class="ops-field ops-field-end">
                        <button type="button" class="btn btn-primary rep-excl-add" data-rep-key="${esc(meta.key)}">+ Kecualikan</button>
                      </div>
                    </div>
                    <div class="table-wrap">
                      <table>
                        <thead><tr><th>NIK</th><th>Nama Karyawan</th><th>Alasan / Catatan</th><th>Aksi</th></tr></thead>
                        <tbody id="rep-excl-tbody-${esc(meta.key)}">
                          ${list.length
                            ? list.map(item => buildRepExclRowHtml(meta.key, item)).join('')
                            : `<tr class="rep-excl-empty"><td colspan="4" class="empty">Belum ada karyawan dikecualikan pada ${esc(meta.label)}.</td></tr>`}
                        </tbody>
                      </table>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <div class="card ops-card">
              <div class="ops-head" style="margin-bottom:8px">
                <div><h3>Pengecualian Global (Semua Absensi &amp; Antrian HR)</h3></div>
                <button type="button" class="btn btn-sm btn-secondary" id="att-excl-add">+ Tambah Pengecualian</button>
              </div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Karyawan</th><th>Alasan / Jabatan</th><th>Aksi</th></tr></thead>
                  <tbody id="att-excl-tbody">
                    ${(s.attendance.excludedEmployees || []).length ? (s.attendance.excludedEmployees || []).map(ex => `
                      <tr class="att-excl-row">
                        <td><select class="input att-excl-emp" data-searchable-ph="Ketik NIK / nama karyawan…">${empOptions(ex.employee_no || '')}</select></td>
                        <td><input type="text" class="input att-excl-reason" value="${esc(ex.reason || '')}" placeholder="Contoh: Direktur"></td>
                        <td><button type="button" class="btn btn-sm btn-secondary att-excl-del">Hapus</button></td>
                      </tr>
                    `).join('') : '<tr class="att-excl-empty"><td colspan="3" class="empty">Belum ada pengecualian global.</td></tr>'}
                  </tbody>
                </table>
              </div>
            </div>
    `,
    driver: () => `
        <div class="card ops-card">
          <h3>Aturan Driver, Jam Normal, Lembur &amp; Potongan BPJS</h3>
          <div class="ops-form-grid">
            <label class="ops-field"><span>Filter Jabatan Driver</span><input id="set-drv-pos" type="text" class="input" value="${esc(s.driver.requiredPositionKeyword)}"></label>
            <label class="ops-field"><span>Daftar Nama Dikecualikan (pisah koma)</span><input id="set-drv-excl" type="text" class="input" value="${esc(s.driver.excludedDriverNames.join(', '))}"></label>
            <label class="ops-field"><span>Jam Normal Senin–Jumat</span><input id="set-drv-wd-norm" type="number" class="input" value="${s.driver.weekdayNormalHours}"></label>
            <label class="ops-field"><span>Jam Normal Sabtu</span><input id="set-drv-sat-norm" type="number" class="input" value="${s.driver.saturdayNormalHours}"></label>
            <label class="ops-field"><span>Upah Bulanan Dasar (Rp)</span><input id="set-drv-monthly" type="number" class="input" value="${s.driver.defaultMonthlyWage}"></label>
            <label class="ops-field"><span>Pembagi Hari Kerja</span><input id="set-drv-div" type="number" class="input" value="${s.driver.workingDayDivisor}"></label>
            <label class="ops-field"><span>Upah Harian (=147.000)</span><input id="set-drv-daily" type="number" class="input" value="${s.driver.defaultDailyWage}"></label>
            <label class="ops-field"><span>Potongan BPJS (Rp)</span><input id="set-drv-bpjs" type="number" class="input" value="${s.driver.bpjsDefaultAmount}"></label>
            <label class="ops-field"><span>Aturan Periode Potongan BPJS</span>
              <select id="set-drv-bpjs-rule" class="input">
                <option value="period2_only" ${s.driver.bpjsPeriodRule === 'period2_only' ? 'selected' : ''}>Periode 16 – Akhir Bulan Saja</option>
                <option value="always" ${s.driver.bpjsPeriodRule === 'always' ? 'selected' : ''}>Semua Periode (P1 &amp; P2)</option>
                <option value="none" ${s.driver.bpjsPeriodRule === 'none' ? 'selected' : ''}>Tidak Dipotong</option>
              </select>
            </label>
            <label class="ops-field"><span>Potong Istirahat jika OT &gt; (jam)</span><input id="set-drv-brk-thr" type="number" step="0.5" class="input" value="${s.driver.overtimeBreakThresholdHours}"></label>
            <label class="ops-field"><span>Durasi Potongan Istirahat (jam)</span><input id="set-drv-brk-ded" type="number" step="0.5" class="input" value="${s.driver.overtimeBreakDeductionHours}"></label>
            <label class="ops-field"><span>Pembulatan Total Lembur Harian</span>
              <select id="set-drv-ot-step" class="input">
                <option value="0.25" ${Number(s.driver.overtimeRoundStepHours) === 0.25 ? 'selected' : ''}>Kelipatan 0,25 jam</option>
                <option value="0.5" ${Number(s.driver.overtimeRoundStepHours) === 0.5 ? 'selected' : ''}>Kelipatan 0,5 jam</option>
                <option value="1" ${Number(s.driver.overtimeRoundStepHours) === 1 ? 'selected' : ''}>Kelipatan 1 jam</option>
              </select>
            </label>
            <label class="ops-field"><span>Kelipatan Pembagian Lembur / Dept</span>
              <select id="set-drv-ot-dept-step" class="input">
                <option value="0.25" ${Number(s.driver.overtimeDeptRoundStepHours) === 0.25 ? 'selected' : ''}>Kelipatan 0,25 jam</option>
                <option value="0.5" ${Number(s.driver.overtimeDeptRoundStepHours) === 0.5 ? 'selected' : ''}>Kelipatan 0,5 jam</option>
                <option value="1" ${Number(s.driver.overtimeDeptRoundStepHours) === 1 ? 'selected' : ''}>Kelipatan 1 jam</option>
              </select>
            </label>
            <label class="ops-field"><span>Metode Sisa Pembagian Lembur</span>
              <select id="set-drv-ot-dept-mode" class="input">
                <option value="largest_remainder" ${s.driver.overtimeDeptRoundingMode !== 'prioritize_largest' ? 'selected' : ''}>Sisa Terbesar (Proporsional)</option>
                <option value="prioritize_largest" ${s.driver.overtimeDeptRoundingMode === 'prioritize_largest' ? 'selected' : ''}>Prioritaskan Dept Terbesar</option>
              </select>
            </label>
            <label class="ops-field"><span>Lokasi Cetak Laporan</span><input id="set-drv-loc" type="text" class="input" value="${esc(s.driver.reportLocationLabel)}"></label>
            <label class="ops-field"><span>Warna Stabilo Label Section (Summary/Indoor/dll)</span><input id="set-drv-sec-hl" type="color" class="input" value="${esc(s.driver.sectionHighlightColor || '#ffff00')}" style="padding:3px 6px;height:38px"></label>
            <label class="ops-field"><span>Ekstra / 0.5j OT Hari Biasa (&gt;15j)</span><input id="set-drv-wk-ext" type="number" class="input" value="${s.driver.extraWeekdayHalfHourIncrement}"></label>
            <label class="ops-field"><span>Ekstra / 0.5j OT Hari Besar (&gt;12j)</span><input id="set-drv-hol-ext" type="number" class="input" value="${s.driver.extraHolidayHalfHourIncrement}"></label>
            <label class="ops-field"><span>Tarif Uang Makan Driver / Hari Masuk (Rp)</span><input id="set-drv-meal-amt" type="number" class="input" value="${s.driver.driverMealAmount ?? 7500}"></label>
            <label class="ops-check"><input id="set-drv-confirmed" type="checkbox" ${s.driver.payrollRulesConfirmed ? 'checked' : ''}> <span>Aturan Payroll Driver Aktif</span></label>
            <label class="ops-check"><input id="set-drv-ot-dept-conserve" type="checkbox" ${s.driver.overtimeDeptConserveTotal !== false ? 'checked' : ''}> <span>Kunci Total Alokasi Lembur = Total Lembur Absensi</span></label>
            <label class="ops-check"><input id="set-drv-meal-enabled" type="checkbox" ${s.driver.driverMealEnabled !== false ? 'checked' : ''}> <span>Aktifkan Uang Makan Driver</span></label>
            <label class="ops-check"><input id="set-drv-meal-ex-hol" type="checkbox" ${s.driver.driverMealExcludeHolidays !== false && s.driver.driverMealExcludeSaturday !== false ? 'checked' : ''}> <span>Uang Makan Driver Kecuali Hari Sabtu &amp; Hari Libur</span></label>
            <label class="ops-check"><input id="set-drv-meal-single" type="checkbox" ${s.driver.driverMealAllowSinglePunch !== false ? 'checked' : ''}> <span>Absen 1x (Hanya Clock In / Out) Tetap Dapat Uang Makan</span></label>
            <label class="ops-check"><input id="set-drv-ekstra-meal" type="checkbox" ${s.driver.driverEkstraMealEnabled === true ? 'checked' : ''}> <span>Aktifkan Ekstra Meal Driver</span></label>
          </div>
        </div>

        <div class="card ops-card">
          <div class="ops-head">
            <h3>Kode Plotting Time Checksheet</h3>
            <button type="button" class="btn btn-sm btn-secondary" id="drv-plot-add">+ Baris</button>
          </div>
          <div class="table-wrap" style="max-height:280px">
            <table>
              <thead><tr><th style="width:100px">Kode</th><th>Departemen / Label</th><th style="width:90px">Aksi</th></tr></thead>
              <tbody id="drv-plot-tbody">
                ${getDriverPlottingOptions(s).map(p => `
                  <tr class="drv-plot-row">
                    <td><input type="text" maxlength="2" class="input drv-plot-code" value="${esc(p.code)}" style="text-transform:uppercase;text-align:center;font-weight:700" autocomplete="off"></td>
                    <td><input type="text" class="input drv-plot-sec" value="${esc(p.section)}" autocomplete="off"></td>
                    <td><button type="button" class="btn btn-sm btn-secondary drv-plot-del">Hapus</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="ops-schedule-blocks">
          <div class="card ops-card">
            <div class="ops-head">
              <h3>Tabel Tarif Lembur Hari Biasa (Senin–Sabtu)</h3>
              <button type="button" class="btn btn-sm btn-secondary" id="drv-wk-tariff-add">+ Baris</button>
            </div>
            <div class="table-wrap" style="max-height:360px">
              <table>
                <thead><tr><th>Jam Ke</th><th>Nominal (Rp)</th><th>Aksi</th></tr></thead>
                <tbody id="drv-wk-tariff-tbody">
                  ${s.driver.weekdayOvertimeTariff.map(r => `
                    <tr class="drv-wk-row">
                      <td><input type="number" step="0.5" class="input drv-t-hr" value="${r.hours}"></td>
                      <td><input type="number" class="input drv-t-amt" value="${r.amount}"></td>
                      <td><button type="button" class="btn btn-sm btn-secondary drv-t-del">Hapus</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card ops-card">
            <div class="ops-head">
              <h3>Tabel Tarif Lembur Hari Minggu / Besar</h3>
              <button type="button" class="btn btn-sm btn-secondary" id="drv-hol-tariff-add">+ Baris</button>
            </div>
            <div class="table-wrap" style="max-height:360px">
              <table>
                <thead><tr><th>Jam Ke</th><th>Nominal (Rp)</th><th>Aksi</th></tr></thead>
                <tbody id="drv-hol-tariff-tbody">
                  ${s.driver.holidayOvertimeTariff.map(r => `
                    <tr class="drv-hol-row">
                      <td><input type="number" step="0.5" class="input drv-t-hr" value="${r.hours}"></td>
                      <td><input type="number" class="input drv-t-amt" value="${r.amount}"></td>
                      <td><button type="button" class="btn btn-sm btn-secondary drv-t-del">Hapus</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
    `,
    signatories: () => `
        <div class="card ops-card">
          <h3>Penandatangan Laporan Summary Driver (2 Kolom)</h3>
          <div class="ops-schedule-blocks" style="margin-top:10px">
            ${renderSigSelector('sig-sum-l', sig.summary.leftLabel, sig.summary.leftNik, sig.summary.leftName, sig.summary.leftTitle)}
            ${renderSigSelector('sig-sum-r', sig.summary.rightLabel, sig.summary.rightNik, sig.summary.rightName, sig.summary.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <h3>Penandatangan Laporan Driver SUPPORT (3 Kolom — Dibuat, Disetujui, Diketahui)</h3>
          <div class="ops-schedule-blocks-3" style="margin-top:10px">
            ${renderSigSelector('sig-sup-l', sig.support.leftLabel, sig.support.leftNik, sig.support.leftName, sig.support.leftTitle)}
            ${renderSigSelector('sig-sup-m', sig.support.midLabel, sig.support.midNik, sig.support.midName, sig.support.midTitle)}
            ${renderSigSelector('sig-sup-r', sig.support.rightLabel, sig.support.rightNik, sig.support.rightName, sig.support.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <h3>Penandatangan Laporan Driver INDOOR (3 Kolom — Dibuat, Disetujui, Diketahui)</h3>
          <div class="ops-schedule-blocks-3" style="margin-top:10px">
            ${renderSigSelector('sig-ind-l', sig.indoor.leftLabel, sig.indoor.leftNik, sig.indoor.leftName, sig.indoor.leftTitle)}
            ${renderSigSelector('sig-ind-m', sig.indoor.midLabel, sig.indoor.midNik, sig.indoor.midName, sig.indoor.midTitle)}
            ${renderSigSelector('sig-ind-r', sig.indoor.rightLabel, sig.indoor.rightNik, sig.indoor.rightName, sig.indoor.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <h3>Penandatangan Laporan Driver OUTDOOR (3 Kolom — Dibuat, Disetujui, Diketahui)</h3>
          <div class="ops-schedule-blocks-3" style="margin-top:10px">
            ${renderSigSelector('sig-out-l', sig.outdoor.leftLabel, sig.outdoor.leftNik, sig.outdoor.leftName, sig.outdoor.leftTitle)}
            ${renderSigSelector('sig-out-m', sig.outdoor.midLabel, sig.outdoor.midNik, sig.outdoor.midName, sig.outdoor.midTitle)}
            ${renderSigSelector('sig-out-r', sig.outdoor.rightLabel, sig.outdoor.rightNik, sig.outdoor.rightName, sig.outdoor.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <h3>Penandatangan Laporan Driver RADIN (3 Kolom — Dibuat, Disetujui, Diketahui)</h3>
          <div class="ops-schedule-blocks-3" style="margin-top:10px">
            ${renderSigSelector('sig-rad-l', sig.radin.leftLabel, sig.radin.leftNik, sig.radin.leftName, sig.radin.leftTitle)}
            ${renderSigSelector('sig-rad-m', sig.radin.midLabel, sig.radin.midNik, sig.radin.midName, sig.radin.midTitle)}
            ${renderSigSelector('sig-rad-r', sig.radin.rightLabel, sig.radin.rightNik, sig.radin.rightName, sig.radin.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <h3>Penandatangan Time Check Sheet Sopir (2 Kolom)</h3>
          <div class="ops-schedule-blocks" style="margin-top:10px">
            ${renderSigSelector('sig-cs-l', sig.checksheet.leftLabel, sig.checksheet.leftNik, sig.checksheet.leftName, sig.checksheet.leftTitle)}
            ${renderSigSelector('sig-cs-r', sig.checksheet.rightLabel, sig.checksheet.rightNik, sig.checksheet.rightName, sig.checksheet.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <h3>Penandatangan Report Absensi &amp; Uang Makan Staff (2 Kolom)</h3>
          <div class="ops-schedule-blocks" style="margin-top:10px">
            ${renderSigSelector('sig-stf-l', sig.staffReport.leftLabel, sig.staffReport.leftNik, sig.staffReport.leftName, sig.staffReport.leftTitle)}
            ${renderSigSelector('sig-stf-r', sig.staffReport.rightLabel, sig.staffReport.rightNik, sig.staffReport.rightName, sig.staffReport.rightTitle)}
          </div>
        </div>
        <div class="card ops-card">
          <div class="ops-head">
            <h3>Penandatangan Purchase Requisition / ATK (Kiri Dibuat Oleh, Kanan Menyetujui Opsional)</h3>
            <label class="ops-check" style="margin:0">
              <input id="set-stk-pr-show-approved" type="checkbox" ${s.stationery.prConfig.showApprovedSignature ? 'checked' : ''}>
              <span>Tampilkan Tanda Tangan Menyetujui</span>
            </label>
          </div>
          <div class="ops-schedule-blocks" style="margin-top:10px">
            ${renderSigSelector('sig-pr-l', s.stationery.prConfig.preparedLabel, s.stationery.prConfig.defaultPreparedNik, s.stationery.prConfig.defaultPreparedName, s.stationery.prConfig.defaultPreparedTitle)}
            <div id="sig-pr-r-wrap" style="${s.stationery.prConfig.showApprovedSignature ? '' : 'opacity:0.55;'}">
              ${renderSigSelector('sig-pr-r', s.stationery.prConfig.approvedLabel, s.stationery.prConfig.defaultApprovedNik, s.stationery.prConfig.defaultApprovedName, s.stationery.prConfig.defaultApprovedTitle)}
            </div>
          </div>
        </div>
    `,
    codebook: () => `
        <div class="card ops-card">
          <h3>Aturan Kuota &amp; Gerbang Konfirmasi Cuti</h3>
          <div class="ops-form-grid">
            <label class="ops-field"><span>Kuota Cuti Tahunan Default</span><input id="set-cuti-quota" type="number" class="input" value="${s.cuti.defaultAnnualQuota}"></label>
            <label class="ops-field"><span>Potongan Cuti Bersama</span><input id="set-cuti-bersama" type="number" class="input" value="${s.cuti.cutiBersamaDeduction}"></label>
            <label class="ops-field"><span>Ambang Hari Peringatan Pembaruan</span><input id="set-cuti-days" type="number" class="input" value="${s.cuti.confirmationDaysThreshold}"></label>
            <label class="ops-check"><input id="set-cuti-gate" type="checkbox" ${s.cuti.enableConfirmationGate ? 'checked' : ''}> <span>Aktifkan Gerbang Konfirmasi Pembaruan Cuti</span></label>
          </div>
        </div>
        <div class="card ops-card">
          <div class="ops-head">
            <div>
              <h3>Sinkronisasi &amp; Import Data Annual Leave (HRMS / XLSX)</h3>
            </div>
            <div class="ops-actions">
              <button type="button" class="btn btn-secondary" id="set-cuti-pull-hrms">Tarik Cuti HRMS</button>
              <input id="set-cuti-file" type="file" accept=".xls,.xlsx" class="input" style="max-width:240px" aria-label="Import file Cuti.xlsx">
              <button type="button" class="btn btn-primary" id="set-cuti-import">Import XLSX</button>
            </div>
          </div>
          <div id="set-cuti-hrms-progress" class="hrms-progress-wrap hidden" style="margin-top:12px" role="status" aria-live="polite">
            <div class="hrms-progress-head">
              <span id="set-cuti-progress-label" class="hrms-progress-label">Menghubungi Cloud Relay &amp; HRMS…</span>
              <span id="set-cuti-progress-pct" class="hrms-progress-pct">0%</span>
            </div>
            <div class="hrms-progress-track">
              <div id="set-cuti-progress-fill" class="hrms-progress-fill"></div>
            </div>
          </div>
        </div>
        <div class="card ops-card">
          <div class="ops-toolbar" style="justify-content:space-between;align-items:flex-end;gap:12px;margin-bottom:10px">
            <h3 style="margin:0">Kamus &amp; Pemetaan Kode Kehadiran (${ATTENDANCE_CODE_MAPPING_ORDER.length} Kode)</h3>
            <label class="ops-field" style="min-width:250px;margin:0">
              <span>Fallback Kode Reholz Tak Dikenal</span>
              <select id="set-att-reholz-unknown" class="input">
                ${REHOLZ_UNKNOWN_CODE_TARGET_OPTIONS.map(opt => {
                  const lbl = opt === 'RAW' ? 'RAW (Simpan Kode Asli)' : `${opt} — ${s.attendance.codebook?.[opt] || DEFAULT_STAFF_CODEBOOK[opt] || opt}`;
                  return `<option value="${opt}" ${reholzUnknownTarget === opt ? 'selected' : ''}>${esc(lbl)}</option>`;
                }).join('')}
              </select>
            </label>
          </div>
          <div class="table-wrap">
            <table class="tbl tbl-compact">
              <thead>
                <tr>
                  <th style="width:160px">Kode</th>
                  <th style="width:240px">Label</th>
                  <th>Kode Sumber / Alias (Pisah koma)</th>
                </tr>
              </thead>
              <tbody>
                ${ATTENDANCE_CODE_MAPPING_ORDER.map(c => {
                  const hasCodebookInput = STAFF_ATTENDANCE_CODE_ORDER.includes(c) || c === 'OFF';
                  const aliasVal = (codeMappings[c] || DEFAULT_ATTENDANCE_CODE_MAPPINGS[c] || []).join(', ');
                  const placeholderVal = (DEFAULT_ATTENDANCE_CODE_MAPPINGS[c] || [c]).join(', ');
                  return `
                    <tr>
                      <td class="nowrap"><code>${esc(c)}</code></td>
                      <td>${hasCodebookInput
                        ? `<input id="set-att-cb-${c}" type="text" class="input" value="${esc(s.attendance.codebook?.[c] || DEFAULT_STAFF_CODEBOOK[c] || c)}">`
                        : '<span class="muted">Menunggu Persetujuan</span>'
                      }</td>
                      <td><input id="set-att-map-${c}" type="text" class="input" value="${esc(aliasVal)}" placeholder="${esc(placeholderVal)}"></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card ops-card">
          <h3>Kolom &amp; Pengali Rekap Report Attendance</h3>
          <div class="ops-form-grid" style="margin-top:10px">
            <label class="ops-field"><span>Pengali Total POT — L (Diliburkan)</span><input id="set-att-pot-mult" type="number" step="0.05" min="0" max="5" class="input" value="${s.attendance.reportPotMultiplier ?? 0.5}"></label>
            <label class="ops-field"><span>Pengali Total POT — PG (Potong Gaji)</span><input id="set-att-pot-pg-mult" type="number" step="0.05" min="0" max="5" class="input" value="${s.attendance.reportPotPgMultiplier ?? 1}"></label>
            <label class="ops-check"><input id="set-att-rep-inc-h" type="checkbox" ${s.attendance.includeHInReportTotals ? 'checked' : ''}> <span>Tampilkan kolom H pada grup kode Report Absensi</span></label>
            <label class="ops-check"><input id="set-att-rep-sum-pg" type="checkbox" ${s.attendance.reportSummaryShowPg !== false ? 'checked' : ''}> <span>Tampilkan kolom akhir Tot PG (= I)</span></label>
            <label class="ops-check"><input id="set-att-rep-sum-totl" type="checkbox" ${s.attendance.reportSummaryShowTotL !== false ? 'checked' : ''}> <span>Tampilkan kolom akhir Tot L (= 0.5 &times; L)</span></label>
            <label class="ops-check"><input id="set-att-rep-sum-pot" type="checkbox" ${s.attendance.reportSummaryShowPot !== false ? 'checked' : ''}> <span>Tampilkan kolom akhir Tot Pot (= Tot PG + Tot L)</span></label>
          </div>
        </div>
    `,
    stationery: () => `
        <div class="card ops-card">
          <h3>Pengaturan Stationery / ATK, Departemen &amp; Purchase Plan</h3>
          <div class="ops-form-grid">
            <label class="ops-field"><span>Horizon Rencana Pembelian</span>
              <select id="set-stk-horizon" class="input">
                <option value="1w" ${s.stationery.purchaseHorizon === '1w' ? 'selected' : ''}>1 Minggu (7 hari)</option>
                <option value="2w" ${s.stationery.purchaseHorizon === '2w' ? 'selected' : ''}>2 Minggu (14 hari)</option>
                <option value="1m" ${s.stationery.purchaseHorizon === '1m' ? 'selected' : ''}>1 Bulan (30 hari)</option>
              </select>
            </label>
            <label class="ops-field"><span>Faktor Pengaman (Safety Multiplier)</span><input id="set-stk-safety" type="number" step="0.1" class="input" value="${s.stationery.safetyStockMultiplier}"></label>
            <label class="ops-field"><span>Min Qty Fast Moving</span><input id="set-stk-fast-qty" type="number" class="input" value="${s.stationery.fastMovingMinOutQty}"></label>
            <label class="ops-field"><span>Min Frekuensi Fast Moving</span><input id="set-stk-fast-freq" type="number" class="input" value="${s.stationery.fastMovingMinFreq}"></label>
            <label class="ops-field"><span>Mode Skor ATK</span>
              <select id="set-stk-score" class="input">
                <option value="legacy_excel" ${s.stationery.scoringMode === 'legacy_excel' ? 'selected' : ''}>Legacy Excel (Qty + Freq)</option>
                <option value="weighted" ${s.stationery.scoringMode === 'weighted' ? 'selected' : ''}>Weighted (0.6 Qty + 0.4 Freq)</option>
              </select>
            </label>
            <label class="ops-field"><span>Daftar Departemen (Pisah koma)</span><input id="set-stk-slocs" type="text" class="input" value="${esc(s.stationery.canonicalSlocs.join(', '))}"></label>
          </div>
        </div>

        <div class="card ops-card">
          <h3>Aturan Ranking Frequency Otomatis (Berdasarkan Global Rank Pemakaian)</h3>
          <div class="ops-form-grid" style="margin-top:10px">
            <label class="ops-field"><span>Batas Maks. Rank 1</span><input id="set-stk-ft-vf-max" type="number" min="1" class="input" value="${s.stationery.frequencyTiers.veryFastMaxRank}"></label>
            <label class="ops-field"><span>Label Rank 1 – Batas 1</span><input id="set-stk-ft-vf-lbl" type="text" class="input" value="${esc(s.stationery.frequencyTiers.veryFastLabel)}"></label>
            <label class="ops-field"><span>Batas Maks. Rank 2</span><input id="set-stk-ft-f-max" type="number" min="2" class="input" value="${s.stationery.frequencyTiers.fastMaxRank}"></label>
            <label class="ops-field"><span>Label Rank Berikutnya (2)</span><input id="set-stk-ft-f-lbl" type="text" class="input" value="${esc(s.stationery.frequencyTiers.fastLabel)}"></label>
            <label class="ops-field"><span>Batas Maks. Rank 3</span><input id="set-stk-ft-s-max" type="number" min="3" class="input" value="${s.stationery.frequencyTiers.slowMaxRank}"></label>
            <label class="ops-field"><span>Label Rank Berikutnya (3)</span><input id="set-stk-ft-s-lbl" type="text" class="input" value="${esc(s.stationery.frequencyTiers.slowLabel)}"></label>
            <label class="ops-field"><span>Label Sisa Rank (&gt; Batas 3)</span><input id="set-stk-ft-vs-lbl" type="text" class="input" value="${esc(s.stationery.frequencyTiers.verySlowLabel)}"></label>
          </div>
        </div>

        <div class="card ops-card">
          <h3>Komponen Dokumen &amp; Cetak Purchase Requisition (PR)</h3>
          <div class="ops-form-grid" style="margin-top:10px">
            <label class="ops-field"><span>Judul Dokumen Halaman 1</span><input id="set-stk-pr-title" type="text" class="input" value="${esc(s.stationery.prConfig.prTitle)}"></label>
            <label class="ops-field"><span>Judul Dokumen Lampiran (Hal 2+)</span><input id="set-stk-pr-att-title" type="text" class="input" value="${esc(s.stationery.prConfig.attachmentTitle)}"></label>
            <label class="ops-field"><span>Default Judul Draft PR</span><input id="set-stk-pr-draft-title" type="text" class="input" value="${esc(s.stationery.prConfig.defaultDraftTitle || 'Purchase Requisition ATK')}"></label>
            <label class="ops-field"><span>Prefix Kode Draft PR</span><input id="set-stk-pr-prefix" type="text" class="input" value="${esc(s.stationery.prConfig.draftPrefix)}"></label>
            <label class="ops-field"><span>Lokasi Default Dokumen</span><input id="set-stk-pr-loc" type="text" class="input" value="${esc(s.stationery.prConfig.locationLabel)}"></label>
            <label class="ops-field"><span>Satuan Qty pada Hal 1 PR</span>
              <select id="set-stk-pr-qty-mode" class="input">
                <option value="purchase_unit" ${s.stationery.prConfig.qtyPrintMode === 'purchase_unit' ? 'selected' : ''}>Purchase Unit (PACK / RIM / dll)</option>
                <option value="converted_unit" ${s.stationery.prConfig.qtyPrintMode === 'converted_unit' ? 'selected' : ''}>Converted Unit (PCS / Stok Dasar)</option>
              </select>
            </label>
            <label class="ops-check" style="align-self:end">
              <input id="set-stk-pr-show-approved-tab5" type="checkbox" ${s.stationery.prConfig.showApprovedSignature ? 'checked' : ''}>
              <span>Tampilkan Tanda Tangan Menyetujui pada Print PR</span>
            </label>
          </div>
        </div>
    `,
    integrations: () => `
        <div class="card ops-card">
          <div class="ops-head">
            <div>
              <h3>Penghubung HRMS</h3>
            </div>
            <div class="ops-actions">
              <button type="button" class="btn btn-primary" id="ops-hrms-save-only">Simpan Kredensial HRMS</button>
            </div>
          </div>
          <div class="ops-form-grid" style="margin-top:12px">
            <label class="ops-field" style="grid-column:1 / -1">
              <span>Alamat Web App URL HRMS (/exec)</span>
              <input id="set-hrms-url" type="url" class="input" value="${esc(hrmsCfg.webAppUrl)}" placeholder="https://script.google.com/macros/s/.../exec" autocomplete="off">
            </label>
            <label class="ops-field">
              <span>User / Email HRMS</span>
              <input id="set-hrms-email" type="email" class="input" value="${esc(hrmsCfg.email)}" placeholder="Email akun admin/HR HRMS" autocomplete="off">
            </label>
            <div class="ops-field">
              <span>Password HRMS</span>
              <div class="pin-input-wrap">
                <input id="set-hrms-password" type="password" class="input" placeholder="Password akun HRMS" autocomplete="new-password">
                <button type="button" id="set-hrms-password-eye" class="pin-toggle-btn" aria-label="Tampilkan password HRMS" aria-pressed="false" title="Reveal Password">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
            </div>
          </div>

          <div class="ops-subbox" style="margin-top:16px">
            <div class="ops-head" style="margin-bottom:8px">
              <div><h4>Hak Akses Mode Post ke HRMS</h4></div>
              ${!isRootAdminAccount(ctx.profile || {}) ? '<span class="pill">Dikelola Root Admin</span>' : ''}
            </div>
            <div class="ops-form-grid">
              <label class="ops-field">
                <span>Kebijakan Akses Post</span>
                <select id="set-hrms-post-mode" class="input" ${!isRootAdminAccount(ctx.profile || {}) ? 'disabled' : ''}>
                  <option value="root_admin_only" ${hrmsCfg.postAccessMode !== 'selected_users' ? 'selected' : ''}>Hanya Root Admin (Default)</option>
                  <option value="selected_users" ${hrmsCfg.postAccessMode === 'selected_users' ? 'selected' : ''}>Root Admin + Admin Terpilih</option>
                </select>
              </label>
              <div class="ops-field">
                <span>Status Akses Akun Anda</span>
                <div style="padding:8px 0">
                  ${canUserPostToHrms(ctx.profile, hrmsCfg)
                    ? '<span class="pill green">Diizinkan Post ke HRMS</span>'
                    : '<span class="pill muted">Pull Saja</span>'}
                </div>
              </div>
            </div>
            <div id="set-hrms-post-users-wrap" class="${hrmsCfg.postAccessMode === 'selected_users' ? '' : 'hidden'}" style="margin-top:10px">
              <div id="set-hrms-post-users-list" class="ops-form-grid"></div>
            </div>
          </div>
        </div>

        <div class="card ops-card">
          <div class="ops-head">
            <div><h3>Reholz Attendance Reader (Read-Only)</h3></div>
            <label class="ops-check" style="margin:0">
              <input id="set-reholz-enabled" type="checkbox" ${reholzCfg.enabled !== false ? 'checked' : ''}>
              <span>Aktifkan Pembacaan Otomatis</span>
            </label>
          </div>
          <div class="ops-form-grid" style="margin-top:12px">
            <label class="ops-field">
              <span>NIK / Employee ID Reader Reholz</span>
              <input id="set-reholz-email" type="text" class="input" value="${esc(reholzEmpVal)}" placeholder="NIK akun baca Reholz (mis. RML-001)" autocomplete="off">
            </label>
            <div class="ops-field">
              <span>PIN Reader Reholz</span>
              <div class="pin-input-wrap">
                <input id="set-reholz-password" type="password" class="input" placeholder="PIN akun baca Reholz" autocomplete="new-password">
                <button type="button" id="set-reholz-password-eye" class="pin-toggle-btn" aria-label="Tampilkan PIN Reholz" aria-pressed="false" title="Reveal PIN">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
            </div>
          </div>
        </div>
    `,
    pa: () => `
        <div class="ops-head">
          <div>
            <h3>Konfigurasi Penilai Portal /PA</h3>
          </div>
          <div class="ops-actions">
            ${isRootAdminAccount(ctx.profile || {})
              ? '<button type="button" class="btn btn-primary" id="ops-pa-scope-save">Simpan Konfigurasi /PA</button>'
              : '<span class="pill">Dikelola Root Admin</span>'}
          </div>
        </div>

        <div class="ops-form-grid" style="margin-top:12px">
          <label class="ops-field">
            <span>Pilih Akun Penilai (Atasan)</span>
            <select id="ops-pa-user-select" class="input">
              <option value="">Memuat daftar user…</option>
            </select>
          </label>
          <div class="ops-field">
            <span>Cakupan Karyawan Aktif</span>
            <div id="ops-pa-matched-summary" style="padding:8px 0;font-weight:600">—</div>
          </div>
        </div>

        <div id="ops-pa-editor" class="ops-subbox" style="margin-top:12px">
          <div style="display:flex;flex-wrap:wrap;gap:18px;margin-bottom:12px">
            <label class="ops-check" style="margin:0">
              <input type="checkbox" id="ops-pa-cfg-enabled">
              <span>Aktifkan Portal /PA</span>
            </label>
            <label class="ops-check" style="margin:0">
              <input type="checkbox" id="ops-pa-cfg-only">
              <span>Hanya Portal /PA</span>
            </label>
            <label class="ops-check" style="margin:0">
              <input type="checkbox" id="ops-pa-cfg-all-depts">
              <span>Semua Departemen</span>
            </label>
          </div>

          <div class="ops-subbox" style="background:var(--surface,#fff);margin-bottom:12px">
            <div class="ops-head" style="margin-bottom:8px">
              <h4>Akses Multi-Departemen</h4>
              <div class="ops-actions">
                <button type="button" class="btn btn-sm btn-secondary" id="ops-pa-dept-all">Pilih Semua</button>
                <button type="button" class="btn btn-sm btn-secondary" id="ops-pa-dept-clear">Kosongkan</button>
              </div>
            </div>
            <div id="ops-pa-depts-grid" class="ops-pa-depts-grid"></div>
          </div>

          <div class="ops-subbox" style="background:var(--surface,#fff)">
            <div class="ops-head" style="margin-bottom:8px">
              <h4>Karyawan Khusus (Lintas Departemen)</h4>
            </div>
            <div class="ops-pa-emp-picker-row">
              <select id="ops-pa-emp-pick" class="input" data-searchable-ph="Cari karyawan lintas departemen…">
                ${empOptions('')}
              </select>
              <button type="button" class="btn btn-secondary" id="ops-pa-emp-add">+ Tambah</button>
            </div>
            <div id="ops-pa-emp-chips" class="ops-pa-emp-chips"></div>
          </div>
        </div>

        <div class="table-wrap" style="margin-top:14px">
          <table data-no-filter="true">
            <thead>
              <tr>
                <th>NIK</th>
                <th>Nama Penilai</th>
                <th>Mode</th>
                <th>Departemen</th>
                <th>Karyawan Khusus</th>
                <th class="num">Total Ternilai</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody id="ops-pa-summary-tbody">
              <tr><td colspan="7" class="empty">Memuat daftar penilai…</td></tr>
            </tbody>
          </table>
        </div>

        <div class="ops-subbox" style="margin-top:16px">
          <div class="ops-head" style="margin-bottom:8px">
            <div>
              <h4>Pemetaan Penilai I &amp; Penilai II (Laporan PA &amp; Excel)</h4>
            </div>
            <div class="ops-actions">
              <button type="button" class="btn btn-primary btn-sm" id="ops-pa-map-save">Simpan Pemetaan Penilai</button>
            </div>
          </div>
          <datalist id="ops-pa-person-datalist">
            ${employees.map(e => `<option value="${esc(toProperCaseName(e.full_name || ''))}"></option>`).join('')}
          </datalist>
          <div class="table-wrap">
            <table data-no-filter="true">
              <thead>
                <tr>
                  <th>Departemen</th>
                  <th>Penilai I (Atasan Langsung)</th>
                  <th>Penilai II (1 Tingkat Diatas)</th>
                </tr>
              </thead>
              <tbody id="ops-pa-dept-map-tbody">
                <tr><td colspan="3" class="empty">Memuat pemetaan departemen…</td></tr>
              </tbody>
            </table>
          </div>
          <div class="ops-head" style="margin-top:14px;margin-bottom:8px">
            <h4>Pengecualian Penilai Per Karyawan</h4>
            <button type="button" class="btn btn-sm btn-secondary" id="ops-pa-emp-map-add">+ Tambah Karyawan</button>
          </div>
          <div class="table-wrap">
            <table data-no-filter="true">
              <thead>
                <tr>
                  <th>Karyawan</th>
                  <th>Penilai I (Atasan Langsung)</th>
                  <th>Penilai II (1 Tingkat Diatas)</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody id="ops-pa-emp-map-tbody"></tbody>
            </table>
          </div>
        </div>

        ${(() => {
          const paCfg = normalizePaSettings(s.pa || DEFAULT_PA_RUBRIC_CONFIG);
          const dr = paCfg.disiplinRules;
          const st = paCfg.stepThresholds;
          const cutoffMonths = [
            'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
            'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
          ];
          const coEnabled = paCfg.cutoffEnabled !== false;
          const coDay = Number(paCfg.cutoffDay) || 25;
          const coMonth = Number(paCfg.cutoffMonth) || 12;
          return `
            <div class="ops-subbox" style="margin-top:16px" id="ops-pa-rubric-box">
              <div class="ops-head" style="margin-bottom:8px">
                <div>
                  <h4>Konfigurasi Kelompok Nilai &amp; Rumus PA</h4>
                </div>
                <div class="ops-actions">
                  <button type="button" class="btn btn-secondary btn-sm" id="ops-pa-rubric-reset">Reset Default</button>
                  <button type="button" class="btn btn-primary btn-sm" id="ops-pa-rubric-save">Simpan Rumus PA</button>
                </div>
              </div>

              <div class="ops-form-grid" style="margin-bottom:12px;align-items:end">
                <label class="ops-check" style="margin:0 0 8px 0">
                  <input type="checkbox" id="pa-cutoff-enabled" ${coEnabled ? 'checked' : ''}>
                  <span>Aktifkan Cut-Off Perhitungan PA</span>
                </label>
                <label class="ops-field">
                  <span>Tanggal Cut-Off</span>
                  <input type="number" min="1" max="31" class="input" id="pa-cutoff-day" value="${coDay}" ${coEnabled ? '' : 'disabled'}>
                </label>
                <label class="ops-field">
                  <span>Bulan Cut-Off</span>
                  <select class="select" id="pa-cutoff-month" ${coEnabled ? '' : 'disabled'}>
                    ${cutoffMonths.map((nm, idx) => `
                      <option value="${idx + 1}" ${(idx + 1) === coMonth ? 'selected' : ''}>${nm}</option>
                    `).join('')}
                  </select>
                </label>
              </div>

              <div class="table-wrap">
                <table data-no-filter="true">
                  <thead>
                    <tr>
                      <th>Aspek Penilaian</th>
                      <th>Kelompok Kurang (Min – Max)</th>
                      <th>Kelompok Cukup (Min – Max)</th>
                      <th>Kelompok Baik (Min – Max)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${PA_ASPECTS.map(asp => {
                      const b = paCfg.aspects[asp.key] || DEFAULT_PA_RUBRIC_CONFIG.aspects[asp.key];
                      const cell = tierKey => `
                        <div style="display:flex;align-items:center;gap:4px">
                          <input type="number" min="0" max="100" class="input" style="width:62px" data-pa-bound="${asp.key}|${tierKey}|min" value="${b[tierKey].min}">
                          <span>–</span>
                          <input type="number" min="0" max="100" class="input" style="width:62px" data-pa-bound="${asp.key}|${tierKey}|max" value="${b[tierKey].max}">
                        </div>
                      `;
                      return `
                        <tr>
                          <td><b>${asp.number}. ${esc(asp.title)}</b></td>
                          <td>${cell('kurang')}</td>
                          <td>${cell('cukup')}</td>
                          <td>${cell('baik')}</td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>

              <div class="ops-form-grid" style="margin-top:12px">
                <label class="ops-field">
                  <span>Maks Mangkir Baik (hr/thn)</span>
                  <input type="number" min="0" max="365" class="input" id="pa-dr-a-baik" value="${dr.aMaxBaik}">
                </label>
                <label class="ops-field">
                  <span>Maks P. Gaji Baik (hr/thn)</span>
                  <input type="number" min="0" max="365" class="input" id="pa-dr-pg-baik" value="${dr.pgMaxBaik}">
                </label>
                <label class="ops-field">
                  <span>Maks ITB Baik (hr/thn)</span>
                  <input type="number" min="0" max="365" class="input" id="pa-dr-i-baik" value="${dr.iMaxBaik}">
                </label>
                <label class="ops-field">
                  <span>Maks Terlambat/bln Baik</span>
                  <input type="number" step="0.05" min="0" max="31" class="input" id="pa-dr-t-baik" value="${dr.tRateBaik}">
                </label>
                <label class="ops-field">
                  <span>Maks Plg Awal/bln Baik</span>
                  <input type="number" step="0.05" min="0" max="31" class="input" id="pa-dr-pa-baik" value="${dr.paRateBaik}">
                </label>
                <label class="ops-field">
                  <span>Maks Bobot Izin/bln Baik</span>
                  <input type="number" step="0.05" min="0" max="31" class="input" id="pa-dr-izin-baik" value="${dr.izinRateBaik}">
                </label>
                <label class="ops-field">
                  <span>Min Mangkir Kurang (hr/thn)</span>
                  <input type="number" min="1" max="365" class="input" id="pa-dr-a-kurang" value="${dr.aMinKurang}">
                </label>
                <label class="ops-field">
                  <span>Ambang Terlambat/bln Kurang</span>
                  <input type="number" step="0.1" min="0.1" max="31" class="input" id="pa-dr-t-kurang" value="${dr.tRateKurang}">
                </label>
                <label class="ops-field">
                  <span>Ambang Izin/bln Kurang</span>
                  <input type="number" step="0.1" min="0.1" max="31" class="input" id="pa-dr-izin-kurang" value="${dr.izinRateKurang}">
                </label>
                <label class="ops-field">
                  <span>Ambang Plg Awal/bln Kurang</span>
                  <input type="number" step="0.1" min="0.1" max="31" class="input" id="pa-dr-pa-kurang" value="${dr.paRateKurang}">
                </label>
                <label class="ops-field">
                  <span>Min Total Step +3</span>
                  <input type="number" min="0" max="100" class="input" id="pa-st-p3" value="${st.plus3}">
                </label>
                <label class="ops-field">
                  <span>Min Total Step +2</span>
                  <input type="number" min="0" max="100" class="input" id="pa-st-p2" value="${st.plus2}">
                </label>
                <label class="ops-field">
                  <span>Min Total Step +1</span>
                  <input type="number" min="0" max="100" class="input" id="pa-st-p1" value="${st.plus1}">
                </label>
                <label class="ops-field">
                  <span>Min Total Step 0</span>
                  <input type="number" min="0" max="100" class="input" id="pa-st-zero" value="${st.zero}">
                </label>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:18px;margin-top:10px">
                <label class="ops-check" style="margin:0">
                  <input type="checkbox" id="pa-dr-sp23-kurang" ${dr.sp2Sp3TriggersKurang !== false ? 'checked' : ''}>
                  <span>SP 2 / SP 3 otomatis Kelompok Kurang</span>
                </label>
                <label class="ops-check" style="margin:0">
                  <input type="checkbox" id="pa-dr-sp1-nobaik" ${dr.tgrnSp1DisallowsBaik !== false ? 'checked' : ''}>
                  <span>TgrnTertulis / SP 1 tidak masuk Kelompok Baik</span>
                </label>
              </div>
            </div>
          `;
        })()}
    `,
    agent: () => `
        <div class="card ops-card">
          <div class="ops-head">
            <h3>Kontrol Global Agent</h3>
            <div class="ops-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="agent-ctrl-refresh">Muat Ulang</button>
              <button type="button" class="btn btn-primary btn-sm" id="agent-ctrl-save">Simpan Kontrol</button>
            </div>
          </div>
          <div class="ops-form-grid" style="margin-top:12px">
            <label class="ops-check"><input id="agent-ctrl-enabled" type="checkbox" checked> <span>Agent Aktif</span></label>
            <label class="ops-check"><input id="agent-ctrl-kill" type="checkbox"> <span class="text-danger">Kill Switch (Hentikan Seketika)</span></label>
            <label class="ops-field"><span>Batas Request / Menit</span><input id="agent-ctrl-rate" type="number" min="1" max="300" class="input" value="30"></label>
            <label class="ops-field"><span>Maks Baris Tulis / Aksi</span><input id="agent-ctrl-batch" type="number" min="1" max="500" class="input" value="50"></label>
            <label class="ops-field"><span>TTL Preview Dry-Run (menit)</span><input id="agent-ctrl-ttl" type="number" min="1" max="120" class="input" value="15"></label>
          </div>
          <div id="agent-ctrl-meta" class="muted" style="margin-top:8px;font-size:12px"></div>
        </div>

        <div class="card ops-card">
          <div class="ops-head">
            <h3>Token Akses Agent</h3>
            <div class="ops-actions">
              <input id="agent-tok-label" type="text" class="input" placeholder="Label token (mis. hermes-vps)" style="width:210px">
              <select id="agent-tok-exp" class="input" style="width:120px">
                <option value="30">30 hari</option>
                <option value="90" selected>90 hari</option>
                <option value="365">1 tahun</option>
                <option value="0">Tanpa batas</option>
              </select>
              <button type="button" class="btn btn-primary btn-sm" id="agent-tok-create">+ Buat Token</button>
            </div>
          </div>
          <div id="agent-tok-once" class="hidden" style="margin-top:10px;padding:10px;border:1px solid #cbd5e1;border-radius:6px">
            <div style="display:flex;gap:8px;align-items:center;justify-content:space-between">
              <input id="agent-tok-once-val" type="text" readonly class="input" style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;flex:1;min-width:0" autocomplete="off" spellcheck="false" aria-label="Token akses agent">
              <button type="button" class="btn btn-sm btn-secondary" id="agent-tok-copy" style="flex-shrink:0">Salin</button>
            </div>
          </div>
          <div class="table-wrap" style="margin-top:12px">
            <table data-no-filter="true">
              <thead>
                <tr><th>Label</th><th>Prefix</th><th>Status</th><th>Terakhir Dipakai</th><th>Kadaluarsa</th><th>Aksi</th></tr>
              </thead>
              <tbody id="agent-tok-tbody">
                <tr><td colspan="6" class="empty">Memuat token…</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card ops-card">
          <div class="ops-head">
            <h3>Matriks Izin Modul</h3>
          </div>
          <div class="table-wrap" style="margin-top:10px">
            <table data-no-filter="true">
              <thead>
                <tr><th>Modul</th><th class="c">Baca</th><th class="c">Tulis</th><th class="c">Ekspor</th><th>Tier 3 Terkunci</th></tr>
              </thead>
              <tbody id="agent-pol-tbody">
                <tr><td colspan="5" class="empty">Memuat matriks…</td></tr>
              </tbody>
            </table>
          </div>
        </div>
    `,
    logs: () => `
        <div class="card ops-card">
          <div class="ops-head">
            <div><h3>Audit Log Terpadu</h3></div>
            <div class="ops-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="ops-logs-export-csv">Ekspor CSV</button>
              <button type="button" class="btn btn-secondary btn-sm" id="ops-logs-refresh">Muat Ulang</button>
            </div>
          </div>
          <div class="ops-form-grid" style="margin-top:12px">
            <label class="ops-field">
              <span>Sumber</span>
              <select id="ops-logs-actor" class="input">
                <option value="all">Semua Sumber</option>
                <option value="human">Manusia (Web)</option>
                <option value="agent">Hermes Agent</option>
              </select>
            </label>
            <label class="ops-field">
              <span>Status</span>
              <select id="ops-logs-status" class="input">
                <option value="all">Semua Status</option>
                <option value="success">Berhasil</option>
                <option value="dry_run">Dry-Run</option>
                <option value="blocked">Ditolak</option>
                <option value="failed">Gagal</option>
              </select>
            </label>
            <label class="ops-field">
              <span>Modul</span>
              <select id="ops-logs-module" class="input">
                <option value="all">Semua Modul</option>
                ${Object.entries(ACTIVITY_MODULE_LABELS).map(([k, lbl]) => `<option value="${esc(k)}">${esc(lbl)}</option>`).join('')}
              </select>
            </label>
            <label class="ops-field">
              <span>Dari Tanggal</span>
              <input id="ops-logs-from" type="date" class="input">
            </label>
            <label class="ops-field">
              <span>Sampai Tanggal</span>
              <input id="ops-logs-to" type="date" class="input">
            </label>
            <label class="ops-field">
              <span>Cari Aktor / Aksi / Target / Error</span>
              <input id="ops-logs-search" type="search" class="input" placeholder="NIK, nama, aksi, request ID…">
            </label>
            <label class="ops-field">
              <span>Baris per Halaman</span>
              <select id="ops-logs-limit" class="input">
                <option value="25">25 baris</option>
                <option value="50" selected>50 baris</option>
                <option value="100">100 baris</option>
              </select>
            </label>
          </div>
          <div class="table-wrap" style="margin-top:12px">
            <table data-no-filter="true">
              <thead>
                <tr>
                  <th>Waktu</th><th>Aktor</th><th>Sumber</th><th>Modul</th><th>Aktivitas</th><th>Status</th><th>Ringkasan</th>
                </tr>
              </thead>
              <tbody id="ops-logs-tbody">
                <tr><td colspan="7" class="empty">Memuat log aktivitas…</td></tr>
              </tbody>
            </table>
          </div>
          <div id="ops-logs-pager" class="ops-head" style="margin-top:10px">
            <span id="ops-logs-summary" class="muted"></span>
            <div class="ops-actions">
              <button type="button" class="btn btn-sm btn-secondary" id="ops-logs-prev" disabled>&lt; Prev</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ops-logs-next" disabled>Next &gt;</button>
            </div>
          </div>
          <div id="ops-logs-detail-box" class="hidden" style="margin-top:12px;padding:12px;border:1px solid #cbd5e1;border-radius:6px;background:#f8fafc">
            <div class="ops-head" style="margin-bottom:8px">
              <strong id="ops-logs-detail-title">Detail Audit</strong>
              <button type="button" class="btn btn-sm btn-secondary" id="ops-logs-detail-close">Tutup</button>
            </div>
            <pre id="ops-logs-detail-json" style="margin:0;max-height:280px;overflow:auto;font-size:12px;white-space:pre-wrap;word-break:break-word"></pre>
          </div>
        </div>

        <div class="card ops-card ops-danger-card">
          <div class="ops-head">
            <div><h3 class="text-danger">Hapus Semua Data Upload Attendance</h3></div>
            <div class="ops-actions">
              <button type="button" class="btn btn-danger" id="ops-purge-uploaded-att-btn">Hapus Semua Upload Attendance</button>
            </div>
          </div>
        </div>
    `
  };

  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
  host.innerHTML = `
    <div class="ops-stack">
      <div class="card ops-card">
        <div class="ops-head">
          <div>
            <h2>Settings</h2>
          </div>
          <div class="ops-actions">
            <button type="button" class="btn btn-secondary" id="ops-set-refresh">↻ Refresh</button>
            <button type="button" class="btn btn-secondary" id="ops-set-reset">Reset Default</button>
            <button type="button" class="btn btn-primary" id="ops-set-save">Simpan Konfigurasi</button>
          </div>
        </div>
      </div>

      <div class="ops-settings-layout">
        <aside class="card ops-card ops-settings-rail" role="tablist" aria-label="Kategori Pengaturan">
          <div class="ops-settings-cat-group">
            <div class="ops-settings-cat-title">Kehadiran &amp; Payroll</div>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'schedules' ? 'active' : ''}" data-tab="schedules">Jadwal &amp; Kehadiran</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'meal' ? 'active' : ''}" data-tab="meal">Uang Makan &amp; Ekstra</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'driver' ? 'active' : ''}" data-tab="driver">Driver &amp; Tarif Lembur</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'reportExclusions' ? 'active' : ''}" data-tab="reportExclusions">
              <span>Pengecualian Laporan</span>
              <span class="ops-settings-nav-badge" id="nav-rep-excl-total">${totalRepExclCount}</span>
            </button>
          </div>
          <div class="ops-settings-cat-group">
            <div class="ops-settings-cat-title">Kepegawaian &amp; ATK</div>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'codebook' ? 'active' : ''}" data-tab="codebook">Cuti &amp; Kode Absensi</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'signatories' ? 'active' : ''}" data-tab="signatories">Penandatangan Laporan</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'stationery' ? 'active' : ''}" data-tab="stationery">Stationery &amp; ATK</button>
          </div>
          <div class="ops-settings-cat-group">
            <div class="ops-settings-cat-title">Integrasi &amp; Sistem</div>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'integrations' ? 'active' : ''}" data-tab="integrations">HRMS &amp; Reholz</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'pa' ? 'active' : ''}" data-tab="pa">Portal /PA &amp; Penilai</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'agent' ? 'active' : ''}" data-tab="agent">Agent Control</button>
            <button type="button" class="ops-settings-nav-btn tab-btn ${activeTab === 'logs' ? 'active' : ''}" data-tab="logs">Log &amp; Sistem</button>
          </div>
        </aside>

        <div class="ops-settings-content ops-stack">
          <div class="ops-stack ${activeTab === 'schedules' ? '' : 'hidden'}" data-panel="schedules" ${activeTab === 'schedules' ? '' : 'data-lazy-panel="schedules"'}>${activeTab === 'schedules' ? SETTINGS_PANEL_BUILDERS.schedules() : ''}</div>
          <div class="ops-stack ${activeTab === 'meal' ? '' : 'hidden'}" data-panel="meal" ${activeTab === 'meal' ? '' : 'data-lazy-panel="meal"'}>${activeTab === 'meal' ? SETTINGS_PANEL_BUILDERS.meal() : ''}</div>
          <div class="ops-stack ${activeTab === 'driver' ? '' : 'hidden'}" data-panel="driver" ${activeTab === 'driver' ? '' : 'data-lazy-panel="driver"'}>${activeTab === 'driver' ? SETTINGS_PANEL_BUILDERS.driver() : ''}</div>
          <div class="ops-stack ${activeTab === 'reportExclusions' ? '' : 'hidden'}" data-panel="reportExclusions" ${activeTab === 'reportExclusions' ? '' : 'data-lazy-panel="reportExclusions"'}>${activeTab === 'reportExclusions' ? SETTINGS_PANEL_BUILDERS.reportExclusions() : ''}</div>
          <div class="ops-stack ${activeTab === 'codebook' ? '' : 'hidden'}" data-panel="codebook" ${activeTab === 'codebook' ? '' : 'data-lazy-panel="codebook"'}>${activeTab === 'codebook' ? SETTINGS_PANEL_BUILDERS.codebook() : ''}</div>
          <div class="ops-stack ${activeTab === 'signatories' ? '' : 'hidden'}" data-panel="signatories" ${activeTab === 'signatories' ? '' : 'data-lazy-panel="signatories"'}>${activeTab === 'signatories' ? SETTINGS_PANEL_BUILDERS.signatories() : ''}</div>
          <div class="ops-stack ${activeTab === 'stationery' ? '' : 'hidden'}" data-panel="stationery" ${activeTab === 'stationery' ? '' : 'data-lazy-panel="stationery"'}>${activeTab === 'stationery' ? SETTINGS_PANEL_BUILDERS.stationery() : ''}</div>
          <div class="ops-stack ${activeTab === 'integrations' ? '' : 'hidden'}" data-panel="integrations" ${activeTab === 'integrations' ? '' : 'data-lazy-panel="integrations"'}>${activeTab === 'integrations' ? SETTINGS_PANEL_BUILDERS.integrations() : ''}</div>
          <div class="card ops-card ${activeTab === 'pa' ? '' : 'hidden'}" data-panel="pa" ${activeTab === 'pa' ? '' : 'data-lazy-panel="pa"'}>${activeTab === 'pa' ? SETTINGS_PANEL_BUILDERS.pa() : ''}</div>
          <div class="ops-stack ${activeTab === 'agent' ? '' : 'hidden'}" data-panel="agent" ${activeTab === 'agent' ? '' : 'data-lazy-panel="agent"'}>${activeTab === 'agent' ? SETTINGS_PANEL_BUILDERS.agent() : ''}</div>
          <div class="ops-stack ${activeTab === 'logs' ? '' : 'hidden'}" data-panel="logs" ${activeTab === 'logs' ? '' : 'data-lazy-panel="logs"'}>${activeTab === 'logs' ? SETTINGS_PANEL_BUILDERS.logs() : ''}</div>
        </div>
      </div>
    </div>
  `;

  const mountedTabs = new Set();
  const isCallerRoot = isRootAdminAccount(ctx.profile || {});
  let draftShowApprovedSignature = Boolean(s.stationery?.prConfig?.showApprovedSignature);

  const evictDependentIdbCaches = (domains = ['settings', 'staff_comp', 'staff_meal', 'driver_payroll', 'pa', 'stationery']) => {
    const prefixes = [];
    if (domains.includes('staff_comp') || domains.includes('settings')) prefixes.push('swr_staff_comp::');
    if (domains.includes('staff_meal') || domains.includes('settings')) prefixes.push('swr_staff_meal::');
    if (domains.includes('driver_payroll') || domains.includes('settings')) prefixes.push('swr_drv_');
    if (domains.includes('pa') || domains.includes('settings')) prefixes.push('swr_pa_');
    if (domains.includes('stationery') || domains.includes('settings')) prefixes.push('swr_stk_');
    prefixes.forEach(p => { void cacheDeleteByPrefix(p).catch(() => {}); });
    broadcastCacheInvalidation(domains, 'ops-settings');
  };

  const settingsContentEl = host.querySelector('.ops-settings-content');
  settingsContentEl?.addEventListener('mousedown', e => {
    const sel = e.target?.closest?.('select[data-searchable-ph]');
    if (!sel || sel.disabled) return;
    e.preventDefault();
    const api = activateLazySearchableSelect(sel);
    api?.open?.('');
  });
  settingsContentEl?.addEventListener('focusin', e => {
    const sel = e.target?.closest?.('select[data-searchable-ph]');
    if (!sel || sel.disabled) return;
    activateLazySearchableSelect(sel);
    const trigger = sel.closest('.searchable-select')?.querySelector('.searchable-select-trigger');
    trigger?.focus?.({ preventScroll: true });
  });

  const collectHrmsConfigFromForm = () => {
    if (!mountedTabs.has('integrations')) {
      return normalizeHrmsConnectorConfig({ ...hrmsCfg });
    }
    const hrmsUrlInput = host.querySelector('#set-hrms-url');
    const hrmsEmailInput = host.querySelector('#set-hrms-email');
    const hrmsPassInput = host.querySelector('#set-hrms-password');
    const postModeSel = host.querySelector('#set-hrms-post-mode');
    const postUsersList = host.querySelector('#set-hrms-post-users-list');
    let postAccessMode = hrmsCfg.postAccessMode || 'root_admin_only';
    let postAllowedNiks = Array.isArray(hrmsCfg.postAllowedNiks) ? [...hrmsCfg.postAllowedNiks] : [];
    if (isCallerRoot && postModeSel) {
      postAccessMode = postModeSel.value === 'selected_users' ? 'selected_users' : 'root_admin_only';
      if (postUsersList?.dataset.loaded === '1') {
        postAllowedNiks = [...host.querySelectorAll('.set-hrms-post-user-cb:checked')]
          .map(cb => cb.value)
          .filter(Boolean);
      }
    }
    return normalizeHrmsConnectorConfig({
      webAppUrl: hrmsUrlInput?.value || '',
      email: hrmsEmailInput?.value || '',
      password: hrmsPassInput?.value ?? '',
      postAccessMode,
      postAllowedNiks,
      updatedAt: new Date().toISOString()
    });
  };

  const bindIntegrationsTab = () => {
    const hrmsPassInput = host.querySelector('#set-hrms-password');
    const hrmsEyeBtn = host.querySelector('#set-hrms-password-eye');
    if (hrmsPassInput) {
      hrmsPassInput.type = 'password';
      hrmsPassInput.value = hrmsCfg.password || '';
    }

    hrmsEyeBtn?.addEventListener('click', async () => {
      if (!hrmsPassInput) return;
      if (hrmsPassInput.type === 'text') {
        hrmsPassInput.type = 'password';
        hrmsEyeBtn.setAttribute('aria-pressed', 'false');
        return;
      }
      const { openPinRevealPrompt } = await import('../../app/admin-modals.js?v=20261124-hrga-workspace-22');
      openPinRevealPrompt({
        label: 'HRMS Password',
        onUnlocked: () => {
          hrmsPassInput.type = 'text';
          hrmsEyeBtn.setAttribute('aria-pressed', 'true');
        }
      });
    });

    const reholzPassInput = host.querySelector('#set-reholz-password');
    const reholzEyeBtn = host.querySelector('#set-reholz-password-eye');
    if (reholzPassInput) {
      reholzPassInput.type = 'password';
      reholzPassInput.value = reholzPinVal || '';
    }
    reholzEyeBtn?.addEventListener('click', async () => {
      if (!reholzPassInput) return;
      if (reholzPassInput.type === 'text') {
        reholzPassInput.type = 'password';
        reholzEyeBtn.setAttribute('aria-pressed', 'false');
        return;
      }
      const { openPinRevealPrompt } = await import('../../app/admin-modals.js?v=20261124-hrga-workspace-22');
      openPinRevealPrompt({
        label: 'Password Reholz Reader',
        onUnlocked: () => {
          reholzPassInput.type = 'text';
          reholzEyeBtn.setAttribute('aria-pressed', 'true');
        }
      });
    });

    const postModeSel = host.querySelector('#set-hrms-post-mode');
    const postUsersWrap = host.querySelector('#set-hrms-post-users-wrap');
    const postUsersList = host.querySelector('#set-hrms-post-users-list');
    const allowedNikSet = new Set((hrmsCfg.postAllowedNiks || []).map(x => normalizeLoginIdentifier(x)));

  const loadPostUsersList = async () => {
    if (!postUsersList) return;
    let users = [];
    if (typeof ctx.getPortalUsers === 'function') {
      try {
        users = await ctx.getPortalUsers();
      } catch {
        users = [];
      }
    } else if (!ctx.isDemoMode && typeof ctx.supabase?.rpc === 'function') {
      const res = await safeRpcCall(ctx.supabase, 'list_portal_users');
      users = Array.isArray(res?.data) ? res.data : [];
    }
    const nonRootUsers = (Array.isArray(users) ? users : []).filter(u => !isRootAdminAccount(u));
    if (!nonRootUsers.length) {
      postUsersList.innerHTML = '<div class="muted" style="grid-column:1/-1">Belum ada admin non-root terdaftar. Root Admin selalu memiliki akses Post ke HRMS.</div>';
      return;
    }
    postUsersList.innerHTML = nonRootUsers.map(u => {
      const nikVal = String(u.employee_nik || u.username || '').trim();
      const normNik = normalizeLoginIdentifier(nikVal);
      const checked = allowedNikSet.has(normNik) || allowedNikSet.has(normalizeLoginIdentifier(u.username || ''));
      return `
        <label class="ops-check" style="margin:0">
          <input type="checkbox" class="set-hrms-post-user-cb" value="${esc(nikVal)}" ${checked ? 'checked' : ''} ${!isCallerRoot ? 'disabled' : ''}>
          <span><b>${esc(nikVal)}</b> — ${esc(u.display_name || '-')} <small class="muted">(${esc(u.role || 'Admin')})</small></span>
        </label>
      `;
    }).join('');
  };

  postModeSel?.addEventListener('change', () => {
    const showList = postModeSel.value === 'selected_users';
    postUsersWrap?.classList.toggle('hidden', !showList);
    if (showList && !postUsersList?.dataset.loaded) {
      postUsersList.dataset.loaded = '1';
      void loadPostUsersList();
    }
  });
  if (hrmsCfg.postAccessMode === 'selected_users') {
    if (postUsersList) postUsersList.dataset.loaded = '1';
    void loadPostUsersList();
  }

  host.querySelector('#ops-hrms-save-only')?.addEventListener('click', async () => {
    const saveBtn = host.querySelector('#ops-hrms-save-only');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Menyimpan…'; }
    try {
      const nextHrms = collectHrmsConfigFromForm();
      state.hrmsConfig = nextHrms;
      writeStoredDemoHrmsConfig(nextHrms);
      if (ctx.isDemoMode) {
        saveDemoOpsState(state);
      } else if (ctx.supabase) {
        const { error } = await savePortalSettingsBatch(ctx.supabase, [
          { key: HRMS_CONNECTOR_SETTINGS_KEY, value: nextHrms }
        ]);
        if (error) throw error;
        syncOpsStateCache(state, ctx);
        evictDependentIdbCaches(['settings']);
      }
      ctx.onHrmsConfigUpdated?.(nextHrms);
      void recordWorkspaceActivity(ctx, {
        module: 'hrms',
        action: 'save_hrms_connector',
        status: 'success',
        target_type: 'portal_settings',
        target_id: HRMS_CONNECTOR_SETTINGS_KEY,
        summary: `Menyimpan konektor HRMS (Mode Post: ${nextHrms.postAccessMode === 'selected_users' ? `Admin Terpilih (${nextHrms.postAllowedNiks.length})` : 'Root Admin Only'})`,
        details: { postAccessMode: nextHrms.postAccessMode, allowedCount: nextHrms.postAllowedNiks.length, hasUrl: Boolean(nextHrms.webAppUrl) }
      });
      showInlineBanner(host, 'Kredensial & izin Mode Post HRMS tersimpan.', 'ok');
    } catch (err) {
      const msg = formatAppError(err, 'Gagal menyimpan kredensial HRMS.');
      void recordWorkspaceActivity(ctx, {
        module: 'hrms',
        action: 'save_hrms_connector',
        status: 'failed',
        summary: 'Gagal menyimpan kredensial HRMS',
        error_message: msg
      });
      showInlineBanner(host, msg, 'error');
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Simpan Kredensial HRMS'; }
    }
  });
  };

  let paUserSel = null;
  let paMatchedEl = null;
  let paEnabledInp = null;
  let paOnlyInp = null;
  let paAllDeptsInp = null;
  let paDeptsGrid = null;
  let paEmpPickSel = null;
  let paEmpAddBtn = null;
  let paEmpChipsEl = null;
  let paSummaryTbody = null;
  let paSaveBtn = null;
  let paDeptMapTbody = null;
  let paEmpMapTbody = null;
  let paEmpMapAddBtn = null;
  let paMapSaveBtn = null;

  let paPortalUsers = [];
  let draftPaScopes = {};
  let draftMenuPerms = {};
  let draftEvaluatorMappings = { byDept: {}, byEmployeeNik: {} };
  let selectedPaUserKey = String(host.dataset.opsPaUserKey || '').trim();
  let paConfigLoaded = false;
  let paConfigDirty = false;
  let paMapLoaded = false;
  let paMapDirty = false;
  let paInitPromise = null;

  const activeNonAdminEmps = employees.filter(e => !/ADMIN/i.test(String(e.employee_no || '')));
  const empByCompactNik = new Map(activeNonAdminEmps.map(e => [compactNik(e.employee_no || ''), e]));

  const getUserScopeKey = u => normalizeLoginIdentifier(u?.employee_nik || u?.username || '');

  const buildAllPaDepts = () => {
    const set = new Set(DEFAULT_CANONICAL_SLOCS.map(d => String(d).trim().toUpperCase()));
    for (const e of activeNonAdminEmps) {
      const d = String(e.department || '').trim().replace(/\s+/g, ' ').toUpperCase();
      if (d && d !== '-' && d !== '—') set.add(d);
    }
    for (const sc of Object.values(draftPaScopes || {})) {
      for (const d of (sc?.departments || [])) {
        const clean = String(d || '').trim().replace(/\s+/g, ' ').toUpperCase();
        if (clean && clean !== '*') set.add(clean);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'id'));
  };

  const getCurrentUserPaScopeDraft = user => {
    if (!user) return { enabled: false, paOnly: false, allDepartments: false, departments: [], employeeNiks: [] };
    const stored = getStoredPaScopeForUser(user, draftPaScopes);
    const storedViews = getStoredViewsForUser(user, draftMenuPerms);
    const effectiveViews = Array.isArray(storedViews) && storedViews.length ? storedViews : STANDARD_DEFAULT_MENU_VIEWS;
    if (stored) {
      return {
        enabled: stored.enabled !== false,
        paOnly: Boolean(stored.paOnly),
        allDepartments: Boolean(stored.allDepartments),
        departments: [...(stored.departments || [])],
        employeeNiks: [...(stored.employeeNiks || [])]
      };
    }
    return {
      enabled: effectiveViews.includes('paPortal') || effectiveViews.includes('performanceAppraisal'),
      paOnly: false,
      allDepartments: effectiveViews.includes('performanceAppraisal'),
      departments: [],
      employeeNiks: []
    };
  };

  const setDraftScopeForUser = (user, nextScope) => {
    if (!user) return;
    const empKey = normalizeLoginIdentifier(user.employee_nik || '');
    const userKey = normalizeLoginIdentifier(user.username || '');
    const cleanScope = {
      enabled: Boolean(nextScope.enabled),
      allDepartments: Boolean(nextScope.allDepartments),
      paOnly: Boolean(nextScope.enabled && nextScope.paOnly),
      departments: nextScope.allDepartments ? [] : [...(nextScope.departments || [])],
      employeeNiks: nextScope.allDepartments ? [] : [...(nextScope.employeeNiks || [])]
    };
    if (empKey) draftPaScopes[empKey] = cleanScope;
    if (userKey) draftPaScopes[userKey] = cleanScope;

    const existingViews = getStoredViewsForUser(user, draftMenuPerms);
    let nextViews = Array.isArray(existingViews) && existingViews.length
      ? [...existingViews]
      : [...STANDARD_DEFAULT_MENU_VIEWS];
    if (cleanScope.enabled) {
      if (cleanScope.paOnly) {
        nextViews = ['paPortal'];
      } else if (!nextViews.includes('paPortal')) {
        nextViews.push('paPortal');
      }
    } else {
      nextViews = nextViews.filter(v => v !== 'paPortal');
      if (!nextViews.length) nextViews = ['dashboard'];
    }
    if (empKey) draftMenuPerms[empKey] = nextViews;
    if (userKey) draftMenuPerms[userKey] = nextViews;
    paConfigDirty = true;
  };

  const paintPaSummaryTable = () => {
    if (!paSummaryTbody) return;
    if (!paPortalUsers.length) {
      paSummaryTbody.innerHTML = '<tr><td colspan="7" class="empty">Belum ada akun non-root di User Management.</td></tr>';
      return;
    }
    paSummaryTbody.innerHTML = paPortalUsers.map(u => {
      const uKey = getUserScopeKey(u);
      const resolved = resolvePaScopeForProfile({ ...u, isRootAdmin: false }, draftMenuPerms, draftPaScopes);
      const matchedCount = resolved.allowed ? filterEmployeesForPaScope(activeNonAdminEmps, resolved).length : 0;
      const modeLabel = !resolved.allowed
        ? '<span class="pill muted">Nonaktif</span>'
        : (resolved.paOnly ? '<span class="pill green">Khusus /PA</span>' : '<span class="pill">Workspace + /PA</span>');
      const deptLabel = !resolved.allowed
        ? '—'
        : (resolved.allDepartments
            ? 'Semua Departemen'
            : (resolved.departments.length ? resolved.departments.join(', ') : '—'));
      const empCount = Array.isArray(resolved.employeeNiks) ? resolved.employeeNiks.length : 0;
      const empLabel = empCount
        ? resolved.employeeNiks.map(nk => empByCompactNik.get(nk)?.full_name || nk).join(', ')
        : '—';
      const isActive = uKey === selectedPaUserKey;
      return `
        <tr class="${isActive ? 'stf-row-selected' : ''}">
          <td><code>${esc(u.employee_nik || u.username)}</code></td>
          <td><b>${esc(u.display_name || '-')}</b></td>
          <td>${modeLabel}</td>
          <td>${esc(deptLabel)}</td>
          <td>${esc(empLabel)}</td>
          <td class="num"><b>${matchedCount}</b></td>
          <td><button type="button" class="btn btn-sm btn-secondary ops-pa-pick-row" data-pa-user="${esc(uKey)}">${isActive ? 'Dipilih' : 'Atur'}</button></td>
        </tr>
      `;
    }).join('');
  };

  const paintPaEditorForSelected = () => {
    const user = paPortalUsers.find(u => getUserScopeKey(u) === selectedPaUserKey) || paPortalUsers[0] || null;
    if (!user) {
      if (paMatchedEl) paMatchedEl.textContent = 'Belum ada akun user non-root.';
      if (paDeptsGrid) paDeptsGrid.innerHTML = '';
      if (paEmpChipsEl) paEmpChipsEl.innerHTML = '';
      paintPaSummaryTable();
      return;
    }
    selectedPaUserKey = getUserScopeKey(user);
    host.dataset.opsPaUserKey = selectedPaUserKey;
    if (paUserSel && paUserSel.value !== selectedPaUserKey) {
      paUserSel.value = selectedPaUserKey;
      paUserSel._searchable?.sync?.();
    }

    const sc = getCurrentUserPaScopeDraft(user);
    const canEditPa = isCallerRoot;
    if (paEnabledInp) { paEnabledInp.checked = sc.enabled; paEnabledInp.disabled = !canEditPa; }
    if (paOnlyInp) { paOnlyInp.checked = sc.paOnly; paOnlyInp.disabled = !canEditPa || !sc.enabled; }
    if (paAllDeptsInp) { paAllDeptsInp.checked = sc.allDepartments; paAllDeptsInp.disabled = !canEditPa || !sc.enabled; }

    const allDepts = buildAllPaDepts();
    const selDeptSet = new Set(sc.departments || []);
    if (paDeptsGrid) {
      paDeptsGrid.innerHTML = allDepts.map(d => `
        <label class="ops-check" style="margin:0">
          <input type="checkbox" class="ops-pa-dept-cb" value="${esc(d)}" ${selDeptSet.has(d) ? 'checked' : ''} ${(!canEditPa || !sc.enabled || sc.allDepartments) ? 'disabled' : ''}>
          <span>${esc(d)}</span>
        </label>
      `).join('');
    }

    const specNiks = Array.isArray(sc.employeeNiks) ? sc.employeeNiks : [];
    if (paEmpPickSel) paEmpPickSel.disabled = !canEditPa || !sc.enabled || sc.allDepartments;
    if (paEmpAddBtn) paEmpAddBtn.disabled = !canEditPa || !sc.enabled || sc.allDepartments;
    if (paEmpChipsEl) {
      paEmpChipsEl.innerHTML = specNiks.length
        ? specNiks.map(nk => {
            const emp = empByCompactNik.get(nk);
            const lbl = emp ? `${emp.full_name} (${emp.employee_no} · ${emp.department || '-'})` : nk;
            return `
              <span class="ops-pa-emp-chip">
                <span>${esc(lbl)}</span>
                ${canEditPa && sc.enabled && !sc.allDepartments ? `<button type="button" class="ops-pa-chip-del" data-pa-del-nik="${esc(nk)}" aria-label="Hapus">×</button>` : ''}
              </span>
            `;
          }).join('')
        : '<span class="muted">Belum ada karyawan khusus dipilih.</span>';
    }

    const resolvedPreview = resolvePaScopeForProfile({ ...user, isRootAdmin: false }, draftMenuPerms, draftPaScopes);
    const matchedCount = resolvedPreview.allowed ? filterEmployeesForPaScope(activeNonAdminEmps, resolvedPreview).length : 0;
    if (paMatchedEl) {
      paMatchedEl.textContent = resolvedPreview.allowed
        ? `${matchedCount} karyawan aktif`
        : 'Portal /PA nonaktif untuk akun ini';
    }
    paintPaSummaryTable();
  };

  const initPaConfigPanel = async () => {
    try {
      let users = [];
      if (typeof ctx.getPortalUsers === 'function') {
        users = await ctx.getPortalUsers().catch(() => []);
      } else if (!ctx.isDemoMode && typeof ctx.supabase?.rpc === 'function') {
        const res = await safeRpcCall(ctx.supabase, 'list_portal_users');
        users = Array.isArray(res?.data) ? res.data : [];
      }
      paPortalUsers = (Array.isArray(users) ? users : []).filter(u => !isRootAdminAccount(u));

      if (typeof ctx.getUserPaScopes === 'function') {
        draftPaScopes = structuredClone(normalizeUserPaScopes(await Promise.resolve(ctx.getUserPaScopes()).catch(() => ({}))));
      } else if (ctx.isDemoMode || !ctx.supabase) {
        try { draftPaScopes = normalizeUserPaScopes(JSON.parse(localStorage.getItem('hrga_demo_user_pa_scopes_v1') || '{}')); } catch { draftPaScopes = {}; }
      } else {
        const { data } = await ctx.supabase.from('portal_settings').select('value').eq('key', 'user_pa_scopes_v1').maybeSingle();
        draftPaScopes = normalizeUserPaScopes(data?.value || {});
      }

      if (typeof ctx.getUserMenuPermissions === 'function') {
        draftMenuPerms = structuredClone(normalizeUserMenuPermissions(await Promise.resolve(ctx.getUserMenuPermissions()).catch(() => ({}))));
      } else if (ctx.isDemoMode || !ctx.supabase) {
        try { draftMenuPerms = normalizeUserMenuPermissions(JSON.parse(localStorage.getItem('hrga_demo_user_menu_perms_v1') || '{}')); } catch { draftMenuPerms = {}; }
      } else {
        const { data } = await ctx.supabase.from('portal_settings').select('value').eq('key', 'user_menu_permissions_v1').maybeSingle();
        draftMenuPerms = normalizeUserMenuPermissions(data?.value || {});
      }

      const loadedMap = await loadPaEvaluatorMappings(ctx);
      draftEvaluatorMappings = {
        byDept: { ...(loadedMap?.byDept || {}) },
        byEmployeeNik: { ...(loadedMap?.byEmployeeNik || {}) }
      };
      paMapLoaded = true;
      paintPaMappingsUi();

      if (paUserSel) {
        paUserSel.innerHTML = paPortalUsers.length
          ? paPortalUsers.map(u => {
              const k = getUserScopeKey(u);
              return `<option value="${esc(k)}">${esc(u.display_name || '-')} (${esc(u.employee_nik || u.username)})</option>`;
            }).join('')
          : '<option value="">Belum ada user non-root</option>';
        if (!selectedPaUserKey || !paPortalUsers.some(u => getUserScopeKey(u) === selectedPaUserKey)) {
          selectedPaUserKey = paPortalUsers[0] ? getUserScopeKey(paPortalUsers[0]) : '';
        }
        paUserSel.value = selectedPaUserKey;
        enhanceSearchableSelect(paUserSel, { placeholder: 'Pilih akun penilai…' });
      }
      paConfigLoaded = true;
      paintPaEditorForSelected();
    } catch {
      if (paMatchedEl) paMatchedEl.textContent = 'Gagal memuat daftar user.';
    }
  };

  const paintPaMappingsUi = () => {
    const allDepts = buildAllPaDepts();
    if (paDeptMapTbody) {
      paDeptMapTbody.innerHTML = allDepts.length
        ? allDepts.map(dept => {
            const entry = draftEvaluatorMappings.byDept[dept] || {};
            return `
              <tr class="ops-pa-dept-map-row" data-dept="${esc(dept)}">
                <td><strong>${esc(dept)}</strong></td>
                <td><input type="text" list="ops-pa-person-datalist" class="input ops-pa-map-p1" value="${esc(entry.penilai_1 || '')}" placeholder="Kosongkan jika belum dipetakan"></td>
                <td><input type="text" list="ops-pa-person-datalist" class="input ops-pa-map-p2" value="${esc(entry.penilai_2 || '')}" placeholder="Kosongkan jika belum dipetakan"></td>
              </tr>
            `;
          }).join('')
        : '<tr><td colspan="3" class="empty">Belum ada departemen.</td></tr>';
    }
    if (paEmpMapTbody) {
      const empRows = Object.entries(draftEvaluatorMappings.byEmployeeNik || {});
      paEmpMapTbody.innerHTML = empRows.length
        ? empRows.map(([nk, entry]) => `
            <tr class="ops-pa-emp-map-row">
              <td><select class="input ops-pa-emp-map-sel" data-searchable-ph="Pilih karyawan…">${empOptions(nk)}</select></td>
              <td><input type="text" list="ops-pa-person-datalist" class="input ops-pa-map-p1" value="${esc(entry?.penilai_1 || '')}" placeholder="Penilai I (Proper Case)"></td>
              <td><input type="text" list="ops-pa-person-datalist" class="input ops-pa-map-p2" value="${esc(entry?.penilai_2 || '')}" placeholder="Penilai II (Proper Case)"></td>
              <td><button type="button" class="btn btn-sm btn-secondary ops-pa-emp-map-del">Hapus</button></td>
            </tr>
          `).join('')
        : '<tr class="ops-pa-emp-map-empty"><td colspan="4" class="empty">Belum ada pengecualian penilai per karyawan.</td></tr>';
    }
  };

  const collectPaMappingsFromDom = () => {
    const raw = { byDept: {}, byEmployeeNik: {} };
    paDeptMapTbody?.querySelectorAll('.ops-pa-dept-map-row').forEach(tr => {
      const dept = tr.dataset.dept || '';
      const p1 = toProperCaseName(tr.querySelector('.ops-pa-map-p1')?.value || '');
      const p2 = toProperCaseName(tr.querySelector('.ops-pa-map-p2')?.value || '');
      if (dept && (p1 || p2)) {
        raw.byDept[dept] = { penilai_1: p1, penilai_2: p2 };
      }
    });
    paEmpMapTbody?.querySelectorAll('.ops-pa-emp-map-row').forEach(tr => {
      const nk = compactNik(tr.querySelector('.ops-pa-emp-map-sel')?.value || '');
      const p1 = toProperCaseName(tr.querySelector('.ops-pa-map-p1')?.value || '');
      const p2 = toProperCaseName(tr.querySelector('.ops-pa-map-p2')?.value || '');
      if (nk && (p1 || p2)) {
        raw.byEmployeeNik[nk] = { penilai_1: p1, penilai_2: p2 };
      }
    });
    return normalizePaEvaluatorMappings(raw);
  };

  const commitPaMappingsSave = async ({ silentBanner = false } = {}) => {
    if (!paMapLoaded) return;
    const normalized = collectPaMappingsFromDom();
    draftEvaluatorMappings = normalized;
    await savePaEvaluatorMappings(ctx, normalized);
    paMapDirty = false;
    paintPaMappingsUi();
    void recordWorkspaceActivity(ctx, {
      module: 'settings',
      action: 'save_pa_evaluator_mappings',
      status: 'success',
      target_type: 'portal_settings',
      target_id: 'pa_evaluator_mappings_v1',
      summary: `Menyimpan pemetaan Penilai I & II (${Object.keys(normalized.byDept).length} dept, ${Object.keys(normalized.byEmployeeNik).length} karyawan)`
    });
    if (!silentBanner) {
      showInlineBanner(host, 'Pemetaan Penilai I & Penilai II berhasil disimpan.', 'ok');
    }
  };

  const commitPaScopeSave = async ({ silentBanner = false } = {}) => {
    if (!isCallerRoot || !paConfigLoaded) return;
    const cleanScopes = normalizeUserPaScopes(draftPaScopes);
    const cleanPerms = normalizeUserMenuPermissions(draftMenuPerms);
    if (typeof ctx.saveUserPaScopesAndMenuPerms === 'function') {
      await ctx.saveUserPaScopesAndMenuPerms(cleanScopes, cleanPerms);
    } else if (ctx.isDemoMode || !ctx.supabase) {
      try {
        localStorage.setItem('hrga_demo_user_pa_scopes_v1', JSON.stringify(cleanScopes));
        localStorage.setItem('hrga_demo_user_menu_perms_v1', JSON.stringify(cleanPerms));
      } catch {}
    } else {
      const { error } = await savePortalSettingsBatch(ctx.supabase, [
        { key: 'user_pa_scopes_v1', value: cleanScopes },
        { key: 'user_menu_permissions_v1', value: cleanPerms }
      ]);
      if (error) throw error;
    }
    paConfigDirty = false;
    void recordWorkspaceActivity(ctx, {
      module: 'settings',
      action: 'save_pa_scopes',
      status: 'success',
      target_type: 'portal_settings',
      target_id: 'user_pa_scopes_v1',
      summary: `Menyimpan konfigurasi penilai Portal /PA (${Object.keys(cleanScopes).length} kunci)`
    });
    if (!silentBanner) {
      showInlineBanner(host, 'Konfigurasi penilai Portal /PA berhasil disimpan.', 'ok');
    }
  };

  const collectPaRubricFromForm = () => {
    if (!mountedTabs.has('pa')) {
      return normalizePaSettings(s.pa || DEFAULT_PA_RUBRIC_CONFIG);
    }
    const rawAspects = {};
    for (const asp of PA_ASPECTS) {
      const readB = (tk, edge, fb) => {
        const inp = host.querySelector(`[data-pa-bound="${asp.key}|${tk}|${edge}"]`);
        return inp ? Number(inp.value) : fb;
      };
      const defB = DEFAULT_PA_RUBRIC_CONFIG.aspects[asp.key];
      rawAspects[asp.key] = {
        kurang: { min: readB('kurang', 'min', defB.kurang.min), max: readB('kurang', 'max', defB.kurang.max) },
        cukup: { min: readB('cukup', 'min', defB.cukup.min), max: readB('cukup', 'max', defB.cukup.max) },
        baik: { min: readB('baik', 'min', defB.baik.min), max: readB('baik', 'max', defB.baik.max) }
      };
    }
    return normalizePaSettings({
      cutoffEnabled: Boolean(host.querySelector('#pa-cutoff-enabled')?.checked),
      cutoffDay: host.querySelector('#pa-cutoff-day')?.value,
      cutoffMonth: host.querySelector('#pa-cutoff-month')?.value,
      aspects: rawAspects,
      disiplinRules: {
        aMaxBaik: host.querySelector('#pa-dr-a-baik')?.value,
        pgMaxBaik: host.querySelector('#pa-dr-pg-baik')?.value,
        iMaxBaik: host.querySelector('#pa-dr-i-baik')?.value,
        tRateBaik: host.querySelector('#pa-dr-t-baik')?.value,
        paRateBaik: host.querySelector('#pa-dr-pa-baik')?.value,
        izinRateBaik: host.querySelector('#pa-dr-izin-baik')?.value,
        aMinKurang: host.querySelector('#pa-dr-a-kurang')?.value,
        tRateKurang: host.querySelector('#pa-dr-t-kurang')?.value,
        izinRateKurang: host.querySelector('#pa-dr-izin-kurang')?.value,
        paRateKurang: host.querySelector('#pa-dr-pa-kurang')?.value,
        sp2Sp3TriggersKurang: Boolean(host.querySelector('#pa-dr-sp23-kurang')?.checked),
        tgrnSp1DisallowsBaik: Boolean(host.querySelector('#pa-dr-sp1-nobaik')?.checked)
      },
      stepThresholds: {
        plus3: host.querySelector('#pa-st-p3')?.value,
        plus2: host.querySelector('#pa-st-p2')?.value,
        plus1: host.querySelector('#pa-st-p1')?.value,
        zero: host.querySelector('#pa-st-zero')?.value
      }
    });
  };

  const bindPaTab = async () => {
    paUserSel = host.querySelector('#ops-pa-user-select');
    paMatchedEl = host.querySelector('#ops-pa-matched-summary');
    paEnabledInp = host.querySelector('#ops-pa-cfg-enabled');
    paOnlyInp = host.querySelector('#ops-pa-cfg-only');
    paAllDeptsInp = host.querySelector('#ops-pa-cfg-all-depts');
    paDeptsGrid = host.querySelector('#ops-pa-depts-grid');
    paEmpPickSel = host.querySelector('#ops-pa-emp-pick');
    paEmpAddBtn = host.querySelector('#ops-pa-emp-add');
    paEmpChipsEl = host.querySelector('#ops-pa-emp-chips');
    paSummaryTbody = host.querySelector('#ops-pa-summary-tbody');
    paSaveBtn = host.querySelector('#ops-pa-scope-save');
    paDeptMapTbody = host.querySelector('#ops-pa-dept-map-tbody');
    paEmpMapTbody = host.querySelector('#ops-pa-emp-map-tbody');
    paEmpMapAddBtn = host.querySelector('#ops-pa-emp-map-add');
    paMapSaveBtn = host.querySelector('#ops-pa-map-save');

    const updateSelectedPaUserScope = mutator => {
      const user = paPortalUsers.find(u => getUserScopeKey(u) === selectedPaUserKey);
      if (!user || !isCallerRoot) return;
      const next = getCurrentUserPaScopeDraft(user);
      mutator(next);
      setDraftScopeForUser(user, next);
      paintPaEditorForSelected();
    };

    paUserSel?.addEventListener('change', () => {
      selectedPaUserKey = paUserSel.value || '';
      paintPaEditorForSelected();
    });
    paEnabledInp?.addEventListener('change', () => {
      updateSelectedPaUserScope(sc => {
        sc.enabled = paEnabledInp.checked;
        if (!sc.enabled) sc.paOnly = false;
      });
    });
    paOnlyInp?.addEventListener('change', () => {
      updateSelectedPaUserScope(sc => {
        sc.paOnly = paOnlyInp.checked;
        if (sc.paOnly) sc.enabled = true;
      });
    });
    paAllDeptsInp?.addEventListener('change', () => {
      updateSelectedPaUserScope(sc => {
        sc.allDepartments = paAllDeptsInp.checked;
        if (sc.allDepartments) sc.enabled = true;
      });
    });
    paDeptsGrid?.addEventListener('change', e => {
      if (!e.target.classList?.contains('ops-pa-dept-cb')) return;
      const checkedDepts = [...paDeptsGrid.querySelectorAll('.ops-pa-dept-cb:checked')].map(cb => cb.value);
      updateSelectedPaUserScope(sc => {
        sc.enabled = true;
        sc.allDepartments = false;
        sc.departments = checkedDepts;
      });
    });
    host.querySelector('#ops-pa-dept-all')?.addEventListener('click', () => {
      updateSelectedPaUserScope(sc => {
        sc.enabled = true;
        sc.allDepartments = false;
        sc.departments = buildAllPaDepts();
      });
    });
    host.querySelector('#ops-pa-dept-clear')?.addEventListener('click', () => {
      updateSelectedPaUserScope(sc => {
        sc.allDepartments = false;
        sc.departments = [];
      });
    });
    paEmpAddBtn?.addEventListener('click', () => {
      const pickedNik = compactNik(paEmpPickSel?.value || '');
      if (!pickedNik) return;
      updateSelectedPaUserScope(sc => {
        sc.enabled = true;
        sc.allDepartments = false;
        if (!sc.employeeNiks.includes(pickedNik)) sc.employeeNiks.push(pickedNik);
      });
      if (paEmpPickSel) {
        paEmpPickSel.value = '';
        paEmpPickSel._searchable?.sync?.();
      }
    });
  paEmpChipsEl?.addEventListener('click', e => {
    const delBtn = e.target.closest('[data-pa-del-nik]');
    if (!delBtn) return;
    const nik = delBtn.dataset.paDelNik;
    updateSelectedPaUserScope(sc => {
      sc.employeeNiks = sc.employeeNiks.filter(x => x !== nik);
    });
  });
  paSummaryTbody?.addEventListener('click', e => {
    const pickBtn = e.target.closest('[data-pa-user]');
    if (!pickBtn) return;
    selectedPaUserKey = pickBtn.dataset.paUser || '';
    paintPaEditorForSelected();
  });
  paDeptMapTbody?.addEventListener('change', e => {
    if (e.target.matches('.ops-pa-map-p1, .ops-pa-map-p2')) {
      e.target.value = toProperCaseName(e.target.value);
      paMapDirty = true;
    }
  });
  paEmpMapTbody?.addEventListener('change', e => {
    if (e.target.matches('.ops-pa-map-p1, .ops-pa-map-p2')) {
      e.target.value = toProperCaseName(e.target.value);
      paMapDirty = true;
    } else if (e.target.matches('.ops-pa-emp-map-sel')) {
      paMapDirty = true;
    }
  });
  paEmpMapAddBtn?.addEventListener('click', () => {
    if (!paEmpMapTbody) return;
    paEmpMapTbody.querySelector('.ops-pa-emp-map-empty')?.remove();
    const tr = document.createElement('tr');
    tr.className = 'ops-pa-emp-map-row';
    tr.innerHTML = `
      <td><select class="input ops-pa-emp-map-sel">${empOptions('')}</select></td>
      <td><input type="text" list="ops-pa-person-datalist" class="input ops-pa-map-p1" value="" placeholder="Penilai I (Proper Case)"></td>
      <td><input type="text" list="ops-pa-person-datalist" class="input ops-pa-map-p2" value="" placeholder="Penilai II (Proper Case)"></td>
      <td><button type="button" class="btn btn-sm btn-secondary ops-pa-emp-map-del">Hapus</button></td>
    `;
    paEmpMapTbody.appendChild(tr);
    enhanceSearchableSelect(tr.querySelector('.ops-pa-emp-map-sel'), { placeholder: 'Pilih karyawan…' });
    paMapDirty = true;
  });
  paEmpMapTbody?.addEventListener('click', e => {
    if (!e.target.classList?.contains('ops-pa-emp-map-del')) return;
    e.target.closest('.ops-pa-emp-map-row')?.remove();
    paMapDirty = true;
  });
    paMapSaveBtn?.addEventListener('click', async () => {
      paMapSaveBtn.disabled = true;
      paMapSaveBtn.textContent = 'Menyimpan…';
      try {
        await commitPaMappingsSave({ silentBanner: false });
        evictDependentIdbCaches(['pa']);
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal menyimpan pemetaan penilai.'), 'error');
      } finally {
        paMapSaveBtn.disabled = false;
        paMapSaveBtn.textContent = 'Simpan Pemetaan Penilai';
      }
    });

    paSaveBtn?.addEventListener('click', async () => {
      paSaveBtn.disabled = true;
      paSaveBtn.textContent = 'Menyimpan…';
      try {
        await commitPaScopeSave({ silentBanner: false });
        if (paMapLoaded && paMapDirty) {
          await commitPaMappingsSave({ silentBanner: true });
        }
        evictDependentIdbCaches(['pa', 'permissions']);
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal menyimpan konfigurasi /PA.'), 'error');
      } finally {
        paSaveBtn.disabled = false;
        paSaveBtn.textContent = 'Simpan Konfigurasi /PA';
      }
    });

  host.querySelector('#ops-pa-rubric-reset')?.addEventListener('click', () => {
    const def = DEFAULT_PA_RUBRIC_CONFIG;
    for (const asp of PA_ASPECTS) {
      const b = def.aspects[asp.key];
      for (const tk of ['kurang', 'cukup', 'baik']) {
        const minInp = host.querySelector(`[data-pa-bound="${asp.key}|${tk}|min"]`);
        const maxInp = host.querySelector(`[data-pa-bound="${asp.key}|${tk}|max"]`);
        if (minInp) minInp.value = String(b[tk].min);
        if (maxInp) maxInp.value = String(b[tk].max);
      }
    }
    const setVal = (sel, v) => { const el = host.querySelector(sel); if (el) el.value = String(v); };
    setVal('#pa-dr-a-baik', def.disiplinRules.aMaxBaik);
    setVal('#pa-dr-pg-baik', def.disiplinRules.pgMaxBaik);
    setVal('#pa-dr-i-baik', def.disiplinRules.iMaxBaik);
    setVal('#pa-dr-t-baik', def.disiplinRules.tRateBaik);
    setVal('#pa-dr-pa-baik', def.disiplinRules.paRateBaik);
    setVal('#pa-dr-izin-baik', def.disiplinRules.izinRateBaik);
    setVal('#pa-dr-a-kurang', def.disiplinRules.aMinKurang);
    setVal('#pa-dr-t-kurang', def.disiplinRules.tRateKurang);
    setVal('#pa-dr-izin-kurang', def.disiplinRules.izinRateKurang);
    setVal('#pa-dr-pa-kurang', def.disiplinRules.paRateKurang);
    setVal('#pa-st-p3', def.stepThresholds.plus3);
    setVal('#pa-st-p2', def.stepThresholds.plus2);
    setVal('#pa-st-p1', def.stepThresholds.plus1);
    setVal('#pa-st-zero', def.stepThresholds.zero);
    const coEn = host.querySelector('#pa-cutoff-enabled');
    const coDay = host.querySelector('#pa-cutoff-day');
    const coMonth = host.querySelector('#pa-cutoff-month');
    if (coEn) coEn.checked = def.cutoffEnabled !== false;
    if (coDay) {
      coDay.value = String(def.cutoffDay);
      coDay.disabled = def.cutoffEnabled === false;
    }
    if (coMonth) {
      coMonth.value = String(def.cutoffMonth);
      coMonth.disabled = def.cutoffEnabled === false;
    }
    const sp23 = host.querySelector('#pa-dr-sp23-kurang');
    const sp1 = host.querySelector('#pa-dr-sp1-nobaik');
    if (sp23) sp23.checked = def.disiplinRules.sp2Sp3TriggersKurang !== false;
    if (sp1) sp1.checked = def.disiplinRules.tgrnSp1DisallowsBaik !== false;
    showInlineBanner(host, 'Nilai input rumus PA dikembalikan ke default. Klik Simpan Rumus PA untuk menerapkan.', 'ok');
  });

  host.querySelector('#pa-cutoff-enabled')?.addEventListener('change', ev => {
    const enabled = Boolean(ev.currentTarget.checked);
    const coDay = host.querySelector('#pa-cutoff-day');
    const coMonth = host.querySelector('#pa-cutoff-month');
    if (coDay) coDay.disabled = !enabled;
    if (coMonth) coMonth.disabled = !enabled;
  });

    host.querySelector('#ops-pa-rubric-save')?.addEventListener('click', async ev => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const nextPa = collectPaRubricFromForm();
        const next = normalizeOpsSettings({ ...state.settings, pa: nextPa });
        state.settings = next;
        if (ctx.isDemoMode) saveDemoOpsState(state);
        else {
          const { error } = await savePortalSettingsBatch(ctx.supabase, [{ key: OPS_SETTINGS_KEY, value: next }]);
          if (error) throw error;
          invalidateOpsDomain(['settings']);
          syncOpsStateCache(state, ctx);
        }
        invalidatePaWorkspaceCaches();
        evictDependentIdbCaches(['settings', 'pa']);
        await renderOpsSettingsView(host, ctx);
        showInlineBanner(host, 'Rumus kelompok nilai PA berhasil disimpan.', 'ok');
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal menyimpan rumus PA.'), 'error');
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });

    paInitPromise = initPaConfigPanel();
    await paInitPromise;
  };

  let logsOffset = 0;
  let logsTotal = 0;
  let lastLogRows = [];
  const loadAndRenderActivityLogs = async () => {
    const tbody = host.querySelector('#ops-logs-tbody');
    const summaryEl = host.querySelector('#ops-logs-summary');
    const prevBtn = host.querySelector('#ops-logs-prev');
    const nextBtn = host.querySelector('#ops-logs-next');
    if (!tbody) return;
    const actorVal = host.querySelector('#ops-logs-actor')?.value || 'all';
    const statusVal = host.querySelector('#ops-logs-status')?.value || 'all';
    const moduleVal = host.querySelector('#ops-logs-module')?.value || 'all';
    const fromVal = host.querySelector('#ops-logs-from')?.value || '';
    const toVal = host.querySelector('#ops-logs-to')?.value || '';
    const queryVal = host.querySelector('#ops-logs-search')?.value || '';
    const limitVal = Number(host.querySelector('#ops-logs-limit')?.value || 50) || 50;

    tbody.innerHTML = '<tr><td colspan="7" class="empty">Memuat log aktivitas…</td></tr>';
    try {
      const res = await fetchWorkspaceActivityLogs(ctx, {
        limit: limitVal,
        offset: logsOffset,
        module: moduleVal,
        status: statusVal,
        actorType: actorVal,
        dateFrom: fromVal,
        dateTo: toVal,
        query: queryVal
      });
      const rows = Array.isArray(res?.rows) ? res.rows : [];
      lastLogRows = rows;
      logsTotal = Number(res?.total || 0);
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty">Belum ada aktivitas sesuai filter.</td></tr>';
      } else {
        tbody.innerHTML = rows.map((r, idx) => {
          const modLbl = ACTIVITY_MODULE_LABELS[r.module] || r.module || 'system';
          const actorName = r.actor_name || r.actor_username || r.actor_nik || 'System';
          const actorNik = r.actor_nik || r.actor_username || '';
          const effActorType = String(r.actor_type || r.details?.actor_type || 'human').toLowerCase();
          const effSource = r.source || r.details?.source || (effActorType === 'agent' ? 'hermes_vps' : 'web');
          const effStatus = String(r.status || r.details?.original_status || 'success').toLowerCase();
          const statusLbl = ACTIVITY_STATUS_LABELS[effStatus] || effStatus;
          const statusCls = effStatus === 'failed' || effStatus === 'blocked'
            ? 'text-danger'
            : (effStatus === 'dry_run' ? '' : '');
          const tier = String(r.risk_tier || r.details?.risk_tier || '').toUpperCase();
          const srcLbl = ACTIVITY_SOURCE_LABELS[effSource] || (effActorType === 'agent' ? 'Hermes VPS' : 'Web');
          const errHtml = r.error_message ? `<div class="text-danger"><small>${esc(r.error_message)}</small></div>` : '';
          const polHtml = r.policy_reason ? `<div class="text-danger"><small>${esc(r.policy_reason)}</small></div>` : '';
          const targetHtml = r.target_id ? ` <small class="muted">· ${esc(r.target_id)}</small>` : '';
          return `
            <tr data-log-idx="${idx}" style="cursor:pointer">
              <td class="nowrap" style="font-variant-numeric:tabular-nums"><small>${esc(formatActivityTimestamp(r.created_at))}</small></td>
              <td><b>${esc(actorName)}</b>${actorNik ? `<br><small class="muted">${esc(actorNik)}</small>` : ''}</td>
              <td class="nowrap"><small>${esc(srcLbl)}${tier ? ` · ${esc(tier)}` : ''}</small></td>
              <td class="nowrap"><small>${esc(modLbl)}</small></td>
              <td><code>${esc(r.action || '-')}</code></td>
              <td class="nowrap ${statusCls}"><b><small>${esc(statusLbl)}</small></b></td>
              <td>${esc(r.summary || '-')}${targetHtml}${polHtml}${errHtml}</td>
            </tr>
          `;
        }).join('');
      }
      const startRow = logsTotal ? logsOffset + 1 : 0;
      const endRow = Math.min(logsTotal, logsOffset + rows.length);
      if (summaryEl) summaryEl.textContent = `${startRow}–${endRow} / ${logsTotal}`;
      if (prevBtn) prevBtn.disabled = logsOffset <= 0;
      if (nextBtn) nextBtn.disabled = logsOffset + limitVal >= logsTotal;
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty text-danger">${esc(formatAppError(err, 'Gagal memuat log aktivitas.'))}</td></tr>`;
    }
  };

  let agentStorageMode = 'supabase';
  const loadAndRenderAgentControl = async () => {
    const polTbody = host.querySelector('#agent-pol-tbody');
    const tokTbody = host.querySelector('#agent-tok-tbody');
    const metaEl = host.querySelector('#agent-ctrl-meta');
    if (!polTbody || !tokTbody) return;
    try {
      const bundle = await loadAgentControlBundle(ctx);
      agentStorageMode = bundle.storageMode || 'supabase';
      const ctrl = bundle.control || {};
      const enEl = host.querySelector('#agent-ctrl-enabled');
      const killEl = host.querySelector('#agent-ctrl-kill');
      const rateEl = host.querySelector('#agent-ctrl-rate');
      const batchEl = host.querySelector('#agent-ctrl-batch');
      const ttlEl = host.querySelector('#agent-ctrl-ttl');
      if (enEl) enEl.checked = ctrl.enabled !== false;
      if (killEl) killEl.checked = Boolean(ctrl.kill_switch_active);
      if (rateEl) rateEl.value = String(ctrl.rate_limit_per_min ?? 30);
      if (batchEl) batchEl.value = String(ctrl.max_write_batch_rows ?? 50);
      if (ttlEl) ttlEl.value = String(ctrl.preview_ttl_minutes ?? 15);
      if (metaEl) {
        const modeTxt = bundle.migrationNeeded ? 'Mode lokal (migrasi DB belum dijalankan)' : (bundle.storageMode === 'supabase' ? 'Supabase' : 'Demo lokal');
        const updTxt = ctrl.updated_at ? ` · Diperbarui ${formatActivityTimestamp(ctrl.updated_at)}` : '';
        metaEl.textContent = `${modeTxt}${updTxt}`;
      }

      const polMap = new Map((bundle.policies || []).map(p => [p.module_key, p]));
      polTbody.innerHTML = AGENT_MODULE_CATALOG.map(m => {
        const p = polMap.get(m.key) || { can_read: m.defaultRead, can_write: m.defaultWrite, can_export: m.defaultExport };
        const lockWrite = ['auth', 'hrms', 'settings', 'agent'].includes(m.key);
        return `
          <tr data-agent-mod="${esc(m.key)}">
            <td><b>${esc(m.label)}</b> <small class="muted">· ${esc(m.key)}</small></td>
            <td class="c"><input type="checkbox" class="agent-pol-read" ${p.can_read ? 'checked' : ''}></td>
            <td class="c"><input type="checkbox" class="agent-pol-write" ${p.can_write && !lockWrite ? 'checked' : ''} ${lockWrite ? 'disabled' : ''}></td>
            <td class="c"><input type="checkbox" class="agent-pol-export" ${p.can_export ? 'checked' : ''}></td>
            <td><small class="muted">${esc(m.tier3)}</small></td>
          </tr>
        `;
      }).join('');

      const tokens = bundle.tokens || [];
      if (!tokens.length) {
        tokTbody.innerHTML = '<tr><td colspan="6" class="empty">Belum ada token agent.</td></tr>';
      } else {
        tokTbody.innerHTML = tokens.map(t => `
          <tr>
            <td><b>${esc(t.label)}</b></td>
            <td><code>${esc(t.token_prefix)}…</code></td>
            <td><small class="${t.is_active ? '' : 'text-danger'}">${t.is_active ? 'Aktif' : 'Dicabut'}</small></td>
            <td><small>${esc(t.last_used_at ? formatActivityTimestamp(t.last_used_at) : '—')}</small></td>
            <td><small>${esc(t.expires_at ? formatActivityTimestamp(t.expires_at) : '—')}</small></td>
            <td>${t.is_active ? `<button type="button" class="btn btn-sm btn-secondary agent-tok-revoke" data-tok-id="${esc(t.id)}">Cabut</button>` : '<small class="muted">—</small>'}</td>
          </tr>
        `).join('');
      }
    } catch (err) {
      polTbody.innerHTML = `<tr><td colspan="5" class="empty text-danger">${esc(formatAppError(err, 'Gagal memuat Agent Control.'))}</td></tr>`;
    }
  };

  const bindAgentTab = () => {
    host.querySelector('#agent-ctrl-refresh')?.addEventListener('click', () => void loadAndRenderAgentControl());
    host.querySelector('#agent-ctrl-save')?.addEventListener('click', async () => {
      try {
        const saved = await saveAgentControlState(ctx, {
          enabled: Boolean(host.querySelector('#agent-ctrl-enabled')?.checked),
          kill_switch_active: Boolean(host.querySelector('#agent-ctrl-kill')?.checked),
          rate_limit_per_min: Number(host.querySelector('#agent-ctrl-rate')?.value || 30),
          max_write_batch_rows: Number(host.querySelector('#agent-ctrl-batch')?.value || 50),
          preview_ttl_minutes: Number(host.querySelector('#agent-ctrl-ttl')?.value || 15)
        }, agentStorageMode);
        void recordWorkspaceActivity(ctx, {
          module: 'agent',
          action: 'update_control_state',
          status: 'success',
          risk_tier: 'T3',
          summary: saved.kill_switch_active ? 'Kill Switch Agent diaktifkan' : 'Kontrol global Agent diperbarui',
          details: saved
        });
        showInlineBanner(host, 'Kontrol Agent tersimpan.', 'ok');
        await loadAndRenderAgentControl();
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal menyimpan kontrol Agent.'), 'err');
      }
    });

    host.querySelector('#agent-pol-tbody')?.addEventListener('change', async e => {
      const tr = e.target?.closest?.('tr[data-agent-mod]');
      if (!tr) return;
      const moduleKey = tr.dataset.agentMod;
      const policy = {
        module_key: moduleKey,
        can_read: Boolean(tr.querySelector('.agent-pol-read')?.checked),
        can_write: Boolean(tr.querySelector('.agent-pol-write')?.checked),
        can_export: Boolean(tr.querySelector('.agent-pol-export')?.checked)
      };
      try {
        await saveAgentModulePolicy(ctx, policy, agentStorageMode);
        void recordWorkspaceActivity(ctx, {
          module: 'agent',
          action: 'update_module_policy',
          status: 'success',
          risk_tier: 'T3',
          target_type: 'agent_module_policies',
          target_id: moduleKey,
          summary: `Update izin agent modul ${moduleKey}`,
          details: policy
        });
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal memperbarui izin modul.'), 'err');
      }
    });

    const selectTokenInput = (el) => {
      if (!el || typeof el.select !== 'function') return;
      el.focus();
      el.select();
      try {
        el.setSelectionRange(0, String(el.value || '').length);
      } catch {}
    };

    const copyViaExecCommand = (el, text) => {
      if (el && typeof el.select === 'function') {
        selectTokenInput(el);
        try {
          if (document.execCommand('copy')) return true;
        } catch {}
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try {
        ta.setSelectionRange(0, text.length);
      } catch {}
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {}
      ta.remove();
      return ok;
    };

    let copyBtnResetTimer = null;

    host.querySelector('#agent-tok-once-val')?.addEventListener('click', e => {
      selectTokenInput(e.currentTarget);
    });
    host.querySelector('#agent-tok-once-val')?.addEventListener('focus', e => {
      selectTokenInput(e.currentTarget);
    });

    host.querySelector('#agent-tok-create')?.addEventListener('click', async () => {
      const label = host.querySelector('#agent-tok-label')?.value || '';
      const expDays = Number(host.querySelector('#agent-tok-exp')?.value ?? 90);
      try {
        const { tokenRow, plaintextToken } = await createAgentToken(ctx, { label, expiresDays: expDays }, agentStorageMode);
        const box = host.querySelector('#agent-tok-once');
        const valEl = host.querySelector('#agent-tok-once-val');
        const copyBtn = host.querySelector('#agent-tok-copy');
        if (valEl) valEl.value = plaintextToken;
        if (copyBtn) {
          clearTimeout(copyBtnResetTimer);
          copyBtn.textContent = 'Salin';
        }
        if (box) box.classList.remove('hidden');
        if (host.querySelector('#agent-tok-label')) host.querySelector('#agent-tok-label').value = '';
        void recordWorkspaceActivity(ctx, {
          module: 'agent',
          action: 'create_token',
          status: 'success',
          risk_tier: 'T3',
          target_type: 'agent_tokens',
          target_id: tokenRow.id,
          summary: `Membuat token agent "${tokenRow.label}" (${tokenRow.token_prefix}…)`
        });
        await loadAndRenderAgentControl();
        if (valEl) selectTokenInput(valEl);
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal membuat token agent.'), 'err');
      }
    });

    host.querySelector('#agent-tok-copy')?.addEventListener('click', async () => {
      const valEl = host.querySelector('#agent-tok-once-val');
      const copyBtn = host.querySelector('#agent-tok-copy');
      const txt = valEl?.value || valEl?.textContent || '';
      if (!txt) return;

      let copied = false;
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();

      if (inIframe) {
        copied = copyViaExecCommand(valEl, txt);
      }
      if (!copied && window.isSecureContext && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(txt);
          copied = true;
        } catch {}
      }
      if (!copied && !inIframe) {
        copied = copyViaExecCommand(valEl, txt);
      }

      if (copied) {
        if (copyBtn) {
          copyBtn.textContent = 'Tersalin';
          clearTimeout(copyBtnResetTimer);
          copyBtnResetTimer = setTimeout(() => {
            copyBtn.textContent = 'Salin';
          }, 1800);
        }
        showInlineBanner(host, 'Token disalin.', 'ok');
      } else {
        selectTokenInput(valEl);
        showInlineBanner(host, 'Clipboard diblokir browser — token sudah diblok, tekan Ctrl+C / Cmd+C.', 'error');
      }
    });

    host.querySelector('#agent-tok-tbody')?.addEventListener('click', async e => {
      const btn = e.target?.closest?.('.agent-tok-revoke');
      if (!btn) return;
      const tokId = btn.dataset.tokId;
      if (!tokId) return;
      try {
        await revokeAgentToken(ctx, tokId, agentStorageMode);
        void recordWorkspaceActivity(ctx, {
          module: 'agent',
          action: 'revoke_token',
          status: 'success',
          risk_tier: 'T3',
          target_type: 'agent_tokens',
          target_id: tokId,
          summary: `Mencabut token agent (${tokId})`
        });
        await loadAndRenderAgentControl();
      } catch (err) {
        showInlineBanner(host, formatAppError(err, 'Gagal mencabut token.'), 'err');
      }
    });

    void loadAndRenderAgentControl();
  };

  const bindLogsTab = () => {
    host.querySelector('#ops-logs-refresh')?.addEventListener('click', () => void loadAndRenderActivityLogs());
    host.querySelector('#ops-logs-actor')?.addEventListener('change', () => { logsOffset = 0; void loadAndRenderActivityLogs(); });
    host.querySelector('#ops-logs-status')?.addEventListener('change', () => { logsOffset = 0; void loadAndRenderActivityLogs(); });
    host.querySelector('#ops-logs-module')?.addEventListener('change', () => { logsOffset = 0; void loadAndRenderActivityLogs(); });
    host.querySelector('#ops-logs-from')?.addEventListener('change', () => { logsOffset = 0; void loadAndRenderActivityLogs(); });
    host.querySelector('#ops-logs-to')?.addEventListener('change', () => { logsOffset = 0; void loadAndRenderActivityLogs(); });
    host.querySelector('#ops-logs-limit')?.addEventListener('change', () => { logsOffset = 0; void loadAndRenderActivityLogs(); });
    bindDebouncedInput(host.querySelector('#ops-logs-search'), () => {
      logsOffset = 0;
      void loadAndRenderActivityLogs();
    }, 220);
    host.querySelector('#ops-logs-export-csv')?.addEventListener('click', () => {
      const csv = buildActivityLogsCsv(lastLogRows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit_log_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
    host.querySelector('#ops-logs-tbody')?.addEventListener('click', e => {
      const tr = e.target?.closest?.('tr[data-log-idx]');
      if (!tr) return;
      const row = lastLogRows[Number(tr.dataset.logIdx)];
      if (!row) return;
      const box = host.querySelector('#ops-logs-detail-box');
      const titleEl = host.querySelector('#ops-logs-detail-title');
      const jsonEl = host.querySelector('#ops-logs-detail-json');
      if (titleEl) titleEl.textContent = `${row.module} · ${row.action} · ${formatActivityTimestamp(row.created_at)}`;
      if (jsonEl) jsonEl.textContent = JSON.stringify({
        request_id: row.request_id || undefined,
        actor_type: row.actor_type || 'human',
        source: row.source || 'web',
        risk_tier: row.risk_tier || 'T2',
        duration_ms: row.duration_ms ?? undefined,
        policy_reason: row.policy_reason || undefined,
        error_message: row.error_message || undefined,
        before_after_diff: row.before_after_diff || row.details?.diff || undefined,
        details: row.details || {}
      }, null, 2);
      if (box) box.classList.remove('hidden');
    });
    host.querySelector('#ops-logs-detail-close')?.addEventListener('click', () => {
      host.querySelector('#ops-logs-detail-box')?.classList.add('hidden');
    });
    host.querySelector('#ops-logs-prev')?.addEventListener('click', () => {
      const limitVal = Number(host.querySelector('#ops-logs-limit')?.value || 50) || 50;
      logsOffset = Math.max(0, logsOffset - limitVal);
      void loadAndRenderActivityLogs();
    });
    host.querySelector('#ops-logs-next')?.addEventListener('click', () => {
      const limitVal = Number(host.querySelector('#ops-logs-limit')?.value || 50) || 50;
      if (logsOffset + limitVal < logsTotal) {
        logsOffset += limitVal;
        void loadAndRenderActivityLogs();
      }
    });
    host.querySelector('#ops-purge-uploaded-att-btn')?.addEventListener('click', async () => {
      const { openDangerPasswordModal } = await import('../../app/admin-modals.js?v=20261124-hrga-workspace-22');
      openDangerPasswordModal({
        kicker: 'ZONA BERBAHAYA · VERIFIKASI PASSWORD',
        title: 'Hapus Semua Data Upload Attendance?',
        message: 'Seluruh riwayat batch upload, log mentah absensi, dan antrean pengecualian akan dihapus permanen. Penyesuaian manual HR yang terkonfirmasi dan pemetaan alias NIK tetap dipertahankan. Masukkan password otorisasi untuk melanjutkan.',
        confirmLabel: 'Hapus Semua Upload Attendance',
        onConfirm: async pwd => {
          try {
            const res = await purgeUploadedAttendanceData(ctx, pwd);
            evictDependentIdbCaches(['attendance', 'staff_comp', 'staff_meal', 'monthly_recaps', 'pa']);
            void recordWorkspaceActivity(ctx, {
              module: 'settings',
              action: 'purge_uploaded_attendance',
              status: 'success',
              summary: `Menghapus seluruh data upload attendance (${Number(res?.deleted_events || 0)} log, ${Number(res?.deleted_batches || 0)} batch)`,
              details: res
            });
            await renderOpsSettingsView(host, ctx);
            showInlineBanner(
              host,
              `Semua data upload attendance berhasil dihapus (${Number(res?.deleted_events || 0)} log absensi & ${Number(res?.deleted_batches || 0)} batch upload).`,
              'ok'
            );
          } catch (err) {
            void recordWorkspaceActivity(ctx, {
              module: 'settings',
              action: 'purge_uploaded_attendance',
              status: 'failed',
              summary: 'Gagal menghapus semua data upload attendance',
              error_message: formatAppError(err)
            });
            throw err;
          }
        }
      });
    });
    void loadAndRenderActivityLogs();
  };

  const syncPrApprovedToggle = checked => {
    const on = Boolean(checked);
    draftShowApprovedSignature = on;
    const prShowApprovedMain = host.querySelector('#set-stk-pr-show-approved');
    const prShowApprovedTab5 = host.querySelector('#set-stk-pr-show-approved-tab5');
    const prRightWrap = host.querySelector('#sig-pr-r-wrap');
    if (prShowApprovedMain) prShowApprovedMain.checked = on;
    if (prShowApprovedTab5) prShowApprovedTab5.checked = on;
    if (prRightWrap) prRightWrap.style.opacity = on ? '' : '0.55';
  };

  const bindSignatoriesTab = () => {
    const prShowApprovedMain = host.querySelector('#set-stk-pr-show-approved');
    if (prShowApprovedMain) prShowApprovedMain.checked = draftShowApprovedSignature;
    const prRightWrap = host.querySelector('#sig-pr-r-wrap');
    if (prRightWrap) prRightWrap.style.opacity = draftShowApprovedSignature ? '' : '0.55';
    prShowApprovedMain?.addEventListener('change', e => syncPrApprovedToggle(e.target.checked));
    host.querySelectorAll('.ops-sig-emp-pick').forEach(sel => {
      sel.addEventListener('change', () => {
        const opt = sel.selectedOptions[0];
        const prefix = sel.dataset.targetPrefix;
        if (!opt || !opt.value) return;
        host.querySelector(`#${prefix}-nik`).value = opt.value;
        host.querySelector(`#${prefix}-name`).value = opt.dataset.name || '';
        if (opt.dataset.pos) host.querySelector(`#${prefix}-title`).value = opt.dataset.pos;
      });
    });
  };

  const bindStationeryTab = () => {
    const prShowApprovedTab5 = host.querySelector('#set-stk-pr-show-approved-tab5');
    if (prShowApprovedTab5) prShowApprovedTab5.checked = draftShowApprovedSignature;
    prShowApprovedTab5?.addEventListener('change', e => syncPrApprovedToggle(e.target.checked));
  };

  const refreshRepExclCounts = () => {
    let grand = 0;
    for (const meta of REPORT_EXCLUSION_KEYS) {
      const n = host.querySelectorAll(`#rep-excl-tbody-${meta.key} .rep-excl-row`).length;
      grand += n;
      const badge = host.querySelector(`[data-rep-excl-count="${meta.key}"]`);
      if (badge) badge.textContent = String(n);
    }
    const navBadge = host.querySelector('#nav-rep-excl-total');
    if (navBadge) navBadge.textContent = String(grand);
  };

  const bindReportExclusionsTab = () => {
  host.querySelectorAll('[data-rep-excl-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextRepKey = btn.dataset.repExclTab;
      if (!nextRepKey) return;
      host.dataset.opsRepExclTab = nextRepKey;
      host.querySelectorAll('[data-rep-excl-tab]').forEach(b => b.classList.toggle('active', b.dataset.repExclTab === nextRepKey));
      host.querySelectorAll('[data-rep-excl-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.repExclPanel !== nextRepKey));
    });
  });

  const bindRepExclDel = btn => {
    btn?.addEventListener('click', () => {
      const tr = btn.closest('.rep-excl-row');
      const repKey = tr?.dataset?.repKey;
      const tbodyEl = tr?.parentElement;
      tr?.remove();
      if (tbodyEl && repKey && !tbodyEl.querySelector('.rep-excl-row')) {
        const lbl = REPORT_EXCLUSION_KEYS.find(m => m.key === repKey)?.label || repKey;
        tbodyEl.innerHTML = `<tr class="rep-excl-empty"><td colspan="4" class="empty">Belum ada karyawan dikecualikan pada ${esc(lbl)}.</td></tr>`;
      }
      refreshRepExclCounts();
    });
  };
  host.querySelectorAll('.rep-excl-del').forEach(bindRepExclDel);

  host.querySelectorAll('.rep-excl-add').forEach(btn => {
    btn.addEventListener('click', () => {
      const repKey = btn.dataset.repKey;
      const sel = host.querySelector(`#rep-excl-pick-${repKey}`);
      const reasonInp = host.querySelector(`#rep-excl-reason-inp-${repKey}`);
      const tbody = host.querySelector(`#rep-excl-tbody-${repKey}`);
      const empNo = String(sel?.value || '').trim();
      const empName = String(sel?.selectedOptions?.[0]?.dataset?.name || '').trim();
      if (!empNo && !empName) {
        showInlineBanner(host, 'Pilih karyawan yang ingin dikecualikan terlebih dahulu.', 'error');
        return;
      }
      const normPick = compactNik(empNo);
      const exists = [...(tbody?.querySelectorAll('.rep-excl-row') || [])].some(r => {
        const rNik = compactNik(r.dataset.empNik || '');
        return (normPick && rNik === normPick) || (empName && (r.dataset.empName || '').toUpperCase() === empName.toUpperCase());
      });
      if (exists) {
        showInlineBanner(host, `${empName || empNo} sudah ada di daftar pengecualian report ini.`, 'error');
        return;
      }
      tbody?.querySelector('.rep-excl-empty')?.remove();
      const wrap = document.createElement('tbody');
      wrap.innerHTML = buildRepExclRowHtml(repKey, {
        employee_no: empNo,
        full_name: empName,
        reason: String(reasonInp?.value || '').trim()
      });
      const tr = wrap.firstElementChild;
      if (!tr || !tbody) return;
      bindRepExclDel(tr.querySelector('.rep-excl-del'));
      tbody.appendChild(tr);
      if (sel) {
        sel.value = '';
        sel._searchable?.sync?.();
      }
      if (reasonInp) reasonInp.value = '';
      refreshRepExclCounts();
    });
  });

  const bindAttExclDel = btn => {
    btn?.addEventListener('click', () => {
      const tbodyEl = btn.closest('#att-excl-tbody');
      btn.closest('.att-excl-row')?.remove();
      if (tbodyEl && !tbodyEl.querySelector('.att-excl-row')) {
        tbodyEl.innerHTML = '<tr class="att-excl-empty"><td colspan="3" class="empty">Belum ada pengecualian global.</td></tr>';
      }
    });
  };
  host.querySelectorAll('.att-excl-del').forEach(bindAttExclDel);
  host.querySelector('#att-excl-add')?.addEventListener('click', () => {
    const tbody = host.querySelector('#att-excl-tbody');
    tbody?.querySelector('.att-excl-empty')?.remove();
    const tr = document.createElement('tr');
    tr.className = 'att-excl-row';
    tr.innerHTML = `
      <td><select class="input att-excl-emp">${empOptions('')}</select></td>
      <td><input type="text" class="input att-excl-reason" placeholder="Contoh: Direktur"></td>
      <td><button type="button" class="btn btn-sm btn-secondary att-excl-del">Hapus</button></td>
    `;
    bindAttExclDel(tr.querySelector('.att-excl-del'));
    tbody?.appendChild(tr);
    enhanceSearchableSelect(tr.querySelector('.att-excl-emp'), { placeholder: 'Ketik NIK / nama karyawan…' });
  });
  };

  // Repeater bindings for Custom Personnel Schedules & Manual Exceptions
  const bindSchedulesTab = () => {
  const bindKilnDel = btn => {
    btn?.addEventListener('click', () => {
      const tbodyEl = btn.closest('#ws-kiln-tbody');
      btn.closest('tr')?.remove();
      if (tbodyEl && !tbodyEl.querySelector('.ws-kiln-row')) {
        tbodyEl.innerHTML = '<tr class="ws-kiln-empty"><td colspan="7" class="empty">Belum ada jadwal khusus per personil.</td></tr>';
      }
    });
  };
  host.querySelectorAll('.ws-kiln-del').forEach(bindKilnDel);
  host.querySelectorAll('.ws-exc-del').forEach(btn => {
    btn.addEventListener('click', () => btn.closest('tr')?.remove());
  });

  host.querySelector('#ws-kiln-add')?.addEventListener('click', () => {
    const tbody = host.querySelector('#ws-kiln-tbody');
    tbody?.querySelector('.ws-kiln-empty')?.remove();
    const tr = document.createElement('tr');
    tr.className = 'ws-kiln-row';
    tr.innerHTML = `
      <td><select class="input ws-kiln-emp">${empOptions('')}</select></td>
      <td><input type="time" class="input ws-kiln-wds" value="07:30"></td>
      <td><input type="time" class="input ws-kiln-wde" value="17:00"></td>
      <td><input type="time" class="input ws-kiln-ss" value="07:30"></td>
      <td><input type="time" class="input ws-kiln-se" value="12:00"></td>
      <td><input type="text" class="input ws-kiln-note" value="" placeholder="Catatan jadwal khusus"></td>
      <td><button type="button" class="btn btn-sm btn-secondary ws-kiln-del">Hapus</button></td>
    `;
    bindKilnDel(tr.querySelector('.ws-kiln-del'));
    tbody?.appendChild(tr);
    enhanceSearchableSelect(tr.querySelector('.ws-kiln-emp'), { placeholder: 'Ketik NIK / nama karyawan…' });
  });

  host.querySelector('#ws-exc-add')?.addEventListener('click', () => {
    host.querySelector('#ws-exc-tbody .ws-exc-empty')?.remove();
    const tr = document.createElement('tr');
    tr.className = 'ws-exc-row';
    tr.innerHTML = `
      <td><select class="input ws-exc-emp">${empOptions('')}</select></td>
      <td><input type="text" class="input ws-exc-hb" value="Pengecualian Manual"></td>
      <td><input type="time" class="input ws-exc-wds" value="07:30"></td>
      <td><input type="time" class="input ws-exc-wde" value="17:00"></td>
      <td><input type="time" class="input ws-exc-ss" value="07:30"></td>
      <td><input type="time" class="input ws-exc-se" value="12:00"></td>
      <td><input type="text" class="input ws-exc-reason" placeholder="Alasan khusus"></td>
      <td><button type="button" class="btn btn-sm btn-secondary ws-exc-del">Hapus</button></td>
    `;
    tr.querySelector('.ws-exc-del').addEventListener('click', () => tr.remove());
    host.querySelector('#ws-exc-tbody')?.appendChild(tr);
    enhanceSearchableSelect(tr.querySelector('.ws-exc-emp'), { placeholder: 'Ketik NIK / nama karyawan…' });
  });
  };

  const bindMealTab = () => {
  const bindMealExceptionRow = rowEl => {
    const modeSel = rowEl.querySelector('.meal-exc-mode');
    const wdInp = rowEl.querySelector('.meal-exc-wd');
    const satInp = rowEl.querySelector('.meal-exc-sat');
    const syncAmounts = () => {
      const isCustom = modeSel?.value === 'custom_amount';
      if (wdInp) wdInp.disabled = !isCustom;
      if (satInp) satInp.disabled = !isCustom;
    };
    modeSel?.addEventListener('change', () => {
      syncAmounts();
      if (modeSel.value === 'custom_amount') {
        if (wdInp && Number(wdInp.value) === 0) wdInp.value = String(s.attendance.mealAllowanceAmount ?? 10000);
        if (satInp && Number(satInp.value) === 0) satInp.value = String(s.attendance.saturdayMealAllowanceAmount ?? 7500);
      }
    });
    rowEl.querySelector('.meal-exc-del')?.addEventListener('click', () => {
      const tbodyEl = rowEl.closest('#meal-exc-tbody');
      rowEl.remove();
      if (tbodyEl && !tbodyEl.querySelector('.meal-exc-row')) {
        tbodyEl.innerHTML = '<tr class="meal-exc-empty"><td colspan="8" class="empty">Belum ada pengecualian uang makan per karyawan. Klik "+ Tambah Pengecualian".</td></tr>';
      }
    });
    syncAmounts();
  };
  host.querySelectorAll('.meal-exc-row').forEach(bindMealExceptionRow);

  host.querySelector('#meal-exc-add')?.addEventListener('click', () => {
    const tbody = host.querySelector('#meal-exc-tbody');
    tbody?.querySelector('.meal-exc-empty')?.remove();
    const wrap = document.createElement('tbody');
    wrap.innerHTML = buildMealExcRowHtml({});
    const tr = wrap.firstElementChild;
    if (!tr || !tbody) return;
    bindMealExceptionRow(tr);
    tbody.appendChild(tr);
    enhanceSearchableSelect(tr.querySelector('.meal-exc-emp'), { placeholder: 'Ketik NIK / nama karyawan…' });
  });

  host.querySelector('#set-att-exempt-reholz-sby')?.addEventListener('change', e => {
    const tbody = host.querySelector('#meal-exc-tbody');
    if (!tbody) return;
    const presetRows = buildDefaultReholzSurabayaMealExceptions(employees);
    if (e.target.checked) {
      tbody.querySelector('.meal-exc-empty')?.remove();
      const existingNiks = new Set(
        [...tbody.querySelectorAll('.meal-exc-row .meal-exc-emp')]
          .map(sel => compactNik(sel.value || ''))
          .filter(Boolean)
      );
      for (const mex of presetRows) {
        if (existingNiks.has(compactNik(mex.employee_no))) continue;
        const wrap = document.createElement('tbody');
        wrap.innerHTML = buildMealExcRowHtml(mex);
        const tr = wrap.firstElementChild;
        if (!tr) continue;
        bindMealExceptionRow(tr);
        tbody.appendChild(tr);
        enhanceSearchableSelect(tr.querySelector('.meal-exc-emp'), { placeholder: 'Ketik NIK / nama karyawan…' });
      }
    } else {
      const presetNikSet = new Set(presetRows.map(m => compactNik(m.employee_no)));
      tbody.querySelectorAll('.meal-exc-row').forEach(tr => {
        const nik = compactNik(tr.querySelector('.meal-exc-emp')?.value || '');
        const autoRule = tr.dataset.autoRule || '';
        const mode = tr.querySelector('.meal-exc-mode')?.value || 'none';
        if (autoRule === 'reholz_surabaya' || (presetNikSet.has(nik) && mode === 'none')) {
          tr.remove();
        }
      });
      if (!tbody.querySelector('.meal-exc-row')) {
        tbody.innerHTML = '<tr class="meal-exc-empty"><td colspan="8" class="empty">Belum ada pengecualian uang makan per karyawan. Klik "+ Tambah Pengecualian".</td></tr>';
      }
    }
  });

  const bindMealTitikDel = btn => {
    btn?.addEventListener('click', () => {
      const tbodyEl = btn.closest('#meal-titik-tbody');
      btn.closest('.meal-titik-row')?.remove();
      if (tbodyEl && !tbodyEl.querySelector('.meal-titik-row')) {
        tbodyEl.innerHTML = '<tr class="meal-titik-empty"><td colspan="3" class="empty">Belum ada kelompok Titik Pembagian. Klik "+ Tambah Titik".</td></tr>';
      }
    });
  };
  host.querySelectorAll('.meal-titik-del').forEach(bindMealTitikDel);
  host.querySelector('#meal-titik-add')?.addEventListener('click', () => {
    const tbody = host.querySelector('#meal-titik-tbody');
    tbody?.querySelector('.meal-titik-empty')?.remove();
    const wrap = document.createElement('tbody');
    wrap.innerHTML = buildMealTitikRowHtml({ name: '', members: [] });
    const tr = wrap.firstElementChild;
    if (!tr || !tbody) return;
    bindMealTitikDel(tr.querySelector('.meal-titik-del'));
    tbody.appendChild(tr);
  });

  // Meal override actions (Optimistic 0ms + Outbox Queue)
  host.querySelector('#meal-ov-add')?.addEventListener('click', async () => {
    const empSel = host.querySelector('#meal-ov-emp');
    const nik = empSel?.value;
    const empName = empSel?.selectedOptions?.[0]?.dataset?.name || '';
    const workDate = host.querySelector('#meal-ov-date')?.value;
    const eligible = host.querySelector('#meal-ov-eligible')?.value === 'true';
    const reason = host.querySelector('#meal-ov-reason')?.value?.trim() || '';
    if (!nik || !workDate) {
      showInlineBanner(host, 'Pilih karyawan dan tanggal untuk adjust uang makan.', 'error');
      return;
    }
    const nk = compactNik(nik);
    const existingRow = (state.staffMealOverrides || []).find(x => compactNik(x.employee_no) === nk && x.work_date === workDate) || null;
    const baseUpdatedAt = String(existingRow?.updated_at || '');
    const row = {
      id: existingRow?.id || `meal-${nk}-${workDate}`,
      employee_no: nik,
      employee_name: empName,
      work_date: workDate,
      eligible,
      reason,
      updated_at: new Date().toISOString()
    };
    const nextList = [...(state.staffMealOverrides || [])];
    const idx = nextList.findIndex(x => compactNik(x.employee_no) === nk && x.work_date === workDate);
    if (idx >= 0) nextList[idx] = row;
    else nextList.push(row);
    state.staffMealOverrides = nextList;
    const ovPeriodKey = getStaffPayrollPeriodKeyForDate(workDate, state.settings);

    if (ctx.isDemoMode) {
      saveDemoOpsState(state);
      invalidateStaffRpcCaches({ periodKeys: [ovPeriodKey], evictIdb: true });
    } else {
      await enqueueOutboxMutation({
        entityType: 'staff_meal',
        opKey: `meal::${nk}::${workDate}`,
        periodKey: ovPeriodKey,
        table: 'staff_meal_overrides',
        op: 'upsert',
        payload: row,
        baseUpdatedAt,
        cellMeta: { nik, employeeName: empName, workDate }
      });
      syncOpsStateCache(state, ctx);
      invalidateStaffRpcCaches({ periodKeys: [ovPeriodKey], evictIdb: false });
      void flushOutboxQueue(ctx);
    }
    void recordWorkspaceActivity(ctx, {
      module: 'settings',
      action: 'save_meal_override',
      status: 'success',
      target_type: 'staff_meal_overrides',
      target_id: row.id,
      summary: `Adjust uang makan ${empName} (${workDate}): ${eligible ? 'Dapat' : 'Tidak Dapat'}`
    });
    await renderOpsSettingsView(host, ctx);
    showInlineBanner(host, `Adjust uang makan ${empName} (${workDate}) tersimpan.`, 'ok');
  });

  host.querySelectorAll('.meal-ov-del').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const targetRow = (state.staffMealOverrides || []).find(m => m.id === id) || null;
      state.staffMealOverrides = (state.staffMealOverrides || []).filter(m => m.id !== id);
      const delPeriodKeys = targetRow?.work_date ? [getStaffPayrollPeriodKeyForDate(targetRow.work_date, state.settings)] : null;
      if (ctx.isDemoMode) {
        saveDemoOpsState(state);
        invalidateStaffRpcCaches({ periodKeys: delPeriodKeys, evictIdb: true });
      } else {
        const nk = compactNik(targetRow?.employee_no || '');
        const wd = String(targetRow?.work_date || '');
        await enqueueOutboxMutation({
          entityType: 'staff_meal',
          opKey: (nk && wd) ? `meal::${nk}::${wd}` : `meal_id::${id}`,
          periodKey: delPeriodKeys?.[0] || 'global',
          table: 'staff_meal_overrides',
          op: 'delete',
          payload: { id, employee_no: targetRow?.employee_no || '', work_date: wd },
          baseUpdatedAt: String(targetRow?.updated_at || ''),
          cellMeta: { nik: targetRow?.employee_no || '', employeeName: targetRow?.employee_name || '', workDate: wd }
        });
        syncOpsStateCache(state, ctx);
        invalidateStaffRpcCaches({ periodKeys: delPeriodKeys, evictIdb: false });
        void flushOutboxQueue(ctx);
      }
      void recordWorkspaceActivity(ctx, { module: 'settings', action: 'delete_meal_override', status: 'success', target_id: id, summary: `Menghapus adjust uang makan (${id})` });
      renderOpsSettingsView(host, ctx);
    });
  });
  };

  const bindDriverTab = () => {
  host.querySelectorAll('.drv-t-del').forEach(btn => {
    btn.addEventListener('click', () => btn.closest('tr')?.remove());
  });

  const addTariffRow = (tbodyId, rowClass) => {
    const tr = document.createElement('tr');
    tr.className = rowClass;
    tr.innerHTML = `
      <td><input type="number" step="0.5" class="input drv-t-hr" value="0"></td>
      <td><input type="number" class="input drv-t-amt" value="0"></td>
      <td><button type="button" class="btn btn-sm btn-secondary drv-t-del">Hapus</button></td>
    `;
    tr.querySelector('.drv-t-del').addEventListener('click', () => tr.remove());
    host.querySelector(`#${tbodyId}`)?.appendChild(tr);
  };
  host.querySelector('#drv-wk-tariff-add')?.addEventListener('click', () => addTariffRow('drv-wk-tariff-tbody', 'drv-wk-row'));
  host.querySelector('#drv-hol-tariff-add')?.addEventListener('click', () => addTariffRow('drv-hol-tariff-tbody', 'drv-hol-row'));

  const bindDrvPlotRow = tr => {
    if (!tr) return;
    tr.querySelector('.drv-plot-code')?.addEventListener('input', ev => {
      ev.target.value = String(ev.target.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2);
    });
    tr.querySelector('.drv-plot-del')?.addEventListener('click', () => {
      const tbody = host.querySelector('#drv-plot-tbody');
      if (!tbody || tbody.querySelectorAll('.drv-plot-row').length <= 1) return;
      tr.remove();
    });
  };
  host.querySelectorAll('#drv-plot-tbody .drv-plot-row').forEach(bindDrvPlotRow);
  host.querySelector('#drv-plot-add')?.addEventListener('click', () => {
    const tbody = host.querySelector('#drv-plot-tbody');
    if (!tbody) return;
    const tr = document.createElement('tr');
    tr.className = 'drv-plot-row';
    tr.innerHTML = `
      <td><input type="text" maxlength="2" class="input drv-plot-code" value="" style="text-transform:uppercase;text-align:center;font-weight:700" autocomplete="off"></td>
      <td><input type="text" class="input drv-plot-sec" value="" autocomplete="off"></td>
      <td><button type="button" class="btn btn-sm btn-secondary drv-plot-del">Hapus</button></td>
    `;
    bindDrvPlotRow(tr);
    tbody.appendChild(tr);
    tr.querySelector('.drv-plot-code')?.focus();
  });
  };

  const bindCodebookTab = () => {
  host.querySelector('#set-cuti-pull-hrms')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = 'Menarik Cuti HRMS…';
    const progBox = host.querySelector('#set-cuti-hrms-progress');
    const progLbl = host.querySelector('#set-cuti-progress-label');
    const progPct = host.querySelector('#set-cuti-progress-pct');
    const progFill = host.querySelector('#set-cuti-progress-fill');
    try {
      await runHrmsLeavePullForSettings({
        host,
        ctx,
        state,
        onProgress: (pct, label) => {
          if (!progBox) return;
          if (pct <= 0) {
            progBox.classList.add('hidden');
            return;
          }
          progBox.classList.remove('hidden');
          if (progLbl && label) progLbl.textContent = label;
          if (progPct) progPct.textContent = `${Math.round(pct)}%`;
          if (progFill) progFill.style.setProperty('--hrms-progress', `${Math.round(pct)}%`);
        }
      });
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
      setTimeout(() => progBox?.classList.add('hidden'), 2200);
    }
  });

  host.querySelector('#set-cuti-import')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    const file = host.querySelector('#set-cuti-file')?.files?.[0];
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = 'Mengimpor…';
    try {
      await runImportCutiXlsxForSettings({ file, host, ctx, state });
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  });
  };

  const TAB_BINDERS = {
    schedules: bindSchedulesTab,
    meal: bindMealTab,
    driver: bindDriverTab,
    reportExclusions: bindReportExclusionsTab,
    codebook: bindCodebookTab,
    signatories: bindSignatoriesTab,
    stationery: bindStationeryTab,
    integrations: bindIntegrationsTab,
    pa: bindPaTab,
    agent: bindAgentTab,
    logs: bindLogsTab
  };

  const mountSettingsTab = async tabKey => {
    const panel = host.querySelector(`[data-panel="${tabKey}"]`);
    if (panel && panel.hasAttribute('data-lazy-panel')) {
      const builder = SETTINGS_PANEL_BUILDERS[tabKey];
      if (builder) panel.innerHTML = builder();
      panel.removeAttribute('data-lazy-panel');
    }
    if (!mountedTabs.has(tabKey)) {
      mountedTabs.add(tabKey);
      const binder = TAB_BINDERS[tabKey];
      if (binder) await binder(panel);
    } else if (tabKey === 'logs') {
      void loadAndRenderActivityLogs();
    } else if (tabKey === 'agent') {
      void loadAndRenderAgentControl();
    } else if (tabKey === 'pa') {
      if (paInitPromise) void paInitPromise.then(() => paintPaEditorForSelected());
      else paintPaEditorForSelected();
    }
  };

  host.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.tab;
      if (!nextTab) return;
      host.dataset.opsSetTab = nextTab;
      host.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === nextTab));
      host.querySelectorAll('[data-panel]').forEach(panel => panel.classList.toggle('hidden', panel.dataset.panel !== nextTab));
      void mountSettingsTab(nextTab);
    });
  });

  host.querySelector('#ops-set-refresh')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (btn) btn.disabled = true;
    try {
      invalidateOpsDomain(['settings']);
      invalidatePaEvaluatorMappingsCache();
      invalidatePaWorkspaceCaches();
      invalidateOpsStateCache();
      await loadOpsState(ctx, true, { domain: 'settings' });
      await renderOpsSettingsView(host, ctx);
    } finally {
      const nb = host.querySelector('#ops-set-refresh');
      if (nb) nb.disabled = false;
    }
  });

  host.querySelector('#ops-set-reset')?.addEventListener('click', async () => {
    state.settings = normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
    invalidateReholzSyncCache();
    invalidateStaffRpcCaches();
    if (ctx.isDemoMode) saveDemoOpsState(state);
    else {
      const { error } = await savePortalSettingsBatch(ctx.supabase, [{ key: OPS_SETTINGS_KEY, value: state.settings }]);
      if (error) {
        const msg = formatAppError(error);
        void recordWorkspaceActivity(ctx, { module: 'settings', action: 'reset_ops_settings', status: 'failed', summary: 'Gagal mereset konfigurasi ke default', error_message: msg });
        showInlineBanner(host, `Gagal mereset pengaturan: ${msg}`, 'error');
        return;
      }
      invalidateOpsDomain(['settings', 'attendance', 'driver']);
      syncOpsStateCache(state, ctx);
    }
    evictDependentIdbCaches(['settings', 'staff_comp', 'staff_meal', 'driver_payroll', 'pa', 'stationery']);
    void recordWorkspaceActivity(ctx, { module: 'settings', action: 'reset_ops_settings', status: 'success', summary: 'Mengembalikan seluruh konfigurasi System Settings ke default' });
    await renderOpsSettingsView(host, ctx);
    showInlineBanner(host, 'Seluruh parameter dikembalikan ke standar default.', 'ok');
  });

  host.querySelector('#ops-set-save')?.addEventListener('click', async () => {
    try {
      const hasSched = mountedTabs.has('schedules');
      const hasMeal = mountedTabs.has('meal');
      const hasRepExcl = mountedTabs.has('reportExclusions');
      const hasDriver = mountedTabs.has('driver');
      const hasSignatories = mountedTabs.has('signatories');
      const hasCodebook = mountedTabs.has('codebook');
      const hasStationery = mountedTabs.has('stationery');

      const kilnDryPersonnel = hasSched
        ? [...host.querySelectorAll('.ws-kiln-row')].map(tr => {
            const sel = tr.querySelector('.ws-kiln-emp');
            const opt = sel?.selectedOptions?.[0];
            return {
              employee_no: sel?.value || '',
              full_name: opt?.dataset?.name || '',
              position: opt?.dataset?.pos || '',
              weekdayStart: tr.querySelector('.ws-kiln-wds')?.value || '07:30',
              weekdayEnd: tr.querySelector('.ws-kiln-wde')?.value || '17:00',
              saturdayStart: tr.querySelector('.ws-kiln-ss')?.value || '07:30',
              saturdayEnd: tr.querySelector('.ws-kiln-se')?.value || '12:00',
              notes: tr.querySelector('.ws-kiln-note')?.value?.trim() || ''
            };
          }).filter(x => x.employee_no || x.full_name)
        : (ws.kilnDryPersonnel || []);

      const manualExceptions = hasSched
        ? [...host.querySelectorAll('.ws-exc-row')].map((tr, i) => {
            const sel = tr.querySelector('.ws-exc-emp');
            const opt = sel?.selectedOptions?.[0];
            return {
              id: `exc-${i + 1}`,
              employee_no: sel?.value || '',
              full_name: opt?.dataset?.name || '',
              homeBase: tr.querySelector('.ws-exc-hb')?.value?.trim() || 'Pengecualian Manual',
              weekdayStart: tr.querySelector('.ws-exc-wds')?.value || '07:30',
              weekdayEnd: tr.querySelector('.ws-exc-wde')?.value || '17:00',
              saturdayStart: tr.querySelector('.ws-exc-ss')?.value || '07:30',
              saturdayEnd: tr.querySelector('.ws-exc-se')?.value || '12:00',
              reason: tr.querySelector('.ws-exc-reason')?.value?.trim() || ''
            };
          }).filter(x => x.employee_no || x.full_name)
        : (ws.manualExceptions || []);

      const readTariffRows = (selector, fb) => {
        const rows = [...host.querySelectorAll(selector)].map(tr => ({
          hours: Number(tr.querySelector('.drv-t-hr')?.value || 0),
          amount: Math.round(Number(tr.querySelector('.drv-t-amt')?.value || 0))
        })).filter(r => Number.isFinite(r.hours) && r.hours >= 0 && r.amount >= 0);
        return rows.length ? rows : fb;
      };

      const readSig = prefix => ({
        label: host.querySelector(`#${prefix}-label`)?.value?.trim() || '',
        nik: host.querySelector(`#${prefix}-nik`)?.value?.trim() || '',
        name: host.querySelector(`#${prefix}-name`)?.value?.trim() || '',
        title: host.querySelector(`#${prefix}-title`)?.value?.trim() || ''
      });
      const readThreeSig = p => {
        const l = readSig(`${p}-l`);
        const m = readSig(`${p}-m`);
        const r = readSig(`${p}-r`);
        return {
          leftLabel: l.label, leftNik: l.nik, leftName: l.name, leftTitle: l.title,
          midLabel: m.label, midNik: m.nik, midName: m.name, midTitle: m.title,
          rightLabel: r.label, rightNik: r.nik, rightName: r.name, rightTitle: r.title
        };
      };
      const sumSig = hasSignatories
        ? (() => {
            const sumL = readSig('sig-sum-l');
            const sumR = readSig('sig-sum-r');
            return {
              leftLabel: sumL.label, leftNik: sumL.nik, leftName: sumL.name, leftTitle: sumL.title,
              rightLabel: sumR.label, rightNik: sumR.nik, rightName: sumR.name, rightTitle: sumR.title
            };
          })()
        : sig.summary;
      const supportSig = hasSignatories ? readThreeSig('sig-sup') : sig.support;
      const indoorSig = hasSignatories ? readThreeSig('sig-ind') : sig.indoor;
      const outdoorSig = hasSignatories ? readThreeSig('sig-out') : sig.outdoor;
      const radinSig = hasSignatories ? readThreeSig('sig-rad') : sig.radin;
      const csSig = hasSignatories
        ? (() => {
            const csL = readSig('sig-cs-l');
            const csR = readSig('sig-cs-r');
            return {
              leftLabel: csL.label, leftNik: csL.nik, leftName: csL.name, leftTitle: csL.title,
              rightLabel: csR.label, rightNik: csR.nik, rightName: csR.name, rightTitle: csR.title
            };
          })()
        : sig.checksheet;
      const stfSig = hasSignatories
        ? (() => {
            const stfL = readSig('sig-stf-l');
            const stfR = readSig('sig-stf-r');
            return {
              leftLabel: stfL.label, leftNik: stfL.nik, leftName: stfL.name, leftTitle: stfL.title,
              rightLabel: stfR.label, rightNik: stfR.nik, rightName: stfR.name, rightTitle: stfR.title
            };
          })()
        : sig.staffReport;
      const prL = hasSignatories
        ? readSig('sig-pr-l')
        : {
            label: s.stationery.prConfig.preparedLabel,
            nik: s.stationery.prConfig.defaultPreparedNik,
            name: s.stationery.prConfig.defaultPreparedName,
            title: s.stationery.prConfig.defaultPreparedTitle
          };
      const prR = hasSignatories
        ? readSig('sig-pr-r')
        : {
            label: s.stationery.prConfig.approvedLabel,
            nik: s.stationery.prConfig.defaultApprovedNik,
            name: s.stationery.prConfig.defaultApprovedName,
            title: s.stationery.prConfig.defaultApprovedTitle
          };

      const codebook = {};
      if (hasCodebook) {
        for (const c of [...STAFF_ATTENDANCE_CODE_ORDER, 'OFF']) {
          codebook[c] = host.querySelector(`#set-att-cb-${c}`)?.value?.trim() || DEFAULT_STAFF_CODEBOOK[c] || c;
        }
      } else {
        for (const c of [...STAFF_ATTENDANCE_CODE_ORDER, 'OFF']) {
          codebook[c] = s.attendance.codebook?.[c] || DEFAULT_STAFF_CODEBOOK[c] || c;
        }
      }
      const nextCodeMappings = hasCodebook
        ? (() => {
            const rawCodeMappings = {};
            for (const c of ATTENDANCE_CODE_MAPPING_ORDER) {
              rawCodeMappings[c] = host.querySelector(`#set-att-map-${c}`)?.value ?? '';
            }
            return normalizeAttendanceCodeMappings(rawCodeMappings);
          })()
        : codeMappings;
      const reholzUnknownCodeTarget = hasCodebook
        ? (host.querySelector('#set-att-reholz-unknown')?.value || DEFAULT_REHOLZ_UNKNOWN_CODE_TARGET)
        : reholzUnknownTarget;
      const includeHInReportTotals = hasCodebook
        ? Boolean(host.querySelector('#set-att-rep-inc-h')?.checked)
        : Boolean(s.attendance.includeHInReportTotals);
      const staffReportTotalColumns = includeHInReportTotals
        ? ['H', 'S', 'I', 'A', 'T', 'PA', 'CT', 'CI', 'PC', 'L', 'DS']
        : ['S', 'I', 'A', 'T', 'PA', 'CT', 'CI', 'PC', 'L', 'DS'];

      const slocArr = hasStationery
        ? (host.querySelector('#set-stk-slocs')?.value || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean)
        : [...(s.stationery.canonicalSlocs || DEFAULT_CANONICAL_SLOCS)];
      const exclArr = hasDriver
        ? (host.querySelector('#set-drv-excl')?.value || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean)
        : [...(s.driver.excludedDriverNames || [])];

      const excludedEmployees = hasRepExcl
        ? [...host.querySelectorAll('.att-excl-row')].map(tr => {
            const sel = tr.querySelector('.att-excl-emp');
            const opt = sel?.selectedOptions?.[0];
            return {
              employee_no: sel?.value || '',
              full_name: opt?.dataset?.name || '',
              reason: tr.querySelector('.att-excl-reason')?.value?.trim() || ''
            };
          }).filter(x => x.employee_no || x.full_name)
        : (s.attendance.excludedEmployees || []);

      const mealExceptions = hasMeal
        ? [...host.querySelectorAll('.meal-exc-row')].map((tr, i) => {
            const sel = tr.querySelector('.meal-exc-emp');
            const opt = sel?.selectedOptions?.[0];
            const mode = tr.querySelector('.meal-exc-mode')?.value === 'custom_amount' ? 'custom_amount' : 'none';
            return {
              id: `mexc-${i + 1}`,
              employee_no: sel?.value || '',
              full_name: opt?.dataset?.name || '',
              mode,
              weekdayAmount: mode === 'custom_amount' ? Number(tr.querySelector('.meal-exc-wd')?.value || 0) : 0,
              saturdayAmount: mode === 'custom_amount' ? Number(tr.querySelector('.meal-exc-sat')?.value || 0) : 0,
              includeEkstraMeal: Boolean(tr.querySelector('.meal-exc-ekstra')?.checked),
              excludeAttendance: Boolean(tr.querySelector('.meal-exc-att')?.checked),
              reason: tr.querySelector('.meal-exc-reason')?.value?.trim() || '',
              ...(tr.dataset.autoRule ? { autoRule: tr.dataset.autoRule } : {})
            };
          }).filter(x => x.employee_no || x.full_name)
        : (s.attendance.mealExceptions || []);

      const mealTitikGroups = hasMeal
        ? [...host.querySelectorAll('.meal-titik-row')].map(tr => ({
            name: tr.querySelector('.meal-titik-name')?.value?.trim() || '',
            members: String(tr.querySelector('.meal-titik-members')?.value || '')
              .split(/[\n,;]+/)
              .map(x => x.trim())
              .filter(Boolean)
          })).filter(g => g.name)
        : s.attendance.mealTitikGroups;

      const reportExclusionsRaw = hasRepExcl
        ? (() => {
            const raw = {};
            for (const meta of REPORT_EXCLUSION_KEYS) {
              raw[meta.key] = [...host.querySelectorAll(`#rep-excl-tbody-${meta.key} .rep-excl-row`)].map((tr, i) => ({
                id: `repex-${meta.key}-${i + 1}`,
                employee_no: tr.dataset.empNik || '',
                full_name: tr.dataset.empName || '',
                reason: tr.querySelector('.rep-excl-reason')?.value?.trim() || ''
              })).filter(x => x.employee_no || x.full_name);
            }
            return raw;
          })()
        : (s.attendance.reportExclusions || {});

      const next = normalizeOpsSettings({
        attendance: {
          ...s.attendance,
          ...(hasSched ? {
            cutoffStartDay: host.querySelector('#set-att-start').value,
            cutoffEndDay: host.querySelector('#set-att-end').value,
            lateThresholdMinutes: host.querySelector('#set-att-late-min').value,
            earlyLeaveThresholdMinutes: host.querySelector('#set-att-early-min').value,
            lateAndEarlyPriority: host.querySelector('#set-att-late-pa-prio').value,
            mitraLateCutoffTime: host.querySelector('#set-att-mitra-late').value,
            radinLateCutoffTime: host.querySelector('#set-att-radin-late').value,
            workingDaysBasis: host.querySelector('#set-att-basis').value,
            maxPaidDaysCap: host.querySelector('#set-att-cap').value,
            latePenaltyWeight: host.querySelector('#set-att-tweight').value,
            holidayCreditWeight: host.querySelector('#set-att-hweight').value,
            warningAbsenceThreshold: host.querySelector('#set-att-warn').value,
            autoMarkNoPunchAs: host.querySelector('#set-att-nopunch').value,
            exemptDriverLateFlag: host.querySelector('#set-att-exempt-drv').checked,
            preserveConfirmedReviews: host.querySelector('#set-att-lock-rev').checked,
            workSchedules: {
              pasuruan: {
                label: s.attendance.workSchedules.pasuruan.label,
                weekdayStart: host.querySelector('#ws-pas-wd-s').value,
                weekdayEnd: host.querySelector('#ws-pas-wd-e').value,
                saturdayStart: host.querySelector('#ws-pas-sat-s').value,
                saturdayEnd: host.querySelector('#ws-pas-sat-e').value
              },
              surabayaJakarta: {
                label: s.attendance.workSchedules.surabayaJakarta.label,
                weekdayStart: host.querySelector('#ws-sby-wd-s').value,
                weekdayEnd: host.querySelector('#ws-sby-wd-e').value,
                saturdayStart: host.querySelector('#ws-sby-sat-s').value,
                saturdayEnd: host.querySelector('#ws-sby-sat-e').value
              },
              kilnDryPersonnel,
              manualExceptions,
              radinPolicy: s.attendance.workSchedules.radinPolicy
            }
          } : {
            workSchedules: {
              ...s.attendance.workSchedules,
              kilnDryPersonnel,
              manualExceptions
            }
          }),
          ...(hasMeal ? {
            mealThresholdMinutes: host.querySelector('#set-att-meal-min').value,
            mealAllowanceEnabled: Boolean(host.querySelector('#set-att-meal-enabled')?.checked),
            mealAllowanceAmount: host.querySelector('#set-att-meal-amt').value,
            earlyLeaveMealForfeitEnabled: Boolean(host.querySelector('#set-att-early-meal-enabled')?.checked),
            earlyLeaveMealCutoffTime: host.querySelector('#set-att-early-meal-cut')?.value || '15:00',
            saturdayMealEnabled: Boolean(host.querySelector('#set-att-sat-meal-enabled')?.checked),
            saturdayMealRequireCutoff: Boolean(host.querySelector('#set-att-sat-meal-req-cut')?.checked),
            saturdayMealCutoffTime: host.querySelector('#set-att-sat-meal-cut')?.value || '15:00',
            saturdayMealAllowanceAmount: host.querySelector('#set-att-sat-meal-amt')?.value ?? 7500,
            holidayMealEnabled: Boolean(host.querySelector('#set-att-hol-meal-enabled')?.checked),
            holidayMealAmount: host.querySelector('#set-att-hol-meal-amt')?.value ?? 10000,
            mealRequireCheckout: Boolean(host.querySelector('#set-att-meal-req-out')?.checked),
            ekstraMealEnabled: Boolean(host.querySelector('#set-att-em-enabled')?.checked),
            ekstraMealMinHours: host.querySelector('#set-att-em-min-hrs')?.value ?? 2,
            ekstraMealWeekdayStartTime: host.querySelector('#set-att-em-wd-start')?.value || '17:00',
            ekstraMealSaturdayStartTime: host.querySelector('#set-att-em-sat-start')?.value || '15:00',
            ekstraMealFirst2hAmount: host.querySelector('#set-att-em-1')?.value ?? 6000,
            ekstraMealSecond2hAmount: host.querySelector('#set-att-em-2')?.value ?? 6000,
            ekstraMealThird2hAmount: host.querySelector('#set-att-em-3')?.value ?? 8000,
            ekstraMealNext2hAmount: host.querySelector('#set-att-em-4')?.value ?? 10000,
            mealPeriodStartDay: host.querySelector('#set-att-meal-start').value,
            mealPeriodLengthDays: host.querySelector('#set-att-meal-len').value,
            mealAutoOnManualHadir: Boolean(host.querySelector('#set-att-meal-manual-h')?.checked),
            mealExceptions,
            mealExceptionsManaged: true,
            exemptReholzSurabayaFromMeal: Boolean(host.querySelector('#set-att-exempt-reholz-sby')?.checked),
            mealTitikGroups: mealTitikGroups.length ? mealTitikGroups : s.attendance.mealTitikGroups
          } : {}),
          excludedEmployees,
          reportExclusions: reportExclusionsRaw,
          includeHInReportTotals,
          staffReportTotalColumns,
          ...(hasCodebook ? {
            reportSummaryShowPg: Boolean(host.querySelector('#set-att-rep-sum-pg')?.checked),
            reportSummaryShowTotL: Boolean(host.querySelector('#set-att-rep-sum-totl')?.checked),
            reportSummaryShowH: false,
            reportSummaryShowPot: Boolean(host.querySelector('#set-att-rep-sum-pot')?.checked),
            reportSummaryShowTotal: false,
            reportPotMultiplier: host.querySelector('#set-att-pot-mult')?.value ?? 0.5,
            reportPotPgMultiplier: host.querySelector('#set-att-pot-pg-mult')?.value ?? 1
          } : {}),
          codebook,
          codeMappings: nextCodeMappings,
          reholzUnknownCodeTarget
        },
        reholz: (() => {
          const nextId = host.querySelector('#set-reholz-email')
            ? (host.querySelector('#set-reholz-email').value?.trim() || '')
            : (s.reholz?.readerEmployeeId || s.reholz?.readerEmail || '');
          const nextPin = host.querySelector('#set-reholz-password')
            ? (host.querySelector('#set-reholz-password').value ?? '')
            : (s.reholz?.readerPin ?? s.reholz?.readerPassword ?? '');
          return {
            enabled: host.querySelector('#set-reholz-enabled')
              ? Boolean(host.querySelector('#set-reholz-enabled').checked)
              : (s.reholz?.enabled !== false),
            readerEmployeeId: nextId,
            readerPin: nextPin,
            readerEmail: nextId,
            readerPassword: nextPin
          };
        })(),
        cuti: hasCodebook
          ? {
              ...s.cuti,
              defaultAnnualQuota: host.querySelector('#set-cuti-quota').value,
              cutiBersamaDeduction: host.querySelector('#set-cuti-bersama').value,
              confirmationDaysThreshold: host.querySelector('#set-cuti-days').value,
              enableConfirmationGate: host.querySelector('#set-cuti-gate').checked
            }
          : s.cuti,
        driver: {
          ...s.driver,
          ...(hasDriver ? {
            requiredPositionKeyword: host.querySelector('#set-drv-pos').value,
            excludedDriverNames: exclArr,
            weekdayNormalHours: host.querySelector('#set-drv-wd-norm').value,
            saturdayNormalHours: host.querySelector('#set-drv-sat-norm').value,
            defaultMonthlyWage: host.querySelector('#set-drv-monthly').value,
            workingDayDivisor: host.querySelector('#set-drv-div').value,
            defaultDailyWage: host.querySelector('#set-drv-daily').value,
            bpjsDefaultAmount: host.querySelector('#set-drv-bpjs').value,
            bpjsPeriodRule: host.querySelector('#set-drv-bpjs-rule').value,
            overtimeBreakThresholdHours: host.querySelector('#set-drv-brk-thr').value,
            overtimeBreakDeductionHours: host.querySelector('#set-drv-brk-ded').value,
            overtimeRoundStepHours: Number(host.querySelector('#set-drv-ot-step')?.value ?? s.driver.overtimeRoundStepHours ?? 0.5),
            overtimeDeptRoundStepHours: Number(host.querySelector('#set-drv-ot-dept-step')?.value ?? s.driver.overtimeDeptRoundStepHours ?? 0.5),
            overtimeDeptRoundingMode: host.querySelector('#set-drv-ot-dept-mode')?.value || s.driver.overtimeDeptRoundingMode || 'largest_remainder',
            overtimeDeptConserveTotal: Boolean(host.querySelector('#set-drv-ot-dept-conserve')?.checked ?? (s.driver.overtimeDeptConserveTotal !== false)),
            reportLocationLabel: host.querySelector('#set-drv-loc').value,
            sectionHighlightColor: host.querySelector('#set-drv-sec-hl')?.value || '#ffff00',
            extraWeekdayHalfHourIncrement: host.querySelector('#set-drv-wk-ext').value,
            extraHolidayHalfHourIncrement: host.querySelector('#set-drv-hol-ext').value,
            payrollRulesConfirmed: host.querySelector('#set-drv-confirmed').checked,
            driverMealEnabled: Boolean(host.querySelector('#set-drv-meal-enabled')?.checked),
            driverMealAmount: Number(host.querySelector('#set-drv-meal-amt')?.value ?? 7500),
            driverMealExcludeHolidays: Boolean(host.querySelector('#set-drv-meal-ex-hol')?.checked),
            driverMealExcludeSaturday: Boolean(host.querySelector('#set-drv-meal-ex-hol')?.checked),
            driverMealAllowSinglePunch: Boolean(host.querySelector('#set-drv-meal-single')?.checked),
            driverEkstraMealEnabled: Boolean(host.querySelector('#set-drv-ekstra-meal')?.checked),
            ...(() => {
              const seenCodes = new Set();
              const seenSecs = new Set();
              const plottingOptions = [];
              host.querySelectorAll('#drv-plot-tbody .drv-plot-row').forEach(tr => {
                const code = String(tr.querySelector('.drv-plot-code')?.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2);
                const section = String(tr.querySelector('.drv-plot-sec')?.value || '').trim();
                if (!code || !section) return;
                const secLow = section.toLowerCase();
                if (seenCodes.has(code) || seenSecs.has(secLow)) return;
                seenCodes.add(code);
                seenSecs.add(secLow);
                plottingOptions.push({ code, section });
              });
              const finalOpts = plottingOptions.length ? plottingOptions : getDriverPlottingOptions(s);
              return {
                plottingOptions: finalOpts,
                sections: finalOpts.map(p => p.section),
                checksheetCodes: Object.fromEntries(finalOpts.map(p => [p.code, p.section.toUpperCase()]))
              };
            })(),
            weekdayOvertimeTariff: readTariffRows('.drv-wk-row', DEFAULT_WEEKDAY_OVERTIME_TARIFF),
            holidayOvertimeTariff: readTariffRows('.drv-hol-row', DEFAULT_HOLIDAY_OVERTIME_TARIFF)
          } : {}),
          signatories: {
            summary: sumSig,
            support: supportSig,
            indoor: indoorSig,
            outdoor: outdoorSig,
            department: supportSig,
            radin: radinSig,
            checksheet: csSig,
            staffReport: stfSig
          }
        },
        stationery: {
          ...s.stationery,
          ...(hasStationery ? {
            purchaseHorizon: host.querySelector('#set-stk-horizon').value,
            safetyStockMultiplier: host.querySelector('#set-stk-safety').value,
            fastMovingMinOutQty: host.querySelector('#set-stk-fast-qty').value,
            fastMovingMinFreq: host.querySelector('#set-stk-fast-freq').value,
            scoringMode: host.querySelector('#set-stk-score').value,
            canonicalSlocs: slocArr,
            frequencyTiers: {
              veryFastMaxRank: host.querySelector('#set-stk-ft-vf-max')?.value ?? 10,
              veryFastLabel: host.querySelector('#set-stk-ft-vf-lbl')?.value || 'Very Fast Moving',
              fastMaxRank: host.querySelector('#set-stk-ft-f-max')?.value ?? 30,
              fastLabel: host.querySelector('#set-stk-ft-f-lbl')?.value || 'Fast Moving',
              slowMaxRank: host.querySelector('#set-stk-ft-s-max')?.value ?? 50,
              slowLabel: host.querySelector('#set-stk-ft-s-lbl')?.value || 'Slow Moving',
              verySlowLabel: host.querySelector('#set-stk-ft-vs-lbl')?.value || 'Very Slow Moving'
            }
          } : {}),
          prConfig: {
            ...s.stationery.prConfig,
            ...(hasStationery ? {
              prTitle: host.querySelector('#set-stk-pr-title')?.value || 'PURCHASE REQUISITION',
              attachmentTitle: host.querySelector('#set-stk-pr-att-title')?.value || 'LAMPIRAN PURCHASE REQUISITION',
              defaultDraftTitle: host.querySelector('#set-stk-pr-draft-title')?.value || 'Purchase Requisition ATK',
              draftPrefix: host.querySelector('#set-stk-pr-prefix')?.value || 'PR',
              locationLabel: host.querySelector('#set-stk-pr-loc')?.value || 'Pasuruan',
              qtyPrintMode: host.querySelector('#set-stk-pr-qty-mode')?.value || 'purchase_unit'
            } : {}),
            preparedLabel: prL.label || 'Dibuat oleh,',
            approvedLabel: prR.label || 'Menyetujui,',
            showApprovedSignature: Boolean(draftShowApprovedSignature),
            signatureLayout: 'columns',
            defaultPreparedNik: prL.nik || '',
            defaultPreparedName: prL.name || 'AYUK NUR KHOTIFAH',
            defaultPreparedTitle: prL.title || 'STAFF HR & GA',
            defaultApprovedNik: prR.nik || '',
            defaultApprovedName: prR.name || 'SAMSUL HARIYADI',
            defaultApprovedTitle: prR.title || 'HR & GA MANAGER'
          }
        },
        pa: collectPaRubricFromForm()
      });

      const prevSettings = s;
      const staffCalcChanged = getStaffCalcSettingsSig(prevSettings) !== getStaffCalcSettingsSig(next);
      const driverCalcChanged = getDriverCalcSettingsSig(prevSettings) !== getDriverCalcSettingsSig(next);
      const paCalcChanged = getPaCalcSettingsSig(prevSettings) !== getPaCalcSettingsSig(next);
      const stationeryCalcChanged = getStationeryCalcSettingsSig(prevSettings) !== getStationeryCalcSettingsSig(next);
      const reholzCredsChanged = Boolean(
        Boolean(prevSettings.reholz?.enabled !== false) !== Boolean(next.reholz?.enabled !== false) ||
        String(prevSettings.reholz?.readerEmployeeId || '') !== String(next.reholz?.readerEmployeeId || '') ||
        String(prevSettings.reholz?.readerPin || '') !== String(next.reholz?.readerPin || '')
      );

      const nextHrms = collectHrmsConfigFromForm();
      state.settings = next;
      state.hrmsConfig = nextHrms;
      state.stationeryDepartments = buildFallbackStationeryDepts(
        next.stationery.canonicalSlocs.map((name, idx) => ({
          id: `dept-${String(101 + idx)}`,
          dept_code: String(101 + idx),
          name
        })),
        next.stationery.canonicalSlocs
      );
      saveStoredDepartments(state.stationeryDepartments);
      writeStoredDemoHrmsConfig(nextHrms);

      if (staffCalcChanged || reholzCredsChanged) {
        invalidateReholzSyncCache();
        invalidateStaffRpcCaches({ preserveCold: !staffCalcChanged, evictIdb: true });
      }
      if (driverCalcChanged) {
        invalidateDriverPayrollCache({ evictIdb: true, broadcast: false });
      }
      if (paCalcChanged) {
        invalidatePaWorkspaceCaches({ evictIdb: true });
      }

      if (ctx.isDemoMode) {
        saveDemoOpsState(state);
      } else {
        const { error } = await savePortalSettingsBatch(ctx.supabase, [
          { key: OPS_SETTINGS_KEY, value: next },
          { key: STATIONERY_DEPTS_KEY, value: state.stationeryDepartments },
          { key: HRMS_CONNECTOR_SETTINGS_KEY, value: nextHrms }
        ]);
        if (error) throw error;
        const domainTargets = [];
        if (staffCalcChanged) domainTargets.push('attendance');
        if (driverCalcChanged) domainTargets.push('driver');
        if (stationeryCalcChanged) domainTargets.push('stationery');
        if (paCalcChanged) domainTargets.push('pa');
        if (domainTargets.length) {
          invalidateOpsDomain(domainTargets, { preserveCold: false });
        }
        syncOpsStateCache(state, ctx);
      }
      const evictTargets = [];
      if (staffCalcChanged) evictTargets.push('staff_comp', 'staff_meal');
      if (driverCalcChanged) evictTargets.push('driver_payroll');
      if (paCalcChanged) evictTargets.push('pa');
      if (stationeryCalcChanged) evictTargets.push('stationery');
      if (evictTargets.length) {
        evictDependentIdbCaches(evictTargets);
      } else {
        broadcastCacheInvalidation(['settings'], 'ops-settings');
      }
      if (isCallerRoot && paConfigLoaded && paConfigDirty) {
        await commitPaScopeSave({ silentBanner: true });
      }
      if (paMapLoaded && paMapDirty) {
        await commitPaMappingsSave({ silentBanner: true });
      }
      ctx.onHrmsConfigUpdated?.(nextHrms);
      void recordWorkspaceActivity(ctx, {
        module: 'settings',
        action: 'save_ops_settings',
        status: 'success',
        target_type: 'portal_settings',
        target_id: OPS_SETTINGS_KEY,
        summary: `Menyimpan konfigurasi System Settings (${host.dataset.opsSetTab || 'schedules'})`,
        details: { postAccessMode: nextHrms.postAccessMode, deptCount: state.stationeryDepartments.length }
      });
      await renderOpsSettingsView(host, ctx);
      showInlineBanner(host, 'Seluruh konfigurasi berhasil disimpan.', 'ok');
    } catch (err) {
      const msg = formatAppError(err, 'Periksa input pengaturan sebelum menyimpan.');
      void recordWorkspaceActivity(ctx, {
        module: 'settings',
        action: 'save_ops_settings',
        status: 'failed',
        summary: 'Gagal menyimpan konfigurasi System Settings',
        error_message: msg
      });
      showInlineBanner(host, msg, 'error');
    }
  });

  await mountSettingsTab(activeTab);
}

export async function purgeUploadedAttendanceData(ctx, password = '') {
  if (!verifyPinRevealPassword(password)) {
    throw new Error('Password otorisasi salah.');
  }
  const state = await loadOpsState(ctx, false, { domain: 'attendance_upload' });
  const prevEvents = Number(state.rawEventStats?.rawEventCount ?? (Array.isArray(state.rawEvents) ? state.rawEvents.length : 0));
  const prevBatches = Array.isArray(state.uploadBatches) ? state.uploadBatches.length : 0;
  const prevUnconfirmed = (state.staffReviews || []).filter(r => r && !r.is_confirmed).length;

  try {
    localStorage.removeItem('hrga_ops_dash_summary_v2');
  } catch {}

  if (ctx?.isDemoMode || !ctx?.supabase) {
    state.rawEvents = [];
    state.rawEventStats = { rawEventCount: 0, readyEventCount: 0 };
    state.uploadBatches = [];
    state.staffReviews = (state.staffReviews || []).filter(r => r && r.is_confirmed === true);
    saveDemoOpsState(state);
    syncOpsStateCache(state, ctx);
    invalidateStaffRpcCaches();
    return {
      ok: true,
      deleted_events: prevEvents,
      deleted_batches: prevBatches,
      deleted_unconfirmed_reviews: prevUnconfirmed
    };
  }

  let result = null;
  if (typeof ctx.supabase.rpc === 'function') {
    const rpcRes = await safeRpcCall(ctx.supabase, 'purge_uploaded_attendance_rpc', { p_password: String(password || '') });
    if (!rpcRes?.error && rpcRes?.data?.ok) {
      result = rpcRes.data;
    } else if (rpcRes?.error && !isMissingOpsRpcError(rpcRes.error)) {
      throw new Error(formatAppError(rpcRes.error, 'Gagal menghapus data upload attendance.'));
    }
  }

  if (!result) {
    const { error: evErr } = await ctx.supabase.from('attendance_raw_events').delete().not('id', 'is', null);
    if (evErr) throw new Error(formatAppError(evErr, 'Gagal menghapus log absensi.'));
    const { error: batErr } = await ctx.supabase.from('attendance_upload_batches').delete().not('id', 'is', null);
    if (batErr) throw new Error(formatAppError(batErr, 'Gagal menghapus batch upload attendance.'));
    await ctx.supabase.from('staff_attendance_reviews').delete().eq('is_confirmed', false);
    result = {
      ok: true,
      deleted_events: prevEvents,
      deleted_batches: prevBatches,
      deleted_unconfirmed_reviews: prevUnconfirmed
    };
  }

  state.rawEvents = [];
  state.rawEventStats = { rawEventCount: 0, readyEventCount: 0 };
  state.uploadBatches = [];
  state.staffReviews = (state.staffReviews || []).filter(r => r && r.is_confirmed === true);
  invalidateOpsDomain(['attendance', 'attendance_upload']);
  invalidateOpsStateCache();
  return result;
}
