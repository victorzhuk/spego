import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ArtifactEngine } from '../src/artifacts/engine.js';
import { initWorkspace } from '../src/workspace/init.js';
import { storeRunsPath } from '../src/workspace/paths.js';
import { makeTempProject } from './helpers.js';
import { expectCliFailure, spawnCli } from './_cli-helpers.js';
import { readArtifactFile, renderArtifactFile } from '../src/artifacts/storage.js';
import type { ArtifactFrontmatter } from '../src/artifacts/types.js';
import type { ArtifactRecord } from '../src/artifacts/types.js';
import type { CommandMeta } from '../src/command-meta/registry.js';
import type { MirrorBoard } from '../src/delivery/mirror.js';

const ESC = String.fromCharCode(27);
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');

/** Strip ANSI escape codes so `.length` reflects visible width, not escape bytes. */
function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, '');
}

/** Every panel body line must share the first panel rail's stripped width. */
function expectRailsAligned(stdout: string): void {
  const lines = stdout.split('\n');
  const rail = lines.find((line) => stripAnsi(line).startsWith('╭─'))!;
  for (const line of lines) {
    if (stripAnsi(line).endsWith('│')) {
      expect(stripAnsi(line).length).toBe(stripAnsi(rail).length);
    }
  }
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

async function setupProject(): Promise<string> {
  const { root, cleanup } = await makeTempProject();
  cleanups.push(cleanup);
  await initWorkspace({ projectRoot: root, agents: ['claude'] });
  return root;
}

async function setupOpenSpecWorkspace(): Promise<string> {
  const root = await setupProject();
  await fs.mkdir(path.join(root, 'openspec'), { recursive: true });
  await fs.writeFile(path.join(root, 'openspec', 'config.yaml'), '', 'utf8');
  return root;
}

async function writeOpenSpecChange(
  root: string,
  changeName: string,
  opts: { tasks?: string; archived?: boolean } = {},
): Promise<void> {
  if (path.basename(changeName) !== changeName) throw new Error(`unsafe fixture name: ${changeName}`);
  const changeDir = path.join(root, 'openspec', 'changes', changeName);
  await fs.mkdir(changeDir, { recursive: true });
  const archived = opts.archived ? 'archived: true\n' : '';
  await fs.writeFile(path.join(changeDir, '.openspec.yaml'), `schema: spec-driven\n${archived}`, 'utf8');
  await fs.writeFile(path.join(changeDir, 'proposal.md'), `# ${changeName}\n`, 'utf8');
  if (opts.tasks !== undefined) await fs.writeFile(path.join(changeDir, 'tasks.md'), opts.tasks, 'utf8');
}

async function withEngine<T>(root: string, fn: (engine: ArtifactEngine) => Promise<T>): Promise<T> {
  const engine = await ArtifactEngine.open({ projectRoot: root });
  try {
    return await fn(engine);
  } finally {
    engine.close();
  }
}

async function createArtifact(
  root: string,
  type: string,
  title: string,
  meta: Record<string, unknown> = {},
): Promise<ArtifactRecord> {
  return withEngine(root, (engine) => engine.create({ type, title, body: '', meta }));
}

async function createChangeEpic(
  root: string,
  changeName: string,
  opts: { tasks?: string; meta?: Record<string, unknown> } = {},
): Promise<ArtifactRecord> {
  await writeOpenSpecChange(root, changeName, { tasks: opts.tasks });
  return withEngine(root, (engine) =>
    engine.create({
      type: 'epic',
      title: changeName,
      slug: changeName,
      body: '',
      meta: opts.meta ?? {},
    }),
  );
}

async function setupBoardFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  const prd = await createArtifact(root, 'prd', 'Auth PRD');
  await createChangeEpic(root, 'add-api', {
    tasks: '- [x] design\n- [x] build\n',
    meta: { requires: ['prd'], links: [prd.frontmatter.id] },
  });
  await createChangeEpic(root, 'add-ui', {
    tasks: '- [ ] build UI\n',
    meta: {
      deps: ['add-api'],
      requires: ['api'],
      gaps: [{ flag: 'api-contract', note: 'API artifact missing' }],
    },
  });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-01-14',
    changes: ['add-api', 'add-ui'],
  });
  return root;
}

async function setupWaveFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'wave-a', { tasks: '- [ ] todo\n', meta: { track: 'storage' } });
  await createChangeEpic(root, 'wave-b', { tasks: '- [ ] todo\n', meta: { track: 'storage' } });
  await createChangeEpic(root, 'wave-c', {
    tasks: '- [ ] todo\n',
    meta: { deps: ['wave-a'], track: 'ui' },
  });
  return root;
}

/**
 * `add-api`/`add-ui` are both scheduled into the same sprint, so an
 * intra-sprint dep never dims a row (`blockersFor` skips a dep scheduled at
 * or before the subject). Depending on a dangling `ghost` change instead
 * gives every row a real blocker regardless of scheduling, so this fixture
 * exercises strikethrough (satisfied) and dim (blocked-only) side by side.
 */
async function setupStyledPanelFixture(sprintTitle = 'Sprint 1'): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'ship-api', {
    tasks: '- [x] design\n',
    meta: { deps: ['ghost'] },
  });
  await createChangeEpic(root, 'ship-ui', {
    tasks: '- [ ] build\n',
    meta: { deps: ['ghost'] },
  });
  await createArtifact(root, 'sprint-plan', sprintTitle, {
    status: 'active',
    changes: ['ship-api', 'ship-ui'],
  });
  return root;
}

/** Every change satisfied, so the sprint is `complete` and hidden by default — visible with dim chrome and struck rows only via `--closed`. */
async function setupFinishedPanelFixture(sprintTitle: string): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'ship-api', { tasks: '- [x] design\n' });
  await createChangeEpic(root, 'ship-ui', { tasks: '- [x] build\n' });
  await createArtifact(root, 'sprint-plan', sprintTitle, {
    status: 'active',
    changes: ['ship-api', 'ship-ui'],
  });
  return root;
}

/**
 * Two archived changes sit alongside a pending one in an active sprint. Archived
 * changes in a live sprint are satisfied history, not drift, so neither fires a
 * warning; the sprint stays visible because pending-c is still open.
 */
async function setupArchivedInSprintFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await writeOpenSpecChange(root, 'archived-a', { tasks: '- [x] done\n', archived: true });
  await writeOpenSpecChange(root, 'archived-b', { tasks: '- [x] done\n', archived: true });
  await createChangeEpic(root, 'pending-c', { tasks: '- [ ] todo\n' });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    changes: ['archived-a', 'archived-b', 'pending-c'],
  });
  return root;
}

async function artifactSnapshot(root: string): Promise<Record<string, number>> {
  const dir = path.join(root, '.spego', 'artifacts');
  const out: Record<string, number> = {};
  try {
    const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile()) {
        const full = path.join(entry.parentPath, entry.name);
        out[path.relative(root, full)] = (await fs.stat(full)).mtimeMs;
      }
    }
  } catch {
    // no artifacts dir yet
  }
  return out;
}

/**
 * Priced workspace: `flows` block in the config, two tiered changes (one with a
 * flow override), one untiered change, one satisfied change. Hand-computed
 * expectations: priced-a m → 2/16, priced-b s via opsx-apply → 2/6, sprint
 * total 4 over pending priced work with 1 pending unpriced.
 */
async function setupPricedBoardFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await fs.appendFile(
    path.join(root, '.spego', 'config.yaml'),
    [
      '',
      'flows:',
      '  default: zapply',
      '  profiles:',
      '    zapply:',
      '      xs: 0.5',
      '      s: 1',
      '      m: 2',
      '      l: 4',
      '      xl: 8',
      '    opsx-apply:',
      '      xs: 1',
      '      s: 2',
      '      m: 4',
      '      l: 8',
      '      xl: 16',
      '  human:',
      '    xs: 2',
      '    s: 6',
      '    m: 16',
      '    l: 40',
      '    xl: 80',
      '',
    ].join('\n'),
    'utf8',
  );
  await createChangeEpic(root, 'priced-a', { tasks: '- [ ] todo\n', meta: { tier: 'm' } });
  await createChangeEpic(root, 'priced-b', { tasks: '- [ ] todo\n', meta: { tier: 's', flow: 'opsx-apply' } });
  await createChangeEpic(root, 'untiered-c', { tasks: '- [ ] todo\n' });
  await createChangeEpic(root, 'done-d', { tasks: '- [x] done\n', meta: { tier: 'l' } });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    changes: ['priced-a', 'priced-b', 'untiered-c', 'done-d'],
  });
  return root;
}

/** Sprint 1 stores `plain` before `urgent`; stack order must lift `urgent` (p0) to the front. */
async function setupPriorityFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'urgent', { tasks: '- [ ] build\n', meta: { priority: 'p0' } });
  await createChangeEpic(root, 'plain', { tasks: '- [ ] build\n', meta: {} });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    changes: ['plain', 'urgent'],
  });
  return root;
}

/**
 * M21: stored shuffled so stack order must lift `flagged` (p0, gap) ahead of
 * `urgent` (p1), with `plain` (p3, missing prd) trailing. `flagged` and
 * `plain` carry gap signals, `urgent` none, so the gaps filter keeps two
 * rows whose relative order proves stack-order survivorship.
 */
async function setupGapsOrderFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'plain', { tasks: '- [ ] build\n', meta: { priority: 'p3', requires: ['prd'] } });
  await createChangeEpic(root, 'urgent', { tasks: '- [ ] build\n', meta: { priority: 'p1' } });
  await createChangeEpic(root, 'flagged', { tasks: '- [ ] build\n', meta: { priority: 'p0', gaps: [{ flag: 'api' }] } });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    changes: ['plain', 'urgent', 'flagged'],
  });
  return root;
}

/**
 * M15: parent depends on a dangling ghost change and child on parent, so the
 * sprint holds no ready row and `next` stays null.
 */
