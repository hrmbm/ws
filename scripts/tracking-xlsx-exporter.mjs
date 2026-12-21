import ExcelJS from 'exceljs';

const FONT_NAME = 'Arial';

const RINGKAS_THEME = {
  navy: 'FF142541',
  gold: 'FFE8CB73',
  goldSoft: 'FFE7D08A',
  headerBg: 'FFEAF0F7',
  cardBg: 'FFF7F9FC',
  rowAlt: 'FFF7F9FC',
  detailRowAlt: 'FFFBFCFE',
  white: 'FFFFFFFF',
  ink: 'FF1D2939',
  inkDark: 'FF17243A',
  inkNavy: 'FF172B4D',
  headerText: 'FF1B2A42',
  muted: 'FF64748B',
  mutedFooter: 'FF758399',
  detailMuted: 'FF526274',
  greenText: 'FF2F8A55',
  tealAccent: 'FF0D5C6B',
  borderLight: 'FFE2E8F0',
  borderMid: 'FFCBD5E1',
  borderStrong: 'FF94A3B8'
};

const LENGKAP_THEME = {
  navy: 'FF0E1D36',
  gold: 'FFD6C27F',
  amberMeta: 'FFE1E8F0',
  headerOverviewBg: 'FFEFF3F8',
  headerDetailBg: 'FFEDF1F6',
  cardBg: 'FFF8FAFC',
  rowEmpty: 'FFFAFBFD',
  white: 'FFFFFFFF',
  ink: 'FF202B3B',
  muted: 'FF758296',
  borderLight: 'FFE2E8F0',
  borderMid: 'FFCBD5E1',
  borderStrong: 'FF94A3B8',
  greenBg: 'FFE7F6EC',
  greenFg: 'FF2F8A55',
  blueBg: 'FFEAF3F9',
  blueFg: 'FF3A718E',
  goldBg: 'FFFFF3D6',
  goldFg: 'FF8A6500',
  grayBg: 'FFF0F3F7',
  grayFg: 'FF64748B'
};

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

function estimateLines(text = '', colWidth = 14) {
  const maxChars = Math.max(7, Math.floor(colWidth * 1.05));
  return String(text || '')
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / maxChars)), 0);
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
        if (border.all) {
          b.top = border.all;
          b.bottom = border.all;
          b.left = border.all;
          b.right = border.all;
        }
        if (border.top && r === startRow) b.top = border.top;
        if (border.bottom && r === endRow) b.bottom = border.bottom;
        if (border.left && c === startCol) b.left = border.left;
        if (border.right && c === endCol) b.right = border.right;
        if (Object.keys(b).length) cell.border = { ...(cell.border || {}), ...b };
      }
    }
  }
}

