## Context

See `proposal.md` (Why) for motivation.

Currently in spego:
- `epic` metadata (`src/artifacts/schemas.ts`) holds judged per-change fields (`deps`, `links`, `requires`, `status`, `gaps`, `track`, `tier`, `chunks`, `tasks`, `flow`, `actuals`, `tags`), while `sprint-plan` owns the ordered `changes[]` list.
- `deriveMirror` (`src/delivery/mirror.ts`) sorts each sprint via `topoSortSprint` (Kahn topological sort over intra-sprint `deps`, breaking ties by stored `changes[]` index) and sorts `ungrouped` alphabetically by slug.
- `blockersFor` excludes pending dependencies scheduled in the same or an earlier sprint from `change.blockers`, relying on sprint ordering to express intra-sprint sequencing.
- `chooseNext` scans active sprints (otherwise planned sprints) in derived order and returns the first change that is not satisfied, not unavailable (`blocked`/`paused`), and has empty `blockers`.
- Both the CLI board (`src/cli/commands/board.ts`) and the Tern plugin (`plugins/tern-spego/host.luau`) render changes in the exact order produced by `deriveMirror`. The Tern plugin strictly validates every consumed JSON field in `validateChange` and performs no ordering or delivery derivation of its own.

## Goals / Non-Goals

**Goals:**
- Represent per-change urgency as an optional fixed-scale `priority` on `epic.meta` without breaking existing unprioritized workspaces.
- Make the derived row order of every sprint and of `ungrouped` a directly actionable stack: locally ready changes first, then changes waiting on intra-scope dependencies, then blocked/paused/cycle changes, then satisfied changes.
- Prevent priority inversion where a `p0` change is starved because its intra-scope prerequisite carries a lower priority.
- Keep `board.next` aligned with row 1 of the selected unfiltered sprint.
- Surface `priority` cleanly in `--json`, the CLI default board, the Tern plugin table and details panel, and `spego-groom` workflow guidance.

**Non-Goals:**
- Priority overrides on `sprint-plan` (each change belongs to at most one non-closed sprint; one owner avoids drift).
- Cross-sprint priority leakage (a `p0` change in a later sprint does not re-rank an earlier sprint's changes; sprint order already puts the earlier sprint first).
- Changing `blockersFor` semantics (an unfinished intra-sprint dependency remains a sequencing constraint rather than an external blocker signal).
- Auto-assigning priority in `spego sync` (`sync` stays strictly mechanical).
- Adding a `pri` column to `--graph` or `--gaps` (those views stay focused on edges and drift).

## Decisions

### 1. Store `priority` on `epic.meta` using fixed enum `p0 | p1 | p2 | p3`
- **Choice:** Export `PRIORITIES = ['p0', 'p1', 'p2', 'p3'] as const` and `Priority` from `src/artifacts/types.ts`, paralleling `SIZE_TIERS`. Validate with `priority: z.enum(PRIORITIES).optional()` in `ARTIFACT_META_SCHEMAS.epic` and document it in `ARTIFACT_META_DOCS.epic`.
- **Rank mapping:** `p0 -> 0`, `p1 -> 1`, `p2 -> 2`, `p3 -> 3`, unset/invalid -> `Infinity`. Unset ranks last at each priority comparison. Inheritance can still lift an unprioritized prerequisite.
- **JSON contract:** Add optional `priority?: Priority` to `MirrorChange`; omit the key when unset (matching `planState`, `taskCount`, `tasksDone`).
- **Alternatives considered:**
  - *Map on `sprint-plan.meta`*: rejected because a change moving between backlog and sprints would lose or duplicate priority.
  - *`critical | high | medium | low`*: rejected because wider labels inflate narrow CLI and Tern tables (`pri` at 3 chars fits cleanly).
  - *Numeric `1..N` stack ranks*: rejected because inserting a change churns every other epic's revision; `sprint-plan.meta.changes[]` already provides exact tie-breaking order.

### 2. Four-band stack ordering for sprints and `ungrouped`
Replace `topoSortSprint` and `ungrouped`'s alphabetical sort with one shared pure ordering function `orderChangesForStack(slugs, ctx)` applied independently per scope (each sprint's member list, and the `ungrouped` set).

