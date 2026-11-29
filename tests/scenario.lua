-- Sample character: Alchemy via the modern API, Tailoring + Enchanting via the
-- legacy API, an Enchanting trainer visit, and gathering skills.
ITEMS = {
  [13464]="Golden Sansam",[13465]="Mountain Silversage",[8925]="Crystal Vial",[13466]="Plaguebloom",
  [12359]="Thorium Bar",[12363]="Arcane Crystal",[8846]="Gromsblood",[13423]="Stonescale Oil",
  [13468]="Black Lotus",[18256]="Imbued Vial",[7068]="Elemental Fire",[13463]="Dreamfoil",
}
local function itemLink(id, name) return ("|cffffffff|Hitem:%d::::::::60:::::|h[%s]|h|r"):format(id, name or "x") end
C_Item = { GetItemNameByID = function(id) return ITEMS[id] end }

function GetNumSkillLines() return 6 end
local SKILLS = {
  {"Professions", true}, {"Alchemy", false, true, 300, 0, 0, 300, true},
  {"Mining", false, true, 300, 0, 0, 300, true}, {"Secondary Skills", true},
  {"Fishing", false, true, 150, 0, 0, 225, false}, {"Cooking", false, true, 225, 0, 0, 225, false},
}
function GetSkillLineInfo(i) return unpack(SKILLS[i]) end

local ns = LOAD(ADDON_DIR, {"Json.lua", "Scanner.lua", "ExportFrame.lua", "Core.lua"})
FIRE("ADDON_LOADED", "ProfessionHosting")
FIRE("PLAYER_LOGIN")

