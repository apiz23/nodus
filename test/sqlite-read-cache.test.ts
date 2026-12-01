import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Note } from '../src/domain/note.js';
import { buildLinkIndex } from '../src/links/link-index.js';
import { SQLITE_CACHE_RELATIVE_PATH, SqliteReadCache } from '../src/search/sqlite-cache.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nodus-sqlite-cache-'));
  tempDirs.push(dir);
  return dir;
}

function noteFixture(overrides: Partial<Note> & { id: string; title: string; path: string }): Note {
  return {
    id: overrides.id,
    title: overrides.title,
    path: overrides.path,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-11-02T00:00:00.000Z',
    aliases: overrides.aliases ?? [],
    tags: overrides.tags ?? [],
    body: overrides.body ?? '',
    extraFrontmatter: overrides.extraFrontmatter ?? {},
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('SqliteReadCache', () => {
  it('stores notes under .nodus/index.sqlite, incrementally updates by hash, and removes deleted notes', async () => {
    const root = await makeTempDir();
    const cache = SqliteReadCache.open(root);
    try {
      const alpha = noteFixture({
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Alpha Roadmap',
        path: 'alpha.md',
        tags: ['roadmap'],
        aliases: ['Q4 Plan'],
        body: 'Launch [[Beta Spec]] with local SQLite FTS5 indexing.',
      });
      const beta = noteFixture({
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Beta Spec',
        path: 'specs/beta.md',
        body: 'Storage details and slash commands.',
      });

      const notes = [alpha, beta];
      const hashes = new Map([[alpha.id, 'hash-a1'], [beta.id, 'hash-b1']]);
      const links = buildLinkIndex(notes);

      const first = cache.syncNotes(notes, hashes, links);
      expect(first).toEqual({ updated: 2, removed: 0 });
      expect(existsSync(join(root, SQLITE_CACHE_RELATIVE_PATH))).toBe(true);

      // Re-syncing identical hashes skips re-indexing work.
      expect(cache.syncNotes(notes, hashes, links)).toEqual({ updated: 0, removed: 0 });

      // FTS5 search matches title, alias, tags, and body with safe query sanitization.
      const ftsHits = cache.searchFts('SQLite');
      expect(ftsHits.map((hit) => hit.id)).toEqual([alpha.id]);
      expect(cache.searchFts('Q4').map((hit) => hit.id)).toEqual([alpha.id]);
      expect(cache.searchFts('roadmap').map((hit) => hit.id)).toEqual([alpha.id]);
      expect(cache.searchFts('NOT OR NEAR "unclosed').length).toBeGreaterThanOrEqual(0);

      // Links are persisted cleanly.
      expect(cache.linksForNote(beta.id)).toEqual([
        { sourceId: alpha.id, targetRaw: '[[Beta Spec]]', resolvedId: beta.id },
      ]);

      // Updating hash re-indexes only the changed note; dropping a note removes it from FTS & links.
      const updatedAlpha = noteFixture({
        ...alpha,
        title: 'Alpha Roadmap Updated',
        body: 'Replaced body with Kanban workflow.',
      });
      hashes.set(updatedAlpha.id, 'hash-a2');
      const third = cache.syncNotes([updatedAlpha], hashes, buildLinkIndex([updatedAlpha]));
      expect(third).toEqual({ updated: 1, removed: 1 });
      expect(cache.searchFts('SQLite')).toEqual([]);
      expect(cache.searchFts('Kanban').map((hit) => hit.id)).toEqual([updatedAlpha.id]);
      expect(cache.listCachedNotes().map((row) => row.id)).toEqual([updatedAlpha.id]);
    } finally {
      cache.close();
    }
  });
});
