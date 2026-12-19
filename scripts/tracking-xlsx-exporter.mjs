import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

const COLORS = {
  navy: 'FF0F1E36',
  navyDeep: 'FF0B1526',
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

const FONT_NAME = 'Calibri';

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

function stageTone(stageCell) {
  if (!stageCell) return 'gray';
  const d = String(stageCell.decision || '').trim().toLowerCase();
  if (d === 'accepted' || d === 'recommended') return 'green';
  if (d === 'considered' || d === 'holded' || d === 'transferred to os' || d === 'sent to os') return 'gold';
  return 'gray';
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

function buildLogoImageId(wb, rootDir) {
  try {
    const logoPath = path.join(rootDir || process.cwd(), 'assets', 'img', 'logo-mitra.png');
    if (!fs.existsSync(logoPath)) return null;
    const buffer = fs.readFileSync(logoPath);
    if (!buffer.length) return null;
    return wb.addImage({ buffer, extension: 'png' });
  } catch {
    return null;
  }
}

function buildRichStageValue(label = '', date = '', note = '', tone = 'gray') {
  const pal = tonePalette(tone);
  const parts = [];
  const main = String(label || '-').trim() || '-';
  parts.push({
    text: main,
    font: { name: FONT_NAME, size: 8, bold: true, color: { argb: pal.fg } }
  });
  if (date) {
    parts.push({
      text: `\n${formatDmyDash(date)}`,
      font: { name: FONT_NAME, size: 7, color: { argb: COLORS.muted } }
    });
  }
  if (note) {
    parts.push({
      text: `\n${String(note).trim()}`,
      font: { name: FONT_NAME, size: 7, color: { argb: COLORS.inkSoft } }
    });
  }
  return { richText: parts };
}

function estimateLines(text = '', colWidth = 14) {
  const maxChars = Math.max(8, Math.floor(colWidth * 1.12));
  return String(text || '')
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / maxChars)), 0);
}

