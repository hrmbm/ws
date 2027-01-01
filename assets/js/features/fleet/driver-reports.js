// Driver Payroll Reports (Summary, Support, Indoor, Outdoor, Radin), Manual Kurang Gaji Input,
// Time Check Sheet, Audit, and Cetak-Lamaran-style Standalone Print Window
import {
  formatAppError,
  savePortalSettingsBatch,
  enhanceSearchableSelect,
  renderChunkedRows
} from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  CHECKSHEET_TIME_SLOTS,
  DRIVER_CHECKSHEET_OVERRIDES_KEY as DEFAULT_CS_OVERRIDES_KEY,
  normalizeDriverChecksheetCode,
  applyDriverChecksheetOverrides,
  getDriverPlottingOptions,
  getEligibleDrivers,
  getDriverPeriodWindow,
  isDriverPeriodBpjsDefaultActive,
  calculateDriverPayrollPeriod
} from './driver-logic.js?v=20261124-hrga-workspace-22';
import { compactNik } from '../attendance/attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  getLocalCurrentMonthKey,
  getCurrentDriverHalfPeriod,
  formatDmyDash
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import {
  formatStaffMealCellBadge
} from '../attendance/ops-settings-logic.js?v=20261124-hrga-workspace-22';
import {
  enqueueOutboxMutation,
  flushOutboxQueue,
  getOutboxConflict,
  resolveOutboxConflictOverwrite,
  dismissOutboxConflict,
  loadOutboxQueue
} from '../../core/outbox.js?v=20261124-hrga-workspace-22';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtRpCell(val, bold = false) {
  const n = Math.round(Number(val || 0));
  const cls = n === 0 ? 'drv-rp-zero' : 'drv-rp-val';
  const txt = n === 0
    ? '-'
    : (n < 0 ? `-${Math.abs(n).toLocaleString('id-ID')}` : n.toLocaleString('id-ID'));
  const inner = `<span>Rp</span><span>${txt}</span>`;
  return bold ? `<span class="${cls} is-bold">${inner}</span>` : `<span class="${cls}">${inner}</span>`;
}

function fmtNum(val, decimals = 1) {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || Math.abs(n) < 0.0001) return '';
  return Number.isInteger(n)
    ? String(n)
    : n.toFixed(decimals).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function fmtFixed1(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || Math.abs(n) < 0.0001) return '0.0';
  return n.toFixed(1);
}

const STANDALONE_PRINT_CSS = `
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body {
    margin: 0;
    padding: 0;
    background: #1e293b;
    color: #000000;
    font-family: Arial, Helvetica, sans-serif;
  }
  .print-app-toolbar {
    position: sticky;
    top: 0;
    z-index: 80;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 22px;
    background: #0f172a;
    color: #f8fafc;
    border-bottom: 1px solid rgba(255,255,255,.14);
    font-family: 'Plus Jakarta Sans', Arial, sans-serif;
  }
  .print-app-toolbar-title { font-size: 13px; font-weight: 600; }
  .print-app-toolbar-actions { display: flex; gap: 8px; }
  .print-app-toolbar button {
    border: 1px solid rgba(255,255,255,.24);
    border-radius: 7px;
    padding: 7px 14px;
    font: 600 12.5px inherit;
    cursor: pointer;
    background: rgba(255,255,255,.08);
    color: #fff;
  }
  .print-app-toolbar button.primary { background: #0d5c6b; border-color: #0d5c6b; }
  .drv-print-canvas {
    padding: 20px 16px 40px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 20px;
  }
  .drv-pdf-sheet {
    width: 210mm;
    min-height: 297mm;
    max-width: calc(100vw - 32px);
    padding: 14mm 10mm;
    background: #ffffff;
    box-shadow: 0 18px 46px rgba(0,0,0,.38);
    font-size: 9.5px;
    line-height: 1.28;
    color: #000000;
  }
  .drv-pdf-header {
    font-weight: 700;
    font-size: 10px;
    text-transform: uppercase;
    margin-bottom: 10px;
    line-height: 1.4;
    color: #000000;
  }
  .drv-pdf-header-line {
    display: flex;
    align-items: baseline;
  }
  .drv-pdf-header-lbl {
    display: inline-block;
    width: 96px;
  }
  .drv-pdf-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9px;
    font-variant-numeric: tabular-nums;
    color: #000000;
  }
  .drv-pdf-table th,
  .drv-pdf-table td {
    border: 1px solid #000000;
    padding: 4px 5px;
    vertical-align: middle;
    color: #000000;
    background: #ffffff;
  }
  .drv-pdf-table thead th {
    background: #ffffff;
    font-weight: 700;
    text-align: center;
    line-height: 1.22;
  }
  .drv-pdf-table tfoot th {
    background: #ffffff;
    font-weight: 700;
  }
  .drv-pdf-table td.c, .drv-pdf-table th.c { text-align: center; }
  .drv-pdf-table td.nowrap { white-space: nowrap; }
  .drv-pdf-table td.num, .drv-pdf-table th.num { text-align: right; white-space: nowrap; }
  .drv-rp-val, .drv-rp-zero {
    display: flex;
    justify-content: space-between;
    gap: 5px;
    width: 100%;
    white-space: nowrap;
  }
  .drv-rp-val.is-bold { font-weight: 700; }
  .drv-rp-zero { color: #000000; }
  .drv-empty-row td { height: 21px; }
  .drv-pdf-footer {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-top: 26px;
    font-size: 9.5px;
    color: #000000;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .drv-pdf-footer-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 24px;
  }
  .drv-pdf-sig-col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-width: 150px;
  }
  .drv-pdf-sig-right {
    align-items: center;
    text-align: center;
    min-width: 150px;
  }
  .drv-pdf-sig-center {
    align-items: center;
    text-align: center;
  }
  .drv-pdf-loc { margin-bottom: 2px; }
  .drv-pdf-sig-role { font-weight: 400; color: #000000; }
  .drv-pdf-sig-space { height: 78px; }
  .drv-pdf-sig-name { font-weight: 700; text-decoration: underline; text-underline-offset: 2px; color: #000000; }
  .drv-pdf-sig-title { font-weight: 400; margin-top: 2px; color: #000000; }
  .drv-section-highlight {
    display: inline-block;
    background: #ffff00 !important;
    color: #000000 !important;
    padding: 1px 6px;
    font-weight: 700;
    border-radius: 2px;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .atk-pr-header {
    padding-bottom: 8px;
    margin-bottom: 12px;
    border-bottom: 1.5px solid #000000;
  }
  .atk-pr-header .drv-pdf-header-lbl {
    width: 136px;
    flex-shrink: 0;
    white-space: nowrap;
  }
  .atk-pr-doc-title {
    font-size: 12.5px;
    font-weight: 700;
    letter-spacing: 0.03em;
    margin: 2px 0 6px;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .atk-pr-sheet .drv-pdf-table { font-size: 9.5px; }
  .atk-pr-sheet .drv-pdf-table th, .atk-pr-sheet .drv-pdf-table td { padding: 6px 8px; }
  .atk-pr-main-sheet {
    padding: 13mm 17mm;
    font-family: Calibri, 'Segoe UI', Arial, sans-serif;
    font-size: 10px;
    line-height: 1.25;
    color: #000000;
  }
  .atk-pr-main-header {
    font-family: Calibri, 'Segoe UI', Arial, sans-serif;
    font-size: 11px;
    font-weight: 400;
    line-height: 1.38;
    text-transform: uppercase;
    color: #000000;
    margin-bottom: 13px;
    padding: 0;
    border: 0;
  }
  .atk-pr-main-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-family: Calibri, 'Segoe UI', Arial, sans-serif;
    font-size: 10px;
    line-height: 1.24;
    color: #000000;
  }
  .atk-pr-main-table th,
  .atk-pr-main-table td {
    border: 1px solid #000000;
    padding: 2.2px 6px;
    vertical-align: middle;
    color: #000000;
    background: #ffffff;
  }
  .atk-pr-main-table thead th {
    background: #b4c6e7 !important;
    font-weight: 700;
    font-size: 10px;
    line-height: 1.22;
    text-align: center;
    padding: 3.5px 5px;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .atk-pr-main-table tbody td {
    font-weight: 400;
  }
  .atk-pr-main-table tfoot th {
    background: #ffffff;
    font-weight: 400;
    text-align: center;
    padding: 2.2px 6px;
  }
  .atk-pr-main-table td.c, .atk-pr-main-table th.c { text-align: center; }
  .atk-pr-main-table td.nowrap { white-space: nowrap; }
  .atk-pr-main-footer {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-top: 14px;
    font-family: Calibri, 'Segoe UI', Arial, sans-serif;
    font-size: 10px;
    line-height: 1.35;
    color: #000000;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .atk-pr-main-footer .drv-pdf-sig-col { min-width: 150px; }
  .atk-pr-main-footer .drv-pdf-loc { margin-bottom: 1px; }
  .atk-pr-main-footer .drv-pdf-sig-space { height: 62px; }
  .atk-pr-main-footer .drv-pdf-sig-name { font-weight: 700; text-decoration: underline; text-underline-offset: 2px; }
  .atk-pr-main-footer .drv-pdf-sig-title { font-weight: 400; margin-top: 1px; }
  .atk-pr-attach-sheet {
    width: 297mm;
    min-height: 210mm;
    max-width: calc(100vw - 32px);
    padding: 10mm 9mm;
    background: #ffffff;
    box-shadow: 0 18px 46px rgba(0,0,0,.38);
    font-size: 8.5px;
    line-height: 1.25;
    color: #000000;
  }
  .atk-pr-attach-sheet .drv-pdf-table { font-size: 8.2px; }
  .atk-pr-attach-sheet .drv-pdf-table th, .atk-pr-attach-sheet .drv-pdf-table td { padding: 4px 5px; }
  .atk-pr-attach-sheet .drv-pdf-table thead { display: table-header-group; }
  .atk-pr-attach-sheet .drv-pdf-table tr { page-break-inside: avoid; break-inside: avoid; }

  .cs-landscape-page {
    width: 297mm;
    min-height: 210mm;
    max-width: calc(100vw - 32px);
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8mm;
    padding: 8mm 8mm;
    background: #ffffff;
    box-shadow: 0 18px 46px rgba(0,0,0,.38);
    align-items: start;
  }
  .cs-sheet-box {
    border: 1px solid #000000;
    padding: 4mm 4mm 5mm;
    background: #ffffff;
    color: #000000;
    font-size: 8.5px;
  }
  .cs-sheet-empty { border: 0; background: transparent; }
  .cs-sheet-title {
    text-align: center;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.02em;
    margin-bottom: 6px;
  }
  .cs-sheet-meta {
    font-size: 8.5px;
    margin-bottom: 6px;
    line-height: 1.4;
  }
  .cs-sheet-meta div span {
    display: inline-block;
    width: 72px;
    font-weight: 700;
  }
  .cs-grid-table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 8px;
    font-variant-numeric: tabular-nums;
    color: #000000;
  }
  .cs-col-vlabel { width: 24px; }
  .cs-col-sec { width: 64px; }
  .cs-col-tot { width: 28px; }
  .cs-grid-table th,
  .cs-grid-table td {
    border: 1px solid #000000;
    padding: 1.5px 2px;
    text-align: center;
    height: 16px;
    color: #000000;
    background: #ffffff;
  }
  .cs-th-waktu { width: 88px; font-weight: 700; }
  .cs-th-day { font-weight: 700; background: #ffffff !important; }
  .cs-th-total { width: 28px; font-weight: 700; }
  .cs-waktu {
    text-align: center !important;
    white-space: nowrap;
    font-weight: 400;
    background: #ffffff;
  }
  .cs-cell { font-weight: 400; }
  .cs-vlabel {
    width: 24px;
    padding: 2px 1px !important;
    background: #ffffff;
    vertical-align: middle;
  }
  .cs-vlabel span {
    display: inline-block;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    font-size: 7px;
    font-weight: 700;
    line-height: 1.1;
    text-align: center;
    white-space: nowrap;
  }
  .cs-sec-label {
    text-align: center !important;
    font-weight: 400;
    width: 50px;
    font-size: 7.5px;
    background: #ffffff;
  }
  .cs-tot-col { background: #ffffff; font-weight: 400; }
  .cs-col-sun { background: #ffff00 !important; }
  .cs-col-hol { background: #fca5a5 !important; }
  .cs-note-row {
    margin-top: 6px;
    font-size: 8px;
    line-height: 1.45;
  }
  .cs-note-row > b {
    display: inline-block;
    width: 44px;
    vertical-align: top;
  }
  .cs-note-grid {
    display: inline-grid;
    grid-template-columns: auto auto;
    column-gap: 24px;
    row-gap: 2px;
    vertical-align: top;
  }
  .cs-sig-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-top: 12px;
    font-size: 8.5px;
  }
  .cs-sig-block { min-width: 120px; }
  .cs-sig-right { text-align: center; }
  .cs-sig-gap { height: 68px; }
  .cs-sig-name { font-weight: 400; text-decoration: underline; text-underline-offset: 2px; color: #000000; }
  .cs-sig-title { font-weight: 700; margin-top: 1px; color: #000000; }

  .stf-pdf-sheet {
    width: 297mm;
    min-height: 210mm;
    max-width: calc(100vw - 32px);
    padding: 10mm 9mm;
    background: #ffffff;
    box-shadow: 0 18px 46px rgba(0,0,0,.38);
    font-size: 9px;
    line-height: 1.25;
    color: #000000;
  }
  .stf-print-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 8px;
    font-variant-numeric: tabular-nums;
    color: #000000;
  }
  .stf-print-table th,
  .stf-print-table td {
    border: 1px solid #000000;
    padding: 3px 3px;
    text-align: center;
    vertical-align: middle;
    color: #000000;
    background: #ffffff;
  }
  .stf-print-table th.l, .stf-print-table td.l { text-align: left; white-space: nowrap; padding: 3px 5px; }
  .stf-print-table th.num, .stf-print-table td.num { text-align: right; white-space: nowrap; padding: 3px 5px; }
  .stf-print-table thead th { font-weight: 700; background: #ffffff; color: #000000; }
  .stf-print-table tfoot th { font-weight: 700; background: #ffffff; color: #000000; }
  .stf-print-sun { background: #fef9c3 !important; }
  .stf-print-hol { background: #fee2e2 !important; }
  .stf-print-table-global thead { display: table-header-group; }
  .stf-print-table-global tfoot { display: table-row-group; }
  .stf-print-table-global tr { page-break-inside: avoid; break-inside: avoid; }
  .stf-print-dept-gap td {
    border-left: 0 !important;
    border-right: 0 !important;
    border-top: 0 !important;
    border-bottom: 1.5px solid #000000 !important;
    height: 6px !important;
    padding: 0 !important;
    background: #ffffff !important;
  }
  .stf-print-dept-sep th {
    background: #f1f5f9 !important;
    text-align: left !important;
    font-weight: 700;
    font-size: 8.2px;
    padding: 4px 6px !important;
    border-top: 1.6px solid #000000 !important;
    letter-spacing: 0.02em;
  }
  .stf-print-dept-meta { font-weight: 400; color: #334155; margin-left: 6px; }
  .stf-pdf-sheet-compact {
    padding: 8mm 7mm;
    font-size: 8px;
  }
  .stf-pdf-sheet-compact .drv-pdf-header {
    margin-bottom: 5px;
    font-size: 9px;
    line-height: 1.3;
  }
  .stf-pdf-sheet-compact .drv-pdf-footer {
    margin-top: 10px;
    font-size: 8.5px;
  }
  .stf-pdf-sheet-compact .drv-pdf-sig-space {
    height: 46px;
  }
  .stf-print-split-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4mm;
    align-items: start;
    width: 100%;
  }
  .stf-print-dept-block {
    margin-bottom: 4px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .stf-print-dept-block .stf-print-dept-sep {
    background: #f1f5f9 !important;
    border: 0.75px solid #000000;
    border-bottom: 0;
    padding: 2.5px 6px;
    font-size: 7.4px;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .stf-print-dept-gap-block {
    margin: 4px 0 3px;
  }
  .stf-print-dept-gap-block .stf-print-dept-gap {
    border-top: 1px solid #000000;
    height: 1px;
  }
  .stf-print-table-ultra {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 6px;
    line-height: 1.12;
    font-variant-numeric: tabular-nums;
    background: #ffffff;
  }
  .stf-print-table-ultra th,
  .stf-print-table-ultra td {
    border: 0.75px solid #000000;
    padding: 1.5px 1.5px;
    text-align: center;
    vertical-align: middle;
    color: #000000;
    background: #ffffff;
    overflow: hidden;
  }
  .stf-print-table-ultra thead th {
    font-weight: 700;
    line-height: 1.15;
    padding: 2px 1.5px;
  }
  .stf-print-table-ultra th.l,
  .stf-print-table-ultra td.l {
    text-align: left;
    padding: 1.5px 3px;
    white-space: normal;
    word-break: break-word;
    line-height: 1.1;
  }
  .stf-print-table-ultra td.nik {
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 5.5px;
  }
  .stf-print-table-ultra td.num,
  .stf-print-table-ultra th.num {
    text-align: right;
    white-space: nowrap;
    padding: 1.5px 2.5px;
  }
  .stf-print-table-ultra small {
    font-size: 5px;
  }
  .stf-p-tap {
    font-size: 4.7px;
    line-height: 1.05;
    letter-spacing: -0.02em;
    white-space: nowrap;
    color: #1e293b;
  }
  .stf-p-eks {
    font-size: 4.9px;
    line-height: 1.05;
    font-weight: 700;
    white-space: nowrap;
  }
  .stf-print-empty-row td {
    height: 16px;
    color: transparent;
  }
  .stf-print-dept-sub th {
    background: #f8fafc !important;
    font-weight: 700;
    font-size: 6px;
    padding: 2px 2.5px !important;
  }
  .stf-print-table th.stf-print-sun,
  .stf-print-table td.stf-print-sun,
  .stf-print-table-ultra th.stf-print-sun,
  .stf-print-table-ultra td.stf-print-sun {
    background: #fef9c3 !important;
    color: #854d0e !important;
  }
  .stf-print-table-ultra td.stf-print-meal-yes {
    background: #f0fdf4 !important;
    color: #065f46 !important;
  }
  .stf-print-table-ultra td.stf-print-meal-ekstra {
    background: #fffbeb !important;
    color: #92400e !important;
  }
  .stf-print-grand-table {
    margin-top: 6px;
    font-size: 7px;
  }
  .stf-print-grand-table th {
    background: #f1f5f9 !important;
    font-weight: 700;
    padding: 3px 6px !important;
    border: 0.75px solid #000000;
  }
  .stf-print-legend {
    margin-top: 8px;
    font-size: 8px;
    color: #000000;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }


  @page drvPortrait { size: A4 portrait; margin: 10mm 8mm; }
  @page atkPrPortrait { size: A4 portrait; margin: 13mm 17mm; }
  @page drvLandscape { size: A4 landscape; margin: 7mm 7mm; }
  @media print {
    html, body { background: #ffffff !important; height: auto !important; overflow: visible !important; }
    .print-app-toolbar { display: none !important; }
    .drv-print-canvas { padding: 0 !important; gap: 0 !important; display: block !important; }
    .drv-pdf-sheet {
      page: drvPortrait;
      width: 100% !important;
      min-height: 0 !important;
      max-width: none !important;
      box-shadow: none !important;
      padding: 0 !important;
      margin: 0 !important;
      page-break-after: always;
      break-after: page;
    }
    .drv-pdf-sheet.atk-pr-main-sheet {
      page: atkPrPortrait;
    }
    .cs-landscape-page {
      page: drvLandscape;
      width: 100% !important;
      min-height: 0 !important;
      max-width: none !important;
      box-shadow: none !important;
      padding: 0 !important;
      margin: 0 !important;
      gap: 6mm !important;
      page-break-after: always;
      break-after: page;
    }
    .stf-pdf-sheet, .atk-pr-attach-sheet {
      page: drvLandscape;
      width: 100% !important;
      min-height: 0 !important;
      max-width: none !important;
      box-shadow: none !important;
      padding: 0 !important;
      margin: 0 !important;
      page-break-after: always;
      break-after: page;
    }
    .drv-pdf-sheet:last-child, .cs-landscape-page:last-child, .stf-pdf-sheet:last-child, .atk-pr-attach-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
  }
`;

