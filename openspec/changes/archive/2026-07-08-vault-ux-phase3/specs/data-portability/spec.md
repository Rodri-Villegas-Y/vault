# Delta for data-portability

## ADDED Requirements

### Requirement: Phase-3 No Export / Import Format Change

The system SHALL NOT modify the vault export schema, the `VaultPayloadVersioned` format, the `Export` / `Import` command surfaces, or the `FMT_VERSION` constant as part of Phase-3. The `quick_wrap` / `quick_salt` artifacts introduced/managed by the vault-session Set/Clear Quick-PIN requirements remain EPHEMERAL IN-MEMORY ONLY and MUST NOT be represented in the export payload. The Phase-3 Editor/view-mode and icon UX changes introduce no persisted artifact and require no importer/exporter update. This requirement is an explicit out-of-scope marker so a future change cannot accidentally claim Phase-3 retroactively added a payload field.

(Req coverage: out-of-scope marker for the Phase-3 bundle — no FMT_VERSION bump, no schema change, no exporter/importer impact.)

#### Scenario: Export payload is unchanged after Phase-3 landings

- GIVEN a vault exists and Phase-3 has shipped (quick-PIN management, view/edit generalization, icon affordances)
- WHEN the user exports the vault
- THEN the produced `VaultPayloadVersioned` payload contains the SAME schema and the SAME `FMT_VERSION` as before Phase-3
- AND no `quick_wrap` or `quick_salt` field appears anywhere in the payload

#### Scenario: Import works against pre-Phase-3 and Phase-3 vaults identically

- GIVEN a vault exported under Phase-2 (or earlier) and a vault exported under Phase-3 (same `FMT_VERSION`)
- WHEN either payload is imported
- THEN the importer succeeds for both identically (no schema branch on a Phase-3 marker, because none exists)

## REMOVED Requirements

(None.)