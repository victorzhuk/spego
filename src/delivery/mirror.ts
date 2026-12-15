import { createHash } from 'node:crypto';
import { PRIORITIES, SIZE_TIERS, type Priority, type SizeTier } from '../artifacts/types.js';
import type { FlowsConfig } from '../workspace/config.js';
import type { StoreRun } from './store.js';
import type { DeliveryStatus } from './types.js';

export type WarningCode =
  | 'dangling-dep'
  | 'dep-cycle'
  | 'out-of-order-dep'
  | 'ungroomed-change'
  | 'no-task-plan'
  | 'orphan-epic'
  | 'closable-sprint'
  | 'stale-profile'
  | 'adapter-warning'
  | 'adapter-unavailable';

export interface MirrorWarning {
  code: WarningCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface MirrorArtifact {
  id: string;
  type: string;
  slug: string;
  title: string;
  meta: Record<string, unknown>;
  /** Soft-delete timestamp; a retired epic feeds actuals but never planning rows. */
  deletedAt?: string | null;
}

export interface MirrorSourceChange {
  slug: string;
  title: string;
  status: DeliveryStatus;
  archived?: boolean;
  warnings?: string[];
  taskCount?: number;
  tasksDone?: number;
  /** Whether the adapter found a task list; absent when it cannot tell, which never warns. */
  hasTaskPlan?: boolean;
}

export interface MirrorInput {
  changes: MirrorSourceChange[];
  epics: MirrorArtifact[];
  sprints: MirrorArtifact[];
  linkedArtifacts?: MirrorArtifact[];
  warnings?: MirrorWarning[];
  /** Resolved pricing tables; absent means the board renders unpriced. */
  flows?: FlowsConfig;
  /** Cross-project store runs; consulted only when `flows.crossProject` opts in. */
  storeRuns?: StoreRun[];
}

export interface MirrorGap {
  flag: string;
  note?: string;
}

export interface MirrorChange {
  id: string;
  slug: string;
  title: string;
  status: DeliveryStatus;
  blockers: string[];
  group: string;
  /** The epic's own priority (p0-p3); omitted when unset, invalid, or retired. Never the inherited effective rank. */
  priority?: Priority;
  gaps: MirrorGap[];
  missing: string[];
  warnings: WarningCode[];
  archived: boolean;
  /** Flow Estimate in hours from the change's Flow profile; absent when unpriced. Derived, never stored. */
  flowEstimate?: number;
  /** Human Estimate in hours from the shared human table; absent when unpriced. */
  humanEstimate?: number;
  /** The pricing rung that produced the estimates; absent when unpriced. */
  rung?: string;
  /** Median bias ratio for the change's Flow and Tier pair, unclamped; absent when the pair has no recorded runs. */
  bias?: number;
  /** The plan's chunk count when the price came from it (`rung: 'planned'`); absent otherwise. */
  chunks?: number;
  /** Task-plan state: a plan with items, or none at all. Omitted when the adapter cannot tell. */
  planState?: 'planned' | 'none';
  /** Task total and done count, emitted as a pair only when the adapter supplied both. Absence never means zero. */
  taskCount?: number;
  tasksDone?: number;
  /** Recorded runs from the epic's `actuals` (stored measurements, not derived). */
  actuals: ActualRun[];
  /** Total recorded hours across all runs. */
  actualsTotal: number;
}

export interface MirrorSprint {
  slug: string;
  title: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  changes: MirrorChange[];
  /** True when the sprint has at least one change and every change is done/completed. */
  complete: boolean;
  /** Artifact types the sprint's own `requires` names that its `links` do not resolve; sorted. */
  missing: string[];
  /** Total Flow Estimate of pending changes; absent when the workspace declares no flows block. */
  flowTotal?: number;
  /** Pending changes with no price; a nonzero count marks the total as incomplete. */
  unpricedPending?: number;
}

export interface MirrorNext {
  change: string;
  sprint: string;
  reason: string;
}

export interface MirrorBoard {
  sprints: MirrorSprint[];
  ungrouped: MirrorChange[];
  warnings: MirrorWarning[];
  next: MirrorNext | null;
}

interface SprintPlan {
  artifact: MirrorArtifact;
  order: number;
  parsedStart: number;
  changes: string[];
  status: string;
  startDate: string | null;
  endDate: string | null;
}

interface ChangeState {
  slug: string;
  title: string;
  status: DeliveryStatus;
  archived: boolean;
  epic?: MirrorArtifact;
}

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}(T.*)?$/;
const STATUS_VALUES: Record<DeliveryStatus, true> = {
  backlog: true,
  'in-progress': true,
  done: true,
  completed: true,
  blocked: true,
  paused: true,
  unknown: true,
};
const WARNING_ORDER: Record<WarningCode, number> = {
  'adapter-unavailable': 0,
  'adapter-warning': 1,
  'closable-sprint': 3,
  'dangling-dep': 4,
  'dep-cycle': 5,
  'out-of-order-dep': 6,
  'orphan-epic': 7,
  'ungroomed-change': 8,
  'no-task-plan': 9,
  'stale-profile': 10,
};

/**
 * Which task-plan gap a change has, if any: no task list at all, or one that
 * holds no items. An adapter that reports neither field stays silent.
 */
function taskPlanGap(source: MirrorSourceChange): 'missing' | 'empty' | undefined {
  if (source.hasTaskPlan === false) return 'missing';
  if (source.hasTaskPlan === true && (source.taskCount ?? 0) === 0) return 'empty';
  return undefined;
}

/**
 * The task-plan state behind the board's `plan` column: a plan with items,
 * or none at all. Undefined when the adapter cannot tell — an unknown count
 * must never read as `none`.
 */
function planState(source: MirrorSourceChange | undefined): 'planned' | 'none' | undefined {
  if (source === undefined) return undefined;
  if (source.hasTaskPlan === undefined) return undefined;
  if (source.hasTaskPlan === false) return 'none';
  return (source.taskCount ?? 0) > 0 ? 'planned' : 'none';
}

