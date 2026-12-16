import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ArtifactEngine } from '../src/artifacts/engine.js';
import { parseArtifactFile, renderArtifactFile } from '../src/artifacts/storage.js';
import type { ArtifactFrontmatter } from '../src/artifacts/types.js';
import { initWorkspace } from '../src/workspace/init.js';
import { SpegoError } from '../src/errors.js';
import { openIndexDb } from '../src/index/db.js';
import { makeTempProject } from './helpers.js';

describe('artifact CRUD', () => {
  let root: string;
  let cleanup: () => Promise<void>;
  let engine: ArtifactEngine;

  beforeEach(async () => {
    ({ root, cleanup } = await makeTempProject());
    await initWorkspace({ projectRoot: root, agents: ['claude'] });
    engine = await ArtifactEngine.open({ projectRoot: root });
  });

  afterEach(async () => {
    engine.close();
    await cleanup();
  });

  it('creates a PRD with frontmatter and rendered markdown', async () => {
    const created = await engine.create({
      type: 'prd',
      title: 'Pricing Page Redesign',
      body: '## Goals\n- Lift conversion.\n',
    });

    expect(created.frontmatter.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.frontmatter.type).toBe('prd');
    expect(created.frontmatter.slug).toBe('pricing-page-redesign');
    expect(created.frontmatter.revision).toBe(1);
    expect(created.path).toMatch(/\.spego\/artifacts\/prd\/pricing-page-redesign\.md$/);

    const onDisk = await fs.readFile(created.path, 'utf8');
    expect(onDisk).toMatch(/^---\n/);
    expect(onDisk).toMatch(/title: ["']?Pricing Page Redesign["']?/);
    expect(onDisk).toContain('## Goals');
  });

  it('rejects unsupported artifact types', async () => {
    await expect(
      engine.create({ type: 'roadmap', title: 'X', body: '' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARTIFACT_TYPE' });
  });

  it('rejects missing title', async () => {
    await expect(
      engine.create({ type: 'prd', body: 'no title' } as unknown),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('reads by id and by type+slug', async () => {
    const created = await engine.create({ type: 'api', title: 'Auth API', body: 'spec' });

    const byId = await engine.readById(created.frontmatter.id);
    expect(byId.frontmatter.title).toBe('Auth API');
    expect(byId.body.trim()).toBe('spec');

    const byPair = await engine.readByTypeSlug('api', 'auth-api');
    expect(byPair.frontmatter.id).toBe(created.frontmatter.id);
  });

  it('rejects artifact types with path separators', async () => {
    await expect(
      engine.create({ type: '../etc', title: 'Evil', body: '' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARTIFACT_TYPE' });
  });

  it('returns ARTIFACT_NOT_FOUND for unknown id', async () => {
    await expect(engine.readById('00000000-0000-0000-0000-000000000000')).rejects.toBeInstanceOf(
      SpegoError,
    );
  });

  it('updates and bumps the revision; preserves history', async () => {
    const created = await engine.create({
      type: 'prd',
      title: 'P1',
      body: 'first',
    });
    const v2 = await engine.update(created.frontmatter.id, { body: 'second' });
    expect(v2.frontmatter.revision).toBe(2);
    expect(v2.body.trim()).toBe('second');

    const rev1 = await engine.readRevision(created.frontmatter.id, 1);
    expect(rev1.body.trim()).toBe('first');
    expect(rev1.frontmatter.revision).toBe(1);
  });

  it('rejects stale revision update', async () => {
    const created = await engine.create({ type: 'prd', title: 'P', body: 'x' });
    await engine.update(created.frontmatter.id, { body: 'y' }); // → rev 2

    await expect(
      engine.update(created.frontmatter.id, { body: 'z', expectedRevision: 1 }),
    ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  });

  it('rejects overlapping updates on the same connection', async () => {
    const created = await engine.create({ type: 'prd', title: 'PRD', body: 'first' });
    const id = created.frontmatter.id;
    const results = await Promise.allSettled([
      engine.update(id, { body: 'accepted', expectedRevision: 1 }),
      engine.update(id, { body: 'competing', expectedRevision: 1 }),
    ]);

    expect(results).toMatchObject([
      { status: 'fulfilled', value: { frontmatter: { revision: 2 } } },
      { status: 'rejected', reason: { code: 'WRITE_FAILED', details: { reason: 'workspace-busy' } } },
    ]);
    expect(await engine.readById(id)).toMatchObject({ body: 'accepted' });
    expect(await engine.readRevision(id, 1)).toMatchObject({ body: 'first' });
    expect(engine.listRevisions(id).map((item) => item.revision)).toEqual([1, 2]);
  });

  it('rejects mutations during another connection’s write and allows retry after release', async () => {
    const created = await engine.create({ type: 'prd', title: 'PRD', body: 'first' });
    const id = created.frontmatter.id;
    const competing = openIndexDb(engine.paths.indexDbPath);
    try {
      competing.exec('BEGIN IMMEDIATE');
      const operations = [
        () => engine.create({ type: 'prd', title: 'Competing', body: 'never written' }),
        () => engine.update(id, { body: 'competing', expectedRevision: 1 }),
        () => engine.softDelete(id),
        () => engine.rebuildIndex(),
      ];
      for (const operation of operations) {
        await expect(operation()).rejects.toMatchObject({
          code: 'WRITE_FAILED',
          details: { reason: 'workspace-busy' },
        });
      }

      const reader = await ArtifactEngine.open({ projectRoot: root });
      try {
        expect(await reader.readById(id)).toMatchObject({ body: 'first', frontmatter: { revision: 1 } });
        expect(reader.list().map((item) => item.id)).toEqual([id]);
      } finally {
        reader.close();
      }
      await expect(fs.readdir(path.dirname(created.path))).resolves.toEqual(['prd.md']);
      expect(engine.listRevisions(id).map((item) => item.revision)).toEqual([1]);
    } finally {
      competing.close();
    }

    const updated = await engine.update(id, { body: 'retry', expectedRevision: 1 });
    expect(updated).toMatchObject({ body: 'retry', frontmatter: { revision: 2 } });
  });

  it('soft-deletes and excludes from default listing', async () => {
    const a = await engine.create({ type: 'risk', title: 'Risk A', body: '' });
    const b = await engine.create({ type: 'risk', title: 'Risk B', body: '' });
    await engine.softDelete(a.frontmatter.id);

    const visible = engine.list({ type: 'risk' });
    expect(visible.map((r) => r.id)).toEqual([b.frontmatter.id]);

    const all = engine.list({ type: 'risk', includeDeleted: true });
    expect(all.map((r) => r.id).sort()).toEqual(
      [a.frontmatter.id, b.frontmatter.id].sort(),
    );

    // History remains accessible
    const rev1 = await engine.readRevision(a.frontmatter.id, 1);
    expect(rev1.frontmatter.deletedAt ?? null).toBe(null);
  });

  it('disambiguates duplicate slugs', async () => {
    const a = await engine.create({ type: 'design', title: 'Onboarding Flow', body: '' });
    const b = await engine.create({ type: 'design', title: 'Onboarding Flow', body: '' });
    expect(a.frontmatter.slug).toBe('onboarding-flow');
    expect(b.frontmatter.slug).toBe('onboarding-flow-2');
  });

  it('never uniquifies an epic slug taken by an active epic', async () => {
    await engine.create({ type: 'epic', title: 'Add auth', slug: 'add-auth', body: '' });
    // An epic slug IS its change name; a silent -2 suffix would orphan the
    // epic from its change and leave sync recreating one on every run.
    await expect(
      engine.create({ type: 'epic', title: 'Add auth', slug: 'add-auth', body: '' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('never uniquifies an epic slug taken by a retired epic', async () => {
    const epic = await engine.create({ type: 'epic', title: 'Add auth', slug: 'add-auth', body: '' });
    await engine.softDelete(epic.frontmatter.id);
    await expect(
      engine.create({ type: 'epic', title: 'Add auth', slug: 'add-auth', body: '' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: expect.objectContaining({ existingState: 'retired' }),
    });
  });

  it('never uniquifies an epic slug taken by an unindexed file', async () => {
    const dir = path.join(root, '.spego', 'artifacts', 'epic');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'add-auth.md'), 'stray');
    await expect(
      engine.create({ type: 'epic', title: 'Add auth', slug: 'add-auth', body: '' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('unindexed epic'),
      details: expect.objectContaining({ existingState: 'unindexed', existingId: null }),
    });
  });

  it('reads artifact by file path', async () => {
    const created = await engine.create({ type: 'api', title: 'REST API', body: 'openapi spec' });

    const byPath = await engine.readByPath(created.path);
    expect(byPath.frontmatter.id).toBe(created.frontmatter.id);
    expect(byPath.body.trim()).toBe('openapi spec');
  });

  it('validates meta against per-type schema on create', async () => {
    const created = await engine.create({
      type: 'risk',
      title: 'Data Loss',
      body: 'risk body',
      meta: { severity: 'high', likelihood: 'medium', status: 'open' },
    });
    expect(created.frontmatter.meta).toMatchObject({ severity: 'high' });

    await expect(
      engine.create({
        type: 'risk',
        title: 'Bad Risk',
        body: '',
        meta: { severity: 'impossible' as unknown as string },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('artifact storage round-trip', () => {
  const frontmatter: ArtifactFrontmatter = {
    id: '11111111-1111-4111-8111-111111111111',
    type: 'design',
    title: 'Round-trip fixture',
    slug: 'round-trip-fixture',
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    meta: {},
  };

  it('parse(render(fm, body)).body equals a newline-free body', () => {
    const body = 'Body without a trailing newline';

    const parsed = parseArtifactFile(renderArtifactFile(frontmatter, body), 'round-trip.md');

    expect(parsed.body).toBe(body);
  });

  it('keeps the frontmatter identical across a round trip', () => {
    const parsed = parseArtifactFile(renderArtifactFile(frontmatter, 'Second body'), 'round-trip.md');

    expect(parsed.frontmatter).toEqual(frontmatter);
  });
});
