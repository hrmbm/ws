// Server-side / Node OOXML ZIP Exporter for Tracking & Report (Ringkas.xlsx & Lengkap.xlsx)
// Shares the exact dynamic template & style engine with assets/js/tracking-xlsx-client.js

import fs from 'node:fs';
import path from 'node:path';
import { buildZipBuffer, parseZipEntries } from './pa-xlsx-exporter.mjs';
import { applyTrackingDataToEntries } from '../assets/js/features/recruitment/tracking-xlsx-client.js';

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
  return baseEntries.map(e => ({
    ...e,
    data: Buffer.from(e.data)
  }));
}

export async function buildTrackingWorkbookBuffer(
  { summary = { rows: [], totals: {} }, rows = [], filterQuery = '', dateRangeLabel = '', templateFormat = 'lengkap' } = {},
  { rootDir = process.cwd() } = {}
) {
  const format = String(templateFormat || 'lengkap').trim().toLowerCase() === 'ringkas' ? 'ringkas' : 'lengkap';
  const templateFileName = path.join('templates', 'xlsx', format === 'ringkas' ? 'Ringkas.xlsx' : 'Lengkap.xlsx');
  const entries = loadTemplateZipEntries(templateFileName, rootDir);
  applyTrackingDataToEntries(entries, {
    summary,
    rows,
    filterQuery,
    dateRangeLabel,
    templateFormat: format
  });
  return buildZipBuffer(entries.map(e => ({ ...e, data: Buffer.from(e.data) })));
}
