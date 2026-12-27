import fs from 'node:fs';
import path from 'node:path';

const raw = JSON.parse(fs.readFileSync('audit/_data/runtime-raw.json', 'utf8'));
const reqs = JSON.parse(fs.readFileSync('audit/_data/runtime-requests.json', 'utf8'));

function fmtKB(b) { return (b / 1024).toFixed(1) + ' KB'; }
function fmtMB(b) { return (b / 1048576).toFixed(2) + ' MB'; }
function ms(n) { return Math.round((n || 0) * 1000); }

console.log('=== META ===');
console.log(JSON.stringify({
  baseUrl: raw.meta.baseUrl,
  startedAt: raw.meta.startedAt,
  finishedAt: raw.meta.finishedAt,
  totalRequests: raw.totalRequests,
  totalBytes: fmtMB(raw.totalBytes),
  menuCount: raw.menus?.length,
  consoleMsgsCount: raw.consoleMsgs?.length,
  pageErrorsCount: raw.pageErrors?.length,
}, null, 2));

console.log('\n=== KEY PHASES ===');
for (const k of ['cold_unauth', 'login_bootstrap', 'rapid_nav', 'warm_reload', 'subportal_pa']) {
  const p = raw.phases[k];
  if (!p) continue;
  console.log(`\n-- ${k} --`);
  console.log(JSON.stringify({
    wallMs: p.wallMs,
    timeToShellMs: p.timeToShellMs,
    reqCount: p.reqCount,
    failedCount: p.failedCount,
    canceledCount: p.canceledCount,
    totalBytes: fmtKB(p.totalBytes),
    longTaskCount: p.longTaskCount,
    longTaskTotalMs: p.longTaskTotalMs,
    longTaskMaxMs: p.longTaskMaxMs,
    scriptMs: p.cdp?.ScriptDuration ? ms(p.cdp.ScriptDuration.delta) : null,
    layoutMs: p.cdp?.LayoutDuration ? ms(p.cdp.LayoutDuration.delta) : null,
    recalcMs: p.cdp?.RecalcStyleDuration ? ms(p.cdp.RecalcStyleDuration.delta) : null,
    taskMs: p.cdp?.TaskDuration ? ms(p.cdp.TaskDuration.delta) : null,
    layoutCount: p.cdp?.LayoutCount?.delta,
    recalcCount: p.cdp?.RecalcStyleCount?.delta,
    heapAfterMB: p.cdp?.JSHeapUsedSize ? (p.cdp.JSHeapUsedSize.after / 1048576).toFixed(2) : null,
    nodesAfter: p.cdp?.Nodes?.after,
    listenersAfter: p.cdp?.JSEventListeners?.after,
    navTiming: p.navTiming,
    metaAssetVer: p.metaAssetVer,
    byKind: p.byKind,
    duplicates: p.duplicates?.slice(0, 10),
    slowest: p.slowest?.slice(0, 6),
  }, null, 2));
}

console.log('\n=== COLD vs WARM VIEWS (sorted by cold longTaskTotalMs desc, then active) ===');
const warmMap = Object.fromEntries((raw.viewsWarm || []).map(w => [w.view, w]));
const viewRows = (raw.viewsCold || []).map(c => {
  const w = warmMap[c.view] || {};
  const cReqs = reqs.filter(r => r.phase === `view_cold:${c.view}`);
  const wReqs = reqs.filter(r => r.phase === `view_warm:${c.view}`);
  const cStart = cReqs.length ? Math.min(...cReqs.map(r => r.startAt)) : 0;
  const cEnd = cReqs.length ? Math.max(...cReqs.map(r => r.endAt || r.startAt)) : 0;
  const cNetSpan = cReqs.length ? cEnd - cStart : 0;
  const cNetMax = cReqs.length ? Math.max(...cReqs.map(r => r.durationMs || 0)) : 0;
  return {
    view: c.view,
    label: c.label,
    coldWall: c.wallMs,
    coldNetSpan: cNetSpan,
    coldNetMax: cNetMax,
    coldReq: c.reqCount,
    coldKB: +(c.totalBytes / 1024).toFixed(1),
    coldLT: c.longTaskTotalMs,
    coldLTMax: c.longTaskMaxMs,
    coldLTCount: c.longTaskCount,
    coldTaskMs: ms(c.cdp?.TaskDuration?.delta),
    coldScriptMs: ms(c.cdp?.ScriptDuration?.delta),
    coldLayoutMs: ms(c.cdp?.LayoutDuration?.delta),
    coldRecalcMs: ms(c.cdp?.RecalcStyleDuration?.delta),
    coldLayoutCnt: c.cdp?.LayoutCount?.delta || 0,
    coldRecalcCnt: c.cdp?.RecalcStyleCount?.delta || 0,
    coldNodes: c.cdp?.Nodes?.after || 0,
    coldListeners: c.cdp?.JSEventListeners?.after || 0,
    coldHeapMB: +((c.cdp?.JSHeapUsedSize?.after || 0) / 1048576).toFixed(2),
    rows: c.domInfo?.rows ?? 0,
    tables: c.domInfo?.tables ?? 0,
    inputs: c.domInfo?.inputs ?? 0,
    htmlKB: +((c.domInfo?.contentChars || 0) / 1024).toFixed(1),
    warmWall: w.wallMs ?? null,
    warmReq: w.reqCount ?? null,
    warmKB: w.totalBytes != null ? +(w.totalBytes / 1024).toFixed(1) : null,
    warmLT: w.longTaskTotalMs ?? null,
    warmTaskMs: w.cdp?.TaskDuration ? ms(w.cdp.TaskDuration.delta) : null,
    warmScriptMs: w.cdp?.ScriptDuration ? ms(w.cdp.ScriptDuration.delta) : null,
    warmLayoutMs: w.cdp?.LayoutDuration ? ms(w.cdp.LayoutDuration.delta) : null,
    warmRecalcMs: w.cdp?.RecalcStyleDuration ? ms(w.cdp.RecalcStyleDuration.delta) : null,
    coldDupes: c.duplicates || [],
    warmDupes: w.duplicates || [],
  };
}).sort((a, b) => (b.coldLT + b.coldScriptMs + b.coldNetSpan) - (a.coldLT + a.coldScriptMs + a.coldNetSpan));

