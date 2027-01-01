// 1:1 Official Server-Side Report Engine for VPS MCP Gateway
// Reuses the web app's exact HTML/CSS print builders and OOXML XLSX exporters,
// strictly confining all output files inside HRGA_REPORTS_DIR.
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  renderApplicationHtmlToPdf,
  renderGenericHtmlToPdf,
  renderPaHtmlToPdf
} from '../applicant-pdf-renderer.mjs';
import { buildPaWorkbookBuffer } from '../pa-xlsx-exporter.mjs';
import { buildTrackingWorkbookBuffer } from '../tracking-xlsx-exporter.mjs';
import {
  buildStandalonePrintHtml,
  buildSummaryPdfSheetHtml,
  buildDeptPdfSheetHtml,
  buildChecksheetsPrintHtml,
  buildStaffMealGlobalPrintSheetHtml,
  renderTwoSignatoriesHtml
} from '../../assets/js/features/fleet/driver-reports.js';
import {
  buildMasterPaSheetHtml,
  buildPaStandalonePrintStyle
} from '../../assets/js/views/ops/ops-pa-views.js';
import {
  buildPurchaseRequisitionPrintPagesHtml,
  formatIndoLongDate
} from '../../assets/js/views/ops/ops-stationery-views.js';
import {
  buildPurchaseRequisitionXlsxSheets
} from '../../assets/js/features/stationery/stationery-logic.js';
import {
  buildTrackingReportHtml
} from '../../assets/js/core/print.js';
import {
  buildPkwtPrintPackageHtml,
  renderAgreementHtml,
  stripLegacyOptionalContractBlocks
} from '../../assets/js/features/contracts/contract-logic.js';
import { escapeHtml, resolveConfinedReportPath } from './policy.mjs';

function getReportsBaseDir() {
  return path.resolve(process.env.HRGA_REPORTS_DIR || path.join(process.cwd(), 'reports-out'));
}

function monthStamp(dateStr = '') {
  const s = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function stripScripts(html = '') {
  return String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '');
}

async function saveBufferToReports({ moduleKey, period = '', fileName, buffer }) {
  const baseDir = getReportsBaseDir();
  const folder = monthStamp(period);
  const { filePath } = resolveConfinedReportPath(baseDir, [moduleKey, folder, fileName]);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, buffer);
  const stat = await fs.stat(filePath);
  return {
    filePath,
    fileName: path.basename(filePath),
    sizeBytes: stat.size,
    module: moduleKey
  };
}

