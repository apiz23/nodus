import { useEffect, useState } from 'react';

export type DatabaseOpenMode = 'sheet' | 'dialog' | 'full';
export type PeekContainerMode = 'sheet' | 'dialog';

export const DATABASE_OPEN_MODE_KEY = 'nodus-database-open-mode';
const DATABASE_OPEN_MODE_EVENT = 'nodus:database-open-mode';

export const DATABASE_OPEN_MODE_OPTIONS: ReadonlyArray<{
  id: DatabaseOpenMode;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'sheet',
    label: 'Side peek (Sheet)',
    shortLabel: 'Sheet',
    description: 'Open database rows in a right-hand side sheet.',
  },
  {
    id: 'dialog',
    label: 'Center peek (Dialog)',
    shortLabel: 'Dialog',
    description: 'Open database rows in a centered modal dialog.',
  },
  {
    id: 'full',
    label: 'Full screen (Page)',
    shortLabel: 'Full screen',
    description: 'Open database rows in the full note editor.',
  },
];

export function isDatabaseOpenMode(value: unknown): value is DatabaseOpenMode {
  return value === 'sheet' || value === 'dialog' || value === 'full';
}

/** Full screen rows bypass peeks and navigate straight to the note editor. */
export function opensDatabaseRowFullPage(mode: DatabaseOpenMode): boolean {
  return mode === 'full';
}

/** Notion only has two peek containers; Full screen is not a peek. */
export function peekContainerForMode(mode: DatabaseOpenMode): PeekContainerMode {
  return mode === 'dialog' ? 'dialog' : 'sheet';
}

export function peekContainerAriaLabel(mode: PeekContainerMode): string {
  return mode === 'dialog' ? 'Note dialog peek' : 'Note side peek';
}

export function peekCloseAriaLabel(mode: PeekContainerMode): string {
  return mode === 'dialog' ? 'Close center peek' : 'Close side peek';
}

export function readDatabaseOpenMode(): DatabaseOpenMode {
  if (typeof window === 'undefined') return 'sheet';
  try {
    const raw = window.localStorage.getItem(DATABASE_OPEN_MODE_KEY);
    return isDatabaseOpenMode(raw) ? raw : 'sheet';
  } catch {
    return 'sheet';
  }
}

export function writeDatabaseOpenMode(mode: DatabaseOpenMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DATABASE_OPEN_MODE_KEY, mode);
    window.dispatchEvent(new CustomEvent<DatabaseOpenMode>(DATABASE_OPEN_MODE_EVENT, { detail: mode }));
  } catch {
    // Ignore storage quota or private browsing errors cleanly.
  }
}

export function useDatabaseOpenMode(): [DatabaseOpenMode, (mode: DatabaseOpenMode) => void] {
  const [mode, setModeState] = useState<DatabaseOpenMode>(() => readDatabaseOpenMode());

  useEffect(() => {
    const handleCustom = (event: Event) => {
      const next = (event as CustomEvent<DatabaseOpenMode>).detail;
      if (isDatabaseOpenMode(next)) setModeState(next);
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === DATABASE_OPEN_MODE_KEY) {
        setModeState(isDatabaseOpenMode(event.newValue) ? event.newValue : 'sheet');
      }
    };
    window.addEventListener(DATABASE_OPEN_MODE_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(DATABASE_OPEN_MODE_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const setMode = (next: DatabaseOpenMode) => {
    setModeState(next);
    writeDatabaseOpenMode(next);
  };

  return [mode, setMode];
}
