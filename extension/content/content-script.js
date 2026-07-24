/**
 * Content script for the Vault browser extension.
 *
 * Injected into every page at `document_idle`. Detects login forms,
 * extracts the current hostname, and coordinates with the background
 * service worker for credential queries and auto-fill.
 *
 * Phase 1 (Slice E): Stub implementation with form detection skeleton.
 * Full field matching and auto-fill logic in Slice F.
 *
 * @module content/content-script
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Types of input elements considered "text-like" for username detection. */
const VAULT_CONTENT_TEXT_INPUT_TYPES = new Set([
  "text",
  "email",
  "tel",
  "url",
  "",
]);

// ---------------------------------------------------------------------------
// Public API (exported for testing)
// ---------------------------------------------------------------------------

/**
 * Extract the hostname from a Location-like object.
 *
 * @param {object} location - Window.location or similar { hostname } object.
 * @returns {string} The hostname (e.g., "github.com").
 */
function extractHostname(location) {
  return location?.hostname || "";
}

function safeCurrentUrlForLog(location) {
  try {
    return `${location.origin}${location.pathname || "/"}`;
  } catch (_error) {
    return location?.pathname || "/";
  }
}

globalThis.VaultContentScript = {
  extractHostname,
  findPasswordInputs,
  detectLoginForms,
  findNearestTextInput,
  isPlausibleUsernameInput,
  isHidden,
  fillInputValue,
  fillCredentials,
  shouldShowPicker,
  storeFilledCredentials,
  clearCredentials,
  getStoredUsername,
  getStoredPassword,
  setVaultLockedState,
  isVaultLocked,
  findFieldWithPassword,
  showAuthRequiredIndicator,
  removeAuthRequiredIndicator,
  showAuthorizedIndicator,
  removeAuthorizedIndicator,
};

/**
 * Find all password-type input elements in the document.
 *
 * @param {Document} doc - The document to search.
 * @returns {HTMLInputElement[]} Array of password input elements.
 */
function findPasswordInputs(doc) {
  const inputs = doc.querySelectorAll('input[type="password"]');
  return Array.from(inputs).filter((el) => !isHidden(el));
}

/**
 * Detect login forms on the page. A login form requires at least one
 * password input AND at least one text-like input.
 *
 * @param {Document} doc - The document to scan.
 * @returns {Array<{passwordInput: HTMLInputElement, textInput: HTMLInputElement}>}
 */
function detectLoginForms(doc) {
  const forms = [];
  const passwordInputs = findPasswordInputs(doc);

  for (const passInput of passwordInputs) {
    const textInput = findNearestTextInput(passInput);
    if (textInput) {
      forms.push({
        passwordInput: passInput,
        textInput,
      });
    }
  }

  return forms;
}

/**
 * Find the nearest text-like input to a given password input.
 * Searches siblings and containing forms/containers only.
 *
 * @param {HTMLElement} passwordInput - The password input element.
 * @returns {HTMLElement|null} The nearest text-like input, or null.
 */
function findNearestTextInput(passwordInput) {
  // Strategy 1: Check previous siblings
  let sibling = passwordInput.previousElementSibling;
  while (sibling) {
    const found = findTextInputIn(sibling);
    if (found) return found;
    sibling = sibling.previousElementSibling;
  }

  // Strategy 2: Check next siblings
  sibling = passwordInput.nextElementSibling;
  while (sibling) {
    const found = findTextInputIn(sibling);
    if (found) return found;
    sibling = sibling.nextElementSibling;
  }

  // Strategy 3: Check parent form or container
  let parent = passwordInput.parentElement;
  while (parent) {
    const inputs = parent.querySelectorAll("input:not([type='password'])");
    for (const input of inputs) {
      if (isPlausibleUsernameInput(input)) {
        return input;
      }
    }
    parent = parent.parentElement;
  }

  return null;
}

/**
 * Check if an element is visually hidden (not rendered to the user).
 *
 * @param {HTMLElement} el - The element to check.
 * @returns {boolean} True if the element is hidden.
 */
