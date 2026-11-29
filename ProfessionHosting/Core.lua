-- Events, saved data and slash commands.
local ADDON_NAME, ns = ...
local Scanner, Json = ns.Scanner, ns.Json
local try = Scanner.try

local PREFIX = "|cff33ccffProfession Hosting|r: "
local DB

local function say(msg)
  DEFAULT_CHAT_FRAME:AddMessage(PREFIX .. msg)
end

---------------------------------------------------------------------------
-- Saved data
---------------------------------------------------------------------------
local function charKey()
  return (UnitName("player") or "Unknown") .. "-" .. (GetRealmName() or "Unknown")
end

local function currentChar()
  local key = charKey()
  local c = DB.characters[key]
  if not c then
    c = { professions = {} }
    DB.characters[key] = c
  end
  c.name = UnitName("player")
  c.realm = GetRealmName()
  c.class, c.classFile = UnitClass("player")
  c.race = UnitRace("player")
  c.faction = UnitFactionGroup("player")
  c.level = UnitLevel("player")
  return c
end

local function countRecipes(recipes)
  local known, missing = 0, 0
  for _, r in ipairs(recipes or {}) do
    if r.learned == false then missing = missing + 1 else known = known + 1 end
  end
  return known, missing
end

local function storeProfession(p)
  local c = currentChar()
  local rec = c.professions[p.name] or { name = p.name }
  if p.skill and p.skill > 0 then rec.skill = p.skill end
  if p.maxSkill and p.maxSkill > 0 then rec.maxSkill = p.maxSkill end
  rec.recipes = p.recipes
  rec.api = p.api
  rec.partial = p.partial or nil
  rec.scannedAt = time()
  c.professions[p.name] = rec
  c.updatedAt = time()

  local known, missing = countRecipes(rec.recipes)
  local signature = known .. ":" .. missing .. ":" .. tostring(rec.skill)
  if rec.signature ~= signature then
    rec.signature = signature
    local text = ("saved %s %s/%s - %d known"):format(p.name, tostring(rec.skill or "?"), tostring(rec.maxSkill or "?"), known)
    if missing > 0 then text = text .. (", %d not learned"):format(missing) end
    if p.partial then text = text .. " |cffff9900(some categories were collapsed - expand them and reopen)|r" end
    say(text .. ". Type /ph to export.")
  end
end

local function updateSkillLevels()
  local levels = Scanner.ScanSkillLevels()
  if not levels or next(levels) == nil then return end
  local c = currentChar()
  for name, lvl in pairs(levels) do
    local rec = c.professions[name] or { name = name }
    rec.skill, rec.maxSkill = lvl.skill, lvl.maxSkill
    c.professions[name] = rec
  end
  -- Drop professions that were unlearned and never had recipes scanned.
  for name, rec in pairs(c.professions) do
    if not levels[name] and not rec.recipes and not rec.trainer then
      c.professions[name] = nil
    end
  end
  c.updatedAt = c.updatedAt or time()
end

local function storeTrainer(result)
  local c = currentChar()
  for profName, entries in pairs(result) do
    local rec = c.professions[profName] or { name = profName }
    rec.trainer = rec.trainer or {}
    local new = 0
    for name, entry in pairs(entries) do
      if not rec.trainer[name] and not entry.learned then new = new + 1 end
      rec.trainer[name] = entry
    end
    c.professions[profName] = rec
    c.updatedAt = time()
    if new > 0 then say(("noted %d trainer recipe(s) you can still learn for %s."):format(new, profName)) end
  end
end

---------------------------------------------------------------------------
-- Export
---------------------------------------------------------------------------
local function copyRecipe(r)
  local copy = {}
  for k, v in pairs(r) do copy[k] = v end
  if r.reagents then
    copy.reagents = {}
    for i, reagent in ipairs(r.reagents) do
      if not reagent.name and reagent.itemId then reagent.name = Scanner.ItemName(reagent.itemId) end
      copy.reagents[i] = { name = reagent.name, itemId = reagent.itemId, count = reagent.count }
    end
  end
  return copy
end

local function sortRecipes(a, b)
  local la, lb = a.learned ~= false, b.learned ~= false
  if la ~= lb then return la end
  local ca, cb = a.category or "~", b.category or "~"
  if ca ~= cb then return ca < cb end
  return (a.name or "") < (b.name or "")
end

