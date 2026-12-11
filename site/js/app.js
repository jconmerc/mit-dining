// The page: pick a day, a hall and a meal, and read the menu. With no hall
// picked it shows every hall side by side for one meal, which is the usual
// question ("where's dinner good tonight?").
import { AskError, ask, canAsk, forgetKey, hasKey, resetChat, saveKey } from "./ask.js";

const TIMEZONE = "America/New_York";
const $ = (id) => document.getElementById(id);
const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DIETS = [["", "Everything"], ["vegetarian", "Vegetarian"], ["vegan", "Vegan"], ["halal", "Halal"], ["kosher", "Kosher"]];
const AVOID = [["gluten", "Gluten"], ["milk", "Milk"], ["egg", "Egg"], ["soy", "Soy"], ["nuts", "Nuts"], ["fish", "Fish"], ["sesame", "Sesame"]];
const AVOID_TAGS = { nuts: ["peanut", "tree-nut"], fish: ["fish", "shellfish"] };
const ALLERGEN_NAMES = { gluten: "wheat/gluten", milk: "milk", egg: "egg", soy: "soy", peanut: "peanut", "tree-nut": "tree nuts", fish: "fish", shellfish: "shellfish", sesame: "sesame" };
const TRIES = ["Where's the best dinner tonight?", "What's vegan for lunch tomorrow?", "Which hall has the best breakfast this week?"];

let index = null;
const days = {};
const state = { date: "", hall: "", meal: "", view: "day", diet: "", avoid: new Set() };

// ------------------------------------------------------------------- time

function campusNow() {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date())) {
    parts[p.type] = p.value;
  }
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
function span(meal) {
  const start = minutes(meal.start);
  let end = minutes(meal.end);
  if (end <= start) end += 1440; // runs past midnight
  return [start, end];
}
function clock(hhmm, withSuffix = true) {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3, 5);
  return `${h % 12 || 12}${m === "00" ? "" : ":" + m}${withSuffix ? (h >= 12 ? " pm" : " am") : ""}`;
}
function hours(meal) {
  const sameHalf = Number(meal.start.slice(0, 2)) >= 12 === Number(meal.end.slice(0, 2)) >= 12;
  return `${clock(meal.start, !sameHalf)}–${clock(meal.end)}`;
}
function dayLabel(date, style) {
  const today = campusNow().date;
  const d = new Date(date + "T12:00:00Z");
  const fmt = (options) => d.toLocaleDateString("en-US", { timeZone: "UTC", ...options });
  const gap = Math.round((d - new Date(today + "T12:00:00Z")) / 864e5);
  const near = gap === 0 ? "Today" : gap === 1 ? "Tomorrow" : null;
  if (style === "short") return near || fmt({ weekday: "short" });
  if (style === "date") return fmt({ month: "short", day: "numeric" });
  return (near ? near + ", " : "") + fmt({ weekday: near ? "short" : "long", month: "short", day: "numeric" });
}

// What a hall is doing right now: open (and until when), or when it next opens.
function status(hall) {
  if (!hall || !hall.meals.length) return { text: "closed" };
  const now = campusNow().minutes;
  for (const meal of hall.meals) {
    const [start, end] = span(meal);
    if (now >= start && now < end) return { open: true, meal: meal.key, text: `open till ${clock(meal.end)}` };
  }
  const next = hall.meals.find((meal) => span(meal)[0] > now);
  return { text: next ? `opens ${clock(next.start)}` : "closed" };
}

// ---------------------------------------------------------------- filters

const filtering = () => Boolean(state.diet) || state.avoid.size > 0;

function partFits(hall, id) {
  const tags = (hall.items[id] || {}).t || [];
  if (state.diet === "vegetarian" && !tags.includes("vegetarian") && !tags.includes("vegan")) return false;
  if (state.diet && state.diet !== "vegetarian" && !tags.includes(state.diet)) return false;
  for (const avoid of state.avoid) {
    if ((AVOID_TAGS[avoid] || [avoid]).some((t) => tags.includes(t))) return false;
  }
  return true;
}
const dishFits = (hall, dish) => !filtering() || dish.parts.some((p) => partFits(hall, p.id));

