const DB_NAME = "GestoreSpeseDB";
const DB_VERSION = 1;
const STORE_KV = "kv";

let dbPromise = null;

function openLocalDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB non supportato"));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error("Errore apertura IndexedDB"));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

async function idbGet(key) {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, "readonly");
    const store = tx.objectStore(STORE_KV);
    const req = store.get(String(key));
    req.onsuccess = () => resolve(req.result ? req.result.value : undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, "readwrite");
    const store = tx.objectStore(STORE_KV);
    const req = store.put({ key: String(key), value, updatedAt: Date.now() });
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetMany(keys) {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, "readonly");
    const store = tx.objectStore(STORE_KV);
    const result = {};
    let remaining = keys.length;
    if (remaining === 0) {
      resolve(result);
      return;
    }
    keys.forEach((key) => {
      const req = store.get(String(key));
      req.onsuccess = () => {
        if (req.result && req.result.value !== undefined) {
          result[key] = req.result.value;
        }
        remaining -= 1;
        if (remaining === 0) resolve(result);
      };
      req.onerror = () => {
        remaining -= 1;
        if (remaining === 0) resolve(result);
      };
    });
    tx.onerror = () => reject(tx.error);
  });
}

async function idbSetMany(entries) {
  const keys = Object.keys(entries || {});
  if (keys.length === 0) return true;
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, "readwrite");
    const store = tx.objectStore(STORE_KV);
    const now = Date.now();
    keys.forEach((key) => {
      store.put({ key: String(key), value: entries[key], updatedAt: now });
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function migrateFromLocalStorageIfNeeded(keys) {
  try {
    const alreadyMigrated = await idbGet("__migrated_from_ls_v1");
    const existingValues = await idbGetMany(keys);
    const toSeed = {};

    keys.forEach((key) => {
      if (existingValues[key] === undefined) {
        try {
          const raw = localStorage.getItem(key);
          if (raw !== null) {
            try {
              toSeed[key] = JSON.parse(raw);
            } catch {
              toSeed[key] = raw;
            }
          }
        } catch {}
      }
    });

    if (Object.keys(toSeed).length > 0 || !alreadyMigrated) {
      toSeed.__migrated_from_ls_v1 = true;
      await idbSetMany(toSeed);
    }

    return await idbGetMany(keys);
  } catch {
    return null;
  }
}

export const AppLocalDB = {
  isAvailable() {
    return typeof indexedDB !== "undefined";
  },
  get: idbGet,
  set: idbSet,
  getMany: idbGetMany,
  setMany: idbSetMany,
  migrateAndHydrate: migrateFromLocalStorageIfNeeded,
};

if (typeof window !== "undefined") {
  window.AppLocalDB = AppLocalDB;
}
