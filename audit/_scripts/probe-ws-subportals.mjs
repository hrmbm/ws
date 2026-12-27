import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE_URL = 'http://127.0.0.1:3000/';
const AUDIT_USER = process.env.AUDIT_USER || '';
const AUDIT_PIN = process.env.AUDIT_PIN || '';
const CHROME_PATH = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  await page.addInitScript(() => {
    window.__wsLog = { sent: [], recv: [], joins: [] };
    const Orig = window.WebSocket;
    window.WebSocket = function(url, protocols) {
      const ws = protocols ? new Orig(url, protocols) : new Orig(url);
      const origSend = ws.send.bind(ws);
      ws.send = (data) => {
        try {
          const p = typeof data === 'string' ? JSON.parse(data) : null;
          if (Array.isArray(p)) {
            const [, , topic, event, payload] = p;
            if (event === 'phx_join') {
              window.__wsLog.joins.push({
                topic,
                tables: (payload?.config?.postgres_changes || []).map(c => `${c.event}:${c.schema || 'public'}.${c.table}`),
                broadcast: Boolean(payload?.config?.broadcast),
                presence: Boolean(payload?.config?.presence),
              });
            }
            window.__wsLog.sent.push({ topic, event });
          } else if (p) {
            window.__wsLog.sent.push({ topic: p.topic, event: p.event });
          }
        } catch {}
        return origSend(data);
      };
      ws.addEventListener('message', (ev) => {
        try {
          const p = typeof ev.data === 'string' ? JSON.parse(ev.data) : null;
          if (Array.isArray(p)) {
            const [, , topic, event, payload] = p;
            if (event === 'phx_reply') {
              const tableStatuses = (payload?.response?.postgres_changes || []).map(c => ({ table: c.table, id: c.id }));
              window.__wsLog.recv.push({ topic, event, status: payload?.status, postgresChangesCount: tableStatuses.length, tables: tableStatuses.map(t => t.table), reason: payload?.response?.reason || '' });
            } else {
              window.__wsLog.recv.push({ topic, event, status: payload?.status || '' });
            }
          }
        } catch {}
      });
      return ws;
    };
    window.WebSocket.prototype = Orig.prototype;
    Object.assign(window.WebSocket, Orig);
  });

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
  await sleep(4500);
  const wsLog = await page.evaluate(() => window.__wsLog);
  // Also probe public portals /apply/, /form/, /disc/ load times + asset versions
  const subportals = {};
  for (const p of ['pa/', 'apply/', 'form/', 'disc/', 'reholz/apply/']) {
    const t0 = Date.now();
    const res = await page.goto(BASE_URL + p, { waitUntil: 'load', timeout: 25000 }).catch(e => ({ status: () => -1, err: e.message }));
    await sleep(1200);
    const info = await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0];
      const resources = performance.getEntriesByType('resource');
      const totalTransfer = resources.reduce((s, r) => s + (r.transferSize || 0), 0);
      return {
        title: document.title,
        metaAssetVer: document.querySelector('meta[name="pk-asset-version"]')?.content || '',
        metaBuild: document.querySelector('meta[name="pk-static-build"]')?.content || '',
        dcl: n ? Math.round(n.domContentLoadedEventEnd) : 0,
        load: n ? Math.round(n.loadEventEnd) : 0,
        reqCount: resources.length,
        transferKB: +(totalTransfer / 1024).toFixed(1),
        scriptsWithV: [...document.querySelectorAll('script[src]')].filter(s => s.src.includes('?v=')).length,
        scriptsTotal: document.querySelectorAll('script[src]').length,
      };
    }).catch(() => ({}));
    subportals[p] = { status: typeof res.status === 'function' ? res.status() : -1, wallMs: Date.now() - t0, ...info };
  }

  fs.writeFileSync('audit/_data/ws-and-subportals.json', JSON.stringify({ wsLog, subportals }, null, 2));
  await browser.close();
  console.log('SAVED ws-and-subportals.json');
  console.log('JOINS:', JSON.stringify(wsLog.joins, null, 2));
  console.log('RECV replies:', JSON.stringify(wsLog.recv.filter(r => r.event === 'phx_reply'), null, 2));
  console.log('SUBPORTALS:', JSON.stringify(subportals, null, 2));
}
run().catch(e => { console.error(e); process.exit(1); });
