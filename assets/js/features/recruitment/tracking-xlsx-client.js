// Browser-native Lossless Tracking & Reports XLSX Exporter (Ringkas.xlsx & Lengkap.xlsx)
// Mirrors Performance Appraisal (pa-xlsx-client.js):
// Reads ./Ringkas.xlsx or ./Lengkap.xlsx via fetch (cache: 'no-store'),
// preserves xl/styles.xml, theme, column widths, freeze panes, conditional formatting & headers pixel-for-pixel,
// resolves cell styles dynamically from template rows + xl/styles.xml, and packages a valid OOXML ZIP in browser.

import { parseZipBytes, buildZipBytes } from '../pa/pa-xlsx-client.js?v=20261124-hrga-workspace-22';

export const RINGKAS_TEMPLATE_URL = new URL('../../../../templates/xlsx/Ringkas.xlsx', import.meta.url).href;
export const LENGKAP_TEMPLATE_URL = new URL('../../../../templates/xlsx/Lengkap.xlsx', import.meta.url).href;

const LENGKAP_DET_WIDTHS = [18, 18, 13, 12, 12, 18, 10, 10, 10, 10, 10, 15, 11, 11];
const RINGKAS_DET_WIDTHS = [23, 20, 13, 15, 15, 21, 15, 15, 15, 15, 15, 17, 13, 13];
const COL_LETTERS_11 = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
const COL_LETTERS_14 = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

function escapeXmlText(val = '') {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeXmlEntities(str = '') {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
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
  const maxChars = Math.max(7, Math.floor((Number(colWidth) || 14) * 1.05));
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

function xmlAttr(tagText = '', attrName = '') {
  const m = String(tagText || '').match(new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, 'i'));
  return m ? m[1] : '';
}

function detectSheetNs(sheetXml = '') {
  return /<x:(?:sheetData|worksheet)\b/.test(sheetXml) ? 'x:' : '';
}

function parseSharedStrings(entryMap) {
  const ssEntry = entryMap.get('xl/sharedStrings.xml');
  if (!ssEntry) return [];
  const xml = textDecoder.decode(ssEntry.data);
  const items = [];
  for (const m of xml.matchAll(/<(?:x:)?si\b[^>]*>([\s\S]*?)<\/(?:x:)?si>/g)) {
    const parts = [];
    for (const tm of m[1].matchAll(/<(?:x:)?t\b[^>]*>([\s\S]*?)<\/(?:x:)?t>/g)) {
      parts.push(decodeXmlEntities(tm[1]));
    }
    items.push(parts.join(''));
  }
  return items;
}

function parseWorkbookSheets(entryMap) {
  const fallback = ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'];
  const wbEntry = entryMap.get('xl/workbook.xml');
  const relsEntry = entryMap.get('xl/_rels/workbook.xml.rels');
  if (!wbEntry || !relsEntry) return fallback;

  const relsXml = textDecoder.decode(relsEntry.data);
  const relMap = new Map();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = m[0];
    const id = xmlAttr(tag, 'Id');
    let target = xmlAttr(tag, 'Target').trim().replace(/\\/g, '/');
    const type = xmlAttr(tag, 'Type');
    if (!id || !target || (type && !type.endsWith('/worksheet'))) continue;
    if (target.startsWith('/')) target = target.slice(1);
    if (!target.startsWith('xl/')) target = `xl/${target}`;
    relMap.set(id, target);
  }

  const wbXml = textDecoder.decode(wbEntry.data);
  const resolved = [];
  for (const m of wbXml.matchAll(/<(?:x:)?sheet\b[^>]*>/g)) {
    const tag = m[0];
    const rId = xmlAttr(tag, 'r:id') || xmlAttr(tag, 'id');
    const target = relMap.get(rId);
    if (target && entryMap.has(target)) resolved.push(target);
  }
  return resolved.length >= 2 ? resolved : fallback;
}

function extractRowsMap(sheetXml) {
  const map = new Map();
  const sheetDataMatch = sheetXml.match(/<(?:x:)?sheetData>([\s\S]*?)<\/(?:x:)?sheetData>/);
  const body = sheetDataMatch ? sheetDataMatch[1] : '';
  const rowRe = /<(?:x:)?row\b(?:[^>"'/]|"[^"]*"|'[^']*'|\/(?!>))*\/>|<(?:x:)?row\b(?:[^>"'/]|"[^"]*"|'[^']*'|\/(?!>))*>[\s\S]*?<\/(?:x:)?row>/g;
  for (const m of body.matchAll(rowRe)) {
    const rMatch = m[0].match(/^<(?:x:)?row\b[^>]*?\br="(\d+)"/);
    if (!rMatch) continue;
    map.set(Number(rMatch[1]), m[0]);
  }
  return map;
}

function parseCellsFromRowXml(rowXml = '', sharedStrings = []) {
  const map = new Map();
  const cellRe = /<(?:x:)?c\b([^/>]*)(?:\/>|>([\s\S]*?)<\/(?:x:)?c>)/g;
  for (const m of rowXml.matchAll(cellRe)) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const ref = xmlAttr(attrs, 'r').toUpperCase();
    if (!ref) continue;
    const colMatch = ref.match(/^([A-Z]+)/);
    const col = colMatch ? colMatch[1] : '';
    const sRaw = xmlAttr(attrs, 's');
    const tAttr = xmlAttr(attrs, 't');
    let text = '';
    if (tAttr === 'inlineStr') {
      text = [...inner.matchAll(/<(?:x:)?t\b[^>]*>([\s\S]*?)<\/(?:x:)?t>/g)]
        .map(tm => decodeXmlEntities(tm[1]))
        .join('');
    } else {
      const vMatch = inner.match(/<(?:x:)?v\b[^>]*>([\s\S]*?)<\/(?:x:)?v>/);
      if (vMatch) {
        if (tAttr === 's') {
          const idx = Number(vMatch[1]);
          text = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
        } else {
          text = decodeXmlEntities(vMatch[1]);
        }
      }
    }
    const info = {
      ref,
      col,
      s: sRaw !== '' ? Number(sRaw) : null,
      text
    };
    map.set(ref, info);
    if (col) map.set(col, info);
  }
  return map;
}

