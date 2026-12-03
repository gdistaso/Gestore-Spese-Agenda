import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const FX_UPSTREAM_URL = "https://api.frankfurter.app/latest?from=EUR";
const FX_CACHE_TTL_MS = 60 * 60 * 1000;
let fxMemoryCache = null;

const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_EXPENSE_CATEGORIES = new Set(["Alimentari", "Trasporti", "Svago", "Casa", "Altro"]);
const ALLOWED_CURRENCIES = new Set([
  "EUR", "USD", "GBP", "CHF", "JPY", "CAD", "AUD", "SEK", "NOK", "DKK",
  "PLN", "CZK", "HUF", "RON", "TRY", "BRL", "MXN", "CNY", "INR", "AED",
]);
const MAX_RECEIPT_IMAGE_BYTES = 5 * 1024 * 1024;

app.use(express.json({ limit: "8mb" }));

function getGeminiClient() {
  const apiKey = typeof process.env.GEMINI_API_KEY === "string" ? process.env.GEMINI_API_KEY.trim() : "";
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function normalizeBase64Image(rawBase64, mimeType) {
  if (typeof mimeType !== "string" || !ALLOWED_IMAGE_MIME_TYPES.has(mimeType.trim().toLowerCase())) {
    return { error: "Formato immagine non supportato. Usa JPEG, PNG o WebP." };
  }
  if (typeof rawBase64 !== "string" || !rawBase64.trim()) {
    return { error: "Immagine mancante o vuota." };
  }

  let clean = rawBase64.trim();
  const dataPrefixIdx = clean.indexOf(";base64,");
  if (clean.startsWith("data:") && dataPrefixIdx !== -1) {
    clean = clean.slice(dataPrefixIdx + 8);
  }
  clean = clean.replace(/\s+/g, "");

  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) {
    return { error: "Contenuto immagine base64 non valido." };
  }

  const decoded = Buffer.from(clean, "base64");
  if (decoded.length === 0 || decoded.length > MAX_RECEIPT_IMAGE_BYTES) {
    return { error: "Immagine troppo grande (massimo 5 MB)." };
  }

  return {
    base64: clean,
    mimeType: mimeType.trim().toLowerCase(),
  };
}

function clampString(val, maxLen) {
  if (typeof val !== "string") return "";
  return val.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

function sanitizeScannedTags(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of rawTags) {
    if (typeof raw !== "string") continue;
    let clean = raw.trim().toLowerCase().replace(/^#+/, "").replace(/[^a-z0-9àèéìòù_-]/gi, "");
    if (!clean) continue;
    const tag = `#${clean.slice(0, 24)}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
      if (out.length >= 3) break;
    }
  }
  return out;
}

function sanitizeScanResult(rawObj) {
  const detectedType =
    rawObj?.detectedType === "receipt" || rawObj?.detectedType === "barcode"
      ? rawObj.detectedType
      : "unknown";
  const description = clampString(rawObj?.description, 90);
  const store = clampString(rawObj?.store, 60);
  const numericAmount = Number(rawObj?.amount);
  const amount =
    Number.isFinite(numericAmount) && numericAmount > 0 && numericAmount < 1000000
      ? Math.round(numericAmount * 100) / 100
      : 0;
  const rawCurrency = typeof rawObj?.currency === "string" ? rawObj.currency.trim().toUpperCase() : "EUR";
  const currency = ALLOWED_CURRENCIES.has(rawCurrency) ? rawCurrency : "EUR";
  const rawCat = typeof rawObj?.category === "string" ? rawObj.category.trim() : "Altro";
  const category = ALLOWED_EXPENSE_CATEGORIES.has(rawCat) ? rawCat : "Altro";
  const rawQty = Number.parseInt(rawObj?.quantity, 10);
  const quantity = Number.isFinite(rawQty) && rawQty >= 1 && rawQty <= 999 ? rawQty : 1;
  const barcode = clampString(rawObj?.barcode, 40).replace(/[^A-Za-z0-9\-_.]/g, "");
  const tags = sanitizeScannedTags(rawObj?.tags);

  return {
    detectedType,
    description,
    store,
    amount,
    currency,
    category,
    quantity,
    barcode,
    tags,
  };
}

function mapProductCategoriesToExpenseCategory(categoriesTags = [], productName = "") {
  const joined = [
    ...(Array.isArray(categoriesTags) ? categoriesTags : []),
    String(productName || ""),
  ]
    .join(" ")
    .toLowerCase();

  if (/(detersiv|detergent|cleaning|pulizia|casa|household|igiene|carta|sapone|shampoo)/.test(joined)) {
    return "Casa";
  }
  if (/(carburante|auto|moto|bici|trasport)/.test(joined)) {
    return "Trasporti";
  }
  if (/(gioco|libro|rivista|musica|hobby|sport)/.test(joined)) {
    return "Svago";
  }
  return "Alimentari";
}

app.options("/api/health", (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Vary", "Origin");
  return res.status(204).end();
});

app.get("/api/health", (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Vary", "Origin");
  return res.json({
    ok: true,
    service: "gestore-spese",
    timestamp: Date.now(),
  });
});

app.post("/api/scan-receipt", async (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");

  const mode = req.body?.mode === "barcode" ? "barcode" : "receipt";
  const normalizedImg = normalizeBase64Image(req.body?.imageBase64, req.body?.mimeType);
  if (normalizedImg.error) {
    return res.status(400).json({ ok: false, error: normalizedImg.error });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      ok: false,
      error: "Servizio analisi scontrini non configurato: imposta GEMINI_API_KEY in Settings > Secrets.",
    });
  }

  const promptText =
    mode === "barcode"
      ? "Analizza questa immagine per leggere un codice a barre / QR o etichetta prodotto. Estrai eventuali cifre del codice a barre nel campo 'barcode', il nome sintetico del prodotto in italiano in 'description', la marca o negozio in 'store', la categoria più adatta tra Alimentari, Trasporti, Svago, Casa, Altro, e l'eventuale prezzo se chiaramente visibile (altrimenti 0). Imposta detectedType='barcode' se c'è un codice a barre o etichetta, oppure 'receipt' se è uno scontrino, altrimenti 'unknown'."
      : "Analizza questo scontrino o ricevuta di pagamento. Estrai i dati della spesa in italiano: 'description' (breve descrizione sintetica dell'acquisto o articoli principali, max 60 caratteri), 'store' (nome del negozio/esercente), 'amount' (totale pagato numerico finale, 0 se illeggibile), 'currency' (codice valuta 3 lettere es. EUR, USD, GBP), 'category' (scegli esattamente una tra: Alimentari, Trasporti, Svago, Casa, Altro), 'quantity' (1 per scontrino complessivo oppure quantità se articolo singolo), 'tags' (fino a 3 hashtag brevi pertinenti es. #spesa). Imposta detectedType='receipt' se è uno scontrino, 'barcode' se è solo un codice a barre, oppure 'unknown' se non leggibile.";

  const generatePayload = {
    model: "gemini-4-hydrogen",
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: normalizedImg.mimeType,
            data: normalizedImg.base64,
          },
        },
        { text: promptText },
      ],
    },
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          detectedType: {
            type: Type.STRING,
            enum: ["receipt", "barcode", "unknown"],
          },
          description: { type: Type.STRING },
          store: { type: Type.STRING },
          amount: { type: Type.NUMBER },
          currency: { type: Type.STRING },
          category: {
            type: Type.STRING,
            enum: ["Alimentari", "Trasporti", "Svago", "Casa", "Altro"],
          },
          quantity: { type: Type.INTEGER },
          barcode: { type: Type.STRING },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["detectedType", "description", "store", "amount", "currency", "category", "quantity"],
      },
    },
  };

  try {
    let response = null;
    const retryDelaysMs = [400, 900];
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      try {
        response = await ai.models.generateContent(generatePayload);
        break;
      } catch (innerErr) {
        const innerStatus = Number(innerErr?.status || innerErr?.statusCode || 0);
        const innerMsg = String(innerErr?.message || "");
        const isTransient = innerStatus === 503 || innerStatus === 500 || /UNAVAILABLE|high demand/i.test(innerMsg);
        if (!isTransient || attempt === retryDelaysMs.length) {
          throw innerErr;
        }
        await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
      }
    }

    let rawText = typeof response?.text === "string" ? response.text.trim() : "";
    if (rawText.startsWith("```")) {
      rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    }
    if (!rawText) {
      return res.status(502).json({
        ok: false,
        reason: "EMPTY_RESPONSE",
        error: "Risposta vuota dal servizio di analisi. Riprova con una foto più nitida.",
      });
    }

    const parsed = JSON.parse(rawText);
    const data = sanitizeScanResult(parsed);
    return res.json({ ok: true, data });
  } catch (err) {
    const status = Number(err?.status || err?.statusCode || 0);
    const msg = String(err?.message || "");
    console.error("[scan-receipt] Gemini API error:", status || "unknown", msg.slice(0, 220));
    if (status === 403 || status === 401 || /api_key_invalid|api key not valid|permission_denied|permission|unauthorized/i.test(msg)) {
      return res.status(403).json({
        ok: false,
        reason: "API_KEY_INVALID",
        error: "Chiave GEMINI_API_KEY non valida o priva di permessi. Controlla Settings > Secrets.",
      });
    }
    if (status === 429 || /rate limit|quota|resource_exhausted/i.test(msg)) {
      return res.status(429).json({
        ok: false,
        reason: "RESOURCE_EXHAUSTED",
        error: "Quota o limite richieste raggiunto per il servizio di analisi. Controlla Settings > Secrets o riprova tra poco.",
      });
    }
    if (status === 503 || /UNAVAILABLE|high demand/i.test(msg)) {
      return res.status(503).json({
        ok: false,
        reason: "UNAVAILABLE",
        error: "Il servizio di analisi scontrini è temporaneamente occupato. Riprova tra qualche secondo o inserisci i dati manualmente.",
      });
    }
    if (status === 404 || /not_found|not found/i.test(msg)) {
      return res.status(502).json({
        ok: false,
        reason: "MODEL_NOT_FOUND",
        error: "Modello di analisi non disponibile al momento.",
      });
    }
    if (status === 400) {
      return res.status(400).json({
        ok: false,
        reason: "BAD_REQUEST",
        error: "Richiesta immagine non accettata dal servizio di analisi. Controlla GEMINI_API_KEY in Settings > Secrets o prova un'altra foto.",
      });
    }
    return res.status(502).json({
      ok: false,
      reason: err instanceof SyntaxError ? "INVALID_JSON" : "UPSTREAM_ERROR",
      error: "Impossibile analizzare l'immagine in questo momento. Riprova con più luce o inserisci i dati manualmente.",
    });
  }
});

