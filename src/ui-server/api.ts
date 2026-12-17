import { compatibleRelationTarget, projectIncomingRelations, projectRelations } from '../database/relations.js';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, delimiter, dirname, isAbsolute, resolve, sep } from 'node:path';
import {
  DATABASE_FORMAT,
  DATABASE_FORMAT_VERSION,
  parseDatabase,
  type DatabaseDefinition,
} from '../database/schema.js';
import { DATABASE_VIEW_FORMAT, DATABASE_VIEW_VERSION, diagnoseDatabaseView, parseDatabaseView, validateViewReferences } from '../database/database-view.js';
import { nextAutoIdValue } from '../database/auto-id.js';
import { inferFormulaPropertyTypes } from '../database/formula-engine.js';
import { matchesAutomation, parseAutomation, sortAutomations, validateAutomationReferences, type AutomationExecution, type DatabaseAutomation, type DatabaseAutomationEvent } from '../database/automations.js';
import { createNote, type Note } from '../domain/note.js';
import mammoth from 'mammoth';
import { isUuidV4 } from '../domain/ids.js';
import { normalizeTagList, type TagOperation } from '../domain/tags.js';
import { projectPropertyValues, type NotePropertyDefinition, type PropertyCatalog, type PropertyCatalogMutation, type PropertyOption } from '../properties/catalog.js';
import { parseNote } from '../format/note-format.js';
import { FileSystemVault, sha256Hex } from '../storage/fs/vault.js';
import { listHtmlDocuments, readHtmlDocument } from './html-documents.js';
import type { VaultStorageProvider } from '../storage/provider.js';
import { isStorageError } from '../storage/errors.js';
import { isInsideRoot } from '../storage/fs/safe-path.js';
import {
  SUPABASE_BYOB_SETUP_SQL,
  SupabaseStorageProvider,
  appendToDailyNoteWithVault,
  compileWeeklyDigestWithVault,
  createBackup,
  deleteByobConfig,
  deleteByobRemoteItem,
  ensureDailyNote,
  exportVault as exportPortableVault,
  inspectByobLocalChanges,
  inspectByobRemoteDiff,
  listByobRemoteItems,
  previewRestore,
  purgeByobRemoteWorkspace,
  readByobConfig,
  readByobSyncState,
  restoreBackup,
  saveByobConfig,
  seedStarterWorkspace,
  syncByobItem,
  syncByobVault,
  toPublicByobConfig,
  validateBackup,
  type BackupManifest,
  type BackupReport,
  type ByobConflictResolution,
  type ByobSyncMode,
  type ExportReport,
  type ImportReport,
  type RestorePreview,
} from '../storage/index.js';
import { backlinksByTarget, outgoingLinksForNote } from '../links/backlinks.js';
import { buildLinkIndex, type LinkIndex } from '../links/link-index.js';
import { graphFromLinkIndex } from '../links/graph.js';
import { analyzeGraph } from '../links/graph-analytics.js';
import { relatedNotes } from '../links/related-notes.js';
import { analyzeOrganization, previewOrganizationMove } from '../organization/analysis.js';
import { buildTaskProjection, extractTasksFromNote, setTaskChecked, setTaskScheduledDate, type TaskProjection } from '../tasks/extract.js';
import { isDateOnly, resolveDateRange } from '../temporal/date.js';
import { shortestGraphPath, type GraphTraversalMode } from '../links/graph-paths.js';
import { graphClusterInsights } from '../links/graph-cluster-insights.js';
import { candidateSuggestions, countIncomingTitleLinks, createLinkSuggester, normalizeLinkText } from '../links/link-repair.js';
import { chooseLinkTarget, rewriteWikiLink, sanitizeLinkDisplay } from '../links/link-edit.js';
import { createSnapshotCache } from '../indexing/snapshot-cache.js';
import { buildSearchIndex, normalizeSearch, searchIndex } from '../search/search-index.js';
import { SqliteReadCache } from '../search/sqlite-cache.js';
import { validateFilterLogic, validateNoteFilters, type NoteFilter } from '../search/note-filters.js';
import { parseSearchQuery, SearchSyntaxError } from '../search/query.js';
type BacklinkIndex = { markDirty(): void };
import type {
  UiApiErrorBody,
  UiDatabase,
  UiDatabaseAutomationsResponse,
  UiDatabaseRowsResponse,
  UiDatabaseView,
  UiDatabaseViewOrder,
  UiDatabaseViewsResponse,
  UiRelationCandidatesResponse,
  UiDeleteNoteInput,
  UiHealthIssue,
  UiMoveNoteInput,
  UiNote,
  UiCreateNoteResponse,
  UiNoteSummary,
  UiNotePropertiesResponse,
  UiGeneralNotePropertiesResponse,
  UiSaveNoteInput,
  UiVaultPickResult,
  UiVaultStatus,
  UiVaultBootstrap,
  UiVaultSetupState,
  UiByobSyncStatusResponse,
  UiBacklinksResponse,
  UiRelationBacklinksResponse,
  UiTasksResponse,
  UiToggleTaskInput,
  UiToggleTaskResponse,
  UiVaultChangeEvent,
  UiVaultChangeScope,
} from './dto.js';
import { pickFolder } from './folder-picker.js';
import { applicationPreferencesPath, gettingStartedCompleted, readLastVaultPreference, setGettingStartedCompleted, writeLastVaultPreference } from './app-preferences.js';
import { applyPageIcon, normalizePageIcon, readPageIcon } from './page-icon.js';
import { parseTemplate, resolveNoteTemplate, type NodusTemplate } from '../database/templates.js';
import { serializeDatabaseView } from '../database/database-view.js';
import { databaseViewPath } from '../storage/fs/layout.js';
import { projectNoteProperties } from '../database/note-properties.js';
import { applyImport, createImportPreviewSnapshot, planImport } from '../storage/portable/import.js';
import { ImportPreviewSessionStore, parseImportResourceDecisions, validateImportResourceDecisions } from '../storage/portable/preview-session.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_BODY_CHARS = 1_000_000;
const MAX_TITLE_CHARS = 200;
const MAX_LINK_TARGET_CHARS = 2_000;
const NOW = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export interface LocalApiOptions {
  /** Initial vault before the user selects another folder. */
  vaultPath: string;
  /** Explicit NODUS_VAULT override; retains its create-if-missing startup behavior. */
  configuredVaultPath?: string;
  /** Legacy project-local default, activated only after explicit user choice. */
  defaultVaultPath?: string;
  /** Restore persisted selection and show onboarding when no vault is configured. */
  interactiveStartup?: boolean;
  /** Seed starter workspace content into empty interactive vaults (default: same as interactiveStartup). */
  autoSeedStarter?: boolean;
  /** Injectable per-user preference file path. */
  preferencesPath?: string;
  /** Enable lifecycle-owned watcher/reconciliation snapshots for hosted UI servers. */
  watchSnapshots?: boolean;
  /** Injectable clock for tests. */
  now?: () => string;
  /** Injectable native folder picker for tests. */
  folderPicker?: () => Promise<string | null>;
  /** Optional storage provider backing file reads/writes (defaults to LocalFsProvider). */
  storageProvider?: VaultStorageProvider;
  /** Injectable fetch implementation for BYOB Supabase sync tests. */
  byobFetch?: typeof fetch;
}

export type NextFunction = (error?: unknown) => void;
export type LocalApiMiddleware = ((req: IncomingMessage, res: ServerResponse, next: NextFunction) => void) & { dispose(): Promise<void> };

class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Creates a localhost API middleware. It has no relay routes or relay admin
 * token. Vault switching accepts only absolute, existing directories inside
 * the `NODUS_VAULT_ROOTS` allow-list.
 */
