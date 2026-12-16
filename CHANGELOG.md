# Changelog

## [Unreleased]

## [0.37.0] - 2026-12-16

### Added
- Epic `priority` (`p0` to `p3`) ranks the board: each sprint and the ungrouped list stack ready rows first, then rows waiting on a same-scope dependency, then blocked or paused rows, then finished rows, by effective priority. The CLI and Tern boards show a `pri` column. Groom judges the level.

### Changed
- **Breaking:** Board row order and column positions have changed. Read JSON fields by name instead of relying on row order or parsing table columns.
- The board suggests ready work only. `next` is `null` when no eligible sprint has a ready change.

### Fixed
- Concurrent artifact writes and index rebuilds now reject competing writers before they can overwrite a revision.
- Index rebuild reports every file sharing a duplicate artifact ID and leaves those files untouched.
- Closed sprint history can share a change with an active sprint. Reopening still checks membership, and closed history does not affect dependency scheduling.
- Sync keeps active changes open when an older archive shares their slug.
- The board identifies every member of a dependency cycle. Finished dependencies stop downstream blockers.
- Retired epics no longer contribute planning gaps or missing requirements. `board --graph` resolves hidden archives and ignores retired epic dependencies. `board --gaps` shows full repair notes and missing sprint requirements.
- Tern keeps selected details when hiding archived rows, closes them from the close button, and distinguishes archive-only workspaces from empty boards.
- CLI validation reports errors once and rejects blank hours and invalid `--demo` values. `commands` and `workflows` accept `--cwd`. Running `spego --json` with no command prints help and exits successfully.

## [0.36.0] - 2026-11-18

### Changed
- The Tern board refresh button and `r` run `spego sync` before reading the fresh board.

## [0.35.0] - 2026-10-24

### Changed
- The board's `plan` column drops the empty-plan state: a change reports `planned` only when its task plan holds at least one item, and an empty, missing, or unreadable plan reads `—` everywhere, including `--json`. The planned glyph is now `✓`.

## [0.34.0] - 2026-10-24

### Fixed
- The board excludes blocked and paused changes from its next suggestion and keeps their unfinished dependents blocked regardless of sprint scheduling.

### Changed
- The board carries a single paused status: a `blocked` change renders `Ⅱ paused`, so the status column and the legend show one glyph for both hand-set states. The `■` blocked glyph and its legend entry are gone.
- The status and plan columns center their glyphs inside the column instead of starting them at the left edge.

## [0.33.0] - 2026-10-24

### Changed
- The board's status and plan columns carry monochrome glyphs only: archived is `▣`, blocked `■`, paused `Ⅱ`, planned `✓`. Status and plan icons and their legend entries take the normal foreground instead of an error, success, accent, or muted tone.
- The Signals column sits third, after `id` and `change`, so a variable-width cell no longer trails the compact status, task, plan, and hour columns.

## [0.32.0] - 2026-10-19

### Added
- The board's change details are reachable from the keyboard: `d` opens details for the selected visible change, or the first visible one when nothing is selected; `n` and `p` move between visible changes without wrapping; Escape closes details. The Details control stays context-menu-only and now names the key in its accessible label, `Change details (d, or right-click)`.
- `npm run test:tern` runs the plugin source verbatim against a mock Tern boundary in `lifecycle`, `validation`, and `interaction` scenario groups, each in its own process, so callback ordering, payload rejection, and key handling are covered without a native window.

### Fixed
- The block no longer renders its own `📋 Delivery board` heading under the native block title.
- The controls row is scoped with `spego.toolbar` and given a 4px inset with 6px gaps, so the focus and hover outline of the first button is no longer clipped at the left edge of the pane.
- Refresh and the loading indicator render before the first board result instead of only after a board is accepted, and a board-less load failure now also advises closing the block and reopening it from the spego project root.
- A refresh no longer clears the accepted change rows, their details, or their task summaries while the request is in flight. A board request that times out, exits nonzero, prints malformed output, or fails to start keeps the previous board and marks it stale.
- A board callback that no longer matches its pane registration, state identity, generation, root, or liveness returns without mutating anything, instead of deleting a replacement block's registration.
- Every consumed board and task field is validated before it is accepted. A malformed payload reports a field-specific diagnostic instead of raising, and the previously accepted snapshot survives. `taskCount` and `tasksDone` must both be absent or both be nonnegative integers with `tasksDone` at most `taskCount`; a missing count never reads as zero.
- A saved preference record that is not a table, carries an unknown version, has non-boolean toggles, a relative root, a half-present selection pair, or an open details panel with no selection is discarded whole. Every preference resets to its default and the root falls back to the current working directory, instead of reading string methods off a non-string root during initialization.
- A change's gap entries render as `flag: note` instead of a table identity, so real producer gaps read as their flag and note.
- The hidden-finished-sprint hint names the plugin's `c` key instead of the CLI's `--closed`.

### Changed
- A change's details are keyed by section and change id rather than by id alone, so a duplicate id in a hidden finished sprint no longer wins over the visible active section. Details-menu actions and `select` events are resolved against the current visible occurrences, which makes a stale action a no-op instead of opening the wrong change.

## [0.31.0] - 2026-10-18

### Added
- The board's four controls are compact native icon buttons with accessible names and tooltips: refresh, archived changes, finished sprints, and change details. The two toggles carry their state through `aria-pressed` and an inset underline rather than color alone, and every control is a full 28px target with a visible hover and focus outline. Change details keeps its existing context-menu gesture.

