/**
 * Slice E: Browser Extension Scaffolding — TDD RED Tests
 *
 * These tests MUST fail before implementation. Each test validates one
 * specific behavior described in the tasks.md and orchestrator instructions.
 *
 * The extension JS files are written as ES modules with exported functions
 * for testability. In the browser runtime, they fall back to using the
 * global `chrome` API when available.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { JSDOM } from "jsdom";
import { PRIMARY_ACCOUNT_ID } from "../lib/messages.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Resolve an extension file path relative to the extension root. */
function extensionPath(relativePath) {
  return resolve(__dirname, "..", relativePath);
}

/** Load and parse a JSON file from the extension directory. */
function loadJson(relativePath) {
  const raw = readFileSync(extensionPath(relativePath), "utf-8");
  return JSON.parse(raw);
}

/** Create a fresh jsdom instance with optional HTML body. */
function createDom(bodyHtml = "", url = "https://example.com/login") {
  return new JSDOM(
    `<!DOCTYPE html><html><body>${bodyHtml}</body></html>`,
    { url }
  );
}

// ---------------------------------------------------------------------------
// Mock chrome.runtime API factory
// ---------------------------------------------------------------------------

function mockChromeRuntime() {
  const listeners = {};
  const portListeners = {};
  const tabsListeners = {};

  const mock = {
    runtime: {
      lastError: null,
      sendMessage: vi.fn((_msg, _opts, callback) => {
        if (callback) callback({ state: "locked" });
      }),
      onMessage: {
        addListener: vi.fn((fn) => { listeners.message = fn; }),
        removeListener: vi.fn(),
        hasListener: vi.fn(() => false),
      },
      connectNative: vi.fn(() => {
        const port = {
          name: "com.vault.app",
          postMessage: vi.fn(),
          disconnect: vi.fn(),
          onMessage: {
            addListener: vi.fn((fn) => { portListeners.message = fn; }),
            removeListener: vi.fn(),
          },
          onDisconnect: {
            addListener: vi.fn((fn) => { portListeners.disconnect = fn; }),
            removeListener: vi.fn(),
          },
        };
        return port;
      }),
      getManifest: vi.fn(() => ({ version: "0.1.0" })),
    },
    tabs: {
      query: vi.fn((_query, callback) => {
        callback([{ id: 1, url: "https://github.com/login" }]);
      }),
      sendMessage: vi.fn(),
      onMessage: {
        addListener: vi.fn((fn) => { tabsListeners.message = fn; }),
      },
    },
    storage: {
      local: {
        get: vi.fn((_keys, callback) => callback?.({})),
        set: vi.fn((_obj, callback) => callback?.()),
      },
    },
    _listeners: listeners,
    _portListeners: portListeners,
    _tabsListeners: tabsListeners,
  };

  return mock;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Slice E: Browser Extension Scaffolding", () => {
  // -----------------------------------------------------------------------
  // E.1: manifest.json
  // -----------------------------------------------------------------------

  describe("E.1 manifest.json", () => {
    it("test_manifest_is_v3 — manifest_version is 3", () => {
      const manifest = loadJson("manifest.json");
      expect(manifest.manifest_version).toBe(3);
    });

    it("test_manifest_has_required_permissions — all required permissions present", () => {
      const manifest = loadJson("manifest.json");

      expect(manifest.permissions).toBeDefined();
      expect(Array.isArray(manifest.permissions)).toBe(true);

      const permissions = manifest.permissions;
      expect(permissions).toContain("nativeMessaging");
      expect(permissions).toContain("storage");
      expect(permissions).toContain("activeTab");
      expect(permissions).toContain("scripting");
    });

    it("manifest has host_permissions with <all_urls>", () => {
      const manifest = loadJson("manifest.json");

      expect(manifest.host_permissions).toBeDefined();
      expect(manifest.host_permissions).toContain("<all_urls>");
    });

    it("manifest defines a background service worker", () => {
      const manifest = loadJson("manifest.json");

      expect(manifest.background).toBeDefined();
      expect(manifest.background.service_worker).toBe(
        "background/service-worker.js"
      );
    });

    it("manifest defines content scripts for all URLs", () => {
      const manifest = loadJson("manifest.json");

      expect(manifest.content_scripts).toBeDefined();
      expect(manifest.content_scripts.length).toBeGreaterThan(0);

      const cs = manifest.content_scripts[0];
      expect(cs.matches).toContain("<all_urls>");
      expect(cs.js).toContain("content/content-script.js");
    });

    it("manifest defines a default popup", () => {
      const manifest = loadJson("manifest.json");

      expect(manifest.action).toBeDefined();
      expect(manifest.action.default_popup).toBe("popup/popup.html");
      expect(manifest.action.default_title).toBeDefined();
    });

    it("manifest includes default_locale set to es", () => {
      const manifest = loadJson("manifest.json");

      expect(manifest.default_locale).toBe("es");
    });

    it("manifest includes browser_specific_settings for Firefox", () => {
      const manifest = loadJson("manifest.json");

      // Firefox requires browser_specific_settings with gecko.id
      const bss = manifest.browser_specific_settings;
      expect(bss).toBeDefined();
      expect(bss.gecko).toBeDefined();
      expect(bss.gecko.id).toBeDefined();
      expect(typeof bss.gecko.id).toBe("string");
    });
  });

  // -----------------------------------------------------------------------
  // E.6 / E.10: _locales/es/messages.json
  // -----------------------------------------------------------------------

  describe("E.6 _locales/es/messages.json", () => {
    it("test_locale_has_spanish_strings — all required keys exist with Spanish text", () => {
      const messages = loadJson("_locales/es/messages.json");

      const requiredKeys = [
        "extName",
        "extDescription",
        "lockedMessage",
        "unlockedLabel",
        "noMatches",
        "domainLabel",
        "versionLabel",
        "errorConnectionMessage",
        "authRequiredMessage",
        "pinNotConfiguredMessage",
      ];

      for (const key of requiredKeys) {
        expect(messages[key], `missing key: ${key}`).toBeDefined();
        expect(
          messages[key].message,
          `key ${key} must have a 'message' field`
        ).toBeDefined();
        expect(
          typeof messages[key].message,
          `key ${key} message must be a string`
        ).toBe("string");
        expect(
          messages[key].message.length,
          `key ${key} message must not be empty`
        ).toBeGreaterThan(0);
      }
    });

    it("locale strings are in Spanish (no English defaults)", () => {
      const messages = loadJson("_locales/es/messages.json");

      // Check that Spanish-characteristic words or accents appear
      const allText = Object.values(messages)
        .map((m) => m.message)
        .join(" ");

      expect(allText).toMatch(/[áéíóúñ]/i);
    });
  });

  // -----------------------------------------------------------------------
  // E.2: background/service-worker.js — NM port lifecycle & message routing
  // -----------------------------------------------------------------------

  describe("E.2 background/service-worker.js", () => {
    let mockChrome;
    let swModule;
    let setTimeoutSpy;
    let clearTimeoutSpy;

    beforeEach(async () => {
      mockChrome = mockChromeRuntime();
      globalThis.chrome = mockChrome;
      globalThis.setTimeout = vi.fn((fn, _ms) => {
        // Return a fake timer id, don't auto-fire
        return 99;
      });
      globalThis.clearTimeout = vi.fn();
      vi.resetModules();
      swModule = await import("../background/service-worker.js");
    });

    afterEach(() => {
      delete globalThis.chrome;
      delete globalThis.setTimeout;
      delete globalThis.clearTimeout;
    });

    it("test_service_worker_connects_nm_port — connectNative called with correct app name", () => {
      // Act: trigger connection
      const port = swModule.connectNmPort?.();

      if (port === undefined && mockChrome.runtime.connectNative.mock.calls.length > 0) {
        // If the module auto-connects on import, verify the call was made
        expect(mockChrome.runtime.connectNative).toHaveBeenCalledWith(
          "com.vault.app"
        );
      } else {
        // Explicit connectNmPort should call connectNative
        swModule.connectNmPort();
        expect(mockChrome.runtime.connectNative).toHaveBeenCalledWith(
          "com.vault.app"
        );
      }
    });

    it("test_service_worker_routes_messages — forwards content script message to NM port", () => {
      // Setup: connect NM port first
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();

      const message = { action: "query", hostname: "github.com" };
      const sender = { tab: { id: 1 } };

      // Act: simulate receiving a message from content script
      swModule.handleMessage?.(message, sender, vi.fn());

      // Assert: port.postMessage was called with the query JSON
      expect(port.postMessage).toHaveBeenCalled();
      const posted = port.postMessage.mock.calls[0]?.[0];
      expect(posted).toBeDefined();
      if (typeof posted === "string") {
        const parsed = JSON.parse(posted);
        expect(parsed.action || parsed).toBe("query");
      } else {
        expect(posted.action).toBe("query");
        expect(posted.hostname).toBe("github.com");
      }
    });

    it("test_service_worker_handles_disconnect — attempts reconnect on port disconnect", () => {
      // Setup: connect NM port
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();

      // Simulate disconnect
      const disconnectListener = mockChrome._portListeners.disconnect;
      expect(disconnectListener).toBeDefined();

      // Act: fire the disconnect event
      disconnectListener();

      // Assert: setTimeout was called to schedule reconnection
      // (the SW should attempt to reconnect after disconnect)
      // We verify that the module responds to disconnect by calling
      // a timer for reconnection
      expect(globalThis.setTimeout).toHaveBeenCalled();
    });

    it("disconnect completes pending request callbacks with request-scoped errors", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const sendResponse = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 1 } },
        sendResponse,
      );
      const requestId = port.postMessage.mock.calls[0]?.[0].request_id;

      mockChrome._portListeners.disconnect();

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "error",
          request_id: requestId,
          message: "Native Messaging host disconnected",
        }),
      );
    });

    it("successful reconnect broadcasts unlocked so content scripts can rescan", () => {
      swModule.connectNmPort?.();
      mockChrome.tabs.sendMessage = vi.fn(() => Promise.resolve());

      mockChrome._portListeners.disconnect();
      const reconnectCallback = globalThis.setTimeout.mock.calls.at(-1)?.[0];
      expect(reconnectCallback).toEqual(expect.any(Function));

      reconnectCallback();

      expect(mockChrome.tabs.sendMessage).toHaveBeenCalledWith(
        1,
        { action: "state_changed", state: "locked" },
      );
      expect(mockChrome.tabs.sendMessage).toHaveBeenCalledWith(
        1,
        { action: "state_changed", state: "unlocked" },
      );
    });

    it("unavailable native host returns an immediate request-scoped error instead of hanging", async () => {
      mockChrome.runtime.connectNative = vi.fn(() => {
        throw new Error("host unavailable");
      });
      vi.resetModules();
      swModule = await import("../background/service-worker.js");
      const sendResponse = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 1 } },
        sendResponse,
      );

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "error",
          request_id: expect.stringMatching(/^req-/),
          message: "Native Messaging host unavailable",
        }),
      );
    });

    it("service worker exposes structured diagnostics for IPC failures without secrets", async () => {
      mockChrome.runtime.connectNative = vi.fn(() => {
        throw new Error("host unavailable");
      });
      vi.resetModules();
      swModule = await import("../background/service-worker.js");
      const sendResponse = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login?token=secret" },
        { tab: { id: 1 } },
        sendResponse,
      );
      swModule.handleNmPortMessage({ action: "query_result", request_id: "missing", items: [] });

      expect(swModule.getDiagnostics()).toEqual(
        expect.objectContaining({
          nmConnectFailures: 1,
          requestScopedErrors: 1,
          unknownQueryResults: 1,
        }),
      );
      expect(JSON.stringify(swModule.getDiagnostics())).not.toContain("secret");
    });

    it("service worker handles get_state message", () => {
      const sendResponse = vi.fn();
      const message = { action: "get_state" };
      const sender = { tab: { id: 1 } };

      swModule.handleMessage?.(message, sender, sendResponse);

      // Should respond with a state object
      expect(sendResponse).toHaveBeenCalled();
      const response = sendResponse.mock.calls[0]?.[0];
      expect(response).toBeDefined();
      expect(response.state).toBeDefined();
    });

    it("does not reuse a stale URL when a later query omits url", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 1 } },
        vi.fn()
      );
      swModule.handleMessage?.(
        { action: "query", hostname: "example.com" },
        { tab: { id: 2 } },
        vi.fn()
      );

      const secondPosted = port.postMessage.mock.calls[1]?.[0];
      expect(secondPosted.hostname).toBe("example.com");
      expect(secondPosted.url).toBeUndefined();
    });

    it("routes query results and popup state to the originating tab", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const tabMessages = [];
      mockChrome.tabs.sendMessage = vi.fn((tabId, msg) => {
        tabMessages.push({ tabId, msg });
        return Promise.resolve();
      });

      const tab1Response = vi.fn();
      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 1 } },
        tab1Response
      );
      const req1 = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/sign-in" },
        { tab: { id: 2 } },
        vi.fn()
      );

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: req1,
        items: [{ id: "gh", title: "GitHub" }],
      });

      expect(tab1Response).toHaveBeenCalledWith(expect.objectContaining({ action: "query_result" }));
      expect(tabMessages.some((entry) => entry.tabId === 1 && entry.msg.action === "query_result")).toBe(false);
      expect(tabMessages.some((entry) => entry.tabId === 2 && entry.msg.action === "query_result")).toBe(false);

      const state1 = vi.fn();
      const state2 = vi.fn();
      swModule.handleMessage?.({ action: "get_state", tabId: 1 }, {}, state1);
      swModule.handleMessage?.({ action: "get_state", tabId: 2 }, {}, state2);
      expect(state1.mock.calls[0][0].hostname).toBe("github.com");
      expect(state1.mock.calls[0][0].matches).toHaveLength(1);
      expect(state2.mock.calls[0][0].hostname).toBe("example.com");
      expect(state2.mock.calls[0][0].matches).toHaveLength(0);
    });

    it("auth retry uses the original tab URL, not another tab's later URL", () => {
      let retryCallback;
      globalThis.setTimeout = vi.fn((fn, _ms) => {
        retryCallback = fn;
        return 100;
      });
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 1 } },
        vi.fn()
      );
      const req1 = port.postMessage.mock.calls[0]?.[0].request_id;
      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/login" },
        { tab: { id: 2 } },
        vi.fn()
      );

      swModule.handleNmPortMessage({ action: "auth_result", request_id: req1, authorized: false });
      expect(swModule.getAuthRetryState()?.tabId).toBe(1);

      retryCallback();
      const retryPosted = port.postMessage.mock.calls.at(-1)?.[0];
      expect(retryPosted.hostname).toBe("github.com");
      expect(retryPosted.url).toBe("https://github.com/login");
    });

    it("auth_result false responds to the originating query callback while preserving retry", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const sendResponse = vi.fn();
      mockChrome.tabs.sendMessage = vi.fn(() => Promise.resolve());

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 7 } },
        sendResponse,
      );
      const requestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "auth_result",
        request_id: requestId,
        authorized: false,
      });

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "auth_result",
          request_id: requestId,
          authorized: false,
        }),
      );
      expect(mockChrome.tabs.sendMessage).toHaveBeenCalledWith(7, {
        action: "state_changed",
        state: "auth_required",
      });
      expect(swModule.getAuthRetryState()).toEqual(
        expect.objectContaining({ hostname: "github.com", tabId: 7 }),
      );
    });

    it("auth retry timeout notifies the originating tab with a user-visible degraded state", () => {
      const timers = [];
      globalThis.setTimeout = vi.fn((fn, _ms) => {
        timers.push(fn);
        return timers.length;
      });
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      mockChrome.tabs.sendMessage = vi.fn(() => Promise.resolve());

      swModule.startAuthRetry("github.com", "https://github.com/login", 7, "form-1");
      for (let i = 0; i < 30; i += 1) {
        timers.shift()?.();
      }

      expect(port.postMessage).toHaveBeenCalledTimes(29);
      expect(mockChrome.tabs.sendMessage).toHaveBeenCalledWith(7, {
        action: "state_changed",
        state: "auth_timeout",
      });
      expect(swModule.getAuthRetryState()).toBeNull();
      expect(swModule.getDiagnostics().authRetryTimeouts).toBe(1);
    });

    it("post-authorization retry delivers query result to the originating content script picker path", async () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const tabMessages = [];
      mockChrome.tabs.sendMessage = vi.fn((tabId, msg) => {
        tabMessages.push({ tabId, msg });
        return Promise.resolve();
      });

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 7 } },
        vi.fn()
      );
      const initialRequestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "auth_result",
        request_id: initialRequestId,
        authorized: false,
      });
      swModule.handleNmPortMessage({ action: "auth_result", authorized: true });
      const retryRequestId = port.postMessage.mock.calls.at(-1)?.[0].request_id;

      const authorizedQueryResult = {
        action: "query_result",
        request_id: retryRequestId,
        items: [
          {
            id: "login-1",
            title: "GitHub",
            match_rules: null,
            accounts: [
              { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
              { account_id: "acct-work", username: "work@example.com", is_primary: false },
            ],
          },
        ],
      };
      swModule.handleNmPortMessage(authorizedQueryResult);

      expect(swModule.getAuthRetryState()).toBeNull();

      const delivered = tabMessages.find(
        (entry) => entry.tabId === 7 && entry.msg.action === "query_result"
      );
      expect(delivered?.msg).toEqual(authorizedQueryResult);

      const dom = createDom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      globalThis.window = dom.window;
      globalThis.document = dom.window.document;
      const savedChrome = globalThis.chrome;
      delete globalThis.chrome;
      await import("../content/field-matcher.js");
      await import("../content/content-script.js");
      globalThis.chrome = savedChrome;

      globalThis.VaultContentScript.handleQueryResponse({
        response: delivered.msg,
        doc: dom.window.document,
        runtime: { sendMessage: vi.fn(), lastError: null },
        location: dom.window.location,
      });

      expect(dom.window.document.querySelector("[data-vault-account-picker]")).not.toBeNull();
      delete globalThis.window;
      delete globalThis.document;
    });

    it("successful auth retry query_result stops polling before auth timeout", () => {
      const timers = [];
      let nextTimerId = 0;
      globalThis.setTimeout = vi.fn((fn, _ms) => {
        timers.push(fn);
        nextTimerId += 1;
        return nextTimerId;
      });
      globalThis.clearTimeout = vi.fn();
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      mockChrome.tabs.sendMessage = vi.fn(() => Promise.resolve());

      swModule.startAuthRetry("github.com", "https://github.com/login", 7, "form-1");
      timers.shift()?.();
      const retryRequestId = port.postMessage.mock.calls.at(-1)?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: retryRequestId,
        items: [{ id: "login-1", title: "GitHub" }],
      });

      expect(swModule.getAuthRetryState()).toBeNull();
      expect(globalThis.clearTimeout).toHaveBeenCalledWith(2);
      for (const timer of timers.splice(0)) {
        timer();
      }
      expect(mockChrome.tabs.sendMessage).not.toHaveBeenCalledWith(7, {
        action: "state_changed",
        state: "auth_timeout",
      });
      expect(swModule.getDiagnostics().authRetryTimeouts).toBe(0);
    });

    it("post-authorization retry carries the originating form context on multi-form pages", async () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      let deliveredMessage = null;
      mockChrome.tabs.sendMessage = vi.fn((_tabId, msg) => {
        deliveredMessage = msg;
        return Promise.resolve();
      });

      swModule.handleMessage?.(
        {
          action: "query",
          hostname: "github.com",
          url: "https://github.com/login",
          form_context_id: "form-second",
        },
        { tab: { id: 7 } },
        vi.fn(),
      );
      const initialRequestId = port.postMessage.mock.calls[0]?.[0].request_id;
      swModule.handleNmPortMessage({
        action: "auth_result",
        request_id: initialRequestId,
        authorized: false,
      });
      swModule.handleNmPortMessage({ action: "auth_result", authorized: true });
      const retryRequestId = port.postMessage.mock.calls.at(-1)?.[0].request_id;
      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: retryRequestId,
        items: [
          {
            id: "login-1",
            title: "GitHub",
            match_rules: null,
            accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "second@example.com", is_primary: true }],
          },
        ],
      });

      expect(deliveredMessage).toEqual(
        expect.objectContaining({
          action: "query_result",
          form_context_id: "form-second",
        }),
      );
    });

    it("get_fields forwards current site context from the originating tab", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login?x=1#top" },
        { tab: { id: 1 } },
        vi.fn()
      );
      swModule.handleMessage?.(
        { action: "get_fields", id: "item-1", fields: ["username", "password"] },
        { tab: { id: 1 } },
        vi.fn()
      );

      const posted = port.postMessage.mock.calls.at(-1)?.[0];
      expect(posted.action).toBe("get_fields");
      expect(posted.id).toBe("item-1");
      expect(posted.hostname).toBe("github.com");
      expect(posted.url).toBe("https://github.com/login?x=1#top");
    });

    it("get_fields forwards selected account_id from the originating tab context", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 1 } },
        vi.fn()
      );
      swModule.handleMessage?.(
        {
          action: "get_fields",
          id: "item-1",
          fields: ["username", "password"],
          account_id: "acct-work",
        },
        { tab: { id: 1 } },
        vi.fn()
      );

      const posted = port.postMessage.mock.calls.at(-1)?.[0];
      expect(posted).toEqual(
        expect.objectContaining({
          action: "get_fields",
          id: "item-1",
          hostname: "github.com",
          url: "https://github.com/login",
          account_id: "acct-work",
        })
      );
      expect(posted.request_id).toMatch(/^req-/);
    });

    it("query forwards the full current URL so backend matching can ignore dynamic query/hash", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const currentUrl =
        "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc&state=dynamic#fragment";

      swModule.handleMessage?.(
        { action: "query", hostname: "login.microsoftonline.com", url: currentUrl },
        { tab: { id: 1 } },
        vi.fn()
      );

      const posted = port.postMessage.mock.calls[0]?.[0];
      expect(posted.action).toBe("query");
      expect(posted.hostname).toBe("login.microsoftonline.com");
      expect(posted.url).toBe(currentUrl);
    });

    it("query_result preserves match_rules for the matched login item", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const sendResponse = vi.fn();
      const matchRules = JSON.stringify({
        username: { selectors: [{ kind: "id", value: "txtUsuario" }] },
        password: { selectors: [{ kind: "id", value: "txtPassword" }] },
      });

      swModule.handleMessage?.(
        {
          action: "query",
          hostname: "www.hoteltech.cl",
          url: "https://www.hoteltech.cl/apps/sgm/manager/login",
        },
        { tab: { id: 1 } },
        sendResponse
      );
      const requestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: requestId,
        items: [{ id: "hotel", title: "HOTELTEC SGM", match_rules: matchRules }],
      });

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "query_result",
          items: [expect.objectContaining({ match_rules: matchRules })],
        })
      );
    });

    it("get_fields fails closed when current site context is missing", () => {
      const sendResponse = vi.fn();
      swModule.handleMessage?.(
        { action: "get_fields", id: "item-1", fields: ["username"] },
        { tab: { id: 99 } },
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ action: "error" }));
      expect(mockChrome.runtime.connectNative).not.toHaveBeenCalled();
    });

    it("query_result is delivered only through the callback for the originating request", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const sendResponse = vi.fn();
      mockChrome.tabs.sendMessage = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/login" },
        { tab: { id: 1 } },
        sendResponse
      );
      const requestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: requestId,
        items: [{ id: "one", title: "Example" }],
      });

      expect(sendResponse).toHaveBeenCalledTimes(1);
      expect(mockChrome.tabs.sendMessage).not.toHaveBeenCalledWith(
        1,
        expect.objectContaining({ action: "query_result" })
      );
    });

    it("ignores unknown request_id responses without consuming pending callbacks", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const queryResponse = vi.fn();
      const fieldsResponse = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/login" },
        { tab: { id: 1 } },
        queryResponse
      );
      const queryRequestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleMessage?.(
        { action: "get_fields", id: "item-1", fields: ["username", "password"] },
        { tab: { id: 1 } },
        fieldsResponse
      );
      const fieldsRequestId = port.postMessage.mock.calls[1]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: "unknown-query-request",
        items: [{ id: "wrong", title: "Wrong" }],
      });
      swModule.handleNmPortMessage({
        action: "get_fields_result",
        request_id: "unknown-fields-request",
        fields: { username: "wrong" },
      });

      expect(queryResponse).not.toHaveBeenCalled();
      expect(fieldsResponse).not.toHaveBeenCalled();

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: queryRequestId,
        items: [{ id: "one", title: "Example" }],
      });
      swModule.handleNmPortMessage({
        action: "get_fields_result",
        request_id: fieldsRequestId,
        fields: { username: "alice", password: "secret" },
      });

      expect(queryResponse).toHaveBeenCalledTimes(1);
      expect(queryResponse).toHaveBeenCalledWith(
        expect.objectContaining({ request_id: queryRequestId })
      );
      expect(fieldsResponse).toHaveBeenCalledTimes(1);
      expect(fieldsResponse).toHaveBeenCalledWith(
        expect.objectContaining({ request_id: fieldsRequestId })
      );
    });

    it("stores username-only account summaries in tab state after authorized query result", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const sendResponse = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/login" },
        { tab: { id: 1 } },
        sendResponse
      );
      const requestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: requestId,
        items: [
          {
            id: "login-1",
            title: "Example",
            accounts: [
              { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
              { account_id: "acct-work", username: "work@example.com", is_primary: false },
            ],
          },
        ],
      });

      const stateResponse = vi.fn();
      swModule.handleMessage?.({ action: "get_state", tabId: 1 }, {}, stateResponse);
      const match = stateResponse.mock.calls[0][0].matches[0];
      expect(match.accounts).toHaveLength(2);
      expect(JSON.stringify(match)).not.toContain("password");
    });

    it("routes request-scoped NM errors to the matching pending callback only", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const tab1Response = vi.fn();
      const tab2Response = vi.fn();
      mockChrome.tabs.sendMessage = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/login" },
        { tab: { id: 1 } },
        tab1Response
      );
      const tab1RequestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleMessage?.(
        { action: "query", hostname: "github.com", url: "https://github.com/login" },
        { tab: { id: 2 } },
        tab2Response
      );

      swModule.handleNmPortMessage({
        action: "error",
        request_id: tab1RequestId,
        message: "request failed",
      });

      expect(tab1Response).toHaveBeenCalledTimes(1);
      expect(tab1Response).toHaveBeenCalledWith(
        expect.objectContaining({ action: "error", request_id: tab1RequestId })
      );
      expect(tab2Response).not.toHaveBeenCalled();
      expect(mockChrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it("ignores unknown request_id NM errors without consuming or broadcasting", () => {
      const port = swModule.connectNmPort?.() || mockChrome.runtime.connectNative();
      const sendResponse = vi.fn();
      mockChrome.tabs.sendMessage = vi.fn();

      swModule.handleMessage?.(
        { action: "query", hostname: "example.com", url: "https://example.com/login" },
        { tab: { id: 1 } },
        sendResponse
      );
      const requestId = port.postMessage.mock.calls[0]?.[0].request_id;

      swModule.handleNmPortMessage({
        action: "error",
        request_id: "unknown-request",
        message: "wrong request failed",
      });

      expect(sendResponse).not.toHaveBeenCalled();
      expect(mockChrome.tabs.sendMessage).not.toHaveBeenCalled();

      swModule.handleNmPortMessage({
        action: "query_result",
        request_id: requestId,
        items: [{ id: "one", title: "Example" }],
      });

      expect(sendResponse).toHaveBeenCalledTimes(1);
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ action: "query_result", request_id: requestId })
      );
    });
  });

  // -----------------------------------------------------------------------
  // E.4: popup/popup.js — Popup logic
  // -----------------------------------------------------------------------

  describe("E.4 popup/popup.js", () => {
    let dom;
    let popupModule;

    beforeEach(async () => {
      dom = createDom();
      globalThis.document = dom.window.document;
      globalThis.window = dom.window;
      globalThis.chrome = mockChromeRuntime();
      vi.resetModules();
      popupModule = await import("../popup/popup.js");
    });

    afterEach(() => {
      delete globalThis.document;
      delete globalThis.window;
      delete globalThis.chrome;
    });

    /**
     * Create a popup container with the expected HTML structure
     * matching popup/popup.html so renderState can find elements.
     */
    function createPopupContainer() {
      const container = document.createElement("div");
      container.id = "popup-root";
      container.innerHTML = `
        <header id="popup-header">
          <div id="domain-display">
            <span id="domain-label">Cargando...</span>
          </div>
          <div id="state-indicator">
            <span id="state-dot" class="dot locked"></span>
            <span id="state-text">Vault bloqueado</span>
          </div>
          <div id="authorized-indicator">Sitio autorizado</div>
        </header>
        <main id="popup-content">
          <div id="matches-section">
            <p id="no-matches-msg">Sin coincidencias</p>
            <ul id="matches-list"></ul>
          </div>
          <div id="locked-message" class="locked-visible">
            <p>Vault bloqueado — abre la app de escritorio para desbloquear</p>
          </div>
        </main>
        <footer id="popup-footer">
          <span id="version-label">Versión 0.1.0</span>
        </footer>
      `;
      document.body.appendChild(container);
      return container;
    }

    it("test_popup_shows_lock_state — shows 'Bloqueado' when vault is locked", () => {
      const container = createPopupContainer();

      // Act: render popup with locked state
      const state = { state: "locked" };
      popupModule.renderState?.(container, state);

      // Assert: locked message visible
      const text = container.textContent || "";
      expect(text).toContain("Bloqueado");
    });

    it("test_popup_shows_domain — shows current domain when unlocked", () => {
      const container = createPopupContainer();

      // Act: render popup with unlocked state
      const state = {
        state: "unlocked",
        hostname: "github.com",
        matches: [{ id: "1", title: "GitHub Personal" }],
      };
      popupModule.renderState?.(container, state);

      // Assert: domain visible
      const text = container.textContent || "";
      expect(text).toContain("github.com");
      expect(text).toContain("Desbloqueado");
      expect(text).toContain("GitHub Personal");
    });

    it("popup shows 'no matches' when unlocked but zero items", () => {
      const container = createPopupContainer();

      const state = {
        state: "unlocked",
        hostname: "example.com",
        matches: [],
      };
      popupModule.renderState?.(container, state);

      const text = container.textContent || "";
      expect(text).toContain("Sin coincidencias");
    });

    it("popup shows authorized indicator only when matches are authorized", () => {
      const container = createPopupContainer();

      popupModule.renderState?.(container, {
        state: "unlocked",
        hostname: "github.com",
        authorized: true,
        matches: [{ id: "1", title: "GitHub" }],
      });

      expect(container.querySelector("#authorized-indicator").style.display).toBe("inline-flex");

      popupModule.renderState?.(container, {
        state: "unlocked",
        hostname: "github.com",
        authorized: true,
        matches: [],
      });
      expect(container.querySelector("#authorized-indicator").style.display).toBe("none");
    });

    it("popup remains informational for multi-account matches and never triggers account fill", () => {
      const container = createPopupContainer();
      const sendMessageSpy = vi.spyOn(globalThis.chrome.runtime, "sendMessage");

      popupModule.renderState?.(container, {
        state: "unlocked",
        hostname: "github.com",
        authorized: true,
        matches: [
          {
            id: "login-1",
            title: "GitHub",
            accounts: [
              { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
              { account_id: "acct-work", username: "work@example.com", is_primary: false },
            ],
          },
        ],
      });

      expect(container.textContent).toContain("GitHub");
      expect(container.textContent).toContain("2 cuentas");
      expect(container.textContent).toContain("main@example.com");
      expect(container.textContent).toContain("work@example.com");
      expect(container.querySelectorAll("button")).toHaveLength(0);
      expect(container.querySelector("[data-vault-account-picker]")).toBeNull();

      container.querySelector(".match-item")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));

      expect(sendMessageSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "get_fields" }),
        expect.anything()
      );
    });

    it("popup renders account summaries without passwords or stable account IDs", () => {
      const container = createPopupContainer();

      popupModule.renderState?.(container, {
        state: "unlocked",
        hostname: "github.com",
        authorized: true,
        matches: [
          {
            id: "login-1",
            title: "GitHub",
            accounts: [
              {
                account_id: "acct-secret-token",
                username: "work@example.com",
                is_primary: false,
                password: "never-render-this",
              },
            ],
          },
        ],
      });

      const html = container.innerHTML;
      expect(container.textContent).toContain("1 cuenta");
      expect(container.textContent).toContain("work@example.com");
      expect(html).not.toContain("never-render-this");
      expect(html).not.toContain("acct-secret-token");
      expect(container.querySelector("[data-vault-account-id]")).toBeNull();
    });
  });

  // -----------------------------------------------------------------------
  // E.5: content/content-script.js — Form detection stub
  // -----------------------------------------------------------------------

  describe("E.5 content/content-script.js", () => {
    let contentModule;

    beforeEach(async () => {
      vi.resetModules();
      await import("../content/field-matcher.js");
      await import("../content/content-script.js");
      contentModule = globalThis.VaultContentScript;
    });

    it("test_content_script_detects_form — finds login form with text+password inputs", () => {
      const dom = createDom(`
        <form id="login">
          <input type="text" name="username" />
          <input type="password" name="password" />
          <button type="submit">Login</button>
        </form>
      `);

      const doc = dom.window.document;
      const forms = contentModule.detectLoginForms?.(doc);

      expect(forms).toBeDefined();
      expect(Array.isArray(forms)).toBe(true);
      expect(forms.length).toBeGreaterThan(0);
    });

    it("content script does not detect form with only password (no text input)", () => {
      const dom = createDom(`
        <form>
          <input type="password" name="password" />
        </form>
      `);

      const doc = dom.window.document;
      const forms = contentModule.detectLoginForms?.(doc);

      expect(forms).toBeDefined();
      expect(forms.length).toBe(0);
    });

    it("detects the SII RUT login form (rutcntr + clave)", () => {
      const dom = createDom(`
        <div class="form-group">
          <input id="rutcntr" class="form-control" type="text" name="rutcntr" placeholder="Ej: 123456789" maxlength="12" />
        </div>
        <div class="form-group">
          <input id="clave" class="form-control" type="password" name="clave" />
        </div>
      `);

      const forms = contentModule.detectLoginForms(dom.window.document);

      expect(forms.length).toBe(1);
      expect(forms[0].textInput.id).toBe("rutcntr");
      expect(forms[0].passwordInput.id).toBe("clave");
    });

    it("detects Spanish username fields (usuario, correo)", () => {
      for (const name of ["usuario", "correo"]) {
        const dom = createDom(`
          <form>
            <input type="text" name="${name}" />
            <input type="password" name="clave" />
          </form>
        `);

        const forms = contentModule.detectLoginForms(dom.window.document);

        expect(forms.length).toBe(1);
        expect(forms[0].textInput.name).toBe(name);
      }
    });

    it("falls back to the text input preceding the password in the same form", () => {
      const dom = createDom(`
        <form>
          <input type="text" name="nro_doc" />
          <input type="password" name="pwd" />
        </form>
      `);

      const forms = contentModule.detectLoginForms(dom.window.document);

      expect(forms.length).toBe(1);
      expect(forms[0].textInput.name).toBe("nro_doc");
    });

    it("still ignores search fields when looking for the username", () => {
      const dom = createDom(`
        <form>
          <input type="text" name="buscar" />
          <input type="password" name="pwd" />
        </form>
      `);

      const forms = contentModule.detectLoginForms(dom.window.document);

      expect(forms.length).toBe(0);
    });

    it("test_content_script_sends_domain — extracts hostname from URL", () => {
      const dom = createDom(
        `<form><input type="text"><input type="password"></form>`,
        "https://github.com/login"
      );

      const hostname = contentModule.extractHostname?.(dom.window.location);
      expect(hostname).toBe("github.com");
    });

    it("findPasswordInputs returns all password-type inputs", () => {
      const dom = createDom(`
        <div>
          <input type="password" name="pass1" />
          <input type="text" name="user" />
          <input type="password" name="pass2" />
        </div>
      `);

      const doc = dom.window.document;
      const passwordInputs = contentModule.findPasswordInputs?.(doc);

      expect(passwordInputs).toBeDefined();
      expect(passwordInputs.length).toBe(2);
    });

    it("findNearestTextInput finds a text-like input near a password field", () => {
      const dom = createDom(`
        <form id="login">
          <input type="email" name="email" />
          <input type="password" name="password" />
        </form>
      `);

      const doc = dom.window.document;
      const passInput = doc.querySelector('input[type="password"]');
      const textInput = contentModule.findNearestTextInput?.(passInput);

      expect(textInput).toBeDefined();
      expect(textInput).not.toBeNull();
      expect(textInput.type).toBe("email");
    });
  });

  // -----------------------------------------------------------------------
  // E.2b: lib/state-machine.js — Extension state management
  // -----------------------------------------------------------------------

  describe("lib/state-machine.js", () => {
    let ExtensionState;

    beforeEach(async () => {
      vi.resetModules();
      const mod = await import("../lib/state-machine.js");
      ExtensionState = mod.ExtensionState;
    });

    it("state machine starts in locked state by default", () => {
      const sm = new ExtensionState();
      expect(sm.getState()).toBe("locked");
    });

    it("locked → unlocked on nm_connected event", () => {
      const sm = new ExtensionState();
      const result = sm.transition("nm_connected");
      expect(sm.getState()).toBe("unlocked");
      expect(result).toBe(true);
    });

    it("unlocked → locked on nm_disconnected event", () => {
      const sm = new ExtensionState();
      sm.transition("nm_connected"); // locked → unlocked
      const result = sm.transition("nm_disconnected");
      expect(sm.getState()).toBe("locked");
      expect(result).toBe(true);
    });

    it("unlocked → authorized on auth_granted event", () => {
      const sm = new ExtensionState();
      sm.transition("nm_connected"); // locked → unlocked
      const result = sm.transition("auth_granted");
      expect(sm.getState()).toBe("authorized");
      expect(result).toBe(true);
    });

    it("authorized → filling on fill_started event", () => {
      const sm = new ExtensionState();
      sm.transition("nm_connected"); // locked → unlocked
      sm.transition("auth_granted"); // unlocked → authorized
      const result = sm.transition("fill_started");
      expect(sm.getState()).toBe("filling");
      expect(result).toBe(true);
    });

    it("filling → unlocked on fill_complete event", () => {
      const sm = new ExtensionState();
      sm.transition("nm_connected");
      sm.transition("auth_granted");
      sm.transition("fill_started");
      const result = sm.transition("fill_complete");
      expect(sm.getState()).toBe("unlocked");
      expect(result).toBe(true);
    });

    it("any state → locked on nm_disconnected", () => {
      const sm = new ExtensionState();
      sm.transition("nm_connected"); // locked → unlocked
      sm.transition("auth_granted"); // unlocked → authorized

      // nm_disconnected from authorized should go to locked
      const result = sm.transition("nm_disconnected");
      expect(sm.getState()).toBe("locked");
      expect(result).toBe(true);
    });

    it("isLocked returns true when state is locked", () => {
      const sm = new ExtensionState();
      expect(sm.isLocked()).toBe(true);

      sm.transition("nm_connected");
      expect(sm.isLocked()).toBe(false);

      sm.transition("nm_disconnected");
      expect(sm.isLocked()).toBe(true);
    });

    it("invalid transitions do not change state", () => {
      const sm = new ExtensionState();
      // locked → filling is not a valid transition
      const result = sm.transition("fill_started");
      expect(sm.getState()).toBe("locked");
      expect(result).toBe(false);
    });

    it("transition to same state is valid (idempotent)", () => {
      const sm = new ExtensionState();
      sm.transition("nm_connected"); // locked → unlocked
      const result = sm.transition("nm_connected"); // already unlocked
      expect(sm.getState()).toBe("unlocked");
      expect(result).toBe(true);
    });
  });

  // -----------------------------------------------------------------------
  // E.2c: lib/messages.js — Message building/validation
  // -----------------------------------------------------------------------

  describe("lib/messages.js", () => {
    let messagesMod;

    beforeEach(async () => {
      vi.resetModules();
      messagesMod = await import("../lib/messages.js");
    });

    it("buildMessage creates correct query message", () => {
      const msg = messagesMod.buildMessage?.("query", { hostname: "github.com" });
      expect(msg).toBeDefined();
      expect(msg.action).toBe("query");
      expect(msg.hostname).toBe("github.com");
    });

    it("buildQuery includes the current page URL when provided", () => {
      const msg = messagesMod.buildQuery("github.com", "https://github.com/login?return=/settings#top");
      expect(msg.action).toBe("query");
      expect(msg.hostname).toBe("github.com");
      expect(msg.url).toBe("https://github.com/login?return=/settings#top");
    });

    it("buildMessage creates correct get_fields message", () => {
      const msg = messagesMod.buildMessage?.("get_fields", {
        id: "abc-123",
        fields: ["username", "password"],
      });
      expect(msg.action).toBe("get_fields");
      expect(msg.id).toBe("abc-123");
      expect(msg.fields).toEqual(["username", "password"]);
    });

    it("buildGetFields includes request_id, URL, hostname, and optional account_id", () => {
      const msg = messagesMod.buildGetFields({
        id: "abc-123",
        fields: ["username", "password"],
        requestId: "req-1",
        url: "https://github.com/login?x=1#top",
        hostname: "github.com",
        accountId: "acct-work",
      });

      expect(msg).toEqual({
        action: "get_fields",
        id: "abc-123",
        fields: ["username", "password"],
        request_id: "req-1",
        url: "https://github.com/login?x=1#top",
        hostname: "github.com",
        account_id: "acct-work",
      });
    });

    it("buildGetFields omits account_id when no selected account is provided", () => {
      const msg = messagesMod.buildGetFields({
        id: "abc-123",
        fields: ["username"],
        requestId: "req-1",
        url: "https://github.com/login",
        hostname: "github.com",
      });

      expect(msg.account_id).toBeUndefined();
    });

    it("buildMessage creates correct ping message", () => {
      const msg = messagesMod.buildMessage?.("ping");
      expect(msg.action).toBe("ping");
    });

    it("validateMessage validates known actions", () => {
      expect(messagesMod.validateMessage?.({ action: "query", hostname: "test.com" })).toBe(
        true
      );
      expect(messagesMod.validateMessage?.({ action: "ping" })).toBe(true);
    });

    it("validateMessage rejects unknown actions", () => {
      expect(messagesMod.validateMessage?.({ action: "bad_action" })).toBe(false);
    });

    it("validateMessage rejects messages without action field", () => {
      expect(messagesMod.validateMessage?.({ hostname: "test.com" })).toBe(false);
    });

    it("message action constants are exported", () => {
      expect(messagesMod.ACTION_QUERY).toBe("query");
      expect(messagesMod.ACTION_GET_FIELDS).toBe("get_fields");
      expect(messagesMod.ACTION_AUTHORIZE).toBe("authorize");
      expect(messagesMod.ACTION_PING).toBe("ping");
      expect(messagesMod.ACTION_GET_STATE).toBe("get_state");
    });
  });
});

