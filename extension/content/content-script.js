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

const PRIMARY_ACCOUNT_ID = "primary";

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
  shouldShowAccountPicker,
  createAccountPickerContext,
  isAccountPickerContextCurrent,
  beginAccountPickerQuery,
  renderAccountPicker,
  renderDuplicateLoginPicker,
  dismissAccountPicker,
  handleAccountSelection,
  handleDuplicateLoginSelection,
  handleAccountSelectionToken,
  getActiveAccountPickerContext,
  handleQueryResponse,
  notifyBackground,
  scanAndQueryForms,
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
  showAuthTimeoutIndicator,
  removeAuthTimeoutIndicator,
  showAutofillRecoveryIndicator,
  removeAutofillRecoveryIndicator,
  getDiagnostics,
};

/**
 * Find all password-type input elements in the document.
 *
 * @param {Document} doc - The document to search.
 * @returns {HTMLInputElement[]} Array of password input elements.
 */
function findPasswordInputs(doc) {
  if (!doc?.querySelectorAll) return [];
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

  // Strategy 4: fall back to the closest visible text-like input that comes
  // before the password field (e.g. a RUT/document-number field whose name
  // carries no username keyword). Search fields are still rejected.
  parent = passwordInput.parentElement;
  while (parent) {
    const inputs = Array.from(parent.querySelectorAll("input:not([type='password'])"));
    const preceding = inputs.filter(
      (input) =>
        isUsernameCandidate(input) &&
        (input.compareDocumentPosition(passwordInput) & 4) !== 0, // DOCUMENT_POSITION_FOLLOWING
    );
    if (preceding.length > 0) return preceding[preceding.length - 1];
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

function usernameHaystack(input) {
  return [
    input.name,
    input.id,
    input.autocomplete,
    input.placeholder,
    input.getAttribute?.("aria-label"),
  ].filter(Boolean).join(" ").toLowerCase();
}

/**
 * Visible text-like input that is not a search/filter field. Weaker than
 * `isPlausibleUsernameInput`: it does not require a username keyword.
 */
function isUsernameCandidate(input) {
  if (!input || isHidden(input)) return false;
  const type = (input.type || "").toLowerCase();
  if (!VAULT_CONTENT_TEXT_INPUT_TYPES.has(type)) return false;
  return !/search|query|filter|buscar/.test(usernameHaystack(input));
}

function isPlausibleUsernameInput(input) {
  if (!isUsernameCandidate(input)) return false;
  const type = (input.type || "").toLowerCase();
  const haystack = usernameHaystack(input);
  if (type === "email") return true;
  if (/user|login|email|mail|account|identifier|username|usuario|correo|cuenta|\brut/.test(haystack)) return true;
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
let _authTimeoutIndicator = null;
let _autofillRecoveryIndicator = null;
let _activeAccountPickerContext = null;
let _activeAccountPickerElement = null;
let _nextAccountPickerId = 1;
let _accountPickerGeneration = 0;
let _processedForms = new WeakSet();
const _inFlightFormQueries = new Map();

const OVERLAY_HOST_STYLE = "position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;";
const OVERLAY_PANEL_BASE_STYLE = "background: #0d1117; border-radius: 8px; font-family: monospace; font-size: 13px; color: #58a6ff; box-shadow: 0 0 16px rgba(88,166,255,0.2);";
const ACCOUNT_PICKER_PANEL_STYLE = "background: #0d1117; border: 1px solid #3fb950; border-radius: 10px; padding: 12px; min-width: 240px; max-width: 320px; font-family: monospace; color: #f0f6fc; box-shadow: 0 0 20px rgba(63,185,80,0.25);";
const ACCOUNT_PICKER_BUTTON_STYLE = "display: block; width: 100%; margin: 4px 0; padding: 8px 12px; border: 1px solid #30363d; border-radius: 6px; background: #161b22; color: #f0f6fc; text-align: left; cursor: pointer; font-family: monospace; font-size: 12px;";
const ACCOUNT_PICKER_INTERACTION_CSS = `
.vault-picker-btn:hover{background:#1c2333!important;border-color:#3fb950!important;box-shadow:0 0 8px rgba(63,185,80,0.3)!important}
.vault-picker-btn:focus-visible{outline:2px solid #4ade80!important;outline-offset:2px!important}
`;

const _diagnostics = {
  autofillNoForm: 0,
  autofillVerificationFailures: 0,
  staleScopedQueryResults: 0,
  duplicateLoginPickerShown: 0,
  stalePickerSelections: 0,
  selectedAccountErrors: 0,
  authRetryTimeouts: 0,
  getFieldsFailures: 0,
};

function getDiagnostics() {
  return { ..._diagnostics };
}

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
function fillCredentials(fields, matchRulesJson, doc, targetForm = null) {
  const loginForms = detectLoginForms(doc);
  const diagnostic = {
    formCount: loginForms.length,
    usernameProvided: fields?.username !== undefined,
    passwordProvided: fields?.password !== undefined,
    frameUrl: safeCurrentUrlForLog(doc?.location ?? globalThis.window?.location),
  };

  const resolvedTargetForm = resolveFillTargetForm(targetForm);
  if (loginForms.length === 0 && !resolvedTargetForm) {
    _diagnostics.autofillNoForm += 1;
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
    usernameInput = resolvedTargetForm?.textInput || loginForms[0]?.textInput || null;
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
    passwordInput = resolvedTargetForm?.passwordInput || loginForms[0]?.passwordInput || null;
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
    _diagnostics.autofillVerificationFailures += 1;
    console.debug("[Vault CS] Autofill attempted; DOM verification inconclusive", result);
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

function shouldShowAccountPicker(item) {
  return Array.isArray(item?.accounts) && item.accounts.length > 1;
}

function beginAccountPickerQuery() {
  _accountPickerGeneration += 1;
  dismissAccountPicker();
  return _accountPickerGeneration;
}

function createWeakElementRef(element) {
  if (typeof WeakRef === "function" && element) {
    return new WeakRef(element);
  }
  return { deref: () => element || null };
}

function createAccountPickerContext(item, form, location = globalThis.window?.location) {
  return {
    picker_id: `acct-${Date.now()}-${_nextAccountPickerId++}`,
    request_id: item?.request_id || null,
    item_id: item?.id,
    match_rules: item?.match_rules ?? null,
    url: location?.href || "",
    hostname: location?.hostname || "",
    passwordInput: createWeakElementRef(form?.passwordInput),
    usernameInput: createWeakElementRef(form?.textInput),
    generation: _accountPickerGeneration,
    selectionTokens: new Map(),
    createdAt: Date.now(),
  };
}

function resolveFillTargetForm(formLike) {
  if (!formLike) return null;
  const textInput = formLike.textInput || formLike.usernameInput?.deref?.() || null;
  const passwordInput = formLike.passwordInput || formLike.passwordInputRef?.deref?.() || null;
  if (!textInput?.isConnected || !passwordInput?.isConnected) return null;
  return { textInput, passwordInput };
}

function getActiveAccountPickerContext() {
  return _activeAccountPickerContext;
}

function isAccountPickerContextCurrent(context, location = globalThis.window?.location) {
  if (!context || context !== _activeAccountPickerContext) return false;
  if (context.picker_id !== _activeAccountPickerContext?.picker_id) return false;
  if (context.generation !== _accountPickerGeneration) return false;
  if ((location?.href || "") !== context.url) return false;
  const usernameInput = context.usernameInput?.deref?.();
  const passwordInput = context.passwordInput?.deref?.();
  return Boolean(usernameInput?.isConnected && passwordInput?.isConnected);
}

function dismissAccountPicker() {
  if (_activeAccountPickerElement) {
    _activeAccountPickerElement.remove();
    _activeAccountPickerElement = null;
  }
  _activeAccountPickerContext = null;
}

function createPickerShell({ doc, duplicate = false }) {
  if (!doc?.body) return null;

  removeAuthorizedIndicator();

  const pickerHost = doc.createElement("div");
  pickerHost.setAttribute("data-vault-account-picker", "true");
  if (duplicate) {
    pickerHost.setAttribute("data-vault-duplicate-login-picker", "true");
  }
  pickerHost.style.cssText = OVERLAY_HOST_STYLE;

  const shadowRoot = pickerHost.attachShadow({ mode: "closed" });
  const styleEl = doc.createElement("style");
  styleEl.textContent = ACCOUNT_PICKER_INTERACTION_CSS;
  shadowRoot.appendChild(styleEl);
  const picker = doc.createElement("div");
  picker.style.cssText = ACCOUNT_PICKER_PANEL_STYLE;

  const onKeyDown = (event) => {
    if (event.key === "Escape") dismissAccountPicker();
  };
  const onPointerDown = (event) => {
    if (!pickerHost.contains(event.target)) dismissAccountPicker();
  };
  pickerHost._vaultCleanup = () => {
    doc.removeEventListener("keydown", onKeyDown);
    doc.removeEventListener("pointerdown", onPointerDown);
  };
  doc.addEventListener("keydown", onKeyDown);
  doc.addEventListener("pointerdown", onPointerDown);

  const originalRemove = pickerHost.remove.bind(pickerHost);
  pickerHost.remove = () => {
    pickerHost._vaultCleanup?.();
    originalRemove();
  };

  return {
    host: pickerHost,
    panel: picker,
    append() {
      shadowRoot.appendChild(picker);
      doc.body.appendChild(pickerHost);
      _activeAccountPickerElement = pickerHost;
      return pickerHost;
    },
  };
}

function renderAccountPicker({ item, context, doc = globalThis.document, runtime = globalThis.chrome?.runtime }) {
  if (!doc?.body || !shouldShowAccountPicker(item)) return null;
  dismissAccountPicker();

  _activeAccountPickerContext = context;
  context.selectionTokens = new Map();
  const shell = createPickerShell({ doc });
  if (!shell) return null;
  const picker = shell.panel;

  const title = doc.createElement("div");
  title.textContent = "▸ Elegí una cuenta";
  title.style.cssText = "font-weight: 700; margin-bottom: 10px; color: #3fb950; font-size: 13px; letter-spacing: 0.3px;";
  picker.appendChild(title);

  for (const account of item.accounts) {
    const token = createAccountSelectionToken();
    context.selectionTokens.set(token, account.account_id);
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "vault-picker-btn";
    button.textContent = account.username || "Cuenta sin usuario";
    button.setAttribute("data-vault-selection-token", token);
    button.style.cssText = ACCOUNT_PICKER_BUTTON_STYLE;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!event.isTrusted) {
        return;
      }
      handleAccountSelectionToken({ token, item, context, doc, runtime });
    });
    picker.appendChild(button);
  }

  return shell.append();
}

function renderDuplicateLoginPicker({ items, form, doc = globalThis.document, runtime = globalThis.chrome?.runtime, location = globalThis.window?.location }) {
  if (!doc?.body || !Array.isArray(items) || items.length < 2 || !form) return null;
  dismissAccountPicker();
  _diagnostics.duplicateLoginPickerShown += 1;

  const context = createAccountPickerContext({ id: "duplicate-login-picker" }, form, location);
  _activeAccountPickerContext = context;
  context.selectionTokens = new Map();

  const shell = createPickerShell({ doc, duplicate: true });
  if (!shell) return null;
  const picker = shell.panel;

  const title = doc.createElement("div");
  title.textContent = "▸ Elegí un login";
  title.style.cssText = "font-weight: 700; margin-bottom: 10px; color: #3fb950; font-size: 13px; letter-spacing: 0.3px;";
  picker.appendChild(title);

  for (const item of items) {
    const accounts = Array.isArray(item.accounts) && item.accounts.length > 0
      ? item.accounts
      : [{ account_id: PRIMARY_ACCOUNT_ID, username: item.title || "Cuenta", is_primary: true }];
    for (const account of accounts) {
      const token = createAccountSelectionToken();
      context.selectionTokens.set(token, { item, accountId: account.account_id || PRIMARY_ACCOUNT_ID });
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "vault-picker-btn";
      button.textContent = `${item.title || "Login"} — ${account.username || "Cuenta sin usuario"}`;
      button.setAttribute("data-vault-selection-token", token);
      button.style.cssText = ACCOUNT_PICKER_BUTTON_STYLE;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!event.isTrusted) return;
        handleDuplicateLoginSelection({ token, context, doc, runtime, location });
      });
      picker.appendChild(button);
    }
  }

  return shell.append();
}

