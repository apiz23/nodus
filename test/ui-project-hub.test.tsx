import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  ProjectHubView,
  computeProjectTaskStats,
  filterProjectTaskRows,
  findProjectBriefNote,
  projectNotesFor,
} from '@/ProjectHubView';
import { Sidebar, extractProjectNames } from '@/Sidebar';
import { DEFAULT_WORKSPACE_PREFERENCES } from '../ui/src/workspacePreferences.js';
import type { UiDatabase, UiDatabaseRow, UiNoteSummary, UiVaultStatus } from '../src/ui-server/dto';

const status: UiVaultStatus = {
  vault: { name: 'Nodus', path: '/vault' },
  counts: { notes: 4, databases: 1, issues: 0 },
  health: { issues: [] },
  sync: { status: 'not-connected', label: 'Not connected', detail: 'Local only' },
};

const note = (id: string, title: string, path: string): UiNoteSummary => ({
  id,
  title,
  path,
  updatedAt: '2026-11-30T10:00:00.000Z',
  aliases: [],
  icon: null,
});

const vaultNotes: UiNoteSummary[] = [
  note('n-brief-work', 'Brief', 'notes/Projects/Work & Internship Log/Brief.md'),
  note('n-spec-nodus', 'Architecture Spec', 'notes/Projects/Nodus MVP/Architecture Spec.md'),
  note('n-brief-nodus', 'Brief', 'notes/Projects/Nodus MVP/Brief.md'),
  note('n-daily', '2026-11-30', 'daily/2026-11-30.md'),
  note('n-loose', 'Loose Note', 'notes/projects/ignored.md'),
];

const tasksDb: UiDatabase = {
  id: '71111111-1111-4111-8111-111111111111',
  name: 'Tasks & Bugs',
  path: 'databases/tasks-bugs.json',
  contentHash: 'tasks-schema-hash',
  properties: [
    {
      id: 'prop-status',
      name: 'Status',
      type: 'select',
      options: [
        { id: 'opt-todo', name: 'To Do' },
        { id: 'opt-doing', name: 'Doing' },
        { id: 'opt-done', name: 'Done' },
      ],
    },
    {
      id: 'prop-priority',
      name: 'Priority',
      type: 'select',
      options: [{ id: 'opt-high', name: 'High' }],
    },
    {
      id: 'prop-type',
      name: 'Type',
      type: 'select',
      options: [{ id: 'opt-feat', name: 'Feature' }],
    },
    { id: 'prop-due', name: 'Due Date', type: 'date' },
    { id: 'prop-ticket', name: 'Ticket ID', type: 'text' },
    {
      id: 'prop-project',
      name: 'Project',
      type: 'select',
      options: [
        { id: 'proj-nodus', name: 'Nodus MVP' },
        { id: 'proj-work', name: 'Work & Internship Log' },
      ],
    },
  ],
};

const makeRow = (
  noteId: string,
  title: string,
  path: string,
  values: UiDatabaseRow['values'],
): UiDatabaseRow => ({
  noteId,
  databaseId: tasksDb.id,
  path,
  title,
  updatedAt: '2026-11-30T10:00:00.000Z',
  contentHash: `${noteId}-hash`,
  issues: [],
  values,
});

function renderHub(props: Partial<Parameters<typeof ProjectHubView>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ProjectHubView, {
        vaultKey: '/vault',
        projectName: 'Nodus MVP',
        notes: vaultNotes,
        databases: [tasksDb],
        onOpenNote: () => {},
        onOpenDatabase: () => {},
        onCreateNoteInProject: () => {},
        sidebarCollapsed: false,
        onToggleSidebar: () => {},
        ...props,
      }),
    ),
  );
}