/** True when `status` means no further work remains — task completion or archival. */
export function isSatisfied(status: DeliveryStatus | undefined): boolean {
  return status === 'done' || status === 'completed';
}

export function deriveMirror(input: MirrorInput): MirrorBoard {
  const sortedChanges = [...input.changes].sort((a, b) => a.slug.localeCompare(b.slug));
  const sortedEpics = sortArtifacts(input.epics.filter((epic) => !epic.deletedAt));
  const retiredEpics = sortArtifacts(input.epics.filter((epic) => Boolean(epic.deletedAt)));
  const sortedSprintArtifacts = sortArtifacts(input.sprints);
  const linkedById = new Map((input.linkedArtifacts ?? []).map((artifact) => [artifact.id, artifact]));
  const inputChangeBySlug = new Map(sortedChanges.map((item) => [item.slug, item]));
  const epicsBySlug = new Map(sortedEpics.map((item) => [item.slug, item]));
  const changeStates = new Map<string, ChangeState>();

  for (const item of sortedChanges) {
    changeStates.set(item.slug, {
      slug: item.slug,
      title: item.title,
      status: item.archived ? 'completed' : item.status,
      archived: item.archived === true,
    });
  }
  for (const epic of sortedEpics) {
    const current = changeStates.get(epic.slug);
    if (current) {
      current.title = epic.title;
      current.epic = epic;
      if (!current.archived) {
        const override = statusOverride(epic.meta);
        if (override) current.status = override;
      }
      continue;
    }
    changeStates.set(epic.slug, {
      slug: epic.slug,
      title: epic.title,
      status: statusFromMeta(epic.meta),
      archived: false,
      epic,
    });
  }
  // A retired epic is the measurement record of an archived change: it keeps
  // feeding actuals and run buckets, but it must not resurrect planning rows,
  // suppress ungroomed-change, or re-trigger orphan-epic/retire-epic.
  for (const epic of retiredEpics) {
    const current = changeStates.get(epic.slug);
    if (!current || current.epic || !current.archived) continue;
    current.title = epic.title;
    current.epic = epic;
  }

  const sprints = sortedSprintArtifacts.map((artifact) => toSprintPlan(artifact));
  sprints.sort(compareSprints);
  sprints.forEach((sprint, index) => {
    sprint.order = index;
  });

  const scheduled = new Set<string>();
  const scheduleBySlug = new Map<string, number>();
  for (const sprint of sprints) {
    for (const slug of sprint.changes) {
      scheduled.add(slug);
      const current = scheduleBySlug.get(slug);
      if (current === undefined || sprint.order < current) scheduleBySlug.set(slug, sprint.order);
      if (!changeStates.has(slug)) {
        const discovered = inputChangeBySlug.get(slug);
        changeStates.set(slug, {
          slug,
          title: discovered?.title ?? slug,
          status: discovered?.archived ? 'completed' : discovered?.status ?? 'unknown',
          archived: discovered?.archived === true,
          epic: epicsBySlug.get(slug),
        });
      }
    }
  }

  const knownSlugs = new Set(changeStates.keys());
  const sortedSlugs = [...knownSlugs].sort();
  const idBySlug = assignChangeIds(sortedSlugs);
  const depsBySlug = new Map<string, string[]>();
  for (const [slug, state] of [...changeStates].sort((a, b) => a[0].localeCompare(b[0]))) {
    depsBySlug.set(slug, state.epic?.deletedAt ? [] : uniqueStrings(state.epic?.meta.deps));
  }
  const cycleMembers = findCycleMembers([...knownSlugs].sort(), depsBySlug, knownSlugs);
  const warnings: MirrorWarning[] = [...(input.warnings ?? [])];

  for (const source of sortedChanges) {
    for (const warning of source.warnings ?? []) {
      warnings.push({
        code: 'adapter-warning',
        message: `${source.slug}: ${warning}`,
        details: { change: source.slug, warning },
      });
    }
  }
  for (const source of sortedChanges) {
    if (source.archived) continue;
    if (epicsBySlug.has(source.slug)) continue;
    warnings.push({
      code: 'ungroomed-change',
      message: `Active change "${source.slug}" has no epic artifact.`,
      details: { change: source.slug },
    });
  }
  for (const source of sortedChanges) {
    if (source.archived) continue;
    const reason = taskPlanGap(source);
    if (!reason) continue;
    warnings.push({
      code: 'no-task-plan',
      message:
        reason === 'missing'
          ? `Active change "${source.slug}" has no tasks.md.`
          : `Active change "${source.slug}" has a tasks.md with no task items.`,
      details: { change: source.slug, reason },
    });
  }
  for (const epic of sortedEpics) {
    const source = inputChangeBySlug.get(epic.slug);
    if (!source) {
      warnings.push({
        code: 'orphan-epic',
        message: `Epic "${epic.slug}" does not resolve to an OpenSpec change.`,
        details: { change: epic.slug, reason: 'missing' },
      });
      continue;
    }
    if (source.archived) {
      warnings.push({
        code: 'orphan-epic',
        message: `Epic "${epic.slug}" points at an archived OpenSpec change.`,
        details: { change: epic.slug, reason: 'archived' },
      });
    }
  }
  for (const [slug, deps] of [...depsBySlug].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const dep of deps) {
      if (knownSlugs.has(dep)) continue;
      warnings.push({
        code: 'dangling-dep',
        message: `Change "${slug}" depends on unknown change "${dep}".`,
        details: { change: slug, dep },
      });
    }
  }
  for (const slug of [...cycleMembers].sort()) {
    warnings.push({
      code: 'dep-cycle',
      message: `Change "${slug}" is part of a dependency cycle.`,
      details: { change: slug, cycle: [...cycleMembers].sort() },
    });
  }

  const unavailable = unavailableChanges(changeStates, depsBySlug);
  const cycleReach = new Map<string, boolean>();
  const blockersBySlug = new Map<string, string[]>();
  for (const slug of sortedSlugs) {
    blockersBySlug.set(
      slug,
      blockersFor(slug, depsBySlug, knownSlugs, changeStates, scheduleBySlug, cycleMembers, cycleReach, unavailable),
    );
  }

  for (const slug of sortedSlugs) {
    if (!scheduleBySlug.has(slug)) continue;
    for (const dep of blockersBySlug.get(slug) ?? []) {
      if (!knownSlugs.has(dep)) continue;
      if (!scheduleBySlug.has(dep)) continue;
      if (scheduleBySlug.get(dep)! <= scheduleBySlug.get(slug)!) continue;
      warnings.push({
        code: 'out-of-order-dep',
        message: `Change "${slug}" depends on "${dep}", which is scheduled in a later sprint.`,
        details: { change: slug, dep },
      });
    }
  }

  const groupBySlug = new Map<string, string>();
  for (const slug of sortedSlugs) {
    const state = changeStates.get(slug);
    const track = state?.epic?.meta?.track;
    const group = isSatisfied(state?.status)
      ? '—'
      : typeof track === 'string' && track.length > 0
        ? track
        : '?';
    groupBySlug.set(slug, group);
  }

  const sortedWarnings = sortWarnings(warnings);

  /** `requires` minus the types its `links` resolve to — the same rule for an epic and for a sprint-plan. */
  const missingForOwner = (owner: MirrorArtifact): string[] => {
    const coveredTypes = new Set<string>();
    for (const id of uniqueStrings(owner.meta.links)) {
      const linked = linkedById.get(id);
      if (linked) coveredTypes.add(linked.type);
    }
    return uniqueStrings(owner.meta.requires)
      .filter((type) => !coveredTypes.has(type))
      .sort();
  };

  const missingBySlug = new Map<string, string[]>();
  const gapsBySlug = new Map<string, MirrorGap[]>();
  for (const [slug, state] of [...changeStates].sort((a, b) => a[0].localeCompare(b[0]))) {
    const epic = state.epic;
    if (!epic || epic.deletedAt) {
      missingBySlug.set(slug, []);
      gapsBySlug.set(slug, []);
      continue;
    }
    missingBySlug.set(slug, missingForOwner(epic));
    gapsBySlug.set(slug, gapsFromMeta(epic.meta.gaps));
  }

  const runBuckets = bucketRuns(changeStates);
  const storeBuckets = bucketStoreRuns(input.storeRuns ?? []);
  const biasByPair = input.flows ? deriveBias(runBuckets, input.flows) : new Map<string, number>();
  const perChunkBuckets = bucketPerChunk(changeStates);
  for (const key of [...biasByPair.keys()].sort()) {
    const bias = biasByPair.get(key)!;
    if (bias >= BIAS_WARN_LOW && bias <= BIAS_WARN_HIGH) continue;
    // Only a pair the ladder would price from is asked to justify its seed: below
    // that count the clamped correction already carries the drift, and one or two
    // runs cannot separate a stale seed from a mis-tiered change.
    if ((runBuckets.get(key) ?? []).length < MIN_OBSERVED_RUNS) continue;
    const [flowName, tier] = key.split('\u0000');
    const direction = bias > 1 ? 'over' : 'under';
    sortedWarnings.push({
      code: 'stale-profile',
      message: `Flow "${flowName}" at tier "${tier}" runs ${direction} its profile (bias ${bias}) — re-groom the tier judgment or reseed the profile.`,
      details: { flow: flowName, tier, direction, bias },
    });
  }
  const priceBySlug = new Map<string, ChangePrice>();
  if (input.flows) {
    for (const slug of sortedSlugs) {
      const price = priceChange(changeStates.get(slug)?.epic, input.flows, runBuckets, storeBuckets, biasByPair, perChunkBuckets);
      if (price) priceBySlug.set(slug, price);
    }
  }

  const actualsBySlug = new Map<string, ActualRun[]>();
  for (const slug of sortedSlugs) {
    actualsBySlug.set(slug, parseActuals(changeStates.get(slug)?.epic?.meta.actuals));
  }

  const toMirrorChange = (slug: string): MirrorChange => {
    const state = changeStates.get(slug);
    const actuals = actualsBySlug.get(slug) ?? [];
    const change: MirrorChange = {
      id: idBySlug.get(slug) ?? slug,
      slug,
      title: state?.title ?? slug,
      status: state?.status ?? 'unknown',
      blockers: blockersBySlug.get(slug) ?? [],
      group: groupBySlug.get(slug) ?? '?',
      gaps: gapsBySlug.get(slug) ?? [],
      missing: missingBySlug.get(slug) ?? [],
      // Filled in by the final per-change warning pass below, after the
      // sprint rows exist (closable-sprint needs them). Kept empty here.
      warnings: [],
      archived: state?.archived ?? false,
      actuals,
      actualsTotal: Math.round(actuals.reduce((sum, run) => sum + run.hours, 0) * 100) / 100,
      ...priceBySlug.get(slug),
    };
    const priority = ownPriority(state);
    if (priority !== undefined) change.priority = priority;
    const source = inputChangeBySlug.get(slug);
    const plan = planState(source);
    if (plan !== undefined) change.planState = plan;
    if (source?.hasTaskPlan === true && source.taskCount !== undefined && source.tasksDone !== undefined) {
      change.taskCount = source.taskCount;
      change.tasksDone = source.tasksDone;
    }
    return change;
  };

  const sprintRows: MirrorSprint[] = sprints.map((sprint) => {
    const ordered = orderChangesForStack(sprint.changes, depsBySlug, changeStates, blockersBySlug, cycleMembers);
    const changes = ordered.map((slug) => toMirrorChange(slug));
    const row: MirrorSprint = {
      slug: sprint.artifact.slug,
      title: sprint.artifact.title,
      status: sprint.status,
      startDate: sprint.startDate,
      endDate: sprint.endDate,
      changes,
      complete: changes.length > 0 && changes.every((item) => isSatisfied(item.status)),
      missing: missingForOwner(sprint.artifact),
    };
    if (input.flows) {
      let total = 0;
      let unpriced = 0;
      for (const item of changes) {
        if (isSatisfied(item.status)) continue;
        if (item.flowEstimate === undefined) unpriced += 1;
        else total += item.flowEstimate;
      }
      row.flowTotal = total;
      row.unpricedPending = unpriced;
    }
    return row;
  });
  for (const sprint of sprintRows) {
    if (sprint.status === 'closed') continue;
    if (!sprint.complete) continue;
    sortedWarnings.push({
      code: 'closable-sprint',
      message: `Sprint "${sprint.slug}" has no pending changes and can be closed.`,
      details: { sprint: sprint.slug },
    });
  }
  const finalWarnings = sortWarnings(sortedWarnings);
  const finalWarningCodesByChange = new Map<string, WarningCode[]>();
  for (const warning of finalWarnings) {
    const change = typeof warning.details?.change === 'string' ? warning.details.change : undefined;
    if (!change) continue;
    const codes = finalWarningCodesByChange.get(change) ?? [];
    codes.push(warning.code);
    finalWarningCodesByChange.set(change, codes);
  }
  for (const sprint of sprintRows) {
    sprint.changes = sprint.changes.map((item) => ({
      ...item,
      warnings: finalWarningCodesByChange.get(item.slug) ?? item.warnings,
    }));
  }

  const ungrouped = orderChangesForStack(
    [...changeStates.keys()].filter((slug) => !scheduled.has(slug)).sort((a, b) => a.localeCompare(b)),
    depsBySlug,
    changeStates,
    blockersBySlug,
    cycleMembers,
  ).map((slug) => {
    const item = toMirrorChange(slug);
    return { ...item, warnings: finalWarningCodesByChange.get(slug) ?? item.warnings };
  });

  return {
    sprints: sprintRows,
    ungrouped,
    warnings: finalWarnings,
    next: chooseNext(sprintRows, depsBySlug),
  };
}

