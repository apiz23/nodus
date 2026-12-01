import { createHash } from 'node:crypto';
import { StorageError } from './errors.js';
import type { FileMeta, VaultStorageProvider } from './provider.js';

export const SUPABASE_BYOB_DEFAULT_TABLE = 'nodus_files';
export const SUPABASE_BYOB_DEFAULT_BUCKET = 'nodus-attachments';

export const SUPABASE_BYOB_SETUP_SQL = `-- Run in your Supabase SQL Editor (one-time BYOB workspace setup)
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

alter table public.nodus_files enable row level security;

-- Personal BYOB policy (replace with auth.uid() rules if multi-user Auth is enabled)
drop policy if exists "nodus_byob_all" on public.nodus_files;
create policy "nodus_byob_all"
  on public.nodus_files
  for all
  using (true)
  with check (true);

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
  message: string;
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
    this.fetchFn = options.fetchImpl ?? fetch;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      apikey: this.anonKey,
      Authorization: `Bearer ${this.anonKey}`,
      ...extra,
    };
  }

  private restUrl(query?: URLSearchParams): string {
    const base = `${this.baseUrl}/rest/v1/${encodeURIComponent(this.tableName)}`;
    return query && query.size > 0 ? `${base}?${query.toString()}` : base;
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
        response.status === 401 || response.status === 403 ? 'STORAGE_FAILURE' : 'STORAGE_FAILURE',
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

    return {
      ok: tableReady && bucketReady,
      tableReady,
      bucketReady,
      message: tableReady && bucketReady
        ? `Connected to ${this.baseUrl} (workspace "${this.workspaceId}").`
        : tableReady
          ? `Connected to table "${this.tableName}", but bucket "${this.bucketName}" could not be listed (run setup SQL to create the bucket/policy).`
          : `Could not reach table "${this.tableName}".`,
    };
  }

  async listFiles(prefix?: string): Promise<FileMeta[]> {
    const normalizedPrefix = normalizePrefix(prefix);
    const query = new URLSearchParams({
      select: 'path,content_hash,size,updated_at',
      workspace_id: `eq.${this.workspaceId}`,
      order: 'path.asc',
    });
    if (normalizedPrefix !== '') {
      query.set('or', `(path.eq.${normalizedPrefix},path.like.${normalizedPrefix}/*)`);
    }

    const rows = await this.requestJson<SupabaseFileRow[]>(this.restUrl(query), {
      method: 'GET',
      headers: this.headers(),
    });
    return rows.map(rowToFileMeta);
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
}
