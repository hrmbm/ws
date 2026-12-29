// Staff >> Performance Appraisal View (HR Consolidation, Pixel-Exact Master Preview, Legal Print/PDF & Lossless XLSX Export)
import {
  PA_ASPECTS,
  PA_ABSENCE_FIELDS,
  PA_WARNING_TYPES,
  PA_DEFAULT_HRD_REVIEWER,
  resolveConfiguredPaAspects,
  resolvePaWarningsIndex,
  resolvePaCutoffDate,
  computeDisciplineAudit,
  indexMonthlyRecapsByNik,
  aggregateOneYearAttendanceForEmployee,
  buildPaRecordSummary,
  clampAspectScore,
  suggestPaStepFromScore,
  toProperCaseName
} from '../../features/pa/pa-logic.js?v=20261124-hrga-workspace-22';
import {
  compactNik,
  normKey,
  getStaffPayrollPeriodWindow
} from '../../features/attendance/attendance-logic.js?v=20261124-hrga-workspace-22';
import {
  isEmployeeActive,
  normalizeCompanyEntity
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';
import {
  formatAppError
} from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  supabase
} from '../../core/supabase.js?v=20261124-hrga-workspace-22';
import {
  loadOpsState,
  loadPaWorkspaceBundle,
  savePerformanceAppraisal,
  ensureLiveEmployeesLoaded,
  enrichOpsStateWithReholzLive,
  getAllKnownEmployees,
  getOpsDataRevision,
  invalidatePaWorkspaceCaches,
  invalidatePaEvaluatorMappingsCache,
  invalidateStaffRpcCaches,
  invalidateOpsDomain,
  showInlineBanner,
  esc,
  loadDriverReportsModule,
  broadcastCacheInvalidation
} from './ops-core.js?v=20261124-hrga-workspace-22';

let _paXlsxClientModP = null;
const loadPaXlsxClientModule = () => (_paXlsxClientModP ??= import('../../features/pa/pa-xlsx-client.js?v=20261124-hrga-workspace-22'));

const PA_STATUS_META = {
  empty: { label: 'Belum Dinilai', cls: 'pa-st-empty' },
  draft: { label: 'Draf', cls: 'pa-st-draft' },
  submitted: { label: 'Dari Pimpinan', cls: 'pa-st-submitted' },
  finalized: { label: 'Final HR', cls: 'pa-st-final' }
};

function getPaStatusBadgeHtml(status = '') {
  const key = String(status || 'empty').trim().toLowerCase();
  const meta = PA_STATUS_META[key] || PA_STATUS_META.draft;
  return `<span class="pa-status-tag ${meta.cls}">${esc(meta.label)}</span>`;
}

function formatRangeHeader(rangeText = '') {
  const parts = String(rangeText || '').split('-').map(s => s.trim());
  if (parts.length === 2) {
    return `<span>${esc(parts[0])}</span><span>${esc(parts[1])}</span>`;
  }
  return `<span>${esc(rangeText)}</span><span></span>`;
}

// Exact column percentages proportional to Master Form PA/Form (2).xlsx visible cols C..S, U..X (col T hidden)
const PA_MASTER_COLGROUP_HTML = `
  <colgroup>
    <col style="width:1.07%">
    <col style="width:13.58%">
    <col style="width:0.61%">
    <col style="width:5.92%">
    <col style="width:5.92%">
    <col style="width:5.92%">
    <col style="width:2.55%">
    <col style="width:1.63%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.72%">
    <col style="width:5.36%">
    <col style="width:0.82%">
    <col style="width:3.62%">
    <col style="width:3.62%">
    <col style="width:3.62%">
  </colgroup>
`;

