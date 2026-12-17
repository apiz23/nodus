import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startDesktopServer } from '../electron/server.js';
import {
  FileSystemVault,
  SupabaseStorageProvider,
  normalizeSupabaseUrl,
  readByobSyncState,
} from '../src/storage/index.js';
import { withTempDir } from './tmp.js';

describe('Phase A hardening regressions', () => {
  it('paginates SupabaseStorageProvider.listFiles() past the 1,000-row PostgREST cap', async () => {
    const totalRows = 1_250;
    const allRows = Array.from({ length: totalRows }, (_, index) => ({
      workspace_id: 'default',
      path: `notes/note-${String(index).padStart(4, '0')}.md`,
      content_hash: `hash-${index}`,
      size: 16,
      updated_at: '2026-12-14T00:00:00Z',
    }));

    const requestedOffsets: number[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const limit = Number(url.searchParams.get('limit') ?? '1000');
      const offset = Number(url.searchParams.get('offset') ?? '0');
      requestedOffsets.push(offset);
      const page = allRows.slice(offset, offset + limit);
      return new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const provider = new SupabaseStorageProvider({
      supabaseUrl: 'https://example.supabase.co',
      anonKey: 'test-anon-key',
      fetchImpl,
    });

    const listed = await provider.listFiles();
    expect(listed).toHaveLength(totalRows);
    expect(requestedOffsets).toEqual([0, 1000]);
    expect(listed[0]?.path).toBe('notes/note-0000.md');
    expect(listed[totalRows - 1]?.path).toBe('notes/note-1249.md');
  });

  it('fails closed when Supabase listFiles pagination stalls on duplicate pages', async () => {
    const fullPage = Array.from({ length: 1_000 }, (_, index) => ({
      workspace_id: 'default',
      path: `notes/note-${String(index).padStart(4, '0')}.md`,
      content_hash: `hash-${index}`,
      size: 16,
      updated_at: '2026-12-14T00:00:00Z',
    }));

    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify(fullPage), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const provider = new SupabaseStorageProvider({
      supabaseUrl: 'https://example.supabase.co',
      anonKey: 'test-anon-key',
      fetchImpl,
    });

    await expect(provider.listFiles()).rejects.toMatchObject({
      code: 'STORAGE_FAILURE',
    });
  });

  it('rejects private and link-local HTTPS IP literals in normalizeSupabaseUrl', () => {
    expect(() => normalizeSupabaseUrl('https://169.254.169.254')).toThrow(/private, loopback, or link-local/i);
    expect(() => normalizeSupabaseUrl('https://10.0.0.5')).toThrow(/private, loopback, or link-local/i);
    expect(() => normalizeSupabaseUrl('https://192.168.1.10')).toThrow(/private, loopback, or link-local/i);
    expect(normalizeSupabaseUrl('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321');
    expect(normalizeSupabaseUrl('https://demo.supabase.co/')).toBe('https://demo.supabase.co');
  });

  it('fails closed instead of resetting when .nodus/byob-sync-state.json is corrupted', async () => {
    await withTempDir(async (dir) => {
      await mkdir(join(dir, '.nodus'), { recursive: true });
      await writeFile(join(dir, '.nodus', 'byob-sync-state.json'), '{not-valid-json', 'utf8');
      await expect(readByobSyncState(dir)).rejects.toMatchObject({
        code: 'INVALID_CONTENT',
      });
    });
  });

  it('cascade-cleans view orders and automations when deleting a database', async () => {
    await withTempDir(async (dir) => {
      const vault = await FileSystemVault.open(dir);
      const dbId = '11111111-1111-4111-8111-111111111111';
      const propId = '44444444-4444-4444-8444-444444444444';
      const viewId = '22222222-2222-4222-8222-222222222222';
      const autoId = '33333333-3333-4333-8333-333333333333';

      await vault.createDatabase({
        id: dbId,
        name: 'Sprint Board',
        properties: [{ id: propId, name: 'Status', type: 'text' }],
      });
      await vault.createDatabaseView({
        id: viewId,
        databaseId: dbId,
        name: 'Table',
        type: 'table',
        filters: [],
        sort: { propertyId: propId, direction: 'asc' },
        visiblePropertyIds: [propId],
        settings: {},
      });
      await vault.writeDatabaseViewOrder(dbId, [viewId], { expectedHash: null });
      await vault.writeDatabaseAutomations(
        [
          {
            id: autoId,
            databaseId: dbId,
            name: 'Auto tag',
            enabled: true,
            trigger: 'record-created',
            conditions: [],
            actions: [{ type: 'set-property', propertyId: propId, value: 'Todo' }],
            createdAt: '2026-12-14T00:00:00Z',
            updatedAt: '2026-12-14T00:00:00Z',
          },
        ],
        null,
      );

      await vault.deleteDatabase(dbId);

      await expect(stat(join(dir, '.nodus-orders', 'database-views', `${dbId}.json`))).rejects.toMatchObject({ code: 'ENOENT' });
      const { automations } = await vault.readDatabaseAutomations();
      expect(automations).toEqual([]);
    });
  });

  it('serves index.html with a Content-Security-Policy header from the desktop server', async () => {
    await withTempDir(async (dir) => {
      const distDir = join(dir, 'dist');
      const vaultDir = join(dir, 'vault');
      await mkdir(distDir, { recursive: true });
      await mkdir(vaultDir, { recursive: true });
      await writeFile(join(distDir, 'index.html'), '<!doctype html><html><body>Nodus</body></html>', 'utf8');

      const server = await startDesktopServer({
        distDir,
        defaultVaultPath: vaultDir,
        configuredVaultPath: vaultDir,
        preferencesPath: join(dir, 'preferences.json'),
        autoSeedStarter: false,
      });
      try {
        const res = await fetch(`${server.origin}/app`);
        expect(res.status).toBe(200);
        const csp = res.headers.get('content-security-policy');
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("object-src 'none'");
      } finally {
        await server.stop();
      }
    });
  });
});