export function filterMirrorGaps(board: MirrorBoard): MirrorBoard {
  return {
    sprints: board.sprints.map((sprint) => ({
      ...sprint,
      changes: sprint.changes.filter(hasGapSignal),
    })),
    ungrouped: board.ungrouped.filter(hasGapSignal),
    warnings: board.warnings,
    next: board.next,
  };
}

export function filterMirrorArchived(board: MirrorBoard): MirrorBoard {
  return {
    sprints: board.sprints,
    ungrouped: board.ungrouped.filter((change) => !change.archived),
    warnings: board.warnings,
    next: board.next,
  };
}

export interface SprintSummary {
  id: string;
  slug: string;
  title: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  changes: string[];
}

/** Sprint-plan listing in the same order the board uses: start date, undated last, then slug. */
export function summarizeSprints(artifacts: MirrorArtifact[]): SprintSummary[] {
  const plans = sortArtifacts(artifacts).map(toSprintPlan);
  plans.sort(compareSprints);
  return plans.map((plan) => ({
    id: plan.artifact.id,
    slug: plan.artifact.slug,
    title: plan.artifact.title,
    status: plan.status,
    startDate: plan.startDate,
    endDate: plan.endDate,
    changes: plan.changes,
  }));
}

/** One recorded run against a change: the Flow that ran it and the Flow Hours it took. */
export interface ActualRun {
  flow: string;
  hours: number;
}

