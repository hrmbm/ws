// Lossless OOXML ZIP Exporter for Tracking & Report (Ringkas.xlsx & Lengkap.xlsx)
// Reads master template workbooks directly, preserves xl/styles.xml, theme, column widths,
// freeze panes, conditional formatting, and hero headers pixel-by-pixel, and injects dynamic rows cleanly.

import fs from 'node:fs';
import path from 'node:path';
import { buildZipBuffer, parseZipEntries } from './pa-xlsx-exporter.mjs';

const LENGKAP_DET_WIDTHS = [18, 18, 13, 12, 12, 18, 10, 10, 10, 10, 10, 15, 11, 11];
const RINGKAS_DET_WIDTHS = [23, 20, 13, 15, 15, 21, 15, 15, 15, 15, 15, 17, 13, 13];

const templateCache = new Map();

function loadTemplateZipEntries(templateFileName, rootDir = process.cwd()) {
  const fullPath = path.resolve(rootDir, templateFileName);
  const stat = fs.statSync(fullPath);
  const cacheKey = `${fullPath}:${stat.mtimeMs}:${stat.size}`;
  let baseEntries = templateCache.get(cacheKey);
  if (!baseEntries) {
    const rawBuf = fs.readFileSync(fullPath);
    baseEntries = parseZipEntries(rawBuf);
    templateCache.clear();
    templateCache.set(cacheKey, baseEntries);
  }
  return baseEntries.map((e) => ({
    ...e,
    data: Buffer.from(e.data)
  }));
}

