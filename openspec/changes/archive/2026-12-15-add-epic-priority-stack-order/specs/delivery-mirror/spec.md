## ADDED Requirements

### Requirement: Render the priority column
The default board SHALL show the epic's own priority or `—` in `pri` immediately after `id`.
Human `--graph` and `--gaps` SHALL omit this column.
Priority styling SHALL preserve alignment and row decorations.
Plain, non-TTY and `NO_COLOR` output SHALL contain no ANSI codes.

#### Scenario: Priority column renders set and unset values
- **WHEN** a sprint holds one ready backlog change with `priority: "p0"` and one ready backlog change with no priority
- **THEN** `spego board --plain` renders the `pri` column immediately after `id` with `p0` and `—`
- **AND** `--json` reports `priority: "p0"` on the first change and omits `priority` on the second

#### Scenario: Plain output suppresses priority color codes
- **WHEN** `spego board --plain` renders a change with `priority: "p0"`
- **THEN** the row contains `p0` with no ANSI escape codes
- **AND** panel borders stay aligned across all rows

#### Scenario: Satisfied row preserves struck priority
- **WHEN** a color-enabled terminal shows a visible `done` change with `priority: "p1"`
- **THEN** its `pri` cell renders `p1` struck through with the rest of the row

#### Scenario: Narrow panels retain the slug
- **WHEN** the terminal cannot fit all columns at their natural widths
- **THEN** the board preserves the full slug in priced and unpriced tables
- **AND** the right borders align after stripping ANSI codes

### Requirement: Classify each scope before sorting
The Mirror SHALL classify each sprint independently and treat ungrouped changes as one additional scope.
Satisfied rows belong to Band 3 even with blockers.
Of the remaining rows, blocked or paused status or any blocker puts a row in Band 2.
An unfinished direct dependency in the same scope puts any remaining row in Band 1.
All others belong to Band 0.
The Mirror SHALL emit bands in ascending order without changing blockers.

#### Scenario: A missing dependency prevents a false suggestion
- **GIVEN** the only active sprint stores `[child, parent]`
- **AND** parent depends on a missing slug and child depends on parent
- **WHEN** the board loads
- **THEN** child has empty blockers but waits in Band 1 before parent in Band 2
- **AND** `next` is null

#### Scenario: Satisfaction wins over blockers
- **WHEN** a done change still names a missing dependency
- **THEN** it follows all unsatisfied rows and cannot be next

### Requirement: Propagate urgency within a scope
Each row SHALL start with its own rank, from highest to lowest `p0`, `p1`, `p2`, `p3`, unset.
Each unsatisfied dependent without blocked or paused status SHALL pass its best rank to each prerequisite in scope.
Repeat until stable. Ignore edges touching any global cycle member.
Blocker lists alone SHALL NOT stop propagation.
The Mirror SHALL keep effective ranks private and preserve stored values.

#### Scenario: Transitive urgency reaches a shared prerequisite
- **GIVEN** a sprint stores backlog rows `[other, root, mid, low, urgent]`
- **AND** urgent (`p0`) needs mid, mid needs root (`p3`), and low (`p2`) needs root
- **AND** other has `p1` and mid has no priority
- **WHEN** the board loads
- **THEN** the order is `[root, other, mid, urgent, low]`
- **AND** JSON shows `p3` on root and omits priority on mid

#### Scenario: Inactive intermediates stop propagation
- **GIVEN** urgent (`p0`) needs bridge and bridge needs root (`p3`) in one sprint
- **WHEN** bridge is paused, blocked, done or completed
- **THEN** an independent ready `p1` row precedes root in each case

#### Scenario: Scope boundaries stop propagation
- **WHEN** a later sprint's `p0` row needs an earlier sprint's pending `p3` row
- **THEN** an independent ready `p1` row in the earlier sprint still precedes that prerequisite
- **AND** the earlier pending dependency alone does not block or queue the later row

### Requirement: Resolve stack ties deterministically
Bands 0–2 SHALL place prerequisites first within each band, excluding global cycle members.
Among placeable rows prefer best effective rank, then in-progress status, then best own rank, then scope order.
Append unsatisfied cycle members to Band 2.
Sort that suffix and Band 3 separately by own rank then scope order.
Scope order SHALL use stored sprint position or alphabetical slug for ungrouped rows.

#### Scenario: Downstream rows are outside the cycle
- **GIVEN** a sprint stores `[tail, x, y, child]` with equal priorities
- **AND** x and y need each other, child needs x, and tail needs child
- **WHEN** the board loads
- **THEN** Band 2 reads `[child, tail, x, y]`
- **AND** only x and y receive cycle warnings