/**
 * Read an epic meta's `actuals` list, dropping malformed entries. Stored
 * entries are validated at write time by the epic schema; this guard keeps
 * hand-edited or legacy artifacts from breaking the render.
 */
export function parseActuals(value: unknown): ActualRun[] {
  if (!Array.isArray(value)) return [];
  const runs: ActualRun[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.flow !== 'string' || record.flow.length === 0) continue;
    if (typeof record.hours !== 'number' || !Number.isFinite(record.hours) || record.hours < 0) continue;
    runs.push({ flow: record.flow, hours: record.hours });
  }
  return runs;
}

/**
 * Minimum recorded runs per (Flow, Tier) pair before observation outranks the
 * config seed. Fixed in code, like the Size Tier scale: a configurable
 * threshold would let two projects disagree about what "enough evidence"
 * means and would make a price depend on config read order.
 */
const MIN_OBSERVED_RUNS = 3;

const RUNG_SEED = 'config-seed';
const RUNG_OBSERVED = 'observed';
const RUNG_CROSS_PROJECT = 'cross-project';
/**
 * The top rung: a change whose plan exists is priced from that plan's chunk
 * count, not from its Size Tier. Measured over 69 recorded runs on one board,
 * the tier correlated 0.32 with the hours a change actually took while its
 * open task count — which the chunk count is derived from, two tasks per chunk
 * — correlated 0.68; the tier's whole price range (1.15–4.47 h) sat below half
 * the observed range (0.56–16.6 h), so no calibration of a tier price could
 * have expressed a 16-hour change. The tier ladder stays below this rung for
 * every change that has not been planned yet.
 */
const RUNG_PLANNED = 'planned';

/**
 * Bounds for the bias correction and its warning band. The applied correction
 * clamps to [BIAS_CLAMP_MIN, BIAS_CLAMP_MAX] so one pathological run cannot
 * reprice a tier without limit; the reported bias stays unclamped, and a bias
 * outside [BIAS_WARN_LOW, BIAS_WARN_HIGH] raises `stale-profile` once the pair
 * holds MIN_OBSERVED_RUNS. Constants in code, like the sample threshold, so two
 * boards cannot disagree.
 */
const BIAS_CLAMP_MIN = 0.5;
const BIAS_CLAMP_MAX = 2;
const BIAS_WARN_LOW = 1 / 1.5;
const BIAS_WARN_HIGH = 1.5;

/**
 * Bias per (Flow, Tier) pair: the median ratio of recorded runs over the seed
 * declared for that pair, recomputed on render. The reference is the seed at
 * every rung — measuring an observed pair against its own median would divide
 * a set of runs by itself and report parity for every pair that has enough
 * evidence to prove its seed wrong. A pair whose Flow declares no seed, or
 * seeds it at zero, yields no ratio and no bias.
 */
