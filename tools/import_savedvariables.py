#!/usr/bin/env python3
"""Copy the latest Profession Hosting export from WoW's SavedVariables into the website.

The addon writes a ready-made JSON export into its SavedVariables file every
time you log out or /reload. This script pulls it out and saves it as
docs/data/profile.json, so you don't have to copy/paste from the game.

Usage:
  python tools/import_savedvariables.py --wow "C:\\Program Files (x86)\\World of Warcraft\\_forever_"
  python tools/import_savedvariables.py path/to/WTF/Account/NAME/SavedVariables/ProfessionHosting.lua

Then commit and push docs/data/profile.json.
"""
import argparse
import glob
import json
import os
import re
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(REPO_ROOT, "docs", "data", "profile.json")

SIMPLE_ESCAPES = {
    "n": b"\n", "t": b"\t", "r": b"\r", "a": b"\a", "b": b"\b",
    "f": b"\f", "v": b"\v", "\\": b"\\", '"': b'"', "'": b"'", "\n": b"\n",
}


def read_lua_string(text, start):
    """Decode the double-quoted Lua string literal that begins at text[start]."""
    assert text[start] == '"'
    out = bytearray()
    i = start + 1
    while i < len(text):
        ch = text[i]
        if ch == '"':
            return out.decode("utf-8", errors="replace")
        if ch == "\\":
            nxt = text[i + 1]
            if nxt in SIMPLE_ESCAPES:
                out += SIMPLE_ESCAPES[nxt]
                i += 2
                continue
            m = re.match(r"\d{1,3}", text[i + 1:i + 4])
            if m:
                out.append(int(m.group(0)))
                i += 1 + len(m.group(0))
                continue
            raise ValueError(f"unsupported escape \\{nxt} at offset {i}")
        out += ch.encode("utf-8")
        i += 1
    raise ValueError("unterminated string in SavedVariables file")


def find_saved_variables(wow_dir):
    pattern = os.path.join(wow_dir, "WTF", "Account", "*", "SavedVariables", "ProfessionHosting.lua")
    files = glob.glob(pattern)
    if not files:
        sys.exit(f"No ProfessionHosting.lua found under {pattern}\n"
                 "Log in with the addon enabled, then log out (or /reload) so the game writes it.")
    # If several accounts have one, use the most recently written.
    return max(files, key=os.path.getmtime)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("savedvariables", nargs="?", help="path to ProfessionHosting.lua")
    parser.add_argument("--wow", help="your WoW Forever folder (the one containing WTF and Interface)")
    parser.add_argument("--out", default=DEFAULT_OUT, help=f"output file (default: {DEFAULT_OUT})")
    args = parser.parse_args()

    if args.savedvariables:
        path = args.savedvariables
    elif args.wow:
        path = find_saved_variables(args.wow)
    else:
        parser.error("give the path to ProfessionHosting.lua or use --wow")

    with open(path, encoding="utf-8", errors="replace") as f:
        text = f.read()

    m = re.search(r'\["lastExport"\]\s*=\s*"', text)
    if not m:
        sys.exit(f"{path} has no export yet. Open your profession windows in game, then log out or /reload.")

    data = json.loads(read_lua_string(text, m.end() - 1))
    if data.get("format") != "profession-hosting":
        sys.exit("That doesn't look like a Profession Hosting export.")

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write("\n")

    print(f"Read {path}")
    for c in data.get("characters", []):
        profs = ", ".join(f'{p["name"]} {p.get("skill", "?")}/{p.get("maxSkill", "?")}' for p in c.get("professions", []))
        print(f'  {c.get("name")}-{c.get("realm")}: {profs or "no professions"}')
    print(f"Wrote {args.out}")
    print("Next: git add docs/data/profile.json && git commit -m \"Update professions\" && git push")


if __name__ == "__main__":
    main()
