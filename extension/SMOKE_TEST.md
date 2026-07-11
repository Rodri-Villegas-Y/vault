# Vault Browser Extension — Manual Smoke Test Checklist

This checklist covers the full end-to-end user flow for the Vault browser extension.
Run through these steps manually before considering a release ready.

## Prerequisites

- [ ] Vault desktop app is installed (via NSIS or MSI installer)
- [ ] Vault vault is set up with at least one Login item (with a URL)
- [ ] Quick-PIN is configured in Vault Settings
- [ ] Chrome browser is installed (version 115+)
- [ ] The NM host binary (`vault-nm-host.exe`) exists in the Vault install directory

---

## 1. Extension Load (Chrome Unpacked)

- [ ] Open Chrome, navigate to `chrome://extensions`
- [ ] Enable "Developer mode" (top-right toggle)
- [ ] Click "Load unpacked" and select the `extension/` directory
- [ ] Verify the "Vault" extension appears in the list with no errors
- [ ] Verify Manifest V3 is detected (no "Manifest V2" deprecation warning)
- [ ] Click the Vault extension icon in the toolbar
- [ ] Verify the popup opens with Spanish text
- [ ] If Vault app is NOT running: popup should show "Vault bloqueado" message
- [ ] Verify the popup has a cyberpunk-themed dark style matching the vault app

---

## 2. NM Host Connection

- [ ] Start the Vault desktop app and unlock the vault
- [ ] Click the Vault extension icon again
- [ ] The popup should now show "Desbloqueado" (green dot) with the current domain
- [ ] If NM host connection fails: verify registry keys exist
  - `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app`
  - Registry value should point to `com.vault.app.json` manifest
- [ ] Verify the NM host manifest JSON file exists at `%APPDATA%\com.vault.app\com.vault.app.json`
- [ ] Verify the manifest `path` field points to the actual `vault-nm-host.exe` binary

---

## 3. Auto-Fill: Single Match

- [ ] In Chrome, navigate to a test login page (e.g., `tests/e2e/test-pages/login-standard.html`)
- [ ] The page should have a `<form>` with `email` and `password` inputs
- [ ] Unlock the vault if locked
- [ ] Wait for the content script to detect the form (up to 3 seconds)
- [ ] If this is the FIRST access for this domain:
  - [ ] A PIN authorization dialog should appear in the Vault desktop app
  - [ ] Enter the quick-PIN and click "Autorizar"
  - [ ] The dialog should close and credentials should auto-fill
- [ ] If the domain is already authorized:
  - [ ] Credentials should auto-fill automatically (no dialog)
- [ ] Verify the email/username input has the vault credential value
- [ ] Verify the password input has the vault password value
- [ ] Verify `input` and `change` events fired (for React/Angular/Vue framework compatibility)
- [ ] Verify no console errors in Chrome DevTools

---

## 4. Multi-Match Picker

- [ ] Ensure at least 2 Login items have URLs matching the test domain
  - Example: Two items with `url` set to `https://github.com`
- [ ] Navigate to `https://github.com/login` (or test page with matching domain)
- [ ] A picker dropdown should appear near the login form
- [ ] The picker should list all matching item titles
- [ ] Click one of the items → credentials for that item should fill the form
- [ ] Click outside the picker or press Escape → picker closes, no fill
- [ ] Verify the picker is styled with the vault's cyberpunk theme

---

## 5. Zero Matches

- [ ] Navigate to a site with NO matching login items
- [ ] Verify that inputs are NOT modified by the extension
- [ ] Verify that NO picker appears
- [ ] The popup should show "Sin coincidencias" for the current domain

---

## 6. PIN Authorization Dialog

- [ ] Ensure `auth_tokens` is cleared (lock and unlock the vault)
- [ ] Navigate to a site that has matching login items
- [ ] The Vault desktop app should show the auth dialog:
  - [ ] Title: "Autorizar acceso"
  - [ ] Message: "La extensión quiere acceder a '{item_title}' en {hostname}"
  - [ ] PIN input field (4-6 digits, masked)
  - [ ] "Autorizar" and "Cancelar" buttons
- [ ] Enter WRONG PIN → dialog shows error "PIN incorrecto"
- [ ] Enter correct PIN → dialog closes, credentials fill
- [ ] Navigate to the same domain again → credentials fill WITHOUT re-prompting
  (auth token was stored in-memory)
- [ ] If quick-PIN is NOT configured:
  - [ ] Dialog should show "Configurar PIN rápido en la app antes de usar la extensión"

---

## 7. Vault Lock Behavior

- [ ] Unlock the vault and navigate to a matching login page
- [ ] Verify credentials auto-fill as expected
- [ ] Lock the vault (click "Bloquear" in the vault app, or wait for idle timeout)
- [ ] Verify the extension transitions to locked state:
  - [ ] Previously-filled credentials remain in the DOM (inputs unchanged)
  - [ ] The popup shows "Vault bloqueado"
  - [ ] Auto-fill no longer triggers on new page loads
- [ ] Unlock the vault again
- [ ] Navigate to the login page → verify auto-fill resumes
- [ ] If the domain was authorized BEFORE lock → re-authorization required
  (`auth_tokens` is cleared on every lock)

---

## 8. Credential Auto-Clear (30s)

- [ ] Auto-fill credentials into a login form
- [ ] Wait 30 seconds
- [ ] The extension's in-memory credential variables should be cleared
  (DOM inputs are NOT cleared — user can still submit the form)
- [ ] If the user navigates away and comes back, auto-fill triggers again
  (form detection fires on new page load)

---

## 9. Fallback: Manual Registry Registration

- [ ] Open the Vault desktop app → Settings
- [ ] Verify the "Extensión de navegador" section is visible
- [ ] Click "Registrar extensión en el navegador"
- [ ] Verify success message appears
- [ ] Verify the NM host manifest JSON was created at `%APPDATA%\com.vault.app\com.vault.app.json`
- [ ] Verify registry keys were written (use `regedit` or `reg query`)
- [ ] If any error occurs, verify the error message is shown in Spanish

---

## 10. Unregister

- [ ] Run `scripts/unregister-nm-host.ps1` in PowerShell
- [ ] Verify Chrome registry key is removed
- [ ] Verify Firefox registry key is removed
- [ ] Extension popup should show "Vault bloqueado" (NM host not found)

---

## Summary

| # | Area | Status |
|---|------|--------|
| 1 | Chrome extension load | ☐ |
| 2 | NM host connection | ☐ |
| 3 | Single-match auto-fill | ☐ |
| 4 | Multi-match picker | ☐ |
| 5 | Zero-matches silent | ☐ |
| 6 | PIN auth dialog | ☐ |
| 7 | Vault lock behavior | ☐ |
| 8 | 30s auto-clear | ☐ |
| 9 | Manual registry registration | ☐ |
| 10 | Unregister cleanup | ☐ |

## Notes

- All extension UI text is in Spanish (except item titles, which follow the stored language)
- The NM host binary must be in the Vault install directory for the installer path
- Firefox requires the extension to be signed even for self-distribution; manual testing only
- The Playwright E2E tests (`npm run test:playwright`) provide automated coverage for items 1-8