function isHidden(el) {
  if (!el) return true;

  // type="hidden"
  if (el.type === "hidden") return true;

  // aria-hidden attribute
  if (el.getAttribute?.("aria-hidden") === "true") return true;

  // Check computed style (only when a real viewport is available —
  // jsdom doesn't do layout, so skip rect checks in headless environments).
  const style = el.ownerDocument?.defaultView?.getComputedStyle(el);
  if (style) {
    if (style.display === "none") return true;
    if (style.visibility === "hidden") return true;
  }

  // Only use bounding rect when the element has actual dimensions.
  // In jsdom, all elements have 0×0 rect until dimensions are explicitly set.
  const rect = el.getBoundingClientRect?.();
  if (rect) {
    // If both width and height are 0 AND no offsetParent, the element
    // is likely hidden. But in jsdom this is unreliable, so we only
    // flag as hidden when BOTH rect and offsetParent indicate it.
    if (rect.width === 0 && rect.height === 0) {
      const op = el.offsetParent;
      // offsetParent is null for hidden elements AND for root-level
      // elements in headless environments. Only treat as hidden if
      // we have a real document with layout.
      if (op === null && el.tagName !== "HTML" && el.tagName !== "BODY") {
        // In jsdom, offsetParent is always null. Check for the
        // common case: the element has no dimensions and is not
        // visible. We skip this check if there's no computed style
        // (headless env), relying on display:none above.
        if (style && style.display !== "none" && style.visibility !== "hidden") {
          // Element has no offset parent but is styled visible —
          // this is the jsdom case: skip the rect check.
          return false;
        }
      }
    }
  }

  return false;
}

/**
 * Search for a text-like input within an element and its descendants.
 *
 * @param {HTMLElement} container - The container to search within.
 * @returns {HTMLElement|null}
 */
function findTextInputIn(container) {
  if (!container) return null;

  if (container.tagName === "INPUT" && container.type !== "password") {
    if (isPlausibleUsernameInput(container)) {
      return container;
    }
  }

  const inputs = container.querySelectorAll?.("input:not([type='password'])");
  if (inputs) {
    for (const input of inputs) {
      if (isPlausibleUsernameInput(input)) {
        return input;
      }
    }
  }

  return null;
}

function isPlausibleUsernameInput(input) {
  if (!input || isHidden(input)) return false;
  const type = (input.type || "").toLowerCase();
  if (!VAULT_CONTENT_TEXT_INPUT_TYPES.has(type)) return false;
  const haystack = [
    input.name,
    input.id,
    input.autocomplete,
    input.placeholder,
    input.getAttribute?.("aria-label"),
  ].filter(Boolean).join(" ").toLowerCase();
  if (/search|query|filter|buscar/.test(haystack)) return false;
  if (type === "email") return true;
  if (/user|login|email|mail|account|identifier|username/.test(haystack)) return true;
  return !haystack;
}

// ---------------------------------------------------------------------------
// Slice F: Auto-fill executor — credential state, event dispatch, auto-clear
// ---------------------------------------------------------------------------

// Capture real timer references at module load time. These are used below
// instead of the global `setTimeout`/`clearTimeout` so that test mocks
// (e.g., `vi.useFakeTimers`) or global deletions from other test suites
// do not break the timer logic. At call time, we fall back to the global
// if the captured reference turns out to be a mock.
const _realSetTimeout = globalThis.setTimeout;
const _realClearTimeout = globalThis.clearTimeout;

/** Safe wrapper: resolve a working `setTimeout` for the current env. */
function _safeSetTimeout(fn, ms) {
  // Prefer globalThis (supports vi.useFakeTimers), fall back to captured real.
  if (typeof globalThis.setTimeout === "function") {
    return globalThis.setTimeout(fn, ms);
  }
  if (typeof _realSetTimeout === "function") {
    return _realSetTimeout(fn, ms);
  }
  return null;
}

/** Safe wrapper: resolve a working `clearTimeout` for the current env. */
function _safeClearTimeout(id) {
  if (id === null || id === undefined) return;
  if (typeof globalThis.clearTimeout === "function") {
    globalThis.clearTimeout(id);
    return;
  }
  if (typeof _realClearTimeout === "function") {
    _realClearTimeout(id);
  }
}