for (const r of viewRows) {
  console.log(`${r.view.padEnd(26)} | cReq:${String(r.coldReq).padStart(2)} ${String(r.coldKB).padStart(5)}KB net:${String(r.coldNetSpan).padStart(4)}ms | cLT:${String(r.coldLT).padStart(4)}ms(x${r.coldLTCount},max${r.coldLTMax}) scr:${String(r.coldScriptMs).padStart(4)} lay:${String(r.coldLayoutMs).padStart(3)}(${r.coldLayoutCnt}) rec:${String(r.coldRecalcMs).padStart(3)} | wReq:${String(r.warmReq).padStart(2)} wLT:${String(r.warmLT).padStart(4)} wScr:${String(r.warmScriptMs).padStart(4)} | rows:${String(r.rows).padStart(3)} html:${String(r.htmlKB).padStart(6)}KB heap:${r.coldHeapMB}MB nod:${r.coldNodes} lis:${r.coldListeners}`);
}

console.log('\n=== LEAK CYCLES ===');
console.log(JSON.stringify(raw.leakCycles, null, 2));

console.log('\n=== SUPABASE SUMMARY (top 30) ===');
for (const s of (raw.supabaseSummary || []).slice(0, 30)) {
  console.log(`${s.kind.padEnd(16)} | cnt:${String(s.count).padStart(3)} | tot:${String(s.totalMs).padStart(6)}ms avg:${String(s.avgMs).padStart(4)}ms max:${String(s.maxMs).padStart(4)}ms | ${fmtKB(s.totalBytes).padStart(9)} | st:${JSON.stringify(s.statuses)} | ${s.key}`);
}

console.log('\n=== GLOBAL DUPLICATES (same key across phases or within phase) ===');
const byPhaseDupes = {};
for (const r of reqs) {
  if (!['supabase_rpc', 'supabase_rest', 'supabase_auth', 'edge_fn', 'express_api', 'version_json', 'js', 'css'].includes(r.kind)) continue;
  const k = `${r.phase} :: ${r.key}`;
  byPhaseDupes[k] = (byPhaseDupes[k] || 0) + 1;
}
const intra = Object.entries(byPhaseDupes).filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]);
console.log(`Intra-phase duplicates: ${intra.length}`);
for (const [k, c] of intra.slice(0, 30)) console.log(`  x${c}  ${k}`);

const crossKey = {};
for (const r of reqs) {
  if (!['supabase_rpc', 'supabase_rest', 'edge_fn'].includes(r.kind)) continue;
  crossKey[r.key] = crossKey[r.key] || { count: 0, phases: new Set(), totalBytes: 0, totalMs: 0 };
  crossKey[r.key].count++;
  crossKey[r.key].phases.add(r.phase);
  crossKey[r.key].totalBytes += r.encodedBytes || 0;
  crossKey[r.key].totalMs += r.durationMs || 0;
}
console.log('\nCross-phase Supabase calls (count >= 3):');
for (const [k, v] of Object.entries(crossKey).filter(([, v]) => v.count >= 3).sort((a, b) => b[1].count - a[1].count).slice(0, 25)) {
  console.log(`  x${String(v.count).padStart(3)} (${v.phases.size} phases) ${fmtKB(v.totalBytes).padStart(9)} ${String(v.totalMs).padStart(6)}ms | ${k}`);
}