function getCellStyleIdFromRow(rowXml, cellRef, fallback = 0) {
  const m = String(rowXml || '').match(new RegExp(`<(?:x:)?c\\b[^>]*\\br="${cellRef}"[^>]*\\bs="(\\d+)"`));
  return m ? Number(m[1]) : fallback;
}

function getRowHeightFromXml(rowXml = '', fallback = 21) {
  const m = String(rowXml || '').match(/\bht="([\d.]+)"/);
  return m ? Number(m[1]) : fallback;
}

function patchCellInRowXml(rowXml, cellRef, newCellXml, ns = 'x:') {
  const attrSafe = `(?:[^>"'/]|"[^"]*"|'[^']*'|\\/(?!>))`;
  const fullOrSelfRe = new RegExp(`<(?:x:)?c\\b${attrSafe}*\\br="${cellRef}"${attrSafe}*(?:\\/>|>[\\s\\S]*?<\\/(?:x:)?c>)`);
  if (fullOrSelfRe.test(rowXml)) {
    return rowXml.replace(fullOrSelfRe, () => newCellXml);
  }
  return rowXml.replace(`</${ns}row>`, () => `${newCellXml}</${ns}row>`);
}

function xmlCellStr(ns, ref, styleId, text = '', { selfCloseIfEmpty = true } = {}) {
  const clean = text == null ? '' : String(text);
  const sAttr = styleId !== null && styleId !== undefined && styleId !== '' ? ` s="${styleId}"` : '';
  if (!clean && selfCloseIfEmpty) {
    return `<${ns}c r="${ref}"${sAttr}/>`;
  }
  return `<${ns}c r="${ref}"${sAttr} t="inlineStr"><${ns}is><${ns}t xml:space="preserve">${escapeXmlText(clean)}</${ns}t></${ns}is></${ns}c>`;
}

function xmlCellBlankStyle(ns, ref, styleId) {
  const sAttr = styleId !== null && styleId !== undefined && styleId !== '' ? ` s="${styleId}"` : '';
  return `<${ns}c r="${ref}"${sAttr}/>`;
}

function xmlCellNum(ns, ref, styleId, num = 0) {
  const n = Number(num);
  const sAttr = styleId !== null && styleId !== undefined && styleId !== '' ? ` s="${styleId}"` : '';
  return `<${ns}c r="${ref}"${sAttr}><${ns}v>${Number.isFinite(n) ? n : 0}</${ns}v></${ns}c>`;
}

function extractColWidths(sheetXml, defaults) {
  const widths = [...defaults];
  const colsMatch = sheetXml.match(/<(?:x:)?cols>([\s\S]*?)<\/(?:x:)?cols>/);
  if (!colsMatch) return widths;
  for (const m of colsMatch[1].matchAll(/<(?:x:)?col\b([^>]*)\/?>/g)) {
    const attrs = m[1] || '';
    const min = Number(xmlAttr(attrs, 'min'));
    const max = Number(xmlAttr(attrs, 'max')) || min;
    const width = Number(xmlAttr(attrs, 'width'));
    if (Number.isFinite(min) && Number.isFinite(width) && width > 0) {
      for (let c = min; c <= max; c++) {
        if (c >= 1 && c <= widths.length) widths[c - 1] = width;
      }
    }
  }
  return widths;
}

function parseStylesMeta(stylesXml = '') {
  const fills = [];
  const fillsMatch = stylesXml.match(/<(?:x:)?fills\b[^>]*>([\s\S]*?)<\/(?:x:)?fills>/);
  if (fillsMatch) {
    for (const fm of fillsMatch[1].matchAll(/<(?:x:)?fill\b[\s\S]*?<\/(?:x:)?fill>/g)) {
      const rgbMatch = fm[0].match(/rgb="([0-9A-Fa-f]{6,8})"/);
      fills.push(rgbMatch ? rgbMatch[1].toUpperCase().slice(-6) : '');
    }
  }

  const fonts = [];
  const fontsMatch = stylesXml.match(/<(?:x:)?fonts\b[^>]*>([\s\S]*?)<\/(?:x:)?fonts>/);
  if (fontsMatch) {
    for (const fm of fontsMatch[1].matchAll(/<(?:x:)?font\b[\s\S]*?<\/(?:x:)?font>/g)) {
      const szMatch = fm[0].match(/<(?:x:)?sz\b[^>]*\bval="([\d.]+)"/);
      const italic = /<(?:x:)?i\b/.test(fm[0]);
      const bold = /<(?:x:)?b\b/.test(fm[0]);
      fonts.push({
        size: szMatch ? Number(szMatch[1]) : 10,
        italic,
        bold
      });
    }
  }

  const xfs = [];
  const xfsMatch = stylesXml.match(/<(?:x:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:x:)?cellXfs>/);
  if (xfsMatch) {
    for (const xm of xfsMatch[1].matchAll(/<(?:x:)?xf\b[^/>]*(?:\/>|>[\s\S]*?<\/(?:x:)?xf>)/g)) {
      const tag = xm[0];
      const fillId = Number(xmlAttr(tag, 'fillId') || -1);
      const fontId = Number(xmlAttr(tag, 'fontId') || -1);
      const wrap = /wrapText="1"/.test(tag);
      const horiz = xmlAttr(tag, 'horizontal').toLowerCase();
      xfs.push({
        fillRgb: fillId >= 0 ? (fills[fillId] || '') : '',
        font: fontId >= 0 ? (fonts[fontId] || { size: 10, italic: false, bold: false }) : { size: 10, italic: false, bold: false },
        wrap,
        horiz
      });
    }
  }

  return { fills, fonts, xfs };
}

function classifyFillRgb(rgb = '') {
  if (!rgb || rgb.length !== 6) return 'neutral';
  const r = parseInt(rgb.slice(0, 2), 16);
  const g = parseInt(rgb.slice(2, 4), 16);
  const b = parseInt(rgb.slice(4, 6), 16);
  if (r >= 248 && g >= 248 && b >= 248) return 'paper';
  if (g >= r + 5 && g >= b + 2) return 'green';
  if (b >= r + 5 && b >= g) return 'blue';
  if (r >= b + 15 && g >= b + 10) return 'gold';
  return 'slate';
}

