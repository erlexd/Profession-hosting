/* Profession Hosting – static site that renders docs/data/profile.json. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const STORAGE_KEY = "profession-hosting:v1";
  const WHISPER_LIMIT = 240; // WoW chat messages are capped at 255 characters.

  const CLASS_COLORS = {
    WARRIOR: "#C69B6D", PALADIN: "#F48CBA", HUNTER: "#AAD372", ROGUE: "#FFF468", PRIEST: "#FFFFFF",
    SHAMAN: "#0070DD", MAGE: "#3FC7EB", WARLOCK: "#8788EE", DRUID: "#FF7C0A", DEATHKNIGHT: "#C41E3A",
    MONK: "#00FF98", DEMONHUNTER: "#A330C9", EVOKER: "#33937F",
  };
  const DIFFICULTY = {
    optimal: "Orange: always gives a skill point",
    medium: "Yellow: usually gives a skill point",
    easy: "Green: sometimes gives a skill point",
    trivial: "Grey: no skill points",
  };

  const GATHERING = ["Mining", "Herbalism", "Skinning", "Fishing"];

  const state = {
    config: {},
    data: null,
    charIndex: 0,
    prof: null,
    filter: "all",
    query: "",
    basket: [],
    name: "",
    note: "",
  };

  // ---------------------------------------------------------------- utils
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function money(copper) {
    if (!copper) return "";
    const g = Math.floor(copper / 10000), s = Math.floor((copper % 10000) / 100), c = copper % 100;
    return [g && `${g}g`, s && `${s}s`, c && `${c}c`].filter(Boolean).join(" ");
  }

  function ago(ts) {
    if (!ts) return "";
    const sec = Math.max(0, Date.now() / 1000 - ts);
    const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
    for (const [u, n] of units) {
      const v = Math.floor(sec / n);
      if (v >= 1) return `${v} ${u}${v > 1 ? "s" : ""} ago`;
    }
    return "just now";
  }

  const fmtDate = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : "");

  function wowheadUrl(type, id) {
    const wh = state.config.wowhead || {};
    if (!wh.enabled || !id) return null;
    return `${(wh.base || "https://www.wowhead.com/classic").replace(/\/$/, "")}/${type}=${id}`;
  }

  function recipeLink(r) {
    const url = r.itemId ? wowheadUrl("item", r.itemId) : wowheadUrl("spell", r.spellId);
    const name = esc(r.name);
    return url ? `<a class="r-name" href="${esc(url)}" target="_blank" rel="noopener">${name}</a>` : `<span class="r-name">${name}</span>`;
  }

  function reagentLink(g) {
    const label = esc(g.name || (g.itemId ? `Item #${g.itemId}` : "Unknown"));
    const url = wowheadUrl("item", g.itemId);
    return url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : label;
  }

  function groupOf(r) {
    if (r.category) return r.category;
    const m = /^Enchant (.+?) - /.exec(r.name || "");
    if (m) return m[1];
    if (/^Transmute/.test(r.name || "")) return "Transmutes";
    return "Other";
  }

  const isEnchant = (r) => /^Enchant /.test(r.name || "");
  const isMissing = (r) => r.learned === false;

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      state.basket = Array.isArray(saved.basket) ? saved.basket : [];
      state.name = saved.name || "";
      state.note = saved.note || "";
    } catch { /* storage unavailable: start empty */ }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ basket: state.basket, name: state.name, note: state.note }));
    } catch { /* ignore */ }
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 1800);
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
    }
    toast("Copied!");
  }

  // ---------------------------------------------------------------- data
  const chars = () => (state.data && state.data.characters) || [];
  const currentChar = () => chars()[state.charIndex] || null;
  const professions = () => (currentChar() ? currentChar().professions || [] : []);
  const currentProf = () => professions().find((p) => p.name === state.prof) || professions()[0] || null;
  const charKey = (c) => `${c.name}-${c.realm}`;

  async function fetchJson(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.json();
  }

  // Optional static recipe lists (config.recipeDatabases) fill in recipes that
  // the game didn't report as unlearned.
  async function mergeRecipeDatabases() {
    const dbs = state.config.recipeDatabases || {};
    for (const [profName, url] of Object.entries(dbs)) {
      let list;
      try { list = await fetchJson(url); } catch (e) { console.warn("Recipe database failed:", e); continue; }
      for (const c of chars()) {
        const prof = (c.professions || []).find((p) => p.name === profName);
        if (!prof) continue;
        const have = new Set(prof.recipes.map((r) => r.name));
        for (const r of list) {
          if (r && r.name && !have.has(r.name)) prof.recipes.push({ ...r, learned: false, reagents: r.reagents || [] });
        }
      }
    }
  }

  // ---------------------------------------------------------------- hash state
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const c = parseInt(h.get("c"), 10);
    if (!Number.isNaN(c) && chars()[c]) state.charIndex = c;
    if (h.get("p")) state.prof = h.get("p");
    if (["all", "known", "missing"].includes(h.get("f"))) state.filter = h.get("f");
    state.query = h.get("q") || "";
  }

  function writeHash() {
    const h = new URLSearchParams();
    if (state.charIndex) h.set("c", state.charIndex);
    if (currentProf()) h.set("p", currentProf().name);
    if (state.filter !== "all") h.set("f", state.filter);
    if (state.query) h.set("q", state.query);
    const s = h.toString();
    history.replaceState(null, "", s ? `#${s}` : location.pathname + location.search);
  }

  // ---------------------------------------------------------------- render: header + professions
  function renderHeader() {
    const cfg = state.config;
    if (cfg.siteTitle) { $("#site-title").textContent = cfg.siteTitle; document.title = cfg.siteTitle; }
    $("#tagline").textContent = cfg.tagline || "";
    $("#sample-banner").hidden = !state.data.sample;

    const c = currentChar();
    const card = $("#char-card");
    if (!c) { card.hidden = true; return; }
    const color = CLASS_COLORS[c.classFile] || "var(--gold)";
    const options = chars().length > 1
      ? `<select id="char-select" aria-label="Character">${chars().map((x, i) => `<option value="${i}" ${i === state.charIndex ? "selected" : ""}>${esc(x.name)} – ${esc(x.realm)}</option>`).join("")}</select>`
      : "";
    card.innerHTML = `
      <div class="crest" style="color:${color}">${esc((c.name || "?").charAt(0))}</div>
      <div>
        <div class="name" style="color:${color}">${esc(c.name)} ${options}</div>
        <div class="sub">${[c.level && `Level ${c.level}`, c.race, c.class].filter(Boolean).map(esc).join(" ")} · ${esc(c.realm || "")}${c.faction ? ` · ${esc(c.faction)}` : ""}</div>
        <div class="sub" title="${esc(fmtDate(c.updatedAt))}">Updated ${esc(ago(c.updatedAt || state.data.exportedAt))}</div>
      </div>`;
    const sel = $("#char-select");
    if (sel) sel.addEventListener("change", () => { state.charIndex = +sel.value; state.prof = null; render(); });
    $("#footer-updated").textContent = state.data.exportedAt ? `Last export: ${fmtDate(state.data.exportedAt)}.` : "";
  }

  function renderProfList() {
    const cur = currentProf();
    $("#prof-list").innerHTML = professions().map((p) => {
      const recipes = p.recipes || [];
      const known = recipes.filter((r) => !isMissing(r)).length;
      const missing = recipes.length - known;
      const pct = p.maxSkill ? Math.min(100, Math.round(((p.skill || 0) / p.maxSkill) * 100)) : 0;
      const meta = recipes.length ? `${known} recipes${missing ? ` · ${missing} to learn` : ""}` : (GATHERING.includes(p.name) ? "Gathering" : "No recipes recorded");
      return `<button type="button" class="prof-btn" data-prof="${esc(p.name)}" aria-current="${cur && cur.name === p.name && !state.query}">
        <div class="row"><span class="pname">${esc(p.name)}</span><span class="lvl">${esc(p.skill ?? "?")} / ${esc(p.maxSkill ?? "?")}</span></div>
        <div class="bar"><span style="width:${pct}%"></span></div>
        <div class="meta">${esc(meta)}</div>
      </button>`;
    }).join("");
  }

  // ---------------------------------------------------------------- render: recipes
  function matches(r, q) {
    if (!q) return true;
    if ((r.name || "").toLowerCase().includes(q)) return true;
    if ((r.category || "").toLowerCase().includes(q)) return true;
    return (r.reagents || []).some((g) => (g.name || "").toLowerCase().includes(q));
  }

  function basketKey(prof, r) {
    const c = currentChar();
    return `${charKey(c)}|${prof.name}|${r.name}`;
  }

  function recipeRow(prof, r) {
    const missing = isMissing(r);
    const diff = missing ? "none" : (r.difficulty in DIFFICULTY ? r.difficulty : "trivial");
    const made = r.numMade ? `<span class="badge">makes ${r.numMade}${r.numMadeMax ? `–${r.numMadeMax}` : ""}</span>` : "";
    const reagents = (r.reagents || []).length
      ? `<div class="r-sub">${r.reagents.map((g) => `${esc(g.count || 1)}× ${reagentLink(g)}`).join(" · ")}</div>` : "";
    const src = [];
    if (missing) {
      if (r.source) src.push(`<b>Source:</b> ${esc(r.source)}`);
      if (r.minSkill) src.push(`<b>Requires</b> ${esc(prof.name)} ${esc(r.minSkill)}`);
      if (r.cost) src.push(`<b>Trainer cost</b> ${esc(money(r.cost))}`);
    }
    const key = basketKey(prof, r);
    const inBasket = state.basket.some((b) => b.key === key);
    const label = missing
      ? (inBasket ? "✓ On wishlist" : "Ask to learn")
      : (inBasket ? "✓ Requested" : (isEnchant(r) ? "Request enchant" : "Request"));
    return `<div class="recipe${missing ? " missing" : ""}">
      <span class="dot ${diff}" title="${esc(missing ? "Not learned yet" : DIFFICULTY[diff])}"></span>
      <div>
        <div>${recipeLink(r)}${made}${missing ? '<span class="badge">not learned</span>' : ""}</div>
        ${reagents}
        ${src.length ? `<div class="r-source">${src.join(" · ")}</div>` : ""}
      </div>
      <button type="button" class="req-btn${missing ? " secondary" : ""}${inBasket ? " added" : ""}" data-key="${esc(key)}" data-prof="${esc(prof.name)}" data-recipe="${esc(r.name)}">${label}</button>
    </div>`;
  }

  function groupedRows(prof, list) {
    const groups = new Map();
    for (const r of list) {
      const g = groupOf(r);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(r);
    }
    const names = [...groups.keys()].sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b));
    return names.map((g) => {
      const rows = groups.get(g).sort((a, b) => (a.minSkill || 0) - (b.minSkill || 0) || a.name.localeCompare(b.name));
      return `${names.length > 1 ? `<div class="group-title">${esc(g)}</div>` : ""}<div class="recipes">${rows.map((r) => recipeRow(prof, r)).join("")}</div>`;
    }).join("");
  }

  function section(title, count, body) {
    return `<h3 class="section-title">${esc(title)} <span class="n">${count}</span></h3>${body}`;
  }

  function renderFilterCounts(all) {
    const known = all.filter((r) => !isMissing(r)).length;
    const counts = { all: all.length, known, missing: all.length - known };
    for (const btn of document.querySelectorAll("#filter button")) {
      const f = btn.dataset.filter;
      btn.setAttribute("aria-pressed", String(f === state.filter));
      const label = { all: "All", known: "Can craft", missing: "Not learned" }[f];
      btn.innerHTML = `${label}<span class="n">${counts[f]}</span>`;
    }
  }

  function applyFilter(list) {
    if (state.filter === "known") return list.filter((r) => !isMissing(r));
    if (state.filter === "missing") return list.filter(isMissing);
    return list;
  }

  function renderRecipes() {
    const head = $("#prof-head"), out = $("#recipes");
    const q = state.query.trim().toLowerCase();

    if (!professions().length) {
      head.innerHTML = "";
      out.innerHTML = `<div class="empty">No professions recorded for this character yet.</div>`;
      renderFilterCounts([]);
      return;
    }

    // Searching looks through every profession of the character.
    if (q) {
      const hits = professions().map((p) => ({ p, list: (p.recipes || []).filter((r) => matches(r, q)) }));
      renderFilterCounts(hits.flatMap((h) => h.list));
      head.innerHTML = `<div class="prof-head"><h2>Results for “${esc(state.query.trim())}”</h2></div>`;
      const body = hits
        .map(({ p, list }) => ({ p, list: applyFilter(list) }))
        .filter(({ list }) => list.length)
        .map(({ p, list }) => section(p.name, list.length, groupedRows(p, list)))
        .join("");
      out.innerHTML = body || `<div class="empty">No recipes match “${esc(state.query.trim())}”.</div>`;
      return;
    }

    const prof = currentProf();
    const all = prof.recipes || [];
    renderFilterCounts(all);
    head.innerHTML = `<div class="prof-head">
        <h2>${esc(prof.name)} <span class="muted" style="font-family:var(--font);font-size:15px">${esc(prof.skill ?? "?")} / ${esc(prof.maxSkill ?? "?")}</span></h2>
        <div class="legend">${Object.keys(DIFFICULTY).map((d) => `<span title="${esc(DIFFICULTY[d])}"><span class="dot ${d}"></span>${d === "optimal" ? "orange" : d === "medium" ? "yellow" : d === "easy" ? "green" : "grey"}</span>`).join("")}</div>
      </div>`;

    if (!all.length) {
      out.innerHTML = `<div class="notice">${esc(prof.name)} has no recipes to request${GATHERING.includes(prof.name) ? " – it's a gathering profession. Ask me if you need materials!" : ". Open this profession's window in game and export again to list them."}</div>`;
      return;
    }

    const list = applyFilter(all);
    const known = list.filter((r) => !isMissing(r));
    const missing = list.filter(isMissing);
    let html = "";
    if (known.length) html += section("Can craft", known.length, groupedRows(prof, known));
    if (missing.length) {
      html += section("Not learned yet", missing.length,
        `<p class="muted small">Have the recipe, or want me to pick it up? Add it to your wishlist and I'll look into learning it.</p>${groupedRows(prof, missing)}`);
    }
    if (!html) html = `<div class="empty">Nothing here with this filter.</div>`;
    if (prof.partial) html += `<div class="notice">Some categories were collapsed in game when this was exported, so a few recipes may be missing.</div>`;
    out.innerHTML = html;
  }

  // ---------------------------------------------------------------- basket
  function findRecipe(profName, recipeName) {
    const prof = professions().find((p) => p.name === profName);
    const r = prof && (prof.recipes || []).find((x) => x.name === recipeName);
    return { prof, r };
  }

  function toggleRequest(btn) {
    const key = btn.dataset.key;
    const i = state.basket.findIndex((b) => b.key === key);
    if (i >= 0) {
      state.basket.splice(i, 1);
    } else {
      const { r } = findRecipe(btn.dataset.prof, btn.dataset.recipe);
      if (!r) return;
      state.basket.push({
        key,
        prof: btn.dataset.prof,
        name: r.name,
        kind: isMissing(r) ? "learn" : "craft",
        qty: 1,
        reagents: (r.reagents || []).map((g) => ({ name: g.name || `Item #${g.itemId}`, itemId: g.itemId, count: g.count || 1 })),
      });
      const fab = $("#basket-btn");
      fab.classList.remove("bump");
      void fab.offsetWidth;
      fab.classList.add("bump");
    }
    save();
    renderRecipes();
    renderBasket();
    refreshTooltips();
  }

  function whisperTarget() {
    const c = currentChar();
    return (state.config.whisperTarget || (c && c.name) || "").trim();
  }

  function requestSentences() {
    const crafts = state.basket.filter((b) => b.kind === "craft");
    const learn = state.basket.filter((b) => b.kind === "learn");
    const parts = [];
    const who = state.name.trim();
    parts.push(who ? `Hi, ${who} here!` : "Hi!");
    if (crafts.length) parts.push(`Could you craft: ${crafts.map((b) => `${b.qty > 1 ? `${b.qty}x ` : ""}${b.name}`).join(", ")}.`);
    if (learn.length) parts.push(`Would you learn: ${learn.map((b) => b.name).join(", ")}?`);
    if (state.note.trim()) parts.push(state.note.trim().replace(/\s+/g, " "));
    return parts;
  }

  // Splits the message into chat-sized lines, breaking at commas/spaces.
  function splitChat(text, limit) {
    const lines = [];
    let rest = text;
    while (rest.length > limit) {
      let cut = rest.lastIndexOf(", ", limit);
      if (cut < limit * 0.5) cut = rest.lastIndexOf(" ", limit);
      if (cut <= 0) cut = limit;
      lines.push(rest.slice(0, cut + (rest[cut] === "," ? 1 : 0)).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) lines.push(rest);
    return lines;
  }

  function materials() {
    const totals = new Map();
    for (const b of state.basket) {
      if (b.kind !== "craft") continue;
      for (const g of b.reagents || []) {
        const k = g.itemId || g.name;
        const cur = totals.get(k) || { ...g, count: 0 };
        cur.count += (g.count || 1) * b.qty;
        totals.set(k, cur);
      }
    }
    return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function plainText() {
    const lines = [];
    const crafts = state.basket.filter((b) => b.kind === "craft");
    const learn = state.basket.filter((b) => b.kind === "learn");
    const c = currentChar();
    lines.push(`Request for ${c ? `${c.name} (${c.realm})` : "you"}${state.name.trim() ? ` from ${state.name.trim()}` : ""}`);
    if (crafts.length) { lines.push("", "Crafts:"); crafts.forEach((b) => lines.push(`- ${b.qty}x ${b.name} (${b.prof})`)); }
    if (learn.length) { lines.push("", "Please learn:"); learn.forEach((b) => lines.push(`- ${b.name} (${b.prof})`)); }
    const mats = materials();
    if (mats.length) { lines.push("", "Materials needed:"); mats.forEach((m) => lines.push(`- ${m.count}x ${m.name}`)); }
    if (state.note.trim()) lines.push("", `Note: ${state.note.trim()}`);
    return lines.join("\n");
  }

  function githubUrl() {
    const repo = (state.config.githubRepo || "").trim();
    if (!repo || !state.basket.length) return null;
    const c = currentChar();
    const crafts = state.basket.filter((b) => b.kind === "craft");
    const learn = state.basket.filter((b) => b.kind === "learn");
    const title = `Request: ${state.basket.slice(0, 3).map((b) => b.name).join(", ")}${state.basket.length > 3 ? ` +${state.basket.length - 3} more` : ""}`;
    const md = [];
    md.push(`**Requested by:** ${state.name.trim() || "_(add your character name)_"}`);
    if (c) md.push(`**Crafter:** ${c.name} – ${c.realm}`);
    if (crafts.length) { md.push("", "### Crafts"); crafts.forEach((b) => md.push(`- [ ] ${b.qty}× ${b.name} _(${b.prof})_`)); }
    if (learn.length) { md.push("", "### Please learn"); learn.forEach((b) => md.push(`- [ ] ${b.name} _(${b.prof})_`)); }
    const mats = materials();
    if (mats.length) { md.push("", "### Materials"); mats.forEach((m) => md.push(`- ${m.count}× ${m.name}`)); }
    if (state.note.trim()) md.push("", "### Note", state.note.trim());
    const params = new URLSearchParams({ title, body: md.join("\n"), labels: "request" });
    return `https://github.com/${repo}/issues/new?${params}`;
  }

  function renderBasket() {
    const n = state.basket.length;
    $("#basket-count").textContent = n;
    $("#basket-empty").hidden = n > 0;
    $("#request-form").hidden = n === 0;

    $("#basket-items").innerHTML = state.basket.map((b, i) => `
      <li>
        <div><div class="bi-name">${esc(b.name)}</div><div class="bi-kind">${b.kind === "learn" ? "Please learn" : "Craft"} · ${esc(b.prof)}</div></div>
        ${b.kind === "craft"
          ? `<span class="qty"><button type="button" data-qty="-1" data-i="${i}" aria-label="Less">−</button><span>${b.qty}</span><button type="button" data-qty="1" data-i="${i}" aria-label="More">+</button></span>`
          : "<span></span>"}
        <button type="button" class="remove" data-remove="${i}" aria-label="Remove ${esc(b.name)}">✕</button>
      </li>`).join("");

    const mats = materials();
    $("#mats").hidden = mats.length === 0;
    $("#mats-list").innerHTML = mats.map((m) => `<li><b>${m.count}×</b> ${reagentLink(m)}</li>`).join("");

    if (!n) return;
    const target = whisperTarget();
    const message = requestSentences().join(" ");
    const lines = splitChat(message, WHISPER_LIMIT - target.length);
    $("#whisper-box").innerHTML = lines.map((l, i) => `
      <div class="whisper-line">
        <code>/w ${esc(target)} ${esc(l)}</code>
        <button type="button" class="btn${i === 0 ? " primary" : ""}" data-copy-line="${i}">${lines.length > 1 ? `Copy ${i + 1}/${lines.length}` : "Copy whisper"}</button>
      </div>`).join("");
    $("#whisper-box").dataset.lines = JSON.stringify(lines.map((l) => `/w ${target} ${l}`));

    const gh = githubUrl();
    $("#gh-issue").hidden = !gh;
    if (gh) $("#gh-issue").href = gh;

    const extra = [];
    if (state.config.discord) extra.push(`Discord: <strong>${esc(state.config.discord)}</strong>`);
    extra.push(`Paste the whisper in game while ${esc(target)} is online${state.config.githubRepo ? ", or post it on GitHub (needs a free account) so it waits for me" : ""}.`);
    $("#contact-extra").innerHTML = extra.join("<br>");
  }

  function openDrawer(open) {
    $("#drawer").classList.toggle("open", open);
    $("#drawer").setAttribute("aria-hidden", String(!open));
    $("#drawer-backdrop").hidden = !open;
    $("#basket-btn").setAttribute("aria-expanded", String(open));
    if (open) { renderBasket(); refreshTooltips(); $("#drawer-close").focus(); }
  }

  // ---------------------------------------------------------------- wowhead
  function setupTooltips() {
    const wh = state.config.wowhead || {};
    if (!wh.enabled || !wh.tooltips) return;
    window.whTooltips = { colorLinks: true, iconizeLinks: true, renameLinks: false, iconSize: "small" };
    const s = document.createElement("script");
    s.src = "https://wow.zamimg.com/js/tooltips.js";
    s.async = true;
    document.head.appendChild(s);
  }

  function refreshTooltips() {
    try { window.$WowheadPower && window.$WowheadPower.refreshLinks(); } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------- wiring
  function render() {
    if (!professions().some((p) => p.name === state.prof)) state.prof = professions()[0] ? professions()[0].name : null;
    renderHeader();
    renderProfList();
    renderRecipes();
    renderBasket();
    writeHash();
    refreshTooltips();
  }

  function bind() {
    $("#prof-list").addEventListener("click", (e) => {
      const btn = e.target.closest(".prof-btn");
      if (!btn) return;
      state.prof = btn.dataset.prof;
      state.query = "";
      $("#search").value = "";
      render();
      if (window.innerWidth <= 820) $("#prof-head").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    let searchTimer;
    $("#search").addEventListener("input", (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.query = e.target.value; renderProfList(); renderRecipes(); writeHash(); refreshTooltips(); }, 120);
    });

    $("#filter").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-filter]");
      if (!btn) return;
      state.filter = btn.dataset.filter;
      renderRecipes();
      writeHash();
      refreshTooltips();
    });

    $("#recipes").addEventListener("click", (e) => {
      const btn = e.target.closest(".req-btn");
      if (btn) toggleRequest(btn);
    });

    $("#basket-btn").addEventListener("click", () => openDrawer(true));
    $("#drawer-close").addEventListener("click", () => openDrawer(false));
    $("#drawer-backdrop").addEventListener("click", () => openDrawer(false));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") openDrawer(false); });

    $("#basket-items").addEventListener("click", (e) => {
      const q = e.target.closest("[data-qty]");
      const rm = e.target.closest("[data-remove]");
      if (q) {
        const b = state.basket[+q.dataset.i];
        b.qty = Math.max(1, Math.min(99, b.qty + +q.dataset.qty));
      } else if (rm) {
        state.basket.splice(+rm.dataset.remove, 1);
        renderRecipes();
      } else return;
      save();
      renderBasket();
      refreshTooltips();
    });

    $("#req-name").value = state.name;
    $("#req-note").value = state.note;
    $("#req-name").addEventListener("input", (e) => { state.name = e.target.value; save(); renderBasket(); });
    $("#req-note").addEventListener("input", (e) => { state.note = e.target.value; save(); renderBasket(); });

    $("#whisper-box").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-copy-line]");
      if (!btn) return;
      const lines = JSON.parse($("#whisper-box").dataset.lines || "[]");
      copy(lines[+btn.dataset.copyLine] || "");
    });
    $("#copy-text").addEventListener("click", () => copy(plainText()));
    $("#clear-basket").addEventListener("click", () => {
      state.basket = [];
      save();
      renderBasket();
      renderRecipes();
    });
  }

  async function init() {
    load();
    try {
      state.config = await fetchJson("config.json");
    } catch (e) {
      console.warn("config.json missing, using defaults", e);
      state.config = { wowhead: { enabled: true, tooltips: true } };
    }
    try {
      state.data = await fetchJson("data/profile.json");
    } catch (e) {
      $("#recipes").innerHTML = `<div class="empty">No profession data published yet.<br><span class="small">Type <code>/ph</code> in game and save the export as <code>docs/data/profile.json</code>.</span></div>`;
      console.error(e);
      return;
    }
    await mergeRecipeDatabases();
    readHash();
    $("#search").value = state.query;
    setupTooltips();
    bind();
    render();
  }

  init();
})();
