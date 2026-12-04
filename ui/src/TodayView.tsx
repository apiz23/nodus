import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CalendarCheck,
  Check,
  Database,
  FilePlus2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import type { UiDatabase, UiDatabaseRow, UiNote, UiNoteSummary } from '../../src/ui-server/dto';
import type { WeeklyDigestResult } from '../../src/storage/weekly-digest';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { api, ApiError } from './api';
import { ErrorBoundary } from './ErrorBoundary';
import { createQuickTask, findTasksDatabase, findWorkspaceWorkDatabase } from './quickCapture';
import { SidebarToggle } from './SidebarToggle';
import { localToday } from './task-view';
import type { SaveState } from './types';
import { WeeklyDigestDialog } from './WeeklyDigestDialog';

const CodeMirrorEditor = lazy(() => import('./editor/CodeMirrorEditor').then((module) => ({ default: module.CodeMirrorEditor })));

export { findTasksDatabase, findWorkspaceWorkDatabase };

export interface TodayViewProps {
  vaultKey?: string;
  notes: UiNoteSummary[];
  databases: UiDatabase[];
  onOpenNote: (id: string) => void;
  onOpenDatabase: (id?: string) => void;
  onVaultUpdated: () => Promise<void> | void;
  onCreateNote: () => void;
  onNoteCreated?: (note: UiNoteSummary) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
}

export interface ActiveFocusItem {
  row: UiDatabaseRow;
  statusLabel: string | null;
  dueDate: string | null;
  priorityLabel: string | null;
  projectLabel: string | null;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong while loading Today.';
}

function formatDisplayDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((value) => !Number.isFinite(value))) return isoDate;
  const date = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

function resolveSelectLabel(property: UiDatabase['properties'][number] | undefined, raw: unknown): string | null {
  if (property === undefined || raw === undefined || raw === null || raw === '') return null;
  const matched = property.options?.find((option) => option.id === raw || option.name === raw);
  if (matched !== undefined) return matched.name;
  return typeof raw === 'string' ? raw : null;
}

export function selectActiveFocusRows(
  database: UiDatabase,
  rows: readonly UiDatabaseRow[],
  today: string,
): ActiveFocusItem[] {
  const statusProp = database.properties.find((prop) => prop.type === 'select' && prop.name.trim().toLowerCase() === 'status');
  const dueProp = database.properties.find((prop) => prop.type === 'date' && prop.name.trim().toLowerCase() === 'due date')
    ?? database.properties.find((prop) => prop.type === 'date' && ['date', 'reported date', 'run date', 'date tested'].includes(prop.name.trim().toLowerCase()));
  const priorityProp = database.properties.find((prop) => prop.type === 'select' && ['priority', 'severity'].includes(prop.name.trim().toLowerCase()));
  const projectProp = database.properties.find((prop) => ['project', 'project tag'].includes(prop.name.trim().toLowerCase()));

  const items: ActiveFocusItem[] = [];
  for (const row of rows) {
    const statusLabel = resolveSelectLabel(statusProp, statusProp ? row.values[statusProp.id] : undefined);
    const rawDue = dueProp ? row.values[dueProp.id] : undefined;
    const dueDate = typeof rawDue === 'string' && rawDue.length >= 10 ? rawDue.slice(0, 10) : null;
    const priorityLabel = resolveSelectLabel(priorityProp, priorityProp ? row.values[priorityProp.id] : undefined);
    const projectLabel = resolveSelectLabel(projectProp, projectProp ? row.values[projectProp.id] : undefined);

    const normalizedStatus = statusLabel?.trim().toLowerCase() ?? '';
    const isDoing = normalizedStatus === 'doing' || normalizedStatus === 'in progress' || normalizedStatus === 'to verify/test';
    const isDueToday = dueDate === today;
    if (isDoing || isDueToday) {
      items.push({ row, statusLabel, dueDate, priorityLabel, projectLabel });
    }
  }
  return items;
}