async function setupNoReadyRowFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'parent', { tasks: '- [ ] build\n', meta: { deps: ['ghost'] } });
  await createChangeEpic(root, 'child', { tasks: '- [ ] build\n', meta: { deps: ['parent'] } });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    changes: ['child', 'parent'],
  });
  return root;
}

/**
 * Alpha holds one paused change; beta and gamma are planned. Falling back to
 * planned sprints happens only while no sprint is active, and a planned
 * sprint without a ready row is skipped for the next one.
 */
async function setupPlannedFallbackFixture(alphaStatus: 'active' | 'planned'): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'paused-one', { tasks: '- [ ] build\n', meta: { status: 'paused' } });
  await createChangeEpic(root, 'planned-ready', { tasks: '- [ ] build\n' });
  await createChangeEpic(root, 'later', { tasks: '- [ ] build\n' });
  await createArtifact(root, 'sprint-plan', 'Alpha', { status: alphaStatus, changes: ['paused-one'] });
  await createArtifact(root, 'sprint-plan', 'Beta', { status: 'planned', changes: ['planned-ready'] });
  await createArtifact(root, 'sprint-plan', 'Gamma', { status: 'planned', changes: ['later'] });
  return root;
}

/** Six rows covering every priority level plus a blocked and a satisfied row, stored shuffled. */
async function setupPriorityColorFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'crit', { tasks: '- [ ] build\n', meta: { priority: 'p0' } });
  await createChangeEpic(root, 'high', { tasks: '- [ ] build\n', meta: { priority: 'p1' } });
  await createChangeEpic(root, 'mid', { tasks: '- [ ] build\n', meta: { priority: 'p2' } });
  await createChangeEpic(root, 'low', { tasks: '- [ ] build\n', meta: { priority: 'p3' } });
  await createChangeEpic(root, 'stuck', { tasks: '- [ ] build\n', meta: { priority: 'p1', deps: ['ghost'] } });
  await createChangeEpic(root, 'done-high', { tasks: '- [x] build\n', meta: { priority: 'p1' } });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    startDate: '2026-01-01',
    changes: ['low', 'done-high', 'crit', 'stuck', 'high', 'mid'],
  });
  return root;
}

/** All changes satisfied, so the finished sprint hides by default; `--closed` must keep its done rows struck with the pri cell readable. */
async function setupClosedPriorityFixture(): Promise<string> {
  const root = await setupOpenSpecWorkspace();
  await createChangeEpic(root, 'done-tier', { tasks: '- [x] build\n', meta: { priority: 'p1' } });
  await createChangeEpic(root, 'done-bare', { tasks: '- [x] build\n' });
  await createArtifact(root, 'sprint-plan', 'Sprint 1', {
    status: 'active',
    changes: ['done-tier', 'done-bare'],
  });
  return root;
}


/**
 * Ladder fixture: priced workspace plus three history changes with recorded
 * zapply runs at tier m ([2, 4, 6] → median 4, threshold met), so priced-a
 * resolves observed and priced-b (opsx-apply, no runs) stays on the seed.
 */
async function setupLadderBoardFixture(): Promise<string> {
  const root = await setupPricedBoardFixture();
  for (const [name, hours] of [['hist-1', 2], ['hist-2', 4], ['hist-3', 6]] as Array<[string, number]>) {
    await createChangeEpic(root, name, {
      tasks: '- [x] done\n',
      meta: { tier: 'm', actuals: [{ flow: 'zapply', hours }] },
    });
  }
  return root;
}


/**
 * Bias fixture: priced workspace plus two history changes — h1 tier m with one
 * zapply run of 5 (seed 2 → bias 2.5) and h2 tier l with one zapply run of 1
 * (seed 4 → bias 0.25) — so priced-a's seeded 2 corrects to 4 (clamped from 5)
 * while both pairs stay below the observation threshold and warn about nothing.
 */
async function setupBiasBoardFixture(): Promise<string> {
  const root = await setupPricedBoardFixture();
  await createChangeEpic(root, 'hist-m', {
    tasks: '- [x] done\n',
    meta: { tier: 'm', actuals: [{ flow: 'zapply', hours: 5 }] },
  });
  await createChangeEpic(root, 'hist-l', {
    tasks: '- [x] done\n',
    meta: { tier: 'l', actuals: [{ flow: 'zapply', hours: 1 }] },
  });
  return root;
}


/**
 * Drifted fixture: the same two pairs carried to the observation threshold —
 * three zapply runs of 5 at tier m (seed 2 → bias 2.5, over) and three of 1 at
 * tier l (seed 4 → bias 0.25, under) — so both pairs raise stale-profile.
 */
async function setupDriftedBoardFixture(): Promise<string> {
  const root = await setupPricedBoardFixture();
  for (const [tier, hours] of [['m', 5], ['l', 1]] as Array<[string, number]>) {
    for (const index of [1, 2, 3]) {
      await createChangeEpic(root, `hist-${tier}-${index}`, {
        tasks: '- [x] done\n',
        meta: { tier, actuals: [{ flow: 'zapply', hours }] },
      });
    }
  }
  return root;
}

/** Write a seeded cross-project store under `root/store`, returning its path. */
async function seedStore(root: string, runs: Array<{ flow: string; tier: string; hours: number }>): Promise<string> {
  const storeRoot = path.join(root, 'store');
  await fs.mkdir(storeRoot, { recursive: true });
  await fs.writeFile(storeRunsPath(storeRoot), runs.map((run) => JSON.stringify(run)).join('\n') + '\n', 'utf8');
  return storeRoot;
}

/**
 * Cross-project fixture: the ladder fixture (priced-a observed at 4 from repo
 * runs) plus the opt-in flag and a seeded store of opsx-apply/s runs
 * ([6, 8, 10] → median 8), so one board shows all three rungs — priced-b
 * cross-project, done-d still on the seed.
 */
async function setupCrossProjectBoardFixture(): Promise<{ root: string; storeRoot: string }> {
  const root = await setupLadderBoardFixture();
  await fs.appendFile(path.join(root, '.spego', 'config.yaml'), '  crossProject: true\n', 'utf8');
  const storeRoot = await seedStore(root, [
    { flow: 'opsx-apply', tier: 's', hours: 6 },
    { flow: 'opsx-apply', tier: 's', hours: 8 },
    { flow: 'opsx-apply', tier: 's', hours: 10 },
  ]);
  return { root, storeRoot };
}

