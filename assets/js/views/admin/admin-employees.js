import { $, $$, esc, formatAppError, parseSortableDateMs, renderChunkedRows } from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  EMPLOYEE_TABLE_HEADERS,
  EMPLOYEE_UI_HEADERS,
  formatEmployeeExportRow,
  formatCompanyEntityName,
  formatDmyDash,
  normalizeCompanyEntity,
  normalizeEmployeeRecordUppercase,
  isEmployeeActive,
  classifyEmployeeDirectoryBucket,
  getEmployeeInactivationMeta,
  buildEmployeeNotesWithMeta,
  getLocalDateIso,
  paginateRows
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';

const empSortCollator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });
const EMP_DATE_COLS = new Set([3, 5, 6, 10]);
const INACTIVE_DATE_COLS = new Set([5]);

const INACTIVE_UI_HEADERS = [
  'Name',
  'NIK',
  'Department',
  'Position',
  'Home Base',
  'Inactivated Date',
  'Reason',
  'Remarks'
];

function buildPkwtRecordFromEmployee(employee) {
  return {
    applicant_id: employee.applicant_id || null,
    employee_id: employee.id || null,
    employee_no: employee.employee_no || '',
    full_name: employee.full_name || '',
    ktp_nik: employee.ktp_nik || '',
    nik: employee.ktp_nik || employee.employee_no || '',
    department: employee.department || '',
    position: employee.position || '',
    address: employee.address || '',
    birth_place: employee.birth_place || '',
    birth_date: employee.birth_date || '',
    phone: employee.phone || '',
    gender: employee.gender || '',
    religion: employee.religion || '',
    education: employee.education || '',
    home_base: employee.home_base || 'PASURUAN',
    company_entity: normalizeCompanyEntity(employee.company_entity || 'MITRA'),
    contract_start_date: employee.contract_start_date || '',
    contract_end_date: employee.contract_end_date || '',
    employment_status: employee.employment_status || 'KONTRAK',
    salary: employee.salary || '',
    salary_tier: employee.salary_tier || ''
  };
}

function getEffectiveStartDisplay(employee) {
  const meta = getEmployeeInactivationMeta(employee);
  const cStart = String(employee?.contract_start_date || '').trim().slice(0, 10);
  const jDate = String(employee?.join_date || '').trim().slice(0, 10);
  let start = cStart || jDate || '';
  if (meta.reactivatedDate && (!cStart || meta.reactivatedDate > cStart)) {
    start = meta.reactivatedDate;
  }
  return start ? formatDmyDash(start) : '—';
}

function activeEmployeeRowHtml(entry, idx) {
  const employee = entry && entry.employee ? entry.employee : entry;
  const applicant = entry && entry.employee
    ? entry.applicant
    : (idx.applicantById.get(employee.applicant_id) || null);
  const formatted = (entry && entry.formatted) ? entry.formatted : formatEmployeeExportRow(employee, applicant);
  const statusUpper = String(formatted.Status || '').toUpperCase();
  const statusTone = statusUpper === 'TETAP' ? 'green' : statusUpper === 'KONTRAK' ? 'blue' : statusUpper === 'NONAKTIF' ? 'gray' : 'gold';
  const entityCode = normalizeCompanyEntity(formatted.Perusahaan);
  const addr = formatted.Alamat || '—';
  const addrHtml = addr !== '—'
    ? `<div class="emp-cell-clip" title="${esc(addr)}">${esc(addr)}</div>`
    : '—';
  const clip = val => {
    const s = String(val || '—');
    return s === '—' ? '—' : `<div class="emp-cell-clip" title="${esc(s)}">${esc(s)}</div>`;
  };
  return `<tr class="emp-row-clickable" data-employee-id="${esc(employee.id)}">
    <td><div class="emp-cell-clip" title="${esc(formatted.Nama || '')}"><b>${esc(formatted.Nama || '—')}</b></div></td>
    <td class="emp-mono">${esc(formatted.Nik || '—')}</td>
    <td>${clip(formatted.Departement)}</td>
    <td class="emp-nowrap" data-sort-value="${esc(employee.join_date || '')}">${esc(formatted['Tgl Masuk'])}</td>
    <td>${clip(formatted.Jabatan)}</td>
    <td class="emp-nowrap" data-sort-value="${esc(employee.contract_start_date || '')}">${esc(formatted['Mulai Kontrak'])}</td>
    <td class="emp-nowrap" data-sort-value="${esc(employee.contract_end_date || '')}">${esc(formatted['Kontrak Berakhir'])}</td>
    <td>${addrHtml}</td>
    <td class="emp-mono" title="${esc(formatted.Nik2 || '')}">${esc(formatted.Nik2 || '—')}</td>
    <td>${clip(formatted['Tempat Lahir'])}</td>
    <td class="emp-nowrap" data-sort-value="${esc(employee.birth_date || applicant?.application_data?.tanggal_lahir || '')}">${esc(formatted['Tanggal Lahir'])}</td>
    <td class="emp-mono" title="${esc(formatted['No. Telp'] || '')}">${esc(formatted['No. Telp'] || '—')}</td>
    <td><span class="status-pill ${statusTone}">${esc(formatted.Status || '—')}</span></td>
    <td>${clip(formatted.Pendidikan)}</td>
    <td>${clip(formatted['Jenis Kelamin'])}</td>
    <td>${clip(formatted.Agama)}</td>
    <td>${clip(formatted['Home Base'] || 'PASURUAN')}</td>
    <td><span class="status-pill ${entityCode === 'REHOLZ' ? 'gold' : 'blue'}" title="${esc(formatCompanyEntityName(entityCode))}">${esc(entityCode)}</span></td>
    <td><div class="row-actions emp-row-actions">
      <button type="button" class="icon-btn" data-edit-employee="${esc(employee.id)}">Edit</button>
      <button type="button" class="icon-btn danger" data-inactivate-employee="${esc(employee.id)}">Delete</button>
    </div></td>
  </tr>`;
}

