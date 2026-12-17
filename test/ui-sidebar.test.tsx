import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { UiNoteSummary, UiVaultStatus } from '../src/ui-server/dto';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Sidebar } from '@/Sidebar';
import { SidebarToggle } from '@/SidebarToggle';
import { SearchResultContext } from '@/SearchResultContext';
import type { View } from '@/types';
import { DEFAULT_WORKSPACE_PREFERENCES } from '../ui/src/workspacePreferences.js';

const status: UiVaultStatus = {
  vault: { name: 'Nodus', path: '/Users/alex/Documents/Journal' },
  counts: { notes: 2, databases: 0, issues: 0 },
  health: { issues: [] },
  sync: { status: 'not-connected', label: 'Not connected', detail: 'Local only' },
};

function note(id: string, title: string, path: string): UiNoteSummary {
  return { id, title, path, updatedAt: '2026-01-01T00:00:00.000Z', aliases: [], icon: null };
}

const rootNotes = [note('id-alpha', 'Alpha note', 'notes/alpha.md'), note('id-beta', 'Beta note', 'notes/beta.md')];
const nestedNotes = [note('id-alpha', 'Alpha note', 'notes/projects/alpha.md')];

it('renders untrusted search context as escaped text while highlighting the matched characters', () => {
  const text = '<img src=x onerror=alert(1)> & "needle"';
  const start = text.indexOf('needle');
  const html = renderToStaticMarkup(createElement(SearchResultContext, { result: {
    ...rootNotes[0]!, snippet: text,
    match: { field: 'content', text, start, end: start + 'needle'.length },
  } }));
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('&amp;');
  expect(html).toMatch(/<mark[^>]*>needle<\/mark>/);
  expect(html).not.toContain('<img');
  const fallback = renderToStaticMarkup(createElement(SearchResultContext, {
    result: { ...rootNotes[0]!, snippet: '<script>alert(1)</script>' },
  }));
  expect(fallback).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
});

function renderSidebar(
  view: View,
  {
    notes = rootNotes,
    folders = [],
    selectedId = 'id-alpha',
    collapsed = false,
    open = false,
    folderError = null,
    folderNavigation,
    searchError = null,
    sectionOrder = DEFAULT_WORKSPACE_PREFERENCES.sidebar.order,
    hiddenSections = [],
    statusOverride = status,
    syncChanges,
    dirtyNoteId = null,
  }: { notes?: UiNoteSummary[]; folders?: string[]; selectedId?: string | null; collapsed?: boolean; open?: boolean; folderError?: string | null; folderNavigation?: { path: string | null; sequence: number }; searchError?: string | null; sectionOrder?: readonly (typeof DEFAULT_WORKSPACE_PREFERENCES.sidebar.order)[number][]; hiddenSections?: readonly (typeof DEFAULT_WORKSPACE_PREFERENCES.sidebar.order)[number][]; statusOverride?: UiVaultStatus; syncChanges?: readonly { path: string; kind: 'modified' | 'added' | 'deleted' }[]; dirtyNoteId?: string | null } = {},
): string {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(Sidebar, {
        view,
        onView: () => {},
        query: '',
        onQueryChange: () => {},
        searchRef: { current: null },
        onCreate: () => {},
        onCreateInFolder: () => {},
        onCreateFolder: async () => {},
        onMoveFolder: async () => true,
        onInspectFolder: async (path) => ({ path, folders: 0, notes: 0, files: 0, token: 'a'.repeat(64), noteIds: [] }),
        onDeleteFolder: async () => [],
        onFolderMutation: () => {},
        creating: false,
        status: statusOverride,
        theme: 'light',
        onToggleTheme: () => {},
        sidebarSectionOrder: sectionOrder,
        hiddenSidebarSections: hiddenSections,
        notes,
        folders,
        folderError,
        folderNavigation,
        onFolderNavigationHandled: () => {},
        results: [],
        selectedId,
        loading: false,
        searching: false,
        searchError,
        onOpen: () => {},
        onRenameNote: () => {},
        onDeleteNote: () => {},
        onClearSearch: () => {},
        onRetry: () => {},
        open,
        onClose: () => {},
        collapsed,
        onExpandForSearch: () => {},
        onOpenAnotherVault: () => {},
        onOpenGuide: () => {},
        switchingVault: false,
        navigationLocked: false,
        syncChanges,
        dirtyNoteId,
      }),
    ),
  );
}

