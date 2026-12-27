export const APP_BUILD = '20261124-hrga-workspace-22';
export const CACHE_SCHEMA_VERSION = '20261210-ghp-rpc-v1';
const DB_NAME = 'hrga-workspace-cache-db';
const STORE_NAME = 'kv';
const CACHE_SYNC_CHANNEL = 'hrga-cache-sync-v1';

let dbPromise = null;
let cacheSyncChannel = null;

export function getRuntimeAssetVersion() {
  try {
    if (typeof document !== 'undefined') {
      const meta = document.querySelector('meta[name="pk-asset-version"]')?.getAttribute('content');
      if (meta && String(meta).trim()) return String(meta).trim();
    }
  } catch {}
  return APP_BUILD;
}

export function stableHashString(input = '') {
  const str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i & 7) << 2);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

function getOrCreateCacheSyncChannel() {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!cacheSyncChannel) {
    cacheSyncChannel = new BroadcastChannel(CACHE_SYNC_CHANNEL);
    if (typeof cacheSyncChannel.unref === 'function') {
      cacheSyncChannel.unref();
    }
  }
  return cacheSyncChannel;
}

export function broadcastCacheInvalidation(domains = [], source = 'local') {
  try {
    const ch = getOrCreateCacheSyncChannel();
    if (!ch) return false;
    ch.postMessage({
      type: 'INVALIDATE_CACHE',
      domains: Array.isArray(domains) ? domains : [domains],
      source,
      at: Date.now()
    });
    return true;
  } catch {
    return false;
  }
}

