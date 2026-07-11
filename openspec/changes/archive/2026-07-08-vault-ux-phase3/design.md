# Design: vault-ux-phase3

## Technical Approach

Phase-3 is a tightly-coupled UX/feature bundle on top of the archived `vault-ux-phase2`. It is delivered as four ordered slices **G → H(+J) → I**, with security-sensitive Slice G isolated to the backend + Settings, the Slice H keystone generalizing the Phase-2 notes-only `noteReadMode` into a category-agnostic `readMode` (login/card/note view-edit state machine), Slice I landing the icon/tooltip primitives, and Slice J folded INTO Slice H to avoid touching `Editor.tsx` and its test suite twice.

Mapping to specs: `vault-session` delta = Slice G (master-pw-verified `set_quick_pin` / `clear_quick_pin`); `vault-setup` delta = Slice G corollary (Setup escalates the explicit absence of a quick-PIN step); `item-management` delta = Slice H (keystone view/edit + tabs + Delete + h1 + multiline copy + Escape + fullscreen + scroll-to-top) + Slice I (icon affordances) + Slice J (tab+h1+copy-below textarea); `clipboard-security` delta = Slice H (login/card view-mode copy mirrors NoteViewer) + Slice I (login copy tooltips); `password-generator` delta = Slice I cross-reference (Generar → icon, Edit-mode-only); `data-portability` delta = out-of-scope marker (no schema, no `FMT_VERSION` bump).

The architecture-critical path is the **Editor mode-state generalization** (Slice H keystone 2.6). Every other Editor-touching requirement (2.2 h1 title, 2.3 tab hiding, 2.4 copy-below-textarea, 2.5 Delete-only-in-Edit, 2.8 Escape, 2.9 fullscreen, 2.10 scroll-to-top) pivots on `readMode`. Folding Slice J into H is the single load-bearing slice decision: it prevents two passes over `Editor.tsx` and its test suite.

## Architecture Decisions

### AD-01: `readMode` lives in Editor local `useState` (NOT lifted to `useViewStore`)

