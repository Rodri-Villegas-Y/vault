# Unregister Vault Native Messaging Host from browser registries
# Usage: .\unregister-nm-host.ps1 -Browser "chrome"
#
# Removes registry keys for Chrome and/or Firefox and optionally deletes the
# NM host manifest JSON file.

param(
    [Parameter(Mandatory = $false)]
    [ValidateSet("chrome", "firefox", "both")]
    [string]$Browser = "both",

    [Parameter(Mandatory = $false)]
    [switch]$DeleteManifest,

    [Parameter(Mandatory = $false)]
    [string]$ManifestDir = ""
)

$ErrorActionPreference = "Continue"

if (-not $ManifestDir) {
    $ManifestDir = Join-Path $env:APPDATA "com.vault.app"
}

$ManifestPath = Join-Path $ManifestDir "com.vault.app.json"

# Remove registry keys
if ($Browser -eq "chrome" -or $Browser -eq "both") {
    $ChromeKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.vault.app"
    if (Test-Path $ChromeKey) {
        Remove-Item -Path $ChromeKey -Force -Recurse
        Write-Host "[OK] Chrome registry key removed"
    } else {
        Write-Host "[SKIP] Chrome registry key not found"
    }
}

if ($Browser -eq "firefox" -or $Browser -eq "both") {
    $FirefoxKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.vault.app"
    if (Test-Path $FirefoxKey) {
        Remove-Item -Path $FirefoxKey -Force -Recurse
        Write-Host "[OK] Firefox registry key removed"
    } else {
        Write-Host "[SKIP] Firefox registry key not found"
    }
}

# Optionally delete manifest
if ($DeleteManifest) {
    if (Test-Path $ManifestPath) {
        Remove-Item -Path $ManifestPath -Force
        Write-Host "[OK] Manifest file removed: $ManifestPath"
    } else {
        Write-Host "[SKIP] Manifest file not found"
    }
}

Write-Host "Unregistration complete."
