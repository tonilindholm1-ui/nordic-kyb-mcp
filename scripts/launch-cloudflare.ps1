param(
  [ValidateSet("all", "nordic-kyb-mcp", "nordic-vat-einvoice-mcp", "global-peppol-einvoice-mcp", "eudr-compliance-mcp")]
  [string]$Target = "all",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "=== 1. Running typecheck, build & unit tests ===" -ForegroundColor Cyan
npm.cmd run verify
if ($LASTEXITCODE -ne 0) { throw "Verify failed!" }

$targets = if ($Target -eq "all") {
  @("nordic-kyb-mcp", "nordic-vat-einvoice-mcp", "global-peppol-einvoice-mcp", "eudr-compliance-mcp")
} else {
  @($Target)
}

foreach ($t in $targets) {
  $dir = Join-Path $root "servers\$t"
  Write-Host "=== 2. Deploying $t to Cloudflare Workers ===" -ForegroundColor Green
  if ($DryRun) {
    Write-Host "[DRY-RUN] Would run: cd $dir; npx.cmd wrangler deploy" -ForegroundColor Yellow
  } else {
    Push-Location $dir
    try {
      npx.cmd wrangler deploy
      if ($LASTEXITCODE -ne 0) { throw "wrangler deploy failed for $t" }
    } finally {
      Pop-Location
    }
  }
}