app.get("/api/lookup-barcode/:code", async (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  const code = String(req.params.code || "").trim();
  if (!/^[A-Za-z0-9]{4,32}$/.test(code)) {
    return res.status(400).json({
      ok: false,
      error: "Codice a barre non valido (attesi 4-32 caratteri alfanumerici).",
    });
  }

  const upstreamUrl = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`;

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "GestoreSpeseApp/1.0",
      },
      signal: AbortSignal.timeout(4000),
    });

    if (upstreamRes.status === 404) {
      return res.json({ ok: true, found: false, code });
    }
    if (!upstreamRes.ok) {
      throw new Error(`Upstream status ${upstreamRes.status}`);
    }

    const payload = await upstreamRes.json();
    if (!payload || payload.status !== 1 || !payload.product) {
      return res.json({ ok: true, found: false, code });
    }

    const prod = payload.product;
    const rawName =
      prod.product_name_it ||
      prod.product_name ||
      prod.generic_name_it ||
      prod.generic_name ||
      "";
    const name = clampString(rawName, 80);
    const brandRaw = typeof prod.brands === "string" ? prod.brands.split(",")[0] : "";
    const brand = clampString(brandRaw, 50);
    const quantityText = clampString(prod.quantity, 30);

    if (!name && !brand) {
      return res.json({ ok: true, found: false, code });
    }

    const combinedDesc = clampString(
      [name || `Prodotto ${code}`, quantityText ? `(${quantityText})` : ""].filter(Boolean).join(" "),
      90
    );
    const category = mapProductCategoriesToExpenseCategory(prod.categories_tags, combinedDesc);

    return res.json({
      ok: true,
      found: true,
      data: {
        code,
        description: combinedDesc,
        brand,
        quantityText,
        category,
      },
    });
  } catch {
    return res.status(503).json({
      ok: false,
      error: "Archivio prodotti online non raggiungibile al momento.",
    });
  }
});

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000;
const weatherMemoryCache = new Map();
const GMP_SOLUTION_ID = "gmp_mcp_codeassist_v1_aistudio";

function getGoogleMapsApiKey() {
  const raw =
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.MAPS_API_KEY ||
    "";
  return typeof raw === "string" ? raw.trim() : "";
}

function getOpenWeatherMapApiKey() {
  const raw = process.env.OPENWEATHERMAP_API_KEY || "";
  return typeof raw === "string" ? raw.trim() : "";
}

const ALLOWED_WEATHER_PROVIDERS = new Set(["auto", "openweathermap", "google", "openmeteo"]);

function normalizeWeatherProvider(raw) {
  if (typeof raw !== "string") return "auto";
  const clean = raw.trim().toLowerCase();
  return ALLOWED_WEATHER_PROVIDERS.has(clean) ? clean : "auto";
}

function extractLocalityNameFromGeocodeResult(result, fallback = "") {
  if (!result || typeof result !== "object") return clampString(fallback, 70);
  const comps = Array.isArray(result.addressComponents) ? result.addressComponents : [];
  const findComp = (type) =>
    comps.find((c) => Array.isArray(c.types) && c.types.includes(type))?.longText || "";

  const locality =
    findComp("locality") ||
    findComp("postal_town") ||
    findComp("administrative_area_level_3") ||
    findComp("administrative_area_level_2");
  const country = findComp("country");

  if (locality && country) {
    return clampString(`${locality}, ${country}`, 70);
  }
  if (locality) {
    return clampString(locality, 70);
  }
  if (typeof result.formattedAddress === "string" && result.formattedAddress.trim()) {
    return clampString(result.formattedAddress, 70);
  }
  return clampString(fallback, 70);
}

function mapWeatherConditionTypeToItalian(typeCode, fallbackText = "") {
  const dict = {
    CLEAR: "Sereno",
    MOSTLY_CLEAR: "Prevalentemente sereno",
    PARTLY_CLOUDY: "Parzialmente nuvoloso",
    MOSTLY_CLOUDY: "Molto nuvoloso",
    CLOUDY: "Nuvoloso",
    WINDY: "Ventoso",
    WIND_AND_RAIN: "Vento e pioggia",
    LIGHT_RAIN_SHOWERS: "Rovesci leggeri",
    CHANCE_OF_SHOWERS: "Possibili rovesci",
    SCATTERED_SHOWERS: "Rovesci sparsi",
    RAIN_SHOWERS: "Rovesci di pioggia",
    HEAVY_RAIN_SHOWERS: "Rovesci intensi",
    LIGHT_TO_MODERATE_RAIN: "Pioggia debole o moderata",
    MODERATE_TO_HEAVY_RAIN: "Pioggia intensa",
    RAIN: "Pioggia",
    LIGHT_RAIN: "Pioggia leggera",
    HEAVY_RAIN: "Pioggia forte",
    RAIN_PERIODICALLY_HEAVY: "Pioggia a tratti intensa",
    LIGHT_SNOW_SHOWERS: "Deboli rovesci di neve",
    CHANCE_OF_SNOW_SHOWERS: "Possibili nevicate",
    SCATTERED_SNOW_SHOWERS: "Nevicate sparse",
    SNOW_SHOWERS: "Rovesci di neve",
    HEAVY_SNOW_SHOWERS: "Forti nevicate",
    LIGHT_TO_MODERATE_SNOW: "Neve debole o moderata",
    MODERATE_TO_HEAVY_SNOW: "Neve intensa",
    SNOW: "Neve",
    LIGHT_SNOW: "Neve leggera",
    HEAVY_SNOW: "Neve forte",
    SNOWSTORM: "Bufera di neve",
    SNOW_PERIODICALLY_HEAVY: "Neve a tratti intensa",
    HEAVY_SNOW_STORM: "Forte tempesta di neve",
    BLOWING_SNOW: "Neve ventata",
    RAIN_AND_SNOW: "Pioggia mista a neve",
    HAIL: "Grandine",
    HAIL_SHOWERS: "Grandinata",
    THUNDERSTORM: "Temporale",
    THUNDERSHOWER: "Rovescio temporalesco",
    LIGHT_THUNDERSTORM_RAIN: "Temporale leggero",
    SCATTERED_THUNDERSTORMS: "Temporali sparsi",
    HEAVY_THUNDERSTORM: "Forte temporale",
  };
  if (typeCode && dict[typeCode]) return dict[typeCode];
  return clampString(fallbackText, 60) || "Variabile";
}

function mapOwmIdToConditionType(owmId) {
  const id = Number(owmId);
  if (!Number.isFinite(id)) return "PARTLY_CLOUDY";
  if (id >= 200 && id < 300) return "THUNDERSTORM";
  if (id >= 300 && id < 400) return "LIGHT_RAIN";
  if (id >= 500 && id <= 501) return "LIGHT_TO_MODERATE_RAIN";
  if (id >= 502 && id < 600) return "HEAVY_RAIN";
  if (id === 611 || id === 612 || id === 613) return "RAIN_AND_SNOW";
  if (id >= 600 && id < 700) return "SNOW";
  if (id >= 700 && id < 800) return "MOSTLY_CLOUDY";
  if (id === 800) return "CLEAR";
  if (id === 801 || id === 802) return "PARTLY_CLOUDY";
  if (id === 803) return "MOSTLY_CLOUDY";
  if (id === 804) return "CLOUDY";
  return "PARTLY_CLOUDY";
}

function mapWmoCodeToWeatherInfo(wmoCode) {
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

function capitalizeItalianPhrase(str) {
  const clean = clampString(str, 60);
  if (!clean) return "";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function isMapsQuotaError(status, payload) {
  if (status === 429) return true;
  const errStatus = String(payload?.error?.status || "").toUpperCase();
  const errMsg = String(payload?.error?.message || "");
  return errStatus === "RESOURCE_EXHAUSTED" || /quota|rate limit|resource_exhausted/i.test(errMsg);
}

function normalizeMobileCityQuery(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .replace(/^[,\s.;:]+|[,\s.;:]+$/g, "")
    .trim()
    .slice(0, 100);
}

async function fetchForwardGeocodeV4(apiKey, paramsObj) {
  const geoUrl = new URL("https://geocode.googleapis.com/v4/geocode/address");
  Object.entries(paramsObj).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      geoUrl.searchParams.set(k, String(v));
    }
  });
  geoUrl.searchParams.set("languageCode", "it");

  const geoRes = await fetch(geoUrl.toString(), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "results.placeId,results.location,results.formattedAddress,results.addressComponents,results.types",
      "X-Goog-Maps-Solution-ID": GMP_SOLUTION_ID,
    },
    signal: AbortSignal.timeout(8000),
  });

  const geoJson = await geoRes.json().catch(() => null);
  return { geoRes, geoJson };
}

function isUsableGeocodeResult(result, targetCity, hasPostalCode = false) {
  if (!result || typeof result !== "object") return false;
  const lat = Number(result?.location?.latitude);
  const lng = Number(result?.location?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

  const types = Array.isArray(result.types) ? result.types : [];
  const isCountryOnly = types.includes("country") && types.length <= 2;
  if (isCountryOnly) {
    if (hasPostalCode) return false;
    const cleanTarget = String(targetCity || "").trim().toLowerCase();
    const formatted = String(result.formattedAddress || "").trim().toLowerCase();
    return cleanTarget === formatted || cleanTarget === "italia" || cleanTarget === "italy";
  }
  return true;
}

function normalizePostalCode(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s-]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 16);
}

function normalizeCountryCode(raw) {
  if (typeof raw !== "string") return "";
  const clean = raw.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return clean.length === 2 ? clean : "";
}

async function fetchGoogleWeatherPayload({ apiKey, rawCity, postalCode, countryCode, latParam, lngParam, hasLatLng }) {
  let lat = latParam;
  let lng = lngParam;
  let locationName = rawCity || postalCode;

  if (!hasLatLng) {
    if (postalCode || countryCode) {
      const effectiveRegion = countryCode || "IT";
      const structuredParams = {
        regionCode: effectiveRegion,
        ...(rawCity ? { "address.locality": rawCity } : {}),
        ...(postalCode ? { "address.postalCode": postalCode } : {}),
        ...(countryCode ? { "address.regionCode": countryCode } : {}),
      };

      let { geoRes, geoJson } = await fetchForwardGeocodeV4(apiKey, structuredParams);
      if (isMapsQuotaError(geoRes.status, geoJson)) {
        return { status: 429, quotaExceeded: true, error: "Quota Google Maps Platform raggiunta." };
      }
      if (!geoRes.ok) {
        throw new Error(`Geocode status ${geoRes.status}`);
      }

      let first = Array.isArray(geoJson?.results) ? geoJson.results[0] : null;
      if (!isUsableGeocodeResult(first, rawCity, Boolean(postalCode))) {
        first = null;
        const combinedLine = [rawCity, postalCode, countryCode].filter(Boolean).join(", ");
        if (combinedLine) {
          const retry = await fetchForwardGeocodeV4(apiKey, {
            "address.addressLines": combinedLine,
            regionCode: effectiveRegion,
          });
          if (isMapsQuotaError(retry.geoRes.status, retry.geoJson)) {
            return { status: 429, quotaExceeded: true, error: "Quota Google Maps Platform raggiunta." };
          }
          if (retry.geoRes.ok) {
            const candidate = Array.isArray(retry.geoJson?.results) ? retry.geoJson.results[0] : null;
            if (isUsableGeocodeResult(candidate, rawCity, Boolean(postalCode))) {
              first = candidate;
            }
          }
        }
      }

      const gLat = Number(first?.location?.latitude);
      const gLng = Number(first?.location?.longitude);
      if (!isUsableGeocodeResult(first, rawCity, Boolean(postalCode)) || !Number.isFinite(gLat) || !Number.isFinite(gLng)) {
        const labelDesc = [rawCity, postalCode, countryCode].filter(Boolean).join(" ");
        return {
          status: 404,
          notFound: true,
          error: `Zona "${labelDesc}" non trovata. Verifica CAP, città e codice nazione.`,
        };
      }
      lat = gLat;
      lng = gLng;
      locationName = extractLocalityNameFromGeocodeResult(
        first,
        [rawCity, postalCode, countryCode].filter(Boolean).join(", ")
      );
    } else {
      const targetCity = rawCity || "Roma, Italia";
      const hasExplicitCommaCountry = targetCity.includes(",");
      let { geoRes, geoJson } = await fetchForwardGeocodeV4(apiKey, {
        "address.addressLines": targetCity,
        ...(hasExplicitCommaCountry ? {} : { regionCode: "IT" }),
      });

      if (isMapsQuotaError(geoRes.status, geoJson)) {
        return { status: 429, quotaExceeded: true, error: "Quota Google Maps Platform raggiunta." };
      }
      if (!geoRes.ok) {
        throw new Error(`Geocode status ${geoRes.status}`);
      }

      let first = Array.isArray(geoJson?.results) ? geoJson.results[0] : null;
      if (!isUsableGeocodeResult(first, targetCity, false) && !hasExplicitCommaCountry) {
        first = null;
        const retry = await fetchForwardGeocodeV4(apiKey, {
          "address.locality": targetCity,
          regionCode: "IT",
        });
        if (isMapsQuotaError(retry.geoRes.status, retry.geoJson)) {
          return { status: 429, quotaExceeded: true, error: "Quota Google Maps Platform raggiunta." };
        }
        if (retry.geoRes.ok) {
          const candidate = Array.isArray(retry.geoJson?.results) ? retry.geoJson.results[0] : null;
          if (isUsableGeocodeResult(candidate, targetCity, false)) {
            first = candidate;
          }
        }
      }

      const gLat = Number(first?.location?.latitude);
      const gLng = Number(first?.location?.longitude);
      if (!isUsableGeocodeResult(first, targetCity, false) || !Number.isFinite(gLat) || !Number.isFinite(gLng)) {
        return {
          status: 404,
          notFound: true,
          error: `Località "${targetCity}" non trovata. Prova a selezionare manualmente la tua zona con CAP o codice nazione.`,
        };
      }
      lat = gLat;
      lng = gLng;
      locationName = extractLocalityNameFromGeocodeResult(first, targetCity);
    }
  }

  const cacheKey = `google:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const now = Date.now();
  const cachedEntry = weatherMemoryCache.get(cacheKey);
  if (cachedEntry && now - cachedEntry.fetchedAt < WEATHER_CACHE_TTL_MS) {
    return {
      status: 200,
      source: "cache",
      data: {
        ...cachedEntry.data,
        locationName: locationName || cachedEntry.data.locationName,
      },
    };
  }

  const weatherUrl = new URL("https://weather.googleapis.com/v1/currentConditions:lookup");
  weatherUrl.searchParams.set("key", apiKey);
  weatherUrl.searchParams.set("location.latitude", String(lat));
  weatherUrl.searchParams.set("location.longitude", String(lng));
  weatherUrl.searchParams.set("unitsSystem", "METRIC");
  weatherUrl.searchParams.set("languageCode", "it");

  const weatherPromise = fetch(weatherUrl.toString(), {
    method: "GET",
    headers: {
      "X-Goog-Maps-Solution-ID": GMP_SOLUTION_ID,
    },
    signal: AbortSignal.timeout(8000),
  });

  const reversePromise = hasLatLng
    ? fetch(
        `https://geocode.googleapis.com/v4/geocode/location?location.latitude=${encodeURIComponent(
          String(lat)
        )}&location.longitude=${encodeURIComponent(String(lng))}&languageCode=it`,
        {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask": "results.placeId,results.formattedAddress,results.addressComponents",
            "X-Goog-Maps-Solution-ID": GMP_SOLUTION_ID,
          },
          signal: AbortSignal.timeout(8000),
        }
      ).catch(() => null)
    : Promise.resolve(null);

  const [weatherRes, revRes] = await Promise.all([weatherPromise, reversePromise]);
  const weatherJson = await weatherRes.json().catch(() => null);

  if (isMapsQuotaError(weatherRes.status, weatherJson)) {
    return { status: 429, quotaExceeded: true, error: "Quota Google Maps Platform raggiunta." };
  }
  if (!weatherRes.ok || !weatherJson || typeof weatherJson !== "object") {
    throw new Error(`Weather API status ${weatherRes.status}`);
  }

  if (hasLatLng && revRes && revRes.ok) {
    const revJson = await revRes.json().catch(() => null);
    const revFirst = Array.isArray(revJson?.results) ? revJson.results[0] : null;
    if (revFirst) {
      locationName = extractLocalityNameFromGeocodeResult(revFirst, "Posizione attuale");
    }
  }

  const condType = clampString(weatherJson?.weatherCondition?.type, 50);
  const rawDesc = clampString(weatherJson?.weatherCondition?.description?.text, 60);
  const conditionText = mapWeatherConditionTypeToItalian(condType, rawDesc);

  const rawIconBase = typeof weatherJson?.weatherCondition?.iconBaseUri === "string"
    ? weatherJson.weatherCondition.iconBaseUri.trim()
    : "";
  const iconUrl = /^https:\/\/maps\.gstatic\.com\/weather\/[A-Za-z0-9/_-]+$/.test(rawIconBase)
    ? `${rawIconBase}.png`
    : "";

  const tempDeg = Number(weatherJson?.temperature?.degrees);
  const feelsDeg = Number(weatherJson?.feelsLikeTemperature?.degrees);
  const maxDeg = Number(weatherJson?.currentConditionsHistory?.maxTemperature?.degrees);
  const minDeg = Number(weatherJson?.currentConditionsHistory?.minTemperature?.degrees);
  const humidity = Number(weatherJson?.relativeHumidity);
  const windSpeed = Number(weatherJson?.wind?.speed?.value);
  const precipProb = Number(weatherJson?.precipitation?.probability?.percent);
  const precipMm = Number(weatherJson?.precipitation?.qpf?.quantity);
  const uvIndex = Number(weatherJson?.uvIndex);

  const cleanData = {
    provider: "google",
    providerLabel: "Google Maps Weather",
    locationName: locationName || "Posizione attuale",
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
    isDaytime: weatherJson?.isDaytime !== false,
    conditionType: condType || "CLEAR",
    conditionText,
    iconUrl,
    temperatureC: Number.isFinite(tempDeg) ? Math.round(tempDeg * 10) / 10 : null,
    feelsLikeC: Number.isFinite(feelsDeg) ? Math.round(feelsDeg * 10) / 10 : null,
    tempMaxC: Number.isFinite(maxDeg) ? Math.round(maxDeg * 10) / 10 : null,
    tempMinC: Number.isFinite(minDeg) ? Math.round(minDeg * 10) / 10 : null,
    humidityPct: Number.isFinite(humidity) ? Math.round(humidity) : null,
    windKmh: Number.isFinite(windSpeed) ? Math.round(windSpeed) : null,
    precipProbabilityPct: Number.isFinite(precipProb) ? Math.round(precipProb) : 0,
    precipMm: Number.isFinite(precipMm) ? Math.round(precipMm * 10) / 10 : 0,
    pressureHpa: null,
    visibilityKm: null,
    uvIndex: Number.isFinite(uvIndex) ? Math.round(uvIndex) : null,
    observedAt: clampString(weatherJson?.currentTime, 40),
  };

  if (weatherMemoryCache.size >= 80) {
    const oldestKey = weatherMemoryCache.keys().next().value;
    if (oldestKey) weatherMemoryCache.delete(oldestKey);
  }
  weatherMemoryCache.set(cacheKey, { fetchedAt: now, data: cleanData });

  return { status: 200, source: "live", data: cleanData };
}