describe('CLI board command', () => {
  it('returns deterministic JSON board shape with warnings envelope', async () => {
    const root = await setupBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;

    expect(Object.keys(result)).toEqual(['sprints', 'ungrouped', 'warnings', 'next']);
    expect(result.sprints.map((sprint) => sprint.slug)).toEqual(['sprint-1']);
    expect(result.sprints[0]!.changes.map((change) => change.slug)).toEqual(['add-ui', 'add-api']);
    expect(result.sprints[0]!.changes[0]).toMatchObject({
      slug: 'add-ui',
      blockers: [],
      missing: ['api'],
      gaps: [{ flag: 'api-contract', note: 'API artifact missing' }],
    });
    expect(result.sprints[0]!.changes[1]).toMatchObject({ slug: 'add-api' });
    expect(result.sprints[0]!.changes[0]!.id).toMatch(/^c[0-9a-f]{4,}$/);
    expect(result.sprints[0]!.changes[1]!.id).toMatch(/^c[0-9a-f]{4,}$/);
    expect(result.sprints[0]!.changes[0]!.id).not.toBe(result.sprints[0]!.changes[1]!.id);
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(result.next).toMatchObject({ change: 'add-ui', sprint: 'sprint-1' });
  }, 30_000);

  it('selects independent work after fresh blocked and paused dependency chains', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'blocked-root', { tasks: '- [ ] build\n', meta: { status: 'blocked' } });
    await createChangeEpic(root, 'paused-root', { tasks: '- [ ] build\n', meta: { status: 'paused' } });
    await createChangeEpic(root, 'dependent', { tasks: '- [ ] build\n', meta: { deps: ['blocked-root', 'paused-root'] } });
    await createChangeEpic(root, 'transitive', { tasks: '- [ ] build\n', meta: { deps: ['dependent'] } });
    await createChangeEpic(root, 'independent', { tasks: '- [ ] build\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', {
      status: 'active', changes: ['transitive', 'dependent', 'blocked-root', 'paused-root', 'independent'],
    });

    const { stdout } = await spawnCli(['--json', 'board', '--fresh', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;
    const changes = result.sprints[0]!.changes;

    expect(changes.find((change) => change.slug === 'blocked-root')?.status).toBe('blocked');
    expect(changes.find((change) => change.slug === 'paused-root')?.status).toBe('paused');
    expect(changes.find((change) => change.slug === 'dependent')?.blockers).toEqual(['blocked-root', 'paused-root']);
    expect(changes.find((change) => change.slug === 'transitive')?.blockers).toEqual(['dependent']);
    expect(result.next).toMatchObject({ change: 'independent', sprint: 'sprint-1' });
  }, 30_000);

  it('flags a sprint-plan whose own required artifacts are unlinked', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'sprint-scoped', { tasks: '- [ ] build\n' });
    const design = await createArtifact(root, 'design', 'Sprint 9 design', { category: 'system' });
    await createArtifact(root, 'sprint-plan', 'Sprint 9', {
      status: 'active',
      changes: ['sprint-scoped'],
      requires: ['design', 'qa'],
      links: [design.frontmatter.id],
    });

    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;
    expect(result.sprints[0]!.missing).toEqual(['qa']);

    const { stdout: human } = await spawnCli(['board', '--cwd', root], root, {
      env: { COLUMNS: '160' },
    });
    expect(stripAnsi(human)).toContain('1 mis');
    expect(human).toContain('Detail: spego board --gaps');

    const { stdout: focused } = await spawnCli(['board', '--gaps', '--cwd', root], root);
    expect(focused).toMatch(/sprint-9\s+—\s+—\s+qa$/m);
    expect(focused).not.toContain('No gaps, missing artifacts, or blockers.');

    const { stdout: focusedJson } = await spawnCli(['--json', 'board', '--gaps', '--cwd', root], root);
    expect((JSON.parse(focusedJson) as MirrorBoard).sprints[0]).toMatchObject({
      slug: 'sprint-9',
      changes: [],
      missing: ['qa'],
    });
  }, 30_000);

  it('groups changes by conflict track: same track shared, distinct tracks separate', async () => {
    const root = await setupWaveFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;
    const bySlug = new Map(result.ungrouped.map((change) => [change.slug, change]));

    expect(bySlug.get('wave-a')?.group).toBe('storage');
    expect(bySlug.get('wave-b')?.group).toBe('storage');
    expect(bySlug.get('wave-c')?.group).toBe('ui');
    expect(bySlug.get('wave-c')?.blockers).toEqual(['wave-a']);
  }, 30_000);

  it('renders the new id/change/status/tasks/signals columns and drops the old blocker/gaps/missing/title columns', async () => {
    const root = await setupWaveFixture();
    const { stdout: jsonOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const jsonBoard = JSON.parse(jsonOut) as MirrorBoard;
    const waveAId = jsonBoard.ungrouped.find((change) => change.slug === 'wave-a')?.id;
    expect(waveAId).toMatch(/^c[0-9a-f]{4,}$/);

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    const header = stdout.split('\n').find((line) => line.includes('signals'))!;
    expect(header).toContain('change');
    expect(header).toContain('tasks');
    expect(header).not.toContain('group');
    expect(header).not.toContain('blockers');
    expect(header).not.toContain('title');

    const waveCLine = stdout.split('\n').find((line) => line.includes('wave-c'))!;
    expect(waveCLine).toContain('1 blk');
    expect(waveCLine).not.toContain(waveAId);
  }, 30_000);

  it('honors --plain to suppress ANSI color even when color is forced on', async () => {
    const root = await setupWaveFixture();
    const withColor = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    expect(withColor.stdout).toContain('\x1b[');

    const plain = await spawnCli(['board', '--plain', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    expect(plain.stdout).not.toContain('\x1b[');
  }, 30_000);

  it('bolds the sprint title, strikes satisfied rows, and dims blocked-only rows', async () => {
    const root = await setupStyledPanelFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    const lines = stdout.split('\n');
    const titleLine = lines.find((line) => line.startsWith('╭─') && line.includes('sprint-1'))!;
    const apiLine = lines.find((line) => line.includes('ship-api'))!;
    const uiLine = lines.find((line) => line.includes('ship-ui'))!;

    expect(titleLine).toContain('\x1b[1m');
    expect(titleLine).not.toContain('\x1b[4m');

    // ship-api: all tasks checked (done) -> satisfied, struck through even though it also has a blocker.
    expect(apiLine).toContain('\x1b[9m');
    // ship-ui: pending and only blocked -> dimmed, not struck through.
    expect(uiLine).not.toContain('\x1b[9m');
    expect(uiLine).toContain('\x1b[2m');
  }, 30_000);

  it('renders the sprint and Warnings sections as bordered panels with aligned rules', async () => {
    const root = await setupStyledPanelFixture();
    // FORCE_COLOR exercises the ANSI-styled strikethrough/dim rows: their raw .length
    // includes escape bytes, so geometry must be checked on stripped lines.
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    expect(stripAnsi(stdout)).toContain('╭─ Sprint 1 · active · sprint-1');
    expect(stripAnsi(stdout)).toContain('╭─ Warnings');

    const lines = stdout.split('\n');
    const panelStarts = lines.reduce<number[]>((acc, line, index) => {
      if (stripAnsi(line).startsWith('╭─')) acc.push(index);
      return acc;
    }, []);
    expect(panelStarts.length).toBe(2);

    for (const start of panelStarts) {
      const end = lines.findIndex((line, index) => index > start && /^╰─+╯$/.test(stripAnsi(line)));
      expect(end).toBeGreaterThan(start);
      const panelLines = lines.slice(start, end + 1);
      // Top closes on the right with ╮, bottom with ╯, every body line with │.
      expect(stripAnsi(panelLines[0]!)).toMatch(/╮$/);
      expect(stripAnsi(panelLines.at(-1)!)).toMatch(/^╰─+╯$/);
      for (const body of panelLines.slice(1, -1)) {
        expect(stripAnsi(body)).toMatch(/│$/);
      }
      const widths = new Set(panelLines.map((line) => stripAnsi(line).length));
      expect(widths.size).toBe(1);
    }
  }, 30_000);

  it('keeps every panel line at one stripped width when a sprint title is longer than its table', async () => {
    const longTitle = 'Sprint 1: A deliberately long sprint title that outruns the table grid';
    const root = await setupStyledPanelFixture(longTitle);
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    expect(stdout).toContain('\x1b[9m'); // ship-api is satisfied -> struck through, the case that broke the rail

    const lines = stdout.split('\n');
    const panelStarts = lines.reduce<number[]>((acc, line, index) => {
      if (stripAnsi(line).startsWith('╭─')) acc.push(index);
      return acc;
    }, []);
    expect(panelStarts.length).toBe(2);
    for (const start of panelStarts) {
      const end = lines.findIndex((line, index) => index > start && /^╰─+╯$/.test(stripAnsi(line)));
      const panelLines = lines.slice(start, end + 1);
      const widths = new Set(panelLines.map((line) => stripAnsi(line).length));
      expect(widths.size).toBe(1);
    }
  }, 30_000);

  it('renders every panel at the same width, regardless of how much longer one sprint title is than another', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'x', { tasks: '- [ ] todo\n' });
    await createChangeEpic(root, 'y', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1: A deliberately long sprint title that outruns the table grid', {
      status: 'active',
      startDate: '2026-01-01',
      changes: ['x'],
    });
    await createArtifact(root, 'sprint-plan', 'Sprint 2', {
      status: 'active',
      startDate: '2026-02-01',
      changes: ['y'],
    });

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    const lines = stdout.split('\n');
    const panelStarts = lines.reduce<number[]>((acc, line, index) => {
      if (line.startsWith('╭─')) acc.push(index);
      return acc;
    }, []);
    expect(panelStarts.length).toBe(2);
    const panelWidths = panelStarts.map((start) => lines[start]!.length);
    expect(new Set(panelWidths).size).toBe(1);
  }, 30_000);

  it('truncates a title too long for the terminal instead of widening the panel past it', async () => {
    const longTitle = 'Sprint 1: A deliberately long sprint title that outruns the table grid';
    const root = await setupStyledPanelFixture(longTitle);
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '60' } });
    const lines = stdout.split('\n');
    const start = lines.findIndex((line) => line.startsWith('╭─'));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(lines[start]).toContain('…');
    expect(lines[start]).not.toContain(longTitle);
    expect(lines[start]).toMatch(/╮$/);
    const end = lines.findIndex((line, index) => index > start && /^╰─+╯$/.test(line));
    const panelLines = lines.slice(start, end + 1);
    const widths = new Set(panelLines.map((line) => line.length));
    expect(widths.size).toBe(1);
  }, 30_000);

  it('dims the closed panel chrome, strikes its satisfied rows, and keeps the rail under --closed', async () => {
    const longTitle = 'Sprint 1: A deliberately long finished sprint title that outruns the table grid';
    const root = await setupFinishedPanelFixture(longTitle);
    const { stdout } = await spawnCli(['board', '--closed', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });

    const lines = stdout.split('\n');
    const titleLine = lines.find((line) => stripAnsi(line).startsWith('╭─'))!;
    const headerIndex = lines.findIndex((line) => stripAnsi(line).includes('signals'));
    const headerLine = lines[headerIndex]!;
    const apiLine = lines.find((line) => line.includes('ship-api'))!;

    expect(titleLine).toContain('\x1b[2m');
    expect(titleLine).not.toContain('\x1b[9m');
    expect(headerLine).toContain('\x1b[2m');
    expect(headerLine).not.toContain('\x1b[9m');
    expect(lines[headerIndex + 1]).toContain('\x1b[2m');
    expect(apiLine).toContain('\x1b[9m');

    const start = lines.findIndex((line) => stripAnsi(line).startsWith('╭─'));
    expect(start).toBeGreaterThanOrEqual(0);
    const end = lines.findIndex((line, index) => index > start && /^╰─+╯$/.test(stripAnsi(line)));
    const panelLines = lines.slice(start, end + 1);
    const widths = new Set(panelLines.map((line) => stripAnsi(line).length));
    expect(widths.size).toBe(1);
  }, 30_000);

  it('keeps done-row strikethrough and the pri level readable in --closed output', async () => {
    const root = await setupClosedPriorityFixture();
    const hidden = await spawnCli(['board', '--cwd', root], root);
    expect(hidden.stdout).not.toContain('done-tier');

    const { stdout } = await spawnCli(['board', '--closed', '--cwd', root], root, { env: { FORCE_COLOR: '1', COLUMNS: '160' } });
    const doneLine = stdout.split('\n').find((line) => line.includes('done-tier'))!;
    expect(doneLine).toContain('\x1b[9m');
    expect(stripAnsi(doneLine)).toContain('p1');

    const { stdout: plain } = await spawnCli(['board', '--plain', '--closed', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    expect(plain).not.toContain('\x1b[');
    expect(stripAnsi(plain).split('\n').find((line) => line.includes('done-tier'))).toContain('p1');
  }, 30_000);

  it('does not warn when archived changes sit in a live sprint', async () => {
    const root = await setupArchivedInSprintFixture();
    const { stdout: jsonOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const jsonBoard = JSON.parse(jsonOut) as MirrorBoard;
    expect(jsonBoard.warnings).toEqual([]);

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    expect(stdout).not.toContain('includes archived changes');
  }, 30_000);

  it('renders the raw track value in --json identical to the board grouping', async () => {
    const root = await setupWaveFixture();
    const { stdout: jsonOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const jsonBoard = JSON.parse(jsonOut) as MirrorBoard;
    expect(new Set(jsonBoard.ungrouped.map((change) => change.group))).toEqual(new Set(['storage', 'ui']));
    expect(jsonOut).not.toContain('g001');
    expect(jsonOut).not.toContain('g002');
  }, 30_000);

  it('aligns the signals column at the same offset across sprint panels with differently sized cells', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'wide-gap-change', {
      tasks: '- [ ] todo\n',
      meta: { gaps: [{ flag: 'needs-design-review', note: 'blocked on design sign-off from the platform team' }] },
    });
    await createChangeEpic(root, 'short-change', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint A', {
      status: 'active',
      startDate: '2026-01-01',
      changes: ['wide-gap-change'],
    });
    await createArtifact(root, 'sprint-plan', 'Sprint B', {
      status: 'active',
      startDate: '2026-02-01',
      changes: ['short-change'],
    });

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    const headerLines = stdout.split('\n').filter((line) => line.includes('signals'));
    expect(headerLines.length).toBe(2);
    const signalOffsets = new Set(headerLines.map((line) => line.indexOf('signals')));
    expect(signalOffsets.size).toBe(1);
  }, 30_000);

  it('does not truncate a warning message that fits the shared panel width', async () => {
    const root = await setupOpenSpecWorkspace();
    const longDep = 'a-genuinely-long-and-descriptive-missing-dependency-name';
    await createChangeEpic(root, 'has-dangling', {
      tasks: '- [ ] todo\n',
      meta: { deps: [longDep] },
    });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const warningLine = stdout.split('\n').find((line) => line.includes('dangling-dep'))!;
    expect(warningLine).toContain(longDep);
    expect(warningLine).not.toContain('…');
  }, 30_000);

  it('pads a narrower table with blank space instead of stretching its last column into a long divider', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'x', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['x'] });
    const longDep = 'a-genuinely-long-and-descriptive-missing-dependency-name-for-testing';
    await createChangeEpic(root, 'has-dangling', { tasks: '- [ ] todo\n', meta: { deps: [longDep] } });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '200' } });
    const lines = stdout.split('\n');
    // Strip the panel's own border (leading "│ " / trailing " │") first, then trim the blank
    // padding renderPanelSection adds past the table's natural width — what's left is the
    // table's own content, unpadded, so a stretched last column would show up as extra dashes here.
    const tableContent = (line: string): string => line.replace(/^│ /, '').replace(/ │$/, '').replace(/\s+$/, '');
    const sprintLine = lines[lines.findIndex((line) => line.startsWith('╭─') && line.includes('sprint-1')) + 2]!;
    const warningsLine = lines[lines.findIndex((line) => line.startsWith('╭─ Warnings')) + 2]!;

    // The panel border itself still lines up across both panels...
    expect(sprintLine.length).toBe(warningsLine.length);
    // ...but the change table's own `signals` divider stays at its natural width (matching its
    // header) instead of stretching out to match the Warnings table's much longer message column.
    expect(tableContent(sprintLine)).toMatch(/─{7}$/);
    expect(tableContent(sprintLine).length).toBeLessThan(tableContent(warningsLine).length - 20);
  }, 30_000);

  it('renders human board, dependency graph, and gaps report', async () => {
    const root = await setupBoardFixture();
    const board = await spawnCli(['board', '--cwd', root], root);
    expect(board.stdout).toContain('Delivery board');
    expect(board.stdout).toContain('Sprint 1 · active · sprint-1');
    expect(board.stdout).toContain('Suggestion: add-ui in sprint-1');

    const graph = await spawnCli(['board', '--graph', '--cwd', root], root);
    expect(graph.stdout).toContain('Dependency graph');
    expect(graph.stdout).toContain('add-ui');
    expect(graph.stdout).toContain('add-api');

    const gaps = await spawnCli(['board', '--gaps', '--cwd', root], root);
    expect(gaps.stdout).toContain('Delivery gaps');
    expect(gaps.stdout).toContain('add-ui');
    expect(gaps.stdout).toContain('api-contract');
  }, 30_000);

  it('resolves hidden archived graph dependencies and leaves retired epic edges out', async () => {
    const root = await setupOpenSpecWorkspace();
    const archived = 'archived-api-with-a-long-description-that-stays-readable';
    const active = 'active-ui-with-a-long-description-that-stays-readable';
    const missing = 'missing-api-with-a-long-description-that-stays-readable';
    const retired = await createChangeEpic(root, archived, {
      tasks: '- [x] ship\n',
      meta: { deps: ['obsolete-dependency'] },
    });
    await writeOpenSpecChange(root, archived, { archived: true });
    await withEngine(root, (engine) => engine.softDelete(retired.frontmatter.id));
    await createChangeEpic(root, active, {
      tasks: '- [ ] ship\n',
      meta: { deps: [archived, missing] },
    });

    const { stdout } = await spawnCli(['board', '--graph', '--cwd', root], root);
    const edges = stdout.split('\n').filter((line) => /^c[0-9a-f]+\s/.test(line));
    expect(edges).toHaveLength(2);
    expect(edges).toEqual(expect.arrayContaining([
      expect.stringMatching(new RegExp(`${active}\\s+${archived}\\s`)),
      expect.stringMatching(new RegExp(`${active}\\s+${missing} \\(missing\\)`)),
    ]));

    const { stdout: withArchived } = await spawnCli(['board', '--graph', '--archived', '--cwd', root], root);
    expect(withArchived).not.toContain('obsolete-dependency');
    expect(withArchived).toMatch(new RegExp(`^c[0-9a-f]+\\s+${archived}\\s+—\\s+—\\s+archived$`, 'm'));
  }, 30_000);

  it('keeps full blockers, gap notes, and missing requirements in the gaps report', async () => {
    const root = await setupOpenSpecWorkspace();
    const slug = 'build-feature-with-a-long-description-that-stays-readable';
    const blocker = 'dependency-with-a-long-description-that-stays-readable';
    const note = 'Review the response contract with the integration team before signing off the schema.';
    const requires = ['api', 'architecture', 'brainstorm', 'decision', 'design', 'prd', 'qa', 'risk', 'usecases'];
    await createChangeEpic(root, slug, {
      tasks: '- [ ] build\n',
      meta: { deps: [blocker], requires, gaps: [{ flag: 'review', note }] },
    });

    const { stdout } = await spawnCli(['board', '--gaps', '--cwd', root], root);
    const row = stdout.split('\n').find((line) => /^c[0-9a-f]+\s/.test(line));
    expect(row).toContain(slug);
    expect(row).toContain(blocker);
    expect(row).toContain(note);
    expect(row).toContain(requires.join(', '));
  }, 30_000);

  it('excludes archived changes from ungrouped by default, --archived restores them', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'active-one', { tasks: '- [ ] todo\n' });
    await writeOpenSpecChange(root, 'archived-one', { tasks: '- [x] done\n', archived: true });

    const { stdout: defaultOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const defaultResult = JSON.parse(defaultOut) as MirrorBoard;
    expect(defaultResult.ungrouped.map((change) => change.slug)).toEqual(['active-one']);

    const { stdout: archivedOut } = await spawnCli(['--json', 'board', '--archived', '--cwd', root], root);
    const archivedResult = JSON.parse(archivedOut) as MirrorBoard;
    expect(archivedResult.ungrouped.map((change) => change.slug)).toEqual(['active-one', 'archived-one']);

    const human = await spawnCli(['board', '--cwd', root], root);
    expect(human.stdout).not.toContain('archived-one');

    const humanArchived = await spawnCli(['board', '--archived', '--cwd', root], root);
    expect(humanArchived.stdout).toContain('archived-one');
  }, 30_000);

  it('keeps an archived change inside a sprint list regardless of --archived', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'archived-scheduled', { tasks: '- [x] done\n', archived: true });
    await withEngine(root, (engine) =>
      engine.create({ type: 'epic', title: 'archived-scheduled', slug: 'archived-scheduled', body: '', meta: {} }),
    );
    await createArtifact(root, 'sprint-plan', 'Sprint 1', {
      status: 'active',
      startDate: '2026-01-01',
      changes: ['archived-scheduled'],
    });

    const { stdout: defaultOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const defaultResult = JSON.parse(defaultOut) as MirrorBoard;
    expect(defaultResult.sprints[0]!.changes.map((change) => change.slug)).toEqual(['archived-scheduled']);

    const { stdout: archivedOut } = await spawnCli(['--json', 'board', '--archived', '--cwd', root], root);
    const archivedResult = JSON.parse(archivedOut) as MirrorBoard;
    expect(archivedResult.sprints[0]!.changes.map((change) => change.slug)).toEqual(['archived-scheduled']);

    // JSON keeps `completed` for agents; human output shows `archived` instead.
    expect(defaultResult.sprints[0]!.changes[0]!.status).toBe('completed');

    // A sprint whose only change is archived is fully satisfied -> hidden by default.
    const human = await spawnCli(['board', '--cwd', root], root);
    expect(human.stdout).not.toContain('Sprint 1 · active · sprint-1');
    expect(human.stdout).toContain('1 closed sprint hidden (--closed to show).');

    const humanClosed = await spawnCli(['board', '--plain', '--closed', '--cwd', root], root);
    expect(humanClosed.stdout).toContain('Sprint 1 · active · sprint-1');
    const changeLine = humanClosed.stdout.split('\n').find((line) => line.includes('archived-scheduled'))!;
    expect(changeLine).toContain('archived');
    expect(changeLine).not.toContain('completed');
  }, 30_000);

  it('keeps adapter-only output for active changes without artifacts', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'ungroomed-one', { tasks: '- [ ] todo\n' });
    await writeOpenSpecChange(root, 'ungroomed-two', { tasks: '- [ ] todo\n' });

    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;

    expect(result.sprints).toEqual([]);
    expect(result.ungrouped.map((change) => change.slug)).toEqual(['ungroomed-one', 'ungroomed-two']);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'ungroomed-change', details: { change: 'ungroomed-one' } }),
        expect.objectContaining({ code: 'ungroomed-change', details: { change: 'ungroomed-two' } }),
      ]),
    );
  }, 30_000);

  it('reports no-task-plan per reason and keeps an unstarted change in backlog', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'unplanned');
    await createChangeEpic(root, 'empty-plan', { tasks: '## 1. Setup\n' });
    await createChangeEpic(root, 'planned', { tasks: '- [ ] 1.1 todo\n' });

    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;

    expect(result.warnings.filter((warning) => warning.code === 'no-task-plan')).toEqual([
      expect.objectContaining({ details: { change: 'empty-plan', reason: 'empty' } }),
      expect.objectContaining({ details: { change: 'unplanned', reason: 'missing' } }),
    ]);
    expect(result.ungrouped.find((change) => change.slug === 'planned')?.status).toBe('backlog');
  }, 30_000);

  it('degrades to an empty board when OpenSpec workspace is absent', async () => {
    const root = await setupProject();

    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;

    expect(result.sprints).toEqual([]);
    expect(result.ungrouped).toEqual([]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'adapter-unavailable' })]),
    );
    expect(result.next).toBeNull();
  }, 30_000);

  it('status reports delivery drift for ungroomed changes', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'ungroomed-one', { tasks: '- [ ] todo\n' });

    const { stdout } = await spawnCli(['--json', 'status', '--cwd', root], root);
    const status = JSON.parse(stdout);
    expect(status.drift.warnings).toBeGreaterThanOrEqual(1);
    expect(status.drift.codes['ungroomed-change']).toBe(1);

    const human = await spawnCli(['status', '--cwd', root], root);
    expect(human.stdout).toContain('Delivery drift: ungroomed-change');
    expect(human.stdout).toContain('spego-groom');
  }, 30_000);

  it('status omits drift when no OpenSpec workspace exists', async () => {
    const root = await setupProject();
    const { stdout } = await spawnCli(['--json', 'status', '--cwd', root], root);
    const status = JSON.parse(stdout);
    expect(status.drift).toBeUndefined();
  }, 30_000);

  it('lists board in commands JSON metadata', async () => {
    const { stdout } = await spawnCli(['--json', 'commands']);
    const commands = JSON.parse(stdout) as CommandMeta[];
    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'board', category: 'planning', slashName: '/spego:board' }),
      ]),
    );
  });

  it('renders the signals column as nonzero counts joined by middle dots, or an em dash when all zero', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'plain-change', { tasks: '- [ ] todo\n' });
    await createChangeEpic(root, 'signal-change', {
      tasks: '- [ ] todo\n',
      meta: { deps: ['plain-change'], gaps: [{ flag: 'g1', note: 'one' }, { flag: 'g2', note: 'two' }] },
    });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const signalLine = stdout.split('\n').find((line) => line.includes('signal-change'))!;
    expect(signalLine).toContain('1 blk · 2 gap');
    expect(signalLine).not.toContain('mis');

    const plainLine = stdout.split('\n').find((line) => line.includes('plain-change'))!;
    expect(plainLine).toContain('—');
  }, 30_000);

  it('keeps the change slug untruncated when the terminal is too narrow for every column', async () => {
    const root = await setupOpenSpecWorkspace();
    const longSlug = 'a-very-long-and-descriptive-change-slug';
    await createChangeEpic(root, longSlug, { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: [longSlug] });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '60' } });
    expect(stdout).toContain(longSlug);
  }, 30_000);

  it('renders footer hints for signals detail and pending mechanical fixes when conditions hold', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'has-gap', {
      tasks: '- [ ] todo\n',
      meta: { gaps: [{ flag: 'needs-review', note: 'awaiting sign-off' }] },
    });
    await writeOpenSpecChange(root, 'ungroomed-one', { tasks: '- [ ] todo\n' });

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    expect(stdout).toContain('spego board --gaps');
    expect(stdout).toContain('1 mechanical fix — run spego sync');
  }, 30_000);

  it('omits footer hints when no rendered change has signals and the mechanical plan is empty', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'plain-change', { tasks: '- [ ] todo\n' });

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    expect(stdout).not.toContain('spego board --gaps');
    expect(stdout).not.toContain('mechanical fix');
  }, 30_000);

  it('keeps the --json payload as full signal arrays with no signals counter string', async () => {
    const root = await setupBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;
    const addUi = result.sprints[0]!.changes.find((change) => change.slug === 'add-ui')!;
    expect(addUi.blockers).toEqual([]);
    expect(addUi.gaps).toEqual([{ flag: 'api-contract', note: 'API artifact missing' }]);
    expect(addUi.missing).toEqual(['api']);
    expect(stdout).not.toContain('"signals"');
    expect(result.warnings.some((warning) => /includes archived change/.test(warning.message))).toBe(false);
  }, 30_000);

  it('board --sync applies the mechanical plan before rendering, grooming an ungroomed change', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'ungroomed-one', { tasks: '- [ ] todo\n' });

    const { stdout: beforeOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const beforeBoard = JSON.parse(beforeOut);
    expect(beforeBoard.warnings.some((w) => w.code === 'ungroomed-change')).toBe(true);

    await spawnCli(['board', '--sync', '--cwd', root], root);

    await withEngine(root, async (engine) => {
      const epic = await engine.readByTypeSlug('epic', 'ungroomed-one');
      expect(epic.frontmatter.slug).toBe('ungroomed-one');
    });

    const { stdout: afterOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const afterBoard = JSON.parse(afterOut);
    expect(afterBoard.warnings.some((w) => w.code === 'ungroomed-change')).toBe(false);
  }, 30_000);

  it('plain board writes nothing to the .spego artifacts', async () => {
    const root = await setupBoardFixture();
    const before = await artifactSnapshot(root);
    await spawnCli(['board', '--cwd', root], root);
    expect(await artifactSnapshot(root)).toEqual(before);
  }, 30_000);

  it('--json carries both estimates, the rung, and the sprint total in a priced workspace', async () => {
    const root = await setupPricedBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    expect(ANSI_PATTERN.test(stdout)).toBe(false);
    const result = JSON.parse(stdout) as MirrorBoard;

    const sprint = result.sprints[0]!;
    const bySlug = new Map(sprint.changes.map((change) => [change.slug, change]));
    expect(bySlug.get('priced-a')).toMatchObject({ flowEstimate: 2, humanEstimate: 16, rung: 'config-seed' });
    expect(bySlug.get('priced-b')).toMatchObject({ flowEstimate: 2, humanEstimate: 6, rung: 'config-seed' });
    expect(bySlug.get('untiered-c') && 'flowEstimate' in bySlug.get('untiered-c')!).toBe(false);
    expect(bySlug.get('done-d')).toMatchObject({ flowEstimate: 4, humanEstimate: 40, rung: 'config-seed' });
    expect(sprint.flowTotal).toBe(4);
    expect(sprint.unpricedPending).toBe(1);
  }, 30_000);

  it('renders the hours column and the sprint total in a priced workspace', async () => {
    const root = await setupPricedBoardFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const plain = stripAnsi(stdout);

    expect(plain).toMatch(/id\s+pri\s+change\s+status\s+tasks\s+plan\s+hours\s+signals/);
    expect(plain).toContain('4+?h');
    const untieredRow = plain.split('\n').find((line) => line.includes('untiered-c'))!;
    expect(untieredRow).toContain('?');
    const pricedRow = plain.split('\n').find((line) => line.includes('priced-a'))!;
    expect(pricedRow).toContain('2');
  }, 30_000);

  it('omits the hours column and totals when the workspace declares no flows block', async () => {
    const root = await setupBoardFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const plain = stripAnsi(stdout);

    expect(plain).not.toContain('hours');
    expect(plain).not.toMatch(/\dh\b/);

    const { stdout: jsonOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(jsonOut) as MirrorBoard;
    expect('flowTotal' in result.sprints[0]!).toBe(false);
    for (const sprint of result.sprints) {
      for (const change of sprint.changes) {
        expect('flowEstimate' in change).toBe(false);
        expect('humanEstimate' in change).toBe(false);
        expect('rung' in change).toBe(false);
      }
    }
  }, 30_000);

  it('--plain output is ANSI-free in a priced workspace', async () => {
    const root = await setupPricedBoardFixture();
    const { stdout } = await spawnCli(['board', '--plain', '--cwd', root], root);
    expect(ANSI_PATTERN.test(stdout)).toBe(false);
    expect(stdout).toContain('4+?h');
  }, 30_000);

  it('renders the pri column after id with the level or an em dash', async () => {
    const root = await setupPriorityFixture();
    const { stdout } = await spawnCli(['board', '--plain', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const lines = stdout.split('\n');
    const header = lines.find((line) => line.includes('pri') && line.includes('change'))!;
    expect(header).toMatch(/id\s+pri\s+change\s+status/);
    expect(header.indexOf('pri')).toBeGreaterThan(header.indexOf('id'));
    expect(header.indexOf('pri')).toBeLessThan(header.indexOf('change'));
    const priAt = header.indexOf('pri');
    const changeAt = header.indexOf('change');
    expect(lines.find((line) => line.includes('urgent'))!.slice(priAt, changeAt).trim()).toBe('p0');
    expect(lines.find((line) => line.includes('plain'))!.slice(priAt, changeAt).trim()).toBe('—');

    const { stdout: jsonOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(jsonOut) as MirrorBoard;
    expect(result.sprints[0]!.changes.map((change) => change.slug)).toEqual(['urgent', 'plain']);
    expect(result.sprints[0]!.changes[0]!.priority).toBe('p0');
    expect('priority' in result.sprints[0]!.changes[1]!).toBe(false);
  }, 30_000);

  it('plain output carries no ANSI codes and keeps rails aligned', async () => {
    const root = await setupPriorityFixture();
    const { stdout } = await spawnCli(['board', '--plain', '--cwd', root], root, { env: { FORCE_COLOR: '1' } });
    expect(stdout).not.toContain('\x1b[');
    expectRailsAligned(stdout);
  }, 30_000);

  it('colors the priority cell by level on unblocked unsatisfied rows', async () => {
    const root = await setupPriorityColorFixture();
    const colored = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1', COLUMNS: '160' } });
    const uncolored = await spawnCli(['board', '--cwd', root], root, { env: { NO_COLOR: '1', COLUMNS: '160' } });
    const coloredLine = (slug: string) => colored.stdout.split('\n').find((line) => line.includes(slug))!;
    const uncoloredLine = (slug: string) => uncolored.stdout.split('\n').find((line) => line.includes(slug))!;

    expect(coloredLine('crit')).toContain('\x1b[1m');
    expect(coloredLine('crit')).toContain('\x1b[31m');
    expect(coloredLine('high')).toContain('\x1b[33m');
    expect(coloredLine('low')).toContain('\x1b[2m');
    for (const slug of ['mid', 'stuck', 'done-high']) {
      expect(coloredLine(slug)).not.toContain('\x1b[31m');
      expect(coloredLine(slug)).not.toContain('\x1b[33m');
    }
    for (const slug of ['crit', 'high', 'mid', 'low', 'stuck', 'done-high']) {
      expect(stripAnsi(coloredLine(slug))).toBe(uncoloredLine(slug));
    }

    const { stdout: jsonOut } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(jsonOut) as MirrorBoard;
    expect(result.sprints[0]!.changes.map((change) => change.slug)).toEqual(['crit', 'high', 'mid', 'low', 'stuck', 'done-high']);
  }, 30_000);

  it('strikes the priority of a satisfied row with the rest of the row', async () => {
    const root = await setupPriorityColorFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1', COLUMNS: '160' } });
    const doneRow = stdout.split('\n').find((line) => line.includes('done-high'))!;
    expect(doneRow).toContain('\x1b[9m');
    expect(stripAnsi(doneRow)).toContain('p1');
  }, 30_000);

  it('keeps the slug and rails on a narrow terminal', async () => {
    const root = await setupPriorityFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '60' } });
    expect(stdout).toContain('urgent');
    expect(stdout).toContain('plain');
    expectRailsAligned(stdout);

    const priced = await setupPricedBoardFixture();
    const pricedOut = await spawnCli(['board', '--cwd', priced], priced, { env: { COLUMNS: '60' } });
    for (const slug of ['priced-a', 'priced-b', 'untiered-c', 'done-d']) {
      expect(pricedOut.stdout).toContain(slug);
    }
    expectRailsAligned(pricedOut.stdout);
  }, 30_000);

  it('keeps stack order, next, and gaps filtering through the CLI', async () => {
    const root = await setupGapsOrderFixture();
    const board = await boardJson(root);
    expect(board.sprints[0]!.changes.map((change) => change.slug)).toEqual(['flagged', 'urgent', 'plain']);
    expect(board.next).toMatchObject({ change: 'flagged', sprint: 'sprint-1' });

    const { stdout: gapsOut } = await spawnCli(['--json', 'board', '--gaps', '--cwd', root], root);
    const gaps = JSON.parse(gapsOut) as MirrorBoard;
    expect(gaps.sprints[0]!.changes.map((change) => change.slug)).toEqual(['flagged', 'plain']);
    expect(gaps.next).toEqual(board.next);
  }, 30_000);

  it('gives no suggestion when an active sprint holds no ready row', async () => {
    const root = await setupNoReadyRowFixture();
    const board = await boardJson(root);
    expect(board.sprints[0]!.changes.map((change) => change.slug)).toEqual(['child', 'parent']);
    expect(board.next).toBeNull();

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    expect(stdout).toContain('Suggestion: groom pending changes into an active sprint-plan.');
  }, 30_000);

  it('falls back to planned sprints only when no active sprint exists', async () => {
    const active = await boardJson(await setupPlannedFallbackFixture('active'));
    expect(active.next).toBeNull();

    const planned = await boardJson(await setupPlannedFallbackFixture('planned'));
    expect(planned.next).toMatchObject({
      change: 'planned-ready',
      sprint: 'beta',
      reason: 'first pending unblocked change in planned sprint',
    });
  }, 30_000);

  it('leaves artifacts untouched while ranking', async () => {
    const root = await setupPriorityFixture();
    const before = await artifactSnapshot(root);
    await spawnCli(['--json', 'board', '--cwd', root], root);
    expect(await artifactSnapshot(root)).toEqual(before);
  }, 30_000);

  it('--json reports the rung per priced change', async () => {
    const root = await setupLadderBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;
    const bySlug = new Map(result.sprints[0]!.changes.map((change) => [change.slug, change]));
    expect(bySlug.get('priced-a')).toMatchObject({ flowEstimate: 4, rung: 'observed' });
    expect(bySlug.get('priced-b')).toMatchObject({ flowEstimate: 2, rung: 'config-seed' });
  }, 30_000);

  it('--json reports all three rungs against a seeded cross-project store', async () => {
    const { root, storeRoot } = await setupCrossProjectBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root, {
      env: { SPEGO_STORE_ROOT: storeRoot },
    });
    const result = JSON.parse(stdout) as MirrorBoard;
    const bySlug = new Map(result.sprints[0]!.changes.map((change) => [change.slug, change]));
    expect(bySlug.get('priced-a')).toMatchObject({ flowEstimate: 4, rung: 'observed' });
    expect(bySlug.get('priced-b')).toMatchObject({ flowEstimate: 8, rung: 'cross-project' });
    expect(bySlug.get('done-d')).toMatchObject({ flowEstimate: 4, rung: 'config-seed' });
  }, 30_000);

  it('ignores the store when the workspace does not opt in', async () => {
    const root = await setupPricedBoardFixture();
    const storeRoot = await seedStore(root, [
      { flow: 'opsx-apply', tier: 's', hours: 6 },
      { flow: 'opsx-apply', tier: 's', hours: 8 },
      { flow: 'opsx-apply', tier: 's', hours: 10 },
    ]);
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root, {
      env: { SPEGO_STORE_ROOT: storeRoot },
    });
    const result = JSON.parse(stdout) as MirrorBoard;
    const bySlug = new Map(result.sprints[0]!.changes.map((change) => [change.slug, change]));
    expect(bySlug.get('priced-b')).toMatchObject({ flowEstimate: 2, rung: 'config-seed' });
  }, 30_000);

  it('marks observed hours with a star and a legend in human output', async () => {
    const root = await setupLadderBoardFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const plain = stripAnsi(stdout);

    const observedRow = plain.split('\n').find((line) => line.includes('priced-a'))!;
    expect(observedRow).toContain('4*');
    const seedRow = plain.split('\n').find((line) => line.includes('priced-b'))!;
    expect(seedRow).toContain('2');
    expect(seedRow).not.toContain('2*');
    expect(plain).toContain('* observed — median of recorded runs');
  }, 30_000);

  it('--json carries bias per priced change and stays silent below the threshold', async () => {
    const root = await setupBiasBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;
    const bySlug = new Map(result.sprints[0]!.changes.map((change) => [change.slug, change]));

    expect(bySlug.get('priced-a')).toMatchObject({ bias: 2.5, flowEstimate: 4, rung: 'config-seed' });
    expect(bySlug.get('priced-b') && 'bias' in bySlug.get('priced-b')!).toBe(false);
    expect(bySlug.get('priced-b')?.flowEstimate).toBe(2);

    expect(result.warnings.filter((warning) => warning.code === 'stale-profile')).toEqual([]);
  }, 30_000);

  it('--json carries one stale-profile entry per drifted evidenced pair', async () => {
    const root = await setupDriftedBoardFixture();
    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const result = JSON.parse(stdout) as MirrorBoard;

    const stale = result.warnings.filter((warning) => warning.code === 'stale-profile');
    expect(stale.length).toBe(2);
    const byTier = new Map(stale.map((warning) => [warning.details?.tier, warning]));
    expect(byTier.get('m')?.details).toMatchObject({ flow: 'zapply', direction: 'over', bias: 2.5 });
    expect(byTier.get('l')?.details).toMatchObject({ flow: 'zapply', direction: 'under', bias: 0.25 });
  }, 30_000);

  it('aggregates drifted pairs into one stale-profile row in human output', async () => {
    const root = await setupDriftedBoardFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const plain = stripAnsi(stdout);
    const rows = plain.split('\n').filter((line) => line.includes('stale-profile'));
    expect(rows.length).toBe(1);
    expect(rows[0]).toContain('zapply/m');
    expect(rows[0]).toContain('zapply/l');
  }, 30_000);

  it('shows every change slug in full on a narrow terminal in a priced workspace', async () => {
    const root = await setupPricedBoardFixture();
    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '60' } });
    const plain = stripAnsi(stdout);
    for (const slug of ['priced-a', 'priced-b', 'untiered-c', 'done-d']) {
      expect(plain).toContain(slug);
    }
  }, 30_000);

  it('centers the heading over the panel width with one blank line on each side', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'x', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['x'] });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '100' } });
    const lines = stdout.split('\n').map(stripAnsi);
    const headingIndex = lines.findIndex((line) => line.includes('Delivery board'));
    expect(headingIndex).toBe(1);
    expect(lines[0]).toBe('');
    expect(lines[2]).toBe('');
    const panelIndex = lines.findIndex((line) => line.startsWith('╭─'));
    const fullWidth = lines[panelIndex]!.length;
    // The emoji counts as two cells: visible heading is 2 + 1 + label length.
    const headingWidth = 2 + 1 + 'Delivery board'.length;
    const leftPad = lines[headingIndex]!.length - lines[headingIndex]!.trimStart().length;
    expect(leftPad).toBe(Math.floor((fullWidth - headingWidth) / 2));
    expect(leftPad).toBeGreaterThan(0);
  }, 30_000);

  it('gives the heading a literal aligned underline under --plain', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'x', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['x'] });

    const { stdout } = await spawnCli(['board', '--plain', '--cwd', root], root, { env: { COLUMNS: '100' } });
    expect(ANSI_PATTERN.test(stdout)).toBe(false);
    const lines = stdout.split('\n');
    const headingIndex = lines.findIndex((line) => line.includes('Delivery board'));
    const heading = lines[headingIndex]!;
    const rule = lines[headingIndex + 1]!;
    expect(rule).toMatch(/^ *─+$/);
    expect(rule.trim().length).toBe(2 + 1 + 'Delivery board'.length);
    expect(heading.indexOf('📋')).toBe(rule.indexOf('─'));
  }, 30_000);

  it('renders portable status icons with a legend, and textual labels under --plain', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'todo-one', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['todo-one'] });

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    const row = stdout.split('\n').find((line) => line.includes('todo-one'))!;
    expect(row).toContain('○');
    expect(stdout).toContain('○ backlog');

    const plain = await spawnCli(['board', '--plain', '--cwd', root], root);
    expect(plain.stdout).toContain('backlog');
    expect(plain.stdout).not.toContain('○');
    expect(plain.stdout).not.toContain('○ backlog');
  }, 30_000);

  it('--nerd-font swaps every status to Nerd Fonts glyphs, and --plain wins over it', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'todo-one', { tasks: '- [ ] todo\n' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['todo-one'] });

    const { stdout } = await spawnCli(['board', '--nerd-font', '--cwd', root], root);
    const row = stdout.split('\n').find((line) => line.includes('todo-one'))!;
    expect(row).toContain('\u{F10C}');
    expect(row).not.toContain('○');

    const both = await spawnCli(['board', '--plain', '--nerd-font', '--cwd', root], root);
    expect(both.stdout).not.toContain('\u{F10C}');
    expect(both.stdout).toContain('backlog');
  }, 30_000);

  it('derives the tasks column from the change\'s source task plan', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'partial', { tasks: '- [x] one\n- [ ] two\n' });
    await createChangeEpic(root, 'whole', { tasks: '- [x] one\n- [x] two\n' });
    await createChangeEpic(root, 'voided', { tasks: '' });
    await writeOpenSpecChange(root, 'unplanned');
    await createArtifact(root, 'epic', 'orphan', { slug: 'orphan' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['partial', 'whole', 'voided', 'unplanned'] });

    const { stdout } = await spawnCli(['board', '--plain', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const lines = stdout.split('\n');
    const header = lines.find((line) => line.includes('tasks'))!;
    const taskAt = header.indexOf('tasks');
    const nextAt = ['plan', 'hours', 'signals']
      .map((name) => header.indexOf(name, taskAt))
      .filter((index) => index !== -1)
      .sort((a, b) => a - b)[0] ?? header.length;
    const column = (slug: string) => lines.find((line) => line.includes(slug))!.slice(taskAt, nextAt).trim();

    expect(column('partial')).toBe('1/2');
    expect(column('whole')).toBe('2/2');
    expect(column('voided')).toBe('0/0');
    expect(column('unplanned')).toBe('—');
    expect(column('orphan')).toBe('—');
  }, 30_000);

  it('derives the plan column from the change\'s source task plan', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'partial', { tasks: '- [x] one\n- [ ] two\n' });
    await createChangeEpic(root, 'whole', { tasks: '- [x] one\n- [x] two\n' });
    await createChangeEpic(root, 'voided', { tasks: '' });
    await writeOpenSpecChange(root, 'unplanned');
    await createArtifact(root, 'epic', 'orphan', { slug: 'orphan' });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['partial', 'whole', 'voided', 'unplanned'] });

    const { stdout } = await spawnCli(['board', '--plain', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const lines = stdout.split('\n');
    const header = lines.find((line) => line.includes('tasks'))!;
    const taskAt = header.indexOf('tasks');
    const planAt = header.indexOf('plan', taskAt);
    const nextAt = header.indexOf('signals', planAt);
    const column = (slug: string) => lines.find((line) => line.includes(slug))!.slice(planAt, nextAt).trim();

    expect(column('partial')).toBe('planned');
    expect(column('voided')).toBe('—');
    expect(column('unplanned')).toBe('—');
    expect(column('whole')).toBe('—');
    expect(column('orphan')).toBe('—');
  }, 30_000);

  it('carries planState in --json and omits it when the adapter cannot tell', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'partial', { tasks: '- [x] one\n- [ ] two\n' });
    await createChangeEpic(root, 'voided', { tasks: '' });
    await createChangeEpic(root, 'prose', { tasks: 'Notes only, no checkboxes yet.\n' });
    await writeOpenSpecChange(root, 'unplanned');
    await createArtifact(root, 'epic', 'orphan', { slug: 'orphan' });

    const { stdout } = await spawnCli(['--json', 'board', '--cwd', root], root);
    const payload = JSON.parse(stdout) as MirrorBoard;
    const bySlug = new Map(payload.ungrouped.map((item) => [item.slug, item]));
    expect(bySlug.get('partial')?.planState).toBe('planned');
    expect(bySlug.get('voided')?.planState).toBe('none');
    expect(bySlug.get('prose')?.planState).toBe('none');
    expect(bySlug.get('unplanned')?.planState).toBe('none');
    expect('planState' in bySlug.get('orphan')!).toBe(false);
  }, 30_000);

  it('renders the planned glyph with a legend entry, words under --plain, and the Nerd glyph under --nerd-font', async () => {
    const root = await setupOpenSpecWorkspace();
    await createChangeEpic(root, 'partial', { tasks: '- [x] one\n- [ ] two\n' });
    await createChangeEpic(root, 'voided', { tasks: '' });
    await writeOpenSpecChange(root, 'unplanned');

    const { stdout } = await spawnCli(['board', '--cwd', root], root);
    const plannedRow = stdout.split('\n').find((line) => line.includes('partial'))!;
    const emptyRow = stdout.split('\n').find((line) => line.includes('voided'))!;
    expect(plannedRow).toContain('✓');
    expect(emptyRow).not.toContain('✓');
    expect(stdout).toContain('✓ planned');
    expect(stdout).not.toContain('◐');

    const nerd = await spawnCli(['board', '--nerd-font', '--cwd', root], root);
    expect(nerd.stdout).toContain('\u{F00C}');

    const plain = await spawnCli(['board', '--plain', '--cwd', root], root);
    const plainRow = plain.stdout.split('\n').find((line) => line.includes('partial'))!;
    expect(plainRow).toContain('planned');
    expect(plainRow).not.toContain('✓');
    expect(plain.stdout).not.toContain('✓ planned');
  }, 30_000);

  it('renders archived and paused rows rail-aligned with one-cell glyphs and legend entries', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'archived-a', { tasks: '- [x] done\n', archived: true });
    await createChangeEpic(root, 'paused-e', { tasks: '- [ ] t\n', meta: { status: 'paused' } });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['archived-a', 'paused-e'] });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { FORCE_COLOR: '1', COLUMNS: '160' } });
    expect(stdout).not.toContain('\u0000');
    const archivedLine = stdout.split('\n').find((line) => line.includes('archived-a'))!;
    const pausedLine = stdout.split('\n').find((line) => line.includes('paused-e'))!;
    expect(archivedLine).toContain('🗑\u{FE0E}');
    expect(pausedLine).toContain('■');
    expect(stdout).toContain('🗑\u{FE0E} archived');
    expect(stdout).toContain('■ paused');

    // The trash glyph spans 3 UTF-16 units but one terminal cell, so geometry
    // must be measured after collapsing it to a single character.
    const visible = (line: string) => stripAnsi(line).replaceAll('🗑\u{FE0E}', 'T');
    const archived = visible(archivedLine);
    const paused = visible(pausedLine);
    const header = visible(stdout.split('\n').find((line) => line.includes('tasks'))!);
    expect(paused.indexOf('0/1')).toBe(header.indexOf('tasks'));
    expect(archived.lastIndexOf('—')).toBe(paused.lastIndexOf('—'));
    expect(archived.length).toBe(paused.length);

    const rail = visible(stdout.split('\n').find((line) => stripAnsi(line).startsWith('╭─'))!);
    for (const line of stdout.split('\n')) {
      const stripped = visible(line);
      if (stripped.endsWith('│')) expect(stripped.length).toBe(rail.length);
    }
    const legend = stdout.split('\n').find((line) => line.includes(' archived '))!;
    expect(visible(legend).length).toBeLessThanOrEqual(rail.length);
  }, 30_000);

  it('uses Nerd archived/paused glyphs under --nerd-font, and --plain wins over it', async () => {
    const root = await setupOpenSpecWorkspace();
    await writeOpenSpecChange(root, 'archived-a', { tasks: '- [x] done\n', archived: true });
    await createChangeEpic(root, 'paused-e', { tasks: '- [ ] t\n', meta: { status: 'paused' } });
    await createArtifact(root, 'sprint-plan', 'Sprint 1', { status: 'active', changes: ['archived-a', 'paused-e'] });

    const { stdout } = await spawnCli(['board', '--nerd-font', '--cwd', root], root, { env: { COLUMNS: '160' } });
    const archivedLine = stdout.split('\n').find((line) => line.includes('archived-a'))!;
    const pausedLine = stdout.split('\n').find((line) => line.includes('paused-e'))!;
    expect(archivedLine).toContain('\u{F1F8}');
    expect(pausedLine).toContain('\u{F04D}');
    expect(stdout).not.toContain('\u0000');

    const both = await spawnCli(['board', '--plain', '--nerd-font', '--cwd', root], root);
    expect(both.stdout).not.toContain('\u{F1F8}');
    expect(both.stdout).not.toContain('\u{F04D}');
    expect(both.stdout).not.toContain('🗑\u{FE0E}');
  }, 30_000);

  it('lists unknown in the legend for an epic without a recognized status', async () => {
    const root = await setupOpenSpecWorkspace();
    await createArtifact(root, 'epic', 'mystery', { slug: 'mystery' });

    const { stdout } = await spawnCli(['board', '--cwd', root], root, { env: { COLUMNS: '160' } });
    expect(stdout.split('\n').find((line) => line.includes('mystery'))!).toContain('?');
    expect(stdout).toContain('? unknown');

    const nerd = await spawnCli(['board', '--nerd-font', '--cwd', root], root, { env: { COLUMNS: '160' } });
    expect(nerd.stdout).toContain('\u{F059} unknown');
  }, 30_000);
});

