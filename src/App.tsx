import { useEffect } from "react";

import { onVaultIdling, onVaultLocked } from "./lib/tauri";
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
  const setIdleWarning = useSessionStore((s) => s.setIdleWarning);
  const idleWarning = useSessionStore((s) => s.idleWarning);
  const view = useViewStore((s) => s.current);
  const navigate = useViewStore((s) => s.navigate);
  const forceLock = useViewStore((s) => s.forceLock);

  // First mount: ask the backend what state we're in.
  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  // Lock event listener — manual or idle-timeout lock from the backend.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    onVaultLocked(() => {
      markLocked();
      forceLock();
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
  }, [markLocked, forceLock]);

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

  // Derive the view from phase when the view store hasn't been explicitly
  // set by a screen (e.g. on first status resolve).
  useEffect(() => {
    if (phase === "setup-needed") navigate("Setup");
    else if (phase === "locked" && view !== "Lock") navigate("Unlock");
    else if (phase === "unlocked" && (view === "Setup" || view === "Unlock" || view === "Lock")) {
      navigate("List");
    }
  }, [phase, view, navigate]);

  if (phase === "unknown") {
    return (
      <main className="scanlines relative flex min-h-screen items-center justify-center bg-cyber-bg font-mono">
        <div className="scan-beam" aria-hidden="true" />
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
      {idleWarning && (
        <div className="fixed bottom-0 left-0 right-0 z-50 border-t border-cyber-magenta/40 bg-cyber-bg/90 px-6 py-2 text-center font-mono text-xs uppercase tracking-widest text-cyber-magenta">
          {strings.idle.warning}
        </div>
      )}
    </>
  );
}

export default App;
