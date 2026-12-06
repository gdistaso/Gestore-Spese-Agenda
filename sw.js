const CACHE_VERSION = "v30";
const CACHE_PREFIX = "gestore-spese-";

const CACHES = {
  shell: `${CACHE_PREFIX}shell-${CACHE_VERSION}`,
  assets: `${CACHE_PREFIX}assets-${CACHE_VERSION}`,
  notes: `${CACHE_PREFIX}notes-${CACHE_VERSION}`,
  runtime: `${CACHE_PREFIX}runtime-${CACHE_VERSION}`,
};

const SHELL_CORE_URLS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/style.css?v=29.1",
  "/app-modules.bundle.js?v=29.1",
  "/app.js?v=29.1",
  "/reports-chart.bundle.js?v=29.1",
  "/firebase-sync.bundle.js?v=29.1",
];

const SHELL_CANONICAL_PATHS = new Set([
  "/",
  "/index.html",
  "/manifest.json",
  "/style.css",
  "/app-modules.bundle.js",
  "/app.js",
  "/reports-chart.bundle.js",
  "/firebase-sync.bundle.js",
]);

const STATIC_ASSET_URLS = [
  "/icon-192.png",
  "/icon-512.png",
  "/icon.png",
  "/icon.svg",
];

const NOTES_CACHE_PREFIX = "/__sw_cache__/notes/";
const NOTES_SNAPSHOT_PATH = "/__sw_cache__/notes/snapshot.json";
const MAX_RUNTIME_ENTRIES = 60;
const ASSET_SOFT_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const NAVIGATION_TIMEOUT_MS = 5000;
const RUNTIME_TIMEOUT_MS = 8000;

function withCachedHeaders(response, extraHeaders = {}) {
  const headers = new Headers(response.headers);
  headers.set("X-SW-Cached-At", String(Date.now()));
  Object.entries(extraHeaders).forEach(([key, val]) => {
    headers.set(key, String(val));
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isValidCacheableResponse(response, expectedKind = "any") {
  if (!response || !response.ok || response.type === "error") return false;
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (expectedKind === "script" && contentType.includes("text/html")) return false;
  if (expectedKind === "style" && contentType.includes("text/html")) return false;
  if (expectedKind === "json" && contentType.includes("text/html")) return false;
  if (expectedKind === "asset" && contentType.includes("text/html")) return false;
  return true;
}

function getExpectedKindForPath(pathname) {
  if (pathname.endsWith(".js")) return "script";
  if (pathname.endsWith(".css")) return "style";
  if (pathname.endsWith(".json")) return "json";
  if (/\.(?:png|jpg|jpeg|svg|gif|webp|ico|woff2?|ttf|otf)$/i.test(pathname)) return "asset";
  return "any";
}

function fetchWithTimeout(request, timeoutMs) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timedOut = false;

  const networkPromise = fetch(
    controller ? new Request(request, { signal: controller.signal }) : request
  ).catch((err) => {
    if (timedOut) return null;
    throw err;
  });

  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => {
      timedOut = true;
      if (controller) {
        try {
          controller.abort();
        } catch {}
      }
      reject(new Error("NETWORK_TIMEOUT"));
    }, timeoutMs);
  });

  return {
    race: Promise.race([networkPromise, timeoutPromise]),
    networkPromise,
  };
}

async function cacheShellEntry(cache, urlOrRequest, response) {
  const url = new URL(
    typeof urlOrRequest === "string" ? urlOrRequest : urlOrRequest.url,
    self.location.origin
  );
  const prepared = withCachedHeaders(response.clone());
  await cache.put(url.href, prepared.clone());
  if (url.search && SHELL_CANONICAL_PATHS.has(url.pathname)) {
    await cache.put(new URL(url.pathname, self.location.origin).href, prepared.clone());
  }
}

async function precacheShellAndAssets() {
  const [shellCache, assetsCache] = await Promise.all([
    caches.open(CACHES.shell),
    caches.open(CACHES.assets),
  ]);

  await Promise.allSettled(
    SHELL_CORE_URLS.map(async (path) => {
      const req = new Request(path, { cache: "reload" });
      const res = await fetch(req);
      const url = new URL(path, self.location.origin);
      if (isValidCacheableResponse(res, getExpectedKindForPath(url.pathname))) {
        await cacheShellEntry(shellCache, url.href, res);
      }
    })
  );

  await Promise.allSettled(
    STATIC_ASSET_URLS.map(async (path) => {
      const req = new Request(path, { cache: "reload" });
      const res = await fetch(req);
      if (isValidCacheableResponse(res, "asset")) {
        await assetsCache.put(new URL(path, self.location.origin).href, withCachedHeaders(res));
      }
    })
  );
}

