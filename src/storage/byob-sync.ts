import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, realpath, stat, unlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { projectNoteProperties } from '../database/note-properties.js';
import type { DatabaseDefinition } from '../database/schema.js';
import { readPageIcon } from '../domain/page-icon.js';
import { writeFileAtomic } from './fs/atomic.js';
import { LocalFsProvider } from './fs/local-provider.js';
import { withVaultRootLock } from './fs/root-lock.js';
import { assertInsideRoot, assertNotSymlink, resolveInsideRoot } from './fs/safe-path.js';
import { FileSystemVault } from './fs/vault.js';
import { StorageError } from './errors.js';
import type { FileMeta } from './provider.js';
import {
  normalizeSupabaseUrl,
  SupabaseStorageProvider,
  type StructuredSupabaseSnapshot,
  type StructuredSupabaseSyncCounts,
  type SupabaseWorkspacePurgeResult,
} from './supabase-provider.js';

const CONFIG_FORMAT = 'nodus-byob-sync-config';
const STATE_FORMAT = 'nodus-byob-sync-state';
const CONFIG_VERSION = 1;
const SYNC_TEXT_PREFIXES = ['notes', 'databases', 'database-views', 'templates'] as const;
const SYNC_TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.json', '.yaml', '.yml']);
/**
 * Binary assets live beside notes (for example `notes/Projects/Relay Desk/assets/*.png`)
 * and are synced through the Supabase attachment bucket plus the manifest, never
 * through the UTF-8 text table.
 */
const SYNC_BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.svg',
  '.pdf', '.docx', '.mp3', '.mp4', '.webm', '.wav', '.zip',
]);
const ATTACHMENTS_MANIFEST_PATH = '.nodus/attachments-manifest.json';

export interface ByobSyncConfig {
  supabaseUrl: string;
  anonKey: string;
  workspaceId: string;
  enabled: boolean;
}

export interface PublicByobSyncConfig {
  supabaseUrl: string;
  workspaceId: string;
  enabled: boolean;
  hasAnonKey: boolean;
  anonKeyPreview: string | null;
}

export interface ByobSyncFileState {
  localHash: string;
  remoteHash: string;
}

export interface ByobSyncState {
  lastSyncAt: string | null;
  files: Record<string, ByobSyncFileState>;
  /** Binary assets (attachments and note-local images) synced via the bucket. */
  binaries?: Record<string, ByobSyncFileState>;
}

export interface ByobSyncConflict {
  path: string;
  localHash: string | null;
  remoteHash: string | null;
}

export type ByobSyncMode = 'two-way' | 'push' | 'pull';
export type ByobConflictResolution = 'keep-local' | 'keep-remote' | 'skip';

export type ByobLocalChangeKind = 'modified' | 'added' | 'deleted';

export interface ByobLocalChange {
  path: string;
  kind: ByobLocalChangeKind;
}

export interface ByobLocalChangesSummary {
  modified: number;
  added: number;
  deleted: number;
  total: number;
  changes: ByobLocalChange[];
}

export type ByobRemoteDiffState = 'ahead' | 'behind' | 'conflict';

export interface ByobRemoteDiffEntry {
  path: string;
  state: ByobRemoteDiffState;
  localHash: string | null;
  remoteHash: string | null;
  baseHash: string | null;
  /** Truncated text preview for side-by-side review; binary files stay null. */
  localPreview: string | null;
  remotePreview: string | null;
}

export interface ByobRemoteCheck {
  checkedAt: string;
  lastSyncAt: string | null;
  ahead: ByobRemoteDiffEntry[];
  behind: ByobRemoteDiffEntry[];
  conflicts: ByobRemoteDiffEntry[];
  unchanged: number;
}

export interface ByobRemoteItem {
  path: string;
  kind: 'file' | 'binary';
  contentHash: string;
  size: number | null;
  updatedAt: string | null;
  existsLocally: boolean;
}

export interface ByobRemoteInventory {
  workspaceId: string;
  fetchedAt: string;
  items: ByobRemoteItem[];
  fileCount: number;
  binaryCount: number;
}

export interface ByobDeleteRemoteItemInput {
  path: string;
  kind: 'file' | 'binary';
  alsoDeleteLocal?: boolean;
}

export interface ByobDeleteRemoteItemResult {
  path: string;
  kind: 'file' | 'binary';
  deletedRemote: boolean;
  deletedLocal: boolean;
}

export interface ByobPurgeWorkspaceResult extends SupabaseWorkspacePurgeResult {
  disconnected: boolean;
}

export interface ByobSyncItemInput {
  path: string;
  kind?: 'file' | 'binary';
  mode: 'push' | 'pull';
}

export interface ByobSyncItemResult {
  path: string;
  kind: 'file' | 'binary';
  mode: 'push' | 'pull';
  syncedAt: string;
  contentHash: string;
}

const REMOTE_PREVIEW_CHARS = 700;
const REMOTE_PREVIEW_LIMIT = 40;

export interface ByobSyncResult {
  mode: ByobSyncMode;
  syncedAt: string;
  pushed: string[];
  pulled: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  unchangedCount: number;
  conflicts: ByobSyncConflict[];
  structuredSynced?: StructuredSupabaseSyncCounts | null;
}

