// ==============================================================================
// 0. UTILITÀ SICUREZZA, MODALE CONFERMA E TOAST
// ==============================================================================
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ==============================================================================
// 0B. VERSIONE ASSET, PERSISTENZA INDEXEDDB, SYNC CLOUD & DARK MODE
// ==============================================================================
const APP_ASSET_VERSION = "29.1";
const THEME_STORAGE_KEY = "app_theme_preference";
const PREFS_UPDATED_AT_KEY = "app_preferences_updated_at";
const CATEGORY_BUDGETS_KEY = "category_budgets";
const CATEGORY_BUDGETS_UPDATED_AT_KEY = "category_budgets_updated_at";
const RECURRING_EXPENSES_KEY = "recurring_expenses";
const QUICK_PRESETS_KEY = "quick_presets";

const ALL_IDB_SYNC_KEYS = [
  "current_expenses",
  "expenses",
  "expense_history",
  "shopping_list",
  "reminders_list",
  "reminders_archive",
  "notes_list",
  "savings_plan",
  "index_layout_config",
  "app_theme_preference",
  PREFS_UPDATED_AT_KEY,
  CATEGORY_BUDGETS_KEY,
  CATEGORY_BUDGETS_UPDATED_AT_KEY,
  RECURRING_EXPENSES_KEY,
  QUICK_PRESETS_KEY,
  "expense_tags",
  "frequent_items",
  "frequent_stores",
  "weather_widget_settings",
  "weather_widget_location",
];

let preferencesUpdatedAt = Number(localStorage.getItem(PREFS_UPDATED_AT_KEY) || 0) || 0;
let categoryBudgetsUpdatedAt = Number(localStorage.getItem(CATEGORY_BUDGETS_UPDATED_AT_KEY) || 0) || 0;
let suppressCloudSyncPush = false;

function uiDebounce(fn, delayMs = 180) {
  if (typeof window !== "undefined" && window.AppEnhancements?.debounce) {
    return window.AppEnhancements.debounce(fn, delayMs);
  }
  let t = null;
  return function (...args) {
    if (t) clearTimeout(t);
    t = setTimeout(() => {
      t = null;
      fn.apply(this, args);
    }, delayMs);
  };
}

function scheduleCloudSyncPush() {
  if (suppressCloudSyncPush) return;
  if (typeof window !== "undefined" && window.AppFirebaseSync?.schedulePushSync) {
    window.AppFirebaseSync.schedulePushSync();
  }
}

function notifyCloudDelete(subcollectionName, itemId) {
  if (suppressCloudSyncPush || !itemId) return;
  if (typeof window !== "undefined" && window.AppFirebaseSync?.deleteRemoteItem) {
    window.AppFirebaseSync.deleteRemoteItem(subcollectionName, itemId).catch(() => {});
  }
}

function persistAppKey(key, value, options = {}) {
  const { syncCloud = true, localStorageValue = undefined } = options;
  if (typeof window !== "undefined" && window.AppLocalDB?.set) {
    window.AppLocalDB.set(key, value).catch(() => {});
  }
  try {
    const lsVal = localStorageValue !== undefined ? localStorageValue : value;
    const serialized = typeof lsVal === "string" ? lsVal : JSON.stringify(lsVal);
    localStorage.setItem(key, serialized);
  } catch {}
  if (syncCloud) {
    scheduleCloudSyncPush();
  }
}

const btnThemeToggle = document.getElementById("btn-theme-toggle");

function getInitialThemePreference() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {}
  if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

function applyThemePreference(theme, persist = false) {
  const normalized = theme === "dark" ? "dark" : "light";
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", normalized);
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute("content", normalized === "dark" ? "#0b1120" : "#2563eb");
    }
  }

  if (btnThemeToggle) {
    const iconEl = btnThemeToggle.querySelector(".theme-toggle-icon");
    const labelEl = btnThemeToggle.querySelector(".theme-toggle-label");
    const isDark = normalized === "dark";
    if (iconEl) iconEl.textContent = isDark ? "☀️" : "🌙";
    if (labelEl) labelEl.textContent = isDark ? "Chiaro" : "Scuro";
    btnThemeToggle.setAttribute("aria-pressed", isDark ? "true" : "false");
    btnThemeToggle.setAttribute(
      "aria-label",
      isDark ? "Passa alla modalità chiara" : "Attiva modalità scura"
    );
    btnThemeToggle.setAttribute(
      "title",
      isDark ? "Passa al tema chiaro" : "Passa al tema scuro"
    );
  }

  if (persist) {
    preferencesUpdatedAt = Date.now();
    persistAppKey(PREFS_UPDATED_AT_KEY, preferencesUpdatedAt, { syncCloud: false });
    persistAppKey(THEME_STORAGE_KEY, normalized, { syncCloud: true });
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("app-theme-changed", { detail: { theme: normalized } }));
  }
}

applyThemePreference(getInitialThemePreference(), false);

if (btnThemeToggle) {
  btnThemeToggle.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    applyThemePreference(next, true);
  });
}

const confirmOverlay = document.getElementById("app-confirm-overlay");
const confirmMessageEl = document.getElementById("app-confirm-message");
const confirmCancelBtn = document.getElementById("app-confirm-cancel");
const confirmOkBtn = document.getElementById("app-confirm-ok");
const toastEl = document.getElementById("app-toast");

let pendingConfirmCallback = null;
let toastTimer = null;

function showToast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.add("visible");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("visible");
  }, 2600);
}

function showConfirm(message, onConfirm) {
  pendingConfirmCallback = onConfirm;
  confirmMessageEl.textContent = message;
  confirmOverlay.style.display = "flex";
  confirmOkBtn.focus();
}

function closeConfirm() {
  confirmOverlay.style.display = "none";
  pendingConfirmCallback = null;
}

confirmCancelBtn.addEventListener("click", closeConfirm);
confirmOverlay.addEventListener("click", (e) => {
  if (e.target === confirmOverlay) closeConfirm();
});
confirmOkBtn.addEventListener("click", () => {
  const cb = pendingConfirmCallback;
  closeConfirm();
  if (typeof cb === "function") cb();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && confirmOverlay.style.display === "flex") {
    closeConfirm();
  }
});

// ==============================================================================
// 1. STATO DELL'APPLICAZIONE
// ==============================================================================
// Spese della sessione/spesa corrente
let currentExpenses = JSON.parse(localStorage.getItem("current_expenses"));
// Storico permanente di tutte le spese registrate
let expenseHistory = JSON.parse(localStorage.getItem("expense_history"));
// Recupero da versione precedente per retrocompatibilità
const legacyExpenses = JSON.parse(localStorage.getItem("expenses")) || [];

if (!expenseHistory) {
  expenseHistory = Array.isArray(legacyExpenses) ? [...legacyExpenses] : [];
  localStorage.setItem("expense_history", JSON.stringify(expenseHistory));
} else {
  legacyExpenses.forEach((exp) => {
    if (!expenseHistory.some((h) => h.id === exp.id)) {
      expenseHistory.push(exp);
    }
  });
  localStorage.setItem("expense_history", JSON.stringify(expenseHistory));
}

if (!currentExpenses) {
  currentExpenses = Array.isArray(legacyExpenses) ? [...legacyExpenses] : [];
  localStorage.setItem("current_expenses", JSON.stringify(currentExpenses));
}

// 'expenses' gestisce la sessione corrente per la Scheda Spese
let expenses = currentExpenses;
let currentFilter = "ALL";

// Nomi dei mesi e giorni in italiano
const MONTH_NAMES = [
  "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
  "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre"
];

// Modalità Report attiva ("monthly" o "yearly")
let reportMode = "monthly";
let selectedReportMonth = ""; // formato "YYYY-MM"
let selectedReportYear = "";  // formato "YYYY"
let reportTagFilter = "ALL";  // "ALL" oppure "#tag"

// TAG PERSONALIZZATI PER SPESE
const DEFAULT_EXPENSE_TAGS = ["#lavoro", "#casa", "#emergenza"];

function normalizeExpenseTag(rawTag) {
  if (rawTag === null || rawTag === undefined) return "";
  let clean = String(rawTag).trim().toLowerCase();
  clean = clean.replace(/^#+/, "");
  clean = clean.replace(/[^a-z0-9àèéìòù_-]/gi, "");
  if (!clean) return "";
  return `#${clean}`;
}

function parseExpenseTagsInput(rawInput) {
  if (!rawInput) return [];
  const parts = String(rawInput).split(/[\s,;]+/);
  const seen = new Set();
  const result = [];
  parts.forEach((p) => {
    const tag = normalizeExpenseTag(p);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      result.push(tag);
    }
  });
  return result;
}

function normalizeExpenseTagsArray(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  tags.forEach((t) => {
    const norm = normalizeExpenseTag(t);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  });
  return out;
}

function buildInitialExpenseTags() {
  const map = new Set(DEFAULT_EXPENSE_TAGS);
  try {
    const saved = JSON.parse(localStorage.getItem("expense_tags") || "[]");
    if (Array.isArray(saved)) {
      saved.forEach((t) => {
        const norm = normalizeExpenseTag(t);
        if (norm) map.add(norm);
      });
    }
  } catch {
    // ignore
  }
  [...expenseHistory, ...expenses].forEach((exp) => {
    normalizeExpenseTagsArray(exp.tags).forEach((t) => map.add(t));
  });
  return Array.from(map);
}

let savedExpenseTags = buildInitialExpenseTags();

function saveExpenseTags() {
  try {
    localStorage.setItem("expense_tags", JSON.stringify(savedExpenseTags));
  } catch {
    // ignore
  }
}

function registerExpenseTags(tags) {
  const normalized = normalizeExpenseTagsArray(tags);
  let changed = false;
  normalized.forEach((tag) => {
    if (!savedExpenseTags.includes(tag)) {
      savedExpenseTags.push(tag);
      changed = true;
    }
  });
  if (changed) {
    saveExpenseTags();
  }
  return normalized;
}

// ==============================================================================
// 1A. TASSI DI CAMBIO VALUTA (EUR PRINCIPALE + CONVERSIONE AUTOMATICA)
// ==============================================================================
const FX_RATES_STORAGE_KEY = "fx_rates_cache";
const SUPPORTED_CURRENCIES = [
  { code: "EUR", symbol: "€", label: "Euro" },
  { code: "USD", symbol: "$", label: "Dollaro USA" },
  { code: "GBP", symbol: "£", label: "Sterlina UK" },
  { code: "CHF", symbol: "CHF", label: "Franco Svizzero" },
  { code: "JPY", symbol: "¥", label: "Yen Giapponese" },
  { code: "CAD", symbol: "C$", label: "Dollaro Canadese" },
  { code: "AUD", symbol: "A$", label: "Dollaro Australiano" },
  { code: "SEK", symbol: "kr", label: "Corona Svedese" },
  { code: "NOK", symbol: "kr", label: "Corona Norvegese" },
  { code: "DKK", symbol: "kr", label: "Corona Danese" },
  { code: "PLN", symbol: "zł", label: "Zloty Polacco" },
  { code: "CZK", symbol: "Kč", label: "Corona Ceca" },
  { code: "HUF", symbol: "Ft", label: "Fiorino Ungherese" },
  { code: "RON", symbol: "lei", label: "Leu Romeno" },
  { code: "TRY", symbol: "₺", label: "Lira Turca" },
  { code: "BRL", symbol: "R$", label: "Real Brasiliano" },
  { code: "MXN", symbol: "MX$", label: "Peso Messicano" },
  { code: "CNY", symbol: "¥", label: "Yuan Cinese" },
  { code: "INR", symbol: "₹", label: "Rupia Indiana" },
  { code: "AED", symbol: "AED", label: "Dirham EAU" },
];

// Tassi indicativi di fallback (1 EUR = X valuta estera) per utilizzo immediato offline
const DEFAULT_FX_RATES_FROM_EUR = {
  EUR: 1,
  USD: 1.08,
  GBP: 0.85,
  CHF: 0.95,
  JPY: 164.0,
  CAD: 1.49,
  AUD: 1.65,
  SEK: 11.4,
  NOK: 11.6,
  DKK: 7.46,
  PLN: 4.3,
  CZK: 25.2,
  HUF: 398.0,
  RON: 4.97,
  TRY: 36.5,
  BRL: 6.1,
  MXN: 21.5,
  CNY: 7.8,
  INR: 91.0,
  AED: 3.97,
};

function sanitizeFxRatesMap(rawRates) {
  const merged = { ...DEFAULT_FX_RATES_FROM_EUR };
  if (rawRates && typeof rawRates === "object") {
    for (const [code, val] of Object.entries(rawRates)) {
      if (/^[A-Z]{3}$/.test(code) && typeof val === "number" && Number.isFinite(val) && val > 0) {
        merged[code] = val;
      }
    }
  }
  merged.EUR = 1;
  return merged;
}

function loadCachedFxRates() {
  try {
    const raw = JSON.parse(localStorage.getItem(FX_RATES_STORAGE_KEY) || "null");
    if (raw && raw.rates && typeof raw.rates === "object") {
      return {
        date: typeof raw.date === "string" ? raw.date : "",
        rates: sanitizeFxRatesMap(raw.rates),
        source: raw.source || "cached",
        fetchedAt: Number(raw.fetchedAt) || 0,
      };
    }
  } catch {
    // ignore corrupted cache
  }
  return {
    date: "",
    rates: { ...DEFAULT_FX_RATES_FROM_EUR },
    source: "fallback",
    fetchedAt: 0,
  };
}

function saveCachedFxRates(state) {
  try {
    localStorage.setItem(FX_RATES_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

let fxState = loadCachedFxRates();
let mainCurrencyConverter = null;
let quickCurrencyConverter = null;
let fxFetchInFlight = null;

function getCurrencyMeta(code) {
  const upper = String(code || "EUR").toUpperCase();
  return SUPPORTED_CURRENCIES.find((c) => c.code === upper) || SUPPORTED_CURRENCIES[0];
}

function getCurrencySymbol(code) {
  return getCurrencyMeta(code).symbol;
}

function getRateToEur(currencyCode) {
  const upper = String(currencyCode || "EUR").toUpperCase();
  if (upper === "EUR") return 1;
  const perEur = fxState.rates[upper];
  if (typeof perEur === "number" && Number.isFinite(perEur) && perEur > 0) {
    return 1 / perEur;
  }
  const fallbackPerEur = DEFAULT_FX_RATES_FROM_EUR[upper];
  return fallbackPerEur && fallbackPerEur > 0 ? 1 / fallbackPerEur : 1;
}

function roundCurrency2(val) {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

async function fetchLiveFxRates(forceToast = false) {
  if (fxFetchInFlight) return fxFetchInFlight;

  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (isOffline) {
    if (forceToast) {
      showToast("Offline: uso gli ultimi tassi salvati sul dispositivo.");
    }
    return false;
  }

  fxFetchInFlight = (async () => {
    try {
      let payload = null;

      if (typeof isHttpProtocol === "function" && isHttpProtocol()) {
        try {
          const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
          const res = await fetch("/api/exchange-rates", {
            cache: "no-store",
            signal: controller ? controller.signal : undefined,
          });
          if (timer) clearTimeout(timer);
          if (res.ok) {
            const json = await res.json();
            if (json && json.ok && json.rates) {
              payload = json;
            }
          }
        } catch {
          // fallback below to direct upstream if reachable
        }
      }

      if (!payload) {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;
        const res = await fetch("https://api.frankfurter.app/latest?from=EUR", {
          cache: "no-store",
          signal: controller ? controller.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        if (res.ok) {
          const json = await res.json();
          if (json && json.rates) {
            payload = {
              ok: true,
              date: json.date,
              rates: json.rates,
              source: "live",
            };
          }
        }
      }

      if (!payload || !payload.rates) {
        if (forceToast) {
          showToast("Impossibile aggiornare i tassi ora: uso tassi salvati.");
        }
        return false;
      }

      fxState = {
        date: typeof payload.date === "string" ? payload.date : new Date().toISOString().slice(0, 10),
        rates: sanitizeFxRatesMap(payload.rates),
        source: payload.source === "fallback" ? "fallback" : "live",
        fetchedAt: Date.now(),
      };
      saveCachedFxRates(fxState);

      if (mainCurrencyConverter) mainCurrencyConverter.refreshFromState();
      if (quickCurrencyConverter) quickCurrencyConverter.refreshFromState();

      if (forceToast) {
        showToast(`Tassi di cambio aggiornati (${fxState.date || "oggi"}).`);
      }
      return true;
    } catch {
      if (forceToast) {
        showToast("Connessione assente: uso gli ultimi tassi salvati.");
      }
      return false;
    } finally {
      fxFetchInFlight = null;
    }
  })();

  return fxFetchInFlight;
}

// Lista iniziale degli acquisti frequenti
const DEFAULT_FREQUENT_ITEMS = [
  { desc: "Pane", cat: "Alimentari", store: "Panetteria" },
  { desc: "Pasta", cat: "Alimentari", store: "Supermercato" },
  { desc: "Frutta e Verdura", cat: "Alimentari", store: "Fruttivendolo" },
  { desc: "Latte e Uova", cat: "Alimentari", store: "Supermercato" },
  { desc: "Caffè al bar", cat: "Svago", store: "Bar" },
  { desc: "Pizza", cat: "Svago", store: "Pizzeria" },
  { desc: "Biglietto Bus / Metro", cat: "Trasporti", store: "Tabacchi" },
  { desc: "Carburante", cat: "Trasporti", store: "Distributore" },
  { desc: "Farmaci", cat: "Altro", store: "Farmacia" },
];

let frequentItems = JSON.parse(localStorage.getItem("frequent_items")) || DEFAULT_FREQUENT_ITEMS;
frequentItems = frequentItems.map(item => ({
  ...item,
  desc: item.desc.replace(/\uFFFD|\?/g, "è")
}));

// Lista dei negozi / fornitori frequenti
const CUSTOM_STORE_VALUE = "__CUSTOM__";

const DEFAULT_FREQUENT_STORES = [
  "Acqua & Sapone",
  "Amazon",
  "Bar",
  "Buonvento",
  "Carrefour",
  "Conad",
  "Coop",
  "Crai",
  "Decò",
  "Distributore",
  "Esselunga",
  "Euro Spin",
  "Famila",
  "Farmacia",
  "Fruttivendolo",
  "I Sanniti",
  "Lidl",
  "Macelleria",
  "MD",
  "Pam",
  "Panetteria",
  "Penny",
  "Pescheria",
  "Pizzeria",
  "Sigma",
  "Sole 365",
  "Supermercato",
  "Tabacchi",
  "Tigotà",
  "Todis",
];

function buildInitialFrequentStores() {
  const saved = JSON.parse(localStorage.getItem("frequent_stores"));
  if (Array.isArray(saved)) {
    return saved;
  }
  const map = new Map();
  DEFAULT_FREQUENT_STORES.forEach((s) => {
    const clean = s.trim();
    if (clean) map.set(clean.toLowerCase(), clean);
  });
  [...expenseHistory, ...expenses].forEach((exp) => {
    const clean = (exp.store || "").trim();
    if (clean && !map.has(clean.toLowerCase())) {
      map.set(clean.toLowerCase(), clean);
    }
  });
  const list = Array.from(map.values()).sort((a, b) =>
    a.localeCompare(b, "it", { sensitivity: "base" })
  );
  localStorage.setItem("frequent_stores", JSON.stringify(list));
  return list;
}

let frequentStores = buildInitialFrequentStores();

// LISTA DELLA SPESA
let shoppingList = JSON.parse(localStorage.getItem("shopping_list")) || [];

// PROMEMORIA, SCADENZE & ARCHIVIO
let remindersList = JSON.parse(localStorage.getItem("reminders_list")) || [];
let remindersArchive = JSON.parse(localStorage.getItem("reminders_archive")) || [];
let remindersViewMode = "active"; // "active" | "calendar" | "archive"
let reminderStatusFilter = "PENDING";
let reminderTypeFilter = "ALL";
let calendarCursorDate = (() => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
})();
let calendarSelectedDateStr = getTodayDateString();
let calendarFilterScope = "ACTIVE"; // "ACTIVE" | "ALL"
let calendarFilterType = "ALL"; // "ALL" | "Scadenza" | "Promemoria"
let archiveSearchQuery = "";
let archiveCategoryFilter = "ALL";
let archiveYearFilter = "ALL";

// Migra eventuali scadenze già completate dalla lista attiva all'archivio
(function migrateCompletedRemindersToArchive() {
  if (!Array.isArray(remindersList)) remindersList = [];
  if (!Array.isArray(remindersArchive)) remindersArchive = [];
  const completedOnes = remindersList.filter((r) => r.completed);
  if (completedOnes.length > 0) {
    completedOnes.forEach((rem) => {
      if (!remindersArchive.some((a) => a.id === rem.id)) {
        remindersArchive.unshift({
          ...rem,
          archiveStatus: "Completata",
          archivedAt: rem.archivedAt || rem.completedAt || Date.now(),
          completedAt: rem.completedAt || Date.now(),
        });
      }
    });
    remindersList = remindersList.filter((r) => !r.completed);
    localStorage.setItem("reminders_list", JSON.stringify(remindersList));
    localStorage.setItem("reminders_archive", JSON.stringify(remindersArchive));
  }
})();

// NOTE E APPUNTI
let notesList = JSON.parse(localStorage.getItem("notes_list")) || [];
let noteSearchQuery = "";
let noteCategoryFilter = "ALL";

// CALCOLATORE RISPARMI
const DEFAULT_SAVINGS_PLAN = {
  goalName: "",
  targetAmount: 0,
  currentSaved: 0,
  monthlyIncome: 0,
  simulatedCut: 0,
  basis: "actual",
};

let savingsPlan = (() => {
  try {
    const raw = localStorage.getItem("savings_plan");
    if (!raw) return { ...DEFAULT_SAVINGS_PLAN };
    const parsed = JSON.parse(raw);
    return {
      goalName: typeof parsed.goalName === "string" ? parsed.goalName : "",
      targetAmount: Math.max(0, Number(parsed.targetAmount) || 0),
      currentSaved: Math.max(0, Number(parsed.currentSaved) || 0),
      monthlyIncome: Math.max(0, Number(parsed.monthlyIncome) || 0),
      simulatedCut: Math.max(0, Number(parsed.simulatedCut) || 0),
      basis: parsed.basis === "pace" ? "pace" : "actual",
    };
  } catch {
    return { ...DEFAULT_SAVINGS_PLAN };
  }
})();

function saveSavingsPlan() {
  preferencesUpdatedAt = Date.now();
  persistAppKey(PREFS_UPDATED_AT_KEY, preferencesUpdatedAt, { syncCloud: false });
  persistAppKey("savings_plan", savingsPlan, { syncCloud: true });
}

// ==============================================================================
// 2. SELEZIONE DEGLI ELEMENTI HTML
// ==============================================================================
// Schede Principali
const tabIndexBtn = document.getElementById("tab-index-btn");
const tabShoppingBtn = document.getElementById("tab-shopping-btn");
const tabExpensesBtn = document.getElementById("tab-expenses-btn");
const tabRemindersBtn = document.getElementById("tab-reminders-btn");
const tabNotesBtn = document.getElementById("tab-notes-btn");
const tabReportsBtn = document.getElementById("tab-reports-btn");
const tabSavingsBtn = document.getElementById("tab-savings-btn");

const tabIndexView = document.getElementById("tab-index-view");
const tabShoppingView = document.getElementById("tab-shopping-view");
const tabExpensesView = document.getElementById("tab-expenses-view");
const tabRemindersView = document.getElementById("tab-reminders-view");
const tabNotesView = document.getElementById("tab-notes-view");
const tabReportsView = document.getElementById("tab-reports-view");
const tabSavingsView = document.getElementById("tab-savings-view");

const shoppingBadge = document.getElementById("shopping-badge");
const remindersBadge = document.getElementById("reminders-badge");

// Elementi Indice Generale
const indexTodayDate = document.getElementById("index-today-date");
const indexGlobalSearch = document.getElementById("index-global-search");
const indexSearchResults = document.getElementById("index-search-results");
const idxShoppingCount = document.getElementById("idx-shopping-count");
const idxShoppingPreview = document.getElementById("idx-shopping-preview");
const idxExpensesTotal = document.getElementById("idx-expenses-total");
const idxExpensesSub = document.getElementById("idx-expenses-sub");
const idxRemindersCount = document.getElementById("idx-reminders-count");
const idxRemindersSub = document.getElementById("idx-reminders-sub");
const idxNotesCount = document.getElementById("idx-notes-count");
const idxNotesSub = document.getElementById("idx-notes-sub");
const indexUpcomingReminders = document.getElementById("index-upcoming-reminders");
const indexRemindersEmpty = document.getElementById("index-reminders-empty");
const indexPinnedNotes = document.getElementById("index-pinned-notes");
const indexNotesEmpty = document.getElementById("index-notes-empty");
const indexQuickNoteForm = document.getElementById("index-quick-note-form");
const indexQuickNoteTitle = document.getElementById("index-quick-note-title");
const indexQuickNoteCategory = document.getElementById("index-quick-note-category");
const indexQuickNoteContent = document.getElementById("index-quick-note-content");
const indexQuickNotePin = document.getElementById("index-quick-note-pin");
const indexLatestNoteBox = document.getElementById("index-latest-note-box");
const indexExistingNotesHeader = document.getElementById("index-existing-notes-header");
const indexExistingNotesLabel = document.getElementById("index-existing-notes-label");
const idxMonthTitle = document.getElementById("idx-month-title");
const idxMonthDetail = document.getElementById("idx-month-detail");
const idxMonthTotal = document.getElementById("idx-month-total");
const idxSavingsTitle = document.getElementById("idx-savings-title");
const idxSavingsDetail = document.getElementById("idx-savings-detail");
const idxSavingsMetric = document.getElementById("idx-savings-metric");

const qaAddShopping = document.getElementById("qa-add-shopping");
const qaAddExpense = document.getElementById("qa-add-expense");
const qaAddReminder = document.getElementById("qa-add-reminder");
const qaAddNote = document.getElementById("qa-add-note");

const btnToggleIndexConfig = document.getElementById("btn-toggle-index-config");
const indexConfigSection = document.getElementById("index-config-section");
const btnIndexConfigExpand = document.getElementById("btn-index-config-expand");
const indexConfigBody = document.getElementById("index-config-body");
const indexConfigList = document.getElementById("index-config-list");
const indexConfigSummary = document.getElementById("index-config-summary");
const btnIndexConfigReset = document.getElementById("btn-index-config-reset");
const indexBlocksContainer = document.getElementById("index-blocks-container");
const indexBlocksEmptyNotice = document.getElementById("index-blocks-empty-notice");
const btnIndexShowAllBlocks = document.getElementById("btn-index-show-all-blocks");

// Form e Controlli Lista della Spesa
const shoppingForm = document.getElementById("shopping-form");
const shoppingItemNameInput = document.getElementById("shopping-item-name");
const shoppingQuantityInput = document.getElementById("shopping-quantity");
const shoppingCategorySelect = document.getElementById("shopping-category");
const shoppingQuickSelect = document.getElementById("shopping-quick-select");
const deleteShoppingFrequentBtn = document.getElementById("delete-shopping-frequent-btn");
const shoppingListElement = document.getElementById("shopping-list");
const shoppingEmptyState = document.getElementById("shopping-empty-state");
const clearCheckedShoppingBtn = document.getElementById("clear-checked-shopping-btn");

// Form e Controlli Registro Spese
const expenseForm = document.getElementById("expense-form");
const quickSelect = document.getElementById("quick-select");
const deleteFrequentBtn = document.getElementById("delete-frequent-btn");
const descriptionInput = document.getElementById("description");
const quantityInput = document.getElementById("quantity");
const storeSelect = document.getElementById("store-select");
const deleteStoreBtn = document.getElementById("delete-store-btn");
const storeInput = document.getElementById("store");
const amountInput = document.getElementById("amount");
const expenseAmountLabel = document.getElementById("expense-amount-label");
const expenseCurrencySelect = document.getElementById("expense-currency");
const fxConversionBox = document.getElementById("fx-conversion-box");
const fxRatePrefix = document.getElementById("fx-rate-prefix");
const fxRateInput = document.getElementById("fx-rate-input");
const fxRefreshBtn = document.getElementById("fx-refresh-btn");
const fxConvertedPreview = document.getElementById("fx-converted-preview");
const fxRateMeta = document.getElementById("fx-rate-meta");
const categorySelect = document.getElementById("category");
const expenseTagsSelectedEl = document.getElementById("expense-tags-selected");
const expenseTagsInput = document.getElementById("expense-tags-input");
const expenseTagsAddBtn = document.getElementById("expense-tags-add-btn");
const expenseTagsSuggestionsEl = document.getElementById("expense-tags-suggestions");
const expenseList = document.getElementById("expense-list");
const totalAmountElement = document.getElementById("total-amount");
const totalCountElement = document.getElementById("total-count");
const totalLabelElement = document.getElementById("total-label");
const emptyStateElement = document.getElementById("empty-state");
const emptyStateText = document.getElementById("empty-state-text");
const clearAllBtn = document.getElementById("clear-all-btn");
const filterCategorySelect = document.getElementById("filter-category");

// Form e Controlli Promemoria, Scadenze & Archivio
const btnRemindersModeActive = document.getElementById("btn-reminders-mode-active");
const btnRemindersModeCalendar = document.getElementById("btn-reminders-mode-calendar");
const btnRemindersModeArchive = document.getElementById("btn-reminders-mode-archive");
const remindersArchiveBadge = document.getElementById("reminders-archive-badge");
const remindersActivePanel = document.getElementById("reminders-active-panel");
const remindersCalendarPanel = document.getElementById("reminders-calendar-panel");
const remindersArchivePanel = document.getElementById("reminders-archive-panel");
const btnOpenRemindersCalendar = document.getElementById("btn-open-reminders-calendar");

const btnCalPrevMonth = document.getElementById("btn-cal-prev-month");
const btnCalNextMonth = document.getElementById("btn-cal-next-month");
const btnCalToday = document.getElementById("btn-cal-today");
const calMonthTitle = document.getElementById("cal-month-title");
const calFilterScope = document.getElementById("cal-filter-scope");
const calFilterType = document.getElementById("cal-filter-type");
const calMonthSummaryText = document.getElementById("cal-month-summary-text");
const calDaysGrid = document.getElementById("cal-days-grid");
const calSelectedDayTitle = document.getElementById("cal-selected-day-title");
const calSelectedDaySubtitle = document.getElementById("cal-selected-day-subtitle");
const btnCalAddForDay = document.getElementById("btn-cal-add-for-day");
const calDayRemindersList = document.getElementById("cal-day-reminders-list");
const calDayEmptyState = document.getElementById("cal-day-empty-state");
const calDayEmptyText = document.getElementById("cal-day-empty-text");
const calNodateCard = document.getElementById("cal-nodate-card");
const calNodateCount = document.getElementById("cal-nodate-count");
const calNodateList = document.getElementById("cal-nodate-list");

const reminderForm = document.getElementById("reminder-form");
const reminderFormTitle = document.getElementById("reminder-form-title");
const reminderCancelEditBtn = document.getElementById("reminder-cancel-edit-btn");
const reminderEditIdInput = document.getElementById("reminder-edit-id");
const reminderTitleInput = document.getElementById("reminder-title");
const reminderTypeSelect = document.getElementById("reminder-type");
const reminderCategorySelect = document.getElementById("reminder-category");
const reminderDateInput = document.getElementById("reminder-date");
const reminderTimeInput = document.getElementById("reminder-time");
const reminderPrioritySelect = document.getElementById("reminder-priority");
const reminderAmountInput = document.getElementById("reminder-amount");
const reminderRecurrenceSelect = document.getElementById("reminder-recurrence");
const reminderNoteInput = document.getElementById("reminder-note");
const reminderSubmitBtn = document.getElementById("reminder-submit-btn");
const remindersActiveCountEl = document.getElementById("reminders-active-count");
const remindersUrgentCountEl = document.getElementById("reminders-urgent-count");
const reminderFilterStatusSelect = document.getElementById("reminder-filter-status");
const reminderFilterTypeSelect = document.getElementById("reminder-filter-type");
const remindersListEl = document.getElementById("reminders-list");
const remindersEmptyState = document.getElementById("reminders-empty-state");
const remindersEmptyText = document.getElementById("reminders-empty-text");

// Controlli Archivio Scadenze
const archiveTotalCountEl = document.getElementById("archive-total-count");
const archiveTotalAmountEl = document.getElementById("archive-total-amount");
const btnExportArchiveCsv = document.getElementById("btn-export-archive-csv");
const clearArchiveRemindersBtn = document.getElementById("clear-archive-reminders-btn");
const archiveSearchInput = document.getElementById("archive-search-input");
const archiveFilterCategorySelect = document.getElementById("archive-filter-category");
const archiveFilterYearSelect = document.getElementById("archive-filter-year");
const remindersArchiveListEl = document.getElementById("reminders-archive-list");
const remindersArchiveEmpty = document.getElementById("reminders-archive-empty");
const remindersArchiveEmptyText = document.getElementById("reminders-archive-empty-text");

// Form e Controlli Note
const noteForm = document.getElementById("note-form");
const noteFormTitle = document.getElementById("note-form-title");
const noteCancelEditBtn = document.getElementById("note-cancel-edit-btn");
const noteEditIdInput = document.getElementById("note-edit-id");
const noteTitleInput = document.getElementById("note-title");
const noteCategorySelect = document.getElementById("note-category");
const noteComposerMount = document.getElementById("note-composer-mount");
const notePinnedCheckbox = document.getElementById("note-pinned");
const noteSubmitBtn = document.getElementById("note-submit-btn");
const notesTotalCountEl = document.getElementById("notes-total-count");
const noteSearchInput = document.getElementById("note-search-input");
const noteFilterCategorySelect = document.getElementById("note-filter-category");
const notesListEl = document.getElementById("notes-list");
const notesEmptyState = document.getElementById("notes-empty-state");
const notesEmptyText = document.getElementById("notes-empty-text");

// Controlli Scheda Report e Storico
const btnModeMonthly = document.getElementById("btn-mode-monthly");
const btnModeYearly = document.getElementById("btn-mode-yearly");
const sectionSelectMonth = document.getElementById("section-select-month");
const sectionSelectYear = document.getElementById("section-select-year");
const reportMonthSelect = document.getElementById("report-month-select");
const reportYearSelect = document.getElementById("report-year-select");
const reportFilterTagSelect = document.getElementById("report-filter-tag");
const btnClearReportTagFilter = document.getElementById("btn-clear-report-tag-filter");
const reportTagChipsEl = document.getElementById("report-tag-chips");
const reportSummaryLabel = document.getElementById("report-summary-label");
const reportTotalAmount = document.getElementById("report-total-amount");
const reportTotalCount = document.getElementById("report-total-count");
const yearlyBreakdownSection = document.getElementById("yearly-breakdown-section");
const yearlyMonthsGrid = document.getElementById("yearly-months-grid");
const reportListTitle = document.getElementById("report-list-title");
const reportExpenseList = document.getElementById("report-expense-list");
const reportEmptyState = document.getElementById("report-empty-state");

// Controlli Scheda Calcolatore Risparmi
const savingsCurrentMonthSpend = document.getElementById("savings-current-month-spend");
const savingsMonthPaceNote = document.getElementById("savings-month-pace-note");
const savingsMonthlyMargin = document.getElementById("savings-monthly-margin");
const savingsMarginNote = document.getElementById("savings-margin-note");
const savingsForm = document.getElementById("savings-form");
const savingsGoalNameInput = document.getElementById("savings-goal-name");
const savingsTargetAmountInput = document.getElementById("savings-target-amount");
const savingsCurrentSavedInput = document.getElementById("savings-current-saved");
const savingsMonthlyIncomeInput = document.getElementById("savings-monthly-income");
const savingsExpenseCutInput = document.getElementById("savings-expense-cut");
const btnSavingsBasisActual = document.getElementById("btn-savings-basis-actual");
const btnSavingsBasisPace = document.getElementById("btn-savings-basis-pace");
const btnResetSavings = document.getElementById("btn-reset-savings");
const savingsGoalHeading = document.getElementById("savings-goal-heading");
const savingsProjectionSubtitle = document.getElementById("savings-projection-subtitle");
const savingsProgressPct = document.getElementById("savings-progress-pct");
const savingsProgressFill = document.getElementById("savings-progress-fill");
const savingsProgressDetail = document.getElementById("savings-progress-detail");
const savingsForecastBanner = document.getElementById("savings-forecast-banner");
const savingsProjectionList = document.getElementById("savings-projection-list");
const savingsEmptyState = document.getElementById("savings-empty-state");

// Controlli Modulo Analisi Trend & Consigli di Risparmio
const reportsTrendAdvisorSection = document.getElementById("reports-trend-advisor-section");
const trendAdvisorTitleEl = document.getElementById("trend-advisor-title");
const trendAdvisorSubtitleEl = document.getElementById("trend-advisor-subtitle");
const btnApplyTotalSavingCut = document.getElementById("btn-apply-total-saving-cut");
const trendAdvisorSummaryEl = document.getElementById("trend-advisor-summary");
const trendPotentialSavingEl = document.getElementById("trend-potential-saving");
const trendOverallDeltaEl = document.getElementById("trend-overall-delta");
const trendTopFocusEl = document.getElementById("trend-top-focus");
const trendCategoryPillsEl = document.getElementById("trend-category-pills");
const trendSuggestionsListEl = document.getElementById("trend-suggestions-list");
const trendAdvisorEmptyEl = document.getElementById("trend-advisor-empty");
const trendAdvisorEmptyTextEl = document.getElementById("trend-advisor-empty-text");
const savingsAdvisorBridgeSection = document.getElementById("savings-advisor-bridge-section");
const savingsAdvisorBridgeSubtitle = document.getElementById("savings-advisor-bridge-subtitle");
const savingsAdvisorBridgeList = document.getElementById("savings-advisor-bridge-list");

// ==============================================================================
// 3. GESTIONE CAMBIO SCHEDA (TABS)
// ==============================================================================
const ALL_TAB_BTNS = [
  tabIndexBtn,
  tabShoppingBtn,
  tabExpensesBtn,
  tabRemindersBtn,
  tabNotesBtn,
  tabReportsBtn,
  tabSavingsBtn,
].filter(Boolean);

const ALL_TAB_VIEWS = [
  tabIndexView,
  tabShoppingView,
  tabExpensesView,
  tabRemindersView,
  tabNotesView,
  tabReportsView,
  tabSavingsView,
].filter(Boolean);

function switchTab(target) {
  ALL_TAB_BTNS.forEach((b) => b.classList.remove("active"));
  ALL_TAB_VIEWS.forEach((v) => v.classList.remove("active"));

  if (target === "index") {
    tabIndexBtn.classList.add("active");
    tabIndexView.classList.add("active");
    renderIndexOverview();
  } else if (target === "shopping") {
    tabShoppingBtn.classList.add("active");
    tabShoppingView.classList.add("active");
  } else if (target === "expenses") {
    tabExpensesBtn.classList.add("active");
    tabExpensesView.classList.add("active");
  } else if (target === "reminders") {
    tabRemindersBtn.classList.add("active");
    tabRemindersView.classList.add("active");
    renderReminders();
  } else if (target === "notes") {
    tabNotesBtn.classList.add("active");
    tabNotesView.classList.add("active");
    renderNotes();
  } else if (target === "reports") {
    tabReportsBtn.classList.add("active");
    tabReportsView.classList.add("active");
    renderReports();
    if (
      typeof window.renderReportsChart !== "function" &&
      window.AppEnhancements?.ensureReportsBundleLoaded
    ) {
      window.AppEnhancements.ensureReportsBundleLoaded(APP_ASSET_VERSION)
        .then(() => {
          if (tabReportsView.classList.contains("active")) {
            renderReportsData();
          }
        })
        .catch(() => {});
    }
  } else if (target === "savings" && tabSavingsBtn && tabSavingsView) {
    tabSavingsBtn.classList.add("active");
    tabSavingsView.classList.add("active");
    renderSavingsCalculator();
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

tabIndexBtn.addEventListener("click", () => switchTab("index"));
tabShoppingBtn.addEventListener("click", () => switchTab("shopping"));
tabExpensesBtn.addEventListener("click", () => switchTab("expenses"));
tabRemindersBtn.addEventListener("click", () => switchTab("reminders"));
tabNotesBtn.addEventListener("click", () => switchTab("notes"));
tabReportsBtn.addEventListener("click", () => switchTab("reports"));
if (tabSavingsBtn) {
  tabSavingsBtn.addEventListener("click", () => switchTab("savings"));
}

// Delegazione click su bottoni/card dell'indice che puntano a una scheda
document.querySelectorAll("[data-nav-target]").forEach((el) => {
  el.addEventListener("click", () => {
    const target = el.getAttribute("data-nav-target");
    if (target) switchTab(target);
  });
});

qaAddShopping.addEventListener("click", () => {
  switchTab("shopping");
  setTimeout(() => shoppingItemNameInput.focus(), 120);
});
qaAddExpense.addEventListener("click", () => {
  switchTab("expenses");
  setTimeout(() => descriptionInput.focus(), 120);
});
qaAddReminder.addEventListener("click", () => {
  switchTab("reminders");
  setTimeout(() => reminderTitleInput.focus(), 120);
});
qaAddNote.addEventListener("click", () => {
  switchTab("notes");
  setTimeout(() => noteTitleInput.focus(), 120);
});

// ==============================================================================
// 4. FUNZIONI HELPER PER DATE
// ==============================================================================
function getExpenseDateInfo(expense) {
  let dateObj = null;

  if (expense.id && expense.id > 1000000000000) {
    const d = new Date(expense.id);
    if (!isNaN(d.getTime())) {
      dateObj = d;
    }
  }

  if (!dateObj && expense.date) {
    const parts = expense.date.split("/");
    if (parts.length === 3) {
      dateObj = new Date(
        parseInt(parts[2], 10),
        parseInt(parts[1], 10) - 1,
        parseInt(parts[0], 10)
      );
    }
  }

  if (!dateObj || isNaN(dateObj.getTime())) {
    dateObj = new Date();
  }

  const year = dateObj.getFullYear();
  const month = dateObj.getMonth();
  const monthPadded = String(month + 1).padStart(2, "0");
  const monthKey = `${year}-${monthPadded}`;

  return {
    year: String(year),
    monthIndex: month,
    monthKey: monthKey,
    monthName: MONTH_NAMES[month],
    dateFormatted: expense.date || dateObj.toLocaleDateString("it-IT"),
  };
}

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const parts = dateStr.split("-");
  if (parts.length !== 3) return null;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);
  const dt = new Date(y, m, d);
  return isNaN(dt.getTime()) ? null : dt;
}

function formatItalianDate(dateStr) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return "";
  return dt.toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

const RECURRENCE_OFFSETS = {
  Mensile: { months: 1 },
  Bimensile: { months: 2 },
  Trimestrale: { months: 3 },
  Quadrimestrale: { months: 4 },
  Semestrale: { months: 6 },
  Annuale: { years: 1 },
  Biennale: { years: 2 },
  Triennale: { years: 3 },
  Quadriennale: { years: 4 },
  Quinquennale: { years: 5 },
  Sessennale: { years: 6 },
  Decennale: { years: 10 },
};

function addRecurrenceToDate(dateStr, recurrence) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return "";
  const spec = RECURRENCE_OFFSETS[recurrence];
  if (!spec) return "";

  const day = dt.getDate();
  if (spec.months) {
    dt.setMonth(dt.getMonth() + spec.months);
  } else if (spec.years) {
    dt.setFullYear(dt.getFullYear() + spec.years);
  }
  if (dt.getDate() < day) dt.setDate(0);

  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ==============================================================================
// 5. GESTIONE DELLA LISTA DELLA SPESA (SCHEDA 1)
// ==============================================================================
function saveShoppingList() {
  persistAppKey("shopping_list", shoppingList, { syncCloud: true });
}

function updateShoppingBadge() {
  const unboughtCount = shoppingList.filter((item) => !item.checked).length;
  shoppingBadge.textContent = unboughtCount;
  shoppingBadge.style.display = unboughtCount > 0 ? "inline-block" : "none";
}

function renderShoppingList() {
  shoppingListElement.innerHTML = "";

  if (shoppingList.length === 0) {
    shoppingEmptyState.style.display = "block";
    clearCheckedShoppingBtn.style.display = "none";
  } else {
    shoppingEmptyState.style.display = "none";
    const hasChecked = shoppingList.some((item) => item.checked);
    clearCheckedShoppingBtn.style.display = hasChecked ? "inline-block" : "none";
  }

  shoppingList.forEach((item) => {
    const li = document.createElement("li");
    li.className = `shopping-item ${item.checked ? "checked" : ""}`;

    const qtyBadge = item.quantity ? `<span class="badge-qty">${escapeHtml(item.quantity)}</span>` : "";
    const catBadge = item.category ? `<span class="badge-tag">${escapeHtml(item.category)}</span>` : "";

    li.innerHTML = `
      <div class="shopping-left">
        <input type="checkbox" class="shopping-checkbox" ${item.checked ? "checked" : ""} onchange="toggleShoppingItem(${item.id})">
        <div class="shopping-info">
          <span class="shopping-item-name">${escapeHtml(item.name)}</span>
          <div class="shopping-meta">
            ${catBadge}
            ${qtyBadge}
          </div>
        </div>
      </div>
      <div class="shopping-right">
        <button type="button" class="btn-convert-expense" title="Registra come spesa pagata" onclick="convertShoppingItemToExpense(${item.id})">
          💰 Registra
        </button>
        <button type="button" class="btn-delete" title="Elimina dalla lista" onclick="deleteShoppingItem(${item.id})">✕</button>
      </div>
    `;

    shoppingListElement.appendChild(li);
  });

  updateShoppingBadge();
  renderIndexOverview();
}

function addShoppingItem(name, quantity, category) {
  const cleanName = (name || "").trim();
  if (!cleanName) return;

  const newItem = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    name: cleanName,
    quantity: (quantity || "").trim(),
    category: category || "Alimentari",
    checked: false,
  };

  shoppingList.unshift(newItem);
  saveShoppingList();
  renderShoppingList();
}

shoppingForm.addEventListener("submit", function (e) {
  e.preventDefault();
  const name = shoppingItemNameInput.value;
  const quantity = shoppingQuantityInput.value;
  const category = shoppingCategorySelect.value;

  addShoppingItem(name, quantity, category);

  shoppingForm.reset();
  shoppingQuickSelect.value = "";
  deleteShoppingFrequentBtn.disabled = true;
  shoppingItemNameInput.focus();
  showToast("Articolo aggiunto alla lista.");
});

window.toggleShoppingItem = function (id) {
  const now = Date.now();
  shoppingList = shoppingList.map((item) => {
    if (item.id === id) {
      return { ...item, checked: !item.checked, updatedAt: now };
    }
    return item;
  });
  saveShoppingList();
  renderShoppingList();
};

window.deleteShoppingItem = function (id) {
  shoppingList = shoppingList.filter((item) => item.id !== id);
  saveShoppingList();
  notifyCloudDelete("shopping", id);
  renderShoppingList();
};

clearCheckedShoppingBtn.addEventListener("click", function () {
  const removedIds = shoppingList.filter((item) => item.checked).map((item) => item.id);
  shoppingList = shoppingList.filter((item) => !item.checked);
  saveShoppingList();
  removedIds.forEach((id) => notifyCloudDelete("shopping", id));
  renderShoppingList();
  showToast("Articoli spuntati rimossi.");
});

window.convertShoppingItemToExpense = function (id) {
  const item = shoppingList.find((i) => i.id === id);
  if (!item) return;

  switchTab("expenses");

  descriptionInput.value = item.name;
  categorySelect.value = item.category || "Alimentari";
  quantityInput.value = 1;
  setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, "");
  amountInput.value = "";
  if (mainAmountCalc) mainAmountCalc.reset();
  if (mainCurrencyConverter) mainCurrencyConverter.reset();
  setTimeout(() => amountInput.focus(), 120);

  item.checked = true;
  saveShoppingList();
  renderShoppingList();
};

// ==============================================================================
// 6. GESTIONE ACQUISTI FREQUENTI
// ==============================================================================
function renderFrequentDropdowns() {
  quickSelect.innerHTML = '<option value="">-- Seleziona o inserisci una nuova spesa sotto --</option>';
  shoppingQuickSelect.innerHTML = '<option value="">-- Seleziona o elimina una voce frequente --</option>';
  const quickExpenseFreqEl = document.getElementById("quick-expense-frequent");
  if (quickExpenseFreqEl) {
    quickExpenseFreqEl.innerHTML = '<option value="">-- Compila manualmente sotto --</option>';
  }

  frequentItems.forEach((item, index) => {
    const storeInfo = item.store ? ` (${item.store})` : "";

    const opt1 = document.createElement("option");
    opt1.value = index;
    opt1.textContent = `${item.desc}${storeInfo} [${item.cat}]`;
    quickSelect.appendChild(opt1);

    const opt2 = document.createElement("option");
    opt2.value = index;
    opt2.textContent = `➕ ${item.desc} [${item.cat}]`;
    shoppingQuickSelect.appendChild(opt2);

    if (quickExpenseFreqEl) {
      const opt3 = document.createElement("option");
      opt3.value = index;
      opt3.textContent = `${item.desc}${storeInfo} [${item.cat}]`;
      quickExpenseFreqEl.appendChild(opt3);
    }
  });

  deleteFrequentBtn.disabled = true;
  deleteShoppingFrequentBtn.disabled = true;
}

function saveFrequentItems() {
  localStorage.setItem("frequent_items", JSON.stringify(frequentItems));
}

shoppingQuickSelect.addEventListener("change", function () {
  const selectedIndex = this.value;
  if (selectedIndex === "") {
    deleteShoppingFrequentBtn.disabled = true;
    return;
  }

  deleteShoppingFrequentBtn.disabled = false;
  const item = frequentItems[selectedIndex];
  if (item) {
    shoppingItemNameInput.value = item.desc;
    shoppingCategorySelect.value = item.cat || "Alimentari";
    shoppingQuantityInput.value = "1";
    shoppingItemNameInput.focus();
  }
});

deleteShoppingFrequentBtn.addEventListener("click", function () {
  const selectedIndex = shoppingQuickSelect.value;
  if (selectedIndex === "") return;

  const itemToDelete = frequentItems[selectedIndex];
  if (!itemToDelete) return;

  showConfirm(
    `Vuoi rimuovere "${itemToDelete.desc}" dall'elenco degli acquisti frequenti?`,
    () => {
      frequentItems.splice(selectedIndex, 1);
      saveFrequentItems();
      renderFrequentDropdowns();

      if (shoppingItemNameInput.value === itemToDelete.desc) {
        shoppingItemNameInput.value = "";
        shoppingQuantityInput.value = "";
      }
      showToast("Voce frequente rimossa.");
    }
  );
});

quickSelect.addEventListener("change", function () {
  const selectedIndex = this.value;
  if (selectedIndex === "") {
    deleteFrequentBtn.disabled = true;
    return;
  }

  deleteFrequentBtn.disabled = false;
  const selectedItem = frequentItems[selectedIndex];
  if (selectedItem) {
    descriptionInput.value = selectedItem.desc;
    categorySelect.value = selectedItem.cat;
    setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, selectedItem.store || "");
    quantityInput.value = 1;
    amountInput.value = "";
    if (mainAmountCalc) mainAmountCalc.reset();
    if (mainCurrencyConverter) mainCurrencyConverter.reset();
    amountInput.focus();
  }
});

deleteFrequentBtn.addEventListener("click", function () {
  const selectedIndex = quickSelect.value;
  if (selectedIndex === "") return;

  const itemToDelete = frequentItems[selectedIndex];
  if (!itemToDelete) return;

  showConfirm(
    `Vuoi rimuovere "${itemToDelete.desc}" dall'elenco degli acquisti frequenti?`,
    () => {
      frequentItems.splice(selectedIndex, 1);
      saveFrequentItems();
      renderFrequentDropdowns();

      if (descriptionInput.value === itemToDelete.desc) {
        descriptionInput.value = "";
        setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, "");
        amountInput.value = "";
        if (mainAmountCalc) mainAmountCalc.reset();
        if (mainCurrencyConverter) mainCurrencyConverter.reset();
        quantityInput.value = 1;
      }
      showToast("Voce frequente rimossa.");
    }
  );
});

// ==============================================================================
// 6B. GESTIONE NEGOZI / FORNITORI FREQUENTI
// ==============================================================================
function saveFrequentStores() {
  localStorage.setItem("frequent_stores", JSON.stringify(frequentStores));
}

function addFrequentStoreIfNew(storeName) {
  const clean = (storeName || "").trim();
  if (!clean) return;
  const exists = frequentStores.some(
    (s) => s.toLowerCase() === clean.toLowerCase()
  );
  if (!exists) {
    frequentStores.push(clean);
    frequentStores.sort((a, b) => a.localeCompare(b, "it", { sensitivity: "base" }));
    saveFrequentStores();
    renderStoreDropdowns();
  }
}

function populateSingleStoreSelect(selectEl, placeholderText, currentValue) {
  if (!selectEl) return;
  selectEl.innerHTML = "";

  const defaultOpt = document.createElement("option");
  defaultOpt.value = "";
  defaultOpt.textContent = placeholderText;
  selectEl.appendChild(defaultOpt);

  const sortedStores = [...frequentStores].sort((a, b) =>
    a.localeCompare(b, "it", { sensitivity: "base" })
  );
  sortedStores.forEach((store) => {
    const opt = document.createElement("option");
    opt.value = store;
    opt.textContent = store;
    selectEl.appendChild(opt);
  });

  const customOpt = document.createElement("option");
  customOpt.value = CUSTOM_STORE_VALUE;
  customOpt.textContent = "➕ Altro negozio (scrivi)...";
  selectEl.appendChild(customOpt);

  if (currentValue) {
    const match = sortedStores.find(
      (s) => s.toLowerCase() === currentValue.toLowerCase()
    );
    if (match) {
      selectEl.value = match;
    } else if (currentValue === CUSTOM_STORE_VALUE) {
      selectEl.value = CUSTOM_STORE_VALUE;
    }
  }
}

function renderStoreDropdowns() {
  const currentMain = storeSelect ? storeSelect.value : "";
  const currentQuick = quickExpenseStoreSelect ? quickExpenseStoreSelect.value : "";

  populateSingleStoreSelect(storeSelect, "-- Seleziona negozio / fornitore --", currentMain);
  populateSingleStoreSelect(quickExpenseStoreSelect, "-- Seleziona negozio --", currentQuick);

  if (deleteStoreBtn && storeSelect) {
    deleteStoreBtn.disabled = !storeSelect.value || storeSelect.value === CUSTOM_STORE_VALUE;
  }
}

function setStoreFieldValue(selectEl, customInputEl, deleteBtnEl, storeValue) {
  const clean = (storeValue || "").trim();
  if (!selectEl) {
    if (customInputEl) customInputEl.value = clean;
    return;
  }

  if (!clean) {
    selectEl.value = "";
    if (customInputEl) {
      customInputEl.value = "";
      customInputEl.style.display = "none";
    }
    if (deleteBtnEl) deleteBtnEl.disabled = true;
    return;
  }

  const match = frequentStores.find(
    (s) => s.toLowerCase() === clean.toLowerCase()
  );
  if (match) {
    selectEl.value = match;
    if (customInputEl) {
      customInputEl.value = "";
      customInputEl.style.display = "none";
    }
    if (deleteBtnEl) deleteBtnEl.disabled = false;
  } else {
    selectEl.value = CUSTOM_STORE_VALUE;
    if (customInputEl) {
      customInputEl.value = clean;
      customInputEl.style.display = "block";
    }
    if (deleteBtnEl) deleteBtnEl.disabled = true;
  }
}

function getStoreFieldValue(selectEl, customInputEl) {
  if (!selectEl) {
    return customInputEl ? customInputEl.value.trim() : "";
  }
  if (selectEl.value === CUSTOM_STORE_VALUE) {
    return customInputEl ? customInputEl.value.trim() : "";
  }
  return selectEl.value.trim();
}

if (storeSelect) {
  storeSelect.addEventListener("change", function () {
    const val = this.value;
    if (val === CUSTOM_STORE_VALUE) {
      storeInput.style.display = "block";
      storeInput.value = "";
      storeInput.focus();
      if (deleteStoreBtn) deleteStoreBtn.disabled = true;
    } else {
      storeInput.style.display = "none";
      storeInput.value = "";
      if (deleteStoreBtn) deleteStoreBtn.disabled = val === "";
    }
  });
}

if (deleteStoreBtn && storeSelect) {
  deleteStoreBtn.addEventListener("click", function () {
    const selectedStore = storeSelect.value;
    if (!selectedStore || selectedStore === CUSTOM_STORE_VALUE) return;

    showConfirm(
      `Vuoi rimuovere "${selectedStore}" dall'elenco dei negozi frequenti?`,
      () => {
        frequentStores = frequentStores.filter(
          (s) => s.toLowerCase() !== selectedStore.toLowerCase()
        );
        saveFrequentStores();
        setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, "");
        renderStoreDropdowns();
        showToast("Negozio rimosso dall'elenco.");
      }
    );
  });
}

// ==============================================================================
// 7. GESTIONE REGISTRO SPESE (SCHEDA 2)
// ==============================================================================
function saveExpenses() {
  persistAppKey("current_expenses", expenses, { syncCloud: false });
  persistAppKey("expenses", expenses, { syncCloud: true });
}

function saveExpenseHistory() {
  persistAppKey("expense_history", expenseHistory, { syncCloud: true });
}

function createExpenseTagPicker({ selectedEl, inputEl, addBtnEl, suggestionsEl }) {
  let selectedTags = [];

  function render() {
    if (selectedEl) {
      selectedEl.innerHTML = "";
      selectedEl.style.display = selectedTags.length > 0 ? "flex" : "none";
      selectedTags.forEach((tag) => {
        const chip = document.createElement("span");
        chip.className = "expense-tag-chip-active";
        chip.innerHTML = `<span>${escapeHtml(tag)}</span>`;
        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "expense-tag-remove-btn";
        rmBtn.setAttribute("aria-label", `Rimuovi tag ${tag}`);
        rmBtn.textContent = "×";
        rmBtn.addEventListener("click", () => {
          selectedTags = selectedTags.filter((t) => t !== tag);
          render();
        });
        chip.appendChild(rmBtn);
        selectedEl.appendChild(chip);
      });
    }

    if (suggestionsEl) {
      suggestionsEl.innerHTML = "";
      const allSuggestions = Array.from(new Set([...DEFAULT_EXPENSE_TAGS, ...savedExpenseTags]));
      allSuggestions.forEach((tag) => {
        const btn = document.createElement("button");
        btn.type = "button";
        const isActive = selectedTags.includes(tag);
        btn.className = `expense-tag-suggestion ${isActive ? "is-selected" : ""}`;
        btn.textContent = tag;
        btn.addEventListener("click", () => {
          if (selectedTags.includes(tag)) {
            selectedTags = selectedTags.filter((t) => t !== tag);
          } else {
            selectedTags.push(tag);
          }
          render();
        });
        suggestionsEl.appendChild(btn);
      });
    }
  }

  function addFromInput() {
    if (!inputEl) return;
    const parsed = parseExpenseTagsInput(inputEl.value);
    if (parsed.length > 0) {
      parsed.forEach((tag) => {
        if (!selectedTags.includes(tag)) {
          selectedTags.push(tag);
        }
      });
      registerExpenseTags(parsed);
    }
    inputEl.value = "";
    render();
  }

  if (addBtnEl) {
    addBtnEl.addEventListener("click", () => {
      addFromInput();
      if (inputEl) inputEl.focus();
    });
  }

  if (inputEl) {
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === ",") {
        if (inputEl.value.trim()) {
          e.preventDefault();
          addFromInput();
        }
      } else if (e.key === "Backspace" && !inputEl.value && selectedTags.length > 0) {
        selectedTags.pop();
        render();
      }
    });
  }

  render();

  return {
    getTags() {
      const pending = inputEl ? parseExpenseTagsInput(inputEl.value) : [];
      const combined = normalizeExpenseTagsArray([...selectedTags, ...pending]);
      return combined;
    },
    setTags(tags) {
      selectedTags = normalizeExpenseTagsArray(tags);
      if (inputEl) inputEl.value = "";
      render();
    },
    reset() {
      selectedTags = [];
      if (inputEl) inputEl.value = "";
      render();
    },
    refreshSuggestions: render,
  };
}

const mainExpenseTagPicker = createExpenseTagPicker({
  selectedEl: expenseTagsSelectedEl,
  inputEl: expenseTagsInput,
  addBtnEl: expenseTagsAddBtn,
  suggestionsEl: expenseTagsSuggestionsEl,
});

function renderExpenses() {
  expenseList.innerHTML = "";

  const displayedExpenses = currentFilter === "ALL"
    ? expenses
    : expenses.filter((e) => e.category === currentFilter);

  const total = displayedExpenses.reduce((acc, curr) => acc + curr.amount, 0);

  totalLabelElement.textContent = currentFilter === "ALL" ? "Totale Spesa Corrente" : `Totale (${currentFilter})`;
  totalAmountElement.textContent = `€ ${total.toFixed(2)}`;
  totalCountElement.textContent = displayedExpenses.length;

  if (displayedExpenses.length === 0) {
    emptyStateElement.style.display = "block";
    if (currentFilter === "ALL") {
      if (expenseHistory && expenseHistory.length > 0) {
        emptyStateText.innerHTML = "Nessuna spesa nella lista corrente.<br><small style='color: #6b7280; display: inline-block; margin-top: 6px;'>💡 Le spese precedenti rimangono registrate nella scheda <strong>📊 Storico</strong>.</small>";
      } else {
        emptyStateText.textContent = "Nessuna spesa registrata. Aggiungine una dal modulo sopra!";
      }
    } else {
      emptyStateText.textContent = `Nessuna spesa trovata nella categoria "${currentFilter}".`;
    }
    clearAllBtn.style.display = expenses.length > 0 ? "inline-block" : "none";
  } else {
    emptyStateElement.style.display = "none";
    clearAllBtn.style.display = "inline-block";
  }

  displayedExpenses.forEach((expense) => {
    const li = document.createElement("li");
    li.className = "expense-item";

    const qtyBadge = expense.quantity && expense.quantity > 1
      ? `<span class="badge-qty">Qtà: ${expense.quantity}</span>`
      : "";

    const storeBadge = expense.store
      ? `<span class="badge-store">🏬 ${escapeHtml(expense.store)}</span>`
      : "";

    const tagsHtml = normalizeExpenseTagsArray(expense.tags)
      .map((tag) => `<span class="badge-hashtag">${escapeHtml(tag)}</span>`)
      .join("");

    const currencyBadge =
      expense.originalCurrency &&
      expense.originalCurrency !== "EUR" &&
      Number(expense.originalAmount) > 0
        ? `<span class="badge-currency" title="Importo originale convertito in Euro">💱 ${Number(expense.originalAmount).toFixed(2)} ${escapeHtml(expense.originalCurrency)}</span>`
        : "";

    li.innerHTML = `
      <div class="expense-info">
        <span class="expense-desc">${escapeHtml(expense.description)}</span>
        <div class="expense-meta">
          <span class="badge-tag">${escapeHtml(expense.category)}</span>
          ${storeBadge}
          ${qtyBadge}
          ${currencyBadge}
          ${tagsHtml}
          <span>📅 ${escapeHtml(expense.date)}</span>
        </div>
      </div>
      <div class="expense-right">
        <span class="expense-amount">€ ${Number(expense.amount).toFixed(2)}</span>
        <button type="button" class="btn-delete" title="Elimina spesa" onclick="deleteExpense(${expense.id})">✕</button>
      </div>
    `;

    expenseList.appendChild(li);
  });

  renderIndexOverview();
  if (typeof renderCategoryBudgets === "function") {
    renderCategoryBudgets();
  }
  if (typeof renderSavingsCalculator === "function") {
    renderSavingsCalculator();
  }
}

filterCategorySelect.addEventListener("change", function (event) {
  currentFilter = event.target.value;
  renderExpenses();
});

expenseForm.addEventListener("submit", function (event) {
  event.preventDefault();

  const description = descriptionInput.value.trim();
  const quantity = parseInt(quantityInput.value, 10) || 1;
  const store = getStoreFieldValue(storeSelect, storeInput);
  const fxPayload = mainCurrencyConverter
    ? mainCurrencyConverter.getConversionPayload()
    : {
        amountEur: mainAmountCalc
          ? mainAmountCalc.getEvaluatedAmount()
          : evaluateMathExpression(amountInput.value),
        originalCurrency: "EUR",
        originalAmount: null,
        exchangeRate: 1,
      };
  const amount = fxPayload ? fxPayload.amountEur : null;
  const category = categorySelect.value;
  const tags = registerExpenseTags(mainExpenseTagPicker ? mainExpenseTagPicker.getTags() : []);

  if (!description || amount === null || isNaN(amount) || amount <= 0) {
    showToast("Inserisci una descrizione e un importo valido!");
    return;
  }

  addFrequentStoreIfNew(store);

  const alreadyExists = frequentItems.some(
    (item) => item.desc.toLowerCase() === description.toLowerCase()
  );

  if (!alreadyExists) {
    frequentItems.push({
      desc: description,
      cat: category,
      store: store,
    });
    saveFrequentItems();
    renderFrequentDropdowns();
  }

  const newExpense = {
    id: Date.now(),
    description: description,
    quantity: quantity,
    store: store,
    amount: amount,
    category: category,
    tags: tags,
    date: new Date().toLocaleDateString("it-IT"),
  };
  if (fxPayload && fxPayload.originalCurrency && fxPayload.originalCurrency !== "EUR") {
    newExpense.originalCurrency = fxPayload.originalCurrency;
    newExpense.originalAmount = fxPayload.originalAmount;
    newExpense.exchangeRate = fxPayload.exchangeRate;
  }

  expenses.unshift(newExpense);
  saveExpenses();

  expenseHistory.unshift(newExpense);
  saveExpenseHistory();

  renderExpenses();
  if (tabReportsView.classList.contains("active")) {
    renderReports();
  }

  expenseForm.reset();
  if (mainAmountCalc) mainAmountCalc.reset();
  if (mainCurrencyConverter) mainCurrencyConverter.reset();
  if (mainExpenseTagPicker) mainExpenseTagPicker.reset();
  if (typeof quickExpenseTagPicker !== "undefined" && quickExpenseTagPicker) {
    quickExpenseTagPicker.refreshSuggestions();
  }
  quantityInput.value = 1;
  quickSelect.value = "";
  deleteFrequentBtn.disabled = true;
  setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, "");
  const scanStatusBoxEl = document.getElementById("scan-result-status");
  if (scanStatusBoxEl) scanStatusBoxEl.style.display = "none";
  descriptionInput.focus();
  const budgetWarningMsg =
    typeof getCategoryBudgetAlertMessage === "function"
      ? getCategoryBudgetAlertMessage(category)
      : "";
  showToast(
    budgetWarningMsg ||
      (fxPayload && fxPayload.originalCurrency !== "EUR"
        ? `Spesa convertita (${fxPayload.originalAmount.toFixed(2)} ${fxPayload.originalCurrency} → € ${amount.toFixed(2)}) e salvata.`
        : "Spesa salvata nel registro.")
  );
});

window.deleteExpense = function (id) {
  showConfirm(
    "Vuoi eliminare questa spesa? Verrà rimossa anche dallo storico.",
    () => {
      expenses = expenses.filter((expense) => expense.id !== id);
      expenseHistory = expenseHistory.filter((expense) => expense.id !== id);
      saveExpenses();
      saveExpenseHistory();
      notifyCloudDelete("expenses", id);
      renderExpenses();
      if (tabReportsView.classList.contains("active")) {
        renderReports();
      }
      showToast("Spesa eliminata.");
    }
  );
};

clearAllBtn.addEventListener("click", function () {
  if (expenses.length === 0) return;

  showConfirm(
    "Vuoi azzerare le spese registrate per iniziare una nuova lista?\n\nTutte le spese rimarranno salvate nello Storico.",
    () => {
      expenses = [];
      saveExpenses();
      renderExpenses();
      showToast("Lista spese corrente azzerata.");
    }
  );
});

window.deleteHistoryExpense = function (id) {
  showConfirm(
    "Vuoi eliminare definitivamente questa spesa dallo storico?",
    () => {
      expenseHistory = expenseHistory.filter((e) => e.id !== id);
      expenses = expenses.filter((e) => e.id !== id);
      saveExpenseHistory();
      saveExpenses();
      notifyCloudDelete("expenses", id);
      renderReports();
      renderExpenses();
      showToast("Spesa eliminata dallo storico.");
    }
  );
};

// ==============================================================================
// 8. GESTIONE PROMEMORIA, SCADENZE & ARCHIVIO (SCHEDA 3)
// ==============================================================================
function saveReminders() {
  persistAppKey("reminders_list", remindersList, { syncCloud: true });
}

function saveRemindersArchive() {
  persistAppKey("reminders_archive", remindersArchive, { syncCloud: true });
}

function switchRemindersViewMode(mode) {
  if (mode === "archive") remindersViewMode = "archive";
  else if (mode === "calendar") remindersViewMode = "calendar";
  else remindersViewMode = "active";

  if (btnRemindersModeActive) {
    btnRemindersModeActive.classList.toggle("active", remindersViewMode === "active");
  }
  if (btnRemindersModeCalendar) {
    btnRemindersModeCalendar.classList.toggle("active", remindersViewMode === "calendar");
  }
  if (btnRemindersModeArchive) {
    btnRemindersModeArchive.classList.toggle("active", remindersViewMode === "archive");
  }

  if (remindersActivePanel) {
    remindersActivePanel.style.display = remindersViewMode === "active" ? "flex" : "none";
  }
  if (remindersCalendarPanel) {
    remindersCalendarPanel.style.display = remindersViewMode === "calendar" ? "flex" : "none";
  }
  if (remindersArchivePanel) {
    remindersArchivePanel.style.display = remindersViewMode === "archive" ? "flex" : "none";
  }

  if (remindersViewMode === "calendar") {
    renderRemindersCalendar();
  } else if (remindersViewMode === "archive") {
    renderRemindersArchive();
  }
}

if (btnRemindersModeActive) {
  btnRemindersModeActive.addEventListener("click", () => switchRemindersViewMode("active"));
}
if (btnRemindersModeCalendar) {
  btnRemindersModeCalendar.addEventListener("click", () => switchRemindersViewMode("calendar"));
}
if (btnRemindersModeArchive) {
  btnRemindersModeArchive.addEventListener("click", () => switchRemindersViewMode("archive"));
}
if (btnOpenRemindersCalendar) {
  btnOpenRemindersCalendar.addEventListener("click", () => switchRemindersViewMode("calendar"));
}

function getReminderDueStatus(rem) {
  if (rem.completed) {
    return { code: "done", label: "Completato", sortRank: 4, isUrgent: false };
  }
  if (!rem.dueDate) {
    return { code: "nodate", label: "Senza data", sortRank: 3, isUrgent: false };
  }

  const today = parseLocalDate(getTodayDateString());
  const due = parseLocalDate(rem.dueDate);
  if (!today || !due) {
    return { code: "nodate", label: "Senza data", sortRank: 3, isUrgent: false };
  }

  const diffDays = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  const formatted = formatItalianDate(rem.dueDate);

  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return {
      code: "overdue",
      label: abs === 1 ? `Scaduto ieri (${formatted})` : `Scaduto da ${abs} giorni (${formatted})`,
      sortRank: 0,
      isUrgent: true,
    };
  }
  if (diffDays === 0) {
    return {
      code: "today",
      label: `Scade oggi (${formatted})`,
      sortRank: 1,
      isUrgent: true,
    };
  }
  if (diffDays === 1) {
    return {
      code: "soon",
      label: `Domani (${formatted})`,
      sortRank: 2,
      isUrgent: false,
    };
  }
  if (diffDays <= 7) {
    return {
      code: "soon",
      label: `Tra ${diffDays} giorni (${formatted})`,
      sortRank: 2,
      isUrgent: false,
    };
  }
  return {
    code: "scheduled",
    label: formatted,
    sortRank: 2,
    isUrgent: false,
  };
}

function sortReminders(list) {
  const prioWeight = { Alta: 0, Normale: 1, Bassa: 2 };
  return [...list].sort((a, b) => {
    const sa = getReminderDueStatus(a);
    const sb = getReminderDueStatus(b);
    if (sa.sortRank !== sb.sortRank) return sa.sortRank - sb.sortRank;
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    if (a.dueDate && !b.dueDate) return -1;
    if (!a.dueDate && b.dueDate) return 1;
    const pa = prioWeight[a.priority] ?? 1;
    const pb = prioWeight[b.priority] ?? 1;
    if (pa !== pb) return pa - pb;
    return b.id - a.id;
  });
}

function updateRemindersBadge() {
  const activeCount = remindersList.filter((r) => !r.completed).length;
  remindersBadge.textContent = activeCount;
  remindersBadge.style.display = activeCount > 0 ? "inline-block" : "none";
  if (remindersArchiveBadge) {
    remindersArchiveBadge.textContent = String(remindersArchive.length);
  }
}

function resetReminderFormMode() {
  reminderEditIdInput.value = "";
  reminderFormTitle.textContent = "Nuovo Promemoria / Scadenza";
  reminderSubmitBtn.textContent = "Salva Promemoria / Scadenza";
  reminderCancelEditBtn.style.display = "none";
  reminderForm.reset();
  reminderTypeSelect.value = "Scadenza";
  reminderPrioritySelect.value = "Normale";
  reminderRecurrenceSelect.value = "Nessuna";
}

reminderCancelEditBtn.addEventListener("click", resetReminderFormMode);

function archiveReminderEntry(rem, archiveStatus) {
  const now = Date.now();
  const entry = {
    ...rem,
    completed: archiveStatus === "Completata",
    archiveStatus: archiveStatus || "Archiviata",
    archivedAt: now,
    completedAt: archiveStatus === "Completata" ? now : rem.completedAt || null,
  };
  remindersArchive.unshift(entry);
  saveRemindersArchive();
}

function renderReminders() {
  const activeItems = remindersList.filter((r) => !r.completed);
  const urgentItems = activeItems.filter((r) => getReminderDueStatus(r).isUrgent);

  remindersActiveCountEl.textContent = activeItems.length;
  remindersUrgentCountEl.textContent = urgentItems.length;

  let filtered = sortReminders(remindersList);

  if (reminderStatusFilter === "PENDING") {
    filtered = filtered.filter((r) => !r.completed);
  } else if (reminderStatusFilter === "URGENT") {
    filtered = filtered.filter((r) => {
      if (r.completed) return false;
      const st = getReminderDueStatus(r);
      return st.code === "overdue" || st.code === "today" || st.code === "soon";
    });
  }

  if (reminderTypeFilter !== "ALL") {
    filtered = filtered.filter((r) => r.type === reminderTypeFilter);
  }

  remindersListEl.innerHTML = "";

  if (filtered.length === 0) {
    remindersEmptyState.style.display = "block";
    if (remindersList.length === 0) {
      remindersEmptyText.textContent = "Nessun promemoria o scadenza attiva. Aggiungine una sopra!";
    } else {
      remindersEmptyText.textContent = "Nessun elemento corrisponde ai filtri selezionati.";
    }
  } else {
    remindersEmptyState.style.display = "none";

    filtered.forEach((rem) => {
      const status = getReminderDueStatus(rem);
      const li = document.createElement("li");
      let statusClass = "";
      if (rem.completed) statusClass = "completed";
      else if (status.code === "overdue") statusClass = "is-overdue";
      else if (status.code === "today") statusClass = "is-today";

      li.className = `reminder-item ${statusClass}`;

      const timeStr = rem.dueTime ? ` alle ${escapeHtml(rem.dueTime)}` : "";
      const amountStr = rem.amount && rem.amount > 0 ? `€ ${Number(rem.amount).toFixed(2)}` : "";
      const recurrenceStr = rem.recurrence && rem.recurrence !== "Nessuna" ? `Ricorrenza: ${escapeHtml(rem.recurrence)}` : "";
      const prioStr = rem.priority && rem.priority !== "Normale" ? `Priorità ${escapeHtml(rem.priority)}` : "";

      const metaParts = [
        escapeHtml(rem.type),
        escapeHtml(rem.category),
        `<span class="reminder-status-label ${status.code}">${escapeHtml(status.label)}${timeStr}</span>`,
      ];
      if (amountStr) metaParts.push(`<strong>${amountStr}</strong>`);
      if (prioStr) metaParts.push(prioStr);
      if (recurrenceStr) metaParts.push(recurrenceStr);

      li.innerHTML = `
        <div class="reminder-left">
          <input type="checkbox" class="reminder-checkbox" ${rem.completed ? "checked" : ""} onchange="toggleReminder(${rem.id})" aria-label="Segna completato e archivia">
          <div class="reminder-info">
            <span class="reminder-title-text">${escapeHtml(rem.title)}</span>
            <div class="reminder-meta-line">${metaParts.join(" · ")}</div>
            ${rem.note ? `<div class="reminder-note-text">${escapeHtml(rem.note)}</div>` : ""}
          </div>
        </div>
        <div class="reminder-right">
          <button type="button" class="btn-convert-expense" title="Registra nelle spese" onclick="convertReminderToExpense(${rem.id})">💰 Registra</button>
          <button type="button" class="btn-icon-action" title="Sposta in archivio" onclick="archiveReminder(${rem.id})">📦</button>
          <button type="button" class="btn-icon-action" title="Modifica" onclick="editReminder(${rem.id})">✏️</button>
          <button type="button" class="btn-delete" title="Elimina" onclick="deleteReminder(${rem.id})">✕</button>
        </div>
      `;

      remindersListEl.appendChild(li);
    });
  }

  renderRemindersArchive();
  renderRemindersCalendar();
  updateRemindersBadge();
  renderIndexOverview();
}

function formatDateYmd(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const ITALIAN_FIXED_HOLIDAYS = {
  "01-01": { shortName: "Capodanno", fullName: "Capodanno" },
  "01-06": { shortName: "Epifania", fullName: "Epifania" },
  "04-25": { shortName: "Liberazione", fullName: "Festa della Liberazione (25 Aprile)" },
  "05-01": { shortName: "1° Maggio", fullName: "Festa del Lavoro (1° Maggio)" },
  "06-02": { shortName: "Repubblica", fullName: "Festa della Repubblica (2 Giugno)" },
  "08-15": { shortName: "Ferragosto", fullName: "Assunzione / Ferragosto" },
  "11-01": { shortName: "Tutti i Santi", fullName: "Tutti i Santi" },
  "12-08": { shortName: "Immacolata", fullName: "Immacolata Concezione" },
  "12-25": { shortName: "Natale", fullName: "Natale" },
  "12-26": { shortName: "S. Stefano", fullName: "Santo Stefano" },
};

const italianEasterByYearCache = new Map();

function getEasterSundayDate(year) {
  const safeYear = Number(year);
  if (!Number.isInteger(safeYear) || safeYear < 1583) return null;
  const a = safeYear % 19;
  const b = Math.floor(safeYear / 100);
  const c = safeYear % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(safeYear, month - 1, day);
}

function getItalianHolidaysMapForYear(year) {
  if (italianEasterByYearCache.has(year)) {
    return italianEasterByYearCache.get(year);
  }
  const map = new Map();
  Object.entries(ITALIAN_FIXED_HOLIDAYS).forEach(([mmdd, info]) => {
    map.set(`${year}-${mmdd}`, info);
  });
  const easter = getEasterSundayDate(year);
  if (easter) {
    const easterYmd = formatDateYmd(easter);
    const pasquetta = new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + 1);
    const pasquettaYmd = formatDateYmd(pasquetta);
    map.set(easterYmd, { shortName: "Pasqua", fullName: "Domenica di Pasqua" });
    map.set(pasquettaYmd, {
      shortName: "Pasquetta",
      fullName: "Lunedì dell'Angelo (Pasquetta)",
    });
  }
  italianEasterByYearCache.set(year, map);
  return map;
}

function getItalianHolidayInfo(dateObjOrStr) {
  let dt = null;
  if (dateObjOrStr instanceof Date) {
    dt = dateObjOrStr;
  } else if (typeof dateObjOrStr === "string") {
    dt = parseLocalDate(dateObjOrStr);
  }
  if (!dt || Number.isNaN(dt.getTime())) return null;
  const ymd = formatDateYmd(dt);
  const yearMap = getItalianHolidaysMapForYear(dt.getFullYear());
  return yearMap.get(ymd) || null;
}

function buildCalendarDayReminderItemLi(entry) {
  const rem = entry.item;
  const status = entry.status;
  const li = document.createElement("li");

  let statusClass = "";
  if (entry.isArchived || rem.completed) statusClass = "completed";
  else if (status.code === "overdue") statusClass = "is-overdue";
  else if (status.code === "today") statusClass = "is-today";

  li.className = `reminder-item ${statusClass}`;

  const timeStr = rem.dueTime ? ` alle ${escapeHtml(rem.dueTime)}` : "";
  const amountStr = rem.amount && rem.amount > 0 ? `€ ${Number(rem.amount).toFixed(2)}` : "";
  const recurrenceStr =
    rem.recurrence && rem.recurrence !== "Nessuna" ? `Ricorrenza: ${escapeHtml(rem.recurrence)}` : "";
  const statusLabel = entry.isArchived
    ? `${rem.archiveStatus === "Completata" ? "✅ Completata" : "📦 Archiviata"}${timeStr}`
    : `${status.label}${timeStr}`;

  const metaParts = [
    escapeHtml(rem.type || "Scadenza"),
    escapeHtml(rem.category || "Altro"),
    `<span class="reminder-status-label ${entry.isArchived ? "done" : status.code}">${escapeHtml(statusLabel)}</span>`,
  ];
  if (amountStr) metaParts.push(`<strong>${amountStr}</strong>`);
  if (recurrenceStr) metaParts.push(recurrenceStr);

  if (entry.isArchived) {
    li.innerHTML = `
      <div class="reminder-left">
        <div class="reminder-info">
          <span class="reminder-title-text">${escapeHtml(rem.title)}</span>
          <div class="reminder-meta-line">${metaParts.join(" · ")}</div>
          ${rem.note ? `<div class="reminder-note-text">${escapeHtml(rem.note)}</div>` : ""}
        </div>
      </div>
      <div class="reminder-right">
        <button type="button" class="btn-outline btn-sm-export" onclick="restoreArchivedReminder(${rem.id})" title="Riattiva tra le scadenze">↩️ Ripristina</button>
        <button type="button" class="btn-delete" onclick="deleteArchivedReminder(${rem.id})" title="Elimina dall'archivio">✕</button>
      </div>
    `;
  } else {
    li.innerHTML = `
      <div class="reminder-left">
        <input type="checkbox" class="reminder-checkbox" ${rem.completed ? "checked" : ""} onchange="toggleReminder(${rem.id})" aria-label="Segna completato e archivia">
        <div class="reminder-info">
          <span class="reminder-title-text">${escapeHtml(rem.title)}</span>
          <div class="reminder-meta-line">${metaParts.join(" · ")}</div>
          ${rem.note ? `<div class="reminder-note-text">${escapeHtml(rem.note)}</div>` : ""}
        </div>
      </div>
      <div class="reminder-right">
        <button type="button" class="btn-convert-expense" title="Registra nelle spese" onclick="convertReminderToExpense(${rem.id})">💰 Registra</button>
        <button type="button" class="btn-icon-action" title="Sposta in archivio" onclick="archiveReminder(${rem.id})">📦</button>
        <button type="button" class="btn-icon-action" title="Modifica" onclick="editReminder(${rem.id})">✏️</button>
        <button type="button" class="btn-delete" title="Elimina" onclick="deleteReminder(${rem.id})">✕</button>
      </div>
    `;
  }

  return li;
}

function selectCalendarDate(dateStr, allowNavigateMonth = false) {
  if (!dateStr) return;
  calendarSelectedDateStr = dateStr;
  if (allowNavigateMonth) {
    const dt = parseLocalDate(dateStr);
    if (
      dt &&
      (dt.getFullYear() !== calendarCursorDate.getFullYear() ||
        dt.getMonth() !== calendarCursorDate.getMonth())
    ) {
      calendarCursorDate = new Date(dt.getFullYear(), dt.getMonth(), 1);
    }
  }
  renderRemindersCalendar();
}

function renderRemindersCalendar() {
  if (!calDaysGrid || !calMonthTitle) return;

  const year = calendarCursorDate.getFullYear();
  const month = calendarCursorDate.getMonth();
  const monthKeyPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const todayStr = getTodayDateString();

  calMonthTitle.textContent = `${MONTH_NAMES[month]} ${year}`;

  const entriesByDate = new Map();
  const undatedActive = [];

  const pushDateEntry = (dateStr, entry) => {
    if (!entriesByDate.has(dateStr)) entriesByDate.set(dateStr, []);
    entriesByDate.get(dateStr).push(entry);
  };

  remindersList.forEach((rem) => {
    if (rem.completed) return;
    if (calendarFilterType !== "ALL" && rem.type !== calendarFilterType) return;
    const status = getReminderDueStatus(rem);
    if (rem.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(rem.dueDate)) {
      pushDateEntry(rem.dueDate, { item: rem, isArchived: false, status });
    } else {
      undatedActive.push({ item: rem, isArchived: false, status });
    }
  });

  if (calendarFilterScope === "ALL") {
    remindersArchive.forEach((arch) => {
      if (calendarFilterType !== "ALL" && arch.type !== calendarFilterType) return;
      if (arch.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(arch.dueDate)) {
        pushDateEntry(arch.dueDate, {
          item: arch,
          isArchived: true,
          status: { code: "done", label: "Completato", sortRank: 4, isUrgent: false },
        });
      }
    });
  }

  let monthCount = 0;
  let monthActiveCount = 0;
  let monthAmount = 0;

  entriesByDate.forEach((list, dateKey) => {
    list.sort((a, b) => {
      if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
      const tA = a.item.dueTime || "99:99";
      const tB = b.item.dueTime || "99:99";
      if (tA !== tB) return tA.localeCompare(tB);
      return Number(b.item.id || 0) - Number(a.item.id || 0);
    });
    if (dateKey.startsWith(monthKeyPrefix)) {
      list.forEach((entry) => {
        monthCount += 1;
        if (!entry.isArchived) {
          monthActiveCount += 1;
          if (entry.item.amount && Number(entry.item.amount) > 0) {
            monthAmount += Number(entry.item.amount);
          }
        }
      });
    }
  });

  if (calMonthSummaryText) {
    const countLabel =
      monthCount === 1 ? "1 voce programmata" : `${monthCount} voci programmate`;
    const amountSuffix =
      monthAmount > 0 ? ` · Importo attivo previsto: € ${monthAmount.toFixed(2)}` : "";
    const activeSuffix =
      calendarFilterScope === "ALL" && monthCount > monthActiveCount
        ? ` (${monthActiveCount} attive)`
        : "";
    calMonthSummaryText.textContent = `${countLabel}${activeSuffix} in ${MONTH_NAMES[month]} ${year}${amountSuffix}`;
  }

  // Costruzione griglia lunedì -> domenica
  const firstDayOfMonth = new Date(year, month, 1);
  const lastDayOfMonth = new Date(year, month + 1, 0);
  const startOffset = (firstDayOfMonth.getDay() + 6) % 7; // 0 = Lunedì
  const totalDays = lastDayOfMonth.getDate();
  const totalCells = Math.ceil((startOffset + totalDays) / 7) * 7;

  calDaysGrid.innerHTML = "";
  const gridStartDate = new Date(year, month, 1 - startOffset);

  for (let i = 0; i < totalCells; i += 1) {
    const cellDate = new Date(
      gridStartDate.getFullYear(),
      gridStartDate.getMonth(),
      gridStartDate.getDate() + i
    );
    const dateStr = formatDateYmd(cellDate);
    const isOutside = cellDate.getMonth() !== month;
    const isToday = dateStr === todayStr;
    const isSelected = dateStr === calendarSelectedDateStr;
    const isSunday = cellDate.getDay() === 0;
    const holidayInfo = getItalianHolidayInfo(cellDate);
    const isHoliday = Boolean(holidayInfo);
    const isRedDay = isSunday || isHoliday;
    const dayItems = entriesByDate.get(dateStr) || [];

    const cellEl = document.createElement("div");
    cellEl.className = `cal-day-cell${isOutside ? " is-outside-month" : ""}${
      isToday ? " is-today" : ""
    }${isSelected ? " is-selected" : ""}${isSunday ? " is-sunday" : ""}${
      isHoliday ? " is-holiday" : ""
    }${isRedDay ? " is-red-day" : ""}`;
    cellEl.setAttribute("role", "button");
    cellEl.setAttribute("tabindex", "0");
    cellEl.dataset.date = dateStr;
    if (holidayInfo) {
      cellEl.title = holidayInfo.fullName;
    }

    const italianDayLabel = cellDate.toLocaleDateString("it-IT", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    const holidayAria = holidayInfo ? `, ${holidayInfo.fullName}` : isSunday ? ", domenica" : "";
    cellEl.setAttribute(
      "aria-label",
      `${italianDayLabel}${holidayAria}${dayItems.length > 0 ? `, ${dayItems.length} elementi` : ""}`
    );

    const overflowCount = dayItems.length > 2 ? dayItems.length - 2 : 0;

    const chipsHtml = dayItems
      .slice(0, 2)
      .map((entry) => {
        const chipClass = entry.isArchived
          ? "is-done"
          : entry.status.code === "overdue"
          ? "is-overdue"
          : entry.status.code === "today"
          ? "is-today"
          : entry.status.code === "soon"
          ? "is-soon"
          : "";
        const timePrefix = entry.item.dueTime ? `${entry.item.dueTime} ` : "";
        const amtSuffix =
          entry.item.amount && Number(entry.item.amount) > 0
            ? ` · €${Math.round(Number(entry.item.amount))}`
            : "";
        return `<div class="cal-day-chip ${chipClass}" title="${escapeHtml(entry.item.title)}">${escapeHtml(
          `${timePrefix}${entry.item.title}${amtSuffix}`
        )}</div>`;
      })
      .join("");

    const dotsHtml = dayItems
      .slice(0, 4)
      .map((entry) => {
        const dotClass = entry.isArchived
          ? "is-done"
          : entry.status.code === "overdue"
          ? "is-overdue"
          : entry.status.code === "today"
          ? "is-today"
          : "is-scheduled";
        return `<span class="cal-legend-dot ${dotClass}"></span>`;
      })
      .join("");

    cellEl.innerHTML = `
      <div class="cal-day-top">
        <span class="cal-day-num">${cellDate.getDate()}</span>
        ${overflowCount > 0 ? `<span class="cal-day-more-badge">+${overflowCount}</span>` : ""}
      </div>
      ${
        holidayInfo
          ? `<div class="cal-holiday-label" title="${escapeHtml(holidayInfo.fullName)}">${escapeHtml(
              holidayInfo.shortName
            )}</div>`
          : ""
      }
      ${dayItems.length > 0 ? `<div class="cal-day-events">${chipsHtml}</div>` : ""}
      ${dayItems.length > 0 ? `<div class="cal-day-dots">${dotsHtml}</div>` : ""}
    `;

    cellEl.addEventListener("click", () => selectCalendarDate(dateStr, isOutside));
    cellEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectCalendarDate(dateStr, isOutside);
      }
    });

    calDaysGrid.appendChild(cellEl);
  }

  // Dettaglio giorno selezionato
  const selectedDt = parseLocalDate(calendarSelectedDateStr) || new Date();
  const formattedSelectedDay = selectedDt.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const selectedEntries = entriesByDate.get(calendarSelectedDateStr) || [];
  const selectedHoliday = getItalianHolidayInfo(selectedDt);
  const selectedIsSunday = selectedDt.getDay() === 0;

  if (calSelectedDayTitle) {
    const cap = formattedSelectedDay.charAt(0).toUpperCase() + formattedSelectedDay.slice(1);
    const holidayBadge = selectedHoliday ? ` — 🔴 ${selectedHoliday.shortName}` : "";
    calSelectedDayTitle.textContent =
      calendarSelectedDateStr === todayStr
        ? `📅 Oggi — ${cap}${holidayBadge}`
        : `📅 ${cap}${holidayBadge}`;
  }
  if (calSelectedDaySubtitle) {
    const activitySummary =
      selectedEntries.length === 0
        ? "Nessuna attività programmata per questa data."
        : selectedEntries.length === 1
        ? "1 attività prevista in questa data."
        : `${selectedEntries.length} attività previste in questa data.`;
    if (selectedHoliday) {
      calSelectedDaySubtitle.textContent = `🇮🇹 Festivo: ${selectedHoliday.fullName} · ${activitySummary}`;
    } else if (selectedIsSunday) {
      calSelectedDaySubtitle.textContent = `🔴 Domenica · ${activitySummary}`;
    } else {
      calSelectedDaySubtitle.textContent = activitySummary;
    }
  }

  if (calDayRemindersList && calDayEmptyState) {
    calDayRemindersList.innerHTML = "";
    if (selectedEntries.length === 0) {
      calDayEmptyState.style.display = "block";
      if (calDayEmptyText) {
        calDayEmptyText.textContent = "Nessuna scadenza o promemoria per questa giornata.";
      }
    } else {
      calDayEmptyState.style.display = "none";
      selectedEntries.forEach((entry) => {
        calDayRemindersList.appendChild(buildCalendarDayReminderItemLi(entry));
      });
    }
  }

  // Sezione senza data
  if (calNodateCard && calNodateList && calNodateCount) {
    calNodateList.innerHTML = "";
    if (undatedActive.length === 0) {
      calNodateCard.style.display = "none";
    } else {
      calNodateCard.style.display = "block";
      calNodateCount.textContent = String(undatedActive.length);
      undatedActive.forEach((entry) => {
        calNodateList.appendChild(buildCalendarDayReminderItemLi(entry));
      });
    }
  }
}

if (btnCalPrevMonth) {
  btnCalPrevMonth.addEventListener("click", () => {
    calendarCursorDate = new Date(
      calendarCursorDate.getFullYear(),
      calendarCursorDate.getMonth() - 1,
      1
    );
    calendarSelectedDateStr = formatDateYmd(calendarCursorDate);
    renderRemindersCalendar();
  });
}

if (btnCalNextMonth) {
  btnCalNextMonth.addEventListener("click", () => {
    calendarCursorDate = new Date(
      calendarCursorDate.getFullYear(),
      calendarCursorDate.getMonth() + 1,
      1
    );
    calendarSelectedDateStr = formatDateYmd(calendarCursorDate);
    renderRemindersCalendar();
  });
}

if (btnCalToday) {
  btnCalToday.addEventListener("click", () => {
    const now = new Date();
    calendarCursorDate = new Date(now.getFullYear(), now.getMonth(), 1);
    calendarSelectedDateStr = getTodayDateString();
    renderRemindersCalendar();
  });
}

if (calFilterScope) {
  calFilterScope.addEventListener("change", (e) => {
    calendarFilterScope = e.target.value === "ALL" ? "ALL" : "ACTIVE";
    renderRemindersCalendar();
  });
}

if (calFilterType) {
  calFilterType.addEventListener("change", (e) => {
    calendarFilterType = e.target.value || "ALL";
    renderRemindersCalendar();
  });
}

if (btnCalAddForDay) {
  btnCalAddForDay.addEventListener("click", () => {
    resetReminderFormMode();
    if (reminderDateInput && calendarSelectedDateStr) {
      reminderDateInput.value = calendarSelectedDateStr;
    }
    switchRemindersViewMode("active");
    if (reminderForm && typeof reminderForm.scrollIntoView === "function") {
      reminderForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    setTimeout(() => {
      if (reminderTitleInput) reminderTitleInput.focus();
    }, 120);
  });
}

function getArchiveItemYear(item) {
  if (item.dueDate && /^\d{4}/.test(item.dueDate)) {
    return item.dueDate.slice(0, 4);
  }
  const ts = item.archivedAt || item.completedAt || item.createdAt || item.id;
  const dt = new Date(ts);
  return isNaN(dt.getTime()) ? String(new Date().getFullYear()) : String(dt.getFullYear());
}

function getFilteredArchiveItems() {
  const q = archiveSearchQuery.trim().toLowerCase();
  return [...remindersArchive]
    .sort((a, b) => (b.archivedAt || b.id) - (a.archivedAt || a.id))
    .filter((item) => {
      if (archiveCategoryFilter !== "ALL" && item.category !== archiveCategoryFilter) return false;
      if (archiveYearFilter !== "ALL" && getArchiveItemYear(item) !== archiveYearFilter) return false;
      if (q) {
        const hay = `${item.title || ""} ${item.note || ""} ${item.category || ""} ${item.type || ""} ${item.recurrence || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
}

function renderRemindersArchive() {
  if (!remindersArchiveListEl) return;

  // Popola anni disponibili nell'archivio
  if (archiveFilterYearSelect) {
    const yearsSet = new Set();
    remindersArchive.forEach((item) => yearsSet.add(getArchiveItemYear(item)));
    const years = Array.from(yearsSet).sort().reverse();
    archiveFilterYearSelect.innerHTML = '<option value="ALL">Tutti gli anni</option>';
    years.forEach((yr) => {
      const opt = document.createElement("option");
      opt.value = yr;
      opt.textContent = yr;
      archiveFilterYearSelect.appendChild(opt);
    });
    if (archiveYearFilter !== "ALL" && !yearsSet.has(archiveYearFilter)) {
      archiveYearFilter = "ALL";
    }
    archiveFilterYearSelect.value = archiveYearFilter;
  }

  const filtered = getFilteredArchiveItems();
  const totalAmount = filtered.reduce((acc, item) => acc + Number(item.amount || 0), 0);

  if (archiveTotalCountEl) archiveTotalCountEl.textContent = String(filtered.length);
  if (archiveTotalAmountEl) archiveTotalAmountEl.textContent = `€ ${totalAmount.toFixed(2)}`;
  if (clearArchiveRemindersBtn) {
    clearArchiveRemindersBtn.style.display = remindersArchive.length > 0 ? "inline-block" : "none";
  }

  remindersArchiveListEl.innerHTML = "";

  if (filtered.length === 0) {
    if (remindersArchiveEmpty) remindersArchiveEmpty.style.display = "block";
    if (remindersArchiveEmptyText) {
      remindersArchiveEmptyText.textContent =
        remindersArchive.length === 0
          ? "L'archivio scadenze è vuoto. Quando completi o archivi una scadenza, verrà salvata qui."
          : "Nessuna scadenza archiviata corrisponde ai filtri selezionati.";
    }
    return;
  }

  if (remindersArchiveEmpty) remindersArchiveEmpty.style.display = "none";

  filtered.forEach((item) => {
    const li = document.createElement("li");
    li.className = "reminder-item";

    const archivedDateStr = new Date(item.archivedAt || item.id).toLocaleDateString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    const dueStr = item.dueDate ? `Scadenza: ${formatItalianDate(item.dueDate)}` : "Senza data";
    const amountStr = item.amount && item.amount > 0 ? `<strong>€ ${Number(item.amount).toFixed(2)}</strong>` : "";
    const recurrenceStr =
      item.recurrence && item.recurrence !== "Nessuna" ? `Ricorrenza: ${escapeHtml(item.recurrence)}` : "";
    const isDone = item.archiveStatus === "Completata";

    const metaParts = [
      `<span class="reminder-archive-badge ${isDone ? "is-done" : ""}">${isDone ? "✅ Completata" : "📦 Archiviata"}</span>`,
      escapeHtml(item.type || "Scadenza"),
      escapeHtml(item.category || "Altro"),
      escapeHtml(dueStr),
      `Archiviata il ${escapeHtml(archivedDateStr)}`,
    ];
    if (amountStr) metaParts.push(amountStr);
    if (recurrenceStr) metaParts.push(recurrenceStr);

    li.innerHTML = `
      <div class="reminder-left">
        <div class="reminder-info">
          <span class="reminder-title-text">${escapeHtml(item.title)}</span>
          <div class="reminder-meta-line">${metaParts.join(" · ")}</div>
          ${item.note ? `<div class="reminder-note-text">${escapeHtml(item.note)}</div>` : ""}
        </div>
      </div>
      <div class="reminder-right">
        <button type="button" class="btn-convert-expense" title="Registra nelle spese" onclick="convertArchivedReminderToExpense(${item.id})">💰 Registra</button>
        <button type="button" class="btn-icon-action" title="Ripristina tra le scadenze attive" onclick="restoreArchivedReminder(${item.id})">↩️</button>
        <button type="button" class="btn-delete" title="Elimina dall'archivio" onclick="deleteArchivedReminder(${item.id})">✕</button>
      </div>
    `;

    remindersArchiveListEl.appendChild(li);
  });
}

reminderForm.addEventListener("submit", function (e) {
  e.preventDefault();

  const title = reminderTitleInput.value.trim();
  if (!title) {
    showToast("Inserisci un titolo per il promemoria o la scadenza.");
    return;
  }

  const editId = reminderEditIdInput.value ? Number(reminderEditIdInput.value) : null;
  const amountVal = parseFloat(reminderAmountInput.value);

  const payload = {
    title,
    type: reminderTypeSelect.value || "Scadenza",
    category: reminderCategorySelect.value || "Altro",
    dueDate: reminderDateInput.value || "",
    dueTime: reminderTimeInput.value || "",
    priority: reminderPrioritySelect.value || "Normale",
    amount: !isNaN(amountVal) && amountVal > 0 ? amountVal : null,
    recurrence: reminderRecurrenceSelect.value || "Nessuna",
    note: reminderNoteInput.value.trim(),
  };

  if (editId) {
    const now = Date.now();
    remindersList = remindersList.map((r) =>
      r.id === editId ? { ...r, ...payload, updatedAt: now } : r
    );
    showToast("Promemoria aggiornato.");
  } else {
    const newReminder = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      ...payload,
      completed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    remindersList.unshift(newReminder);
    showToast(`${payload.type} salvata.`);
  }

  saveReminders();
  resetReminderFormMode();
  renderReminders();
  checkAndTriggerDueNotifications();
});

window.toggleReminder = function (id) {
  const target = remindersList.find((r) => r.id === id);
  if (!target) return;

  let spawnedNextDate = "";
  if (target.dueDate && target.recurrence && target.recurrence !== "Nessuna") {
    const nextDate = addRecurrenceToDate(target.dueDate, target.recurrence);
    if (nextDate) {
      spawnedNextDate = nextDate;
      remindersList.push({
        ...target,
        id: Date.now() + Math.floor(Math.random() * 1000) + 1,
        dueDate: nextDate,
        completed: false,
        nextSpawned: false,
        createdAt: Date.now(),
      });
    }
  }

  remindersList = remindersList.filter((r) => r.id !== id);
  archiveReminderEntry(target, "Completata");

  saveReminders();
  renderReminders();

  if (spawnedNextDate) {
    showToast(`Completata e archiviata! Prossima ricorrenza: ${formatItalianDate(spawnedNextDate)}.`);
  } else {
    showToast("Scadenza completata e salvata in archivio.");
  }
};

window.archiveReminder = function (id) {
  const target = remindersList.find((r) => r.id === id);
  if (!target) return;

  remindersList = remindersList.filter((r) => r.id !== id);
  if (Number(reminderEditIdInput.value) === id) {
    resetReminderFormMode();
  }
  archiveReminderEntry(target, "Archiviata");
  saveReminders();
  renderReminders();
  showToast("Scadenza spostata in archivio.");
};

window.restoreArchivedReminder = function (id) {
  const item = remindersArchive.find((a) => a.id === id);
  if (!item) return;

  remindersArchive = remindersArchive.filter((a) => a.id !== id);
  const restored = {
    ...item,
    completed: false,
    nextSpawned: false,
    updatedAt: Date.now(),
  };
  delete restored.archivedAt;
  delete restored.completedAt;
  delete restored.archiveStatus;

  remindersList.unshift(restored);
  saveRemindersArchive();
  saveReminders();
  renderReminders();
  showToast("Scadenza ripristinata tra le attive.");
};

window.deleteArchivedReminder = function (id) {
  showConfirm("Vuoi eliminare definitivamente questa scadenza dall'archivio?", () => {
    remindersArchive = remindersArchive.filter((a) => a.id !== id);
    saveRemindersArchive();
    notifyCloudDelete("reminders", id);
    renderReminders();
    showToast("Voce rimossa dall'archivio.");
  });
};

window.convertArchivedReminderToExpense = function (id) {
  const rem = remindersArchive.find((a) => a.id === id);
  if (!rem) return;

  switchTab("expenses");
  descriptionInput.value = rem.title;
  const validCategories = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];
  categorySelect.value = validCategories.includes(rem.category) ? rem.category : "Altro";
  quantityInput.value = 1;
  setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, "");
  amountInput.value = rem.amount && rem.amount > 0 ? Number(rem.amount).toFixed(2) : "";
  if (mainAmountCalc) mainAmountCalc.reset();
  if (mainCurrencyConverter) mainCurrencyConverter.reset();
  setTimeout(() => (amountInput.value ? descriptionInput.focus() : amountInput.focus()), 120);
};

window.editReminder = function (id) {
  const rem = remindersList.find((r) => r.id === id);
  if (!rem) return;

  reminderEditIdInput.value = String(rem.id);
  reminderTitleInput.value = rem.title;
  reminderTypeSelect.value = rem.type || "Scadenza";
  reminderCategorySelect.value = rem.category || "Altro";
  reminderDateInput.value = rem.dueDate || "";
  reminderTimeInput.value = rem.dueTime || "";
  reminderPrioritySelect.value = rem.priority || "Normale";
  reminderAmountInput.value = rem.amount ? String(rem.amount) : "";
  reminderRecurrenceSelect.value = rem.recurrence || "Nessuna";
  reminderNoteInput.value = rem.note || "";

  reminderFormTitle.textContent = "Modifica Promemoria / Scadenza";
  reminderSubmitBtn.textContent = "Salva Modifiche";
  reminderCancelEditBtn.style.display = "inline-block";

  switchTab("reminders");
  switchRemindersViewMode("active");
  setTimeout(() => reminderTitleInput.focus(), 120);
};

window.deleteReminder = function (id) {
  showConfirm("Vuoi eliminare questo promemoria/scadenza?", () => {
    remindersList = remindersList.filter((r) => r.id !== id);
    if (Number(reminderEditIdInput.value) === id) {
      resetReminderFormMode();
    }
    saveReminders();
    notifyCloudDelete("reminders", id);
    renderReminders();
    showToast("Elemento eliminato.");
  });
};

window.convertReminderToExpense = function (id) {
  const rem = remindersList.find((r) => r.id === id);
  if (!rem) return;

  switchTab("expenses");
  descriptionInput.value = rem.title;
  const validCategories = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];
  categorySelect.value = validCategories.includes(rem.category) ? rem.category : "Altro";
  quantityInput.value = 1;
  setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, "");
  amountInput.value = rem.amount && rem.amount > 0 ? Number(rem.amount).toFixed(2) : "";
  if (mainAmountCalc) mainAmountCalc.reset();
  if (mainCurrencyConverter) mainCurrencyConverter.reset();
  setTimeout(() => (amountInput.value ? descriptionInput.focus() : amountInput.focus()), 120);

  if (!rem.completed) {
    window.toggleReminder(id);
  }
};

reminderFilterStatusSelect.addEventListener("change", (e) => {
  reminderStatusFilter = e.target.value;
  renderReminders();
});

reminderFilterTypeSelect.addEventListener("change", (e) => {
  reminderTypeFilter = e.target.value;
  renderReminders();
});

if (archiveSearchInput) {
  archiveSearchInput.addEventListener(
    "input",
    uiDebounce((e) => {
      archiveSearchQuery = e.target.value;
      renderRemindersArchive();
    }, 180)
  );
}

if (archiveFilterCategorySelect) {
  archiveFilterCategorySelect.addEventListener("change", (e) => {
    archiveCategoryFilter = e.target.value;
    renderRemindersArchive();
  });
}

if (archiveFilterYearSelect) {
  archiveFilterYearSelect.addEventListener("change", (e) => {
    archiveYearFilter = e.target.value;
    renderRemindersArchive();
  });
}

if (clearArchiveRemindersBtn) {
  clearArchiveRemindersBtn.addEventListener("click", () => {
    if (remindersArchive.length === 0) return;
    showConfirm("Vuoi svuotare definitivamente tutto l'archivio scadenze?", () => {
      const removedIds = remindersArchive.map((a) => a.id);
      remindersArchive = [];
      saveRemindersArchive();
      removedIds.forEach((id) => notifyCloudDelete("reminders", id));
      renderReminders();
      showToast("Archivio scadenze svuotato.");
    });
  });
}

if (btnExportArchiveCsv) {
  btnExportArchiveCsv.addEventListener("click", () => {
    const items = getFilteredArchiveItems();
    if (items.length === 0) {
      showToast("Nessuna scadenza archiviata da esportare.");
      return;
    }
    const headers = [
      "Titolo",
      "Tipo",
      "Categoria",
      "Data Scadenza",
      "Ricorrenza",
      "Importo (€)",
      "Stato",
      "Data Archiviazione",
      "Note",
    ];
    const rows = items.map((it) => {
      const archivedStr = new Date(it.archivedAt || it.id).toLocaleDateString("it-IT");
      const dueStr = it.dueDate ? formatItalianDate(it.dueDate) : "";
      const amtStr = it.amount ? Number(it.amount).toFixed(2).replace(".", ",") : "";
      return [
        escapeCsvCell(it.title || ""),
        escapeCsvCell(it.type || "Scadenza"),
        escapeCsvCell(it.category || "Altro"),
        escapeCsvCell(dueStr),
        escapeCsvCell(it.recurrence || "Nessuna"),
        escapeCsvCell(amtStr),
        escapeCsvCell(it.archiveStatus || "Archiviata"),
        escapeCsvCell(archivedStr),
        escapeCsvCell(it.note || ""),
      ].join(";");
    });
    const csvContent = "\uFEFF" + [headers.map(escapeCsvCell).join(";"), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `archivio-scadenze-${getTodayDateString()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Esportate ${items.length} scadenze dall'archivio.`);
  });
}

// ==============================================================================
// 9. GESTIONE NOTE E APPUNTI MULTIMEDIALI (SCHEDA 4)
// ==============================================================================
const SW_NOTES_CACHE_NAME = "gestore-spese-notes-v28";
const SW_NOTES_SNAPSHOT_PATH = "/__sw_cache__/notes/snapshot.json";
const SW_NOTES_MEDIA_PREFIX = "/__sw_cache__/notes/media/";

function isHttpProtocol() {
  return (
    typeof window !== "undefined" &&
    (window.location.protocol === "https:" || window.location.protocol === "http:")
  );
}

async function requestPersistentStorageIfSupported() {
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      const persisted = await navigator.storage.persisted();
      if (!persisted) {
        await navigator.storage.persist();
      }
    }
  } catch {}
}

function getNoteMediaVirtualUrl(noteId, kind) {
  return `${SW_NOTES_MEDIA_PREFIX}${encodeURIComponent(String(noteId))}-${kind}`;
}

function compactNotesForLocalStorage(notes) {
  if (!Array.isArray(notes)) return [];
  return notes.map((note) => {
    if (!note || note.id === undefined || note.id === null) return note;
    const copy = { ...note };
    if (typeof copy.audioData === "string" && copy.audioData.startsWith("data:") && copy.audioData.length > 2048) {
      copy.audioData = getNoteMediaVirtualUrl(copy.id, "audio");
    }
    if (typeof copy.drawingData === "string" && copy.drawingData.startsWith("data:") && copy.drawingData.length > 2048) {
      copy.drawingData = getNoteMediaVirtualUrl(copy.id, "drawing");
    }
    if (typeof copy.imageData === "string" && copy.imageData.startsWith("data:") && copy.imageData.length > 2048) {
      copy.imageData = getNoteMediaVirtualUrl(copy.id, "image");
    }
    return copy;
  });
}

async function resolveCachedMediaDataUrl(src) {
  if (!src || typeof src !== "string") return "";
  if (!src.startsWith(SW_NOTES_MEDIA_PREFIX)) return src;
  try {
    let response = null;
    if ("caches" in window && isHttpProtocol()) {
      const cache = await caches.open(SW_NOTES_CACHE_NAME);
      response = await cache.match(new URL(src, window.location.origin).href);
    }
    if (!response) {
      response = await fetch(src);
    }
    if (!response || !response.ok) return src;
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : src);
      reader.onerror = () => resolve(src);
      reader.readAsDataURL(blob);
    });
  } catch {
    return src;
  }
}

async function writeNotesSnapshotDirectlyToCache(notes, updatedAt = Date.now()) {
  if (!isHttpProtocol() || !("caches" in window)) return;
  try {
    const cache = await caches.open(SW_NOTES_CACHE_NAME);
    const snapshotUrl = new URL(SW_NOTES_SNAPSHOT_PATH, window.location.origin).href;
    const payload = {
      version: 1,
      updatedAt,
      count: Array.isArray(notes) ? notes.length : 0,
      notes: Array.isArray(notes) ? notes : [],
    };
    await cache.put(
      snapshotUrl,
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-SW-Cached-At": String(Date.now()),
        },
      })
    );
  } catch {}
}

async function sendMessageToServiceWorker(message, timeoutMs = 2500) {
  if (!isHttpProtocol() || !("serviceWorker" in navigator)) return null;
  try {
    let target = navigator.serviceWorker.controller;
    if (!target) {
      const reg = await navigator.serviceWorker.getRegistration();
      target = reg?.active || reg?.waiting || reg?.installing || null;
    }
    if (!target) return null;

    return await new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(null), timeoutMs);
      channel.port1.onmessage = (ev) => {
        clearTimeout(timer);
        resolve(ev.data || null);
      };
      target.postMessage(message, [channel.port2]);
    });
  } catch {
    return null;
  }
}

function syncNotesWithServiceWorker(mode = "sync", targetPayload = null) {
  if (!isHttpProtocol()) return;
  const now = Date.now();

  if (mode === "upsert" && targetPayload) {
    sendMessageToServiceWorker({
      type: "UPSERT_NOTE_CACHE",
      note: targetPayload,
      snapshotMeta: { notes: notesList, updatedAt: now },
    }).then((res) => {
      if (!res || !res.ok) {
        writeNotesSnapshotDirectlyToCache(notesList, now);
      }
    });
    return;
  }

  if (mode === "delete" && targetPayload !== null && targetPayload !== undefined) {
    sendMessageToServiceWorker({
      type: "DELETE_NOTE_CACHE",
      noteId: targetPayload,
    }).then((res) => {
      if (!res || !res.ok) {
        writeNotesSnapshotDirectlyToCache(notesList, now);
      }
    });
    return;
  }

  sendMessageToServiceWorker({
    type: "SYNC_NOTES_SNAPSHOT",
    notes: notesList,
    updatedAt: now,
  }).then((res) => {
    if (!res || !res.ok) {
      writeNotesSnapshotDirectlyToCache(notesList, now);
    }
  });
}

async function hydrateNotesFromServiceWorkerCache() {
  if (!isHttpProtocol() || !("caches" in window)) return;
  try {
    const cache = await caches.open(SW_NOTES_CACHE_NAME);
    const snapshotUrl = new URL(SW_NOTES_SNAPSHOT_PATH, window.location.origin).href;
    const res = await cache.match(snapshotUrl);

    if (!res || !res.ok) {
      if (notesList.length > 0) {
        syncNotesWithServiceWorker("sync");
      }
      return;
    }

    const snap = await res.json();
    const cachedNotes = Array.isArray(snap?.notes) ? snap.notes : [];
    const localMaxUpdated = notesList.reduce(
      (max, n) => Math.max(max, Number(n.updatedAt || n.createdAt || n.id || 0)),
      0
    );
    const snapUpdatedAt = Number(snap?.updatedAt || 0);

    // Se localStorage è stato svuotato dal browser o la cache SW è più recente, ripristina le note
    if ((notesList.length === 0 && cachedNotes.length > 0) || (snapUpdatedAt > localMaxUpdated && cachedNotes.length > 0)) {
      notesList = cachedNotes;
      try {
        localStorage.setItem("notes_list", JSON.stringify(notesList));
      } catch {
        try {
          localStorage.setItem("notes_list", JSON.stringify(compactNotesForLocalStorage(notesList)));
        } catch {}
      }
      renderNotes();
    } else if (notesList.length > 0 && localMaxUpdated >= snapUpdatedAt) {
      syncNotesWithServiceWorker("sync");
    }
  } catch {}
}

function saveNotes(syncMode = "sync", targetPayload = null) {
  syncNotesWithServiceWorker(syncMode, targetPayload);
  if (typeof window !== "undefined" && window.AppLocalDB?.set) {
    window.AppLocalDB.set("notes_list", notesList).catch(() => {});
  }
  try {
    localStorage.setItem("notes_list", JSON.stringify(notesList));
    scheduleCloudSyncPush();
    return true;
  } catch (err) {
    if (isHttpProtocol() && ("serviceWorker" in navigator || "caches" in window || window.AppLocalDB)) {
      try {
        const compacted = compactNotesForLocalStorage(notesList);
        localStorage.setItem("notes_list", JSON.stringify(compacted));
        scheduleCloudSyncPush();
        return true;
      } catch {}
    }
    showToast("Spazio locale esaurito! Rimuovi file audio o immagini pesanti prima di salvare.");
    return false;
  }
}

function compressImageDataUrl(file, maxDim = 960, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("Immagine non valida"));
      img.src = String(reader.result || "");
    };
    reader.onerror = () => reject(new Error("Errore lettura file"));
    reader.readAsDataURL(file);
  });
}

function createNoteComposer({ mountEl, idPrefix }) {
  if (!mountEl) return null;

  let activeMode = "text";
  let checklist = [];
  let audioData = "";
  let imageData = "";
  let hasDrawing = false;
  let drawingColor = "#111827";
  let drawingSize = 3;
  let isDrawingStroke = false;
  let lastPoint = null;
  let undoStack = [];

  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let isRecording = false;
  let recTimerId = null;
  let recSeconds = 0;

  mountEl.innerHTML = `
    <div class="note-composer">
      <div class="note-composer-tabs" role="tablist" aria-label="Formato contenuto nota">
        <button type="button" class="note-composer-tab active" data-nc-tab="text">📝 Testo <span class="tab-dot" style="display:none;"></span></button>
        <button type="button" class="note-composer-tab" data-nc-tab="checklist">☑️ Elenco <span class="tab-dot" style="display:none;"></span></button>
        <button type="button" class="note-composer-tab" data-nc-tab="audio">🎙️ Audio <span class="tab-dot" style="display:none;"></span></button>
        <button type="button" class="note-composer-tab" data-nc-tab="drawing">🎨 Disegno <span class="tab-dot" style="display:none;"></span></button>
        <button type="button" class="note-composer-tab" data-nc-tab="image">🖼️ Immagine <span class="tab-dot" style="display:none;"></span></button>
      </div>

      <div class="note-composer-panel active" data-nc-panel="text">
        <textarea id="${idPrefix}-content" placeholder="Scrivi qui i tuoi appunti, dettagli o istruzioni..."></textarea>
      </div>

      <div class="note-composer-panel" data-nc-panel="checklist">
        <div class="checklist-add-row">
          <input type="text" id="${idPrefix}-check-input" placeholder="Aggiungi una voce all'elenco..." autocomplete="off">
          <button type="button" class="btn-checklist-add" data-nc-action="add-check">+ Voce</button>
        </div>
        <ul class="checklist-editor-list" id="${idPrefix}-check-list"></ul>
      </div>

      <div class="note-composer-panel" data-nc-panel="audio">
        <div class="audio-recorder-controls">
          <button type="button" class="btn-rec" data-nc-action="toggle-rec">🎙️ Registra Audio</button>
          <span class="audio-rec-timer" style="display:none;">00:00</span>
          <label class="btn-outline" style="min-height: 38px; padding: 6px 12px; font-size: 0.84rem;">
            📁 Carica audio
            <input type="file" accept="audio/*" hidden data-nc-file="audio">
          </label>
        </div>
        <div class="audio-preview-box" style="display:none;">
          <audio controls></audio>
          <div>
            <button type="button" class="btn-secondary" data-nc-action="clear-audio">🗑️ Rimuovi audio</button>
          </div>
        </div>
      </div>

      <div class="note-composer-panel" data-nc-panel="drawing">
        <div class="drawing-pad-toolbar">
          <div class="drawing-colors">
            <button type="button" class="color-swatch active" data-nc-color="#111827" style="background:#111827;" title="Nero"></button>
            <button type="button" class="color-swatch" data-nc-color="#2563eb" style="background:#2563eb;" title="Blu"></button>
            <button type="button" class="color-swatch" data-nc-color="#dc2626" style="background:#dc2626;" title="Rosso"></button>
            <button type="button" class="color-swatch" data-nc-color="#059669" style="background:#059669;" title="Verde"></button>
            <button type="button" class="color-swatch" data-nc-color="#d97706" style="background:#d97706;" title="Arancione"></button>
          </div>
          <div class="drawing-tools-right">
            <select class="drawing-size-select" data-nc-size title="Spessore tratto">
              <option value="2">Fine</option>
              <option value="4" selected>Medio</option>
              <option value="8">Spesso</option>
              <option value="14">Evidenz.</option>
            </select>
            <button type="button" class="btn-ghost" data-nc-action="undo-draw" title="Annulla ultimo tratto">↩️</button>
            <button type="button" class="btn-secondary" data-nc-action="clear-draw">Pulisci</button>
          </div>
        </div>
        <div class="drawing-canvas-wrap">
          <canvas class="drawing-canvas" width="600" height="240"></canvas>
        </div>
      </div>

      <div class="note-composer-panel" data-nc-panel="image">
        <div class="image-picker-row">
          <label class="btn-outline" style="min-height: 40px; padding: 8px 14px; font-size: 0.86rem;">
            📷 Carica o scatta immagine
            <input type="file" accept="image/*" hidden data-nc-file="image">
          </label>
        </div>
        <div class="image-preview-box" style="display:none;">
          <img src="" alt="Anteprima immagine nota">
          <button type="button" class="btn-secondary" data-nc-action="clear-image">🗑️ Rimuovi immagine</button>
        </div>
      </div>
    </div>
  `;

  const tabBtns = mountEl.querySelectorAll(".note-composer-tab");
  const panels = mountEl.querySelectorAll(".note-composer-panel");
  const textareaEl = mountEl.querySelector(`#${idPrefix}-content`);
  const checkInputEl = mountEl.querySelector(`#${idPrefix}-check-input`);
  const checkListEl = mountEl.querySelector(`#${idPrefix}-check-list`);
  const addCheckBtn = mountEl.querySelector('[data-nc-action="add-check"]');

  const recBtn = mountEl.querySelector('[data-nc-action="toggle-rec"]');
  const recTimerEl = mountEl.querySelector(".audio-rec-timer");
  const audioFileInput = mountEl.querySelector('[data-nc-file="audio"]');
  const audioPreviewBox = mountEl.querySelector(".audio-preview-box");
  const audioEl = audioPreviewBox.querySelector("audio");
  const clearAudioBtn = mountEl.querySelector('[data-nc-action="clear-audio"]');

  const canvas = mountEl.querySelector(".drawing-canvas");
  const ctx = canvas.getContext("2d");
  const colorBtns = mountEl.querySelectorAll(".color-swatch");
  const sizeSelect = mountEl.querySelector("[data-nc-size]");
  const undoDrawBtn = mountEl.querySelector('[data-nc-action="undo-draw"]');
  const clearDrawBtn = mountEl.querySelector('[data-nc-action="clear-draw"]');

  const imageFileInput = mountEl.querySelector('[data-nc-file="image"]');
  const imagePreviewBox = mountEl.querySelector(".image-preview-box");
  const imagePreviewImg = imagePreviewBox.querySelector("img");
  const clearImageBtn = mountEl.querySelector('[data-nc-action="clear-image"]');

  function clearCanvasBlank() {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    hasDrawing = false;
    undoStack = [];
  }
  clearCanvasBlank();

  function updateTabDots() {
    const statusMap = {
      text: Boolean(textareaEl.value.trim()),
      checklist: checklist.length > 0,
      audio: Boolean(audioData),
      drawing: hasDrawing,
      image: Boolean(imageData),
    };
    tabBtns.forEach((btn) => {
      const key = btn.getAttribute("data-nc-tab");
      const dot = btn.querySelector(".tab-dot");
      if (dot) dot.style.display = statusMap[key] ? "inline-block" : "none";
    });
  }

  function setActiveTab(mode) {
    activeMode = mode;
    tabBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-nc-tab") === mode);
    });
    panels.forEach((panel) => {
      panel.classList.toggle("active", panel.getAttribute("data-nc-panel") === mode);
    });
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      setActiveTab(btn.getAttribute("data-nc-tab"));
    });
  });

  textareaEl.addEventListener("input", updateTabDots);

  function renderChecklistEditor() {
    checkListEl.innerHTML = "";
    checklist.forEach((item, idx) => {
      const li = document.createElement("li");
      li.className = `checklist-editor-item ${item.done ? "is-done" : ""}`;
      li.innerHTML = `
        <input type="checkbox" ${item.done ? "checked" : ""} aria-label="Segna completato">
        <input type="text" class="checklist-editor-text-input" value="${escapeHtml(item.text || "")}" aria-label="Modifica voce elenco" autocomplete="off">
        <button type="button" class="btn-delete" title="Rimuovi voce">✕</button>
      `;
      const checkboxEl = li.querySelector('input[type="checkbox"]');
      const textInputEl = li.querySelector(".checklist-editor-text-input");
      let lastNonEmptyText = String(item.text || "").trim();

      checkboxEl.addEventListener("change", () => {
        checklist[idx].done = !checklist[idx].done;
        renderChecklistEditor();
      });

      textInputEl.addEventListener("input", (e) => {
        const nextVal = e.target.value;
        checklist[idx].text = nextVal;
        if (nextVal.trim()) {
          lastNonEmptyText = nextVal.trim();
        }
      });

      textInputEl.addEventListener("blur", (e) => {
        const trimmed = e.target.value.trim();
        if (!trimmed) {
          checklist[idx].text = lastNonEmptyText;
          e.target.value = lastNonEmptyText;
        } else {
          checklist[idx].text = trimmed;
          lastNonEmptyText = trimmed;
          e.target.value = trimmed;
        }
      });

      textInputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          textInputEl.blur();
          if (checkInputEl) checkInputEl.focus();
        }
      });

      li.querySelector(".btn-delete").addEventListener("click", () => {
        checklist.splice(idx, 1);
        renderChecklistEditor();
        updateTabDots();
      });
      checkListEl.appendChild(li);
    });
    updateTabDots();
  }

  function addChecklistItemFromInput() {
    const val = checkInputEl.value.trim();
    if (!val) return;
    checklist.push({
      id: Date.now() + Math.floor(Math.random() * 1000),
      text: val,
      done: false,
    });
    checkInputEl.value = "";
    renderChecklistEditor();
    checkInputEl.focus();
  }

  addCheckBtn.addEventListener("click", addChecklistItemFromInput);
  checkInputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addChecklistItemFromInput();
    }
  });

  // Audio recording & upload
  function renderAudioPreview() {
    if (audioData) {
      audioEl.src = audioData;
      audioPreviewBox.style.display = "flex";
    } else {
      audioEl.removeAttribute("src");
      audioPreviewBox.style.display = "none";
    }
    updateTabDots();
  }

  function formatSeconds(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  }

  function stopRecordingInternal() {
    if (recTimerId) {
      clearInterval(recTimerId);
      recTimerId = null;
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {}
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    isRecording = false;
    recBtn.classList.remove("is-recording");
    recBtn.textContent = "🎙️ Registra Audio";
    recTimerEl.style.display = "none";
  }

  recBtn.addEventListener("click", async () => {
    if (isRecording) {
      stopRecordingInternal();
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      showToast("Registrazione vocale non supportata su questo browser. Puoi caricare un file audio.");
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeCandidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m));
      mediaRecorder = supportedMime
        ? new MediaRecorder(mediaStream, { mimeType: supportedMime })
        : new MediaRecorder(mediaStream);

      recordedChunks = [];
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };
      mediaRecorder.onstop = () => {
        if (recordedChunks.length > 0) {
          const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || "audio/webm" });
          const reader = new FileReader();
          reader.onloadend = () => {
            audioData = String(reader.result || "");
            renderAudioPreview();
            showToast("Audio registrato.");
          };
          reader.readAsDataURL(blob);
        }
        if (mediaStream) {
          mediaStream.getTracks().forEach((t) => t.stop());
          mediaStream = null;
        }
      };

      mediaRecorder.start();
      isRecording = true;
      recSeconds = 0;
      recBtn.classList.add("is-recording");
      recBtn.textContent = "⏹️ Ferma registrazione";
      recTimerEl.textContent = "00:00";
      recTimerEl.style.display = "inline-block";

      recTimerId = setInterval(() => {
        recSeconds += 1;
        recTimerEl.textContent = formatSeconds(recSeconds);
        if (recSeconds >= 90) {
          stopRecordingInternal();
          showToast("Durata massima di 90 secondi raggiunta.");
        }
      }, 1000);
    } catch {
      stopRecordingInternal();
      showToast("Permesso microfono negato o non disponibile.");
    }
  });

  audioFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      showToast("File audio troppo grande (max 2.5 MB).");
      audioFileInput.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      audioData = String(reader.result || "");
      renderAudioPreview();
      showToast("File audio allegato.");
      audioFileInput.value = "";
    };
    reader.readAsDataURL(file);
  });

  clearAudioBtn.addEventListener("click", () => {
    audioData = "";
    renderAudioPreview();
  });

  // Drawing canvas
  colorBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      colorBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      drawingColor = btn.getAttribute("data-nc-color") || "#111827";
    });
  });

  sizeSelect.addEventListener("change", () => {
    drawingSize = parseInt(sizeSelect.value, 10) || 4;
  });

  function getCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function pushUndoSnapshot() {
    try {
      if (undoStack.length >= 15) undoStack.shift();
      undoStack.push({
        img: ctx.getImageData(0, 0, canvas.width, canvas.height),
        hadDrawing: hasDrawing,
      });
    } catch {}
  }

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    pushUndoSnapshot();
    isDrawingStroke = true;
    const pt = getCanvasCoords(e);
    lastPoint = pt;
    ctx.fillStyle = drawingColor;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, drawingSize / 2, 0, Math.PI * 2);
    ctx.fill();
    hasDrawing = true;
    updateTabDots();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!isDrawingStroke || !lastPoint) return;
    e.preventDefault();
    const pt = getCanvasCoords(e);
    ctx.strokeStyle = drawingColor;
    ctx.lineWidth = drawingSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(lastPoint.x, lastPoint.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPoint = pt;
  });

  function endStroke(e) {
    if (!isDrawingStroke) return;
    isDrawingStroke = false;
    lastPoint = null;
    try {
      if (e && e.pointerId !== undefined) canvas.releasePointerCapture(e.pointerId);
    } catch {}
  }
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);

  undoDrawBtn.addEventListener("click", () => {
    if (undoStack.length === 0) return;
    const prev = undoStack.pop();
    ctx.putImageData(prev.img, 0, 0);
    hasDrawing = prev.hadDrawing;
    updateTabDots();
  });

  clearDrawBtn.addEventListener("click", () => {
    clearCanvasBlank();
    updateTabDots();
  });

  // Image attachment
  function renderImagePreview() {
    if (imageData) {
      imagePreviewImg.src = imageData;
      imagePreviewBox.style.display = "flex";
    } else {
      imagePreviewImg.removeAttribute("src");
      imagePreviewBox.style.display = "none";
    }
    updateTabDots();
  }

  imageFileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      imageData = await compressImageDataUrl(file);
      renderImagePreview();
      showToast("Immagine aggiunta alla nota.");
    } catch {
      showToast("Impossibile elaborare l'immagine selezionata.");
    } finally {
      imageFileInput.value = "";
    }
  });

  clearImageBtn.addEventListener("click", () => {
    imageData = "";
    renderImagePreview();
  });

  return {
    getData() {
      stopRecordingInternal();
      return {
        content: textareaEl.value.trim(),
        checklist: checklist
          .map((it) => ({ ...it, text: String(it.text || "").trim() }))
          .filter((it) => it.text.length > 0),
        audioData: audioData || "",
        drawingData: hasDrawing ? canvas.toDataURL("image/jpeg", 0.85) : "",
        imageData: imageData || "",
      };
    },
    setData(note) {
      stopRecordingInternal();
      textareaEl.value = note?.content || "";
      checklist = Array.isArray(note?.checklist) ? note.checklist.map((it) => ({ ...it })) : [];
      renderChecklistEditor();

      audioData = note?.audioData || "";
      renderAudioPreview();

      imageData = note?.imageData || "";
      renderImagePreview();

      clearCanvasBlank();
      if (note?.drawingData) {
        const img = new Image();
        img.onload = () => {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          hasDrawing = true;
          updateTabDots();
        };
        img.src = note.drawingData;
      }

      if (textareaEl.value.trim()) setActiveTab("text");
      else if (checklist.length > 0) setActiveTab("checklist");
      else if (audioData) setActiveTab("audio");
      else if (note?.drawingData) setActiveTab("drawing");
      else if (imageData) setActiveTab("image");
      else setActiveTab("text");

      updateTabDots();
    },
    reset() {
      stopRecordingInternal();
      textareaEl.value = "";
      checklist = [];
      renderChecklistEditor();
      audioData = "";
      renderAudioPreview();
      imageData = "";
      renderImagePreview();
      clearCanvasBlank();
      setActiveTab("text");
      updateTabDots();
    },
    stopRecordingIfActive: stopRecordingInternal,
    setTab: setActiveTab,
    getContentInputEl: () => textareaEl,
  };
}

const noteComposer = createNoteComposer({
  mountEl: noteComposerMount,
  idPrefix: "note",
});

function resetNoteFormMode() {
  noteEditIdInput.value = "";
  noteFormTitle.textContent = "Nuova Nota";
  noteSubmitBtn.textContent = "Salva Nota";
  noteCancelEditBtn.style.display = "none";
  noteForm.reset();
  noteCategorySelect.value = "Generale";
  notePinnedCheckbox.checked = false;
  if (noteComposer) noteComposer.reset();
}

noteCancelEditBtn.addEventListener("click", resetNoteFormMode);

function getNoteSearchableText(note) {
  const checkStr = Array.isArray(note.checklist)
    ? note.checklist.map((c) => c.text || "").join(" ")
    : "";
  return `${note.title || ""} ${note.content || ""} ${note.category || ""} ${checkStr}`.toLowerCase();
}

function getNoteSummarySnippet(note) {
  if (note.content && note.content.trim()) {
    const s = note.content.replace(/\s+/g, " ").trim();
    return s.length > 58 ? `${s.slice(0, 58)}…` : s;
  }
  const parts = [];
  if (Array.isArray(note.checklist) && note.checklist.length > 0) {
    const doneCount = note.checklist.filter((c) => c.done).length;
    parts.push(`Elenco (${doneCount}/${note.checklist.length})`);
  }
  if (note.audioData) parts.push("🎙️ Audio");
  if (note.drawingData) parts.push("🎨 Disegno");
  if (note.imageData) parts.push("🖼️ Immagine");
  return parts.join(" · ") || "Nota";
}

let editingNoteChecklistKey = null;

function buildNoteChecklistViewHtml(note) {
  if (!note || !Array.isArray(note.checklist) || note.checklist.length === 0) return "";
  const itemsHtml = note.checklist
    .map((item, idx) => {
      const rowKey = `${note.id}:${idx}`;
      if (editingNoteChecklistKey === rowKey) {
        return `
          <li class="note-checklist-li is-editing">
            <form class="note-checklist-inline-form" onsubmit="saveInlineChecklistItemEdit(event, ${note.id}, ${idx})">
              <input
                type="text"
                class="note-checklist-inline-input"
                data-check-edit="${note.id}-${idx}"
                value="${escapeHtml(item.text || "")}"
                aria-label="Modifica voce elenco"
                autocomplete="off"
                onkeydown="handleInlineChecklistEditKeydown(event)"
              >
              <button type="submit" class="note-checklist-btn is-save" title="Salva voce" aria-label="Salva voce">✓</button>
              <button type="button" class="note-checklist-btn is-cancel" title="Annulla modifica" aria-label="Annulla modifica" onclick="cancelInlineChecklistItemEdit()">✕</button>
            </form>
          </li>
        `;
      }
      return `
        <li class="note-checklist-li">
          <label class="note-checklist-row ${item.done ? "is-done" : ""}">
            <input type="checkbox" ${item.done ? "checked" : ""} onchange="toggleNoteChecklistItem(${note.id}, ${idx})">
            <span>${escapeHtml(item.text)}</span>
          </label>
          <div class="note-checklist-item-actions">
            <button type="button" class="note-checklist-btn" title="Modifica voce" aria-label="Modifica voce" onclick="startInlineChecklistItemEdit(${note.id}, ${idx})">✏️</button>
            <button type="button" class="note-checklist-btn is-delete" title="Elimina voce" aria-label="Elimina voce" onclick="deleteNoteChecklistItem(${note.id}, ${idx})">✕</button>
          </div>
        </li>
      `;
    })
    .join("");

  return `
    <ul class="note-checklist-view">
      ${itemsHtml}
      <li class="note-checklist-quick-add-li">
        <form class="note-checklist-quick-add-form" onsubmit="addInlineChecklistItemToNote(event, ${note.id})">
          <input type="text" class="note-checklist-quick-add-input" placeholder="+ Aggiungi una voce all'elenco..." aria-label="Aggiungi voce all'elenco" autocomplete="off">
          <button type="submit" class="note-checklist-btn is-add" title="Aggiungi voce" aria-label="Aggiungi voce">+</button>
        </form>
      </li>
    </ul>
  `;
}

function renderNotes() {
  notesTotalCountEl.textContent = notesList.length;

  const q = noteSearchQuery.trim().toLowerCase();
  let filtered = [...notesList].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.updatedAt || b.id) - (a.updatedAt || a.id);
  });

  if (noteCategoryFilter !== "ALL") {
    filtered = filtered.filter((n) => n.category === noteCategoryFilter);
  }

  if (q) {
    filtered = filtered.filter((n) => getNoteSearchableText(n).includes(q));
  }

  notesListEl.innerHTML = "";

  if (filtered.length === 0) {
    notesEmptyState.style.display = "block";
    notesEmptyText.textContent =
      notesList.length === 0
        ? "Nessuna nota salvata. Scrivi il tuo primo appunto sopra!"
        : "Nessuna nota trovata con i filtri attuali.";
  } else {
    notesEmptyState.style.display = "none";

    filtered.forEach((note) => {
      const li = document.createElement("li");
      li.className = `note-card ${note.pinned ? "pinned" : ""}`;

      const dateStr = new Date(note.updatedAt || note.createdAt || note.id).toLocaleDateString("it-IT", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });

      const pinLabel = note.pinned ? "📌 Fissata · " : "";

      const badges = [];
      if (Array.isArray(note.checklist) && note.checklist.length > 0) {
        const doneCount = note.checklist.filter((c) => c.done).length;
        badges.push(`<span class="badge-tag">☑️ Elenco ${doneCount}/${note.checklist.length}</span>`);
      }
      if (note.audioData) badges.push('<span class="badge-tag">🎙️ Audio</span>');
      if (note.drawingData) badges.push('<span class="badge-tag">🎨 Disegno</span>');
      if (note.imageData) badges.push('<span class="badge-tag">🖼️ Immagine</span>');

      const checklistHtml = buildNoteChecklistViewHtml(note);

      const audioHtml = note.audioData
        ? `<audio class="note-audio-player" controls src="${escapeHtml(note.audioData)}"></audio>`
        : "";

      const mediaItems = [];
      if (note.drawingData) {
        mediaItems.push(`
          <button type="button" class="note-media-thumb-btn" onclick="openMediaLightbox(${note.id}, 'drawing')">
            <img class="note-media-img" src="${escapeHtml(note.drawingData)}" alt="Disegno allegato">
            <span class="note-media-caption">🎨 Disegno (tocca per ingrandire)</span>
          </button>
        `);
      }
      if (note.imageData) {
        mediaItems.push(`
          <button type="button" class="note-media-thumb-btn" onclick="openMediaLightbox(${note.id}, 'image')">
            <img class="note-media-img" src="${escapeHtml(note.imageData)}" alt="Immagine allegata">
            <span class="note-media-caption">🖼️ Immagine (tocca per ingrandire)</span>
          </button>
        `);
      }
      const mediaGridHtml = mediaItems.length > 0 ? `<div class="note-media-grid">${mediaItems.join("")}</div>` : "";

      li.innerHTML = `
        <div class="note-card-header">
          <div>
            <div class="note-title-text">${escapeHtml(note.title)}</div>
            <div class="note-meta-line">${pinLabel}${escapeHtml(note.category)} · Aggiornata il ${escapeHtml(dateStr)}</div>
          </div>
          <div class="note-actions">
            <button type="button" class="btn-icon-action" title="${note.pinned ? "Rimuovi fissaggio" : "Fissa in alto"}" onclick="togglePinNote(${note.id})">📌</button>
            <button type="button" class="btn-icon-action" title="Modifica nota" onclick="editNote(${note.id})">✏️</button>
            <button type="button" class="btn-delete" title="Elimina nota" onclick="deleteNote(${note.id})">✕</button>
          </div>
        </div>
        ${badges.length > 0 ? `<div class="note-card-badges">${badges.join("")}</div>` : ""}
        ${note.content ? `<div class="note-body-text">${escapeHtml(note.content)}</div>` : ""}
        ${checklistHtml}
        ${audioHtml}
        ${mediaGridHtml}
      `;

      notesListEl.appendChild(li);
    });
  }

  renderIndexOverview();
}

window.toggleNoteChecklistItem = function (noteId, itemIdx) {
  let updatedNote = null;
  notesList = notesList.map((n) => {
    if (n.id !== noteId || !Array.isArray(n.checklist) || !n.checklist[itemIdx]) return n;
    const updatedChecklist = n.checklist.map((item, idx) =>
      idx === itemIdx ? { ...item, done: !item.done } : item
    );
    updatedNote = { ...n, checklist: updatedChecklist, updatedAt: Date.now() };
    return updatedNote;
  });
  saveNotes(updatedNote ? "upsert" : "sync", updatedNote);
  renderNotes();
};

window.startInlineChecklistItemEdit = function (noteId, itemIdx) {
  editingNoteChecklistKey = `${noteId}:${itemIdx}`;
  renderNotes();
  setTimeout(() => {
    const candidates = Array.from(
      document.querySelectorAll(`[data-check-edit="${noteId}-${itemIdx}"]`)
    );
    const targetInput = candidates.find((el) => el.offsetParent !== null) || candidates[0];
    if (targetInput) {
      targetInput.focus();
      targetInput.select();
    }
  }, 20);
};

window.cancelInlineChecklistItemEdit = function () {
  editingNoteChecklistKey = null;
  renderNotes();
};

window.handleInlineChecklistEditKeydown = function (e) {
  if (e.key === "Escape") {
    e.preventDefault();
    cancelInlineChecklistItemEdit();
  }
};

window.saveInlineChecklistItemEdit = function (e, noteId, itemIdx) {
  if (e) e.preventDefault();
  const formEl = e && e.target ? e.target : null;
  const inputEl = formEl ? formEl.querySelector(".note-checklist-inline-input") : null;
  const newText = inputEl ? inputEl.value.trim() : "";
  if (!newText) {
    showToast("Inserisci il testo della voce.");
    if (inputEl) inputEl.focus();
    return;
  }

  let updatedNote = null;
  const prevList = [...notesList];
  notesList = notesList.map((n) => {
    if (n.id !== noteId || !Array.isArray(n.checklist) || !n.checklist[itemIdx]) return n;
    const updatedChecklist = n.checklist.map((item, idx) =>
      idx === itemIdx ? { ...item, text: newText } : item
    );
    updatedNote = { ...n, checklist: updatedChecklist, updatedAt: Date.now() };
    return updatedNote;
  });

  if (!saveNotes(updatedNote ? "upsert" : "sync", updatedNote)) {
    notesList = prevList;
    return;
  }

  editingNoteChecklistKey = null;
  renderNotes();
  showToast("Voce dell'elenco aggiornata.");
};

window.deleteNoteChecklistItem = function (noteId, itemIdx) {
  const note = notesList.find((n) => n.id === noteId);
  if (!note || !Array.isArray(note.checklist) || !note.checklist[itemIdx]) return;

  const nextChecklist = note.checklist.filter((_, idx) => idx !== itemIdx);
  const hasOtherBody =
    Boolean(note.content && note.content.trim()) ||
    nextChecklist.length > 0 ||
    Boolean(note.audioData) ||
    Boolean(note.drawingData) ||
    Boolean(note.imageData);

  if (!hasOtherBody) {
    showToast("Una nota deve avere almeno un contenuto (oppure elimina l'intera nota).");
    return;
  }

  const prevList = [...notesList];
  let updatedNote = null;
  notesList = notesList.map((n) => {
    if (n.id !== noteId) return n;
    updatedNote = { ...n, checklist: nextChecklist, updatedAt: Date.now() };
    return updatedNote;
  });

  if (!saveNotes(updatedNote ? "upsert" : "sync", updatedNote)) {
    notesList = prevList;
    return;
  }

  if (editingNoteChecklistKey && editingNoteChecklistKey.startsWith(`${noteId}:`)) {
    editingNoteChecklistKey = null;
  }
  renderNotes();
  showToast("Voce rimossa dall'elenco.");
};

window.addInlineChecklistItemToNote = function (e, noteId) {
  if (e) e.preventDefault();
  const formEl = e && e.target ? e.target : null;
  const inputEl = formEl ? formEl.querySelector(".note-checklist-quick-add-input") : null;
  const newText = inputEl ? inputEl.value.trim() : "";
  if (!newText) return;

  const prevList = [...notesList];
  let updatedNote = null;
  notesList = notesList.map((n) => {
    if (n.id !== noteId) return n;
    const existing = Array.isArray(n.checklist) ? n.checklist : [];
    const nextChecklist = [
      ...existing,
      {
        id: Date.now() + Math.floor(Math.random() * 1000),
        text: newText,
        done: false,
      },
    ];
    updatedNote = { ...n, checklist: nextChecklist, updatedAt: Date.now() };
    return updatedNote;
  });

  if (!saveNotes(updatedNote ? "upsert" : "sync", updatedNote)) {
    notesList = prevList;
    return;
  }

  renderNotes();
  showToast("Voce aggiunta all'elenco.");
};

noteForm.addEventListener("submit", function (e) {
  e.preventDefault();

  const title = noteTitleInput.value.trim();
  const compData = noteComposer ? noteComposer.getData() : { content: "", checklist: [], audioData: "", drawingData: "", imageData: "" };
  const hasAnyBody =
    Boolean(compData.content) ||
    compData.checklist.length > 0 ||
    Boolean(compData.audioData) ||
    Boolean(compData.drawingData) ||
    Boolean(compData.imageData);

  if (!title || !hasAnyBody) {
    showToast("Inserisci un titolo e almeno un contenuto (testo, elenco, audio, disegno o immagine).");
    return;
  }

  const category = noteCategorySelect.value || "Generale";
  const pinned = notePinnedCheckbox.checked;
  const editId = noteEditIdInput.value ? Number(noteEditIdInput.value) : null;
  const now = Date.now();
  const prevList = [...notesList];

  let savedNoteObj = null;
  if (editId) {
    notesList = notesList.map((n) => {
      if (n.id !== editId) return n;
      savedNoteObj = {
        ...n,
        title,
        category,
        pinned,
        content: compData.content,
        checklist: compData.checklist,
        audioData: compData.audioData,
        drawingData: compData.drawingData,
        imageData: compData.imageData,
        updatedAt: now,
      };
      return savedNoteObj;
    });
  } else {
    savedNoteObj = {
      id: now + Math.floor(Math.random() * 1000),
      title,
      category,
      content: compData.content,
      checklist: compData.checklist,
      audioData: compData.audioData,
      drawingData: compData.drawingData,
      imageData: compData.imageData,
      pinned,
      createdAt: now,
      updatedAt: now,
    };
    notesList.unshift(savedNoteObj);
  }

  if (!saveNotes(savedNoteObj ? "upsert" : "sync", savedNoteObj)) {
    notesList = prevList;
    return;
  }

  showToast(editId ? "Nota aggiornata." : "Nota salvata.");
  resetNoteFormMode();
  renderNotes();
});

window.togglePinNote = function (id) {
  let updatedNote = null;
  notesList = notesList.map((n) => {
    if (n.id !== id) return n;
    updatedNote = { ...n, pinned: !n.pinned, updatedAt: Date.now() };
    return updatedNote;
  });
  saveNotes(updatedNote ? "upsert" : "sync", updatedNote);
  renderNotes();
};

window.editNote = function (id) {
  const note = notesList.find((n) => n.id === id);
  if (!note) return;

  noteEditIdInput.value = String(note.id);
  noteTitleInput.value = note.title;
  noteCategorySelect.value = note.category || "Generale";
  notePinnedCheckbox.checked = Boolean(note.pinned);
  if (noteComposer) noteComposer.setData(note);

  noteFormTitle.textContent = "Modifica Nota";
  noteSubmitBtn.textContent = "Salva Modifiche";
  noteCancelEditBtn.style.display = "inline-block";

  switchTab("notes");
  setTimeout(() => noteTitleInput.focus(), 120);
};

window.deleteNote = function (id) {
  showConfirm("Vuoi eliminare questa nota definitivamente?", () => {
    notesList = notesList.filter((n) => n.id !== id);
    if (Number(noteEditIdInput.value) === id) {
      resetNoteFormMode();
    }
    saveNotes("delete", id);
    notifyCloudDelete("notes", id);
    renderNotes();
    showToast("Nota eliminata.");
  });
};

noteSearchInput.addEventListener(
  "input",
  uiDebounce((e) => {
    noteSearchQuery = e.target.value;
    renderNotes();
  }, 180)
);

noteFilterCategorySelect.addEventListener("change", (e) => {
  noteCategoryFilter = e.target.value;
  renderNotes();
});

// ==============================================================================
// 10. INDICE GENERALE (SCHEDA 0)
// ==============================================================================
function renderIndexOverview() {
  if (!indexTodayDate) return;

  const now = new Date();
  const formattedToday = now.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  indexTodayDate.textContent = formattedToday.charAt(0).toUpperCase() + formattedToday.slice(1);

  // 1. Directory Lista Spesa
  const pendingShopping = shoppingList.filter((i) => !i.checked);
  idxShoppingCount.textContent =
    pendingShopping.length === 1 ? "1 da comprare" : `${pendingShopping.length} da comprare`;
  if (pendingShopping.length === 0) {
    idxShoppingPreview.textContent = "Nessun articolo in attesa";
  } else {
    const names = pendingShopping.slice(0, 3).map((i) => i.name).join(", ");
    idxShoppingPreview.textContent = pendingShopping.length > 3 ? `${names}…` : names;
  }

  // 2. Directory Spese Correnti
  const currentTotal = expenses.reduce((acc, c) => acc + Number(c.amount || 0), 0);
  idxExpensesTotal.textContent = `€ ${currentTotal.toFixed(2)}`;
  idxExpensesSub.textContent =
    expenses.length === 1 ? "1 spesa nella sessione" : `${expenses.length} spese nella sessione`;

  // 3. Directory Promemoria & Scadenze
  const activeReminders = sortReminders(remindersList.filter((r) => !r.completed));
  const urgentReminders = activeReminders.filter((r) => getReminderDueStatus(r).isUrgent);
  idxRemindersCount.textContent =
    activeReminders.length === 1 ? "1 attivo" : `${activeReminders.length} attivi`;
  if (urgentReminders.length > 0) {
    idxRemindersSub.textContent = `${urgentReminders.length} scaduti o in scadenza oggi`;
    idxRemindersSub.classList.add("urgent-text");
  } else if (activeReminders.length > 0) {
    const first = activeReminders[0];
    idxRemindersSub.textContent = `Prossimo: ${first.title}`;
    idxRemindersSub.classList.remove("urgent-text");
  } else {
    idxRemindersSub.textContent = "Nessuna scadenza imminente";
    idxRemindersSub.classList.remove("urgent-text");
  }

  // 4. Directory Note
  const pinnedNotes = notesList.filter((n) => n.pinned);
  idxNotesCount.textContent = notesList.length === 1 ? "1 nota" : `${notesList.length} note`;
  if (notesList.length === 0) {
    idxNotesSub.textContent = "Nessuna nota salvata";
  } else if (pinnedNotes.length > 0) {
    idxNotesSub.textContent = `${pinnedNotes.length} in evidenza nell'indice`;
  } else {
    idxNotesSub.textContent = `Ultima: ${notesList[0].title}`;
  }

  // 5. Prossime Scadenze & Promemoria nel pannello Indice
  indexUpcomingReminders.innerHTML = "";
  const topReminders = activeReminders.slice(0, 5);
  if (topReminders.length === 0) {
    indexRemindersEmpty.style.display = "block";
  } else {
    indexRemindersEmpty.style.display = "none";
    topReminders.forEach((rem) => {
      const st = getReminderDueStatus(rem);
      const li = document.createElement("li");
      li.className = "compact-item";
      const metaClass =
        st.code === "overdue"
          ? "status-overdue-text"
          : st.code === "today"
          ? "status-today-text"
          : "";
      const amountBadge = rem.amount ? ` · € ${Number(rem.amount).toFixed(2)}` : "";

      li.innerHTML = `
        <div class="compact-item-main">
          <div class="compact-item-title">${escapeHtml(rem.title)}</div>
          <div class="compact-item-meta ${metaClass}">${escapeHtml(rem.type)} · ${escapeHtml(st.label)}${amountBadge}</div>
        </div>
        <button type="button" class="compact-action-btn" onclick="toggleReminder(${rem.id})" title="Segna come completato">✓ Fatto</button>
      `;
      indexUpcomingReminders.appendChild(li);
    });
  }

  // 6. Widget Note Rapide, Ultima Nota Creata & Note Esistenti nel pannello Indice
  const latestCreatedNote = getLatestCreatedNote(notesList);
  indexPinnedNotes.innerHTML = "";

  if (!latestCreatedNote) {
    if (indexLatestNoteBox) {
      indexLatestNoteBox.style.display = "none";
      indexLatestNoteBox.innerHTML = "";
    }
    if (indexExistingNotesHeader) {
      indexExistingNotesHeader.style.display = "none";
    }
    indexNotesEmpty.style.display = "block";
  } else {
    indexNotesEmpty.style.display = "none";

    if (indexLatestNoteBox) {
      const latestIdKey = String(latestCreatedNote.id);
      const isLatestExpanded = expandedIndexNoteIds.has(latestIdKey);
      const createdTs = Number(latestCreatedNote.createdAt || latestCreatedNote.id || Date.now());
      const latestDateLabel = new Date(createdTs).toLocaleString("it-IT", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      const latestPreviewText = getNoteSummarySnippet(latestCreatedNote);
      const latestExpandedHtml = isLatestExpanded ? buildIndexNoteExpandedHtml(latestCreatedNote) : "";

      indexLatestNoteBox.style.display = "flex";
      indexLatestNoteBox.innerHTML = `
        <div class="index-latest-note-header">
          <span class="index-latest-badge">🆕 Ultima nota creata</span>
          <span class="index-latest-note-meta">${latestCreatedNote.pinned ? "📌 Fissata · " : ""}${escapeHtml(latestCreatedNote.category || "Generale")} · ${escapeHtml(latestDateLabel)}</span>
        </div>
        <div class="index-latest-note-title">${escapeHtml(latestCreatedNote.title)}</div>
        ${!isLatestExpanded ? `<div class="index-latest-note-preview">${escapeHtml(latestPreviewText)}</div>` : ""}
        <div class="index-latest-note-actions">
          <button type="button" class="compact-action-btn" onclick="toggleExpandIndexNote(${latestCreatedNote.id})">
            ${isLatestExpanded ? "🔼 Riduci" : "📖 Espandi"}
          </button>
          <button type="button" class="btn-outline-primary btn-sm-export" onclick="editNote(${latestCreatedNote.id})">
            ✏️ Modifica
          </button>
          <button type="button" class="compact-action-btn" onclick="togglePinNote(${latestCreatedNote.id})" title="${latestCreatedNote.pinned ? "Rimuovi fissaggio" : "Fissa in alto"}">
            ${latestCreatedNote.pinned ? "📌 Fissata" : "📌 Fissa"}
          </button>
        </div>
        ${latestExpandedHtml}
      `;
    }

    const otherSortedNotes = [...notesList]
      .filter((n) => String(n.id) !== String(latestCreatedNote.id))
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return Number(b.updatedAt || b.createdAt || b.id || 0) - Number(a.updatedAt || a.createdAt || a.id || 0);
      });

    const featuredOtherNotes = otherSortedNotes.slice(0, 5);
    if (featuredOtherNotes.length > 0) {
      if (indexExistingNotesHeader) {
        indexExistingNotesHeader.style.display = "flex";
      }
      if (indexExistingNotesLabel) {
        indexExistingNotesLabel.textContent =
          otherSortedNotes.length > featuredOtherNotes.length
            ? `Note esistenti (${featuredOtherNotes.length} di ${otherSortedNotes.length})`
            : `Note esistenti (${otherSortedNotes.length})`;
      }

      featuredOtherNotes.forEach((note) => {
        const li = document.createElement("li");
        li.className = "compact-item is-expandable-note";
        const shortSnippet = getNoteSummarySnippet(note);
        const isExpanded = expandedIndexNoteIds.has(String(note.id));
        const expandedHtml = isExpanded ? buildIndexNoteExpandedHtml(note) : "";

        li.innerHTML = `
          <div class="compact-item-main-row">
            <div class="compact-item-main">
              <div class="compact-item-title">${note.pinned ? "📌 " : ""}${escapeHtml(note.title)}</div>
              <div class="compact-item-meta">${escapeHtml(note.category || "Generale")} · ${escapeHtml(shortSnippet)}</div>
            </div>
            <div class="compact-item-actions">
              <button type="button" class="compact-action-btn" onclick="toggleExpandIndexNote(${note.id})">
                ${isExpanded ? "🔼 Riduci" : "📖 Espandi"}
              </button>
              <button type="button" class="compact-action-btn" onclick="editNote(${note.id})">✏️ Modifica</button>
            </div>
          </div>
          ${expandedHtml}
        `;
        indexPinnedNotes.appendChild(li);
      });
    } else if (indexExistingNotesHeader) {
      indexExistingNotesHeader.style.display = "none";
    }
  }

  // 7. Riepilogo Mese Corrente nello Storico
  const currYearStr = String(now.getFullYear());
  const currMonthKey = `${currYearStr}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const monthLabel = `${MONTH_NAMES[now.getMonth()]} ${currYearStr}`;
  const monthExpenses = expenseHistory.filter((exp) => getExpenseDateInfo(exp).monthKey === currMonthKey);
  const monthTotal = monthExpenses.reduce((acc, c) => acc + Number(c.amount || 0), 0);

  idxMonthTitle.textContent = `Riepilogo ${monthLabel}`;
  idxMonthDetail.textContent =
    monthExpenses.length === 1
      ? "1 spesa registrata nello storico questo mese"
      : `${monthExpenses.length} spese registrate nello storico questo mese`;
  idxMonthTotal.textContent = `€ ${monthTotal.toFixed(2)}`;

  // 8. Riepilogo Obiettivo Risparmi
  if (idxSavingsTitle && idxSavingsDetail && idxSavingsMetric) {
    const metrics = getSavingsCalculationMetrics();
    if (metrics.targetAmount <= 0) {
      idxSavingsTitle.textContent = "🎯 Obiettivo di Risparmio";
      idxSavingsDetail.textContent = "Imposta un obiettivo nel Calcolatore Risparmi per vedere la proiezione.";
      idxSavingsMetric.textContent = "Non impostato";
    } else {
      idxSavingsTitle.textContent = savingsPlan.goalName
        ? `🎯 Risparmio: ${savingsPlan.goalName}`
        : "🎯 Obiettivo di Risparmio";
      idxSavingsMetric.textContent = `€ ${metrics.currentSaved.toFixed(0)} / € ${metrics.targetAmount.toFixed(0)} (${metrics.progressPct}%)`;

      if (metrics.remaining <= 0) {
        idxSavingsDetail.textContent = "Obiettivo raggiunto! Traguardo completato.";
      } else if (!metrics.hasIncome) {
        idxSavingsDetail.textContent = `Mancano € ${metrics.remaining.toFixed(2)} · Inserisci le entrate mensili per la proiezione.`;
      } else if (metrics.monthlyMargin <= 0) {
        idxSavingsDetail.textContent = `Mancano € ${metrics.remaining.toFixed(2)} · Margine attuale negativo o nullo sulle spese di € ${metrics.effectiveSpend.toFixed(2)}.`;
      } else {
        const targetDate = new Date(metrics.now.getFullYear(), metrics.now.getMonth() + metrics.monthsNeeded, 1);
        const targetMonthLabel = `${MONTH_NAMES[targetDate.getMonth()]} ${targetDate.getFullYear()}`;
        const monthWord = metrics.monthsNeeded === 1 ? "mese" : "mesi";
        idxSavingsDetail.textContent = `Risparmio stimato € ${metrics.monthlyMargin.toFixed(2)}/mese · Traguardo in ${metrics.monthsNeeded} ${monthWord} (${targetMonthLabel}).`;
      }
    }
  }
}

// Ricerca globale nell'Indice Generale (con debounce mobile)
indexGlobalSearch.addEventListener(
  "input",
  uiDebounce(function () {
    const rawVal = indexGlobalSearch.value;
    const query = rawVal.trim().toLowerCase();
    if (!query) {
      indexSearchResults.style.display = "none";
      indexSearchResults.innerHTML = "";
      return;
    }

    const results = [];

    shoppingList.forEach((item) => {
      if (item.name.toLowerCase().includes(query) || (item.category || "").toLowerCase().includes(query)) {
        results.push({
          title: item.name,
          meta: `${item.category}${item.quantity ? ` · ${item.quantity}` : ""}${item.checked ? " · Spuntato" : ""}`,
          section: "🛒 Lista",
          target: "shopping",
        });
      }
    });

    remindersList.forEach((rem) => {
      if (
        rem.title.toLowerCase().includes(query) ||
        (rem.note || "").toLowerCase().includes(query) ||
        (rem.category || "").toLowerCase().includes(query)
      ) {
        const st = getReminderDueStatus(rem);
        results.push({
          title: rem.title,
          meta: `${rem.type} · ${st.label}`,
          section: "⏰ Scadenze",
          target: "reminders",
        });
      }
    });

    remindersArchive.forEach((arch) => {
      if (
        (arch.title || "").toLowerCase().includes(query) ||
        (arch.note || "").toLowerCase().includes(query) ||
        (arch.category || "").toLowerCase().includes(query)
      ) {
        results.push({
          title: arch.title,
          meta: `${arch.archiveStatus || "Archiviata"} · ${arch.dueDate ? formatItalianDate(arch.dueDate) : "Senza data"}`,
          section: "🗄️ Archivio",
          target: "reminders-archive",
        });
      }
    });

    notesList.forEach((note) => {
      if (getNoteSearchableText(note).includes(query)) {
        results.push({
          title: note.title,
          meta: `${note.category} · ${getNoteSummarySnippet(note)}`,
          section: "📝 Note",
          target: "notes",
        });
      }
    });

    expenseHistory.forEach((exp) => {
      const expTags = normalizeExpenseTagsArray(exp.tags);
      const tagsMatch = expTags.some((t) => t.toLowerCase().includes(query));
      if (
        exp.description.toLowerCase().includes(query) ||
        (exp.store || "").toLowerCase().includes(query) ||
        (exp.category || "").toLowerCase().includes(query) ||
        tagsMatch
      ) {
        results.push({
          title: `${exp.description} (€ ${Number(exp.amount).toFixed(2)})`,
          meta: `${exp.category}${exp.store ? ` · ${exp.store}` : ""}${expTags.length ? ` · ${expTags.join(" ")}` : ""} · ${exp.date}`,
          section: "📊 Storico",
          target: "reports",
        });
      }
    });

    indexSearchResults.style.display = "flex";
    indexSearchResults.innerHTML = "";

    if (results.length === 0) {
      indexSearchResults.innerHTML = `<div class="section-hint">Nessun risultato trovato per "${escapeHtml(rawVal.trim())}".</div>`;
      return;
    }

    results.slice(0, 14).forEach((res) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "search-result-item";
      btn.innerHTML = `
        <div>
          <div class="search-result-title">${escapeHtml(res.title)}</div>
          <div class="search-result-meta">${escapeHtml(res.meta)}</div>
        </div>
        <span class="search-result-section">${escapeHtml(res.section)} →</span>
      `;
      btn.addEventListener("click", () => {
        if (res.target === "reminders-archive") {
          switchTab("reminders");
          switchRemindersViewMode("archive");
        } else {
          if (res.target === "reminders") switchRemindersViewMode("active");
          switchTab(res.target);
        }
      });
      indexSearchResults.appendChild(btn);
    });
  }, 180)
);

// Helper Widget Note Rapide nell'Indice Generale
const expandedIndexNoteIds = new Set();

function getLatestCreatedNote(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return [...list].sort((a, b) => {
    const aCreated = Number(a.createdAt || a.id || 0);
    const bCreated = Number(b.createdAt || b.id || 0);
    if (bCreated !== aCreated) return bCreated - aCreated;
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
  })[0];
}

function buildIndexNoteExpandedHtml(note) {
  if (!note) return "";
  const parts = [];

  if (note.content && note.content.trim()) {
    parts.push(`<div class="index-note-full-text">${escapeHtml(note.content)}</div>`);
  }

  if (Array.isArray(note.checklist) && note.checklist.length > 0) {
    parts.push(buildNoteChecklistViewHtml(note));
  }

  if (note.audioData) {
    parts.push(`<audio class="note-audio-player" controls src="${escapeHtml(note.audioData)}"></audio>`);
  }

  const mediaBtns = [];
  if (note.drawingData) {
    mediaBtns.push(`
      <button type="button" class="compact-action-btn" onclick="openMediaLightbox(${note.id}, 'drawing')">
        🎨 Vedi Disegno
      </button>
    `);
  }
  if (note.imageData) {
    mediaBtns.push(`
      <button type="button" class="compact-action-btn" onclick="openMediaLightbox(${note.id}, 'image')">
        🖼️ Vedi Immagine
      </button>
    `);
  }

  const updatedDateLabel = new Date(note.updatedAt || note.createdAt || note.id || Date.now()).toLocaleString("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return `
    <div class="index-note-expanded-body">
      ${parts.join("") || '<div class="section-hint">Nota multimediale o senza testo aggiuntivo.</div>'}
      <div class="index-note-expanded-footer">
        <span class="section-hint" style="margin-right: auto;">Aggiornata: ${escapeHtml(updatedDateLabel)}</span>
        ${mediaBtns.join("")}
        <button type="button" class="btn-outline-primary btn-sm-export" onclick="editNote(${note.id})">
          ✏️ Modifica completa
        </button>
      </div>
    </div>
  `;
}

window.toggleExpandIndexNote = function (noteId) {
  const key = String(noteId);
  if (expandedIndexNoteIds.has(key)) {
    expandedIndexNoteIds.delete(key);
  } else {
    expandedIndexNoteIds.add(key);
  }
  renderIndexOverview();
};

function deriveQuickNoteTitle(rawTitle, rawContent) {
  const cleanTitle = (rawTitle || "").trim();
  if (cleanTitle) return cleanTitle.slice(0, 80);
  const firstLine = (rawContent || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return "Nota rapida";
  return firstLine.length > 42 ? `${firstLine.slice(0, 42)}…` : firstLine;
}

if (indexQuickNoteForm && indexQuickNoteContent) {
  indexQuickNoteForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const content = indexQuickNoteContent.value.trim();
    if (!content) {
      showToast("Scrivi il testo della nota rapida prima di salvare.");
      indexQuickNoteContent.focus();
      return;
    }

    const title = deriveQuickNoteTitle(indexQuickNoteTitle ? indexQuickNoteTitle.value : "", content);
    const category = indexQuickNoteCategory ? indexQuickNoteCategory.value || "Generale" : "Generale";
    const pinned = indexQuickNotePin ? indexQuickNotePin.checked : false;
    const now = Date.now();
    const prevList = [...notesList];

    const savedNoteObj = {
      id: now + Math.floor(Math.random() * 1000),
      title,
      category,
      content,
      checklist: [],
      audioData: "",
      drawingData: "",
      imageData: "",
      pinned,
      createdAt: now,
      updatedAt: now,
    };

    notesList.unshift(savedNoteObj);
    if (!saveNotes("upsert", savedNoteObj)) {
      notesList = prevList;
      return;
    }

    indexQuickNoteForm.reset();
    if (indexQuickNoteCategory) indexQuickNoteCategory.value = category;
    expandedIndexNoteIds.add(String(savedNoteObj.id));
    renderNotes();
    showToast("Nota rapida salvata!");
  });

  indexQuickNoteContent.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if (typeof indexQuickNoteForm.requestSubmit === "function") {
        indexQuickNoteForm.requestSubmit();
      } else {
        indexQuickNoteForm.dispatchEvent(new Event("submit", { cancelable: true }));
      }
    }
  });
}

// ==============================================================================
// 10B. CONFIGURAZIONE BLOCCHI INDICE GENERALE (RIORDINO DRAG & DROP + VISIBILITÀ)
// ==============================================================================
const INDEX_LAYOUT_STORAGE_KEY = "index_layout_config_v1";
const INDEX_BLOCK_DEFS = [
  {
    id: "weather",
    domId: "index-weather-card",
    label: "🌦️ Meteo Attuale",
    hint: "Condizioni attuali e consigli per commissioni",
  },
  {
    id: "quickActions",
    domId: "index-quick-actions-card",
    label: "⚡ Azioni Rapide",
    hint: "Accesso veloce per aggiungere elementi",
  },
  {
    id: "reminders",
    domId: "index-reminders-card",
    label: "⏰ Scadenze",
    hint: "Prossime scadenze e promemoria attivi",
  },
  {
    id: "notes",
    domId: "index-notes-card",
    label: "📝 Note",
    hint: "Note fissate o recenti in evidenza",
  },
];
const INDEX_BLOCK_DEF_MAP = Object.fromEntries(INDEX_BLOCK_DEFS.map((b) => [b.id, b]));
const DEFAULT_INDEX_ORDER = INDEX_BLOCK_DEFS.map((b) => b.id);

function createDefaultIndexLayoutConfig() {
  const visible = {};
  DEFAULT_INDEX_ORDER.forEach((id) => {
    visible[id] = true;
  });
  return {
    order: [...DEFAULT_INDEX_ORDER],
    visible,
  };
}

function sanitizeIndexLayoutConfig(raw) {
  const fallback = createDefaultIndexLayoutConfig();
  if (!raw || typeof raw !== "object") return fallback;

  const order = [];
  const rawOrder = Array.isArray(raw.order) ? raw.order : [];
  rawOrder.forEach((id) => {
    if (INDEX_BLOCK_DEF_MAP[id] && !order.includes(id)) {
      order.push(id);
    }
  });
  DEFAULT_INDEX_ORDER.forEach((id) => {
    if (!order.includes(id)) order.push(id);
  });

  const visible = {};
  const rawVisible = raw.visible && typeof raw.visible === "object" ? raw.visible : {};
  DEFAULT_INDEX_ORDER.forEach((id) => {
    visible[id] = rawVisible[id] === undefined ? true : Boolean(rawVisible[id]);
  });

  return { order, visible };
}

let indexLayoutConfig = (() => {
  try {
    const saved = localStorage.getItem(INDEX_LAYOUT_STORAGE_KEY);
    return saved ? sanitizeIndexLayoutConfig(JSON.parse(saved)) : createDefaultIndexLayoutConfig();
  } catch {
    return createDefaultIndexLayoutConfig();
  }
})();

let draggedIndexBlockId = null;

function saveIndexLayoutConfig() {
  preferencesUpdatedAt = Date.now();
  persistAppKey(PREFS_UPDATED_AT_KEY, preferencesUpdatedAt, { syncCloud: false });
  persistAppKey(INDEX_LAYOUT_STORAGE_KEY, indexLayoutConfig, { syncCloud: true });
}

function applyIndexLayoutConfig() {
  const visibleIds = indexLayoutConfig.order.filter((id) => indexLayoutConfig.visible[id] !== false);

  if (indexBlocksContainer) {
    const bothTwoColVisible =
      indexLayoutConfig.visible.reminders !== false && indexLayoutConfig.visible.notes !== false;
    const remVisibleIdx = visibleIds.indexOf("reminders");
    const notesVisibleIdx = visibleIds.indexOf("notes");
    const pairAdjacent =
      bothTwoColVisible &&
      remVisibleIdx !== -1 &&
      notesVisibleIdx !== -1 &&
      Math.abs(remVisibleIdx - notesVisibleIdx) === 1;

    indexLayoutConfig.order.forEach((id) => {
      const def = INDEX_BLOCK_DEF_MAP[id];
      const blockEl = def ? document.getElementById(def.domId) : null;
      if (!blockEl) return;

      indexBlocksContainer.appendChild(blockEl);
      const isVisible = indexLayoutConfig.visible[id] !== false;
      blockEl.style.display = isVisible ? "" : "none";

      if (id === "reminders" || id === "notes") {
        blockEl.classList.toggle("is-half-col", pairAdjacent);
      }
    });
  }

  if (indexBlocksEmptyNotice) {
    indexBlocksEmptyNotice.style.display = visibleIds.length === 0 ? "block" : "none";
  }

  if (indexConfigSummary) {
    indexConfigSummary.textContent = `${visibleIds.length} su ${DEFAULT_INDEX_ORDER.length} blocchi visibili · Trascina o usa i toggle per personalizzare`;
  }
}

function reorderIndexBlockBeforeOrAfter(sourceId, targetId, insertAfter = false) {
  if (!sourceId || !targetId || sourceId === targetId) return false;
  if (!INDEX_BLOCK_DEF_MAP[sourceId] || !INDEX_BLOCK_DEF_MAP[targetId]) return false;

  const nextOrder = indexLayoutConfig.order.filter((id) => id !== sourceId);
  let targetIdx = nextOrder.indexOf(targetId);
  if (targetIdx === -1) return false;
  if (insertAfter) targetIdx += 1;
  nextOrder.splice(targetIdx, 0, sourceId);

  indexLayoutConfig.order = nextOrder;
  saveIndexLayoutConfig();
  applyIndexLayoutConfig();
  renderIndexConfigList();
  return true;
}

function moveIndexBlockStep(blockId, delta) {
  const currentIdx = indexLayoutConfig.order.indexOf(blockId);
  const nextIdx = currentIdx + delta;
  if (currentIdx === -1 || nextIdx < 0 || nextIdx >= indexLayoutConfig.order.length) return;

  const nextOrder = [...indexLayoutConfig.order];
  const [moved] = nextOrder.splice(currentIdx, 1);
  nextOrder.splice(nextIdx, 0, moved);
  indexLayoutConfig.order = nextOrder;
  saveIndexLayoutConfig();
  applyIndexLayoutConfig();
  renderIndexConfigList();
}

function clearIndexDragHighlights() {
  if (!indexConfigList) return;
  indexConfigList.querySelectorAll(".index-config-item").forEach((el) => {
    el.classList.remove("is-dragging", "is-drag-over-before", "is-drag-over-after");
  });
}

function renderIndexConfigList() {
  if (!indexConfigList) return;
  indexConfigList.innerHTML = "";

  indexLayoutConfig.order.forEach((blockId, idx) => {
    const def = INDEX_BLOCK_DEF_MAP[blockId];
    if (!def) return;

    const isVisible = indexLayoutConfig.visible[blockId] !== false;
    const li = document.createElement("li");
    li.className = `index-config-item${isVisible ? "" : " is-hidden-block"}`;
    li.draggable = true;
    li.dataset.blockId = blockId;

    const left = document.createElement("div");
    left.className = "index-config-item-left";

    const handle = document.createElement("span");
    handle.className = "index-config-drag-handle";
    handle.textContent = "⋮⋮";
    handle.title = "Trascina per riordinare";
    handle.setAttribute("aria-hidden", "true");

    const info = document.createElement("div");
    info.className = "index-config-info";
    info.innerHTML = `
      <div class="index-config-title">${escapeHtml(def.label)}</div>
      <div class="index-config-hint">${escapeHtml(def.hint)}</div>
    `;

    left.appendChild(handle);
    left.appendChild(info);

    const controls = document.createElement("div");
    controls.className = "index-config-controls";

    const arrows = document.createElement("div");
    arrows.className = "index-config-arrows";

    const btnUp = document.createElement("button");
    btnUp.type = "button";
    btnUp.className = "btn-index-move";
    btnUp.textContent = "↑";
    btnUp.title = `Sposta ${def.label} in su`;
    btnUp.setAttribute("aria-label", `Sposta ${def.label} in su`);
    btnUp.disabled = idx === 0;
    btnUp.addEventListener("click", () => moveIndexBlockStep(blockId, -1));

    const btnDown = document.createElement("button");
    btnDown.type = "button";
    btnDown.className = "btn-index-move";
    btnDown.textContent = "↓";
    btnDown.title = `Sposta ${def.label} in giù`;
    btnDown.setAttribute("aria-label", `Sposta ${def.label} in giù`);
    btnDown.disabled = idx === indexLayoutConfig.order.length - 1;
    btnDown.addEventListener("click", () => moveIndexBlockStep(blockId, 1));

    arrows.appendChild(btnUp);
    arrows.appendChild(btnDown);

    const switchLabel = document.createElement("label");
    switchLabel.className = "index-switch";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "index-switch-input";
    checkbox.checked = isVisible;
    checkbox.setAttribute("aria-label", `Mostra o nascondi ${def.label}`);

    const track = document.createElement("span");
    track.className = "index-switch-track";
    track.setAttribute("aria-hidden", "true");

    const stateText = document.createElement("span");
    stateText.className = "index-switch-text";
    stateText.textContent = isVisible ? "Visibile" : "Nascosto";

    checkbox.addEventListener("change", () => {
      indexLayoutConfig.visible[blockId] = checkbox.checked;
      saveIndexLayoutConfig();
      applyIndexLayoutConfig();
      li.classList.toggle("is-hidden-block", !checkbox.checked);
      stateText.textContent = checkbox.checked ? "Visibile" : "Nascosto";
    });

    switchLabel.appendChild(checkbox);
    switchLabel.appendChild(track);
    switchLabel.appendChild(stateText);

    controls.appendChild(arrows);
    controls.appendChild(switchLabel);

    li.appendChild(left);
    li.appendChild(controls);

    // HTML5 Drag & Drop (Desktop)
    li.addEventListener("dragstart", (e) => {
      draggedIndexBlockId = blockId;
      li.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", blockId);
      }
    });

    li.addEventListener("dragover", (e) => {
      if (!draggedIndexBlockId || draggedIndexBlockId === blockId) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";

      const rect = li.getBoundingClientRect();
      const isAfter = e.clientY > rect.top + rect.height / 2;
      li.classList.toggle("is-drag-over-before", !isAfter);
      li.classList.toggle("is-drag-over-after", isAfter);
    });

    li.addEventListener("dragleave", () => {
      li.classList.remove("is-drag-over-before", "is-drag-over-after");
    });

    li.addEventListener("drop", (e) => {
      e.preventDefault();
      const sourceId =
        draggedIndexBlockId || (e.dataTransfer ? e.dataTransfer.getData("text/plain") : "");
      const rect = li.getBoundingClientRect();
      const isAfter = e.clientY > rect.top + rect.height / 2;
      clearIndexDragHighlights();
      draggedIndexBlockId = null;
      reorderIndexBlockBeforeOrAfter(sourceId, blockId, isAfter);
    });

    li.addEventListener("dragend", () => {
      draggedIndexBlockId = null;
      clearIndexDragHighlights();
    });

    // Touch Drag & Drop su maniglia (Smartphone / Tablet)
    let activeTouchTarget = null;
    let activeTouchAfter = false;

    handle.addEventListener(
      "touchstart",
      () => {
        draggedIndexBlockId = blockId;
        activeTouchTarget = null;
        li.classList.add("is-dragging");
      },
      { passive: true }
    );

    handle.addEventListener(
      "touchmove",
      (e) => {
        if (!draggedIndexBlockId) return;
        e.preventDefault();
        const touch = e.touches && e.touches[0];
        if (!touch) return;

        const hovered = document.elementFromPoint(touch.clientX, touch.clientY);
        const hoveredItem = hovered ? hovered.closest(".index-config-item") : null;

        indexConfigList.querySelectorAll(".index-config-item").forEach((el) => {
          el.classList.remove("is-drag-over-before", "is-drag-over-after");
        });

        if (hoveredItem && hoveredItem.dataset.blockId && hoveredItem.dataset.blockId !== blockId) {
          const rect = hoveredItem.getBoundingClientRect();
          const isAfter = touch.clientY > rect.top + rect.height / 2;
          hoveredItem.classList.toggle("is-drag-over-before", !isAfter);
          hoveredItem.classList.toggle("is-drag-over-after", isAfter);
          activeTouchTarget = hoveredItem.dataset.blockId;
          activeTouchAfter = isAfter;
        } else {
          activeTouchTarget = null;
        }
      },
      { passive: false }
    );

    const finishTouchDrag = () => {
      const targetId = activeTouchTarget;
      const isAfter = activeTouchAfter;
      const sourceId = draggedIndexBlockId;
      draggedIndexBlockId = null;
      activeTouchTarget = null;
      clearIndexDragHighlights();
      if (sourceId && targetId && sourceId !== targetId) {
        reorderIndexBlockBeforeOrAfter(sourceId, targetId, isAfter);
      }
    };

    handle.addEventListener("touchend", finishTouchDrag);
    handle.addEventListener("touchcancel", finishTouchDrag);

    indexConfigList.appendChild(li);
  });
}

function setIndexConfigPanelOpen(open) {
  if (!indexConfigBody) return;
  indexConfigBody.style.display = open ? "flex" : "none";
  if (btnToggleIndexConfig) {
    btnToggleIndexConfig.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if (btnIndexConfigExpand) {
    btnIndexConfigExpand.setAttribute("aria-expanded", open ? "true" : "false");
    btnIndexConfigExpand.textContent = open ? "Chiudi ▴" : "Configura ▾";
  }
}

if (btnIndexConfigExpand) {
  btnIndexConfigExpand.addEventListener("click", () => {
    const currentlyOpen = indexConfigBody && indexConfigBody.style.display !== "none";
    setIndexConfigPanelOpen(!currentlyOpen);
  });
}

if (btnToggleIndexConfig) {
  btnToggleIndexConfig.addEventListener("click", () => {
    const currentlyOpen = indexConfigBody && indexConfigBody.style.display !== "none";
    const nextOpen = !currentlyOpen;
    setIndexConfigPanelOpen(nextOpen);
    if (nextOpen && indexConfigSection && typeof indexConfigSection.scrollIntoView === "function") {
      indexConfigSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
}

function resetIndexLayoutToDefault() {
  indexLayoutConfig = createDefaultIndexLayoutConfig();
  saveIndexLayoutConfig();
  applyIndexLayoutConfig();
  renderIndexConfigList();
  showToast("Ordine e visibilità dei blocchi ripristinati.");
}

if (btnIndexConfigReset) {
  btnIndexConfigReset.addEventListener("click", resetIndexLayoutToDefault);
}

if (btnIndexShowAllBlocks) {
  btnIndexShowAllBlocks.addEventListener("click", () => {
    DEFAULT_INDEX_ORDER.forEach((id) => {
      indexLayoutConfig.visible[id] = true;
    });
    saveIndexLayoutConfig();
    applyIndexLayoutConfig();
    renderIndexConfigList();
    showToast("Tutti i blocchi dell'indice sono ora visibili.");
  });
}

// ==============================================================================
// 11. SCHEDA 5: STORICO E REPORT MENSILE / ANNUALE
// ==============================================================================
btnModeMonthly.addEventListener("click", function () {
  reportMode = "monthly";
  btnModeMonthly.classList.add("active");
  btnModeYearly.classList.remove("active");
  sectionSelectMonth.style.display = "block";
  sectionSelectYear.style.display = "none";
  yearlyBreakdownSection.style.display = "none";
  if (reportsPieSectionEl) reportsPieSectionEl.style.display = "block";
  renderReports();
});

btnModeYearly.addEventListener("click", function () {
  reportMode = "yearly";
  btnModeYearly.classList.add("active");
  btnModeMonthly.classList.remove("active");
  sectionSelectMonth.style.display = "none";
  sectionSelectYear.style.display = "block";
  yearlyBreakdownSection.style.display = "block";
  if (reportsPieSectionEl) reportsPieSectionEl.style.display = "none";
  renderReports();
});

reportMonthSelect.addEventListener("change", function () {
  selectedReportMonth = this.value;
  renderReportsData();
});

reportYearSelect.addEventListener("change", function () {
  selectedReportYear = this.value;
  renderReportsData();
});

function populateReportSelectors() {
  const monthsMap = new Map();
  const yearsSet = new Set();

  const now = new Date();
  const currentYearStr = String(now.getFullYear());
  const currentMonthPadded = String(now.getMonth() + 1).padStart(2, "0");
  const currentMonthKey = `${currentYearStr}-${currentMonthPadded}`;
  monthsMap.set(currentMonthKey, `${MONTH_NAMES[now.getMonth()]} ${currentYearStr}`);
  yearsSet.add(currentYearStr);

  expenseHistory.forEach((exp) => {
    const info = getExpenseDateInfo(exp);
    monthsMap.set(info.monthKey, `${info.monthName} ${info.year}`);
    yearsSet.add(info.year);
  });

  const sortedMonthKeys = Array.from(monthsMap.keys()).sort().reverse();
  reportMonthSelect.innerHTML = "";
  sortedMonthKeys.forEach((key) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = monthsMap.get(key);
    reportMonthSelect.appendChild(opt);
  });

  if (!selectedReportMonth || !monthsMap.has(selectedReportMonth)) {
    selectedReportMonth = sortedMonthKeys[0] || currentMonthKey;
  }
  reportMonthSelect.value = selectedReportMonth;

  const sortedYears = Array.from(yearsSet).sort().reverse();
  reportYearSelect.innerHTML = "";
  sortedYears.forEach((yr) => {
    const opt = document.createElement("option");
    opt.value = yr;
    opt.textContent = `Anno ${yr}`;
    reportYearSelect.appendChild(opt);
  });

  if (!selectedReportYear || !yearsSet.has(selectedReportYear)) {
    selectedReportYear = sortedYears[0] || currentYearStr;
  }
  reportYearSelect.value = selectedReportYear;
}

function renderReports() {
  populateReportSelectors();
  renderReportsData();
}

const reportsChartTitleEl = document.getElementById("reports-chart-title");
const reportsChartSubtitleEl = document.getElementById("reports-chart-subtitle");
const reportsPieSectionEl = document.getElementById("reports-pie-section");
const reportsPieTitleEl = document.getElementById("reports-pie-title");

window.setReportTagFilter = function (tag) {
  if (!tag || tag === "ALL") {
    reportTagFilter = "ALL";
  } else {
    const norm = normalizeExpenseTag(tag);
    reportTagFilter = reportTagFilter === norm ? "ALL" : norm;
  }
  renderReportsData();
};

if (reportFilterTagSelect) {
  reportFilterTagSelect.addEventListener("change", function () {
    reportTagFilter = this.value || "ALL";
    renderReportsData();
  });
}

if (btnClearReportTagFilter) {
  btnClearReportTagFilter.addEventListener("click", () => {
    reportTagFilter = "ALL";
    renderReportsData();
  });
}

function renderReportTagFilterControls(periodExpenses) {
  const tagCounts = new Map();
  periodExpenses.forEach((exp) => {
    normalizeExpenseTagsArray(exp.tags).forEach((t) => {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    });
  });

  const allAvailableTags = Array.from(
    new Set([...DEFAULT_EXPENSE_TAGS, ...savedExpenseTags, ...tagCounts.keys()])
  );

  if (reportTagFilter !== "ALL" && !allAvailableTags.includes(reportTagFilter)) {
    allAvailableTags.push(reportTagFilter);
  }

  if (reportFilterTagSelect) {
    reportFilterTagSelect.innerHTML = `<option value="ALL">Tutti i tag (${periodExpenses.length})</option>`;
    allAvailableTags.forEach((tag) => {
      const count = tagCounts.get(tag) || 0;
      const opt = document.createElement("option");
      opt.value = tag;
      opt.textContent = `${tag} (${count})`;
      reportFilterTagSelect.appendChild(opt);
    });
    reportFilterTagSelect.value = reportTagFilter;
  }

  if (btnClearReportTagFilter) {
    btnClearReportTagFilter.style.display = reportTagFilter !== "ALL" ? "inline-block" : "none";
  }

  if (reportTagChipsEl) {
    reportTagChipsEl.innerHTML = "";
    const allChip = document.createElement("button");
    allChip.type = "button";
    allChip.className = `expense-tag-suggestion ${reportTagFilter === "ALL" ? "is-selected" : ""}`;
    allChip.textContent = `Tutti (${periodExpenses.length})`;
    allChip.addEventListener("click", () => window.setReportTagFilter("ALL"));
    reportTagChipsEl.appendChild(allChip);

    allAvailableTags.forEach((tag) => {
      const count = tagCounts.get(tag) || 0;
      if (count === 0 && !DEFAULT_EXPENSE_TAGS.includes(tag) && reportTagFilter !== tag) {
        return;
      }
      const chipBtn = document.createElement("button");
      chipBtn.type = "button";
      chipBtn.className = `expense-tag-suggestion ${reportTagFilter === tag ? "is-selected" : ""}`;
      chipBtn.textContent = count > 0 ? `${tag} (${count})` : tag;
      chipBtn.addEventListener("click", () => window.setReportTagFilter(tag));
      reportTagChipsEl.appendChild(chipBtn);
    });
  }
}

function renderReportsData() {
  reportExpenseList.innerHTML = "";
  const baseCategories = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];

  if (reportMode === "monthly") {
    if (reportsPieSectionEl) reportsPieSectionEl.style.display = "block";

    const periodExpenses = expenseHistory.filter((exp) => {
      const info = getExpenseDateInfo(exp);
      return info.monthKey === selectedReportMonth;
    });

    renderReportTagFilterControls(periodExpenses);

    const filtered =
      reportTagFilter === "ALL"
        ? periodExpenses
        : periodExpenses.filter((exp) =>
            normalizeExpenseTagsArray(exp.tags).includes(reportTagFilter)
          );

    const monthLabel = reportMonthSelect.options[reportMonthSelect.selectedIndex]?.text || "Selezionato";
    const tagSuffix = reportTagFilter !== "ALL" ? ` · ${reportTagFilter}` : "";
    reportSummaryLabel.textContent = `Totale Mese${tagSuffix}`;
    reportListTitle.textContent = `Spese di ${monthLabel}${tagSuffix}`;

    const total = filtered.reduce((acc, curr) => acc + Number(curr.amount || 0), 0);
    reportTotalAmount.textContent = `€ ${total.toFixed(2)}`;
    reportTotalCount.textContent = filtered.length;

    // Aggrega spese mensili per categoria per i grafici
    const catTotals = new Map();
    baseCategories.forEach((c) => catTotals.set(c, { category: c, amount: 0, count: 0 }));
    filtered.forEach((exp) => {
      const cat = exp.category || "Altro";
      const prev = catTotals.get(cat) || { category: cat, amount: 0, count: 0 };
      prev.amount = Number((prev.amount + Number(exp.amount || 0)).toFixed(2));
      prev.count += 1;
      catTotals.set(cat, prev);
    });
    const monthlyChartData = Array.from(catTotals.values());

    if (reportsChartTitleEl) reportsChartTitleEl.textContent = `Spese per Categoria — ${monthLabel}${tagSuffix}`;
    if (reportsChartSubtitleEl) reportsChartSubtitleEl.textContent = "Ripartizione delle spese mensili per categoria";
    if (reportsPieTitleEl) reportsPieTitleEl.textContent = `Peso Percentuale Categorie — ${monthLabel}${tagSuffix}`;

    requestAnimationFrame(() => {
      if (typeof window.renderReportsChart === "function") {
        window.renderReportsChart({
          mode: "monthly",
          monthlyData: monthlyChartData,
        });
      }
      if (typeof window.renderReportsPieChart === "function") {
        window.renderReportsPieChart({
          monthlyData: monthlyChartData,
        });
      }
    });

    if (filtered.length === 0) {
      reportEmptyState.style.display = "block";
      const emptyP = reportEmptyState.querySelector("p");
      if (emptyP) {
        emptyP.textContent =
          reportTagFilter !== "ALL"
            ? `Nessuna spesa trovata con il tag ${reportTagFilter} in questo mese.`
            : "Nessuna spesa trovata per questo periodo.";
      }
    } else {
      reportEmptyState.style.display = "none";
      filtered.forEach((exp) => renderReportItem(exp));
    }
  } else {
    if (reportsPieSectionEl) reportsPieSectionEl.style.display = "none";

    const periodExpenses = expenseHistory.filter((exp) => {
      const info = getExpenseDateInfo(exp);
      return info.year === selectedReportYear;
    });

    renderReportTagFilterControls(periodExpenses);

    const filtered =
      reportTagFilter === "ALL"
        ? periodExpenses
        : periodExpenses.filter((exp) =>
            normalizeExpenseTagsArray(exp.tags).includes(reportTagFilter)
          );

    const tagSuffix = reportTagFilter !== "ALL" ? ` · ${reportTagFilter}` : "";
    reportSummaryLabel.textContent = `Totale Anno ${selectedReportYear}${tagSuffix}`;
    reportListTitle.textContent = `Tutte le spese dell'Anno ${selectedReportYear}${tagSuffix}`;

    const total = filtered.reduce((acc, curr) => acc + Number(curr.amount || 0), 0);
    reportTotalAmount.textContent = `€ ${total.toFixed(2)}`;
    reportTotalCount.textContent = filtered.length;

    const usedCategoriesSet = new Set(baseCategories);
    filtered.forEach((exp) => usedCategoriesSet.add(exp.category || "Altro"));
    const allCategories = Array.from(usedCategoriesSet);

    yearlyMonthsGrid.innerHTML = "";
    const yearlyChartData = MONTH_NAMES.map((mName, mIdx) => {
      const monthExp = filtered.filter((exp) => getExpenseDateInfo(exp).monthIndex === mIdx);
      const mTotal = monthExp.reduce((a, c) => a + Number(c.amount || 0), 0);

      const card = document.createElement("div");
      card.className = `month-summary-card ${mTotal > 0 ? "has-expenses" : ""}`;
      card.innerHTML = `
        <span class="m-name">${mName}</span>
        <span class="m-amount">€ ${mTotal.toFixed(2)}</span>
      `;
      yearlyMonthsGrid.appendChild(card);

      const row = {
        month: mName.slice(0, 3),
        total: Number(mTotal.toFixed(2)),
      };
      allCategories.forEach((cat) => {
        row[cat] = 0;
      });
      monthExp.forEach((exp) => {
        const cat = exp.category || "Altro";
        row[cat] = Number((row[cat] + Number(exp.amount || 0)).toFixed(2));
      });
      return row;
    });

    if (reportsChartTitleEl) reportsChartTitleEl.textContent = `Spese Mensili per Categoria — Anno ${selectedReportYear}${tagSuffix}`;
    if (reportsChartSubtitleEl) reportsChartSubtitleEl.textContent = "Confronto mese per mese suddiviso per categoria";
    if (typeof window.renderReportsChart === "function") {
      requestAnimationFrame(() => {
        window.renderReportsChart({
          mode: "yearly",
          yearlyData: yearlyChartData,
          categories: allCategories,
        });
      });
    }

    if (filtered.length === 0) {
      reportEmptyState.style.display = "block";
      const emptyP = reportEmptyState.querySelector("p");
      if (emptyP) {
        emptyP.textContent =
          reportTagFilter !== "ALL"
            ? `Nessuna spesa trovata con il tag ${reportTagFilter} nell'anno ${selectedReportYear}.`
            : "Nessuna spesa trovata per questo periodo.";
      }
    } else {
      reportEmptyState.style.display = "none";
      filtered.forEach((exp) => renderReportItem(exp));
    }
  }

  renderTrendAdvisor();
}

function renderReportItem(expense) {
  const li = document.createElement("li");
  li.className = "expense-item";

  const qtyBadge = expense.quantity && expense.quantity > 1
    ? `<span class="badge-qty">Qtà: ${expense.quantity}</span>`
    : "";

  const storeBadge = expense.store
    ? `<span class="badge-store">🏬 ${escapeHtml(expense.store)}</span>`
    : "";

  const tagsHtml = normalizeExpenseTagsArray(expense.tags)
    .map((tag) => {
      const activeCls = reportTagFilter === tag ? "is-active" : "";
      return `<button type="button" class="badge-hashtag badge-hashtag-btn ${activeCls}" onclick="setReportTagFilter('${escapeHtml(tag)}')" title="Filtra storico per ${escapeHtml(tag)}">${escapeHtml(tag)}</button>`;
    })
    .join("");

  const currencyBadge =
    expense.originalCurrency &&
    expense.originalCurrency !== "EUR" &&
    Number(expense.originalAmount) > 0
      ? `<span class="badge-currency" title="Importo originale convertito in Euro">💱 ${Number(expense.originalAmount).toFixed(2)} ${escapeHtml(expense.originalCurrency)}</span>`
      : "";

  li.innerHTML = `
    <div class="expense-info">
      <span class="expense-desc">${escapeHtml(expense.description)}</span>
      <div class="expense-meta">
        <span class="badge-tag">${escapeHtml(expense.category)}</span>
        ${storeBadge}
        ${qtyBadge}
        ${currencyBadge}
        ${tagsHtml}
        <span>📅 ${escapeHtml(expense.date)}</span>
      </div>
    </div>
    <div class="expense-right">
      <span class="expense-amount">€ ${Number(expense.amount).toFixed(2)}</span>
      <button type="button" class="btn-delete" title="Elimina dallo storico" onclick="deleteHistoryExpense(${expense.id})">✕</button>
    </div>
  `;

  reportExpenseList.appendChild(li);
}

// ==============================================================================
// 11B. CALCOLATORE RISPARMI & PROIEZIONE MENSILE (SCHEDA 6)
// ==============================================================================
function getSavingsCalculationMetrics() {
  const now = new Date();
  const currYearStr = String(now.getFullYear());
  const currMonthKey = `${currYearStr}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const monthLabel = `${MONTH_NAMES[now.getMonth()]} ${currYearStr}`;
  const currentMonthExpenses = expenseHistory.filter(
    (exp) => getExpenseDateInfo(exp).monthKey === currMonthKey
  );
  const currentMonthSpent = currentMonthExpenses.reduce(
    (acc, c) => acc + Number(c.amount || 0),
    0
  );

  const daysElapsed = Math.max(1, now.getDate());
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const projectedMonthEndSpend = (currentMonthSpent / daysElapsed) * daysInMonth;

  const baseSpend = savingsPlan.basis === "pace" ? projectedMonthEndSpend : currentMonthSpent;
  const simulatedCut = Math.max(0, Number(savingsPlan.simulatedCut) || 0);
  const effectiveSpend = Math.max(0, baseSpend - simulatedCut);

  const monthlyIncome = Math.max(0, Number(savingsPlan.monthlyIncome) || 0);
  const targetAmount = Math.max(0, Number(savingsPlan.targetAmount) || 0);
  const currentSaved = Math.max(0, Number(savingsPlan.currentSaved) || 0);
  const hasIncome = monthlyIncome > 0;
  const monthlyMargin = hasIncome ? monthlyIncome - effectiveSpend : 0;
  const remaining = Math.max(0, targetAmount - currentSaved);
  const progressPct =
    targetAmount > 0 ? Math.min(100, Math.round((currentSaved / targetAmount) * 100)) : 0;
  const monthsNeeded =
    hasIncome && remaining > 0 && monthlyMargin > 0
      ? Math.ceil(remaining / monthlyMargin)
      : null;

  return {
    now,
    monthLabel,
    expenseCount: currentMonthExpenses.length,
    currentMonthSpent,
    projectedMonthEndSpend,
    baseSpend,
    simulatedCut,
    effectiveSpend,
    monthlyIncome,
    targetAmount,
    currentSaved,
    hasIncome,
    monthlyMargin,
    remaining,
    progressPct,
    monthsNeeded,
  };
}

function populateSavingsFormFromState() {
  if (savingsGoalNameInput) {
    savingsGoalNameInput.value = savingsPlan.goalName || "";
  }
  if (savingsTargetAmountInput) {
    savingsTargetAmountInput.value =
      savingsPlan.targetAmount > 0 ? String(savingsPlan.targetAmount) : "";
  }
  if (savingsCurrentSavedInput) {
    savingsCurrentSavedInput.value =
      savingsPlan.currentSaved > 0 ? String(savingsPlan.currentSaved) : "";
  }
  if (savingsMonthlyIncomeInput) {
    savingsMonthlyIncomeInput.value =
      savingsPlan.monthlyIncome > 0 ? String(savingsPlan.monthlyIncome) : "";
  }
  if (savingsExpenseCutInput) {
    savingsExpenseCutInput.value =
      savingsPlan.simulatedCut > 0 ? String(savingsPlan.simulatedCut) : "";
  }
  if (btnSavingsBasisActual && btnSavingsBasisPace) {
    btnSavingsBasisActual.classList.toggle("active", savingsPlan.basis !== "pace");
    btnSavingsBasisPace.classList.toggle("active", savingsPlan.basis === "pace");
  }
}

function syncSavingsPlanFromInputs() {
  savingsPlan = {
    goalName: savingsGoalNameInput ? savingsGoalNameInput.value.trim() : "",
    targetAmount: Math.max(0, Number(savingsTargetAmountInput?.value) || 0),
    currentSaved: Math.max(0, Number(savingsCurrentSavedInput?.value) || 0),
    monthlyIncome: Math.max(0, Number(savingsMonthlyIncomeInput?.value) || 0),
    simulatedCut: Math.max(0, Number(savingsExpenseCutInput?.value) || 0),
    basis: savingsPlan.basis === "pace" ? "pace" : "actual",
  };
  saveSavingsPlan();
  renderSavingsCalculator();
  renderIndexOverview();
}

function renderSavingsCalculator() {
  if (!tabSavingsView) return;

  const metrics = getSavingsCalculationMetrics();
  const {
    now,
    monthLabel,
    expenseCount,
    currentMonthSpent,
    projectedMonthEndSpend,
    simulatedCut,
    effectiveSpend,
    monthlyIncome,
    targetAmount,
    currentSaved,
    hasIncome,
    monthlyMargin,
    remaining,
    progressPct,
    monthsNeeded,
  } = metrics;

  if (btnSavingsBasisActual && btnSavingsBasisPace) {
    btnSavingsBasisActual.classList.toggle("active", savingsPlan.basis !== "pace");
    btnSavingsBasisPace.classList.toggle("active", savingsPlan.basis === "pace");
  }

  if (savingsCurrentMonthSpend) {
    savingsCurrentMonthSpend.textContent = `€ ${currentMonthSpent.toFixed(2)}`;
  }
  if (savingsMonthPaceNote) {
    const expWord = expenseCount === 1 ? "spesa" : "spese";
    savingsMonthPaceNote.textContent = `Stima fine mese: € ${projectedMonthEndSpend.toFixed(2)} (${expenseCount} ${expWord})`;
  }

  if (savingsMonthlyMargin && savingsMarginNote) {
    if (!hasIncome) {
      savingsMonthlyMargin.textContent = "€ 0.00";
      savingsMonthlyMargin.style.color = "";
      savingsMarginNote.textContent = "Imposta budget/entrate sotto";
    } else {
      savingsMonthlyMargin.textContent = `${monthlyMargin < 0 ? "-" : ""}€ ${Math.abs(monthlyMargin).toFixed(2)}`;
      savingsMonthlyMargin.style.color =
        monthlyMargin > 0 ? "#059669" : monthlyMargin < 0 ? "#dc2626" : "#d97706";
      savingsMarginNote.textContent = `Base: ${savingsPlan.basis === "pace" ? "ritmo fine mese" : "spese attuali"} (€ ${effectiveSpend.toFixed(2)})`;
    }
  }

  if (savingsGoalHeading) {
    savingsGoalHeading.textContent = savingsPlan.goalName
      ? `Avanzamento: ${savingsPlan.goalName}`
      : "Avanzamento & Proiezione";
  }

  if (savingsProjectionSubtitle) {
    const basisDesc =
      savingsPlan.basis === "pace"
        ? `ritmo stimato fine mese (${monthLabel})`
        : `spese attuali di ${monthLabel}`;
    savingsProjectionSubtitle.textContent = `Proiezione basata su ${basisDesc}${simulatedCut > 0 ? ` (−€ ${simulatedCut.toFixed(2)} riduzione)` : ""}`;
  }

  if (savingsProgressPct) {
    savingsProgressPct.textContent = `${progressPct}%`;
  }
  if (savingsProgressFill) {
    savingsProgressFill.style.width = `${progressPct}%`;
  }
  if (savingsProgressDetail) {
    if (targetAmount <= 0) {
      savingsProgressDetail.textContent =
        "Inserisci l'obiettivo e le entrate mensili per calcolare il percorso.";
    } else {
      savingsProgressDetail.textContent = `Risparmiati € ${currentSaved.toFixed(2)} su € ${targetAmount.toFixed(2)} · Mancano € ${remaining.toFixed(2)}`;
    }
  }

  if (!savingsForecastBanner || !savingsProjectionList || !savingsEmptyState) return;

  savingsProjectionList.innerHTML = "";
  savingsForecastBanner.className = "savings-forecast-box";

  if (targetAmount <= 0) {
    savingsForecastBanner.style.display = "none";
    savingsEmptyState.style.display = "block";
    return;
  }

  if (remaining <= 0) {
    savingsEmptyState.style.display = "none";
    savingsForecastBanner.style.display = "block";
    savingsForecastBanner.classList.add("is-success");
    savingsForecastBanner.innerHTML = `🎉 <strong>Obiettivo già raggiunto!</strong> Hai accumulato € ${currentSaved.toFixed(2)} rispetto al traguardo di € ${targetAmount.toFixed(2)}.`;
    return;
  }

  if (!hasIncome) {
    savingsEmptyState.style.display = "block";
    savingsForecastBanner.style.display = "block";
    savingsForecastBanner.innerHTML = `ℹ️ Inserisci le <strong>entrate / budget mensile</strong> nel modulo sopra per calcolare il risparmio mensile stimato e la data prevista di raggiungimento.`;
    return;
  }

  if (monthlyMargin <= 0) {
    savingsEmptyState.style.display = "none";
    savingsForecastBanner.style.display = "block";
    savingsForecastBanner.classList.add("is-warning");
    const minCut = effectiveSpend - monthlyIncome + 1;
    savingsForecastBanner.innerHTML = `⚠️ Con spese effettive di <strong>€ ${effectiveSpend.toFixed(2)}</strong> ed entrate di <strong>€ ${monthlyIncome.toFixed(2)}</strong>, il margine mensile è <strong>${monthlyMargin < 0 ? "-" : ""}€ ${Math.abs(monthlyMargin).toFixed(2)}</strong>. Riduci le spese di almeno <strong>€ ${minCut.toFixed(2)}/mese</strong> per iniziare a risparmiare.`;
    return;
  }

  savingsEmptyState.style.display = "none";
  savingsForecastBanner.style.display = "block";
  savingsForecastBanner.classList.add("is-success");

  const targetDate = new Date(now.getFullYear(), now.getMonth() + monthsNeeded, 1);
  const targetMonthLabel = `${MONTH_NAMES[targetDate.getMonth()]} ${targetDate.getFullYear()}`;
  const monthWord = monthsNeeded === 1 ? "mese" : "mesi";
  savingsForecastBanner.innerHTML = `🚀 Risparmiando <strong>€ ${monthlyMargin.toFixed(2)}/mese</strong>, raggiungerai <strong>€ ${targetAmount.toFixed(2)}</strong> in <strong>${monthsNeeded} ${monthWord}</strong> (stima: <strong>${escapeHtml(targetMonthLabel)}</strong>).`;

  const maxPreviewMonths = Math.min(monthsNeeded, 12);
  for (let m = 1; m <= maxPreviewMonths; m += 1) {
    const stepDate = new Date(now.getFullYear(), now.getMonth() + m, 1);
    const stepLabel = `${MONTH_NAMES[stepDate.getMonth()].slice(0, 3)} ${stepDate.getFullYear()}`;
    const accumulated = Math.min(targetAmount, currentSaved + monthlyMargin * m);
    const pct = Math.min(100, Math.round((accumulated / targetAmount) * 100));

    const li = document.createElement("li");
    li.className = "savings-timeline-row";
    li.innerHTML = `
      <span class="savings-timeline-month">${escapeHtml(stepLabel)}</span>
      <div class="savings-timeline-bar-wrap" aria-hidden="true">
        <div class="savings-timeline-bar" style="width: ${pct}%;"></div>
      </div>
      <span class="savings-timeline-amount">€ ${accumulated.toFixed(2)} (${pct}%)</span>
    `;
    savingsProjectionList.appendChild(li);
  }

  if (monthsNeeded > 12) {
    const finalLi = document.createElement("li");
    finalLi.className = "savings-timeline-row";
    finalLi.innerHTML = `
      <span class="savings-timeline-month">🏁 ${escapeHtml(targetMonthLabel)}</span>
      <div class="savings-timeline-bar-wrap" aria-hidden="true">
        <div class="savings-timeline-bar" style="width: 100%;"></div>
      </div>
      <span class="savings-timeline-amount">€ ${targetAmount.toFixed(2)} (100%)</span>
    `;
    savingsProjectionList.appendChild(finalLi);
  }

  renderSavingsAdvisorBridge();
}

// ==============================================================================
// 11C. ANALISI TREND CATEGORIE & SUGGERIMENTI PERSONALIZZATI DI RISPARMIO
// ==============================================================================
let selectedTrendCategoryFilter = "ALL";

const CATEGORY_SAVING_PLAYBOOK = {
  Alimentari: {
    icon: "🛒",
    actionTip:
      "Pianifica il menu settimanale, usa la Lista della Spesa prima di uscire per evitare acquisti d'impulso e confronta il prezzo al kg sui prodotti ricorrenti.",
  },
  Svago: {
    icon: "🍿",
    actionTip:
      "Fissa un budget settimanale dedicato al tempo libero, controlla eventuali abbonamenti poco usati e raggruppa le uscite extra.",
  },
  Trasporti: {
    icon: "🚗",
    actionTip:
      "Accorpa gli spostamenti nella stessa zona, confronta i prezzi del carburante e valuta abbonamenti o alternative per i tragitti abituali.",
  },
  Casa: {
    icon: "🏠",
    actionTip:
      "Verifica consumi e fasce orarie delle utenze, programma la manutenzione preventiva ed evita ordini separati per prodotti domestici ricorrenti.",
  },
  Altro: {
    icon: "✨",
    actionTip:
      "Etichetta le spese con tag specifici (#lavoro, #emergenza) e applica la regola delle 24 ore prima degli acquisti non essenziali.",
  },
};

function getCategoryActionAdvice(category) {
  return (
    CATEGORY_SAVING_PLAYBOOK[category] || {
      icon: "💡",
      actionTip:
        "Imposta un tetto mensile per questa categoria e monitora le voci ricorrenti nello Storico.",
    }
  );
}

function getLatestActiveMonthForYear(yearStr) {
  const matching = new Set();
  expenseHistory.forEach((exp) => {
    const info = getExpenseDateInfo(exp);
    if (info.year === yearStr) {
      matching.add(info.monthKey);
    }
  });
  const sorted = Array.from(matching).sort();
  if (sorted.length > 0) return sorted[sorted.length - 1];
  return getTodayDateString().slice(0, 7);
}

function analyzeExpenseTrendsAndSuggestions(explicitTargetMonthKey = "") {
  if (!Array.isArray(expenseHistory) || expenseHistory.length === 0) {
    return {
      hasData: false,
      targetMonthKey: "",
      targetMonthLabel: "",
      hasHistoricalComparison: false,
      isPartialCurrentMonth: false,
      overallDeltaPct: null,
      potentialMonthlySaving: 0,
      topFocusCategory: null,
      categorySummaries: [],
      suggestions: [],
    };
  }

  const monthsMap = new Map();
  expenseHistory.forEach((exp) => {
    const info = getExpenseDateInfo(exp);
    const amount = Number(exp.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) return;

    if (!monthsMap.has(info.monthKey)) {
      monthsMap.set(info.monthKey, {
        monthKey: info.monthKey,
        label: `${info.monthName} ${info.year}`,
        total: 0,
        count: 0,
        expenses: [],
        byCategory: new Map(),
      });
    }
    const mEntry = monthsMap.get(info.monthKey);
    mEntry.total += amount;
    mEntry.count += 1;
    mEntry.expenses.push(exp);

    const cat = exp.category || "Altro";
    if (!mEntry.byCategory.has(cat)) {
      mEntry.byCategory.set(cat, { total: 0, count: 0, expenses: [] });
    }
    const cEntry = mEntry.byCategory.get(cat);
    cEntry.total += amount;
    cEntry.count += 1;
    cEntry.expenses.push(exp);
  });

  const sortedAllMonths = Array.from(monthsMap.keys()).sort();
  if (sortedAllMonths.length === 0) {
    return {
      hasData: false,
      targetMonthKey: "",
      targetMonthLabel: "",
      hasHistoricalComparison: false,
      isPartialCurrentMonth: false,
      overallDeltaPct: null,
      potentialMonthlySaving: 0,
      topFocusCategory: null,
      categorySummaries: [],
      suggestions: [],
    };
  }

  let targetMonthKey = explicitTargetMonthKey;
  if (!targetMonthKey || !monthsMap.has(targetMonthKey)) {
    targetMonthKey = sortedAllMonths[sortedAllMonths.length - 1];
  }

  const targetMonth = monthsMap.get(targetMonthKey);
  const priorMonthKeys = sortedAllMonths.filter((k) => k < targetMonthKey).slice(-6);
  const prevMonthKey = priorMonthKeys.length > 0 ? priorMonthKeys[priorMonthKeys.length - 1] : null;
  const hasHistoricalComparison = priorMonthKeys.length > 0;

  const now = new Date();
  const currentCalMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysElapsed = Math.max(1, now.getDate());
  const isPartialCurrentMonth = targetMonthKey === currentCalMonthKey && daysElapsed < daysInMonth;
  const paceMultiplier = isPartialCurrentMonth ? daysInMonth / daysElapsed : 1;

  const effectiveMonthTotal =
    isPartialCurrentMonth && daysElapsed >= 4
      ? targetMonth.total * paceMultiplier
      : targetMonth.total;

  let overallDeltaPct = null;
  if (hasHistoricalComparison) {
    const priorAvgTotal =
      priorMonthKeys.reduce((acc, k) => acc + (monthsMap.get(k)?.total || 0), 0) /
      priorMonthKeys.length;
    if (priorAvgTotal > 0) {
      overallDeltaPct = Math.round(((effectiveMonthTotal - priorAvgTotal) / priorAvgTotal) * 100);
    }
  }

  const categoriesPresent = new Set(targetMonth.byCategory.keys());
  const categorySummaries = [];
  const suggestions = [];

  categoriesPresent.forEach((cat) => {
    const catData = targetMonth.byCategory.get(cat);
    const actualSpend = Number(catData.total.toFixed(2));
    const sharePct = targetMonth.total > 0 ? Math.round((actualSpend / targetMonth.total) * 100) : 0;
    const paceSpend = isPartialCurrentMonth && daysElapsed >= 4 ? actualSpend * paceMultiplier : actualSpend;

    const priorAmounts = priorMonthKeys.map((k) => monthsMap.get(k)?.byCategory.get(cat)?.total || 0);
    const activePriorAmounts = priorAmounts.filter((v) => v > 0);
    const historicalAvg =
      activePriorAmounts.length > 0
        ? priorAmounts.reduce((a, b) => a + b, 0) / priorMonthKeys.length
        : 0;
    const prevMonthSpend = prevMonthKey ? monthsMap.get(prevMonthKey)?.byCategory.get(cat)?.total || 0 : 0;

    // Confronta spesa reale (se già supera la media) oppure proiezione di fine mese
    const compareSpend = actualSpend >= historicalAvg ? actualSpend : paceSpend;
    const isPaceProjection = actualSpend < historicalAvg && isPartialCurrentMonth && daysElapsed >= 4;

    let deltaPct = null;
    if (historicalAvg >= 5) {
      deltaPct = Math.round(((compareSpend - historicalAvg) / historicalAvg) * 100);
    }

    // Trova il negozio e la voce principale nella categoria
    const storeStats = new Map();
    const itemStats = new Map();
    catData.expenses.forEach((exp) => {
      const amt = Number(exp.amount || 0);
      if (exp.store) {
        const sKey = exp.store.trim();
        const prevS = storeStats.get(sKey) || { name: sKey, total: 0, count: 0 };
        prevS.total += amt;
        prevS.count += 1;
        storeStats.set(sKey, prevS);
      }
      const descKey = String(exp.description || "").trim();
      if (descKey) {
        const normKey = descKey.toLowerCase();
        const prevI = itemStats.get(normKey) || { name: descKey, total: 0, count: 0 };
        prevI.total += amt;
        prevI.count += 1;
        itemStats.set(normKey, prevI);
      }
    });

    const topStore = Array.from(storeStats.values()).sort((a, b) => b.total - a.total)[0] || null;
    const topItem = Array.from(itemStats.values()).sort((a, b) => b.total - a.total)[0] || null;
    const playbook = getCategoryActionAdvice(cat);

    categorySummaries.push({
      category: cat,
      icon: playbook.icon,
      actualSpend,
      paceSpend: Number(paceSpend.toFixed(2)),
      historicalAvg: Number(historicalAvg.toFixed(2)),
      sharePct,
      deltaPct,
      count: catData.count,
    });

    const topDetailParts = [];
    if (topItem) {
      topDetailParts.push(
        `Voce principale: "${topItem.name}" (€ ${topItem.total.toFixed(2)}${topItem.count > 1 ? ` in ${topItem.count} volte` : ""})`
      );
    }
    if (topStore && topStore.total >= 20) {
      topDetailParts.push(`Fornitore principale: ${topStore.name} (€ ${topStore.total.toFixed(2)})`);
    }
    const detailSuffix = topDetailParts.length > 0 ? ` ${topDetailParts.join(" · ")}.` : "";

    // Regola 1: Picco significativo rispetto alla media storica
    const excessVsAvg = compareSpend - historicalAvg;
    if (hasHistoricalComparison && historicalAvg >= 10 && deltaPct !== null && deltaPct >= 15 && excessVsAvg >= 15) {
      const suggestedCut = Math.max(5, Math.round(excessVsAvg * 0.75));
      suggestions.push({
        id: `surge-${cat}`,
        category: cat,
        severity: deltaPct >= 35 ? "high" : "medium",
        severityLabel: deltaPct >= 35 ? "Aumento marcato" : "Sopra la media",
        title: `${playbook.icon} ${cat}: +${deltaPct}% rispetto alla tua media`,
        reason: isPaceProjection
          ? `Finora hai speso € ${actualSpend.toFixed(2)} (${catData.count} voci): al ritmo attuale arriveresti a € ${paceSpend.toFixed(2)} contro una media storica di € ${historicalAvg.toFixed(2)}/mese.${detailSuffix}`
          : `Nel periodo hai speso € ${actualSpend.toFixed(2)} (${catData.count} voci) rispetto alla media di € ${historicalAvg.toFixed(2)}/mese (+€ ${excessVsAvg.toFixed(2)}).${detailSuffix}`,
        actionTip: playbook.actionTip,
        potentialSaving: suggestedCut,
        meta: `Media storica: € ${historicalAvg.toFixed(2)} · Peso: ${sharePct}%`,
      });
    }

    // Regola 2: Crescita continua su 3+ mesi consecutivi
    if (priorMonthKeys.length >= 2) {
      const m2Amt = monthsMap.get(priorMonthKeys[priorMonthKeys.length - 2])?.byCategory.get(cat)?.total || 0;
      const m1Amt = prevMonthSpend;
      if (m2Amt >= 15 && m1Amt > m2Amt * 1.05 && compareSpend > m1Amt * 1.05) {
        const risePct = Math.round(((compareSpend - m2Amt) / m2Amt) * 100);
        if (risePct >= 20) {
          const suggestedCut = Math.max(5, Math.round((compareSpend - m2Amt) * 0.5));
          suggestions.push({
            id: `uptrend-${cat}`,
            category: cat,
            severity: "high",
            severityLabel: "Trend crescente",
            title: `📈 ${cat} in crescita costante da 3 mesi (+${risePct}%)`,
            reason: `La spesa è salita da € ${m2Amt.toFixed(2)} a € ${m1Amt.toFixed(2)} fino a € ${compareSpend.toFixed(2)}${isPaceProjection ? " (proiezione)" : ""}. Intervenire ora evita che diventi una spesa fissa più alta.`,
            actionTip: `Riporta il budget di ${cat} vicino al livello precedente (€ ${m1Amt.toFixed(2)}/mese) tagliando gli extra meno prioritari.`,
            potentialSaving: suggestedCut,
            meta: `3 mesi: € ${m2Amt.toFixed(0)} → € ${m1Amt.toFixed(0)} → € ${compareSpend.toFixed(0)}`,
          });
        }
      }
    }

    // Regola 3: Alta frequenza di micro-spese (<= €20 ripetute almeno 4 volte)
    const microExpenses = catData.expenses.filter((e) => {
      const a = Number(e.amount || 0);
      return a > 0 && a <= 20;
    });
    const microTotal = microExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
    if (microExpenses.length >= 4 && microTotal >= 25) {
      const suggestedCut = Math.max(5, Math.round(microTotal * 0.3));
      const weeklyTarget = Math.max(5, Math.round((microTotal - suggestedCut) / 4));
      suggestions.push({
        id: `micro-${cat}`,
        category: cat,
        severity: "medium",
        severityLabel: "Micro-spese frequenti",
        title: `🪙 ${microExpenses.length} piccole spese in ${cat} (€ ${microTotal.toFixed(2)})`,
        reason: `Hai registrato ${microExpenses.length} acquisti fino a € 20.00 nella categoria ${cat}, che sommati pesano per il ${targetMonth.total > 0 ? Math.round((microTotal / targetMonth.total) * 100) : 0}% del totale mensile.${detailSuffix}`,
        actionTip: `Prova a ridurre di un terzo gli acquisti impulsivi fissando un limite di € ${weeklyTarget}/settimana per le piccole spese in ${cat}.`,
        potentialSaving: suggestedCut,
        meta: `Media per micro-spesa: € ${(microTotal / microExpenses.length).toFixed(2)}`,
      });
    }

    // Regola 4: Concentrazione eccessiva su una singola categoria
    if (categoriesPresent.size >= 2 && sharePct >= 38 && actualSpend >= 50) {
      const alreadyHasCatAlert = suggestions.some(
        (s) => s.category === cat && (s.id.startsWith("surge-") || s.id.startsWith("uptrend-"))
      );
      if (!alreadyHasCatAlert) {
        const cutPct = cat === "Svago" || cat === "Altro" ? 0.18 : 0.12;
        const suggestedCut = Math.max(5, Math.round(actualSpend * cutPct));
        const weeklyCap = Math.max(10, Math.round((actualSpend - suggestedCut) / 4));
        suggestions.push({
          id: `dominance-${cat}`,
          category: cat,
          severity: cat === "Svago" || cat === "Altro" ? "high" : "medium",
          severityLabel: "Peso elevato",
          title: `⚖️ ${cat} assorbe il ${sharePct}% delle spese del mese`,
          reason: `Con € ${actualSpend.toFixed(2)} su € ${targetMonth.total.toFixed(2)} totali, è la voce che incide maggiormente sul tuo bilancio mensile.${detailSuffix}`,
          actionTip: `Impostando un limite indicativo di € ${weeklyCap}/settimana puoi risparmiare circa € ${suggestedCut}/mese.`,
          potentialSaving: suggestedCut,
          meta: `Quota sul totale: ${sharePct}% (${catData.count} spese)`,
        });
      }
    }

    // Regola 5: Trend virtuoso in calo (>= -15% rispetto alla media storica)
    if (
      hasHistoricalComparison &&
      historicalAvg >= 25 &&
      deltaPct !== null &&
      deltaPct <= -15 &&
      historicalAvg - compareSpend >= 15 &&
      (!isPartialCurrentMonth || daysElapsed >= 10)
    ) {
      const savedAmount = Math.round(historicalAvg - compareSpend);
      suggestions.push({
        id: `positive-${cat}`,
        category: cat,
        severity: "positive",
        severityLabel: "Ottimo trend",
        title: `📉 ${cat} in calo del ${Math.abs(deltaPct)}% (−€ ${savedAmount}/mese)`,
        reason: isPaceProjection
          ? `Con € ${actualSpend.toFixed(2)} finora, il ritmo stimato (€ ${paceSpend.toFixed(2)}) è inferiore alla media di € ${historicalAvg.toFixed(2)}.`
          : `Hai speso € ${actualSpend.toFixed(2)} rispetto alla tua media storica di € ${historicalAvg.toFixed(2)}/mese.`,
        actionTip: `Mantieni questa abitudine e destina i € ${savedAmount} risparmiati direttamente al tuo obiettivo nel Calcolatore Risparmi.`,
        potentialSaving: 0,
        meta: `Risparmio già ottenuto vs media: € ${savedAmount}`,
      });
    }
  });

  // Regola 6: Concentrazione su singolo negozio/fornitore nel mese
  const globalStoreMap = new Map();
  targetMonth.expenses.forEach((exp) => {
    if (!exp.store || !exp.store.trim()) return;
    const sName = exp.store.trim();
    const prev = globalStoreMap.get(sName) || {
      name: sName,
      total: 0,
      count: 0,
      categories: new Map(),
    };
    const amt = Number(exp.amount || 0);
    prev.total += amt;
    prev.count += 1;
    const cat = exp.category || "Altro";
    prev.categories.set(cat, (prev.categories.get(cat) || 0) + amt);
    globalStoreMap.set(sName, prev);
  });

  const topGlobalStore = Array.from(globalStoreMap.values()).sort((a, b) => b.total - a.total)[0];
  if (
    topGlobalStore &&
    topGlobalStore.count >= 2 &&
    topGlobalStore.total >= 45 &&
    targetMonth.total > 0 &&
    topGlobalStore.total / targetMonth.total >= 0.25
  ) {
    const mainStoreCat = Array.from(topGlobalStore.categories.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || "Altro";
    const storeShare = Math.round((topGlobalStore.total / targetMonth.total) * 100);
    const suggestedCut = Math.max(5, Math.round(topGlobalStore.total * 0.15));
    suggestions.push({
      id: `store-${topGlobalStore.name}`,
      category: mainStoreCat,
      severity: "medium",
      severityLabel: "Concentrazione negozio",
      title: `🏬 ${storeShare}% delle spese concentrate da "${topGlobalStore.name}"`,
      reason: `Hai effettuato ${topGlobalStore.count} acquisti presso "${topGlobalStore.name}" per € ${topGlobalStore.total.toFixed(2)} nel periodo.`,
      actionTip: `Confronta prezzi alternativi o raggruppa gli ordini meno urgenti per ridurre l'importo mensile di circa € ${suggestedCut}.`,
      potentialSaving: suggestedCut,
      meta: `${topGlobalStore.count} acquisti · Categoria prevalente: ${mainStoreCat}`,
    });
  }

  // Regola 7: Analisi tag ad alto impatto (es. #emergenza)
  const tagTotalsMap = new Map();
  targetMonth.expenses.forEach((exp) => {
    const amt = Number(exp.amount || 0);
    normalizeExpenseTagsArray(exp.tags).forEach((t) => {
      const prev = tagTotalsMap.get(t) || { tag: t, total: 0, count: 0, cat: exp.category || "Altro" };
      prev.total += amt;
      prev.count += 1;
      tagTotalsMap.set(t, prev);
    });
  });

  const emergencyTag = tagTotalsMap.get("#emergenza");
  if (emergencyTag && emergencyTag.total >= 30) {
    const bufferAmt = Math.max(10, Math.round(emergencyTag.total * 0.25));
    suggestions.push({
      id: "tag-emergenza",
      category: emergencyTag.cat,
      severity: "medium",
      severityLabel: "Spese impreviste",
      title: `🛡️ Tag #emergenza a € ${emergencyTag.total.toFixed(2)} (${emergencyTag.count} voci)`,
      reason: `Le spese impreviste etichettate con #emergenza incidono per il ${targetMonth.total > 0 ? Math.round((emergencyTag.total / targetMonth.total) * 100) : 0}% del mese.`,
      actionTip: `Accantona un piccolo fondo cuscinetto di € ${bufferAmt}/mese nel Calcolatore Risparmi per assorbire gli imprevisti senza sbilanciare il budget.`,
      potentialSaving: 0,
      meta: `Analisi tag #emergenza`,
    });
  }

  // Ordina: alta priorità prima, poi risparmio stimato decrescente, infine positivi
  const severityRank = { high: 0, medium: 1, positive: 2 };
  suggestions.sort((a, b) => {
    const rankDiff = (severityRank[a.severity] ?? 1) - (severityRank[b.severity] ?? 1);
    if (rankDiff !== 0) return rankDiff;
    return (b.potentialSaving || 0) - (a.potentialSaving || 0);
  });

  // Calcola risparmio mensile potenziale evitando sovrapposizioni sulla stessa categoria
  const maxCutByCategory = new Map();
  let extraCut = 0;
  suggestions.forEach((s) => {
    if (!s.potentialSaving || s.potentialSaving <= 0) return;
    if (s.id.startsWith("store-")) {
      extraCut = Math.max(extraCut, Math.round(s.potentialSaving * 0.5));
      return;
    }
    const prev = maxCutByCategory.get(s.category) || 0;
    if (s.potentialSaving > prev) {
      maxCutByCategory.set(s.category, s.potentialSaving);
    }
  });

  let potentialMonthlySaving =
    Array.from(maxCutByCategory.values()).reduce((a, b) => a + b, 0) + extraCut;
  const maxRealisticCap = Math.round(Math.max(targetMonth.total, effectiveMonthTotal) * 0.4);
  if (maxRealisticCap > 0 && potentialMonthlySaving > maxRealisticCap) {
    potentialMonthlySaving = maxRealisticCap;
  }

  categorySummaries.sort((a, b) => b.actualSpend - a.actualSpend);
  const topFocusCategory = categorySummaries[0] || null;

  return {
    hasData: true,
    targetMonthKey,
    targetMonthLabel: targetMonth.label,
    hasHistoricalComparison,
    isPartialCurrentMonth,
    overallDeltaPct,
    potentialMonthlySaving,
    topFocusCategory,
    categorySummaries,
    suggestions,
  };
}

window.setTrendCategoryFilter = function (category) {
  selectedTrendCategoryFilter =
    !category || category === "ALL" || selectedTrendCategoryFilter === category
      ? "ALL"
      : category;
  renderTrendAdvisor();
};

window.applyRecommendedSavingsCut = function (cutAmount, navigateToSavings = true) {
  const numericCut = Math.max(0, Number(cutAmount) || 0);
  if (numericCut <= 0) return;
  savingsPlan.simulatedCut = Number(numericCut.toFixed(2));
  saveSavingsPlan();
  populateSavingsFormFromState();
  renderSavingsCalculator();
  renderIndexOverview();
  if (navigateToSavings) {
    switchTab("savings");
  }
  showToast(`Riduzione simulata impostata a € ${numericCut.toFixed(2)}/mese nel Calcolatore Risparmi!`);
};

function createSuggestionCardElement(sug, compact = false) {
  const li = document.createElement("li");
  li.className = `trend-suggestion-card severity-${sug.severity}`;

  const savingBadgeHtml =
    sug.potentialSaving > 0
      ? `<span class="trend-saving-badge">−€ ${sug.potentialSaving.toFixed(0)}/mese</span>`
      : "";

  const applyBtnHtml =
    sug.potentialSaving > 0
      ? `<button type="button" class="btn-outline-primary btn-sm-export" onclick="applyRecommendedSavingsCut(${sug.potentialSaving}, ${!compact})">🎯 Simula (−€ ${sug.potentialSaving})</button>`
      : "";

  li.innerHTML = `
    <div class="trend-suggestion-top">
      <div class="trend-suggestion-badges">
        <span class="trend-severity-badge severity-${sug.severity}">${escapeHtml(sug.severityLabel)}</span>
        <span class="badge-tag">${escapeHtml(sug.category)}</span>
      </div>
      ${savingBadgeHtml}
    </div>
    <div class="trend-suggestion-title">${escapeHtml(sug.title)}</div>
    <p class="trend-suggestion-reason">${escapeHtml(sug.reason)}</p>
    <div class="trend-suggestion-action-tip">💡 <strong>Azione consigliata:</strong> ${escapeHtml(sug.actionTip)}</div>
    <div class="trend-suggestion-footer">
      <span class="trend-suggestion-meta">${escapeHtml(sug.meta || "")}</span>
      ${applyBtnHtml}
    </div>
  `;
  return li;
}

function renderTrendAdvisor() {
  if (!reportsTrendAdvisorSection || !trendSuggestionsListEl) return;

  const targetMonth =
    reportMode === "monthly"
      ? selectedReportMonth
      : getLatestActiveMonthForYear(selectedReportYear);

  const analysis = analyzeExpenseTrendsAndSuggestions(targetMonth);
  if (trendAdvisorTitleEl) {
    trendAdvisorTitleEl.textContent = analysis.targetMonthLabel
      ? `💡 Analisi Trend & Consigli — ${analysis.targetMonthLabel}`
      : "💡 Analisi Trend & Consigli di Risparmio";
  }

  if (!analysis.hasData) {
    if (trendAdvisorSummaryEl) trendAdvisorSummaryEl.style.display = "none";
    if (btnApplyTotalSavingCut) btnApplyTotalSavingCut.style.display = "none";
    if (trendCategoryPillsEl) trendCategoryPillsEl.innerHTML = "";
    trendSuggestionsListEl.innerHTML = "";
    if (trendAdvisorEmptyEl) {
      trendAdvisorEmptyEl.style.display = "block";
      if (trendAdvisorEmptyTextEl) {
        trendAdvisorEmptyTextEl.textContent =
          "Registra alcune spese nello storico per ottenere analisi sui trend e consigli personalizzati di risparmio.";
      }
    }
    renderSavingsAdvisorBridge();
    return;
  }

  if (trendAdvisorSubtitleEl) {
    trendAdvisorSubtitleEl.textContent = analysis.hasHistoricalComparison
      ? `Analisi di ${analysis.targetMonthLabel} confrontata con la tua media storica`
      : `Analisi iniziale di ${analysis.targetMonthLabel} (i confronti mensili appariranno dal prossimo mese)`;
  }

  if (trendAdvisorSummaryEl) trendAdvisorSummaryEl.style.display = "grid";
  if (trendPotentialSavingEl) {
    trendPotentialSavingEl.textContent =
      analysis.potentialMonthlySaving > 0
        ? `€ ${analysis.potentialMonthlySaving.toFixed(0)}/mese`
        : "€ 0/mese";
  }

  if (trendOverallDeltaEl) {
    trendOverallDeltaEl.className = "trend-kpi-value";
    if (!analysis.hasHistoricalComparison || analysis.overallDeltaPct === null) {
      trendOverallDeltaEl.textContent = "1° mese";
    } else if (analysis.overallDeltaPct > 5) {
      trendOverallDeltaEl.textContent = `+${analysis.overallDeltaPct}% vs media`;
      trendOverallDeltaEl.classList.add("is-alert");
    } else if (analysis.overallDeltaPct < -5) {
      trendOverallDeltaEl.textContent = `${analysis.overallDeltaPct}% vs media`;
      trendOverallDeltaEl.classList.add("is-positive");
    } else {
      trendOverallDeltaEl.textContent = "In linea";
    }
  }

  if (trendTopFocusEl) {
    trendTopFocusEl.textContent = analysis.topFocusCategory
      ? `${analysis.topFocusCategory.icon} ${analysis.topFocusCategory.category} (${analysis.topFocusCategory.sharePct}%)`
      : "—";
  }

  if (btnApplyTotalSavingCut) {
    if (analysis.potentialMonthlySaving > 0) {
      btnApplyTotalSavingCut.style.display = "inline-flex";
      btnApplyTotalSavingCut.textContent = `🎯 Simula −€ ${analysis.potentialMonthlySaving}/mese`;
      btnApplyTotalSavingCut.onclick = () =>
        window.applyRecommendedSavingsCut(analysis.potentialMonthlySaving, true);
    } else {
      btnApplyTotalSavingCut.style.display = "none";
    }
  }

  if (
    selectedTrendCategoryFilter !== "ALL" &&
    !analysis.categorySummaries.some((c) => c.category === selectedTrendCategoryFilter)
  ) {
    selectedTrendCategoryFilter = "ALL";
  }

  if (trendCategoryPillsEl) {
    trendCategoryPillsEl.innerHTML = "";
    const allPill = document.createElement("button");
    allPill.type = "button";
    allPill.className = `trend-cat-pill ${selectedTrendCategoryFilter === "ALL" ? "is-active" : ""}`;
    allPill.textContent = `Tutte (${analysis.suggestions.length})`;
    allPill.addEventListener("click", () => window.setTrendCategoryFilter("ALL"));
    trendCategoryPillsEl.appendChild(allPill);

    analysis.categorySummaries.forEach((catSum) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `trend-cat-pill ${selectedTrendCategoryFilter === catSum.category ? "is-active" : ""}`;
      let deltaBadge = "";
      if (catSum.deltaPct !== null) {
        const cls = catSum.deltaPct > 5 ? "is-up" : catSum.deltaPct < -5 ? "is-down" : "is-flat";
        const arrow = catSum.deltaPct > 5 ? "▲" : catSum.deltaPct < -5 ? "▼" : "•";
        const sign = catSum.deltaPct > 0 ? "+" : "";
        deltaBadge = `<span class="trend-cat-delta ${cls}">${arrow} ${sign}${catSum.deltaPct}%</span>`;
      }
      btn.innerHTML = `<span>${escapeHtml(catSum.icon)} ${escapeHtml(catSum.category)} · € ${catSum.actualSpend.toFixed(0)}</span>${deltaBadge}`;
      btn.addEventListener("click", () => window.setTrendCategoryFilter(catSum.category));
      trendCategoryPillsEl.appendChild(btn);
    });
  }

  const visibleSuggestions =
    selectedTrendCategoryFilter === "ALL"
      ? analysis.suggestions
      : analysis.suggestions.filter((s) => s.category === selectedTrendCategoryFilter);

  trendSuggestionsListEl.innerHTML = "";
  if (visibleSuggestions.length === 0) {
    if (trendAdvisorEmptyEl) {
      trendAdvisorEmptyEl.style.display = "block";
      if (trendAdvisorEmptyTextEl) {
        trendAdvisorEmptyTextEl.textContent =
          selectedTrendCategoryFilter !== "ALL"
            ? `Nessuna criticità o anomalia rilevata per "${selectedTrendCategoryFilter}" in ${analysis.targetMonthLabel}.`
            : `Nessun aumento critico rilevato in ${analysis.targetMonthLabel}: le tue spese risultano equilibrate!`;
      }
    }
  } else {
    if (trendAdvisorEmptyEl) trendAdvisorEmptyEl.style.display = "none";
    visibleSuggestions.forEach((sug) => {
      trendSuggestionsListEl.appendChild(createSuggestionCardElement(sug, false));
    });
  }

  renderSavingsAdvisorBridge();
}

function renderSavingsAdvisorBridge() {
  if (!savingsAdvisorBridgeSection || !savingsAdvisorBridgeList) return;
  const currentMonthKey = getTodayDateString().slice(0, 7);
  const analysis = analyzeExpenseTrendsAndSuggestions(currentMonthKey);
  const actionable = analysis.suggestions.filter((s) => s.potentialSaving > 0).slice(0, 3);

  if (!analysis.hasData || actionable.length === 0) {
    savingsAdvisorBridgeSection.style.display = "none";
    savingsAdvisorBridgeList.innerHTML = "";
    return;
  }

  savingsAdvisorBridgeSection.style.display = "block";
  if (savingsAdvisorBridgeSubtitle) {
    savingsAdvisorBridgeSubtitle.textContent = `Potenziale rilevato su ${analysis.targetMonthLabel}: fino a € ${analysis.potentialMonthlySaving}/mese di risparmio`;
  }
  savingsAdvisorBridgeList.innerHTML = "";
  actionable.forEach((sug) => {
    savingsAdvisorBridgeList.appendChild(createSuggestionCardElement(sug, true));
  });
}

[
  savingsGoalNameInput,
  savingsTargetAmountInput,
  savingsCurrentSavedInput,
  savingsMonthlyIncomeInput,
  savingsExpenseCutInput,
].forEach((inputEl) => {
  if (inputEl) {
    inputEl.addEventListener("input", syncSavingsPlanFromInputs);
  }
});

if (btnSavingsBasisActual) {
  btnSavingsBasisActual.addEventListener("click", () => {
    savingsPlan.basis = "actual";
    saveSavingsPlan();
    renderSavingsCalculator();
    renderIndexOverview();
  });
}

if (btnSavingsBasisPace) {
  btnSavingsBasisPace.addEventListener("click", () => {
    savingsPlan.basis = "pace";
    saveSavingsPlan();
    renderSavingsCalculator();
    renderIndexOverview();
  });
}

if (savingsForm) {
  savingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    syncSavingsPlanFromInputs();
    showToast("Piano di risparmio salvato.");
  });
}

if (btnResetSavings) {
  btnResetSavings.addEventListener("click", () => {
    showConfirm(
      "Vuoi azzerare l'obiettivo e i parametri del Calcolatore Risparmi?",
      () => {
        savingsPlan = { ...DEFAULT_SAVINGS_PLAN };
        saveSavingsPlan();
        populateSavingsFormFromState();
        renderSavingsCalculator();
        renderIndexOverview();
        showToast("Calcolatore Risparmi azzerato.");
      }
    );
  });
}

// ==============================================================================
// 12. BACKUP ESPORTAZIONE / IMPORTAZIONE DATI (.JSON)
// ==============================================================================
const btnExportBackup = document.getElementById("btn-export-backup");
const btnImportBackup = document.getElementById("btn-import-backup");
const importBackupInput = document.getElementById("import-backup-input");
const btnExportCsv = document.getElementById("btn-export-csv");
const btnExportReportCsv = document.getElementById("btn-export-report-csv");
const btnExportAllCsv = document.getElementById("btn-export-all-csv");
const btnExportMonthlyPdf = document.getElementById("btn-export-monthly-pdf");
const btnIndexMonthlyPdf = document.getElementById("btn-index-monthly-pdf");

function escapeCsvCell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  str = str.replace(/\r?\n|\r/g, " ");
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(";") || str.includes('"') || str.includes(",")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function exportExpensesToCsv(expensesList, filename, emptyMessage) {
  if (!Array.isArray(expensesList) || expensesList.length === 0) {
    showToast(emptyMessage || "Nessuna spesa da esportare.");
    return;
  }

  const headers = [
    "Data",
    "Descrizione",
    "Categoria",
    "Tag",
    "Negozio / Fornitore",
    "Quantità",
    "Importo (€)",
    "Valuta Originale",
    "Importo Originale",
  ];

  const rows = expensesList.map((exp) => {
    const dateInfo = getExpenseDateInfo(exp);
    const qty = exp.quantity && Number(exp.quantity) > 0 ? Number(exp.quantity) : 1;
    const amountFormatted = Number(exp.amount || 0).toFixed(2).replace(".", ",");
    const tagsJoined = normalizeExpenseTagsArray(exp.tags).join(" ");
    const origCurrency = exp.originalCurrency || "EUR";
    const origAmountFormatted =
      origCurrency !== "EUR" && Number(exp.originalAmount) > 0
        ? Number(exp.originalAmount).toFixed(2).replace(".", ",")
        : amountFormatted;
    return [
      escapeCsvCell(dateInfo.dateFormatted),
      escapeCsvCell(exp.description || ""),
      escapeCsvCell(exp.category || "Altro"),
      escapeCsvCell(tagsJoined),
      escapeCsvCell(exp.store || ""),
      escapeCsvCell(qty),
      escapeCsvCell(amountFormatted),
      escapeCsvCell(origCurrency),
      escapeCsvCell(origAmountFormatted),
    ].join(";");
  });

  const csvContent = "\uFEFF" + [headers.map(escapeCsvCell).join(";"), ...rows].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Esportate ${expensesList.length} spese in CSV.`);
}

if (btnExportCsv) {
  btnExportCsv.addEventListener("click", () => {
    exportExpensesToCsv(
      expenseHistory,
      `storico-spese-${getTodayDateString()}.csv`,
      "Nessuna spesa presente nello storico da esportare."
    );
  });
}

if (btnExportAllCsv) {
  btnExportAllCsv.addEventListener("click", () => {
    exportExpensesToCsv(
      expenseHistory,
      `storico-spese-${getTodayDateString()}.csv`,
      "Nessuna spesa presente nello storico da esportare."
    );
  });
}

if (btnExportReportCsv) {
  btnExportReportCsv.addEventListener("click", () => {
    const applyTagFilter = (list) =>
      reportTagFilter === "ALL"
        ? list
        : list.filter((exp) => normalizeExpenseTagsArray(exp.tags).includes(reportTagFilter));

    if (reportMode === "monthly") {
      const filtered = applyTagFilter(
        expenseHistory.filter((exp) => getExpenseDateInfo(exp).monthKey === selectedReportMonth)
      );
      const safeMonth = selectedReportMonth || getTodayDateString().slice(0, 7);
      const tagSlug = reportTagFilter !== "ALL" ? `-${reportTagFilter.slice(1)}` : "";
      exportExpensesToCsv(
        filtered,
        `spese-${safeMonth}${tagSlug}.csv`,
        "Nessuna spesa da esportare per il mese selezionato."
      );
    } else {
      const filtered = applyTagFilter(
        expenseHistory.filter((exp) => getExpenseDateInfo(exp).year === selectedReportYear)
      );
      const safeYear = selectedReportYear || String(new Date().getFullYear());
      const tagSlug = reportTagFilter !== "ALL" ? `-${reportTagFilter.slice(1)}` : "";
      exportExpensesToCsv(
        filtered,
        `spese-anno-${safeYear}${tagSlug}.csv`,
        "Nessuna spesa da esportare per l'anno selezionato."
      );
    }
  });
}

function getTimestampMonthKey(ts) {
  if (!ts) return "";
  const dt = new Date(ts);
  if (isNaN(dt.getTime())) return "";
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

function formatTimestampItalian(ts) {
  if (!ts) return "";
  const dt = new Date(ts);
  if (isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatMonthKeyLabel(monthKey) {
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return "Mese Corrente";
  const [yr, mo] = monthKey.split("-");
  const idx = parseInt(mo, 10) - 1;
  const monthName = MONTH_NAMES[idx] || mo;
  return `${monthName} ${yr}`;
}

async function exportMonthlyPdfReport(targetMonthKey) {
  if (
    typeof window.generateMonthlyPdfReport !== "function" &&
    window.AppEnhancements?.ensureReportsBundleLoaded
  ) {
    try {
      showToast("Caricamento generatore PDF...");
      await window.AppEnhancements.ensureReportsBundleLoaded(APP_ASSET_VERSION);
    } catch {}
  }
  if (typeof window.generateMonthlyPdfReport !== "function") {
    showToast("Generatore PDF non disponibile. Ricarica la pagina.");
    return;
  }

  const monthKey = targetMonthKey || getTodayDateString().slice(0, 7);
  const monthLabel = formatMonthKeyLabel(monthKey);
  const baseCategories = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];

  // 1. Spese del mese
  const monthExpenses = expenseHistory
    .filter((exp) => getExpenseDateInfo(exp).monthKey === monthKey)
    .map((exp) => ({
      ...exp,
      dateFormatted: getExpenseDateInfo(exp).dateFormatted,
    }));

  const catTotals = new Map();
  baseCategories.forEach((c) => catTotals.set(c, { category: c, amount: 0, count: 0 }));
  monthExpenses.forEach((exp) => {
    const cat = exp.category || "Altro";
    const prev = catTotals.get(cat) || { category: cat, amount: 0, count: 0 };
    prev.amount = Number((prev.amount + Number(exp.amount || 0)).toFixed(2));
    prev.count += 1;
    catTotals.set(cat, prev);
  });
  const categoryBreakdown = Array.from(catTotals.values());

  // 2. Scadenze completate nel mese (archivio + lista eventuale)
  const completedMap = new Map();
  const candidates = [
    ...remindersArchive.filter((r) => r.archiveStatus === "Completata" || r.completed === true),
    ...remindersList.filter((r) => r.completed === true),
  ];

  candidates.forEach((item) => {
    const completedKey = getTimestampMonthKey(item.completedAt || item.archivedAt);
    const dueKey = item.dueDate && /^\d{4}-\d{2}/.test(item.dueDate) ? item.dueDate.slice(0, 7) : "";
    if (completedKey === monthKey || dueKey === monthKey) {
      if (!completedMap.has(item.id)) {
        const dateLabel = item.dueDate
          ? formatItalianDate(item.dueDate)
          : formatTimestampItalian(item.completedAt || item.archivedAt) || "-";
        completedMap.set(item.id, {
          ...item,
          dateLabel,
        });
      }
    }
  });
  const completedReminders = Array.from(completedMap.values());

  // 3. Obiettivi di risparmio e traguardi raggiunti
  const monthTotalSpent = monthExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const targetAmount = Math.max(0, Number(savingsPlan?.targetAmount) || 0);
  const currentSaved = Math.max(0, Number(savingsPlan?.currentSaved) || 0);
  const monthlyIncome = Math.max(0, Number(savingsPlan?.monthlyIncome) || 0);
  const simulatedCut = Math.max(0, Number(savingsPlan?.simulatedCut) || 0);
  const progressPct = targetAmount > 0 ? Math.min(100, Math.round((currentSaved / targetAmount) * 100)) : 0;
  const isReached = targetAmount > 0 && currentSaved >= targetAmount;

  let forecastText = "";
  if (targetAmount > 0 && !isReached && monthlyIncome > 0) {
    const effectiveSpend = Math.max(0, monthTotalSpent - simulatedCut);
    const margin = monthlyIncome - effectiveSpend;
    if (margin > 0) {
      const remaining = targetAmount - currentSaved;
      const monthsNeeded = Math.ceil(remaining / margin);
      forecastText = `Margine del mese: € ${margin.toFixed(2)} (con questo ritmo: ${monthsNeeded} ${monthsNeeded === 1 ? "mese" : "mesi"} al traguardo).`;
    } else {
      forecastText = `Entrate € ${monthlyIncome.toFixed(2)} vs spese € ${effectiveSpend.toFixed(2)}: riduci le spese per aumentare il risparmio.`;
    }
  } else if (targetAmount > 0 && monthlyIncome <= 0 && !isReached) {
    forecastText = "Imposta le entrate mensili nel Calcolatore Risparmi per stimare la data di raggiungimento.";
  }

  const savingsGoal = {
    goalName: savingsPlan?.goalName || "",
    targetAmount,
    currentSaved,
    monthlyIncome,
    progressPct,
    isReached,
    forecastText,
  };

  // Elenchi/Checklist completati al 100% nel mese
  const achievedNotes = notesList
    .filter((note) => {
      if (!Array.isArray(note.checklist) || note.checklist.length === 0) return false;
      const allDone = note.checklist.every((item) => Boolean(item.done));
      if (!allDone) return false;
      const noteMonth = getTimestampMonthKey(note.updatedAt || note.createdAt);
      return !noteMonth || noteMonth === monthKey;
    })
    .map((note) => note.title || "Elenco senza titolo");

  const generatedAtLabel = new Date().toLocaleString("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  try {
    const fileName = window.generateMonthlyPdfReport({
      monthKey,
      monthLabel,
      generatedAtLabel,
      expenses: monthExpenses,
      categoryBreakdown,
      completedReminders,
      savingsGoal,
      achievedNotes,
    });
    showToast(`Report PDF scaricato: ${fileName}`);
  } catch (err) {
    console.error("Errore generazione PDF:", err);
    showToast("Impossibile generare il report PDF.");
  }
}

if (btnExportMonthlyPdf) {
  btnExportMonthlyPdf.addEventListener("click", () => {
    const monthKey = selectedReportMonth || getTodayDateString().slice(0, 7);
    exportMonthlyPdfReport(monthKey);
  });
}

if (btnIndexMonthlyPdf) {
  btnIndexMonthlyPdf.addEventListener("click", () => {
    exportMonthlyPdfReport(getTodayDateString().slice(0, 7));
  });
}

if (btnExportBackup) {
  btnExportBackup.addEventListener("click", async () => {
    const portableNotes = await Promise.all(
      notesList.map(async (n) => ({
        ...n,
        audioData: await resolveCachedMediaDataUrl(n.audioData),
        drawingData: await resolveCachedMediaDataUrl(n.drawingData),
        imageData: await resolveCachedMediaDataUrl(n.imageData),
      }))
    );

    const backup = {
      version: 4,
      exportedAt: new Date().toISOString(),
      current_expenses: expenses,
      expense_history: expenseHistory,
      frequent_items: frequentItems,
      frequent_stores: frequentStores,
      shopping_list: shoppingList,
      reminders_list: remindersList,
      reminders_archive: remindersArchive,
      notes_list: portableNotes,
      savings_plan: savingsPlan,
      expense_tags: savedExpenseTags,
      category_budgets: categoryBudgets,
      recurring_expenses: recurringExpenses,
      quick_presets: quickPresets,
    };

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gestore-spese-backup-${getTodayDateString()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Backup esportato con successo.");
  });
}

if (btnImportBackup && importBackupInput) {
  btnImportBackup.addEventListener("click", () => importBackupInput.click());

  importBackupInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || "{}"));
        if (!parsed || typeof parsed !== "object") {
          showToast("File di backup non valido.");
          return;
        }

        showConfirm(
          "Vuoi ripristinare i dati dal backup selezionato? I dati attuali verranno sostituiti.",
          () => {
            if (Array.isArray(parsed.current_expenses)) {
              expenses = parsed.current_expenses;
              saveExpenses();
            }
            if (Array.isArray(parsed.expense_history)) {
              expenseHistory = parsed.expense_history;
              saveExpenseHistory();
            }
            if (Array.isArray(parsed.frequent_items)) {
              frequentItems = parsed.frequent_items;
              saveFrequentItems();
            }
            if (Array.isArray(parsed.frequent_stores)) {
              frequentStores = parsed.frequent_stores;
              saveFrequentStores();
            }
            if (Array.isArray(parsed.shopping_list)) {
              shoppingList = parsed.shopping_list;
              saveShoppingList();
            }
            if (Array.isArray(parsed.reminders_list)) {
              remindersList = parsed.reminders_list;
              saveReminders();
            }
            if (Array.isArray(parsed.reminders_archive)) {
              remindersArchive = parsed.reminders_archive;
              saveRemindersArchive();
            }
            if (Array.isArray(parsed.notes_list)) {
              notesList = parsed.notes_list;
              saveNotes();
            }
            if (parsed.savings_plan && typeof parsed.savings_plan === "object") {
              savingsPlan = {
                goalName: typeof parsed.savings_plan.goalName === "string" ? parsed.savings_plan.goalName : "",
                targetAmount: Math.max(0, Number(parsed.savings_plan.targetAmount) || 0),
                currentSaved: Math.max(0, Number(parsed.savings_plan.currentSaved) || 0),
                monthlyIncome: Math.max(0, Number(parsed.savings_plan.monthlyIncome) || 0),
                simulatedCut: Math.max(0, Number(parsed.savings_plan.simulatedCut) || 0),
                basis: parsed.savings_plan.basis === "pace" ? "pace" : "actual",
              };
              saveSavingsPlan();
              populateSavingsFormFromState();
            }

            if (parsed.category_budgets && typeof parsed.category_budgets === "object") {
              categoryBudgets = normalizeCategoryBudgetsLocal(parsed.category_budgets);
              saveCategoryBudgets();
            }
            if (Array.isArray(parsed.recurring_expenses)) {
              recurringExpenses = parsed.recurring_expenses;
              saveRecurringExpenses();
            }
            if (Array.isArray(parsed.quick_presets)) {
              quickPresets = parsed.quick_presets;
              saveQuickPresets();
            }

            if (Array.isArray(parsed.expense_tags)) {
              registerExpenseTags(parsed.expense_tags);
            }
            savedExpenseTags = buildInitialExpenseTags();
            saveExpenseTags();
            if (mainExpenseTagPicker) mainExpenseTagPicker.refreshSuggestions();
            if (typeof quickExpenseTagPicker !== "undefined" && quickExpenseTagPicker) {
              quickExpenseTagPicker.refreshSuggestions();
            }

            renderFrequentDropdowns();
            renderStoreDropdowns();
            renderShoppingList();
            renderExpenses();
            renderReminders();
            renderNotes();
            renderReports();
            renderCategoryBudgets();
            renderRecurringExpenses();
            renderQuickPresets();
            renderSavingsCalculator();
            renderIndexOverview();
            showToast("Backup ripristinato con successo!");
          }
        );
      } catch {
        showToast("Impossibile leggere il file di backup.");
      } finally {
        importBackupInput.value = "";
      }
    };
    reader.readAsText(file);
  });
}

// ==============================================================================
// 13. PULSANTE FLOTTANTE "+" & OVERLAY INSERIMENTO RAPIDO UNIVERSALE
// ==============================================================================
const fabQuickAdd = document.getElementById("fab-quick-add");
const quickEntryOverlay = document.getElementById("quick-entry-overlay");
const quickEntryCloseBtn = document.getElementById("quick-entry-close-btn");
const qeTabBtns = document.querySelectorAll(".qe-tab-btn");

const qeShoppingForm = document.getElementById("qe-shopping-form");
const qeShoppingName = document.getElementById("qe-shopping-name");
const qeShoppingQty = document.getElementById("qe-shopping-qty");
const qeShoppingCat = document.getElementById("qe-shopping-cat");

const quickExpenseForm = document.getElementById("quick-expense-form");
const qeVoiceBtn = document.getElementById("qe-voice-btn");
const qeVoiceBtnLabel = document.getElementById("qe-voice-btn-label");
const qeVoiceStatus = document.getElementById("qe-voice-status");
const quickExpenseFrequent = document.getElementById("quick-expense-frequent");
const quickExpenseDesc = document.getElementById("quick-expense-desc");
const quickExpenseAmount = document.getElementById("quick-expense-amount");
const quickAmountLabel = document.getElementById("quick-amount-label");
const quickExpenseCurrencySelect = document.getElementById("quick-expense-currency");
const quickFxConversionBox = document.getElementById("quick-fx-conversion-box");
const quickFxRatePrefix = document.getElementById("quick-fx-rate-prefix");
const quickFxRateInput = document.getElementById("quick-fx-rate-input");
const quickFxRefreshBtn = document.getElementById("quick-fx-refresh-btn");
const quickFxConvertedPreview = document.getElementById("quick-fx-converted-preview");
const quickFxRateMeta = document.getElementById("quick-fx-rate-meta");
const quickExpenseCategory = document.getElementById("quick-expense-category");
const quickExpenseQty = document.getElementById("quick-expense-qty");
const quickExpenseStoreSelect = document.getElementById("quick-expense-store-select");
const quickExpenseStore = document.getElementById("quick-expense-store");
const quickExpenseTagsSelectedEl = document.getElementById("quick-expense-tags-selected");
const quickExpenseTagsInput = document.getElementById("quick-expense-tags-input");
const quickExpenseTagsAddBtn = document.getElementById("quick-expense-tags-add-btn");
const quickExpenseTagsSuggestionsEl = document.getElementById("quick-expense-tags-suggestions");

const quickExpenseTagPicker = createExpenseTagPicker({
  selectedEl: quickExpenseTagsSelectedEl,
  inputEl: quickExpenseTagsInput,
  addBtnEl: quickExpenseTagsAddBtn,
  suggestionsEl: quickExpenseTagsSuggestionsEl,
});

const qeReminderForm = document.getElementById("qe-reminder-form");
const qeReminderTitle = document.getElementById("qe-reminder-title");
const qeReminderType = document.getElementById("qe-reminder-type");
const qeReminderCategory = document.getElementById("qe-reminder-category");
const qeReminderDate = document.getElementById("qe-reminder-date");
const qeReminderTime = document.getElementById("qe-reminder-time");
const qeReminderAmount = document.getElementById("qe-reminder-amount");
const qeReminderRecurrence = document.getElementById("qe-reminder-recurrence");
const qeReminderPriority = document.getElementById("qe-reminder-priority");
const qeReminderNote = document.getElementById("qe-reminder-note");

const qeNoteForm = document.getElementById("qe-note-form");
const qeNoteTitle = document.getElementById("qe-note-title");
const qeNoteCategory = document.getElementById("qe-note-category");
const qeNoteComposerMount = document.getElementById("qe-note-composer-mount");
const qeNotePinned = document.getElementById("qe-note-pinned");

const qeNoteComposer = createNoteComposer({
  mountEl: qeNoteComposerMount,
  idPrefix: "qe-note",
});

function switchQuickEntryTab(tabKey) {
  const validTab = ["shopping", "expense", "reminder", "note"].includes(tabKey) ? tabKey : "expense";
  qeTabBtns.forEach((btn) => {
    const isMatch = btn.getAttribute("data-qe-tab") === validTab;
    btn.classList.toggle("active", isMatch);
    btn.setAttribute("aria-selected", isMatch ? "true" : "false");
  });

  if (qeShoppingForm) qeShoppingForm.style.display = validTab === "shopping" ? "block" : "none";
  if (quickExpenseForm) quickExpenseForm.style.display = validTab === "expense" ? "block" : "none";
  if (qeReminderForm) qeReminderForm.style.display = validTab === "reminder" ? "block" : "none";
  if (qeNoteForm) qeNoteForm.style.display = validTab === "note" ? "block" : "none";

  if (validTab !== "expense") {
    stopQuickExpenseVoiceDictation();
  }

  setTimeout(() => {
    if (validTab === "shopping" && qeShoppingName) qeShoppingName.focus();
    else if (validTab === "expense" && quickExpenseDesc) quickExpenseDesc.focus();
    else if (validTab === "reminder" && qeReminderTitle) qeReminderTitle.focus();
    else if (validTab === "note" && qeNoteTitle) qeNoteTitle.focus();
  }, 50);
}

qeTabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    switchQuickEntryTab(btn.getAttribute("data-qe-tab"));
  });
});

function getDefaultQuickEntryTabForCurrentView() {
  if (tabShoppingView && tabShoppingView.classList.contains("active")) return "shopping";
  if (tabRemindersView && tabRemindersView.classList.contains("active")) return "reminder";
  if (tabNotesView && tabNotesView.classList.contains("active")) return "note";
  return "expense";
}

function openQuickEntryOverlay(defaultTab) {
  if (!quickEntryOverlay) return;

  stopQuickExpenseVoiceDictation();
  resetQuickExpenseVoiceUI();

  if (qeShoppingForm) qeShoppingForm.reset();
  if (quickExpenseForm) quickExpenseForm.reset();
  if (quickAmountCalc) quickAmountCalc.reset();
  if (quickCurrencyConverter) quickCurrencyConverter.reset();
  if (quickExpenseTagPicker) {
    quickExpenseTagPicker.refreshSuggestions();
    quickExpenseTagPicker.reset();
  }
  if (quickExpenseQty) quickExpenseQty.value = 1;
  if (quickExpenseFrequent) quickExpenseFrequent.value = "";
  setStoreFieldValue(quickExpenseStoreSelect, quickExpenseStore, null, "");

  if (qeReminderForm) qeReminderForm.reset();
  if (qeReminderType) qeReminderType.value = "Scadenza";
  if (qeReminderPriority) qeReminderPriority.value = "Normale";
  if (qeReminderRecurrence) qeReminderRecurrence.value = "Nessuna";

  if (qeNoteForm) qeNoteForm.reset();
  if (qeNoteCategory) qeNoteCategory.value = "Generale";
  if (qeNotePinned) qeNotePinned.checked = false;
  if (qeNoteComposer) qeNoteComposer.reset();

  quickEntryOverlay.style.display = "flex";
  switchQuickEntryTab(defaultTab || getDefaultQuickEntryTabForCurrentView());
}

function closeQuickEntryOverlay() {
  if (!quickEntryOverlay) return;
  stopQuickExpenseVoiceDictation();
  if (quickAmountCalc) quickAmountCalc.close();
  if (qeNoteComposer) qeNoteComposer.stopRecordingIfActive();
  quickEntryOverlay.style.display = "none";
}

if (fabQuickAdd) {
  fabQuickAdd.addEventListener("click", () => openQuickEntryOverlay());
}
if (quickEntryCloseBtn) {
  quickEntryCloseBtn.addEventListener("click", closeQuickEntryOverlay);
}
document.querySelectorAll(".qe-cancel-btn").forEach((btn) => {
  btn.addEventListener("click", closeQuickEntryOverlay);
});
if (quickEntryOverlay) {
  quickEntryOverlay.addEventListener("click", (e) => {
    if (e.target === quickEntryOverlay) closeQuickEntryOverlay();
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && quickEntryOverlay && quickEntryOverlay.style.display === "flex") {
    closeQuickEntryOverlay();
  }
});

if (qeShoppingForm) {
  qeShoppingForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = qeShoppingName.value.trim();
    if (!name) {
      showToast("Inserisci il nome dell'articolo.");
      return;
    }
    addShoppingItem(name, qeShoppingQty.value, qeShoppingCat.value);
    closeQuickEntryOverlay();
    showToast("Articolo aggiunto alla lista.");
  });
}

if (quickExpenseStoreSelect) {
  quickExpenseStoreSelect.addEventListener("change", function () {
    const val = this.value;
    if (val === CUSTOM_STORE_VALUE) {
      quickExpenseStore.style.display = "block";
      quickExpenseStore.value = "";
      quickExpenseStore.focus();
    } else {
      quickExpenseStore.style.display = "none";
      quickExpenseStore.value = "";
    }
  });
}

if (quickExpenseFrequent) {
  quickExpenseFrequent.addEventListener("change", function () {
    const idx = this.value;
    if (idx === "") return;
    const item = frequentItems[idx];
    if (item) {
      quickExpenseDesc.value = item.desc;
      quickExpenseCategory.value = item.cat || "Alimentari";
      setStoreFieldValue(quickExpenseStoreSelect, quickExpenseStore, null, item.store || "");
      quickExpenseQty.value = 1;
      quickExpenseAmount.value = "";
      if (quickAmountCalc) quickAmountCalc.reset();
      if (quickCurrencyConverter) quickCurrencyConverter.reset();
      quickExpenseAmount.focus();
    }
  });
}

if (quickExpenseForm) {
  quickExpenseForm.addEventListener("submit", function (e) {
    e.preventDefault();
    stopQuickExpenseVoiceDictation();

    const description = quickExpenseDesc.value.trim();
    const fxPayload = quickCurrencyConverter
      ? quickCurrencyConverter.getConversionPayload()
      : {
          amountEur: quickAmountCalc
            ? quickAmountCalc.getEvaluatedAmount()
            : evaluateMathExpression(quickExpenseAmount.value),
          originalCurrency: "EUR",
          originalAmount: null,
          exchangeRate: 1,
        };
    const amount = fxPayload ? fxPayload.amountEur : null;
    const category = quickExpenseCategory.value || "Alimentari";
    const quantity = parseInt(quickExpenseQty.value, 10) || 1;
    const store = getStoreFieldValue(quickExpenseStoreSelect, quickExpenseStore);
    const tags = registerExpenseTags(quickExpenseTagPicker ? quickExpenseTagPicker.getTags() : []);

    if (!description || amount === null || isNaN(amount) || amount <= 0) {
      showToast("Inserisci una descrizione e un importo valido!");
      return;
    }

    addFrequentStoreIfNew(store);

    const alreadyExists = frequentItems.some(
      (item) => item.desc.toLowerCase() === description.toLowerCase()
    );
    if (!alreadyExists) {
      frequentItems.push({ desc: description, cat: category, store });
      saveFrequentItems();
      renderFrequentDropdowns();
    }

    const newExpense = {
      id: Date.now(),
      description,
      quantity,
      store,
      amount,
      category,
      tags,
      date: new Date().toLocaleDateString("it-IT"),
    };
    if (fxPayload && fxPayload.originalCurrency && fxPayload.originalCurrency !== "EUR") {
      newExpense.originalCurrency = fxPayload.originalCurrency;
      newExpense.originalAmount = fxPayload.originalAmount;
      newExpense.exchangeRate = fxPayload.exchangeRate;
    }

    expenses.unshift(newExpense);
    saveExpenses();

    expenseHistory.unshift(newExpense);
    saveExpenseHistory();

    if (mainExpenseTagPicker) mainExpenseTagPicker.refreshSuggestions();
    renderExpenses();
    if (tabReportsView.classList.contains("active")) {
      renderReports();
    }

    closeQuickEntryOverlay();
    const budgetWarningMsg =
      typeof getCategoryBudgetAlertMessage === "function"
        ? getCategoryBudgetAlertMessage(category)
        : "";
    showToast(
      budgetWarningMsg ||
        (fxPayload && fxPayload.originalCurrency !== "EUR"
          ? `Spesa convertita (${fxPayload.originalAmount.toFixed(2)} ${fxPayload.originalCurrency} → € ${amount.toFixed(2)}) e salvata.`
          : "Spesa salvata nel registro.")
    );
  });
}

// ==============================================================================
// 13A. DETTATURA VOCALE SPESA RAPIDA (WEB SPEECH API)
// ==============================================================================
const SpeechRecognitionCtor =
  typeof window !== "undefined"
    ? window.SpeechRecognition || window.webkitSpeechRecognition || null
    : null;

let quickVoiceRecognition = null;
let isQuickVoiceListening = false;
let quickVoiceAbortSilent = false;

const IT_UNITS = {
  zero: 0,
  un: 1,
  uno: 1,
  una: 1,
  due: 2,
  tre: 3,
  quattro: 4,
  cinque: 5,
  sei: 6,
  sette: 7,
  otto: 8,
  nove: 9,
  dieci: 10,
  undici: 11,
  dodici: 12,
  tredici: 13,
  quattordici: 14,
  quindici: 15,
  sedici: 16,
  diciassette: 17,
  diciotto: 18,
  diciannove: 19,
};

const IT_TENS = {
  venti: 20,
  vent: 20,
  trenta: 30,
  trent: 30,
  quaranta: 40,
  quarant: 40,
  cinquanta: 50,
  cinquant: 50,
  sessanta: 60,
  sessant: 60,
  settanta: 70,
  settant: 70,
  ottanta: 80,
  ottant: 80,
  novanta: 90,
  novant: 90,
};

function parseSingleItalianNumberToken(token) {
  if (!token) return null;
  const clean = token
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (Object.prototype.hasOwnProperty.call(IT_UNITS, clean)) {
    return IT_UNITS[clean];
  }
  if (clean === "cento") return 100;
  if (clean === "mille") return 1000;

  let working = clean;
  let total = 0;

  if (working.endsWith("mila") && working.length > 4) {
    const mult = parseSingleItalianNumberToken(working.slice(0, -4));
    if (mult !== null) return mult * 1000;
  }

  const hundredIdx = working.indexOf("cento");
  if (hundredIdx !== -1) {
    const prefix = working.slice(0, hundredIdx);
    const mult = prefix ? parseSingleItalianNumberToken(prefix) : 1;
    if (mult === null) return null;
    total += mult * 100;
    working = working.slice(hundredIdx + 5);
    if (!working) return total;
  }

  if (Object.prototype.hasOwnProperty.call(IT_UNITS, working)) {
    return total + IT_UNITS[working];
  }
  if (Object.prototype.hasOwnProperty.call(IT_TENS, working) && !working.endsWith("t") && !working.endsWith("n")) {
    return total + IT_TENS[working];
  }

  for (const [tensKey, tensVal] of Object.entries(IT_TENS)) {
    if (working.startsWith(tensKey)) {
      const rest = working.slice(tensKey.length);
      if (!rest && tensKey.length > 4) return total + tensVal;
      if (Object.prototype.hasOwnProperty.call(IT_UNITS, rest) && IT_UNITS[rest] >= 1 && IT_UNITS[rest] <= 9) {
        return total + tensVal + IT_UNITS[rest];
      }
    }
  }

  return null;
}

function normalizeSpokenItalianNumbers(text) {
  const words = text.split(/\s+/);
  const converted = [];
  const currencyContextWords = new Set([
    "euro", "eur", "€", "centesimi", "centesimo", "cent", "e",
    "dollaro", "dollari", "usd", "$",
    "sterlina", "sterline", "gbp", "£",
    "franco", "franchi", "chf",
    "yen", "jpy", "¥",
    "corona", "corone", "sek", "nok", "dkk", "czk",
    "zloty", "pln", "fiorini", "huf", "ron",
    "try", "₺", "yuan", "cny", "rupia", "rupie", "inr", "₹",
    "real", "reais", "brl", "peso", "pesos", "mxn", "dirham", "aed",
  ]);

  for (let i = 0; i < words.length; i += 1) {
    const rawWord = words[i];
    const cleanWord = rawWord.toLowerCase().replace(/^[^a-zàèéìòù]+|[^a-zàèéìòù]+$/gi, "");
    const nextClean = (words[i + 1] || "").toLowerCase().replace(/[^a-zàèéìòù€$£¥₹₺]/gi, "");
    const prevClean = (words[i - 1] || "").toLowerCase().replace(/[^a-zàèéìòù€$£¥₹₺]/gi, "");
    const numVal = parseSingleItalianNumberToken(cleanWord);

    if (numVal !== null) {
      const isArticleOne = ["un", "uno", "una"].includes(cleanWord);
      const hasCurrencyContext =
        currencyContextWords.has(nextClean) || currencyContextWords.has(prevClean);

      if (!isArticleOne || hasCurrencyContext) {
        if (hasCurrencyContext || numVal >= 10 || i === words.length - 1) {
          converted.push(String(numVal));
          continue;
        }
      }
    }
    converted.push(rawWord);
  }

  return converted.join(" ");
}

const SPOKEN_CURRENCY_MATCHERS = [
  { code: "CAD", regex: /\b(?:dollari?\s+canades[ie]|dollaro\s+canadese|cad)\b/i },
  { code: "AUD", regex: /\b(?:dollari?\s+australian[ie]|dollaro\s+australiano|aud)\b/i },
  { code: "CHF", regex: /\b(?:franch[ie]\s+svizzer[io]|franco\s+svizzero|franch[ie]|franco|chf)\b/i },
  { code: "GBP", regex: /\b(?:sterlin[ae]|gbp|pounds?)\b|£/i },
  { code: "JPY", regex: /\b(?:yen|jpy)\b|¥/i },
  { code: "SEK", regex: /\b(?:coron[ae]\s+svedes[ie]|sek)\b/i },
  { code: "NOK", regex: /\b(?:coron[ae]\s+norveges[ie]|nok)\b/i },
  { code: "DKK", regex: /\b(?:coron[ae]\s+danes[ie]|dkk)\b/i },
  { code: "CZK", regex: /\b(?:coron[ae]\s+cech[ae]|czk)\b/i },
  { code: "PLN", regex: /\b(?:zloty|pln)\b/i },
  { code: "HUF", regex: /\b(?:fiorin[io]|huf)\b/i },
  { code: "RON", regex: /\b(?:lei\s+romen[io]|ron)\b/i },
  { code: "TRY", regex: /\b(?:lir[ae]\s+turch[ae]|try)\b|₺/i },
  { code: "BRL", regex: /\b(?:reais|real\s+brasilian[io]|brl)\b/i },
  { code: "MXN", regex: /\b(?:pesos?\s+messican[io]|mxn)\b/i },
  { code: "CNY", regex: /\b(?:yuan|renminbi|cny)\b/i },
  { code: "INR", regex: /\b(?:rupi[ae]|inr)\b|₹/i },
  { code: "AED", regex: /\b(?:dirham|aed)\b/i },
  { code: "USD", regex: /\b(?:dollari?\s+american[io]|dollaro\s+americano|dollar[io]|usd)\b|\$/i },
  { code: "EUR", regex: /\b(?:euro|eur)\b|€/i },
];

function detectSpokenCurrency(text) {
  for (const matcher of SPOKEN_CURRENCY_MATCHERS) {
    if (matcher.regex.test(text)) {
      return matcher.code;
    }
  }
  return "EUR";
}

function parseSpokenExpense(rawTranscript) {
  const original = String(rawTranscript || "").replace(/\s+/g, " ").trim();
  if (!original) {
    return { amount: null, description: "", tags: [], currency: "EUR" };
  }

  // Estrai eventuali tag parlati ("#lavoro" oppure "hashtag lavoro")
  const extractedTags = [];
  let textWithoutTags = original
    .replace(/(?:^|\s)(?:#|hashtag\s+)([a-z0-9àèéìòù_-]+)/gi, (_, tagWord) => {
      const norm = normalizeExpenseTag(tagWord);
      if (norm && !extractedTags.includes(norm)) {
        extractedTags.push(norm);
      }
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();

  const normalized = normalizeSpokenItalianNumbers(textWithoutTags);
  const currency = detectSpokenCurrency(normalized);
  let amount = null;
  let matchedSpan = null;

  const spokenCurrencyToken =
    "(?:€|\\$|£|¥|₹|₺|euro|eur|dollar[io](?:\\s+(?:american[io]|canades[ie]|australian[ie]))?|usd|cad|aud|sterlin[ae]|gbp|pounds?|franch[ie](?:\\s+svizzer[io])?|franco(?:\\s+svizzero)?|chf|yen|jpy|coron[ae](?:\\s+(?:svedes[ie]|norveges[ie]|danes[ie]|cech[ae]))?|sek|nok|dkk|czk|zloty|pln|fiorin[io]|huf|lei\\s+romen[io]|ron|lir[ae]\\s+turch[ae]|try|reais|real\\s+brasilian[io]|brl|pesos?\\s+messican[io]|mxn|yuan|renminbi|cny|rupi[ae]|inr|dirham|aed)";

  // 1. Es: "12 euro e 50", "12 dollari e 50", "12 £ 50"
  const currencyAndCentsRe = new RegExp(
    `(\\d+(?:[.,]\\d{1,2})?)\\s*${spokenCurrencyToken}\\s*(?:e\\s*)?(\\d{1,2})\\s*(centesim[io]|cent)?\\b`,
    "i"
  );
  let m = currencyAndCentsRe.exec(normalized);
  if (m) {
    const whole = parseFloat(m[1].replace(",", "."));
    const centsRaw = m[2];
    const hasCentWord = Boolean(m[3]);
    const centsVal =
      hasCentWord || centsRaw.length === 2
        ? parseInt(centsRaw, 10) / 100
        : parseInt(centsRaw, 10) / 10;
    const candidate = whole + centsVal;
    if (Number.isFinite(candidate) && candidate > 0) {
      amount = Math.round(candidate * 100) / 100;
      matchedSpan = { start: m.index, end: m.index + m[0].length };
    }
  }

  // 2. Es: "3 e 20", "12 e 50 dollari"
  if (amount === null) {
    const shortCentsRe = new RegExp(
      `\\b(\\d+)\\s+e\\s+(\\d{1,2})(?:\\s*(?:${spokenCurrencyToken}|centesim[io]|cent))?(?=\\s|$)`,
      "i"
    );
    m = shortCentsRe.exec(normalized);
    if (m) {
      const whole = parseInt(m[1], 10);
      const centsRaw = m[2];
      const centsVal = centsRaw.length === 2 ? parseInt(centsRaw, 10) / 100 : parseInt(centsRaw, 10) / 10;
      const candidate = whole + centsVal;
      if (Number.isFinite(candidate) && candidate > 0) {
        amount = Math.round(candidate * 100) / 100;
        matchedSpan = { start: m.index, end: m.index + m[0].length };
      }
    }
  }

  // 3. Es: "50 centesimi", "90 cent"
  if (amount === null) {
    const centsOnlyRe = /\b(\d{1,3})\s*(?:centesim[io]|cent)\b/i;
    m = centsOnlyRe.exec(normalized);
    if (m) {
      const candidate = parseInt(m[1], 10) / 100;
      if (Number.isFinite(candidate) && candidate > 0) {
        amount = Math.round(candidate * 100) / 100;
        matchedSpan = { start: m.index, end: m.index + m[0].length };
      }
    }
  }

  // 4. Es: "$ 12,50", "12,50 dollari", "25 sterline"
  if (amount === null) {
    const currencyNumberRe = new RegExp(
      `(?:(?:€|\\$|£|¥|₹|₺)\\s*(\\d+(?:[.,]\\d{1,2})?))|(?:(\\d+(?:[.,]\\d{1,2})?)\\s*${spokenCurrencyToken})`,
      "i"
    );
    m = currencyNumberRe.exec(normalized);
    if (m) {
      const numStr = m[1] || m[2];
      const candidate = parseFloat(numStr.replace(",", "."));
      if (Number.isFinite(candidate) && candidate > 0) {
        amount = Math.round(candidate * 100) / 100;
        matchedSpan = { start: m.index, end: m.index + m[0].length };
      }
    }
  }

  // 5. Fallback senza parola valuta: preferisci decimali (es. "45,80") o ultimo numero
  if (amount === null) {
    const decimalMatches = [...normalized.matchAll(/\b(\d+[.,]\d{1,2})\b/g)];
    if (decimalMatches.length > 0) {
      const lastDec = decimalMatches[decimalMatches.length - 1];
      const candidate = parseFloat(lastDec[1].replace(",", "."));
      if (Number.isFinite(candidate) && candidate > 0) {
        amount = Math.round(candidate * 100) / 100;
        matchedSpan = { start: lastDec.index, end: lastDec.index + lastDec[0].length };
      }
    } else {
      const intMatches = [...normalized.matchAll(/\b(\d+)\b/g)];
      if (intMatches.length > 0) {
        const lastInt = intMatches[intMatches.length - 1];
        const candidate = parseInt(lastInt[1], 10);
        if (Number.isFinite(candidate) && candidate > 0) {
          amount = candidate;
          matchedSpan = { start: lastInt.index, end: lastInt.index + lastInt[0].length };
        }
      }
    }
  }

  let descPart = normalized;
  if (matchedSpan) {
    descPart = `${normalized.slice(0, matchedSpan.start)} ${normalized.slice(matchedSpan.end)}`;
  }

  SPOKEN_CURRENCY_MATCHERS.forEach((matcher) => {
    descPart = descPart.replace(new RegExp(matcher.regex.source, "gi"), " ");
  });

  descPart = descPart
    .replace(/\bcentesim[io]\b|\bcent\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—,:;.]+|[-–—,:;.]+$/g, "")
    .replace(/^(?:per|di|da|a|con)\s+/i, "")
    .replace(/\s+(?:per|di|da|e|con)$/i, "")
    .trim();

  if (descPart) {
    descPart = descPart.charAt(0).toUpperCase() + descPart.slice(1);
  }

  return { amount, description: descPart, tags: extractedTags, currency };
}

function setQuickExpenseVoiceStatus(type, htmlContent) {
  if (!qeVoiceStatus) return;
  qeVoiceStatus.className = "qe-voice-status";
  if (!htmlContent) {
    qeVoiceStatus.style.display = "none";
    qeVoiceStatus.innerHTML = "";
    return;
  }
  if (type) {
    qeVoiceStatus.classList.add(type);
  }
  qeVoiceStatus.innerHTML = htmlContent;
  qeVoiceStatus.style.display = "block";
}

function resetQuickExpenseVoiceUI() {
  isQuickVoiceListening = false;
  if (qeVoiceBtn) {
    qeVoiceBtn.classList.remove("is-recording");
    qeVoiceBtn.setAttribute("aria-pressed", "false");
    if (!SpeechRecognitionCtor) {
      qeVoiceBtn.classList.add("is-unsupported");
    }
  }
  if (qeVoiceBtnLabel) {
    qeVoiceBtnLabel.textContent = SpeechRecognitionCtor
      ? 'Detta spesa (es. "Caffè 1 euro e 50")'
      : "Dettatura vocale non supportata su questo browser";
  }
  setQuickExpenseVoiceStatus("", "");
}

function stopQuickExpenseVoiceDictation() {
  if (quickVoiceRecognition && isQuickVoiceListening) {
    quickVoiceAbortSilent = true;
    try {
      quickVoiceRecognition.stop();
    } catch {
      // ignore stop errors
    }
  }
  isQuickVoiceListening = false;
  if (qeVoiceBtn) {
    qeVoiceBtn.classList.remove("is-recording");
    qeVoiceBtn.setAttribute("aria-pressed", "false");
  }
  if (qeVoiceBtnLabel && SpeechRecognitionCtor) {
    qeVoiceBtnLabel.textContent = 'Detta spesa (es. "Caffè 1 euro e 50")';
  }
}

function applySpokenExpenseToForm(transcript) {
  const { amount, description, tags, currency } = parseSpokenExpense(transcript);
  const activeCurrency = currency || "EUR";

  if (quickCurrencyConverter) {
    quickCurrencyConverter.setCurrency(activeCurrency);
  } else if (quickExpenseCurrencySelect) {
    quickExpenseCurrencySelect.value = activeCurrency;
  }

  if (description && quickExpenseDesc) {
    quickExpenseDesc.value = description;
    const freqMatch = frequentItems.find(
      (item) => item.desc.toLowerCase() === description.toLowerCase()
    );
    if (freqMatch) {
      if (quickExpenseCategory && freqMatch.cat) {
        quickExpenseCategory.value = freqMatch.cat;
      }
      if (freqMatch.store) {
        setStoreFieldValue(quickExpenseStoreSelect, quickExpenseStore, null, freqMatch.store);
      }
    }
  }

  if (Array.isArray(tags) && tags.length > 0 && quickExpenseTagPicker) {
    registerExpenseTags(tags);
    quickExpenseTagPicker.setTags(tags);
  }

  if (amount !== null && amount > 0 && quickExpenseAmount) {
    quickExpenseAmount.value = amount.toFixed(2);
    quickExpenseAmount.dispatchEvent(new Event("input", { bubbles: true }));
  }

  const symbol = getCurrencySymbol(activeCurrency);
  const eurEstimate =
    amount !== null && activeCurrency !== "EUR"
      ? ` (≈ € ${roundCurrency2(amount * getRateToEur(activeCurrency)).toFixed(2)})`
      : "";
  const formattedAmt =
    amount !== null
      ? `${escapeHtml(symbol)} ${amount.toFixed(2)}${activeCurrency !== "EUR" ? ` ${escapeHtml(activeCurrency)}` : ""}${eurEstimate}`
      : "";

  const tagsNote = tags && tags.length > 0 ? ` · ${escapeHtml(tags.join(" "))}` : "";
  const safeRaw = escapeHtml(transcript);
  if (description && amount !== null) {
    setQuickExpenseVoiceStatus(
      "is-success",
      `🗣️ "<em>${safeRaw}</em>"<br>✓ Compilato: <strong>${escapeHtml(description)}</strong> · <strong>${formattedAmt}</strong>${tagsNote}`
    );
    showToast("Spesa compilata dalla dettatura!");
  } else if (description) {
    setQuickExpenseVoiceStatus(
      "is-warning",
      `🗣️ "<em>${safeRaw}</em>"<br>✓ Descrizione compilata: <strong>${escapeHtml(description)}</strong>${tagsNote}. Inserisci o detta l'importo.`
    );
    if (quickExpenseAmount) quickExpenseAmount.focus();
  } else if (amount !== null) {
    setQuickExpenseVoiceStatus(
      "is-warning",
      `🗣️ "<em>${safeRaw}</em>"<br>✓ Importo compilato: <strong>${formattedAmt}</strong>${tagsNote}. Inserisci la descrizione.`
    );
    if (quickExpenseDesc) quickExpenseDesc.focus();
  } else {
    setQuickExpenseVoiceStatus(
      "is-warning",
      `🗣️ "<em>${safeRaw}</em>"<br>Non ho riconosciuto descrizione o importo. Riprova dicendo es. "Pane 2 euro e 50".`
    );
  }
}

function startQuickExpenseVoiceDictation() {
  if (!SpeechRecognitionCtor) {
    setQuickExpenseVoiceStatus(
      "is-warning",
      "Il tuo browser non supporta la Web Speech API per il riconoscimento vocale (prova Chrome, Edge o Safari)."
    );
    showToast("Riconoscimento vocale non supportato su questo browser.");
    return;
  }

  if (isQuickVoiceListening) {
    stopQuickExpenseVoiceDictation();
    setQuickExpenseVoiceStatus("", "");
    return;
  }

  try {
    const recognition = new SpeechRecognitionCtor();
    quickVoiceRecognition = recognition;
    quickVoiceAbortSilent = false;

    recognition.lang = "it-IT";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    let finalTranscript = "";
    let latestInterim = "";

    recognition.onstart = () => {
      isQuickVoiceListening = true;
      if (qeVoiceBtn) {
        qeVoiceBtn.classList.add("is-recording");
        qeVoiceBtn.setAttribute("aria-pressed", "true");
      }
      if (qeVoiceBtnLabel) {
        qeVoiceBtnLabel.textContent = "In ascolto... Tocca per fermare";
      }
      setQuickExpenseVoiceStatus(
        "is-listening",
        "🎙️ Sto ascoltando... Dì la spesa e l'importo (es. <em>Caffè 1 euro e 50</em>)."
      );
    };

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          finalTranscript += `${txt} `;
        } else {
          interim += txt;
        }
      }
      latestInterim = interim.trim();
      const previewText = (finalTranscript + interim).trim();
      if (previewText) {
        setQuickExpenseVoiceStatus(
          "is-listening",
          `🎙️ Sto ascoltando: "<em>${escapeHtml(previewText)}</em>"`
        );
      }
    };

    recognition.onerror = (event) => {
      isQuickVoiceListening = false;
      if (qeVoiceBtn) {
        qeVoiceBtn.classList.remove("is-recording");
        qeVoiceBtn.setAttribute("aria-pressed", "false");
      }
      if (qeVoiceBtnLabel) {
        qeVoiceBtnLabel.textContent = 'Detta spesa (es. "Caffè 1 euro e 50")';
      }

      if (quickVoiceAbortSilent && event.error === "aborted") {
        return;
      }

      let errorMsg = "Errore durante il riconoscimento vocale. Riprova.";
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        errorMsg = "Permesso microfono negato. Consenti l'uso del microfono nelle impostazioni del browser.";
      } else if (event.error === "no-speech") {
        errorMsg = "Nessuna voce rilevata. Riprova parlando vicino al microfono.";
      } else if (event.error === "audio-capture") {
        errorMsg = "Nessun microfono rilevato sul dispositivo.";
      } else if (event.error === "network") {
        errorMsg = "Connessione di rete necessaria per il riconoscimento vocale.";
      }
      setQuickExpenseVoiceStatus("is-warning", `⚠️ ${escapeHtml(errorMsg)}`);
    };

    recognition.onend = () => {
      const wasSilentAbort = quickVoiceAbortSilent;
      quickVoiceAbortSilent = false;
      isQuickVoiceListening = false;
      quickVoiceRecognition = null;

      if (qeVoiceBtn) {
        qeVoiceBtn.classList.remove("is-recording");
        qeVoiceBtn.setAttribute("aria-pressed", "false");
      }
      if (qeVoiceBtnLabel && SpeechRecognitionCtor) {
        qeVoiceBtnLabel.textContent = 'Detta spesa (es. "Caffè 1 euro e 50")';
      }

      if (wasSilentAbort) return;

      const spoken = (finalTranscript || latestInterim).trim();
      if (spoken) {
        applySpokenExpenseToForm(spoken);
      }
    };

    recognition.start();
  } catch {
    isQuickVoiceListening = false;
    setQuickExpenseVoiceStatus(
      "is-warning",
      "⚠️ Impossibile avviare il riconoscimento vocale su questo dispositivo."
    );
  }
}

if (qeVoiceBtn) {
  if (!SpeechRecognitionCtor) {
    qeVoiceBtn.classList.add("is-unsupported");
    if (qeVoiceBtnLabel) {
      qeVoiceBtnLabel.textContent = "Dettatura vocale non supportata su questo browser";
    }
  }
  qeVoiceBtn.addEventListener("click", startQuickExpenseVoiceDictation);
}

if (qeReminderForm) {
  qeReminderForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = qeReminderTitle.value.trim();
    if (!title) {
      showToast("Inserisci un titolo per la scadenza.");
      return;
    }
    const amountVal = parseFloat(qeReminderAmount.value);
    const newRem = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      title,
      type: qeReminderType.value || "Scadenza",
      category: qeReminderCategory.value || "Altro",
      dueDate: qeReminderDate.value || "",
      dueTime: qeReminderTime.value || "",
      priority: qeReminderPriority.value || "Normale",
      amount: !isNaN(amountVal) && amountVal > 0 ? amountVal : null,
      recurrence: qeReminderRecurrence.value || "Nessuna",
      note: qeReminderNote.value.trim(),
      completed: false,
      createdAt: Date.now(),
    };
    remindersList.unshift(newRem);
    saveReminders();
    renderReminders();
    checkAndTriggerDueNotifications();
    closeQuickEntryOverlay();
    showToast(`${newRem.type} salvata.`);
  });
}

if (qeNoteForm) {
  qeNoteForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = qeNoteTitle.value.trim();
    const compData = qeNoteComposer
      ? qeNoteComposer.getData()
      : { content: "", checklist: [], audioData: "", drawingData: "", imageData: "" };

    const hasAnyBody =
      Boolean(compData.content) ||
      compData.checklist.length > 0 ||
      Boolean(compData.audioData) ||
      Boolean(compData.drawingData) ||
      Boolean(compData.imageData);

    if (!title || !hasAnyBody) {
      showToast("Inserisci un titolo e almeno un contenuto (testo, elenco, audio, disegno o immagine).");
      return;
    }

    const now = Date.now();
    const prevList = [...notesList];
    const createdNote = {
      id: now + Math.floor(Math.random() * 1000),
      title,
      category: qeNoteCategory.value || "Generale",
      content: compData.content,
      checklist: compData.checklist,
      audioData: compData.audioData,
      drawingData: compData.drawingData,
      imageData: compData.imageData,
      pinned: Boolean(qeNotePinned.checked),
      createdAt: now,
      updatedAt: now,
    };
    notesList.unshift(createdNote);

    if (!saveNotes("upsert", createdNote)) {
      notesList = prevList;
      return;
    }

    renderNotes();
    closeQuickEntryOverlay();
    showToast("Nota salvata.");
  });
}

// ==============================================================================
// 13A. LIGHTBOX MEDIA NOTE & MODALE INSTALLAZIONE / DOWNLOAD APP (PWA)
// ==============================================================================
const mediaLightboxOverlay = document.getElementById("media-lightbox-overlay");
const mediaLightboxTitle = document.getElementById("media-lightbox-title");
const mediaLightboxImg = document.getElementById("media-lightbox-img");
const mediaLightboxClose = document.getElementById("media-lightbox-close");

window.openMediaLightbox = function (noteId, kind) {
  const note = notesList.find((n) => n.id === noteId);
  if (!note || !mediaLightboxOverlay || !mediaLightboxImg) return;
  const src = kind === "drawing" ? note.drawingData : note.imageData;
  if (!src) return;
  mediaLightboxTitle.textContent = `${note.title} — ${kind === "drawing" ? "Disegno" : "Immagine"}`;
  mediaLightboxImg.src = src;
  mediaLightboxOverlay.style.display = "flex";
};

function closeMediaLightbox() {
  if (!mediaLightboxOverlay) return;
  mediaLightboxOverlay.style.display = "none";
  if (mediaLightboxImg) mediaLightboxImg.removeAttribute("src");
}

if (mediaLightboxClose) mediaLightboxClose.addEventListener("click", closeMediaLightbox);
if (mediaLightboxOverlay) {
  mediaLightboxOverlay.addEventListener("click", (e) => {
    if (e.target === mediaLightboxOverlay) closeMediaLightbox();
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && mediaLightboxOverlay && mediaLightboxOverlay.style.display === "flex") {
    closeMediaLightbox();
  }
});

const btnInstallApp = document.getElementById("btn-install-app");
const appDownloadOverlay = document.getElementById("app-download-overlay");
const appDownloadCloseBtn = document.getElementById("app-download-close-btn");
const appDownloadDoneBtn = document.getElementById("app-download-done-btn");
const pwaNativeInstallBox = document.getElementById("pwa-native-install-box");
const btnTriggerPwaInstall = document.getElementById("btn-trigger-pwa-install");

let deferredInstallPrompt = null;

function isStandaloneMode() {
  return (
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
    window.navigator.standalone === true
  );
}

if (btnInstallApp && isStandaloneMode()) {
  btnInstallApp.style.display = "none";
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (pwaNativeInstallBox) pwaNativeInstallBox.style.display = "block";
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  if (pwaNativeInstallBox) pwaNativeInstallBox.style.display = "none";
  if (btnInstallApp) btnInstallApp.style.display = "none";
  closeAppDownloadOverlay();
  showToast("App installata sul dispositivo!");
});

function openAppDownloadOverlay() {
  if (!appDownloadOverlay) return;
  if (pwaNativeInstallBox) {
    pwaNativeInstallBox.style.display = deferredInstallPrompt ? "block" : "none";
  }
  appDownloadOverlay.style.display = "flex";
  prepareSingleFileOfflinePayload().catch(() => {});
  if (typeof runConnectionDiagnostics === "function") {
    runConnectionDiagnostics(false).catch(() => {});
  }
}

function closeAppDownloadOverlay() {
  if (!appDownloadOverlay) return;
  appDownloadOverlay.style.display = "none";
}

if (btnInstallApp) btnInstallApp.addEventListener("click", openAppDownloadOverlay);
if (appDownloadCloseBtn) appDownloadCloseBtn.addEventListener("click", closeAppDownloadOverlay);
if (appDownloadDoneBtn) appDownloadDoneBtn.addEventListener("click", closeAppDownloadOverlay);
if (appDownloadOverlay) {
  appDownloadOverlay.addEventListener("click", (e) => {
    if (e.target === appDownloadOverlay) closeAppDownloadOverlay();
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && appDownloadOverlay && appDownloadOverlay.style.display === "flex") {
    closeAppDownloadOverlay();
  }
});

const btnDownloadSingleFile = document.getElementById("btn-download-singlefile");
const btnModalDownloadSingleFile = document.getElementById("btn-modal-download-singlefile");
const btnModalCopySingleFile = document.getElementById("btn-modal-copy-singlefile");

let preparedSingleFileHtml = "";
let preparedSingleFileBlobUrl = "";
let preparedSingleFilePromise = null;

async function fetchLocalAssetTextWithCacheFallback(url, isHtml = false) {
  try {
    const res = await fetch(url, {
      cache: "default",
      credentials: "same-origin",
      redirect: "manual",
    });
    if (res.ok && res.type !== "opaqueredirect") {
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (isHtml || !ct.includes("text/html")) {
        return await res.text();
      }
    }
  } catch {}

  if (typeof caches !== "undefined") {
    try {
      const cached =
        (await caches.match(url)) ||
        (await caches.match(url, { ignoreSearch: true }));
      if (cached && cached.ok) {
        const ct = (cached.headers.get("content-type") || "").toLowerCase();
        if (isHtml || !ct.includes("text/html")) {
          return await cached.text();
        }
      }
    } catch {}
  }

  throw new Error(`Risorsa locale non disponibile: ${url}`);
}

async function buildSingleFileHtmlFromPage() {
  if (!isHttpProtocol()) {
    return "<!DOCTYPE html>\n" + document.documentElement.outerHTML;
  }

  const [htmlTextRaw, cssText, modulesBundleText, reportsBundleText, jsText] = await Promise.all([
    fetchLocalAssetTextWithCacheFallback("index.html", true),
    fetchLocalAssetTextWithCacheFallback(`style.css?v=${APP_ASSET_VERSION}`, false),
    fetchLocalAssetTextWithCacheFallback(`app-modules.bundle.js?v=${APP_ASSET_VERSION}`, false),
    fetchLocalAssetTextWithCacheFallback(`reports-chart.bundle.js?v=${APP_ASSET_VERSION}`, false),
    fetchLocalAssetTextWithCacheFallback(`app.js?v=${APP_ASSET_VERSION}`, false),
  ]);

  let htmlText = htmlTextRaw;
  const closeScriptTag = "</" + "script>";

  htmlText = htmlText.replace(
    /<link rel="stylesheet" href="style\.css[^"]*">/,
    () => `<style>\n${cssText}\n</style>`
  );
  htmlText = htmlText.replace(
    new RegExp(`<script src="app-modules\\.bundle\\.js[^"]*">${closeScriptTag}`),
    () => `<script>${modulesBundleText}${closeScriptTag}`
  );
  htmlText = htmlText.replace(
    new RegExp(`<script src="app\\.js[^"]*">${closeScriptTag}`),
    () => `<script>${reportsBundleText}${closeScriptTag}\n  <script>\n${jsText}\n${closeScriptTag}`
  );
  return htmlText;
}

function prepareSingleFileOfflinePayload() {
  if (preparedSingleFileHtml && preparedSingleFileBlobUrl) {
    return Promise.resolve({
      htmlContent: preparedSingleFileHtml,
      blobUrl: preparedSingleFileBlobUrl,
    });
  }
  if (preparedSingleFilePromise) return preparedSingleFilePromise;

  preparedSingleFilePromise = (async () => {
    let htmlContent = "";
    if (isHttpProtocol()) {
      try {
        const res = await fetch("spese.html", {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
        });
        if (res.ok && res.type !== "opaqueredirect") {
          const text = await res.text();
          if (text.includes("Gestore Spese") && text.includes("</html>")) {
            htmlContent = text;
          }
        }
      } catch {
        // fallback alla generazione lato browser sotto
      }

      if (!htmlContent && typeof caches !== "undefined") {
        try {
          const cached = await caches.match("spese.html", { ignoreSearch: true });
          if (cached && cached.ok) {
            const text = await cached.text();
            if (text.includes("Gestore Spese") && text.includes("</html>")) {
              htmlContent = text;
            }
          }
        } catch {}
      }
    }

    if (!htmlContent) {
      htmlContent = await buildSingleFileHtmlFromPage();
    }

    if (preparedSingleFileBlobUrl) {
      try {
        URL.revokeObjectURL(preparedSingleFileBlobUrl);
      } catch {}
    }
    const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
    preparedSingleFileHtml = htmlContent;
    preparedSingleFileBlobUrl = URL.createObjectURL(blob);
    return {
      htmlContent: preparedSingleFileHtml,
      blobUrl: preparedSingleFileBlobUrl,
    };
  })().finally(() => {
    preparedSingleFilePromise = null;
  });

  return preparedSingleFilePromise;
}

function triggerSyncBlobAnchorDownload(blobUrl) {
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = "spese.html";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function triggerSingleFileOfflineDownload(triggerBtn) {
  // Se il Blob è già pronto, eseguiamo il click in modo 100% sincrono dentro il gesto utente
  if (preparedSingleFileBlobUrl) {
    triggerSyncBlobAnchorDownload(preparedSingleFileBlobUrl);
    if (window.self !== window.top) {
      showToast('Download avviato! Se non parte nell\'anteprima, usa "Scarica in nuova scheda".');
    } else {
      showToast("File spese.html scaricato! Aprilo nel browser su PC o telefono.");
    }
    return;
  }

  const originalText = triggerBtn ? triggerBtn.textContent : "";
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "⏳ Preparazione spese.html...";
  }

  prepareSingleFileOfflinePayload()
    .then(({ blobUrl }) => {
      triggerSyncBlobAnchorDownload(blobUrl);
      if (window.self !== window.top) {
        showToast('Se il download non parte nell\'anteprima, usa "Scarica in nuova scheda".');
      } else {
        showToast("File spese.html scaricato! Aprilo nel browser su PC o telefono.");
      }
    })
    .catch(() => {
      showToast('Impossibile scaricare qui. Prova "Scarica in nuova scheda".');
    })
    .finally(() => {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = originalText;
      }
    });
}

if (btnDownloadSingleFile) {
  btnDownloadSingleFile.addEventListener("mouseenter", () => {
    prepareSingleFileOfflinePayload().catch(() => {});
  });
  btnDownloadSingleFile.addEventListener("click", () => {
    triggerSingleFileOfflineDownload(btnDownloadSingleFile);
    if (window.self !== window.top) {
      openAppDownloadOverlay();
    }
  });
}
if (btnModalDownloadSingleFile) {
  btnModalDownloadSingleFile.addEventListener("click", () =>
    triggerSingleFileOfflineDownload(btnModalDownloadSingleFile)
  );
}
if (btnModalCopySingleFile) {
  btnModalCopySingleFile.addEventListener("click", async () => {
    const originalText = btnModalCopySingleFile.textContent;
    btnModalCopySingleFile.disabled = true;
    btnModalCopySingleFile.textContent = "⏳ Copia in corso...";
    try {
      const { htmlContent } = await prepareSingleFileOfflinePayload();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(htmlContent);
      } else {
        const ta = document.createElement("textarea");
        ta.value = htmlContent;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast("Codice di spese.html copiato! Incollalo in un file e salvalo come spese.html.");
    } catch {
      showToast("Impossibile copiare automaticamente. Usa 'Scarica in nuova scheda'.");
    } finally {
      btnModalCopySingleFile.disabled = false;
      btnModalCopySingleFile.textContent = originalText;
    }
  });
}

if (btnTriggerPwaInstall) {
  btnTriggerPwaInstall.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === "accepted") {
        showToast("Installazione avviata!");
      }
    } catch {}
    deferredInstallPrompt = null;
    if (pwaNativeInstallBox) pwaNativeInstallBox.style.display = "none";
  });
}

if ("serviceWorker" in navigator && isHttpProtocol()) {
  window.addEventListener("load", async () => {
    try {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let swReloadTriggered = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController && !swReloadTriggered) {
          swReloadTriggered = true;
          window.location.reload();
        }
      });

      const reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
      if (reg && typeof reg.update === "function" && navigator.onLine) {
        reg.update().catch(() => {});
      }
      await requestPersistentStorageIfSupported();
      await hydrateNotesFromServiceWorkerCache();

      if (reg && reg.waiting) {
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
      }

      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            installing.postMessage({ type: "SKIP_WAITING" });
          }
        });
      });

      await navigator.serviceWorker.ready;
      syncNotesWithServiceWorker("sync");

      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && navigator.onLine) {
          reg.update().catch(() => {});
        }
      });
    } catch {}
  });
}

window.addEventListener("offline", () => {
  syncNotesWithServiceWorker("sync");
  showToast("Sei offline — App e note dinamiche attive dalla cache.");
});

window.addEventListener("online", () => {
  syncNotesWithServiceWorker("sync");
  sendMessageToServiceWorker({ type: "PREWARM_CACHES" });
  showToast("Connessione ripristinata — Cache offline sincronizzata.");
});

// ==============================================================================
// 13B. WIDGET CALCOLATRICE RAPIDA PER CAMPO IMPORTO
// ==============================================================================
function normalizeMathInput(raw) {
  return String(raw || "")
    .replace(/€/g, "")
    .replace(/\s+/g, "")
    .replace(/,/g, ".")
    .replace(/[×xX]/g, "*")
    .replace(/[÷:]/g, "/")
    .replace(/[−–—]/g, "-");
}

function hasMathOperators(raw) {
  const s = normalizeMathInput(raw);
  return /[+\-*/()]/.test(s.replace(/^[+-]/, ""));
}

function evaluateMathExpression(raw) {
  const s = normalizeMathInput(raw);
  if (!s) return null;

  // Tokenizza numeri, operatori e parentesi
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      let numStr = "";
      let dotCount = 0;
      while (i < s.length && ((s[i] >= "0" && s[i] <= "9") || s[i] === ".")) {
        if (s[i] === ".") {
          dotCount += 1;
          if (dotCount > 1) return null;
        }
        numStr += s[i];
        i += 1;
      }
      if (numStr === ".") return null;
      const numVal = parseFloat(numStr);
      if (!Number.isFinite(numVal)) return null;
      tokens.push({ type: "num", value: numVal });
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "(" || ch === ")") {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }
    return null;
  }

  if (tokens.length === 0) return null;

  let pos = 0;
  function peek() {
    return tokens[pos] || null;
  }
  function consume() {
    return tokens[pos++];
  }

  function parseExpression() {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() && peek().type === "op" && (peek().value === "*" || peek().value === "/")) {
      const op = consume().value;
      const right = parseFactor();
      if (right === null) return null;
      if (op === "/") {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor() {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === "op" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const inner = parseFactor();
      if (inner === null) return null;
      return tok.value === "-" ? -inner : inner;
    }
    if (tok.type === "op" && tok.value === "(") {
      consume();
      const inner = parseExpression();
      if (inner === null) return null;
      if (!peek() || peek().type !== "op" || peek().value !== ")") return null;
      consume();
      return inner;
    }
    if (tok.type === "num") {
      consume();
      return tok.value;
    }
    return null;
  }

  const result = parseExpression();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round((result + Number.EPSILON) * 100) / 100;
}

function evaluateMathPreview(raw) {
  let s = normalizeMathInput(raw);
  if (!s) return null;
  s = s.replace(/[+\-*/.]+$/, "");
  if (!s) return null;
  return evaluateMathExpression(s);
}

function formatExprDisplay(expr) {
  if (!expr) return "0";
  return expr
    .replace(/\*/g, " × ")
    .replace(/\//g, " ÷ ")
    .replace(/\+/g, " + ")
    .replace(/-/g, " − ")
    .replace(/\s+/g, " ")
    .trim();
}

function attachAmountCalculator({
  inputEl,
  previewEl,
  toggleBtn,
  widgetEl,
  getSymbol = () => "€",
  onValueChange = null,
}) {
  if (!inputEl || !toggleBtn || !widgetEl) return null;

  const wrapEl = inputEl.closest(".amount-input-wrap");
  let isOpen = false;
  let expr = "";
  let justEvaluated = false;

  widgetEl.innerHTML = `
    <div class="calc-display">
      <div class="calc-expr">0</div>
      <div class="calc-result">€ 0.00</div>
    </div>
    <div class="calc-grid">
      <button type="button" class="calc-btn calc-btn-clear" data-calc-action="clear" title="Azzera">C</button>
      <button type="button" class="calc-btn" data-calc-action="backspace" title="Cancella ultimo carattere">⌫</button>
      <button type="button" class="calc-btn calc-btn-op" data-calc-val="/">÷</button>
      <button type="button" class="calc-btn calc-btn-op" data-calc-val="*">×</button>

      <button type="button" class="calc-btn" data-calc-val="7">7</button>
      <button type="button" class="calc-btn" data-calc-val="8">8</button>
      <button type="button" class="calc-btn" data-calc-val="9">9</button>
      <button type="button" class="calc-btn calc-btn-op" data-calc-val="-">−</button>

      <button type="button" class="calc-btn" data-calc-val="4">4</button>
      <button type="button" class="calc-btn" data-calc-val="5">5</button>
      <button type="button" class="calc-btn" data-calc-val="6">6</button>
      <button type="button" class="calc-btn calc-btn-op" data-calc-val="+">+</button>

      <button type="button" class="calc-btn" data-calc-val="1">1</button>
      <button type="button" class="calc-btn" data-calc-val="2">2</button>
      <button type="button" class="calc-btn" data-calc-val="3">3</button>
      <button type="button" class="calc-btn calc-btn-eq" data-calc-action="equals" title="Calcola risultato">=</button>

      <button type="button" class="calc-btn" data-calc-val="0">0</button>
      <button type="button" class="calc-btn" data-calc-val=".">.</button>
      <button type="button" class="calc-btn" data-calc-val="00">00</button>
      <button type="button" class="calc-btn calc-btn-apply" data-calc-action="apply" title="Applica importo e chiudi">✓ Usa</button>
    </div>
  `;

  const exprDisplayEl = widgetEl.querySelector(".calc-expr");
  const resultDisplayEl = widgetEl.querySelector(".calc-result");

  function notifyChange() {
    if (typeof onValueChange === "function") {
      onValueChange();
    }
  }

  function updateInputPreview() {
    if (!previewEl) return;
    const raw = inputEl.value.trim();
    const sym = getSymbol() || "€";
    if (raw && hasMathOperators(raw)) {
      const val = evaluateMathPreview(raw);
      if (val !== null && val > 0) {
        previewEl.textContent = `= ${sym} ${val.toFixed(2)}`;
        previewEl.style.display = "inline-block";
        if (wrapEl) wrapEl.classList.add("has-preview");
        return;
      }
    }
    previewEl.style.display = "none";
    previewEl.textContent = "";
    if (wrapEl) wrapEl.classList.remove("has-preview");
  }

  function updateDisplay() {
    const sym = getSymbol() || "€";
    exprDisplayEl.textContent = formatExprDisplay(expr);
    const val = evaluateMathPreview(expr);
    resultDisplayEl.classList.remove("is-error");
    if (!expr) {
      resultDisplayEl.textContent = `${sym} 0.00`;
    } else if (val === null) {
      resultDisplayEl.textContent = "Espressione non valida";
      resultDisplayEl.classList.add("is-error");
    } else {
      resultDisplayEl.textContent = `${sym} ${val.toFixed(2)}`;
    }
  }

  function syncInputFromExpr(applyFormat) {
    const val = applyFormat ? evaluateMathExpression(expr) : evaluateMathPreview(expr);
    if (val !== null && val > 0) {
      inputEl.value = val.toFixed(2);
    } else if (!expr || (val !== null && val <= 0)) {
      inputEl.value = "";
    }
    updateInputPreview();
    notifyChange();
  }

  function appendToken(val) {
    const isOp = ["+", "-", "*", "/"].includes(val);
    if (justEvaluated && !isOp) {
      expr = "";
    }
    justEvaluated = false;

    if (isOp) {
      if (!expr) {
        if (val === "-") {
          expr = "-";
        }
        updateDisplay();
        return;
      }
      if (/[+\-*/]$/.test(expr)) {
        expr = expr.slice(0, -1) + val;
        updateDisplay();
        return;
      }
      expr += val;
      updateDisplay();
      return;
    }

    if (val === ".") {
      const parts = expr.split(/[+\-*/]/);
      const lastPart = parts[parts.length - 1] || "";
      if (lastPart.includes(".")) return;
      expr += lastPart === "" ? "0." : ".";
      updateDisplay();
      return;
    }

    if (val === "00") {
      const parts = expr.split(/[+\-*/]/);
      const lastPart = parts[parts.length - 1] || "";
      if (lastPart === "" || lastPart === "0") {
        if (lastPart === "") expr += "0";
        updateDisplay();
        syncInputFromExpr(false);
        return;
      }
    }

    expr += val;
    updateDisplay();
    syncInputFromExpr(false);
  }

  function runEquals() {
    if (!expr) return null;
    const val = evaluateMathExpression(expr);
    if (val === null) {
      showToast("Espressione non valida nella calcolatrice.");
      return null;
    }
    expr = val === 0 ? "" : String(val);
    justEvaluated = true;
    inputEl.value = val > 0 ? val.toFixed(2) : "";
    updateDisplay();
    updateInputPreview();
    notifyChange();
    return val;
  }

  function open() {
    isOpen = true;
    const existing = normalizeMathInput(inputEl.value.trim());
    expr = existing || "";
    justEvaluated = false;
    widgetEl.style.display = "flex";
    toggleBtn.classList.add("active");
    toggleBtn.setAttribute("aria-expanded", "true");
    updateDisplay();
  }

  function close() {
    isOpen = false;
    widgetEl.style.display = "none";
    toggleBtn.classList.remove("active");
    toggleBtn.setAttribute("aria-expanded", "false");
  }

  function reset() {
    expr = "";
    justEvaluated = false;
    updateDisplay();
    updateInputPreview();
    close();
  }

  toggleBtn.addEventListener("click", () => {
    if (isOpen) {
      close();
    } else {
      open();
    }
  });

  widgetEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-calc-val], button[data-calc-action]");
    if (!btn) return;

    const val = btn.getAttribute("data-calc-val");
    const action = btn.getAttribute("data-calc-action");

    if (val !== null) {
      appendToken(val);
      return;
    }

    if (action === "clear") {
      expr = "";
      justEvaluated = false;
      inputEl.value = "";
      updateDisplay();
      updateInputPreview();
      notifyChange();
    } else if (action === "backspace") {
      justEvaluated = false;
      expr = expr.slice(0, -1);
      updateDisplay();
      syncInputFromExpr(false);
    } else if (action === "equals") {
      runEquals();
    } else if (action === "apply") {
      const computed = evaluateMathPreview(expr);
      if (computed === null || computed <= 0) {
        if (!expr) {
          close();
          inputEl.focus();
        } else {
          showToast("Inserisci un importo maggiore di 0.");
        }
        return;
      }
      inputEl.value = computed.toFixed(2);
      expr = String(computed);
      justEvaluated = true;
      updateInputPreview();
      notifyChange();
      close();
      inputEl.focus();
    }
  });

  inputEl.addEventListener("input", () => {
    updateInputPreview();
    if (isOpen) {
      expr = normalizeMathInput(inputEl.value);
      justEvaluated = false;
      updateDisplay();
    }
    notifyChange();
  });

  inputEl.addEventListener("keydown", (e) => {
    if ((e.key === "=" || e.key === "Enter") && hasMathOperators(inputEl.value)) {
      const val = evaluateMathExpression(inputEl.value);
      if (val !== null && val > 0) {
        e.preventDefault();
        inputEl.value = val.toFixed(2);
        expr = String(val);
        justEvaluated = true;
        updateInputPreview();
        if (isOpen) updateDisplay();
        notifyChange();
      } else if (e.key === "=") {
        e.preventDefault();
      }
    }
  });

  inputEl.addEventListener("blur", () => {
    if (hasMathOperators(inputEl.value)) {
      const val = evaluateMathExpression(inputEl.value);
      if (val !== null && val > 0) {
        inputEl.value = val.toFixed(2);
        expr = String(val);
        updateInputPreview();
        if (isOpen) updateDisplay();
        notifyChange();
      }
    }
  });

  return {
    open,
    close,
    reset,
    refreshLabels() {
      updateDisplay();
      updateInputPreview();
    },
    getEvaluatedAmount() {
      const val = evaluateMathExpression(inputEl.value);
      if (val !== null && val > 0) {
        inputEl.value = val.toFixed(2);
        updateInputPreview();
      }
      return val;
    },
  };
}

function attachCurrencyConverter({
  currencySelectEl,
  amountInputEl,
  amountLabelEl,
  defaultLabelPrefix,
  fxBoxEl,
  ratePrefixEl,
  rateInputEl,
  refreshBtnEl,
  convertedPreviewEl,
  rateMetaEl,
  getCalcInstance,
}) {
  if (!currencySelectEl || !amountInputEl) return null;

  let customRateEdited = false;

  function populateOptions() {
    const current = currencySelectEl.value || "EUR";
    currencySelectEl.innerHTML = "";
    SUPPORTED_CURRENCIES.forEach((cur) => {
      const opt = document.createElement("option");
      opt.value = cur.code;
      opt.textContent = cur.symbol !== cur.code ? `${cur.code} (${cur.symbol})` : cur.code;
      currencySelectEl.appendChild(opt);
    });
    currencySelectEl.value = SUPPORTED_CURRENCIES.some((c) => c.code === current) ? current : "EUR";
  }
  populateOptions();

  function getActiveCurrency() {
    return (currencySelectEl.value || "EUR").toUpperCase();
  }

  function getEffectiveRateToEur() {
    const cur = getActiveCurrency();
    if (cur === "EUR") return 1;
    if (rateInputEl) {
      const parsed = parseFloat(String(rateInputEl.value || "").replace(",", "."));
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    return getRateToEur(cur);
  }

  function syncRateInputFromState() {
    if (!rateInputEl) return;
    const cur = getActiveCurrency();
    if (cur === "EUR") {
      rateInputEl.value = "1.0000";
      return;
    }
    const rate = getRateToEur(cur);
    rateInputEl.value = rate >= 0.01 ? rate.toFixed(4) : rate.toFixed(6);
  }

  function updateMetaText() {
    if (!rateMetaEl) return;
    const cur = getActiveCurrency();
    if (cur === "EUR") {
      rateMetaEl.textContent = "";
      return;
    }
    const meta = getCurrencyMeta(cur);
    if (customRateEdited) {
      rateMetaEl.textContent = `${meta.label}: tasso personalizzato. Verrà salvato l'importo convertito in EUR.`;
    } else if (fxState.source === "live" && fxState.date) {
      rateMetaEl.textContent = `${meta.label} · Tasso ufficiale al ${fxState.date} (salvato in EUR)`;
    } else if (fxState.date) {
      rateMetaEl.textContent = `${meta.label} · Ultimo tasso salvato (${fxState.date})`;
    } else {
      rateMetaEl.textContent = `${meta.label} · Tasso indicativo offline (puoi modificarlo manualmente)`;
    }
  }

  function updateConvertedPreview() {
    const cur = getActiveCurrency();
    const sym = getCurrencySymbol(cur);
    if (amountLabelEl) {
      amountLabelEl.textContent = `${defaultLabelPrefix} (${sym})`;
    }
    amountInputEl.placeholder =
      cur === "EUR"
        ? "0.00 (es. 12.50+3.20)"
        : `0.00 in ${cur} (es. 25.00)`;

    if (!fxBoxEl) return;
    if (cur === "EUR") {
      fxBoxEl.style.display = "none";
      return;
    }

    fxBoxEl.style.display = "flex";
    if (ratePrefixEl) {
      ratePrefixEl.textContent = `1 ${cur} =`;
    }

    const rawPreviewVal = evaluateMathPreview(amountInputEl.value);
    const rate = getEffectiveRateToEur();
    if (convertedPreviewEl) {
      if (rawPreviewVal !== null && rawPreviewVal > 0 && rate > 0) {
        const eurVal = roundCurrency2(rawPreviewVal * rate);
        convertedPreviewEl.textContent = `= € ${eurVal.toFixed(2)}`;
      } else {
        convertedPreviewEl.textContent = "= € 0.00";
      }
    }
    updateMetaText();
  }

  currencySelectEl.addEventListener("change", () => {
    customRateEdited = false;
    syncRateInputFromState();
    updateConvertedPreview();
    const calc = typeof getCalcInstance === "function" ? getCalcInstance() : null;
    if (calc && typeof calc.refreshLabels === "function") {
      calc.refreshLabels();
    }
    if (getActiveCurrency() !== "EUR" && fxState.source !== "live") {
      fetchLiveFxRates(false);
    }
  });

  if (rateInputEl) {
    rateInputEl.addEventListener("input", () => {
      customRateEdited = true;
      updateConvertedPreview();
    });
  }

  if (refreshBtnEl) {
    refreshBtnEl.addEventListener("click", async () => {
      customRateEdited = false;
      refreshBtnEl.classList.add("is-loading");
      await fetchLiveFxRates(true);
      refreshBtnEl.classList.remove("is-loading");
      syncRateInputFromState();
      updateConvertedPreview();
    });
  }

  amountInputEl.addEventListener("input", updateConvertedPreview);
  syncRateInputFromState();
  updateConvertedPreview();

  return {
    getCurrency: getActiveCurrency,
    getSymbol() {
      return getCurrencySymbol(getActiveCurrency());
    },
    setCurrency(code) {
      const upper = String(code || "EUR").toUpperCase();
      const valid = SUPPORTED_CURRENCIES.some((c) => c.code === upper) ? upper : "EUR";
      currencySelectEl.value = valid;
      customRateEdited = false;
      syncRateInputFromState();
      updateConvertedPreview();
      const calc = typeof getCalcInstance === "function" ? getCalcInstance() : null;
      if (calc && typeof calc.refreshLabels === "function") {
        calc.refreshLabels();
      }
    },
    refreshFromState() {
      if (!customRateEdited) {
        syncRateInputFromState();
      }
      updateConvertedPreview();
    },
    updatePreview: updateConvertedPreview,
    reset() {
      currencySelectEl.value = "EUR";
      customRateEdited = false;
      syncRateInputFromState();
      updateConvertedPreview();
      const calc = typeof getCalcInstance === "function" ? getCalcInstance() : null;
      if (calc && typeof calc.refreshLabels === "function") {
        calc.refreshLabels();
      }
    },
    getConversionPayload() {
      const calc = typeof getCalcInstance === "function" ? getCalcInstance() : null;
      const rawAmount = calc
        ? calc.getEvaluatedAmount()
        : evaluateMathExpression(amountInputEl.value);

      if (rawAmount === null || isNaN(rawAmount) || rawAmount <= 0) {
        return null;
      }

      const cur = getActiveCurrency();
      if (cur === "EUR") {
        return {
          amountEur: roundCurrency2(rawAmount),
          originalCurrency: "EUR",
          originalAmount: roundCurrency2(rawAmount),
          exchangeRate: 1,
        };
      }

      const rate = getEffectiveRateToEur();
      const convertedEur = roundCurrency2(rawAmount * rate);
      return {
        amountEur: convertedEur > 0 ? convertedEur : 0.01,
        originalCurrency: cur,
        originalAmount: roundCurrency2(rawAmount),
        exchangeRate: Number(rate.toFixed(6)),
      };
    },
  };
}

const mainAmountCalc = attachAmountCalculator({
  inputEl: amountInput,
  previewEl: document.getElementById("amount-eval-preview"),
  toggleBtn: document.getElementById("toggle-amount-calc-btn"),
  widgetEl: document.getElementById("amount-calc-widget"),
  getSymbol: () => (mainCurrencyConverter ? mainCurrencyConverter.getSymbol() : "€"),
  onValueChange: () => {
    if (mainCurrencyConverter) mainCurrencyConverter.updatePreview();
  },
});

const quickAmountCalc = attachAmountCalculator({
  inputEl: quickExpenseAmount,
  previewEl: document.getElementById("quick-amount-eval-preview"),
  toggleBtn: document.getElementById("toggle-quick-amount-calc-btn"),
  widgetEl: document.getElementById("quick-amount-calc-widget"),
  getSymbol: () => (quickCurrencyConverter ? quickCurrencyConverter.getSymbol() : "€"),
  onValueChange: () => {
    if (quickCurrencyConverter) quickCurrencyConverter.updatePreview();
  },
});

mainCurrencyConverter = attachCurrencyConverter({
  currencySelectEl: expenseCurrencySelect,
  amountInputEl: amountInput,
  amountLabelEl: expenseAmountLabel,
  defaultLabelPrefix: "Importo pagato",
  fxBoxEl: fxConversionBox,
  ratePrefixEl: fxRatePrefix,
  rateInputEl: fxRateInput,
  refreshBtnEl: fxRefreshBtn,
  convertedPreviewEl: fxConvertedPreview,
  rateMetaEl: fxRateMeta,
  getCalcInstance: () => mainAmountCalc,
});

quickCurrencyConverter = attachCurrencyConverter({
  currencySelectEl: quickExpenseCurrencySelect,
  amountInputEl: quickExpenseAmount,
  amountLabelEl: quickAmountLabel,
  defaultLabelPrefix: "Importo",
  fxBoxEl: quickFxConversionBox,
  ratePrefixEl: quickFxRatePrefix,
  rateInputEl: quickFxRateInput,
  refreshBtnEl: quickFxRefreshBtn,
  convertedPreviewEl: quickFxConvertedPreview,
  rateMetaEl: quickFxRateMeta,
  getCalcInstance: () => quickAmountCalc,
});

// ==============================================================================
// 13C. NOTIFICHE SUL DISPOSITIVO (WEB NOTIFICATIONS API)
// ==============================================================================
const NOTIF_PREF_KEY = "notifications_enabled";
const NOTIF_LOG_KEY = "notified_reminders_log";

const notificationsPanel = document.getElementById("notifications-panel");
const notificationsStatusText = document.getElementById("notifications-status-text");
const btnEnableNotifications = document.getElementById("btn-enable-notifications");
const btnToggleNotifications = document.getElementById("btn-toggle-notifications");
const btnTestNotification = document.getElementById("btn-test-notification");

function isWebNotificationsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

function getNotificationsEnabledPref() {
  return localStorage.getItem(NOTIF_PREF_KEY) !== "false";
}

function setNotificationsEnabledPref(enabled) {
  localStorage.setItem(NOTIF_PREF_KEY, enabled ? "true" : "false");
}

function loadNotifiedLog() {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_LOG_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveNotifiedLog(logObj) {
  try {
    const now = Date.now();
    const maxAge = 14 * 24 * 60 * 60 * 1000;
    const pruned = {};
    Object.keys(logObj).forEach((k) => {
      if (now - Number(logObj[k] || 0) < maxAge) {
        pruned[k] = logObj[k];
      }
    });
    localStorage.setItem(NOTIF_LOG_KEY, JSON.stringify(pruned));
  } catch {}
}

function getCurrentLocalTimeHHMM() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

async function dispatchDeviceNotification(title, body, tag) {
  if (!isWebNotificationsSupported() || Notification.permission !== "granted") {
    return false;
  }

  const options = {
    body,
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: tag || "gestore-spese-reminder",
    renotify: true,
    data: { tab: "reminders" },
  };

  try {
    if (
      "serviceWorker" in navigator &&
      (window.location.protocol === "https:" || window.location.protocol === "http:")
    ) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch {}

  try {
    const notif = new Notification(title, options);
    notif.onclick = () => {
      try {
        window.focus();
        switchTab("reminders");
        switchRemindersViewMode("active");
        notif.close();
      } catch {}
    };
    return true;
  } catch {
    return false;
  }
}

function buildReminderNotificationPayload(rem) {
  const isDeadline = rem.type === "Scadenza";
  const title = isDeadline
    ? `📅 Scadenza oggi: ${rem.title}`
    : `⏰ Promemoria: ${rem.title}`;

  const parts = [];
  if (rem.amount && Number(rem.amount) > 0) {
    parts.push(`Importo previsto: € ${Number(rem.amount).toFixed(2)}`);
  }
  if (rem.dueTime) {
    parts.push(`Ora programmata: ${rem.dueTime}`);
  }
  if (rem.category) {
    parts.push(`Categoria: ${rem.category}`);
  }
  if (rem.note) {
    parts.push(rem.note);
  }

  const body =
    parts.length > 0
      ? parts.join(" · ")
      : "Tocca per aprire e gestire la scadenza nell'app.";

  return { title, body };
}

async function checkAndTriggerDueNotifications() {
  if (!isWebNotificationsSupported()) return;
  if (Notification.permission !== "granted") return;
  if (!getNotificationsEnabledPref()) return;

  const todayStr = getTodayDateString();
  const nowHHMM = getCurrentLocalTimeHHMM();
  const log = loadNotifiedLog();
  let logChanged = false;

  const dueToday = remindersList.filter((rem) => {
    if (rem.completed) return false;
    if (!rem.dueDate || rem.dueDate !== todayStr) return false;
    if (rem.dueTime && nowHHMM < rem.dueTime) return false;
    return true;
  });

  for (const rem of dueToday) {
    const logKey = `${rem.id}_${rem.dueDate}_${rem.dueTime || "day"}`;
    if (log[logKey]) continue;

    const { title, body } = buildReminderNotificationPayload(rem);
    const sent = await dispatchDeviceNotification(title, body, `reminder-${rem.id}-${rem.dueDate}`);
    if (sent) {
      log[logKey] = Date.now();
      logChanged = true;
    }
  }

  if (logChanged) {
    saveNotifiedLog(log);
  }
}

function renderNotificationControls() {
  if (!notificationsPanel || !notificationsStatusText) return;

  if (!isWebNotificationsSupported()) {
    notificationsStatusText.textContent =
      "Questo browser non supporta le Web Notifications sul dispositivo.";
    if (btnEnableNotifications) {
      btnEnableNotifications.style.display = "inline-flex";
      btnEnableNotifications.disabled = true;
      btnEnableNotifications.textContent = "Non supportate";
    }
    if (btnToggleNotifications) btnToggleNotifications.style.display = "none";
    if (btnTestNotification) btnTestNotification.style.display = "none";
    return;
  }

  const perm = Notification.permission;

  if (perm === "granted") {
    const enabled = getNotificationsEnabledPref();
    if (btnEnableNotifications) btnEnableNotifications.style.display = "none";
    if (btnToggleNotifications) {
      btnToggleNotifications.style.display = "inline-flex";
      btnToggleNotifications.classList.toggle("is-paused", !enabled);
      btnToggleNotifications.textContent = enabled ? "✅ Attive" : "⏸️ Sospese";
      btnToggleNotifications.title = enabled
        ? "Clicca per sospendere temporaneamente le notifiche"
        : "Clicca per riattivare le notifiche";
    }
    if (btnTestNotification) {
      btnTestNotification.style.display = enabled ? "inline-flex" : "none";
    }
    notificationsStatusText.textContent = enabled
      ? "Riceverai una notifica sul dispositivo il giorno della scadenza o all'ora programmata."
      : "Permesso concesso, ma le notifiche sono momentaneamente sospese.";
  } else if (perm === "denied") {
    if (btnEnableNotifications) {
      btnEnableNotifications.style.display = "inline-flex";
      btnEnableNotifications.disabled = true;
      btnEnableNotifications.textContent = "Bloccate";
    }
    if (btnToggleNotifications) btnToggleNotifications.style.display = "none";
    if (btnTestNotification) btnTestNotification.style.display = "none";
    notificationsStatusText.textContent =
      "Notifiche bloccate dal browser. Per riceverle, consenti le notifiche nelle impostazioni del sito.";
  } else {
    if (btnEnableNotifications) {
      btnEnableNotifications.style.display = "inline-flex";
      btnEnableNotifications.disabled = false;
      btnEnableNotifications.textContent = "Attiva Notifiche";
    }
    if (btnToggleNotifications) btnToggleNotifications.style.display = "none";
    if (btnTestNotification) btnTestNotification.style.display = "none";
    notificationsStatusText.textContent =
      "Attiva le notifiche per ricevere un promemoria sul dispositivo il giorno della scadenza.";
  }
}

async function requestDeviceNotificationPermission() {
  if (!isWebNotificationsSupported()) {
    showToast("Le notifiche Web non sono supportate su questo browser.");
    return;
  }

  try {
    let permission = Notification.permission;
    if (permission === "default") {
      permission = await new Promise((resolve) => {
        const res = Notification.requestPermission(resolve);
        if (res && typeof res.then === "function") {
          res.then(resolve).catch(() => resolve("denied"));
        }
      });
    }

    if (permission === "granted") {
      setNotificationsEnabledPref(true);
      renderNotificationControls();
      showToast("Notifiche attivate!");
      await checkAndTriggerDueNotifications();
    } else if (permission === "denied") {
      renderNotificationControls();
      showToast("Permesso notifiche negato dal browser.");
    } else {
      renderNotificationControls();
    }
  } catch {
    renderNotificationControls();
    showToast("Impossibile richiedere il permesso notifiche in questo contesto.");
  }
}

if (btnEnableNotifications) {
  btnEnableNotifications.addEventListener("click", requestDeviceNotificationPermission);
}

if (btnToggleNotifications) {
  btnToggleNotifications.addEventListener("click", () => {
    const nextState = !getNotificationsEnabledPref();
    setNotificationsEnabledPref(nextState);
    renderNotificationControls();
    if (nextState) {
      showToast("Notifiche riattivate.");
      checkAndTriggerDueNotifications();
    } else {
      showToast("Notifiche sospese.");
    }
  });
}

if (btnTestNotification) {
  btnTestNotification.addEventListener("click", async () => {
    const ok = await dispatchDeviceNotification(
      "🔔 Notifica di prova — Gestore Spese",
      "Le notifiche funzionano! Riceverai un avviso il giorno delle tue scadenze.",
      "gestore-spese-test"
    );
    if (ok) {
      showToast("Notifica di prova inviata al dispositivo.");
    } else {
      showToast("Impossibile mostrare la notifica su questo dispositivo.");
    }
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data && event.data.type === "OPEN_REMINDERS") {
      switchTab("reminders");
      switchRemindersViewMode("active");
    }
  });
}

let notificationIntervalId = null;

function initDeviceNotifications() {
  renderNotificationControls();
  setTimeout(() => {
    checkAndTriggerDueNotifications();
  }, 800);

  if (notificationIntervalId) clearInterval(notificationIntervalId);
  notificationIntervalId = setInterval(() => {
    checkAndTriggerDueNotifications();
  }, 30000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      renderNotificationControls();
      checkAndTriggerDueNotifications();
    }
  });

  window.addEventListener("focus", () => {
    renderNotificationControls();
    checkAndTriggerDueNotifications();
  });
}

// ==============================================================================
// 13D. CONTROLLO CONNESSIONE, SERVIZI LOCALI & COMPATIBILITÀ BROWSER
// ==============================================================================
const connectionWarningBanner = document.getElementById("connection-warning-banner");
const connectionWarningTitle = document.getElementById("connection-warning-title");
const connectionWarningText = document.getElementById("connection-warning-text");
const btnRecheckConnection = document.getElementById("btn-recheck-connection");
const btnOpenTroubleshootingBanner = document.getElementById("btn-open-troubleshooting-banner");
const btnDismissConnectionWarning = document.getElementById("btn-dismiss-connection-warning");

const downloadEnvStatusBox = document.getElementById("download-env-status-box");
const downloadEnvStatusList = document.getElementById("download-env-status-list");
const btnOpenTroubleshootingModal = document.getElementById("btn-open-troubleshooting-modal");
const btnRecheckConnectionModal = document.getElementById("btn-recheck-connection-modal");
const btnOpenTroubleshootingBackup = document.getElementById("btn-open-troubleshooting-backup");

const troubleshootingOverlay = document.getElementById("troubleshooting-overlay");
const troubleshootingCloseBtn = document.getElementById("troubleshooting-close-btn");
const troubleshootingDoneBtn = document.getElementById("troubleshooting-done-btn");
const btnTroubleshootingRecheck = document.getElementById("btn-troubleshooting-recheck");
const troubleshootingChecksList = document.getElementById("troubleshooting-checks-list");

let connectionWarningDismissed = false;
let connectionCheckIntervalId = null;
let lastDiagnosticReport = null;

function testBrowserCookieAndStorage() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|FxiOS/i.test(ua);
  const isInAppBrowser = /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line|GSA/i.test(ua);
  const isIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  let cookieWritable = false;
  try {
    if (navigator.cookieEnabled !== false) {
      const testName = "__gs_cookie_chk";
      const attrs =
        window.location.protocol === "https:" && isIframe
          ? "; path=/; SameSite=None; Secure"
          : "; path=/; SameSite=Lax";
      document.cookie = `${testName}=1${attrs}`;
      cookieWritable = document.cookie.includes(`${testName}=1`);
      document.cookie = `${testName}=; Max-Age=0${attrs}`;

      if (!cookieWritable && window.location.protocol === "https:" && isIframe) {
        document.cookie = `${testName}=1; path=/; SameSite=Lax`;
        cookieWritable = document.cookie.includes(`${testName}=1`);
        document.cookie = `${testName}=; Max-Age=0; path=/; SameSite=Lax`;
      }
    }
  } catch {
    cookieWritable = false;
  }

  let storageWritable = false;
  try {
    const key = "__gs_ls_chk";
    localStorage.setItem(key, "1");
    storageWritable = localStorage.getItem(key) === "1";
    localStorage.removeItem(key);
  } catch {
    storageWritable = false;
  }

  const blobSupported =
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function";

  return {
    cookieEnabledFlag: navigator.cookieEnabled !== false,
    cookieWritable,
    storageWritable,
    blobSupported,
    isIos,
    isSafari,
    isInAppBrowser,
    isIframe,
  };
}

async function singlePingAttempt(url, method, timeoutMs, expectJson, credentialsMode, cacheBust) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const reqUrl = cacheBust
    ? `${url}${url.includes("?") ? "&" : "?"}_ts=${Date.now()}`
    : url;

  try {
    const res = await fetch(reqUrl, {
      method,
      cache: "no-store",
      credentials: credentialsMode,
      redirect: "manual",
      headers: expectJson ? { Accept: "application/json" } : undefined,
      signal: controller ? controller.signal : undefined,
    });
    if (timer) clearTimeout(timer);

    if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) {
      return {
        reachable: false,
        authBlocked: true,
        status: res.status || 302,
        reason: res.status ? `HTTP ${res.status}` : "redirect di autenticazione proxy",
      };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (expectJson && res.ok && !contentType.includes("application/json")) {
      return {
        reachable: false,
        authBlocked: contentType.includes("text/html"),
        status: res.status,
        reason: contentType.includes("text/html")
          ? "pagina HTML ricevuta al posto di JSON"
          : `content-type inatteso (${contentType || "sconosciuto"})`,
      };
    }

    if (expectJson && res.ok) {
      const payload = await res.json().catch(() => null);
      if (!payload || payload.ok === false) {
        return {
          reachable: false,
          authBlocked: false,
          status: res.status,
          reason: "risposta JSON non valida",
        };
      }
    }

    if (!res.ok) {
      return {
        reachable: false,
        authBlocked: false,
        status: res.status,
        reason: `HTTP ${res.status}`,
      };
    }

    return { reachable: true, authBlocked: false, status: res.status, reason: "OK" };
  } catch (err) {
    if (timer) clearTimeout(timer);
    const isTimeout = Boolean(err && err.name === "AbortError");
    const errText = err && err.message ? String(err.message).slice(0, 80) : "errore di rete";
    return {
      reachable: false,
      authBlocked: false,
      timedOut: isTimeout,
      status: 0,
      reason: isTimeout ? "timeout richiesta" : errText,
    };
  }
}

async function pingLocalEndpoint(
  url,
  method = "GET",
  timeoutMs = 8000,
  expectJson = false,
  options = {}
) {
  const { retryOnce = false, tryIncludeCredentials = false, cacheBust = false } = options || {};
  let result = await singlePingAttempt(
    url,
    method,
    timeoutMs,
    expectJson,
    "same-origin",
    cacheBust
  );

  if (!result.reachable && retryOnce && !result.authBlocked) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    result = await singlePingAttempt(
      url,
      method,
      timeoutMs,
      expectJson,
      tryIncludeCredentials ? "include" : "same-origin",
      true
    );
  } else if (!result.reachable && tryIncludeCredentials && result.authBlocked) {
    const includeRes = await singlePingAttempt(
      url,
      method,
      timeoutMs,
      expectJson,
      "include",
      true
    );
    if (includeRes.reachable) {
      return includeRes;
    }
  }

  return result;
}

function renderCheckItemsIntoList(listEl, checks) {
  if (!listEl) return;
  listEl.innerHTML = "";
  checks.forEach((item) => {
    const li = document.createElement("li");
    li.className = `env-check-item is-${item.level}`;
    const badgeLabel =
      item.level === "ok" ? "OK" : item.level === "warn" ? "Avviso" : "Bloccato";
    li.innerHTML = `
      <div>
        <div class="env-check-label">${escapeHtml(item.label)}</div>
        <div class="env-check-detail">${escapeHtml(item.detail)}</div>
      </div>
      <span class="env-check-badge">${badgeLabel}</span>
    `;
    listEl.appendChild(li);
  });
}

function updateConnectionUiFromReport(report) {
  if (!report) return;

  if (downloadEnvStatusBox && downloadEnvStatusList) {
    downloadEnvStatusBox.style.display = "flex";
    renderCheckItemsIntoList(downloadEnvStatusList, report.checks);
  }
  if (troubleshootingChecksList) {
    renderCheckItemsIntoList(troubleshootingChecksList, report.checks);
  }

  if (!connectionWarningBanner) return;
  if (report.warnings.length === 0 || (connectionWarningDismissed && !report.hasCriticalFailure)) {
    connectionWarningBanner.style.display = "none";
    return;
  }

  connectionWarningBanner.classList.toggle("is-error", report.hasCriticalFailure);
  if (connectionWarningTitle) {
    connectionWarningTitle.textContent = report.hasCriticalFailure
      ? "⚠️ Servizi locali non raggiungibili o blocco browser rilevato"
      : "⚠️ Accesso server limitato o possibile blocco cookie nel browser";
  }
  if (connectionWarningText) {
    connectionWarningText.textContent = report.warnings.join(" • ");
  }
  connectionWarningBanner.style.display = "flex";
}

async function runConnectionDiagnostics(showFeedbackToast = false) {
  const env = testBrowserCookieAndStorage();
  const httpMode = isHttpProtocol();
  const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  const checks = [];
  const warnings = [];
  let hasCriticalFailure = false;

  if (!httpMode) {
    checks.push({
      level: "ok",
      label: "Modalità file offline locale",
      detail: "Stai usando l'app direttamente dal file locale sul dispositivo.",
    });
    checks.push({
      level: "ok",
      label: "File offline spese.html",
      detail: "Pronto e funzionante in locale senza server.",
    });
  } else if (!isOnline) {
    checks.push({
      level: "warn",
      label: "Servizi locali e rete",
      detail: "Dispositivo offline: l'app usa i dati salvati in cache.",
    });
    warnings.push("Sei offline: alcuni servizi locali e il cambio valuta live non sono raggiungibili.");
  } else {
    const [healthRes, speseRes, fxRes] = await Promise.all([
      pingLocalEndpoint("/api/health", "GET", 8000, true, {
        retryOnce: true,
        tryIncludeCredentials: true,
        cacheBust: true,
      }),
      pingLocalEndpoint("/spese.html", "HEAD", 8000, false, { cacheBust: true }),
      pingLocalEndpoint("/api/exchange-rates", "GET", 8000, true, { cacheBust: true }),
    ]);

    if (healthRes.reachable) {
      checks.push({
        level: "ok",
        label: "Servizi locali app",
        detail: fxRes.reachable
          ? "Server locale e servizio cambio valuta raggiungibili."
          : "Server locale attivo (servizio cambio valuta in modalità fallback).",
      });
    } else if (healthRes.authBlocked) {
      checks.push({
        level: "warn",
        label: "Servizi locali app",
        detail: `Il proxy Google/cookie del browser mobile sta filtrando le chiamate al server in background (${healthRes.reason}). Spese, lista, note, scadenze e meteo diretto funzionano comunque in locale.`,
      });
      warnings.push(
        "Sul browser attuale i servizi server sono limitati dai cookie/sessione Google (normale su smartphone senza login o con blocco cookie): le funzioni locali e il meteo diretto restano attive."
      );
    } else {
      const manifestProbe = await pingLocalEndpoint("/manifest.json", "HEAD", 6000, false, {
        cacheBust: true,
      });
      const hasSwController = Boolean(
        typeof navigator !== "undefined" &&
          navigator.serviceWorker &&
          navigator.serviceWorker.controller
      );
      const reasonText = healthRes.reason ? ` (${healthRes.reason})` : "";

      if (manifestProbe.reachable) {
        checks.push({
          level: "warn",
          label: "Servizi locali app",
          detail: `Il server statico risponde ma /api/health è filtrato o non disponibile${reasonText}. Spese, lista, note, scadenze e meteo diretto continuano a funzionare in locale.`,
        });
        warnings.push(
          "L'endpoint /api/health è filtrato dal proxy o non raggiungibile da questo browser, ma le funzioni locali dell'app restano attive."
        );
      } else if (hasSwController) {
        checks.push({
          level: "warn",
          label: "Servizi locali app",
          detail: healthRes.timedOut
            ? `Timeout verso il server di anteprima${reasonText}. Modalità offline PWA attiva: spese, lista, note, scadenze e meteo diretto funzionano comunque in locale.`
            : `Server di anteprima non raggiungibile dal telefono${reasonText}. Normale se apri la PWA salvata quando l'anteprima su PC è chiusa/in pausa o senza sessione Google attiva: tutte le funzioni locali restano operative.`,
        });
        warnings.push(
          "Il server di anteprima non risponde su questo dispositivo (normale fuori sessione Google o a server in pausa): la modalità locale/offline è comunque attiva."
        );
      } else {
        hasCriticalFailure = true;
        checks.push({
          level: "fail",
          label: "Servizi locali app",
          detail: healthRes.timedOut
            ? `Timeout nella risposta del server locale (/api/health)${reasonText}.`
            : `Impossibile contattare il server locale (/api/health)${reasonText}.`,
        });
        warnings.push("I servizi locali dell'app non rispondono al momento.");
      }
    }

    if (speseRes.reachable) {
      checks.push({
        level: "ok",
        label: "Pacchetto offline (spese.html)",
        detail: "Disponibile sul server locale per il download.",
      });
    } else {
      let hasLocalOfflinePackage = Boolean(preparedSingleFileBlobUrl && preparedSingleFileHtml);
      if (!hasLocalOfflinePackage && typeof caches !== "undefined") {
        try {
          const cachedSpese = await caches.match("/spese.html", { ignoreSearch: true });
          if (cachedSpese && cachedSpese.ok) {
            hasLocalOfflinePackage = true;
          }
        } catch {}
      }

      if (hasLocalOfflinePackage) {
        checks.push({
          level: "ok",
          label: "Pacchetto offline (spese.html)",
          detail: speseRes.authBlocked
            ? "Pronto localmente nel browser (il proxy blocca il percorso diretto, ma puoi scaricarlo dai pulsanti dell'app)."
            : "Pacchetto offline pronto localmente nel browser.",
        });
      } else if (speseRes.authBlocked) {
        checks.push({
          level: "warn",
          label: "Pacchetto offline (spese.html)",
          detail:
            "Accesso diretto al file bloccato dalla sessione/cookie del browser. Usa 'Copia file HTML' o apri in Chrome/Safari con sessione attiva.",
        });
        warnings.push(
          "Il download diretto di spese.html è limitato dai cookie/proxy su questo browser: usa 'Copia file HTML' o apri in una nuova scheda."
        );
      } else {
        checks.push({
          level: "ok",
          label: "Pacchetto offline (spese.html)",
          detail: "Verrà assemblato su richiesta al clic su Scarica App.",
        });
      }
    }
  }

  if (!env.cookieEnabledFlag || !env.cookieWritable || !env.storageWritable) {
    hasCriticalFailure = true;
    checks.push({
      level: "fail",
      label: "Cookie & archiviazione browser",
      detail:
        "I cookie o la memoria locale risultano bloccati. Questo può impedire il salvataggio e i download.",
    });
    warnings.push(
      "Il tuo browser blocca i cookie o l'archiviazione locale: i download e l'accesso possono fallire."
    );
  } else if ((env.isSafari || env.isIos) && (env.isIframe || httpMode)) {
    checks.push({
      level: "warn",
      label: "Cookie su Safari / iOS",
      detail:
        "Safari può bloccare i cookie di sicurezza nei riquadri o reindirizzamenti Google.",
    });
    warnings.push(
      "Su Safari/iOS il blocco dei cookie tra siti può impedire l'apertura o il download."
    );
  } else if (env.isInAppBrowser) {
    checks.push({
      level: "warn",
      label: "Browser integrato in app",
      detail:
        "Stai aprendo l'app dentro WhatsApp/Mail/Social: i download potrebbero essere bloccati.",
    });
    warnings.push("Apri l'app in Chrome o Safari esterni per scaricare correttamente i file.");
  } else {
    checks.push({
      level: "ok",
      label: "Cookie & archiviazione browser",
      detail: "Cookie di sessione e memoria locale abilitati.",
    });
  }

  if (env.isIframe) {
    checks.push({
      level: "warn",
      label: "Finestra di anteprima (iframe)",
      detail:
        "Il riquadro di anteprima può bloccare i download diretti: usa 'Scarica in nuova scheda' o apri fuori dall'anteprima.",
    });
    warnings.push(
      "L'app è aperta nel riquadro di anteprima: il browser potrebbe bloccare il download diretto dei file."
    );
  } else if (!env.blobSupported) {
    checks.push({
      level: "warn",
      label: "Compatibilità download",
      detail: "Download Blob locale limitato in questo browser.",
    });
    warnings.push("Il browser attuale potrebbe non supportare il download locale del file.");
  } else {
    checks.push({
      level: "ok",
      label: "Compatibilità download",
      detail: "Download diretto e copia HTML supportati.",
    });
  }

  lastDiagnosticReport = {
    checkedAt: Date.now(),
    checks,
    warnings,
    hasCriticalFailure,
  };

  updateConnectionUiFromReport(lastDiagnosticReport);

  if (showFeedbackToast) {
    if (warnings.length === 0) {
      showToast("Controllo completato: servizi locali e impostazioni browser OK.");
    } else {
      showToast("Rilevato un possibile blocco: consulta la guida Troubleshooting.");
    }
  }

  return lastDiagnosticReport;
}

function openTroubleshootingModal() {
  if (!troubleshootingOverlay) return;
  troubleshootingOverlay.style.display = "flex";
  runConnectionDiagnostics(false).catch(() => {});
}

function closeTroubleshootingModal() {
  if (!troubleshootingOverlay) return;
  troubleshootingOverlay.style.display = "none";
}

if (btnDismissConnectionWarning) {
  btnDismissConnectionWarning.addEventListener("click", () => {
    connectionWarningDismissed = true;
    if (connectionWarningBanner) connectionWarningBanner.style.display = "none";
  });
}

if (btnRecheckConnection) {
  btnRecheckConnection.addEventListener("click", () => {
    connectionWarningDismissed = false;
    runConnectionDiagnostics(true);
  });
}

if (btnRecheckConnectionModal) {
  btnRecheckConnectionModal.addEventListener("click", () => {
    connectionWarningDismissed = false;
    runConnectionDiagnostics(true);
  });
}

if (btnTroubleshootingRecheck) {
  btnTroubleshootingRecheck.addEventListener("click", () => {
    connectionWarningDismissed = false;
    runConnectionDiagnostics(true);
  });
}

if (btnOpenTroubleshootingBanner) {
  btnOpenTroubleshootingBanner.addEventListener("click", (e) => {
    e.preventDefault();
    openTroubleshootingModal();
  });
}

if (btnOpenTroubleshootingModal) {
  btnOpenTroubleshootingModal.addEventListener("click", (e) => {
    e.preventDefault();
    openTroubleshootingModal();
  });
}

if (btnOpenTroubleshootingBackup) {
  btnOpenTroubleshootingBackup.addEventListener("click", () => {
    openTroubleshootingModal();
  });
}

if (troubleshootingCloseBtn) {
  troubleshootingCloseBtn.addEventListener("click", closeTroubleshootingModal);
}
if (troubleshootingDoneBtn) {
  troubleshootingDoneBtn.addEventListener("click", closeTroubleshootingModal);
}
if (troubleshootingOverlay) {
  troubleshootingOverlay.addEventListener("click", (e) => {
    if (e.target === troubleshootingOverlay) closeTroubleshootingModal();
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && troubleshootingOverlay && troubleshootingOverlay.style.display === "flex") {
    closeTroubleshootingModal();
  }
});

function initConnectionMonitor() {
  runConnectionDiagnostics(false).catch(() => {});
  if (connectionCheckIntervalId) clearInterval(connectionCheckIntervalId);
  connectionCheckIntervalId = setInterval(() => {
    runConnectionDiagnostics(false).catch(() => {});
  }, 60000);

  window.addEventListener("online", () => {
    runConnectionDiagnostics(false).catch(() => {});
    if (isHttpProtocol() && !firebaseSyncWired) {
      ensureCloudSyncReady().catch(() => {});
    }
  });
  window.addEventListener("offline", () => {
    connectionWarningDismissed = false;
    runConnectionDiagnostics(false).catch(() => {});
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      setTimeout(() => {
        runConnectionDiagnostics(false).catch(() => {});
      }, 800);
    }
  });
}

// ==============================================================================
// 13E. SCANSIONE SCONTRINI & CODICI A BARRE CON FOTOCAMERA (REGISTRO SPESE)
// ==============================================================================
const btnOpenCameraScan = document.getElementById("btn-open-camera-scan");
const btnUploadReceiptPhoto = document.getElementById("btn-upload-receipt-photo");
const receiptPhotoInput = document.getElementById("receipt-photo-input");
const scanResultStatusEl = document.getElementById("scan-result-status");
const scanResultStatusTextEl = document.getElementById("scan-result-status-text");
const btnDismissScanStatus = document.getElementById("btn-dismiss-scan-status");

const scannerOverlay = document.getElementById("scanner-overlay");
const scannerCloseBtn = document.getElementById("scanner-close-btn");
const scannerModeTabs = document.querySelectorAll(".scanner-mode-tab[data-scan-mode]");
const scannerVideoEl = document.getElementById("scanner-video");
const scannerReticleEl = document.getElementById("scanner-reticle");
const scannerPreviewWrap = document.getElementById("scanner-preview-wrap");
const scannerPreviewImg = document.getElementById("scanner-preview-img");
const scannerCameraFallback = document.getElementById("scanner-camera-fallback");
const scannerCameraFallbackText = document.getElementById("scanner-camera-fallback-text");
const btnScannerFallbackUpload = document.getElementById("btn-scanner-fallback-upload");
const scannerCanvasEl = document.getElementById("scanner-canvas");
const scannerStatusBox = document.getElementById("scanner-status-box");
const scannerBarcodeManualRow = document.getElementById("scanner-barcode-manual-row");
const scannerManualBarcodeInput = document.getElementById("scanner-manual-barcode-input");
const btnScannerManualLookup = document.getElementById("btn-scanner-manual-lookup");
const btnScannerCapture = document.getElementById("btn-scanner-capture");
const btnScannerRetry = document.getElementById("btn-scanner-retry");
const btnScannerSwitchCam = document.getElementById("btn-scanner-switch-cam");
const btnScannerPickFile = document.getElementById("btn-scanner-pick-file");
const btnScannerDone = document.getElementById("btn-scanner-done");

const SCANNER_EXPENSE_CATEGORIES = new Set(["Alimentari", "Trasporti", "Svago", "Casa", "Altro"]);

let scannerMode = "receipt";
let scannerStream = null;
let scannerFacingMode = "environment";
let scannerBarcodeTimer = null;
let scannerBarcodeDetector = null;
let scannerBusy = false;
let scannerShowingPreview = false;

function setInlineScanStatus(text, tone = "info") {
  if (!scanResultStatusEl || !scanResultStatusTextEl) return;
  if (!text) {
    scanResultStatusEl.style.display = "none";
    scanResultStatusTextEl.textContent = "";
    return;
  }
  scanResultStatusEl.className = `scan-result-status is-${tone}`;
  scanResultStatusTextEl.textContent = text;
  scanResultStatusEl.style.display = "flex";
}

function setModalScanStatus(text, tone = "info") {
  if (!scannerStatusBox) return;
  scannerStatusBox.className = "scanner-status-box";
  if (tone && tone !== "info") {
    scannerStatusBox.classList.add(`is-${tone}`);
  }
  scannerStatusBox.textContent = text;
}

function isBarcodeDetectorAvailable() {
  return typeof window !== "undefined" && typeof window.BarcodeDetector === "function";
}

function getOrCreateBarcodeDetector() {
  if (!isBarcodeDetectorAvailable()) return null;
  if (scannerBarcodeDetector) return scannerBarcodeDetector;
  try {
    scannerBarcodeDetector = new window.BarcodeDetector({
      formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code", "itf"],
    });
  } catch {
    try {
      scannerBarcodeDetector = new window.BarcodeDetector();
    } catch {
      scannerBarcodeDetector = null;
    }
  }
  return scannerBarcodeDetector;
}

function stopBarcodeDetectionLoop() {
  if (scannerBarcodeTimer) {
    clearTimeout(scannerBarcodeTimer);
    scannerBarcodeTimer = null;
  }
}

function stopScannerStream() {
  stopBarcodeDetectionLoop();
  if (scannerStream) {
    try {
      scannerStream.getTracks().forEach((track) => track.stop());
    } catch {}
    scannerStream = null;
  }
  if (scannerVideoEl) {
    try {
      scannerVideoEl.pause();
      scannerVideoEl.srcObject = null;
    } catch {}
  }
}

function updateScannerModeUi() {
  scannerModeTabs.forEach((btn) => {
    const isActive = btn.getAttribute("data-scan-mode") === scannerMode;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
  });

  if (scannerReticleEl) {
    scannerReticleEl.classList.toggle("is-receipt", scannerMode === "receipt");
    scannerReticleEl.classList.toggle("is-barcode", scannerMode === "barcode");
  }

  if (scannerBarcodeManualRow) {
    scannerBarcodeManualRow.style.display = scannerMode === "barcode" ? "flex" : "none";
  }

  if (btnScannerCapture) {
    btnScannerCapture.textContent =
      scannerMode === "barcode"
        ? "📸 Scatta e Leggi Codice"
        : "📸 Scatta e Analizza Scontrino";
    btnScannerCapture.style.display = scannerShowingPreview ? "none" : "inline-flex";
  }

  if (btnScannerRetry) {
    btnScannerRetry.style.display = scannerShowingPreview ? "inline-flex" : "none";
  }
}

function showLiveCameraView() {
  scannerShowingPreview = false;
  if (scannerPreviewWrap) scannerPreviewWrap.style.display = "none";
  if (scannerPreviewImg) scannerPreviewImg.src = "";
  if (scannerVideoEl) scannerVideoEl.style.display = "block";
  if (scannerReticleEl) scannerReticleEl.style.display = "flex";
  if (scannerCameraFallback) scannerCameraFallback.style.display = "none";
  updateScannerModeUi();
}

function showCapturedPreview(dataUrl) {
  scannerShowingPreview = true;
  if (scannerVideoEl) scannerVideoEl.style.display = "none";
  if (scannerReticleEl) scannerReticleEl.style.display = "none";
  if (scannerCameraFallback) scannerCameraFallback.style.display = "none";
  if (scannerPreviewImg && dataUrl) {
    scannerPreviewImg.src = dataUrl;
  }
  if (scannerPreviewWrap) scannerPreviewWrap.style.display = "flex";
  updateScannerModeUi();
}

function showCameraFallback(reasonText) {
  stopScannerStream();
  scannerShowingPreview = false;
  if (scannerVideoEl) scannerVideoEl.style.display = "none";
  if (scannerReticleEl) scannerReticleEl.style.display = "none";
  if (scannerPreviewWrap) scannerPreviewWrap.style.display = "none";
  if (scannerCameraFallbackText) {
    scannerCameraFallbackText.textContent =
      reasonText || "Fotocamera live non disponibile: puoi comunque scattare o caricare una foto qui sotto.";
  }
  if (scannerCameraFallback) scannerCameraFallback.style.display = "flex";
  if (btnScannerSwitchCam) btnScannerSwitchCam.style.display = "none";
  if (btnScannerCapture) btnScannerCapture.style.display = "none";
  if (btnScannerRetry) btnScannerRetry.style.display = "none";
}

function normalizeCanvasToJpegPayload(sourceEl, sourceWidth, sourceHeight) {
  if (!scannerCanvasEl || !sourceWidth || !sourceHeight) {
    throw new Error("Immagine non valida.");
  }
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
  const targetW = Math.max(1, Math.round(sourceWidth * scale));
  const targetH = Math.max(1, Math.round(sourceHeight * scale));

  scannerCanvasEl.width = targetW;
  scannerCanvasEl.height = targetH;
  const ctx = scannerCanvasEl.getContext("2d");
  if (!ctx) throw new Error("Canvas non disponibile.");
  ctx.drawImage(sourceEl, 0, 0, targetW, targetH);

  const dataUrl = scannerCanvasEl.toDataURL("image/jpeg", 0.85);
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return { dataUrl, base64, mimeType: "image/jpeg" };
}

function readImageFileToJpegPayload(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith("image/")) {
      reject(new Error("Seleziona un file immagine valido (JPG, PNG o WebP)."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const payload = normalizeCanvasToJpegPayload(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
          resolve({ ...payload, imgElement: img });
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error("Impossibile leggere l'immagine selezionata."));
      img.src = String(reader.result || "");
    };
    reader.onerror = () => reject(new Error("Errore durante il caricamento del file."));
    reader.readAsDataURL(file);
  });
}

function applyScannedDataToExpenseForm(payload, sourceKind = "receipt") {
  if (!payload || typeof payload !== "object") return;

  if (payload.description && descriptionInput) {
    descriptionInput.value = String(payload.description).trim();
  }

  const qtyNum = Number.parseInt(payload.quantity, 10);
  if (quantityInput) {
    quantityInput.value = Number.isFinite(qtyNum) && qtyNum >= 1 ? String(qtyNum) : "1";
  }

  if (typeof payload.store === "string") {
    setStoreFieldValue(storeSelect, storeInput, deleteStoreBtn, payload.store.trim());
  }

  if (payload.category && SCANNER_EXPENSE_CATEGORIES.has(payload.category) && categorySelect) {
    categorySelect.value = payload.category;
  }

  if (mainCurrencyConverter && payload.currency) {
    mainCurrencyConverter.setCurrency(payload.currency);
  }

  const numericAmount = Number(payload.amount);
  if (amountInput) {
    if (Number.isFinite(numericAmount) && numericAmount > 0) {
      amountInput.value = numericAmount.toFixed(2);
    } else if (sourceKind === "barcode") {
      amountInput.value = "";
    }
  }

  if (mainAmountCalc) mainAmountCalc.refreshLabels();
  if (mainCurrencyConverter) mainCurrencyConverter.updatePreview();

  if (mainExpenseTagPicker && Array.isArray(payload.tags) && payload.tags.length > 0) {
    mainExpenseTagPicker.setTags(payload.tags);
  }

  if (quickSelect) quickSelect.value = "";
  if (deleteFrequentBtn) deleteFrequentBtn.disabled = true;

  const missingAmount = !Number.isFinite(numericAmount) || numericAmount <= 0;
  setTimeout(() => {
    if (missingAmount && amountInput) {
      amountInput.focus();
    } else if (descriptionInput) {
      descriptionInput.focus();
    }
  }, 120);
}

async function fetchBarcodeCatalogDetails(rawCode) {
  const cleanCode = String(rawCode || "").trim().replace(/[^A-Za-z0-9]/g, "");
  if (!/^[A-Za-z0-9]{4,32}$/.test(cleanCode)) {
    return { ok: false, invalid: true, code: rawCode };
  }
  if (!isHttpProtocol()) {
    return { ok: false, offlineFile: true, code: cleanCode };
  }
  try {
    const res = await fetch(`/api/lookup-barcode/${encodeURIComponent(cleanCode)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return {
        ok: false,
        code: cleanCode,
        error: json?.error || "Archivio prodotti non raggiungibile.",
      };
    }
    return { ok: true, found: Boolean(json.found), code: cleanCode, data: json.data || null };
  } catch {
    return { ok: false, code: cleanCode, error: "Impossibile consultare l'archivio prodotti online." };
  }
}

async function handleDecodedBarcode(rawValue) {
  const raw = String(rawValue || "").trim();
  if (!raw || scannerBusy) return;

  scannerBusy = true;
  stopBarcodeDetectionLoop();
  setModalScanStatus(`🔎 Codice rilevato (${raw}). Ricerca prodotto in corso...`, "loading");

  try {
    const cleanCode = raw.replace(/[^A-Za-z0-9]/g, "");
    let appliedDesc = "";
    let appliedStore = "";
    let appliedCat = "Alimentari";
    let statusMsg = "";
    let statusTone = "success";

    if (/^[A-Za-z0-9]{4,32}$/.test(cleanCode)) {
      const lookup = await fetchBarcodeCatalogDetails(cleanCode);
      if (lookup.ok && lookup.found && lookup.data) {
        appliedDesc = lookup.data.description || `Prodotto ${cleanCode}`;
        appliedStore = lookup.data.brand || "";
        appliedCat = lookup.data.category || "Alimentari";
        statusMsg = `🏷️ Codice ${cleanCode}: trovato "${appliedDesc}". Inserisci l'importo pagato e salva.`;
      } else {
        appliedDesc = `Articolo codice ${cleanCode}`;
        appliedCat = "Alimentari";
        statusTone = "warning";
        statusMsg = lookup.offlineFile
          ? `🏷️ Codice ${cleanCode} letto. Inserisci descrizione e importo.`
          : `🏷️ Codice ${cleanCode} letto, ma non presente nel catalogo alimentare. Completa nome e importo.`;
      }
    } else {
      appliedDesc = raw.slice(0, 80);
      appliedCat = "Altro";
      statusTone = "warning";
      statusMsg = `📱 Codice QR letto. Verifica i campi e inserisci l'importo pagato.`;
    }

    applyScannedDataToExpenseForm(
      {
        description: appliedDesc,
        store: appliedStore,
        category: appliedCat,
        quantity: 1,
        amount: 0,
      },
      "barcode"
    );

    closeScannerModal();
    setInlineScanStatus(statusMsg, statusTone);
    showToast("Codice acquisito nel modulo spese!");
  } finally {
    scannerBusy = false;
  }
}

async function analyzeImageWithServer(jpegPayload, mode, fromModal) {
  if (!isHttpProtocol()) {
    const msg = "L'analisi automatica delle foto scontrino richiede l'app online (apri l'URL web dell'app).";
    if (fromModal) setModalScanStatus(msg, "warning");
    else setInlineScanStatus(msg, "warning");
    showToast(msg);
    return;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const msg = "Sei offline: l'analisi automatica degli scontrini richiede la connessione di rete.";
    if (fromModal) setModalScanStatus(msg, "warning");
    else setInlineScanStatus(msg, "warning");
    showToast(msg);
    return;
  }

  scannerBusy = true;
  if (btnScannerCapture) btnScannerCapture.disabled = true;
  if (fromModal) {
    setModalScanStatus(
      mode === "barcode"
        ? "⏳ Lettura codice a barre / prodotto dall'immagine..."
        : "⏳ Analisi dello scontrino in corso...",
      "loading"
    );
  } else {
    setInlineScanStatus("⏳ Analisi della foto scontrino in corso...", "loading");
  }

  try {
    const res = await fetch("/api/scan-receipt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: jpegPayload.base64,
        mimeType: jpegPayload.mimeType,
        mode,
      }),
      signal: AbortSignal.timeout(25000),
    });

    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok || !json.data) {
      const errMsg = json?.error || "Impossibile analizzare l'immagine. Riprova con più luce.";
      if (fromModal) {
        setModalScanStatus(errMsg, "error");
      } else {
        setInlineScanStatus(errMsg, "error");
      }
      showToast(errMsg);
      return;
    }

    const scanned = { ...json.data };

    // Se è stato estratto un codice a barre e mancano dettagli, prova a completare dal catalogo prodotti
    if (scanned.barcode && /^[A-Za-z0-9]{4,32}$/.test(scanned.barcode)) {
      const lookup = await fetchBarcodeCatalogDetails(scanned.barcode);
      if (lookup.ok && lookup.found && lookup.data) {
        if (!scanned.description) scanned.description = lookup.data.description;
        if (!scanned.store && lookup.data.brand) scanned.store = lookup.data.brand;
        if (lookup.data.category) scanned.category = lookup.data.category;
      } else if (!scanned.description) {
        scanned.description = `Articolo codice ${scanned.barcode}`;
      }
    }

    if (scanned.detectedType === "unknown" && !scanned.description && (!scanned.amount || scanned.amount <= 0)) {
      const unclearMsg = "Immagine poco chiara: non ho rilevato importo o articoli leggibili. Riprova avvicinando lo scontrino.";
      if (fromModal) setModalScanStatus(unclearMsg, "warning");
      else setInlineScanStatus(unclearMsg, "warning");
      showToast("Scontrino non leggibile, riprova.");
      return;
    }

    applyScannedDataToExpenseForm(scanned, scanned.detectedType === "barcode" ? "barcode" : "receipt");

    const summaryParts = [];
    if (scanned.description) summaryParts.push(scanned.description);
    if (scanned.store) summaryParts.push(`presso ${scanned.store}`);
    if (scanned.amount > 0) summaryParts.push(`${scanned.amount.toFixed(2)} ${scanned.currency || "EUR"}`);

    const okMsg =
      scanned.amount > 0
        ? `🧾 Dati estratti (${summaryParts.join(" · ")}). Verifica e premi "Salva Spesa nel Registro".`
        : `🏷️ Prodotto rilevato (${summaryParts.join(" · ") || "dati parziali"}). Inserisci l'importo pagato e salva.`;

    if (fromModal) {
      closeScannerModal();
    }
    setInlineScanStatus(okMsg, scanned.amount > 0 ? "success" : "warning");
    showToast(scanned.amount > 0 ? "Scontrino analizzato e compilato!" : "Dati compilati: inserisci l'importo.");
  } catch {
    const netErr = "Errore di connessione durante l'analisi dell'immagine. Riprova.";
    if (fromModal) setModalScanStatus(netErr, "error");
    else setInlineScanStatus(netErr, "error");
    showToast(netErr);
  } finally {
    scannerBusy = false;
    if (btnScannerCapture) btnScannerCapture.disabled = false;
  }
}

function scheduleNextBarcodeScanFrame() {
  stopBarcodeDetectionLoop();
  if (!scannerOverlay || scannerOverlay.style.display !== "flex") return;
  if (scannerMode !== "barcode" || !scannerStream || scannerShowingPreview) return;

  const detector = getOrCreateBarcodeDetector();
  if (!detector) return;

  scannerBarcodeTimer = setTimeout(async () => {
    if (!scannerStream || scannerMode !== "barcode" || scannerBusy || scannerShowingPreview) {
      return;
    }
    try {
      if (scannerVideoEl && scannerVideoEl.readyState >= 2) {
        const codes = await detector.detect(scannerVideoEl);
        if (Array.isArray(codes) && codes.length > 0 && codes[0].rawValue) {
          await handleDecodedBarcode(codes[0].rawValue);
          return;
        }
      }
    } catch {
      // ignora errori transitori del frame video
    }
    scheduleNextBarcodeScanFrame();
  }, 300);
}

async function startScannerStream() {
  stopScannerStream();
  showLiveCameraView();

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    showCameraFallback(
      "La fotocamera live non è disponibile in questo browser/contesto. Usa il tasto sotto per scattare o scegliere una foto."
    );
    setModalScanStatus("Usa 'Usa Fotocamera Dispositivo / Galleria' o inserisci il codice.", "warning");
    return;
  }

  setModalScanStatus("⏳ Attivazione fotocamera...", "loading");

  try {
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: scannerFacingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }

    // Se l'utente ha chiuso la modale mentre attendeva il permesso
    if (!scannerOverlay || scannerOverlay.style.display !== "flex") {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    scannerStream = stream;
    if (scannerVideoEl) {
      scannerVideoEl.srcObject = stream;
      await scannerVideoEl.play().catch(() => {});
    }

    if (btnScannerSwitchCam) {
      btnScannerSwitchCam.style.display = "inline-flex";
    }
    updateScannerModeUi();

    if (scannerMode === "barcode") {
      if (isBarcodeDetectorAvailable()) {
        setModalScanStatus(
          "Inquadra il codice a barre o QR nel riquadro rosso: lettura automatica attiva.",
          "info"
        );
        scheduleNextBarcodeScanFrame();
      } else {
        setModalScanStatus(
          "Scansione automatica non supportata su questo browser: scatta una foto con il tasto blu o digita il codice sotto.",
          "warning"
        );
      }
    } else {
      setModalScanStatus('Inquadra bene tutto lo scontrino e premi "Scatta e Analizza Scontrino".', "info");
    }
  } catch (err) {
    const errName = err?.name || "";
    const msg =
      errName === "NotAllowedError" || errName === "PermissionDeniedError"
        ? "Accesso alla fotocamera negato dal browser. Consenti la fotocamera oppure usa il caricamento foto."
        : "Nessuna fotocamera accessibile in questa finestra. Puoi comunque scattare o scegliere una foto.";
    showCameraFallback(msg);
    setModalScanStatus(msg, "warning");
  }
}

function openScannerModal(initialMode = "receipt") {
  if (!scannerOverlay) return;
  scannerMode = initialMode === "barcode" ? "barcode" : "receipt";
  scannerOverlay.style.display = "flex";
  updateScannerModeUi();
  startScannerStream();
}

function closeScannerModal() {
  stopScannerStream();
  scannerBusy = false;
  scannerShowingPreview = false;
  if (scannerOverlay) {
    scannerOverlay.style.display = "none";
  }
  if (btnScannerCapture) btnScannerCapture.disabled = false;
}

if (btnOpenCameraScan) {
  btnOpenCameraScan.addEventListener("click", () => {
    openScannerModal("receipt");
  });
}

if (btnUploadReceiptPhoto && receiptPhotoInput) {
  btnUploadReceiptPhoto.addEventListener("click", () => {
    receiptPhotoInput.value = "";
    receiptPhotoInput.click();
  });
}

if (btnScannerPickFile && receiptPhotoInput) {
  btnScannerPickFile.addEventListener("click", () => {
    receiptPhotoInput.value = "";
    receiptPhotoInput.click();
  });
}

if (btnScannerFallbackUpload && receiptPhotoInput) {
  btnScannerFallbackUpload.addEventListener("click", () => {
    receiptPhotoInput.value = "";
    receiptPhotoInput.click();
  });
}

if (btnDismissScanStatus) {
  btnDismissScanStatus.addEventListener("click", () => {
    setInlineScanStatus("");
  });
}

if (scannerCloseBtn) {
  scannerCloseBtn.addEventListener("click", closeScannerModal);
}
if (btnScannerDone) {
  btnScannerDone.addEventListener("click", closeScannerModal);
}
if (scannerOverlay) {
  scannerOverlay.addEventListener("click", (e) => {
    if (e.target === scannerOverlay) closeScannerModal();
  });
}

scannerModeTabs.forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextMode = btn.getAttribute("data-scan-mode") === "barcode" ? "barcode" : "receipt";
    if (nextMode === scannerMode && !scannerShowingPreview) return;
    scannerMode = nextMode;
    if (scannerShowingPreview) {
      startScannerStream();
      return;
    }
    updateScannerModeUi();
    stopBarcodeDetectionLoop();
    if (scannerMode === "barcode") {
      if (isBarcodeDetectorAvailable()) {
        setModalScanStatus(
          "Inquadra il codice a barre o QR nel riquadro rosso: lettura automatica attiva.",
          "info"
        );
        scheduleNextBarcodeScanFrame();
      } else {
        setModalScanStatus(
          "Scansione automatica non supportata su questo browser: scatta una foto o digita il codice sotto.",
          "warning"
        );
      }
    } else {
      setModalScanStatus('Inquadra bene tutto lo scontrino e premi "Scatta e Analizza Scontrino".', "info");
    }
  });
});

if (btnScannerSwitchCam) {
  btnScannerSwitchCam.addEventListener("click", () => {
    scannerFacingMode = scannerFacingMode === "environment" ? "user" : "environment";
    startScannerStream();
  });
}

if (btnScannerRetry) {
  btnScannerRetry.addEventListener("click", () => {
    startScannerStream();
  });
}

if (btnScannerCapture) {
  btnScannerCapture.addEventListener("click", async () => {
    if (scannerBusy) return;
    if (!scannerVideoEl || !scannerStream || scannerVideoEl.videoWidth === 0) {
      showToast("Fotocamera non pronta: prova a scegliere una foto.");
      return;
    }

    try {
      const payload = normalizeCanvasToJpegPayload(
        scannerVideoEl,
        scannerVideoEl.videoWidth,
        scannerVideoEl.videoHeight
      );
      stopScannerStream();
      showCapturedPreview(payload.dataUrl);

      if (scannerMode === "barcode" && isBarcodeDetectorAvailable()) {
        const detector = getOrCreateBarcodeDetector();
        if (detector && scannerCanvasEl) {
          try {
            const found = await detector.detect(scannerCanvasEl);
            if (Array.isArray(found) && found.length > 0 && found[0].rawValue) {
              await handleDecodedBarcode(found[0].rawValue);
              return;
            }
          } catch {}
        }
      }

      await analyzeImageWithServer(payload, scannerMode, true);
    } catch {
      setModalScanStatus("Impossibile acquisire lo scatto dalla fotocamera.", "error");
    }
  });
}

if (btnScannerManualLookup && scannerManualBarcodeInput) {
  const triggerManualLookup = () => {
    const val = scannerManualBarcodeInput.value.trim();
    if (!val) {
      showToast("Inserisci un codice a barre da cercare.");
      scannerManualBarcodeInput.focus();
      return;
    }
    handleDecodedBarcode(val);
  };

  btnScannerManualLookup.addEventListener("click", triggerManualLookup);
  scannerManualBarcodeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      triggerManualLookup();
    }
  });
}

if (receiptPhotoInput) {
  receiptPhotoInput.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file || scannerBusy) return;

    const modalIsOpen = Boolean(scannerOverlay && scannerOverlay.style.display === "flex");
    const targetMode = modalIsOpen ? scannerMode : "receipt";

    try {
      const payload = await readImageFileToJpegPayload(file);
      if (modalIsOpen) {
        stopScannerStream();
        showCapturedPreview(payload.dataUrl);
      }

      if (targetMode === "barcode" && isBarcodeDetectorAvailable()) {
        const detector = getOrCreateBarcodeDetector();
        if (detector && payload.imgElement) {
          try {
            const codes = await detector.detect(payload.imgElement);
            if (Array.isArray(codes) && codes.length > 0 && codes[0].rawValue) {
              await handleDecodedBarcode(codes[0].rawValue);
              return;
            }
          } catch {}
        }
      }

      await analyzeImageWithServer(payload, targetMode, modalIsOpen);
    } catch (err) {
      const msg = err?.message || "Impossibile leggere il file immagine.";
      if (modalIsOpen) setModalScanStatus(msg, "error");
      else setInlineScanStatus(msg, "error");
      showToast(msg);
    } finally {
      receiptPhotoInput.value = "";
    }
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && scannerOverlay && scannerOverlay.style.display === "flex") {
    closeScannerModal();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" && scannerStream) {
    stopScannerStream();
  }
});

// ==============================================================================
// 13F. WIDGET METEO ATTUALE IN INDICE GENERALE (OPENWEATHERMAP / GOOGLE / OPEN-METEO)
// ==============================================================================
const WEATHER_STORAGE_KEY = "weather_saved_location";
const WEATHER_SETTINGS_STORAGE_KEY = "weather_settings_v1";
const DEFAULT_WEATHER_LOCATION = { type: "city", city: "Roma, Italia" };
const DEFAULT_WEATHER_SETTINGS = { provider: "auto", tempUnit: "C", windUnit: "kmh" };

const gmpQuotaBanner = document.getElementById("gmp-quota-banner");
const indexWeatherCard = document.getElementById("index-weather-card");
const weatherLocationSubtitle = document.getElementById("weather-location-subtitle");
const weatherCityForm = document.getElementById("weather-city-form");
const weatherCityInput = document.getElementById("weather-city-input");
const btnWeatherSearch = document.getElementById("btn-weather-search");
const btnWeatherGps = document.getElementById("btn-weather-gps");
const btnWeatherRefresh = document.getElementById("btn-weather-refresh");
const btnWeatherSettings = document.getElementById("btn-weather-settings");
const weatherContentBody = document.getElementById("weather-content-body");
const weatherManualZonePanel = document.getElementById("weather-manual-zone-panel");
const weatherManualCityInput = document.getElementById("weather-manual-city");
const weatherManualPostalInput = document.getElementById("weather-manual-postal");
const weatherManualCountryInput = document.getElementById("weather-manual-country");
const btnWeatherManualClose = document.getElementById("btn-weather-manual-close");
const btnWeatherManualCancel = document.getElementById("btn-weather-manual-cancel");
const btnWeatherManualApply = document.getElementById("btn-weather-manual-apply");
const weatherSettingsPanel = document.getElementById("weather-settings-panel");
const weatherSettingProvider = document.getElementById("weather-setting-provider");
const weatherSettingTempUnit = document.getElementById("weather-setting-temp-unit");
const weatherSettingWindUnit = document.getElementById("weather-setting-wind-unit");
const btnWeatherSettingsClose = document.getElementById("btn-weather-settings-close");
const btnWeatherSettingsZone = document.getElementById("btn-weather-settings-zone");
const btnWeatherSettingsCancel = document.getElementById("btn-weather-settings-cancel");
const btnWeatherSettingsSave = document.getElementById("btn-weather-settings-save");

let activeWeatherRequestId = 0;
let lastWeatherPayload = null;

if (typeof window !== "undefined") {
  window.addEventListener("gmp-quota-exceeded", () => {
    if (gmpQuotaBanner) {
      gmpQuotaBanner.style.display = "block";
    }
  });
}

function readWeatherSettings() {
  try {
    const raw = localStorage.getItem(WEATHER_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WEATHER_SETTINGS };
    const parsed = JSON.parse(raw);
    const provider = ["auto", "openweathermap", "google", "openmeteo"].includes(parsed?.provider)
      ? parsed.provider
      : DEFAULT_WEATHER_SETTINGS.provider;
    const tempUnit = parsed?.tempUnit === "F" ? "F" : "C";
    const windUnit = parsed?.windUnit === "ms" ? "ms" : "kmh";
    return { provider, tempUnit, windUnit };
  } catch {
    return { ...DEFAULT_WEATHER_SETTINGS };
  }
}

function saveWeatherSettings(settings) {
  preferencesUpdatedAt = Date.now();
  persistAppKey(PREFS_UPDATED_AT_KEY, preferencesUpdatedAt, { syncCloud: false });
  persistAppKey(WEATHER_SETTINGS_STORAGE_KEY, settings, { syncCloud: true });
}

function formatWeatherTemp(tempC, settings, includeUnit = true) {
  if (tempC === null || tempC === undefined || !Number.isFinite(Number(tempC))) return null;
  const cVal = Number(tempC);
  if (settings?.tempUnit === "F") {
    const fVal = Math.round((cVal * 9 / 5 + 32) * 10) / 10;
    return includeUnit ? `${fVal}°F` : `${fVal}°`;
  }
  const roundedC = Math.round(cVal * 10) / 10;
  return includeUnit ? `${roundedC}°C` : `${roundedC}°`;
}

function formatWeatherWind(windKmh, settings) {
  if (windKmh === null || windKmh === undefined || !Number.isFinite(Number(windKmh))) return "—";
  const kmh = Number(windKmh);
  if (settings?.windUnit === "ms") {
    const msVal = Math.round((kmh / 3.6) * 10) / 10;
    return `${msVal} m/s`;
  }
  return `${Math.round(kmh)} km/h`;
}

function readSavedWeatherLocation() {
  try {
    const raw = localStorage.getItem(WEATHER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WEATHER_LOCATION };
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.type === "coords" &&
      Number.isFinite(Number(parsed.lat)) &&
      Number.isFinite(Number(parsed.lng))
    ) {
      return {
        type: "coords",
        lat: Number(parsed.lat),
        lng: Number(parsed.lng),
        label: typeof parsed.label === "string" ? parsed.label.trim() : "",
      };
    }
    if (parsed && parsed.type === "zone") {
      const city = typeof parsed.city === "string" ? parsed.city.trim().slice(0, 80) : "";
      const postalCode = typeof parsed.postalCode === "string" ? parsed.postalCode.trim().slice(0, 16) : "";
      const countryCode = typeof parsed.countryCode === "string" ? parsed.countryCode.trim().toUpperCase().slice(0, 2) : "";
      if (city || postalCode) {
        return {
          type: "zone",
          city,
          postalCode,
          countryCode,
          label: typeof parsed.label === "string" ? parsed.label.trim() : "",
        };
      }
    }
    if (parsed && parsed.type === "city" && typeof parsed.city === "string" && parsed.city.trim()) {
      return { type: "city", city: parsed.city.trim().slice(0, 100) };
    }
  } catch {}
  return { ...DEFAULT_WEATHER_LOCATION };
}

function saveWeatherLocation(loc) {
  preferencesUpdatedAt = Date.now();
  persistAppKey(PREFS_UPDATED_AT_KEY, preferencesUpdatedAt, { syncCloud: false });
  persistAppKey(WEATHER_STORAGE_KEY, loc, { syncCloud: true });
}

function getWeatherFallbackEmoji(conditionType, isDaytime) {
  const code = String(conditionType || "").toUpperCase();
  if (code.includes("THUNDER")) return "⛈️";
  if (code.includes("SNOW") || code.includes("HAIL")) return "❄️";
  if (code.includes("RAIN") || code.includes("SHOWER")) return "🌧️";
  if (code.includes("WIND")) return "💨";
  if (code === "CLOUDY" || code === "MOSTLY_CLOUDY") return "☁️";
  if (code === "PARTLY_CLOUDY") return isDaytime === false ? "☁️" : "⛅";
  return isDaytime === false ? "🌙" : "☀️";
}

function buildWeatherPlanningTip(data) {
  const code = String(data?.conditionType || "").toUpperCase();
  const rainPct = Number(data?.precipProbabilityPct || 0);
  const rainMm = Number(data?.precipMm || 0);
  const windKmh = Number(data?.windKmh || 0);
  const tempC = data?.temperatureC !== null && data?.temperatureC !== undefined ? Number(data.temperatureC) : null;

  if (code.includes("THUNDER")) {
    return {
      caution: true,
      text: "⛈️ Temporali in zona: meglio rimandare commissioni all'aperto o spostarsi solo se necessario.",
    };
  }
  if (code.includes("SNOW") || code.includes("HAIL")) {
    return {
      caution: true,
      text: "❄️ Neve o grandine segnalata: presta attenzione agli spostamenti per la spesa.",
    };
  }
  if (code.includes("RAIN") || code.includes("SHOWER") || rainPct >= 45 || rainMm > 0) {
    return {
      caution: true,
      text: "☔ Rischio pioggia: porta con te un ombrello o una borsa impermeabile per la spesa.",
    };
  }
  if (windKmh >= 32) {
    return {
      caution: true,
      text: "💨 Vento sostenuto: fai attenzione negli spostamenti a piedi o in bici per le commissioni.",
    };
  }
  if (tempC !== null && tempC >= 31) {
    return {
      caution: true,
      text: "🥵 Caldo intenso: programma la spesa nelle ore più fresche e porta acqua o borse termiche.",
    };
  }
  if (tempC !== null && tempC <= 5) {
    return {
      caution: true,
      text: "🧣 Clima freddo: copriti bene prima di uscire per fare la spesa o altre commissioni.",
    };
  }
  return {
    caution: false,
    text: "☀️ Condizioni favorevoli: ottimo momento per uscire a fare la spesa o commissioni all'aperto.",
  };
}

function setWeatherControlsBusy(isBusy) {
  if (btnWeatherSearch) btnWeatherSearch.disabled = isBusy;
  if (btnWeatherGps) btnWeatherGps.disabled = isBusy;
  if (btnWeatherRefresh) btnWeatherRefresh.disabled = isBusy;
  if (btnWeatherManualApply) btnWeatherManualApply.disabled = isBusy;
  if (btnWeatherSettingsSave) btnWeatherSettingsSave.disabled = isBusy;
}

function closeWeatherSettingsPanel() {
  if (weatherSettingsPanel) {
    weatherSettingsPanel.style.display = "none";
  }
}

function openWeatherSettingsPanel() {
  if (!weatherSettingsPanel) return;
  closeManualZonePanel();
  const settings = readWeatherSettings();
  if (weatherSettingProvider) weatherSettingProvider.value = settings.provider;
  if (weatherSettingTempUnit) weatherSettingTempUnit.value = settings.tempUnit;
  if (weatherSettingWindUnit) weatherSettingWindUnit.value = settings.windUnit;
  weatherSettingsPanel.style.display = "flex";
  if (weatherSettingProvider) weatherSettingProvider.focus();
}

function openManualZonePanel(prefillCity = "") {
  if (!weatherManualZonePanel) return;
  closeWeatherSettingsPanel();
  const saved = readSavedWeatherLocation();
  const quickVal = weatherCityInput ? weatherCityInput.value.trim() : "";
  const cityVal =
    prefillCity ||
    quickVal ||
    (saved.type === "zone" || saved.type === "city" ? saved.city || "" : "");

  if (weatherManualCityInput) {
    weatherManualCityInput.value = cityVal;
  }
  if (weatherManualPostalInput) {
    weatherManualPostalInput.value = saved.type === "zone" ? saved.postalCode || "" : "";
  }
  if (weatherManualCountryInput) {
    weatherManualCountryInput.value =
      saved.type === "zone" && saved.countryCode ? saved.countryCode : "IT";
  }

  weatherManualZonePanel.style.display = "flex";
  if (weatherManualPostalInput && cityVal) {
    weatherManualPostalInput.focus();
  } else if (weatherManualCityInput) {
    weatherManualCityInput.focus();
  }
}

function closeManualZonePanel() {
  if (weatherManualZonePanel) {
    weatherManualZonePanel.style.display = "none";
  }
}

function renderWeatherStatusMessage(message, isError = false, actionType = "") {
  if (!weatherContentBody) return;
  const cls = isError ? "weather-error-state" : "weather-loading-state";
  const buttons = [];

  if (actionType === "missing-key") {
    buttons.push(
      `<button type="button" id="btn-weather-open-settings" class="btn-outline-primary btn-sm-export">⚙️ Apri Impostazioni</button>`,
      `<button type="button" id="btn-weather-use-auto" class="btn-outline btn-sm-export">🌐 Usa Automatico / Open-Meteo</button>`
    );
  } else if (isError || actionType === "manual" || actionType === "gps") {
    buttons.push(
      `<button type="button" id="btn-weather-manual-zone" class="btn-outline-primary btn-sm-export">📍 Seleziona manualmente la tua zona</button>`
    );
  }

  if (actionType === "gps") {
    buttons.push(
      `<button type="button" id="btn-weather-retry-gps" class="btn-outline btn-sm-export">🔄 Riprova GPS</button>`,
      `<button type="button" id="btn-weather-inline-retry" class="btn-outline btn-sm-export">↩️ Ultima zona salvata</button>`
    );
  } else if (actionType === "auth") {
    const currentHref = typeof window !== "undefined" ? window.location.href : "/";
    buttons.push(
      `<button type="button" id="btn-weather-use-direct" class="btn-outline-primary btn-sm-export">🌐 Usa Meteo Diretto</button>`,
      `<a href="${escapeHtml(currentHref)}" target="_blank" rel="noopener noreferrer" class="btn-outline btn-sm-export">🔗 Apri in nuova scheda</a>`,
      `<button type="button" id="btn-weather-troubleshooting" class="btn-outline btn-sm-export">🔧 Troubleshooting</button>`,
      `<button type="button" id="btn-weather-inline-retry" class="btn-outline btn-sm-export">🔄 Riprova</button>`
    );
  } else if (actionType === "retry") {
    buttons.push(
      `<button type="button" id="btn-weather-inline-retry" class="btn-outline btn-sm-export">🔄 Riprova</button>`
    );
  }

  const actionsHtml =
    buttons.length > 0 ? `<div class="weather-status-actions">${buttons.join("")}</div>` : "";

  weatherContentBody.innerHTML = `<div class="${cls}"><div>${escapeHtml(message)}</div>${actionsHtml}</div>`;

  const openSettingsBtn = document.getElementById("btn-weather-open-settings");
  if (openSettingsBtn) {
    openSettingsBtn.addEventListener("click", () => {
      openWeatherSettingsPanel();
    });
  }
  const useAutoBtn = document.getElementById("btn-weather-use-auto");
  if (useAutoBtn) {
    useAutoBtn.addEventListener("click", () => {
      const next = { ...readWeatherSettings(), provider: "auto" };
      saveWeatherSettings(next);
      if (weatherSettingProvider) weatherSettingProvider.value = "auto";
      fetchCurrentWeather(readSavedWeatherLocation(), false);
    });
  }
  const useDirectBtn = document.getElementById("btn-weather-use-direct");
  if (useDirectBtn) {
    useDirectBtn.addEventListener("click", () => {
      const next = { ...readWeatherSettings(), provider: "openmeteo" };
      saveWeatherSettings(next);
      if (weatherSettingProvider) weatherSettingProvider.value = "openmeteo";
      fetchCurrentWeather(readSavedWeatherLocation(), false);
    });
  }
  const manualZoneBtn = document.getElementById("btn-weather-manual-zone");
  if (manualZoneBtn) {
    manualZoneBtn.addEventListener("click", () => {
      openManualZonePanel();
    });
  }
  const retryGpsBtn = document.getElementById("btn-weather-retry-gps");
  if (retryGpsBtn && btnWeatherGps) {
    retryGpsBtn.addEventListener("click", () => {
      btnWeatherGps.click();
    });
  }
  const tsBtn = document.getElementById("btn-weather-troubleshooting");
  if (tsBtn) {
    tsBtn.addEventListener("click", () => {
      if (typeof openTroubleshootingModal === "function") openTroubleshootingModal();
    });
  }
  const retryBtn = document.getElementById("btn-weather-inline-retry");
  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      fetchCurrentWeather(readSavedWeatherLocation(), false);
    });
  }
}

function formatWeatherObservedTime(isoStr) {
  if (!isoStr) return "";
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function isAllowedWeatherIconUrl(url) {
  if (typeof url !== "string") return false;
  return (
    /^https:\/\/maps\.gstatic\.com\/weather\/[A-Za-z0-9/_-]+\.png$/.test(url) ||
    /^https:\/\/openweathermap\.org\/img\/wn\/[0-9]{2}[dn]@2x\.png$/.test(url)
  );
}

function renderWeatherCardData(data) {
  if (!weatherContentBody || !data) return;
  lastWeatherPayload = data;

  const settings = readWeatherSettings();
  const emojiFallback = getWeatherFallbackEmoji(data.conditionType, data.isDaytime);
  const safeIconUrl = isAllowedWeatherIconUrl(data.iconUrl) ? data.iconUrl : "";

  const tempDisplay = formatWeatherTemp(data.temperatureC, settings, true) || "—";
  const feelsFormatted = formatWeatherTemp(data.feelsLikeC, settings, true);
  const feelsDisplay = feelsFormatted ? `Percepita ${feelsFormatted}` : "";
  const minFormatted = formatWeatherTemp(data.tempMinC, settings, false);
  const maxFormatted = formatWeatherTemp(data.tempMaxC, settings, false);
  const minMaxDisplay = minFormatted && maxFormatted ? `${minFormatted} / ${maxFormatted}` : null;
  const windDisplay = formatWeatherWind(data.windKmh, settings);

  const observedClock = formatWeatherObservedTime(data.observedAt);
  const providerPart = data.providerLabel ? ` • ${data.providerLabel}` : "";
  const timePart = observedClock ? ` • Agg. ${observedClock}` : "";
  if (weatherLocationSubtitle) {
    weatherLocationSubtitle.textContent = `📍 ${data.locationName}${providerPart}${timePart}`;
  }

  const tip = buildWeatherPlanningTip(data);
  const iconHtml = safeIconUrl
    ? `<img src="${escapeHtml(safeIconUrl)}" alt="${escapeHtml(data.conditionText || "Meteo")}" class="weather-icon-img">`
    : `<span>${emojiFallback}</span>`;

  const hasPressure = data.pressureHpa !== null && data.pressureHpa !== undefined && Number.isFinite(Number(data.pressureHpa));
  const hasVisibility = data.visibilityKm !== null && data.visibilityKm !== undefined && Number.isFinite(Number(data.visibilityKm));

  weatherContentBody.innerHTML = `
    <div class="weather-main-row">
      <div class="weather-primary-info">
        <div class="weather-icon-wrap" id="weather-icon-wrap">${iconHtml}</div>
        <div>
          <div class="weather-temp-value">${escapeHtml(tempDisplay)}</div>
          <div class="weather-condition-label">${escapeHtml(data.conditionText || "Variabile")}</div>
          ${feelsDisplay ? `<div class="weather-feels-like">${escapeHtml(feelsDisplay)}</div>` : ""}
        </div>
      </div>
      <div class="weather-metrics-grid">
        <div class="weather-metric-item">
          <span class="weather-metric-label">💧 Pioggia</span>
          <span class="weather-metric-val">${escapeHtml(String(data.precipProbabilityPct ?? 0))}%</span>
        </div>
        <div class="weather-metric-item">
          <span class="weather-metric-label">💨 Vento</span>
          <span class="weather-metric-val">${escapeHtml(windDisplay)}</span>
        </div>
        <div class="weather-metric-item">
          <span class="weather-metric-label">💦 Umidità</span>
          <span class="weather-metric-val">${
            data.humidityPct !== null && data.humidityPct !== undefined ? `${escapeHtml(String(data.humidityPct))}%` : "—"
          }</span>
        </div>
        ${
          minMaxDisplay
            ? `<div class="weather-metric-item">
                <span class="weather-metric-label">🌡️ Min / Max</span>
                <span class="weather-metric-val">${escapeHtml(minMaxDisplay)}</span>
              </div>`
            : ""
        }
        ${
          hasPressure
            ? `<div class="weather-metric-item">
                <span class="weather-metric-label">📊 Pressione</span>
                <span class="weather-metric-val">${escapeHtml(String(data.pressureHpa))} hPa</span>
              </div>`
            : ""
        }
        ${
          hasVisibility
            ? `<div class="weather-metric-item">
                <span class="weather-metric-label">👁️ Visibilità</span>
                <span class="weather-metric-val">${escapeHtml(String(data.visibilityKm))} km</span>
              </div>`
            : ""
        }
      </div>
    </div>
    <div class="weather-planning-tip ${tip.caution ? "is-caution" : ""}">
      ${escapeHtml(tip.text)}
    </div>
  `;

  if (safeIconUrl) {
    const imgEl = weatherContentBody.querySelector(".weather-icon-img");
    const wrapEl = document.getElementById("weather-icon-wrap");
    if (imgEl && wrapEl) {
      imgEl.addEventListener("error", () => {
        wrapEl.textContent = emojiFallback;
      });
    }
  }
}

function mapClientWmoCodeToWeatherInfo(wmoCode) {
  const code = Number(wmoCode);
  if (code === 0) return { type: "CLEAR", text: "Sereno" };
  if (code === 1) return { type: "MOSTLY_CLEAR", text: "Prevalentemente sereno" };
  if (code === 2) return { type: "PARTLY_CLOUDY", text: "Parzialmente nuvoloso" };
  if (code === 3) return { type: "CLOUDY", text: "Nuvoloso" };
  if (code === 45 || code === 48) return { type: "MOSTLY_CLOUDY", text: "Nebbia o foschia" };
  if (code === 51 || code === 53 || code === 55) return { type: "LIGHT_RAIN", text: "Pioviggine" };
  if (code === 56 || code === 57) return { type: "RAIN_AND_SNOW", text: "Pioggia gelata" };
  if (code === 61 || code === 80) return { type: "LIGHT_RAIN", text: "Pioggia leggera" };
  if (code === 63 || code === 81) return { type: "RAIN", text: "Pioggia moderata" };
  if (code === 65 || code === 82) return { type: "HEAVY_RAIN", text: "Pioggia forte" };
  if (code === 66 || code === 67) return { type: "RAIN_AND_SNOW", text: "Pioggia mista a neve" };
  if (code === 71 || code === 73 || code === 77 || code === 85) return { type: "SNOW", text: "Neve" };
  if (code === 75 || code === 86) return { type: "HEAVY_SNOW", text: "Neve intensa" };
  if (code === 95) return { type: "THUNDERSTORM", text: "Temporale" };
  if (code === 96 || code === 99) return { type: "HEAVY_THUNDERSTORM", text: "Temporale con grandine" };
  return { type: "PARTLY_CLOUDY", text: "Variabile" };
}

function cleanWeatherCityText(raw) {
  return String(raw || "")
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/^[,\s.;:]+|[,\s.;:]+$/g, "")
    .trim()
    .slice(0, 100);
}

async function resolveClientOpenMeteoLocation(locationObj, signal) {
  if (
    locationObj?.type === "coords" &&
    Number.isFinite(Number(locationObj.lat)) &&
    Number.isFinite(Number(locationObj.lng))
  ) {
    return {
      lat: Number(locationObj.lat),
      lng: Number(locationObj.lng),
      locationName: cleanWeatherCityText(locationObj.label) || "Posizione attuale",
    };
  }

  const rawCity =
    locationObj?.type === "zone"
      ? cleanWeatherCityText(locationObj.city)
      : cleanWeatherCityText(locationObj?.city || DEFAULT_WEATHER_LOCATION.city);
  const rawPostal =
    locationObj?.type === "zone"
      ? String(locationObj.postalCode || "").trim().toUpperCase().replace(/[^A-Z0-9\s-]/g, "")
      : "";
  const rawCountry =
    locationObj?.type === "zone"
      ? String(locationObj.countryCode || "").trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2)
      : "";

  const directPostalMatch = !rawPostal && rawCity && /^\d{5}$/.test(rawCity) ? rawCity : "";
  const effectivePostal = rawPostal || directPostalMatch;
  const effectiveCountry = rawCountry || "IT";

  if (effectivePostal && effectivePostal.length >= 3) {
    try {
      const zipRes = await fetch(
        `https://api.zippopotam.us/${encodeURIComponent(effectiveCountry.toLowerCase())}/${encodeURIComponent(effectivePostal)}`,
        { signal }
      );
      if (zipRes.ok) {
        const zipJson = await zipRes.json().catch(() => null);
        const firstPlace = Array.isArray(zipJson?.places) ? zipJson.places[0] : null;
        const lat = Number(firstPlace?.latitude);
        const lng = Number(firstPlace?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const placeName = String(firstPlace["place name"] || rawCity || effectivePostal).trim();
          const countryLabel = String(zipJson?.country || effectiveCountry).trim();
          return {
            lat,
            lng,
            locationName: [placeName, countryLabel].filter(Boolean).join(", "),
          };
        }
      }
    } catch {}
  }

  const baseQuery = rawCity || effectivePostal || "Roma";
  const withoutParens = baseQuery.replace(/\s*\([A-Za-z]{2,4}\)\s*/g, " ").replace(/\s+/g, " ").trim();
  const beforeComma = withoutParens.includes(",") ? withoutParens.split(",")[0].trim() : "";
  const candidates = [...new Set([baseQuery, withoutParens, beforeComma].filter((s) => s && s.length >= 2))];
  const targetCountry = rawCountry || (!baseQuery.includes(",") ? "IT" : "");

  for (const candidateName of candidates) {
    const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
    geoUrl.searchParams.set("name", candidateName);
    geoUrl.searchParams.set("count", "6");
    geoUrl.searchParams.set("language", "it");
    geoUrl.searchParams.set("format", "json");
    if (rawCountry) geoUrl.searchParams.set("countryCode", rawCountry);

    const geoRes = await fetch(geoUrl.toString(), { signal });
    if (!geoRes.ok) continue;
    const geoJson = await geoRes.json().catch(() => null);
    const list = Array.isArray(geoJson?.results) ? geoJson.results : [];
    const best =
      (targetCountry
        ? list.find((item) => String(item.country_code || "").toUpperCase() === targetCountry)
        : null) || list[0];

    if (best && Number.isFinite(Number(best.latitude)) && Number.isFinite(Number(best.longitude))) {
      return {
        lat: Number(best.latitude),
        lng: Number(best.longitude),
        locationName: [best.name, best.country].filter(Boolean).join(", ") || candidateName,
      };
    }
  }

  return null;
}

async function fetchClientOpenMeteoWeather(locationObj, signal) {
  const geo = await resolveClientOpenMeteoLocation(locationObj, signal);
  if (!geo) {
    return {
      ok: false,
      notFound: true,
      error: "Località non trovata. Verifica il nome della città oppure inserisci CAP e codice nazione.",
    };
  }

  const omUrl = new URL("https://api.open-meteo.com/v1/forecast");
  omUrl.searchParams.set("latitude", String(geo.lat));
  omUrl.searchParams.set("longitude", String(geo.lng));
  omUrl.searchParams.set(
    "current",
    "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,surface_pressure,wind_speed_10m"
  );
  omUrl.searchParams.set("daily", "temperature_2m_max,temperature_2m_min,precipitation_probability_max");
  omUrl.searchParams.set("forecast_days", "1");
  omUrl.searchParams.set("timezone", "auto");

  const omRes = await fetch(omUrl.toString(), { signal });
  if (!omRes.ok) {
    return { ok: false, error: "Servizio meteo diretto momentaneamente non raggiungibile." };
  }
  const omJson = await omRes.json().catch(() => null);
  const cur = omJson?.current;
  if (!cur || typeof cur !== "object") {
    return { ok: false, error: "Dati meteo non validi dal servizio diretto." };
  }

  const wmo = mapClientWmoCodeToWeatherInfo(cur.weather_code);
  const tempDeg = Number(cur.temperature_2m);
  const feelsDeg = Number(cur.apparent_temperature);
  const humidity = Number(cur.relative_humidity_2m);
  const windKmh = Number(cur.wind_speed_10m);
  const pressure = Number(cur.surface_pressure);
  const precipMm = Number(cur.precipitation);
  const dailyMax = Number(omJson?.daily?.temperature_2m_max?.[0]);
  const dailyMin = Number(omJson?.daily?.temperature_2m_min?.[0]);
  const dailyPop = Number(omJson?.daily?.precipitation_probability_max?.[0]);

  return {
    ok: true,
    data: {
      provider: "openmeteo",
      providerLabel: "Open-Meteo",
      locationName: geo.locationName || "Posizione attuale",
      lat: Number(geo.lat.toFixed(4)),
      lng: Number(geo.lng.toFixed(4)),
      isDaytime: cur.is_day !== 0,
      conditionType: wmo.type,
      conditionText: wmo.text,
      iconUrl: "",
      temperatureC: Number.isFinite(tempDeg) ? Math.round(tempDeg * 10) / 10 : null,
      feelsLikeC: Number.isFinite(feelsDeg) ? Math.round(feelsDeg * 10) / 10 : null,
      tempMaxC: Number.isFinite(dailyMax) ? Math.round(dailyMax * 10) / 10 : null,
      tempMinC: Number.isFinite(dailyMin) ? Math.round(dailyMin * 10) / 10 : null,
      humidityPct: Number.isFinite(humidity) ? Math.round(humidity) : null,
      windKmh: Number.isFinite(windKmh) ? Math.round(windKmh) : null,
      precipProbabilityPct: Number.isFinite(dailyPop) ? Math.round(dailyPop) : 0,
      precipMm: Number.isFinite(precipMm) ? Math.round(precipMm * 10) / 10 : 0,
      pressureHpa: Number.isFinite(pressure) ? Math.round(pressure) : null,
      visibilityKm: null,
      uvIndex: null,
      observedAt: new Date().toISOString(),
    },
  };
}

function applySuccessfulWeatherResponse(locationObj, weatherData, persistChoice) {
  if (persistChoice) {
    if (locationObj?.type === "coords") {
      saveWeatherLocation({
        type: "coords",
        lat: locationObj.lat,
        lng: locationObj.lng,
        label: weatherData.locationName || "",
      });
    } else if (locationObj?.type === "zone") {
      saveWeatherLocation({
        type: "zone",
        city: String(locationObj.city || ""),
        postalCode: String(locationObj.postalCode || ""),
        countryCode: String(locationObj.countryCode || ""),
        label: weatherData.locationName || "",
      });
    } else {
      saveWeatherLocation({
        type: "city",
        city: String(locationObj?.city || weatherData.locationName || DEFAULT_WEATHER_LOCATION.city),
      });
    }
  }

  if (weatherCityInput && document.activeElement !== weatherCityInput) {
    weatherCityInput.value =
      locationObj?.type === "city"
        ? String(locationObj.city || weatherData.locationName || "")
        : String(weatherData.locationName || "");
  }

  closeManualZonePanel();
  renderWeatherCardData(weatherData);
}

async function fetchCurrentWeather(locationObj, persistChoice = false) {
  if (!indexWeatherCard || !weatherContentBody) return;

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    renderWeatherStatusMessage(
      "Sei offline: il meteo attuale si aggiornerà automaticamente appena torni connesso.",
      true,
      "retry"
    );
    return;
  }

  const reqId = ++activeWeatherRequestId;
  const settings = readWeatherSettings();
  const allowDirectFallback = settings.provider === "auto" || settings.provider === "openmeteo";
  setWeatherControlsBusy(true);
  renderWeatherStatusMessage("Caricamento meteo attuale...");

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;

  try {
    if (!isHttpProtocol()) {
      const directRes = await fetchClientOpenMeteoWeather(locationObj, controller ? controller.signal : undefined);
      if (timeoutId) clearTimeout(timeoutId);
      if (reqId !== activeWeatherRequestId) return;
      if (directRes.ok && directRes.data) {
        applySuccessfulWeatherResponse(locationObj, directRes.data, persistChoice);
      } else {
        renderWeatherStatusMessage(
          directRes.error || "Località non trovata. Inserisci città, CAP e codice nazione manualmente.",
          true,
          directRes.notFound ? "manual" : "retry"
        );
      }
      return;
    }

    const query = new URLSearchParams();
    query.set("provider", settings.provider);

    if (locationObj?.type === "coords" && Number.isFinite(locationObj.lat) && Number.isFinite(locationObj.lng)) {
      query.set("lat", String(locationObj.lat));
      query.set("lng", String(locationObj.lng));
    } else if (locationObj?.type === "zone") {
      const city = cleanWeatherCityText(locationObj.city);
      const postalCode = String(locationObj.postalCode || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9\s-]/g, "");
      const countryCode = String(locationObj.countryCode || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, "")
        .slice(0, 2);
      if (city) query.set("city", city);
      if (postalCode) query.set("postalCode", postalCode);
      if (countryCode) query.set("countryCode", countryCode);
    } else {
      const city = cleanWeatherCityText(locationObj?.city || DEFAULT_WEATHER_LOCATION.city);
      query.set("city", city || DEFAULT_WEATHER_LOCATION.city);
    }

    const res = await fetch(`/api/weather?${query.toString()}`, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller ? controller.signal : undefined,
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const isHtmlOrAuthRedirect =
      res.status === 401 ||
      res.status === 403 ||
      res.redirected ||
      contentType.includes("text/html");

    if (isHtmlOrAuthRedirect) {
      if (allowDirectFallback) {
        const directRes = await fetchClientOpenMeteoWeather(locationObj, controller ? controller.signal : undefined);
        if (timeoutId) clearTimeout(timeoutId);
        if (reqId !== activeWeatherRequestId) return;
        if (directRes.ok && directRes.data) {
          applySuccessfulWeatherResponse(locationObj, directRes.data, persistChoice);
          return;
        }
      }
      if (timeoutId) clearTimeout(timeoutId);
      if (reqId !== activeWeatherRequestId) return;
      renderWeatherStatusMessage(
        "Il browser sul dispositivo sta bloccando un cookie di sessione o l'accesso al servizio meteo locale. Premi 'Usa Meteo Diretto' o apri in una nuova scheda.",
        true,
        "auth"
      );
      if (typeof runConnectionDiagnostics === "function") {
        runConnectionDiagnostics(false).catch(() => {});
      }
      return;
    }

    const json = await res.json().catch(() => null);
    if (reqId !== activeWeatherRequestId) {
      if (timeoutId) clearTimeout(timeoutId);
      return;
    }

    if (res.status === 503 && json?.missingKey) {
      if (timeoutId) clearTimeout(timeoutId);
      renderWeatherStatusMessage(
        json?.error || "Provider non configurato sul server. Imposta OPENWEATHERMAP_API_KEY in Settings > Secrets oppure passa a Automatico.",
        true,
        "missing-key"
      );
      return;
    }

    if (res.status === 429 || json?.quotaExceeded === true || json?.error?.status === "RESOURCE_EXHAUSTED") {
      if (timeoutId) clearTimeout(timeoutId);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("gmp-quota-exceeded"));
      }
      renderWeatherStatusMessage(
        "Servizio meteo temporaneamente non disponibile per limite richieste. Riprova più tardi.",
        true,
        "retry"
      );
      return;
    }

    if (res.status === 404 || json?.notFound === true || res.status === 400) {
      if (allowDirectFallback && res.status === 404) {
        const directRes = await fetchClientOpenMeteoWeather(locationObj, controller ? controller.signal : undefined);
        if (timeoutId) clearTimeout(timeoutId);
        if (reqId !== activeWeatherRequestId) return;
        if (directRes.ok && directRes.data) {
          applySuccessfulWeatherResponse(locationObj, directRes.data, persistChoice);
          return;
        }
      }
      if (timeoutId) clearTimeout(timeoutId);
      renderWeatherStatusMessage(
        json?.error || "Località non trovata. Usa il pulsante qui sotto per inserire città, CAP o codice nazione.",
        true,
        "manual"
      );
      return;
    }

    if (!res.ok || !json?.ok || !json?.data) {
      if (allowDirectFallback) {
        const directRes = await fetchClientOpenMeteoWeather(locationObj, controller ? controller.signal : undefined);
        if (timeoutId) clearTimeout(timeoutId);
        if (reqId !== activeWeatherRequestId) return;
        if (directRes.ok && directRes.data) {
          applySuccessfulWeatherResponse(locationObj, directRes.data, persistChoice);
          return;
        }
      }
      if (timeoutId) clearTimeout(timeoutId);
      renderWeatherStatusMessage(
        json?.error || "Servizio meteo momentaneamente non raggiungibile dal server. Riprova o seleziona manualmente la zona.",
        true,
        "retry"
      );
      return;
    }

    if (timeoutId) clearTimeout(timeoutId);
    applySuccessfulWeatherResponse(locationObj, json.data, persistChoice);
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    if (!isTimeout && allowDirectFallback) {
      try {
        const directRes = await fetchClientOpenMeteoWeather(locationObj, controller ? controller.signal : undefined);
        if (timeoutId) clearTimeout(timeoutId);
        if (reqId !== activeWeatherRequestId) return;
        if (directRes.ok && directRes.data) {
          applySuccessfulWeatherResponse(locationObj, directRes.data, persistChoice);
          return;
        }
        if (directRes.notFound) {
          renderWeatherStatusMessage(directRes.error || "Località non trovata.", true, "manual");
          return;
        }
      } catch {}
    }
    if (timeoutId) clearTimeout(timeoutId);
    if (reqId !== activeWeatherRequestId) return;
    renderWeatherStatusMessage(
      isTimeout
        ? "Connessione lenta: il servizio meteo non ha risposto in tempo. Riprova o seleziona manualmente la tua zona."
        : "Connessione al servizio meteo non riuscita. Verifica rete, cookie o premi 'Usa Meteo Diretto'.",
      true,
      "auth"
    );
  } finally {
    if (reqId === activeWeatherRequestId) {
      setWeatherControlsBusy(false);
    }
  }
}

function initIndexWeatherWidget() {
  if (!indexWeatherCard) return;

  const saved = readSavedWeatherLocation();
  if (weatherCityInput) {
    if (saved.type === "city") {
      weatherCityInput.value = saved.city;
    } else if (saved.type === "zone") {
      weatherCityInput.value =
        saved.label || [saved.city, saved.postalCode, saved.countryCode].filter(Boolean).join(", ");
    } else {
      weatherCityInput.value = saved.label || "";
    }
  }

  if (weatherCityForm) {
    weatherCityForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const rawVal = weatherCityInput ? weatherCityInput.value : "";
      const city = rawVal
        .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
        .replace(/\s+/g, " ")
        .trim();
      if (city.length < 2) {
        showToast("Inserisci almeno 2 caratteri oppure usa la selezione manuale con CAP.");
        openManualZonePanel("");
        return;
      }
      if (weatherCityInput) weatherCityInput.value = city;
      fetchCurrentWeather({ type: "city", city }, true);
    });
  }

  if (weatherManualZonePanel) {
    weatherManualZonePanel.addEventListener("submit", (e) => {
      e.preventDefault();
      const city = (weatherManualCityInput ? weatherManualCityInput.value : "")
        .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
        .replace(/\s+/g, " ")
        .trim();
      const postalCode = (weatherManualPostalInput ? weatherManualPostalInput.value : "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9\s-]/g, "");
      const rawCountry = (weatherManualCountryInput ? weatherManualCountryInput.value : "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, "");

      if (rawCountry && rawCountry.length !== 2) {
        showToast("Il codice nazione deve essere di 2 lettere (es. IT, CH, FR).");
        if (weatherManualCountryInput) weatherManualCountryInput.focus();
        return;
      }
      if (city.length < 2 && postalCode.length < 3) {
        showToast("Inserisci almeno la città o un CAP valido (min. 3 caratteri).");
        if (weatherManualPostalInput) weatherManualPostalInput.focus();
        return;
      }

      if (weatherManualCityInput) weatherManualCityInput.value = city;
      if (weatherManualPostalInput) weatherManualPostalInput.value = postalCode;
      if (weatherManualCountryInput) weatherManualCountryInput.value = rawCountry;

      fetchCurrentWeather(
        {
          type: "zone",
          city,
          postalCode,
          countryCode: rawCountry,
        },
        true
      );
    });
  }

  if (btnWeatherManualClose) {
    btnWeatherManualClose.addEventListener("click", closeManualZonePanel);
  }
  if (btnWeatherManualCancel) {
    btnWeatherManualCancel.addEventListener("click", closeManualZonePanel);
  }

  if (btnWeatherSettings) {
    btnWeatherSettings.addEventListener("click", () => {
      if (weatherSettingsPanel && weatherSettingsPanel.style.display !== "none") {
        closeWeatherSettingsPanel();
      } else {
        openWeatherSettingsPanel();
      }
    });
  }
  if (btnWeatherSettingsClose) {
    btnWeatherSettingsClose.addEventListener("click", closeWeatherSettingsPanel);
  }
  if (btnWeatherSettingsCancel) {
    btnWeatherSettingsCancel.addEventListener("click", closeWeatherSettingsPanel);
  }
  if (btnWeatherSettingsZone) {
    btnWeatherSettingsZone.addEventListener("click", () => {
      closeWeatherSettingsPanel();
      openManualZonePanel();
    });
  }
  if (weatherSettingsPanel) {
    weatherSettingsPanel.addEventListener("submit", (e) => {
      e.preventDefault();
      const prevSettings = readWeatherSettings();
      const providerVal = weatherSettingProvider ? weatherSettingProvider.value : "auto";
      const nextSettings = {
        provider: ["auto", "openweathermap", "google", "openmeteo"].includes(providerVal)
          ? providerVal
          : "auto",
        tempUnit: weatherSettingTempUnit && weatherSettingTempUnit.value === "F" ? "F" : "C",
        windUnit: weatherSettingWindUnit && weatherSettingWindUnit.value === "ms" ? "ms" : "kmh",
      };

      saveWeatherSettings(nextSettings);
      closeWeatherSettingsPanel();
      showToast("Impostazioni meteo salvate.");

      if (nextSettings.provider !== prevSettings.provider || !lastWeatherPayload) {
        fetchCurrentWeather(readSavedWeatherLocation(), false);
      } else {
        renderWeatherCardData(lastWeatherPayload);
      }
    });
  }

  if (btnWeatherGps) {
    btnWeatherGps.addEventListener("click", () => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        renderWeatherStatusMessage(
          "Geolocalizzazione non supportata da questo browser. Seleziona manualmente la tua zona con città, CAP o codice nazione.",
          true,
          "gps"
        );
        return;
      }
      setWeatherControlsBusy(true);
      renderWeatherStatusMessage("Rilevamento della tua posizione attuale...");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          fetchCurrentWeather(
            {
              type: "coords",
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
            },
            true
          );
        },
        (err) => {
          setWeatherControlsBusy(false);
          let reasonMsg = "Impossibile rilevare la posizione GPS dal dispositivo.";
          if (err && err.code === 1) {
            reasonMsg = "Permesso di geolocalizzazione negato dal browser o dal dispositivo.";
          } else if (err && err.code === 2) {
            reasonMsg = "Posizione GPS momentaneamente non disponibile sul dispositivo.";
          } else if (err && err.code === 3) {
            reasonMsg = "Rilevamento posizione GPS scaduto (timeout).";
          }
          renderWeatherStatusMessage(
            `${reasonMsg} Seleziona manualmente la tua zona inserendo città, CAP o codice nazione.`,
            true,
            "gps"
          );
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
      );
    });
  }

  if (btnWeatherRefresh) {
    btnWeatherRefresh.addEventListener("click", () => {
      fetchCurrentWeather(readSavedWeatherLocation(), false);
    });
  }

  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      fetchCurrentWeather(readSavedWeatherLocation(), false);
    });
  }

  fetchCurrentWeather(saved, false);
}

// ==============================================================================
// 13F. BUDGET CATEGORIA, SPESE RICORRENTI, SPESE RAPIDE 1-TAP, INDEXEDDB & SYNC
// ==============================================================================
const categoryBudgetsBarsEl = document.getElementById("category-budgets-bars");
const categoryBudgetsFormEl = document.getElementById("category-budgets-form");
const btnToggleBudgetEditor = document.getElementById("btn-toggle-budget-editor");
const categoryBudgetsSubtitleEl = document.getElementById("category-budgets-subtitle");

const recurringExpenseFormEl = document.getElementById("recurring-expense-form");
const recExpDescInput = document.getElementById("rec-exp-desc");
const recExpStoreInput = document.getElementById("rec-exp-store");
const recExpAmountInput = document.getElementById("rec-exp-amount");
const recExpCategorySelect = document.getElementById("rec-exp-category");
const recExpFrequencySelect = document.getElementById("rec-exp-frequency");
const recExpDayInput = document.getElementById("rec-exp-day");
const recExpDayLabel = document.getElementById("rec-exp-day-label");
const recurringExpensesListEl = document.getElementById("recurring-expenses-list");
const recurringExpensesEmptyEl = document.getElementById("recurring-expenses-empty");
const btnRunRecurringNow = document.getElementById("btn-run-recurring-now");

const indexQuickPresetsBarEl = document.getElementById("index-quick-presets-bar");
const btnToggleQuickPresetsEditor = document.getElementById("btn-toggle-quick-presets-editor");
const quickPresetsEditorEl = document.getElementById("quick-presets-editor");
const quickPresetsManageListEl = document.getElementById("quick-presets-manage-list");
const btnResetQuickPresets = document.getElementById("btn-reset-quick-presets");
const qpIconInput = document.getElementById("qp-icon");
const qpLabelInput = document.getElementById("qp-label");
const qpAmountInput = document.getElementById("qp-amount");
const qpCategorySelect = document.getElementById("qp-category");
const qpStoreInput = document.getElementById("qp-store");

const btnCloudSync = document.getElementById("btn-cloud-sync");
const cloudSyncBtnLabel = document.getElementById("cloud-sync-btn-label");
const cloudSyncOverlay = document.getElementById("cloud-sync-overlay");
const cloudSyncCloseBtn = document.getElementById("cloud-sync-close-btn");
const cloudSyncDoneBtn = document.getElementById("cloud-sync-done-btn");
const cloudSyncAccountTitle = document.getElementById("cloud-sync-account-title");
const cloudSyncAccountSubtitle = document.getElementById("cloud-sync-account-subtitle");
const cloudSyncStateBadge = document.getElementById("cloud-sync-state-badge");
const cloudSyncLastSync = document.getElementById("cloud-sync-last-sync");
const cloudSyncErrorBox = document.getElementById("cloud-sync-error-box");
const btnCloudGoogleSignin = document.getElementById("btn-cloud-google-signin");
const btnCloudSyncNow = document.getElementById("btn-cloud-sync-now");
const btnCloudSignout = document.getElementById("btn-cloud-signout");

function normalizeCategoryBudgetsLocal(raw) {
  if (typeof window !== "undefined" && window.AppEnhancements?.normalizeCategoryBudgets) {
    return window.AppEnhancements.normalizeCategoryBudgets(raw);
  }
  const cats = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];
  const out = {};
  cats.forEach((c) => {
    const n = Number(raw?.[c]);
    out[c] = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  });
  return out;
}

let categoryBudgets = (() => {
  try {
    const raw = localStorage.getItem(CATEGORY_BUDGETS_KEY);
    return normalizeCategoryBudgetsLocal(raw ? JSON.parse(raw) : {});
  } catch {
    return normalizeCategoryBudgetsLocal({});
  }
})();

let recurringExpenses = (() => {
  try {
    const raw = localStorage.getItem(RECURRING_EXPENSES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
})();

let quickPresets = (() => {
  const defaults =
    typeof window !== "undefined" && Array.isArray(window.AppEnhancements?.DEFAULT_QUICK_PRESETS)
      ? window.AppEnhancements.DEFAULT_QUICK_PRESETS
      : [];
  try {
    const raw = localStorage.getItem(QUICK_PRESETS_KEY);
    if (raw === null) return defaults.map((p) => ({ ...p }));
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : defaults.map((p) => ({ ...p }));
  } catch {
    return defaults.map((p) => ({ ...p }));
  }
})();

function saveCategoryBudgets() {
  categoryBudgetsUpdatedAt = Date.now();
  persistAppKey(CATEGORY_BUDGETS_UPDATED_AT_KEY, categoryBudgetsUpdatedAt, { syncCloud: false });
  persistAppKey(CATEGORY_BUDGETS_KEY, categoryBudgets, { syncCloud: true });
}

function saveRecurringExpenses() {
  persistAppKey(RECURRING_EXPENSES_KEY, recurringExpenses, { syncCloud: true });
}

function saveQuickPresets() {
  persistAppKey(QUICK_PRESETS_KEY, quickPresets, { syncCloud: true });
}

function getCurrentMonthExpensesList() {
  const monthKey = getTodayDateString().slice(0, 7);
  return (Array.isArray(expenseHistory) ? expenseHistory : []).filter(
    (exp) => getExpenseDateInfo(exp).monthKey === monthKey
  );
}

function getCategoryBudgetStatsForMonth() {
  const monthExps = getCurrentMonthExpensesList();
  if (typeof window !== "undefined" && window.AppEnhancements?.computeCategoryBudgetStats) {
    return window.AppEnhancements.computeCategoryBudgetStats(categoryBudgets, monthExps);
  }
  return [];
}

function getCategoryBudgetAlertMessage(category) {
  const stats = getCategoryBudgetStatsForMonth();
  const match = stats.find((s) => s.category === category);
  if (!match || match.budget <= 0) return "";
  if (match.status === "exceeded") {
    return `⚠️ Budget ${category} superato: € ${match.spent.toFixed(2)} / € ${match.budget.toFixed(2)}!`;
  }
  if (match.status === "warning") {
    return `⚠️ Sei al ${match.rawPct}% del budget ${category} (€ ${match.spent.toFixed(2)} / € ${match.budget.toFixed(2)}).`;
  }
  return "";
}

function renderCategoryBudgets() {
  const cats = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];
  cats.forEach((cat) => {
    const inp = document.getElementById(`budget-input-${cat}`);
    if (inp && document.activeElement !== inp) {
      inp.value = categoryBudgets[cat] > 0 ? String(categoryBudgets[cat]) : "";
    }
  });

  if (!categoryBudgetsBarsEl) return;
  const stats = getCategoryBudgetStatsForMonth();
  const configured = stats.filter((s) => s.budget > 0);
  const currentMonthLabel = formatMonthKeyLabel(getTodayDateString().slice(0, 7));
  if (categoryBudgetsSubtitleEl) {
    categoryBudgetsSubtitleEl.textContent =
      configured.length > 0
        ? `Monitoraggio spese di ${currentMonthLabel} rispetto ai limiti impostati`
        : `Imposta un limite mensile per tenere sotto controllo le spese di ${currentMonthLabel}`;
  }

  if (configured.length === 0) {
    categoryBudgetsBarsEl.innerHTML = `<div class="section-hint">Nessun limite impostato. Premi <strong>"✏️ Imposta Budget"</strong> per definire i tetti mensili per categoria.</div>`;
    return;
  }

  categoryBudgetsBarsEl.innerHTML = "";
  configured.forEach((item) => {
    const row = document.createElement("div");
    row.className = "category-budget-row";
    const statusClass =
      item.status === "exceeded" ? "is-exceeded" : item.status === "warning" ? "is-warning" : "";
    const statusLabel =
      item.status === "exceeded"
        ? `Superato (+€ ${Math.abs(item.remaining).toFixed(2)})`
        : item.status === "warning"
        ? `${item.rawPct}% · Quasi al limite`
        : `${item.rawPct}% · Rimangono € ${item.remaining.toFixed(2)}`;
    row.innerHTML = `
      <div class="category-budget-row-top">
        <span>${escapeHtml(item.category)}</span>
        <span class="category-budget-amounts ${statusClass}">€ ${item.spent.toFixed(2)} / € ${item.budget.toFixed(2)} (${escapeHtml(statusLabel)})</span>
      </div>
      <div class="category-budget-track">
        <div class="category-budget-fill ${statusClass}" style="width: ${item.pct}%;"></div>
      </div>
    `;
    categoryBudgetsBarsEl.appendChild(row);
  });
}

if (btnToggleBudgetEditor && categoryBudgetsFormEl) {
  btnToggleBudgetEditor.addEventListener("click", () => {
    const isOpen = categoryBudgetsFormEl.style.display !== "none";
    categoryBudgetsFormEl.style.display = isOpen ? "none" : "flex";
    btnToggleBudgetEditor.setAttribute("aria-expanded", isOpen ? "false" : "true");
    btnToggleBudgetEditor.textContent = isOpen ? "✏️ Imposta Budget" : "Chiudi ▴";
  });
}

if (categoryBudgetsFormEl) {
  categoryBudgetsFormEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const next = {};
    ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"].forEach((cat) => {
      const inp = document.getElementById(`budget-input-${cat}`);
      const val = parseFloat(inp?.value || "0");
      next[cat] = Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
    });
    categoryBudgets = normalizeCategoryBudgetsLocal(next);
    saveCategoryBudgets();
    renderCategoryBudgets();
    categoryBudgetsFormEl.style.display = "none";
    if (btnToggleBudgetEditor) {
      btnToggleBudgetEditor.setAttribute("aria-expanded", "false");
      btnToggleBudgetEditor.textContent = "✏️ Imposta Budget";
    }
    showToast("Budget mensili per categoria salvati.");
  });
}

function updateRecurringDayLabel() {
  if (!recExpDayLabel || !recExpDayInput || !recExpFrequencySelect) return;
  if (recExpFrequencySelect.value === "Settimanale") {
    recExpDayLabel.textContent = "Giorno settimana (1=Lun ... 7=Dom)";
    recExpDayInput.max = "7";
    if (Number(recExpDayInput.value) > 7) recExpDayInput.value = "1";
  } else {
    recExpDayLabel.textContent = "Giorno del mese (1-31)";
    recExpDayInput.max = "31";
  }
}

if (recExpFrequencySelect) {
  recExpFrequencySelect.addEventListener("change", updateRecurringDayLabel);
}

function renderRecurringExpenses() {
  if (!recurringExpensesListEl || !recurringExpensesEmptyEl) return;
  recurringExpensesListEl.innerHTML = "";

  if (!Array.isArray(recurringExpenses) || recurringExpenses.length === 0) {
    recurringExpensesEmptyEl.style.display = "block";
    return;
  }
  recurringExpensesEmptyEl.style.display = "none";

  const weekdayNames = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
  recurringExpenses.forEach((rule) => {
    const li = document.createElement("li");
    li.className = `recurring-expense-item ${rule.active === false ? "is-paused" : ""}`;
    const whenText =
      rule.frequency === "Settimanale"
        ? `Ogni settimana (${weekdayNames[(Number(rule.dayOfMonth || 1) - 1) % 7] || "Lun"})`
        : `Ogni mese il giorno ${Number(rule.dayOfMonth || 1)}`;
    const lastText = rule.lastAppliedKey ? ` · Ultima: ${rule.lastAppliedKey}` : "";

    const infoDiv = document.createElement("div");
    infoDiv.className = "recurring-expense-info";
    infoDiv.innerHTML = `
      <span class="recurring-expense-title">${escapeHtml(rule.description)}</span>
      <span class="recurring-expense-meta">${escapeHtml(rule.category)}${rule.store ? ` · ${escapeHtml(rule.store)}` : ""} · ${escapeHtml(whenText)}${escapeHtml(lastText)}</span>
    `;

    const rightDiv = document.createElement("div");
    rightDiv.className = "recurring-expense-right";

    const amountSpan = document.createElement("span");
    amountSpan.className = "recurring-expense-amount";
    amountSpan.textContent = `€ ${Number(rule.amount || 0).toFixed(2)}`;

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "btn-outline btn-sm-export";
    toggleBtn.textContent = rule.active === false ? "▶ Riprendi" : "⏸ Pausa";
    toggleBtn.addEventListener("click", () => {
      recurringExpenses = recurringExpenses.map((r) =>
        r.id === rule.id ? { ...r, active: r.active === false, updatedAt: Date.now() } : r
      );
      saveRecurringExpenses();
      renderRecurringExpenses();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-delete";
    delBtn.title = "Elimina spesa ricorrente";
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", () => {
      showConfirm(`Vuoi eliminare la spesa ricorrente "${rule.description}"?`, () => {
        recurringExpenses = recurringExpenses.filter((r) => r.id !== rule.id);
        saveRecurringExpenses();
        notifyCloudDelete("recurringExpenses", rule.id);
        renderRecurringExpenses();
        showToast("Spesa ricorrente eliminata.");
      });
    });

    rightDiv.appendChild(amountSpan);
    rightDiv.appendChild(toggleBtn);
    rightDiv.appendChild(delBtn);
    li.appendChild(infoDiv);
    li.appendChild(rightDiv);
    recurringExpensesListEl.appendChild(li);
  });
}

function runDueRecurringExpensesCheck(manualTrigger = false) {
  if (typeof window === "undefined" || !window.AppEnhancements?.evaluateDueRecurringExpenses) {
    return 0;
  }
  const { updatedList, generatedExpenses } = window.AppEnhancements.evaluateDueRecurringExpenses(
    recurringExpenses,
    new Date()
  );
  if (generatedExpenses.length === 0) {
    if (manualTrigger) {
      showToast("Nessuna nuova spesa ricorrente da registrare oggi.");
    }
    return 0;
  }

  recurringExpenses = updatedList;
  saveRecurringExpenses();

  generatedExpenses.forEach((exp) => {
    expenses.unshift(exp);
    expenseHistory.unshift(exp);
  });
  saveExpenses();
  saveExpenseHistory();

  renderExpenses();
  renderRecurringExpenses();
  if (tabReportsView.classList.contains("active")) {
    renderReports();
  }

  const alertedCat = generatedExpenses[0]?.category;
  const budgetMsg = alertedCat ? getCategoryBudgetAlertMessage(alertedCat) : "";
  showToast(
    budgetMsg ||
      `🔁 ${generatedExpenses.length} ${
        generatedExpenses.length === 1 ? "spesa ricorrente registrata" : "spese ricorrenti registrate"
      } automaticamente.`
  );
  return generatedExpenses.length;
}

if (recurringExpenseFormEl) {
  recurringExpenseFormEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const desc = recExpDescInput?.value.trim() || "";
    const store = recExpStoreInput?.value.trim() || "";
    const amount = parseFloat(recExpAmountInput?.value || "0");
    const category = recExpCategorySelect?.value || "Casa";
    const frequency = recExpFrequencySelect?.value === "Settimanale" ? "Settimanale" : "Mensile";
    const maxDay = frequency === "Settimanale" ? 7 : 31;
    const dayOfMonth = Math.min(maxDay, Math.max(1, parseInt(recExpDayInput?.value || "1", 10) || 1));

    if (!desc || !Number.isFinite(amount) || amount <= 0) {
      showToast("Inserisci descrizione e importo valido per la spesa ricorrente.");
      return;
    }

    const now = Date.now();
    recurringExpenses.unshift({
      id: now + Math.floor(Math.random() * 1000),
      description: desc,
      store,
      category,
      amount: Math.round(amount * 100) / 100,
      frequency,
      dayOfMonth,
      active: true,
      lastAppliedKey: "",
      updatedAt: now,
    });
    saveRecurringExpenses();
    recurringExpenseFormEl.reset();
    if (recExpDayInput) recExpDayInput.value = "1";
    updateRecurringDayLabel();
    renderRecurringExpenses();
    showToast("Spesa ricorrente aggiunta.");
  });
}

if (btnRunRecurringNow) {
  btnRunRecurringNow.addEventListener("click", () => {
    runDueRecurringExpensesCheck(true);
  });
}

function triggerQuickPresetExpense(preset) {
  if (!preset) return;
  const amount = Math.round(Number(preset.amount || 0) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return;

  const now = Date.now();
  const newExp = {
    id: now + Math.floor(Math.random() * 100),
    description: preset.description || preset.label || "Spesa rapida",
    quantity: 1,
    store: preset.store || "",
    amount,
    category: preset.category || "Altro",
    tags: [],
    date: new Date().toLocaleDateString("it-IT"),
    updatedAt: now,
  };

  expenses.unshift(newExp);
  expenseHistory.unshift(newExp);
  saveExpenses();
  saveExpenseHistory();
  renderExpenses();
  if (tabReportsView.classList.contains("active")) {
    renderReports();
  }

  const budgetMsg = getCategoryBudgetAlertMessage(newExp.category);
  showToast(budgetMsg || `⚡ Registrato: ${preset.label} (€ ${amount.toFixed(2)})`);
}

function renderQuickPresets() {
  if (indexQuickPresetsBarEl) {
    indexQuickPresetsBarEl.innerHTML = "";
    if (!Array.isArray(quickPresets) || quickPresets.length === 0) {
      indexQuickPresetsBarEl.innerHTML =
        '<span class="section-hint">Nessun pulsante rapido configurato. Premi "⚙️ Personalizza" per aggiungerne uno.</span>';
    } else {
      quickPresets.forEach((preset) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "quick-preset-tap-btn";
        btn.title = `${preset.description || preset.label} (${preset.category}) — Clicca per registrare subito`;
        btn.innerHTML = `
          <span>${escapeHtml(preset.icon || "⚡")}</span>
          <span>${escapeHtml(preset.label)}</span>
          <span class="quick-preset-amount">€ ${Number(preset.amount || 0).toFixed(2)}</span>
        `;
        btn.addEventListener("click", () => triggerQuickPresetExpense(preset));
        indexQuickPresetsBarEl.appendChild(btn);
      });
    }
  }

  if (quickPresetsManageListEl) {
    quickPresetsManageListEl.innerHTML = "";
    (quickPresets || []).forEach((preset) => {
      const li = document.createElement("li");
      li.className = "quick-preset-manage-item";
      const labelSpan = document.createElement("span");
      labelSpan.textContent = `${preset.icon || "⚡"} ${preset.label} — € ${Number(
        preset.amount || 0
      ).toFixed(2)} (${preset.category}${preset.store ? ` · ${preset.store}` : ""})`;
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn-delete";
      delBtn.textContent = "✕";
      delBtn.title = "Rimuovi pulsante rapido";
      delBtn.addEventListener("click", () => {
        quickPresets = quickPresets.filter((p) => p.id !== preset.id);
        saveQuickPresets();
        notifyCloudDelete("quickPresets", preset.id);
        renderQuickPresets();
        showToast("Pulsante rapido rimosso.");
      });
      li.appendChild(labelSpan);
      li.appendChild(delBtn);
      quickPresetsManageListEl.appendChild(li);
    });
  }
}

if (btnToggleQuickPresetsEditor && quickPresetsEditorEl) {
  btnToggleQuickPresetsEditor.addEventListener("click", () => {
    const isOpen = quickPresetsEditorEl.style.display !== "none";
    quickPresetsEditorEl.style.display = isOpen ? "none" : "flex";
    btnToggleQuickPresetsEditor.setAttribute("aria-expanded", isOpen ? "false" : "true");
    btnToggleQuickPresetsEditor.textContent = isOpen ? "⚙️ Personalizza" : "Chiudi ▴";
  });
}

if (quickPresetsEditorEl) {
  quickPresetsEditorEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const label = qpLabelInput?.value.trim() || "";
    const amount = parseFloat(qpAmountInput?.value || "0");
    if (!label || !Number.isFinite(amount) || amount <= 0) {
      showToast("Inserisci un'etichetta e un importo valido.");
      return;
    }
    const now = Date.now();
    quickPresets.push({
      id: now + Math.floor(Math.random() * 1000),
      icon: (qpIconInput?.value.trim() || "⚡").slice(0, 4),
      label,
      description: label,
      store: qpStoreInput?.value.trim() || "",
      category: qpCategorySelect?.value || "Alimentari",
      amount: Math.round(amount * 100) / 100,
      updatedAt: now,
    });
    saveQuickPresets();
    quickPresetsEditorEl.reset();
    if (qpIconInput) qpIconInput.value = "⚡";
    renderQuickPresets();
    showToast("Pulsante rapido aggiunto.");
  });
}

if (btnResetQuickPresets) {
  btnResetQuickPresets.addEventListener("click", () => {
    const defaults =
      typeof window !== "undefined" && Array.isArray(window.AppEnhancements?.DEFAULT_QUICK_PRESETS)
        ? window.AppEnhancements.DEFAULT_QUICK_PRESETS
        : [];
    const oldIds = (quickPresets || []).map((p) => p.id);
    quickPresets = defaults.map((p) => ({ ...p, updatedAt: Date.now() }));
    saveQuickPresets();
    oldIds.forEach((id) => {
      if (!quickPresets.some((q) => q.id === id)) {
        notifyCloudDelete("quickPresets", id);
      }
    });
    renderQuickPresets();
    showToast("Pulsanti rapidi predefiniti ripristinati.");
  });
}

function getCloudSyncSnapshot() {
  const wSettings = typeof readWeatherSettings === "function" ? readWeatherSettings() : DEFAULT_WEATHER_SETTINGS;
  const wLoc = typeof readSavedWeatherLocation === "function" ? readSavedWeatherLocation() : {};
  const currentTheme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const hiddenBlocks = Object.entries(indexLayoutConfig?.visible || {})
    .filter(([, visible]) => visible === false)
    .map(([key]) => key);

  return {
    shoppingList,
    expenses,
    expenseHistory,
    remindersList,
    remindersArchive,
    notesList,
    recurringExpenses,
    quickPresets,
    categoryBudgets: {
      ...categoryBudgets,
      updatedAt: categoryBudgetsUpdatedAt || Date.now(),
    },
    preferences: {
      theme: currentTheme,
      weatherCity: wLoc?.city || wLoc?.label || "",
      weatherTempUnit: wSettings?.tempUnit === "F" ? "F" : "C",
      weatherWindUnit: wSettings?.windUnit === "ms" ? "ms" : "kmh",
      monthlyIncome: Number(savingsPlan?.monthlyIncome || 0),
      savingsGoalName: savingsPlan?.goalName || "",
      savingsGoalTarget: Number(savingsPlan?.targetAmount || 0),
      indexOrder: Array.isArray(indexLayoutConfig?.order)
        ? indexLayoutConfig.order
        : ["weather", "quickActions", "reminders", "notes"],
      hiddenIndexBlocks: hiddenBlocks,
      updatedAt: preferencesUpdatedAt || Date.now(),
    },
  };
}

function applyCloudMergedSnapshot(merged) {
  if (!merged || typeof merged !== "object") return;
  suppressCloudSyncPush = true;
  try {
    if (Array.isArray(merged.shoppingList)) {
      shoppingList = merged.shoppingList;
      persistAppKey("shopping_list", shoppingList, { syncCloud: false });
    }
    if (Array.isArray(merged.expenses)) {
      expenses = merged.expenses;
      persistAppKey("current_expenses", expenses, { syncCloud: false });
      persistAppKey("expenses", expenses, { syncCloud: false });
    }
    if (Array.isArray(merged.expenseHistory)) {
      expenseHistory = merged.expenseHistory;
      persistAppKey("expense_history", expenseHistory, { syncCloud: false });
    }
    if (Array.isArray(merged.remindersList)) {
      remindersList = merged.remindersList;
      persistAppKey("reminders_list", remindersList, { syncCloud: false });
    }
    if (Array.isArray(merged.remindersArchive)) {
      remindersArchive = merged.remindersArchive;
      persistAppKey("reminders_archive", remindersArchive, { syncCloud: false });
    }
    if (Array.isArray(merged.notesList)) {
      notesList = merged.notesList;
      syncNotesWithServiceWorker("sync");
      if (window.AppLocalDB?.set) window.AppLocalDB.set("notes_list", notesList).catch(() => {});
      try {
        localStorage.setItem("notes_list", JSON.stringify(notesList));
      } catch {
        try {
          localStorage.setItem("notes_list", JSON.stringify(compactNotesForLocalStorage(notesList)));
        } catch {}
      }
    }
    if (Array.isArray(merged.recurringExpenses)) {
      recurringExpenses = merged.recurringExpenses;
      persistAppKey(RECURRING_EXPENSES_KEY, recurringExpenses, { syncCloud: false });
    }
    if (Array.isArray(merged.quickPresets) && merged.quickPresets.length > 0) {
      quickPresets = merged.quickPresets;
      persistAppKey(QUICK_PRESETS_KEY, quickPresets, { syncCloud: false });
    }
    if (merged.categoryBudgets && typeof merged.categoryBudgets === "object") {
      categoryBudgets = normalizeCategoryBudgetsLocal(merged.categoryBudgets);
      categoryBudgetsUpdatedAt = Number(merged.categoryBudgets.clientUpdatedAt || Date.now());
      persistAppKey(CATEGORY_BUDGETS_UPDATED_AT_KEY, categoryBudgetsUpdatedAt, { syncCloud: false });
      persistAppKey(CATEGORY_BUDGETS_KEY, categoryBudgets, { syncCloud: false });
    }

    if (merged.preferences && typeof merged.preferences === "object") {
      const rp = merged.preferences;
      const remoteTs = Number(rp.clientUpdatedAt || 0);
      if (remoteTs >= preferencesUpdatedAt) {
        preferencesUpdatedAt = remoteTs;
        persistAppKey(PREFS_UPDATED_AT_KEY, preferencesUpdatedAt, { syncCloud: false });
        if (rp.theme === "dark" || rp.theme === "light") {
          applyThemePreference(rp.theme, false);
          persistAppKey(THEME_STORAGE_KEY, rp.theme, { syncCloud: false });
        }
        savingsPlan = {
          ...savingsPlan,
          goalName: typeof rp.savingsGoalName === "string" ? rp.savingsGoalName : savingsPlan.goalName,
          targetAmount:
            typeof rp.savingsGoalTarget === "number" ? rp.savingsGoalTarget : savingsPlan.targetAmount,
          monthlyIncome:
            typeof rp.monthlyIncome === "number" ? rp.monthlyIncome : savingsPlan.monthlyIncome,
        };
        persistAppKey("savings_plan", savingsPlan, { syncCloud: false });
        populateSavingsFormFromState();

        if (Array.isArray(rp.indexOrder) && rp.indexOrder.length > 0) {
          const hiddenSet = new Set(Array.isArray(rp.hiddenIndexBlocks) ? rp.hiddenIndexBlocks : []);
          const nextVis = { weather: true, quickActions: true, reminders: true, notes: true };
          Object.keys(nextVis).forEach((k) => {
            nextVis[k] = !hiddenSet.has(k);
          });
          indexLayoutConfig = sanitizeIndexLayoutConfig({
            order: rp.indexOrder,
            visible: nextVis,
          });
          persistAppKey(INDEX_LAYOUT_STORAGE_KEY, indexLayoutConfig, { syncCloud: false });
          applyIndexLayoutConfig();
          renderIndexConfigList();
        }
      }
    }

    renderShoppingList();
    renderExpenses();
    renderReminders();
    renderNotes();
    renderCategoryBudgets();
    renderRecurringExpenses();
    renderQuickPresets();
    renderSavingsCalculator();
    renderIndexOverview();
    if (tabReportsView.classList.contains("active")) {
      renderReports();
    }
  } finally {
    suppressCloudSyncPush = false;
  }
}

function formatCloudSyncErrorMessage(rawError) {
  if (!rawError) return "";
  const rawStr = String(rawError);
  let extracted = rawStr;
  if (rawStr.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawStr);
      if (parsed && typeof parsed.error === "string") {
        extracted = parsed.error;
      }
    } catch {}
  }
  const lower = extracted.toLowerCase();
  if (lower.includes("unavailable") || lower.includes("offline") || lower.includes("network")) {
    return "Connessione al cloud temporaneamente non disponibile. I dati restano salvati in locale e si sincronizzeranno al ripristino della rete.";
  }
  return extracted;
}

function updateCloudSyncUi(status) {
  if (!status) return;
  const user = status.user;
  const state = status.syncState || "local";

  if (btnCloudSync) {
    btnCloudSync.classList.remove("is-synced", "is-syncing", "is-error");
    if (user) {
      if (state === "syncing") btnCloudSync.classList.add("is-syncing");
      else if (state === "error") btnCloudSync.classList.add("is-error");
      else btnCloudSync.classList.add("is-synced");
    }
  }
  if (cloudSyncBtnLabel) {
    if (!user) cloudSyncBtnLabel.textContent = "Sync";
    else if (state === "syncing") cloudSyncBtnLabel.textContent = "Sync...";
    else if (state === "error") cloudSyncBtnLabel.textContent = "Errore";
    else cloudSyncBtnLabel.textContent = "Attivo";
  }

  if (cloudSyncAccountTitle) {
    cloudSyncAccountTitle.textContent = user
      ? user.displayName || user.email || "Account Google connesso"
      : "Modalità solo locale";
  }
  if (cloudSyncAccountSubtitle) {
    cloudSyncAccountSubtitle.textContent = user
      ? user.email || "Sincronizzazione cloud attiva tra dispositivi"
      : "I dati restano sul dispositivo in IndexedDB finché non accedi con Google.";
  }
  if (cloudSyncStateBadge) {
    cloudSyncStateBadge.className = "cloud-sync-pill";
    if (!user) {
      cloudSyncStateBadge.classList.add("is-local");
      cloudSyncStateBadge.textContent = "Solo Locale";
    } else if (state === "syncing") {
      cloudSyncStateBadge.classList.add("is-syncing");
      cloudSyncStateBadge.textContent = "Sincronizzazione...";
    } else if (state === "error") {
      cloudSyncStateBadge.classList.add("is-error");
      cloudSyncStateBadge.textContent = "Errore Sync";
    } else {
      cloudSyncStateBadge.classList.add("is-synced");
      cloudSyncStateBadge.textContent = "Sincronizzato ✓";
    }
  }
  if (cloudSyncLastSync) {
    cloudSyncLastSync.textContent = status.lastSyncAt
      ? `Ultimo aggiornamento cloud: ${new Date(status.lastSyncAt).toLocaleString("it-IT")}`
      : user
      ? "In attesa della prima sincronizzazione..."
      : "Nessuna sincronizzazione cloud attiva.";
  }
  if (cloudSyncErrorBox) {
    const cleanErr = formatCloudSyncErrorMessage(status.lastSyncError);
    if (cleanErr) {
      cloudSyncErrorBox.style.display = "block";
      cloudSyncErrorBox.textContent = `Dettaglio: ${cleanErr}`;
    } else {
      cloudSyncErrorBox.style.display = "none";
      cloudSyncErrorBox.textContent = "";
    }
  }

  if (btnCloudGoogleSignin) btnCloudGoogleSignin.style.display = user ? "none" : "inline-flex";
  if (btnCloudSyncNow) btnCloudSyncNow.style.display = user ? "inline-flex" : "none";
  if (btnCloudSignout) btnCloudSignout.style.display = user ? "inline-flex" : "none";
}

let firebaseSyncWired = false;
let firebaseSyncReadyPromise = null;
async function ensureCloudSyncReady() {
  if (!isHttpProtocol()) return null;
  if (window.AppFirebaseSync && firebaseSyncWired) return window.AppFirebaseSync;
  if (firebaseSyncReadyPromise) return firebaseSyncReadyPromise;
  firebaseSyncReadyPromise = (async () => {
    if (!window.AppFirebaseSync && window.AppEnhancements?.ensureFirebaseSyncLoaded) {
      await window.AppEnhancements.ensureFirebaseSyncLoaded(APP_ASSET_VERSION);
    }
    if (window.AppFirebaseSync && !firebaseSyncWired) {
      firebaseSyncWired = true;
      window.AppFirebaseSync.init({
        getSnapshot: getCloudSyncSnapshot,
        applyMergedSnapshot: applyCloudMergedSnapshot,
      });
      window.AppFirebaseSync.subscribe(updateCloudSyncUi);
    }
    return window.AppFirebaseSync || null;
  })();
  try {
    return await firebaseSyncReadyPromise;
  } finally {
    firebaseSyncReadyPromise = null;
  }
}

function openCloudSyncModal() {
  if (!cloudSyncOverlay) return;
  cloudSyncOverlay.style.display = "flex";
  if (!isHttpProtocol()) {
    updateCloudSyncUi({
      user: null,
      syncState: "local",
      lastSyncAt: 0,
      lastSyncError:
        "La sincronizzazione Google Cloud richiede l'apertura dell'app da indirizzo web (https://) e non dal file locale spese.html.",
    });
    return;
  }
  ensureCloudSyncReady()
    .then((fb) => {
      if (fb) updateCloudSyncUi(fb.getStatus());
    })
    .catch((err) => {
      updateCloudSyncUi({
        user: null,
        syncState: "error",
        lastSyncAt: 0,
        lastSyncError: err?.message || "Impossibile caricare il modulo Cloud Sync.",
      });
    });
}

function closeCloudSyncModal() {
  if (cloudSyncOverlay) cloudSyncOverlay.style.display = "none";
}

if (btnCloudSync) btnCloudSync.addEventListener("click", openCloudSyncModal);
if (cloudSyncCloseBtn) cloudSyncCloseBtn.addEventListener("click", closeCloudSyncModal);
if (cloudSyncDoneBtn) cloudSyncDoneBtn.addEventListener("click", closeCloudSyncModal);
if (cloudSyncOverlay) {
  cloudSyncOverlay.addEventListener("click", (e) => {
    if (e.target === cloudSyncOverlay) closeCloudSyncModal();
  });
}

if (btnCloudGoogleSignin) {
  btnCloudGoogleSignin.addEventListener("click", async () => {
    try {
      const fb = await ensureCloudSyncReady();
      if (!fb) {
        showToast("Cloud Sync disponibile solo online (https://).");
        return;
      }
      btnCloudGoogleSignin.disabled = true;
      await fb.signInWithGoogle();
      showToast("Accesso Google completato! Sincronizzazione avviata.");
    } catch (err) {
      showToast("Accesso Google annullato o bloccato dal browser.");
      if (cloudSyncErrorBox && err?.message) {
        cloudSyncErrorBox.style.display = "block";
        cloudSyncErrorBox.textContent = err.message;
      }
    } finally {
      btnCloudGoogleSignin.disabled = false;
    }
  });
}

if (btnCloudSyncNow) {
  btnCloudSyncNow.addEventListener("click", async () => {
    try {
      const fb = await ensureCloudSyncReady();
      if (!fb) return;
      btnCloudSyncNow.disabled = true;
      await fb.syncNow();
      showToast("Dati sincronizzati con successo!");
    } catch {
      showToast("Errore durante la sincronizzazione.");
    } finally {
      btnCloudSyncNow.disabled = false;
    }
  });
}

if (btnCloudSignout) {
  btnCloudSignout.addEventListener("click", async () => {
    try {
      const fb = await ensureCloudSyncReady();
      if (!fb) return;
      await fb.signOutUser();
      showToast("Account Google disconnesso. Modalità solo locale attiva.");
    } catch {}
  });
}

async function hydrateAppStateFromIndexedDB() {
  if (typeof window === "undefined" || !window.AppLocalDB?.migrateAndHydrate) {
    runDueRecurringExpensesCheck(false);
    return;
  }

  try {
    const idbData = await window.AppLocalDB.migrateAndHydrate(ALL_IDB_SYNC_KEYS);
    if (idbData && typeof idbData === "object") {
      suppressCloudSyncPush = true;
      try {
        if (Array.isArray(idbData.shopping_list)) shoppingList = idbData.shopping_list;
        if (Array.isArray(idbData.current_expenses)) expenses = idbData.current_expenses;
        if (Array.isArray(idbData.expense_history)) expenseHistory = idbData.expense_history;
        if (Array.isArray(idbData.reminders_list)) remindersList = idbData.reminders_list;
        if (Array.isArray(idbData.reminders_archive)) remindersArchive = idbData.reminders_archive;
        if (Array.isArray(idbData.notes_list) && idbData.notes_list.length >= notesList.length) {
          notesList = idbData.notes_list;
        }
        if (idbData.category_budgets) {
          categoryBudgets = normalizeCategoryBudgetsLocal(idbData.category_budgets);
        }
        if (Number(idbData[CATEGORY_BUDGETS_UPDATED_AT_KEY]) > 0) {
          categoryBudgetsUpdatedAt = Number(idbData[CATEGORY_BUDGETS_UPDATED_AT_KEY]);
        }
        if (Array.isArray(idbData.recurring_expenses)) {
          recurringExpenses = idbData.recurring_expenses;
        }
        if (Array.isArray(idbData.quick_presets)) {
          quickPresets = idbData.quick_presets;
        }
        if (idbData.savings_plan && typeof idbData.savings_plan === "object") {
          savingsPlan = { ...DEFAULT_SAVINGS_PLAN, ...idbData.savings_plan };
        }
        if (idbData.index_layout_config && typeof idbData.index_layout_config === "object") {
          indexLayoutConfig = sanitizeIndexLayoutConfig(idbData.index_layout_config);
        }
        if (idbData.app_theme_preference === "dark" || idbData.app_theme_preference === "light") {
          applyThemePreference(idbData.app_theme_preference, false);
        }
        if (Number(idbData[PREFS_UPDATED_AT_KEY]) > 0) {
          preferencesUpdatedAt = Number(idbData[PREFS_UPDATED_AT_KEY]);
        }
      } finally {
        suppressCloudSyncPush = false;
      }

      renderShoppingList();
      renderExpenses();
      renderReminders();
      renderNotes();
      populateSavingsFormFromState();
      renderSavingsCalculator();
      applyIndexLayoutConfig();
      renderIndexConfigList();
      renderCategoryBudgets();
      renderRecurringExpenses();
      renderQuickPresets();
      renderIndexOverview();
    }
  } catch {}

  runDueRecurringExpensesCheck(false);

  if (isHttpProtocol() && (typeof navigator === "undefined" || navigator.onLine !== false)) {
    setTimeout(() => {
      ensureCloudSyncReady().catch(() => {});
    }, 350);
  }
}

// ==============================================================================
// 14. AVVIO INIZIALE
// ==============================================================================
renderFrequentDropdowns();
renderStoreDropdowns();
renderShoppingList();
renderExpenses();
renderReminders();
renderNotes();
populateSavingsFormFromState();
renderSavingsCalculator();
applyIndexLayoutConfig();
renderIndexConfigList();
renderCategoryBudgets();
renderRecurringExpenses();
renderQuickPresets();
renderIndexOverview();
initDeviceNotifications();
fetchLiveFxRates(false);
initConnectionMonitor();
initIndexWeatherWidget();
hydrateAppStateFromIndexedDB();

if (typeof window !== "undefined" && window.location.hash === "#troubleshooting") {
  setTimeout(() => openTroubleshootingModal(), 150);
}

(function handleInitialTabFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    if (tabParam && ["index", "shopping", "expenses", "reminders", "notes", "reports", "savings"].includes(tabParam)) {
      switchTab(tabParam);
    }
  } catch {}
})();