export function createLocalApiMiddleware(
  options: LocalApiOptions,
): LocalApiMiddleware {
  let activeVaultPath: string | null = options.interactiveStartup ? null : resolve(options.vaultPath);
  const clock = options.now ?? NOW;
  const importPreviewSessions = new ImportPreviewSessionStore({ now: () => Date.parse(clock()) });
  const chooseFolder = options.folderPicker ?? pickFolder;
  const preferencesFile = options.preferencesPath ?? applicationPreferencesPath();
  const defaultVaultPath = resolve(options.defaultVaultPath ?? options.vaultPath);
  let vaultPromise: Promise<FileSystemVault> | undefined;
  let activeVault: FileSystemVault | undefined;
  const ownedVaults = new Set<FileSystemVault>();
  let setupState: UiVaultSetupState | null = null;
  let startupPromise: Promise<void> | undefined;
  let disposed = false;
  let disposalPromise: Promise<void> | undefined;
  const sseClients = new Set<ServerResponse>();
  let pendingEventVaultPath: string | null = null;
  const pendingEventScopes = new Set<UiVaultChangeScope>();
  let eventFlushTimer: ReturnType<typeof setTimeout> | undefined;
  let keepaliveTimer: ReturnType<typeof setInterval> | undefined;

  const stopKeepaliveIfIdle = (): void => {
    if (sseClients.size === 0 && keepaliveTimer !== undefined) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = undefined;
    }
  };

  const writeSseFrame = (res: ServerResponse, chunk: string): void => {
    if (res.writableEnded || res.destroyed) {
      sseClients.delete(res);
      stopKeepaliveIfIdle();
      return;
    }
    try {
      res.write(chunk);
    } catch {
      sseClients.delete(res);
      stopKeepaliveIfIdle();
    }
  };

  const broadcastSseEvent = (eventName: string, payload: unknown): void => {
    if (disposed || sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of [...sseClients]) {
      writeSseFrame(client, frame);
    }
  };

  const scheduleVaultChangeBroadcast = (vaultPath: string | null, scope: UiVaultChangeScope): void => {
    if (disposed || sseClients.size === 0) return;
    if (pendingEventVaultPath !== vaultPath) {
      pendingEventScopes.clear();
      pendingEventVaultPath = vaultPath;
    }
    pendingEventScopes.add(scope);
    if (eventFlushTimer !== undefined) return;
    eventFlushTimer = setTimeout(() => {
      eventFlushTimer = undefined;
      if (disposed || sseClients.size === 0 || pendingEventScopes.size === 0) {
        pendingEventScopes.clear();
        return;
      }
      const scopes = pendingEventScopes.has('all')
        ? (['all'] satisfies UiVaultChangeScope[])
        : [...pendingEventScopes];
      const payload: UiVaultChangeEvent = {
        vaultPath: pendingEventVaultPath,
        scopes,
        timestamp: clock(),
      };
      pendingEventScopes.clear();
      broadcastSseEvent('vault-changed', payload);
    }, 150);
    eventFlushTimer.unref();
  };

  const ensureKeepalive = (): void => {
    if (keepaliveTimer !== undefined || sseClients.size === 0) return;
    keepaliveTimer = setInterval(() => {
      for (const client of [...sseClients]) {
        writeSseFrame(client, ': keepalive\n\n');
      }
    }, 25_000);
    keepaliveTimer.unref();
  };
  type KnowledgeSnapshot = { notes: Note[]; hashes: Map<string, string>; catalog: PropertyCatalog; catalogIssue?: string };
  const loadKnowledgeSnapshot = async (vault: FileSystemVault): Promise<KnowledgeSnapshot> => {
    const stored = await vault.snapshotNotesWithHashes();
    const notes = stored.map(({ note }) => note);
    const hashes = new Map(stored.map(({ note, hash }) => [note.id, hash] as const));
    try {
      const { catalog } = await vault.readPropertyCatalogWithHash();
      return { notes, hashes, catalog };
    } catch (error) {
      return { notes, hashes, catalog: { properties: [] }, catalogIssue: error instanceof Error ? error.message : 'Property catalog could not be read.' };
    }
  };
  type KnowledgeIndex = ReturnType<typeof buildKnowledgeIndex>;
  const buildKnowledgeIndex = (snapshot: KnowledgeSnapshot, previousSearch?: ReturnType<typeof buildSearchIndex>) => {
    const links = buildLinkIndex(snapshot.notes);
    const graph = graphFromLinkIndex(links);
    return {
      notes: snapshot.notes,
      hashes: snapshot.hashes,
      catalog: snapshot.catalog,
      links,
      graph,
      analytics: analyzeGraph(graph),
      recentNotes: [...snapshot.notes]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)
          || left.title.localeCompare(right.title) || left.id.localeCompare(right.id))
        .slice(0, 6)
        .map((note) => ({ id: note.id, title: note.title, path: note.path, updatedAt: note.updatedAt, aliases: [...note.aliases], icon: null })),
      search: buildSearchIndex(snapshot.notes, snapshot.catalog, snapshot.catalogIssue, previousSearch),
    };
  };
  const sqliteCaches = new Map<FileSystemVault, SqliteReadCache>();
  const getSqliteCache = (vault: FileSystemVault): SqliteReadCache | undefined => {
    let cache = sqliteCaches.get(vault);
    if (!cache) {
      try {
        cache = SqliteReadCache.open(vault.root);
        sqliteCaches.set(vault, cache);
      } catch {
        return undefined;
      }
    }
    return cache;
  };
  const closeSqliteCaches = (): void => {
    for (const cache of sqliteCaches.values()) cache.close();
    sqliteCaches.clear();
  };

  const indexes = new Map<FileSystemVault, ReturnType<typeof createSnapshotCache<KnowledgeSnapshot, KnowledgeIndex>>>();
  const indexFor = (vault: FileSystemVault) => {
    let index = indexes.get(vault);
    if (!index) {
      let previousSearch: ReturnType<typeof buildSearchIndex> | undefined;
      index = createSnapshotCache(() => loadKnowledgeSnapshot(vault), (snapshot) => {
        const built: KnowledgeIndex = buildKnowledgeIndex(snapshot, previousSearch);
        previousSearch = built.search;
        try {
          getSqliteCache(vault)?.syncNotes(snapshot.notes, snapshot.hashes, built.links);
        } catch {
          // SQLite index is a derived cache; ignore cache errors so authoritative Markdown reads stay unaffected.
        }
        return built;
      });
      indexes.set(vault, index);
    }
    return index;
  };
  const taskProjections = new WeakMap<KnowledgeIndex, TaskProjection>();
  const previousTaskProjections = new WeakMap<FileSystemVault, TaskProjection>();
  const tasksFor = (vault: FileSystemVault, index: KnowledgeIndex): TaskProjection => {
    const cached = taskProjections.get(index);
    if (cached) return cached;
    const projection = buildTaskProjection(index.notes, index.hashes, {}, previousTaskProjections.get(vault));
    previousTaskProjections.set(vault, projection);
    taskProjections.set(index, projection);
    return projection;
  };
  type RelationSnapshot = { notes: Note[]; schemas: Map<string, DatabaseDefinition> };
  const loadRelationSnapshot = async (vault: FileSystemVault): Promise<RelationSnapshot> => {
    const snapshot = options.watchSnapshots ? await vault.databaseRowsSnapshotForQuery() : await vault.databaseRowsSnapshot();
    return { notes: snapshot.notes.map(({ note }) => note), schemas: new Map(snapshot.databases.map(({ database }) => [database.id, database])) };
  };
  const buildRelationIndex = (snapshot: RelationSnapshot) => ({
    notes: snapshot.notes,
    backlinks: projectIncomingRelations(snapshot.notes, snapshot.schemas),
  });
  const relationIndexes = new Map<FileSystemVault, ReturnType<typeof createSnapshotCache<RelationSnapshot, ReturnType<typeof buildRelationIndex>>>>();
  const relationIndexFor = (vault: FileSystemVault) => {
    let index = relationIndexes.get(vault);
    if (!index) { index = createSnapshotCache(() => loadRelationSnapshot(vault), buildRelationIndex); relationIndexes.set(vault, index); }
    return index;
  };
  const markProjectionCachesDirty = () => {
    for (const index of indexes.values()) index.markDirty();
    for (const index of relationIndexes.values()) index.markDirty();
  };
  const ensureVaultWatcher = (vault: FileSystemVault): void => {
    if (!options.watchSnapshots || disposed) return;
    vault.startDatabaseSnapshotLifecycle({
      onInvalidate: markProjectionCachesDirty,
      onFileChange: (filename, event) => {
        if (activeVault !== vault) return;
        const scope = classifyVaultFileChange(filename, event);
        if (scope !== null) scheduleVaultChangeBroadcast(vault.root, scope);
      },
    });
  };
  const backlinkIndex = { markDirty() {
    if (options.watchSnapshots) {
      for (const vault of ownedVaults) vault.invalidateDatabaseRowsSnapshot();
    } else {
      markProjectionCachesDirty();
    }
  } };
  const autoSeededRoots = new Set<string>();
  const autoSeedInFlight = new Map<string, Promise<void>>();
  const invalidateVaultCaches = (vault: FileSystemVault): void => {
    vault.invalidateDatabaseRowsSnapshot();
    indexes.get(vault)?.markDirty();
    relationIndexes.get(vault)?.markDirty();
    backlinkIndex.markDirty();
  };
  const maybeAutoSeedInteractive = async (vault: FileSystemVault): Promise<void> => {
    const shouldAutoSeed = options.autoSeedStarter ?? (options.interactiveStartup === true);
    if (!shouldAutoSeed) return;
    if (autoSeededRoots.has(vault.root)) return;
    let pending = autoSeedInFlight.get(vault.root);
    if (!pending) {
      pending = (async () => {
        const result = await seedStarterWorkspace(vault.root);
        if (result.seeded) {
          invalidateVaultCaches(vault);
        }
        autoSeededRoots.add(vault.root);
      })().finally(() => {
        autoSeedInFlight.delete(vault.root);
      });
      autoSeedInFlight.set(vault.root, pending);
    }
    await pending;
  };

  const ensureStartup = (): Promise<void> => {
    if (startupPromise !== undefined) return startupPromise;
    if (!options.interactiveStartup) {
      startupPromise = Promise.resolve();
      return startupPromise;
    }
    startupPromise = (async () => {
      if (options.configuredVaultPath !== undefined) {
        try {
          await activateVault(options.configuredVaultPath, { create: true, persist: false });
        } catch {
          setupState = {
            setupRequired: true,
            reason: 'environment-vault-unavailable',
            message: 'The vault configured by NODUS_VAULT could not be opened. Check its path and permissions. You can choose another vault now, but NODUS_VAULT will override that choice again until the environment setting is corrected or removed.',
          };
        }
        return;
      }

      let preference;
      try {
        preference = await readLastVaultPreference(preferencesFile);
      } catch {
        setupState = {
          setupRequired: true,
          reason: 'preferences-invalid',
          message: 'Nodus could not read its saved vault preference. Your vault files were not changed. Choose an existing vault or create the default vault to recover.',
        };
        return;
      }
      if (preference.kind === 'missing') {
        setupState = {
          setupRequired: true,
          reason: 'first-run',
          message: 'Choose where Nodus should keep your notes. A vault is a folder of Markdown notes and database files that stays on this device.',
        };
        return;
      }
      if (preference.kind === 'invalid') {
        setupState = {
          setupRequired: true,
          reason: 'preferences-invalid',
          message: 'The saved vault preference is malformed. Your vault files have not been changed. Choose an existing vault or create the default vault to recover.',
        };
        return;
      }
      try {
        await activateVault(preference.path, { create: false, persist: false });
      } catch {
        setupState = {
          setupRequired: true,
          reason: 'saved-vault-unavailable',
          savedVaultPath: preference.path,
          message: 'The previously selected vault is missing or inaccessible. Nodus has not created a replacement. Reconnect the folder or choose another vault.',
        };
      }
    })();
    return startupPromise;
  };

  const getVault = async (expectedVaultPath?: string): Promise<FileSystemVault> => {
    if (disposed) throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.');
    await ensureStartup();
    if (setupState !== null || activeVaultPath === null) {
      throw new ApiError(409, 'VAULT_SETUP_REQUIRED', setupState?.message ?? 'Choose a vault to continue.');
    }
    if (vaultPromise === undefined) {
      vaultPromise = FileSystemVault.open(activeVaultPath).then((vault) => {
        ownedVaults.add(vault);
        activeVault = vault;
        return vault;
      }).catch((error: unknown) => {
        vaultPromise = undefined;
        throw error;
      });
    }
    const selectedVault = vaultPromise;
    const vault = await selectedVault;
    if (expectedVaultPath !== undefined && (vault.root !== expectedVaultPath || vaultPromise !== selectedVault)) {
      throw new ApiError(409, 'STALE_VAULT', 'The active vault changed. Reopen Templates in the current vault.');
    }
    if (disposed) throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.');
    ensureVaultWatcher(vault);
    return vault;
  };

  const activateVault = async (selected: string, activation: { create: boolean; persist: boolean }): Promise<UiVaultStatus> => {
    if (disposed) throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.');
    const selectedPath = resolve(selected);
    let info;
    try {
      info = await stat(selectedPath);
    } catch {
      if (!activation.create) throw new ApiError(400, 'INVALID_VAULT', 'The selected folder does not exist. Choose an existing vault folder, or use the default-vault action to create one.');
      info = undefined;
    }
    if (info !== undefined && !info.isDirectory()) {
      throw new ApiError(400, 'INVALID_VAULT', 'The selected path is not a folder.');
    }

    const nextVault = await FileSystemVault.open(selectedPath, options.storageProvider);
    if (disposed) { nextVault.dispose(); throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.'); }
    let status: UiVaultStatus;
    try {
      status = await buildStatus(nextVault);
    } catch (error) {
      nextVault.dispose();
      throw error;
    }
    if (disposed) { nextVault.dispose(); throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.'); }
    if (activation.persist) {
      try {
        await writeLastVaultPreference(preferencesFile, nextVault.root);
      } catch {
        nextVault.dispose();
        throw new ApiError(500, 'PREFERENCE_WRITE_FAILED', 'Nodus could not save the selected folder on this device. The active vault was not changed. Check application configuration permissions and try again.');
      }
    }
    if (disposed) { nextVault.dispose(); throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.'); }
    const previous = await vaultPromise?.catch(() => undefined);
    if (previous && previous !== nextVault) {
      previous.dispose();
      ownedVaults.delete(previous);
      sqliteCaches.get(previous)?.close();
      sqliteCaches.delete(previous);
    }
    ownedVaults.add(nextVault);
    activeVault = nextVault;
    activeVaultPath = nextVault.root;
    vaultPromise = Promise.resolve(nextVault);
    setupState = null;
    indexes.clear();
    relationIndexes.clear();
    ensureVaultWatcher(nextVault);
    scheduleVaultChangeBroadcast(nextVault.root, 'all');
    return status;
  };

  const applyVaultSeedPreference = async (vault: FileSystemVault, seedDemo?: boolean): Promise<void> => {
    if (seedDemo === undefined) return;
    if (seedDemo) {
      const result = await seedStarterWorkspace(vault.root);
      if (result.seeded) {
        invalidateVaultCaches(vault);
      }
      autoSeededRoots.add(vault.root);
      return;
    }
    // Explicitly skip automatic starter seeding for this empty vault.
    autoSeededRoots.add(vault.root);
  };

  const switchVault = async (selected: string, seedDemo?: boolean): Promise<UiVaultStatus> => {
    const status = await activateVault(selected, { create: false, persist: options.interactiveStartup === true });
    if (seedDemo !== undefined) {
      await applyVaultSeedPreference(await getVault(), seedDemo);
      return buildStatus(await getVault());
    }
    return status;
  };

  const createDefaultVault = async (seedDemo?: boolean): Promise<UiVaultStatus> => {
    await ensureStartup();
    const status = await activateVault(defaultVaultPath, { create: true, persist: options.interactiveStartup === true });
    if (seedDemo !== undefined) {
      await applyVaultSeedPreference(await getVault(), seedDemo);
      return buildStatus(await getVault());
    }
    return status;
  };

  const chooseVault = async (seedDemo?: boolean): Promise<UiVaultPickResult> => {
    await ensureStartup();
    const selected = await chooseFolder();
    if (selected === null) return { canceled: true };
    return { canceled: false, status: await switchVault(selected, seedDemo) };
  };

  const openVault = async (selected: string, seedDemo?: boolean): Promise<UiVaultStatus> => {
    await ensureStartup();
    if (!isAbsolute(selected)) {
      throw new ApiError(400, 'INVALID_VAULT', 'Vault path must be absolute.');
    }
    await assertVaultAllowed(selected, activeVaultPath ?? defaultVaultPath);
    return switchVault(selected, seedDemo);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!/^\/api(?:\/|$)/.test(url.pathname)) {
      throw new ApiError(404, 'NOT_FOUND', 'Unknown API route');
    }

    checkOrigin(req);
    checkHost(req);

    const method = req.method ?? 'GET';
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (method === 'GET' && path === '/api/health') {
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && path === '/api/events') {
      await ensureStartup();
      if (setupState === null && activeVaultPath !== null) {
        await getVault().catch(() => undefined);
      }
      if (disposed) throw new ApiError(503, 'SERVER_SHUTTING_DOWN', 'The local API is shutting down.');
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      sseClients.add(res);
      ensureKeepalive();
      const cleanup = (): void => {
        sseClients.delete(res);
        stopKeepaliveIfIdle();
      };
      req.once('close', cleanup);
      res.once('close', cleanup);
      writeSseFrame(
        res,
        `event: ready\ndata: ${JSON.stringify({ vaultPath: activeVaultPath, scopes: [], timestamp: clock() } satisfies UiVaultChangeEvent)}\n\n`,
      );
      return;
    }

    if (method === 'GET' && path === '/api/assets/image') {
      const imagePath = url.searchParams.get('path');
      if (imagePath === null || imagePath.length > 260) throw new ApiError(400, 'INVALID_INPUT', 'Invalid image path.');
      const image = await (await getVault()).readImage(imagePath);
      res.writeHead(200, {
        'Content-Type': image.contentType,
        'Content-Length': image.bytes.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(image.bytes);
      return;
    }

    if (method === 'GET' && path === '/api/attachments') {
      return sendJson(res, 200, { attachments: await (await getVault()).listAttachments() });
    }

    if (method === 'GET' && path === '/api/html-documents') {
      return sendJson(res, 200, { documents: await listHtmlDocuments((await getVault()).root) });
    }

    if (method === 'GET' && path === '/api/html-documents/content') {
      const documentPath = url.searchParams.get('path');
      if (documentPath === null || documentPath.length > 512) throw new ApiError(400, 'INVALID_INPUT', 'Invalid HTML document path.');
      const document = await readHtmlDocument((await getVault()).root, documentPath);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(document.content),
        'Content-Disposition': `inline; filename="${document.name.replace(/["\\\r\n]/g, '_')}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:",
      });
      res.end(document.content);
      return;
    }

    if (method === 'GET' && path === '/api/attachments/open') {
      const attachmentPath = url.searchParams.get('path');
      if (attachmentPath === null || attachmentPath.length > 260) throw new ApiError(400, 'INVALID_INPUT', 'Invalid attachment path.');
      const { attachment, bytes } = await (await getVault()).readAttachment(attachmentPath);
      res.writeHead(200, {
        'Content-Type': attachment.contentType,
        'Content-Length': bytes.length,
        'Content-Disposition': `inline; filename="${attachment.name.replace(/["\\\r\n]/g, '_')}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(bytes);
      return;
    }

    if (method === 'GET' && path === '/api/attachments/docx-preview') {
      const attachmentPath = url.searchParams.get('path');
      if (attachmentPath === null || attachmentPath.length > 260) throw new ApiError(400, 'INVALID_INPUT', 'Invalid attachment path.');
      const { attachment, bytes } = await (await getVault()).readAttachment(attachmentPath);
      if (attachment.contentType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
        throw new ApiError(415, 'INVALID_INPUT', 'Only Word (.docx) attachments can be previewed as documents.');
      }
      try {
        const result = await mammoth.extractRawText({ buffer: bytes });
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(result.value),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        });
        res.end(result.value);
        return;
      } catch {
        throw new ApiError(422, 'INVALID_CONTENT', 'This Word document could not be previewed.');
      }
    }

    if (method === 'POST' && path === '/api/attachments') {
      const name = url.searchParams.get('name');
      if (name === null) throw new ApiError(400, 'INVALID_INPUT', 'Attachment filename is required.');
      const bytes = await readBinary(req, MAX_ATTACHMENT_BYTES);
      const attachment = await (await getVault()).createAttachment(name, bytes);
      return sendJson(res, 201, { attachment });
    }

    if (method === 'DELETE' && path === '/api/attachments') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['path', 'confirmReferenced'], 'request');
      if (body.confirmReferenced !== undefined && typeof body.confirmReferenced !== 'boolean') throw new ApiError(400, 'INVALID_INPUT', 'confirmReferenced must be a boolean.');
      await (await getVault()).deleteAttachment(requireString(body.path, 'path'), body.confirmReferenced === true);
      return sendJson(res, 200, { deleted: true });
    }

    if (method === 'GET' && path === '/api/status') {
      await ensureStartup();
      if (setupState !== null) return sendJson(res, 200, setupState satisfies UiVaultBootstrap);
      const vault = await getVault();
      await maybeAutoSeedInteractive(vault);
      return sendJson(res, 200, await buildStatus(vault) satisfies UiVaultBootstrap);
    }

    if (method === 'POST' && path === '/api/starter') {
      const body = req.headers['content-type'] !== undefined ? await readJson(req) : {};
      requireAllowedKeys(body, ['force', 'todayDate'], 'request');
      if (body.force !== undefined && typeof body.force !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', 'force must be a boolean.');
      }
      if (body.todayDate !== undefined && typeof body.todayDate !== 'string') {
        throw new ApiError(400, 'INVALID_INPUT', 'todayDate must be a YYYY-MM-DD string.');
      }
      const vault = await getVault();
      const result = await seedStarterWorkspace(vault.root, {
        ...(body.force === undefined ? {} : { force: body.force }),
        ...(body.todayDate === undefined ? {} : { todayDate: body.todayDate }),
      });
      invalidateVaultCaches(vault);
      autoSeededRoots.add(vault.root);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && path === '/api/daily/today') {
      const vault = await getVault();
      await maybeAutoSeedInteractive(vault);
      const daily = await ensureDailyNote(vault.root);
      if (daily.created) invalidateVaultCaches(vault);
      const { note, hash } = await vault.readNoteWithHash(daily.noteId);
      return sendJson(res, 200, { note: toUiNote(note, hash) });
    }

    if (method === 'POST' && path === '/api/daily/append') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['text', 'todayDate', 'timeLabel'], 'request');
      if (typeof body.text !== 'string' || body.text.trim() === '' || body.text.length > 5000) {
        throw new ApiError(400, 'INVALID_INPUT', 'text must be a non-empty string up to 5000 characters.');
      }
      if (body.todayDate !== undefined && (typeof body.todayDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.todayDate))) {
        throw new ApiError(400, 'INVALID_INPUT', 'todayDate must be a YYYY-MM-DD string.');
      }
      if (body.timeLabel !== undefined && (typeof body.timeLabel !== 'string' || body.timeLabel.length > 32)) {
        throw new ApiError(400, 'INVALID_INPUT', 'timeLabel must be a string up to 32 characters.');
      }
      const vault = await getVault();
      await maybeAutoSeedInteractive(vault);
      const appended = await appendToDailyNoteWithVault(vault, body.text, {
        ...(body.todayDate === undefined ? {} : { todayDate: body.todayDate }),
        ...(body.timeLabel === undefined ? {} : { timeLabel: body.timeLabel }),
        now: clock(),
      });
      invalidateVaultCaches(vault);
      const { note, hash } = await vault.readNoteWithHash(appended.noteId);
      return sendJson(res, 200, { note: toUiNote(note, hash) });
    }

    if (method === 'GET' && path === '/api/daily/digest') {
      const dateParam = url.searchParams.get('date') ?? undefined;
      const projectParam = url.searchParams.get('project') ?? undefined;
      if (dateParam !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        throw new ApiError(400, 'INVALID_INPUT', 'date must be a YYYY-MM-DD string.');
      }
      const vault = await getVault();
      await maybeAutoSeedInteractive(vault);
      try {
        const digest = await compileWeeklyDigestWithVault(vault, {
          ...(dateParam === undefined ? {} : { referenceDate: dateParam }),
          ...(projectParam === undefined ? {} : { project: projectParam }),
        });
        return sendJson(res, 200, digest);
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error instanceof Error ? error.message : 'Invalid digest request.');
      }
    }

    if (method === 'GET' && path === '/api/sync/byob') {
      const vault = await getVault();
      const [config, state] = await Promise.all([
        readByobConfig(vault.root).catch(() => null),
        readByobSyncState(vault.root),
      ]);
      const pendingChanges = config !== null || Object.keys(state.files).length > 0
        ? await inspectByobLocalChanges(vault.root, state).catch(() => undefined)
        : undefined;
      const payload: UiByobSyncStatusResponse = {
        configured: config !== null && config.enabled,
        config: toPublicByobConfig(config),
        lastSyncAt: state.lastSyncAt,
        trackedCount: Object.keys(state.files).length,
        setupSql: SUPABASE_BYOB_SETUP_SQL,
        ...(pendingChanges === undefined ? {} : { pendingChanges }),
      };
      return sendJson(res, 200, payload);
    }

    if (method === 'PUT' && path === '/api/sync/byob') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['supabaseUrl', 'anonKey', 'workspaceId', 'enabled'], 'request');
      if (body.supabaseUrl !== undefined && typeof body.supabaseUrl !== 'string') {
        throw new ApiError(400, 'INVALID_INPUT', 'supabaseUrl must be a string.');
      }
      if (body.anonKey !== undefined && typeof body.anonKey !== 'string') {
        throw new ApiError(400, 'INVALID_INPUT', 'anonKey must be a string.');
      }
      if (body.workspaceId !== undefined && typeof body.workspaceId !== 'string') {
        throw new ApiError(400, 'INVALID_INPUT', 'workspaceId must be a string.');
      }
      if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', 'enabled must be a boolean.');
      }
      const vault = await getVault();
      const saved = await saveByobConfig(vault.root, {
        ...(body.supabaseUrl === undefined ? {} : { supabaseUrl: body.supabaseUrl }),
        ...(body.anonKey === undefined ? {} : { anonKey: body.anonKey }),
        ...(body.workspaceId === undefined ? {} : { workspaceId: body.workspaceId }),
        ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
      });
      const state = await readByobSyncState(vault.root);
      const pendingChanges = await inspectByobLocalChanges(vault.root, state).catch(() => undefined);
      return sendJson(res, 200, {
        configured: saved.enabled,
        config: toPublicByobConfig(saved),
        lastSyncAt: state.lastSyncAt,
        trackedCount: Object.keys(state.files).length,
        setupSql: SUPABASE_BYOB_SETUP_SQL,
        ...(pendingChanges === undefined ? {} : { pendingChanges }),
      } satisfies UiByobSyncStatusResponse);
    }

    if (method === 'DELETE' && path === '/api/sync/byob') {
      const vault = await getVault();
      await deleteByobConfig(vault.root);
      return sendJson(res, 200, { cleared: true });
    }

    if (method === 'POST' && path === '/api/sync/byob/test') {
      const body = req.headers['content-type'] !== undefined ? await readJson(req) : {};
      requireAllowedKeys(body, ['supabaseUrl', 'anonKey', 'workspaceId'], 'request');
      const vault = await getVault();
      const stored = await readByobConfig(vault.root).catch(() => null);
      const suppliedUrl = typeof body.supabaseUrl === 'string' && body.supabaseUrl.trim() !== ''
        ? body.supabaseUrl
        : undefined;
      const suppliedKey = typeof body.anonKey === 'string' && body.anonKey.trim() !== ''
        ? body.anonKey
        : undefined;
      const supabaseUrl = suppliedUrl ?? stored?.supabaseUrl;
      const anonKey = suppliedKey ?? stored?.anonKey;
      const workspaceId = typeof body.workspaceId === 'string' && body.workspaceId.trim() !== ''
        ? body.workspaceId
        : (stored?.workspaceId ?? 'default');
      if (!supabaseUrl || !anonKey) {
        throw new ApiError(400, 'INVALID_INPUT', 'Provide supabaseUrl and anonKey (or save BYOB settings first).');
      }
      // Never send the stored anon key to a different URL origin than the one it
      // was bound to. The caller must supply the key explicitly for a new URL.
      const suppliedOrigin = suppliedUrl === undefined ? null : supabaseUrlOrigin(suppliedUrl);
      const storedOrigin = stored === null || stored.supabaseUrl === '' ? null : supabaseUrlOrigin(stored.supabaseUrl);
      if (suppliedUrl !== undefined && suppliedKey === undefined && suppliedOrigin !== null && storedOrigin !== null && suppliedOrigin !== storedOrigin) {
        throw new ApiError(400, 'INVALID_INPUT', 'Supabase URL changed; provide the anon key for the new project.');
      }
      const provider = new SupabaseStorageProvider({
        supabaseUrl,
        anonKey,
        workspaceId,
        fetchImpl: options.byobFetch,
      });
      const check = await provider.testConnection();
      return sendJson(res, 200, check);
    }

    if (method === 'POST' && path === '/api/sync/byob/sync') {
      const body = req.headers['content-type'] !== undefined ? await readJson(req) : {};
      requireAllowedKeys(body, ['mode', 'resolutions'], 'request');
      let mode: ByobSyncMode = 'two-way';
      if (body.mode !== undefined) {
        if (body.mode !== 'two-way' && body.mode !== 'push' && body.mode !== 'pull') {
          throw new ApiError(400, 'INVALID_INPUT', 'mode must be "two-way", "push", or "pull".');
        }
        mode = body.mode;
      }
      const resolutions: Record<string, ByobConflictResolution> = {};
      if (body.resolutions !== undefined) {
        if (body.resolutions === null || typeof body.resolutions !== 'object' || Array.isArray(body.resolutions)) {
          throw new ApiError(400, 'INVALID_INPUT', 'resolutions must be an object.');
        }
        for (const [k, v] of Object.entries(body.resolutions)) {
          if (v !== 'keep-local' && v !== 'keep-remote' && v !== 'skip') {
            throw new ApiError(400, 'INVALID_INPUT', `Invalid conflict resolution "${String(v)}" for "${k}".`);
          }
          resolutions[k] = v;
        }
      }
      const vault = await getVault();
      const result = await syncByobVault(vault.root, {
        mode,
        resolutions,
        fetchImpl: options.byobFetch,
      });
      if (result.pulled.length > 0 || result.deletedLocal.length > 0) {
        invalidateVaultCaches(vault);
      }
      return sendJson(res, 200, result);
    }

    if (method === 'GET' && path === '/api/sync/byob/check') {
      const vault = await getVault();
      try {
        const diff = await inspectByobRemoteDiff(vault.root, { fetchImpl: options.byobFetch });
        return sendJson(res, 200, diff);
      } catch (error) {
        if (isStorageError(error) && error.code === 'INVALID_INPUT') {
          throw new ApiError(409, 'SYNC_NOT_CONFIGURED', 'Enable Supabase Online mode before checking remote changes.');
        }
        throw new ApiError(502, 'SYNC_CHECK_FAILED', error instanceof Error ? error.message : 'Remote change check failed.');
      }
    }

    if (method === 'GET' && path === '/api/sync/byob/remote-items') {
      const vault = await getVault();
      try {
        const inventory = await listByobRemoteItems(vault.root, { fetchImpl: options.byobFetch });
        return sendJson(res, 200, inventory);
      } catch (error) {
        if (isStorageError(error) && error.code === 'INVALID_INPUT') {
          throw new ApiError(409, 'SYNC_NOT_CONFIGURED', 'Enable Supabase Online mode before browsing remote data.');
        }
        throw new ApiError(502, 'SYNC_REMOTE_LIST_FAILED', error instanceof Error ? error.message : 'Could not list remote Supabase data.');
      }
    }

    if (method === 'POST' && path === '/api/sync/byob/item') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['path', 'kind', 'mode'], 'request');
      if (typeof body.path !== 'string' || body.path.trim() === '') {
        throw new ApiError(400, 'INVALID_INPUT', 'path must be a non-empty string.');
      }
      const kind = body.kind === undefined ? 'file' : body.kind;
      if (kind !== 'file' && kind !== 'binary') {
        throw new ApiError(400, 'INVALID_INPUT', 'kind must be "file" or "binary".');
      }
      if (body.mode !== 'push' && body.mode !== 'pull') {
        throw new ApiError(400, 'INVALID_INPUT', 'mode must be "push" or "pull".');
      }
      const vault = await getVault();
      try {
        const result = await syncByobItem(
          vault.root,
          { path: body.path, kind, mode: body.mode },
          { fetchImpl: options.byobFetch },
        );
        if (result.mode === 'pull') {
          invalidateVaultCaches(vault);
        }
        return sendJson(res, 200, result);
      } catch (error) {
        if (isStorageError(error) && error.code === 'INVALID_INPUT') {
          throw new ApiError(409, 'SYNC_NOT_CONFIGURED', 'Enable Supabase Online mode before syncing an item.');
        }
        if (isStorageError(error) && error.code === 'UNSAFE_PATH') {
          throw error;
        }
        if (isStorageError(error) && error.code === 'NOT_FOUND') {
          throw new ApiError(404, 'NOT_FOUND', error.message);
        }
        throw new ApiError(502, 'SYNC_ITEM_FAILED', error instanceof Error ? error.message : 'Single-item sync failed.');
      }
    }

    if (method === 'DELETE' && path === '/api/sync/byob/remote-item') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['path', 'kind', 'alsoDeleteLocal'], 'request');
      if (typeof body.path !== 'string' || body.path.trim() === '') {
        throw new ApiError(400, 'INVALID_INPUT', 'path must be a non-empty string.');
      }
      if (body.kind !== 'file' && body.kind !== 'binary') {
        throw new ApiError(400, 'INVALID_INPUT', 'kind must be "file" or "binary".');
      }
      if (body.alsoDeleteLocal !== undefined && typeof body.alsoDeleteLocal !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', 'alsoDeleteLocal must be a boolean.');
      }
      const vault = await getVault();
      try {
        const result = await deleteByobRemoteItem(
          vault.root,
          { path: body.path, kind: body.kind, alsoDeleteLocal: body.alsoDeleteLocal },
          { fetchImpl: options.byobFetch },
        );
        if (result.deletedLocal) {
          invalidateVaultCaches(vault);
        }
        return sendJson(res, 200, result);
      } catch (error) {
        if (isStorageError(error) && error.code === 'INVALID_INPUT') {
          throw new ApiError(409, 'SYNC_NOT_CONFIGURED', 'Enable Supabase Online mode before deleting remote data.');
        }
        if (isStorageError(error) && error.code === 'UNSAFE_PATH') {
          throw error;
        }
        throw new ApiError(502, 'SYNC_REMOTE_DELETE_FAILED', error instanceof Error ? error.message : 'Could not delete remote Supabase item.');
      }
    }

    if (method === 'DELETE' && path === '/api/sync/byob/remote-workspace') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['confirmWorkspaceId', 'disconnect'], 'request');
      if (typeof body.confirmWorkspaceId !== 'string' || body.confirmWorkspaceId.trim() === '') {
        throw new ApiError(400, 'INVALID_INPUT', 'confirmWorkspaceId is required to purge remote Supabase data.');
      }
      if (body.disconnect !== undefined && typeof body.disconnect !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', 'disconnect must be a boolean.');
      }
      const vault = await getVault();
      const config = await readByobConfig(vault.root);
      if (!config || !config.enabled) {
        throw new ApiError(409, 'SYNC_NOT_CONFIGURED', 'Enable Supabase Online mode before purging remote data.');
      }
      if (body.confirmWorkspaceId.trim() !== config.workspaceId) {
        throw new ApiError(
          400,
          'INVALID_INPUT',
          `Workspace confirmation did not match "${config.workspaceId}".`,
        );
      }
      try {
        const result = await purgeByobRemoteWorkspace(
          vault.root,
          { disconnect: body.disconnect },
          { fetchImpl: options.byobFetch },
        );
        return sendJson(res, 200, result);
      } catch (error) {
        throw new ApiError(502, 'SYNC_REMOTE_PURGE_FAILED', error instanceof Error ? error.message : 'Could not purge remote Supabase workspace.');
      }
    }

    if (method === 'GET' && path === '/api/preferences/getting-started') {
      const vault = await getVault();
      return sendJson(res, 200, { completed: await gettingStartedCompleted(preferencesFile, vault.root) });
    }

    if (method === 'PUT' && path === '/api/preferences/getting-started') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['completed'], 'request');
      if (typeof body.completed !== 'boolean') throw new ApiError(400, 'INVALID_INPUT', 'completed must be a boolean.');
      const vault = await getVault();
      await setGettingStartedCompleted(preferencesFile, vault.root, body.completed);
      return sendJson(res, 200, { completed: body.completed });
    }

    if (method === 'POST' && path === '/api/vault/pick') {
      const body = req.headers['content-type']?.toLowerCase().startsWith('application/json') ? await readJson(req) : {};
      const seedDemo = optionalBoolean(body.seedDemo, 'seedDemo');
      return sendJson(res, 200, await chooseVault(seedDemo));
    }

    if (method === 'POST' && path === '/api/vault/default') {
      const body = req.headers['content-type']?.toLowerCase().startsWith('application/json') ? await readJson(req) : {};
      const seedDemo = optionalBoolean(body.seedDemo, 'seedDemo');
      return sendJson(res, 200, await createDefaultVault(seedDemo));
    }

    if (method === 'POST' && path === '/api/vault/open') {
      const body = await readJson(req);
      const seedDemo = optionalBoolean(body.seedDemo, 'seedDemo');
      return sendJson(res, 200, await openVault(requireString(body.path, 'path'), seedDemo));
    }

    if (method === 'GET' && path === '/api/notes') {
      const vault = await getVault();
      await maybeAutoSeedInteractive(vault);
      return sendJson(res, 200, { notes: await listNoteSummaries(vault) });
    }

    if (method === 'GET' && path === '/api/folders') {
      return sendJson(res, 200, { folders: await (await getVault()).listFolders() });
    }

    if (method === 'GET' && path === '/api/folders/impact') {
      const folderPath = requireString(url.searchParams.get('path'), 'path');
      return sendJson(res, 200, { impact: await (await getVault()).inspectFolder(folderPath) });
    }

    if (method === 'POST' && path === '/api/folders') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['path'], 'request');
      const vault = await getVault();
      await vault.createFolder(requireString(body.path, 'path'));
      backlinkIndex.markDirty();
      return sendJson(res, 201, { path: body.path });
    }

    if (method === 'POST' && path === '/api/folders/move') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['fromPath', 'toPath'], 'request');
      const vault = await getVault();
      await vault.moveFolder(requireString(body.fromPath, 'fromPath'), requireString(body.toPath, 'toPath'));
      backlinkIndex.markDirty();
      return sendJson(res, 200, { path: body.toPath });
    }

    if (method === 'DELETE' && path === '/api/folders') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['path', 'token'], 'request');
      const vault = await getVault();
      const noteIds = await vault.deleteFolder(requireString(body.path, 'path'), requireString(body.token, 'token'));
      backlinkIndex.markDirty();
      return sendJson(res, 200, { deleted: true, noteIds });
    }

    if (method === 'POST' && path === '/api/notes') {
      const body = await readJson(req);
      const creation = body.creation;
      if (creation !== undefined && !isPlainRecord(creation)) {
        throw new ApiError(400, 'INVALID_INPUT', 'creation must contain an ID and vault path');
      }
      const vault = await getVault(creation === undefined ? undefined : requireString(creation.vaultPath, 'creation vault path'));
      const creationId = creation === undefined ? undefined : requireUuid(creation.id, 'creation ID');
      return sendJson(res, 201, await createLocalNote(vault, body, clock, backlinkIndex, creationId));
    }

    if (method === 'GET' && path === '/api/properties') {
      const { catalog, hash } = await (await getVault()).readPropertyCatalogWithHash();
      return sendJson(res, 200, { catalog, contentHash: hash });
    }

    const generalPropertiesMatch = /^\/api\/notes\/([^/]+)\/general-properties$/.exec(path);
    if (method === 'GET' && generalPropertiesMatch !== null) {
      const id = requireUuid(decodeURIComponent(generalPropertiesMatch[1] ?? ''), 'note ID');
      const vault = await getVault();
      const { note, hash } = await vault.readNoteWithHash(id);
      const { catalog } = await vault.readPropertyCatalogWithHash();
      const projection = projectPropertyValues(catalog, note.extraFrontmatter);
      const response: UiGeneralNotePropertiesResponse = {
        noteId: id, path: note.path, contentHash: hash,
        values: projection.values, issues: projection.issues,
      };
      return sendJson(res, 200, response);
    }

    if (method === 'POST' && path === '/api/properties') {
      const body = await readJson(req);
      requireAllowedKeys(body, ['mutation', 'baseHash'], 'request');
      const mutation = requirePropertyCatalogMutation(body.mutation);
      const baseHash = requireNullableHash(body.baseHash, 'baseHash');
      let saved;
      try {
        saved = await (await getVault()).mutatePropertyCatalog(mutation, baseHash);
      } catch (error) {
        throw toPropertyCatalogStaleApiError(error);
      }
      backlinkIndex.markDirty();
      return sendJson(res, 200, { catalog: saved.catalog, contentHash: saved.hash });
    }

    if (method === 'GET' && path === '/api/discovery') {
      const { links: index } = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      const suggester = createLinkSuggester(index.notes);
      // Repeated missing targets are common (one typo referenced from many
      // notes). Cache the ranked list per target, then apply the per-source
      // exclusion so every occurrence still gets its own correct top three.
      const suggestionCache = new Map<string, ReturnType<typeof suggester.suggest>>();
      const suggestionsFor = (target: string, sourceId: string) => {
        let ranked = suggestionCache.get(target);
        if (ranked === undefined) {
          ranked = suggester.suggest(target, { limit: 4 });
          suggestionCache.set(target, ranked);
        }
        return ranked.filter((suggestion) => suggestion.noteId !== sourceId).slice(0, 3);
      };
      return sendJson(res, 200, {
        unresolved: index.links.flatMap((link) => link.resolution.status === 'unresolved'
          ? [{ ...link, suggestions: suggestionsFor(link.target, link.sourceId) }]
          : []),
        ambiguous: index.links.flatMap((link) => link.resolution.status === 'ambiguous'
          ? [{
              ...link,
              suggestions: candidateSuggestions(link.resolution.noteIds, index.notes, link.sourceId).slice(0, 5),
            }]
          : []),
        orphans: index.orphanNotes,
        isolated: index.isolatedNotes,
      });
    }
    if (method === 'GET' && path === '/api/graph') {
      const { graph } = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      return sendJson(res, 200, graph);
    }
    if (method === 'GET' && path === '/api/graph/clusters') {
      const index = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      return sendJson(res, 200, { clusters: index.analytics.components });
    }
    const clusterInsightMatch = /^\/api\/graph\/clusters\/([^/]+)$/.exec(path);
    if (method === 'GET' && clusterInsightMatch !== null) {
      const clusterId = decodeURIComponent(clusterInsightMatch[1] ?? '');
      if (!clusterId) throw new ApiError(400, 'INVALID_INPUT', 'Cluster ID is required.');
      const index = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      const insights = graphClusterInsights(index.graph, index.analytics, clusterId);
      if (insights === undefined) throw new ApiError(404, 'NOT_FOUND', 'Knowledge cluster was not found.');
      return sendJson(res, 200, insights);
    }
    if (method === 'GET' && path === '/api/graph/path') {
      const from = requireUuid(url.searchParams.get('from') ?? '', 'from');
      const to = requireUuid(url.searchParams.get('to') ?? '', 'to');
      const mode = url.searchParams.get('mode') ?? 'directed';
      if (mode !== 'directed' && mode !== 'undirected') throw new ApiError(400, 'INVALID_INPUT', 'mode must be directed or undirected.');
      const maxDepth = parseBoundedInteger(url.searchParams.get('maxDepth'), 20, 1, 100, 'maxDepth');
      const maxVisited = parseBoundedInteger(url.searchParams.get('maxVisited'), 5000, 1, 50000, 'maxVisited');
      const index = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      return sendJson(res, 200, shortestGraphPath(index.graph, from, to, { mode: mode as GraphTraversalMode, maxDepth, maxVisited }));
    }
    if (method === 'GET' && path === '/api/insights') {
      const index = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      return sendJson(res, 200, {
        metrics: {
          totalNotes: index.analytics.totalNotes,
          linkedNotes: index.analytics.linkedNotes,
          isolatedNotes: index.analytics.isolatedNotes,
          unresolvedLinks: index.analytics.unresolvedLinks,
          ambiguousLinks: index.analytics.ambiguousLinks,
          selfLinkEdges: index.analytics.selfLinkEdges,
          selfLinkOccurrences: index.analytics.selfLinkOccurrences,
          componentCount: index.analytics.componentCount,
          largestComponentSize: index.analytics.largestComponentSize,
        },
        mostConnected: index.analytics.mostConnected,
        clusters: index.analytics.components.slice(0, 8).map((cluster) => ({
          id: cluster.id,
          size: cluster.size,
          totalDegree: cluster.totalDegree,
          representative: cluster.representative,
          members: cluster.members.slice(0, 20),
          truncated: cluster.members.length > 20,
        })),
        recentNotes: index.recentNotes,
      });
    }
    if (method === 'GET' && path === '/api/organization') {
      const index = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      return sendJson(res, 200, {
        ...analyzeOrganization(index.notes, index.links, index.search.retrieval, index.catalog),
        ...(index.search.retrievalIssue ? { retrievalIssue: index.search.retrievalIssue } : {}),
        ...(index.search.catalogIssue ? { catalogIssue: index.search.catalogIssue } : {}),
      });
    }
    if (method === 'GET' && path === '/api/tasks') {
      const vault = await getVault();
      const index = await indexFor(vault).get(url.searchParams.get('refresh') === 'true');
      return sendJson(res, 200, tasksFor(vault, index) satisfies UiTasksResponse);
    }
    const taskToggleMatch = /^\/api\/notes\/([^/]+)\/tasks\/toggle$/.exec(path);
    if (method === 'PUT' && taskToggleMatch !== null) {
      const noteId = decodeURIComponent(taskToggleMatch[1] ?? '');
      if (!isUuidV4(noteId)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
      const body = await readJson(req);
      requireAllowedKeys(body, ['taskId', 'checked', 'baseHash'], 'request');
      if (typeof body.checked !== 'boolean') throw new ApiError(400, 'INVALID_INPUT', 'checked must be a boolean.');
      const input: UiToggleTaskInput = {
        taskId: requireString(body.taskId, 'taskId'),
        checked: body.checked,
        baseHash: requireHash(body.baseHash),
      };
      const vault = await getVault();
      const current = await vault.readNoteWithHash(noteId);
      if (current.hash !== input.baseHash) {
        throw new ApiError(409, 'STALE_WRITE', 'The note changed before this task update. Refresh the task list and try again.', { currentHash: current.hash });
      }
      // Offsets and metadata are always derived from the revision just read;
      // no cached task object participates in a write.
      const task = extractTasksFromNote(current.note, current.hash).find((candidate) => candidate.id === input.taskId);
      if (task === undefined) {
        throw new ApiError(409, 'STALE_TASK', 'This task is no longer present in the note. Refresh the task list and try again.');
      }
      const nextBody = setTaskChecked(current.note.body, task, input.checked);
      if (nextBody === current.note.body) {
        return sendJson(res, 200, { task, note: toUiNoteSummary(current.note) } satisfies UiToggleTaskResponse);
      }
      try {
        await vault.replaceNote({ ...current.note, body: nextBody, updatedAt: clock() }, { expectedHash: current.hash });
      } catch (error) {
        throw toStaleApiError(error, 'updating this task');
      }
      markProjectionCachesDirty();
      const stored = await vault.readNoteWithHash(noteId);
      const updatedTask = extractTasksFromNote(stored.note, stored.hash).find((candidate) => candidate.id === task.id);
      if (updatedTask === undefined) throw new ApiError(409, 'STALE_TASK', 'The task moved while it was being updated. Refresh the task list.');
      return sendJson(res, 200, { task: updatedTask, note: toUiNoteSummary(stored.note) } satisfies UiToggleTaskResponse);
    }
    const taskScheduleMatch = /^\/api\/notes\/([^/]+)\/tasks\/schedule$/.exec(path);
    if (method === 'PUT' && taskScheduleMatch !== null) {
      const noteId = decodeURIComponent(taskScheduleMatch[1] ?? '');
      if (!isUuidV4(noteId)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
      const body = await readJson(req);
      requireAllowedKeys(body, ['taskId', 'scheduledDate', 'baseHash'], 'request');
      const taskId = requireString(body.taskId, 'taskId');
      const scheduledDate = requireString(body.scheduledDate, 'scheduledDate');
      if (!isDateOnly(scheduledDate)) throw new ApiError(400, 'INVALID_INPUT', 'Scheduled date must use YYYY-MM-DD.');
      const vault = await getVault();
      const current = await vault.readNoteWithHash(noteId);
      if (current.hash !== requireHash(body.baseHash)) throw new ApiError(409, 'STALE_WRITE', 'The note changed before scheduling. Refresh and try again.', { currentHash: current.hash });
      const task = extractTasksFromNote(current.note, current.hash).find((item) => item.id === taskId);
      if (!task) throw new ApiError(409, 'STALE_TASK', 'This task is no longer present in the note. Refresh and try again.');
      let nextBody: string;
      try { nextBody = setTaskScheduledDate(current.note.body, task, scheduledDate); }
      catch (error) { throw new ApiError(422, 'TASK_DATE_INVALID', error instanceof Error ? error.message : 'Task scheduling metadata is invalid.'); }
      if (nextBody === current.note.body) return sendJson(res, 200, { task, note: toUiNoteSummary(current.note), projection: tasksFor(vault, await indexFor(vault).get(true)) });
      try { await vault.replaceNote({ ...current.note, body: nextBody, updatedAt: clock() }, { expectedHash: current.hash }); }
      catch (error) { throw toStaleApiError(error, 'scheduling this task'); }
      markProjectionCachesDirty();
      const stored = await vault.readNoteWithHash(noteId);
      const updatedTasks = extractTasksFromNote(stored.note, stored.hash);
      const updatedTask = updatedTasks.find((item) => item.id === taskId);
      if (!updatedTask) throw new ApiError(409, 'STALE_TASK', 'The task changed while it was being scheduled. Refresh the task list.');
      const index = await indexFor(vault).get(true);
      return sendJson(res, 200, { task: updatedTask, note: toUiNoteSummary(stored.note), projection: tasksFor(vault, index) });
    }
    const calendarRangeMatch = /^\/api\/notes\/([^/]+)\/calendar-range$/.exec(path);
    if (method === 'PUT' && calendarRangeMatch !== null) {
      const noteId = decodeURIComponent(calendarRangeMatch[1] ?? '');
      if (!isUuidV4(noteId)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
      const body = await readJson(req);
      requireAllowedKeys(body, ['databaseId', 'viewId', 'startDatePropertyId', 'startDate', 'endDatePropertyId', 'endDate', 'baseHash'], 'request');
      const databaseId = requireUuid(body.databaseId, 'databaseId');
      const viewId = requireUuid(body.viewId, 'viewId');
      const startDatePropertyId = requireUuid(body.startDatePropertyId, 'startDatePropertyId');
      const startDate = requireString(body.startDate, 'startDate');
      const endDatePropertyId = body.endDatePropertyId === undefined ? undefined : requireUuid(body.endDatePropertyId, 'endDatePropertyId');
      const endDate = body.endDate === null || body.endDate === undefined || body.endDate === '' ? undefined : requireString(body.endDate, 'endDate');
      const range = resolveDateRange(startDate, endDate);
      if (range.status !== 'valid') throw new ApiError(422, 'INVALID_DATE_RANGE', `Calendar range is invalid: ${range.reason}.`);
      if (endDate !== undefined && endDatePropertyId === undefined) throw new ApiError(400, 'INVALID_INPUT', 'An end date property must be configured to write an end date.');
      if (endDatePropertyId !== undefined && endDatePropertyId === startDatePropertyId) throw new ApiError(422, 'INVALID_CALENDAR_CONFIGURATION', 'Calendar start and end properties must be different.');
      const vault = await getVault();
      const savedView = await vault.readDatabaseView(databaseId, viewId);
      const configuredStart = savedView.view.settings?.startDatePropertyId ?? savedView.view.settings?.datePropertyId;
      if (savedView.view.type !== 'calendar' || configuredStart !== startDatePropertyId || (savedView.view.settings?.endDatePropertyId ?? undefined) !== endDatePropertyId) {
        throw new ApiError(409, 'CALENDAR_CONFIGURATION_CHANGED', 'The saved Calendar configuration changed. Refresh the view before editing dates.');
      }
      const inputs = [{ databaseId, propertyId: startDatePropertyId, value: startDate }, ...(endDatePropertyId ? [{ databaseId, propertyId: endDatePropertyId, ...(endDate === undefined ? { remove: true as const } : { value: endDate }) }] : [])];
      let result;
      try {
        result = await vault.setNotePropertiesAtomically(noteId, inputs, {
          expectedHash: requireHash(body.baseHash), now: clock(),
          calendarView: { databaseId, viewId, startDatePropertyId, ...(endDatePropertyId ? { endDatePropertyId } : {}), expectedViewHash: savedView.hash },
        });
      }
      catch (error) { throw toStaleApiError(error, 'updating the Calendar range'); }
      if (!result.ok) {
        if ('confirmationRequired' in result) throw new ApiError(409, 'CONFIRMATION_REQUIRED', 'Add this note to the database before setting Calendar dates.');
        throw new ApiError(422, 'STRUCTURED_DATA_INVALID', 'Calendar dates were not changed because a configured property is invalid.', { structuredDataIssues: result.issues });
      }
      markProjectionCachesDirty();
      await indexFor(vault).get(true);
      return sendJson(res, 200, await readLocalNoteProperties(vault, noteId));
    }
    const organizationApplyMatch = /^\/api\/organization\/([^/]+)\/apply$/.exec(path);
    if (method === 'POST' && organizationApplyMatch !== null) {
      const suggestionId = decodeURIComponent(organizationApplyMatch[1] ?? '');
      if (!/^[a-f0-9]{24}$/.test(suggestionId)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid organization suggestion ID.');
      const vault = await getVault();
      // Force a current snapshot before applying; an old suggestion is never
      // allowed to authorize a write after its evidence has changed.
      const index = await indexFor(vault).get(true);
      const suggestion = analyzeOrganization(index.notes, index.links, index.search.retrieval, index.catalog)
        .suggestions.find((item) => item.id === suggestionId);
      if (!suggestion || suggestion.action.type !== 'add-tag') {
        throw new ApiError(409, 'STALE_SUGGESTION', 'This organization suggestion is no longer current. Refresh the analysis and review it again.');
      }
      const action = suggestion.action;
      const current = await vault.readNoteWithHash(action.noteId);
      if (current.note.tags.some((tag) => tag.normalize('NFC').trim().toLowerCase() === action.tag.normalize('NFC').trim().toLowerCase())) {
        throw new ApiError(409, 'STALE_SUGGESTION', 'The suggested tag is already present. Refresh the analysis.');
      }
      try {
        const updated = await vault.updateNoteTags(action.noteId, { type: 'add', tag: action.tag }, { expectedHash: current.hash, now: clock() });
        backlinkIndex.markDirty();
        return sendJson(res, 200, { note: toUiNote(updated.note, updated.hash) });
      } catch (error) {
        if (isStorageError(error) && error.code === 'STALE_WRITE') throw toStaleApiError(error, 'applying this suggestion');
        if (isStorageError(error) && error.code === 'INVALID_INPUT') throw new ApiError(422, 'INVALID_TAG', error.message);
        throw error;
      }
    }
    const organizationMovePreviewMatch = /^\/api\/organization\/([^/]+)\/move-preview$/.exec(path);
    if (method === 'GET' && organizationMovePreviewMatch !== null) {
      const suggestionId = decodeURIComponent(organizationMovePreviewMatch[1] ?? '');
      if (!/^[a-f0-9]{24}$/.test(suggestionId)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid organization suggestion ID.');
      const vault = await getVault();
      const index = await indexFor(vault).get(true);
      const suggestion = analyzeOrganization(index.notes, index.links, index.search.retrieval, index.catalog)
        .suggestions.find((item) => item.id === suggestionId);
      if (!suggestion || suggestion.action.type !== 'preview-move') {
        throw new ApiError(409, 'STALE_SUGGESTION', 'This folder suggestion is no longer current. Refresh the analysis.');
      }
      if (!(await vault.listFolders()).includes(suggestion.action.folder)) {
        throw new ApiError(409, 'STALE_SUGGESTION', 'The suggested folder no longer exists. Refresh the analysis.');
      }
      const preview = previewOrganizationMove(index.notes, index.links, suggestion.action.noteId, suggestion.action.folder);
      if (!preview) throw new ApiError(409, 'STALE_SUGGESTION', 'The suggested note no longer exists. Refresh the analysis.');
      return sendJson(res, 200, { preview });
    }
    const relatedMatch = /^\/api\/notes\/([^/]+)\/related$/.exec(path);
    if (method === 'GET' && relatedMatch !== null) {
      const id = requireUuid(decodeURIComponent(relatedMatch[1] ?? ''), 'note ID');
      const index = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      if (!index.links.notes.some((note) => note.id === id)) throw new ApiError(404, 'NOT_FOUND', 'Note was not found.');
      const requestedLimit = Number(url.searchParams.get('limit') ?? '6');
      const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(20, requestedLimit)) : 6;
      return sendJson(res, 200, { noteId: id, related: relatedNotes(index.links, index.graph, id, { limit, ...(index.search.retrieval ? { retrieval: index.search.retrieval } : {}) }),
        ...(index.search.retrievalIssue ? { retrievalIssue: index.search.retrievalIssue } : {}) });
    }
    if (method === 'POST' && path === '/api/discovery/create') {
      const body = await readJson(req);
      const target = requireString(body.target, 'target').trim();
      if (!target || /[\[\]|\r\n]/.test(target)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid wiki-link target.');
      const vault = await getVault();
      const title = normalizeTitle(isUuidV4(target) ? 'Recovered note' : target, false);
      const candidate = createNote({ id: isUuidV4(target) ? target : randomUUID(), title,
        path: await uniqueNotePath(vault, slugify(title)), body: '', now: clock() });
      const note = await vault.createNoteForLink(target, candidate);
      backlinkIndex.markDirty();
      return sendJson(res, 200, await readLocalNote(vault, note.id));
    }

    const linkRepairMatch = /^\/api\/notes\/([^/]+)\/links\/repair$/.exec(path);
    if (method === 'POST' && linkRepairMatch !== null) {
      const id = requireUuid(decodeURIComponent(linkRepairMatch[1] ?? ''), 'note ID');
      const body = await readJson(req);
      return sendJson(res, 200, await repairLocalWikiLink(await getVault(), id, body, clock, backlinkIndex));
    }

    const noteMatch = /^\/api\/notes\/([^/]+)$/.exec(path);
    if (noteMatch !== null) {
      const id = decodeURIComponent(noteMatch[1] ?? '');
      if (method === 'GET') {
        return sendJson(res, 200, await readLocalNote(await getVault(), id));
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        return sendJson(res, 200, await saveLocalNote(await getVault(), id, body, clock, backlinkIndex));
      }
      if (method === 'DELETE') {
        const body = await readJson(req);
        const vault = await getVault();
        const before = await readLocalNoteProperties(vault, id);
        const deleted = await deleteLocalNote(vault, id, body, backlinkIndex);
        for (const row of before.rows) await executeAutomationEvent(vault, { id: sha256Hex(`record-deleted:${row.databaseId}:${id}:${before.contentHash}`), type: 'record-deleted', databaseId: row.databaseId, recordId: id, before: row.values, after: row.values }, clock);
        return sendJson(res, 200, deleted);
      }
    }

    const notePropertiesMatch = /^\/api\/notes\/([^/]+)\/properties$/.exec(path);
    if (notePropertiesMatch !== null) {
      const id = decodeURIComponent(notePropertiesMatch[1] ?? '');
      if (method === 'GET') {
        return sendJson(res, 200, await readLocalNoteProperties(await getVault(), id, options.watchSnapshots === true));
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        const vault = await getVault();
        const before = await readLocalNoteProperties(vault, id);
        const databaseId = requireUuid(body.databaseId, 'databaseId');
        const propertyId = requireUuid(body.propertyId, 'propertyId');
        const hadMembership = before.rows.some((candidate) => candidate.databaseId === databaseId);
        const prior = before.rows.find((candidate) => candidate.databaseId === databaseId)?.values ?? {};
        const result = await setLocalNoteProperty(vault, id, body, clock);
        if (!hadMembership) {
          await applyAutoIdDefaults(vault, databaseId, id, clock);
        }
        const refreshed = await readLocalNoteProperties(vault, id);
        const after = refreshed.rows.find((candidate) => candidate.databaseId === databaseId)?.values ?? {};
        await executeAutomationEvent(vault, { id: sha256Hex(`property-updated:${databaseId}:${id}:${propertyId}:${before.contentHash}:${refreshed.contentHash}`), type: 'property-updated', databaseId, recordId: id, propertyId, before: prior, after }, clock, propertyId);
        await executeAutomationEvent(vault, { id: sha256Hex(`condition-entered:${databaseId}:${id}:${propertyId}:${before.contentHash}:${refreshed.contentHash}`), type: 'condition-entered', databaseId, recordId: id, propertyId, before: prior, after }, clock);
        backlinkIndex.markDirty();
        return sendJson(res, 200, await readLocalNoteProperties(vault, id));
      }
    }

    const noteTagsMatch = /^\/api\/notes\/([^/]+)\/tags$/.exec(path);
    if (method === 'PUT' && noteTagsMatch !== null) {
      const id = requireUuid(decodeURIComponent(noteTagsMatch[1] ?? ''), 'note ID');
      const body = await readJson(req);
      requireAllowedKeys(body, ['baseHash', 'operation'], 'request');
      const baseHash = requireHash(body.baseHash);
      const operation = requireTagOperation(body.operation);
      try {
        const result = await (await getVault()).updateNoteTags(id, operation, { expectedHash: baseHash, now: clock() });
        backlinkIndex.markDirty();
        return sendJson(res, 200, { note: toUiNote(result.note, result.hash) });
      } catch (error) {
        if (isStorageError(error) && error.code === 'STALE_WRITE') throw toStaleApiError(error, 'updating tags');
        if (isStorageError(error) && error.code === 'INVALID_INPUT') throw new ApiError(422, 'INVALID_TAG', error.message);
        throw error;
      }
    }

    const generalPropertyMatch = /^\/api\/notes\/([^/]+)\/properties\/([^/]+)$/.exec(path);
    if (method === 'PUT' && generalPropertyMatch !== null) {
      const id = requireUuid(decodeURIComponent(generalPropertyMatch[1] ?? ''), 'note ID');
      const propertyId = requireUuid(decodeURIComponent(generalPropertyMatch[2] ?? ''), 'property ID');
      const body = await readJson(req);
      requireAllowedKeys(body, ['baseHash', 'value', 'unset'], 'request');
      const baseHash = requireHash(body.baseHash);
      const hasValue = Object.hasOwn(body, 'value');
      if (body.unset !== undefined && body.unset !== true) throw new ApiError(400, 'INVALID_INPUT', 'unset must be true when removing a property value');
      if (hasValue === (body.unset === true)) throw new ApiError(400, 'INVALID_INPUT', 'Send exactly one of value or unset: true.');
      let result;
      try {
        result = await (await getVault()).setGeneralNoteProperty(id,
          body.unset === true ? { propertyId, unset: true } : { propertyId, value: body.value as import('../properties/catalog.js').NotePropertyValue },
          { expectedHash: baseHash, now: clock() },
        );
      } catch (error) {
        if (isStorageError(error) && error.code === 'STALE_WRITE') throw toStaleApiError(error, 'updating this property');
        if (isStorageError(error) && error.code === 'INVALID_INPUT') throw new ApiError(422, 'PROPERTY_VALUE_INVALID', error.message);
        throw error;
      }
      backlinkIndex.markDirty();
      return sendJson(res, 200, {
        note: toUiNote(result.note, result.hash), propertyId, key: result.key,
        ...('value' in result ? { value: result.value } : {}),
      });
    }

    const moveMatch = /^\/api\/notes\/([^/]+)\/move$/.exec(path);
    if (method === 'POST' && moveMatch !== null) {
      const id = decodeURIComponent(moveMatch[1] ?? '');
      const body = await readJson(req);
      return sendJson(res, 200, await moveLocalNote(await getVault(), id, body, backlinkIndex));
    }

    const backlinksMatch = /^\/api\/notes\/([^/]+)\/backlinks$/.exec(path);
    if (method === 'GET' && backlinksMatch !== null) {
      const id = decodeURIComponent(backlinksMatch[1] ?? '');
      if (!isUuidV4(id)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
      const cache = indexFor(await getVault());
      const refresh = url.searchParams.get('refresh') === 'true';
      let snapshot = await cache.get(refresh);
      // A note opened from disk may have been added externally since this snapshot.
      // Recheck a missing target once before reporting a real 404.
      if (!refresh && !snapshot.links.notes.some((note) => note.id === id)) snapshot = await cache.get(true);
      return sendJson(res, 200, await backlinksForNote(id, snapshot.links));
    }

    const relationBacklinksMatch = /^\/api\/notes\/([^/]+)\/relation-backlinks$/.exec(path);
    if (method === 'GET' && relationBacklinksMatch !== null) {
      const id = decodeURIComponent(relationBacklinksMatch[1] ?? '');
      if (!isUuidV4(id)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
      const cache = relationIndexFor(await getVault());
      const refresh = url.searchParams.get('refresh') === 'true';
      let snapshot = await cache.get(refresh);
      if (!refresh && !snapshot.notes.some((note) => note.id === id)) snapshot = await cache.get(true);
      return sendJson(res, 200, await relationBacklinksForNote(id, snapshot.notes, snapshot.backlinks));
    }

    if (method === 'GET' && path === '/api/search/metadata') {
      const snapshot = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      const tags = [...new Set(snapshot.search.documents.flatMap((document) => document.tagsRaw))]
        .sort((left, right) => left.localeCompare(right));
      return sendJson(res, 200, {
        tags, properties: snapshot.search.properties,
        metadataIssueCount: snapshot.search.metadataIssues.length,
        ...(snapshot.search.catalogIssue === undefined ? {} : { catalogIssue: snapshot.search.catalogIssue }),
      });
    }

    if (method === 'GET' && path === '/api/search') {
      const query = url.searchParams.get('q') ?? '';
      let parsedQuery;
      try { parsedQuery = parseSearchQuery(query); }
      catch (error) {
        if (error instanceof SearchSyntaxError) throw new ApiError(400, 'INVALID_QUERY', error.message);
        throw error;
      }
      const requestedFilters = url.searchParams.get('filters');
      if (!normalizeSearch(query) && (requestedFilters === null || requestedFilters === '[]')) {
        return sendJson(res, 200, { results: [], metadataIssueCount: 0 });
      }
      const snapshot = await indexFor(await getVault()).get(url.searchParams.get('refresh') === 'true');
      let filters: NoteFilter[] = [];
      let logic: import('../search/note-filters.js').NoteFilterLogic = 'and';
      const rawFilters = requestedFilters;
      if (rawFilters !== null) {
        let parsed: unknown;
        try { parsed = JSON.parse(rawFilters); } catch { throw new ApiError(400, 'INVALID_FILTER', 'filters must be valid JSON.'); }
        try { filters = validateNoteFilters(parsed, { properties: snapshot.search.properties }); logic = validateFilterLogic(url.searchParams.get('logic') ?? undefined); }
        catch (error) { throw new ApiError(400, 'INVALID_FILTER', error instanceof Error ? error.message : 'Invalid filter.'); }
      }
      const results = searchIndex(snapshot.search, query, 50, filters, logic, parsedQuery);
      return sendJson(res, 200, {
        results,
        metadataIssueCount: snapshot.search.metadataIssues.length,
        ...(snapshot.search.catalogIssue === undefined ? {} : { catalogIssue: snapshot.search.catalogIssue }),
      });
    }

    if (method === 'GET' && path === '/api/search/fts') {
      const vault = await getVault();
      const query = url.searchParams.get('q') ?? '';
      await indexFor(vault).get(url.searchParams.get('refresh') === 'true');
      const cache = getSqliteCache(vault);
      const hits = cache ? cache.searchFts(query, Number(url.searchParams.get('limit') ?? 50)) : [];
      return sendJson(res, 200, { results: hits });
    }

    if (method === 'GET' && path === '/api/databases') {
      return sendJson(res, 200, { databases: await listDatabases(await getVault()) });
    }

    if (path === '/api/templates') {
      if (method === 'GET') {
        const vault = await getVault(url.searchParams.get('vaultPath') ?? undefined);
        return sendJson(res, 200, await vault.readTemplates());
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        requireAllowedKeys(body, ['templates', 'baseHash', 'vaultPath'], 'request');
        const expectedVaultPath = requireString(body.vaultPath, 'vaultPath');
        if (!Array.isArray(body.templates)) throw new ApiError(400, 'INVALID_INPUT', 'templates must be an array.');
        const baseHash = body.baseHash === null ? null : requireHash(body.baseHash);
        let templates: NodusTemplate[];
        try { templates = body.templates.map(parseTemplate); }
        catch (error) { throw new ApiError(422, 'INVALID_TEMPLATE', error instanceof Error ? error.message : 'Template catalog is invalid.'); }
        const vault = await getVault(expectedVaultPath);
        try { return sendJson(res, 200, await vault.writeTemplates(templates, baseHash)); }
        catch (error) { throw toStaleApiError(error, 'saving templates'); }
      }
    }
    const templateAction = /^\/api\/templates\/([^/]+)\/(preview|apply)$/.exec(path);
    if (templateAction && (method === 'POST')) {
      const id = requireUuid(decodeURIComponent(templateAction[1] ?? ''), 'templateId');
      const body = await readJson(req);
      requireAllowedKeys(body, ['variables', 'folder'], 'request');
      const vault = await getVault();
      const { templates } = await vault.readTemplates();
      const template = templates.find((candidate) => candidate.id === id);
      if (!template) throw new ApiError(404, 'NOT_FOUND', 'Template was not found.');
      const variables = body.variables === undefined ? {} : isPlainRecord(body.variables) ? body.variables : (() => { throw new ApiError(400, 'INVALID_INPUT', 'variables must be an object.'); })();
      if (templateAction[2] === 'preview') {
        if (template.type === 'note') {
          let resolved;
          try { resolved = resolveNoteTemplate(template, variables); }
          catch (error) { throw new ApiError(422, 'INVALID_TEMPLATE', error instanceof Error ? error.message : 'Template variables are invalid.'); }
          return sendJson(res, 200, { type: 'note', resolved });
        }
        return sendJson(res, 200, { type: 'database', name: template.name, schema: template.database, views: template.views, starterRows: template.starterRows.length });
      }
      if (template.type === 'note') {
        let resolved;
        try { resolved = resolveNoteTemplate(template, variables); }
        catch (error) { throw new ApiError(422, 'INVALID_TEMPLATE', error instanceof Error ? error.message : 'Template variables are invalid.'); }
        const folder = body.folder === undefined ? 'notes' : requireString(body.folder, 'folder');
        if (body.folder !== undefined && folder !== '' && !(await vault.listFolders()).includes(folder)) throw new ApiError(404, 'NOT_FOUND', `Folder "${folder}" no longer exists.`);
        const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
        const title = normalizeTitle(resolved.title);
        const path = await uniqueNotePath(vault, slugify(title), folder);
        const normalizedIcon = normalizePageIcon(resolved.icon);
        if (!normalizedIcon.ok) throw new ApiError(422, 'INVALID_TEMPLATE', normalizedIcon.message);
        const note = { ...createNote({ id: randomUUID(), title, path, body: resolved.body, now, tags: resolved.tags, aliases: resolved.aliases }), extraFrontmatter: applyPageIcon(resolved.frontmatter, normalizedIcon.value) };
        await vault.createNote(note);
        backlinkIndex.markDirty();
        const saved = await vault.readNoteWithHash(note.id);
        return sendJson(res, 201, { note: toUiNote(saved.note, saved.hash) });
      }
      const newDatabaseId = randomUUID();
      const database: DatabaseDefinition = { ...template.database, id: newDatabaseId };
      const views = template.views.map((view) => ({ ...view, id: randomUUID(), databaseId: newDatabaseId }));
      const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      const reservedPaths = new Set<string>();
      const notes = await Promise.all(template.starterRows.map(async (row) => {
        const title = normalizeTitle(row.title);
        const baseSlug = slugify(title);
        let path = await uniqueNotePath(vault, baseSlug);
        for (let suffix = 2; reservedPaths.has(path.toLowerCase()); suffix += 1) path = await uniqueNotePath(vault, `${baseSlug}-${suffix}`);
        reservedPaths.add(path.toLowerCase());
        const note = { ...createNote({ id: randomUUID(), title, path, body: '', now }), extraFrontmatter: { nodus_data: { format: 'nodus-note-properties', version: 1, databases: { [newDatabaseId]: row.values } } } };
        const projection = projectNoteProperties(note, new Map([[newDatabaseId, database]]));
        if (projection.issues.length) throw new ApiError(422, 'INVALID_TEMPLATE', projection.issues.map((issue) => issue.message).join(' '));
        return note;
      }));
      const entries = views.map((view) => ({ kind: 'database-view' as const, id: view.id, path: databaseViewPath(newDatabaseId, view.id), text: serializeDatabaseView(view) }));
      const report = await applyImport(vault, { entries, notes, databases: [database], databaseViews: views }, { atomicNewFiles: true, sourceTemplateId: template.id });
      backlinkIndex.markDirty();
      return sendJson(res, 201, { databaseId: newDatabaseId, report });
    }

    if (method === 'POST' && path === '/api/databases') {
      const body = await readJson(req);
      const result = await createLocalDatabase(await getVault(), body);
      backlinkIndex.markDirty();
      return sendJson(res, 201, result);
    }

    const automationsMatch = /^\/api\/databases\/([^/]+)\/automations$/.exec(path);
    if (automationsMatch !== null) {
      const databaseId = requireUuid(decodeURIComponent(automationsMatch[1] ?? ''), 'databaseId');
      const vault = await getVault();
      if (method === 'GET') {
        await vault.readDatabase(databaseId);
        const stored = await vault.readDatabaseAutomations();
        return sendJson(res, 200, { databaseId, contentHash: stored.hash, automations: stored.automations.filter((automation) => automation.databaseId === databaseId) } satisfies UiDatabaseAutomationsResponse);
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        requireAllowedKeys(body, ['automations', 'baseHash'], 'request');
        if (!Array.isArray(body.automations)) throw new ApiError(400, 'INVALID_INPUT', 'automations must be an array.');
        const baseHash = body.baseHash === null ? null : requireHash(body.baseHash);
        const schema = await vault.readDatabase(databaseId);
        const current = await vault.readDatabaseAutomations();
        const submitted = body.automations.map((item) => {
          try { const parsed = parseAutomation(item); validateAutomationReferences(parsed, schema); return parsed; }
          catch (error) { throw new ApiError(422, 'INVALID_AUTOMATION', error instanceof Error ? error.message : 'Automation configuration is invalid.'); }
        });
        if (submitted.some((automation) => automation.databaseId !== databaseId)) throw new ApiError(422, 'INVALID_AUTOMATION', 'Every automation must belong to this database.');
        const retained = current.automations.filter((automation) => automation.databaseId !== databaseId);
        let saved;
        try { saved = await vault.writeDatabaseAutomations([...retained, ...submitted], baseHash); }
        catch (error) { throw toStaleApiError(error, 'saving automations'); }
        return sendJson(res, 200, { databaseId, contentHash: saved.hash, automations: saved.automations.filter((automation) => automation.databaseId === databaseId) } satisfies UiDatabaseAutomationsResponse);
      }
    }

    if (method === 'GET' && path === '/api/automations/history') {
      const databaseId = url.searchParams.get('databaseId');
      if (databaseId !== null) requireUuid(databaseId, 'databaseId');
      const executions = await (await getVault()).listAutomationHistory();
      return sendJson(res, 200, { executions: databaseId === null ? executions : executions.filter((entry) => entry.databaseId === databaseId) });
    }

    const databaseMatch = /^\/api\/databases\/([^/]+)$/.exec(path);
    if (method === 'PUT' && databaseMatch !== null) {
      const id = decodeURIComponent(databaseMatch[1] ?? '');
      const body = await readJson(req);
      const result = await replaceLocalDatabase(await getVault(), id, body);
      backlinkIndex.markDirty();
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE' && databaseMatch !== null) {
      const id = decodeURIComponent(databaseMatch[1] ?? '');
      const body = await readJson(req);
      const result = await deleteLocalDatabase(await getVault(), id, body);
      backlinkIndex.markDirty();
      return sendJson(res, 200, result);
    }

    const databaseRowsMatch = /^\/api\/databases\/([^/]+)\/rows$/.exec(path);
    if (method === 'POST' && databaseRowsMatch !== null) {
      const body = await readJson(req);
      requireAllowedKeys(body, ['noteId', 'baseHash', 'confirmCreate'], 'request');
      const databaseId = requireUuid(decodeURIComponent(databaseRowsMatch[1] ?? ''), 'databaseId');
      const noteId = requireUuid(body.noteId, 'noteId');
      if (body.confirmCreate !== true) throw new ApiError(409, 'CONFIRMATION_REQUIRED', 'Explicitly confirm adding this note to the database.');
      const vault = await getVault();
      let result;
      try { result = await vault.setNoteProperty(noteId, { databaseId, membershipOnly: true, confirmCreate: true }, { expectedHash: requireHash(body.baseHash), now: clock() }); }
      catch (error) { throw toStaleApiError(error, 'adding database membership'); }
      if (!result.ok) throw new ApiError(422, 'STRUCTURED_DATA_INVALID', 'Membership was not changed.', 'issues' in result ? { structuredDataIssues: result.issues } : undefined);
      await applyAutoIdDefaults(vault, databaseId, noteId, clock);
      const after = await readLocalNoteProperties(vault, noteId);
      const row = after.rows.find((candidate) => candidate.databaseId === databaseId);
      await executeAutomationEvent(vault, { id: sha256Hex(`record-created:${databaseId}:${noteId}:${after.contentHash}`), type: 'record-created', databaseId, recordId: noteId, before: {}, after: row?.values ?? {} }, clock);
      await executeAutomationEvent(vault, { id: sha256Hex(`condition-entered:${databaseId}:${noteId}:${after.contentHash}`), type: 'condition-entered', databaseId, recordId: noteId, before: {}, after: row?.values ?? {} }, clock);
      backlinkIndex.markDirty();
      return sendJson(res, 200, await readLocalNoteProperties(vault, noteId));
    }
    if (method === 'GET' && databaseRowsMatch !== null) {
      const expectedSchemaHash = url.searchParams.get('schemaHash') ?? undefined;
      return sendJson(
        res,
        200,
        await listDatabaseRows(await getVault(url.searchParams.get('vaultPath') ?? undefined), decodeURIComponent(databaseRowsMatch[1] ?? ''), expectedSchemaHash, options.watchSnapshots === true),
      );
    }

    const relationCandidatesMatch = /^\/api\/databases\/([^/]+)\/relation-candidates$/.exec(path);
    if (method === 'GET' && relationCandidatesMatch !== null) {
      const databaseId = requireUuid(decodeURIComponent(relationCandidatesMatch[1] ?? ''), 'database ID');
      const propertyId = requireUuid(url.searchParams.get('propertyId') ?? '', 'relation property ID');
      const query = url.searchParams.get('query') ?? '';
      if (query.length > 200) throw new ApiError(400, 'INVALID_INPUT', 'Relation search query must be 200 characters or fewer.');
      const limitRaw = url.searchParams.get('limit');
      const limit = limitRaw === null ? 20 : Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiError(400, 'INVALID_INPUT', 'Relation search limit must be an integer from 1 to 50.');
      return sendJson(res, 200, await searchRelationCandidates(await getVault(), databaseId, propertyId, query, limit));
    }

    const databaseViewsMatch = /^\/api\/databases\/([^/]+)\/views$/.exec(path);
    if (databaseViewsMatch !== null) {
      const databaseId = requireUuid(decodeURIComponent(databaseViewsMatch[1] ?? ''), 'database ID');
      if (method === 'GET') {
        const vault = await getVault(url.searchParams.get('vaultPath') ?? undefined);
        return sendJson(res, 200, await listDatabaseViews(vault, databaseId));
      }
      if (method === 'POST') {
        const body = await readJson(req);
        return sendJson(res, 201, await createLocalDatabaseView(await getVault(), databaseId, body));
      }
    }

    const databaseViewOrderMatch = /^\/api\/databases\/([^/]+)\/views\/order$/.exec(path);
    if (databaseViewOrderMatch !== null) {
      const databaseId = requireUuid(decodeURIComponent(databaseViewOrderMatch[1] ?? ''), 'database ID');
      if (method === 'GET') {
        const order = await (await getVault()).readDatabaseViewOrder(databaseId);
        return sendJson(res, 200, { order: toUiDatabaseViewOrder(order) });
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        return sendJson(res, 200, await reorderLocalDatabaseViews(await getVault(), databaseId, body));
      }
    }

    const duplicateViewMatch = /^\/api\/databases\/([^/]+)\/views\/([^/]+)\/duplicate$/.exec(path);
    if (method === 'POST' && duplicateViewMatch !== null) {
      const databaseId = requireUuid(decodeURIComponent(duplicateViewMatch[1] ?? ''), 'database ID');
      const viewId = requireUuid(decodeURIComponent(duplicateViewMatch[2] ?? ''), 'view ID');
      const body = await readJson(req);
      requireAllowedKeys(body, ['id', 'name', 'baseHash'], 'request');
      const id = requireUuid(body.id, 'new view ID');
      const vault = await getVault();
      try { await vault.duplicateDatabaseView(databaseId, viewId, id, requireString(body.name, 'name'), { expectedHash: requireHash(body.baseHash) }); }
      catch (error) { throw toViewStaleApiError(error); }
      const saved = (await listDatabaseViews(vault, databaseId)).views.find((item) => item.view.id === id);
      return sendJson(res, 201, { view: saved });
    }

    const databaseViewMatch = /^\/api\/databases\/([^/]+)\/views\/([^/]+)$/.exec(path);
    if (databaseViewMatch !== null) {
      const databaseId = requireUuid(decodeURIComponent(databaseViewMatch[1] ?? ''), 'database ID');
      const viewId = requireUuid(decodeURIComponent(databaseViewMatch[2] ?? ''), 'view ID');
      if (method === 'GET') {
        const view = (await listDatabaseViews(await getVault(), databaseId)).views.find((item) => item.view.id === viewId);
        if (!view) throw new ApiError(404, 'NOT_FOUND', 'Saved view was not found.');
        return sendJson(res, 200, { view });
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        return sendJson(res, 200, await replaceLocalDatabaseView(await getVault(), databaseId, viewId, body));
      }
      if (method === 'DELETE') {
        const body = await readJson(req);
        return sendJson(res, 200, await deleteLocalDatabaseView(await getVault(), databaseId, viewId, body));
      }
    }

    if (method === 'POST' && path === '/api/backup') {
      const body = await readJson(req);
      return sendJson(res, 201, await createVaultBackup(await getVault(), body));
    }

    if (method === 'POST' && path === '/api/export') {
      const body = await readJson(req);
      return sendJson(res, 201, await createPortableVaultExport(await getVault(), body));
    }

    if (method === 'POST' && path === '/api/backup/validate') {
      const body = await readJson(req);
      return sendJson(res, 200, await validateVaultBackup(await getVault(), body));
    }

    if (method === 'POST' && path === '/api/restore/preview') {
      const body = await readJson(req);
      return sendJson(res, 200, await previewVaultRestore(await getVault(), body));
    }

    if (method === 'POST' && path === '/api/import/preview') {
      const body = await readJson(req);
      const vault = await getVault();
      const source = await requireBackupSource(requireString(body.dir, 'dir'), vault);
      const result = await createImportPreviewSnapshot(source, vault);
      const session = importPreviewSessions.issue(result.binding);
      return sendJson(res, 200, { ...result.preview, previewId: session.previewId, expiresAt: session.expiresAt });
    }

    if (method === 'POST' && path === '/api/import/execute') {
      const body = await readJson(req);
      if (body.confirm !== true) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Confirm the reviewed import before execution.');
      const previewId = requireString(body.previewId, 'previewId');
      const decisions = parseImportResourceDecisions(body.decisions);
      const pending = importPreviewSessions.read(previewId);
      validateImportResourceDecisions(pending.binding, decisions);
      const session = importPreviewSessions.consume(previewId);
      const vault = await getVault();
      let source: string;
      try { source = await requireBackupSource(session.binding.sourcePath, vault); }
      catch (error) {
        if (error instanceof ApiError && error.status === 404) throw new ApiError(409, 'STALE_PREVIEW', 'The source package is no longer available. Create a fresh preview after restoring or selecting the package.');
        throw error;
      }
      let plan: Awaited<ReturnType<typeof planImport>>;
      try { plan = await planImport(source); }
      catch { throw new ApiError(409, 'STALE_PREVIEW', 'The source package changed or is no longer valid. Create a fresh preview and review its diagnostics.'); }
      try {
        const report = await vault.applyReviewedImport(plan, session.binding, decisions);
        backlinkIndex.markDirty();
        return sendJson(res, 200, report);
      } catch (error) {
        if (isStorageError(error) && error.code === 'PARTIAL_WRITE') backlinkIndex.markDirty();
        throw error;
      }
    }

    if (method === 'GET' && path === '/api/import/operations') {
      return sendJson(res, 200, { operations: await (await getVault()).listImportOperations() });
    }

    const importOperationMatch = /^\/api\/import\/operations\/([0-9a-f-]{36})(?:\/(recover|retry))?$/.exec(path);
    if (importOperationMatch && importOperationMatch[2] === 'recover' && method === 'POST') {
      const body = await readJson(req);
      if (body.action !== 'rollback') throw new ApiError(400, 'INVALID_INPUT', 'Recovery action must be "rollback".');
      const status = await (await getVault()).recoverImportOperation(importOperationMatch[1]!);
      backlinkIndex.markDirty();
      return sendJson(res, 200, status);
    }
    if (importOperationMatch && importOperationMatch[2] === 'retry' && method === 'POST') {
      const body = await readJson(req);
      if (body.confirm !== true) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Confirm the reviewed retry before execution.');
      const report = await (await getVault()).retryImportOperation(importOperationMatch[1]!);
      backlinkIndex.markDirty();
      return sendJson(res, 200, report);
    }
    if (importOperationMatch && importOperationMatch[2] === undefined && method === 'GET') {
      const operations = await (await getVault()).listImportOperations();
      const operation = operations.find((candidate) => candidate.operationId === importOperationMatch[1]);
      if (!operation) throw new ApiError(404, 'NOT_FOUND', 'Import operation was not found.');
      return sendJson(res, 200, operation);
    }

    if (method === 'POST' && path === '/api/restore') {
      const body = await readJson(req);
      try { return sendJson(res, 200, await restoreVaultBackup(await getVault(), body)); }
      finally { backlinkIndex.markDirty(); }
    }

    throw new ApiError(404, 'NOT_FOUND', `Unknown route ${method} ${path}`);
  };

  const middleware = ((req, res, next) => {
    const url = req.url ?? '/';
    if (!/^\/api(?:\/|$)/.test(url)) {
      next();
      return;
    }

    handle(req, res).catch((error: unknown) => {
      sendError(res, error);
    });
  }) as LocalApiMiddleware;
  middleware.dispose = () => {
    if (disposalPromise) return disposalPromise;
    disposed = true;
    if (eventFlushTimer !== undefined) {
      clearTimeout(eventFlushTimer);
      eventFlushTimer = undefined;
    }
    if (keepaliveTimer !== undefined) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = undefined;
    }
    pendingEventScopes.clear();
    for (const client of [...sseClients]) {
      try {
        if (!client.writableEnded && !client.destroyed) client.end();
      } catch {
        // Ignore socket close errors during shutdown.
      }
    }
    sseClients.clear();
    disposalPromise = (async () => {
      await startupPromise?.catch(() => undefined);
      await vaultPromise?.catch(() => undefined);
      for (const vault of ownedVaults) vault.dispose();
      closeSqliteCaches();
      ownedVaults.clear();
      activeVault = undefined;
      vaultPromise = undefined;
      indexes.clear();
      relationIndexes.clear();
    })();
    return disposalPromise;
  };
  return middleware;
}

async function buildStatus(vault: FileSystemVault): Promise<UiVaultStatus> {
  const [health, byobConfig, byobState] = await Promise.all([
    vault.checkHealth(),
    readByobConfig(vault.root).catch(() => null),
    readByobSyncState(vault.root),
  ]);
  const trackedCount = Object.keys(byobState.files).length;
  const pendingChanges = byobConfig !== null || trackedCount > 0
    ? await inspectByobLocalChanges(vault.root, byobState).catch(() => undefined)
    : undefined;
  const sync: UiVaultStatus['sync'] = byobConfig && byobConfig.enabled
    ? {
      status: 'connected',
      label: 'BYOB Supabase configured',
      detail: byobState.lastSyncAt
        ? `Configured for ${byobConfig.supabaseUrl} (workspace "${byobConfig.workspaceId}"). Last synced ${byobState.lastSyncAt}.`
        : `Configured for ${byobConfig.supabaseUrl} (workspace "${byobConfig.workspaceId}"). Ready to sync.`,
      lastSyncAt: byobState.lastSyncAt,
      trackedCount,
      ...(pendingChanges === undefined ? {} : { pendingChanges }),
    }
    : {
      status: 'not-connected',
      label: 'Not connected',
      detail:
        'Not connected to a relay. An experimental Phase 4 sync client exists but is not wired into the UI; this workspace is local only.',
      ...(byobConfig !== null || trackedCount > 0
        ? {
          lastSyncAt: byobState.lastSyncAt,
          trackedCount,
          ...(pendingChanges === undefined ? {} : { pendingChanges }),
        }
        : {}),
    };

  return {
    vault: {
      name: basename(vault.root),
      path: vault.root,
    },
    counts: {
      notes: health.notes.length,
      databases: health.databases.length,
      issues: health.issues.length,
    },
    health: {
      issues: health.issues.map(
        (issue): UiHealthIssue => ({
          code: issue.code,
          path: issue.path,
          message: issue.message,
        }),
      ),
    },
    sync,
  };
}

async function listNoteSummaries(vault: FileSystemVault): Promise<UiNoteSummary[]> {
  const notes = await vault.listNoteDetails();
  return notes
    .map((note) => ({
      id: note.id,
      title: note.title,
      path: note.path,
      updatedAt: note.updatedAt,
      aliases: [...note.aliases],
      icon: readPageIcon(note.extraFrontmatter),
    }))
    .sort((left, right) => {
      const byTime = right.updatedAt.localeCompare(left.updatedAt);
      return byTime === 0 ? left.title.localeCompare(right.title) : byTime;
    });
}

async function readLocalNote(vault: FileSystemVault, id: string): Promise<{ note: UiNote }> {
  const { note, hash } = await vault.readNoteWithHash(id);
  return { note: toUiNote(note, hash) };
}

async function readLocalNoteProperties(
  vault: FileSystemVault,
  id: string,
  watchSnapshots = false,
): Promise<UiNotePropertiesResponse> {
  const snapshot = watchSnapshots ? await vault.databaseRowsSnapshotForQuery() : await vault.databaseRowsSnapshot();
  const target = snapshot.notes.find(({ note }) => note.id === id);
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'Note was not found.');
  const schemas = new Map(snapshot.databases.map(({ database }) => [database.id, database]));
  const notes = snapshot.notes.map(({ note }) => note);
  const graph = projectRelations(notes, schemas);
  return {
    noteId: id,
    path: target.note.path,
    contentHash: target.hash,
    rows: [...(graph.rows.get(id)?.values() ?? [])].map(({ noteId, path, databaseId, values }) => ({ noteId, path, databaseId, values })),
    issues: graph.diagnostics.filter((issue) => issue.noteId === id),
  };
}

async function applyAutoIdDefaults(
  vault: FileSystemVault,
  databaseId: string,
  noteId: string,
  clock: () => string,
): Promise<void> {
  let schema;
  try {
    schema = await vault.readDatabase(databaseId);
  } catch {
    return;
  }
  const autoProps = schema.properties.filter((prop) => prop.type === 'text' && prop.autoId !== undefined);
  if (autoProps.length === 0) return;

  const snapshot = await vault.databaseRowsSnapshot();
  const notes = snapshot.notes.map((entry) => entry.note);
  let currentRow = await readLocalNoteProperties(vault, noteId);

  for (const prop of autoProps) {
    const existingValues = currentRow.rows.find((row) => row.databaseId === databaseId)?.values ?? {};
    const existing = existingValues[prop.id];
    if (typeof existing === 'string' && existing.trim() !== '') continue;
    const generated = nextAutoIdValue(notes, databaseId, prop);
    if (!generated) continue;
    const updated = await vault.setNoteProperty(
      noteId,
      { databaseId, propertyId: prop.id, value: generated, confirmCreate: true },
      { expectedHash: currentRow.contentHash, now: clock() },
    );
    if (updated.ok) {
      currentRow = await readLocalNoteProperties(vault, noteId);
      const refreshedNote = await vault.readNote(noteId);
      const idx = notes.findIndex((item) => item.id === noteId);
      if (idx >= 0) notes[idx] = refreshedNote;
    }
  }
}

async function setLocalNoteProperty(
  vault: FileSystemVault,
  id: string,
  body: Record<string, unknown>,
  clock: () => string,
): Promise<UiNotePropertiesResponse> {
  const databaseId = requireUuid(body.databaseId, 'databaseId');
  const propertyId = requireUuid(body.propertyId, 'propertyId');
  const baseHash = requireHash(body.baseHash);
  if (body.remove !== undefined && body.remove !== true) throw new ApiError(400, 'INVALID_INPUT', 'remove must be true when clearing a property');
  if (body.remove === true && Object.hasOwn(body, 'value')) throw new ApiError(400, 'INVALID_INPUT', 'Send either value or remove: true, not both');
  if (body.confirmCreate !== undefined && typeof body.confirmCreate !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', 'confirmCreate must be a boolean');
  }

  let result;
  try { result = await vault.setNoteProperty(id, {
    databaseId, propertyId, value: body.value,
    ...(body.remove === true ? { remove: true } : {}),
    ...(body.confirmCreate === undefined ? {} : { confirmCreate: body.confirmCreate }),
  }, { expectedHash: baseHash, now: clock() }); }
  catch (error) { throw toStaleApiError(error, 'updating structured data'); }
  if (!result.ok) {
    if ('confirmationRequired' in result) {
      throw new ApiError(
        409,
        'CONFIRMATION_REQUIRED',
        'Adding this note to a database creates structured metadata. Retry with confirmCreate: true to confirm.',
      );
    }
    throw new ApiError(
      422,
      'STRUCTURED_DATA_INVALID',
      'Structured data was not changed because the note or requested value has validation issues.',
      { structuredDataIssues: result.issues },
    );
  }

  return readLocalNoteProperties(vault, id);
}

async function listDatabaseRows(
  vault: FileSystemVault,
  databaseId: string,
  expectedSchemaHash?: string,
  watchSnapshots = false,
): Promise<UiDatabaseRowsResponse> {
  if (!isUuidV4(databaseId)) {
    throw new ApiError(400, 'INVALID_INPUT', 'Database ID must be a lowercase UUID v4');
  }

  // One root-locked scan parses notes and schemas once without validating unrelated views or reading attachments.
  const snapshot = watchSnapshots ? await vault.databaseRowsSnapshotForQuery() : await vault.databaseRowsSnapshot();
  const schemaEntry = snapshot.databases.find((entry) => entry.database.id === databaseId);
  if (schemaEntry === undefined) throw new ApiError(404, 'NOT_FOUND', 'Database was not found.');
  const schemaHash = schemaEntry.hash;
  if (expectedSchemaHash !== undefined) {
    if (!/^[0-9a-f]{64}$/.test(expectedSchemaHash)) {
      throw new ApiError(400, 'INVALID_INPUT', 'Schema hash must be a lowercase SHA-256 value.');
    }
    if (expectedSchemaHash !== schemaHash) {
      throw new ApiError(409, 'SCHEMA_CHANGED', 'Database schema changed before rows could be loaded.', { currentHash: schemaHash });
    }
  }

  const schemas = new Map(snapshot.databases.map(({ database }) => [database.id, database]));
  const notes = snapshot.notes.map(({ note }) => note);
  const graph = projectRelations(notes, schemas);
  const hashes = new Map(snapshot.notes.map(({ note, hash }) => [note.id, hash]));
  const rows = notes.flatMap((note) => {
    const row = graph.rows.get(note.id)?.get(databaseId);
    return row ? [{ ...row, title: note.title, updatedAt: note.updatedAt, contentHash: hashes.get(note.id)! }] : [];
  });
  // The relation projection is vault-wide so it can resolve cross-database
  // links. Only expose diagnostics owned by this requested database; issues
  // without a database ID describe malformed namespace data and cannot be
  // attributed to this database's rows.
  const diagnostics = graph.diagnostics.filter((issue) => issue.databaseId === databaseId);

  const relationCandidates: NonNullable<UiDatabaseRowsResponse['relationCandidates']> = {};
  for (const property of schemas.get(databaseId)!.properties) if (property.type === 'relation') {
    relationCandidates[property.relation!.databaseId] = notes.filter((note) => compatibleRelationTarget(graph.rows.get(note.id)?.get(property.relation!.databaseId))).map((note) => ({ id: note.id, title: note.title, path: note.path, status: 'resolved', aliases: note.aliases, tags: note.tags }));
  }
  return { databaseId, schemaHash, rows, diagnostics, relationCandidates };
}

/** Execute only local, declarative actions. Internal action writes intentionally emit no events. */
async function executeAutomationEvent(
  vault: FileSystemVault,
  event: DatabaseAutomationEvent,
  clock: () => string,
  triggerPropertyId?: string,
): Promise<void> {
  const stored = await vault.readDatabaseAutomations();
  const schema = await vault.readDatabase(event.databaseId).catch(() => undefined);
  if (!schema) return;
  const candidates = sortAutomations(stored.automations).filter((automation) => automation.enabled && automation.databaseId === event.databaseId && automation.trigger === event.type &&
    (automation.trigger !== 'property-updated' || automation.triggerPropertyId === triggerPropertyId));
  for (const automation of candidates) {
    let invalidConfiguration: string | undefined;
    try { validateAutomationReferences(automation, schema); }
    catch (error) { invalidConfiguration = error instanceof Error ? error.message : 'Automation references are invalid.'; }
    if (!invalidConfiguration && !matchesAutomation(automation, event)) continue;
    const now = clock();
    const execution: AutomationExecution = {
      id: randomUUID(), eventId: event.id, automationId: automation.id, databaseId: event.databaseId,
      recordId: event.recordId, trigger: event.type, status: 'running', startedAt: now, finishedAt: now, completedActions: 0,
    };
    if (!(await vault.claimAutomationEvent(event.id, execution))) continue;
    let completedActions = 0;
    let failure: string | undefined = invalidConfiguration;
    if (!failure && event.type === 'record-deleted') failure = 'Record was deleted before actions could be applied.';
    else if (!failure) {
      try {
        for (const action of automation.actions) {
          const current = await vault.readNoteWithHash(event.recordId);
          const result = await vault.setNoteProperty(event.recordId, {
            databaseId: event.databaseId, propertyId: action.propertyId,
            ...(action.type === 'clear-property' ? { remove: true } : { value: action.value }),
            confirmCreate: true,
          }, { expectedHash: current.hash, now: clock() });
          if (!result.ok) throw new Error('Property write was rejected by database validation.');
          completedActions += 1;
        }
      } catch (error) { failure = error instanceof Error ? error.message : String(error); }
    }
    await vault.finishAutomationExecution({ ...execution, status: failure ? 'failure' : 'success', finishedAt: clock(), completedActions, ...(failure ? { error: failure.slice(0, 1000) } : {}) });
  }
}

async function createLocalNote(
  vault: FileSystemVault,
  body: Record<string, unknown>,
  clock: () => string,
  backlinkIndex: BacklinkIndex,
  creationId?: string,
): Promise<UiCreateNoteResponse> {
  const title = normalizeTitle(body.title);
  const content = body.body === undefined ? '' : requireString(body.body, 'body');
  if (content.length > MAX_BODY_CHARS) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Note body exceeds ${MAX_BODY_CHARS} characters`);
  }
  const initialTags = body.tags === undefined ? [] : requireStringArray(body.tags, 'tags');
  let tags: string[];
  try { tags = normalizeTagList(initialTags); }
  catch (error) { throw new ApiError(400, 'INVALID_TAG', error instanceof Error ? error.message : 'Invalid initial tags.'); }
  let extraFrontmatter: Record<string, unknown> = {};
  if ('icon' in body) {
    const normalized = normalizePageIcon(body.icon);
    if (!normalized.ok) throw new ApiError(400, 'INVALID_INPUT', normalized.message);
    extraFrontmatter = applyPageIcon(extraFrontmatter, normalized.value);
  }
  const now = clock();
  const id = creationId ?? randomUUID();
  const folder = body.folder === undefined ? 'notes' : requireString(body.folder, 'folder');
  const creationFingerprint = creationId === undefined ? undefined :
    sha256Hex(JSON.stringify([id, title, content, tags, extraFrontmatter, folder]));
  const recoverCreation = async (): Promise<UiCreateNoteResponse | undefined> => {
    if (creationFingerprint === undefined) return undefined;
    let stored;
    try {
      stored = await vault.readNoteWithHash(id);
    } catch (error) {
      if (isStorageError(error) && error.code === 'NOT_FOUND') return undefined;
      throw error;
    }
    if (stored.note.extraFrontmatter.nodus_creation !== creationFingerprint) {
      throw new ApiError(409, 'CONFLICT', 'This creation ID already belongs to a different note or request.');
    }
    backlinkIndex.markDirty();
    return { note: toUiNote(stored.note, stored.hash), replayed: true };
  };
  const existing = await recoverCreation();
  if (existing !== undefined) return existing;

  if (folder !== '' && body.folder !== undefined && !(await vault.listFolders()).includes(folder)) {
    throw new ApiError(404, 'NOT_FOUND', `Folder "${folder}" no longer exists. Refresh the sidebar and try again.`);
  }
  const path = await uniqueNotePath(vault, slugify(title), folder);
  if (creationFingerprint !== undefined) extraFrontmatter.nodus_creation = creationFingerprint;

  const note = { ...createNote({ id, title, path, body: content, now, tags }), extraFrontmatter };
  try {
    await vault.createNote(note);
  } catch (error) {
    // The root lock prevents a second writer from persisting the same ID.
    if (creationId !== undefined && isStorageError(error) && (error.code === 'CONFLICT' || error.code === 'DUPLICATE_ID')) {
      const recovered = await recoverCreation();
      if (recovered !== undefined) return recovered;
    }
    throw error;
  }
  backlinkIndex.markDirty();

  const stored = await vault.readNoteWithHash(id);
  return { note: toUiNote(stored.note, stored.hash) };
}

async function saveLocalNote(
  vault: FileSystemVault,
  id: string,
  body: Record<string, unknown>,
  clock: () => string,
  backlinkIndex: BacklinkIndex,
): Promise<import('./dto.js').UiSaveNoteResponse> {
  const title = normalizeTitle(body.title, false);
  const content = requireString(body.body, 'body');
  if (content.length > MAX_BODY_CHARS) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Note body exceeds ${MAX_BODY_CHARS} characters`);
  }
  const baseHash = requireHash(body.baseHash);

  const current = await vault.readNoteWithHash(id);
  let extraFrontmatter = current.note.extraFrontmatter;
  if ('icon' in body) {
    const normalized = normalizePageIcon(body.icon);
    if (!normalized.ok) {
      throw new ApiError(400, 'INVALID_INPUT', normalized.message);
    }
    extraFrontmatter = applyPageIcon(current.note.extraFrontmatter, normalized.value);
  }

  const updated: Note = {
    ...current.note,
    title,
    body: content,
    updatedAt: clock(),
    extraFrontmatter,
  };

  // A title change used to break every confirmed title-based incoming link.
  // Retain the previous title as an alias only when such links actually exist;
  // this is a metadata addition to the renamed note, not a rewrite of other
  // Markdown files. A vault-wide scan failure must not block the save.
  let preservedLinks: { alias: string; linkCount: number } | undefined;
  const oldTitle = current.note.title;
  if (title !== oldTitle && normalizeLinkText(title) !== normalizeLinkText(oldTitle)) {
    const oldTitleAlias = current.note.aliases.some((alias) => normalizeLinkText(alias) === normalizeLinkText(oldTitle));
    if (!oldTitleAlias) {
      try {
        const linkCount = countIncomingTitleLinks(buildLinkIndex(await vault.snapshotNotes()), id, oldTitle);
        if (linkCount > 0) {
          updated.aliases = [...current.note.aliases, oldTitle];
          preservedLinks = { alias: oldTitle, linkCount };
        }
      } catch {
        // Scanned link preservation is best-effort. The note save remains valid
        // when an unrelated malformed note blocks a whole-vault snapshot.
      }
    }
  }

  try {
    await vault.replaceNote(updated, { expectedHash: baseHash });
  } catch (error) {
    throw toStaleApiError(error, 'saving');
  }
  backlinkIndex.markDirty();

  const stored = await vault.readNoteWithHash(id);
  return {
    note: toUiNote(stored.note, stored.hash),
    ...(preservedLinks === undefined ? {} : { preservedLinks }),
  };
}

/**
 * Explicitly rewrite one broken or ambiguous occurrence. Source bytes are
 * revision-checked, the occurrence is re-verified against its target, and the
 * replacement is pinned to a stable note ID by default so later renames keep
 * working. Only the chosen source note is modified.
 */
async function repairLocalWikiLink(
  vault: FileSystemVault,
  id: string,
  body: Record<string, unknown>,
  clock: () => string,
  backlinkIndex: BacklinkIndex,
): Promise<import('./dto.js').UiRepairWikiLinkResponse> {
  requireAllowedKeys(body, ['baseHash', 'start', 'end', 'target', 'replacementNoteId', 'display', 'pin'], 'link repair request');
  const baseHash = requireHash(body.baseHash);
  const start = requireNonNegativeInteger(body.start, 'start');
  const end = requireNonNegativeInteger(body.end, 'end');
  if (end <= start) throw new ApiError(400, 'INVALID_INPUT', 'end must be greater than start.');
  const target = requireString(body.target, 'target');
  if (target.length > MAX_LINK_TARGET_CHARS) {
    throw new ApiError(400, 'INVALID_INPUT', `target exceeds ${MAX_LINK_TARGET_CHARS} characters`);
  }
  const replacementNoteId = requireUuid(body.replacementNoteId, 'replacementNoteId');
  if (replacementNoteId === id) {
    throw new ApiError(400, 'INVALID_INPUT', 'A note cannot be its own link repair target.');
  }
  if (body.pin !== undefined && typeof body.pin !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', 'pin must be a boolean.');
  }
  const pin = body.pin !== false;
  const display = body.display === undefined ? undefined : requireString(body.display, 'display');

  const current = await vault.readNoteWithHash(id);
  if (current.hash !== baseHash) {
    throw new ApiError(
      409,
      'STALE_WRITE',
      'This note changed on disk after the discovery scan. Reload it before repairing a link.',
      { currentHash: current.hash },
    );
  }
  const notes = await vault.snapshotNotes();
  const replacement = notes.find((note) => note.id === replacementNoteId);
  if (replacement === undefined) {
    throw new ApiError(404, 'NOT_FOUND', 'The selected replacement note no longer exists.');
  }

  const chosen = chooseLinkTarget(replacement, notes, pin);
  const displayOverride = display === undefined && chosen.pinned
    ? sanitizeLinkDisplay(replacement.title)
    : undefined;
  let rewritten;
  try {
    rewritten = rewriteWikiLink(
      current.note.body,
      { start, end, target, ...(display === undefined ? {} : { display }) },
      { target: chosen.target, ...(displayOverride === undefined ? {} : { display: displayOverride }) },
    );
  } catch (error) {
    throw new ApiError(400, 'INVALID_INPUT', error instanceof Error ? error.message : 'The link occurrence could not be rewritten.');
  }

  if (rewritten.body === current.note.body) {
    return { note: toUiNote(current.note, current.hash), changed: false, pinned: chosen.pinned };
  }
  try {
    await vault.replaceNote(
      { ...current.note, body: rewritten.body, updatedAt: clock() },
      { expectedHash: baseHash },
    );
  } catch (error) {
    throw toStaleApiError(error, 'repairing this link');
  }
  backlinkIndex.markDirty();
  const stored = await vault.readNoteWithHash(id);
  return { note: toUiNote(stored.note, stored.hash), changed: true, pinned: chosen.pinned };
}

async function moveLocalNote(
  vault: FileSystemVault,
  id: string,
  body: Record<string, unknown>,
  backlinkIndex: BacklinkIndex,
): Promise<{ note: UiNote }> {
  const path = requireString(body.path, 'path');
  const baseHash = requireHash(body.baseHash);

  let moved: Note;
  try {
    moved = await vault.moveNote(id, path, { expectedHash: baseHash });
  } catch (error) {
    throw toStaleApiError(error, 'renaming');
  }
  backlinkIndex.markDirty();
  const nextRaw = await vault.readNoteWithHash(moved.id);
  return { note: toUiNote(nextRaw.note, nextRaw.hash) };
}

async function deleteLocalNote(
  vault: FileSystemVault,
  id: string,
  body: Record<string, unknown>,
  backlinkIndex: BacklinkIndex,
): Promise<{ deleted: true }> {
  const baseHash = requireHash(body.baseHash);
  try {
    await vault.deleteNote(id, { expectedHash: baseHash });
  } catch (error) {
    throw toStaleApiError(error, 'deleting');
  }
  backlinkIndex.markDirty();
  return { deleted: true };
}

/**
 * Maps the core `STALE_WRITE` failure onto the unchanged HTTP 409 shape the
 * UI already understands, including `currentHash`.
 */
function toStaleApiError(error: unknown, verb: string): unknown {
  if (isStorageError(error) && error.code === 'STALE_WRITE') {
    return new ApiError(
      409,
      'STALE_WRITE',
      `This note changed on disk after you opened it. Reload it before ${verb}.`,
      { currentHash: error.details?.currentHash },
    );
  }
  return error;
}

async function backlinksForNote(rawId: string, index: LinkIndex): Promise<UiBacklinksResponse> {
  if (!isUuidV4(rawId)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
  if (!index.notes.some((note) => note.id === rawId)) throw new ApiError(404, 'NOT_FOUND', 'Note was not found.');
  return {
    backlinks: backlinksByTarget(index).get(rawId) ?? [],
    outgoing: outgoingLinksForNote(index, rawId),
  };
}

async function relationBacklinksForNote(
  rawId: string,
  notes: readonly { id: string }[],
  byTarget: ReadonlyMap<string, import('../database/relations.js').IncomingRelationReference[]>,
): Promise<UiRelationBacklinksResponse> {
  if (!isUuidV4(rawId)) throw new ApiError(400, 'INVALID_INPUT', 'Note ID must be a lowercase UUID v4');
  if (!notes.some((note) => note.id === rawId)) throw new ApiError(404, 'NOT_FOUND', 'Note was not found.');
  return { backlinks: byTarget.get(rawId) ?? [] };
}

async function listDatabases(vault: FileSystemVault): Promise<UiDatabase[]> {
  const summaries = await vault.listDatabases();
  const databases = await Promise.all(summaries.map((summary) => vault.readDatabaseWithHash(summary.id)));
  return databases
    .map(({ database, hash }) => toUiDatabase(database, hash))
    .sort((left, right) => left.name.localeCompare(right.name));
}

async function createLocalDatabase(
  vault: FileSystemVault,
  body: Record<string, unknown>,
): Promise<{ database: UiDatabase }> {
  const database = requireDatabaseInput(body.database);
  await vault.createDatabase(database);
  const saved = await vault.readDatabaseWithHash(database.id);
  return { database: toUiDatabase(saved.database, saved.hash) };
}

async function replaceLocalDatabase(
  vault: FileSystemVault,
  rawId: string,
  body: Record<string, unknown>,
): Promise<{ database: UiDatabase }> {
  const id = requireUuid(rawId, 'database ID');
  const database = requireDatabaseInput(body.database);
  if (database.id !== id) throw new ApiError(400, 'INVALID_INPUT', 'Database ID must match the URL.');
  const baseHash = requireHash(body.baseHash);
  try {
    await vault.replaceDatabase(database, { expectedHash: baseHash });
  } catch (error) {
    throw toDatabaseStaleApiError(error);
  }
  const saved = await vault.readDatabaseWithHash(id);
  return { database: toUiDatabase(saved.database, saved.hash) };
}

async function deleteLocalDatabase(
  vault: FileSystemVault,
  rawId: string,
  body: Record<string, unknown>,
): Promise<{ deleted: true }> {
  const id = requireUuid(rawId, 'database ID');
  requireAllowedKeys(body, ['baseHash'], 'request');
  const baseHash = requireHash(body.baseHash);
  try {
    await vault.deleteDatabase(id, { expectedHash: baseHash });
  } catch (error) {
    throw toDatabaseStaleApiError(error);
  }
  return { deleted: true };
}

async function listDatabaseViews(vault: FileSystemVault, databaseId: string): Promise<UiDatabaseViewsResponse> {
  let database: DatabaseDefinition | undefined;
  let schemaHash: string | undefined;
  const entries = await vault.snapshot();
  const schemaEntry = entries.find((entry) => entry.kind === 'database' && entry.id === databaseId);
  if (schemaEntry !== undefined) {
    database = parseDatabase(schemaEntry.text);
    schemaHash = sha256Hex(schemaEntry.rawBytes ?? Buffer.from(schemaEntry.text, 'utf8'));
  }
  const views = entries.filter((entry) => entry.kind === 'database-view').flatMap((entry) => {
    const view = parseDatabaseView(entry.text);
    return view.databaseId === databaseId ? [{ view, path: entry.path, hash: sha256Hex(entry.rawBytes ?? Buffer.from(entry.text, 'utf8')) }] : [];
  });
  const order = await vault.readDatabaseViewOrder(databaseId);
  const byId = new Map(views.map((item) => [item.view.id, item] as const));
  const ordered = order.viewIds.flatMap((id) => byId.get(id) ?? []);
  const orderedIds = new Set(ordered.map((item) => item.view.id));
  const remaining = views.filter((item) => !orderedIds.has(item.view.id));
  return {
    databaseId,
    ...(schemaHash === undefined ? {} : { schemaHash }),
    views: [...ordered, ...remaining].map(({ view, path, hash }) => ({ view, path, contentHash: hash, diagnostics: diagnoseDatabaseView(view, database) })),
    order: toUiDatabaseViewOrder(order),
  };
}

function toUiDatabaseViewOrder(order: { databaseId: string; viewIds: string[]; revision: number; hash: string | null }): UiDatabaseViewOrder {
  return { databaseId: order.databaseId, viewIds: order.viewIds, revision: order.revision, contentHash: order.hash };
}

async function reorderLocalDatabaseViews(vault: FileSystemVault, databaseId: string, body: Record<string, unknown>): Promise<{ order: UiDatabaseViewOrder }> {
  requireAllowedKeys(body, ['viewIds', 'baseHash'], 'request');
  if (!Array.isArray(body.viewIds)) throw new ApiError(400, 'INVALID_INPUT', 'viewIds must be an array.');
  const viewIds = body.viewIds.map((value, index) => requireUuid(value, `viewIds[${index}]`));
  const expectedHash = body.baseHash === null ? null : requireHash(body.baseHash);
  try {
    return { order: toUiDatabaseViewOrder(await vault.writeDatabaseViewOrder(databaseId, viewIds, { expectedHash })) };
  } catch (error) {
    if (isStorageError(error) && error.code === 'STALE_WRITE') throw toViewStaleApiError(error);
    if (isStorageError(error) && error.code === 'INVALID_INPUT') throw new ApiError(400, 'INVALID_INPUT', error.message);
    throw error;
  }
}

/**
 * Bounded relation picker search. Only records that are valid members of the
 * configured target database are considered, so callers cannot enumerate
 * unrelated vault notes.
 */
async function searchRelationCandidates(
  vault: FileSystemVault,
  databaseId: string,
  propertyId: string,
  query: string,
  limit: number,
): Promise<UiRelationCandidatesResponse> {
  let schema;
  try {
    schema = await vault.readDatabaseWithHash(databaseId);
  } catch (error) {
    if (isStorageError(error) && error.code === 'NOT_FOUND') throw new ApiError(404, 'NOT_FOUND', 'Database was not found.');
    throw error;
  }
  const property = schema.database.properties.find((item) => item.id === propertyId);
  if (property === undefined || property.type !== 'relation' || property.relation === undefined) {
    throw new ApiError(400, 'INVALID_INPUT', 'propertyId must identify a relation property of this database.');
  }
  try {
    await vault.readDatabaseWithHash(property.relation.databaseId);
  } catch (error) {
    if (isStorageError(error) && error.code === 'NOT_FOUND') {
      throw new ApiError(422, 'INVALID_CONFIGURATION', 'The relation target database is missing.');
    }
    throw error;
  }
  const rows = await listDatabaseRows(vault, databaseId);
  const candidates = rows.relationCandidates?.[property.relation.databaseId] ?? [];
  const normalized = query.trim().toLocaleLowerCase();
  const matching = normalized === '' ? candidates : candidates.filter((candidate) =>
    [candidate.title, candidate.path, ...candidate.aliases, ...candidate.tags].some((field) => field.toLocaleLowerCase().includes(normalized)),
  );
  return { candidates: matching.slice(0, limit), truncated: matching.length > limit };
}

async function createLocalDatabaseView(vault: FileSystemVault, databaseId: string, body: Record<string, unknown>): Promise<{ view: UiDatabaseView }> {
  requireAllowedKeys(body, ['view'], 'request');
  const view = requireDatabaseViewInput(body.view);
  if (view.databaseId !== databaseId) throw new ApiError(400, 'INVALID_INPUT', 'Saved view databaseId must match the URL.');
  const schema = await vault.readDatabaseWithHash(databaseId);
  try { validateViewReferences(view, schema.database); }
  catch (error) { throw new ApiError(422, 'INVALID_VIEW_REFERENCES', error instanceof Error ? error.message : 'Saved view references are invalid.'); }
  try { await vault.createDatabaseView(view, { expectedDatabaseHash: schema.hash }); }
  catch (error) { throw toViewStaleApiError(error); }
  const saved = (await vault.listDatabaseViews(databaseId)).find((item) => item.view.id === view.id);
  if (!saved) throw new ApiError(500, 'INTERNAL_ERROR', 'Saved view was written but could not be read back.');
  return { view: { view: saved.view, path: saved.path, contentHash: saved.hash, diagnostics: [] } };
}

async function replaceLocalDatabaseView(vault: FileSystemVault, databaseId: string, viewId: string, body: Record<string, unknown>): Promise<{ view: UiDatabaseView }> {
  requireAllowedKeys(body, ['view', 'baseHash'], 'request');
  const view = requireDatabaseViewInput(body.view);
  if (view.databaseId !== databaseId || view.id !== viewId) throw new ApiError(400, 'INVALID_INPUT', 'Saved view IDs must match the URL.');
  const baseHash = requireHash(body.baseHash);
  const schema = await vault.readDatabaseWithHash(databaseId);
  try { validateViewReferences(view, schema.database); }
  catch (error) { throw new ApiError(422, 'INVALID_VIEW_REFERENCES', error instanceof Error ? error.message : 'Saved view references are invalid.'); }
  try { await vault.replaceDatabaseView(view, { expectedHash: baseHash, expectedDatabaseHash: schema.hash }); }
  catch (error) { throw toViewStaleApiError(error); }
  const saved = (await vault.listDatabaseViews(databaseId)).find((item) => item.view.id === view.id);
  if (!saved) throw new ApiError(500, 'INTERNAL_ERROR', 'Saved view was written but could not be read back.');
  return { view: { view: saved.view, path: saved.path, contentHash: saved.hash, diagnostics: [] } };
}

async function deleteLocalDatabaseView(vault: FileSystemVault, databaseId: string, viewId: string, body: Record<string, unknown>): Promise<{ deleted: true }> {
  requireAllowedKeys(body, ['baseHash'], 'request');
  const baseHash = requireHash(body.baseHash);
  try { await vault.deleteDatabaseView(databaseId, viewId, { expectedHash: baseHash }); }
  catch (error) { throw toViewStaleApiError(error); }
  return { deleted: true };
}

function requireAllowedKeys(value: Record<string, unknown>, allowed: string[], where: string): void {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new ApiError(400, 'INVALID_INPUT', `Unknown field "${extra}" in ${where}.`);
}

function requireTagOperation(value: unknown): TagOperation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError(400, 'INVALID_INPUT', 'operation must be an object.');
  const operation = value as Record<string, unknown>;
  const type = requireString(operation.type, 'operation.type');
  switch (type) {
    case 'add':
    case 'remove':
      requireAllowedKeys(operation, ['type', 'tag'], `${type}-tag operation`);
      return { type, tag: requireString(operation.tag, 'tag') };
    case 'replace':
      requireAllowedKeys(operation, ['type', 'tags'], 'replace-tags operation');
      return { type, tags: requireStringArray(operation.tags, 'tags') };
    default:
      throw new ApiError(400, 'INVALID_INPUT', `Unsupported tag operation "${type}".`);
  }
}

function requireStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new ApiError(400, 'INVALID_INPUT', `${field} must be an array of strings.`);
  return [...value];
}

