import { useEffect } from "react";

import { listen } from "@tauri-apps/api/event";
import {
  focusMainWindow,
  onVaultGlobalShortcut,
  onVaultIdling,
  onVaultLocked,
  onExternalAuthRequest,
  authorizeExtensionDomain,
  parseRateLimitDelay,
  sessionStatus,
} from "./lib/tauri";
import { resolveGlobalShortcutRoute } from "./lib/globalShortcutRouter";
import { useSessionStore } from "./store/session";
import { useViewStore } from "./store/view";
import { strings } from "./strings";
import { Editor } from "./screens/Editor";
import { Export } from "./screens/Export";
import { Import } from "./screens/Import";
import { List } from "./screens/List";
import { Lock } from "./screens/Lock";
import { Settings } from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { Unlock } from "./screens/Unlock";
import { ExtensionAuthDialog } from "./components/ExtensionAuthDialog";

// Vault root component — session-driven state machine router.
//
// On mount: call `session_status` to learn whether a vault exists and
// whether it's locked, then route to the matching screen. While the first
// status call is in flight (phase "unknown"), show a minimal loader so the
// user never sees a flash of the wrong screen.
//
// `vault://locked` event (manual lock or idle-timeout) flips the session
// phase to "locked" via `markLocked()` and the view to "Lock" via
// `forceLock()`. The event listener is registered once and cleaned up on
// unmount.
//
// No URL routing (design.md rejected react-router hash router) — `view` in
// the Zustand view store is the single source of truth for which screen is
// rendered, gated by `phase` so a locked session can never render List.

