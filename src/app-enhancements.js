export const EXPENSE_CATEGORIES = ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"];

export const DEFAULT_CATEGORY_BUDGETS = {
  Alimentari: 0,
  Trasporti: 0,
  Svago: 0,
  Casa: 0,
  Altro: 0,
};

export const DEFAULT_QUICK_PRESETS = [
  {
    id: 9001,
    icon: "☕",
    label: "Caffè",
    description: "Caffè al bar",
    store: "Bar",
    category: "Svago",
    amount: 1.5,
  },
  {
    id: 9002,
    icon: "🥐",
    label: "Colazione",
    description: "Colazione",
    store: "Bar",
    category: "Alimentari",
    amount: 3.5,
  },
  {
    id: 9003,
    icon: "⛽",
    label: "Carburante",
    description: "Rifornimento carburante",
    store: "Stazione di servizio",
    category: "Trasporti",
    amount: 30,
  },
  {
    id: 9004,
    icon: "🛒",
    label: "Spesa veloce",
    description: "Spesa alimentare veloce",
    store: "Supermercato",
    category: "Alimentari",
    amount: 25,
  },
];

export function debounce(fn, delayMs = 180) {
  let timer = null;
  return function debounced(...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(this, args);
    }, delayMs);
  };
}

export function normalizeCategoryBudgets(raw) {
  const out = { ...DEFAULT_CATEGORY_BUDGETS };
  if (!raw || typeof raw !== "object") return out;
  EXPENSE_CATEGORIES.forEach((cat) => {
    const val = Number(raw[cat]);
    out[cat] = Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
  });
  return out;
}

export function computeCategoryBudgetStats(budgets, monthExpenses) {
  const cleanBudgets = normalizeCategoryBudgets(budgets);
  const spentMap = {};
  EXPENSE_CATEGORIES.forEach((cat) => {
    spentMap[cat] = 0;
  });

  (Array.isArray(monthExpenses) ? monthExpenses : []).forEach((exp) => {
    const cat = EXPENSE_CATEGORIES.includes(exp?.category) ? exp.category : "Altro";
    spentMap[cat] = Math.round((spentMap[cat] + Number(exp?.amount || 0)) * 100) / 100;
  });

  return EXPENSE_CATEGORIES.map((category) => {
    const budget = cleanBudgets[category] || 0;
    const spent = spentMap[category] || 0;
    const ratio = budget > 0 ? spent / budget : 0;
    const pct = budget > 0 ? Math.min(100, Math.round(ratio * 100)) : 0;
    let status = "unset";
    if (budget > 0) {
      if (ratio >= 1) status = "exceeded";
      else if (ratio >= 0.8) status = "warning";
      else status = "ok";
    }
    return {
      category,
      budget,
      spent,
      remaining: budget > 0 ? Math.round((budget - spent) * 100) / 100 : 0,
      pct,
      rawPct: budget > 0 ? Math.round(ratio * 100) : 0,
      status,
    };
  });
}

function getIsoWeekKey(dateObj) {
  const d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function evaluateDueRecurringExpenses(recurringList, nowDate = new Date()) {
  if (!Array.isArray(recurringList) || recurringList.length === 0) {
    return { updatedList: [], generatedExpenses: [] };
  }

  const year = nowDate.getFullYear();
  const month = nowDate.getMonth() + 1;
  const day = nowDate.getDate();
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const weekKey = getIsoWeekKey(nowDate);
  const daysInMonth = new Date(year, month, 0).getDate();
  const todayIt = nowDate.toLocaleDateString("it-IT");
  const nowTs = nowDate.getTime();

  const generatedExpenses = [];
  const updatedList = recurringList.map((rule, idx) => {
    if (!rule || rule.active === false) return rule;
    const amount = Number(rule.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) return rule;

    const freq = rule.frequency === "Settimanale" ? "Settimanale" : "Mensile";
    let dueNow = false;
    let periodKey = "";

    if (freq === "Mensile") {
      const targetDay = Math.min(Math.max(1, parseInt(rule.dayOfMonth, 10) || 1), daysInMonth);
      periodKey = monthKey;
      dueNow = day >= targetDay && rule.lastAppliedKey !== periodKey;
    } else {
      // Settimanale: dayOfMonth 1..7 rappresenta Lun..Dom (default 1 = Lunedì)
      const jsDay = nowDate.getDay() === 0 ? 7 : nowDate.getDay();
      const targetWeekday = Math.min(7, Math.max(1, parseInt(rule.dayOfMonth, 10) || 1));
      periodKey = weekKey;
      dueNow = jsDay >= targetWeekday && rule.lastAppliedKey !== periodKey;
    }

    if (!dueNow) return rule;

    const newExp = {
      id: nowTs + idx * 17 + Math.floor(Math.random() * 15),
      description: `${String(rule.description || "Spesa fissa").trim()} (Ricorrente)`,
      quantity: 1,
      store: String(rule.store || "").trim(),
      amount: Math.round(amount * 100) / 100,
      category: EXPENSE_CATEGORIES.includes(rule.category) ? rule.category : "Casa",
      tags: ["#ricorrente"],
      date: todayIt,
      updatedAt: nowTs,
    };
    generatedExpenses.push(newExp);
    return {
      ...rule,
      lastAppliedKey: periodKey,
      updatedAt: nowTs,
    };
  });

  return { updatedList, generatedExpenses };
}

const scriptLoadPromises = new Map();

export function loadScriptOnce(src) {
  if (!src || typeof document === "undefined") {
    return Promise.reject(new Error("Ambiente DOM non disponibile"));
  }
  if (scriptLoadPromises.has(src)) {
    return scriptLoadPromises.get(src);
  }

  const p = new Promise((resolve, reject) => {
    const existing = Array.from(document.querySelectorAll("script[src]")).find((el) =>
      el.getAttribute("src") === src
    );
    if (existing && existing.dataset.loaded === "true") {
      resolve(true);
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve(true);
    };
    script.onerror = () => {
      scriptLoadPromises.delete(src);
      reject(new Error(`Impossibile caricare modulo: ${src}`));
    };
    document.body.appendChild(script);
  });

  scriptLoadPromises.set(src, p);
  return p;
}

export async function ensureReportsBundleLoaded(versionTag = "29.1") {
  if (typeof window.renderReportsChart === "function" && typeof window.generateMonthlyPdfReport === "function") {
    return true;
  }
  if (typeof window !== "undefined" && window.location.protocol !== "http:" && window.location.protocol !== "https:") {
    return typeof window.renderReportsChart === "function";
  }
  await loadScriptOnce(`reports-chart.bundle.js?v=${versionTag}`);
  return true;
}

export async function ensureFirebaseSyncLoaded(versionTag = "29.1") {
  if (window.AppFirebaseSync) {
    return window.AppFirebaseSync;
  }
  if (typeof window !== "undefined" && window.location.protocol !== "http:" && window.location.protocol !== "https:") {
    return null;
  }
  await loadScriptOnce(`firebase-sync.bundle.js?v=${versionTag}`);
  return window.AppFirebaseSync || null;
}

export const AppEnhancements = {
  EXPENSE_CATEGORIES,
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_QUICK_PRESETS,
  debounce,
  normalizeCategoryBudgets,
  computeCategoryBudgetStats,
  evaluateDueRecurringExpenses,
  ensureReportsBundleLoaded,
  ensureFirebaseSyncLoaded,
};

if (typeof window !== "undefined") {
  window.AppEnhancements = AppEnhancements;
}