function escapeXmlText(val = '') {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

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

function styleForLengkapTone(tone) {
  if (tone === 'green') return 109;
  if (tone === 'blue') return 113;
  if (tone === 'gold') return 119;
  if (tone === 'gray') return 127;
  return 116;
}

function xmlCellStr(ref, styleId, text = '', { selfCloseIfEmpty = true } = {}) {
  const clean = text == null ? '' : String(text);
  if (!clean && selfCloseIfEmpty) {
    return `<x:c r="${ref}" s="${styleId}" t="str" />`;
  }
  return `<x:c r="${ref}" s="${styleId}" t="str"><x:v>${escapeXmlText(clean)}</x:v></x:c>`;
}

function xmlCellBlankStyle(ref, styleId) {
  return `<x:c r="${ref}" s="${styleId}" />`;
}

function xmlCellNum(ref, styleId, num = 0) {
  const n = Number(num);
  return `<x:c r="${ref}" s="${styleId}" t="n"><x:v>${Number.isFinite(n) ? n : 0}</x:v></x:c>`;
}

function extractRowsMap(sheetXml) {
  const map = new Map();
  const sheetDataMatch = sheetXml.match(/<x:sheetData>([\s\S]*?)<\/x:sheetData>/);
  const body = sheetDataMatch ? sheetDataMatch[1] : '';
  const rowRe = /<x:row\b(?:[^>"'/]|"[^"]*"|'[^']*'|\/(?!>))*\/>|<x:row\b(?:[^>"'/]|"[^"]*"|'[^']*'|\/(?!>))*>[\s\S]*?<\/x:row>/g;
  for (const m of body.matchAll(rowRe)) {
    const rMatch = m[0].match(/^<x:row\b[^>]*?\br="(\d+)"/);
    if (!rMatch) continue;
    map.set(Number(rMatch[1]), m[0]);
  }
  return map;
}

function patchCellInRowXml(rowXml, cellRef, newCellXml) {
  const attrSafe = `(?:[^>"'/]|"[^"]*"|'[^']*'|\\/(?!>))`;
  const fullOrSelfRe = new RegExp(`<x:c\\b${attrSafe}*\\br="${cellRef}"${attrSafe}*(?:\\/>|>[\\s\\S]*?<\\/x:c>)`);
  if (fullOrSelfRe.test(rowXml)) {
    return rowXml.replace(fullOrSelfRe, () => newCellXml);
  }
  return rowXml.replace('</x:row>', () => `${newCellXml}</x:row>`);
}

function getCellStyleIdFromRow(rowXml, cellRef, fallback = 0) {
  const m = rowXml.match(new RegExp(`<x:c\\b[^>]*\\br="${cellRef}"[^>]*\\bs="(\\d+)"`));
  return m ? Number(m[1]) : fallback;
}

function replaceSheetDataAndMerges(sheetXml, newSheetDataInnerXml, newMergesList, conditionalEndRow = null) {
  let out = sheetXml.replace(
    /<x:sheetData>[\s\S]*?<\/x:sheetData>/,
    () => `<x:sheetData>${newSheetDataInnerXml}</x:sheetData>`
  );
  if (Array.isArray(newMergesList)) {
    const mergesXml = newMergesList.length
      ? `<x:mergeCells>${newMergesList.map((ref) => `<x:mergeCell ref="${ref}" />`).join('')}</x:mergeCells>`
      : '';
    if (/<x:mergeCells>[\s\S]*?<\/x:mergeCells>/.test(out)) {
      out = out.replace(/<x:mergeCells>[\s\S]*?<\/x:mergeCells>/, () => mergesXml);
    } else if (mergesXml) {
      out = out.replace('</x:sheetData>', () => `</x:sheetData>${mergesXml}`);
    }
  }
  if (conditionalEndRow != null) {
    const safeEnd = Math.max(6, Number(conditionalEndRow) || 6);
    out = out.replace(/(<x:conditionalFormatting\b[^>]*sqref="([A-Z]+)\d+:\2)\d+(")/g, `$1${safeEnd}$3`);
  }
  return out;
}

function populateRingkasSheet1(sheetXml, { summaryRows, totals, totalInterviews, periodLine, generatedAt }) {
  const rowMap = extractRowsMap(sheetXml);
  const headerRows = [];
  for (let r = 1; r <= 10; r++) {
    let rowXml = rowMap.get(r) || `<x:row r="${r}" />`;
    if (r === 2) {
      const sG2 = getCellStyleIdFromRow(rowXml, 'G2', 21);
      rowXml = patchCellInRowXml(rowXml, 'G2', xmlCellStr('G2', sG2, periodLine));
    } else if (r === 6) {
      const kpiRefs = [
        ['A6', totals.cvScreeningCount],
        ['C6', totals.invitedCount],
        ['E6', totals.hrTestCount],
        ['G6', totalInterviews],
        ['I6', totals.acceptedCount]
      ];
      for (const [ref, val] of kpiRefs) {
        rowXml = patchCellInRowXml(rowXml, ref, xmlCellNum(ref, getCellStyleIdFromRow(rowXml, ref, 56), val));
      }
    } else if (r === 9) {
      const sI9 = getCellStyleIdFromRow(rowXml, 'I9', 70);
      rowXml = patchCellInRowXml(rowXml, 'I9', xmlCellStr('I9', sI9, `${summaryRows.length} Positions Tracked`));
    }
    headerRows.push(rowXml);
  }

  const bodyRows = [];
  const rowMerges = [];
  let rowIdx = 11;
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const odd = idx % 2 === 0;
      const numStyle = odd ? 90 : 84;
      const posStyle = odd ? 91 : 86;
      const cells = [
        xmlCellNum(`A${rowIdx}`, numStyle, r.no ?? idx + 1),
        xmlCellStr(`B${rowIdx}`, posStyle, r.position || 'Unspecified'),
        xmlCellStr(`C${rowIdx}`, posStyle, ''),
        xmlCellNum(`D${rowIdx}`, numStyle, r.cvScreeningCount || 0),
        xmlCellNum(`E${rowIdx}`, numStyle, r.invitedCount || 0),
        xmlCellNum(`F${rowIdx}`, numStyle, r.hrTestCount || 0),
        xmlCellNum(`G${rowIdx}`, numStyle, r.hrInterviewCount || 0),
        xmlCellNum(`H${rowIdx}`, numStyle, r.userInterviewCount || 0),
        xmlCellNum(`I${rowIdx}`, numStyle, r.finalInterviewCount || 0),
        xmlCellNum(`J${rowIdx}`, numStyle, r.acceptedCount || 0)
      ];
      bodyRows.push(`<x:row r="${rowIdx}" ht="21" customHeight="1">${cells.join('')}</x:row>`);
      rowMerges.push(`B${rowIdx}:C${rowIdx}`);
      rowIdx++;
    });
  } else {
    const emptyCells = [
      xmlCellStr(`A${rowIdx}`, 91, 'No position pipeline summary data available.'),
      ...['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((col) => xmlCellBlankStyle(`${col}${rowIdx}`, 91))
    ];
    bodyRows.push(`<x:row r="${rowIdx}" ht="24" customHeight="1">${emptyCells.join('')}</x:row>`);
    rowMerges.push(`A${rowIdx}:J${rowIdx}`);
    rowIdx++;
  }

  const totRow = rowIdx;
  const totCells = [
    xmlCellStr(`A${totRow}`, 108, 'TOTAL'),
    xmlCellStr(`B${totRow}`, 110, 'All Positions'),
    xmlCellStr(`C${totRow}`, 110, ''),
    xmlCellNum(`D${totRow}`, 102, totals.cvScreeningCount),
    xmlCellNum(`E${totRow}`, 102, totals.invitedCount),
    xmlCellNum(`F${totRow}`, 102, totals.hrTestCount),
    xmlCellNum(`G${totRow}`, 102, totals.hrInterviewCount),
    xmlCellNum(`H${totRow}`, 102, totals.userInterviewCount),
    xmlCellNum(`I${totRow}`, 102, totals.finalInterviewCount),
    xmlCellNum(`J${totRow}`, 103, totals.acceptedCount)
  ];
  bodyRows.push(`<x:row r="${totRow}" ht="24" customHeight="1">${totCells.join('')}</x:row>`);
  rowMerges.push(`B${totRow}:C${totRow}`);

  const spacerRow = totRow + 1;
  const spacerCells = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((col) => xmlCellBlankStyle(`${col}${spacerRow}`, 4));
  bodyRows.push(`<x:row r="${spacerRow}" ht="8" customHeight="1">${spacerCells.join('')}</x:row>`);

  const footRow = totRow + 2;
  const footCells = [
    xmlCellStr(`A${footRow}`, 114, 'PT. Mitra Binamandiri Makmur · HR&GA Workspace'),
    xmlCellBlankStyle(`B${footRow}`, 114),
    xmlCellBlankStyle(`C${footRow}`, 114),
    xmlCellBlankStyle(`D${footRow}`, 114),
    xmlCellBlankStyle(`E${footRow}`, 114),
    xmlCellStr(`F${footRow}`, 116, `Generated ${generatedAt}`),
    xmlCellBlankStyle(`G${footRow}`, 116),
    xmlCellBlankStyle(`H${footRow}`, 116),
    xmlCellBlankStyle(`I${footRow}`, 116),
    xmlCellBlankStyle(`J${footRow}`, 116)
  ];
  bodyRows.push(`<x:row r="${footRow}" ht="16" customHeight="1">${footCells.join('')}</x:row>`);
  rowMerges.push(`A${footRow}:E${footRow}`, `F${footRow}:J${footRow}`);

  const fixedMerges = [
    'A1:F1', 'G1:J1', 'A2:F2', 'G2:J2', 'A3:J3',
    'A5:B5', 'A6:B7', 'C5:D5', 'C6:D7', 'E5:F5', 'E6:F7', 'G5:H5', 'G6:H7', 'I5:J5', 'I6:J7',
    'A9:H9', 'I9:J9', 'B10:C10'
  ];

  return replaceSheetDataAndMerges(sheetXml, [...headerRows, ...bodyRows].join(''), [...fixedMerges, ...rowMerges]);
}