describe('Sidebar note tree visibility across main sections', () => {
  it('keeps the note tree mounted on Settings (regression: tree disappeared)', () => {
    const markup = renderSidebar('settings');
    expect(markup).toContain('Alpha note');
    expect(markup).toContain('Beta note');
    expect(markup).toContain('Pages');
  });

  it('keeps the note tree mounted on Databases', () => {
    const markup = renderSidebar('databases');
    expect(markup).toContain('Alpha note');
    expect(markup).toContain('Beta note');
  });

  it('keeps the note tree mounted on All notes', () => {
    expect(renderSidebar('notes')).toContain('Alpha note');
  });

  it('exposes the Tasks navigation destination', () => {
    expect(renderSidebar('tasks')).toContain('Tasks');
  });

  it('marks the active section while the selected note stays selected', () => {
    const markup = renderSidebar('settings');
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(markup).toContain('aria-selected="true"');
    const settingsNav = markup.match(/<button[^>]*>[\s\S]*?<\/button>/g)?.find((b) => b.includes('Settings'));
    expect(settingsNav).toContain('aria-current="page"');
  });

  it('renders one focused primary navigation with plain-language hints and no unclear modules', () => {
    const markup = renderSidebar('settings');
    const expected = ['Today', 'Journal', 'Notes', 'Tasks', 'Databases', 'QA'];
    let previous = -1;
    for (const label of expected) {
      const index = markup.indexOf(`title="${label} — `);
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    expect(markup).not.toContain('Local graph');
    expect(markup).not.toContain('Knowledge health');
    expect(markup).not.toContain('Smart organization');
    expect(markup).not.toContain('From template');
    expect(markup).not.toContain('Discovery');
    expect(markup).toContain('Settings');
  });

  it('does not mark a section as current on Notes for the selected note', () => {
    const markup = renderSidebar('notes');
    const notesNav = markup.match(/<button[^>]*>[\s\S]*?<\/button>/g)?.find((b) => b.includes('>Notes'));
    expect(notesNav).toContain('aria-current="page"');
  });

  it('renders nested folder rows regardless of section', () => {
    const markup = renderSidebar('settings', { notes: nestedNotes });
    expect(markup).toContain('projects, 1 page');
    expect(markup).toContain('aria-current="location"');
  });

  it('hides filesystem folders without openable pages and keeps tree and folder actions discoverable', () => {
    const markup = renderSidebar('notes', { notes: [], folders: ['Empty', 'notes/Research/Methods'] , selectedId: null });
    expect(markup).not.toContain('Empty, 0 pages');
    expect(markup).not.toContain('Research, 0 pages');
    expect(markup).toContain('No pages yet');
    expect(markup).toContain('aria-label="Page tree options"');
    expect(markup).toContain('aria-label="New folder"');
    expect(markup).toContain('New note');
  });

  it('renders contextual action menus for both folders and notes', () => {
    const markup = renderSidebar('notes', { notes: [...rootNotes, ...nestedNotes], folders: ['projects'] });
    expect(markup).toContain('aria-label="Actions for Alpha note"');
    expect(markup).toContain('aria-label="Actions for projects"');
  });

  it('renders the empty state on Settings when the vault has no pages', () => {
    const markup = renderSidebar('settings', { notes: [], selectedId: null });
    expect(markup).toContain('No pages yet');
  });

  it('shows Markdown filenames while preserving note titles for accessible navigation', () => {
    const markup = renderSidebar('notes', { notes: [note('root', 'A different title', 'actual-file.md')] });
    expect(markup).toContain('>actual-file.md</span>');
    expect(markup).toContain('aria-label="A different title (actual-file.md)"');
  });

  it('virtualizes large trees while retaining full sibling and selection semantics', () => {
    const largeNotes = Array.from({ length: 5050 }, (_, index) => note(
      `large-${index + 1}`,
      `Page ${String(index + 1).padStart(5, '0')}`,
      `notes/page-${String(index + 1).padStart(5, '0')}.md`,
    ));
    const markup = renderSidebar('notes', { notes: largeNotes, selectedId: largeNotes.at(-1)!.id });
    const renderedItems = markup.match(/role="treeitem"/g) ?? [];

    expect(renderedItems.length).toBeLessThan(64);
    expect(markup).toContain('role="tree" aria-label="Pages"');
    expect(markup).toContain('aria-level="1"');
    expect(markup).toContain('aria-posinset="5050" aria-setsize="5050"');
    expect(markup).toContain('aria-selected="true"');
  });

  it('shows the empty state when only the hidden default notes namespace remains', () => {
    const markup = renderSidebar('notes', { notes: [], folders: ['notes'], selectedId: null });
    expect(markup).toContain('No pages yet');
    expect(markup).not.toContain('role="tree"');
  });

  it('reports API failures without claiming the vault is empty or hiding known notes', () => {
    for (const errors of [{ searchError: 'Cannot read notes' }, { folderError: 'Cannot read folders' }]) {
      const empty = renderSidebar('notes', { notes: [], selectedId: null, ...errors });
      expect(empty).toContain('role="alert"');
      expect(empty).toContain('Retry');
      expect(empty).not.toContain('No pages yet');
      expect(renderSidebar('notes', errors)).toContain('>alpha.md</span>');
    }
  });

  it('renders the logo beside the unified vault and storage-mode menu trigger', () => {
    const markup = renderSidebar('notes');
    expect(markup).toContain('Vault menu: Nodus');
    expect(markup).toContain('Local workspace');
    expect(markup).toContain('title="/Users/alex/Documents/Journal"');
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).toContain('<svg');
  });

  it('renders a compact desktop rail without removing mobile drawer content', () => {
    const compact = renderSidebar('notes', { collapsed: true });
    expect(compact).not.toContain('aria-label="Expand sidebar"');
    expect(compact).toContain('aria-label="Search notes"');
    expect(compact).not.toContain('Alpha note');

    const mobile = renderSidebar('settings', { collapsed: true, open: true });
    expect(mobile).toContain('role="dialog"');
    expect(mobile).toContain('aria-modal="true"');
    expect(mobile).toContain('aria-label="Close navigation"');
    expect(mobile).toContain('Alpha note');
    expect(mobile).toContain('Search pages');
  });

  it('keeps the sidebar inside the app viewport with its tree as the scroll area', () => {
    const markup = renderSidebar('notes');
    expect(markup).toContain('min-h-0');
    expect(markup).toContain('overflow-hidden');
  });

  it('renders the collapse control as a separate main-header action', () => {
    const markup = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(SidebarToggle, { collapsed: false, onToggle: () => {} })),
    );
    expect(markup).toContain('aria-label="Collapse sidebar"');
  });

  it('keeps Settings as the accessible name and describes storage health', () => {
    const markup = renderSidebar('settings');
    expect(markup).toContain('aria-label="Settings"');
    const describedBy = markup.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(describedBy).toBeTruthy();
    expect(markup).toContain(`id="${describedBy}"`);
    expect(markup).toContain('Storage health: 0 issues.');
    expect(markup).not.toContain('aria-label="Settings.');
    expect(markup).not.toContain('>New page</button>');
    expect(markup).not.toContain('Not connected');
    expect(markup).toContain('ml-auto');
    expect(markup).toContain('bg-success');

    const compactMarkup = renderSidebar('settings', { collapsed: true });
    expect(compactMarkup).toContain('aria-label="Settings"');
    expect(compactMarkup).toMatch(/aria-describedby="[^"]+"/);
    expect(compactMarkup).toContain('rounded-full bg-success');
  });
});

