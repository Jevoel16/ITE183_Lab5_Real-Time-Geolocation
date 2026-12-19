# npm run local: points config.bzg back at http://localhost:3500 and starts the server.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot)

# bzg run starts every package.json script at once; npm sets npm_lifecycle_event and bzg doesn't
if (-not $env:npm_lifecycle_event) { Write-Host "Skipping: start this with npm run local."; exit 0 }

function Set-ConfigValue($text, $name, $value) {
    $line = "var $name = $value;"
    if ($text -match "(?m)^var $name = .*;") { return $text -replace "(?m)^var $name = .*;", $line }
    return $text.TrimEnd() + "`r`n$line`r`n"
}

foreach ($tool in "bonezegei", "bzg") {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool isn't installed or isn't on PATH." }
}
if (-not (Test-Path config.bzg)) {
    Copy-Item config.example.bzg config.bzg
    Write-Host "Made config.bzg from config.example.bzg. Put your OAuth keys in it; until then the sign-in buttons stay hidden."
}
if (-not (Test-Path lib/http.bzg)) { bzg install }

$config = [IO.File]::ReadAllText("$PWD\config.bzg")
$config = Set-ConfigValue $config "port" "3500"
$config = Set-ConfigValue $config "baseUrl" '"http://localhost:3500"'
# No BOM: Bonezegei reads the file as plain text
[IO.File]::WriteAllText("$PWD\config.bzg", $config, (New-Object Text.UTF8Encoding $false))

Write-Host ""
Write-Host "  Open http://localhost:3500"
Write-Host "  Google redirect URI:  http://localhost:3500/google-callback"
Write-Host "  GitHub callback URL:  http://localhost:3500/github-callback"
Write-Host "  Only this computer can open it. Use npm run online to test with phones. Ctrl+C stops the server."
Write-Host ""
bonezegei app.bzg