### Fixed
- A board load that completed while the details panel was open called `startTasks` before its declaration, so the name resolved to a nil global and the load raised `attempt to call a nil value`. Refreshing, toggling archived changes, or reopening a block with details restored now reloads the panel's task list.

## [0.30.0] - 2026-10-18

### Added
- `spego board --fresh` reads artifact metadata from the canonical files instead of the index for that one run, so a hand edit to an epic, sprint plan, `deletedAt`, or `links` shows up without an index rebuild. It rebuilds nothing, never falls back to indexed data on a malformed file, rejects `--fresh --sync` with `VALIDATION_FAILED`, and leaves the `--json` shape unchanged.
- A read-only Stencil Tern plugin at `plugins/tern-spego/`, shipped inside the npm package. It renders the delivery board and per-change details as a native block, loading `spego --json board --fresh` on open and on manual refresh only.

### Changed
- `spego board --json` reports `taskCount` and `tasksDone` per change when both counts are known and the task plan is readable, including `0`/`0` for a known-empty plan. Both fields are omitted when the plan is missing, unreadable, unknown, or archived without task data — absence never reads as zero.

## [0.29.0] - 2026-10-15

### Fixed
- Artifact bodies round-trip exactly: parsing a rendered artifact strips the blank separator after the frontmatter fence and the trailing newline, so `parse(render(meta, body)).body` equals the body that was written instead of carrying an extra trailing newline.

### Added
- Skills generate to the universal `.agents/skills/spego-<name>/SKILL.md` layout instead of `.claude/skills`, so any tool following the Agent Skills standard reads them. Two install paths deliver the same skills from the same source: `spego skills` renders them into a project, and `npx skills add victorzhuk/spego` installs the identical tree committed to the repository's `skills/` directory through the skills CLI. A `npm run skills` script regenerates that tree, and a test fails when it drifts from generator output.

### Changed
- The `agents` target replaces `claude` in `.spego/config.yaml` and `spego init --agents`; `claude` still works as a legacy alias and prints a note in human output. Regenerating removes spego-generated files from the old layout — `.claude/skills/spego-*/SKILL.md` and the `.claude/commands/spego/` slash-command wrappers, now retired — plus stale skills in `.agents/skills` the registry no longer names. Files without the `spego_generated: true` marker are never touched. The skills command reads "Regenerate agent skill files".
- The npm package ships the canonical `skills/` tree alongside `dist` and the docs.

## [0.28.0] - 2026-10-10

### Added
- `spego board` carries a `plan` column naming each change's task-plan state: `planned` (the plan holds items), `planning` (a `tasks.md` exists but none yet), `—` (no readable plan). Colored output renders `●` planned and `◐` planning — filling up from `—` — with the symbols named in the status legend; `--nerd-font` swaps in Nerd Font glyphs for the same meaning; `--plain` prints the words. A `done` or `completed` row always reads `—` — its plan is moot.

### Changed
- `spego board --json` reports the same state per change as `planState` (`planned`, `planning`, `none`), omitted when the adapter cannot tell, so an unknown count never reads as `none`.

## [0.27.1] - 2026-10-07

### Changed
- The `📋 Delivery board` heading sits one blank line above and below instead of two, so the title stays close to the status legend and tables.

## [0.27.0] - 2026-10-07

### Fixed
- Sprint metadata schemas now preserve fields they previously dropped: `design` keeps `approvedBy` and `batch`, and `architecture`, `decision`, and `qa` keep `scopeDigest`, instead of stripping them from an artifact's frontmatter.

### Added
- `spego board` prints a centered, underlined `📋 Delivery board` heading with two blank lines above and below, followed by a legend naming the status behind every symbol it uses.
- `--nerd-font` on `spego board` opts in to Nerd Font icons for every status. Nothing detects an installed font, so the portable symbols stay the default; `--plain` wins over it and prints the text statuses.

### Changed
- The board's `group` column is replaced by `tasks` in both the sprint tables and the `Ungrouped` list: `done/total`, `0/0` for a change with a known-empty plan, `—` when the plan is missing or unreadable. Conflict tracks keep their meaning and stay in `--json` as `group`; the JSON schema is unchanged.
- Statuses render as portable symbols on the board: `○` backlog, `▶` in-progress, `✓` done, the text-style trash can archived, `×` blocked, `■` paused, `?` unknown. `--graph`, `--gaps`, and every other command are unchanged.

## [0.26.3] - 2026-09-27

### Fixed
- `spego index rebuild` reports a file whose frontmatter `type` differs from its type directory as invalid, instead of indexing a row at a path that does not exist — listed but unreadable.
- `spego read --revision` and `spego view --revision` without `--id` now fail with `VALIDATION_FAILED` instead of ignoring the revision and returning the current version.
- An epic slug is never uniquified any more. The slug is the OpenSpec change name, so a second epic for a taken slug used to land as `foo-2`, detached from its change, and `spego sync` recreated that orphan on every run. `spego create` for an epic whose slug is already held — by an active or retired epic, or by a stray file — now fails with `VALIDATION_FAILED`, and `spego sync` leaves a change whose slug a retired epic holds in `remaining` (reason `retired-epic`) instead of planning `create-epic`.

## [0.26.2] - 2026-09-24

