import { randomUUID } from 'node:crypto';
import { NodusError } from '../domain/errors.js';
import { isUuidV4 } from '../domain/ids.js';
import { createNote, type Note } from '../domain/note.js';
import { validateNotePath } from '../domain/paths.js';
import { normalizeTagList, TagValidationError } from '../domain/tags.js';
import {
  setNotePropertyValue,
  type NotePropertyValue,
  type StructuredDataIssue,
} from '../database/note-properties.js';
import { projectRelations } from '../database/relations.js';
import type { DatabaseDefinition, Property } from '../database/schema.js';
import { backlinksByTarget, outgoingLinksForNote } from '../links/backlinks.js';
import { graphFromLinkIndex } from '../links/graph.js';
import { buildLinkIndex } from '../links/link-index.js';
import { relatedNotes } from '../links/related-notes.js';
import { buildSearchIndex, searchIndex } from '../search/search-index.js';
import { isStorageError } from '../storage/errors.js';
import type { FileSystemVault } from '../storage/fs/vault.js';
import { appendToDailyNoteWithVault, formatTodayDate } from '../storage/seed.js';
import {
  buildTaskProjection,
  extractTasksFromNote,
  setTaskChecked,
  setTaskScheduledDate,
} from '../tasks/extract.js';
import { isDateOnly } from '../temporal/date.js';
import {
  formatToolError,
  formatToolSuccess,
  JSON_RPC_ERRORS,
  JsonRpcError,
  type McpResourceContent,
  type McpResourceDefinition,
  type McpResourceTemplate,
  type McpServerHandlers,
  type McpToolCallResult,
  type McpToolDefinition,
} from './protocol.js';

export interface NodusMcpToolsOptions {
  /** When true, write tools are omitted from `tools/list` and rejected if called. */
  readOnly?: boolean;
  /** Optional clock override for deterministic tests. */
  now?: () => string;
}

class McpToolError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpToolError';
    this.code = code;
    this.details = details;
  }
}

interface ToolEntry {
  definition: McpToolDefinition;
  readOnly: boolean;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

function defaultNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new McpToolError('INVALID_INPUT', `"${key}" must be a non-empty string.`);
  }
  return value.trim();
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new McpToolError('INVALID_INPUT', `"${key}" must be a string.`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalRawString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new McpToolError('INVALID_INPUT', `"${key}" must be a string.`);
  }
  return value;
}

function optionalStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new McpToolError('INVALID_INPUT', `"${key}" must be an array of strings.`);
  }
  return value;
}

function optionalLimit(args: Record<string, unknown>, defaultValue: number, maxValue: number): number {
  const value = args.limit;
  if (value === undefined || value === null) return defaultValue;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new McpToolError('INVALID_INPUT', '"limit" must be a positive integer.');
  }
  return Math.min(value, maxValue);
}

function requireUuid(args: Record<string, unknown>, key: string): string {
  const value = requireString(args, key);
  if (!isUuidV4(value)) {
    throw new McpToolError('INVALID_INPUT', `"${key}" must be a valid lowercase UUID v4.`);
  }
  return value;
}

function requireHash(args: Record<string, unknown>, key = 'expectedContentHash'): string {
  const raw = args[key];
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new McpToolError(
      'INVALID_INPUT',
      `"${key}" must be a non-empty SHA-256 hex string (pass the "contentHash" from read_note/create_note or "noteContentHash" from list_tasks).`,
    );
  }
  const value = raw.trim();
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new McpToolError('INVALID_INPUT', `"${key}" must be a 64-character lowercase SHA-256 hex string.`);
  }
  return value;
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'untitled';
}

