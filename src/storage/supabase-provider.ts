import { createHash } from 'node:crypto';
import { StorageError } from './errors.js';
import type { FileMeta, VaultStorageProvider } from './provider.js';

export const SUPABASE_BYOB_DEFAULT_TABLE = 'nodus_files';
export const SUPABASE_BYOB_DEFAULT_BUCKET = 'nodus-attachments';

export const SUPABASE_BYOB_SETUP_SQL = `-- Run in your Supabase SQL Editor (one-time BYOB Notion-style workspace setup)
create table if not exists public.nodus_files (
  workspace_id text not null default 'default',
  path text not null,
  content text not null,
  content_hash text not null,
  size integer not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, path)
);

create index if not exists nodus_files_workspace_prefix_idx
  on public.nodus_files (workspace_id, path text_pattern_ops);

-- Notion-like structured pages
create table if not exists public.nodus_notes (
  workspace_id text not null default 'default',
  id uuid not null,
  path text not null,
  title text not null,
  body_md text not null default '',
  tags text[] not null default '{}',
  aliases text[] not null default '{}',
  icon text,
  frontmatter jsonb not null default '{}'::jsonb,
  content_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, path)
);

create index if not exists nodus_notes_tags_gin_idx
  on public.nodus_notes using gin (tags);

-- Notion-like database schemas (Tables / Kanban / Calendar / Gallery / List)
create table if not exists public.nodus_databases (
  workspace_id text not null default 'default',
  id uuid not null,
  name text not null,
  properties jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id)
);

-- Relational rows connecting notes to typed database properties
create table if not exists public.nodus_database_rows (
  workspace_id text not null default 'default',
  database_id uuid not null,
  note_id uuid not null,
  values jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, database_id, note_id),
  foreign key (workspace_id, database_id) references public.nodus_databases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, note_id) references public.nodus_notes (workspace_id, id) on delete cascade
);

create index if not exists nodus_database_rows_values_gin_idx
  on public.nodus_database_rows using gin (values);

-- Saved database views (filters, sorts, board grouping, column widths/order)
create table if not exists public.nodus_database_views (
  workspace_id text not null default 'default',
  id uuid not null,
  database_id uuid not null,
  name text not null,
  layout text not null check (layout in ('table', 'kanban', 'list', 'calendar', 'gallery')),
  config jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, database_id) references public.nodus_databases (workspace_id, id) on delete cascade
);

alter table public.nodus_files enable row level security;
alter table public.nodus_notes enable row level security;
alter table public.nodus_databases enable row level security;
alter table public.nodus_database_rows enable row level security;
alter table public.nodus_database_views enable row level security;

-- Personal BYOB policies (replace with auth.uid() rules if multi-user Auth is enabled)
drop policy if exists "nodus_byob_all" on public.nodus_files;
create policy "nodus_byob_all" on public.nodus_files for all using (true) with check (true);

drop policy if exists "nodus_notes_all" on public.nodus_notes;
create policy "nodus_notes_all" on public.nodus_notes for all using (true) with check (true);

drop policy if exists "nodus_databases_all" on public.nodus_databases;
create policy "nodus_databases_all" on public.nodus_databases for all using (true) with check (true);

drop policy if exists "nodus_database_rows_all" on public.nodus_database_rows;
create policy "nodus_database_rows_all" on public.nodus_database_rows for all using (true) with check (true);

drop policy if exists "nodus_database_views_all" on public.nodus_database_views;
create policy "nodus_database_views_all" on public.nodus_database_views for all using (true) with check (true);

insert into storage.buckets (id, name, public)
values ('nodus-attachments', 'nodus-attachments', false)
on conflict (id) do nothing;

drop policy if exists "nodus_attachments_all" on storage.objects;
create policy "nodus_attachments_all"
  on storage.objects
  for all
  using (bucket_id = 'nodus-attachments')
  with check (bucket_id = 'nodus-attachments');
`;

export interface SupabaseStorageProviderOptions {
  supabaseUrl: string;
  anonKey: string;
  workspaceId?: string;
  tableName?: string;
  bucketName?: string;
  fetchImpl?: typeof fetch;
}

export interface SupabaseConnectionCheckResult {
  ok: boolean;
  tableReady: boolean;
  bucketReady: boolean;
  structuredTablesReady: boolean;
  message: string;
}