function populateRingkasSheet2(sheetXml, { rows, periodLine }) {
  const rowMap = extractRowsMap(sheetXml);
  const headerRows = [];
  for (let r = 1; r <= 5; r++) {
    let rowXml = rowMap.get(r) || `<x:row r="${r}" />`;
    if (r === 2) {
      const sK2 = getCellStyleIdFromRow(rowXml, 'K2', 127);
      rowXml = patchCellInRowXml(rowXml, 'K2', xmlCellStr('K2', sK2, `${periodLine}  ·  ${rows.length} Candidates`));
    }
    headerRows.push(rowXml);
  }

  const colLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];
  const colStyles = [150, 146, 146, 148, 148, 148, 148, 148, 148, 148, 148, 146, 152, 152];
  const bodyRows = [];
  const fixedMerges = ['A1:J1', 'K1:N1', 'A2:J2', 'K2:N2', 'A3:N3'];
  const extraMerges = [];

  if (rows.length) {
    rows.forEach((r, idx) => {
      const rNum = 6 + idx;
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
      let maxLines = 1;
      const cellsXml = vals.map((rawVal, ci) => {
        const text = String(rawVal || '-').trim() || '-';
        maxLines = Math.max(maxLines, estimateLines(text, RINGKAS_DET_WIDTHS[ci]));
        return xmlCellStr(`${colLetters[ci]}${rNum}`, colStyles[ci], text, { selfCloseIfEmpty: false });
      });
      const ht = maxLines <= 2 ? 32 : Math.min(120, maxLines * 11.5 + 9);
      bodyRows.push(`<x:row r="${rNum}" ht="${ht}" customHeight="1">${cellsXml.join('')}</x:row>`);
    });
  } else {
    const emptyCells = [
      xmlCellStr('A6', 146, 'No candidate tracking records match this view.'),
      ...colLetters.slice(1).map((col) => xmlCellBlankStyle(`${col}6`, 146))
    ];
    bodyRows.push(`<x:row r="6" ht="28" customHeight="1">${emptyCells.join('')}</x:row>`);
    extraMerges.push('A6:N6');
  }

  return replaceSheetDataAndMerges(
    sheetXml,
    [...headerRows, ...bodyRows].join(''),
    [...fixedMerges, ...extraMerges],
    Math.max(6, 5 + rows.length)
  );
}

