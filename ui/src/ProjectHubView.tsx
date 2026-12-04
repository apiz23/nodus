import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Columns3,
  Database,
  FilePlus2,
  FileText,
  FolderKanban,
  LayoutDashboard,
  ListTodo,
  Pencil,
  RefreshCw,
  Table2,
} from 'lucide-react';
import type { Property } from '../../src/database/schema';
import type { UiDatabase, UiDatabaseRow, UiNote, UiNoteSummary } from '../../src/ui-server/dto';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { api, ApiError } from './api';
import { NotionTableView } from './database/NotionTableView';
import { CalendarView, KanbanView } from './DatabaseLayouts';
import { DatabaseOpenModeControl } from './DatabaseOpenModeControl';
import {
  opensDatabaseRowFullPage,
  peekContainerForMode,
  useDatabaseOpenMode,
  type PeekContainerMode,
} from './databaseOpenMode';
import { ErrorBoundary } from './ErrorBoundary';
import { formatDateTime } from './format';
import { formatPropertyValue } from './property-value-format';
import { SidebarToggle } from './SidebarToggle';
import { findWorkspaceWorkDatabase } from './TodayView';

const MarkdownPreview = lazy(() =>
  import('./editor/MarkdownPreview').then((module) => ({ default: module.MarkdownPreview })),
);

const NotePeekSheet = lazy(() =>
  import('./NotePeekSheet').then((module) => ({ default: module.NotePeekSheet })),
);

export type ProjectHubTab = 'overview' | 'tasks' | 'notes';
export type ProjectTaskLayout = 'kanban' | 'table' | 'calendar';

export interface ProjectHubViewProps {
  vaultKey?: string;
  projectName: string;
  notes: UiNoteSummary[];
  databases: UiDatabase[];
  onOpenNote: (id: string) => void;
  onOpenDatabase: (id?: string) => void;
  onCreateNoteInProject: (folderPath: string) => void;
  onVaultUpdated?: () => Promise<void> | void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  initialTab?: ProjectHubTab;
  initialTaskLayout?: ProjectTaskLayout;
}

export interface ProjectTaskStats {
  openCount: number;
  todoCount: number;
  doingCount: number;
  doneCount: number;
  notesCount: number;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong while loading project data.';
}

function resolvePropertyLabel(property: Property | undefined, raw: unknown): string | null {
  if (property === undefined || raw === undefined || raw === null || raw === '') return null;
  if (property.type === 'select') {
    const matched = property.options?.find((option) => option.id === raw || option.name === raw);
    if (matched !== undefined) return matched.name;
  }
  return typeof raw === 'string' || typeof raw === 'number' ? String(raw) : null;
}

