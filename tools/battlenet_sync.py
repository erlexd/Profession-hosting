#!/usr/bin/env python3
"""Pull character professions from the Battle.net (Blizzard) API into the website.

Blizzard's API needs a client ID and secret, which must never be put in a web
page, so this runs as a script or a GitHub Action (see
.github/workflows/battlenet-sync.yml) and writes docs/data/battlenet.json. The
page merges that file with the addon export.

Settings are read from the "battlenet" section of docs/config.json:

  "battlenet": {
    "enabled": true,
    "region": "us",
    "namespace": "profile-forever-us",      # profile namespace for your game version
    "staticNamespace": "static-forever-us", # for recipe details (optional)
    "locale": "en_US",
    "recipeDetails": true,                  # also fetch crafted item + reagents per recipe
    "characters": [ { "name": "Yourname", "realm": "Your Realm" } ]
  }

Credentials come from the environment: BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET
(create them at https://develop.battle.net/access/clients).

  python tools/battlenet_sync.py            # sync the configured characters
  python tools/battlenet_sync.py --probe    # check which namespaces your region answers

As of November 2026 Blizzard has not published a WoW Forever namespace, so the
sync reports "not available" and leaves the site unchanged until it exists.
"""
import argparse
import base64
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, "docs", "config.json")
OUT = os.path.join(ROOT, "docs", "data", "battlenet.json")

# Overridable for tests.
OAUTH_URL = os.environ.get("BNET_OAUTH_URL", "https://oauth.battle.net/token")
API_BASE = os.environ.get("BNET_API_BASE")  # default: https://{region}.api.blizzard.com

PROBE_NAMESPACES = [
    "dynamic-forever-{r}", "dynamic-classicforever-{r}", "dynamic-classic-forever-{r}",
    "dynamic-classic1x-{r}", "dynamic-classic-{r}", "dynamic-{r}",
]


class ApiError(Exception):
    def __init__(self, status, url, body=""):
        super().__init__(f"HTTP {status} for {url}")
        self.status, self.url, self.body = status, url, body


def http_json(url, headers=None, data=None):
    req = urllib.request.Request(url, headers=headers or {}, data=data)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.load(res)
    except urllib.error.HTTPError as e:
        raise ApiError(e.code, url, e.read().decode("utf-8", "replace")[:300]) from None


def get_token(client_id, client_secret):
    auth = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    body = urllib.parse.urlencode({"grant_type": "client_credentials"}).encode()
    data = http_json(OAUTH_URL, {"Authorization": f"Basic {auth}",
                                 "Content-Type": "application/x-www-form-urlencoded"}, body)
    return data["access_token"]


class Api:
    def __init__(self, token, region, locale):
        self.token, self.locale = token, locale
        self.base = (API_BASE or f"https://{region}.api.blizzard.com").rstrip("/")

    def get(self, path, namespace):
        q = urllib.parse.urlencode({"namespace": namespace, "locale": self.locale})
        time.sleep(0.05)  # stay far below the 100 requests/second limit
        return http_json(f"{self.base}{path}?{q}", {"Authorization": f"Bearer {self.token}"})


def slug(text):
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower().replace("'", "")).strip("-")


def class_file(name):
    return re.sub(r"[^A-Z]", "", (name or "").upper()) or None


def localized(value):
    """Blizzard returns plain strings when a locale is given, objects otherwise."""
    if isinstance(value, dict):
        return value.get("en_US") or next(iter(value.values()), None)
    return value


def recipe_details(api, static_ns, recipe_id, cache):
    if recipe_id in cache:
        return cache[recipe_id]
    detail = {}
    try:
        data = api.get(f"/data/wow/recipe/{recipe_id}", static_ns)
        item = data.get("crafted_item") or data.get("alliance_crafted_item") or data.get("horde_crafted_item")
        if item:
            detail["itemId"] = item.get("id")
        qty = data.get("crafted_quantity") or {}
        low = qty.get("value") or qty.get("minimum")
        if low and low > 1:
            detail["numMade"] = int(low)
            if qty.get("maximum") and qty["maximum"] > low:
                detail["numMadeMax"] = int(qty["maximum"])
        detail["reagents"] = [
            {"name": localized(r["reagent"].get("name")), "itemId": r["reagent"].get("id"), "count": r.get("quantity", 1)}
            for r in data.get("reagents", []) if r.get("reagent")
        ]
    except ApiError as e:
        print(f"    recipe {recipe_id}: {e}", file=sys.stderr)
    cache[recipe_id] = detail
    return detail