function App() {
  const phase = useSessionStore((s) => s.phase);
  const checkStatus = useSessionStore((s) => s.checkStatus);
  const markLocked = useSessionStore((s) => s.markLocked);
  const setShortcutRoute = useSessionStore((s) => s.setShortcutRoute);
  const clearShortcutRoute = useSessionStore((s) => s.clearShortcutRoute);
  const setIdleWarning = useSessionStore((s) => s.setIdleWarning);
  const idleWarning = useSessionStore((s) => s.idleWarning);
  const idleLockEnabled = useSessionStore((s) => s.config.idle_lock_enabled);
  const view = useViewStore((s) => s.current);
  const navigate = useViewStore((s) => s.navigate);
  const forceLock = useViewStore((s) => s.forceLock);

  // Extension auth dialog state
  const authRequest = useSessionStore((s) => s.authRequest);
  const authLoading = useSessionStore((s) => s.authLoading);
  const authError = useSessionStore((s) => s.authError);
  const quickPinConfigured = useSessionStore((s) => s.quickPinConfigured);
  const setAuthRequest = useSessionStore((s) => s.setAuthRequest);
  const setAuthLoading = useSessionStore((s) => s.setAuthLoading);
  const setAuthError = useSessionStore((s) => s.setAuthError);

  // First mount: ask the backend what state we're in.
  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  // Lock event listener — manual or idle-timeout lock from the backend.
  // Order matters: `markLocked()` runs synchronously so phase flips to
  // "locked", lockKind falls back to FullyLocked, and any in-flight idle
  // warning clears immediately. Only then do we clear the shortcut route
  // and force the Lock view. The trailing `checkStatus()` is the
  // authoritative refinement that distinguishes `IdleLocked` (PIN-eligible)
  // from `FullyLocked` (master-password required) — that round-trip is
  // async and intentionally last so the gate closes synchronously.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    onVaultLocked(() => {
      markLocked();
      clearShortcutRoute();
      forceLock();
      void checkStatus();
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Not running inside Tauri (e.g. vitest jsdom) — ignore.
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [checkStatus, markLocked, clearShortcutRoute, forceLock]);

  // Startup shortcut diagnostics — check if registered hotkeys are alive.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    listen("vault://startup-shortcut-diagnostics", (e) => {
      console.log("[shortcut] startup diagnostics", e.payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Idle feedback listener — surfaced as a non-blocking warning banner.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    onVaultIdling((p) => {
      setIdleWarning(p.idle_secs > 0 ? p : null);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Not running inside Tauri (e.g. vitest jsdom) — ignore.
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [setIdleWarning]);

  // Extension auth request listener — shows PIN-per-domain dialog.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    onExternalAuthRequest((payload) => {
      if (cancelled) return;
      setAuthRequest(payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Not running inside Tauri — ignore.
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [setAuthRequest]);

  // Global shortcuts are OS-level and not deterministic in CI, so the routing
  // decision is kept as a pure seam (`resolveGlobalShortcutRoute`) and this
  // listener only applies its result to the app stores.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    onVaultGlobalShortcut(async (p) => {
      console.log("[shortcut] event received", p);
      try {
        const status = await sessionStatus();
        console.log("[shortcut] session status", status);
        const route = resolveGlobalShortcutRoute(status, p.note_id);
        console.log("[shortcut] resolved route", route);
        if (route.focusWindow) {
          console.log("[shortcut] focusing window");
          await focusMainWindow();
        }
        if (route.view === "Editor") {
          console.log("[shortcut] navigating to Editor for note", p.note_id);
          navigate("Editor", { id: p.note_id });
        } else {
          console.log("[shortcut] routing to unlock", route.unlockMode, route.pendingNoteId);
          setShortcutRoute(route.unlockMode, route.pendingNoteId);
          navigate(route.view);
        }
      } catch (e) {
        console.error("[shortcut] handler failed", e);
      }
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Not running inside Tauri (e.g. vitest jsdom) — ignore.
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [navigate, setShortcutRoute]);

  // Derive the view from phase when the view store hasn't been explicitly
  // set by a screen (e.g. on first status resolve).
  useEffect(() => {
    if (phase === "setup-needed") navigate("Setup");
    else if (phase === "locked" && view !== "Lock") navigate("Unlock");
    else if (phase === "unlocked" && (view === "Setup" || view === "Unlock" || view === "Lock")) {
      navigate("List");
    }
  }, [phase, view, navigate]);

  // Authorize extension domain with PIN
  const handleAuthSubmit = async (credential: string) => {
    if (!authRequest) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const ok = await authorizeExtensionDomain(authRequest.hostname, credential);
      if (ok) {
        setAuthRequest(null);
      } else {
        setAuthError(
          quickPinConfigured ? strings.extAuth.errorWrongPin : strings.extAuth.errorWrongMaster,
        );
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e ?? "");
      const delay = parseRateLimitDelay(message);
      setAuthError(delay !== null ? strings.unlock.rateLimited(delay) : message || strings.extAuth.errorGeneric);
    } finally {
      setAuthLoading(false);
    }
  };

  if (phase === "unknown") {
    return (
      <main className="scanlines relative flex min-h-screen items-center justify-center bg-cyber-bg font-mono">
        <p className="relative z-10 text-glow-cyan text-sm uppercase tracking-[0.4em]">
          Cargando…
        </p>
      </main>
    );
  }

  // Gate: never render an unlocked-only screen while locked.
  if (phase === "setup-needed") return <Setup />;
  if (phase === "locked") return view === "Lock" ? <Lock /> : <Unlock />;
  // phase === "unlocked"
  if (view === "Lock" || view === "Unlock" || view === "Setup") return <List />;
  if (view === "Editor") return <Editor />;
  if (view === "Export") return <Export />;
  if (view === "Import") return <Import />;
  if (view === "Settings") return <Settings />;
  return (
    <>
      <List />
      {idleWarning && idleLockEnabled && (
        <div className="fixed bottom-0 left-0 right-0 z-50 border-t border-cyber-magenta/40 bg-cyber-bg/90 px-6 py-2 text-center font-mono text-xs uppercase tracking-widest text-cyber-magenta">
          {strings.idle.warning}
        </div>
      )}
      {authRequest && (
        <ExtensionAuthDialog
          hostname={authRequest.hostname}
          itemTitle={authRequest.item_title}
          credentialMode={quickPinConfigured ? "quick-pin" : "master-password"}
          onAuthorize={handleAuthSubmit}
          onCancel={() => setAuthRequest(null)}
          error={authError}
          loading={authLoading}
        />
      )}
    </>
  );
}

export default App;