function deriveBias(runBuckets: Map<string, number[]>, flows: FlowsConfig): Map<string, number> {
  const biasByPair = new Map<string, number>();
  for (const [key, runs] of runBuckets) {
    if (runs.length === 0) continue;
    const [flowName, tier] = key.split('\u0000');
    const reference = flows.profiles[flowName!]?.[tier as SizeTier];
    if (reference === undefined || reference === 0) continue;
    biasByPair.set(key, median(runs.map((run) => run / reference))!);
  }
  return biasByPair;
}

function clampBias(bias: number): number {
  return Math.min(BIAS_CLAMP_MAX, Math.max(BIAS_CLAMP_MIN, bias));
}

interface ChangePrice {
  flowEstimate: number;
  humanEstimate: number;
  rung: string;
  bias?: number;
  /** The plan's chunk count, when the price was derived from it. */
  chunks?: number;
}

/** Median of `values`, rounded to two decimals; undefined for an empty list. */
function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round(value * 100) / 100;
}

/**
 * Bucket every recorded run by its (Flow, Tier) pair. Attribution is strict:
 * a run counts toward the Flow named on the run, at the tier of the epic
 * carrying it — a change delivered by two Flows contributes one run to each.
 */
function bucketRuns(changeStates: Map<string, ChangeState>): Map<string, number[]> {
  const buckets = new Map<string, number[]>();
  for (const state of changeStates.values()) {
    const tier = state.epic?.meta.tier;
    if (typeof tier !== 'string' || !(SIZE_TIERS as readonly string[]).includes(tier)) continue;
    for (const run of parseActuals(state.epic?.meta.actuals)) {
      const key = `${run.flow}\u0000${tier}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(run.hours);
      buckets.set(key, bucket);
    }
  }
  return buckets;
}

/**
 * Hours per chunk, bucketed by Flow alone: the chunk count already carries the
 * change's size, so splitting these by tier would only thin the evidence. Only
 * runs whose epic recorded the chunk count its plan produced contribute.
 */
function bucketPerChunk(changeStates: Map<string, ChangeState>): Map<string, number[]> {
  const buckets = new Map<string, number[]>();
  for (const state of changeStates.values()) {
    const chunks = state.epic?.meta.chunks;
    if (typeof chunks !== 'number' || !Number.isFinite(chunks) || chunks <= 0) continue;
    for (const run of parseActuals(state.epic?.meta.actuals)) {
      const bucket = buckets.get(run.flow) ?? [];
      bucket.push(run.hours / chunks);
      buckets.set(run.flow, bucket);
    }
  }
  return buckets;
}

/**
 * Bucket cross-project store runs by the same (Flow, Tier) key the repo runs
 * use, so the ladder can weigh both evidence pools per pair.
 */
function bucketStoreRuns(storeRuns: StoreRun[]): Map<string, number[]> {
  const buckets = new Map<string, number[]>();
  for (const run of storeRuns) {
    const key = `${run.flow}\u0000${run.tier}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(run.hours);
    buckets.set(key, bucket);
  }
  return buckets;
}

/**
 * Price one change down the ladder, independently per (Flow, Tier) pair: the
 * median of this workspace's recorded runs once their count reaches
 * MIN_OBSERVED_RUNS; otherwise, when the workspace opts in, the median of the
 * cross-project store's runs at the same threshold; otherwise the config seed
 * for the change's Flow — the epic's `flow` when set, otherwise the workspace
 * default. Unpriced (undefined) when the epic has no usable tier, or the Flow
 * has neither a seed nor enough runs.
 */
function priceChange(
  epic: MirrorArtifact | undefined,
  flows: FlowsConfig,
  runBuckets: Map<string, number[]>,
  storeBuckets: Map<string, number[]>,
  biasByPair: Map<string, number>,
  perChunkBuckets: Map<string, number[]> = new Map(),
): ChangePrice | undefined {
  if (!epic) return undefined;
  const tier = epic.meta.tier;
  if (typeof tier !== 'string' || !(SIZE_TIERS as readonly string[]).includes(tier)) return undefined;
  const flow = epic.meta.flow;
  if (flow !== undefined && typeof flow !== 'string') return undefined;
  const flowName = (flow as string | undefined) ?? flows.default;

  // Top rung: this change has a plan, and the workspace has enough runs to know
  // what one chunk costs. No bias correction — the per-chunk median IS the
  // observed evidence, the same reason an observed tier price is not corrected.
  const chunks = epic.meta.chunks;
  if (typeof chunks === 'number' && Number.isFinite(chunks) && chunks > 0) {
    const perChunk = perChunkBuckets.get(flowName) ?? [];
    if (perChunk.length >= MIN_OBSERVED_RUNS) {
      return {
        flowEstimate: Math.round(median(perChunk)! * chunks * 100) / 100,
        humanEstimate: flows.human[tier as SizeTier],
        rung: RUNG_PLANNED,
        chunks,
      };
    }
  }

  const pairKey = `${flowName}\u0000${tier}`;
  const runs = runBuckets.get(pairKey) ?? [];
  let flowEstimate: number;
  let rung: string;
  if (runs.length >= MIN_OBSERVED_RUNS) {
    // the length guard above makes the median defined
    flowEstimate = median(runs)!;
    rung = RUNG_OBSERVED;
  } else if (flows.crossProject) {
    const storeRuns = storeBuckets.get(pairKey) ?? [];
    if (storeRuns.length >= MIN_OBSERVED_RUNS) {
      flowEstimate = median(storeRuns)!;
      rung = RUNG_CROSS_PROJECT;
    } else {
      const profile = flows.profiles[flowName];
      if (!profile) return undefined;
      flowEstimate = profile[tier as SizeTier];
      rung = RUNG_SEED;
    }
  } else {
    const profile = flows.profiles[flowName];
    if (!profile) return undefined;
    flowEstimate = profile[tier as SizeTier];
    rung = RUNG_SEED;
  }
  const price: ChangePrice = {
    flowEstimate,
    humanEstimate: flows.human[tier as SizeTier],
    rung,
  };
  const bias = biasByPair.get(pairKey);
  if (bias !== undefined) {
    price.bias = bias;
    // bias corrects prices not derived from observed runs; an observed price
    // — this workspace's or the cross-project store's — is already the median
    // of those runs and must not be corrected by a residual
    if (rung === RUNG_SEED) {
      price.flowEstimate = Math.round(flowEstimate * clampBias(bias) * 100) / 100;
    }
  }
  return price;
}

function sortArtifacts(artifacts: MirrorArtifact[]): MirrorArtifact[] {
  const copy = [...artifacts];
  copy.sort((a, b) => {
    const bySlug = a.slug.localeCompare(b.slug);
    if (bySlug !== 0) return bySlug;
    return a.id.localeCompare(b.id);
  });
  return copy;
}

function statusFromMeta(meta: Record<string, unknown>): DeliveryStatus {
  if (typeof meta.status === 'string' && STATUS_VALUES[meta.status as DeliveryStatus]) {
    return meta.status as DeliveryStatus;
  }
  return 'unknown';
}

/**
 * Manual override for a known change is intentionally narrower than
 * statusFromMeta's orphan-epic fallback: only blocked/paused are subjective
 * states with no filesystem signal, so only they can override a derived status.
 */
function statusOverride(meta: Record<string, unknown>): DeliveryStatus | undefined {
  return meta.status === 'blocked' || meta.status === 'paused' ? meta.status : undefined;
}

function toSprintPlan(artifact: MirrorArtifact): SprintPlan {
  const start = normalizeDateField(artifact.meta.startDate);
  return {
    artifact,
    order: 0,
    parsedStart: start.sortKey,
    changes: uniqueStrings(artifact.meta.changes),
    status: typeof artifact.meta.status === 'string' ? artifact.meta.status : 'planned',
    startDate: start.value,
    endDate: normalizeDateField(artifact.meta.endDate).value,
  };
}

function normalizeDateField(value: unknown): { sortKey: number; value: string | null } {
  if (typeof value !== 'string') return { sortKey: Number.POSITIVE_INFINITY, value: null };
  const trimmed = value.trim();
  if (trimmed.length === 0) return { sortKey: Number.POSITIVE_INFINITY, value: null };
  if (!ISO_DATE_PREFIX.test(trimmed)) return { sortKey: Number.POSITIVE_INFINITY, value: trimmed };
  const time = new Date(trimmed).getTime();
  if (!Number.isFinite(time)) return { sortKey: Number.POSITIVE_INFINITY, value: trimmed };
  return { sortKey: time, value: trimmed };
}

function compareSprints(a: SprintPlan, b: SprintPlan): number {
  const byDate = a.parsedStart - b.parsedStart;
  if (!Number.isNaN(byDate) && byDate !== 0) return byDate;
  return a.artifact.slug.localeCompare(b.artifact.slug);
}

function uniqueStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function gapsFromMeta(value: unknown): MirrorGap[] {
  if (!Array.isArray(value)) return [];
  const gaps: MirrorGap[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.flag !== 'string' || record.flag.length === 0) continue;
    const gap: MirrorGap = { flag: record.flag };
    if (typeof record.note === 'string') gap.note = record.note;
    gaps.push(gap);
  }
  return gaps;
}

