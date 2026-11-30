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

app.get("/api/health", (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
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

app.get("/api/weather", async (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");

  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      error: "Servizio meteo Google Maps non configurato sul server.",
    });
  }

  const rawCity = normalizeMobileCityQuery(typeof req.query.city === "string" ? clampString(req.query.city, 100) : "");
  const postalCode = normalizePostalCode(typeof req.query.postalCode === "string" ? req.query.postalCode : "");
  const countryCode = normalizeCountryCode(typeof req.query.countryCode === "string" ? req.query.countryCode : "");
  const hasLatLng = req.query.lat !== undefined && req.query.lng !== undefined;

  let lat = null;
  let lng = null;
  let locationName = rawCity || postalCode;

  try {
    if (hasLatLng) {
      lat = Number(req.query.lat);
      lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return res.status(400).json({ ok: false, error: "Coordinate geografiche non valide." });
      }
    } else if (postalCode || countryCode) {
      if (!rawCity && postalCode.length < 3) {
        return res.status(400).json({
          ok: false,
          error: "Inserisci almeno una città valida oppure un CAP di almeno 3 caratteri.",
        });
      }

      const effectiveRegion = countryCode || "IT";
      const structuredParams = {
        regionCode: effectiveRegion,
        ...(rawCity ? { "address.locality": rawCity } : {}),
        ...(postalCode ? { "address.postalCode": postalCode } : {}),
        ...(countryCode ? { "address.regionCode": countryCode } : {}),
      };

      let { geoRes, geoJson } = await fetchForwardGeocodeV4(apiKey, structuredParams);
      if (isMapsQuotaError(geoRes.status, geoJson)) {
        return res.status(429).json({
          ok: false,
          quotaExceeded: true,
          error: "Quota Google Maps Platform raggiunta.",
        });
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
            return res.status(429).json({
              ok: false,
              quotaExceeded: true,
              error: "Quota Google Maps Platform raggiunta.",
            });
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
        return res.status(404).json({
          ok: false,
          notFound: true,
          error: `Zona "${labelDesc}" non trovata. Verifica CAP, città e codice nazione.`,
        });
      }
      lat = gLat;
      lng = gLng;
      locationName = extractLocalityNameFromGeocodeResult(
        first,
        [rawCity, postalCode, countryCode].filter(Boolean).join(", ")
      );
    } else {
      const targetCity = rawCity || "Roma, Italia";
      if (targetCity.length < 2) {
        return res.status(400).json({ ok: false, error: "Inserisci il nome di una città valida." });
      }

      const hasExplicitCommaCountry = targetCity.includes(",");
      let { geoRes, geoJson } = await fetchForwardGeocodeV4(apiKey, {
        "address.addressLines": targetCity,
        ...(hasExplicitCommaCountry ? {} : { regionCode: "IT" }),
      });

      if (isMapsQuotaError(geoRes.status, geoJson)) {
        return res.status(429).json({
          ok: false,
          quotaExceeded: true,
          error: "Quota Google Maps Platform raggiunta.",
        });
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
          return res.status(429).json({
            ok: false,
            quotaExceeded: true,
            error: "Quota Google Maps Platform raggiunta.",
          });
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
        return res.status(404).json({
          ok: false,
          notFound: true,
          error: `Località "${targetCity}" non trovata. Prova a selezionare manualmente la tua zona con CAP o codice nazione.`,
        });
      }
      lat = gLat;
      lng = gLng;
      locationName = extractLocalityNameFromGeocodeResult(first, targetCity);
    }

    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const now = Date.now();
    const cachedEntry = weatherMemoryCache.get(cacheKey);
    if (cachedEntry && now - cachedEntry.fetchedAt < WEATHER_CACHE_TTL_MS) {
      return res.json({
        ok: true,
        source: "cache",
        data: {
          ...cachedEntry.data,
          locationName: locationName || cachedEntry.data.locationName,
        },
      });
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
      return res.status(429).json({
        ok: false,
        quotaExceeded: true,
        error: "Quota Google Maps Platform raggiunta.",
      });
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
      uvIndex: Number.isFinite(uvIndex) ? Math.round(uvIndex) : null,
      observedAt: clampString(weatherJson?.currentTime, 40),
    };

    if (weatherMemoryCache.size >= 50) {
      const oldestKey = weatherMemoryCache.keys().next().value;
      if (oldestKey) weatherMemoryCache.delete(oldestKey);
    }
    weatherMemoryCache.set(cacheKey, { fetchedAt: now, data: cleanData });

    return res.json({
      ok: true,
      source: "live",
      data: cleanData,
    });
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
