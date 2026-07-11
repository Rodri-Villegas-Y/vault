import { describe, expect, it } from "vitest";

import { resolveGlobalShortcutRoute } from "../src/lib/globalShortcutRouter";
import type { SessionStatus } from "../src/types";

function status(lock_kind: SessionStatus["lock_kind"]): SessionStatus {
  return {
    locked: lock_kind !== "Unlocked",
    lock_kind,
    setup: true,
    quick_pin_configured: lock_kind !== "FullyLocked",
    timeout_secs: 300,
    clipboard_clear_secs: 20,
    idle_lock_enabled: true,
  };
}

describe("global shortcut locked-state routing", () => {
  it("global_shortcut_idle_locked_routes_to_quick_pin", () => {
    const route = resolveGlobalShortcutRoute(status("IdleLocked"), "note-idle");

    expect(route).toEqual({
      focusWindow: true,
      view: "Unlock",
      unlockMode: "quick",
      pendingNoteId: "note-idle",
    });
  });

  it("global_shortcut_full_locked_routes_to_master", () => {
    const route = resolveGlobalShortcutRoute(status("FullyLocked"), "note-full");

    expect(route).toEqual({
      focusWindow: true,
      view: "Unlock",
      unlockMode: "master",
      pendingNoteId: "note-full",
    });
  });
});