function requirePropertyCatalogMutation(value: unknown): PropertyCatalogMutation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError(400, 'INVALID_INPUT', 'mutation must be an object.');
  const mutation = value as Record<string, unknown>;
  const type = requireString(mutation.type, 'mutation.type');
  switch (type) {
    case 'create-property':
      requireAllowedKeys(mutation, ['type', 'property'], 'create-property mutation');
      if (typeof mutation.property !== 'object' || mutation.property === null || Array.isArray(mutation.property)) throw new ApiError(400, 'INVALID_INPUT', 'property must be an object.');
      return { type, property: mutation.property as NotePropertyDefinition };
    case 'rename-property':
      requireAllowedKeys(mutation, ['type', 'propertyId', 'name'], 'rename-property mutation');
      return { type, propertyId: requireUuid(mutation.propertyId, 'propertyId'), name: requireString(mutation.name, 'name') };
    case 'add-option':
      requireAllowedKeys(mutation, ['type', 'propertyId', 'option'], 'add-option mutation');
      if (typeof mutation.option !== 'object' || mutation.option === null || Array.isArray(mutation.option)) throw new ApiError(400, 'INVALID_INPUT', 'option must be an object.');
      return { type, propertyId: requireUuid(mutation.propertyId, 'propertyId'), option: mutation.option as PropertyOption };
    case 'rename-option':
      requireAllowedKeys(mutation, ['type', 'propertyId', 'optionId', 'label'], 'rename-option mutation');
      return { type, propertyId: requireUuid(mutation.propertyId, 'propertyId'), optionId: requireUuid(mutation.optionId, 'optionId'), label: requireString(mutation.label, 'label') };
    case 'remove-option':
    case 'delete-property': {
      const allowed = type === 'remove-option'
        ? ['type', 'propertyId', 'optionId', 'confirmUnregisterValues']
        : ['type', 'propertyId', 'confirmUnregisterValues'];
      requireAllowedKeys(mutation, allowed, `${type} mutation`);
      if (mutation.confirmUnregisterValues !== true) throw new ApiError(400, 'INVALID_INPUT', 'confirmUnregisterValues: true is required; note values are preserved but will become unregistered or invalid.');
      if (type === 'remove-option') return { type, propertyId: requireUuid(mutation.propertyId, 'propertyId'), optionId: requireUuid(mutation.optionId, 'optionId'), confirmUnregisterValues: true };
      return { type, propertyId: requireUuid(mutation.propertyId, 'propertyId'), confirmUnregisterValues: true };
    }
    default:
      throw new ApiError(400, 'INVALID_INPUT', `Unsupported property catalog operation "${type}".`);
  }
}

