/*
 * Optional Gemini upgrade.
 * Works two ways:
 *   1. Same-origin proxy (/api/plan) with the key stored in Vercel env vars.
 *   2. Direct browser call with a free key the user pasted in Settings.
 * Every failure carries a friendly code so the app can fall back offline.
 */
(function (root) {
  const Prompt =
    root.WayfarePrompt ||
    (typeof module !== "undefined" && module.exports ? require("./prompt.js") : null);
  const DEFAULT_MODELS = ["gemini-3.8-flash", "gemini-flash-latest", "gemini-3.5-flash-lite"];
  const DIRECT_TIMEOUT = 45000;
  const PROXY_TIMEOUT = 70000;

  function AIError(code, message, status) {
    const error = new Error(message);
    error.name = "AIError";
    error.code = code;
    error.status = status || 0;
    return error;
  }

  function isUsableKey(key) {
    const value = String(key || "").trim();
    return value.length >= 20 && /^[A-Za-z0-9._\-]+$/.test(value);
  }

  async function fetchJson(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const text = await response.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text.slice(0, 400) };
      }
      return { response, data };
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw AIError("timeout", "Gemini took too long to respond.");
      }
      throw AIError("network", "Could not reach Gemini. Check your connection.");
    } finally {
      clearTimeout(timer);
    }
  }

  function mapHttpError(status, data) {
    const detail = data && data.error ? data.error : {};
    const message = String(detail.message || data.message || "").toLowerCase();
    if (status === 400) return AIError("invalid_request", "Gemini rejected the request. Try a different model.");
    if (status === 401 || status === 403 || message.includes("api key")) {
      return AIError("invalid_key", "That Gemini key was rejected. Check it and try again.", status);
    }
    if (status === 404) return AIError("bad_model", "That model is not available for this key.", status);
    if (status === 429 || message.includes("quota")) {
      return AIError("quota", "The free Gemini quota is used up for now. Try again later.", status);
    }
    if (status === 503 || status === 500) {
      return AIError("busy", "Gemini is busy right now. Try again in a minute.", status);
    }
    return AIError("http_" + status, "Gemini returned an error (" + status + ").", status);
  }

  function extractText(data) {
    const candidate = data && data.candidates && data.candidates[0];
    if (!candidate) return "";
    const parts = (candidate.content && candidate.content.parts) || [];
    return parts
      .filter((part) => part && part.text && !part.thought)
      .map((part) => part.text)
      .join("");
  }

  function parseTripText(text) {
    const cleaned = String(text || "")
      .trim()
      .replace(/^```(?:json)?/i, "")
      .replace(/```$/, "")
      .trim();
    if (!cleaned) throw AIError("empty", "Gemini returned an empty response.");
    try {
      return JSON.parse(cleaned);
    } catch {
      throw AIError("bad_json", "Gemini returned an unexpected response. Try again.");
    }
  }

  async function callDirect(apiKey, model, params) {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent";
    const body = {
      contents: [{ role: "user", parts: [{ text: Prompt.buildPrompt(params) }] }],
      systemInstruction: {
        parts: [{ text: "You are a precise travel planner. You output only valid JSON that follows the schema." }],
      },
      generationConfig: {
        temperature: 0.65,
        responseMimeType: "application/json",
        responseSchema: Prompt.schema,
      },
    };
    const { response, data } = await fetchJson(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
      },
      DIRECT_TIMEOUT
    );
    if (!response.ok) throw mapHttpError(response.status, data);
    return { raw: parseTripText(extractText(data)), model };
  }

  async function callProxy(params) {
    const { response, data } = await fetchJson(
      "/api/plan",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params }),
      },
      PROXY_TIMEOUT
    );
    if (!response.ok) {
      if (response.status === 503 && data.error === "no_server_key") {
        throw AIError("no_proxy_key", "No hosted AI key is configured.");
      }
      if (data && data.error === "invalid_key") {
        throw AIError("invalid_key", "The hosted Gemini key was rejected.");
      }
      if (response.status === 429) throw AIError("quota", "The hosted AI quota is used up for now.");
      if (response.status === 504) throw AIError("timeout", "The hosted AI took too long.");
      throw mapHttpError(response.status, data);
    }
    return { raw: data.trip || data, model: data.model || "hosted" };
  }

  async function probeProxy() {
    try {
      const { response, data } = await fetchJson(
        "/api/plan",
        { method: "GET", headers: { Accept: "application/json" } },
        5000
      );
      return response.ok && data && data.available === true;
    } catch {
      return false;
    }
  }

  function toNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function asString(value, fallback) {
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  }

  function normalizeTrip(raw, params, engineLabel) {
    if (!raw || typeof raw !== "object") throw AIError("bad_shape", "Gemini returned an unexpected response.");
    const rawDays = Array.isArray(raw.days) ? raw.days : [];
    const days = rawDays
      .map((day, index) => {
        const items = (Array.isArray(day && day.items) ? day.items : [])
          .map((item) => ({
            time: asString(item && item.time, ""),
            activity: asString(item && item.activity, "Explore"),
            note: asString(item && item.note, ""),
            cost: Math.max(0, toNumber(item && item.cost, 0)),
            category: asString(item && item.category, "Activity"),
            area: asString(item && item.area, ""),
          }))
          .filter((item) => item.activity);
        return {
          day: Math.max(1, Math.round(toNumber(day && day.day, index + 1))),
          theme: asString(day && day.theme, "Day " + (index + 1)),
          items,
        };
      })
      .filter((day) => day.items.length);

    if (!days.length) throw AIError("bad_shape", "Gemini did not return a usable itinerary.");

    const budgetRaw = raw.budget && typeof raw.budget === "object" ? raw.budget : {};
    let breakdown = (Array.isArray(budgetRaw.breakdown) ? budgetRaw.breakdown : [])
      .map((line) => ({
        label: asString(line && line.label, "Other"),
        amount: Math.max(0, toNumber(line && line.amount, 0)),
      }))
      .filter((line) => line.amount > 0 || line.label);

    if (!breakdown.length) {
      const activityTotal =
        days.reduce((sum, day) => sum + day.items.reduce((s, item) => s + item.cost, 0), 0) *
        params.travellers;
      const dailyRate = { Shoestring: 1200, Moderate: 3000, Luxury: 7500 }[params.budgetTier] || 3000;
      const base = params.days * params.travellers * dailyRate;
      breakdown = [
        { label: "Stay", amount: Math.round((base * 0.55) / 10) * 10 },
        { label: "Food & drink", amount: Math.round((base * 0.25) / 10) * 10 },
        { label: "Local transport", amount: Math.round((base * 0.2) / 10) * 10 },
        { label: "Activities & entries", amount: Math.round(activityTotal / 10) * 10 },
      ];
    }

    // Derive the totals from the breakdown so the headline number always equals
    // the visible bars, even if the model returns inconsistent arithmetic.
    const breakdownTotal = breakdown.reduce((sum, line) => sum + line.amount, 0);
    const total = breakdownTotal;
    const perPerson = Math.round(total / Math.max(1, params.travellers));
    const activityPerPerson = days.reduce(
      (sum, day) => sum + day.items.reduce((s, item) => s + item.cost, 0),
      0
    );

    return {
      id: "ai-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7),
      source: "ai",
      engine: engineLabel,
      title: asString(raw.title, params.days + " days in " + params.destination),
      summary: asString(raw.summary, "A Gemini-generated plan for " + params.destination + "."),
      destination: asString(raw.destination, params.destination),
      createdAt: new Date().toISOString(),
      meta: {
        days: params.days,
        travellers: params.travellers,
        budgetTier: params.budgetTier,
        pace: params.pace,
        interests: params.interests.slice(),
        bestSeason: null,
        type: "city",
        origin: params.origin,
        destinationInput: params.destination,
        budgetAmount: params.budgetAmount,
      },
      days,
      budget: {
        currency: "INR",
        total,
        perPerson,
        dailyAverage: Math.round(total / Math.max(1, params.days)),
        breakdown,
        activitiesPerPerson: activityPerPerson,
        travelToDestinationExcluded: true,
      },
      tips: (Array.isArray(raw.tips) ? raw.tips : [])
        .map((tip) => asString(tip, ""))
        .filter(Boolean)
        .slice(0, 8),
      packing: (Array.isArray(raw.packing) ? raw.packing : [])
        .map((item) => asString(item, ""))
        .filter(Boolean)
        .slice(0, 16),
    };
  }

  function modelQueue(preferred) {
    const queue = [];
    if (/^[a-z0-9.\-]+$/i.test(String(preferred || ""))) queue.push(preferred);
    for (const model of DEFAULT_MODELS) {
      if (!queue.includes(model)) queue.push(model);
    }
    return queue.slice(0, 3);
  }

  async function plan(params, options) {
    const settings = options || {};
    const apiKey = String(settings.apiKey || "").trim();
    let proxyError = null;

    if (settings.proxyAvailable) {
      try {
        const { raw, model } = await callProxy(params);
        return normalizeTrip(raw, params, "Gemini via hosted proxy (" + model + ")");
      } catch (error) {
        proxyError = error;
        if (!isUsableKey(apiKey) || error.code === "quota" || error.code === "invalid_key") {
          throw error;
        }
      }
    }

    if (!isUsableKey(apiKey)) {
      if (proxyError) throw proxyError;
      throw AIError("no_key", "No AI key configured.");
    }

    let lastError = null;
    for (const model of modelQueue(settings.model)) {
      try {
        const { raw, model: usedModel } = await callDirect(apiKey, model, params);
        return normalizeTrip(raw, params, "Gemini " + usedModel);
      } catch (error) {
        lastError = error;
        if (["invalid_key", "invalid_request", "quota", "bad_json", "bad_shape", "empty"].includes(error.code)) {
          break;
        }
      }
    }
    throw lastError || AIError("unknown", "Gemini could not generate a plan right now.");
  }

  async function testKey(apiKey, preferredModel) {
    if (!isUsableKey(apiKey)) {
      return { ok: false, message: "That key looks too short. Paste the full key from AI Studio." };
    }
    const queue = modelQueue(preferredModel).slice(0, 2);
    let lastMessage = "The key was rejected.";
    for (const model of queue) {
      const started = Date.now();
      try {
        const url =
          "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(model) +
          ":generateContent";
        const body = {
          contents: [{ role: "user", parts: [{ text: 'Return JSON: {"ok":true}' }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: { ok: { type: "BOOLEAN" } },
              required: ["ok"],
            },
          },
        };
        const { response, data } = await fetchJson(
          url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify(body),
          },
          25000
        );
        if (!response.ok) {
          const mapped = mapHttpError(response.status, data);
          lastMessage = mapped.message;
          if (mapped.code === "invalid_key") break;
          continue;
        }
        const parsed = parseTripText(extractText(data));
        if (parsed && parsed.ok === true) {
          return { ok: true, model, ms: Date.now() - started };
        }
        lastMessage = "Gemini replied, but not as expected.";
      } catch (error) {
        lastMessage = error.message || lastMessage;
      }
    }
    return { ok: false, message: lastMessage };
  }

  function messageFor(error) {
    if (!error) return "Something went wrong. Showing the offline plan instead.";
    if (error.code === "no_key" || error.code === "no_proxy_key") {
      return "AI is not configured, so this plan uses the offline guide.";
    }
    if (error.code === "invalid_key") {
      return "The Gemini key was rejected. Check it in Settings - showing the offline plan instead.";
    }
    if (error.code === "quota") {
      return "The free Gemini quota is used up for now - showing the offline plan instead.";
    }
    if (error.code === "busy") {
      return "Gemini is busy right now - showing the offline plan instead.";
    }
    if (error.code === "timeout") {
      return "Gemini took too long - showing the offline plan instead.";
    }
    if (error.code === "network") {
      return "Could not reach Gemini - showing the offline plan instead.";
    }
    return "AI could not finish this plan - showing the offline plan instead.";
  }

  const api = {
    plan,
    testKey,
    probeProxy,
    normalizeTrip,
    messageFor,
    isUsableKey,
    DEFAULT_MODELS,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.WayfareAI = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