async function pruneCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;

    const entriesWithAge = await Promise.all(
      keys.map(async (req) => {
        const res = await cache.match(req);
        const ts = Number(res?.headers?.get("X-SW-Cached-At") || 0);
        return { req, ts };
      })
    );

    entriesWithAge.sort((a, b) => a.ts - b.ts);
    const removeCount = entriesWithAge.length - maxEntries;
    for (let i = 0; i < removeCount; i += 1) {
      await cache.delete(entriesWithAge[i].req);
    }
  } catch {
    // ignore pruning errors
  }
}

function dataUrlToResponse(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) return null;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return null;

  const meta = dataUrl.slice(5, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const isBase64 = /;base64/i.test(meta);
  const mime = (meta.split(";")[0] || "application/octet-stream").trim();

  try {
    let bytes;
    if (isBase64) {
      const binary = atob(payload);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else {
      const decoded = decodeURIComponent(payload);
      bytes = new TextEncoder().encode(decoded);
    }

    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "public, max-age=31536000",
        "X-SW-Cached-At": String(Date.now()),
      },
    });
  } catch {
    return null;
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-SW-Cached-At": String(Date.now()),
    },
  });
}

function buildNoteMediaPath(noteId, kind) {
  return `${NOTES_CACHE_PREFIX}media/${encodeURIComponent(String(noteId))}-${kind}`;
}

function buildNoteItemPath(noteId) {
  return `${NOTES_CACHE_PREFIX}item-${encodeURIComponent(String(noteId))}.json`;
}

async function cacheSingleNoteEntries(cache, note, validPathsSet) {
  if (!note || note.id === undefined || note.id === null) return;

  const itemUrl = new URL(buildNoteItemPath(note.id), self.location.origin).href;
  if (validPathsSet) validPathsSet.add(itemUrl);
  await cache.put(itemUrl, jsonResponse(note));

  const mediaFields = [
    { key: "audioData", kind: "audio" },
    { key: "drawingData", kind: "drawing" },
    { key: "imageData", kind: "image" },
  ];

  for (const field of mediaFields) {
    const val = note[field.key];
    if (!val || typeof val !== "string") continue;

    const mediaUrl = new URL(buildNoteMediaPath(note.id, field.kind), self.location.origin).href;
    if (validPathsSet) validPathsSet.add(mediaUrl);

    if (val.startsWith("data:")) {
      const mediaRes = dataUrlToResponse(val);
      if (mediaRes) {
        await cache.put(mediaUrl, mediaRes);
      }
    }
  }
}

async function syncNotesSnapshotToCache(notes, updatedAt = Date.now()) {
  const safeNotes = Array.isArray(notes) ? notes : [];
  const cache = await caches.open(CACHES.notes);
  const validPaths = new Set();

  const snapshotUrl = new URL(NOTES_SNAPSHOT_PATH, self.location.origin).href;
  validPaths.add(snapshotUrl);

  const snapshotPayload = {
    version: 1,
    updatedAt,
    count: safeNotes.length,
    notes: safeNotes,
  };
  await cache.put(snapshotUrl, jsonResponse(snapshotPayload));

  for (const note of safeNotes) {
    await cacheSingleNoteEntries(cache, note, validPaths);
  }

  // Rimuove voci obsolete o note eliminate dalla cache dedicata
  const existingRequests = await cache.keys();
  await Promise.all(
    existingRequests.map((req) => {
      if (!validPaths.has(req.url)) {
        return cache.delete(req);
      }
      return Promise.resolve(false);
    })
  );

  return {
    count: safeNotes.length,
    entries: validPaths.size,
    updatedAt,
  };
}

