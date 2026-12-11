/*
 * Optional Vercel serverless proxy for Gemini.
 * Set GEMINI_API_KEY in Vercel project settings (never commit it).
 * GET  /api/plan  -> { available, model }
 * POST /api/plan  -> { trip, model }
 */
const Prompt = require("../js/prompt.js");

const INTERESTS = ["Food", "Culture", "Nature", "Nightlife", "Shopping", "History", "Adventure", "Art"];
const BUDGET_TIERS = ["Shoestring", "Moderate", "Luxury"];
const PACES = ["Relaxed", "Balanced", "Packed"];
const MODELS = ["gemini-3.8-flash", "gemini-flash-latest", "gemini-3.5-flash-lite"];
const ATTEMPT_MS = 18000;
const MAX_BODY = 12 * 1024;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sanitizeParams(input) {
  const p = input && input.params ? input.params : input || {};
  return {
    destination: cleanText(p.destination, 80),
    origin: cleanText(p.origin, 60),
    days: clamp(Math.round(Number(p.days) || 3), 1, 14),
    travellers: clamp(Math.round(Number(p.travellers) || 1), 1, 12),
    budgetTier: BUDGET_TIERS.includes(p.budgetTier) ? p.budgetTier : "Moderate",
    budgetAmount: clamp(Number(p.budgetAmount) || 0, 0, 5000000),
    pace: PACES.includes(p.pace) ? p.pace : "Balanced",
    interests: Array.isArray(p.interests)
      ? p.interests.filter((item) => INTERESTS.includes(item)).slice(0, 8)
      : [],
  };
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (req.body) {
    if (typeof req.body === "object") return req.body;
    if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const error = new Error("Body too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function extractTrip(data) {
  const candidate = data && data.candidates && data.candidates[0];
  if (!candidate) throw new Error("Empty model response");
  const parts = (candidate.content && candidate.content.parts) || [];
  const text = parts
    .filter((part) => part && part.text && !part.thought)
    .map((part) => part.text)
    .join("");
  if (!text) throw new Error("Empty model text");
  const cleaned = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const trip = JSON.parse(cleaned);
  if (!trip || !Array.isArray(trip.days) || !trip.days.length) {
    throw new Error("Invalid trip shape");
  }
  return trip;
}

async function generate(key, model, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_MS);
  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent",
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: Prompt.buildPrompt(params) }] }],
          systemInstruction: {
            parts: [
              {
                text: "You are a precise travel planner. You output only valid JSON that follows the schema.",
              },
            ],
          },
          generationConfig: {
            temperature: 0.65,
            responseMimeType: "application/json",
            responseSchema: Prompt.schema,
          },
        }),
      }
    );

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(
        (data && data.error && data.error.message) || "Gemini error " + response.status
      );
      error.status = response.status;
      throw error;
    }
    return extractTrip(data);
  } catch (error) {
    if (error.name === "AbortError") {
      const timeout = new Error("Gemini timed out");
      timeout.status = 504;
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  const key = String(process.env.GEMINI_API_KEY || "").trim();

  if (req.method === "GET") {
    return send(res, 200, {
      available: Boolean(key),
      model: process.env.GEMINI_MODEL || MODELS[0],
    });
  }

  if (req.method !== "POST") {
    return send(res, 405, { error: "method_not_allowed" });
  }

  if (!key) {
    return send(res, 503, {
      error: "no_server_key",
      message: "Set GEMINI_API_KEY in your Vercel project to enable hosted AI.",
    });
  }

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    return send(res, error.status === 413 ? 413 : 400, {
      error: error.status === 413 ? "body_too_large" : "bad_json",
    });
  }

  const params = sanitizeParams(body);
  if (!params.destination) {
    return send(res, 400, { error: "missing_destination" });
  }

  const preferred = cleanText(process.env.GEMINI_MODEL, 60);
  const models = preferred && /^[a-z0-9.\-]+$/i.test(preferred)
    ? [preferred, ...MODELS.filter((m) => m !== preferred)]
    : MODELS;

  let lastError = null;
  for (const model of models) {
    try {
      const trip = await generate(key, model, params);
      return send(res, 200, { trip, model });
    } catch (error) {
      lastError = error;
      const status = Number(error.status) || 0;
      if (status === 400 || status === 401 || status === 403 || status === 429) break;
      if (status === 404 || status === 500 || status === 503 || status === 504) continue;
      break;
    }
  }

  const status = Number(lastError && lastError.status) || 0;
  if (status === 401 || status === 403) {
    return send(res, 502, { error: "invalid_key", message: "The hosted Gemini key was rejected." });
  }
  if (status === 429) {
    return send(res, 429, { error: "quota", message: "The free Gemini quota is used up for now." });
  }
  return send(res, 503, {
    error: "ai_unavailable",
    message: "Gemini is busy or unavailable. The app will use the offline guide.",
  });
};