const ID_HEX_LEN = 4;
const ID_HEX_LEN_MAX = 40;

function sha1Hex(value: string): string {
  return createHash('sha1').update(value).digest('hex');
}

/**
 * Deterministic id per slug: `c` + sha1(slug) hex prefix. Stable across board
 * membership changes since it depends only on the slug itself, not position.
 * On a same-length collision, only the colliding slugs get one more hex char,
 * checked again; bounded by sha1's 40-hex-char length like findCycleMembers'
 * step cap bounds its walk.
 */
function assignChangeIds(slugs: string[]): Map<string, string> {
  const fullHashBySlug = new Map(slugs.map((slug) => [slug, sha1Hex(slug)]));
  const hexLenBySlug = new Map(slugs.map((slug) => [slug, ID_HEX_LEN]));
  let colliding = new Set(slugs);
  let steps = 0;
  const maxSteps = ID_HEX_LEN_MAX - ID_HEX_LEN + slugs.length + 10;

  while (colliding.size > 1 && steps < maxSteps) {
    steps += 1;
    const slugsByCode = new Map<string, string[]>();
    for (const slug of colliding) {
      const code = fullHashBySlug.get(slug)!.slice(0, hexLenBySlug.get(slug)!);
      const group = slugsByCode.get(code);
      if (group) group.push(slug);
      else slugsByCode.set(code, [slug]);
    }
    const next = new Set<string>();
    for (const group of slugsByCode.values()) {
      if (group.length < 2) continue;
      for (const slug of group) {
        const len = hexLenBySlug.get(slug)!;
        if (len >= ID_HEX_LEN_MAX) continue;
        hexLenBySlug.set(slug, len + 1);
        next.add(slug);
      }
    }
    colliding = next;
  }

  return new Map(slugs.map((slug) => [slug, `c${fullHashBySlug.get(slug)!.slice(0, hexLenBySlug.get(slug)!)}`]));
}

function findCycleMembers(
  slugs: string[],
  depsBySlug: Map<string, string[]>,
  knownSlugs: Set<string>,
): Set<string> {
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const stackIndex = new Map<string, number>();
  const members = new Set<string>();
  let steps = 0;
  const maxSteps = Math.max(100, slugs.length * slugs.length + slugs.length);

  const visit = (slug: string): void => {
    if (state.get(slug) === 'done') return;
    if (steps > maxSteps) {
      for (const item of stack) members.add(item);
      return;
    }
    steps += 1;
    state.set(slug, 'visiting');
    stackIndex.set(slug, stack.length);
    stack.push(slug);
    for (const dep of [...(depsBySlug.get(slug) ?? [])].sort()) {
      if (!knownSlugs.has(dep)) continue;
      const depState = state.get(dep);
      if (depState === 'visiting') {
        const start = stackIndex.get(dep) ?? 0;
        for (const item of stack.slice(start)) members.add(item);
        continue;
      }
      visit(dep);
    }
    stack.pop();
    stackIndex.delete(slug);
    state.set(slug, 'done');
  };

  for (const slug of slugs) visit(slug);
  return members;
}