### Fixed
- Generated Claude skill and command files now emit valid YAML frontmatter. A description containing `: ` (as `spego-sync`'s does) or a quote used to break the parse, and Claude Code then loaded the skill with every frontmatter field dropped — name from the directory, description from the first body line. Frontmatter is now serialized through the YAML library, which quotes only the values that need it.

## [0.26.1] - 2026-09-10

### Fixed
- `stale-profile` now fires where it can be acted on. Bias is measured against the pair's declared config seed at every rung, instead of against the price the pair was already carrying — which, for a pair with enough runs to price from observation, was the median of those same runs, so the ratio was parity by construction and a well-evidenced drifted seed could never warn. The warning in turn waits for the same three-run threshold the ladder uses: a pair with one or two runs reports its bias and takes the clamped correction, but no longer demands a re-groom it has no evidence for. No estimate changes — the correction still applies only below the threshold, where the reference was already the seed.

## [0.26.0] - 2026-09-10

### Added
- The board prices a change from its approved plan's chunk count when the epic carries one (`meta.chunks`), a rung above `observed` and ahead of the Size Tier: the price is that count times the median hours per chunk across the flow's recorded runs, and the board row is marked `†`. It takes no bias correction — the median is already the evidence — and falls back to the tier ladder below the existing three-run threshold. Measured over 69 recorded runs on one board, the tier correlated 0.32 with the hours a change actually took against 0.68 for the open task count behind it, and the tier's whole price range (1.15–4.47 h) sat below half the observed range (0.56–16.6 h). `meta.chunks` and `meta.tasks` join the epic schema.

## [0.25.0] - 2026-09-05

### Changed
- The groom `plan` phase schedules one sprint by default — the first releasable, testable unit — and leaves every other pending change in the backlog as an epic without a `sprint-plan`. The next sprint is formed at the groom after that sprint closes; more than one sprint in the same session only on the user's explicit request.

## [0.24.0] - 2026-09-04

### Added
- `sprint-plan` artifacts accept `requires` and `links`, naming supporting artifacts the sprint as a whole needs. The board resolves them by the same rule it uses for an epic and reports the unresolved remainder as the sprint's `missing`, both in `--json` and as a `N mis` suffix on the sprint panel title.

### Changed
- `spego update` no longer refuses an epic whose OpenSpec change has been archived. An update cannot change the slug, so the change link is validated on `create` and `sync` only; correcting an actual, a tier, or a note on a retired epic now works instead of failing with `VALIDATION_FAILED`.

## [0.23.2] - 2026-09-03

### Fixed
- `spego record` now works against a retired (archived) change's epic instead of failing with `CHANGE_NOT_FOUND`: a run measured before archival can land after `spego sync` retires the change. The delivery mirror keeps retired epics feeding actuals and cross-project pricing while still excluding them from planning rows.

## [0.23.1] - 2026-09-03

### Fixed
- The CLI exits 0 quietly when its reader closes stdout early (`spego board --json | head`) instead of crashing with an unhandled `EPIPE` stack trace.

## [0.23.0] - 2026-08-23

### Added
- `no-task-plan` drift warning for an active change with no task items, carrying `reason: missing` (no `tasks.md`) or `reason: empty` (a `tasks.md` holding none). Both cases render as `backlog`, so the warning is what separates a change nobody has planned from one planned but unstarted. It counts toward `spego status` drift and is judgment-only — `spego sync` never repairs it.

### Fixed
- A change whose tasks are all unchecked now resolves to `backlog` instead of `in-progress`; `in-progress` means at least one task is checked.
- Task parsing now accepts `*` and `+` checkbox bullets and indented items, which were silently skipped and so undercounted a change's progress.

## [0.22.1] - 2026-08-21

### Changed
- Documentation split: the README is now an overview — install, command summary, architecture, artifact types, config, the workflow-skill loop, and a documentation index — while the runbook-length material moved to `docs/`: `cli.md` (command reference, output modes, JSON contract), `delivery-board.md` (statuses, conflict tracks, drift warnings, rendering), `estimation.md` (Size Tiers, flow profiles, the pricing ladder, bias, the cross-project store, seeding), `openspec-adapter.md` (the read-only delivery view), `workflows.md` (every workflow skill, groom phases, combined OpenSpec lanes), and `agent-targets.md` (generated Claude and OpenCode files). The published package now ships `docs/*.md` alongside the README, so those links resolve from `node_modules` as well as GitHub.

## [0.22.0] - 2026-08-11

### Added
- Project-local OpenSpec schema `spec-driven-custom` (forked from `spec-driven` via the experimental `openspec schema fork`, selected in `openspec/config.yaml`) gains an `estimating` artifact required after `proposal` and before `tasks`: the author judges the change's Size Tier (`xs`/`s`/`m`/`l`/`xl`) while scope is fresh and persists it through `spego sync` plus `spego update` onto the change's epic, leaving a generated `estimating.md` as the human-readable trace. The step writes through spego, not into OpenSpec files — the fork carries the prompt, the epic carries the state — so changes arrive priced instead of waiting for the next groom run. Changes authored without the fork are unaffected: grooming judges their tier as before, and if the experimental schema surface changes, recorded tiers stay on their epics.
- Change pricing from a declared flow profile: workspace config gains an optional `flows` block (`default` Flow, per-Flow `profiles` mapping the fixed `xs`/`s`/`m`/`l`/`xl` Size Tier scale to Flow Hours, and one shared `human` table); epic metadata gains optional `tier` (Size Tier) and `flow` (profile override) fields. The delivery mirror derives a Flow Estimate, a Human Estimate, and the source rung (`config-seed`) per priced change — on render, never stored — plus each sprint's total Flow Estimate over pending changes (`flowTotal`, `unpricedPending`). A change with no `tier` or an unknown `flow` renders `?` and is excluded from its sprint's total, which then carries a `+?` suffix.
- `spego board`'s change table gains an `hours` column (between `group` and `signals`) and each sprint panel title reports its remaining total in a priced workspace; a workspace with no `flows` block omits the column, the totals, and every pricing field in `--json`.
- The groom workflow's analyze phase now judges and persists each epic's `tier` alongside deps, requires, links, gaps, and track — sizing the change itself, not the flow machinery that will build it.
- Estimate bias: the mirror derives a per-Flow-and-Tier bias (median ratio of recorded runs over the prices they carried, recomputed on render, never stored) and corrects seeded prices by it, clamped to [0.5, 2]; observed prices are never corrected by their own residual. `--json` carries the unclamped `bias` per priced change. A pair whose bias leaves the band around parity raises a new `stale-profile` warning naming the Flow, tier, and direction — one entry per pair in `--json`, aggregated into one human Warnings row.
- Flow profiles now resolve down a ladder, independently per Flow and Size Tier pair: once three or more runs are recorded for a pair, the price is the median of those runs; below the threshold it falls back to the config seed. Runs are attributed strictly per Flow. Every priced change's `rung` now reports `observed` or `config-seed` — in `--json` verbatim, and in the human board as a `*` on the hours cell plus a dim legend line. The sample threshold is fixed in code, like the Size Tier scale.
- Cross-project pricing rung, opt-in per workspace: `spego record` now also appends every tiered run to a cross-project store — an append-only `runs.jsonl` under the platform configuration directory, one `{flow, tier, hours}` line per run with no repo attribution — whose root resolves from `SPEGO_STORE_ROOT` before falling back to the configuration directory. The `flows` block gains `crossProject` (default `false`); when enabled, the ladder resolves per Flow and Size Tier pair from this workspace's recorded runs, then the store's median at the same three-run threshold, then the config seed, reporting the middle rung as `cross-project` in `--json`. With the flag off nothing resolves the store and boards stay reproducible from the repo alone; the test suite overrides the root for every spawned CLI run. Recording writes the epic first and the store second — a store write failure surfaces as `WRITE_FAILED` with the epic entry intact — and writes the store whether or not the workspace opts in.
- `spego record <change> --flow <name> --hours <n>`: records one measured run against a change's epic, appending to a new optional `actuals` meta list (`{flow, hours}` entries, validated like every other epic field) rather than overwriting. The sole-writer rule gains its first carve-out: actuals are Flow-supplied measurements written only by `spego record` — groom never touches them. The command persists through the artifact write path with optimistic concurrency (`--expected-revision`, plus the engine's write-time check), writes nothing under `openspec/`, mutates no other artifact, and fails with named errors for an unknown change, a missing epic, or negative/non-finite hours. `--json` board output now carries each change's `actuals` and `actualsTotal` alongside its estimates, so what a change cost can be compared against what it was priced at.

