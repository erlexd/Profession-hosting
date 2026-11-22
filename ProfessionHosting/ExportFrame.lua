-- A movable window with a read-only, pre-selected text box holding the export.
local _, ns = ...

local frame

local function createFrame()
  local f = CreateFrame("Frame", "ProfessionHostingExportFrame", UIParent,
    BackdropTemplateMixin and "BackdropTemplate" or nil)
  f:SetSize(640, 460)
  f:SetPoint("CENTER")
  f:SetFrameStrata("DIALOG")
  f:SetToplevel(true)
  f:SetClampedToScreen(true)
  f:SetMovable(true)
  f:EnableMouse(true)
  f:RegisterForDrag("LeftButton")
  f:SetScript("OnDragStart", f.StartMoving)
  f:SetScript("OnDragStop", f.StopMovingOrSizing)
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

  f.info = f:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
  f.info:SetPoint("TOPLEFT", 22, -42)
  f.info:SetPoint("TOPRIGHT", -22, -42)
  f.info:SetJustifyH("LEFT")

  local close = CreateFrame("Button", nil, f, "UIPanelCloseButton")
  close:SetPoint("TOPRIGHT", -6, -6)

  local scroll = CreateFrame("ScrollFrame", "ProfessionHostingExportScroll", f, "UIPanelScrollFrameTemplate")
  scroll:SetPoint("TOPLEFT", 22, -78)
  scroll:SetPoint("BOTTOMRIGHT", -40, 50)

  local edit = CreateFrame("EditBox", nil, scroll)
  edit:SetMultiLine(true)
  edit:SetAutoFocus(false)
  edit:SetMaxLetters(0)
  edit:SetFontObject(ChatFontNormal)
  edit:SetWidth(570)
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
  selectAll:SetSize(140, 24)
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
  hint:SetText("Ctrl+C to copy, then paste it on the website's Upload tab (or into docs/data/profile.json).")

  tinsert(UISpecialFrames, "ProfessionHostingExportFrame") -- Escape closes it
  return f
end

function ns.ShowExport(text, summary)
  frame = frame or createFrame()
  frame.exportText = text
  frame.info:SetText(summary or "")
  frame.edit:SetText(text)
  frame.edit:SetCursorPosition(0)
  frame:Show()
  frame.edit:SetFocus()
  frame.edit:HighlightText()
end