function populateLengkapSheet1(sheetXml, { summaryRows, totals, totalInterviews, periodText, filterQuery, generatedAt }) {
  const rowMap = extractRowsMap(sheetXml);
  const subLabel = filterQuery ? `Filter: ${filterQuery}` : 'PT. Mitra Binamandiri Makmur';
  const headerRows = [];
  for (let r = 1; r <= 10; r++) {
    let rowXml = rowMap.get(r) || `<x:row r="${r}" />`;
    if (r === 2) {
      const sH2 = getCellStyleIdFromRow(rowXml, 'H2', 12);
      rowXml = patchCellInRowXml(rowXml, 'H2', xmlCellStr('H2', sH2, periodText));
    } else if (r === 3) {
      const sH3 = getCellStyleIdFromRow(rowXml, 'H3', 17);
      rowXml = patchCellInRowXml(rowXml, 'H3', xmlCellStr('H3', sH3, subLabel));
    } else if (r === 6) {
      const kpiRefs = [
        ['A6', String(totals.cvScreeningCount)],
        ['C6', String(totals.invitedCount)],
        ['E6', String(totals.hrTestCount)],
        ['G6', String(totalInterviews)],
        ['I6', String(totals.acceptedCount)]
      ];
      for (const [ref, val] of kpiRefs) {
        rowXml = patchCellInRowXml(rowXml, ref, xmlCellStr(ref, getCellStyleIdFromRow(rowXml, ref, 26), val, { selfCloseIfEmpty: false }));
      }
    } else if (r === 9) {
      const sI9 = getCellStyleIdFromRow(rowXml, 'I9', 34);
      rowXml = patchCellInRowXml(rowXml, 'I9', xmlCellStr('I9', sI9, `${summaryRows.length} Positions Tracked`));
    }
    headerRows.push(rowXml);
  }

  const bodyRows = [];
  const rowMerges = [];
  let rowIdx = 11;
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const cells = [
        xmlCellStr(`A${rowIdx}`, 56, String(r.no ?? idx + 1), { selfCloseIfEmpty: false }),
        xmlCellStr(`B${rowIdx}`, 52, r.position || 'Unspecified'),
        xmlCellBlankStyle(`C${rowIdx}`, 52),
        xmlCellNum(`D${rowIdx}`, 56, r.cvScreeningCount || 0),
        xmlCellNum(`E${rowIdx}`, 56, r.invitedCount || 0),
        xmlCellNum(`F${rowIdx}`, 56, r.hrTestCount || 0),
        xmlCellNum(`G${rowIdx}`, 56, r.hrInterviewCount || 0),
        xmlCellNum(`H${rowIdx}`, 56, r.userInterviewCount || 0),
        xmlCellNum(`I${rowIdx}`, 56, r.finalInterviewCount || 0),
        xmlCellNum(`J${rowIdx}`, 58, r.acceptedCount || 0)
      ];
      bodyRows.push(`<x:row r="${rowIdx}" ht="21" customHeight="1">${cells.join('')}</x:row>`);
      rowMerges.push(`B${rowIdx}:C${rowIdx}`);
      rowIdx++;
    });
  } else {
    const emptyCells = [
      xmlCellStr(`A${rowIdx}`, 52, 'No position pipeline summary data available.'),
      ...['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((col) => xmlCellBlankStyle(`${col}${rowIdx}`, 52))
    ];
    bodyRows.push(`<x:row r="${rowIdx}" ht="24" customHeight="1">${emptyCells.join('')}</x:row>`);
    rowMerges.push(`A${rowIdx}:J${rowIdx}`);
    rowIdx++;
  }

  const totRow = rowIdx;
  const totCells = [
    xmlCellStr(`A${totRow}`, 63, ''),
    xmlCellStr(`B${totRow}`, 68, 'TOTAL'),
    xmlCellBlankStyle(`C${totRow}`, 68),
    xmlCellNum(`D${totRow}`, 63, totals.cvScreeningCount),
    xmlCellNum(`E${totRow}`, 63, totals.invitedCount),
    xmlCellNum(`F${totRow}`, 63, totals.hrTestCount),
    xmlCellNum(`G${totRow}`, 63, totals.hrInterviewCount),
    xmlCellNum(`H${totRow}`, 63, totals.userInterviewCount),
    xmlCellNum(`I${totRow}`, 63, totals.finalInterviewCount),
    xmlCellNum(`J${totRow}`, 63, totals.acceptedCount)
  ];
  bodyRows.push(`<x:row r="${totRow}" ht="22" customHeight="1">${totCells.join('')}</x:row>`);
  rowMerges.push(`B${totRow}:C${totRow}`);

  const spacerRow = totRow + 1;
  bodyRows.push(`<x:row r="${spacerRow}" ht="10" customHeight="1" />`);

  const footRow = totRow + 2;
  const footCells = [
    xmlCellStr(`A${footRow}`, 71, 'PT. Mitra Binamandiri Makmur  ·  HR&GA Workspace'),
    xmlCellBlankStyle(`B${footRow}`, 71),
    xmlCellBlankStyle(`C${footRow}`, 71),
    xmlCellBlankStyle(`D${footRow}`, 71),
    xmlCellBlankStyle(`E${footRow}`, 71),
    xmlCellBlankStyle(`F${footRow}`, 71),
    xmlCellStr(`G${footRow}`, 74, `Generated ${generatedAt}`),
    xmlCellBlankStyle(`H${footRow}`, 74),
    xmlCellBlankStyle(`I${footRow}`, 74),
    xmlCellBlankStyle(`J${footRow}`, 74)
  ];
  bodyRows.push(`<x:row r="${footRow}" ht="15" customHeight="1">${footCells.join('')}</x:row>`);
  rowMerges.push(`A${footRow}:F${footRow}`, `G${footRow}:J${footRow}`);

  const fixedMerges = [
    'A1:B1', 'C1:G1', 'H1:J1', 'A2:G3', 'H2:J2', 'H3:J3',
    'A5:B5', 'A6:B7', 'C5:D5', 'C6:D7', 'E5:F5', 'E6:F7', 'G5:H5', 'G6:H7', 'I5:J5', 'I6:J7',
    'A9:H9', 'I9:J9', 'B10:C10'
  ];

  return replaceSheetDataAndMerges(sheetXml, [...headerRows, ...bodyRows].join(''), [...fixedMerges, ...rowMerges]);
}