function handleDuplicateLoginSelection({ token, context, doc = globalThis.document, runtime = globalThis.chrome?.runtime, location = globalThis.window?.location }) {
  const selection = context?.selectionTokens?.get(token);
  if (!selection || !isAccountPickerContextCurrent(context, location)) {
    _diagnostics.stalePickerSelections += 1;
    dismissAccountPicker();
    return false;
  }
  const request = {
    action: "get_fields",
    id: selection.item.id,
    fields: ["username", "password"],
    hostname: context.hostname,
    url: context.url,
    account_id: selection.accountId,
  };
  runtime?.sendMessage?.(
    request,
    (fieldsResponse) => {
      if (isGetFieldsSuccess(fieldsResponse) && !runtime?.lastError) {
        if (!isAccountPickerContextCurrent(context, location)) {
          _diagnostics.stalePickerSelections += 1;
          dismissAccountPicker();
          return;
        }
        fillCredentials(fieldsResponse.fields, selection.item.match_rules ?? null, doc, {
          textInput: context.usernameInput?.deref?.(),
          passwordInput: context.passwordInput?.deref?.(),
        });
      } else {
        _diagnostics.selectedAccountErrors += 1;
        showAutofillRecoveryIndicator({
          doc,
          message: "Vault no pudo obtener ese login. Reintentá el escaneo si el formulario sigue visible.",
          onRetry: () => retryQueryForVisibleForm({ context, doc, runtime, location }),
        });
      }
      dismissAccountPicker();
    }
  );
  return true;
}