function setupLetterLandscape(ws, { printTitlesRow = null } = {}) {
  ws.views = [{ showGridLines: false }];
  ws.pageSetup = {
    paperSize: 1, // Letter
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.3,
      bottom: 0.3,
      header: 0.15,
      footer: 0.15
    }
  };
  if (printTitlesRow) {
    ws.pageSetup.printTitlesRow = printTitlesRow;
  }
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
  // SHEET 1: SUMMARY (mirrors Page 1 of buildTrackingReportHtml)
  // =========================================================================
  const wsSum = wb.addWorksheet('Summary');
  setupLetterLandscape(wsSum, { printTitlesRow: '8:8' });

  const sumWidths = [6, 36, 15, 14, 14, 15, 15, 15, 14];
  wsSum.columns = sumWidths.map(width => ({ width }));

  // Hero Banner (Rows 1–2)
  wsSum.getRow(1).height = 24;
  wsSum.getRow(2).height = 28;
  applyRangeFillAndBorder(wsSum, 1, 2, 1, 9, COLORS.navy, {
    bottom: { style: 'thick', color: { argb: COLORS.gold } }
  });
  wsSum.mergeCells('A1:F1');
  wsSum.mergeCells('A2:F2');
  wsSum.mergeCells('G1:I2');

  if (logoId !== null) {
    wsSum.addImage(logoId, {
      tl: { col: 0.2, row: 0.18 },
      ext: { width: 58, height: 19 }
    });
  }

  const sumEyebrow = wsSum.getCell('A1');
  sumEyebrow.value = (logoId !== null ? '            |   ' : '') + 'HR&GA WORKSPACE · EXECUTIVE REPORT';
  sumEyebrow.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: COLORS.goldLight } };
  sumEyebrow.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };

  const sumTitle = wsSum.getCell('A2');
  sumTitle.value = 'Recruitment Conclusion & Pipeline Summary';
  sumTitle.font = { name: FONT_NAME, size: 15, bold: true, color: { argb: COLORS.white } };
  sumTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  const sumMetaParts = [
    { text: 'Conclusion Overview\n', font: { name: FONT_NAME, size: 10, bold: true, color: { argb: COLORS.white } } },
    { text: periodText, font: { name: FONT_NAME, size: 10, bold: true, color: { argb: COLORS.amberPeriod } } }
  ];
  if (filterQuery) {
    sumMetaParts.push({
      text: `\nFilter: "${filterQuery}"`,
      font: { name: FONT_NAME, size: 8.5, color: { argb: COLORS.borderLight } }
    });
  }
  const sumMetaCell = wsSum.getCell('G1');
  sumMetaCell.value = { richText: sumMetaParts };
  sumMetaCell.alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };

  // Spacer
  wsSum.getRow(3).height = 10;

  // KPI Cards (Rows 4–5)
  wsSum.getRow(4).height = 18;
  wsSum.getRow(5).height = 28;
  const kpiCards = [
    { c1: 1, c2: 2, label: 'CV SCREENING', value: totals.cvScreeningCount, accent: false },
    { c1: 3, c2: 4, label: 'INVITED CANDIDATES', value: totals.invitedCount, accent: false },
    { c1: 5, c2: 5, label: 'HR TEST', value: totals.hrTestCount, accent: false },
    { c1: 6, c2: 7, label: 'TOTAL INTERVIEWS', value: totalInterviews, accent: true },
    { c1: 8, c2: 9, label: 'ACCEPTED', value: totals.acceptedCount, accent: false }
  ];
  for (const k of kpiCards) {
    if (k.c2 > k.c1) {
      wsSum.mergeCells(4, k.c1, 4, k.c2);
      wsSum.mergeCells(5, k.c1, 5, k.c2);
    }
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
    valCell.font = { name: FONT_NAME, size: 16, bold: true, color: { argb: COLORS.navy } };
    valCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  }

  // Spacer
  wsSum.getRow(6).height = 10;

  // Section Bar (Row 7)
  wsSum.getRow(7).height = 22;
  wsSum.mergeCells('A7:F7');
  wsSum.mergeCells('G7:I7');
  applyRangeFillAndBorder(wsSum, 7, 7, 1, 9, null, {
    bottom: { style: 'medium', color: { argb: COLORS.borderKpi } }
  });
  const secLeft = wsSum.getCell('A7');
  secLeft.value = 'PIPELINE CONCLUSION BY POSITION';
  secLeft.font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: COLORS.navy } };
  secLeft.alignment = { vertical: 'middle', horizontal: 'left' };

  const secRight = wsSum.getCell('G7');
  secRight.value = `${summaryRows.length} Positions Tracked`;
  secRight.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: COLORS.muted } };
  secRight.alignment = { vertical: 'middle', horizontal: 'right' };

  // Summary Table Header (Row 8)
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
  const sumHdrRow = wsSum.getRow(8);
  sumHdrRow.height = 26;
  sumHeaders.forEach((hdr, i) => {
    const cell = sumHdrRow.getCell(i + 1);
    cell.value = hdr;
    cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: COLORS.navy } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.headerBg } };
    cell.alignment = { vertical: 'middle', horizontal: i === 1 ? 'left' : 'right', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: COLORS.borderMid } },
      bottom: { style: 'medium', color: { argb: COLORS.borderHeader } }
    };
  });

  let sumRowIdx = 9;
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const row = wsSum.getRow(sumRowIdx);
      const isEven = idx % 2 === 1;
      const bg = isEven ? COLORS.zebraBg : COLORS.white;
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
      vals.forEach((v, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = v;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = { bottom: { style: 'thin', color: { argb: COLORS.borderLight } } };
        if (ci === 1) {
          cell.font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: COLORS.ink } };
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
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
      row.height = Math.max(20, estimateLines(vals[1], sumWidths[1]) * 14);
      sumRowIdx++;
    });
  } else {
    wsSum.mergeCells(sumRowIdx, 1, sumRowIdx, 9);
    const emptyCell = wsSum.getCell(sumRowIdx, 1);
    emptyCell.value = 'No position pipeline summary data available.';
    emptyCell.font = { name: FONT_NAME, size: 9.5, italic: true, color: { argb: COLORS.muted } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSum.getRow(sumRowIdx).height = 28;
    sumRowIdx++;
  }

  // Total Row
  const totRow = wsSum.getRow(sumRowIdx);
  totRow.height = 24;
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
  totVals.forEach((v, ci) => {
    const cell = totRow.getCell(ci + 1);
    cell.value = v;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.navy } };
    cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: COLORS.white } };
    cell.border = { top: { style: 'medium', color: { argb: COLORS.gold } } };
    cell.alignment = { vertical: 'middle', horizontal: ci === 1 ? 'left' : 'right' };
    if (ci >= 2) cell.numFmt = '#,##0';
  });

  // Footer
  const sumFootSpacer = sumRowIdx + 1;
  wsSum.getRow(sumFootSpacer).height = 10;
  const sumFootRow = sumRowIdx + 2;
  wsSum.getRow(sumFootRow).height = 18;
  wsSum.mergeCells(sumFootRow, 1, sumFootRow, 6);
  wsSum.mergeCells(sumFootRow, 7, sumFootRow, 9);
  applyRangeFillAndBorder(wsSum, sumFootRow, sumFootRow, 1, 9, null, {
    top: { style: 'thin', color: { argb: COLORS.borderLight } }
  });
  const sfL = wsSum.getCell(sumFootRow, 1);
  sfL.value = 'PT. Mitra Binamandiri Makmur · HR&GA Workspace';
  sfL.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: COLORS.muted } };
  sfL.alignment = { vertical: 'middle', horizontal: 'left' };
  const sfR = wsSum.getCell(sumFootRow, 7);
  sfR.value = `Generated ${generatedAt}`;
  sfR.font = { name: FONT_NAME, size: 7.5, color: { argb: COLORS.mutedLight } };
  sfR.alignment = { vertical: 'middle', horizontal: 'right' };

  // =========================================================================
  // SHEET 2: TRACKING (mirrors Page 2 of buildTrackingReportHtml)
  // =========================================================================
  const wsDet = wb.addWorksheet('Tracking');
  setupLetterLandscape(wsDet, { printTitlesRow: '4:4' });
  wsDet.views = [{ showGridLines: false, state: 'frozen', ySplit: 4 }];

  const detWidths = [22, 18, 12, 14, 13, 19, 15, 15, 15, 15, 15, 19, 12, 12];
  wsDet.columns = detWidths.map(width => ({ width }));

  // Hero Banner (Rows 1–2)
  wsDet.getRow(1).height = 24;
  wsDet.getRow(2).height = 28;
  applyRangeFillAndBorder(wsDet, 1, 2, 1, 14, COLORS.navy, {
    bottom: { style: 'thick', color: { argb: COLORS.gold } }
  });
  wsDet.mergeCells('A1:J1');
  wsDet.mergeCells('A2:J2');
  wsDet.mergeCells('K1:N2');

  if (logoId !== null) {
    wsDet.addImage(logoId, {
      tl: { col: 0.2, row: 0.18 },
      ext: { width: 58, height: 19 }
    });
  }

  const detEyebrow = wsDet.getCell('A1');
  detEyebrow.value = (logoId !== null ? '            |   ' : '') + 'HR&GA WORKSPACE · TRACKING DETAIL';
  detEyebrow.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: COLORS.goldLight } };
  detEyebrow.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };

  const detTitle = wsDet.getCell('A2');
  detTitle.value = 'Detailed Candidate Recruitment Tracking';
  detTitle.font = { name: FONT_NAME, size: 15, bold: true, color: { argb: COLORS.white } };
  detTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  const detMeta = wsDet.getCell('K1');
  detMeta.value = {
    richText: [
      { text: 'Candidate Register\n', font: { name: FONT_NAME, size: 10, bold: true, color: { argb: COLORS.white } } },
      { text: `${periodText}\n`, font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: COLORS.amberPeriod } } },
      { text: `${rows.length} Candidates`, font: { name: FONT_NAME, size: 8.5, color: { argb: COLORS.borderLight } } }
    ]
  };
  detMeta.alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };

  wsDet.getRow(3).height = 8;

  // Detail Table Header (Row 4)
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
  detHdrRow.height = 24;
  detHeaders.forEach((hdr, i) => {
    const cell = detHdrRow.getCell(i + 1);
    cell.value = hdr;
    cell.font = { name: FONT_NAME, size: 7.5, bold: true, color: { argb: COLORS.navy } };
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
      const row = wsDet.getRow(detRowIdx);
      const isEven = idx % 2 === 1;
      const baseBg = isEven ? COLORS.zebraBg : COLORS.white;
      let maxLines = 1;

      const setPlain = (ci, text, { bold = false, mono = false, color = COLORS.ink } = {}) => {
        const cell = row.getCell(ci + 1);
        const val = String(text || '-').trim() || '-';
        cell.value = val;
        cell.font = { name: mono ? 'Consolas' : FONT_NAME, size: mono ? 7.5 : 8, bold, color: { argb: color } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        cell.border = { bottom: { style: 'thin', color: { argb: COLORS.borderLight } } };
        maxLines = Math.max(maxLines, estimateLines(val, detWidths[ci]));
      };

      const setBadge = (ci, label, date = '', note = '', tone = 'gray') => {
        const cell = row.getCell(ci + 1);
        const cleanLabel = String(label || '-').trim() || '-';
        const isEmpty = cleanLabel === '-';
        const pal = tonePalette(isEmpty ? 'gray' : tone);
        if (isEmpty && !date && !note) {
          cell.value = '-';
          cell.font = { name: FONT_NAME, size: 8, color: { argb: COLORS.grayText } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
        } else {
          cell.value = buildRichStageValue(cleanLabel, date, note, tone);
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pal.bg } };
        }
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        cell.border = {
          top: { style: 'thin', color: { argb: COLORS.borderLight } },
          bottom: { style: 'thin', color: { argb: isEmpty ? COLORS.borderLight : pal.border } },
          left: { style: 'thin', color: { argb: COLORS.borderLight } },
          right: { style: 'thin', color: { argb: COLORS.borderLight } }
        };
        const combined = [cleanLabel, date ? formatDmyDash(date) : '', note].filter(Boolean).join('\n');
        maxLines = Math.max(maxLines, estimateLines(combined, detWidths[ci]));
      };

      // NAME, POSITION, SOURCE
      setPlain(0, r.name || '-', { bold: true });
      setPlain(1, r.position || '-');
      setPlain(2, r.inviteSource || '-');

      // INVITE
      const invStatus = r.inviteStatus || '-';
      const invTone = invStatus === 'Responded' ? 'green' : invStatus === 'Lead Register' ? 'blue' : 'gray';
      setBadge(3, invStatus, r.inviteDate || '', '', invTone);

      // FORM SUB.
      if (r.formSubmittedDate) {
        setBadge(4, 'Submitted', r.formSubmittedDate, '', 'green');
      } else {
        setBadge(4, '-', '', '', 'gray');
      }

      // HR TEST
      const hrTestLabel = r.hrTestLabel || (r.hrTestDone ? 'DISC Completed' : '');
      const hrTestTone = r.hrTestTone || (r.hrTestDone ? 'green' : inferDecisionTone(hrTestLabel));
      setBadge(5, hrTestLabel || '-', hrTestLabel ? (r.hrTestDate || '') : '', '', hrTestLabel ? hrTestTone : 'gray');

      // INTERVIEW STAGES: HR 1, HR 2, USER 1, USER 2, FINAL
      const stageCols = [
        [6, r.hr1],
        [7, r.hr2],
        [8, r.user1],
        [9, r.user2],
        [10, r.finalInt]
      ];
      for (const [ci, sc] of stageCols) {
        if (sc && (sc.decision || sc.date || sc.notes)) {
          setBadge(ci, sc.decision || 'Scheduled', sc.date || '', sc.notes || '', stageTone(sc));
        } else {
          setBadge(ci, '-', '', '', 'gray');
        }
      }

      // DECISION
      const decLabel = r.decision || '-';
      const decTone = r.decisionTone || inferDecisionTone(decLabel);
      const decCell = row.getCell(12);
      const decPal = tonePalette(decTone);
      const decParts = [
        { text: decLabel, font: { name: FONT_NAME, size: 8, bold: true, color: { argb: decPal.fg } } }
      ];
      if (r.rejectionReason) {
        decParts.push({
          text: `\n${String(r.rejectionReason).trim()}`,
          font: { name: FONT_NAME, size: 7, bold: true, color: { argb: COLORS.goldText } }
        });
      }
      decCell.value = { richText: decParts };
      decCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: decPal.bg } };
      decCell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
      decCell.border = {
        top: { style: 'thin', color: { argb: COLORS.borderLight } },
        bottom: { style: 'thin', color: { argb: decPal.border } },
        left: { style: 'thin', color: { argb: COLORS.borderLight } },
        right: { style: 'thin', color: { argb: COLORS.borderLight } }
      };
      maxLines = Math.max(maxLines, estimateLines([decLabel, r.rejectionReason || ''].filter(Boolean).join('\n'), detWidths[11]));

      // DEC. DATE & JOIN DATE
      setPlain(12, r.decisionDate ? formatDmyDash(r.decisionDate) : '-', { mono: true, color: COLORS.inkSoft });
      setPlain(13, r.joinDate ? formatDmyDash(r.joinDate) : '-', { mono: true, color: COLORS.inkSoft });

      row.height = Math.max(19, Math.min(90, maxLines * 11.5 + 6));
      detRowIdx++;
    });
  } else {
    wsDet.mergeCells(detRowIdx, 1, detRowIdx, 14);
    const emptyCell = wsDet.getCell(detRowIdx, 1);
    emptyCell.value = 'No candidate tracking records match this view.';
    emptyCell.font = { name: FONT_NAME, size: 9, italic: true, color: { argb: COLORS.muted } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    wsDet.getRow(detRowIdx).height = 28;
    detRowIdx++;
  }

  // Footer
  wsDet.getRow(detRowIdx).height = 8;
  const detFootRow = detRowIdx + 1;
  wsDet.getRow(detFootRow).height = 18;
  wsDet.mergeCells(detFootRow, 1, detFootRow, 10);
  wsDet.mergeCells(detFootRow, 11, detFootRow, 14);
  applyRangeFillAndBorder(wsDet, detFootRow, detFootRow, 1, 14, null, {
    top: { style: 'thin', color: { argb: COLORS.borderLight } }
  });
  const dfL = wsDet.getCell(detFootRow, 1);
  dfL.value = 'PT. Mitra Binamandiri Makmur · Confidential Recruitment Document';
  dfL.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: COLORS.muted } };
  dfL.alignment = { vertical: 'middle', horizontal: 'left' };
  const dfR = wsDet.getCell(detFootRow, 11);
  dfR.value = `Generated ${generatedAt}`;
  dfR.font = { name: FONT_NAME, size: 7.5, color: { argb: COLORS.mutedLight } };
  dfR.alignment = { vertical: 'middle', horizontal: 'right' };

  const rawBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(rawBuf);
}