export interface StructuredSupabaseSnapshot {
  notes: Array<{
    id: string;
    path: string;
    title: string;
    body_md: string;
    tags: string[];
    aliases: string[];
    icon: string | null;
    frontmatter: Record<string, unknown>;
    content_hash: string;
    created_at: string;
    updated_at: string;
  }>;
  databases: Array<{
    id: string;
    name: string;
    properties: unknown[];
    updated_at: string;
  }>;
  rows: Array<{
    database_id: string;
    note_id: string;
    values: Record<string, unknown>;
    updated_at: string;
  }>;
  views: Array<{
    id: string;
    database_id: string;
    name: string;
    layout: string;
    config: Record<string, unknown>;
    sort_order: number;
    updated_at: string;
  }>;
}

export interface StructuredSupabaseSyncCounts {
  notes: number;
  databases: number;
  rows: number;
  views: number;
}

export interface SupabaseWorkspacePurgeResult {
  workspaceId: string;
  deletedFiles: number;
  deletedAttachments: number;
  structuredTablesCleared: boolean;
}

interface SupabaseFileRow {
  workspace_id?: string;
  path: string;
  content?: string;
  content_hash: string;
  size: number;
  updated_at: string;
}

function sha256Hex(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

function normalizeRelativePath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new StorageError('UNSAFE_PATH', 'Path must be a non-empty relative string');
  }
  if (rawPath.startsWith('/') || rawPath.endsWith('/') || rawPath.includes('\\') || /[\u0000-\u001f\u007f]/.test(rawPath)) {
    throw new StorageError('UNSAFE_PATH', `Path "${rawPath}" is not a valid vault-relative path`, { path: rawPath });
  }
  const segments = rawPath.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new StorageError('UNSAFE_PATH', `Path "${rawPath}" contains invalid path segments`, { path: rawPath });
  }
  return segments.join('/');
}

function normalizePrefix(prefix?: string): string {
  if (prefix === undefined || prefix === '') return '';
  const trimmed = prefix.replace(/\/+$/, '');
  if (trimmed === '') return '';
  return normalizeRelativePath(trimmed);
}

const SUPABASE_LIST_PAGE_SIZE = 1_000;
const SUPABASE_MAX_LIST_PAGES = 100;

