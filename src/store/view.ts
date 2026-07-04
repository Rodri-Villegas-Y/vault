import { create } from "zustand";

import type { Category } from "../types";

export type ViewMode = "list" | "grid";

// View state machine for the Vault single-window app.
//
// Tauri's webview has no URL routing (design.md rejected react-router hash
// router) — navigation is an explicit state transition driven by session
// state and user actions. `view` is the single source of truth for which
// screen is rendered by <App />.
//
// Transitions are NOT enforced here (any screen can navigate to any other);
// the guard logic lives in the session store (which screen is *allowed* to
// show given the current session state) and in the screens themselves
// (e.g. Setup only calls navigate("List") after a successful setup_vault).
//
// `editorContext` carries the payload the Editor screen needs when the view
// transitions to "Editor": an `id` to edit an existing item, or a `category`
// to suggest for a new item. It is cleared on every non-Editor navigation so
// stale context never leaks across screens.

export type View =
  | "Setup" // first-run: no vault yet
  | "Unlock" // vault exists, session locked, user-initiated
  | "Lock" // session auto-locked by idle timer
  | "List" // session unlocked → item list (Unit 6)
  | "Editor" // edit/create an item (Unit 6)
  | "Settings" // session config + backups (Unit 7)
  | "Export" // .vault export dialog (Unit 7)
  | "Import"; // .vault import dialog (Unit 7)

/** Payload for the Editor view. Either `id` (edit) or `category` (new). */
export interface EditorContext {
  /** Present = edit an existing item; absent = create a new one. */
  id?: string;
  /** Suggested category for a new item (ignored when editing an existing item). */
  category?: Category;
}

interface ViewState {
  current: View;
  /** Currently selected item category tab (lived in <List> local state before Slice A). */
  category: Category;
  /** List display density; persists while navigating between List and Editor. */
  viewMode: ViewMode;
  /** Monotonic refresh signal; <ItemListContainer> refetches when it changes. */
  listRevision: number;
  /** Editor payload; only meaningful when `current === "Editor"`. */
  editorContext: EditorContext | null;
  /** Replace the current view. `ctx` is stored only when navigating to Editor. */
  navigate: (view: View, ctx?: EditorContext) => void;
  /** Update the selected category tab. */
  setCategory: (category: Category) => void;
  /** Switch between single-column rows and compact grid tiles. */
  setViewMode: (mode: ViewMode) => void;
  /** Trigger a list refetch without changing category or query. */
  refreshList: () => void;
  /** Convenience for the auto-lock path: forces back to Lock view. */
  forceLock: () => void;
}

export const useViewStore = create<ViewState>((set) => ({
  // Initial view is overwritten by <App /> after it checks session_status on
  // mount. Setup is the safest default — a brand-new device has no vault.
  current: "Setup",
  category: "login",
  viewMode: "list",
  listRevision: 0,
  editorContext: null,
  navigate: (view, ctx) =>
    set(
      view === "Editor"
        ? { current: view, editorContext: ctx ?? null }
        : { current: view, editorContext: null },
    ),
  setCategory: (category) => set({ category }),
  setViewMode: (viewMode) => set({ viewMode }),
  refreshList: () => set((s) => ({ listRevision: s.listRevision + 1 })),
  forceLock: () => set({ current: "Lock", editorContext: null }),
}));
