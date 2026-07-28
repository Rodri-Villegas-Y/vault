/**
 * Background Service Worker for the Vault browser extension.
 *
 * Responsibilities:
 *  - NM port lifecycle: connect on first query, reconnect on disconnect.
 *  - Message routing: content script → NM host, NM host → content script.
 *  - State management: lock/unlock state, auth token awareness.
 *
 * @module background/service-worker
 */

import { ExtensionState } from "../lib/state-machine.js";
import { buildMessage, buildQuery, buildGetFields } from "../lib/messages.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Native Messaging host application name (must match the NM host manifest). */
const NM_HOST_NAME = "com.vault.app";

/** Reconnect delay in milliseconds. */
const RECONNECT_DELAY_MS = 5000;

/** Auth retry interval in milliseconds — polls after receiving auth_required. */
const AUTH_RETRY_INTERVAL_MS = 2000;

/** Maximum number of auth retry attempts before giving up. */
const AUTH_RETRY_MAX_ATTEMPTS = 30; // 60 seconds total (30 × 2s)

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

/** @type {ExtensionState} */
let extState;

/** @type {chrome.runtime.Port|null} */
let nmPort;

/** Active-tab scoped state shown by the popup and used for auth retry context. */
const tabContexts = new Map();

/** Reconnect timer ID. */
let reconnectTimer = null;

/** Fatal Native Messaging configuration error. Reconnects are disabled until reload. */
let nmFatalError = null;

/** Auth retry state — tracks pending auth per tab/request context. */
let authRetryState = null; // { hostname, url, tabId, attempts, timerId }

/** True after a recoverable NM disconnect until the next successful reconnect. */
let recoveringFromDisconnect = false;

let nextRequestId = 1;

const diagnostics = {
  nmConnectFailures: 0,
  nmSendFailures: 0,
  nmDisconnects: 0,
  requestScopedErrors: 0,
  unknownQueryResults: 0,
  unknownGetFieldsResults: 0,
  unknownAuthResults: 0,
  authRetryTimeouts: 0,
};

// ---------------------------------------------------------------------------
// Public API (exported for testing)
// ---------------------------------------------------------------------------

/**
 * Initialize the state machine. Called on module load or service worker start.
 */
export function init() {
  if (!extState) {
    extState = new ExtensionState();
  }
}

/**
 * Connect to the Native Messaging host.
 *
 * @returns {chrome.runtime.Port} The connected port.
 */
export function connectNmPort() {
  if (nmFatalError) {
    console.error("[Vault SW] NM connection disabled:", nmFatalError);
    return null;
  }

  try {
    nmPort = chrome.runtime.connectNative(NM_HOST_NAME);

    nmPort.onMessage.addListener(handleNmPortMessage);
    nmPort.onDisconnect.addListener(handleNmPortDisconnect);

    // Transition to unlocked when NM connection is established
    init();
    extState.transition("nm_connected");

    if (recoveringFromDisconnect) {
      recoveringFromDisconnect = false;
      broadcastToContentScripts({
        action: "state_changed",
        state: "unlocked",
      });
    }

    return nmPort;
  } catch (error) {
    console.error("[Vault SW] Failed to connect NM port:", error);
    diagnostics.nmConnectFailures += 1;
    return null;
  }
}

export function getDiagnostics() {
  return { ...diagnostics };
}

/**
 * Handle incoming messages from content scripts or the popup.
 *
 * @param {object} message - The message received.
 * @param {chrome.runtime.MessageSender} sender - Message sender info.
 * @param {function} sendResponse - Callback to send a response.
 */
export function handleMessage(message, sender, sendResponse) {
  init();

  const { action } = message;
  const tabId = sender?.tab?.id;

  switch (action) {
    case "query": {
      // Content script is querying for matching logins
      const hostname = message.hostname;
      const url = message.url || null;
      console.log("[Vault SW] Querying logins", {
        hostname,
        currentUrl: safeUrlForLog(url),
      });
      if (tabId !== undefined) {
        tabContexts.set(tabId, {
          hostname,
          url,
          requestId: null,
          authorized: false,
          matches: [],
        });
      }
      const requestId = createRequestId();
      const formContextId = message.form_context_id || null;
      forwardToNmHost(
        buildQuery(hostname, url, requestId),
        tabId,
        sendResponse,
        { requestId, kind: "query", hostname, url, formContextId }
      );
      break;
    }

    case "get_fields": {
      // Content script requests decrypted field values
      const context = tabId !== undefined ? tabContexts.get(tabId) : null;
      const url = message.url || context?.url || null;
      const hostname = message.hostname || context?.hostname || null;
      if (!url || !hostname) {
        sendResponse({
          action: "error",
          message: "Missing current site context for credential fields",
        });
        break;
      }
      const requestId = createRequestId();
      const accountId = message.account_id || null;
      forwardToNmHost(
        buildGetFields({
          id: message.id,
          fields: message.fields,
          requestId,
          url,
          hostname,
          accountId,
        }),
        tabId,
        sendResponse,
        { requestId, kind: "get_fields", hostname, url, accountId }
      );
      break;
    }

    case "get_state": {
      // Popup is requesting current state
      init();
      const stateTabId = message.tabId ?? tabId;
      const context = stateTabId !== undefined ? tabContexts.get(stateTabId) : null;
      sendResponse({
        state: extState.getState(),
        hostname: context?.hostname,
        url: context?.url,
        authorized: context?.authorized === true,
        matches: context?.matches || [],
        locked: extState.isLocked(),
      });
      break;
    }

    case "ping": {
      sendResponse({ action: "pong", state: extState.getState() });
      break;
    }

    default: {
      sendResponse({
        action: "error",
        message: `Unknown action: ${action}`,
      });
    }
  }

  // Return true to keep sendResponse callback alive for async responses.
  return true;
}

