/* Profession Hosting – static site that renders docs/data/profile.json. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const STORAGE_KEY = "profession-hosting:v1";
  const KEYS_KEY = "profession-hosting:edit-keys";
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
    view: "recipes",
    dir: { realm: "", prof: "", query: "" },
    upload: { data: null },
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
  const classColor = (c) => CLASS_COLORS[c && c.classFile] || "var(--gold)";
  const realmSlug = (r) => String(r || "").toLowerCase().replace(/'/g, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // config.armoryUrl, e.g. "https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/{realmSlug}/{nameLower}"
  function armoryUrl(c) {
    const t = state.config.armoryUrl;
    if (!t || !c) return null;
    return t.replace(/\{name\}/g, encodeURIComponent(c.name || ""))
      .replace(/\{nameLower\}/g, encodeURIComponent((c.name || "").toLowerCase()))
      .replace(/\{realm\}/g, encodeURIComponent(c.realm || ""))
      .replace(/\{realmSlug\}/g, realmSlug(c.realm));
  }

  // Combines characters from several exports (addon files, Battle.net sync).
  // The same character in two files is merged: newest skill levels win and
  // recipe lists are combined, keeping the most detailed version of each recipe.
  function mergeCharacters(datasets) {
    const byKey = new Map();
    const copyProf = (p, c) => ({ ...p, scannedAt: p.scannedAt || c.updatedAt || 0, recipes: (p.recipes || []).map((r) => ({ ...r })) });
    for (const d of datasets) {
      for (const c of d.characters || []) {
        const key = charKey(c).toLowerCase();
        const cur = byKey.get(key);
        if (!cur) {
          byKey.set(key, { ...c, sources: [d.source], professions: (c.professions || []).map((p) => copyProf(p, c)) });
          continue;
        }
        if (!cur.sources.includes(d.source)) cur.sources.push(d.source);
        const newer = (c.updatedAt || 0) > (cur.updatedAt || 0);
        for (const f of ["level", "class", "classFile", "race", "faction", "guild", "updatedAt"]) {
          if (c[f] != null && (newer || cur[f] == null)) cur[f] = c[f];
        }
        for (const p of c.professions || []) {
          const ep = cur.professions.find((x) => x.name === p.name);
          if (!ep) { cur.professions.push(copyProf(p, c)); continue; }
          if ((p.scannedAt || c.updatedAt || 0) > (ep.scannedAt || 0)) {
            if (p.skill != null) ep.skill = p.skill;
            if (p.maxSkill != null) ep.maxSkill = p.maxSkill;
            ep.scannedAt = p.scannedAt || c.updatedAt;
          }
          const byName = new Map(ep.recipes.map((r) => [r.name, r]));
          for (const r of p.recipes || []) {
            const e = byName.get(r.name);
            if (!e) { const n = { ...r }; ep.recipes.push(n); byName.set(r.name, n); continue; }
            for (const [k, v] of Object.entries(r)) {
              if (e[k] == null || (Array.isArray(e[k]) && !e[k].length && Array.isArray(v))) e[k] = v;
            }
            if (r.learned !== false) e.learned = true;
          }
        }
      }
    }
    return [...byKey.values()];
  }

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
    const c = (h.get("c") || "").toLowerCase();
    const idx = chars().findIndex((x) => charKey(x).toLowerCase() === c);
    if (idx >= 0) state.charIndex = idx;
    if (h.get("p")) state.prof = h.get("p");
    const v = h.get("v");
    state.view = v === "characters" || (v === "upload" && uploadApi()) ? v : "recipes";
    state.dir.realm = h.get("dr") || "";
    state.dir.prof = h.get("dp") || "";
    state.dir.query = h.get("dq") || "";
    if (["all", "known", "missing"].includes(h.get("f"))) state.filter = h.get("f");
    state.query = h.get("q") || "";
  }

  function writeHash() {
    const h = new URLSearchParams();
    if (state.view === "characters") {
      h.set("v", "characters");
      if (state.dir.realm) h.set("dr", state.dir.realm);
      if (state.dir.prof) h.set("dp", state.dir.prof);
      if (state.dir.query) h.set("dq", state.dir.query);
    } else if (state.view === "upload") {
      h.set("v", "upload");
    } else {
      if (state.charIndex && currentChar()) h.set("c", charKey(currentChar()));
      if (currentProf()) h.set("p", currentProf().name);
      if (state.filter !== "all") h.set("f", state.filter);
      if (state.query) h.set("q", state.query);
    }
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
    const color = classColor(c);
    const armory = armoryUrl(c);
    const options = chars().length > 1
      ? `<select id="char-select" aria-label="Character">${chars().map((x, i) => `<option value="${i}" ${i === state.charIndex ? "selected" : ""}>${esc(x.name)} – ${esc(x.realm)}</option>`).join("")}</select>`
      : "";
    card.innerHTML = `
      <div class="crest" style="color:${color}">${esc((c.name || "?").charAt(0))}</div>
      <div>
        <div class="name" style="color:${color}">${esc(c.name)} ${options}</div>
        <div class="sub">${[c.level && `Level ${c.level}`, c.race, c.class].filter(Boolean).map(esc).join(" ")} · ${esc(c.realm || "")}${c.faction ? ` · ${esc(c.faction)}` : ""}</div>
        ${c.guild ? `<div class="sub">&lt;${esc(c.guild)}&gt;</div>` : ""}
        <div class="sub" title="${esc(fmtDate(c.updatedAt))}">Updated ${esc(ago(c.updatedAt || state.data.exportedAt))}${sourceBadges(c)}${armory ? ` · <a href="${esc(armory)}" target="_blank" rel="noopener">Armory</a>` : ""}</div>
      </div>`;
    const sel = $("#char-select");
    if (sel) sel.addEventListener("change", () => { state.charIndex = +sel.value; state.prof = null; state.query = ""; $("#search").value = ""; render(); });
    $("#footer-updated").textContent = state.data.exportedAt ? `Last export: ${fmtDate(state.data.exportedAt)}.` : "";
  }

  function sourceBadges(c) {
    return (c.sources || []).includes("battlenet") ? ' <span class="badge" title="Synced from the Battle.net API">Battle.net</span>' : "";
  }

  function renderTabs() {
    for (const t of document.querySelectorAll(".tabs [data-view]")) {
      t.setAttribute("aria-selected", String(t.dataset.view === state.view));
    }
    $("#tab-count").textContent = chars().length;
    $("#view-recipes").hidden = state.view !== "recipes";
    $("#view-characters").hidden = state.view !== "characters";
    $("#view-upload").hidden = state.view !== "upload";
    $("#tab-upload").hidden = !uploadApi();
    $("#char-card").hidden = state.view !== "recipes" || !currentChar();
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

    if (!chars().length) {
      head.innerHTML = "";
      renderFilterCounts([]);
      out.innerHTML = `<div class="empty">No profession data here yet.<br><span class="small">${uploadApi()
        ? 'Be the first: <a href="#v=upload" data-goto-upload>upload your professions</a>.'
        : "Type <code>/ph</code> in game and save the export as <code>docs/data/profile.json</code>."}</span></div>`;
      return;
    }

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

  // ---------------------------------------------------------------- render: characters & realms
  const knownRecipes = (p) => (p.recipes || []).filter((r) => !isMissing(r));
  const sortByName = (a, b) => String(a).localeCompare(String(b));

  function fillSelect(sel, values, allLabel, current) {
    sel.innerHTML = `<option value="">${esc(allLabel)}</option>` +
      values.map((v) => `<option value="${esc(v)}" ${v === current ? "selected" : ""}>${esc(v)}</option>`).join("");
    sel.value = values.includes(current) ? current : "";
  }

  function charTile(c, index, highlightProf) {
    const color = classColor(c);
    const armory = armoryUrl(c);
    const profs = [...(c.professions || [])].sort((a, b) =>
      (b.name === highlightProf) - (a.name === highlightProf) || knownRecipes(b).length - knownRecipes(a).length || sortByName(a.name, b.name));
    return `<article class="char-tile">
      <header class="tile-head">
        <div class="crest" style="color:${color}">${esc((c.name || "?").charAt(0))}</div>
        <div class="tile-id">
          <button type="button" class="tile-name" data-open="${index}" style="color:${color}">${esc(c.name)}</button>
          <div class="sub">${[c.level && `Level ${c.level}`, c.race, c.class].filter(Boolean).map(esc).join(" ")}</div>
          <div class="sub">${esc(c.realm || "")}${c.faction ? ` · ${esc(c.faction)}` : ""}${c.guild ? ` · &lt;${esc(c.guild)}&gt;` : ""}</div>
        </div>
      </header>
      <ul class="tile-profs">
        ${profs.length ? profs.map((p) => {
          const pct = p.maxSkill ? Math.min(100, Math.round(((p.skill || 0) / p.maxSkill) * 100)) : 0;
          const n = knownRecipes(p).length;
          return `<li><button type="button" class="tile-prof${p.name === highlightProf ? " hl" : ""}" data-open="${index}" data-prof="${esc(p.name)}">
            <span class="row"><span>${esc(p.name)}</span><span class="lvl">${esc(p.skill ?? "?")} / ${esc(p.maxSkill ?? "?")}</span></span>
            <span class="bar"><span style="width:${pct}%"></span></span>
            ${n ? `<span class="meta">${n} recipes</span>` : ""}
          </button></li>`;
        }).join("") : '<li class="muted small">No professions recorded</li>'}
      </ul>
      <footer class="tile-foot muted small">
        <span title="${esc(fmtDate(c.updatedAt))}">Updated ${esc(ago(c.updatedAt))}</span>${sourceBadges(c)}
        ${armory ? `<a href="${esc(armory)}" target="_blank" rel="noopener">Armory ↗</a>` : ""}
      </footer>
    </article>`;
  }

  // "Who can craft …": known recipes matching the query, with every character that knows them.
  function crafterResults(list, q) {
    const hits = new Map();
    for (const { c, i } of list) {
      for (const p of c.professions || []) {
        if (state.dir.prof && p.name !== state.dir.prof) continue;
        for (const r of knownRecipes(p)) {
          if (!matches(r, q)) continue;
          const key = `${p.name}|${r.name}`;
          if (!hits.has(key)) hits.set(key, { r, prof: p.name, who: [] });
          hits.get(key).who.push({ c, i, skill: p.skill });
        }
      }
    }
    return [...hits.values()].sort((a, b) => sortByName(a.r.name, b.r.name));
  }

  function renderDirectory() {
    const all = chars().map((c, i) => ({ c, i }));
    const realms = [...new Set(all.map(({ c }) => c.realm || "Unknown realm"))].sort(sortByName);
    const profNames = [...new Set(all.flatMap(({ c }) => (c.professions || []).map((p) => p.name)))].sort(sortByName);
    fillSelect($("#dir-realm"), realms, "All realms", state.dir.realm);
    fillSelect($("#dir-prof"), profNames, "All professions", state.dir.prof);
    state.dir.realm = $("#dir-realm").value;
    state.dir.prof = $("#dir-prof").value;

    const q = state.dir.query.trim().toLowerCase();
    const inScope = all.filter(({ c }) =>
      (!state.dir.realm || (c.realm || "Unknown realm") === state.dir.realm) &&
      (!state.dir.prof || (c.professions || []).some((p) => p.name === state.dir.prof)));

    const charHits = inScope.filter(({ c }) => !q || [c.name, c.realm, c.guild, c.class, c.race]
      .some((v) => String(v || "").toLowerCase().includes(q)) || (c.professions || []).some((p) => p.name.toLowerCase().includes(q)));
    const recipeHits = q ? crafterResults(inScope, q) : [];

    const realmCount = new Set(inScope.map(({ c }) => c.realm)).size;
    $("#dir-stats").textContent = `${inScope.length} character${inScope.length === 1 ? "" : "s"} on ${realmCount} realm${realmCount === 1 ? "" : "s"}`;

    let html = "";
    if (recipeHits.length) {
      const shown = recipeHits.slice(0, 80);
      html += section("Who can craft it", recipeHits.length, `<div class="who-list">${shown.map((h) => `
        <div class="who-row">
          <div class="who-recipe">${recipeLink(h.r)} <span class="muted small">${esc(h.prof)}</span></div>
          <div class="who-crafters">${h.who.sort((a, b) => (b.skill || 0) - (a.skill || 0)).map((w) => `
            <button type="button" class="chip" data-open="${w.i}" data-prof="${esc(h.prof)}" data-recipe="${esc(h.r.name)}">
              <span style="color:${classColor(w.c)}">${esc(w.c.name)}</span><span class="muted">${esc(w.c.realm || "")}${w.skill != null ? ` · ${esc(w.skill)}` : ""}</span>
            </button>`).join("")}</div>
        </div>`).join("")}</div>${recipeHits.length > shown.length ? `<p class="muted small">Showing the first ${shown.length}. Narrow your search to see more.</p>` : ""}`);
    }

    if (charHits.length) {
      const byRealm = new Map();
      for (const h of charHits) {
        const r = h.c.realm || "Unknown realm";
        if (!byRealm.has(r)) byRealm.set(r, []);
        byRealm.get(r).push(h);
      }
      const prof = state.dir.prof;
      const skillIn = (c) => ((c.professions || []).find((p) => p.name === prof) || {}).skill || 0;
      html += [...byRealm.keys()].sort(sortByName).map((realm) => {
        const list = byRealm.get(realm).sort((a, b) => (prof ? skillIn(b.c) - skillIn(a.c) : 0) || sortByName(a.c.name, b.c.name));
        return section(realm, `${list.length} character${list.length === 1 ? "" : "s"}`,
          `<div class="tile-grid">${list.map(({ c, i }) => charTile(c, i, prof)).join("")}</div>`);
      }).join("");
    }

    if (!html) html = `<div class="empty">No characters or recipes match${q ? ` “${esc(state.dir.query.trim())}”` : ""}.</div>`;
    $("#dir-results").innerHTML = html;
  }

  function bindDirectory() {
    let timer;
    $("#dir-search").value = state.dir.query;
    $("#dir-search").addEventListener("input", (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.dir.query = e.target.value; renderDirectory(); writeHash(); refreshTooltips(); }, 120);
    });
    for (const id of ["realm", "prof"]) {
      $(`#dir-${id}`).addEventListener("change", (e) => { state.dir[id] = e.target.value; renderDirectory(); writeHash(); refreshTooltips(); });
    }
    $("#dir-results").addEventListener("click", (e) => {
      const b = e.target.closest("[data-open]");
      if (b) openCharacter(+b.dataset.open, b.dataset.prof, b.dataset.recipe);
    });
  }

  // ---------------------------------------------------------------- upload
  const uploadApi = () => String(state.config.uploadApi || "").trim().replace(/\/+$/, "");
  const fold = (x) => String(x || "").normalize("NFC").trim().toLowerCase();
  const sameChar = (c, name, realm) => fold(c.name) === fold(name) && fold(c.realm) === fold(realm);

  function readKeys() {
    try { return JSON.parse(localStorage.getItem(KEYS_KEY) || "{}") || {}; } catch { return {}; }
  }
  function writeKey(name, realm, key) {
    const keys = readKeys();
    const k = `${fold(name)}|${fold(realm)}`;
    if (key) keys[k] = key; else delete keys[k];
    try { localStorage.setItem(KEYS_KEY, JSON.stringify(keys)); } catch { /* ignore */ }
  }
  const storedKey = (name, realm) => readKeys()[`${fold(name)}|${fold(realm)}`] || "";

  // Decodes the Lua string literal starting at text[start] (a double quote).
  function readLuaString(text, start) {
    const simple = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, "\\": 92, '"': 34, "'": 39, "\n": 10 };
    const enc = new TextEncoder();
    const bytes = [];
    let i = start + 1;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"') return new TextDecoder().decode(new Uint8Array(bytes));
      if (ch === "\\") {
        const n = text[i + 1];
        if (n in simple) { bytes.push(simple[n]); i += 2; continue; }
        const m = /^\d{1,3}/.exec(text.slice(i + 1, i + 4));
        if (!m) throw new Error("bad escape");
        bytes.push(+m[0]);
        i += 1 + m[0].length;
        continue;
      }
      const cp = String.fromCodePoint(text.codePointAt(i));
      for (const b of enc.encode(cp)) bytes.push(b);
      i += cp.length;
    }
    throw new Error("unterminated string");
  }

  // Accepts the text from /ph or the addon's SavedVariables file.
  function parseExport(raw) {
    const text = String(raw || "").trim();
    if (!text) return null;
    let data;
    try {
      const m = /\["lastExport"\]\s*=\s*"/.exec(text);
      data = JSON.parse(m ? readLuaString(text, m.index + m[0].length - 1) : text);
    } catch {
      if (/ProfessionHostingDB/.test(text)) throw new Error("This SavedVariables file has no export yet. Open your profession windows in game, then log out and try again.");
      throw new Error("Couldn't read that. In game, type /ph me, press Ctrl+C, and paste all of it here.");
    }
    if (!data || data.format !== "profession-hosting" || !Array.isArray(data.characters)) {
      throw new Error("That isn't a Profession Hosting export. Type /ph me in game and copy the text.");
    }
    return data;
  }

  function fillCharacter(name, realm) {
    $("#up-name").value = name || "";
    $("#up-realm").value = realm || "";
    $("#up-key").value = storedKey(name, realm);
    renderParsed();
  }

  function renderParsed() {
    const box = $("#up-parsed");
    let data = null, error = null;
    try { data = state.upload.data || parseExport($("#up-text").value); } catch (e) { error = e.message; }
    box.classList.toggle("error", Boolean(error));
    if (error) { box.hidden = false; box.textContent = error; return; }
    if (!data) { box.hidden = true; return; }
    const name = $("#up-name").value, realm = $("#up-realm").value;
    box.hidden = false;
    box.innerHTML = `${data.characters.length === 1 ? "Found 1 character" : `Found ${data.characters.length} characters. Pick the one to upload`}:
      <div class="chips">${data.characters.map((c, i) => `
        <button type="button" class="chip" data-pick="${i}" aria-pressed="${sameChar(c, name, realm)}">
          <span style="color:${classColor(c)}">${esc(c.name)}</span>
          <span class="muted">${esc(c.realm)} · ${(c.professions || []).map((p) => `${esc(p.name)} ${esc(p.skill ?? "?")}`).join(", ") || "no professions"}</span>
        </button>`).join("")}</div>`;
  }

  function onExportChanged(data) {
    state.upload.data = data;
    if (data && data.characters.length === 1) {
      const c = data.characters[0];
      fillCharacter(c.name, c.realm);
    } else {
      renderParsed();
    }
  }

  function uploadMessage(kind, html) {
    $("#up-result").innerHTML = `<div class="${kind}">${html}</div>`;
  }

  async function submitUpload() {
    const name = $("#up-name").value.trim(), realm = $("#up-realm").value.trim();
    let data;
    try { data = state.upload.data || parseExport($("#up-text").value); } catch (e) { return uploadMessage("err", esc(e.message)); }
    if (!data) return uploadMessage("err", "Paste your export or choose the addon's file first.");
    if (!name || !realm) return uploadMessage("err", "Enter your character name and realm.");
    const found = data.characters.find((c) => sameChar(c, name, realm));
    if (!found) return uploadMessage("err", `This export doesn't contain ${esc(name)} – ${esc(realm)}. Pick one of the characters listed above.`);

    const btn = $("#up-submit");
    $("#up-result").innerHTML = "";
    btn.disabled = true;
    btn.textContent = "Uploading…";
    try {
      const res = await fetch(`${uploadApi()}/characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, realm, editKey: $("#up-key").value.trim() || undefined, data: { ...data, characters: [found] } }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return uploadMessage("err", esc(body.error || `Upload failed (HTTP ${res.status}).`));
      if (body.editKey) {
        writeKey(name, realm, body.editKey);
        $("#up-key").value = body.editKey;
      }
      const c = body.character || {};
      const only = data.scope === "profession" && Array.isArray(body.uploaded) ? body.uploaded.join(", ") : "";
      uploadMessage("ok", `<strong>${body.created ? "Uploaded" : "Updated"} ${esc(c.name || name)} – ${esc(c.realm || realm)}</strong>${only ? ` (${esc(only)})` : ""}: ${esc(c.professions)} professions, ${esc(c.recipes)} recipes in total.${only ? " Your other professions stay as they were." : ""}
        ${body.editKey ? `<p>Your <strong>edit key</strong>. Save it somewhere safe: you need it to update or remove this character from another browser.</p>
          <div class="keybox"><code>${esc(body.editKey)}</code><button type="button" class="btn" data-copy-key="${esc(body.editKey)}">Copy key</button></div>
          <p class="muted small">This browser remembers it for you.</p>` : ""}
        <p><button type="button" class="btn primary" data-view-char="${esc(c.name || name)}|${esc(c.realm || realm)}">See it on the site</button></p>`);
      await loadData();
      renderTabs();
    } catch (e) {
      uploadMessage("err", "Couldn't reach the upload server. Check your connection and try again.");
      console.error(e);
    } finally {
      btn.disabled = false;
      btn.textContent = "Upload";
    }
  }

  async function deleteUpload() {
    const name = $("#up-name").value.trim(), realm = $("#up-realm").value.trim();
    const key = $("#up-key").value.trim();
    if (!name || !realm) return uploadMessage("err", "Enter the character name and realm to remove.");
    if (!key) return uploadMessage("err", "Enter the character's edit key to remove it.");
    if (!confirm(`Remove ${name} – ${realm} from this site?`)) return;
    $("#up-result").innerHTML = "";
    try {
      const res = await fetch(`${uploadApi()}/characters/${encodeURIComponent(realm)}/${encodeURIComponent(name)}`, {
        method: "DELETE",
        headers: { "X-Edit-Key": key },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return uploadMessage("err", esc(body.error || `Couldn't remove it (HTTP ${res.status}).`));
      writeKey(name, realm, null);
      $("#up-key").value = "";
      uploadMessage("ok", `Removed ${esc(name)} – ${esc(realm)}.`);
      await loadData();
      state.charIndex = 0;
      renderTabs();
    } catch {
      uploadMessage("err", "Couldn't reach the upload server. Check your connection and try again.");
    }
  }

  function bindUpload() {
    let timer;
    $("#up-text").addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.upload.data = null;
        let data = null;
        try { data = parseExport($("#up-text").value); } catch { /* shown by renderParsed */ }
        if (data) onExportChanged(data); else renderParsed();
      }, 250);
    });
    $("#up-file").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      $("#up-file-name").textContent = file.name;
      if (file.size > 5 * 1024 * 1024) return uploadMessage("err", "That file is too large.");
      try {
        const data = parseExport(await file.text());
        $("#up-text").value = JSON.stringify(data);
        $("#up-result").innerHTML = "";
        onExportChanged(data);
      } catch (err) {
        state.upload.data = null;
        uploadMessage("err", esc(err.message));
      }
    });
    $("#up-parsed").addEventListener("click", (e) => {
      const b = e.target.closest("[data-pick]");
      const data = state.upload.data || (() => { try { return parseExport($("#up-text").value); } catch { return null; } })();
      if (b && data) {
        const c = data.characters[+b.dataset.pick];
        fillCharacter(c.name, c.realm);
      }
    });
    for (const id of ["#up-name", "#up-realm"]) {
      $(id).addEventListener("input", () => {
        const k = storedKey($("#up-name").value, $("#up-realm").value);
        if (k) $("#up-key").value = k;
        renderParsed();
      });
    }
    $("#up-submit").addEventListener("click", submitUpload);
    $("#up-delete").addEventListener("click", deleteUpload);
    $("#up-result").addEventListener("click", (e) => {
      const copyBtn = e.target.closest("[data-copy-key]");
      if (copyBtn) return copy(copyBtn.dataset.copyKey);
      const view = e.target.closest("[data-view-char]");
      if (view) {
        const [name, realm] = view.dataset.viewChar.split("|");
        const i = chars().findIndex((c) => sameChar(c, name, realm));
        if (i >= 0) openCharacter(i);
      }
    });
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-goto-upload]")) { e.preventDefault(); state.view = "upload"; render(); }
    });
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
      const c = currentChar();
      state.basket.push({
        key,
        crafter: c.name,
        realm: c.realm,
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

  // Who to whisper for a request. config.whisperTarget (e.g. your main) wins;
  // otherwise each crafter is whispered directly.
  function whisperTarget(b) {
    const c = currentChar();
    return (state.config.whisperTarget || (b && b.crafter) || (c && c.name) || "").trim();
  }

  function byTarget() {
    const groups = new Map();
    for (const b of state.basket) {
      const t = whisperTarget(b);
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t).push(b);
    }
    return groups;
  }

  const crafterLabel = (b) => (b.crafter ? `${b.crafter}${b.realm ? ` – ${b.realm}` : ""}` : "");
  const multipleCrafters = () => new Set(state.basket.map(crafterLabel)).size > 1;

  function requestSentences(items) {
    const crafts = items.filter((b) => b.kind === "craft");
    const learn = items.filter((b) => b.kind === "learn");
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
    const many = multipleCrafters();
    const who = (b) => (many ? `${b.prof}, ${crafterLabel(b)}` : b.prof);
    const first = state.basket[0];
    lines.push(`Request${!many && first && first.crafter ? ` for ${crafterLabel(first)}` : ""}${state.name.trim() ? ` from ${state.name.trim()}` : ""}`);
    if (crafts.length) { lines.push("", "Crafts:"); crafts.forEach((b) => lines.push(`- ${b.qty}x ${b.name} (${who(b)})`)); }
    if (learn.length) { lines.push("", "Please learn:"); learn.forEach((b) => lines.push(`- ${b.name} (${who(b)})`)); }
    const mats = materials();
    if (mats.length) { lines.push("", "Materials needed:"); mats.forEach((m) => lines.push(`- ${m.count}x ${m.name}`)); }
    if (state.note.trim()) lines.push("", `Note: ${state.note.trim()}`);
    return lines.join("\n");
  }

  function githubUrl() {
    const repo = (state.config.githubRepo || "").trim();
    if (!repo || !state.basket.length) return null;
    const crafts = state.basket.filter((b) => b.kind === "craft");
    const learn = state.basket.filter((b) => b.kind === "learn");
    const many = multipleCrafters();
    const who = (b) => (many ? `${b.prof}, ${crafterLabel(b)}` : b.prof);
    const title = `Request: ${state.basket.slice(0, 3).map((b) => b.name).join(", ")}${state.basket.length > 3 ? ` +${state.basket.length - 3} more` : ""}`;
    const md = [];
    md.push(`**Requested by:** ${state.name.trim() || "_(add your character name)_"}`);
    if (!many && state.basket[0].crafter) md.push(`**Crafter:** ${crafterLabel(state.basket[0])}`);
    if (crafts.length) { md.push("", "### Crafts"); crafts.forEach((b) => md.push(`- [ ] ${b.qty}× ${b.name} _(${who(b)})_`)); }
    if (learn.length) { md.push("", "### Please learn"); learn.forEach((b) => md.push(`- [ ] ${b.name} _(${who(b)})_`)); }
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
        <div><div class="bi-name">${esc(b.name)}</div><div class="bi-kind">${b.kind === "learn" ? "Please learn" : "Craft"} · ${esc(b.prof)}${b.crafter ? ` · ${esc(b.crafter)}` : ""}</div></div>
        ${b.kind === "craft"
          ? `<span class="qty"><button type="button" data-qty="-1" data-i="${i}" aria-label="Less">−</button><span>${b.qty}</span><button type="button" data-qty="1" data-i="${i}" aria-label="More">+</button></span>`
          : "<span></span>"}
        <button type="button" class="remove" data-remove="${i}" aria-label="Remove ${esc(b.name)}">✕</button>
      </li>`).join("");

    const mats = materials();
    $("#mats").hidden = mats.length === 0;
    $("#mats-list").innerHTML = mats.map((m) => `<li><b>${m.count}×</b> ${reagentLink(m)}</li>`).join("");

    if (!n) return;
    const whispers = [];
    for (const [target, items] of byTarget()) {
      for (const l of splitChat(requestSentences(items).join(" "), WHISPER_LIMIT - target.length)) whispers.push(`/w ${target} ${l}`);
    }
    $("#whisper-box").innerHTML = whispers.map((w, i) => `
      <div class="whisper-line">
        <code>${esc(w)}</code>
        <button type="button" class="btn${i === 0 ? " primary" : ""}" data-copy-line="${i}">${whispers.length > 1 ? `Copy ${i + 1}/${whispers.length}` : "Copy whisper"}</button>
      </div>`).join("");
    $("#whisper-box").dataset.lines = JSON.stringify(whispers);
    const targets = [...byTarget().keys()];
    const target = targets.length === 1 ? targets[0] : "each crafter";

    const gh = githubUrl();
    $("#gh-issue").hidden = !gh;
    if (gh) $("#gh-issue").href = gh;

    const extra = [];
    if (state.config.discord) extra.push(`Discord: <strong>${esc(state.config.discord)}</strong>`);
    extra.push(`Paste the whisper in game while ${esc(target)} is online${state.config.githubRepo ? ", or post it on GitHub (needs a free account) so it waits" : ""}.`);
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
    renderTabs();
    if (state.view === "characters") {
      renderDirectory();
    } else if (state.view === "upload") {
      renderParsed();
    } else {
      renderProfList();
      renderRecipes();
    }
    renderBasket();
    writeHash();
    refreshTooltips();
  }

  function openCharacter(index, profName, query) {
    state.view = "recipes";
    state.charIndex = index;
    state.prof = profName || null;
    state.query = query || "";
    $("#search").value = state.query;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function bind() {
    document.querySelector(".tabs").addEventListener("click", (e) => {
      const t = e.target.closest("[data-view]");
      if (!t || t.dataset.view === state.view) return;
      state.view = t.dataset.view;
      render();
    });
    bindDirectory();
    bindUpload();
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

  // Static export files, the Battle.net sync file and the upload API are all
  // loaded and merged into one character list.
  async function loadData() {
    const cfg = state.config;
    const files = Array.isArray(cfg.dataFiles) ? [...cfg.dataFiles] : ["data/profile.json"];
    if (cfg.battlenet && cfg.battlenet.enabled) files.push("data/battlenet.json");
    if (uploadApi()) files.push(`${uploadApi()}/characters`);
    const datasets = (await Promise.all(files.map((f) => fetchJson(f)
      .then((d) => ({ ...d, source: d.source || "addon" }))
      .catch((e) => { console.warn("Skipping data source", f, e.message); return null; })))).filter(Boolean);
    state.data = {
      sample: datasets.some((d) => d.sample),
      exportedAt: Math.max(0, ...datasets.map((d) => d.exportedAt || 0)) || null,
      characters: mergeCharacters(datasets),
    };
    await mergeRecipeDatabases();
  }

  async function init() {
    load();
    try {
      state.config = await fetchJson("config.json");
    } catch (e) {
      console.warn("config.json missing, using defaults", e);
      state.config = { wowhead: { enabled: true, tooltips: true } };
    }
    await loadData();
    readHash();
    $("#search").value = state.query;
    setupTooltips();
    bind();
    render();
  }

  init();
})();
