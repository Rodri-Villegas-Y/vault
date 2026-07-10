# Register Vault Native Messaging Host for browser extensions
# Usage: .\register-nm-host.ps1 -ExtensionId "CHROME_EXTENSION_ID" -Browser "chrome"
#
# This script:
# 1. Creates/updates the NM host manifest JSON file at the vault app data directory
# 2. Writes Windows registry keys so Chrome and/or Firefox can find the NM host
#
# Chrome registry:  HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app
# Firefox registry: HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app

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

# Resolve paths
if (-not $NmHostPath) {
    # Default: same directory as this script (development) or installed location
    $NmHostPath = Join-Path $PSScriptRoot "..\src-tauri\native-host\target\release\vault-nm-host.exe"
    if (-not (Test-Path $NmHostPath)) {
        # Try installed location: %LOCALAPPDATA%\Programs\Vault\
        $InstalledPath = Join-Path $env:LOCALAPPDATA "Programs\Vault\vault-nm-host.exe"
        if (Test-Path $InstalledPath) {
            $NmHostPath = $InstalledPath
        }
    }
    $NmHostPath = Resolve-Path $NmHostPath -ErrorAction SilentlyContinue
    if (-not $NmHostPath) {
        Write-Error "NM host binary not found. Specify -NmHostPath or build the NM host first."
        exit 1
    }
}

if (-not $ManifestDir) {
    # Default: vault app data directory
    $ManifestDir = Join-Path $env:APPDATA "com.vault.app"
}

# Ensure manifest directory exists
New-Item -ItemType Directory -Force -Path $ManifestDir | Out-Null

# Create the NM host manifest JSON
$ManifestPath = Join-Path $ManifestDir "com.vault.app.json"
$NmHostPathNative = $NmHostPath -replace '\\', '\\'

$AllowedOrigins = @()
$AllowedExtensions = @()

if ($Browser -eq "chrome" -or $Browser -eq "both") {
    $AllowedOrigins += "chrome-extension://${ExtensionId}/"
}
if ($Browser -eq "firefox" -or $Browser -eq "both") {
    $AllowedExtensions += "vault@vault.local"
}

$Manifest = @{
    name        = "com.vault.app"
    description = "Vault Native Messaging Host — puente seguro al administrador de contraseñas Vault"
    path        = $NmHostPath
    type        = "stdio"
    allowed_origins     = $AllowedOrigins
    allowed_extensions  = $AllowedExtensions
} | ConvertTo-Json -Depth 3

Set-Content -Path $ManifestPath -Value $Manifest -Encoding UTF8
Write-Host "[OK] NM host manifest written to: $ManifestPath"

# Write registry keys
if ($Browser -eq "chrome" -or $Browser -eq "both") {
    $ChromeKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.vault.app"
    New-Item -Path "HKCU:\Software\Google\Chrome\NativeMessagingHosts" -Force | Out-Null
    Set-ItemProperty -Path $ChromeKey -Name "(Default)" -Value $ManifestPath -Force
    Write-Host "[OK] Chrome registry key set: $ChromeKey"
}

if ($Browser -eq "firefox" -or $Browser -eq "both") {
    $FirefoxKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.vault.app"
    New-Item -Path "HKCU:\Software\Mozilla\NativeMessagingHosts" -Force | Out-Null
    Set-ItemProperty -Path $FirefoxKey -Name "(Default)" -Value $ManifestPath -Force
    Write-Host "[OK] Firefox registry key set: $FirefoxKey"
}

Write-Host ""
Write-Host "=== Registration complete ==="
Write-Host "Chrome extension ID: $ExtensionId"
Write-Host "NM host path:        $NmHostPath"
Write-Host "Manifest:            $ManifestPath"
Write-Host ""
Write-Host "To test: load the extension unpacked in Chrome (chrome://extensions)"
