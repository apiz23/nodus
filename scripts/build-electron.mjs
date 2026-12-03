import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = resolve(root, 'dist-electron');

await rm(outDir, { recursive: true, force: true });

await Promise.all([
  build({
    entryPoints: [resolve(root, 'electron/main.ts')],
    outfile: resolve(outDir, 'main.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    packages: 'external',
    sourcemap: true,
  }),
  build({
    entryPoints: [resolve(root, 'electron/preload.ts')],
    outfile: resolve(outDir, 'preload.cjs'),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node24',
    external: ['electron'],
    sourcemap: true,
  }),
]);

process.stdout.write('Built Electron main and preload bundles in dist-electron/\n');