function inactiveEmployeeRowHtml(entry) {
  const { employee, formatted, bucket, meta } = entry;
  let badgeHtml = '';
  let dateDisplay = '—';
  let dateSort = '';
  let reasonDisplay = '—';
  let remarksDisplay = meta.remarks || meta.userNotes || '—';

  if (bucket === 'inactive') {
    badgeHtml = '<span class="status-pill emp-pill-black">Inactive</span>';
    dateDisplay = meta.inactivatedDate ? formatDmyDash(meta.inactivatedDate) : '—';
    dateSort = meta.inactivatedDate || '';
    reasonDisplay = meta.reason || 'Inactive';
  } else if (bucket === 'not_yet_active') {
    const startDisp = getEffectiveStartDisplay(employee);
    badgeHtml = `<span class="status-pill green">Active from ${esc(startDisp)}</span>`;
    dateDisplay = '—';
    dateSort = String(employee.contract_start_date || employee.join_date || '');
    reasonDisplay = 'Not Yet Active';
  } else if (bucket === 'contract_expired') {
    badgeHtml = '<span class="status-pill red">Contract Expired</span>';
    dateDisplay = employee.contract_end_date ? formatDmyDash(employee.contract_end_date) : '—';
    dateSort = String(employee.contract_end_date || '');
    reasonDisplay = 'Contract Expired';
  }

  return `<tr class="emp-row-clickable" data-employee-id="${esc(employee.id)}">
    <td>
      <div class="emp-name-stack">
        <b>${esc(formatted.Nama || '—')}</b>
        ${badgeHtml}
      </div>
    </td>
    <td class="emp-mono">${esc(formatted.Nik || '—')}</td>
    <td>${esc(formatted.Departement || '—')}</td>
    <td>${esc(formatted.Jabatan || '—')}</td>
    <td>${esc(formatted['Home Base'] || 'PASURUAN')}</td>
    <td class="emp-nowrap" data-sort-value="${esc(dateSort)}">${esc(dateDisplay)}</td>
    <td>${esc(reasonDisplay)}</td>
    <td><div class="emp-cell-clip" title="${esc(remarksDisplay)}">${esc(remarksDisplay)}</div></td>
    <td><div class="row-actions emp-row-actions">
      <button type="button" class="icon-btn" data-edit-employee="${esc(employee.id)}">Edit</button>
      ${bucket === 'inactive' ? `<button type="button" class="icon-btn emp-btn-reactivate" data-reactivate-employee="${esc(employee.id)}">Reactivate</button>` : ''}
      ${bucket === 'contract_expired' ? `<button type="button" class="icon-btn emp-btn-pkwt" data-configure-pkwt="${esc(employee.id)}">Configure PKWT</button>` : ''}
      <button type="button" class="icon-btn danger" data-delete-employee-permanent="${esc(employee.id)}">Delete</button>
    </div></td>
  </tr>`;
}

function getActiveSortKey(item, colIdx) {
  const { employee: e, applicant: a, formatted: f } = item;
  switch (colIdx) {
    case 0: return f.Nama || '';
    case 1: return f.Nik || '';
    case 2: return f.Departement || '';
    case 3: return e.join_date || f['Tgl Masuk'] || '';
    case 4: return f.Jabatan || '';
    case 5: return e.contract_start_date || f['Mulai Kontrak'] || '';
    case 6: return e.contract_end_date || f['Kontrak Berakhir'] || '';
    case 7: return f.Alamat || '';
    case 8: return f.Nik2 || '';
    case 9: return f['Tempat Lahir'] || '';
    case 10: return e.birth_date || a?.application_data?.tanggal_lahir || f['Tanggal Lahir'] || '';
    case 11: return f['No. Telp'] || '';
    case 12: return f.Status || '';
    case 13: return f.Pendidikan || '';
    case 14: return f['Jenis Kelamin'] || '';
    case 15: return f.Agama || '';
    case 16: return f['Home Base'] || '';
    case 17: return f.Perusahaan || '';
    default: return '';
  }
}

function getInactiveSortKey(item, colIdx) {
  const { employee: e, formatted: f, bucket, meta } = item;
  switch (colIdx) {
    case 0: return f.Nama || '';
    case 1: return f.Nik || '';
    case 2: return f.Departement || '';
    case 3: return f.Jabatan || '';
    case 4: return f['Home Base'] || '';
    case 5: return bucket === 'contract_expired' ? (e.contract_end_date || '') : (bucket === 'not_yet_active' ? (e.contract_start_date || e.join_date || '') : (meta.inactivatedDate || ''));
    case 6: return bucket === 'contract_expired' ? 'Contract Expired' : (bucket === 'not_yet_active' ? 'Not Yet Active' : (meta.reason || 'Inactive'));
    case 7: return meta.remarks || meta.userNotes || '';
    default: return '';
  }
}