function resolveLengkapDetailStyle(val, tone, colIdx) {
  const clean = String(val || '-').trim() || '-';
  if (colIdx <= 2) return 104;
  if (colIdx >= 12) return 116;
  if (clean === '-') return colIdx <= 4 ? 106 : 116;
  if (colIdx >= 6 && colIdx <= 10) {
    const lineCount = clean.split('\n').length;
    if (clean.length > 90 || lineCount >= 6) return 131;
    if (clean.length > 42 || lineCount >= 4) return 130;
  }
  return styleForLengkapTone(tone);
}

function populateLengkapSheet2(sheetXml, { rows, periodText, filterQuery }) {
  const rowMap = extractRowsMap(sheetXml);
  const headerRows = [];
  for (let r = 1; r <= 6; r++) {
    let rowXml = rowMap.get(r) || `<x:row r="${r}" />`;
    if (r === 2) {
      const sK2 = getCellStyleIdFromRow(rowXml, 'K2', 12);
      rowXml = patchCellInRowXml(rowXml, 'K2', xmlCellStr('K2', sK2, periodText));
    } else if (r === 3) {
      const sK3 = getCellStyleIdFromRow(rowXml, 'K3', 79);
      const countText = `${rows.length} Candidates${filterQuery ? ` · ${filterQuery}` : ''}`;
      rowXml = patchCellInRowXml(rowXml, 'K3', xmlCellStr('K3', sK3, countText));
    }
    headerRows.push(rowXml);
  }

  const colLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];
  const fixedMerges = ['A1:D1', 'E1:J1', 'K1:N1', 'A2:G3', 'K2:N2', 'K3:N3'];
  const extraMerges = [];
  const bodyRows = [];

  if (rows.length) {
    rows.forEach((r, idx) => {
      const rNum = 7 + idx;
      const hrTestLabel = r.hrTestLabel || (r.hrTestDone ? 'DISC Completed' : '');
      const decLabel = r.decision || '-';
      const decReason = r.rejectionReason ? String(r.rejectionReason).trim() : '';

      const specs = [
        { val: r.name || '-', tone: 'plain' },
        { val: r.position || '-', tone: 'plain' },
        { val: r.inviteSource || '-', tone: 'plain' },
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
      const cellsXml = specs.map((spec, ci) => {
        const text = String(spec.val || '-').trim() || '-';
        maxLines = Math.max(maxLines, estimateLines(text, LENGKAP_DET_WIDTHS[ci]));
        const styleId = resolveLengkapDetailStyle(text, spec.tone, ci);
        return xmlCellStr(`${colLetters[ci]}${rNum}`, styleId, text, { selfCloseIfEmpty: false });
      });
      const ht = maxLines <= 2 ? 24 : Math.min(180, Math.round((maxLines * 9.5 + 8) * 10) / 10);
      bodyRows.push(`<x:row r="${rNum}" ht="${ht}" customHeight="1">${cellsXml.join('')}</x:row>`);
    });
  } else {
    const emptyCells = [
      xmlCellStr('A7', 116, 'No candidate tracking records match this view.'),
      ...colLetters.slice(1).map((col) => xmlCellBlankStyle(`${col}7`, 116))
    ];
    bodyRows.push(`<x:row r="7" ht="28" customHeight="1">${emptyCells.join('')}</x:row>`);
    extraMerges.push('A7:N7');
  }

  return replaceSheetDataAndMerges(sheetXml, [...headerRows, ...bodyRows].join(''), [...fixedMerges, ...extraMerges]);
}

