export {
  StorageError,
  isStorageError,
  type StorageErrorCode,
  type StorageErrorDetails,
  type StorageErrorOptions,
} from './errors.js';

export type {
  BackupManifest,
  BackupManifestApp,
  BackupManifestCounts,
  BackupManifestFile,
  BackupManifestFormats,
  BackupManifestPropertyCatalog,
  BackupOptions,
  BackupReport,
  BackupValidation,
  DatabaseStore,
  DatabaseSummary,
  DatabaseViewStore,
  DatabaseViewSummary,
  DatabaseViewOrder,
  DatabaseViewOrderFileSnapshot,
  DatabaseViewOrderStore,
  DatabaseViewWriteOptions,
  ExportReport,
  PortableExportSnapshot,
  ImportOptions,
  ImportPlan,
  ImportReport,
  NoteStore,
  NoteSummary,
  PropertyCatalogFile,
  RestorePreview,
  StorageHealth,
  StorageIssue,
  StorageIssueCode,
  TemplateStore,
  VaultEntry,
  VaultStorage,
} from './contracts.js';

export { TEMPLATE_FORMAT, TEMPLATE_VERSION, parseTemplate, parseTemplates, resolveNoteTemplate, serializeTemplates, type DatabaseTemplate, type NoteTemplate, type NodusTemplate, type TemplateVariable } from '../database/templates.js';

export type { FileMeta, VaultStorageProvider } from './provider.js';
export { FileSystemVault } from './fs/vault.js';
export { LocalFsProvider } from './fs/local-provider.js';
export {
  SUPABASE_BYOB_DEFAULT_BUCKET,
  SUPABASE_BYOB_DEFAULT_TABLE,
  SUPABASE_BYOB_SETUP_SQL,
  SupabaseStorageProvider,
  normalizeSupabaseUrl,
  type SupabaseConnectionCheckResult,
  type SupabaseStorageProviderOptions,
  type StructuredSupabaseSnapshot,
  type StructuredSupabaseSyncCounts,
  type SupabaseWorkspacePurgeResult,
} from './supabase-provider.js';
export {
  deleteByobConfig,
  deleteByobRemoteItem,
  inspectByobLocalChanges,
  inspectByobRemoteDiff,
  listByobRemoteItems,
  purgeByobRemoteWorkspace,
  readByobConfig,
  readByobSyncState,
  saveByobConfig,
  syncByobItem,
  syncByobVault,
  toPublicByobConfig,
  type ByobConflictResolution,
  type ByobDeleteRemoteItemInput,
  type ByobDeleteRemoteItemResult,
  type ByobLocalChange,
  type ByobLocalChangeKind,
  type ByobLocalChangesSummary,
  type ByobPurgeWorkspaceResult,
  type ByobRemoteCheck,
  type ByobRemoteDiffEntry,
  type ByobRemoteDiffState,
  type ByobRemoteInventory,
  type ByobRemoteItem,
  type ByobSyncConflict,
  type ByobSyncConfig,
  type ByobSyncItemInput,
  type ByobSyncItemResult,
  type ByobSyncMode,
  type ByobSyncResult,
  type ByobSyncState,
  type PublicByobSyncConfig,
} from './byob-sync.js';
export { DATABASE_VIEW_FORMAT, DATABASE_VIEW_VERSION, parseDatabaseView, serializeDatabaseView, diagnoseDatabaseView, validateViewReferences, type DatabaseView, type ViewFilter, type ViewFilterOperator, type ViewSort, type DatabaseViewDiagnostic } from '../database/database-view.js';
export { exportVault } from './portable/export.js';
export { PORTABLE_EXPORT_FORMAT, PORTABLE_EXPORT_VERSION, PORTABLE_EXPORT_MANIFEST, PORTABLE_RESOURCE_KINDS, createPortableManifest, portableManifestDigest, serializePortableManifest, validatePortableExport, validatePortableManifest, validatePortablePath, sha256 as portableSha256, type PortableExportManifest, type PortableExportResource, type PortableResourceKind } from './portable/manifest.js';
export { applyImport, planImport, previewImport } from './portable/import.js';
export { createBackup, previewRestore, restoreBackup, validateBackup } from './backup/backup.js';
export {
  STARTER_DATABASE_IDS,
  appendDailyBodyEntry,
  appendToDailyNote,
  appendToDailyNoteWithVault,
  ensureDailyNote,
  formatTodayDate,
  seedStarterWorkspace,
} from './seed.js';
export {
  compileWeeklyDigest,
  compileWeeklyDigestWithVault,
  extractDailyDigestLines,
  getWorkWeekRange,
  type WeeklyDigestDailyEntry,
  type WeeklyDigestResult,
  type WeeklyDigestTaskEntry,
} from './weekly-digest.js';