function requireNullableHash(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw new ApiError(400, 'INVALID_INPUT', `${field} must be a lowercase SHA-256 hash or null when no catalog exists.`);
  return value;
}

function toPropertyCatalogStaleApiError(error: unknown): unknown {
  if (isStorageError(error) && error.code === 'STALE_WRITE') {
    return new ApiError(409, 'STALE_WRITE', 'The property catalog changed on disk after it was read. Reload it before saving.', { currentHash: error.details?.currentHash });
  }
  return error;
}

function requireDatabaseViewInput(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError(400, 'INVALID_INPUT', 'view must be an object.');
  try {
    const record = value as Record<string, unknown>;
    const settings = typeof record.settings === 'object' && record.settings !== null ? record.settings as Record<string, unknown> : {};
    const hasV3 = record.type === 'list' || record.type === 'gallery' || 'sorts' in record || ((record.type === 'table' || record.type === 'list') && 'groupPropertyId' in settings) || (record.type === 'calendar' && ('startDatePropertyId' in settings || 'endDatePropertyId' in settings)) || (Array.isArray(record.filters) && record.filters.some((filter) => typeof filter === 'object' && filter !== null && ['is-empty', 'is-not-empty'].includes(String((filter as Record<string, unknown>).operator))));
    const version = 'columnWidths' in settings ? DATABASE_VIEW_VERSION : hasV3 ? 3 : ('type' in record || 'settings' in record) ? 2 : 1;
    const normalized = version >= 3 && !('sorts' in record) ? { ...record, sorts: [record.sort] } : record;
    return parseDatabaseView(JSON.stringify({ format: DATABASE_VIEW_FORMAT, version, ...normalized }));
  }
  catch (error) { throw new ApiError(400, 'INVALID_INPUT', error instanceof Error ? error.message : 'view is invalid.'); }
}

