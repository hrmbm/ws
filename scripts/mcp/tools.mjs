// Complete 15-Module Tool Registry for HR&GA Workspace VPS MCP Gateway
// Reuses pure domain logic modules directly so calculations stay 100% identical to the web app.
import {
  DEFAULT_OPS_SETTINGS,
  normalizeOpsSettings
} from '../../assets/js/features/attendance/ops-settings-logic.js';
import {
  calculateDriverPayrollPeriod,
  applyDriverChecksheetOverrides,
  allocateOvertimeHoursAcrossSections
} from '../../assets/js/features/fleet/driver-logic.js';
import {
  classifyExpiringContract,
  buildContractHistoryMatrix
} from '../../assets/js/features/contracts/contract-logic.js';
import {
  buildStationeryReports,
  resolveCanonicalSloc
} from '../../assets/js/features/stationery/stationery-logic.js';
import {
  buildAssistanceExportAoa
} from '../../assets/js/features/assistance/assistance-logic.js';
import {
  computeDiff,
  stableStateHash,
  createPendingPreview,
  consumePendingPreview
} from './policy.mjs';
import {
  exportTabularReport,
  exportPaXlsxReport,
  exportPaPdfReport,
  exportTrackingXlsxReport,
  exportApplicantPdfReport,
  exportContractPdfFromTemplate,
  exportDriverChecksheetPdf,
  exportAuditLogsCsvFile
} from './reports.mjs';