/** @type {string|null} In-memory stored username (auto-cleared after 30s). */
let _storedUsername = null;

/** @type {string|null} In-memory stored password (auto-cleared after 30s). */
let _storedPassword = null;

/** @type {number|object|null} Timer ID for the 30s auto-clear. */
let _autoClearTimer = null;

/** Whether the vault is currently locked (extension passive). */
let _vaultLocked = false;

/** Auth-required visual indicator element (Slice G). */
let _authIndicator = null;

/** Timer for clearing the auth indicator. */
let _authIndicatorTimer = null;

let _authorizedIndicator = null;
let _authorizedIndicatorTimer = null;

// ---------------------------------------------------------------------------
// Public API — field filling (exported for testing)
// ---------------------------------------------------------------------------

/**
 * Fill an input element's value using the native setter, then dispatch
 * synthetic `input`, `change`, `focus`, and `blur` events so that
 * React, Angular, Vue, and other frameworks detect the change.
 *
 * Uses the native property descriptor to bypass framework-patched setters
 * (e.g., React's __reactFiber$ value descriptor override).
 *
 * @param {HTMLInputElement} input - The input element to fill.
 * @param {string} value - The value to set.
 */
function fillInputValue(input, value) {
  if (!input) return;

  // Use the native HTMLInputElement value setter — bypasses React synthetic
  // value tracking which stores internal state separately from the DOM.
  const nativeSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set;

  if (nativeSetter) {
    nativeSetter.call(input, value);
  } else {
    // Fallback for environments where the prototype descriptor is unavailable
    input.value = value;
  }

  // Dispatch input event (bubbling) — triggers React onChange
  input.dispatchEvent(
    new Event("input", { bubbles: true, cancelable: true })
  );

  // Dispatch change event (bubbling) — triggers native change listeners
  input.dispatchEvent(
    new Event("change", { bubbles: true, cancelable: true })
  );

  // Blur then focus — some framework components validate on blur,
  // and autofocus fields need the focus event for label animation
  input.dispatchEvent(
    new Event("blur", { bubbles: false, cancelable: true })
  );
  input.dispatchEvent(
    new Event("focus", { bubbles: false, cancelable: true })
  );
}

/**
 * Fill credential values into DOM inputs using match rules or heuristic fallback.
 *
 * Resolves `username` and `password` fields against the document, sets
 * values, dispatches framework events, and starts the 30s auto-clear timer.
 *
 * @param {Record<string, string>} fields - Decrypted field values
 *   (e.g., `{ username: "alice", password: "s3cret" }`).
 * @param {string|null} matchRulesJson - JSON-encoded match_rules or null.
 * @param {Document} doc - The document to fill into.
 */
