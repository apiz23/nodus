import { describe, expect, it } from 'vitest';
import { foldersWithOpenableDocuments } from '../ui/src/folderPaths.js';

describe('sidebar folder visibility', () => {
  it('keeps only folders that contain a note or HTML document, directly or nested', () => {
    const folders = ['notes', 'notes/daily', 'notes/daily/archive', 'empty', 'notes/empty', 'presentation', 'presentation/dist'];
    const visible = foldersWithOpenableDocuments(folders, [
      { path: 'notes/daily/2026-12-10.md' },
      { path: 'presentation/dist/index.html' },
    ]);
    expect(visible).toEqual(['notes', 'notes/daily', 'presentation', 'presentation/dist']);
  });

  it('keeps ancestor folders of documents at any depth', () => {
    const folders = ['a', 'a/b', 'a/b/c', 'a/empty'];
    expect(foldersWithOpenableDocuments(folders, [{ path: 'a/b/c/note.md' }])).toEqual(['a', 'a/b', 'a/b/c']);
  });

  it('returns nothing when only empty folders exist', () => {
    expect(foldersWithOpenableDocuments(['empty', 'also/empty'], [])).toEqual([]);
  });
});