function buildOfficialSheetPdfHtml({
  title,
  companyLabel = 'PT. MITRA BINAMANDIRI MAKMUR',
  subtitle = '',
  periodLabel = '',
  columns = [],
  rows = [],
  footerTotals = null,
  signatories = null,
  locationLabel = 'PASURUAN',
  printDateLabel = '',
  landscape = true
}) {
  const thHtml = columns.map(c => `<th class="${c.align === 'right' ? 'num' : c.align === 'center' ? 'c' : ''}"${c.width ? ` style="width:${c.width}px"` : ''}>${escapeHtml(c.label)}</th>`).join('');
  const trHtml = rows.map(r => `
    <tr>
      ${columns.map(c => {
        const val = r?.[c.key] ?? '';
        const text = typeof val === 'number' && c.format === 'rp'
          ? `Rp ${Math.round(val).toLocaleString('id-ID')}`
          : typeof val === 'number' && c.format === 'num'
            ? val.toLocaleString('id-ID', { maximumFractionDigits: 2 })
            : String(val);
        return `<td class="${c.align === 'right' ? 'num nowrap' : c.align === 'center' ? 'c' : ''}">${escapeHtml(text)}</td>`;
      }).join('')}
    </tr>
  `).join('');

  const tfootHtml = footerTotals
    ? `<tfoot><tr>${columns.map((c, idx) => {
        if (idx === 0 && footerTotals[c.key] === undefined) return `<th class="c">TOTAL</th>`;
        const val = footerTotals[c.key];
        if (val === undefined) return `<th></th>`;
        const text = typeof val === 'number' && c.format === 'rp'
          ? `Rp ${Math.round(val).toLocaleString('id-ID')}`
          : typeof val === 'number' && c.format === 'num'
            ? val.toLocaleString('id-ID', { maximumFractionDigits: 2 })
            : String(val);
        return `<th class="${c.align === 'right' ? 'num nowrap' : c.align === 'center' ? 'c' : ''}">${escapeHtml(text)}</th>`;
      }).join('')}</tr></tfoot>`
    : '';

  const sigHtml = signatories
    ? renderTwoSignatoriesHtml(signatories, locationLabel, printDateLabel || new Date().toISOString().slice(0, 10))
    : '';

  const sheetHtml = `
    <div class="drv-pdf-sheet pkwt-print-sheet">
      <div class="drv-pdf-header">
        <div>${escapeHtml(companyLabel)}</div>
        <div>${escapeHtml(title)}</div>
        ${subtitle ? `<div style="font-weight:500;font-size:10px;margin-top:2px">${escapeHtml(subtitle)}</div>` : ''}
        ${periodLabel ? `<div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${escapeHtml(periodLabel)}</div>` : ''}
      </div>
      <table class="drv-pdf-table">
        <thead><tr>${thHtml}</tr></thead>
        <tbody>${trHtml || `<tr><td colspan="${Math.max(1, columns.length)}" class="c">Tidak ada data</td></tr>`}</tbody>
        ${tfootHtml}
      </table>
      ${sigHtml}
    </div>
  `;
  return stripScripts(buildStandalonePrintHtml({ title, pagesHtml: sheetHtml, landscape }));
}