async function buildStructuredSnapshot(vaultRoot: string, syncedAt: string): Promise<StructuredSupabaseSnapshot> {
  const vault = await FileSystemVault.open(vaultRoot);
  try {
    const [snapshot, viewEntries] = await Promise.all([
      vault.databaseRowsSnapshot(),
      vault.listDatabaseViews(),
    ]);
    const schemas = new Map<string, DatabaseDefinition>(
      snapshot.databases.map(({ database }) => [database.id, database]),
    );
    const orderByDb = new Map<string, Map<string, number>>();
    for (const { database } of snapshot.databases) {
      const order = await vault.readDatabaseViewOrder(database.id);
      orderByDb.set(database.id, new Map(order.viewIds.map((viewId, index) => [viewId, index])));
    }

    const notes: StructuredSupabaseSnapshot['notes'] = snapshot.notes.map(({ note, hash }) => ({
      id: note.id,
      path: note.path,
      title: note.title,
      body_md: note.body,
      tags: [...note.tags],
      aliases: [...note.aliases],
      icon: readPageIcon(note.extraFrontmatter),
      frontmatter: note.extraFrontmatter,
      content_hash: hash,
      created_at: note.createdAt,
      updated_at: note.updatedAt,
    }));

    const databases: StructuredSupabaseSnapshot['databases'] = snapshot.databases.map(({ database }) => ({
      id: database.id,
      name: database.name,
      properties: database.properties,
      updated_at: syncedAt,
    }));

    const rows: StructuredSupabaseSnapshot['rows'] = [];
    for (const { note } of snapshot.notes) {
      const projection = projectNoteProperties(note, schemas);
      for (const row of projection.rows) {
        rows.push({
          database_id: row.databaseId,
          note_id: row.noteId,
          values: row.values,
          updated_at: note.updatedAt,
        });
      }
    }

    const views: StructuredSupabaseSnapshot['views'] = viewEntries.map(({ view }) => {
      const { id, databaseId, name, type, ...config } = view;
      return {
        id,
        database_id: databaseId,
        name,
        layout: type ?? 'table',
        config,
        sort_order: orderByDb.get(databaseId)?.get(id) ?? 0,
        updated_at: syncedAt,
      };
    });

    return { notes, databases, rows, views };
  } finally {
    vault.dispose();
  }
}

function configPathFor(vaultRoot: string): string {
  return join(vaultRoot, '.nodus', 'byob-sync.json');
}

function statePathFor(vaultRoot: string): string {
  return join(vaultRoot, '.nodus', 'byob-sync-state.json');
}