function toViewStaleApiError(error: unknown): unknown {
  if (isStorageError(error) && error.code === 'STALE_WRITE') {
    return new ApiError(409, 'STALE_WRITE', 'The saved view or its database schema changed on disk. Reload before saving.', { currentHash: error.details?.currentHash });
  }
  return error;
}

function requireDatabaseInput(value: unknown): DatabaseDefinition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(400, 'INVALID_INPUT', 'database must be an object.');
  }
  try {
    // The API has historically accepted the definition without the on-disk
    // envelope. Validate it as a complete supported schema before the storage
    // serializer can project it into its canonical representation. Explicit
    // envelope fields are accepted only when they describe a supported version.
    return parseDatabase(JSON.stringify({
      format: DATABASE_FORMAT,
      version: DATABASE_FORMAT_VERSION,
      ...value,
    }));
  } catch (error) {
    throw new ApiError(
      400,
      'INVALID_INPUT',
      error instanceof Error ? error.message : 'database is not a valid supported schema.',
    );
  }
}

function toDatabaseStaleApiError(error: unknown): unknown {
  if (isStorageError(error) && error.code === 'STALE_WRITE') {
    return new ApiError(
      409,
      'STALE_WRITE',
      'This database schema changed on disk after you opened it. Reload it before saving.',
      { currentHash: error.details?.currentHash },
    );
  }
  return error;
}