function setupLetterLandscape(ws, { printTitlesRow = null, freezeY = 0 } = {}) {
  ws.views = [
    freezeY > 0
      ? { showGridLines: true, state: 'frozen', ySplit: freezeY, topLeftCell: `A${freezeY + 1}` }
      : { showGridLines: true }
  ];
  ws.pageSetup = {
    paperSize: 1,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    verticalCentered: false,
    margins: {
      left: 0.3,
      right: 0.3,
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

function inferLengkapTone(label = '', { isHrTest = false, isInvite = false, isFormSub = false } = {}) {
  const k = String(label || '').trim().toLowerCase();
  if (!k || k === '-') return 'empty';
  if (isInvite) {
    if (k === 'responded') return 'green';
    if (k === 'lead register') return 'blue';
    return 'gold';
  }
  if (isFormSub) {
    return k === 'submitted' ? 'green' : 'gray';
  }
  if (isHrTest) {
    if (k.includes('not')) return 'gray';
    return 'blue';
  }
  if (k === 'accepted' || k === 'recommended' || (k.includes('recomended') && !k.includes('not'))) return 'green';
  if (k === 'rejected' || k === 'not recommended' || k === 'withdrawn from process' || k === 'no show') return 'gray';
  if (k === 'considered' || k === 'holded' || k === 'transferred to os' || k === 'sent to os' || k === 'in progress') return 'gold';
  return 'blue';
}

function lengkapPalette(tone) {
  if (tone === 'green') return { bg: LENGKAP_THEME.greenBg, fg: LENGKAP_THEME.greenFg };
  if (tone === 'blue') return { bg: LENGKAP_THEME.blueBg, fg: LENGKAP_THEME.blueFg };
  if (tone === 'gold') return { bg: LENGKAP_THEME.goldBg, fg: LENGKAP_THEME.goldFg };
  if (tone === 'gray') return { bg: LENGKAP_THEME.grayBg, fg: LENGKAP_THEME.grayFg };
  return { bg: LENGKAP_THEME.rowEmpty, fg: LENGKAP_THEME.muted };
}

function formatRingkasStage(label, dateRaw) {
  const cleanLabel = String(label || '').trim();
  if (!cleanLabel || cleanLabel === '-') return '-';
  const d = dateRaw ? formatDmyDash(dateRaw) : '';
  return d && d !== '-' ? `${cleanLabel}\n${d}` : cleanLabel;
}

function formatLengkapStage(label, dateRaw, noteRaw = '', { includeDashNote = false } = {}) {
  const cleanLabel = String(label || '').trim();
  if (!cleanLabel || cleanLabel === '-') return '-';
  const lines = [cleanLabel];
  const d = dateRaw ? formatDmyDash(dateRaw) : '';
  if (d && d !== '-') lines.push(d);
  const note = String(noteRaw || '').trim();
  if (note && note !== '-') {
    lines.push(note);
  } else if (includeDashNote && d && d !== '-') {
    lines.push('-');
  }
  return lines.join('\n');
}

function paintOverviewKpiAndTable(ws, {
  summaryRows,
  totals,
  totalInterviews,
  generatedAt,
  theme,
  headerBg,
  cardFill,
  altFill,
  totalHeight,
  totalPositionLabel,
  footerCols,
  footerLeftText
}) {
  ws.getRow(4).height = 8;
  ws.getRow(5).height = 18;
  ws.getRow(6).height = 21;
  ws.getRow(7).height = 21;

  const kpiCards = [
    { c1: 1, c2: 2, label: 'CV SCREENING', value: totals.cvScreeningCount, accent: theme.tealAccent || 'FF0D5C6B' },
    { c1: 3, c2: 4, label: 'INVITED CANDIDATES', value: totals.invitedCount, accent: theme.tealAccent || 'FF0D5C6B' },
    { c1: 5, c2: 6, label: 'HR TEST', value: totals.hrTestCount, accent: theme.tealAccent || 'FF0D5C6B' },
    { c1: 7, c2: 8, label: 'TOTAL INTERVIEWS', value: totalInterviews, accent: theme.gold },
    { c1: 9, c2: 10, label: 'ACCEPTED', value: totals.acceptedCount, accent: 'FF2F8A55' }
  ];
  for (const k of kpiCards) {
    ws.mergeCells(5, k.c1, 5, k.c2);
    ws.mergeCells(6, k.c1, 7, k.c2);
    applyRangeFillAndBorder(ws, 5, 7, k.c1, k.c2, cardFill, {
      top: { style: 'medium', color: { argb: k.accent } },
      bottom: { style: 'thin', color: { argb: theme.borderLight } },
      left: { style: 'thin', color: { argb: theme.borderLight } },
      right: { style: 'thin', color: { argb: theme.borderLight } }
    });
    const lblCell = ws.getCell(5, k.c1);
    lblCell.value = k.label;
    lblCell.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: theme.muted } };
    lblCell.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

    const valCell = ws.getCell(6, k.c1);
    valCell.value = k.value;
    valCell.numFmt = '#,##0';
    valCell.font = { name: FONT_NAME, size: 19, bold: true, color: { argb: theme.inkNavy || theme.ink } };
    valCell.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };
  }

  ws.getRow(8).height = 10;

  ws.getRow(9).height = 20;
  ws.mergeCells(9, 1, 9, 8);
  ws.mergeCells(9, 9, 9, 10);
  const secL = ws.getCell(9, 1);
  secL.value = 'PIPELINE CONCLUSION BY POSITION';
  secL.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: theme.inkNavy || theme.ink } };
  secL.alignment = { vertical: 'center', horizontal: 'left' };

  const secR = ws.getCell(9, 9);
  secR.value = `${summaryRows.length} Positions Tracked`;
  secR.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: theme.muted } };
  secR.alignment = { vertical: 'center', horizontal: 'right' };

  // Row 10 Header: 9 logical columns over A..J (B:C merged for POSITION)
  const hdrCols = [
    { c1: 1, c2: 1, label: 'NO.' },
    { c1: 2, c2: 3, label: 'POSITION' },
    { c1: 4, c2: 4, label: 'CV SCREENING' },
    { c1: 5, c2: 5, label: 'INVITED' },
    { c1: 6, c2: 6, label: 'HR TEST' },
    { c1: 7, c2: 7, label: 'HR INTERVIEW' },
    { c1: 8, c2: 8, label: 'USER INTERVIEW' },
    { c1: 9, c2: 9, label: 'FINAL INTERVIEW' },
    { c1: 10, c2: 10, label: 'ACCEPTED' }
  ];
  ws.getRow(10).height = 28;
  hdrCols.forEach(h => {
    if (h.c2 > h.c1) ws.mergeCells(10, h.c1, 10, h.c2);
    applyRangeFillAndBorder(ws, 10, 10, h.c1, h.c2, headerBg, {
      top: { style: 'thin', color: { argb: theme.borderMid } },
      bottom: { style: 'medium', color: { argb: theme.borderStrong } },
      left: { style: 'thin', color: { argb: theme.borderLight } },
      right: { style: 'thin', color: { argb: theme.borderLight } }
    });
    const cell = ws.getCell(10, h.c1);
    cell.value = h.label;
    cell.font = { name: FONT_NAME, size: 8, bold: true, color: { argb: theme.headerText || theme.ink } };
    cell.alignment = { vertical: 'center', horizontal: 'center', wrapText: true };
  });

  let rowIdx = 11;
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const bg = idx % 2 === 1 ? altFill : theme.white;
      ws.getRow(rowIdx).height = 21;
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
      hdrCols.forEach((h, ci) => {
        if (h.c2 > h.c1) ws.mergeCells(rowIdx, h.c1, rowIdx, h.c2);
        applyRangeFillAndBorder(ws, rowIdx, rowIdx, h.c1, h.c2, bg, {
          bottom: { style: 'thin', color: { argb: theme.borderLight } },
          left: { style: 'thin', color: { argb: theme.borderLight } },
          right: { style: 'thin', color: { argb: theme.borderLight } }
        });
        const cell = ws.getCell(rowIdx, h.c1);
        cell.value = vals[ci];
        if (ci === 1) {
          cell.font = { name: FONT_NAME, size: 8.5, color: { argb: theme.ink } };
          cell.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };
        } else if (ci === 8) {
          cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: 'FF2F8A55' } };
          cell.alignment = { vertical: 'center', horizontal: 'center' };
          cell.numFmt = '#,##0';
        } else {
          cell.font = { name: FONT_NAME, size: 8.5, color: { argb: theme.ink } };
          cell.alignment = { vertical: 'center', horizontal: 'center' };
          cell.numFmt = '#,##0';
        }
      });
      rowIdx++;
    });
  } else {
    ws.getRow(rowIdx).height = 24;
    ws.mergeCells(rowIdx, 1, rowIdx, 10);
    const cell = ws.getCell(rowIdx, 1);
    cell.value = 'No position pipeline summary data available.';
    cell.font = { name: FONT_NAME, size: 8.5, italic: true, color: { argb: theme.muted } };
    cell.alignment = { vertical: 'center', horizontal: 'center' };
    rowIdx++;
  }

  // Total Row
  ws.getRow(rowIdx).height = totalHeight;
  const totVals = [
    'TOTAL',
    totalPositionLabel,
    totals.cvScreeningCount,
    totals.invitedCount,
    totals.hrTestCount,
    totals.hrInterviewCount,
    totals.userInterviewCount,
    totals.finalInterviewCount,
    totals.acceptedCount
  ];
  hdrCols.forEach((h, ci) => {
    if (h.c2 > h.c1) ws.mergeCells(rowIdx, h.c1, rowIdx, h.c2);
    applyRangeFillAndBorder(ws, rowIdx, rowIdx, h.c1, h.c2, theme.navy, {
      top: { style: 'medium', color: { argb: theme.gold } }
    });
    const cell = ws.getCell(rowIdx, h.c1);
    cell.value = totVals[ci];
    cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: theme.white } };
    cell.alignment = {
      vertical: 'center',
      horizontal: ci === 1 ? 'left' : 'center',
      indent: ci === 1 ? 1 : 0
    };
    if (ci >= 2) cell.numFmt = '#,##0';
  });

  // Footer
  ws.getRow(rowIdx + 1).height = 8;
  const footRow = rowIdx + 2;
  ws.getRow(footRow).height = 16;
  ws.mergeCells(footRow, 1, footRow, footerCols.leftEnd);
  ws.mergeCells(footRow, footerCols.rightStart, footRow, 10);
  const fL = ws.getCell(footRow, 1);
  fL.value = footerLeftText;
  fL.font = { name: FONT_NAME, size: 7.5, color: { argb: theme.mutedFooter || theme.muted } };
  fL.alignment = { vertical: 'center', horizontal: 'left' };
  const fR = ws.getCell(footRow, footerCols.rightStart);
  fR.value = `Generated ${generatedAt}`;
  fR.font = { name: FONT_NAME, size: 7.5, color: { argb: theme.mutedFooter || theme.muted } };
  fR.alignment = { vertical: 'center', horizontal: 'right' };
}

