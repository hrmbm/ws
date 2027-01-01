// Complete 15-Module Tool Registry for HR&GA Workspace VPS MCP Gateway (1:1 Web App Parity)
// Reuses exact production data loaders, domain calculators, and official HTML/PDF/XLSX report renderers.
import {
  allocateOvertimeHoursAcrossSections
} from '../../assets/js/features/fleet/driver-logic.js';
import {
  classifyExpiringContract,
  buildContractHistoryMatrix,
  buildAgreementPayload
} from '../../assets/js/features/contracts/contract-logic.js';
import {
  buildAssistanceExportAoa
} from '../../assets/js/features/assistance/assistance-logic.js';
import {
  isEmployeeActive
} from '../../assets/js/app/workspace-logic.js';
import {
  computeDiff,
  stableStateHash,
  createPendingPreview,
  consumePendingPreview
} from './policy.mjs';
import {
  loadOpsSettings,
  loadDriverPayrollBundle,
  loadStaffMonthlyRecaps,
  loadStaffAttendancePeriodBundle,
  loadStaffMealReportBundle,
  loadPaEnrichedBundle,
  loadStationeryBundle,
  loadContractBundle,
  loadTrackingBundle
} from './loaders.mjs';
import {
  exportTabularReport,
  exportDriverPayrollOfficialReport,
  exportStaffMealOfficialReport,
  exportPaXlsxReport,
  exportPaPdfReport,
  exportTrackingXlsxReport,
  exportTrackingPdfReport,
  exportApplicantPdfReport,
  exportContractPdfFromTemplate,
  exportStationeryPrOfficialReport,
  exportAuditLogsCsvFile
} from './reports.mjs';

async function runTwoStepWrite({
  supabase,
  runtimePolicy,
  moduleKey,
  action,
  targetType,
  targetId,
  args,
  loadBefore,
  computeAfter,
  commitFn,
  summaryText
}) {
  const isCommit = Boolean(args.previewId) && args.dryRun === false;
  const beforeData = await loadBefore();
  const stateHash = stableStateHash(beforeData);
  const afterData = await computeAfter(beforeData);
  const diff = computeDiff(beforeData, afterData);

  if (!isCommit) {
    const { previewId, expiresAt } = await createPendingPreview({
      supabase,
      moduleKey,
      action,
      targetType,
      targetId,
      stateHash,
      payload: args,
      diff,
      tokenId: runtimePolicy?.tokenInfo?.id || null,
      ttlMinutes: runtimePolicy?.control?.preview_ttl_minutes || 15
    });
    return {
      mode: 'dry_run',
      auditStatus: 'dry_run',
      targetType,
      targetId,
      summary: `[DRY-RUN] ${summaryText}`,
      diff,
      data: { ok: true, dryRun: true, previewId, expiresAt, diff }
    };
  }

  const check = await consumePendingPreview({
    supabase,
    previewId: args.previewId,
    expectedModule: moduleKey,
    expectedAction: action,
    currentStateHash: stateHash
  });
  if (!check.ok) {
    return {
      mode: 'blocked',
      auditStatus: 'blocked',
      targetType,
      targetId,
      policyReason: check.reason,
      summary: `[DITOLAK] ${summaryText}`,
      data: { ok: false, blocked: true, reason: check.reason }
    };
  }

  const saved = await commitFn(afterData, beforeData);
  return {
    mode: 'commit',
    auditStatus: 'success',
    targetType,
    targetId,
    summary: summaryText,
    diff,
    data: { ok: true, committed: true, diff, result: saved }
  };
}

function requireSupabase(ctx) {
  if (!ctx.supabase) {
    throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di VPS.');
  }
  return ctx.supabase;
}