function dietTag(hall, dish) {
  if (dish.parts.length !== 1) return "";
  const tags = (hall.items[dish.parts[0].id] || {}).t || [];
  const words = [];
  if (tags.includes("vegan")) words.push("vegan");
  else if (tags.includes("vegetarian")) words.push("veg");
  if (tags.includes("halal")) words.push("halal");
  if (tags.includes("kosher")) words.push("kosher");
  return words.length ? `<span class="tg">${words.join(" · ")}</span>` : "";
}

// ------------------------------------------------------------- late night

const LATE = "late-night";
// Maseeh's late night is sometimes breakfast. These names give it away.
const BREAKFAST = /pancake|waffle|french toast|scrambled|omelet|breakfast|\beggs?\b|bacon|sausage|home ?fries|hash ?brown/i;
const STRONG_BREAKFAST = /pancake|waffle|french toast|scrambled|omelet|breakfast/i;
// What sits beside the mains every night: worth no mention in a summary.
const FILLER = /potato chips|yogurt|fruit salad|garden salad|cucumber salad|made to order|syrup|ketchup|soy sauce|pickled ginger|wasabi/i;

function shiftDate(date, by) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}
const partName = (hall, part) => part.name || (hall.items[part.id] || {}).n || "";

// Every food in a meal by its own name, with a bar or a lumped "special"
// opened up into its parts, filler dropped, each name once.
function foods(hall, meal) {
  const seen = new Set();
  const out = [];
  for (const station of meal.stations) {
    for (const dish of station.dishes) {
      const named = dish.parts.length > 1 ? dish.parts.filter((p) => !filtering() || partFits(hall, p.id)).map((p) => partName(hall, p)) : dishFits(hall, dish) ? [dish.name] : [];
      for (const name of named) {
        const key = name.toLowerCase();
        if (!name || FILLER.test(name) || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
      }
    }
  }
  return out;
}

// The breakfast foods on a late-night menu, or [] if it isn't breakfast night.
function breakfastAt(hall, meal) {
  if (!meal || meal.key !== LATE) return [];
  const found = foods(hall, meal).filter((name) => BREAKFAST.test(name));
  return found.some((name) => STRONG_BREAKFAST.test(name)) || found.length >= 2 ? found : [];
}
// "Grilled chicken" reads as "grilled chicken" mid-list; "BBQ tofu" keeps its capitals.
const lower = (name, i) => (i === 0 || /^[A-Z]{2}/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));
const joinNames = (names, start = 0) => names.map((name, i) => lower(name, i + start)).join(", ");

// The late night going on now, if any: today's, or last night's when it's
// past midnight and a hall is still open.
function lateNightNow() {
  if (!index) return null;
  const { date, minutes: now } = campusNow();
  for (const [day, at] of [[date, now], [shiftDate(date, -1), now + 1440]]) {
    const halls = (days[day] || { halls: {} }).halls;
    const open = index.halls
      .map(({ id, name }) => {
        const hall = halls[id];
        const meal = hall && hall.meals.find((m) => m.key === LATE);
        return meal ? { id, name, hall, meal } : null;
      })
      .filter(Boolean);
    if (!open.length) continue;
    const start = Math.min(...open.map((x) => span(x.meal)[0]));
    const end = Math.max(...open.map((x) => span(x.meal)[1]));
    if (at >= start && at < end) return { date: day, at, open };
  }
  return null;
}

let tonightHidden = false;