-- Modern API: Alchemy, including unlearned recipes and their sources.
local ALCH = {
  {17556,"Major Healing Potion",true,10,1,13446,{{13464,2},{13465,1},{8925,1}}},
  {17571,"Elixir of the Mongoose",true,11,0,13452,{{13465,2},{13466,2},{8925,1}}},
  {17187,"Transmute: Arcanite",true,12,1,12360,{{12359,1},{12363,1}}},
  {17635,"Flask of the Titans",false,13,nil,13510,{{8846,30},{13423,10},{13468,1},{18256,1}},"Drop: Upper Blackrock Spire"},
  {17574,"Greater Fire Protection Potion",false,10,nil,13457,{{7068,1},{13463,1},{8925,1}},"|cffffd100Drop:|r Fireguard Destroyer|nZone: Blackrock Depths"},
}
local CATS = {[10]="Potions",[11]="Elixirs",[12]="Transmutes",[13]="Flasks"}
local byId = {}; for _, r in ipairs(ALCH) do byId[r[1]] = r end
C_TradeSkillUI = {
  GetAllRecipeIDs = function() local t = {} for _, r in ipairs(ALCH) do t[#t+1] = r[1] end return t end,
  GetRecipeInfo = function(id) local r = byId[id]; return {recipeID=id, name=r[2], learned=r[3], categoryID=r[4], relativeDifficulty=r[5]} end,
  GetCategoryInfo = function(id) return {name=CATS[id]} end,
  GetRecipeItemLink = function(id) return itemLink(byId[id][6]) end,
  GetRecipeSchematic = function(id) local s = {} for _, x in ipairs(byId[id][7]) do s[#s+1] = {reagents={{itemID=x[1]}}, quantityRequired=x[2], reagentType=1} end
    return {reagentSlotSchematics=s, quantityMin=1, quantityMax=1} end,
  GetRecipeSourceText = function(id) return byId[id][8] end,
  GetBaseProfessionInfo = function() return {professionName="Alchemy", skillLevel=300, maxSkillLevel=300} end,
}
FIRE("TRADE_SKILL_SHOW"); FIRE("TRADE_SKILL_LIST_UPDATE"); FIRE("TRADE_SKILL_CLOSE")
C_TradeSkillUI = nil

-- Legacy TradeSkill: Tailoring.
local TAIL = {
  {"Cloth","header"},
  {"Bolt of Runecloth","trivial",14048,{{"Runecloth",14047,4}}},
  {"Mooncloth","optimal",14342,{{"Felcloth",14256,2}}},
  {"Bag","header"},
  {"Runecloth Bag","easy",14046,{{"Bolt of Runecloth",14048,5},{"Rugged Leather",8170,2},{"Rune Thread",14341,1}}},
  {"Mooncloth Bag","medium",14155,{{"Mooncloth",14342,4},{"Rune Thread",14341,1}}},
}
local expandedCalls = 0
function ExpandTradeSkillSubClass(i) expandedCalls = expandedCalls + 1 end
function GetTradeSkillLine() return "Tailoring", 285, 300 end
function GetNumTradeSkills() return #TAIL end
function GetTradeSkillInfo(i) local r = TAIL[i]; return r[1], r[2], 0, true end
function GetTradeSkillItemLink(i) return TAIL[i][3] and itemLink(TAIL[i][3], TAIL[i][1]) end
function GetTradeSkillNumMade(i) return 1, 1 end
function GetTradeSkillNumReagents(i) return #(TAIL[i][4] or {}) end
function GetTradeSkillReagentInfo(i, j) local x = TAIL[i][4][j]; return x[1], "tex", x[3], 0 end
function GetTradeSkillReagentItemLink(i, j) local x = TAIL[i][4][j]; return itemLink(x[2], x[1]) end
FIRE("TRADE_SKILL_SHOW"); FIRE("TRADE_SKILL_UPDATE"); FIRE("TRADE_SKILL_CLOSE")
assert(expandedCalls == 1, "expand all headers once")

-- Legacy Craft: Enchanting (no headers).
local ENCH = {
  {"Enchant Bracer - Minor Health",7418,"trivial",{{"Strange Dust",10940,1}}},
  {"Enchant Chest - Minor Health",7420,"trivial",{{"Strange Dust",10940,1}}},
  {"Runed Copper Rod",7421,"trivial",{{"Copper Rod",6217,1},{"Strange Dust",10940,1},{"Lesser Magic Essence",10938,1}},6218},
  {"Enchant Boots - Minor Speed",13890,"medium",{{"Small Radiant Shard",11177,1},{"Aquamarine",7909,1},{"Iron Ore",2772,1}}},
  {"Enchant Weapon - Crusader",20034,"optimal",{{"Large Brilliant Shard",14344,4},{"Righteous Orb",12811,2}}},
}
function GetCraftDisplaySkillLine() return "Enchanting", 290, 300 end
function GetNumCrafts() return #ENCH end
function GetCraftInfo(i) local r = ENCH[i]; return r[1], "", r[3], 0, true end
function GetCraftItemLink(i) local r = ENCH[i]; if r[5] then return itemLink(r[5], r[1]) end return ("|cffffffff|Henchant:%d|h[%s]|h|r"):format(r[2], r[1]) end
function GetCraftRecipeLink(i) return ("|Henchant:%d|h[x]|h"):format(ENCH[i][2]) end
function GetCraftNumReagents(i) return #ENCH[i][4] end
function GetCraftReagentInfo(i, j) local x = ENCH[i][4][j]; return x[1], "tex", x[3], 0 end
function GetCraftReagentItemLink(i, j) local x = ENCH[i][4][j]; return itemLink(x[2], x[1]) end
FIRE("CRAFT_SHOW"); FIRE("CRAFT_UPDATE"); FIRE("CRAFT_CLOSE")

-- Enchanting trainer.
local TRAIN = {
  {"Enchanting","Artisan","header"},
  {"Enchanting","Artisan","used","Enchanting",250,0},
  {"Enchant Bracer - Minor Health","","used","Enchanting",1,10},
  {"Enchant Chest - Major Health","","unavailable","Enchanting",295,48000},
  {"Enchant Bracer - Greater Intellect","","available","Enchanting",255,28000},
  {"Enchant Boots - Greater Stamina","","available","Enchanting",260,30000},
}
local filters = {available=1, unavailable=nil, used=nil}
function IsTradeskillTrainer() return true end
function GetTrainerServiceTypeFilter(f) return filters[f] end
function SetTrainerServiceTypeFilter(f, v) filters[f] = (v == 1) and 1 or nil end
function GetNumTrainerServices() return #TRAIN end
function GetTrainerServiceInfo(i) local t = TRAIN[i]; return t[1], t[2], t[3] end
function GetTrainerServiceSkillReq(i) local t = TRAIN[i]; return t[4], t[5], true end
function GetTrainerServiceCost(i) return TRAIN[i][6] end
FIRE("TRAINER_SHOW")
assert(filters.available == 1 and filters.unavailable == nil and filters.used == nil, "trainer filters restored")

FIRE("SKILL_LINES_CHANGED")
SlashCmdList.PROFESSIONHOSTING("status")

-- /ph opens the window on this character with every profession.
SlashCmdList.PROFESSIONHOSTING("")
local F = ns.exportFrame
assert(F.charSelect:GetValue() == "Yourname-Forever", "defaults to the current character")
assert(F.profSelect:GetValue() == "*", "defaults to all professions")
local full = F.exportText
local listed = {}
for _, o in ipairs(F.profSelect.options) do listed[#listed + 1] = o.value end
assert(table.concat(listed, ","):find("Enchanting") and table.concat(listed, ","):find("Mining"), "profession dropdown lists the character's professions")

-- Picking one profession exports only that one, marked as a partial upload.
F.profSelect:Choose("Enchanting")
local ench = F.exportText
assert(#ench < #full / 2, "one profession is much smaller")
assert(ench:find('"scope":"profession"') and ench:find("Enchant Weapon - Crusader", 1, true), "has Enchanting")
assert(not ench:find("Tailoring") and not ench:find("Alchemy"), "has nothing else")

-- The choice is remembered, and /ph <profession> picks one directly.
SlashCmdList.PROFESSIONHOSTING("")
assert(F.profSelect:GetValue() == "Enchanting", "remembers the last profession")
SlashCmdList.PROFESSIONHOSTING("tail")
assert(F.profSelect:GetValue() == "Tailoring" and not F.exportText:find("Enchant "), "/ph tail -> Tailoring")
SlashCmdList.PROFESSIONHOSTING("me")
assert(F.profSelect:GetValue() == "*", "/ph me -> everything for this character")

SlashCmdList.PROFESSIONHOSTING("all")
EXPORT = F.exportText
assert(not EXPORT:find('"scope"'), "full export has no scope")
FIRE("PLAYER_LOGOUT")
assert(ProfessionHostingDB.lastExport and not ProfessionHostingDB.lastExport:find('"scope"'), "logout always saves the full export")

-- Switching characters keeps the profession if the other character has it.
ProfessionHostingDB.characters["Alt-Forever"] = { name = "Alt", realm = "Forever", professions = {
  Enchanting = { name = "Enchanting", skill = 100, maxSkill = 150, recipes = { { name = "Enchant Bracer - Minor Health", learned = true, reagents = {} } } },
} }
SlashCmdList.PROFESSIONHOSTING("tailoring")
local charValues = {}
for _, o in ipairs(F.charSelect.options) do charValues[#charValues + 1] = o.value end
assert(table.concat(charValues, ",") == "Yourname-Forever,Alt-Forever,*", "you first, then alts, then all: " .. table.concat(charValues, ","))
F.charSelect:Choose("Alt-Forever")
assert(F.profSelect:GetValue() == "*", "Alt has no Tailoring, so it falls back to all professions")
F.profSelect:Choose("Enchanting")
F.charSelect:Choose("Yourname-Forever")
assert(F.profSelect:GetValue() == "Enchanting", "Enchanting is kept when switching back")
F.charSelect:Choose("*")
assert(F.exportText:find('"name":"Alt"', 1, true) and F.exportText:find('"name":"Yourname"', 1, true) and not F.exportText:find("Tailoring"), "all characters, Enchanting only")
ProfessionHostingDB.characters["Alt-Forever"] = nil

SlashCmdList.PROFESSIONHOSTING("hide yourname")
SlashCmdList.PROFESSIONHOSTING("show Yourname-Forever")
SlashCmdList.PROFESSIONHOSTING("bogus")
return EXPORT