/**
 * Forward a message to the NM host, connecting/reconnecting if needed.
 *
 * @param {object} message - JSON message to send.
 * @param {number} tabId - The originating tab ID for routing the response.
 * @param {function} sendResponse - Callback to send response back to sender.
 * @param {object} requestContext - Context used to route the NM response safely.
 */
export function forwardToNmHost(message, tabId, sendResponse, requestContext = {}) {
  if (nmFatalError) {
    sendRequestScopedError(sendResponse, requestContext, "Native Messaging host unavailable", nmFatalError);
    return;
  }

  // Connect NM port if not already connected
  if (!nmPort) {
    connectNmPort();
  }

  if (nmPort) {
    try {
      nmPort.postMessage(message);
      // Store the sendResponse callback for later routing
      if (requestContext.requestId) {
        _pendingResponses.set(requestContext.requestId, {
          tabId,
          sendResponse,
          ...requestContext,
        });
      }
    } catch (error) {
      console.error("[Vault SW] Failed to send message to NM host:", error);
      diagnostics.nmSendFailures += 1;
      if (sendResponse) {
        sendResponse({
          action: "error",
          message: "NM host communication error",
        });
      }
    }
  } else {
    sendRequestScopedError(
      sendResponse,
      requestContext,
      "Native Messaging host unavailable",
      "Unable to connect to the native host"
    );
  }
}

/**
 * Handle a message received from the NM host.
 *
 * @param {object} response - JSON response from the NM host.
 */
export function handleNmPortMessage(response) {
  // Route the response back to the originating content script tab
  // The NM host response includes the action type for routing

  if (!response || !response.action) return;

  // Broadcast to all tabs or route to specific tab based on action
  switch (response.action) {
    case "query_result": {
      const pending = takePendingResponse(response, "query");
      const items = Array.isArray(response.items) ? response.items : [];
      if (response.request_id && !pending) {
        diagnostics.unknownQueryResults += 1;
        console.warn("[Vault SW] Ignoring query_result for unknown request_id", {
          count: items.length,
        });
        break;
      }
      console.log("[Vault SW] Query result", {
        hostname: pending?.hostname,
        currentUrl: safeUrlForLog(pending?.url),
        count: items.length,
      });
      if (pending?.tabId !== undefined) {
        updateTabContext(pending.tabId, {
          hostname: pending.hostname,
          url: pending.url || null,
          authorized: items.length > 0,
          matches: items,
          requestId: response.request_id || pending.requestId,
        });
      }
      if (items.length > 0 || response.authorized === true) {
        stopAuthRetry();
      }
      routeResponseToOriginatingTab(response, pending);
      break;
    }

    case "get_fields_result": {
      // Route field values to the requesting content script
      const pending = takePendingResponse(response, "get_fields");
      if (response.request_id && !pending) {
        diagnostics.unknownGetFieldsResults += 1;
        console.warn("[Vault SW] Ignoring get_fields_result for unknown request_id");
        break;
      }
      if (pending?.sendResponse) {
        pending.sendResponse(response);
        break;
      }
      routeMessageToTab(pending?.tabId, {
        action: "fill_credentials",
        fields: response.fields,
      });
      break;
    }

    case "auth_result": {
      const pending = takePendingResponse(response, "query");
      if (response.request_id && !pending) {
        diagnostics.unknownAuthResults += 1;
        console.warn("[Vault SW] Ignoring auth_result for unknown request_id");
        break;
      }
      if (pending?.tabId !== undefined) {
        updateTabContext(pending.tabId, {
          hostname: pending.hostname,
          url: pending.url || null,
          authorized: response.authorized === true,
        });
      }
      if (!response.authorized) {
        routeResponseToOriginatingTab(response, pending);

        // Emit auth_required state to content scripts
        routeMessageToTab(pending?.tabId, {
          action: "state_changed",
          state: "auth_required",
        });

        // Start auth retry polling if we have a pending hostname
        if (pending?.hostname && !authRetryState) {
          startAuthRetry(
            pending.hostname,
            pending.url || null,
            pending.tabId,
            pending.formContextId || null
          );
        }
      } else {
        // Auth succeeded — stop retry and process queued requests
        const retryContext = authRetryState;
        stopAuthRetry();

        // Re-query the same tab/request context that required authorization.
        const context = pending?.hostname ? pending : retryContext;
        if (context?.hostname) {
          handleMessage(
            {
              action: "query",
              hostname: context.hostname,
              url: context.url || null,
              form_context_id: context.formContextId || null,
            },
            { tab: { id: context.tabId } },
            undefined
          );
        }
      }
      break;
    }

    case "error": {
      if (response.request_id) {
        const pending = takePendingResponse(response);
        routeResponseToOriginatingTab(response, pending);
        break;
      }

      // Legacy NM errors did not include request_id, so keep the previous safe
      // global notification behavior only for non-request-scoped errors.
      broadcastToContentScripts(response);
      break;
    }

    case "pong":
    default: {
      // Forward to all content scripts
      broadcastToContentScripts(response);
      break;
    }
  }
}