function renderTonight() {
  const box = $("tonight");
  const now = lateNightNow();
  if (!now || tonightHidden) {
    box.hidden = true;
    return;
  }
  const rows = now.open.map(({ id, name, hall, meal }) => {
    const [start, end] = span(meal);
    const state = now.at >= start && now.at < end ? `<span class="live">open now</span>` : `<span class="st">opens ${clock(meal.start)}</span>`;
    const all = foods(hall, meal);
    const breakfast = breakfastAt(hall, meal);
    let body;
    if (breakfast.length) {
      const rest = all.filter((n) => !breakfast.includes(n));
      body =
        `<p class="bk"><b>Breakfast tonight:</b> ${esc(joinNames(breakfast))}</p>` +
        (rest.length ? `<p>Also ${esc(joinNames(rest.slice(0, 6), 1))}${rest.length > 6 ? " and more" : ""}</p>` : "");
    } else {
      const lead = id === "maseeh" ? "No breakfast tonight. " : "";
      body = all.length ? `<p>${lead}${esc(joinNames(all.slice(0, 7)))}${all.length > 7 ? " and more" : ""}</p>` : `<p>${lead}Just the usual snacks and salad.</p>`;
    }
    return `<div class="tn"><header><b>${esc(name)}</b><span class="hrs">${hours(meal)}</span>${state}</header>${body}<button class="plain" data-tonight="${id}">Full menu</button></div>`;
  });
  box.innerHTML = `<header class="tnhead"><h2>Late night now</h2><button class="plain" data-tonight="hide">Hide</button></header>` + rows.join("");
  box.hidden = false;
}

// ------------------------------------------------------------------ views

const hallsToday = () => (days[state.date] || { halls: {} }).halls;

// Lunch and brunch run at the same time of day, so they share one tab.
const MIDDAY = "lunch-brunch";
const group = (key) => (key === "lunch" || key === "brunch" ? MIDDAY : key);
const inMeal = (meal) => group(meal.key) === state.meal;
// Meals only some halls serve: pick one and the hall list shrinks to those halls.
const NARROW = [LATE, MIDDAY];

// The meals served anywhere on the chosen day, earliest first.
function mealsOn(date) {
  const seen = new Map();
  for (const hall of Object.values((days[date] || { halls: {} }).halls)) {
    for (const meal of hall.meals) {
      const key = group(meal.key);
      const start = minutes(meal.start);
      const had = seen.get(key) || { key, labels: new Set(), start };
      had.labels.add(meal.label);
      had.start = Math.min(had.start, start);
      seen.set(key, had);
    }
  }
  return [...seen.values()]
    .map(({ key, labels, start }) => ({ key, start, label: labels.size > 1 ? [...labels].sort((a, b) => (a < b ? 1 : -1)).join("/") : [...labels][0] }))
    .sort((a, b) => a.start - b.start);
}

// Keeps the chosen meal when the day changes, or picks the one that matters
// now: the meal being served, else the next one, else dinner.
function settleMeal() {
  const meals = state.hall ? (hallsToday()[state.hall] || { meals: [] }).meals : mealsOn(state.date);
  if (!meals.length) return (state.meal = "");
  if (meals.some(inMeal)) return;
  if (state.date === campusNow().date) {
    const now = campusNow().minutes;
    const all = Object.values(hallsToday()).flatMap((h) => h.meals);
    const live = meals.find((m) => all.some((x) => group(x.key) === group(m.key) && span(x)[1] > now));
    if (live) return (state.meal = group(live.key));
  }
  state.meal = group((meals.find((m) => m.key === "dinner") || meals[meals.length - 1]).key);
}

function headsFor(hall, meal) {
  const all = meal.stations.flatMap((s) => s.dishes.map((d) => ({ dish: d, station: s.name }))).filter((x) => dishFits(hall, x.dish));
  const heads = all.filter((x) => x.dish.headline);
  if (heads.length) return { list: heads, rest: all.length - heads.length };
  // Nothing marked as a main (or none survive the filter): show what does fit.
  // At late night that means every food by name, so a lumped "Late night
  // special" doesn't hide what's in it.
  if (meal.key === LATE) {
    const breakfast = breakfastAt(hall, meal);
    const names = foods(hall, meal).filter((name) => !breakfast.includes(name));
    return { list: names.slice(0, 8).map((name) => ({ dish: { name, parts: [] }, station: "" })), rest: Math.max(0, names.length - 8) };
  }
  const fill = all.filter((x) => !["condiment", "beverage"].includes(x.dish.kind)).slice(0, 8);
  return { list: fill, rest: all.length - fill.length };
}

