# Photo booth print agent (runs on the booth computer).
#
#   - picks up print jobs from the booth server and prints them on the Windows default
#     printer, using the paper size / quality / margins set for that printer in Windows
#   - reports the printer's status (offline, out of paper, jammed, queue) to the admin panel
#
# Settings come from booth-settings.txt next to this file (BOOTH_URL and BOOTH_KEY).
# Normally started by Start-Booth.bat.

param([string]$Server = "", [string]$Key = "")

$ErrorActionPreference = "Stop"
$AgentVersion = "2.1"
Add-Type -AssemblyName System.Drawing

# ---------------------------------------------------------------- settings
$settingsFile = Join-Path $PSScriptRoot "booth-settings.txt"
if (Test-Path $settingsFile) {
  foreach ($line in Get-Content $settingsFile) {
    if ($line -match '^\s*BOOTH_URL\s*=\s*(.+?)\s*$' -and -not $Server) { $Server = $Matches[1] }
    if ($line -match '^\s*BOOTH_KEY\s*=\s*(.+?)\s*$' -and -not $Key) { $Key = $Matches[1] }
  }
}
if (-not $Server) { $Server = "http://localhost:3000" }
$Server = $Server.TrimEnd('/')

function Log($msg) { Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $msg) }

$Headers = @{}
if ($Key) { $Headers["X-Booth-Key"] = $Key }

function Api($method, $path, $body) {
  $params = @{ Method = $method; Uri = "$Server$path"; TimeoutSec = 20; UseBasicParsing = $true; Headers = $Headers }
  if ($null -ne $body) {
    $params.Body = ($body | ConvertTo-Json -Depth 6 -Compress)
    $params.ContentType = "application/json"
  }
  return Invoke-RestMethod @params
}

# ---------------------------------------------------------------- printer status
$script:LastAgentError = ""
$ErrorStates = @{
  0 = ""; 1 = ""; 2 = ""; 3 = "Low paper"; 4 = "Out of paper"; 5 = "Low ink/ribbon"; 6 = "Out of ink/ribbon";
  7 = "Door open"; 8 = "Paper jam"; 9 = "Offline"; 10 = "Needs service"; 11 = "Output tray full"
}

function Get-DefaultPrinter {
  $def = Get-CimInstance Win32_Printer -Filter "Default=TRUE" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($def) { return $def.Name }
  return ""
}

function Get-PrinterReport {
  $name = Get-DefaultPrinter
  $report = @{ name = $name; status = "Unknown"; detail = ""; jobs = @(); found = $false }
  if (-not $name) { $report.detail = "No Windows default printer on the booth computer"; return $report }
  try {
    $p = Get-Printer -Name $name -ErrorAction Stop
    $report.found = $true
    $report.status = [string]$p.PrinterStatus
    $w = Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $name } | Select-Object -First 1
    $details = @()
    if ($w) {
      if ($w.WorkOffline) { $report.status = "Offline"; $details += "Windows has the printer set to 'Use printer offline'" }
      $err = [int]$w.DetectedErrorState
      if ($ErrorStates.ContainsKey($err) -and $ErrorStates[$err]) {
        $details += $ErrorStates[$err]
        if ($report.status -eq "Normal") { $report.status = "Error" }
      }
    }
    $jobs = @(Get-PrintJob -PrinterName $name -ErrorAction SilentlyContinue)
    $report.jobs = @($jobs | ForEach-Object { @{ id = $_.Id; document = [string]$_.DocumentName; status = [string]$_.JobStatus; pages = $_.TotalPages } })
    $bad = @($jobs | Where-Object { [string]$_.JobStatus -match "Error|PaperOut|Offline|Blocked|UserIntervention" })
    if ($bad.Count -gt 0) {
      $details += ("Job stuck: " + [string]$bad[0].JobStatus)
      if ($report.status -eq "Normal") { $report.status = "Error" }
    }
    $report.detail = ($details -join "; ")
  } catch {
    $report.detail = "Printer not found: $name"
  }
  if ($script:LastAgentError) { $report.detail = (@($report.detail, $script:LastAgentError) | Where-Object { $_ }) -join "; " }
  return $report
}

