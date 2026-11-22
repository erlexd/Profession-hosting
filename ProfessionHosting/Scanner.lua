-- Reads profession data from the game client.
--
-- WoW Forever runs a modern client, but which profession API it exposes can
-- change between patches, so every reader below checks that a function exists
-- and calls it through pcall. Three sources are supported, best first:
--   1. C_TradeSkillUI (modern): known AND unlearned recipes, recipe sources.
--   2. Legacy TradeSkill / Craft functions (classic-era): known recipes.
--   3. Profession trainers: recipes the trainer sells that you haven't learned.
local _, ns = ...

local Scanner = {}
ns.Scanner = Scanner

-- Calls fn safely. Returns nothing if fn is missing or errors.
local function try(fn, ...)
  if type(fn) ~= "function" then return nil end
  local ok, a, b, c, d, e, f, g, h = pcall(fn, ...)
  if ok then return a, b, c, d, e, f, g, h end
end
Scanner.try = try

local function linkId(link, kind)
  if type(link) ~= "string" then return nil end
  local id = link:match("|H" .. kind .. ":(%d+)") or link:match("^" .. kind .. ":(%d+)")
  return id and tonumber(id) or nil
end
Scanner.linkId = linkId

-- Removes WoW UI escape sequences (colors, textures, hyperlinks).
local function stripCodes(s)
  if type(s) ~= "string" then return nil end
  s = s:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")
  s = s:gsub("|H.-|h(.-)|h", "%1"):gsub("|T.-|t", ""):gsub("|A.-|a", "")
  s = s:gsub("|n", "\n"):gsub("\r", "")
  s = s:gsub("^%s+", ""):gsub("%s+$", "")
  if s == "" then return nil end
  return s
end
Scanner.stripCodes = stripCodes

function Scanner.ItemName(itemId)
  if not itemId then return nil end
  local name
  if C_Item and C_Item.GetItemNameByID then
    name = try(C_Item.GetItemNameByID, itemId)
  end
  if not name and GetItemInfo then
    name = try(GetItemInfo, itemId)
  end
  if not name and C_Item and C_Item.RequestLoadItemDataByID then
    try(C_Item.RequestLoadItemDataByID, itemId) -- cached for the next export
  end
  return name
end

-- Profession names used to pick professions out of the skill list when the
-- client has no GetProfessions(). Non-English clients fall back to the
-- "abandonable" flag, which only professions have.
local KNOWN_PROFESSIONS = {
  ["Alchemy"] = true, ["Blacksmithing"] = true, ["Enchanting"] = true,
  ["Engineering"] = true, ["Herbalism"] = true, ["Leatherworking"] = true,
  ["Mining"] = true, ["Skinning"] = true, ["Tailoring"] = true,
  ["Jewelcrafting"] = true, ["Inscription"] = true, ["Cooking"] = true,
  ["First Aid"] = true, ["Fishing"] = true, ["Camping"] = true,
  ["Archaeology"] = true,
}
Scanner.KNOWN_PROFESSIONS = KNOWN_PROFESSIONS

local MODERN_DIFFICULTY = { [0] = "optimal", [1] = "medium", [2] = "easy", [3] = "trivial" }

---------------------------------------------------------------------------
-- Skill levels for every profession (including gathering ones)
---------------------------------------------------------------------------
function Scanner.ScanSkillLevels()
  local found = {}

  if type(GetProfessions) == "function" and type(GetProfessionInfo) == "function" then
    local p = { try(GetProfessions) }
    for i = 1, 6 do
      if p[i] then
        local name, _, rank, maxRank = try(GetProfessionInfo, p[i])
        if name then found[name] = { skill = rank, maxSkill = maxRank } end
      end
    end
  end

  if next(found) == nil and type(GetNumSkillLines) == "function" then
    for i = 1, (try(GetNumSkillLines) or 0) do
      local name, isHeader, _, rank, _, _, maxRank, isAbandonable = try(GetSkillLineInfo, i)
      if name and not isHeader and (KNOWN_PROFESSIONS[name] or isAbandonable) then
        found[name] = { skill = rank, maxSkill = maxRank }
      end
    end
  end

  return found
end

