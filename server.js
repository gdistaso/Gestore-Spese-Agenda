import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const FX_UPSTREAM_URL = "https://api.frankfurter.app/latest?from=EUR";
const FX_CACHE_TTL_MS = 60 * 60 * 1000;
let fxMemoryCache = null;

app.get("/api/health", (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  return res.json({
    ok: true,
    service: "gestore-spese",
    timestamp: Date.now(),
  });
});

function sanitizeRatesMap(rawRates) {
  if (!rawRates || typeof rawRates !== "object") return null;
  const clean = { EUR: 1 };
  for (const [code, val] of Object.entries(rawRates)) {
    if (/^[A-Z]{3}$/.test(code) && typeof val === "number" && Number.isFinite(val) && val > 0) {
      clean[code] = val;
    }
  }
  return Object.keys(clean).length > 1 ? clean : null;
}

app.get("/api/exchange-rates", async (req, res) => {
  const now = Date.now();
  if (fxMemoryCache && now - fxMemoryCache.fetchedAt < FX_CACHE_TTL_MS) {
    return res.json({
      ok: true,
      base: "EUR",
      date: fxMemoryCache.date,
      rates: fxMemoryCache.rates,
      source: "cache",
    });
  }

  try {
    const upstreamRes = await fetch(FX_UPSTREAM_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    });
    if (!upstreamRes.ok) {
      throw new Error(`Upstream FX status ${upstreamRes.status}`);
    }
    const payload = await upstreamRes.json();
    const cleanRates = sanitizeRatesMap(payload?.rates);
    if (!cleanRates) {
      throw new Error("Invalid FX rates payload");
    }

    const dateStr = typeof payload.date === "string" ? payload.date : new Date().toISOString().slice(0, 10);
    fxMemoryCache = {
      date: dateStr,
      rates: cleanRates,
      fetchedAt: now,
    };

    return res.json({
      ok: true,
      base: "EUR",
      date: dateStr,
      rates: cleanRates,
      source: "live",
    });
  } catch {
    if (fxMemoryCache) {
      return res.json({
        ok: true,
        base: "EUR",
        date: fxMemoryCache.date,
        rates: fxMemoryCache.rates,
        source: "stale-cache",
      });
    }
    return res.status(503).json({
      ok: false,
      error: "Tassi di cambio live non raggiungibili al momento.",
    });
  }
});

app.get("/spese.html", (req, res) => {
  const filePath = path.join(__dirname, "spese.html");
  if (req.query.download === "1") {
    res.setHeader("Content-Disposition", 'attachment; filename="spese.html"');
  }
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.sendFile(filePath);
});

app.get(["/", "/index.html"], (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  return res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/sw.js", (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  return res.sendFile(path.join(__dirname, "sw.js"));
});

app.use(express.static(__dirname));

app.use((req, res, next) => {
  if (req.method === "GET") {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    return res.sendFile(path.join(__dirname, "index.html"));
  }
  next();
});

app.listen(PORT, HOST, () => {
  console.log(`Server running on http://${HOST}:${PORT}`);
});