export function buildStandalonePrintHtml({ title = 'Cetak Laporan', pagesHtml = '', landscape = false, mixed = false }) {
  const defaultPageRule = mixed
    ? ''
    : `@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: ${landscape ? '7mm 7mm' : '10mm 8mm'}; }`;
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>${esc(title)}</title>
  <style>${STANDALONE_PRINT_CSS}\n${defaultPageRule}</style>
</head>
<body>
  <div class="print-app-toolbar">
    <span class="print-app-toolbar-title">${esc(title)}</span>
    <div class="print-app-toolbar-actions">
      <button type="button" onclick="window.close()">Close</button>
      <button type="button" class="primary" onclick="window.print()">Print / Save PDF ↗</button>
    </div>
  </div>
  <main class="drv-print-canvas">${pagesHtml}</main>
  <script>
    (function () {
      var fontWait = (document.fonts && document.fonts.ready)
        ? document.fonts.ready.catch(function () {})
        : Promise.resolve();
      Promise.race([
        fontWait,
        new Promise(function (resolve) { setTimeout(resolve, 200); })
      ]).then(function () {
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            try { window.print(); } catch (_) {}
          });
        });
      });
    })();
  </script>
</body>
</html>`;
}

// Replicates Cetak Lamaran (printApplication) & Tracking Report (printTrackingReport):
// Opens clean standalone print tab directly with sticky Print/Save PDF toolbar and auto-print,
// falling back to #pkwt-print-stage if browser popup blocker blocks window.open.
export function openDomPrintPreview({ title = 'Cetak Laporan', pagesHtml = '', landscape = false, mixed = false }) {
  const fullHtml = buildStandalonePrintHtml({ title, pagesHtml, landscape, mixed });
  let tab = null;
  try {
    tab = window.open('', '_blank');
  } catch {
    tab = null;
  }

  if (tab && !tab.closed) {
    try {
      tab.document.open();
      tab.document.write(fullHtml);
      tab.document.close();
      tab.document.title = title;
      try { tab.focus(); } catch {}
      return;
    } catch {
      try { tab.close(); } catch {}
    }
  }

  // Fallback to in-page #pkwt-print-stage if popup was blocked
  let stage = document.getElementById('pkwt-print-stage');
  if (!stage) {
    stage = document.createElement('div');
    stage.id = 'pkwt-print-stage';
    document.body.appendChild(stage);
  }
  let pageRule = document.getElementById('ops-dynamic-page-style');
  if (!pageRule) {
    pageRule = document.createElement('style');
    pageRule.id = 'ops-dynamic-page-style';
    document.head.appendChild(pageRule);
  }
  pageRule.textContent = mixed
    ? `@media print {
        @page drvPortrait { size: A4 portrait; margin: 10mm 8mm; }
        @page atkPrPortrait { size: A4 portrait; margin: 13mm 17mm; }
        @page drvLandscape { size: A4 landscape; margin: 7mm 7mm; }
        #pkwt-print-stage .drv-pdf-sheet { page: drvPortrait; }
        #pkwt-print-stage .drv-pdf-sheet.atk-pr-main-sheet { page: atkPrPortrait; }
        #pkwt-print-stage .cs-landscape-page, #pkwt-print-stage .atk-pr-attach-sheet { page: drvLandscape; }
      }`
    : `@media print { @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: ${landscape ? '7mm 7mm' : '10mm 8mm'}; } }`;

  stage.innerHTML = pagesHtml;
  document.body.classList.add('pkwt-printing');

  const cleanup = () => {
    document.body.classList.remove('pkwt-printing');
    stage.innerHTML = '';
    if (pageRule) pageRule.textContent = '';
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(cleanup, 12000);
  requestAnimationFrame(() => {
    setTimeout(() => {
      try { window.print(); } catch {}
    }, 60);
  });
}

export function renderTwoSignatoriesHtml(sig, locationLabel, printDateLabel) {
  const formattedPrintDate = formatDmyDash(printDateLabel, String(printDateLabel || ''));
  return `
    <div class="drv-pdf-footer">
      <div class="drv-pdf-sig-col">
        <div class="drv-pdf-loc">${esc(locationLabel)}, ${esc(formattedPrintDate)}</div>
        <div class="drv-pdf-sig-role">${esc(sig.leftLabel)}</div>
        <div class="drv-pdf-sig-space"></div>
        <div class="drv-pdf-sig-name">${esc(sig.leftName)}</div>
        <div class="drv-pdf-sig-title">${esc(sig.leftTitle)}</div>
      </div>
      <div class="drv-pdf-sig-col drv-pdf-sig-right">
        <div class="drv-pdf-loc">&nbsp;</div>
        <div class="drv-pdf-sig-role">${esc(sig.rightLabel)}</div>
        <div class="drv-pdf-sig-space"></div>
        <div class="drv-pdf-sig-name">${esc(sig.rightName)}</div>
        <div class="drv-pdf-sig-title">${esc(sig.rightTitle)}</div>
      </div>
    </div>
  `;
}

export function renderThreeSignatoriesHtml(sig, locationLabel, printDateLabel) {
  const formattedPrintDate = formatDmyDash(printDateLabel, String(printDateLabel || ''));
  return `
    <div class="drv-pdf-footer drv-pdf-footer-3">
      <div class="drv-pdf-sig-col">
        <div class="drv-pdf-loc">${esc(locationLabel)}, ${esc(formattedPrintDate)}</div>
        <div class="drv-pdf-sig-role">${esc(sig.leftLabel)}</div>
        <div class="drv-pdf-sig-space"></div>
        <div class="drv-pdf-sig-name">${esc(sig.leftName)}</div>
        <div class="drv-pdf-sig-title">${esc(sig.leftTitle)}</div>
      </div>
      <div class="drv-pdf-sig-col drv-pdf-sig-center">
        <div class="drv-pdf-loc">&nbsp;</div>
        <div class="drv-pdf-sig-role">${esc(sig.midLabel)}</div>
        <div class="drv-pdf-sig-space"></div>
        <div class="drv-pdf-sig-name">${esc(sig.midName)}</div>
        <div class="drv-pdf-sig-title">${esc(sig.midTitle)}</div>
      </div>
      <div class="drv-pdf-sig-col drv-pdf-sig-center">
        <div class="drv-pdf-loc">&nbsp;</div>
        <div class="drv-pdf-sig-role">${esc(sig.rightLabel)}</div>
        <div class="drv-pdf-sig-space"></div>
        <div class="drv-pdf-sig-name">${esc(sig.rightName)}</div>
        <div class="drv-pdf-sig-title">${esc(sig.rightTitle)}</div>
      </div>
    </div>
  `;
}

function buildSummaryTableHtml(payroll, { includeFillerRows = true } = {}) {
  const win = payroll.window;
  const rows = payroll.summaryRows;
  const minRows = includeFillerRows ? Math.max(rows.length, 7) : rows.length;
  const fillerCount = Math.max(0, minRows - rows.length);
  const tot = payroll.summaryTotals;

  const bodyRows = rows.map((r, idx) => `
    <tr>
      <td class="c">${idx + 1}</td>
      <td class="nowrap">${esc(r.driver_name)}</td>
      <td class="c nowrap">${esc(r.employee_no)}</td>
      <td class="num">${fmtRpCell(r.monthlyWage)}</td>
      <td class="c">${fmtFixed1(r.presentDays)}</td>
      <td class="c">${fmtFixed1(r.overtimeHours)}</td>
      <td class="num">${fmtRpCell(r.normalPay)}</td>
      <td class="num">${fmtRpCell(r.overtimePay)}</td>
      <td class="num">${fmtRpCell(r.priorShortfall)}</td>
      <td class="num">${fmtRpCell(r.grossPay)}</td>
      <td class="num">${fmtRpCell(r.bpjsDeduction)}</td>
      <td class="num">${fmtRpCell(r.netPay)}</td>
    </tr>
  `).join('') + Array.from({ length: fillerCount }, () => `
    <tr class="drv-empty-row">
      <td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td>
    </tr>
  `).join('');

  return `
    <table class="drv-pdf-table drv-pdf-table-summary">
      <thead>
        <tr>
          <th rowspan="3" style="width:24px">NO</th>
          <th rowspan="3">NAMA</th>
          <th rowspan="3" style="width:66px">NIK</th>
          <th rowspan="3" style="width:76px">UPAH PER<br>BULAN</th>
          <th colspan="4">${esc(win.headerLabel)}</th>
          <th rowspan="3" style="width:88px">KEKURANGAN<br>GAJI PERIODE LALU</th>
          <th rowspan="3" style="width:78px">UPAH BRUTO</th>
          <th rowspan="3" style="width:74px">JUMLAH<br>POT. BPJS</th>
          <th rowspan="3" style="width:78px">UPAH NETTO</th>
        </tr>
        <tr>
          <th colspan="2">TOTAL</th>
          <th colspan="2">TOTAL UPAH</th>
        </tr>
        <tr>
          <th style="width:42px">HADIR</th>
          <th style="width:48px">LEMBUR</th>
          <th style="width:76px">HADIR (RP)</th>
          <th style="width:76px">LEMBUR</th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
      <tfoot>
        <tr>
          <th colspan="4" class="c">TOTAL</th>
          <th class="c">${fmtFixed1(tot.presentDays)}</th>
          <th class="c">${fmtFixed1(tot.overtimeHours)}</th>
          <th class="num">${fmtRpCell(tot.normalPay, true)}</th>
          <th class="num">${fmtRpCell(tot.overtimePay, true)}</th>
          <th class="num">${fmtRpCell(tot.priorShortfall, true)}</th>
          <th class="num">${fmtRpCell(tot.grossPay, true)}</th>
          <th class="num">${fmtRpCell(tot.bpjsDeduction, true)}</th>
          <th class="num">${fmtRpCell(tot.netPay, true)}</th>
        </tr>
      </tfoot>
    </table>
  `;
}

export function buildSummaryPdfSheetHtml(payroll, settings) {
  const drvCfg = settings.driver;
  const win = payroll.window;
  const hlBg = drvCfg.sectionHighlightColor !== '' ? (drvCfg.sectionHighlightColor || '#ffff00') : '';
  const summaryLabel = hlBg
    ? `<span class="drv-section-highlight" style="background:${esc(hlBg)} !important">SUMMARY</span>`
    : 'SUMMARY';
  return `
    <div class="drv-pdf-sheet pkwt-print-sheet">
      <div class="drv-pdf-header">
        <div>PT. MITRA BINAMANDIRI MAKMUR</div>
        <div>DRIVER COST SUMMARY</div>
        <div>${summaryLabel}</div>
        <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${esc(win.headerLabel)}</div>
      </div>
      ${buildSummaryTableHtml(payroll, { includeFillerRows: true })}
      ${renderTwoSignatoriesHtml(drvCfg.signatories.summary, drvCfg.reportLocationLabel, win.printDateLabel)}
    </div>
  `;
}

function buildDeptTableHtml(sectionName, payroll, { includeFillerRows = true } = {}) {
  const win = payroll.window;
  const rows = payroll.deptTables[sectionName] || [];
  const tot = payroll.deptTotals[sectionName] || { presentDays: 0, normalHours: 0, overtimeHours: 0, normalPay: 0, overtimePay: 0, priorShortfall: 0, grossPay: 0 };
  const minRows = includeFillerRows ? Math.max(rows.length, 6) : Math.max(rows.length, 1);
  const fillerCount = Math.max(0, minRows - rows.length);

  const bodyRows = rows.map((r, idx) => `
    <tr>
      <td class="c">${idx + 1}</td>
      <td class="nowrap">${esc(r.driver_name)}</td>
      <td class="c nowrap">${esc(r.employee_no)}</td>
      <td class="c">${fmtFixed1(r.presentDays)}</td>
      <td class="c">${fmtFixed1(r.overtimeHours)}</td>
      <td class="num">${fmtRpCell(r.normalPay)}</td>
      <td class="num">${fmtRpCell(r.overtimePay)}</td>
      <td class="num">${fmtRpCell(r.priorShortfall)}</td>
      <td class="num">${fmtRpCell(r.grossPay)}</td>
    </tr>
  `).join('') + Array.from({ length: fillerCount }, () => `
    <tr class="drv-empty-row">
      <td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td>
    </tr>
  `).join('');

  return `
    <table class="drv-pdf-table drv-pdf-table-dept">
      <thead>
        <tr>
          <th rowspan="3" style="width:26px">NO</th>
          <th rowspan="3">NAMA</th>
          <th rowspan="3" style="width:76px">NIK</th>
          <th colspan="4">${esc(win.headerLabel)}</th>
          <th rowspan="3" style="width:98px">KEKURANGAN<br>GAJI PERIODE LALU</th>
          <th rowspan="3" style="width:88px">UPAH BRUTO</th>
        </tr>
        <tr>
          <th colspan="2">TOTAL</th>
          <th colspan="2">TOTAL UPAH</th>
        </tr>
        <tr>
          <th style="width:52px">HADIR</th>
          <th style="width:58px">LEMBUR</th>
          <th style="width:86px">HADIR (RP)</th>
          <th style="width:86px">LEMBUR (RP)</th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
      <tfoot>
        <tr>
          <th colspan="3" class="c">TOTAL</th>
          <th class="c">${fmtFixed1(tot.presentDays)}</th>
          <th class="c">${fmtFixed1(tot.overtimeHours)}</th>
          <th class="num">${fmtRpCell(tot.normalPay, true)}</th>
          <th class="num">${fmtRpCell(tot.overtimePay, true)}</th>
          <th class="num">${fmtRpCell(tot.priorShortfall, true)}</th>
          <th class="num">${fmtRpCell(tot.grossPay, true)}</th>
        </tr>
      </tfoot>
    </table>
  `;
}

export function buildDeptPdfSheetHtml(sectionName, payroll, settings) {
  const drvCfg = settings.driver;
  const win = payroll.window;
  const key = String(sectionName || '').trim().toLowerCase();
  const sigKey = ['support', 'indoor', 'outdoor', 'radin'].includes(key) ? key : 'support';
  const sectionSig = drvCfg.signatories?.[sigKey] || drvCfg.signatories?.department || drvCfg.signatories?.radin;
  const hlBg = drvCfg.sectionHighlightColor !== '' ? (drvCfg.sectionHighlightColor || '#ffff00') : '';
  const secLabel = hlBg
    ? `<span class="drv-section-highlight" style="background:${esc(hlBg)} !important">${esc(sectionName.toUpperCase())}</span>`
    : esc(sectionName.toUpperCase());
  return `
    <div class="drv-pdf-sheet pkwt-print-sheet">
      <div class="drv-pdf-header">
        <div>PT. MITRA BINAMANDIRI MAKMUR</div>
        <div>DRIVER COST SUMMARY</div>
        <div>${secLabel}</div>
        <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${esc(win.headerLabel)}</div>
      </div>
      ${buildDeptTableHtml(sectionName, payroll, { includeFillerRows: true })}
      ${renderThreeSignatoriesHtml(sectionSig, drvCfg.reportLocationLabel, win.printDateLabel)}
    </div>
  `;
}

function buildSingleChecksheetCardHtml(cs, settings, { forPrint = true } = {}) {
  const sig = settings.driver.signatories.checksheet;
  const colClass = mark => (mark === 'yellow' ? 'cs-col-sun' : (mark === 'red' ? 'cs-col-hol' : ''));
  const dayCount = cs.dayMeta.length;

  const slotRowsHtml = cs.timeRows.map(tr => `
    <tr>
      <td colspan="2" class="cs-waktu">${esc(tr.label)}</td>
      ${tr.cells.map((code, i) => `<td class="cs-cell ${colClass(cs.dayMeta[i]?.colorMark)}">${esc(code)}</td>`).join('')}
      <td class="cs-total-blank"></td>
    </tr>
  `).join('');

  const normalRowsHtml = cs.normalRows.map((nr, idx) => `
    <tr>
      ${idx === 0 ? `<td rowspan="${cs.normalRows.length}" class="cs-vlabel"><span>TOTAL JAM<br>NORMAL</span></td>` : ''}
      <td class="cs-sec-label">${esc(nr.label)}</td>
      ${nr.dailyValues.map((v, i) => `<td class="cs-cell ${colClass(cs.dayMeta[i]?.colorMark)}">${v > 0 ? esc(fmtNum(v, 2)) : ''}</td>`).join('')}
      <td class="cs-cell cs-tot-col">${esc(fmtNum(nr.total, 2) || '0')}</td>
    </tr>
  `).join('');

  const otRowsHtml = cs.overtimeRows.map((or, idx) => `
    <tr>
      ${idx === 0 ? `<td rowspan="${cs.overtimeRows.length}" class="cs-vlabel"><span>TOTAL<br>LEMBUR</span></td>` : ''}
      <td class="cs-sec-label">${esc(or.label)}</td>
      ${or.dailyValues.map((v, i) => `<td class="cs-cell ${colClass(cs.dayMeta[i]?.colorMark)}">${v > 0 ? esc(fmtNum(v, 2)) : ''}</td>`).join('')}
      <td class="cs-cell cs-tot-col">${esc(fmtNum(or.total, 2) || '0')}</td>
    </tr>
  `).join('');

  const plottingOpts = getDriverPlottingOptions(settings);
  const noteItemsHtml = plottingOpts.map(p => `<span>${esc(p.code)} = ${esc(p.section.toUpperCase())}</span>`).join('');
  const footerPrintHtml = forPrint ? `
      <div class="cs-note-row">
        <b>NOTE :</b>
        <div class="cs-note-grid">
          ${noteItemsHtml}
        </div>
      </div>
      <div class="cs-sig-row">
        <div class="cs-sig-block">
          <div class="cs-sig-role">${esc(sig.leftLabel)}</div>
          <div class="cs-sig-gap"></div>
          <div class="cs-sig-name">${esc(sig.leftName)}</div>
          <div class="cs-sig-title">${esc(sig.leftTitle)}</div>
        </div>
        <div class="cs-sig-block cs-sig-right">
          <div class="cs-sig-role">${esc(sig.rightLabel)}</div>
          <div class="cs-sig-gap"></div>
          <div class="cs-sig-name">${esc(sig.rightName)}</div>
          <div class="cs-sig-title">${esc(sig.rightTitle)}</div>
        </div>
      </div>
  ` : '';

  const csNk = compactNik(cs.driver?.employee_no || '');
  const csMonths = Array.isArray(cs.periodWindow?.months) && cs.periodWindow.months.length
    ? cs.periodWindow.months
    : (cs.periodWindow?.monthKey ? [cs.periodWindow.monthKey] : []);
  const csConflict = (!forPrint && csNk && csMonths.length)
    ? csMonths.map(ym => getOutboxConflict(`drv_cs::${csNk}::${ym}`)).find(Boolean) || null
    : null;
  const csConflictHtml = csConflict
    ? ` <button type="button" class="ops-cell-conflict" data-cs-conflict-key="${esc(csConflict.opKey)}" title="Konflik perubahan Time Checksheet — klik untuk selesaikan" aria-label="Konflik Time Checksheet">!</button>`
    : '';

  return `
    <div class="cs-sheet-box${forPrint ? '' : ' is-interactive'}"${forPrint ? '' : ` data-cs-nik="${esc(cs.driver.employee_no)}" tabindex="0" role="button" title="Klik untuk edit Time Checksheet"`}>
      <div class="cs-sheet-title">TIME CHECKSHEET SOPIR${!forPrint && cs.hasManualOverrides ? ' <span class="cs-edited-dot">· Manual</span>' : ''}${csConflictHtml}</div>
      <div class="cs-sheet-meta">
        <div><span>NAMA SOPIR</span>: ${esc(cs.driver.full_name)}</div>
        <div><span>PERIODE</span>: ${esc(cs.periodWindow.checksheetLabel)}</div>
      </div>
      <table class="cs-grid-table">
        <colgroup>
          <col class="cs-col-vlabel">
          <col class="cs-col-sec">
          ${cs.dayMeta.map(() => '<col class="cs-col-day">').join('')}
          <col class="cs-col-tot">
        </colgroup>
        <thead>
          <tr>
            <th rowspan="2" colspan="2" class="cs-th-waktu">WAKTU</th>
            <th colspan="${dayCount}">TANGGAL</th>
            <th rowspan="2" class="cs-th-total">TOTAL</th>
          </tr>
          <tr>
            ${cs.dayMeta.map(d => `<th class="cs-th-day">${d.dayNum}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${slotRowsHtml}
          ${normalRowsHtml}
          ${otRowsHtml}
        </tbody>
      </table>
      ${footerPrintHtml}
    </div>
  `;
}

function openDriverChecksheetEditModal({
  cs,
  settings,
  existingEmpOverrides = {},
  onSave
}) {
  document.getElementById('drv-cs-edit-modal')?.remove();
  const baseCs = cs;
  const rawCs = baseCs._raw || baseCs;
  const nk = compactNik(baseCs.driver.employee_no);
  const plottingOpts = getDriverPlottingOptions(settings);
  const validCodes = plottingOpts.map(p => p.code);
  const maxCodeLen = Math.max(1, ...validCodes.map(c => c.length));
  const noteItemsHtml = plottingOpts.map(p => `<span>${esc(p.code)} = ${esc(p.section.toUpperCase())}</span>`).join('');
  const draftEmpOv = JSON.parse(JSON.stringify(existingEmpOverrides && typeof existingEmpOverrides === 'object' ? existingEmpOverrides : {}));

  const modal = document.createElement('div');
  modal.id = 'drv-cs-edit-modal';
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <section class="employee-modal-card cs-edit-modal-card" role="dialog" aria-modal="true" aria-labelledby="drv-cs-edit-title">
      <div class="employee-modal-head">
        <div>
          <h2 id="drv-cs-edit-title">Edit Time Checksheet — ${esc(baseCs.driver.full_name)}</h2>
        </div>
        <button type="button" class="modal-close" id="drv-cs-edit-close" aria-label="Tutup">&times;</button>
      </div>
      <div id="drv-cs-edit-body" class="cs-edit-body"></div>
      <div id="drv-cs-edit-err" class="form-error" role="alert" style="margin-top:4px;min-height:0"></div>
      <div class="employee-modal-actions" style="justify-content:space-between;margin-top:8px">
        <button type="button" class="btn btn-secondary" id="drv-cs-edit-reset">Reset Periode Ini</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-secondary" id="drv-cs-edit-cancel">Batal</button>
          <button type="button" class="btn btn-primary" id="drv-cs-edit-save">Simpan</button>
        </div>
      </div>
    </section>
  `;
  document.body.appendChild(modal);

  const colClass = mark => (mark === 'yellow' ? 'cs-col-sun' : (mark === 'red' ? 'cs-col-hol' : ''));
  const bodyEl = modal.querySelector('#drv-cs-edit-body');

  const computePreview = () => applyDriverChecksheetOverrides(rawCs, { [nk]: draftEmpOv }, settings);

  const buildInitialGrid = () => {
    const editableMask = rawCs.editableMask || null;
    const dayWindows = rawCs.dayWindows || [];
    const previewCs = computePreview();
    const dayCount = previewCs.dayMeta.length;

    const slotRowsHtml = previewCs.timeRows.map((tr, rIdx) => `
      <tr>
        <td colspan="2" class="cs-waktu">${esc(tr.label)}</td>
        ${tr.cells.map((code, i) => {
          const dateStr = previewCs.dayMeta[i]?.dateStr || '';
          const mark = colClass(previewCs.dayMeta[i]?.colorMark);
          const dayWin = dayWindows[i] || { hasAttendance: false, effectiveIn: '', effectiveOut: '' };
          const isEditable = Array.isArray(editableMask?.[rIdx]) ? Boolean(editableMask[rIdx][i]) : true;
          if (!isEditable) {
            const lockTitle = dayWin.hasAttendance
              ? `${dayWin.effectiveIn}–${dayWin.effectiveOut}`
              : `${formatDmyDash(dateStr)}`;
            return `<td class="cs-cell ${mark} cs-cell-locked" title="${esc(lockTitle)}"><span class="cs-edit-cell-locked" aria-hidden="true"></span></td>`;
          }
          const normCode = normalizeDriverChecksheetCode(code, settings);
          const isAnchor = Boolean(previewCs.anchorMask?.[rIdx]?.[i]);
          return `<td class="cs-cell ${mark}${isAnchor ? ' cs-cell-overridden' : ''}"><input type="text" maxlength="${maxCodeLen}" autocomplete="off" spellcheck="false" class="cs-edit-cell-input" data-slot-id="${esc(tr.id)}" data-slot-idx="${rIdx}" data-day-idx="${i}" data-date-str="${esc(dateStr)}" value="${esc(normCode)}" aria-label="${esc(tr.label)} ${esc(formatDmyDash(dateStr))}" title="${esc(tr.label)} · ${esc(formatDmyDash(dateStr))} (${esc(dayWin.effectiveIn)}–${esc(dayWin.effectiveOut)})"></td>`;
        }).join('')}
        <td class="cs-total-blank"></td>
      </tr>
    `).join('');

    const normalRowsHtml = previewCs.normalRows.map((nr, idx) => `
      <tr>
        ${idx === 0 ? `<td rowspan="${previewCs.normalRows.length}" class="cs-vlabel"><span>TOTAL JAM<br>NORMAL</span></td>` : ''}
        <td class="cs-sec-label">${esc(nr.label)}</td>
        ${nr.dailyValues.map((v, i) => `<td class="cs-cell ${colClass(previewCs.dayMeta[i]?.colorMark)}" data-cs-norm-sec="${esc(nr.section)}" data-cs-day="${i}">${v > 0 ? esc(fmtNum(v, 2)) : ''}</td>`).join('')}
        <td class="cs-cell cs-tot-col" data-cs-norm-tot="${esc(nr.section)}">${esc(fmtNum(nr.total, 2) || '0')}</td>
      </tr>
    `).join('');

    const otRowsHtml = previewCs.overtimeRows.map((or, idx) => `
      <tr>
        ${idx === 0 ? `<td rowspan="${previewCs.overtimeRows.length}" class="cs-vlabel"><span>TOTAL<br>LEMBUR</span></td>` : ''}
        <td class="cs-sec-label">${esc(or.label)}</td>
        ${or.dailyValues.map((v, i) => `<td class="cs-cell ${colClass(previewCs.dayMeta[i]?.colorMark)}" data-cs-ot-sec="${esc(or.section)}" data-cs-day="${i}">${v > 0 ? esc(fmtNum(v, 2)) : ''}</td>`).join('')}
        <td class="cs-cell cs-tot-col" data-cs-ot-tot="${esc(or.section)}">${esc(fmtNum(or.total, 2) || '0')}</td>
      </tr>
    `).join('');

    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="cs-sheet-box is-modal-editor">
          <div class="cs-sheet-title">TIME CHECKSHEET SOPIR</div>
          <div class="cs-sheet-meta">
            <div><span>NAMA SOPIR</span>: ${esc(previewCs.driver.full_name)}</div>
            <div><span>PERIODE</span>: ${esc(previewCs.periodWindow.checksheetLabel)}</div>
          </div>
          <table class="cs-grid-table" data-no-filter="true">
            <colgroup>
              <col class="cs-col-vlabel">
              <col class="cs-col-sec">
              ${previewCs.dayMeta.map(() => '<col class="cs-col-day">').join('')}
              <col class="cs-col-tot">
            </colgroup>
            <thead>
              <tr>
                <th rowspan="2" colspan="2" class="cs-th-waktu">WAKTU</th>
                <th colspan="${dayCount}">TANGGAL</th>
                <th rowspan="2" class="cs-th-total">TOTAL</th>
              </tr>
              <tr>
                ${previewCs.dayMeta.map((d, i) => {
                  const dayWin = dayWindows[i] || { hasAttendance: false, effectiveIn: '', effectiveOut: '' };
                  const hdrTitle = dayWin.hasAttendance
                    ? `${formatDmyDash(d.dateStr)} · ${dayWin.effectiveIn}–${dayWin.effectiveOut}`
                    : `${formatDmyDash(d.dateStr)}`;
                  return `<th class="cs-th-day${dayWin.hasAttendance ? '' : ' cs-th-day-locked'}" title="${esc(hdrTitle)}">${d.dayNum}</th>`;
                }).join('')}
              </tr>
            </thead>
            <tbody>
              ${slotRowsHtml}
              ${normalRowsHtml}
              ${otRowsHtml}
            </tbody>
          </table>
          <div class="cs-note-row">
            <b>NOTE :</b>
            <div class="cs-note-grid">
              ${noteItemsHtml}
            </div>
          </div>
        </div>
      `;
    }
  };

  const syncGridDom = ({ skipInput = null } = {}) => {
    if (!bodyEl) return;
    const previewCs = computePreview();

    bodyEl.querySelectorAll('.cs-edit-cell-input').forEach(inp => {
      const rIdx = Number(inp.dataset.slotIdx);
      const dIdx = Number(inp.dataset.dayIdx);
      const normCode = normalizeDriverChecksheetCode(previewCs.timeRows[rIdx]?.cells?.[dIdx], settings);
      const isAnchor = Boolean(previewCs.anchorMask?.[rIdx]?.[dIdx]);
      if (inp !== skipInput) {
        inp.value = normCode;
      }
      inp.closest('td')?.classList.toggle('cs-cell-overridden', isAnchor);
    });

    previewCs.normalRows.forEach(nr => {
      nr.dailyValues.forEach((v, i) => {
        const cell = bodyEl.querySelector(`[data-cs-norm-sec="${CSS.escape(nr.section)}"][data-cs-day="${i}"]`);
        if (cell) cell.textContent = v > 0 ? fmtNum(v, 2) : '';
      });
      const totCell = bodyEl.querySelector(`[data-cs-norm-tot="${CSS.escape(nr.section)}"]`);
      if (totCell) totCell.textContent = fmtNum(nr.total, 2) || '0';
    });

    previewCs.overtimeRows.forEach(or => {
      or.dailyValues.forEach((v, i) => {
        const cell = bodyEl.querySelector(`[data-cs-ot-sec="${CSS.escape(or.section)}"][data-cs-day="${i}"]`);
        if (cell) cell.textContent = v > 0 ? fmtNum(v, 2) : '';
      });
      const totCell = bodyEl.querySelector(`[data-cs-ot-tot="${CSS.escape(or.section)}"]`);
      if (totCell) totCell.textContent = fmtNum(or.total, 2) || '0';
    });
  };

  const setAnchor = (dateStr, slotId, code) => {
    if (!dateStr || !slotId) return;
    draftEmpOv[dateStr] ||= {};
    draftEmpOv[dateStr][slotId] = code;
  };

  const clearAnchor = (dateStr, slotId) => {
    if (!dateStr || !slotId || !draftEmpOv[dateStr]) return;
    delete draftEmpOv[dateStr][slotId];
    if (!Object.keys(draftEmpOv[dateStr]).length) {
      delete draftEmpOv[dateStr];
    }
  };

  const focusCell = (rIdx, dIdx) => {
    const inp = bodyEl?.querySelector(`.cs-edit-cell-input[data-slot-idx="${rIdx}"][data-day-idx="${dIdx}"]`);
    if (inp) {
      inp.focus();
      inp.select();
      return true;
    }
    return false;
  };

  const moveFocus = (fromInp, dr, dc, wrap = false) => {
    if (!bodyEl) return;
    const allInputs = Array.from(bodyEl.querySelectorAll('.cs-edit-cell-input'));
    if (!allInputs.length) return;
    const curR = Number(fromInp.dataset.slotIdx);
    const curD = Number(fromInp.dataset.dayIdx);
    if (wrap) {
      const idx = allInputs.indexOf(fromInp);
      const step = dc >= 0 ? 1 : -1;
      const next = allInputs[(idx + step + allInputs.length) % allInputs.length];
      if (next) {
        next.focus();
        next.select();
      }
      return;
    }
    if (dr !== 0) {
      const candidates = allInputs
        .map(el => ({ el, r: Number(el.dataset.slotIdx), d: Number(el.dataset.dayIdx) }))
        .filter(x => x.d === curD && (dr > 0 ? x.r > curR : x.r < curR))
        .sort((a, b) => (dr > 0 ? a.r - b.r : b.r - a.r));
      if (candidates[0]) {
        candidates[0].el.focus();
        candidates[0].el.select();
      }
      return;
    }
    if (dc !== 0) {
      const candidates = allInputs
        .map(el => ({ el, r: Number(el.dataset.slotIdx), d: Number(el.dataset.dayIdx) }))
        .filter(x => x.r === curR && (dc > 0 ? x.d > curD : x.d < curD))
        .sort((a, b) => (dc > 0 ? a.d - b.d : b.d - a.d));
      if (candidates[0]) {
        candidates[0].el.focus();
        candidates[0].el.select();
      }
    }
  };

  buildInitialGrid();

  const closeModal = () => {
    document.removeEventListener('keydown', onEsc);
    modal.remove();
  };
  const onEsc = e => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onEsc);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  modal.querySelector('#drv-cs-edit-close')?.addEventListener('click', closeModal);
  modal.querySelector('#drv-cs-edit-cancel')?.addEventListener('click', closeModal);

  bodyEl?.addEventListener('focusin', e => {
    const inp = e.target.closest('.cs-edit-cell-input');
    if (inp) inp.select();
  });

  bodyEl?.addEventListener('keydown', e => {
    const inp = e.target.closest('.cs-edit-cell-input');
    if (!inp) return;
    const slotId = inp.dataset.slotId;
    const dateStr = inp.dataset.dateStr;

    if (e.key === 'Enter') {
      e.preventDefault();
      moveFocus(inp, e.shiftKey ? -1 : 1, 0, false);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      moveFocus(inp, 0, e.shiftKey ? -1 : 1, true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveFocus(inp, 1, 0, false);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveFocus(inp, -1, 0, false);
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveFocus(inp, 0, 1, false);
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveFocus(inp, 0, -1, false);
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      clearAnchor(dateStr, slotId);
      syncGridDom();
      inp.select();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      const ch = e.key.toUpperCase();
      if (maxCodeLen === 1) {
        e.preventDefault();
        if (validCodes.includes(ch)) {
          setAnchor(dateStr, slotId, ch);
          syncGridDom();
          inp.select();
        }
      } else {
        if (!/[A-Z0-9]/.test(ch)) {
          e.preventDefault();
        }
      }
    }
  });

  bodyEl?.addEventListener('input', e => {
    const inp = e.target.closest('.cs-edit-cell-input');
    if (!inp) return;
    const slotId = inp.dataset.slotId;
    const dateStr = inp.dataset.dateStr;
    const clean = String(inp.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, maxCodeLen);
    inp.value = clean;
    if (!clean) {
      clearAnchor(dateStr, slotId);
      syncGridDom();
      return;
    }
    if (validCodes.includes(clean)) {
      setAnchor(dateStr, slotId, clean);
      syncGridDom({ skipInput: maxCodeLen > 1 ? inp : null });
      if (maxCodeLen === 1) inp.select();
      return;
    }
    if (maxCodeLen > 1 && validCodes.some(c => c.startsWith(clean))) {
      return;
    }
    syncGridDom();
    inp.select();
  });

  bodyEl?.addEventListener('blur', e => {
    const inp = e.target.closest('.cs-edit-cell-input');
    if (!inp) return;
    syncGridDom();
  }, true);

  modal.querySelector('#drv-cs-edit-reset')?.addEventListener('click', () => {
    for (const m of baseCs.dayMeta || []) {
      if (m?.dateStr) delete draftEmpOv[m.dateStr];
    }
    syncGridDom();
    const first = bodyEl?.querySelector('.cs-edit-cell-input');
    if (first) {
      const r = Number(first.dataset.slotIdx);
      const d = Number(first.dataset.dayIdx);
      focusCell(r, d);
    }
  });

  modal.querySelector('#drv-cs-edit-save')?.addEventListener('click', async () => {
    const saveBtn = modal.querySelector('#drv-cs-edit-save');
    const errEl = modal.querySelector('#drv-cs-edit-err');
    if (errEl) errEl.textContent = '';
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Menyimpan…';
    }
    try {
      await onSave(draftEmpOv);
      closeModal();
    } catch (err) {
      if (errEl) errEl.textContent = formatAppError(err, 'Gagal menyimpan Time Checksheet.');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Simpan';
      }
    }
  });
}

