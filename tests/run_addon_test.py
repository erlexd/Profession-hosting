#!/usr/bin/env python3
"""Runs the addon against a mocked WoW API (pip install lupa).

  python tests/run_addon_test.py                      # check that the scan + export work
  python tests/run_addon_test.py --write-sample       # also regenerate docs/data/profile.json
"""
import json
import os
import sys

from lupa import lua51

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

lua = lua51.LuaRuntime(unpack_returned_tuples=True)
lua.globals().ADDON_DIR = os.path.join(ROOT, "ProfessionHosting")
with open(os.path.join(HERE, "mock_wow.lua")) as f:
    lua.execute(f.read())
with open(os.path.join(HERE, "scenario.lua")) as f:
    data = json.loads(lua.execute(f.read()))

profs = {p["name"]: p for p in data["characters"][0]["professions"]}
assert {"Alchemy", "Tailoring", "Enchanting", "Mining"} <= set(profs), profs.keys()
missing = lambda p: sorted(r["name"] for r in profs[p]["recipes"] if r["learned"] is False)
assert missing("Alchemy") == ["Flask of the Titans", "Greater Fire Protection Potion"]
assert missing("Enchanting") == ["Enchant Boots - Greater Stamina", "Enchant Bracer - Greater Intellect", "Enchant Chest - Major Health"]
assert any(r.get("spellId") == 20034 for r in profs["Enchanting"]["recipes"])
print("addon test passed")

if "--write-sample" in sys.argv:
    # Add a few hand-written alts on other realms so the Characters & realms tab has something to show.
    with open(os.path.join(HERE, "sample_alts.json"), encoding="utf-8") as f:
        alts = json.load(f)
    for alt in alts:
        alt["updatedAt"] = data["exportedAt"] - alt.pop("ageDays") * 86400
    data["characters"] += alts
    with open(os.path.join(ROOT, "docs", "data", "profile.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"sample": True, **data}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote docs/data/profile.json")