export function subscribeCacheInvalidation(handler) {
  if (typeof handler !== 'function') return () => {};
  try {
    const ch = getOrCreateCacheSyncChannel();
    if (!ch) return () => {};
    const listener = event => {
      if (event?.data?.type === 'INVALIDATE_CACHE') {
        try { handler(event.data); } catch {}
      }
    };
    ch.addEventListener('message', listener);
    return () => {
      try { ch.removeEventListener('message', listener); } catch {}
    };
  } catch {
    return () => {};
  }
}

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function cacheGet(key, { maxAgeMs = 15 * 60 * 1000 } = {}) {
  const db = await openDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const entry = req.result;
        if (!entry || entry.build !== APP_BUILD || entry.schema !== CACHE_SCHEMA_VERSION) {
          resolve(null);
          return;
        }
        if (maxAgeMs && (Date.now() - entry.savedAt) > maxAgeMs) {
          resolve({ value: entry.value, stale: true, savedAt: entry.savedAt });
          return;
        }
        resolve({ value: entry.value, stale: false, savedAt: entry.savedAt });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function swrCacheGet(key, {
  maxAgeMs = 24 * 60 * 60 * 1000,
  swrFreshMs = 5 * 60 * 1000,
  expectedSliceRev = null,
  expectedWatermarkSig = '',
  expectedSettingsSig = '',
  expectedPeriodRev = '',
  coldImmutable = false,
  checkAssetVersion = true,
  strictWatermark = false
} = {}) {
  const db = await openDb();
  if (!db) return null;
  const runtimeAssetVer = checkAssetVersion ? getRuntimeAssetVersion() : '';
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const entry = req.result;
        if (!entry || entry.build !== APP_BUILD || entry.schema !== CACHE_SCHEMA_VERSION) {
          resolve(null);
          return;
        }
        if (checkAssetVersion && entry.assetVersion && runtimeAssetVer && entry.assetVersion !== runtimeAssetVer) {
          void cacheDelete(key);
          resolve(null);
          return;
        }
        if (expectedSliceRev !== null && expectedSliceRev !== undefined && entry.sliceRev !== expectedSliceRev) {
          void cacheDelete(key);
          resolve(null);
          return;
        }
        const hasPeriodRevCheck = Boolean(expectedPeriodRev);
        const periodRevMismatch = Boolean(hasPeriodRevCheck && String(entry.periodRev || '') !== String(expectedPeriodRev));
        const settingsMismatch = Boolean(expectedSettingsSig && entry.settingsSig && entry.settingsSig !== expectedSettingsSig);
        const isLockedColdHit = Boolean(coldImmutable && (!hasPeriodRevCheck || !periodRevMismatch) && !settingsMismatch);
        const ageMs = Date.now() - Number(entry.savedAt || 0);
        if (!isLockedColdHit && maxAgeMs && ageMs > maxAgeMs) {
          void cacheDelete(key);
          resolve(null);
          return;
        }
        const watermarkMismatch = Boolean(!isLockedColdHit && expectedWatermarkSig && entry.watermarkSig && entry.watermarkSig !== expectedWatermarkSig);
        if (strictWatermark && (watermarkMismatch || settingsMismatch || periodRevMismatch)) {
          void cacheDelete(key);
          resolve(null);
          return;
        }
        const ageStale = !isLockedColdHit && Boolean(swrFreshMs && ageMs > swrFreshMs);
        resolve({
          value: entry.value,
          stale: !isLockedColdHit && (ageStale || watermarkMismatch || settingsMismatch || periodRevMismatch),
          serverMismatch: periodRevMismatch || watermarkMismatch || settingsMismatch,
          watermarkMismatch,
          settingsMismatch,
          periodRevMismatch,
          coldHit: isLockedColdHit,
          savedAt: entry.savedAt,
          watermarkSig: entry.watermarkSig || '',
          settingsSig: entry.settingsSig || '',
          periodRev: entry.periodRev || '',
          sliceRev: entry.sliceRev ?? 1
        });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheSet(key, value, meta = null) {
  const db = await openDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record = {
        build: APP_BUILD,
        schema: CACHE_SCHEMA_VERSION,
        savedAt: Date.now(),
        value
      };
      if (meta && typeof meta === 'object') {
        record.assetVersion = meta.assetVersion || getRuntimeAssetVersion();
        if (meta.sliceRev !== undefined) record.sliceRev = meta.sliceRev;
        if (meta.watermarkSig) record.watermarkSig = String(meta.watermarkSig);
        if (meta.settingsSig) record.settingsSig = String(meta.settingsSig);
        if (meta.periodRev !== undefined && meta.periodRev !== null && meta.periodRev !== '') {
          record.periodRev = String(meta.periodRev);
        }
        if (meta.isPosted !== undefined) record.isPosted = Boolean(meta.isPosted);
      }
      tx.objectStore(STORE_NAME).put(record, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function cacheDelete(key) {
  const db = await openDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function cacheDeleteByPrefix(prefix = '') {
  const cleanPrefix = String(prefix || '');
  if (!cleanPrefix) return 0;
  const db = await openDb();
  if (!db) return 0;
  return new Promise(resolve => {
    let deleted = 0;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (typeof store.openCursor === 'function') {
        const range = (typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function')
          ? IDBKeyRange.bound(cleanPrefix, `${cleanPrefix}\uffff`)
          : undefined;
        const req = store.openCursor(range);
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          if (String(cursor.key || '').startsWith(cleanPrefix)) {
            cursor.delete();
            deleted += 1;
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve(deleted);
      tx.onerror = () => resolve(deleted);
    } catch {
      resolve(deleted);
    }
  });
}

export async function cacheGetMany(keys = [], { maxAgeMs = 30 * 60 * 1000 } = {}) {
  const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [];
  const out = {};
  if (!keyList.length) return out;
  const db = await openDb();
  if (!db) return out;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const now = Date.now();
      for (const key of keyList) {
        const req = store.get(key);
        req.onsuccess = () => {
          const entry = req.result;
          if (!entry || entry.build !== APP_BUILD || entry.schema !== CACHE_SCHEMA_VERSION) {
            out[key] = null;
            return;
          }
          const stale = Boolean(maxAgeMs && (now - entry.savedAt) > maxAgeMs);
          out[key] = { value: entry.value, stale, savedAt: entry.savedAt };
        };
        req.onerror = () => { out[key] = null; };
      }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(out);
    } catch {
      resolve(out);
    }
  });
}

export async function cacheSetMany(entries = []) {
  const list = Array.isArray(entries) ? entries.filter(e => e && e.key) : [];
  if (!list.length) return true;
  const db = await openDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const savedAt = Date.now();
      for (const { key, value, meta } of list) {
        const record = { build: APP_BUILD, schema: CACHE_SCHEMA_VERSION, savedAt, value };
        if (meta && typeof meta === 'object') {
          record.assetVersion = meta.assetVersion || getRuntimeAssetVersion();
          if (meta.sliceRev !== undefined) record.sliceRev = meta.sliceRev;
          if (meta.watermarkSig) record.watermarkSig = String(meta.watermarkSig);
          if (meta.settingsSig) record.settingsSig = String(meta.settingsSig);
          if (meta.periodRev !== undefined && meta.periodRev !== null && meta.periodRev !== '') {
            record.periodRev = String(meta.periodRev);
          }
          if (meta.isPosted !== undefined) record.isPosted = Boolean(meta.isPosted);
        }
        store.put(record, key);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function cacheDeleteMany(keys = []) {
  const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [];
  if (!keyList.length) return;
  const db = await openDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const key of keyList) store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearAllWorkspaceCache({ preserveOutbox = true } = {}) {
  const db = await openDb();
  if (db) {
    await new Promise(resolve => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        if (!preserveOutbox) {
          store.clear();
        } else {
          const keysReq = store.getAllKeys();
          keysReq.onsuccess = () => {
            const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
            for (const k of keys) {
              if (!String(k).startsWith('ops_outbox_')) {
                store.delete(k);
              }
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    try {
      db.close();
    } catch {}
    dbPromise = null;
  }
}

export function buildFreshReloadUrl(currentHref = '', { preserveDemo = false, preserveParams = false, nowMs = Date.now() } = {}) {
  try {
    const url = new URL(String(currentHref || 'http://localhost/'));
    if (!preserveParams) {
      const hadDemo = preserveDemo && url.searchParams.get('demo') === '1';
      const hadNonRoot = preserveDemo && url.searchParams.get('nonroot') === '1';
      url.search = '';
      url.hash = '';
      if (hadDemo) url.searchParams.set('demo', '1');
      if (hadNonRoot) url.searchParams.set('nonroot', '1');
    }
    url.searchParams.set('_fresh', String(nowMs));
    return url.toString();
  } catch {
    return `?_fresh=${nowMs}`;
  }
}

export async function resetAllBrowserCachesAndStorage({
  cachesApi = typeof caches !== 'undefined' ? caches : null,
  serviceWorkerApi = typeof navigator !== 'undefined' ? navigator.serviceWorker : null,
  idbFactory = typeof indexedDB !== 'undefined' ? indexedDB : null,
  localStore = typeof localStorage !== 'undefined' ? localStorage : null,
  sessionStore = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  onBeforeClear = null,
  onSignOut = null,
  timeoutMs = 2500
} = {}) {
  const summary = {
    cachesDeleted: 0,
    workersUnregistered: 0,
    idbDeleted: false,
    localStorageCleared: false,
    sessionStorageCleared: false,
    signedOut: false
  };

  const withTimeout = (promise, ms = timeoutMs) =>
    Promise.race([
      Promise.resolve(promise).catch(() => null),
      new Promise(resolve => setTimeout(resolve, ms))
    ]);

  if (typeof onBeforeClear === 'function') {
    try { onBeforeClear(); } catch {}
  }

  await clearAllWorkspaceCache().catch(() => {});

  if (typeof onSignOut === 'function') {
    await withTimeout((async () => {
      await onSignOut();
      summary.signedOut = true;
    })());
  }

  if (serviceWorkerApi) {
    await withTimeout((async () => {
      const controller = serviceWorkerApi.controller;
      if (controller && typeof controller.postMessage === 'function') {
        try { controller.postMessage({ type: 'CLEAR_ALL_CACHES' }); } catch {}
      }
      if (typeof serviceWorkerApi.getRegistrations === 'function') {
        const regs = await serviceWorkerApi.getRegistrations();
        if (Array.isArray(regs) && regs.length) {
          for (const reg of regs) {
            try { reg?.active?.postMessage?.({ type: 'CLEAR_ALL_CACHES' }); } catch {}
            try { reg?.waiting?.postMessage?.({ type: 'CLEAR_ALL_CACHES' }); } catch {}
          }
          const res = await Promise.all(regs.map(reg => reg.unregister().catch(() => false)));
          summary.workersUnregistered = res.filter(Boolean).length;
        }
      }
    })());
  }

  if (cachesApi && typeof cachesApi.keys === 'function') {
    await withTimeout((async () => {
      const names = await cachesApi.keys();
      if (Array.isArray(names) && names.length) {
        const deleted = await Promise.all(names.map(name => cachesApi.delete(name).catch(() => false)));
        summary.cachesDeleted = deleted.filter(Boolean).length;
      }
    })());
  }

  if (idbFactory && typeof idbFactory.deleteDatabase === 'function') {
    await withTimeout(new Promise(resolve => {
      try {
        const req = idbFactory.deleteDatabase(DB_NAME);
        req.onsuccess = () => { summary.idbDeleted = true; resolve(); };
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      } catch {
        resolve();
      }
    }));
  }

  if (localStore && typeof localStore.clear === 'function') {
    try {
      localStore.clear();
      summary.localStorageCleared = true;
    } catch {}
  }

  if (sessionStore && typeof sessionStore.clear === 'function') {
    try {
      sessionStore.clear();
      summary.sessionStorageCleared = true;
    } catch {}
  }

  return summary;
}

export async function fetchServerAssetVersion({
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  versionUrl = './api/version',
  hostname = typeof location !== 'undefined' ? location.hostname : '',
  sessionStore = typeof sessionStorage !== 'undefined' ? sessionStorage : null
} = {}) {
  if (typeof fetchImpl !== 'function') return null;
  if (/\.github\.io$/i.test(String(hostname || '').trim())) return null;
  const unavailableKey = 'hrga_version_api_unavailable';
  try {
    if (sessionStore?.getItem?.(unavailableKey) === '1') return null;
  } catch {}
  try {
    const sep = String(versionUrl).includes('?') ? '&' : '?';
    const res = await fetchImpl(`${versionUrl}${sep}_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (!res || !res.ok) {
      if (res && (res.status === 404 || res.status === 405 || res.status === 501)) {
        try { sessionStore?.setItem?.(unavailableKey, '1'); } catch {}
      }
      return null;
    }
    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (ct && !ct.includes('json')) {
      try { sessionStore?.setItem?.(unavailableKey, '1'); } catch {}
      return null;
    }
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;
    const assetVersion = String(data.assetVersion || data.build || '').trim();
    if (!assetVersion) return null;
    return {
      build: String(data.build || assetVersion).trim(),
      assetVersion
    };
  } catch {
    return null;
  }
}

export async function fetchStaticDeployVersion({
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  versionUrl = './version.json'
} = {}) {
  if (typeof fetchImpl !== 'function') return null;
  try {
    const sep = String(versionUrl).includes('?') ? '&' : '?';
    const res = await fetchImpl(`${versionUrl}${sep}_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (!res || !res.ok) return null;
    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (ct && !ct.includes('json')) return null;
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;
    const assetVersion = String(data.assetVersion || data.build || '').trim();
    if (!assetVersion) return null;
    return {
      build: String(data.build || assetVersion).trim(),
      assetVersion
    };
  } catch {
    return null;
  }
}

export function hasBuildMismatch(currentBuild = '', remoteVersion = null) {
  const cur = String(currentBuild || '').trim();
  const next = typeof remoteVersion === 'string'
    ? remoteVersion.trim()
    : String(remoteVersion?.assetVersion || remoteVersion?.build || '').trim();
  if (!cur || !next) return false;
  return cur !== next;
}

export async function performLoopSafeReload({
  currentBuild = '',
  nextVersion = '',
  currentHref = typeof location !== 'undefined' ? location.href : 'http://localhost/',
  preserveDemo = true,
  sessionStore = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  cachesApi = typeof caches !== 'undefined' ? caches : null,
  serviceWorkerApi = typeof navigator !== 'undefined' ? navigator.serviceWorker : null,
  navigateFn = null,
  nowMs = Date.now()
} = {}) {
  const targetVersion = String(nextVersion || '').trim();
  if (!targetVersion || !hasBuildMismatch(currentBuild, targetVersion)) {
    return { reloaded: false, reason: 'no_mismatch' };
  }
  const guardKey = 'hrga_auto_reload_version';
  try {
    if (sessionStore?.getItem?.(guardKey) === targetVersion) {
      return { reloaded: false, reason: 'already_reloaded_for_version' };
    }
    sessionStore?.setItem?.(guardKey, targetVersion);
  } catch {}

  await clearAllWorkspaceCache().catch(() => {});

  if (cachesApi && typeof cachesApi.keys === 'function') {
    try {
      const names = await cachesApi.keys();
      await Promise.all(
        names
          .filter(n => n.startsWith('hrga-workspace-') || n.startsWith('portal-karir-app-'))
          .map(n => cachesApi.delete(n).catch(() => false))
      );
    } catch {}
  }

  if (serviceWorkerApi && typeof serviceWorkerApi.getRegistrations === 'function') {
    try {
      const regs = await serviceWorkerApi.getRegistrations();
      await Promise.all(regs.map(r => r.update?.().catch(() => null)));
    } catch {}
  }

  const nextUrl = buildFreshReloadUrl(currentHref, { preserveDemo, preserveParams: true, nowMs });
  if (typeof navigateFn === 'function') {
    navigateFn(nextUrl);
  } else if (typeof location !== 'undefined' && typeof location.replace === 'function') {
    location.replace(nextUrl);
  }
  return { reloaded: true, url: nextUrl };
}

export async function checkCandidatePortalUpdate({
  currentBuild = APP_BUILD,
  apiVersionUrl = '../api/version',
  staticVersionUrl = '../version.json',
  currentHref = typeof location !== 'undefined' ? location.href : 'http://localhost/',
  localStore = typeof localStorage !== 'undefined' ? localStorage : null,
  isDirtyFn = null
} = {}) {
  try {
    if (typeof isDirtyFn === 'function' && isDirtyFn()) {
      return { reloaded: false, reason: 'form_dirty' };
    }
    const serverVer = await fetchServerAssetVersion({ versionUrl: apiVersionUrl });
    if (serverVer && hasBuildMismatch(currentBuild, serverVer)) {
      if (typeof isDirtyFn === 'function' && isDirtyFn()) {
        return { reloaded: false, reason: 'form_dirty' };
      }
      return await performLoopSafeReload({
        currentBuild,
        nextVersion: serverVer.assetVersion,
        currentHref,
        preserveDemo: true
      });
    }
    if (!serverVer) {
      const staticVer = await fetchStaticDeployVersion({ versionUrl: staticVersionUrl });
      if (staticVer?.assetVersion) {
        const key = 'hrga-deployed-asset-version';
        let prev = '';
        try { prev = localStore?.getItem?.(key) || ''; } catch {}
        try { localStore?.setItem?.(key, staticVer.assetVersion); } catch {}
        if (prev && hasBuildMismatch(prev, staticVer)) {
          if (typeof isDirtyFn === 'function' && isDirtyFn()) {
            return { reloaded: false, reason: 'form_dirty' };
          }
          return await performLoopSafeReload({
            currentBuild: prev,
            nextVersion: staticVer.assetVersion,
            currentHref,
            preserveDemo: true
          });
        }
      }
    }
  } catch {}
  return { reloaded: false };
}
