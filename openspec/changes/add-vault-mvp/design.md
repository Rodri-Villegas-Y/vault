# Design: Add Vault MVP

## Technical Approach

Tauri desktop app: Rust backend owns crypto, SQLite, key state, clipboard, and exports; React/Vite/TS frontend renders Spanish-only cyberpunk UI over a state-machine router. All sensitive data is encrypted per-field in SQLite via ChaCha20-Poly1305 under a random Data Encryption Key (DEK); the DEK is wrapped twice — once by Argon2id(master password) for daily unlock, once by Argon2id(BIP39 entropy) for recovery. The `.vault` file is a tiny versioned binary envelope around the same DEK-wrapped payload.

## Architecture Decisions

### Cipher: ChaCha20-Poly1305
**Choice**: `chacha20poly1305` (RustCrypto), 12-byte random nonce per field, layout `nonce || ciphertext || tag`.
**Rejected**: AES-GCM — needs AES-NI detection for constant-time safety; ChaCha20-Poly1305 is constant-time in pure software, audited, and portable across future non-x86 targets.
**Rationale**: Per-field payloads are tiny (<4 KiB); perf is irrelevant; safety and reviewability win.

### Argon2id parameters
**Choice**: m=65536 KiB (64 MiB), t=3, p=4, salt=32 bytes random per KDF (one for password, one for mnemonic).
**Rationale**: Desktop, user tolerates ~0.5–1s on unlock; stronger than OWASP interactive minimum. Params persisted in `vault_meta` so future re-derivation matches.

### Key model — wrapped DEK
**Choice**: Random 32-byte DEK generated at setup. `pw_wrap = ChaCha( DEK, Argon2id(pw, pw_salt) )`; `mnem_wrap = ChaCha( DEK, Argon2id(entropy, mnem_salt) )`. Both wraps stored in `vault_meta`.
**Rationale**: Lets the recovery phrase re-derive the SAME data key without ever persisting the mnemonic. Daily unlock uses `pw_wrap` only; recovery path uses `mnem_wrap`.

### BIP39 — recovery only
**Choice**: `bip39` crate; 24-word phrase from 256-bit entropy at setup. Entropy never persists; system displays phrase ONCE. Recovery flow: user re-enters words → `Mnemonic→entropy bytes` → Argon2id(entropy, mnem_salt) → unwrap DEK → vault usable; master password is then re-establishable via a re-wrap (MVP: re-set master pw writes a new `pw_wrap`).
**Rejected**: deriving data key directly from mnemonic (loses per-user secret differentiation).

### Key-in-memory — Rust state, zeroized
**Choice**: `AppSession: { dek: Zeroizing<[u8;32]>, last_activity: Arc<AtomicU64>, clipboard_owner: Mutex<Option<Vec<u8>>> }` held in `tauri::State<Mutex<Option<AppSession>>>`. A tokio interval task (15s tick) compares `now − last_activity` to timeout; any Tauri command invoke bumps `last_activity`. Lock drops and zeroizes `dek`, clears vault-owned clipboard, resets timer.
**Rejected**: storing key in frontend/JS — would cross IPC and live in webview memory.

### Clipboard auto-clear
**Choice**: `arboard` crate. On copy, store the bytes we set in `clipboard_owner` and spawn `tokio::time::sleep(timeout)`; on fire, only clear if current clipboard equals our bytes (prevents clobbering other apps). Lock uses the same guarded clear.

### Frontend state & routing
**Choice**: Zustand stores (`session`, `view`, `items`); Tauri webview has no URL routing → explicit `view` state machine: `Locked | Setup | Unlock | List | Editor | Settings | Export | Import`. Components: `screens/` (containers), `components/` (presentational: NeonButton, FieldRow, ItemCard), `containers/` (ItemListContainer, GeneratorPanel).
**Rejected**: react-router hash router — unnecessary navigation surface for a single-window app.

## Data Flow

