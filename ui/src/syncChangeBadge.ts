import type { ByobLocalChange, ByobLocalChangeKind } from '../../src/storage/index.js';
import { toDisplayPath } from './folderPaths';

export function changeKindCode(kind: ByobLocalChangeKind): 'M' | 'U' | 'D' {
  if (kind === 'modified') return 'M';
  if (kind === 'added') return 'U';
  return 'D';
}

export function changeKindLabel(kind: ByobLocalChangeKind): string {
  if (kind === 'modified') return 'Modified locally — not yet synced to Supabase';
  if (kind === 'added') return 'New local file — not yet synced to Supabase';
  return 'Deleted locally — not yet synced to Supabase';
}

export function changeKindColorClass(kind: ByobLocalChangeKind): string {
  if (kind === 'modified') return 'text-amber-600 dark:text-amber-400';
  if (kind === 'added') return 'text-emerald-600 dark:text-emerald-400';
  return 'text-destructive';
}

/**
 * Aggregates file change indicators up to every ancestor display folder path so
 * collapsed folders still reveal pending sync changes like a Git file explorer.
 */
export function buildFolderChangeMap(changes: readonly ByobLocalChange[]): Map<string, 'modified' | 'added'> {
  const result = new Map<string, 'modified' | 'added'>();
  for (const change of changes) {
    if (change.kind === 'deleted') continue;
    const displayPath = toDisplayPath(change.path);
    const parts = displayPath.split('/').filter(Boolean);
    parts.pop();
    let folderPath = '';
    for (const part of parts) {
      folderPath = folderPath === '' ? part : `${folderPath}/${part}`;
      const existing = result.get(folderPath);
      if (existing !== 'modified') {
        result.set(folderPath, change.kind);
      }
    }
  }
  return result;
}
