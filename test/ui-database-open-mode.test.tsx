import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseOpenModeControl } from '@/DatabaseOpenModeControl';
import { NotePeekSheet } from '@/NotePeekSheet';
import {
  DATABASE_OPEN_MODE_KEY,
  DATABASE_OPEN_MODE_OPTIONS,
  isDatabaseOpenMode,
  opensDatabaseRowFullPage,
  peekCloseAriaLabel,
  peekContainerAriaLabel,
  peekContainerForMode,
  readDatabaseOpenMode,
  useDatabaseOpenMode,
  writeDatabaseOpenMode,
} from '@/databaseOpenMode';

function installWindow(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const dispatched: string[] = [];
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
    },
    dispatchEvent: (event: Event) => { dispatched.push(event.type); return true; },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  vi.stubGlobal('window', fakeWindow);
  return { store, dispatched };
}

function ModeProbe(): string {
  const [mode] = useDatabaseOpenMode();
  return mode;
}

afterEach(() => vi.unstubAllGlobals());

describe('database row open mode preference', () => {
  it('defaults to the Notion-style side sheet with no stored preference', () => {
    installWindow();
    expect(readDatabaseOpenMode()).toBe('sheet');
  });

  it('honors every supported stored mode and ignores unknown values', () => {
    installWindow({ [DATABASE_OPEN_MODE_KEY]: 'dialog' });
    expect(readDatabaseOpenMode()).toBe('dialog');
    installWindow({ [DATABASE_OPEN_MODE_KEY]: 'full' });
    expect(readDatabaseOpenMode()).toBe('full');
    installWindow({ [DATABASE_OPEN_MODE_KEY]: 'cover' });
    expect(readDatabaseOpenMode()).toBe('sheet');
  });

  it('falls back cleanly when there is no browser window', () => {
    expect(typeof window).toBe('undefined');
    expect(readDatabaseOpenMode()).toBe('sheet');
    expect(() => writeDatabaseOpenMode('dialog')).not.toThrow();
  });

  it('persists the preference and broadcasts it to other mounted views', () => {
    const { store, dispatched } = installWindow();
    writeDatabaseOpenMode('dialog');
    expect(store.get(DATABASE_OPEN_MODE_KEY)).toBe('dialog');
    expect(dispatched).toContain('nodus:database-open-mode');
  });

  it('hydrates the hook from storage and narrows unknown values', () => {
    installWindow({ [DATABASE_OPEN_MODE_KEY]: 'dialog' });
    expect(renderToStaticMarkup(createElement(ModeProbe))).toBe('dialog');
    installWindow({ [DATABASE_OPEN_MODE_KEY]: 'unknown' });
    expect(renderToStaticMarkup(createElement(ModeProbe))).toBe('sheet');
  });

  it('exposes the three Notion row-open labels and their targets', () => {
    expect(DATABASE_OPEN_MODE_OPTIONS.map((option) => option.label)).toEqual([
      'Side peek (Sheet)',
      'Center peek (Dialog)',
      'Full screen (Page)',
    ]);
    expect(isDatabaseOpenMode('sheet')).toBe(true);
    expect(isDatabaseOpenMode('preview')).toBe(false);
    expect(opensDatabaseRowFullPage('full')).toBe(true);
    expect(opensDatabaseRowFullPage('sheet')).toBe(false);
    expect(peekContainerForMode('sheet')).toBe('sheet');
    expect(peekContainerForMode('dialog')).toBe('dialog');
    expect(peekContainerForMode('full')).toBe('sheet');
    expect(peekContainerAriaLabel('sheet')).toBe('Note side peek');
    expect(peekContainerAriaLabel('dialog')).toBe('Note dialog peek');
    expect(peekCloseAriaLabel('sheet')).toBe('Close side peek');
    expect(peekCloseAriaLabel('dialog')).toBe('Close center peek');
  });
});

describe('DatabaseOpenModeControl', () => {
  it('renders a compact combobox with an icon for the active mode', () => {
    const sheet = renderToStaticMarkup(createElement(DatabaseOpenModeControl, { value: 'sheet', onChange: () => {} }));
    expect(sheet).toMatch(/role="combobox"/);
    expect(sheet).toContain('aria-label="Open database rows in"');
    expect(sheet).toContain('lucide-panel-right');

    const dialog = renderToStaticMarkup(createElement(DatabaseOpenModeControl, { value: 'dialog', onChange: () => {} }));
    expect(dialog).toContain('lucide-app-window');

    const full = renderToStaticMarkup(createElement(DatabaseOpenModeControl, { value: 'full', onChange: () => {} }));
    expect(full).toContain('lucide-maximize-2');
  });

  it('accepts a scoped accessible label for embeds and project hubs', () => {
    const markup = renderToStaticMarkup(createElement(DatabaseOpenModeControl, {
      value: 'full',
      onChange: () => {},
      compact: true,
      ariaLabel: 'Open Atlas Web rows in',
    }));
    expect(markup).toContain('aria-label="Open Atlas Web rows in"');
  });
});

describe('NotePeekSheet containers', () => {
  const base = {
    database: null,
    row: null,
    notes: [],
    vaultIdentity: '/vault',
    onClose: () => {},
    onOpenFullPage: () => {},
    onRowChanged: () => {},
  };

  it('mounts nothing while no row is open in either peek container', () => {
    for (const mode of ['sheet', 'dialog'] as const) {
      const markup = renderToStaticMarkup(createElement(NotePeekSheet, { ...base, noteId: null, mode }));
      expect(markup).toBe('');
    }
  });

  it('keeps optional property formatting and controls replaceable', () => {
    for (const mode of ['sheet', 'dialog'] as const) {
      expect(() => renderToStaticMarkup(createElement(NotePeekSheet, {
        ...base,
        noteId: 'note-id',
        mode,
        formatPropertyValue: () => '',
        renderPropertyControl: () => null,
      }))).not.toThrow();
    }
  });
});