function sideBySide() {
  const halls = hallsToday();
  const rows = [];
  const without = [];
  for (const { id, name } of index.halls) {
    const hall = halls[id];
    const meal = hall && hall.meals.find(inMeal);
    if (!meal) {
      without.push(hall && hall.closed && hall.closed !== "Closed" ? `${name} (${hall.closed.toLowerCase()})` : name);
      continue;
    }
    const night = meal.key === LATE ? lateNightNow() : null;
    const live = night ? night.date === state.date && night.at >= span(meal)[0] && night.at < span(meal)[1] : state.date === campusNow().date && status(hall).meal === meal.key;
    const breakfast = breakfastAt(hall, meal);
    const { list, rest } = headsFor(hall, meal);
    const items = list.map((x) => `<li><span class="dn">${esc(x.dish.name)}</span>${dietTag(hall, x.dish)} <span class="st">${esc(x.station)}</span></li>`).join("");
    rows.push(
      `<section class="hall"><header><b>${esc(name)}</b><span class="hrs">${state.meal === MIDDAY ? esc(meal.label) + " · " : ""}${hours(meal)}</span>${live ? '<span class="live">open now</span>' : ""}</header>` +
        (breakfast.length ? `<p class="bk"><b>Breakfast tonight:</b> ${esc(joinNames(breakfast))}</p>` : "") +
        (items ? `<ul class="heads">${items}</ul>` : `<p class="also">Nothing here fits that filter.</p>`) +
        (items && rest > 0 ? `<p class="also more-count">and ${rest} more on the full menu${hall.stale ? " (not refreshed today)" : ""}</p>` : "") +
        `<button class="plain full" data-hall="${id}">Full menu</button>` +
        `</section>`,
    );
  }
  // Late night, and lunch on a weekday, are only at a couple of halls; no need to list the rest.
  if (without.length && !NARROW.includes(state.meal)) {
    const label = (mealsOn(state.date).find((m) => m.key === state.meal) || { label: "meal" }).label.toLowerCase();
    rows.push(`<section class="hall shut">No ${esc(label)} at ${esc(without.join(", "))}.</section>`);
  }
  return rows.join("") || `<div class="none">No menus posted for this day yet.</div>`;
}

function dishRow(hall, dish) {
  const cls = dish.headline ? "lead" : ["condiment", "beverage"].includes(dish.kind) ? "minor" : "";
  let extra = "";
  let clickable = false;
  if (dish.parts.length > 1) {
    const parts = dish.parts.map((p) => {
      const name = esc(p.name || (hall.items[p.id] || {}).n || "");
      return filtering() && !partFits(hall, p.id) ? `<s>${name}</s>` : name;
    });
    // A long list (the salad bar) starts folded to two lines; a tap opens it.
    const size = parts.length > 14 ? "long" : parts.length > 6 ? "mid" : "";
    extra = size ? `<button class="parts ${size}" aria-expanded="false">${parts.join(", ")}</button>` : `<div class="parts">${parts.join(", ")}</div>`;
  } else {
    const item = hall.items[dish.parts[0].id] || { t: [] };
    const has = item.t.filter((t) => ALLERGEN_NAMES[t]).map((t) => ALLERGEN_NAMES[t]);
    const lines = [];
    if (item.d) lines.push(esc(item.d));
    lines.push(has.length ? "Contains " + has.join(", ") : "No allergens flagged");
    extra = `<div class="more" hidden>${lines.join("<br>")}</div>`;
    clickable = true;
  }
  const name = `<span class="dn">${esc(dish.name)}</span>`;
  const note = dish.note ? ` <span class="st">${esc(dish.note)}</span>` : "";
  return `<li class="${cls}">${clickable ? `<button class="dish" aria-expanded="false">${name}</button>` : name}${dietTag(hall, dish)}${note}${extra}</li>`;
}