#### Scenario: Own rank breaks an inherited tie after progress
- **GIVEN** a pending `p0` row needs a ready `p3` prerequisite
- **WHEN** that prerequisite is in progress alongside an independent fresh `p0` row
- **THEN** the prerequisite comes first
- **AND** with both ready rows in backlog the independent row comes first

## MODIFIED Requirements

### Requirement: Derive the delivery mirror
The system SHALL derive the Mirror on demand from read-only OpenSpec adapter state, epics and sprint plans.
It SHALL NOT persist the graph or mutate inputs.
Each sprint and the ungrouped list SHALL use stack order.
Rows SHALL include status, dependency information, blockers, gaps, missing artifacts, stable slug-derived ID and conflict group.
JSON SHALL include only valid own `priority` values and omit the key when unset.

#### Scenario: Board from groomed workspace
- **WHEN** an agent runs `spego board --json` in a workspace with epics and sprint-plans
- **THEN** the output lists sprints in sprint order with their changes in 4-band stack order
- **AND** each change carries status, blockers, gaps, missing artifacts, `id`, `group`, and optional `priority`
- **AND** no artifact or OpenSpec file is modified

#### Scenario: Missing artifacts and conflicts survive ranking
- **WHEN** the board ranks pending changes
- **THEN** missing artifacts equal `requires` minus resolvable `links`
- **AND** changes sharing a track must run sequentially
- **AND** different tracks permit parallel work unless dependencies order the changes

#### Scenario: Group reports the epic's track
- **WHEN** two pending changes' epics both carry `track: storage` and a third pending change's epic carries `track: tma`
- **THEN** the first two report `group: "storage"` and the third reports `group: "tma"`
- **AND** a pending change whose epic has no `track` reports `group: "?"`
- **AND** a satisfied change reports `group: "—"` regardless of its track

#### Scenario: Four-band stack separates ready, queued, blocked, and satisfied changes
- **WHEN** a sprint holds a `done` change `d`, an externally blocked `p0` change `b`, a pending change `q` (`p0`) depending on pending intra-sprint change `r1` (`p2`), and an independent ready change `r2` (`p1`)
- **THEN** `r1` and `r2` appear in Band 0 before `q` (Band 1), which appears before `b` (Band 2), which appears before `d` (Band 3)
- **AND** `r1` precedes `r2` in Band 0 because `r1` inherits effective priority `p0` from active dependent `q`

#### Scenario: Paused dependents do not elevate prerequisite priority
- **WHEN** a sprint holds pending `r1` (`p2`), paused `q` (`p0`, `deps: [r1]`), and independent ready `r2` (`p1`)
- **THEN** `r1` does not inherit `p0` from paused `q`
- **AND** `r2` (`p1`) precedes `r1` (`p2`) in Band 0

#### Scenario: In-progress breaks ties at equal effective priority without overriding higher priority
- **WHEN** Band 0 holds `a` (`p2`, `in-progress`), `b` (`p1`, `backlog`), `c` (`p1`, `in-progress`), and `d` (`p0`, `backlog`)
- **THEN** Band 0 orders them `[d, c, b, a]`

#### Scenario: Unset priority sorts after p3
- **WHEN** Band 0 holds `u` (no priority) stored before `low` (`p3`)
- **THEN** `low` precedes `u`

#### Scenario: Sprint changes sorted by execution order
- **WHEN** a sprint-plan stores `changes: [b, a, c]` with no priorities set and `b`'s epic declares a dep on `a`
- **THEN** `a` and `c` appear in Band 0 in stored relative order `[a, c]` and `b` appears in Band 1 after them

#### Scenario: Ungrouped changes follow stack order
- **WHEN** ungrouped backlog rows include `low` (`p3`), `high` (`p0`) and `blk` (`p0`, needs `low`) alongside archived `old`
- **THEN** `low` inherits effective priority `p0` from `blk`, `high` (own `p0`) precedes `low` (own `p3`) in Band 0, `blk` appears in Band 2, and `old` appears in Band 3 (when shown with `--archived`)

#### Scenario: An urgent cycle cannot promote its prerequisite
- **GIVEN** x and y depend on each other and x also needs root
- **WHEN** x has `p0`, root has `p3` and an independent ready row has `p1`
- **THEN** the independent row precedes root and only x and y receive cycle warnings

#### Scenario: Unprioritized ties retain deterministic order
- **WHEN** independent backlog rows without priority appear in a sprint stored as `[z, a]`
- **THEN** the sprint displays `[z, a]`
- **AND** the same rows display as `[a, z]` when ungrouped

