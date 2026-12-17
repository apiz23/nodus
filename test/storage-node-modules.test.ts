import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walkVault } from '../src/storage/fs/scan.js';
import { FileSystemVault } from '../src/storage/fs/vault.js';
import { withTempDir } from './tmp.js';

describe('vault scanning ignores dependency trees', () => {
  it('never reports notes or folders under node_modules', async () => {
    await withTempDir(async (root) => {
      await mkdir(join(root, 'notes'), { recursive: true });
      await writeFile(join(root, 'notes', 'kept.md'), '# Kept\n');
      await mkdir(join(root, 'presentation', 'node_modules', 'pkg'), { recursive: true });
      await writeFile(join(root, 'presentation', 'node_modules', 'pkg', 'README.md'), '# Vendored\n');
      await writeFile(join(root, 'presentation', 'slides.md'), '# Slides\n');

      const walk = await walkVault(root);
      expect(walk.entries.filter((entry) => entry.kind === 'note').map((entry) => entry.path)).toEqual([
        'notes/kept.md',
        'presentation/slides.md',
      ]);
      expect(walk.entries.some((entry) => entry.path.includes('node_modules'))).toBe(false);
      expect(walk.folders).toContain('notes');
      expect(walk.folders).toContain('presentation');
      expect(walk.folders.some((folder) => folder.includes('node_modules'))).toBe(false);

      const folders = await (await FileSystemVault.open(root)).listFolders();
      expect(folders).toContain('presentation');
      expect(folders.some((folder) => folder.includes('node_modules'))).toBe(false);
    });
  });

  it('excludes vendored files from folder delete and move inventories', async () => {
    await withTempDir(async (root) => {
      const vault = await FileSystemVault.open(root);
      await mkdir(join(root, 'presentation', 'node_modules', 'pkg'), { recursive: true });
      await writeFile(join(root, 'presentation', 'node_modules', 'pkg', 'README.md'), '# Vendored\n');
      await writeFile(join(root, 'presentation', 'slides.md'), '# Slides\n');

      expect(await vault.listFolders()).toEqual(['presentation']);
      const impact = await vault.inspectFolder('presentation');
      expect(impact.notes).toBe(1);
      expect(impact.folders).toBe(0);
      expect(impact.files).toBe(0);
    });
  });
});