function toUiDatabase(database: DatabaseDefinition, hash: string): UiDatabase {
  const formulaTypes=inferFormulaPropertyTypes(database.properties);
  return {
    id: database.id,
    name: database.name,
    path: `databases/${database.id}.json`,
    contentHash: hash,
    properties: database.properties.map((property) => ({
      id: property.id,
      name: property.name,
      type: property.type,
      ...(property.relation ? { relation: property.relation } : {}),
      ...(property.rollup ? { rollup: property.rollup } : {}),
      ...(property.formula ? { formula: {expression:property.formula.expression,...(formulaTypes.has(property.id)?{resultType:formulaTypes.get(property.id)}:{})} } : {}),
      ...(property.options === undefined
        ? {}
        : { options: property.options.map((option) => ({ id: option.id, name: option.name })) }),
    })),
  };
}

function toUiNote(note: Note, contentHash: string): UiNote {
  return {
    id: note.id,
    title: note.title,
    path: note.path,
    body: note.body,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    tags: [...note.tags],
    aliases: [...note.aliases],
    metadataKeys: Object.keys(note.extraFrontmatter).sort(),
    icon: readPageIcon(note.extraFrontmatter),
    contentHash,
  };
}

function toUiNoteSummary(note: Note): UiNoteSummary {
  return {
    id: note.id,
    title: note.title,
    path: note.path,
    updatedAt: note.updatedAt,
    aliases: [...note.aliases],
    icon: readPageIcon(note.extraFrontmatter),
  };
}

