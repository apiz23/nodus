import { createServer, request, type Server } from 'node:http';
import { mkdir, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteByobRemoteItem, saveByobConfig, syncByobItem } from '../src/storage/byob-sync.js';
import { isStorageError } from '../src/storage/errors.js';
import { SupabaseStorageProvider } from '../src/storage/supabase-provider.js';
import { createLocalApiMiddleware, type LocalApiOptions } from '../src/ui-server/api.js';
import { withTempDir } from './tmp.js';

const isPosix = process.platform !== 'win32';

function errorCode(error: unknown): string | undefined {
  return isStorageError(error) ? error.code : undefined;
}

async function startApi(vaultPath: string, options: Partial<LocalApiOptions> = {}) {
  const middleware = createLocalApiMiddleware({ vaultPath, ...options });
  const server: Server = createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 404;
      res.end('not found');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('No test port');
  return {
    server,
    port: address.port,
    base: `http://127.0.0.1:${address.port}`,
    dispose: () => middleware.dispose(),
  };
}

async function stopApi(started: { server: Server; dispose: () => Promise<void> }): Promise<void> {
  started.server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    started.server.close((error) => (error ? reject(error) : resolve()));
  });
  await started.dispose();
}

async function postJson(base: string, path: string, body: unknown): Promise<number> {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  await response.text();
  return response.status;
}

function rawStatus(port: number, hostHeader: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: '/api/status', method: 'GET', headers: { Host: hostHeader } },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function makeVault(root: string): Promise<string> {
  const vault = join(root, 'vault');
  await mkdir(vault, { recursive: true });
  return vault;
}

describe('security hardening', () => {
  it('stores the BYOB anon key with owner-only file and directory permissions', async () => {
    await withTempDir(async (root) => {
      const vault = await makeVault(root);
      await saveByobConfig(vault, {
        supabaseUrl: 'https://project.supabase.co',
        anonKey: 'anon-key-1234567890',
        workspaceId: 'default',
        enabled: true,
      });
      if (!isPosix) return;
      expect((await stat(join(vault, '.nodus'))).mode & 0o777).toBe(0o700);
      expect((await stat(join(vault, '.nodus', 'byob-sync.json'))).mode & 0o777).toBe(0o600);
    });
  });

  it('rejects a Supabase URL origin change that would re-bind the stored anon key', async () => {
    await withTempDir(async (root) => {
      const vault = await makeVault(root);
      await saveByobConfig(vault, {
        supabaseUrl: 'https://a.supabase.co',
        anonKey: 'anon-key-aaaaaaaa',
        workspaceId: 'default',
      });

      const rebound = await saveByobConfig(vault, { supabaseUrl: 'https://b.supabase.co' }).catch((error: unknown) => error);
      expect(errorCode(rebound)).toBe('INVALID_INPUT');

      // A same-origin URL change does not need the key re-entered.
      const sameOrigin = await saveByobConfig(vault, { supabaseUrl: 'https://a.supabase.co/rest' });
      expect(sameOrigin.supabaseUrl).toBe('https://a.supabase.co/rest');

      // A new origin is allowed when the caller supplies the key explicitly.
      const newOrigin = await saveByobConfig(vault, {
        supabaseUrl: 'https://b.supabase.co',
        anonKey: 'anon-key-bbbbbbbb',
      });
      expect(newOrigin.supabaseUrl).toBe('https://b.supabase.co');
    });
  });

  it('does not send the stored anon key to a different origin from the test endpoint', async () => {
    await withTempDir(async (root) => {
      const vault = await makeVault(root);
      await saveByobConfig(vault, {
        supabaseUrl: 'https://a.supabase.co',
        anonKey: 'anon-key-1234567890',
        workspaceId: 'default',
      });
      const calls: string[] = [];
      const byobFetch = (async (input: Parameters<typeof fetch>[0]) => {
        calls.push(String(input));
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;
      const started = await startApi(vault, { byobFetch });
      try {
        expect(await postJson(started.base, '/api/sync/byob/test', { supabaseUrl: 'https://b.supabase.co' })).toBe(400);
        expect(calls).toHaveLength(0);

        expect(await postJson(started.base, '/api/sync/byob/test', {
          supabaseUrl: 'https://b.supabase.co',
          anonKey: 'new-anon-key-1234567890',
        })).toBe(200);
        expect(calls.length).toBeGreaterThan(0);
      } finally {
        await stopApi(started);
      }
    });
  });

  it('rejects non-syncable binary paths for single-item sync and delete', async () => {
    await withTempDir(async (root) => {
      const vault = await makeVault(root);
      const provider = {} as unknown as SupabaseStorageProvider;

      const syncError = await syncByobItem(
        vault,
        { path: '.nodus/byob-sync.json', kind: 'binary', mode: 'pull' },
        { provider },
      ).catch((error: unknown) => error);
      expect(errorCode(syncError)).toBe('UNSAFE_PATH');

      const deleteError = await deleteByobRemoteItem(
        vault,
        { path: '.nodus/byob-sync.json', kind: 'binary' },
        { provider },
      ).catch((error: unknown) => error);
      expect(errorCode(deleteError)).toBe('UNSAFE_PATH');
    });
  });

  it('rejects binary pulls that escape the vault through a directory symlink', async () => {
    await withTempDir(async (root) => {
      const vault = await makeVault(root);
      const outside = join(root, 'outside');
      await mkdir(join(vault, 'attachments'), { recursive: true });
      await mkdir(outside, { recursive: true });
      await symlink(outside, join(vault, 'attachments', 'escape'));

      const provider = {
        downloadAttachment: async () => new Uint8Array([1, 2, 3]),
      } as unknown as SupabaseStorageProvider;

      const escapeError = await syncByobItem(
        vault,
        { path: 'attachments/escape/out.bin', kind: 'binary', mode: 'pull' },
        { provider },
      ).catch((error: unknown) => error);
      expect(errorCode(escapeError)).toBe('UNSAFE_PATH');
    });
  });

  it('forces every Supabase request to reject HTTP redirects', async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const provider = new SupabaseStorageProvider({
      supabaseUrl: 'https://project.supabase.co',
      anonKey: 'anon-key-1234567890',
      workspaceId: 'default',
      fetchImpl,
    });

    await provider.testConnection();
    expect(calls.length).toBeGreaterThan(0);
    for (const init of calls) expect(init.redirect).toBe('error');
  });

  it('rejects requests whose Host header is not loopback (DNS rebinding)', async () => {
    await withTempDir(async (root) => {
      const vault = await makeVault(root);
      const started = await startApi(vault);
      try {
        expect(await rawStatus(started.port, 'attacker.example:1337')).toBe(403);
        expect(await rawStatus(started.port, `127.0.0.1:${started.port}`)).not.toBe(403);
      } finally {
        await stopApi(started);
      }
    });
  });
});