function maskAnonKey(key: string): string | null {
  const trimmed = key.trim();
  if (trimmed === '') return null;
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

/** Returns the normalized origin of an already-validated Supabase URL. */
function supabaseUrlOrigin(url: string): string {
  return new URL(url).origin;
}

export function toPublicByobConfig(config: ByobSyncConfig | null): PublicByobSyncConfig | null {
  if (config === null) return null;
  return {
    supabaseUrl: config.supabaseUrl,
    workspaceId: config.workspaceId,
    enabled: config.enabled,
    hasAnonKey: config.anonKey.trim() !== '',
    anonKeyPreview: maskAnonKey(config.anonKey),
  };
}

export async function readByobConfig(vaultRoot: string): Promise<ByobSyncConfig | null> {
  let raw: string;
  try {
    raw = await readFile(configPathFor(vaultRoot), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new StorageError('INVALID_CONTENT', 'Stored BYOB Supabase config is malformed JSON.');
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new StorageError('INVALID_CONTENT', 'Stored BYOB Supabase config is invalid.');
  }
  const record = parsed as Record<string, unknown>;
  if (record.format !== CONFIG_FORMAT || record.version !== CONFIG_VERSION) {
    throw new StorageError('UNSUPPORTED_VERSION', 'Unsupported BYOB Supabase config version.');
  }
  if (
    typeof record.supabaseUrl !== 'string' ||
    typeof record.anonKey !== 'string' ||
    typeof record.workspaceId !== 'string' ||
    typeof record.enabled !== 'boolean'
  ) {
    throw new StorageError('INVALID_CONTENT', 'Stored BYOB Supabase config has invalid fields.');
  }

  return {
    supabaseUrl: normalizeSupabaseUrl(record.supabaseUrl),
    anonKey: record.anonKey,
    workspaceId: record.workspaceId,
    enabled: record.enabled,
  };
}

export async function saveByobConfig(
  vaultRoot: string,
  input: { supabaseUrl?: string; anonKey?: string; workspaceId?: string; enabled?: boolean },
): Promise<ByobSyncConfig> {
  const existing = await readByobConfig(vaultRoot).catch(() => null);
  const rawUrl = input.supabaseUrl !== undefined && input.supabaseUrl.trim() !== ''
    ? input.supabaseUrl
    : (existing?.supabaseUrl ?? '');
  if (rawUrl.trim() === '') {
    throw new StorageError('INVALID_INPUT', 'Supabase URL is required.');
  }
  const supabaseUrl = normalizeSupabaseUrl(rawUrl);
  const suppliedAnonKey = input.anonKey !== undefined && input.anonKey.trim() !== ''
    ? input.anonKey.trim()
    : null;
  const anonKey = suppliedAnonKey ?? (existing?.anonKey ?? '');
  if (anonKey === '') {
    throw new StorageError('INVALID_INPUT', 'Supabase anon key is required.');
  }
  // Bind the stored credential to the URL origin: falling back to the existing
  // anon key while changing the project URL would silently persist the secret
  // against a new origin.
  if (
    suppliedAnonKey === null &&
    existing !== null &&
    supabaseUrlOrigin(supabaseUrl) !== supabaseUrlOrigin(existing.supabaseUrl)
  ) {
    throw new StorageError('INVALID_INPUT', 'Supabase URL changed; re-enter the anon key for the new project.');
  }

  const workspaceId = (input.workspaceId ?? existing?.workspaceId ?? 'default').trim();
  if (workspaceId === '' || !/^[a-zA-Z0-9._-]+$/.test(workspaceId)) {
    throw new StorageError('INVALID_INPUT', 'Workspace ID must match /^[a-zA-Z0-9._-]+$/.');
  }

  const next: ByobSyncConfig = {
    supabaseUrl,
    anonKey,
    workspaceId,
    enabled: input.enabled ?? true,
  };
  // Store the plaintext anon key with owner-only permissions and keep the
  // containing directory private so a shared or Git-synced vault does not
  // expose the credential to other local users.
  const configDirectory = join(vaultRoot, '.nodus');
  await mkdir(configDirectory, { recursive: true, mode: 0o700 });
  await chmod(configDirectory, 0o700).catch(() => undefined);
  const configPath = configPathFor(vaultRoot);
  await writeFileAtomic(
    configPath,
    `${JSON.stringify({ format: CONFIG_FORMAT, version: CONFIG_VERSION, ...next }, null, 2)}\n`,
    { mode: 0o600 },
  );
  await chmod(configPath, 0o600).catch(() => undefined);
  return next;
}

export async function deleteByobConfig(vaultRoot: string): Promise<void> {
  for (const target of [configPathFor(vaultRoot), statePathFor(vaultRoot)]) {
    try {
      await unlink(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export async function readByobSyncState(vaultRoot: string): Promise<ByobSyncState> {
  let raw: string;
  try {
    raw = await readFile(statePathFor(vaultRoot), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { lastSyncAt: null, files: {}, binaries: {} };
    }
    throw error;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new StorageError(
      'INVALID_CONTENT',
      'BYOB sync state file (.nodus/byob-sync-state.json) is corrupted. Refusing to reset state automatically to prevent resurrecting deleted files.',
      { path: '.nodus/byob-sync-state.json' },
    );
  }
  if (parsed?.format !== STATE_FORMAT || parsed?.version !== CONFIG_VERSION || typeof parsed.files !== 'object' || parsed.files === null) {
    throw new StorageError(
      'INVALID_CONTENT',
      'BYOB sync state file (.nodus/byob-sync-state.json) has an unrecognized format or version.',
      { path: '.nodus/byob-sync-state.json' },
    );
  }
  return {
    lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
    files: parsed.files as Record<string, ByobSyncFileState>,
    binaries: parseBinaryState(parsed.binaries),
  };
}

function parseBinaryState(value: unknown): Record<string, ByobSyncFileState> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, ByobSyncFileState> = {};
  for (const [path, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.localHash === 'string' && typeof record.remoteHash === 'string') {
      out[path] = { localHash: record.localHash, remoteHash: record.remoteHash };
    }
  }
  return out;
}

async function writeByobSyncState(vaultRoot: string, state: ByobSyncState): Promise<void> {
  await writeFileAtomic(
    statePathFor(vaultRoot),
    `${JSON.stringify({ format: STATE_FORMAT, version: CONFIG_VERSION, ...state, binaries: state.binaries ?? {} }, null, 2)}\n`,
  );
}

function hasSyncableTextExtension(path: string): boolean {
  const filename = path.split('/').at(-1) ?? '';
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return false;
  return SYNC_TEXT_EXTENSIONS.has(filename.slice(dot).toLowerCase());
}

function isSyncableTextPath(path: string): boolean {
  return (
    SYNC_TEXT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)) &&
    hasSyncableTextExtension(path)
  );
}

async function collectLocalTextMap(local: LocalFsProvider): Promise<Map<string, FileMeta>> {
  const map = new Map<string, FileMeta>();
  for (const prefix of SYNC_TEXT_PREFIXES) {
    const files = await local.listFiles(prefix);
    for (const file of files) {
      if (isSyncableTextPath(file.path)) {
        map.set(file.path, file);
      }
    }
  }
  return map;
}

function isSyncableBinaryPath(path: string): boolean {
  // Reject traversal, empty, and dotfile segments so managed metadata such as
  // `.nodus/byob-sync.json` and hidden files can never be treated as syncable.
  if (path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..' || segment.startsWith('.'))) {
    return false;
  }
  if (path.startsWith('attachments/')) return path.length > 'attachments/'.length;
  if (!SYNC_TEXT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return false;
  const filename = path.split('/').at(-1) ?? '';
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return false;
  return SYNC_BINARY_EXTENSIONS.has(filename.slice(dot).toLowerCase());
}

/**
 * Validates a binary attachment path for local filesystem I/O and returns its
 * absolute path inside the vault. Mirrors `LocalFsProvider.validateTarget`:
 * lexical containment, realpath containment (defeats directory symlinks), and
 * a leaf symlink check. Must be called before any read/write/unlink of binary
 * sync data.
 */
async function validateBinaryTarget(vaultRoot: string, relPath: string): Promise<string> {
  if (!isSyncableBinaryPath(relPath)) {
    throw new StorageError('UNSAFE_PATH', `"${relPath}" is not a syncable binary path.`);
  }
  // Resolve against the real vault root so the lexical prefix check and the
  // realpath ancestor check agree (the configured root may itself be a symlink).
  const realRoot = await realpath(vaultRoot);
  const absolute = resolveInsideRoot(realRoot, relPath);
  await assertInsideRoot(realRoot, absolute, relPath);
  await assertNotSymlink(absolute, relPath);
  return absolute;
}

async function collectLocalBinaryMap(vaultRoot: string): Promise<Map<string, { size: number; hash: string }>> {
  const entries = new Map<string, { size: number; hash: string }>();

  async function walk(dir: string): Promise<void> {
    let list;
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const item of list) {
      if (item.name.startsWith('.')) continue;
      const full = join(dir, item.name);
      if (item.isDirectory()) {
        await walk(full);
      } else if (item.isFile()) {
        const rel = relative(vaultRoot, full).replace(/\\/g, '/');
        if (!isSyncableBinaryPath(rel)) continue;
        const bytes = await readFile(full);
        const info = await stat(full);
        entries.set(rel, {
          size: info.size,
          hash: createHash('sha256').update(bytes).digest('hex'),
        });
      }
    }
  }

  await walk(join(vaultRoot, 'attachments'));
  for (const prefix of SYNC_TEXT_PREFIXES) {
    await walk(join(vaultRoot, prefix));
  }
  return entries;
}

function parseAttachmentsManifest(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (isSyncableBinaryPath(k) && typeof v === 'string') out[k] = v;
      }
      return out;
    }
  } catch {
    // Treat unreadable manifest as empty so local/remote attachments recover cleanly.
  }
  return {};
}

