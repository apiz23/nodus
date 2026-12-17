import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { StorageError } from '../storage/errors.js';
import { isInsideRoot } from '../storage/fs/safe-path.js';

export const HTML_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_ENTRIES = 20_000;
const HTML_EXTENSIONS = new Set(['.html', '.htm']);
/** Directories that hold managed or tooling files, never standalone documents. */
const SKIPPED_DIRECTORIES = new Set(['attachments', 'node_modules']);

export interface HtmlDocumentSummary {
  id: string;
  /** Vault-relative POSIX path. */
  path: string;
  name: string;
  updatedAt: string;
  size: number;
}

export interface HtmlDocument extends HtmlDocumentSummary {
  content: string;
}

/**
 * Lists standalone HTML files stored anywhere in the vault (except hidden,
 * symlinked, and managed attachment directories). HTML documents are read-only
 * viewables: they are not Markdown notes, are never indexed, and never affect
 * wiki links, databases, search, export, or backup.
 */
export async function listHtmlDocuments(root: string): Promise<HtmlDocumentSummary[]> {
  const documents: HtmlDocumentSummary[] = [];
  const budget = { entries: 0 };

  const walk = async (absolute: string, relative: string, depth: number): Promise<void> => {
    let dirents;
    try {
      dirents = await readdir(absolute, { withFileTypes: true });
    } catch (error) {
      if (depth === 0) throw storageFailure(error, 'Read vault directory', relative || '.');
      return;
    }

    dirents.sort((left, right) => left.name.localeCompare(right.name));

    for (const dirent of dirents) {
      if (dirent.name.startsWith('.')) continue;
      budget.entries += 1;
      if (budget.entries > MAX_ENTRIES) {
        throw new StorageError('INVALID_CONTENT', `HTML document scan exceeded the ${MAX_ENTRIES}-entry limit`);
      }

      const childRelative = relative === '' ? dirent.name : `${relative}/${dirent.name}`;
      const childAbsolute = join(absolute, dirent.name);

      if (dirent.isSymbolicLink()) continue;
      if (dirent.isDirectory()) {
        if (depth + 1 > MAX_DEPTH || SKIPPED_DIRECTORIES.has(dirent.name.toLowerCase())) continue;
        await walk(childAbsolute, childRelative, depth + 1);
        continue;
      }
      if (!dirent.isFile() || !HTML_EXTENSIONS.has(extname(dirent.name).toLowerCase())) continue;

      try {
        const info = await lstat(childAbsolute);
        if (!info.isFile() || info.size > HTML_DOCUMENT_MAX_BYTES) continue;
        documents.push({
          id: htmlDocumentId(childRelative),
          path: childRelative,
          name: dirent.name,
          updatedAt: info.mtime.toISOString(),
          size: info.size,
        });
      } catch {
        // A file removed between readdir and stat is simply no longer listed.
      }
    }
  };

  await walk(root, '', 0);
  return documents.sort((left, right) => left.path.localeCompare(right.path));
}

export async function readHtmlDocument(root: string, path: string): Promise<HtmlDocument> {
  assertHtmlDocumentPath(path);
  const absolute = join(root, ...path.split('/'));
  if (!(await isInsideRoot(root, absolute))) {
    throw new StorageError('UNSAFE_PATH', 'HTML document path must stay inside the vault', { path });
  }

  let info;
  try {
    info = await lstat(absolute);
  } catch (error) {
    throw storageFailure(error, 'Read HTML document', path);
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new StorageError('UNSAFE_PATH', 'HTML document must be a regular file inside the vault', { path });
  }
  if (info.size > HTML_DOCUMENT_MAX_BYTES) {
    throw new StorageError('INVALID_INPUT', 'HTML document is larger than 5 MiB', { path });
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(absolute);
  } catch (error) {
    throw storageFailure(error, 'Read HTML document', path);
  }

  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new StorageError('INVALID_CONTENT', 'HTML document is not valid UTF-8 text', { path });
  }
  if (content.includes('\u0000')) {
    throw new StorageError('INVALID_CONTENT', 'HTML document contains binary data', { path });
  }

  return {
    id: htmlDocumentId(path),
    path,
    name: basename(path),
    updatedAt: info.mtime.toISOString(),
    size: bytes.length,
    content,
  };
}

/** Rejects traversal, hidden paths, absolute paths, and non-HTML extensions. */
export function assertHtmlDocumentPath(path: string): void {
  if (
    path === '' ||
    path.length > 512 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    /[\u0000-\u001f\u007f:]/.test(path) ||
    path.split('/').some((part) => part === '' || part === '.' || part === '..' || part.startsWith('.')) ||
    !HTML_EXTENSIONS.has(extname(path).toLowerCase())
  ) {
    throw new StorageError('UNSAFE_PATH', 'Invalid HTML document path', { path });
  }
}

function htmlDocumentId(path: string): string {
  return `html-${createHash('sha256').update(path.normalize('NFC')).digest('hex').slice(0, 24)}`;
}

function storageFailure(error: unknown, operation: string, path: string): StorageError {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
    return new StorageError('NOT_FOUND', `"${path}" was not found`, { path, cause: error });
  }
  return new StorageError('INVALID_CONTENT', `${operation} failed`, { path, cause: error });
}
