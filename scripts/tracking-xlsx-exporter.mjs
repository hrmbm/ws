import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

// Palette matched 1:1 to buildTrackingReportHtml in assets/js/print.js
const COLORS = {
  navy: 'FF0F1E36',
  navyDeep: 'FF0B1526',
  navySep: 'FF475B78',
  gold: 'FFB08D57',
  goldLight: 'FFD4B475',
  amberPeriod: 'FFFDE68A',
  teal: 'FF0D5C6B',
  white: 'FFFFFFFF',
  ink: 'FF0F172A',
  inkSoft: 'FF334155',
  muted: 'FF64748B',
  mutedLight: 'FF94A3B8',
  borderLight: 'FFE2E8F0',
  borderMid: 'FFCBD5E1',
  borderHeader: 'FF94A3B8',
  borderKpi: 'FFDBE2EA',
  headerBg: 'FFF1F5F9',
  kpiBg: 'FFF8FAFC',
  zebraBg: 'FFFAFBFD',
  metaSoft: 'FFDCE3EC',
  greenText: 'FF15803D',
  greenBg: 'FFECFDF5',
  greenBorder: 'FFBBF7D0',
  blueText: 'FF0D5C6B',
  blueBg: 'FFEEF7F8',
  blueBorder: 'FFBAE6FD',
  goldText: 'FFB45309',
  goldBg: 'FFFFFBEB',
  goldBorder: 'FFFDE68A',
  grayText: 'FF475569',
  grayBg: 'FFF1F5F9',
  grayBorder: 'FFCBD5E1'
};

const FONT_NAME = 'Arial';
const MONO_FONT = 'Consolas';

function formatDmyDash(raw = '') {
  if (!raw) return '-';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const d = String(raw.getDate()).padStart(2, '0');
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const y = raw.getFullYear();
    return `${d}-${m}-${y}`;
  }
  const s = String(raw).trim();
  if (!s) return '-';
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) return `${dmy[1]}-${dmy[2]}-${dmy[3]}`;
  return s;
}

function tonePalette(tone = 'gray') {
  if (tone === 'green') return { bg: COLORS.greenBg, fg: COLORS.greenText, border: COLORS.greenBorder };
  if (tone === 'blue') return { bg: COLORS.blueBg, fg: COLORS.blueText, border: COLORS.blueBorder };
  if (tone === 'gold') return { bg: COLORS.goldBg, fg: COLORS.goldText, border: COLORS.goldBorder };
  return { bg: COLORS.grayBg, fg: COLORS.grayText, border: COLORS.grayBorder };
}

function inferDecisionTone(decision = '') {
  const k = String(decision || '').trim().toLowerCase();
  if (!k || k === '-') return 'gray';
  if (k === 'accepted' || k === 'recommended' || k === 'submitted' || k === 'responded' || k === 'disc completed') return 'green';
  if (k === 'considered' || k === 'holded' || k === 'transferred to os' || k === 'sent to os' || k === 'in progress') return 'gold';
  if (k.includes('recomended') && !k.includes('not')) return 'blue';
  if (k === 'lead register') return 'blue';
  return 'gray';
}

// Exact match to reportStageCell() in assets/js/print.js
function stageTone(stageCell) {
  if (!stageCell) return 'gray';
  const dec = String(stageCell.decision || '-').trim();
  if (['Recommended', 'Accepted'].includes(dec)) return 'green';
  if (['Not Recommended', 'Rejected'].includes(dec)) return 'gray';
  return 'gold';
}

function applyRangeFillAndBorder(ws, startRow, endRow, startCol, endCol, fillColor, border) {
  for (let r = startRow; r <= endRow; r++) {
    for (let c = startCol; c <= endCol; c++) {
      const cell = ws.getCell(r, c);
      if (fillColor) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillColor } };
      }
      if (border) {
        const b = {};
        if (border.top && r === startRow) b.top = border.top;
        if (border.bottom && r === endRow) b.bottom = border.bottom;
        if (border.left && c === startCol) b.left = border.left;
        if (border.right && c === endCol) b.right = border.right;
        if (Object.keys(b).length) cell.border = { ...(cell.border || {}), ...b };
      }
    }
  }
}

