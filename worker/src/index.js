// Profession Hosting upload API: a Cloudflare Worker that stores one JSON file
// per character in an R2 bucket.
//
//   GET    /characters                    all uploaded characters (export format)
//   POST   /characters                    upload/update one character
//          body: { name, realm, data: <export from /ph>, editKey? }
//          If data.scope is "profession" (the player exported only some
//          professions), those professions are added to or replace the ones
//          already stored; the character's other professions are kept.
//   DELETE /characters/:realm/:name       remove a character
//          header: X-Edit-Key: <key>   (or Authorization: Bearer <ADMIN_KEY>)
//
// The first upload of a character returns a random edit key. Only its SHA-256
// hash is stored. Updating or deleting the character later requires that key
// (or the admin key), so nobody can overwrite someone else's data.

const MAX_BODY = 1024 * 1024; // 1 MB
const PREFIX = "characters/";
const DIFFICULTIES = ["optimal", "medium", "easy", "trivial", "difficult"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      res = await route(request, env);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      res = json({ error: status === 500 ? "Something went wrong on the server." : e.message }, status);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (!env.BUCKET) throw new Error("R2 bucket binding BUCKET is missing");

  if (parts.length === 0) return json({ ok: true, service: "profession-hosting-upload" });
  if (parts[0] !== "characters") throw new HttpError(404, "Not found.");

  if (parts.length === 1 && request.method === "GET") return listCharacters(env);
  if (parts.length === 1 && request.method === "POST") return upload(request, env);
  if (parts.length === 3 && request.method === "DELETE") return remove(request, env, parts[1], parts[2]);
  throw new HttpError(405, "Method not allowed.");
}

