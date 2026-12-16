export interface InputField {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'json';
  required: boolean;
  description: string;
  positional?: boolean;
}

import { BUILTIN_ARTIFACT_TYPES } from '../artifacts/types.js';

export interface CommandMeta {
  name: string;
  description: string;
  slashName: string;
  category: 'workspace' | 'artifact' | 'view' | 'planning';
  inputSchema: Record<string, InputField>;
  outputModes: ('markdown' | 'json')[];
  artifactType?: string;
  artifactTypes?: string[];
}

export const COMMAND_REGISTRY: CommandMeta[] = [
  {
    name: 'init',
    description: 'Initialize a .spego/ workspace in the current project',
    slashName: '/spego:init',
    category: 'workspace',
    inputSchema: {
      agents: { name: 'agents', type: 'string', required: false, description: 'Comma-separated list of agent toolchains' },
      force: { name: 'force', type: 'boolean', required: false, description: 'Overwrite config without deleting artifacts' },
      demo: { name: 'demo', type: 'string', required: false, description: 'Set the demo preference (true or false)' },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'create',
    description: 'Create an artifact',
    slashName: '/spego:create',
    category: 'artifact',
    inputSchema: {
      type: { name: 'type', type: 'string', required: true, description: 'Artifact type, e.g. prd|api|architecture' },
      title: { name: 'title', type: 'string', required: true, description: 'Artifact title' },
      slug: { name: 'slug', type: 'string', required: false, description: 'Optional explicit slug' },
      body: { name: 'body', type: 'string', required: false, description: 'Inline markdown body' },
      bodyFile: { name: 'bodyFile', type: 'string', required: false, description: 'Read markdown body from a file' },
      meta: { name: 'meta', type: 'json', required: false, description: 'JSON object of metadata' },
    },
    outputModes: ['markdown', 'json'],
    artifactTypes: [...BUILTIN_ARTIFACT_TYPES],
  },
  {
    name: 'read',
    description: 'Read an artifact by id or type+slug',
    slashName: '/spego:read',
    category: 'artifact',
    inputSchema: {
      id: { name: 'id', type: 'string', required: false, description: 'Artifact id' },
      type: { name: 'type', type: 'string', required: false, description: 'Artifact type (with --slug)' },
      slug: { name: 'slug', type: 'string', required: false, description: 'Artifact slug (with --type)' },
      path: { name: 'path', type: 'string', required: false, description: 'Read artifact by absolute file path' },
      revision: { name: 'revision', type: 'number', required: false, description: 'Specific revision number' },
    },
    outputModes: ['markdown', 'json'],
    artifactTypes: [...BUILTIN_ARTIFACT_TYPES],
  },
  {
    name: 'update',
    description: 'Update an artifact (requires id)',
    slashName: '/spego:update',
    category: 'artifact',
    inputSchema: {
      id: { name: 'id', type: 'string', required: true, description: 'Artifact id' },
      title: { name: 'title', type: 'string', required: false, description: 'New title' },
      body: { name: 'body', type: 'string', required: false, description: 'New markdown body' },
      bodyFile: { name: 'bodyFile', type: 'string', required: false, description: 'Read body from file' },
      meta: { name: 'meta', type: 'json', required: false, description: 'Replace metadata (JSON object)' },
      expectedRevision: { name: 'expectedRevision', type: 'number', required: false, description: 'Expected current revision (optimistic concurrency)' },
    },
    outputModes: ['markdown', 'json'],
    artifactTypes: [...BUILTIN_ARTIFACT_TYPES],
  },
  {
    name: 'delete',
    description: 'Soft-delete an artifact',
    slashName: '/spego:delete',
    category: 'artifact',
    inputSchema: {
      id: { name: 'id', type: 'string', required: true, description: 'Artifact id' },
    },
    outputModes: ['markdown', 'json'],
    artifactTypes: [...BUILTIN_ARTIFACT_TYPES],
  },
  {
    name: 'list',
    description: 'List artifacts',
    slashName: '/spego:list',
    category: 'artifact',
    inputSchema: {
      type: { name: 'type', type: 'string', required: false, description: 'Filter by type' },
      includeDeleted: { name: 'includeDeleted', type: 'boolean', required: false, description: 'Include soft-deleted artifacts' },
    },
    outputModes: ['markdown', 'json'],
    artifactTypes: [...BUILTIN_ARTIFACT_TYPES],
  },
  {
    name: 'view',
    description: 'Overview of artifacts; --detail exports the full markdown bundle',
    slashName: '/spego:view',
    category: 'view',
    inputSchema: {
      type: { name: 'type', type: 'string', required: false, description: 'Filter by type' },
      id: { name: 'id', type: 'string', required: false, description: 'Limit to a single artifact' },
      revision: { name: 'revision', type: 'number', required: false, description: 'Specific revision (requires --id)' },
      includeDeleted: { name: 'includeDeleted', type: 'boolean', required: false, description: 'Include soft-deleted artifacts' },
      detail: { name: 'detail', type: 'boolean', required: false, description: 'Print full artifact bodies' },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'status',
    description: 'Report workspace status',
    slashName: '/spego:status',
    category: 'workspace',
    inputSchema: {},
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'skills',
    description: 'Regenerate agent skill files',
    slashName: '/spego:skills',
    category: 'workspace',
    inputSchema: {
      cwd: { name: 'cwd', type: 'string', required: false, description: 'Project root' },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'epics',
    description: 'List epics or get a single epic by change name',
    slashName: '/spego:epics',
    category: 'planning',
    inputSchema: {
      name: { name: 'name', type: 'string', required: false, description: 'Change name to get a single epic', positional: true },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'tasks',
    description: 'List tasks for a change or get a single task',
    slashName: '/spego:tasks',
    category: 'planning',
    inputSchema: {
      change: { name: 'change', type: 'string', required: true, description: 'Change or epic name', positional: true },
      task: { name: 'task', type: 'string', required: false, description: 'Task id to get a single task', positional: true },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'sprints',
    description: 'List sprint plans in board order',
    slashName: '/spego:sprints',
    category: 'planning',
    inputSchema: {},
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'sync',
    description: 'Reconcile the delivery mirror: create missing epics, close finished sprints, retire epics of archived changes',
    slashName: '/spego:sync',
    category: 'planning',
    inputSchema: {
      dryRun: { name: 'dryRun', type: 'boolean', required: false, description: 'Derive and print the plan without applying' },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'record',
    description: 'Record one measured run (flow hours) against a change',
    slashName: '/spego:record',
    category: 'planning',
    inputSchema: {
      change: { name: 'change', type: 'string', required: true, description: 'OpenSpec change slug', positional: true },
      flow: { name: 'flow', type: 'string', required: true, description: 'Flow that ran the change' },
      hours: { name: 'hours', type: 'number', required: true, description: 'Elapsed Flow Hours for this run' },
      expectedRevision: { name: 'expectedRevision', type: 'number', required: false, description: 'Expected current epic revision (optimistic concurrency)' },
    },
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'workflows',
    description: 'List available workflow skills',
    slashName: '/spego:workflows',
    category: 'planning',
    inputSchema: {},
    outputModes: ['markdown', 'json'],
  },
  {
    name: 'board',
    description: 'Show the delivery board with per-change plan state and signals; --sync reconciles before render',
    slashName: '/spego:board',
    category: 'planning',
    inputSchema: {
      graph: { name: 'graph', type: 'boolean', required: false, description: 'Show dependency graph' },
      gaps: { name: 'gaps', type: 'boolean', required: false, description: 'Show gaps, missing artifacts, and blockers' },
      plain: { name: 'plain', type: 'boolean', required: false, description: 'Disable ANSI color in human output' },
      nerdFont: { name: 'nerdFont', type: 'boolean', required: false, description: 'Render status icons with Nerd Fonts glyphs; --plain wins over it' },
      archived: { name: 'archived', type: 'boolean', required: false, description: 'Include archived changes in the ungrouped list' },
      closed: { name: 'closed', type: 'boolean', required: false, description: 'Show closed and completed sprints (does not affect --archived, which only controls the ungrouped list)' },
      sync: { name: 'sync', type: 'boolean', required: false, description: 'Apply the mechanical reconciliation plan before rendering' },
      fresh: { name: 'fresh', type: 'boolean', required: false, description: 'Read canonical artifact metadata instead of indexed rows' },
    },
    outputModes: ['markdown', 'json'],
  },
];

export function getCommandByName(name: string): CommandMeta | undefined {
  return COMMAND_REGISTRY.find((c) => c.name === name);
}