#### Scenario: Cycle members keep stored order
- **WHEN** a sprint's changes `x` and `y` depend on each other with equal priority
- **THEN** `x` and `y` appear at the end of Band 2 in stored list order
- **AND** both are reported as members of a `dep-cycle`

#### Scenario: Blocked change
- **WHEN** change X's epic declares a dep on change D
- **AND** D's status is not `done` or `completed`, and D is not scheduled in the same or an earlier sprint than X
- **THEN** X is reported blocked by D, using D's slug in JSON and D's `id` in human blocker lists

#### Scenario: Empty mirror state
- **WHEN** an agent runs `spego board` in a workspace with active changes but no epic artifacts
- **THEN** the command succeeds with the adapter-only view
- **AND** each active change is flagged `ungroomed-change`

#### Scenario: Stable id across board membership changes
- **WHEN** a change's `id` is derived on one render
- **AND** another change is added, removed, or archived elsewhere on the board
- **THEN** the original change's `id` is unchanged on the next render

#### Scenario: Archived dependency resolves
- **WHEN** change X depends on change D
- **AND** D has been archived in OpenSpec (found under `openspec/changes/archive/`)
- **THEN** D resolves to status `completed` and is not reported as a `dangling-dep` or a blocker of X

### Requirement: Suggest the next change
The system SHALL scan active sprints in sprint order, or planned sprints in sprint order if none are active.
It SHALL return the first Band 0 row of the first candidate containing one.
This row SHALL lead its unfiltered sprint.
With no such row, JSON SHALL return `next: null` and human output SHALL suggest grooming.

#### Scenario: Skip ineligible sprints within the candidate set
- **WHEN** the first active sprint has only paused work and the second has ready work
- **THEN** the second sprint supplies the suggestion even with higher priorities elsewhere
- **AND** the same selection applies to two planned sprints when none are active

#### Scenario: No fallback outside active sprints
- **WHEN** active sprints have no ready rows but planned and ungrouped work is ready
- **THEN** `next` is null

#### Scenario: Filters preserve the full board decision
- **WHEN** `--gaps` removes the suggested row
- **THEN** the remaining rows retain their relative order and JSON retains the original suggestion

#### Scenario: Next in active sprint
- **WHEN** the active sprint holds `a` (`done`), `b` (`blocked`, `p0`), `c` (`backlog`, `p2`), and `d` (`backlog`, `p1`)
- **THEN** the active sprint orders `d` first
- **AND** the mirror suggests `d`

#### Scenario: Next respects execution order over stored order
- **WHEN** the active sprint stores `changes: [b, a, c]` where `b` (`p0`) depends on pending `a` (`p2`), and `c` (`p1`) has no dependencies
- **THEN** the mirror suggests `a`

#### Scenario: Nothing eligible
- **WHEN** every pending change is blocked
- **THEN** the mirror returns no suggestion
- **AND** the output hints to run the groom workflow

### Requirement: Render the task progress column
Sprint and ungrouped tables SHALL show `id`, `pri`, `change`, `status`, `tasks`, `plan`, optional `hours`, then `signals`.
Show hours only with workspace `flows`.
Tasks SHALL show checked/total for readable plans and `—` otherwise.
JSON SHALL retain `group` and existing field meanings.
It SHALL include both `taskCount` and `tasksDone` only for known counts from readable plans.

#### Scenario: Tasks column shows progress, JSON keeps the track
- **WHEN** a pending change's epic carries `track: api-contract` and its task plan holds two checked items out of ten
- **THEN** the human board's `tasks` column reads `2/10`
- **AND** no `group` column appears in the sprint table or in the `Ungrouped` list
- **AND** no wave code (`g001`) or letter label (`A`) appears in human output
- **AND** the `--json` payload reports `group: "api-contract"` for the same change, preserving its existing meaning
- **AND** the `--json` payload reports `taskCount: 10` and `tasksDone: 2`

#### Scenario: Known-empty and unavailable task plans
- **WHEN** one change's task plan exists but holds no items
- **AND** another change has no readable task plan
- **THEN** the `tasks` cells read `0/0` and `—`
- **AND** the unavailable count never reads as zero progress
- **AND** the known-empty change reports `taskCount: 0` and `tasksDone: 0`
- **AND** the unreadable change omits both count fields

#### Scenario: JSON task counts cover omission classes
- **WHEN** `spego board --json` runs for changes with partial, complete, known-empty, missing, unreadable, unknown, and archived-without-adapter-data plans
- **THEN** partial and complete changes report both counts, including `0` and `0` for known-empty
- **AND** missing, unreadable, unknown, and archived-without-data changes omit both counts
