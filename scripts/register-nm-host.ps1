# Register Vault Native Messaging Host for browser extensions.
# Usage:
#   .\scripts\register-nm-host.ps1 -ExtensionId "CHROME_EXTENSION_ID" -Browser chrome
#
# This script creates the native messaging host manifest and writes Windows
# registry keys so Chrome/Firefox can find vault-nm-host.exe.

param(
    [Parameter(Mandatory = $true)]
    [string]$ExtensionId,

    [Parameter(Mandatory = $false)]
    [ValidateSet("chrome", "firefox", "both")]
    [string]$Browser = "both",

    [Parameter(Mandatory = $false)]
    [string]$NmHostPath = "",

    [Parameter(Mandatory = $false)]
    [string]$ManifestDir = ""
)

$ErrorActionPreference = "Stop"

function Resolve-NmHostPath {
    param([string]$InputPath)

    if ($InputPath -and (Test-Path -LiteralPath $InputPath)) {
        return (Resolve-Path -LiteralPath $InputPath).Path
    }

    $Candidates = @(
        (Join-Path $PSScriptRoot "..\src-tauri\target\release\vault-nm-host.exe"),
        (Join-Path $PSScriptRoot "..\src-tauri\binaries\vault-nm-host-x86_64-pc-windows-msvc.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Vault\vault-nm-host.exe")
    )

    foreach ($Candidate in $Candidates) {
        if (Test-Path -LiteralPath $Candidate) {
            return (Resolve-Path -LiteralPath $Candidate).Path
        }
    }

    throw "NM host binary not found. Build it with: cd src-tauri; cargo build -p vault-nm-host --release, or pass -NmHostPath."
}

$ResolvedNmHostPath = Resolve-NmHostPath -InputPath $NmHostPath

if (-not $ManifestDir) {
    $ManifestDir = Join-Path $env:APPDATA "com.vault.app"
}

New-Item -ItemType Directory -Force -Path $ManifestDir | Out-Null

$ManifestPath = Join-Path $ManifestDir "com.vault.app.json"

$AllowedOrigins = @()
$AllowedExtensions = @()

if ($Browser -eq "chrome" -or $Browser -eq "both") {
    $AllowedOrigins += "chrome-extension://$ExtensionId/"
}

if ($Browser -eq "firefox" -or $Browser -eq "both") {
    $AllowedExtensions += "vault@vault.local"
}

$Manifest = [ordered]@{
    name = "com.vault.app"
    description = "Vault Native Messaging Host - secure bridge to the Vault password manager"
    path = $ResolvedNmHostPath
    type = "stdio"
}

if ($AllowedOrigins.Count -gt 0) {
    $Manifest.allowed_origins = $AllowedOrigins
}

if ($AllowedExtensions.Count -gt 0) {
    $Manifest.allowed_extensions = $AllowedExtensions
}

$ManifestJson = $Manifest | ConvertTo-Json -Depth 4
Set-Content -LiteralPath $ManifestPath -Value $ManifestJson -Encoding UTF8
Write-Host "[OK] NM host manifest written to: $ManifestPath"

if ($Browser -eq "chrome" -or $Browser -eq "both") {
    $ChromeKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.vault.app"
    New-Item -Path $ChromeKey -Force | Out-Null
    Set-Item -Path $ChromeKey -Value $ManifestPath
    Write-Host "[OK] Chrome registry key set: $ChromeKey"
}

if ($Browser -eq "firefox" -or $Browser -eq "both") {
    $FirefoxKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.vault.app"
    New-Item -Path $FirefoxKey -Force | Out-Null
    Set-Item -Path $FirefoxKey -Value $ManifestPath
    Write-Host "[OK] Firefox registry key set: $FirefoxKey"
}

Write-Host ""
Write-Host "=== Registration complete ==="
Write-Host "Browser target:      $Browser"
Write-Host "Chrome extension ID: $ExtensionId"
Write-Host "NM host path:        $ResolvedNmHostPath"
Write-Host "Manifest:            $ManifestPath"
Write-Host ""
Write-Host "Next: reload the unpacked extension in chrome://extensions."