function resolveLengkapDynamicStyles(rowMap, stylesMeta, sharedStrings) {
  const xfs = stylesMeta?.xfs || [];
  const fallback = {
    plain: 104,
    dash: 106,
    empty: 116,
    green: 109,
    blue: 113,
    gold: 119,
    gray: 127,
    wrap4: 130,
    wrap6: 131
  };

  let plain = null;
  let dash = null;
  let empty = null;
  let green = null;
  let blue = null;
  let gold = null;
  let gray = null;
  let wrap4 = null;
  let wrap6 = null;

  for (const [rNum, rowXml] of rowMap.entries()) {
    if (rNum < 7) continue;
    const cells = parseCellsFromRowXml(rowXml, sharedStrings);
    if (plain === null && cells.get('A')?.s != null) plain = cells.get('A').s;
    if (empty === null && cells.get('M')?.s != null) empty = cells.get('M').s;
    if (dash === null) {
      const eCell = cells.get('E');
      if (eCell?.s != null && (eCell.text.trim() === '-' || eCell.text.trim() === '')) {
        dash = eCell.s;
      }
    }

    for (const col of ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']) {
      const c = cells.get(col);
      if (!c || c.s == null) continue;
      const xf = xfs[c.s];
      if (!xf) continue;
      const tone = classifyFillRgb(xf.fillRgb);
      if (tone === 'green' && green === null) green = c.s;
      else if (tone === 'blue' && blue === null) blue = c.s;
      else if (tone === 'gold' && gold === null) gold = c.s;
      else if (tone === 'slate' && gray === null) gray = c.s;
      else if (tone === 'paper' && xf.horiz === 'center' && !xf.font?.bold && empty === null) empty = c.s;
    }

    if (plain !== null && dash !== null && empty !== null && green !== null && blue !== null && gold !== null && gray !== null) {
      break;
    }
  }

  for (let i = xfs.length - 1; i >= 0; i--) {
    const xf = xfs[i];
    if (!xf.wrap) continue;
    const tone = classifyFillRgb(xf.fillRgb);
    if (tone === 'green' && green === null) green = i;
    if (tone === 'blue' && blue === null) blue = i;
    if (tone === 'gold' && gold === null) gold = i;
    if (tone === 'slate' && gray === null) gray = i;
    if ((tone === 'paper' || tone === 'neutral') && xf.font?.size <= 8.5) {
      if (xf.horiz === 'left' && wrap6 === null) wrap6 = i;
      if (xf.horiz === 'center' && wrap4 === null) wrap4 = i;
    }
  }

  return {
    plain: plain ?? fallback.plain,
    dash: dash ?? empty ?? fallback.dash,
    empty: empty ?? plain ?? fallback.empty,
    green: green ?? empty ?? fallback.green,
    blue: blue ?? empty ?? fallback.blue,
    gold: gold ?? empty ?? fallback.gold,
    gray: gray ?? empty ?? fallback.gray,
    wrap4: wrap4 ?? empty ?? fallback.wrap4,
    wrap6: wrap6 ?? wrap4 ?? plain ?? fallback.wrap6
  };
}

function resolveSheet1DynamicTemplates(rowMap, sharedStrings, defaults) {
  const rowNums = [...rowMap.keys()].sort((a, b) => a - b);
  let totRowNum = null;
  for (const rNum of rowNums) {
    if (rNum < 11) continue;
    const cells = parseCellsFromRowXml(rowMap.get(rNum), sharedStrings);
    const aText = String(cells.get('A')?.text || '').trim().toUpperCase();
    const bText = String(cells.get('B')?.text || '').trim().toUpperCase();
    if (aText === 'TOTAL' || bText === 'TOTAL') {
      totRowNum = rNum;
      break;
    }
  }

  const oddRowXml = rowMap.get(11) || '';
  const evenRowXml = rowMap.get(12) || oddRowXml;
  const totRowXml = totRowNum ? (rowMap.get(totRowNum) || '') : (rowMap.get(28) || '');
  const spacerRowXml = totRowNum ? (rowMap.get(totRowNum + 1) || '') : (rowMap.get(29) || '');
  const footRowXml = totRowNum ? (rowMap.get(totRowNum + 2) || '') : (rowMap.get(30) || '');

  const oddCells = parseCellsFromRowXml(oddRowXml, sharedStrings);
  const evenCells = parseCellsFromRowXml(evenRowXml, sharedStrings);
  const totCells = parseCellsFromRowXml(totRowXml, sharedStrings);
  const spacerCells = parseCellsFromRowXml(spacerRowXml, sharedStrings);
  const footCells = parseCellsFromRowXml(footRowXml, sharedStrings);

  return {
    dataHt: getRowHeightFromXml(oddRowXml, 21),
    totHt: getRowHeightFromXml(totRowXml, defaults.totHt),
    spacerHt: getRowHeightFromXml(spacerRowXml, defaults.spacerHt),
    footHt: getRowHeightFromXml(footRowXml, defaults.footHt),
    odd: {
      no: oddCells.get('A')?.s ?? defaults.oddNo,
      pos: oddCells.get('B')?.s ?? defaults.oddPos,
      num: oddCells.get('D')?.s ?? oddCells.get('A')?.s ?? defaults.oddNum,
      acc: oddCells.get('K')?.s ?? oddCells.get('J')?.s ?? oddCells.get('D')?.s ?? defaults.oddAcc
    },
    even: {
      no: evenCells.get('A')?.s ?? oddCells.get('A')?.s ?? defaults.evenNo,
      pos: evenCells.get('B')?.s ?? oddCells.get('B')?.s ?? defaults.evenPos,
      num: evenCells.get('D')?.s ?? evenCells.get('A')?.s ?? defaults.evenNum,
      acc: evenCells.get('K')?.s ?? evenCells.get('J')?.s ?? evenCells.get('D')?.s ?? defaults.evenAcc
    },
    tot: {
      A: totCells.get('A')?.s ?? defaults.totA,
      B: totCells.get('B')?.s ?? defaults.totB,
      num: totCells.get('D')?.s ?? defaults.totNum,
      acc: totCells.get('K')?.s ?? totCells.get('J')?.s ?? totCells.get('D')?.s ?? defaults.totAcc
    },
    spacer: spacerCells.get('A')?.s ?? null,
    foot: {
      left: footCells.get('A')?.s ?? defaults.footLeft,
      right: footCells.get('F')?.s ?? footCells.get('G')?.s ?? defaults.footRight,
      companyText: String(footCells.get('A')?.text || '').trim() || defaults.companyText
    }
  };
}

