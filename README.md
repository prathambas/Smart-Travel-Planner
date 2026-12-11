# Wayfare

**A smart travel planner that works offline, costs nothing to run, and gets better with a free AI key.**

Wayfare turns a destination, trip length, budget level and interests into a day-by-day itinerary with realistic costs, local tips and a packing list. It runs entirely in the browser - no account, no build step, no database. The offline engine covers 14 destinations out of the box and falls back to a smart starter template anywhere else. Add a free Google Gemini key (optional) for real, place-specific plans in any city.

[![Wayfare itinerary screenshot](assets/screenshot.jpg)](assets/screenshot.jpg)

## Features

- **Day-by-day itinerary** - each day is grouped around one area, so you are not zig-zagging across the city. Pace (Relaxed / Balanced / Packed) controls how many stops you get.
- **Budget estimator** - stay, food, local transport and activity costs in INR, with a per-person and per-day breakdown. Set an optional total budget and see whether the plan fits.
- **Save, export and share** - save up to 20 trips in the browser, export/import JSON, copy or download Markdown, print to PDF, or generate a compressed share link that contains the whole itinerary.
- **Works offline** - the planner, curated data and all UI are local files. Only the optional AI call needs the network.
- **Optional free AI** - bring your own free Gemini key, or deploy the included serverless proxy with a key in Vercel environment variables so visitors do not need one.
- **Graceful fallback** - if Gemini is busy, rate-limited, slow or misconfigured, Wayfare silently falls back to the offline guide and tells you why.
- **Small niceties** - dark/light theme, mobile-first responsive layout, keyboard support, print styles, and no tracking or analytics.

## Quick start

No install and no API key are required.

```bash
git clone https://github.com/<your-username>/wayfare.git   # or download this folder
cd wayfare
npm run dev
```

Open <http://127.0.0.1:4173>.

`npm run dev` uses a tiny zero-dependency static server (`scripts/serve.cjs`). Any static server works:

```bash
python -m http.server 4173
```

You can also open `index.html` directly. The offline planner and saving work from `file://`; a local server is recommended because browsers may block direct AI requests from a `file://` origin.

## Optional: enable free AI

The offline guide is the default. AI is an upgrade, never a requirement.

### Option A - your own free key (works locally and on any host)

1. Open <https://aistudio.google.com/apikey> and create a free API key (no card needed).
2. In Wayfare, click the settings gear (or the **Offline guide** pill in the header).
3. Paste the key, pick a model (default `gemini-3.8-flash`), and click **Test connection**.
4. Click **Save settings**, then plan a trip.

The key is stored only in this browser's `localStorage` and is sent directly to Google. It is never written to this repository.

### Option B - hosted proxy on Vercel (visitors need no key)

The repo includes `api/plan.js`, a small serverless function that keeps the key server-side:

1. Deploy the project to Vercel (below).
2. In **Project Settings → Environment Variables**, add `GEMINI_API_KEY` with your key.
3. Redeploy. The app detects the proxy automatically and shows **AI ready**.

The proxy accepts only the planner parameters, times out after 18 seconds per model, and tries up to three models before giving up. It never returns the key to the browser.

### AI notes

- Gemini's free tier is genuinely free but can return `503 high demand` or take 10-30 seconds. Wayfare handles this by trying another model and then falling back to the offline plan.
- The prompt and response schema live in `js/prompt.js`; the client lives in `js/ai.js`.
- AI output can be confidently wrong. Costs, opening hours and safety advice are estimates - verify before booking.

## Publish to GitHub

Create an empty repository on GitHub, then from this folder:

```bash
git init
git add .
git commit -m "Initial commit: Wayfare travel planner"
git branch -M main
git remote add origin https://github.com/<your-username>/wayfare.git
git push -u origin main
```

`.env` is already git-ignored. Double-check with `git status` that it is not staged before your first push.

## Deploy to Vercel

### Dashboard (recommended)

1. Push this folder to a GitHub repository.
2. Go to <https://vercel.com/new> and import the repository.
3. Framework preset: **Other**. Build command: none. Output directory: leave empty.
4. Optional: add `GEMINI_API_KEY` under environment variables.
5. Click **Deploy**.

