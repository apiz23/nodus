import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalFsProvider } from '../src/storage/fs/local-provider.js';
import type { VaultStorageProvider } from '../src/storage/provider.js';

async function withProvider(run: (provider: VaultStorageProvider, root: string, parent: string) => Promise<void>) {
  const parent = await mkdtemp(join(tmpdir(), 'nodus-local-provider-'));
  const root = join(parent, 'vault');
  try {
    const provider = await LocalFsProvider.open(root);
    await run(provider, root, parent);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

describe('LocalFsProvider', () => {
  it('writes, lists, reads, checks existence, and deletes files atomically', async () => {
    await withProvider(async (provider) => {
      expect(await provider.exists('notes/hello.md')).toBe(false);

      const created = await provider.writeFile('notes/hello.md', '# Hello\n');
      expect(created.path).toBe('notes/hello.md');
      expect(created.size).toBe(8);
      expect(created.contentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(await provider.exists('notes/hello.md')).toBe(true);
      expect(await provider.readFile('notes/hello.md')).toBe('# Hello\n');

      await provider.writeFile('databases/db-1.json', '{"name":"Tasks"}\n');
      const all = await provider.listFiles();
      expect(all.map((item) => item.path)).toEqual(['databases/db-1.json', 'notes/hello.md']);
      const notesOnly = await provider.listFiles('notes');
      expect(notesOnly.map((item) => item.path)).toEqual(['notes/hello.md']);

      await provider.deleteFile('notes/hello.md');
      expect(await provider.exists('notes/hello.md')).toBe(false);
      await expect(provider.readFile('notes/hello.md')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  it('enforces conditional expectedHash writes with STALE_WRITE', async () => {
    await withProvider(async (provider) => {
      const v1 = await provider.writeFile('notes/cond.md', 'v1\n');
      const v2 = await provider.writeFile('notes/cond.md', 'v2\n', v1.contentHash);
      expect(v2.contentHash).not.toBe(v1.contentHash);

      await expect(provider.writeFile('notes/cond.md', 'stale\n', v1.contentHash)).rejects.toMatchObject({
        code: 'STALE_WRITE',
      });
      expect(await provider.readFile('notes/cond.md')).toBe('v2\n');
    });
  });

  it('rejects path traversal, symlinks, and invalid UTF-8 bytes', async () => {
    await withProvider(async (provider, root, parent) => {
      const outside = join(parent, 'secret.md');
      await writeFile(outside, 'secret', 'utf8');
      await symlink(outside, join(root, 'escape.md'));

      await expect(provider.readFile('../secret.md')).rejects.toMatchObject({ code: 'UNSAFE_PATH' });
      await expect(provider.writeFile('sub/../escape.md', 'x')).rejects.toMatchObject({ code: 'UNSAFE_PATH' });
      await expect(provider.readFile('escape.md')).rejects.toMatchObject({ code: 'UNSAFE_PATH' });
      await expect(provider.exists('escape.md')).rejects.toMatchObject({ code: 'UNSAFE_PATH' });

      await writeFile(join(root, 'bad.md'), Buffer.from([0xff, 0xfe]));
      await expect(provider.readFile('bad.md')).rejects.toMatchObject({ code: 'INVALID_CONTENT' });
      expect(await readFile(outside, 'utf8')).toBe('secret');
    });
  });
});
