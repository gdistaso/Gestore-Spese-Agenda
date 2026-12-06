import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  onSnapshot,
  serverTimestamp,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);
let dbInstance;
try {
  dbInstance = initializeFirestore(
    app,
    {
      experimentalForceLongPolling: true,
      ignoreUndefinedProperties: true,
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}
export const db = dbInstance;
export const auth = getAuth(app);

export const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
};

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId || null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isTransientNetworkError(error) {
  if (!error) return false;
  const code = String(error.code || "").toLowerCase();
  const msg = String(error instanceof Error ? error.message : error).toLowerCase();
  return (
    code === "unavailable" ||
    msg.includes("unavailable") ||
    msg.includes("the client is offline") ||
    msg.includes("offline") ||
    msg.includes("network")
  );
}

let connectionTested = false;
async function testConnection() {
  if (connectionTested) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => {
        testConnection();
      }, { once: true });
    }
    return;
  }
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

testConnection();

const ALLOWED_EXPENSE_CATEGORIES = new Set([
  "Alimentari",
  "Trasporti",
  "Svago",
  "Casa",
  "Altro",
]);

function clampStr(val, maxLen) {
  return String(val ?? "").trim().slice(0, maxLen);
}

function clampNum(val, min = 0, max = 10000000) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function sanitizeDocId(rawId, fallbackPrefix = "item") {
  const cleaned = String(rawId ?? "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeShoppingPayload(item, uid) {
  return {
    ownerId: uid,
    clientId: clampNum(item.id || Date.now(), 0, 999999999999999),
    name: clampStr(item.name || "Articolo", 160) || "Articolo",
    category: clampStr(item.category || "Altro", 60),
    store: clampStr(item.store || "", 80),
    qty: clampNum(item.qty ?? 1, 0, 100000),
    unit: clampStr(item.unit || "", 24),
    price: clampNum(item.price ?? 0, 0, 1000000),
    checked: Boolean(item.checked),
    note: clampStr(item.note || "", 300),
    clientUpdatedAt: clampNum(item.updatedAt || item.id || Date.now(), 0, 9999999999999),
  };
}

function sanitizeExpensePayload(exp, uid, archived) {
  const cat = ALLOWED_EXPENSE_CATEGORIES.has(exp.category) ? exp.category : "Altro";
  const tags = Array.isArray(exp.tags)
    ? exp.tags
        .map((t) => clampStr(t, 40))
        .filter(Boolean)
        .slice(0, 10)
    : [];
  return {
    ownerId: uid,
    clientId: clampNum(exp.id || Date.now(), 0, 999999999999999),
    description: clampStr(exp.description || "Spesa", 160) || "Spesa",
    store: clampStr(exp.store || "", 80),
    category: cat,
    amount: clampNum(exp.amount ?? 0, 0, 10000000),
    originalAmount: clampNum(exp.originalAmount ?? exp.amount ?? 0, 0, 10000000),
    currency: clampStr(exp.originalCurrency || exp.currency || "EUR", 8) || "EUR",
    quantity: clampNum(exp.quantity ?? 1, 0, 100000),
    unit: clampStr(exp.unit || "", 24),
    date: clampStr(exp.date || "", 20),
    archived: Boolean(archived),
    tags,
    clientUpdatedAt: clampNum(exp.updatedAt || exp.id || Date.now(), 0, 9999999999999),
  };
}

function sanitizeReminderPayload(rem, uid, archived) {
  const type = rem.type === "Promemoria" ? "Promemoria" : "Scadenza";
  return {
    ownerId: uid,
    clientId: clampNum(rem.id || Date.now(), 0, 999999999999999),
    title: clampStr(rem.title || "Scadenza", 160) || "Scadenza",
    type,
    category: clampStr(rem.category || "Altro", 60),
    dueDate: clampStr(rem.dueDate || "", 20),
    dueTime: clampStr(rem.dueTime || "", 10),
    amount: clampNum(rem.amount ?? 0, 0, 10000000),
    recurrence: clampStr(rem.recurrence || "Nessuna", 40),
    note: clampStr(rem.note || "", 400),
    completed: Boolean(rem.completed),
    archived: Boolean(archived),
    archiveStatus: clampStr(rem.archiveStatus || "", 40),
    clientUpdatedAt: clampNum(
      rem.updatedAt || rem.archivedAt || rem.completedAt || rem.id || Date.now(),
      0,
      9999999999999
    ),
  };
}

function sanitizeNotePayload(note, uid) {
  const checklist = Array.isArray(note.checklist)
    ? note.checklist
        .slice(0, 100)
        .map((c, idx) => ({
          id: clampNum(c?.id || idx + 1, 0, 999999999999999),
          text: clampStr(c?.text || "", 500),
          done: Boolean(c?.done),
        }))
        .filter((c) => c.text.length > 0)
    : [];
  return {
    ownerId: uid,
    clientId: clampNum(note.id || Date.now(), 0, 999999999999999),
    title: clampStr(note.title || "Nota", 120) || "Nota",
    category: clampStr(note.category || "Generale", 60),
    content: clampStr(note.content || "", 20000),
    checklist,
    pinned: Boolean(note.pinned),
    hasMedia: Boolean(note.audioData || note.drawingData || note.imageData || note.hasMedia),
    clientUpdatedAt: clampNum(note.updatedAt || note.createdAt || note.id || Date.now(), 0, 9999999999999),
  };
}

function sanitizeRecurringPayload(rule, uid) {
  const cat = ALLOWED_EXPENSE_CATEGORIES.has(rule.category) ? rule.category : "Casa";
  const freq = rule.frequency === "Settimanale" ? "Settimanale" : "Mensile";
  return {
    ownerId: uid,
    clientId: clampNum(rule.id || Date.now(), 0, 999999999999999),
    description: clampStr(rule.description || "Spesa fissa", 160) || "Spesa fissa",
    store: clampStr(rule.store || "", 80),
    category: cat,
    amount: clampNum(rule.amount ?? 0, 0, 10000000),
    frequency: freq,
    dayOfMonth: clampNum(rule.dayOfMonth ?? 1, 1, 31),
    active: rule.active !== false,
    lastAppliedKey: clampStr(rule.lastAppliedKey || "", 32),
    clientUpdatedAt: clampNum(rule.updatedAt || rule.id || Date.now(), 0, 9999999999999),
  };
}

function sanitizeQuickPresetPayload(preset, uid) {
  const cat = ALLOWED_EXPENSE_CATEGORIES.has(preset.category) ? preset.category : "Altro";
  return {
    ownerId: uid,
    clientId: clampNum(preset.id || Date.now(), 0, 999999999999999),
    label: clampStr(preset.label || "Spesa", 50) || "Spesa",
    description: clampStr(preset.description || preset.label || "Spesa", 120) || "Spesa",
    store: clampStr(preset.store || "", 80),
    category: cat,
    amount: clampNum(preset.amount ?? 0, 0, 10000000),
    icon: clampStr(preset.icon || "⚡", 16),
    clientUpdatedAt: clampNum(preset.updatedAt || preset.id || Date.now(), 0, 9999999999999),
  };
}

function sanitizeBudgetsPayload(budgets, uid) {
  return {
    ownerId: uid,
    Alimentari: clampNum(budgets?.Alimentari ?? 0, 0, 1000000),
    Trasporti: clampNum(budgets?.Trasporti ?? 0, 0, 1000000),
    Svago: clampNum(budgets?.Svago ?? 0, 0, 1000000),
    Casa: clampNum(budgets?.Casa ?? 0, 0, 1000000),
    Altro: clampNum(budgets?.Altro ?? 0, 0, 1000000),
    clientUpdatedAt: clampNum(budgets?.updatedAt || Date.now(), 0, 9999999999999),
  };
}

function sanitizePreferencesPayload(prefs, uid) {
  const order = Array.isArray(prefs?.indexOrder)
    ? prefs.indexOrder.map((s) => clampStr(s, 40)).filter(Boolean).slice(0, 10)
    : ["weather", "quickActions", "reminders", "notes"];
  const hidden = Array.isArray(prefs?.hiddenIndexBlocks)
    ? prefs.hiddenIndexBlocks.map((s) => clampStr(s, 40)).filter(Boolean).slice(0, 10)
    : [];
  return {
    ownerId: uid,
    theme: prefs?.theme === "dark" ? "dark" : "light",
    weatherCity: clampStr(prefs?.weatherCity || "", 120),
    weatherTempUnit: prefs?.weatherTempUnit === "F" ? "F" : "C",
    weatherWindUnit: prefs?.weatherWindUnit === "ms" ? "ms" : "kmh",
    monthlyIncome: clampNum(prefs?.monthlyIncome ?? 0, 0, 10000000),
    savingsGoalName: clampStr(prefs?.savingsGoalName || "", 120),
    savingsGoalTarget: clampNum(prefs?.savingsGoalTarget ?? 0, 0, 100000000),
    indexOrder: order,
    hiddenIndexBlocks: hidden,
    clientUpdatedAt: clampNum(prefs?.updatedAt || Date.now(), 0, 9999999999999),
  };
}

let currentUser = null;
let authReady = false;
let syncState = "local"; // "local" | "syncing" | "synced" | "error"
let lastSyncAt = 0;
let lastSyncError = "";
let activeUnsubscribers = [];
const knownRemoteHashes = new Map(); // path -> stable JSON signature
const syncListeners = new Set();
let pendingPushTimer = null;
let pendingSnapshotGetter = null;
let onRemotePullCallback = null;
let isApplyingRemotePull = false;

function notifySyncListeners() {
  const snapshot = {
    authReady,
    user: currentUser
      ? {
          uid: currentUser.uid,
          email: currentUser.email || "",
          displayName: currentUser.displayName || "",
          photoURL: currentUser.photoURL || "",
        }
      : null,
    syncState,
    lastSyncAt,
    lastSyncError,
  };
  syncListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

function stablePayloadHash(obj) {
  return JSON.stringify(obj);
}

async function upsertValidatedDoc(pathStr, docRef, createOrUpdateFields) {
  const hash = stablePayloadHash(createOrUpdateFields);
  if (knownRemoteHashes.get(pathStr) === hash) {
    return false; // No-op skip for quota efficiency
  }

  try {
    if (knownRemoteHashes.has(pathStr)) {
      const updateBody = { ...createOrUpdateFields, updatedAt: serverTimestamp() };
      delete updateBody.ownerId;
      delete updateBody.createdAt;
      await updateDoc(docRef, updateBody);
    } else {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const updateBody = { ...createOrUpdateFields, updatedAt: serverTimestamp() };
        delete updateBody.ownerId;
        delete updateBody.createdAt;
        await updateDoc(docRef, updateBody);
      } else {
        await setDoc(docRef, {
          ...createOrUpdateFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    knownRemoteHashes.set(pathStr, hash);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, pathStr);
  }
}

async function ensureUserWorkspaceAndProfile(user) {
  const uid = user.uid;
  const workspacePath = `users/${uid}`;
  const workspaceRef = doc(db, "users", uid);

  try {
    const wsSnap = await getDoc(workspaceRef);
    if (!wsSnap.exists()) {
      await setDoc(workspaceRef, {
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, workspacePath);
  }

  const profilePath = `users/${uid}/private/profile`;
  const profileRef = doc(db, "users", uid, "private", "profile");
  await upsertValidatedDoc(profilePath, profileRef, {
    ownerId: uid,
    email: clampStr(user.email || "", 200),
    displayName: clampStr(user.displayName || "", 120),
  });
}

function getSyncedIdsStorageKey(uid, subcollectionName) {
  return `gs_fb_synced_ids_${uid}_${subcollectionName}`;
}

function getPendingDeletesStorageKey(uid) {
  return `gs_fb_pending_deletes_${uid}`;
}

function loadSyncedIdsSet(uid, subcollectionName) {
  try {
    const raw = localStorage.getItem(getSyncedIdsStorageKey(uid, subcollectionName));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function saveSyncedIdsSet(uid, subcollectionName, idsSet) {
  try {
    localStorage.setItem(
      getSyncedIdsStorageKey(uid, subcollectionName),
      JSON.stringify(Array.from(idsSet))
    );
  } catch {}
}

function loadPendingDeletes(uid) {
  try {
    const raw = localStorage.getItem(getPendingDeletesStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingDeletes(uid, items) {
  try {
    localStorage.setItem(getPendingDeletesStorageKey(uid), JSON.stringify(items));
  } catch {}
}

function enqueuePendingDelete(uid, subcollectionName, docId) {
  if (!uid || !subcollectionName || !docId) return;
  const list = loadPendingDeletes(uid);
  const exists = list.some((x) => x.subcollectionName === subcollectionName && x.docId === docId);
  if (!exists) {
    list.push({ subcollectionName, docId });
    savePendingDeletes(uid, list);
  }
}

async function flushPendingDeletes(uid) {
  const pending = loadPendingDeletes(uid);
  if (pending.length === 0) return;
  const remaining = [];
  for (const entry of pending) {
    const { subcollectionName, docId } = entry || {};
    if (!subcollectionName || !docId) continue;
    const pathStr = `users/${uid}/${subcollectionName}/${docId}`;
    try {
      await deleteDoc(doc(db, "users", uid, subcollectionName, docId));
      knownRemoteHashes.delete(pathStr);
      const synced = loadSyncedIdsSet(uid, subcollectionName);
      synced.delete(docId);
      saveSyncedIdsSet(uid, subcollectionName, synced);
    } catch (error) {
      if (isTransientNetworkError(error)) {
        remaining.push(entry);
      }
    }
  }
  savePendingDeletes(uid, remaining);
}

async function syncCollectionItems(uid, subcollectionName, localItemsMap, sanitizeFn) {
  const colPath = `users/${uid}/${subcollectionName}`;
  const colRef = collection(db, "users", uid, subcollectionName);
  const q = query(colRef, where("ownerId", "==", uid), limit(400));

  let remoteSnap;
  try {
    remoteSnap = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }

  const prevSyncedIds = loadSyncedIdsSet(uid, subcollectionName);
  const pendingDeleteSet = new Set(
    loadPendingDeletes(uid)
      .filter((x) => x.subcollectionName === subcollectionName)
      .map((x) => String(x.docId))
  );

  const remoteById = new Map();
  remoteSnap.forEach((docSnap) => {
    const data = docSnap.data();
    const docId = docSnap.id;
    if (pendingDeleteSet.has(docId)) return;
    const payloadCopy = { ...data };
    delete payloadCopy.createdAt;
    delete payloadCopy.updatedAt;
    knownRemoteHashes.set(`${colPath}/${docId}`, stablePayloadHash(payloadCopy));
    remoteById.set(docId, data);
  });

  // Push local items missing or newer on local (excluding items previously synced & deleted remotely)
  for (const [docId, rawItem] of localItemsMap.entries()) {
    if (pendingDeleteSet.has(docId)) continue;
    const cleanPayload = sanitizeFn(rawItem, uid);
    const remoteItem = remoteById.get(docId);
    if (!remoteItem && prevSyncedIds.has(docId)) {
      // Previously existed remotely and now gone -> respect remote deletion
      continue;
    }
    const localTs = Number(cleanPayload.clientUpdatedAt || 0);
    const remoteTs = Number(remoteItem?.clientUpdatedAt || 0);
    if (!remoteItem || localTs > remoteTs) {
      await upsertValidatedDoc(`${colPath}/${docId}`, doc(db, "users", uid, subcollectionName, docId), cleanPayload);
      remoteById.set(docId, cleanPayload);
    }
  }

  saveSyncedIdsSet(uid, subcollectionName, new Set(remoteById.keys()));
  return remoteById;
}

function cleanupListeners() {
  activeUnsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch {}
  });
  activeUnsubscribers = [];
}

function attachRealtimeListeners(uid) {
  cleanupListeners();
  if (!uid || !authReady) return;

  const subcollections = [
    "shopping",
    "expenses",
    "reminders",
    "notes",
    "recurringExpenses",
    "quickPresets",
  ];

  subcollections.forEach((subName) => {
    const colPath = `users/${uid}/${subName}`;
    const q = query(collection(db, "users", uid, subName), where("ownerId", "==", uid), limit(400));
    let initialized = false;
    const unsub = onSnapshot(
      q,
      () => {
        if (!initialized) {
          initialized = true;
          return;
        }
        if (typeof onRemotePullCallback === "function" && !isApplyingRemotePull) {
          syncNow().catch(() => {});
        }
      },
      (error) => {
        if (isTransientNetworkError(error)) {
          syncState = "error";
          lastSyncError = "Connessione al cloud temporaneamente non disponibile. I dati restano salvati in locale.";
          notifySyncListeners();
          return;
        }
        handleFirestoreError(error, OperationType.LIST, colPath);
      }
    );
    activeUnsubscribers.push(unsub);
  });
}

async function performFullSync(localSnapshot) {
  if (!currentUser || !authReady || !localSnapshot) return null;
  const uid = currentUser.uid;
  syncState = "syncing";
  lastSyncError = "";
  notifySyncListeners();

  try {
    await ensureUserWorkspaceAndProfile(currentUser);
    await flushPendingDeletes(uid);

    // 1. Shopping
    const shoppingMap = new Map();
    (localSnapshot.shoppingList || []).forEach((item) => {
      const docId = sanitizeDocId(item.id, "shop");
      shoppingMap.set(docId, item);
    });
    const remoteShopping = await syncCollectionItems(uid, "shopping", shoppingMap, sanitizeShoppingPayload);

    // 2. Expenses (active + archived history)
    const expensesMap = new Map();
    const activeIds = new Set((localSnapshot.expenses || []).map((e) => String(e.id)));
    (localSnapshot.expenseHistory || []).forEach((exp) => {
      const isArchived = !activeIds.has(String(exp.id));
      const docId = sanitizeDocId(exp.id, "exp");
      expensesMap.set(docId, { ...exp, __archived: isArchived });
    });
    (localSnapshot.expenses || []).forEach((exp) => {
      const docId = sanitizeDocId(exp.id, "exp");
      expensesMap.set(docId, { ...exp, __archived: false });
    });
    const remoteExpenses = await syncCollectionItems(uid, "expenses", expensesMap, (item, userUid) =>
      sanitizeExpensePayload(item, userUid, Boolean(item.__archived))
    );

    // 3. Reminders (active + archive)
    const remindersMap = new Map();
    (localSnapshot.remindersList || []).forEach((r) => {
      const docId = sanitizeDocId(r.id, "rem");
      remindersMap.set(docId, { ...r, __archived: false });
    });
    (localSnapshot.remindersArchive || []).forEach((r) => {
      const docId = sanitizeDocId(r.id, "rem");
      remindersMap.set(docId, { ...r, __archived: true });
    });
    const remoteReminders = await syncCollectionItems(uid, "reminders", remindersMap, (item, userUid) =>
      sanitizeReminderPayload(item, userUid, Boolean(item.__archived))
    );

    // 4. Notes (preserve local media fields separately!)
    const notesMap = new Map();
    (localSnapshot.notesList || []).forEach((n) => {
      const docId = sanitizeDocId(n.id, "note");
      notesMap.set(docId, n);
    });
    const remoteNotes = await syncCollectionItems(uid, "notes", notesMap, sanitizeNotePayload);

    // 5. Recurring expenses
    const recurringMap = new Map();
    (localSnapshot.recurringExpenses || []).forEach((r) => {
      const docId = sanitizeDocId(r.id, "rec");
      recurringMap.set(docId, r);
    });
    const remoteRecurring = await syncCollectionItems(
      uid,
      "recurringExpenses",
      recurringMap,
      sanitizeRecurringPayload
    );

    // 6. Quick presets
    const presetsMap = new Map();
    (localSnapshot.quickPresets || []).forEach((p) => {
      const docId = sanitizeDocId(p.id, "preset");
      presetsMap.set(docId, p);
    });
    const remotePresets = await syncCollectionItems(
      uid,
      "quickPresets",
      presetsMap,
      sanitizeQuickPresetPayload
    );

    // 7. Budgets doc
    const budgetsPath = `users/${uid}/budgets/monthly`;
    const budgetsRef = doc(db, "users", uid, "budgets", "monthly");
    let remoteBudgets = null;
    try {
      const bSnap = await getDoc(budgetsRef);
      if (bSnap.exists()) {
        remoteBudgets = bSnap.data();
        const copy = { ...remoteBudgets };
        delete copy.createdAt;
        delete copy.updatedAt;
        knownRemoteHashes.set(budgetsPath, stablePayloadHash(copy));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, budgetsPath);
    }
    const localBudgetsPayload = sanitizeBudgetsPayload(localSnapshot.categoryBudgets, uid);
    if (!remoteBudgets || localBudgetsPayload.clientUpdatedAt > Number(remoteBudgets.clientUpdatedAt || 0)) {
      await upsertValidatedDoc(budgetsPath, budgetsRef, localBudgetsPayload);
      remoteBudgets = localBudgetsPayload;
    }

    // 8. Preferences doc
    const prefsPath = `users/${uid}/preferences/app`;
    const prefsRef = doc(db, "users", uid, "preferences", "app");
    let remotePrefs = null;
    try {
      const pSnap = await getDoc(prefsRef);
      if (pSnap.exists()) {
        remotePrefs = pSnap.data();
        const copy = { ...remotePrefs };
        delete copy.createdAt;
        delete copy.updatedAt;
        knownRemoteHashes.set(prefsPath, stablePayloadHash(copy));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, prefsPath);
    }
    const localPrefsPayload = sanitizePreferencesPayload(localSnapshot.preferences, uid);
    if (!remotePrefs || localPrefsPayload.clientUpdatedAt > Number(remotePrefs.clientUpdatedAt || 0)) {
      await upsertValidatedDoc(prefsPath, prefsRef, localPrefsPayload);
      remotePrefs = localPrefsPayload;
    }

    // Build merged result for client state
    const mergedShopping = Array.from(remoteShopping.values())
      .map((s) => ({
        id: Number(s.clientId),
        name: s.name,
        category: s.category,
        store: s.store,
        qty: Number(s.qty || 1),
        unit: s.unit || "",
        price: Number(s.price || 0),
        checked: Boolean(s.checked),
        note: s.note || "",
        updatedAt: Number(s.clientUpdatedAt || s.clientId),
      }))
      .sort((a, b) => b.id - a.id);

    const allExpenses = Array.from(remoteExpenses.values())
      .map((e) => ({
        id: Number(e.clientId),
        description: e.description,
        store: e.store || "",
        category: e.category,
        amount: Number(e.amount || 0),
        originalAmount: Number(e.originalAmount || e.amount || 0),
        originalCurrency: e.currency || "EUR",
        quantity: Number(e.quantity || 1),
        unit: e.unit || "",
        date: e.date || "",
        tags: Array.isArray(e.tags) ? e.tags : [],
        archived: Boolean(e.archived),
        updatedAt: Number(e.clientUpdatedAt || e.clientId),
      }))
      .sort((a, b) => b.id - a.id);

    const mergedActiveExpenses = allExpenses
      .filter((e) => !e.archived)
      .map(({ archived, ...rest }) => rest);
    const mergedHistoryExpenses = allExpenses.map(({ archived, ...rest }) => rest);

    const localRemindersById = new Map(
      [...(localSnapshot.remindersList || []), ...(localSnapshot.remindersArchive || [])].map((r) => [
        String(r.id),
        r,
      ])
    );
    const allReminders = Array.from(remoteReminders.values())
      .map((r) => {
        const localMatch = localRemindersById.get(String(r.clientId));
        return {
          id: Number(r.clientId),
          title: r.title,
          type: r.type,
          category: r.category,
          dueDate: r.dueDate || "",
          dueTime: r.dueTime || "",
          priority: localMatch?.priority || "Normale",
          amount: Number(r.amount || 0),
          recurrence: r.recurrence || "Nessuna",
          note: r.note || "",
          completed: Boolean(r.completed),
          archived: Boolean(r.archived),
          archiveStatus: r.archiveStatus || "",
          archivedAt: localMatch?.archivedAt || (r.archived ? Number(r.clientUpdatedAt || Date.now()) : undefined),
          updatedAt: Number(r.clientUpdatedAt || r.clientId),
        };
      })
      .sort((a, b) => b.id - a.id);

    const mergedRemindersList = allReminders
      .filter((r) => !r.archived)
      .map(({ archived, archivedAt, ...rest }) => rest);
    const mergedRemindersArchive = allReminders
      .filter((r) => r.archived)
      .map(({ archived, ...rest }) => rest);

    const localNotesById = new Map(
      (localSnapshot.notesList || []).map((n) => [String(n.id), n])
    );
    const mergedNotesList = Array.from(remoteNotes.values())
      .map((n) => {
        const localMatch = localNotesById.get(String(n.clientId));
        return {
          id: Number(n.clientId),
          title: n.title,
          category: n.category || "Generale",
          content: n.content || "",
          checklist: Array.isArray(n.checklist) ? n.checklist : [],
          pinned: Boolean(n.pinned),
          audioData: localMatch?.audioData || "",
          drawingData: localMatch?.drawingData || "",
          imageData: localMatch?.imageData || "",
          createdAt: Number(localMatch?.createdAt || n.clientId),
          updatedAt: Number(n.clientUpdatedAt || n.clientId),
        };
      })
      .sort((a, b) => (b.updatedAt || b.id) - (a.updatedAt || a.id));

    const mergedRecurring = Array.from(remoteRecurring.values())
      .map((r) => ({
        id: Number(r.clientId),
        description: r.description,
        store: r.store || "",
        category: r.category,
        amount: Number(r.amount || 0),
        frequency: r.frequency,
        dayOfMonth: Number(r.dayOfMonth || 1),
        active: Boolean(r.active),
        lastAppliedKey: r.lastAppliedKey || "",
        updatedAt: Number(r.clientUpdatedAt || r.clientId),
      }))
      .sort((a, b) => b.id - a.id);

    const mergedPresets = Array.from(remotePresets.values())
      .map((p) => ({
        id: Number(p.clientId),
        label: p.label,
        description: p.description,
        store: p.store || "",
        category: p.category,
        amount: Number(p.amount || 0),
        icon: p.icon || "⚡",
        updatedAt: Number(p.clientUpdatedAt || p.clientId),
      }))
      .sort((a, b) => a.id - b.id);

    syncState = "synced";
    lastSyncAt = Date.now();
    notifySyncListeners();

    return {
      shoppingList: mergedShopping,
      expenses: mergedActiveExpenses,
      expenseHistory: mergedHistoryExpenses,
      remindersList: mergedRemindersList,
      remindersArchive: mergedRemindersArchive,
      notesList: mergedNotesList,
      recurringExpenses: mergedRecurring,
      quickPresets: mergedPresets,
      categoryBudgets: remoteBudgets,
      preferences: remotePrefs,
    };
  } catch (err) {
    syncState = "error";
    lastSyncError = err && err.message ? err.message : "Errore sincronizzazione cloud";
    notifySyncListeners();
    throw err;
  }
}

let activeSyncPromise = null;

async function syncNow() {
  if (!currentUser || !authReady || typeof pendingSnapshotGetter !== "function") {
    return null;
  }
  if (activeSyncPromise) {
    return activeSyncPromise;
  }
  activeSyncPromise = (async () => {
    const localSnapshot = pendingSnapshotGetter();
    const merged = await performFullSync(localSnapshot);
    if (merged && typeof onRemotePullCallback === "function") {
      isApplyingRemotePull = true;
      try {
        onRemotePullCallback(merged);
      } finally {
        isApplyingRemotePull = false;
      }
    }
    return merged;
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

function schedulePushSync() {
  if (!currentUser || !authReady || isApplyingRemotePull) return;
  if (pendingPushTimer) clearTimeout(pendingPushTimer);
  pendingPushTimer = setTimeout(() => {
    pendingPushTimer = null;
    syncNow().catch(() => {});
  }, 1500);
}

async function deleteRemoteItem(subcollectionName, itemId) {
  if (!currentUser || !authReady || !itemId) return;
  const uid = currentUser.uid;
  const docId = sanitizeDocId(itemId, "item");
  const pathStr = `users/${uid}/${subcollectionName}/${docId}`;
  const synced = loadSyncedIdsSet(uid, subcollectionName);
  synced.delete(docId);
  saveSyncedIdsSet(uid, subcollectionName, synced);

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    enqueuePendingDelete(uid, subcollectionName, docId);
    return;
  }

  try {
    await deleteDoc(doc(db, "users", uid, subcollectionName, docId));
    knownRemoteHashes.delete(pathStr);
  } catch (error) {
    if (isTransientNetworkError(error)) {
      enqueuePendingDelete(uid, subcollectionName, docId);
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, pathStr);
  }
}

onAuthStateChanged(auth, (user) => {
  currentUser = user || null;
  authReady = true;
  if (!currentUser) {
    cleanupListeners();
    knownRemoteHashes.clear();
    syncState = "local";
    lastSyncError = "";
    notifySyncListeners();
  } else {
    syncState = "syncing";
    notifySyncListeners();
    syncNow()
      .then(() => {
        attachRealtimeListeners(currentUser.uid);
      })
      .catch(() => {});
  }
});

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (currentUser && authReady && !isApplyingRemotePull) {
      syncNow()
        .then(() => {
          if (activeUnsubscribers.length === 0 && currentUser) {
            attachRealtimeListeners(currentUser.uid);
          }
        })
        .catch(() => {});
    }
  });
}

export const AppFirebaseSync = {
  init({ getSnapshot, applyMergedSnapshot }) {
    pendingSnapshotGetter = getSnapshot;
    onRemotePullCallback = applyMergedSnapshot;
    notifySyncListeners();
    if (currentUser && authReady) {
      syncNow()
        .then(() => attachRealtimeListeners(currentUser.uid))
        .catch(() => {});
    }
  },
  subscribe(cb) {
    if (typeof cb === "function") {
      syncListeners.add(cb);
      notifySyncListeners();
      return () => syncListeners.delete(cb);
    }
    return () => {};
  },
  async signInWithGoogle() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  },
  async signOutUser() {
    cleanupListeners();
    knownRemoteHashes.clear();
    await signOut(auth);
  },
  syncNow,
  schedulePushSync,
  deleteRemoteItem,
  getStatus() {
    return {
      authReady,
      user: currentUser
        ? {
            uid: currentUser.uid,
            email: currentUser.email || "",
            displayName: currentUser.displayName || "",
          }
        : null,
      syncState,
      lastSyncAt,
      lastSyncError,
    };
  },
};

if (typeof window !== "undefined") {
  window.AppFirebaseSync = AppFirebaseSync;
}
