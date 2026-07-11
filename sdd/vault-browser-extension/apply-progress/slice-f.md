# Apply Progress: vault-browser-extension

## Slice F: Field Matching Engine + Auto-Fill Executor

**Status**: COMPLETE ✅
**Date**: 2026-07-10
**Branch**: `feat/vault-browser-extension`

### TDD Cycle

| Phase | Status |
|-------|--------|
| RED (write failing tests) | ✅ All 24 new tests failed as expected |
| GREEN (implement code) | ✅ All 212 tests pass (24 new + 188 existing) |
| REFACTOR (code review) | ✅ Clean, no duplication concerns |

### Tasks Completed

| Task | Description | File |
|------|-------------|------|
| F.1 | RED tests written (24 tests, all initially failing) | `extension/__tests__/extension.test.js` |
| F.3 | Selector engine with 5 kinds + CSS.escape safety | `extension/content/field-matcher.js` (190 lines) |
| F.4 | `findElement()` priority-order matching | `extension/content/field-matcher.js` |
| F.5 | `findField()` + heuristic fallback + hidden input skip | `extension/content/field-matcher.js` |
| F.6 | Form detection: DOMContentLoaded + MutationObserver + WeakSet dedup | `extension/content/content-script.js` |
| F.7 | Auto-fill executor: 0/1/multi match handling, native value setter, event dispatch | `extension/content/content-script.js` |
| F.8 | 30s credential auto-clear with safe timer wrappers | `extension/content/content-script.js` |
| F.9 | Multi-match picker message to popup | `extension/content/content-script.js` |
| F.10 | Vault-locked state: skip queries, clear credentials on lock | `extension/content/content-script.js` |

### Tests Added

1. `test_field_matcher_name_selector` — name selector matches
2. `test_field_matcher_id_selector` — id selector matches
3. `test_field_matcher_autocomplete_selector` — autocomplete selector matches
4. `test_field_matcher_placeholder_selector` — case-insensitive contains match
5. `test_field_matcher_type_selector` — type selector matches
6. `test_field_matcher_selector_priority` — first match wins
7. `test_field_matcher_skips_hidden` — hidden inputs skipped
8. `test_field_matcher_heuristic_fallback` — no match_rules → heuristic
9. `test_field_matcher_no_match_returns_null` — no match → null
10. `field_matcher resolves display:none as hidden`
11. `field_matcher resolves visibility:hidden as hidden`
12. `test_content_script_detects_login_form` — form detection
13. `test_content_script_extracts_hostname` — hostname extraction
14. `test_content_script_single_match_auto_fills` — 1 match → fill
15. `test_content_script_multi_match_sends_to_popup` — shouldShowPicker()
16. `test_content_script_zero_match_no_op` — 0 matches → no action
17. `test_autofill_dispatches_input_event` — input event dispatched
18. `test_autofill_dispatches_change_event` — change event dispatched
19. `test_auto_clear_nulls_credentials` — 30s → variables nulled
20. `test_locked_state_no_detection` — locked → passive
21. `fillCredentials uses heuristic fallback when match_rules is null`
22. `auto-clear does NOT clear DOM input values`
23. `fillInputValue uses native setter`
24. `multi-form page: findField returns elements within form containing password`

### Key Learnings

- CSS.escape() is required for safe attribute selector construction
- Native `HTMLInputElement.prototype.value` descriptor bypasses React's synthetic value tracking
- `input[placeholder*="VALUE" i]` — the `i` flag enables case-insensitive matching
- Module-level `setTimeout` can be corrupted by cross-suite test mocks
- Safe timer wrappers preferring `globalThis.setTimeout` fixes test/mock conflicts

### Deviations from Design

- None — implementation matches ADR-3, ADR-5, and design docs