function oneHall() {
  const hall = hallsToday()[state.hall];
  if (!hall || hall.error) return `<div class="none">Couldn't read this hall's menu. <a href="${esc((hall || {}).url || index.source)}" target="_blank" rel="noopener">See it on MIT Dining</a>.</div>`;
  if (!hall.meals.length) return `<div class="none">${esc(hall.closed && hall.closed !== "Closed" ? hall.closed : "Closed this day")}.</div>`;
  const meal = hall.meals.find(inMeal);
  if (!meal) return `<div class="none">Not served here this day.</div>`;

  const stations = meal.stations
    .map((s) => ({ name: s.name, dishes: s.dishes.filter((d) => dishFits(hall, d)) }))
    .filter((s) => s.dishes.length)
    .map((s) => `<div class="station"><span>${esc(s.name)}</span><ul class="dishes">${s.dishes.map((d) => dishRow(hall, d)).join("")}</ul></div>`)
    .join("");

  // Standing bars, merged by station, with the filter applied to each item.
  const bars = new Map();
  for (const group of meal.staples) {
    const names = group.ids.filter((id) => !filtering() || partFits(hall, id)).map((id) => esc((hall.items[id] || {}).n || ""));
    if (!names.length) continue;
    const key = group.station.toLowerCase() === group.group.toLowerCase() ? group.station : `${group.station}: ${group.group.toLowerCase()}`;
    bars.set(key, (bars.get(key) || []).concat(names));
  }
  const always = bars.size
    ? `<details class="always"><summary>Always available (${[...bars.values()].reduce((n, list) => n + list.length, 0)})</summary><dl>` +
      [...bars].map(([key, names]) => `<dt>${esc(key)}</dt><dd>${names.join(", ")}</dd>`).join("") +
      `</dl></details>`
    : "";
  const sum = meal.summary && !filtering() ? `<p class="sum">${esc(meal.summary)}</p>` : "";
  const breakfast = breakfastAt(hall, meal);
  const bk = breakfast.length ? `<p class="bk sumbk"><b>Breakfast tonight:</b> ${esc(joinNames(breakfast))}</p>` : "";
  return `<p class="hours-m">${esc(meal.label)}, ${hours(meal)}</p>` + bk + sum + (stations || `<div class="none">Nothing on today's menu fits that filter.</div>`) + always;
}

function wholeWeek() {
  const rows = [];
  for (const date of index.dates) {
    const hall = ((days[date] || { halls: {} }).halls || {})[state.hall];
    if (!hall) continue;
    const meals = hall.meals.map((meal) => {
      const label = `<span>${esc(meal.label)} · ${hours(meal)}</span>`;
      const breakfast = breakfastAt(hall, meal);
      if (breakfast.length) return `<p>${label} <b class="bkw">Breakfast:</b> ${esc(joinNames(breakfast))}</p>`;
      const heads = meal.stations.flatMap((s) => s.dishes).filter((d) => d.headline && dishFits(hall, d));
      let text = !filtering() && meal.summary ? meal.summary : heads.slice(0, 5).map((d) => d.name).join(", ");
      if (!text && meal.key === LATE) text = joinNames(foods(hall, meal).slice(0, 5));
      return `<p>${label} ${esc(text || (filtering() ? "nothing marked for that filter" : "the usual bars"))}</p>`;
    });
    rows.push(`<div class="wday"><button class="plain" data-date="${date}">${dayLabel(date, "short")} <span class="st">${dayLabel(date, "date")}</span></button><div>${meals.join("") || `<p><span>${esc(hall.closed || "Closed")}</span></p>`}</div></div>`);
  }
  return rows.join("") || `<div class="none">No menus yet.</div>`;
}

// ----------------------------------------------------------------- render

