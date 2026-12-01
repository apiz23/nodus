import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { StorageError, storageFailure } from '../errors.js';
import type { FileMeta, VaultStorageProvider } from '../provider.js';
import { writeFileAtomic } from './atomic.js';
import { assertInsideRoot, assertNotSymlink, resolveInsideRoot } from './safe-path.js';

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function decodeUtf8(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new StorageError('INVALID_CONTENT', `File "${path}" is not valid UTF-8 text`, { path });
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function normalizeRelativePath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new StorageError('UNSAFE_PATH', 'Path must be a non-empty relative string');
  }
  if (rawPath.startsWith('/') || rawPath.endsWith('/') || rawPath.includes('\\') || /[\u0000-\u001f\u007f]/.test(rawPath)) {
    throw new StorageError('UNSAFE_PATH', `Path "${rawPath}" is not a valid vault-relative path`, { path: rawPath });
  }
  const segments = rawPath.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new StorageError('UNSAFE_PATH', `Path "${rawPath}" contains invalid path segments`, { path: rawPath });
  }
  return segments.join('/');
}

function normalizePrefix(prefix?: string): string {
  if (prefix === undefined || prefix === '') return '';
  const trimmed = prefix.replace(/\/+$/, '');
  if (trimmed === '') return '';
  return normalizeRelativePath(trimmed);
}

/**
 * Lightweight local filesystem implementation of `VaultStorageProvider` built on
 * `safe-path.ts` traversal guards and `atomic.ts` sibling-rename writes.
 */
export class LocalFsProvider implements VaultStorageProvider {
  readonly root: string;

  constructor(realRoot: string) {
    this.root = realRoot;
  }

  static async open(root: string): Promise<LocalFsProvider> {
    const absolute = resolve(root);
    await mkdir(absolute, { recursive: true });
    return new LocalFsProvider(await realpath(absolute));
  }

  async listFiles(prefix?: string): Promise<FileMeta[]> {
    const normalizedPrefix = normalizePrefix(prefix);
    const results: FileMeta[] = [];
    await this.collectFiles('', normalizedPrefix, results);
    results.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    return results;
  }

  async readFile(path: string): Promise<string> {
    const { text } = await this.readFileBytesAndMeta(path);
    return text;
  }

  async writeFile(path: string, content: string, expectedHash?: string): Promise<FileMeta> {
    const normalized = normalizeRelativePath(path);
    const absolute = await this.validateTarget(normalized);
    if (expectedHash !== undefined) {
      let currentHash: string | undefined;
      try {
        const current = await this.readFileBytesAndMeta(normalized);
        currentHash = current.meta.contentHash;
      } catch (error) {
        if (!(error instanceof StorageError) || error.code !== 'NOT_FOUND') throw error;
      }
      if (currentHash !== expectedHash) {
        throw new StorageError(
          'STALE_WRITE',
          `File "${normalized}" changed on disk after the caller read it${currentHash ? ` (current SHA-256: ${currentHash})` : ' or no longer exists'}; no write occurred`,
          { path: normalized, details: { paths: [normalized], ...(currentHash === undefined ? {} : { currentHash }) } },
        );
      }
    }

    const bytes = Buffer.from(content, 'utf8');
    try {
      await writeFileAtomic(absolute, bytes);
      const info = await lstat(absolute);
      return {
        path: normalized,
        updatedAt: info.mtime.toISOString(),
        contentHash: sha256Hex(bytes),
        size: bytes.byteLength,
      };
    } catch (error) {
      throw storageFailure(error, 'Write file', normalized);
    }
  }

  async deleteFile(path: string): Promise<void> {
    const normalized = normalizeRelativePath(path);
    const absolute = await this.validateTarget(normalized);
    let info;
    try {
      info = await lstat(absolute);
    } catch (error) {
      if (isMissing(error)) {
        throw new StorageError('NOT_FOUND', `File "${normalized}" was not found`, { path: normalized });
      }
      throw storageFailure(error, 'Delete file', normalized);
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new StorageError('UNSAFE_PATH', `Path "${normalized}" is not a regular file inside the vault`, { path: normalized });
    }
    try {
      await unlink(absolute);
    } catch (error) {
      if (isMissing(error)) {
        throw new StorageError('NOT_FOUND', `File "${normalized}" was not found`, { path: normalized });
      }
      throw storageFailure(error, 'Delete file', normalized);
    }
  }

  async exists(path: string): Promise<boolean> {
    const normalized = normalizeRelativePath(path);
    const absolute = await this.validateTarget(normalized);
    try {
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) {
        throw new StorageError('UNSAFE_PATH', `Path "${normalized}" is a symbolic link`, { path: normalized });
      }
      return info.isFile();
    } catch (error) {
      if (isMissing(error)) return false;
      if (error instanceof StorageError) throw error;
      throw storageFailure(error, 'Check file existence', normalized);
    }
  }

  private async validateTarget(normalizedPath: string): Promise<string> {
    const absolute = resolveInsideRoot(this.root, normalizedPath);
    await assertInsideRoot(this.root, absolute, normalizedPath);
    await assertNotSymlink(absolute, normalizedPath);
    return absolute;
  }

  private async readFileBytesAndMeta(rawPath: string): Promise<{ text: string; meta: FileMeta }> {
    const normalized = normalizeRelativePath(rawPath);
    const absolute = await this.validateTarget(normalized);
    let info;
    try {
      info = await lstat(absolute);
    } catch (error) {
      if (isMissing(error)) {
        throw new StorageError('NOT_FOUND', `File "${normalized}" was not found`, { path: normalized });
      }
      throw storageFailure(error, 'Read file', normalized);
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new StorageError('UNSAFE_PATH', `Path "${normalized}" is not a regular file inside the vault`, { path: normalized });
    }
    try {
      const bytes = await readFile(absolute);
      const text = decodeUtf8(bytes, normalized);
      return {
        text,
        meta: {
          path: normalized,
          updatedAt: info.mtime.toISOString(),
          contentHash: sha256Hex(bytes),
          size: bytes.byteLength,
        },
      };
    } catch (error) {
      if (error instanceof StorageError) throw error;
      if (isMissing(error)) {
        throw new StorageError('NOT_FOUND', `File "${normalized}" was not found`, { path: normalized });
      }
      throw storageFailure(error, 'Read file', normalized);
    }
  }

  private async collectFiles(relativeDir: string, prefix: string, out: FileMeta[]): Promise<void> {
    const absoluteDir = relativeDir === '' ? this.root : join(this.root, ...relativeDir.split('/'));
    let entries;
    try {
      entries = await readdir(absoluteDir, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) return;
      throw storageFailure(error, 'List directory', relativeDir === '' ? '.' : relativeDir);
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue;
      const childRelative = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (prefix === '' || prefix === childRelative || prefix.startsWith(`${childRelative}/`) || childRelative.startsWith(`${prefix}/`)) {
          await this.collectFiles(childRelative, prefix, out);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (prefix !== '' && childRelative !== prefix && !childRelative.startsWith(`${prefix}/`)) continue;
      const absoluteFile = join(absoluteDir, entry.name);
      const [info, bytes] = await Promise.all([lstat(absoluteFile), readFile(absoluteFile)]);
      out.push({
        path: childRelative,
        updatedAt: info.mtime.toISOString(),
        contentHash: sha256Hex(bytes),
        size: bytes.byteLength,
      });
    }
  }
}
