import { CopyOperationJournal, type CopyOperationPlan } from './copy-operation-journal.js';
import { assertNoUnresolvedPublicationEvidence } from './copy-publication-execution.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { lstat, mkdir, readFile, readdir, realpath, unlink, rmdir, rm } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import type {
  AutomationStore,
  DatabaseStore,
  DatabaseSummary,
  DatabaseViewOrder,
  DatabaseViewOrderFileSnapshot,
  DatabaseViewWriteOptions,
  FolderImpact,
  ImportOptions,
  ImportPlan,
  ImportReport,
  NoteStore,
  NoteSummary,
  StorageHealth,
  StorageIssue,
  VaultEntry,
  VaultAttachment,
  PropertyCatalogSnapshot,
  PropertyCatalogFile,
  PortableExportSnapshot,
  NotePropertyWrite,
  VaultStorage,
  TemplateStore,
} from '../contracts.js';
import type { NodusTemplate } from '../../database/templates.js';
import { parseTemplates, serializeTemplates } from '../../database/templates.js';
import type { AutomationExecution, DatabaseAutomation } from '../../database/automations.js';
import { AUTOMATION_HISTORY_LIMIT, parseAutomationHistory, parseAutomations, serializeAutomations, validateAutomationReferences } from '../../database/automations.js';
import type { DatabaseDefinition } from '../../database/schema.js';
import { parseDatabase, serializeDatabase } from '../../database/schema.js';
import { parseDatabaseView, serializeDatabaseView, validateViewReferences, type DatabaseView } from '../../database/database-view.js';
import { parseDatabaseViewOrder, resolveDatabaseViewOrder, serializeDatabaseViewOrder } from '../../database/database-view-order.js';
import { resolveLink } from '../../links/wikilink.js';
import { compareResolverStability } from '../../links/resolver-stability.js';
import { addNoteDatabaseMembership, setNotePropertyValue, setNotePropertyValuesAtomically, type SetNotePropertyInput, type SetNotePropertyResult } from '../../database/note-properties.js';
import { configurationIssues, projectRelations, relationWriteIssue } from '../../database/relations.js';
import {
  mutatePropertyCatalog as applyPropertyCatalogMutation,
  parsePropertyCatalog,
  PROPERTY_CATALOG_PATH,
  serializePropertyCatalog,
  validateNotePropertyValue,
  type NotePropertyValue,
  type PropertyCatalogMutation as PropertyCatalogMutationContract,
} from '../../properties/catalog.js';
import { isUuidV4 } from '../../domain/ids.js';
import type { Note } from '../../domain/note.js';
import { buildNoteCopyModel } from '../../domain/note-copy.js';
import { addTag, normalizeTagList, removeTag, TagValidationError, type TagOperation } from '../../domain/tags.js';
import { NOTE_FORMAT_VERSION, validateNote } from '../../domain/note.js';
import { validateNotePath } from '../../domain/paths.js';
import { parseNote, serializeNote } from '../../format/note-format.js';
import { StorageError, storageFailure, wrapContentError, wrapInputError } from '../errors.js';
import type { ConditionalWriteOptions } from '../contracts.js';
import { linkFileAtomicExclusive, writeFileAtomic, writeFileAtomicExclusive } from './atomic.js';
import { databasePath, DATABASE_VIEW_ORDER_DIR, databaseViewOrderPath, databaseViewPath, DATABASE_AUTOMATIONS_PATH, DATABASE_AUTOMATION_HISTORY_PATH, TEMPLATE_CATALOG_DIR, TEMPLATE_CATALOG_PATH, TEMPLATE_APPLY_TRANSACTION_PREFIX, IMPORT_TRANSACTION_DIR, TEMP_PREFIX, MERGED_PUBLICATION_PREFIX, isReservedNotePath } from './layout.js';
import { withVaultRootLock } from './root-lock.js';
import { assertInsideRoot, assertNotSymlink, pathExists, resolveInsideRoot } from './safe-path.js';
import { boundedEntries, isManagedAttachmentDirectory, walkVault, type TraversalBudget, type WalkEntry } from './scan.js';
import { attachmentPathId, createAttachmentPath, markdownReferencesAttachment, validateAttachmentBytes, ATTACHMENT_MAX_BYTES, ATTACHMENTS_DIR } from './attachments.js';
import { createVaultFolder, deleteVaultFolder, inspectVaultFolder, listVaultFolders, moveVaultFolder } from './folders.js';
import { SnapshotReconciler, type SnapshotReconciler as SnapshotReconcilerType, type SnapshotReconcilerOptions } from './snapshot-reconciler.js';
import { fingerprintPlan, fingerprintResourceInventory, fingerprintSnapshot } from '../portable/fingerprints.js';
import { validateImportResourceDecisions, type ImportConflictDecision, type ImportPreviewBinding } from '../portable/preview-session.js';
import { planImport, selectImportPlan } from '../portable/import.js';

interface ParsedNote {
  note: Note;
  text: string;
  /** Raw file bytes the note was parsed from; source of the SHA-256 token. */
  bytes: Buffer;
}

interface CopyPreviewBudget extends TraversalBudget {
  readonly deadline: number;
}

interface CopyPreviewBinding {
  readonly sourceId: string;
  readonly destination: string;
  readonly digest: string;
  readonly copyId: string;
  readonly instant: string;
  readonly expires: number;
}

interface CopyPreviewNote {
  readonly note: Note;
  readonly rawSha256: string;
}

interface ParsedDatabase {
  database: DatabaseDefinition;
  text: string;
  bytes: Buffer;
}

interface ParsedDatabaseView { view: DatabaseView; text: string; bytes: Buffer; path: string }

interface TemplateApplyTransactionFile {
  path: string;
  stagedName: string;
  sha256: string;
}

interface TemplateApplyTransactionManifest {
  format: 'nodus-template-apply-transaction';
  version: 1;
  state: 'prepared' | 'committed';
  sourceTemplateId: string;
  databaseId: string;
  files: TemplateApplyTransactionFile[];
}

interface ImportTransactionFile {
  kind: string;
  id: string;
  path: string;
  decision: 'add' | 'replace';
  sourceSha256: string;
  size: number;
  stagedName: string;
  destinationSha256: string | null;
  backupName?: string;
  publication: 'staged' | 'published' | 'restored' | 'pending';
  publishedDev?: string;
  publishedIno?: string;
  replacementTempName?: string;
}

interface ImportTransactionFolder {
  path: string;
  state: 'pending' | 'created' | 'retained' | 'removed';
  dev?: string;
  ino?: string;
}

interface ImportTransactionJournal {
  format: 'nodus-import-transaction';
  version: 1;
  operationId: string;
  state: 'staging' | 'staged' | 'publishing' | 'committed' | 'rolled-back' | 'recovery-required';
  sourceFingerprint: string;
  destinationFingerprint: string;
  startedAt: string;
  updatedAt: string;
  files: ImportTransactionFile[];
  decisions: ImportConflictDecision[];
  folders: ImportTransactionFolder[];
  baselineResources?: Array<{ kind: string; id: string; path: string; bytes: number; sha256: string }>;
  baselineFolders?: string[];
  baselineExcluded?: Array<{ path: string; reason: string }>;
  failure?: { code: string; message: string };
}

export interface DatabaseRowsVaultSnapshot {
  notes: Array<{ note: Note; hash: string }>;
  databases: Array<{ database: DatabaseDefinition; hash: string }>;
}

export interface DatabaseRowsSnapshotMetrics {
  durationMs: number;
  filesRead: number;
  bytesRead: number;
  noteFilesRead: number;
  databaseFilesRead: number;
}

const NOTE_NOT_FOUND = (id: string) =>
  new StorageError('NOT_FOUND', `Note "${id}" was not found`, { details: { ids: [id] } });

const DATABASE_NOT_FOUND = (id: string) =>
  new StorageError('NOT_FOUND', `Database "${id}" was not found`, { details: { ids: [id] } });

const AUTOMATION_DEFINITIONS_FILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const AUTOMATION_HISTORY_FILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';

function staleWrite(path: string, currentHash?: string): StorageError {
  return new StorageError(
    'STALE_WRITE',
    `File "${path}" changed on disk after the caller read it${currentHash ? ` (current SHA-256: ${currentHash})` : ' or no longer exists'}; no write occurred`,
    { path, details: { paths: [path], ...(currentHash === undefined ? {} : { currentHash }) } },
  );
}

