# Delivery board

`spego board` derives the delivery mirror on demand. Only `--sync` writes artifacts. OpenSpec files stay unchanged.

The board combines active and archived OpenSpec changes with `epic` and `sprint-plan` artifacts. Sprints appear in date order (undated last), with changes in stack order within each sprint and the `Ungrouped` list. Each change shows its status, blockers, gaps, and missing artifacts (`requires` minus resolvable `links`).

A `sprint-plan` carries its own `requires` and `links`, resolved by the same rule: what the sprint as a whole needs — a design, a QA plan, a decision that spans its changes — rather than what any single change needs. The unresolved remainder is the sprint's `missing`.

A pending dependency blocks a change unless it is scheduled in the same or an earlier non-closed sprint. Closed sprint membership is history, not a schedule. A blocked or paused dependency, or a dependency in a cycle, blocks unfinished work downstream regardless of scheduling. A `done` or `completed` dependency stops that propagation.

Spego strips the date prefix from `openspec/changes/archive/<date>-<slug>/`. An active change with the same slug takes precedence. Otherwise, the archive resolves the dependency as `completed`, even when the board hides its row.

## Status

A change's status is one of `backlog`, `in-progress`, `done`, `completed`, `blocked`, `paused`, or `unknown`. The human board prints each status as one portable symbol, so the same row reads on any terminal, in any editor, and in any piped log:

| Status | Symbol |
| --- | --- |
| `backlog` | `○` |
| `in-progress` | `▶` |
| `done` | `✓` |
| `completed` | `🗑` (U+1F5D1 U+FE0E, text style) |
| `blocked` | `×` |
| `paused` | `■` |
| `unknown` | `?` |

Directly under the heading, the board prints a legend naming the status behind every symbol it uses, so the first reader never has to guess.

`--nerd-font` opts in to Nerd Font icons for all seven statuses, keeping the same meaning — the trash icon marks `archived`, the stop square marks `paused`. It is strictly opt-in: nothing detects an installed font, so a terminal without one never receives glyphs it cannot draw. `--plain` takes precedence over `--nerd-font` and restores the text statuses, so a piped or color-disabled run stays legible.

`done` and `completed` both satisfy a dependent's blocker check but mean different things: `done` is all tasks checked and not yet archived; `completed` is archived — a filesystem fact that always wins, even over a manual override. Human output (`board`, `epics`, and `view`'s epic rows) reads `completed` as `archived`, since that is the fact that explains why the change is finished — the board as the trash symbol, the other two as the word. `--json` keeps `completed` unchanged, so agents see no contract change.

`blocked` and `paused` have no signal in OpenSpec's plain-text files, so they are set by hand on the `epic` artifact's `status` meta. That override applies only to a change with a real backing OpenSpec change, never forces `done`/`completed`/`in-progress`/`backlog`, and is dropped once the change is archived. An orphan epic — no backing change at all — has no other source of truth, so its `status` meta accepts any of the seven values.

## Identity and conflict tracks

Every change carries a stable `id`: `c` plus a 4+ hex-char slice of the slug's sha1 hash (`c4f2a`), longer only for the rare slug that collides with another on the same board. The id depends only on the slug, so adding, removing, or archiving other changes never shifts an existing id. Blockers are reported by `id`, not slug.

The conflict track — the epic's `track` meta, set during grooming from file and subsystem overlap — still exists and is still the right way to reason about parallel safety: two changes sharing a track are expected to conflict and must run sequentially, changes in different tracks are parallel-safe. It is not a column on the board. The default tables show progress where that column used to sit, and the track itself stays available to agents in `--json` as `group`, so nothing about the data contract changed.

A pending change whose epic carries no track is grooming debt to clear with `spego groom`; in `group` it reads `?`, and a `done` or `completed` change reads `—`. Unlike `id`, `group` is a live value expected to shift as tracks are assigned and work completes.

## Stack order

Each sprint and the `Ungrouped` list rank separately. The board shows these bands in order:

| Band | Rows |
| --- | --- |
| 0. Ready | Unfinished, neither `blocked` nor `paused`, with no blockers or unfinished direct dependencies in the same scope. |
| 1. Waiting | Other unfinished rows with no blockers that wait on a direct dependency in the same scope. |
| 2. Blocked or paused | Unfinished rows with `blocked` or `paused` status or at least one blocker. |
| 3. Satisfied | `done` or `completed`, even with blockers. |