export async function openEmployeeEditor(ctx, employee = null, applicant = null) {
  const { openFullEmployeeModal } = await ctx.loadAdminModalsModule();
  const { supabase, isDemoMode } = ctx;
  const existingMeta = employee ? getEmployeeInactivationMeta(employee) : {};
  openFullEmployeeModal({
    employee,
    applicant,
    onSave: async rawFields => {
      const fields = normalizeEmployeeRecordUppercase(rawFields);
      // Preserve lifecycle metadata marker if editing an existing employee
      if (employee) {
        const metaToKeep = {
          inactivatedDate: existingMeta.inactivatedDate,
          reason: existingMeta.reason,
          remarks: existingMeta.remarks,
          reactivatedDate: existingMeta.reactivatedDate,
          reactivatedRemarks: existingMeta.reactivatedRemarks,
          previousStatus: existingMeta.previousStatus
        };
        fields.notes = buildEmployeeNotesWithMeta(fields.notes || '', metaToKeep);
      }
      const nowIso = new Date().toISOString();
      const actionType = fields.id ? 'update_employee' : 'create_employee';
      const employees = ctx.getEmployees();
      const applicants = ctx.getApplicants();
      try {
        if (isDemoMode || !supabase) {
          if (fields.id) {
            const idx = employees.findIndex(e => e.id === fields.id);
            if (idx >= 0) employees[idx] = { ...employees[idx], ...fields, is_active: isEmployeeActive(fields), updated_at: nowIso };
            ctx.say('Employee record updated (Demo).');
          } else {
            const key = String(fields.employee_no || '').trim().toUpperCase();
            const byNikIdx = employees.findIndex(e => String(e.employee_no || '').trim().toUpperCase() === key);
            if (byNikIdx >= 0) {
              employees[byNikIdx] = { ...employees[byNikIdx], ...fields, is_active: isEmployeeActive(fields), updated_at: nowIso };
            } else {
              employees.unshift({ id: `emp-demo-${Date.now()}`, ...fields, is_active: isEmployeeActive(fields), updated_at: nowIso });
            }
            if (fields.applicant_id) {
              const aIdx = applicants.findIndex(a => a.id === fields.applicant_id);
              if (aIdx >= 0) applicants[aIdx] = { ...applicants[aIdx], stage: 'hired' };
            }
            ctx.say('Employee record saved to Employee Directory (Demo).');
          }
          ctx.logWorkspaceActivity({
            module: 'employees',
            action: actionType,
            status: 'success',
            target_type: 'employee',
            target_id: String(fields.employee_no || fields.id || ''),
            summary: `${fields.id ? 'Update' : 'Add'} employee ${fields.full_name || ''} (${fields.employee_no || ''}) [Demo]`.trim()
          });
          ctx.invalidateWorkspaceIndexes();
          renderEmployeesView(ctx);
          return;
        }

        if (fields.id) {
          const updatePayload = { ...fields, is_active: isEmployeeActive(fields), updated_at: nowIso };
          delete updatePayload.id;
          const { data: savedEmp, error } = await supabase
            .from('employees')
            .update(updatePayload)
            .eq('id', fields.id)
            .select('*')
            .single();
          if (error) throw error;
          const idx = employees.findIndex(e => e.id === fields.id);
          const mergedEmp = savedEmp || { ...(idx >= 0 ? employees[idx] : {}), ...updatePayload, id: fields.id };
          if (idx >= 0) employees[idx] = mergedEmp;
          else employees.unshift(mergedEmp);
          ctx.setEmployees([...employees]);
          ctx.say('Employee record updated.');
        } else {
          const insertPayload = { ...fields, is_active: isEmployeeActive(fields), updated_at: nowIso };
          delete insertPayload.id;
          const { data: savedEmp, error } = await supabase
            .from('employees')
            .upsert(insertPayload, { onConflict: 'employee_no' })
            .select('*')
            .single();
          if (error) throw error;
          if (savedEmp?.id) {
            const idx = employees.findIndex(e => e.id === savedEmp.id);
            if (idx >= 0) employees[idx] = { ...employees[idx], ...savedEmp };
            else employees.unshift(savedEmp);
            ctx.setEmployees([...employees]);
          }
          if (fields.applicant_id) {
            await supabase.from('applicants').update({ stage: 'hired', updated_at: nowIso }).eq('id', fields.applicant_id);
            const aIdx = applicants.findIndex(a => a.id === fields.applicant_id);
            if (aIdx >= 0) {
              applicants[aIdx] = {
                ...applicants[aIdx],
                stage: 'hired',
                updated_at: nowIso,
                ...(savedEmp?.id ? { employees: [{ id: savedEmp.id }] } : {})
              };
            }
          }
          ctx.say('Employee record saved to Employee Directory.');
        }
        ctx.logWorkspaceActivity({
          module: 'employees',
          action: actionType,
          status: 'success',
          target_type: 'employee',
          target_id: String(fields.employee_no || fields.id || ''),
          summary: `${fields.id ? 'Update' : 'Add'} employee ${fields.full_name || ''} (${fields.employee_no || ''})`.trim(),
          details: { department: fields.department, position: fields.position, status: fields.employment_status }
        });
        ctx.invalidateWorkspaceIndexes();
        ctx.bumpDataRevision?.();
        void ctx.syncWorkspaceSliceCache?.(['employees', 'applicants', 'meta']);
        renderEmployeesView(ctx);
      } catch (err) {
        ctx.logWorkspaceActivity({
          module: 'employees',
          action: actionType,
          status: 'failed',
          target_type: 'employee',
          target_id: String(fields.employee_no || fields.id || ''),
          summary: `Failed to ${fields.id ? 'update' : 'add'} employee ${fields.employee_no || ''}`.trim(),
          error_message: formatAppError(err, 'Failed to save employee record.')
        });
        throw err;
      }
    }
  });
}

async function persistEmployeePatch(ctx, employee, patch, { action = 'update_employee', summary = '' } = {}) {
  const { supabase, isDemoMode } = ctx;
  const employees = ctx.getEmployees();
  const nowIso = new Date().toISOString();
  const nextPatch = { ...patch, updated_at: nowIso };
  if (isDemoMode || !supabase) {
    const idx = employees.findIndex(e => e.id === employee.id);
    if (idx >= 0) employees[idx] = { ...employees[idx], ...nextPatch };
    ctx.setEmployees([...employees]);
    ctx.invalidateWorkspaceIndexes();
    ctx.invalidateWorkspaceSlices(['employees']);
    ctx.logWorkspaceActivity({
      module: 'employees',
      action,
      status: 'success',
      target_type: 'employee',
      target_id: String(employee.employee_no || employee.id),
      summary: `${summary} [Demo]`.trim()
    });
    return;
  }
  const { data: savedEmp, error } = await supabase
    .from('employees')
    .update(nextPatch)
    .eq('id', employee.id)
    .select('*')
    .single();
  if (error) throw error;
  const idx = employees.findIndex(e => e.id === employee.id);
  const merged = savedEmp || { ...employee, ...nextPatch };
  if (idx >= 0) employees[idx] = merged;
  ctx.setEmployees([...employees]);
  ctx.invalidateWorkspaceIndexes();
  ctx.bumpDataRevision?.();
  void ctx.syncWorkspaceSliceCache?.(['employees', 'meta']);
  ctx.logWorkspaceActivity({
    module: 'employees',
    action,
    status: 'success',
    target_type: 'employee',
    target_id: String(employee.employee_no || employee.id),
    summary
  });
}

