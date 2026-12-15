## MODIFIED Requirements

### Requirement: Render delivery state and selected change details

The board MUST render the decoded `spego board --json` payload in the CLI's order, showing sprint sections, ungrouped changes, priority, status, task progress, plan state, signals, estimates, warning messages, and `next`, and MUST NOT recompute delivery, priority, ordering, dependency, pricing, or progress rules. Selecting a change MUST open details from the accepted snapshot, and task summaries MUST load only for an eligible selected change.

#### Scenario: Payload order and fields are preserved

- **WHEN** a board payload containing sprints, ungrouped changes, priorities, warnings, and a next suggestion decodes
- **THEN** the native view shows the sprint sections and change rows in the payload's order with their priority, status, progress, plan state, signals, and available estimates
- **AND** `next` and every warning message are visible at board level

#### Scenario: Backend completed reads as archived

- **WHEN** a change's backend status is `completed`
- **THEN** the row reads `archived` while the payload's status value is not rewritten

#### Scenario: An empty board is distinguished from an unavailable adapter

- **WHEN** a workspace without a resolvable OpenSpec adapter is rendered
- **THEN** the pane shows the adapter-unavailable warning instead of a healthy empty board

#### Scenario: Display toggles control what is shown

- **WHEN** the archived toggle is off and a finished sprint exists
- **THEN** archived ungrouped changes and the finished sprint section are hidden and a count of the hidden sections is shown

#### Scenario: Details come from the accepted snapshot without mutation controls

- **WHEN** a change is selected through the board's own selection control
- **THEN** its details show priority, blockers, gap notes, missing artifact types, warning codes, conflict track, plan state, progress, and available estimates and actuals
- **AND** no control invokes a mutating command

#### Scenario: Task summaries load only for an eligible change

- **WHEN** details open for an active, non-archived change whose plan is readable and non-empty
- **THEN** exactly that change's task summaries are requested and rendered in adapter order with title and status

#### Scenario: Ineligible changes keep board-only details

- **WHEN** details open for an archived change, or for a change whose plan is missing, unreadable, or known-empty
- **THEN** no task request is issued
- **AND** the board-only details remain visible

#### Scenario: Duplicate rows and duplicate task titles stay valid

- **WHEN** one change appears in more than one sprint context, or two tasks carry the same title
- **THEN** every rendered row keeps a unique native key and stays visible

#### Scenario: Selection survives a refresh

- **WHEN** a refresh reorders rows but the selected change is still present
- **THEN** the selection remains on that change
- **AND** it clears when the change is no longer present

### Requirement: Render the board as a native table

Each change MUST render as a table row with the columns `id`, `pri`, `change`, `signals`, `status`, `tasks`, and `plan`, plus `hours` when the payload carries estimates, aligned under a column header, with `pri` immediately after `id` rendering `p0`–`p3` or `—` when unset. Status and plan state MUST render as the CLI's own portable symbols with distinct tones, and the `change` column MUST NOT truncate a slug.

#### Scenario: Rows render as aligned columns

- **WHEN** a section holds several changes
- **THEN** each change renders one row with its `id`, `pri`, `change`, `signals`, `status`, `tasks`, and `plan` cells aligned under the column header
- **AND** the `change` cell carries the slug in full even when the pane is narrow enough to squeeze the other columns

#### Scenario: Priority cell renders level or dash

- **WHEN** a section holds one change with `priority: "p0"` and one change without `priority`
- **THEN** the `pri` cells render `p0` and `—` respectively

#### Scenario: Details match the row
- **WHEN** a user selects a row with an own priority and then a row without one
- **THEN** the priority detail shows the first value and then `—`

#### Scenario: Status and plan render the CLI's symbols

- **WHEN** a section holds a blocked change and an in-progress change whose plan is planned
- **THEN** the blocked row's status cell renders `×` with the error tone and the in-progress row renders `▶` with its own tone
- **AND** the plan cells render `✓` for a plan holding items and `—` when the plan holds none, is unreadable, or the change is satisfied
- **AND** the words `blocked`, `in-progress`, and `planned` remain available in the change's details

### Requirement: Handle CLI and lifecycle failures

Every process start and JSON decode MUST be protected against failure, and output MUST be accepted only after a successful exit, no timeout, and structural validation of every consumed field. Failures MUST be reported without rendering a partial payload, and a failed board read MUST retain the last successful board with a visible stale indication.

#### Scenario: A missing executable is reported, not installed

- **WHEN** `spego` is not resolvable on the host PATH
- **THEN** the pane shows an actionable error and starts no installer or shell profile

#### Scenario: Process failures do not produce a board

- **WHEN** the process fails to start, exceeds its timeout, or exits nonzero
- **THEN** the pane reports the failure, using stderr for diagnostics when available
- **AND** no partial or empty board is presented as successful

#### Scenario: Malformed or wrong-shaped output is rejected

- **WHEN** stdout is not valid JSON, or decodes to a shape missing a consumed field
- **THEN** the pane reports a load failure instead of rendering a partial payload

#### Scenario: An output stream at the host cap is rejected

- **WHEN** a captured stdout or stderr stream reaches the host's 16 MiB cap
- **THEN** the result is treated as possibly truncated and rejected

#### Scenario: Optional counts are validated as a pair

- **WHEN** `taskCount` or `tasksDone` is present
- **THEN** both are present as nonnegative integers with `tasksDone` not exceeding `taskCount`
- **AND** their absence is not treated as an incompatible CLI

#### Scenario: Optional priority is validated against the fixed scale

- **WHEN** `priority` is present on a change
- **THEN** it MUST be one of `p0`, `p1`, `p2`, or `p3`, and any other type or value rejects the payload
- **AND** its absence is accepted without treating the CLI as incompatible

#### Scenario: Invalid priority rejects the entire refresh
- **WHEN** a refresh supplies `p4`, `P0`, JSON null or a number in a sprint or ungrouped row
- **THEN** the pane keeps the last accepted board with a visible stale error

#### Scenario: An older CLI is reported as incompatible

- **WHEN** the binary rejects `--fresh`
- **THEN** the pane reports a compatibility error
- **AND** no fallback to ordinary indexed board output occurs

#### Scenario: A failed refresh keeps the previous board

- **WHEN** a board request fails after a successful load
- **THEN** the previous board stays visible with a stale or error indication
- **AND** a further manual refresh is possible

#### Scenario: A task failure stays inside details

- **WHEN** a task request fails after the board loaded
- **THEN** the error appears with the task details while the board rows keep their payload values
- **AND** board progress is never derived from the task response

#### Scenario: Busy state is cleared on every path

- **WHEN** a start attempt fails before reaching the process callback
- **THEN** the pane leaves its loading state so refresh remains available

#### Scenario: Sync fails after possible writes

- **WHEN** sync fails to start, times out, or exits nonzero
- **THEN** the pane reports the sync failure and attempts one fresh board read
- **AND** the sync error stays visible even if the read succeeds
- **AND** the pane never retries sync automatically