Epic `meta.priority` records urgency from highest to lowest: `p0`, `p1`, `p2`, `p3`, then unset. Each row starts with its own rank. An unfinished change that is neither `blocked` nor `paused` passes its best rank to its prerequisites in the same scope, even if it has blockers. Priority can pass through several prerequisites, but never through an edge touching a cycle member. The resulting effective priority affects order only. It does not change stored priority or blockers.

In Bands 0-2, a prerequisite precedes its dependent within the same band, excluding cycle members. A band boundary takes precedence over a dependency edge. Among rows that can be placed, the board prefers higher effective priority, then `in-progress`, then higher own priority. The final tie-breaker is stored sprint position, or alphabetical slug in `Ungrouped`. Unfinished cycle members go at the end of Band 2. That suffix and Band 3 use own priority, then the same final tie-breaker.

An unfinished prerequisite in an earlier non-closed sprint does not, by itself, block a change or put it in Band 1. A blocked or paused prerequisite or a cycle can still cause a blocker.

## Modes and filters

The default output is the human board.

- `--graph` shows dependency edges.
- `--gaps` shows full blockers, gap notes, and missing artifacts. A row with a sprint and no change lists requirements for the whole sprint.
- `--sync` applies the mechanical reconciliation plan before rendering.
- `--fresh` reads canonical artifact metadata instead of indexed rows for that one run.
- `--nerd-font` swaps the portable status symbols for Nerd Font icons. Off unless asked for.
- `--plain` wins over `--nerd-font` and prints the text statuses.
- `--archived` restores archived changes to the `Ungrouped` list, which excludes them by default. They still resolve dependencies and blockers either way, and a sprint's own change list is never filtered — an archived change still scheduled in a sprint keeps showing there, struck through as satisfied.
- `--closed` renders a sprint whose changes are all `done`/`completed`, which is otherwise hidden behind a trailing `N closed sprints hidden (--closed to show).` note and rendered muted when shown. This is purely a display filter: `--json` always lists every sprint, and hiding never writes `status: closed` to the sprint-plan artifact — that persistence belongs to the groom workflow, after your confirmation.

`--graph` and `--gaps` also carry the `id` column. The global `--json` flag emits a deterministic `{ sprints, ungrouped, warnings, next }` document in all modes. `next` names the first Band 0 row of the first eligible sprint with ready work. It scans active sprints in order, or planned sprints if none are active. It never selects from `Ungrouped`. Filters do not change the suggestion, even when `--gaps` hides that row. If no eligible sprint has a ready row, `next` is `null` and human output suggests grooming.

## Fresh reads

The ordinary board is served from the SQLite index, so it reflects the files as of the last index write. Change state itself already comes from the filesystem, which means a hand edit — new epic, added sprint, a `deletedAt`, a resolved `link` — can sit in the canonical files while the board still reports the indexed version.

`--fresh` reads current canonical artifact metadata instead of indexed rows for that one invocation, using the same snapshot for epics, sprint plans, and linked-artifact resolution. Ordering, warnings, dependencies, estimates, and `next` are derived exactly as usual, and the `--json` shape is unchanged — `--fresh` selects where metadata comes from, not what the payload looks like.

The flag rebuilds nothing. It does not synchronize, repair, or populate the index, and a stale or phantom index row cannot reach the output. An invalid canonical file, a containment escape, or two files claiming the same artifact id fails the command instead of quietly falling back to indexed data. `--fresh --sync` is rejected with `VALIDATION_FAILED` before the engine opens, since one run cannot both ignore and rewrite the index.

## Rendering

Each sprint — and the `Ungrouped` list and the trailing `Warnings` table — renders as a bordered panel: a left rail closed on the right with `│`, corners `╮`/`╯`, and its title embedded in the top rail as `<title> · <status> · <slug>`, bolded. A sprint whose own `requires` are unresolved adds `· N mis`, the same signal its change rows carry, at sprint scope.

Every panel on a board renders at the same width: whichever is wider between the shared table grid and the longest panel title, capped at the terminal width. A title too long for that width truncates with `…` rather than widening its panel past its siblings.