**Choice**: Generalize the existing `noteReadMode: boolean` into `readMode: boolean` as local `useState` in `Editor.tsx`. Initialize `readMode = !isNew` (existing items open in VIEW; new items open in EDIT). On `getItem().then`, set `setReadMode(true)` for any existing item (mirrors today's `setNoteReadMode(detail.category === "note")`, but generalized to all categories). On Cancel-from-Edit, revert `setSavedValues(values)` + `setReadMode(true)`. The flag is never persisted and never crosses into `useViewStore`.

**Alternatives considered**:
- (a) Lift `readMode: boolean` into `useViewStore` (`editorReadMode`, with `setEditorReadMode` action). Rejected: the Editor is the ONLY consumer of this state. The view store exists to gate which SCREEN renders (`current`, `category`, `viewMode`, `editorContext`); none of those need to observe mode. Lifting it would force every List↔Editor round-trip to reset a store field, double the surface for stale state, and require a `useEffect`-orsubscription in `Editor` where a local `useState` already works. The "nothing-after-unmount" risk does not exist: `Editor` unmounts cleanly on `navigate("List")`, and re-mounting a fresh `useState(true)` is the spec-mandated default ("Editor renders in VIEW mode again after restart" — `readMode` is runtime-only, never persisted).
- (b) A `useReducer` for `{readMode, confirmingDelete, values, savedValues}` in Editor. Rejected for now: replacing the four separate `useState` hooks with a reducer is a larger refactor than the spec demands; the keystone change can land with the existing per-state hook pattern. A reducer could be a future cleanup, but it is NOT load-bearing for the keystone.

**Rationale**: Local `useState` is the LEAST risky migration path from the existing `noteReadMode`:
- Renames a single flag (`noteReadMode` → `readMode`) and replaces the single `existingNote = !isNew && category === "note"` gate with `!isNew` (the generalized keystone).
- Zero new store surface; zero new observers; zero test-infra churn beyond the existing `Editor.test.tsx` (which already re-renders the Editor fresh per test).
- Escape handler (AD-06) attaches a `window` keydown listener inside the Editor's `useEffect` and reads the latest `readMode`/`confirmingDelete` via refs — no viewStore subscription, no stale-closure leak because the listener is rebuilt when `readMode`/`confirmingDelete` change (deps array `[readMode, confirmingDelete]`).
- Scroll-to-top mount lifecycle (AD-08) is unchanged by where `readMode` lives; it gates on `category === "note"` (an Editor-local `useState` for `category` ALREADY exists). The fullscreen-class swap (AD-05) reads `category` from the same local state — no viewStore field needed.

### AD-02: `IconButton` wrapper — single source for icon affordances

**Choice**: New file `src/components/IconButton.tsx`. Props:

```ts
export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** lucide-react icon node; the caller passes <Icon className="h-4 w-4" />. */
  icon: ReactNode;
  /** Always-Spanish aria-label (spec hard-requirement). */
  "aria-label": string;
  /** Optional native HTML title attribute (used for login copy tooltips — AD-09). */
  title?: string;
  variant?: NeonVariant; // reuse NeonButton's "primary" | "danger" | "ghost"
  size?: "sm" | "md";          // sm = h-8 w-8, md = h-10 w-10
  disabled?: boolean;
  onClick?: (e: MouseEvent) => void;
}
```

Base class (cyberpunk visual language mirroring `NeonButton`):
```
"relative inline-flex items-center justify-center border bg-cyber-panel/70 transition-all duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:shadow-none"
```
+ size class (`sm` → `"h-8 w-8"`, default `md` → `"h-10 w-10"`) + variant class copied from `NeonButton`'s `VARIANT_CLASSES` map (single source of cyberpunk neon palette). Lives in `src/components/IconButton.tsx` because (a) it is presentational, (b) `NeonButton` and `CopyButton` are its peers in `src/components/`, (c) test suite sits naturally at `src/components/__tests__/IconButton.test.tsx`.

**Alternatives**:
- (a) Extend `NeonButton` to render an icon-only size. Rejected: `NeonButton` carries `children: ReactNode` + text-styled `text-sm uppercase tracking-[0.2em]`; mixing icon-only + text on one component muddies the API and forces every caller to opt out of text styles. Locked decision 4 corollary forbids converting header/footer `NeonButton`s; a sibling `IconButton` keeps the two surfaces cleanly separated.
- (b) Hand-roll inline `<button><svg/></button>` at every site. Rejected: the spec mandates a single wrapper, and inlining invites divergence in `aria-label`, `title`, size, and variant across ~7 call sites (List view toggle, Nuevo, per-row copy ×3, show/hide, Generar).

**Rationale**: One presentational primitive, one test file, one place to enforce the always-Spanish `aria-label` invariant. `lucide-react` (AD-09) is the sole icon source; `IconButton`'s `icon` slot accepts a `<LucideIcon className="h-4 w-4" />` so the icon size is controlled at the call site, not the primitive.

### AD-03: set/clear quick-PIN — master-pw verification BEFORE re-mint/zeroize

**Choice**: Two new command inner functions in `commands.rs` (siblings of `mint_quick_wrap`, same module so `mint_quick_wrap` stays private):

```rust
pub fn set_quick_pin_inner(
    state: &mut VaultState,
    new_pin: &str,
    master_password: &str,
) -> Result<(), VaultError>;

pub fn clear_quick_wrap_inner(
    state: &mut VaultState,
    master_password: &str,
) -> Result<(), VaultError>;
```

Exact order of checks (BOTH functions share this sequence; the only divergence is the success branch):

1. **Unlocked-session-only invariant** — `state.session.as_ref().ok_or(VaultError::Locked)?`. Rejects idle-locked (`state.session.is_none() && state.idle_locked.is_some()`) AND fully-locked (no session, no idle) with `VaultError::Locked`. NO mutation of `quick_wrap`/`quick_salt`. (Matches spec "Setting while idle-locked is rejected" + "while fully-locked is rejected".)
2. **PIN format validation (set only)** — `validate_quick_pin(new_pin)?` BEFORE touching the master password or the wrap. Wrong-shape PIN must NOT trigger a master-pw derivation (cheap-rejection + the spec's "rejects BEFORE verifying master against disk NOR mutating"). `clear_quick_wrap_inner` skips this step (no PIN to validate).
3. **Master-password verification** — `let meta = load_meta_and_config(state)?;` then `let params = params_from_meta(&meta);` then `let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;` then `match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) { Ok(_dek) => { /* proceed */ } Err(_) => return Err(VaultError::RateLimited { delay_ms: state.failure.record_failure() }) }`. The wrong-master path records a `FailureState` failure (matching the Phase-2 rate-limit pattern on `unlock_vault_inner` — defense-in-depth; an attacker who has walked up to an unlocked keyboard should not get unlimited set/clear attempts either) and returns BEFORE any re-mint or zeroize. The previous `quick_wrap`/`quick_salt` are left byte-for-byte intact because we have not touched them yet.
4. **Success branch**:
   - `set_quick_pin_inner`: borrow `let session = state.session.as_mut().expect("checked above");` and call `mint_quick_wrap(session, new_pin)?`. The existing `mint_quick_wrap` already validates the PIN (defensive — re-validates after step 2), generates a fresh `quick_salt`, re-derives the Quick KEK via `derive_quick_kek`, wraps the live DEK, and atomically replaces `session.quick_wrap` + `session.quick_salt`. The previous `quick_wrap` is dropped (its `Zeroizing` destructor zeroes the bytes) — but only AFTER the new wrap is assigned, so a panic mid-mint leaves the old wrap intact (the assignment is the LAST operation in `mint_quick_wrap`).
   - `clear_quick_wrap_inner`: borrow `let session = state.session.as_mut().expect("checked above");` then `session.quick_wrap = None;` (dropping the `Zeroizing<Vec<u8>>` zeroes the bytes) and `session.quick_salt = [0u8; 32];`. After this, `unlock_quick_inner` returns `VaultError::Locked` because `state.idle_locked` will carry `Option::None` on the next idle lock (since `AppSession::quick_wrap` is `None` and `lock_session(Idle)` maps `None` → `None`), and idle lock behaves as a FULL LOCK per the existing "Idle lock without quick_wrap reports FullyLocked" behaviour.

5. **No on-disk artifact** — neither function is allowed to write to `vault_meta` or `db`. `quick_wrap`/`quick_salt` stay ephemeral in-memory on `AppSession`. No `FMT_VERSION` bump.

`lib.rs` registers two thin `#[tauri::command]` wrappers (matching the existing `setup_vault`/`unlock_vault` pattern, snake_case Rust args auto-converted from camelCase JS):

```rust
#[tauri::command]
fn set_quick_pin(
    new_pin: String,
    master_password: String,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = state.lock().expect("poisoned");
    set_quick_pin_inner(&mut s, &new_pin, &master_password).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_quick_pin(
    master_password: String,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = state.lock().expect("poisoned");
    clear_quick_wrap_inner(&mut s, &master_password).map_err(|e| e.to_string())
}
```

Both are added to `tauri::generate_handler![...]` (lib.rs L959) alphabetically next to `set_session_config`. No new Tauri capabilities/permissions (the existing `vault` capability already permits invoking all commands registered via `generate_handler!`; Phase-2 added no per-command permissions and Phase-3 follows the same posture — a pure-JS spec decision Phase-2 already made and `openspec/changes/vault-ux-phase3/proposal.md` re-affirms under Out of Scope).

**Wrong-master rejection WITHOUT mutation** — the structurally guaranteed invariant is: wrong-master CANNOT mutate `quick_wrap` because step 3 (master verification) returns BEFORE step 4's `as_mut` borrow ever happens (the wrong-master branch is an early `return Err(...)` at the end of step 3, so `state.session.as_mut()` in step 4 is never reached on the rejection path). The Rust borrow checker additionally is a SAFETY NET: it rejects the WRONG-ORDER code where `state.session.as_mut()` is bound before `load_meta_and_config(state)` (which needs `&mut VaultState`), so a future refactor that accidentally swapped the borrow order would fail to compile. The checker rejects bad code; it does NOT auto-magically enforce the prose order — the prose order is what we write, and the checker catches accidental divergence from it. The `FailureState` rate-limit increment on wrong-master is the ONLY state mutation on the rejection path, and it touches `state.failure` (not `quick_wrap`/`quick_salt`), matching Phase-2's `unlock_vault_inner` precedent.

**Alternatives**:
- (a) Make `mint_quick_wrap` `pub` and let Settings call a thin wrapper that derives the master KEK. Rejected: exposing `mint_quick_wrap` widens the surface for any future code to re-mint without verification; keeping it `fn` (private) and gating through `set_quick_pin_inner` preserves the "single point of master-pw enforcement" invariant.
- (b) Reject clear/set while idle-locked with a dedicated `VaultError::IdleLocked` variant. Rejected: the spec mandates "rejected with no mutation", and `VaultError::Locked` already conveys "operation requires fully-unlocked session". Adding a variant forces a UI branch without changing observable behaviour.
- (c) Skip rate-limit on wrong-master for `set_quick_pin` because the attacker already has an unlocked session. Rejected: locked decision 1 ("master-pw gate is defense-in-depth against a walked-away-unlocked attacker") — rate-limiting the verification path means a walked-away attacker has only N tries before the user returns, AND it matches the Phase-2 `unlock_vault_inner` precedent for consistency.

**Rationale**: The check-order is the security invariant. Validate cheap input first (PIN shape), then verify the master password against persisted `pw_wrap`, then mutate. The structurally guaranteed invariant is: wrong-master CANNOT mutate `quick_wrap` because step 3 returns BEFORE step 4's `as_mut` borrow; the borrow checker is a safety net that rejects wrong-order code if a future refactor accidentally swapped it. The test plan (AD-11) asserts each rejection path leaves `quick_wrap`/`quick_salt` byte-for-byte unchanged.

### AD-04: Settings quick-PIN section — single master-pw field reused for Set/Change AND Clear

**Choice**: New `Settings.tsx` "PIN rápido" subsection above the existing "Atajos para notas fijadas" block. Layout sketch (mirror the existing bordered-panel pattern):

```
<div className="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
  <h2 className="text-sm uppercase tracking-widest text-cyber-neon">
    {strings.settings.quickPinTitle}                      // "PIN rápido"
  </h2>
  <input type="password" id="quick-pin-master"
         placeholder={strings.settings.quickPinMasterPlaceholder}  // "Contraseña maestra"
         aria-label={strings.settings.quickPinMasterLabel} />
  <input type="text" inputMode="numeric" pattern="[0-9]{4,6}" id="quick-pin-new"
         placeholder={strings.settings.quickPinPlaceholder}        // "4 a 6 dígitos"
         aria-label={strings.settings.quickPinNewLabel} />         // "Nuevo PIN"
  <input type="text" inputMode="numeric" id="quick-pin-confirm"
         placeholder={strings.settings.quickPinConfirmPlaceholder} // "Repetir PIN"
         aria-label={strings.settings.quickPinConfirmLabel} />     // "Confirmar PIN"
  <div className="flex gap-2">
    <NeonButton variant="primary" onClick={handleSetQuickPin}>
      {strings.settings.quickPinSet}     // "Establecer PIN"
    </NeonButton>
    <NeonButton variant="ghost" onClick={handleClearQuickPin}>
      {strings.settings.quickPinClear}    // "Limpiar PIN"
    </NeonButton>
  </div>
</div>
```

Behaviour:
- **Set / Change** (`handleSetQuickPin`): reads `newPin`, `confirmPin`, `masterPw`. Local validation first — PIN shape (`/^\d{4,6}$/`), confirm === newPin. On mismatch, set a local Spanish error string (`strings.settings.quickPinMismatch`) and do NOT call the backend (cheap rejection). On valid input, call `setQuickPin(newPin, masterPw)` from `@tauri`. On rejection (wrong master / locked / rate-limited), surface the Spanish error from `parseRateLimitDelay(error)` (reuse the existing helper) or the generic `strings.settings.quickPinError`. On success, clear the three fields and show `strings.settings.quickPinSetOk`.
- **Clear (Limpiar)** (`handleClearQuickPin`): reads `masterPw` ONLY (the new/confirm fields are ignored; the spec's locked decision 3 makes Clear a master-pw-gated zeroize with no PIN involvement). On confirmation, call `clearQuickPin(masterPw)`. Errors are surfaced identically to Set.

The single master-pw field is **reused** for both actions — Set/Change validates the new+confirm PIN, Clear ignores them. This matches the spec's "single field reused for Set/Change AND for Clear; confirm-PIN field for Set only". A single `aria-label` ("Contraseña maestra") keeps the field accessible.

`src/lib/tauri.ts` gains two new wrappers (mirroring `setupVault`'s camelCase-to-snake_case bridge):

```ts
export function setQuickPin(newPin: string, masterPassword: string): Promise<void> {
  return invoke<void>("set_quick_pin", { newPin, masterPassword });
}
export function clearQuickPin(masterPassword: string): Promise<void> {
  return invoke<void>("clear_quick_pin", { masterPassword });
}
```

`src/store/session.ts` gets two optional actions (`setQuickPin`, `clearQuickPin`) that wrap the libs and surface errors via the existing `set({ error })` pattern, mirroring `setup`/`unlock`. Settings calls these store actions rather than the libs directly so the error-handling seam is testable without mocking `lib/tauri.ts` per-screen.

**Alternatives**:
- (a) Separate Settings sections for Set vs Clear. Rejected: the spec mandates the single master-pw field reuse; two sections double the visual surface for the same gate.
- (b) Require a separate "current PIN" field for change (proving you know the old PIN). Rejected: the master password is the load-bearing credential; the old PIN never unlocks disk material and proving knowledge of it adds no security (a walked-away attacker already has the live DEK). Locked decision 1 confirms the gate is the master password, not the old PIN.

### AD-05: Note fullscreen layout — Tailwind class swap gated on `category === "note"`

**Choice**: The `editor-panel` `<div>` className becomes conditional:

```tsx
const panelWidth = category === "note"
  ? "mx-auto flex w-full max-w-full flex-col gap-5 p-6 md:max-w-6xl md:px-8"
  : "mx-auto flex w-full max-w-full flex-col gap-5 p-6 md:max-w-2xl";
```

Then: `className={`panel relative z-10 ${panelWidth}`}`. Concrete classes:
- Note: `md:max-w-6xl` (72rem / 1152px — comfortable for long textareas without overwhelming a wide monitor) + `md:px-8` (slightly more horizontal padding than the default `p-6` so the NoteViewer lines and the textarea don't kiss the panel edge at the wider width). The `gap-5`, `p-6`, `mx-auto`, `w-full`, `max-w-full` are preserved.
- Login/Card: `md:max-w-2xl` (UNCHANGED — 42rem / 672px), `p-6`. No change to existing behaviour.

The gate is `category === "note"` ONLY (NOT `!isNew`-gated). Spec scenario "New note uses the wide panel in Edit mode" mandates the wider width from creation. The gate fires for:
- Existing note in VIEW (`showReadMode === true`, renders `NoteViewer`).
- Existing note in EDIT (`readMode === false`, renders the editable `content` textarea).
- New note in EDIT (`isNew === true`, `readMode === false`).

**Justify that 2.3 + 2.5 stay effective at the wider width**: The `editor-category-tabs` block (2.3) is gated on `!isNew` AT THE JS LEVEL (an entirely separate `{!isNew && (<div> ... category-tabs ... </div>)}` render gate), not at the CSS level — so widening the panel cannot "re-expose" the tabs because they are not in the DOM at all. The Delete button (2.5) is gated on `!readMode && !isNew` at the JSX level — its render condition is unchanged by the panel width. The wider panel merely gives the existing (or absent) content more room. A `ResponsiveLayout.test.tsx` addition asserts: opening an existing note renders `editor-panel` with `max-w-6xl` AND `queryByTestId("editor-category-tabs")` returns null AND the Delete button is absent in VIEW mode.

**Alternatives**:
- (a) `max-w-full` (full width, no cap). Rejected: at ultra-wide monitors (>1500px), NoteViewer lines and the textarea become unreadably long; `max-w-6xl` is the comfortable maximum.
- (b) `max-w-4xl`. Rejected: too narrow — only 896px, barely wider than `max-w-2xl` (672px), defeats the spec's "comfortable full-screen".
- (c) Gate on `!isNew && category === "note"` (existing-only). Rejected: spec mandates new notes also get the wide surface ("so the writing surface is comfortable from creation"). New-note edits are the common "first long paste" case.

### AD-06: Escape handler lifecycle — Editor mount `useEffect`, gated on `!confirmingDelete`

**Choice**: Editor gains a `useEffect` that registers a `window.addEventListener("keydown", handler)` while the Editor is mounted. Deps array `[readMode, confirmingDelete, isNew, savedValues]` so the handler closure is rebuilt when any of those change (no stale-closure risk):

```tsx
useEffect(() => {
  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    if (confirmingDelete) return;              // ConfirmDialog owns Escape (AD-07)
    // Mirror the Cancel button's dual behaviour (Editor.tsx L313-321):
    if (!isNew && !readMode) {
      // Existing item in EDIT → revert to VIEW (does NOT navigate to List)
      setValues(savedValues);
      setReadMode(true);
      return;
    }
    // VIEW mode (any category, existing) OR new unsaved item → List
    navigate("List");
  }
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, [readMode, confirmingDelete, isNew, savedValues, navigate]);
```

`ConfirmDialog` (AD-07) gains its OWN `useEffect` that attaches a `keydown` listener while the dialog is open and calls `onCancel` on Escape. Because `ConfirmDialog` is rendered CONDITIONALLY (`{confirmingDelete && <ConfirmDialog .../>}`), its listener attaches ONLY when open and cleans up on close/unmount.

**Stale-closure resolution**: Two listeners exist while `confirmingDelete` is true — one from `Editor`'s `useEffect`, one from `ConfirmDialog`'s `useEffect`. The Editor's handler EARLY-RETURNS on `confirmingDelete === true` (the first check in `onKey`). The `ConfirmDialog`'s handler fires `onCancel`. Only ONE handler performs navigation/state change per Escape press. The Editor's listener cleanup happens when `confirmingDelete` flips to `true` (because the deps array changed) — but it is re-attached immediately with the new closure that early-returns, so the listener is always present and always has fresh state. The `ConfirmDialog` listener attaches ONLY while mounted. There is NO double-routing because the Editor handler never falls through when `confirmingDelete` is true.

**Escape inside a textarea**: Browsers do not natively use Escape to blur a `<textarea>`. Some screen readers / platform conventions do; the handler unconditionally acts (it does NOT check `e.target`). The spec mandates "Escape inside any item (view or edit)" so the dual-behaviour fires regardless of focus target. If a future textarea-blur convention is added, it would compose (blur-then-trigger), not conflict.

**Alternatives**:
- (a) A `useEscapeToCancel(handler, active)` hook extracted to `src/lib/useEscapeToCancel.ts`. Rejected for now: there is exactly ONE consumer (Editor); a hook adds indirection without saving duplication. The hook COULD be extracted if a second consumer appears, but YAGNI for Phase-3.
- (b) Tauri global-shortcut plugin for Escape. Rejected: the global-shortcut plugin is OS-level hotkeys (note pins); it does NOT capture in-app keydown. The app-level webview `window.addEventListener("keydown")` is the only path.

### AD-07: `ConfirmDialog` gains Escape-to-cancel (own `useEffect`)

**Choice**: `ConfirmDialog.tsx` adds:

```tsx
useEffect(() => {
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();      // defensive; not load-bearing because Editor early-returns
      onCancel();
    }
  }
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, [onCancel]);
```

Because the Editor's handler early-returns on `confirmingDelete === true`, the `stopPropagation` is defensive (the Editor's listener is attached at the same `window`, so capture/bubble phases do not matter — both fire on the same event but the Editor handler does nothing). The `deps` array `[onCancel]` rebuilds the closure if the parent passes a new `onCancel` identity; the existing Editor code passes `() => setConfirmingDelete(false)` inline, which is a fresh identity per render — this would cause an attach/detach cycle per render. To avoid the churn, the Editor's `onCancel` callback should be wrapped in `useCallback` (or use the existing `() => setConfirmingDelete(false)` which is stable if `setConfirmingDelete` is stable — it is, since `useState` setters are referentially stable). So `deps: [onCancel]` is safe; `setConfirmingDelete` is stable.

**Alternatives**:
- (a) Reactive `onCancel` via a ref to avoid the `deps` array churn. Rejected: unnecessary — `setConfirmingDelete` is stable.
- (b) Use a `<dialog>` element (HTML5) which handles Escape natively. Rejected: the cyberpunk overlay uses custom div styling; switching to `<dialog>` is a larger restyle than Phase-3 warrants.

### AD-08: `ScrollToTopButton` — note-only, scrollY>200, z-40, calls `window.scrollTo`

**Choice**: New file `src/components/ScrollToTopButton.tsx`. Props:

```ts
export interface ScrollToTopButtonProps {
  /** Threshold (px) above which the button becomes visible. Default 200. */
  threshold?: number;
}
```

Implementation skeleton:

```tsx
export function ScrollToTopButton({ threshold = 200 }: ScrollToTopButtonProps) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    function onScroll() {
      setVisible(window.scrollY > threshold);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll(); // initial sync so a re-render at >200 shows immediately
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);

  if (!visible) return null;
  return (
    <IconButton
      icon={<ArrowUp className="h-4 w-4" />}
      aria-label={strings.notes.scrollToTop}        // "Volver arriba"
      title={strings.notes.scrollToTop}
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      variant="ghost"
      size="md"
      // fixed-position, BELOW the idle-warning banner (z-40 < z-50)
      className="fixed bottom-4 right-4 z-40"
    />
  );
}
```

Mount: `Editor.tsx` renders `{category === "note" && <ScrollToTopButton />}` AT THE BOTTOM of the `<main>` element (so it sits outside the panel but inside the Editor's subtree — it never unmounts while the Editor for a note is open, and it auto-unmounts when navigating back to List or when a non-note item opens). This is the spec-mandated "note view AND edit only" gate.

**z-index**: `z-40` is strictly less than the App.tsx idle banner's `z-50` (L192: `fixed bottom-0 left-0 right-0 z-50`) so the banner always overlays the button. The button's `bottom-4 right-4` offsets it from the screen edge; the banner spans `left-0 right-0` at the very bottom (`bottom-0`), so they share the lower viewport but the banner wins z-order on overlap.

**z-index vs ConfirmDialog (AD-07 cross-reference)**: `ConfirmDialog` itself renders at `z-50` (`ConfirmDialog.tsx` L29, `fixed inset-0`). When a delete-confirm opens while a long note is open, the dialog overlay (`z-50`) covers `ScrollToTopButton` (`z-40`) — this is the DESIRED behaviour (the dialog masks the page, and the scroll button must NOT poke through the modal). The Test Plan asserts this so a future z-class shuffle does not let the scroll button poke through the modal (see "z-index consistency assertion" under Testing Strategy).

**Cleanup**: The `useEffect`'s return removes the scroll listener on unmount (when the Editor moves to a non-note category or navigates to List, the `<ScrollToTopButton>` is removed from the React tree and the listener is cleaned up).

**Alternatives**:
- (a) Place the button with the idle banner in `App.tsx` and have it observe `useViewStore.current === "Editor"` AND `editorContext?.id`. Rejected: Editor local `category` state is NOT in the viewStore (AD-01), so `App.tsx` cannot cheaply know the open category — would require lifting `category` to the viewStore, which AD-01 explicitly rejects. The Editor-local render keeps the gate close to the consumer.
- (b) Use a `MutationObserver` to detect scroll. Rejected: `window.scrollY` + a passive scroll listener is the standard pattern; jsdom-mockable (AD-11).
- (c) z-30 (further below banner). Rejected: `z-40` is the conventional "below banner" value; `z-30` would also sit under any future panel — excessive.

### AD-09: Tooltips = native `title` + `aria-label` (locked decision 5 — no custom Tooltip)

**Choice**: The two login per-row copy icons (in `ItemCard.RowCopyActions` AND in the Editor's new login VIEW-mode read-only surface, AD-12) carry:
- `title="contraseña"` (password copy) / `title="url"` (url copy) — native HTML.
- `aria-label="Copiar contraseña de {title}"` / `aria-label="Copiar url de {title}"` (or simpler `aria-label="contraseña"`/`aria-label="url"` per the spec's "Spanish and indicates a password copy"). The existing `RowCopyActions` already uses `ariaLabel={\`Copiar contraseña de ${item.title}\`}` — preserved.
- NO `<Tooltip>` component. NO Radix. NO `@radix-ui/react-tooltip` dependency. NO `group-hover` CSS tooltip.

Implementation: `CopyButton` is extended to accept an optional `title` prop and pass it through to the underlying `<button>`:

```tsx
export interface CopyButtonProps {
  onCopy: () => Promise<void> | void;
  ariaLabel?: string;
  title?: string;   // NEW
}
// ... <button ... {...(title ? { title } : {})} aria-label={ariaLabel ?? strings.copy.aria}>
```

Or — depending on how icon-conversion lands in Slice I — `CopyButton` becomes a thin wrapper around `IconButton` that injects the copy-state text/colour into the `aria-label` and uses `IconButton`'s `title` prop. The exact composition (`CopyButton`-renders-`IconButton` vs `CopyButton`-is-its-own-icon-button) is a Slice-I implementation detail; the design specifies the OBSERVABLE contract: `title` attribute + Spanish `aria-label` on the underlying HTML button, no Tooltip component in the tree.

`src/strings.ts` gains:
- `copy.password = "contraseña"`
- `copy.url = "url"`

These short labels are used by the `title` attribute; the longer `ariaLabel` (`Copiar contraseña de {title}`) stays as the accessibility text. The `{title}` interpolation in the `aria-label` is preserved so a screen reader announces which item the copy belongs to.

**Alternatives**:
- (a) Custom `Tooltip` component using `group-hover` + `group-focus` + `aria-describedby`. Rejected by locked decision 5 (no tooltip library, no custom tooltip). Listed here only for completeness.
- (b) Use `aria-describedby` pointing to a hidden span. Rejected: `title` + `aria-label` already cover both sighted-hover AND AT users; `aria-describedby` adds DOM nodes for no observable gain.

### AD-10: Brand icon in card VIEW mode — reuse existing `BrandIcon` from `ItemCard`

**Choice**: The new login/card VIEW-mode read-only renderer in Editor (AD-12) reuses the existing `BrandIcon` component (extracted from `ItemCard` or imported by re-export). For card VIEW mode, the card-number read-only row renders the same `<img src={cardBrandIcon(detectCardBrand(cardNumber))} alt={...} className="h-6 w-10 ..."/>` next to the masked number that `ItemCard` renders for the list row. This formalizes the spec's "brand icon (per the existing Card Brand Detection requirement) is shown".

**Alternatives**:
- (a) Re-render brand detection from `card_first6` only (the `ItemSummary` carries `card_first6`). Rejected: in VIEW mode we have the FULL decrypted card number via `getItem`, and `detectCardBrand` uses the first 6 digits anyway; reusing the same code path is consistent.
- (b) Skip brand icon in VIEW mode. Rejected: spec scenario "Card opens in View mode → brand icon shown" mandates it.

### AD-11: Slice decomposition — MERGE Slice J into Slice H; final order G → H(+J) → I

**Choice**: Final slice breakdown:

| Slice | Reqs | Touches |
|-------|------|---------|
| **G — Quick-PIN management** (security-sensitive, lands FIRST independently) | 1, plus vault-setup corollary | `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs` (`generate_handler!`), `src/lib/tauri.ts`, `src/store/session.ts`, `src/screens/Settings.tsx`, `src/strings.ts` |
| **H+J — Editor view/edit generalization + note UX + tab hiding + copy-below** (KEYSTONE — merged) | 2.2, 2.3, 2.4, 2.5, 2.6, 2.8, 2.9, 2.10 | `src/screens/Editor.tsx`, `src/components/FieldRow.tsx`, `src/components/ConfirmDialog.tsx`, new `src/components/ScrollToTopButton.tsx`, `src/strings.ts`, `src/screens/__tests__/Editor.test.tsx` + `ResponsiveLayout.test.tsx`, `src/components/__tests__/FieldRow.test.tsx` |
| **I — Icon + tooltip primitives + button conversion** (lands LAST; rides on H's read-mode UI) | 2.1, 2.7 | `package.json` (+`lucide-react`), new `src/components/IconButton.tsx`, `src/components/CopyButton.tsx`, `src/components/FieldRow.tsx` (show/hide + Generar → icons), `src/components/ItemCard.tsx` (RowCopyActions), `src/screens/List.tsx` (view toggle + Nuevo), `src/strings.ts` (copy.password/url, list.iconAriaLabels), test files for each |

**Rationale for H+J merge**: `Editor.tsx` is the single most-touched file by the keystone (2.6) AND by items 2.2 (h1), 2.3 (tabs hidden via `!isNew` render gate — a one-line `{!isNew && (...)}` wrap), 2.4 (passes a new prop to `FieldRow` indicating "multiline" → stack the copy below), 2.5 (Delete render gate already keyed on `!readMode`), 2.8 (Escape `useEffect`), 2.9 (panel width class swap), 2.10 (mount `<ScrollToTopButton>`). All seven touch the SAME render function and the SAME state hooks. Splitting J (2.3 + 2.4) from H would mean:
1. Editor.tsx is fully rewritten once for H (keystone + Escape + fullscreen + scroll-to-top + Delete/h1 gates).
2. Editor.tsx is touched AGAIN days later for J (tabs-hide render gate + FieldRow-stacks-copy prop threading + tabs/label-span removal).

The merged iteration:
1. Editor.tsx is rewritten ONCE. 2.3 is a one-line `{!isNew && (...)}` render gate around the existing `editor-category-tabs` block. 2.4 is a NEW prop on `FieldRow` (`stackCopyBelow` OR deriving it from `multiline && onCopy`) that conditionally renders `CopyButton` outside the `flex items-stretch gap-2` row. Both are small deltas on top of the keystone change.

The proposal's slice table ALREADY flags "J folds into H if the implementation team wants a single Editor iteration" — this design CONFIRMS the merge to avoid the second Editor pass + re-touching `Editor.test.tsx` (which is the most expensive test file in the bundle to update). The chained-PR budget is preserved: H+J still fits the 400-line review budget IF the Editor rewrite is contained; if it overflows, the chained-PR skill recommends splitting H+J into "H keystone (2.6 + 2.2 + 2.5 + 2.8 + 2.9 + 2.10)" (the Editor state machine + view-mode render + Escape + fullscreen + scroll-to-top) and "J-only" (2.3 + 2.4) (the cheapest deltas — one render gate + one prop threading). The apply phase will measure the line count and split ONLY if needed; the design recommends the merge.

**I lands LAST** because:
- AD-09's `title`/`aria-label` + AD-12's VIEW-mode login copy affordance ride on the H keystone being in place (login VIEW mode renders the read-only copyable password + url rows that get the tooltip-bearing icons).
- `IconButton` is built ONCE at the top of Slice I, then applied to List view-toggle + Nuevo + per-row copy + show/hide + Generar in a single pass.
- `lucide-react` dependency lands in `package.json` only when Slice I activates — no dep added ahead of the UI that uses it.

**Alternatives**:
- (a) Keep J as a separate slice landing BEFORE H (low-risk prep). Rejected: requires two iterations of `Editor.tsx` (once for J's `editor-category-tabs` gate + FieldRow copy layout, once for H's keystone read-mode state machine). The tabs gate and the copy-below layout are localised but the test file (`Editor.test.tsx`) and `FieldRow.test.tsx` would be updated twice.
- (b) Land I BEFORE H. Rejected: the `IconButton` primitive has no VIEW-mode copy affordances to apply to until H lands the login/card read-only renderer. List view-toggle + Nuevo could convert earlier, but the per-row copy affordances (the spec's main icon-conversion surface) need the Editor VIEW mode.

### AD-12: VIEW-mode read-only renderer for Login/Card — mirror NoteViewer's copyable pattern

**Choice**: The existing `showNoteReadMode` branch renders `<NoteViewer>` for an existing note in VIEW mode. Generalize: `showReadMode = !isNew && readMode` (replaces `showNoteReadMode = existingNote && noteReadMode`). A new branch yields a per-category read-only renderer:

- **Note (existing `showNoteReadMode` branch, preserved)**: `<NoteViewer content={values.content} onCopyLine={(line) => navigator.clipboard.writeText(line)} />` plus the existing boxed title sub-section.
- **Login (NEW)**: a read-only field list rendered by a NEW presentational component `ReadField` (or inline JSX — design leaves the wrapper choice to apply, recommends a small `ReadField` for test reuse). Each row renders: label (existing strings), value (masked if `sensitive`, with a show/hide toggle reusing the same `useState` approach already in `FieldRow`), and a `CopyButton` wired to `copyField(editingId, fieldName)`. The "Generar" trigger is ABSENT in VIEW mode (Edit-mode-only per 2.6). The h1 shows `values.title`.
- **Card (NEW)**: same read-only field list pattern; the card-number row additionally renders the `BrandIcon` (AD-10) beside the masked number. CVV masked with show/hide + copy. h1 shows `values.title`.

All three read-only renderers route their copy actions through the EXISTING `copyField(editingId, fieldName)` IPC — the SAME code path the list-row `RowCopyActions` uses (clipboard-security delta: "no separate VIEW-mode copy code path"). Auto-clear + Clear-on-Lock apply symmetrically because the copy path is unchanged.

**Footer button swap**: `showReadMode ? <NeonButton onClick={() => setReadMode(false)}>{editor.edit}</NeonButton> : <NeonButton onClick={handleSave}>...</NeonButton>`. Same JSX shape as today's `showNoteReadMode ? edit : save` ternary; just keyed on the generalized `showReadMode`. The "Editar" label reuses `strings.editor.edit`.

**New item (`isNew`)**: `readMode` initialized `false` → EDIT mode immediately; render the existing editable `FieldRow` list with the category tabs visible (per 2.3).

**Alternatives**:
- (a) Reuse `FieldRow` with a `readOnly` prop that disables the input and shows a CopyButton. Rejected: a disabled `<input>` does not mask cleanly (the reveal would show the value in the DOM), and the show/hide toggle for VIEW mode needs different UX (the masked `••••` shown by default). A dedicated `ReadField` (or inline read-only JSX) is cleaner.
- (b) Render VIEW mode as a "preview" by hiding the editable inputs via CSS. Rejected: hides editable values from the DOM but they remain in `values` state — accessible via React DevTools; a proper read-only renderer does not mount the editable inputs at all.

## Data Flow

### Editor readMode lifecycle

```
                  useViewStore.editorContext = { id } | { category }
                                │
                                ▼
        Editor mounts → useState<Category>(ctx?.category ?? "login")
                       useState<values>({})
                       useState<readMode>(!isNew)        ← AD-01
                                │
            ┌───────────────────┴───────────────────┐
            │ isNew                                  │ !isNew
            │ readMode=false (EDIT)                  │ readMode=true (VIEW)
            │ category-tabs VISIBLE                  │ category-tabs HIDDEN (2.3)
            │ h1 = "Nuevo elemento"                  │ h1 = values.title (2.2)
            │ Generar: visible on login pwd          │ Generar: HIDDEN (2.6)
            │ Delete: hidden (!isNew)                │ Delete: hidden (readMode, 2.5)
            │ panel width: note→max-w-6xl (2.9)      │ panel width: note→max-w-6xl (2.9)
            │                                        │ getItem(id) → setValues + setReadMode(true)
            │                                        │ show ReadField list (Login/Card) or NoteViewer (Note)
            │                                        │ show 'Editar' button (NeonButton → setReadMode(false))
            ▼                                        ▼
        EDIT mode: editable FieldRow list      Editar → setReadMode(false) → EDIT branch
        'Guardar' visible                       'Guardar' visible, 'Editar' hidden
                                               Delete visible (!readMode, !isNew)
                                               Generar visible on login pwd (edit)
                                               h1 reverts to "Editar elemento" (2.2)

        Cancel / Escape (AD-06):
          └─ !isNew && !readMode → setValues(savedValues) + setReadMode(true)   ← revert to VIEW
          └─ otherwise           → navigate("List")

        ConfirmDialog open (confirmingDelete=true):
          └─ Editor's keydown early-returns; ConfirmDialog's keydown calls onCancel
```

### IconButton usage graph (after Slice I)

```
NeonButton (text — UNCHANGED, locked decision 4)
   ├─ List header: Import / Settings / Export / Lock
   └─ Editor footer: Cancel / Guardar / Editar / Delete

IconButton (icon — NEW in Slice I)
   ├─ List main panel:
   │    ├─ view-mode toggle (Lista / Cuadrícula)  — aria-label Spanish
   │    └─ Nuevo                                  — aria-label Spanish
   ├─ ItemCard.RowCopyActions:
   │    ├─ login password copy   — title="contraseña", aria-label
   │    ├─ login url copy        — title="url", aria-label
   │    └─ card number copy      — aria-label (no disambiguating title)
   ├─ FieldRow show/hide toggle   — aria-label "Mostrar"/"Ocultar"
   ├─ FieldRow 'Generar' trigger (Edit-mode-only, login password)
   └─ ScrollToTopButton (AD-08)  — aria-label "Volver arriba"
```

### set/clear quick-PIN IPC flow (Slice G)

```
Settings.tsx (handleSetQuickPin)
      │ validates PIN shape (/^\d{4,6}$/) + confirm===new  ← cheap rejection
      │ validates masterPw non-empty
      ▼
useSessionStore.setQuickPin(newPin, masterPw)
      │
      ▼
lib/tauri.setQuickPin → invoke("set_quick_pin", { newPin, masterPassword })
      │
      ▼ Tauri camelCase → snake_case
[src-tauri/src/lib.rs]
   #[tauri::command] fn set_quick_pin(new_pin, master_password, state)
      │
      ▼
[src-tauri/src/commands.rs]
   pub fn set_quick_pin_inner(state, new_pin, master_password):
      1. state.session.as_ref().ok_or(VaultError::Locked)?     ← unlocked-only (idle/fully-locked rejected)
      2. validate_quick_pin(new_pin)?                          ← PIN shape BEFORE master
      3. load_meta_and_config(state) → params_from_meta
         derive_key(master_password, pw_salt, params)
         unwrap_dek(pw_wrap, pw_kek) →
            Err → state.failure.record_failure() → Err(RateLimited)  ← WRONG MASTER: NO mutation of quick_wrap
            Ok(_dek) → step 4
      4. mint_quick_wrap(session, new_pin)
         ├─ validate_quick_pin (defensive re-check)
         ├─ new quick_salt = generate_salt()
         ├─ quick_kek = derive_quick_kek(new_pin, quick_salt)  [Argon2id m=64MiB t=6 p=4]
         ├─ new quick_wrap = wrap_dek(session.dek, quick_kek)
         └─ session.quick_wrap = Some(new_wrap); session.quick_salt = quick_salt;
            (OLD quick_wrap dropped → Zeroizing destructor zeroes bytes)
      ▲
      │ (clear_quick_wrap_inner is symmetric: skip step 2; step 4 = session.quick_wrap=None;
      │  session.quick_salt=[0;32]. old bytes zeroized on drop.)

Result<String, String> back through Tauri → lib/tauri wrapper → store action → Settings UI.
On Err: Settings surfaces error string (parseRateLimitDelay for RateLimited, generic otherwise).
No disk write. No IPC event. quick_wrap/salt stay in AppSession process memory only.
```

### Escape handler graph (Slice H+J)

```
┌───────────────────────────── Editor (mounted) ────────────────────────────┐
│  useEffect([readMode, confirmingDelete, isNew, savedValues, navigate]):  │
│     window.addEventListener("keydown", onKey)                              │
│       onKey(Escape):                                                       │
│         if (confirmingDelete) return;                                      │
│         else if (!isNew && !readMode) → revert to VIEW                    │
│         else navigate("List")                                             │
│     cleanup: removeEventListener                                          │
└───────────────────────────────────────────────────────────────────────────┘
                       │ confirmingDelete flips true (Delete clicked)
                       ▼
┌──────────────────────── ConfirmDialog (mounted only while open) ───────────┐
│  useEffect([onCancel]):                                                    │
│     window.addEventListener("keydown", onKey)                              │
│       onKey(Escape) → onCancel()                                           │
│     cleanup: removeEventListener                                            │
└────────────────────────────────────────────────────────────────────────────┘
Two listeners attach while dialog is open. Editor's early-returns; only dialog's fires.
Single navigation per Escape. No stale closure because Editor's deps array rebuilds.
```

### ScrollToTopButton render graph (Slice H+J)

```
Editor <main>
   ├─ <div data-testid="editor-panel" className={note ? wide : narrow}>
   │     └─ ... fields/read-only renderer ...
   └─ {category === "note" && <ScrollToTopButton />}
                                          │
                                          ▼
                  listens window "scroll" (passive)
                  visible = scrollY > threshold (200 default)
                  onClick → window.scrollTo({ top: 0, behavior: "smooth" })
                  z-40 (idle banner at App.tsx z-50 stays above)
                  unmounts on navigate("List") OR opening a non-note item
```

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/commands.rs` | Modify | Add `pub fn set_quick_pin_inner(state, new_pin, master_password)` + `pub fn clear_quick_wrap_inner(state, master_password)`. Exact check order per AD-03. Wrong-master → `state.failure.record_failure()` + `Err(RateLimited)`, NO mutation of `quick_wrap`/`quick_salt`. New `#[cfg(test)]` cases: wrong-master-no-mutation, idle-locked-rejected, fully-locked-rejected, valid-set-reries-quick-wrap-with-new-PIN, valid-clear-zeroizes + `unlock_quick` rejects + idle-lock behaves as full-lock. |
| `src-tauri/src/lib.rs` | Modify | Add `#[tauri::command] fn set_quick_pin(new_pin, master_password, state)` + `#[tauri::command] fn clear_quick_pin(master_password, state)`; register both in `generate_handler!` (alphabetical near `set_session_config`). |
| `src/lib/tauri.ts` | Modify | Add `setQuickPin(newPin, masterPassword)` + `clearQuickPin(masterPassword)` wrappers (camelCase → snake_case via Tauri default). |
| `src/store/session.ts` | Modify | Add `setQuickPin` + `clearQuickPin` actions mirroring the existing `setup`/`unlock` `set({ loading, error })` pattern. |
| `src/screens/Settings.tsx` | Modify | New "PIN rápido" section above "Atajos para notas fijadas" (AD-04). Three inputs (`masterPw`, `newPin`, `confirmPin`), Set + Clear buttons. Local validation: PIN shape, confirm match. |
| `src/strings.ts` | Modify | Add `settings.quickPin*` (title, masterLabel, newLabel, confirmLabel, placeholders, set, clear, mismatch, error, setOk, clearOk). Add `copy.password="contraseña"`, `copy.url="url"`. Add `notes.scrollToTop="Volver arriba"`. No new `editor.*` strings needed — `editor.edit`/`editor.save`/`editor.titleEdit`/`editor.titleNew` reused for the generalized mode. |
| `src/screens/Editor.tsx` | Modify (heavy — Slice H+J) | Generalize `noteReadMode` → `readMode` (AD-01). `showReadMode = !isNew && readMode`. New VIEW-mode read-only renderer for Login/Card (AD-12) reusing `NoteViewer` for Note. Footer swap keyed on `showReadMode`. Hide `editor-category-tabs` + "Categoría" label when `!isNew` (2.3). h1 = `values.title` when `showReadMode`, "Editar elemento" when `!isNew && !readMode`, "Nuevo elemento" when `isNew` (2.2). Delete gate: `!isNew && !readMode` (2.5). Panel width class swap on `category === "note"` (AD-05). Mount `<ScrollToTopButton>` when `category === "note"` (AD-08). Escape `useEffect` (AD-06). |
| `src/components/FieldRow.tsx` | Modify (Slice H+J + I) | H+J: when `multiline && onCopy`, render `CopyButton` BELOW the textarea (outside the `flex items-stretch gap-2` row) — 2.4. I: show/hide toggle becomes `<IconButton icon={<Eye/>}>`. |
| `src/components/CopyButton.tsx` | Modify (Slice I) | Accept optional `title` prop; render `<IconButton>` internally (or extend the existing button to render a `lucide-react` icon). The `aria-label`/`title` passthrough is the observable contract. |
| `src/components/ItemCard.tsx` | Modify (Slice I) | `RowCopyActions` renders icon buttons via `IconButton`; login pair carries `title="contraseña"` / `title="url"`. `BrandIcon` usage unchanged (consumed by AD-10). |
| `src/components/ConfirmDialog.tsx` | Modify (Slice H+J) | Add `useEffect` for Escape-to-cancel (AD-07). Cleanup listener on unmount. |
| `src/components/IconButton.tsx` | New (Slice I) | Wrapper around `lucide-react` icons; props per AD-02; always-Spanish `aria-label`-invariant enforced at the type level (the prop is required, not optional). |
| `src/components/ScrollToTopButton.tsx` | New (Slice H+J) | AD-08. Renders `<IconButton>` (from Slice I — H+J must land AFTER I's `IconButton` primitive OR temporarily inline a button and refactor in Slice I; recommended ordering: build `IconButton` FIRST inside Slice I, then Slice H+J consumes it — see Slice order). |
| `src/screens/List.tsx` | Modify (Slice I) | View-mode toggle + "Nuevo" become `<IconButton>`; header Import/Settings/Export/Lock UNCHANGED. |
| `package.json` | Modify (Slice I) | Add `lucide-react` dependency (verify React 19.1 compatibility — see Open Questions). |
| `src/screens/__tests__/Editor.test.tsx` | Modify | Replace `noteReadMode`/`showNoteReadMode` assertions with `readMode`/`showReadMode`. New tests: "existing login opens in VIEW mode (Edit button visible, no editable inputs)", "existing card opens in VIEW mode (brand icon shown)", "Editar toggles to EDIT mode (Guardar visible, Generar appears on login pwd)", "Escape on existing-note-in-edit reverts to VIEW", "Escape on existing-card-in-view navigates to List", "Escape while ConfirmDialog open closes dialog only", "editor-category-tabs hidden for existing items", "Delete hidden in VIEW mode for all categories", "h1 shows values.title in VIEW mode", "note panel uses max-w-6xl class (existing + new)", "login panel keeps max-w-2xl class". |
| `src/screens/__tests__/ResponsiveLayout.test.tsx` | Modify | New cases: "existing note panel has `max-w-6xl` class", "new note panel has `max-w-6xl` class", "existing login panel has `max-w-2xl` class", "tabs hidden + Delete hidden at the wider note width". |
| `src/screens/__tests__/Settings.test.tsx` | Modify | New "PIN rápido" section tests: renders master + new + confirm inputs, Set button calls `setQuickPin`, Clear button calls `clearQuickPin`, mismatch shows error WITHOUT calling backend, backend RateLimited error is surfaced. |
| `src/components/__tests__/IconButton.test.tsx` | New (Slice I) | "renders with required Spanish aria-label", "passes title attribute through", "variant maps to NeonButton variant classes", "disabled works". |
| `src/components/__tests__/ScrollToTopButton.test.tsx` | New (Slice H+J) | jsdom mocks (AD-13): `window.scrollY` setter + dispatch `scroll` event, `window.scrollTo` mocked. "hidden when scrollY ≤ threshold", "visible when scrollY > threshold", "click calls window.scrollTo({top:0,behavior:'smooth'})", "z-40 class present (below idle banner z-50)". |
| `src/components/__tests__/CopyButton.test.tsx` | Modify (Slice I) | Assert `title` attribute passes through (AD-09); assert `<IconButton>` renders (or the icon lib's icon). |
| `src/components/__tests__/FieldRow.test.tsx` | Modify (Slice H+J + I) | H+J: "CopyButton renders below textarea when multiline && onCopy". I: "show/hide is an IconButton". |
| `src/components/__tests__/ItemCard.test.tsx` | Modify (Slice I) | "login password-copy icon has title='contraseña'", "login url-copy icon has title='url'", "card copy icon has aria-label (no title)". |
| `src/store/__tests__/session.test.ts` | Modify (Slice G) | `setQuickPin`/`clearQuickPin` actions dispatch + error surface. |
| `src-tauri/src/commands.rs` `#[cfg(test)]` | Modify (Slice G) | Rust unit tests per AD-03 + the test plan below. |

## Backend changes — proposed function signatures (Rust)

```rust
// src-tauri/src/commands.rs (additions; mint_quick_wrap stays private fn)

/// Set or change the quick-PIN for an already-unlocked session. Verifies
/// `master_password` against the persisted `pw_wrap` BEFORE re-minting. Wrong
/// master rejects WITHOUT mutating the existing `quick_wrap`/`quick_salt`.
/// Requires a FULLY unlocked session (`state.session.is_some()`); idle-locked
/// and fully-locked attempts are rejected with `VaultError::Locked`.
pub fn set_quick_pin_inner(
    state: &mut VaultState,
    new_pin: &str,
    master_password: &str,
) -> Result<(), VaultError> {
    // step 1 — unlocked-session-only precondition (releases borrow immediately
    // so step 3's load_meta_and_config(state) can take &mut VaultState cleanly).
    state.session.as_ref().ok_or(VaultError::Locked)?;
    // step 2 — PIN shape BEFORE touching the master password (cheap rejection).
    validate_quick_pin(new_pin)?;
    // step 3 — Verify master password against persisted pw_wrap
    // (load_meta_and_config opens the conn lazily and refreshes state.config).
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(_dek) => {
            // step 4 — reorder correct: PIN decoded, master verified, now
            // take the live session mutably right before the mutating call.
            let session = state.session.as_mut().expect("checked above");
            // Master verified — re-mint. mint_quick_wrap re-validates the PIN
            // (defensive), generates a fresh quick_salt, re-derives Quick KEK
            // (Argon2id m=64MiB/t=6/p=4), wraps the live DEK, and atomically
            // replaces session.quick_wrap + .quick_salt. The previous wrap's
            // Zeroizing<Vec<u8>> drops AFTER the assignment, zeroing old bytes.
            mint_quick_wrap(session, new_pin)
        }
        Err(_) => {
            // Wrong master — rate-limit (matches unlock_vault_inner precedent)
            // and DO NOT mutate quick_wrap/quick_salt.
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

/// Disable the quick-PIN by zeroizing in-memory `quick_wrap` + clearing
/// `quick_salt`. Requires the master password (locked decision 3) and a fully
/// unlocked session. On success, `unlock_quick` will reject (no quick_wrap)
/// and idle lock behaves as a FULL LOCK (IdleLockedState.quick_wrap = None).
pub fn clear_quick_wrap_inner(
    state: &mut VaultState,
    master_password: &str,
) -> Result<(), VaultError> {
    // step 1 — unlocked-session-only precondition (releases borrow immediately
    // so step 3's load_meta_and_config(state) can take &mut VaultState cleanly).
    state.session.as_ref().ok_or(VaultError::Locked)?;
    // step 3 — Verify master password against persisted pw_wrap.
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(_dek) => {
            // step 4 — reorder correct: master verified, now take the live
            // session mutably right before the mutating (zeroize) call.
            let session = state.session.as_mut().expect("checked above");
            // Master verified. Zeroize quick_wrap (drop the Zeroizing<Vec<u8>>;
            // its Drop impl zeroes the bytes) and clear quick_salt.
            session.quick_wrap = None;
            session.quick_salt = [0u8; 32];
            Ok(())
        }
        Err(_) => {
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}
```

```rust
// src-tauri/src/lib.rs additions
#[tauri::command]
fn set_quick_pin(
    new_pin: String,
    master_password: String,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = state.lock().expect("poisoned");
    set_quick_pin_inner(&mut s, &new_pin, &master_password).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_quick_pin(
    master_password: String,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = state.lock().expect("poisoned");
    clear_quick_wrap_inner(&mut s, &master_password).map_err(|e| e.to_string())
}

// generate_handler![...add to the existing list...]
//   set_quick_pin,
//   clear_quick_pin,
```

## Frontend changes — component list with props/responsibilities

| Component | Props (additions) | Responsibility |
|-----------|-------------------|----------------|
| `Editor` | (internal) `readMode: boolean` `useState` (replaces `noteReadMode`) | Generalized view/edit state machine; renders read-only renderer in VIEW, editable FieldRow list in EDIT; mounts ScrollToTopButton for notes; Escape keydown listener gated on `!confirmingDelete` |
| `ReadField` (NEW, inline OR `src/components/ReadField.tsx`) | `label, value, sensitive?, onCopy?, fieldName?` | Read-only row with masked-sensitive show/hide toggle + CopyButton wired to `copyField`. Used by Editor VIEW-mode renderer for Login/Card fields |
| `IconButton` (NEW) | `icon, aria-label (required), title?, variant?, size?, disabled?, onClick?, className?` | Single icon-button primitive; always-Spanish aria-label; native `title` passthrough for tooltip |
| `ScrollToTopButton` (NEW) | `threshold?` (default 200) | Notes-only fixed-position icon button; `window.scrollTo({top:0,behavior:"smooth"})`; z-40 below idle banner |
| `CopyButton` | `+title?: string` (AD-09) | Becomes icon-only in Slice I (renders `IconButton` internally); `title` passthrough |
| `FieldRow` | (internal: stack CopyButton below textarea when `multiline && onCopy`) | Show/hide toggle becomes `IconButton` (Slice I) |
| `ConfirmDialog` | (internal) `useEffect` Escape-to-cancel | Closes the dialog on Escape instead of letting Editor's handler route |
| `Settings` | (internal) new "PIN rápido" subsection local state | Master-pw-verified Set/Change/Clear quick-PIN flow |

### Reducer / store deltas in `session.ts`

```ts
// New actions on SessionState:
setQuickPin: (newPin: string, masterPassword: string) => Promise<boolean>;
clearQuickPin: (masterPassword: string) => Promise<boolean>;
// Both: set({ loading:true, error:null }) → await lib call → set({ loading:false }) on success;
// on catch: set({ loading:false, error: parsed }) and return false. Mirrors `unlock`.
```

No changes to `view.ts` (AD-01 confirmed).

### New Settings section layout sketch

```
<div class="panel ...md:max-w-2xl">
  <h1>Configuración y backups</h1>
  <section>
    <!-- existing idle timeouts / clipboard sliders / disable-lock (unchanged) -->

    <!-- NEW: PIN rápido (AD-04) -->
    <div class="flex flex-col gap-4 border border-cyber-neon/20 bg-cyber-panel/60 p-4">
      <h2>PIN rápido</h2>
      <input id="quick-pin-master" type="password" placeholder="Contraseña maestra" />
      <input id="quick-pin-new" type="text" inputMode="numeric" placeholder="4 a 6 dígitos" />
      <input id="quick-pin-confirm" type="text" inputMode="numeric" placeholder="Repetir PIN" />
      <div class="flex gap-2">
        <NeonButton variant="primary">Establecer PIN</NeonButton>
        <NeonButton variant="ghost">Limpiar PIN</NeonButton>
      </div>
      <p role="alert" class="text-glow-magenta text-sm">{error}</p>
    </div>

    <!-- existing Atajos para notas fijadas -->
    <!-- existing Backups list + Volver button -->
  </section>
</div>
```

## Tailwind/CSS specifics

| Element | Concrete classes |
|---------|-----------------|
| Editor panel — narrow (Login/Card, existing + new) | `panel relative z-10 mx-auto flex w-full max-w-full flex-col gap-5 p-6 md:max-w-2xl` (UNCHANGED) |
| Editor panel — wide (Note, view + edit + new) | `panel relative z-10 mx-auto flex w-full max-w-full flex-col gap-5 p-6 md:max-w-6xl md:px-8` (AD-05) |
| ScrollToTopButton position | `fixed bottom-4 right-4 z-40` (AD-08 — strictly below the App.tsx idle banner `fixed bottom-0 left-0 right-0 z-50`) |
| IconButton base | `relative inline-flex items-center justify-center border bg-cyber-panel/70 transition-all duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:shadow-none` + `h-8 w-8` (sm) or `h-10 w-10` (md) + VARIANT_CLASSES from NeonButton |
| ReadField (Login/Card read-only row) | mirror FieldRow's label `text-xs uppercase tracking-widest text-cyber-neon/70` + value row `flex items-center gap-2` + masked `••••` styling consistent with the editor's masked input |
| No CSS changes to `src/index.css` (the cyberpunk tokens `.shadow-neon`, `.text-glow-cyan`, `.text-cyber-neon` etc. are reused as-is) |

## Testing Strategy (Strict TDD active — `cargo test` from `src-tauri/` + Vitest)

| Layer | Focus | Approach |
|-------|------|----------|
| Unit (Rust, `fast_params`) | `set_quick_pin_inner`: wrong-master → `state.failure.consecutive_failures == 1` + `session.quick_wrap` unchanged byte-for-byte; malformed PIN → reject BEFORE deriving master KEK (assert `state.failure.consecutive_failures == 0`); unlocked-only (idle-locked + fully-locked → `Err(Locked)`, no mutation); valid set → `mint_quick_wrap` re-runs; new PIN can `unlock_quick` AFTER a manual idle-lock (round-trip); retry-old-PIN-FAILS-after-set (assert rate-limited). `clear_quick_wrap_inner`: wrong-master unchanged; valid clear → `session.quick_wrap = None` + `session.quick_salt = [0;32]`; subsequent `unlock_quick_inner` rejects with `Locked`; idle lock after clear behaves as full lock per `lock_session(Idle)` mapping `None → None`. | `commands.rs #[cfg(test)] mod tests` with `fast_params()` existing pattern |
| Integration (Tauri round-trip, no webview) | setup→unlock(quick_pin)→set_quick_pin(new_pin, master)→idle_lock→unlock_quick(new_pin) round-trip; setup→unlock(quick_pin)→clear_quick_pin(master)→idle_lock→FULL_LOCK path; wrong-master during set/clear → rate-limited + previous quick-PIN still resumes | Existing integration test harness (mock clipboard) |
| Unit (Vitest components) | `IconButton` — required `aria-label` Spanish, `title` passthrough, variant classes, disabled; `ScrollToTopButton` — hidden/visible/click/z-index via jsdom mocks; `CopyButton` — `title` passthrough; `FieldRow` — copy below textarea when `multiline && onCopy`; `ItemCard.RowCopyActions` — `title="contraseña"` / `title="url"`; `ReadField` (if extracted) — masked + show/hide + copy; `Editor` — full view/edit generalization tests; `Settings` — "PIN rápido" section; `ConfirmDialog` — Escape closes dialog; `ResponsiveLayout` — note panel `max-w-6xl`, tabs + Delete hidden at wider width | `@testing-library/react` + jsdom + mock `lib/tauri` |
| E2E (Vitest node smoke if available) | Unlock→List→open existing login (lands in VIEW)→Editar→Guardar→back to List; Settings→set quick-PIN→idle→quick-resume with new PIN; Settings→clear quick-PIN→idle→full-lock path | Existing Vitest-node smoke harness |

### TDD-first failures per slice (anchor tests — RED before implementation)

| Slice | First failing test (red) |
|-------|--------------------------|
| G | `commands::tests::set_quick_pin_wrong_master_leaves_quick_wrap_unchanged` (`src-tauri/src/commands.rs` `#[cfg(test)]`) — fails until `set_quick_pin_inner` order-of-checks is implemented |
| G | `Settings — renders 'PIN rápido' section with master + new + confirm inputs` (`src/screens/__tests__/Settings.test.tsx`) — fails until the new subsection renders |
| H+J | `Editor — existing login opens in VIEW mode (Editar visible, editable inputs absent)` (`src/screens/__tests__/Editor.test.tsx`) — fails until `readMode` generalization lands |
| H+J | `Editor — Escape on existing note in EDIT reverts to VIEW instead of navigating List` (`src/screens/__tests__/Editor.test.tsx`) — fails until Escape `useEffect` lands |
| H+J | `ResponsiveLayout — existing note editor-panel has max-w-6xl class` (`src/screens/__tests__/ResponsiveLayout.test.tsx`) — fails until AD-05 panel-width swap |
| H+J | `ScrollToTopButton — visible after mocked scrollY > 200 + click calls window.scrollTo({top:0,behavior:'smooth'})` (`src/components/__tests__/ScrollToTopButton.test.tsx`) — fails until component exists |
| I | `IconButton — renders with required Spanish aria-label` (`src/components/__tests__/IconButton.test.tsx`) — fails until component exists |
| I | `ItemCard — login password-copy icon has title='contraseña'` (`src/components/__tests__/ItemCard.test.tsx`) — fails until `CopyButton` `title` passthrough + `RowCopyActions` conversion |

### jsdom mock contracts

- **`ScrollToTopButton`**: tests MUST set `Object.defineProperty(window, "scrollY", { configurable: true, writable: true, value: <number> })` (or `vi.stubGlobal`) then `window.dispatchEvent(new Event("scroll"))`. The `window.scrollTo` mock: `const spy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});` then assert `expect(spy).toHaveBeenCalledWith({ top: 0, behavior: "smooth" })`. Cleanup: `spy.mockRestore()` + restore `scrollY`.
- **`IconButton` `title`/`aria-label`**: tests assert `expect(button).toHaveAttribute("title", "contraseña")` and `expect(button).toHaveAttribute("aria-label", /spanish-text/)`. No real hover — jsdom does not trigger native `title` tooltips, so the assertion is on the attribute only.
- **No real hover** for tooltips — the spec's test contract (`clipboard-security` delta) explicitly resolves this: assert on `title`/`aria-label` attributes, NOT on visual hover state.
- **Escape keydown**: `fireEvent.keyDown(window, { key: "Escape" })` (or `keyDown(document.body, ...)`) since the listener attaches to `window`. `ConfirmDialog` Escape test uses the same dispatch and asserts `onCancel` was called.
- **Rate-limit error parsing**: the existing `parseRateLimitDelay` helper is reused in Settings tests — mock `setQuickPin` to reject with `"unlock failed; rate-limited, retry after 800 ms"` and assert the Settings surface shows `strings.unlock.rateLimited(800)`.

### cargo test additions (Slice G) — exact test names

```rust
#[cfg(test)]
mod tests {
    // ... existing tests ...

    #[test]
    fn set_quick_pin_wrong_master_leaves_quick_wrap_unchanged() { /* ... */ }

    #[test]
    fn set_quick_pin_malformed_pin_rejects_before_master_check() { /* ... */ }

    #[test]
    fn set_quick_pin_requires_unlocked_session_idle_locked_rejected() { /* ... */ }

    #[test]
    fn set_quick_pin_requires_unlocked_session_fully_locked_rejected() { /* ... */ }

    #[test]
    fn set_quick_pin_valid_master_re_mints_and_previous_pin_fails_resume() { /* ... */ }

    #[test]
    fn clear_quick_wrap_wrong_master_leaves_quick_wrap_unchanged() { /* ... */ }

    #[test]
    fn clear_quick_wrap_valid_master_zeroizes_and_unlock_quick_rejects() { /* ... */ }

    #[test]
    fn clear_quick_wrap_requires_unlocked_session_idle_locked_rejected() { /* ... */ }

    #[test]
    fn clear_quick_wrap_requires_unlocked_session_fully_locked_rejected() { /* ... */ }
}
```

### ResponsiveLayout additions (wider note width, AD-05)

New test cases (write RED first):
- "existing note editor-panel has `max-w-6xl` class" — render `<Editor />` with `editorContext: { id: "note-1" }` + `getItem` mocked to return a note; assert `editor-panel.className` CONTAINS `max-w-6xl` and does NOT contain `max-w-2xl`.
- "new note editor-panel has `max-w-6xl` class" — `editorContext: { category: "note" }`; assert `max-w-6xl`.
- "existing login editor-panel has `max-w-2xl` class" — `editorContext: { id: "login-1" }` + `getItem` returns login; assert `max-w-2xl`.
- "tabs hidden + Delete hidden at the wider note width" — `editorContext: { id: "note-1" }` + `getItem` returns note; assert `queryByTestId("editor-category-tabs")` is null AND `queryByText(strings.editor.delete)` is null (VIEW mode).

### z-index consistency assertion (AD-08 vs AD-07 — ConfirmDialog masks the page)

`ConfirmDialog` itself renders at `z-50` (`ConfirmDialog.tsx` L29: `fixed inset-0`). When a delete-confirm opens while a long note is open, the dialog overlay (`z-50`) must cover `ScrollToTopButton` (`z-40`) — this is the desired behaviour (dialog masks the page). Add an assertion in a NEW `ScrollToTopButton.test.tsx` (preferred, co-located with the component) OR extend `ResponsiveLayout.test.tsx` so a future z-class shuffle does not let the scroll button poke through the modal:

- Render `<Editor />` for an existing note with `window.scrollY` mocked `> 200` so `ScrollToTopButton` is visible.
- Click Delete → `<ConfirmDialog>` opens (`fixed inset-0 z-50`).
- Assert the `<ConfirmDialog>` overlay (`z-50`) strictly wins z-order over the `ScrollToTopButton` (`z-40`) — e.g. assert the overlay's `className` contains `z-50` and the button's contains `z-40`, AND that the scroll button is NOT clickable / NOT above the modal while the dialog is open (a `pointer-events: none` style assertion OR a `getByText(strings.notes.scrollToTop).closest('button')` check that the element sits below the overlay in DOM hit-testing — jsdom does not perform hit-testing, so the strongest portable assertion is the z-class ordering + the dialog's `fixed inset-0` covering the button's `bottom-4 right-4`).
- After `onCancel` (Escape closes the dialog), assert `ScrollToTopButton` becomes clickable again.

This guards against a future z-class shuffle that would let the scroll button render above the modal.

## Security Analysis

### Master-pw gate for Set / Clear quick-PIN (Slice G — security-review gate)

Per `vault-session` delta + locked decision 1 + AD-03:

1. **Threat model restatement**: An attacker who sits down at an unlocked keyboard for a moment has the live DEK in `state.session.dek`. Without the master-pw gate, they could call `set_quick_pin("0000", "")` (or anything) and re-mint `quick_wrap` under a PIN they control. Later, after a full lock (process restart), they would NOT be able to resume — `quick_wrap` is in-memory only and is dropped on full lock. HOWEVER, after an idle lock (process still running), the attacker-planted `quick_wrap` is retained in `IdleLockedState`, and the attacker can resume the session with PIN "0000" WITHOUT the master password. Requiring the master password raises the bar: a momentary unlocked-session access is insufficient to plant a resume credential the attacker controls.
2. **Clear gate (locked decision 3)**: An attacker at an unlocked keyboard who silently disables a quick-PIN the user intentionally relies on would force a full-lock fallback that surprises the user. Requiring the master password prevents this (the attacker cannot disable without the master credential).
3. **Order of checks (AD-03)**: unlocked-session → PIN shape → master-pw verification → mutate. Wrong master rejects WITHOUT mutating. The structurally guaranteed invariant is: wrong-master CANNOT mutate `quick_wrap` because step 3 (master verification) returns BEFORE step 4's `as_mut` borrow ever happens. The borrow checker acts as a safety net that REJECTS wrong-order code (binding `state.session.as_mut()` before `load_meta_and_config(state)`) — it does not auto-magically enforce the prose order; the prose order is what we write, and the checker catches accidental divergence.
4. **Rate-limit on wrong master**: matches `unlock_vault_inner` precedent — `state.failure.record_failure()` returns the delay; `VaultError::RateLimited { delay_ms }` carries it. An attacker cannot infinity-poll the master password from the Settings surface. (The unlocked-session invariant + the per-attempt Argon2id cost of `derive_key` already make this expensive; the rate-limit is defense-in-depth.)
5. **No persistence**: `set_quick_pin` / `clear_quick_pin` do NOT write `vault_meta`, do NOT touch the DB, do NOT bump `FMT_VERSION`, do NOT alter the export payload. `quick_wrap`/`quick_salt` stay on `AppSession` (ephemeral). After a process restart, the previous quick-PIN does not exist until the user does a master-pw unlock (which mints `quick_wrap` from the optional `quick_pin`, unchanged from Phase-2 — see `unlock_vault_inner` L271-302).
6. **No DB schema bump**: confirmed by the `data-portability` delta's "No Phase-3 Export/Import Format Change" requirement.

### Unlocked-only invariant (Slice G)

`state.session.is_some()` is checked FIRST in both `set_quick_pin_inner` and `clear_quick_wrap_inner`. The `state.session.as_ref().ok_or(VaultError::Locked)` (a DISCARD-check — the borrow does not outlive the expression, so step 3's `load_meta_and_config(state)` can take `&mut VaultState` cleanly) rejects:
- Idle-locked (`state.session.is_none() && state.idle_locked.is_some()`) — the live DEK is zeroized; there is nothing LIVE to re-wrap. Re-wrapping against the idle-retained `quick_wrap` would either require decrypting it (which needs the user's PIN) or break the single-credential invariant. Phase-2 + spec reject this; Phase-3 honors it.
- Fully-locked (no session, no idle-locked) — no `AppSession` at all; nothing to re-mint against; `VaultError::Locked` (which `to_string()` renders "the vault is locked"). The spec scenario "Setting while fully-locked → no-active-session error" maps to `VaultError::Locked` (the existing error variant; a distinct `NoActiveSession` variant was considered and rejected in AD-03 alt-b).

### Threat model restatement (Phase-2 carryover, unchanged by Phase-3)

`quick_wrap` / `quick_salt` are EPHEMERAL IN-MEMORY ONLY:
- NOT persisted to disk.
- NOT in `vault_meta`.
- NOT in the export payload (`VaultPayloadVersioned::V1`).
- Dropped on `LockSessionKind::Full` (window close, manual lock, shutdown).
- Retained across `LockSessionKind::Idle` (in `IdleLockedState`).

No offline-brute-force target exists. Online `unlock_quick` attempts are bounded by `state.quick_failure` (250ms→10s exponential) and the per-call Argon2id cost (m=64MiB/t=6/p=4). Phase-3 ADDS the master-pw gate for Set/Clear (defense-in-depth for walked-away-unlocked attacks) and changes NO other Phase-2 invariant.

## Risks + Mitigations + Slice plan recommendation (G → H(+J) → I)

| Risk | Severity | Mitigation |
|------|----------|------------|
| **2.6 keystone** generalizes `noteReadMode` → `readMode`; touches `Editor.tsx` central state + ~7 test files | High | Strict TDD on mode transitions (anchor tests in TDD-first table). Merge Slice J into H to avoid a second Editor pass (AD-11). Lock `readMode` to local `useState` (AD-01) — do NOT lift to viewStore — so the blast radius is contained to Editor + its test file. |
| **Master-pw verification order** — wrong master must reject WITHOUT mutating | High | Structural invariant: step 3 returns BEFORE step 4's `as_mut` (wrong-master cannot reach the mutate). Borrow checker is a safety net that rejects wrong-order code (AD-03). Rust unit tests assert byte-for-byte unchanged. Rate-limit `state.failure` (matches Phase-2 `unlock_vault_inner`). |
| **Escape vs ConfirmDialog coordination** — Escape could fire both handlers | Med | Editor handler early-returns on `confirmingDelete` (AD-06); ConfirmDialog attaches its OWN listener only while open and calls `onCancel` (AD-07). Tests assert both paths. |
| **Fullscreen layout impact on 2.3 tabs + 2.5 Delete** | Med | 2.3 tabs are gated on `!isNew` AT THE JSX level (not CSS) — widening the panel cannot re-expose them. 2.5 Delete is gated on `!readMode && !isNew` — same. `ResponsiveLayout.test.tsx` addition asserts both at the wider width. |
| **`lucide-react` dependency on React 19.1** | Low | `lucide-react` is tree-shakable; import only the icons used. Verify React 19.1 compatibility in `package.json` resolution at Slice-I apply (Open Questions). No Tauri capability review needed (pure JS). |
| **jsdom cannot observe scroll or hover** | Med (test-only) | Mock contracts in AD-13: `window.scrollY` setter + dispatch `scroll`, `window.scrollTo` spy. Assert `title`/`aria-label` attributes for tooltips (no real hover). |
| **Row-component churn** (2.1 + 2.7 both touch CopyButton + ItemCard.RowCopyActions) | Med | Build `IconButton` primitive ONCE at the top of Slice I, apply across all in one pass (AD-11 ordering). |
| **Quick-PIN clear while idle-locked** | Low (Med if unhandled) | `set_quick_pin_inner`/`clear_quick_wrap_inner` reject via `state.session.as_ref().ok_or(Locked)` (AD-03, discard-check form — borrow released before step 3's `&mut VaultState`). Test coverage for idle-locked path. |
| **Existing Editor tests assert immediate-edit for logins/cards** | High (test-only) | Strict TDD — write the new VIEW-mode tests FIRST (red), then update the existing immediate-edit assertions to expect VIEW-mode default. Same slice as 2.6 (keystone). |
| **ScrollToTopButton overlap with idle-warning banner** | Low | `z-40` strictly less than banner `z-50` (AD-08). `ResponsiveLayout.test.tsx` asserts the class. |
| **`ConfirmDialog` `useEffect` deps `[onCancel]` churn** | Low | `setConfirmingDelete` is referentially stable (React `useState` setter); `() => setConfirmingDelete(false)` is a fresh identity per render but the inline arrow is wrapped in `useCallback` OR the Settings dialog reuses the same stable setter. Open Questions tracks verification. |
| **`IconButton` built in Slice I but `ScrollToTopButton` (Slice H+J) wants to consume it** | Med (slice-ordering) | TWO options: (a) Re-order the slices to G → I (IconButton only) → H+J → I completion (button conversions). Rejected — fragments Slice I. (b) `ScrollToTopButton` uses a plain inline `<button>` with `aria-label` in Slice H+J, refactored to `<IconButton>` in Slice I. Choice (b) is recommended — `ScrollToTopButton` is the ONLY icon consumer in H+J and the inline button is one line of JSX; the refactor in Slice I is mechanical. Documented in Open Questions for the apply phase. |

## Slice plan recommendation (final, after the H+J merge)

1. **G — Quick-PIN management** (security-sensitive; isolated to backend + Settings + session store + strings; security-review gate).
2. **H+J — Editor view/edit generalization + note UX + tab hiding + copy-below** (KEYSTONE — merged; the heaviest Editor iteration but a single pass over `Editor.tsx` + `Editor.test.tsx` + `ResponsiveLayout.test.tsx` + `FieldRow.test.tsx`).
3. **I — Icon + tooltip primitives + button conversion** (lands LAST; builds `IconButton` once, applies across List + ItemCard + FieldRow + Editor + CopyButton; adds `lucide-react`; refactors `ScrollToTopButton`'s inline button into an `IconButton`).

## Open Questions / Verification-at-apply notes

- [ ] **`lucide-react` React 19.1 resolution** — at Slice-I apply, run `npm install lucide-react` and confirm `package.json` resolves a version that declares `react@^19` as a peer (or compatible). Confirm no runtime warning. If a version disagreement surfaces, pin `lucide-react` to the latest version known to support React 19.1 and document the pin in the Slice I commit.
- [ ] **ConfirmDialog Escape listener cleanup** — verify that the `useEffect([onCancel])` cleanup runs on dialog close (the parent stops rendering `<ConfirmDialog>`). Test: open the dialog, press Escape, assert `onCancel` called, assert no second `keydown` handler leaks (use `vi.spyOn(window, "removeEventListener")` if needed).
- [ ] **`ScrollToTopButton` inline-button-to-IconButton refactor** — if the H+J slice ships the inline button, ensure the Slice-I refactor is captured as an explicit sub-task in `tasks.md` (do not let it slip); the inline button is a placeholder that MUST be replaced by `<IconButton>` before Slice I closes so the `aria-label` invariant is centrally enforced.
- [ ] **Settings store-action vs direct lib call** — the design recommends `useSessionStore.setQuickPin`/`clearQuickPin` actions for consistency with `setup`/`unlock`. If the apply phase finds the store actions add indirection without test benefit, they can be inlined to direct `lib/tauri.ts` calls from Settings. Either is acceptable; the design's recommendation is the store action for symmetry with the existing session surfaces.
- [ ] **`VaultError::Locked` for fully-locked set/clear** — the spec scenario text says "no-active-session error"; the design maps this to the existing `VaultError::Locked`. Verify the Spanish surface string in Settings makes the distinction clear to the user (the spec's "unlocked-session-required" and "no-active-session" are observable-behaviour distinctions; the existing `Locked.to_string()` = "the vault is locked" is acceptable for both, but a more specific error string could be added if the apply phase wants to disambiguate idle-locked vs fully-locked rejections in the UI).
- [ ] **`mint_quick_wrap` is `fn` (private)** — confirm it stays private after the Slice G additions; `set_quick_pin_inner` is a sibling in the same module so it can call `mint_quick_wrap` directly without a `pub` change.
- [ ] **`useCallback` for `ConfirmDialog`'s `onCancel`** — if the Editor's inline `() => setConfirmingDelete(false)` causes `useEffect` attach/detach churn, wrap it in `useCallback([])` (the `useState` setter is stable). Verify at apply.
- [ ] **Slice H+J PR size** — if the merged slice exceeds the 400-line chained-PR budget, split AFTER the keystone (2.6 + 2.2 + 2.5 + 2.8 + 2.9 + 2.10) lands as PR-1 and then send J (2.3 + 2.4) as PR-2 (smallest deltas — one render gate + one FieldRow prop). Measure at apply; do not pre-split unless the line count overflows.
- [ ] **z-index consistency: ConfirmDialog vs ScrollToTopButton (AD-08 + AD-07)** — `ConfirmDialog` renders at `z-50` (`ConfirmDialog.tsx` L29, `fixed inset-0`); `ScrollToTopButton` at `z-40`. When a delete-confirm opens while a long note is open, the dialog overlay (`z-50`) covers the scroll button (`z-40`) — desired behaviour (dialog masks the page). Add the assertion documented under "z-index consistency assertion" in the Test Plan so a future z-class shuffle does not let the scroll button poke through the modal. Prefer a dedicated `ScrollToTopButton.test.tsx` case OR extend `ResponsiveLayout.test.tsx`.
- [ ] **Editor "Editar elemento" h1 in EDIT mode for existing items** — the spec scenario "h1 reverts to 'Editar elemento' upon entering Edit mode" says the h1 reads "Editar elemento" for the DURATION of Edit mode. Verify the Editor h1 becomes a three-way conditional: `isNew ? titleNew : showReadMode ? values.title : titleEdit` (where `titleEdit = "Editar elemento"`).
- [ ] **`confirmingDelete` should NOT block Escape when ConfirmDialog is dismissed via clicking the backdrop** — if a future ConfirmDialog change adds backdrop-click-to-cancel, the Editor's `confirmingDelete` flag flips BEFORE the Escape path runs; the early-return stays correct. Verify no regression.

## Migration / Rollout

- **No DB migration** anywhere in Phase-3 — `quick_wrap`/`quick_salt` are ephemeral; the `vault-session` delta explicitly does not change schema. The `data-portability` delta's "Phase-3 No Export/Import Format Change" requirement re-affirms no `FMT_VERSION` bump.
- **No exporter/importer changes** ⇒ no backup-format split on rollback.
- **`lucide-react` rollback** is a single `package.json` line removal (no Tauri capability to revoke; pure JS dep).
- **Editor rollback** reverts `readMode` to Phase-2's `noteReadMode` (runtime state, no persistence impact — a user with an open session loses the VIEW-mode default for logins/cards; the editable surface returns).
- **Settings rollback** removes the "PIN rápido" section; existing quick-PIN (if any) keeps working because `mint_quick_wrap` during master-unlock is unchanged.

## Status

Design complete. Ready for `sdd-tasks`.