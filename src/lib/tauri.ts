import { invoke } from "@tauri-apps/api/core";
import { type UnlistenFn, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type {
  AuthRequestPayload,
  BackupInfo,
  Category,
  FieldValues,
  GlobalShortcutPayload,
  IdlingPayload,
  ItemDetailDto,
  ItemSummary,
  LoginSuggestion,
  NoteShortcutBinding,
  PasswordGenOptions,
  SessionStatus,
  SetupResult,
} from "../types";

// Typed wrappers around the Tauri `invoke` IPC for the session/setup command
// surface (6 of the 18 registered commands). Item and portability command
// wrappers land in Units 6-7 alongside the screens that consume them.
//
// Field names in the invoke args MUST be camelCase on the JS side and
// snake_case on the Rust side — Tauri's default serde bridge maps
// `masterPassword` (JS) → `master_password` (Rust) automatically via the
// `tauri::command` macro arg renaming. Each Rust `#[tauri::command]` here
// uses snake_case param names (see `src-tauri/src/lib.rs`), and Tauri
// converts the incoming camelCase keys to match them.

// ---------------------------------------------------------------------------
// Event channel names — mirror `lib.rs` EVENT_LOCKED / EVENT_IDLING /
// EVENT_CLIPBOARD_CLEARED.
// ---------------------------------------------------------------------------

export const VAULT_EVENTS = {
  locked: "vault://locked",
  idling: "vault://idling",
  clipboardCleared: "vault://clipboard-cleared",
  globalShortcut: "vault://global-shortcut",
  externalAuthRequest: "vault://external-auth-request",
  externalAuthorized: "vault://external-authorized",
} as const;

// ---------------------------------------------------------------------------
// Session / setup commands
// ---------------------------------------------------------------------------

/** `setup_vault(master_password)` → `SetupResult { db_path }`. */
export function setupVault(masterPassword: string): Promise<SetupResult> {
  return invoke<SetupResult>("setup_vault", { masterPassword });
}

/**
 * `unlock_vault(master_password)` → `SessionStatus`.
 *
 * On wrong password the backend sleeps a bounded rate-limit delay then
 * rejects with `VaultError::RateLimited { delay_ms }`, which Tauri
 * serializes to the Display string:
 *   "unlock failed; rate-limited, retry after <delay_ms> ms".
 * Use {@link parseRateLimitDelay} to surface the wait to the user.
 */
export function unlockVault(masterPassword: string): Promise<SessionStatus> {
  return invoke<SessionStatus>("unlock_vault", { masterPassword });
}

/** `unlock_quick(pin)` → `SessionStatus`. Only valid for idle-locked sessions. */
export function unlockQuick(pin: string): Promise<SessionStatus> {
  return invoke<SessionStatus>("unlock_quick", { pin });
}

/** `lock_vault()` → `()`. Emits `vault://locked` from the backend. */
export function lockVault(): Promise<void> {
  return invoke<void>("lock_vault");
}

/** `session_status()` → `SessionStatus`. */
export function sessionStatus(): Promise<SessionStatus> {
  return invoke<SessionStatus>("session_status");
}

/**
 * `set_quick_pin(new_pin, master_password)` → `()`.
 * Master-password-gated: re-mints `quick_wrap` with a new PIN.
 */
export function setQuickPin(newPin: string, masterPassword: string): Promise<void> {
  return invoke<void>("set_quick_pin", { newPin, masterPassword });
}

/**
 * `clear_quick_pin(master_password)` → `()`.
 * Master-password-gated: zeroizes `quick_wrap` + clears `quick_salt`.
 */
export function clearQuickPin(masterPassword: string): Promise<void> {
  return invoke<void>("clear_quick_pin", { masterPassword });
}

/**
 * `set_session_config(timeout_secs?, clipboard_clear_secs?, idle_lock_enabled?)` → `()`.
 * Both args are optional; pass `undefined` to leave a field unchanged.
 * Backend validates timeout ≥ 5s and clipboard_clear ∈ [10, 30]s.
 */
export function setSessionConfig(opts: {
  timeoutSecs?: number;
  clipboardClearSecs?: number;
  idleLockEnabled?: boolean;
}): Promise<void> {
  return invoke<void>("set_session_config", {
    timeoutSecs: opts.timeoutSecs,
    clipboardClearSecs: opts.clipboardClearSecs,
    idleLockEnabled: opts.idleLockEnabled,
  });
}

// ---------------------------------------------------------------------------
// Event listeners
// ---------------------------------------------------------------------------

/**
 * Subscribe to `vault://locked` (manual or idle-timeout lock).
 * Returns an unlisten function — call it in the effect cleanup.
 */
export function onVaultLocked(cb: () => void): Promise<UnlistenFn> {
  return listen<void>(VAULT_EVENTS.locked, () => cb());
}

/**
 * Subscribe to `vault://idling` — periodic idle counter for UI feedback.
 * Payload: `{ idle_secs, timeout_secs }`.
 */
export function onVaultIdling(cb: (p: IdlingPayload) => void): Promise<UnlistenFn> {
  return listen<IdlingPayload>(VAULT_EVENTS.idling, (e) => cb(e.payload));
}

/** Subscribe to `vault://clipboard-cleared`. */
export function onVaultClipboardCleared(cb: () => void): Promise<UnlistenFn> {
  return listen<void>(VAULT_EVENTS.clipboardCleared, () => cb());
}

/** Subscribe to registered global-shortcut activations. */
export function onVaultGlobalShortcut(
  cb: (p: GlobalShortcutPayload) => void,
): Promise<UnlistenFn> {
  return listen<GlobalShortcutPayload>(VAULT_EVENTS.globalShortcut, (e) => cb(e.payload));
}

/** Restore, show and focus the app window after a global shortcut activation. */
export async function focusMainWindow(): Promise<void> {
  const win = getCurrentWindow();
  await win.unminimize();
  await win.show();
  await win.setFocus();
}

// ---------------------------------------------------------------------------
// Error parsing helpers
// ---------------------------------------------------------------------------

/**
 * Extract the rate-limit delay (ms) from a rejected `unlock_vault` error.
 * The backend Display string is:
 *   "unlock failed; rate-limited, retry after <delay_ms> ms"
 * Returns `null` if the error isn't a rate-limit rejection.
 */
export function parseRateLimitDelay(error: unknown): number | null {
  if (typeof error !== "string") return null;
  const m = error.match(/retry after\s+(\d+)\s+ms/i);
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------
// Item + generator commands (Unit 6)
// ---------------------------------------------------------------------------

/**
 * `list_items(category?)` → `ItemSummary[]`. The backend decrypts each item's
 * title in session. Pass `undefined` to union all three fixed categories.
 */
export function listItems(category?: Category): Promise<ItemSummary[]> {
  return invoke<ItemSummary[]>("list_items", { category });
}

/**
 * `search_items(query, category?)` → `ItemSummary[]`. Title-only match within
 * a category (or across all three when `category` is `undefined`). Non-title
 * sensitive fields are never decrypted for search (item-management spec).
 */
export function searchItems(query: string, category?: Category): Promise<ItemSummary[]> {
  return invoke<ItemSummary[]>("search_items", { query, category });
}

/** `get_item(id)` → `ItemDetailDto` (all fields decrypted in session). */
export function getItem(id: string): Promise<ItemDetailDto> {
  return invoke<ItemDetailDto>("get_item", { id });
}

/** `create_item(category, fields)` → new item id. Per-field encrypts values. */
export function createItem(category: Category, fields: Record<string, string>): Promise<string> {
  return invoke<string>("create_item", { category, fields });
}

/** `update_item(id, fields)` → `()`. Partial upsert of supplied fields. */
export function updateItem(id: string, fields: Record<string, string>): Promise<void> {
  return invoke<void>("update_item", { id, fields });
}

/** `delete_item(id)` → `()`. Cascades the item's encrypted fields. */
export function deleteItem(id: string): Promise<void> {
  return invoke<void>("delete_item", { id });
}

/** `set_favorite(id, favorite)` → `()`. Favorites re-sort within category. */
export function setFavorite(id: string, favorite: boolean): Promise<void> {
  return invoke<void>("set_favorite", { id, favorite });
}

/** `list_note_shortcuts()` → current plaintext shortcut metadata only. */
export function listNoteShortcuts(): Promise<NoteShortcutBinding[]> {
  return invoke<NoteShortcutBinding[]>("list_note_shortcuts");
}

/** `set_note_shortcut(item_id, hotkey)` → conflict-validated binding. */
export function setNoteShortcut(itemId: string, hotkey: string): Promise<void> {
  return invoke<void>("set_note_shortcut", { itemId, hotkey });
}

/** `clear_note_shortcut(item_id)` → idempotently clears one note binding. */
export function clearNoteShortcut(itemId: string): Promise<void> {
  return invoke<void>("clear_note_shortcut", { itemId });
}

/**
 * `generate_password(options)` → generated password string. Stateless — works
 * whether the vault is locked or not; the spec uses it for Login items.
 */
export function generatePassword(options: PasswordGenOptions): Promise<string> {
  return invoke<string>("generate_password", { options });
}

// ---------------------------------------------------------------------------
// Clipboard + portability commands (Unit 7)
// ---------------------------------------------------------------------------

/**
 * `copy_field(item_id, field_name)` → `()`. Decrypts the field in session and
 * places it on the system clipboard with guarded auto-clear. The backend emits
 * `vault://clipboard-cleared` when the timer fires.
 */
export function copyField(itemId: string, fieldName: string): Promise<void> {
  return invoke<void>("copy_field", { itemId, fieldName });
}

/**
 * `export_vault(path, master_password)` → `()`. Writes a versioned `.vault`
 * file; the master password re-derives the envelope KEK (data-portability spec).
 */
export function exportVault(path: string, masterPassword: string): Promise<void> {
  return invoke<void>("export_vault", { path, masterPassword });
}

/**
 * `import_vault(path, master_password)` → `SessionStatus`. Decrypts a `.vault`
 * file and loads it as the active vault, demoting any existing active vault to
 * backup. The backend auto-unlocks the imported vault on success and returns
 * the fresh session snapshot so the frontend can refresh immediately.
 */
export function importVault(path: string, masterPassword: string): Promise<SessionStatus> {
  return invoke<SessionStatus>("import_vault", { path, masterPassword });
}

/** `switch_to_backup()` → `()`. Swaps active/backup vaults (locks session). */
export function switchToBackup(): Promise<void> {
  return invoke<void>("switch_to_backup");
}

/** `list_backups()` → `BackupInfo[]`. At most one backup slot per invariant. */
export function listBackups(): Promise<BackupInfo[]> {
  return invoke<BackupInfo[]>("list_backups");
}

// ---------------------------------------------------------------------------
// Extension commands (Slice D)
// ---------------------------------------------------------------------------

/**
 * `search_logins_by_hostname(hostname)` → `LoginSuggestion[]`.
 * Scans all login items, decrypts the `url` field, extracts the hostname,
 * and returns matching items with decrypted titles and match_rules.
 * Requires an unlocked session.
 */
export function searchLoginsByHostname(hostname: string): Promise<LoginSuggestion[]> {
  return invoke<LoginSuggestion[]>("search_logins_by_hostname", { hostname });
}

/**
 * `get_login_fields_by_id(item_id, fields)` → `FieldValues`.
 * Decrypts only the requested fields for a single login item.
 * Requires an unlocked session.
 */
export function getLoginFields(id: string, fields: string[]): Promise<FieldValues> {
  return invoke<FieldValues>("get_login_fields_by_id", { itemId: id, fields });
}

// ---------------------------------------------------------------------------
// Extension commands — PIN-per-domain auth (Slice G)
// ---------------------------------------------------------------------------

/**
 * `authorize_extension_domain(hostname, credential)` → `boolean`.
 * Uses the quick-PIN when configured; otherwise falls back to the master
 * password. Wrong credentials are rate-limited server-side and reject with the
 * same `retry after <delay_ms> ms` contract used by unlock flows.
 */
export function authorizeExtensionDomain(hostname: string, credential: string): Promise<boolean> {
  return invoke<boolean>("authorize_extension_domain", { hostname, credential });
}

/** `list_authorized_extension_sites()` → hostnames currently authorized for browser autofill. */
export function listAuthorizedExtensionSites(): Promise<string[]> {
  return invoke<string[]>("list_authorized_extension_sites");
}

/** `revoke_extension_site(hostname)` → whether a persisted authorization was removed. */
export function revokeExtensionSite(hostname: string): Promise<boolean> {
  return invoke<boolean>("revoke_extension_site", { hostname });
}

/**
 * Subscribe to `vault://external-auth-request` — the pipe server received
 * a credential request for an unauthorized domain.
 */
export function onExternalAuthRequest(
  cb: (p: AuthRequestPayload) => void,
): Promise<UnlistenFn> {
  return listen<AuthRequestPayload>(VAULT_EVENTS.externalAuthRequest, (e) => cb(e.payload));
}

/**
 * Subscribe to `vault://external-authorized` — the user authorized a domain
 * with their quick-PIN.
 */
export function onExternalAuthorized(
  cb: (p: AuthRequestPayload) => void,
): Promise<UnlistenFn> {
  return listen<AuthRequestPayload>(VAULT_EVENTS.externalAuthorized, (e) => cb(e.payload));
}

// ---------------------------------------------------------------------------
// Extension commands — Registry registration (Slice H.5)
// ---------------------------------------------------------------------------

/**
 * `register_extension_browser(extension_id)` → success message string.
 * Writes the NM host manifest JSON and Windows registry keys for Chrome and Firefox.
 * This is the fallback path when the installer post-install script fails.
 */
export function registerExtensionBrowser(extensionId: string): Promise<string> {
  return invoke<string>("register_extension_browser", { extensionId });
}