export async function syncByobVault(
  vaultRoot: string,
  options?: {
    mode?: ByobSyncMode;
    resolutions?: Record<string, ByobConflictResolution>;
    fetchImpl?: typeof fetch;
    provider?: SupabaseStorageProvider;
  },
): Promise<ByobSyncResult> {
  const mode: ByobSyncMode = options?.mode ?? 'two-way';
  const resolutions = options?.resolutions ?? {};

  let provider = options?.provider;
  if (!provider) {
    const config = await readByobConfig(vaultRoot);
    if (!config || !config.enabled) {
      throw new StorageError('INVALID_INPUT', 'BYOB Supabase sync is not configured or is disabled.');
    }
    provider = new SupabaseStorageProvider({
      supabaseUrl: config.supabaseUrl,
      anonKey: config.anonKey,
      workspaceId: config.workspaceId,
      fetchImpl: options?.fetchImpl,
    });
  }

  const local = await LocalFsProvider.open(vaultRoot);
  const previousState = await readByobSyncState(vaultRoot);
  const nextFilesState: Record<string, ByobSyncFileState> = {};

  const [localMap, remoteList] = await Promise.all([
    collectLocalTextMap(local),
    provider.listFiles(),
  ]);
  const remoteMap = new Map<string, FileMeta>();
  for (const file of remoteList) {
    if (isSyncableTextPath(file.path)) remoteMap.set(file.path, file);
  }

  const allPaths = new Set([...localMap.keys(), ...remoteMap.keys(), ...Object.keys(previousState.files).filter(isSyncableTextPath)]);
  const pushed: string[] = [];
  const pulled: string[] = [];
  const deletedLocal: string[] = [];
  const deletedRemote: string[] = [];
  const conflicts: ByobSyncConflict[] = [];
  let unchangedCount = 0;

  const sortedPaths = [...allPaths].sort((a, b) => a.localeCompare(b));

  for (const path of sortedPaths) {
    const localMeta = localMap.get(path);
    const remoteMeta = remoteMap.get(path);
    const base = previousState.files[path];

    const localHash = localMeta?.contentHash ?? null;
    const remoteHash = remoteMeta?.contentHash ?? null;

    if (localHash === remoteHash) {
      if (localHash !== null) {
        nextFilesState[path] = { localHash, remoteHash: localHash };
        unchangedCount += 1;
      }
      continue;
    }

    const explicitChoice = resolutions[path];
    let action: 'push' | 'pull' | 'delete-local' | 'delete-remote' | 'conflict' | 'skip';

    if (explicitChoice === 'skip') {
      action = 'skip';
    } else if (explicitChoice === 'keep-local' || mode === 'push') {
      action = localHash === null ? 'delete-remote' : 'push';
    } else if (explicitChoice === 'keep-remote' || mode === 'pull') {
      action = remoteHash === null ? 'delete-local' : 'pull';
    } else if (base === undefined) {
      if (localHash !== null && remoteHash === null) action = 'push';
      else if (remoteHash !== null && localHash === null) action = 'pull';
      else action = 'conflict';
    } else {
      const localChanged = localHash !== base.localHash;
      const remoteChanged = remoteHash !== base.remoteHash;
      if (localChanged && !remoteChanged) {
        action = localHash === null ? 'delete-remote' : 'push';
      } else if (!localChanged && remoteChanged) {
        action = remoteHash === null ? 'delete-local' : 'pull';
      } else {
        action = 'conflict';
      }
    }

    if (action === 'push') {
      const content = await local.readFile(path);
      const written = await provider.writeFile(path, content, remoteHash ?? undefined);
      nextFilesState[path] = { localHash: localHash!, remoteHash: written.contentHash };
      pushed.push(path);
    } else if (action === 'pull') {
      const content = await provider.readFile(path);
      const written = await withVaultRootLock(vaultRoot, () => local.writeFile(path, content, localHash ?? undefined));
      nextFilesState[path] = { localHash: written.contentHash, remoteHash: remoteHash! };
      pulled.push(path);
    } else if (action === 'delete-remote') {
      await provider.deleteFile(path);
      deletedRemote.push(path);
    } else if (action === 'delete-local') {
      await withVaultRootLock(vaultRoot, () => local.deleteFile(path));
      deletedLocal.push(path);
    } else if (action === 'conflict') {
      conflicts.push({ path, localHash, remoteHash });
      if (base !== undefined) nextFilesState[path] = base;
    } else if (base !== undefined) {
      nextFilesState[path] = base;
    }
  }

  // Sync binary assets (attachments and note-local images) through the bucket,
  // tracking hashes locally so Git-style indicators stay network-free.
  const localBinaries = await collectLocalBinaryMap(vaultRoot);
  const manifestMeta = remoteList.find((item) => item.path === ATTACHMENTS_MANIFEST_PATH);
  const remoteManifest = manifestMeta
    ? parseAttachmentsManifest(await provider.readFile(ATTACHMENTS_MANIFEST_PATH))
    : {};
  const previousBinaries = previousState.binaries ?? {};
  const nextBinaries: Record<string, ByobSyncFileState> = {};
  const nextManifest: Record<string, string> = { ...remoteManifest };
  const binaryPaths = new Set([
    ...localBinaries.keys(),
    ...Object.keys(remoteManifest),
    ...Object.keys(previousBinaries),
  ]);

  for (const relPath of [...binaryPaths].sort((a, b) => a.localeCompare(b))) {
    // Skip legacy or otherwise non-syncable state entries (for example a
    // dotfile path recorded by an older build) instead of aborting the sync.
    if (!isSyncableBinaryPath(relPath)) continue;
    const localEntry = localBinaries.get(relPath);
    const remoteHash = remoteManifest[relPath] ?? null;
    const localHash = localEntry?.hash ?? null;
    const base = previousBinaries[relPath];

    if (localHash === remoteHash) {
      if (localHash !== null) nextBinaries[relPath] = { localHash, remoteHash: localHash };
      continue;
    }

    const explicitChoice = resolutions[relPath];
    let action: 'push' | 'pull' | 'delete-local' | 'delete-remote' | 'conflict' | 'skip';

    if (explicitChoice === 'skip') {
      action = 'skip';
    } else if (explicitChoice === 'keep-local' || mode === 'push') {
      action = localHash === null ? 'delete-remote' : 'push';
    } else if (explicitChoice === 'keep-remote' || mode === 'pull') {
      action = remoteHash === null ? 'delete-local' : 'pull';
    } else if (base === undefined) {
      if (localHash !== null && remoteHash === null) action = 'push';
      else if (remoteHash !== null && localHash === null) action = 'pull';
      else action = 'conflict';
    } else {
      const localChanged = localHash !== base.localHash;
      const remoteChanged = remoteHash !== base.remoteHash;
      if (localChanged && !remoteChanged) {
        action = localHash === null ? 'delete-remote' : 'push';
      } else if (!localChanged && remoteChanged) {
        action = remoteHash === null ? 'delete-local' : 'pull';
      } else {
        action = 'conflict';
      }
    }

    if (action === 'push') {
      const target = await validateBinaryTarget(vaultRoot, relPath);
      const bytes = await readFile(target);
      await provider.uploadAttachment(relPath, bytes);
      nextManifest[relPath] = localHash!;
      nextBinaries[relPath] = { localHash: localHash!, remoteHash: localHash! };
      pushed.push(relPath);
    } else if (action === 'pull') {
      const bytes = await provider.downloadAttachment(relPath);
      const target = await validateBinaryTarget(vaultRoot, relPath);
      await withVaultRootLock(vaultRoot, async () => {
        await mkdir(join(target, '..'), { recursive: true });
        await writeFileAtomic(target, bytes);
      });
      nextManifest[relPath] = remoteHash!;
      nextBinaries[relPath] = { localHash: remoteHash!, remoteHash: remoteHash! };
      pulled.push(relPath);
    } else if (action === 'delete-remote') {
      await provider.deleteAttachment(relPath);
      delete nextManifest[relPath];
      deletedRemote.push(relPath);
    } else if (action === 'delete-local') {
      await withVaultRootLock(vaultRoot, async () => {
        try {
          const target = await validateBinaryTarget(vaultRoot, relPath);
          await unlink(target);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      });
      delete nextManifest[relPath];
      deletedLocal.push(relPath);
    } else if (action === 'conflict') {
      conflicts.push({ path: relPath, localHash, remoteHash });
      if (base !== undefined) nextBinaries[relPath] = base;
    } else if (base !== undefined) {
      nextBinaries[relPath] = base;
    }
  }

  const nextManifestJson = JSON.stringify(nextManifest, null, 2);
  const currentManifestJson = manifestMeta ? JSON.stringify(remoteManifest, null, 2) : null;
  if (nextManifestJson !== currentManifestJson && (Object.keys(nextManifest).length > 0 || manifestMeta !== undefined)) {
    await provider.writeFile(ATTACHMENTS_MANIFEST_PATH, `${nextManifestJson}\n`, manifestMeta?.contentHash);
  }

  const syncedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  let structuredSynced: StructuredSupabaseSyncCounts | null = null;
  if (typeof provider.syncStructuredSnapshot === 'function') {
    const structured = await buildStructuredSnapshot(vaultRoot, syncedAt);
    structuredSynced = await provider.syncStructuredSnapshot(structured);
  }

  await writeByobSyncState(vaultRoot, {
    lastSyncAt: syncedAt,
    files: nextFilesState,
    binaries: nextBinaries,
  });

  return {
    mode,
    syncedAt,
    pushed,
    pulled,
    deletedLocal,
    deletedRemote,
    unchangedCount,
    conflicts,
    structuredSynced,
  };
}

/**
 * Computes Git-like local change status against the last synced BYOB snapshot
 * without making any network requests to Supabase.
 */
export async function inspectByobLocalChanges(
  vaultRoot: string,
  preloadedState?: ByobSyncState,
): Promise<ByobLocalChangesSummary> {
  const state = preloadedState ?? await readByobSyncState(vaultRoot);
  const local = await LocalFsProvider.open(vaultRoot);
  const localMap = await collectLocalTextMap(local);
  const changes: ByobLocalChange[] = [];
  let modified = 0;
  let added = 0;
  let deleted = 0;

  const sortedLocal = [...localMap.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [path, meta] of sortedLocal) {
    const tracked = state.files[path];
    if (tracked === undefined) {
      added += 1;
      changes.push({ path, kind: 'added' });
    } else if (meta.contentHash !== tracked.localHash) {
      modified += 1;
      changes.push({ path, kind: 'modified' });
    }
  }

  const deletedPaths = Object.keys(state.files)
    .filter((path) => isSyncableTextPath(path) && !localMap.has(path))
    .sort((a, b) => a.localeCompare(b));
  for (const path of deletedPaths) {
    deleted += 1;
    changes.push({ path, kind: 'deleted' });
  }

  // Note-local images and attachments live in the bucket, not the text table,
  // but still need Git-style indicators.
  const trackedBinaries = state.binaries ?? {};
  const localBinaries = await collectLocalBinaryMap(vaultRoot);
  const sortedBinaries = [...localBinaries.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [path, meta] of sortedBinaries) {
    const tracked = trackedBinaries[path];
    if (tracked === undefined) {
      added += 1;
      changes.push({ path, kind: 'added' });
    } else if (meta.hash !== tracked.localHash) {
      modified += 1;
      changes.push({ path, kind: 'modified' });
    }
  }
  const deletedBinaries = Object.keys(trackedBinaries)
    .filter((path) => !localBinaries.has(path))
    .sort((a, b) => a.localeCompare(b));
  for (const path of deletedBinaries) {
    deleted += 1;
    changes.push({ path, kind: 'deleted' });
  }

  changes.sort((a, b) => a.path.localeCompare(b.path));
  return {
    modified,
    added,
    deleted,
    total: modified + added + deleted,
    changes,
  };
}

/**
 * Manual ahead/behind comparison against Supabase. The caller decides when to
 * run this; nothing here is polled in the background. Text diffs include a short
 * preview on both sides so the UI can show them side by side before Push/Pull.
 */
export async function inspectByobRemoteDiff(
  vaultRoot: string,
  options?: { fetchImpl?: typeof fetch; provider?: SupabaseStorageProvider },
): Promise<ByobRemoteCheck> {
  let provider = options?.provider;
  if (!provider) {
    const config = await readByobConfig(vaultRoot);
    if (!config || !config.enabled) {
      throw new StorageError('INVALID_INPUT', 'BYOB Supabase sync is not configured or is disabled.');
    }
    provider = new SupabaseStorageProvider({
      supabaseUrl: config.supabaseUrl,
      anonKey: config.anonKey,
      workspaceId: config.workspaceId,
      fetchImpl: options?.fetchImpl,
    });
  }
  const state = await readByobSyncState(vaultRoot);
  const local = await LocalFsProvider.open(vaultRoot);
  const [localText, localBinaries, remoteList] = await Promise.all([
    collectLocalTextMap(local),
    collectLocalBinaryMap(vaultRoot),
    provider.listFiles(),
  ]);
  const remoteText = new Map<string, FileMeta>();
  for (const file of remoteList) {
    if (isSyncableTextPath(file.path)) remoteText.set(file.path, file);
  }
  const manifestMeta = remoteList.find((item) => item.path === ATTACHMENTS_MANIFEST_PATH);
  const remoteManifest = manifestMeta
    ? parseAttachmentsManifest(await provider.readFile(ATTACHMENTS_MANIFEST_PATH))
    : {};

  const ahead: ByobRemoteDiffEntry[] = [];
  const behind: ByobRemoteDiffEntry[] = [];
  const conflicts: ByobRemoteDiffEntry[] = [];
  let unchanged = 0;
  let previewBudget = REMOTE_PREVIEW_LIMIT;

  const textPaths = new Set([
    ...localText.keys(),
    ...remoteText.keys(),
    ...Object.keys(state.files).filter(isSyncableTextPath),
  ]);
  for (const path of [...textPaths].sort((a, b) => a.localeCompare(b))) {
    const localHash = localText.get(path)?.contentHash ?? null;
    const remoteHash = remoteText.get(path)?.contentHash ?? null;
    const baseHash = state.files[path]?.localHash ?? null;
    const result = classifyRemoteDiff(localHash, remoteHash, baseHash);
    if (result === 'unchanged') {
      unchanged += 1;
      continue;
    }
    let localPreview: string | null = null;
    let remotePreview: string | null = null;
    if (previewBudget > 0) {
      previewBudget -= 1;
      if (localHash !== null) {
        localPreview = await readFile(join(vaultRoot, path), 'utf8').then(truncatePreview).catch(() => null);
      }
      if (remoteHash !== null) {
        remotePreview = await provider.readFile(path).then(truncatePreview).catch(() => null);
      }
    }
    const entry: ByobRemoteDiffEntry = { path, state: result, localHash, remoteHash, baseHash, localPreview, remotePreview };
    if (result === 'ahead') ahead.push(entry);
    else if (result === 'behind') behind.push(entry);
    else conflicts.push(entry);
  }

  const binaryPaths = new Set([
    ...localBinaries.keys(),
    ...Object.keys(remoteManifest),
    ...Object.keys(state.binaries ?? {}),
  ]);
  for (const path of [...binaryPaths].sort((a, b) => a.localeCompare(b))) {
    const localHash = localBinaries.get(path)?.hash ?? null;
    const remoteHash = remoteManifest[path] ?? null;
    const baseHash = state.binaries?.[path]?.localHash ?? null;
    const result = classifyRemoteDiff(localHash, remoteHash, baseHash);
    if (result === 'unchanged') {
      unchanged += 1;
      continue;
    }
    const entry: ByobRemoteDiffEntry = { path, state: result, localHash, remoteHash, baseHash, localPreview: null, remotePreview: null };
    if (result === 'ahead') ahead.push(entry);
    else if (result === 'behind') behind.push(entry);
    else conflicts.push(entry);
  }

  return {
    checkedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    lastSyncAt: state.lastSyncAt,
    ahead,
    behind,
    conflicts,
    unchanged,
  };
}

function classifyRemoteDiff(
  localHash: string | null,
  remoteHash: string | null,
  baseHash: string | null,
): ByobRemoteDiffState | 'unchanged' {
  if (localHash === remoteHash) return 'unchanged';
  if (baseHash === null) {
    if (localHash !== null && remoteHash === null) return 'ahead';
    if (localHash === null && remoteHash !== null) return 'behind';
    return 'conflict';
  }
  const localChanged = localHash !== baseHash;
  const remoteChanged = remoteHash !== baseHash;
  if (localChanged && !remoteChanged) return 'ahead';
  if (!localChanged && remoteChanged) return 'behind';
  return 'conflict';
}

function truncatePreview(value: string): string {
  return value.length > REMOTE_PREVIEW_CHARS ? `${value.slice(0, REMOTE_PREVIEW_CHARS)}…` : value;
}

async function resolveProvider(
  vaultRoot: string,
  options?: { fetchImpl?: typeof fetch; provider?: SupabaseStorageProvider },
): Promise<SupabaseStorageProvider> {
  if (options?.provider) return options.provider;
  const config = await readByobConfig(vaultRoot);
  if (!config || !config.enabled) {
    throw new StorageError('INVALID_INPUT', 'BYOB Supabase sync is not configured or is disabled.');
  }
  return new SupabaseStorageProvider({
    supabaseUrl: config.supabaseUrl,
    anonKey: config.anonKey,
    workspaceId: config.workspaceId,
    fetchImpl: options?.fetchImpl,
  });
}

function assertValidRemoteItemPath(path: string): string {
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    path.length > 512 ||
    path.startsWith('/') ||
    path.endsWith('/') ||
    path.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(path) ||
    path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new StorageError('UNSAFE_PATH', `Path "${String(path)}" is not a valid vault-relative path.`);
  }
  return path;
}

