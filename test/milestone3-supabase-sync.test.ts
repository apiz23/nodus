import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNote } from '../src/domain/note.js';
import {
  FileSystemVault,
  SUPABASE_BYOB_SETUP_SQL,
  SupabaseStorageProvider,
  deleteByobConfig,
  inspectByobLocalChanges,
  readByobConfig,
  readByobSyncState,
  saveByobConfig,
  syncByobVault,
  toPublicByobConfig,
} from '../src/storage/index.js';
import type { ByobRemoteCheck, ByobSyncResult } from '../src/storage/index.js';
import { StorageError } from '../src/storage/errors.js';
import { createLocalApiMiddleware } from '../src/ui-server/api.js';
import type { UiByobSyncStatusResponse, UiVaultStatus } from '../src/ui-server/dto.js';
import { withTempDir } from './tmp.js';

interface MockRow {
  workspace_id: string;
  path: string;
  content: string;
  content_hash: string;
  size: number;
  updated_at: string;
}

interface MockSupabase {
  baseUrl: string;
  rows: Map<string, MockRow>;
  structured: Map<string, Array<Record<string, unknown>>>;
  objects: Map<string, Buffer>;
  close(): Promise<void>;
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

async function readBodyBuffer(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

async function startMockSupabase(expectedKey = 'sb_anon_secret_test_key_1234'): Promise<MockSupabase> {
  const rows = new Map<string, MockRow>();
  const structured = new Map<string, Array<Record<string, unknown>>>([
    ['nodus_notes', []],
    ['nodus_databases', []],
    ['nodus_database_rows', []],
    ['nodus_database_views', []],
  ]);
  const objects = new Map<string, Buffer>();

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const auth = req.headers.apikey;
    if (auth !== expectedKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Invalid API key' }));
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();

    if (url.pathname === '/rest/v1/nodus_files') {
      const wsFilter = url.searchParams.get('workspace_id')?.replace(/^eq\./, '');
      const pathFilter = url.searchParams.get('path')?.replace(/^eq\./, '');
      const hashFilter = url.searchParams.get('content_hash')?.replace(/^eq\./, '');
      const orFilter = url.searchParams.get('or');

      let prefixFilter: string | null = null;
      if (orFilter) {
        const match = /path\.eq\.([^,)]+)/.exec(orFilter);
        if (match?.[1]) prefixFilter = match[1];
      }

      if (method === 'GET') {
        let matched = [...rows.values()];
        if (wsFilter) matched = matched.filter((r) => r.workspace_id === wsFilter);
        if (pathFilter) matched = matched.filter((r) => r.path === pathFilter);
        if (prefixFilter) matched = matched.filter((r) => r.path === prefixFilter || r.path.startsWith(`${prefixFilter}/`));
        matched.sort((a, b) => a.path.localeCompare(b.path));
        const limit = Number(url.searchParams.get('limit') ?? '0');
        if (limit > 0) matched = matched.slice(0, limit);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(matched));
        return;
      }

      if (method === 'POST') {
        const payload = JSON.parse((await readBodyBuffer(req)).toString('utf8')) as MockRow;
        const key = `${payload.workspace_id}:${payload.path}`;
        const prefer = String(req.headers.prefer ?? '');
        if (rows.has(key) && !prefer.includes('resolution=merge-duplicates')) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'duplicate key value violates unique constraint' }));
          return;
        }
        rows.set(key, payload);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([payload]));
        return;
      }

      if (method === 'PATCH') {
        const payload = JSON.parse((await readBodyBuffer(req)).toString('utf8')) as Partial<MockRow>;
        const key = `${wsFilter}:${pathFilter}`;
        const existing = rows.get(key);
        if (!existing || (hashFilter !== undefined && existing.content_hash !== hashFilter)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify([]));
          return;
        }
        const updated: MockRow = { ...existing, ...payload };
        rows.set(key, updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([updated]));
        return;
      }

      if (method === 'DELETE') {
        const key = `${wsFilter}:${pathFilter}`;
        rows.delete(key);
        res.writeHead(204);
        res.end();
        return;
      }
    }

    const structuredPrefix = '/rest/v1/';
    if (url.pathname.startsWith(structuredPrefix)) {
      const table = decodeURIComponent(url.pathname.slice(structuredPrefix.length));
      if (structured.has(table)) {
        const wsFilter = url.searchParams.get('workspace_id')?.replace(/^eq\./, '');
        if (method === 'GET') {
          let list = structured.get(table) ?? [];
          if (wsFilter) list = list.filter((item) => item.workspace_id === wsFilter);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(list));
          return;
        }
        if (method === 'DELETE') {
          const remaining = (structured.get(table) ?? []).filter((item) => item.workspace_id !== wsFilter);
          structured.set(table, remaining);
          res.writeHead(204);
          res.end();
          return;
        }
        if (method === 'POST') {
          const incoming = JSON.parse((await readBodyBuffer(req)).toString('utf8')) as Array<Record<string, unknown>> | Record<string, unknown>;
          const batch = Array.isArray(incoming) ? incoming : [incoming];
          structured.set(table, [...(structured.get(table) ?? []), ...batch]);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(batch));
          return;
        }
      }
    }

    if (url.pathname === '/storage/v1/object/list/nodus-attachments' && method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }

    if (url.pathname.startsWith('/storage/v1/object/nodus-attachments/')) {
      const objectKey = decodeURIComponent(url.pathname.slice('/storage/v1/object/nodus-attachments/'.length));
      if (method === 'POST') {
        const buf = await readBodyBuffer(req);
        objects.set(objectKey, buf);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ Key: objectKey }));
        return;
      }
      if (method === 'GET') {
        const buf = objects.get(objectKey);
        if (!buf) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(buf);
        return;
      }
      if (method === 'DELETE') {
        objects.delete(objectKey);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'deleted' }));
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  };

  const server: Server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (typeof addr !== 'object' || addr === null) throw new Error('Mock server bind failed');

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    rows,
    structured,
    objects,
    close: () => new Promise<void>((resolve, reject) => {
      server.closeAllConnections();
      server.close((err) => (err ? reject(err) : resolve()));
    }),
  };
}