```
Unlock:    pw ─IPC─► unlock_vault ─Argon2id─► KEK ─ChaCha unwrap─► DEK ─► AppSession.dek
Create:    item ─IPC─► create_item ─ChaCha(DEK,nonce) per field─► SQLite item_fields
Copy:      field ─IPC─► copy_field ─decrypt─► arboard.set ─► clipboard_owner = bytes ─► timer
Export:    pw ─► rewrap DEK ─Borsh payload─► ChaCha(KEK) ─► .vault bytes
Import:    .vault ─► magic+version ─► unwrap ─► demote active→backup ─► new active
Lock:      timeout/manual ─► drop DEK ─► guarded clipboard clear ─► view=Locked
```

## SQLite Schema

Two physical DB files per slot (`active.db`, optional `backup.db`) + `registry.json` mapping `active`/`backup` to file paths and ids.

```sql
-- in every vault DB (plaintext within db; sensitive values are ciphertext)
CREATE TABLE vault_meta(
  key TEXT PRIMARY KEY, value BLOB );
-- keys: db_id, argon2_salt, argon2_m, argon2_t, argon2_p,
--       mnem_salt, cipher='chacha20poly1305', fmt_version, created_at,
--       mnemonic_ack BOOLEAN, pw_wrap BLOB, mnem_wrap BLOB

CREATE TABLE items(
  id TEXT PRIMARY KEY,            -- uuid
  category TEXT NOT NULL,         -- 'login'|'card'|'note' (plaintext metadata)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  icon_key TEXT                   -- non-sensitive metadata, nullable
);

CREATE TABLE item_fields(
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  name TEXT NOT NULL,             -- title|url|username|password|notes|
                                  -- cardholder|number|expiry|cvv|content
  nonce BLOB NOT NULL,            -- 12 bytes
  ciphertext BLOB NOT NULL,
  PRIMARY KEY(item_id, name)
);
```
Plaintext: ids, category, timestamps, icon_key, vault_meta salts+params+wraps. Sensitive (encrypted): every field value incl. title.

## Tauri Command Surface

| Command | Input | Output |
|---|---|---|
| `setup_vault` | `{ master_pw, mnemonic_confirm?: string[], ack_mnemonic: bool }` | `{ db_path, mnemonic: string[] }` |
| `unlock_vault` | `{ master_pw }` | `{ ok: bool, delay_ms?: u32 }` (rate-limited on fail) |
| `recover_with_mnemonic` | `{ words: string[], new_master_pw }` | `{ ok: bool }` |
| `lock_vault` | `{}` | `{}` |
| `session_status` | `{}` | `{ locked: bool, timeout_sec: u32 }` |
| `set_session_config` | `{ timeout_sec?, clipboard_timeout_sec? }` | `{}` |
| `list_items` | `{ category }` | `Item[]` *(title decrypted in session)* |
| `search_items` | `{ category, query }` | `Item[]` *(title-only)* |
| `get_item` | `{ id }` | `ItemDetail` |
| `create_item` | `{ category, fields: map }` | `{ id }` |
| `update_item` | `{ id, fields: map }` | `{}` |
| `delete_item` | `{ id }` | `{}` |
| `generate_password` | `{ length, lower, upper, digits, symbols }` | `string` |
| `copy_field` | `{ item_id, name }` | `{}` |
| `export_vault` | `{ master_pw, out_path }` | `{}` |
| `import_vault` | `{ path, master_pw }` | `{ imported_id }` |
| `switch_to_backup` | `{}` | `{ active_id, backup_id }` |
| `list_backups` | `{}` | `BackupInfo[]` |
Events emitted to frontend: `vault://locked`, `vault://idling`, `vault://clipboard-cleared`.

## `.vault` Binary Layout