async function setupWorkspace(): Promise<string> {
  const { root, cleanup } = await makeTempProject();
  cleanups.push(cleanup);
  await initWorkspace({ projectRoot: root, agents: ['claude'] });
  await fs.mkdir(path.join(root, 'openspec'), { recursive: true });
  await fs.writeFile(path.join(root, 'openspec', 'config.yaml'), '', 'utf8');
  return root;
}

async function writeFreshOpenSpecChange(root: string, name: string, tasks: string): Promise<void> {
  const dir = path.join(root, 'openspec', 'changes', name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, '.openspec.yaml'), 'schema: spec-driven\n', 'utf8');
  await fs.writeFile(path.join(dir, 'proposal.md'), `# ${name}\n`, 'utf8');
  await fs.writeFile(path.join(dir, 'tasks.md'), tasks, 'utf8');
}

/** A nonempty indexed board: two changes scheduled into one sprint. */
async function setupIndexedFixture(): Promise<string> {
  const root = await setupWorkspace();
  await writeFreshOpenSpecChange(root, 'add-api', '- [ ] todo\n');
  await writeFreshOpenSpecChange(root, 'add-ui', '- [ ] todo\n');
  await withEngine(root, async (engine) => {
    await engine.create({ type: 'epic', title: 'add-api', slug: 'add-api', body: '', meta: {} });
    await engine.create({ type: 'epic', title: 'add-ui', slug: 'add-ui', body: '', meta: {} });
    await engine.create({
      type: 'sprint-plan',
      title: 'Sprint 1',
      body: '',
      meta: {
        status: 'active',
        startDate: '2026-01-01',
        endDate: '2026-01-14',
        changes: ['add-api', 'add-ui'],
      },
    });
  });
  return root;
}

