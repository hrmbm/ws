// Unified Server-Side Report Engine for VPS MCP Gateway
// Renders official PDF & XLSX reports strictly into HRGA_REPORTS_DIR.
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { renderApplicationHtmlToPdf, renderGenericHtmlToPdf, renderPaHtmlToPdf } from '../applicant-pdf-renderer.mjs';
import { buildPaWorkbookBuffer } from '../pa-xlsx-exporter.mjs';
import { buildTrackingWorkbookBuffer } from '../tracking-xlsx-exporter.mjs';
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

function buildGenericTablePdfHtml({ title, subtitle = '', columns = [], rows = [], footerLines = [], landscape = true }) {
  const thHtml = columns.map(c => `<th class="${c.align === 'right' ? 'r' : c.align === 'center' ? 'c' : ''}">${escapeHtml(c.label)}</th>`).join('');
  const trHtml = rows.map(r => `
    <tr>
      ${columns.map(c => {
        const val = r?.[c.key] ?? '';
        const text = typeof val === 'number' && c.format === 'rp'
          ? `Rp ${Math.round(val).toLocaleString('id-ID')}`
          : typeof val === 'number' && c.format === 'num'
            ? val.toLocaleString('id-ID', { maximumFractionDigits: 2 })
            : String(val);
        return `<td class="${c.align === 'right' ? 'r' : c.align === 'center' ? 'c' : ''}">${escapeHtml(text)}</td>`;
      }).join('')}
    </tr>
  `).join('');
  const footerHtml = footerLines.length
    ? `<div class="foot">${footerLines.map(l => `<div>${escapeHtml(l)}</div>`).join('')}</div>`
    : '';
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<style>
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 9pt; margin: 0; }
  h1 { font-size: 13pt; margin: 0 0 2px; }
  .sub { font-size: 8.5pt; color: #475569; margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; text-align: left; }
  .r { text-align: right; white-space: nowrap; }
  .c { text-align: center; }
  .foot { margin-top: 10px; font-size: 8pt; color: #334155; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  ${subtitle ? `<div class="sub">${escapeHtml(subtitle)}</div>` : ''}
  <table>
    <thead><tr>${thHtml}</tr></thead>
    <tbody>${trHtml || `<tr><td colspan="${Math.max(1, columns.length)}" class="c">Tidak ada data</td></tr>`}</tbody>
  </table>
  ${footerHtml}
</body>
</html>`;
}

async function buildWorkbookBufferFromSheets(sheets = []) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR&GA Workspace';
  wb.created = new Date();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(String(sheet.name || 'Sheet1').slice(0, 31));
    const cols = sheet.columns || [];
    if (cols.length) {
      ws.columns = cols.map(c => ({
        header: c.label || c.key,
        key: c.key,
        width: c.width || 18
      }));
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      for (const r of (sheet.rows || [])) {
        ws.addRow(r);
      }
    } else if (Array.isArray(sheet.aoa)) {
      for (const rowArr of sheet.aoa) ws.addRow(rowArr);
      if (sheet.aoa.length) ws.getRow(1).font = { bold: true };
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
  footerLines = [],
  landscape = true
}) {
  const fmt = String(format || 'xlsx').toLowerCase() === 'pdf' ? 'pdf' : 'xlsx';
  const safePeriod = String(period || monthStamp()).replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = `${reportKey}_${safePeriod}.${fmt}`;

  if (fmt === 'pdf') {
    const html = buildGenericTablePdfHtml({ title, subtitle, columns, rows, footerLines, landscape });
    const pdfBuf = await renderGenericHtmlToPdf(html, { timeoutMs: 60_000 });
    return saveBufferToReports({ moduleKey, period, fileName, buffer: Buffer.from(pdfBuf) });
  }
  const buf = await buildWorkbookBufferFromSheets(
    sheets && sheets.length ? sheets : [{ name: title.slice(0, 28), columns, rows }]
  );
  return saveBufferToReports({ moduleKey, period, fileName, buffer: buf });
}

export async function exportPaXlsxReport({ records = [], year = 2026 }) {
  const buf = buildPaWorkbookBuffer(records, { rootDir: process.cwd() });
  return saveBufferToReports({
    moduleKey: 'pa',
    period: `${year}-01`,
    fileName: `pa_rekap_${year}.xlsx`,
    buffer: Buffer.from(buf)
  });
}

export async function exportPaPdfReport({ html = '', fileTag = 'pa_sheet', year = 2026 }) {
  const buf = await renderPaHtmlToPdf(html, { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'pa',
    period: `${year}-01`,
    fileName: `${String(fileTag).replace(/[^a-zA-Z0-9_-]/g, '_')}_${year}.pdf`,
    buffer: Buffer.from(buf)
  });
}

export async function exportTrackingXlsxReport({ payload = {}, templateFormat = 'lengkap' }) {
  const fmt = templateFormat === 'ringkas' ? 'ringkas' : 'lengkap';
  const buf = await buildTrackingWorkbookBuffer(payload, { format: fmt, rootDir: process.cwd() });
  return saveBufferToReports({
    moduleKey: 'recruitment',
    period: monthStamp(),
    fileName: `tracking_rekrutmen_${fmt}_${monthStamp()}.xlsx`,
    buffer: Buffer.from(buf)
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

export async function exportContractPdfFromTemplate({ templateFile, replacements = {}, contractNo = 'draft', period = '' }) {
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
  const tplPath = path.resolve(process.cwd(), 'assets', 'contracts', templateFile);
  let html = await fs.readFile(tplPath, 'utf8');
  for (const [key, val] of Object.entries(replacements || {})) {
    const safeVal = escapeHtml(val);
    html = html.replaceAll(`{{${key}}}`, safeVal);
  }
  const buf = await renderGenericHtmlToPdf(html, { timeoutMs: 60_000 });
  return saveBufferToReports({
    moduleKey: 'pkwt',
    period: period || monthStamp(),
    fileName: `kontrak_${templateFile.replace('.html', '')}_${String(contractNo).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
    buffer: Buffer.from(buf)
  });
}