function replaceSheetDataAndMerges(sheetXml, ns, newSheetDataInnerXml, newMergesList, { lastCol = 'K', lastRow = 30, conditionalEndRow = null } = {}) {
  let out = sheetXml.replace(
    /<(?:x:)?sheetData>[\s\S]*?<\/(?:x:)?sheetData>/,
    () => `<${ns}sheetData>${newSheetDataInnerXml}</${ns}sheetData>`
  );

  if (/<(?:x:)?dimension\b[^>]*\/>/.test(out)) {
    out = out.replace(
      /<(?:x:)?dimension\b[^>]*\/>/,
      `<${ns}dimension ref="A1:${lastCol}${Math.max(1, lastRow)}" />`
    );
  }

  if (Array.isArray(newMergesList)) {
    const mergesXml = newMergesList.length
      ? `<${ns}mergeCells count="${newMergesList.length}">${newMergesList.map(ref => `<${ns}mergeCell ref="${ref}" />`).join('')}</${ns}mergeCells>`
      : '';
    if (/<(?:x:)?mergeCells\b[^>]*>[\s\S]*?<\/(?:x:)?mergeCells>/.test(out)) {
      out = out.replace(/<(?:x:)?mergeCells\b[^>]*>[\s\S]*?<\/(?:x:)?mergeCells>/, () => mergesXml);
    } else if (mergesXml) {
      out = out.replace(`</${ns}sheetData>`, () => `</${ns}sheetData>${mergesXml}`);
    }
  }

  if (conditionalEndRow != null) {
    const safeEnd = Math.max(6, Number(conditionalEndRow) || 6);
    out = out.replace(/(<(?:x:)?conditionalFormatting\b[^>]*sqref="([A-Z]+)\d+:\2)\d+(")/g, `$1${safeEnd}$3`);
  }
  return out;
}

function populateRingkasSheet1(sheetXml, sharedStrings, { summaryRows, totals, totalInterviews, periodLine, generatedAt }) {
  const ns = detectSheetNs(sheetXml);
  const rowMap = extractRowsMap(sheetXml);
  const tpl = resolveSheet1DynamicTemplates(rowMap, sharedStrings, {
    totHt: 24, spacerHt: 8, footHt: 16,
    oddNo: 90, oddPos: 91, oddNum: 90, oddAcc: 90,
    evenNo: 84, evenPos: 86, evenNum: 84, evenAcc: 84,
    totA: 108, totB: 110, totNum: 102, totAcc: 103,
    footLeft: 114, footRight: 116,
    companyText: 'PT. Mitra Binamandiri Makmur · HR&GA Workspace'
  });

  const headerRows = [];
  for (let r = 1; r <= 10; r++) {
    let rowXml = rowMap.get(r) || `<${ns}row r="${r}" />`;
    if (r === 2) {
      const sG2 = getCellStyleIdFromRow(rowXml, 'G2', 21);
      rowXml = patchCellInRowXml(rowXml, 'G2', xmlCellStr(ns, 'G2', sG2, periodLine), ns);
    } else if (r === 6) {
      const kpiRefs = [
        ['A6', totals.cvScreeningCount],
        ['C6', totals.invitedCount],
        ['E6', totals.hrTestCount],
        ['G6', totalInterviews],
        ['I6', totals.acceptedCount]
      ];
      for (const [ref, val] of kpiRefs) {
        rowXml = patchCellInRowXml(rowXml, ref, xmlCellNum(ns, ref, getCellStyleIdFromRow(rowXml, ref, 56), val), ns);
      }
    } else if (r === 9) {
      const sI9 = getCellStyleIdFromRow(rowXml, 'I9', 70);
      rowXml = patchCellInRowXml(rowXml, 'I9', xmlCellStr(ns, 'I9', sI9, `${summaryRows.length} Positions Tracked`), ns);
    }
    headerRows.push(rowXml);
  }

  const bodyRows = [];
  const rowMerges = [];
  let rowIdx = 11;
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const st = idx % 2 === 0 ? tpl.odd : tpl.even;
      const cells = [
        xmlCellNum(ns, `A${rowIdx}`, st.no, r.no ?? idx + 1),
        xmlCellStr(ns, `B${rowIdx}`, st.pos, r.position || 'Unspecified'),
        xmlCellStr(ns, `C${rowIdx}`, st.pos, ''),
        xmlCellNum(ns, `D${rowIdx}`, st.num, r.cvScreeningCount || 0),
        xmlCellNum(ns, `E${rowIdx}`, st.num, r.invitedCount || 0),
        xmlCellNum(ns, `F${rowIdx}`, st.num, r.hrTestCount || 0),
        xmlCellNum(ns, `G${rowIdx}`, st.num, r.hrInterviewCount || 0),
        xmlCellNum(ns, `H${rowIdx}`, st.num, r.userInterviewCount || 0),
        xmlCellNum(ns, `I${rowIdx}`, st.num, r.finalInterviewCount || 0),
        xmlCellNum(ns, `J${rowIdx}`, st.num, r.transferredToOsCount || 0),
        xmlCellNum(ns, `K${rowIdx}`, st.acc, r.acceptedCount || 0)
      ];
      bodyRows.push(`<${ns}row r="${rowIdx}" ht="${tpl.dataHt}" customHeight="1">${cells.join('')}</${ns}row>`);
      rowMerges.push(`B${rowIdx}:C${rowIdx}`);
      rowIdx++;
    });
  } else {
    const emptyCells = [
      xmlCellStr(ns, `A${rowIdx}`, tpl.odd.pos, 'No position pipeline summary data available.'),
      ...COL_LETTERS_11.slice(1).map(col => xmlCellBlankStyle(ns, `${col}${rowIdx}`, tpl.odd.pos))
    ];
    bodyRows.push(`<${ns}row r="${rowIdx}" ht="24" customHeight="1">${emptyCells.join('')}</${ns}row>`);
    rowMerges.push(`A${rowIdx}:K${rowIdx}`);
    rowIdx++;
  }

  const totRow = rowIdx;
  const totCells = [
    xmlCellStr(ns, `A${totRow}`, tpl.tot.A, 'TOTAL'),
    xmlCellStr(ns, `B${totRow}`, tpl.tot.B, 'All Positions'),
    xmlCellStr(ns, `C${totRow}`, tpl.tot.B, ''),
    xmlCellNum(ns, `D${totRow}`, tpl.tot.num, totals.cvScreeningCount),
    xmlCellNum(ns, `E${totRow}`, tpl.tot.num, totals.invitedCount),
    xmlCellNum(ns, `F${totRow}`, tpl.tot.num, totals.hrTestCount),
    xmlCellNum(ns, `G${totRow}`, tpl.tot.num, totals.hrInterviewCount),
    xmlCellNum(ns, `H${totRow}`, tpl.tot.num, totals.userInterviewCount),
    xmlCellNum(ns, `I${totRow}`, tpl.tot.num, totals.finalInterviewCount),
    xmlCellNum(ns, `J${totRow}`, tpl.tot.num, totals.transferredToOsCount),
    xmlCellNum(ns, `K${totRow}`, tpl.tot.acc, totals.acceptedCount)
  ];
  bodyRows.push(`<${ns}row r="${totRow}" ht="${tpl.totHt}" customHeight="1">${totCells.join('')}</${ns}row>`);
  rowMerges.push(`B${totRow}:C${totRow}`);

  const spacerRow = totRow + 1;
  const spacerCells = COL_LETTERS_11.map(col => xmlCellBlankStyle(ns, `${col}${spacerRow}`, tpl.spacer ?? 4));
  bodyRows.push(`<${ns}row r="${spacerRow}" ht="${tpl.spacerHt}" customHeight="1">${spacerCells.join('')}</${ns}row>`);

  const footRow = totRow + 2;
  const footCells = [
    xmlCellStr(ns, `A${footRow}`, tpl.foot.left, tpl.foot.companyText),
    ...['B', 'C', 'D', 'E'].map(col => xmlCellBlankStyle(ns, `${col}${footRow}`, tpl.foot.left)),
    xmlCellStr(ns, `F${footRow}`, tpl.foot.right, `Generated ${generatedAt}`),
    ...['G', 'H', 'I', 'J', 'K'].map(col => xmlCellBlankStyle(ns, `${col}${footRow}`, tpl.foot.right))
  ];
  bodyRows.push(`<${ns}row r="${footRow}" ht="${tpl.footHt}" customHeight="1">${footCells.join('')}</${ns}row>`);
  rowMerges.push(`A${footRow}:E${footRow}`, `F${footRow}:K${footRow}`);

  const fixedMerges = [
    'A1:F1', 'G1:K1', 'A2:F2', 'G2:K2', 'A3:K3',
    'A5:B5', 'A6:B7', 'C5:D5', 'C6:D7', 'E5:F5', 'E6:F7', 'G5:H5', 'G6:H7', 'I5:K5', 'I6:K7',
    'A9:H9', 'I9:K9', 'B10:C10'
  ];

  return replaceSheetDataAndMerges(
    sheetXml,
    ns,
    [...headerRows, ...bodyRows].join(''),
    [...fixedMerges, ...rowMerges],
    { lastCol: 'K', lastRow: footRow }
  );
}