export async function buildTrackingWorkbookBuffer(
  { summary = { rows: [], totals: {} }, rows = [], filterQuery = '', dateRangeLabel = '', templateFormat = 'lengkap' } = {},
  { rootDir = process.cwd() } = {}
) {
  const generatedAt = formatDmyDash(new Date());
  const periodText = dateRangeLabel ? `Period: ${dateRangeLabel}` : 'Period: All Periode';
  const periodLine = filterQuery ? `${periodText}  ·  Filter: ${filterQuery}` : periodText;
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
  const templateFileName = format === 'ringkas' ? 'Ringkas.xlsx' : 'Lengkap.xlsx';

  const entries = loadTemplateZipEntries(templateFileName, rootDir);
  const s1Entry = entries.find((e) => e.name === 'xl/worksheets/sheet1.xml');
  const s2Entry = entries.find((e) => e.name === 'xl/worksheets/sheet2.xml');
  if (!s1Entry || !s2Entry) {
    throw new Error(`Template ${templateFileName} tidak lengkap (sheet1/sheet2 tidak ditemukan).`);
  }

  const s1Xml = s1Entry.data.toString('utf8');
  const s2Xml = s2Entry.data.toString('utf8');

  if (format === 'ringkas') {
    s1Entry.data = Buffer.from(
      populateRingkasSheet1(s1Xml, { summaryRows, totals, totalInterviews, periodLine, generatedAt }),
      'utf8'
    );
    s2Entry.data = Buffer.from(
      populateRingkasSheet2(s2Xml, { rows, periodLine }),
      'utf8'
    );
  } else {
    s1Entry.data = Buffer.from(
      populateLengkapSheet1(s1Xml, { summaryRows, totals, totalInterviews, periodText, filterQuery, generatedAt }),
      'utf8'
    );
    s2Entry.data = Buffer.from(
      populateLengkapSheet2(s2Xml, { rows, periodText, filterQuery }),
      'utf8'
    );
  }

  return buildZipBuffer(entries);
}
