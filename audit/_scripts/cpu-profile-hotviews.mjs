import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE_URL = process.env.AUDIT_BASE_URL || 'http://127.0.0.1:3000/';
const AUDIT_USER = process.env.AUDIT_USER || '';
const AUDIT_PIN = process.env.AUDIT_PIN || '';
const CHROME_PATH = process.env.AUDIT_CHROME || '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

if (!AUDIT_USER || !AUDIT_PIN) {
  console.error('Missing AUDIT_USER or AUDIT_PIN');
  process.exit(1);
}

const TARGET_VIEWS = [
  'attendanceReport',
  'mealAllowanceReport',
  'attendanceUpload',
  'tracking',
  'stage1',
  'stage2',
  'performanceAppraisal',
  'attendanceStaffManagement',
  'invited',
  'print',
  'attendanceStaffLeave',
  'driverChecksheetReport',
  'contracts',
  'stationeryStock',
];

function summarizeProfile(profile) {
  if (!profile || !profile.nodes || !profile.samples) return { totalMs: 0, topSelf: [], topTotal: [] };
  const nodeMap = new Map();
  for (const n of profile.nodes) nodeMap.set(n.id, n);
  const selfUs = new Map();
  const totalUs = new Map();
  const deltas = profile.timeDeltas || [];
  let sumUs = 0;

  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i];
    const dt = deltas[i] > 0 ? deltas[i] : 0;
    sumUs += dt;
    selfUs.set(id, (selfUs.get(id) || 0) + dt);
  }

  // Build parent map for inclusive time
  const parentMap = new Map();
  for (const n of profile.nodes) {
    for (const c of n.children || []) parentMap.set(c, n.id);
  }
  for (const [id, dt] of selfUs.entries()) {
    const seen = new Set();
    let cur = id;
    while (cur != null && !seen.has(cur)) {
      seen.add(cur);
      totalUs.set(cur, (totalUs.get(cur) || 0) + dt);
      cur = parentMap.get(cur);
    }
  }

  const label = (n) => {
    const cf = n.callFrame || {};
    const fn = cf.functionName || '(anonymous)';
    let url = cf.url || '';
    try { url = url.replace(BASE_URL, '/'); } catch {}
    if (url.length > 70) url = '...' + url.slice(-67);
    const line = (cf.lineNumber ?? -1) + 1;
    const col = (cf.columnNumber ?? -1) + 1;
    return { fn, url, line, col };
  };

  const agg = (map) => {
    const byKey = new Map();
    for (const [id, us] of map.entries()) {
      const n = nodeMap.get(id);
      if (!n) continue;
      const l = label(n);
      if (['(root)', '(program)', '(idle)'].includes(l.fn)) continue;
      const k = `${l.fn} @ ${l.url}:${l.line}`;
      byKey.set(k, { ...l, us: (byKey.get(k)?.us || 0) + us });
    }
    return [...byKey.values()]
      .sort((a, b) => b.us - a.us)
      .slice(0, 12)
      .map(x => ({ fn: x.fn, loc: `${x.url}:${x.line}:${x.col}`, ms: +(x.us / 1000).toFixed(1) }));
  };

  const gcUs = [...selfUs.entries()].filter(([id]) => nodeMap.get(id)?.callFrame?.functionName === '(garbage collector)').reduce((s, [, u]) => s + u, 0);
  const idleUs = [...selfUs.entries()].filter(([id]) => nodeMap.get(id)?.callFrame?.functionName === '(idle)').reduce((s, [, u]) => s + u, 0);
  const progUs = [...selfUs.entries()].filter(([id]) => nodeMap.get(id)?.callFrame?.functionName === '(program)').reduce((s, [, u]) => s + u, 0);

  return {
    totalProfileMs: +(sumUs / 1000).toFixed(1),
    idleMs: +(idleUs / 1000).toFixed(1),
    programNativeMs: +(progUs / 1000).toFixed(1),
    gcMs: +(gcUs / 1000).toFixed(1),
    activeJsMs: +((sumUs - idleUs) / 1000).toFixed(1),
    topSelf: agg(selfUs),
    topTotal: agg(totalUs),
  };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Network.enable');

  const inflight = new Set();
  const lastReqEnd = { t: 0, count: 0 };
  cdp.on('Network.requestWillBeSent', (e) => {
    if (!/^data:|^blob:/.test(e.request.url)) {
      inflight.add(e.requestId);
      lastReqEnd.count++;
    }
  });
  cdp.on('Network.loadingFinished', (e) => { inflight.delete(e.requestId); lastReqEnd.t = Date.now(); });
  cdp.on('Network.loadingFailed', (e) => { inflight.delete(e.requestId); lastReqEnd.t = Date.now(); });

  await page.goto(BASE_URL, { waitUntil: 'load', timeout: 30000 });
  await sleep(1000);
  await page.fill('#login-user', AUDIT_USER);
  await page.fill('#login-pin', AUDIT_PIN);
  await page.click('#login-form button[type="submit"]');
  for (let i = 0; i < 60; i++) {
    const ok = await page.evaluate(() => !document.querySelector('#login-view')?.classList.contains('hidden') && document.querySelectorAll('#admin-nav [data-view]').length > 0).catch(() => false);
    if (ok) break;
    await sleep(400);
  }
  await sleep(2500);

  // Measure warm-ish / first-visit CPU profile per hot view with tight settle detection
  const out = {};
  for (const v of TARGET_VIEWS) {
    inflight.clear();
    lastReqEnd.t = 0;
    lastReqEnd.count = 0;
    const t0 = Date.now();
    await cdp.send('Profiler.start');
    const clicked = await page.evaluate((vv) => {
      const btn = document.querySelector(`#admin-nav [data-view="${vv}"]`);
      if (!btn) return false;
      btn.click();
      return true;
    }, v);
    if (!clicked) {
      await cdp.send('Profiler.stop');
      continue;
    }
    // Wait until at least 150ms passes AND no inflight reqs for 300ms (max 10s)
    let quietSince = 0;
    while (Date.now() - t0 < 10000) {
      await sleep(80);
      if (inflight.size === 0 && Date.now() - t0 > 200) {
        if (!quietSince) quietSince = Date.now();
        if (Date.now() - quietSince >= 350) break;
      } else {
        quietSince = 0;
      }
    }
    const { profile } = await cdp.send('Profiler.stop');
    const wallActiveMs = (lastReqEnd.t > t0 ? lastReqEnd.t : Date.now()) - t0;
    const summary = summarizeProfile(profile);
    out[v] = { view: v, reqCount: lastReqEnd.count, settleMs: Date.now() - t0 - 350, lastNetEndMs: lastReqEnd.t > t0 ? lastReqEnd.t - t0 : 0, wallActiveMs, ...summary };
    console.log(`CPU ${v.padEnd(26)} | req:${String(lastReqEnd.count).padStart(2)} | active:${String(summary.activeJsMs).padStart(6)}ms prog:${String(summary.programNativeMs).padStart(5)}ms gc:${String(summary.gcMs).padStart(4)}ms | topSelf: ${summary.topSelf[0]?.fn} @ ${summary.topSelf[0]?.loc} (${summary.topSelf[0]?.ms}ms)`);
  }

  fs.writeFileSync('audit/_data/cpu-profiles.json', JSON.stringify(out, null, 2));
  await browser.close();
  console.log('DONE saved audit/_data/cpu-profiles.json');
}

run().catch(e => { console.error(e); process.exit(1); });
