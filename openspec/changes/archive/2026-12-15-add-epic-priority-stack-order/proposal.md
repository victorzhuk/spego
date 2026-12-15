## Why

The delivery board currently orders sprint changes only by intra-sprint dependencies (tie-broken by stored list order) and orders ungrouped changes alphabetically. Completed, paused, or externally blocked rows can sit at the top of a sprint while actionable high-urgency work sits below them, so you cannot simply pick the first item in the stack.

Adding an explicit `priority` field to epics and ordering both CLI and Tern boards by readiness, blockers, dependencies, and priority turns every sprint and backlog panel into a stack ordered by local readiness.

## What Changes

- Add optional `priority` (`p0` | `p1` | `p2` | `p3`) to `epic` metadata schema and agent-facing metadata docs.
- **BREAKING** (board row order & default columns): Replace sprint and ungrouped ordering in `deriveMirror` with 4-band stack ordering:
  1. Ready now (unsatisfied, unblocked, not paused/blocked, zero unfinished intra-scope dependencies)
  2. Queued behind unfinished intra-scope dependencies (topologically ordered)
  3. Blocked, paused, or in a dependency cycle (topologically ordered, cycle members last)
  4. Satisfied (`done` / `completed`)
- Rank placeable rows in bands 0–2 by effective priority, in-progress first, own priority, then stored order or slug.
  Active dependents pass urgency to prerequisites within scope. Ignore edges touching cycle members.
  Order the cycle suffix and satisfied rows by own priority then stored order or slug.
- Emit optional own `priority` in JSON. When present, `next` leads its selected unfiltered sprint.
  Readiness preserves existing earlier-sprint blocker rules.

- Add a compact `pri` column right after `id` in both the CLI default board (`id`, `pri`, `change`, `status`, `tasks`, `plan`, `[hours]`, `signals`) and the Tern delivery-board plugin (`id`, `pri`, `change`, `signals`, `status`, `tasks`, `plan`, `[hours]`), plus a `priority` row in Tern change details.
- Update `spego-groom` workflow instructions (`analyze` and `plan` phases) to judge `priority` on epics and set/confirm priorities when creating or updating a sprint plan; regenerate shipped `skills/`.

## Capabilities

### Modified Capabilities

- `artifact-validation`: Validate optional `priority` (`p0`, `p1`, `p2`, `p3`) on `epic` metadata.
- `delivery-mirror`: Order sprint and ungrouped changes by 4-band readiness, blockers, dependencies, and effective priority; emit optional `priority` in JSON; render the `pri` column in the default board; align `next` with the top of the stack.
- `grooming-workflow`: Judge `priority` on epics during `analyze` and set/confirm sprint epic priorities during `plan`.
- `tern-delivery-board`: Validate optional `priority` in the decoded board payload, render the `pri` column in the native table, and display `priority` in change details while keeping CLI payload order.

## Impact

- Code: `src/artifacts/types.ts`, `src/artifacts/schemas.ts`, `src/delivery/mirror.ts`, `src/cli/commands/board.ts`, `src/workflows/registry.ts`, `plugins/tern-spego/host.luau`.
- Generated skills: `skills/spego-groom/SKILL.md`, `skills/spego-create/SKILL.md`, `skills/spego-update/SKILL.md` (via `scripts/generate-skills.ts`).
- Documentation: `docs/delivery-board.md`, `CONTEXT.md`, `CHANGELOG.md`.
- Tests: `test/artifact-schemas.test.ts`, `test/delivery-mirror.test.ts`, `test/cli.board.test.ts`, `test/cli.board.aggregate.test.ts`, `test/tern-spego/validation.luau`, `test/tern-spego/interaction.luau`, `test/generator.source.test.ts`.
