import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
 artifactFilePath,
 artifactTypeDir,
 resolveWorkspacePaths,
 resolveContainmentRoot,
 rejectIfSymlink,
 type WorkspacePaths,
} from '../workspace/paths.js';
import { closeIndexDb, ensureIndexSchema, openIndexDb, writeTransaction, type Db } from '../index/db.js';
import {
 getArtifactById,
 getArtifactByTypeSlug,
 listArtifacts,
 listRevisions,
 rebuildIndex,
 upsertArtifact,
 type IndexedArtifact,
 type ListOptions,
 type RebuildReport,
} from '../index/indexer.js';
import { atomicWriteFile, readArtifactFile, renderArtifactFile } from './storage.js';
import { writeRevisionSnapshot, readRevisionSnapshot } from '../index/revisions.js';
import { makeSlug, uniqueSlug } from './slug.js';
import {
 artifactFrontmatterSchema,
 type ArtifactRecord,
} from './types.js';
import {
 assertSupportedType,
 parseCreateInput,
 parseUpdateInput,
 validateArtifactMeta,
 type CreateArtifactInput,
} from './validation.js';
import { knownArtifactTypes, readConfig, type WorkspaceConfig } from '../workspace/config.js';
import { SpegoError } from '../errors.js';

export interface EngineOptions {
 /** Project root containing `.spego/`. Defaults to cwd. */
 projectRoot?: string;
}

function sprintChanges(meta: Record<string, unknown>): string[] | null {
 const changes = meta.changes;
 if (!Array.isArray(changes)) return null;
 return changes.filter((change): change is string => typeof change === 'string');
}

/** Create with `await ArtifactEngine.open(opts)`; remember to `close()`. */
export class ArtifactEngine {
 private closed = false;
 private readonly resolvedRoot: string;

 private constructor(
  public readonly paths: WorkspacePaths,
  public readonly config: WorkspaceConfig,
  private readonly db: Db,
  resolvedRoot: string,
 ) {
  this.resolvedRoot = resolvedRoot;
 }

 static async open(opts: EngineOptions = {}): Promise<ArtifactEngine> {
  const rawRoot = path.resolve(opts.projectRoot ?? process.cwd());
  const paths = resolveWorkspacePaths(rawRoot);

  // Lstat-guard owned components before resolving containment root.
  await rejectIfSymlink(paths.workspaceRoot);
  await rejectIfSymlink(paths.artifactsRoot);
  await rejectIfSymlink(paths.revisionsRoot);
  await rejectIfSymlink(paths.indexRoot);
  await rejectIfSymlink(paths.configPath);
  await rejectIfSymlink(paths.indexDbPath);

  // Resolve .spego realpath as containment root.
  const resolvedRoot = await resolveContainmentRoot(paths.workspaceRoot);

  let config: WorkspaceConfig;
  try {
   config = await readConfig(paths.configPath);
  } catch (err) {
   if (err instanceof SpegoError && err.code === 'WORKSPACE_NOT_FOUND') {
    throw new SpegoError(
     'WORKSPACE_NOT_FOUND',
     'No spego workspace at this project root. Run `spego init` first.',
     { projectRoot: paths.projectRoot },
    );
   }
   throw err;
  }

  // Reject symlinked type directories for all known types.
  const known = knownArtifactTypes(config);
  for (const t of known) {
   await rejectIfSymlink(artifactTypeDir(paths, t));
   await rejectIfSymlink(path.join(paths.revisionsRoot, t));
  }

  const db = openIndexDb(paths.indexDbPath);
  try {
   ensureIndexSchema(db);
  } catch (err) {
   closeIndexDb(db);
   throw err;
  }
  return new ArtifactEngine(paths, config, db, resolvedRoot);
 }

 close(): void {
  if (this.closed) return;
  this.closed = true;
  closeIndexDb(this.db);
 }
 renderMarkdown(record: ArtifactRecord): string {
  return renderArtifactFile(record.frontmatter, record.body);
 }

 private assertSprintChangesAvailable(meta: Record<string, unknown>, selfId?: string): void {
  if (meta.status === 'closed') return;
  const changes = sprintChanges(meta);
  if (!changes || changes.length === 0) return;
  const claimed = new Set(changes);

  for (const row of listArtifacts(this.db, { type: 'sprint-plan' })) {
   if (row.id === selfId) continue;
   if (row.meta.status === 'closed') continue;
   const ownerChanges = sprintChanges(row.meta);
   if (!ownerChanges) continue;
   const change = ownerChanges.find((name) => claimed.has(name));
   if (!change) continue;

   throw new SpegoError(
    'VALIDATION_FAILED',
    `Change "${change}" already belongs to non-closed sprint-plan ${row.slug}`,
    {
     change,
     owner: {
      id: row.id,
      type: row.type,
      slug: row.slug,
      title: row.title,
     },
    },
   );
  }
 }