async function loadWorkspaceSettings(supabase) {
  if (!supabase) return normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
  try {
    const { data, error } = await supabase
      .from('portal_settings')
      .select('value')
      .eq('key', 'hrga_ops_settings_v1')
      .maybeSingle();
    if (!error) {
      const raw = data?.value;
      if (raw && typeof raw === 'object') return normalizeOpsSettings(raw);
      if (typeof raw === 'string') return normalizeOpsSettings(JSON.parse(raw));
    }
  } catch {}
  return normalizeOpsSettings(DEFAULT_OPS_SETTINGS);
}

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
        const s = await loadWorkspaceSettings(ctx.supabase);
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
        let q = sb.from('employees')
          .select('id,employee_no,full_name,position,department,employment_status,contract_end_date,join_date,home_base,company_entity,phone')
          .order('full_name')
          .limit(Math.min(500, Math.max(1, Number(args.limit) || 100)));
        if (args.department) q = q.ilike('department', `%${String(args.department).trim()}%`);
        if (args.status) q = q.eq('employment_status', String(args.status).trim());
        const { data, error } = await q;
        if (error) throw error;
        const term = String(args.query || '').trim().toLowerCase();
        const rows = term
          ? (data || []).filter(r => `${r.employee_no} ${r.full_name} ${r.position} ${r.department}`.toLowerCase().includes(term))
          : (data || []);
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

    // 4. RECRUITMENT
    {
      name: 'recruitment_list_applicants',
      module: 'recruitment',
      action: 'list_applicants',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Daftar kandidat rekrutmen berdasarkan posisi atau status tahap.',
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
      description: 'Render Excel tracking rekrutmen (lengkap/ringkas) ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        properties: {
          templateFormat: { type: 'string', enum: ['lengkap', 'ringkas'] },
          payload: { type: 'object' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        let payload = args.payload && typeof args.payload === 'object' ? args.payload : null;
        if (!payload) {
          const { data } = await sb.from('applicants').select('*').order('created_at', { ascending: false }).limit(500);
          payload = { applicants: data || [] };
        }
        const saved = await exportTrackingXlsxReport({ payload, templateFormat: args.templateFormat || 'lengkap' });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export XLSX tracking rekrutmen (${saved.fileName})`,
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
      description: 'Render PDF form lamaran kandidat ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        required: ['applicantId', 'html'],
        properties: {
          applicantId: { type: 'string' },
          html: { type: 'string' }
        }
      },
      async handler(args) {
        const saved = await exportApplicantPdfReport({ html: String(args.html || ''), applicantId: args.applicantId });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export PDF lamaran kandidat ${args.applicantId}`,
          data: saved
        };
      }
    },

    // 5. PKWT & KONTRAK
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
      description: 'Render PDF kontrak (01-pkwt, 01-pkwt-harian-lepas, 02..05 PB) ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        required: ['templateFile'],
        properties: {
          templateFile: { type: 'string' },
          contractNo: { type: 'string' },
          period: { type: 'string' },
          replacements: { type: 'object' }
        }
      },
      async handler(args) {
        const saved = await exportContractPdfFromTemplate({
          templateFile: args.templateFile,
          contractNo: args.contractNo || 'draft',
          period: args.period || '',
          replacements: args.replacements || {}
        });
        return {
          auditStatus: 'success',
          targetType: 'report',
          targetId: saved.fileName,
          summary: `Export PDF kontrak ${args.templateFile} (${args.contractNo || 'draft'})`,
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
      description: 'Baca kalender kerja, libur nasional, dan libur bersyarat.',
      inputSchema: { type: 'object', properties: { year: { type: 'number' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const yr = Number(args.year) || new Date().getFullYear();
        const [cal, cond] = await Promise.all([
          sb.from('attendance_calendar_days').select('*').gte('cal_date', `${yr}-01-01`).lte('cal_date', `${yr}-12-31`),
          sb.from('staff_conditional_holidays').select('*')
        ]);
        if (cal.error) throw cal.error;
        return {
          auditStatus: 'success',
          summary: `Membaca kalender kerja ${yr}`,
          data: { calendarDays: cal.data || [], conditionalHolidays: cond.data || [] }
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

    // 8. STAFF & REPORTS
    {
      name: 'staff_export_monthly_recap',
      module: 'staff',
      action: 'export_monthly_recap',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export rekap absensi bulanan staf (PDF atau XLSX) ke folder laporan VPS.',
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
        if (!match) {
          throw new Error('Format periodKey harus YYYY-MM (contoh: 2026-12).');
        }
        const numYear = Number(match[1]);
        const numMonth = Number(match[2]);
        if (numMonth < 1 || numMonth > 12) {
          throw new Error('Bulan pada periodKey harus antara 01 sampai 12.');
        }
        const normPeriod = `${numYear}-${String(numMonth).padStart(2, '0')}`;
        const { data, error } = await sb
          .from('staff_attendance_monthly_recaps')
          .select('*')
          .eq('year', numYear)
          .eq('month', numMonth)
          .order('norm_nik', { ascending: true });
        if (error) throw error;
        const rows = data || [];
        const saved = await exportTabularReport({
          moduleKey: 'staff',
          reportKey: 'rekap_absensi_staf',
          format: args.format || 'xlsx',
          title: `Rekap Absensi Staf — ${normPeriod}`,
          period: normPeriod,
          columns: [
            { key: 'employee_no', label: 'NIK', width: 13 },
            { key: 'employee_name', label: 'Nama', width: 24 },
            { key: 'department', label: 'Departemen', width: 18 },
            { key: 'h_days', label: 'H', align: 'right', format: 'num', width: 6 },
            { key: 's_days', label: 'S', align: 'right', format: 'num', width: 6 },
            { key: 'i_days', label: 'I', align: 'right', format: 'num', width: 6 },
            { key: 'a_days', label: 'A', align: 'right', format: 'num', width: 6 },
            { key: 't_days', label: 'T', align: 'right', format: 'num', width: 6 },
            { key: 'ct_days', label: 'CT', align: 'right', format: 'num', width: 6 },
            { key: 'pa_days', label: 'PA', align: 'right', format: 'num', width: 6 },
            { key: 'pc_days', label: 'PC', align: 'right', format: 'num', width: 6 },
            { key: 'l_days', label: 'L', align: 'right', format: 'num', width: 6 },
            { key: 'ds_days', label: 'DS', align: 'right', format: 'num', width: 6 },
            { key: 'pg_days', label: 'PG', align: 'right', format: 'num', width: 6 },
            { key: 'ci_days', label: 'CI', align: 'right', format: 'num', width: 6 },
            { key: 'keterangan', label: 'Keterangan', width: 20 }
          ],
          rows
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'xlsx'} rekap staf ${normPeriod} (${rows.length} baris)`, data: saved };
      }
    },

    // 9. DRIVER & PAYROLL (uses exact app logic + 0.5h exact conservation!)
    {
      name: 'driver_calculate_payroll',
      module: 'driver',
      action: 'calculate_payroll',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Hitung simulasi payroll driver (P1/P2/custom) dengan aturan Settings aktif & pembulatan lembur kelipatan eksak.',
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
        const settings = await loadWorkspaceSettings(sb);
        const [empRes, schRes, evRes, recRes, calRes] = await Promise.all([
          sb.from('employees').select('*'),
          sb.from('driver_daily_schedules').select('*'),
          sb.from('attendance_raw_events').select('*'),
          sb.from('driver_attendance_reconciliations').select('*'),
          sb.from('attendance_calendar_days').select('*')
        ]);
        const keyword = String(settings.driver.requiredPositionKeyword || 'SOPIR').toUpperCase();
        const excluded = new Set((settings.driver.excludedDriverNames || []).map(s => String(s).toUpperCase()));
        const drivers = (empRes.data || []).filter(e =>
          String(e.position || e.position_name || '').toUpperCase().includes(keyword) &&
          !excluded.has(String(e.full_name || '').toUpperCase())
        );
        const result = calculateDriverPayrollPeriod({
          monthKey: args.monthKey,
          halfPeriod: args.halfPeriod,
          customStartDate: args.customStartDate || '',
          customEndDate: args.customEndDate || '',
          drivers,
          schedules: schRes.data || [],
          rawEvents: evRes.data || [],
          reconciliations: recRes.data || [],
          calendarDays: calRes.data || [],
          settings
        });
        return {
          auditStatus: 'success',
          summary: `Hitung payroll driver ${args.monthKey} ${args.halfPeriod} (${result.summaryRows.length} driver)`,
          data: {
            periodWindow: result.window,
            overtimeAllocationRule: {
              stepHours: settings.driver.overtimeDeptRoundStepHours,
              mode: settings.driver.overtimeDeptRoundingMode,
              conserveTotal: settings.driver.overtimeDeptConserveTotal
            },
            summaryRows: result.summaryRows,
            deptTotals: Object.fromEntries(
              Object.entries(result.deptTables || {}).map(([sec, rows]) => [
                sec,
                rows.reduce((acc, r) => ({
                  overtimeHours: Math.round((acc.overtimeHours + Number(r.overtimeHours || 0)) * 100) / 100,
                  normalPay: Math.round(acc.normalPay + Number(r.normalPay || 0)),
                  overtimePay: Math.round(acc.overtimePay + Number(r.overtimePay || 0))
                }), { overtimeHours: 0, normalPay: 0, overtimePay: 0 })
              ])
            )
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
        const settings = await loadWorkspaceSettings(ctx.supabase);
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
      description: 'Render PDF/XLSX Driver Cost Summary atau Time Checksheet Sopir ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        required: ['monthKey', 'halfPeriod', 'reportType'],
        properties: {
          monthKey: { type: 'string' },
          halfPeriod: { type: 'string', enum: ['P1', 'P2', 'CUSTOM'] },
          reportType: { type: 'string', enum: ['summary', 'checksheet', 'meal'] },
          format: { type: 'string', enum: ['pdf', 'xlsx'] },
          employeeNo: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const settings = await loadWorkspaceSettings(sb);
        const [empRes, schRes, evRes, recRes, calRes] = await Promise.all([
          sb.from('employees').select('*'),
          sb.from('driver_daily_schedules').select('*'),
          sb.from('attendance_raw_events').select('*'),
          sb.from('driver_attendance_reconciliations').select('*'),
          sb.from('attendance_calendar_days').select('*')
        ]);
        const keyword = String(settings.driver.requiredPositionKeyword || 'SOPIR').toUpperCase();
        const excluded = new Set((settings.driver.excludedDriverNames || []).map(s => String(s).toUpperCase()));
        const drivers = (empRes.data || []).filter(e =>
          String(e.position || e.position_name || '').toUpperCase().includes(keyword) &&
          !excluded.has(String(e.full_name || '').toUpperCase())
        );
        const payroll = calculateDriverPayrollPeriod({
          monthKey: args.monthKey,
          halfPeriod: args.halfPeriod,
          drivers,
          schedules: schRes.data || [],
          rawEvents: evRes.data || [],
          reconciliations: recRes.data || [],
          calendarDays: calRes.data || [],
          settings
        });
        const periodKey = `${args.monthKey}_${args.halfPeriod}`;
        if (args.reportType === 'checksheet') {
          const targetCs = args.employeeNo
            ? payroll.checksheets.find(c => String(c.driver?.employee_no || '').toUpperCase() === String(args.employeeNo).trim().toUpperCase())
            : payroll.checksheets[0];
          if (!targetCs) throw new Error('Data Time Checksheet driver tidak ditemukan.');
          const saved = await exportDriverChecksheetPdf({ cs: targetCs, periodKey, settings });
          return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export PDF Time Checksheet ${targetCs.driver?.full_name}`, data: saved };
        }
        const saved = await exportTabularReport({
          moduleKey: 'driver',
          reportKey: args.reportType === 'meal' ? 'driver_meal' : 'driver_cost_summary',
          format: args.format || 'pdf',
          title: args.reportType === 'meal' ? `Driver Meal Allowance — ${periodKey}` : `Driver Cost Summary — ${periodKey}`,
          subtitle: `Periode ${payroll.window?.startDate || ''} s/d ${payroll.window?.endDate || ''}`,
          period: periodKey,
          columns: args.reportType === 'meal'
            ? [
                { key: 'employee_no', label: 'NIK', width: 14 },
                { key: 'driver_name', label: 'Nama Driver', width: 26 },
                { key: 'driverMealDays', label: 'Hari Makan', align: 'right', format: 'num', width: 12 },
                { key: 'driverMealPay', label: 'Uang Makan', align: 'right', format: 'rp', width: 18 },
                { key: 'ekstraMealPay', label: 'Ekstra Meal', align: 'right', format: 'rp', width: 18 }
              ]
            : [
                { key: 'employee_no', label: 'NIK', width: 14 },
                { key: 'driver_name', label: 'Nama Driver', width: 26 },
                { key: 'presentDays', label: 'Hadir', align: 'right', format: 'num', width: 10 },
                { key: 'overtimeHours', label: 'OT (Jam)', align: 'right', format: 'num', width: 10 },
                { key: 'normalPay', label: 'Gaji Normal', align: 'right', format: 'rp', width: 18 },
                { key: 'overtimePay', label: 'Upah Lembur', align: 'right', format: 'rp', width: 18 },
                { key: 'bpjsAmount', label: 'BPJS', align: 'right', format: 'rp', width: 16 },
                { key: 'netPay', label: 'Total Bersih', align: 'right', format: 'rp', width: 18 }
              ],
          rows: payroll.summaryRows || []
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export ${args.format || 'pdf'} ${args.reportType} driver ${periodKey}`, data: saved };
      }
    },

    // 10. EMPLOYEE ASSISTANCE
    {
      name: 'assistance_export_xlsx',
      module: 'assistance',
      action: 'export_xlsx',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export XLSX rekap Employee Assistance & pembinaan ke folder laporan VPS.',
      inputSchema: { type: 'object', properties: { period: { type: 'string' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const { data, error } = await sb.from('employee_assistance_records').select('*').order('created_at', { ascending: false }).limit(500);
        if (error) throw error;
        const aoa = buildAssistanceExportAoa(data || []);
        const saved = await exportTabularReport({
          moduleKey: 'assistance',
          reportKey: 'employee_assistance',
          format: 'xlsx',
          title: 'Rekap Pembinaan & Employee Assistance',
          period: args.period || '',
          sheets: [{ name: 'Assistance', aoa }]
        });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export XLSX Employee Assistance (${(data || []).length} baris)`, data: saved };
      }
    },

    // 11. PERFORMANCE APPRAISAL (PA)
    {
      name: 'pa_export_xlsx',
      module: 'pa',
      action: 'export_xlsx',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render Excel Performance Appraisal tahunan ke folder laporan VPS.',
      inputSchema: { type: 'object', required: ['year'], properties: { year: { type: 'number' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const yr = Number(args.year) || 2026;
        const { data, error } = await sb.from('performance_appraisals').select('*').eq('appraisal_year', yr);
        if (error) throw error;
        const saved = await exportPaXlsxReport({ records: data || [], year: yr });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export XLSX PA ${yr} (${(data || []).length} record)`, data: saved };
      }
    },
    {
      name: 'pa_export_pdf',
      module: 'pa',
      action: 'export_pdf',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Render PDF lembar Performance Appraisal ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        required: ['html'],
        properties: { html: { type: 'string' }, fileTag: { type: 'string' }, year: { type: 'number' } }
      },
      async handler(args) {
        const yr = Number(args.year) || 2026;
        const saved = await exportPaPdfReport({ html: String(args.html || ''), fileTag: args.fileTag || 'pa_sheet', year: yr });
        return { auditStatus: 'success', targetType: 'report', targetId: saved.fileName, summary: `Export PDF PA ${yr}`, data: saved };
      }
    },

    // 12. STATIONERY / ATK
    {
      name: 'stationery_get_stock_summary',
      module: 'stationery',
      action: 'get_stock_summary',
      riskTier: 'T1',
      accessKind: 'read',
      description: 'Baca stok ATK terkini, normalisasi SLOC kanonik, dan saran rencana beli.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const settings = await loadWorkspaceSettings(sb);
        const [itemsRes, movRes] = await Promise.all([
          sb.from('stationery_items').select('*'),
          sb.from('stationery_movements').select('*').order('tx_date', { ascending: false }).limit(1000)
        ]);
        const items = itemsRes.data || [];
        const movements = (movRes.data || []).map(m => ({
          ...m,
          department: resolveCanonicalSloc(m.department || m.sloc || '', settings)
        }));
        const report = buildStationeryReports({ items, movements, settings });
        const term = String(args.query || '').trim().toLowerCase();
        const stockRows = term ? items.filter(i => `${i.item_code || i.code || ''} ${i.item_name || i.name || ''}`.toLowerCase().includes(term)) : items;
        return {
          auditStatus: 'success',
          summary: `Membaca ${stockRows.length} item ATK & laporan pergerakan`,
          data: { itemCount: stockRows.length, items: stockRows.slice(0, 150), summary: report }
        };
      }
    },
    {
      name: 'stationery_export_report',
      module: 'stationery',
      action: 'export_report',
      riskTier: 'T1',
      accessKind: 'export',
      description: 'Export XLSX/PDF master barang atau mutasi ATK ke folder laporan VPS.',
      inputSchema: {
        type: 'object',
        properties: {
          reportType: { type: 'string', enum: ['stock', 'movements'] },
          format: { type: 'string', enum: ['xlsx', 'pdf'] },
          period: { type: 'string' }
        }
      },
      async handler(args, ctx) {
        const sb = requireSupabase(ctx);
        const isMov = args.reportType === 'movements';
        const { data, error } = await sb
          .from(isMov ? 'stationery_movements' : 'stationery_items')
          .select('*')
          .limit(1000);
        if (error) throw error;
        const saved = await exportTabularReport({
          moduleKey: 'stationery',
          reportKey: isMov ? 'atk_mutasi' : 'atk_stok',
          format: args.format || 'xlsx',
          title: isMov ? 'Ledger Mutasi Stationery / ATK' : 'Daftar Stok Stationery / ATK',
          period: args.period || '',
          columns: isMov
            ? [
                { key: 'tx_date', label: 'Tanggal', width: 14 },
                { key: 'item_code', label: 'Kode', width: 14 },
                { key: 'item_name', label: 'Nama Barang', width: 28 },
                { key: 'tx_type', label: 'Tipe', width: 10 },
                { key: 'qty', label: 'Qty', align: 'right', format: 'num', width: 10 },
                { key: 'department', label: 'Departemen', width: 22 }
              ]
            : [
                { key: 'item_code', label: 'Kode', width: 14 },
                { key: 'item_name', label: 'Nama Barang', width: 32 },
                { key: 'unit', label: 'Satuan', width: 10 },
                { key: 'current_stock', label: 'Stok', align: 'right', format: 'num', width: 10 },
                { key: 'min_stock', label: 'Min Stok', align: 'right', format: 'num', width: 10 },
                { key: 'purchase_unit_price', label: 'Harga', align: 'right', format: 'rp', width: 16 }
              ],
          rows: data || []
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

    // 15. EXPLICIT T3 BLOCKED GUARDS (ensure attempts are explicitly refused & audited)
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