export function buildChecksheetsPrintHtml(checksheets, settings) {
  const pairs = [];
  for (let i = 0; i < checksheets.length; i += 2) {
    const a = buildSingleChecksheetCardHtml(checksheets[i], settings, { forPrint: true });
    const b = checksheets[i + 1] ? buildSingleChecksheetCardHtml(checksheets[i + 1], settings, { forPrint: true }) : '<div class="cs-sheet-box cs-sheet-empty"></div>';
    pairs.push(`<div class="cs-landscape-page pkwt-print-sheet">${a}${b}</div>`);
  }
  return pairs.join('');
}

export async function renderDriverReportsView(host, ctx, helpers) {
  const {
    loadOpsState,
    saveDemoOpsState,
    invalidateOpsDomain,
    invalidateOpsStateCache,
    syncOpsStateCache,
    getOrComputeDriverPayrollCached,
    invalidateDriverPayrollCache,
    broadcastCacheInvalidation,
    getAllKnownEmployees,
    showInlineBanner,
    exportSheetXlsx,
    mountOpsModal,
    DRIVER_ADJUSTMENTS_KEY,
    DRIVER_CHECKSHEET_OVERRIDES_KEY = DEFAULT_CS_OVERRIDES_KEY,
    mode = ''
  } = helpers;

  const forcedMode = mode === 'upah' || mode === 'checksheet' ? mode : '';
  const isSingleReportMode = Boolean(forcedMode);
  const forceRefresh = host.dataset.drvForceRefresh === '1';
  delete host.dataset.drvForceRefresh;
  const monthKeyEarly = host.dataset.drvRepMonth || getLocalCurrentMonthKey();
  const halfEarlyRaw = host.dataset.drvRepHalf || getCurrentDriverHalfPeriod();
  const customStartEarly = host.dataset.drvCustomStart || '';
  const customEndEarly = host.dataset.drvCustomEnd || '';
  const earlyWin = getDriverPeriodWindow(monthKeyEarly, halfEarlyRaw, customStartEarly, customEndEarly);
  const revStartIso = earlyWin.startDate || '';
  const revEndIso = earlyWin.endDate || '';
  const liveReviewsPromise = (!ctx.isDemoMode && ctx.supabase && revStartIso && revEndIso)
    ? Promise.resolve(
        ctx.supabase.from('staff_attendance_reviews').select('*').gte('work_date', revStartIso).lte('work_date', revEndIso)
      ).catch(() => null)
    : Promise.resolve(null);
  const [state, , liveRevRes] = await Promise.all([
    loadOpsState(ctx, forceRefresh, { domain: 'driver', includeRawEvents: true }),
    loadOutboxQueue().catch(() => []),
    liveReviewsPromise
  ]);
  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
  const mergeStaffReviewRows = (existing = [], incoming = []) => {
    const map = new Map();
    const put = r => {
      if (!r || !r.employee_no || !r.work_date) return;
      const k = `${compactNik(r.employee_no)}|${r.work_date}`;
      const prev = map.get(k);
      const prevTs = String(prev?.confirmed_at || prev?.updated_at || '');
      const nextTs = String(r?.confirmed_at || r?.updated_at || '');
      if (!prev || Boolean(r.is_confirmed) > Boolean(prev.is_confirmed) || nextTs >= prevTs) {
        map.set(k, r);
      }
    };
    (existing || []).forEach(put);
    (incoming || []).forEach(put);
    return [...map.values()];
  };
  if (Array.isArray(liveRevRes?.data) && (forceRefresh || !Array.isArray(state.staffReviews) || !state.staffReviews.length || liveRevRes.data.length >= state.staffReviews.length)) {
    state.staffReviews = mergeStaffReviewRows(state.staffReviews, liveRevRes.data);
  }
  const coveredReviewRanges = [];
  if (!ctx.isDemoMode && ctx.supabase && revStartIso && revEndIso && liveRevRes && !liveRevRes.error) {
    coveredReviewRanges.push({ startDate: revStartIso, endDate: revEndIso });
  }
  const ensureReviewsLoadedForWindow = async winObj => {
    if (ctx.isDemoMode || !ctx.supabase || !winObj?.startDate || !winObj?.endDate) return;
    const covered = coveredReviewRanges.some(r => r.startDate <= winObj.startDate && r.endDate >= winObj.endDate);
    if (covered) return;
    try {
      const res = await ctx.supabase
        .from('staff_attendance_reviews')
        .select('*')
        .gte('work_date', winObj.startDate)
        .lte('work_date', winObj.endDate);
      if (Array.isArray(res?.data)) {
        state.staffReviews = mergeStaffReviewRows(state.staffReviews, res.data);
        coveredReviewRanges.push({ startDate: winObj.startDate, endDate: winObj.endDate });
      }
    } catch {}
  };

  if (!ctx.isDemoMode && ctx.supabase && state.driverChecksheetOverrides == null) {
    const csPrefix = `${DRIVER_CHECKSHEET_OVERRIDES_KEY}::`;
    try {
      const legacyQ = ctx.supabase
        .from('portal_settings')
        .select('key,value,updated_at')
        .eq('key', DRIVER_CHECKSHEET_OVERRIDES_KEY)
        .maybeSingle();
      const monthQ = ctx.supabase.from('portal_settings').select('key,value,updated_at');
      const monthPromise = typeof monthQ?.like === 'function'
        ? Promise.resolve(monthQ.like('key', `${csPrefix}%`)).catch(() => null)
        : Promise.resolve(null);
      const [csRowRes, csMonthsRes] = await Promise.race([
        Promise.all([Promise.resolve(legacyQ).catch(() => null), monthPromise]),
        new Promise(resolve => setTimeout(() => resolve([null, null]), 8000))
      ]);
      const merged = {};
      if (!state._settingsUpdatedAt || typeof state._settingsUpdatedAt !== 'object') {
        state._settingsUpdatedAt = {};
      }
      const mergeInto = src => {
        if (!src || typeof src !== 'object') return;
        for (const [empNik, dtMap] of Object.entries(src)) {
          if (!empNik || !dtMap || typeof dtMap !== 'object') continue;
          if (!merged[empNik]) merged[empNik] = {};
          for (const [dk, slotObj] of Object.entries(dtMap)) {
            if (dk && slotObj && typeof slotObj === 'object' && Object.keys(slotObj).length) {
              merged[empNik][dk] = { ...(merged[empNik][dk] || {}), ...slotObj };
            }
          }
        }
      };
      if (csRowRes?.data?.value) {
        if (csRowRes.data.key && csRowRes.data.updated_at) state._settingsUpdatedAt[csRowRes.data.key] = String(csRowRes.data.updated_at);
        mergeInto(csRowRes.data.value);
      }
      for (const row of Array.isArray(csMonthsRes?.data) ? csMonthsRes.data : []) {
        if (row?.key && row?.updated_at) state._settingsUpdatedAt[row.key] = String(row.updated_at);
        if (row?.value) mergeInto(row.value);
      }
      state.driverChecksheetOverrides = merged;
    } catch {
      state.driverChecksheetOverrides = state.driverChecksheetOverrides || {};
    }
  } else {
    state.driverChecksheetOverrides = state.driverChecksheetOverrides || {};
  }
  if (state?._fetchError && typeof showInlineBanner === 'function') {
    showInlineBanner(host, state._fetchError, 'error');
  }

  const allEmployees = getAllKnownEmployees(ctx);
  let monthKey = host.dataset.drvRepMonth || getLocalCurrentMonthKey();
  let customStartDate = host.dataset.drvCustomStart || '';
  let customEndDate = host.dataset.drvCustomEnd || '';
  let halfPeriod = host.dataset.drvRepHalf || getCurrentDriverHalfPeriod();
  if (halfPeriod === 'CUSTOM' && (!customStartDate || !customEndDate || customEndDate < customStartDate)) {
    halfPeriod = getCurrentDriverHalfPeriod();
    host.dataset.drvRepHalf = halfPeriod;
  }
  let lastStandardHalf = host.dataset.drvLastStdHalf || (halfPeriod === 'CUSTOM' ? getCurrentDriverHalfPeriod() : halfPeriod);
  if (lastStandardHalf === 'CUSTOM') lastStandardHalf = getCurrentDriverHalfPeriod();
  let activeCard = forcedMode || host.dataset.drvRepCard || 'upah';
  if (forcedMode) host.dataset.drvRepCard = forcedMode;
  let activeUpahTab = host.dataset.drvUpahTab || 'summary';
  let csFilterNik = host.dataset.drvCsFilter || 'ALL';

  const getEligibleForCard = card => getEligibleDrivers(allEmployees, state.settings, {
    reportKey: card === 'checksheet' ? 'driverChecksheet' : 'driverSalary'
  });

  const computePayrollFor = async (mKey, hPeriod, card, forceCalc = false, cStart = customStartDate, cEnd = customEndDate) => {
    const eligibleDrivers = getEligibleForCard(card);
    const reportKey = card === 'checksheet' ? 'driverChecksheet' : 'driverSalary';
    if (typeof getOrComputeDriverPayrollCached === 'function') {
      return getOrComputeDriverPayrollCached(ctx, state, {
        monthKey: mKey,
        halfPeriod: hPeriod,
        customStartDate: hPeriod === 'CUSTOM' ? cStart : '',
        customEndDate: hPeriod === 'CUSTOM' ? cEnd : '',
        reportKey,
        eligibleDrivers,
        calculateDriverPayrollPeriod,
        force: forceCalc
      });
    }
    return calculateDriverPayrollPeriod({
      monthKey: mKey,
      halfPeriod: hPeriod,
      customStartDate: hPeriod === 'CUSTOM' ? cStart : '',
      customEndDate: hPeriod === 'CUSTOM' ? cEnd : '',
      drivers: eligibleDrivers,
      schedules: state.driverSchedules,
      rawEvents: state.rawEvents,
      reconciliations: state.driverReconciliations || [],
      staffReviews: state.staffReviews || [],
      adjustmentsByPeriod: state.driverAdjustments,
      checksheetOverrides: state.driverChecksheetOverrides || {},
      calendarDays: state.calendarDays,
      settings: state.settings
    });
  };

  let eligibleDrivers = getEligibleForCard(activeCard);
  let payroll = await computePayrollFor(monthKey, halfPeriod, activeCard, forceRefresh, customStartDate, customEndDate);
  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;

  const plottingOpts = getDriverPlottingOptions(state.settings);
  const plottingSections = plottingOpts.map(p => p.section);
  const plottingCodes = plottingOpts.map(p => p.code);

  const resolveTab = tab => (
    tab === 'summary' || tab === 'kurang_gaji' || tab === 'audit' || plottingSections.includes(tab)
      ? tab
      : 'summary'
  );

  const renderUpahActionHtml = (resolvedTab, curPayroll) => {
    if (resolvedTab === 'summary') {
      return '<button type="button" class="btn btn-primary" id="drv-print-summary">Print Summary</button>';
    }
    if (plottingSections.includes(resolvedTab)) {
      return `<button type="button" class="btn btn-primary" id="drv-print-dept" data-sec="${esc(resolvedTab)}">Print ${esc(resolvedTab)}</button>`;
    }
    if (resolvedTab === 'kurang_gaji') {
      return '<button type="button" class="btn btn-primary" id="drv-adj-save-all">Simpan Penyesuaian</button>';
    }
    const deptSumGross = plottingSections.reduce((s, k) => s + (curPayroll.deptTotals[k]?.grossPay || 0), 0);
    const matchedAll = deptSumGross === curPayroll.summaryTotals.grossPay;
    return `<span class="pill ${matchedAll ? 'green' : 'danger'}">${matchedAll ? 'Rekonsiliasi Cocok' : 'Selisih Rekonsiliasi'}</span>`;
  };

  const renderUpahBodyHtml = (resolvedTab, curPayroll, curDrivers) => {
    const win = curPayroll.window;
    const periodAdj = state.driverAdjustments?.[win.periodKey] || {};
    if (resolvedTab === 'summary') {
      return `<div class="table-wrap">${buildSummaryTableHtml(curPayroll, { includeFillerRows: false })}</div>`;
    }
    if (plottingSections.includes(resolvedTab)) {
      return `<div class="table-wrap">${buildDeptTableHtml(resolvedTab, curPayroll, { includeFillerRows: false })}</div>`;
    }
    if (resolvedTab === 'kurang_gaji') {
      const isP2 = isDriverPeriodBpjsDefaultActive(win);
      return `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>NIK</th>
                <th>Nama Driver</th>
                ${plottingSections.map(sec => `<th class="num">${esc(sec)} (Rp)</th>`).join('')}
                <th class="num">Total Kekurangan Gaji Periode Lalu</th>
                <th class="num">BPJS (${isP2 ? 'Aktif' : 'Non BPJS'})</th>
              </tr>
            </thead>
            <tbody id="drv-adj-tbody">
              ${curDrivers.map(d => {
                const adj = periodAdj[d.employee_no] || {};
                const bySec = adj.bySection || {};
                const secVals = plottingSections.map(sec => ({ sec, val: Number(bySec[sec] || 0) }));
                const totalSf = bySec && Object.keys(bySec).length
                  ? secVals.reduce((a, b) => a + b.val, 0)
                  : Number(adj.priorShortfall || 0);
                const bpjsVal = adj.bpjsOverride !== undefined && adj.bpjsOverride !== ''
                  ? Number(adj.bpjsOverride)
                  : (isP2 ? state.settings.driver.bpjsDefaultAmount : 0);
                return `
                  <tr data-adj-nik="${esc(d.employee_no)}">
                    <td class="nowrap"><code>${esc(d.employee_no)}</code></td>
                    <td class="nowrap"><b>${esc(d.full_name)}</b></td>
                    ${secVals.map(({ sec, val }) => `<td class="num"><input type="number" class="input drv-sf-input" data-sec="${esc(sec)}" value="${val}" style="width:105px" aria-label="Kurang gaji ${esc(sec)} ${esc(d.full_name)}"></td>`).join('')}
                    <td class="num nowrap"><b>Rp ${totalSf.toLocaleString('id-ID')}</b></td>
                    <td class="num"><input type="number" class="input drv-bpjs-input" value="${bpjsVal}" style="width:115px" aria-label="BPJS ${esc(d.full_name)}"></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    const floorHalfHour = val => {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return Math.floor((n + 1e-9) * 2) / 2;
    };
    const formatHalfHour = val => {
      const f = floorHalfHour(val);
      return Number.isInteger(f) ? String(f) : f.toFixed(1);
    };
    const auditTotals = curPayroll.reconciliation.rows.reduce((acc, r) => {
      acc.presentDays += Number(r.metrics?.presentDays || 0);
      acc.overtimeHours += Number(r.metrics?.overtimeHours || 0);
      const np = Math.round(Number(r.metrics?.normalPay || 0));
      const op = Math.round(Number(r.metrics?.overtimePay || 0));
      acc.normalPay += np;
      acc.overtimePay += op;
      acc.totalPay += np + op;
      const dayPlotTotals = {};
      for (const s of Object.values(r.bySection || {})) {
        const hrs = (Number(s?.normalMinutes || 0) + Number(s?.overtimeMinutes || 0)) / 60;
        if (hrs <= 0.001) continue;
        const code = String(s?.code || '').toUpperCase();
        if (!plottingCodes.includes(code)) continue;
        dayPlotTotals[code] = (dayPlotTotals[code] || 0) + hrs;
      }
      for (const code of plottingCodes) {
        const floored = floorHalfHour(dayPlotTotals[code] || 0);
        if (floored > 0) acc.plotByCode[code] = (acc.plotByCode[code] || 0) + floored;
      }
      return acc;
    }, { presentDays: 0, overtimeHours: 0, normalPay: 0, overtimePay: 0, totalPay: 0, plotByCode: {} });
    const auditTotalPlottingText = plottingCodes
      .map(code => {
        const val = floorHalfHour(auditTotals.plotByCode[code] || 0);
        return val > 0 ? `${code}=${formatHalfHour(val)}jam` : '';
      })
      .filter(Boolean)
      .join(', ');

    return `
      <div class="table-wrap">
        <table id="drv-audit-table">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Driver</th>
              <th>Jam Kerja</th>
              <th class="num">Hadir</th>
              <th class="num">Lembur</th>
              <th class="num">Nominal Hadir</th>
              <th class="num">Nominal Lembur</th>
              <th class="num">Total Upah</th>
              <th>Plotting</th>
            </tr>
          </thead>
          <tbody id="drv-audit-tbody"></tbody>
          ${curPayroll.reconciliation.rows.length ? `
          <tfoot id="drv-audit-tfoot">
            <tr>
              <th colspan="3">TOTAL</th>
              <th class="num" data-audit-tot="hadir">${fmtFixed1(auditTotals.presentDays)}</th>
              <th class="num" data-audit-tot="lembur">${fmtFixed1(auditTotals.overtimeHours)}</th>
              <th class="num nowrap" data-audit-tot="norm-pay">Rp ${auditTotals.normalPay.toLocaleString('id-ID')}</th>
              <th class="num nowrap" data-audit-tot="ot-pay">Rp ${auditTotals.overtimePay.toLocaleString('id-ID')}</th>
              <th class="num nowrap" data-audit-tot="total-pay">Rp ${auditTotals.totalPay.toLocaleString('id-ID')}</th>
              <th data-audit-tot="plotting">${esc(auditTotalPlottingText || '-')}</th>
            </tr>
          </tfoot>
          ` : ''}
        </table>
      </div>
    `;
  };

  const getAuditPlotEntries = (bySection = {}) => {
    const order = plottingCodes;
    const totals = {};
    for (const s of Object.values(bySection || {})) {
      const hrs = (Number(s?.normalMinutes || 0) + Number(s?.overtimeMinutes || 0)) / 60;
      if (hrs <= 0.001) continue;
      const code = String(s?.code || '').toUpperCase();
      if (!order.includes(code)) continue;
      totals[code] = (totals[code] || 0) + hrs;
    }
    const entries = {};
    for (const code of order) {
      const floored = Math.floor(((Number(totals[code] || 0)) + 1e-9) * 2) / 2;
      if (floored > 0) entries[code] = floored;
    }
    return entries;
  };

  const renderAuditRowHtml = r => {
    const plotEntries = getAuditPlotEntries(r.bySection);
    const plottingText = plottingCodes
      .filter(code => plotEntries[code] > 0)
      .map(code => {
        const val = plotEntries[code];
        const txt = Number.isInteger(val) ? String(val) : val.toFixed(1);
        return `${code}=${txt}jam`;
      })
      .join(', ');
    const plotAttr = plottingCodes
      .filter(code => plotEntries[code] > 0)
      .map(code => `${code}:${plotEntries[code]}`)
      .join(',');
    const normPay = Math.round(Number(r.metrics.normalPay || 0));
    const otPay = Math.round(Number(r.metrics.overtimePay || 0));
    const dayPayTotal = normPay + otPay;
    return `
      <tr data-audit-row="1" data-hadir="${Number(r.metrics.presentDays || 0)}" data-lembur="${Number(r.metrics.overtimeHours || 0)}" data-norm-pay="${normPay}" data-ot-pay="${otPay}" data-total-pay="${dayPayTotal}" data-plot="${esc(plotAttr)}">
        <td class="nowrap" data-sort-value="${esc(r.work_date)}"><b>${esc(formatDmyDash(r.work_date))}</b>${r.isOvernight ? ' <span class="pill gold">Lewat Hari</span>' : ''}${r.hasChecksheetOverride ? ' <span class="pill muted">Manual CS</span>' : ''}</td>
        <td class="nowrap"><b>${esc(r.driver_name)}</b></td>
        <td class="nowrap">${esc(r.effectiveIn || '-')} – ${esc(r.effectiveOut || '-')}</td>
        <td class="num">${fmtFixed1(r.metrics.presentDays)}</td>
        <td class="num">${fmtFixed1(r.metrics.overtimeHours)}</td>
        <td class="num nowrap">Rp ${normPay.toLocaleString('id-ID')}</td>
        <td class="num nowrap">Rp ${otPay.toLocaleString('id-ID')}</td>
        <td class="num nowrap"><b>Rp ${dayPayTotal.toLocaleString('id-ID')}</b></td>
        <td>${esc(plottingText || '-')}</td>
      </tr>
    `;
  };

  const mountAuditBodyIfActive = (resolvedTab, curPayroll) => {
    if (activeCard !== 'upah' || resolvedTab !== 'audit') return;
    const auditTbody = host.querySelector('#drv-audit-tbody');
    const auditTable = host.querySelector('#drv-audit-table');
    if (!auditTbody || !auditTable) return;
    renderChunkedRows(
      auditTbody,
      curPayroll.reconciliation.rows,
      renderAuditRowHtml,
      {
        initialCount: 25,
        chunkSize: 35,
        emptyHtml: '<tr><td colspan="9" class="empty">Belum ada aktivitas driver pada periode ini.</td></tr>'
      }
    );
    auditTable.addEventListener('tablefilterchange', () => {
      const tfoot = auditTable.querySelector('#drv-audit-tfoot');
      if (!tfoot || !auditTbody) return;
      let hadir = 0;
      let lembur = 0;
      let normPay = 0;
      let otPay = 0;
      let totalPay = 0;
      const plotByCode = {};
      for (let i = 0; i < auditTbody.rows.length; i++) {
        const tr = auditTbody.rows[i];
        if (tr.dataset.auditRow !== '1' || tr.classList.contains('th-filter-hidden-row')) continue;
        hadir += Number(tr.dataset.hadir || 0);
        lembur += Number(tr.dataset.lembur || 0);
        normPay += Number(tr.dataset.normPay || 0);
        otPay += Number(tr.dataset.otPay || 0);
        totalPay += Number(tr.dataset.totalPay || 0);
        const plotRaw = String(tr.dataset.plot || '').trim();
        if (plotRaw) {
          for (const pair of plotRaw.split(',')) {
            const [code, hrsStr] = pair.split(':');
            const hrs = Number(hrsStr || 0);
            if (code && hrs > 0) plotByCode[code] = (plotByCode[code] || 0) + hrs;
          }
        }
      }
      const plotText = plottingCodes
        .map(code => {
          const val = Math.floor(((Number(plotByCode[code] || 0)) + 1e-9) * 2) / 2;
          if (val <= 0) return '';
          const txt = Number.isInteger(val) ? String(val) : val.toFixed(1);
          return `${code}=${txt}jam`;
        })
        .filter(Boolean)
        .join(', ');
      const setTxt = (key, val) => {
        const el = tfoot.querySelector(`[data-audit-tot="${key}"]`);
        if (el) el.textContent = val;
      };
      setTxt('hadir', fmtFixed1(hadir));
      setTxt('lembur', fmtFixed1(lembur));
      setTxt('norm-pay', `Rp ${Math.round(normPay).toLocaleString('id-ID')}`);
      setTxt('ot-pay', `Rp ${Math.round(otPay).toLocaleString('id-ID')}`);
      setTxt('total-pay', `Rp ${Math.round(totalPay).toLocaleString('id-ID')}`);
      setTxt('plotting', plotText || '-');
    });
  };

  const getShownChecksheets = curPayroll => (
    csFilterNik === 'ALL'
      ? curPayroll.checksheets
      : curPayroll.checksheets.filter(c => c.driver.employee_no === csFilterNik)
  );

  const buildAnomalyBannerHtml = curPayroll => {
    const anomalies = curPayroll.reconciliation.anomalies;
    const relevantAnomalies = activeCard === 'checksheet' && csFilterNik !== 'ALL'
      ? anomalies.filter(a => String(a.employee_no) === String(csFilterNik))
      : anomalies;
    return relevantAnomalies.length
      ? `
        <div class="ops-flash-banner ops-flash-error" role="alert">
          <b>Peringatan (${relevantAnomalies.length}):</b> Masih ada absensi driver belum diselesaikan di Attendance Management (${esc(curPayroll.window.headerLabel)}).
        </div>
      `
      : '';
  };

  const buildMainCardHtml = (resolvedTab, curPayroll, curDrivers) => {
    if (activeCard === 'upah') {
      return `
        <div class="card ops-card">
          <div class="drv-upah-toolbar">
            <div class="tab-bar" role="tablist">
              <button type="button" class="tab-btn ${resolvedTab === 'summary' ? 'active' : ''}" data-upah-tab="summary">Summary</button>
              ${plottingSections.map(sec => `<button type="button" class="tab-btn ${resolvedTab === sec ? 'active' : ''}" data-upah-tab="${esc(sec)}">${esc(sec)}</button>`).join('')}
              <button type="button" class="tab-btn ${resolvedTab === 'kurang_gaji' ? 'active' : ''}" data-upah-tab="kurang_gaji">Kekurangan Gaji Periode Lalu &amp; BPJS</button>
              <button type="button" class="tab-btn ${resolvedTab === 'audit' ? 'active' : ''}" data-upah-tab="audit">Audit</button>
            </div>
            <div class="ops-actions" id="drv-upah-actions-slot">${renderUpahActionHtml(resolvedTab, curPayroll)}</div>
          </div>
          <div id="drv-upah-body-slot">${renderUpahBodyHtml(resolvedTab, curPayroll, curDrivers)}</div>
        </div>
      `;
    }
    const shownChecksheets = getShownChecksheets(curPayroll);
    return `
      <div class="card ops-card">
        <div class="drv-upah-toolbar">
          <div></div>
          <div class="ops-actions">
            <select id="drv-cs-filter" class="input" aria-label="Filter sopir checksheet">
              <option value="ALL" ${csFilterNik === 'ALL' ? 'selected' : ''}>Semua Sopir (${curPayroll.checksheets.length})</option>
              ${curPayroll.checksheets.map(c => `<option value="${esc(c.driver.employee_no)}" ${csFilterNik === c.driver.employee_no ? 'selected' : ''}>${esc(c.driver.full_name)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-primary" id="drv-print-cs">Print Time Checksheet</button>
          </div>
        </div>
        <div class="cs-screen-grid" id="drv-cs-grid-slot">
          ${shownChecksheets.map(c => buildSingleChecksheetCardHtml(c, state.settings, { forPrint: false })).join('')}
        </div>
      </div>
    `;
  };

  const resolvedUpahTabInitial = resolveTab(activeUpahTab);
  const drvReportHeading = forcedMode === 'checksheet'
    ? "Driver's Time Checksheets"
    : (forcedMode === 'upah' ? 'Driver Cost Summary' : 'Laporan Driver');

  const formatCustomOptionLabel = () => (
    halfPeriod === 'CUSTOM' && customStartDate && customEndDate
      ? `Custom (${formatDmyDash(customStartDate)} s/d ${formatDmyDash(customEndDate)})`
      : 'Custom Rentang Tanggal…'
  );

  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
  host.innerHTML = `
    <div class="ops-stack">
      <div class="card ops-card">
        <div class="ops-head">
          <div>
            <h2>${esc(drvReportHeading)}</h2>
          </div>
          <div class="ops-actions">
            <button type="button" class="btn btn-secondary" id="drv-rep-refresh">&#8635; Refresh</button>
            <input type="month" id="drv-rep-month" class="input" value="${esc(monthKey)}" aria-label="Pilih bulan laporan driver">
            <select id="drv-rep-half" class="input" aria-label="Pilih periode payroll driver">
              <option value="P1" ${halfPeriod === 'P1' ? 'selected' : ''}>1 – 15 (Non BPJS)</option>
              <option value="P2" ${halfPeriod === 'P2' ? 'selected' : ''}>16 – Akhir Bulan (Pot. BPJS)</option>
              <option value="FULL" ${halfPeriod === 'FULL' ? 'selected' : ''}>1 – Akhir Bulan (Pot. BPJS)</option>
              <option value="CUSTOM" ${halfPeriod === 'CUSTOM' ? 'selected' : ''}>${esc(formatCustomOptionLabel())}</option>
            </select>
            <button type="button" class="btn ${halfPeriod === 'CUSTOM' ? 'btn-primary' : 'btn-secondary'}" id="drv-rep-custom-btn" title="Pilih rentang tanggal custom">Custom Rentang</button>
            ${forcedMode === 'checksheet' ? '' : '<button type="button" class="btn btn-primary" id="drv-rep-xlsx">Download Excel</button><button type="button" class="btn btn-primary" id="drv-rep-pdf-all">Print PDF</button>'}
            ${isSingleReportMode ? '' : '<button type="button" class="btn btn-primary" id="drv-rep-print-all">Print Semua</button>'}
          </div>
        </div>

        <div id="drv-rep-anomaly-slot">${buildAnomalyBannerHtml(payroll)}</div>

        ${isSingleReportMode ? '' : `
          <div class="drv-report-cards">
            <button type="button" class="drv-report-card ${activeCard === 'checksheet' ? 'is-active' : ''}" data-card="checksheet">
              <div class="drv-report-card-title">1. Driver's Time Checksheets</div>
            </button>
            <button type="button" class="drv-report-card ${activeCard === 'upah' ? 'is-active' : ''}" data-card="upah">
              <div class="drv-report-card-title">2. Driver Cost Summary</div>
            </button>
          </div>
        `}
      </div>

      <div id="drv-rep-main-slot">${buildMainCardHtml(resolvedUpahTabInitial, payroll, eligibleDrivers)}</div>
    </div>
  `;

  const bindChecksheetFilterControl = () => {
    const csFilterSel = host.querySelector('#drv-cs-filter');
    if (!csFilterSel) return;
    csFilterSel.addEventListener('change', e => {
      csFilterNik = e.target.value || 'ALL';
      host.dataset.drvCsFilter = csFilterNik;
      const gridSlot = host.querySelector('#drv-cs-grid-slot');
      const anomSlot = host.querySelector('#drv-rep-anomaly-slot');
      if (gridSlot) {
        gridSlot.innerHTML = getShownChecksheets(payroll)
          .map(c => buildSingleChecksheetCardHtml(c, state.settings, { forPrint: false }))
          .join('');
      }
      if (anomSlot) anomSlot.innerHTML = buildAnomalyBannerHtml(payroll);
    });
    enhanceSearchableSelect(csFilterSel, { placeholder: 'Cari / pilih sopir…' });
  };

  mountAuditBodyIfActive(resolvedUpahTabInitial, payroll);
  bindChecksheetFilterControl();

  const prefetchStamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  host.dataset.drvPrefetchStamp = prefetchStamp;
  const scheduleAdjacentDriverPrefetch = (curMonth, curHalf, curCard) => {
    if (typeof getOrComputeDriverPayrollCached !== 'function' || curHalf === 'CUSTOM') return;
    const siblingHalf = curHalf === 'P1' ? 'P2' : 'P1';
    const runPrefetch = () => {
      if (!host.isConnected) return;
      if (host.dataset.drvPrefetchStamp !== prefetchStamp) return;
      if (!host.querySelector('#drv-upah-body-slot, [data-upah-tab], #drv-cs-filter')) return;
      void computePayrollFor(curMonth, siblingHalf, curCard, false).catch(() => {});
    };
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(runPrefetch, { timeout: 1500 });
    } else {
      setTimeout(runPrefetch, 120);
    }
  };
  scheduleAdjacentDriverPrefetch(monthKey, halfPeriod, activeCard);

  const switchUpahTabInPlace = nextTab => {
    activeUpahTab = nextTab;
    host.dataset.drvUpahTab = nextTab;
    const resolvedTab = resolveTab(nextTab);
    host.querySelectorAll('[data-upah-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.upahTab === resolvedTab);
    });
    const actionsSlot = host.querySelector('#drv-upah-actions-slot');
    const bodySlot = host.querySelector('#drv-upah-body-slot');
    if (actionsSlot) actionsSlot.innerHTML = renderUpahActionHtml(resolvedTab, payroll);
    if (bodySlot) bodySlot.innerHTML = renderUpahBodyHtml(resolvedTab, payroll, eligibleDrivers);
    mountAuditBodyIfActive(resolvedTab, payroll);
  };

  let periodSeq = 0;
  const applyPeriodOrCardUpdate = async () => {
    const seq = ++periodSeq;
    const work = async () => {
      eligibleDrivers = getEligibleForCard(activeCard);
      const nextWin = getDriverPeriodWindow(monthKey, halfPeriod, customStartDate, customEndDate);
      await ensureReviewsLoadedForWindow(nextWin);
      if (seq !== periodSeq || !host.isConnected) return;
      const nextPayroll = await computePayrollFor(monthKey, halfPeriod, activeCard, false, customStartDate, customEndDate);
      if (seq !== periodSeq || !host.isConnected) return;
      payroll = nextPayroll;
      const anomSlot = host.querySelector('#drv-rep-anomaly-slot');
      const mainSlot = host.querySelector('#drv-rep-main-slot');
      const resolvedTab = resolveTab(activeUpahTab);
      if (anomSlot) anomSlot.innerHTML = buildAnomalyBannerHtml(payroll);
      if (mainSlot) mainSlot.innerHTML = buildMainCardHtml(resolvedTab, payroll, eligibleDrivers);
      mountAuditBodyIfActive(resolvedTab, payroll);
      bindChecksheetFilterControl();
      scheduleAdjacentDriverPrefetch(monthKey, halfPeriod, activeCard);
    };
    if (typeof ctx?.runWithProgress === 'function') {
      await ctx.runWithProgress(work, 35);
    } else {
      await work();
    }
  };

  const syncPeriodToolbarControls = () => {
    const monthInp = host.querySelector('#drv-rep-month');
    if (monthInp && monthInp.value !== monthKey) monthInp.value = monthKey;
    const halfSel = host.querySelector('#drv-rep-half');
    if (halfSel) {
      const customOpt = halfSel.querySelector('option[value="CUSTOM"]');
      if (customOpt) customOpt.textContent = formatCustomOptionLabel();
      halfSel.value = halfPeriod;
    }
    const customBtn = host.querySelector('#drv-rep-custom-btn');
    if (customBtn) {
      customBtn.className = `btn ${halfPeriod === 'CUSTOM' ? 'btn-primary' : 'btn-secondary'}`;
    }
  };

  const openCustomRangeModal = ({ restoreHalfOnCancel = null } = {}) => {
    const curWin = payroll?.window || getDriverPeriodWindow(monthKey, halfPeriod, customStartDate, customEndDate);
    const curStart = (halfPeriod === 'CUSTOM' && customStartDate) ? customStartDate : (curWin.startDate || `${monthKey}-01`);
    const curEnd = (halfPeriod === 'CUSTOM' && customEndDate) ? customEndDate : (curWin.endDate || curStart);
    let appliedOrReset = false;
    const handleCancelRestore = () => {
      if (!appliedOrReset && restoreHalfOnCancel) {
        const halfSel = host.querySelector('#drv-rep-half');
        if (halfSel) halfSel.value = restoreHalfOnCancel;
      }
    };

    const modalHtml = `
      <section class="employee-modal-card" style="max-width:440px" role="dialog" aria-modal="true" aria-labelledby="drv-custom-title">
        <div class="employee-modal-head">
          <div><h2 id="drv-custom-title">Custom Rentang Tanggal</h2></div>
          <button type="button" class="modal-close" id="drv-custom-close" aria-label="Tutup">&times;</button>
        </div>
        <form id="drv-custom-form" class="ops-stack" autocomplete="off">
          <div class="ops-form-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
            <label class="ops-field"><span>Dari Tanggal</span>
              <input id="drv-custom-from" type="date" class="input" value="${esc(curStart)}" required>
            </label>
            <label class="ops-field"><span>Sampai Tanggal</span>
              <input id="drv-custom-to" type="date" class="input" value="${esc(curEnd)}" required>
            </label>
          </div>
          <div id="drv-custom-err" class="form-error"></div>
          <div class="employee-modal-actions" style="justify-content:space-between;margin-top:6px">
            <button type="button" class="btn btn-secondary" id="drv-custom-reset">Reset Periode</button>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn btn-secondary" id="drv-custom-cancel">Batal</button>
              <button type="submit" class="btn btn-primary">Terapkan</button>
            </div>
          </div>
        </form>
      </section>
    `;

    let modal;
    let closeCustom;
    if (typeof mountOpsModal === 'function') {
      ({ modal, close: closeCustom } = mountOpsModal({
        id: 'drv-custom-range-modal',
        closeSelectors: ['#drv-custom-close', '#drv-custom-cancel'],
        onClose: handleCancelRestore,
        html: modalHtml
      }));
    } else {
      document.getElementById('drv-custom-range-modal')?.remove();
      modal = document.createElement('div');
      modal.id = 'drv-custom-range-modal';
      modal.className = 'modal-backdrop';
      modal.innerHTML = modalHtml;
      document.body.appendChild(modal);
      let closed = false;
      closeCustom = () => {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onEsc);
        handleCancelRestore();
        modal.remove();
      };
      const onEsc = ev => { if (ev.key === 'Escape') closeCustom(); };
      document.addEventListener('keydown', onEsc);
      modal.addEventListener('click', ev => { if (ev.target === modal) closeCustom(); });
      modal.querySelector('#drv-custom-close')?.addEventListener('click', closeCustom);
      modal.querySelector('#drv-custom-cancel')?.addEventListener('click', closeCustom);
    }

    modal.querySelector('#drv-custom-reset')?.addEventListener('click', () => {
      appliedOrReset = true;
      halfPeriod = lastStandardHalf || getCurrentDriverHalfPeriod();
      host.dataset.drvRepHalf = halfPeriod;
      syncPeriodToolbarControls();
      closeCustom();
      void applyPeriodOrCardUpdate();
    });

    modal.querySelector('#drv-custom-form')?.addEventListener('submit', ev => {
      ev.preventDefault();
      const dFrom = modal.querySelector('#drv-custom-from')?.value || '';
      const dTo = modal.querySelector('#drv-custom-to')?.value || '';
      const errBox = modal.querySelector('#drv-custom-err');
      if (!dFrom || !dTo || dTo < dFrom) {
        if (errBox) errBox.textContent = 'Pastikan tanggal akhir sama dengan atau setelah tanggal awal.';
        return;
      }
      const spanDays = Math.round((new Date(`${dTo}T00:00:00Z`) - new Date(`${dFrom}T00:00:00Z`)) / 86400000) + 1;
      if (spanDays > 31) {
        if (errBox) errBox.textContent = 'Maksimal rentang custom adalah 31 hari.';
        return;
      }
      appliedOrReset = true;
      customStartDate = dFrom;
      customEndDate = dTo;
      halfPeriod = 'CUSTOM';
      monthKey = dFrom.slice(0, 7);
      host.dataset.drvCustomStart = customStartDate;
      host.dataset.drvCustomEnd = customEndDate;
      host.dataset.drvRepHalf = 'CUSTOM';
      host.dataset.drvRepMonth = monthKey;
      syncPeriodToolbarControls();
      closeCustom();
      void applyPeriodOrCardUpdate();
    });
  };

  host.querySelector('#drv-rep-refresh')?.addEventListener('click', async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Memuat...';
    try {
      const activePeriodKey = payroll?.window?.periodKey || '';
      invalidateDriverPayrollCache?.({ periodKeys: [monthKey, activePeriodKey].filter(Boolean), evictIdb: true });
      invalidateOpsDomain?.('driver');
      invalidateOpsStateCache?.();
      host.dataset.drvForceRefresh = '1';
      await renderDriverReportsView(host, ctx, helpers);
    } catch (err) {
      showInlineBanner(host, `Gagal memperbarui laporan driver: ${err?.message || 'Error server'}`, 'error');
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = '↻ Refresh';
      }
    }
  });

  host.querySelector('#drv-rep-month')?.addEventListener('change', e => {
    monthKey = e.target.value || getLocalCurrentMonthKey();
    host.dataset.drvRepMonth = monthKey;
    if (halfPeriod === 'CUSTOM') {
      halfPeriod = lastStandardHalf || getCurrentDriverHalfPeriod();
      host.dataset.drvRepHalf = halfPeriod;
    }
    syncPeriodToolbarControls();
    void applyPeriodOrCardUpdate();
  });

  host.querySelector('#drv-rep-half')?.addEventListener('change', e => {
    const nextVal = e.target.value || getCurrentDriverHalfPeriod();
    if (nextVal === 'CUSTOM') {
      openCustomRangeModal({ restoreHalfOnCancel: halfPeriod });
      return;
    }
    halfPeriod = nextVal;
    lastStandardHalf = halfPeriod;
    host.dataset.drvRepHalf = halfPeriod;
    host.dataset.drvLastStdHalf = lastStandardHalf;
    syncPeriodToolbarControls();
    void applyPeriodOrCardUpdate();
  });

  host.querySelector('#drv-rep-custom-btn')?.addEventListener('click', () => {
    openCustomRangeModal();
  });

  host.querySelectorAll('.drv-report-card').forEach(btn => {
    btn.addEventListener('click', () => {
      activeCard = btn.dataset.card;
      host.dataset.drvRepCard = activeCard;
      host.querySelectorAll('.drv-report-card').forEach(cardBtn => {
        cardBtn.classList.toggle('is-active', cardBtn.dataset.card === activeCard);
      });
      void applyPeriodOrCardUpdate();
    });
  });

  const handleOpenChecksheetCard = csNik => {
    const targetCs = getShownChecksheets(payroll).find(c => String(c.driver.employee_no) === String(csNik));
    if (!targetCs) return;
    const nk = compactNik(targetCs.driver.employee_no);
    openDriverChecksheetEditModal({
      cs: targetCs,
      settings: state.settings,
      existingEmpOverrides: state.driverChecksheetOverrides?.[nk] || state.driverChecksheetOverrides?.[targetCs.driver.employee_no] || {},
      onSave: async nextEmpOv => {
        const prevEmpOv = JSON.parse(JSON.stringify(state.driverChecksheetOverrides?.[nk] || state.driverChecksheetOverrides?.[targetCs.driver.employee_no] || {}));
        const nextAll = { ...(state.driverChecksheetOverrides || {}) };
        const cleanedEmpOv = {};
        for (const [dKey, slotObj] of Object.entries(nextEmpOv || {})) {
          if (slotObj && typeof slotObj === 'object' && Object.keys(slotObj).length > 0) {
            cleanedEmpOv[dKey] = slotObj;
          }
        }
        if (Object.keys(cleanedEmpOv).length) {
          nextAll[nk] = cleanedEmpOv;
        } else {
          delete nextAll[nk];
        }
        state.driverChecksheetOverrides = nextAll;

        const affectedMonths = new Set([monthKey, ...(payroll?.window?.months || [])].filter(Boolean));
        for (const dKey of [...Object.keys(prevEmpOv), ...Object.keys(cleanedEmpOv)]) {
          const ym = String(dKey || '').slice(0, 7);
          if (/^\d{4}-\d{2}$/.test(ym)) affectedMonths.add(ym);
        }

        const extractEmpMonthSubset = (empOv, ym) => {
          const prefix = `${ym}-`;
          const sub = {};
          for (const [dk, slotObj] of Object.entries(empOv || {})) {
            if (dk.startsWith(prefix) && slotObj && typeof slotObj === 'object' && Object.keys(slotObj).length) {
              sub[dk] = slotObj;
            }
          }
          return sub;
        };

        if (ctx.isDemoMode || !ctx.supabase) {
          saveDemoOpsState(state);
        } else {
          const csPrefix = `${DRIVER_CHECKSHEET_OVERRIDES_KEY}::`;
          for (const ym of affectedMonths) {
            const settingKey = `${csPrefix}${ym}`;
            await enqueueOutboxMutation({
              entityType: 'driver_checksheet_month',
              opKey: `drv_cs::${nk}::${ym}`,
              periodKey: ym,
              table: 'portal_settings',
              op: 'upsert_setting_month',
              payload: {
                key: settingKey,
                ym,
                nik: nk,
                baseEmpOv: extractEmpMonthSubset(prevEmpOv, ym),
                nextEmpOv: extractEmpMonthSubset(cleanedEmpOv, ym)
              },
              baseUpdatedAt: String(state._settingsUpdatedAt?.[settingKey] || ''),
              cellMeta: { nik: targetCs.driver.employee_no, driverName: targetCs.driver.full_name, monthKey: ym }
            });
          }
          if (typeof syncOpsStateCache === 'function') syncOpsStateCache(state, ctx);
          else invalidateOpsStateCache?.();
          void flushOutboxQueue(ctx);
        }
        invalidateDriverPayrollCache?.({ periodKeys: [...affectedMonths], evictIdb: true });
        await applyPeriodOrCardUpdate();
        showInlineBanner(host, `Time Checksheet ${targetCs.driver.full_name} berhasil diperbarui. Alokasi Driver Cost Summary ikut disesuaikan.`, 'ok');
      }
    });
  };

  const mainSlot = host.querySelector('#drv-rep-main-slot');
  mainSlot?.addEventListener('click', async e => {
    const upahTabBtn = e.target.closest('[data-upah-tab]');
    if (upahTabBtn) {
      switchUpahTabInPlace(upahTabBtn.dataset.upahTab);
      return;
    }

    if (e.target.closest('#drv-print-summary')) {
      openDomPrintPreview({
        title: `Driver Cost Summary — ${payroll.window.headerLabel}`,
        pagesHtml: buildSummaryPdfSheetHtml(payroll, state.settings),
        landscape: false
      });
      return;
    }

    const printDeptBtn = e.target.closest('#drv-print-dept');
    if (printDeptBtn) {
      const sec = printDeptBtn.dataset.sec || 'Support';
      openDomPrintPreview({
        title: `Driver Cost Summary ${sec} — ${payroll.window.headerLabel}`,
        pagesHtml: buildDeptPdfSheetHtml(sec, payroll, state.settings),
        landscape: false
      });
      return;
    }

    if (e.target.closest('#drv-print-cs')) {
      openDomPrintPreview({
        title: `Time Check Sheet Sopir — ${payroll.window.checksheetLabel}`,
        pagesHtml: buildChecksheetsPrintHtml(getShownChecksheets(payroll), state.settings),
        landscape: true
      });
      return;
    }

    if (e.target.closest('#drv-adj-save-all')) {
      const win = payroll.window;
      const nextPeriodMap = { ...(state.driverAdjustments?.[win.periodKey] || {}) };
      const isP2 = isDriverPeriodBpjsDefaultActive(win);
      const defaultBpjs = isP2 ? state.settings.driver.bpjsDefaultAmount : 0;

      host.querySelectorAll('tr[data-adj-nik]').forEach(tr => {
        const nik = tr.dataset.adjNik;
        const bySection = {};
        let sumSf = 0;
        tr.querySelectorAll('.drv-sf-input').forEach(inp => {
          const val = Math.round(Number(inp.value || 0));
          bySection[inp.dataset.sec] = val;
          sumSf += val;
        });
        const bpjsVal = Math.round(Number(tr.querySelector('.drv-bpjs-input')?.value ?? defaultBpjs));
        nextPeriodMap[nik] = {
          priorShortfall: sumSf,
          bySection,
          bpjsOverride: bpjsVal === defaultBpjs ? '' : bpjsVal
        };
      });

      const nextAllAdj = {
        ...(state.driverAdjustments || {}),
        [win.periodKey]: nextPeriodMap
      };
      state.driverAdjustments = nextAllAdj;

      if (ctx.isDemoMode) {
        saveDemoOpsState(state);
      } else {
        const { error } = await savePortalSettingsBatch(ctx.supabase, [{ key: DRIVER_ADJUSTMENTS_KEY, value: nextAllAdj }]);
        if (error) {
          showInlineBanner(host, `Gagal menyimpan penyesuaian kurang gaji: ${formatAppError(error, 'Periksa izin akses Supabase')}`, 'error');
          return;
        }
        if (typeof syncOpsStateCache === 'function') syncOpsStateCache(state, ctx);
        else invalidateOpsStateCache();
      }
      invalidateDriverPayrollCache?.({ evictIdb: true });
      broadcastCacheInvalidation?.(['driver', 'driver_payroll'], 'driver-adj-save');
      await applyPeriodOrCardUpdate();
      showInlineBanner(host, `Penyesuaian Kekurangan Gaji Periode Lalu & BPJS periode ${win.periodKey} berhasil disimpan.`, 'ok');
      return;
    }

    const csConflictBtn = e.target.closest('.ops-cell-conflict[data-cs-conflict-key]');
    if (csConflictBtn) {
      e.stopPropagation();
      const conflictKey = csConflictBtn.dataset.csConflictKey;
      const conflict = getOutboxConflict(conflictKey);
      if (conflict) {
        host.querySelector('#drv-cs-conflict-bar')?.remove();
        const stackEl = host.querySelector('.ops-stack') || host;
        const drvName = conflict.cellMeta?.driverName || conflict.cellMeta?.nik || '';
        const cellsDesc = (conflict.cellConflicts || []).slice(0, 3).map(c => `${c.dateKey} (${c.localVal || '-'} vs ${c.serverVal || '-'})`).join(', ');
        const bar = document.createElement('div');
        bar.id = 'drv-cs-conflict-bar';
        bar.className = 'ops-flash-banner ops-flash-error';
        bar.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <span><b>Konflik Checksheet ${esc(drvName)}:</b> ${esc(cellsDesc || 'Diubah admin lain di server')}</span>
            <div class="ops-actions">
              <button type="button" class="btn btn-sm btn-primary" data-cs-resolve="overwrite">Pakai Perubahan Saya</button>
              <button type="button" class="btn btn-sm btn-secondary" data-cs-resolve="server">Pakai Data Server</button>
            </div>
          </div>
        `;
        stackEl.prepend(bar);
        bar.querySelector('[data-cs-resolve="overwrite"]')?.addEventListener('click', async () => {
          bar.remove();
          await resolveOutboxConflictOverwrite(conflictKey, ctx);
          await applyPeriodOrCardUpdate();
          showInlineBanner(host, `Perubahan Checksheet ${drvName} diterapkan ke server.`, 'ok');
        });
        bar.querySelector('[data-cs-resolve="server"]')?.addEventListener('click', async () => {
          bar.remove();
          const ym = String(conflict.localPayload?.ym || '');
          const nk = compactNik(conflict.localPayload?.nik || '');
          const servMap = conflict.serverRow?.value || {};
          if (ym && nk) {
            const nextAll = { ...(state.driverChecksheetOverrides || {}) };
            const curEmp = { ...(nextAll[nk] || {}) };
            const ymPrefix = `${ym}-`;
            for (const dk of Object.keys(curEmp)) {
              if (dk.startsWith(ymPrefix)) delete curEmp[dk];
            }
            const servKey = Object.keys(servMap).find(k => compactNik(k) === nk);
            if (servKey && servMap[servKey]) {
              for (const [dk, slotObj] of Object.entries(servMap[servKey])) {
                if (dk.startsWith(ymPrefix)) curEmp[dk] = slotObj;
              }
            }
            if (Object.keys(curEmp).length) nextAll[nk] = curEmp;
            else delete nextAll[nk];
            state.driverChecksheetOverrides = nextAll;
            syncOpsStateCache?.(state, ctx);
          }
          await dismissOutboxConflict(conflictKey);
          invalidateDriverPayrollCache?.({ periodKeys: ym ? [ym] : null, evictIdb: true });
          await applyPeriodOrCardUpdate();
          showInlineBanner(host, `Menggunakan Checksheet server untuk ${drvName}.`, 'ok');
        });
      }
      return;
    }

    const csCard = e.target.closest('.cs-sheet-box.is-interactive');
    if (csCard?.dataset?.csNik) {
      handleOpenChecksheetCard(csCard.dataset.csNik);
    }
  });

  if (typeof window !== 'undefined') {
    const onOutboxCsSync = () => {
      if (!host.isConnected) {
        window.removeEventListener('ops:outbox-updated', onOutboxCsSync);
        return;
      }
      if (activeCard === 'checksheet') {
        const gridSlot = host.querySelector('#drv-cs-grid-slot');
        if (gridSlot) {
          gridSlot.innerHTML = getShownChecksheets(payroll)
            .map(c => buildSingleChecksheetCardHtml(c, state.settings, { forPrint: false }))
            .join('');
        }
      }
    };
    window.addEventListener('ops:outbox-updated', onOutboxCsSync);
  }

  mainSlot?.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const csCard = e.target.closest('.cs-sheet-box.is-interactive');
    if (csCard?.dataset?.csNik) {
      e.preventDefault();
      handleOpenChecksheetCard(csCard.dataset.csNik);
    }
  });

  host.querySelector('#drv-rep-print-all')?.addEventListener('click', () => {
    const upahAll = [
      buildSummaryPdfSheetHtml(payroll, state.settings),
      ...plottingSections.map(sec => buildDeptPdfSheetHtml(sec, payroll, state.settings))
    ].join('');
    const csAll = buildChecksheetsPrintHtml(payroll.checksheets, state.settings);
    openDomPrintPreview({
      title: `Paket Lengkap Laporan Driver (${payroll.window.headerLabel})`,
      pagesHtml: `${upahAll}${csAll}`,
      landscape: true,
      mixed: true
    });
  });

  host.querySelector('#drv-rep-pdf-all')?.addEventListener('click', () => {
    const pagesHtml = [
      buildSummaryPdfSheetHtml(payroll, state.settings),
      ...plottingSections.map(sec => buildDeptPdfSheetHtml(sec, payroll, state.settings))
    ].join('');
    openDomPrintPreview({
      title: `Driver Cost Summary — ${payroll.window.headerLabel}`,
      pagesHtml,
      landscape: false
    });
  });

  host.querySelector('#drv-rep-xlsx')?.addEventListener('click', async () => {
    const aoa = [
      ['NO', 'NAMA', 'NIK', 'UPAH PER BULAN', 'HADIR', 'LEMBUR', 'HADIR (RP)', 'LEMBUR (RP)', 'KEKURANGAN GAJI PERIODE LALU', 'UPAH BRUTO', 'POT. BPJS', 'UPAH NETTO'],
      ...payroll.summaryRows.map((r, i) => [
        i + 1, r.driver_name, r.employee_no, r.monthlyWage, Number(r.presentDays.toFixed(1)), Number(r.overtimeHours.toFixed(1)),
        r.normalPay, r.overtimePay, r.priorShortfall, r.grossPay, r.bpjsDeduction, r.netPay
      ])
    ];
    await exportSheetXlsx(`Driver_Cost_Summary_${payroll.window.periodKey}.xlsx`, 'Driver Cost Summary', aoa);
  });
}

