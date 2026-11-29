import { randomUUID } from 'node:crypto';
import { open, mkdir, rename, rm, link } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { TEMP_PREFIX } from './layout.js';

/**
 * Windows rejects a replace-rename with `EPERM`/`EACCES`/`EBUSY` while any
 * handle still holds the target, including a brief hold by a virus scanner or
 * indexer. POSIX allows the same rename, so only Windows retries, and only for
 * a bounded budget before surfacing the original error.
 */
const WINDOWS_RENAME_RETRY_DELAYS_MS: readonly number[] = [50, 100, 200, 400, 800];

async function renameReplacingTarget(source: string, target: string): Promise<void> {
  if (process.platform !== 'win32') {
    await rename(source, target);
    return;
  }
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const transient = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      const delay = WINDOWS_RENAME_RETRY_DELAYS_MS[attempt];
      if (!transient || delay === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Writes a file through a temporary sibling and an atomic rename.
 *
 * Readers never observe a half-written target. Temporary-file cleanup is best
 * effort on caught errors; abnormal termination can leave a temporary sibling.
 * Not guaranteed: durability of the rename itself, or a vault-wide transaction
 * across several files.
 */
export async function writeFileAtomic(
  target: string,
  text: string | Uint8Array,
  options: { mode?: number; beforeRename?: (temporaryPath: string) => Promise<void> } = {},
): Promise<void> {
  const directory = dirname(target);
  await mkdir(directory, { recursive: true });

  const temporary = join(directory, `${TEMP_PREFIX}${randomUUID()}`);
  let handle: FileHandle | undefined;

  try {
    handle = await open(temporary, 'wx', options.mode);
    await handle.writeFile(text);
    await handle.sync();
    await handle.close();
    handle = undefined;
    // Import recovery may persist the temporary inode before rename so a crash
    // immediately after replacement can still prove which bytes it published.
    await options.beforeRename?.(temporary);
    await renameReplacingTarget(temporary, target);
    await syncDirectory(directory);
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Atomically creates a new file without replacing an existing destination. */
export async function writeFileAtomicExclusive(
  target: string, bytes: Uint8Array,
  options: { beforePublish?: (temporaryPath: string) => Promise<void>; retainTemporary?: boolean; temporaryPrefix?: string } = {},
): Promise<void> {
  const directory = dirname(target);
  await mkdir(directory, { recursive: true });
  const prefix = options.temporaryPrefix ?? TEMP_PREFIX;
  if (!prefix.startsWith('.') || prefix.includes('/') || prefix.includes('\\')) throw new Error('Invalid exclusive temporary prefix');
  const temporary = join(directory, `${prefix}${randomUUID()}`);
  let handle: FileHandle | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    // Persist publication ownership before making the inode visible at its final path.
    await options.beforePublish?.(temporary);
    // Hard-link creation is atomic and fails with EEXIST instead of replacing.
    await link(temporary, target);
    // Some durable workflows keep this hard link as ownership evidence so a
    // later retry can distinguish their publication from an identical file.
    if (!options.retainTemporary) await rm(temporary, { force: true }).catch(() => undefined);
    await syncDirectory(directory);
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => undefined);
    if (!options.retainTemporary) await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Atomically publishes an already-synced staged file without replacing a target.
 * The hard link also lets a transaction prove ownership by comparing file identity
 * before rollback; callers must keep the staged source until the transaction ends.
 */
export async function linkFileAtomicExclusive(source: string, target: string): Promise<void> {
  const directory = dirname(target);
  await mkdir(directory, { recursive: true });
  await link(source, target);
  await syncDirectory(directory);
}

/** Best-effort directory metadata flush. Unsupported on Windows; ignored. */
async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') return;
  let handle: FileHandle | undefined;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch {
    // Some filesystems reject directory fsync. The rename already happened.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