// Extract the exact 480x90 white-on-transparent MITRA logo used by print.js so
// Excel matches the PDF crop/aspect ratio (5.333:1) pixel-for-pixel.
function buildLogoImageId(wb, rootDir) {
  const base = rootDir || process.cwd();
  try {
    const printPath = path.join(base, 'assets', 'js', 'print.js');
    if (fs.existsSync(printPath)) {
      const src = fs.readFileSync(printPath, 'utf8');
      const match = src.match(/mitra:\s*"data:image\/png;base64,([^"]+)"/);
      if (match?.[1]) {
        const buffer = Buffer.from(match[1], 'base64');
        if (buffer.length > 100) {
          return wb.addImage({ buffer, extension: 'png' });
        }
      }
    }
  } catch {
    // Fallback to assets/img/logo-mitra.png below
  }
  try {
    const logoPath = path.join(base, 'assets', 'img', 'logo-mitra.png');
    if (!fs.existsSync(logoPath)) return null;
    const buffer = fs.readFileSync(logoPath);
    if (!buffer.length) return null;
    return wb.addImage({ buffer, extension: 'png' });
  } catch {
    return null;
  }
}

function estimateLines(text = '', colWidth = 14) {
  const maxChars = Math.max(7, Math.floor(colWidth * 1.1));
  return String(text || '')
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / maxChars)), 0);
}

function setupLetterLandscape(ws, { printTitlesRow = null, freezeY = 0 } = {}) {
  ws.views = [
    freezeY > 0
      ? { showGridLines: false, state: 'frozen', ySplit: freezeY }
      : { showGridLines: false }
  ];
  // Matches @page { size: letter landscape; margin: 7mm 8mm; }
  ws.pageSetup = {
    paperSize: 1, // Letter
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    verticalCentered: false,
    margins: {
      left: 0.315,
      right: 0.315,
      top: 0.276,
      bottom: 0.276,
      header: 0.12,
      footer: 0.12
    }
  };
  if (printTitlesRow) {
    ws.pageSetup.printTitlesRow = printTitlesRow;
  }
}

function paintHeroBanner(ws, {
  totalCols,
  logoEndCol,
  eyebrowStartCol,
  eyebrowEndCol,
  titleEndCol,
  metaStartCol,
  logoId,
  logoExt,
  logoTl = { col: 0.16, row: 0.35 },
  eyebrowText,
  titleText,
  titleSize,
  eyebrowSize,
  metaRichText,
  row1Height,
  row2Height
}) {
  ws.getRow(1).height = row1Height;
  ws.getRow(2).height = row2Height;

  applyRangeFillAndBorder(ws, 1, 2, 1, totalCols, COLORS.navy, {
    bottom: { style: 'thick', color: { argb: COLORS.gold } }
  });

  if (logoEndCol > 1) {
    ws.mergeCells(1, 1, 1, logoEndCol);
  }
  if (eyebrowEndCol > eyebrowStartCol) {
    ws.mergeCells(1, eyebrowStartCol, 1, eyebrowEndCol);
  }
  ws.mergeCells(2, 1, 2, titleEndCol);
  ws.mergeCells(1, metaStartCol, 2, totalCols);

  if (logoId !== null) {
    ws.addImage(logoId, {
      tl: logoTl,
      ext: logoExt
    });
  }

  // Thin vertical separator placed directly on the eyebrow cell's left edge (zero space-padding drift)
  const eyeCell = ws.getCell(1, eyebrowStartCol);
  eyeCell.value = eyebrowText;
  eyeCell.font = { name: FONT_NAME, size: eyebrowSize, bold: true, color: { argb: COLORS.goldLight } };
  eyeCell.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };
  if (logoId !== null) {
    eyeCell.border = {
      ...(eyeCell.border || {}),
      left: { style: 'thin', color: { argb: COLORS.navySep } }
    };
  }

  const titleCell = ws.getCell(2, 1);
  titleCell.value = titleText;
  titleCell.font = { name: FONT_NAME, size: titleSize, bold: true, color: { argb: COLORS.white } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  const metaCell = ws.getCell(1, metaStartCol);
  metaCell.value = { richText: metaRichText };
  metaCell.alignment = { vertical: 'middle', horizontal: 'right', wrapText: true, indent: 1 };
}

