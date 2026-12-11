// TypeScript mirror of the Rust IPC DTOs in `src-tauri/src/commands.rs` and
// `src-tauri/src/session.rs`. Tauri serializes with serde JSON by default, so
// field names here MUST match the (snake_case) Rust struct field names.
//
// Only the shapes needed for Unit 5 (setup + session) are declared here.
// Item / portability DTOs will be added in Units 6-7 when the screens that
// consume them land.

/** `commands::SessionStatus` — returned by `session_status` and `unlock_vault`. */
export type LockKind = "Unlocked" | "IdleLocked" | "FullyLocked";

export interface SessionStatus {
  /** `true` when the vault is currently locked (no DEK in memory). */
  locked: boolean;
  /** Authoritative backend lock-state discriminator. */
  lock_kind: LockKind;
  /** `true` when a vault database exists on this device. */
  setup: boolean;
  /** `true` when a persistent quick-PIN is configured for this vault. */
  quick_pin_configured: boolean;
  /** Current idle-timeout setting (seconds). */
  timeout_secs: number;
  /** Current clipboard auto-clear setting (seconds). */
  clipboard_clear_secs: number;
  /** Whether inactivity locks are enabled. */
  idle_lock_enabled: boolean;
  /** Non-blocking degraded-mode warning for auxiliary services. */
  warning?: string;
}

/** `commands::SetupResult` — returned by `setup_vault`. */
export interface SetupResult {
  db_path: string;
}

/** `commands::IdlingPayload` — emitted on `vault://idling`. */
export interface IdlingPayload {
  idle_secs: number;
  timeout_secs: number;
}

/** Payload emitted when a registered OS shortcut fires. */
export interface GlobalShortcutPayload {
  note_id: string;
}

// ---------------------------------------------------------------------------
// Item + generator DTOs (Unit 6). Field names match the snake_case Rust
// structs in `commands.rs` / `crypto.rs` exactly — single-word names are
// unchanged under Tauri's serde camelCase bridge, so the JS-side keys are
// identical to the Rust field names.
// ---------------------------------------------------------------------------

/** The three fixed item categories. No tags, no custom folders (item-management spec). */
export type Category = "login" | "card" | "note";

/**
 * `commands::ItemSummary` — per-category list/search result. The backend
 * decrypts the title in session so the list/search UI can show it without a
 * per-item `get_item` round-trip. Non-title sensitive fields are NOT included
 * (spec: "Non-title sensitive fields MUST NOT be searchable").
 */
export interface ItemSummary {
  id: string;
  category: string;
  /** Decrypted title (in session). Drives the list display + search. */
  title: string;
  /** Favorite items float to the top within their fixed category. */
  favorite: boolean;
  created_at: number;
  updated_at: number;
  /** First 6 digits of the card number (BIN — non-sensitive) for brand detection. */
  card_first6?: string;
  /** Last 4 digits of the card number for the masked list display; card items only. */
  card_last4?: string;
}

/**
 * `commands::ItemDetailDto` — full item with every field decrypted in
 * session, returned by `get_item`. `fields` is a flat name→value map; the
 * backend has already decrypted each value with the session DEK, so the
 * frontend never handles ciphertext.
 */
export interface ItemDetailDto {
  id: string;
  category: string;
  created_at: number;
  updated_at: number;
  icon_key: string | null;
  /** Field name → decrypted plaintext value. */
  fields: Record<string, string>;
}

/**
 * `crypto::PasswordGenOptions` — generator input. Defaults: length 20, all
 * four character classes enabled (spec: "sensible defaults").
 */
export interface PasswordGenOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
}

/**
 * `commands::BackupInfo` — backup slot descriptor returned by `list_backups`.
 * The one-backup-max invariant guarantees at most one entry.
 */
export interface BackupInfo {
  id: string;
  path: string;
}

/** Plaintext note shortcut metadata; never includes note content. */
export interface NoteShortcutBinding {
  item_id: string;
  hotkey: string;
}

// ---------------------------------------------------------------------------
// Browser extension DTOs — match rules (Slice C)
// ---------------------------------------------------------------------------

/** Valid selector kinds for auto-fill field matching. */
export type SelectorKind =
  | "name"
  | "id"
  | "class"
  | "autocomplete"
  | "placeholder"
  | "type";

/** One selector rule: what to match and the value to match against. */
export interface SelectorRule {
  kind: SelectorKind;
  value: string;
}

/** Selectors for one vault field (username or password). */
export interface FieldSelectors {
  selectors: SelectorRule[];
}

/** Match rules for a Login item: maps vault field names to selector lists. */
export interface MatchRules {
  username?: FieldSelectors;
  password?: FieldSelectors;
}

// ---------------------------------------------------------------------------
// Browser extension DTOs — pipe protocol (Slice D)
// ---------------------------------------------------------------------------

export const PRIMARY_ACCOUNT_ID = "primary" as const;
export const LOGIN_ACCOUNTS_PAYLOAD_VERSION = 1 as const;

export interface LoginSecondaryAccount {
  id: string;
  username: string;
  password: string;
}

export interface LoginAccountsBlob {
  version: typeof LOGIN_ACCOUNTS_PAYLOAD_VERSION;
  accounts: LoginSecondaryAccount[];
}

export interface LoginAccountSummary {
  account_id: string;
  username: string;
  is_primary: boolean;
}

/** A login item suggestion shape used by the native-messaging pipe flow. */
export interface LoginSuggestion {
  id: string;
  title: string;
  /** Decrypted match_rules JSON string or null. */
  match_rules: string | null;
  /** Username-only account summaries. Primary first when present. */
  accounts: LoginAccountSummary[];
}

/** Decrypted field values returned only after authorized native-messaging release. */
export interface FieldValues {
  fields: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Browser extension DTOs — PIN-per-domain auth (Slice G)
// ---------------------------------------------------------------------------

/** Payload for `vault://external-auth-request` and `vault://external-authorized` events. */
export interface AuthRequestPayload {
  hostname: string;
  item_title: string;
}