/** SHA-256 of raw file bytes, as lowercase hex. */
export function sha256Hex(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Capability valid only for the duration of withSyncWrite. */
export type SyncWriteSession = Pick<FileSystemVault,
  'createNote' | 'replaceNote' | 'relocateNote' | 'deleteNote' |
  'createDatabase' | 'replaceDatabase' | 'deleteDatabase'> & {
    publishReviewedDocument(kind: 'note' | 'database', target: ReviewedDocument,
      beforePublish: (evidence: PublicationIdentity) => Promise<void>, stagingPath?: string): Promise<void>;
  };

export interface ReviewedDocument {
  id: string;
  path: string;
  content: string;
  contentHash: string;
}

export interface PublicationIdentity {
  dev: string;
  ino: string;
  stagingPath: string;
}

interface ReviewedPublication {
  text: string;
  beforePublish: (temporaryPath: string) => Promise<void>;
  stagingPath?: string;
  temporaryPrefix: string;
}

/**
 * Filesystem-backed Markdown vault.
 *
 * Notes live at their Phase 1 relative paths; database definitions live at
 * `databases/<id>.json`. All writes go through a temporary sibling and a rename.
 */
export class FileSystemVault implements VaultStorage, NoteStore, DatabaseStore {
  readonly root: string;
  // Derived note-only snapshots never participate in authoritative reads or writes.
  private noteSnapshot = new Map<string, { hash: string; note: Note }>();
  private databaseRowsCache?: { manifest: string; snapshot: DatabaseRowsVaultSnapshot };
  private databaseSnapshotReconciler?: SnapshotReconcilerType<DatabaseRowsVaultSnapshot>;
  private lastDatabaseRowsMetrics?: DatabaseRowsSnapshotMetrics;
  private disposed = false;
  // Preview capabilities are private to this vault instance and never persisted.
  #copyPreviews = new Map<string, CopyPreviewBinding>();

  private constructor(root: string) {
    this.root = root;
  }

  /** Release derived in-memory state when the owning API server shuts down. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.#copyPreviews.clear();
    this.noteSnapshot.clear();
    this.databaseRowsCache = undefined;
    this.databaseSnapshotReconciler?.dispose();
    this.databaseSnapshotReconciler = undefined;
  }

  /** Opens (and creates) a vault directory. */
  static async open(root: string): Promise<FileSystemVault> {
    const absolute = resolve(root);
    await mkdir(absolute, { recursive: true });
    const realRoot = await realpath(absolute);
    return new FileSystemVault(realRoot);
  }

  /** Read-only copy preview. Its token is private to this vault instance and expires after five minutes. */
  async previewNoteCopy(sourceId: string, destinationPath: string) {
    if (arguments.length !== 2 || typeof sourceId !== 'string' || !isUuidV4(sourceId) || typeof destinationPath !== 'string') {
      throw new StorageError('INVALID_INPUT', 'Supply a valid source ID and destination path.');
    }
    return withVaultRootLock(this.root, async () => {
      this.assertCopyPreviewLive();
      const startedAt = performance.now();
      const budget = this.createCopyPreviewBudget(startedAt + 10_000);
      const wallNow = Date.now();
      for (const [token, binding] of this.#copyPreviews) {
        if (binding.expires <= startedAt) this.#copyPreviews.delete(token);
      }
      if (this.#copyPreviews.size >= 16) throw new StorageError('CONFLICT', 'Too many live copy previews.');

      await this.assertTransferAdmissionUnlocked();
      const copyId = randomUUID();
      const instant = new Date(wallNow).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const evidence = await this.inspectCopyPreviewUnlocked(sourceId, destinationPath, copyId, instant, budget);
      this.assertCopyPreviewLive();
      const expires = startedAt + 5 * 60_000;
      if (performance.now() >= expires) throw new StorageError('CONFLICT', 'Copy preview expired during capture.');

      const token = randomBytes(32).toString('hex');
      this.#copyPreviews.set(token, { sourceId, destination: destinationPath, digest: evidence.digest, copyId, instant, expires });
      return {
        token,
        expiresAt: new Date(wallNow + 5 * 60_000).toISOString(),
        intent: structuredClone(evidence.model),
        outgoing: structuredClone(evidence.outgoing),
      };
    });
  }

  async confirmNoteCopy(token: string) {
    return withVaultRootLock(this.root, async () => {
      this.assertCopyPreviewLive();
      const binding = this.#copyPreviews.get(token);
      if (!binding) throw new StorageError('CONFLICT', 'Copy preview is missing or consumed.');
      this.#copyPreviews.delete(token);
      await this.assertTransferAdmissionUnlocked();
      if (performance.now() >= binding.expires) throw new StorageError('CONFLICT', 'Copy preview expired.');
      const evidence = await this.inspectCopyPreviewUnlocked(binding.sourceId, binding.destination, binding.copyId, binding.instant);
      if (evidence.digest !== binding.digest || performance.now() >= binding.expires) {
        throw new StorageError('CONFLICT', 'Copy preview is stale.');
      }
      const prepared = await new CopyOperationJournal(this.root).prepare({
        previewTokenSha256: sha256Hex(token), previewBindingSha256: binding.digest,
        snapshotSha256: evidence.digest, confirmedAt: new Date().toISOString(),
        source: { ...evidence.source, createdAt: evidence.model.provenance.sourceCreatedAt, updatedAt: evidence.model.provenance.sourceUpdatedAt },
        destination: { path: binding.destination, collisionKey: foldPath(binding.destination) },
        copy: {
          id: binding.copyId, instant: binding.instant, serializedSha256: evidence.copyContentSha256,
          serializedBytes: evidence.copyContentBytes, noteFormatVersion: NOTE_FORMAT_VERSION,
        },
        resolverProjectionSha256: evidence.resolverProjectionSha256,
      });
      return { ...prepared, validated: true as const, published: false as const };
    });
  }

  async listCopyOperations() {
    return withVaultRootLock(this.root, () => new CopyOperationJournal(this.root).list());
  }

  private async verifyPreparedCopyUnlocked(plan: CopyOperationPlan): Promise<boolean> {
    const evidence = await this.inspectCopyPreviewUnlocked(plan.source.id, plan.destination.path, plan.copy.id, plan.copy.instant);
    return evidence.digest === plan.snapshotSha256 && evidence.source.rawSha256 === plan.source.rawSha256
      && evidence.copyContentSha256 === plan.copy.serializedSha256
      && evidence.resolverProjectionSha256 === plan.resolverProjectionSha256;
  }

  async recoverCopyOperations(): Promise<import('../contracts.js').CopyOperationRecoveryReport> {
    return withVaultRootLock(this.root, async () => {
      await this.assertImportTransactionsSnapshotSafe();
      await assertNoUnresolvedPublicationEvidence(this.root);
      const report = await new CopyOperationJournal(this.root).recover((plan) => this.verifyPreparedCopyUnlocked(plan));
      return { ...report, operations: await new CopyOperationJournal(this.root).list() };
    });
  }

  async cancelPreparedCopyOperation(operationId: string) {
    return withVaultRootLock(this.root, async () => {
      await this.assertImportTransactionsSnapshotSafe();
      await assertNoUnresolvedPublicationEvidence(this.root);
      return new CopyOperationJournal(this.root).cancel(operationId, async (plan) => {
        // The Prepared chain has no publication step. Revalidate the reviewed
        // inventory to rule out a destination that appeared outside that chain.
        try { return await this.verifyPreparedCopyUnlocked(plan); } catch { return false; }
      });
    });
  }

  async assertNoUnresolvedCopyOperations(): Promise<void> {
    return withVaultRootLock(this.root, () => new CopyOperationJournal(this.root).assertNoUnresolved());
  }

  async assertNoUnresolvedOperations(): Promise<void> {
    return withVaultRootLock(this.root, () => this.assertTransferAdmissionUnlocked());
  }

  private async assertTransferAdmissionUnlocked(allowedImportOperationId?: string): Promise<void> {
    await this.assertImportTransactionsSnapshotSafe(allowedImportOperationId);
    await new CopyOperationJournal(this.root).assertNoUnresolved();
    // Phase 19 M6.2: interrupted or unreadable publication staging/receipt
    // evidence must also block transfers until a human reviews it.
    await assertNoUnresolvedPublicationEvidence(this.root);
  }

  private createCopyPreviewBudget(deadline: number): CopyPreviewBudget {
    const check = () => {
      this.assertCopyPreviewLive();
      if (performance.now() >= deadline) {
        throw new StorageError('CONFLICT', 'Copy snapshot capture exceeded its cooperative time budget.');
      }
    };
    return { count: 0, max: 50_000, check, deadline };
  }

  private assertCopyPreviewLive(): void {
    if (this.disposed) throw new StorageError('CONFLICT', 'Vault is disposed.');
  }

  /** Caller holds the root lock. Capture twice and retain parsed notes only from the second pass. */
  private async inspectCopyPreviewUnlocked(
    sourceId: string,
    destination: string,
    copyId: string,
    instant: string,
    budget = this.createCopyPreviewBudget(performance.now() + 10_000),
  ) {
    const checkBudget = () => {
      this.assertCopyPreviewLive();
      if (performance.now() >= budget.deadline) {
        throw new StorageError('CONFLICT', 'Copy snapshot capture exceeded its cooperative time budget.');
      }
    };
    const validateDestination = async () => {
      checkBudget();
      const absolute = await this.validateNoteTarget(destination, budget);
      if (await pathExists(absolute)) throw new StorageError('CONFLICT', 'Copy destination already exists.', { path: destination });
      let parent = this.root;
      for (const segment of destination.split('/')) {
        checkBudget();
        let children;
        try {
          children = await boundedEntries(parent, budget);
        } catch (error) {
          if (isMissing(error)) break;
          throw error;
        }
        const key = (name: string) => name.normalize('NFC').toLowerCase();
        const matches = children.filter((entry) => key(entry.name) === key(segment));
        if (matches.some((entry) => entry.name !== segment) || (parent === dirname(absolute) && matches.length > 0)) {
          throw new StorageError('CONFLICT', 'Copy destination has a case or normalization collision.', { path: destination });
        }
        parent = join(parent, segment);
      }
      checkBudget();
    };

    await validateDestination();
    const capture = async (retainNotes: boolean): Promise<{ digest: string; notes?: CopyPreviewNote[] }> => {
      checkBudget();
      const inventory = await walkVault(this.root, { budget, maxDepth: 64 });
      if (inventory.issues.length > 0) {
        throw new StorageError('INVALID_CONTENT', 'Incomplete copy inventory.', {
          details: { issues: inventory.issues.map((issue) => issue.message) },
        });
      }
      if (inventory.entries.some((entry) => entry.kind === 'temp')) {
        throw new StorageError('CONFLICT', 'An interrupted-write artifact requires review before copying.');
      }
      if (inventory.entries.length > 10_000) throw new StorageError('INVALID_CONTENT', 'Copy inventory exceeds the 10,000-resource limit.');

      const parsed: CopyPreviewNote[] = [];
      const manifest: Array<[string, string, string]> = [];
      const ids = new Set<string>();
      let totalBytes = 0;
      for (const entry of inventory.entries) {
        if (entry.kind !== 'note') continue;
        checkBudget();
        const info = await lstat(entry.absolute);
        if (!info.isFile() || info.isSymbolicLink() || info.size > 32 * 1024 * 1024 - totalBytes) {
          throw new StorageError('INVALID_CONTENT', 'A copy source file is unsafe or exceeds the aggregate note-size limit.', { path: entry.path });
        }
        const bytes = await this.readBytes(entry);
        totalBytes += bytes.byteLength;
        if (totalBytes > 32 * 1024 * 1024) throw new StorageError('INVALID_CONTENT', 'Copy snapshot exceeds the 32 MiB aggregate note-size limit.');
        const note = parseNote(decodeVaultText(bytes, entry.path), entry.path);
        if (ids.has(note.id)) throw new StorageError('DUPLICATE_ID', `Duplicate note identity "${note.id}" in copy snapshot.`, { path: entry.path });
        ids.add(note.id);
        const rawSha256 = sha256Hex(bytes);
        manifest.push([note.id, note.path, rawSha256]);
        if (retainNotes) parsed.push({ note, rawSha256 });
      }
      const digest = sha256Hex(Buffer.from(JSON.stringify({
        manifest,
        entries: inventory.entries.map((entry) => [entry.kind, entry.path]),
        folders: inventory.folders,
      })));
      return { digest, ...(retainNotes ? { notes: parsed } : {}) };
    };

    const first = await capture(false);
    const second = await capture(true);
    if (first.digest !== second.digest) throw new StorageError('CONFLICT', 'Vault changed during copy preview capture.');
    const parsed = second.notes;
    if (parsed === undefined) throw new StorageError('STORAGE_FAILURE', 'Copy preview did not retain its verified note snapshot.');
    const source = parsed.find(({ note }) => note.id === sourceId);
    if (source === undefined) throw new StorageError('NOT_FOUND', 'Copy source was not found.', { details: { ids: [sourceId] } });

    const model = buildNoteCopyModel(source.note, {
      copyId,
      copyInstant: instant,
      existingIds: new Set(parsed.map(({ note }) => note.id)),
    });
    if (!model.ok) {
      throw new StorageError('INVALID_INPUT', 'Copy source contains unsupported or unsafe content.', {
        details: { issues: model.rejections.map((issue) => issue.message) },
      });
    }

    const proposed: Note = {
      id: model.model.note.id,
      path: destination,
      title: model.model.note.title,
      body: model.model.note.body,
      createdAt: model.model.note.createdAt,
      updatedAt: model.model.note.updatedAt,
      tags: [...model.model.note.tags],
      aliases: [...model.model.note.aliases],
      extraFrontmatter: model.model.note.icon === null ? {} : { icon: model.model.note.icon },
    };
    const serialized = Buffer.from(serializeNote(proposed), 'utf8');
    if (serialized.byteLength > 32 * 1024 * 1024) throw new StorageError('INVALID_CONTENT', 'Serialized copy exceeds the 32 MiB operation-plan limit.');

    const resolverNotes = parsed.map(({ note, rawSha256 }) => ({
      id: note.id, title: note.title, path: note.path, body: note.body,
      aliases: [...note.aliases], sourceRawContentHash: rawSha256,
    }));
    const projection = compareResolverStability(
      { complete: true, notes: resolverNotes },
      { complete: true, notes: [...resolverNotes, {
        id: proposed.id, title: proposed.title, path: proposed.path, body: proposed.body,
        aliases: [...proposed.aliases], sourceRawContentHash: sha256Hex(serialized),
      }] },
      copyId,
    );
    if (!projection.stable) {
      throw new StorageError('CONFLICT', 'Copy would change an existing wiki-link resolution.', {
        details: { issues: projection.issues.map((issue) => issue.message) },
      });
    }
    checkBudget();
    await validateDestination();

    return {
      digest: second.digest,
      model: model.model,
      outgoing: projection.copiedNoteOutgoing,
      source: { id: source.note.id, path: source.note.path, rawSha256: source.rawSha256 },
      copyContentSha256: sha256Hex(serialized),
      copyContentBytes: serialized.byteLength,
      resolverProjectionSha256: sha256Hex(JSON.stringify({ before: projection.before, afterExisting: projection.afterExisting, copiedNoteOutgoing: projection.copiedNoteOutgoing })),
    };
  }

  async listNotes(): Promise<NoteSummary[]> {
    const parsed = await this.parseNotesStrict();
    return parsed.map(({ note }) => summaryOf(note));
  }

  async listFolders(): Promise<string[]> {
    return listVaultFolders(this.root);
  }

  async createFolder(path: string): Promise<void> {
    return withVaultRootLock(this.root, () => createVaultFolder(this.root, path));
  }

  async moveFolder(fromPath: string, toPath: string): Promise<void> {
    return withVaultRootLock(this.root, () => moveVaultFolder(this.root, fromPath, toPath));
  }

  async inspectFolder(path: string): Promise<FolderImpact> {
    return inspectVaultFolder(this.root, path);
  }

  async deleteFolder(path: string, expectedToken: string): Promise<string[]> {
    return withVaultRootLock(this.root, async () => (await deleteVaultFolder(this.root, path, expectedToken)).noteIds);
  }

  /** Returns the full parsed notes, including extra frontmatter. */
  async listNoteDetails(): Promise<Note[]> {
    const parsed = await this.parseNotesStrict();
    return parsed.map(({ note }) => note);
  }

  async readNote(id: string): Promise<Note> {
    const located = await this.locateNote(id);
    return located.note;
  }

  async readNoteAtPath(path: string): Promise<Note> {
    const absolute = await this.validateReadPath(path);
    const text = await this.readTextAt(absolute, path);
    try {
      return parseNote(text, path);
    } catch (error) {
      throw wrapContentError(error, path);
    }
  }

  /** Read a bounded, non-symlink image asset from within this vault. */
  async readImage(path: string): Promise<{ bytes: Buffer; contentType: string }> {
    const imageTypes: Record<string, string> = {
      '.avif': 'image/avif', '.gif': 'image/gif', '.jpeg': 'image/jpeg',
      '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
    };
    if (path.startsWith('/') || path.includes('\\') || /[\u0000-\u001f\u007f:]/.test(path) || path.split('/').some((part) => part === '' || part === '.' || part === '..' || part.startsWith('.'))) {
      throw new StorageError('UNSAFE_PATH', 'Invalid image path', { path });
    }
    const contentType = imageTypes[extname(path).toLowerCase()];
    if (contentType === undefined) throw new StorageError('INVALID_INPUT', 'Unsupported image type', { path });
    const absolute = await this.validateInternalPath(path);
    let info;
    try { info = await lstat(absolute); }
    catch (error) { throw storageFailure(error, 'Read image', path); }
    if (info.isSymbolicLink() || !info.isFile()) throw new StorageError('UNSAFE_PATH', 'Image must be a regular file inside the vault', { path });
    if (info.size > 10 * 1024 * 1024) throw new StorageError('INVALID_INPUT', 'Image is larger than 10 MiB', { path });
    const bytes = await this.readBytesAt(absolute, path);
    if (bytes.length > 10 * 1024 * 1024) throw new StorageError('INVALID_INPUT', 'Image is larger than 10 MiB', { path });
    return { bytes, contentType };
  }

  async listAttachments(): Promise<VaultAttachment[]> {
    return withVaultRootLock(this.root, () => this.listAttachmentsUnlocked());
  }

  async createAttachment(name: string, data: Uint8Array): Promise<VaultAttachment> {
    return withVaultRootLock(this.root, async () => {
      if (data.byteLength > ATTACHMENT_MAX_BYTES) throw new StorageError('INVALID_INPUT', 'Attachments must be 10 MiB or smaller.');
      const created = createAttachmentPath(name);
      const valid = validateAttachmentBytes(created.path, data);
      const directory = resolveInsideRoot(this.root, ATTACHMENTS_DIR);
      await assertInsideRoot(this.root, directory, ATTACHMENTS_DIR);
      await assertNotSymlink(directory, ATTACHMENTS_DIR);
      const rootFolders = await listVaultFolders(this.root);
      const conflictingFolder = rootFolders.find((folder) => folder.split('/')[0]?.normalize('NFC').toLowerCase() === ATTACHMENTS_DIR && folder !== ATTACHMENTS_DIR);
      if (conflictingFolder) throw new StorageError('CONFLICT', `A folder named "${conflictingFolder}" already uses the attachments storage path on this filesystem. Rename it before adding attachments.`, { path: conflictingFolder });
      if (await pathExists(directory) && !(await isManagedAttachmentDirectory(directory))) throw new StorageError('CONFLICT', 'A user folder named "attachments" already exists. Rename it before adding managed attachments.', { path: ATTACHMENTS_DIR });
      await mkdir(directory, { recursive: true });
      const absolute = await this.validateInternalPath(created.path);
      try {
        await writeFileAtomicExclusive(absolute, data);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new StorageError('CONFLICT', 'An attachment already exists at the generated path.', { path: created.path });
        throw storageFailure(error, 'Write attachment', created.path);
      }
      return { id: created.id, path: created.path, name: created.name, contentType: valid.contentType, size: data.byteLength, references: [] };
    });
  }

  async readAttachment(path: string): Promise<{ attachment: VaultAttachment; bytes: Buffer }> {
    return withVaultRootLock(this.root, async () => {
      const absolute = await this.validateAttachmentPath(path);
      const bytes = await this.readAttachmentBytesAt(absolute, path);
      const valid = validateAttachmentBytes(path, bytes);
      return { attachment: { id: valid.id, path, name: valid.name, contentType: valid.contentType, size: bytes.length, references: [] }, bytes };
    });
  }

  async deleteAttachment(path: string, confirmReferenced = false): Promise<void> {
    return withVaultRootLock(this.root, async () => {
      const absolute = await this.validateAttachmentPath(path);
      const bytes = await this.readAttachmentBytesAt(absolute, path);
      validateAttachmentBytes(path, bytes);
      const notes = await this.parseNotesStrict();
      const references = notes.filter(({ note }) => markdownReferencesAttachment(note.body, note.path, path)).map(({ note }) => note.path);
      if (references.length > 0 && !confirmReferenced) {
        throw new StorageError('CONFLICT', `Attachment is referenced by ${references.length} note(s); confirm deletion to continue.`, { path, details: { paths: references } });
      }
      await assertNotSymlink(absolute, path);
      const current = await this.readAttachmentBytesAt(absolute, path);
      if (sha256Hex(current) !== sha256Hex(bytes)) throw new StorageError('STALE_WRITE', `Attachment "${path}" changed during deletion; refresh and retry.`, { path });
      try { await unlink(absolute); } catch (error) { throw storageFailure(error, 'Delete attachment', path); }
    });
  }

  private async validateAttachmentPath(path: string): Promise<string> {
    if (attachmentPathId(path) === undefined) throw new StorageError('UNSAFE_PATH', 'Invalid attachment path', { path });
    return this.validateInternalPath(path);
  }

  private async readAttachmentBytesAt(absolute: string, path: string): Promise<Buffer> {
    let info;
    try { info = await lstat(absolute); } catch (error) {
      if (isMissing(error)) throw new StorageError('NOT_FOUND', `Attachment "${path}" was not found`, { path });
      throw storageFailure(error, 'Read attachment', path);
    }
    if (info.isSymbolicLink() || !info.isFile()) throw new StorageError('UNSAFE_PATH', 'Attachment must be a regular file inside the vault', { path });
    if (info.size > ATTACHMENT_MAX_BYTES) throw new StorageError('INVALID_CONTENT', 'Attachment is larger than 10 MiB.', { path });
    const bytes = await this.readBytesAt(absolute, path);
    if (bytes.length > ATTACHMENT_MAX_BYTES) throw new StorageError('INVALID_CONTENT', 'Attachment is larger than 10 MiB.', { path });
    return bytes;
  }

  private async listAttachmentsUnlocked(): Promise<VaultAttachment[]> {
    const { entries, issues, folders } = await walkVault(this.root);
    const bad = issues.filter((issue) => issue.path === ATTACHMENTS_DIR || issue.path.startsWith(`${ATTACHMENTS_DIR}/`));
    if (bad.length > 0) throw new StorageError('INVALID_CONTENT', 'Attachment storage contains invalid entries.', { details: { issues: bad.map((issue) => `${issue.path}: ${issue.message}`) } });
    if (folders.includes(ATTACHMENTS_DIR)) throw new StorageError('CONFLICT', 'A user folder named "attachments" already exists and is not managed attachment storage.', { path: ATTACHMENTS_DIR });
    const notes = await this.parseNotesStrict();
    const attachments: VaultAttachment[] = [];
    for (const entry of entries) {
      if (entry.kind !== 'attachment') continue;
      const bytes = await this.readAttachmentBytesAt(entry.absolute, entry.path);
      const valid = validateAttachmentBytes(entry.path, bytes);
      attachments.push({ id: valid.id, path: entry.path, name: valid.name, contentType: valid.contentType, size: bytes.length,
        references: notes.filter(({ note }) => markdownReferencesAttachment(note.body, note.path, entry.path)).map(({ note }) => note.path) });
    }
    return attachments;
  }

  /**
   * Reads a note and its SHA-256 revision token from ONE read: the hash covers
   * the exact raw bytes that were parsed, so it can be passed back as
   * `expectedHash` without a second, racing read.
   */
  async readNoteWithHash(id: string): Promise<{ note: Note; hash: string; text: string }> {
    const located = await this.locateNote(id);
    return { note: located.note, hash: sha256Hex(located.bytes), text: located.text };
  }

  /** One existing vault lock across guarded writes and the caller's sync state commit. */
  async withSyncWrite<T>(operation: (writes: SyncWriteSession) => Promise<T>): Promise<T> {
    return withVaultRootLock(this.root, async () => {
      let active = true;
      let tail = Promise.resolve();
      const invoke = <R>(write: () => Promise<R>): Promise<R> => {
        if (!active) return Promise.reject(new Error('Sync write session has ended'));
        const result = tail.then(write);
        tail = result.then(() => undefined, () => undefined);
        return result;
      };
      const writes: SyncWriteSession = {
        publishReviewedDocument: (kind, target, beforePublish, stagingPath) =>
          invoke(() => this.publishReviewedDocumentUnlocked(kind, target, beforePublish, stagingPath)),
        createNote: (note) => invoke(() => this.createNoteUnlocked(note)),
        replaceNote: (note, options) => invoke(() => this.replaceNoteUnlocked(note, options)),
        relocateNote: (id, path, options, note) => invoke(() => this.relocateNoteUnlocked(id, path, options, note)),
        deleteNote: (id, options) => invoke(() => this.deleteNoteUnlocked(id, options)),
        createDatabase: (database) => invoke(() => this.createDatabaseUnlocked(database)),
        replaceDatabase: (database, options) => invoke(() => this.replaceDatabaseUnlocked(database, options)),
        deleteDatabase: (id, options) => invoke(() => this.deleteDatabaseUnlocked(id, options)),
      };
      try {
        return await operation(writes);
      } finally {
        active = false;
        await tail;
      }
    });
  }

  private async publishReviewedDocumentUnlocked(
    kind: 'note' | 'database', target: ReviewedDocument,
    beforePublish: (evidence: PublicationIdentity) => Promise<void>, stagingPath?: string,
  ): Promise<void> {
    if (sha256Hex(target.content) !== target.contentHash) {
      throw new StorageError('INVALID_CONTENT', 'Reviewed publication hash does not match its bytes');
    }
    const publication: ReviewedPublication = {
      text: target.content,
      beforePublish: async (temporary) => {
        const info = await lstat(temporary, { bigint: true });
        if (!info.isFile() || info.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', 'Invalid publication inode');
        await beforePublish({
          dev: String(info.dev), ino: String(info.ino),
          stagingPath: relative(this.root, temporary).split(sep).join('/'),
        });
      },
      temporaryPrefix: MERGED_PUBLICATION_PREFIX,
      ...(stagingPath === undefined ? {} : { stagingPath }),
    };
    if (kind === 'note') {
      const note = parseNote(target.content, target.path);
      if (note.id !== target.id) throw new StorageError('INVALID_CONTENT', 'Reviewed note identity mismatch');
      await this.createNoteUnlocked(note, publication);
    } else {
      const database = parseDatabase(target.content);
      if (database.id !== target.id || target.path !== databasePath(database.id)) {
        throw new StorageError('INVALID_CONTENT', 'Reviewed database identity mismatch');
      }
      await this.createDatabaseUnlocked(database, publication);
    }
  }

  /** Exact destination bytes and inode identity for recovery, using the existing path guards. */
  async inspectReviewedPublication(kind: 'note' | 'database', target: ReviewedDocument):
    Promise<{ dev: string; ino: string; hash: string } | null> {
    const absolute = await this.reviewedTargetPath(kind, target);
    return this.inspectReviewedPath(absolute, target.path);
  }

  /** Verify the retained hard-link anchor that proves a retry owns the target inode. */
  async inspectReviewedPublicationAnchor(kind: 'note' | 'database', target: ReviewedDocument, stagingPath: string):
    Promise<{ dev: string; ino: string; hash: string } | null> {
    await this.reviewedTargetPath(kind, target);
    if (!isMergedPublicationAnchorName(basename(stagingPath)) || dirname(stagingPath) !== dirname(target.path)) {
      throw new StorageError('UNSAFE_PATH', 'Invalid merged publication anchor path', { path: stagingPath });
    }
    const absolute = await this.validateInternalPath(stagingPath);
    return this.inspectReviewedPath(absolute, stagingPath);
  }

  private async reviewedTargetPath(kind: 'note' | 'database', target: ReviewedDocument): Promise<string> {
    const absolute = kind === 'note' ? await this.validateNoteTarget(target.path) : await this.validateInternalPath(target.path);
    if (kind === 'database' && target.path !== databasePath(target.id)) {
      throw new StorageError('INVALID_INPUT', 'Invalid reviewed database path');
    }
    return absolute;
  }

  private async inspectReviewedPath(absolute: string, path: string): Promise<{ dev: string; ino: string; hash: string } | null> {
    try {
      const info = await lstat(absolute, { bigint: true });
      if (!info.isFile() || info.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', 'Publication is not a regular file');
      const bytes = await this.readBytesAt(absolute, path);
      const afterRead = await lstat(absolute, { bigint: true });
      if (afterRead.dev !== info.dev || afterRead.ino !== info.ino) {
        throw new StorageError('STALE_WRITE', 'Publication changed while it was being verified', { path });
      }
      return { dev: String(info.dev), ino: String(info.ino), hash: sha256Hex(bytes) };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async createNote(note: Note): Promise<void> {
    return withVaultRootLock(this.root, () => this.createNoteUnlocked(note));
  }

  /** Root-locked note snapshot with raw hashes for revision-safe projections. */
  async snapshotNotesWithHashes(): Promise<Array<{ note: Note; hash: string }>> {
    return withVaultRootLock(this.root, async () => {
      const { entries } = await walkVault(this.root);
      const notes = entries.filter((entry) => entry.kind === 'note');
      const next = new Map<string, { hash: string; note: Note }>();
      const seen = new Map<string, string>();
      const result: Array<{ note: Note; hash: string }> = [];
      // Bound open files and memory, overlap I/O, and drain a whole batch before
      // throwing so no reads outlive the root lock. Errors stay in path order.
      for (let offset = 0; offset < notes.length; offset += 8) {
        const batch = notes.slice(offset, offset + 8);
        const reads = await Promise.allSettled(batch.map((entry) => this.readBytes(entry)));
        for (const [index, read] of reads.entries()) {
          const entry = batch[index]!;
          let note: Note;
          let hash = '';
          try {
            if (read.status === 'rejected') throw read.reason;
            hash = sha256Hex(read.value);
            const previous = this.noteSnapshot.get(entry.path);
            // Always re-read/hash bytes: same-size edits with preserved timestamps
            // must not be hidden, even after an explicit refresh or restore.
            note = previous?.hash === hash ? previous.note : parseNote(decodeVaultText(read.value, entry.path), entry.path);
            next.set(entry.path, { hash, note });
          } catch (error) { throw wrapContentError(error, entry.path); }
          const duplicate = seen.get(note.id);
          if (duplicate !== undefined) throw new StorageError('DUPLICATE_ID', `Note ID "${note.id}" is used by both "${duplicate}" and "${entry.path}"`,
            { details: { ids: [note.id], paths: [duplicate, entry.path] } });
          seen.set(note.id, entry.path);
          // Callers cannot mutate the parsed cache through returned arrays/metadata.
          result.push({ note: structuredClone(note), hash });
        }
      }
      // Publish only complete successful snapshots; removed paths are evicted.
      this.noteSnapshot = next;
      return result;
    });
  }

  /** Root-locked, byte-verified snapshot for derived search/discovery indexes. */
  async snapshotNotes(): Promise<Note[]> {
    return (await this.snapshotNotesWithHashes()).map(({ note }) => note);
  }

  /** Relation target validation and the conditional source write share one root lock. */
  async setNoteProperty(id: string, input: SetNotePropertyInput | { databaseId: string; membershipOnly: true; confirmCreate: boolean }, options: { expectedHash: string; now: string }): Promise<SetNotePropertyResult> {
    return withVaultRootLock(this.root, async () => {
      // One lock-scoped scan supplies current source bytes, all target notes, and schemas.
      // Relation validation must not combine independently read vault revisions.
      const snapshot = await this.databaseRowsSnapshotUnlocked();
      const current = snapshot.notes.find(({ note }) => note.id === id);
      if (!current) throw NOTE_NOT_FOUND(id);
      if (current.hash !== options.expectedHash) throw staleWrite(current.note.path, current.hash);
      const schemas = new Map(snapshot.databases.map(({ database }) => [database.id, database]));
      const result = 'membershipOnly' in input ? addNoteDatabaseMembership(current.note, schemas, input.databaseId, input.confirmCreate) : setNotePropertyValue(current.note, schemas, input);
      if (!result.ok) return result;
      const property = 'propertyId' in input ? schemas.get(input.databaseId)!.properties.find((property) => property.id === input.propertyId)! : undefined;
      const updated = { ...current.note, extraFrontmatter: result.extraFrontmatter, updatedAt: options.now };
      const notes = snapshot.notes.map(({ note }) => note.id === id ? updated : note);
      const problem = property && 'propertyId' in input ? relationWriteIssue(property, notes, schemas, input.remove ? null : input.value) : undefined;
      if (problem) return { ok: false, issues: [{ noteId: id, path: current.note.path, databaseId: input.databaseId, propertyId: property!.id, code: problem.code, message: problem.message }] };
      const absolute = await this.validateNoteTarget(updated.path);
      await this.assertUnchanged(absolute, updated.path, options.expectedHash);
      await this.writeDocument(updated.path, this.serializeNoteInput(updated));
      return result;
    });
  }

  /** Apply a related property group under one root lock and publish one note revision. */
  async setNotePropertiesAtomically(id: string, inputs: readonly SetNotePropertyInput[], options: {
    expectedHash: string;
    now: string;
    calendarView: { databaseId: string; viewId: string; startDatePropertyId: string; endDatePropertyId?: string; expectedViewHash: string };
  }): Promise<SetNotePropertyResult> {
    return withVaultRootLock(this.root, async () => {
      const snapshot = await this.databaseRowsSnapshotUnlocked();
      const current = snapshot.notes.find(({ note }) => note.id === id);
      if (!current) throw NOTE_NOT_FOUND(id);
      if (current.hash !== options.expectedHash) throw staleWrite(current.note.path, current.hash);
      const savedView = (await this.parseDatabaseViewsStrict()).find(({ view }) => view.databaseId === options.calendarView.databaseId && view.id === options.calendarView.viewId);
      if (!savedView) throw staleWrite(databaseViewPath(options.calendarView.databaseId, options.calendarView.viewId));
      const savedViewHash = sha256Hex(savedView.bytes);
      const configuredStart = savedView.view.settings?.startDatePropertyId ?? savedView.view.settings?.datePropertyId;
      const configuredEnd = savedView.view.settings?.endDatePropertyId;
      if (savedViewHash !== options.calendarView.expectedViewHash) throw staleWrite(savedView.path, savedViewHash);
      if (savedView.view.type !== 'calendar' || configuredStart !== options.calendarView.startDatePropertyId || configuredEnd !== options.calendarView.endDatePropertyId) {
        throw new StorageError('STALE_WRITE', 'Saved Calendar configuration changed before the date write; no note update occurred.', {
          path: savedView.path, details: { paths: [savedView.path], currentHash: savedViewHash },
        });
      }
      const schemas = new Map(snapshot.databases.map(({ database }) => [database.id, database]));
      for (const input of inputs) {
        const property = schemas.get(input.databaseId)?.properties.find((candidate) => candidate.id === input.propertyId);
        if (!property) return { ok: false, issues: [{ noteId: id, path: current.note.path, databaseId: input.databaseId, propertyId: input.propertyId, code: 'MISSING_PROPERTY', message: 'Configured Calendar property is missing.' }] };
        if (property.type !== 'date') return { ok: false, issues: [{ noteId: id, path: current.note.path, databaseId: input.databaseId, propertyId: input.propertyId, code: 'TYPE_MISMATCH', message: `Calendar property "${property.name}" must be a date.` }] };
      }
      const result = setNotePropertyValuesAtomically(current.note, schemas, inputs);
      if (!result.ok) return result;
      const updated = { ...current.note, extraFrontmatter: result.extraFrontmatter, updatedAt: options.now };
      const absolute = await this.validateNoteTarget(updated.path);
      await this.assertUnchanged(absolute, updated.path, options.expectedHash);
      await this.writeDocument(updated.path, this.serializeNoteInput(updated));
      return result;
    });
  }

  /** Recheck resolution and create atomically with respect to all Nodus writers. */
  async createNoteForLink(target: string, candidate: Note): Promise<Note> {
    return withVaultRootLock(this.root, async () => {
      const notes = await this.listNoteDetails();
      const resolution = resolveLink(target, notes);
      if (resolution.status === 'resolved') return notes.find((note) => note.id === resolution.noteId)!;
      if (resolution.status === 'ambiguous') throw new StorageError('CONFLICT', 'The link now matches multiple notes. Choose a destination instead.');
      const intended = resolveLink(target, [candidate]);
      if (intended.status !== 'resolved') throw new StorageError('INVALID_INPUT', 'The new note must resolve the intended link.');
      await this.createNoteUnlocked(candidate);
      return candidate;
    });
  }

  private async createNoteUnlocked(note: Note, publication?: ReviewedPublication): Promise<void> {
    try {
      validateNote(note);
    } catch (error) {
      throw wrapInputError(error, 'Invalid note');
    }

    const absolute = await this.validateNoteTarget(note.path);
    if (await pathExists(absolute)) {
      throw new StorageError('CONFLICT', `A file already exists at "${note.path}"`, {
        path: note.path,
        details: { paths: [note.path] },
      });
    }

    const existing = await this.parseNotesStrict();
    const duplicate = existing.find(({ note: candidate }) => candidate.id === note.id);
    if (duplicate !== undefined) {
      throw new StorageError(
        'DUPLICATE_ID',
        `Note ID "${note.id}" is already stored at "${duplicate.note.path}"`,
        { details: { ids: [note.id], paths: [duplicate.note.path] } },
      );
    }
    const foldedPath = foldPath(note.path);
    const pathCollision = existing.find(({ note: candidate }) => foldPath(candidate.path) === foldedPath);
    if (pathCollision !== undefined) {
      throw new StorageError(
        'CONFLICT',
        `Path "${note.path}" collides with "${pathCollision.note.path}" on case-insensitive filesystems`,
        { path: note.path, details: { paths: [pathCollision.note.path, note.path] } },
      );
    }

    try {
      if (publication?.stagingPath !== undefined) {
        await this.publishStagedReviewedBytes(absolute, note.path, publication.text, publication.stagingPath);
      } else {
        await writeFileAtomicExclusive(absolute, Buffer.from(publication?.text ?? this.serializeNoteInput(note)), publication === undefined ? {} : {
          beforePublish: publication.beforePublish, retainTemporary: true, temporaryPrefix: publication.temporaryPrefix,
        });
      }
    } catch (error) {
      throw storageFailure(error, 'Create note', note.path);
    }
  }

  async replaceNote(note: Note, options: ConditionalWriteOptions & { expectedPath?: string } = {}): Promise<void> {
    return withVaultRootLock(this.root, () => this.replaceNoteUnlocked(note, options));
  }

  private async replaceNoteUnlocked(note: Note, options: ConditionalWriteOptions & { expectedPath?: string } = {}): Promise<void> {
    try {
      validateNote(note);
    } catch (error) {
      throw wrapInputError(error, 'Invalid note');
    }

    const current = await this.findNote(note.id);
    if (options.expectedPath !== undefined && current.note.path !== options.expectedPath) {
      throw staleWrite(current.note.path);
    }
    if (current.note.path !== note.path) {
      throw new StorageError(
        'CONFLICT',
        `Note "${note.id}" is stored at "${current.note.path}", not "${note.path}"; use moveNote to change its path`,
        { path: note.path, details: { ids: [note.id], paths: [current.note.path, note.path] } },
      );
    }

    const absolute = await this.validateNoteTarget(note.path);
    await this.assertUnchanged(absolute, note.path, options.expectedHash);
    await this.writeDocument(note.path, this.serializeNoteInput(note));
  }

  async moveNote(
    id: string,
    toPath: string,
    options: ConditionalWriteOptions = {},
  ): Promise<Note> {
    return this.relocateNote(id, toPath, options);
  }

  /** Publishes a remote replacement at its new path under the same source revision check. */
  async relocateNote(id: string, toPath: string, options: ConditionalWriteOptions & { expectedPath?: string }, replacement?: Note): Promise<Note> {
    return withVaultRootLock(this.root, () => this.relocateNoteUnlocked(id, toPath, options, replacement));
  }

  private async relocateNoteUnlocked(id: string, toPath: string, options: ConditionalWriteOptions & { expectedPath?: string }, replacement?: Note): Promise<Note> {
    if (replacement !== undefined && (replacement.id !== id || replacement.path !== toPath)) {
      throw new StorageError('INVALID_INPUT', 'Replacement identity or path does not match the relocation');
    }
    const current = await this.findNote(id);
    if (options.expectedPath !== undefined && current.note.path !== options.expectedPath) {
      throw staleWrite(current.note.path);
    }
    if (toPath === current.note.path) {
      if (replacement !== undefined) throw staleWrite(current.note.path);
      return current.note;
    }

    const source = await this.validateReadPath(current.note.path);
    const absolute = await this.validateNoteTarget(toPath);
    if (await pathExists(absolute)) {
      throw new StorageError('CONFLICT', `A file already exists at "${toPath}"`, {
        path: toPath,
        details: { paths: [toPath] },
      });
    }

    const existing = await this.parseNotesStrict();
    const foldedTarget = foldPath(toPath);
    const collision = existing.find(({ note: candidate }) => foldPath(candidate.path) === foldedTarget);
    if (collision !== undefined) {
      throw new StorageError(
        'CONFLICT',
        `Path "${toPath}" collides with "${collision.note.path}" on case-insensitive filesystems`,
        { path: toPath, details: { paths: [collision.note.path, toPath] } },
      );
    }

    await this.assertUnchanged(source, current.note.path, options.expectedHash);
    const movedText = replacement !== undefined ? this.serializeNoteInput(replacement) :
      current.note.sourceFormat === 'plain-markdown'
        ? this.serializeNoteInput({ ...current.note, path: toPath, sourceFormat: undefined })
        : current.text;
    try {
      await writeFileAtomicExclusive(absolute, Buffer.from(movedText));
    } catch (error) {
      throw storageFailure(error, 'Publish moved note', toPath);
    }

    try {
      await unlink(source);
    } catch (error) {
      throw new StorageError(
        'PARTIAL_WRITE',
        `Note "${id}" was written to "${toPath}" but the old file at "${current.note.path}" could not be removed: ${describe(error)}`,
        {
          cause: error,
          details: { ids: [id], paths: [current.note.path, toPath] },
        },
      );
    }

    return replacement ?? { ...current.note, path: toPath };
  }

  async deleteNote(id: string, options: ConditionalWriteOptions & { expectedPath?: string } = {}): Promise<void> {
    return withVaultRootLock(this.root, () => this.deleteNoteUnlocked(id, options));
  }

  private async deleteNoteUnlocked(id: string, options: ConditionalWriteOptions & { expectedPath?: string } = {}): Promise<void> {
    const current = await this.findNote(id);
    if (options.expectedPath !== undefined && current.note.path !== options.expectedPath) {
      throw staleWrite(current.note.path);
    }
    const source = await this.validateReadPath(current.note.path);
    await this.assertUnchanged(source, current.note.path, options.expectedHash);
    try {
      await unlink(source);
    } catch (error) {
      if (isMissing(error)) throw NOTE_NOT_FOUND(id);
      throw storageFailure(error, 'Delete note', current.note.path);
    }
  }

  /** Updates tags alone under the shared vault lock and the note's raw-byte revision. */
  async updateNoteTags(
    id: string,
    operation: TagOperation,
    options: { expectedHash: string; now: string },
  ): Promise<{ note: Note; hash: string }> {
    return withVaultRootLock(this.root, async () => {
      const current = await this.locateNote(id);
      const currentHash = sha256Hex(current.bytes);
      if (currentHash !== options.expectedHash) throw staleWrite(current.note.path, currentHash);

      let tags: string[];
      try {
        switch (operation.type) {
          case 'add': tags = addTag(current.note.tags, operation.tag); break;
          case 'remove': tags = removeTag(current.note.tags, operation.tag); break;
          case 'replace':
            if (!Array.isArray(operation.tags)) throw new TagValidationError('INVALID_TAG', 'Tags must be an array of strings.');
            tags = normalizeTagList(operation.tags, current.note.tags);
            break;
          default: throw new TagValidationError('INVALID_TAG', 'Unsupported tag operation.');
        }
      } catch (error) {
        if (error instanceof TagValidationError) throw new StorageError('INVALID_INPUT', error.message, { path: current.note.path, cause: error });
        throw error;
      }

      if (tags.length === current.note.tags.length && tags.every((tag, index) => tag === current.note.tags[index])) {
        return { note: current.note, hash: currentHash };
      }
      const updated: Note = { ...current.note, tags, updatedAt: options.now };
      const text = this.serializeNoteInput(updated);
      const absolute = await this.validateNoteTarget(updated.path);
      await this.assertUnchanged(absolute, updated.path, options.expectedHash);
      await this.writeDocument(updated.path, text);
      return { note: updated, hash: sha256Hex(text) };
    });
  }

  async listDatabases(): Promise<DatabaseSummary[]> {
    const parsed = await this.parseDatabasesStrict();
    return parsed.map(({ database }) => ({
      id: database.id,
      name: database.name,
      path: databasePath(database.id),
      propertyCount: database.properties.length,
    }));
  }

  async readDatabaseAutomations(): Promise<{ automations: DatabaseAutomation[]; hash: string | null }> {
    return withVaultRootLock(this.root, async () => {
      const file = await this.readAutomationFileUnlocked(DATABASE_AUTOMATIONS_PATH);
      if (!file) return { automations: [], hash: null };
      try { return { automations: parseAutomations(file.text), hash: sha256Hex(file.bytes) }; }
      catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Automation definitions are invalid.', { path: DATABASE_AUTOMATIONS_PATH, cause: error }); }
    });
  }

  async readTemplates(): Promise<{ templates: NodusTemplate[]; hash: string | null }> {
    return withVaultRootLock(this.root, async () => {
      const file = await this.readAutomationFileUnlocked(TEMPLATE_CATALOG_PATH);
      if (!file) return { templates: [], hash: null };
      try { return { templates: parseTemplates(file.text), hash: sha256Hex(file.bytes) }; }
      catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Template catalog is invalid.', { path: TEMPLATE_CATALOG_PATH, cause: error }); }
    });
  }

  async writeTemplates(templates: NodusTemplate[], expectedHash: string | null): Promise<{ templates: NodusTemplate[]; hash: string }> {
    return withVaultRootLock(this.root, async () => {
      let text: string;
      try { text = serializeTemplates(templates); } catch (error) { throw wrapInputError(error, 'Invalid template catalog'); }
      const current = await this.readAutomationFileUnlocked(TEMPLATE_CATALOG_PATH);
      const hash = current ? sha256Hex(current.bytes) : null;
      if (hash !== expectedHash) throw staleWrite(TEMPLATE_CATALOG_PATH, hash ?? undefined);
      await this.writeDocument(TEMPLATE_CATALOG_PATH, text, true);
      return { templates: parseTemplates(text), hash: sha256Hex(text) };
    });
  }

  async listTemplateFiles(): Promise<VaultEntry[]> {
    return withVaultRootLock(this.root, () => this.listTemplateFilesUnlocked());
  }

  private async listTemplateFilesUnlocked(): Promise<VaultEntry[]> {
    const file = await this.readAutomationFileUnlocked(TEMPLATE_CATALOG_PATH);
    if (!file) return [];
    try { parseTemplates(file.text); } catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Template catalog is invalid.', { path: TEMPLATE_CATALOG_PATH, cause: error }); }
    return [{ kind: 'template-catalog', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', path: TEMPLATE_CATALOG_PATH, text: file.text, rawBytes: Buffer.from(file.bytes) }];
  }

  async writeDatabaseAutomations(automations: DatabaseAutomation[], expectedHash: string | null): Promise<{ automations: DatabaseAutomation[]; hash: string }> {
    return withVaultRootLock(this.root, async () => {
      const text = serializeAutomations(automations);
      const file = await this.readAutomationFileUnlocked(DATABASE_AUTOMATIONS_PATH);
      let previous: DatabaseAutomation[] = [];
      if (file) {
        try { previous = parseAutomations(file.text); }
        catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Automation definitions are invalid.', { path: DATABASE_AUTOMATIONS_PATH, cause: error }); }
      }
      const schemas = new Map((await this.parseDatabasesStrict()).map(({ database }) => [database.id, database]));
      for (const automation of parseAutomations(text)) {
        const schema = schemas.get(automation.databaseId);
        const old = previous.find((candidate) => candidate.id === automation.id);
        const referenceConfig = (item: DatabaseAutomation) => JSON.stringify([item.databaseId, item.trigger, item.triggerPropertyId, item.conditions, item.actions]);
        if (schema !== undefined && (!old || referenceConfig(old) !== referenceConfig(automation))) {
          try { validateAutomationReferences(automation, schema); }
          catch (error) { throw wrapInputError(error, `Invalid automation "${automation.id}"`); }
        }
      }
      const currentHash = file ? sha256Hex(file.bytes) : null;
      if (currentHash !== expectedHash) throw staleWrite(DATABASE_AUTOMATIONS_PATH, currentHash ?? undefined);
      await this.writeDocument(DATABASE_AUTOMATIONS_PATH, text, true);
      return { automations: parseAutomations(text), hash: sha256Hex(text) };
    });
  }

  async listAutomationHistory(limit = AUTOMATION_HISTORY_LIMIT): Promise<AutomationExecution[]> {
    return withVaultRootLock(this.root, async () => {
      const file = await this.readAutomationFileUnlocked(DATABASE_AUTOMATION_HISTORY_PATH);
      if (!file) return [];
      try { return parseAutomationHistory(file.text).slice(-Math.max(1, Math.min(limit, AUTOMATION_HISTORY_LIMIT))).reverse(); }
      catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Automation history is invalid.', { path: DATABASE_AUTOMATION_HISTORY_PATH, cause: error }); }
    });
  }

  async claimAutomationEvent(eventId: string, execution: AutomationExecution): Promise<boolean> {
    return withVaultRootLock(this.root, async () => {
      const file = await this.readAutomationFileUnlocked(DATABASE_AUTOMATION_HISTORY_PATH);
      let executions: AutomationExecution[] = [];
      if (file) {
        try { executions = parseAutomationHistory(file.text); }
        catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Automation history is invalid.', { path: DATABASE_AUTOMATION_HISTORY_PATH, cause: error }); }
      }
      if (executions.some((item) => item.eventId === eventId && item.automationId === execution.automationId)) return false;
      executions.push({ ...execution, eventId, status: 'running' });
      await this.writeAutomationHistoryUnlocked(executions);
      return true;
    });
  }

  async finishAutomationExecution(execution: AutomationExecution): Promise<void> {
    return withVaultRootLock(this.root, async () => {
      const file = await this.readAutomationFileUnlocked(DATABASE_AUTOMATION_HISTORY_PATH);
      if (!file) throw new StorageError('NOT_FOUND', 'Automation execution claim was not found.', { path: DATABASE_AUTOMATION_HISTORY_PATH });
      let executions: AutomationExecution[];
      try { executions = parseAutomationHistory(file.text); }
      catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : 'Automation history is invalid.', { path: DATABASE_AUTOMATION_HISTORY_PATH, cause: error }); }
      const index = executions.findIndex((item) => item.id === execution.id && item.status === 'running');
      if (index < 0) throw new StorageError('STALE_WRITE', 'Automation execution claim was changed before it could finish.', { path: DATABASE_AUTOMATION_HISTORY_PATH });
      executions[index] = execution;
      await this.writeAutomationHistoryUnlocked(executions);
    });
  }

  async listDatabaseAutomationFiles(): Promise<VaultEntry[]> {
    return withVaultRootLock(this.root, () => this.listDatabaseAutomationFilesUnlocked());
  }

  private async listDatabaseAutomationFilesUnlocked(): Promise<VaultEntry[]> {
    const files: VaultEntry[] = [];
    for (const [path, kind, id, format] of [
      [DATABASE_AUTOMATIONS_PATH, 'automation-definitions', AUTOMATION_DEFINITIONS_FILE_ID, 'nodus-database-automations'],
      [DATABASE_AUTOMATION_HISTORY_PATH, 'automation-history', AUTOMATION_HISTORY_FILE_ID, 'nodus-automation-history'],
    ] as const) {
      const file = await this.readAutomationFileUnlocked(path);
      if (!file) continue;
      try { if (kind === 'automation-definitions') parseAutomations(file.text); else parseAutomationHistory(file.text); }
      catch (error) { throw new StorageError('INVALID_CONTENT', error instanceof Error ? error.message : `${format} data is invalid.`, { path, cause: error }); }
      files.push({ kind, id, path, text: file.text, rawBytes: Buffer.from(file.bytes) });
    }
    return files;
  }

  private async readAutomationFileUnlocked(path: string): Promise<{ text: string; bytes: Buffer } | null> {
    const absolute = await this.validateInternalPath(path);
    try { const bytes = await this.readBytesAt(absolute, path); return { text: decodeVaultText(bytes, path), bytes }; }
    catch (error) { if (isMissing(error) || (error instanceof StorageError && error.code === 'NOT_FOUND')) return null; throw error; }
  }

  private async writeAutomationHistoryUnlocked(executions: AutomationExecution[]): Promise<void> {
    const text = `${JSON.stringify({ format: 'nodus-automation-history', version: 1, executions }, null, 2)}\n`;
    try { parseAutomationHistory(text); } catch (error) { throw wrapInputError(error, 'Invalid automation history'); }
    await this.writeDocument(DATABASE_AUTOMATION_HISTORY_PATH, text, true);
  }

  async readDatabase(id: string): Promise<DatabaseDefinition> {
    return (await this.readDatabaseWithHash(id)).database;
  }

  /** Reads a database definition and its raw-byte revision token from one read. */
  async readDatabaseWithHash(id: string): Promise<{ database: DatabaseDefinition; hash: string; text: string }> {
    if (!isUuidV4(id)) throw DATABASE_NOT_FOUND(id);
    const path = databasePath(id);
    const absolute = await this.validateInternalPath(path);
    const bytes = await this.readBytesAt(absolute, path);
    const text = decodeVaultText(bytes, path);

    let database: DatabaseDefinition;
    try {
      database = parseDatabase(text);
    } catch (error) {
      throw wrapContentError(error, path);
    }
    if (database.id !== id) {
      throw new StorageError('INVALID_CONTENT', `Database file "${path}" contains ID "${database.id}"`, {
        path,
        details: { ids: [database.id, id], paths: [path] },
      });
    }
    return { database, hash: sha256Hex(bytes), text };
  }

  async createDatabase(database: DatabaseDefinition): Promise<void> {
    return withVaultRootLock(this.root, () => this.createDatabaseUnlocked(database));
  }

  private async createDatabaseUnlocked(database: DatabaseDefinition, publication?: ReviewedPublication): Promise<void> {
    const text = this.serializeDatabaseInput(database);
    const path = databasePath(database.id);
    const absolute = await this.validateInternalPath(path);
    if (await pathExists(absolute)) {
      throw new StorageError('CONFLICT', `A database with ID "${database.id}" already exists`, {
        path,
        details: { ids: [database.id], paths: [path] },
      });
    }
    try {
      if (publication?.stagingPath !== undefined) {
        await this.publishStagedReviewedBytes(absolute, path, publication.text, publication.stagingPath);
      } else {
        await writeFileAtomicExclusive(absolute, Buffer.from(publication?.text ?? text), publication === undefined ? {} : {
          beforePublish: publication.beforePublish, retainTemporary: true, temporaryPrefix: publication.temporaryPrefix,
        });
      }
    } catch (error) {
      throw storageFailure(error, 'Create database', path);
    }
  }

  async replaceDatabase(database: DatabaseDefinition, options: ConditionalWriteOptions = {}): Promise<void> {
    return withVaultRootLock(this.root, () => this.replaceDatabaseUnlocked(database, options));
  }

  private async replaceDatabaseUnlocked(database: DatabaseDefinition, options: ConditionalWriteOptions = {}): Promise<void> {
    const text = this.serializeDatabaseInput(database);
    const path = databasePath(database.id);
    const absolute = await this.validateInternalPath(path);
    if (!(await pathExists(absolute))) throw DATABASE_NOT_FOUND(database.id);
    const existingBytes = await this.readBytesAt(absolute, path);
    const existingText = decodeVaultText(existingBytes, path);
    let existing: DatabaseDefinition;
    try {
      existing = parseDatabase(existingText);
    } catch (error) {
      throw wrapContentError(error, path);
    }
    if (existing.id !== database.id) {
      throw new StorageError('INVALID_CONTENT', `Database file "${path}" contains ID "${existing.id}"`, {
        path,
        details: { ids: [existing.id, database.id], paths: [path] },
      });
    }
    if (options.expectedHash !== undefined) {
      const currentHash = sha256Hex(existingBytes);
      if (currentHash !== options.expectedHash) throw staleWrite(path, currentHash);
    }
    await this.writeDocument(path, text, true);
  }

  async deleteDatabase(id: string, options: ConditionalWriteOptions = {}): Promise<void> {
    return withVaultRootLock(this.root, () => this.deleteDatabaseUnlocked(id, options));
  }

  private async deleteDatabaseUnlocked(id: string, options: ConditionalWriteOptions = {}): Promise<void> {
    if (!isUuidV4(id)) throw DATABASE_NOT_FOUND(id);
    await assertNotSymlink(resolveInsideRoot(this.root, 'databases'), 'databases');
    const absolute = await this.validateInternalPath(databasePath(id));
    await this.assertUnchanged(absolute, databasePath(id), options.expectedHash);
    try {
      await unlink(absolute);
    } catch (error) {
      if (isMissing(error)) throw DATABASE_NOT_FOUND(id);
      throw storageFailure(error, 'Delete database', databasePath(id));
    }
  }

  /** Reads only the canonical catalog file; this does not walk or parse the note vault. */
  async readPropertyCatalogWithHash(): Promise<PropertyCatalogSnapshot> {
    return this.readPropertyCatalogUnlocked();
  }

  /** Applies one revision-checked definition operation under the shared vault writer lock. */
  async mutatePropertyCatalog(
    mutation: PropertyCatalogMutationContract,
    expectedHash: string | null,
  ): Promise<PropertyCatalogSnapshot> {
    return withVaultRootLock(this.root, async () => {
      const current = await this.readPropertyCatalogUnlocked();
      if (current.hash !== expectedHash) throw staleWrite(PROPERTY_CATALOG_PATH, current.hash ?? undefined);
      if (current.hash === null) {
        const directory = resolveInsideRoot(this.root, 'properties');
        try {
          const contents = await readdir(directory);
          if (contents.length > 0) throw new StorageError('CONFLICT', 'The existing "properties" folder contains user data; Nodus will not place its catalog in that folder.', { path: 'properties' });
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      }

      let next;
      try {
        next = applyPropertyCatalogMutation(current.catalog, mutation);
      } catch (error) {
        throw wrapInputError(error, 'Invalid property catalog operation');
      }
      const text = serializePropertyCatalog(next);
      await this.writeDocument(PROPERTY_CATALOG_PATH, text, true);
      return { catalog: parsePropertyCatalog(text), hash: sha256Hex(text) };
    });
  }

  /** Updates exactly one registered top-level YAML key with a note revision precondition. */
  async setGeneralNoteProperty(
    id: string,
    input: NotePropertyWrite,
    options: { expectedHash: string; now: string },
  ): Promise<{ note: Note; hash: string; key: string; value?: NotePropertyValue }> {
    return withVaultRootLock(this.root, async () => {
      const current = await this.locateNote(id);
      const currentHash = sha256Hex(current.bytes);
      if (currentHash !== options.expectedHash) throw staleWrite(current.note.path, currentHash);

      const { catalog } = await this.readPropertyCatalogUnlocked();
      const property = catalog.properties.find((candidate) => candidate.id === input.propertyId);
      if (!property) throw new StorageError('NOT_FOUND', `Property "${input.propertyId}" was not found in the vault catalog`, { details: { ids: [input.propertyId] } });

      const extraFrontmatter = { ...current.note.extraFrontmatter };
      if ('unset' in input) {
        if (!Object.hasOwn(extraFrontmatter, property.key)) return { note: current.note, hash: currentHash, key: property.key };
        delete extraFrontmatter[property.key];
      } else {
        const validation = validateNotePropertyValue(property, input.value);
        if (!validation.ok) throw new StorageError('INVALID_INPUT', validation.issue.message, { path: current.note.path });
        extraFrontmatter[property.key] = validation.value;
      }

      const updated: Note = { ...current.note, extraFrontmatter, updatedAt: options.now };
      const text = this.serializeNoteInput(updated);
      const absolute = await this.validateNoteTarget(updated.path);
      await this.assertUnchanged(absolute, updated.path, options.expectedHash);
      await this.writeDocument(updated.path, text);
      return {
        note: updated,
        hash: sha256Hex(text),
        key: property.key,
        ...('unset' in input ? {} : { value: input.value }),
      };
    });
  }

  async listDatabaseViews(databaseId?: string) {
    if (databaseId !== undefined && !isUuidV4(databaseId)) throw new StorageError('INVALID_INPUT', 'Database ID must be a lowercase UUID v4');
    return withVaultRootLock(this.root, async () => {
      const parsed = await this.parseDatabaseViewsStrict();
      return parsed.filter(({ view }) => databaseId === undefined || view.databaseId === databaseId)
        .map(({ view, bytes, path }) => ({ view, path, hash: sha256Hex(bytes) }));
    });
  }

  async createDatabaseView(view: DatabaseView, options: DatabaseViewWriteOptions = {}): Promise<void> {
    return withVaultRootLock(this.root, async () => {
      const text = this.serializeDatabaseViewInput(view);
      await this.validateDatabaseViewSchema(view, options.expectedDatabaseHash);
      const path = databaseViewPath(view.databaseId, view.id);
      const absolute = await this.validateInternalPath(path);
      if (await pathExists(absolute)) throw new StorageError('CONFLICT', `A saved view already exists at "${path}"`, { path, details: { paths: [path] } });
      const existing = await this.parseDatabaseViewsStrict();
      if (existing.some(({ view: candidate }) => candidate.id === view.id)) throw new StorageError('DUPLICATE_ID', `Saved view ID "${view.id}" already exists`, { details: { ids: [view.id] } });
      await this.writeDocument(path, text, true);
    });
  }

  async readDatabaseView(databaseId: string, viewId: string) {
    if (!isUuidV4(databaseId) || !isUuidV4(viewId)) throw new StorageError('INVALID_INPUT', 'Saved view IDs must be lowercase UUID v4');
    return withVaultRootLock(this.root, async () => {
      const stored = (await this.parseDatabaseViewsStrict()).find(({ view }) => view.databaseId === databaseId && view.id === viewId);
      if (!stored) throw new StorageError('NOT_FOUND', 'Saved view was not found');
      return { view: stored.view, path: stored.path, hash: sha256Hex(stored.bytes) };
    });
  }

  async duplicateDatabaseView(databaseId: string, viewId: string, newId: string, name: string, options: Required<ConditionalWriteOptions>): Promise<void> {
    return withVaultRootLock(this.root, async () => {
      const stored = await this.parseDatabaseViewsStrict();
      const source = stored.find(({ view }) => view.databaseId === databaseId && view.id === viewId);
      if (!source) throw new StorageError('NOT_FOUND', 'Saved view was not found');
      if (sha256Hex(source.bytes) !== options.expectedHash) throw staleWrite(source.path, sha256Hex(source.bytes));
      const duplicate = { ...source.view, id: newId, name };
      const text = this.serializeDatabaseViewInput(duplicate);
      await this.validateDatabaseViewSchema(duplicate);
      const path = databaseViewPath(databaseId, newId);
      const absolute = await this.validateInternalPath(path);
      if (stored.some(({ view }) => view.id === newId) || await pathExists(absolute)) throw new StorageError('CONFLICT', 'The duplicate saved view ID already exists', { path });
      await this.writeDocument(path, text, true);
    });
  }

  async replaceDatabaseView(view: DatabaseView, options: DatabaseViewWriteOptions = {}): Promise<void> {
    return withVaultRootLock(this.root, async () => {
      const text = this.serializeDatabaseViewInput(view);
      await this.validateDatabaseViewSchema(view, options.expectedDatabaseHash);
      const path = databaseViewPath(view.databaseId, view.id);
      const absolute = await this.validateInternalPath(path);
      const bytes = await this.readBytesAt(absolute, path);
      let current: DatabaseView;
      try { current = parseDatabaseView(decodeVaultText(bytes, path)); } catch (error) { throw wrapContentError(error, path); }
      if (current.id !== view.id || current.databaseId !== view.databaseId) throw new StorageError('INVALID_CONTENT', `Saved view at "${path}" does not match its path`, { path });
      if (options.expectedHash !== undefined && sha256Hex(bytes) !== options.expectedHash) throw staleWrite(path, sha256Hex(bytes));
      await this.writeDocument(path, text, true);
    });
  }

  async deleteDatabaseView(databaseId: string, viewId: string, options: ConditionalWriteOptions = {}): Promise<void> {
    return withVaultRootLock(this.root, async () => {
      if (!isUuidV4(databaseId) || !isUuidV4(viewId)) throw new StorageError('NOT_FOUND', 'Saved view was not found');
      const path = databaseViewPath(databaseId, viewId);
      const absolute = await this.validateInternalPath(path);
      const bytes = await this.readBytesAt(absolute, path);
      const currentHash = sha256Hex(bytes);
      if (options.expectedHash !== undefined && currentHash !== options.expectedHash) throw staleWrite(path, currentHash);
      try { await unlink(absolute); } catch (error) { if (isMissing(error)) throw new StorageError('NOT_FOUND', `Saved view "${viewId}" was not found`, { path }); throw storageFailure(error, 'Delete saved view', path); }
    });
  }

  /** Reads persistent saved-view ordering, ignoring deleted or unknown IDs. */
  async readDatabaseViewOrder(databaseId: string): Promise<DatabaseViewOrder> {
    if (!isUuidV4(databaseId)) throw new StorageError('INVALID_INPUT', 'Database ID must be a lowercase UUID v4');
    return withVaultRootLock(this.root, async () => {
      const stored = await this.readDatabaseViewOrderUnlocked(databaseId);
      const existingIds = (await this.parseDatabaseViewsStrict())
        .filter(({ view }) => view.databaseId === databaseId)
        .map(({ view }) => view.id);
      return { ...stored, viewIds: resolveDatabaseViewOrder(existingIds, stored.viewIds) };
    });
  }

  /**
   * Atomically replaces one database's ordering manifest under the vault-root
   * lock. The order must name every current view exactly once; duplicate,
   * unknown, deleted, or omitted IDs are rejected before any write.
   */
  async writeDatabaseViewOrder(databaseId: string, viewIds: string[], options: { expectedHash: string | null }): Promise<DatabaseViewOrder> {
    return withVaultRootLock(this.root, async () => {
      if (!isUuidV4(databaseId)) throw new StorageError('INVALID_INPUT', 'Database ID must be a lowercase UUID v4');
      if (!Array.isArray(viewIds)) throw new StorageError('INVALID_INPUT', 'View order must be an array of saved-view IDs');
      for (const id of viewIds) {
        if (typeof id !== 'string' || !isUuidV4(id)) throw new StorageError('INVALID_INPUT', 'View order IDs must be lowercase UUID v4 values');
      }
      const unique = new Set(viewIds);
      if (unique.size !== viewIds.length) {
        throw new StorageError('INVALID_INPUT', 'View order contains duplicate saved-view IDs', { details: { ids: viewIds.filter((id, index) => viewIds.indexOf(id) !== index) } });
      }
      const existingIds = (await this.parseDatabaseViewsStrict())
        .filter(({ view }) => view.databaseId === databaseId)
        .map(({ view }) => view.id);
      const unknown = viewIds.filter((id) => !existingIds.includes(id));
      if (unknown.length > 0) {
        throw new StorageError('INVALID_INPUT', 'View order references saved views that do not belong to this database', { details: { ids: unknown } });
      }
      const omitted = existingIds.filter((id) => !unique.has(id));
      if (omitted.length > 0) {
        throw new StorageError('INVALID_INPUT', 'View order must include every saved view of this database', { details: { ids: omitted } });
      }

      const current = await this.readDatabaseViewOrderUnlocked(databaseId);
      if (options.expectedHash === null) {
        if (current.hash !== null) throw staleWrite(current.path, current.hash);
      } else if (current.hash !== options.expectedHash) {
        throw staleWrite(current.path, current.hash ?? undefined);
      }

      const next = { databaseId, revision: current.revision + 1, viewIds: [...viewIds] };
      const text = serializeDatabaseViewOrder(next);
      const path = databaseViewOrderPath(databaseId);
      const absolute = await this.validateInternalPath(path);
      try { await writeFileAtomic(absolute, text); } catch (error) { throw storageFailure(error, 'Write saved-view order', path); }
      return { ...next, path, hash: sha256Hex(text) };
    });
  }

  /** Caller must hold the vault root lock. */
  private async readDatabaseViewOrderUnlocked(databaseId: string): Promise<DatabaseViewOrder> {
    const file = await this.readDatabaseViewOrderFileUnlocked(databaseId);
    if (file === null) return { databaseId, viewIds: [], revision: 0, path: databaseViewOrderPath(databaseId), hash: null };
    return { databaseId, viewIds: file.viewIds, revision: file.revision, path: file.path, hash: file.hash };
  }

  /** Raw ordering manifests for portable export and backups. */
  async listDatabaseViewOrderFiles(): Promise<DatabaseViewOrderFileSnapshot[]> {
    return withVaultRootLock(this.root, () => this.listDatabaseViewOrderFilesUnlocked());
  }

  async readDatabaseViewOrderFile(databaseId: string): Promise<DatabaseViewOrderFileSnapshot | null> {
    if (!isUuidV4(databaseId)) throw new StorageError('INVALID_INPUT', 'Database ID must be a lowercase UUID v4');
    return withVaultRootLock(this.root, () => this.readDatabaseViewOrderFileUnlocked(databaseId));
  }

  /** Caller must hold the vault root lock. */
  private async listDatabaseViewOrderFilesUnlocked(): Promise<DatabaseViewOrderFileSnapshot[]> {
    const directory = resolveInsideRoot(this.root, `${DATABASE_VIEW_ORDER_DIR}/database-views`);
    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if (isMissing(error)) return [];
      if ((error as NodeJS.ErrnoException).code === 'ENOTDIR') {
        throw new StorageError('INVALID_CONTENT', 'Saved-view order storage must be a directory', { path: `${DATABASE_VIEW_ORDER_DIR}/database-views` });
      }
      throw storageFailure(error, 'Read saved-view order directory', `${DATABASE_VIEW_ORDER_DIR}/database-views`);
    }
    names.sort();
    const files: DatabaseViewOrderFileSnapshot[] = [];
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const match = /^([0-9a-f-]{36})\.json$/.exec(name);
      if (match === null || !isUuidV4(match[1]!)) {
        throw new StorageError('INVALID_CONTENT', `Unexpected file in saved-view order storage: "${name}"`, { path: `${DATABASE_VIEW_ORDER_DIR}/database-views/${name}` });
      }
      const file = await this.readDatabaseViewOrderFileUnlocked(match[1]!);
      if (file !== null) files.push(file);
    }
    return files;
  }

  /** Caller must hold the vault root lock. */
  private async readDatabaseViewOrderFileUnlocked(databaseId: string): Promise<DatabaseViewOrderFileSnapshot | null> {
    const path = databaseViewOrderPath(databaseId);
    const absolute = await this.validateInternalPath(path);
    let bytes: Buffer;
    try {
      bytes = await this.readBytesAt(absolute, path);
    } catch (error) {
      if (error instanceof StorageError && error.code === 'NOT_FOUND') return null;
      throw error;
    }
    let text: string;
    let parsed;
    try { text = decodeVaultText(bytes, path); parsed = parseDatabaseViewOrder(text); }
    catch (error) { throw wrapContentError(error, path); }
    if (parsed.databaseId !== databaseId) {
      throw new StorageError('INVALID_CONTENT', `View order at "${path}" belongs to database "${parsed.databaseId}"`, { path, details: { ids: [parsed.databaseId, databaseId] } });
    }
    return { databaseId, path, text, rawBytes: Buffer.from(bytes), hash: sha256Hex(bytes), revision: parsed.revision, viewIds: parsed.viewIds };
  }

  async snapshot(): Promise<VaultEntry[]> {
    return withVaultRootLock(this.root, () => this.snapshotUnlocked());
  }

  /** Reads the parsed note and schema data required by database rows under one root lock and one vault walk. */
  async databaseRowsSnapshot(): Promise<DatabaseRowsVaultSnapshot> {
    if (this.disposed) throw new Error('Vault has been disposed.');
    return withVaultRootLock(this.root, () => this.databaseRowsSnapshotUnlocked());
  }

  /** Start independent watcher/reconciliation ownership for API query snapshots. */
  startDatabaseSnapshotLifecycle(options: SnapshotReconcilerOptions = {}): void {
    if (this.disposed) throw new Error('Vault has been disposed.');
    if (this.databaseSnapshotReconciler) return;
    const reconciler = new SnapshotReconciler(this.root, () => this.databaseRowsSnapshot(), options);
    this.databaseSnapshotReconciler = reconciler;
    reconciler.start();
  }

  async databaseRowsSnapshotForQuery(): Promise<DatabaseRowsVaultSnapshot> {
    if (this.disposed) throw new Error('Vault has been disposed.');
    this.startDatabaseSnapshotLifecycle();
    return this.databaseSnapshotReconciler!.get();
  }

  invalidateDatabaseRowsSnapshot(): void {
    this.databaseSnapshotReconciler?.invalidate();
  }

  get databaseRowsSnapshotMetrics(): DatabaseRowsSnapshotMetrics | undefined {
    return this.lastDatabaseRowsMetrics;
  }

  get databaseSnapshotReconciliationMetrics(): Pick<SnapshotReconcilerType<DatabaseRowsVaultSnapshot>, 'state' | 'lastStartedAt' | 'lastCompletedAt' | 'lastDurationMs'> | undefined {
    return this.databaseSnapshotReconciler;
  }

  /** Caller must hold the vault root lock. */
  private async databaseRowsSnapshotUnlocked(): Promise<DatabaseRowsVaultSnapshot> {
      const startedAt = performance.now();
      let stable: Awaited<ReturnType<FileSystemVault['captureDatabaseRowsFiles']>> | undefined;
      let filesRead = 0;
      let bytesRead = 0;
      let noteFilesRead = 0;
      let databaseFilesRead = 0;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const first = await this.captureDatabaseRowsFiles();
          filesRead += first.filesRead;
          bytesRead += first.bytesRead;
          noteFilesRead += first.noteFilesRead;
          databaseFilesRead += first.databaseFilesRead;
          if (await this.verifyDatabaseRowsMembership(first)) { stable = first; break; }
        } catch (error) {
          if (!(error instanceof StorageError) || error.code !== 'CONFLICT') throw error;
        }
      }
      if (!stable) throw new StorageError('CONFLICT', 'Vault files changed repeatedly while database rows were being reconciled; retry the request.', { path: this.root });
      this.lastDatabaseRowsMetrics = {
        durationMs: Math.max(0, performance.now() - startedAt),
        filesRead,
        bytesRead,
        noteFilesRead,
        databaseFilesRead,
      };
      if (this.databaseRowsCache?.manifest === stable.manifest) return this.databaseRowsCache.snapshot;
      const files = stable.files!;
      const notes: DatabaseRowsVaultSnapshot['notes'] = [];
      const seenNotes = new Map<string, string>();
      for (const [path, file] of files) if (file.kind === 'note') {
        let note: Note;
        try { note = parseNote(decodeVaultText(file.bytes, path), path); }
        catch (error) { throw wrapContentError(error, path); }
        const previous = seenNotes.get(note.id);
        if (previous !== undefined) throw new StorageError('DUPLICATE_ID', `Note ID "${note.id}" is used by both "${previous}" and "${path}"`, { details: { ids: [note.id], paths: [previous, path] } });
        seenNotes.set(note.id, path);
        notes.push({ note, hash: file.hash });
      }
      const databases: DatabaseRowsVaultSnapshot['databases'] = [];
      for (const [path, file] of files) if (file.kind === 'database') {
        let database: DatabaseDefinition;
        try {
          database = parseDatabase(decodeVaultText(file.bytes, path));
        } catch (error) { throw wrapContentError(error, path); }
        const expected = databasePath(database.id);
        if (path !== expected) throw new StorageError('INVALID_CONTENT', `Database ID "${database.id}" must be stored at "${expected}", found "${path}"`, { path, details: { ids: [database.id], paths: [path] } });
        databases.push({ database, hash: file.hash });
      }
      const snapshot = { notes, databases };
      if (this.disposed) throw new Error('Vault has been disposed.');
      this.databaseRowsCache = { manifest: stable.manifest, snapshot };
      return snapshot;
  }

  private async captureDatabaseRowsFiles(): Promise<{ manifest: string; filesRead: number; bytesRead: number; noteFilesRead: number; databaseFilesRead: number; files: Map<string, { kind: 'note' | 'database'; bytes: Buffer; hash: string; stat: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint } }> }> {
    const { entries, issues } = await walkVault(this.root);
    const databaseIssue = issues.find((issue) => issue.path === 'databases' || issue.path.startsWith('databases/'));
    if (databaseIssue) throw new StorageError('INVALID_CONTENT', databaseIssue.message, { path: databaseIssue.path });
    const relevant = entries.filter((entry) => entry.kind === 'note' || entry.kind === 'database');
    const files = new Map<string, { kind: 'note' | 'database'; bytes: Buffer; hash: string; stat: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint } }>();
    let bytesRead = 0;
    for (let offset = 0; offset < relevant.length; offset += 32) {
      const batch = relevant.slice(offset, offset + 32);
      const reads = await Promise.allSettled(batch.map(async (entry) => {
        const before = await lstat(entry.absolute, { bigint: true });
        if (!before.isFile()) throw new StorageError('CONFLICT', `File changed type during database snapshot: ${entry.path}`, { path: entry.path });
        const bytes = await this.readBytes(entry);
        const after = await lstat(entry.absolute, { bigint: true });
        if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
          throw new StorageError('CONFLICT', `File changed while database snapshot was being captured: ${entry.path}`, { path: entry.path });
        }
        return { entry, bytes, after };
      }));
      for (const read of reads) {
        if (read.status === 'rejected') throw read.reason;
        const { entry, bytes, after } = read.value;
        bytesRead += bytes.byteLength;
        files.set(entry.path, { kind: entry.kind as 'note' | 'database', bytes, hash: sha256Hex(bytes), stat: { dev: after.dev, ino: after.ino, size: after.size, mtimeNs: after.mtimeNs, ctimeNs: after.ctimeNs } });
      }
    }
    const manifest = createHash('sha256').update([...files].map(([path, file]) => `${path}\0${file.kind}\0${file.hash}\n`).join('')).digest('hex');
    const noteFilesRead = [...files.values()].filter((file) => file.kind === 'note').length;
    return { manifest, files, filesRead: files.size, bytesRead, noteFilesRead, databaseFilesRead: files.size - noteFilesRead };
  }

  /** Rewalk membership and verify each captured inode/version after reading; metadata never replaces content hashes. */
  private async verifyDatabaseRowsMembership(captured: Awaited<ReturnType<FileSystemVault['captureDatabaseRowsFiles']>>): Promise<boolean> {
    const { entries, issues } = await walkVault(this.root);
    if (issues.some((issue) => issue.path === 'databases' || issue.path.startsWith('databases/'))) return false;
    const relevant = entries.filter((entry) => entry.kind === 'note' || entry.kind === 'database');
    if (relevant.length !== captured.files.size || relevant.some((entry) => !captured.files.has(entry.path))) return false;
    for (let offset = 0; offset < relevant.length; offset += 64) {
      const batch = relevant.slice(offset, offset + 64);
      const stats = await Promise.allSettled(batch.map((entry) => lstat(entry.absolute, { bigint: true })));
      for (const [index, result] of stats.entries()) {
        if (result.status === 'rejected') return false;
        const current = result.value;
        const prior = captured.files.get(batch[index]!.path)!.stat;
        if (!current.isFile() || prior.dev !== current.dev || prior.ino !== current.ino || prior.size !== current.size || prior.mtimeNs !== current.mtimeNs || prior.ctimeNs !== current.ctimeNs) return false;
      }
    }
    return true;
  }

  async snapshotWithPropertyCatalog(): Promise<{ entries: VaultEntry[]; propertyCatalog: PropertyCatalogFile | null }> {
    return withVaultRootLock(this.root, async () => {
      await new CopyOperationJournal(this.root).assertNoUnresolved();
      await assertNoUnresolvedPublicationEvidence(this.root);
      return { entries: await this.snapshotUnlocked(), propertyCatalog: await this.readPropertyCatalogFileUnlocked() };
    });
  }

  /** Captures every Nodus-managed portable resource while holding one root lock. */
  async snapshotForPortableExport(): Promise<PortableExportSnapshot> {
    return withVaultRootLock(this.root, () => this.snapshotForPortableExportUnlocked());
  }

  /** Caller must hold the root lock. */
  private async snapshotForPortableExportUnlocked(allowedImportOperationId?: string): Promise<PortableExportSnapshot> {
    await new CopyOperationJournal(this.root).assertNoUnresolved();
    await assertNoUnresolvedPublicationEvidence(this.root);
    const entries = await this.snapshotUnlocked(allowedImportOperationId);
    const propertyCatalog = await this.readPropertyCatalogFileUnlocked();
    const databaseViewOrders = await this.listDatabaseViewOrderFilesUnlocked();
    const automationFiles = await this.listDatabaseAutomationFilesUnlocked();
    const templateFiles = await this.listTemplateFilesUnlocked();
    const represented = new Set([
      ...entries.map((entry) => entry.path),
      ...databaseViewOrders.map((entry) => entry.path),
      ...automationFiles.map((entry) => entry.path),
      ...templateFiles.map((entry) => entry.path),
      ...(propertyCatalog ? [propertyCatalog.path] : []),
    ]);
    const excluded: Array<{ path: string; reason: string }> = [];
    await this.collectPortableExclusions(this.root, '', represented, excluded);
    return { entries, propertyCatalog, databaseViewOrders, automationFiles, templateFiles, folders: (await walkVault(this.root)).folders, excluded };
  }

  /** Inventory non-portable paths under the same lock; never follows symlinks. */
  private async collectPortableExclusions(root: string, relative: string, represented: Set<string>, excluded: Array<{ path: string; reason: string }>): Promise<void> {
    const children = await readdir(root, { withFileTypes: true });
    children.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const child of children) {
      const path = relative === '' ? child.name : `${relative}/${child.name}`;
      if (path === '.nodus-vault-write.lock' || path === IMPORT_TRANSACTION_DIR || path.startsWith(`${TEMPLATE_APPLY_TRANSACTION_PREFIX}`)) continue;
      if (child.isSymbolicLink()) { excluded.push({ path, reason: 'Symbolic links are not followed by portable export.' }); continue; }
      if (child.isDirectory()) {
        if (child.name.startsWith('.') && ![DATABASE_VIEW_ORDER_DIR, '.nodus-automations', '.nodus-templates'].includes(path)) {
          excluded.push({ path, reason: 'Hidden user data is not part of the portable resource contract.' });
          continue;
        }
        await this.collectPortableExclusions(join(root, child.name), path, represented, excluded);
        continue;
      }
      if (!child.isFile()) { excluded.push({ path, reason: 'Unsupported filesystem entry type.' }); continue; }
      if (!represented.has(path)) excluded.push({ path, reason: 'File type is not supported by the portable export format.' });
    }
  }

  async readPropertyCatalogFile(): Promise<PropertyCatalogFile | null> {
    return withVaultRootLock(this.root, () => this.readPropertyCatalogFileUnlocked());
  }

  private async snapshotUnlocked(allowedImportOperationId?: string): Promise<VaultEntry[]> {
    await this.assertTemplateTransactionsSnapshotSafe();
    await this.assertImportTransactionsSnapshotSafe(allowedImportOperationId);
    const notes = await this.parseNotesStrict();
    const databases = await this.parseDatabasesStrict();
    const views = await this.parseDatabaseViewsStrict();
    const walked = await walkVault(this.root);
    const attachmentIssues = walked.issues.filter((issue) => issue.path === ATTACHMENTS_DIR || issue.path.startsWith(`${ATTACHMENTS_DIR}/`));
    if (attachmentIssues.length > 0) throw new StorageError('INVALID_CONTENT', 'Attachment storage contains invalid entries.', { details: { issues: attachmentIssues.map((issue) => `${issue.path}: ${issue.message}`) } });
    const attachments: VaultEntry[] = [];
    for (const entry of walked.entries) {
      if (entry.kind !== 'attachment') continue;
      const bytes = await this.readAttachmentBytesAt(entry.absolute, entry.path);
      validateAttachmentBytes(entry.path, bytes);
      attachments.push({ kind: 'attachment', id: attachmentPathId(entry.path)!, path: entry.path, text: '', rawBytes: Buffer.from(bytes) });
    }

    return [
      ...notes.map(({ note, text, bytes }) => ({
        kind: 'note' as const,
        id: note.id,
        path: note.path,
        text,
        rawBytes: Buffer.from(bytes),
      })),
      ...databases.map(({ database, text, bytes }) => ({
        kind: 'database' as const,
        id: database.id,
        path: databasePath(database.id),
        text,
        rawBytes: Buffer.from(bytes),
      })),
      ...views.map(({ view, text, bytes, path }) => ({ kind: 'database-view' as const, id: view.id, path, text, rawBytes: Buffer.from(bytes) })),
      ...attachments,
    ];
  }

  private async assertTemplateTransactionsSnapshotSafe(): Promise<void> {
    let children: Dirent[];
    try { children = await readdir(this.root, { withFileTypes: true }); }
    catch (error) { throw storageFailure(error, 'Inspect template-application transactions before snapshot', '.'); }
    for (const child of children.filter((entry) => entry.name.startsWith(TEMPLATE_APPLY_TRANSACTION_PREFIX))) {
      const transactionPath = child.name;
      const transactionId = transactionPath.slice(TEMPLATE_APPLY_TRANSACTION_PREFIX.length);
      if (!isUuidV4(transactionId) || child.isSymbolicLink() || !child.isDirectory()) {
        throw new StorageError('PARTIAL_WRITE', 'An unrecognized template-application transaction entry prevents a consistent backup or export. Preserve it for inspection.', { details: { paths: [transactionPath] } });
      }
      let manifest: TemplateApplyTransactionManifest | null;
      try { manifest = await this.readTemplateApplyTransaction(transactionPath); }
      catch (error) {
        throw new StorageError('PARTIAL_WRITE', `Template-application recovery journal is unreadable; a consistent backup or export cannot be guaranteed: ${describe(error)}`, { cause: error, details: { paths: [transactionPath] } });
      }
      if (manifest === null || manifest.state !== 'committed') {
        throw new StorageError('PARTIAL_WRITE', 'An interrupted database template application prevents a consistent backup or export. Retry an explicit database template apply to attempt recovery, then try again.', { details: { paths: [transactionPath] } });
      }
    }
  }

  private async assertImportTransactionsSnapshotSafe(allowedOperationId?: string): Promise<void> {
    const operations = await this.listImportOperationsUnlocked();
    const incomplete = operations.filter((operation) => operation.operationId !== allowedOperationId && ['staging', 'staged', 'publishing', 'recovery-required', 'corrupt'].includes(operation.state));
    if (incomplete.length > 0) {
      const paths = incomplete.map((operation) => `${IMPORT_TRANSACTION_DIR}/${operation.operationId}`);
      throw new StorageError('PARTIAL_WRITE', 'An incomplete or corrupt import transaction prevents a consistent backup or export. Preserve the journal and recover or inspect it before taking a snapshot.', { details: { paths } });
    }
  }

  async checkHealth(): Promise<StorageHealth> {
    const { entries, issues } = await walkVault(this.root);
    const notes: NoteSummary[] = [];
    const databases: DatabaseSummary[] = [];
    const databaseViews: import('../contracts.js').DatabaseViewSummary[] = [];
    const notePathsById = new Map<string, string[]>();

    for (const entry of entries) {
      if (entry.kind === 'temp') {
        issues.push(await this.templateTransactionHealthIssue(entry.path, entry.absolute));
        continue;
      }

      if (entry.kind === 'attachment') {
        try { validateAttachmentBytes(entry.path, await this.readAttachmentBytesAt(entry.absolute, entry.path)); }
        catch (error) { issues.push(contentIssue(error, entry.path)); }
        continue;
      }

      if (entry.kind === 'note') {
        try {
          const note = parseNote(await this.readText(entry), entry.path);
          notes.push(summaryOf(note));
          const paths = notePathsById.get(note.id) ?? [];
          paths.push(entry.path);
          notePathsById.set(note.id, paths);
        } catch (error) {
          issues.push(contentIssue(error, entry.path));
        }
        continue;
      }

      try {
        const text = await this.readText(entry);
        if (entry.kind === 'database-view') {
          const view = parseDatabaseView(text);
          if (entry.path !== databaseViewPath(view.databaseId, view.id)) throw new StorageError('INVALID_CONTENT', 'Saved view ID must match its path', { path: entry.path });
          const bytes = await this.readBytes(entry);
          databaseViews.push({ view, path: entry.path, hash: sha256Hex(bytes) });
          continue;
        }
        const database = parseDatabase(text);
        if (entry.path !== databasePath(database.id)) {
          throw new StorageError(
            'INVALID_CONTENT',
            `Database ID "${database.id}" must be stored at "${databasePath(database.id)}"`,
            { path: entry.path },
          );
        }
        databases.push({
          id: database.id,
          name: database.name,
          path: entry.path,
          propertyCount: database.properties.length,
        });
      } catch (error) {
        issues.push(contentIssue(error, entry.path));
      }
    }

    for (const [id, paths] of notePathsById) {
      if (paths.length < 2) continue;
      for (const path of paths) {
        const others = paths.filter((other) => other !== path);
        issues.push({
          code: 'DUPLICATE_ID',
          path,
          message: `Note ID "${id}" is also used by ${others.join(', ')}`,
        });
      }
    }

    await this.inspectTemplateHealth(issues);

    try {
      // Health is also called from diagnostics while a writer owns the vault
      // lock. Journals use atomic replacement, so inspect them without waiting
      // on that lock to avoid blocking the active-writer health report.
      for (const operation of await this.listImportOperationsUnlocked()) {
        if (['staging', 'staged', 'publishing', 'recovery-required', 'corrupt'].includes(operation.state)) {
          issues.push({
            code: operation.state === 'corrupt' ? 'INVALID_CONTENT' : 'INCOMPLETE_WRITE',
            path: `${IMPORT_TRANSACTION_DIR}/${operation.operationId}`,
            message: operation.state === 'corrupt'
              ? `Import recovery data needs manual inspection: ${operation.failure?.message ?? 'journal validation failed'}`
              : `Import operation ${operation.state} requires review in Settings → Backup & restore. Its recovery journal and staged resources are preserved.`,
          });
        }
      }
    } catch (error) {
      issues.push({ code: 'INCOMPLETE_WRITE', path: IMPORT_TRANSACTION_DIR, message: `Could not inspect import recovery state: ${describe(error)}. Preserve this directory and inspect it before further imports.` });
    }

    return {
      notes: sortByPath(notes),
      databases: sortByPath(databases),
      databaseViews: sortByPath(databaseViews),
      issues: issues.sort((left, right) =>
        left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
      ),
    };
  }

  private async inspectTemplateHealth(issues: StorageIssue[]): Promise<void> {
    const directoryPath = TEMPLATE_CATALOG_DIR;
    const directory = resolveInsideRoot(this.root, directoryPath);
    let info;
    try {
      await assertInsideRoot(this.root, directory, directoryPath);
      info = await lstat(directory);
    } catch (error) {
      if (isMissing(error)) return; // The catalog is optional; no directory is normal.
      issues.push(templateHealthIssue(error, directoryPath));
      return;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      issues.push({
        code: 'UNSAFE_PATH',
        path: directoryPath,
        message: `Template storage must be a regular directory. Move or preserve the current entry, then restore a real "${directoryPath}" directory; health checks never replace it.`,
      });
      return;
    }

    let children: Dirent[];
    try { children = await this.readTemplateStorageChildren(directory); }
    catch (error) {
      issues.push(templateHealthIssue(error, directoryPath));
      return;
    }
    children.sort((left, right) => left.name.localeCompare(right.name));
    let catalog: Dirent | undefined;
    for (const child of children) {
      const path = `${directoryPath}/${child.name}`;
      if (child.name === 'templates.json') { catalog = child; continue; }
      if (child.name.startsWith(TEMP_PREFIX)) {
        issues.push({ code: 'INCOMPLETE_WRITE', path, message: 'Interrupted temporary file in template storage. Preserve it while checking for an active writer; do not delete it until its contents and purpose are understood.' });
      } else {
        issues.push({ code: 'INVALID_CONTENT', path, message: `Unexpected entry in template storage. Move it outside "${directoryPath}" or restore a recognized template catalog; health checks do not change files.` });
      }
    }
    // Empty directories and missing catalogs are valid because the catalog is optional.
    if (catalog === undefined) return;
    const catalogPath = `${directoryPath}/templates.json`;
    if (catalog.isSymbolicLink() || !catalog.isFile()) {
      issues.push({ code: 'UNSAFE_PATH', path: catalogPath, message: 'Template catalog must be a regular file. Preserve its current target and replace the catalog entry with a regular file or restore it from backup.' });
      return;
    }
    try {
      const absolute = resolveInsideRoot(this.root, catalogPath);
      await assertInsideRoot(this.root, absolute, catalogPath);
      const bytes = await this.readBytesAt(absolute, catalogPath);
      parseTemplates(decodeVaultText(bytes, catalogPath));
    } catch (error) {
      issues.push(templateHealthIssue(error, catalogPath));
    }
  }

  private async readTemplateStorageChildren(directory: string): Promise<Dirent[]> {
    return readdir(directory, { withFileTypes: true });
  }

  private async templateTransactionHealthIssue(path: string, absolute: string): Promise<StorageIssue> {
    const generic: StorageIssue = {
      code: 'INCOMPLETE_WRITE', path,
      message: 'Temporary file from an active or interrupted write; stop vault writers and preserve and inspect it before cleanup',
    };
    if (!path.startsWith(TEMPLATE_APPLY_TRANSACTION_PREFIX)) return generic;
    try {
      const transactionId = path.slice(TEMPLATE_APPLY_TRANSACTION_PREFIX.length);
      if (!isUuidV4(transactionId)) return { ...generic, message: 'Unrecognized template-application staging path. Preserve it and inspect it before cleanup.' };
      const directoryInfo = await lstat(absolute);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) return { ...generic, message: 'Template-application staging path is not a regular directory. Preserve it and inspect it before cleanup.' };
      const manifestPath = join(path, 'manifest.json');
      const manifestAbsolute = await this.validateInternalPath(manifestPath);
      const manifestBytes = await this.readBytesAt(manifestAbsolute, manifestPath);
      const manifest = parseTemplateApplyTransactionManifest(decodeVaultText(manifestBytes, manifestPath));
      const source = ` for template ${manifest.sourceTemplateId}`;
      return {
        code: 'INCOMPLETE_WRITE', path,
        message: manifest.state === 'committed'
          ? `Database template application${source} completed, but its staging journal could not be cleaned up. A later explicit database template apply will finish journal cleanup; preserve this directory until then.`
          : `Database template application${source} was interrupted. A later explicit database template apply attempts to roll back using staged-file identity checks before retrying. Preserve this directory; if recovery reports a conflict, inspect the listed files and restore or move them manually.`,
      };
    } catch (error) {
      return {
        ...generic,
        message: `Template-application recovery journal is unreadable or invalid (${describe(error)}). Preserve this directory and its listed target files; do not delete or retry blindly.`,
      };
    }
  }

  async applyImport(plan: ImportPlan, options: ImportOptions = {}): Promise<ImportReport> {
    return withVaultRootLock(this.root, async () => {
      try {
        await this.assertTransferAdmissionUnlocked();
        if (options.atomicNewFiles) await this.recoverTemplateApplyTransactionsUnlocked();
        return await this.applyImportLocked(plan, options);
      } finally {
        this.noteSnapshot.clear();
      }
    });
  }

  /** Executes only preview-bound decisions through a durable, recoverable publication journal. */
  async applyReviewedImport(
    plan: ImportPlan,
    binding: ImportPreviewBinding,
    decisions: ImportConflictDecision[],
  ): Promise<import('../contracts.js').ImportExecutionReport> {
    validateImportResourceDecisions(binding, decisions);
    if (resolve(this.root) !== binding.destinationPath) throw new StorageError('STALE_PREVIEW', 'The active destination vault differs from the reviewed preview. Create a new preview in this workspace.');
    if (fingerprintPlan(plan) !== binding.sourceFingerprint) throw new StorageError('STALE_PREVIEW', 'The import source no longer matches the reviewed preview. Create a new preview.');
    const selectedPlan = selectImportPlan(plan, decisions);
    const chosen = decisions.filter((decision) => decision.choice !== 'skip');
    const operationId = randomUUID();
    const startedAt = new Date().toISOString();
    if (chosen.length === 0) return {
      operationId, state: 'completed', startedAt, completedAt: new Date().toISOString(),
      counts: { notes: 0, databases: 0, databaseViews: 0 },
      resources: decisions.map((decision) => ({ kind: decision.kind, id: decision.id, path: decision.path, decision: decision.choice, status: 'skipped' })),
    };
    const stagedFiles = new Map<string, Buffer>();
    const stagedPaths = new Map<string, string>();
    const resources: ImportTransactionFile[] = [];
    const payloads: Array<{ resource: ImportTransactionFile; bytes: Buffer }> = [];
    for (const [index, decision] of chosen.entries()) {
      const bindingResource = binding.resourceBindings!.find((resource) => resource.kind === decision.kind && resource.id === decision.id && resource.path === decision.path)!;
      const bytes = Buffer.from(planResourceBytes(plan, decision.kind, decision.id, decision.path));
      if (sha256Hex(bytes) !== bindingResource.sourceSha256) throw new StorageError('STALE_PREVIEW', `Source resource ${decision.path} changed after preview.`, { path: decision.path });
      const resource: ImportTransactionFile = {
        kind: decision.kind, id: decision.id, path: decision.path,
        decision: decision.choice as 'add' | 'replace', sourceSha256: bindingResource.sourceSha256,
        size: bytes.byteLength, stagedName: `resource-${String(index).padStart(6, '0')}.bin`,
        destinationSha256: bindingResource.destinationSha256 ?? null, publication: 'staged',
      };
      resources.push(resource);
      payloads.push({ resource, bytes });
    }
    const transactionDirectory = join(this.root, IMPORT_TRANSACTION_DIR, operationId);
    const stagedDirectory = join(transactionDirectory, 'staged');
    const backupDirectory = join(transactionDirectory, 'backup');
    let journal: ImportTransactionJournal = {
      format: 'nodus-import-transaction', version: 1, operationId, state: 'staging',
      sourceFingerprint: binding.sourceFingerprint, destinationFingerprint: binding.destinationFingerprint,
      startedAt, updatedAt: new Date().toISOString(), files: resources, decisions: decisions.map((decision) => ({ ...decision })), folders: [],
    };
    await withVaultRootLock(this.root, async () => {
      await this.assertTransferAdmissionUnlocked();
      await this.ensureImportTransactionRoot();
      await mkdir(transactionDirectory, { mode: 0o700 });
      try { await this.writeImportJournal(transactionDirectory, journal); }
      catch (error) {
        await this.removeImportTransactionDirectory(transactionDirectory).catch(() => undefined);
        throw error;
      }
    });
    try {
      await mkdir(stagedDirectory, { mode: 0o700 });
      await mkdir(backupDirectory, { mode: 0o700 });
      for (const { resource, bytes } of payloads) {
        const stagedPath = join(stagedDirectory, resource.stagedName);
        await this.writeImportStagedFile(stagedPath, bytes);
        const staged = await readFile(stagedPath);
        if (sha256Hex(staged) !== resource.sourceSha256 || staged.byteLength !== resource.size) throw new StorageError('INVALID_CONTENT', `Could not verify staged resource ${resource.path}.`, { path: resource.path });
        stagedFiles.set(resource.path, staged);
        stagedPaths.set(resource.path, stagedPath);
      }
    } catch (error) {
      await this.removeImportTransactionDirectory(transactionDirectory).catch(() => undefined);
      throw error;
    }
    journal = { ...journal, state: 'staged', updatedAt: new Date().toISOString() };
    await this.writeImportJournal(transactionDirectory, journal);

    try {
      const counts = await withVaultRootLock(this.root, async () => {
        const current = await this.snapshotForPortableExportUnlocked(operationId);
        if (fingerprintSnapshot(current) !== binding.destinationFingerprint) throw new StorageError('STALE_PREVIEW', 'The destination changed after preview. Create a new preview and review conflicts again.');
        this.assertReviewedDestination(current, binding, chosen);
        await this.validateReviewedImportDependencies(selectedPlan);
        journal = { ...journal, baselineResources: snapshotResourceInventory(current), baselineFolders: [...current.folders], baselineExcluded: current.excluded.map((item) => ({ ...item })) };
        const currentByResource = snapshotResourceBytes(current);
        for (const resource of journal.files) {
          await this.validateInternalPath(resource.path);
          if (resource.decision === 'replace') {
            const original = currentByResource.get(JSON.stringify([resource.kind, resource.id, resource.path]));
            if (!original || sha256Hex(original) !== resource.destinationSha256) throw new StorageError('STALE_PREVIEW', `The replacement target ${resource.path} no longer matches the preview.`, { path: resource.path });
            const backupName = `resource-${String(resources.indexOf(resource)).padStart(6, '0')}.bin`;
            await writeFileAtomic(join(backupDirectory, backupName), original, { mode: 0o600 });
            resource.backupName = backupName;
          }
        }
        journal = { ...journal, state: 'publishing', folders: this.importDirectories(selectedPlan, journal.files).map((path) => ({ path, state: 'pending' })), updatedAt: new Date().toISOString() };
        await this.writeImportJournal(transactionDirectory, journal);
        try {
          await this.ensureImportDirectories(transactionDirectory, journal);
          const report = await this.applyImportLocked(
            selectedPlan, { overwrite: true }, stagedFiles,
            new Set(journal.files.filter((file) => file.decision === 'add').map((file) => file.path)), stagedPaths,
            async (path) => {
              const file = journal.files.find((item) => item.path === path);
              if (!file) return;
              const info = await lstat(await this.validateInternalPath(path), { bigint: true });
              file.publication = 'published'; file.publishedDev = String(info.dev); file.publishedIno = String(info.ino);
              journal = { ...journal, updatedAt: new Date().toISOString() };
              await this.writeImportJournal(transactionDirectory, journal);
            },
            async (path, temporaryPath) => {
              const file = journal.files.find((item) => item.path === path);
              if (!file || file.decision !== 'replace') return;
              const info = await lstat(temporaryPath, { bigint: true });
              if (!info.isFile() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', `Replacement temporary file is not regular: ${path}.`, { path });
              file.publication = 'pending';
              file.publishedDev = String(info.dev);
              file.publishedIno = String(info.ino);
              file.replacementTempName = basename(temporaryPath);
              journal = { ...journal, updatedAt: new Date().toISOString() };
              await this.writeImportJournal(transactionDirectory, journal);
            },
          );
          const after = await this.snapshotForPortableExportUnlocked(operationId);
          const afterByResource = snapshotResourceBytes(after);
          for (const resource of journal.files) {
            const actual = afterByResource.get(JSON.stringify([resource.kind, resource.id, resource.path]));
            if (!actual || sha256Hex(actual) !== resource.sourceSha256 || actual.byteLength !== resource.size) throw new StorageError('INVALID_CONTENT', `Published resource failed final verification: ${resource.path}.`, { path: resource.path });
            resource.publication = 'published';
          }
          journal = { ...journal, state: 'committed', updatedAt: new Date().toISOString() };
          await this.writeImportJournal(transactionDirectory, journal);
          return report;
        } catch (error) {
          journal = { ...journal, updatedAt: new Date().toISOString(), failure: { code: error instanceof StorageError ? error.code : 'STORAGE_FAILURE', message: error instanceof Error ? error.message : String(error) } };
          await this.writeImportJournal(transactionDirectory, journal);
          const rollback = await this.rollbackImportJournal(transactionDirectory, journal);
          journal = rollback.journal;
          await this.writeImportJournal(transactionDirectory, journal);
          if (!rollback.complete) throw new StorageError('PARTIAL_WRITE', 'Import publication failed and rollback requires manual recovery. Recovery data was preserved.', { cause: error, details: { paths: journal.files.filter((file) => file.publication !== 'restored').map((file) => file.path) } });
          throw new StorageError('PARTIAL_WRITE', 'Import failed; all changes made by this operation were rolled back.', { cause: error, details: { paths: journal.files.map((file) => file.path) } });
        }
      });
      return {
        operationId, state: 'completed', startedAt, completedAt: new Date().toISOString(), counts,
        resources: decisions.map((decision) => ({ kind: decision.kind, id: decision.id, path: decision.path, decision: decision.choice, status: decision.choice === 'skip' ? 'skipped' : 'published', ...(decision.choice === 'skip' ? {} : { sha256: binding.resourceBindings!.find((resource) => resource.kind === decision.kind && resource.id === decision.id && resource.path === decision.path)!.sourceSha256 }) })),
      };
    } catch (error) {
      if (journal.state === 'staged') {
        const failure = { code: error instanceof StorageError ? error.code : 'STORAGE_FAILURE', message: error instanceof Error ? error.message : String(error) };
        await withVaultRootLock(this.root, async () => {
          journal = { ...journal, updatedAt: new Date().toISOString(), failure };
          await this.writeImportJournal(transactionDirectory, journal);
          const rollback = await this.rollbackImportJournal(transactionDirectory, journal);
          journal = {
            ...rollback.journal,
            ...(rollback.complete ? {} : { state: 'staged' as const }),
            failure,
          };
          await this.writeImportJournal(transactionDirectory, journal);
        }).catch(() => undefined);
      }
      throw error;
    } finally {
      this.noteSnapshot.clear();
    }
  }

  async listImportOperations(): Promise<import('../contracts.js').ImportOperationStatus[]> {
    return withVaultRootLock(this.root, () => this.listImportOperationsUnlocked());
  }

  private async listImportOperationsUnlocked(): Promise<import('../contracts.js').ImportOperationStatus[]> {
      const root = join(this.root, IMPORT_TRANSACTION_DIR);
      let rootInfo;
      try { rootInfo = await lstat(root); }
      catch (error) { if (isMissing(error)) return []; throw error; }
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Import transaction storage must be a real directory.', { path: IMPORT_TRANSACTION_DIR });
      const rootEntries = await readdir(root, { withFileTypes: true });
      const results: import('../contracts.js').ImportOperationStatus[] = [];
      for (const entry of rootEntries.sort((left, right) => left.name.localeCompare(right.name))) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) {
          const now = new Date().toISOString();
          results.push({ operationId: entry.name, state: 'corrupt', startedAt: now, updatedAt: now, resources: [], failure: { code: 'UNSAFE_TRANSACTION_ENTRY', message: 'Unexpected file or symbolic link in import recovery storage. Nodus will not modify it; preserve it for manual inspection.' } });
          continue;
        }
        if (!isUuidV4(entry.name)) {
          const now = new Date().toISOString();
          results.push({ operationId: entry.name, state: 'corrupt', startedAt: now, updatedAt: now, resources: [], failure: { code: 'UNRECOGNIZED_TRANSACTION', message: 'Unrecognized import recovery directory. Preserve it and inspect manually; Nodus will not modify it.' } });
          continue;
        }
        try {
          const journal = await this.readImportJournal(join(this.root, IMPORT_TRANSACTION_DIR, entry.name));
          if (journal.operationId !== entry.name) throw new StorageError('INVALID_CONTENT', 'Import operation ID does not match its journal directory.');
          results.push(importOperationStatus(journal));
        } catch (error) {
          const now = new Date().toISOString();
          results.push({ operationId: entry.name, state: 'corrupt', startedAt: now, updatedAt: now, resources: [], failure: { code: error instanceof StorageError ? error.code : 'INVALID_CONTENT', message: error instanceof Error ? error.message : 'Import recovery journal is invalid.' } });
        }
      }
      return results;
  }

  async recoverImportOperation(operationId: string): Promise<import('../contracts.js').ImportOperationStatus> {
    if (!isUuidV4(operationId)) throw new StorageError('INVALID_INPUT', 'Import operation ID must be a lowercase UUID v4.');
    return withVaultRootLock(this.root, async () => {
      await this.assertTransferAdmissionUnlocked(operationId);
      const transactionRoot = join(this.root, IMPORT_TRANSACTION_DIR);
      let rootInfo;
      try { rootInfo = await lstat(transactionRoot); } catch (error) { if (isMissing(error)) throw new StorageError('NOT_FOUND', 'Import operation was not found.'); throw error; }
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Import transaction storage must be a real directory.', { path: IMPORT_TRANSACTION_DIR });
      const directory = join(this.root, IMPORT_TRANSACTION_DIR, operationId);
      const journal = await this.readImportJournal(directory);
      if (journal.operationId !== operationId) throw new StorageError('INVALID_CONTENT', 'Import journal ID does not match its directory.');
      if (journal.state === 'committed' || journal.state === 'rolled-back' && journal.failure?.code !== 'STAGING_INTERRUPTED') return importOperationStatus(journal);
      const interruptedDuringStaging = journal.state === 'staging' || journal.state === 'rolled-back' && journal.failure?.code === 'STAGING_INTERRUPTED';
      const result = await this.rollbackImportJournal(directory, journal);
      const retainStagedState = journal.state === 'staged' && !result.complete;
      const recovered = {
        ...result.journal,
        ...(interruptedDuringStaging && result.complete
          ? { failure: { code: 'STAGING_INTERRUPTED', message: 'Import staging was interrupted before publication. No destination resources were changed; staged recovery data is retained.' } }
          : result.complete ? {} : { failure: { code: 'RECOVERY_REQUIRED', message: 'Some resources differ from both the original and staged revisions. No further files were changed; preserve the recovery directory for manual inspection.' } }),
        ...(retainStagedState ? { state: 'staged' as const } : {}),
      };
      await this.writeImportJournal(directory, recovered);
      this.noteSnapshot.clear();
      if (!result.complete) throw new StorageError('PARTIAL_WRITE', 'Import recovery is incomplete. Recovery files were preserved; inspect the listed resource paths.', { details: { paths: recovered.files.filter((file) => file.publication !== 'restored').map((file) => file.path) } });
      return importOperationStatus(recovered);
    });
  }

  async retryImportOperation(operationId: string): Promise<import('../contracts.js').ImportExecutionReport> {
    if (!isUuidV4(operationId)) throw new StorageError('INVALID_INPUT', 'Import operation ID must be a lowercase UUID v4.');
    return withVaultRootLock(this.root, async () => {
      await this.assertTransferAdmissionUnlocked(operationId);
      const transactionRoot = join(this.root, IMPORT_TRANSACTION_DIR);
      const rootInfo = await lstat(transactionRoot).catch((error) => { if (isMissing(error)) throw new StorageError('NOT_FOUND', 'Import operation was not found.'); throw error; });
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Import transaction storage must be a real directory.', { path: IMPORT_TRANSACTION_DIR });
      const transactionDirectory = join(transactionRoot, operationId);
      let journal = await this.readImportJournal(transactionDirectory);
      if (journal.operationId !== operationId) throw new StorageError('INVALID_CONTENT', 'Import journal ID does not match its directory.');
      if (journal.state === 'committed') throw new StorageError('CONFLICT', 'This import operation already completed.');
      if (journal.state === 'rolled-back') throw new StorageError('CONFLICT', 'This operation was rolled back. Create a fresh preview to retry it.');
      if (!journal.baselineResources || !journal.baselineFolders || !journal.baselineExcluded) throw new StorageError('INVALID_CONTENT', 'Import journal has no verified destination baseline; preserve it for manual inspection.');

      for (const file of journal.files) {
        if (!(await this.removeOwnedReplacementTemporary(file))) throw new StorageError('CONFLICT', `A replacement temporary for ${file.path} changed and cannot be safely removed. Preserve the operation for manual recovery.`, { path: file.path });
      }

      const current = await this.snapshotForPortableExportUnlocked(operationId);
      const currentBytes = snapshotResourceBytes(current);
      for (const file of journal.files) {
        const key = JSON.stringify([file.kind, file.id, file.path]);
        const bytes = currentBytes.get(key);
        const hash = bytes === undefined ? undefined : sha256Hex(bytes);
        if (hash === file.sourceSha256) {
          const absolute = await this.validateInternalPath(file.path);
          const targetInfo = await lstat(absolute, { bigint: true });
          if (file.decision === 'add') {
            const stagedInfo = await lstat(join(transactionDirectory, 'staged', file.stagedName), { bigint: true });
            if (targetInfo.dev !== stagedInfo.dev || targetInfo.ino !== stagedInfo.ino) throw new StorageError('CONFLICT', `A resource at ${file.path} has the staged bytes but is not owned by this operation; refusing to adopt or overwrite it.`, { path: file.path });
          } else if (file.publishedDev !== String(targetInfo.dev) || file.publishedIno !== String(targetInfo.ino)) {
            throw new StorageError('CONFLICT', `The replacement ${file.path} cannot be proven to belong to this operation. Preserve it for manual recovery.`, { path: file.path });
          }
          file.publication = 'published'; file.publishedDev = String(targetInfo.dev); file.publishedIno = String(targetInfo.ino);
        } else if (hash === file.destinationSha256 || (file.destinationSha256 === null && hash === undefined)) {
          file.publication = 'pending'; file.publishedDev = undefined; file.publishedIno = undefined;
        } else {
          throw new StorageError('CONFLICT', `Resource ${file.path} differs from both its recorded original and staged revisions. No retry changes were made.`, { path: file.path });
        }
      }

      const currentFolderPaths = new Set(current.folders);
      for (const folder of journal.folders) {
        const absolute = await this.validateInternalPath(folder.path);
        const info = await lstat(absolute, { bigint: true }).catch((error) => { if (isMissing(error)) return undefined; throw error; });
        if (folder.state === 'pending' || folder.state === 'removed') {
          if (info) throw new StorageError('STALE_PREVIEW', `Import folder ${folder.path} appeared after its recorded state; recovery will not adopt it.`, { path: folder.path });
          continue;
        }
        if (!info || !info.isDirectory() || info.isSymbolicLink() || folder.dev !== String(info.dev) || folder.ino !== String(info.ino)) throw new StorageError('STALE_PREVIEW', `Import folder ${folder.path} changed after publication; recovery will not remove or reuse it.`, { path: folder.path });
      }

      const expectedResources = journal.baselineResources.map((item) => ({ ...item }));
      const expectedFolders = new Set(journal.baselineFolders);
      for (const folder of journal.folders) if (['created', 'retained'].includes(folder.state) && isVisibleImportFolder(folder.path)) expectedFolders.add(folder.path);
      for (const file of journal.files.filter((candidate) => candidate.publication === 'published')) {
        const key = JSON.stringify([file.kind, file.id, file.path]);
        const resource = { kind: file.kind, id: file.id, path: file.path, bytes: file.size, sha256: file.sourceSha256 };
        const index = expectedResources.findIndex((item) => JSON.stringify([item.kind, item.id, item.path]) === key);
        if (index >= 0) expectedResources[index] = resource;
        else expectedResources.push(resource);
        if (file.destinationSha256 === null) for (const folder of visibleParents(file.path)) expectedFolders.add(folder);
      }
      const expectedFingerprint = fingerprintResourceInventory(expectedResources, [...expectedFolders], journal.baselineExcluded);
      if (fingerprintSnapshot(current) !== expectedFingerprint) throw new StorageError('STALE_PREVIEW', 'The workspace changed outside this import operation. No further resources were published; use safe rollback or inspect the workspace.');

      const pending = journal.files.filter((file) => file.publication !== 'published');
      const startedAt = journal.startedAt;
      const retrySource = join(transactionDirectory, `retry-${randomUUID()}`);
      await mkdir(retrySource, { mode: 0o700 });
      const stagedPaths = new Map<string, string>();
      const stagedBytes = new Map<string, Buffer>();
      try {
        for (const file of journal.files) {
          const stagedPath = join(transactionDirectory, 'staged', file.stagedName);
          const bytes = await readFile(stagedPath);
          const destination = join(retrySource, ...file.path.split('/'));
          await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
          await writeFileAtomic(destination, bytes, { mode: 0o600 });
          if (file.publication !== 'published') { stagedPaths.set(file.path, stagedPath); stagedBytes.set(file.path, bytes); }
        }
        const completePlan = await planImport(retrySource);
        const decisions = journal.files.map((file) => ({ kind: file.kind, id: file.id, path: file.path, choice: file.publication === 'published' ? 'skip' as const : file.decision }));
        const selected = selectImportPlan(completePlan, decisions);
        if (pending.length === 0) {
          journal = { ...journal, state: 'committed', updatedAt: new Date().toISOString() };
          await this.writeImportJournal(transactionDirectory, journal);
          return { operationId, state: 'completed', startedAt, completedAt: new Date().toISOString(), counts: { notes: 0, databases: 0, databaseViews: 0 }, resources: journal.files.map((file) => ({ kind: file.kind, id: file.id, path: file.path, decision: file.decision, status: 'published', sha256: file.sourceSha256 })) };
        }
        await this.validateReviewedImportDependencies(selected);
        journal = { ...journal, state: 'publishing', updatedAt: new Date().toISOString() };
        await this.writeImportJournal(transactionDirectory, journal);
        try {
          for (const folder of journal.folders) if (folder.state === 'removed') folder.state = 'pending';
          await this.ensureImportDirectories(transactionDirectory, journal);
          const counts = await this.applyImportLocked(selected, { overwrite: true }, stagedBytes, new Set(pending.filter((file) => file.decision === 'add').map((file) => file.path)), stagedPaths, async (path) => {
            const file = journal.files.find((item) => item.path === path);
            if (!file) return;
            const info = await lstat(await this.validateInternalPath(path), { bigint: true });
            file.publication = 'published'; file.publishedDev = String(info.dev); file.publishedIno = String(info.ino);
            journal = { ...journal, updatedAt: new Date().toISOString() };
            await this.writeImportJournal(transactionDirectory, journal);
          }, async (path, temporaryPath) => {
            const file = journal.files.find((item) => item.path === path);
            if (!file || file.decision !== 'replace') return;
            const info = await lstat(temporaryPath, { bigint: true });
            if (!info.isFile() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', `Replacement temporary file is not regular: ${path}.`, { path });
            file.publication = 'pending'; file.publishedDev = String(info.dev); file.publishedIno = String(info.ino);
            file.replacementTempName = basename(temporaryPath);
            journal = { ...journal, updatedAt: new Date().toISOString() };
            await this.writeImportJournal(transactionDirectory, journal);
          });
          const after = await this.snapshotForPortableExportUnlocked(operationId);
          const afterBytes = snapshotResourceBytes(after);
          for (const file of journal.files) {
            const actual = afterBytes.get(JSON.stringify([file.kind, file.id, file.path]));
            if (!actual || sha256Hex(actual) !== file.sourceSha256 || actual.byteLength !== file.size) throw new StorageError('INVALID_CONTENT', `Final retry verification failed for ${file.path}.`, { path: file.path });
          }
          journal = { ...journal, state: 'committed', updatedAt: new Date().toISOString() };
          await this.writeImportJournal(transactionDirectory, journal);
          this.noteSnapshot.clear();
          return { operationId, state: 'completed', startedAt, completedAt: new Date().toISOString(), counts, resources: journal.files.map((file) => ({ kind: file.kind, id: file.id, path: file.path, decision: file.decision, status: 'published', sha256: file.sourceSha256 })) };
        } catch (error) {
          journal = { ...journal, failure: { code: error instanceof StorageError ? error.code : 'STORAGE_FAILURE', message: error instanceof Error ? error.message : String(error) }, updatedAt: new Date().toISOString() };
          await this.writeImportJournal(transactionDirectory, journal);
          const rollback = await this.rollbackImportJournal(transactionDirectory, journal);
          journal = rollback.journal;
          await this.writeImportJournal(transactionDirectory, journal);
          throw new StorageError('PARTIAL_WRITE', rollback.complete ? 'Import retry failed and this operation was rolled back.' : 'Import retry failed; recovery requires manual inspection. Recovery materials were preserved.', { cause: error, details: { paths: journal.files.filter((file) => file.publication !== 'restored').map((file) => file.path) } });
        }
      } finally {
        await rm(retrySource, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  private assertReviewedDestination(snapshot: PortableExportSnapshot, binding: ImportPreviewBinding, decisions: ImportConflictDecision[]): void {
    const current = snapshotResourceBytes(snapshot);
    for (const decision of decisions) {
      const resource = binding.resourceBindings!.find((item) => item.kind === decision.kind && item.id === decision.id && item.path === decision.path)!;
      const target = current.get(JSON.stringify([resource.kind, resource.id, resource.path]));
      const hash = target === undefined ? undefined : sha256Hex(target);
      if (decision.choice === 'add' && hash !== undefined) throw new StorageError('STALE_PREVIEW', `The new resource path ${resource.path} is now occupied.`, { path: resource.path });
      if (decision.choice === 'replace' && hash !== resource.destinationSha256) throw new StorageError('STALE_PREVIEW', `The replacement resource ${resource.path} changed after preview.`, { path: resource.path });
    }
  }

  private async validateReviewedImportDependencies(plan: ImportPlan): Promise<void> {
    const importedDatabaseIds = new Set(plan.databases.map((database) => database.id));
    const schemas = new Map((await this.parseDatabasesStrict()).map(({ database }) => [database.id, database] as const));
    for (const database of plan.databases) schemas.set(database.id, database);
    const configuration = configurationIssues(schemas);
    const issues: string[] = [];
    for (const database of plan.databases) for (const property of database.properties) {
      const key = `${database.id}:${property.id}`;
      const message = configuration.issues.get(key);
      if (message) issues.push(`Database ${database.id}, property ${property.id}: ${message}.`);
      if (configuration.circular.has(key)) issues.push(`Database ${database.id}, property ${property.id}: circular rollup dependency.`);
    }
    const existing = await this.parseNotesStrict();
    const incomingIds = new Set(plan.notes.map((note) => note.id));
    const notes = [...existing.filter(({ note }) => !incomingIds.has(note.id)).map(({ note }) => note), ...plan.notes];
    const incomingPaths = new Set(plan.notes.map((note) => note.path));
    const projected = projectRelations(notes, schemas);
    for (const issue of projected.diagnostics) {
      if (incomingPaths.has(issue.path) && ['MISSING_TARGET', 'INCOMPATIBLE_TARGET', 'INVALID_CONFIGURATION', 'CIRCULAR_ROLLUP', 'FORMULA_ERROR', 'MISSING_DATABASE'].includes(issue.code)) {
        issues.push(`${issue.path}, database ${issue.databaseId}, property ${issue.propertyId}: ${issue.message}.`);
      }
    }
    const automationFile = plan.entries.find((entry) => entry.kind === 'automation-definitions');
    if (automationFile) for (const automation of parseAutomations(automationFile.text)) {
      const database = schemas.get(automation.databaseId);
      if (!database) { issues.push(`${automationFile.path}: automation ${automation.id} targets missing database ${automation.databaseId}.`); continue; }
      try { validateAutomationReferences(automation, database); }
      catch (error) { issues.push(`${automationFile.path}: automation ${automation.id}: ${error instanceof Error ? error.message : String(error)}.`); }
    }
    for (const templateFile of plan.entries.filter((entry) => entry.kind === 'template-catalog')) for (const template of parseTemplates(templateFile.text)) {
      if (template.type !== 'database') continue;
      const templateSchemas = new Map(schemas);
      templateSchemas.set(template.database.id, template.database);
      const templateConfiguration = configurationIssues(templateSchemas);
      for (const property of template.database.properties) {
        const key = `${template.database.id}:${property.id}`;
        const message = templateConfiguration.issues.get(key);
        if (message) issues.push(`${templateFile.path}: template ${template.id}, property ${property.id}: ${message}.`);
      }
    }
    if (issues.length > 0) throw new StorageError('INVALID_CONTENT', 'Import contains dependencies that would be unresolved in the destination workspace.', { details: { issues, ids: [...importedDatabaseIds].sort(), paths: [...new Set([...plan.notes.map((note) => note.path), ...plan.databases.map((database) => databasePath(database.id))])].sort() } });
  }

  private async ensureImportTransactionRoot(): Promise<string> {
    const path = join(this.root, IMPORT_TRANSACTION_DIR);
    try {
      const info = await lstat(path);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Import transaction storage must be a real directory.', { path: IMPORT_TRANSACTION_DIR });
    } catch (error) {
      if (!isMissing(error)) throw error;
      try { await mkdir(path, { mode: 0o700 }); }
      catch (createError) {
        if ((createError as NodeJS.ErrnoException).code !== 'EEXIST') throw createError;
        const createdByOtherRequest = await lstat(path);
        if (!createdByOtherRequest.isDirectory() || createdByOtherRequest.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Import transaction storage must be a real directory.', { path: IMPORT_TRANSACTION_DIR });
      }
    }
    return path;
  }

  private async writeImportJournal(directory: string, journal: ImportTransactionJournal): Promise<void> {
    const envelope = { ...journal, integritySha256: importJournalDigest(journal) };
    await writeFileAtomic(join(directory, 'journal.json'), `${JSON.stringify(envelope, null, 2)}\n`, { mode: 0o600 });
  }

  private async writeImportStagedFile(path: string, bytes: Uint8Array): Promise<void> {
    await writeFileAtomic(path, bytes, { mode: 0o600 });
  }

  private async readImportJournal(directory: string): Promise<ImportTransactionJournal> {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Import transaction must be a real directory.');
    const journalPath = join(directory, 'journal.json');
    const journalInfo = await lstat(journalPath);
    if (!journalInfo.isFile() || journalInfo.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', 'Import transaction journal is missing or is not a regular file.');
    let envelope: Record<string, unknown>;
    try { envelope = JSON.parse(await readFile(journalPath, 'utf8')) as Record<string, unknown>; }
    catch (error) { throw new StorageError('INVALID_CONTENT', 'Import transaction journal is malformed; preserve recovery files for manual inspection.', { cause: error }); }
    const { integritySha256, ...candidate } = envelope;
    if (candidate.format !== 'nodus-import-transaction' || candidate.version !== 1 || typeof integritySha256 !== 'string' || integritySha256 !== importJournalDigest(candidate)) throw new StorageError('INVALID_CONTENT', 'Import transaction journal integrity validation failed; preserve recovery files for manual inspection.');
    const journal = candidate as unknown as ImportTransactionJournal;
      if (!isUuidV4(journal.operationId) || !['staging', 'staged', 'publishing', 'committed', 'rolled-back', 'recovery-required'].includes(journal.state) || !Array.isArray(journal.files) || !Array.isArray(journal.decisions) || !journal.decisions.every(isImportDecision) || !Array.isArray(journal.folders) || !journal.folders.every(isImportTransactionFolder) || !/^[a-f0-9]{64}$/.test(journal.sourceFingerprint) || !/^[a-f0-9]{64}$/.test(journal.destinationFingerprint) || !journal.files.every(isImportTransactionFile)) throw new StorageError('INVALID_CONTENT', 'Import transaction journal structure is invalid; preserve recovery files for manual inspection.');
    if (['publishing', 'committed', 'recovery-required'].includes(journal.state) && (!Array.isArray(journal.baselineResources) || !Array.isArray(journal.baselineFolders) || !Array.isArray(journal.baselineExcluded))) throw new StorageError('INVALID_CONTENT', 'Import transaction is missing its destination baseline; preserve recovery files for manual inspection.');
    if (journal.baselineResources !== undefined && (!journal.baselineResources.every((item) => item && typeof item.kind === 'string' && typeof item.id === 'string' && typeof item.path === 'string' && Number.isSafeInteger(item.bytes) && item.bytes >= 0 && /^[a-f0-9]{64}$/.test(item.sha256)) || !Array.isArray(journal.baselineFolders) || !journal.baselineFolders.every((folder) => typeof folder === 'string') || !Array.isArray(journal.baselineExcluded) || !journal.baselineExcluded.every((item) => item && typeof item.path === 'string' && typeof item.reason === 'string'))) throw new StorageError('INVALID_CONTENT', 'Import transaction destination baseline is malformed; preserve recovery files for manual inspection.');
    if (journal.baselineResources) {
      const baselinePaths = new Set<string>();
      const baselineIds = new Set<string>();
      for (const resource of journal.baselineResources) {
        const key = foldPath(resource.path);
        const identity = JSON.stringify([resource.kind, resource.id]);
        if (baselinePaths.has(key) || baselineIds.has(identity)) throw new StorageError('INVALID_CONTENT', 'Import transaction destination baseline contains duplicate resource identities or paths.');
        baselinePaths.add(key); baselineIds.add(identity);
        await this.validateInternalPath(resource.path);
      }
    }
    const paths = new Set<string>();
    const identities = new Set<string>();
    const stagedNames = new Set<string>();
    const backupNames = new Set<string>();
    const replacementTempNames = new Set<string>();
    const decisionKeys = new Set<string>();
    for (const decision of journal.decisions) {
      const key = JSON.stringify([decision.kind, decision.id, decision.path]);
      if (decisionKeys.has(key)) throw new StorageError('INVALID_CONTENT', 'Import journal contains duplicate resource decisions.');
      decisionKeys.add(key);
    }
    if (journal.state === 'committed' && journal.files.some((file) => file.publication !== 'published')) throw new StorageError('INVALID_CONTENT', 'Committed import journal contains unpublished resources.');
    if (journal.state === 'rolled-back' && journal.files.some((file) => file.publication !== 'restored')) throw new StorageError('INVALID_CONTENT', 'Rolled-back import journal contains resources without a verified restored state.');
    const folderPaths = new Set<string>();
    for (const folder of journal.folders) {
      if (folderPaths.has(foldPath(folder.path))) throw new StorageError('INVALID_CONTENT', 'Import journal contains duplicate folder paths.');
      folderPaths.add(foldPath(folder.path));
      await this.validateInternalPath(folder.path);
    }
    const stagedDirectory = join(directory, 'staged');
    const backupDirectory = join(directory, 'backup');
    const stagingMayBeIncomplete = journal.state === 'staging' || journal.state === 'rolled-back' && journal.failure?.code === 'STAGING_INTERRUPTED';
    for (const subdirectory of [stagedDirectory, backupDirectory]) {
      let subdirectoryInfo;
      try { subdirectoryInfo = await lstat(subdirectory); }
      catch (error) { if (stagingMayBeIncomplete && isMissing(error)) continue; throw error; }
      if (!subdirectoryInfo.isDirectory() || subdirectoryInfo.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', 'Import transaction contains an unsafe staging or backup directory.');
    }
    for (const file of journal.files) {
      const pathKey = foldPath(file.path);
      const identityKey = JSON.stringify([file.kind, file.id]);
      if (paths.has(pathKey)) throw new StorageError('INVALID_CONTENT', 'Import transaction journal contains duplicate target paths.');
      if (identities.has(identityKey)) throw new StorageError('INVALID_CONTENT', 'Import transaction journal contains duplicate resource identities.');
      if (stagedNames.has(file.stagedName) || (file.backupName !== undefined && backupNames.has(file.backupName))) throw new StorageError('INVALID_CONTENT', 'Import transaction journal contains duplicate staging destinations.');
      const replacementTempKey = file.replacementTempName === undefined ? undefined : JSON.stringify([dirname(file.path), file.replacementTempName]);
      if (replacementTempKey !== undefined && replacementTempNames.has(replacementTempKey)) throw new StorageError('INVALID_CONTENT', 'Import transaction journal contains duplicate replacement temporary paths.');
      paths.add(pathKey); identities.add(identityKey);
      const decision = journal.decisions.find((item) => item.kind === file.kind && item.id === file.id && item.path === file.path);
      if (!decision || decision.choice !== file.decision) throw new StorageError('INVALID_CONTENT', 'Import journal file does not match its reviewed decision.');
      if ((file.decision === 'add' && file.destinationSha256 !== null) || (file.decision === 'replace' && file.destinationSha256 === null)) throw new StorageError('INVALID_CONTENT', 'Import journal replacement baseline is inconsistent with its reviewed decision.');
      stagedNames.add(file.stagedName); if (file.backupName) backupNames.add(file.backupName);
      if (replacementTempKey !== undefined) replacementTempNames.add(replacementTempKey);
      await this.validateInternalPath(file.path);
      const stagedPath = join(directory, 'staged', file.stagedName);
      let stagedInfo;
      try { stagedInfo = await lstat(stagedPath); }
      catch (error) { if (stagingMayBeIncomplete && isMissing(error)) continue; throw error; }
      if (!stagedInfo.isFile() || stagedInfo.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', `Staged recovery resource is not a regular file: ${file.path}.`, { path: file.path });
      const staged = await readFile(stagedPath);
      if (staged.byteLength !== file.size || sha256Hex(staged) !== file.sourceSha256) throw new StorageError('INVALID_CONTENT', `Staged recovery resource failed integrity validation: ${file.path}.`, { path: file.path });
      if (file.backupName) {
        const backupPath = join(directory, 'backup', file.backupName);
        const backupInfo = await lstat(backupPath);
        if (!backupInfo.isFile() || backupInfo.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', `Import recovery backup is not a regular file: ${file.path}.`, { path: file.path });
        const backup = await readFile(backupPath);
        if (!file.destinationSha256 || sha256Hex(backup) !== file.destinationSha256) throw new StorageError('INVALID_CONTENT', `Import recovery backup failed integrity validation: ${file.path}.`, { path: file.path });
      }
    }
    if (journal.files.length !== journal.decisions.filter((item) => item.choice !== 'skip').length) throw new StorageError('INVALID_CONTENT', 'Import journal files do not cover every selected decision.');
    return journal;
  }

  private importDirectories(plan: ImportPlan, files: ImportTransactionFile[]): string[] {
    const folders = new Set<string>();
    for (const folder of plan.sourceFolders ?? []) folders.add(folder);
    for (const file of files) {
      const parts = file.path.split('/');
      parts.pop();
      let current = '';
      for (const part of parts) { current = current ? `${current}/${part}` : part; folders.add(current); }
    }
    return [...folders].sort((a, b) => a.split('/').length - b.split('/').length || comparePath(a, b));
  }

  private async ensureImportDirectories(transactionDirectory: string, journal: ImportTransactionJournal): Promise<void> {
    for (const folder of journal.folders) {
      const parts = folder.path.split('/');
      const managedHiddenFolder = ['.nodus-automations', '.nodus-templates', '.nodus-orders', '.nodus-orders/database-views'].includes(folder.path);
      if (parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.') && !managedHiddenFolder || part.includes('\\') || part.includes(':'))) throw new StorageError('UNSAFE_PATH', `Import folder path is unsafe: ${folder.path}.`, { path: folder.path });
      const absolute = await this.validateInternalPath(folder.path);
      let info;
      try { info = await lstat(absolute, { bigint: true }); }
      catch (error) {
        if (!isMissing(error)) throw error;
        // Persist the pending intent first. If a crash races mkdir, recovery will
        // preserve the ambiguous directory instead of guessing who created it.
        journal = { ...journal, updatedAt: new Date().toISOString() };
        await this.writeImportJournal(transactionDirectory, journal);
        let created = true;
        try { await mkdir(absolute, { mode: 0o700 }); }
        catch (createError) {
          if ((createError as NodeJS.ErrnoException).code !== 'EEXIST') throw createError;
          created = false;
        }
        info = await lstat(absolute, { bigint: true });
        if (!info.isDirectory() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', `Import folder is occupied by an unsafe filesystem entry: ${folder.path}.`, { path: folder.path });
        folder.state = created ? 'created' : 'retained';
        if (folder.state === 'created') { folder.dev = String(info.dev); folder.ino = String(info.ino); }
      }
      if (!info.isDirectory() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', `Import folder is occupied by an unsafe filesystem entry: ${folder.path}.`, { path: folder.path });
      if (folder.state === 'pending') { folder.state = 'retained'; folder.dev = String(info.dev); folder.ino = String(info.ino); }
      journal = { ...journal, updatedAt: new Date().toISOString() };
      await this.writeImportJournal(transactionDirectory, journal);
    }
  }

  private async removeImportTransactionDirectory(directory: string): Promise<void> {
    const transactionRoot = join(this.root, IMPORT_TRANSACTION_DIR);
    const rootInfo = await lstat(transactionRoot);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Refusing to remove a transaction under an unsafe staging root.');
    const root = await realpath(transactionRoot);
    const listed = await lstat(directory);
    if (!listed.isDirectory() || listed.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Refusing to remove a symlink or non-directory import transaction.');
    const actual = await realpath(directory);
    assertInsideRoot(root, actual, IMPORT_TRANSACTION_DIR);
    const info = await lstat(actual);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Refusing to remove an unsafe import transaction directory.');
    await rm(actual, { recursive: true, force: false });
  }

  /** Removes a writer temporary only when journal identity and content prove this operation owns it. */
  private async removeOwnedReplacementTemporary(file: ImportTransactionFile): Promise<boolean> {
    if (file.replacementTempName === undefined) return true;
    if (file.decision !== 'replace' || !file.publishedDev || !file.publishedIno || !isAtomicTemporaryName(file.replacementTempName)) return false;
    const target = await this.validateInternalPath(file.path);
    const temporary = join(dirname(target), file.replacementTempName);
    let info;
    try { info = await lstat(temporary, { bigint: true }); }
    catch (error) { if (isMissing(error)) return true; return false; }
    if (!info.isFile() || info.isSymbolicLink() || String(info.dev) !== file.publishedDev || String(info.ino) !== file.publishedIno) return false;
    const bytes = await readFile(temporary).catch(() => undefined);
    if (!bytes || bytes.byteLength !== file.size || sha256Hex(bytes) !== file.sourceSha256) return false;
    const current = await lstat(temporary, { bigint: true }).catch(() => undefined);
    if (!current?.isFile() || current.dev !== info.dev || current.ino !== info.ino) return false;
    try { await unlink(temporary); }
    catch (error) { if (isMissing(error)) return true; return false; }
    return true;
  }

  private async rollbackImportJournal(directory: string, journal: ImportTransactionJournal): Promise<{ journal: ImportTransactionJournal; complete: boolean }> {
    let complete = true;
    const files = [...journal.files].reverse();
    for (const file of files) {
      const absolute = await this.validateInternalPath(file.path);
      if (!(await this.removeOwnedReplacementTemporary(file))) { complete = false; continue; }
      let current: Buffer | undefined;
      let restored = false;
      try { current = await readFile(absolute); } catch (error) { if (!isMissing(error)) { complete = false; continue; } }
      const currentHash = current === undefined ? undefined : sha256Hex(current);
      if (file.destinationSha256 === null) {
        if (currentHash === file.sourceSha256) {
          const currentInfo = await lstat(absolute, { bigint: true }).catch(() => undefined);
          const stagedInfo = await lstat(join(directory, 'staged', file.stagedName), { bigint: true }).catch(() => undefined);
          if (!currentInfo?.isFile() || !stagedInfo?.isFile() || currentInfo.dev !== stagedInfo.dev || currentInfo.ino !== stagedInfo.ino) { complete = false; continue; }
          await unlink(absolute).then(() => { restored = true; }).catch(() => { complete = false; });
        }
        else if (currentHash !== undefined) { complete = false; continue; }
        else restored = true;
      } else if (currentHash === file.sourceSha256) {
        const currentInfo = await lstat(absolute, { bigint: true }).catch(() => undefined);
        if (!currentInfo?.isFile() || file.publishedDev !== String(currentInfo.dev) || file.publishedIno !== String(currentInfo.ino)) { complete = false; continue; }
        const backupPath = file.backupName ? join(directory, 'backup', file.backupName) : undefined;
        if (!backupPath) { complete = false; continue; }
        const backup = await readFile(backupPath).catch(() => undefined);
        if (!backup || sha256Hex(backup) !== file.destinationSha256) { complete = false; continue; }
        await writeFileAtomic(absolute, backup, { mode: 0o600 }).then(() => { restored = true; }).catch(() => { complete = false; });
      } else if (currentHash === file.destinationSha256) restored = true;
      else { complete = false; continue; }
      if (restored) file.publication = 'restored';
    }
    for (const folder of [...journal.folders].reverse()) {
      if (folder.state === 'retained' || folder.state === 'removed') continue;
      const absolute = await this.validateInternalPath(folder.path);
      let info;
      try { info = await lstat(absolute, { bigint: true }); }
      catch (error) {
        if (!isMissing(error)) { complete = false; continue; }
        folder.state = 'removed';
        continue;
      }
      // A pending folder has no durable inode ownership proof. Preserve it.
      if (folder.state !== 'created' || !info.isDirectory() || info.isSymbolicLink() || folder.dev !== String(info.dev) || folder.ino !== String(info.ino)) { complete = false; continue; }
      try { await rmdir(absolute); folder.state = 'removed'; }
      catch { complete = false; }
    }
    return { journal: { ...journal, state: complete ? 'rolled-back' : 'recovery-required', updatedAt: new Date().toISOString() }, complete };
  }

  private async applyImportLocked(plan: ImportPlan, options: ImportOptions, publicationBytes?: Map<string, Buffer>, exclusivePaths?: Set<string>, stagedPaths?: Map<string, string>, publicationHook?: (path: string) => Promise<void>, beforeReplacementPublish?: (path: string, temporaryPath: string) => Promise<void>): Promise<ImportReport> {
    if (options.sourceTemplateId !== undefined && (!options.atomicNewFiles || !isUuidV4(options.sourceTemplateId))) {
      throw new StorageError('INVALID_INPUT', 'sourceTemplateId requires atomicNewFiles and must be a lowercase UUID v4.');
    }
    for (const note of plan.notes) {
      try {
        validateNote(note);
        await this.validateNoteTarget(note.path);
      } catch (error) {
        throw wrapInputError(error, `Invalid imported note "${note.path}"`);
      }
    }
    for (const database of plan.databases) {
      this.serializeDatabaseInput(database);
      await this.validateInternalPath(databasePath(database.id));
    }
    const incomingViews = plan.databaseViews ?? [];
    for (const view of incomingViews) {
      this.serializeDatabaseViewInput(view);
      await this.validateInternalPath(databaseViewPath(view.databaseId, view.id));
    }
    const viewEntries = plan.entries.filter((entry) => entry.kind === 'database-view');
    if (viewEntries.length !== incomingViews.length) throw new StorageError('INVALID_CONTENT', 'Import plan saved-view entries do not match its validated saved views');
    const parsedEntryPaths = new Set<string>();
    for (const entry of viewEntries) {
      let parsed: DatabaseView;
      try { parsed = parseDatabaseView(entry.text); } catch (error) { throw wrapContentError(error, entry.path); }
      const expectedPath = databaseViewPath(parsed.databaseId, parsed.id);
      if (entry.path !== expectedPath || entry.id !== parsed.id || !incomingViews.some((view) => view.id === parsed.id && view.databaseId === parsed.databaseId)) {
        throw new StorageError('INVALID_CONTENT', `Import saved-view entry "${entry.path}" does not match its validated view`, { path: entry.path });
      }
      const key = foldPath(entry.path);
      if (parsedEntryPaths.has(key)) throw new StorageError('CONFLICT', `Import contains duplicate saved-view path "${entry.path}"`, { path: entry.path });
      parsedEntryPaths.add(key);
    }

    const attachmentEntries = plan.entries.filter((entry) => entry.kind === 'attachment');
    const automationEntries = plan.entries.filter((entry) => entry.kind === 'automation-definitions' || entry.kind === 'automation-history');
    const templateEntries = plan.entries.filter((entry) => entry.kind === 'template-catalog');
    if (options.atomicNewFiles && (
      options.overwrite === true ||
      plan.databases.length !== 1 ||
      plan.notes.length > 1000 ||
      incomingViews.length > 100 ||
      attachmentEntries.length > 0 ||
      automationEntries.length > 0 ||
      templateEntries.length > 0 ||
      plan.propertyCatalog !== undefined ||
      (plan.databaseViewOrders?.length ?? 0) > 0 ||
      plan.entries.some((entry) => entry.kind !== 'database-view') ||
      options.sourceTemplateId === undefined
    )) {
      throw new StorageError('INVALID_INPUT', 'Atomic template application accepts one new database, up to 100 saved views and 1000 starter rows, and no overwrite or unrelated file kinds.');
    }
    for (const entry of attachmentEntries) {
      const bytes = entry.rawBytes;
      const valid = bytes === undefined ? undefined : validateAttachmentBytes(entry.path, bytes);
      if (!valid || valid.id !== entry.id) throw new StorageError('INVALID_CONTENT', `Import attachment "${entry.path}" does not match its ID or has no binary content.`, { path: entry.path });
      await this.validateAttachmentPath(entry.path);
    }

    const expectedAutomationFiles = new Map([
      ['automation-definitions', { path: DATABASE_AUTOMATIONS_PATH, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' }],
      ['automation-history', { path: DATABASE_AUTOMATION_HISTORY_PATH, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' }],
    ] as const);
    for (const entry of automationEntries) {
      const expected = expectedAutomationFiles.get(entry.kind as 'automation-definitions' | 'automation-history')!;
      const bytes = entry.rawBytes ?? Buffer.from(entry.text, 'utf8');
      const text = decodeVaultText(bytes, expected.path);
      if (entry.path !== expected.path || entry.id !== expected.id || text !== entry.text) throw new StorageError('INVALID_CONTENT', 'Import automation file does not match its managed path and ID', { path: entry.path });
      try { if (entry.kind === 'automation-definitions') parseAutomations(text); else parseAutomationHistory(text); }
      catch (error) { throw wrapContentError(error, expected.path); }
      await this.validateInternalPath(expected.path);
    }
    if (new Set(automationEntries.map((entry) => entry.kind)).size !== automationEntries.length) throw new StorageError('CONFLICT', 'Import contains duplicate automation files.');
    if (templateEntries.length > 1) throw new StorageError('CONFLICT', 'Import contains duplicate template catalogs.');
    for (const entry of templateEntries) {
      const bytes = entry.rawBytes ?? Buffer.from(entry.text, 'utf8');
      const text = decodeVaultText(bytes, TEMPLATE_CATALOG_PATH);
      if (entry.path !== TEMPLATE_CATALOG_PATH || entry.id !== 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3' || text !== entry.text) throw new StorageError('INVALID_CONTENT', 'Import template catalog does not match its managed path and ID', { path: entry.path });
      try { parseTemplates(text); } catch (error) { throw wrapContentError(error, TEMPLATE_CATALOG_PATH); }
      await this.validateInternalPath(TEMPLATE_CATALOG_PATH);
    }

    const incomingOrders = plan.databaseViewOrders ?? [];
    const plannedOrderPaths = new Set<string>();
    for (const order of incomingOrders) {
      if (!isUuidV4(order.databaseId)) throw new StorageError('INVALID_CONTENT', 'Import ordering manifests require lowercase UUID v4 database IDs');
      const expectedPath = databaseViewOrderPath(order.databaseId);
      if (order.path !== expectedPath) throw new StorageError('INVALID_CONTENT', `Import ordering manifest must be stored at "${expectedPath}"`, { path: order.path });
      const bytes = order.rawBytes ?? Buffer.from(order.text, 'utf8');
      let text: string;
      let parsed;
      try { text = decodeVaultText(bytes, expectedPath); parsed = parseDatabaseViewOrder(text); }
      catch (error) { throw wrapContentError(error, expectedPath); }
      if (text !== order.text || sha256Hex(bytes) !== order.hash || parsed.databaseId !== order.databaseId ||
          parsed.revision !== order.revision || parsed.viewIds.length !== order.viewIds.length ||
          parsed.viewIds.some((id, index) => id !== order.viewIds[index])) {
        throw new StorageError('INVALID_CONTENT', `Import ordering manifest "${expectedPath}" does not match its validated contents`, { path: expectedPath });
      }
      await this.validateInternalPath(expectedPath);
      if (plannedOrderPaths.has(expectedPath)) throw new StorageError('CONFLICT', `Import contains duplicate ordering manifest path "${expectedPath}"`, { path: expectedPath });
      plannedOrderPaths.add(expectedPath);
    }

    const incomingCatalog = plan.propertyCatalog;
    if (incomingCatalog !== undefined) {
      if (incomingCatalog.path !== PROPERTY_CATALOG_PATH) {
        throw new StorageError('INVALID_CONTENT', `Import property catalog must be stored at "${PROPERTY_CATALOG_PATH}"`, { path: incomingCatalog.path });
      }
      const bytes = incomingCatalog.rawBytes ?? Buffer.from(incomingCatalog.text, 'utf8');
      let text: string;
      let parsedCatalog;
      try {
        text = decodeVaultText(bytes, PROPERTY_CATALOG_PATH);
        parsedCatalog = parsePropertyCatalog(text);
      } catch (error) {
        throw wrapContentError(error, PROPERTY_CATALOG_PATH);
      }
      if (text !== incomingCatalog.text || sha256Hex(bytes) !== incomingCatalog.hash || parsedCatalog.properties.length !== incomingCatalog.catalog.properties.length) {
        throw new StorageError('INVALID_CONTENT', 'Import property catalog bytes do not match the validated catalog metadata', { path: PROPERTY_CATALOG_PATH });
      }
    }

    const existingCatalog = await this.readPropertyCatalogFileUnlocked();
    if (incomingCatalog !== undefined && existingCatalog === null) {
      const directory = resolveInsideRoot(this.root, 'properties');
      try {
        const contents = await readdir(directory);
        if (contents.length > 0) throw new StorageError('CONFLICT', 'The existing "properties" folder contains user data; the catalog was not imported.', { path: 'properties' });
      } catch (error) {
        if (error instanceof StorageError) throw error;
        if (!isMissing(error)) throw storageFailure(error, 'Inspect property catalog directory', 'properties');
      }
    }

    const noteText = new Map<string, string>();
    const databaseText = new Map<string, string>();
    for (const entry of plan.entries) {
      if (entry.kind === 'note') noteText.set(entry.id, entry.text);
      else if (entry.kind === 'database') databaseText.set(entry.id, entry.text);
    }

    const existingNotes = await this.parseNotesStrict();
    const existingDatabases = await this.parseDatabasesStrict();
    const automationDefinitions = automationEntries.find((entry) => entry.kind === 'automation-definitions');
    if (automationDefinitions) {
      try {
        const schemas = new Map(existingDatabases.map(({ database }) => [database.id, database]));
        for (const database of plan.databases) schemas.set(database.id, database);
        for (const automation of parseAutomations(automationDefinitions.text)) {
          const schema = schemas.get(automation.databaseId);
          if (schema) validateAutomationReferences(automation, schema);
        }
      } catch (error) { throw wrapContentError(error, automationDefinitions.path); }
    }
    const existingViews = await this.parseDatabaseViewsStrict();
    const existingOrderFiles = await this.listDatabaseViewOrderFilesUnlocked();

    const existingNoteIds = new Map(existingNotes.map(({ note }) => [note.id, note.path] as const));
    const existingNotePaths = new Map(existingNotes.map(({ note }) => [foldPath(note.path), note.path] as const));
    const existingNotePathToId = new Map(existingNotes.map(({ note }) => [foldPath(note.path), note.id] as const));
    const existingDatabaseIds = new Set(existingDatabases.map(({ database }) => database.id));
    const expectedHashes = new Map<string, string>();
    for (const { note, bytes } of existingNotes) expectedHashes.set(note.path, sha256Hex(bytes));
    for (const { database, bytes } of existingDatabases) {
      expectedHashes.set(databasePath(database.id), sha256Hex(bytes));
    }
    for (const { path, bytes } of existingViews) expectedHashes.set(path, sha256Hex(bytes));
    const existingAttachments = await this.listAttachmentsUnlocked();
    for (const item of existingAttachments) {
      const stored = await this.readBytesAt(await this.validateAttachmentPath(item.path), item.path);
      expectedHashes.set(item.path, sha256Hex(stored));
    }
    if (existingCatalog !== null) expectedHashes.set(PROPERTY_CATALOG_PATH, existingCatalog.hash);
    const existingOrderHashes = new Map(existingOrderFiles.map((file) => [file.path, file.hash] as const));
    for (const file of existingOrderFiles) expectedHashes.set(file.path, file.hash);
    for (const entry of await this.listDatabaseAutomationFilesUnlocked()) expectedHashes.set(entry.path, sha256Hex(entry.rawBytes ?? entry.text));
    for (const entry of await this.listTemplateFilesUnlocked()) expectedHashes.set(entry.path, sha256Hex(entry.rawBytes ?? entry.text));

    const plannedPaths = new Set<string>();
    const plannedNoteIds = new Set<string>();
    for (const note of plan.notes) {
      const folded = foldPath(note.path);
      if (plannedNoteIds.has(note.id)) {
        throw new StorageError('DUPLICATE_ID', `Import contains duplicate note ID "${note.id}"`, {
          details: { ids: [note.id] },
        });
      }
      plannedNoteIds.add(note.id);
      if (plannedPaths.has(folded)) {
        throw new StorageError('CONFLICT', `Import contains duplicate path "${note.path}"`, {
          path: note.path,
          details: { paths: [note.path] },
        });
      }
      plannedPaths.add(folded);
    }
    const plannedDatabaseIds = new Set<string>();
    for (const database of plan.databases) {
      if (plannedDatabaseIds.has(database.id)) {
        throw new StorageError('DUPLICATE_ID', `Import contains duplicate database ID "${database.id}"`, {
          details: { ids: [database.id] },
        });
      }
      plannedDatabaseIds.add(database.id);
    }
    const plannedViewPaths = new Set<string>();
    for (const view of incomingViews) {
      const path = databaseViewPath(view.databaseId, view.id);
      const folded = foldPath(path);
      if (plannedViewPaths.has(folded)) throw new StorageError('CONFLICT', `Import contains duplicate saved-view path "${path}"`, { path, details: { paths: [path] } });
      if (incomingViews.some((candidate) => candidate.id === view.id && candidate !== view)) throw new StorageError('DUPLICATE_ID', `Import contains saved view ID "${view.id}" more than once`, { details: { ids: [view.id] } });
      plannedViewPaths.add(folded);
    }
    const plannedAttachmentPaths = new Set<string>();
    const plannedAttachmentIds = new Set<string>();
    for (const entry of attachmentEntries) {
      if (plannedAttachmentIds.has(entry.id)) throw new StorageError('DUPLICATE_ID', `Import contains duplicate attachment ID "${entry.id}"`, { details: { ids: [entry.id] } });
      plannedAttachmentIds.add(entry.id);
      const folded = foldPath(entry.path);
      if (plannedAttachmentPaths.has(folded)) throw new StorageError('CONFLICT', `Import contains duplicate attachment path "${entry.path}"`, { path: entry.path });
      plannedAttachmentPaths.add(folded);
    }

    const idConflicts = new Set<string>();
    const pathConflicts = new Set<string>();
    for (const note of plan.notes) {
      if (existingNoteIds.has(note.id)) idConflicts.add(note.id);
      const existingPath = existingNotePaths.get(foldPath(note.path));
      if (existingPath !== undefined) pathConflicts.add(existingPath);
      if (existingPath !== undefined && existingPath !== note.path) pathConflicts.add(note.path);
    }
    for (const database of plan.databases) {
      if (existingDatabaseIds.has(database.id)) idConflicts.add(database.id);
    }
    for (const view of incomingViews) {
      const path = databaseViewPath(view.databaseId, view.id);
      const existingById = existingViews.find((candidate) => candidate.view.id === view.id);
      if (existingById !== undefined && existingById.path !== path) {
        throw new StorageError('CONFLICT', `Saved view ID "${view.id}" already belongs to "${existingById.path}" and cannot be moved by import`, { path, details: { ids: [view.id], paths: [existingById.path, path] } });
      }
      const existingPath = existingViews.find((candidate) => foldPath(candidate.path) === foldPath(path));
      if (existingPath !== undefined) {
        if (existingPath.path !== path) pathConflicts.add(path);
        idConflicts.add(view.id);
      }
    }
    for (const entry of attachmentEntries) {
      const existingById = existingAttachments.find((candidate) => candidate.id === entry.id);
      if (existingById && existingById.path !== entry.path) throw new StorageError('CONFLICT', `Attachment ID "${entry.id}" already belongs to "${existingById.path}" and cannot be moved by import`, { details: { ids: [entry.id], paths: [existingById.path, entry.path] } });
      if (existingById) {
        idConflicts.add(entry.id);
        pathConflicts.add(entry.path);
      }
    }
    if (incomingCatalog !== undefined && existingCatalog !== null && existingCatalog.hash !== incomingCatalog.hash) {
      pathConflicts.add(PROPERTY_CATALOG_PATH);
    }
    for (const order of incomingOrders) {
      const existingHash = existingOrderHashes.get(order.path);
      if (existingHash !== undefined && existingHash !== order.hash) pathConflicts.add(order.path);
    }
    for (const entry of automationEntries) {
      const currentHash = expectedHashes.get(entry.path);
      if (currentHash !== undefined && currentHash !== sha256Hex(entry.rawBytes ?? entry.text)) pathConflicts.add(entry.path);
    }
    for (const entry of templateEntries) if (expectedHashes.has(entry.path) && expectedHashes.get(entry.path) !== sha256Hex(entry.rawBytes ?? entry.text)) pathConflicts.add(entry.path);

    if (options.overwrite !== true && (idConflicts.size > 0 || pathConflicts.size > 0)) {
      throw new StorageError('CONFLICT', 'Import would overwrite existing data; pass { overwrite: true }', {
        details: {
          ids: [...idConflicts].sort(),
          paths: [...pathConflicts].sort(),
        },
      });
    }

    // Even with overwrite: true, two notes may not share a case-folded/NFC path,
    // because that would silently replace an unrelated note on a case-insensitive
    // filesystem or create a non-portable vault on a case-sensitive one.
    const caseCollisions = new Set<string>();
    for (const note of plan.notes) {
      const folded = foldPath(note.path);
      const existingPath = existingNotePaths.get(folded);
      const existingId = existingNotePathToId.get(folded);
      if (
        existingPath !== undefined &&
        (existingId !== note.id || existingPath !== note.path)
      ) {
        caseCollisions.add(existingPath);
        caseCollisions.add(note.path);
      }
    }
    if (caseCollisions.size > 0) {
      throw new StorageError(
        'CONFLICT',
        'Import would overwrite an existing note at a case-insensitive or normalized path collision',
        {
          details: {
            paths: [...caseCollisions].sort(),
          },
        },
      );
    }

    const stalePaths = [
      ...new Set(
        plan.notes
          .map((note) => existingNoteIds.get(note.id))
          .filter((path): path is string => path !== undefined),
      ),
    ].filter((path) => !plannedPaths.has(foldPath(path)));

    if (options.atomicNewFiles) {
      if (stalePaths.length > 0) throw new StorageError('INVALID_INPUT', 'Atomic template application cannot move or replace existing notes.');
      return this.applyNewFilesAtomically(plan, noteText, databaseText, incomingViews, options.sourceTemplateId!);
    }

    const written: string[] = [];
    const deleted: string[] = [];
    let failedPath: string | undefined;
    let notes = 0;
    let databases = 0;
    let databaseViews = 0;
    let attachments = 0;
    let propertyCatalog = 0;
    let databaseViewOrders = 0;
    let automationFiles = 0;
    let templateFiles = 0;

    try {
      if (incomingCatalog !== undefined) {
        propertyCatalog = 1;
        if (existingCatalog?.hash !== incomingCatalog.hash) {
          failedPath = PROPERTY_CATALOG_PATH;
          await this.publishImportDocument(PROPERTY_CATALOG_PATH, publicationBytes?.get(PROPERTY_CATALOG_PATH) ?? incomingCatalog.rawBytes, true, expectedHashes.get(PROPERTY_CATALOG_PATH), exclusivePaths?.has(PROPERTY_CATALOG_PATH), stagedPaths?.get(PROPERTY_CATALOG_PATH), beforeReplacementPublish && !exclusivePaths?.has(PROPERTY_CATALOG_PATH) ? (temporaryPath) => beforeReplacementPublish(PROPERTY_CATALOG_PATH, temporaryPath) : undefined);
          written.push(PROPERTY_CATALOG_PATH);
          await publicationHook?.(PROPERTY_CATALOG_PATH);
        }
      }

      for (const note of plan.notes) {
        const staged = publicationBytes?.get(note.path);
        const text = staged === undefined ? noteText.get(note.id) ?? this.serializeNoteInput(note) : decodeVaultText(staged, note.path);
        failedPath = note.path;
        await this.publishImportDocument(note.path, text, false, expectedHashes.get(note.path), exclusivePaths?.has(note.path), stagedPaths?.get(note.path), beforeReplacementPublish && !exclusivePaths?.has(note.path) ? (temporaryPath) => beforeReplacementPublish(note.path, temporaryPath) : undefined);
        notes += 1;
        written.push(note.path);
        await publicationHook?.(note.path);
      }

      for (const database of plan.databases) {
        const path = databasePath(database.id);
        const staged = publicationBytes?.get(path);
        const text = staged === undefined ? databaseText.get(database.id) ?? serializeDatabase(database) : decodeVaultText(staged, path);
        failedPath = path;
        await this.publishImportDocument(path, text, true, expectedHashes.get(path), exclusivePaths?.has(path), stagedPaths?.get(path), beforeReplacementPublish && !exclusivePaths?.has(path) ? (temporaryPath) => beforeReplacementPublish(path, temporaryPath) : undefined);
        databases += 1;
        written.push(path);
        await publicationHook?.(path);
      }

      for (const view of incomingViews) {
        const path = databaseViewPath(view.databaseId, view.id);
        const entry = plan.entries.find((item) => item.kind === 'database-view' && item.id === view.id && item.path === path);
        failedPath = path;
        await this.publishImportDocument(path, publicationBytes?.has(path) ? decodeVaultText(publicationBytes.get(path)!, path) : entry?.text ?? this.serializeDatabaseViewInput(view), true, expectedHashes.get(path), exclusivePaths?.has(path), stagedPaths?.get(path), beforeReplacementPublish && !exclusivePaths?.has(path) ? (temporaryPath) => beforeReplacementPublish(path, temporaryPath) : undefined);
        databaseViews += 1;
        written.push(path);
        await publicationHook?.(path);
      }

      for (const entry of attachmentEntries) {
        const path = entry.path;
        const bytes = publicationBytes?.get(path) ?? entry.rawBytes!;
        const absolute = await this.validateAttachmentPath(path);
        failedPath = path;
        await this.assertImportTargetUnchanged(path, expectedHashes.get(path));
        if (exclusivePaths?.has(path) && stagedPaths?.has(path)) await linkFileAtomicExclusive(stagedPaths.get(path)!, absolute);
        else if (exclusivePaths?.has(path)) await writeFileAtomicExclusive(absolute, bytes);
        else await writeFileAtomic(absolute, bytes, beforeReplacementPublish && !exclusivePaths?.has(path) ? { beforeRename: (temporaryPath) => beforeReplacementPublish(path, temporaryPath) } : {});
        attachments += 1;
        written.push(path);
        await publicationHook?.(path);
      }

      // Ordering manifests reference saved views, so they are written only
      // after every view file exists.
      for (const order of incomingOrders) {
        if (existingOrderHashes.get(order.path) === order.hash) continue;
        failedPath = order.path;
        await this.publishImportDocument(order.path, publicationBytes?.get(order.path) ?? order.rawBytes, true, expectedHashes.get(order.path), exclusivePaths?.has(order.path), stagedPaths?.get(order.path), beforeReplacementPublish && !exclusivePaths?.has(order.path) ? (temporaryPath) => beforeReplacementPublish(order.path, temporaryPath) : undefined);
        databaseViewOrders += 1;
        written.push(order.path);
        await publicationHook?.(order.path);
      }

      for (const entry of automationEntries) {
        const path = entry.path;
        if (expectedHashes.get(path) === sha256Hex(entry.rawBytes ?? entry.text)) continue;
        failedPath = path;
        await this.publishImportDocument(path, publicationBytes?.get(path) ?? entry.rawBytes ?? entry.text, true, expectedHashes.get(path), exclusivePaths?.has(path), stagedPaths?.get(path), beforeReplacementPublish && !exclusivePaths?.has(path) ? (temporaryPath) => beforeReplacementPublish(path, temporaryPath) : undefined);
        automationFiles += 1;
        written.push(path);
        await publicationHook?.(path);
      }

      for (const entry of templateEntries) {
        if (expectedHashes.get(entry.path) === sha256Hex(entry.rawBytes ?? entry.text)) continue;
        failedPath = entry.path;
        await this.publishImportDocument(entry.path, publicationBytes?.get(entry.path) ?? entry.rawBytes ?? entry.text, true, expectedHashes.get(entry.path), exclusivePaths?.has(entry.path), stagedPaths?.get(entry.path), beforeReplacementPublish && !exclusivePaths?.has(entry.path) ? (temporaryPath) => beforeReplacementPublish(entry.path, temporaryPath) : undefined);
        templateFiles += 1;
        written.push(entry.path);
        await publicationHook?.(entry.path);
      }

      // Remove old locations only after every target is written, so a failed
      // import never leaves a note in neither location.
      for (const stalePath of stalePaths) {
        failedPath = stalePath;
        await this.removeDocument(stalePath, expectedHashes.get(stalePath));
        deleted.push(stalePath);
      }
    } catch (error) {
      if (written.length === 0 && deleted.length === 0) throw error;
      const paths = [...new Set([...written, ...deleted, ...(failedPath === undefined ? [] : [failedPath])])];
      throw new StorageError(
        'PARTIAL_WRITE',
        `Import stopped after changing ${written.length + deleted.length} path(s); inspect all reported paths before manual recovery: ${describe(error)}`,
        {
          cause: error,
          details: { paths },
        },
      );
    }

    return { notes, databases, databaseViews, ...(attachments === 0 ? {} : { attachments }), ...(databaseViewOrders === 0 ? {} : { databaseViewOrders }), ...(propertyCatalog === 0 ? {} : { propertyCatalog }), ...(automationFiles === 0 ? {} : { automationFiles }), ...(templateFiles === 0 ? {} : { templateFiles }) };
  }

  private async applyNewFilesAtomically(
    plan: ImportPlan,
    noteText: Map<string, string>,
    databaseText: Map<string, string>,
    views: DatabaseView[],
    sourceTemplateId: string,
  ): Promise<ImportReport> {
    if (plan.databases.length !== 1) throw new StorageError('INVALID_INPUT', 'Atomic template application requires one database definition.');
    const database = plan.databases[0]!;
    const files: Array<{ path: string; bytes: Buffer }> = [];

    // Build and validate every byte sequence before the transaction directory or
    // any final vault path is changed. The database definition is the commit marker.
    for (const note of plan.notes) files.push({ path: note.path, bytes: Buffer.from(noteText.get(note.id) ?? this.serializeNoteInput(note), 'utf8') });
    for (const view of views) {
      const path = databaseViewPath(view.databaseId, view.id);
      const entry = plan.entries.find((item) => item.kind === 'database-view' && item.id === view.id && item.path === path);
      files.push({ path, bytes: Buffer.from(entry?.text ?? this.serializeDatabaseViewInput(view), 'utf8') });
    }
    for (const item of plan.databases) files.push({ path: databasePath(item.id), bytes: Buffer.from(databaseText.get(item.id) ?? serializeDatabase(item), 'utf8') });

    for (const file of files) {
      await this.templateTransactionTarget(file.path, database.id);
      await this.assertImportTargetUnchanged(file.path, undefined);
    }

    const transactionId = randomUUID();
    const transactionPath = `${TEMPLATE_APPLY_TRANSACTION_PREFIX}${transactionId}`;
    const transactionDirectory = resolveInsideRoot(this.root, transactionPath);
    await assertInsideRoot(this.root, transactionDirectory, transactionPath);
    let transactionCreated = false;
    let manifest: TemplateApplyTransactionManifest = {
      format: 'nodus-template-apply-transaction',
      version: 1,
      state: 'prepared',
      sourceTemplateId,
      databaseId: database.id,
      files: files.map((file, index) => ({
        path: file.path,
        stagedName: `file-${String(index).padStart(6, '0')}.stage`,
        sha256: sha256Hex(file.bytes),
      })),
    };
    const manifestAbsolute = join(transactionDirectory, 'manifest.json');
    try {
      await mkdir(transactionDirectory, { mode: 0o700 });
      transactionCreated = true;
      await writeFileAtomic(manifestAbsolute, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      for (let index = 0; index < files.length; index += 1) {
        const staged = join(transactionDirectory, manifest.files[index]!.stagedName);
        await writeFileAtomic(staged, files[index]!.bytes, { mode: 0o600 });
      }
      for (const file of manifest.files) {
        const staged = join(transactionDirectory, file.stagedName);
        const target = await this.templateTransactionTarget(file.path, database.id);
        await this.publishTemplateTransactionFile(staged, target, file.path);
      }
      manifest = { ...manifest, state: 'committed' };
      await writeFileAtomic(manifestAbsolute, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      try {
        if (transactionCreated) {
          const current = await this.readTemplateApplyTransaction(transactionPath);
          if (current !== null) await this.rollbackTemplateApplyTransaction(transactionPath, current);
          else await this.removeUnpreparedTemplateTransaction(transactionPath);
        }
      } catch (rollbackError) {
        const paths = [...new Set([
          transactionPath,
          ...manifest.files.map((file) => file.path),
          ...(rollbackError instanceof StorageError ? rollbackError.details?.paths ?? [] : []),
        ])];
        throw new StorageError(
          'PARTIAL_WRITE',
          `Database template application stopped and rollback is incomplete. Preserve the transaction directory and reported paths; retrying an explicit database template apply will attempt safe recovery: ${describe(rollbackError)}`,
          { cause: new AggregateError([error, rollbackError], 'Template application and rollback failed'), details: { paths } },
        );
      }
      throw error;
    }

    let transactionCleanupPending = false;
    try { await this.cleanupTemplateApplyTransaction(transactionPath, manifest); }
    catch { transactionCleanupPending = true; }
    return {
      notes: plan.notes.length,
      databases: 1,
      databaseViews: views.length,
      ...(transactionCleanupPending ? { transactionCleanupPending: true } : {}),
    };
  }

  private async templateTransactionTarget(path: string, databaseId: string): Promise<string> {
    if (path === databasePath(databaseId)) return this.validateInternalPath(path);
    const viewPattern = /^database-views\/([0-9a-f-]+)\/([0-9a-f-]+)\.json$/.exec(path);
    const viewId = viewPattern?.[2] ?? '';
    if (viewPattern !== null && viewPattern[1] === databaseId && isUuidV4(viewId) && path === databaseViewPath(databaseId, viewId)) {
      return this.validateInternalPath(path);
    }
    if (path.startsWith('notes/') && path.endsWith('.md')) return this.validateNoteTarget(path);
    throw new StorageError('UNSAFE_PATH', `Template transaction target "${path}" is outside its allowed database, view, or starter-note paths`, { path });
  }

  private async publishTemplateTransactionFile(staged: string, target: string, relativePath: string): Promise<void> {
    try { await linkFileAtomicExclusive(staged, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') throw new StorageError('CONFLICT', `Template target "${relativePath}" appeared after validation; no existing file was replaced.`, { path: relativePath });
      throw storageFailure(error, 'Publish template file', relativePath);
    }
  }

  private async recoverTemplateApplyTransactionsUnlocked(): Promise<void> {
    let children: Dirent[];
    try { children = await readdir(this.root, { withFileTypes: true }); }
    catch (error) { throw storageFailure(error, 'Inspect template-application transactions', '.'); }
    for (const child of children.filter((entry) => entry.name.startsWith(TEMPLATE_APPLY_TRANSACTION_PREFIX)).sort((a, b) => a.name.localeCompare(b.name))) {
      const transactionPath = child.name;
      const transactionId = transactionPath.slice(TEMPLATE_APPLY_TRANSACTION_PREFIX.length);
      if (!isUuidV4(transactionId) || child.isSymbolicLink() || !child.isDirectory()) {
        throw new StorageError('PARTIAL_WRITE', 'An unrecognized template-application transaction entry blocks safe retry. Preserve it for manual inspection.', { details: { paths: [transactionPath] } });
      }
      const manifest = await this.readTemplateApplyTransaction(transactionPath);
      if (manifest === null) {
        try { await this.removeUnpreparedTemplateTransaction(transactionPath); }
        catch (error) { throw new StorageError('PARTIAL_WRITE', `An incomplete template-application staging directory could not be safely cleaned: ${describe(error)}`, { cause: error, details: { paths: [transactionPath] } }); }
        continue;
      }
      try {
        if (manifest.state === 'prepared') await this.rollbackTemplateApplyTransaction(transactionPath, manifest);
        else await this.cleanupTemplateApplyTransaction(transactionPath, manifest);
      } catch (error) {
        throw new StorageError('PARTIAL_WRITE', `Template-application recovery stopped without changing unverified target files: ${describe(error)}`, {
          cause: error,
          details: { paths: [...new Set([transactionPath, ...manifest.files.map((file) => file.path)])] },
        });
      }
    }
  }

  private async readTemplateApplyTransaction(transactionPath: string): Promise<TemplateApplyTransactionManifest | null> {
    const manifestPath = `${transactionPath}/manifest.json`;
    try {
      const absolute = await this.validateInternalPath(manifestPath);
      const bytes = await this.readBytesAt(absolute, manifestPath);
      return parseTemplateApplyTransactionManifest(decodeVaultText(bytes, manifestPath));
    } catch (error) {
      if (isMissing(error) || (error instanceof StorageError && error.code === 'NOT_FOUND')) return null;
      throw error;
    }
  }

  private async rollbackTemplateApplyTransaction(transactionPath: string, manifest: TemplateApplyTransactionManifest): Promise<void> {
    const transactionDirectory = resolveInsideRoot(this.root, transactionPath);
    const unresolved: string[] = [];
    for (const file of [...manifest.files].reverse()) {
      const stagedAbsolute = join(transactionDirectory, file.stagedName);
      const targetAbsolute = await this.templateTransactionTarget(file.path, manifest.databaseId);
      let stagedInfo;
      let targetInfo;
      try { targetInfo = await lstat(targetAbsolute, { bigint: true }); }
      catch (error) { if (isMissing(error)) continue; throw error; }
      try { stagedInfo = await lstat(stagedAbsolute, { bigint: true }); }
      catch (error) { if (isMissing(error)) continue; throw error; }
      if (!stagedInfo.isFile() || stagedInfo.isSymbolicLink() || !targetInfo.isFile() || targetInfo.isSymbolicLink() || stagedInfo.dev !== targetInfo.dev || stagedInfo.ino !== targetInfo.ino) {
        // A different inode is not ours to remove (it may be an external user's
        // file created after preflight). Preserve it while rolling back our links.
        continue;
      }
      try {
        if (sha256Hex(await readFile(targetAbsolute)) !== file.sha256) {
          unresolved.push(file.path);
          continue;
        }
      } catch {
        unresolved.push(file.path);
        continue;
      }
      try { await unlink(targetAbsolute); }
      catch { unresolved.push(file.path); }
    }
    if (unresolved.length > 0) throw new StorageError('PARTIAL_WRITE', 'Rollback preserved target files whose staged-file identity could not be proven.', { details: { paths: [...new Set(unresolved)] } });
    await this.cleanupTemplateApplyTransaction(transactionPath, manifest);
  }

  private async cleanupTemplateApplyTransaction(transactionPath: string, manifest: TemplateApplyTransactionManifest): Promise<void> {
    const transactionDirectory = resolveInsideRoot(this.root, transactionPath);
    const absoluteDirectory = await this.validateInternalPath(transactionPath);
    const directoryInfo = await lstat(absoluteDirectory);
    if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw new StorageError('UNSAFE_PATH', 'Template transaction must be a regular directory', { path: transactionPath });
    const allowed = new Set(['manifest.json', ...manifest.files.map((file) => file.stagedName)]);
    const children = await readdir(absoluteDirectory, { withFileTypes: true });
    for (const child of children) {
      const temporaryAtomicWrite = child.name.startsWith(TEMP_PREFIX) && isUuidV4(child.name.slice(TEMP_PREFIX.length));
      if (!allowed.has(child.name) && !temporaryAtomicWrite) throw new StorageError('CONFLICT', `Unexpected entry in template transaction; preserve it: "${child.name}"`, { path: `${transactionPath}/${child.name}` });
      if (child.isSymbolicLink() || !child.isFile()) throw new StorageError('UNSAFE_PATH', 'Template transaction children must be regular files', { path: `${transactionPath}/${child.name}` });
    }
    const removalOrder = [...children.filter((child) => child.name !== 'manifest.json'), ...children.filter((child) => child.name === 'manifest.json')];
    for (const child of removalOrder) {
      try { await unlink(join(transactionDirectory, child.name)); }
      catch (error) { if (!isMissing(error)) throw storageFailure(error, 'Clean template-application staging file', `${transactionPath}/${child.name}`); }
    }
    try { await rmdir(absoluteDirectory); }
    catch (error) { throw storageFailure(error, 'Remove template-application staging directory', transactionPath); }
  }

  private async removeUnpreparedTemplateTransaction(transactionPath: string): Promise<void> {
    const absoluteDirectory = await this.validateInternalPath(transactionPath);
    const directoryInfo = await lstat(absoluteDirectory);
    if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw new StorageError('UNSAFE_PATH', 'Template transaction must be a regular directory', { path: transactionPath });
    const children = await readdir(absoluteDirectory, { withFileTypes: true });
    if (children.some((child) => !child.name.startsWith(TEMP_PREFIX) || !isUuidV4(child.name.slice(TEMP_PREFIX.length)) || child.isSymbolicLink() || !child.isFile())) {
      throw new StorageError('CONFLICT', 'An unprepared template transaction contains unknown files; preserve it for manual inspection.', { path: transactionPath });
    }
    for (const child of children) await unlink(join(absoluteDirectory, child.name));
    await rmdir(absoluteDirectory);
  }

  private async assertImportTargetUnchanged(path: string, expectedHash: string | undefined): Promise<void> {
    const absolute = await this.validateInternalPath(path);
    if (!(await pathExists(absolute))) {
      if (expectedHash !== undefined) throw importTargetChanged(path);
      return;
    }
    if (expectedHash === undefined) throw importTargetChanged(path);
    const current = await this.readBytesAt(absolute, path);
    if (sha256Hex(current) !== expectedHash) throw importTargetChanged(path);
  }

  private async publishImportDocument(path: string, bytes: string | Uint8Array, allowReserved: boolean, expectedHash: string | undefined, exclusive: boolean | undefined, stagedPath?: string, beforeReplacementPublish?: (temporaryPath: string) => Promise<void>): Promise<void> {
    const absolute = allowReserved ? await this.validateInternalPath(path) : await this.validateNoteTarget(path);
    if (exclusive) {
      await this.assertImportTargetUnchanged(path, undefined);
      if (stagedPath !== undefined) await linkFileAtomicExclusive(stagedPath, absolute);
      else await writeFileAtomicExclusive(absolute, Buffer.from(bytes));
      return;
    }
    await this.writeDocument(path, bytes, allowReserved, () => this.assertImportTargetUnchanged(path, expectedHash), beforeReplacementPublish);
  }

  private async removeDocument(path: string, expectedHash: string | undefined): Promise<void> {
    const absolute = await this.validateReadPath(path);
    await this.assertImportTargetUnchanged(path, expectedHash);
    try {
      await unlink(absolute);
    } catch (error) {
      throw storageFailure(error, 'Remove imported file', path);
    }
  }

  private async readPropertyCatalogUnlocked(): Promise<PropertyCatalogSnapshot> {
    const file = await this.readPropertyCatalogFileUnlocked();
    return file === null
      ? { catalog: { properties: [] }, hash: null }
      : { catalog: file.catalog, hash: file.hash };
  }

  private async readPropertyCatalogFileUnlocked(): Promise<PropertyCatalogFile | null> {
    const absolute = await this.validatePropertyCatalogPath();
    let info;
    try {
      info = await lstat(absolute);
    } catch (error) {
      if (isMissing(error)) return null;
      if ((error as NodeJS.ErrnoException).code === 'ENOTDIR') {
        throw new StorageError('CONFLICT', 'Cannot read property catalog because its parent path is not a directory', { path: PROPERTY_CATALOG_PATH });
      }
      throw storageFailure(error, 'Read property catalog', PROPERTY_CATALOG_PATH);
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new StorageError('UNSAFE_PATH', `Property catalog must be a regular file at "${PROPERTY_CATALOG_PATH}"`, { path: PROPERTY_CATALOG_PATH });
    }

    const bytes = await this.readBytesAt(absolute, PROPERTY_CATALOG_PATH);
    const text = decodeVaultText(bytes, PROPERTY_CATALOG_PATH);
    try {
      const catalog = parsePropertyCatalog(text);
      const version = catalogVersionFromText(text);
      return { path: PROPERTY_CATALOG_PATH, text, rawBytes: Buffer.from(bytes), hash: sha256Hex(bytes), version, catalog };
    } catch (error) {
      throw wrapContentError(error, PROPERTY_CATALOG_PATH);
    }
  }

  /** Validate both path components and their filesystem kinds before catalog reads or writes. */
  private async validatePropertyCatalogPath(): Promise<string> {
    const absolute = await this.validateInternalPath(PROPERTY_CATALOG_PATH);
    const directory = resolveInsideRoot(this.root, 'properties');
    let directoryInfo;
    try {
      directoryInfo = await lstat(directory);
    } catch (error) {
      if (isMissing(error)) return absolute;
      throw storageFailure(error, 'Inspect property catalog directory', 'properties');
    }
    if (directoryInfo.isSymbolicLink()) throw new StorageError('UNSAFE_PATH', 'Property catalog directory cannot be a symbolic link', { path: 'properties' });
    if (!directoryInfo.isDirectory()) throw new StorageError('CONFLICT', 'The vault path "properties" exists and is not a directory', { path: 'properties' });
    await assertNotSymlink(absolute, PROPERTY_CATALOG_PATH);
    return absolute;
  }

  private async parseNotesStrict(): Promise<ParsedNote[]> {
    const { entries } = await walkVault(this.root);
    const parsed: ParsedNote[] = [];
    const seen = new Map<string, string>();

    for (const entry of entries) {
      if (entry.kind !== 'note') continue;

      let note: Note;
      let text: string;
      let bytes: Buffer;
      try {
        bytes = await this.readBytes(entry);
        text = decodeVaultText(bytes, entry.path);
        note = parseNote(text, entry.path);
      } catch (error) {
        throw wrapContentError(error, entry.path);
      }

      const previous = seen.get(note.id);
      if (previous !== undefined) {
        throw new StorageError(
          'DUPLICATE_ID',
          `Note ID "${note.id}" is used by both "${previous}" and "${entry.path}"`,
          { details: { ids: [note.id], paths: [previous, entry.path] } },
        );
      }

      seen.set(note.id, entry.path);
      parsed.push({ note, text, bytes });
    }

    return parsed;
  }

  private async parseDatabasesStrict(): Promise<ParsedDatabase[]> {
    const { entries, issues } = await walkVault(this.root);
    const reservedIssue = issues.find((issue) => issue.path.startsWith('databases/'));
    if (reservedIssue !== undefined) {
      throw new StorageError('INVALID_CONTENT', reservedIssue.message, { path: reservedIssue.path });
    }
    const parsed: ParsedDatabase[] = [];

    for (const entry of entries) {
      if (entry.kind !== 'database') continue;

      let database: DatabaseDefinition;
      let text: string;
      let bytes: Buffer;
      try {
        bytes = await this.readBytes(entry);
        text = decodeVaultText(bytes, entry.path);
        database = parseDatabase(text);
      } catch (error) {
        throw wrapContentError(error, entry.path);
      }

      const expected = databasePath(database.id);
      if (entry.path !== expected) {
        throw new StorageError(
          'INVALID_CONTENT',
          `Database ID "${database.id}" must be stored at "${expected}", found "${entry.path}"`,
          { path: entry.path, details: { ids: [database.id], paths: [entry.path] } },
        );
      }

      parsed.push({ database, text, bytes });
    }

    return parsed;
  }

  private async parseDatabaseViewsStrict(): Promise<ParsedDatabaseView[]> {
    const { entries, issues } = await walkVault(this.root);
    const issue = issues.find((item) => item.path === 'database-views' || item.path.startsWith('database-views/'));
    if (issue) throw new StorageError('INVALID_CONTENT', issue.message, { path: issue.path });
    const parsed: ParsedDatabaseView[] = [];
    const ids = new Map<string, string>();
    for (const entry of entries) {
      if (entry.kind !== 'database-view') continue;
      let view: DatabaseView; let text: string; let bytes: Buffer;
      try { bytes = await this.readBytes(entry); text = decodeVaultText(bytes, entry.path); view = parseDatabaseView(text); }
      catch (error) { throw wrapContentError(error, entry.path); }
      const expected = databaseViewPath(view.databaseId, view.id);
      if (entry.path !== expected) throw new StorageError('INVALID_CONTENT', `Saved view must be stored at "${expected}", found "${entry.path}"`, { path: entry.path, details: { ids: [view.databaseId, view.id], paths: [entry.path, expected] } });
      const previous = ids.get(view.id);
      if (previous !== undefined) throw new StorageError('DUPLICATE_ID', `Saved view ID "${view.id}" is used by both "${previous}" and "${entry.path}"`, { details: { ids: [view.id], paths: [previous, entry.path] } });
      ids.set(view.id, entry.path);
      parsed.push({ view, text, bytes, path: entry.path });
    }
    return parsed;
  }

  private async findNote(id: string): Promise<ParsedNote> {
    return this.locateNote(id);
  }

  private async locateNote(id: string): Promise<ParsedNote> {
    const { entries } = await walkVault(this.root);
    const failures: StorageError[] = [];
    let found: ParsedNote | undefined;

    for (const entry of entries) {
      if (entry.kind !== 'note') continue;

      let note: Note;
      let text: string;
      let bytes: Buffer;
      try {
        bytes = await this.readBytes(entry);
        text = decodeVaultText(bytes, entry.path);
        note = parseNote(text, entry.path);
      } catch (error) {
        failures.push(wrapContentError(error, entry.path));
        continue;
      }

      if (note.id !== id) continue;

      if (found !== undefined) {
        throw new StorageError('DUPLICATE_ID', `Note ID "${id}" is used by more than one file`, {
          details: { ids: [id], paths: [found.note.path, entry.path] },
        });
      }
      found = { note, text, bytes };
    }

    if (found !== undefined) return found;
    const firstFailure = failures[0];
    if (firstFailure !== undefined) throw firstFailure;
    throw NOTE_NOT_FOUND(id);
  }

  private serializeDatabaseInput(database: DatabaseDefinition): string {
    try {
      return serializeDatabase(database);
    } catch (error) {
      throw wrapInputError(error, 'Invalid database definition');
    }
  }

  private serializeDatabaseViewInput(view: DatabaseView): string {
    try { return serializeDatabaseView(view); } catch (error) { throw wrapInputError(error, 'Invalid saved view'); }
  }

  private async validateDatabaseViewSchema(view: DatabaseView, expectedHash?: string): Promise<void> {
    let stored: { database: DatabaseDefinition; hash: string };
    try { stored = await this.readDatabaseWithHash(view.databaseId); }
    catch (error) { throw wrapInputError(error, 'Saved view database is unavailable'); }
    if (expectedHash !== undefined && expectedHash !== stored.hash) throw staleWrite(databasePath(view.databaseId), stored.hash);
    try { validateViewReferences(view, stored.database); }
    catch (error) { throw wrapInputError(error, 'Invalid saved view references'); }
  }

  private serializeNoteInput(note: Note): string {
    try {
      return serializeNote(note);
    } catch (error) {
      throw wrapInputError(error, 'Invalid note');
    }
  }

  private async validateReadPath(path: string): Promise<string> {
    return this.validateDocumentPath(path);
  }

  private async validateDocumentPath(path: string): Promise<string> {
    let valid: string;
    try {
      valid = validateNotePath(path);
    } catch (error) {
      throw wrapInputError(error, 'Invalid path');
    }
    return this.validateInternalPath(valid);
  }

  private async publishStagedReviewedBytes(destination: string, destinationPath: string, text: string, stagingPath: string): Promise<void> {
    if (!isMergedPublicationAnchorName(basename(stagingPath)) || dirname(stagingPath) !== dirname(destinationPath)) {
      throw new StorageError('UNSAFE_PATH', 'Invalid merged publication anchor path', { path: stagingPath });
    }
    const source = await this.validateInternalPath(stagingPath);
    const info = await lstat(source, { bigint: true });
    if (!info.isFile() || info.isSymbolicLink()) throw new StorageError('INVALID_CONTENT', 'Merged publication anchor is not a regular file');
    const bytes = await this.readBytesAt(source, stagingPath);
    const afterRead = await lstat(source, { bigint: true });
    if (afterRead.dev !== info.dev || afterRead.ino !== info.ino) {
      throw new StorageError('STALE_WRITE', 'Merged publication anchor changed while it was being verified', { path: stagingPath });
    }
    if (!bytes.equals(Buffer.from(text))) throw new StorageError('STALE_WRITE', 'Merged publication anchor differs from reviewed bytes', { path: stagingPath });
    try {
      await linkFileAtomicExclusive(source, destination);
    } catch (error) {
      throw storageFailure(error, 'Publish merged document', destinationPath);
    }
  }

  /** For Nodus-owned paths built from validated IDs, such as database files. */
  private async validateInternalPath(path: string): Promise<string> {
    const absolute = resolveInsideRoot(this.root, path);
    await assertInsideRoot(this.root, absolute, path);
    // The scanner excludes directory symlinks even when they stay inside the root.
    let component = this.root;
    for (const segment of path.split('/')) {
      component = join(component, segment);
      await assertNotSymlink(component, path);
    }
    return absolute;
  }

  private async validateNoteTarget(path: string, previewBudget?: TraversalBudget): Promise<string> {
    const absolute = await this.validateDocumentPath(path);
    if (path.split('/').some((segment) => segment.startsWith('.'))) {
      throw new StorageError('UNSAFE_PATH', `Hidden note path "${path}" is excluded from the vault`, {
        path,
      });
    }
    if (isReservedNotePath(path.toLowerCase())) {
      throw new StorageError(
        'INVALID_INPUT',
        `Path "${path}" is reserved for Nodus database metadata`,
        { path, details: { paths: [path] } },
      );
    }
    if (path.split('/')[0]?.normalize('NFC').toLowerCase() === ATTACHMENTS_DIR) {
      const attachmentDirectory = resolveInsideRoot(this.root, ATTACHMENTS_DIR);
      if (await pathExists(attachmentDirectory) && (previewBudget === undefined
        ? await isManagedAttachmentDirectory(attachmentDirectory)
        : (await boundedEntries(attachmentDirectory, previewBudget)).every((child) => child.name.startsWith('.') || (!child.isSymbolicLink() && child.isFile() && attachmentPathId(`${ATTACHMENTS_DIR}/${child.name}`) !== undefined)))) {
        throw new StorageError('INVALID_INPUT', `Path "${path}" is reserved for managed attachments`, { path });
      }
    }
    return absolute;
  }

  /**
 * Re-hashes the file immediately before a conditional write. No-op when
 * `expectedHash` was not supplied. Public mutations hold the shared root lock.
   */
  private async assertUnchanged(
    absolute: string,
    path: string,
    expectedHash: string | undefined,
  ): Promise<void> {
    if (expectedHash === undefined) return;
    const bytes = await this.readBytesAt(absolute, path);
    const current = sha256Hex(bytes);
    if (current !== expectedHash) throw staleWrite(path, current);
  }

  private async writeDocument(
    path: string,
    text: string | Uint8Array,
    allowReserved = false,
    beforeWrite?: () => Promise<void>,
    beforeRename?: (temporaryPath: string) => Promise<void>,
  ): Promise<void> {
    const absolute = allowReserved
      ? await this.validateInternalPath(path)
      : await this.validateNoteTarget(path);
    await beforeWrite?.();
    try {
      await writeFileAtomic(absolute, text, beforeRename === undefined ? {} : { beforeRename });
    } catch (error) {
      throw storageFailure(error, 'Write file', path);
    }
  }

  private async readText(entry: WalkEntry): Promise<string> {
    return this.readTextAt(entry.absolute, entry.path);
  }

  private async readBytes(entry: WalkEntry): Promise<Buffer> {
    return this.readBytesAt(entry.absolute, entry.path);
  }

  private async readTextAt(absolute: string, relativePath: string): Promise<string> {
    return decodeVaultText(await this.readBytesAt(absolute, relativePath), relativePath);
  }

  private async readBytesAt(absolute: string, relativePath: string): Promise<Buffer> {
    // A symlink swapped in after the directory walk would let one read escape
    // the vault, so assert before reading.
    await assertNotSymlink(absolute, relativePath);
    try {
      return await readFile(absolute);
    } catch (error) {
      if (isMissing(error)) {
        throw new StorageError('NOT_FOUND', `File "${relativePath}" was not found`, {
          path: relativePath,
        });
      }
      throw storageFailure(error, 'Read file', relativePath);
    }
  }
}

function catalogVersionFromText(text: string): number {
  const parsed = JSON.parse(text) as { version?: unknown };
  return typeof parsed.version === 'number' ? parsed.version : 0;
}

function decodeVaultText(bytes: Uint8Array, path: string): string {
  try {
    // Keep a valid BOM in raw text; the Markdown parser handles it separately.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new StorageError('INVALID_CONTENT', `File "${path}" is not valid UTF-8 text`, { path });
  }
}

function planResourceBytes(plan: ImportPlan, kind: string, id: string, path: string): Buffer {
  if (kind === 'property-catalog' && plan.propertyCatalog?.path === path) return Buffer.from(plan.propertyCatalog.rawBytes);
  const order = (plan.databaseViewOrders ?? []).find((item) => kind === 'database-view-order' && item.databaseId === id && item.path === path);
  if (order) return Buffer.from(order.rawBytes);
  const entry = plan.entries.find((item) => item.kind === kind && item.id === id && item.path === path);
  if (!entry) throw new StorageError('INVALID_CONTENT', `The reviewed plan is missing ${kind} ${id} at ${path}.`, { path });
  return Buffer.from(entry.rawBytes ?? Buffer.from(entry.text, 'utf8'));
}

function snapshotResourceBytes(snapshot: PortableExportSnapshot): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  const add = (kind: string, id: string, path: string, bytes: Uint8Array | string) => result.set(JSON.stringify([kind, id, path]), Buffer.from(bytes));
  for (const entry of [...snapshot.entries, ...snapshot.automationFiles, ...snapshot.templateFiles]) add(entry.kind, entry.id, entry.path, entry.rawBytes ?? entry.text);
  if (snapshot.propertyCatalog) add('property-catalog', 'property-catalog', snapshot.propertyCatalog.path, snapshot.propertyCatalog.rawBytes);
  for (const order of snapshot.databaseViewOrders) add('database-view-order', order.databaseId, order.path, order.rawBytes);
  return result;
}

function snapshotResourceInventory(snapshot: PortableExportSnapshot): Array<{ kind: string; id: string; path: string; bytes: number; sha256: string }> {
  return [...snapshotResourceBytes(snapshot)].map(([identity, bytes]) => {
    const [kind, id, path] = JSON.parse(identity) as [string, string, string];
    return { kind, id, path, bytes: bytes.byteLength, sha256: sha256Hex(bytes) };
  }).sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

function visibleParents(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  if (['databases', 'database-views', 'attachments'].includes(parts[0] ?? '')) return [];
  const result: string[] = [];
  let current = '';
  for (const part of parts) {
    if (part.startsWith('.')) break;
    current = current ? `${current}/${part}` : part;
    result.push(current);
  }
  return result;
}

function importJournalDigest(journal: ImportTransactionJournal | Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(journal), 'utf8').digest('hex');
}

function isImportTransactionFile(value: unknown): value is ImportTransactionFile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const file = value as Record<string, unknown>;
  return typeof file.kind === 'string' && typeof file.id === 'string' && typeof file.path === 'string' &&
    (file.decision === 'add' || file.decision === 'replace') && /^[a-f0-9]{64}$/.test(String(file.sourceSha256)) &&
    Number.isSafeInteger(file.size) && (file.size as number) >= 0 && typeof file.stagedName === 'string' && /^resource-[0-9]{6}\.bin$/.test(file.stagedName) &&
    (file.destinationSha256 === null || /^[a-f0-9]{64}$/.test(String(file.destinationSha256))) &&
    (file.backupName === undefined || (typeof file.backupName === 'string' && /^resource-[0-9]{6}\.bin$/.test(file.backupName))) &&
    (file.publishedDev === undefined || /^\d+$/.test(String(file.publishedDev))) && (file.publishedIno === undefined || /^\d+$/.test(String(file.publishedIno))) &&
    (file.replacementTempName === undefined || (isAtomicTemporaryName(file.replacementTempName) && file.publishedDev !== undefined && file.publishedIno !== undefined)) &&
    ['staged', 'pending', 'published', 'restored'].includes(String(file.publication));
}

function isAtomicTemporaryName(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(TEMP_PREFIX) && isUuidV4(value.slice(TEMP_PREFIX.length));
}

function isMergedPublicationAnchorName(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(MERGED_PUBLICATION_PREFIX) &&
    isUuidV4(value.slice(MERGED_PUBLICATION_PREFIX.length));
}

function isImportDecision(value: unknown): value is ImportConflictDecision {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const decision = value as Record<string, unknown>;
  return typeof decision.kind === 'string' && typeof decision.id === 'string' && typeof decision.path === 'string' && ['add', 'skip', 'replace'].includes(String(decision.choice));
}

function isImportTransactionFolder(value: unknown): value is ImportTransactionFolder {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const folder = value as Record<string, unknown>;
  const managedHiddenFolders = new Set(['.nodus-automations', '.nodus-templates', '.nodus-orders', '.nodus-orders/database-views']);
  const validPath = typeof folder.path === 'string' && folder.path.length > 0 && !folder.path.startsWith('/') && !folder.path.includes('\\') && !folder.path.includes(':') && !/[\u0000-\u001f\u007f]/.test(folder.path) && folder.path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && (!part.startsWith('.') || managedHiddenFolders.has(folder.path as string)));
  return validPath && ['pending', 'created', 'retained', 'removed'].includes(String(folder.state)) &&
    (folder.dev === undefined || /^\d+$/.test(String(folder.dev))) && (folder.ino === undefined || /^\d+$/.test(String(folder.ino))) &&
    (['created', 'retained', 'removed'].includes(String(folder.state)) ? /^\d+$/.test(String(folder.dev)) && /^\d+$/.test(String(folder.ino)) : folder.dev === undefined && folder.ino === undefined);
}

function isVisibleImportFolder(path: string): boolean { const first = path.split('/')[0] ?? ''; return !first.startsWith('.') && !['databases', 'database-views', 'attachments'].includes(first); }
function comparePath(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

function importOperationStatus(journal: ImportTransactionJournal): import('../contracts.js').ImportOperationStatus {
  const byIdentity = new Map(journal.files.map((file) => [JSON.stringify([file.kind, file.id, file.path]), file] as const));
  return { operationId: journal.operationId, state: journal.state, startedAt: journal.startedAt, updatedAt: journal.updatedAt, resources: journal.decisions.map((decision) => {
    const file = byIdentity.get(JSON.stringify([decision.kind, decision.id, decision.path]));
    return { kind: decision.kind, id: decision.id, path: decision.path, decision: decision.choice, publication: decision.choice === 'skip' ? 'skipped' as const : file?.publication ?? 'staged' as const };
  }), ...(journal.failure ? { failure: journal.failure } : {}) };
}

function summaryOf(note: Note): NoteSummary {
  return { id: note.id, path: note.path, title: note.title, updatedAt: note.updatedAt };
}

function contentIssue(error: unknown, path: string): StorageIssue {
  const wrapped = wrapContentError(error, path);
  return {
    code: wrapped.code === 'UNSUPPORTED_VERSION' || wrapped.code === 'DUPLICATE_ID' || wrapped.code === 'UNSAFE_PATH'
      ? wrapped.code
      : 'INVALID_CONTENT',
    path,
    message: wrapped.message,
  };
}

function templateHealthIssue(error: unknown, path: string): StorageIssue {
  const issue = contentIssue(error, path);
  const recovery = issue.code === 'UNSUPPORTED_VERSION'
    ? ' Preserve the catalog and open it with a Nodus version that supports this format; no automatic downgrade was attempted.'
    : issue.code === 'DUPLICATE_ID'
      ? ' Give each template a unique stable ID, then save the catalog again.'
      : issue.code === 'UNSAFE_PATH'
        ? ' Preserve the current target and replace symlinks or non-regular entries with regular files inside the vault.'
        : ' Check file permissions and JSON/template fields, or restore the catalog from a known-good backup. No files were changed.';
  return { ...issue, message: `${issue.message}${recovery}` };
}

function parseTemplateApplyTransactionManifest(text: string): TemplateApplyTransactionManifest {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch (error) { throw new StorageError('INVALID_CONTENT', `Template transaction journal is not valid JSON: ${describe(error)}`); }
  if (!isPlainObject(value) || Object.keys(value).some((key) => !['format', 'version', 'state', 'sourceTemplateId', 'databaseId', 'files'].includes(key)) ||
    value.format !== 'nodus-template-apply-transaction' || value.version !== 1 || !['prepared', 'committed'].includes(String(value.state)) ||
    !isUuidV4(value.sourceTemplateId) || !isUuidV4(value.databaseId) || !Array.isArray(value.files) || value.files.length < 1 || value.files.length > 1101) {
    throw new StorageError('INVALID_CONTENT', 'Template transaction journal has an unsupported format or invalid metadata.');
  }
  const files: TemplateApplyTransactionFile[] = [];
  const foldedPaths = new Set<string>();
  let databaseFileCount = 0;
  for (let index = 0; index < value.files.length; index += 1) {
    const item: unknown = value.files[index];
    if (!isPlainObject(item) || Object.keys(item).some((key) => !['path', 'stagedName', 'sha256'].includes(key)) ||
      typeof item.path !== 'string' || typeof item.stagedName !== 'string' || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256) ||
      item.stagedName !== `file-${String(index).padStart(6, '0')}.stage`) {
      throw new StorageError('INVALID_CONTENT', `Template transaction journal file ${index} is invalid.`);
    }
    if (item.path === databasePath(value.databaseId)) databaseFileCount += 1;
    else if (item.path.startsWith('notes/')) {
      try {
        if (validateNotePath(item.path) !== item.path || item.path.endsWith('/')) throw new Error('not a canonical note path');
      } catch (error) { throw new StorageError('UNSAFE_PATH', `Template transaction note path is unsafe: ${describe(error)}`, { path: item.path }); }
    } else {
      const match = /^database-views\/([0-9a-f-]+)\/([0-9a-f-]+)\.json$/.exec(item.path);
      const viewId = match?.[2] ?? '';
      if (match === null || match[1] !== value.databaseId || !isUuidV4(viewId) || item.path !== databaseViewPath(value.databaseId, viewId)) {
        throw new StorageError('UNSAFE_PATH', 'Template transaction journal contains a path outside its database, views, or starter notes.', { path: item.path });
      }
    }
    const folded = foldPath(item.path);
    if (foldedPaths.has(folded)) throw new StorageError('CONFLICT', 'Template transaction journal contains duplicate target paths.', { path: item.path });
    foldedPaths.add(folded);
    files.push({ path: item.path, stagedName: item.stagedName, sha256: item.sha256 });
  }
  if (databaseFileCount !== 1) throw new StorageError('INVALID_CONTENT', 'Template transaction journal must include exactly one matching database definition.');
  return {
    format: 'nodus-template-apply-transaction', version: 1, state: value.state as 'prepared' | 'committed',
    sourceTemplateId: value.sourceTemplateId, databaseId: value.databaseId, files,
  };
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function sortByPath<T extends { path: string }>(items: T[]): T[] {
  return items.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

function foldPath(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

/** Mutex key: absolute path, case-folded so Windows path variants share one lock. */
function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function importTargetChanged(path: string): StorageError {
  return new StorageError('CONFLICT', `Import target "${path}" changed after preflight; no further write occurred`, {
    path,
    details: { paths: [path] },
  });
}