 // ---------------------------------------------------------------- create

 async create(input: unknown): Promise<ArtifactRecord> {
  const data = parseCreateInput(input);
  assertSupportedType(data.type, this.config);
  const validatedMeta = validateArtifactMeta(data.type, data.meta ?? {});
  return writeTransaction(this.db, async () => {
   const now = new Date().toISOString();
   const slug = await this.resolveCreateSlug(data);
   const fm = artifactFrontmatterSchema.parse({
    id: randomUUID(),
    type: data.type,
    slug,
    title: data.title,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    meta: validatedMeta,
   });
   const filePath = artifactFilePath(this.paths, fm.type, fm.slug);
   if (fm.type === 'sprint-plan') this.assertSprintChangesAvailable(fm.meta);

   // File-first: write canonical + snapshot, then mirror to index.
   await atomicWriteFile(filePath, renderArtifactFile(fm, data.body), this.resolvedRoot);
   const snapPath = await writeRevisionSnapshot(this.paths, fm, data.body, this.resolvedRoot);
   upsertArtifact(this.db, fm, filePath, snapPath);

   return { frontmatter: fm, body: data.body, path: filePath };
  });
 }

 private async resolveCreateSlug(data: CreateArtifactInput): Promise<string> {
  const desired = data.slug ? makeSlug(data.slug) : makeSlug(data.title);
  const existing = new Set<string>();
  for (const row of listArtifacts(this.db, { type: data.type, includeDeleted: true })) {
   existing.add(row.slug);
  }
  try {
   const dirEntries = await fs.readdir(artifactTypeDir(this.paths, data.type));
   for (const entry of dirEntries) {
    if (entry.endsWith('.md')) existing.add(entry.replace(/\.md$/, ''));
   }
  } catch {
   // type dir may not exist yet — fine.
  }
  // An epic's slug IS its OpenSpec change name — the mirror's identity rule.
  // Uniquifying (foo → foo-2) would detach the epic from its change and leave
  // sync creating a fresh orphan on every run, so a taken slug — including a
  // retired epic's — fails instead of colliding.
  if (data.type === 'epic' && existing.has(desired)) {
   const holder = getArtifactByTypeSlug(this.db, 'epic', desired);
   const state = !holder ? 'unindexed' : holder.deletedAt ? 'retired' : 'active';
   throw new SpegoError(
    'VALIDATION_FAILED',
    `Epic slug "${desired}" is already taken (${state} epic); an epic slug must equal its OpenSpec change name and is never uniquified. Resolve the existing epic first.`,
    {
     type: data.type,
     slug: desired,
     existingId: holder?.id ?? null,
     existingState: state,
    },
   );
  }
  return uniqueSlug(desired, existing);
 }

 // ------------------------------------------------------------------ read

 async readById(id: string): Promise<ArtifactRecord> {
  const indexed = getArtifactById(this.db, id);
  if (!indexed || indexed.deletedAt) {
   throw new SpegoError('ARTIFACT_NOT_FOUND', `Artifact not found: ${id}`, { id });
  }
  const file = await readArtifactFile(indexed.path);
  return { ...file, path: indexed.path };
 }

 async readByTypeSlug(type: string, slug: string): Promise<ArtifactRecord> {
  assertSupportedType(type, this.config);
  const indexed = getArtifactByTypeSlug(this.db, type, slug);
  if (!indexed || indexed.deletedAt) {
   throw new SpegoError('ARTIFACT_NOT_FOUND', `Artifact not found: ${type}/${slug}`, {
    type,
    slug,
   });
  }
  const file = await readArtifactFile(indexed.path);
  return { ...file, path: indexed.path };
 }

 async readByPath(absPath: string): Promise<ArtifactRecord> {
  const file = await readArtifactFile(absPath);
  return { ...file, path: absPath };
 }

 list(opts: ListOptions = {}): IndexedArtifact[] {
  return listArtifacts(this.db, opts);
 }

 // ---------------------------------------------------------------- update