console.log('\n=== STORAGE / IDB / SW ===');
const st = raw.storageAfterSession || {};
console.log('localStorage total bytes:', st.lsBytes);
console.log('localStorage:', JSON.stringify(st.localStorage, null, 2));
console.log('sessionStorage:', JSON.stringify(st.sessionStorage, null, 2));
console.log('IDB dbs:', JSON.stringify(st.idb?.dbs));
console.log('IDB kv count:', st.idb?.kvEntries?.length, 'totalBytes:', fmtKB(st.idb?.totalKvBytes || 0));
for (const e of (st.idb?.kvEntries || []).slice(0, 20)) {
  console.log(`  ${fmtKB(e.bytes).padStart(9)} | rev:${e.sliceRev ?? '-'} posted:${e.isPosted} | ${e.build} | ${e.key}`);
}
console.log('SW:', JSON.stringify(st.sw));
console.log('Cache API:', JSON.stringify(st.cacheApi));

console.log('\n=== WEBSOCKETS ===');
console.log('Before reload:', JSON.stringify(raw.websocketsBeforeReload, null, 2));
console.log('After reload:', JSON.stringify(raw.websocketsAfterReload, null, 2));

console.log('\n=== HEADERS & COMPRESSION (cold_unauth static sample) ===');
const staticReqs = reqs.filter(r => r.phase === 'cold_unauth' && ['html', 'js', 'css'].includes(r.kind));
const noEnc = staticReqs.filter(r => !r.headers['content-encoding'] && (r.encodedBytes || 0) > 1024);
console.log(`cold_unauth html/js/css: total=${staticReqs.length}, totalBytes=${fmtKB(staticReqs.reduce((s, r) => s + (r.encodedBytes || 0), 0))}, without content-encoding (>1KB)=${noEnc.length}`);
const ccCounts = {};
const encCounts = {};
for (const r of staticReqs) {
  const cc = r.headers['cache-control'] || '(none)';
  const en = r.headers['content-encoding'] || '(none)';
  ccCounts[cc] = (ccCounts[cc] || 0) + 1;
  encCounts[en] = (encCounts[en] || 0) + 1;
}
console.log('Cache-Control counts:', ccCounts);
console.log('Content-Encoding counts:', encCounts);
console.log('Top 12 largest cold_unauth assets:');
for (const r of [...staticReqs].sort((a, b) => (b.encodedBytes || 0) - (a.encodedBytes || 0)).slice(0, 12)) {
  console.log(`  ${fmtKB(r.encodedBytes).padStart(9)} | ${String(r.durationMs || 0).padStart(4)}ms | enc:${r.headers['content-encoding'] || '-'} | cc:${r.headers['cache-control'] || '-'} | ${r.url}`);
}

const warmStatic = reqs.filter(r => r.phase === 'warm_reload' && ['html', 'js', 'css', 'img', 'json'].includes(r.kind));
console.log(`\nwarm_reload static: total=${warmStatic.length}, fromSW=${warmStatic.filter(r => r.fromServiceWorker).length}, fromDisk=${warmStatic.filter(r => r.fromDiskCache).length}, status304=${warmStatic.filter(r => r.status === 304).length}, totalBytes=${fmtKB(warmStatic.reduce((s, r) => s + (r.encodedBytes || 0), 0))}`);

console.log('\n=== CONSOLE / PAGE ERRORS ===');
console.log('Page errors:', JSON.stringify(raw.pageErrors, null, 2));
console.log('Console warnings/errors (deduped):');
const cm = {};
for (const m of raw.consoleMsgs || []) {
  const k = `${m.type}: ${m.text}`;
  cm[k] = (cm[k] || 0) + 1;
}
for (const [k, c] of Object.entries(cm).slice(0, 30)) console.log(`  x${c} ${k}`);

console.log('\n=== FAILED / NON-2XX REQUESTS ===');
const bad = reqs.filter(r => r.failed || (r.status && r.status >= 400));
console.log(`Total failed or >=400: ${bad.length}`);
for (const r of bad.slice(0, 30)) {
  console.log(`  [${r.phase}] ${r.method} ${r.status || 'ERR'} failed:${r.failed} canceled:${r.canceled} ${r.errorText} | ${r.url}`);
}

fs.writeFileSync('audit/_data/view-metrics.json', JSON.stringify(viewRows, null, 2));