// ------------------------------------------------------------------ helpers
function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim().replace(/\/$/, "").toLowerCase()).filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = allowedOrigins(env);
  const ok = allowed.includes("*") || (origin && allowed.includes(origin.toLowerCase()));
  return {
    "Access-Control-Allow-Origin": allowed.includes("*") ? "*" : ok ? origin : allowed[0] || "",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Edit-Key, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

// Writes are only accepted from the site itself (browsers always send Origin).
function checkOrigin(request, env) {
  const allowed = allowedOrigins(env);
  if (allowed.includes("*")) return;
  const origin = (request.headers.get("Origin") || "").toLowerCase();
  if (!allowed.includes(origin) && !isAdmin(request, env)) throw new HttpError(403, "Uploads are only accepted from the Profession Hosting site.");
}

function isAdmin(request, env) {
  const auth = request.headers.get("Authorization") || "";
  return Boolean(env.ADMIN_KEY) && auth === `Bearer ${env.ADMIN_KEY}`;
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const fold = (s) => String(s || "").normalize("NFC").trim().toLowerCase();

function slug(s) {
  return fold(s).replace(/'/g, "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function objectKey(name, realm) {
  return `${PREFIX}${slug(realm)}/${fold(name)}.json`;
}

function cleanName(v) {
  const s = String(v || "").normalize("NFC").trim();
  if (!/^\p{L}{2,12}$/u.test(s)) throw new HttpError(400, "Character name must be 2-12 letters.");
  return s;
}

function cleanRealm(v) {
  const s = String(v || "").normalize("NFC").trim();
  if (!/^[\p{L}\p{N}' ()-]{2,40}$/u.test(s) || !slug(s)) throw new HttpError(400, "Enter a valid realm name.");
  return s;
}

// ------------------------------------------------------------------ sanitizing
const str = (v, max) => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);
const int = (v, min, max) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined);
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === "object") : []);

function prune(o) {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

// Rebuilds the character from known fields only, with size limits, so the
// bucket never stores anything but profession data.
function sanitizeCharacter(c) {
  return prune({
    name: str(c.name, 24),
    realm: str(c.realm, 48),
    class: str(c.class, 32),
    classFile: str(c.classFile, 20) && c.classFile.replace(/[^A-Z]/g, ""),
    race: str(c.race, 32),
    faction: str(c.faction, 16),
    guild: str(c.guild, 48),
    level: int(c.level, 1, 100),
    updatedAt: int(c.updatedAt, 0, 4e9),
    professions: list(c.professions, 20).map((p) => prune({
      name: str(p.name, 40),
      skill: int(p.skill, 0, 1000),
      maxSkill: int(p.maxSkill, 0, 1000),
      scannedAt: int(p.scannedAt, 0, 4e9),
      partial: p.partial === true ? true : undefined,
      recipes: list(p.recipes, 3000).map((r) => prune({
        name: str(r.name, 120),
        spellId: int(r.spellId, 1, 1e9),
        itemId: int(r.itemId, 1, 1e9),
        recipeId: int(r.recipeId, 1, 1e9),
        learned: r.learned !== false,
        difficulty: DIFFICULTIES.includes(r.difficulty) ? r.difficulty : undefined,
        category: str(r.category, 60),
        source: str(r.source, 400),
        minSkill: int(r.minSkill, 0, 1000),
        cost: int(r.cost, 0, 1e9),
        numMade: int(r.numMade, 1, 1000),
        numMadeMax: int(r.numMadeMax, 1, 1000),
        reagents: list(r.reagents, 12).map((g) => prune({
          name: str(g.name, 80),
          itemId: int(g.itemId, 1, 1e9),
          count: int(g.count, 1, 1000),
        })),
      })).filter((r) => r.name),
    })).filter((p) => p.name),
  });
}

// ------------------------------------------------------------------ handlers
async function listCharacters(env) {
  const keys = [];
  let cursor;
  do {
    const page = await env.BUCKET.list({ prefix: PREFIX, cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const characters = [];
  for (let i = 0; i < keys.length; i += 25) {
    const batch = await Promise.all(keys.slice(i, i + 25).map(async (k) => {
      const obj = await env.BUCKET.get(k);
      try { return obj ? JSON.parse(await obj.text()) : null; } catch { return null; }
    }));
    characters.push(...batch.filter(Boolean));
  }
  characters.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
  return json({
    format: "profession-hosting",
    version: 1,
    source: "upload",
    exportedAt: Math.max(0, ...characters.map((c) => c.uploadedAt || 0)) || null,
    characters,
  }, 200, { "Cache-Control": "public, max-age=30" });
}

async function upload(request, env) {
  checkOrigin(request, env);
  if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY) throw new HttpError(413, "That upload is too large (1 MB max).");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "That upload is too large (1 MB max).");

  let body;
  try { body = JSON.parse(text); } catch { throw new HttpError(400, "The request must be JSON."); }
  const name = cleanName(body.name);
  const realm = cleanRealm(body.realm);

  const data = body.data;
  if (!data || data.format !== "profession-hosting" || !Array.isArray(data.characters)) {
    throw new HttpError(400, "That isn't a Profession Hosting export. Type /ph in game and copy all of the text.");
  }
  const found = data.characters.find((c) => c && fold(c.name) === fold(name) && fold(c.realm) === fold(realm));
  if (!found) {
    const have = data.characters.map((c) => `${c && c.name} - ${c && c.realm}`).join(", ") || "none";
    throw new HttpError(400, `The export has no character called ${name} on ${realm}. It contains: ${have}.`);
  }

  const character = sanitizeCharacter(found);
  if (!character.professions || !character.professions.length) {
    throw new HttpError(400, `${name} has no professions in this export. Open your profession windows in game, then export again.`);
  }
  const partial = data.scope === "profession";
  const uploaded = character.professions.map((p) => p.name);

  const key = objectKey(name, realm);
  const existing = await env.BUCKET.head(key);
  const storedHash = existing && existing.customMetadata && existing.customMetadata.keyHash;
  let editKey = null;
  let keyHash = storedHash;

  if (existing && !isAdmin(request, env)) {
    if (!body.editKey) throw new HttpError(403, `${name} - ${realm} was already uploaded. Enter its edit key to update it.`);
    if ((await sha256(String(body.editKey).trim())) !== storedHash) throw new HttpError(403, "That edit key doesn't match this character.");
  }
  if (!keyHash) {
    editKey = randomKey();
    keyHash = await sha256(editKey);
  }

  if (existing && partial) {
    const obj = await env.BUCKET.get(key);
    let previous = null;
    try { previous = obj ? JSON.parse(await obj.text()) : null; } catch { previous = null; }
    if (previous) {
      const replaced = new Set(uploaded.map(fold));
      const kept = (previous.professions || []).filter((p) => !replaced.has(fold(p.name)));
      character.professions = [...kept, ...character.professions]
        .sort((a, b) => (b.recipes || []).length - (a.recipes || []).length || a.name.localeCompare(b.name))
        .slice(0, 20);
      for (const f of ["class", "classFile", "race", "faction", "guild", "level"]) {
        if (character[f] == null && previous[f] != null) character[f] = previous[f];
      }
    }
  }

  character.uploadedAt = Math.floor(Date.now() / 1000);
  await env.BUCKET.put(key, JSON.stringify(character), {
    httpMetadata: { contentType: "application/json" },
    customMetadata: { keyHash, name: character.name, realm: character.realm },
  });

  const recipes = character.professions.reduce((n, p) => n + (p.recipes ? p.recipes.length : 0), 0);
  return json({
    ok: true,
    created: !existing,
    editKey,
    uploaded,
    character: { name: character.name, realm: character.realm, professions: character.professions.length, recipes },
  }, existing ? 200 : 201);
}

async function remove(request, env, realm, name) {
  checkOrigin(request, env);
  const key = objectKey(cleanName(name), cleanRealm(realm));
  const existing = await env.BUCKET.head(key);
  if (!existing) throw new HttpError(404, "No uploaded character with that name and realm.");
  if (!isAdmin(request, env)) {
    const given = (request.headers.get("X-Edit-Key") || "").trim();
    if (!given || (await sha256(given)) !== (existing.customMetadata || {}).keyHash) {
      throw new HttpError(403, "That edit key doesn't match this character.");
    }
  }
  await env.BUCKET.delete(key);
  return json({ ok: true, deleted: `${name} - ${realm}` });
}