function buildRingkasSheet2RowXml(r, idx, widths, colStyles, ns) {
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
    maxLines = Math.max(maxLines, estimateLines(text, widths[ci]));
    return xmlCellStr(ns, `${COL_LETTERS_14[ci]}${rNum}`, colStyles[ci], text, { selfCloseIfEmpty: false });
  });
  const ht = maxLines <= 2 ? 32 : Math.min(120, Math.round((maxLines * 11.5 + 9) * 10) / 10);
  return `<${ns}row r="${rNum}" ht="${ht}" customHeight="1">${cellsXml.join('')}</${ns}row>`;
}

function finalizeRingkasSheet2(sheetXml, ns, headerRows, bodyRows, rowCount) {
  const fixedMerges = ['A1:J1', 'K1:N1', 'A2:J2', 'K2:N2', 'A3:N3'];
  const extraMerges = rowCount ? [] : ['A6:N6'];
  const lastRow = Math.max(6, 5 + rowCount);
  return replaceSheetDataAndMerges(
    sheetXml,
    ns,
    [...headerRows, ...bodyRows].join(''),
    [...fixedMerges, ...extraMerges],
    { lastCol: 'N', lastRow, conditionalEndRow: lastRow }
  );
}

function prepareRingkasSheet2Parts(sheetXml, { rows, periodLine }) {
  const ns = detectSheetNs(sheetXml);
  const rowMap = extractRowsMap(sheetXml);
  const widths = extractColWidths(sheetXml, RINGKAS_DET_WIDTHS);
  const defaultStyles = [150, 146, 146, 148, 148, 148, 148, 148, 148, 148, 148, 146, 152, 152];
  const sampleRowXml = rowMap.get(6) || '';
  const colStyles = COL_LETTERS_14.map((col, idx) => getCellStyleIdFromRow(sampleRowXml, `${col}6`, defaultStyles[idx]));
  const headerRows = [];
  for (let r = 1; r <= 5; r++) {
    let rowXml = rowMap.get(r) || `<${ns}row r="${r}" />`;
    if (r === 2) {
      const sK2 = getCellStyleIdFromRow(rowXml, 'K2', 127);
      rowXml = patchCellInRowXml(rowXml, 'K2', xmlCellStr(ns, 'K2', sK2, `${periodLine}  ·  ${rows.length} Candidates`), ns);
    }
    headerRows.push(rowXml);
  }
  const emptyBody = () => {
    const emptyCells = [
      xmlCellStr(ns, 'A6', colStyles[1], 'No candidate tracking records match this view.'),
      ...COL_LETTERS_14.slice(1).map(col => xmlCellBlankStyle(ns, `${col}6`, colStyles[1]))
    ];
    return [`<${ns}row r="6" ht="28" customHeight="1">${emptyCells.join('')}</${ns}row>`];
  };
  return { ns, widths, colStyles, headerRows, emptyBody };
}

