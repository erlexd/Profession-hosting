#!/usr/bin/env python3
"""Runs tools/battlenet_sync.py against a fake Blizzard API (retail-shaped responses)."""
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PROFILE = {
    "name": "Yourname", "level": 60, "last_login_timestamp": 1795300000000,
    "realm": {"name": "Spirit Bound", "slug": "spirit-bound"},
    "character_class": {"name": "Death Knight"}, "race": {"name": "Gnome"},
    "faction": {"name": "Alliance"}, "guild": {"name": "Crafters United"},
}
PROFESSIONS = {
    "primaries": [{
        "profession": {"name": "Enchanting", "id": 333},
        "tiers": [{"skill_points": 290, "max_skill_points": 300, "tier": {"name": "Enchanting"},
                   "known_recipes": [{"name": "Enchant Weapon - Crusader", "id": 101}]}],
    }],
    "secondaries": [{"profession": {"name": "Cooking", "id": 185}, "skill_points": 225, "max_skill_points": 300,
                     "known_recipes": [{"name": "Dragonbreath Chili", "id": 102}]}],
}
RECIPES = {
    "101": {"id": 101, "reagents": [{"reagent": {"name": "Large Brilliant Shard", "id": 14344}, "quantity": 4}]},
    "102": {"id": 102, "crafted_item": {"id": 12217}, "crafted_quantity": {"value": 1},
            "reagents": [{"reagent": {"name": "Mystery Meat", "id": 12037}, "quantity": 1}]},
}
seen = []


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        assert self.headers["Authorization"].startswith("Basic ")
        self.send(200, {"access_token": "tok", "expires_in": 86400})

    def do_GET(self):
        u = urlparse(self.path)
        ns = parse_qs(u.query)["namespace"][0]
        seen.append((u.path, ns))
        assert self.headers["Authorization"] == "Bearer tok"
        if ns.startswith("profile-locked"):
            return self.send(403, {"code": 403, "detail": "Forbidden"})
        if u.path == "/profile/wow/character/spirit-bound/yourname":
            return self.send(200, PROFILE)
        if u.path == "/profile/wow/character/spirit-bound/yourname/professions":
            return self.send(200, PROFESSIONS)
        if u.path.startswith("/data/wow/recipe/"):
            return self.send(200, RECIPES[u.path.rsplit("/", 1)[1]])
        self.send(404, {"code": 404})


def run(config, *args):
    tmp = tempfile.mkdtemp()
    docs = os.path.join(tmp, "docs", "data")
    os.makedirs(docs)
    os.makedirs(os.path.join(tmp, "tools"))
    with open(os.path.join(tmp, "docs", "config.json"), "w") as f:
        json.dump({"battlenet": config}, f)
    with open(os.path.join(ROOT, "tools", "battlenet_sync.py")) as src, open(os.path.join(tmp, "tools", "battlenet_sync.py"), "w") as dst:
        dst.write(src.read())
    env = dict(os.environ, BLIZZARD_CLIENT_ID="id", BLIZZARD_CLIENT_SECRET="secret",
               BNET_OAUTH_URL=f"http://127.0.0.1:{port}/token", BNET_API_BASE=f"http://127.0.0.1:{port}")
    p = subprocess.run([sys.executable, "-I", os.path.join(tmp, "tools", "battlenet_sync.py"), *args],
                       env=env, capture_output=True, text=True)
    out = os.path.join(docs, "battlenet.json")
    return p, (json.load(open(out)) if os.path.exists(out) else None)


server = HTTPServer(("127.0.0.1", 0), Handler)
port = server.server_port
threading.Thread(target=server.serve_forever, daemon=True).start()

base = {"enabled": True, "region": "us", "namespace": "profile-forever-us", "staticNamespace": "static-forever-us",
        "locale": "en_US", "recipeDetails": True, "characters": [{"name": "Yourname", "realm": "Spirit Bound"}]}

p, data = run(base)
assert p.returncode == 0, p.stderr
c = data["characters"][0]
assert (c["name"], c["realm"], c["classFile"], c["guild"]) == ("Yourname", "Spirit Bound", "DEATHKNIGHT", "Crafters United"), c
ench = next(x for x in c["professions"] if x["name"] == "Enchanting")
assert (ench["skill"], ench["maxSkill"]) == (290, 300)
assert ench["recipes"][0]["reagents"] == [{"name": "Large Brilliant Shard", "itemId": 14344, "count": 4}]
cook = next(x for x in c["professions"] if x["name"] == "Cooking")
assert cook["skill"] == 225 and cook["recipes"][0]["itemId"] == 12217
print("sync OK:", p.stdout.strip().splitlines()[-1])

p, data = run({**base, "namespace": "profile-locked-us"})
assert p.returncode == 0 and data is None and "not be available" in p.stdout, (p.stdout, p.stderr)
p, _ = run({**base, "namespace": "profile-locked-us"}, "--strict")
assert p.returncode != 0
print("locked namespace OK: site left unchanged")

p, data = run({**base, "enabled": False})
assert data is None and "nothing to do" in p.stdout
print("disabled OK")
print("all battlenet sync tests passed")
