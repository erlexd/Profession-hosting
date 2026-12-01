#!/usr/bin/env node
// Installs or updates the Profession Hosting addon in WoW Forever.
//
//   npx --allow-git=all github:erlexd/Profession-hosting              install / update
//   npx --allow-git=all github:erlexd/Profession-hosting --wow "D:\Games\World of Warcraft"
//
// npx downloads the latest version of this repository each time, so running the
// same command again is how you update. The WoW folder is found automatically
// (or taken from --wow) and remembered for next time.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ADDON = "ProfessionHosting";
const FLAVOR = "_forever_";
const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ADDON);
const SETTINGS = path.join(os.homedir(), ".profession-hosting.json");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (flag("--help") || flag("-h")) {
  console.log(`Profession Hosting addon installer

Usage: npx --allow-git=all github:erlexd/Profession-hosting [options]

  --wow <folder>   Your World of Warcraft folder, or its ${FLAVOR} folder
  --uninstall      Remove the addon
  --help           Show this help

Run it again any time to update. The WoW folder is remembered in ${SETTINGS}.`);
  process.exit(0);
}

function version(dir) {
  try {
    const toc = fs.readFileSync(path.join(dir, `${ADDON}.toc`), "utf8");
    return (toc.match(/^## Version:\s*(.+)$/m) || [])[1]?.trim() || null;
  } catch {
    return null;
  }
}

// Accepts the WoW root, the _forever_ folder, or anything inside it.
function flavorDir(dir) {
  if (!dir) return null;
  let d = path.resolve(dir.replace(/^~(?=$|[\\/])/, os.homedir()));
  for (let i = 0; i < 4 && d; i++) {
    if (path.basename(d).toLowerCase() === FLAVOR) return fs.existsSync(d) ? d : null;
    if (fs.existsSync(path.join(d, FLAVOR))) return path.join(d, FLAVOR);
    const parent = path.dirname(d);
    if (parent === d) break;
    d = parent;
  }
  return null;
}

function registryInstallPaths() {
  if (process.platform !== "win32") return [];
  const out = [];
  for (const key of [
    "HKLM\\SOFTWARE\\WOW6432Node\\Blizzard Entertainment\\World of Warcraft",
    "HKLM\\SOFTWARE\\Blizzard Entertainment\\World of Warcraft",
  ]) {
    try {
      const text = execFileSync("reg", ["query", key, "/v", "InstallPath"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const m = text.match(/InstallPath\s+REG_SZ\s+(.+)/);
      if (m) out.push(m[1].trim());
    } catch { /* key not present */ }
  }
  return out;
}

function candidates() {
  const list = [];
  if (process.platform === "win32") {
    list.push(...registryInstallPaths());
    for (const drive of "CDEFGH") {
      for (const base of ["Program Files (x86)", "Program Files", "Games", "Blizzard", ""]) {
        list.push(path.join(`${drive}:\\`, base, "World of Warcraft"));
      }
    }
  } else if (process.platform === "darwin") {
    list.push("/Applications/World of Warcraft", path.join(os.homedir(), "Applications", "World of Warcraft"));
  } else {
    list.push(path.join(os.homedir(), "Games", "world-of-warcraft", "drive_c", "Program Files (x86)", "World of Warcraft"));
  }
  return list;
}

function readSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS, "utf8")); } catch { return {}; }
}

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const settings = readSettings();
let game = null;
if (option("--wow")) {
  game = flavorDir(option("--wow"));
  if (!game) fail(`Couldn't find a ${FLAVOR} folder in "${option("--wow")}". Point --wow at your World of Warcraft folder.`);
} else {
  game = flavorDir(settings.wow) || candidates().map(flavorDir).find(Boolean);
  if (!game) {
    fail(`Couldn't find World of Warcraft Forever. Run it again with your WoW folder, e.g.:

  npx --allow-git=all github:erlexd/Profession-hosting --wow "C:\\Program Files (x86)\\World of Warcraft"`);
  }
}

const addons = path.join(game, "Interface", "AddOns");
const target = path.join(addons, ADDON);

if (flag("--uninstall")) {
  if (!fs.existsSync(target)) fail(`The addon isn't installed in ${addons}.`);
  fs.rmSync(target, { recursive: true, force: true });
  console.log(`Removed ${target}`);
  process.exit(0);
}

if (!fs.existsSync(path.join(SOURCE, `${ADDON}.toc`))) fail(`Addon files are missing from this package (${SOURCE}).`);

const before = version(target);
const after = version(SOURCE);
fs.mkdirSync(addons, { recursive: true });
fs.rmSync(target, { recursive: true, force: true }); // drop files removed in newer versions
fs.cpSync(SOURCE, target, { recursive: true });
fs.writeFileSync(SETTINGS, JSON.stringify({ ...settings, wow: game }, null, 2));

if (!before) console.log(`Installed Profession Hosting ${after} in ${target}`);
else if (before === after) console.log(`Profession Hosting ${after} is up to date (reinstalled in ${target})`);
else console.log(`Updated Profession Hosting ${before} -> ${after} in ${target}`);
console.log("If the game is running, type /reload to load it.");