$script:LastBeat = [datetime]::MinValue
$script:Reachable = $null
function Send-Heartbeat([switch]$Force) {
  if (-not $Force -and ((Get-Date) - $script:LastBeat).TotalSeconds -lt 5) { return }
  $script:LastBeat = Get-Date
  try {
    Api "POST" "/api/agent/heartbeat" @{ host = $env:COMPUTERNAME; version = $AgentVersion; printer = (Get-PrinterReport) } | Out-Null
    if ($script:Reachable -ne $true) { Log "Connected to the booth server."; $script:Reachable = $true }
  } catch {
    $msg = $_.Exception.Message
    if ($msg -match "403") { $msg = "the server refused this computer - check BOOTH_KEY in booth-settings.txt" }
    if ($script:Reachable -ne $false) { Log "Can't reach the booth server at $Server ($msg)"; $script:Reachable = $false }
  }
}

# ---------------------------------------------------------------- printing
function Print-Photo($jobId, $file) {
  $printer = Get-DefaultPrinter
  if (-not $printer) { throw "No Windows default printer on the booth computer" }

  $img = [System.Drawing.Image]::FromFile($file)
  try {
    # Uses the printer's own Windows settings (paper size, quality, borderless...).
    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.DocumentName = "photobooth-$jobId"
    $doc.PrinterSettings.PrinterName = $printer
    if (-not $doc.PrinterSettings.IsValid) { throw "Printer '$printer' is not available" }
    if ($printer -match "Print to PDF") {
      # Test printer: save a PDF to Documents instead of popping up a Save dialog.
      $doc.PrinterSettings.PrintToFile = $true
      $doc.PrinterSettings.PrintFileName = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "photobooth-test-$jobId.pdf"
    }
    $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
    $doc.OriginAtMargins = $false

    $script:PrintImage = $img
    $doc.add_PrintPage({
      param($sender, $e)
      $g = $e.Graphics
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $pw = [float]$e.PageBounds.Width
      $ph = [float]$e.PageBounds.Height
      $im = $script:PrintImage
      # Turn the picture to match the page orientation Windows uses.
      if (($pw -gt $ph) -ne ($im.Width -gt $im.Height)) { $im.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone) }
      $hx = [float]$e.PageSettings.HardMarginX
      $hy = [float]$e.PageSettings.HardMarginY
      $g.DrawImage($im, [float](-$hx), [float](-$hy), $pw, $ph)
      $e.HasMorePages = $false
    })
    $doc.Print()
    $doc.Dispose()
  } finally {
    $img.Dispose()
  }

  # Watch the Windows queue until the job has gone to the printer, or shows an error.
  $deadline = (Get-Date).AddSeconds(150)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 1500
    Send-Heartbeat
    $job = Get-PrintJob -PrinterName $printer -ErrorAction SilentlyContinue | Where-Object { $_.DocumentName -eq "photobooth-$jobId" } | Select-Object -First 1
    if (-not $job) { return }
    $st = [string]$job.JobStatus
    if ($st -match "Error|PaperOut|Offline|Blocked|UserIntervention") {
      $rep = Get-PrinterReport
      throw ("Printer reports: " + $st + $(if ($rep.detail) { " (" + $rep.detail + ")" } else { "" }))
    }
  }
  throw "Still waiting in the Windows print queue after 2.5 minutes (printer off, out of paper, or jammed?)"
}

# ---------------------------------------------------------------- main loop
Log "Photo booth print agent $AgentVersion"
Log "Booth server: $Server"
Log ("Printer: Windows default (" + $(if (Get-DefaultPrinter) { Get-DefaultPrinter } else { "none set!" }) + ")")
Log "Leave this window open. Press Ctrl+C to stop."
$tmp = Join-Path $env:TEMP "photobooth-print"
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

while ($true) {
  Send-Heartbeat
  try {
    $next = Api "GET" "/api/agent/next" $null
    if ($next.job) {
      $job = $next.job
      Log "Printing $($job.photoId) on $(Get-DefaultPrinter)..."
      $file = Join-Path $tmp "$($job.id).jpg"
      try {
        Invoke-WebRequest -Uri "$Server$($job.imageUrl)" -Headers $Headers -OutFile $file -UseBasicParsing -TimeoutSec 60
        Print-Photo $job.id $file
        Api "POST" "/api/agent/jobs/$($job.id)" @{ status = "done" } | Out-Null
        $script:LastAgentError = ""
        Log "  sent to printer."
      } catch {
        $msg = $_.Exception.Message
        Log "  FAILED: $msg"
        try { Api "POST" "/api/agent/jobs/$($job.id)" @{ status = "failed"; error = $msg } | Out-Null } catch {}
      } finally {
        Remove-Item $file -ErrorAction SilentlyContinue
      }
      Send-Heartbeat -Force
      continue
    }
  } catch {
    # server unreachable; the heartbeat logs it
  }
  Start-Sleep -Seconds 2
}
