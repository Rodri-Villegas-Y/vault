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
  });

  // -----------------------------------------------------------------------
  // E.5: content/content-script.js — Form detection stub
  // -----------------------------------------------------------------------

  describe("E.5 content/content-script.js", () => {
    let contentModule;

    beforeEach(async () => {
      vi.resetModules();
      contentModule = await import("../content/content-script.js");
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

    it("buildMessage creates correct get_fields message", () => {
      const msg = messagesMod.buildMessage?.("get_fields", {
        id: "abc-123",
        fields: ["username", "password"],
      });
      expect(msg.action).toBe("get_fields");
      expect(msg.id).toBe("abc-123");
      expect(msg.fields).toEqual(["username", "password"]);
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