export function buildMasterPaSheetHtml(record = {}, paSettings = null) {
  const summary = buildPaRecordSummary(record, {}, null, null, paSettings);
  const aspects = resolveConfiguredPaAspects(paSettings);
  const year = Number(summary.appraisal_year || 2026);
  const att = summary.attendance_1yr || {};
  const warn = summary.warnings || {};
  const prevLabel = String(summary.prev_year_label || (year - 1)).trim();

  const scoreByKey = {
    aspect_1: summary.aspect_1,
    aspect_2: summary.aspect_2,
    aspect_3: summary.aspect_3,
    aspect_4: summary.aspect_4,
    aspect_5: summary.aspect_5,
    aspect_6: summary.aspect_6
  };

  const renderAspectRows = spec => {
    const groups = spec.excelGroups || [];
    const g0 = groups[0] || {};
    const g1 = groups[1] || {};
    const g2 = groups[2] || {};
    const scoreVal = scoreByKey[spec.key];
    const scoreDisplay = scoreVal !== null && scoreVal !== undefined && scoreVal !== '' ? String(scoreVal) : '';
    const scoreCellClass = spec.isDiscipline ? 'pa-m-score is-blue' : 'pa-m-score';

    return `
      <tr class="pa-m-asp-range">
        <th colspan="2" rowspan="2" class="pa-m-asp-title">${esc(spec.title)}</th>
        <th colspan="5" class="pa-m-range-cell">${formatRangeHeader(g0.rangeText)}</th>
        <th colspan="5" class="pa-m-range-cell">${formatRangeHeader(g1.rangeText)}</th>
        <th colspan="5" class="pa-m-range-cell">${formatRangeHeader(g2.rangeText)}</th>
        <td colspan="4" rowspan="2" class="pa-m-score-spacer">&nbsp;</td>
      </tr>
      <tr class="pa-m-asp-pm">
        <th colspan="5"><span>-</span><span>+</span></th>
        <th colspan="5"><span>-</span><span>+</span></th>
        <th colspan="5"><span>-</span><span>+</span></th>
      </tr>
      <tr class="pa-m-asp-body">
        <td colspan="2" class="pa-m-asp-sub">${esc(spec.subtitle)}</td>
        <td colspan="5" class="pa-m-crit-desc">${esc(g0.desc || '').replace(/\n/g, '<br>')}</td>
        <td colspan="5" class="pa-m-crit-desc">${esc(g1.desc || '').replace(/\n/g, '<br>')}</td>
        <td colspan="5" class="pa-m-crit-desc">${esc(g2.desc || '').replace(/\n/g, '<br>')}</td>
        <td colspan="4" class="${scoreCellClass}">${esc(scoreDisplay)}</td>
      </tr>
    `;
  };

  const fmtWarnVal = v => {
    const n = Number(v || 0);
    return n > 0 ? String(n) : '-';
  };
  const fmtAttVal = v => {
    const n = Number(v || 0);
    return Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '')) : '0';
  };

  return `
    <div class="pa-master-sheet">
      <div class="pa-master-outer">
        <table class="pa-master-grid">
          ${PA_MASTER_COLGROUP_HTML}
          <tbody>
            <tr class="pa-m-head-row">
              <td colspan="2" class="pa-m-year-box">${esc(String(year))}</td>
              <td colspan="19" class="pa-m-title-box">
                <div class="pa-m-title-top">FORMULIR</div>
                <div class="pa-m-title-main">EVALUASI KINERJA</div>
              </td>
            </tr>
            <tr class="pa-m-gap-row"><td colspan="21"></td></tr>
            <tr class="pa-m-meta-row">
              <td colspan="2" class="pa-m-meta-lbl">Nama</td>
              <td class="pa-m-meta-colon">:</td>
              <td colspan="18" class="pa-m-meta-val">${esc(summary.employee_name || '-')}</td>
            </tr>
            <tr class="pa-m-meta-row">
              <td colspan="2" class="pa-m-meta-lbl">NIK</td>
              <td class="pa-m-meta-colon">:</td>
              <td colspan="18" class="pa-m-meta-val">${esc(summary.employee_no || '-')}</td>
            </tr>
            <tr class="pa-m-meta-row">
              <td colspan="2" class="pa-m-meta-lbl">Departemen</td>
              <td class="pa-m-meta-colon">:</td>
              <td colspan="18" class="pa-m-meta-val">${esc(summary.department || '-')}</td>
            </tr>
            <tr class="pa-m-meta-row">
              <td colspan="2" class="pa-m-meta-lbl">Jabatan</td>
              <td class="pa-m-meta-colon">:</td>
              <td colspan="18" class="pa-m-meta-val">${esc(summary.position || '-')}</td>
            </tr>
            <tr class="pa-m-gap-double"><td colspan="21"></td></tr>
            <tr class="pa-m-eval-head1">
              <th colspan="2" rowspan="2" class="pa-m-th-gray">Aspek Yang Dinilai</th>
              <th colspan="15" class="pa-m-th-gray">Kriteria Penilaian</th>
              <th colspan="4" rowspan="2" class="pa-m-th-gray">Nilai</th>
            </tr>
            <tr class="pa-m-eval-head2">
              <th colspan="5" class="pa-m-th-sub">Kurang</th>
              <th colspan="5" class="pa-m-th-sub">Cukup</th>
              <th colspan="5" class="pa-m-th-sub">Baik</th>
            </tr>
            ${aspects.map(renderAspectRows).join('')}
            <tr class="pa-m-ftr-row52">
              <td colspan="7" class="pa-m-blank"></td>
              <td colspan="2" class="pa-m-blank"></td>
              <th colspan="8" class="pa-m-warn-title">Jenis Teguran / Surat Peringatan (Dalam 1 tahun)</th>
              <th colspan="4" class="pa-m-total-lbl">Total Nilai</th>
            </tr>
            <tr class="pa-m-ftr-row53">
              <td colspan="2" class="pa-m-sign-lbl">Penilai I (Atasan Langsung)</td>
              <td class="pa-m-sign-colon">:</td>
              <td colspan="4" class="pa-m-sign-val">${esc(summary.penilai_1 || '')}</td>
              <td colspan="2" class="pa-m-blank"></td>
              <th colspan="2" class="pa-m-warn-sub">TgrnTertulis</th>
              <th colspan="2" class="pa-m-warn-sub">SP 1</th>
              <th colspan="2" class="pa-m-warn-sub">SP 2</th>
              <th colspan="2" class="pa-m-warn-sub">SP 3</th>
              <td colspan="4" rowspan="2" class="pa-m-total-val">${summary.total_score !== null && summary.total_score !== undefined ? esc(String(summary.total_score)) : ''}</td>
            </tr>
            <tr class="pa-m-ftr-row54">
              <td colspan="2" class="pa-m-sign-lbl">Penilai II (Atasan satu tingkat diatas)</td>
              <td class="pa-m-sign-colon">:</td>
              <td colspan="4" class="pa-m-sign-val">${esc(summary.penilai_2 || '')}</td>
              <td colspan="2" class="pa-m-blank"></td>
              <td colspan="2" class="pa-m-warn-val">${esc(fmtWarnVal(warn.tgrn_tertulis))}</td>
              <td colspan="2" class="pa-m-warn-val">${esc(fmtWarnVal(warn.sp1))}</td>
              <td colspan="2" class="pa-m-warn-val">${esc(fmtWarnVal(warn.sp2))}</td>
              <td colspan="2" class="pa-m-warn-val">${esc(fmtWarnVal(warn.sp3))}</td>
            </tr>
            <tr class="pa-m-ftr-row55">
              <td colspan="2" class="pa-m-sign-lbl">Mengetahui HRD</td>
              <td class="pa-m-sign-colon">:</td>
              <td colspan="4" class="pa-m-sign-val">${esc(summary.hrd_reviewer || '')}</td>
              <td colspan="10" class="pa-m-blank"></td>
              <th colspan="4" class="pa-m-total-lbl">(+) Step</th>
            </tr>
            <tr class="pa-m-ftr-row56">
              <td colspan="9" class="pa-m-blank"></td>
              <th colspan="8" class="pa-m-att-title">Jumlah Hari Absen selama 1 tahun</th>
              <td colspan="4" rowspan="2" class="pa-m-step-val">${esc(summary.step_plus || '')}</td>
            </tr>
            <tr class="pa-m-ftr-row57">
              <td colspan="3" class="pa-m-blank"></td>
              <th class="pa-m-prev-hdr">NILAI</th>
              <th class="pa-m-prev-hdr">(+) STEP</th>
              <td colspan="3" class="pa-m-blank"></td>
              <th class="pa-m-att-hdr">Terlambat</th>
              <th class="pa-m-att-hdr">Mangkir</th>
              <th class="pa-m-att-hdr">SDR</th>
              <th class="pa-m-att-hdr">Dtg Siang</th>
              <th class="pa-m-att-hdr">P. Gaji</th>
              <th class="pa-m-att-hdr">P. Cuti</th>
              <th class="pa-m-att-hdr">Plg Awal</th>
              <th class="pa-m-att-hdr">Cuti</th>
              <th class="pa-m-att-hdr">Cuti Istimewa</th>
            </tr>
            <tr class="pa-m-ftr-row58">
              <td colspan="2" class="pa-m-prev-lbl">Hasil Penilaian Tahun Lalu (${esc(prevLabel || '………')})</td>
              <td class="pa-m-prev-colon">:</td>
              <td class="pa-m-prev-val">${esc(summary.prev_year_score || '')}</td>
              <td class="pa-m-prev-val">${esc(summary.prev_year_step || '')}</td>
              <td colspan="3" class="pa-m-blank"></td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.terlambat))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.mangkir))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.sdr))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.ds ?? att.itb))}</td>
              <td class="pa-m-att-val">${att.p_gaji === null || att.p_gaji === undefined || att.p_gaji === '' ? '0' : esc(fmtAttVal(att.p_gaji))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.p_cuti))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.pulang_awal))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.cuti))}</td>
              <td class="pa-m-att-val">${esc(fmtAttVal(att.cuti_ist))}</td>
              <td colspan="4" class="pa-m-blank"></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function buildPaStandalonePrintStyle() {
  return `
    <style>
      @page paLegal { size: legal landscape; margin: 5mm 7mm; }
      * { box-sizing: border-box; }
      .pa-print-sheet {
        page: paLegal;
        width: 341mm;
        max-width: 100%;
        padding: 3mm 4mm;
        background: #ffffff;
        box-shadow: 0 18px 46px rgba(0, 0, 0, .35);
        color: #000000;
      }
      .pa-master-sheet {
        font-family: Calibri, Arial, Helvetica, sans-serif;
        color: #000000;
        background: #ffffff;
      }
      .pa-master-outer {
        border: 1px solid #000000;
        padding: 4px 5px 10px 5px;
        background: #ffffff;
      }
      .pa-master-grid {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        font-size: 8.6px;
        line-height: 1.22;
        color: #000000;
        font-variant-numeric: tabular-nums;
      }
      .pa-master-grid th,
      .pa-master-grid td {
        padding: 2px 4px;
        color: #000000;
        vertical-align: middle;
        word-wrap: break-word;
      }
      .pa-m-year-box {
        font-family: 'Bookman Old Style', Georgia, serif;
        font-size: 19px;
        font-weight: 700;
        text-align: center;
        border: 1px solid #000000;
        background: #ffffff !important;
        padding: 4px !important;
      }
      .pa-m-title-box {
        text-align: center;
        border: 1px solid #000000;
        background: #ffffff !important;
        padding: 3px 6px !important;
      }
      .pa-m-title-top {
        font-family: 'Bookman Old Style', Georgia, serif;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.08em;
        line-height: 1.15;
      }
      .pa-m-title-main {
        font-family: 'Bookman Old Style', Georgia, serif;
        font-size: 16px;
        font-weight: 700;
        letter-spacing: 0.04em;
        line-height: 1.15;
      }
      .pa-m-gap-row td { height: 5px; padding: 0 !important; border: 0 !important; }
      .pa-m-gap-double td { height: 6px; padding: 0 !important; border: 0 !important; border-bottom: 3px double #000000 !important; }
      .pa-m-meta-row td { padding: 2px 4px; font-size: 9px; border: 0; }
      .pa-m-meta-lbl { font-weight: 400; background: #ffffff !important; }
      .pa-m-meta-colon { text-align: center; font-weight: 400; background: #ffffff !important; padding: 2px 0 !important; }
      .pa-m-meta-val { background: #fbe5d6 !important; font-weight: 700; color: #000000; }
      .pa-m-th-gray {
        background: #c0c0c0 !important;
        font-weight: 700;
        text-align: center;
        font-size: 10.5px;
        border: 1px solid #000000;
        padding: 3px 4px;
      }
      .pa-m-th-sub {
        background: #c0c0c0 !important;
        font-weight: 700;
        text-align: center;
        font-size: 10.5px;
        border: 1px solid #000000;
        padding: 2.5px 4px;
      }
      .pa-m-asp-range th {
        border: 1px solid #000000;
        padding: 1.5px 4px;
        font-size: 8.5px;
      }
      .pa-m-asp-title {
        text-align: left;
        font-size: 9px !important;
        font-weight: 700;
        background: #c0c0c0 !important;
        vertical-align: middle !important;
      }
      .pa-m-range-cell {
        background: #ffffff !important;
        font-weight: 400;
        border-bottom: 0 !important;
      }
      .pa-m-range-cell > span,
      .pa-m-asp-pm th > span {
        display: inline-block;
        width: 50%;
        text-align: center;
      }
      .pa-m-asp-pm th {
        background: #ffffff !important;
        font-size: 8.5px;
        font-weight: 400;
        border: 1px solid #000000;
        border-top: 0 !important;
        padding: 0 4px 1.5px 4px !important;
        line-height: 1.05;
      }
      .pa-m-score-spacer {
        background: #ffffff !important;
        border: 1px solid #000000;
        padding: 1px !important;
      }
      .pa-m-asp-sub {
        font-size: 8.5px;
        vertical-align: top !important;
        border: 1px solid #000000;
        background: #ffffff !important;
      }
      .pa-m-crit-desc {
        font-size: 8.4px;
        vertical-align: top !important;
        border: 1px solid #000000;
        background: #ffffff !important;
        padding: 2.5px 4px;
      }
      .pa-m-score {
        text-align: center;
        font-size: 13px;
        font-weight: 700;
        border: 1px solid #000000;
        background: #ffffff !important;
        vertical-align: middle !important;
      }
      .pa-m-score.is-blue {
        background: #fbe5d6 !important;
      }
      .pa-m-blank { border: 0 !important; background: transparent !important; padding: 1px !important; }
      .pa-m-ftr-row52 td, .pa-m-ftr-row52 th { padding-top: 4px; }
      .pa-m-sign-lbl {
        border: 1px solid #000000;
        background: #ffffff !important;
        text-align: left;
        font-size: 8.6px;
        padding: 2.5px 4px;
      }
      .pa-m-sign-colon {
        border: 0 !important;
        border-left: 1px solid #000000 !important;
        border-right: 1px solid #000000 !important;
        text-align: center;
        background: #ffffff !important;
        padding: 2px 0 !important;
      }
      .pa-m-sign-val {
        border: 1px solid #000000;
        background: #ffffff !important;
        font-size: 8.6px;
        font-weight: 600;
        text-align: left;
        padding: 2.5px 4px;
      }
      .pa-m-warn-title {
        border-top: 1px solid #000000;
        border-bottom: 1px solid #000000;
        border-left: 0;
        border-right: 0;
        background: #ffffff !important;
        font-weight: 700;
        text-align: center;
        font-size: 9px;
      }
      .pa-m-warn-sub {
        border: 1px solid #000000;
        background: #c0c0c0 !important;
        font-weight: 700;
        text-align: center;
        font-size: 8.8px;
      }
      .pa-m-warn-val {
        border: 1px solid #000000;
        background: #fbe5d6 !important;
        text-align: center;
        font-weight: 600;
        font-size: 8.8px;
      }
      .pa-m-total-lbl {
        border: 1px solid #000000;
        border-bottom: 0 !important;
        background: #ffffff !important;
        font-weight: 700;
        text-align: center;
        font-size: 9px;
        padding: 2px 4px;
      }
      .pa-m-total-val, .pa-m-step-val {
        border: 1px solid #000000;
        border-top: 0 !important;
        background: #ffffff !important;
        text-align: center;
        font-size: 13px;
        font-weight: 700;
        height: 24px;
        padding: 2px 4px;
      }
      .pa-m-att-title {
        border-bottom: 1px solid #000000;
        background: #ffffff !important;
        font-weight: 700;
        text-align: center;
        font-size: 9px;
      }
      .pa-m-prev-hdr {
        border: 1px solid #000000;
        background: #c0c0c0 !important;
        font-weight: 700;
        text-align: center;
        font-size: 8.2px;
      }
      .pa-m-att-hdr {
        border: 1px solid #000000;
        background: #c0c0c0 !important;
        font-weight: 700;
        text-align: center;
        font-size: 7.5px;
        line-height: 1.1;
        padding: 2px 1.5px !important;
      }
      .pa-m-prev-lbl {
        border: 0 !important;
        background: #ffffff !important;
        text-align: left;
        font-size: 8.5px;
      }
      .pa-m-prev-colon {
        border: 0 !important;
        text-align: center;
        background: #ffffff !important;
        padding: 2px 0 !important;
      }
      .pa-m-prev-val {
        border: 1px solid #000000;
        background: #ffffff !important;
        text-align: center;
        font-weight: 700;
        font-size: 8.8px;
      }
      .pa-m-att-val {
        border: 1px solid #000000;
        background: #fbe5d6 !important;
        text-align: center;
        font-weight: 600;
        font-size: 8.6px;
        padding: 2.5px 1.5px !important;
      }
      @media print {
        body { margin: 0; background: #ffffff; }
        .pa-print-sheet {
          page: paLegal;
          width: 100% !important;
          min-height: 0 !important;
          max-width: none !important;
          box-shadow: none !important;
          padding: 0 !important;
          margin: 0 !important;
          page-break-after: always;
          break-after: page;
        }
        .pa-print-sheet:last-child {
          page-break-after: auto;
          break-after: auto;
        }
      }
    </style>
  `;
}

function triggerBlobDownload(blob, fileName = 'Performance_Appraisal.xlsx') {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function printOrDownloadPaPdf(host, records = [], { year = 2026, title = '', fileName = '' } = {}) {
  const cleanRecords = (Array.isArray(records) ? records : [records]).filter(Boolean);
  if (!cleanRecords.length) {
    showInlineBanner(host, 'Tidak ada data Performance Appraisal untuk dicetak.', 'error');
    return;
  }
  const resolvedTitle = title || (cleanRecords.length === 1
    ? `PA ${year} - ${cleanRecords[0].employee_name} (${cleanRecords[0].employee_no})`
    : `PA Batch ${year} (${cleanRecords.length} Karyawan)`);
  const resolvedFile = (fileName || (cleanRecords.length === 1
    ? `PA_${year}_${cleanRecords[0].employee_no || ''}_${cleanRecords[0].employee_name || 'Karyawan'}.pdf`
    : `PA_Batch_${year}_${cleanRecords.length}_Karyawan.pdf`)).replace(/[^A-Za-z0-9._-]+/g, '_');

  const pagesMarkup = cleanRecords.map(rec =>
    `<section class="pa-print-sheet">${buildMasterPaSheetHtml(rec, host.__paCtrl?.paSettings || null)}</section>`
  ).join('');
  const styleMarkup = buildPaStandalonePrintStyle();
  const fullHtmlDoc = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${esc(resolvedTitle)}</title>${styleMarkup}</head><body>${pagesMarkup}</body></html>`;

  const isStaticHost = typeof location !== 'undefined' && /\.github\.io$/i.test(location.hostname || '');
  let accessToken = '';
  if (!isStaticHost && supabase?.auth?.getSession) {
    const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: null }));
    accessToken = sessData?.session?.access_token || '';
  }

  if (!isStaticHost && accessToken) {
    try {
      const doRender = token => fetch('./api/pa/render-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ html: fullHtmlDoc, fileName: resolvedFile })
      });
      let resp = await doRender(accessToken);
      if (resp.status === 401 && supabase?.auth?.refreshSession) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        const freshToken = refreshed?.data?.session?.access_token || '';
        if (freshToken) resp = await doRender(freshToken);
      }
      const ctype = (resp.headers.get('content-type') || '').toLowerCase();
      if (resp.ok && ctype.includes('application/pdf')) {
        const rawBytes = new Uint8Array(await resp.arrayBuffer());
        if (rawBytes.length > 4 && rawBytes[0] === 0x25 && rawBytes[1] === 0x50 && rawBytes[2] === 0x44 && rawBytes[3] === 0x46) {
          triggerBlobDownload(new Blob([rawBytes], { type: 'application/pdf' }), resolvedFile);
          showInlineBanner(host, `PDF Master PA (${cleanRecords.length} karyawan) berhasil diunduh.`, 'ok');
          return;
        }
      }
    } catch {
      // Fall through cleanly to print preview fallback
    }
  }

  const drvRep = await loadDriverReportsModule();
  drvRep.openDomPrintPreview({
    title: resolvedTitle,
    pagesHtml: `${styleMarkup}${pagesMarkup}`,
    mixed: true
  });
}