Each change in a scope is classified into one of four bands:
- **Band 0 (Ready now):** `!isSatisfied(status) && !isUnavailable(status) && blockers.length === 0` AND zero unfinished intra-scope dependencies (every intra-scope `dep` is `done` or `completed`).
- **Band 1 (Queued behind intra-scope dep):** `!isSatisfied(status) && !isUnavailable(status) && blockers.length === 0` AND at least one unfinished intra-scope dependency (and not in a cycle — cycle members already carry `'dep-cycle'` in `blockers` and land in Band 2).
- **Band 2 (Blocked / paused / cycle):** `!isSatisfied(status) && (isUnavailable(status) || blockers.length > 0)`.
- **Band 3 (Satisfied):** `isSatisfied(status)` (`done` or `completed`).

Band precedence wins over edges between bands. A queued child can precede a parent with a dangling dependency.
Only Band 0 qualifies for `next`. Readiness is local to the scope.
Earlier scheduled pending prerequisites can still require coordination. Conflict tracks still limit parallelism.
An unfinished ungrouped prerequisite already appears in blockers, placing its pending dependent in Band 2.

### 3. Scope-local effective priority and in-band sort key
Within each scope, compute `effPriority(slug)` before sorting:
- Start with `ownPriority(slug)` (numeric rank `0..3` or `Infinity`).
- Over intra-scope dependency edges `(u -> dep)` excluding edges touching `cycleMembers`, propagate `effPriority(dep) = min(effPriority(dep), effPriority(u))` from every **active** node `u` (`!isSatisfied(status) && !isUnavailable(status)`).
- Exclude `satisfied` (`done`/`completed`) and `unavailable` (`blocked`/`paused`) dependents from propagating urgency: no need to expedite a prerequisite for completed or paused work.
- Because edges touching `cycleMembers` are excluded, the remaining subgraph is a DAG; a single pass from dependents to prerequisites in topological order of the stated edges terminates deterministically.

**In-band ordering:**
- **Band 0 (Ready now):** no unfinished intra-scope deps exist between Band 0 members, so sort directly by:
  `(effPriority, isInProgress ? 0 : 1, ownPriority, tieBreak)`.
- **Band 1 (Queued) & Band 2 (Blocked/paused/cycle):** remove global cycle members and their incident edges before running Kahn on each band. Whenever multiple ready nodes have `inDegree === 0`, pick the minimum by `(effPriority, isInProgress ? 0 : 1, ownPriority, tieBreak)`. Unsatisfied global cycle members append at the end of Band 2 sorted by `(ownPriority, tieBreak)`.
- **Band 3 (Satisfied):** sort by `(ownPriority, tieBreak)` (priority inheritance is moot once satisfied).
- **`tieBreak`:** stored index in `sprint-plan.meta.changes[]` for sprints; alphabetical `slug` (`localeCompare`) for `ungrouped`.

**Rationale for `in-progress` as tie-breaker inside `effPriority`:**
- In `openspec-parse.ts`, `in-progress` is derived purely from `0 < tasksDone < taskCount` with no live session lock.
- Putting `effPriority` first prevents a stale partial `p2` change (`1/8`) from blocking a new `p0` change at row 1.
- Putting `isInProgress` second (before `ownPriority`) ensures that at equal effective priority — including a started `p2` prerequisite unblocking a `p0` vs a fresh `p0` — work already underway finishes before new WIP opens.

### 4. Align `chooseNext` with Band 0
Use the same Band 0 predicate for ordering and selection. Scan active sprints in order.
Only when none are active, scan planned sprints in order.
Skip candidates without Band 0. Never select closed or ungrouped work.
Compute `next` before display filters. Return null when no candidate qualifies.