function isPrivateOrLinkLocalIp(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (bare === '::1' || bare === '0:0:0:0:0:0:0:1' || bare.startsWith('fe80:') || bare.startsWith('fc') || bare.startsWith('fd')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function escapePostgrestFilterValue(value: string): string {
  if (!/[,()"\\*]/.test(value)) return value;
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

export function normalizeSupabaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new StorageError('INVALID_INPUT', 'Supabase URL must be a valid URL (for example https://xyzcompany.supabase.co).');
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (!isHttps && !isLocalHttp) {
    throw new StorageError('INVALID_INPUT', 'Supabase URL must use HTTPS (except localhost / 127.0.0.1 for local development).');
  }
  if (isHttps && isPrivateOrLinkLocalIp(parsed.hostname)) {
    throw new StorageError('INVALID_INPUT', 'Supabase HTTPS URL must not target a private, loopback, or link-local IP address.');
  }
  return trimmed;
}

function rowToFileMeta(row: SupabaseFileRow): FileMeta {
  return {
    path: row.path,
    updatedAt: row.updated_at,
    contentHash: row.content_hash,
    size: row.size,
  };
}

/**
 * BYOB Supabase implementation of `VaultStorageProvider`.
 *
 * Persists text vault files in a Postgres table (`nodus_files` via PostgREST)
 * with optimistic SHA-256 hash checks, and exposes attachment helpers for the
 * `nodus-attachments` Supabase Storage bucket.
 */
export class SupabaseStorageProvider implements VaultStorageProvider {
  readonly baseUrl: string;
  readonly workspaceId: string;
  readonly tableName: string;
  readonly bucketName: string;
  private readonly anonKey: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: SupabaseStorageProviderOptions) {
    this.baseUrl = normalizeSupabaseUrl(options.supabaseUrl);
    const anonKey = options.anonKey.trim();
    if (anonKey === '') {
      throw new StorageError('INVALID_INPUT', 'Supabase anon key is required.');
    }
    this.anonKey = anonKey;
    const workspaceId = (options.workspaceId ?? 'default').trim();
    if (workspaceId === '' || !/^[a-zA-Z0-9._-]+$/.test(workspaceId)) {
      throw new StorageError('INVALID_INPUT', 'Workspace ID must match /^[a-zA-Z0-9._-]+$/.');
    }
    this.workspaceId = workspaceId;
    this.tableName = options.tableName ?? SUPABASE_BYOB_DEFAULT_TABLE;
    this.bucketName = options.bucketName ?? SUPABASE_BYOB_DEFAULT_BUCKET;
    const baseFetch = options.fetchImpl ?? fetch;
    // Never follow HTTP redirects: a 3xx target would receive the `apikey` /
    // `Authorization` headers cross-origin or over plain HTTP, leaking the
    // anon key and bypassing `normalizeSupabaseUrl`'s HTTPS validation.
    this.fetchFn = (input, init) => baseFetch(input, { ...init, redirect: 'error' });
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      apikey: this.anonKey,
      Authorization: `Bearer ${this.anonKey}`,
      ...extra,
    };
  }

  private tableUrl(table: string, query?: URLSearchParams): string {
    const base = `${this.baseUrl}/rest/v1/${encodeURIComponent(table)}`;
    return query && query.size > 0 ? `${base}?${query.toString()}` : base;
  }

  private restUrl(query?: URLSearchParams): string {
    return this.tableUrl(this.tableName, query);
  }

  private storageObjectUrl(objectPath: string): string {
    const encodedSegments = objectPath.split('/').map((part) => encodeURIComponent(part)).join('/');
    return `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucketName)}/${encodedSegments}`;
  }

  private async requestJson<T>(url: string, init: RequestInit, contextPath?: string): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchFn(url, init);
    } catch (error) {
      throw new StorageError(
        'STORAGE_FAILURE',
        `Unable to reach Supabase backend: ${error instanceof Error ? error.message : String(error)}`,
        contextPath === undefined ? {} : { path: contextPath },
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new StorageError(
        'STORAGE_FAILURE',
        `Supabase request failed (${response.status}): ${detail || response.statusText}`,
        contextPath === undefined ? {} : { path: contextPath },
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }
    const text = await response.text();
    if (text.trim() === '') return undefined as T;
    return JSON.parse(text) as T;
  }

  async testConnection(): Promise<SupabaseConnectionCheckResult> {
    const query = new URLSearchParams({
      select: 'path',
      workspace_id: `eq.${this.workspaceId}`,
      limit: '1',
    });

    let tableReady = false;
    try {
      await this.requestJson<SupabaseFileRow[]>(this.restUrl(query), {
        method: 'GET',
        headers: this.headers(),
      });
      tableReady = true;
    } catch (error) {
      return {
        ok: false,
        tableReady: false,
        bucketReady: false,
        structuredTablesReady: false,
        message: error instanceof Error ? error.message : 'Failed to query nodus_files table.',
      };
    }

    let bucketReady = false;
    try {
      const bucketRes = await this.fetchFn(
        `${this.baseUrl}/storage/v1/object/list/${encodeURIComponent(this.bucketName)}`,
        {
          method: 'POST',
          headers: this.headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ prefix: `${this.workspaceId}/`, limit: 1 }),
        },
      );
      bucketReady = bucketRes.ok;
    } catch {
      bucketReady = false;
    }

    let structuredTablesReady = false;
    try {
      await this.requestJson<Array<{ id: string }>>(
        this.tableUrl('nodus_databases', new URLSearchParams({ select: 'id', workspace_id: `eq.${this.workspaceId}`, limit: '1' })),
        { method: 'GET', headers: this.headers() },
      );
      structuredTablesReady = true;
    } catch {
      structuredTablesReady = false;
    }

    return {
      ok: tableReady && bucketReady,
      tableReady,
      bucketReady,
      structuredTablesReady,
      message: tableReady && bucketReady
        ? structuredTablesReady
          ? `Connected to ${this.baseUrl} (workspace "${this.workspaceId}", Notion tables ready).`
          : `Connected to ${this.baseUrl} (workspace "${this.workspaceId}"). Re-run SQL Setup to enable structured Notion tables.`
        : tableReady
          ? `Connected to table "${this.tableName}", but bucket "${this.bucketName}" could not be listed (run setup SQL to create the bucket/policy).`
          : `Could not reach table "${this.tableName}".`,
    };
  }

  async listFiles(prefix?: string): Promise<FileMeta[]> {
    const normalizedPrefix = normalizePrefix(prefix);
    const allRows: SupabaseFileRow[] = [];
    const seenPaths = new Set<string>();

    for (let page = 0; page < SUPABASE_MAX_LIST_PAGES; page += 1) {
      const offset = page * SUPABASE_LIST_PAGE_SIZE;
      const query = new URLSearchParams({
        select: 'path,content_hash,size,updated_at',
        workspace_id: `eq.${this.workspaceId}`,
        order: 'path.asc',
        limit: String(SUPABASE_LIST_PAGE_SIZE),
        offset: String(offset),
      });
      if (normalizedPrefix !== '') {
        const eqVal = escapePostgrestFilterValue(normalizedPrefix);
        const likeVal = escapePostgrestFilterValue(`${normalizedPrefix}/*`);
        query.set('or', `(path.eq.${eqVal},path.like.${likeVal})`);
      }

      const rows = await this.requestJson<SupabaseFileRow[]>(this.restUrl(query), {
        method: 'GET',
        headers: this.headers(),
      });

      let addedThisPage = 0;
      for (const row of rows) {
        if (!seenPaths.has(row.path)) {
          seenPaths.add(row.path);
          allRows.push(row);
          addedThisPage += 1;
        }
      }

      if (rows.length < SUPABASE_LIST_PAGE_SIZE) {
        return allRows.map(rowToFileMeta);
      }

      if (addedThisPage === 0) {
        throw new StorageError(
          'STORAGE_FAILURE',
          'Supabase file listing did not advance across pages; refusing partial list to prevent data loss.',
        );
      }
    }

    throw new StorageError(
      'STORAGE_FAILURE',
      `Supabase file listing exceeded maximum pagination limit (${SUPABASE_LIST_PAGE_SIZE * SUPABASE_MAX_LIST_PAGES} files).`,
    );
  }

  async exists(path: string): Promise<boolean> {
    const normalized = normalizeRelativePath(path);
    const query = new URLSearchParams({
      select: 'path',
      workspace_id: `eq.${this.workspaceId}`,
      path: `eq.${normalized}`,
      limit: '1',
    });
    const rows = await this.requestJson<Array<{ path: string }>>(this.restUrl(query), {
      method: 'GET',
      headers: this.headers(),
    }, normalized);
    return rows.length > 0;
  }

  private async readRow(normalizedPath: string): Promise<SupabaseFileRow | null> {
    const query = new URLSearchParams({
      select: 'path,content,content_hash,size,updated_at',
      workspace_id: `eq.${this.workspaceId}`,
      path: `eq.${normalizedPath}`,
      limit: '1',
    });
    const rows = await this.requestJson<SupabaseFileRow[]>(this.restUrl(query), {
      method: 'GET',
      headers: this.headers(),
    }, normalizedPath);
    return rows[0] ?? null;
  }

  async readFile(path: string): Promise<string> {
    const normalized = normalizeRelativePath(path);
    const row = await this.readRow(normalized);
    if (row === null || typeof row.content !== 'string') {
      throw new StorageError('NOT_FOUND', `Remote file "${normalized}" was not found`, { path: normalized });
    }
    return row.content;
  }

  async writeFile(path: string, content: string, expectedHash?: string): Promise<FileMeta> {
    const normalized = normalizeRelativePath(path);
    const size = Buffer.byteLength(content, 'utf8');
    const contentHash = sha256Hex(content);
    const updatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

    if (expectedHash !== undefined) {
      const current = await this.readRow(normalized);
      const currentHash = current?.content_hash;
      if (expectedHash === '') {
        if (current !== null) {
          throw new StorageError(
            'STALE_WRITE',
            `Remote file "${normalized}" already exists (current SHA-256: ${currentHash}); no write occurred`,
            { path: normalized, details: { paths: [normalized], ...(currentHash ? { currentHash } : {}) } },
          );
        }
      } else if (currentHash !== expectedHash) {
        throw new StorageError(
          'STALE_WRITE',
          `Remote file "${normalized}" changed remotely${currentHash ? ` (current SHA-256: ${currentHash})` : ' or no longer exists'}; no write occurred`,
          { path: normalized, details: { paths: [normalized], ...(currentHash ? { currentHash } : {}) } },
        );
      }

      if (current === null) {
        const rows = await this.requestJson<SupabaseFileRow[]>(this.restUrl(), {
          method: 'POST',
          headers: this.headers({
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          }),
          body: JSON.stringify({
            workspace_id: this.workspaceId,
            path: normalized,
            content,
            content_hash: contentHash,
            size,
            updated_at: updatedAt,
          }),
        }, normalized);
        const inserted = rows[0];
        if (!inserted) {
          throw new StorageError('STORAGE_FAILURE', `Remote insert did not return metadata for "${normalized}"`, { path: normalized });
        }
        return rowToFileMeta(inserted);
      }

      const patchQuery = new URLSearchParams({
        workspace_id: `eq.${this.workspaceId}`,
        path: `eq.${normalized}`,
        content_hash: `eq.${expectedHash}`,
      });
      const updatedRows = await this.requestJson<SupabaseFileRow[]>(this.restUrl(patchQuery), {
        method: 'PATCH',
        headers: this.headers({
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        }),
        body: JSON.stringify({
          content,
          content_hash: contentHash,
          size,
          updated_at: updatedAt,
        }),
      }, normalized);
      const updated = updatedRows[0];
      if (!updated) {
        throw new StorageError(
          'STALE_WRITE',
          `Remote file "${normalized}" changed concurrently before write committed`,
          { path: normalized, details: { paths: [normalized] } },
        );
      }
      return rowToFileMeta(updated);
    }

    const upsertQuery = new URLSearchParams({ on_conflict: 'workspace_id,path' });
    const rows = await this.requestJson<SupabaseFileRow[]>(this.restUrl(upsertQuery), {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=representation',
      }),
      body: JSON.stringify({
        workspace_id: this.workspaceId,
        path: normalized,
        content,
        content_hash: contentHash,
        size,
        updated_at: updatedAt,
      }),
    }, normalized);
    const written = rows[0];
    if (!written) {
      return { path: normalized, contentHash, size, updatedAt };
    }
    return rowToFileMeta(written);
  }

  async deleteFile(path: string): Promise<void> {
    const normalized = normalizeRelativePath(path);
    const query = new URLSearchParams({
      workspace_id: `eq.${this.workspaceId}`,
      path: `eq.${normalized}`,
    });
    await this.requestJson<unknown>(this.restUrl(query), {
      method: 'DELETE',
      headers: this.headers(),
    }, normalized);
  }

  async uploadAttachment(relativePath: string, bytes: Uint8Array, contentType = 'application/octet-stream'): Promise<{ path: string; contentHash: string; size: number }> {
    const normalized = normalizeRelativePath(relativePath);
    const objectKey = `${this.workspaceId}/${normalized}`;
    const response = await this.fetchFn(this.storageObjectUrl(objectKey), {
      method: 'POST',
      headers: this.headers({
        'Content-Type': contentType,
        'x-upsert': 'true',
      }),
      body: Buffer.from(bytes),
    }).catch((error: unknown) => {
      throw new StorageError(
        'STORAGE_FAILURE',
        `Attachment upload failed for "${normalized}": ${error instanceof Error ? error.message : String(error)}`,
        { path: normalized },
      );
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new StorageError(
        'STORAGE_FAILURE',
        `Attachment upload failed (${response.status}) for "${normalized}": ${detail || response.statusText}`,
        { path: normalized },
      );
    }

    return {
      path: normalized,
      contentHash: sha256Hex(bytes),
      size: bytes.byteLength,
    };
  }

  async downloadAttachment(relativePath: string): Promise<Uint8Array> {
    const normalized = normalizeRelativePath(relativePath);
    const objectKey = `${this.workspaceId}/${normalized}`;
    const response = await this.fetchFn(this.storageObjectUrl(objectKey), {
      method: 'GET',
      headers: this.headers(),
    }).catch((error: unknown) => {
      throw new StorageError(
        'STORAGE_FAILURE',
        `Attachment download failed for "${normalized}": ${error instanceof Error ? error.message : String(error)}`,
        { path: normalized },
      );
    });

    if (response.status === 404) {
      throw new StorageError('NOT_FOUND', `Remote attachment "${normalized}" was not found`, { path: normalized });
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new StorageError(
        'STORAGE_FAILURE',
        `Attachment download failed (${response.status}) for "${normalized}": ${detail || response.statusText}`,
        { path: normalized },
      );
    }

    return new Uint8Array(await response.arrayBuffer());
  }

  async deleteAttachment(relativePath: string): Promise<void> {
    const normalized = normalizeRelativePath(relativePath);
    const objectKey = `${this.workspaceId}/${normalized}`;
    const response = await this.fetchFn(this.storageObjectUrl(objectKey), {
      method: 'DELETE',
      headers: this.headers(),
    }).catch((error: unknown) => {
      throw new StorageError(
        'STORAGE_FAILURE',
        `Attachment delete failed for "${normalized}": ${error instanceof Error ? error.message : String(error)}`,
        { path: normalized },
      );
    });
    if (!response.ok && response.status !== 404) {
      const detail = await response.text().catch(() => '');
      throw new StorageError(
        'STORAGE_FAILURE',
        `Attachment delete failed (${response.status}) for "${normalized}": ${detail || response.statusText}`,
        { path: normalized },
      );
    }
  }

  /**
   * Mirrors normalized pages, database schemas, typed rows, and saved views
   * into the Notion-style Supabase Postgres tables (`nodus_notes`,
   * `nodus_databases`, `nodus_database_rows`, `nodus_database_views`).
   * Returns `null` cleanly if structured tables have not been provisioned yet.
   */
  async syncStructuredSnapshot(snapshot: StructuredSupabaseSnapshot): Promise<StructuredSupabaseSyncCounts | null> {
    const probe = await this.fetchFn(
      this.tableUrl('nodus_databases', new URLSearchParams({ select: 'id', workspace_id: `eq.${this.workspaceId}`, limit: '1' })),
      { method: 'GET', headers: this.headers() },
    ).catch(() => null);
    if (!probe || !probe.ok) {
      return null;
    }

    const replaceWorkspaceTable = async (
      table: string,
      records: Array<Record<string, unknown>>,
      onConflict: string,
    ) => {
      await this.requestJson<unknown>(
        this.tableUrl(table, new URLSearchParams({ workspace_id: `eq.${this.workspaceId}` })),
        { method: 'DELETE', headers: this.headers() },
      );
      if (records.length === 0) return;
      await this.requestJson<unknown>(
        this.tableUrl(table, new URLSearchParams({ on_conflict: onConflict })),
        {
          method: 'POST',
          headers: this.headers({
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          }),
          body: JSON.stringify(records),
        },
      );
    };

    // Delete child tables before parent tables (foreign keys cascade too), then insert parents first.
    await this.requestJson<unknown>(
      this.tableUrl('nodus_database_views', new URLSearchParams({ workspace_id: `eq.${this.workspaceId}` })),
      { method: 'DELETE', headers: this.headers() },
    );
    await this.requestJson<unknown>(
      this.tableUrl('nodus_database_rows', new URLSearchParams({ workspace_id: `eq.${this.workspaceId}` })),
      { method: 'DELETE', headers: this.headers() },
    );

    await replaceWorkspaceTable(
      'nodus_notes',
      snapshot.notes.map((n) => ({ workspace_id: this.workspaceId, ...n })),
      'workspace_id,id',
    );
    await replaceWorkspaceTable(
      'nodus_databases',
      snapshot.databases.map((d) => ({ workspace_id: this.workspaceId, ...d })),
      'workspace_id,id',
    );
    if (snapshot.rows.length > 0) {
      await this.requestJson<unknown>(
        this.tableUrl('nodus_database_rows', new URLSearchParams({ on_conflict: 'workspace_id,database_id,note_id' })),
        {
          method: 'POST',
          headers: this.headers({
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          }),
          body: JSON.stringify(snapshot.rows.map((r) => ({ workspace_id: this.workspaceId, ...r }))),
        },
      );
    }
    if (snapshot.views.length > 0) {
      await this.requestJson<unknown>(
        this.tableUrl('nodus_database_views', new URLSearchParams({ on_conflict: 'workspace_id,id' })),
        {
          method: 'POST',
          headers: this.headers({
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          }),
          body: JSON.stringify(snapshot.views.map((v) => ({ workspace_id: this.workspaceId, ...v }))),
        },
      );
    }

    return {
      notes: snapshot.notes.length,
      databases: snapshot.databases.length,
      rows: snapshot.rows.length,
      views: snapshot.views.length,
    };
  }

  /**
   * Deletes a single mirrored note row from `nodus_notes` (cascading any
   * `nodus_database_rows` referencing it). Returns `false` if structured tables
   * are not provisioned yet.
   */
  async deleteStructuredNoteByPath(relativePath: string): Promise<boolean> {
    const normalized = normalizeRelativePath(relativePath);
    const response = await this.fetchFn(
      this.tableUrl(
        'nodus_notes',
        new URLSearchParams({
          workspace_id: `eq.${this.workspaceId}`,
          path: `eq.${normalized}`,
        }),
      ),
      { method: 'DELETE', headers: this.headers() },
    ).catch(() => null);
    if (!response) return false;
    if (response.status === 404) return false;
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      if (detail.includes('PGRST205') || detail.includes('42P01')) return false;
      throw new StorageError(
        'STORAGE_FAILURE',
        `Structured note delete failed (${response.status}) for "${normalized}": ${detail || response.statusText}`,
        { path: normalized },
      );
    }
    return true;
  }

  /**
   * Lists all attachment object paths stored under `${workspaceId}/` in the
   * configured Supabase Storage bucket. Returns paths relative to the workspace.
   */
  async listAttachmentPaths(): Promise<string[]> {
    const results: string[] = [];
    const listUrl = `${this.baseUrl}/storage/v1/object/list/${encodeURIComponent(this.bucketName)}`;

    const walk = async (prefix: string, relativePrefix: string): Promise<void> => {
      let offset = 0;
      const limit = 100;
      for (;;) {
        const response = await this.fetchFn(listUrl, {
          method: 'POST',
          headers: this.headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            prefix,
            limit,
            offset,
            sortBy: { column: 'name', order: 'asc' },
          }),
        }).catch(() => null);
        if (!response || !response.ok) return;
        const entries = await response.json().catch(() => null);
        if (!Array.isArray(entries) || entries.length === 0) return;

        for (const raw of entries) {
          if (!raw || typeof raw !== 'object') continue;
          const entry = raw as { name?: unknown; id?: unknown };
          if (typeof entry.name !== 'string' || entry.name === '' || entry.name === '.emptyFolderPlaceholder') continue;
          const childRel = relativePrefix === '' ? entry.name : `${relativePrefix}/${entry.name}`;
          const childPrefix = `${prefix}/${entry.name}`;
          if (entry.id === null || entry.id === undefined) {
            await walk(childPrefix, childRel);
          } else {
            results.push(childRel);
          }
        }

        if (entries.length < limit) return;
        offset += entries.length;
      }
    };

    await walk(this.workspaceId, '');
    return results.sort((a, b) => a.localeCompare(b));
  }

  /**
   * Permanently deletes all synced data for `this.workspaceId` from Supabase:
   * `nodus_files`, optional structured tables (`nodus_database_views`,
   * `nodus_database_rows`, `nodus_databases`, `nodus_notes`), and all objects
   * under `${workspaceId}/` in the attachments bucket.
   */
  async purgeWorkspace(knownAttachmentPaths: readonly string[] = []): Promise<SupabaseWorkspacePurgeResult> {
    const remoteFiles = await this.listFiles();
    const deletedFiles = remoteFiles.length;

    await this.requestJson<unknown>(
      this.restUrl(new URLSearchParams({ workspace_id: `eq.${this.workspaceId}` })),
      { method: 'DELETE', headers: this.headers() },
    );

    let structuredTablesCleared = false;
    const probe = await this.fetchFn(
      this.tableUrl('nodus_databases', new URLSearchParams({ select: 'id', workspace_id: `eq.${this.workspaceId}`, limit: '1' })),
      { method: 'GET', headers: this.headers() },
    ).catch(() => null);
    if (probe && probe.ok) {
      for (const table of ['nodus_database_views', 'nodus_database_rows', 'nodus_databases', 'nodus_notes'] as const) {
        await this.requestJson<unknown>(
          this.tableUrl(table, new URLSearchParams({ workspace_id: `eq.${this.workspaceId}` })),
          { method: 'DELETE', headers: this.headers() },
        );
      }
      structuredTablesCleared = true;
    }

    const listedAttachments = await this.listAttachmentPaths();
    const attachmentPaths = new Set<string>([...knownAttachmentPaths, ...listedAttachments]);
    let deletedAttachments = 0;
    for (const relPath of [...attachmentPaths].sort((a, b) => a.localeCompare(b))) {
      await this.deleteAttachment(relPath);
      deletedAttachments += 1;
    }

    return {
      workspaceId: this.workspaceId,
      deletedFiles,
      deletedAttachments,
      structuredTablesCleared,
    };
  }
}