function bindEmployeeTableActions(ctx, tbody) {
  if (!tbody || tbody.dataset.empBound === '1') return;
  tbody.dataset.empBound = '1';
  const { supabase, isDemoMode } = ctx;
  tbody.addEventListener('click', async event => {
    const employees = ctx.getEmployees();

    const editBtn = event.target.closest('[data-edit-employee]');
    if (editBtn) {
      event.stopPropagation();
      const employee = employees.find(e => e.id === editBtn.dataset.editEmployee);
      if (employee) openEmployeeEditor(ctx, employee);
      return;
    }

    const inactBtn = event.target.closest('[data-inactivate-employee]');
    if (inactBtn) {
      event.stopPropagation();
      const employee = employees.find(e => e.id === inactBtn.dataset.inactivateEmployee);
      if (!employee) return;
      const { openInactivateEmployeeModal } = await ctx.loadAdminModalsModule();
      openInactivateEmployeeModal({
        employee,
        onConfirm: async ({ inactivatedDate, reason, remarks }) => {
          const prevMeta = getEmployeeInactivationMeta(employee);
          const prevStatus = isEmployeeActive(employee) ? String(employee.employment_status || 'KONTRAK').toUpperCase() : (prevMeta.previousStatus || 'KONTRAK');
          const notes = buildEmployeeNotesWithMeta(prevMeta.userNotes, {
            inactivatedDate,
            reason,
            remarks,
            previousStatus: prevStatus
          });
          await persistEmployeePatch(
            ctx,
            employee,
            {
              is_active: false,
              employment_status: 'NONAKTIF',
              notes
            },
            {
              action: 'inactivate_employee',
              summary: `Inactivate ${employee.full_name || ''} (${employee.employee_no || ''}) · ${reason} · ${inactivatedDate}`
            }
          );
          ctx.say(`${employee.full_name || employee.employee_no} moved to Inactive Employee.`);
          renderEmployeesView(ctx);
        }
      });
      return;
    }

    const reactBtn = event.target.closest('[data-reactivate-employee]');
    if (reactBtn) {
      event.stopPropagation();
      const employee = employees.find(e => e.id === reactBtn.dataset.reactivateEmployee);
      if (!employee) return;
      const { openReactivateEmployeeModal } = await ctx.loadAdminModalsModule();
      openReactivateEmployeeModal({
        employee,
        onConfirm: async ({ rejoinDate, remarks }) => {
          const prevMeta = getEmployeeInactivationMeta(employee);
          const restoreStatus = prevMeta.previousStatus && prevMeta.previousStatus !== 'NONAKTIF' ? prevMeta.previousStatus : 'KONTRAK';
          const notes = buildEmployeeNotesWithMeta(prevMeta.userNotes, {
            reactivatedDate: rejoinDate,
            reactivatedRemarks: remarks
          });
          const patch = {
            is_active: true,
            employment_status: restoreStatus,
            notes
          };
          // If the old contract already ended before rejoin date, clear stale end date or let contract be updated cleanly
          if (employee.contract_end_date && String(employee.contract_end_date).slice(0, 10) < rejoinDate && restoreStatus !== 'TETAP') {
            patch.contract_start_date = rejoinDate;
            patch.contract_end_date = null;
          }
          await persistEmployeePatch(
            ctx,
            employee,
            patch,
            {
              action: 'reactivate_employee',
              summary: `Reactivate ${employee.full_name || ''} (${employee.employee_no || ''}) · Rejoin ${rejoinDate}`
            }
          );
          ctx.say(`${employee.full_name || employee.employee_no} reactivated.`);
          renderEmployeesView(ctx);
        }
      });
      return;
    }

    const pkwtBtn = event.target.closest('[data-configure-pkwt]');
    if (pkwtBtn) {
      event.stopPropagation();
      const employee = employees.find(e => e.id === pkwtBtn.dataset.configurePkwt);
      if (!employee) return;
      if (typeof ctx.openPkwtForRecord === 'function') {
        await ctx.openPkwtForRecord(buildPkwtRecordFromEmployee(employee), null);
      } else {
        await ctx.loadView('contracts', false);
      }
      return;
    }

    const permDelBtn = event.target.closest('[data-delete-employee-permanent]');
    if (permDelBtn) {
      event.stopPropagation();
      const employee = employees.find(e => e.id === permDelBtn.dataset.deleteEmployeePermanent);
      if (!employee) return;
      const { openConfirmDialog } = await ctx.loadAdminModalsModule();
      const confirmed = await openConfirmDialog({
        title: 'Delete Employee Permanently',
        message: `Permanently delete ${employee.full_name || 'this employee'} (${employee.employee_no || 'No NIK'})? This action cannot be undone.`,
        confirmLabel: 'Delete Permanently',
        danger: true
      });
      if (!confirmed) return;
      permDelBtn.disabled = true;
      permDelBtn.textContent = 'Deleting…';
      try {
        if (isDemoMode || !supabase) {
          ctx.setEmployees(employees.filter(e => e.id !== employee.id));
          ctx.invalidateWorkspaceSlices(['employees']);
          ctx.logWorkspaceActivity({
            module: 'employees',
            action: 'delete_employee',
            status: 'success',
            target_type: 'employee',
            target_id: String(employee.employee_no || employee.id),
            summary: `Delete employee permanently ${employee.full_name || ''} (${employee.employee_no || ''}) [Demo]`.trim()
          });
        } else {
          const { error } = await supabase.from('employees').delete().eq('id', employee.id);
          if (error) throw error;
          ctx.setEmployees(employees.filter(e => e.id !== employee.id));
          ctx.invalidateWorkspaceIndexes();
          ctx.bumpDataRevision?.();
          void ctx.syncWorkspaceSliceCache?.(['employees', 'meta']);
          ctx.logWorkspaceActivity({
            module: 'employees',
            action: 'delete_employee',
            status: 'success',
            target_type: 'employee',
            target_id: String(employee.employee_no || employee.id),
            summary: `Delete employee permanently ${employee.full_name || ''} (${employee.employee_no || ''})`.trim()
          });
        }
        ctx.say(`Permanently deleted ${employee.full_name || employee.employee_no || ''}.`);
        renderEmployeesView(ctx);
      } catch (error) {
        ctx.logWorkspaceActivity({
          module: 'employees',
          action: 'delete_employee',
          status: 'failed',
          target_type: 'employee',
          target_id: String(employee.employee_no || employee.id),
          summary: `Failed to delete employee ${employee.employee_no || ''}`,
          error_message: formatAppError(error, 'Failed to delete employee.')
        });
        permDelBtn.disabled = false;
        permDelBtn.textContent = 'Delete';
        ctx.say(formatAppError(error, 'Failed to delete employee.'));
      }
      return;
    }

    if (event.target.closest('button, a, input, select, label')) return;
    const tr = event.target.closest('tr.emp-row-clickable');
    if (tr) {
      const employee = employees.find(e => e.id === tr.dataset.employeeId);
      if (employee) openEmployeeEditor(ctx, employee);
    }
  });
}