async function exportPaRecordsToMasterXlsx(host, records = [], fileName = '') {
  const cleanRecords = (Array.isArray(records) ? records : [records]).filter(Boolean);
  if (!cleanRecords.length) {
    showInlineBanner(host, 'Tidak ada data Performance Appraisal untuk diekspor.', 'error');
    return;
  }
  try {
    const { generateMasterPaXlsxBlob } = await loadPaXlsxClientModule();
    const blob = await generateMasterPaXlsxBlob(cleanRecords);
    const fallbackName = cleanRecords.length === 1
      ? `PA_${cleanRecords[0].appraisal_year || 2026}_${cleanRecords[0].employee_no || ''}_${cleanRecords[0].employee_name || 'Karyawan'}.xlsx`
      : `PA_Batch_${cleanRecords[0].appraisal_year || 2026}_${cleanRecords.length}_Karyawan.xlsx`;
    triggerBlobDownload(blob, (fileName || fallbackName).replace(/[^A-Za-z0-9._-]+/g, '_'));
    showInlineBanner(host, `File Excel Master PA (${cleanRecords.length} karyawan) berhasil diunduh.`, 'ok');
  } catch (err) {
    showInlineBanner(host, `Gagal mengekspor Master Form PA (.xlsx): ${formatAppError(err, 'Gagal memproses template Excel')}`, 'error');
  }
}

const formatPaScoreCell = val => (val !== null && val !== undefined && val !== '' ? String(val) : '—');

function buildConclusionRowsHtml(entries = []) {
  if (!entries.length) {
    return '<tr><td colspan="15" class="empty">Tidak ada data karyawan.</td></tr>';
  }
  const chunks = new Array(entries.length);
  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    const s = entry.summary;
    chunks[idx] = `
      <tr data-pa-nik="${esc(entry.nikKey)}">
        <td class="num">${idx + 1}</td>
        <td><strong>${esc(s.employee_name || '-')}</strong></td>
        <td><code>${esc(s.employee_no || '-')}</code></td>
        <td>${esc(s.department || '-')}</td>
        <td class="num">${formatPaScoreCell(s.aspect_1)}</td>
        <td class="num">${formatPaScoreCell(s.aspect_2)}</td>
        <td class="num">${formatPaScoreCell(s.aspect_3)}</td>
        <td class="num">${formatPaScoreCell(s.aspect_4)}</td>
        <td class="num">${formatPaScoreCell(s.aspect_5)}</td>
        <td class="num"><strong>${formatPaScoreCell(s.aspect_6)}</strong></td>
        <td class="num"><strong>${formatPaScoreCell(s.total_score)}</strong></td>
        <td>${esc(s.penilai_1 || '')}</td>
        <td>${esc(s.penilai_2 || '')}</td>
        <td>${getPaStatusBadgeHtml(entry.displayStatus)}</td>
        <td>
          <div class="pa-concl-actions">
            <button type="button" class="btn btn-sm btn-secondary pa-concl-edit" data-pa-nik="${esc(entry.nikKey)}">Edit</button>
            <button type="button" class="btn btn-sm btn-ghost pa-concl-audit" data-pa-nik="${esc(entry.nikKey)}">Audit</button>
            <button type="button" class="btn btn-sm btn-ghost pa-concl-xlsx" data-pa-nik="${esc(entry.nikKey)}">Excel</button>
          </div>
        </td>
      </tr>
    `;
  }
  return chunks.join('');
}

function buildRosterRowInnerHtml(entry) {
  const s = entry.summary;
  const a15Text = s.user_complete ? String(s.user_subtotal) : `${s.user_subtotal}*`;
  return `
    <td>
      <div class="pa-roster-name">${esc(s.employee_name || '-')}</div>
      <div class="pa-roster-sub">${esc(s.employee_no || '-')} · ${esc(s.position || '-')}</div>
    </td>
    <td>${esc(s.department || '-')}</td>
    <td class="num">${esc(a15Text)}</td>
    <td class="num"><strong>${s.aspect_6 ?? '-'}</strong></td>
    <td class="num"><strong>${s.total_score ?? '-'}</strong></td>
    <td>${esc(s.step_plus || '-')}</td>
    <td>${getPaStatusBadgeHtml(entry.displayStatus)}</td>
  `;
}

function buildRosterRowsHtml(entries = [], selectedNik = '') {
  if (!entries.length) {
    return '<tr><td colspan="7" class="empty">Tidak ada data.</td></tr>';
  }
  const chunks = new Array(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const isSel = selectedNik && selectedNik === entry.nikKey;
    chunks[i] = `<tr class="pa-roster-row ${isSel ? 'is-selected' : ''}" data-pa-nik="${esc(entry.nikKey)}">${buildRosterRowInnerHtml(entry)}</tr>`;
  }
  return chunks.join('');
}

function filterPaEntries(allEntries = [], { entityFilter = 'ALL', deptFilter = 'ALL', statusFilter = 'ALL', searchQuery = '' } = {}) {
  const q = searchQuery ? normKey(searchQuery) : '';
  const deptUpper = deptFilter !== 'ALL' ? deptFilter.toUpperCase() : '';
  return allEntries.filter(entry => {
    if (entityFilter !== 'ALL' && entry.entityNorm !== entityFilter) return false;
    if (deptUpper && entry.deptUpper !== deptUpper) return false;
    if (statusFilter !== 'ALL' && entry.displayStatus !== statusFilter) return false;
    if (q && !entry.searchHay.includes(q)) return false;
    return true;
  });
}

