# Build and stage the Vault Native Messaging Host sidecar for Tauri bundles.

$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")
$CargoManifest = Join-Path $RepoRoot "src-tauri\Cargo.toml"
$SourceExe = Join-Path $RepoRoot "src-tauri\target\release\vault-nm-host.exe"
$BinariesDir = Join-Path $RepoRoot "src-tauri\binaries"
$TargetExe = Join-Path $BinariesDir "vault-nm-host-x86_64-pc-windows-msvc.exe"

Write-Host "[vault] Building vault-nm-host release binary..."
cargo build --manifest-path $CargoManifest -p vault-nm-host --release

if ($LASTEXITCODE -ne 0) {
    throw "cargo build failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path -LiteralPath $SourceExe)) {
    throw "Expected native host binary was not found: $SourceExe"
}

Write-Host "[vault] Preparing Tauri sidecar directory..."
New-Item -ItemType Directory -Force -Path $BinariesDir | Out-Null

Write-Host "[vault] Staging sidecar for Windows bundle..."
Copy-Item -LiteralPath $SourceExe -Destination $TargetExe -Force

Write-Host "[vault] Native host sidecar ready: $TargetExe"