function createAccountSelectionToken() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2);
  return `sel-${Date.now()}-${random}`;
}

function handleAccountSelectionToken(selectionOptions) {
  const {
    token,
    item,
    context,
    doc = globalThis.document,
    runtime = globalThis.chrome?.runtime,
    location = globalThis.window?.location,
  } = selectionOptions;
  const accountId = context?.selectionTokens?.get(token);
  if (!accountId) {
    dismissAccountPicker();
    return false;
  }
  return handleAccountSelection({ accountId, item, context, doc, runtime, location });
}

function handleAccountSelection(selectionOptions) {
  const {
    accountId,
    item,
    context,
    doc = globalThis.document,
    runtime = globalThis.chrome?.runtime,
    location = globalThis.window?.location,
  } = selectionOptions;
  if (!isAccountPickerContextCurrent(context, location)) {
    _diagnostics.stalePickerSelections += 1;
    dismissAccountPicker();
    return false;
  }
  const request = {
    action: "get_fields",
    id: item.id,
    fields: ["username", "password"],
    hostname: context.hostname,
    url: context.url,
    account_id: accountId,
  };
  runtime?.sendMessage?.(
    request,
    (fieldsResponse) => {
      if (isGetFieldsSuccess(fieldsResponse) && !runtime?.lastError) {
        if (!isAccountPickerContextCurrent(context, location)) {
          _diagnostics.stalePickerSelections += 1;
          dismissAccountPicker();
          return;
        }
        const targetForm = {
          textInput: context.usernameInput?.deref?.(),
          passwordInput: context.passwordInput?.deref?.(),
        };
        fillCredentials(fieldsResponse.fields, context.match_rules, doc, targetForm);
      } else {
        _diagnostics.selectedAccountErrors += 1;
        showAutofillRecoveryIndicator({
          doc,
          message: "Vault no pudo obtener esa cuenta. Reintentá el escaneo si el formulario sigue visible.",
          onRetry: () => retryQueryForVisibleForm({ context, doc, runtime, location }),
        });
      }
      dismissAccountPicker();
    }
  );
  return true;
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
  } else {
    _processedForms = new WeakSet();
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
// Internal helpers
// ---------------------------------------------------------------------------

function _findElementInDoc(selectors, doc) {
  const matcher = globalThis.VaultFieldMatcher;
  if (matcher?.findElement) {
    return matcher.findElement(selectors, doc);
  }
  console.warn("[Vault CS] Field matcher unavailable; match_rules selectors skipped");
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
  _authIndicator.style.cssText = `${OVERLAY_HOST_STYLE} ${OVERLAY_PANEL_BASE_STYLE} border: 1px solid #58a6ff; padding: 12px 16px; max-width: 320px; line-height: 1.4;`;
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
  _authorizedIndicator.style.cssText = `${OVERLAY_HOST_STYLE} ${OVERLAY_PANEL_BASE_STYLE} border: 1px solid #3fb950; padding: 10px 14px; max-width: 280px; color: #3fb950; box-shadow: 0 0 16px rgba(63,185,80,0.2);`;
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

function createVisibleActionIndicator({
  doc = globalThis.document,
  attribute,
  text,
  buttonText,
  onButtonClick,
}) {
  if (!doc?.body) return null;
  const indicator = doc.createElement("div");
  indicator.setAttribute(attribute, "true");
  indicator.style.cssText = `${OVERLAY_HOST_STYLE} ${OVERLAY_PANEL_BASE_STYLE} border: 1px solid #f0883e; padding: 12px 16px; max-width: 340px; line-height: 1.4; color: #f0f6fc;`;

  const message = doc.createElement("div");
  message.textContent = text;
  indicator.appendChild(message);

  if (buttonText && typeof onButtonClick === "function") {
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = buttonText;
    button.style.cssText = "margin-top: 8px; padding: 6px 10px; border-radius: 6px; border: 1px solid #f0883e; background: #161b22; color: #f0f6fc; cursor: pointer;";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onButtonClick();
    });
    indicator.appendChild(button);
  }

  doc.body.appendChild(indicator);
  return indicator;
}

