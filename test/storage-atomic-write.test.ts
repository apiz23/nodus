import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { writeFileAtomic } from '../src/storage/fs/atomic.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nodus-atomic-'));
  dirs.push(dir);
  return dir;
}

it('waits out a transient lock on the target before replacing it', async () => {
  const dir = await tempDir();
  const target = join(dir, 'note.md');
  await writeFile(target, 'old');
  const reader = await open(target, 'r');
  const released = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    await reader.close();
  })();
  await Promise.all([released, writeFileAtomic(target, 'new')]);
  await expect(readFile(target, 'utf8')).resolves.toBe('new');
});

it.skipIf(process.platform !== 'win32')('still reports a lock that outlives the retry budget', async () => {
  const dir = await tempDir();
  const target = join(dir, 'note.md');
  await writeFile(target, 'old');
  const reader = await open(target, 'r');
  try {
    await expect(writeFileAtomic(target, 'new')).rejects.toMatchObject({ code: 'EPERM' });
  } finally {
    await reader.close();
  }
});
