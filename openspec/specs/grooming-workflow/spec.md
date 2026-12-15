# grooming-workflow Specification

## Purpose
Define the `spego-groom` workflow that owns the judgment layer of the delivery mirror — dependencies, required artifacts, gaps, conflict tracks, Size Tiers and sprint grouping — as the sole writer of judged mirror state, persisting only through `spego create` and `spego update`.

## Requirements

### Requirement: Groom delivery mirror state
The `spego-groom` workflow SHALL orient, sync, analyze, plan and summarize.
Orient from `spego board --json` and `spego epics --json`.
Address drift during sync and planning.
Analyze dependencies, required artifacts, links, gaps, conflict tracks, size tiers and delivery priorities.
Judge priority by urgency and release criticality independently of dependencies.
Plan one releasable, testable sprint by default.
Require confirmation before creating or updating plans.

#### Scenario: Mechanical sync leaves priority to grooming
- **WHEN** sync creates a missing epic alongside an existing prioritized epic
- **THEN** the new epic has no priority and the existing priority remains unchanged

#### Scenario: Priority edits preserve other metadata
- **WHEN** grooming changes priority on an epic with dependencies, a tier and recorded actuals
- **THEN** it preserves all unrelated metadata and uses the returned revision for subsequent edits
- **AND** a revision conflict stops the plan write until grooming reads current state and reconciles the conflict

#### Scenario: Dependency order wins over priority in the stored plan
- **WHEN** a confirmed sprint includes a `p0` change requiring a `p3` change
- **THEN** the prerequisite precedes the dependent in stored order
- **AND** among independent available choices grooming prefers higher own priority and retains existing order for ties

#### Scenario: Groom an ungroomed workspace
- **WHEN** a user runs the groom workflow in a workspace with active changes and no epics
- **THEN** the workflow creates one epic per active change with judged `deps`, `requires`, links, gap flags, `track`, `priority`, and `tier`
- **AND** proposes one sprint — the first releasable unit — confirming sprint epic priorities and persisting its `sprint-plan` artifact after user confirmation
- **AND** leaves the remaining changes in the backlog, with no `sprint-plan`

#### Scenario: Sprint creation sets or confirms epic priorities
- **WHEN** the user confirms creation or update of a `sprint-plan` for a selected set of changes
- **THEN** the workflow confirms or adjusts `priority` (`p0`–`p3`) on each sprint epic
- **AND** persists changed priorities via `spego update --expected-revision` before writing the plan
- **AND** stores prerequisite-first order in `sprint-plan.meta.changes` as the final board tie-breaker

#### Scenario: A second sprint is formed at the next groom
- **WHEN** the groom workflow runs after the scheduled sprint has closed and pending changes remain
- **THEN** the workflow proposes the next sprint from the backlog
- **AND** does not propose any sprint beyond that one

#### Scenario: More than one sprint on request
- **WHEN** the user explicitly asks the plan phase for more than one sprint
- **THEN** the workflow proposes the requested number of sprints in dependency order
- **AND** still leaves every change not placed in those sprints in the backlog

#### Scenario: Tracks reflect judged conflicts
- **WHEN** the analyze phase finds two pending changes that touch the same subsystem
- **THEN** the workflow assigns both epics the same `track`
- **AND** assigns a pending change touching an unrelated subsystem a different `track`

#### Scenario: Tiers size the change, not the flow
- **WHEN** the analyze phase judges a change that will be delivered by a heavier Flow
- **THEN** the assigned `tier` reflects the size of the change itself
- **AND** the Flow's cost is left to the profile that prices the tier

#### Scenario: Incremental re-groom
- **WHEN** the groom workflow runs in a previously groomed workspace
- **THEN** existing epics are updated in place using `--expected-revision`
- **AND** revisions accumulate instead of artifacts being recreated

#### Scenario: Drift repair
- **WHEN** the mirror reports `orphan-epic`, `ungroomed-change`, or `closable-sprint` warnings
- **THEN** the workflow runs `spego sync` to repair the mechanical subset — missing epics, finished sprints, and epics of archived changes
- **AND** proposes disposition only for epics that resolve to no OpenSpec change, applying it after user confirmation and keeping such epics by default

### Requirement: Groom is the sole writer of mirror state
The groom workflow SHALL be the only writer of judged mirror state — epic judgment fields and structured sprint-plan state — persisting exclusively through `spego create` and `spego update --expected-revision`, and SHALL NOT write under `openspec/` or mutate OpenSpec lifecycle state. Recorded Flow actuals are the one exception: they are measurements supplied by the Flow that delivered a change, neither judged nor derived from the filesystem, and SHALL be written only by the `spego record` command, which SHALL NOT write any other epic field.

#### Scenario: OpenSpec artifacts need changes
- **WHEN** grooming reveals that an OpenSpec change's own artifacts need modification
- **THEN** the workflow directs the user to the matching OpenSpec command
- **AND** does not modify OpenSpec files itself

#### Scenario: Groom does not record actuals
- **WHEN** a grooming session runs against a workspace with recorded actuals
- **THEN** the workflow leaves every recorded run untouched
- **AND** does not ask the user to recall how long a change took

#### Scenario: Recording writes only actuals
- **WHEN** a Flow records a run against a change whose epic also carries judged deps, gaps, and a tier
- **THEN** only the recorded runs change
- **AND** every judged field keeps its value
