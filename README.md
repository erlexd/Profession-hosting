# Profession Hosting

Show your **World of Warcraft Forever** professions on your own web page, and let other players
request crafts, enchants, and recipes you haven't learned yet.

It has two parts:

| Folder | What it is |
| --- | --- |
| `ProfessionHosting/` | The in-game addon. It records your skill levels, known recipes and recipes you're missing, and exports them as JSON. |
| `docs/` | A static website for GitHub Pages. Visitors browse and search your recipes, browse every character by realm, then send a request as an in-game whisper, a GitHub issue or plain text. |
| `worker/` | Optional upload server (Cloudflare Worker + R2 bucket). With it, players upload their own export on the site's **Upload** tab, one stored file per character. |
| `tools/` | `import_savedvariables.py` copies the addon's export into the site. `battlenet_sync.py` pulls professions from the Battle.net API (once Blizzard supports WoW Forever, see below). |

## 1. Install the addon

**Easiest on Windows: one PowerShell line, which also updates.** Open PowerShell (Start menu → type
"PowerShell") and paste:

```powershell
irm https://raw.githubusercontent.com/erlexd/Profession-hosting/main/install.ps1 | iex
```

It finds your WoW Forever folder, downloads the latest addon from this repository and installs it,
removing files from older versions. If it can't find the game, it asks for your World of Warcraft folder
once and remembers it. Paste the same line again whenever you want to update. Nothing else needs to be
installed. To remove the addon, run `$env:PH_UNINSTALL = 1` first, then the same line.