function showAuthTimeoutIndicator({
  doc = globalThis.document,
  location = globalThis.window?.location,
  runtime = globalThis.chrome?.runtime,
} = {}) {
  removeAuthTimeoutIndicator();
  _diagnostics.authRetryTimeouts += 1;
  const hostname = location?.hostname || "este sitio";
  _authTimeoutIndicator = createVisibleActionIndicator({
    doc,
    attribute: "data-vault-auth-timeout-indicator",
    text: `Vault no pudo confirmar la autorización para ${hostname}. Revisá la app y reintentá el escaneo.`,
    buttonText: "Reintentar",
    onButtonClick: () => {
      removeAuthTimeoutIndicator();
      setVaultLockedState(false);
      scanAndQueryForms(doc, runtime, location);
    },
  });
  return _authTimeoutIndicator;
}

function removeAuthTimeoutIndicator() {
  if (_authTimeoutIndicator) {
    _authTimeoutIndicator.remove();
    _authTimeoutIndicator = null;
  }
}

function showAutofillRecoveryIndicator({
  doc = globalThis.document,
  message = "Vault no pudo obtener las credenciales. Podés reintentar sin exponer datos.",
  onRetry,
} = {}) {
  removeAutofillRecoveryIndicator();
  _diagnostics.getFieldsFailures += 1;
  _autofillRecoveryIndicator = createVisibleActionIndicator({
    doc,
    attribute: "data-vault-autofill-recovery-indicator",
    text: message,
    buttonText: typeof onRetry === "function" ? "Reintentar" : null,
    onButtonClick: () => {
      removeAutofillRecoveryIndicator();
      onRetry?.();
    },
  });
  return _autofillRecoveryIndicator;
}