function buildStaffMealPrintColgroupHtml(dayCount = 7) {
  const safeDays = Math.max(1, Number(dayCount || 7));
  const dayPct = (45.5 / safeDays).toFixed(3);
  return `
    <colgroup>
      <col style="width:3.2%">
      <col style="width:17.3%">
      <col style="width:9.0%">
      ${Array.from({ length: safeDays }, () => `<col style="width:${dayPct}%">`).join('')}
      <col style="width:3.5%">
      <col style="width:7.0%">
      <col style="width:6.8%">
      <col style="width:7.7%">
    </colgroup>
  `;
}

export function buildStaffMealDeptPrintBlockHtml(dept, dayMeta = [], { showDeptHeader = true, settings = null } = {}) {
  const fmtCompactNum = val => Math.round(Number(val || 0)).toLocaleString('id-ID');
  const rows = Array.isArray(dept?.rows) ? dept.rows : [];
  const totalColsCount = 7 + dayMeta.length;
  const colgroupHtml = buildStaffMealPrintColgroupHtml(dayMeta.length);

  const offColDates = new Set();
  dayMeta.forEach((m, di) => {
    if (!m?.dateStr) return;
    if (m.isSunday || m.isHoliday || m.isOffDay) {
      offColDates.add(m.dateStr);
      return;
    }
    if (rows.length > 0) {
      let offCount = 0;
      for (const row of rows) {
        const d = row.days?.[di];
        if (d && (d.isOffDay || d.isSunday || d.isHoliday || String(d.attCode || '').trim().toUpperCase() === 'OFF')) {
          offCount++;
        }
      }
      if (offCount >= Math.max(1, Math.ceil(rows.length * 0.8))) {
        offColDates.add(m.dateStr);
      }
    }
  });

  const renderCompactThead = () => `
    <thead>
      <tr>
        <th>No</th>
        <th class="l">Nama</th>
        <th>NIK</th>
        ${dayMeta.map(m => {
          const isSunOrHol = Boolean(m.isSunday || m.isHoliday || m.isOffDay || offColDates.has(m.dateStr));
          return `
          <th class="${isSunOrHol ? 'stf-print-sun' : ''}">
            ${esc(m.dayShort)}<br><small>${String(m.dayNum).padStart(2, '0')}/${String(m.monthNum).padStart(2, '0')}</small>
          </th>
        `;
        }).join('')}
        <th class="num">Hr</th>
        <th class="num">Mkn</th>
        <th class="num">Eks</th>
        <th class="num">Tot</th>
      </tr>
    </thead>
  `;

  const renderStaffRow = (r, displayNo) => {
    const exBadge = r.mealException
      ? (r.mealException.mode === 'custom_amount'
          ? ` <small>(${fmtCompactNum(r.mealException.weekdayAmount)}/${fmtCompactNum(r.mealException.saturdayAmount)})</small>`
          : ' <small>(Rp 0)</small>')
      : '';
    return `
      <tr>
        <td>${displayNo}</td>
        <td class="l"><b>${esc(r.employee_name)}</b>${exBadge}</td>
        <td class="nik">${esc(r.employee_no)}</td>
        ${(r.days || []).map(d => {
          const isOffCell = Boolean(
            d.isOffDay ||
            d.isSunday ||
            d.isHoliday ||
            offColDates.has(d.work_date) ||
            String(d.attCode || '').trim().toUpperCase() === 'OFF'
          );
          const bgCls = isOffCell ? 'stf-print-sun' : '';
          if (isOffCell) {
            return `<td class="${bgCls}">OFF</td>`;
          }
          const badgeText = formatStaffMealCellBadge(d, settings);
          const tapHint = d.check_in || d.check_out
            ? `<div class="stf-p-tap">${esc((d.check_in || '--:--').slice(0, 5))}${d.check_out ? `–${esc(d.check_out.slice(0, 5))}` : ''}</div>`
            : '';
          const mealCls = d.eligible ? 'stf-print-meal-yes' : ((d.ekstraMealAmount || 0) > 0 ? 'stf-print-meal-ekstra' : '');
          const cellCls = [bgCls, mealCls].filter(Boolean).join(' ');
          return `<td class="${cellCls}"><b>${esc(badgeText)}</b>${tapHint}</td>`;
        }).join('')}
        <td class="num"><b>${r.totalEligibleDays || 0}</b></td>
        <td class="num">${fmtCompactNum(r.totalAmount)}</td>
        <td class="num">${fmtCompactNum(r.totalEkstraMealAmount || 0)}</td>
        <td class="num"><b>${fmtCompactNum(r.totalCombinedAmount ?? r.totalAmount)}</b></td>
      </tr>
    `;
  };

  const renderEmptyFillerRows = count => Array.from({ length: count }, () => `
    <tr class="stf-print-empty-row">
      ${Array.from({ length: totalColsCount }, () => '<td>&nbsp;</td>').join('')}
    </tr>
  `).join('');

  const mid = Math.ceil(rows.length / 2);
  const leftRows = rows.slice(0, mid);
  const rightRows = rows.slice(mid);
  const pairHeight = Math.max(leftRows.length, 1);
  const leftPad = Math.max(0, pairHeight - leftRows.length);
  const rightPad = Math.max(0, pairHeight - rightRows.length);

  const subtotalTfootHtml = `
    <tfoot>
      <tr class="stf-print-dept-sub">
        <th colspan="${3 + dayMeta.length}" class="l">SUBTOTAL ${esc(dept?.department || '')}</th>
        <th class="num">${dept?.totalEligibleDays || 0}</th>
        <th class="num">${fmtCompactNum(dept?.totalAmount)}</th>
        <th class="num">${fmtCompactNum(dept?.totalEkstraMealAmount || 0)}</th>
        <th class="num">${fmtCompactNum(dept?.totalCombinedAmount ?? dept?.totalAmount)}</th>
      </tr>
    </tfoot>
  `;

  return `
    <div class="stf-print-dept-block">
      ${showDeptHeader ? `<div class="stf-print-dept-sep">DEPARTEMEN: ${esc(dept?.department || '')}</div>` : ''}
      <div class="stf-print-split-grid">
        <table class="stf-print-table stf-print-table-global stf-print-table-ultra">
          ${colgroupHtml}
          ${renderCompactThead()}
          <tbody>
            ${leftRows.map((r, i) => renderStaffRow(r, i + 1)).join('')}
            ${renderEmptyFillerRows(leftPad)}
          </tbody>
        </table>
        <table class="stf-print-table stf-print-table-global stf-print-table-ultra">
          ${colgroupHtml}
          ${renderCompactThead()}
          <tbody>
            ${rightRows.map((r, i) => renderStaffRow(r, mid + i + 1)).join('')}
            ${renderEmptyFillerRows(rightPad)}
          </tbody>
          ${subtotalTfootHtml}
        </table>
      </div>
    </div>
  `;
}