async function fetchCompiledPaDataset(ctx, year) {
  let [, state, bundle] = await Promise.all([
    ensureLiveEmployeesLoaded(ctx).catch(() => []),
    loadOpsState(ctx, false, { domain: ctx.isDemoMode ? 'attendance' : 'settings' }),
    loadPaWorkspaceBundle(ctx, { year })
  ]);

  const evaluatorMappings = bundle?.evaluatorMappings || { byDepartment: {}, byEmployeeNik: {} };
  const monthlyRecaps = Array.isArray(bundle?.monthlyRecaps) ? bundle.monthlyRecaps : [];
  const paRecords = Array.isArray(bundle?.paRecords) ? bundle.paRecords : [];
  const decRows = Array.isArray(bundle?.decemberRows) ? bundle.decemberRows : [];
  const assistanceRecords = Array.isArray(bundle?.assistanceRecords) ? bundle.assistanceRecords : [];
  const paSettings = bundle?.opsSettings?.pa || state?.settings?.pa || null;
  const paCutoff = resolvePaCutoffDate(year, paSettings);
  if (!decRows.length && !state?.rawEvents?.length && !ctx.isDemoMode) {
    state = await loadOpsState(ctx, false, { domain: 'attendance', includeRawEvents: true }).catch(() => state);
    const effCfg = bundle?.opsSettings || state?.settings || null;
    if (effCfg?.reholz?.enabled !== false && state && (!paCutoff.enabled || paCutoff.maxMonth >= 12)) {
      const decWin = getStaffPayrollPeriodWindow(`${year}-12`, effCfg);
      const effEnd = (paCutoff.enabled && paCutoff.cutoffDate && paCutoff.cutoffDate < decWin.endDate)
        ? paCutoff.cutoffDate
        : decWin.endDate;
      if (effEnd >= decWin.startDate) {
        await enrichOpsStateWithReholzLive(state, ctx, { startDate: decWin.startDate, endDate: effEnd }).catch(() => null);
      }
    }
  }
  const warningsByNik = resolvePaWarningsIndex(assistanceRecords, year);

  const recapsIndex = indexMonthlyRecapsByNik(monthlyRecaps, year);
  const decRowByNik = new Map();
  for (const r of decRows) {
    const nk = compactNik(r?.employee_no || r?.norm_nik || '');
    if (nk) decRowByNik.set(nk, r);
  }

  const paByNik = new Map();
  for (const rec of paRecords) {
    const nk = compactNik(rec.norm_nik || rec.employee_no || '');
    if (nk) paByNik.set(nk, rec);
  }

  const allEmployees = getAllKnownEmployees(ctx)
    .filter(e => e && isEmployeeActive(e) && !/ADMIN/i.test(String(e.employee_no || '')))
    .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id'));

  const allEntries = new Array(allEmployees.length);
  const entryByNik = new Map();
  const deptSet = new Set();

  for (let i = 0; i < allEmployees.length; i++) {
    const emp = allEmployees[i];
    const nikKey = compactNik(emp.employee_no || '');
    const saved = paByNik.get(nikKey) || null;
    const decSummaryRow = decRowByNik.get(nikKey) || null;
    const effSettings = bundle?.opsSettings || state?.settings || null;
    const oneYearAtt = aggregateOneYearAttendanceForEmployee({
      employee: emp,
      year,
      recapsIndex,
      decemberSummaryRow: decSummaryRow,
      rawEvents: state?.rawEvents || [],
      staffReviews: state?.staffReviews || [],
      calendarDays: state?.calendarDays || [],
      conditionalHolidays: state?.conditionalHolidays || [],
      opsSettings: effSettings,
      paSettings
    });
    const syncedWarnings = warningsByNik.get(nikKey) || { tgrn_tertulis: 0, sp1: 0, sp2: 0, sp3: 0 };
    const hasLiveMonths = Array.isArray(oneYearAtt?.months_covered) && oneYearAtt.months_covered.length > 0;
    const isFinal = saved?.status === 'finalized';
    const summary = buildPaRecordSummary(
      saved
        ? {
            ...saved,
            appraisal_year: year,
            ...(hasLiveMonths && !isFinal ? { attendance_1yr: oneYearAtt, aspect_6: null } : {}),
            ...(!isFinal && assistanceRecords.length ? { warnings: syncedWarnings, aspect_6: null } : {})
          }
        : {
            appraisal_year: year,
            status: 'empty',
            warnings: syncedWarnings
          },
      emp,
      oneYearAtt,
      evaluatorMappings,
      paSettings
    );
    const hasSaved = Boolean(saved);
    const displayStatus = hasSaved ? (saved.status || 'draft') : 'empty';
    const deptTrim = String(emp.department || '').trim();
    if (deptTrim) deptSet.add(deptTrim);

    const entry = {
      employee: emp,
      nikKey,
      entityNorm: normalizeCompanyEntity(emp.company_entity || 'MITRA'),
      deptUpper: deptTrim.toUpperCase(),
      searchHay: normKey(`${emp.full_name} ${emp.employee_no} ${emp.department} ${emp.position}`),
      hasSaved,
      displayStatus,
      oneYearAtt,
      summary: {
        ...summary,
        status: displayStatus
      }
    };
    allEntries[i] = entry;
    if (nikKey) entryByNik.set(nikKey, entry);
  }

  const departments = [...deptSet].sort((a, b) => a.localeCompare(b, 'id'));
  return {
    year,
    dataRev: getOpsDataRevision(),
    isDemoMode: Boolean(ctx.isDemoMode),
    evaluatorMappings,
    paSettings,
    allEntries,
    entryByNik,
    departments
  };
}