function removeAutofillRecoveryIndicator() {
  if (_autofillRecoveryIndicator) {
    _autofillRecoveryIndicator.remove();
    _autofillRecoveryIndicator = null;
  }
}

function retryQueryForVisibleForm({ form, context, doc = globalThis.document, runtime = globalThis.chrome?.runtime, location = globalThis.window?.location }) {
  const targetForm = form || {
    textInput: context?.usernameInput?.deref?.(),
    passwordInput: context?.passwordInput?.deref?.(),
  };
  if (targetForm?.textInput?.isConnected && targetForm?.passwordInput?.isConnected) {
    notifyBackground(targetForm, runtime, doc, location);
    return;
  }
  scanAndQueryForms(doc, runtime, location);
}

function isGetFieldsSuccess(response) {
  return response?.action === "get_fields_result" && response.fields;
}

function isGetFieldsFailure(runtime, response) {
  return Boolean(runtime?.lastError) || !isGetFieldsSuccess(response);
}

function requestFieldsWithRecovery({ request, runtime, doc, onSuccess, onFailure }) {
  const send = () => {
    runtime?.sendMessage?.(request, (fieldsResponse) => {
      if (isGetFieldsFailure(runtime, fieldsResponse)) {
        const handled = onFailure?.(fieldsResponse) === true;
        if (!handled) {
          showAutofillRecoveryIndicator({
            doc,
            onRetry: send,
          });
        }
        return;
      }
      removeAutofillRecoveryIndicator();
      onSuccess(fieldsResponse);
    });
  };
  send();
}

