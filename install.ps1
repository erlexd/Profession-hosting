# Profession Hosting: install or update the addon for World of Warcraft Forever (Windows).
#
# Paste this into PowerShell (Start menu -> "PowerShell"):
#
#   irm https://raw.githubusercontent.com/erlexd/Profession-hosting/main/install.ps1 | iex
#
# Run the same line again any time to update. If the game isn't found, you're asked for
# your World of Warcraft folder once; the answer is remembered.
#
# Options (set before the line above, in the same window):
#   $env:PH_WOW = 'D:\Games\World of Warcraft'   # use this WoW folder
#   $env:PH_UNINSTALL = 1                         # remove the addon instead

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # downloads are much faster without the progress bar
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $Repo = 'erlexd/Profession-hosting'
  $Addon = 'ProfessionHosting'
  $Flavor = '_forever_'
  $SettingsFile = Join-Path $HOME '.profession-hosting.json'

  # Accepts the WoW folder, its _forever_ folder, or a folder inside it.
  function Resolve-Flavor([string]$dir) {
    if (-not $dir) { return $null }
    $dir = $dir.Trim().Trim('"').Trim("'")
    if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { return $null }
    $d = (Resolve-Path -LiteralPath $dir).ProviderPath
    for ($i = 0; $i -lt 4; $i++) {
      if ((Split-Path -Path $d -Leaf) -ieq $Flavor) { return $d }
      $candidate = Join-Path $d $Flavor
      if (Test-Path -LiteralPath $candidate) { return $candidate }
      $parent = Split-Path -Path $d -Parent
      if (-not $parent -or $parent -eq $d) { break }
      $d = $parent
    }
    return $null
  }

  function Get-AddonVersion([string]$dir) {
    $toc = Join-Path $dir "$Addon.toc"
    if (-not (Test-Path -LiteralPath $toc)) { return $null }
    $match = Select-String -LiteralPath $toc -Pattern '^## Version:\s*(.+)$' | Select-Object -First 1
    if ($match) { return $match.Matches[0].Groups[1].Value.Trim() }
    return $null
  }

  # ------------------------------------------------------------------ find the game
  $candidates = New-Object System.Collections.Generic.List[string]
  if (Test-Path -LiteralPath $SettingsFile) {
    try {
      $saved = Get-Content -Raw -LiteralPath $SettingsFile | ConvertFrom-Json
      if ($saved.wow) { $candidates.Add([string]$saved.wow) }
    } catch { }
  }
  foreach ($key in @('HKLM:\SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft',
                     'HKLM:\SOFTWARE\Blizzard Entertainment\World of Warcraft')) {
    try {
      $installPath = (Get-ItemProperty -Path $key -Name InstallPath -ErrorAction Stop).InstallPath
      if ($installPath) { $candidates.Add([string]$installPath) }
    } catch { }
  }
  $drives = [IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady }
  foreach ($drive in $drives) {
    foreach ($rel in @('Program Files (x86)\World of Warcraft', 'Program Files\World of Warcraft',
                       'Games\World of Warcraft', 'Blizzard\World of Warcraft', 'World of Warcraft')) {
      $candidates.Add((Join-Path $drive.RootDirectory.FullName $rel))
    }
  }

  $game = $null
  if ($env:PH_WOW) {
    $game = Resolve-Flavor $env:PH_WOW
    if (-not $game) { Write-Host "Couldn't find a $Flavor folder in '$env:PH_WOW'." -ForegroundColor Red; return }
  } else {
    foreach ($c in $candidates) {
      $game = Resolve-Flavor $c
      if ($game) { break }
    }
  }
  while (-not $game) {
    Write-Host "Couldn't find World of Warcraft Forever automatically." -ForegroundColor Yellow
    $answer = Read-Host 'Paste your World of Warcraft folder (for example C:\Program Files (x86)\World of Warcraft), or press Enter to cancel'
    if (-not $answer) { Write-Host 'Cancelled.'; return }
    $game = Resolve-Flavor $answer
  }

  $addons = Join-Path $game 'Interface\AddOns'
  $target = Join-Path $addons $Addon

  # ------------------------------------------------------------------ uninstall
  if ($env:PH_UNINSTALL) {
    Remove-Item Env:PH_UNINSTALL
    if (Test-Path -LiteralPath $target) {
      Remove-Item -LiteralPath $target -Recurse -Force
      Write-Host "Removed $target" -ForegroundColor Green
    } else {
      Write-Host "The addon isn't installed in $addons."
    }
    return
  }

  # ------------------------------------------------------------------ download + install
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('profession-hosting-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    Write-Host 'Downloading the latest version...'
    $zip = Join-Path $tmp 'addon.zip'
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repo/archive/refs/heads/main.zip" -OutFile $zip
    Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force

    $toc = Get-ChildItem -LiteralPath $tmp -Recurse -Filter "$Addon.toc" |
      Where-Object { $_.Directory.Name -eq $Addon } | Select-Object -First 1
    if (-not $toc) { throw "The download didn't contain the $Addon folder." }
    $source = $toc.Directory.FullName

    $before = Get-AddonVersion $target
    $after = Get-AddonVersion $source
    New-Item -ItemType Directory -Force -Path $addons | Out-Null
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force } # drop files removed in newer versions
    Copy-Item -LiteralPath $source -Destination $target -Recurse

    # Remember the folder (shared with the npx installer). Written without a BOM so Node can read it.
    [IO.File]::WriteAllText($SettingsFile, (@{ wow = $game } | ConvertTo-Json))

    if (-not $before) { Write-Host "Installed Profession Hosting $after in $target" -ForegroundColor Green }
    elseif ($before -eq $after) { Write-Host "Profession Hosting $after is up to date (reinstalled in $target)" -ForegroundColor Green }
    else { Write-Host "Updated Profession Hosting $before -> $after in $target" -ForegroundColor Green }
    Write-Host 'If the game is running, type /reload to load it.'
  } catch {
    Write-Host "Install failed: $($_.Exception.Message)" -ForegroundColor Red
    if ($_.Exception.Message -match 'Access to the path') {
      Write-Host 'Close the game (or run PowerShell as administrator) and try again.' -ForegroundColor Yellow
    }
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
