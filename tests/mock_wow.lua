-- Minimal WoW API mock for headless testing.
local mt = { __index = function() return function() end end }
function CreateFrame(kind, name)
  local f = setmetatable({}, mt)
  f.RegisterEvent = function(self, e) EVENTS[e] = self end
  f.SetScript = function(self, s, fn) self["_" .. s] = fn end
  f.CreateFontString = function() return setmetatable({}, mt) end
  f.CreateTexture = function() return setmetatable({}, mt) end
  f.SetText = function(self, t) self.text = t end
  if name then _G[name] = f end
  return f
end
EVENTS = {}
TIMERS = {}
C_Timer = { After = function(d, fn) TIMERS[#TIMERS + 1] = fn end }
function FLUSH() while #TIMERS > 0 do local q = TIMERS; TIMERS = {}; for _, fn in ipairs(q) do fn() end end end
function FIRE(e, ...) local f = EVENTS[e]; if f then f._OnEvent(f, e, ...) end; FLUSH() end
UIParent = {}; UISpecialFrames = {}; tinsert = table.insert; SlashCmdList = {}
CHAT = {}
DEFAULT_CHAT_FRAME = { AddMessage = function(_, m) CHAT[#CHAT + 1] = m; if os.getenv("VERBOSE") then print("CHAT", m) end end }
function UnitName() return "Yourname" end
function GetRealmName() return "Forever" end
function UnitClass() return "Mage", "MAGE" end
function UnitRace() return "Gnome" end
function UnitFactionGroup() return "Alliance" end
function UnitLevel() return 60 end
time = os.time
function LOAD(dir, files)
  local ns = {}
  for _, file in ipairs(files) do
    local chunk = assert(loadfile(dir .. "/" .. file))
    chunk("ProfessionHosting", ns)
  end
  return ns
end