local function buildProfession(p)
  local recipes, byName = {}, {}
  for _, r in ipairs(p.recipes or {}) do
    local copy = copyRecipe(r)
    recipes[#recipes + 1] = copy
    byName[copy.name] = copy
  end
  -- Merge what trainers told us: fills in skill/cost for unlearned recipes and
  -- adds trainer recipes the profession window didn't list.
  for name, t in pairs(p.trainer or {}) do
    local existing = byName[name]
    if existing then
      if existing.learned == false then
        existing.minSkill = existing.minSkill or t.minSkill
        existing.cost = existing.cost or t.cost
        existing.source = existing.source or "Trainer"
      end
    elseif not p.recipes or not t.learned then
      recipes[#recipes + 1] = {
        name = name, learned = t.learned and true or false, minSkill = t.minSkill,
        cost = t.cost, itemId = t.itemId, source = "Trainer", reagents = {},
      }
    end
  end
  table.sort(recipes, sortRecipes)
  return {
    name = p.name, skill = p.skill, maxSkill = p.maxSkill,
    scannedAt = p.scannedAt, partial = p.partial or nil, recipes = recipes,
  }
end

-- opts.key: only this character (default: every character not hidden)
-- opts.prof: only this profession. The export is then marked scope="profession"
--            so the upload server adds it to the character instead of replacing it.
local function buildExport(opts)
  opts = opts or {}
  local characters, stats = {}, { chars = 0, profs = 0, known = 0, missing = 0 }
  for key, c in pairs(DB.characters) do
    if (opts.key and key == opts.key) or (not opts.key and not DB.hidden[key]) then
      local profs = {}
      for _, p in pairs(c.professions or {}) do
        if not opts.prof or p.name == opts.prof then
          local built = buildProfession(p)
          local known, missing = countRecipes(built.recipes)
          stats.known, stats.missing = stats.known + known, stats.missing + missing
          profs[#profs + 1] = built
        end
      end
      table.sort(profs, function(a, b) return #a.recipes > #b.recipes or (#a.recipes == #b.recipes and a.name < b.name) end)
      stats.profs = stats.profs + #profs
      if #profs > 0 or not opts.prof then
        stats.chars = stats.chars + 1
        characters[#characters + 1] = {
        name = c.name, realm = c.realm, class = c.class, classFile = c.classFile,
          race = c.race, faction = c.faction, level = c.level, updatedAt = c.updatedAt,
          professions = profs,
        }
      end
    end
  end
  table.sort(characters, function(a, b) return (a.updatedAt or 0) > (b.updatedAt or 0) end)
  local export = {
    format = "profession-hosting",
    version = 1,
    game = "World of Warcraft Forever",
    exportedAt = time(),
    scope = opts.prof and "profession" or nil,
    characters = characters,
  }
  return Json.Encode(export), stats
end
ns.BuildExport = function(opts) return buildExport(opts) end

---------------------------------------------------------------------------
-- Export window (character + profession dropdowns)
---------------------------------------------------------------------------
local ALL = ns.EXPORT_ALL

local function characterOptions()
  local me = charKey()
  local keys = {}
  for key in pairs(DB.characters) do
    if not DB.hidden[key] or key == me then keys[#keys + 1] = key end
  end
  table.sort(keys, function(a, b)
    if a == b then return false end
    if a == me then return true end
    if b == me then return false end
    return a < b
  end)
  local options = {}
  for _, key in ipairs(keys) do
    options[#options + 1] = { value = key, text = key == me and (key .. " (you)") or key }
  end
  if #keys > 1 then options[#options + 1] = { value = ALL, text = "All characters" } end
  return options
end

local function professionOptions(selectedChar)
  local totals, names = {}, {}
  for key, c in pairs(DB.characters) do
    if (selectedChar == ALL and not DB.hidden[key]) or key == selectedChar then
      for name, p in pairs(c.professions or {}) do
        local t = totals[name]
        if not t then
          t = { known = 0, skill = p.skill, maxSkill = p.maxSkill }
          totals[name] = t
          names[#names + 1] = name
        end
        local known, missing = countRecipes(buildProfession(p).recipes)
        t.known = t.known + known
        t.missing = (t.missing or 0) + missing
      end
    end
  end
  table.sort(names, function(a, b) return totals[a].known > totals[b].known or (totals[a].known == totals[b].known and a < b) end)
  local options = { { value = ALL, text = "All professions" } }
  for _, name in ipairs(names) do
    local t = totals[name]
    local text = name
    if selectedChar ~= ALL and t.skill then text = ("%s %s/%s"):format(name, tostring(t.skill), tostring(t.maxSkill or "?")) end
    if t.known > 0 then text = text .. (" - %d recipes"):format(t.known) end
    options[#options + 1] = { value = name, text = text }
  end
  return options
end

local function exportFor(selectedChar, prof)
  local opts = { key = selectedChar ~= ALL and selectedChar or nil, prof = prof ~= ALL and prof or nil }
  local text, s = buildExport(opts)
  if s.chars == 0 then
    return "", "Nothing to export for this choice yet. Open the profession window in game first."
  end
  local who = opts.key or ("%d characters"):format(s.chars)
  local what = opts.prof or ("%d professions"):format(s.profs)
  local summary = ("%s - %s: %d known"):format(who, what, s.known)
  if s.missing > 0 then summary = summary .. (", %d not learned"):format(s.missing) end
  summary = summary .. (" (%d KB)"):format(math.ceil(#text / 1024))
  return text, summary
end

local function showExport(selectedChar, prof)
  if next(DB.characters) == nil then
    say("nothing recorded yet. Open each of your profession windows (and visit trainers) first.")
    return
  end
  local me = charKey()
  if not selectedChar then
    selectedChar = DB.characters[me] and me or ALL
  end
  ns.OpenExport({
    characters = characterOptions,
    professions = professionOptions,
    build = exportFor,
    char = selectedChar,
    prof = prof or DB.lastExportProfession or ALL,
    remember = function(_, p) DB.lastExportProfession = p end,
  })
end

-- "/ph ench" -> "Enchanting" (any recorded profession, case-insensitive prefix).
local function findProfession(arg)
  arg = (arg or ""):lower()
  if arg == "" then return nil end
  local found
  for _, c in pairs(DB.characters) do
    for name in pairs(c.professions or {}) do
      local lower = name:lower()
      if lower == arg then return name end
      if lower:sub(1, #arg) == arg then found = found or name end
    end
  end
  return found
end

---------------------------------------------------------------------------
-- Slash commands
---------------------------------------------------------------------------
local function findKey(arg)
  if not arg or arg == "" then return charKey() end
  arg = arg:lower()
  for key in pairs(DB.characters) do
    if key:lower() == arg or key:lower():match("^" .. arg:gsub("%p", "%%%0") .. "%-") then return key end
  end
end

local function printStatus()
  say("stored characters:")
  for key, c in pairs(DB.characters) do
    local parts = {}
    for name, p in pairs(c.professions or {}) do
      local known, missing = countRecipes(p.recipes)
      parts[#parts + 1] = ("%s %s/%s (%d/%d)"):format(name, tostring(p.skill or "?"), tostring(p.maxSkill or "?"), known, missing)
    end
    table.sort(parts)
    DEFAULT_CHAT_FRAME:AddMessage(("  %s%s: %s"):format(key, DB.hidden[key] and " |cff888888(hidden)|r" or "",
      #parts > 0 and table.concat(parts, ", ") or "no professions"))
  end
  DEFAULT_CHAT_FRAME:AddMessage("  (numbers in brackets: known / not learned recipes)")
end

local function printHelp()
  say("commands:")
  DEFAULT_CHAT_FRAME:AddMessage("  /ph - open the export window (pick a character and a profession)")
  DEFAULT_CHAT_FRAME:AddMessage("  /ph <profession> - export one profession of this character, e.g. /ph enchanting")
  DEFAULT_CHAT_FRAME:AddMessage("  /ph all - export every profession of all your characters")
  DEFAULT_CHAT_FRAME:AddMessage("  /ph status - list what has been recorded")
  DEFAULT_CHAT_FRAME:AddMessage("  /ph hide <name> | /ph show <name> - leave a character out of /ph")
  DEFAULT_CHAT_FRAME:AddMessage("  /ph forget <name> - delete a character's data")
  DEFAULT_CHAT_FRAME:AddMessage("  Tip: open every profession window once, and visit your trainers to record recipes you can still learn.")
end

SLASH_PROFESSIONHOSTING1 = "/ph"
SLASH_PROFESSIONHOSTING2 = "/profhost"
SlashCmdList.PROFESSIONHOSTING = function(input)
  local cmd, arg = (input or ""):match("^%s*(%S*)%s*(.-)%s*$")
  cmd = (cmd or ""):lower()
  if cmd == "" or cmd == "export" then
    showExport()
  elseif cmd == "me" then
    showExport(charKey(), ALL)
  elseif cmd == "all" then
    showExport(ALL, ALL)
  elseif cmd == "status" or cmd == "list" then
    printStatus()
  elseif cmd == "hide" or cmd == "show" or cmd == "forget" then
    local key = findKey(arg)
    if not key or not DB.characters[key] then
      say("no stored character matches '" .. arg .. "'. Try /ph status.")
    elseif cmd == "hide" then
      DB.hidden[key] = true
      say(key .. " will be left out of /ph.")
    elseif cmd == "show" then
      DB.hidden[key] = nil
      say(key .. " will be included in /ph.")
    else
      DB.characters[key], DB.hidden[key] = nil, nil
      say("deleted data for " .. key .. ".")
    end
  elseif findProfession(input:match("^%s*(.-)%s*$")) then
    showExport(DB.characters[charKey()] and charKey() or ALL, findProfession(input:match("^%s*(.-)%s*$")))
  else
    printHelp()
  end
end

---------------------------------------------------------------------------
-- Events
---------------------------------------------------------------------------
local pending = {}
local function schedule(key, delay, fn)
  if pending[key] then return end
  pending[key] = true
  local function run()
    pending[key] = nil
    local ok, err = pcall(fn)
    if not ok then say("|cffff5555scan failed:|r " .. tostring(err)) end
  end
  if C_Timer and C_Timer.After then C_Timer.After(delay, run) else run() end
end

local tradeOpen, craftOpen = false, false

local function scanTradeSkill()
  if not tradeOpen then return end
  local p = Scanner.ScanModern() or Scanner.ScanLegacyTradeSkill()
  if p then storeProfession(p) end
end

local function scanCraft()
  if not craftOpen then return end
  local p = Scanner.ScanLegacyCraft()
  if p then storeProfession(p) end
end

local handlers = {}

function handlers.ADDON_LOADED(name)
  if name ~= ADDON_NAME then return end
  ProfessionHostingDB = ProfessionHostingDB or {}
  DB = ProfessionHostingDB
  DB.version = 1
  DB.characters = DB.characters or {}
  DB.hidden = DB.hidden or {}
end

function handlers.PLAYER_LOGIN()
  currentChar()
  schedule("skills", 2, updateSkillLevels)
end

function handlers.SKILL_LINES_CHANGED()
  if DB then schedule("skills", 1, updateSkillLevels) end
end

function handlers.TRADE_SKILL_SHOW()
  tradeOpen = true
  Scanner.PrepareLegacyTradeSkill()
  schedule("trade", 0.5, scanTradeSkill)
end

function handlers.TRADE_SKILL_UPDATE()
  schedule("trade", 0.5, scanTradeSkill)
end
handlers.TRADE_SKILL_LIST_UPDATE = handlers.TRADE_SKILL_UPDATE
handlers.TRADE_SKILL_DATA_SOURCE_CHANGED = handlers.TRADE_SKILL_UPDATE
handlers.NEW_RECIPE_LEARNED = handlers.TRADE_SKILL_UPDATE

function handlers.TRADE_SKILL_CLOSE()
  tradeOpen = false
end

function handlers.CRAFT_SHOW()
  craftOpen = true
  Scanner.PrepareLegacyCraft()
  schedule("craft", 0.5, scanCraft)
end

function handlers.CRAFT_UPDATE()
  schedule("craft", 0.5, scanCraft)
end

function handlers.CRAFT_CLOSE()
  craftOpen = false
end

function handlers.TRAINER_SHOW()
  schedule("trainer", 0.5, function()
    local result = Scanner.ScanTrainer()
    if result then storeTrainer(result) end
  end)
end

function handlers.PLAYER_LOGOUT()
  -- Keep a ready-made export in SavedVariables for tools/import_savedvariables.py.
  local ok, text = pcall(buildExport)
  if ok then DB.lastExport = text end
end

local eventFrame = CreateFrame("Frame")
for event in pairs(handlers) do
  -- Not every client knows every event; unknown ones raise an error.
  pcall(eventFrame.RegisterEvent, eventFrame, event)
end
eventFrame:SetScript("OnEvent", function(_, event, ...)
  if event ~= "ADDON_LOADED" and not DB then return end
  handlers[event](...)
end)