async function fetchOpenWeatherMapPayload({ apiKey, rawCity, postalCode, countryCode, latParam, lngParam, hasLatLng }) {
  let lat = latParam;
  let lng = lngParam;
  let locationName = rawCity || postalCode;

  if (!hasLatLng) {
    if (postalCode) {
      const zipCountry = countryCode || "IT";
      const zipUrl = new URL("https://api.openweathermap.org/geo/1.0/zip");
      zipUrl.searchParams.set("zip", `${postalCode},${zipCountry}`);
      zipUrl.searchParams.set("appid", apiKey);

      const zipRes = await fetch(zipUrl.toString(), { signal: AbortSignal.timeout(8000) });
      if (zipRes.status === 401) {
        return {
          status: 403,
          error: "Chiave OPENWEATHERMAP_API_KEY non valida o non ancora attiva. Controlla Settings > Secrets.",
        };
      }
      if (zipRes.status === 429) {
        return { status: 429, error: "Limite richieste OpenWeatherMap raggiunto. Riprova tra poco." };
      }
      if (zipRes.ok) {
        const zipJson = await zipRes.json().catch(() => null);
        if (zipJson && Number.isFinite(Number(zipJson.lat)) && Number.isFinite(Number(zipJson.lon))) {
          lat = Number(zipJson.lat);
          lng = Number(zipJson.lon);
          locationName = clampString(
            [zipJson.name || rawCity, zipJson.country || zipCountry].filter(Boolean).join(", "),
            70
          );
        }
      }
    }

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      const baseCity = rawCity || (postalCode ? `${postalCode}` : "Roma, Italia");
      const queryCandidates = [];
      if (countryCode && baseCity) {
        queryCandidates.push(`${baseCity},${countryCode}`);
      } else if (baseCity.includes(",")) {
        queryCandidates.push(baseCity);
      } else {
        queryCandidates.push(`${baseCity},IT`);
        queryCandidates.push(baseCity);
      }

      let matchedPlace = null;
      for (const candidateQ of queryCandidates) {
        const directUrl = new URL("https://api.openweathermap.org/geo/1.0/direct");
        directUrl.searchParams.set("q", candidateQ);
        directUrl.searchParams.set("limit", "1");
        directUrl.searchParams.set("appid", apiKey);

        const directRes = await fetch(directUrl.toString(), { signal: AbortSignal.timeout(8000) });
        if (directRes.status === 401) {
          return {
            status: 403,
            error: "Chiave OPENWEATHERMAP_API_KEY non valida o non ancora attiva. Controlla Settings > Secrets.",
          };
        }
        if (directRes.status === 429) {
          return { status: 429, error: "Limite richieste OpenWeatherMap raggiunto. Riprova tra poco." };
        }
        if (!directRes.ok) continue;
        const arr = await directRes.json().catch(() => null);
        if (Array.isArray(arr) && arr.length > 0 && Number.isFinite(Number(arr[0]?.lat)) && Number.isFinite(Number(arr[0]?.lon))) {
          matchedPlace = arr[0];
          break;
        }
      }

      if (!matchedPlace) {
        return {
          status: 404,
          notFound: true,
          error: `Zona "${[rawCity, postalCode, countryCode].filter(Boolean).join(" ") || baseCity}" non trovata su OpenWeatherMap.`,
        };
      }
      lat = Number(matchedPlace.lat);
      lng = Number(matchedPlace.lon);
      const localIt = matchedPlace?.local_names?.it || matchedPlace.name || baseCity;
      locationName = clampString([localIt, matchedPlace.country].filter(Boolean).join(", "), 70);
    }
  }

  const cacheKey = `owm:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const now = Date.now();
  const cachedEntry = weatherMemoryCache.get(cacheKey);
  if (cachedEntry && now - cachedEntry.fetchedAt < WEATHER_CACHE_TTL_MS) {
    return {
      status: 200,
      source: "cache",
      data: {
        ...cachedEntry.data,
        locationName: locationName || cachedEntry.data.locationName,
      },
    };
  }

  const currentUrl = new URL("https://api.openweathermap.org/data/2.5/weather");
  currentUrl.searchParams.set("lat", String(lat));
  currentUrl.searchParams.set("lon", String(lng));
  currentUrl.searchParams.set("units", "metric");
  currentUrl.searchParams.set("lang", "it");
  currentUrl.searchParams.set("appid", apiKey);

  const forecastUrl = new URL("https://api.openweathermap.org/data/2.5/forecast");
  forecastUrl.searchParams.set("lat", String(lat));
  forecastUrl.searchParams.set("lon", String(lng));
  forecastUrl.searchParams.set("cnt", "2");
  forecastUrl.searchParams.set("units", "metric");
  forecastUrl.searchParams.set("lang", "it");
  forecastUrl.searchParams.set("appid", apiKey);

  const [curRes, fcRes] = await Promise.all([
    fetch(currentUrl.toString(), { signal: AbortSignal.timeout(8000) }),
    fetch(forecastUrl.toString(), { signal: AbortSignal.timeout(8000) }).catch(() => null),
  ]);

  if (curRes.status === 401) {
    return {
      status: 403,
      error: "Chiave OPENWEATHERMAP_API_KEY non valida o non ancora attiva. Controlla Settings > Secrets.",
    };
  }
  if (curRes.status === 429) {
    return { status: 429, error: "Limite richieste OpenWeatherMap raggiunto. Riprova tra poco." };
  }
  const curJson = await curRes.json().catch(() => null);
  if (!curRes.ok || !curJson || typeof curJson !== "object") {
    throw new Error(`OpenWeatherMap status ${curRes.status}`);
  }

  let popPct = 0;
  let fcMinTemp = null;
  let fcMaxTemp = null;
  if (fcRes && fcRes.ok) {
    const fcJson = await fcRes.json().catch(() => null);
    const list = Array.isArray(fcJson?.list) ? fcJson.list : [];
    if (list.length > 0) {
      const pops = list.map((x) => Number(x?.pop)).filter(Number.isFinite);
      if (pops.length > 0) {
        popPct = Math.round(Math.max(...pops) * 100);
      }
      const mins = list.map((x) => Number(x?.main?.temp_min)).filter(Number.isFinite);
      const maxs = list.map((x) => Number(x?.main?.temp_max)).filter(Number.isFinite);
      if (mins.length > 0) fcMinTemp = Math.min(...mins);
      if (maxs.length > 0) fcMaxTemp = Math.max(...maxs);
    }
  }

  if (hasLatLng && curJson.name) {
    locationName = clampString([curJson.name, curJson?.sys?.country].filter(Boolean).join(", "), 70);
  }

  const wItem = Array.isArray(curJson.weather) && curJson.weather[0] ? curJson.weather[0] : {};
  const condType = mapOwmIdToConditionType(wItem.id);
  const conditionText = capitalizeItalianPhrase(wItem.description) || mapWeatherConditionTypeToItalian(condType);
  const iconCode = typeof wItem.icon === "string" ? wItem.icon.trim() : "";
  const iconUrl = /^[0-9]{2}[dn]$/.test(iconCode)
    ? `https://openweathermap.org/img/wn/${iconCode}@2x.png`
    : "";

  const isDaytime = iconCode ? iconCode.endsWith("d") : true;
  const tempDeg = Number(curJson?.main?.temp);
  const feelsDeg = Number(curJson?.main?.feels_like);
  const rawMin = Number(curJson?.main?.temp_min);
  const rawMax = Number(curJson?.main?.temp_max);
  const finalMin = fcMinTemp !== null && Number.isFinite(rawMin) ? Math.min(rawMin, fcMinTemp) : rawMin;
  const finalMax = fcMaxTemp !== null && Number.isFinite(rawMax) ? Math.max(rawMax, fcMaxTemp) : rawMax;
  const humidity = Number(curJson?.main?.humidity);
  const windMs = Number(curJson?.wind?.speed);
  const pressure = Number(curJson?.main?.pressure);
  const visibilityM = Number(curJson?.visibility);
  const rain1h = Number(curJson?.rain?.["1h"] ?? curJson?.rain?.["3h"] ?? curJson?.snow?.["1h"] ?? 0);
  if (rain1h > 0 && popPct < 75) popPct = 80;

  const dtSec = Number(curJson?.dt);
  const observedAt = Number.isFinite(dtSec) && dtSec > 0 ? new Date(dtSec * 1000).toISOString() : new Date().toISOString();

  const cleanData = {
    provider: "openweathermap",
    providerLabel: "OpenWeatherMap",
    locationName: locationName || "Posizione attuale",
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
    isDaytime,
    conditionType: condType,
    conditionText,
    iconUrl,
    temperatureC: Number.isFinite(tempDeg) ? Math.round(tempDeg * 10) / 10 : null,
    feelsLikeC: Number.isFinite(feelsDeg) ? Math.round(feelsDeg * 10) / 10 : null,
    tempMaxC: Number.isFinite(finalMax) ? Math.round(finalMax * 10) / 10 : null,
    tempMinC: Number.isFinite(finalMin) ? Math.round(finalMin * 10) / 10 : null,
    humidityPct: Number.isFinite(humidity) ? Math.round(humidity) : null,
    windKmh: Number.isFinite(windMs) ? Math.round(windMs * 3.6) : null,
    precipProbabilityPct: Number.isFinite(popPct) ? Math.round(popPct) : 0,
    precipMm: Number.isFinite(rain1h) ? Math.round(rain1h * 10) / 10 : 0,
    pressureHpa: Number.isFinite(pressure) ? Math.round(pressure) : null,
    visibilityKm: Number.isFinite(visibilityM) ? Math.round((visibilityM / 1000) * 10) / 10 : null,
    uvIndex: null,
    observedAt,
  };

  if (weatherMemoryCache.size >= 80) {
    const oldestKey = weatherMemoryCache.keys().next().value;
    if (oldestKey) weatherMemoryCache.delete(oldestKey);
  }
  weatherMemoryCache.set(cacheKey, { fetchedAt: now, data: cleanData });

  return { status: 200, source: "live", data: cleanData };
}