function populateRingkasSheet2(sheetXml, { rows, periodLine }) {
  const { ns, widths, colStyles, headerRows, emptyBody } = prepareRingkasSheet2Parts(sheetXml, { rows, periodLine });
  const bodyRows = rows.length
    ? rows.map((r, idx) => buildRingkasSheet2RowXml(r, idx, widths, colStyles, ns))
    : emptyBody();
  return finalizeRingkasSheet2(sheetXml, ns, headerRows, bodyRows, rows.length);
}

async function populateRingkasSheet2Async(sheetXml, { rows, periodLine }) {
  const { ns, widths, colStyles, headerRows, emptyBody } = prepareRingkasSheet2Parts(sheetXml, { rows, periodLine });
  if (!rows.length) return finalizeRingkasSheet2(sheetXml, ns, headerRows, emptyBody(), 0);
  const bodyRows = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    if (idx > 0 && idx % 150 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    bodyRows.push(buildRingkasSheet2RowXml(rows[idx], idx, widths, colStyles, ns));
  }
  return finalizeRingkasSheet2(sheetXml, ns, headerRows, bodyRows, rows.length);
}

function populateLengkapSheet1(sheetXml, sharedStrings, { summaryRows, totals, totalInterviews, periodText, filterQuery, generatedAt }) {
  const ns = detectSheetNs(sheetXml);
  const rowMap = extractRowsMap(sheetXml);
  const tpl = resolveSheet1DynamicTemplates(rowMap, sharedStrings, {
    totHt: 22, spacerHt: 10, footHt: 15,
    oddNo: 56, oddPos: 52, oddNum: 56, oddAcc: 58,
    evenNo: 56, evenPos: 52, evenNum: 56, evenAcc: 58,
    totA: 63, totB: 68, totNum: 63, totAcc: 63,
    footLeft: 71, footRight: 74,
    companyText: 'PT. Mitra Binamandiri Makmur  ·  HR&GA Workspace'
  });

  const subLabel = filterQuery ? `Filter: ${filterQuery}` : 'PT. Mitra Binamandiri Makmur';
  const headerRows = [];
  for (let r = 1; r <= 10; r++) {
    let rowXml = rowMap.get(r) || `<${ns}row r="${r}" />`;
    if (r === 2) {
      const sH2 = getCellStyleIdFromRow(rowXml, 'H2', 12);
      rowXml = patchCellInRowXml(rowXml, 'H2', xmlCellStr(ns, 'H2', sH2, periodText), ns);
    } else if (r === 3) {
      const sH3 = getCellStyleIdFromRow(rowXml, 'H3', 17);
      rowXml = patchCellInRowXml(rowXml, 'H3', xmlCellStr(ns, 'H3', sH3, subLabel), ns);
    } else if (r === 6) {
      const kpiRefs = [
        ['A6', String(totals.cvScreeningCount)],
        ['C6', String(totals.invitedCount)],
        ['E6', String(totals.hrTestCount)],
        ['G6', String(totalInterviews)],
        ['I6', String(totals.acceptedCount)]
      ];
      for (const [ref, val] of kpiRefs) {
        rowXml = patchCellInRowXml(rowXml, ref, xmlCellStr(ns, ref, getCellStyleIdFromRow(rowXml, ref, 26), val, { selfCloseIfEmpty: false }), ns);
      }
    } else if (r === 9) {
      const sI9 = getCellStyleIdFromRow(rowXml, 'I9', 34);
      rowXml = patchCellInRowXml(rowXml, 'I9', xmlCellStr(ns, 'I9', sI9, `${summaryRows.length} Positions Tracked`), ns);
    }
    headerRows.push(rowXml);
  }

  const bodyRows = [];
  const rowMerges = [];
  let rowIdx = 11;
  if (summaryRows.length) {
    summaryRows.forEach((r, idx) => {
      const st = idx % 2 === 0 ? tpl.odd : tpl.even;
      const cells = [
        xmlCellStr(ns, `A${rowIdx}`, st.no, String(r.no ?? idx + 1), { selfCloseIfEmpty: false }),
        xmlCellStr(ns, `B${rowIdx}`, st.pos, r.position || 'Unspecified'),
        xmlCellBlankStyle(ns, `C${rowIdx}`, st.pos),
        xmlCellNum(ns, `D${rowIdx}`, st.num, r.cvScreeningCount || 0),
        xmlCellNum(ns, `E${rowIdx}`, st.num, r.invitedCount || 0),
        xmlCellNum(ns, `F${rowIdx}`, st.num, r.hrTestCount || 0),
        xmlCellNum(ns, `G${rowIdx}`, st.num, r.hrInterviewCount || 0),
        xmlCellNum(ns, `H${rowIdx}`, st.num, r.userInterviewCount || 0),
        xmlCellNum(ns, `I${rowIdx}`, st.num, r.finalInterviewCount || 0),
        xmlCellNum(ns, `J${rowIdx}`, st.os ?? st.num, r.transferredToOsCount || 0),
        xmlCellNum(ns, `K${rowIdx}`, st.acc, r.acceptedCount || 0)
      ];
      bodyRows.push(`<${ns}row r="${rowIdx}" ht="${tpl.dataHt}" customHeight="1">${cells.join('')}</${ns}row>`);
      rowMerges.push(`B${rowIdx}:C${rowIdx}`);
      rowIdx++;
    });
  } else {
    const emptyCells = [
      xmlCellStr(ns, `A${rowIdx}`, tpl.odd.pos, 'No position pipeline summary data available.'),
      ...COL_LETTERS_11.slice(1).map(col => xmlCellBlankStyle(ns, `${col}${rowIdx}`, tpl.odd.pos))
    ];
    bodyRows.push(`<${ns}row r="${rowIdx}" ht="24" customHeight="1">${emptyCells.join('')}</${ns}row>`);
    rowMerges.push(`A${rowIdx}:K${rowIdx}`);
    rowIdx++;
  }

  const totRow = rowIdx;
  const totCells = [
    xmlCellStr(ns, `A${totRow}`, tpl.tot.A, ''),
    xmlCellStr(ns, `B${totRow}`, tpl.tot.B, 'TOTAL'),
    xmlCellBlankStyle(ns, `C${totRow}`, tpl.tot.B),
    xmlCellNum(ns, `D${totRow}`, tpl.tot.num, totals.cvScreeningCount),
    xmlCellNum(ns, `E${totRow}`, tpl.tot.num, totals.invitedCount),
    xmlCellNum(ns, `F${totRow}`, tpl.tot.num, totals.hrTestCount),
    xmlCellNum(ns, `G${totRow}`, tpl.tot.num, totals.hrInterviewCount),
    xmlCellNum(ns, `H${totRow}`, tpl.tot.num, totals.userInterviewCount),
    xmlCellNum(ns, `I${totRow}`, tpl.tot.num, totals.finalInterviewCount),
    xmlCellNum(ns, `J${totRow}`, tpl.tot.os ?? tpl.tot.num, totals.transferredToOsCount),
    xmlCellNum(ns, `K${totRow}`, tpl.tot.acc, totals.acceptedCount)
  ];
  bodyRows.push(`<${ns}row r="${totRow}" ht="${tpl.totHt}" customHeight="1">${totCells.join('')}</${ns}row>`);
  rowMerges.push(`B${totRow}:C${totRow}`);

  const spacerRow = totRow + 1;
  bodyRows.push(`<${ns}row r="${spacerRow}" ht="${tpl.spacerHt}" customHeight="1" />`);

  const footRow = totRow + 2;
  const footCells = [
    xmlCellStr(ns, `A${footRow}`, tpl.foot.left, tpl.foot.companyText),
    ...['B', 'C', 'D', 'E', 'F'].map(col => xmlCellBlankStyle(ns, `${col}${footRow}`, tpl.foot.left)),
    xmlCellStr(ns, `G${footRow}`, tpl.foot.right, `Generated ${generatedAt}`),
    ...['H', 'I', 'J', 'K'].map(col => xmlCellBlankStyle(ns, `${col}${footRow}`, tpl.foot.right))
  ];
  bodyRows.push(`<${ns}row r="${footRow}" ht="${tpl.footHt}" customHeight="1">${footCells.join('')}</${ns}row>`);
  rowMerges.push(`A${footRow}:F${footRow}`, `G${footRow}:K${footRow}`);

  const fixedMerges = [
    'A1:B1', 'C1:G1', 'H1:K1', 'A2:G3', 'H2:K2', 'H3:K3',
    'A5:B5', 'A6:B7', 'C5:D5', 'C6:D7', 'E5:F5', 'E6:F7', 'G5:H5', 'G6:H7', 'I5:K5', 'I6:K7',
    'A9:H9', 'I9:K9', 'B10:C10'
  ];

  return replaceSheetDataAndMerges(
    sheetXml,
    ns,
    [...headerRows, ...bodyRows].join(''),
    [...fixedMerges, ...rowMerges],
    { lastCol: 'K', lastRow: footRow }
  );
}