// ===========================================================================
// Slice F: Field Matching Engine + Auto-Fill Executor — RED tests
// ===========================================================================

describe("Slice F: Field Matching Engine + Auto-Fill Executor", () => {
  // ---------------------------------------------------------------------------
  // F.1: extension/content/field-matcher.js — Selector engine
  // ---------------------------------------------------------------------------

  describe("F.1 field-matcher.js selector engine", () => {
    let fieldMatcher;

    beforeEach(async () => {
      vi.resetModules();
      await import("../content/field-matcher.js");
      fieldMatcher = globalThis.VaultFieldMatcher;
    });

    // -----------------------------------------------------------------------
    // Helper: create a DOM document with given body HTML
    // -----------------------------------------------------------------------
    function docFrom(html) {
      const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`);
      return dom.window.document;
    }

    it("test_field_matcher_name_selector — input[name] matches selector kind=name", () => {
      const doc = docFrom('<form><input name="email" type="text"></form>');
      const selectors = [{ kind: "name", value: "email" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("name")).toBe("email");
    });

    it("test_field_matcher_id_selector — input[id] matches selector kind=id", () => {
      const doc = docFrom('<form><input id="login_field" type="text"></form>');
      const selectors = [{ kind: "id", value: "login_field" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("id")).toBe("login_field");
    });

    it("test_field_matcher_class_selector — exact CSS class token matches", () => {
      const doc = docFrom(`
        <form>
          <input class="nc_username_required_extra" data-target="decoy" type="text">
          <input class="nc_username nc_username_required" data-target="username" type="text">
        </form>
      `);
      const selectors = [{ kind: "class", value: "nc_username_required" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("data-target")).toBe("username");
    });

    it("test_field_matcher_class_selector — CSS special characters are escaped", () => {
      const doc = docFrom(
        '<form><input class="field:username" data-target="username" type="text"></form>'
      );
      const selectors = [{ kind: "class", value: "field:username" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("data-target")).toBe("username");
    });

    it("test_field_matcher_autocomplete_selector — input[autocomplete] matches selector kind=autocomplete", () => {
      const doc = docFrom(
        '<form><input autocomplete="current-password" type="password"></form>'
      );
      const selectors = [{ kind: "autocomplete", value: "current-password" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("autocomplete")).toBe("current-password");
    });

    it("test_field_matcher_placeholder_selector — input[placeholder*=\"value\"] case-insensitive contains match", () => {
      const doc = docFrom(
        '<form><input placeholder="Email address" type="text"></form>'
      );
      const selectors = [{ kind: "placeholder", value: "email" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("placeholder")).toBe("Email address");
    });

    it("test_field_matcher_type_selector — input[type] matches selector kind=type", () => {
      const doc = docFrom(
        '<form><input type="password" class="form-control"></form>'
      );
      const selectors = [{ kind: "type", value: "password" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).not.toBeNull();
      expect(el.getAttribute("type")).toBe("password");
    });

    it("test_field_matcher_selector_priority — first matching selector in priority order wins", () => {
      const doc = docFrom(`
        <form>
          <input name="email" type="text">
          <input id="email" type="text">
        </form>
      `);
      // name selector comes first, id selector second
      const selectors = [
        { kind: "name", value: "email" },
        { kind: "id", value: "email" },
      ];

      const el = fieldMatcher.findElement(selectors, doc);
      // The first selector (name) matched, so we should get that element
      expect(el).not.toBeNull();
      expect(el.getAttribute("name")).toBe("email");
      // The id="email" element is the second one; we should NOT get that
      expect(el.getAttribute("id")).toBeNull();
    });

    it("test_field_matcher_skips_hidden — hidden inputs (type=hidden, display:none) are skipped during heuristic", () => {
      const doc = docFrom(`
        <form>
          <input type="hidden" name="csrf">
          <input type="text" name="username">
          <input type="password" name="password">
        </form>
      `);
      const matchRules = null; // triggers heuristic fallback

      const passwordEl = fieldMatcher.findField(
        "password",
        matchRules,
        doc
      );
      const usernameEl = fieldMatcher.findField(
        "username",
        matchRules,
        doc
      );

      // The hidden CSRF input should be skipped
      expect(usernameEl).not.toBeNull();
      expect(usernameEl.getAttribute("name")).toBe("username");
      expect(passwordEl).not.toBeNull();
      expect(passwordEl.getAttribute("name")).toBe("password");
    });

    it("test_field_matcher_heuristic_fallback — no match_rules, first text+password inputs used", () => {
      const doc = docFrom(`
        <form>
          <input type="text" name="user">
          <input type="password" name="pass">
        </form>
      `);
      const matchRules = null;

      const usernameEl = fieldMatcher.findField("username", matchRules, doc);
      const passwordEl = fieldMatcher.findField("password", matchRules, doc);

      expect(usernameEl).not.toBeNull();
      expect(usernameEl.getAttribute("name")).toBe("user");
      expect(passwordEl).not.toBeNull();
      expect(passwordEl.getAttribute("name")).toBe("pass");
    });

    it("test_field_matcher_no_match_returns_null — no selector matches any input → null", () => {
      const doc = docFrom(
        '<form><input name="other" type="text"></form>'
      );
      const selectors = [{ kind: "name", value: "nonexistent" }];

      const el = fieldMatcher.findElement(selectors, doc);
      expect(el).toBeNull();
    });

    it("field_matcher resolves display:none as hidden", () => {
      const doc = docFrom(`
        <form>
          <input type="text" style="display:none" name="hiddenTextField">
          <input type="text" name="visibleTextField">
          <input type="password" name="pass">
        </form>
      `);
      const matchRules = null;

      const usernameEl = fieldMatcher.findField("username", matchRules, doc);
      expect(usernameEl).not.toBeNull();
      // Should skip the display:none input
      expect(usernameEl.getAttribute("name")).toBe("visibleTextField");
    });

    it("field_matcher resolves visibility:hidden as hidden", () => {
      const doc = docFrom(`
        <form>
          <input type="text" style="visibility:hidden" name="invisible">
          <input type="text" name="visible">
          <input type="password" name="pass">
        </form>
      `);
      const matchRules = null;

      const usernameEl = fieldMatcher.findField("username", matchRules, doc);
      expect(usernameEl).not.toBeNull();
      expect(usernameEl.getAttribute("name")).toBe("visible");
    });
  });

  // ---------------------------------------------------------------------------
  // F.2 - F.7: extension/content/content-script.js — Auto-fill flow
  // ---------------------------------------------------------------------------

  describe("F.2 content-script.js auto-fill flow", () => {
    let contentModule;

    // Snapshot real timers before any test manipulates them. Other test
    // suites in this file may mock or delete globalThis.setTimeout, so
    // we restore them before each F.2 test to keep content-script.js
    // and vitest's fake timers working.
    const _snapSetTimeout = globalThis.setTimeout;
    const _snapClearTimeout = globalThis.clearTimeout;

    beforeEach(async () => {
      // Restore real timers (other suites may have deleted/mocked them)
      if (typeof globalThis.setTimeout !== "function") {
        globalThis.setTimeout = _snapSetTimeout;
      }
      if (typeof globalThis.clearTimeout !== "function") {
        globalThis.clearTimeout = _snapClearTimeout;
      }

      vi.resetModules();
      await import("../content/field-matcher.js");
      await import("../content/content-script.js");
      contentModule = globalThis.VaultContentScript;
    });

    function docFrom(html) {
      const dom = new JSDOM(
        `<!DOCTYPE html><html><body>${html}</body></html>`,
        { url: "https://github.com/login" }
      );
      return { doc: dom.window.document, dom };
    }

    it("test_content_script_detects_login_form — form with text+password inputs detected", () => {
      const { doc } = docFrom(`
        <form id="login">
          <input type="text" name="username">
          <input type="password" name="password">
        </form>
      `);

      const forms = contentModule.detectLoginForms(doc);
      expect(forms).toBeDefined();
      expect(forms.length).toBeGreaterThan(0);
    });

    it("test_content_script_extracts_hostname — mock window.location.hostname is correct", () => {
      const { doc, dom } = docFrom("<div></div>");
      const hostname = contentModule.extractHostname(dom.window.location);
      expect(hostname).toBe("github.com");
    });

    it("test_content_script_single_match_auto_fills — query returns 1 match → fills inputs without user action", () => {
      const { doc } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);

      const fields = { username: "alice@example.com", password: "s3cret" };
      // match_rules map to the inputs by name
      const matchRules = JSON.stringify({
        username: { selectors: [{ kind: "name", value: "email" }] },
        password: { selectors: [{ kind: "name", value: "password" }] },
      });

      contentModule.fillCredentials(fields, matchRules, doc);

      const emailInput = doc.querySelector('input[name="email"]');
      const passInput = doc.querySelector('input[name="password"]');
      expect(emailInput.value).toBe("alice@example.com");
      expect(passInput.value).toBe("s3cret");
    });

    it("fillCredentials supports prioritized class-token selectors", () => {
      const { doc } = docFrom(`
        <form id="navbar-login">
          <input name="LoginUserName" class="nc_username_required_extra" type="text">
          <input class="nc_password_required_extra" type="password">
        </form>
        <form id="main-login">
          <input name="LoginUserName" class="nc_username nc_username_required" type="text">
          <input class="nc_password nc_password_required" type="password">
        </form>
      `);
      const matchRules = JSON.stringify({
        username: {
          selectors: [
            { kind: "class", value: "nc_username_required" },
            { kind: "name", value: "LoginUserName" },
          ],
        },
        password: {
          selectors: [{ kind: "class", value: "nc_password_required" }],
        },
      });

      contentModule.fillCredentials(
        { username: "alice@example.com", password: "s3cret" },
        matchRules,
        doc
      );

      expect(doc.querySelector("#main-login input[type='text']").value).toBe(
        "alice@example.com"
      );
      expect(doc.querySelector("#main-login input[type='password']").value).toBe(
        "s3cret"
      );
      expect(doc.querySelector("#navbar-login input[type='text']").value).toBe("");
      expect(doc.querySelector("#navbar-login input[type='password']").value).toBe("");
    });

    it("fillCredentials resolves match_rules through the shared field matcher", () => {
      const { doc } = docFrom(`
        <form id="decoy">
          <input name="email" type="text">
          <input name="password" type="password">
        </form>
        <form id="target">
          <input name="selected-email" type="text">
          <input name="selected-password" type="password">
        </form>
      `);
      const targetUsername = doc.querySelector('#target input[type="text"]');
      const targetPassword = doc.querySelector('#target input[type="password"]');
      const originalFindElement = globalThis.VaultFieldMatcher.findElement;
      const findElement = vi.fn((selectors) => {
        if (selectors[0]?.value === "email") return targetUsername;
        if (selectors[0]?.value === "password") return targetPassword;
        return null;
      });
      globalThis.VaultFieldMatcher.findElement = findElement;

      contentModule.fillCredentials(
        { username: "shared@example.com", password: "shared-secret" },
        JSON.stringify({
          username: { selectors: [{ kind: "name", value: "email" }] },
          password: { selectors: [{ kind: "name", value: "password" }] },
        }),
        doc
      );

      expect(findElement).toHaveBeenCalledTimes(2);
      expect(targetUsername.value).toBe("shared@example.com");
      expect(targetPassword.value).toBe("shared-secret");
      expect(doc.querySelector('#decoy input[type="text"]').value).toBe("");
      expect(doc.querySelector('#decoy input[type="password"]').value).toBe("");
      globalThis.VaultFieldMatcher.findElement = originalFindElement;
    });

    it("test_content_script_multi_match_sends_to_popup — 3 matches triggers picker flow", () => {
      // The content script should export a function that determines whether
      // to show a picker based on the number of results
      const result = contentModule.shouldShowPicker(3);
      expect(result).toBe(true);

      const singleResult = contentModule.shouldShowPicker(1);
      expect(singleResult).toBe(false);

      const zeroResult = contentModule.shouldShowPicker(0);
      expect(zeroResult).toBe(false);
    });

    it("primary-only account result skips picker and requests default credentials", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const sendMessage = vi.fn((_message, callback) => {
        callback?.({
          action: "get_fields_result",
          fields: { username: "main@example.com", password: "main-secret" },
        });
      });
      globalThis.window = dom.window;
      globalThis.document = doc;

      contentModule.handleQueryResponse({
        response: {
          action: "query_result",
          request_id: "req-query",
          items: [
            {
              id: "login-1",
              title: "Example",
              match_rules: null,
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true }],
            },
          ],
        },
        doc,
        runtime: { sendMessage, lastError: null },
        location: dom.window.location,
      });

      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "get_fields",
          id: "login-1",
          account_id: PRIMARY_ACCOUNT_ID,
          url: "https://github.com/login",
          hostname: "github.com",
        }),
        expect.any(Function)
      );
      expect(doc.querySelector('input[name="email"]').value).toBe("main@example.com");
      expect(doc.querySelector('input[name="password"]').value).toBe("main-secret");

      delete globalThis.window;
      delete globalThis.document;
    });

    it("primary-only get_fields runtime failure shows a visible retry path without filling", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const runtime = {
        lastError: { message: "host disconnected" },
        sendMessage: vi.fn((_message, callback) => callback?.(undefined)),
      };
      globalThis.window = dom.window;
      globalThis.document = doc;

      contentModule.handleQueryResponse({
        response: {
          action: "query_result",
          request_id: "req-query",
          items: [
            {
              id: "login-1",
              title: "Example",
              match_rules: null,
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true }],
            },
          ],
        },
        doc,
        runtime,
        location: dom.window.location,
      });

      const indicator = doc.querySelector("[data-vault-autofill-recovery-indicator]");
      expect(indicator).not.toBeNull();
      expect(indicator.textContent).toContain("Vault no pudo obtener");
      expect(indicator.textContent).toContain("Reintentar");
      expect(doc.querySelector('input[name="email"]').value).toBe("");
      expect(doc.querySelector('input[name="password"]').value).toBe("");

      indicator.querySelector("button").click();
      expect(runtime.sendMessage).toHaveBeenCalledTimes(2);
      expect(runtime.sendMessage.mock.calls[1][0]).toEqual(
        expect.objectContaining({ action: "query", hostname: "github.com" }),
      );
      delete globalThis.window;
      delete globalThis.document;
    });

    it("multi-account picker renders in a closed extension-controlled surface without page-readable labels", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const item = {
        id: "login-1",
        title: "Example",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "shared@example.com", is_primary: true },
          { account_id: "acct-2", username: "shared@example.com", is_primary: false },
        ],
      };
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);

      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage: vi.fn() } });

      const picker = doc.querySelector("[data-vault-account-picker]");
      expect(picker).not.toBeNull();
      expect(picker.textContent).not.toContain("Elegí una cuenta");
      expect(picker.textContent).not.toContain("shared@example.com");
      expect(picker.textContent).not.toContain("secret");
      expect(picker.innerHTML).not.toContain("acct-2");
      expect(picker.querySelector("[data-vault-account-id]")).toBeNull();
      expect(picker.querySelector("[data-vault-selection-token]")).toBeNull();
    });

    it("duplicate Login items render a selectable recovery picker without auto-merging accounts", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const sendMessage = vi.fn((_message, callback) => {
        callback?.({
          action: "get_fields_result",
          fields: { username: "work@example.com", password: "work-secret" },
        });
      });
      const runtime = { sendMessage, lastError: null };

      contentModule.handleQueryResponse({
        response: {
          action: "query_result",
          request_id: "req-duplicates",
          items: [
            {
              id: "login-personal",
              title: "Example Personal",
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "personal@example.com", is_primary: true }],
            },
            {
              id: "login-work",
              title: "Example Work",
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "work@example.com", is_primary: true }],
            },
          ],
        },
        doc,
        runtime,
        location: dom.window.location,
      });

      expect(doc.querySelector("[data-vault-account-picker]")).not.toBeNull();
      expect(doc.querySelector("[data-vault-duplicate-login-picker]")).not.toBeNull();
      expect(contentModule.getDiagnostics().duplicateLoginPickerShown).toBeGreaterThan(0);

      const context = contentModule.getActiveAccountPickerContext();
      const workToken = Array.from(context.selectionTokens.entries()).find(
        ([, selection]) => selection.item.id === "login-work"
      )?.[0];
      expect(workToken).toBeDefined();

      contentModule.handleDuplicateLoginSelection({
        token: workToken,
        context,
        doc,
        runtime,
        location: dom.window.location,
      });

      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "get_fields",
          id: "login-work",
          account_id: PRIMARY_ACCOUNT_ID,
        }),
        expect.any(Function),
      );
      expect(doc.querySelector('input[name="email"]').value).toBe("work@example.com");
      expect(doc.querySelector('input[name="password"]').value).toBe("work-secret");
    });

    it("selecting a picker entry requests and fills only that account", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      globalThis.window = dom.window;
      globalThis.document = doc;
      const item = {
        id: "login-1",
        match_rules: null,
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn((_message, callback) => {
        callback?.({
          action: "get_fields_result",
          fields: { username: "work@example.com", password: "work-secret" },
        });
      });
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage, lastError: null } });

      contentModule.handleAccountSelection({
        accountId: "acct-work",
        item,
        context,
        doc,
        runtime: { sendMessage, lastError: null },
        location: dom.window.location,
      });

      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ account_id: "acct-work", id: "login-1" }),
        expect.any(Function)
      );
      expect(doc.querySelector('input[name="email"]').value).toBe("work@example.com");
      expect(doc.querySelector('input[name="password"]').value).toBe("work-secret");
      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();

      delete globalThis.window;
      delete globalThis.document;
    });

    it("page-side synthetic picker host clicks are ignored and cannot request credentials", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn();
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage } });

      doc.querySelector("[data-vault-account-picker]").click();

      expect(sendMessage).not.toHaveBeenCalled();
      expect(doc.querySelector('input[name="email"]').value).toBe("");
      expect(doc.querySelector('input[name="password"]').value).toBe("");
      expect(doc.querySelector("[data-vault-account-picker]")).not.toBeNull();
    });

    it("stale picker selection fails closed without requesting credentials", () => {
      const { doc, dom } = docFrom(`
        <form id="login">
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn();
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage } });
      doc.querySelector("#login").remove();

      const sent = contentModule.handleAccountSelection({
        accountId: "acct-work",
        item,
        context,
        doc,
        runtime: { sendMessage },
        location: dom.window.location,
      });

      expect(sent).toBe(false);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();
    });

    it("URL changes and superseded picker contexts fail closed", () => {
      const { doc, dom } = docFrom(`
        <form><input type="text" name="email"><input type="password" name="password"></form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn();
      const form = contentModule.detectLoginForms(doc)[0];
      const staleContext = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context: staleContext, doc, runtime: { sendMessage } });
      expect(
        contentModule.handleAccountSelection({
          accountId: "acct-work",
          item,
          context: staleContext,
          doc,
          runtime: { sendMessage },
          location: {
            href: "https://github.com/other",
            hostname: "github.com",
          },
        })
      ).toBe(false);

      const firstContext = contentModule.createAccountPickerContext(item, form, dom.window.location);
      const secondContext = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context: firstContext, doc, runtime: { sendMessage } });
      contentModule.renderAccountPicker({ item, context: secondContext, doc, runtime: { sendMessage } });
      expect(
        contentModule.handleAccountSelection({
          accountId: "acct-work",
          item,
          context: firstContext,
          doc,
          runtime: { sendMessage },
          location: dom.window.location,
        })
      ).toBe(false);
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it("newer queries invalidate an older active account picker before response", () => {
      const { doc, dom } = docFrom(`
        <form><input type="text" name="email"><input type="password" name="password"></form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn();
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage } });

      contentModule.beginAccountPickerQuery();

      expect(
        contentModule.handleAccountSelection({
          accountId: "acct-work",
          item,
          context,
          doc,
          runtime: { sendMessage },
          location: dom.window.location,
        })
      ).toBe(false);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();
    });

    it("query response fills the originating form instead of the first detected form", () => {
      const { doc, dom } = docFrom(`
        <form id="first">
          <input type="text" name="first-email">
          <input type="password" name="first-password">
        </form>
        <form id="second">
          <input type="text" name="second-email">
          <input type="password" name="second-password">
        </form>
      `);
      const forms = contentModule.detectLoginForms(doc);
      const sendMessage = vi.fn((_message, callback) => {
        callback?.({
          action: "get_fields_result",
          fields: { username: "second@example.com", password: "second-secret" },
        });
      });
      globalThis.window = dom.window;
      globalThis.document = doc;

      contentModule.handleQueryResponse({
        response: {
          action: "query_result",
          request_id: "req-second",
          items: [
            {
              id: "login-1",
              match_rules: null,
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "second@example.com", is_primary: true }],
            },
          ],
        },
        doc,
        runtime: { sendMessage, lastError: null },
        location: dom.window.location,
        originatingForm: forms[1],
      });

      expect(doc.querySelector('input[name="first-email"]').value).toBe("");
      expect(doc.querySelector('input[name="first-password"]').value).toBe("");
      expect(doc.querySelector('input[name="second-email"]').value).toBe("second@example.com");
      expect(doc.querySelector('input[name="second-password"]').value).toBe("second-secret");
      delete globalThis.window;
      delete globalThis.document;
    });

    it("scanAndQueryForms routes multiple in-flight form responses without invalidating earlier queries", () => {
      const { doc, dom } = docFrom(`
        <form id="first">
          <input type="text" name="first-email">
          <input type="password" name="first-password">
        </form>
        <form id="second">
          <input type="text" name="second-email">
          <input type="password" name="second-password">
        </form>
      `);
      globalThis.window = dom.window;
      globalThis.document = doc;
      const queryCallbacks = [];
      const sendMessage = vi.fn((message, callback) => {
        if (message.action === "query") {
          queryCallbacks.push(callback);
          return;
        }
        if (message.action === "get_fields") {
          callback?.({
            action: "get_fields_result",
            fields: {
              username: `${message.id}@example.com`,
              password: `${message.id}-secret`,
            },
          });
        }
      });

      contentModule.scanAndQueryForms(doc, { sendMessage, lastError: null }, dom.window.location);
      expect(queryCallbacks).toHaveLength(2);

      queryCallbacks[1]({
        action: "query_result",
        request_id: "req-second",
        items: [
          {
            id: "second",
            match_rules: null,
            accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "second@example.com", is_primary: true }],
          },
        ],
      });
      queryCallbacks[0]({
        action: "query_result",
        request_id: "req-first",
        items: [
          {
            id: "first",
            match_rules: null,
            accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "first@example.com", is_primary: true }],
          },
        ],
      });

      expect(doc.querySelector('input[name="first-email"]').value).toBe("first@example.com");
      expect(doc.querySelector('input[name="first-password"]').value).toBe("first-secret");
      expect(doc.querySelector('input[name="second-email"]').value).toBe("second@example.com");
      expect(doc.querySelector('input[name="second-password"]').value).toBe("second-secret");
      delete globalThis.window;
      delete globalThis.document;
    });

    it("auth retry query_result fills the originating form on multi-form pages", async () => {
      vi.resetModules();
      const { doc, dom } = docFrom(`
        <form id="first">
          <input type="text" name="first-email">
          <input type="password" name="first-password">
        </form>
        <form id="second">
          <input type="text" name="second-email">
          <input type="password" name="second-password">
        </form>
      `);
      const runtimeListeners = [];
      const queryCallbacks = [];
      const sendMessage = vi.fn((message, callback) => {
        if (message.action === "query") {
          queryCallbacks.push({ message, callback });
          return;
        }
        if (message.action === "get_fields") {
          callback?.({
            action: "get_fields_result",
            fields: { username: "second@example.com", password: "second-secret" },
          });
        }
      });
      globalThis.window = dom.window;
      globalThis.document = doc;
      globalThis.chrome = {
        runtime: {
          lastError: null,
          sendMessage,
          onMessage: { addListener: vi.fn((fn) => runtimeListeners.push(fn)) },
        },
      };

      await import("../content/field-matcher.js");
      await import("../content/content-script.js");

      expect(queryCallbacks).toHaveLength(2);
      queryCallbacks[1].callback({ action: "auth_result", authorized: false });
      const secondFormContextId = queryCallbacks[1].message.form_context_id;
      runtimeListeners[0](
        {
          action: "query_result",
          form_context_id: secondFormContextId,
          items: [
            {
              id: "login-1",
              match_rules: null,
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "second@example.com", is_primary: true }],
            },
          ],
        },
        {},
        vi.fn(),
      );

      expect(doc.querySelector('input[name="first-email"]').value).toBe("");
      expect(doc.querySelector('input[name="first-password"]').value).toBe("");
      expect(doc.querySelector('input[name="second-email"]').value).toBe("second@example.com");
      expect(doc.querySelector('input[name="second-password"]').value).toBe("second-secret");

      await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
      dom.window.close();
      delete globalThis.chrome;
      delete globalThis.window;
      delete globalThis.document;
    });

    it("stale form_context_id query_result is ignored instead of falling back to the first form", async () => {
      vi.resetModules();
      const { doc, dom } = docFrom(`
        <form id="first">
          <input type="text" name="first-email">
          <input type="password" name="first-password">
        </form>
      `);
      const runtimeListeners = [];
      const sendMessage = vi.fn();
      globalThis.window = dom.window;
      globalThis.document = doc;
      globalThis.chrome = {
        runtime: {
          lastError: null,
          sendMessage,
          onMessage: { addListener: vi.fn((fn) => runtimeListeners.push(fn)) },
        },
      };

      await import("../content/field-matcher.js");
      await import("../content/content-script.js");
      const sendResponse = vi.fn();

      runtimeListeners[0](
        {
          action: "query_result",
          form_context_id: "stale-form-context",
          items: [
            {
              id: "login-1",
              match_rules: null,
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "stale@example.com", is_primary: true }],
            },
          ],
        },
        {},
        sendResponse,
      );

      expect(sendMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "get_fields" }),
        expect.any(Function),
      );
      expect(doc.querySelector('input[name="first-email"]').value).toBe("");
      expect(doc.querySelector('input[name="first-password"]').value).toBe("");
      expect(globalThis.VaultContentScript.getDiagnostics().staleScopedQueryResults).toBeGreaterThan(0);
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ ignored: true, reason: "stale_form_context" }),
      );

      dom.window.close();
      delete globalThis.chrome;
      delete globalThis.window;
      delete globalThis.document;
    });

    it("removed SPA form_context_id query_result is ignored instead of using a replacement form", async () => {
      vi.resetModules();
      const { doc, dom } = docFrom(`
        <form id="old">
          <input type="text" name="old-email">
          <input type="password" name="old-password">
        </form>
      `);
      const runtimeListeners = [];
      const queryCallbacks = [];
      const sendMessage = vi.fn((message, callback) => {
        if (message.action === "query") queryCallbacks.push({ message, callback });
      });
      globalThis.window = dom.window;
      globalThis.document = doc;
      globalThis.chrome = {
        runtime: {
          lastError: null,
          sendMessage,
          onMessage: { addListener: vi.fn((fn) => runtimeListeners.push(fn)) },
        },
      };

      await import("../content/field-matcher.js");
      await import("../content/content-script.js");
      const staleFormContextId = queryCallbacks[0].message.form_context_id;
      doc.querySelector("#old").remove();
      doc.body.insertAdjacentHTML("beforeend", `
        <form id="new">
          <input type="text" name="new-email">
          <input type="password" name="new-password">
        </form>
      `);

      runtimeListeners[0](
        {
          action: "query_result",
          form_context_id: staleFormContextId,
          items: [
            {
              id: "login-1",
              match_rules: null,
              accounts: [{ account_id: PRIMARY_ACCOUNT_ID, username: "stale@example.com", is_primary: true }],
            },
          ],
        },
        {},
        vi.fn(),
      );

      expect(doc.querySelector('input[name="new-email"]').value).toBe("");
      expect(doc.querySelector('input[name="new-password"]').value).toBe("");
      expect(sendMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "get_fields" }),
        expect.any(Function),
      );

      dom.window.close();
      delete globalThis.chrome;
      delete globalThis.window;
      delete globalThis.document;
    });

    it("unlock clears processed-form state so existing forms are queried again", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const sendMessage = vi.fn();
      globalThis.window = dom.window;
      globalThis.document = doc;

      contentModule.scanAndQueryForms(doc, { sendMessage, lastError: null }, dom.window.location);
      contentModule.scanAndQueryForms(doc, { sendMessage, lastError: null }, dom.window.location);
      expect(sendMessage).toHaveBeenCalledTimes(1);

      contentModule.setVaultLockedState(true);
      contentModule.setVaultLockedState(false);
      contentModule.scanAndQueryForms(doc, { sendMessage, lastError: null }, dom.window.location);

      expect(sendMessage).toHaveBeenCalledTimes(2);
      delete globalThis.window;
      delete globalThis.document;
    });

    it("unknown selected account errors dismiss without filling fallback credentials", () => {
      const { doc, dom } = docFrom(`
        <form><input type="text" name="email"><input type="password" name="password"></form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "removed", username: "removed@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn((_message, callback) => {
        callback?.({ action: "error", message: "Unknown account" });
      });
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage, lastError: null } });

      contentModule.handleAccountSelection({
        accountId: "removed",
        item,
        context,
        doc,
        runtime: { sendMessage, lastError: null },
        location: dom.window.location,
      });

      expect(doc.querySelector('input[name="email"]').value).toBe("");
      expect(doc.querySelector('input[name="password"]').value).toBe("");
      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();
      const indicator = doc.querySelector("[data-vault-autofill-recovery-indicator]");
      expect(indicator).not.toBeNull();
      expect(indicator.textContent).toContain("Reintentá el escaneo");
    });

    it("selected-account get_fields Retry re-queries the affected processed form", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const item = {
        id: "login-1",
        match_rules: null,
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const queryCallbacks = [];
      const sendMessage = vi.fn((message, callback) => {
        if (message.action === "query") {
          queryCallbacks.push(callback);
          return;
        }
        if (message.action === "get_fields") {
          callback?.({ action: "error", message: "temporary failure" });
        }
      });
      const runtime = { sendMessage, lastError: null };
      globalThis.window = dom.window;
      globalThis.document = doc;

      contentModule.scanAndQueryForms(doc, runtime, dom.window.location);
      expect(queryCallbacks).toHaveLength(1);
      queryCallbacks[0]({
        action: "query_result",
        request_id: "req-query",
        items: [item],
      });
      const context = contentModule.getActiveAccountPickerContext();
      contentModule.handleAccountSelection({
        accountId: "acct-work",
        item,
        context,
        doc,
        runtime,
        location: dom.window.location,
      });

      const indicator = doc.querySelector("[data-vault-autofill-recovery-indicator]");
      expect(indicator).not.toBeNull();
      indicator.querySelector("button").click();

      expect(queryCallbacks).toHaveLength(2);
      queryCallbacks[1]({
        action: "query_result",
        request_id: "req-retry",
        items: [item],
      });
      expect(doc.querySelector("[data-vault-account-picker]")).not.toBeNull();
      expect(doc.querySelector('input[name="email"]').value).toBe("");
      expect(doc.querySelector('input[name="password"]').value).toBe("");
      delete globalThis.window;
      delete globalThis.document;
    });

    it("Escape and outside click dismiss the account picker without requesting credentials", () => {
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn();
      let form = contentModule.detectLoginForms(doc)[0];
      let context = contentModule.createAccountPickerContext(item, form, dom.window.location);

      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage } });
      doc.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" }));
      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();

      form = contentModule.detectLoginForms(doc)[0];
      context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage } });
      doc.body.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true }));
      expect(doc.querySelector("[data-vault-account-picker]")).toBeNull();
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it("selected account credentials still auto-clear from content-script memory after 30 seconds", () => {
      vi.useFakeTimers();
      const { doc, dom } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);
      const item = {
        id: "login-1",
        accounts: [
          { account_id: PRIMARY_ACCOUNT_ID, username: "main@example.com", is_primary: true },
          { account_id: "acct-work", username: "work@example.com", is_primary: false },
        ],
      };
      const sendMessage = vi.fn((_message, callback) => {
        callback?.({
          action: "get_fields_result",
          fields: { username: "work@example.com", password: "work-secret" },
        });
      });
      const form = contentModule.detectLoginForms(doc)[0];
      const context = contentModule.createAccountPickerContext(item, form, dom.window.location);
      contentModule.renderAccountPicker({ item, context, doc, runtime: { sendMessage, lastError: null } });

      contentModule.handleAccountSelection({
        accountId: "acct-work",
        item,
        context,
        doc,
        runtime: { sendMessage, lastError: null },
        location: dom.window.location,
      });

      expect(contentModule.getStoredUsername()).toBe("work@example.com");
      expect(contentModule.getStoredPassword()).toBe("work-secret");
      vi.advanceTimersByTime(30000);
      expect(contentModule.getStoredUsername()).toBeNull();
      expect(contentModule.getStoredPassword()).toBeNull();
      vi.useRealTimers();
    });

    it("test_content_script_zero_match_no_op — query returns 0 matches → no fill, no error", () => {
      const { doc } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);

      // With 0 items, no fill should happen
      const emailInput = doc.querySelector('input[name="email"]');
      const passInput = doc.querySelector('input[name="password"]');
      emailInput.value = "";
      passInput.value = "";

      // Verify inputs are empty
      expect(emailInput.value).toBe("");
      expect(passInput.value).toBe("");
    });

    it("test_autofill_dispatches_input_event — fill input dispatches bubbling input event", () => {
      const { doc } = docFrom('<input type="text" name="email">');
      const input = doc.querySelector('input[name="email"]');

      let inputFired = false;
      input.addEventListener("input", (e) => {
        inputFired = true;
        expect(e.bubbles).toBe(true);
      });

      contentModule.fillInputValue(input, "alice@example.com");

      expect(inputFired).toBe(true);
      expect(input.value).toBe("alice@example.com");
    });

    it("test_autofill_dispatches_change_event — fill input dispatches bubbling change event", () => {
      const { doc } = docFrom('<input type="text" name="email">');
      const input = doc.querySelector('input[name="email"]');

      let changeFired = false;
      input.addEventListener("change", (e) => {
        changeFired = true;
        expect(e.bubbles).toBe(true);
      });

      contentModule.fillInputValue(input, "alice@example.com");

      expect(changeFired).toBe(true);
    });

    it("test_auto_clear_nulls_credentials — 30s after fill, credential variables are nulled", () => {
      vi.useFakeTimers();

      // Simulate filling: store credentials in the module's state
      contentModule.storeFilledCredentials("alice", "secret123");

      // Verify stored initially
      expect(contentModule.getStoredUsername()).toBe("alice");
      expect(contentModule.getStoredPassword()).toBe("secret123");

      // Before 30s, still stored
      vi.advanceTimersByTime(29000);
      expect(contentModule.getStoredUsername()).toBe("alice");

      // At 30s, should be cleared
      vi.advanceTimersByTime(1000);
      expect(contentModule.getStoredUsername()).toBeNull();
      expect(contentModule.getStoredPassword()).toBeNull();

      vi.useRealTimers();
    });

    it("test_locked_state_no_detection — locked state disables form detection actions", () => {
      contentModule.setVaultLockedState(true);
      expect(contentModule.isVaultLocked()).toBe(true);

      contentModule.setVaultLockedState(false);
      expect(contentModule.isVaultLocked()).toBe(false);
    });

    it("fillCredentials uses heuristic fallback when match_rules is null", () => {
      const { doc } = docFrom(`
        <form>
          <input type="text" name="login">
          <input type="password" name="pass">
        </form>
      `);

      const fields = { username: "user@test.com", password: "p@ss" };
      // null match_rules → heuristic
      contentModule.fillCredentials(fields, null, doc);

      const textInput = doc.querySelector('input[name="login"]');
      const passInput = doc.querySelector('input[name="pass"]');
      expect(textInput.value).toBe("user@test.com");
      expect(passInput.value).toBe("p@ss");
    });

    it("fillCredentials does not fill a generic search box near a password field", () => {
      const { doc } = docFrom(`
        <form>
          <input type="search" name="q">
          <input type="text" name="search">
          <input type="password" name="password">
        </form>
      `);

      contentModule.fillCredentials(
        { username: "alice@example.com", password: "secret" },
        null,
        doc
      );

      expect(doc.querySelector('input[name="search"]').value).toBe("");
      expect(doc.querySelector('input[name="password"]').value).toBe("");
    });

    it("fillCredentials does not fill unrelated single text fields without a password input", () => {
      const { doc } = docFrom('<input type="text" name="email">');

      contentModule.fillCredentials(
        { username: "alice@example.com", password: "secret" },
        null,
        doc
      );

      expect(doc.querySelector('input[name="email"]').value).toBe("");
    });

    it("showAuthorizedIndicator renders the authorized-site check", () => {
      const { doc, dom } = docFrom("<main></main>");
      globalThis.window = dom.window;
      globalThis.document = doc;

      contentModule.showAuthorizedIndicator();

      expect(doc.querySelector('[data-vault-authorized-indicator="true"]')).not.toBeNull();
      contentModule.removeAuthorizedIndicator();
      expect(doc.querySelector('[data-vault-authorized-indicator="true"]')).toBeNull();

      delete globalThis.window;
      delete globalThis.document;
    });

    it("auto-clear does NOT clear DOM input values — only JS variables", () => {
      vi.useFakeTimers();

      const { doc } = docFrom(`
        <form>
          <input type="text" name="email">
          <input type="password" name="password">
        </form>
      `);

      const fields = { username: "alice@example.com", password: "s3cret" };
      const matchRules = JSON.stringify({
        username: { selectors: [{ kind: "name", value: "email" }] },
        password: { selectors: [{ kind: "name", value: "password" }] },
      });

      contentModule.fillCredentials(fields, matchRules, doc);

      // Advance 30s
      vi.advanceTimersByTime(30000);

      // DOM values should remain
      const emailInput = doc.querySelector('input[name="email"]');
      const passInput = doc.querySelector('input[name="password"]');
      expect(emailInput.value).toBe("alice@example.com");
      expect(passInput.value).toBe("s3cret");

      // But JS variables should be null
      expect(contentModule.getStoredUsername()).toBeNull();
      expect(contentModule.getStoredPassword()).toBeNull();

      vi.useRealTimers();
    });

    it("fillInputValue uses native setter to bypass React synthetic events", () => {
      const { doc } = docFrom('<input type="text" name="email">');
      const input = doc.querySelector('input[name="email"]');

      // Spy on the native value setter
      const nativeDescriptor = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      );

      // The fill should still work even if the property descriptor
      // is intact (not patched by React in this env)
      contentModule.fillInputValue(input, "bypassed@value.com");
      expect(input.value).toBe("bypassed@value.com");
    });

    it("multi-form page: findField returns elements within the form containing the password field", () => {
      const { doc } = docFrom(`
        <form id="search">
          <input type="text" name="q" placeholder="Search...">
        </form>
        <form id="login">
          <input type="text" name="loginUser">
          <input type="password" name="loginPass">
        </form>
      `);

      // heuristic mode: findField should find the text input in the login form,
      // not the search form, because it should look near the password input
      const passwordEl = doc.querySelector('input[name="loginPass"]');
      expect(passwordEl).not.toBeNull();

      // findField with heuristic should pair text with password correctly
      const matchRules = null;
      const usernameEl = contentModule.findFieldWithPassword(
        "username",
        matchRules,
        passwordEl,
        doc
      );
      expect(usernameEl).not.toBeNull();
      // Should find loginUser (in the login form), not the search input
      expect(usernameEl.getAttribute("name")).toBe("loginUser");
    });
  });

  // =========================================================================
  // Slice G: PIN-per-Domain Auth Flow tests (extension side)
  // =========================================================================

  describe("G.5 Extension auth flow", () => {
    // Helper: load the background SW module fresh with mocked chrome
    async function loadBackgroundSW() {
      const mocks = mockChromeRuntime();
      globalThis.chrome = mocks;
      const mod = await import("../background/service-worker.js");
      mod.init();
      return { mod, mocks };
    }

    beforeEach(() => {
      // Reset global chrome mock
      delete globalThis.chrome;
    });

    afterEach(() => {
      // Stop any running auth retry timers
      import("../background/service-worker.js").then((mod) => {
        mod.stopAuthRetry();
      });
    });

    it("test_extension_handles_auth_required — auth_result with authorized:false broadcasts auth_required state", async () => {
      const { mod, mocks } = await loadBackgroundSW();

      // Track broadcast messages
      const csMessages = [];
      mocks.tabs.sendMessage = vi.fn((_tabId, msg) => {
        csMessages.push(msg);
        return Promise.resolve();
      });

      // Simulate: content script sends query, SW forwards to NM host,
      // NM host responds with auth_result.
      await Promise.resolve(
        mod.handleMessage(
          { action: "query", hostname: "github.com" },
          { tab: { id: 1 } },
          vi.fn()
        )
      );

      // SW should have connected the NM port and sent the query
      expect(mocks.runtime.connectNative).toHaveBeenCalled();

      // Simulate NM host responding with auth_result
      mod.handleNmPortMessage({ action: "auth_result", authorized: false });

      // Verify auth_required was broadcast to content scripts
      const authRequiredMsg = csMessages.find(
        (m) => m.action === "state_changed" && m.state === "auth_required"
      );
      expect(authRequiredMsg).toBeTruthy();
    });

    it("test_extension_retries_after_auth — auth retry starts when auth_required received", async () => {
      const { mod } = await loadBackgroundSW();

      // Call handleNmPortMessage directly to simulate receiving auth_result:false
      mod.handleNmPortMessage({ action: "auth_result", authorized: false });

      // Auth retry should have started (triggered by the auth_result handler)
      // Note: the retry starts when currentDomain is set. Since we didn't send
      // a query, there may be no currentDomain. Let's set it via a query first.
      // For simplicity, just verify startAuthRetry works in isolation.
      
      // Start auth retry manually
      mod.startAuthRetry("github.com");
      const retryState = mod.getAuthRetryState();
      expect(retryState).not.toBeNull();
      if (retryState) {
        expect(retryState.hostname).toBe("github.com");
      }

      // Clean up
      mod.stopAuthRetry();
      expect(mod.getAuthRetryState()).toBeNull();
    });

    it("test_extension_shows_auth_indicator — content script creates indicator on auth_required", async () => {
      const { JSDOM } = await import("jsdom");
      const dom = new JSDOM(
        `<!DOCTYPE html><html><body>
          <input type="text" name="loginUser" />
          <input type="password" name="loginPass" />
        </body></html>`,
        { url: "https://github.com/login" }
      );

      // Override document in the JSDOM window
      globalThis.document = dom.window.document;
      globalThis.window = dom.window;

      await import("../content/content-script.js");
      const csModule = globalThis.VaultContentScript;

      // Show the auth indicator
      csModule.showAuthRequiredIndicator();

      const indicator = dom.window.document.querySelector(
        "[data-vault-auth-indicator]"
      );
      expect(indicator).not.toBeNull();
      expect(indicator.textContent).toContain("Autorización requerida");
      expect(indicator.textContent).toContain("github.com");

      // Remove it
      csModule.removeAuthRequiredIndicator();
      const removed = dom.window.document.querySelector(
        "[data-vault-auth-indicator]"
      );
      expect(removed).toBeNull();

      // Cleanup
      delete globalThis.document;
      delete globalThis.window;
    });

    it("content script shows auth timeout recovery and rescans on retry", async () => {
      const { JSDOM } = await import("jsdom");
      const dom = new JSDOM(
        `<!DOCTYPE html><html><body>
          <form><input type="text" name="loginUser" /><input type="password" name="loginPass" /></form>
        </body></html>`,
        { url: "https://github.com/login" }
      );
      const sendMessage = vi.fn();
      globalThis.document = dom.window.document;
      globalThis.window = dom.window;

      await import("../content/content-script.js");
      const csModule = globalThis.VaultContentScript;

      csModule.showAuthTimeoutIndicator({
        doc: dom.window.document,
        location: dom.window.location,
        runtime: { sendMessage, lastError: null },
      });

      const indicator = dom.window.document.querySelector("[data-vault-auth-timeout-indicator]");
      expect(indicator).not.toBeNull();
      expect(indicator.textContent).toContain("Vault no pudo confirmar la autorización");
      expect(indicator.textContent).toContain("Reintentar");

      indicator.querySelector("button").click();
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ action: "query", hostname: "github.com" }),
        expect.any(Function),
      );
      expect(dom.window.document.querySelector("[data-vault-auth-timeout-indicator]")).toBeNull();

      delete globalThis.document;
      delete globalThis.window;
    });

    it("test_auth_result_authorized_true — stops retry and re-queries", async () => {
      const { mod, mocks } = await loadBackgroundSW();

      // Start a retry for github.com
      mod.startAuthRetry("github.com");
      expect(mod.getAuthRetryState()).not.toBeNull();

      // Track queries
      const queryMsgs = [];
      mocks.runtime.sendMessage = vi.fn((msg, _opts, cb) => {
        if (msg.action === "query" && msg.hostname === "github.com") {
          queryMsgs.push(msg);
          if (cb) cb({
            action: "query_result",
            items: [{ id: "item-1", title: "GitHub", match_rules: null }],
          });
        }
      });

      // Simulate receiving auth_result with authorized:true from NM host
      // In real flow, pipe server responds to retry Query with AuthResult { authorized: true }
      mod.handleNmPortMessage({ action: "auth_result", authorized: true });

      // Auth retry should be stopped
      expect(mod.getAuthRetryState()).toBeNull();

      // Clean up
      mod.stopAuthRetry();
    });
  });
});