The static site and `api/plan.js` deploy together. No environment variables are needed for the offline experience.

### CLI

```bash
npx vercel          # preview deployment
npx vercel --prod   # production deployment
```

To test the serverless proxy locally, use `npx vercel dev` instead of `npm run dev` and set `GEMINI_API_KEY` in `.env`. The plain local server serves a stub for `/api/plan` so the console stays clean.

## Security and privacy

- **Never commit your key.** `.env` is git-ignored; `.env.example` documents the variable name only.
- Browser keys live in `localStorage` and go only to `generativelanguage.googleapis.com`.
- Proxy keys live in Vercel environment variables and never reach the client. **If you enable hosted AI on a public deployment, anyone can spend your Gemini quota through `/api/plan`.** Add rate limiting, auth, or a usage cap if that matters to you; otherwise use the bring-your-own-key option.
- Saved trips live in `localStorage`. Nothing is uploaded to a Wayfare server.
- Share links encode the full itinerary in the URL **fragment** (`#trip=...`). Fragments are not sent to the host, but anyone with the link can read the trip. Treat them like a screenshot of your plans.
- There is no analytics, tracking pixel or third-party script other than the optional Google Fonts stylesheet.

## How the offline engine works

1. **Destination lookup** - normalizes case and region names (`Goa, India`, `JAIPUR`, `goa` all match). Curated destinations: Goa, Jaipur, Udaipur, Manali, Rishikesh, Munnar, Mumbai, Bali, Bangkok, Dubai, Singapore, Kyoto, Paris, Rome.
2. **Scoring** - activities earn points for matching interests, fitting the time of day, and suiting the trip type. Variety penalties stop a trip from becoming five museums in a row.
3. **Day assembly** - activities are clustered by area, then spread across days with period-aware slots (morning / afternoon / evening). Relaxed, Balanced and Packed produce 3, 4 and 5 stops per day.
4. **Budget** - stay 55%, food 25% and local transport 20% of a per-person daily rate, multiplied by days and travellers, plus activity entry costs. Travel to the destination is deliberately excluded.
5. **Generic fallback** - unknown destinations get a sensible starter structure using the same pacing and budget logic, with a clear note that it is a template.

The engine is deterministic: the same inputs produce the same itinerary. The full destination dataset is in `js/data.js`, so adding a city is just a data edit.

## Project structure

```text
wayfare/
├── index.html            # single page
├── css/style.css         # design system, dark mode, print styles
├── js/
│   ├── data.js           # curated destinations and activities
│   ├── planner.js        # offline itinerary + budget engine
│   ├── prompt.js         # shared Gemini prompt and JSON schema
│   ├── ai.js             # Gemini client, fallbacks, normalization
│   └── app.js            # UI, storage, share/export, settings
├── api/plan.js           # optional Vercel serverless proxy
├── scripts/serve.cjs     # zero-dependency local server
├── tests/                # Node test suite
├── assets/               # favicon and screenshots
├── .env.example          # documents GEMINI_API_KEY
├── vercel.json           # headers and function duration
└── package.json          # scripts only, no runtime dependencies
```

## Tests

```bash
npm test
```

The suite checks destination lookup, itinerary shape, pacing, duplicate avoidance, budget arithmetic across tiers, generic fallback, determinism, AI normalization, the direct/proxy request paths and busy-error handling. No network or API key is used.

## Customizing

- **Add a destination** - append an object to `DESTINATIONS` in `js/data.js` with activities, areas, costs and tags.
- **Change budget assumptions** - edit `DAILY_RATE` / the breakdown ratios in `js/planner.js`.
- **Change AI models** - update `DEFAULT_MODELS` in `js/ai.js` and `MODELS` in `api/plan.js`.
- **Change the prompt** - edit `js/prompt.js`; the schema is shared by direct and proxy calls.

## Known limits

- Curated data is a starting point, not a live travel guide. Prices and opening hours drift.
- The planner supports 1-14 days and 1-12 travellers.
- Share links are compressed, but very long trips still produce long URLs (roughly 1-3 KB).
- Free-tier Gemini availability is outside this app's control; offline fallback is always there.

## License

MIT - see [LICENSE](LICENSE). Do what you like, attribution appreciated.
