/*
 * Wayfare app shell.
 * Pure vanilla JS, classic script: no build step, works from file:// or any
 * static host. Trips and settings live only in localStorage.
 */
(function () {
  "use strict";

  const DATA = window.WAYFARE_DATA;
  const Planner = window.WayfarePlanner;
  const AI = window.WayfareAI;

  const SETTINGS_KEY = "wayfare.settings.v1";
  const TRIPS_KEY = "wayfare.trips.v1";
  const THEME_KEY = "wayfare.theme";
  const MAX_TRIPS = 20;
  const DEFAULT_INTERESTS = ["Food", "Culture"];

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  const state = {
    settings: loadSettings(),
    trips: loadTrips(),
    current: null,
    planning: false,
    proxyAvailable: false,
    interests: new Set(DEFAULT_INTERESTS),
  };

  /* ----------------------------------------------------------
     Small helpers
     ---------------------------------------------------------- */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

  function money(value) {
    return "\u20B9" + inr.format(Math.round(Number(value) || 0));
  }

  function costLabel(value) {
    const amount = Math.round(Number(value) || 0);
    return amount <= 0 ? "Free" : money(amount);
  }

  function slugify(text) {
    return String(text || "wayfare-trip")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "wayfare-trip";
  }

  function plural(count, word) {
    return count + " " + word + (Number(count) === 1 ? "" : "s");
  }

  function formatSavedDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(date);
  }

  /* ----------------------------------------------------------
     Storage
     ---------------------------------------------------------- */
  function loadSettings() {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
    } catch {
      stored = {};
    }
    return {
      aiEnabled: stored.aiEnabled !== false,
      apiKey: typeof stored.apiKey === "string" ? stored.apiKey : "",
      model:
        typeof stored.model === "string" && stored.model.trim()
          ? stored.model.trim()
          : (AI && AI.DEFAULT_MODELS[0]) || "gemini-3.8-flash",
    };
  }

  function persistSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    } catch {
      toast("Could not save settings in this browser.", "warn");
    }
  }

  function loadTrips() {
    try {
      const parsed = JSON.parse(localStorage.getItem(TRIPS_KEY) || "[]");
      if (!Array.isArray(parsed)) return [];
      let repaired = false;
      const trips = parsed
        .filter(validTrip)
        .slice(0, MAX_TRIPS)
        .map((trip) => {
          if (!trip.id) repaired = true;
          return ensureTripId(trip);
        });
      if (repaired) {
        try {
          localStorage.setItem(TRIPS_KEY, JSON.stringify(trips));
        } catch {
          /* keep the in-memory ids even if storage is unavailable */
        }
      }
      return trips;
    } catch {
      return [];
    }
  }

  function validTrip(trip) {
    return Boolean(trip && Array.isArray(trip.days) && trip.days.length && trip.title);
  }

  function ensureTripId(trip) {
    if (trip && !trip.id) {
      trip.id =
        "trip-" +
        Date.now().toString(36) +
        "-" +
        Math.random().toString(36).slice(2, 7);
    }
    return trip;
  }

  function persistTrips() {
    try {
      localStorage.setItem(TRIPS_KEY, JSON.stringify(state.trips.slice(0, MAX_TRIPS)));
      return true;
    } catch {
      toast("Storage is full. Delete a saved trip and try again.", "warn");
      return false;
    }
  }

  /* ----------------------------------------------------------
     Theme
     ---------------------------------------------------------- */
  function initTheme() {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") {
      document.documentElement.dataset.theme = stored;
    }
    updateThemeMeta();
  }

  function toggleTheme() {
    const isDark =
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    const next = isDark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
    updateThemeMeta();
  }

  function updateThemeMeta() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    const isDark =
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    meta.setAttribute("content", isDark ? "#0B1A20" : "#EEF3F1");
  }

  /* ----------------------------------------------------------
     Form
     ---------------------------------------------------------- */
  function populateDestinations() {
    const list = $("#dest-list");
    DATA.destinations.forEach((dest) => {
      const option = document.createElement("option");
      option.value = dest.name;
      option.label = dest.country + (dest.bestSeason ? " \u00B7 " + dest.bestSeason : "");
      list.append(option);
    });
  }

  function populateInterests() {
    Planner.INTERESTS.forEach((name) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = name;
      chip.setAttribute("aria-pressed", String(state.interests.has(name)));
      chip.addEventListener("click", () => {
        if (state.interests.has(name)) state.interests.delete(name);
        else state.interests.add(name);
        chip.setAttribute("aria-pressed", String(state.interests.has(name)));
      });
      $("#chips").append(chip);
    });
  }

  function populateModels() {
    const models = Array.from(
      new Set([...(AI.DEFAULT_MODELS || []), "gemini-3.7-flash", "gemini-3.5-flash"])
    );
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model;
      $("#model-list").append(option);
    });
  }

  function updateStub() {
    const raw = $("#dest").value.trim();
    const letters = raw.replace(/[^A-Za-z]/g, "");
    $("#code").textContent = letters ? letters.slice(0, 3).toUpperCase() : "???";
    const days = clamp(Math.round(Number($("#days").value) || 4), 1, 14);
    const travellers = clamp(Math.round(Number($("#travellers").value) || 1), 1, 12);
    $("#code-meta").textContent = plural(days, "day") + " \u00B7 " + plural(travellers, "traveller");
  }

  function readForm() {
    const days = clamp(Math.round(Number($("#days").value) || 4), 1, 14);
    const travellers = clamp(Math.round(Number($("#travellers").value) || 1), 1, 12);
    return {
      destination: $("#dest").value.trim(),
      origin: $("#origin").value.trim(),
      days,
      travellers,
      budgetTier: $("#budget-tier").value,
      budgetAmount: Math.max(0, Number($("#budget-amount").value) || 0),
      pace: $("#pace").value,
      interests: Array.from(state.interests),
    };
  }

  function fillForm(trip) {
    const meta = trip.meta || {};
    const query =
      meta.destinationInput ||
      (trip.destination ? String(trip.destination).split(",")[0].trim() : "");
    $("#dest").value = query;
    $("#origin").value = meta.origin || "";
    $("#days").value = meta.days || (trip.days ? trip.days.length : 4);
    $("#travellers").value = meta.travellers || 1;
    $("#budget-tier").value = meta.budgetTier || "Moderate";
    $("#budget-amount").value = meta.budgetAmount ? meta.budgetAmount : "";
    $("#pace").value = meta.pace || "Balanced";
    state.interests = new Set(
      Array.isArray(meta.interests) && meta.interests.length ? meta.interests : DEFAULT_INTERESTS
    );
    $$("#chips .chip").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(state.interests.has(chip.textContent)));
    });
    updateStub();
    $("#dest").focus({ preventScroll: true });
  }

  /* ----------------------------------------------------------
     Status + toast
     ---------------------------------------------------------- */
  function setStatus(message, tone) {
    const node = $("#status");
    node.textContent = message || "";
    node.className = "status" + (tone ? " " + tone : "");
  }

  let toastTimer = 0;

  function toast(message, tone) {
    const node = $("#toast");
    node.textContent = message;
    node.className = "toast show" + (tone ? " " + tone : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.className = "toast" + (tone ? " " + tone : "");
    }, 4600);
  }

  function setBusy(busy) {
    state.planning = busy;
    const button = $("#plan-btn");
    button.disabled = busy;
    button.classList.toggle("loading", busy);
    $(".btn-label", button).textContent = busy ? "Planning..." : "Plan my trip";
  }

  /* ----------------------------------------------------------
     Planning
     ---------------------------------------------------------- */
  function aiReady() {
    if (!state.settings.aiEnabled) return false;
    return state.proxyAvailable || (AI && AI.isUsableKey(state.settings.apiKey));
  }

  async function planTrip() {
    if (state.planning) return;

    const params = readForm();
    if (!params.destination) {
      setStatus("Add a destination to start planning.", "error");
      $("#dest").focus();
      return;
    }

    // Reflect clamped values back into the form.
    $("#days").value = params.days;
    $("#travellers").value = params.travellers;
    updateStub();

    const useAI = aiReady();
    const started = performance.now();
    setBusy(true);
    setStatus(
      useAI ? "Asking Gemini for a place-specific plan..." : "Building your itinerary...",
      "info"
    );

    let trip = null;
    let aiError = null;

    if (useAI) {
      try {
        trip = await AI.plan(params, {
          apiKey: state.settings.apiKey,
          model: state.settings.model,
          proxyAvailable: state.proxyAvailable,
        });
      } catch (error) {
        aiError = error;
      }
    }

    if (!trip) {
      try {
        trip = Planner.buildTrip(params);
      } catch (error) {
        setBusy(false);
        setStatus(error.message || "Could not build that plan. Try another destination.", "error");
        return;
      }
    }

    // Keep the spinner visible long enough to feel deliberate, even offline.
    const elapsed = performance.now() - started;
    if (elapsed < 500) await delay(500 - elapsed);

    state.current = trip;
    renderTrip(trip, { aiError });
    setStatus("");
    setBusy(false);

    if (aiError) {
      toast(AI.messageFor(aiError), "warn");
    } else if (trip.source === "ai") {
      toast("Gemini plan ready.", "ok");
    }

    requestAnimationFrame(() => {
      const out = $("#out");
      if (out) out.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  /* ----------------------------------------------------------
     Rendering
     ---------------------------------------------------------- */
  function sourceInfo(trip) {
    if (trip.source === "ai") {
      return { cls: "ai", label: "AI \u00B7 " + (trip.engine || "Gemini") };
    }
    if (trip.source === "generic") {
      return { cls: "generic", label: "Starter template" };
    }
    return { cls: "offline", label: "Offline guide" };
  }

  function renderTrip(trip, options) {
    if (!trip) return;
    const meta = trip.meta || {};
    const budget = trip.budget || {
      currency: "INR",
      total: 0,
      perPerson: 0,
      dailyAverage: 0,
      breakdown: [],
    };
    const days = Array.isArray(trip.days) ? trip.days : [];

    const section = el("section", "trip");
    section.setAttribute("aria-label", "Itinerary for " + (trip.title || "your trip"));

    /* Heading */
    const head = el("div", "trip-head");
    const titleWrap = el("div");
    titleWrap.append(el("h2", null, trip.title || "Your trip"));
    if (trip.summary) titleWrap.append(el("p", "trip-summary", trip.summary));
    head.append(titleWrap);
    section.append(head);

    /* Meta badges */
    const metaRow = el("div", "meta");
    const addBadge = (htmlLabel, strong) => {
      const badge = el("span", "badge");
      if (strong) {
        badge.append(el("strong", null, strong + " "));
        badge.append(document.createTextNode(htmlLabel));
      } else {
        badge.textContent = htmlLabel;
      }
      metaRow.append(badge);
    };
    addBadge(trip.destination || meta.destinationInput || "");
    addBadge(plural(meta.days || days.length, "day"));
    addBadge(plural(meta.travellers || 1, "traveller"));
    addBadge((meta.budgetTier || "Moderate") + " budget");
    addBadge((meta.pace || "Balanced") + " pace");
    if (meta.bestSeason) addBadge("Best season: " + meta.bestSeason);
    if (trip.source === "ai") addBadge("AI-generated");
    if (trip.source === "generic") addBadge("Generic template");

    const source = sourceInfo(trip);
    const sourceBadge = el("span", "badge source " + source.cls, source.label);
    metaRow.append(sourceBadge);
    section.append(metaRow);

    /* Actions */
    const saved = state.trips.some((item) => item.id === trip.id);
    const actions = el("div", "actions");
    actions.append(
      actionButton("save", saved ? "Saved" : "Save trip", saved),
      actionButton("copy", "Copy text"),
      actionButton("download", "Download .md"),
      actionButton("print", "Print / PDF"),
      actionButton("link", "Copy link"),
      actionButton("edit", "Edit trip")
    );
    if (navigator.share) actions.append(actionButton("share", "Share"));
    section.append(actions);

    /* Callouts */
    if (trip.source === "generic") {
      const callout = el("div", "callout warn");
      const text = el(
        "p",
        null,
        "This destination is not in the offline guide yet, so this is a smart starter template. Add a free Gemini key for real, place-specific suggestions."
      );
      const btn = el("button", "ghost small", "Add AI key");
      btn.type = "button";
      btn.dataset.action = "open-settings";
      callout.append(text, btn);
      section.append(callout);
    } else if (trip.source === "ai") {
      const callout = el("div", "callout info");
      callout.append(
        el(
          "p",
          null,
          "Generated by Gemini. Double-check opening hours, prices and local advice before you book - AI can be confidently wrong."
        )
      );
      section.append(callout);
    }

    /* Days */
    days.forEach((day) => {
      const card = el("article", "day");
      const dayHead = el("div", "day-head");
      const dayTitle = el("div");
      dayTitle.append(
        el("span", "day-kicker", "Day " + (day.day || "")),
        el("h3", null, day.theme || "Explore")
      );
      dayHead.append(dayTitle, el("span", "day-count", plural((day.items || []).length, "stop")));

      const list = el("ul", "items");
      (day.items || []).forEach((item) => {
        const row = el("li", "item");
        row.append(el("span", "item-time", item.time || "\u2014"));
        const body = el("div", "item-body");
        body.append(el("b", null, item.activity || "Free time"));
        if (item.note) body.append(el("span", "item-note", item.note));
        const cost = el(
          "span",
          "item-cost" + (Number(item.cost) > 0 ? "" : " free"),
          costLabel(item.cost)
        );
        row.append(body, cost);
        list.append(row);
      });

      card.append(dayHead, list);
      section.append(card);
    });

    /* Budget */
    const panel = el("section", "panel budget");
    panel.append(el("h3", null, "Budget estimate"));
    panel.append(
      el(
        "p",
        "panel-sub",
        "Approximate, for the whole group. Travel to the destination is not included."
      )
    );

    const stats = el("div", "budget-stats");
    [
      ["Total", money(budget.total), plural(meta.days || days.length, "day") + " trip"],
      ["Per person", money(budget.perPerson), "all-in estimate"],
      ["Per day", money(budget.dailyAverage), "group average"],
    ].forEach(([label, value, sub]) => {
      const stat = el("div", "stat");
      stat.append(
        el("span", "stat-label", label),
        el("span", "stat-value", value),
        el("span", "stat-sub", sub)
      );
      stats.append(stat);
    });
    panel.append(stats);

    const breakdown = Array.isArray(budget.breakdown) ? budget.breakdown : [];
    const totalForBars = breakdown.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) || 1;
    const bars = el("div", "bars");
    breakdown.forEach((line) => {
      const row = el("div", "bar-row");
      const track = el("div", "bar-track");
      const fill = el("div", "bar-fill");
      const pct = clamp(((Number(line.amount) || 0) / totalForBars) * 100, 0, 100);
      fill.style.width = pct.toFixed(1) + "%";
      track.append(fill);
      row.append(
        el("span", "bar-label", line.label || "Other"),
        track,
        el("span", "bar-amount", money(line.amount))
      );
      bars.append(row);
    });
    panel.append(bars);

    if (Number(meta.budgetAmount) > 0) {
      const budgetAmount = Number(meta.budgetAmount);
      const over = Number(budget.total) > budgetAmount;
      const diff = Math.abs(budgetAmount - Number(budget.total));
      const compare = el("div", "compare" + (over ? " over" : ""));
      const head = el("div", "compare-head");
      head.append(
        el("span", null, "Your budget: " + money(budgetAmount)),
        el("span", null, over ? "Over by " + money(diff) : "Within by " + money(diff))
      );
      const track = el("div", "compare-track");
      const fill = el("div", "compare-fill");
      const pct = clamp((Number(budget.total) / budgetAmount) * 100, 0, 100);
      fill.style.width = pct.toFixed(1) + "%";
      track.append(fill);
      compare.append(head, track);
      compare.append(
        el(
          "p",
          "compare-note",
          over
            ? "The estimate is above your budget. Try Shoestring, fewer paid activities, or a shorter trip."
            : "The estimate fits your budget with room for one splurge."
        )
      );
      panel.append(compare);
    }

    section.append(panel);

    /* Tips + packing */
    const grid = el("div", "grid-2");

    const tipsBox = el("section", "box");
    tipsBox.append(el("h3", null, "Good to know"));
    const tips = el("ul", "plain-list");
    (trip.tips || []).forEach((tip) => tips.append(el("li", null, tip)));
    tipsBox.append(tips);

    const packBox = el("section", "box");
    packBox.append(el("h3", null, "Packing list"));
    const pack = el("div", "plain-list pack-list");
    (trip.packing || []).forEach((item, index) => {
      const label = el("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = "pack-" + index;
      label.append(input, el("span", null, item));
      pack.append(label);
    });
    packBox.append(pack);

    grid.append(tipsBox, packBox);
    section.append(grid);

    section.append(
      el(
        "p",
        "disclaimer",
        "Costs are rough INR estimates and exclude travel to the destination. Opening hours, prices and safety advice change - verify before booking."
      )
    );

    const out = $("#out");
    out.textContent = "";
    out.append(section);
  }

  function actionButton(action, label, disabled) {
    const button = el("button", "ghost", label);
    button.type = "button";
    button.dataset.action = action;
    if (disabled) button.disabled = true;
    return button;
  }

  /* ----------------------------------------------------------
     Saved trips
     ---------------------------------------------------------- */
  function renderSaved() {
    const section = $("#saved-section");
    const list = $("#saved-list");
    const count = $("#saved-count");
    const tag = $("#saved-tag");

    list.textContent = "";
    if (tag) tag.textContent = state.trips.length + " saved";

    if (!state.trips.length) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    count.textContent = plural(state.trips.length, "trip");

    state.trips.forEach((trip, index) => {
      const card = el("article", "saved-card");
      card.dataset.savedIndex = String(index);
      const title = el("h3", null, trip.title || "Trip");
      const meta = trip.meta || {};
      const details =
        (trip.destination || "") +
        " \u00B7 " +
        plural(meta.days || (trip.days ? trip.days.length : 0), "day");
      card.append(title, el("p", null, details));
      if (trip.savedAt) {
        card.append(el("p", null, "Saved " + formatSavedDate(trip.savedAt)));
      }

      const actions = el("div", "saved-actions");
      const open = el("button", "ghost", "Open");
      open.type = "button";
      open.dataset.savedAction = "open";
      const remove = el("button", "ghost danger", "Delete");
      remove.type = "button";
      remove.dataset.savedAction = "delete";
      actions.append(open, remove);
      card.append(actions);
      list.append(card);
    });
  }

  function saveCurrentTrip(trip) {
    if (!trip) return;
    ensureTripId(trip);
    if (state.trips.some((item) => item.id === trip.id)) {
      toast("This trip is already saved.", "warn");
      return;
    }
    state.trips.unshift({ ...trip, savedAt: new Date().toISOString() });
    state.trips = state.trips.slice(0, MAX_TRIPS);
    if (persistTrips()) {
      renderSaved();
      refreshSaveButton();
      toast("Trip saved in this browser.", "ok");
    }
  }

  function refreshSaveButton() {
    const button = $('#out [data-action="save"]');
    if (!button || !state.current) return;
    const saved = state.trips.some((item) => item.id === state.current.id);
    button.textContent = saved ? "Saved" : "Save trip";
    button.disabled = saved;
  }

  /* ----------------------------------------------------------
     Export / sharing
     ---------------------------------------------------------- */
  function toMarkdown(trip) {
    const meta = trip.meta || {};
    const budget = trip.budget || { breakdown: [], total: 0, perPerson: 0, dailyAverage: 0 };
    const lines = [];

    lines.push("# " + (trip.title || "Trip"));
    if (trip.summary) lines.push("", trip.summary, "");
    lines.push(
      "- **Destination:** " + (trip.destination || meta.destinationInput || ""),
      "- **Days:** " + (meta.days || trip.days.length),
      "- **Travellers:** " + (meta.travellers || 1),
      "- **Budget level:** " + (meta.budgetTier || "Moderate"),
      "- **Pace:** " + (meta.pace || "Balanced")
    );
    if (meta.bestSeason) lines.push("- **Best season:** " + meta.bestSeason);
    lines.push("");

    trip.days.forEach((day) => {
      lines.push("## Day " + day.day + (day.theme ? ": " + day.theme : ""));
      (day.items || []).forEach((item) => {
        lines.push(
          "- **" + (item.time || "--") + "** " + (item.activity || "Free time") + " - " + costLabel(item.cost)
        );
        if (item.note) lines.push("  _" + item.note + "_");
      });
      lines.push("");
    });

    lines.push("## Budget estimate", "", "| Category | Amount |", "| --- | --- |");
    (budget.breakdown || []).forEach((line) => {
      lines.push("| " + (line.label || "Other") + " | " + money(line.amount) + " |");
    });
    lines.push("| **Total** | **" + money(budget.total) + "** |", "");
    lines.push(
      "Per person: " + money(budget.perPerson) + " \u00B7 Per day (group): " + money(budget.dailyAverage),
      "",
      "Travel to the destination is not included.",
      ""
    );

    if ((trip.tips || []).length) {
      lines.push("## Good to know");
      trip.tips.forEach((tip) => lines.push("- " + tip));
      lines.push("");
    }
    if ((trip.packing || []).length) {
      lines.push("## Packing list");
      trip.packing.forEach((item) => lines.push("- [ ] " + item));
      lines.push("");
    }
    lines.push("_Generated with Wayfare. Costs are approximate; verify details before booking._");
    return lines.join("\n");
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.left = "-9999px";
        document.body.append(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function downloadMarkdown(trip) {
    downloadBlob(
      new Blob([toMarkdown(trip)], { type: "text/markdown;charset=utf-8" }),
      "wayfare-" + slugify(trip.title) + ".md"
    );
    toast("Markdown file downloaded.", "ok");
  }

  function bytesToBase64Url(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(value) {
    const base64 = String(value).replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "===".slice((base64.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function encodeTrip(trip) {
    const json = JSON.stringify(trip);
    const bytes = new TextEncoder().encode(json);
    if (typeof CompressionStream === "function") {
      try {
        const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
        const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
        return "z" + bytesToBase64Url(compressed);
      } catch {
        /* fall through to plain base64 */
      }
    }
    return "j" + bytesToBase64Url(bytes);
  }

  async function decodeTrip(payload) {
    const mode = payload.charAt(0);
    let bytes = base64UrlToBytes(payload.slice(1));
    if (mode === "z") {
      if (typeof DecompressionStream !== "function") {
        throw new Error("This browser cannot open compressed links.");
      }
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    } else if (mode !== "j") {
      throw new Error("Unknown link format.");
    }
    const trip = JSON.parse(new TextDecoder().decode(bytes));
    if (!validTrip(trip)) throw new Error("Incomplete trip.");
    ensureTripId(trip);
    if (!trip.meta) {
      trip.meta = {
        days: trip.days.length,
        travellers: 1,
        budgetTier: "Moderate",
        pace: "Balanced",
        interests: [],
      };
    }
    return trip;
  }

  async function buildShareUrl(trip) {
    const payload = await encodeTrip(trip);
    return location.href.split("#")[0] + "#trip=" + payload;
  }

  async function openSharedTrip() {
    if (!location.hash.startsWith("#trip=")) return;
    try {
      const payload = decodeURIComponent(location.hash.slice(6));
      const trip = await decodeTrip(payload);
      state.current = trip;
      renderTrip(trip);
      setStatus("Opened a shared trip.", "info");
      toast("Shared trip loaded.", "ok");
      try {
        history.replaceState(null, "", location.href.split("#")[0]);
      } catch {
        /* ignore */
      }
      requestAnimationFrame(() => {
        const out = $("#out");
        if (out) out.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    } catch {
      toast("That shared link is incomplete or damaged.", "warn");
    }
  }

  async function shareCurrentTrip(trip) {
    try {
      const url = await buildShareUrl(trip);
      if (navigator.share) {
        await navigator.share({
          title: trip.title,
          text: trip.summary || "My Wayfare trip plan",
          url,
        });
        toast("Shared.", "ok");
        return;
      }
      const ok = await copyText(url);
      toast(ok ? "Share link copied." : "Could not copy the link.", ok ? "ok" : "warn");
    } catch (error) {
      if (error && error.name === "AbortError") return;
      toast("Could not create a share link.", "warn");
    }
  }

  /* ----------------------------------------------------------
     Settings
     ---------------------------------------------------------- */
  function openSettings() {
    $("#ai-enabled").checked = state.settings.aiEnabled;
    $("#api-key").value = state.settings.apiKey;
    $("#api-key").type = "password";
    $("#key-vis").textContent = "Show";
    $("#model").value = state.settings.model;
    $("#test-result").textContent = "";
    $("#test-result").className = "hint";
    updateAiHint();
    const dialog = $("#settings");
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function closeSettings() {
    const dialog = $("#settings");
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  function updateAiHint() {
    const hint = $("#ai-hint");
    if (!hint) return;
    if (state.proxyAvailable) {
      hint.textContent =
        "Hosted AI is active on this deployment, so visitors get Gemini plans without a key. You can still paste a personal key as a fallback.";
    } else if (AI && AI.isUsableKey(state.settings.apiKey)) {
      hint.textContent =
        "Your key is saved in this browser. Gemini is tried first, with the offline guide as a fallback.";
    } else {
      hint.textContent =
        "The offline guide works for 14 curated destinations. Add a free Gemini key (no card needed) for real, place-specific plans anywhere.";
    }
  }

  function updateAiPill() {
    const ready = aiReady();
    $("#ai-pill").classList.toggle("ready", ready);
    $("#ai-label").textContent = ready ? "AI ready" : "Offline guide";
    $("#ai-pill").title = ready ? "Gemini is enabled - open settings" : "Using the offline guide - open settings";
  }

  function saveSettingsFromForm() {
    const key = $("#api-key").value.trim();
    const model = $("#model").value.trim() || (AI.DEFAULT_MODELS[0] || "gemini-3.8-flash");
    state.settings = {
      aiEnabled: $("#ai-enabled").checked,
      apiKey: key,
      model,
    };
    persistSettings();
    updateAiPill();
    updateAiHint();
    closeSettings();
    toast("Settings saved.", "ok");
  }

  async function testConnection() {
    const key = $("#api-key").value.trim();
    const model = $("#model").value.trim() || (AI.DEFAULT_MODELS[0] || "gemini-3.8-flash");
    const result = $("#test-result");
    const button = $("#test-ai");
    if (!key) {
      if (state.proxyAvailable) {
        result.textContent = "Hosted AI is available on this deployment - no key needed.";
        result.className = "hint ok";
      } else {
        result.textContent = "Paste a Gemini key first, or rely on the offline guide.";
        result.className = "hint err";
      }
      return;
    }
    button.disabled = true;
    result.textContent = "Testing the key...";
    result.className = "hint";
    try {
      const outcome = await AI.testKey(key, model);
      if (outcome.ok) {
        result.textContent = "Connection works with " + outcome.model + " (" + Math.round(outcome.ms / 100) / 10 + "s).";
        result.className = "hint ok";
        toast("Gemini connection works.", "ok");
      } else {
        result.textContent = outcome.message;
        result.className = "hint err";
      }
    } catch (error) {
      result.textContent = AI.messageFor(error);
      result.className = "hint err";
    } finally {
      button.disabled = false;
    }
  }

  /* ----------------------------------------------------------
     Import / export
     ---------------------------------------------------------- */
  function exportTrips() {
    if (!state.trips.length) {
      toast("There are no saved trips to export.", "warn");
      return;
    }
    const blob = new Blob(
      [JSON.stringify({ app: "wayfare", version: 1, trips: state.trips }, null, 2)],
      { type: "application/json" }
    );
    downloadBlob(blob, "wayfare-trips.json");
    toast("Trips exported.", "ok");
  }

  async function importTrips(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.trips) ? parsed.trips : [];
      const incoming = list.filter(validTrip).map(ensureTripId);
      if (!incoming.length) {
        toast("That file does not contain any Wayfare trips.", "warn");
        return;
      }
      const existing = new Set(state.trips.map((trip) => trip.id));
      incoming.forEach((trip) => {
        if (!existing.has(trip.id)) {
          state.trips.unshift(trip);
          existing.add(trip.id);
        }
      });
      state.trips = state.trips.slice(0, MAX_TRIPS);
      if (persistTrips()) {
        renderSaved();
        toast("Imported " + plural(incoming.length, "trip") + ".", "ok");
      }
    } catch {
      toast("Could not read that JSON file.", "warn");
    }
  }

  /* ----------------------------------------------------------
     Events
     ---------------------------------------------------------- */
  function bindEvents() {
    $("#theme-toggle").addEventListener("click", toggleTheme);
    $("#settings-btn").addEventListener("click", openSettings);
    $("#ai-pill").addEventListener("click", openSettings);
    $("#foot-settings").addEventListener("click", openSettings);

    $("#dest").addEventListener("input", updateStub);
    $("#days").addEventListener("input", updateStub);
    $("#travellers").addEventListener("input", updateStub);
    $("#plan-btn").addEventListener("click", planTrip);

    $$(".quick-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        $("#dest").value = chip.dataset.dest || "";
        updateStub();
        $("#dest").focus({ preventScroll: true });
      });
    });

    $("#surprise-btn").addEventListener("click", () => {
      const choices = DATA.destinations;
      const pick = choices[Math.floor(Math.random() * choices.length)];
      $("#dest").value = pick.name;
      updateStub();
      planTrip();
    });

    $$("#dest, #origin, #days, #travellers, #budget-amount").forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          planTrip();
        }
      });
    });

    $("#out").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.dataset.action;
      const trip = state.current;
      if (action === "open-settings") {
        openSettings();
        return;
      }
      if (!trip) return;

      if (action === "save") {
        saveCurrentTrip(trip);
      } else if (action === "copy") {
        const ok = await copyText(toMarkdown(trip));
        toast(ok ? "Itinerary copied as text." : "Could not copy the itinerary.", ok ? "ok" : "warn");
      } else if (action === "download") {
        downloadMarkdown(trip);
      } else if (action === "print") {
        window.print();
      } else if (action === "link") {
        try {
          const url = await buildShareUrl(trip);
          const ok = await copyText(url);
          toast(ok ? "Share link copied." : "Could not copy the link.", ok ? "ok" : "warn");
        } catch {
          toast("Could not build a share link.", "warn");
        }
      } else if (action === "share") {
        shareCurrentTrip(trip);
      } else if (action === "edit") {
        fillForm(trip);
        $("#dest").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });

    $("#saved-list").addEventListener("click", (event) => {
      const card = event.target.closest("[data-saved-index]");
      const action = event.target.closest("[data-saved-action]");
      if (!card || !action) return;
      const index = Number(card.dataset.savedIndex);
      const trip = state.trips[index];
      if (!trip) return;
      if (action.dataset.savedAction === "open") {
        state.current = trip;
        renderTrip(trip);
        setStatus("");
        toast("Saved trip opened.", "ok");
        $("#out").scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (action.dataset.savedAction === "delete") {
        if (!window.confirm("Delete this saved trip?")) return;
        state.trips.splice(index, 1);
        persistTrips();
        renderSaved();
        refreshSaveButton();
        toast("Trip deleted.", "ok");
      }
    });

    $$("#settings [data-close]").forEach((button) => {
      button.addEventListener("click", closeSettings);
    });

    const dialog = $("#settings");
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeSettings();
    });

    $("#save-settings").addEventListener("click", saveSettingsFromForm);
    $("#test-ai").addEventListener("click", testConnection);

    $("#key-vis").addEventListener("click", () => {
      const input = $("#api-key");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      $("#key-vis").textContent = show ? "Hide" : "Show";
    });

    $("#export-trips").addEventListener("click", exportTrips);
    $("#import-trips").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", async (event) => {
      const file = event.target.files && event.target.files[0];
      if (file) await importTrips(file);
      event.target.value = "";
    });
    $("#clear-trips").addEventListener("click", () => {
      if (!state.trips.length) {
        toast("There are no saved trips.", "warn");
        return;
      }
      if (!window.confirm("Delete all saved trips from this browser?")) return;
      state.trips = [];
      persistTrips();
      renderSaved();
      refreshSaveButton();
      toast("Saved trips cleared.", "ok");
    });
  }

  /* ----------------------------------------------------------
     Init
     ---------------------------------------------------------- */
  function init() {
    initTheme();
    populateDestinations();
    populateInterests();
    populateModels();
    bindEvents();
    updateStub();
    renderSaved();
    updateAiPill();
    updateAiHint();
    openSharedTrip();

    AI.probeProxy().then((available) => {
      state.proxyAvailable = available;
      updateAiPill();
      updateAiHint();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
