# OpenSpec delivery adapter

The default delivery adapter is OpenSpec. `spego epics` exposes active OpenSpec changes as delivery epics, and `spego tasks <name>` exposes checklist items from the change's `tasks.md`.

| Source | spego view |
|--------|------------|
| `openspec/changes/<name>/proposal.md` | Epic title |
| `openspec/changes/<name>/tasks.md` | Task status and counts |

The `openspec` binary is not required on PATH — board and epics resolve status entirely from `tasks.md` on disk.

## Read-only contract

The adapter observes OpenSpec state. It does not create, continue, apply, verify, sync, or archive OpenSpec changes.

`spego sync` reconciles the delivery mirror — it creates a missing epic for every ungroomed change, closes every finished sprint, and retires the epic of any archived change. It is unrelated to OpenSpec's own `sync` / `/opsx:sync`, which merges a change's spec deltas into the main specs tree.

## Status derivation

When an active change and a dated archive share a slug, the active change determines its status. The archive alone cannot close its sprint or retire its epic. Spego derives the status of each active change from its task list.

- no `tasks.md`, an empty one, or one whose items are all unchecked → `backlog`
- some items checked, some not → `in-progress`
- all items checked → `done`

A task item is a Markdown checkbox line — `-`, `*`, or `+`, at any indent. A change with no items at all also raises a `no-task-plan` warning, so a change nobody has planned stays distinguishable from one that is planned but unstarted.

Archived changes always resolve to `completed`. See [Delivery board](delivery-board.md#status) for how the two finished states differ and how manual overrides interact with them.

## Example

```sh
spego epics --json
spego tasks <change-name> --json
```

## Related

- [Delivery board](delivery-board.md)
- [Workflows](workflows.md#combined-openspec--spego-workflows) — which surface owns which state
