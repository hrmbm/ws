import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const IDLE_CLOSE_MS = 60_000;
const MAX_CONCURRENT_PAGES = 2;

let browserPromise = null;
let idleTimer = null;
let activeCount = 0;
const waitQueue = [];

function findExecutableInDir(rootDir, maxDepth = 4) {
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  const targets = new Set(['chrome-headless-shell', 'headless_shell', 'chrome', 'chromium']);
  const stack = [{ dir: rootDir, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    if (depth > maxDepth) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && targets.has(entry.name)) {
        try {
          fs.accessSync(fullPath, fs.constants.X_OK);
          return fullPath;
        } catch {}
      } else if (entry.isDirectory() || entry.isSymbolicLink()) {
        stack.push({ dir: fullPath, depth: depth + 1 });
      }
    }
  }
  return null;
}

export function resolveChromiumExecutable() {
  const envCandidates = [
    process.env.CHROME_EXECUTABLE_PATH,
    process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH
  ].filter(Boolean);
  for (const cand of envCandidates) {
    if (fs.existsSync(cand)) return cand;
  }

  const browserRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    '/ms-playwright',
    '/root/.cache/ms-playwright'
  ].filter(Boolean);
  for (const root of browserRoots) {
    const found = findExecutableInDir(root, 4);
    if (found) return found;
  }

  const sysCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable'
  ];
  for (const cand of sysCandidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function scheduleIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (activeCount > 0) return;
    const closing = browserPromise;
    browserPromise = null;
    if (closing) {
      closing.then(b => b.close().catch(() => {})).catch(() => {});
    }
  }, IDLE_CLOSE_MS);
  if (typeof idleTimer.unref === 'function') idleTimer.unref();
}

async function getBrowser() {
  if (browserPromise) {
    const existing = await browserPromise.catch(() => null);
    if (existing && existing.isConnected()) return existing;
    browserPromise = null;
  }
  const executablePath = resolveChromiumExecutable();
  if (!executablePath) {
    const err = new Error('Mesin render PDF server (Chromium) belum tersedia di environment ini.');
    err.statusCode = 501;
    throw err;
  }
  browserPromise = chromium.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--no-zygote'
    ]
  });
  try {
    const browser = await browserPromise;
    browser.on('disconnected', () => {
      browserPromise = null;
    });
    return browser;
  } catch (err) {
    browserPromise = null;
    throw err;
  }
}

function acquireSlot() {
  if (activeCount < MAX_CONCURRENT_PAGES) {
    activeCount++;
    return Promise.resolve();
  }
  return new Promise(resolve => {
    waitQueue.push(() => {
      activeCount++;
      resolve();
    });
  });
}

function releaseSlot() {
  activeCount = Math.max(0, activeCount - 1);
  if (waitQueue.length && activeCount < MAX_CONCURRENT_PAGES) {
    const next = waitQueue.shift();
    next();
  }
  if (activeCount === 0) {
    scheduleIdleClose();
  }
}

function isAllowedAssetUrl(rawUrl = '') {
  if (!rawUrl || rawUrl === 'about:blank') return true;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return true;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    return u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  } catch {
    return false;
  }
}

export async function renderApplicationHtmlToPdf(html, { timeoutMs = 30_000 } = {}) {
  const markup = String(html || '');
  if (!markup || !markup.includes('applicationForm')) {
    const err = new Error('Konten HTML formulir lamaran tidak valid.');
    err.statusCode = 400;
    throw err;
  }

  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  await acquireSlot();
  let context = null;
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1200, height: 1600 }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    // Block all outbound network requests except Google Fonts (prevents SSRF & untrusted remote loads)
    await page.route('**/*', route => {
      const url = route.request().url();
      if (isAllowedAssetUrl(url)) {
        return route.continue();
      }
      return route.abort();
    });

    await page.setContent(markup, { waitUntil: 'load', timeout: timeoutMs });
    await page.emulateMedia({ media: 'print' });

    // Wait briefly for web fonts & embedded images, then apply exact textarea/date print fitting
    // matching triggerForegroundPrint()/fitInline() in assets/js/print.js
    await page.evaluate(async () => {
      const fontWait = (document.fonts && document.fonts.ready)
        ? document.fonts.ready.catch(() => {})
        : Promise.resolve();
      const imgWaits = Array.from(document.images || []).map(img => {
        if (img.complete) return Promise.resolve();
        return new Promise(resolve => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
        });
      });
      await Promise.race([
        Promise.all([fontWait, Promise.all(imgWaits)]),
        new Promise(resolve => setTimeout(resolve, 1500))
      ]);

      const root = document.getElementById('applicationForm');
      if (!root) return;
      root.querySelectorAll('input[type="date"]').forEach(field => {
        if (!field.value) field.setAttribute('data-print-empty', 'true');
        else field.removeAttribute('data-print-empty');
      });
      document.body.classList.add('print-measuring');
      try {
        root.querySelectorAll('textarea').forEach(ta => {
          ta.style.removeProperty('--print-h');
          ta.style.minHeight = '0px';
          ta.style.height = '1px';
        });
        void document.body.offsetHeight;
        root.querySelectorAll('textarea.cell-wrap, textarea.inline-wrap-field').forEach(field => {
          field.style.setProperty('--print-h', Math.max(14, field.scrollHeight + 2) + 'px');
        });
        root.querySelectorAll('textarea.hobby-box').forEach(box => {
          box.style.setProperty('--print-h', Math.max(42, box.scrollHeight + 3) + 'px');
        });
        root.querySelectorAll('textarea.answer').forEach(box => {
          box.style.setProperty('--print-h', Math.max(53, box.scrollHeight + 3) + 'px');
        });
      } finally {
        root.querySelectorAll('textarea').forEach(ta => {
          ta.style.minHeight = '';
          ta.style.height = '';
        });
        document.body.classList.remove('print-measuring');
      }
      root.querySelectorAll('textarea.cell-wrap, textarea.inline-wrap-field, textarea.hobby-box, textarea.answer').forEach(field => {
        field.style.height = 'auto';
        field.style.height = field.scrollHeight + 'px';
      });
    });

    const pdfBytes = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' }
    });
    return Buffer.from(pdfBytes);
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    releaseSlot();
  }
}
