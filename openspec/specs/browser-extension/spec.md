# browser-extension Specification

> **Source**: `vault-browser-extension` change (archived 2026-07-10)
> **Status**: Active — Phase 1 login auto-fill via Manifest V3 browser extension

## Purpose

A Manifest V3 browser extension that detects login forms on web pages, matches the current domain against stored vault Login items, and coordinates auto-fill via a Native Messaging bridge to the Tauri vault app. The extension popup and all user-facing text are in Spanish. The extension is passive when the vault is locked or not running.

## Requirements

### Requirement: Manifest V3 Compliance [vault-browser-extension]

The extension SHALL use Manifest V3. The manifest MUST declare the following permissions: `nativeMessaging`, `storage`, `activeTab`, `scripting`. The extension MUST define a background service worker, a content script injected into all pages, and a default popup. The manifest SHALL include `_locales/es/messages.json` with Spanish strings for all user-visible text.

#### Scenario: Extension installs with required permissions

- GIVEN the user installs the extension from the Chrome Web Store or Firefox AMO
- WHEN the browser prompts for permission approval
- THEN the manifest lists `nativeMessaging`, `storage`, `activeTab`, and `scripting` as required permissions
- AND the extension installs successfully when the user approves

#### Scenario: Service worker registers on install

- GIVEN the extension is installed
- WHEN the browser starts or the extension is enabled
- THEN the background service worker is registered and begins listening for Native Messaging and runtime messages

### Requirement: Content Script Injection [vault-browser-extension]

The extension SHALL inject a content script into every web page the user visits. The content script SHALL run at `document_idle` to ensure the DOM is fully parsed. The content script SHALL scan the page for login forms on load and on DOM mutations. The content script MUST NOT modify the page DOM unless filling credentials.

#### Scenario: Content script injected on page load

- GIVEN the extension is installed and the vault is unlocked
- WHEN the user navigates to `https://github.com/login`
- THEN the content script is injected at `document_idle` and begins scanning for login forms
- AND no visible DOM changes occur unless credentials are filled

#### Scenario: Content script detects dynamic forms

- GIVEN a Single Page Application that renders a login form after initial load
- WHEN the form is inserted into the DOM via JavaScript
- THEN the content script detects the new form via MutationObserver and triggers form detection

### Requirement: Background Service Worker [vault-browser-extension]

The extension SHALL use a background service worker to manage the Native Messaging port lifecycle, route messages between the content script and the NM host, and cache authorization tokens per domain. The service worker SHALL open the NM port when the extension receives a query and SHALL keep the port alive for the duration of the session. The service worker SHALL handle Native Messaging port disconnection gracefully and queue messages while reconnecting.

#### Scenario: Service worker routes query to NM host

- GIVEN the content script sends `{action: "query", hostname: "github.com"}`
- WHEN the service worker receives the message
- THEN the service worker opens (or reuses) a Native Messaging port and forwards the query
- AND the response is routed back to the originating content script tab

#### Scenario: Service worker survives idle timeout

- GIVEN the background service worker is idle for over 30 seconds
- WHEN Chrome terminates the idle service worker
- THEN the active Native Messaging port keeps the extension alive (NM ports prevent termination)
- AND if the port is disconnected unexpectedly, the service worker reconnects on the next message

### Requirement: Extension Popup UI [vault-browser-extension]

The extension SHALL provide a toolbar popup rendered in Spanish. The popup SHALL display: the current domain, the vault lock state, a list of matching Login items (titles and icons), and a lock-state indicator. When the vault is locked or not running, the popup SHALL show "Vault bloqueado — abre la app de escritorio para desbloquear." The popup SHALL allow the user to select a Login item from the list to trigger fill, but Phase 1 SHALL NOT include manual fill trigger from the popup — only informational display and domain-level status.

#### Scenario: Popup shows vault locked state

- GIVEN the vault desktop app is not running
- WHEN the user clicks the extension toolbar icon
- THEN the popup displays "Vault bloqueado — abre la app de escritorio para desbloquear"
- AND no matching logins are listed
- AND the popup background indicates a locked state visually (e.g., grayed/desaturated)

#### Scenario: Popup shows matching logins

- GIVEN the vault is unlocked and the user is on `github.com`
- WHEN the user clicks the extension toolbar icon
- THEN the popup displays the domain "github.com" at the top
- AND lists all Login items matching the domain by title
- AND shows the vault state as "Desbloqueado"

