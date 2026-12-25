import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readFile = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function withMockIndexedDb(records, fn) {
  const prevIdb = globalThis.indexedDB;
  const mockDb = {
    objectStoreNames: { contains: () => true },
    transaction: () => ({
      objectStore: () => ({
        get(key) {
          const req = { result: records.get(key) ?? undefined, onsuccess: null, onerror: null };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
        put(val, key) {
          records.set(key, val);
        },
        delete(key) {
          records.delete(key);
        },
        clear() {
          records.clear();
        }
      }),
      set oncomplete(cb) {
        if (cb) queueMicrotask(() => queueMicrotask(cb));
      },
      set onerror(_) {}
    }),
    close() {}
  };
  globalThis.indexedDB = {
    open() {
      const req = { result: mockDb, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    }
  };
  return Promise.resolve().then(fn).finally(() => {
    if (prevIdb === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = prevIdb;
  });
}

test('Phase 61: cache.js enforces strict APP_BUILD AND CACHE_SCHEMA_VERSION match', async () => {
  const cacheMod = await import('../assets/js/cache.js');
  const { APP_BUILD, CACHE_SCHEMA_VERSION, cacheGet, cacheGetMany, hasBuildMismatch, buildFreshReloadUrl } = cacheMod;

  const store = new Map([
    ['exact', { build: APP_BUILD, schema: CACHE_SCHEMA_VERSION, savedAt: Date.now(), value: { ok: 1 } }],
    ['wrong-build', { build: 'old-build', schema: CACHE_SCHEMA_VERSION, savedAt: Date.now(), value: { stale: 1 } }],
    ['wrong-schema', { build: APP_BUILD, schema: 'old-schema', savedAt: Date.now(), value: { stale: 2 } }]
  ]);

  await withMockIndexedDb(store, async () => {
    const exact = await cacheGet('exact');
    assert.deepEqual(exact?.value, { ok: 1 });
    assert.equal(exact?.stale, false);
    assert.equal(await cacheGet('wrong-build'), null);
    assert.equal(await cacheGet('wrong-schema'), null);

    const many = await cacheGetMany(['exact', 'wrong-build', 'wrong-schema']);
    assert.deepEqual(many.exact?.value, { ok: 1 });
    assert.equal(many['wrong-build'], null);
    assert.equal(many['wrong-schema'], null);
  });

  assert.equal(hasBuildMismatch(APP_BUILD, { assetVersion: APP_BUILD }), false);
  assert.equal(hasBuildMismatch(APP_BUILD, { assetVersion: `${APP_BUILD}-abc` }), true);
  assert.match(buildFreshReloadUrl('https://example.com/ws/?demo=1', { preserveDemo: true, nowMs: 12345 }), /\?demo=1&_fresh=12345$/);
});

test('Phase 61: data-store.js deduplicates in-flight fetches and blocks stale epoch writes after invalidate()', async () => {
  const { createSwrResourceStore, createDebouncedIdbWriter } = await import('../assets/js/data-store.js');
  const store = createSwrResourceStore({ ttlMs: 1000, swrMaxMs: 5000 });

  let calls = 0;
  let resolveFirst;
  const firstPromise = new Promise(r => { resolveFirst = r; });

  const p1 = store.getOrFetch('k1', () => { calls += 1; return firstPromise; });
  const p2 = store.getOrFetch('k1', () => { calls += 1; return Promise.resolve('other'); });

  await Promise.resolve();
  assert.equal(calls, 1, 'In-flight fetcher should be invoked only once');

  store.invalidate();
  resolveFirst('stale-result');
  await Promise.all([p1, p2]);
  assert.equal(store.get('k1'), null, 'Stale in-flight response before invalidate() must NOT populate cache');

  const p3 = await store.getOrFetch('k1', () => { calls += 1; return Promise.resolve('fresh-result'); });
  assert.equal(p3, 'fresh-result');
  assert.equal(calls, 2);
  assert.equal(await store.getOrFetch('k1', () => { calls += 1; return Promise.resolve('should-not-run'); }), 'fresh-result');
  assert.equal(calls, 2, 'TTL cache hit should skip fetcher');

  const writer = createDebouncedIdbWriter(20);
  writer.schedule('tmp-key', { x: 1 });
  writer.cancel();
});

test('Phase 61: realtime.js manages 1 channel per domain and cleans up on domain switch, demo mode, and stop()', async () => {
  const { createRealtimeInvalidator } = await import('../assets/js/realtime.js');
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    addEventListener() {}
  };

  try {
    const channels = [];
    const removed = [];
    const mockClient = {
      channel(name) {
        const handlers = [];
        const ch = {
          name,
          on(_type, filter, cb) {
            handlers.push({ filter, cb });
            return ch;
          },
          subscribe() {
            channels.push({ name, handlers });
            return ch;
          }
        };
        return ch;
      },
      async removeChannel(ch) {
        removed.push(ch.name);
      }
    };

    let demo = false;
    const ctrl = createRealtimeInvalidator({
      getSupabase: () => mockClient,
      isDemoMode: () => demo,
      onInvalidate: () => {}
    });

    ctrl.syncView('stage2');
    ctrl.syncView('stage3'); // Same 'recruit' domain -> must reuse single channel
    assert.deepEqual(channels.map(c => c.name), ['hrga-inv-recruit']);
    assert.equal(removed.length, 0);

    ctrl.syncView('attendanceCalendar');
    assert.deepEqual(removed, ['hrga-inv-recruit']);
    assert.deepEqual(channels.map(c => c.name), ['hrga-inv-recruit', 'hrga-inv-ops-att']);

    demo = true;
    ctrl.syncView('employees');
    assert.deepEqual(removed, ['hrga-inv-recruit', 'hrga-inv-ops-att']);

    ctrl.stop();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Phase 61: Module versions, CI workflow, single-render shell, and domain loader contracts match', () => {
  const indexHtml = readFile('index.html');
  const commonJs = readFile('assets/js/common.js');
  const supabaseJs = readFile('assets/js/supabase.js');
  const adminJs = readFile('assets/js/admin.js');
  const contractsJs = readFile('assets/js/views/admin-contracts.js');
  const opsCoreJs = readFile('assets/js/views/ops-core.js');
  const opsAssistJs = readFile('assets/js/views/ops-assistance-views.js');
  const opsDriverJs = readFile('assets/js/views/ops-driver-views.js');
  const pagesYml = readFile('.github/workflows/jekyll-gh-pages.yml');

  // Consistent ?v= build suffix (no legacy ?v=20261221-53 drift on shared workspace modules)
  assert.doesNotMatch(commonJs, /\?v=20261221-53/);
  assert.doesNotMatch(supabaseJs, /\?v=20261221-53/);
  assert.match(supabaseJs, /supabase-js\.esm\.js\?v=20261124-hrga-workspace-22/);
  assert.match(commonJs, /config\.js\?v=20261124-hrga-workspace-22/);

  // Ops domain deduplication, #admin-content preload selector, assistance 3-arg signature, driver domain scope
  assert.match(opsCoreJs, /const opsStateInflight = new Map\(\);/);
  assert.match(opsCoreJs, /document\.getElementById\('admin-content'\)/);
  assert.match(opsCoreJs, /export function mountOpsModal\(/);
  assert.match(opsCoreJs, /export function renderOpsPager\(/);
  assert.match(opsCoreJs, /export function bindDebouncedInput\(/);
  assert.match(opsCoreJs, /export function buildEntitySelectOptionsHtml\(/);
  assert.match(opsAssistJs, /loadOpsState\(ctx,\s*false,\s*\{\s*domain:\s*'all'\s*\}\)/);
  assert.match(opsDriverJs, /loadOpsState\(reportCtx,\s*forceFlag,\s*\{\s*domain:\s*'driver'\s*\}\)/);

  // Retired legacy fallback flags & direct clean table fetchers + truncated reporting
  assert.doesNotMatch(adminJs, /fetchEmployeesSafe|fetchStage1Safe/);
  assert.match(adminJs, /async function fetchEmployees\(\)/);
  assert.match(adminJs, /async function fetchStage1Applications\(\)/);
  assert.match(adminJs, /truncated:\s*true/);
  assert.match(contractsJs, /range\(from,\s*from \+ pageSize - 1\)/);

  // Index shell & CI single-artifact stamping (no parallel push race in stamp-version.yml)
  assert.match(indexHtml, /id="admin-content"/);
  assert.match(pagesYml, /node scripts\/stamp-version\.mjs/);
  const stampWfPath = path.join(ROOT, '.github/workflows/stamp-version.yml');
  if (fs.existsSync(stampWfPath)) {
    assert.doesNotMatch(fs.readFileSync(stampWfPath, 'utf8'), /^\s*push\s*:/m);
  }
});
