/*
 * Shared prompt + JSON schema for the optional Gemini upgrade.
 * Loaded as a classic script in the browser (window.WayfarePrompt) and
 * required by the Vercel function (api/plan.js).
 */
(function (root) {
  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      summary: { type: "STRING" },
      destination: { type: "STRING" },
      days: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            day: { type: "INTEGER" },
            theme: { type: "STRING" },
            items: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  time: { type: "STRING" },
                  activity: { type: "STRING" },
                  note: { type: "STRING" },
                  cost: { type: "NUMBER" },
                  category: { type: "STRING" },
                },
                required: ["time", "activity", "note", "cost", "category"],
              },
            },
          },
          required: ["day", "theme", "items"],
        },
      },
      budget: {
        type: "OBJECT",
        properties: {
          currency: { type: "STRING" },
          total: { type: "NUMBER" },
          perPerson: { type: "NUMBER" },
          breakdown: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                label: { type: "STRING" },
                amount: { type: "NUMBER" },
              },
              required: ["label", "amount"],
            },
          },
        },
        required: ["currency", "total", "perPerson", "breakdown"],
      },
      tips: { type: "ARRAY", items: { type: "STRING" } },
      packing: { type: "ARRAY", items: { type: "STRING" } },
    },
    required: ["title", "summary", "destination", "days", "budget", "tips", "packing"],
  };

  const PACE_ITEMS = { Relaxed: "3", Balanced: "4", Packed: "5" };

  function buildPrompt(params) {
    const interests = params.interests && params.interests.length
      ? params.interests.join(", ")
      : "general sightseeing, food and culture";
    const budgetLine = params.budgetAmount
      ? `The traveller's total budget is about INR ${params.budgetAmount}; keep the estimate within it if realistic and say so if not.`
      : "No fixed total budget was given; suggest a sensible mid-range estimate.";

    return [
      "You are an expert travel planner for Indian travellers.",
      `Plan a ${params.days}-day trip to ${params.destination} for ${params.travellers} traveller${params.travellers > 1 ? "s" : ""}${params.origin ? ` from ${params.origin}` : ""}.`,
      `Budget level: ${params.budgetTier}. Pace: ${params.pace}. Interests: ${interests}.`,
      budgetLine,
      "",
      "Rules:",
      `- Use real, currently operating places with correct geography. Group nearby places on the same day and avoid unnecessary backtracking.`,
      `- Include ${PACE_ITEMS[params.pace] || "4"} activities per day, with realistic start times and one short practical note each (opening tips, booking advice, dress code, travel time).`,
      "- Use a mix of free sights, food stops and one paid highlight per day where it fits the budget.",
      '- "cost" must be the approximate entry or experience cost per person, as a number in INR (use 0 for free). Do not put hotel or flight costs inside activity items.',
      "- The budget breakdown must be for the whole group, in INR, with these four labels: Stay, Food & drink, Local transport, Activities & entries. Exclude travel to the destination.",
      "- Make the budget consistent: total should equal the sum of the breakdown and be realistic for the budget level.",
      "- Give 5 practical tips tailored to this destination and 8 to 12 packing items suited to the season and planned activities.",
      "- Use Indian English, keep notes under 20 words, and do not invent fake opening hours.",
      "- Return only JSON matching the schema. No markdown, no commentary.",
    ].join("\n");
  }

  const api = { schema, buildPrompt };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.WayfarePrompt = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
