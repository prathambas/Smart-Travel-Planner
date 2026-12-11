/*
 * Plain-Node test suite for the offline engine and AI normalizer.
 * Run with: npm test
 */
const assert = require("node:assert/strict");
const planner = require("../js/planner.js");
const ai = require("../js/ai.js");

let passed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("PASS  " + name);
  } catch (error) {
    console.error("FAIL  " + name);
    console.error("      " + (error && error.message ? error.message : error));
    process.exitCode = 1;
  }
}

const base = {
  destination: "Goa",
  days: 4,
  travellers: 2,
  budgetTier: "Moderate",
  pace: "Balanced",
  interests: ["Food", "Culture"],
};

test("curated destination is found with case/region tolerance", () => {
  assert.equal(planner.findDestination("goa").id, "goa");
  assert.equal(planner.findDestination("Goa, India").id, "goa");
  assert.equal(planner.findDestination("JAIPUR").id, "jaipur");
  assert.equal(planner.findDestination("Shillong"), null);
});

test("4-day Goa trip has the right shape", () => {
  const trip = planner.buildTrip(base);
  assert.equal(trip.source, "offline");
  assert.equal(trip.days.length, 4);
  assert.ok(trip.days.every((day) => day.items.length === 4));
  assert.ok(trip.days.every((day) => day.items.every((item) => /^\d{2}:\d{2}$/.test(item.time))));
  assert.ok(trip.budget.total > 0);
  assert.ok(trip.budget.perPerson <= trip.budget.total);
  assert.equal(trip.budget.breakdown.length, 4);
  assert.ok(trip.tips.length >= 4);
  assert.ok(trip.packing.length >= 8);
});

test("budget breakdown always equals the headline total", () => {
  for (const budgetTier of ["Shoestring", "Moderate", "Luxury"]) {
    for (const days of [1, 4, 14]) {
      const trip = planner.buildTrip({ ...base, days, budgetTier });
      const sum = trip.budget.breakdown.reduce((total, line) => total + line.amount, 0);
      assert.equal(sum, trip.budget.total, budgetTier + " / " + days + " days");
      assert.equal(trip.budget.perPerson, Math.round(trip.budget.total / 2));
    }
  }
});

test("no duplicate activities in a trip", () => {
  const trip = planner.buildTrip({ ...base, days: 14, pace: "Packed" });
  const names = trip.days
    .flatMap((day) => day.items)
    .filter((item) => item.category === "Activity")
    .map((item) => item.activity);
  assert.equal(new Set(names).size, names.length);
});

test("pace changes the number of daily stops", () => {
  const counts = {};
  for (const pace of ["Relaxed", "Balanced", "Packed"]) {
    const trip = planner.buildTrip({ ...base, pace });
    counts[pace] = trip.days[0].items.length;
  }
  assert.ok(counts.Relaxed < counts.Balanced, JSON.stringify(counts));
  assert.ok(counts.Balanced < counts.Packed, JSON.stringify(counts));
});

test("14-day Manali trip does not run out of content", () => {
  const trip = planner.buildTrip({
    ...base,
    destination: "Manali",
    days: 14,
    travellers: 3,
    pace: "Packed",
    budgetTier: "Shoestring",
  });
  assert.equal(trip.days.length, 14);
  assert.ok(trip.days.every((day) => day.items.length === 5));
});

test("unknown destinations get a usable generic template", () => {
  const trip = planner.buildTrip({
    destination: "Shillong",
    days: 3,
    travellers: 2,
    budgetTier: "Shoestring",
    pace: "Relaxed",
    interests: ["Nature", "Food"],
  });
  assert.equal(trip.source, "generic");
  assert.equal(trip.days.length, 3);
  assert.ok(trip.days.every((day) => day.items.length === 3));
  assert.match(trip.summary, /free Gemini key/i);
});

test("identical input produces an identical itinerary", () => {
  const first = planner.buildTrip(base);
  const second = planner.buildTrip(base);
  assert.deepEqual(first.days, second.days);
});

test("budget tier ordering holds", () => {
  const cheap = planner.buildTrip({ ...base, days: 5, budgetTier: "Shoestring" });
  const moderate = planner.buildTrip({ ...base, days: 5, budgetTier: "Moderate" });
  const luxury = planner.buildTrip({ ...base, days: 5, budgetTier: "Luxury" });
  assert.ok(cheap.budget.total < moderate.budget.total);
  assert.ok(moderate.budget.total < luxury.budget.total);
});

test("AI normalizer derives totals from its breakdown", () => {
  const params = {
    destination: "Lisbon",
    days: 2,
    travellers: 3,
    budgetTier: "Moderate",
    pace: "Balanced",
    interests: ["Food"],
    origin: "Delhi",
    budgetAmount: 50000,
  };
  const raw = {
    title: "2 days in Lisbon",
    summary: "Pastel streets and seafood.",
    destination: "Lisbon, Portugal",
    days: [
      {
        day: 1,
        theme: "Alfama",
        items: [{ time: "10:00", activity: "Tram 28", note: "Go early.", cost: 300 }],
      },
      {
        day: 2,
        theme: "Belem",
        items: [{ time: "09:30", activity: "Jerónimos Monastery", cost: 800 }],
      },
    ],
    budget: {
      // Deliberately inconsistent on purpose: the normalizer must trust the lines.
      total: 999999,
      breakdown: [
        { label: "Stay", amount: 12000 },
        { label: "Food & drink", amount: 4000 },
        { label: "Activities & entries", amount: 3300 },
      ],
    },
    tips: ["Buy a Viva Viagem card."],
    packing: ["Comfortable shoes"],
  };
  const trip = ai.normalizeTrip(raw, params, "Gemini test");
  assert.equal(trip.source, "ai");
  assert.equal(trip.budget.total, 19300);
  assert.equal(trip.budget.perPerson, Math.round(19300 / 3));
  assert.equal(trip.meta.budgetAmount, 50000);
  assert.equal(trip.meta.destinationInput, "Lisbon");
  assert.equal(trip.days.length, 2);
});