**With Node.js (any OS):** with [Node.js](https://nodejs.org) 18 or newer:

```bash
npx --allow-git=all github:erlexd/Profession-hosting
```

npm 12 and newer refuse to download packages from GitHub unless you pass `--allow-git=all`; older npm
versions accept it too. Add `--wow "D:\Games\World of Warcraft"` if it can't find the game, or
`--uninstall` to remove the addon.

**Or by hand:** copy the `ProfessionHosting` folder into your WoW Forever AddOns folder:

```
World of Warcraft\_forever_\Interface\AddOns\ProfessionHosting\ProfessionHosting.toc
```

The addon targets interface `16001`. If a client patch changes the number and the addon shows as
"out of date", tick **Load out of date AddOns** on the character screen or update the number in
`ProfessionHosting.toc`.

## 2. Record your professions

In game:

1. **Open each profession window once** (and the Enchanting window). The addon reads every recipe and
   prints `Profession Hosting: saved Tailoring 285/300 - 112 known…`.
2. **Visit your profession trainers** (optional). The addon notes trainer recipes you haven't learned yet,
   with the skill level and price they need.
3. Repeat on your alts if you want them on the page too.

Missing recipes come from two places:

- If the client has the modern `C_TradeSkillUI` API, the profession window already lists unlearned
  recipes with their source (drop, vendor, quest…). Those are all exported.
- Otherwise the addon falls back to the classic API, which only reports known recipes. It then lists
  missing recipes from what your trainers offer. You can also add full recipe lists yourself (see
  [Recipe databases](#optional-recipe-databases)).

Commands:

| Command | Does |
| --- | --- |
| `/ph` | Open the export window. Pick a **character** and a **profession** from the dropdowns |
| `/ph <profession>` | Open it on one profession of this character, e.g. `/ph enchanting` or `/ph tail` |
| `/ph me` | Every profession of this character |
| `/ph all` | Every profession of all your characters |
| `/ph status` | List what's been recorded |
| `/ph hide <name>` / `/ph show <name>` | Leave a character out of `/ph` or put it back |
| `/ph forget <name>` | Delete a character's data |

## 3. Publish the export

Use whichever of these is easier for you.

**Option A: Upload tab (recommended)**

Set up the upload server once (see [`worker/README.md`](worker/README.md)). Then anyone, you included:

1. Types `/ph`, picks a profession (or all of them) and presses **Ctrl+C**, or picks the addon's
   SavedVariables file (`WTF\Account\<ACCOUNT>\SavedVariables\ProfessionHosting.lua`).
2. Opens the site's **Upload** tab, pastes it, checks the character name and realm, and clicks **Upload**.

Uploading one profession at a time works: a single-profession export updates that profession and
keeps the character's others. An "all professions" export replaces the character completely, which also
removes professions you've dropped. Each character is stored on its own. The first upload gives an **edit key**, which is needed to update
or remove that character later. The uploader's browser remembers it.

**Option B: paste into the repo (no server needed)**

1. Type `/ph all`. The export is already selected, so press **Ctrl+C**. Use a full export here:
   pasting replaces the whole file.
2. On GitHub, open `docs/data/profile.json`, click the pencil (Edit), select everything, paste, and
   **Commit changes**.

**Option C: script**

The addon also saves the export to its SavedVariables file every time you log out or `/reload`.
With Python 3 installed:

```bash
python tools/import_savedvariables.py --wow "C:\Program Files (x86)\World of Warcraft\_forever_"
```

```bash
git add docs/data/profile.json && git commit -m "Update professions" && git push
```

The page updates a minute or two after the commit.

## 4. Turn on GitHub Pages (once)

Repository **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch `main`,
folder `/docs`. Your page will be at `https://<your-user>.github.io/Profession-hosting/`.

## 5. Configure the page

Edit `docs/config.json`:

| Key | Meaning |
| --- | --- |
| `siteTitle`, `tagline` | Heading and text at the top of the page |
| `whisperTarget` | Character that visitors whisper. Empty means each request goes to the character that crafts it |
| `discord` | Your Discord name, shown next to the request options. Empty hides it |
| `githubRepo` | `owner/repo` that receives "Post request on GitHub" issues. Empty hides the button |
| `wowhead.enabled` | Link recipe and reagent names to Wowhead |
| `wowhead.tooltips` | Show Wowhead hover tooltips and icons |
| `wowhead.base` | Wowhead database to link to, e.g. `https://www.wowhead.com/classic` |
| `recipeDatabases` | Optional extra recipe lists, see below |
| `uploadApi` | Address of your upload Worker. Empty hides the Upload tab. See [`worker/README.md`](worker/README.md) |
| `dataFiles` | Export files to show. Default `["data/profile.json"]`. Use `[]` to show only uploaded characters |
| `armoryUrl` | Optional link to each character's official Armory page. Placeholders: `{name}`, `{nameLower}`, `{realm}`, `{realmSlug}` |
| `battlenet` | Battle.net API sync, see below |

The included `docs/data/profile.json` is sample data (`"sample": true` shows a banner). It's replaced the
first time you publish your own export.

### How requests work

GitHub Pages only serves static files, so the site can't store requests itself. Visitors build a
request list on the page, then:

- **Copy whisper**: copies a ready `/w YourName …` message, split into chat-sized lines, to paste in game.
- **Post request on GitHub**: opens a pre-filled issue in this repo. Visitors need a free GitHub account,
  and you get a notification. Requests stay open until you close them.
- **Copy as plain text**: for Discord or anywhere else.

The page also adds up the materials needed for the requested crafts, so people can bring their own.

### Characters & realms tab

The second tab lists every character in the site's data, grouped by realm, with their professions and
skill levels. Visitors can filter by realm and profession, and search by character, guild or recipe.
A recipe search shows **who can craft it**, best skill first. Clicking a character or crafter opens their recipes.

To host more than your own alts (a guild or friends' crafting page), the easiest way is the Upload tab.
Without the upload server, have each person send you their `/ph` export, save it as e.g. `docs/data/friends/leafy.json`, and list it in `config.json`:

```json
"dataFiles": ["data/profile.json", "data/friends/leafy.json"]
```

When the same character appears in several files, the page merges them: the newest skill levels win and
recipe lists are combined. Requests for different crafters become separate whispers, one per crafter.

### Battle.net connection

A static GitHub Pages site can't log people in to Battle.net. Blizzard's sign-in and API both need a
client secret, which can't be put in a public page. Instead, a GitHub Action
(`.github/workflows/battlenet-sync.yml`) holds the secret and fetches your characters from the
Blizzard **Profile API** once a day. It writes `docs/data/battlenet.json`, and the page merges that
with the addon export. Characters from it get a "Battle.net" badge.

**Current status (November 2026): this doesn't work for WoW Forever yet.** Blizzard hasn't published a
Forever namespace. Community tests get `403 Forbidden` for every Forever namespace tried, and the
Classic Era API has no professions endpoint at all. The sync checks for this and leaves the site
unchanged until the API answers. The addon stays the main source, and the only one that knows about
recipes you're missing.

Setup, for when it becomes available:

1. Create an API client at https://develop.battle.net/access/clients (any redirect URL is fine).
2. In this repo: **Settings → Secrets and variables → Actions**, add `BLIZZARD_CLIENT_ID` and
   `BLIZZARD_CLIENT_SECRET`.
3. Run **Actions → Battle.net sync → Run workflow** with **probe** ticked. It lists which namespaces
   answer for your region.
4. In `docs/config.json`, set `battlenet.enabled` to `true`, set `namespace` (and `staticNamespace`
   for recipe details) to the ones that work, and list your characters:

   ```json
   "characters": [{ "name": "Yourname", "realm": "Your Realm" }]
   ```

After that it runs daily, or whenever you start it from the Actions tab.

### Optional: recipe databases

To list every recipe you're missing, including drops and vendor recipes that a classic-API client
can't report, add a JSON file per profession and register it in `config.json`:

```json
"recipeDatabases": { "Enchanting": "data/recipes/enchanting.json" }
```

```json
[
  { "name": "Enchant Weapon - Crusader", "spellId": 20034, "source": "Drop: Scarlet Spellbinder", "minSkill": 300 }
]
```

Each entry whose name isn't in your export is shown as "Not learned yet".

## Tests

```bash
pip install lupa
```

```bash
python tests/run_addon_test.py
```

```bash
python tests/test_battlenet_sync.py
```

```bash
cd worker && npm test
```

The first runs the addon against a fake WoW API (`--write-sample` regenerates the sample data). The second runs
the Battle.net sync against a fake Blizzard API. The third runs the upload Worker against an in-memory bucket.

## Export format

```jsonc
{
  "format": "profession-hosting", "version": 1, "exportedAt": 1795384726,
  "characters": [{
    "name": "Yourname", "realm": "Forever", "class": "Mage", "classFile": "MAGE", "level": 60,
    "professions": [{
      "name": "Enchanting", "skill": 290, "maxSkill": 300,
      "recipes": [{
        "name": "Enchant Weapon - Crusader", "spellId": 20034,
        "learned": true, "difficulty": "optimal", "category": "Weapon", // itemId for crafted items
        "reagents": [{ "name": "Large Brilliant Shard", "itemId": 14344, "count": 4 }],
        // not-learned recipes may also have: "source", "minSkill", "cost" (copper)
      }]
    }]
  }]
}
```