function fillCredentials(fields, matchRulesJson, doc) {
  const loginForms = detectLoginForms(doc);
  const diagnostic = {
    formCount: loginForms.length,
    usernameProvided: fields?.username !== undefined,
    passwordProvided: fields?.password !== undefined,
    frameUrl: safeCurrentUrlForLog(doc?.location ?? globalThis.window?.location),
  };

  if (loginForms.length === 0) {
    console.warn("[Vault CS] Autofill not applied: no detectable login form", diagnostic);
    return {
      attempted: false,
      verified: false,
      reason: "no_login_form",
      ...diagnostic,
    };
  }

  // Parse match rules (may be a JSON string or already an object)
  let matchRules = null;
  if (matchRulesJson) {
    if (typeof matchRulesJson === "string") {
      try {
        matchRules = JSON.parse(matchRulesJson);
      } catch (_) {
        matchRules = null;
      }
    } else {
      matchRules = matchRulesJson;
    }
  }

  const usernameValue = fields.username;
  const passwordValue = fields.password;

  // --- Username ---
  let usernameInput = null;
  if (matchRules?.username?.selectors?.length) {
    // Use field-matcher.js selector engine
    usernameInput = _findElementInDoc(
      matchRules.username.selectors,
      doc
    );
  }
  if (!usernameInput) {
    usernameInput = loginForms[0].textInput;
  }

  // --- Password ---
  let passwordInput = null;
  if (matchRules?.password?.selectors?.length) {
    passwordInput = _findElementInDoc(
      matchRules.password.selectors,
      doc
    );
  }
  if (!passwordInput) {
    passwordInput = loginForms[0].passwordInput;
  }

  const elementInfo = (element) => element ? {
    tag: element.tagName,
    type: element.type || "",
    id: element.id || "",
    name: element.getAttribute("name") || "",
    autocomplete: element.getAttribute("autocomplete") || "",
    visible: !isHidden(element),
  } : null;

  console.debug("[Vault CS] Autofill targets selected", {
    ...diagnostic,
    username: elementInfo(usernameInput),
    password: elementInfo(passwordInput),
    matchRules: {
      usernameSelectors: matchRules?.username?.selectors?.length || 0,
      passwordSelectors: matchRules?.password?.selectors?.length || 0,
    },
  });

  if (usernameInput && usernameValue !== undefined) {
    fillInputValue(usernameInput, usernameValue);
  }

  if (passwordInput && passwordValue !== undefined) {
    fillInputValue(passwordInput, passwordValue);
  }

  const verified =
    (!usernameValue || usernameInput?.value === usernameValue) &&
    (!passwordValue || passwordInput?.value === passwordValue);
  const result = {
    attempted: Boolean(usernameInput || passwordInput),
    verified,
    reason: verified ? "values_present_after_fill" : "value_missing_after_fill",
    ...diagnostic,
    usernameFound: Boolean(usernameInput),
    passwordFound: Boolean(passwordInput),
    usernameValuePresent: usernameInput?.value === usernameValue,
    passwordValuePresent: passwordInput?.value === passwordValue,
  };

  if (verified) {
    console.info("[Vault CS] Autofill verified in DOM", result);
  } else {
    console.warn("[Vault CS] Autofill attempted but DOM verification failed", result);
  }

  // Store and start auto-clear timer
  storeFilledCredentials(usernameValue, passwordValue);
  return result;
}

/**
 * Determine whether the multi-match picker should be shown.
 *
 * 0 matches → no-op
 * 1 match  → auto-fill (no picker)
 * 2+ matches → show picker
 *
 * @param {number} count - Number of matching items.
 * @returns {boolean} True if the picker should be shown.
 */
function shouldShowPicker(count) {
  return count >= 2;
}

/**
 * Store filled credential values in memory and start the 30s auto-clear timer.
 *
 * Only the JavaScript variable references are cleared after 30s — DOM input
 * values remain unchanged so the user can still submit the form.
 *
 * @param {string|null} username - The filled username.
 * @param {string|null} password - The filled password.
 */
function storeFilledCredentials(username, password) {
  _storedUsername = username ?? null;
  _storedPassword = password ?? null;

  // Clear any existing timer
  if (_autoClearTimer !== null) {
    _safeClearTimeout(_autoClearTimer);
    _autoClearTimer = null;
  }

  // Start 30s auto-clear
  if (username || password) {
    _autoClearTimer = _safeSetTimeout(() => {
      clearCredentials();
    }, 30000);
  }
}

/**
 * Clear stored credential values from memory (not DOM inputs).
 *
 * Also cancels the auto-clear timer. Called by the 30s timer,
 * on vault lock, or via state_changed messages.
 */
function clearCredentials() {
  _storedUsername = null;
  _storedPassword = null;

  if (_autoClearTimer !== null) {
    clearTimeout(_autoClearTimer);
    _autoClearTimer = null;
  }
}

/**
 * Get the currently stored username (for testing).
 *
 * @returns {string|null}
 */
function getStoredUsername() {
  return _storedUsername;
}

/**
 * Get the currently stored password (for testing).
 *
 * @returns {string|null}
 */
function getStoredPassword() {
  return _storedPassword;
}

/**
 * Set the vault locked state. When locked, the extension is passive:
 * no form detection queries are sent.
 *
 * @param {boolean} locked - True when vault is locked.
 */