/**
 * Resolves a backup source directory: allow-list and vault-exclusion checks
 * first (`assertBackupTargetAllowed`, no duplicated path logic), then
 * existence, so a missing directory is a 404 rather than a corruption error.
 */
async function requireBackupSource(dir: string, vault: FileSystemVault): Promise<string> {
  const source = await assertBackupTargetAllowed(dir, vault.root);
  try {
    await stat(source);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ApiError(404, 'NOT_FOUND', 'Backup directory was not found.');
    }
    throw error;
  }
  return source;
}

async function createVaultBackup(
  vault: FileSystemVault,
  body: Record<string, unknown>,
): Promise<BackupReport> {
  const target = await assertBackupTargetAllowed(
    requireString(body.targetDir, 'targetDir'),
    vault.root,
  );
  return createBackup(vault, target);
}

async function createPortableVaultExport(vault: FileSystemVault, body: Record<string, unknown>): Promise<ExportReport> {
  const target = await assertBackupTargetAllowed(requireString(body.targetDir, 'targetDir'), vault.root);
  return exportPortableVault(vault, target);
}

async function validateVaultBackup(
  vault: FileSystemVault,
  body: Record<string, unknown>,
): Promise<{ manifest: BackupManifest; counts: { notes: number; databases: number; databaseViews: number; databaseViewOrders?: number; attachments?: number; propertyCatalog?: number; automationFiles?: number; templateFiles?: number } }> {
  const source = await requireBackupSource(requireString(body.dir, 'dir'), vault);
  const validation = await validateBackup(source);
  return {
    manifest: validation.manifest,
    counts: { notes: validation.notes.length, databases: validation.databases.length, databaseViews: validation.databaseViews.length,
      ...(validation.databaseViewOrders === undefined ? {} : { databaseViewOrders: validation.databaseViewOrders.length }),
      ...(validation.entries.some((entry) => entry.kind === 'attachment') ? { attachments: validation.entries.filter((entry) => entry.kind === 'attachment').length } : {}),
      ...(validation.propertyCatalog === undefined ? {} : { propertyCatalog: 1 }),
      ...(validation.entries.some((entry) => entry.kind === 'automation-definitions' || entry.kind === 'automation-history') ? { automationFiles: validation.entries.filter((entry) => entry.kind === 'automation-definitions' || entry.kind === 'automation-history').length } : {}),
      ...(validation.entries.some((entry) => entry.kind === 'template-catalog') ? { templateFiles: 1 } : {}) },
  };
}