/** Write a canonical artifact file outside the engine, so the index never sees it. */
async function writeUnindexedArtifact(
  root: string,
  type: string,
  title: string,
  slug: string,
  meta: Record<string, unknown> = {},
): Promise<string> {
  const now = new Date().toISOString();
  const fm: ArtifactFrontmatter = {
    id: randomUUID(),
    type,
    title,
    slug,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    meta,
  };
  const filePath = path.join(root, '.spego', 'artifacts', type, `${slug}.md`);
  await fs.writeFile(filePath, renderArtifactFile(fm, ''), 'utf8');
  return filePath;
}

/** Rewrite a canonical artifact's frontmatter on disk without touching the index. */
async function editArtifactMeta(root: string, type: string, slug: string, meta: Record<string, unknown>): Promise<void> {
  const filePath = path.join(root, '.spego', 'artifacts', type, `${slug}.md`);
  const { frontmatter, body } = await readArtifactFile(filePath);
  const fm: ArtifactFrontmatter = {
    ...frontmatter,
    meta,
    revision: frontmatter.revision + 1,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(filePath, renderArtifactFile(fm, body), 'utf8');
}

async function boardJson(root: string, extra: string[] = []): Promise<MirrorBoard> {
  const res = await spawnCli(['--json', 'board', ...extra, '--cwd', root], root);
  return JSON.parse(res.stdout) as MirrorBoard;
}

function sprintSlugs(board: MirrorBoard): string[] {
  return board.sprints.flatMap((sprint) => sprint.changes.map((change) => change.slug));
}

function ungroupedSlugs(board: MirrorBoard): string[] {
  return board.ungrouped.map((change) => change.slug);
}

describe('CLI board --fresh', () => {
  it('follows canonical sprint membership edited after indexing', async () => {
    const root = await setupIndexedFixture();
    await editArtifactMeta(root, 'sprint-plan', 'sprint-1', {
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-01-14',
      changes: ['add-ui'],
    });

    const indexed = await boardJson(root);
    const fresh = await boardJson(root, ['--fresh']);

    expect(sprintSlugs(indexed)).toEqual(['add-api', 'add-ui']);
    expect(sprintSlugs(fresh)).toEqual(['add-ui']);
    expect(ungroupedSlugs(fresh)).toContain('add-api');
    expect(ungroupedSlugs(indexed)).not.toContain('add-api');
  });

  it('resolves a linked artifact that exists only on disk', async () => {
    const root = await setupWorkspace();
    await writeFreshOpenSpecChange(root, 'add-api', '- [ ] todo\n');
    const design = await writeUnindexedArtifact(root, 'design', 'API Design', 'api-design');
    const designId = (await readArtifactFile(design)).frontmatter.id;
    await withEngine(root, async (engine) => {
      await engine.create({ type: 'epic', title: 'add-api', slug: 'add-api', body: '', meta: {} });
      await engine.create({
        type: 'sprint-plan',
        title: 'Sprint 1',
        body: '',
        meta: {
          status: 'active',
          startDate: '2026-01-01',
          endDate: '2026-01-14',
          changes: ['add-api'],
          requires: ['design'],
          links: [designId],
        },
      });
    });

    const indexed = await boardJson(root);
    const fresh = await boardJson(root, ['--fresh']);

    expect(indexed.sprints[0]!.missing).toEqual(['design']);
    expect(fresh.sprints[0]!.missing).toEqual([]);
  });

  it('discovers canonical additions and removals without reindexing', async () => {
    const root = await setupWorkspace();
    await writeFreshOpenSpecChange(root, 'add-ui', '- [ ] todo\n');
    await writeFreshOpenSpecChange(root, 'add-new', '- [ ] todo\n');
    await withEngine(root, async (engine) => {
      await engine.create({ type: 'epic', title: 'add-ui', slug: 'add-ui', body: '', meta: { requires: ['design'] } });
    });
    await writeUnindexedArtifact(root, 'epic', 'add-new', 'add-new', { requires: ['design'] });
    await fs.rm(path.join(root, '.spego', 'artifacts', 'epic', 'add-ui.md'));

    const indexed = await boardJson(root);
    const fresh = await boardJson(root, ['--fresh']);

    const indexedUi = indexed.ungrouped.find((change) => change.slug === 'add-ui');
    const freshUi = fresh.ungrouped.find((change) => change.slug === 'add-ui');
    expect(indexedUi?.missing).toEqual(['design']);
    expect(freshUi?.missing).toEqual([]);

    const indexedNew = indexed.ungrouped.find((change) => change.slug === 'add-new');
    const freshNew = fresh.ungrouped.find((change) => change.slug === 'add-new');
    expect(indexedNew?.missing).toEqual([]);
    expect(freshNew?.missing).toEqual(['design']);
  });

  it('renders the canonical board with the index directory absent', async () => {
    const root = await setupIndexedFixture();
    await fs.rm(path.join(root, '.spego', 'index'), { recursive: true, force: true });

    const fresh = await boardJson(root, ['--fresh']);
    expect(sprintSlugs(fresh)).toEqual(['add-api', 'add-ui']);
  });

  it('rejects --fresh --sync before opening the engine', async () => {
    const root = await setupIndexedFixture();
    await fs.rm(path.join(root, '.spego', 'index'), { recursive: true, force: true });

    const err = await expectCliFailure(['--json', 'board', '--fresh', '--sync', '--cwd', root], root);
    const text = `${err.stdout}${err.stderr}`;
    expect(text).toContain('--fresh cannot be combined with --sync');
    expect(text).toContain('VALIDATION_FAILED');
    await expect(fs.stat(path.join(root, '.spego', 'index'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects duplicate canonical artifact ids', async () => {
    const root = await setupIndexedFixture();
    const original = path.join(root, '.spego', 'artifacts', 'epic', 'add-api.md');
    const text = await fs.readFile(original, 'utf8');
    await fs.writeFile(path.join(root, '.spego', 'artifacts', 'epic', 'add-api-copy.md'), text, 'utf8');

    const err = await expectCliFailure(['--json', 'board', '--fresh', '--cwd', root], root);
    expect(`${err.stdout}${err.stderr}`).toContain('Duplicate artifact id');
  });

  it('propagates malformed canonical frontmatter', async () => {
    const root = await setupIndexedFixture();
    await fs.writeFile(path.join(root, '.spego', 'artifacts', 'epic', 'broken.md'), 'not frontmatter\n', 'utf8');

    const err = await expectCliFailure(['--json', 'board', '--fresh', '--cwd', root], root);
    expect(`${err.stdout}${err.stderr}`).toContain('VALIDATION_FAILED');
  });

  it('rejects a symlinked canonical file', async () => {
    const root = await setupIndexedFixture();
    await fs.symlink(
      path.join(root, '.spego', 'artifacts', 'epic', 'add-api.md'),
      path.join(root, '.spego', 'artifacts', 'epic', 'alias.md'),
    );

    const err = await expectCliFailure(['--json', 'board', '--fresh', '--cwd', root], root);
    expect(`${err.stdout}${err.stderr}`).toContain('WORKSPACE_CONTAINMENT');
  });

  it('matches the indexed board exactly on a priority board', async () => {
    const root = await setupPriorityFixture();
    expect(await boardJson(root)).toEqual(await boardJson(root, ['--fresh']));
  });
});