## [0.21.1] - 2026-08-06

### Fixed
- `spego board`'s bordered panels no longer break geometry in three cases: a struck-through/dimmed row's right rail could fall short of the panel border because ANSI escape bytes inflated its measured length; a sprint title longer than its table widened that one panel past its siblings instead of keeping every panel on the board the same width (a too-long title now truncates with `…` instead); and a long `Warnings` message no longer stretches the change table's `signals` column into a mostly-empty divider — narrower tables now get plain blank padding instead of a stretched last column.

## [0.21.0] - 2026-08-05

### Added
- `spego board --sync`: applies the mechanical reconciliation plan (create missing epics, close finished sprints, retire archived-change epics) before rendering. The default `board` path stays strictly write-free.
- `retire-epic` reconciliation action: `spego sync` (and `board --sync`) now soft-deletes the epic of any change archived in OpenSpec, clearing its `orphan-epic` warning. The `--json` payload gains a `retire-epic` entry in `applied`; the groom workflow's confirmation-gated orphan-epic disposition now covers only epics resolving to no OpenSpec change at all.

- Epic metadata gains an optional `track` field — a conflict lane (e.g. `api-contract`, `storage`) judged by the groom workflow from file/subsystem overlap; the delivery mirror's `group` takes its value.

### Changed
- **Breaking:** `spego board`'s human change table is rebuilt around five columns — `id`, `change`, `status`, `group`, `signals` — replacing `blockers`/`gaps`/`missing`/`title`. The `change` column is protected and never truncates (other columns shrink first); `signals` summarizes drift as nonzero counts (`N blk · N gap · N mis`, else `—`). Sprint panel titles render as `<title> · <status> · <slug>`; the footer adds a dim `spego board --gaps` hint when any rendered change carries a signal and a dim `N mechanical fixes — run spego sync` line when the plan is non-empty. `--json` is unchanged: each change still carries full `blockers`, `gaps`, and `missing` arrays.

