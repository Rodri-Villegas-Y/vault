# Delta Spec Index — vault-ux-phase3

Phase-3 UX/feature bundle layered on the archived `vault-ux-phase2`. Browser extension explicitly out of scope. Spanish UI only. Strict TDD (cargo test from `src-tauri/` + Vitest). No DB schema change; no `FMT_VERSION` bump; `quick_wrap`/`quick_salt` remain ephemeral in-memory only.

| Capability | Delta | Summary |
|------------|-------|---------|
| `vault-session` | ADDED | `set_quick_pin` + `clear_quick_pin` commands, master-password-verified BEFORE re-mint/zeroize, fully-unlocked-session-only (`state.session.is_some()`) invariant; wrong-password rejects WITHOUT mutating existing wrap; idle-locked and fully-locked attempts rejected; security-threat-model encoded inline. |
| `vault-setup` | MODIFIED | Setup wizard MUST NOT collect a quick-PIN — first-set deferred to Settings (one-sentence delta + scenario). |
| `item-management` | ADDED + MODIFIED | Keystone: generalize `noteReadMode` → category-agnostic `readMode` (Login/Card/Note open in VIEW by default; "Editar" toggles EDIT; "Generar" is Edit-mode-only). Hide `editor-category-tabs` when `!isNew`. Real `values.title` on the h1 in VIEW mode. Delete only in EDIT mode. Multiline CopyButton BELOW the textarea (`trailing` stays inline). Escape coordinate behaviour (dialog-close → revert-to-view → navigate List; gated `!confirmingDelete`). Note fullscreen panel gate `category === "note"` (new + existing; logins/cards stay `max-w-2xl`). `ScrollToTopButton` note-only, `scrollY > threshold` show, `window.scrollTo({top:0,behavior:"smooth"})`, z-index below idle banner. Icon affordances via `lucide-react` ( IconButton wrapper, always Spanish `aria-label`); header/footer text `NeonButton`s UNCHANGED. View-mode toggle + "Nuevo" become icon buttons. |
| `clipboard-security` | ADDED + MODIFIED | Native HTML `title` + Spanish `aria-label` on the two login per-row copy icons (`contraseña` vs `url`); NO custom tooltip library. Login/Card VIEW-mode copy mirrors the `NoteViewer` copyable read-only pattern; auto-clear / Clear-on-Lock symmetric. Per-row list coverage now covers the icon affordances. Test contract: assert on `title`/`aria-label`, not visual hover. |
| `password-generator` | MODIFIED (small) | "Generar" trigger becomes an icon button; Edit-mode-only inside the login editor. Generation behaviour unchanged — icon/attribution ownership cross-referenced to item-management Icon Affordances. |
| `data-portability` | ADDED (out-of-scope marker) | Explicit NO change to export schema, `VaultPayloadVersioned`, `Export`/`Import`, or `FMT_VERSION`; `quick_wrap`/`quick_salt` never appear in the payload. |

## Coverage summary

- Happy paths: covered (correct master change/clear; View-mode open for Login/Card/Note; Escape paths; scroll-to-top show/click; icon affordances render).
- Edge cases: covered (wrong master rejects WITHOUT mutating; malformed PIN; idle-locked + fully-locked rejections; new-note vs existing vs login/card width gates; jsdom scroll/hover mock contracts).
- Error states: covered (wrong-master rejection; no-active-session; validation errors; Escape within `ConfirmDialog`).

##/out-of-scope markers

- Browser extension (auto-fill / integration) — explicitly out; pending a separate change.
- Setup wizard quick-PIN step — explicitly absent (locked decision 2).
- No custom Tooltip component, no tooltip library (locked decision 5).
- No DB schema migration, no `FMT_VERSION` bump.

## Next step

Ready for design (sdd-design) — security-review gate expected for Slice G (master-password verification flow + unlocked-session-only invariant) per `openspec/config.yaml`.