function writeBadgeCell(cell, label, tone, { fontSize = 8.5, emptyBg = COLORS.white } = {}) {
  const cleanLabel = String(label || '-').trim() || '-';
  const isEmpty = cleanLabel === '-';
  if (isEmpty) {
    cell.value = '-';
    cell.font = { name: FONT_NAME, size: fontSize, bold: true, color: { argb: COLORS.mutedLight } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: emptyBg } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    return;
  }
  const pal = tonePalette(tone);
  cell.value = cleanLabel;
  cell.font = { name: FONT_NAME, size: fontSize, bold: true, color: { argb: pal.fg } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pal.bg } };
  cell.border = {
    top: { style: 'thin', color: { argb: pal.border } },
    bottom: { style: 'thin', color: { argb: pal.border } },
    left: { style: 'thin', color: { argb: pal.border } },
    right: { style: 'thin', color: { argb: pal.border } }
  };
  cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
}

export async function buildTrackingWorkbookBuffer(
  { summary = { rows: [], totals: {} }, rows = [], filterQuery = '', dateRangeLabel = '' } = {},
  { rootDir = process.cwd() } = {}
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PT. Mitra Binamandiri Makmur — HR&GA Workspace';
  wb.created = new Date();

  const generatedAt = formatDmyDash(new Date());
  const periodText = dateRangeLabel ? `Period: ${dateRangeLabel}` : 'Period: All Periode';
  const summaryRows = Array.isArray(summary?.rows) ? summary.rows : [];
  const totals = {
    cvScreeningCount: Number(summary?.totals?.cvScreeningCount || 0),
    invitedCount: Number(summary?.totals?.invitedCount || 0),
    hrTestCount: Number(summary?.totals?.hrTestCount || 0),
    hrInterviewCount: Number(summary?.totals?.hrInterviewCount || 0),
    userInterviewCount: Number(summary?.totals?.userInterviewCount || 0),
    finalInterviewCount: Number(summary?.totals?.finalInterviewCount || 0),
    acceptedCount: Number(summary?.totals?.acceptedCount || 0)
  };
  const totalInterviews = totals.hrInterviewCount + totals.userInterviewCount + totals.finalInterviewCount;
  const logoId = buildLogoImageId(wb, rootDir);

  // =========================================================================
  // SHEET 1: SUMMARY (matches Page 1 of buildTrackingReportHtml 1:1)
  //
  // 15-column exact grid (100 units scaled x1.45 = 145 Excel chars ≈ 1020px):
  //   Table [4, 26, 10, 10, 10, 10, 10, 10, 10] matches PDF colgroup exact %.
  //   KPI row uses 5 equal-width cards [19, 19, 19, 19, 20] separated by crisp
  //   1.0-unit white gaps — eliminating the old lopsided merged card strip.
  //   Split col 2 (POSITION) into 2a=6.0 + 2b=9.0 so c1+c2a = 10 units (~107px)
  //   frames the 480x90 MITRA logo cleanly before the eyebrow divider in col 3.
  // =========================================================================
  const wsSum = wb.addWorksheet('Summary');
  setupLetterLandscape(wsSum, { printTitlesRow: '8:8' });

  // Units:  c1   c2   c3   c4   c5    c6   c7   c8    c9   c10   c11  c12   c13  c14  c15
  //         4.0  6.0  9.0  1.0  10.0  9.0  1.0  10.0  9.0  1.0   10.0 9.0   1.0  10.0 10.0
  // Sum = 100.0
  const sumUnits = [4.0, 6.0, 9.0, 1.0, 10.0, 9.0, 1.0, 10.0, 9.0, 1.0, 10.0, 9.0, 1.0, 10.0, 10.0];
  const sumScale = 1.45;
  const sumWidths = sumUnits.map(u => Number((u * sumScale).toFixed(2)));
  wsSum.columns = sumWidths.map(width => ({ width }));

  const sumMetaParts = [
    { text: 'Conclusion Overview\n', font: { name: FONT_NAME, size: 10.5, bold: true, color: { argb: COLORS.white } } },
    { text: periodText, font: { name: FONT_NAME, size: 10.5, bold: true, color: { argb: COLORS.amberPeriod } } }
  ];
  if (filterQuery) {
    sumMetaParts.push({
      text: `\nFilter: "${filterQuery}"`,
      font: { name: FONT_NAME, size: 8.5, color: { argb: COLORS.metaSoft } }
    });
  }

  paintHeroBanner(wsSum, {
    totalCols: 15,
    logoEndCol: 2,          // c1+c2 = 10 units ≈ 107px (fits 85x16 logo cleanly)
    eyebrowStartCol: 3,
    eyebrowEndCol: 10,
    titleEndCol: 10,
    metaStartCol: 11,
    logoId,
    logoExt: { width: 85, height: 16 }, // exact 480:90 ratio
    logoTl: { col: 0.24, row: 0.42 },
    eyebrowText: 'HR&GA WORKSPACE · EXECUTIVE REPORT',
    titleText: 'Recruitment Conclusion & Pipeline Summary',
    titleSize: 15.5,
    eyebrowSize: 8.5,
    metaRichText: sumMetaParts,
    row1Height: 24,
    row2Height: 29
  });

  // White spacer below hero
  wsSum.getRow(3).height = 12;

  // 5 Equal-Width KPI Cards with white gaps (Rows 4–5)
  wsSum.getRow(4).height = 19;
  wsSum.getRow(5).height = 29;
  const kpiCards = [
    { c1: 1,  c2: 3,  label: 'CV SCREENING',       value: totals.cvScreeningCount, accent: false },
    { c1: 5,  c2: 6,  label: 'INVITED CANDIDATES', value: totals.invitedCount,     accent: false },
    { c1: 8,  c2: 9,  label: 'HR TEST',            value: totals.hrTestCount,      accent: false },
    { c1: 11, c2: 12, label: 'TOTAL INTERVIEWS',   value: totalInterviews,         accent: true  },
    { c1: 14, c2: 15, label: 'ACCEPTED',           value: totals.acceptedCount,    accent: false }
  ];
  for (const k of kpiCards) {
    wsSum.mergeCells(4, k.c1, 4, k.c2);
    wsSum.mergeCells(5, k.c1, 5, k.c2);
    applyRangeFillAndBorder(wsSum, 4, 5, k.c1, k.c2, COLORS.kpiBg, {
      top: { style: 'medium', color: { argb: k.accent ? COLORS.gold : COLORS.teal } },
      bottom: { style: 'thin', color: { argb: COLORS.borderKpi } },
      left: { style: 'thin', color: { argb: COLORS.borderKpi } },
      right: { style: 'thin', color: { argb: COLORS.borderKpi } }
    });
    const lblCell = wsSum.getCell(4, k.c1);
    lblCell.value = k.label;
    lblCell.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: COLORS.muted } };
    lblCell.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };

    const valCell = wsSum.getCell(5, k.c1);
    valCell.value = k.value;
    valCell.numFmt = '#,##0';
    valCell.font = { name: FONT_NAME, size: 17, bold: true, color: { argb: COLORS.navy } };
    valCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  }

  // White spacer below KPIs
  wsSum.getRow(6).height = 12;

  // Section Bar (Row 7)
  wsSum.getRow(7).height = 22;
  wsSum.mergeCells(7, 1, 7, 10);
  wsSum.mergeCells(7, 11, 7, 15);
  applyRangeFillAndBorder(wsSum, 7, 7, 1, 15, null, {
    bottom: { style: 'medium', color: { argb: COLORS.borderKpi } }
  });
  const secLeft = wsSum.getCell(7, 1);
  secLeft.value = 'PIPELINE CONCLUSION BY POSITION';
  secLeft.font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: COLORS.navy } };
  secLeft.alignment = { vertical: 'middle', horizontal: 'left' };

  const secRight = wsSum.getCell(7, 11);
  secRight.value = `${summaryRows.length} Positions Tracked`;
  secRight.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: COLORS.muted } };
  secRight.alignment = { vertical: 'middle', horizontal: 'right' };

  // Logical table column spans matching PDF [4%, 26%, 10% x 7]
  const sumColSpans = [
    [1, 1],   // NO. (4%)
    [2, 5],   // POSITION (26%)
    [6, 7],   // CV SCREENING (10%)
    [8, 8],   // INVITED (10%)
    [9, 10],  // HR TEST (10%)
    [11, 11], // HR INTERVIEW (10%)
    [12, 13], // USER INTERVIEW (10%)
    [14, 14], // FINAL INTERVIEW (10%)
    [15, 15]  // ACCEPTED (10%)
  ];
  const sumHeaders = [
    'NO.',
    'POSITION',
    'CV SCREENING',
    'INVITED',
    'HR TEST',
    'HR INTERVIEW',
    'USER INTERVIEW',
    'FINAL INTERVIEW',
    'ACCEPTED'
  ];

  // Table Header (Row 8)
  const sumHdrRow = wsSum.getRow(8);
  sumHdrRow.height = 28;
  sumColSpans.forEach(([c1, c2], i) => {
    if (c2 > c1) wsSum.mergeCells(8, c1, 8, c2);
    applyRangeFillAndBorder(wsSum, 8, 8, c1, c2, COLORS.headerBg, {
      top: { style: 'thin', color: { argb: COLORS.borderMid } },
      bottom: { style: 'medium', color: { argb: COLORS.borderHeader } }
    });
    const cell = sumHdrRow.getCell(c1);
    cell.value = sumHeaders[i];
    cell.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: COLORS.navy } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: i === 1 ? 'left' : 'right',
      wrapText: true,
      indent: i === 1 ? 1 : 0
    };
  });

  // Table Body
  let sumRowIdx = 9;
  const posColChars = sumWidths.slice(1, 5).reduce((a, b) => a + b, 0);
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const row = wsSum.getRow(sumRowIdx);
      const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
      const vals = [
        r.no ?? idx + 1,
        r.position || 'Unspecified',
        Number(r.cvScreeningCount || 0),
        Number(r.invitedCount || 0),
        Number(r.hrTestCount || 0),
        Number(r.hrInterviewCount || 0),
        Number(r.userInterviewCount || 0),
        Number(r.finalInterviewCount || 0),
        Number(r.acceptedCount || 0)
      ];
      sumColSpans.forEach(([c1, c2], ci) => {
        if (c2 > c1) wsSum.mergeCells(sumRowIdx, c1, sumRowIdx, c2);
        applyRangeFillAndBorder(wsSum, sumRowIdx, sumRowIdx, c1, c2, bg, {
          bottom: { style: 'thin', color: { argb: COLORS.borderLight } }
        });
        const cell = row.getCell(c1);
        cell.value = vals[ci];
        if (ci === 1) {
          cell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: COLORS.ink } };
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
        } else if (ci === 8) {
          cell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: COLORS.greenText } };
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
        } else {
          cell.font = { name: FONT_NAME, size: 9.5, color: { argb: COLORS.ink } };
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0';
        }
      });
      row.height = Math.max(22, estimateLines(vals[1], posColChars) * 14.5 + 4);
      sumRowIdx++;
    });
  } else {
    wsSum.mergeCells(sumRowIdx, 1, sumRowIdx, 15);
    applyRangeFillAndBorder(wsSum, sumRowIdx, sumRowIdx, 1, 15, COLORS.white, {
      bottom: { style: 'thin', color: { argb: COLORS.borderLight } }
    });
    const emptyCell = wsSum.getCell(sumRowIdx, 1);
    emptyCell.value = 'No position pipeline summary data available.';
    emptyCell.font = { name: FONT_NAME, size: 9.5, italic: true, color: { argb: COLORS.muted } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSum.getRow(sumRowIdx).height = 28;
    sumRowIdx++;
  }

  // Total Row (navy bg + gold top rule)
  const totRow = wsSum.getRow(sumRowIdx);
  totRow.height = 25;
  const totVals = [
    '',
    'TOTAL',
    totals.cvScreeningCount,
    totals.invitedCount,
    totals.hrTestCount,
    totals.hrInterviewCount,
    totals.userInterviewCount,
    totals.finalInterviewCount,
    totals.acceptedCount
  ];
  sumColSpans.forEach(([c1, c2], ci) => {
    if (c2 > c1) wsSum.mergeCells(sumRowIdx, c1, sumRowIdx, c2);
    applyRangeFillAndBorder(wsSum, sumRowIdx, sumRowIdx, c1, c2, COLORS.navy, {
      top: { style: 'medium', color: { argb: COLORS.gold } }
    });
    const cell = totRow.getCell(c1);
    cell.value = totVals[ci];
    cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: COLORS.white } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: ci === 1 ? 'left' : 'right',
      indent: ci === 1 ? 1 : 0
    };
    if (ci >= 2) cell.numFmt = '#,##0';
  });

  // Footer
  wsSum.getRow(sumRowIdx + 1).height = 10;
  const sumFootRow = sumRowIdx + 2;
  wsSum.getRow(sumFootRow).height = 18;
  wsSum.mergeCells(sumFootRow, 1, sumFootRow, 10);
  wsSum.mergeCells(sumFootRow, 11, sumFootRow, 15);
  applyRangeFillAndBorder(wsSum, sumFootRow, sumFootRow, 1, 15, null, {
    top: { style: 'thin', color: { argb: COLORS.borderLight } }
  });
  const sfL = wsSum.getCell(sumFootRow, 1);
  sfL.value = 'PT. Mitra Binamandiri Makmur · HR&GA Workspace';
  sfL.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: COLORS.muted } };
  sfL.alignment = { vertical: 'middle', horizontal: 'left' };
  const sfR = wsSum.getCell(sumFootRow, 11);
  sfR.value = `Generated ${generatedAt}`;
  sfR.font = { name: FONT_NAME, size: 7.5, color: { argb: COLORS.mutedLight } };
  sfR.alignment = { vertical: 'middle', horizontal: 'right' };

  // =========================================================================
  // SHEET 2: TRACKING (matches Page 2 of buildTrackingReportHtml 1:1)
  //
  // Exact 14 columns A–N matching PDF colgroup [10.5, 8.5, 5.5, 7, 6, 9.5,
  // 6.5, 6.5, 6.5, 6.5, 6.5, 9.5, 5.5, 5.5] x 2.0 = 200 total Excel chars.
  //
  // Each candidate renders as a compact 1–3 sub-row band so badges appear as
  // REAL bordered tinted pills floating above clean white/zebra date & note
  // rows — instead of flooding entire cells with solid color slabs!
  // =========================================================================
  const wsDet = wb.addWorksheet('Tracking');
  setupLetterLandscape(wsDet, { printTitlesRow: '4:4', freezeY: 4 });

  const detWidths = [21, 17, 11, 14, 12, 19, 13, 13, 13, 13, 13, 19, 11, 11];
  wsDet.columns = detWidths.map(width => ({ width }));

  paintHeroBanner(wsDet, {
    totalCols: 14,
    logoEndCol: 1,          // col A = 21 chars ≈ 152px (fits 122x23 logo cleanly!)
    eyebrowStartCol: 2,
    eyebrowEndCol: 10,
    titleEndCol: 10,
    metaStartCol: 11,
    logoId,
    logoExt: { width: 122, height: 22.875 }, // exact 480:90 ratio scaled to 200-char canvas
    logoTl: { col: 0.1, row: 0.35 },
    eyebrowText: 'HR&GA WORKSPACE · TRACKING DETAIL',
    titleText: 'Detailed Candidate Recruitment Tracking',
    titleSize: 19,
    eyebrowSize: 10,
    metaRichText: [
      { text: 'Candidate Register\n', font: { name: FONT_NAME, size: 12, bold: true, color: { argb: COLORS.white } } },
      { text: `${periodText}\n`, font: { name: FONT_NAME, size: 11.5, bold: true, color: { argb: COLORS.amberPeriod } } },
      { text: `${rows.length} Candidates`, font: { name: FONT_NAME, size: 10, color: { argb: COLORS.metaSoft } } }
    ],
    row1Height: 30,
    row2Height: 36
  });

  wsDet.getRow(3).height = 10;

  // Detail Table Header (Row 4 — exact A4:N4 layout)
  const detHeaders = [
    'NAME',
    'POSITION',
    'SOURCE',
    'INVITE',
    'FORM SUB.',
    'HR TEST',
    'HR 1 INT',
    'HR 2 INT',
    'USER 1 INT',
    'USER 2 INT',
    'FINAL INT',
    'DECISION',
    'DEC. DATE',
    'JOIN DATE'
  ];
  const detHdrRow = wsDet.getRow(4);
  detHdrRow.height = 28;
  detHeaders.forEach((hdr, i) => {
    const cell = detHdrRow.getCell(i + 1);
    cell.value = hdr;
    cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: COLORS.navy } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.headerBg } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: COLORS.borderMid } },
      bottom: { style: 'medium', color: { argb: COLORS.borderHeader } }
    };
  });

  let detRowIdx = 5;
  if (rows.length) {
    rows.forEach((r, idx) => {
      const baseBg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;

      // Resolve badge + date + note payloads for columns 3..11 (D..L)
      const invStatus = r.inviteStatus || '-';
      const invTone = invStatus === 'Responded' ? 'green' : invStatus === 'Lead Register' ? 'blue' : 'gray';

      const hrTestLabel = r.hrTestLabel || (r.hrTestDone ? 'DISC Completed' : '');
      const hrTestTone = r.hrTestTone || (r.hrTestDone ? 'green' : inferDecisionTone(hrTestLabel));

      const stageSpec = sc => {
        if (sc && (sc.decision || sc.date || sc.notes)) {
          return {
            label: sc.decision || '-',
            tone: stageTone(sc),
            sub: sc.date ? formatDmyDash(sc.date) : '',
            note: sc.notes ? String(sc.notes).trim() : ''
          };
        }
        return { label: '-', tone: 'gray', sub: '', note: '' };
      };

      const decLabel = r.decision || '-';
      const decTone = r.decisionTone || inferDecisionTone(decLabel);
      const decReason = r.rejectionReason ? String(r.rejectionReason).trim() : '';

      const stageCols = [
        { ci: 3,  label: invStatus,            tone: invTone,                             sub: r.inviteDate ? formatDmyDash(r.inviteDate) : '',          note: '' },
        { ci: 4,  label: r.formSubmittedDate ? 'Submitted' : '-', tone: r.formSubmittedDate ? 'green' : 'gray', sub: r.formSubmittedDate ? formatDmyDash(r.formSubmittedDate) : '', note: '' },
        { ci: 5,  label: hrTestLabel || '-',   tone: hrTestLabel ? hrTestTone : 'gray',   sub: hrTestLabel && r.hrTestDate ? formatDmyDash(r.hrTestDate) : '', note: '' },
        { ci: 6,  ...stageSpec(r.hr1) },
        { ci: 7,  ...stageSpec(r.hr2) },
        { ci: 8,  ...stageSpec(r.user1) },
        { ci: 9,  ...stageSpec(r.user2) },
        { ci: 10, ...stageSpec(r.finalInt) },
        { ci: 11, label: decLabel,             tone: decTone,                             sub: decReason, subIsReason: Boolean(decReason),                 note: '' }
      ];

      const hasSubRow = stageCols.some(s => Boolean(s.sub));
      const hasNoteRow = stageCols.some(s => Boolean(s.note));
      const bandStart = detRowIdx;
      const subRowIdx = hasSubRow ? bandStart + 1 : -1;
      const noteRowIdx = hasNoteRow ? (hasSubRow ? bandStart + 2 : bandStart + 1) : -1;
      const bandEnd = bandStart + (hasSubRow ? 1 : 0) + (hasNoteRow ? 1 : 0);

      // Paint clean alternating row background across the whole band first
      applyRangeFillAndBorder(wsDet, bandStart, bandEnd, 1, 14, baseBg, null);

      // Plain merged columns: NAME (A), POSITION (B), SOURCE (C), DEC. DATE (M), JOIN DATE (N)
      const plainDefs = [
        { ci: 0, text: r.name || '-', bold: true, mono: false, color: COLORS.ink },
        { ci: 1, text: r.position || '-', bold: false, mono: false, color: COLORS.ink },
        { ci: 2, text: r.inviteSource || '-', bold: false, mono: false, color: COLORS.inkSoft },
        { ci: 12, text: r.decisionDate ? formatDmyDash(r.decisionDate) : '-', bold: false, mono: true, color: COLORS.inkSoft },
        { ci: 13, text: r.joinDate ? formatDmyDash(r.joinDate) : '-', bold: false, mono: true, color: COLORS.inkSoft }
      ];
      let plainMinHeight = 0;
      for (const p of plainDefs) {
        const col = p.ci + 1;
        if (bandEnd > bandStart) {
          wsDet.mergeCells(bandStart, col, bandEnd, col);
        }
        const cell = wsDet.getCell(bandStart, col);
        const val = String(p.text || '-').trim() || '-';
        cell.value = val;
        cell.font = {
          name: p.mono ? MONO_FONT : FONT_NAME,
          size: p.mono ? 8.2 : 9,
          bold: p.bold,
          color: { argb: p.color }
        };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        const lines = estimateLines(val, detWidths[p.ci]);
        plainMinHeight = Math.max(plainMinHeight, lines * 12 + 4);
      }

      // Row 1: real bordered tinted badge chips on top of the clean row bg
      let badgeMaxLines = 1;
      for (const s of stageCols) {
        const cell = wsDet.getCell(bandStart, s.ci + 1);
        writeBadgeCell(cell, s.label, s.tone, { fontSize: 8.2, emptyBg: baseBg });
        badgeMaxLines = Math.max(badgeMaxLines, estimateLines(s.label, detWidths[s.ci] - 1));
      }
      wsDet.getRow(bandStart).height = Math.max(17, badgeMaxLines * 11.5 + 5);

      // Row 2 (optional): subdates & rejection reason cleanly on baseBg (white/zebra)
      if (hasSubRow) {
        let subMaxLines = 1;
        for (const s of stageCols) {
          if (!s.sub) continue;
          const cell = wsDet.getCell(subRowIdx, s.ci + 1);
          cell.value = s.sub;
          cell.font = s.subIsReason
            ? { name: FONT_NAME, size: 7.8, bold: true, color: { argb: COLORS.goldText } }
            : { name: MONO_FONT, size: 7.6, color: { argb: COLORS.muted } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
          cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: Boolean(s.subIsReason) };
          subMaxLines = Math.max(subMaxLines, estimateLines(s.sub, detWidths[s.ci]));
        }
        wsDet.getRow(subRowIdx).height = Math.max(13, subMaxLines * 10.5 + 2.5);
      }

      // Row 3 (optional): interview notes cleanly on baseBg (white/zebra)
      if (hasNoteRow) {
        let noteMaxLines = 1;
        for (const s of stageCols) {
          if (!s.note) continue;
          const cell = wsDet.getCell(noteRowIdx, s.ci + 1);
          cell.value = s.note;
          cell.font = { name: FONT_NAME, size: 7.6, color: { argb: COLORS.inkSoft } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
          cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
          noteMaxLines = Math.max(noteMaxLines, estimateLines(s.note, detWidths[s.ci]));
        }
        wsDet.getRow(noteRowIdx).height = Math.max(12.5, Math.min(72, noteMaxLines * 10.2 + 3));
      }

      // Guarantee tall candidate NAME/POSITION never gets clipped by a 1-row band
      const currentBandHeight =
        wsDet.getRow(bandStart).height +
        (hasSubRow ? wsDet.getRow(subRowIdx).height : 0) +
        (hasNoteRow ? wsDet.getRow(noteRowIdx).height : 0);
      if (plainMinHeight > currentBandHeight) {
        const lastRow = wsDet.getRow(bandEnd);
        lastRow.height = (lastRow.height || 13) + (plainMinHeight - currentBandHeight);
      }

      // Crisp horizontal divider strictly at the bottom of each candidate band
      for (let c = 1; c <= 14; c++) {
        const bottomCell = wsDet.getCell(bandEnd, c);
        bottomCell.border = {
          ...(bottomCell.border || {}),
          bottom: { style: 'thin', color: { argb: COLORS.borderLight } }
        };
      }

      detRowIdx = bandEnd + 1;
    });
  } else {
    wsDet.mergeCells(detRowIdx, 1, detRowIdx, 14);
    applyRangeFillAndBorder(wsDet, detRowIdx, detRowIdx, 1, 14, COLORS.white, {
      bottom: { style: 'thin', color: { argb: COLORS.borderLight } }
    });
    const emptyCell = wsDet.getCell(detRowIdx, 1);
    emptyCell.value = 'No candidate tracking records match this view.';
    emptyCell.font = { name: FONT_NAME, size: 10, italic: true, color: { argb: COLORS.muted } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    wsDet.getRow(detRowIdx).height = 30;
    detRowIdx++;
  }

  // Footer
  wsDet.getRow(detRowIdx).height = 10;
  const detFootRow = detRowIdx + 1;
  wsDet.getRow(detFootRow).height = 20;
  wsDet.mergeCells(detFootRow, 1, detFootRow, 10);
  wsDet.mergeCells(detFootRow, 11, detFootRow, 14);
  applyRangeFillAndBorder(wsDet, detFootRow, detFootRow, 1, 14, null, {
    top: { style: 'thin', color: { argb: COLORS.borderLight } }
  });
  const dfL = wsDet.getCell(detFootRow, 1);
  dfL.value = 'PT. Mitra Binamandiri Makmur · Confidential Recruitment Document';
  dfL.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: COLORS.muted } };
  dfL.alignment = { vertical: 'middle', horizontal: 'left' };
  const dfR = wsDet.getCell(detFootRow, 11);
  dfR.value = `Generated ${generatedAt}`;
  dfR.font = { name: FONT_NAME, size: 8.5, color: { argb: COLORS.mutedLight } };
  dfR.alignment = { vertical: 'middle', horizontal: 'right' };

  const rawBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(rawBuf);
}