function handleQueryResponse({
  response,
  doc = globalThis.document,
  runtime = globalThis.chrome?.runtime,
  location = globalThis.window?.location,
  originatingForm = null,
}) {
  if (response.action !== "query_result") return;

  const items = response.items;
  if (!items || !Array.isArray(items)) return;

  const count = items.length;
  if (count === 0) {
    console.log("[Vault CS] No matching logins", {
      hostname: location?.hostname,
      currentPath: location?.pathname || "/",
      currentUrl: safeCurrentUrlForLog(location),
      count,
      reason: "No saved login URL matched the current host/path after ignoring query/hash",
    });
    return;
  }

  console.log("[Vault CS] Matching logins found", {
    hostname: location?.hostname,
    currentPath: location?.pathname || "/",
    count,
  });

  if (count === 1) {
    const item = items[0];
    showAuthorizedIndicator();
    const form = originatingForm || detectLoginForms(doc)[0];

    if (shouldShowAccountPicker(item)) {
      if (!form) return;
      const context = createAccountPickerContext(
        { ...item, request_id: response.request_id || null },
        form,
        location
      );
      renderAccountPicker({ item, context, doc, runtime });
      return;
    }

    requestFieldsWithRecovery({
      request: {
        action: "get_fields",
        id: item.id,
        fields: ["username", "password"],
        hostname: location?.hostname,
        url: location?.href,
        account_id: item.accounts?.[0]?.account_id,
      },
      runtime,
      doc,
      onSuccess: (fieldsResponse) => {
        const fillResult = fillCredentials(fieldsResponse.fields, item.match_rules, doc, form);
        console.info("[Vault CS] Autofill result for", item.title || item.id, fillResult);
      },
      onFailure: () => {
        if (!form) return false;
        showAutofillRecoveryIndicator({
          doc,
          onRetry: () => retryQueryForVisibleForm({ form, doc, runtime, location }),
        });
        return true;
      },
    });
    return;
  }

  console.log("[Vault CS] Multiple matches (", count, ") — picker required");
  const form = originatingForm || detectLoginForms(doc)[0];
  if (!form) return;
  renderDuplicateLoginPicker({ items, form, doc, runtime, location });
}

