import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = resolve(root, 'dist-cli');

export async function buildCliBundle({ quiet = false } = {}) {
  await rm(outDir, { recursive: true, force: true });
  await build({
    entryPoints: [resolve(root, 'electron/server.ts')],
    outfile: resolve(outDir, 'server.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    packages: 'external',
    sourcemap: true,
  });
  if (!quiet) {
    process.stdout.write('Built Nodus CLI server bundle in dist-cli/server.mjs\n');
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await buildCliBundle();
}
