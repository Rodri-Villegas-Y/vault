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

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

/** @type {ExtensionState} */
let extState;

/** @type {chrome.runtime.Port|null} */
let nmPort;

/** @type {string|null} */
let currentDomain;

/** Pending messages queued while NM port is disconnected. */
let pendingMessages = [];

/** Reconnect timer ID. */
let reconnectTimer = null;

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
  try {
    nmPort = chrome.runtime.connectNative(NM_HOST_NAME);

    nmPort.onMessage.addListener(handleNmPortMessage);
    nmPort.onDisconnect.addListener(handleNmPortDisconnect);

    // Transition to unlocked when NM connection is established
    init();
    extState.transition("nm_connected");

    // Flush any pending messages
    flushPendingMessages();

    return nmPort;
  } catch (error) {
    console.error("[Vault SW] Failed to connect NM port:", error);
    return null;
  }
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
      currentDomain = message.hostname || currentDomain;
      forwardToNmHost(buildQuery(message.hostname), tabId, sendResponse);
      break;
    }

    case "get_fields": {
      // Content script requests decrypted field values
      forwardToNmHost(
        buildGetFields(message.id, message.fields),
        tabId,
        sendResponse
      );
      break;
    }

    case "get_state": {
      // Popup is requesting current state
      init();
      sendResponse({
        state: extState.getState(),
        hostname: currentDomain,
        matches: [],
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
 */
export function forwardToNmHost(message, tabId, sendResponse) {
  // Connect NM port if not already connected
  if (!nmPort) {
    connectNmPort();
  }

  if (nmPort) {
    try {
      nmPort.postMessage(message);
      // Store the sendResponse callback for later routing
      if (tabId !== undefined && sendResponse) {
        _pendingResponses.set(tabId, sendResponse);
      }
    } catch (error) {
      console.error("[Vault SW] Failed to send message to NM host:", error);
      if (sendResponse) {
        sendResponse({
          action: "error",
          message: "NM host communication error",
        });
      }
    }
  } else {
    // Queue the message for when NM port reconnects
    pendingMessages.push({ message, tabId, sendResponse });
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
      // Route query results to content scripts on the matching domain
      broadcastToContentScripts(response);
      break;
    }

    case "get_fields_result": {
      // Route field values to the requesting content script
      broadcastToContentScripts({
        action: "fill_credentials",
        fields: response.fields,
      });
      break;
    }

    case "auth_result": {
      if (!response.authorized) {
        broadcastToContentScripts({
          action: "state_changed",
          state: "auth_required",
        });
      }
      break;
    }

    case "pong":
    case "error":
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
  console.warn("[Vault SW] NM port disconnected");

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

  // Clear pending response callbacks
  _pendingResponses.clear();

  // Schedule reconnection
  scheduleReconnect();
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Map of tab ID → sendResponse callback for routing NM responses. */
const _pendingResponses = new Map();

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
 * Flush messages queued while NM port was disconnected.
 */
function flushPendingMessages() {
  if (pendingMessages.length === 0) return;

  const messages = [...pendingMessages];
  pendingMessages = [];

  for (const { message, tabId, sendResponse } of messages) {
    forwardToNmHost(message, tabId, sendResponse);
  }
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
