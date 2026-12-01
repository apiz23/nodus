import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Note } from '../domain/note.js';
import { readPageIcon } from '../domain/page-icon.js';
import type { LinkIndex } from '../links/link-index.js';

export const SQLITE_CACHE_RELATIVE_PATH = '.nodus/index.sqlite';

export interface CachedNoteRow {
  id: string;
  path: string;
  title: string;
  updatedAt: string;
  createdAt: string;
  aliases: string[];
  tags: string[];
  icon: string | null;
  contentHash: string;
}

export interface FtsSearchHit {
  id: string;
  path: string;
  title: string;
  updatedAt: string;
  aliases: string[];
  icon: string | null;
  snippet: string;
  rank: number;
}

function tokenizeFtsQuery(rawQuery: string): string {
  const terms = rawQuery
    .normalize('NFC')
    .trim()
    .split(/\s+/)
    .map((term) => term.replace(/[^\p{L}\p{N}_-]+/gu, ''))
    .filter((term) => term.length > 0)
    .slice(0, 12);
  if (terms.length === 0) return '';
  return terms.map((term) => `"${term}"*`).join(' AND ');
}

/**
 * Rebuildable local SQLite FTS5 read cache stored at `.nodus/index.sqlite`.
 * Markdown files on disk remain the sole source of truth; deleting the cache
 * file triggers a clean rebuild on the next snapshot sync.
 */
export class SqliteReadCache {
  readonly dbPath: string;
  private db: DatabaseSync;
  private closed = false;

  private constructor(dbPath: string, db: DatabaseSync) {
    this.dbPath = dbPath;
    this.db = db;
  }

