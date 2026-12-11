/*
 * Wayfare offline planning engine.
 * Scores hand-curated activities against interests, budget and pace,
 * clusters each day around one area, then estimates the trip budget.
 * Works in the browser (window.WayfarePlanner) and in Node (module.exports).
 */
(function (root) {
  const DATA =
    typeof module !== "undefined" && module.exports
      ? require("./data.js")
      : root.WAYFARE_DATA;

  const INTERESTS = ["Food", "Culture", "Nature", "Nightlife", "Shopping", "History", "Adventure", "Art"];
  const BUDGET_TIERS = ["Shoestring", "Moderate", "Luxury"];
  const PACES = ["Relaxed", "Balanced", "Packed"];

  const TIER_KEY = { Shoestring: "shoestring", Moderate: "moderate", Luxury: "luxury" };
  const TIER_CAP = { Shoestring: 1200, Moderate: 3000, Luxury: Infinity };

  const PACE_SLOTS = {
    Relaxed: ["10:00", "14:00", "18:00"],
    Balanced: ["09:30", "12:30", "16:00", "19:30"],
    Packed: ["08:30", "11:00", "13:30", "16:30", "20:00"],
  };

  const FILLERS = {
    beach: [
      { name: "Beach time & a swim", tags: ["Nature"], when: "morning", note: "Pick a quieter stretch and leave valuables at your stay." },
      { name: "Cafe hopping", tags: ["Food", "Culture"], when: "afternoon", note: "Try a local bakery and a fresh juice." },
      { name: "Sunset at the shore", tags: ["Nature"], when: "evening", note: "Arrive early and stay for the colours." },
      { name: "Free time to relax", tags: [], when: "any", note: "Nap, read or revisit a favourite spot." },
      { name: "Souvenir browsing", tags: ["Shopping"], when: "afternoon", note: "Compare prices at two or three stalls first." },
    ],
    mountain: [
      { name: "Slow morning with valley views", tags: ["Nature"], when: "morning", note: "Coffee on a rooftop; let the mist lift." },
      { name: "Village walk", tags: ["Culture", "Nature"], when: "any", note: "Stay on marked paths and greet locals." },
      { name: "Riverside break", tags: ["Nature"], when: "afternoon", note: "Find a quiet stretch of river and unwind." },
      { name: "Cafe and journal stop", tags: ["Food", "Culture"], when: "any", note: "Warm up with local tea and momos." },
      { name: "Sunset viewpoint", tags: ["Nature"], when: "evening", note: "Check the walk back before dark." },
    ],
    heritage: [
      { name: "Old-town lanes walk", tags: ["History", "Culture"], when: "any", note: "Look up at the havelis and carved balconies." },
      { name: "Craft shopping", tags: ["Shopping", "Art"], when: "afternoon", note: "Buy directly from artisan workshops where possible." },
      { name: "Rooftop sunset", tags: ["Nature", "Culture"], when: "evening", note: "Find a rooftop cafe with a monument view." },
      { name: "Local sweet shop stop", tags: ["Food"], when: "any", note: "Ask for the freshest batch of the day." },
      { name: "Free time by the water", tags: ["Nature"], when: "any", note: "Sit by a lake or ghat and watch the evening light." },
    ],
    city: [
      { name: "Neighbourhood walk", tags: ["Culture"], when: "any", note: "Pick an area you have not seen yet and wander." },
      { name: "Market browse", tags: ["Shopping", "Food"], when: "afternoon", note: "Graze at a few stalls rather than one big meal." },
      { name: "Park or waterfront break", tags: ["Nature"], when: "any", note: "A good reset between sights." },
      { name: "Local cafe stop", tags: ["Food", "Culture"], when: "afternoon", note: "People-watch and plan the next day." },
      { name: "Evening promenade", tags: ["Nature", "Nightlife"], when: "evening", note: "Cities are at their best after sunset." },
    ],
    nature: [
      { name: "Slow nature morning", tags: ["Nature"], when: "morning", note: "Walk a trail or sit by the water before the crowds." },
      { name: "Village or farm visit", tags: ["Culture", "Food"], when: "any", note: "Ask before photographing people or homes." },
      { name: "Picnic lunch", tags: ["Food", "Nature"], when: "afternoon", note: "Pack out everything you carry in." },
      { name: "Viewpoint at golden hour", tags: ["Nature"], when: "evening", note: "Carry a torch for the return walk." },
      { name: "Free time to rest", tags: [], when: "any", note: "Long trips need a quiet afternoon." },
    ],
    culture: [
      { name: "Temple or shrine visit", tags: ["Culture", "History"], when: "morning", note: "Dress modestly and follow local customs." },
      { name: "Craft or art stop", tags: ["Art", "Shopping"], when: "afternoon", note: "Small workshops often welcome visitors." },
      { name: "Tea or coffee break", tags: ["Food", "Culture"], when: "any", note: "Try the local speciality, not the chain." },
      { name: "Old-quarter stroll", tags: ["Culture", "History"], when: "any", note: "Go slowly and notice the details." },
      { name: "Evening lantern walk", tags: ["Culture", "Nightlife"], when: "evening", note: "The same streets feel different after dark." },
    ],
  };

  const TYPE_PACKING = {
    beach: ["Swimwear", "Flip-flops", "Reef-safe sunscreen", "Sun hat", "Light cotton clothes", "Mosquito repellent", "Dry bag"],
    mountain: ["Fleece or light down jacket", "Thermals", "Trekking shoes", "Rain jacket", "Lip balm", "Woollen socks", "Beanie"],
    heritage: ["Comfortable walking shoes", "Sun hat", "Modest clothes for temples", "Camera", "Refillable bottle"],
    city: ["Comfortable shoes", "Daypack", "Transit card", "Smart-casual outfit", "Compact umbrella"],
    nature: ["Insect repellent", "Sturdy shoes", "Reusable bottle", "Raincoat", "Binoculars", "First-aid basics"],
    culture: ["Comfortable walking shoes", "Modest layers", "Camera", "Small daypack", "Notebook"],
  };

  const INTEREST_PACKING = {
    Adventure: ["Quick-dry clothes", "First-aid basics"],
    Nightlife: ["One smart outfit", "Photo ID"],
    Food: ["Hand sanitiser", "Stomach-settling tablets"],
    Shopping: ["Foldable tote bag"],
    Art: ["Sketchbook or camera"],
    History: ["Guidebook or offline notes"],
    Nature: ["Insect repellent", "Reusable bottle"],
    Culture: ["Modest scarf or shawl"],
  };

  const INTEREST_TIPS = {
    Food: "Book one cooking class or market food walk - it is usually the best-value souvenir.",
    Culture: "Check local festival dates; they can transform a trip or close sights.",
    Nature: "Start outdoor plans early; weather and crowds build by midday.",
    Nightlife: "Watch your drink and pre-book the ride back.",
    Shopping: "Compare at two shops before buying; fixed-price stores are easier.",
    History: "Hire a licensed guide at the main monument; context makes it come alive.",
    Adventure: "Use licensed operators and check what your insurance covers.",
    Art: "Look for late-opening galleries and free walking-art maps.",
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function hashSeed(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function round10(n) {
    return Math.round(n / 10) * 10;
  }

  function periodForTime(time) {
    const hour = parseInt(String(time).split(":")[0], 10);
    if (hour < 12) return "morning";
    if (hour < 17) return "afternoon";
    return "evening";
  }

  function normalizeParams(input) {
    const params = input || {};
    const days = clamp(Math.round(Number(params.days) || 3), 1, 14);
    const travellers = clamp(Math.round(Number(params.travellers) || 1), 1, 12);
    const budgetTier = BUDGET_TIERS.includes(params.budgetTier) ? params.budgetTier : "Moderate";
    const pace = PACES.includes(params.pace) ? params.pace : "Balanced";
    const interests = Array.isArray(params.interests)
      ? params.interests.filter((i) => INTERESTS.includes(i))
      : [];
    const budgetAmount = Math.max(0, Number(params.budgetAmount) || 0);
    return {
      destination: String(params.destination || "").trim(),
      origin: String(params.origin || "").trim(),
      days,
      travellers,
      budgetTier,
      budgetAmount,
      pace,
      interests,
    };
  }

  function findDestination(query) {
    const q = normalizeText(query);
    if (!q) return null;

    for (const dest of DATA.destinations) {
      const name = normalizeText(dest.name);
      if (name === q || dest.id === q) return dest;
      if (normalizeText(dest.name + " " + dest.country) === q) return dest;
      if (normalizeText(dest.country) === q) return dest;
    }

    if (q.length >= 3) {
      for (const dest of DATA.destinations) {
        const name = normalizeText(dest.name);
        if (name.includes(q) || q.includes(name)) return dest;
      }
    }
    return null;
  }

  function itemFor(time, activity) {
    return {
      time,
      activity: activity.name,
      note: activity.note || "",
      cost: Math.max(0, Number(activity.cost) || 0),
      category: "Activity",
      area: activity.area || "",
    };
  }

  function scoreActivity(activity, params, ctx, rng) {
    let score = 0;
    const hits = activity.tags.filter((t) => params.interests.includes(t)).length;

    if (params.interests.length) {
      score += hits * 3;
      if (hits === 0) score -= 1.4;
    } else {
      score += 0.5;
    }

    const cap = TIER_CAP[params.budgetTier];
    if (Number.isFinite(cap) && activity.cost > cap) {
      score -= Math.min(4, (activity.cost - cap) / Math.max(400, cap * 0.5));
    }

    if (ctx.dayArea && activity.area === ctx.dayArea) score += 1.6;
    if (ctx.dayArea && activity.area !== ctx.dayArea) score -= 0.5;

    for (const tag of activity.tags) {
      if (ctx.dayTags.has(tag)) score -= 0.7;
    }

    score += rng() * 1.1;
    return score;
  }

  function pickAnchor(candidates, params, ctx, rng) {
    let best = null;
    let bestScore = -Infinity;
    for (const activity of candidates) {
      const score = scoreActivity(activity, params, ctx, rng);
      if (score > bestScore) {
        bestScore = score;
        best = activity;
      }
    }
    return best;
  }

  function pickFiller(type, dayIndex, slotIndex, period) {
    const all = FILLERS[type] || FILLERS.city;
    const matching = all.filter((f) => f.when === period || f.when === "any");
    const list = matching.length ? matching : all;
    const filler = list[(dayIndex * 3 + slotIndex) % list.length];
    return {
      time: null,
      activity: filler.name,
      note: filler.note || "",
      cost: 0,
      category: "Free time",
      area: "",
      tags: filler.tags,
    };
  }

  function buildDays(dest, params, seed) {
    const rng = mulberry32(seed);
    const pool = (dest ? dest.activities : DATA.generic.activities).map((a) => ({ ...a }));
    const used = new Set();
    const days = [];
    const slots = PACE_SLOTS[params.pace];
    const type = dest ? dest.type || "city" : "city";

    for (let day = 1; day <= params.days; day++) {
      const chosen = new Array(slots.length).fill(null);
      const ctx = { dayArea: null, dayTags: new Set() };

      const available = pool.filter((a) => !used.has(a.name));
      const anchor = pickAnchor(available, params, ctx, rng);
      if (anchor) {
        const period = anchor.when === "any" ? null : anchor.when;
        let target = period ? slots.map(periodForTime).indexOf(period) : 0;
        if (target < 0) target = 0;
        chosen[target] = anchor;
        used.add(anchor.name);
        ctx.dayArea = anchor.area;
        anchor.tags.forEach((t) => ctx.dayTags.add(t));
      }

      slots.forEach((time, slotIndex) => {
        if (chosen[slotIndex]) return;
        const period = periodForTime(time);
        let best = null;
        let bestScore = -Infinity;

        // Only consider activities meant for this part of the day. Once a
        // destination runs out, the slot becomes free time instead of forcing
        // a night market into a lunch break.
        const candidates = pool.filter(
          (a) => !used.has(a.name) && (a.when === period || a.when === "any")
        );
        for (const activity of candidates) {
          const score = scoreActivity(activity, params, ctx, rng);
          if (score > bestScore) {
            bestScore = score;
            best = activity;
          }
        }

        if (best) {
          chosen[slotIndex] = best;
          used.add(best.name);
          if (!ctx.dayArea) ctx.dayArea = best.area;
          best.tags.forEach((t) => ctx.dayTags.add(t));
        } else {
          chosen[slotIndex] = pickFiller(type, day - 1, slotIndex, period);
        }
      });

      const items = chosen.map((entry, index) => {
        if (entry.category === "Free time") return { ...entry, time: slots[index] };
        return itemFor(slots[index], entry);
      });

      const areas = {};
      const tags = {};
      for (const entry of chosen) {
        if (entry.area) areas[entry.area] = (areas[entry.area] || 0) + 1;
        for (const tag of entry.tags || []) tags[tag] = (tags[tag] || 0) + 1;
      }
      const topArea = Object.entries(areas).sort((a, b) => b[1] - a[1])[0];
      const topTags = Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([t]) => t);
      let theme;
      if (topArea && topArea[1] >= 2) theme = "Explore " + topArea[0];
      else if (topTags.length >= 2) theme = topTags[0] + " & " + topTags[1];
      else if (topTags.length === 1) theme = topTags[0] + " day";
      else theme = "Day " + day;

      days.push({ day, theme, items });
    }
    return days;
  }

  function buildPacking(dest, params) {
    const type = dest ? dest.type || "city" : "city";
    const list = [
      "Photo ID / passport",
      "Phone + charger",
      "Power bank",
      "Personal medicines",
      "Toiletries + sunscreen",
      "Reusable water bottle",
      "Sunglasses & hat",
      "Cards + some cash",
      "Booking copies",
      ...(TYPE_PACKING[type] || []),
    ];
    for (const interest of params.interests.slice(0, 3)) {
      for (const item of INTEREST_PACKING[interest] || []) list.push(item);
    }
    if (params.days >= 5) list.push("Extra outfit for longer days", "Travel laundry bag");
    if (params.travellers > 1) list.push("Shared first-aid kit");

    const seen = new Set();
    const result = [];
    for (const item of list) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item);
    }
    return result.slice(0, 14);
  }

  function buildTips(dest, params) {
    const tips = [];
    if (dest && dest.bestSeason) tips.push(`Best time to visit: ${dest.bestSeason}.`);
    for (const tip of (dest ? dest.tips : DATA.generic.tips).slice(0, 2)) tips.push(tip);

    if (params.budgetTier === "Shoestring") {
      tips.push("Use local transport and eat where locals queue - it cuts daily costs sharply.");
    } else if (params.budgetTier === "Moderate") {
      tips.push("Mix one paid experience with free sights each day to stay on budget.");
    } else {
      tips.push("Book signature restaurants and private guides ahead; weekends fill fastest.");
    }

    if (params.pace === "Relaxed") tips.push("Three anchors a day is enough - leave gaps for wandering.");
    else if (params.pace === "Packed") tips.push("Pre-book timed tickets so you spend time inside, not in queues.");
    else tips.push("Group sights by neighbourhood to cut travel time.");

    for (const interest of params.interests) {
      if (INTEREST_TIPS[interest]) {
        tips.push(INTEREST_TIPS[interest]);
        break;
      }
    }
    tips.push("Keep digital and paper copies of bookings and IDs.");
    return tips.slice(0, 6);
  }

  function buildBudget(dest, params, days) {
    const daily = (dest ? dest.daily : DATA.generic.daily)[TIER_KEY[params.budgetTier]];
    const base = params.days * params.travellers * daily;
    const stay = round10(base * 0.55);
    const food = round10(base * 0.25);
    const transport = round10(base * 0.2);
    const activityPerPerson = days.reduce(
      (sum, day) => sum + day.items.reduce((s, item) => s + item.cost, 0),
      0
    );
    const activities = round10(activityPerPerson * params.travellers);
    const total = stay + food + transport + activities;

    return {
      currency: "INR",
      total,
      perPerson: round10(total / params.travellers),
      dailyAverage: round10(total / params.days),
      breakdown: [
        { label: "Stay", amount: stay },
        { label: "Food & drink", amount: food },
        { label: "Local transport", amount: transport },
        { label: "Activities & entries", amount: activities },
      ],
      activitiesPerPerson: activityPerPerson,
      travelToDestinationExcluded: true,
    };
  }

  function summaryFor(dest, params, isGeneric) {
    const interestText = params.interests.length
      ? params.interests.slice(0, 3).join(", ").toLowerCase()
      : "a bit of everything";
    if (isGeneric) {
      return `A ${params.days}-day starter plan for ${dest} built from smart activity templates, with a ${params.budgetTier.toLowerCase()} budget and a ${params.pace.toLowerCase()} pace. Add a free Gemini key for real, place-specific suggestions.`;
    }
    return `${dest.blurb} A ${params.pace.toLowerCase()}, ${params.budgetTier.toLowerCase()}-budget plan for ${params.travellers} traveller${params.travellers > 1 ? "s" : ""}, focused on ${interestText}.`;
  }

  function buildTrip(input) {
    const params = normalizeParams(input);
    if (!params.destination) throw new Error("Destination is required.");

    const found = findDestination(params.destination);
    const dest = found || null;
    const displayName = dest ? `${dest.name}, ${dest.country}` : params.destination;
    const seed = hashSeed(
      [
        normalizeText(params.destination),
        params.days,
        params.travellers,
        params.budgetTier,
        params.pace,
        params.interests.slice().sort().join("|"),
      ].join("::")
    );

    const days = buildDays(dest, params, seed);
    const budget = buildBudget(dest, params, days);
    const title = `${params.days} day${params.days > 1 ? "s" : ""} in ${dest ? dest.name : params.destination}`;

    return {
      id: "plan-" + seed.toString(36),
      source: dest ? "offline" : "generic",
      engine: "Wayfare offline guide",
      title,
      summary: summaryFor(dest, params, !dest),
      destination: displayName,
      createdAt: new Date().toISOString(),
      meta: {
        days: params.days,
        travellers: params.travellers,
        budgetTier: params.budgetTier,
        pace: params.pace,
        interests: params.interests,
        bestSeason: dest ? dest.bestSeason : null,
        type: dest ? dest.type || "city" : "city",
        origin: params.origin,
        destinationInput: params.destination,
        budgetAmount: params.budgetAmount,
      },
      days,
      budget,
      tips: buildTips(dest, params),
      packing: buildPacking(dest, params),
    };
  }

  const api = {
    buildTrip,
    findDestination,
    normalizeParams,
    INTERESTS,
    BUDGET_TIERS,
    PACES,
    PACE_SLOTS,
    FILLERS,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.WayfarePlanner = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