/**
 * Handle NM port disconnection.
 */
export function handleNmPortDisconnect() {
  const lastError = chrome.runtime?.lastError?.message || "";
  console.warn("[Vault SW] NM port disconnected", lastError);
  diagnostics.nmDisconnects += 1;

  if (lastError.toLowerCase().includes("forbidden")) {
    nmFatalError = lastError;
    console.error(
      "[Vault SW] Native Messaging host is forbidden. Re-register com.vault.app with the current extension ID."
    );
  }

  if (nmPort) {
    nmPort.onMessage.removeListener(handleNmPortMessage);
    nmPort.onDisconnect.removeListener(handleNmPortDisconnect);
    nmPort = null;
  }

  // Transition to locked state
  init();
  extState.transition("nm_disconnected");

  // Broadcast locked state to all content scripts
  broadcastToContentScripts({
    action: "state_changed",
    state: "locked",
  });

  // Complete pending response callbacks with request-scoped errors.
  failPendingResponses(
    nmFatalError ? "Native Messaging host fatal error" : "Native Messaging host disconnected",
    nmFatalError || lastError || "Native host disconnected before the request completed"
  );

  // Clear pending response callbacks
  _pendingResponses.clear();

  // Schedule reconnection only for recoverable errors. "Forbidden" means the
  // native host manifest does not allow this extension ID, so reconnect loops
  // will never recover until the registry/manifest is fixed.
  if (!nmFatalError) {
    recoveringFromDisconnect = true;
    scheduleReconnect();
  }
}

// ---------------------------------------------------------------------------
// Auth retry helpers (Slice G)
// ---------------------------------------------------------------------------

/**
 * Start polling for authorization. The extension received `auth_required`
 * when querying for a hostname. This polls the NM host every
 * `AUTH_RETRY_INTERVAL_MS` until the user authorizes in the vault app.
 *
 * @param {string} hostname - The domain awaiting authorization.
 */
export function startAuthRetry(hostname, url = null, tabId = undefined, formContextId = null) {
  stopAuthRetry();

  authRetryState = {
    hostname,
    url,
    tabId,
    formContextId,
    attempts: 0,
    timerId: null,
  };

  scheduleAuthRetry();
}

/**
 * Schedule the next auth retry attempt. Called recursively until auth
 * succeeds or max attempts are reached.
 */
function scheduleAuthRetry() {
  if (!authRetryState) return;

  authRetryState.timerId = setTimeout(() => {
    if (!authRetryState) return;

    authRetryState.attempts += 1;

    if (authRetryState.attempts >= AUTH_RETRY_MAX_ATTEMPTS) {
      const timeoutContext = authRetryState;
      console.warn("[Vault SW] Auth retry max attempts reached for", timeoutContext.hostname);
      diagnostics.authRetryTimeouts += 1;
      if (timeoutContext.tabId !== undefined) {
        updateTabContext(timeoutContext.tabId, {
          hostname: timeoutContext.hostname,
          url: timeoutContext.url || null,
          authorized: false,
        });
      }
      routeMessageToTab(timeoutContext.tabId, {
        action: "state_changed",
        state: "auth_timeout",
      });
      stopAuthRetry();
      return;
    }

    // Re-send query to check if auth was granted
    const { hostname, url, tabId, formContextId } = authRetryState;
    if (!nmPort) {
      connectNmPort();
    }

    if (nmPort) {
      try {
        const requestId = createRequestId();
        _pendingResponses.set(requestId, {
          tabId,
          kind: "query",
          hostname,
          url,
          formContextId,
        });
        nmPort.postMessage(buildQuery(hostname, url || null, requestId));
        // Schedule next attempt (even if this one might succeed,
        // the response handler will stop the retry)
        scheduleAuthRetry();
      } catch (error) {
        console.error("[Vault SW] Auth retry failed:", error);
        scheduleAuthRetry();
      }
    } else {
      scheduleAuthRetry();
    }
  }, AUTH_RETRY_INTERVAL_MS);
}

