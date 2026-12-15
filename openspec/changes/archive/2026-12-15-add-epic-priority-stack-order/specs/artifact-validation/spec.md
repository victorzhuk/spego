## ADDED Requirements

### Requirement: Validate optional epic priority
Epic create and update SHALL accept `meta.priority` only as `p0`, `p1`, `p2` or `p3`.
Omission from a metadata object SHALL leave priority unset.
The system SHALL NOT infer a default or require a migration.

#### Scenario: Persist each supported level
- **WHEN** a user creates an epic for an active change or replaces its metadata with a supported priority
- **THEN** reading the epic returns the exact supplied priority

#### Scenario: Reject invalid priority without persistence
- **WHEN** create or update supplies `P0`, `p4`, an empty string, null or a number as priority
- **THEN** validation names the accepted values without creating an epic or changing its revision or metadata

#### Scenario: Preserve or clear priority according to metadata replacement
- **GIVEN** an existing epic with priority `p1`
- **WHEN** a title update omits `--meta`
- **THEN** priority remains `p1`
- **WHEN** a subsequent update supplies the current metadata without the priority key
- **THEN** the epic and its board row both omit priority
