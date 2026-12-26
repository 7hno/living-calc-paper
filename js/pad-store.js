/**
 * 活体演算纸：本机双保险持久化与历史快照仓库（IndexedDB + localStorage 双写）
 * 防止 iOS Safari 清理单边缓存，并支持显式手动保存、本机快照管理与一键恢复。
 * 所有 IndexedDB 请求均带 onblocked/onabort 与 1 秒超时降级，受限环境永不挂死。
 */
(function (root) {
  'use strict';

  const DB_NAME = 'living_scratchpad_db_v1';
  const DB_VERSION = 1;
  const STATE_STORE = 'app_state';
  const SNAP_STORE = 'snapshots';
  const SNAP_LS_KEY = 'living_scratchpad_snapshots_v1';
  const MAX_SNAPSHOTS = 24;
  const IDB_TIMEOUT_MS = 1000;

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STATE_STORE)) {
            db.createObjectStore(STATE_STORE, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(SNAP_STORE)) {
            db.createObjectStore(SNAP_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => finish(req.result);
        req.onerror = () => finish(null);
        req.onblocked = () => finish(null);
      } catch (_) {
        finish(null);
      }
    });
    return dbPromise;
  }

  async function saveStateBackup(stateObj) {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([STATE_STORE], 'readwrite');
        tx.objectStore(STATE_STORE).put({
          id: 'latest',
          savedAt: new Date().toISOString(),
          data: stateObj,
        });
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (_) {
        finish(false);
      }
    });
  }

  async function loadStateBackup() {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([STATE_STORE], 'readonly');
        const req = tx.objectStore(STATE_STORE).get('latest');
        req.onsuccess = () => finish(req.result && req.result.data ? req.result.data : null);
        req.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch (_) {
        finish(null);
      }
    });
  }

  function loadSnapshotsFromLs() {
    try {
      const raw = localStorage.getItem(SNAP_LS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveSnapshotsToLs(list) {
    try {
      localStorage.setItem(SNAP_LS_KEY, JSON.stringify(list.slice(0, MAX_SNAPSHOTS)));
    } catch (_) {}
  }

  async function listSnapshots() {
    const lsList = loadSnapshotsFromLs();
    const db = await openDb();
    if (!db) return lsList;
    const idbList = await new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish([]), IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([SNAP_STORE], 'readonly');
        const req = tx.objectStore(SNAP_STORE).getAll();
        req.onsuccess = () => finish(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => finish([]);
        tx.onabort = () => finish([]);
      } catch (_) {
        finish([]);
      }
    });

    const map = new Map();
    for (const s of [...idbList, ...lsList]) {
      if (s && s.id) map.set(s.id, s);
    }
    const merged = Array.from(map.values()).sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
    return merged.slice(0, MAX_SNAPSHOTS);
  }

  async function createSnapshot(page) {
    if (!page) throw new Error('无有效演算页');
    const snap = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pageId: page.id || '',
      title: String(page.title || '未命名演算页').trim(),
      content: String(page.content || ''),
      savedAt: new Date().toISOString(),
    };
    const nextLs = [snap, ...loadSnapshotsFromLs()].slice(0, MAX_SNAPSHOTS);
    saveSnapshotsToLs(nextLs);

    const db = await openDb();
    if (db) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, IDB_TIMEOUT_MS);
        try {
          const tx = db.transaction([SNAP_STORE], 'readwrite');
          tx.objectStore(SNAP_STORE).put(snap);
          tx.oncomplete = finish;
          tx.onerror = finish;
          tx.onabort = finish;
        } catch (_) {
          finish();
        }
      });
    }
    return snap;
  }

  async function deleteSnapshot(snapId) {
    if (!snapId) return;
    const nextLs = loadSnapshotsFromLs().filter((s) => s.id !== snapId);
    saveSnapshotsToLs(nextLs);

    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([SNAP_STORE], 'readwrite');
        tx.objectStore(SNAP_STORE).delete(snapId);
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      } catch (_) {
        finish();
      }
    });
  }

  root.LivingPadStore = {
    saveStateBackup,
    loadStateBackup,
    listSnapshots,
    createSnapshot,
    deleteSnapshot,
  };
})(typeof window !== 'undefined' ? window : globalThis);
