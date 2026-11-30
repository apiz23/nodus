/**
 * Storage-agnostic file metadata and provider contract.
 *
 * Designed so local filesystem vaults (`LocalFsProvider`) and future remote
 * providers (e.g., BYO Supabase Storage/Postgres) share a single persistence boundary.
 */
export interface FileMeta {
  path: string;
  updatedAt: string; // ISO timestamp
  contentHash: string; // SHA-256 hex
  size: number;
}

export interface VaultStorageProvider {
  listFiles(prefix?: string): Promise<FileMeta[]>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string, expectedHash?: string): Promise<FileMeta>;
  deleteFile(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}
