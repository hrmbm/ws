import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const BASE_URL = 'http://127.0.0.1:3000/';
const USER = process.env.AUDIT_USER || '';
const PIN = process.env.AUDIT_PIN || '';

async function measure(page, label, fn) {
  const reqs = [];
  const onReq = r => {
    const u = r.url();
    if (/supabase|127\.0\.0\.1/.test(u) && !/\.(css|png|jpg|svg|woff)/.test(u)) {
      let tag = '';
      if (r.method() === 'POST' && /rpc\/list_ops_domain_bundle/.test(u)) {
        try { tag = `(${JSON.parse(r.postData() || '{}').p_domain || ''})`; } catch {}
      }
      reqs.push({ method: r.method(), url: u.replace(/\?.*$/, '?…'), tag, t0: Date.now() });
    }
  };
  const onRes = r => {
    const u = r.url().replace(/\?.*$/, '?…');
    const hit = reqs.find(x => x.url === u && !x.ms);
    if (hit) {
      hit.ms = Date.now() - hit.t0;
      hit.status = r.status();
    }
  };
  page.on('request', onReq);
  page.on('response', onRes);
  await page.evaluate(() => { window.__lt = []; });
  const t0 = Date.now();
  await fn();
  await page.waitForTimeout(150);
  const wallMs = Date.now() - t0;
  const stats = await page.evaluate(() => ({
    ltTotal: (window.__lt || []).reduce((s, x) => s + x.dur, 0),
    ltMax: (window.__lt || []).reduce((m, x) => Math.max(m, x.dur), 0),
    ltCount: (window.__lt || []).length,
    nodes: document.querySelectorAll('*').length,
    rows: document.querySelectorAll('tbody tr').length,
    selects: document.querySelectorAll('select').length,
    inputs: document.querySelectorAll('input').length,
    kpis: [...document.querySelectorAll('.kpi-val')].map(el => el.textContent.trim()).slice(0, 4),
    dateFrom: document.querySelector('#ops-staff-date-from')?.value || null,
    dateTo: document.querySelector('#ops-staff-date-to')?.value || null,
    excPager: document.querySelector('#ops-att-exc-pager')?.textContent?.trim() || null
  }));
  page.off('request', onReq);
  page.off('response', onRes);
  const rpcReqs = reqs.filter(x => /supabase|reholz/.test(x.url) && x.method !== 'OPTIONS');
  console.log(`\n[${label}] wall=${wallMs}ms | LT=${Math.round(stats.ltTotal)}ms (max ${Math.round(stats.ltMax)}ms, n=${stats.ltCount}) | DOM=${stats.nodes} | rows=${stats.rows} | sel=${stats.selects} | inp=${stats.inputs}`);
  console.log(`  KPIs=${JSON.stringify(stats.kpis)} range=${stats.dateFrom}..${stats.dateTo} ${stats.excPager ? 'pager=' + stats.excPager : ''}`);
  if (rpcReqs.length) {
    console.log(`  Net (${rpcReqs.length}):`, rpcReqs.map(x => `${x.method} ${x.url.split('/').slice(-2).join('/')}${x.tag || ''} ${x.status || '?'} ${x.ms || '?'}ms`).join(' | '));
  } else {
    console.log('  Net: 0');
  }
  return { label, wallMs, stats, netCount: rpcReqs.length };
}

const waitIdle = async page => {
  await page.waitForFunction(() => {
    const tb = document.querySelector('#ops-staff-tbody');
    return !tb || tb.style.opacity !== '0.55';
  }, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(300);
};

async function run() {
  const CHROME_PATH = process.env.AUDIT_CHROME || '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__lt = [];
    try {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          window.__lt.push({ start: e.startTime, dur: e.duration });
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });

  await page.goto(BASE_URL, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await page.waitForSelector('#login-user', { timeout: 20000 });
  await page.fill('#login-user', USER);
  await page.fill('#login-pin', PIN);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#admin-nav', { timeout: 25000 });
  await page.waitForSelector('#admin-shell:not(.hidden)', { timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(1000);
  // Open Operations group if collapsed
  await page.evaluate(() => {
    for (const grp of document.querySelectorAll('.nav-group-body, .nav-sub-body, [aria-expanded="false"]')) {
      if (grp.classList?.contains('collapsed')) grp.classList.remove('collapsed');
    }
    for (const btn of document.querySelectorAll('.nav-group-toggle, .nav-parent')) {
      if (btn.getAttribute('aria-expanded') === 'false') btn.click();
    }
  });

  // 1) Attendance Upload cold
  await measure(page, '1. upload COLD', async () => {
    await page.click('[data-view="attendanceUpload"]');
    await page.waitForSelector('#ops-att-exc-tbody', { timeout: 20000 });
    await page.waitForTimeout(1000);
  });

  // 2) Attendance Upload exc next page
  const hasNext = await page.$('#ops-att-exc-pager [data-exc-nav="next"]:not([disabled])');
  if (hasNext) {
    await measure(page, '2. upload EXC PAGE NEXT', async () => {
      await page.click('#ops-att-exc-pager [data-exc-nav="next"]');
      await page.waitForTimeout(200);
    });
  }

  // 3) Attendance Management cold
  await measure(page, '3. staffMgmt COLD', async () => {
    await page.click('[data-view="attendanceStaffManagement"]');
    await page.waitForSelector('#ops-staff-tbody', { timeout: 20000 });
    await waitIdle(page);
    await page.waitForTimeout(800);
  });

  // 4) Switch Status ALL
  await measure(page, '4. staffMgmt status=ALL (1 day)', async () => {
    await page.selectOption('#ops-staff-status', 'ALL');
    await waitIdle(page);
    await page.waitForTimeout(600);
  });

  // 5) Prev day × 3
  for (let i = 1; i <= 3; i++) {
    await measure(page, `5.${i} staffMgmt PREV day #${i}`, async () => {
      await page.click('#ops-staff-focus-prev');
      await waitIdle(page);
      await page.waitForTimeout(400);
    });
  }

  // 6) Next day × 2 (back toward cached days!)
  for (let i = 1; i <= 2; i++) {
    await measure(page, `6.${i} staffMgmt NEXT day #${i}`, async () => {
      await page.click('#ops-staff-focus-next');
      await waitIdle(page);
      await page.waitForTimeout(400);
    });
  }

  // 7) 7-day range
  const curTo = await page.inputValue('#ops-staff-date-to');
  const d7 = new Date(curTo + 'T00:00:00Z');
  d7.setUTCDate(d7.getUTCDate() - 6);
  const from7 = d7.toISOString().slice(0, 10);
  await measure(page, `7. staffMgmt RANGE 7d (${from7}..${curTo})`, async () => {
    await page.fill('#ops-staff-date-from', from7);
    await page.dispatchEvent('#ops-staff-date-from', 'change');
    await waitIdle(page);
    await page.waitForTimeout(1000);
  });

  // 8) 30-day range (ALL)
  const d30 = new Date(curTo + 'T00:00:00Z');
  d30.setUTCDate(d30.getUTCDate() - 29);
  const from30 = d30.toISOString().slice(0, 10);
  await measure(page, `8. staffMgmt RANGE 30d (${from30}..${curTo})`, async () => {
    await page.fill('#ops-staff-date-from', from30);
    await page.dispatchEvent('#ops-staff-date-from', 'change');
    await waitIdle(page);
    await page.waitForTimeout(1200);
  });

  await browser.close();
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