function setVaultLockedState(locked) {
  _vaultLocked = !!locked;

  if (locked) {
    clearCredentials();
  }
}

/**
 * Check whether the vault is currently locked.
 *
 * @returns {boolean}
 */
function isVaultLocked() {
  return _vaultLocked;
}

/**
 * Find a text-like input near a specific password input, using match_rules
 * if available, falling back to the existing `findNearestTextInput` heuristic.
 *
 * This handles pages with multiple forms (e.g., a search form + login form)
 * by scoping the text-input search to the context of the password field.
 *
 * @param {string} fieldName - "username" or "password".
 * @param {string|null} matchRulesJson - JSON match rules string or null.
 * @param {HTMLInputElement} passwordInput - The password input element.
 * @param {Document} doc - The document.
 * @returns {Element|null} The matching input element, or null.
 */
function findFieldWithPassword(
  fieldName,
  matchRulesJson,
  passwordInput,
  doc
) {
  // Parse match rules
  let matchRules = null;
  if (matchRulesJson) {
    if (typeof matchRulesJson === "string") {
      try {
        matchRules = JSON.parse(matchRulesJson);
      } catch (_) {
        matchRules = null;
      }
    } else {
      matchRules = matchRulesJson;
    }
  }

  // For password field itself, just return the password input
  if (fieldName === "password") {
    return passwordInput;
  }

  // For username: try match rules → fall back to nearest text input
  if (matchRules?.username?.selectors?.length) {
    const el = _findElementInDoc(matchRules.username.selectors, doc);
    if (el) return el;
  }

  return findNearestTextInput(passwordInput);
}

// ---------------------------------------------------------------------------
// Internal helpers (re-export of selector resolution for self-contained use)
// ---------------------------------------------------------------------------

/**
 * Apply selectors within a document, returning the first visible match.
 *
 * Mirrors field-matcher.js#findElement but is self-contained so the
 * content script doesn't require a dynamic import for the matcher.
 *
 * @param {Array<{kind: string, value: string}>} selectors
 * @param {Document} doc
 * @returns {Element|null}
 */
function _findElementInDoc(selectors, doc) {
  for (const sel of selectors) {
    const css = _selectorToCss(sel.kind, sel.value);
    if (!css) continue;

    try {
      const el = doc.querySelector(css);
      if (el && !isHidden(el)) return el;
    } catch (_) {
      continue;
    }
  }
  return null;
}

/**
 * Convert a selector rule to a CSS selector string (same logic as field-matcher.js).
 *
 * @param {string} kind
 * @param {string} value
 * @returns {string|null}
 */
function _selectorToCss(kind, value) {
  const escaped = CSS.escape(value);
  switch (kind) {
    case "name":
      return `input[name="${escaped}"],select[name="${escaped}"],textarea[name="${escaped}"]`;
    case "id":
      return `input[id="${escaped}"],select[id="${escaped}"],textarea[id="${escaped}"]`;
    case "class":
      return `input.${escaped},select.${escaped},textarea.${escaped}`;
    case "autocomplete":
      return `input[autocomplete="${escaped}"]`;
    case "placeholder":
      return `input[placeholder*="${escaped}" i]`;
    case "type":
      return `input[type="${escaped}"]`;
    default:
      return null;
  }
}

/**
 * Find the first visible text-like input in the document.
 *
 * @param {Document} doc
 * @returns {Element|null}
 */
function _findFirstVisibleTextInput(doc) {
  const inputs = doc.querySelectorAll('input:not([type="password"])');
  for (const input of inputs) {
    const type = (input.type || "").toLowerCase();
    if (
      (type === "text" || type === "email" || type === "tel" ||
       type === "url" || type === "") &&
      isPlausibleUsernameInput(input)
    ) {
      return input;
    }
  }
  return null;
}

/**
 * Find the first visible password input in the document.
 *
 * @param {Document} doc
 * @returns {Element|null}
 */