 async update(id: string, input: unknown, opts: { includeDeleted?: boolean } = {}): Promise<ArtifactRecord> {
  const data = parseUpdateInput(input);
  return writeTransaction(this.db, async () => {
   const indexed = getArtifactById(this.db, id);
   if (!indexed || (indexed.deletedAt && !opts.includeDeleted)) {
    throw new SpegoError('ARTIFACT_NOT_FOUND', `Artifact not found: ${id}`, { id });
   }

   const current = await readArtifactFile(indexed.path);

   if (
    data.expectedRevision !== undefined &&
    data.expectedRevision !== current.frontmatter.revision
   ) {
    throw new SpegoError(
     'REVISION_CONFLICT',
     `Stale revision for ${id}: expected ${data.expectedRevision}, current ${current.frontmatter.revision}`,
     {
      id,
      expectedRevision: data.expectedRevision,
      currentRevision: current.frontmatter.revision,
     },
    );
   }

   if (data.meta !== undefined) {
    data.meta = validateArtifactMeta(indexed.type, data.meta);
   }
   const nextBody = data.body ?? current.body;
   const fm = artifactFrontmatterSchema.parse({
    ...current.frontmatter,
    title: data.title ?? current.frontmatter.title,
    meta: data.meta ?? current.frontmatter.meta ?? {},
    revision: current.frontmatter.revision + 1,
    updatedAt: new Date().toISOString(),
   });
   if (fm.type === 'sprint-plan') this.assertSprintChangesAvailable(fm.meta, indexed.id);

   await atomicWriteFile(indexed.path, renderArtifactFile(fm, nextBody), this.resolvedRoot);
   const snapPath = await writeRevisionSnapshot(this.paths, fm, nextBody, this.resolvedRoot);
   upsertArtifact(this.db, fm, indexed.path, snapPath);

   return { frontmatter: fm, body: nextBody, path: indexed.path };
  });
 }

 // ---------------------------------------------------------------- delete

 /**
  * Soft delete: set `deletedAt`, bump revision, snapshot, and mirror to the
  * index. The markdown file is preserved for revision history; agents must
  * pass `includeDeleted` to see it again.
  */
 async softDelete(id: string): Promise<ArtifactRecord> {
  return writeTransaction(this.db, async () => {
   const indexed = getArtifactById(this.db, id);
   if (!indexed) {
    throw new SpegoError('ARTIFACT_NOT_FOUND', `Artifact not found: ${id}`, { id });
   }
   if (indexed.deletedAt) {
    // Idempotent: return the latest snapshot.
    const file = await readArtifactFile(indexed.path);
    return { ...file, path: indexed.path };
   }
   const current = await readArtifactFile(indexed.path);
   const fm = artifactFrontmatterSchema.parse({
    ...current.frontmatter,
    revision: current.frontmatter.revision + 1,
    updatedAt: new Date().toISOString(),
    deletedAt: new Date().toISOString(),
   });
   await atomicWriteFile(indexed.path, renderArtifactFile(fm, current.body), this.resolvedRoot);
   const snapPath = await writeRevisionSnapshot(this.paths, fm, current.body, this.resolvedRoot);
   upsertArtifact(this.db, fm, indexed.path, snapPath);
   return { frontmatter: fm, body: current.body, path: indexed.path };
  });
 }

 // ------------------------------------------------------------- revisions

 listRevisions(id: string): Array<{ revision: number; path: string; createdAt: string }> {
  return listRevisions(this.db, id);
 }

 async readRevision(id: string, revision: number): Promise<ArtifactRecord> {
  const indexed = getArtifactById(this.db, id);
  if (!indexed) {
   throw new SpegoError('ARTIFACT_NOT_FOUND', `Artifact not found: ${id}`, { id });
  }
  if (revision === indexed.revision) {
   const current = await readArtifactFile(indexed.path);
   return { ...current, path: indexed.path };
  }
  const snap = await readRevisionSnapshot(this.paths, indexed.type, indexed.slug, revision);
  return { frontmatter: snap.frontmatter, body: snap.body, path: snap.path };
 }

 // ---------------------------------------------------------------- rebuild

 async rebuildIndex(): Promise<RebuildReport> {
  const known = knownArtifactTypes(this.config);
  return writeTransaction(this.db, () => rebuildIndex(this.db, this.paths, known));
 }

 async readForIndexed(indexed: IndexedArtifact): Promise<ArtifactRecord> {
  const file = await readArtifactFile(indexed.path);
  return { ...file, path: indexed.path };
 }
}
