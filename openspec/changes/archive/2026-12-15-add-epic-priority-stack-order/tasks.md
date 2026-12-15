## 1. Epic Priority Schema
- [x] 1.1 Add `PRIORITIES = ['p0', 'p1', 'p2', 'p3'] as const` and `Priority` type to `src/artifacts/types.ts`
- [x] 1.2 Add optional `priority: z.enum(PRIORITIES).optional()` to `ARTIFACT_META_SCHEMAS.epic` and document it in `ARTIFACT_META_DOCS.epic` in `src/artifacts/schemas.ts`
- [x] 1.3 Add schema validation tests for valid (`p0`–`p3`), absent, and invalid `epic.meta.priority` values in `test/artifact-schemas.test.ts`

## 2. Mirror Stack Ordering and JSON Contract
- [x] 2.1 Add optional `priority?: Priority` to `MirrorChange` in `src/delivery/mirror.ts` (populated when valid on epic meta, omitted when unset)
- [x] 2.2 Implement 4-band stack ordering (`orderChangesForStack`) in `src/delivery/mirror.ts` with dependent-to-prerequisite intra-scope effective-priority propagation (ignoring satisfied, paused, and blocked dependents and cycle edges) and in-band key `(effPriority, isInProgress, ownPriority, storedOrderOrSlug)`
- [x] 2.3 Apply `orderChangesForStack` to each sprint's changes and to `ungrouped` in `deriveMirror`, and guard `chooseNext` against unfinished intra-sprint dependencies so any suggestion leads its unfiltered sprint
- [x] 2.4 Update existing mirror ordering assertions and add table-driven tests in `test/delivery-mirror.test.ts` covering all 4 bands, priority inheritance, paused/done non-inheritance, `in-progress` tie-breaking, unset-after-`p3`, cycles, `ungrouped` ordering, and `board.next` alignment
- [x] 2.5 Exclude cycle members before sorting their downstream rows. Test transitive inheritance, inactive intermediates and scope isolation.
- [x] 2.6 Verify active and planned candidate scans, no eligible row, and filter stability through the built CLI.
- [x] 2.7 Compare indexed and fresh JSON on identical inputs. Exercise invalid writes, unchanged revisions, sync and record preservation.

## 3. CLI Board Rendering
- [x] 3.1 Add `pri` column immediately after `id` to `BOARD_COLUMNS` and `PRICED_BOARD_COLUMNS` in `src/cli/commands/board.ts` and update `columnWidths` `protect` index to target `change`
- [x] 3.2 Render `priority ?? '—'` in `changeRow` with post-layout priority coloring in colored mode (plain text without ANSI under `--plain`, `NO_COLOR`, and non-TTY; struck through on satisfied rows) while keeping panel right-rail alignment exact
- [x] 3.3 Update existing CLI board tests and add tests in `test/cli.board.test.ts` verifying `pri` column placement, stack order, plain vs colored output, right-rail alignment, and JSON `priority` emission/omission

## 4. Tern Delivery Board Plugin
- [x] 4.1 Extend `validateChange` in `plugins/tern-spego/host.luau` to accept absent `priority` or `"p0"|"p1"|"p2"|"p3"` and reject any other type or value
- [x] 4.2 Add `pri` column immediately after `id` in `boardTable` and a `priority` row in `renderDetails` in `plugins/tern-spego/host.luau` while preserving CLI payload order
- [x] 4.3 Add Luau test scenarios in `test/tern-spego/validation.luau` and `test/tern-spego/interaction.luau` covering valid/absent/invalid `priority`, `pri` table rendering, and details display

## 5. Groom Workflow, Skills, and Docs
- [x] 5.1 Update `GROOM` `analyze` and `plan` phase instructions in `src/workflows/registry.ts` to judge `priority` on epics, confirm/adjust sprint epic priorities when forming or updating a `sprint-plan`, and preserve unrelated metadata, stop on revision conflicts and store prerequisites first
- [x] 5.2 Run `npm run skills` to regenerate `skills/spego-groom/SKILL.md`, `skills/spego-create/SKILL.md`, and `skills/spego-update/SKILL.md`
- [x] 5.3 Update `docs/delivery-board.md` and `CONTEXT.md` to document `priority`, 4-band stack order, effective-priority inheritance, and the `pri` column
- [x] 5.4 Update `CHANGELOG.md` under Unreleased for breaking row order and columns. Document local readiness and unchanged earlier-sprint semantics.

## 6. Verification
- [x] 6.1 Validate with `timeout 30s openspec validate add-epic-priority-stack-order --strict`.
- [x] 6.2 Run `timeout 2m npm run typecheck`, `timeout 2m npm run lint`, `timeout 10m npm test -- --maxWorkers=2` and `timeout 2m npm run test:tern`.
- [x] 6.3 Use existing-service-strict coverage. Record CLI scenarios on disposable workspaces and Luau results. Verify malformed refresh retention and selection after reorder.
- [x] 6.4 Use focused graph tests for long chains and overlapping cycles. Record failures and skips as unresolved. Stop after three repair rounds.