  /** Open or initialize the SQLite read cache under `<vaultRoot>/.nodus/index.sqlite`. */
  static open(vaultRoot: string): SqliteReadCache {
    const dbPath = join(vaultRoot, SQLITE_CACHE_RELATIVE_PATH);
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS notes_meta (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        title TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        aliases_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        frontmatter_json TEXT NOT NULL,
        body TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        icon TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_notes_meta_path ON notes_meta(path);
      CREATE INDEX IF NOT EXISTS idx_notes_meta_updated_at ON notes_meta(updated_at DESC);

      CREATE TABLE IF NOT EXISTS note_links (
        source_id TEXT NOT NULL,
        target_raw TEXT NOT NULL,
        resolved_id TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_note_links_source ON note_links(source_id);
      CREATE INDEX IF NOT EXISTS idx_note_links_resolved ON note_links(resolved_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        note_id UNINDEXED,
        title,
        aliases,
        path,
        tags,
        body,
        tokenize = 'unicode61'
      );
    `);
    return new SqliteReadCache(dbPath, db);
  }

  /** Incrementally sync cached note metadata, frontmatter, links, and FTS5 rows by `contentHash`. */
  syncNotes(notes: readonly Note[], hashes: ReadonlyMap<string, string>, linkIndex?: LinkIndex): { updated: number; removed: number } {
    if (this.closed) return { updated: 0, removed: 0 };

    const existingRows = this.db.prepare('SELECT id, content_hash FROM notes_meta').all() as Array<{ id: string; content_hash: string }>;
    const existingById = new Map(existingRows.map((row) => [row.id, row.content_hash]));
    const activeIds = new Set(notes.map((note) => note.id));

    const deleteMeta = this.db.prepare('DELETE FROM notes_meta WHERE id = ?');
    const deleteFts = this.db.prepare('DELETE FROM notes_fts WHERE note_id = ?');
    const deleteLinks = this.db.prepare('DELETE FROM note_links WHERE source_id = ?');

    const upsertMeta = this.db.prepare(`
      INSERT INTO notes_meta (id, path, title, updated_at, created_at, aliases_json, tags_json, frontmatter_json, body, content_hash, icon)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        path = excluded.path,
        title = excluded.title,
        updated_at = excluded.updated_at,
        created_at = excluded.created_at,
        aliases_json = excluded.aliases_json,
        tags_json = excluded.tags_json,
        frontmatter_json = excluded.frontmatter_json,
        body = excluded.body,
        content_hash = excluded.content_hash,
        icon = excluded.icon
    `);
    const insertFts = this.db.prepare(
      'INSERT INTO notes_fts (note_id, title, aliases, path, tags, body) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertLink = this.db.prepare(
      'INSERT INTO note_links (source_id, target_raw, resolved_id) VALUES (?, ?, ?)',
    );

    const linksBySource = new Map<string, Array<{ raw: string; resolvedId: string | null }>>();
    if (linkIndex) {
      for (const link of linkIndex.links) {
        let bucket = linksBySource.get(link.sourceId);
        if (!bucket) {
          bucket = [];
          linksBySource.set(link.sourceId, bucket);
        }
        bucket.push({
          raw: link.raw,
          resolvedId: link.resolution.status === 'resolved' ? link.resolution.noteId : null,
        });
      }
    }

    let updated = 0;
    let removed = 0;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of existingById.keys()) {
        if (!activeIds.has(id)) {
          deleteMeta.run(id);
          deleteFts.run(id);
          deleteLinks.run(id);
          removed += 1;
        }
      }

      for (const note of notes) {
        const hash = hashes.get(note.id) ?? note.updatedAt;
        if (existingById.get(note.id) === hash) continue;

        const icon = readPageIcon(note.extraFrontmatter);
        upsertMeta.run(
          note.id,
          note.path,
          note.title,
          note.updatedAt,
          note.createdAt,
          JSON.stringify(note.aliases),
          JSON.stringify(note.tags),
          JSON.stringify(note.extraFrontmatter),
          note.body,
          hash,
          icon,
        );
        deleteFts.run(note.id);
        insertFts.run(
          note.id,
          note.title,
          note.aliases.join(' '),
          note.path,
          note.tags.join(' '),
          note.body,
        );

        deleteLinks.run(note.id);
        const outgoing = linksBySource.get(note.id) ?? [];
        for (const link of outgoing) {
          insertLink.run(note.id, link.raw, link.resolvedId);
        }
        updated += 1;
      }

      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    return { updated, removed };
  }

  /** Run a ranked FTS5 full-text query over cached titles, aliases, paths, tags, and bodies. */
  searchFts(rawQuery: string, limit = 50): FtsSearchHit[] {
    if (this.closed) return [];
    const matchQuery = tokenizeFtsQuery(rawQuery);
    if (matchQuery === '') return [];

    const boundedLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db.prepare(`
      SELECT
        m.id,
        m.path,
        m.title,
        m.updated_at,
        m.aliases_json,
        m.icon,
        snippet(notes_fts, 5, '', '', '…', 18) AS snippet,
        bm25(notes_fts, 0.0, 10.0, 6.0, 3.0, 4.0, 1.0) AS rank
      FROM notes_fts
      JOIN notes_meta m ON m.id = notes_fts.note_id
      WHERE notes_fts MATCH ?
      ORDER BY rank ASC, m.updated_at DESC
      LIMIT ?
    `).all(matchQuery, boundedLimit) as Array<{
      id: string;
      path: string;
      title: string;
      updated_at: string;
      aliases_json: string;
      icon: string | null;
      snippet: string | null;
      rank: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      path: row.path,
      title: row.title,
      updatedAt: row.updated_at,
      aliases: JSON.parse(row.aliases_json) as string[],
      icon: row.icon,
      snippet: row.snippet ?? '',
      rank: row.rank,
    }));
  }

  /** Return cached metadata rows sorted by most recently updated. */
  listCachedNotes(): CachedNoteRow[] {
    if (this.closed) return [];
    const rows = this.db.prepare(
      'SELECT id, path, title, updated_at, created_at, aliases_json, tags_json, content_hash, icon FROM notes_meta ORDER BY updated_at DESC, path ASC',
    ).all() as Array<{
      id: string;
      path: string;
      title: string;
      updated_at: string;
      created_at: string;
      aliases_json: string;
      tags_json: string;
      content_hash: string;
      icon: string | null;
    }>;
    return rows.map((row) => ({
      id: row.id,
      path: row.path,
      title: row.title,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
      aliases: JSON.parse(row.aliases_json) as string[],
      tags: JSON.parse(row.tags_json) as string[],
      icon: row.icon,
      contentHash: row.content_hash,
    }));
  }

  /** Return cached outgoing/incoming link counts for a note. */
  linksForNote(noteId: string): Array<{ sourceId: string; targetRaw: string; resolvedId: string | null }> {
    if (this.closed) return [];
    const rows = this.db.prepare(
      'SELECT source_id, target_raw, resolved_id FROM note_links WHERE source_id = ? OR resolved_id = ?',
    ).all(noteId, noteId) as Array<{ source_id: string; target_raw: string; resolved_id: string | null }>;
    return rows.map((row) => ({
      sourceId: row.source_id,
      targetRaw: row.target_raw,
      resolvedId: row.resolved_id,
    }));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