function buildRingkasWorkbook(wb, { summaryRows, totals, totalInterviews, rows, periodText, filterQuery, generatedAt }) {
  const T = RINGKAS_THEME;
  const periodLine = filterQuery ? `${periodText}  ·  Filter: ${filterQuery}` : periodText;

  // Sheet 1: Summary
  const wsSum = wb.addWorksheet('Summary');
  setupLetterLandscape(wsSum, { printTitlesRow: '10:10' });
  wsSum.columns = [7, 18, 18, 13, 13, 13, 14, 14, 14, 12].map(width => ({ width }));

  wsSum.getRow(1).height = 22;
  wsSum.getRow(2).height = 30;
  wsSum.getRow(3).height = 4;
  applyRangeFillAndBorder(wsSum, 1, 2, 1, 10, T.navy, {
    bottom: { style: 'medium', color: { argb: T.gold } }
  });
  wsSum.mergeCells(1, 1, 1, 6);
  wsSum.mergeCells(1, 7, 1, 10);
  wsSum.mergeCells(2, 1, 2, 6);
  wsSum.mergeCells(2, 7, 2, 10);
  wsSum.mergeCells(3, 1, 3, 10);

  const sA1 = wsSum.getCell(1, 1);
  sA1.value = 'MITRA  |  HR&GA WORKSPACE · EXECUTIVE REPORT';
  sA1.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.goldSoft } };
  sA1.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const sG1 = wsSum.getCell(1, 7);
  sG1.value = 'CONCLUSION OVERVIEW';
  sG1.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.gold } };
  sG1.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const sA2 = wsSum.getCell(2, 1);
  sA2.value = 'Recruitment Conclusion & Pipeline Summary';
  sA2.font = { name: FONT_NAME, size: 16, bold: true, color: { argb: T.white } };
  sA2.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const sG2 = wsSum.getCell(2, 7);
  sG2.value = periodLine;
  sG2.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.white } };
  sG2.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  paintOverviewKpiAndTable(wsSum, {
    summaryRows,
    totals,
    totalInterviews,
    generatedAt,
    theme: T,
    headerBg: T.headerBg,
    cardFill: T.cardBg,
    altFill: T.rowAlt,
    totalHeight: 24,
    totalPositionLabel: 'All Positions',
    footerCols: { leftEnd: 5, rightStart: 6 },
    footerLeftText: 'PT. Mitra Binamandiri Makmur · HR&GA Workspace'
  });

  // Sheet 2: Tracking
  const wsDet = wb.addWorksheet('Tracking');
  setupLetterLandscape(wsDet, { printTitlesRow: '5:5', freezeY: 5 });
  const detWidths = [23, 20, 13, 15, 15, 21, 15, 15, 15, 15, 15, 17, 13, 13];
  wsDet.columns = detWidths.map(width => ({ width }));

  wsDet.getRow(1).height = 22;
  wsDet.getRow(2).height = 31;
  wsDet.getRow(3).height = 4;
  wsDet.getRow(4).height = 10;
  applyRangeFillAndBorder(wsDet, 1, 2, 1, 14, T.navy, {
    bottom: { style: 'medium', color: { argb: T.gold } }
  });
  wsDet.mergeCells(1, 1, 1, 10);
  wsDet.mergeCells(1, 11, 1, 14);
  wsDet.mergeCells(2, 1, 2, 10);
  wsDet.mergeCells(2, 11, 2, 14);
  wsDet.mergeCells(3, 1, 3, 14);

  const dA1 = wsDet.getCell(1, 1);
  dA1.value = 'MITRA  |  HR&GA WORKSPACE · TRACKING DETAIL';
  dA1.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.goldSoft } };
  dA1.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const dK1 = wsDet.getCell(1, 11);
  dK1.value = 'CANDIDATE REGISTER';
  dK1.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.gold } };
  dK1.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const dA2 = wsDet.getCell(2, 1);
  dA2.value = 'Detailed Candidate Recruitment Tracking';
  dA2.font = { name: FONT_NAME, size: 16, bold: true, color: { argb: T.white } };
  dA2.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const dK2 = wsDet.getCell(2, 11);
  dK2.value = `${periodLine}  ·  ${rows.length} Candidates`;
  dK2.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.white } };
  dK2.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const headers = [
    'NAME', 'POSITION', 'SOURCE', 'INVITE', 'FORM SUB.', 'HR TEST',
    'HR 1 INT', 'HR 2 INT', 'USER 1 INT', 'USER 2 INT', 'FINAL INT',
    'DECISION', 'DEC. DATE', 'JOIN DATE'
  ];
  const hdrRow = wsDet.getRow(5);
  hdrRow.height = 27;
  headers.forEach((h, i) => {
    const c = hdrRow.getCell(i + 1);
    c.value = h;
    c.font = { name: FONT_NAME, size: 7.5, bold: true, color: { argb: T.headerText } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: T.headerBg } };
    c.alignment = { vertical: 'center', horizontal: 'center', wrapText: true };
    c.border = {
      top: { style: 'thin', color: { argb: T.borderMid } },
      bottom: { style: 'medium', color: { argb: T.borderStrong } },
      left: { style: 'thin', color: { argb: T.borderLight } },
      right: { style: 'thin', color: { argb: T.borderLight } }
    };
  });

  let rIdx = 6;
  if (rows.length) {
    rows.forEach((r, idx) => {
      const row = wsDet.getRow(rIdx);
      row.height = 32;
      const bg = idx % 2 === 0 ? T.detailRowAlt : T.white;
      const hrTestLabel = r.hrTestLabel || (r.hrTestDone ? 'DISC Completed' : '');
      const vals = [
        r.name || '-',
        r.position || '-',
        r.inviteSource || '-',
        formatRingkasStage(r.inviteStatus || '-', r.inviteDate),
        formatRingkasStage(r.formSubmittedDate ? 'Submitted' : '-', r.formSubmittedDate),
        formatRingkasStage(hrTestLabel || '-', r.hrTestDate),
        formatRingkasStage(r.hr1?.decision || '-', r.hr1?.date),
        formatRingkasStage(r.hr2?.decision || '-', r.hr2?.date),
        formatRingkasStage(r.user1?.decision || '-', r.user1?.date),
        formatRingkasStage(r.user2?.decision || '-', r.user2?.date),
        formatRingkasStage(r.finalInt?.decision || '-', r.finalInt?.date),
        r.decision || '-',
        r.decisionDate ? formatDmyDash(r.decisionDate) : '-',
        r.joinDate ? formatDmyDash(r.joinDate) : '-'
      ];
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = String(val || '-').trim() || '-';
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = {
          bottom: { style: 'thin', color: { argb: T.borderLight } },
          left: { style: 'thin', color: { argb: T.borderLight } },
          right: { style: 'thin', color: { argb: T.borderLight } }
        };
        const isLeft = ci <= 2 || ci === 11;
        const isDateCol = ci >= 12;
        cell.font = {
          name: FONT_NAME,
          size: 7.5,
          bold: ci === 0,
          color: { argb: ci === 0 ? T.inkDark : (isDateCol ? T.detailMuted : T.ink) }
        };
        cell.alignment = {
          vertical: 'center',
          horizontal: isLeft ? 'left' : 'center',
          wrapText: true
        };
      });
      rIdx++;
    });
  } else {
    wsDet.mergeCells(rIdx, 1, rIdx, 14);
    const c = wsDet.getCell(rIdx, 1);
    c.value = 'No candidate tracking records match this view.';
    c.font = { name: FONT_NAME, size: 8.5, italic: true, color: { argb: T.muted } };
    c.alignment = { vertical: 'center', horizontal: 'center' };
    wsDet.getRow(rIdx).height = 28;
  }
}