function isUnavailable(status: DeliveryStatus | undefined): boolean {
  return status === 'blocked' || status === 'paused';
}

function unavailableChanges(states: Map<string, ChangeState>, depsBySlug: Map<string, string[]>): Set<string> {
  const dependents = new Map<string, string[]>();
  for (const [slug, deps] of depsBySlug) {
    for (const dep of deps) {
      const items = dependents.get(dep) ?? [];
      items.push(slug);
      dependents.set(dep, items);
    }
  }
  const pending = [...states.values()].filter((state) => isUnavailable(state.status)).map((state) => state.slug);
  const unavailable = new Set(pending);
  for (let i = 0; i < pending.length; i += 1) {
    for (const slug of dependents.get(pending[i]!) ?? []) {
      if (unavailable.has(slug) || isSatisfied(states.get(slug)?.status)) continue;
      unavailable.add(slug);
      pending.push(slug);
    }
  }
  return unavailable;
}

function blockersFor(
  slug: string,
  depsBySlug: Map<string, string[]>,
  knownSlugs: Set<string>,
  states: Map<string, ChangeState>,
  scheduleBySlug: Map<string, number>,
  cycleMembers: Set<string>,
  cycleReach: Map<string, boolean>,
  unavailable: Set<string>,
): string[] {
  const blockers = new Set<string>();
  if (cycleMembers.has(slug)) blockers.add('dep-cycle');
  const currentSchedule = scheduleBySlug.get(slug);
  for (const dep of depsBySlug.get(slug) ?? []) {
    if (!knownSlugs.has(dep)) {
      blockers.add(dep);
      continue;
    }
    if (unavailable.has(dep) || leadsToCycle(dep, depsBySlug, knownSlugs, cycleMembers, cycleReach, new Set())) {
      blockers.add(dep);
      continue;
    }
    const depStatus = states.get(dep)?.status;
    if (isSatisfied(depStatus)) continue;
    const depSchedule = scheduleBySlug.get(dep);
    if (currentSchedule !== undefined && depSchedule !== undefined && depSchedule <= currentSchedule) continue;
    blockers.add(dep);
  }
  return [...blockers].sort();
}

/** A stored priority when valid on a live epic. Hand-edited junk and retired epics read as unset. */
function ownPriority(state: ChangeState | undefined): Priority | undefined {
  if (state?.epic?.deletedAt) return undefined;
  const value = state?.epic?.meta.priority;
  return typeof value === 'string' && (PRIORITIES as readonly string[]).includes(value)
    ? (value as Priority)
    : undefined;
}

function priorityRank(state: ChangeState | undefined): number {
  const priority = ownPriority(state);
  return priority === undefined ? Number.POSITIVE_INFINITY : PRIORITIES.indexOf(priority);
}