def convert_profession(entry, api, cfg, cache):
    """Turns one primaries/secondaries entry into the site's profession format."""
    name = localized(entry.get("profession", {}).get("name"))
    tiers = entry.get("tiers")
    if not tiers:  # flat shape (no expansion tiers)
        tiers = [{"skill_points": entry.get("skill_points"), "max_skill_points": entry.get("max_skill_points"),
                  "known_recipes": entry.get("known_recipes", [])}]
    # With several expansion tiers, show the one with the highest cap.
    main = max(tiers, key=lambda t: (t.get("max_skill_points") or 0, t.get("skill_points") or 0))
    multi = len(tiers) > 1
    recipes = []
    for tier in tiers:
        for r in tier.get("known_recipes", []):
            rec = {"name": localized(r.get("name")), "recipeId": r.get("id"), "learned": True, "reagents": []}
            if multi and tier.get("tier"):
                rec["category"] = localized(tier["tier"].get("name"))
            if cfg.get("recipeDetails") and cfg.get("staticNamespace") and r.get("id"):
                rec.update(recipe_details(api, cfg["staticNamespace"], r["id"], cache))
            recipes.append(rec)
    recipes.sort(key=lambda r: ((r.get("category") or "~"), r["name"] or ""))
    return {"name": name, "skill": main.get("skill_points"), "maxSkill": main.get("max_skill_points"),
            "scannedAt": int(time.time()), "recipes": recipes}


def fetch_character(api, cfg, ch, cache):
    ns = cfg["namespace"]
    realm_slug = ch.get("realmSlug") or slug(ch["realm"])
    name = urllib.parse.quote(ch["name"].lower())
    base = f"/profile/wow/character/{realm_slug}/{name}"
    profile = api.get(base, ns)
    try:
        profs = api.get(f"{base}/professions", ns)
    except ApiError as e:
        if e.status != 404:
            raise
        print(f"  {ch['name']}: the API has no professions for this character/namespace (404).")
        profs = {}
    professions = [convert_profession(p, api, cfg, cache) for p in profs.get("primaries", []) + profs.get("secondaries", [])]
    last_login = profile.get("last_login_timestamp")
    return {
        "name": profile.get("name") or ch["name"],
        "realm": localized((profile.get("realm") or {}).get("name")) or ch["realm"],
        "class": localized((profile.get("character_class") or {}).get("name")),
        "classFile": class_file(localized((profile.get("character_class") or {}).get("name"))),
        "race": localized((profile.get("race") or {}).get("name")),
        "faction": localized((profile.get("faction") or {}).get("name")),
        "level": profile.get("level"),
        "guild": localized((profile.get("guild") or {}).get("name")),
        "updatedAt": int(last_login / 1000) if last_login else int(time.time()),
        "professions": professions,
    }


def load_config():
    with open(CONFIG, encoding="utf-8") as f:
        return json.load(f)


def credentials():
    cid, secret = os.environ.get("BLIZZARD_CLIENT_ID"), os.environ.get("BLIZZARD_CLIENT_SECRET")
    if not cid or not secret:
        sys.exit("Set BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET (see https://develop.battle.net/access/clients).")
    return cid, secret


def probe(cfg):
    region = cfg.get("region", "us")
    api = Api(get_token(*credentials()), region, cfg.get("locale", "en_US"))
    print(f"Realm index by namespace ({region}):")
    for ns in [n.format(r=region) for n in PROBE_NAMESPACES]:
        try:
            data = api.get("/data/wow/realm/index", ns)
            print(f"  {ns:32} OK, {len(data.get('realms', []))} realms")
        except ApiError as e:
            print(f"  {ns:32} HTTP {e.status}")
    print("If a *-forever-* namespace answers OK, put the matching profile-... name in docs/config.json.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--probe", action="store_true", help="test which namespaces answer, then exit")
    parser.add_argument("--strict", action="store_true", help="exit with an error if the API isn't available")
    parser.add_argument("--out", default=OUT)
    args = parser.parse_args()

    cfg = load_config().get("battlenet") or {}
    if args.probe:
        return probe(cfg)
    if not cfg.get("enabled"):
        print("battlenet.enabled is false in docs/config.json; nothing to do.")
        return
    if not cfg.get("characters"):
        sys.exit("Add characters to battlenet.characters in docs/config.json.")

    api = Api(get_token(*credentials()), cfg.get("region", "us"), cfg.get("locale", "en_US"))
    cache, characters, unavailable = {}, [], []
    for ch in cfg["characters"]:
        print(f"Fetching {ch['name']} - {ch['realm']} ({cfg['namespace']})")
        try:
            c = fetch_character(api, cfg, ch, cache)
        except ApiError as e:
            # 403: namespace not public. 404: character or namespace unknown.
            print(f"  not available: HTTP {e.status} {e.body}")
            unavailable.append(ch["name"])
            continue
        print(f"  {len(c['professions'])} professions: " + ", ".join(f"{p['name']} {p['skill']}/{p['maxSkill']}" for p in c["professions"]))
        characters.append(c)

    if not characters:
        msg = ("The Battle.net API returned no characters. WoW Forever may not be available in the API yet; "
               "run with --probe to check. The site is unchanged.")
        if args.strict:
            sys.exit(msg)
        print(msg)
        return

    export = {"format": "profession-hosting", "version": 1, "source": "battlenet",
              "game": "World of Warcraft Forever", "exportedAt": int(time.time()), "characters": characters}
    with open(args.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(export, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print(f"Wrote {args.out}" + (f" (skipped: {', '.join(unavailable)})" if unavailable else ""))


if __name__ == "__main__":
    main()