async function upsertSingleNoteInCache(note, snapshotMeta = null) {
  if (!note || note.id === undefined || note.id === null) return null;
  const cache = await caches.open(CACHES.notes);
  await cacheSingleNoteEntries(cache, note, null);

  // Rimuove eventuali media eliminati dalla nota aggiornata
  for (const [key, kind] of [
    ["audioData", "audio"],
    ["drawingData", "drawing"],
    ["imageData", "image"],
  ]) {
    if (!note[key]) {
      const mediaUrl = new URL(buildNoteMediaPath(note.id, kind), self.location.origin).href;
      await cache.delete(mediaUrl);
    }
  }

  if (snapshotMeta && Array.isArray(snapshotMeta.notes)) {
    return syncNotesSnapshotToCache(snapshotMeta.notes, snapshotMeta.updatedAt || Date.now());
  }

  // Aggiorna lo snapshot esistente in place se presente
  const snapshotUrl = new URL(NOTES_SNAPSHOT_PATH, self.location.origin).href;
  const existingSnapRes = await cache.match(snapshotUrl);
  if (existingSnapRes) {
    try {
      const parsed = await existingSnapRes.json();
      const list = Array.isArray(parsed.notes) ? parsed.notes : [];
      const idx = list.findIndex((n) => String(n.id) === String(note.id));
      if (idx >= 0) list[idx] = note;
      else list.unshift(note);
      await cache.put(
        snapshotUrl,
        jsonResponse({
          version: 1,
          updatedAt: Date.now(),
          count: list.length,
          notes: list,
        })
      );
    } catch {}
  }

  return { id: note.id };
}

async function deleteSingleNoteFromCache(noteId) {
  if (noteId === undefined || noteId === null) return;
  const cache = await caches.open(CACHES.notes);
  await cache.delete(new URL(buildNoteItemPath(noteId), self.location.origin).href);
  for (const kind of ["audio", "drawing", "image"]) {
    await cache.delete(new URL(buildNoteMediaPath(noteId, kind), self.location.origin).href);
  }

  const snapshotUrl = new URL(NOTES_SNAPSHOT_PATH, self.location.origin).href;
  const existingSnapRes = await cache.match(snapshotUrl);
  if (existingSnapRes) {
    try {
      const parsed = await existingSnapRes.json();
      const nextList = (Array.isArray(parsed.notes) ? parsed.notes : []).filter(
        (n) => String(n.id) !== String(noteId)
      );
      await cache.put(
        snapshotUrl,
        jsonResponse({
          version: 1,
          updatedAt: Date.now(),
          count: nextList.length,
          notes: nextList,
        })
      );
    } catch {}
  }
}

async function migratePreviousNotesCaches() {
  const keys = await caches.keys();
  const oldNotesCaches = keys.filter(
    (key) => key.startsWith(`${CACHE_PREFIX}notes-`) && key !== CACHES.notes
  );
  if (oldNotesCaches.length === 0) return;

  const targetCache = await caches.open(CACHES.notes);
  for (const oldName of oldNotesCaches) {
    try {
      const oldCache = await caches.open(oldName);
      const reqs = await oldCache.keys();
      for (const req of reqs) {
        const alreadyThere = await targetCache.match(req);
        if (!alreadyThere) {
          const res = await oldCache.match(req);
          if (res) await targetCache.put(req, res);
        }
      }
    } catch {}
  }
}

async function getGranularCacheStats() {
  const [shellCache, assetsCache, notesCache, runtimeCache] = await Promise.all([
    caches.open(CACHES.shell),
    caches.open(CACHES.assets),
    caches.open(CACHES.notes),
    caches.open(CACHES.runtime),
  ]);
  const [shellKeys, assetKeys, noteKeys, runtimeKeys] = await Promise.all([
    shellCache.keys(),
    assetsCache.keys(),
    notesCache.keys(),
    runtimeCache.keys(),
  ]);

  let snapshotUpdatedAt = null;
  let notesCount = 0;
  try {
    const snapRes = await notesCache.match(new URL(NOTES_SNAPSHOT_PATH, self.location.origin).href);
    if (snapRes) {
      const snap = await snapRes.json();
      snapshotUpdatedAt = snap.updatedAt || null;
      notesCount = Number(snap.count || 0);
    }
  } catch {}

  return {
    version: CACHE_VERSION,
    shellEntries: shellKeys.length,
    assetEntries: assetKeys.length,
    notesEntries: noteKeys.length,
    notesCount,
    notesUpdatedAt: snapshotUpdatedAt,
    runtimeEntries: runtimeKeys.length,
  };
}

