/**
 * JSON protocol types and helpers for extension ↔ NM host communication.
 *
 * Conforms to the Vault NM protocol: every message is a JSON object
 * with an `action` field and optional payload fields.
 *
 * @module lib/messages
 */

// ---------------------------------------------------------------------------
// Action constants
// ---------------------------------------------------------------------------

export const ACTION_QUERY = "query";
export const ACTION_GET_FIELDS = "get_fields";
export const ACTION_AUTHORIZE = "authorize";
export const ACTION_PING = "ping";
export const ACTION_GET_STATE = "get_state";

// ---------------------------------------------------------------------------
// Known actions (for validation)
// ---------------------------------------------------------------------------

const KNOWN_ACTIONS = new Set([
  ACTION_QUERY,
  ACTION_GET_FIELDS,
  ACTION_AUTHORIZE,
  ACTION_PING,
  ACTION_GET_STATE,
]);

// ---------------------------------------------------------------------------
// Message builders
// ---------------------------------------------------------------------------

/**
 * Build a JSON message for the NM host or background SW.
 *
 * @param {string} action - One of the ACTION_* constants.
 * @param {object} [payload={}] - Optional payload fields.
 * @returns {object} A JSON-serializable message object.
 */
export function buildMessage(action, payload = {}) {
  return { action, ...payload };
}

/**
 * Validate that a message object has a known `action` field.
 *
 * @param {object} msg - The message to validate.
 * @returns {boolean} True if the message is well-formed.
 */
export function validateMessage(msg) {
  if (!msg || typeof msg !== "object") return false;
  if (typeof msg.action !== "string") return false;
  return KNOWN_ACTIONS.has(msg.action);
}

/**
 * Build a query message for searching logins by hostname.
 *
 * @param {string} hostname - The hostname to search.
 * @returns {object}
 */
export function buildQuery(hostname) {
  return buildMessage(ACTION_QUERY, { hostname });
}

/**
 * Build a get_fields message for requesting decrypted field values.
 *
 * @param {string} id - The item ID.
 * @param {string[]} fields - The field names to decrypt.
 * @returns {object}
 */
export function buildGetFields(id, fields) {
  return buildMessage(ACTION_GET_FIELDS, { id, fields });
}

/**
 * Build a get_state message (popup → background SW).
 *
 * @returns {object}
 */
export function buildGetState() {
  return buildMessage(ACTION_GET_STATE);
}