describe('breadcrumb folder navigation in the sidebar', () => {
  const folders = ['notes/Projects', 'notes/Projects/Sub', 'notes/Other'];
  const notes = [
    note('id-alpha', 'Alpha note', 'notes/Projects/Sub/alpha.md'),
    note('id-beta', 'Beta note', 'notes/beta.md'),
  ];

  it('selects and expands the destination folder without filtering the tree', () => {
    const markup = renderSidebar('notes', {
      notes,
      folders,
      selectedId: 'id-alpha',
      folderNavigation: { path: 'Projects/Sub', sequence: 1 },
    });

    const projects = markup.match(/<button[^>]*aria-label="Projects, 1 page"[^>]*>/)?.[0];
    const sub = markup.match(/<button[^>]*aria-label="Sub, 1 page"[^>]*>/)?.[0];
    expect(projects).toContain('aria-expanded="true"');
    expect(projects).not.toContain('aria-current="location"');
    expect(sub).toContain('aria-expanded="true"');
    expect(sub).toContain('aria-current="location"');

    expect(markup).toContain('aria-label="Alpha note (alpha.md)"');
    expect(markup).toContain('aria-label="Beta note (beta.md)"');
    expect(markup).not.toContain('aria-label="notes,');
  });

  it('clears folder selection when All Notes navigation is requested', () => {
    const markup = renderSidebar('notes', {
      notes,
      folders,
      selectedId: 'id-alpha',
      folderNavigation: { path: null, sequence: 1 },
    });

    expect(markup).not.toContain('aria-current="location"');
    expect(markup).toContain('aria-label="Beta note (beta.md)"');
  });
});