/**
 * Lists all synced files and binary attachments currently stored in Supabase
 * for the active workspace, annotated with whether each exists locally.
 */
export async function listByobRemoteItems(
  vaultRoot: string,
  options?: { fetchImpl?: typeof fetch; provider?: SupabaseStorageProvider },
): Promise<ByobRemoteInventory> {
  const provider = await resolveProvider(vaultRoot, options);
  const local = await LocalFsProvider.open(vaultRoot);
  const [localText, localBinaries, remoteList] = await Promise.all([
    collectLocalTextMap(local),
    collectLocalBinaryMap(vaultRoot),
    provider.listFiles(),
  ]);

  const items: ByobRemoteItem[] = [];
  let fileCount = 0;
  let binaryCount = 0;

  for (const file of remoteList) {
    if (!isSyncableTextPath(file.path)) continue;
    fileCount += 1;
    items.push({
      path: file.path,
      kind: 'file',
      contentHash: file.contentHash,
      size: file.size,
      updatedAt: file.updatedAt,
      existsLocally: localText.has(file.path),
    });
  }

  const manifestMeta = remoteList.find((item) => item.path === ATTACHMENTS_MANIFEST_PATH);
  const remoteManifest = manifestMeta
    ? parseAttachmentsManifest(await provider.readFile(ATTACHMENTS_MANIFEST_PATH))
    : {};
  for (const [path, contentHash] of Object.entries(remoteManifest)) {
    binaryCount += 1;
    items.push({
      path,
      kind: 'binary',
      contentHash,
      size: null,
      updatedAt: manifestMeta?.updatedAt ?? null,
      existsLocally: localBinaries.has(path),
    });
  }

  items.sort((a, b) => a.path.localeCompare(b.path));
  return {
    workspaceId: provider.workspaceId,
    fetchedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    items,
    fileCount,
    binaryCount,
  };
}