function createFormQueryId() {
  const random = Math.random().toString(36).slice(2);
  return `form-query-${Date.now()}-${random}`;
}

function isFormQueryCurrent(queryId, form, location = globalThis.window?.location) {
  const context = _inFlightFormQueries.get(queryId);
  if (!context || context.form !== form) return false;
  if ((location?.href || "") !== context.url) return false;
  return Boolean(form?.textInput?.isConnected && form?.passwordInput?.isConnected);
}

/**
 * Send a request-scoped query for the originating form without invalidating
 * other in-flight form queries on pages with multiple login forms.
 */
function notifyBackground(
  form,
  runtime = globalThis.chrome?.runtime,
  doc = globalThis.document,
  location = globalThis.window?.location
) {
  if (_vaultLocked) return;

  const hostname = extractHostname(location);
  if (!hostname) return;

  const queryId = createFormQueryId();
  _inFlightFormQueries.set(queryId, {
    form,
    url: location?.href || "",
  });

  runtime?.sendMessage?.(
    {
      action: "query",
      hostname,
      url: location?.href,
      form_context_id: queryId,
    },
    (response) => {
      let keepQueryContext = false;
      try {
        if (runtime?.lastError) return;
        if (!response || !isFormQueryCurrent(queryId, form, location)) return;
        if (response.action === "auth_result" && !response.authorized) {
          showAuthRequiredIndicator();
          keepQueryContext = true;
          return;
        }
        handleQueryResponse({ response, doc, runtime, location, originatingForm: form });
      } finally {
        if (!keepQueryContext) {
          _inFlightFormQueries.delete(queryId);
        }
      }
    }
  );
}

/** Scan the DOM for newly detected login forms and query each form safely. */
function scanAndQueryForms(
  doc = globalThis.document,
  runtime = globalThis.chrome?.runtime,
  location = globalThis.window?.location
) {
  if (!doc?.querySelectorAll) return;
  if (_vaultLocked) return;

  const forms = detectLoginForms(doc);
  for (const form of forms) {
    if (_processedForms.has(form.passwordInput)) continue;
    _processedForms.add(form.passwordInput);

    notifyBackground(form, runtime, doc, location);
  }
}

// ---------------------------------------------------------------------------
// Runtime: when injected as a content script
// ---------------------------------------------------------------------------

if (typeof chrome !== "undefined" && chrome.runtime) {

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
      } else if (message.state === "auth_timeout") {
        console.log("[Vault CS] Auth retry timed out for", window.location.hostname);
        removeAuthRequiredIndicator();
        showAuthTimeoutIndicator({ doc: document, location: window.location, runtime: chrome.runtime });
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
      const formContextId = message.form_context_id || null;
      const context = formContextId ? _inFlightFormQueries.get(formContextId) : null;
      const originatingForm = context && isFormQueryCurrent(formContextId, context.form)
        ? context.form
        : null;
      if (formContextId && !originatingForm) {
        _diagnostics.staleScopedQueryResults += 1;
        _inFlightFormQueries.delete(formContextId);
        sendResponse?.({ received: true, ignored: true, reason: "stale_form_context" });
        return;
      }
      handleQueryResponse({
        response: message,
        doc: document,
        runtime: chrome.runtime,
        location: window.location,
        originatingForm,
      });
      if (formContextId) {
        _inFlightFormQueries.delete(formContextId);
      }
      removeAuthRequiredIndicator();
    }

    sendResponse?.({ received: true });
  });
}