### Requirement: Extension State Management [vault-browser-extension]

The extension SHALL maintain an internal state with these states: `locked` (vault not running or locked), `unlocked` (vault running and session active), `authorized` (PIN-per-domain granted for current domain), and `filling` (credentials are being filled). State transitions SHALL be triggered by NM host responses and lock/unlock events from the Tauri app. The extension SHALL broadcast state changes to all open content scripts and the popup.

#### Scenario: State transitions from locked to unlocked

- GIVEN the extension state is `locked`
- WHEN the user unlocks the vault desktop app and the NM host starts
- THEN the NM host connects and the extension transitions to `unlocked`
- AND the popup and content scripts reflect the new state

#### Scenario: State transitions to locked on vault lock

- GIVEN the extension state is `unlocked` or `authorized`
- WHEN the vault app locks (idle or manual) and the NM host disconnects
- THEN the extension transitions to `locked`
- AND any cached authorization tokens are cleared
- AND any credential data in content script memory is cleared

### Requirement: Cross-Browser Compatibility [vault-browser-extension]

The extension SHALL function correctly in Chrome (and Chromium-based browsers including Edge and Brave) and Firefox. The extension SHALL use the `browser` namespace compatibility layer or `chrome` namespace with polyfill for Firefox. The extension SHALL use `chrome.runtime.getManifest()` for accessing manifest data and `chrome.storage.local` for persistent extension storage. Firefox-specific differences (e.g., Native Messaging manifest path) SHALL be handled via the installer and NM host registration, not in the extension code.

#### Scenario: Extension works in Chrome

- GIVEN the extension is installed in Google Chrome
- WHEN the user visits a page with a login form and the vault is unlocked
- THEN the extension detects the form and communicates via Native Messaging without errors

#### Scenario: Extension works in Firefox

- GIVEN the extension is installed in Mozilla Firefox
- WHEN the user visits a page with a login form and the vault is unlocked
- THEN the extension detects the form and communicates via Native Messaging without errors
- AND the `browser` namespace polyfill handles Firefox API differences

#### Scenario: Extension works in Edge and Brave

- GIVEN the extension is installed in Microsoft Edge or Brave Browser
- WHEN the user visits a page with a login form and the vault is unlocked
- THEN the extension functions identically to Chrome (both are Chromium-based)
- AND no browser-specific code paths are required beyond the Chrome implementation

### Requirement: Extension Installation and Update [vault-browser-extension]

The extension SHALL be distributed via Chrome Web Store and Firefox AMO (Add-ons Mozilla Org). The extension SHALL support silent background updates per each store's auto-update mechanism. The extension SHALL maintain backward compatibility with the NM host protocol across minor version updates. The extension version SHALL follow SemVer and SHALL be incremented per the project's versioning policy.

#### Scenario: Extension auto-updates in Chrome

- GIVEN the extension v1.0.0 is installed from the Chrome Web Store
- WHEN v1.1.0 is published to the store
- THEN Chrome auto-updates the extension silently within 24 hours
- AND the extension continues to function with the existing NM host without reinstallation

#### Scenario: Extension sideloaded for development

- GIVEN a developer needs to test the extension locally
- WHEN the extension is loaded unpacked via `chrome://extensions` Developer Mode
- THEN the extension connects to the development NM host and functions normally
- AND no store signing is required for local development

### Requirement: Spanish Language UI [vault-browser-extension]

All user-visible strings in the extension SHALL be in Spanish. This includes: popup text, tooltips, error messages, status indicators, and button labels. The extension SHALL use `_locales/es/messages.json` for localizable strings supported by the WebExtension i18n API. Hardcoded English strings MUST NOT appear in the extension UI.

#### Scenario: Popup text is in Spanish

- GIVEN the extension popup is open
- WHEN the user inspects any text element (labels, status, buttons)
- THEN all text is rendered in Spanish
- AND no English strings are visible in the popup

#### Scenario: Error messages use Spanish

- GIVEN the NM host fails to connect
- WHEN the extension detects the connection failure
- THEN any error message shown to the user is in Spanish (e.g., "Error de conexión — verifica que la app esté abierta")

## Non-Goals

- The extension does NOT generate passwords from the popup (deferred).
- The extension does NOT handle card auto-fill or secure note auto-fill (deferred).
- The extension does NOT support mobile browsers (Android/iOS out of scope).
- The extension popup does NOT offer manual fill triggering in Phase 1 (informational display only).