/**
 * Stop the auth retry polling and clean up state.
 */
export function stopAuthRetry() {
  if (authRetryState?.timerId !== null && authRetryState?.timerId !== undefined) {
    clearTimeout(authRetryState.timerId);
  }
  authRetryState = null;
}

/**
 * Get the current auth retry state (for testing).
 * @returns {object|null}
 */
export function getAuthRetryState() {
  return authRetryState;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Map of tab ID → sendResponse callback for routing NM responses. */
const _pendingResponses = new Map();

function createRequestId() {
  return `req-${Date.now()}-${nextRequestId++}`;
}

function updateTabContext(tabId, patch) {
  if (tabId === undefined) return;
  const previous = tabContexts.get(tabId) || { matches: [], authorized: false };
  tabContexts.set(tabId, { ...previous, ...patch });
}

function safeUrlForLog(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname || "/"}`;
  } catch (_error) {
    return String(url).split(/[?#]/, 1)[0];
  }
}

function takePendingResponse(response, expectedKind) {
  const requestId = response?.request_id;
  if (requestId && _pendingResponses.has(requestId)) {
    const pending = _pendingResponses.get(requestId);
    _pendingResponses.delete(requestId);
    return pending;
  }
  if (requestId) {
    return null;
  }

  // Legacy NM responses did not include request_id; only those responses may
  // fall back to the first pending response of the expected kind.
  for (const [id, pending] of _pendingResponses.entries()) {
    if (!expectedKind || pending.kind === expectedKind) {
      _pendingResponses.delete(id);
      return pending;
    }
  }

  return null;
}

function buildRequestScopedError(requestContext = {}, message, detail) {
  return {
    action: "error",
    request_id: requestContext.requestId,
    message,
    detail,
  };
}

function sendRequestScopedError(sendResponse, requestContext, message, detail) {
  diagnostics.requestScopedErrors += 1;
  if (sendResponse) {
    sendResponse(buildRequestScopedError(requestContext, message, detail));
  }
}

function failPendingResponses(message, detail) {
  for (const [requestId, pending] of _pendingResponses.entries()) {
    diagnostics.requestScopedErrors += 1;
    pending.sendResponse?.(
      buildRequestScopedError({ ...pending, requestId }, message, detail)
    );
  }
  _pendingResponses.clear();
}

function routeResponseToOriginatingTab(response, pending) {
  const routedResponse = pending?.formContextId
    ? { ...response, form_context_id: pending.formContextId }
    : response;
  if (pending?.sendResponse) {
    pending.sendResponse(routedResponse);
    return;
  }
  routeMessageToTab(pending?.tabId, routedResponse);
}

function routeMessageToTab(tabId, message) {
  if (tabId === undefined) return;
  if (typeof chrome === "undefined" || !chrome.tabs) return;
  const result = chrome.tabs.sendMessage(tabId, message);
  if (result && typeof result.catch === "function") {
    result.catch(() => {});
  }
}

/**
 * Schedule NM port reconnection after disconnect.
 */
function scheduleReconnect() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
  }

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    console.log("[Vault SW] Attempting NM port reconnection...");
    connectNmPort();
  }, RECONNECT_DELAY_MS);
}

/**
 * Broadcast a message to all open content scripts.
 *
 * @param {object} message - The message to broadcast.
 */
function broadcastToContentScripts(message) {
  if (typeof chrome === "undefined" || !chrome.tabs) return;

  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        const result = chrome.tabs.sendMessage(tab.id, message);
        // If sendMessage returns a Promise (Chrome), suppress errors.
        // In mocked environments it may return undefined — that's fine.
        if (result && typeof result.catch === "function") {
          result.catch(() => {
            // Silently ignore tabs that don't have a content script running
          });
        }
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Service Worker lifecycle
// ---------------------------------------------------------------------------

// Initialize state machine on load
init();

// Listen for messages from content scripts and popup.
if (typeof chrome !== "undefined" && chrome.runtime) {
  chrome.runtime.onMessage.addListener(handleMessage);
}