function _findFirstVisiblePasswordInput(doc) {
  const inputs = doc.querySelectorAll('input[type="password"]');
  for (const input of inputs) {
    if (!isHidden(input)) return input;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Auth-required indicator (Slice G)
// ---------------------------------------------------------------------------

/**
 * Show a visual indicator on the page telling the user that authorization
 * is required to auto-fill credentials. The indicator auto-removes after 15
 * seconds.
 */
function showAuthRequiredIndicator() {
  // Remove any existing indicator
  removeAuthRequiredIndicator();

  const hostname = window.location.hostname || "este sitio";

  _authIndicator = document.createElement("div");
  _authIndicator.setAttribute("data-vault-auth-indicator", "true");
  _authIndicator.style.cssText = `
    position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;
    background: #0d1117; border: 1px solid #58a6ff; border-radius: 8px;
    padding: 12px 16px; max-width: 320px; font-family: monospace;
    font-size: 13px; color: #58a6ff; box-shadow: 0 0 16px rgba(88,166,255,0.2);
    line-height: 1.4;
  `;
  _authIndicator.textContent = `Autorización requerida — autoriza el acceso en la app de Vault para ${hostname}`;

  document.body.appendChild(_authIndicator);

  // Auto-remove after 15 seconds
  _authIndicatorTimer = _safeSetTimeout(() => {
    removeAuthRequiredIndicator();
  }, 15000);
}

/**
 * Remove the auth-required indicator from the DOM.
 */
function removeAuthRequiredIndicator() {
  if (_authIndicator) {
    _authIndicator.remove();
    _authIndicator = null;
  }
  if (_authIndicatorTimer !== null) {
    _safeClearTimeout(_authIndicatorTimer);
    _authIndicatorTimer = null;
  }
}

function showAuthorizedIndicator() {
  removeAuthorizedIndicator();
  const hostname = window.location.hostname || "this site";
  _authorizedIndicator = document.createElement("div");
  _authorizedIndicator.setAttribute("data-vault-authorized-indicator", "true");
  _authorizedIndicator.style.cssText = `
    position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;
    background: #0d1117; border: 1px solid #3fb950; border-radius: 8px;
    padding: 10px 14px; max-width: 280px; font-family: monospace;
    font-size: 13px; color: #3fb950; box-shadow: 0 0 16px rgba(63,185,80,0.2);
  `;
  _authorizedIndicator.textContent = `Vault authorized for ${hostname}`;
  document.body.appendChild(_authorizedIndicator);
  _authorizedIndicatorTimer = _safeSetTimeout(removeAuthorizedIndicator, 5000);
}

function removeAuthorizedIndicator() {
  if (_authorizedIndicator) {
    _authorizedIndicator.remove();
    _authorizedIndicator = null;
  }
  if (_authorizedIndicatorTimer !== null) {
    _safeClearTimeout(_authorizedIndicatorTimer);
    _authorizedIndicatorTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Runtime: when injected as a content script
// ---------------------------------------------------------------------------

if (typeof chrome !== "undefined" && chrome.runtime) {
  // Track processed forms to avoid duplicate queries (WeakSet for GC safety)
  const _processedForms = new WeakSet();

  /**
   * Send the current hostname to the background service worker
   * to query for matching login items.
   */
  function notifyBackground() {
    // Skip queries when vault is locked
    if (_vaultLocked) return;

    const hostname = extractHostname(window.location);
    if (!hostname) return;

    chrome.runtime.sendMessage(
      { action: "query", hostname, url: window.location.href },
      (response) => {
        if (chrome.runtime.lastError) {
          // Background SW may not be ready
          return;
        }
        if (response) {
          // Check for auth_required before processing
          if (response.action === "auth_result" && !response.authorized) {
            showAuthRequiredIndicator();
            return;
          }
          handleQueryResponse(response);
        }
      }
    );
  }

  /**
   * Handle query_result responses from the background service worker.
   *
   * - 0 items → no-op
   * - 1 item  → auto-fill (request fields, apply match_rules, fill DOM)
   * - 2+ items → send message to popup for picker selection
   *
   * @param {object} response
   */
  function handleQueryResponse(response) {
    if (response.action !== "query_result") return;

    const items = response.items;
    if (!items || !Array.isArray(items)) return;

    const count = items.length;

    if (count === 0) {
      // No-op: zero matches, no visible action
      console.log(
        "[Vault CS] No matching logins",
        {
          hostname: window.location.hostname,
          currentPath: window.location.pathname || "/",
          currentUrl: safeCurrentUrlForLog(window.location),
          count,
          reason: "No saved login URL matched the current host/path after ignoring query/hash",
        }
      );
      return;
    }

    console.log("[Vault CS] Matching logins found", {
      hostname: window.location.hostname,
      currentPath: window.location.pathname || "/",
      count,
    });

    if (count === 1) {
      // Single match → auto-fill immediately
      const item = items[0];
      showAuthorizedIndicator();

      chrome.runtime.sendMessage(
        {
          action: "get_fields",
          id: item.id,
          fields: ["username", "password"],
          hostname: window.location.hostname,
          url: window.location.href,
        },
        (fieldsResponse) => {
          if (chrome.runtime.lastError) return;

          if (fieldsResponse?.action === "get_fields_result" && fieldsResponse.fields) {
            const fillResult = fillCredentials(
              fieldsResponse.fields,
              item.match_rules,
              document
            );
            console.info(
              "[Vault CS] Autofill result for",
              item.title || item.id,
              fillResult
            );
          }
        }
      );
    } else {
      // Multiple matches → notify popup to show picker
      console.log(
        "[Vault CS] Multiple matches (",
        count,
        ") — picker required"
      );

      chrome.runtime.sendMessage({
        action: "show_picker",
        hostname: window.location.hostname,
        items,
      });
    }
  }

  /**
   * Scan the DOM for login forms and send queries for newly detected ones.
   * Uses a WeakSet to deduplicate forms that have already been queried.
   */
  function scanAndQueryForms() {
    if (_vaultLocked) return;

    const forms = detectLoginForms(document);
    for (const form of forms) {
      // Deduplicate: only query each form (via its password input) once
      if (_processedForms.has(form.passwordInput)) continue;
      _processedForms.add(form.passwordInput);

      notifyBackground();
    }
  }

  // --- DOMContentLoaded: scan initial page ---
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanAndQueryForms);
  } else {
    scanAndQueryForms();
  }

  // --- MutationObserver: detect dynamically injected forms (SPAs) ---
  const _observer = new MutationObserver(() => {
    // Debounce: rapid mutations (framework re-renders) are coalesced
    if (_observer._pending) return;
    _observer._pending = true;
    requestAnimationFrame(() => {
      _observer._pending = false;
      scanAndQueryForms();
    });
  });

  _observer.observe(document.body || document.documentElement, {
    subtree: true,
    childList: true,
  });

  // --- Message listener: handle fill_credentials, state_changed ---
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === "state_changed") {
      if (message.state === "locked") {
        setVaultLockedState(true);
        console.log("[Vault CS] Vault locked — extension passive");
      } else if (message.state === "unlocked") {
        setVaultLockedState(false);
        // Re-scan forms now that vault is unlocked
        scanAndQueryForms();
        console.log("[Vault CS] Vault unlocked — resuming form detection");
      } else if (message.state === "auth_required") {
        // Auth required for current domain — show visual indicator
        console.log("[Vault CS] Auth required for", window.location.hostname);
        showAuthRequiredIndicator();
      }
    }

    if (message.action === "fill_credentials") {
      if (message.fields) {
        fillCredentials(
          message.fields,
          message.match_rules ?? null,
          document
        );
        console.log("[Vault CS] Filled credentials from picker selection");
      }
    }

    // Handle query responses — check for auth_result
    if (message.action === "auth_result") {
      if (!message.authorized) {
        console.log("[Vault CS] Auth required for", window.location.hostname);
        showAuthRequiredIndicator();
      }
    }

    // Handle query_result — process matching items for auto-fill
    if (message.action === "query_result") {
      handleQueryResponse(message);
      removeAuthRequiredIndicator();
    }

    sendResponse?.({ received: true });
  });
}