```
offset  bytes  field
0       4      magic = b"VULT"
4       2      version (u16 LE) — MVP=1; importer rejects !=1
6       4      argon2_m (u32 LE)
10      4      argon2_t (u32 LE)
14      4      argon2_p (u32 LE)
18      32     pw_salt
50      32     mnem_salt
82      12     nonce
94      N      ciphertext = ChaCha20Poly1305( KEK_pw, nonce, Borsh(VaultPayload) )
94+N    16     tag
```
Borsh `VaultPayload { db_id: String, created_at: i64, items: Vec<ItemDto>, argon2_m:u32, argon2_t:u32, argon2_p:u32 }`. Format versioning: bump `version` on schema breaks; importer errors with named unsupported version.

## Cyberpunk Theme

`tailwind.config.ts`: palette `neon #00f0ff`, `magenta #ff00aa`, `bg #05060f`, `panel #0a0f1c`; glow via `boxShadow` + `textShadow` CSS variables. `index.css`: `.scanlines::after` overlay, `.glitch` keyframe clip anim, neon focus rings. Spanish-only copy in a `strings.ts` constant; no i18n.

## Threat Model

**Protected:** offline attacker reading `active.db`/`.vault` (only ciphertext + non-sensitive metadata); residual clipboard exposure (guarded auto-clear + clear-on-lock); session key in webview (kept in Rust, never crosses IPC).
**NOT protected:** malware/admin on running machine (memory inspectable, DEK recoverable while unlocked); keyloggers / screen capture (out of MVP scope); cold-boot across power cycles (key zeroized but OS may page — mitigate by avoiding swap of `dek`: keep in locked Rust heap; full swap disable is OS policy, out of scope).

## Testing Strategy

| Layer | What | How |
|---|---|---|
| Unit (Rust) | Argon2id rewrap/unwrap, ChaCha per-field, password generator classes+RNG, .vault en/decode, version rejection | `cargo test`, known-vectors, golden blobs |
| Unit (Rust) | SQLite schema, per-field CRUD, backup demote/switch, registry invariants | in-memory `rusqlite`, temp dir |
| Integration | Tauri command round-trips (setup→unlock→create→lock), clipboard guarded clear | `tauri::test`, mock clipboard |
| Frontend | Zustand state transitions, generators form, item editors | Vitest + RTL |
| E2E | full setup → CRUD → export → import → switch backup on a second machine fixture | tauri-driver + Playwright |

## File Changes

| File | Action | Description |
|---|---|---|
| `src-tauri/src/main.rs` | Create | Tauri entry, command registration, state wiring |
| `src-tauri/src/crypto.rs` | Create | Argon2id, ChaCha wrap/unwrap, password gen CSPRNG |
| `src-tauri/src/db.rs` | Create | schema, per-field CRUD, registry, backup demote/switch |
| `src-tauri/src/session.rs` | Create | AppSession, idle timer, zeroize, lock |
| `src-tauri/src/clipboard.rs` | Create | guarded arboard copy + auto-clear |
| `src-tauri/src/format.rs` | Create | `.vault` en/decode + versioning |
| `src-tauri/src/bip39.rs` | Create | mnemonic gen, recovery unwrap |
| `src/screens/`, `src/components/`, `src/containers/`, `src/store/` | Create | React UI, Zustand, strings |
| `tailwind.config.ts`, `src/index.css` | Create | cyberpunk theme |
| `Cargo.toml`, `package.json`, `tauri.conf.json` | Create | dependency wiring |

## Migration / Rollout

Greenfield — no migration. Future schema changes bump `.vault` `version`; importer rejects older/newer explicitly. DB schema versioning deferred to post-MVP (single `fmt_version=1`).

## Open Questions

- [ ] Argon2id `p=4` parallelism vs available cores on low-end Windows boxes — confirm ≤1s at setup; may fall back to `p=2`.
- [ ] BIP39 re-wrap of `pw_wrap` on recovery: confirm product wants re-set-master-password step or keep mnemonic-only session for MVP.
- [ ] Ensure `DEK` is never paged: investigate Windows `VirtualLock` for the zeroizing buffer; may drop to “best effort” documented limit.