export function buildToolRegistry() {
  return [
    // 1. AUTH & USERS
    {
      name: 'auth_list_users',
      module: 'auth',
      action: 'list_users',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Daftar user admin aktif (tanpa password/PIN/hash).',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { data, error } = await sb
          .from('admin_users')
          .select('user_id,display_name,role,created_at')
          .order('display_name')
          .limit(Math.min(200, Math.max(1, Number(args.limit) || 100)));
        if (error) throw error;
        return { auditStatus: 'success', summary: `Membaca ${data.length} user admin`, data: { count: data.length, rows: data } };
      }
    },

    // 2. SETTINGS (Acuan Tunggal)
    {
      name: 'get_settings',
      module: 'settings',
      action: 'get_settings',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca seluruh pengaturan aktif workspace (driver, pembulatan lembur, absensi, cuti, PA, ATK). Wajib dipanggil sebelum menghitung.',
      inputSchema: { type: 'object', properties: { section: { type: 'string' } } },
      async handler(args, ctx) {
        const s = await loadOpsSettings(ctx.supabase);
        const section = String(args.section || '').trim();
        let result;
        if (!section) {
          result = s;
        } else if (Object.prototype.hasOwnProperty.call(s, section)) {
          result = { [section]: s[section] };
        } else {
          result = { found: false, requestedSection: section, availableSections: Object.keys(s) };
        }
        return { auditStatus: 'success', summary: `Membaca settings (${section || 'all'})`, data: result };
      }
    },

    // 3. EMPLOYEES
    {
      name: 'employees_list',
      module: 'employees',
      action: 'list_employees',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Cari dan filter direktori karyawan.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          department: { type: 'string' },
          status: { type: 'string' },
          limit: { type: 'number' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const statusArg = String(args.status || '').trim();
        const upperStatus = statusArg.toUpperCase();
        const isSemanticActive = upperStatus === 'ACTIVE' || upperStatus === 'AKTIF';
        const isSemanticInactive = upperStatus === 'INACTIVE' || upperStatus === 'NONAKTIF' || upperStatus === 'RESIGNED';
        let q = sb.from('employees')
          .select('id,employee_no,full_name,position,department,employment_status,contract_end_date,join_date,home_base,company_entity,phone')
          .order('full_name')
          .limit(Math.min(500, Math.max(1, Number(args.limit) || 100)));
        if (args.department) q = q.ilike('department', `%${String(args.department).trim()}%`);
        if (statusArg && !isSemanticActive && !isSemanticInactive) q = q.eq('employment_status', statusArg);
        const { data, error } = await q;
        if (error) throw error;
        const term = String(args.query || '').trim().toLowerCase();
        let rows = data || [];
        if (isSemanticActive) rows = rows.filter(r => isEmployeeActive(r));
        else if (isSemanticInactive) rows = rows.filter(r => !isEmployeeActive(r));
        if (term) {
          rows = rows.filter(r => `${r.employee_no} ${r.full_name} ${r.position} ${r.department}`.toLowerCase().includes(term));
        }
        return { auditStatus: 'success', summary: `Membaca ${rows.length} karyawan`, data: { count: rows.length, rows } };
      }
    },
    {
      name: 'employees_update_non_critical',
      module: 'employees',
      action: 'update_employee',
      riskTier: 'T2',
      accessKind: 'write',
      description: 'Update data kontak/catatan karyawan (dryRun dulu, lalu commit dengan previewId).',
      inputSchema: {
        type: 'object',
        required: ['employeeNo'],
        properties: {
          employeeNo: { type: 'string' },
          phone: { type: 'string' },
          notes: { type: 'string' },
          dryRun: { type: 'boolean' },
          previewId: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const nik = String(args.employeeNo || '').trim().toUpperCase();
        return runTwoStepWrite({
          supabase: sb,
          runtimePolicy: ctx.runtimePolicy,
          moduleKey: 'employees',
          action: 'update_employee',
          targetType: 'employees',
          targetId: nik,
          args,
          summaryText: `Update kontak/catatan karyawan ${nik}`,
          loadBefore: async () => {
            const { data, error } = await sb.from('employees').select('employee_no,phone,notes').eq('employee_no', nik).maybeSingle();
            if (error) throw error;
            if (!data) throw new Error(`Karyawan ${nik} tidak ditemukan.`);
            return data;
          },
          computeAfter: async before => ({
            ...before,
            ...(args.phone !== undefined ? { phone: String(args.phone).trim() } : {}),
            ...(args.notes !== undefined ? { notes: String(args.notes).trim() } : {})
          }),
          commitFn: async after => {
            const { data, error } = await sb
              .from('employees')
              .update({ phone: after.phone, notes: after.notes })
              .eq('employee_no', nik)
              .select('employee_no,phone,notes')
              .single();
            if (error) throw error;
            return data;
          }
        });
      }
    },

    // 4. RECRUITMENT (1:1 Tracking XLSX/PDF & Applicant PDF)
    {
      name: 'recruitment_list_applicants',
      module: 'recruitment',
      action: 'list_applicants',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Daftar kandidat rekrutmen berdasarkan posisi atau status tahap (stage).',
      inputSchema: {
        type: 'object',
        properties: {
          position: { type: 'string' },
          status: { type: 'string' },
          query: { type: 'string' },
          limit: { type: 'number' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        let q = sb.from('applicants')
          .select('id,full_name,nik,position,stage,created_at,updated_at')
          .order('created_at', { ascending: false })
          .limit(Math.min(300, Math.max(1, Number(args.limit) || 100)));
        if (args.position) q = q.ilike('position', `%${String(args.position).trim()}%`);
        if (args.status) q = q.eq('stage', String(args.status).trim());
        const { data, error } = await q;
        if (error) throw error;
        const term = String(args.query || '').trim().toLowerCase();
        const rows = term ? (data || []).filter(r => JSON.stringify(r).toLowerCase().includes(term)) : (data || []);
        return { auditStatus: 'success', summary: `Membaca ${rows.length} kandidat`, data: { count: rows.length, rows } };
      }
    },
    {
      name: 'recruitment_update_stage',
      module: 'recruitment',
      action: 'update_stage',
      riskTier: 'T2',
      accessKind: 'write',
      description: 'Ubah status tahap kandidat (dryRun dulu, lalu commit dengan previewId).',
      inputSchema: {
        type: 'object',
        required: ['applicantId', 'status'],
        properties: {
          applicantId: { type: 'string' },
          status: { type: 'string' },
          note: { type: 'string' },
          dryRun: { type: 'boolean' },
          previewId: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const id = String(args.applicantId || '').trim();
        const nextStage = String(args.status || '').trim();
        const noteSuffix = args.note ? ` (${String(args.note).trim()})` : '';
        return runTwoStepWrite({
          supabase: sb,
          runtimePolicy: ctx.runtimePolicy,
          moduleKey: 'recruitment',
          action: 'update_stage',
          targetType: 'applicants',
          targetId: id,
          args,
          summaryText: `Update stage kandidat ${id} -> ${nextStage}${noteSuffix}`,
          loadBefore: async () => {
            const { data, error } = await sb.from('applicants').select('id,stage').eq('id', id).maybeSingle();
            if (error) throw error;
            if (!data) throw new Error(`Kandidat ${id} tidak ditemukan.`);
            return data;
          },
          computeAfter: async before => ({
            ...before,
            stage: nextStage
          }),
          commitFn: async after => {
            const { data, error } = await sb
              .from('applicants')
              .update({ stage: after.stage, updated_at: new Date().toISOString() })
              .eq('id', id)
              .select('id,stage,updated_at')
              .single();
            if (error) throw error;
            return data;
          }
        });
      }
    },
    {
      name: 'recruitment_export_tracking',
      module: 'recruitment',
      action: 'export_tracking',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render laporan tracking rekrutmen resmi (XLSX Ringkas/Lengkap atau PDF) ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        properties: {
          templateFormat: { type: 'string', enum: ['lengkap', 'ringkas'] },
          format: { type: 'string', enum: ['xlsx', 'pdf'] },
          filterQuery: { type: 'string' },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          dateRangeLabel: { type: 'string' },
          payload: { type: 'object' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const payload = args.payload && typeof args.payload === 'object' && args.payload.summary
          ? args.payload
          : await loadTrackingBundle(sb, {
              filterQuery: args.filterQuery || '',
              startDate: args.startDate || '',
              endDate: args.endDate || '',
              dateRangeLabel: args.dateRangeLabel || ''
            });
        const saved = String(args.format || 'xlsx').toLowerCase() === 'pdf'
          ? await exportTrackingPdfReport({ payload })
          : await exportTrackingXlsxReport({ payload, templateFormat: args.templateFormat || 'lengkap' });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export ${args.format || 'xlsx'} tracking rekrutmen (${saved.fileName})`,
          data: saved
        };
      }
    },
    {
      name: 'recruitment_export_applicant_pdf',
      module: 'recruitment',
      action: 'export_applicant_pdf',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render PDF form lamaran kandidat ke folder laporan VPS (opsional pakai template aktif + HTML).',
      inputSchema: {
        type: 'object',
        required: ['applicantId'],
        properties: {
          applicantId: { type: 'string' },
          html: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        let html = String(args.html || '').trim();
        if (!html) {
          const sb = requireSupabase(ctx);
          const { data: app } = await sb.from('applicants').select('*').eq('id', String(args.applicantId)).maybeSingle();
          if (!app) throw new Error(`Kandidat ${args.applicantId} tidak ditemukan.`);
          const { data: tpl } = await sb.from('print_templates').select('html_content').eq('is_active', true).maybeSingle();
          if (!tpl?.html_content) {
            throw new Error('Template lamaran aktif tidak ditemukan di print_templates; kirim parameter html atau aktifkan template di web app.');
          }
          const appData = app.application_data && typeof app.application_data === 'object' ? app.application_data : {};
          html = String(tpl.html_content);
          const flat = { full_name: app.full_name || '', nik: app.nik || '', position: app.position || '', ...appData };
          for (const [k, v] of Object.entries(flat)) {
            if (typeof v === 'string' || typeof v === 'number') {
              html = html.replaceAll(`{{${k}}}`, String(v));
            }
          }
        }
        const saved = await exportApplicantPdfReport({ html, applicantId: args.applicantId });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export PDF lamaran kandidat ${args.applicantId}`,
          data: saved
        };
      }
    },

    // 5. PKWT & KONTRAK (1:1 buildPkwtPrintPackageHtml + overrides)
    {
      name: 'pkwt_list_expiring',
      module: 'pkwt',
      action: 'list_expiring',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Daftar kontrak karyawan yang segera jatuh tempo atau sudah berakhir.',
      inputSchema: { type: 'object', properties: { referenceDate: { type: 'string' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { data, error } = await sb
          .from('employees')
          .select('id,employee_no,full_name,department,employment_status,contract_start_date,contract_end_date')
          .not('contract_end_date', 'is', null);
        if (error) throw error;
        const ref = args.referenceDate ? new Date(`${args.referenceDate}T00:00:00Z`) : new Date();
        const rows = (data || [])
          .map(emp => ({ ...emp, expiring: classifyExpiringContract(emp, ref) }))
          .filter(r => r.expiring && r.expiring.bucket !== 'safe');
        return { auditStatus: 'success', summary: `Cek ${rows.length} kontrak jatuh tempo/perlu tindakan`, data: { count: rows.length, rows } };
      }
    },
    {
      name: 'pkwt_export_contract_pdf',
      module: 'pkwt',
      action: 'export_contract_pdf',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render PDF kontrak resmi (01-pkwt, 01-pkwt-harian-lepas, 02..05 PB) memakai override template & data karyawan aktif.',
      inputSchema: {
        type: 'object',
        required: ['templateFile'],
        properties: {
          templateFile: { type: 'string' },
          employeeNo: { type: 'string' },
          companyId: { type: 'string' },
          contractNo: { type: 'string' },
          period: { type: 'string' },
          replacements: { type: 'object' }
        }
      },
      async handler(args, ctx) {
        const sb = ctx.supabase;
        const { contractSettings, templateOverrides, employee, companyMaster } = sb
          ? await loadContractBundle(sb, { employeeNo: args.employeeNo || '', companyId: args.companyId || '' })
          : { contractSettings: {}, templateOverrides: {}, employee: null, companyMaster: null };
        const basePayload = buildAgreementPayload({
          ...contractSettings,
          includeNik: true,
          includeKtp: true,
          includeDepartment: true,
          ...(employee ? {
            employeeName: employee.full_name || '',
            employeeNik: employee.employee_no || '',
            employeeKtp: employee.ktp_nik || '',
            employeeDepartment: employee.department || '',
            employeePosition: employee.position || '',
            employeeAddress: employee.address || employee.ktp_address || ''
          } : {})
        }, companyMaster);
        const mergedReplacements = { ...basePayload, ...(args.replacements || {}) };
        const saved = await exportContractPdfFromTemplate({
          templateFile: args.templateFile,
          templateOverrides,
          companyMaster,
          contractNo: args.contractNo || employee?.employee_no || 'draft',
          period: args.period || '',
          replacements: mergedReplacements
        });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export PDF kontrak ${args.templateFile} (${args.contractNo || employee?.employee_no || 'draft'})`,
          data: saved
        };
      }
    },
    {
      name: 'pkwt_export_history_xlsx',
      module: 'pkwt',
      action: 'export_history_xlsx',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render XLSX matriks riwayat kontrak ke folder laporan VPS.',
      inputSchema: { type: 'object', properties: { period: { type: 'string' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { data: history } = await sb.from('contract_history').select('*').order('created_at', { ascending: false }).limit(1000);
        const matrix = buildContractHistoryMatrix({ history: history || [] });
        const rows = Array.isArray(matrix?.rows) ? matrix.rows : (history || []);
        const saved = await exportTabularReport({
          moduleKey: 'pkwt',
          reportKey: 'riwayat_kontrak',
          format: 'xlsx',
          title: 'Matriks Riwayat Kontrak',
          period: args.period || '',
          columns: [
            { key: 'employee_no', label: 'NIK', width: 14 },
            { key: 'full_name', label: 'Nama', width: 26 },
            { key: 'contract_type', label: 'Jenis', width: 18 },
            { key: 'contract_number', label: 'Nomor Surat', width: 24 },
            { key: 'start_date', label: 'Mulai', width: 14 },
            { key: 'end_date', label: 'Selesai', width: 14 },
            { key: 'status', label: 'Status', width: 14 }
          ],
          rows
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export XLSX riwayat kontrak`, data: saved };
      }
    },

    // 6. ATTENDANCE & CALENDAR
    {
      name: 'attendance_get_events',
      module: 'attendance',
      action: 'get_events',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca event absensi mentah berdasarkan rentang tanggal & NIK opsional.',
      inputSchema: {
        type: 'object',
        required: ['startDate', 'endDate'],
        properties: {
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          employeeNo: { type: 'string' },
          limit: { type: 'number' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        let q = sb.from('attendance_raw_events')
          .select('*')
          .gte('work_date', String(args.startDate))
          .lte('work_date', String(args.endDate))
          .order('work_date', { ascending: true })
          .limit(Math.min(1000, Math.max(1, Number(args.limit) || 500)));
        if (args.employeeNo) q = q.eq('employee_no', String(args.employeeNo).trim().toUpperCase());
        const { data, error } = await q;
        if (error) throw error;
        return { auditStatus: 'success', summary: `Membaca ${(data || []).length} log absensi`, data: { count: (data || []).length, rows: data || [] } };
      }
    },
    {
      name: 'attendance_get_calendar',
      module: 'attendance',
      action: 'get_calendar',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca kalender kerja, libur nasional, dan libur bersyarat (filter tahun atau startDate..endDate).',
      inputSchema: {
        type: 'object',
        properties: {
          year: { type: 'number' },
          startDate: { type: 'string' },
          endDate: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const startIso = /^\d{4}-\d{2}-\d{2}$/.test(String(args.startDate || '').trim())
          ? String(args.startDate).trim()
          : '';
        const endIso = /^\d{4}-\d{2}-\d{2}$/.test(String(args.endDate || '').trim())
          ? String(args.endDate).trim()
          : '';
        const yr = Number(args.year) || (startIso ? Number(startIso.slice(0, 4)) : new Date().getFullYear());
        const rangeFrom = startIso || `${yr}-01-01`;
        const rangeTo = endIso || `${yr}-12-31`;
        const [cal, cond] = await Promise.all([
          sb.from('attendance_calendar_days').select('*').gte('cal_date', rangeFrom).lte('cal_date', rangeTo).order('cal_date', { ascending: true }),
          sb.from('staff_conditional_holidays').select('*')
        ]);
        if (cal.error) throw cal.error;
        return {
          auditStatus: 'success',
          summary: `Membaca kalender kerja ${rangeFrom}..${rangeTo}`,
          data: { year: yr, startDate: rangeFrom, endDate: rangeTo, calendarDays: cal.data || [], conditionalHolidays: cond.data || [] }
        };
      }
    },

    // 7. ANNUAL LEAVE
    {
      name: 'leave_list_balances',
      module: 'leave',
      action: 'list_balances',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca saldo cuti tahunan karyawan.',
      inputSchema: { type: 'object', properties: { employeeNo: { type: 'string' }, year: { type: 'number' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        let q = sb.from('employee_leave_balances').select('*').limit(500);
        if (args.employeeNo) q = q.eq('employee_no', String(args.employeeNo).trim().toUpperCase());
        if (args.year) q = q.ilike('period_label', `%${Number(args.year)}%`);
        const { data, error } = await q;
        if (error) throw error;
        return { auditStatus: 'success', summary: `Membaca ${(data || []).length} saldo cuti`, data: { count: (data || []).length, rows: data || [] } };
      }
    },

    // 8. STAFF & REPORTS (1:1 Monthly Recap + Official Staff Meal PDF!)
    {
      name: 'staff_export_monthly_recap',
      module: 'staff',
      action: 'export_monthly_recap',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export rekap absensi bulanan staf (PDF/XLSX format resmi web app, dengan fallback portal_settings).',
      inputSchema: {
        type: 'object',
        required: ['periodKey'],
        properties: {
          periodKey: { type: 'string' },
          format: { type: 'string', enum: ['pdf', 'xlsx'] }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const match = String(args.periodKey || '').trim().match(/^(\d{4})-(\d{1,2})$/);
        if (!match) throw new Error('Format periodKey harus YYYY-MM (contoh: 2026-12).');
        const numYear = Number(match[1]);
        const numMonth = Number(match[2]);
        if (numMonth < 1 || numMonth > 12) throw new Error('Bulan pada periodKey harus antara 01 sampai 12.');
        const normPeriod = `${numYear}-${String(numMonth).padStart(2, '0')}`;
        const [{ rows, source }, settings] = await Promise.all([
          loadStaffMonthlyRecaps(sb, { year: numYear, month: numMonth }),
          loadOpsSettings(sb)
        ]);
        const stfSig = settings?.driver?.signatories?.staffReport || settings?.driver?.signatories?.summary || null;
        const saved = await exportTabularReport({
          moduleKey: 'staff',
          reportKey: 'rekap_absensi_staf',
          format: args.format || 'pdf',
          title: `REKAP ABSENSI BULANAN STAFF`,
          subtitle: `Sumber data: ${source}`,
          period: normPeriod,
          signatories: stfSig,
          locationLabel: settings?.driver?.reportLocationLabel || 'PASURUAN',
          landscape: true,
          columns: [
            { key: 'employee_no', label: 'NIK', width: 58 },
            { key: 'employee_name', label: 'NAMA', width: 130 },
            { key: 'department', label: 'DEPT', width: 82 },
            { key: 'h_days', label: 'H', align: 'center', format: 'num', width: 28 },
            { key: 's_days', label: 'S', align: 'center', format: 'num', width: 28 },
            { key: 'i_days', label: 'I', align: 'center', format: 'num', width: 28 },
            { key: 'a_days', label: 'A', align: 'center', format: 'num', width: 28 },
            { key: 't_days', label: 'T', align: 'center', format: 'num', width: 28 },
            { key: 'ct_days', label: 'CT', align: 'center', format: 'num', width: 28 },
            { key: 'pa_days', label: 'PA', align: 'center', format: 'num', width: 28 },
            { key: 'pc_days', label: 'PC', align: 'center', format: 'num', width: 28 },
            { key: 'l_days', label: 'L', align: 'center', format: 'num', width: 28 },
            { key: 'ds_days', label: 'DS', align: 'center', format: 'num', width: 28 },
            { key: 'pg_days', label: 'PG', align: 'center', format: 'num', width: 28 },
            { key: 'ci_days', label: 'CI', align: 'center', format: 'num', width: 28 },
            { key: 'keterangan', label: 'KET', width: 90 }
          ],
          rows
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'pdf'} rekap staf ${normPeriod} (${rows.length} baris, ${source})`, data: saved };
      }
    },
    {
      name: 'staff_export_meal_report',
      module: 'staff',
      action: 'export_meal_report',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export Report Uang Makan & Ekstra Meal Staff resmi 1:1 (PDF buildStaffMealGlobalPrintSheetHtml atau XLSX).',
      inputSchema: {
        type: 'object',
        required: ['anchorDateIso'],
        properties: {
          anchorDateIso: { type: 'string' },
          endDateIso: { type: 'string' },
          entityFilter: { type: 'string' },
          format: { type: 'string', enum: ['pdf', 'xlsx'] }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const entityFilter = String(args.entityFilter || 'ALL').trim().toUpperCase() || 'ALL';
        const { mealRep, groupedMeal, settings } = await loadStaffMealReportBundle(sb, {
          anchorDateIso: String(args.anchorDateIso),
          endDateIso: String(args.endDateIso || ''),
          entityFilter
        });
        const saved = await exportStaffMealOfficialReport({
          mealRep,
          groupedMeal,
          settings,
          entityFilter,
          format: args.format || 'pdf'
        });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export ${args.format || 'pdf'} uang makan staf (${mealRep?.window?.label || args.anchorDateIso})`,
          data: saved
        };
      }
    },
    {
      name: 'staff_get_period_summary',
      module: 'staff',
      action: 'get_period_summary',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Hitung ringkasan absensi & kompensasi staf periode berjalan dengan rumus 1:1 web app.',
      inputSchema: {
        type: 'object',
        required: ['periodKey'],
        properties: {
          periodKey: { type: 'string' },
          entityFilter: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { computed, window } = await loadStaffAttendancePeriodBundle(sb, {
          periodKey: String(args.periodKey),
          entityFilter: String(args.entityFilter || 'ALL')
        });
        const summaryRows = Array.isArray(computed?.summaries)
          ? computed.summaries
          : (Array.isArray(computed?.summaryRows) ? computed.summaryRows : []);
        return {
          auditStatus: 'success',
          summary: `Ringkasan absensi staf ${args.periodKey} (${summaryRows.length} karyawan)`,
          data: { window, employeeCount: summaryRows.length, summaryRows }
        };
      }
    },

    // 9. DRIVER & PAYROLL (1:1 Data Loaders + Official driver-reports.js Templates!)
    {
      name: 'driver_calculate_payroll',
      module: 'driver',
      action: 'calculate_payroll',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Hitung payroll driver 1:1 web app (memuat staffReviews, adjustments, checksheetOverrides bulanan, dan getEligibleDrivers).',
      inputSchema: {
        type: 'object',
        required: ['monthKey', 'halfPeriod'],
        properties: {
          monthKey: { type: 'string' },
          halfPeriod: { type: 'string', enum: ['P1', 'P2', 'CUSTOM'] },
          customStartDate: { type: 'string' },
          customEndDate: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { payroll, settings } = await loadDriverPayrollBundle(sb, {
          monthKey: args.monthKey,
          halfPeriod: args.halfPeriod,
          customStartDate: args.customStartDate || '',
          customEndDate: args.customEndDate || '',
          reportKey: 'driverSalary'
        });
        return {
          auditStatus: 'success',
          summary: `Hitung payroll driver 1:1 ${args.monthKey} ${args.halfPeriod} (${payroll.summaryRows.length} driver)`,
          data: {
            periodWindow: payroll.window,
            overtimeAllocationRule: {
              stepHours: settings.driver.overtimeDeptRoundStepHours,
              mode: settings.driver.overtimeDeptRoundingMode,
              conserveTotal: settings.driver.overtimeDeptConserveTotal
            },
            summaryRows: payroll.summaryRows,
            summaryTotals: payroll.summaryTotals,
            deptTotals: payroll.deptTotals
          }
        };
      }
    },
    {
      name: 'driver_simulate_overtime_split',
      module: 'driver',
      action: 'simulate_overtime_split',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Simulasikan pembagian jam lembur lintas departemen sesuai kelipatan & metode pembulatan Settings aktif.',
      inputSchema: {
        type: 'object',
        required: ['totalOtHours', 'weights'],
        properties: {
          totalOtHours: { type: 'number' },
          weights: {
            type: 'array',
            items: {
              type: 'object',
              required: ['section', 'weight'],
              properties: { section: { type: 'string' }, weight: { type: 'number' } }
            }
          }
        }
      },
      async handler(args, ctx) {
        const settings = await loadOpsSettings(ctx.supabase);
        const allocation = allocateOvertimeHoursAcrossSections(args.totalOtHours, args.weights, settings);
        const totalAllocated = Math.round(Object.values(allocation).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100;
        return {
          auditStatus: 'success',
          summary: `Simulasi split OT ${args.totalOtHours}j -> total ${totalAllocated}j`,
          data: {
            stepHours: settings.driver.overtimeDeptRoundStepHours,
            mode: settings.driver.overtimeDeptRoundingMode,
            conserveTotal: settings.driver.overtimeDeptConserveTotal,
            allocation,
            totalAllocated
          }
        };
      }
    },
    {
      name: 'driver_export_payroll_report',
      module: 'driver',
      action: 'export_payroll_report',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render PDF/XLSX resmi 1:1 Driver Cost Summary, per departemen (Support/Indoor/Outdoor/Radin), Time Checksheet, atau Paket Lengkap.',
      inputSchema: {
        type: 'object',
        required: ['monthKey', 'halfPeriod', 'reportType'],
        properties: {
          monthKey: { type: 'string' },
          halfPeriod: { type: 'string', enum: ['P1', 'P2', 'CUSTOM'] },
          customStartDate: { type: 'string' },
          customEndDate: { type: 'string' },
          reportType: { type: 'string', enum: ['summary', 'dept', 'checksheet', 'package'] },
          sectionName: { type: 'string' },
          format: { type: 'string', enum: ['pdf', 'xlsx'] },
          employeeNo: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const reportKey = args.reportType === 'checksheet' ? 'driverChecksheet' : 'driverSalary';
        const { payroll, settings } = await loadDriverPayrollBundle(sb, {
          monthKey: args.monthKey,
          halfPeriod: args.halfPeriod,
          customStartDate: args.customStartDate || '',
          customEndDate: args.customEndDate || '',
          reportKey
        });
        const saved = await exportDriverPayrollOfficialReport({
          payroll,
          settings,
          reportType: args.reportType,
          sectionName: args.sectionName || '',
          format: args.format || 'pdf',
          employeeNo: args.employeeNo || ''
        });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export ${args.format || 'pdf'} driver 1:1 (${args.reportType}) ${payroll.window.periodKey}`,
          data: saved
        };
      }
    },

    // 10. EMPLOYEE ASSISTANCE
    {
      name: 'assistance_export_xlsx',
      module: 'assistance',
      action: 'export_xlsx',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export XLSX/PDF rekap Employee Assistance & pembinaan (filter periode opsional).',
      inputSchema: {
        type: 'object',
        properties: {
          period: { type: 'string' },
          format: { type: 'string', enum: ['xlsx', 'pdf'] }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { data, error } = await sb.from('employee_assistance_records').select('*').order('created_at', { ascending: false }).limit(500);
        if (error) throw error;
        const rows = args.period
          ? (data || []).filter(r => String(r.incident_date || r.created_at || '').startsWith(String(args.period)))
          : (data || []);
        const fmt = String(args.format || 'xlsx').toLowerCase() === 'pdf' ? 'pdf' : 'xlsx';
        const saved = fmt === 'pdf'
          ? await exportTabularReport({
              moduleKey: 'assistance',
              reportKey: 'employee_assistance',
              format: 'pdf',
              title: 'REKAP PEMBINAAN & EMPLOYEE ASSISTANCE',
              period: args.period || '',
              landscape: true,
              columns: [
                { key: 'employee_no', label: 'NIK', width: 65 },
                { key: 'employee_name', label: 'NAMA', width: 130 },
                { key: 'department', label: 'DEPT', width: 90 },
                { key: 'follow_up_type', label: 'JENIS', width: 95 },
                { key: 'incident_date', label: 'TANGGAL', width: 70 },
                { key: 'status', label: 'STATUS', width: 70 },
                { key: 'notes', label: 'CATATAN', width: 160 }
              ],
              rows
            })
          : await exportTabularReport({
              moduleKey: 'assistance',
              reportKey: 'employee_assistance',
              format: 'xlsx',
              title: 'Rekap Pembinaan & Employee Assistance',
              period: args.period || '',
              sheets: [{ name: 'Assistance', aoa: buildAssistanceExportAoa(rows) }]
            });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${fmt.toUpperCase()} Employee Assistance (${rows.length} baris)`, data: saved };
      }
    },

    // 11. PERFORMANCE APPRAISAL (1:1 buildMasterPaSheetHtml Legal Landscape & Enriched XLSX!)
    {
      name: 'pa_export_xlsx',
      module: 'pa',
      action: 'export_xlsx',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render Excel Performance Appraisal tahunan 1:1 (lengkap dengan absensi 1 tahun & mapping penilai).',
      inputSchema: {
        type: 'object',
        required: ['year'],
        properties: { year: { type: 'number' }, employeeNo: { type: 'string' } }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const yr = Number(args.year) || new Date().getFullYear();
        const { records } = await loadPaEnrichedBundle(sb, {
          year: yr,
          employeeNo: args.employeeNo || '',
          includeEmpty: args.includeEmpty !== false
        });
        const saved = await exportPaXlsxReport({ records, year: yr });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export XLSX PA 1:1 ${yr} (${records.length} record)`, data: saved };
      }
    },
    {
      name: 'pa_export_pdf',
      module: 'pa',
      action: 'export_pdf',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render PDF lembar Performance Appraisal resmi Legal Landscape 1:1 langsung dari data Supabase (html opsional).',
      inputSchema: {
        type: 'object',
        properties: {
          year: { type: 'number' },
          employeeNo: { type: 'string' },
          includeEmpty: { type: 'boolean' },
          html: { type: 'string' },
          fileTag: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const yr = Number(args.year) || new Date().getFullYear();
        let records = [];
        let paSettings = null;
        if (!args.html) {
          const sb = requireSupabase(ctx);
          const bundle = await loadPaEnrichedBundle(sb, {
            year: yr,
            employeeNo: args.employeeNo || '',
            includeEmpty: args.includeEmpty !== false
          });
          records = bundle.records;
          paSettings = bundle.settings?.pa || null;
        }
        const saved = await exportPaPdfReport({
          records,
          paSettings,
          html: String(args.html || ''),
          fileTag: args.fileTag || (args.employeeNo ? `pa_${args.employeeNo}` : 'pa_rekap'),
          year: yr
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export PDF PA 1:1 ${yr} (${records.length || 1} lembar)`, data: saved };
      }
    },

    // 12. STATIONERY / ATK (1:1 buildStationeryReports ledger + PR PDF/XLSX!)
    {
      name: 'stationery_get_stock_summary',
      module: 'stationery',
      action: 'get_stock_summary',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca stok ATK terkini, mutasi per SLOC kanonik, dan saran rencana beli (1:1 web app).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          monthKey: { type: 'string' },
          purchasePeriod: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { items, report, reqRows, periodWindow } = await loadStationeryBundle(sb, {
          monthKey: args.monthKey || '',
          purchasePeriod: args.purchasePeriod || '1w'
        });
        const term = String(args.query || '').trim().toLowerCase();
        const stockRows = term ? items.filter(i => `${i.item_code || ''} ${i.item_name || ''}`.toLowerCase().includes(term)) : items;
        return {
          auditStatus: 'success',
          summary: `Membaca ${stockRows.length} item ATK & laporan pergerakan`,
          data: {
            itemCount: stockRows.length,
            periodWindow,
            items: stockRows.slice(0, 150),
            summary: report,
            prSuggestionCount: (reqRows || []).length
          }
        };
      }
    },
    {
      name: 'stationery_export_report',
      module: 'stationery',
      action: 'export_report',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export resmi ATK: stock, movements, purchase_plan, snapshot, atau pr (Purchase Requisition PDF/XLSX 1:1 web app).',
      inputSchema: {
        type: 'object',
        properties: {
          reportType: { type: 'string', enum: ['stock', 'movements', 'purchase_plan', 'snapshot', 'pr'] },
          format: { type: 'string', enum: ['xlsx', 'pdf'] },
          period: { type: 'string' },
          purchasePeriod: { type: 'string' },
          draftCode: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const rType = String(args.reportType || 'stock').toLowerCase();
        const bundle = await loadStationeryBundle(sb, {
          monthKey: args.period || '',
          purchasePeriod: args.purchasePeriod || '1w',
          draftCode: args.draftCode || ''
        });
        if (rType === 'pr') {
          const saved = await exportStationeryPrOfficialReport({
            draft: bundle.draft,
            reqRows: bundle.reqRows,
            periodWindow: bundle.periodWindow,
            stationerySettings: bundle.settings.stationery,
            format: args.format || 'pdf'
          });
          return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'pdf'} PR ATK resmi (${bundle.draft?.draftCode || bundle.draft?.code || 'DRAFT'})`, data: saved };
        }
        if (rType === 'purchase_plan') {
          const saved = await exportTabularReport({
            moduleKey: 'stationery',
            reportKey: 'atk_purchase_plan',
            format: args.format || 'xlsx',
            title: 'RENCANA PEMBELIAN ATK',
            period: args.period || '',
            landscape: true,
            columns: [
              { key: 'item_code', label: 'Kode', width: 16 },
              { key: 'item_name', label: 'Nama Barang', width: 34 },
              { key: 'currentStock', label: 'Stok', align: 'right', format: 'num', width: 12 },
              { key: 'periodRequirement', label: 'Kebutuhan', align: 'right', format: 'num', width: 14 },
              { key: 'minStock', label: 'Min Stok', align: 'right', format: 'num', width: 12 },
              { key: 'suggestedPurchaseQty', label: 'Saran Beli', align: 'right', format: 'num', width: 14 },
              { key: 'purchaseUnit', label: 'Satuan Beli', width: 14 },
              { key: 'frequency', label: 'Frekuensi', width: 18 }
            ],
            rows: bundle.reqRows || []
          });
          return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'xlsx'} rencana pembelian ATK`, data: saved };
        }
        if (rType === 'snapshot') {
          const saved = await exportTabularReport({
            moduleKey: 'stationery',
            reportKey: 'atk_stock_periodik',
            format: args.format || 'xlsx',
            title: 'STOCK PERIODIK ATK',
            period: args.period || '',
            landscape: true,
            columns: [
              { key: 'no', label: 'No', align: 'center', format: 'num', width: 8 },
              { key: 'item_code', label: 'Kode', width: 16 },
              { key: 'item_name', label: 'Nama Barang', width: 34 },
              { key: 'openingStock', label: 'Saldo Awal', align: 'right', format: 'num', width: 14 },
              { key: 'inQty', label: 'Masuk', align: 'right', format: 'num', width: 12 },
              { key: 'outQty', label: 'Keluar', align: 'right', format: 'num', width: 12 },
              { key: 'closingStock', label: 'Saldo Akhir', align: 'right', format: 'num', width: 14 },
              { key: 'unit', label: 'Satuan', width: 12 },
              { key: 'frequency', label: 'Frekuensi', width: 18 }
            ],
            rows: bundle.enrichedPeriodik || []
          });
          return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'xlsx'} stock periodik ATK`, data: saved };
        }
        const isMov = rType === 'movements';
        const rows = isMov ? bundle.ledger.slice(0, 1000) : bundle.items;
        const saved = await exportTabularReport({
          moduleKey: 'stationery',
          reportKey: isMov ? 'atk_mutasi' : 'atk_stok',
          format: args.format || 'xlsx',
          title: isMov ? 'LEDGER MUTASI STATIONERY ATK' : 'DAFTAR STOK STATIONERY ATK',
          period: args.period || '',
          landscape: true,
          columns: isMov
            ? [
                { key: 'tx_date', label: 'Tanggal', width: 70 },
                { key: 'item_code', label: 'Kode', width: 65 },
                { key: 'item_name', label: 'Nama Barang', width: 150 },
                { key: 'tx_type', label: 'Tipe', width: 55 },
                { key: 'qty', label: 'Qty', align: 'right', format: 'num', width: 50 },
                { key: 'department', label: 'Departemen', width: 110 }
              ]
            : [
                { key: 'item_code', label: 'Kode', width: 65 },
                { key: 'item_name', label: 'Nama Barang', width: 180 },
                { key: 'unit', label: 'Satuan', width: 55 },
                { key: 'current_stock', label: 'Stok', align: 'right', format: 'num', width: 55 },
                { key: 'min_stock', label: 'Min Stok', align: 'right', format: 'num', width: 55 },
                { key: 'purchase_unit_price', label: 'Harga', align: 'right', format: 'rp', width: 95 }
              ],
          rows
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'xlsx'} ${isMov ? 'mutasi' : 'stok'} ATK`, data: saved };
      }
    },

    // 13. AUDIT LOG & AGENT CONTROL (Read + Export only)
    {
      name: 'agent_list_audit_logs',
      module: 'agent',
      action: 'list_audit_logs',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca Audit Log Terpadu (Web Manusia + Hermes Agent VPS).',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number' },
          module: { type: 'string' },
          status: { type: 'string' },
          actorType: { type: 'string', enum: ['all', 'human', 'agent'] },
          query: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        let q = sb.from('workspace_activity_logs')
          .select('id,created_at,actor_type,source,actor_name,actor_nik,module,risk_tier,action,status,target_type,target_id,duration_ms,summary,policy_reason,error_message')
          .order('created_at', { ascending: false })
          .limit(Math.min(200, Math.max(1, Number(args.limit) || 50)));
        if (args.module && args.module !== 'all') q = q.eq('module', String(args.module));
        if (args.status && args.status !== 'all') q = q.eq('status', String(args.status));
        if (args.actorType && args.actorType !== 'all') q = q.eq('actor_type', String(args.actorType));
        const { data, error } = await q;
        if (error) throw error;
        return { auditStatus: 'success', summary: `Membaca ${(data || []).length} audit log`, data: { count: (data || []).length, rows: data || [] } };
      }
    },
    {
      name: 'agent_export_audit_csv',
      module: 'agent',
      action: 'export_audit_csv',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export Audit Log Terpadu ke file CSV di folder laporan VPS.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { data, error } = await sb.from('workspace_activity_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(Math.min(2000, Math.max(1, Number(args.limit) || 500)));
        if (error) throw error;
        const saved = await exportAuditLogsCsvFile({ rows: data || [] });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export CSV audit log (${(data || []).length} baris)`, data: saved };
      }
    },

    // 14. IMPORT (Dry-run validator)
    {
      name: 'import_validate_rows',
      module: 'import',
      action: 'validate_rows',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Validasi awal baris data import sebelum diproses admin.',
      inputSchema: {
        type: 'object',
        required: ['target', 'rows'],
        properties: {
          target: { type: 'string' },
          rows: { type: 'array', items: { type: 'object' } }
        }
      },
      async handler(args) {
        const rows = Array.isArray(args.rows) ? args.rows : [];
        const emptyCount = rows.filter(r => !r || Object.keys(r).length === 0).length;
        return {
          auditStatus: 'success',
          summary: `Validasi import ${args.target}: ${rows.length} baris (${emptyCount} kosong)`,
          data: { target: args.target, totalRows: rows.length, emptyRows: emptyCount, sampleKeys: rows[0] ? Object.keys(rows[0]) : [] }
        };
      }
    },

    // 15. EXPLICIT T3 BLOCKED GUARDS
    {
      name: 'hrms_post_blocked',
      module: 'hrms',
      action: 'post_directory',
      riskTier: 'T3',
      accessKind: 'write',
      description: 'Diblokir permanen: seluruh push/post ke HRMS eksternal hanya boleh dilakukan admin via web.',
      inputSchema: { type: 'object', properties: {} },
      async handler() {
        throw new Error('Diblokir kebijakan Tier 3.');
      }
    },
    {
      name: 'settings_write_blocked',
      module: 'settings',
      action: 'update_settings',
      riskTier: 'T3',
      accessKind: 'write',
      description: 'Diblokir permanen: perubahan tarif/BPJS/aturan sistem hanya boleh dilakukan admin via web.',
      inputSchema: { type: 'object', properties: {} },
      async handler() {
        throw new Error('Diblokir kebijakan Tier 3.');
      }
    }
  ];
}