test("invalid AI output is rejected", () => {
  assert.throws(() => ai.normalizeTrip({ days: [] }, base, "test"));
  assert.throws(() => ai.normalizeTrip(null, base, "test"));
});

async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log("PASS  " + name);
  } catch (error) {
    console.error("FAIL  " + name);
    console.error("      " + (error && error.message ? error.message : error));
    process.exitCode = 1;
  }
}

function fakeGeminiResponse(raw) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(raw) }] } }],
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

const aiRaw = {
  title: "2 days in Lisbon",
  days: [
    {
      day: 1,
      theme: "Alfama",
      items: [{ time: "10:00", activity: "Tram 28", cost: 300 }],
    },
  ],
  budget: { breakdown: [{ label: "Stay", amount: 9000 }] },
  tips: ["Walk uphill slowly."],
  packing: ["Shoes"],
};

(async () => {
  await testAsync("direct AI call sends the key and normalizes the reply", async () => {
    const realFetch = global.fetch;
    let seen = null;
    global.fetch = async (url, options) => {
      seen = { url: String(url), options };
      return fakeGeminiResponse(aiRaw);
    };
    try {
      const trip = await ai.plan(
        { ...base, destination: "Lisbon", days: 2 },
        { apiKey: "A".repeat(30), model: "gemini-test-model" }
      );
      assert.ok(seen.url.includes("/models/gemini-test-model:generateContent"));
      assert.equal(seen.options.headers["x-goog-api-key"], "A".repeat(30));
      assert.equal(trip.source, "ai");
      assert.equal(trip.budget.total, 9000);
      assert.match(trip.engine, /gemini-test-model/);
    } finally {
      global.fetch = realFetch;
    }
  });

  await testAsync("hosted proxy is used without a personal key", async () => {
    const realFetch = global.fetch;
    global.fetch = async () =>
      new Response(JSON.stringify({ trip: aiRaw, model: "hosted-model" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    try {
      const trip = await ai.plan(
        { ...base, destination: "Lisbon", days: 2 },
        { proxyAvailable: true }
      );
      assert.equal(trip.source, "ai");
      assert.match(trip.engine, /hosted proxy/);
      assert.equal(trip.budget.breakdown.length, 1);
    } finally {
      global.fetch = realFetch;
    }
  });

  await testAsync("busy Gemini maps to a friendly offline fallback", async () => {
    const realFetch = global.fetch;
    global.fetch = async () =>
      new Response(JSON.stringify({ error: { message: "high demand" } }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    try {
      await assert.rejects(
        ai.plan({ ...base, destination: "Lisbon", days: 2 }, { apiKey: "A".repeat(30) }),
        (error) => error.code === "busy"
      );
      assert.match(ai.messageFor({ code: "busy" }), /busy/i);
    } finally {
      global.fetch = realFetch;
    }
  });

  await testAsync("proxy reports unavailable when no server key is set", async () => {
    const handler = require("../api/plan.js");
    const previous = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const get = await callHandler(handler, { method: "GET" });
      assert.equal(get.status, 200);
      assert.equal(get.body.available, false);

      const post = await callHandler(handler, {
        method: "POST",
        body: { params: { destination: "Goa", days: 4 } },
      });
      assert.equal(post.status, 503);
      assert.equal(post.body.error, "no_server_key");
    } finally {
      if (previous === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previous;
    }
  });

  await testAsync("proxy sanitizes params and returns a generated trip", async () => {
    const handler = require("../api/plan.js");
    const realFetch = global.fetch;
    const previous = process.env.GEMINI_API_KEY;
    const previousModel = process.env.GEMINI_MODEL;
    process.env.GEMINI_API_KEY = "test-server-key";
    delete process.env.GEMINI_MODEL;
    let sent = null;
    global.fetch = async (url, options) => {
      sent = { url: String(url), body: JSON.parse(options.body) };
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ title: "Goa", days: [{ day: 1, items: [] }] }) }],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };
    try {
      const result = await callHandler(handler, {
        method: "POST",
        body: {
          params: {
            destination: "Goa",
            days: 99,
            travellers: 0,
            budgetTier: "Bogus",
            pace: "Bogus",
            interests: ["Food", "NotARealInterest"],
          },
        },
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.trip.title, "Goa");
      assert.match(sent.url, /gemini-3\.8-flash:generateContent/);
      const promptText = sent.body.contents[0].parts[0].text;
      assert.match(promptText, /Goa/);
      // Sanitized values: days capped at 14, travellers floored at 1,
      // invalid tier/pace defaulted, unknown interests dropped.
      assert.match(promptText, /Plan a 14-day trip to Goa for 1 traveller/);
      assert.match(promptText, /Budget level: Moderate\. Pace: Balanced\. Interests: Food\./);
      assert.doesNotMatch(promptText, /NotARealInterest/);
    } finally {
      global.fetch = realFetch;
      if (previous === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previous;
      if (previousModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = previousModel;
    }
  });

  console.log("\n" + passed + " test group(s) passed.");
})();

function callHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(key, value) {
        this.headers[key.toLowerCase()] = value;
      },
      end(body) {
        let parsed = null;
        try {
          parsed = body ? JSON.parse(body) : null;
        } catch {
          parsed = body;
        }
        resolve({ status: this.statusCode, headers: this.headers, body: parsed });
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}
