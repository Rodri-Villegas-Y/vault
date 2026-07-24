/**
 * Selector engine for resolving MatchRules to DOM elements.
 *
 * Handles six selector kinds (name, id, class, autocomplete, placeholder, type)
 * with priority-order matching, heuristic fallback, and hidden-input
 * skipping. Used by the content script auto-fill executor.
 *
 * @module content/field-matcher
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Input types considered "text-like" for username detection. */
const TEXT_INPUT_TYPES = new Set(["text", "email", "tel", "url", ""]);

// ---------------------------------------------------------------------------
// CSS selector resolution
// ---------------------------------------------------------------------------

/**
 * Convert a SelectorRule to a CSS selector string.
 *
 * Escapes values using CSS.escape() to prevent injection. The `class` kind
 * matches a complete CSS class token. The `placeholder` kind uses a
 * case-insensitive substring match (`*=` with `i` flag).
 *
 * @param {string} kind  - One of: name, id, class, autocomplete, placeholder, type.
 * @param {string} value - The value to match against.
 * @returns {string|null} A CSS selector string, or null if kind is unknown.
 */
function selectorToCss(kind, value) {
  // CSS.escape handles special chars in attribute values safely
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
      // Case-insensitive substring: "email" matches "Email address"
      return `input[placeholder*="${escaped}" i]`;
    case "type":
      return `input[type="${escaped}"]`;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Element finding
// ---------------------------------------------------------------------------

/**
 * Apply a list of selectors and return the first matching visible element.
 *
 * Selectors are tried in priority order (first in array = highest priority).
 * Only the first match is returned. Hidden elements are skipped.
 *
 * @param {Array<{kind: string, value: string}>} selectors - Ordered selector list.
 * @param {Document} doc - The document to query.
 * @returns {Element|null} The first matching element, or null.
 */
function findElement(selectors, doc) {
  for (const sel of selectors) {
    const css = selectorToCss(sel.kind, sel.value);
    if (!css) continue; // unknown kind → skip

    try {
      const el = doc.querySelector(css);
      if (el && !isHiddenInput(el)) {
        return el;
      }
    } catch (_) {
      // CSS.escape should prevent malformed selectors, but guard anyway
      continue;
    }
  }

  return null;
}

/**
 * Find the DOM element for a specific vault field.
 *
 * Tries explicit match_rules selectors first (if present). Falls back to
 * heuristic matching if match_rules is null/empty or all selectors miss.
 *
 * @param {string} fieldName - Vault field name: "username" | "password".
 * @param {object|null} matchRules - Parsed match_rules JSON or null.
 * @param {Document} doc - The document to search.
 * @returns {Element|null} The matching DOM element, or null.
 */
function findField(fieldName, matchRules, doc) {
  // Try explicit match rules first
  if (matchRules) {
    const fieldRules = matchRules[fieldName];
    if (fieldRules?.selectors?.length) {
      const el = findElement(fieldRules.selectors, doc);
      if (el) return el;
    }
  }

  // Heuristic fallback
  if (fieldName === "username") {
    return findFirstTextInput(doc);
  }
  if (fieldName === "password") {
    return findFirstPasswordInput(doc);
  }

  return null;
}

/**
 * Find the first visible text-like input in the document.
 *
 * Scans all non-password inputs in DOM order. The first visible match
 * (text, email, tel, url, or no-type) is returned.
 *
 * @param {Document} doc - The document to search.
 * @returns {Element|null}
 */
function findFirstTextInput(doc) {
  const inputs = doc.querySelectorAll('input:not([type="password"])');
  for (const input of inputs) {
    if (_isTextLike(input) && !isHiddenInput(input)) return input;
  }
  return null;
}

/**
 * Find the first visible password input in the document.
 *
 * @param {Document} doc - The document to search.
 * @returns {Element|null}
 */
function findFirstPasswordInput(doc) {
  const passwords = doc.querySelectorAll('input[type="password"]');
  for (const input of passwords) {
    if (!isHiddenInput(input)) return input;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Visibility helpers
// ---------------------------------------------------------------------------

/**
 * Check if an element is hidden and should be skipped during fill.
 *
 * Considers: type="hidden", display:none, visibility:hidden.
 *
 * @param {Element} el - The element to check.
 * @returns {boolean} True if the element should be skipped.
 */
function isHiddenInput(el) {
  if (!el) return true;

  // type="hidden" is never fillable
  if (el.type === "hidden") return true;

  // Check computed style for display/visibility
  const style = el.ownerDocument?.defaultView?.getComputedStyle(el);
  if (style) {
    if (style.display === "none") return true;
    if (style.visibility === "hidden") return true;
  }

  return false;
}

globalThis.VaultFieldMatcher = {
  selectorToCss,
  findElement,
  findField,
  findFirstTextInput,
  findFirstPasswordInput,
  isHiddenInput,
};

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Check whether an input element is considered text-like for username fill.
 *
 * @param {HTMLInputElement} input
 * @returns {boolean}
 */
function _isTextLike(input) {
  const type = (input.type || "").toLowerCase();
  return TEXT_INPUT_TYPES.has(type);
}