---------------------------------------------------------------------------
-- 1. Modern C_TradeSkillUI
---------------------------------------------------------------------------
local function modernReagents(T, recipeId)
  local out = {}

  if T.GetRecipeSchematic then
    local schematic = try(T.GetRecipeSchematic, recipeId, false)
    if type(schematic) == "table" and type(schematic.reagentSlotSchematics) == "table" then
      local basicType = Enum and Enum.CraftingReagentType and Enum.CraftingReagentType.Basic or 1
      for _, slot in ipairs(schematic.reagentSlotSchematics) do
        local isBasic = slot.reagentType == nil or slot.reagentType == basicType
        local first = type(slot.reagents) == "table" and slot.reagents[1]
        if isBasic and slot.required ~= false and first and first.itemID then
          out[#out + 1] = {
            itemId = first.itemID,
            count = slot.quantityRequired,
            name = Scanner.ItemName(first.itemID),
          }
        end
      end
      return out
    end
  end

  if T.GetRecipeNumReagents then
    for j = 1, (try(T.GetRecipeNumReagents, recipeId) or 0) do
      local name, _, count = try(T.GetRecipeReagentInfo, recipeId, j)
      local link = try(T.GetRecipeReagentItemLink, recipeId, j)
      out[#out + 1] = { name = name, count = count, itemId = linkId(link, "item") }
    end
  end

  return out
end

local function modernProfessionLine(T)
  local info = try(T.GetBaseProfessionInfo)
  if type(info) == "table" and (info.parentProfessionName or info.professionName) then
    local name = info.parentProfessionName
    if not name or name == "" then name = info.professionName end
    return name, info.skillLevel, info.maxSkillLevel
  end
  if T.GetTradeSkillLine then
    -- Older signature: id, name, rank, maxRank. Even older: name, rank, maxRank.
    local a, b, c, d = try(T.GetTradeSkillLine)
    if type(a) == "number" then return b, c, d end
    if a then return a, b, c end
  end
  if type(GetTradeSkillLine) == "function" then
    return try(GetTradeSkillLine)
  end
end

function Scanner.ScanModern()
  local T = C_TradeSkillUI
  if type(T) ~= "table" or type(T.GetAllRecipeIDs) ~= "function" then return nil end

  -- Don't record someone else's linked profession, a guild list or an NPC crafter.
  if try(T.IsTradeSkillLinked) or try(T.IsTradeSkillGuild) or try(T.IsNPCCrafting) then
    return nil
  end

  local ids = try(T.GetAllRecipeIDs)
  if type(ids) ~= "table" or #ids == 0 then return nil end

  local profName, rank, maxRank = modernProfessionLine(T)
  if not profName or profName == "" or profName == "UNKNOWN" then return nil end

  local categories = {}
  local function categoryName(id)
    if not id then return nil end
    if categories[id] == nil then
      local info = try(T.GetCategoryInfo, id)
      categories[id] = type(info) == "table" and info.name or false
    end
    return categories[id] or nil
  end

  local recipes = {}
  for _, id in ipairs(ids) do
    local ri = try(T.GetRecipeInfo, id)
    if type(ri) == "table" and ri.name and not ri.isDummyRecipe and not ri.isGatheringRecipe and not ri.isRecraft then
      local learned = ri.learned and true or false
      local r = {
        name = ri.name,
        spellId = ri.recipeID or id,
        learned = learned,
        category = categoryName(ri.categoryID),
      }
      if learned then
        r.difficulty = MODERN_DIFFICULTY[ri.relativeDifficulty]
          or (type(ri.difficulty) == "string" and ri.difficulty) or nil
      end

      local itemLink = try(T.GetRecipeItemLink, id)
      r.itemId = linkId(itemLink, "item")
      if not r.itemId and T.GetRecipeOutputItemData then
        local out = try(T.GetRecipeOutputItemData, id)
        if type(out) == "table" then r.itemId = out.itemID end
      end

      local schematic = T.GetRecipeSchematic and try(T.GetRecipeSchematic, id, false)
      if type(schematic) == "table" and schematic.quantityMin and schematic.quantityMin > 1 then
        r.numMade = schematic.quantityMin
        if schematic.quantityMax and schematic.quantityMax > schematic.quantityMin then
          r.numMadeMax = schematic.quantityMax
        end
      end

      r.reagents = modernReagents(T, id)

      if not learned and T.GetRecipeSourceText then
        r.source = stripCodes(try(T.GetRecipeSourceText, id))
      end

      recipes[#recipes + 1] = r
    end
  end

  return { name = profName, skill = rank, maxSkill = maxRank, recipes = recipes, api = "C_TradeSkillUI" }
end

---------------------------------------------------------------------------
-- 2a. Legacy TradeSkill window (most professions in classic-era clients)
---------------------------------------------------------------------------
function Scanner.PrepareLegacyTradeSkill()
  -- Make every recipe visible: expand all headers and clear filters.
  try(ExpandTradeSkillSubClass, 0)
  try(SetTradeSkillSubClassFilter, 0, 1, 1)
  try(SetTradeSkillInvSlotFilter, 0, 1, 1)
  try(TradeSkillOnlyShowMakeable, false)
  if TradeSkillFrameAvailableFilterCheckButton then
    try(TradeSkillFrameAvailableFilterCheckButton.SetChecked, TradeSkillFrameAvailableFilterCheckButton, false)
  end
end

function Scanner.ScanLegacyTradeSkill()
  if type(GetTradeSkillLine) ~= "function" or type(GetNumTradeSkills) ~= "function" then return nil end
  if try(IsTradeSkillLinked) then return nil end

  local profName, rank, maxRank = try(GetTradeSkillLine)
  if not profName or profName == "" or profName == "UNKNOWN" then return nil end

  local recipes, category, partial = {}, nil, false
  for i = 1, (try(GetNumTradeSkills) or 0) do
    local name, kind, _, isExpanded = try(GetTradeSkillInfo, i)
    if kind == "header" or kind == "subheader" then
      category = name
      if not isExpanded then partial = true end
    elseif name then
      local itemLink = try(GetTradeSkillItemLink, i)
      local recipeLink = try(GetTradeSkillRecipeLink, i)
      local r = {
        name = name,
        category = category,
        difficulty = kind,
        learned = true,
        itemId = linkId(itemLink, "item"),
        spellId = linkId(recipeLink, "enchant") or linkId(recipeLink, "spell") or linkId(itemLink, "enchant"),
      }
      local minMade, maxMade = try(GetTradeSkillNumMade, i)
      if minMade and minMade > 1 then
        r.numMade = minMade
        if maxMade and maxMade > minMade then r.numMadeMax = maxMade end
      end
      r.reagents = {}
      for j = 1, (try(GetTradeSkillNumReagents, i) or 0) do
        local rName, _, rCount = try(GetTradeSkillReagentInfo, i, j)
        local rLink = try(GetTradeSkillReagentItemLink, i, j)
        r.reagents[#r.reagents + 1] = { name = rName, count = rCount, itemId = linkId(rLink, "item") }
      end
      recipes[#recipes + 1] = r
    end
  end

  if #recipes == 0 then return nil end
  return { name = profName, skill = rank, maxSkill = maxRank, recipes = recipes, partial = partial, api = "TradeSkill" }
end

---------------------------------------------------------------------------
-- 2b. Legacy Craft window (Enchanting in classic-era clients)
---------------------------------------------------------------------------
function Scanner.PrepareLegacyCraft()
  try(ExpandCraftSkillLine, 0)
end

function Scanner.ScanLegacyCraft()
  if type(GetNumCrafts) ~= "function" then return nil end

  -- Beast Training also uses the Craft window but has no skill line.
  local profName, rank, maxRank = try(GetCraftDisplaySkillLine)
  if not profName or profName == "" then return nil end

  local recipes, category, partial = {}, nil, false
  for i = 1, (try(GetNumCrafts) or 0) do
    local name, _, kind, _, isExpanded = try(GetCraftInfo, i)
    if kind == "header" then
      category = name
      if not isExpanded then partial = true end
    elseif name then
      local itemLink = try(GetCraftItemLink, i)
      local recipeLink = try(GetCraftRecipeLink, i)
      local r = {
        name = name,
        category = category,
        difficulty = kind,
        learned = true,
        itemId = linkId(itemLink, "item"),
        spellId = linkId(itemLink, "enchant") or linkId(recipeLink, "enchant") or linkId(recipeLink, "spell"),
      }
      r.reagents = {}
      for j = 1, (try(GetCraftNumReagents, i) or 0) do
        local rName, _, rCount = try(GetCraftReagentInfo, i, j)
        local rLink = try(GetCraftReagentItemLink, i, j)
        r.reagents[#r.reagents + 1] = { name = rName, count = rCount, itemId = linkId(rLink, "item") }
      end
      recipes[#recipes + 1] = r
    end
  end

  if #recipes == 0 then return nil end
  return { name = profName, skill = rank, maxSkill = maxRank, recipes = recipes, partial = partial, api = "Craft" }
end

---------------------------------------------------------------------------
-- 3. Profession trainers: what can still be learned
---------------------------------------------------------------------------
-- Returns { [professionName] = { [recipeName] = entry } } or nil.
function Scanner.ScanTrainer()
  if type(GetNumTrainerServices) ~= "function" or type(GetTrainerServiceInfo) ~= "function" then return nil end
  if type(IsTradeskillTrainer) == "function" and not try(IsTradeskillTrainer) then return nil end

  -- Show every service type while scanning, then restore the player's filters.
  local saved = {}
  for _, f in ipairs({ "available", "unavailable", "used" }) do
    if type(GetTrainerServiceTypeFilter) == "function" then
      saved[f] = try(GetTrainerServiceTypeFilter, f) and true or false
    end
    try(SetTrainerServiceTypeFilter, f, 1)
  end
  try(ExpandTrainerSkillLine, 0)

  local result, count = {}, 0
  for i = 1, (try(GetNumTrainerServices) or 0) do
    local name, _, category = try(GetTrainerServiceInfo, i)
    if name and category ~= "header" then
      local skillName, skillRank = try(GetTrainerServiceSkillReq, i)
      -- Rank-ups ("Tailoring - Journeyman") share the profession's name; skip them.
      if skillName and skillName ~= "" and name ~= skillName then
        result[skillName] = result[skillName] or {}
        result[skillName][name] = {
          name = name,
          learned = category == "used",
          minSkill = skillRank,
          cost = try(GetTrainerServiceCost, i),
          itemId = linkId(try(GetTrainerServiceItemLink, i), "item"),
          source = "Trainer",
        }
        count = count + 1
      end
    end
  end

  for f, wasShown in pairs(saved) do
    try(SetTrainerServiceTypeFilter, f, wasShown and 1 or 0)
  end

  if count == 0 then return nil end
  return result
end