- **Breaking:** the `--json` `group` field now carries the change's conflict track — the epic's `track` meta value (or `?` for a pending change with no track, `—` for `done`/`completed`) — instead of the `gNNN` parallel-dependency wave code. Human output renders the same value (the track name); the separate `gNNN`→letter mapping is removed. Same group now means the changes conflict and run sequentially; different groups are parallel-safe (the inverse of the old wave meaning).
- **Breaking:** `sprints[].changes` in `--json` output (and the human board, and the `next` suggestion) are now ordered by execution order — a stable topological sort over each sprint's own dependency edges — instead of the `sprint-plan`'s stored list order. `ungrouped` stays slug-sorted.

### Removed
- **Breaking:** the `archived-in-sprint` drift warning is removed entirely. An archived change scheduled into a live sprint is normal progress — already visible as a struck-through row — not drift; end-of-sprint cleanup is owned by `closable-sprint`. Agent-facing `--json` change: the `warnings` array no longer contains `archived-in-sprint` objects.

## [0.20.0] - 2026-07-31

### Added
- `spego sync` command: derives a reconciliation plan from the delivery mirror and applies the mechanical subset — `create-epic` for every ungroomed active change, `close-sprint` for every finished non-closed sprint — leaving judgment-only warnings (`orphan-epic`, `dangling-dep`, `dep-cycle`, `out-of-order-dep`) as `remaining`. Supports `--dry-run` (plan only, no writes) and the global `--json` flag (`{ actions, applied, remaining }`). Stale-revision conflicts during close-sprint are rejected, not silently skipped.

### Changed
- `archived-in-sprint` no longer fires for sprints whose `status` is `closed` (still fires for `planned`/`active`). Agent-facing `--json` change: a closed sprint holding an archived change no longer reports the warning.
- `spego board`'s human panels now close on the right (`│` rail with `╮`/`╯` corners) instead of being left-railed only, and the panel title is bold without the underline. The `group` parallel-wave code renders as a letter in human output (`g001`→`A` … `g026`→`Z`, `g027`→`AA`), and the `Warnings` table aggregates per-fact drift warnings into one row per repair — grouped per code (`archived-in-sprint` by sprint, `orphan-epic` by reason, `dangling-dep`/`out-of-order-dep` by the dependent change, the rest by code) — with its `message` column wrapping onto continuation rows instead of truncating. `--json` is unchanged: the raw `gNNN` group code and one warning per fact stay as before, so agents parsing the payload see no contract change.

## [0.19.1] - 2026-07-30

### Fixed
- `spego board`'s `Warnings` panel no longer hard-truncates `message` text at 80 characters regardless of how wide the shared panel actually is — messages now size to their own length (up to the terminal-width budget), same as every other column. Whichever table (a change table's `title` column or the `Warnings` table's `message` column) comes out narrower than the shared panel now grows to fill it, instead of leaving a blank band of dead space inside the panel.

## [0.19.0] - 2026-07-30

### Added
- `spego board --closed`: shows sprints whose changes are all `done`/`completed` (the same condition behind the `closable-sprint` warning), rendered dim with an unbolded title. Without the flag such sprints are hidden and replaced by a trailing `N closed sprints hidden (--closed to show).` note. Purely a display filter — `--json` still lists every sprint, and hiding never writes `status: closed` to the sprint-plan artifact.

### Changed
- `spego board`'s human output now shares one column grid across every sprint panel and `Ungrouped`, so `status`/`group`/`blockers`/`gaps`/`missing`/`title` start at the same offset everywhere instead of each panel sizing its columns independently; columns shrink together, widest first, to fit the terminal width. Archived/blocked rows are now padded to the full panel width before the dim/strikethrough styling is applied, so the styling reaches the right edge instead of stopping wherever the row's own text ended.

## [0.18.0] - 2026-07-30

### Changed
- `spego board`'s human output now groups each sprint (plus `Ungrouped` and `Warnings`) into a left-railed panel with a bolded, underlined title, so sections read as bounded groups instead of one flat wall of tables. Rows for satisfied changes (`done`, `completed`) are struck through; rows that are merely blocked are dimmed. The rail is structural and renders even under `--plain`; only the color/text decorations are gated by `--plain`, `NO_COLOR`, and non-TTY detection, same as before. `spego board`, `spego epics`, and `spego view`'s epic rows now print `completed` as `archived` in human output — `--json` output is unchanged, so agents are unaffected.

## [0.17.0] - 2026-07-28

