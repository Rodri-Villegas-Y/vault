# Delta for password-generator

## MODIFIED Requirements

### Requirement: Configurable Generation

The system SHALL allow the user to trigger password generation via the existing "Generar" affordance. Phase-3 converts the "Generar" trigger to an ICON button (via `lucide-react`, per the item-management Icon Affordances requirement) whether it appears on the standalone GeneratorPanel OR inside the login Editor's password FieldRow. The trigger's behaviour (invoking the cryptographically secure RNG-backed generation pipeline with the configured length/charset options) is UNCHANGED by Phase-3. The login-editor "Generar" trigger SHALL be Edit-mode-ONLY per the item-management Category-Agnostic View / Edit Mode requirement; it MUST NOT render in VIEW mode. Icon conversion and tooltip/attribution behaviour (if any) for this trigger is owned by the item-management Icon Affordances requirement — this delta notes the cross-reference and does not re-specify it.

(Previously: "Generar" rendered as a TEXT trigger on the login password FieldRow and on the GeneratorPanel. Phase-3 makes it an icon; the generation behaviour is untouched.)

#### Scenario: Generar renders as an icon

- GIVEN the login Editor is open in EDIT mode (or the GeneratorPanel is open)
- WHEN the password FieldRow renders
- THEN the "Generar" affordance is an icon button (via `lucide-react`), not a text trigger, and carrying a Spanish `aria-label`

#### Scenario: Generar is Edit-mode-only inside the login editor

- GIVEN an existing Login is open in VIEW mode
- WHEN the password row renders
- THEN the "Generar" trigger is NOT rendered (it is Edit-mode-only; VIEW mode shows a masked copy affordance instead)

#### Scenario: Generated password still honours the configured length and charset

- GIVEN the user presses the icon "Generar" affordance inside the login editor (EDIT mode)
- WHEN the trigger fires
- THEN the generator pipeline produces a value honouring the configured length/charset options (behaviour unchanged from Phase-2) and inserts it into the password field

## REMOVED Requirements

(None.)