export async function renderStaffPerformanceAppraisalView(host, ctx) {
  const currentYear = Number(host.dataset.paYear || 2026);
  host.dataset.paYear = String(currentYear);
  host.dataset.paEntity = host.dataset.paEntity || 'ALL';
  host.dataset.paDept = host.dataset.paDept || 'ALL';
  host.dataset.paStatus = host.dataset.paStatus || 'ALL';
  host.dataset.paQuery = host.dataset.paQuery || '';
  const initialCard = (host.dataset.paCard === 'manual' || host.dataset.paCard === 'audit')
    ? host.dataset.paCard
    : 'conclusion';
  host.dataset.paCard = initialCard;

  let ctrl = host.__paCtrl;
  const revNow = getOpsDataRevision();
  const needsReload = !ctrl
    || ctrl.year !== currentYear
    || ctrl.isDemoMode !== Boolean(ctx.isDemoMode)
    || ctrl.ctxRef !== ctx
    || ctrl.dataRev !== revNow
    || !host.querySelector('#paWorkspaceRoot');

  if (needsReload) {
    const prevTimer = ctrl?.previewTimer;
    if (prevTimer) clearTimeout(prevTimer);
    if (ctrl?.previewRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(ctrl.previewRaf);
    }

    const dataset = await fetchCompiledPaDataset(ctx, currentYear);
    ctrl = {
      ...dataset,
      ctxRef: ctx,
      filteredEntries: [],
      conclusionDirty: true,
      manualDirty: true,
      auditDirty: true,
      manualRenderedOnce: false,
      conclusionRenderedOnce: false,
      auditRenderedOnce: false,
      previewTimer: null,
      previewRaf: 0,
      manualStepTouched: false
    };
    host.__paCtrl = ctrl;
  }

  const applyFiltersAndUpdateList = () => {
    const entityFilter = host.dataset.paEntity || 'ALL';
    const deptFilter = host.dataset.paDept || 'ALL';
    const statusFilter = host.dataset.paStatus || 'ALL';
    const searchQuery = String(host.dataset.paQuery || '').trim();
    ctrl.filteredEntries = filterPaEntries(ctrl.allEntries, {
      entityFilter,
      deptFilter,
      statusFilter,
      searchQuery
    });
    const curSel = host.dataset.paSelectedNik || '';
    const activeEntry = ctrl.filteredEntries.find(e => e.nikKey === curSel) || ctrl.filteredEntries[0] || null;
    host.dataset.paSelectedNik = activeEntry ? activeEntry.nikKey : '';
    ctrl.conclusionDirty = true;
    ctrl.manualDirty = true;
    ctrl.auditDirty = true;
  };

  const renderConclusionSection = () => {
    const sec = host.querySelector('#paConclusionSection');
    if (!sec) return;
    if (!ctrl.conclusionRenderedOnce) {
      sec.innerHTML = `
        <div class="card ops-card">
          <div class="ops-head" style="margin-bottom:10px;">
            <div>
              <h3>PA Conclusion (<span id="paConclCount">${ctrl.filteredEntries.length}</span>)</h3>
            </div>
            <div class="ops-actions">
              <button type="button" class="btn btn-primary btn-sm" id="paConclPrintBatchBtn">Print Batch PDF</button>
            </div>
          </div>
          <div class="table-wrap">
            <table class="data-table pa-conclusion-table" data-no-filter="true">
              <thead>
                <tr>
                  <th class="num">No</th>
                  <th>Nama</th>
                  <th>NIK</th>
                  <th>Dept</th>
                  <th class="num">A1</th>
                  <th class="num">A2</th>
                  <th class="num">A3</th>
                  <th class="num">A4</th>
                  <th class="num">A5</th>
                  <th class="num">A6</th>
                  <th class="num">Total Poin</th>
                  <th>Penilai I</th>
                  <th>Penilai II</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody id="paConclusionTbody">${buildConclusionRowsHtml(ctrl.filteredEntries)}</tbody>
            </table>
          </div>
        </div>
      `;
      ctrl.conclusionRenderedOnce = true;
    } else if (ctrl.conclusionDirty) {
      const cntEl = sec.querySelector('#paConclCount');
      const tbodyEl = sec.querySelector('#paConclusionTbody');
      if (cntEl) cntEl.textContent = String(ctrl.filteredEntries.length);
      if (tbodyEl) tbodyEl.innerHTML = buildConclusionRowsHtml(ctrl.filteredEntries);
    }
    ctrl.conclusionDirty = false;
  };

  const selectManualEmployee = (nik, { scrollRoster = false } = {}) => {
    const matched = ctrl.filteredEntries.find(e => e.nikKey === nik)
      || ctrl.entryByNik.get(nik)
      || ctrl.filteredEntries[0]
      || null;
    const nextNik = matched ? matched.nikKey : '';
    host.dataset.paSelectedNik = nextNik;

    if (ctrl.previewTimer) {
      clearTimeout(ctrl.previewTimer);
      ctrl.previewTimer = null;
    }
    if (ctrl.previewRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(ctrl.previewRaf);
      ctrl.previewRaf = 0;
    }
    ctrl.manualStepTouched = false;

    const rosterTbody = host.querySelector('#paRosterTbody');
    if (rosterTbody) {
      const prevRow = rosterTbody.querySelector('tr.pa-roster-row.is-selected');
      if (prevRow && prevRow.getAttribute('data-pa-nik') !== nextNik) {
        prevRow.classList.remove('is-selected');
      }
      const nextRow = nextNik ? rosterTbody.querySelector(`tr.pa-roster-row[data-pa-nik="${CSS?.escape ? CSS.escape(nextNik) : nextNik}"]`) : null;
      if (nextRow) {
        nextRow.classList.add('is-selected');
        if (scrollRoster && typeof nextRow.scrollIntoView === 'function') {
          nextRow.scrollIntoView({ block: 'nearest' });
        }
      }
    }

    const detailPane = host.querySelector('#paDetailPane');
    if (detailPane) {
      detailPane.innerHTML = matched
        ? renderPaDetailPaneHtml(matched, ctrl.paSettings)
        : '<div class="card ops-card"><p class="ops-sub">Belum ada karyawan terpilih.</p></div>';
    }
  };

  const renderManualSection = () => {
    const sec = host.querySelector('#paManualSection');
    if (!sec) return;
    const selectedNik = host.dataset.paSelectedNik || '';
    const activeEntry = ctrl.filteredEntries.find(e => e.nikKey === selectedNik)
      || ctrl.filteredEntries[0]
      || null;
    const activeNik = activeEntry ? activeEntry.nikKey : '';
    if (activeNik) host.dataset.paSelectedNik = activeNik;

    if (!ctrl.manualRenderedOnce) {
      sec.innerHTML = `
        <div class="pa-admin-split">
          <div class="card ops-card pa-roster-card">
            <div class="ops-head" style="margin-bottom:8px;">
              <div>
                <h3>Daftar Karyawan (<span id="paRosterCount">${ctrl.filteredEntries.length}</span>)</h3>
              </div>
            </div>
            <div class="table-wrap pa-roster-table-wrap">
              <table class="data-table pa-roster-table" data-no-filter="true">
                <thead>
                  <tr>
                    <th>Karyawan</th>
                    <th>Dept</th>
                    <th class="num">A1–A5</th>
                    <th class="num">Disiplin</th>
                    <th class="num">Total</th>
                    <th>Step</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody id="paRosterTbody">${buildRosterRowsHtml(ctrl.filteredEntries, activeNik)}</tbody>
              </table>
            </div>
          </div>

          <div class="pa-detail-col" id="paDetailPane">
            ${activeEntry ? renderPaDetailPaneHtml(activeEntry, ctrl.paSettings) : `
              <div class="card ops-card">
                <p class="ops-sub">Belum ada karyawan terpilih.</p>
              </div>
            `}
          </div>
        </div>
      `;
      ctrl.manualRenderedOnce = true;
    } else if (ctrl.manualDirty) {
      const cntEl = sec.querySelector('#paRosterCount');
      const rosterTbody = sec.querySelector('#paRosterTbody');
      if (cntEl) cntEl.textContent = String(ctrl.filteredEntries.length);
      if (rosterTbody) rosterTbody.innerHTML = buildRosterRowsHtml(ctrl.filteredEntries, activeNik);
      selectManualEmployee(activeNik);
    }
    ctrl.manualDirty = false;
  };

  const selectAuditEmployee = (nik, { scrollRoster = false } = {}) => {
    const matched = ctrl.filteredEntries.find(e => e.nikKey === nik)
      || ctrl.entryByNik.get(nik)
      || ctrl.filteredEntries[0]
      || null;
    const nextNik = matched ? matched.nikKey : '';
    host.dataset.paSelectedNik = nextNik;

    const rosterTbody = host.querySelector('#paAuditRosterTbody');
    if (rosterTbody) {
      const prevRow = rosterTbody.querySelector('tr.pa-roster-row.is-selected');
      if (prevRow && prevRow.getAttribute('data-pa-nik') !== nextNik) {
        prevRow.classList.remove('is-selected');
      }
      const nextRow = nextNik ? rosterTbody.querySelector(`tr.pa-roster-row[data-pa-nik="${CSS?.escape ? CSS.escape(nextNik) : nextNik}"]`) : null;
      if (nextRow) {
        nextRow.classList.add('is-selected');
        if (scrollRoster && typeof nextRow.scrollIntoView === 'function') {
          nextRow.scrollIntoView({ block: 'nearest' });
        }
      }
    }

    const detailPane = host.querySelector('#paAuditDetailPane');
    if (detailPane) {
      detailPane.innerHTML = matched
        ? renderPaAuditDetailHtml(matched, ctrl.year, ctrl.paSettings)
        : '<div class="card ops-card"><p class="ops-sub">Belum ada karyawan terpilih.</p></div>';
    }
  };

  const renderAuditSection = () => {
    const sec = host.querySelector('#paAuditSection');
    if (!sec) return;
    const selectedNik = host.dataset.paSelectedNik || '';
    const activeEntry = ctrl.filteredEntries.find(e => e.nikKey === selectedNik)
      || ctrl.filteredEntries[0]
      || null;
    const activeNik = activeEntry ? activeEntry.nikKey : '';
    if (activeNik) host.dataset.paSelectedNik = activeNik;

    if (!ctrl.auditRenderedOnce) {
      sec.innerHTML = `
        <div class="pa-admin-split">
          <div class="card ops-card pa-roster-card">
            <div class="ops-head" style="margin-bottom:8px;">
              <div>
                <h3>Daftar Karyawan (<span id="paAuditRosterCount">${ctrl.filteredEntries.length}</span>)</h3>
              </div>
            </div>
            <div class="table-wrap pa-roster-table-wrap">
              <table class="data-table pa-roster-table" data-no-filter="true">
                <thead>
                  <tr>
                    <th>Karyawan</th>
                    <th>Dept</th>
                    <th class="num">A1–A5</th>
                    <th class="num">Disiplin</th>
                    <th class="num">Total</th>
                    <th>Step</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody id="paAuditRosterTbody">${buildRosterRowsHtml(ctrl.filteredEntries, activeNik)}</tbody>
              </table>
            </div>
          </div>

          <div class="pa-detail-col" id="paAuditDetailPane">
            ${activeEntry ? renderPaAuditDetailHtml(activeEntry, ctrl.year, ctrl.paSettings) : `
              <div class="card ops-card">
                <p class="ops-sub">Belum ada karyawan terpilih.</p>
              </div>
            `}
          </div>
        </div>
      `;
      ctrl.auditRenderedOnce = true;
    } else if (ctrl.auditDirty) {
      const cntEl = sec.querySelector('#paAuditRosterCount');
      const rosterTbody = sec.querySelector('#paAuditRosterTbody');
      if (cntEl) cntEl.textContent = String(ctrl.filteredEntries.length);
      if (rosterTbody) rosterTbody.innerHTML = buildRosterRowsHtml(ctrl.filteredEntries, activeNik);
      selectAuditEmployee(activeNik);
    }
    ctrl.auditDirty = false;
  };

  const switchCard = nextCard => {
    const mode = (nextCard === 'manual' || nextCard === 'audit') ? nextCard : 'conclusion';
    host.dataset.paCard = mode;
    host.querySelectorAll('.drv-report-card[data-pa-card]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.paCard === mode);
    });
    const conclSec = host.querySelector('#paConclusionSection');
    const manSec = host.querySelector('#paManualSection');
    const auditSec = host.querySelector('#paAuditSection');
    conclSec?.classList.toggle('hidden', mode !== 'conclusion');
    manSec?.classList.toggle('hidden', mode !== 'manual');
    auditSec?.classList.toggle('hidden', mode !== 'audit');
    if (mode === 'manual') {
      renderManualSection();
    } else if (mode === 'audit') {
      renderAuditSection();
    } else {
      renderConclusionSection();
    }
  };

  const renderVisibleSection = () => {
    if (host.dataset.paCard === 'manual') {
      renderManualSection();
    } else if (host.dataset.paCard === 'audit') {
      renderAuditSection();
    } else {
      renderConclusionSection();
    }
  };

  if (typeof ctx?.isNavCurrent === 'function' && !ctx.isNavCurrent()) return;
  applyFiltersAndUpdateList();

  if (!host.querySelector('#paWorkspaceRoot')) {
    const entityFilter = host.dataset.paEntity || 'ALL';
    const deptFilter = host.dataset.paDept || 'ALL';
    const statusFilter = host.dataset.paStatus || 'ALL';
    const searchQuery = String(host.dataset.paQuery || '').trim();
    const activeCard = (host.dataset.paCard === 'manual' || host.dataset.paCard === 'audit')
      ? host.dataset.paCard
      : 'conclusion';

    host.innerHTML = `
      <div class="ops-stack" id="paWorkspaceRoot">
        <div class="card ops-card">
          <div class="ops-head">
            <div>
              <h2>Performance Appraisal (${currentYear})</h2>
            </div>
            <div class="ops-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="paRefreshBtn">&#8635; Refresh</button>
              <a class="btn btn-ghost btn-sm" href="./pa/" target="_blank" rel="noopener">Buka Portal /PA ↗</a>
              <button type="button" class="btn btn-primary btn-sm" id="paPrintBatchAllBtn">Print Batch PDF (Semua)</button>
              <button type="button" class="btn btn-primary btn-sm" id="paExportBatchBtn">Export Batch Excel (.xlsx)</button>
            </div>
          </div>

          <div class="ops-form-grid">
            <label class="ops-field">
              <span>Tahun Penilaian</span>
              <select class="select" id="paYearFilter">
                ${[currentYear - 1, currentYear, currentYear + 1].map(y => `
                  <option value="${y}" ${y === currentYear ? 'selected' : ''}>${y}</option>
                `).join('')}
              </select>
            </label>
            <label class="ops-field">
              <span>Entitas</span>
              <select class="select" id="paEntityFilter">
                <option value="ALL" ${entityFilter === 'ALL' ? 'selected' : ''}>Semua Entitas</option>
                <option value="MITRA" ${entityFilter === 'MITRA' ? 'selected' : ''}>PT. Mitra Binamandiri Makmur</option>
                <option value="REHOLZ" ${entityFilter === 'REHOLZ' ? 'selected' : ''}>PT. Reholz</option>
              </select>
            </label>
            <label class="ops-field">
              <span>Departemen</span>
              <select class="select" id="paDeptFilter">
                <option value="ALL" ${deptFilter === 'ALL' ? 'selected' : ''}>Semua Departemen</option>
                ${ctrl.departments.map(d => `<option value="${esc(d)}" ${deptFilter.toUpperCase() === d.toUpperCase() ? 'selected' : ''}>${esc(d)}</option>`).join('')}
              </select>
            </label>
            <label class="ops-field">
              <span>Status PA</span>
              <select class="select" id="paStatusFilter">
                <option value="ALL" ${statusFilter === 'ALL' ? 'selected' : ''}>Semua Status</option>
                <option value="submitted" ${statusFilter === 'submitted' ? 'selected' : ''}>Dari Pimpinan</option>
                <option value="draft" ${statusFilter === 'draft' ? 'selected' : ''}>Draf</option>
                <option value="finalized" ${statusFilter === 'finalized' ? 'selected' : ''}>Final HR</option>
                <option value="empty" ${statusFilter === 'empty' ? 'selected' : ''}>Belum Dinilai</option>
              </select>
            </label>
            <label class="ops-field">
              <span>Cari Karyawan</span>
              <input type="search" class="input" id="paSearchInput" placeholder="Nama / NIK / Jabatan..." value="${esc(searchQuery)}">
            </label>
          </div>

          <div class="drv-report-cards pa-report-cards" role="tablist" aria-label="Tampilan Performance Appraisal">
            <button type="button" class="drv-report-card ${activeCard === 'conclusion' ? 'is-active' : ''}" data-pa-card="conclusion">
              <div class="drv-report-card-eyebrow">Ringkasan</div>
              <div class="drv-report-card-title">PA</div>
            </button>
            <button type="button" class="drv-report-card ${activeCard === 'manual' ? 'is-active' : ''}" data-pa-card="manual">
              <div class="drv-report-card-eyebrow">Editor</div>
              <div class="drv-report-card-title">Penyesuaian</div>
            </button>
            <button type="button" class="drv-report-card ${activeCard === 'audit' ? 'is-active' : ''}" data-pa-card="audit">
              <div class="drv-report-card-eyebrow">Rincian Rumus</div>
              <div class="drv-report-card-title">Audit</div>
            </button>
          </div>
        </div>

        <section id="paConclusionSection" class="${activeCard === 'conclusion' ? '' : 'hidden'}" data-no-dmy-wrap="true"></section>
        <section id="paManualSection" class="${activeCard === 'manual' ? '' : 'hidden'}" data-no-dmy-wrap="true"></section>
        <section id="paAuditSection" class="${activeCard === 'audit' ? '' : 'hidden'}" data-no-dmy-wrap="true"></section>
      </div>
    `;

    const rootEl = host.querySelector('#paWorkspaceRoot');
    rootEl?.querySelectorAll('.drv-report-card[data-pa-card]').forEach(btn => {
      btn.addEventListener('click', () => {
        const rawCard = btn.dataset.paCard;
        const nextCard = (rawCard === 'manual' || rawCard === 'audit') ? rawCard : 'conclusion';
        if (nextCard === host.dataset.paCard) return;
        switchCard(nextCard);
      });
    });

    rootEl?.querySelector('#paAuditSection')?.addEventListener('click', ev => {
      const rosterRow = ev.target.closest('.pa-roster-row');
      if (!rosterRow) return;
      const nik = rosterRow.getAttribute('data-pa-nik') || '';
      if (!nik || nik === host.dataset.paSelectedNik) return;
      selectAuditEmployee(nik);
    });

    rootEl?.querySelector('#paYearFilter')?.addEventListener('change', e => {
      host.dataset.paYear = e.target.value || '2026';
      host.__paCtrl = null;
      void renderStaffPerformanceAppraisalView(host, ctx);
    });
    rootEl?.querySelector('#paEntityFilter')?.addEventListener('change', e => {
      host.dataset.paEntity = e.target.value || 'ALL';
      applyFiltersAndUpdateList();
      renderVisibleSection();
    });
    rootEl?.querySelector('#paDeptFilter')?.addEventListener('change', e => {
      host.dataset.paDept = e.target.value || 'ALL';
      applyFiltersAndUpdateList();
      renderVisibleSection();
    });
    rootEl?.querySelector('#paStatusFilter')?.addEventListener('change', e => {
      host.dataset.paStatus = e.target.value || 'ALL';
      applyFiltersAndUpdateList();
      renderVisibleSection();
    });

    let searchTimer = null;
    rootEl?.querySelector('#paSearchInput')?.addEventListener('input', e => {
      host.dataset.paQuery = e.target.value || '';
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        applyFiltersAndUpdateList();
        renderVisibleSection();
      }, 90);
    });

    rootEl?.querySelector('#paRefreshBtn')?.addEventListener('click', async ev => {
      const btn = ev.currentTarget;
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Memuat...';
      try {
        invalidatePaWorkspaceCaches({ evictIdb: true });
        invalidatePaEvaluatorMappingsCache();
        invalidateStaffRpcCaches();
        invalidateOpsDomain(['settings', 'attendance']);
        broadcastCacheInvalidation(['pa'], 'pa-refresh');
        await loadOpsState(ctx, true, { domain: ctx.isDemoMode ? 'attendance' : 'settings' });
        host.__paCtrl = null;
        await renderStaffPerformanceAppraisalView(host, ctx);
      } catch (err) {
        showInlineBanner(host, `Gagal memperbarui data PA: ${formatAppError(err)}`, 'error');
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = prev;
        }
      }
    });

    rootEl?.querySelector('#paExportBatchBtn')?.addEventListener('click', async () => {
      const recordsToExport = ctrl.filteredEntries.map(e => e.summary);
      await exportPaRecordsToMasterXlsx(host, recordsToExport);
    });

    rootEl?.querySelector('#paPrintBatchAllBtn')?.addEventListener('click', async ev => {
      const btn = ev.currentTarget;
      const allRecords = (ctrl.allEntries || []).map(e => e.summary);
      if (!allRecords.length) {
        showInlineBanner(host, 'Belum ada data karyawan untuk dicetak.', 'error');
        return;
      }
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = `Membuat PDF (${allRecords.length})...`;
      try {
        await printOrDownloadPaPdf(host, allRecords, {
          year: ctrl.year,
          title: `Performance Appraisal Semua Karyawan ${ctrl.year} (${allRecords.length} Karyawan)`,
          fileName: `PA_Batch_Semua_${ctrl.year}_${allRecords.length}_Karyawan.pdf`
        });
      } catch (err) {
        showInlineBanner(host, `Gagal mencetak batch PDF PA: ${formatAppError(err)}`, 'error');
      } finally {
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = prevText;
        }
      }
    });

    // Delegated Conclusion events (bound once)
    const conclSec = rootEl?.querySelector('#paConclusionSection');
    conclSec?.addEventListener('click', async ev => {
      if (ev.target.closest('#paConclPrintBatchBtn')) {
        const list = ctrl.filteredEntries.map(e => e.summary);
        if (!list.length) return;
        const btn = ev.target.closest('#paConclPrintBatchBtn');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Membuat PDF...';
        try {
          await printOrDownloadPaPdf(host, list, {
            year: ctrl.year,
            title: `Performance Appraisal Batch ${ctrl.year} (${list.length} Karyawan)`,
            fileName: `PA_Batch_${ctrl.year}_${list.length}_Karyawan.pdf`
          });
        } catch (err) {
          showInlineBanner(host, `Gagal membuka cetak PDF PA: ${formatAppError(err)}`, 'error');
        } finally {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = prev;
          }
        }
        return;
      }

      const editBtn = ev.target.closest('.pa-concl-edit');
      if (editBtn) {
        const nik = editBtn.dataset.paNik || '';
        host.dataset.paSelectedNik = nik;
        switchCard('manual');
        selectManualEmployee(nik, { scrollRoster: true });
        return;
      }

      const auditBtn = ev.target.closest('.pa-concl-audit');
      if (auditBtn) {
        const nik = auditBtn.dataset.paNik || '';
        host.dataset.paSelectedNik = nik;
        switchCard('audit');
        selectAuditEmployee(nik, { scrollRoster: true });
        return;
      }

      const xlsxBtn = ev.target.closest('.pa-concl-xlsx');
      if (xlsxBtn) {
        const matched = ctrl.entryByNik.get(xlsxBtn.dataset.paNik || '');
        if (matched) await exportPaRecordsToMasterXlsx(host, [matched.summary]);
      }
    });

    // Delegated Editor & Roster events (bound once -> 0 listener churn on row switch)
    const manSec = rootEl?.querySelector('#paManualSection');
    const getActiveDetailEntry = () => {
      const detailPane = manSec?.querySelector('#paDetailPane');
      const nik = detailPane?.querySelector('[data-pa-detail-nik]')?.getAttribute('data-pa-detail-nik')
        || host.dataset.paSelectedNik
        || '';
      const entry = ctrl.entryByNik.get(nik) || ctrl.filteredEntries[0] || null;
      return { detailPane, entry };
    };

    const schedulePreviewRender = (detailPane, updatedSummary) => {
      if (ctrl.previewTimer) clearTimeout(ctrl.previewTimer);
      if (ctrl.previewRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(ctrl.previewRaf);
        ctrl.previewRaf = 0;
      }
      ctrl.previewTimer = setTimeout(() => {
        ctrl.previewTimer = null;
        const doPaint = () => {
          ctrl.previewRaf = 0;
          const previewHost = detailPane?.querySelector('#paMasterPreviewHost');
          if (!previewHost || !previewHost.isConnected) return;
          previewHost.innerHTML = buildMasterPaSheetHtml(updatedSummary, ctrl.paSettings);
        };
        if (typeof requestAnimationFrame === 'function') {
          ctrl.previewRaf = requestAnimationFrame(doPaint);
        } else {
          doPaint();
        }
      }, 150);
    };

    const handleEditorMutate = (detailPane, entry, recalcAutoA6) => {
      const form = detailPane?.querySelector('#paHrEditForm');
      if (!form || !entry) return null;
      const totalInp = form.querySelector('[name="total_score"]');
      const stepInp = form.querySelector('[name="step_plus"]');
      const a6Inp = form.querySelector('[data-pa-field="aspect_6"]');
      if (recalcAutoA6 && a6Inp) {
        const att = { months_covered: entry.oneYearAtt?.months_covered || [] };
        form.querySelectorAll('[data-pa-att]').forEach(inp => {
          const attKey = inp.getAttribute('data-pa-att');
          if (attKey === 'p_gaji' && String(inp.value ?? '').trim() === '') {
            att[attKey] = null;
          } else {
            att[attKey] = Math.max(0, Number(inp.value || 0));
          }
        });
        const audit = computeDisciplineAudit(att, {
          employee: entry.employee,
          year: ctrl.year,
          paSettings: ctrl.paSettings,
          attendanceSources: entry.oneYearAtt?.sources || null
        });
        const nextAutoA6 = audit.finalScore;
        a6Inp.value = String(nextAutoA6);
        const autoBtn = form.querySelector('#paResetAutoA6Btn');
        if (autoBtn) autoBtn.textContent = `Auto (${nextAutoA6})`;
      }
      const updated = collectPaDraftFromDetailPane(detailPane, entry, ctrl.evaluatorMappings, ctrl.paSettings);
      if (totalInp) totalInp.value = updated.total_score !== null && updated.total_score !== undefined ? String(updated.total_score) : '';
      if (stepInp && !ctrl.manualStepTouched && updated.total_score !== null) {
        const suggested = suggestPaStepFromScore(updated.total_score, ctrl.paSettings);
        stepInp.value = suggested;
        updated.step_plus = suggested;
      }
      schedulePreviewRender(detailPane, updated);
      return updated;
    };

    manSec?.addEventListener('click', async ev => {
      const rosterRow = ev.target.closest('.pa-roster-row');
      if (rosterRow) {
        const nik = rosterRow.getAttribute('data-pa-nik') || '';
        if (!nik || nik === host.dataset.paSelectedNik) return;
        selectManualEmployee(nik);
        return;
      }

      if (ev.target.closest('#paResetAutoA6Btn')) {
        const { detailPane, entry } = getActiveDetailEntry();
        handleEditorMutate(detailPane, entry, true);
        return;
      }

      if (ev.target.closest('#paDownloadSingleXlsxBtn')) {
        const { detailPane, entry } = getActiveDetailEntry();
        if (!detailPane || !entry) return;
        const current = collectPaDraftFromDetailPane(detailPane, entry, ctrl.evaluatorMappings, ctrl.paSettings);
        await exportPaRecordsToMasterXlsx(host, [current]);
        return;
      }

      if (ev.target.closest('#paPrintLegalBtn')) {
        const { detailPane, entry } = getActiveDetailEntry();
        if (!detailPane || !entry) return;
        const current = collectPaDraftFromDetailPane(detailPane, entry, ctrl.evaluatorMappings, ctrl.paSettings);
        const btn = ev.target.closest('#paPrintLegalBtn');
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Membuat PDF...';
        try {
          await printOrDownloadPaPdf(host, [current], {
            year: current.appraisal_year || ctrl.year,
            title: `Performance Appraisal ${current.appraisal_year} - ${current.employee_name} (${current.employee_no})`,
            fileName: `PA_${current.appraisal_year || ctrl.year}_${current.employee_no || ''}_${current.employee_name || 'Karyawan'}.pdf`
          });
        } catch (err) {
          showInlineBanner(host, `Gagal membuka cetak PDF PA: ${formatAppError(err)}`, 'error');
        } finally {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = prev;
          }
        }
      }
    });

    manSec?.addEventListener('input', ev => {
      const el = ev.target;
      if (!el?.closest?.('#paHrEditForm')) return;
      const { detailPane, entry } = getActiveDetailEntry();
      if (!detailPane || !entry) return;
      if (el.getAttribute('name') === 'step_plus') {
        ctrl.manualStepTouched = true;
        handleEditorMutate(detailPane, entry, false);
        return;
      }
      if (el.getAttribute('name') === 'total_score') return;
      handleEditorMutate(detailPane, entry, el.hasAttribute('data-pa-att'));
    });

    manSec?.addEventListener('change', ev => {
      const el = ev.target;
      if (!el?.closest?.('#paHrEditForm')) return;
      const { detailPane, entry } = getActiveDetailEntry();
      if (!detailPane || !entry) return;
      handleEditorMutate(detailPane, entry, el.hasAttribute('data-pa-att'));
    });

    manSec?.addEventListener('focusout', ev => {
      const el = ev.target;
      if (!el?.matches?.('[name="penilai_1"], [name="penilai_2"], [name="hrd_reviewer"]')) return;
      const proper = toProperCaseName(el.value);
      if (proper !== el.value) el.value = proper;
      const { detailPane, entry } = getActiveDetailEntry();
      if (detailPane && entry) handleEditorMutate(detailPane, entry, false);
    });

    manSec?.addEventListener('submit', async ev => {
      const form = ev.target.closest('#paHrEditForm');
      if (!form) return;
      ev.preventDefault();
      const { detailPane, entry } = getActiveDetailEntry();
      if (!detailPane || !entry) return;

      if (ctrl.previewTimer) {
        clearTimeout(ctrl.previewTimer);
        ctrl.previewTimer = null;
      }
      const payload = collectPaDraftFromDetailPane(detailPane, entry, ctrl.evaluatorMappings, ctrl.paSettings);
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const savedSummary = await savePerformanceAppraisal(ctx, payload, { paSettings: ctrl.paSettings });
        const nextStatus = savedSummary.status || payload.status || 'draft';
        entry.hasSaved = true;
        entry.displayStatus = nextStatus;
        entry.summary = { ...savedSummary, status: nextStatus };
        ctrl.dataRev = getOpsDataRevision();
        ctrl.conclusionDirty = true;
        ctrl.auditDirty = true;

        const rosterRow = manSec.querySelector(`#paRosterTbody tr[data-pa-nik="${CSS?.escape ? CSS.escape(entry.nikKey) : entry.nikKey}"]`);
        if (rosterRow) rosterRow.innerHTML = buildRosterRowInnerHtml(entry);

        const badgeHost = detailPane.querySelector('#paDetailTitleBadge');
        if (badgeHost) badgeHost.innerHTML = `${esc(entry.summary.employee_name)} · ${getPaStatusBadgeHtml(entry.displayStatus)}`;

        const previewHost = detailPane.querySelector('#paMasterPreviewHost');
        if (previewHost) previewHost.innerHTML = buildMasterPaSheetHtml(entry.summary, ctrl.paSettings);

        showInlineBanner(host, `Performance Appraisal untuk ${payload.employee_name} berhasil disimpan.`, 'ok');
      } catch (err) {
        showInlineBanner(host, `Gagal menyimpan Performance Appraisal: ${formatAppError(err)}`, 'error');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  switchCard(host.dataset.paCard);
}

function renderPaDetailPaneHtml(entry, paSettings = null) {
  const s = entry.summary;
  const att = s.attendance_1yr || {};
  const warn = s.warnings || {};
  const aspects = resolveConfiguredPaAspects(paSettings);

  return `
    <div class="card ops-card" data-pa-detail-nik="${esc(entry.nikKey)}">
      <div class="ops-head">
        <div>
          <h3 id="paDetailTitleBadge">${esc(s.employee_name)} · ${getPaStatusBadgeHtml(entry.displayStatus)}</h3>
          <p class="ops-sub">
            NIK: <strong>${esc(s.employee_no || '-')}</strong> · Dept: <strong>${esc(s.department || '-')}</strong>
          </p>
        </div>
        <div class="ops-actions">
          <button type="button" class="btn btn-primary btn-sm" id="paPrintLegalBtn">Print / PDF Legal Landscape</button>
          <button type="button" class="btn btn-primary btn-sm" id="paDownloadSingleXlsxBtn">Download Excel (.xlsx)</button>
        </div>
      </div>

      <form id="paHrEditForm" class="pa-hr-edit-form">
        <div class="pa-hr-section-title">1. Skor Aspek Penilaian (A1–A5 &amp; Disiplin A6)</div>
        <div class="pa-hr-scores-grid">
          ${aspects.map(spec => {
            const val = s[spec.key];
            const numVal = val !== null && val !== undefined && val !== '' ? Number(val) : null;
            const optsHtml = (spec.tiers || []).map(t => {
              const items = [];
              for (let sc = t.min; sc <= t.max; sc++) {
                items.push(`<option value="${sc}" ${numVal === sc ? 'selected' : ''}>${sc} — ${esc(t.label)}</option>`);
              }
              return `<optgroup label="${esc(t.label)} (${t.min}–${t.max})">${items.join('')}</optgroup>`;
            }).join('');
            return `
              <label class="ops-field">
                <span>${spec.number}. ${esc(spec.title)} (${spec.min}–${spec.max})</span>
                <div class="pa-score-input-row">
                  <select class="select pa-score-num" data-pa-field="${spec.key}">
                    <option value="">—</option>
                    ${optsHtml}
                  </select>
                  ${spec.isDiscipline ? `<button type="button" class="btn btn-ghost btn-sm" id="paResetAutoA6Btn" title="Reset ke perhitungan otomatis absensi 1 tahun">Auto (${s.auto_aspect_6})</button>` : ''}
                </div>
              </label>
            `;
          }).join('')}
        </div>

        <div class="pa-hr-section-title">2. Absensi 1 Tahun, Teguran/SP, Penilai &amp; Total Nilai</div>
        <div class="pa-hr-meta-grid">
          ${PA_ABSENCE_FIELDS.map(f => {
            const rawAtt = att[f.key];
            const inputVal = (rawAtt === null || rawAtt === undefined || rawAtt === '') ? '' : Number(rawAtt);
            return `
              <label class="ops-field">
                <span>${esc(f.label)}</span>
                <input type="number" step="0.5" min="0" class="input" data-pa-att="${f.key}" value="${inputVal}" ${f.key === 'p_gaji' ? 'placeholder="0"' : ''}>
              </label>
            `;
          }).join('')}
          ${PA_WARNING_TYPES.map(w => `
            <label class="ops-field">
              <span>${esc(w.label)}</span>
              <input type="number" min="0" class="input" data-pa-warn="${w.key}" value="${Number(warn[w.key] || 0)}">
            </label>
          `).join('')}
          <label class="ops-field">
            <span>Penilai I (Atasan Langsung)</span>
            <input type="text" class="input" name="penilai_1" value="${esc(s.penilai_1 || '')}" placeholder="">
          </label>
          <label class="ops-field">
            <span>Penilai II (1 Tingkat Diatas)</span>
            <input type="text" class="input" name="penilai_2" value="${esc(s.penilai_2 || '')}" placeholder="">
          </label>
          <label class="ops-field">
            <span>Mengetahui HRD</span>
            <input type="text" class="input" name="hrd_reviewer" value="${esc(s.hrd_reviewer || PA_DEFAULT_HRD_REVIEWER)}" placeholder="${esc(PA_DEFAULT_HRD_REVIEWER)}">
          </label>
          <label class="ops-field">
            <span>Tahun Penilaian Lalu</span>
            <input type="text" class="input" name="prev_year_label" value="${esc(s.prev_year_label || String((s.appraisal_year || 2026) - 1))}" placeholder="2025">
          </label>
          <label class="ops-field">
            <span>Nilai Tahun Lalu</span>
            <input type="text" class="input" name="prev_year_score" value="${esc(s.prev_year_score || '')}" placeholder="Contoh: 82">
          </label>
          <label class="ops-field">
            <span>(+) Step Tahun Lalu</span>
            <input type="text" class="input" name="prev_year_step" value="${esc(s.prev_year_step || '')}" placeholder="Contoh: +1">
          </label>
          <label class="ops-field">
            <span>Total Nilai</span>
            <input type="number" class="input" name="total_score" readonly value="${s.total_score ?? ''}">
          </label>
          <label class="ops-field">
            <span>(+) Step Saat Ini</span>
            <input type="text" class="input" name="step_plus" value="${esc(s.step_plus || '')}" placeholder="+1 / +2 / 0">
          </label>
          <label class="ops-field">
            <span>Status HR</span>
            <select class="select" name="status">
              <option value="draft" ${s.status === 'draft' || s.status === 'empty' ? 'selected' : ''}>Draf</option>
              <option value="submitted" ${s.status === 'submitted' ? 'selected' : ''}>Dari Pimpinan</option>
              <option value="finalized" ${s.status === 'finalized' ? 'selected' : ''}>Final HR</option>
            </select>
          </label>
        </div>

        <div class="pa-hr-save-bar">
          <button type="submit" class="btn btn-primary">Simpan &amp; Terapkan ke Master Form</button>
        </div>
      </form>
    </div>

    <div class="card ops-card">
      <div class="ops-head" style="margin-bottom:8px;">
        <div>
          <h3>Preview Master Form PA</h3>
        </div>
      </div>
      <div class="pa-master-wrap" id="paMasterPreviewHost" data-no-dmy-wrap="true">
        ${buildMasterPaSheetHtml(s, paSettings)}
      </div>
    </div>
  `;
}

function collectPaDraftFromDetailPane(detailPane, baseEntry, evaluatorMappings = null, paSettings = null) {
  const form = detailPane.querySelector('#paHrEditForm');
  const next = {
    ...baseEntry.summary,
    attendance_1yr: { ...(baseEntry.summary.attendance_1yr || {}) },
    warnings: { ...(baseEntry.summary.warnings || {}) }
  };

  form.querySelectorAll('[data-pa-field]').forEach(inp => {
    const k = inp.getAttribute('data-pa-field');
    next[k] = clampAspectScore(k, inp.value, paSettings);
  });
  form.querySelectorAll('[data-pa-att]').forEach(inp => {
    const k = inp.getAttribute('data-pa-att');
    if (k === 'p_gaji' && String(inp.value ?? '').trim() === '') {
      next.attendance_1yr[k] = null;
    } else {
      next.attendance_1yr[k] = Math.max(0, Number(inp.value || 0));
    }
  });
  form.querySelectorAll('[data-pa-warn]').forEach(inp => {
    const k = inp.getAttribute('data-pa-warn');
    next.warnings[k] = Math.max(0, Math.round(Number(inp.value || 0)));
  });

  next.penilai_1 = toProperCaseName(form.querySelector('[name="penilai_1"]')?.value || '');
  next.penilai_2 = toProperCaseName(form.querySelector('[name="penilai_2"]')?.value || '');
  next.hrd_reviewer = toProperCaseName(form.querySelector('[name="hrd_reviewer"]')?.value || '') || PA_DEFAULT_HRD_REVIEWER;
  next.prev_year_label = form.querySelector('[name="prev_year_label"]')?.value.trim() || '';
  next.prev_year_score = form.querySelector('[name="prev_year_score"]')?.value.trim() || '';
  next.prev_year_step = form.querySelector('[name="prev_year_step"]')?.value.trim() || '';
  next.step_plus = form.querySelector('[name="step_plus"]')?.value.trim() || '';
  next.status = form.querySelector('[name="status"]')?.value || 'draft';

  return buildPaRecordSummary(next, baseEntry.employee, baseEntry.oneYearAtt, evaluatorMappings, paSettings);
}

const fmtAuditNum = (v, digits = 2) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(digits).replace(/\.?0+$/, '');
};