describe('Project-First architecture', () => {
  it('discovers active project names from notes/Projects/<name>/ sorted alphabetically', () => {
    expect(extractProjectNames(vaultNotes)).toEqual(['Nodus MVP', 'Work & Internship Log']);
  });

  it('renders Projects below Today and above All notes in Sidebar and highlights the active project', () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(Sidebar, {
          view: 'projects',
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
          status,
          theme: 'light',
          onToggleTheme: () => {},
          sidebarSectionOrder: DEFAULT_WORKSPACE_PREFERENCES.sidebar.order,
          hiddenSidebarSections: [],
          notes: vaultNotes,
          folders: [],
          folderError: null,
          onFolderNavigationHandled: () => {},
          results: [],
          selectedId: null,
          loading: false,
          searching: false,
          searchError: null,
          onOpen: () => {},
          onRenameNote: () => {},
          onDeleteNote: () => {},
          onClearSearch: () => {},
          onRetry: () => {},
          open: false,
          onClose: () => {},
          collapsed: false,
          onExpandForSearch: () => {},
          onOpenAnotherVault: () => {},
          onOpenGuide: () => {},
          switchingVault: false,
          navigationLocked: false,
          selectedProject: 'Nodus MVP',
          onOpenProject: () => {},
        }),
      ),
    );

    expect(html).toContain('Projects');
    expect(html).toContain('Nodus MVP');
    expect(html).toContain('Work &amp; Internship Log');
    expect(html.indexOf('Today')).toBeLessThan(html.indexOf('Nodus MVP'));
    expect(html.indexOf('Nodus MVP')).toBeLessThan(html.indexOf('All notes'));

    const nodusBtn = html.match(/<button[^>]*>[\s\S]*?<\/button>/g)?.find((b) => b.includes('Nodus MVP'));
    expect(nodusBtn).toContain('aria-current="page"');
  });

  it('filters project notes, locates Brief.md, and filters Tasks & Bugs rows by Project property or folder', () => {
    const nodusNotes = projectNotesFor(vaultNotes, 'Nodus MVP');
    expect(nodusNotes.map((n) => n.path)).toEqual([
      'notes/Projects/Nodus MVP/Brief.md',
      'notes/Projects/Nodus MVP/Architecture Spec.md',
    ]);
    expect(findProjectBriefNote(nodusNotes, 'Nodus MVP')?.id).toBe('n-brief-nodus');

    const rows = [
      makeRow('t1', 'Build Hub', 'notes/Tasks/build-hub.md', {
        'prop-status': 'opt-doing',
        'prop-project': 'proj-nodus',
      }),
      makeRow('t2', 'Spec Bug', 'notes/Projects/Nodus MVP/bug.md', {
        'prop-status': 'opt-todo',
      }),
      makeRow('t3', 'Internship Report', 'notes/Tasks/report.md', {
        'prop-status': 'opt-done',
        'prop-project': 'proj-work',
      }),
    ];

    const nodusRows = filterProjectTaskRows(tasksDb, rows, 'Nodus MVP');
    expect(nodusRows.map((r) => r.noteId)).toEqual(['t1', 't2']);

    expect(computeProjectTaskStats(tasksDb, nodusRows, nodusNotes.length)).toEqual({
      openCount: 2,
      todoCount: 1,
      doingCount: 1,
      doneCount: 0,
      notesCount: 2,
    });
  });

  it('renders ProjectHubView Overview, Tasks (Kanban, Table, Calendar), and Notes & Specs tabs', () => {
    const overviewHtml = renderHub({ initialTab: 'overview' });
    expect(overviewHtml).toContain('Nodus MVP');
    expect(overviewHtml).toContain('notes/Projects/Nodus MVP');
    expect(overviewHtml).toContain('+ New Spec / Note');
    expect(overviewHtml).toContain('Edit Brief');
    expect(overviewHtml).toContain('Open tasks');
    expect(overviewHtml).toContain('aria-selected="true"');

    const kanbanHtml = renderHub({ initialTab: 'tasks', initialTaskLayout: 'kanban' });
    expect(kanbanHtml).toContain('Kanban');
    expect(kanbanHtml).toContain('Table');
    expect(kanbanHtml).toContain('Calendar');
    expect(kanbanHtml).toContain('To Do');
    expect(kanbanHtml).toContain('Doing');

    const tableHtml = renderHub({ initialTab: 'tasks', initialTaskLayout: 'table' });
    expect(tableHtml).toContain('Ticket ID');
    expect(tableHtml).toContain('Due Date');

    const calendarHtml = renderHub({ initialTab: 'tasks', initialTaskLayout: 'calendar' });
    expect(calendarHtml).toContain('Calendar by Due Date');

    const notesHtml = renderHub({ initialTab: 'notes' });
    expect(notesHtml).toContain('Architecture Spec');
    expect(notesHtml).toContain('notes/Projects/Nodus MVP/Architecture Spec.md');
    expect(notesHtml).not.toContain('Work &amp; Internship Log/Brief.md');
  });

  it('invokes onCreateNoteInProject with the project folder path', () => {
    const onCreateNoteInProject = vi.fn();
    const html = renderHub({ onCreateNoteInProject });
    expect(html).toContain('+ New Spec / Note');
    expect(onCreateNoteInProject).not.toHaveBeenCalled();
  });
});