### Changed
- `spego view` without `--json` now defaults to a scannable overview — a totals box plus one aligned table per artifact type, carrying a `status` column (`epic` rows resolve status through the delivery mirror, falling back to the artifact's own `meta.status`) and a body `lines` count. The previous full-markdown-bundle rendering moves behind a new `--detail` flag; `--id` implies `--detail`. `--json` output is unchanged, so agents are unaffected.

### Added
- Generated `spego-create`/`spego-update` skill docs now include a "Metadata Shape by Type" section listing every built-in artifact type's actual `--meta` fields (e.g. `epic: deps[], links[], requires[]...`, `sprint-plan: ...changes[]...`), sourced directly from the real validation schemas. Previously an agent had to grep spego's own source to learn field names like `sprint-plan.meta.changes`. Generated `spego-read`/`spego-list`/`spego-delete` docs now list the valid `--type` values for the same reason.

### Fixed
- `spego board`'s command metadata (`spego commands --json`, generated `spego-board` skill/command files) was missing the real `--plain` and `--archived` flags — only `--graph`/`--gaps` were documented, so an agent reading spego's own metadata had no way to discover either flag existed.
- Added a test asserting every command's declared metadata (flags and positional args) matches its actual CLI implementation, to catch this class of drift going forward.

## [0.16.1] - 2026-07-28

### Fixed
- OpenSpec change discovery no longer requires a `.openspec.yaml` marker file in every change directory — a `proposal.md` alone is now sufficient. Changes created by openspec workflows that never write the marker were previously invisible to `spego board`/`spego epics`/`spego groom`, with no warning surfaced (the mirror just reported an empty, clean board).

## [0.16.0] - 2026-07-23

### Added
- `out-of-order-dep` drift warning: `spego board` now flags a scheduled change blocked by a dependency scheduled into a later sprint.

### Changed
- **Breaking:** `DeliveryStatus` is rebuilt around an agile-style vocabulary: `active` is renamed `in-progress`, `planning-incomplete` is renamed `backlog`, and `completed` now means archived specifically — a change with every task checked but not yet archived resolves to the new `done` status instead. `done` and `completed` both count as satisfied for dependency-resolution purposes. Two new manual-only statuses, `blocked` and `paused`, can be set via `status` on an `epic` artifact's own metadata (archived always wins over any manual override).

### Fixed
- `spego board`'s default `Ungrouped` list no longer shows every archived OpenSpec change (a side effect of teaching the discoverer to recurse into `openspec/changes/archive/`); archived changes still resolve dependencies and blockers correctly, they just no longer clutter the default view. `--archived` opts back in to the old behavior.

## [0.15.0] - 2026-07-23

### Fixed
- `spego board` now discovers changes archived under `openspec/changes/archive/<date>-<slug>/` (previously only flat `openspec/changes/` entries were scanned), removing spurious `dangling-dep` warnings for dependencies that had actually resolved via archive.

### Added
- Every change on the delivery board now carries a stable `id` (`c` + a hex slice of the slug's sha1 hash, e.g. `c4f2a`) and a `group` marking its parallel-dependency wave (`g001`, `g002`, …; `!` for an unresolved blocker; `—` for completed). The id is derived from the slug alone, so adding, removing, or archiving other changes never changes an existing change's id; blockers are reported by id instead of raw slug.
- `spego board` gained an `id` column (also on `--graph` and `--gaps`) and a `group` column on the default table; blocked rows are dimmed in human output, disable with `--plain` or `NO_COLOR`.

## [0.14.1] - 2026-07-23

### Changed
- Uniform human output: every command renders an emoji section header, one blank line, then content; empty states ("No epics.", "No artifacts.", …) keep their section header.
- Delivery board header emoji is now `📋` (the mirror emoji `🪞` renders poorly in common terminal fonts).

## [0.14.0] - 2026-07-22

### Added
- `spego sprints` lists sprint plans in board order (start date, undated last).
- `spego status` reports advisory delivery drift (ungroomed changes, orphan epics, closable sprints) with a pointer to the groom workflow.

### Changed
- **Breaking:** renamed `spego mirror` to `spego board` (`/spego:board`); the delivery board name matches what the command renders. The Mirror stays the internal derivation concept.
- **Breaking:** `spego epics` and `spego tasks` take positional arguments: `spego epics [name]`, `spego tasks <change> [task]`. The `--change` and `--task` flags are gone; mutation verbs in the name position still fail with `DELIVERY_READ_ONLY`.

### Removed
- **Breaking:** removed the deprecated `spego view --format` flag; use the global `--json` flag.

## [0.13.1] - 2026-07-21

### Changed
- `spego mirror` / `spego epics` resolve epic status from `tasks.md` on disk instead of spawning `openspec status` per change (~114x faster on multi-change workspaces) and discover changes once per render with parallelized filesystem reads.

### Removed
- Removed the per-change `openspec status` subprocess call and the "OpenSpec CLI status unavailable" fallback warning; mirror and epics no longer require the `openspec` binary on PATH.

## [0.13.0] - 2026-07-21

### Added
- `epic` artifact type for mirroring OpenSpec changes with deps, links, requires, and gaps metadata.
- `sprint-plan` metadata can list ordered OpenSpec changes, enforced to one non-closed sprint at a time.
- `spego mirror` command deriving the delivery mirror (sprint board, blockers, gaps, drift warnings, next-change suggestion) from OpenSpec changes and `epic`/`sprint-plan` artifacts, with `--graph`, `--gaps`, and deterministic `--json` output.
- `spego-groom` workflow skill for syncing delivery-mirror epics with active OpenSpec changes, analyzing deps/requires/gaps, and maintaining sprint plans.

## [0.12.0] - 2026-07-12

### Security
- Reject symlinked workspace paths and artifact files so Spego cannot read or write outside `.spego`.

### Changed
- Renamed `src/commands/` to `src/command-meta/` for clarity — only the metadata registry lives there, not command implementations.
- Lint script now enforces zero warnings (`eslint src test --max-warnings 0`).

### Removed
- Removed `main` and `types` entry points and deleted `src/index.ts` — spego is CLI-only, not a library package.
- Removed legacy `orchestration` config block acceptance from `readConfig()`; workspaces with stale `orchestration:` in `.spego/config.yaml` now get a `VALIDATION_FAILED` error telling them to delete the property.

## [0.11.0] - 2026-05-31

### Changed
- OpenCode is now a first-class generated target. Workspaces can list `opencode` in `.spego/config.yaml` to emit `/spego-apply`, `/spego-verify`, and `/spego-explore` command files under `.opencode/commands/`.
- Spego no longer exposes daemon-backed `spego orchestrate`; apply/verify/explore workflows now run inside the active OpenCode instance.
- `/spego-apply` now defines explicit current-session phases (select, load context, plan tasks, execute work, verify results, update task checkboxes, summarize status) and allows OpenCode-native subagents only inside the active instance.
- `/spego-verify` and `/spego-explore` now state they run entirely inside the active OpenCode instance.
- Build now cleans `dist/` before TypeScript compilation to prevent stale daemon-backed files from being packaged.
- Generated OpenCode commands now clean up stale `opsx-*` commands and `openspec-*` skills when they carry the `spego_generated: true` marker.

### Removed
- Removed Spego-owned OpenCode REST orchestration code and stopped writing new `orchestration` server/model config blocks.
- Removed `ultracode/` sample directory (daemon-backed multi-agent orchestrator that no longer aligns with Spego's local CLI architecture).

## [0.10.1] - 2026-05-30

### Fixed
- `npm run build` now sets executable mode (`chmod 0o755`) on `dist/cli.js` after TypeScript compilation, fixing `EACCES` failures when CI executes the installed `spego` bin symlink on clean checkouts.

## [0.10.0] - 2026-05-30

### Added
- **Multi-agent orchestration** (`spego orchestrate --change <name>`): a manager → swarm → verifier pipeline that executes a planned OpenSpec change through the OpenCode REST API, ported to TypeScript under `src/orchestration/`. Supports `sequential`/`parallel`/`adaptive` scheduling, an in-process per-task file gate, a test-backed verdict, and run-artifact persistence under a configurable work dir.
- `orchestration` block in `.spego/config.yaml` (server URL, model tiers, max parallelism, work dir) with `SPEGO_ORCHESTRATION_*` and `OPENCODE_*` environment overrides. Model identifiers are fully configurable with no fictional defaults.
- `spego init` / `spego skills` now emit the OpenCode agent prompts (`ultramanager`, `ultraworker`, `ultraverifier`) and the `orchestrate` command under `.opencode/`.
- OpenSpec change `add-ultracode-orchestration` documenting and validating the capability.

### Changed
- Archived the completed OpenSpec changes `2026-05-29-clean-cli-command-surface` and `add-ultracode-orchestration`, syncing their delta specs into the main specs tree.

## [0.9.1] - 2026-05-30

Maintenance release: cleaned up the v0.9.0 commit history. No functional changes.

## [0.9.0] - 2026-05-29

### Changed
- Refactored the CLI into shared runtime helpers and per-command registrars, reducing duplicated JSON/output/error/engine lifecycle code while preserving public command names and flags.
- `spego update --json` now returns the artifact `frontmatter`, `body`, and `path` in addition to the existing `id` and `revision` fields, matching `spego read --json` for agent parsing.
- Human output is more consistent across commands: `create`, `delete`, and `index rebuild` now use the same section-header style as the rest of the CLI.
- JSON validation errors now always include `details: {}` and exit with code 2, matching other structured CLI failures.

### Added
- Shared body input handling for `spego create` and `spego update`, including stdin support through `--body-file -`.
- End-to-end CLI coverage for `epics`, `tasks`, read selectors, revision reads, optimistic concurrency, view filters, body-file/stdin input, uninitialized status JSON, registry parity, and validation error envelopes.
- OpenSpec change `2026-05-29-clean-cli-command-surface` documenting and validating the CLI cleanup.

### Fixed
- `npm run lint` now includes `test/cli-help-exit.test.ts` and the new CLI test files in ESLint project-service configuration.
- Installed package `spego` bin symlinks now execute the CLI entrypoint correctly.

## [0.8.0] - 2026-05-22

### Added
- Combined OpenSpec + spego workflow skills: `change-brainstorm`, `change-review`, `change-verify-report`, and `change-retro`.
- README guidance for before/during/after OpenSpec change lanes with spego persistence checkpoints.

## [0.7.0] - 2026-05-14

### Changed
- **CLI output modes**: every command now emits pretty human-friendly output by default and JSON when the global `--json` flag is supplied. Human output uses bordered boxes (`╭─ ─╮`), aligned tables, single-emoji section headers (`📦 📄 🛠️ 🧭 📚 ✅`), and `────` dividers. Errors render as `⚠️  [CODE] message` in human mode and as the existing `{ error: { code, message, details } }` envelope in JSON mode.
- **`spego commands` and `spego workflows` default-mode flip**: these commands used to print JSON unconditionally; they now print human output by default. Agents and scripts that pipe their stdout MUST pass `--json` to keep getting JSON.
- **`spego regenerate` → `spego skills`**: renamed for clarity. `spego regenerate` remains as a hidden alias for one minor release with a deprecation warning. Running `spego skills` also cleans up any legacy `spego-regenerate` generated paths.

### Deprecated
- **`spego view --format <fmt>`**: superseded by the global `--json` flag. Continues to work for one minor release; emits a single `deprecated:` warning line to stderr in human mode. Will be removed in the next minor release.
- **`spego regenerate`**: renamed to `spego skills`. The hidden alias continues to work for one minor release and emits a deprecation warning in human mode. Will be removed in the next minor release.

## [0.6.2] - 2026-05-14

### Fixed
- Replaced hardcoded local path in authoring workflow test with repo-relative root so tests pass on CI.
- Use lightweight git tag for npm trusted publishing (OIDC) compatibility.

## [0.6.0] - 2026-05-13

### Added
- `help` workflow: read-only orientation skill that inspects workspace state and recommends next steps via in-chat recommendations.
- `brainstorm-deep` workflow: single-persona, high-volume ideation targeting 50-100 ideas with clustering and ranking. Outputs `brainstorm` artifact.
- `elicit` workflow: iterative refinement using named methods (clarify, sharpen, generalize, specialize, stress-test, contextualize, simplify, formalize) with optimistic concurrency. Maximum 5 cycles per session.
- `kind` field on `WorkflowOutput` to distinguish `create`, `update`, and `none` output types.
- "Authoring loop" guidance and "brainstorm-deep vs brainstorm-party" matrix in README.
- Authoring workflow registry and content tests.

## [0.5.0] - 2026-05-13

### Added
- `review-edge-cases` workflow: method-driven edge-case enumeration (Path-tracer, Boundary-checker, Concurrency-skeptic personas). Outputs `qa` artifact with JSON findings array.
- `editorial-prose` workflow: clinical copy-edit pass (Copy-editor persona). Applies confirmed edits in place via `spego update --expected-revision`. Outputs `qa` summary artifact.
- `editorial-structure` workflow: structural review without mutation (Structural editor persona). Outputs `qa` artifact with prioritized restructuring recommendations.
- Review suite registry and content tests.
- "Complementary reviews" guidance in README.

## [0.4.0] - 2026-05-12

### Added
- Workflow skills as a first-class concept alongside command skills.
- `WORKFLOW_REGISTRY` with two reference workflows: `brainstorm-party` and `review-adversarial`.
- `spego workflows` command listing workflow metadata as JSON.
- Generator emits workflow skill files at `.claude/skills/spego-<workflow>/SKILL.md`.
- Legacy flat-file cleanup covers workflow skill names.
- Workflow and command skill coexistence tests, CLI tests, and legacy cleanup tests.

## [0.3.0] - 2026-05-11

### Changed
- Claude skills now generate as `.claude/skills/spego-<command>/SKILL.md` directories (was flat `.claude/skills/spego-<command>.md` files).
- Spego-generated marker moved into YAML frontmatter (`spego_generated: true`, `spego_version: N`) instead of HTML comment prefix.
- Skill descriptions now include "when to use" wording.
- CLI flags in generated skill docs use kebab-case (e.g., `--body-file` instead of `--bodyFile`).

### Added
- `spego tasks` command now requires `--change` input in its metadata.
- Legacy flat-file cleanup: regeneration removes old flat `spego-<command>.md` files.
- Marker functions (`wrapWithMarker`, `isSpegoGenerated`, `isLegacySpegoGenerated`) exported from public API.

### Fixed
- Legacy HTML-comment-marked files are now recognized as spego-generated during regeneration (was silently skipped).
- `wrapWithMarker` now throws if content lacks YAML frontmatter instead of silently returning unmarked content.
- `isSpegoGenerated` now only matches the marker inside YAML frontmatter, not anywhere in the file body.
- User file protection now checks both new (YAML) and legacy (HTML comment) markers.

## [0.2.4] - 2026-05-10

### Fixed
- Test expectation updated to match `dist/cli.js` bin path (no `./` prefix).
- CLI `--version` now reads from `package.json` instead of hardcoded string.
- Regenerated `package-lock.json` metadata.

## [0.2.3] - 2026-05-10

### Fixed
- Removed `./` prefix from `bin` entry so npm publishes the CLI correctly.

## [0.2.2] - 2026-05-09

### Fixed
- Corrected `package.json` license from MIT to Apache-2.0 to match LICENSE file.

## [0.2.1] - 2026-05-09

### Fixed
- `npm test` now builds before running tests (self-contained on clean checkout).
- `defaultConfig()` now passes `deliveryAdapter` overrides through to the schema.
- `initWorkspace()` now re-throws config errors that are not `WORKSPACE_NOT_FOUND`.
- Generator now prints a warning to stderr for unsupported agent targets instead of silently skipping.
- `fetchCliStatus()` now runs `openspec` in the project root directory.
- `readConfig()` now wraps YAML parse errors as `VALIDATION_FAILED` SpegoError.
- Merged duplicate import in `revisions.ts`.
- Fixed all 17 ESLint warnings (unused imports, `prefer-const`, useless assignments).

## [0.2.0] - 2026-05-09

### Added
- Generated Claude skills and slash commands from spego command metadata.
- `spego commands` for machine-readable command metadata.
- `spego regenerate` for deterministic generated-file updates.
- Read-oriented delivery adapter contract.
- OpenSpec delivery adapter for epics and tasks.
- `spego epics` and `spego tasks` commands.
- GitHub Actions CI and npm publish workflow.
- Package metadata tests and npm pack checks.

## [0.1.0] - 2026-05-09

### Added
- Initial TypeScript CLI package for agent-first product orchestration.
- `.spego/` workspace initialization and status reporting.
- Markdown-first artifact storage with YAML frontmatter.
- Artifact CRUD with validation, soft delete, stale revision checks, and revision snapshots.
- SQLite index for artifact metadata, revisions, listing, and rebuilds.
- Markdown and JSON artifact export/view support.
- Per-type metadata schemas for all built-in artifact types.