async function previewVaultRestore(
  vault: FileSystemVault,
  body: Record<string, unknown>,
): Promise<RestorePreview> {
  const source = await requireBackupSource(requireString(body.dir, 'dir'), vault);
  return previewRestore(source, vault);
}

async function restoreVaultBackup(
  vault: FileSystemVault,
  body: Record<string, unknown>,
): Promise<ImportReport> {
  if ('destination' in body) {
    throw new ApiError(
      400,
      'INVALID_INPUT',
      'destination is not accepted; restores target the active vault',
    );
  }
  const overwrite = body.overwrite;
  if (overwrite !== undefined && typeof overwrite !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', 'overwrite must be a boolean');
  }
  const source = await requireBackupSource(requireString(body.dir, 'dir'), vault);
  return restoreBackup(source, vault.root, { overwrite: overwrite === true });
}

async function uniqueNotePath(vault: FileSystemVault, slug: string, folder = 'notes'): Promise<string> {
  const notes = await vault.listNotes();
  const existing = new Set(notes.map((note) => foldPath(note.path)));
  for (let index = 1; index < 10_000; index += 1) {
    const suffix = index === 1 ? '' : `-${index}`;
    const path = folder ? `${folder}/${slug}${suffix}.md` : `${slug}${suffix}.md`;
    if (!existing.has(foldPath(path))) return path;
  }
  throw new ApiError(409, 'CONFLICT', 'Could not find a free note path');
}

function normalizeTitle(value: unknown, allowDefault = true): string {
  if (value === undefined && allowDefault) return 'Untitled note';
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'title must be a string');
  }
  const title = value.trim();
  if (title === '') {
    if (allowDefault) return 'Untitled note';
    throw new ApiError(400, 'INVALID_INPUT', 'title must not be empty');
  }
  if (title.length > MAX_TITLE_CHARS) {
    throw new ApiError(400, 'INVALID_INPUT', `title exceeds ${MAX_TITLE_CHARS} characters`);
  }
  return title;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', `${field} must be a string`);
  }
  return value;
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', `${field} must be a boolean`);
  }
  return value;
}

function requireNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ApiError(400, 'INVALID_INPUT', `${field} must be a non-negative integer`);
  }
  return value;
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isUuidV4(value)) {
    throw new ApiError(400, 'INVALID_INPUT', `${field} must be a lowercase UUID v4`);
  }
  return value;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function requireHash(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new ApiError(400, 'INVALID_INPUT', 'baseHash must be a lowercase SHA-256 hex digest');
  }
  return value;
}

function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'note';
}

function foldPath(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

/**
 * Allowed roots for POST /api/vault/open, from `NODUS_VAULT_ROOTS`
 * (path-delimiter separated). When unset, the only root is the parent
 * directory of the current vault; the user's home directory is NOT allowed
 * unless listed. Roots are resolved with realpath, so symlinks inside the
 * environment are followed, and symlink escapes are rejected by containment.
 */
async function allowedVaultRoots(currentVaultPath: string): Promise<string[]> {
  const raw = process.env.NODUS_VAULT_ROOTS;
  const entries =
    raw === undefined || raw.trim() === ''
      ? [dirname(currentVaultPath)]
      : raw
          .split(delimiter)
          .map((entry) => entry.trim())
          .filter((entry) => entry !== '');

  const roots: string[] = [];
  for (const entry of entries) {
    try {
      roots.push(await realpath(resolve(entry)));
    } catch {
      // A root that no longer exists cannot admit anything; skip it.
    }
  }
  return roots;
}

function isWithin(root: string, target: string): boolean {
  const sameCase = process.platform === 'win32';
  const normalizedRoot = sameCase ? root.toLowerCase() : root;
  const normalizedTarget = sameCase ? target.toLowerCase() : target;
  const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`;
  return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(prefix);
}

/**
 * Rejects vault paths outside the allow-list. The target is resolved with
 * realpath first, so a symlink pointing outside the roots cannot pass.
 */
async function assertVaultAllowed(selected: string, currentVaultPath: string): Promise<void> {
  let real: string;
  try {
    real = await realpath(resolve(selected));
  } catch {
    throw new ApiError(400, 'INVALID_VAULT', 'The selected folder does not exist.');
  }

  const roots = await allowedVaultRoots(currentVaultPath);
  if (!roots.some((root) => isWithin(root, real))) {
    throw new ApiError(
      403,
      'VAULT_NOT_ALLOWED',
      `The folder "${selected}" is outside the allowed vault roots. Set NODUS_VAULT_ROOTS (a path-delimiter separated list) to allow more roots.`,
      { allowedRoots: roots },
    );
  }
}

/**
 * Allowed roots for backup and export destinations, from `NODUS_BACKUP_ROOTS`
 * (path-delimiter separated). When unset or empty, the only allowed root is
 * the parent directory of the current vault — the same default as
 * `NODUS_VAULT_ROOTS`. Roots are resolved with realpath; a root that no longer
 * exists cannot admit anything and is skipped.
 */
async function allowedBackupRoots(currentVaultPath: string): Promise<string[]> {
  const raw = process.env.NODUS_BACKUP_ROOTS;
  const entries =
    raw === undefined || raw.trim() === ''
      ? [dirname(resolve(currentVaultPath))]
      : raw
          .split(delimiter)
          .map((entry) => entry.trim())
          .filter((entry) => entry !== '');

  const roots: string[] = [];
  for (const entry of entries) {
    try {
      roots.push(await realpath(resolve(entry)));
    } catch {
      continue;
    }
  }
  return roots;
}

/**
 * Validates a backup or export destination for the active vault, mirroring
 * `assertVaultAllowed`. Rules, in order:
 *
 * 1. The path must be absolute.
 * 2. It must be outside the active vault. Containment uses realpath on the
 *    nearest existing ancestor, so a symlinked parent resolving into the
 *    vault is rejected.
 * 3. It must be inside a `NODUS_BACKUP_ROOTS` root (see
 *    `allowedBackupRoots` for the default), with the same realpath handling,
 *    so a symlinked parent that escapes the roots cannot admit a new
 *    directory outside them.
 * 4. If the destination already exists, it must be a directory.
 *
 * Nonexistent destinations are allowed; backups are created by the storage
 * layer. Returns the resolved destination.
 */
export async function assertBackupTargetAllowed(
  selected: string,
  activeVaultPath: string,
): Promise<string> {
  if (!isAbsolute(selected)) {
    throw new ApiError(400, 'INVALID_INPUT', 'Backup target must be an absolute path.');
  }
  const target = resolve(selected);

  if (await isInsideRoot(activeVaultPath, target)) {
    throw new ApiError(400, 'INVALID_INPUT', 'Backup target must be outside the vault.');
  }

  const roots = await allowedBackupRoots(activeVaultPath);
  let allowed = false;
  for (const root of roots) {
    if (await isInsideRoot(root, target)) {
      allowed = true;
      break;
    }
  }
  if (!allowed) {
    throw new ApiError(
      403,
      'BACKUP_TARGET_NOT_ALLOWED',
      'The backup target is outside the allowed backup roots. Set NODUS_BACKUP_ROOTS (a path-delimiter separated list) to allow more roots.',
      { allowedRoots: roots },
    );
  }

  try {
    const info = await stat(target);
    if (!info.isDirectory()) {
      throw new ApiError(400, 'INVALID_INPUT', 'Backup target exists and is not a directory.');
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOTDIR') {
      throw new ApiError(400, 'INVALID_INPUT', 'Backup target path traverses a file, not a directory.');
    }
    if (code !== 'ENOENT') throw error;
  }

  return target;
}

/** Origins the local UI is served from in dev (5173) and preview (4173). */
const DEFAULT_ALLOWED_ORIGINS = [
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
];

function allowedOrigins(): string[] {
  const override = process.env.NODUS_ALLOWED_ORIGINS;
  if (override === undefined || override.trim() === '') return DEFAULT_ALLOWED_ORIGINS;
  const parsed = override
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_ORIGINS;
}

function checkOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (origin === undefined) return;
  if (!allowedOrigins().includes(origin)) {
    throw new ApiError(403, 'FORBIDDEN', 'This local API only accepts requests from the local UI');
  }
}

/**
 * Rejects requests whose `Host` header is not a loopback hostname. This blocks
 * DNS rebinding, where a browser resolves an attacker-controlled domain to
 * `127.0.0.1` and sends `Host: attacker.example:<port>` with no `Origin` header
 * (same-origin from the browser's perspective), which `checkOrigin` alone would
 * let through.
 */
function checkHost(req: IncomingMessage): void {
  const host = req.headers.host;
  if (typeof host !== 'string' || host.trim() === '') {
    throw new ApiError(403, 'FORBIDDEN', 'Missing Host header.');
  }
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    throw new ApiError(403, 'FORBIDDEN', 'Invalid Host header.');
  }
  if (!isLoopbackHostname(hostname)) {
    throw new ApiError(403, 'FORBIDDEN', 'This local API only accepts requests addressed to localhost.');
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

/** Returns the normalized origin of a Supabase URL, or null when it is invalid. */
function supabaseUrlOrigin(rawUrl: string): string | null {
  try {
    return new URL(rawUrl.trim().replace(/\/+$/, '')).origin;
  } catch {
    return null;
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = req.headers['content-type'] ?? '';
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/json')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Request body must be application/json');
  }

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > MAX_BODY_BYTES) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    }
    chunks.push(buffer);
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid UTF-8 text');
  }
  if (text.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new ApiError(400, 'INVALID_JSON', 'Request body must be a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
}

async function readBinary(req: IncomingMessage, limit: number): Promise<Buffer> {
  const contentType = req.headers['content-type'] ?? '';
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/octet-stream')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Attachment body must be application/octet-stream.');
  }
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Attachment exceeds the 10 MiB upload limit.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Attachment exceeds the 10 MiB upload limit.');
    }
    chunks.push(buffer);
  }
  if (size === 0) throw new ApiError(400, 'INVALID_INPUT', 'Attachment is empty.');
  return Buffer.concat(chunks, size);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, error: unknown): void {
  if (res.writableEnded) return;

  if (error instanceof ApiError) {
    const body: UiApiErrorBody = {
      error: {
        code: error.code,
        message: error.message,
        ...(typeof error.details?.currentHash === 'string'
          ? { currentHash: error.details.currentHash }
          : {}),
        ...(Array.isArray(error.details?.structuredDataIssues)
          ? {
              structuredDataIssues:
                error.details.structuredDataIssues as UiApiErrorBody['error']['structuredDataIssues'],
            }
          : {}),
      },
    };
    sendJson(res, error.status, body);
    return;
  }

  if (isStorageError(error)) {
    sendJson(res, storageStatus(error.code), storageErrorBody(error));
    return;
  }

  console.error('[nodus-ui] Local API failure:', error instanceof Error ? error.message : error);
  sendJson(res, 500, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'The local vault operation failed. Check the terminal for details.',
    },
  } satisfies UiApiErrorBody);
}

/**
 * Builds the storage-error response body. Exported so the exact wire shape —
 * `code` and `message` plus additive detail keys, never anything else — is
 * unit-testable. `PARTIAL_WRITE` carries `details.paths` (files already
 * written); backup/content validation carries `details.issues`.
 */
export function storageErrorBody(error: {
  code: string;
  message: string;
  path?: string;
  details?: { paths?: string[]; issues?: string[] };
}): UiApiErrorBody {
  const paths = error.details?.paths ?? (error.path === undefined ? undefined : [error.path]);
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(paths === undefined ? {} : { paths }),
      ...(error.details?.issues === undefined ? {} : { issues: error.details.issues }),
    },
  };
}

/**
 * HTTP status for a storage error code. `CORRUPT_BACKUP` and
 * `UNSUPPORTED_VERSION` are unprocessable content (422); `PARTIAL_WRITE` is a
 * failed server-side operation (500) whose body names the written paths.
 */
export function storageStatus(code: string): number {
  switch (code) {
    case 'NOT_FOUND':
      return 404;
    case 'CONFLICT':
    case 'DUPLICATE_ID':
    case 'STALE_WRITE':
    case 'STALE_PREVIEW':
    case 'PREVIEW_EXPIRED':
      return 409;
    case 'UNSAFE_PATH':
    case 'INVALID_INPUT':
      return 400;
    case 'INVALID_CONTENT':
    case 'UNSUPPORTED_VERSION':
    case 'CORRUPT_BACKUP':
      return 422;
    case 'PARTIAL_WRITE':
      return 500;
    default:
      return 500;
  }
}


function classifyVaultFileChange(filename: string | null, event: string): UiVaultChangeScope | null {
  if (filename === null) return 'all';
  const normalized = filename.replaceAll('\\', '/').trim();
  if (normalized === '') return 'all';
  const lower = normalized.toLowerCase();
  if (lower.endsWith('.md')) return 'notes';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'htmlDocuments';
  if (lower.startsWith('databases/') && lower.endsWith('.json')) return 'databases';
  if (event === 'rename' && !normalized.split('/').pop()?.includes('.')) return 'all';
  return null;
}

function parseBoundedInteger(value: string | null, fallback: number, min: number, max: number, field: string): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ApiError(400, 'INVALID_INPUT', `${field} must be an integer from ${min} to ${max}.`);
  }
  return parsed;
}