// ==============================================================================
// EVENTI LIFECYCLE SERVICE WORKER
// ==============================================================================
self.addEventListener("install", (event) => {
  event.waitUntil(precacheShellAndAssets().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  const activeNames = new Set(Object.values(CACHES));
  event.waitUntil(
    migratePreviousNotesCaches()
      .then(() => caches.keys())
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !activeNames.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ==============================================================================
// STRATEGIE DI CACHING GRANULARI PER TIPO DI RISORSA
// ==============================================================================
async function handleNotesVirtualRequest(request) {
  const cache = await caches.open(CACHES.notes);
  const cached = await cache.match(request);
  if (cached) return cached;
  return jsonResponse({ ok: false, cached: false, error: "Contenuto nota non trovato in cache" }, 404);
}

async function handleNavigationRequest(event) {
  const shellCache = await caches.open(CACHES.shell);
  const { race, networkPromise } = fetchWithTimeout(event.request, NAVIGATION_TIMEOUT_MS);

  // Aggiorna la cache shell anche se la risposta arriva dopo il timeout
  event.waitUntil(
    networkPromise
      .then((res) => {
        if (res && res.ok && (res.headers.get("content-type") || "").includes("text/html")) {
          return Promise.all([
            shellCache.put(event.request, withCachedHeaders(res.clone())),
            shellCache.put(new URL("/index.html", self.location.origin).href, withCachedHeaders(res.clone())),
            shellCache.put(new URL("/", self.location.origin).href, withCachedHeaders(res.clone())),
          ]);
        }
      })
      .catch(() => {})
  );

  try {
    const netRes = await race;
    if (netRes && netRes.ok) {
      return netRes;
    }
  } catch {
    // Fallback immediato alla cache su timeout o offline
  }

  return (
    (await shellCache.match(event.request, { ignoreSearch: true })) ||
    (await shellCache.match("/index.html")) ||
    (await shellCache.match("/")) ||
    new Response("App momentaneamente non disponibile offline.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    })
  );
}

async function handleShellAssetStaleWhileRevalidate(event, url) {
  const shellCache = await caches.open(CACHES.shell);
  const exactCached = await shellCache.match(event.request);
  const expectedKind = getExpectedKindForPath(url.pathname);

  const revalidatePromise = fetch(event.request)
    .then(async (netRes) => {
      if (isValidCacheableResponse(netRes, expectedKind)) {
        await cacheShellEntry(shellCache, event.request, netRes.clone());
      }
      return netRes;
    })
    .catch(() => null);

  if (exactCached) {
    event.waitUntil(revalidatePromise);
    return exactCached;
  }

  const netRes = await revalidatePromise;
  if (netRes && isValidCacheableResponse(netRes, expectedKind)) {
    return netRes;
  }

  const offlineFallback = await shellCache.match(event.request, { ignoreSearch: true });
  if (offlineFallback) {
    return offlineFallback;
  }

  return new Response("Risorsa app non disponibile offline.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

async function handleStaticAssetCacheFirst(event) {
  const assetsCache = await caches.open(CACHES.assets);
  const cached =
    (await assetsCache.match(event.request)) ||
    (await assetsCache.match(event.request, { ignoreSearch: true }));

  if (cached) {
    const cachedAt = Number(cached.headers.get("X-SW-Cached-At") || 0);
    if (!cachedAt || Date.now() - cachedAt > ASSET_SOFT_REFRESH_MS) {
      event.waitUntil(
        fetch(event.request)
          .then((netRes) => {
            if (isValidCacheableResponse(netRes, "asset")) {
              return assetsCache.put(event.request, withCachedHeaders(netRes));
            }
          })
          .catch(() => {})
      );
    }
    return cached;
  }

  try {
    const netRes = await fetch(event.request);
    if (isValidCacheableResponse(netRes, "asset")) {
      await assetsCache.put(event.request, withCachedHeaders(netRes.clone()));
    }
    return netRes;
  } catch {
    return new Response("", { status: 504, statusText: "Offline Asset Unavailable" });
  }
}

async function handleRuntimeNetworkFirst(event) {
  const runtimeCache = await caches.open(CACHES.runtime);
  const { race, networkPromise } = fetchWithTimeout(event.request, RUNTIME_TIMEOUT_MS);

  event.waitUntil(
    networkPromise
      .then(async (netRes) => {
        if (netRes && netRes.ok) {
          await runtimeCache.put(event.request, withCachedHeaders(netRes.clone()));
          await pruneCache(CACHES.runtime, MAX_RUNTIME_ENTRIES);
        }
      })
      .catch(() => {})
  );

  try {
    const netRes = await race;
    if (netRes && netRes.ok) {
      return netRes;
    }
  } catch {
    // fallback a runtime cache
  }

  const cached = await runtimeCache.match(event.request);
  if (cached) return cached;

  return new Response("Risorsa non disponibile offline.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // 0. Endpoint API sempre diretti verso il server (nessuna cache SW)
  if (url.pathname.startsWith("/api/")) return;

  // 1. Contenuti dinamici e allegati multimediali delle note (Cache-First dedicato)
  if (url.pathname.startsWith(NOTES_CACHE_PREFIX)) {
    event.respondWith(handleNotesVirtualRequest(event.request));
    return;
  }

  // 2. Scaricamento file offline singolo (lascia passare ?download=1 dal server)
  if (url.pathname === "/spese.html") {
    if (url.searchParams.get("download") === "1") return;
    event.respondWith(handleRuntimeNetworkFirst(event));
    return;
  }

  // 3. Navigazione HTML / App Shell principale (Network-First con timeout breve + fallback istantaneo)
  const acceptHeader = event.request.headers.get("accept") || "";
  if (event.request.mode === "navigate" || acceptHeader.includes("text/html")) {
    event.respondWith(handleNavigationRequest(event));
    return;
  }

  // 4. Script, fogli di stile e manifest della shell (Stale-While-Revalidate)
  if (SHELL_CANONICAL_PATHS.has(url.pathname)) {
    event.respondWith(handleShellAssetStaleWhileRevalidate(event, url));
    return;
  }

  // 5. Icone, immagini statiche e font (Cache-First con refresh differito)
  if (/\.(?:png|jpg|jpeg|svg|gif|webp|ico|woff2?|ttf|otf)$/i.test(url.pathname)) {
    event.respondWith(handleStaticAssetCacheFirst(event));
    return;
  }

  // 6. Altre risorse runtime same-origin (Network-First con cache limitata LRU)
  event.respondWith(handleRuntimeNetworkFirst(event));
});

// ==============================================================================
// COMUNICAZIONE CON IL CLIENT (SYNC NOTE DINAMICHE, PREWARM, DIAGNOSTICA)
// ==============================================================================
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  const reply = (payload) => {
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(payload);
    }
  };

  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    reply({ ok: true });
    return;
  }

  if (data.type === "SYNC_NOTES_SNAPSHOT") {
    event.waitUntil(
      syncNotesSnapshotToCache(data.notes, data.updatedAt)
        .then((stats) => reply({ ok: true, ...stats }))
        .catch(() => reply({ ok: false }))
    );
    return;
  }

  if (data.type === "UPSERT_NOTE_CACHE") {
    event.waitUntil(
      upsertSingleNoteInCache(data.note, data.snapshotMeta)
        .then((res) => reply({ ok: true, ...res }))
        .catch(() => reply({ ok: false }))
    );
    return;
  }

  if (data.type === "DELETE_NOTE_CACHE") {
    event.waitUntil(
      deleteSingleNoteFromCache(data.noteId)
        .then(() => reply({ ok: true }))
        .catch(() => reply({ ok: false }))
    );
    return;
  }

  if (data.type === "PREWARM_CACHES") {
    event.waitUntil(
      precacheShellAndAssets()
        .then(() => reply({ ok: true }))
        .catch(() => reply({ ok: false }))
    );
    return;
  }

  if (data.type === "GET_CACHE_STATS") {
    event.waitUntil(
      getGranularCacheStats()
        .then((stats) => reply({ ok: true, stats }))
        .catch(() => reply({ ok: false }))
    );
  }
});

// ==============================================================================
// NOTIFICHE SCADENZE
// ==============================================================================
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            client.postMessage({ type: "OPEN_REMINDERS" });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow("/?tab=reminders");
        }
      })
  );
});
