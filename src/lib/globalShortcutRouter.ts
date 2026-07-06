import type { SessionStatus } from "../types";
import type { View } from "../store/view";

export type ShortcutUnlockMode = "quick" | "master";

export interface GlobalShortcutRoute {
  focusWindow: true;
  view: View;
  unlockMode: ShortcutUnlockMode | null;
  pendingNoteId: string;
}

export function resolveGlobalShortcutRoute(
  status: SessionStatus,
  noteId: string,
): GlobalShortcutRoute {
  if (status.lock_kind === "IdleLocked") {
    return {
      focusWindow: true,
      view: "Unlock",
      unlockMode: "quick",
      pendingNoteId: noteId,
    };
  }

  if (status.lock_kind === "FullyLocked") {
    return {
      focusWindow: true,
      view: "Unlock",
      unlockMode: "master",
      pendingNoteId: noteId,
    };
  }

  return {
    focusWindow: true,
    view: "Editor",
    unlockMode: null,
    pendingNoteId: "",
  };
}