function buildLengkapWorkbook(wb, { summaryRows, totals, totalInterviews, rows, periodText, filterQuery, generatedAt }) {
  const T = LENGKAP_THEME;
  const subLabel = filterQuery ? `Filter: ${filterQuery}` : 'PT. Mitra Binamandiri Makmur';

  // Sheet 1: Conclusion Overview
  const wsSum = wb.addWorksheet('Conclusion Overview');
  setupLetterLandscape(wsSum, { printTitlesRow: '10:10' });
  wsSum.columns = [6, 35, 8, 16, 14, 14, 15, 15, 16, 14].map(width => ({ width }));

  wsSum.getRow(1).height = 22;
  wsSum.getRow(2).height = 22;
  wsSum.getRow(3).height = 17;
  applyRangeFillAndBorder(wsSum, 1, 3, 1, 10, T.navy, {
    bottom: { style: 'medium', color: { argb: T.gold } }
  });
  wsSum.mergeCells(1, 1, 1, 2);
  wsSum.mergeCells(1, 3, 1, 7);
  wsSum.mergeCells(1, 8, 1, 10);
  wsSum.mergeCells(2, 1, 3, 7);
  wsSum.mergeCells(2, 8, 2, 10);
  wsSum.mergeCells(3, 8, 3, 10);

  const lA1 = wsSum.getCell(1, 1);
  lA1.value = 'MITRA';
  lA1.font = { name: FONT_NAME, size: 20, bold: true, color: { argb: T.white } };
  lA1.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const lC1 = wsSum.getCell(1, 3);
  lC1.value = 'HR&GA WORKSPACE  ·  EXECUTIVE REPORT';
  lC1.font = { name: FONT_NAME, size: 9, color: { argb: T.white } };
  lC1.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const lH1 = wsSum.getCell(1, 8);
  lH1.value = 'CONCLUSION OVERVIEW';
  lH1.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: T.gold } };
  lH1.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const lA2 = wsSum.getCell(2, 1);
  lA2.value = 'Recruitment Conclusion & Pipeline Summary';
  lA2.font = { name: FONT_NAME, size: 15, bold: true, color: { argb: T.white } };
  lA2.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const lH2 = wsSum.getCell(2, 8);
  lH2.value = periodText;
  lH2.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: T.white } };
  lH2.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const lH3 = wsSum.getCell(3, 8);
  lH3.value = subLabel;
  lH3.font = { name: FONT_NAME, size: 8, color: { argb: T.amberMeta } };
  lH3.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  paintOverviewKpiAndTable(wsSum, {
    summaryRows,
    totals,
    totalInterviews,
    generatedAt,
    theme: { ...T, tealAccent: 'FF0D5C6B' },
    headerBg: T.headerOverviewBg,
    cardFill: T.cardBg,
    altFill: T.cardBg,
    totalHeight: 22,
    totalPositionLabel: '',
    footerCols: { leftEnd: 6, rightStart: 7 },
    footerLeftText: 'PT. Mitra Binamandiri Makmur  ·  HR&GA Workspace'
  });

  // Sheet 2: Candidate Register
  const wsDet = wb.addWorksheet('Candidate Register');
  setupLetterLandscape(wsDet, { printTitlesRow: '6:6', freezeY: 6 });
  const detWidths = [18, 18, 13, 12, 12, 18, 10, 10, 10, 10, 10, 15, 11, 11];
  wsDet.columns = detWidths.map(width => ({ width }));

  wsDet.getRow(1).height = 23;
  wsDet.getRow(2).height = 21;
  wsDet.getRow(3).height = 16;
  wsDet.getRow(4).height = 10;
  wsDet.getRow(5).height = 6;
  applyRangeFillAndBorder(wsDet, 1, 3, 1, 14, T.navy, {
    bottom: { style: 'medium', color: { argb: T.gold } }
  });
  wsDet.mergeCells(1, 1, 1, 4);
  wsDet.mergeCells(1, 5, 1, 10);
  wsDet.mergeCells(1, 11, 1, 14);
  wsDet.mergeCells(2, 1, 3, 7);
  wsDet.mergeCells(2, 11, 2, 14);
  wsDet.mergeCells(3, 11, 3, 14);

  const cA1 = wsDet.getCell(1, 1);
  cA1.value = 'MITRA';
  cA1.font = { name: FONT_NAME, size: 18, bold: true, color: { argb: T.white } };
  cA1.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const cE1 = wsDet.getCell(1, 5);
  cE1.value = 'HR&GA WORKSPACE  ·  TRACKING DETAIL';
  cE1.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: T.white } };
  cE1.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const cK1 = wsDet.getCell(1, 11);
  cK1.value = 'CANDIDATE REGISTER';
  cK1.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: T.gold } };
  cK1.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const cA2 = wsDet.getCell(2, 1);
  cA2.value = 'Detailed Candidate Recruitment Tracking';
  cA2.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: T.white } };
  cA2.alignment = { vertical: 'center', horizontal: 'left', indent: 1 };

  const cK2 = wsDet.getCell(2, 11);
  cK2.value = periodText;
  cK2.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: T.white } };
  cK2.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const cK3 = wsDet.getCell(3, 11);
  cK3.value = `${rows.length} Candidates${filterQuery ? ` · ${filterQuery}` : ''}`;
  cK3.font = { name: FONT_NAME, size: 8, color: { argb: T.amberMeta } };
  cK3.alignment = { vertical: 'center', horizontal: 'right', indent: 1 };

  const headers = [
    'NAME', 'POSITION', 'SOURCE', 'INVITE', 'FORM SUB.', 'HR TEST',
    'HR 1 INT', 'HR 2 INT', 'USER 1 INT', 'USER 2 INT', 'FINAL INT',
    'DECISION', 'DEC. DATE', 'JOIN DATE'
  ];
  const hdrRow = wsDet.getRow(6);
  hdrRow.height = 28;
  headers.forEach((h, i) => {
    const c = hdrRow.getCell(i + 1);
    c.value = h;
    c.font = { name: FONT_NAME, size: 7, bold: true, color: { argb: T.ink } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: T.headerDetailBg } };
    c.alignment = { vertical: 'center', horizontal: 'center', wrapText: true };
    c.border = {
      top: { style: 'thin', color: { argb: T.borderMid } },
      bottom: { style: 'medium', color: { argb: T.borderStrong } },
      left: { style: 'thin', color: { argb: T.borderLight } },
      right: { style: 'thin', color: { argb: T.borderLight } }
    };
  });

  let rIdx = 7;
  if (rows.length) {
    rows.forEach((r, idx) => {
      const row = wsDet.getRow(rIdx);
      const plainBg = idx % 2 === 0 ? T.rowEmpty : T.white;
      const hrTestLabel = r.hrTestLabel || (r.hrTestDone ? 'DISC Completed' : '');
      const decLabel = r.decision || '-';
      const decReason = r.rejectionReason ? String(r.rejectionReason).trim() : '';

      const cells = [
        { val: r.name || '-', tone: 'plain', left: true, bold: true },
        { val: r.position || '-', tone: 'plain', left: true },
        { val: r.inviteSource || '-', tone: 'plain', center: true },
        {
          val: formatLengkapStage(r.inviteStatus || '-', r.inviteDate),
          tone: inferLengkapTone(r.inviteStatus || '-', { isInvite: true })
        },
        {
          val: formatLengkapStage(r.formSubmittedDate ? 'Submitted' : '-', r.formSubmittedDate),
          tone: inferLengkapTone(r.formSubmittedDate ? 'Submitted' : '-', { isFormSub: true })
        },
        {
          val: formatLengkapStage(hrTestLabel || '-', r.hrTestDate),
          tone: inferLengkapTone(hrTestLabel || '-', { isHrTest: true })
        },
        {
          val: formatLengkapStage(r.hr1?.decision || '-', r.hr1?.date, r.hr1?.notes, { includeDashNote: true }),
          tone: inferLengkapTone(r.hr1?.decision || '-')
        },
        {
          val: formatLengkapStage(r.hr2?.decision || '-', r.hr2?.date, r.hr2?.notes, { includeDashNote: true }),
          tone: inferLengkapTone(r.hr2?.decision || '-')
        },
        {
          val: formatLengkapStage(r.user1?.decision || '-', r.user1?.date, r.user1?.notes, { includeDashNote: true }),
          tone: inferLengkapTone(r.user1?.decision || '-')
        },
        {
          val: formatLengkapStage(r.user2?.decision || '-', r.user2?.date, r.user2?.notes, { includeDashNote: true }),
          tone: inferLengkapTone(r.user2?.decision || '-')
        },
        {
          val: formatLengkapStage(r.finalInt?.decision || '-', r.finalInt?.date, r.finalInt?.notes, { includeDashNote: true }),
          tone: inferLengkapTone(r.finalInt?.decision || '-')
        },
        {
          val: decReason && decLabel !== '-' ? `${decLabel}\n${decReason}` : decLabel,
          tone: inferLengkapTone(decLabel)
        },
        { val: r.decisionDate ? formatDmyDash(r.decisionDate) : '-', tone: 'empty' },
        { val: r.joinDate ? formatDmyDash(r.joinDate) : '-', tone: 'empty' }
      ];

      let maxLines = 1;
      cells.forEach((spec, ci) => {
        const cell = row.getCell(ci + 1);
        const text = String(spec.val || '-').trim() || '-';
        cell.value = text;
        maxLines = Math.max(maxLines, estimateLines(text, detWidths[ci]));
        if (spec.tone === 'plain') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: plainBg } };
          cell.font = { name: FONT_NAME, size: 6.5, bold: Boolean(spec.bold), color: { argb: T.ink } };
        } else {
          const pal = lengkapPalette(spec.tone);
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.tone === 'empty' ? plainBg : pal.bg } };
          cell.font = {
            name: FONT_NAME,
            size: 6.5,
            bold: spec.tone !== 'empty',
            color: { argb: pal.fg }
          };
        }
        cell.border = {
          top: { style: 'thin', color: { argb: T.borderLight } },
          bottom: { style: 'thin', color: { argb: T.borderLight } },
          left: { style: 'thin', color: { argb: T.borderLight } },
          right: { style: 'thin', color: { argb: T.borderLight } }
        };
        cell.alignment = {
          vertical: 'center',
          horizontal: spec.left ? 'left' : 'center',
          wrapText: true
        };
      });
      row.height = Math.max(24, Math.min(180, maxLines * 9.5 + 8));
      rIdx++;
    });
  } else {
    wsDet.mergeCells(rIdx, 1, rIdx, 14);
    const c = wsDet.getCell(rIdx, 1);
    c.value = 'No candidate tracking records match this view.';
    c.font = { name: FONT_NAME, size: 8.5, italic: true, color: { argb: T.muted } };
    c.alignment = { vertical: 'center', horizontal: 'center' };
    wsDet.getRow(rIdx).height = 28;
    rIdx++;
  }

  wsDet.getRow(rIdx).height = 8;
  const fRow = rIdx + 1;
  wsDet.getRow(fRow).height = 16;
  wsDet.mergeCells(fRow, 1, fRow, 10);
  wsDet.mergeCells(fRow, 11, fRow, 14);
  const fL = wsDet.getCell(fRow, 1);
  fL.value = 'PT. Mitra Binamandiri Makmur  ·  Confidential Recruitment Document';
  fL.font = { name: FONT_NAME, size: 7.5, color: { argb: T.muted } };
  fL.alignment = { vertical: 'center', horizontal: 'left' };
  const fR = wsDet.getCell(fRow, 11);
  fR.value = `Generated ${generatedAt}`;
  fR.font = { name: FONT_NAME, size: 7.5, color: { argb: T.muted } };
  fR.alignment = { vertical: 'center', horizontal: 'right' };
}

export async function buildTrackingWorkbookBuffer(
  { summary = { rows: [], totals: {} }, rows = [], filterQuery = '', dateRangeLabel = '', templateFormat = 'lengkap' } = {},
  _opts = {}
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
  const format = String(templateFormat || 'lengkap').trim().toLowerCase() === 'ringkas' ? 'ringkas' : 'lengkap';

  if (format === 'ringkas') {
    buildRingkasWorkbook(wb, { summaryRows, totals, totalInterviews, rows, periodText, filterQuery, generatedAt });
  } else {
    buildLengkapWorkbook(wb, { summaryRows, totals, totalInterviews, rows, periodText, filterQuery, generatedAt });
  }

  const rawBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(rawBuf);
}
