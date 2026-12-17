# AGENTS.md

Guide for coding agents working in this repository. The README covers what Vault
is and how to build/install it; this file covers how to change it safely.

## Project at a glance

Vault is a local-first password manager for Windows: Tauri v2 (Rust) shell,
React + Vite + TypeScript UI, SQLite storage with ChaCha20-Poly1305 field
encryption and an Argon2id-derived key. A Chrome/Firefox extension talks to the
app through a Native Messaging Host sidecar (`vault-nm-host`).

| Path | What lives there |
|------|------------------|
| `src/screens/` | One file per screen (Setup, Unlock, List, Editor, Import, Export, Settings, Lock) |
| `src/components/` | Shared components (dialogs, inputs, `TitleBar`, `FindBar`, `MatrixRain`, `NoteViewer`) |
| `src/store/` | Zustand stores (`appearance`, `session`, `view`) |
| `src/lib/` | Pure helpers (Tauri IPC wrappers, login accounts, card brand, shortcuts) |
| `src/strings.ts` | Every user-visible UI text (Spanish-only, no i18n layer) |
| `src/index.css` | Theme tokens (`--c-*` RGB triplets) and global styles |
| `src-tauri/src/` | Rust backend: `commands.rs`, `crypto.rs`, `db.rs`, `session.rs`, `format.rs`, `pipe_server.rs` |
| `src-tauri/native-host/` | Native Messaging Host crate (`vault-nm-host`) |
| `src-tauri/capabilities/default.json` | Tauri window permissions |
| `extension/` | Browser extension (manifest v3, content script, service worker) |
| `openspec/`, `odd/`, `sdd/` | Historical specs and change notes — reference only, never edit to change current behaviour |

## Commands

```bash
npm install
npm run build:nm-host:release   # once per clone: builds the sidecar Tauri requires to compile
npm run tauri dev               # full desktop app
npm run dev                     # UI only in a browser (no backend)
npm test                        # Vitest (frontend)
npx tsc --noEmit -p .           # type check
npm run test:e2e                # Node e2e suite
npm run test:playwright         # browser e2e (extension)
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml -p vault-nm-host
cargo fmt --check && cargo clippy -- -D warnings && cargo check   # run inside src-tauri/
```

CI runs `npm test`, `npm run build`, `cargo fmt --check`, `cargo clippy -- -D warnings`,
`cargo check` and both Rust test suites.

## Conventions

- **Language:** code, comments, identifiers, commit messages, tests and docs are
  in English. Only `src/strings.ts` and user-facing docs (this repo's README) are
  in Spanish. New UI text goes into `src/strings.ts`, never hardcoded in JSX.
- **Themes:** colours are RGB triplets in CSS variables (`--c-bg`, `--c-panel`,
  `--c-neon`, `--c-magenta`, `--c-purple`, `--c-text`, `--glow-*`,
  `--scanline-alpha`) defined per `[data-theme="…"]` in `src/index.css`; Tailwind
  maps them in `tailwind.config.ts` (`bg-cyber-bg`, `text-cyber-neon`, …).
  A new theme needs: a `ThemeId` entry and `THEMES` row in `src/store/appearance.ts`
  and a token block in `src/index.css` — no component changes. Theme-specific
  chrome lives in the theme block itself (e.g. Matrix makes `main.bg-cyber-bg`
  transparent so the `MatrixRain` canvas shows through).
- **Window chrome:** the window runs undecorated (`decorations: false`); the frame
  is `src/components/TitleBar.tsx`. If you add a window operation, add the
  matching `core:window:allow-*` permission in
  `src-tauri/capabilities/default.json`. `window-state` explicitly excludes
  `StateFlags::DECORATIONS` — do not restore that flag or the native title bar
  comes back.
- **Screens:** each screen's root is `<main className="scanlines relative flex min-h-screen …">`.
  `min-h-screen` is overridden in `tailwind.config.ts` to subtract `--titlebar-h`
  (set by `TitleBar`); keep using `min-h-screen` instead of `h-screen`/`100vh`.
- **Notes markup:** `<# label: #>` inline comment, `<$ secret $>` masked secret,
  `<!` / `!>` multi-line copy block. Masking is visual only: the real value is in
  the DOM and readable on copy or edit. Never log or persist note contents, and
  keep secrets out of swipe/clipboard logs.
- **IPC:** Tauri invoke args are camelCase on the JS side and map to snake_case
  Rust parameters; keep the camelCase/snake_case pairing exact.

## Testing

- Frontend tests are Vitest + Testing Library, colocated in `__tests__/` next to
  the module. jsdom is the environment; Tauri modules are mocked per test with
  `vi.mock("@tauri-apps/api/…")`.
- Behaviour changes: write the test first, see it fail for the right reason,
  then fix. Assert through public surfaces (roles, labels, `data-testid`) and
  cover each requested rule, its boundaries and its errors.
- Rust: unit tests live in `#[cfg(test)] mod tests` inside the module they test;
  integration tests are in `src-tauri/tests/integration.rs`.
- The missing 2D canvas in jsdom is stubbed per test (see
  `src/components/__tests__/MatrixRain.test.tsx`); animation frames are driven
  manually with stubbed `requestAnimationFrame`.

## Gotchas

- `src-tauri/binaries/vault-nm-host-x86_64-pc-windows-msvc.exe` is gitignored but
  required for `cargo check`/`tauri dev`; build it with `npm run build:nm-host:release`.
- `src-tauri/gen/schemas` is generated; check new permission IDs there before
  adding them to a capability file.
- On Windows checkouts with `core.autocrlf` the working tree may show whole-file
  diffs. Before committing, verify with `git diff --ignore-cr-at-eol` and stage
  only the intended files; never reformat unrelated lines.
- Commit messages follow Conventional Commits (`feat(...)`, `fix(...)`, `docs(...)`).
  Never commit `.env`, keys, the sidecar binary, build output or `node_modules`.