function normalizeFolderPrefix(folder: string): string {
  return folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function resolveCreateNotePath(title: string, explicitPath?: string, folder?: string): string {
  if (explicitPath !== undefined) {
    const normalized = explicitPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const withExt = normalized.endsWith('.md') ? normalized : `${normalized}.md`;
    validateNotePath(withExt);
    return withExt;
  }
  const cleanFolder = folder !== undefined ? normalizeFolderPrefix(folder) : 'notes';
  const slug = slugifyTitle(title);
  const candidate = cleanFolder ? `${cleanFolder}/${slug}.md` : `${slug}.md`;
  validateNotePath(candidate);
  return candidate;
}

function resolveDatabaseProperty(schema: DatabaseDefinition, keyOrId: string): Property | undefined {
  const byId = schema.properties.find((prop) => prop.id === keyOrId);
  if (byId) return byId;
  const lowered = keyOrId.toLowerCase();
  return schema.properties.find((prop) => prop.name.toLowerCase() === lowered);
}

function normalizeSelectValue(property: Property, value: unknown): unknown {
  if (!property.options || property.options.length === 0 || value === null || value === undefined) {
    return value;
  }
  const resolveOne = (raw: unknown): unknown => {
    if (typeof raw !== 'string') return raw;
    if (property.options!.some((opt) => opt.id === raw)) return raw;
    const lowered = raw.toLowerCase();
    const byName = property.options!.find((opt) => opt.name.toLowerCase() === lowered);
    return byName ? byName.id : raw;
  };
  if (property.type === 'select') {
    return resolveOne(value);
  }
  if (property.type === 'multi-select' && Array.isArray(value)) {
    return value.map(resolveOne);
  }
  return value;
}

function matchesRowFilter(actual: NotePropertyValue | undefined, expected: unknown, property?: Property): boolean {
  const normalizedExpected = property ? normalizeSelectValue(property, expected) : expected;
  if (normalizedExpected === null) return actual === null || actual === undefined;
  if (actual === undefined || actual === null) return false;
  if (typeof normalizedExpected === 'string') {
    if (typeof actual === 'string') return actual.toLowerCase() === normalizedExpected.toLowerCase();
    if (Array.isArray(actual)) {
      return actual.some((item) => String(item).toLowerCase() === normalizedExpected.toLowerCase());
    }
    return String(actual).toLowerCase() === normalizedExpected.toLowerCase();
  }
  if (typeof normalizedExpected === 'number' || typeof normalizedExpected === 'boolean') {
    return actual === normalizedExpected;
  }
  if (Array.isArray(normalizedExpected) && Array.isArray(actual)) {
    return normalizedExpected.every((item) => actual.includes(item as string));
  }
  return JSON.stringify(actual) === JSON.stringify(normalizedExpected);
}

function formatCaughtError(error: unknown): McpToolCallResult {
  if (error instanceof McpToolError) {
    return formatToolError(error.code, error.message, error.details);
  }
  if (isStorageError(error)) {
    return formatToolError(error.code, error.message, error.details ? { ...error.details } : undefined);
  }
  if (error instanceof NodusError) {
    return formatToolError(error.code, error.message);
  }
  if (error instanceof TagValidationError) {
    return formatToolError('INVALID_INPUT', error.message);
  }
  const message = error instanceof Error ? error.message : String(error);
  return formatToolError('INTERNAL_ERROR', message);
}

export function createNodusMcpHandlers(
  vault: FileSystemVault,
  options: NodusMcpToolsOptions = {},
): McpServerHandlers {
  const readOnly = options.readOnly === true;
  const clock = options.now ?? defaultNow;

  const tools: ToolEntry[] = [
    // -------------------------------------------------------------------------
    // Notes & Daily Capture (5)
    // -------------------------------------------------------------------------
    {
      readOnly: true,
      definition: {
        name: 'list_notes',
        description:
          'List notes in the Nodus vault with optional folder prefix, tag filter, sorting, and limit.',
        inputSchema: {
          type: 'object',
          properties: {
            folder: {
              type: 'string',
              description: 'Optional folder prefix to filter notes (e.g. "notes/projects").',
            },
            tag: {
              type: 'string',
              description: 'Optional tag to filter notes (case-insensitive, with or without leading "#").',
            },
            sort: {
              type: 'string',
              enum: ['updated_desc', 'title_asc', 'path_asc'],
              description: 'Sort order (default: "updated_desc").',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 500,
              description: 'Maximum number of notes to return (default: 100, max: 500).',
            },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const folder = optionalString(args, 'folder');
        const tag = optionalString(args, 'tag');
        const sort = optionalString(args, 'sort') ?? 'updated_desc';
        if (sort !== 'updated_desc' && sort !== 'title_asc' && sort !== 'path_asc') {
          throw new McpToolError('INVALID_INPUT', '"sort" must be one of: updated_desc, title_asc, path_asc.');
        }
        const limit = optionalLimit(args, 100, 500);
        const folderPrefix = folder ? `${normalizeFolderPrefix(folder)}/` : null;

        let items: Array<{ id: string; path: string; title: string; updatedAt: string; tags?: string[] }>;
        if (tag !== undefined) {
          const normalizedTag = tag.replace(/^#/, '').toLowerCase();
          const snapshot = await vault.databaseRowsSnapshot();
          items = snapshot.notes
            .map(({ note }) => ({
              id: note.id,
              path: note.path,
              title: note.title,
              updatedAt: note.updatedAt,
              tags: [...note.tags],
            }))
            .filter((item) => item.tags.some((t) => t.toLowerCase() === normalizedTag));
        } else {
          items = await vault.listNotes();
        }

        if (folderPrefix !== null) {
          items = items.filter((item) => item.path.startsWith(folderPrefix));
        }

        items.sort((left, right) => {
          if (sort === 'title_asc') return left.title.localeCompare(right.title) || left.path.localeCompare(right.path);
          if (sort === 'path_asc') return left.path.localeCompare(right.path);
          return right.updatedAt.localeCompare(left.updatedAt) || left.path.localeCompare(right.path);
        });

        const total = items.length;
        return {
          total,
          returned: Math.min(total, limit),
          notes: items.slice(0, limit),
        };
      },
    },

    {
      readOnly: true,
      definition: {
        name: 'read_note',
        description:
          'Read a single Markdown note by UUID ("id") or vault-relative "path". Returns frontmatter, body, tags, aliases, and contentHash for safe optimistic updates.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'UUID v4 of the note.' },
            path: { type: 'string', description: 'Vault-relative path of the note (e.g. "notes/welcome.md").' },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const id = optionalString(args, 'id');
        const path = optionalString(args, 'path');
        if (!id && !path) {
          throw new McpToolError('INVALID_INPUT', 'Provide either "id" or "path".');
        }
        if (id && path) {
          throw new McpToolError('INVALID_INPUT', 'Provide only one of "id" or "path", not both.');
        }

        let targetId = id;
        if (!targetId && path) {
          const noteAtPath = await vault.readNoteAtPath(path.replace(/\\/g, '/').replace(/^\/+/, ''));
          targetId = noteAtPath.id;
        }
        if (!isUuidV4(targetId!)) {
          throw new McpToolError('INVALID_INPUT', '"id" must be a valid lowercase UUID v4.');
        }

        const { note, hash } = await vault.readNoteWithHash(targetId!);
        return {
          id: note.id,
          path: note.path,
          title: note.title,
          createdAt: note.createdAt,
          updatedAt: note.updatedAt,
          tags: note.tags,
          aliases: note.aliases,
          body: note.body,
          extraFrontmatter: note.extraFrontmatter,
          contentHash: hash,
        };
      },
    },

    {
      readOnly: false,
      definition: {
        name: 'create_note',
        description:
          'Create a new Markdown note in the vault with a generated UUID v4, valid YAML frontmatter, and atomic file write.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Note title.' },
            path: {
              type: 'string',
              description: 'Optional explicit vault-relative path (e.g. "notes/meeting.md"). Must end with .md.',
            },
            folder: {
              type: 'string',
              description: 'Optional folder when "path" is omitted (default: "notes").',
            },
            body: { type: 'string', description: 'Markdown body content (default: empty).' },
            tags: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional list of tags.',
            },
            aliases: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional list of aliases.',
            },
          },
          required: ['title'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async execute(args) {
        const title = requireString(args, 'title');
        const explicitPath = optionalString(args, 'path');
        const folder = optionalString(args, 'folder');
        const body = optionalRawString(args, 'body') ?? '';
        const tags = optionalStringArray(args, 'tags') ?? [];
        const aliases = optionalStringArray(args, 'aliases') ?? [];

        const path = resolveCreateNotePath(title, explicitPath, folder);
        const now = clock();
        const note = createNote({
          id: randomUUID(),
          title,
          path,
          body,
          now,
          tags,
          aliases,
        });

        await vault.createNote(note);
        const stored = await vault.readNoteWithHash(note.id);
        return {
          id: stored.note.id,
          path: stored.note.path,
          title: stored.note.title,
          updatedAt: stored.note.updatedAt,
          tags: stored.note.tags,
          contentHash: stored.hash,
        };
      },
    },

    {
      readOnly: false,
      definition: {
        name: 'update_note',
        description:
          'Update an existing note\'s title, body, tags, or aliases. Requires expectedContentHash from read_note to prevent overwriting concurrent user edits.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'UUID v4 of the note to update.' },
            expectedContentHash: {
              type: 'string',
              description: 'SHA-256 contentHash returned by read_note. Write fails with STALE_WRITE if the note changed.',
            },
            title: { type: 'string', description: 'Optional replacement title.' },
            body: { type: 'string', description: 'Optional replacement Markdown body.' },
            tags: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional replacement tag list.',
            },
            aliases: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional replacement alias list.',
            },
          },
          required: ['id', 'expectedContentHash'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const id = requireUuid(args, 'id');
        const expectedContentHash = requireHash(args, 'expectedContentHash');
        const title = optionalString(args, 'title');
        const body = optionalRawString(args, 'body');
        const tags = optionalStringArray(args, 'tags');
        const aliases = optionalStringArray(args, 'aliases');

        if (title === undefined && body === undefined && tags === undefined && aliases === undefined) {
          throw new McpToolError(
            'INVALID_INPUT',
            'Provide at least one field to update: "title", "body", "tags", or "aliases".',
          );
        }

        const current = await vault.readNoteWithHash(id);
        const normalizedTags = tags !== undefined ? normalizeTagList(tags) : current.note.tags;
        const updated: Note = {
          ...current.note,
          ...(title !== undefined ? { title } : {}),
          ...(body !== undefined ? { body } : {}),
          tags: normalizedTags,
          ...(aliases !== undefined ? { aliases } : {}),
          updatedAt: clock(),
        };

        await vault.replaceNote(updated, {
          expectedHash: expectedContentHash,
          expectedPath: current.note.path,
        });
        const stored = await vault.readNoteWithHash(id);
        return {
          id: stored.note.id,
          path: stored.note.path,
          title: stored.note.title,
          updatedAt: stored.note.updatedAt,
          tags: stored.note.tags,
          contentHash: stored.hash,
        };
      },
    },

    {
      readOnly: false,
      definition: {
        name: 'append_daily_note',
        description:
          'Append a quick note or Markdown task (e.g. "- [ ] Follow up") to today\'s daily note (or a specific YYYY-MM-DD daily note), creating it if missing.',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Text to append to the daily note.' },
            date: { type: 'string', description: 'Optional YYYY-MM-DD date (default: today).' },
            timeLabel: { type: 'string', description: 'Optional timestamp prefix such as "14:30".' },
          },
          required: ['text'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async execute(args) {
        const text = requireString(args, 'text');
        const date = optionalString(args, 'date') ?? formatTodayDate();
        if (!isDateOnly(date)) {
          throw new McpToolError('INVALID_INPUT', '"date" must use YYYY-MM-DD format.');
        }
        const timeLabel = optionalString(args, 'timeLabel');
        const appended = await appendToDailyNoteWithVault(vault, text, {
          todayDate: date,
          ...(timeLabel !== undefined ? { timeLabel } : {}),
          now: clock(),
        });
        return {
          noteId: appended.noteId,
          path: appended.path,
          date,
          contentHash: appended.hash,
        };
      },
    },

    // -------------------------------------------------------------------------
    // Search & Knowledge Graph (3)
    // -------------------------------------------------------------------------
    {
      readOnly: true,
      definition: {
        name: 'search_vault',
        description:
          'Full-text search across note titles, aliases, tags, properties, and Markdown bodies. Supports Nodus query syntax (e.g. tag:work).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query string.' },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              description: 'Maximum results to return (default: 20, max: 100).',
            },
          },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const query = requireString(args, 'query');
        const limit = optionalLimit(args, 20, 100);
        const [snapshot, propertyCatalog] = await Promise.all([
          vault.databaseRowsSnapshot(),
          vault.readPropertyCatalogWithHash().catch(() => ({ catalog: { properties: [] }, hash: null })),
        ]);
        const notes = snapshot.notes.map(({ note }) => note);
        const index = buildSearchIndex(notes, propertyCatalog.catalog);
        const results = searchIndex(index, query, limit);
        return {
          query,
          total: results.length,
          results: results.map((result) => ({
            id: result.id,
            title: result.title,
            path: result.path,
            updatedAt: result.updatedAt,
            snippet: result.snippet,
            matchedFields: result.matchedFields,
          })),
        };
      },
    },

    {
      readOnly: true,
      definition: {
        name: 'get_note_links',
        description:
          'Inspect a note\'s outgoing [[wikilinks]], incoming backlinks, and unresolved links.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'UUID v4 of the note.' },
          },
          required: ['id'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const id = requireUuid(args, 'id');
        const snapshot = await vault.databaseRowsSnapshot();
        const notes = snapshot.notes.map(({ note }) => note);
        const target = notes.find((note) => note.id === id);
        if (!target) {
          throw new McpToolError('NOT_FOUND', `Note not found: ${id}`);
        }
        const linkIndex = buildLinkIndex(notes);
        const outgoing = outgoingLinksForNote(linkIndex, id);
        const backlinks = backlinksByTarget(linkIndex).get(id) ?? [];
        const unresolved = outgoing
          .filter((link) => link.resolution.status === 'unresolved')
          .map((link) => ({ raw: link.raw, target: link.target, line: link.line }));

        return {
          noteId: target.id,
          title: target.title,
          path: target.path,
          outgoing: outgoing.map((link) => ({
            raw: link.raw,
            target: link.target,
            line: link.line,
            status: link.resolution.status,
            ...(link.targetId ? { targetId: link.targetId } : {}),
            ...(link.targetTitle ? { targetTitle: link.targetTitle } : {}),
            ...(link.targetPath ? { targetPath: link.targetPath } : {}),
          })),
          backlinks,
          unresolved,
        };
      },
    },

    {
      readOnly: true,
      definition: {
        name: 'get_related_notes',
        description:
          'Find notes related to a given note using both wikilink graph proximity and lexical text similarity.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'UUID v4 of the source note.' },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 20,
              description: 'Maximum related notes to return (default: 6, max: 20).',
            },
          },
          required: ['id'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const id = requireUuid(args, 'id');
        const limit = optionalLimit(args, 6, 20);
        const snapshot = await vault.databaseRowsSnapshot();
        const notes = snapshot.notes.map(({ note }) => note);
        const target = notes.find((note) => note.id === id);
        if (!target) {
          throw new McpToolError('NOT_FOUND', `Note not found: ${id}`);
        }
        const linkIndex = buildLinkIndex(notes);
        const graph = graphFromLinkIndex(linkIndex);
        const searchIdx = buildSearchIndex(notes);
        const recommendations = relatedNotes(linkIndex, graph, id, {
          limit,
          retrieval: searchIdx.retrieval,
        });
        return {
          noteId: id,
          related: recommendations.map((entry) => ({
            id: entry.note.id,
            title: entry.note.title,
            path: entry.note.path,
            score: Number(entry.score.toFixed(4)),
            reasons: entry.reasons,
          })),
        };
      },
    },

    // -------------------------------------------------------------------------
    // Databases & Rows (4)
    // -------------------------------------------------------------------------
    {
      readOnly: true,
      definition: {
        name: 'list_databases',
        description: 'List all structured databases in the vault with their IDs, names, paths, and property counts.',
        inputSchema: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute() {
        const databases = await vault.listDatabases();
        return { total: databases.length, databases };
      },
    },

    {
      readOnly: true,
      definition: {
        name: 'get_database',
        description:
          'Read a database\'s full schema (properties, types, select options, relations, formulas) and its saved views.',
        inputSchema: {
          type: 'object',
          properties: {
            databaseId: { type: 'string', description: 'UUID v4 of the database.' },
          },
          required: ['databaseId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const databaseId = requireUuid(args, 'databaseId');
        const [database, views] = await Promise.all([
          vault.readDatabase(databaseId),
          vault.listDatabaseViews(databaseId),
        ]);
        return {
          database,
          views: views.map((entry) => ({
            id: entry.view.id,
            name: entry.view.name,
            type: entry.view.type,
            path: entry.path,
          })),
        };
      },
    },

    {
      readOnly: true,
      definition: {
        name: 'query_database_rows',
        description:
          'Query projected rows of a database (including computed formulas, rollups, and relations) with optional property filters and limit.',
        inputSchema: {
          type: 'object',
          properties: {
            databaseId: { type: 'string', description: 'UUID v4 of the database.' },
            filters: {
              type: 'object',
              description:
                'Optional map of property ID or property name to expected value (all conditions must match).',
              additionalProperties: true,
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 500,
              description: 'Maximum rows to return (default: 100, max: 500).',
            },
          },
          required: ['databaseId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const databaseId = requireUuid(args, 'databaseId');
        const limit = optionalLimit(args, 100, 500);
        const rawFilters = args.filters;
        if (rawFilters !== undefined && (typeof rawFilters !== 'object' || rawFilters === null || Array.isArray(rawFilters))) {
          throw new McpToolError('INVALID_INPUT', '"filters" must be a JSON object mapping property IDs or names to values.');
        }

        const snapshot = await vault.databaseRowsSnapshot();
        const schemaEntry = snapshot.databases.find((entry) => entry.database.id === databaseId);
        if (!schemaEntry) {
          throw new McpToolError('NOT_FOUND', `Database not found: ${databaseId}`);
        }

        const schemas = new Map(snapshot.databases.map(({ database }) => [database.id, database]));
        const notes = snapshot.notes.map(({ note }) => note);
        const hashes = new Map(snapshot.notes.map(({ note, hash }) => [note.id, hash]));
        const graph = projectRelations(notes, schemas);

        const resolvedFilters: Array<{ property: Property; expected: unknown }> = [];
        if (rawFilters) {
          for (const [key, expected] of Object.entries(rawFilters as Record<string, unknown>)) {
            const prop = resolveDatabaseProperty(schemaEntry.database, key);
            if (!prop) {
              throw new McpToolError(
                'INVALID_INPUT',
                `Unknown property "${key}" in database "${schemaEntry.database.name}".`,
              );
            }
            resolvedFilters.push({ property: prop, expected });
          }
        }

        const allRows = notes.flatMap((note) => {
          const row = graph.rows.get(note.id)?.get(databaseId);
          if (!row) return [];
          return [
            {
              noteId: row.noteId,
              path: row.path,
              title: note.title,
              updatedAt: note.updatedAt,
              contentHash: hashes.get(note.id) ?? '',
              values: row.values,
            },
          ];
        });

        const filteredRows =
          resolvedFilters.length === 0
            ? allRows
            : allRows.filter((row) =>
                resolvedFilters.every(({ property, expected }) =>
                  matchesRowFilter(row.values[property.id], expected, property),
                ),
              );

        const diagnostics = graph.diagnostics.filter((issue) => issue.databaseId === databaseId);
        return {
          databaseId,
          databaseName: schemaEntry.database.name,
          schemaHash: schemaEntry.hash,
          totalRows: filteredRows.length,
          returnedRows: Math.min(filteredRows.length, limit),
          rows: filteredRows.slice(0, limit),
          diagnostics,
        };
      },
    },

    {
      readOnly: false,
      definition: {
        name: 'upsert_database_row',
        description:
          'Create a new row note in a database (omit noteId, provide title) or update typed properties on an existing row (provide noteId and expectedContentHash). Property keys may be property IDs or property names; values are validated against the database schema.',
        inputSchema: {
          type: 'object',
          properties: {
            databaseId: { type: 'string', description: 'UUID v4 of the target database.' },
            noteId: {
              type: 'string',
              description: 'UUID v4 of an existing row note to update. Omit to create a new row note.',
            },
            expectedContentHash: {
              type: 'string',
              description: 'Required when updating an existing row (noteId provided) to prevent stale overwrites.',
            },
            title: { type: 'string', description: 'Required when creating a new row note.' },
            path: { type: 'string', description: 'Optional explicit path when creating a new row note.' },
            folder: { type: 'string', description: 'Optional folder when creating a new row note (default: "notes").' },
            body: { type: 'string', description: 'Optional Markdown body when creating a new row note.' },
            properties: {
              type: 'object',
              description:
                'Map of property ID or property name to value. Pass null to clear a property value.',
              additionalProperties: true,
            },
          },
          required: ['databaseId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async execute(args) {
        const databaseId = requireUuid(args, 'databaseId');
        const noteIdArg = optionalString(args, 'noteId');
        const rawProps = args.properties;
        if (rawProps !== undefined && (typeof rawProps !== 'object' || rawProps === null || Array.isArray(rawProps))) {
          throw new McpToolError('INVALID_INPUT', '"properties" must be a JSON object.');
        }

        const snapshot = await vault.databaseRowsSnapshot();
        const schemaEntry = snapshot.databases.find((entry) => entry.database.id === databaseId);
        if (!schemaEntry) {
          throw new McpToolError('NOT_FOUND', `Database not found: ${databaseId}`);
        }
        const schemas = new Map(snapshot.databases.map(({ database }) => [database.id, database]));

        const propertyEntries: Array<{ property: Property; value: unknown }> = [];
        if (rawProps) {
          for (const [key, value] of Object.entries(rawProps as Record<string, unknown>)) {
            const prop = resolveDatabaseProperty(schemaEntry.database, key);
            if (!prop) {
              throw new McpToolError(
                'INVALID_INPUT',
                `Unknown property "${key}" in database "${schemaEntry.database.name}".`,
              );
            }
            propertyEntries.push({ property: prop, value: normalizeSelectValue(prop, value) });
          }
        }

        const now = clock();
        let targetNoteId: string;
        let currentHash: string;
        let created = false;

        if (noteIdArg !== undefined) {
          if (!isUuidV4(noteIdArg)) {
            throw new McpToolError('INVALID_INPUT', '"noteId" must be a valid lowercase UUID v4.');
          }
          if (propertyEntries.length === 0) {
            throw new McpToolError('INVALID_INPUT', 'Updating an existing row requires at least one entry in "properties".');
          }
          currentHash = requireHash(args, 'expectedContentHash');
          targetNoteId = noteIdArg;
        } else {
          const title = requireString(args, 'title');
          const explicitPath = optionalString(args, 'path');
          const folder = optionalString(args, 'folder');
          const body = optionalRawString(args, 'body') ?? '';
          const path = resolveCreateNotePath(title, explicitPath, folder);
          const candidateId = randomUUID();
          const draftNote = createNote({
            id: candidateId,
            title,
            path,
            body,
            now,
          });

          // Dry-run validate every property value before writing the new note to disk so invalid inputs never leave orphan notes.
          let simulatedExtra = draftNote.extraFrontmatter;
          for (const { property, value } of propertyEntries) {
            const check = setNotePropertyValue(
              { id: draftNote.id, path: draftNote.path, extraFrontmatter: simulatedExtra },
              schemas,
              {
                databaseId,
                propertyId: property.id,
                ...(value === null ? { remove: true } : { value }),
                confirmCreate: true,
              },
            );
            if (!check.ok) {
              const issues = 'issues' in check ? check.issues : [];
              throw new McpToolError(
                'VALIDATION_FAILED',
                `Invalid value for property "${property.name}".`,
                { propertyId: property.id, issues },
              );
            }
            simulatedExtra = check.extraFrontmatter;
          }

          await vault.createNote(draftNote);
          const stored = await vault.readNoteWithHash(draftNote.id);
          targetNoteId = stored.note.id;
          currentHash = stored.hash;
          created = true;
        }

        if (created && propertyEntries.length === 0) {
          const res = await vault.setNoteProperty(
            targetNoteId,
            { databaseId, membershipOnly: true, confirmCreate: true },
            { expectedHash: currentHash, now },
          );
          if (!res.ok) {
            const issues: StructuredDataIssue[] = 'issues' in res ? res.issues : [];
            throw new McpToolError('VALIDATION_FAILED', 'Failed to add note to database.', { issues });
          }
        } else {
          for (const { property, value } of propertyEntries) {
            const res = await vault.setNoteProperty(
              targetNoteId,
              {
                databaseId,
                propertyId: property.id,
                ...(value === null ? { remove: true } : { value }),
                confirmCreate: true,
              },
              { expectedHash: currentHash, now },
            );
            if (!res.ok) {
              const issues: StructuredDataIssue[] = 'issues' in res ? res.issues : [];
              throw new McpToolError(
                'VALIDATION_FAILED',
                `Failed to set property "${property.name}".`,
                { propertyId: property.id, issues },
              );
            }
            const refreshed = await vault.readNoteWithHash(targetNoteId);
            currentHash = refreshed.hash;
          }
        }

        const refreshedSnapshot = await vault.databaseRowsSnapshot();
        const refreshedSchemas = new Map(refreshedSnapshot.databases.map(({ database }) => [database.id, database]));
        const refreshedNotes = refreshedSnapshot.notes.map(({ note }) => note);
        const refreshedGraph = projectRelations(refreshedNotes, refreshedSchemas);
        const finalNote = refreshedSnapshot.notes.find(({ note }) => note.id === targetNoteId);
        const finalRow = refreshedGraph.rows.get(targetNoteId)?.get(databaseId);

        return {
          created,
          databaseId,
          noteId: targetNoteId,
          path: finalNote?.note.path ?? '',
          title: finalNote?.note.title ?? '',
          updatedAt: finalNote?.note.updatedAt ?? now,
          contentHash: finalNote?.hash ?? currentHash,
          values: finalRow?.values ?? {},
        };
      },
    },

    // -------------------------------------------------------------------------
    // Tasks (2)
    // -------------------------------------------------------------------------
    {
      readOnly: true,
      definition: {
        name: 'list_tasks',
        description:
          'Extract Markdown checkbox tasks across the vault with optional filtering by status, due date, priority, or noteId.',
        inputSchema: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['all', 'open', 'completed'],
              description: 'Filter by completion status (default: "open").',
            },
            due: {
              type: 'string',
              description: 'Optional YYYY-MM-DD due date filter.',
            },
            priority: {
              type: 'string',
              enum: ['low', 'medium', 'high'],
              description: 'Optional priority filter.',
            },
            noteId: {
              type: 'string',
              description: 'Optional UUID v4 to restrict tasks to a single note.',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 500,
              description: 'Maximum tasks to return (default: 100, max: 500).',
            },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const status = optionalString(args, 'status') ?? 'open';
        if (status !== 'all' && status !== 'open' && status !== 'completed') {
          throw new McpToolError('INVALID_INPUT', '"status" must be one of: all, open, completed.');
        }
        const due = optionalString(args, 'due');
        if (due !== undefined && !isDateOnly(due)) {
          throw new McpToolError('INVALID_INPUT', '"due" must use YYYY-MM-DD format.');
        }
        const priority = optionalString(args, 'priority');
        if (priority !== undefined && priority !== 'low' && priority !== 'medium' && priority !== 'high') {
          throw new McpToolError('INVALID_INPUT', '"priority" must be one of: low, medium, high.');
        }
        const noteId = optionalString(args, 'noteId');
        if (noteId !== undefined && !isUuidV4(noteId)) {
          throw new McpToolError('INVALID_INPUT', '"noteId" must be a valid lowercase UUID v4.');
        }
        const limit = optionalLimit(args, 100, 500);

        const snapshot = await vault.databaseRowsSnapshot();
        const notes = snapshot.notes.map(({ note }) => note);
        const hashes = new Map(snapshot.notes.map(({ note, hash }) => [note.id, hash]));
        const projection = buildTaskProjection(notes, hashes);

        const filtered = projection.tasks.filter((task) => {
          if (status === 'open' && task.checked) return false;
          if (status === 'completed' && !task.checked) return false;
          if (due !== undefined && task.dueDate !== due) return false;
          if (priority !== undefined && task.priority !== priority) return false;
          if (noteId !== undefined && task.noteId !== noteId) return false;
          return true;
        });

        return {
          counts: projection.counts,
          matched: filtered.length,
          returned: Math.min(filtered.length, limit),
          tasks: filtered.slice(0, limit).map((task) => ({
            id: task.id,
            noteId: task.noteId,
            noteTitle: task.noteTitle,
            notePath: task.notePath,
            noteContentHash: task.noteContentHash,
            line: task.line,
            text: task.text,
            checked: task.checked,
            dueDate: task.dueDate,
            scheduledDate: task.scheduledDate ?? null,
            priority: task.priority,
            heading: task.heading,
          })),
        };
      },
    },

    {
      readOnly: false,
      definition: {
        name: 'toggle_task',
        description:
          'Check/uncheck a Markdown task or set its scheduled date (YYYY-MM-DD) safely using optimistic concurrency.',
        inputSchema: {
          type: 'object',
          properties: {
            noteId: { type: 'string', description: 'UUID v4 of the note containing the task.' },
            taskId: { type: 'string', description: 'Task ID returned by list_tasks.' },
            expectedContentHash: {
              type: 'string',
              description: 'noteContentHash from list_tasks or contentHash from read_note.',
            },
            checked: { type: 'boolean', description: 'Optional desired checked state.' },
            scheduledDate: { type: 'string', description: 'Optional YYYY-MM-DD scheduled date.' },
          },
          required: ['noteId', 'taskId', 'expectedContentHash'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async execute(args) {
        const noteId = requireUuid(args, 'noteId');
        const taskId = requireString(args, 'taskId');
        const expectedContentHash = requireHash(args, 'expectedContentHash');
        const checked = args.checked;
        if (checked !== undefined && typeof checked !== 'boolean') {
          throw new McpToolError('INVALID_INPUT', '"checked" must be a boolean.');
        }
        const scheduledDate = optionalString(args, 'scheduledDate');
        if (scheduledDate !== undefined && !isDateOnly(scheduledDate)) {
          throw new McpToolError('INVALID_INPUT', '"scheduledDate" must use YYYY-MM-DD format.');
        }
        if (checked === undefined && scheduledDate === undefined) {
          throw new McpToolError('INVALID_INPUT', 'Provide at least one of "checked" or "scheduledDate".');
        }

        const current = await vault.readNoteWithHash(noteId);
        if (current.hash !== expectedContentHash) {
          throw new McpToolError('STALE_WRITE', 'Note changed on disk since it was read.', {
            currentHash: current.hash,
          });
        }

        const tasks = extractTasksFromNote(current.note, current.hash);
        const task = tasks.find((item) => item.id === taskId);
        if (!task) {
          throw new McpToolError('NOT_FOUND', `Task "${taskId}" was not found in note "${noteId}".`);
        }

        let nextBody = current.note.body;
        let workingTask = task;
        if (checked !== undefined) {
          nextBody = setTaskChecked(nextBody, workingTask, checked);
          workingTask = { ...workingTask, checked };
        }
        if (scheduledDate !== undefined) {
          nextBody = setTaskScheduledDate(nextBody, workingTask, scheduledDate);
        }

        await vault.replaceNote(
          {
            ...current.note,
            body: nextBody,
            updatedAt: clock(),
          },
          { expectedHash: expectedContentHash, expectedPath: current.note.path },
        );

        const stored = await vault.readNoteWithHash(noteId);
        const updatedTask = extractTasksFromNote(stored.note, stored.hash).find((item) => item.id === taskId);
        return {
          noteId,
          taskId,
          checked: updatedTask?.checked ?? (checked ?? task.checked),
          scheduledDate: updatedTask?.scheduledDate ?? scheduledDate ?? task.scheduledDate,
          contentHash: stored.hash,
        };
      },
    },
  ];

  const activeTools = readOnly ? tools.filter((entry) => entry.readOnly) : tools;
  const byName = new Map(activeTools.map((entry) => [entry.definition.name, entry]));

  return {
    listTools(): McpToolDefinition[] {
      return activeTools.map((entry) => entry.definition);
    },

    async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
      const entry = byName.get(name);
      if (!entry) {
        const existsWhenWritable = readOnly && tools.some((t) => t.definition.name === name);
        if (existsWhenWritable) {
          return formatToolError(
            'READ_ONLY',
            `Tool "${name}" is disabled because the Nodus MCP server is running with --read-only.`,
          );
        }
        return formatToolError('UNKNOWN_TOOL', `Unknown tool: ${name}`);
      }

      try {
        const result = await entry.execute(args);
        return formatToolSuccess(result);
      } catch (error) {
        return formatCaughtError(error);
      }
    },

    async listResources(): Promise<McpResourceDefinition[]> {
      const [notes, databases] = await Promise.all([vault.listNotes(), vault.listDatabases()]);
      const resources: McpResourceDefinition[] = [
        {
          uri: 'nodus://vault/overview',
          name: 'Vault Overview',
          description: 'Summary counts of notes, databases, views, folders, and tasks in this Nodus vault.',
          mimeType: 'application/json',
        },
      ];
      for (const db of databases) {
        resources.push({
          uri: `nodus://database/${db.id}`,
          name: `Database: ${db.name}`,
          description: `${db.propertyCount} properties (${db.path})`,
          mimeType: 'application/json',
        });
      }
      for (const note of notes.slice(0, 200)) {
        resources.push({
          uri: `nodus://note/${note.id}`,
          name: note.title,
          description: note.path,
          mimeType: 'text/markdown',
        });
      }
      return resources;
    },

    listResourceTemplates(): McpResourceTemplate[] {
      return [
        {
          uriTemplate: 'nodus://note/{id}',
          name: 'Nodus Note',
          description: 'Raw Markdown content (with YAML frontmatter) of a note by UUID v4.',
          mimeType: 'text/markdown',
        },
        {
          uriTemplate: 'nodus://database/{id}',
          name: 'Nodus Database Schema',
          description: 'Portable JSON schema definition of a database by UUID v4.',
          mimeType: 'application/json',
        },
      ];
    },

    async readResource(uri: string): Promise<McpResourceContent> {
      if (uri === 'nodus://vault/overview') {
        const [snapshot, folders, views] = await Promise.all([
          vault.databaseRowsSnapshot(),
          vault.listFolders(),
          vault.listDatabaseViews(),
        ]);
        const notes = snapshot.notes.map(({ note }) => note);
        const hashes = new Map(snapshot.notes.map(({ note, hash }) => [note.id, hash]));
        const tasks = buildTaskProjection(notes, hashes);
        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              readOnly,
              counts: {
                notes: notes.length,
                databases: snapshot.databases.length,
                databaseViews: views.length,
                folders: folders.length,
                tasks: tasks.counts,
              },
              databases: snapshot.databases.map(({ database }) => ({
                id: database.id,
                name: database.name,
                propertyCount: database.properties.length,
              })),
            },
            null,
            2,
          ),
        };
      }

      if (uri.startsWith('nodus://note/')) {
        const id = uri.slice('nodus://note/'.length);
        if (!isUuidV4(id)) {
          throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, `Invalid note UUID in URI: ${uri}`);
        }
        try {
          const { text } = await vault.readNoteWithHash(id);
          return { uri, mimeType: 'text/markdown', text };
        } catch (error) {
          if (isStorageError(error) && error.code === 'NOT_FOUND') {
            throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, `Note not found: ${id}`);
          }
          throw error;
        }
      }

      if (uri.startsWith('nodus://database/')) {
        const id = uri.slice('nodus://database/'.length);
        if (!isUuidV4(id)) {
          throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, `Invalid database UUID in URI: ${uri}`);
        }
        try {
          const database = await vault.readDatabase(id);
          return { uri, mimeType: 'application/json', text: JSON.stringify(database, null, 2) };
        } catch (error) {
          if (isStorageError(error) && error.code === 'NOT_FOUND') {
            throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, `Database not found: ${id}`);
          }
          throw error;
        }
      }

      throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, `Unsupported resource URI: ${uri}`);
    },
  };
}
