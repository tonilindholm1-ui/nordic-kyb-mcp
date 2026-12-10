param(
  [string]$KeyId,
  [string]$KeySecret,
  [string]$KeyFile
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if ($KeyFile) {
  if (-not (Test-Path $KeyFile)) {
    throw "KeyFile not found: $KeyFile"
  }
  $json = Get-Content -Raw -Path $KeyFile | ConvertFrom-Json
  if (-not $KeyId) {
    $KeyId = if ($json.id) { [string]$json.id } elseif ($json.name) { [string]$json.name } else { "" }
  }
  if (-not $KeySecret) {
    $KeySecret = if ($json.privateKey) { [string]$json.privateKey } elseif ($json.secret) { [string]$json.secret } else { "" }
  }
}

if (-not $KeyId) { $KeyId = $env:CDP_API_KEY_ID }
if (-not $KeySecret) { $KeySecret = $env:CDP_API_KEY_SECRET }

$KeyId = if ($KeyId) { $KeyId.Trim() } else { "" }
$KeySecret = if ($KeySecret) { $KeySecret.Trim() } else { "" }

if (-not $KeyId -or -not $KeySecret) {
  throw "Missing CDP credentials. Pass -KeyFile <path-to-cdp_api_key.json> OR -KeyId <id> -KeySecret <secret>."
}

Write-Host "=== 1. Ensuring mcp-kit is built ===" -ForegroundColor Cyan
npm.cmd run build -w @jarvis-marketplace/mcp-kit | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Build failed for @jarvis-marketplace/mcp-kit" }

Write-Host "=== 2. Verifying CDP API key against api.cdp.coinbase.com ===" -ForegroundColor Cyan
$env:CDP_API_KEY_ID = $KeyId
$env:CDP_API_KEY_SECRET = $KeySecret
node (Join-Path $root "scripts\verify-cdp-auth.mjs")
if ($LASTEXITCODE -ne 0) {
  Remove-Item Env:CDP_API_KEY_ID -ErrorAction SilentlyContinue
  Remove-Item Env:CDP_API_KEY_SECRET -ErrorAction SilentlyContinue
  throw "CDP key verification failed. Secrets were NOT pushed to Cloudflare."
}

$workers = @(
  "nordic-kyb-mcp",
  "nordic-vat-einvoice-mcp",
  "global-peppol-einvoice-mcp",
  "eudr-compliance-mcp"
)

$wranglerCmd = Join-Path $root "node_modules\.bin\wrangler.cmd"

function Set-WranglerSecret {
  param([string]$Dir, [string]$Name, [string]$Value)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  if (Test-Path $wranglerCmd) {
    $psi.FileName = $wranglerCmd
    $psi.Arguments = "secret put $Name"
  } else {
    $psi.FileName = "cmd.exe"
    $psi.Arguments = "/c npx.cmd wrangler secret put $Name"
  }
  $psi.WorkingDirectory = $Dir
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $proc = [System.Diagnostics.Process]::Start($psi)
  $proc.StandardInput.Write($Value)
  $proc.StandardInput.Close()
  $stdout = $proc.StandardOutput.ReadToEnd()
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0) {
    throw "wrangler secret put $Name failed in ${Dir}: $stdout $stderr"
  }
}

foreach ($w in $workers) {
  $dir = Join-Path $root "servers\$w"
  Write-Host "=== 3. Pushing CDP secrets to $w ===" -ForegroundColor Green
  Set-WranglerSecret -Dir $dir -Name "CDP_API_KEY_ID" -Value $KeyId
  Set-WranglerSecret -Dir $dir -Name "CDP_API_KEY_SECRET" -Value $KeySecret
}

Remove-Item Env:CDP_API_KEY_ID -ErrorAction SilentlyContinue
Remove-Item Env:CDP_API_KEY_SECRET -ErrorAction SilentlyContinue

Write-Host "=== 4. Verifying live /health facilitatorProvider ===" -ForegroundColor Cyan
foreach ($w in $workers) {
  $healthUrl = "https://$w.tonilindholm1.workers.dev/health"
  $h = Invoke-RestMethod -Uri $healthUrl -Method Get
  Write-Host "$w -> facilitatorProvider=$($h.payment.facilitatorProvider) ($($h.payment.facilitator))"
}