function sanitizeWorksheetName(rawName = '', usedNames = new Set()) {
  const cleaned = String(rawName || 'Sheet1')
    .replace(/[*?:\\/\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Sheet1';
  if (!usedNames.has(cleaned)) {
    usedNames.add(cleaned);
    return cleaned;
  }
  for (let i = 2; i < 99; i++) {
    const suffix = ` (${i})`;
    const candidate = `${cleaned.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
  return cleaned;
}

async function buildWorkbookBufferFromSheets(sheets = []) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR&GA Workspace';
  wb.created = new Date();
  const usedSheetNames = new Set();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sanitizeWorksheetName(sheet.name || 'Sheet1', usedSheetNames));
    const cols = sheet.columns || [];
    if (cols.length) {
      ws.columns = cols.map(c => ({
        header: c.label || c.key,
        key: c.key,
        width: c.width || 18
      }));
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      for (const r of (sheet.rows || [])) ws.addRow(r);
    } else if (Array.isArray(sheet.aoa)) {
      for (const rowArr of sheet.aoa) ws.addRow(rowArr);
      if (sheet.aoa.length) ws.getRow(1).font = { bold: true };
      if (Array.isArray(sheet.cols)) {
        sheet.cols.forEach((col, i) => {
          if (col?.wch) ws.getColumn(i + 1).width = col.wch;
        });
      }
      if (Array.isArray(sheet.merges)) {
        for (const m of sheet.merges) {
          if (m?.s && m?.e) {
            try {
              ws.mergeCells(m.s.r + 1, m.s.c + 1, m.e.r + 1, m.e.c + 1);
            } catch {}
          }
        }
      }
    }
  }
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

export async function exportTabularReport({
  moduleKey,
  reportKey,
  format = 'xlsx',
  title,
  subtitle = '',
  period = '',
  columns = [],
  rows = [],
  sheets = null,
  footerTotals = null,
  signatories = null,
  locationLabel = 'PASURUAN',
  landscape = true
}) {
  const fmt = String(format || 'xlsx').toLowerCase() === 'pdf' ? 'pdf' : 'xlsx';
  const safePeriod = String(period || monthStamp()).replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = `${reportKey}_${safePeriod}.${fmt}`;

  if (fmt === 'pdf') {
    const html = buildOfficialSheetPdfHtml({
      title,
      subtitle,
      periodLabel: period,
      columns,
      rows,
      footerTotals,
      signatories,
      locationLabel,
      landscape
    });
    const pdfBuf = await renderGenericHtmlToPdf(html, { timeoutMs: 60_000 });
    return saveBufferToReports({ moduleKey, period, fileName, buffer: Buffer.from(pdfBuf) });
  }
  const buf = await buildWorkbookBufferFromSheets(
    sheets && sheets.length ? sheets : [{ name: title.slice(0, 28), columns, rows }]
  );
  return saveBufferToReports({ moduleKey, period, fileName, buffer: buf });
}

// ============================================================================
// 1. DRIVER PAYROLL & TIME CHECKSHEET (1:1 driver-reports.js templates!)
// ============================================================================
export async function exportDriverPayrollOfficialReport({
  payroll,
  settings,
  reportType = 'summary',
  sectionName = '',
  format = 'pdf',
  employeeNo = ''
}) {
  const periodKey = payroll?.window?.periodKey || monthStamp();
  const fmt = String(format || 'pdf').toLowerCase() === 'xlsx' ? 'xlsx' : 'pdf';
  const rType = String(reportType || 'summary').toLowerCase();

  if (fmt === 'xlsx') {
    const aoa = [
      ['NO', 'NAMA', 'NIK', 'UPAH PER BULAN', 'HADIR', 'LEMBUR', 'HADIR (RP)', 'LEMBUR (RP)', 'KEKURANGAN GAJI PERIODE LALU', 'UPAH BRUTO', 'POT. BPJS', 'UPAH NETTO'],
      ...(payroll.summaryRows || []).map((r, i) => [
        i + 1,
        r.driver_name,
        r.employee_no,
        r.monthlyWage,
        Number(Number(r.presentDays || 0).toFixed(1)),
        Number(Number(r.overtimeHours || 0).toFixed(2)),
        r.normalPay,
        r.overtimePay,
        r.priorShortfall,
        r.grossPay,
        r.bpjsDeduction,
        r.netPay
      ])
    ];
    const buf = await buildWorkbookBufferFromSheets([{ name: 'Driver Cost Summary', aoa }]);
    return saveBufferToReports({
      moduleKey: 'driver',
      period: periodKey,
      fileName: `Driver_Cost_Summary_${periodKey}.xlsx`,
      buffer: buf
    });
  }

  const sections = settings?.driver?.sections || ['Support', 'Indoor', 'Outdoor', 'Radin'];
  let html = '';
  let fileName = `Driver_Cost_Summary_${periodKey}.pdf`;

  if (rType === 'dept') {
    const sec = sectionName && sections.includes(sectionName) ? sectionName : sections[0];
    html = buildStandalonePrintHtml({
      title: `Driver Cost Summary ${sec} — ${payroll.window.headerLabel}`,
      pagesHtml: buildDeptPdfSheetHtml(sec, payroll, settings),
      landscape: false
    });
    fileName = `Driver_Cost_${sec}_${periodKey}.pdf`;
  } else if (rType === 'checksheet') {
    const shown = employeeNo
      ? (payroll.checksheets || []).filter(c => String(c.driver?.employee_no || '').toUpperCase() === String(employeeNo).trim().toUpperCase())
      : (payroll.checksheets || []);
    if (!shown.length) throw new Error('Data Time Checksheet driver tidak ditemukan.');
    html = buildStandalonePrintHtml({
      title: `Time Check Sheet Sopir — ${payroll.window.checksheetLabel}`,
      pagesHtml: buildChecksheetsPrintHtml(shown, settings),
      landscape: true
    });
    fileName = employeeNo
      ? `Time_Checksheet_${String(employeeNo).replace(/[^a-zA-Z0-9_-]/g, '')}_${periodKey}.pdf`
      : `Time_Checksheet_All_${periodKey}.pdf`;
  } else if (rType === 'package') {
    const upahAll = [
      buildSummaryPdfSheetHtml(payroll, settings),
      ...sections.map(sec => buildDeptPdfSheetHtml(sec, payroll, settings))
    ].join('');
    const csAll = buildChecksheetsPrintHtml(payroll.checksheets || [], settings);
    html = buildStandalonePrintHtml({
      title: `Paket Lengkap Laporan Driver (${payroll.window.headerLabel})`,
      pagesHtml: `${upahAll}${csAll}`,
      landscape: true,
      mixed: true
    });
    fileName = `Paket_Lengkap_Driver_${periodKey}.pdf`;
  } else {
    // Default official summary + dept sheets (matches #drv-rep-pdf-all)
    const pagesHtml = [
      buildSummaryPdfSheetHtml(payroll, settings),
      ...sections.map(sec => buildDeptPdfSheetHtml(sec, payroll, settings))
    ].join('');
    html = buildStandalonePrintHtml({
      title: `Driver Cost Summary — ${payroll.window.headerLabel}`,
      pagesHtml,
      landscape: false
    });
    fileName = `Driver_Cost_Summary_${periodKey}.pdf`;
  }

  const pdfBuf = await renderGenericHtmlToPdf(stripScripts(html), { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'driver',
    period: periodKey,
    fileName,
    buffer: Buffer.from(pdfBuf)
  });
}

// ============================================================================
// 2. STAFF MEAL ALLOWANCE (1:1 buildStaffMealGlobalPrintSheetHtml!)
// ============================================================================
export async function exportStaffMealOfficialReport({
  mealRep,
  groupedMeal,
  settings,
  entityFilter = 'ALL',
  format = 'pdf',
  companyLabel = 'PT. MITRA BINAMANDIRI MAKMUR'
}) {
  const period = mealRep?.window?.endDate || monthStamp();
  const cleanEntity = String(entityFilter || 'ALL').trim().toUpperCase();
  const entitySuffix = cleanEntity && cleanEntity !== 'ALL' ? `_${cleanEntity.replace(/[^A-Z0-9_-]/g, '')}` : '';
  if (String(format || 'pdf').toLowerCase() === 'xlsx') {
    const rows = (mealRep?.rows || []).map(r => ({
      employee_no: r.employee_no,
      employee_name: r.employee_name,
      department: r.department,
      eligibleDays: r.eligibleDays || 0,
      mealAmount: r.totalAmount || 0,
      ekstraMealAmount: r.totalEkstraMealAmount || 0,
      combinedAmount: (r.totalAmount || 0) + (r.totalEkstraMealAmount || 0)
    }));
    return exportTabularReport({
      moduleKey: 'staff',
      reportKey: `uang_makan_staf${entitySuffix}`,
      format: 'xlsx',
      title: `Uang Makan Staff${entitySuffix ? ` (${cleanEntity})` : ''} — ${mealRep?.window?.label || period}`,
      period,
      columns: [
        { key: 'employee_no', label: 'NIK', width: 14 },
        { key: 'employee_name', label: 'Nama', width: 28 },
        { key: 'department', label: 'Departemen', width: 22 },
        { key: 'eligibleDays', label: 'Hari Layak', width: 12 },
        { key: 'mealAmount', label: 'Uang Makan', width: 16 },
        { key: 'ekstraMealAmount', label: 'Ekstra Meal', width: 16 },
        { key: 'combinedAmount', label: 'Total', width: 16 }
      ],
      rows
    });
  }

  const sheetHtml = buildStaffMealGlobalPrintSheetHtml({ mealRep, groupedMeal, settings, companyLabel });
  const html = buildStandalonePrintHtml({
    title: `Report Uang Makan Staff${entitySuffix ? ` (${cleanEntity})` : ''} — ${mealRep?.window?.label || period}`,
    pagesHtml: sheetHtml,
    landscape: true
  });
  const pdfBuf = await renderGenericHtmlToPdf(stripScripts(html), { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'staff',
    period,
    fileName: `Uang_Makan_Staff${entitySuffix}_${String(period).replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`,
    buffer: Buffer.from(pdfBuf)
  });
}

// ============================================================================
// 3. PERFORMANCE APPRAISAL (1:1 buildMasterPaSheetHtml + Legal Landscape!)
// ============================================================================
export async function exportPaXlsxReport({ records = [], year = 2026 }) {
  const buf = buildPaWorkbookBuffer(records, { rootDir: process.cwd() });
  return saveBufferToReports({
    moduleKey: 'pa',
    period: `${year}-01`,
    fileName: `pa_rekap_${year}.xlsx`,
    buffer: Buffer.from(buf)
  });
}

export async function exportPaPdfReport({ records = [], html = '', paSettings = null, fileTag = 'pa_sheet', year = 2026 }) {
  let finalHtml = String(html || '').trim();
  if (!finalHtml) {
    if (!Array.isArray(records) || !records.length) {
      throw new Error('Tidak ada data Performance Appraisal untuk dicetak ke PDF.');
    }
    const sheets = records
      .map(rec => `<div class="pa-print-sheet">${buildMasterPaSheetHtml(rec, paSettings)}</div>`)
      .join('\n');
    finalHtml = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>Performance Appraisal ${escapeHtml(String(year))}</title>
  ${buildPaStandalonePrintStyle()}
</head>
<body>${sheets}</body>
</html>`;
  }
  const buf = await renderPaHtmlToPdf(stripScripts(finalHtml), { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'pa',
    period: `${year}-01`,
    fileName: `${String(fileTag).replace(/[^a-zA-Z0-9_-]/g, '_')}_${year}.pdf`,
    buffer: Buffer.from(buf)
  });
}

// ============================================================================
// 4. RECRUITMENT TRACKING (1:1 Ringkas.xlsx / Lengkap.xlsx & Tracking PDF!)
// ============================================================================
export async function exportTrackingXlsxReport({ payload = {}, templateFormat = 'lengkap' }) {
  const fmt = String(templateFormat || 'lengkap').toLowerCase() === 'ringkas' ? 'ringkas' : 'lengkap';
  const buf = await buildTrackingWorkbookBuffer(
    {
      summary: payload.summary || { rows: [], totals: {} },
      rows: payload.rows || [],
      filterQuery: payload.filterQuery || '',
      dateRangeLabel: payload.dateRangeLabel || '',
      templateFormat: fmt
    },
    { rootDir: process.cwd() }
  );
  return saveBufferToReports({
    moduleKey: 'recruitment',
    period: monthStamp(),
    fileName: `tracking_rekrutmen_${fmt}_${monthStamp()}.xlsx`,
    buffer: Buffer.from(buf)
  });
}

export async function exportTrackingPdfReport({ payload = {} }) {
  const html = buildTrackingReportHtml({
    summary: payload.summary || { rows: [], totals: {} },
    rows: payload.rows || [],
    filterQuery: payload.filterQuery || '',
    dateRangeLabel: payload.dateRangeLabel || ''
  });
  const pdfBuf = await renderGenericHtmlToPdf(stripScripts(html), { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'recruitment',
    period: monthStamp(),
    fileName: `tracking_rekrutmen_${monthStamp()}.pdf`,
    buffer: Buffer.from(pdfBuf)
  });
}

export async function exportApplicantPdfReport({ html = '', applicantId = 'kandidat' }) {
  const buf = await renderApplicationHtmlToPdf(html, { timeoutMs: 30_000 });
  return saveBufferToReports({
    moduleKey: 'recruitment',
    period: monthStamp(),
    fileName: `lamaran_${String(applicantId).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
    buffer: Buffer.from(buf)
  });
}

// ============================================================================
// 5. CONTRACTS (PKWT & PB via buildPkwtPrintPackageHtml + template overrides)
// ============================================================================
export async function exportContractPdfFromTemplate({
  templateFile,
  templateOverrides = {},
  replacements = {},
  companyMaster = null,
  contractNo = 'draft',
  period = ''
}) {
  const allowedTemplates = new Set([
    '01-pkwt.html',
    '01-pkwt-harian-lepas.html',
    '02-pb-pembayaran-upah.html',
    '03-pb-pembayaran-upah-lembur.html',
    '04-pb-penyelesaian-upah.html',
    '05-pb-penyelesaian-lembur.html'
  ]);
  if (!allowedTemplates.has(templateFile)) {
    throw new Error(`Template kontrak tidak dikenal: ${templateFile}`);
  }
  const overrideKey = templateFile.replace(/\.html$/, '');
  const overrideHtml = templateOverrides?.[templateFile] || templateOverrides?.[overrideKey] || '';
  const baseHtml = overrideHtml && typeof overrideHtml === 'string' && overrideHtml.trim()
    ? stripLegacyOptionalContractBlocks(overrideHtml)
    : await fs.readFile(path.resolve(process.cwd(), 'assets', 'contracts', templateFile), 'utf8');

  const renderedHtml = renderAgreementHtml(baseHtml, replacements || {}, companyMaster || null);
  const pkgHtml = buildPkwtPrintPackageHtml([renderedHtml], {
    title: `Dokumen Kontrak ${contractNo}`,
    autoPrint: false
  });
  const buf = await renderGenericHtmlToPdf(stripScripts(pkgHtml), { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'pkwt',
    period: period || monthStamp(),
    fileName: `kontrak_${overrideKey}_${String(contractNo).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
    buffer: Buffer.from(buf)
  });
}

// ============================================================================
// 6. STATIONERY / ATK OFFICIAL PURCHASE REQUISITION (1:1 PR PDF & XLSX!)
// ============================================================================
export async function exportStationeryPrOfficialReport({
  draft,
  reqRows,
  periodWindow,
  stationerySettings,
  format = 'pdf'
}) {
  const period = monthStamp(draft?.docDate || '');
  const resolvedCode = String(draft?.draftCode || draft?.code || 'DRAFT').trim() || 'DRAFT';
  const safeCode = resolvedCode.replace(/[^a-zA-Z0-9_-]/g, '_');

  if (String(format || 'pdf').toLowerCase() === 'xlsx') {
    const { filename, sheets } = buildPurchaseRequisitionXlsxSheets({
      draft: {
        ...draft,
        draftCode: resolvedCode
      },
      reqRows,
      periodWindow,
      stationerySettings,
      formatDate: formatIndoLongDate
    });
    const buf = await buildWorkbookBufferFromSheets(sheets || []);
    return saveBufferToReports({
      moduleKey: 'stationery',
      period,
      fileName: filename || `PR_ATK_${safeCode}.xlsx`,
      buffer: buf
    });
  }

  const { title, pagesHtml } = await buildPurchaseRequisitionPrintPagesHtml({
    draft: {
      ...draft,
      draftCode: resolvedCode
    },
    reqRows,
    periodWindow,
    stationerySettings
  });
  const fullHtml = buildStandalonePrintHtml({ title, pagesHtml, landscape: true, mixed: true });
  const pdfBuf = await renderGenericHtmlToPdf(stripScripts(fullHtml), { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'stationery',
    period,
    fileName: `PR_ATK_${safeCode}.pdf`,
    buffer: Buffer.from(pdfBuf)
  });
}

// ============================================================================
// 7. AUDIT LOG CSV
// ============================================================================
export async function exportAuditLogsCsvFile({ rows = [], period = '' }) {
  const escCsv = val => {
    const s = String(val ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'created_at', 'actor_type', 'source', 'actor_name', 'actor_nik',
    'module', 'risk_tier', 'action', 'status', 'target_type', 'target_id',
    'duration_ms', 'summary', 'policy_reason', 'error_message', 'request_id'
  ];
  const csv = [headers.join(','), ...rows.map(r => headers.map(h => escCsv(r?.[h] ?? '')).join(','))].join('\r\n');
  return saveBufferToReports({
    moduleKey: 'agent',
    period: period || monthStamp(),
    fileName: `audit_log_${monthStamp()}.csv`,
    buffer: Buffer.from(csv, 'utf8')
  });
}
