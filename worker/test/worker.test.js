import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";
import { MockR2 } from "./mock-r2.js";

const SITE = "https://erlexd.github.io";
const sample = JSON.parse(readFileSync(new URL("../../docs/data/profile.json", import.meta.url)));
const exportOf = (...names) => ({ ...sample, characters: sample.characters.filter((c) => names.includes(c.name)) });

function setup(extra = {}) {
  const env = { BUCKET: new MockR2(), ALLOWED_ORIGINS: SITE, ADMIN_KEY: "admin-secret", ...extra };
  const call = async (method, path, body, headers = {}) => {
    const res = await worker.fetch(new Request(`https://api.test${path}`, {
      method,
      headers: { Origin: SITE, "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }), env);
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  return { env, call };
}

test("upload, list, update with key, delete", async () => {
  const { env, call } = setup();
  const up = await call("POST", "/characters", { name: "yourname", realm: "forever", data: exportOf("Yourname", "Smithy") });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.ok(up.body.editKey && up.body.editKey.length >= 20);
  assert.equal(up.body.character.name, "Yourname");
  assert.equal(up.headers.get("Access-Control-Allow-Origin"), SITE);
  assert.deepEqual([...env.BUCKET.objects.keys()], ["characters/forever/yourname.json"]);
  assert.ok(!JSON.stringify([...env.BUCKET.objects.values()]).includes(up.body.editKey), "key itself is never stored");

  await call("POST", "/characters", { name: "Smithy", realm: "Forever", data: exportOf("Yourname", "Smithy") });
  await call("POST", "/characters", { name: "Leafy", realm: "Spirit Bound", data: exportOf("Leafy") });
  const list = await call("GET", "/characters");
  assert.equal(list.status, 200);
  assert.equal(list.body.format, "profession-hosting");
  assert.deepEqual(list.body.characters.map((c) => c.name).sort(), ["Leafy", "Smithy", "Yourname"]);

  const noKey = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: exportOf("Yourname") });
  assert.equal(noKey.status, 403);
  const badKey = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: exportOf("Yourname"), editKey: "nope" });
  assert.equal(badKey.status, 403);
  const ok = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: exportOf("Yourname"), editKey: up.body.editKey });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.editKey, null, "existing key stays valid; no new key handed out");

  const delBad = await call("DELETE", "/characters/Forever/Yourname", undefined, { "X-Edit-Key": "nope" });
  assert.equal(delBad.status, 403);
  const del = await call("DELETE", "/characters/Forever/Yourname", undefined, { "X-Edit-Key": up.body.editKey });
  assert.equal(del.status, 200);
  const adminDel = await call("DELETE", "/characters/Spirit%20Bound/Leafy", undefined, { Authorization: "Bearer admin-secret" });
  assert.equal(adminDel.status, 200);
  assert.deepEqual([...env.BUCKET.objects.keys()], ["characters/forever/smithy.json"]);
});

test("a single-profession upload is merged into the stored character", async () => {
  const { env, call } = setup();
  const full = exportOf("Yourname");
  const up = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: full });
  assert.equal(up.status, 201);
  const before = JSON.parse(env.BUCKET.objects.get("characters/forever/yourname.json").body);
  assert.ok(before.professions.length > 2);

  const c = structuredClone(full.characters[0]);
  c.professions = c.professions.filter((p) => p.name === "Enchanting");
  c.professions[0].skill = 300;
  c.professions[0].recipes.push({ name: "Enchant Weapon - Mighty Intellect", learned: true, reagents: [] });
  const partial = { ...full, scope: "profession", characters: [c] };
  const res = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: partial, editKey: up.body.editKey });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.uploaded, ["Enchanting"]);

  const after = JSON.parse(env.BUCKET.objects.get("characters/forever/yourname.json").body);
  assert.deepEqual(after.professions.map((p) => p.name).sort(), before.professions.map((p) => p.name).sort(), "other professions kept");
  const ench = after.professions.find((p) => p.name === "Enchanting");
  assert.equal(ench.skill, 300);
  assert.ok(ench.recipes.some((r) => r.name === "Enchant Weapon - Mighty Intellect"));
  assert.equal(res.body.character.professions, before.professions.length);

  // A full export (no scope) still replaces everything, so dropped professions disappear.
  const fullOnlyAlchemy = { ...full, characters: [{ ...full.characters[0], professions: full.characters[0].professions.filter((p) => p.name === "Alchemy") }] };
  await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: fullOnlyAlchemy, editKey: up.body.editKey });
  const replaced = JSON.parse(env.BUCKET.objects.get("characters/forever/yourname.json").body);
  assert.deepEqual(replaced.professions.map((p) => p.name), ["Alchemy"]);
});

test("rejects bad input", async () => {
  const { call } = setup();
  assert.equal((await call("POST", "/characters", "not json")).status, 400);
  assert.equal((await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: { hello: 1 } })).status, 400);
  const wrong = await call("POST", "/characters", { name: "Nobody", realm: "Forever", data: exportOf("Yourname") });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /contains: Yourname - Forever/);
  assert.equal((await call("POST", "/characters", { name: "x<script>", realm: "Forever", data: exportOf("Yourname") })).status, 400);
  const big = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: exportOf("Yourname"), pad: "x".repeat(1024 * 1024) });
  assert.equal(big.status, 413);
  const foreign = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: exportOf("Yourname") }, { Origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
});

test("stores only known fields", async () => {
  const { env, call } = setup();
  const data = exportOf("Yourname");
  const c = structuredClone(data.characters[0]);
  c.evil = "<img onerror=alert(1)>";
  c.professions[0].recipes[0].extra = { huge: true };
  c.professions[0].recipes[0].name = "A".repeat(500);
  c.level = 9999;
  const res = await call("POST", "/characters", { name: "Yourname", realm: "Forever", data: { ...data, characters: [c] } });
  assert.equal(res.status, 201);
  const stored = JSON.parse(env.BUCKET.objects.get("characters/forever/yourname.json").body);
  assert.equal(stored.evil, undefined);
  assert.equal(stored.professions[0].recipes[0].extra, undefined);
  assert.equal(stored.professions[0].recipes[0].name.length, 120);
  assert.equal(stored.level, 100);
  assert.ok(stored.uploadedAt > 0);
});

test("CORS preflight and health", async () => {
  const { call } = setup();
  const pre = await call("OPTIONS", "/characters");
  assert.equal(pre.status, 204);
  const health = await call("GET", "/");
  assert.equal(health.body.ok, true);
  assert.equal((await call("GET", "/nope")).status, 404);
});