/** Relational on purpose: Infinity - Infinity is NaN. */
function compareRanks(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Band 0: unsatisfied, neither blocked nor paused, no blocker, no unfinished dependency among `deps` (caller passes in-scope ones). */
function isStackReady(
  status: DeliveryStatus | undefined,
  blockers: string[],
  deps: string[],
  unfinished: (dep: string) => boolean,
): boolean {
  if (isSatisfied(status) || isUnavailable(status) || blockers.length > 0) return false;
  return !deps.some(unfinished);
}

/**
 * Stack order for one scope (a sprint's change list, or the ungrouped list),
 * replacing stored order. Four readiness bands: 0 ready, 1 waiting on an
 * unfinished same-scope dependency, 2 blocked or paused, 3 satisfied. Within
 * bands 0-2 an unfinished dependent lifts its prerequisites to the dependent's
 * effective priority, propagated dependents-first over the cycle-free
 * intra-scope dep edges; satisfied, paused, blocked, and cycle members never
 * propagate or receive. Rows order by (effective priority, in-progress first,
 * own priority, scope position). A band boundary always outranks a dependency
 * edge: nothing crosses a band to reach a prerequisite.
 */
function orderChangesForStack(
  slugs: string[],
  depsBySlug: Map<string, string[]>,
  changeStates: Map<string, ChangeState>,
  blockersBySlug: Map<string, string[]>,
  cycleMembers: Set<string>,
): string[] {
  const position = new Map(slugs.map((slug, index) => [slug, index]));
  const scopeDeps = (slug: string): string[] =>
    (depsBySlug.get(slug) ?? []).filter((dep) => position.has(dep));
  const bandOf = (slug: string): number => {
    const status = changeStates.get(slug)?.status;
    if (isSatisfied(status)) return 3;
    if (
      isStackReady(
        status,
        blockersBySlug.get(slug) ?? [],
        scopeDeps(slug),
        (dep) => !isSatisfied(changeStates.get(dep)?.status),
      )
    ) {
      return 0;
    }
    if (isUnavailable(status) || (blockersBySlug.get(slug) ?? []).length > 0) return 2;
    return 1;
  };

  const effective = new Map(slugs.map((slug) => [slug, priorityRank(changeStates.get(slug))]));
  const edges = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const slug of slugs) {
    const free = scopeDeps(slug).filter((dep) => !cycleMembers.has(dep));
    edges.set(slug, free);
    inDegree.set(slug, free.length);
    for (const dep of free) {
      const items = dependents.get(dep);
      if (items) items.push(slug);
      else dependents.set(dep, [slug]);
    }
  }
  const settled: string[] = [];
  const queue = slugs.filter((slug) => inDegree.get(slug) === 0);
  for (let at = 0; at < queue.length; at += 1) {
    const slug = queue[at]!;
    settled.push(slug);
    for (const dependent of dependents.get(slug) ?? []) {
      const left = inDegree.get(dependent)! - 1;
      inDegree.set(dependent, left);
      if (left === 0) queue.push(dependent);
    }
  }
  for (let at = settled.length - 1; at >= 0; at -= 1) {
    const slug = settled[at]!;
    if (cycleMembers.has(slug)) continue;
    const status = changeStates.get(slug)?.status;
    if (isSatisfied(status) || isUnavailable(status)) continue;
    for (const dep of edges.get(slug) ?? []) {
      if (compareRanks(effective.get(slug)!, effective.get(dep)!) < 0) {
        effective.set(dep, effective.get(slug)!);
      }
    }
  }

  const ahead = (a: string, b: string): number => {
    const byEffective = compareRanks(effective.get(a)!, effective.get(b)!);
    if (byEffective !== 0) return byEffective;
    const aRunning = changeStates.get(a)?.status === 'in-progress' ? 0 : 1;
    const bRunning = changeStates.get(b)?.status === 'in-progress' ? 0 : 1;
    if (aRunning !== bRunning) return aRunning - bRunning;
    const byOwn = compareRanks(priorityRank(changeStates.get(a)), priorityRank(changeStates.get(b)));
    if (byOwn !== 0) return byOwn;
    return compareRanks(position.get(a)!, position.get(b)!);
  };
  const byOwnThenPosition = (a: string, b: string): number => {
    const byOwn = compareRanks(priorityRank(changeStates.get(a)), priorityRank(changeStates.get(b)));
    if (byOwn !== 0) return byOwn;
    return compareRanks(position.get(a)!, position.get(b)!);
  };

  const bands: string[][] = [[], [], [], []];
  for (const slug of slugs) bands[bandOf(slug)]!.push(slug);
  const place = (members: string[]): string[] => {
    const waiting = new Map<string, string[]>();
    const remaining = new Map(members.map((slug) => [slug, 0]));
    for (const slug of members) {
      for (const dep of edges.get(slug) ?? []) {
        if (!remaining.has(dep)) continue;
        remaining.set(slug, remaining.get(slug)! + 1);
        const items = waiting.get(dep);
        if (items) items.push(slug);
        else waiting.set(dep, [slug]);
      }
    }
    const ready = members.filter((slug) => remaining.get(slug) === 0);
    const order: string[] = [];
    while (ready.length > 0) {
      ready.sort(ahead);
      const slug = ready.shift()!;
      order.push(slug);
      for (const dependent of waiting.get(slug) ?? []) {
        const left = remaining.get(dependent)! - 1;
        remaining.set(dependent, left);
        if (left === 0) ready.push(dependent);
      }
    }
    return order;
  };
  const cycleSlugs = bands[2]!.filter((slug) => cycleMembers.has(slug));
  const placed = new Set(cycleSlugs);
  // Band 0 rows have no unfinished same-scope dep and cycle members always
  // carry a blocker, so the band holds no internal edges: one sort by the row
  // key equals a topo placement, without re-sorting per removal.
  return [
    ...[...bands[0]!].sort(ahead),
    ...place(bands[1]!),
    ...place(bands[2]!.filter((slug) => !placed.has(slug))),
    ...cycleSlugs.sort(byOwnThenPosition),
    ...bands[3]!.sort(byOwnThenPosition),
  ];
}

function leadsToCycle(
  slug: string,
  depsBySlug: Map<string, string[]>,
  knownSlugs: Set<string>,
  cycleMembers: Set<string>,
  memo: Map<string, boolean>,
  seen: Set<string>,
): boolean {
  const cached = memo.get(slug);
  if (cached !== undefined) return cached;
  if (cycleMembers.has(slug)) {
    memo.set(slug, true);
    return true;
  }
  if (seen.has(slug)) return false;
  seen.add(slug);
  for (const dep of depsBySlug.get(slug) ?? []) {
    if (!knownSlugs.has(dep)) continue;
    if (leadsToCycle(dep, depsBySlug, knownSlugs, cycleMembers, memo, seen)) {
      memo.set(slug, true);
      seen.delete(slug);
      return true;
    }
  }
  seen.delete(slug);
  memo.set(slug, false);
  return false;
}

function sortWarnings(warnings: MirrorWarning[]): MirrorWarning[] {
  const copy = [...warnings];
  copy.sort((a, b) => {
    const byCode = WARNING_ORDER[a.code] - WARNING_ORDER[b.code];
    if (byCode !== 0) return byCode;
    const aDetail = warningSortKey(a);
    const bDetail = warningSortKey(b);
    return aDetail.localeCompare(bDetail);
  });
  return copy;
}

function warningSortKey(warning: MirrorWarning): string {
  const details = warning.details ?? {};
  const change = typeof details.change === 'string' ? details.change : '';
  const sprint = typeof details.sprint === 'string' ? details.sprint : '';
  const dep = typeof details.dep === 'string' ? details.dep : '';
  return `${change}\u0000${sprint}\u0000${dep}\u0000${warning.message}`;
}

function chooseNext(sprints: MirrorSprint[], depsBySlug: Map<string, string[]>): MirrorNext | null {
  const active = sprints.filter((sprint) => sprint.status === 'active');
  const candidates = active.length > 0 ? active : sprints.filter((sprint) => sprint.status === 'planned');
  const source = active.length > 0 ? 'active sprint' : 'planned sprint';
  for (const sprint of candidates) {
    const inScope = new Set(sprint.changes.map((row) => row.slug));
    const statusBySlug = new Map(sprint.changes.map((row) => [row.slug, row.status]));
    for (const row of sprint.changes) {
      const deps = (depsBySlug.get(row.slug) ?? []).filter((dep) => inScope.has(dep));
      if (!isStackReady(row.status, row.blockers, deps, (dep) => !isSatisfied(statusBySlug.get(dep)))) continue;
      return {
        change: row.slug,
        sprint: sprint.slug,
        reason: `first pending unblocked change in ${source}`,
      };
    }
  }
  return null;
}

function hasGapSignal(change: MirrorChange): boolean {
  if (change.gaps.length > 0) return true;
  if (change.missing.length > 0) return true;
  return change.blockers.length > 0;
}
