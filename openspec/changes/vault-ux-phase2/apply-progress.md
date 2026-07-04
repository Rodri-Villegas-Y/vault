# Apply Progress: vault-ux-phase2

**Mode**: Strict TDD  
**Delivery strategy**: chained, stacked-to-main  
**Latest completed slice**: C4 (task 3.4 only)  
**Tasks complete**: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4 / 26 total

## Completed Tasks

- [x] 1.1 Category persists across Editor→List navigation via `viewStore`.
- [x] 1.2 Removed animated glitch/scan-beam title treatment; retained static neon glow.
- [x] 1.3 Removed dead setup/recovery link from Unlock.
- [x] 1.4 Added list refresh signal and import-triggered list refresh.
- [x] 2.1 Added Tauri window-state plugin wiring.
- [x] 2.2 Made primary screens responsive and textarea auto-grow.
- [x] 2.3 Added Settings controls surface.
- [x] 3.1 Added favorite DB column/order/export-import substrate.
- [x] 3.2 Added versioned V0/V1 payload and favorite portability.
- [x] 3.3 Added favorite command/frontend wiring and list/grid ItemCard modes.
- [x] 3.4 Added Visa/Mastercard/generic card brand detection plus brand SVG assets.

## Slice C4 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src/lib/cardBrand.ts` | Added | Pure `detectCardBrand` helper for Visa, Mastercard 51-55/2221-2720, and generic card fallback; stable asset mapping. |
| `src/lib/__tests__/cardBrand.test.ts` | Added | RED anchor `detect_brand_visa_mastercard_unknown` plus asset path coverage. |
| `src/assets/brand-visa.svg` | Added | Visa icon asset. |
| `src/assets/brand-mastercard.svg` | Added | Mastercard icon asset. |
| `src/assets/brand-card.svg` | Added | Generic card fallback icon asset. |
| `src/components/ItemCard.tsx` | Modified | Added optional card-brand icon rendering from supplied raw card digits without expanding the list DTO. |
| `src/components/__tests__/ItemCard.test.tsx` | Modified | Covered Visa, Mastercard, and generic icon rendering. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 3.4 complete only. |

## TDD Evidence

- RED: `npm test -- src/lib/__tests__/cardBrand.test.ts` failed because `src/lib/cardBrand.ts` did not exist.
- RED: `npm test -- src/components/__tests__/ItemCard.test.tsx` failed because `ItemCard` did not render brand icons.
- GREEN/REFACTOR: targeted tests passed after adding the helper, assets, and optional `cardNumberForBrand` render hook.

## Verification

- `npm test -- src/lib/__tests__/cardBrand.test.ts src/components/__tests__/ItemCard.test.tsx` — passed.
- `npm test` — passed (73 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.
- Rust tests were not run; no Rust code was touched in Slice C4.

## Deviations / Notes

- Task 3.4 did not fetch decrypted card numbers into list summaries. `ItemCard` exposes an optional `cardNumberForBrand` hook so later read-only card surfaces can provide raw digits without violating the current DTO boundary.
- Task 3.5 remains out of scope: no 4×4 grouped display, no raw card copy, and no login row copy actions were implemented.

## Remaining Tasks

- [ ] 3.5 Card grouped display and per-row copy actions.
- [ ] 4.1-6.4 later slices.