export function buildStaffMealGlobalPrintSheetHtml({
  mealRep,
  groupedMeal,
  settings,
  companyLabel = 'PT. MITRA BINAMANDIRI MAKMUR'
} = {}) {
  const fmtIdrLocal = val => `Rp ${Math.round(Number(val || 0)).toLocaleString('id-ID')}`;
  const drvCfg = settings?.driver || {};
  const stfSig = drvCfg.signatories?.staffReport || drvCfg.signatories?.summary || {
    leftLabel: 'Dibuat oleh,',
    leftName: 'Ayuk Nur Khotifah',
    leftTitle: 'HR & GA Admin',
    rightLabel: 'Mengetahui / Menyetujui,',
    rightName: 'Samsul Hariyadi',
    rightTitle: 'HR & GA Manager'
  };
  const loc = drvCfg.reportLocationLabel || 'PASURUAN';
  const dayMeta = Array.isArray(mealRep?.window?.dayMeta) ? mealRep.window.dayMeta : [];
  const departments = Array.isArray(groupedMeal?.departments) ? groupedMeal.departments : [];

  const mainBodyHtml = !departments.length
    ? `
      <table class="stf-print-table stf-print-table-global stf-print-table-ultra">
        <tbody><tr><td class="empty">Tidak ada data staff.</td></tr></tbody>
      </table>
    `
    : `
      ${departments.map((dept, deptIdx) => `
        ${deptIdx > 0 ? '<div class="stf-print-dept-gap-block"><div class="stf-print-dept-gap"></div></div>' : ''}
        ${buildStaffMealDeptPrintBlockHtml(dept, dayMeta, { showDeptHeader: true, settings })}
      `).join('')}
      <table class="stf-print-table stf-print-table-ultra stf-print-grand-table">
        <tbody>
          <tr>
            <th class="l" style="width:44%">GRAND TOTAL (GLOBAL)</th>
            <th class="num" style="width:12%">Hari Layak: ${mealRep?.grandTotalEligibleDays || 0}</th>
            <th class="num" style="width:15%">Uang Makan: ${fmtIdrLocal(mealRep?.grandTotalAmount)}</th>
            <th class="num" style="width:14%">Ekstra Meal: ${fmtIdrLocal(mealRep?.grandTotalEkstraMealAmount || 0)}</th>
            <th class="num" style="width:15%">Total: ${fmtIdrLocal(mealRep?.grandTotalCombinedAmount ?? mealRep?.grandTotalAmount)}</th>
          </tr>
        </tbody>
      </table>
    `;

  return `
    <div class="stf-pdf-sheet pkwt-print-sheet stf-pdf-sheet-compact">
      <div class="drv-pdf-header">
        <div>${esc(companyLabel)}</div>
        <div>REPORT UANG MAKAN &amp; EKSTRA MEAL STAFF (GLOBAL)</div>
        <div class="drv-pdf-header-line"><span class="drv-pdf-header-lbl">PERIODE</span>: ${esc(mealRep?.window?.label || '')}</div>
      </div>
      ${mainBodyHtml}
      ${renderTwoSignatoriesHtml(stfSig, loc, (mealRep?.window?.endDate && /^\d{4}-\d{2}-\d{2}$/.test(mealRep.window.endDate)) ? mealRep.window.endDate.split('-').reverse().join('-') : (mealRep?.window?.endDate || ''))}
    </div>
  `;
}

export { CHECKSHEET_TIME_SLOTS };