export function TodayView({
  vaultKey,
  notes,
  databases,
  onOpenNote,
  onOpenDatabase,
  onVaultUpdated,
  onCreateNote,
  onNoteCreated,
  sidebarCollapsed,
  onToggleSidebar,
}: TodayViewProps) {
  const today = localToday();
  const displayDate = useMemo(() => formatDisplayDate(today), [today]);

  const [dailyNote, setDailyNote] = useState<UiNote | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [dailyUnavailable, setDailyUnavailable] = useState(false);
  const [dailyRevision, setDailyRevision] = useState(0);

  const dailyNoteRef = useRef<UiNote | null>(null);
  const draftBodyRef = useRef(draftBody);
  const dirtyRef = useRef(dirty);
  const saveInFlightRef = useRef(false);
  const dailyRequestRef = useRef(0);
  const notesRef = useRef(notes);

  dailyNoteRef.current = dailyNote;
  draftBodyRef.current = draftBody;
  dirtyRef.current = dirty;
  notesRef.current = notes;

  const tasksDb = useMemo(() => findWorkspaceWorkDatabase(databases), [databases]);
  const [focusRows, setFocusRows] = useState<UiDatabaseRow[]>([]);
  const [focusLoading, setFocusLoading] = useState(false);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);
  const focusRequestRef = useRef(0);

  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskActionError, setTaskActionError] = useState<string | null>(null);
  const newTaskInputRef = useRef<HTMLInputElement>(null);

  const [seedingStarter, setSeedingStarter] = useState(false);
  const [starterError, setStarterError] = useState<string | null>(null);

  const [digestOpen, setDigestOpen] = useState(false);
  const [digestData, setDigestData] = useState<WeeklyDigestResult | null>(null);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);

  useEffect(() => {
    const onQuickCapture = () => {
      if (!dirtyRef.current) setDailyRevision((value) => value + 1);
      setFocusRevision((value) => value + 1);
    };
    window.addEventListener('nodus:quick-capture', onQuickCapture);
    return () => window.removeEventListener('nodus:quick-capture', onQuickCapture);
  }, []);

  useEffect(() => {
    // Wait when App is still bootstrapping status (explicit empty string).
    if (vaultKey === '') {
      setDailyLoading(true);
      return;
    }

    const request = ++dailyRequestRef.current;
    setDailyLoading(true);
    setDailyError(null);
    setDailyUnavailable(false);
    setSaveError(null);
    setSaveState('idle');

    if (typeof api.ensureDailyToday !== 'function') {
      setDailyNote(null);
      setDraftBody('');
      setDirty(false);
      setDailyUnavailable(true);
      setDailyLoading(false);
      return;
    }

    let cancelled = false;
    void api.ensureDailyToday()
      .then((result) => {
        if (cancelled || request !== dailyRequestRef.current) return;
        setDailyNote(result.note);
        setDraftBody(result.note.body);
        setDirty(false);
        setSaveState('idle');
        if (!notesRef.current.some((item) => item.id === result.note.id)) {
          onNoteCreated?.(result.note);
        }
      })
      .catch((error: unknown) => {
        if (cancelled || request !== dailyRequestRef.current) return;
        setDailyNote(null);
        setDailyError(messageOf(error));
      })
      .finally(() => {
        if (!cancelled && request === dailyRequestRef.current) {
          setDailyLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [vaultKey, dailyRevision, onNoteCreated]);

  useEffect(() => {
    if (tasksDb === null) {
      setFocusRows([]);
      setFocusLoading(false);
      setFocusError(null);
      return;
    }
    if (typeof api.databaseRows !== 'function') {
      setFocusRows([]);
      setFocusLoading(false);
      return;
    }

    const request = ++focusRequestRef.current;
    const controller = new AbortController();
    setFocusLoading(true);
    setFocusError(null);

    void api.databaseRows(tasksDb.id, tasksDb.contentHash, vaultKey || undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || request !== focusRequestRef.current) return;
        setFocusRows(result.rows);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || request !== focusRequestRef.current) return;
        setFocusError(messageOf(error));
      })
      .finally(() => {
        if (!controller.signal.aborted && request === focusRequestRef.current) {
          setFocusLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [tasksDb, vaultKey, focusRevision]);

  const activeFocusItems = useMemo(
    () => (tasksDb === null ? [] : selectActiveFocusRows(tasksDb, focusRows, today)),
    [tasksDb, focusRows, today],
  );

  const saveDailyNote = useCallback(async (): Promise<UiNote | null> => {
    const current = dailyNoteRef.current;
    if (current === null || !dirtyRef.current || saveInFlightRef.current) return current;
    if (typeof api.saveNote !== 'function') return current;

    const snapshotBody = draftBodyRef.current;
    const request = dailyRequestRef.current;
    saveInFlightRef.current = true;
    setSaveState('saving');
    setSaveError(null);
    try {
      const { note } = await api.saveNote(current.id, {
        title: current.title,
        body: snapshotBody,
        baseHash: current.contentHash,
      });
      if (request !== dailyRequestRef.current) return note;
      setDailyNote(note);
      if (draftBodyRef.current === snapshotBody) {
        setDirty(false);
        setSaveState('saved');
      } else {
        setDirty(true);
        setSaveState('idle');
      }
      await onVaultUpdated();
      return note;
    } catch (error) {
      if (request === dailyRequestRef.current) {
        setSaveState('error');
        setSaveError(messageOf(error));
      }
      return null;
    } finally {
      saveInFlightRef.current = false;
    }
  }, [onVaultUpdated]);

  const handleOpenFullPage = useCallback(async () => {
    const current = dailyNoteRef.current;
    if (current === null) return;
    if (dirtyRef.current) {
      const saved = await saveDailyNote();
      if (saved === null) return;
      onOpenNote(saved.id);
      return;
    }
    onOpenNote(current.id);
  }, [onOpenNote, saveDailyNote]);

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      void saveDailyNote();
    }
  };

  async function handleCreateTask(event: FormEvent) {
    event.preventDefault();
    const title = newTaskTitle.trim();
    if (title === '' || creatingTask || typeof api.createNote !== 'function') return;

    setCreatingTask(true);
    setTaskActionError(null);
    try {
      const { note } = await createQuickTask(databases, { title, dueDate: today });
      setNewTaskTitle('');
      setNewTaskOpen(false);
      onNoteCreated?.(note);
      await onVaultUpdated();
      setFocusRevision((value) => value + 1);
    } catch (error) {
      setTaskActionError(messageOf(error));
    } finally {
      setCreatingTask(false);
    }
  }

  async function loadWeeklyDigest() {
    setDigestOpen(true);
    if (typeof api.weeklyDigest !== 'function') {
      setDigestError('Weekly digest API is unavailable.');
      return;
    }
    setDigestLoading(true);
    setDigestError(null);
    try {
      const result = await api.weeklyDigest({ date: today });
      setDigestData(result);
    } catch (error) {
      setDigestError(messageOf(error));
    } finally {
      setDigestLoading(false);
    }
  }

  async function handleSeedStarter() {
    if (seedingStarter || typeof api.seedStarter !== 'function') return;
    setSeedingStarter(true);
    setStarterError(null);
    try {
      await api.seedStarter();
      await onVaultUpdated();
      setDailyRevision((value) => value + 1);
      setFocusRevision((value) => value + 1);
    } catch (error) {
      setStarterError(messageOf(error));
    } finally {
      setSeedingStarter(false);
    }
  }

  function openQuickTaskForm() {
    setTaskActionError(null);
    setNewTaskOpen(true);
    window.setTimeout(() => newTaskInputRef.current?.focus(), 0);
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-background" aria-label="Today">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-4 py-2">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} />
        <CalendarCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h1 className="text-sm font-medium">Today</h1>
          <span className="truncate text-xs text-muted-foreground">{displayDate}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={openQuickTaskForm}>
            <Plus data-icon="inline-start" />
            New Task
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onCreateNote}>
            <FilePlus2 data-icon="inline-start" />
            New Note
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadWeeklyDigest()}>
            <Sparkles data-icon="inline-start" />
            Weekly Digest
          </Button>
          {tasksDb !== null ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={seedingStarter}
              onClick={() => void handleSeedStarter()}
            >
              {seedingStarter ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Sparkles data-icon="inline-start" />}
              {seedingStarter ? 'Loading templates…' : 'Load Starter Templates'}
            </Button>
          ) : null}
        </div>
      </header>

      {starterError !== null ? (
        <div role="alert" className="flex items-center gap-2 border-b border-destructive/25 bg-destructive/5 px-4 py-2 text-xs text-destructive">
          <AlertCircle className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{starterError}</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Dismiss starter template error" onClick={() => setStarterError(null)}>
            <X />
          </Button>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 divide-y lg:grid-cols-[minmax(0,1fr)_340px] lg:divide-x lg:divide-y-0">
        {/* Daily Note Pane */}
        <div className="flex min-h-0 flex-col overflow-hidden" onKeyDown={handleEditorKeyDown}>
          <div className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b bg-muted/20 px-4 py-1.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium">
                {dailyNote?.title ?? `Daily Note · ${today}`}
              </div>
              <div className="truncate font-mono text-[11px] text-muted-foreground">
                {dailyNote?.path ?? `daily/${today}.md`}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {dailyNote !== null ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={!dirty || saveState === 'saving'}
                    onClick={() => void saveDailyNote()}
                  >
                    {saveState === 'saving' ? (
                      <Loader2 data-icon="inline-start" className="animate-spin" />
                    ) : saveState === 'saved' && !dirty ? (
                      <Check data-icon="inline-start" />
                    ) : (
                      <Save data-icon="inline-start" />
                    )}
                    {saveState === 'saving' ? 'Saving…' : saveState === 'saved' && !dirty ? 'Saved' : 'Save'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => void handleOpenFullPage()}
                  >
                    Open full page
                    <ArrowUpRight data-icon="inline-end" />
                  </Button>
                </>
              ) : null}
            </div>
          </div>

          {saveError !== null ? (
            <div role="alert" className="flex items-center gap-2 border-b border-destructive/25 bg-destructive/5 px-4 py-2 text-xs text-destructive">
              <AlertCircle className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{saveError}</span>
              <Button type="button" variant="link" size="xs" className="h-auto p-0 text-xs text-destructive" onClick={() => void saveDailyNote()}>
                Retry
              </Button>
            </div>
          ) : null}

          <ScrollArea className="min-h-0 flex-1">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-6">
              {dailyLoading ? (
                <div className="space-y-3" aria-label="Loading daily note">
                  <Skeleton className="h-7 w-48" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              ) : dailyError !== null ? (
                <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive">
                  <div className="flex items-center gap-2 font-medium">
                    <AlertCircle className="size-4 shrink-0" />
                    Could not open today&apos;s daily note
                  </div>
                  <p className="text-xs text-destructive/90">{dailyError}</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setDailyRevision((value) => value + 1)}>
                    <RefreshCw data-icon="inline-start" />
                    Retry
                  </Button>
                </div>
              ) : dailyUnavailable || dailyNote === null ? (
                <div className="rounded-lg border border-dashed p-6 text-center">
                  <p className="text-sm font-medium">Daily note unavailable</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Create a note or load starter templates to begin capturing today&apos;s work.
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={onCreateNote}>
                      <FilePlus2 data-icon="inline-start" />
                      New Note
                    </Button>
                  </div>
                </div>
              ) : (
                <ErrorBoundary variant="panel" resetKey={dailyNote.id}>
                  <Suspense fallback={<Skeleton className="h-48 w-full" />}>
                    <CodeMirrorEditor
                      key={dailyNote.id}
                      value={draftBody}
                      onChange={(next) => {
                        setDraftBody(next);
                        setDirty(true);
                        setSaveState('idle');
                      }}
                      mode="live"
                      notes={notes}
                      vaultIdentity={vaultKey}
                      onOpenNote={onOpenNote}
                      notePath={dailyNote.path}
                      aria-label="Daily note editor"
                    />
                  </Suspense>
                </ErrorBoundary>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Active Focus Side Pane */}
        <aside className="flex min-h-0 flex-col bg-muted/10" aria-label="Active Focus">
          <div className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b px-4 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Active Focus
              </h2>
              {tasksDb !== null && !focusLoading ? (
                <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                  {activeFocusItems.length}
                </Badge>
              ) : null}
            </div>
            {tasksDb !== null ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => onOpenDatabase(tasksDb.id)}
              >
                <Database data-icon="inline-start" />
                Open Tasks &amp; Bugs
              </Button>
            ) : null}
          </div>

          {newTaskOpen ? (
            <form onSubmit={(event) => void handleCreateTask(event)} className="border-b bg-background p-3">
              <div className="flex items-center gap-1.5">
                <Input
                  ref={newTaskInputRef}
                  value={newTaskTitle}
                  onChange={(event) => setNewTaskTitle(event.target.value)}
                  placeholder={tasksDb ? 'New task (Doing · due today)…' : 'New task title…'}
                  aria-label="New task title"
                  disabled={creatingTask}
                  className="h-8 text-xs"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setNewTaskOpen(false);
                      setNewTaskTitle('');
                    }
                  }}
                />
                <Button type="submit" size="sm" disabled={creatingTask || newTaskTitle.trim() === ''}>
                  {creatingTask ? 'Adding…' : 'Add'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Cancel new task"
                  onClick={() => {
                    setNewTaskOpen(false);
                    setNewTaskTitle('');
                  }}
                >
                  <X />
                </Button>
              </div>
              {taskActionError !== null ? (
                <p role="alert" className="mt-2 text-xs text-destructive">{taskActionError}</p>
              ) : null}
            </form>
          ) : null}

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-2 p-4">
              {tasksDb === null ? (
                <div className="rounded-lg border border-dashed bg-background p-4 text-center">
                  <p className="text-sm font-medium">Set up your Active Focus</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Load starter templates to create the Tasks &amp; Bugs database and see items marked Doing or due today here.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    className="mt-3"
                    disabled={seedingStarter}
                    onClick={() => void handleSeedStarter()}
                  >
                    {seedingStarter ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Sparkles data-icon="inline-start" />}
                    {seedingStarter ? 'Loading templates…' : 'Load Starter Templates'}
                  </Button>
                </div>
              ) : focusLoading ? (
                <div className="space-y-2" aria-label="Loading active focus">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : focusError !== null ? (
                <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">
                  <p>{focusError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="mt-2"
                    onClick={() => setFocusRevision((value) => value + 1)}
                  >
                    <RefreshCw data-icon="inline-start" />
                    Retry
                  </Button>
                </div>
              ) : activeFocusItems.length === 0 ? (
                <div className="rounded-lg border border-dashed bg-background p-4 text-center">
                  <p className="text-sm font-medium">Nothing in Active Focus</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Tasks in {tasksDb.name} with Status = Doing or Due Date = {today} appear here.
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <Button type="button" variant="outline" size="xs" onClick={openQuickTaskForm}>
                      <Plus data-icon="inline-start" />
                      New Task
                    </Button>
                    <Button type="button" variant="ghost" size="xs" onClick={() => onOpenDatabase(tasksDb.id)}>
                      Open {tasksDb.name}
                    </Button>
                  </div>
                </div>
              ) : (
                activeFocusItems.map(({ row, statusLabel, dueDate, priorityLabel, projectLabel }) => (
                  <button
                    key={row.noteId}
                    type="button"
                    onClick={() => onOpenNote(row.noteId)}
                    className={cn(
                      'flex w-full flex-col gap-1.5 rounded-lg border bg-background p-3 text-left transition-colors',
                      'hover:border-foreground/25 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-sm font-medium leading-snug">
                        {row.title || 'Untitled'}
                      </span>
                      <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {projectLabel !== null ? (
                        <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                          {projectLabel}
                        </Badge>
                      ) : null}
                      {statusLabel !== null ? (
                        <Badge
                          variant={statusLabel.trim().toLowerCase() === 'doing' ? 'default' : 'secondary'}
                          className="h-5 px-1.5 text-[10px]"
                        >
                          {statusLabel}
                        </Badge>
                      ) : null}
                      {dueDate !== null ? (
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                          {dueDate === today ? 'Due today' : dueDate}
                        </Badge>
                      ) : null}
                      {priorityLabel !== null ? (
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal text-muted-foreground">
                          {priorityLabel}
                        </Badge>
                      ) : null}
                    </div>
                  </button>
                ))
              )}
            </div>
          </ScrollArea>
        </aside>
      </div>

      <WeeklyDigestDialog
        open={digestOpen}
        onOpenChange={setDigestOpen}
        digest={digestData}
        loading={digestLoading}
        error={digestError}
        onRetry={() => void loadWeeklyDigest()}
        onOpenNote={onOpenNote}
        onVaultUpdated={onVaultUpdated}
      />
    </section>
  );
}