function resolveLengkapDetailStyle(val, tone, colIdx, dyn) {
  const clean = String(val || '-').trim() || '-';
  if (colIdx <= 2) return dyn.plain;
  if (colIdx >= 12) return dyn.empty;
  if (clean === '-') return colIdx <= 4 ? dyn.dash : dyn.empty;
  if (colIdx >= 6 && colIdx <= 10) {
    const lineCount = clean.split('\n').length;
    if (clean.length > 90 || lineCount >= 6) return dyn.wrap6;
    if (clean.length > 42 || lineCount >= 4) return dyn.wrap4;
  }
  return dyn[tone] ?? dyn.empty;
}

function buildLengkapSheet2RowXml(r, idx, widths, dynStyles, ns) {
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
    maxLines = Math.max(maxLines, estimateLines(text, widths[ci]));
    const styleId = resolveLengkapDetailStyle(text, spec.tone, ci, dynStyles);
    return xmlCellStr(ns, `${COL_LETTERS_14[ci]}${rNum}`, styleId, text, { selfCloseIfEmpty: false });
  });
  const ht = maxLines <= 2 ? 24 : Math.min(180, Math.round((maxLines * 9.5 + 8) * 10) / 10);
  return `<${ns}row r="${rNum}" ht="${ht}" customHeight="1">${cellsXml.join('')}</${ns}row>`;
}

function prepareLengkapSheet2Parts(sheetXml, sharedStrings, stylesMeta, { rows, periodText, filterQuery }) {
  const ns = detectSheetNs(sheetXml);
  const rowMap = extractRowsMap(sheetXml);
  const widths = extractColWidths(sheetXml, LENGKAP_DET_WIDTHS);
  const dynStyles = resolveLengkapDynamicStyles(rowMap, stylesMeta, sharedStrings);
  const headerRows = [];
  for (let r = 1; r <= 6; r++) {
    let rowXml = rowMap.get(r) || `<${ns}row r="${r}" />`;
    if (r === 2) {
      const sK2 = getCellStyleIdFromRow(rowXml, 'K2', 12);
      rowXml = patchCellInRowXml(rowXml, 'K2', xmlCellStr(ns, 'K2', sK2, periodText), ns);
    } else if (r === 3) {
      const sK3 = getCellStyleIdFromRow(rowXml, 'K3', 79);
      const countText = `${rows.length} Candidates${filterQuery ? ` · ${filterQuery}` : ''}`;
      rowXml = patchCellInRowXml(rowXml, 'K3', xmlCellStr(ns, 'K3', sK3, countText), ns);
    }
    headerRows.push(rowXml);
  }
  const emptyBody = () => {
    const emptyCells = [
      xmlCellStr(ns, 'A7', dynStyles.empty, 'No candidate tracking records match this view.'),
      ...COL_LETTERS_14.slice(1).map(col => xmlCellBlankStyle(ns, `${col}7`, dynStyles.empty))
    ];
    return [`<${ns}row r="7" ht="28" customHeight="1">${emptyCells.join('')}</${ns}row>`];
  };
  return { ns, widths, dynStyles, headerRows, emptyBody };
}

function finalizeLengkapSheet2(sheetXml, ns, headerRows, bodyRows, rowCount) {
  const fixedMerges = ['A1:D1', 'E1:J1', 'K1:N1', 'A2:G3', 'K2:N2', 'K3:N3'];
  const extraMerges = rowCount ? [] : ['A7:N7'];
  const lastRow = Math.max(7, 6 + rowCount);
  return replaceSheetDataAndMerges(
    sheetXml,
    ns,
    [...headerRows, ...bodyRows].join(''),
    [...fixedMerges, ...extraMerges],
    { lastCol: 'N', lastRow }
  );
}

