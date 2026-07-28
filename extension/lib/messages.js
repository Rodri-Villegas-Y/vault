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
export const ACTION_LIST_AUTHORIZED_SITES = "list_authorized_sites";
export const ACTION_REVOKE_AUTHORIZED_SITE = "revoke_authorized_site";

// Login account protocol constants. Keep these names aligned with the
// frontend/Rust constants even though extension JS cannot share TS/Rust code.
export const PRIMARY_ACCOUNT_ID = "primary";

// ---------------------------------------------------------------------------
// Known actions (for validation)
// ---------------------------------------------------------------------------

const KNOWN_ACTIONS = new Set([
  ACTION_QUERY,
  ACTION_GET_FIELDS,
  ACTION_AUTHORIZE,
  ACTION_PING,
  ACTION_GET_STATE,
  ACTION_LIST_AUTHORIZED_SITES,
  ACTION_REVOKE_AUTHORIZED_SITE,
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
 * Build a query message for searching logins by current page URL.
 *
 * @param {string} hostname - The hostname to search.
 * @returns {object}
 */
export function buildQuery(hostname, url = null, requestId = null) {
  return buildMessage(ACTION_QUERY, {
    hostname,
    ...(url ? { url } : {}),
    ...(requestId ? { request_id: requestId } : {}),
  });
}

/**
 * Build a get_fields message for requesting decrypted field values.
 *
 * @param {string} id - The item ID.
 * @param {string[]} fields - The field names to decrypt.
 * @returns {object}
 */
export function buildGetFields({
  id,
  fields,
  requestId = null,
  url = null,
  hostname = null,
  accountId = null,
}) {
  return buildMessage(ACTION_GET_FIELDS, {
    id,
    fields,
    ...(url ? { url } : {}),
    ...(hostname ? { hostname } : {}),
    ...(requestId ? { request_id: requestId } : {}),
    ...(accountId ? { account_id: accountId } : {}),
  });
}

/**
 * Build a get_state message (popup → background SW).
 *
 * @returns {object}
 */
export function buildGetState() {
  return buildMessage(ACTION_GET_STATE);
}