function button(cls, attrs, pressed, html) {
  return `<button class="${cls}" ${attrs} aria-pressed="${pressed}">${html}</button>`;
}

function render() {
  if (!index) return;
  settleMeal();
  const today = campusNow().date;
  const hall = index.halls.find((h) => h.id === state.hall);

  $("days").innerHTML = index.dates.map((d) => button("pick", `data-date="${d}"`, d === state.date, `${dayLabel(d, "short")}<small>${dayLabel(d, "date")}</small>`)).join("");

  renderTonight();
  const halls = hallsToday();
  // At late night, and lunch/brunch, only the halls that serve it are worth picking.
  const narrow = NARROW.includes(state.meal) && state.view !== "week";
  const shown = index.halls.filter(({ id }) => !narrow || id === state.hall || (halls[id] && halls[id].meals.some(inMeal)));
  const mealLabel = (mealsOn(state.date).find((m) => m.key === state.meal) || { label: "" }).label;
  $("halls").innerHTML =
    `<li>${button("", 'data-hall=""', !state.hall, "All halls")}</li>` +
    shown
      .map(({ id, name }) => {
        const h = halls[id];
        const st = state.date === today ? status(h) : { text: h && h.meals.length ? "" : "closed" };
        return `<li>${button("", `data-hall="${id}"`, id === state.hall, `${esc(name)}<i class="${st.open ? "open" : ""}">${st.text}</i>`)}</li>`;
      })
      .join("");

  const dietChips = DIETS.map(([key, label]) => button("chip", `data-diet="${key}"`, key === state.diet, label)).join("");
  const avoidChips = AVOID.map(([key, label]) => button("chip", `data-avoid="${key}"`, state.avoid.has(key), label)).join("");
  $("diet").innerHTML = $("dietm").innerHTML = dietChips;
  $("avoid").innerHTML = $("avoidm").innerHTML = avoidChips;
  const active = (state.diet ? 1 : 0) + state.avoid.size;
  $("filtercount").textContent = active ? `Filters (${active} on)` : "Filters";

  // On a phone the day and the hall are two plain pickers.
  const option = (value, label, chosen) => `<option value="${value}"${chosen ? " selected" : ""}>${esc(label)}</option>`;
  const inWeek = Boolean(hall) && state.view === "week";
  $("dayselect").innerHTML =
    index.dates.map((d) => option(d, d === today || dayLabel(d, "short") === "Tomorrow" ? dayLabel(d, "short") : `${dayLabel(d, "short")}, ${dayLabel(d, "date")}`, !inWeek && d === state.date)).join("") + (hall ? option("week", "Whole week", inWeek) : "");
  $("hallselect").innerHTML =
    option("", narrow ? `All ${mealLabel.toLowerCase()}` : "All halls", !state.hall) +
    shown
      .map(({ id, name }) => {
        const h = halls[id];
        const shut = state.date === today ? !status(h).open && status(h).text === "closed" : !(h && h.meals.length);
        return option(id, shut ? `${name} (closed)` : name, id === state.hall);
      })
      .join("");

  const week = hall && state.view === "week";
  const meals = hall ? (halls[state.hall] || { meals: [] }).meals : mealsOn(state.date);
  const toggle = hall ? `<span class="side">${button("pick", 'data-view="day"', !week, "Day")}${button("pick", 'data-view="week"', week, "Week")}</span>` : "";
  $("meals").innerHTML = (week ? "" : meals.map((m) => button("pick", `data-meal="${group(m.key)}"`, inMeal(m), esc(m.label))).join("")) + toggle;
  $("meals").hidden = !meals.length && !hall;

  const meal = hall && !week ? (halls[state.hall] || { meals: [] }).meals.find(inMeal) : null;
  $("title").innerHTML = `${esc(hall ? hall.name : "All halls")}<span class="hrs">${week ? "This week" : dayLabel(state.date)}${meal ? " · " + hours(meal) : ""}</span>`;
  $("view").innerHTML = !hall ? sideBySide() : week ? wholeWeek() : oneHall();

  // On a phone the day and hall lists scroll sideways; keep the chosen one in view.
  for (const strip of [$("days"), $("halls")]) {
    const chosen = strip.querySelector('[aria-pressed="true"]');
    if (!chosen || strip.scrollWidth <= strip.clientWidth) continue;
    const box = chosen.getBoundingClientRect();
    const frame = strip.getBoundingClientRect();
    if (box.left < frame.left || box.right > frame.right) strip.scrollLeft += box.left - frame.left - 12;
  }

  const params = new URLSearchParams();
  if (state.date !== today) params.set("d", state.date);
  if (state.hall) params.set("h", state.hall);
  if (state.meal) params.set("m", state.meal);
  if (week) params.set("v", "week");
  if (state.diet) params.set("only", state.diet);
  if (state.avoid.size) params.set("no", [...state.avoid].join(","));
  const hash = params.toString();
  history.replaceState(null, "", hash ? "#" + hash : location.pathname + location.search);
}

function readHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  state.date = index.dates.includes(params.get("d")) ? params.get("d") : "";
  state.hall = index.halls.some((h) => h.id === params.get("h")) ? params.get("h") : "";
  state.meal = group(params.get("m") || "");
  state.view = params.get("v") === "week" ? "week" : "day";
  state.diet = DIETS.some(([key]) => key === params.get("only")) ? params.get("only") : "";
  state.avoid = new Set((params.get("no") || "").split(",").filter((key) => AVOID.some(([k]) => k === key)));
  if (!state.date) {
    const today = campusNow().date;
    state.date = index.dates.includes(today) ? today : index.dates.find((d) => d > today) || index.dates[index.dates.length - 1];
  }
}

document.addEventListener("click", (event) => {
  const el = event.target.closest("button");
  if (!el) return;
  const d = el.dataset;
  if (el.classList.contains("parts")) {
    el.setAttribute("aria-expanded", String(el.classList.toggle("open")));
    return;
  }
  if (el.classList.contains("dish")) {
    const more = el.parentElement.querySelector(".more");
    more.hidden = !more.hidden;
    el.setAttribute("aria-expanded", String(!more.hidden));
    return;
  }
  if ("tonight" in d) {
    if (d.tonight === "hide") {
      tonightHidden = true;
      sessionStorage.setItem("tonightHidden", campusNow().date);
    } else {
      const now = lateNightNow();
      if (now) state.date = now.date;
      state.hall = d.tonight;
      state.meal = LATE;
      state.view = "day";
      render();
      $("view").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
  } else if ("date" in d) {
    state.date = d.date;
    state.view = "day";
  } else if ("hall" in d) {
    state.hall = d.hall;
    state.view = "day";
  } else if ("meal" in d) state.meal = d.meal;
  else if ("view" in d) state.view = d.view;
  else if ("diet" in d) state.diet = d.diet;
  else if ("avoid" in d) state.avoid.has(d.avoid) ? state.avoid.delete(d.avoid) : state.avoid.add(d.avoid);
  else return;
  render();
});

// -------------------------------------------------------------------- ask

let waiting = "";

// Answers are plain text with the odd **bold**; anything else is shown as typed.
const format = (text) => esc(text).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");

async function send(question) {
  if (!index) return;
  if (!canAsk()) {
    waiting = question;
    $("keybox").hidden = false;
    $("keyin").focus();
    return;
  }
  $("keybox").hidden = true;
  $("chat").hidden = false;
  $("tries").hidden = true;
  const turn = document.createElement("div");
  turn.className = "turn";
  turn.innerHTML = `<div class="q">${esc(question)}</div><div class="a wait">Reading the menus...</div>`;
  $("turns").append(turn);
  const answer = turn.querySelector(".a");
  $("askgo").disabled = true;
  $("askq").value = "";
  try {
    const text = await ask(question, { index, days }, (soFar) => {
      answer.className = "a";
      answer.innerHTML = format(soFar);
    });
    answer.className = "a";
    answer.innerHTML = format(text || "Claude didn't have anything to say to that.");
  } catch (err) {
    answer.className = "a bad";
    answer.textContent = err instanceof AskError ? err.message : "Something went wrong.";
    if (err.badKey) forgetKey();
    if (err.badKey || err.needKey) {
      waiting = question;
      $("keybox").hidden = false;
    }
  } finally {
    $("askgo").disabled = false;
    $("forget").hidden = !hasKey();
  }
}

$("askform").addEventListener("submit", (event) => {
  event.preventDefault();
  const question = $("askq").value.trim();
  if (question && !$("askgo").disabled) send(question);
});
$("keyform").addEventListener("submit", (event) => {
  event.preventDefault();
  const key = $("keyin").value.trim();
  if (!key) return;
  saveKey(key);
  $("keyin").value = "";
  $("keybox").hidden = true;
  if (waiting) send(waiting);
  waiting = "";
});
$("tries").innerHTML = TRIES.map((q) => `<button class="chip" type="button">${esc(q)}</button>`).join("");
$("tries").addEventListener("click", (event) => {
  const chip = event.target.closest(".chip");
  if (chip) send(chip.textContent);
});
$("clear").addEventListener("click", () => {
  resetChat();
  $("turns").innerHTML = "";
  $("chat").hidden = true;
  $("tries").hidden = false;
});
$("forget").addEventListener("click", () => {
  forgetKey();
  $("forget").hidden = true;
});
$("dayselect").addEventListener("change", (event) => {
  if (event.target.value === "week") state.view = "week";
  else {
    state.date = event.target.value;
    state.view = "day";
  }
  render();
});
$("hallselect").addEventListener("change", (event) => {
  state.hall = event.target.value;
  state.view = "day";
  render();
});

// ------------------------------------------------------------------- load

async function getJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(path + " " + res.status);
  return res.json();
}