function populateLengkapSheet2(sheetXml, sharedStrings, stylesMeta, { rows, periodText, filterQuery }) {
  const { ns, widths, dynStyles, headerRows, emptyBody } = prepareLengkapSheet2Parts(sheetXml, sharedStrings, stylesMeta, { rows, periodText, filterQuery });
  const bodyRows = rows.length
    ? rows.map((r, idx) => buildLengkapSheet2RowXml(r, idx, widths, dynStyles, ns))
    : emptyBody();
  return finalizeLengkapSheet2(sheetXml, ns, headerRows, bodyRows, rows.length);
}

async function populateLengkapSheet2Async(sheetXml, sharedStrings, stylesMeta, { rows, periodText, filterQuery }) {
  const { ns, widths, dynStyles, headerRows, emptyBody } = prepareLengkapSheet2Parts(sheetXml, sharedStrings, stylesMeta, { rows, periodText, filterQuery });
  if (!rows.length) return finalizeLengkapSheet2(sheetXml, ns, headerRows, emptyBody(), 0);
  const bodyRows = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    if (idx > 0 && idx % 150 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    bodyRows.push(buildLengkapSheet2RowXml(rows[idx], idx, widths, dynStyles, ns));
  }
  return finalizeLengkapSheet2(sheetXml, ns, headerRows, bodyRows, rows.length);
}

function prepareTrackingSheetContext(entries = [], { summary = { rows: [], totals: {} }, rows = [], filterQuery = '', dateRangeLabel = '', templateFormat = 'lengkap' } = {}) {
  const entryMap = new Map(entries.map(e => [e.name, e]));
  const [sheet1Path, sheet2Path] = parseWorkbookSheets(entryMap);
  const s1Entry = entryMap.get(sheet1Path) || entryMap.get('xl/worksheets/sheet1.xml');
  const s2Entry = entryMap.get(sheet2Path) || entryMap.get('xl/worksheets/sheet2.xml');
  if (!s1Entry || !s2Entry) {
    throw new Error('Struktur sheet1/sheet2 pada master Tracking & Report tidak valid.');
  }

  const sharedStrings = parseSharedStrings(entryMap);
  const stylesEntry = entryMap.get('xl/styles.xml');
  const stylesMeta = parseStylesMeta(stylesEntry ? textDecoder.decode(stylesEntry.data) : '');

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
    transferredToOsCount: Number(summary?.totals?.transferredToOsCount || 0),
    acceptedCount: Number(summary?.totals?.acceptedCount || 0)
  };
  const totalInterviews = totals.hrInterviewCount + totals.userInterviewCount + totals.finalInterviewCount;
  const format = String(templateFormat || 'lengkap').trim().toLowerCase() === 'ringkas' ? 'ringkas' : 'lengkap';
  return {
    s1Entry,
    s2Entry,
    s1Xml: textDecoder.decode(s1Entry.data),
    s2Xml: textDecoder.decode(s2Entry.data),
    sharedStrings,
    stylesMeta,
    generatedAt,
    periodText,
    periodLine,
    summaryRows,
    totals,
    totalInterviews,
    format,
    rows,
    filterQuery
  };
}

export function applyTrackingDataToEntries(entries = [], payload = {}) {
  const ctx = prepareTrackingSheetContext(entries, payload);
  if (ctx.format === 'ringkas') {
    ctx.s1Entry.data = textEncoder.encode(populateRingkasSheet1(ctx.s1Xml, ctx.sharedStrings, ctx));
    ctx.s2Entry.data = textEncoder.encode(populateRingkasSheet2(ctx.s2Xml, ctx));
  } else {
    ctx.s1Entry.data = textEncoder.encode(populateLengkapSheet1(ctx.s1Xml, ctx.sharedStrings, ctx));
    ctx.s2Entry.data = textEncoder.encode(populateLengkapSheet2(ctx.s2Xml, ctx.sharedStrings, ctx.stylesMeta, ctx));
  }
  return entries;
}

export async function applyTrackingDataToEntriesAsync(entries = [], payload = {}) {
  const ctx = prepareTrackingSheetContext(entries, payload);
  if (ctx.format === 'ringkas') {
    ctx.s1Entry.data = textEncoder.encode(populateRingkasSheet1(ctx.s1Xml, ctx.sharedStrings, ctx));
    await new Promise(resolve => setTimeout(resolve, 0));
    ctx.s2Entry.data = textEncoder.encode(await populateRingkasSheet2Async(ctx.s2Xml, ctx));
  } else {
    ctx.s1Entry.data = textEncoder.encode(populateLengkapSheet1(ctx.s1Xml, ctx.sharedStrings, ctx));
    await new Promise(resolve => setTimeout(resolve, 0));
    ctx.s2Entry.data = textEncoder.encode(await populateLengkapSheet2Async(ctx.s2Xml, ctx.sharedStrings, ctx.stylesMeta, ctx));
  }
  return entries;
}

export async function fetchMasterTrackingTemplateBytes(templateFormat = 'lengkap') {
  const isRingkas = String(templateFormat || 'lengkap').trim().toLowerCase() === 'ringkas';
  const url = isRingkas ? RINGKAS_TEMPLATE_URL : LENGKAP_TEMPLATE_URL;
  const separator = url.includes('?') ? '&' : '?';
  const freshUrl = `${url}${separator}_t=${Date.now()}`;
  const res = await fetch(freshUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Template ${isRingkas ? 'Ringkas.xlsx' : 'Lengkap.xlsx'} tidak dapat dimuat (HTTP ${res.status}).`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function buildTrackingWorkbookBytesFromTemplate(templateZipBytes, payload = {}) {
  const entries = await parseZipBytes(templateZipBytes);
  await applyTrackingDataToEntriesAsync(entries, payload);
  return buildZipBytes(entries);
}

export async function generateMasterTrackingXlsxBlob(payload = {}) {
  const tplBytes = await fetchMasterTrackingTemplateBytes(payload.templateFormat);
  const outBytes = await buildTrackingWorkbookBytesFromTemplate(tplBytes, payload);
  return new Blob([outBytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}