async function downloadEmployeeTemplateXlsx(ctx) {
  try {
    const XLSX = await ctx.loadXlsxLib();
    const sample = [{
      Nama: 'ABD. KHAMID',
      Nik: 'ST 130116',
      Departement: 'PURCHASING',
      'Tgl Masuk': '05-11-2004',
      Jabatan: 'MMD',
      'Mulai Kontrak': '-',
      'Kontrak Berakhir': '-',
      Alamat: 'Subontoro Rt 16/07 Medali Puri - Mojokerto',
      Nik2: '3516112304830004',
      'Tempat Lahir': 'Mojokerto',
      'Tanggal Lahir': '31-12-1983',
      'No. Telp': '82230164498',
      Status: 'TETAP',
      Pendidikan: 'SMP',
      'Jenis Kelamin': 'Laki-laki',
      Agama: 'Islam',
      'Home Base': 'KILN DRY',
      Perusahaan: 'MITRA'
    }];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sample, { header: EMPLOYEE_TABLE_HEADERS });
    ws['!cols'] = EMPLOYEE_TABLE_HEADERS.map(key => ({ wch: Math.max(15, key.length + 4) }));
    XLSX.utils.book_append_sheet(wb, ws, 'Employee Template');
    XLSX.writeFile(wb, 'Template_Employee_Directory.xlsx');
    ctx.say('XLSX template downloaded.');
  } catch (err) {
    ctx.say(formatAppError(err, 'Failed to prepare XLSX template.'));
  }
}

async function exportEmployees(ctx) {
  const button = $('#export-employees');
  button.disabled = true;
  button.textContent = 'Preparing XLSX…';
  try {
    const XLSX = await ctx.loadXlsxLib();
    const idx = ctx.getWorkspaceIndexes();
    const employees = ctx.getEmployees();
    const rowsData = employees.map(employee => {
      const applicant = idx.applicantById.get(employee.applicant_id) || null;
      return formatEmployeeExportRow(employee, applicant);
    });
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(
      rowsData.length ? rowsData : [Object.fromEntries(EMPLOYEE_TABLE_HEADERS.map(h => [h, '']))],
      { header: EMPLOYEE_TABLE_HEADERS }
    );
    sheet['!cols'] = EMPLOYEE_TABLE_HEADERS.map(key => ({ wch: Math.min(34, Math.max(14, key.length + 4)) }));
    XLSX.utils.book_append_sheet(workbook, sheet, 'Employee Directory');
    XLSX.writeFile(workbook, `Employee_Directory_${new Date().toISOString().slice(0, 10)}.xlsx`);
    ctx.say(`${employees.length} employee records exported to XLSX.`);
  } catch (error) {
    ctx.say(formatAppError(error, 'Failed to export XLSX file.'));
  } finally {
    button.disabled = false;
    button.textContent = 'Download XLSX ↓';
  }
}