describe('Milestone 3: SupabaseStorageProvider & BYOB sync', () => {
  it('implements VaultStorageProvider CRUD, CAS conflict detection, and attachment storage', async () => {
    const remote = await startMockSupabase();
    try {
      expect(SUPABASE_BYOB_SETUP_SQL).toContain('create table if not exists public.nodus_files');
      expect(SUPABASE_BYOB_SETUP_SQL).toContain('nodus-attachments');

      const provider = new SupabaseStorageProvider({
        supabaseUrl: remote.baseUrl,
        anonKey: 'sb_anon_secret_test_key_1234',
        workspaceId: 'ws-alpha',
      });

      const check = await provider.testConnection();
      expect(check.ok).toBe(true);
      expect(check.tableReady).toBe(true);
      expect(check.bucketReady).toBe(true);

      const meta1 = await provider.writeFile('notes/hello.md', '# Hello\n', '');
      expect(meta1.contentHash).toBe(sha256('# Hello\n'));
      expect(await provider.exists('notes/hello.md')).toBe(true);
      expect(await provider.readFile('notes/hello.md')).toBe('# Hello\n');

      // Stale CAS write rejects without overwriting.
      await expect(provider.writeFile('notes/hello.md', '# Stale\n', '0'.repeat(64))).rejects.toThrowError(StorageError);
      expect(await provider.readFile('notes/hello.md')).toBe('# Hello\n');

      const meta2 = await provider.writeFile('notes/hello.md', '# Updated\n', meta1.contentHash);
      expect(meta2.contentHash).toBe(sha256('# Updated\n'));

      await provider.writeFile('databases/tasks.json', '{}');
      expect((await provider.listFiles('notes')).map((f) => f.path)).toEqual(['notes/hello.md']);

      await provider.deleteFile('notes/hello.md');
      expect(await provider.exists('notes/hello.md')).toBe(false);

      const binary = new Uint8Array([1, 2, 3, 4, 5]);
      await provider.uploadAttachment('attachments/sample.bin', binary);
      expect(Array.from(await provider.downloadAttachment('attachments/sample.bin'))).toEqual([1, 2, 3, 4, 5]);
      await provider.deleteAttachment('attachments/sample.bin');
    } finally {
      await remote.close();
    }
  });

  it('performs two-way BYOB sync, 3-way conflict detection, and resolution via loopback API routes', async () => {
    const remote = await startMockSupabase();
    try {
      await withTempDir(async (root) => {
        const vaultRoot = join(root, 'vault');
        const vault = await FileSystemVault.open(vaultRoot);
        try {
          await vault.createNote(createNote({
            id: '11111111-1111-4111-8111-111111111111',
            title: 'Local Initial',
            path: 'notes/local-initial.md',
            body: '# Local Initial\n\nBody v1\n',
            now: '2026-12-01T08:00:00Z',
          }));
        } finally {
          vault.dispose();
        }
        await mkdir(join(vaultRoot, 'attachments'), { recursive: true });
        await writeFile(join(vaultRoot, 'attachments', 'brief.txt'), 'binary-payload-v1');
        // Inline note images are binary and must never enter the UTF-8 text table.
        await mkdir(join(vaultRoot, 'notes', 'assets'), { recursive: true });
        const inlineImage = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);
        await writeFile(join(vaultRoot, 'notes', 'assets', 'diagram.png'), inlineImage);

        const middleware = createLocalApiMiddleware({ vaultPath: vaultRoot });
        const apiServer = createServer((req, res) => {
          middleware(req, res, () => {
            res.statusCode = 404;
            res.end('not found');
          });
        });
        await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
        const addr = apiServer.address();
        if (typeof addr !== 'object' || addr === null) throw new Error('API server bind failed');
        const apiBase = `http://127.0.0.1:${addr.port}`;

        try {
          // 1. Default status stays honest not-connected before BYOB config is saved.
          const beforeStatus = await (await fetch(`${apiBase}/api/status`)).json() as UiVaultStatus;
          expect(beforeStatus.sync.status).toBe('not-connected');
          expect(beforeStatus.sync.detail).toContain('Phase 4');

          // 2. Save BYOB config cleanly and keep anonKey masked on GET.
          const saveRes = await fetch(`${apiBase}/api/sync/byob`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              supabaseUrl: remote.baseUrl,
              anonKey: 'sb_anon_secret_test_key_1234',
              workspaceId: 'team-dev',
            }),
          });
          expect(saveRes.status).toBe(200);
          const savedBody = await saveRes.json() as UiByobSyncStatusResponse;
          expect(savedBody.configured).toBe(true);
          expect(savedBody.config?.anonKeyPreview).toBe('sb_a…1234');
          expect(JSON.stringify(savedBody)).not.toContain('sb_anon_secret_test_key_1234');
          // Local-first change inspection: untracked text, attachment, and image files appear until the first sync.
          expect(savedBody.pendingChanges).toMatchObject({ modified: 0, added: 3, deleted: 0, total: 3 });
          expect(savedBody.pendingChanges?.changes.map((change) => change.path)).toEqual([
            'attachments/brief.txt',
            'notes/assets/diagram.png',
            'notes/local-initial.md',
          ]);

          const afterStatus = await (await fetch(`${apiBase}/api/status`)).json() as UiVaultStatus;
          expect(afterStatus.sync.status).toBe('connected');
          expect(afterStatus.sync.label).toBe('BYOB Supabase configured');
          expect(afterStatus.sync.pendingChanges?.added).toBe(3);
          expect(afterStatus.sync.trackedCount).toBe(0);

          // 3. Test connection endpoint.
          const testRes = await fetch(`${apiBase}/api/sync/byob/test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          expect(testRes.status).toBe(200);
          expect(await testRes.json()).toMatchObject({
            ok: true,
            tableReady: true,
            bucketReady: true,
            structuredTablesReady: true,
          });

          // 4. Initial two-way sync pushes local note + attachment + Notion-style structured tables.
          const initialSyncRes = await fetch(`${apiBase}/api/sync/byob/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'two-way' }),
          });
          expect(initialSyncRes.status).toBe(200);
          const initialSync = await initialSyncRes.json() as ByobSyncResult;
          expect(initialSync.pushed).toContain('notes/local-initial.md');
          expect(initialSync.pushed).toContain('attachments/brief.txt');
          expect(initialSync.pushed).toContain('notes/assets/diagram.png');
          expect(initialSync.conflicts).toEqual([]);
          expect(initialSync.structuredSynced).toMatchObject({ notes: 1, databases: 0, rows: 0, views: 0 });
          expect(remote.structured.get('nodus_notes')).toHaveLength(1);
          expect(remote.objects.get('team-dev/attachments/brief.txt')?.toString('utf8')).toBe('binary-payload-v1');
          expect(Array.from(remote.objects.get('team-dev/notes/assets/diagram.png') ?? [])).toEqual(Array.from(inlineImage));
          const binaryState = await readByobSyncState(vaultRoot);
          expect(binaryState.binaries?.['notes/assets/diagram.png']?.localHash).toBe(sha256(inlineImage));
          const syncedStatus = await (await fetch(`${apiBase}/api/sync/byob`)).json() as UiByobSyncStatusResponse;
          expect(syncedStatus.trackedCount).toBeGreaterThan(0);
          expect(syncedStatus.pendingChanges).toMatchObject({ modified: 0, added: 0, deleted: 0, total: 0 });
          expect(syncedStatus.pendingChanges?.changes).toEqual([]);

          // 4c. On-demand remote check reports no drift immediately after sync.
          const cleanCheckRes = await fetch(`${apiBase}/api/sync/byob/check`);
          expect(cleanCheckRes.status).toBe(200);
          const cleanCheck = await cleanCheckRes.json() as ByobRemoteCheck;
          expect(cleanCheck.ahead).toEqual([]);
          expect(cleanCheck.behind).toEqual([]);
          expect(cleanCheck.conflicts).toEqual([]);
          expect(cleanCheck.unchanged).toBeGreaterThan(0);
          expect(cleanCheck.lastSyncAt).not.toBeNull();

          // 4d. Note-local images are compared through the manifest, not text previews.
          await writeFile(join(vaultRoot, 'notes', 'assets', 'diagram.png'), Buffer.concat([inlineImage, Buffer.from([1])]));
          const imageCheck = await (await fetch(`${apiBase}/api/sync/byob/check`)).json() as ByobRemoteCheck;
          const imageEntry = imageCheck.ahead.find((entry) => entry.path === 'notes/assets/diagram.png');
          expect(imageEntry).toBeDefined();
          expect(imageEntry?.localPreview).toBeNull();
          expect(imageEntry?.remotePreview).toBeNull();
          await writeFile(join(vaultRoot, 'notes', 'assets', 'diagram.png'), inlineImage);

          // 4b. Toggle Local-only mode off and back Online without losing stored config.
          const pauseRes = await fetch(`${apiBase}/api/sync/byob`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: false }),
          });
          expect(pauseRes.status).toBe(200);
          expect((await (await fetch(`${apiBase}/api/status`)).json() as UiVaultStatus).sync.status).toBe('not-connected');
          const pausedCheck = await fetch(`${apiBase}/api/sync/byob/check`);
          expect(pausedCheck.status).toBe(409);
          expect((await pausedCheck.json() as { error: { code: string } }).error.code).toBe('SYNC_NOT_CONFIGURED');
          const resumeRes = await fetch(`${apiBase}/api/sync/byob`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: true }),
          });
          expect(resumeRes.status).toBe(200);
          expect((await (await fetch(`${apiBase}/api/status`)).json() as UiVaultStatus).sync.status).toBe('connected');

          // 5. Simulate concurrent local AND remote edits to trigger 3-way conflict detection.
          const currentLocal = await readFile(join(vaultRoot, 'notes', 'local-initial.md'), 'utf8');
          await writeFile(join(vaultRoot, 'notes', 'local-initial.md'), `${currentLocal}\nLocal edit\n`);
          const editedStatus = await (await fetch(`${apiBase}/api/sync/byob`)).json() as UiByobSyncStatusResponse;
          expect(editedStatus.pendingChanges).toMatchObject({ modified: 1, added: 0, deleted: 0, total: 1 });
          expect(editedStatus.pendingChanges?.changes).toEqual([{ path: 'notes/local-initial.md', kind: 'modified' }]);
          const aheadCheck = await (await fetch(`${apiBase}/api/sync/byob/check`)).json() as ByobRemoteCheck;
          expect(aheadCheck.ahead.map((entry) => entry.path)).toEqual(['notes/local-initial.md']);
          expect(aheadCheck.ahead[0]?.localPreview).toContain('Local edit');
          expect(aheadCheck.ahead[0]?.remotePreview).not.toContain('Local edit');
          const remoteKey = 'team-dev:notes/local-initial.md';
          const remoteContent = `${currentLocal}\nRemote edit\n`;
          remote.rows.set(remoteKey, {
            workspace_id: 'team-dev',
            path: 'notes/local-initial.md',
            content: remoteContent,
            content_hash: sha256(remoteContent),
            size: Buffer.byteLength(remoteContent, 'utf8'),
            updated_at: '2026-12-01T09:00:00Z',
          });

          const conflictCheck = await (await fetch(`${apiBase}/api/sync/byob/check`)).json() as ByobRemoteCheck;
          expect(conflictCheck.conflicts.map((entry) => entry.path)).toEqual(['notes/local-initial.md']);
          expect(conflictCheck.ahead).toEqual([]);
          expect(conflictCheck.behind).toEqual([]);
          expect(conflictCheck.conflicts[0]?.localPreview).toContain('Local edit');
          expect(conflictCheck.conflicts[0]?.remotePreview).toContain('Remote edit');

          const conflictRes = await fetch(`${apiBase}/api/sync/byob/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'two-way' }),
          });
          const conflictBody = await conflictRes.json() as ByobSyncResult;
          expect(conflictBody.conflicts).toHaveLength(1);
          expect(conflictBody.conflicts[0]?.path).toBe('notes/local-initial.md');

          // 6. Resolve conflict explicitly keeping remote content cleanly.
          const resolveRes = await fetch(`${apiBase}/api/sync/byob/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'two-way',
              resolutions: { 'notes/local-initial.md': 'keep-remote' },
            }),
          });
          const resolvedBody = await resolveRes.json() as ByobSyncResult;
          expect(resolvedBody.conflicts).toEqual([]);
          expect(resolvedBody.pulled).toContain('notes/local-initial.md');
          expect(await readFile(join(vaultRoot, 'notes', 'local-initial.md'), 'utf8')).toContain('Remote edit');

          // 7. Disconnect clears config and restores honest local status.
          const delRes = await fetch(`${apiBase}/api/sync/byob`, { method: 'DELETE' });
          expect(delRes.status).toBe(200);
          expect(await readByobConfig(vaultRoot)).toBeNull();
          const finalStatus = await (await fetch(`${apiBase}/api/status`)).json() as UiVaultStatus;
          expect(finalStatus.sync.status).toBe('not-connected');
        } finally {
          apiServer.closeAllConnections();
          await new Promise<void>((resolve, reject) => apiServer.close((err) => (err ? reject(err) : resolve())));
          await middleware.dispose();
        }
      });
    } finally {
      await remote.close();
    }
  });

  it('inspects local BYOB changes without contacting Supabase', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const firstPath = 'notes/first.md';
      const secondPath = 'notes/second.md';
      const vault = await FileSystemVault.open(vaultRoot);
      try {
        await vault.createNote(createNote({
          id: '22222222-2222-4222-8222-222222222222',
          title: 'First',
          path: firstPath,
          body: '# First\n',
          now: '2026-12-01T08:00:00Z',
        }));
        await vault.createNote(createNote({
          id: '33333333-3333-4333-8333-333333333333',
          title: 'Second',
          path: secondPath,
          body: '# Second\n',
          now: '2026-12-01T08:00:00Z',
        }));
      } finally {
        vault.dispose();
      }

      // Without a snapshot every local text file and image is reported as new.
      expect(await inspectByobLocalChanges(vaultRoot)).toMatchObject({ modified: 0, added: 2, deleted: 0, total: 2 });

      const firstContent = await readFile(join(vaultRoot, firstPath), 'utf8');
      const secondContent = await readFile(join(vaultRoot, secondPath), 'utf8');
      const diagramPath = 'notes/assets/diagram.png';
      const diagramBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
      await mkdir(join(vaultRoot, 'notes', 'assets'), { recursive: true });
      await writeFile(join(vaultRoot, diagramPath), diagramBytes);
      const state = {
        lastSyncAt: '2026-12-01T08:00:00Z',
        files: {
          [firstPath]: { localHash: sha256(firstContent), remoteHash: sha256(firstContent) },
          [secondPath]: { localHash: sha256(secondContent), remoteHash: sha256(secondContent) },
        },
        binaries: {
          [diagramPath]: { localHash: sha256(diagramBytes), remoteHash: sha256(diagramBytes) },
        },
      };
      await mkdir(join(vaultRoot, '.nodus'), { recursive: true });
      await writeFile(join(vaultRoot, '.nodus', 'byob-sync-state.json'), JSON.stringify({
        format: 'nodus-byob-sync-state',
        version: 1,
        ...state,
      }));

      expect(await inspectByobLocalChanges(vaultRoot)).toEqual({ modified: 0, added: 0, deleted: 0, total: 0, changes: [] });
      // A preloaded snapshot avoids re-reading the state file.
      expect(await inspectByobLocalChanges(vaultRoot, state)).toMatchObject({ total: 0 });

      await writeFile(join(vaultRoot, firstPath), `${firstContent}\nLocal edit\n`);
      await writeFile(join(vaultRoot, 'notes', 'brand-new.md'), '# Brand new\n');
      await unlink(join(vaultRoot, secondPath));
      await writeFile(join(vaultRoot, diagramPath), Buffer.concat([diagramBytes, Buffer.from([9])]));
      await writeFile(join(vaultRoot, 'notes', 'assets', 'new.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 5]));

      expect(await inspectByobLocalChanges(vaultRoot)).toEqual({
        modified: 2,
        added: 2,
        deleted: 1,
        total: 5,
        changes: [
          { path: diagramPath, kind: 'modified' },
          { path: 'notes/assets/new.png', kind: 'added' },
          { path: 'notes/brand-new.md', kind: 'added' },
          { path: firstPath, kind: 'modified' },
          { path: secondPath, kind: 'deleted' },
        ],
      });
    });
  });

  it('saves, masks, and clears BYOB config helpers directly', async () => {
    await withTempDir(async (root) => {
      const saved = await saveByobConfig(root, {
        supabaseUrl: 'https://demo-project.supabase.co/',
        anonKey: 'anon_1234567890_secret',
        workspaceId: 'personal',
      });
      expect(saved.supabaseUrl).toBe('https://demo-project.supabase.co');
      expect(toPublicByobConfig(saved)?.anonKeyPreview).toBe('anon…cret');

      // Re-saving without anonKey preserves existing secret.
      const updated = await saveByobConfig(root, {
        supabaseUrl: 'https://demo-project.supabase.co',
        workspaceId: 'work',
      });
      expect(updated.anonKey).toBe('anon_1234567890_secret');
      expect(updated.workspaceId).toBe('work');

      // Direct provider invocation via stored config is validated cleanly.
      await expect(syncByobVault(root, {
        provider: {
          listFiles: async () => [],
          readFile: async () => '',
          writeFile: async () => ({ path: '', updatedAt: '', contentHash: '', size: 0 }),
          deleteFile: async () => {},
          exists: async () => false,
        } as unknown as SupabaseStorageProvider,
      })).resolves.toMatchObject({ mode: 'two-way', conflicts: [] });

      await deleteByobConfig(root);
      expect(await readByobConfig(root)).toBeNull();
    });
  });

  it('syncs binary image assets under notes/ through the bucket instead of the text table', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const vault = await FileSystemVault.open(vaultRoot);
      try {
        await vault.createNote(createNote({
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Intro',
          path: 'notes/intro.md',
          body: '# Intro\n',
          now: '2026-12-01T08:00:00Z',
        }));
      } finally {
        vault.dispose();
      }
      await mkdir(join(vaultRoot, 'notes', 'assets'), { recursive: true });
      const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff]);
      await writeFile(join(vaultRoot, 'notes', 'assets', 'diagram.png'), imageBytes);

      const pending = await inspectByobLocalChanges(vaultRoot);
      expect(pending.changes.map((c) => c.path)).toEqual(['notes/assets/diagram.png', 'notes/intro.md']);

      const written: string[] = [];
      const uploaded: Array<{ path: string; bytes: number[] }> = [];
      const result = await syncByobVault(vaultRoot, {
        provider: {
          listFiles: async () => [],
          readFile: async () => '',
          writeFile: async (path: string) => {
            written.push(path);
            return { path, updatedAt: '2026-12-01T08:00:00Z', contentHash: 'h', size: 1 };
          },
          deleteFile: async () => {},
          exists: async () => false,
          uploadAttachment: async (path: string, bytes: Uint8Array) => {
            uploaded.push({ path, bytes: Array.from(bytes) });
          },
          deleteAttachment: async () => {},
          downloadAttachment: async () => new Uint8Array(),
        } as unknown as SupabaseStorageProvider,
      });
      // Only the Markdown note and the binary manifest touch the text table.
      expect(written).toEqual(['notes/intro.md', '.nodus/attachments-manifest.json']);
      expect(result.pushed).toEqual(['notes/intro.md', 'notes/assets/diagram.png']);
      expect(uploaded).toEqual([{ path: 'notes/assets/diagram.png', bytes: Array.from(imageBytes) }]);
      expect(await inspectByobLocalChanges(vaultRoot)).toMatchObject({ modified: 0, added: 0, deleted: 0, total: 0 });
      expect((await readByobSyncState(vaultRoot)).binaries?.['notes/assets/diagram.png']?.localHash).toBe(sha256(imageBytes));
    });
  });
});