export async function exportDriverChecksheetPdf({ cs, periodKey, settings }) {
  const cols = [
    { key: 'label', label: 'BARIS / DEPT', width: 18 },
    ...(cs.dayMeta || []).map((d, i) => ({
      key: `d${i}`,
      label: String(d.dayNum || d.dateStr?.slice(-2) || i + 1),
      align: 'center'
    })),
    { key: 'total', label: 'TOTAL', align: 'right' }
  ];
  const rows = [];
  for (const tr of (cs.timeRows || [])) {
    const row = { label: tr.label };
    (tr.cells || []).forEach((v, i) => { row[`d${i}`] = v || ''; });
    row.total = '';
    rows.push(row);
  }
  for (const nr of (cs.normalRows || [])) {
    const row = { label: `NORMAL - ${nr.label}` };
    (nr.dailyValues || []).forEach((v, i) => { row[`d${i}`] = v > 0 ? v : ''; });
    row.total = nr.total || 0;
    rows.push(row);
  }
  for (const or of (cs.overtimeRows || [])) {
    const row = { label: `LEMBUR - ${or.label}` };
    (or.dailyValues || []).forEach((v, i) => { row[`d${i}`] = v > 0 ? v : ''; });
    row.total = or.total || 0;
    rows.push(row);
  }
  const step = settings?.driver?.overtimeDeptRoundStepHours ?? 0.5;
  return exportTabularReport({
    moduleKey: 'driver',
    reportKey: `time_checksheet_${String(cs.driver?.employee_no || 'driver').replace(/[^a-zA-Z0-9_-]/g, '')}`,
    format: 'pdf',
    title: `TIME CHECKSHEET SOPIR — ${cs.driver?.full_name || ''}`,
    subtitle: `NIK: ${cs.driver?.employee_no || '-'} · Periode: ${periodKey} · Kelipatan Lembur: ${step} jam`,
    period: periodKey,
    columns: cols,
    rows,
    landscape: true,
    footerLines: [`Lokasi: ${settings?.driver?.reportLocationLabel || 'PASURUAN'}`]
  });
}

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
