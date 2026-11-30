import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { buildPaletteCommands } from '@/CommandPalette';
import { TodayView, findTasksDatabase, selectActiveFocusRows } from '@/TodayView';
import { localToday } from '@/task-view';
import type { UiDatabase, UiDatabaseRow } from '../src/ui-server/dto';

const tasksDb: UiDatabase = {
  id: '71111111-1111-4111-8111-111111111111',
  name: 'Tasks & Bugs',
  path: 'databases/tasks-bugs.json',
  contentHash: 'schema-hash',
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
      id: 'prop-due',
      name: 'Due Date',
      type: 'date',
    },
    {
      id: 'prop-priority',
      name: 'Priority',
      type: 'select',
      options: [
        { id: 'opt-high', name: 'High' },
        { id: 'opt-low', name: 'Low' },
      ],
    },
    {
      id: 'prop-project',
      name: 'Project',
      type: 'select',
      options: [
        { id: 'proj-nodus', name: 'Nodus MVP' },
      ],
    },
  ],
};

function makeRow(noteId: string, title: string, values: UiDatabaseRow['values']): UiDatabaseRow {
  return {
    noteId,
    databaseId: tasksDb.id,
    path: `tasks/${noteId}.md`,
    title,
    updatedAt: '2026-11-30T00:00:00Z',
    contentHash: `${noteId}-hash`,
    issues: [],
    values,
  };
}

describe('TodayView helpers and surface', () => {
  it('finds Tasks & Bugs by canonical id or name', () => {
    expect(findTasksDatabase([tasksDb])?.id).toBe(tasksDb.id);
    expect(findTasksDatabase([{ ...tasksDb, id: 'custom-id', name: 'Tasks & Bugs' }])?.id).toBe('custom-id');
    expect(findTasksDatabase([{ ...tasksDb, id: 'other-id', name: 'Notes DB' }])).toBeNull();
  });

  it('filters Active Focus rows to Doing status or Due Date equal to today', () => {
    const today = localToday();
    const rows = [
      makeRow('n1', 'Doing task', { 'prop-status': 'opt-doing', 'prop-due': '2099-01-01', 'prop-priority': 'opt-high', 'prop-project': 'proj-nodus' }),
      makeRow('n2', 'Due today task', { 'prop-status': 'opt-todo', 'prop-due': today }),
      makeRow('n3', 'Future todo task', { 'prop-status': 'opt-todo', 'prop-due': '2099-01-01' }),
      makeRow('n4', 'Completed old task', { 'prop-status': 'opt-done', 'prop-due': '2020-01-01' }),
    ];

    const selected = selectActiveFocusRows(tasksDb, rows, today);
    expect(selected.map((item) => item.row.noteId)).toEqual(['n1', 'n2']);
    expect(selected[0]).toMatchObject({ statusLabel: 'Doing', priorityLabel: 'High', projectLabel: 'Nodus MVP' });
    expect(selected[1]).toMatchObject({ statusLabel: 'To Do', dueDate: today, projectLabel: null });
  });

  it('renders TodayView header, quick actions, and starter CTA when Tasks & Bugs is absent', () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(TodayView, {
          vaultKey: '/vault',
          notes: [],
          databases: [],
          onOpenNote: () => {},
          onOpenDatabase: () => {},
          onVaultUpdated: () => {},
          onCreateNote: () => {},
          sidebarCollapsed: true,
          onToggleSidebar: () => {},
        }),
      ),
    );

    expect(html).toContain('Today');
    expect(html).toContain('New Task');
    expect(html).toContain('New Note');
    expect(html).toContain('Active Focus');
    expect(html).toContain('Load Starter Templates');
    expect(html).toMatch(/aria-label="Expand sidebar"/);
  });

  it('registers Today navigation in the command palette', () => {
    const calls: string[] = [];
    const commands = buildPaletteCommands({
      recentNotes: [],
      onCreateNote: () => {},
      canSaveNote: false,
      onOpenNote: () => {},
      onView: (view) => { calls.push(view); },
      onOpenRecent: () => {},
      onOpenShortcuts: () => {},
      databases: [],
      folders: [],
      theme: 'light',
      onToggleTheme: () => {},
      focusMode: false,
      onToggleFocusMode: () => {},
      sidebarCollapsed: false,
      canToggleSidebar: true,
      onToggleSidebar: () => {},
      onOpenGettingStarted: () => {},
      onOpenSearchFilters: () => {},
      onOpenSearchLibrary: () => {},
      onOpenSettingsSection: () => {},
      onSwitchVault: () => {},
      canManageNote: false,
      onRenameNote: () => {},
      onDeleteNote: () => {},
      onReloadNote: () => {},
      canOpenAutomations: false,
      onOpenAutomations: () => {},
    });

    const todayCmd = commands.find((cmd) => cmd.id === 'view-today');
    expect(todayCmd).toBeDefined();
    expect(todayCmd?.title).toBe('Today');
    void todayCmd?.run();
    expect(calls).toEqual(['today']);
  });
});