async function load() {
  try {
    index = await getJson("data/index.json");
  } catch {
    $("view").innerHTML = `<div class="none">Couldn't load the menus. <a href="https://mit.cafebonappetit.com/" target="_blank" rel="noopener">MIT Dining's own site</a> has them.</div>`;
    return;
  }
  const chosen = Boolean(location.hash.slice(1));
  readHash();
  tonightHidden = sessionStorage.getItem("tonightHidden") === campusNow().date;
  // The chosen day first, so the page fills in quickly; the rest follow.
  // Yesterday comes too when it's listed, for a late night that runs past
  // midnight.
  const first = [state.date, shiftDate(campusNow().date, -1)].filter((d, i) => i === 0 || (index.dates.includes(d) && d !== state.date));
  await Promise.all(first.map(async (d) => (days[d] = await getJson(`data/days/${d}.json`).catch(() => null))));
  // Opened during late night with nothing picked: go straight to it.
  const night = lateNightNow();
  if (night && !chosen) {
    state.date = night.date;
    state.meal = LATE;
  }
  render();
  await Promise.all(
    index.dates.filter((d) => !(d in days)).map(async (d) => {
      days[d] = await getJson(`data/days/${d}.json`).catch(() => null);
    }),
  );
  render();

  const made = new Date(index.generated);
  const when = made.toLocaleString("en-US", { timeZone: TIMEZONE, weekday: "short", hour: "numeric", minute: "2-digit" }).replace(/ ?([AP])M/, (_, half) => " " + half.toLowerCase() + "m");
  const old = Date.now() - made > 36 * 3600e3;
  $("fresh").textContent = `Updated ${when}`;
  if (old) $("foot").textContent = `These menus were last refreshed ${when} and may be out of date.`;
}

window.addEventListener("hashchange", () => {
  if (index) {
    readHash();
    render();
  }
});
// Keeps "open now" honest on a page left open.
setInterval(() => {
  const reading = document.querySelector(".more:not([hidden]), details[open]");
  if (index && !reading) render();
}, 5 * 60e3);
load();