The board opens with a centered `📋 Delivery board` heading and two blank lines above and below it. Colored output underlines the heading in place; `--plain` has no underline attribute to draw, so it gets a literal rule of `─` characters of the same width, aligned with the heading. The heading is centered over the same width every panel uses, so it stays put across terminal widths.

The default change table carries `id`, `pri`, `change`, `status`, `tasks`, `plan`, `hours` (only when the workspace declares a `flows` block), and `signals` on one shared grid across every panel.

The `pri` column shows the epic's own priority or `—` when no valid priority is recorded on a live epic. With color enabled, `p0` is bold red, `p1` yellow, `p2` unstyled, and `p3` dim. Rows with blockers stay dim instead, and satisfied rows are dimmed and struck through, including `pri`. `--plain` removes styling. Human `--graph` and `--gaps` omit `pri`. JSON includes `priority` only for a valid own priority on a live epic, never the effective rank.

The `tasks` column replaces the old `group` column in both the sprint tables and the `Ungrouped` list, and reads `done/total`: `0/5` for a planned change with nothing checked, `5/5` for a fully checked one. A change with a known-empty plan reads `0/0`, which is what separates it from one nobody planned. A change whose plan is missing or unreadable reads `—`, so an unknown count never looks like zero progress. `--json` mirrors the column additively: when the plan is readable it reports `taskCount` and `tasksDone` as a pair — including `0`/`0` for a known-empty plan — and omits both when it is not.

The `plan` column names the same fact: `planned` when the task plan holds at least one item, and `—` when the plan holds none or there is no readable task plan. Colored output renders `planned` as `✓`, with `--nerd-font` swapping in the Nerd Font check glyph for the same meaning; `--plain` prints the word. A `done` or `completed` row always reads `—` — its plan is moot. `--json` carries the state per change as `planState` (`planned` or `none`) and omits the key when the adapter cannot tell; `--graph` and `--gaps` do not carry the column.

Columns shrink together, widest first, to fit the terminal width, or 120 columns when not a TTY. The `change` column is protected: it never truncates, so every slug shows in full no matter how narrow the terminal gets, and the other columns absorb the deficit.

The `signals` column summarizes drift as nonzero counts joined by `·` — `N blk` (blockers), `N gap` (gap flags), `N mis` (missing artifacts) — or `—` when the change is clean. The full text lives in `spego board --gaps`.

The legend names only the statuses and plan states the board actually shows — statuses first, always in the same order (`backlog`, `in-progress`, `done`, archived, `blocked`, `paused`, `unknown`), then any rendered plan symbols. A change whose status has no symbol counts as `unknown`. The entries share one line when the rendered width allows it and wrap onto more lines when it does not, at the full rendered board width. Under `--nerd-font` the symbols differ but the words behind them do not. Under `--plain` the statuses and plan states are already words, so no legend is printed.

The footer suggests `spego board --gaps` when a visible change carries a signal or a visible sprint lacks a required artifact. It suggests `spego sync` when mechanical fixes are available.

## Drift warnings

Every rendering attaches drift warnings: `dangling-dep`, `dep-cycle`, `out-of-order-dep`, `ungroomed-change`, `no-task-plan`, `orphan-epic`, `closable-sprint`, and `stale-profile`. `out-of-order-dep` flags a scheduled change blocked by a dependency scheduled into a later sprint. `no-task-plan` flags an active change with no task items — `reason: missing` for no `tasks.md` at all, `reason: empty` for one that holds none — the two cases that both read as `backlog` on the board.

The mechanical subset is repaired by `spego sync`:

- `ungroomed-change` — create the epic
- `closable-sprint` — close the sprint
- `orphan-epic` whose change is archived — retire the epic

The judgment-only warnings — `orphan-epic` whose change is missing, `dangling-dep`, `dep-cycle`, `out-of-order-dep`, `no-task-plan`, and [`stale-profile`](estimation.md#bias) — belong to the groom workflow. The board only reports; pass `--sync` to apply the mechanical plan and re-render in one step.

## Related

- [Estimation](estimation.md) — the `hours` column and sprint totals
- [OpenSpec adapter](openspec-adapter.md) — where change state comes from
- [Workflows](workflows.md#groom) — the groom workflow that clears judgment debt