### 5. CLI and Tern board presentation
- **CLI (`src/cli/commands/board.ts`):**
  - Default columns become `['id', 'pri', 'change', 'status', 'tasks', 'plan', 'signals']` (and `['id', 'pri', 'change', 'status', 'tasks', 'plan', 'hours', 'signals']` when priced).
  - Protect `change` by index `columns.indexOf('change')` (`2`) instead of hardcoded `1`.
  - Render `change.priority ?? '—'`. In colored mode, style `p0` (`['bold', 'red']`), `p1` (`'yellow'`), `p2` (plain), `p3` (`'dim'`); under `--plain` / `NO_COLOR` / non-TTY, emit plain text with no ANSI codes. Satisfied rows keep their `pri` value struck-through along with the rest of the row.
  - Because `renderPanelSection` currently applies row-level ANSI styles after layout padding, per-cell priority styling must either be applied after layout padding on non-satisfied/non-blocked rows (avoiding ANSI escape bytes during `columnWidths`/`padRight`) or omitted inside already-dimmed/struck rows so right-rail alignment stays exact.
- **Tern plugin (`plugins/tern-spego/host.luau`):**
  - `validateChange`: accept `ch.priority == nil` or one of `"p0"`, `"p1"`, `"p2"`, `"p3"`; reject any other type or string with `path .. ".priority must be p0, p1, p2, or p3"`.
  - `boardTable`: insert `{ id = "pri", head = "pri", align = "center" }` right after `id`, using `priSpan(ch)` (`p0` -> `"strong error"`, `p1` -> `"strong"`, `p2` -> `nil`, `p3`/nil -> `"muted"`).
  - `renderDetails`: add `detailRow("priority", ch.priority, "d-priority")` when present (or `"—"`).

### 6. Groom workflow and generated skills
- Update `GROOM` in `src/workflows/registry.ts`:
  - `analyze` phase: judge `priority` (`p0`, `p1`, `p2`, `p3`) on each epic alongside `deps`, `requires`, `links`, `gaps`, `track`, and `tier`.
  - `plan` phase: when proposing, creating, or updating a `sprint-plan`, confirm/adjust `priority` on the sprint's epics (persisting epic updates before the confirmed sprint plan) and place prerequisites first. Among available choices prefer higher own priority, then prior list order.
- Metadata updates replace the entire object. Preserve unrelated fields, including actuals.
  On revision conflict, stop before writing the plan. Re-read and reconcile without overwriting concurrent changes.
- Regenerate `skills/` via `scripts/generate-skills.ts` so `spego-groom`, `spego-create`, and `spego-update` stay byte-identical to generator output (`test/generator.source.test.ts`).

## Risks / Trade-offs

- **[ANSI cell coloring breaks right-rail alignment in `renderPanel`]** → `renderTable` and `padRight` measure raw `.length`. Apply priority cell color only *after* table layout/padding (same two-phase pattern used for `styleChangeRows` and `PORTABLE_COMPLETED_TOKEN`), or apply only when row is neither satisfied nor dimmed, and verify panel border width equality in unit tests.
- **[Existing board/mirror tests assert legacy row order or column list]** → Intentionally breaking contract change (`proposal.md`). Audit and update existing assertions in `test/delivery-mirror.test.ts`, `test/cli.board.test.ts`, and `test/tern-spego/` alongside new priority/band tests.
- **[Backward compatibility between Tern plugin and older `spego` binaries]** → `priority` is optional in both JSON output and Tern `validateChange`, so an older `spego` omitting `priority` renders `—` without error, while a newer `spego` emitting `priority` validates cleanly.
- **[Cross-sprint dep to an earlier pending sprint]** → If Sprint 2 is `active` while Sprint 1 is still `planned` with an unfinished dep `A`, `blockersFor` currently treats `A` as non-blocking (`depSchedule <= currentSchedule`). Out of scope for this change; documented so future work does not confuse intra-sprint and cross-sprint behavior.