/**
 * Deletes a single synced file or binary attachment from Supabase (updating
 * remote structured tables / attachments manifest and local sync state), and
 * optionally deletes the matching local vault file as well.
 */
export async function deleteByobRemoteItem(
  vaultRoot: string,
  input: ByobDeleteRemoteItemInput,
  options?: { fetchImpl?: typeof fetch; provider?: SupabaseStorageProvider },
): Promise<ByobDeleteRemoteItemResult> {
  const path = assertValidRemoteItemPath(input.path);
  const provider = await resolveProvider(vaultRoot, options);
  const state = await readByobSyncState(vaultRoot);
  let deletedLocal = false;

  if (input.kind === 'file') {
    if (!isSyncableTextPath(path)) {
      throw new StorageError('UNSAFE_PATH', `"${path}" is not a syncable text path.`);
    }
    await provider.deleteFile(path);
    if (path.startsWith('notes/') && /\.(md|markdown)$/i.test(path)) {
      await provider.deleteStructuredNoteByPath(path);
    }
    delete state.files[path];
    await writeByobSyncState(vaultRoot, state);

    if (input.alsoDeleteLocal) {
      const local = await LocalFsProvider.open(vaultRoot);
      try {
        await local.deleteFile(path);
        deletedLocal = true;
      } catch (error) {
        if (!(error instanceof StorageError && error.code === 'NOT_FOUND')) throw error;
      }
    }
  } else {
    if (!isSyncableBinaryPath(path)) {
      throw new StorageError('UNSAFE_PATH', `"${path}" is not a syncable binary path.`);
    }
    await provider.deleteAttachment(path);
    const remoteList = await provider.listFiles();
    const manifestMeta = remoteList.find((item) => item.path === ATTACHMENTS_MANIFEST_PATH);
    if (manifestMeta) {
      const manifest = parseAttachmentsManifest(await provider.readFile(ATTACHMENTS_MANIFEST_PATH));
      if (path in manifest) {
        delete manifest[path];
        if (Object.keys(manifest).length === 0) {
          await provider.deleteFile(ATTACHMENTS_MANIFEST_PATH);
        } else {
          await provider.writeFile(ATTACHMENTS_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
        }
      }
    }
    if (state.binaries) delete state.binaries[path];
    await writeByobSyncState(vaultRoot, state);

    if (input.alsoDeleteLocal) {
      const absolute = await validateBinaryTarget(vaultRoot, path);
      try {
        await unlink(absolute);
        deletedLocal = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }

  return {
    path,
    kind: input.kind,
    deletedRemote: true,
    deletedLocal,
  };
}

/**
 * Permanently wipes all synced data for the configured workspace in Supabase
 * (files, structured tables, and storage bucket objects), resets local sync
 * tracking state, and optionally disconnects the local BYOB config.
 */
export async function purgeByobRemoteWorkspace(
  vaultRoot: string,
  input?: { disconnect?: boolean },
  options?: { fetchImpl?: typeof fetch; provider?: SupabaseStorageProvider },
): Promise<ByobPurgeWorkspaceResult> {
  const provider = await resolveProvider(vaultRoot, options);
  const state = await readByobSyncState(vaultRoot);

  const knownAttachments = new Set<string>(Object.keys(state.binaries ?? {}));
  try {
    const manifestRaw = await provider.readFile(ATTACHMENTS_MANIFEST_PATH);
    for (const path of Object.keys(parseAttachmentsManifest(manifestRaw))) {
      knownAttachments.add(path);
    }
  } catch {
    // Manifest may not exist yet; provider.purgeWorkspace also lists the bucket directly.
  }

  const purgeResult = await provider.purgeWorkspace([...knownAttachments]);
  const disconnected = Boolean(input?.disconnect);
  if (disconnected) {
    await deleteByobConfig(vaultRoot);
  } else {
    await writeByobSyncState(vaultRoot, { lastSyncAt: null, files: {}, binaries: {} });
  }

  return {
    ...purgeResult,
    disconnected,
  };
}

/**
 * Pushes or pulls a single file or binary attachment between the local vault
 * and Supabase, updating only that path in `.nodus/byob-sync-state.json`.
 */
export async function syncByobItem(
  vaultRoot: string,
  input: ByobSyncItemInput,
  options?: { fetchImpl?: typeof fetch; provider?: SupabaseStorageProvider },
): Promise<ByobSyncItemResult> {
  const path = assertValidRemoteItemPath(input.path);
  const kind = input.kind ?? 'file';
  const mode = input.mode;
  const provider = await resolveProvider(vaultRoot, options);
  const state = await readByobSyncState(vaultRoot);
  const syncedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  let contentHash: string;

  if (kind === 'file') {
    if (!isSyncableTextPath(path)) {
      throw new StorageError('UNSAFE_PATH', `"${path}" is not a syncable text path.`);
    }
    const local = await LocalFsProvider.open(vaultRoot);
    if (mode === 'push') {
      const content = await local.readFile(path);
      const meta = await provider.writeFile(path, content);
      contentHash = meta.contentHash;
      if (typeof provider.syncStructuredSnapshot === 'function') {
        const structured = await buildStructuredSnapshot(vaultRoot, syncedAt);
        await provider.syncStructuredSnapshot(structured);
      }
    } else {
      const content = await provider.readFile(path);
      const meta = await withVaultRootLock(vaultRoot, () => local.writeFile(path, content));
      contentHash = meta.contentHash;
    }
    state.files[path] = { localHash: contentHash, remoteHash: contentHash };
    state.lastSyncAt = syncedAt;
    await withVaultRootLock(vaultRoot, () => writeByobSyncState(vaultRoot, state));
  } else {
    if (!isSyncableBinaryPath(path)) {
      throw new StorageError('UNSAFE_PATH', `"${path}" is not a syncable binary path.`);
    }
    const absolute = await validateBinaryTarget(vaultRoot, path);
    if (mode === 'push') {
      const bytes = await readFile(absolute);
      contentHash = createHash('sha256').update(bytes).digest('hex');
      await provider.uploadAttachment(path, bytes);
      const remoteList = await provider.listFiles();
      const manifestMeta = remoteList.find((item) => item.path === ATTACHMENTS_MANIFEST_PATH);
      const manifest = manifestMeta
        ? parseAttachmentsManifest(await provider.readFile(ATTACHMENTS_MANIFEST_PATH))
        : {};
      manifest[path] = contentHash;
      await provider.writeFile(ATTACHMENTS_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, manifestMeta?.contentHash);
    } else {
      const bytes = await provider.downloadAttachment(path);
      contentHash = createHash('sha256').update(bytes).digest('hex');
      await withVaultRootLock(vaultRoot, async () => {
        await mkdir(join(absolute, '..'), { recursive: true });
        await writeFileAtomic(absolute, bytes);
      });
    }
    state.binaries = {
      ...(state.binaries ?? {}),
      [path]: { localHash: contentHash, remoteHash: contentHash },
    };
    state.lastSyncAt = syncedAt;
    await withVaultRootLock(vaultRoot, () => writeByobSyncState(vaultRoot, state));
  }

  return {
    path,
    kind,
    mode,
    syncedAt,
    contentHash,
  };
}
