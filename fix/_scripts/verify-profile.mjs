import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE_URL = process.env.AUDIT_BASE_URL || 'http://127.0.0.1:3000/';
const AUDIT_USER = process.env.AUDIT_USER || '';
const AUDIT_PIN = process.env.AUDIT_PIN || '';
const CHROME_PATH = process.env.AUDIT_CHROME || '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const OUT_DIR = path.join(process.cwd(), 'fix', '_data');
fs.mkdirSync(OUT_DIR, { recursive: true });

if (!AUDIT_USER || !AUDIT_PIN) {
  console.error('Missing AUDIT_USER or AUDIT_PIN env vars');
  process.exit(1);
}

function redactUrl(raw = '') {
  try {
    const u = new URL(raw);
    const keepParams = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (/token|key|secret|pin|password|auth|sig|email/i.test(k)) {
        keepParams.push(`${k}=[REDACTED]`);
      } else {
        const val = v.length > 60 ? v.slice(0, 57) + '...' : v;
        keepParams.push(`${k}=${val}`);
      }
    }
    return `${u.origin}${u.pathname}${keepParams.length ? '?' + keepParams.join('&') : ''}`;
  } catch {
    return String(raw || '').slice(0, 120);
  }
}

function classifyReq(url = '') {
  if (/\/functions\/v1\//.test(url)) return 'edge_fn';
  if (/\/rest\/v1\/rpc\//.test(url)) return 'supabase_rpc';
  if (/\/rest\/v1\//.test(url)) return 'supabase_rest';
  if (/\/auth\/v1\//.test(url)) return 'supabase_auth';
  if (/\/storage\/v1\//.test(url)) return 'supabase_storage';
  if (/\/api\//.test(url)) return 'express_api';
  if (/version\.json/.test(url)) return 'version_json';
  if (/\.js(\?|$)/.test(url)) return 'js';
  if (/\.css(\?|$)/.test(url)) return 'css';
  if (/\.(png|jpg|jpeg|svg|webp|ico)(\?|$)/.test(url)) return 'img';
  if (/\.json(\?|$)|webmanifest/.test(url)) return 'json';
  if (/^http:\/\/127\.0\.0\.1:3000\/($|\?|pa\/|apply\/|form\/|disc\/)/.test(url)) return 'html';
  return 'other';
}

function reqKey(url = '', method = 'GET') {
  try {
    const u = new URL(url);
    return `${method} ${u.host}${u.pathname}`;
  } catch {
    return `${method} ${url}`;
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function cdpToMap(metrics = []) {
  const m = {};
  for (const x of metrics) m[x.name] = x.value;
  return m;
}

function diffCdp(before, after) {
  const keys = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount', 'JSHeapUsedSize', 'JSHeapTotalSize', 'Nodes', 'JSEventListeners'];
  const out = {};
  for (const k of keys) {
    out[k] = {
      before: before[k] ?? 0,
      after: after[k] ?? 0,
      delta: Math.round(((after[k] ?? 0) - (before[k] ?? 0)) * 10000) / 10000,
    };
  }
  return out;
}

const isSilent = (url) => /data:|^blob:/.test(url);

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Network.enable');

  // Inject LongTask observer + WebSocket capture (no sensitive payload logging)
  await page.addInitScript(() => {
    window.__auditLongTasks = [];
    window.__auditWs = [];
    try {
      const po = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          window.__auditLongTasks.push({
            startTime: Math.round(e.startTime),
            duration: Math.round(e.duration),
            name: e.name,
            attr: (e.attribution || []).map(a => a.containerName || a.name || '').filter(Boolean).slice(0, 2)
          });
        }
      });
      po.observe({ type: 'longtask', buffered: true });
    } catch {}
    const OrigWS = window.WebSocket;
    if (OrigWS) {
      window.WebSocket = function(url, protocols) {
        const ws = protocols ? new OrigWS(url, protocols) : new OrigWS(url);
        const rec = {
          url: String(url || '').replace(/apikey=[^&]+/gi, 'apikey=[REDACTED]').replace(/token=[^&]+/gi, 'token=[REDACTED]'),
          openedAt: Math.round(performance.now()),
          state: 'connecting',
          sentCount: 0,
          recvCount: 0,
          topics: [],
          events: [],
          errors: 0,
          closedAt: null,
          closeCode: null,
        };
        window.__auditWs.push(rec);
        const origSend = ws.send.bind(ws);
        ws.send = (data) => {
          rec.sentCount++;
          try {
            const p = typeof data === 'string' ? JSON.parse(data) : null;
            if (p?.topic && !rec.topics.includes(p.topic)) rec.topics.push(p.topic);
            if (p?.event === 'phx_join' && p?.payload?.config?.postgres_changes) {
              rec.events.push({
                topic: p.topic,
                tables: p.payload.config.postgres_changes.map(c => `${c.event}:${c.schema || 'public'}.${c.table}`)
              });
            }
          } catch {}
          return origSend(data);
        };
        ws.addEventListener('open', () => { rec.state = 'open'; });
        ws.addEventListener('message', () => { rec.recvCount++; });
        ws.addEventListener('error', () => { rec.errors++; });
        ws.addEventListener('close', (ev) => { rec.state = 'closed'; rec.closedAt = Math.round(performance.now()); rec.closeCode = ev.code; });
        return ws;
      };
      window.WebSocket.prototype = OrigWS.prototype;
      Object.assign(window.WebSocket, OrigWS);
    }
  });

  // Track requests per phase
  let activePhase = 'cold_unauth';
  const reqMap = new Map();
  const requests = [];
  const consoleMsgs = [];
  const pageErrors = [];

  cdp.on('Network.responseReceived', (ev) => {
    const r = reqMap.get(ev.requestId);
    if (!r) return;
    r.status = ev.response.status;
    r.mimeType = ev.response.mimeType;
    r.fromDiskCache = Boolean(ev.response.fromDiskCache);
    r.fromServiceWorker = Boolean(ev.response.fromServiceWorker);
    r.protocol = ev.response.protocol || '';
    const hdr = {};
    for (const [k, v] of Object.entries(ev.response.headers || {})) {
      const lk = k.toLowerCase();
      if (['cache-control', 'content-encoding', 'content-length', 'etag', 'x-cache', 'age', 'cf-cache-status', 'server'].includes(lk)) {
        hdr[lk] = String(v);
      }
    }
    r.headers = hdr;
  });

  cdp.on('Network.loadingFinished', (ev) => {
    const r = reqMap.get(ev.requestId);
    if (!r) return;
    r.encodedBytes = ev.encodedDataLength || 0;
    r.endAt = Date.now();
    r.durationMs = r.endAt - r.startAt;
    r.finished = true;
  });

  cdp.on('Network.loadingFailed', (ev) => {
    const r = reqMap.get(ev.requestId);
    if (!r) return;
    r.failed = true;
    r.canceled = Boolean(ev.canceled);
    r.errorText = ev.errorText || '';
    r.endAt = Date.now();
    r.durationMs = r.endAt - r.startAt;
  });

  cdp.on('Network.requestWillBeSent', (ev) => {
    const url = ev.request.url;
    if (isSilent(url)) return;
    const item = {
      id: ev.requestId,
      phase: activePhase,
      method: ev.request.method,
      kind: classifyReq(url),
      key: reqKey(url, ev.request.method),
      url: redactUrl(url),
      startAt: Date.now(),
      relMs: 0,
      endAt: null,
      durationMs: null,
      status: null,
      encodedBytes: 0,
      fromDiskCache: false,
      fromServiceWorker: false,
      headers: {},
      failed: false,
      canceled: false,
      errorText: '',
      finished: false,
      initiator: ev.initiator?.type || '',
    };
    reqMap.set(ev.requestId, item);
    requests.push(item);
  });

  page.on('console', msg => {
    if (['error', 'warning'].includes(msg.type())) {
      const text = msg.text()
        .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]')
        .replace(/sb_(publishable|secret)_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]')
        .slice(0, 260);
      consoleMsgs.push({ phase: activePhase, type: msg.type(), text });
    }
  });
  page.on('pageerror', err => {
    pageErrors.push({ phase: activePhase, text: String(err?.message || err).slice(0, 260) });
  });

  async function waitForNetworkSettle(idleMs = 1200, maxMs = 15000) {
    const t0 = Date.now();
    let lastActivity = Date.now();
    while (Date.now() - t0 < maxMs) {
      const active = [...reqMap.values()].filter(r => r.phase === activePhase && !r.finished && !r.failed && r.kind !== 'other');
      if (active.length > 0) {
        lastActivity = Date.now();
      } else if (Date.now() - lastActivity >= idleMs) {
        break;
      }
      await sleep(150);
    }
  }

  async function popLongTasks() {
    return await page.evaluate(() => {
      const arr = window.__auditLongTasks.slice();
      window.__auditLongTasks.length = 0;
      return arr;
    }).catch(() => []);
  }

  async function getStorageReport() {
    return await page.evaluate(async () => {
      const ls = [];
      let lsBytes = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || '';
        const b = v.length * 2;
        lsBytes += b;
        ls.push({ key: /auth-token/i.test(k) ? k + ' (auth)' : k, bytes: b, chars: v.length });
      }
      const ss = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        const v = sessionStorage.getItem(k) || '';
        ss.push({ key: k, bytes: v.length * 2 });
      }
      let idbInfo = { dbs: [], kvEntries: [], totalKvBytes: 0, error: '' };
      try {
        if (indexedDB.databases) {
          idbInfo.dbs = (await indexedDB.databases()).map(d => ({ name: d.name, version: d.version }));
        }
        await new Promise((resolve) => {
          const req = indexedDB.open('hrga-workspace-cache-db');
          req.onerror = () => { idbInfo.error = 'open_failed'; resolve(); };
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('kv')) { db.close(); resolve(); return; }
            const tx = db.transaction('kv', 'readonly');
            const store = tx.objectStore('kv');
            const keysReq = store.getAllKeys();
            keysReq.onsuccess = () => {
              const keys = keysReq.result || [];
              let remaining = keys.length;
              if (!remaining) { db.close(); resolve(); return; }
              for (const k of keys) {
                const g = store.get(k);
                g.onsuccess = () => {
                  const val = g.result;
                  let approxBytes = 0;
                  try { approxBytes = JSON.stringify(val).length; } catch {}
                  idbInfo.totalKvBytes += approxBytes;
                  idbInfo.kvEntries.push({
                    key: String(k),
                    bytes: approxBytes,
                    build: val?.build || '',
                    schema: val?.schema ?? null,
                    savedAt: val?.savedAt ? new Date(val.savedAt).toISOString() : '',
                    sliceRev: val?.sliceRev ?? null,
                    isPosted: Boolean(val?.isPosted)
                  });
                  if (--remaining === 0) { db.close(); resolve(); }
                };
                g.onerror = () => { if (--remaining === 0) { db.close(); resolve(); } };
              }
            };
            keysReq.onerror = () => { db.close(); resolve(); };
          };
        });
        idbInfo.kvEntries.sort((a, b) => b.bytes - a.bytes);
      } catch (e) {
        idbInfo.error = String(e?.message || e);
      }
      let swInfo = { controlled: Boolean(navigator.serviceWorker?.controller), regs: [] };
      try {
        const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
        swInfo.regs = regs.map(r => ({ scope: r.scope, active: r.active?.state || '', scriptURL: r.active?.scriptURL || '' }));
      } catch {}
      let cacheApi = [];
      try {
        const names = await caches.keys();
        for (const n of names) {
          const c = await caches.open(n);
          const ks = await c.keys();
          cacheApi.push({ name: n, count: ks.length });
        }
      } catch {}
      return { localStorage: ls.sort((a, b) => b.bytes - a.bytes), lsBytes, sessionStorage: ss, idb: idbInfo, sw: swInfo, cacheApi };
    }).catch(e => ({ error: String(e?.message || e) }));
  }

  function summarizePhase(phaseName, wallMs, cdpDiff, longTasks) {
    const items = requests.filter(r => r.phase === phaseName);
    const totalBytes = items.reduce((s, r) => s + (r.encodedBytes || 0), 0);
    const byKind = {};
    for (const r of items) {
      byKind[r.kind] = byKind[r.kind] || { count: 0, bytes: 0, totalMs: 0, maxMs: 0, failed: 0, sw: 0, disk: 0 };
      const b = byKind[r.kind];
      b.count++;
      b.bytes += r.encodedBytes || 0;
      b.totalMs += r.durationMs || 0;
      if ((r.durationMs || 0) > b.maxMs) b.maxMs = r.durationMs || 0;
      if (r.failed) b.failed++;
      if (r.fromServiceWorker) b.sw++;
      if (r.fromDiskCache) b.disk++;
    }
    const keyCounts = {};
    for (const r of items) keyCounts[r.key] = (keyCounts[r.key] || 0) + 1;
    const duplicates = Object.entries(keyCounts).filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]);
    const slowest = [...items]
      .filter(r => (r.durationMs || 0) > 0)
      .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
      .slice(0, 8)
      .map(r => ({ kind: r.kind, method: r.method, status: r.status, ms: r.durationMs, bytes: r.encodedBytes, url: r.url, sw: r.fromServiceWorker, disk: r.fromDiskCache }));
    return {
      phase: phaseName,
      wallMs,
      reqCount: items.length,
      failedCount: items.filter(r => r.failed).length,
      canceledCount: items.filter(r => r.canceled).length,
      totalBytes,
      byKind,
      duplicates,
      slowest,
      longTaskCount: longTasks.length,
      longTaskTotalMs: longTasks.reduce((s, t) => s + t.duration, 0),
      longTaskMaxMs: longTasks.reduce((m, t) => Math.max(m, t.duration), 0),
      cdp: cdpDiff,
    };
  }

  const results = { meta: { baseUrl: BASE_URL, startedAt: new Date().toISOString() }, phases: {} };

  // 1) COLD UNAUTH LOAD
  console.log('[1/6] Cold unauthenticated load...');
  activePhase = 'cold_unauth';
  const c0 = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
  const tCold0 = Date.now();
  await page.goto(BASE_URL, { waitUntil: 'load', timeout: 30000 });
  await waitForNetworkSettle(1200, 10000);
  const coldWall = Date.now() - tCold0;
  const c1 = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
  const navTimingCold = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const paints = Object.fromEntries(performance.getEntriesByType('paint').map(p => [p.name, Math.round(p.startTime)]));
    return n ? {
      ttfb: Math.round(n.responseStart - n.requestStart),
      domContentLoaded: Math.round(n.domContentLoadedEventEnd),
      loadEvent: Math.round(n.loadEventEnd),
      domInteractive: Math.round(n.domInteractive),
      transferSize: n.transferSize,
      paints
    } : { paints };
  });
  results.phases.cold_unauth = {
    ...summarizePhase('cold_unauth', coldWall, diffCdp(c0, c1), await popLongTasks()),
    navTiming: navTimingCold
  };

  // 2) LOGIN & BOOTSTRAP DASHBOARD
  console.log('[2/6] Logging in & measuring dashboard bootstrap...');
  activePhase = 'login_bootstrap';
  const l0 = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
  const tLogin0 = Date.now();
  await page.fill('#login-user', AUDIT_USER);
  await page.fill('#login-pin', AUDIT_PIN);
  await page.click('#login-form button[type="submit"]');
  let loginOk = false;
  let loginErrorText = '';
  for (let i = 0; i < 60; i++) {
    const st = await page.evaluate(() => {
      const shell = document.querySelector('#admin-shell, .admin-shell, main.shell, #shell');
      const err = document.querySelector('#login-error')?.textContent?.trim() || '';
      const navCount = document.querySelectorAll('#admin-nav [data-view]').length;
      const loginVisible = !document.querySelector('#login-view')?.classList.contains('hidden');
      return { err, navCount, loginVisible, hasShell: Boolean(shell && !shell.classList.contains('hidden')) };
    }).catch(() => ({}));
    if (!st.loginVisible && st.navCount > 0) { loginOk = true; break; }
    if (st.err && !/checking/i.test(st.err)) { loginErrorText = st.err; break; }
    await sleep(500);
  }
  const timeToShellMs = Date.now() - tLogin0;
  if (!loginOk) {
    results.loginError = loginErrorText || 'login_timeout';
    console.error('LOGIN FAILED:', results.loginError);
    results.consoleMsgs = consoleMsgs;
    results.pageErrors = pageErrors;
    fs.writeFileSync(path.join(OUT_DIR, 'runtime-after.json'), JSON.stringify(results, null, 2));
    await browser.close();
    process.exit(2);
  }
  await waitForNetworkSettle(1800, 25000);
  const loginWall = Date.now() - tLogin0;
  const l1 = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
  results.phases.login_bootstrap = {
    ...summarizePhase('login_bootstrap', loginWall, diffCdp(l0, l1), await popLongTasks()),
    timeToShellMs,
    loginOk
  };

  // Discover all menus in #admin-nav
  const menus = await page.evaluate(() => {
    return [...document.querySelectorAll('#admin-nav [data-view]')].map(el => ({
      view: el.getAttribute('data-view'),
      label: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60),
      hidden: Boolean(el.closest('.hidden')),
      group: el.closest('.nav-group, .accordion, section')?.querySelector('.nav-group-title, button.accordion-toggle, h3')?.textContent?.trim()?.slice(0, 40) || ''
    }));
  });
  results.menus = menus;
  console.log(`Discovered ${menus.length} menu views in #admin-nav`);

  // 3) FIRST PASS (COLD) ACROSS EVERY VIEW
  console.log('[3/6] Cold pass across all views...');
  results.viewsCold = [];
  for (const m of menus) {
    const view = m.view;
    if (!view || view === 'dashboard') continue;
    activePhase = `view_cold:${view}`;
    const b = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
    const t0 = Date.now();
    // Make sure parent accordion is expanded if needed, or trigger click directly
    const clicked = await page.evaluate((v) => {
      const btn = document.querySelector(`#admin-nav [data-view="${v}"]`);
      if (!btn) return false;
      btn.click();
      return true;
    }, view);
    if (!clicked) continue;
    await sleep(300);
    await waitForNetworkSettle(1100, 15000);
    const wall = Date.now() - t0;
    const a = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
    const domInfo = await page.evaluate(() => {
      const content = document.querySelector('#content, #admin-content, main') || document.body;
      return {
        rows: content.querySelectorAll('tbody tr').length,
        tables: content.querySelectorAll('table').length,
        inputs: content.querySelectorAll('input,select,textarea').length,
        contentChars: (content.innerHTML || '').length
      };
    }).catch(() => ({}));
    const s = summarizePhase(activePhase, wall, diffCdp(b, a), await popLongTasks());
    s.view = view;
    s.label = m.label;
    s.domInfo = domInfo;
    results.viewsCold.push(s);
    console.log(`  cold ${view.padEnd(28)} ${String(wall).padStart(5)}ms | req:${String(s.reqCount).padStart(2)} | ${(s.totalBytes/1024).toFixed(0).padStart(5)}KB | LT:${s.longTaskTotalMs}ms | rows:${domInfo.rows}`);
  }
  fs.writeFileSync(path.join(OUT_DIR, 'runtime-after.json'), JSON.stringify(results, null, 2));

  // 4) WARM PASS ACROSS EVERY VIEW
  console.log('[4/6] Warm pass across all views...');
  results.viewsWarm = [];
  for (const m of menus) {
    const view = m.view;
    if (!view || view === 'dashboard') continue;
    activePhase = `view_warm:${view}`;
    const b = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
    const t0 = Date.now();
    await page.evaluate((v) => {
      document.querySelector(`#admin-nav [data-view="${v}"]`)?.click();
    }, view);
    await sleep(200);
    await waitForNetworkSettle(500, 8000);
    const wall = Date.now() - t0;
    const a = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
    const s = summarizePhase(activePhase, wall, diffCdp(b, a), await popLongTasks());
    s.view = view;
    s.label = m.label;
    results.viewsWarm.push(s);
  }
  console.log(`  warm pass done (${results.viewsWarm.length} views)`);
  fs.writeFileSync(path.join(OUT_DIR, 'runtime-after.json'), JSON.stringify(results, null, 2));

  // 5) MEMORY & LISTENER LEAK STRESS (3 cycles across top 5 heaviest cold views)
  const topViews = [...results.viewsCold].sort((a, b) => (b.longTaskTotalMs * 2 + b.wallMs) - (a.longTaskTotalMs * 2 + a.wallMs)).slice(0, 5).map(v => v.view);
  console.log('[5/6] Memory/listener leak stress (3 cycles) across:', topViews.join(', '));
  results.leakCycles = [];
  for (let cycle = 1; cycle <= 3; cycle++) {
    const cycleStart = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
    for (const v of topViews) {
      activePhase = `leak_c${cycle}:${v}`;
      await page.evaluate((vv) => document.querySelector(`#admin-nav [data-view="${vv}"]`)?.click(), v);
      await sleep(200);
      await waitForNetworkSettle(400, 5000);
    }
    const cycleEnd = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
    results.leakCycles.push({
      cycle,
      heapBeforeMB: Math.round((cycleStart.JSHeapUsedSize || 0) / 1048576 * 100) / 100,
      heapAfterMB: Math.round((cycleEnd.JSHeapUsedSize || 0) / 1048576 * 100) / 100,
      nodesBefore: cycleStart.Nodes || 0,
      nodesAfter: cycleEnd.Nodes || 0,
      listenersBefore: cycleStart.JSEventListeners || 0,
      listenersAfter: cycleEnd.JSEventListeners || 0,
    });
  }

  // 5b) RAPID NAVIGATION STRESS (click 5 views rapidly with 100ms gaps)
  console.log('[5b] Rapid navigation stress...');
  activePhase = 'rapid_nav';
  const tRap0 = Date.now();
  for (const v of topViews) {
    await page.evaluate((vv) => document.querySelector(`#admin-nav [data-view="${vv}"]`)?.click(), v);
    await sleep(100);
  }
  await waitForNetworkSettle(900, 10000);
  results.phases.rapid_nav = summarizePhase('rapid_nav', Date.now() - tRap0, {}, await popLongTasks());

  // 5c) Capture Storage/IDB/SW + WebSocket status before reload
  results.storageAfterSession = await getStorageReport();
  results.websocketsBeforeReload = await page.evaluate(() => window.__auditWs || []).catch(() => []);

  // 6) WARM RELOAD (already authenticated)
  console.log('[6/6] Warm reload / (authenticated)...');
  activePhase = 'warm_reload';
  const w0 = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
  const tWarm0 = Date.now();
  await page.reload({ waitUntil: 'load', timeout: 30000 });
  await sleep(600);
  await waitForNetworkSettle(1200, 18000);
  const warmWall = Date.now() - tWarm0;
  const w1 = cdpToMap((await cdp.send('Performance.getMetrics')).metrics);
  const navTimingWarm = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const paints = Object.fromEntries(performance.getEntriesByType('paint').map(p => [p.name, Math.round(p.startTime)]));
    return n ? {
      ttfb: Math.round(n.responseStart - n.requestStart),
      domContentLoaded: Math.round(n.domContentLoadedEventEnd),
      loadEvent: Math.round(n.loadEventEnd),
      domInteractive: Math.round(n.domInteractive),
      transferSize: n.transferSize,
      paints
    } : { paints };
  });
  results.phases.warm_reload = {
    ...summarizePhase('warm_reload', warmWall, diffCdp(w0, w1), await popLongTasks()),
    navTiming: navTimingWarm
  };
  results.websocketsAfterReload = await page.evaluate(() => window.__auditWs || []).catch(() => []);

  // 6b) Sub-portal /pa/ runtime check (reusing authenticated session)
  console.log('[6b] Sub-portal /pa/ check...');
  activePhase = 'subportal_pa';
  const tPa0 = Date.now();
  await page.goto(`${BASE_URL}pa/`, { waitUntil: 'load', timeout: 30000 });
  await waitForNetworkSettle(1200, 15000);
  results.phases.subportal_pa = {
    ...summarizePhase('subportal_pa', Date.now() - tPa0, {}, await popLongTasks()),
    metaAssetVer: await page.evaluate(() => document.querySelector('meta[name="pk-asset-version"]')?.content || '')
  };

  // Global Supabase summary across all phases
  const sbReqs = requests.filter(r => ['supabase_rpc', 'supabase_rest', 'supabase_auth', 'edge_fn', 'supabase_storage'].includes(r.kind));
  const sbByKey = {};
  for (const r of sbReqs) {
    sbByKey[r.key] = sbByKey[r.key] || { kind: r.kind, count: 0, totalBytes: 0, totalMs: 0, maxMs: 0, minMs: Infinity, failed: 0, statuses: {} };
    const b = sbByKey[r.key];
    b.count++;
    b.totalBytes += r.encodedBytes || 0;
    const d = r.durationMs || 0;
    b.totalMs += d;
    if (d > b.maxMs) b.maxMs = d;
    if (d < b.minMs) b.minMs = d;
    if (r.failed) b.failed++;
    const st = String(r.status || 'ERR');
    b.statuses[st] = (b.statuses[st] || 0) + 1;
  }
  results.supabaseSummary = Object.entries(sbByKey)
    .map(([key, v]) => ({ key, ...v, avgMs: Math.round(v.totalMs / v.count), minMs: v.minMs === Infinity ? 0 : v.minMs }))
    .sort((a, b) => b.totalMs - a.totalMs);

  results.totalRequests = requests.length;
  results.totalBytes = requests.reduce((s, r) => s + (r.encodedBytes || 0), 0);
  results.consoleMsgs = consoleMsgs.slice(0, 80);
  results.pageErrors = pageErrors.slice(0, 40);
  results.meta.finishedAt = new Date().toISOString();

  fs.writeFileSync(path.join(OUT_DIR, 'runtime-after.json'), JSON.stringify(results, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'requests-after.json'), JSON.stringify(requests, null, 2));

  await browser.close();
  console.log('DONE! Saved fix/_data/runtime-after.json and requests-after.json');
}

run().catch(err => {
  console.error('PROFILER FATAL:', err);
  process.exit(1);
});
