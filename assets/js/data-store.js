// Unified SWR + In-Flight Deduplication + Epoch-Safe Data Store over cache.js

import {
  APP_BUILD,
  CACHE_SCHEMA_VERSION,
  cacheGet,
  cacheSet,
  cacheDelete,
  cacheGetMany,
  cacheSetMany,
  cacheDeleteMany,
  clearAllWorkspaceCache
} from './cache.js?v=20261124-hrga-workspace-22';

export {
  APP_BUILD,
  CACHE_SCHEMA_VERSION,
  cacheGet,
  cacheSet,
  cacheDelete,
  cacheGetMany,
  cacheSetMany,
  cacheDeleteMany,
  clearAllWorkspaceCache
};

export function createSwrResourceStore({
  ttlMs = 180000,
  swrMaxMs = 600000
} = {}) {
  const entries = new Map();
  const inflight = new Map();
  let epoch = 0;

  const runFetch = (key, fetcher, { onUpdate = null } = {}) => {
    const existing = inflight.get(key);
    if (existing) return existing;
    const startEpoch = epoch;
    const task = Promise.resolve()
      .then(() => fetcher())
      .then(val => {
        if (val !== null && val !== undefined && startEpoch === epoch) {
          entries.set(key, { data: val, at: Date.now(), epoch: startEpoch });
          if (typeof onUpdate === 'function') {
            try { onUpdate(val); } catch {}
          }
        }
        return val;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, task);
    return task;
  };

  return {
    get: key => entries.get(key) || null,
    getOrFetch: async (key, fetcher, { force = false, onBackgroundUpdate = null } = {}) => {
      const cached = entries.get(key);
      if (!force && cached && cached.epoch === epoch) {
        const age = Date.now() - cached.at;
        if (age < ttlMs) return cached.data;
        if (swrMaxMs > ttlMs && age < swrMaxMs) {
          void runFetch(key, fetcher, { onUpdate: onBackgroundUpdate }).catch(() => {});
          return cached.data;
        }
      }
      return runFetch(key, fetcher);
    },
    invalidate: predicate => {
      epoch += 1;
      if (typeof predicate === 'function') {
        for (const k of entries.keys()) {
          if (predicate(k)) entries.delete(k);
        }
        for (const k of inflight.keys()) {
          if (predicate(k)) inflight.delete(k);
        }
      } else {
        entries.clear();
        inflight.clear();
      }
    },
    clear: () => {
      epoch += 1;
      entries.clear();
      inflight.clear();
    },
    bumpEpoch: () => {
      epoch += 1;
      return epoch;
    },
    getEpoch: () => epoch
  };
}

export function createDebouncedIdbWriter(delayMs = 350) {
  let timer = null;
  return {
    schedule: (key, value) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const run = () => cacheSet(key, value).catch(() => {});
        if (typeof requestIdleCallback === 'function') {
          requestIdleCallback(run, { timeout: 1200 });
        } else {
          run();
        }
      }, delayMs);
    },
    cancel: () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }
  };
}
