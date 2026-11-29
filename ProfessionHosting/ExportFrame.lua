-- The export window: pick a character and a profession, then copy the text.
--
-- The dropdowns are drawn with plain frames rather than UIDropDownMenu, which
-- differs between client versions and taints easily.
local _, ns = ...

local ALL = "*"
local ROW = 18
local BACKDROP = {
  bgFile = "Interface\\Tooltips\\UI-Tooltip-Background",
  edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
  tile = true, tileSize = 16, edgeSize = 12,
  insets = { left = 3, right = 3, top = 3, bottom = 3 },
}
local TEMPLATE = BackdropTemplateMixin and "BackdropTemplate" or nil

local frame
local openList -- the dropdown list that is currently open

local function styleBox(f, alpha)
  if f.SetBackdrop then
    f:SetBackdrop(BACKDROP)
    f:SetBackdropColor(0.05, 0.05, 0.05, alpha or 0.9)
    f:SetBackdropBorderColor(0.55, 0.55, 0.55, 1)
  end
end

-- A small select box: SetOptions({ {value=, text=}, ... }), SetValue(v), GetValue().
local function CreateSelect(parent, width, onChange)
  local box = CreateFrame("Button", nil, parent, TEMPLATE)
  box:SetSize(width, 24)
  styleBox(box)

  box.label = box:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
  box.label:SetPoint("LEFT", 8, 0)
  box.label:SetPoint("RIGHT", -24, 0)
  box.label:SetJustifyH("LEFT")
  if box.label.SetWordWrap then box.label:SetWordWrap(false) end

  local arrow = box:CreateTexture(nil, "ARTWORK")
  arrow:SetTexture("Interface\\ChatFrame\\UI-ChatIcon-ScrollDown-Up")
  arrow:SetSize(18, 18)
  arrow:SetPoint("RIGHT", -3, 0)
  box:SetHighlightTexture("Interface\\QuestFrame\\UI-QuestTitleHighlight", "ADD")

  local list = CreateFrame("Frame", nil, box, TEMPLATE)
  list:SetPoint("TOPLEFT", box, "BOTTOMLEFT", 0, -2)
  list:SetWidth(width)
  list:SetFrameStrata("FULLSCREEN_DIALOG")
  list:EnableMouse(true)
  list:Hide()
  styleBox(list, 0.97)
  list.rows = {}

  box.options, box.value = {}, nil

  local function textFor(value)
    for _, o in ipairs(box.options) do
      if o.value == value then return o.text end
    end
  end

  function box:SetOptions(options)
    self.options = options or {}
    if not textFor(self.value) and self.options[1] then self.value = self.options[1].value end
    self.label:SetText(textFor(self.value) or "")
  end

  function box:SetValue(value)
    if textFor(value) then self.value = value end
    self.label:SetText(textFor(self.value) or "")
  end

  function box:GetValue() return self.value end

  -- Selecting an option (also used by the tests).
  function box:Choose(value)
    list:Hide()
    if openList == list then openList = nil end
    if value == self.value or not textFor(value) then return end
    self:SetValue(value)
    onChange(value)
  end

  local function row(i)
    local r = list.rows[i]
    if r then return r end
    r = CreateFrame("Button", nil, list)
    r:SetHeight(ROW)
    r:SetPoint("TOPLEFT", 4, -4 - (i - 1) * ROW)
    r:SetPoint("TOPRIGHT", -4, -4 - (i - 1) * ROW)
    r:SetHighlightTexture("Interface\\QuestFrame\\UI-QuestTitleHighlight", "ADD")
    r.text = r:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
    r.text:SetPoint("LEFT", 6, 0)
    r.text:SetPoint("RIGHT", -6, 0)
    r.text:SetJustifyH("LEFT")
    r:SetScript("OnClick", function(self) box:Choose(self.value) end)
    list.rows[i] = r
    return r
  end

  box:SetScript("OnClick", function()
    if list:IsShown() then
      list:Hide()
      openList = nil
      return
    end
    if openList then openList:Hide() end
    for i, o in ipairs(box.options) do
      local r = row(i)
      r.value = o.value
      r.text:SetText(o.value == box.value and ("|cffffd100" .. o.text .. "|r") or o.text)
      r:Show()
    end
    for i = #box.options + 1, #list.rows do list.rows[i]:Hide() end
    list:SetHeight(#box.options * ROW + 8)
    list:Show()
    openList = list
  end)

  return box
end

local function createFrame()
  local f = CreateFrame("Frame", "ProfessionHostingExportFrame", UIParent, TEMPLATE)
  f:SetSize(660, 500)
  f:SetPoint("CENTER")
  f:SetFrameStrata("DIALOG")
  f:SetToplevel(true)
  f:SetClampedToScreen(true)
  f:SetMovable(true)
  f:EnableMouse(true)
  f:RegisterForDrag("LeftButton")
  f:SetScript("OnDragStart", f.StartMoving)
  f:SetScript("OnDragStop", f.StopMovingOrSizing)
  f:SetScript("OnHide", function()
    if openList then openList:Hide() openList = nil end
  end)
  if f.SetBackdrop then
    f:SetBackdrop({
      bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background",
      edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border",
      tile = true, tileSize = 32, edgeSize = 32,
      insets = { left = 11, right = 12, top = 12, bottom = 11 },
    })
  end

  local title = f:CreateFontString(nil, "ARTWORK", "GameFontNormalLarge")
  title:SetPoint("TOP", 0, -18)
  title:SetText("Profession Hosting - Export")

  local close = CreateFrame("Button", nil, f, "UIPanelCloseButton")
  close:SetPoint("TOPRIGHT", -6, -6)

  local charLabel = f:CreateFontString(nil, "ARTWORK", "GameFontNormalSmall")
  charLabel:SetPoint("TOPLEFT", 24, -50)
  charLabel:SetText("Character")
  f.charSelect = CreateSelect(f, 270, function(value) f.controller.OnCharacter(value) end)
  f.charSelect:SetPoint("TOPLEFT", charLabel, "BOTTOMLEFT", -2, -4)

  local profLabel = f:CreateFontString(nil, "ARTWORK", "GameFontNormalSmall")
  profLabel:SetPoint("TOPLEFT", 312, -50)
  profLabel:SetText("Profession")
  f.profSelect = CreateSelect(f, 300, function(value) f.controller.OnProfession(value) end)
  f.profSelect:SetPoint("TOPLEFT", profLabel, "BOTTOMLEFT", -2, -4)

  f.info = f:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
  f.info:SetPoint("TOPLEFT", 22, -100)
  f.info:SetPoint("TOPRIGHT", -22, -100)
  f.info:SetJustifyH("LEFT")

  local scroll = CreateFrame("ScrollFrame", "ProfessionHostingExportScroll", f, "UIPanelScrollFrameTemplate")
  scroll:SetPoint("TOPLEFT", 22, -122)
  scroll:SetPoint("BOTTOMRIGHT", -40, 50)

  local edit = CreateFrame("EditBox", nil, scroll)
  edit:SetMultiLine(true)
  edit:SetAutoFocus(false)
  edit:SetMaxLetters(0)
  edit:SetFontObject(ChatFontNormal)
  edit:SetWidth(590)
  edit:SetScript("OnEscapePressed", function() f:Hide() end)
  -- Read-only: undo any typing so the export can't be corrupted by accident.
  edit:SetScript("OnTextChanged", function(self, userInput)
    if userInput then
      self:SetText(f.exportText or "")
      self:HighlightText()
    end
  end)
  edit:SetScript("OnEditFocusGained", function(self) self:HighlightText() end)
  scroll:SetScrollChild(edit)
  f.edit = edit

  local selectAll = CreateFrame("Button", nil, f, "UIPanelButtonTemplate")
  selectAll:SetSize(120, 24)
  selectAll:SetPoint("BOTTOMLEFT", 20, 18)
  selectAll:SetText("Select all")
  selectAll:SetScript("OnClick", function()
    edit:SetFocus()
    edit:HighlightText()
  end)

  local done = CreateFrame("Button", nil, f, "UIPanelButtonTemplate")
  done:SetSize(100, 24)
  done:SetPoint("BOTTOMRIGHT", -20, 18)
  done:SetText("Close")
  done:SetScript("OnClick", function() f:Hide() end)

  local hint = f:CreateFontString(nil, "ARTWORK", "GameFontDisableSmall")
  hint:SetPoint("LEFT", selectAll, "RIGHT", 12, 0)
  hint:SetPoint("RIGHT", done, "LEFT", -12, 0)
  hint:SetJustifyH("LEFT")
  hint:SetText("Ctrl+C to copy, then paste it on the website's Upload tab. One profession at a time is fine: uploads add to what's already there.")

  tinsert(UISpecialFrames, "ProfessionHostingExportFrame") -- Escape closes it
  return f
end

local function setText(text, summary)
  frame.exportText = text
  frame.info:SetText(summary or "")
  frame.edit:SetText(text)
  frame.edit:SetCursorPosition(0)
  frame.edit:SetFocus()
  frame.edit:HighlightText()
end

-- controller = {
--   characters()          -> options for the character dropdown
--   professions(charKey)  -> options for the profession dropdown
--   build(charKey, prof)  -> text, summary
--   char, prof            -> initial selection
-- }
function ns.OpenExport(controller)
  frame = frame or createFrame()
  ns.exportFrame = frame

  local function refresh()
    local text, summary = controller.build(frame.charSelect:GetValue(), frame.profSelect:GetValue())
    setText(text, summary)
    if controller.remember then controller.remember(frame.charSelect:GetValue(), frame.profSelect:GetValue()) end
  end

  frame.controller = {
    OnCharacter = function(value)
      local keep = frame.profSelect:GetValue()
      frame.profSelect:SetOptions(controller.professions(value))
      frame.profSelect:SetValue(keep) -- stays if that character has it, else "All professions"
      refresh()
    end,
    OnProfession = refresh,
  }

  frame.charSelect.value = controller.char or ALL
  frame.charSelect:SetOptions(controller.characters())
  frame.profSelect.value = controller.prof or ALL
  frame.profSelect:SetOptions(controller.professions(frame.charSelect:GetValue()))
  frame:Show()
  refresh()
end

ns.EXPORT_ALL = ALL