describe('Supabase sync change indicators', () => {
  const onlineStatus = (pendingChanges?: UiVaultStatus['sync']['pendingChanges']): UiVaultStatus => ({
    ...status,
    sync: {
      status: 'connected',
      label: 'BYOB Supabase configured',
      detail: 'Configured for https://demo.supabase.co (workspace "team").',
      lastSyncAt: '2026-12-01T08:00:00Z',
      trackedCount: 2,
      ...(pendingChanges === undefined ? {} : { pendingChanges }),
    },
  });

  it('shows a clickable pending-change counter with a Git-style summary', () => {
    const markup = renderSidebar('notes', {
      statusOverride: onlineStatus({
        modified: 1,
        added: 1,
        deleted: 0,
        total: 2,
        changes: [
          { path: 'notes/alpha.md', kind: 'modified' },
          { path: 'notes/beta.md', kind: 'added' },
        ],
      }),
    });
    expect(markup).toContain('aria-label="2 local sync changes"');
    expect(markup).toContain('title="Local changes not yet synced to Supabase"');
  });

  it('shows a Synced badge once every tracked file matches the snapshot', () => {
    const markup = renderSidebar('notes', {
      statusOverride: onlineStatus({ modified: 0, added: 0, deleted: 0, total: 0, changes: [] }),
    });
    expect(markup).toContain('>Synced<');
    expect(markup).not.toContain('local sync change');
  });

  it('marks note rows with M and U codes from the status payload', () => {
    const markup = renderSidebar('notes', {
      statusOverride: onlineStatus({
        modified: 1,
        added: 1,
        deleted: 0,
        total: 2,
        changes: [
          { path: 'notes/alpha.md', kind: 'modified' },
          { path: 'notes/beta.md', kind: 'added' },
        ],
      }),
    });
    expect(markup).toContain('aria-label="Alpha note (alpha.md), Modified locally — not yet synced to Supabase"');
    expect(markup).toContain('aria-label="Beta note (beta.md), New local file — not yet synced to Supabase"');
    expect(markup).toMatch(/text-\[10px\][^>]*>M</);
    expect(markup).toMatch(/text-\[10px\][^>]*>U</);
  });

  it('uses explicitly supplied sync changes and marks unsaved drafts', () => {
    const markup = renderSidebar('notes', {
      syncChanges: [{ path: 'notes/alpha.md', kind: 'added' }],
      dirtyNoteId: 'id-beta',
    });
    expect(markup).toContain('aria-label="Alpha note (alpha.md), New local file — not yet synced to Supabase"');
    expect(markup).toContain('aria-label="Beta note (beta.md), unsaved draft"');
    expect(markup).toContain('Unsaved draft — press Ctrl/Cmd+S to save');
  });

  it('flags ancestor folders that contain unsynced changes', () => {
    const markup = renderSidebar('notes', {
      notes: [note('id-alpha', 'Alpha note', 'notes/projects/alpha.md')],
      folders: ['notes/projects'],
      syncChanges: [{ path: 'notes/projects/alpha.md', kind: 'added' }],
    });
    expect(markup).toContain('aria-label="projects, 1 page, contains unsynced changes"');
    expect(markup).toContain('New local file — not yet synced to Supabase');
  });
});