export function renderEmployeesView(ctx) {
  const { supabase, isDemoMode, isConfigured, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = ctx;
  const todayIso = getLocalDateIso();
  const activeTab = ctx.content.dataset.empDirectoryTab === 'inactive' ? 'inactive' : 'active';

  const idx = ctx.getWorkspaceIndexes();
  const allIndexed = ctx.getEmployees().map(e => {
    const a = idx.applicantById.get(e.applicant_id) || null;
    const row = formatEmployeeExportRow(e, a);
    const bucket = classifyEmployeeDirectoryBucket(e, todayIso);
    const meta = getEmployeeInactivationMeta(e);
    return {
      employee: e,
      applicant: a,
      formatted: row,
      bucket,
      meta,
      _search: null
    };
  });

  const activeList = allIndexed.filter(item => item.bucket === 'active');
  const inactiveList = allIndexed.filter(item => item.bucket !== 'active');

  const getEmpSearch = item => {
    if (item._search === null) {
      item._search = `${Object.values(item.formatted).join(' ')} ${formatCompanyEntityName(item.formatted.Perusahaan)} ${item.meta.reason || ''} ${item.meta.remarks || ''}`.toLowerCase();
    }
    return item._search;
  };

  const activeTableHtml = `
    <div class="table-wrap emp-table-wrap">
      <table id="employee-table" class="data-table emp-directory-table" data-custom-sort="true">
        <thead><tr>${EMPLOYEE_UI_HEADERS.map((h, i) => `<th data-emp-sort="${i}">${esc(h.toUpperCase())}</th>`).join('')}<th data-no-sort="true">ACTIONS</th></tr></thead>
        <tbody id="employee-rows"></tbody>
      </table>
    </div>
    <div id="employee-pager"></div>`;

  const inactiveTableHtml = `
    <div class="table-wrap emp-table-wrap">
      <table id="employee-inactive-table" class="data-table emp-inactive-table" data-custom-sort="true">
        <thead><tr>${INACTIVE_UI_HEADERS.map((h, i) => `<th data-emp-sort="${i}">${esc(h.toUpperCase())}</th>`).join('')}<th data-no-sort="true">ACTIONS</th></tr></thead>
        <tbody id="employee-inactive-rows"></tbody>
      </table>
    </div>
    <div id="employee-pager"></div>`;

  ctx.content.innerHTML = ctx.header('Employee Directory', '',
    '<button id="refresh-employees" class="btn btn-secondary">Refresh &#8635;</button>' +
    '<button id="sync-hrms-employees" class="btn btn-secondary">Sync HRMS</button>' +
    '<button id="post-hrms-employees" class="btn btn-secondary hidden">Post Directory to HRMS</button>' +
    '<button id="add-employee" class="btn btn-secondary">+ Add Employee</button>' +
    '<button id="upload-employees" class="btn btn-secondary">Upload XLSX / CSV ↑</button>' +
    '<button id="export-employees" class="btn btn-primary">Download XLSX ↓</button>'
  ) + `
    <div class="drv-report-cards emp-directory-cards">
      <button type="button" class="drv-report-card ${activeTab === 'active' ? 'active' : ''}" data-emp-tab="active">
        <div class="drv-report-card-title">Active Employee</div>
        <div class="drv-report-card-meta">${activeList.length}</div>
      </button>
      <button type="button" class="drv-report-card ${activeTab === 'inactive' ? 'active' : ''}" data-emp-tab="inactive">
        <div class="drv-report-card-title">Inactive Employee</div>
        <div class="drv-report-card-meta">${inactiveList.length}</div>
      </button>
    </div>
    <section class="panel table-panel">${ctx.tableToolbar('Search name / NIK / department / home base / plant…', activeTab === 'active' ? 'Active Employee' : 'Inactive Employee')}
      ${activeTab === 'active' ? activeTableHtml : inactiveTableHtml}
    </section>`;

  $$('[data-emp-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.empTab === 'inactive' ? 'inactive' : 'active';
      if (ctx.content.dataset.empDirectoryTab === nextTab) return;
      ctx.content.dataset.empDirectoryTab = nextTab;
      renderEmployeesView(ctx);
    });
  });

  let empQuery = '';
  let empPage = 1;
  let empPageSize = 50;
  let empSortCol = null;
  let empSortDir = 'asc';

  const sourceList = activeTab === 'active' ? activeList : inactiveList;
  const tableSelector = activeTab === 'active' ? '#employee-table' : '#employee-inactive-table';
  const tbodySelector = activeTab === 'active' ? '#employee-rows' : '#employee-inactive-rows';
  const dateCols = activeTab === 'active' ? EMP_DATE_COLS : INACTIVE_DATE_COLS;
  const getSortKey = activeTab === 'active' ? getActiveSortKey : getInactiveSortKey;

  const paintEmployees = () => {
    let list = empQuery
      ? sourceList.filter(item => getEmpSearch(item).includes(empQuery))
      : sourceList;

    if (empSortCol !== null) {
      const mul = empSortDir === 'asc' ? 1 : -1;
      const isDateCol = dateCols.has(empSortCol);
      list = [...list].sort((a, b) => {
        const rawA = String(getSortKey(a, empSortCol) || '').trim();
        const rawB = String(getSortKey(b, empSortCol) || '').trim();
        const cleanA = rawA === '-' || rawA === '—' ? '' : rawA;
        const cleanB = rawB === '-' || rawB === '—' ? '' : rawB;
        if (!cleanA && !cleanB) return 0;
        if (!cleanA) return 1;
        if (!cleanB) return -1;
        if (isDateCol) {
          const msA = parseSortableDateMs(cleanA);
          const msB = parseSortableDateMs(cleanB);
          if (msA === null && msB === null) return 0;
          if (msA === null) return 1;
          if (msB === null) return -1;
          return (msA - msB) * mul;
        }
        return empSortCollator.compare(cleanA, cleanB) * mul;
      });
    }

    const paged = paginateRows(list, empPage, empPageSize);
    empPage = paged.page;
    const tbody = $(tbodySelector);
    renderChunkedRows(
      tbody,
      paged.items,
      entry => (activeTab === 'active' ? activeEmployeeRowHtml(entry, idx) : inactiveEmployeeRowHtml(entry)),
      {
        initialCount: 24,
        chunkSize: 32,
        emptyHtml: ctx.emptyRow(activeTab === 'active' ? 19 : 9, activeTab === 'active' ? 'No active employee records found' : 'No inactive employee records found')
      }
    );
    ctx.renderPaginationFooter($('#employee-pager'), paged, (nextPage, nextSize) => {
      empPage = nextPage;
      empPageSize = nextSize;
      paintEmployees();
    });
    bindEmployeeTableActions(ctx, tbody);
  };
  paintEmployees();

  Promise.all([ctx.loadHrmsSyncLogicModule(), ctx.loadHrmsConnectorConfig()])
    .then(([mod, cfg]) => {
      const postBtn = $('#post-hrms-employees');
      if (postBtn) {
        postBtn.classList.toggle('hidden', !(mod.HRMS_RELAY_POST_ENABLED && mod.canUserPostToHrms(ctx.getCurrentAdminProfile(), cfg)));
      }
    })
    .catch(() => {});

  const applyEmployeeSort = (col, dir, thEl) => {
    empSortCol = col;
    empSortDir = dir === 'desc' ? 'desc' : 'asc';
    $$(`${tableSelector} thead th`).forEach(h => {
      delete h.dataset.sortDirection;
      h.removeAttribute('aria-sort');
    });
    const targetTh = thEl || $(`${tableSelector} thead th[data-emp-sort="${col}"]`);
    if (targetTh) {
      targetTh.dataset.sortDirection = empSortDir;
      targetTh.setAttribute('aria-sort', empSortDir === 'asc' ? 'ascending' : 'descending');
    }
    empPage = 1;
    paintEmployees();
  };

  $$(`${tableSelector} thead th[data-emp-sort]`).forEach(th => {
    th.addEventListener('click', event => {
      if (event.target.closest('.th-filter-btn, .th-filter-popover')) return;
      const col = Number(th.dataset.empSort);
      const nextDir = empSortCol === col && empSortDir === 'asc' ? 'desc' : 'asc';
      applyEmployeeSort(col, nextDir, th);
    });
  });

  $(tableSelector)?.addEventListener('portal:set-sort', event => {
    const { colIndex, direction, header } = event.detail || {};
    if (colIndex === undefined || Number.isNaN(Number(colIndex))) return;
    applyEmployeeSort(Number(colIndex), direction || 'asc', header || null);
  });

  ctx.bindSearch('#table-search', query => {
    empQuery = query;
    empPage = 1;
    paintEmployees();
  });

  $('#refresh-employees')?.addEventListener('click', () => ctx.loadView('employees', true));
  $('#add-employee').addEventListener('click', () => openEmployeeEditor(ctx, null, null));
  $('#upload-employees').addEventListener('click', async () => {
    const { openEmployeeUploadModal } = await ctx.loadAdminModalsModule();
    openEmployeeUploadModal({
      onDownloadTemplate: () => downloadEmployeeTemplateXlsx(ctx),
      onImport: async parsedRows => {
        const normalizedRows = parsedRows.map(r => normalizeEmployeeRecordUppercase(r));
        try {
          if (isDemoMode || !supabase) {
            const nowIso = new Date().toISOString();
            const employees = ctx.getEmployees();
            normalizedRows.forEach(r => {
              const key = String(r.employee_no || '').trim().toUpperCase();
              const existingIdx = employees.findIndex(e => String(e.employee_no || '').trim().toUpperCase() === key);
              if (existingIdx >= 0) {
                employees[existingIdx] = { ...employees[existingIdx], ...r, updated_at: nowIso };
              } else {
                employees.unshift({ id: `emp-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...r, updated_at: nowIso });
              }
            });
            ctx.invalidateWorkspaceIndexes();
            ctx.logWorkspaceActivity({
              module: 'employees',
              action: 'import_employees',
              status: 'success',
              target_type: 'employees',
              summary: `Import ${normalizedRows.length} data Employee Directory (Demo)`,
              details: { count: normalizedRows.length, demo: true }
            });
            ctx.say(`${normalizedRows.length} employee records imported into Employee Directory (Demo).`);
            renderEmployeesView(ctx);
            return;
          }
          const chunkSize = 100;
          const nextEmployees = [...ctx.getEmployees()];
          for (let i = 0; i < normalizedRows.length; i += chunkSize) {
            const batch = normalizedRows.slice(i, i + chunkSize).map(r => ({
              ...r,
              updated_at: new Date().toISOString()
            }));
            const { data: upsertedRows, error } = await supabase.from('employees').upsert(batch, { onConflict: 'employee_no' }).select('*');
            if (error) throw error;
            for (const row of upsertedRows || []) {
              const idx = nextEmployees.findIndex(e => e.id === row.id || (row.employee_no && String(e.employee_no || '').trim().toUpperCase() === String(row.employee_no).trim().toUpperCase()));
              if (idx >= 0) nextEmployees[idx] = { ...nextEmployees[idx], ...row };
              else nextEmployees.unshift(row);
            }
          }
          ctx.setEmployees(nextEmployees);
          ctx.invalidateWorkspaceIndexes();
          ctx.bumpDataRevision?.();
          void ctx.syncWorkspaceSliceCache?.(['employees', 'meta']);
          ctx.logWorkspaceActivity({
            module: 'employees',
            action: 'import_employees',
            status: 'success',
            target_type: 'employees',
            summary: `Import ${normalizedRows.length} data Employee Directory`,
            details: { count: normalizedRows.length }
          });
          ctx.say(`${normalizedRows.length} employee records imported into Employee Directory.`);
          renderEmployeesView(ctx);
        } catch (err) {
          ctx.logWorkspaceActivity({
            module: 'employees',
            action: 'import_employees',
            status: 'failed',
            target_type: 'employees',
            summary: `Failed to import ${normalizedRows.length} employee records`,
            error_message: formatAppError(err, 'Failed to import Employee Directory.')
          });
          throw err;
        }
      }
    });
  });
  $('#export-employees').addEventListener('click', () => exportEmployees(ctx));
  $('#sync-hrms-employees').addEventListener('click', async () => {
    const [{ openHrmsSyncModal }, savedConfig] = await Promise.all([
      ctx.loadAdminModalsModule(),
      ctx.loadHrmsConnectorConfig()
    ]);
    const currentEmployees = ctx.getEmployees();
    const currentApplicants = ctx.getApplicants();
    openHrmsSyncModal({
      employees: currentEmployees,
      applicants: currentApplicants,
      currentProfile: ctx.getCurrentAdminProfile(),
      savedConfig,
      onSaveConfig: ctx.saveHrmsConnectorConfig,
      onOpenSettings: () => {
        ctx.content.dataset.opsSetTab = 'hrms';
        void ctx.loadView('opsSettings', false);
      },
      onReplaceAll: async plan => {
        if (!plan?.canReplace || !Array.isArray(plan?.finalEmployees) || !plan.finalEmployees.length) {
          throw new Error('HRMS data is empty. Full replace cancelled.');
        }
        const nowIso = new Date().toISOString();

        if (isDemoMode || !supabase) {
          const nextEmployees = plan.finalEmployees.map(item => {
            const clean = normalizeEmployeeRecordUppercase(item);
            delete clean._hrmsRowNumber;
            return {
              ...clean,
              id: clean.id || `emp-hrms-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              updated_at: nowIso
            };
          });
          ctx.setEmployees(nextEmployees);
          ctx.invalidateWorkspaceIndexes();
          ctx.invalidateWorkspaceSlices(['employees']);
          return nextEmployees;
        }

        const prepareDbPayload = (row, includeId = false) => {
          const clean = normalizeEmployeeRecordUppercase(row);
          const item = {
            full_name: clean.full_name || '',
            employee_no: clean.employee_no || '',
            department: clean.department || '',
            join_date: clean.join_date || null,
            position: clean.position || '',
            contract_start_date: clean.contract_start_date || null,
            contract_end_date: clean.contract_end_date || null,
            address: clean.address || '',
            ktp_nik: clean.ktp_nik || '',
            birth_place: clean.birth_place || '',
            birth_date: clean.birth_date || null,
            phone: clean.phone || '',
            employment_status: clean.employment_status || 'KONTRAK',
            is_active: isEmployeeActive(clean),
            education: clean.education || '',
            gender: clean.gender || '',
            religion: clean.religion || '',
            home_base: clean.home_base || 'PASURUAN',
            company_entity: clean.company_entity || 'MITRA',
            applicant_id: row.applicant_id || null,
            updated_at: nowIso
          };
          if (includeId && row.id) item.id = row.id;
          return item;
        };

        const rpcRows = plan.finalEmployees.map(row => prepareDbPayload(row, false));
        const { error: rpcReplaceErr } = await supabase.rpc('replace_employees_from_hrms_rpc', {
          p_rows: rpcRows
        });
        const rpcMissing = rpcReplaceErr && (
          String(rpcReplaceErr.code || '') === 'PGRST202' ||
          String(rpcReplaceErr.code || '') === '42883' ||
          /replace_employees_from_hrms_rpc|does not exist|could not find/i.test(String(rpcReplaceErr.message || ''))
        );
        if (rpcReplaceErr && !rpcMissing) {
          throw rpcReplaceErr;
        }

        if (rpcMissing) {
          const { data: freshDbRows, error: fetchErr } = await supabase
            .from('employees')
            .select('id,employee_no,applicant_id,created_at');
          if (fetchErr) throw fetchErr;

          const { buildHrmsFullReplacePlan } = await ctx.loadHrmsSyncLogicModule();
          const dbPlan = buildHrmsFullReplacePlan(plan.hrmsRawRows || [], freshDbRows || [], currentApplicants);
          if (!dbPlan.canReplace || !dbPlan.finalEmployees.length) {
            throw new Error('HRMS data is empty. Full replace cancelled.');
          }

          const chunkSize = 100;
          const deleteIds = dbPlan.toDelete.map(d => d.id).filter(Boolean);
          for (let i = 0; i < deleteIds.length; i += chunkSize) {
            const { error: delErr } = await supabase
              .from('employees')
              .delete()
              .in('id', deleteIds.slice(i, i + chunkSize));
            if (delErr) throw delErr;
          }

          for (let i = 0; i < dbPlan.toUpdate.length; i += chunkSize) {
            const batch = dbPlan.toUpdate.slice(i, i + chunkSize).map(row => prepareDbPayload(row, true));
            const { error: updErr } = await supabase.from('employees').upsert(batch, { onConflict: 'id' });
            if (updErr) throw updErr;
          }

          for (let i = 0; i < dbPlan.toInsert.length; i += chunkSize) {
            const batch = dbPlan.toInsert.slice(i, i + chunkSize).map(row => prepareDbPayload(row, false));
            const { error: insErr } = await supabase.from('employees').upsert(batch, { onConflict: 'employee_no' });
            if (insErr) throw insErr;
          }
        }

        await Promise.resolve(supabase.rpc('reconcile_attendance_backend_rpc')).catch(() => {});

        const { data: syncedRows } = await supabase
          .from('employees')
          .select('*')
          .order('full_name', { ascending: true });
        if (Array.isArray(syncedRows)) {
          ctx.setEmployees(syncedRows);
        }
        ctx.bumpDataRevision?.();
        void ctx.syncWorkspaceSliceCache?.(['employees', 'meta']);
        ctx.invalidateWorkspaceIndexes();
        return ctx.getEmployees();
      },
      onCompleted: async ({ summaryText }) => {
        ctx.logWorkspaceActivity({
          module: 'hrms',
          action: 'pull_directory',
          status: 'success',
          target_type: 'employees',
          summary: summaryText || 'Employee Directory sync with HRMS complete',
          details: { employee_count: ctx.getEmployees().length }
        });
        if (summaryText) ctx.say(summaryText);
        ctx.invalidateWorkspaceIndexes();
        if (isDemoMode || !supabase) {
          renderEmployeesView(ctx);
        } else {
          ctx.bumpDataRevision?.();
          void ctx.syncWorkspaceSliceCache?.(['employees', 'meta']);
          renderEmployeesView(ctx);
        }
      }
    });
  });

  $('#post-hrms-employees')?.addEventListener('click', async () => {
    const btn = $('#post-hrms-employees');
    if (!btn) return;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Checking HRMS…';
    const currentEmployees = ctx.getEmployees();
    const currentApplicants = ctx.getApplicants();
    const currentProfile = ctx.getCurrentAdminProfile();
    try {
      const [mod, cfg, { openConfirmDialog }] = await Promise.all([
        ctx.loadHrmsSyncLogicModule(),
        ctx.loadHrmsConnectorConfig(),
        ctx.loadAdminModalsModule()
      ]);
      if (!mod.HRMS_RELAY_POST_ENABLED) {
        throw new Error('HRMS Cloud Relay posting is disabled pending GS bridge deployment.');
      }
      if (!mod.canUserPostToHrms(currentProfile, cfg)) {
        throw new Error('You do not have permission to post to HRMS.');
      }
      if (!mod.hasCompleteHrmsConnectorConfig(cfg)) {
        throw new Error('HRMS credentials are incomplete. Open System & Settings.');
      }
      const baseHref = new URL('../../../../', import.meta.url).href;
      const pullRes = await mod.callHrmsCloudRelayEndpoint({
        proxyPath: 'api/hrms/pull',
        action: 'pull',
        webAppUrl: cfg.webAppUrl,
        payload: {
          action: 'hrms_sync_pull',
          email: cfg.email,
          password: cfg.password
        },
        supabaseClient: supabase,
        supabaseUrl: SUPABASE_URL,
        supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
        isSupabaseConfigured: isConfigured,
        baseHref
      });
      const hrmsRows = Array.isArray(pullRes?.rows) ? pullRes.rows : [];
      const plan = mod.buildHrmsDirectoryPostItems(currentEmployees, hrmsRows, currentApplicants);
      if (!plan.items.length) {
        ctx.say('Employee Directory is already in sync with HRMS.');
        return;
      }
      const confirmed = await openConfirmDialog({
        title: 'Post Employee Directory to HRMS',
        message: `Send ${plan.items.length} changes (${plan.counts.updateCount} updated, ${plan.counts.addCount} added) to HRMS?`,
        confirmLabel: 'Post to HRMS',
        danger: false
      });
      if (!confirmed) return;

      btn.textContent = 'Sending to HRMS…';
      const postRes = await mod.callHrmsCloudRelayEndpoint({
        proxyPath: 'api/hrms/post',
        action: 'post',
        webAppUrl: cfg.webAppUrl,
        payload: {
          action: 'hrms_sync_post',
          email: cfg.email,
          password: cfg.password,
          submittedBy: currentProfile?.employeeNik || currentProfile?.username || 'ADMIN',
          items: plan.items
        },
        supabaseClient: supabase,
        supabaseUrl: SUPABASE_URL,
        supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
        isSupabaseConfigured: isConfigured,
        baseHref
      });
      const summaryMsg = `Post Employee Directory done: ${postRes?.updatedCount ?? plan.counts.updateCount} updated, ${postRes?.addedCount ?? plan.counts.addCount} added.`;
      ctx.logWorkspaceActivity({
        module: 'hrms',
        action: 'post_directory',
        status: 'success',
        target_type: 'employees',
        summary: summaryMsg
      });
      ctx.say(summaryMsg);
    } catch (err) {
      const errMsg = formatAppError(err, 'Failed to post Employee Directory to HRMS.');
      ctx.logWorkspaceActivity({
        module: 'hrms',
        action: 'post_directory',
        status: 'failed',
        target_type: 'employees',
        summary: 'Failed to post Employee Directory to HRMS',
        error_message: errMsg
      });
      ctx.say(errMsg);
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  });
}