const fmtAuditPct = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0%';
  return `${(n * 100).toFixed(2).replace(/\.?0+$/, '')}%`;
};

function renderPaAuditDetailHtml(entry, year, paSettings = null) {
  const s = entry.summary;
  const att = s.attendance_1yr || entry.oneYearAtt || {};
  const audit = computeDisciplineAudit(att, {
    employee: entry.employee,
    year,
    paSettings,
    attendanceSources: att.sources || entry.oneYearAtt?.sources || null
  });
  const src = audit.sources || {};
  const recapCount = Array.isArray(src.recapMonths) ? src.recapMonths.length : 0;
  const decEnd = src.decemberEndDate || src.cutoffDate || '';
  const attOrigin = [
    recapCount ? `HRMS (${recapCount} bln)` : '',
    src.hasDecember ? `Absensi Des${decEnd ? ` s.d. ${decEnd}` : ''}` : ''
  ].filter(Boolean).join(' + ') || 'Input Manual / Belum Ada';

  const joinLabel = audit.joinDate || '—';
  const monthsSourceLabel = audit.monthsSource === 'join_date'
    ? (audit.includeRule ? `Tgl Masuk (${audit.includeRule})` : 'Tgl Masuk')
    : (audit.monthsSource === 'attendance_data' ? 'Bulan Data Absensi' : 'Manual');

  const isManualOverride = s.aspect_6 !== null && s.aspect_6 !== undefined && Number(s.aspect_6) !== audit.finalScore;
  const a1to5 = ['aspect_1', 'aspect_2', 'aspect_3', 'aspect_4', 'aspect_5']
    .map((k, i) => ({ label: `A${i + 1}`, val: s[k] }));
  const sub15 = Number(s.user_subtotal || 0);
  const a6Final = s.aspect_6 ?? audit.finalScore;
  const totalFinal = s.total_score ?? (sub15 + Number(a6Final || 0));

  return `
    <div class="card ops-card" data-pa-audit-nik="${esc(entry.nikKey)}">
      <div class="ops-head" style="margin-bottom:12px;">
        <div>
          <h3>${esc(s.employee_name || '-')} · ${getPaStatusBadgeHtml(entry.displayStatus)}</h3>
          <p class="ops-sub">
            NIK: <strong>${esc(s.employee_no || '-')}</strong> · Dept: <strong>${esc(s.department || '-')}</strong>
          </p>
        </div>
        <div class="ops-actions">
          <span class="pa-status-tag ${audit.finalScore === 20 ? 'pa-st-final' : (audit.finalScore === 9 ? 'pa-st-submitted' : 'pa-st-empty')}">
            Disiplin: ${audit.finalScore} (${esc(audit.groupLabel)})
          </span>
        </div>
      </div>

      <div class="pa-audit-meta-strip">
        <div class="pa-audit-kv">
          <div class="pa-audit-kv-label">Tgl Masuk</div>
          <div class="pa-audit-kv-val">${esc(joinLabel)}</div>
          <div class="pa-audit-kv-sub">Direktori Karyawan</div>
        </div>
        <div class="pa-audit-kv">
          <div class="pa-audit-kv-label">Cut-Off PA</div>
          <div class="pa-audit-kv-val">${esc(audit.cutoff?.label || '-')}</div>
          <div class="pa-audit-kv-sub">${audit.cutoff?.enabled ? 'Data setelahnya diabaikan' : 'Satu periode penuh'}</div>
        </div>
        <div class="pa-audit-kv">
          <div class="pa-audit-kv-label">Bulan Aktif (N)</div>
          <div class="pa-audit-kv-val">${audit.monthsActive} bulan</div>
          <div class="pa-audit-kv-sub">${esc(monthsSourceLabel)}</div>
        </div>
        <div class="pa-audit-kv">
          <div class="pa-audit-kv-label">Asal Absensi</div>
          <div class="pa-audit-kv-val" style="font-size:12px;">${esc(attOrigin)}</div>
          <div class="pa-audit-kv-sub">Kode: T, I (ITB), DS, PA</div>
        </div>
      </div>

      <div class="pa-audit-section">
        <h4 class="pa-audit-section-title">1. Data Asli &amp; Batas Buruk</h4>
        <div class="table-wrap">
          <table class="data-table pa-audit-table" data-no-filter="true">
            <thead>
              <tr>
                <th>Kriteria</th>
                <th>Kode</th>
                <th class="num">Nilai Asli</th>
                <th>Rumus Batas Buruk</th>
                <th class="num">Batas</th>
                <th class="num">Porsi Beban</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Terlambat</td>
                <td><code>T</code></td>
                <td class="num"><strong>${fmtAuditNum(audit.t)}</strong></td>
                <td class="pa-audit-mono">${audit.monthsActive} × 5</td>
                <td class="num">${fmtAuditNum(audit.limitT)}</td>
                <td class="num">${fmtAuditPct(audit.pctT)}</td>
              </tr>
              <tr>
                <td>Izin Tidak Bekerja</td>
                <td><code>I</code></td>
                <td class="num"><strong>${fmtAuditNum(audit.itb)}</strong></td>
                <td class="pa-audit-mono">${audit.monthsActive} × 3</td>
                <td class="num">${fmtAuditNum(audit.limitItb)}</td>
                <td class="num">${fmtAuditPct(audit.pctItb)}</td>
              </tr>
              <tr>
                <td>Dtg Siang + Plg Cepat</td>
                <td><code>DS + PA</code></td>
                <td class="num"><strong>${fmtAuditNum(audit.dspa)}</strong> <span class="ops-sub">(${fmtAuditNum(audit.ds)} + ${fmtAuditNum(audit.pa)})</span></td>
                <td class="pa-audit-mono">${audit.monthsActive} × 3</td>
                <td class="num">${fmtAuditNum(audit.limitDspa)}</td>
                <td class="num">${fmtAuditPct(audit.pctDspa)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="pa-audit-section">
        <h4 class="pa-audit-section-title">2. Rumus &amp; Tahap Hitung Disiplin (A6)</h4>
        <div class="pa-audit-eq-list">
          <div class="pa-audit-eq ${audit.redLineTriggered ? 'is-danger' : 'is-ok'}">
            <div class="pa-audit-eq-label">Cek Batas Merah</div>
            <div class="pa-audit-eq-expr">
              T ≥ ${audit.limitT} · ITB ≥ ${audit.limitItb} · DS+PA ≥ ${audit.limitDspa}
              ${audit.redLineTriggered ? ` — <strong>${esc(audit.redLineReasons.join(', '))}</strong>` : ''}
            </div>
            <div class="pa-audit-eq-res">${audit.redLineTriggered ? 'KENA → 1' : 'AMAN'}</div>
          </div>

          <div class="pa-audit-eq">
            <div class="pa-audit-eq-label">Porsi T</div>
            <div class="pa-audit-eq-expr">
              ${fmtAuditNum(audit.t)} <span class="op">÷</span> (${audit.monthsActive} <span class="op">×</span> 5)
              <span class="op">=</span> ${fmtAuditNum(audit.t)} <span class="op">÷</span> ${audit.limitT}
            </div>
            <div class="pa-audit-eq-res">${fmtAuditPct(audit.pctT)}</div>
          </div>

          <div class="pa-audit-eq">
            <div class="pa-audit-eq-label">Porsi ITB</div>
            <div class="pa-audit-eq-expr">
              ${fmtAuditNum(audit.itb)} <span class="op">÷</span> (${audit.monthsActive} <span class="op">×</span> 3)
              <span class="op">=</span> ${fmtAuditNum(audit.itb)} <span class="op">÷</span> ${audit.limitItb}
            </div>
            <div class="pa-audit-eq-res">${fmtAuditPct(audit.pctItb)}</div>
          </div>

          <div class="pa-audit-eq">
            <div class="pa-audit-eq-label">Porsi DS + PA</div>
            <div class="pa-audit-eq-expr">
              (${fmtAuditNum(audit.ds)} <span class="op">+</span> ${fmtAuditNum(audit.pa)}) <span class="op">÷</span> (${audit.monthsActive} <span class="op">×</span> 3)
              <span class="op">=</span> ${fmtAuditNum(audit.dspa)} <span class="op">÷</span> ${audit.limitDspa}
            </div>
            <div class="pa-audit-eq-res">${fmtAuditPct(audit.pctDspa)}</div>
          </div>

          <div class="pa-audit-eq">
            <div class="pa-audit-eq-label">Rata-Rata Beban</div>
            <div class="pa-audit-eq-expr">
              (${fmtAuditPct(audit.pctT)} <span class="op">+</span> ${fmtAuditPct(audit.pctItb)} <span class="op">+</span> ${fmtAuditPct(audit.pctDspa)}) <span class="op">÷</span> 3
            </div>
            <div class="pa-audit-eq-res">${fmtAuditPct(audit.avgPct)}</div>
          </div>

          <div class="pa-audit-eq">
            <div class="pa-audit-eq-label">Skor Awal (1–20)</div>
            <div class="pa-audit-eq-expr">
              20 <span class="op">−</span> (${fmtAuditPct(audit.avgPct)} <span class="op">×</span> 17)
              <span class="op">=</span> 20 <span class="op">−</span> ${fmtAuditNum(audit.penaltyPoints)}
              <span class="op">=</span> ${fmtAuditNum(audit.rawScore)} → bulat <strong>${audit.roundedScore}</strong>
            </div>
            <div class="pa-audit-eq-res">${audit.roundedScore}</div>
          </div>

          <div class="pa-audit-eq is-final">
            <div class="pa-audit-eq-label">Kelompok Akhir</div>
            <div class="pa-audit-eq-expr">
              ${audit.redLineTriggered
                ? 'Terkena batas merah → paksa ke <strong>1 (Kurang)</strong>'
                : '1–8 → 1 · 9–16 → 9 · 17–20 → 20'}
            </div>
            <div class="pa-audit-eq-res">${audit.finalScore} · ${esc(audit.groupLabel)}</div>
          </div>
        </div>
      </div>

      <div class="pa-audit-section">
        <h4 class="pa-audit-section-title">3. Nilai Akhir PA</h4>
        <div class="pa-audit-final-grid">
          ${a1to5.map(item => `
            <div class="pa-audit-chip">
              <div class="pa-audit-chip-k">${item.label}</div>
              <div class="pa-audit-chip-v">${formatPaScoreCell(item.val)}</div>
            </div>
          `).join('')}
          <div class="pa-audit-chip is-highlight">
            <div class="pa-audit-chip-k">A6${isManualOverride ? ' (Manual)' : ' (Rumus)'}</div>
            <div class="pa-audit-chip-v">${formatPaScoreCell(a6Final)}</div>
          </div>
          <div class="pa-audit-chip is-highlight">
            <div class="pa-audit-chip-k">Total Poin</div>
            <div class="pa-audit-chip-v">${formatPaScoreCell(totalFinal)}</div>
          </div>
          <div class="pa-audit-chip">
            <div class="pa-audit-chip-k">Step</div>
            <div class="pa-audit-chip-v">${esc(s.step_plus || '—')}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}
