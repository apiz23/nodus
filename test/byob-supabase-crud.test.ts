import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deleteByobRemoteItem,
  listByobRemoteItems,
  purgeByobRemoteWorkspace,
  readByobConfig,
  readByobSyncState,
  saveByobConfig,
  syncByobVault,
} from '../src/storage/byob-sync.js';
import { createLocalApiMiddleware } from '../src/ui-server/api.js';

interface MockSupabaseState {
  files: Map<string, { workspace_id: string; path: string; content: string; content_hash: string; size: number; updated_at: string }>;
  attachments: Map<string, Uint8Array>;
  deletedTables: string[];
  deletedNotePaths: string[];
  structuredReady: boolean;
}

function createMockSupabaseFetch(state: MockSupabaseState): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();

    // PostgREST tables
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.slice('/rest/v1/'.length);
      const workspaceFilter = url.searchParams.get('workspace_id');
      const workspaceId = workspaceFilter?.startsWith('eq.') ? workspaceFilter.slice(3) : undefined;
      const pathFilter = url.searchParams.get('path');
      const pathValue = pathFilter?.startsWith('eq.') ? pathFilter.slice(3) : undefined;

      if (table === 'nodus_files') {
        if (method === 'GET') {
          const rows = [...state.files.values()].filter(
            (row) => (!workspaceId || row.workspace_id === workspaceId) && (!pathValue || row.path === pathValue),
          );
          return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          const items = Array.isArray(body) ? body : [body];
          const written = [];
          for (const item of items) {
            const key = `${item.workspace_id}:${item.path}`;
            state.files.set(key, item);
            written.push(item);
          }
          return new Response(JSON.stringify(written), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'DELETE') {
          for (const [key, row] of [...state.files.entries()]) {
            if ((!workspaceId || row.workspace_id === workspaceId) && (!pathValue || row.path === pathValue)) {
              state.files.delete(key);
            }
          }
          return new Response(null, { status: 204 });
        }
      }

      if (['nodus_databases', 'nodus_notes', 'nodus_database_rows', 'nodus_database_views'].includes(table)) {
        if (!state.structuredReady) {
          return new Response(JSON.stringify({ code: 'PGRST205', message: 'table missing' }), { status: 404 });
        }
        if (method === 'GET') {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'POST') {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'DELETE') {
          if (table === 'nodus_notes' && pathValue) {
            state.deletedNotePaths.push(pathValue);
          } else {
            state.deletedTables.push(table);
          }
          return new Response(null, { status: 204 });
        }
      }
    }

    // Storage list endpoint
    if (url.pathname.startsWith('/storage/v1/object/list/')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { prefix?: string };
      const prefix = (body.prefix ?? '').replace(/\/+$/, '');
      const dirPrefix = prefix === '' ? '' : `${prefix}/`;
      const seenFolders = new Set<string>();
      const entries: Array<{ name: string; id: string | null }> = [];
      for (const fullKey of state.attachments.keys()) {
        if (!fullKey.startsWith(dirPrefix)) continue;
        const remainder = fullKey.slice(dirPrefix.length);
        const slash = remainder.indexOf('/');
        if (slash === -1) {
          entries.push({ name: remainder, id: `obj-${remainder}` });
        } else {
          const folder = remainder.slice(0, slash);
          if (!seenFolders.has(folder)) {
            seenFolders.add(folder);
            entries.push({ name: folder, id: null });
          }
        }
      }
      return new Response(JSON.stringify(entries), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Storage object CRUD
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const parts = url.pathname.slice('/storage/v1/object/'.length).split('/');
      const objectKey = parts.slice(1).map(decodeURIComponent).join('/');
      if (method === 'POST') {
        const buf = init?.body instanceof Uint8Array
          ? init.body
          : Buffer.from(String(init?.body ?? ''));
        state.attachments.set(objectKey, new Uint8Array(buf));
        return new Response(JSON.stringify({ Key: objectKey }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET') {
        const bytes = state.attachments.get(objectKey);
        if (!bytes) return new Response('Not Found', { status: 404 });
        return new Response(Buffer.from(bytes), { status: 200 });
      }
      if (method === 'DELETE') {
        state.attachments.delete(objectKey);
        return new Response(JSON.stringify({ message: 'Deleted' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }

    return new Response(`Unhandled mock route: ${method} ${url.pathname}`, { status: 404 });
  }) as typeof fetch;
}

describe('BYOB Supabase sync CRUD deletion', () => {
  let root: string | undefined;
  let server: Server | undefined;

  afterEach(async () => {
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  async function setupSyncedVault(structuredReady = true) {
    root = await mkdtemp(join(tmpdir(), 'nodus-byob-crud-'));
    const vault = join(root, 'vault');
    await mkdir(join(vault, 'notes'), { recursive: true });
    await mkdir(join(vault, 'attachments'), { recursive: true });

    const noteContent = '---\nid: 11111111-1111-4111-8111-111111111111\ntitle: Hello\ncreated: 2026-12-01T00:00:00Z\nupdated: 2026-12-01T00:00:00Z\n---\n\nHello world\n';
    await writeFile(join(vault, 'notes', 'hello.md'), noteContent, 'utf8');
    await writeFile(join(vault, 'attachments', 'photo.png'), Buffer.from([137, 80, 78, 71]));

    const mockState: MockSupabaseState = {
      files: new Map(),
      attachments: new Map(),
      deletedTables: [],
      deletedNotePaths: [],
      structuredReady,
    };
    const fetchImpl = createMockSupabaseFetch(mockState);

    await saveByobConfig(vault, {
      supabaseUrl: 'https://example.supabase.co',
      anonKey: 'anon-secret-key-1234',
      workspaceId: 'team-alpha',
      enabled: true,
    });
    await syncByobVault(vault, { mode: 'push', fetchImpl });

    // Also plant a remote-only file and an orphaned attachment to test remote inventory & purge
    const remoteOnlyContent = '# Remote Only\n';
    mockState.files.set('team-alpha:notes/remote-only.md', {
      workspace_id: 'team-alpha',
      path: 'notes/remote-only.md',
      content: remoteOnlyContent,
      content_hash: createHash('sha256').update(remoteOnlyContent).digest('hex'),
      size: Buffer.byteLength(remoteOnlyContent),
      updated_at: '2026-12-02T00:00:00Z',
    });
    mockState.attachments.set('team-alpha/attachments/orphan.png', new Uint8Array([1, 2, 3]));

    return { vault, mockState, fetchImpl };
  }

  it('lists remote items and deletes individual files and attachments', async () => {
    const { vault, mockState, fetchImpl } = await setupSyncedVault(true);

    const inventory = await listByobRemoteItems(vault, { fetchImpl });
    expect(inventory.workspaceId).toBe('team-alpha');
    expect(inventory.fileCount).toBe(2);
    expect(inventory.binaryCount).toBe(1);
    expect(inventory.items.find((item) => item.path === 'notes/hello.md')?.existsLocally).toBe(true);
    expect(inventory.items.find((item) => item.path === 'notes/remote-only.md')?.existsLocally).toBe(false);
    expect(inventory.items.find((item) => item.path === 'attachments/photo.png')?.kind).toBe('binary');

    // Delete remote file while keeping local copy
    const fileDel = await deleteByobRemoteItem(
      vault,
      { path: 'notes/hello.md', kind: 'file', alsoDeleteLocal: false },
      { fetchImpl },
    );
    expect(fileDel).toEqual({ path: 'notes/hello.md', kind: 'file', deletedRemote: true, deletedLocal: false });
    expect(mockState.files.has('team-alpha:notes/hello.md')).toBe(false);
    expect(mockState.deletedNotePaths).toContain('notes/hello.md');
    expect(await readFile(join(vault, 'notes', 'hello.md'), 'utf8')).toContain('Hello world');
    expect((await readByobSyncState(vault)).files['notes/hello.md']).toBeUndefined();

    // Delete binary attachment both remotely and locally
    const binDel = await deleteByobRemoteItem(
      vault,
      { path: 'attachments/photo.png', kind: 'binary', alsoDeleteLocal: true },
      { fetchImpl },
    );
    expect(binDel).toEqual({ path: 'attachments/photo.png', kind: 'binary', deletedRemote: true, deletedLocal: true });
    expect(mockState.attachments.has('team-alpha/attachments/photo.png')).toBe(false);
    expect(mockState.files.has('team-alpha:.nodus/attachments-manifest.json')).toBe(false);
    await expect(readFile(join(vault, 'attachments', 'photo.png'))).rejects.toThrow();
  });

  it('purges the entire remote workspace including structured tables and orphaned bucket objects', async () => {
    const { vault, mockState, fetchImpl } = await setupSyncedVault(true);

    const purged = await purgeByobRemoteWorkspace(vault, { disconnect: true }, { fetchImpl });
    expect(purged.workspaceId).toBe('team-alpha');
    expect(purged.deletedFiles).toBeGreaterThanOrEqual(2);
    expect(purged.deletedAttachments).toBe(2); // photo.png + orphan.png
    expect(purged.structuredTablesCleared).toBe(true);
    expect(purged.disconnected).toBe(true);

    expect(mockState.files.size).toBe(0);
    expect(mockState.attachments.size).toBe(0);
    expect(mockState.deletedTables).toEqual(
      expect.arrayContaining(['nodus_database_views', 'nodus_database_rows', 'nodus_databases', 'nodus_notes']),
    );
    expect(await readByobConfig(vault)).toBeNull();
    // Local vault files must remain untouched
    expect(await readFile(join(vault, 'notes', 'hello.md'), 'utf8')).toContain('Hello world');
  });

  it('exposes remote-items, remote-item delete, and guarded remote-workspace purge over the local API', async () => {
    const { vault, fetchImpl } = await setupSyncedVault(false);
    const middleware = createLocalApiMiddleware({ vaultPath: vault, byobFetch: fetchImpl });
    server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing server port');
    const base = `http://127.0.0.1:${address.port}`;

    const listRes = await fetch(`${base}/api/sync/byob/remote-items`);
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json() as { workspaceId: string; items: unknown[] };
    expect(listBody.workspaceId).toBe('team-alpha');
    expect(listBody.items.length).toBe(3);

    // Single-file push & pull via POST /api/sync/byob/item
    await writeFile(join(vault, 'notes', 'single.md'), '# Single Note\n\nPushed alone.\n', 'utf8');
    const pushItemRes = await fetch(`${base}/api/sync/byob/item`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes/single.md', kind: 'file', mode: 'push' }),
    });
    expect(pushItemRes.status).toBe(200);
    const pushItemBody = await pushItemRes.json() as { path: string; mode: string; contentHash: string };
    expect(pushItemBody.path).toBe('notes/single.md');
    expect(pushItemBody.mode).toBe('push');

    const pullItemRes = await fetch(`${base}/api/sync/byob/item`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes/remote-only.md', kind: 'file', mode: 'pull' }),
    });
    expect(pullItemRes.status).toBe(200);
    expect(await readFile(join(vault, 'notes', 'remote-only.md'), 'utf8')).toContain('# Remote Only');

    const delRes = await fetch(`${base}/api/sync/byob/remote-item`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'notes/remote-only.md', kind: 'file' }),
    });
    expect(delRes.status).toBe(200);

    // Mismatched workspace confirmation must be rejected with 400
    const badPurge = await fetch(`${base}/api/sync/byob/remote-workspace`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmWorkspaceId: 'wrong-workspace' }),
    });
    expect(badPurge.status).toBe(400);

    const okPurge = await fetch(`${base}/api/sync/byob/remote-workspace`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmWorkspaceId: 'team-alpha', disconnect: false }),
    });
    expect(okPurge.status).toBe(200);
    const purgeBody = await okPurge.json() as { workspaceId: string; disconnected: boolean };
    expect(purgeBody.workspaceId).toBe('team-alpha');
    expect(purgeBody.disconnected).toBe(false);
    expect(await readByobConfig(vault)).not.toBeNull();
  });
});