async function resolvePostalCodeForOpenMeteo(postalCode, countryCode) {
  const cleanPostal = normalizePostalCode(postalCode);
  const cleanCountry = normalizeCountryCode(countryCode) || "IT";
  if (!cleanPostal || cleanPostal.length < 3) return null;

  try {
    const zipRes = await fetch(
      `https://api.zippopotam.us/${encodeURIComponent(cleanCountry.toLowerCase())}/${encodeURIComponent(cleanPostal)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (zipRes.ok) {
      const zipJson = await zipRes.json().catch(() => null);
      const firstPlace = Array.isArray(zipJson?.places) ? zipJson.places[0] : null;
      const lat = Number(firstPlace?.latitude);
      const lng = Number(firstPlace?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const placeName = clampString(firstPlace["place name"] || cleanPostal, 50);
        const countryLabel = clampString(zipJson?.country || cleanCountry, 30);
        return {
          lat,
          lng,
          locationName: clampString([placeName, countryLabel].filter(Boolean).join(", "), 70),
        };
      }
    }
  } catch {}

  try {
    const nomUrl = new URL("https://nominatim.openstreetmap.org/search");
    nomUrl.searchParams.set("postalcode", cleanPostal);
    nomUrl.searchParams.set("countrycodes", cleanCountry.toLowerCase());
    nomUrl.searchParams.set("format", "json");
    nomUrl.searchParams.set("limit", "1");
    const nomRes = await fetch(nomUrl.toString(), {
      headers: {
        "User-Agent": "GestoreSpeseApp/1.0",
        "Accept-Language": "it,en",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (nomRes.ok) {
      const nomArr = await nomRes.json().catch(() => null);
      const first = Array.isArray(nomArr) ? nomArr[0] : null;
      const lat = Number(first?.lat);
      const lng = Number(first?.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const displayParts = typeof first?.display_name === "string"
          ? first.display_name.split(",").map((s) => s.trim()).filter(Boolean)
          : [];
        const shortLabel = displayParts.length >= 2
          ? `${displayParts[1]}, ${displayParts[displayParts.length - 1]}`
          : cleanPostal;
        return { lat, lng, locationName: clampString(shortLabel, 70) };
      }
    }
  } catch {}

  return null;
}

async function fetchOpenMeteoPayload({ rawCity, postalCode, countryCode, latParam, lngParam, hasLatLng }) {
  let lat = latParam;
  let lng = lngParam;
  let locationName = rawCity || postalCode;

  if (!hasLatLng) {
    let resolvedGeo = null;
    const directPostalMatch = !postalCode && rawCity && /^\d{5}$/.test(rawCity.trim()) ? rawCity.trim() : "";
    const effectivePostal = postalCode || directPostalMatch;

    if (effectivePostal) {
      resolvedGeo = await resolvePostalCodeForOpenMeteo(effectivePostal, countryCode || "IT");
    }

    if (!resolvedGeo) {
      const baseQuery = rawCity || effectivePostal || "Roma";
      const withoutParens = baseQuery.replace(/\s*\([A-Za-z]{2,4}\)\s*/g, " ").replace(/\s+/g, " ").trim();
      const beforeComma = withoutParens.includes(",") ? withoutParens.split(",")[0].trim() : "";
      const candidates = [...new Set([baseQuery, withoutParens, beforeComma].filter((s) => s && s.length >= 2))];
      const targetCountry = countryCode || (!baseQuery.includes(",") ? "IT" : "");

      for (const candidateName of candidates) {
        const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
        geoUrl.searchParams.set("name", candidateName);
        geoUrl.searchParams.set("count", "6");
        geoUrl.searchParams.set("language", "it");
        geoUrl.searchParams.set("format", "json");
        if (countryCode) geoUrl.searchParams.set("countryCode", countryCode);

        const geoRes = await fetch(geoUrl.toString(), { signal: AbortSignal.timeout(8000) });
        if (!geoRes.ok) continue;
        const geoJson = await geoRes.json().catch(() => null);
        const list = Array.isArray(geoJson?.results) ? geoJson.results : [];
        const best =
          (targetCountry
            ? list.find((item) => String(item.country_code || "").toUpperCase() === targetCountry)
            : null) || list[0];

        if (best && Number.isFinite(Number(best.latitude)) && Number.isFinite(Number(best.longitude))) {
          resolvedGeo = {
            lat: Number(best.latitude),
            lng: Number(best.longitude),
            locationName: clampString([best.name, best.country].filter(Boolean).join(", "), 70),
          };
          break;
        }
      }
    }

    if (!resolvedGeo) {
      return {
        status: 404,
        notFound: true,
        error: `Località "${[rawCity, postalCode, countryCode].filter(Boolean).join(" ") || "richiesta"}" non trovata.`,
      };
    }
    lat = resolvedGeo.lat;
    lng = resolvedGeo.lng;
    locationName = resolvedGeo.locationName;
  }

  const cacheKey = `openmeteo:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const now = Date.now();
  const cachedEntry = weatherMemoryCache.get(cacheKey);
  if (cachedEntry && now - cachedEntry.fetchedAt < WEATHER_CACHE_TTL_MS) {
    return {
      status: 200,
      source: "cache",
      data: {
        ...cachedEntry.data,
        locationName: locationName || cachedEntry.data.locationName,
      },
    };
  }

  const omUrl = new URL("https://api.open-meteo.com/v1/forecast");
  omUrl.searchParams.set("latitude", String(lat));
  omUrl.searchParams.set("longitude", String(lng));
  omUrl.searchParams.set(
    "current",
    "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,surface_pressure,wind_speed_10m"
  );
  omUrl.searchParams.set("daily", "temperature_2m_max,temperature_2m_min,precipitation_probability_max");
  omUrl.searchParams.set("forecast_days", "1");
  omUrl.searchParams.set("timezone", "auto");

  const omRes = await fetch(omUrl.toString(), { signal: AbortSignal.timeout(8000) });
  if (!omRes.ok) throw new Error(`Open-Meteo weather status ${omRes.status}`);
  const omJson = await omRes.json().catch(() => null);
  const cur = omJson?.current;
  if (!cur || typeof cur !== "object") {
    throw new Error("Invalid Open-Meteo payload");
  }

  const wmo = mapWmoCodeToWeatherInfo(cur.weather_code);
  const tempDeg = Number(cur.temperature_2m);
  const feelsDeg = Number(cur.apparent_temperature);
  const humidity = Number(cur.relative_humidity_2m);
  const windKmh = Number(cur.wind_speed_10m);
  const pressure = Number(cur.surface_pressure);
  const precipMm = Number(cur.precipitation);
  const dailyMax = Number(omJson?.daily?.temperature_2m_max?.[0]);
  const dailyMin = Number(omJson?.daily?.temperature_2m_min?.[0]);
  const dailyPop = Number(omJson?.daily?.precipitation_probability_max?.[0]);

  const cleanData = {
    provider: "openmeteo",
    providerLabel: "Open-Meteo",
    locationName: locationName || "Posizione attuale",
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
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
  };

  if (weatherMemoryCache.size >= 80) {
    const oldestKey = weatherMemoryCache.keys().next().value;
    if (oldestKey) weatherMemoryCache.delete(oldestKey);
  }
  weatherMemoryCache.set(cacheKey, { fetchedAt: now, data: cleanData });

  return { status: 200, source: "live", data: cleanData };
}

app.get("/api/weather", async (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");

  const owmKey = getOpenWeatherMapApiKey();
  const mapsKey = getGoogleMapsApiKey();
  const requestedProvider = normalizeWeatherProvider(req.query.provider);

  const rawCity = normalizeMobileCityQuery(typeof req.query.city === "string" ? clampString(req.query.city, 100) : "");
  const postalCode = normalizePostalCode(typeof req.query.postalCode === "string" ? req.query.postalCode : "");
  const countryCode = normalizeCountryCode(typeof req.query.countryCode === "string" ? req.query.countryCode : "");
  const hasLatLng = req.query.lat !== undefined && req.query.lng !== undefined;

  let latParam = null;
  let lngParam = null;

  if (hasLatLng) {
    latParam = Number(req.query.lat);
    lngParam = Number(req.query.lng);
    if (!Number.isFinite(latParam) || !Number.isFinite(lngParam) || latParam < -90 || latParam > 90 || lngParam < -180 || lngParam > 180) {
      return res.status(400).json({ ok: false, error: "Coordinate geografiche non valide." });
    }
  } else if (postalCode || countryCode) {
    if (!rawCity && postalCode.length < 3) {
      return res.status(400).json({
        ok: false,
        error: "Inserisci almeno una città valida oppure un CAP di almeno 3 caratteri.",
      });
    }
  } else {
    const targetCity = rawCity || "Roma, Italia";
    if (targetCity.length < 2) {
      return res.status(400).json({ ok: false, error: "Inserisci il nome di una città valida." });
    }
  }

  const queryArgs = { rawCity, postalCode, countryCode, latParam, lngParam, hasLatLng };

  try {
    if (requestedProvider === "openweathermap") {
      if (!owmKey) {
        return res.status(503).json({
          ok: false,
          missingKey: true,
          error: "OpenWeatherMap non configurato: imposta OPENWEATHERMAP_API_KEY in Settings > Secrets su AI Studio, oppure usa Automatico / Google Maps.",
        });
      }
      const result = await fetchOpenWeatherMapPayload({ apiKey: owmKey, ...queryArgs });
      return res.status(result.status).json(
        result.status === 200
          ? { ok: true, source: result.source, data: result.data }
          : { ok: false, notFound: Boolean(result.notFound), error: result.error }
      );
    }

    if (requestedProvider === "google") {
      if (!mapsKey) {
        return res.status(503).json({
          ok: false,
          error: "Google Maps Weather non configurato sul server.",
        });
      }
      const result = await fetchGoogleWeatherPayload({ apiKey: mapsKey, ...queryArgs });
      return res.status(result.status).json(
        result.status === 200
          ? { ok: true, source: result.source, data: result.data }
          : { ok: false, quotaExceeded: Boolean(result.quotaExceeded), notFound: Boolean(result.notFound), error: result.error }
      );
    }

    if (requestedProvider === "openmeteo") {
      const result = await fetchOpenMeteoPayload(queryArgs);
      return res.status(result.status).json(
        result.status === 200
          ? { ok: true, source: result.source, data: result.data }
          : { ok: false, notFound: Boolean(result.notFound), error: result.error }
      );
    }

    // Modalità AUTO: OpenWeatherMap (se configurato in Settings > Secrets) -> Google Maps -> Open-Meteo
    if (owmKey) {
      try {
        const owmResult = await fetchOpenWeatherMapPayload({ apiKey: owmKey, ...queryArgs });
        if (owmResult.status === 200) {
          return res.status(200).json({ ok: true, source: owmResult.source, data: owmResult.data });
        }
      } catch (owmErr) {
        console.warn("[weather] OWM fallback:", String(owmErr?.message || owmErr).slice(0, 120));
      }
    }

    if (mapsKey) {
      try {
        const gmResult = await fetchGoogleWeatherPayload({ apiKey: mapsKey, ...queryArgs });
        if (gmResult.status === 200 || gmResult.status === 429) {
          return res.status(gmResult.status).json(
            gmResult.status === 200
              ? { ok: true, source: gmResult.source, data: gmResult.data }
              : {
                  ok: false,
                  quotaExceeded: Boolean(gmResult.quotaExceeded),
                  notFound: Boolean(gmResult.notFound),
                  error: gmResult.error,
                }
          );
        }
      } catch (gmErr) {
        console.warn("[weather] Google Maps fallback to Open-Meteo:", String(gmErr?.message || gmErr).slice(0, 120));
      }
    }

    const omResult = await fetchOpenMeteoPayload(queryArgs);
    return res.status(omResult.status).json(
      omResult.status === 200
        ? { ok: true, source: omResult.source, data: omResult.data }
        : { ok: false, notFound: Boolean(omResult.notFound), error: omResult.error }
    );
  } catch (err) {
    console.error("[weather] lookup error:", String(err?.message || err).slice(0, 160));
    return res.status(503).json({
      ok: false,
      error: "Impossibile recuperare il meteo attuale. Riprova tra poco.",
    });
  }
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