function findPropertyByNames(properties: readonly Property[], names: readonly string[]): Property | undefined {
  for (const candidate of names) {
    const found = properties.find((prop) => prop.name.trim().toLowerCase() === candidate);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function projectNotesFor(notes: readonly UiNoteSummary[], projectName: string): UiNoteSummary[] {
  const prefix = `notes/Projects/${projectName}/`;
  return notes
    .filter((note) => note.path.startsWith(prefix))
    .sort((left, right) => {
      const leftBrief = /\/Brief\.md$/i.test(left.path);
      const rightBrief = /\/Brief\.md$/i.test(right.path);
      if (leftBrief !== rightBrief) return leftBrief ? -1 : 1;
      return left.path.localeCompare(right.path);
    });
}

export function findProjectBriefNote(projectNotes: readonly UiNoteSummary[], projectName: string): UiNoteSummary | null {
  const expectedPath = `notes/Projects/${projectName}/Brief.md`.toLowerCase();
  return projectNotes.find((note) => note.path.toLowerCase() === expectedPath)
    ?? projectNotes.find((note) => /\/Brief\.md$/i.test(note.path) || /^Brief\.md$/i.test(note.path))
    ?? null;
}

export function filterProjectTaskRows(
  database: UiDatabase,
  rows: readonly UiDatabaseRow[],
  projectName: string,
): UiDatabaseRow[] {
  const normalizedProject = projectName.trim().toLowerCase();
  const folderPrefix = `notes/Projects/${projectName}/`;
  const projectProp = findPropertyByNames(database.properties, ['project', 'project tag']);

  return rows.filter((row) => {
    if (row.path.startsWith(folderPrefix)) return true;
    if (projectProp === undefined) return false;
    const label = resolvePropertyLabel(projectProp, row.values[projectProp.id]);
    return label !== null && label.trim().toLowerCase() === normalizedProject;
  });
}

export function computeProjectTaskStats(
  database: UiDatabase | null,
  rows: readonly UiDatabaseRow[],
  projectNotesCount: number,
): ProjectTaskStats {
  const statusProp = database === null ? undefined : findPropertyByNames(database.properties, ['status']);
  let todoCount = 0;
  let doingCount = 0;
  let doneCount = 0;

  for (const row of rows) {
    const status = resolvePropertyLabel(statusProp, statusProp ? row.values[statusProp.id] : undefined)
      ?.trim()
      .toLowerCase();
    if (status === 'to do' || status === 'todo' || status === 'not started') todoCount += 1;
    else if (status === 'doing' || status === 'in progress' || status === 'to verify/test') doingCount += 1;
    else if (status === 'done') doneCount += 1;
  }

  return {
    openCount: todoCount + doingCount,
    todoCount,
    doingCount,
    doneCount,
    notesCount: projectNotesCount,
  };
}

export function ProjectHubView({
  vaultKey,
  projectName,
  notes,
  databases,
  onOpenNote,
  onOpenDatabase,
  onCreateNoteInProject,
  onVaultUpdated,
  sidebarCollapsed,
  onToggleSidebar,
  initialTab = 'overview',
  initialTaskLayout = 'kanban',
}: ProjectHubViewProps) {
  const folderPath = `notes/Projects/${projectName}`;
  const [activeTab, setActiveTab] = useState<ProjectHubTab>(initialTab);
  const [taskLayout, setTaskLayout] = useState<ProjectTaskLayout>(initialTaskLayout);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [projectName, initialTab]);

  const projectNotes = useMemo(() => projectNotesFor(notes, projectName), [notes, projectName]);
  const briefSummary = useMemo(() => findProjectBriefNote(projectNotes, projectName), [projectNotes, projectName]);

  const [briefNote, setBriefNote] = useState<UiNote | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const briefRequestRef = useRef(0);

  useEffect(() => {
    if (briefSummary === null || typeof api.note !== 'function') {
      setBriefNote(null);
      setBriefLoading(false);
      setBriefError(null);
      return;
    }

    const request = ++briefRequestRef.current;
    let cancelled = false;
    setBriefLoading(true);
    setBriefError(null);

    void api.note(briefSummary.id)
      .then((result) => {
        if (cancelled || request !== briefRequestRef.current) return;
        setBriefNote(result.note);
      })
      .catch((error: unknown) => {
        if (cancelled || request !== briefRequestRef.current) return;
        setBriefNote(null);
        setBriefError(messageOf(error));
      })
      .finally(() => {
        if (!cancelled && request === briefRequestRef.current) setBriefLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [briefSummary?.id, briefSummary?.updatedAt]);

  const defaultDb = useMemo(() => findWorkspaceWorkDatabase(databases), [databases]);
  const [selectedDbId, setSelectedDbId] = useState<string | null>(null);
  const tasksDb = useMemo(
    () => (selectedDbId ? databases.find((db) => db.id === selectedDbId) ?? defaultDb : defaultDb),
    [databases, selectedDbId, defaultDb],
  );
  const [allRows, setAllRows] = useState<UiDatabaseRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowsRevision, setRowsRevision] = useState(0);
  const rowsRequestRef = useRef(0);

  useEffect(() => {
    const onVaultChanged = () => setRowsRevision((value) => value + 1);
    window.addEventListener('nodus:vault-changed', onVaultChanged);
    return () => window.removeEventListener('nodus:vault-changed', onVaultChanged);
  }, []);

  useEffect(() => {
    if (tasksDb === null || typeof api.databaseRows !== 'function') {
      setAllRows([]);
      setRowsLoading(false);
      setRowsError(null);
      return;
    }

    const request = ++rowsRequestRef.current;
    const controller = new AbortController();
    setRowsLoading(true);
    setRowsError(null);

    void api.databaseRows(tasksDb.id, tasksDb.contentHash, vaultKey || undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || request !== rowsRequestRef.current) return;
        setAllRows(result.rows);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || request !== rowsRequestRef.current) return;
        setRowsError(messageOf(error));
      })
      .finally(() => {
        if (!controller.signal.aborted && request === rowsRequestRef.current) setRowsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [tasksDb, vaultKey, rowsRevision]);

  const projectRows = useMemo(
    () => (tasksDb === null ? [] : filterProjectTaskRows(tasksDb, allRows, projectName)),
    [tasksDb, allRows, projectName],
  );

  const stats = useMemo(
    () => computeProjectTaskStats(tasksDb, projectRows, projectNotes.length),
    [tasksDb, projectRows, projectNotes.length],
  );

  const [noteTagsById, setNoteTagsById] = useState<Record<string, readonly string[]>>({});
  useEffect(() => {
    if (activeTab !== 'notes' || projectNotes.length === 0 || typeof api.note !== 'function') return;
    let cancelled = false;
    void Promise.allSettled(
      projectNotes.map(async (item) => {
        const { note } = await api.note(item.id);
        return [item.id, note.tags] as const;
      }),
    ).then((results) => {
      if (cancelled) return;
      const next: Record<string, readonly string[]> = {};
      for (const result of results) {
        if (result.status === 'fulfilled') next[result.value[0]] = result.value[1];
      }
      setNoteTagsById(next);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, projectNotes]);

  const [editingCell, setEditingCell] = useState<{ row: UiDatabaseRow; property: Property; value: string } | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [openMode, setOpenMode] = useDatabaseOpenMode();
  const [peekState, setPeekState] = useState<{ noteId: string; mode: PeekContainerMode } | null>(null);

  function openTaskRow(id: string): void {
    if (opensDatabaseRowFullPage(openMode)) {
      onOpenNote(id);
      return;
    }
    setPeekState({ noteId: id, mode: peekContainerForMode(openMode) });
  }

  const statusProp = tasksDb ? findPropertyByNames(tasksDb.properties, ['status']) ?? tasksDb.properties.find((p) => p.type === 'select') : undefined;
  const dueProp = tasksDb ? findPropertyByNames(tasksDb.properties, ['due date', 'date', 'reported date', 'run date', 'date tested']) ?? tasksDb.properties.find((p) => p.type === 'date') : undefined;
  const priorityProp = tasksDb ? findPropertyByNames(tasksDb.properties, ['priority', 'severity']) : undefined;
  const typeProp = tasksDb ? findPropertyByNames(tasksDb.properties, ['type', 'module', 'test level']) : undefined;
  const ticketProp = tasksDb ? findPropertyByNames(tasksDb.properties, ['ticket id', 'bug id', 'test id', 'run id', 'ticket', 'id']) : undefined;

  const visibleTaskProps = useMemo(() => {
    if (tasksDb === null) return [];
    const wanted = [statusProp, priorityProp, typeProp, dueProp, ticketProp].filter(
      (prop): prop is Property => prop !== undefined,
    );
    return wanted.length > 0 ? wanted : tasksDb.properties.slice(0, 5);
  }, [tasksDb, statusProp, priorityProp, typeProp, dueProp, ticketProp]);

  function openInlineEdit(row: UiDatabaseRow, property: Property) {
    if (typeof api.setNoteProperty !== 'function') {
      onOpenNote(row.noteId);
      return;
    }
    const raw = row.values[property.id];
    setEditingCell({
      row,
      property,
      value: typeof raw === 'string' ? raw : '',
    });
    setEditError(null);
  }

  async function saveInlineEdit(nextValue: string) {
    if (editingCell === null || tasksDb === null || editSaving) return;
    setEditSaving(true);
    setEditError(null);
    try {
      await api.setNoteProperty(editingCell.row.noteId, {
        databaseId: tasksDb.id,
        propertyId: editingCell.property.id,
        ...(nextValue === '' ? { remove: true as const } : { value: nextValue }),
        baseHash: editingCell.row.contentHash,
      });
      setEditingCell(null);
      setRowsRevision((value) => value + 1);
      await onVaultUpdated?.();
    } catch (error) {
      setEditError(messageOf(error));
    } finally {
      setEditSaving(false);
    }
  }

  const tabs: ReadonlyArray<{ id: ProjectHubTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'tasks', label: 'Tasks', icon: ListTodo },
    { id: 'notes', label: 'Notes & Specs', icon: FileText },
  ];

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-background" aria-label={`Project: ${projectName}`}>
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-4 py-2">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} />
        <FolderKanban className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">{projectName}</h1>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{folderPath}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {tasksDb !== null ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenDatabase(tasksDb.id)}>
              <Database data-icon="inline-start" />
              Open Tasks &amp; Bugs
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={() => onCreateNoteInProject(folderPath)}>
            <FilePlus2 data-icon="inline-start" />
            + New Spec / Note
          </Button>
        </div>
      </header>

      <div className="flex shrink-0 items-center gap-1 border-b bg-muted/20 px-4 py-1.5" role="tablist" aria-label="Project sections">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              id={`project-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`project-panel-${tab.id}`}
              variant={selected ? 'secondary' : 'ghost'}
              size="sm"
              className={cn('h-7 gap-1.5 px-2.5 text-xs', selected && 'font-medium')}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon data-icon="inline-start" className="size-3.5" />
              {tab.label}
              {tab.id === 'tasks' && tasksDb !== null ? (
                <Badge variant="outline" className="ml-0.5 h-4 px-1 text-[10px] tabular-nums">
                  {projectRows.length}
                </Badge>
              ) : null}
              {tab.id === 'notes' ? (
                <Badge variant="outline" className="ml-0.5 h-4 px-1 text-[10px] tabular-nums">
                  {projectNotes.length}
                </Badge>
              ) : null}
            </Button>
          );
        })}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
          {activeTab === 'overview' ? (
            <div id="project-panel-overview" role="tabpanel" aria-labelledby="project-tab-overview" className="flex flex-col gap-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Project summary metrics">
                <div className="rounded-lg border bg-card p-3">
                  <div className="text-xs text-muted-foreground">Open tasks</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{stats.openCount}</div>
                </div>
                <div className="rounded-lg border bg-card p-3">
                  <div className="text-xs text-muted-foreground">Doing</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{stats.doingCount}</div>
                </div>
                <div className="rounded-lg border bg-card p-3">
                  <div className="text-xs text-muted-foreground">Done</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{stats.doneCount}</div>
                </div>
                <div className="rounded-lg border bg-card p-3">
                  <div className="text-xs text-muted-foreground">Notes &amp; Specs</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{stats.notesCount}</div>
                </div>
              </div>

              <section aria-label="Project brief" className="rounded-lg border bg-card">
                <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
                  <div className="min-w-0">
                    <h2 className="text-sm font-medium">{briefSummary?.title ?? 'Project Brief'}</h2>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {briefSummary?.path ?? `${folderPath}/Brief.md`}
                    </p>
                  </div>
                  {briefSummary !== null ? (
                    <Button type="button" variant="outline" size="xs" onClick={() => onOpenNote(briefSummary.id)}>
                      <Pencil data-icon="inline-start" />
                      Edit Brief
                    </Button>
                  ) : null}
                </div>

                <div className="p-4 sm:p-6">
                  {briefSummary === null ? (
                    <div className="rounded-md border border-dashed p-6 text-center">
                      <p className="text-sm font-medium">No Brief.md in {projectName} yet</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Add a brief or spec inside {folderPath} to capture goals, scope, and architecture.
                      </p>
                      <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => onCreateNoteInProject(folderPath)}>
                        <FilePlus2 data-icon="inline-start" />
                        + New Spec / Note
                      </Button>
                    </div>
                  ) : briefLoading ? (
                    <div className="space-y-3" aria-label="Loading brief">
                      <Skeleton className="h-6 w-1/3" />
                      <Skeleton className="h-4 w-full" />
                      <Skeleton className="h-4 w-5/6" />
                    </div>
                  ) : briefError !== null ? (
                    <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
                      <AlertCircle className="size-4 shrink-0" />
                      <span>{briefError}</span>
                    </div>
                  ) : briefNote !== null ? (
                    <ErrorBoundary variant="panel" resetKey={briefNote.id}>
                      <Suspense fallback={<Skeleton className="h-32 w-full" />}>
                        <MarkdownPreview
                          value={briefNote.body}
                          notePath={briefNote.path}
                          notes={notes}
                          onOpenNote={onOpenNote}
                          vaultIdentity={vaultKey}
                        />
                      </Suspense>
                    </ErrorBoundary>
                  ) : null}
                </div>
              </section>
            </div>
          ) : null}

          {activeTab === 'tasks' ? (
            <div id="project-panel-tasks" role="tabpanel" aria-labelledby="project-tab-tasks" className="flex flex-col gap-4">
              {tasksDb === null ? (
                <div className="rounded-lg border border-dashed bg-card p-6 text-center">
                  <p className="text-sm font-medium">Tasks &amp; Bugs database not found</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Load starter templates from Today or create a Tasks &amp; Bugs database to track project work here.
                  </p>
                </div>
              ) : (
                <>
                  {databases.length > 1 ? (
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Project database">
                      {databases.map((db) => (
                        <Button
                          key={db.id}
                          type="button"
                          size="xs"
                          variant={tasksDb.id === db.id ? 'secondary' : 'outline'}
                          aria-pressed={tasksDb.id === db.id}
                          onClick={() => setSelectedDbId(db.id)}
                        >
                          <Database data-icon="inline-start" />
                          {db.name}
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1" role="group" aria-label="Task layout">
                      <Button
                        type="button"
                        size="sm"
                        variant={taskLayout === 'kanban' ? 'secondary' : 'outline'}
                        aria-pressed={taskLayout === 'kanban'}
                        onClick={() => setTaskLayout('kanban')}
                      >
                        <Columns3 data-icon="inline-start" />
                        Kanban
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={taskLayout === 'table' ? 'secondary' : 'outline'}
                        aria-pressed={taskLayout === 'table'}
                        onClick={() => setTaskLayout('table')}
                      >
                        <Table2 data-icon="inline-start" />
                        Table
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={taskLayout === 'calendar' ? 'secondary' : 'outline'}
                        aria-pressed={taskLayout === 'calendar'}
                        onClick={() => setTaskLayout('calendar')}
                      >
                        <CalendarIcon data-icon="inline-start" />
                        Calendar
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <DatabaseOpenModeControl compact value={openMode} onChange={setOpenMode} ariaLabel="Open project rows in" />
                      <Button type="button" variant="ghost" size="sm" disabled={rowsLoading} onClick={() => setRowsRevision((value) => value + 1)}>
                        <RefreshCw data-icon="inline-start" />
                        Refresh
                      </Button>
                    </div>
                  </div>

                  {rowsError !== null ? (
                    <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                      <AlertCircle className="size-4 shrink-0" />
                      <span className="min-w-0 flex-1">{rowsError}</span>
                      <Button type="button" variant="outline" size="xs" onClick={() => setRowsRevision((value) => value + 1)}>
                        Retry
                      </Button>
                    </div>
                  ) : rowsLoading && allRows.length === 0 ? (
                    <div className="space-y-2" aria-label="Loading project tasks">
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-48 w-full" />
                    </div>
                  ) : taskLayout === 'kanban' ? (
                    statusProp !== undefined ? (
                      <KanbanView
                        rows={projectRows}
                        property={statusProp}
                        visibleProperties={visibleTaskProps.filter((prop) => prop.id !== statusProp.id)}
                        disabled={editSaving}
                        onOpen={openTaskRow}
                        onPeek={(id) => setPeekState({ noteId: id, mode: peekContainerForMode(openMode) })}
                        onEdit={openInlineEdit}
                        onMoveCard={async (row, targetOptionId) => {
                          if (!tasksDb) return;
                          setEditSaving(true);
                          try {
                            await api.setNoteProperty(row.noteId, {
                              databaseId: tasksDb.id,
                              propertyId: statusProp.id,
                              ...(targetOptionId === null ? { remove: true as const } : { value: targetOptionId }),
                              baseHash: row.contentHash,
                            });
                            setRowsRevision((value) => value + 1);
                            onVaultUpdated?.();
                          } finally {
                            setEditSaving(false);
                          }
                        }}
                        formatValue={formatPropertyValue}
                      />
                    ) : (
                      <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                        Add a select property named Status to {tasksDb.name} to view this project as a Kanban board.
                      </p>
                    )
                  ) : taskLayout === 'calendar' ? (
                    dueProp !== undefined ? (
                      <CalendarView
                        rows={projectRows}
                        property={dueProp}
                        visibleProperties={visibleTaskProps.filter((prop) => prop.id !== dueProp.id)}
                        disabled={editSaving}
                        onOpen={openTaskRow}
                        onOpenEvent={(event) => onOpenNote(event.navigation.noteId)}
                        onEdit={(row, prop) => openInlineEdit(row, prop)}
                        onEditCalendarEvent={async (event, start) => {
                          if (typeof api.setNoteProperty !== 'function') return;
                          const matchedRow = projectRows.find((row) => row.noteId === event.navigation.noteId);
                          if (!matchedRow) return;
                          await api.setNoteProperty(matchedRow.noteId, {
                            databaseId: tasksDb.id,
                            propertyId: dueProp.id,
                            value: start,
                            baseHash: matchedRow.contentHash,
                          });
                          setRowsRevision((value) => value + 1);
                          await onVaultUpdated?.();
                        }}
                        onCreate={() => onOpenDatabase(tasksDb.id)}
                        formatValue={formatPropertyValue}
                      />
                    ) : (
                      <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                        Add a date property named Due Date to {tasksDb.name} to view project deadlines on a calendar.
                      </p>
                    )
                  ) : (
                    <div className="overflow-hidden rounded-md border bg-card">
                      <NotionTableView
                        key={`${tasksDb.id}:${projectName}`}
                        allProperties={tasksDb.properties}
                        defaultVisiblePropertyIds={tasksDb.properties.slice(0, 7).map((prop) => prop.id)}
                        rows={projectRows}
                        height={520}
                        ariaLabel={`${projectName} ${tasksDb.name}`}
                        storageKey={`nodus-project-table-cols:${tasksDb.id}`}
                        emptyMessage={`No ${tasksDb.name.toLowerCase()} items linked to ${projectName} yet.`}
                        onOpenNote={openTaskRow}
                        onEditCell={openInlineEdit}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          ) : null}

          {activeTab === 'notes' ? (
            <div id="project-panel-notes" role="tabpanel" aria-labelledby="project-tab-notes" className="flex flex-col gap-3">
              {projectNotes.length === 0 ? (
                <div className="rounded-lg border border-dashed bg-card p-6 text-center">
                  <p className="text-sm font-medium">No notes or specs in {projectName}</p>
                  <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => onCreateNoteInProject(folderPath)}>
                    <FilePlus2 data-icon="inline-start" />
                    + New Spec / Note
                  </Button>
                </div>
              ) : (
                <ul className="divide-y rounded-lg border bg-card" aria-label={`${projectName} notes and specs`}>
                  {projectNotes.map((note) => {
                    const tags = noteTagsById[note.id] ?? [];
                    return (
                      <li key={note.id}>
                        <button
                          type="button"
                          onClick={() => onOpenNote(note.id)}
                          className="flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{note.title || 'Untitled'}</div>
                            <div className="truncate font-mono text-[11px] text-muted-foreground">{note.path}</div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                            {tags.map((tag) => (
                              <Badge key={tag} variant="secondary" className="h-5 px-1.5 text-[10px]">
                                #{tag}
                              </Badge>
                            ))}
                            <span className="text-xs text-muted-foreground">{formatDateTime(note.updatedAt)}</span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      </ScrollArea>

      <Dialog open={editingCell !== null} onOpenChange={(open) => { if (!open && !editSaving) setEditingCell(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update {editingCell?.property.name}</DialogTitle>
            <DialogDescription>{editingCell?.row.title}</DialogDescription>
          </DialogHeader>
          {editingCell?.property.type === 'select' ? (
            <div className="flex flex-wrap gap-2">
              {(editingCell.property.options ?? []).map((option) => (
                <Button
                  key={option.id}
                  type="button"
                  size="sm"
                  variant={editingCell.value === option.id ? 'default' : 'outline'}
                  disabled={editSaving}
                  onClick={() => void saveInlineEdit(option.id)}
                >
                  {option.name}
                </Button>
              ))}
            </div>
          ) : editingCell ? (
            <Input
              type={editingCell.property.type === 'date' ? 'date' : 'text'}
              value={editingCell.value}
              onChange={(event) => setEditingCell({ ...editingCell, value: event.target.value })}
            />
          ) : null}
          {editError !== null ? <p role="alert" className="text-sm text-destructive">{editError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={editSaving} onClick={() => setEditingCell(null)}>
              Cancel
            </Button>
            {editingCell?.property.type !== 'select' && editingCell !== null ? (
              <Button type="button" disabled={editSaving} onClick={() => void saveInlineEdit(editingCell.value)}>
                {editSaving ? 'Saving…' : 'Save'}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {peekState !== null ? (
        <Suspense fallback={null}>
          <NotePeekSheet
            noteId={peekState.noteId}
            mode={peekState.mode}
            onModeChange={(next) => {
              setPeekState((current) => current === null ? current : { ...current, mode: next });
              setOpenMode(next);
            }}
            database={tasksDb}
            row={projectRows.find((item) => item.noteId === peekState.noteId) ?? null}
            notes={notes}
            vaultIdentity={vaultKey ?? ''}
            onClose={() => setPeekState(null)}
            onOpenFullPage={(id) => onOpenNote(id)}
            onRowChanged={() => {
              setRowsRevision((value) => value + 1);
              void onVaultUpdated?.();
            }}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
