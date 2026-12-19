# npm run online: starts tunnel-proxy and a Cloudflare quick tunnel, points config.bzg at it,
# prints the OAuth callback URLs to paste and starts the server.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot)

# bzg run starts every package.json script at once; npm sets npm_lifecycle_event and bzg doesn't
if (-not $env:npm_lifecycle_event) { Write-Host "Skipping: start this with npm run online."; exit 0 }

function Set-ConfigValue($text, $name, $value) {
    $line = "var $name = $value;"
    if ($text -match "(?m)^var $name = .*;") { return $text -replace "(?m)^var $name = .*;", $line }
    return $text.TrimEnd() + "`r`n$line`r`n"
}

foreach ($tool in "cloudflared", "bonezegei", "bzg", "node") {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool isn't installed or isn't on PATH." }
}
if (-not (Test-Path config.bzg)) {
    Copy-Item config.example.bzg config.bzg
    Write-Host "Made config.bzg from config.example.bzg. Put your OAuth keys in it; until then the sign-in buttons stay hidden."
}
if (-not (Test-Path lib/http.bzg)) { bzg install }

# Fixes the WebSocket header casing cloudflared sends, which http.dll rejects (see scripts/tunnel-proxy.js)
$proxy = Start-Process node -ArgumentList "scripts/tunnel-proxy.js" -WindowStyle Hidden -PassThru

$log = Join-Path $env:TEMP "livemap-cloudflared.log"
Remove-Item $log -ErrorAction SilentlyContinue
# --config NUL skips %USERPROFILE%\.cloudflared\config.yml, whose catch-all rule 404s quick tunnels
$tunnel = Start-Process cloudflared -ArgumentList "tunnel", "--config", "NUL", "--url", "http://localhost:3501" `
    -RedirectStandardError $log -WindowStyle Hidden -PassThru
$app = $null

try {
    Write-Host "Starting the Cloudflare tunnel..."
    $url = $null
    for ($i = 0; $i -lt 30 -and -not $url; $i++) {
        Start-Sleep 1
        if (Test-Path $log) {
            $match = Select-String -Path $log -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" | Select-Object -First 1
            if ($match) { $url = $match.Matches[0].Value }
        }
        if ($tunnel.HasExited) { throw "cloudflared stopped. Its log is in $log" }
        if ($proxy.HasExited) { throw "tunnel-proxy stopped. Is port 3501 already in use?" }
    }
    if (-not $url) { throw "No tunnel address after 30 seconds. Check your connection and try again." }

    # The OAuth callbacks are built from baseUrl, so it is the only line to change
    $config = [IO.File]::ReadAllText("$PWD\config.bzg")
    $config = Set-ConfigValue $config "port" "3500"
    $config = Set-ConfigValue $config "baseUrl" "`"$url`""
    # No BOM: Bonezegei reads the file as plain text
    [IO.File]::WriteAllText("$PWD\config.bzg", $config, (New-Object Text.UTF8Encoding $false))

    $copies = [ordered]@{
        "G" = @("Google redirect URI", "$url/google-callback")
        "H" = @("GitHub callback URL", "$url/github-callback")
        "U" = @("Address to share", $url)
    }
    Set-Clipboard $copies["G"][1]
    Write-Host ""
    Write-Host "  Address to share:     $url"
    Write-Host "  Google redirect URI:  $url/google-callback   (copied)"
    Write-Host "    paste under Authorized redirect URIs: https://console.cloud.google.com/apis/credentials"
    Write-Host "  GitHub callback URL:  $url/github-callback"
    Write-Host "    replace the Authorization callback URL: https://github.com/settings/developers"
    Write-Host ""
    Write-Host "  The address changes every run, so update both each time. It can take a minute to start working."
    Write-Host "  Press G, H or U to copy one of them again. Ctrl+C stops everything."
    Write-Host ""

    $app = Start-Process bonezegei -ArgumentList "app.bzg" -WorkingDirectory $PWD -NoNewWindow -PassThru
    $canReadKeys = $true
    while (-not $app.HasExited) {
        if ($canReadKeys) {
            try {
                if ([Console]::KeyAvailable) {
                    $key = [Console]::ReadKey($true).Key.ToString()
                    if ($copies.Contains($key)) {
                        Set-Clipboard $copies[$key][1]
                        Write-Host "  Copied the $($copies[$key][0]): $($copies[$key][1])"
                    }
                }
            } catch {
                # No console to read from (output piped somewhere): just wait for the server
                $canReadKeys = $false
            }
        }
        Start-Sleep -Milliseconds 200
    }
    if ($app.ExitCode -ne 0) { throw "app.bzg stopped with exit code $($app.ExitCode)." }
} finally {
    foreach ($child in $app, $tunnel, $proxy) {
        if ($child -and -not $child.HasExited) { Stop-Process -Id $child.Id -Force }
    }
}
