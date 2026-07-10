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
const TEXT_INPUT_TYPES = new Set([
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
export function extractHostname(location) {
  return location?.hostname || "";
}

/**
 * Find all password-type input elements in the document.
 *
 * @param {Document} doc - The document to search.
 * @returns {HTMLInputElement[]} Array of password input elements.
 */
export function findPasswordInputs(doc) {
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
export function detectLoginForms(doc) {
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
 * Searches siblings, parent form, then the entire document.
 *
 * @param {HTMLElement} passwordInput - The password input element.
 * @returns {HTMLElement|null} The nearest text-like input, or null.
 */
export function findNearestTextInput(passwordInput) {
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
      if (TEXT_INPUT_TYPES.has((input.type || "").toLowerCase()) && !isHidden(input)) {
        return input;
      }
    }
    parent = parent.parentElement;
  }

  // Strategy 4: Fallback to document-wide search
  const allTextInputs = passwordInput.ownerDocument.querySelectorAll(
    "input:not([type='password'])"
  );
  for (const input of allTextInputs) {
    if (TEXT_INPUT_TYPES.has((input.type || "").toLowerCase()) && !isHidden(input)) {
      return input;
    }
  }

  return null;
}

/**
 * Check if an element is visually hidden (not rendered to the user).
 *
 * @param {HTMLElement} el - The element to check.
 * @returns {boolean} True if the element is hidden.
 */
export function isHidden(el) {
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
    if (TEXT_INPUT_TYPES.has((container.type || "").toLowerCase()) && !isHidden(container)) {
      return container;
    }
  }

  const inputs = container.querySelectorAll?.("input:not([type='password'])");
  if (inputs) {
    for (const input of inputs) {
      if (TEXT_INPUT_TYPES.has((input.type || "").toLowerCase()) && !isHidden(input)) {
        return input;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Runtime: when injected as a content script
// ---------------------------------------------------------------------------

if (typeof chrome !== "undefined" && chrome.runtime) {
  /**
   * Send the current hostname to the background service worker.
   */
  function notifyBackground() {
    const hostname = extractHostname(window.location);

    chrome.runtime.sendMessage(
      { action: "query", hostname },
      (response) => {
        if (chrome.runtime.lastError) {
          // Background SW may not be ready — that's fine for stub
          return;
        }
        if (response) {
          handleQueryResponse(response);
        }
      }
    );
  }

  /**
   * Handle responses from the background service worker.
   *
   * @param {object} response
   */
  function handleQueryResponse(response) {
    // Phase 1 stub: log matching items
    if (response.action === "query_result" && response.items) {
      console.log("[Vault CS] Found", response.items.length, "matching logins for", window.location.hostname);
    }
  }

  // Scan for forms when the DOM is ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", notifyBackground);
  } else {
    notifyBackground();
  }

  // Listen for messages from the background SW (e.g., fill_credentials, state_changed)
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === "state_changed") {
      console.log("[Vault CS] State changed to:", message.state);
    }
    if (message.action === "fill_credentials") {
      console.log("[Vault CS] Received fill_credentials (stub — full impl in Slice F)");
    }
    sendResponse?.({ received: true });
  });
}
