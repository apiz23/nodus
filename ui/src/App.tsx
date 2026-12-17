import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Menu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { cn } from '@/lib/utils';
import type {
  UiDatabase,
  UiFolderImpact,
  UiHtmlDocument,
  UiNote,
  UiNoteSummary,
  UiVaultChangeEvent,
  UiVaultStatus,
  UiVaultSetupState,
} from '../../src/ui-server/dto';
import type { TagOperation } from '../../src/domain/tags';
import type { NotePropertyValue } from '../../src/properties/catalog';
import type { NoteFilter, NoteFilterLogic } from '../../src/search/note-filters';
import { api, ApiError } from './api';
import { CommandPalette } from './CommandPalette';
import { ErrorBoundary } from './ErrorBoundary';
import { FocusModeBar } from './FocusModeBar';
import {
  breadcrumbNavigationPatch,
  planBreadcrumbReveal,
  reduceFolderNavigation,
  type FolderNavigationCommand,
} from './breadcrumbNavigation';
import { foldersWithOpenableDocuments } from './folderPaths';
import { RecentNotesDialog } from './RecentNotesDialog';
import { ShortcutReferenceDialog } from './ShortcutReferenceDialog';
import { DatabasesView } from './DatabasesView';
import { Editor } from './Editor';
import { DraftRecoveryDialog } from './editor/DraftRecoveryDialog';
import { ConflictResolutionDialog, type NoteConflict } from './editor/ConflictResolutionDialog';
import { ExternalChangeDialog, ExternalChangeNotice } from './editor/ExternalChangeDialog';
import { GettingStartedGuide } from './GettingStartedGuide';
import { DeleteDialog, RenameDialog } from './NoteDialogs';
import { SettingsView } from './SettingsView';
import { Sidebar } from './Sidebar';
import { createQuickTask } from './quickCapture';
import { extractProjectNames } from './projects';

const DocumentPreview = lazy(() => import('./editor/DocumentPreview').then((module) => ({ default: module.DocumentPreview })));
const TodayView = lazy(() => import('./TodayView').then((module) => ({ default: module.TodayView })));
const JournalView = lazy(() => import('./JournalView').then((module) => ({ default: module.JournalView })));
const QaView = lazy(() => import('./QaView').then((module) => ({ default: module.QaView })));
const ProjectHubView = lazy(() => import('./ProjectHubView').then((module) => ({ default: module.ProjectHubView })));
const TemplatesView = lazy(() => import('./TemplatesView').then((module) => ({ default: module.TemplatesView })));
const DiscoveryView = lazy(() => import('./DiscoveryView').then((module) => ({ default: module.DiscoveryView })));
const GraphView = lazy(() => import('./GraphView').then((module) => ({ default: module.GraphView })));
const InsightsView = lazy(() => import('./InsightsView').then((module) => ({ default: module.InsightsView })));
const SmartOrganizationView = lazy(() => import('./SmartOrganizationView').then((module) => ({ default: module.SmartOrganizationView })));
const TasksView = lazy(() => import('./TasksView').then((module) => ({ default: module.TasksView })));
import { VaultOnboarding } from './VaultOnboarding';
import { useNoteSearch } from './useNoteSearch';
import { scheduleAutosave, shouldPauseAutosave } from './scheduleAutosave';
import { saveResultDisposition } from './saveResultDisposition';
import { IndexedDbDraftJournal, type DraftRecoveryEntry, type DraftJournal } from './draftRecoveryJournal';
import type { SaveState, View, WorkspaceDocument } from './types';
import {
  detectPlatform,
  isTextEntryDescriptor,
  matchShortcut,
  shouldHandleShortcut,
} from './shortcuts';
import {
  readRecentNotes,
  recordRecentNote,
  resolveRecentNotes,
  type RecentNote,
} from './recentNavigation';
import {
  DEFAULT_WORKSPACE_PREFERENCES,
  clearWorkspacePreferences,
  loadWorkspacePreferences,
  makeWorkspacePreset,
  nextEditorLayoutPreferences,
  readWorkspaceTheme,
  restoreWorkspacePreset,
  saveGlobalTheme,
  saveWorkspacePreferences,
  type EditorLayout,
  type WorkspacePreferences,
  type WorkspacePresetId,
  type WorkspacePresetUndo,
} from './workspacePreferences';

type ModalState =
  | { type: 'delete'; note: UiNote }
  | { type: 'rename'; note: UiNote }
  | null;

function uiStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function initialTheme(): 'light' | 'dark' {
  return readWorkspaceTheme(uiStorage());
}

function createWriterId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `writer-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong while talking to the local vault.';
}

export default function App() {
  const [workspaceDocument, setWorkspaceDocument] = useState<WorkspaceDocument | null>(null);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [htmlDocuments, setHtmlDocuments] = useState<UiHtmlDocument[]>([]);
  const [view, setView] = useState<View>('today');
  const [taskNavigation, setTaskNavigation] = useState<{ noteId: string; line: number; sequence: number } | null>(null);
  const [status, setStatus] = useState<UiVaultStatus | null>(null);
  const [vaultSetup, setVaultSetup] = useState<UiVaultSetupState | null>(null);
  const [vaultSetupError, setVaultSetupError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [gettingStartedVisible, setGettingStartedVisible] = useState(false);

  const [notes, setNotes] = useState<UiNoteSummary[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [pendingTreeRefreshes, setPendingTreeRefreshes] = useState(0);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);
  const foldersWithDocuments = useMemo(
    () => foldersWithOpenableDocuments(folders, [...notes, ...htmlDocuments]),
    [folders, notes, htmlDocuments],
  );

  const [databases, setDatabases] = useState<UiDatabase[]>([]);
  const [databasesLoading, setDatabasesLoading] = useState(true);
  const [databasesError, setDatabasesError] = useState<string | null>(null);
  const [selectedDatabaseId, setSelectedDatabaseId] = useState<string | null>(null);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);

  const [query, setQuery] = useState('');
  const [searchRevision, setSearchRevision] = useState(0);
  const [noteFilters, setNoteFilters] = useState<NoteFilter[]>([]);
  const [filterLogic, setFilterLogic] = useState<NoteFilterLogic>('and');
  const [folderNavigation, setFolderNavigation] = useState<FolderNavigationCommand | undefined>(undefined);
  const folderNavigationSequenceRef = useRef(0);
  const filterVaultRef = useRef<string | null>(null);

  const [activeNote, setActiveNote] = useState<UiNote | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [noteLoading, setNoteLoading] = useState(true);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftIcon, setDraftIcon] = useState<string | null>(null);
  const [draftBaseHash, setDraftBaseHash] = useState('');
  const [iconTouched, setIconTouched] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveCompletion, setSaveCompletion] = useState(0);
  const [tagMutationBusy, setTagMutationBusy] = useState(false);
  const [propertyMutationBusy, setPropertyMutationBusy] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [pickingVault, setPickingVault] = useState(false);
  const [openingVault, setOpeningVault] = useState(false);
  const [vaultPathDraft, setVaultPathDraft] = useState('');

  const [modal, setModal] = useState<ModalState>(null);
  const [backlinksRevision, setBacklinksRevision] = useState(0);
  const [renameValue, setRenameValue] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const commandReturnFocusRef = useRef<HTMLElement | null>(null);
  const [recentNotesOpen, setRecentNotesOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [recentEntries, setRecentEntries] = useState<RecentNote[]>([]);
  const [recoveryEntries, setRecoveryEntries] = useState<DraftRecoveryEntry[]>([]);
  const [recoveryDiskHash, setRecoveryDiskHash] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [draftJournalError, setDraftJournalError] = useState<string | null>(null);
  const [noteConflict, setNoteConflict] = useState<NoteConflict | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [externalChange, setExternalChange] = useState<UiNote | null>(null);
  const [externalCheckError, setExternalCheckError] = useState<string | null>(null);
  const [externalCompareOpen, setExternalCompareOpen] = useState(false);
  const [externalReloadBusy, setExternalReloadBusy] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(initialTheme);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [openSearchPanel, setOpenSearchPanel] = useState<'filters' | 'library' | null>(null);
  const [settingsFocusSection, setSettingsFocusSection] = useState<'backup' | 'agents' | null>(null);
  const [automationsRequest, setAutomationsRequest] = useState(0);
  const [desktop, setDesktop] = useState(() => window.matchMedia?.('(min-width: 768px)').matches ?? true);
  const previousDesktopRef = useRef(desktop);
  const sidebarPanelRef = useRef<PanelImperativeHandle | null>(null);
  const [workspacePreferences, setWorkspacePreferencesState] = useState<WorkspacePreferences>(DEFAULT_WORKSPACE_PREFERENCES);
  const workspacePreferencesRef = useRef<WorkspacePreferences>(DEFAULT_WORKSPACE_PREFERENCES);
  const [workspacePreferencesVault, setWorkspacePreferencesVault] = useState('');
  const [workspacePreferencesIssue, setWorkspacePreferencesIssue] = useState<string | null>(null);
  const [workspacePresetUndo, setWorkspacePresetUndo] = useState<WorkspacePresetUndo | null>(null);
  const workspacePresetUndoRef = useRef<WorkspacePresetUndo | null>(null);
  const sidebarWidthRef = useRef(DEFAULT_WORKSPACE_PREFERENCES.sidebar.width);
  const activeVaultIdentity = status?.vault.path ?? '';
  const activeVaultIdentityRef = useRef(activeVaultIdentity);
  activeVaultIdentityRef.current = activeVaultIdentity;
  const sidebarResizeTimerRef = useRef<number | null>(null);
  const splitResizeTimerRef = useRef<number | null>(null);
  const workspacePreferencesReady = activeVaultIdentity !== '' && workspacePreferencesVault === activeVaultIdentity;
  const sidebarCollapsed = workspacePreferences.sidebar.collapsed;
  const editorFullWidth = workspacePreferences.editor.width === 'full';

  useEffect(() => {
    if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
    if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
    sidebarResizeTimerRef.current = null;
    splitResizeTimerRef.current = null;
  }, [activeVaultIdentity]);

  useEffect(() => () => {
    if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
    if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 768px)');
    if (!media) return;
    const update = () => setDesktop(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (previousDesktopRef.current === desktop) return;
    previousDesktopRef.current = desktop;
    setSidebarOpen(false);
  }, [desktop]);

  useEffect(() => {
    if (!workspacePreferencesReady || focusMode || !desktop) return;
    sidebarPanelRef.current?.resize(sidebarCollapsed ? 64 : workspacePreferences.sidebar.width);
  }, [desktop, sidebarCollapsed, focusMode, workspacePreferences.sidebar.width, workspacePreferencesReady]);
  const [vaultSwitching, setVaultSwitching] = useState(false);
  const [vaultWorkInFlight, setVaultWorkInFlight] = useState(false);
  const sidebarTriggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const activeNoteRef = useRef(activeNote);
  const draftRevisionRef = useRef(0);
  const baseNoteRef = useRef<UiNote | null>(null);
  const noteConflictRef = useRef(noteConflict);
  const externalChangeRef = useRef(externalChange);
  const externalCheckActionRef = useRef<() => void>(() => {});
  const vaultChangeActionRef = useRef<(event: UiVaultChangeEvent) => void>(() => {});
  const externalCheckInFlightRef = useRef(false);
  const lastExternalCheckRef = useRef({ noteId: '', timestamp: 0 });
  const draftValuesRef = useRef({ title: draftTitle, body: draftBody, icon: draftIcon, revision: draftRevisionRef.current });
  const writerIdRef = useRef<string | null>(null);
  const firstRunInFlightRef = useRef(false);
  if (writerIdRef.current === null) writerIdRef.current = createWriterId();
  const journalRef = useRef<DraftJournal | null>(null);
  if (journalRef.current === null) journalRef.current = new IndexedDbDraftJournal();
  const recoveredEntriesRef = useRef(new Map<string, DraftRecoveryEntry[]>());
  const saveInFlightRef = useRef(false);
  const tagMutationInFlightRef = useRef(false);
  const propertyMutationInFlightRef = useRef(false);
  const noteRequestRef = useRef(0);
  const vaultRequestRef = useRef(0);
  const createInFlightRef = useRef(false);
  const noteMutationInFlightRef = useRef(false);
  const folderMutationInFlightRef = useRef(false);
  const dirtyRef = useRef(dirty);
  activeNoteRef.current = activeNote;
  noteConflictRef.current = noteConflict;
  externalChangeRef.current = externalChange;
  draftValuesRef.current = { title: draftTitle, body: draftBody, icon: draftIcon, revision: draftRevisionRef.current };
  dirtyRef.current = dirty;

  useEffect(() => {
    if (!activeVaultIdentity) return;
    const loaded = loadWorkspacePreferences(uiStorage(), activeVaultIdentity);
    workspacePreferencesRef.current = loaded.preferences;
    workspacePresetUndoRef.current = loaded.undo;
    sidebarWidthRef.current = loaded.preferences.sidebar.width;
    setWorkspacePreferencesState(loaded.preferences);
    setWorkspacePresetUndo(loaded.undo);
    setWorkspacePreferencesIssue(loaded.issue ?? null);
    setWorkspacePreferencesVault(activeVaultIdentity);
  }, [activeVaultIdentity]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function persistWorkspacePreferences(next: WorkspacePreferences, undo: WorkspacePresetUndo | null = null): void {
    if (!workspacePreferencesReady || workspacePreferencesIssue?.includes('newer Nodus version')) return;
    workspacePreferencesRef.current = next;
    workspacePresetUndoRef.current = undo;
    sidebarWidthRef.current = next.sidebar.width;
    setWorkspacePreferencesState(next);
    setWorkspacePresetUndo(undo);
    const saved = saveWorkspacePreferences(uiStorage(), workspacePreferencesVault, next, undo);
    setWorkspacePreferencesIssue(saved ? null : 'Workspace changes are active for this session but could not be saved in browser storage.');
  }

  function updateWorkspacePreferences(update: (current: WorkspacePreferences) => WorkspacePreferences): void {
    if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
    if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
    sidebarResizeTimerRef.current = null;
    splitResizeTimerRef.current = null;
    persistWorkspacePreferences(update(workspacePreferencesRef.current));
  }

  function setSidebarCollapsed(value: boolean | ((previous: boolean) => boolean)): void {
    if (!workspacePreferencesReady) return;
    const previous = workspacePreferencesRef.current.sidebar.collapsed;
    const collapsed = typeof value === 'function' ? value(previous) : value;
    if (sidebarResizeTimerRef.current !== null) {
      window.clearTimeout(sidebarResizeTimerRef.current);
      sidebarResizeTimerRef.current = null;
    }
    updateWorkspacePreferences((current) => ({ ...current, sidebar: {
      ...current.sidebar,
      collapsed,
      width: previous === false && collapsed ? Math.round(sidebarWidthRef.current) : current.sidebar.width,
    } }));
  }

  function setEditorFullWidth(value: boolean | ((previous: boolean) => boolean)): void {
    if (!workspacePreferencesReady) return;
    const previous = workspacePreferencesRef.current.editor.width === 'full';
    const full = typeof value === 'function' ? value(previous) : value;
    updateWorkspacePreferences((current) => ({ ...current, editor: { ...current.editor, width: full ? 'full' : 'comfortable' } }));
  }

  function setEditorLayout(layout: EditorLayout): void {
    updateWorkspacePreferences((current) => nextEditorLayoutPreferences(current, layout));
  }

  function setEditorMode(mode: 'live' | 'source'): void {
    updateWorkspacePreferences((current) => ({ ...current, editor: { ...current.editor, mode } }));
  }

  function applyWorkspacePreset(preset: WorkspacePresetId): void {
    if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
    if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
    sidebarResizeTimerRef.current = null;
    splitResizeTimerRef.current = null;
    const result = makeWorkspacePreset(workspacePreferencesRef.current, preset);
    persistWorkspacePreferences(result.preferences, result.undo);
  }

  function undoWorkspacePreset(): void {
    const undo = workspacePresetUndoRef.current;
    if (undo === null) return;
    if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
    if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
    sidebarResizeTimerRef.current = null;
    splitResizeTimerRef.current = null;
    persistWorkspacePreferences(restoreWorkspacePreset(undo));
  }

  function resetWorkspace(): void {
    if (!workspacePreferencesReady || workspacePreferencesIssue?.includes('newer Nodus version')) return;
    if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
    if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
    sidebarResizeTimerRef.current = null;
    splitResizeTimerRef.current = null;
    const saved = clearWorkspacePreferences(uiStorage(), workspacePreferencesVault);
    workspacePreferencesRef.current = DEFAULT_WORKSPACE_PREFERENCES;
    workspacePresetUndoRef.current = null;
    sidebarWidthRef.current = DEFAULT_WORKSPACE_PREFERENCES.sidebar.width;
    setWorkspacePreferencesState(DEFAULT_WORKSPACE_PREFERENCES);
    setWorkspacePresetUndo(null);
    setWorkspacePreferencesIssue(saved ? null : 'Default workspace settings are active for this session but could not be saved.');
  }

  function toggleTheme(): void {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (!saveGlobalTheme(uiStorage(), next)) {
      if (!workspacePreferencesIssue?.includes('newer Nodus version')) setWorkspacePreferencesIssue('The theme changed for this session but could not be saved in browser storage.');
    } else if (workspacePreferencesIssue?.includes('browser storage')) {
      setWorkspacePreferencesIssue(null);
    }
  }

  useEffect(() => {
    document.title = status === null ? 'Nodus' : `${status.vault.name} — Nodus`;
    if (status !== null) setVaultPathDraft(status.vault.path);
  }, [status]);

  useEffect(() => {
    if (vaultWorkInFlight) setCommandOpen(false);
  }, [vaultWorkInFlight]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  useEffect(() => {
    const visibility = () => {
      if (document.visibilityState === 'visible') externalCheckActionRef.current();
    };
    const focus = () => {
      if (document.visibilityState === 'visible') externalCheckActionRef.current();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', focus);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', focus);
    };
  }, []);

  useEffect(() => {
    if (typeof EventSource !== 'function') return undefined;
    const source = new EventSource('/api/events');
    const onVaultChanged = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as UiVaultChangeEvent;
        vaultChangeActionRef.current(parsed);
      } catch {
        // Ignore malformed SSE payloads.
      }
    };
    source.addEventListener('vault-changed', onVaultChanged as EventListener);
    return () => {
      source.removeEventListener('vault-changed', onVaultChanged as EventListener);
      source.close();
    };
  }, []);

  async function refreshStatus(quiet = false): Promise<void> {
    const request = vaultRequestRef.current;
    if (!quiet) setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await api.status();
      if (request === vaultRequestRef.current) {
        if ('setupRequired' in next && next.setupRequired) {
          setVaultSetup(next);
          setStatus(null);
        } else {
          setVaultSetup(null);
          setStatus(next);
          const guide = await api.gettingStartedCompleted().catch(() => ({ completed: false }));
          if (request === vaultRequestRef.current) setGettingStartedVisible(!guide.completed);
        }
      }
    } catch (error) {
      if (request === vaultRequestRef.current) setStatusError(messageOf(error));
    } finally {
      if (!quiet && request === vaultRequestRef.current) setStatusLoading(false);
    }
  }

  async function refreshNotes(quiet = false): Promise<void> {
    setPendingTreeRefreshes((count) => count + 2);
    const finishRefresh = () => setPendingTreeRefreshes((count) => count - 1);
    void refreshFolders().finally(finishRefresh);
    const request = vaultRequestRef.current;
    if (!quiet) setNotesLoading(true);
    setNotesError(null);
    try {
      const result = await api.notes();
      if (request === vaultRequestRef.current) {
        setNotes(result.notes);
        setSearchRevision((value) => value + 1);
        if (status?.vault.path) void journalRef.current!.pruneMissing(status.vault.path, recoveryNoteIds(result.notes, activeNoteRef.current, dirtyRef.current)).catch(() => {
          setDraftJournalError('Could not remove recovery records for notes no longer in this vault.');
        });
      }
    } catch (error) {
      if (request === vaultRequestRef.current) setNotesError(messageOf(error));
    } finally {
      finishRefresh();
      if (!quiet && request === vaultRequestRef.current) setNotesLoading(false);
    }
  }

  async function refreshFolders(): Promise<void> {
    const request = vaultRequestRef.current;
    try {
      const result = await api.folders();
      if (request === vaultRequestRef.current) {
        setFolders(result.folders);
        setFolderError(null);
      }
    } catch (error) {
      if (request === vaultRequestRef.current) setFolderError(messageOf(error));
    }
  }

  async function findRecoveryEntries(vaultIdentity: string, note: UiNote): Promise<DraftRecoveryEntry[]> {
    try {
      await journalRef.current!.allowNote(vaultIdentity, note.id);
      const entries = await journalRef.current!.list(vaultIdentity, note.id);
      const pending: DraftRecoveryEntry[] = [];
      for (const entry of entries) {
        if (entry.title === note.title && entry.body === note.body && entry.icon === note.icon) {
          try {
            await journalRef.current!.clearThrough(entry.vaultIdentity, entry.noteId, entry.writerId, entry.revision);
          } catch {
            pending.push(entry);
            setDraftJournalError('The saved note matches a recovery copy, but the browser could not remove that copy yet.');
          }
        } else pending.push(entry);
      }
      if (pending.length === 0) setDraftJournalError(null);
      return pending;
    } catch {
      setDraftJournalError('Browser draft recovery storage is unavailable. Nodus will continue autosaving to the vault, but cannot keep a restart recovery copy.');
      return [];
    }
  }

  async function clearCurrentRecovery(noteId: string, vaultIdentity = status?.vault.path): Promise<void> {
    if (!vaultIdentity) return;
    const revision = draftRevisionRef.current;
    try {
      await journalRef.current!.clearThrough(vaultIdentity, noteId, writerIdRef.current!, revision);
      const recovered = recoveredEntriesRef.current.get(noteId) ?? [];
      for (const entry of recovered) {
        await journalRef.current!.clearThrough(entry.vaultIdentity, entry.noteId, entry.writerId, entry.revision);
      }
      recoveredEntriesRef.current.delete(noteId);
    } catch {
      setDraftJournalError('Could not clear this browser recovery draft. If the note is already saved, an identical copy will be ignored on the next open.');
    }
  }

  async function clearSavedRecovery(vaultIdentity: string | undefined, noteId: string, revision: number): Promise<void> {
    if (!vaultIdentity) return;
    try {
      await journalRef.current!.clearThrough(vaultIdentity, noteId, writerIdRef.current!, revision);
      const recovered = recoveredEntriesRef.current.get(noteId) ?? [];
      for (const entry of recovered) {
        await journalRef.current!.clearThrough(entry.vaultIdentity, entry.noteId, entry.writerId, entry.revision);
      }
      recoveredEntriesRef.current.delete(noteId);
      setDraftJournalError(null);
    } catch {
      setDraftJournalError('The note was saved, but its browser recovery copy could not be cleared. Nodus will ignore it if the saved Markdown matches.');
    }
  }

  async function applyVault(nextStatus: UiVaultStatus): Promise<void> {
    const previousNote = activeNoteRef.current;
    const previousVault = status?.vault.path;
    if (dirtyRef.current && previousNote !== null) await clearCurrentRecovery(previousNote.id, previousVault);
    vaultRequestRef.current += 1;
    noteRequestRef.current += 1;
    draftRevisionRef.current += 1;
    setStatus(nextStatus);
    const guide = await api.gettingStartedCompleted().catch(() => ({ completed: false }));
    setGettingStartedVisible(!guide.completed);
    setVaultSetup(null);
    setVaultSetupError(null);
    setVaultPathDraft(nextStatus.vault.path);
    setQuery('');
    setOpenSearchPanel(null);
    setSettingsFocusSection(null);
    setAutomationsRequest(0);
    setActiveNote(null);
    baseNoteRef.current = null;
    setNoteConflict(null);
    setExternalChange(null);
    setExternalCheckError(null);
    setExternalCompareOpen(false);
    setSelectedNoteId(null);
    setNoteLoading(false);
    setDraftTitle('');
    setDraftBody('');
    setDraftIcon(null);
    setDraftBaseHash('');
    setIconTouched(false);
    setDirty(false);
    setSaveState('idle');
    setEditorError(null);
    setRecoveryEntries([]);
    setRecoveryDiskHash('');
    setRecoveryError(null);
    setModal(null);
    setModalError(null);
    setCommandOpen(false);
    setSelectedProject(null);
    setView('notes');
    setSidebarOpen(false);
    await Promise.all([refreshNotes(), refreshDatabases()]);
  }

  function beginVaultSwitch(): boolean {
    if (
      saveInFlightRef.current ||
      tagMutationInFlightRef.current ||
      propertyMutationInFlightRef.current ||
      createInFlightRef.current ||
      folderMutationInFlightRef.current ||
      noteMutationInFlightRef.current ||
      modal !== null ||
      vaultWorkInFlight
    ) {
      setStatusError('Wait for current vault work to finish before switching vaults.');
      return false;
    }
    if (dirtyRef.current && !window.confirm('Discard unsaved changes and switch vault?')) return false;
    vaultRequestRef.current += 1;
    noteRequestRef.current += 1;
    setNoteLoading(false);
    setCommandOpen(false);
    setVaultSwitching(true);
    return true;
  }

  async function refreshCurrentVaultAfterCanceledSwitch(refreshVaultStatus = true): Promise<void> {
    const shouldReloadSelected = activeNoteRef.current === null && selectedNoteId !== null;
    await Promise.all([
      ...(refreshVaultStatus ? [refreshStatus()] : []),
      refreshNotes(),
      refreshDatabases(),
    ]);
    if (shouldReloadSelected && selectedNoteId !== null) {
      await openNoteById(selectedNoteId, false);
    }
  }

  /** Palette navigation into a Settings section (backup/import/export and agent access live there). */
  function openSettingsSection(section: 'backup' | 'agents'): void {
    setSettingsFocusSection(section);
    setView('settings');
  }

  /** Breadcrumb navigation returns to All Notes, never to a free-text search. */
  function navigateFromBreadcrumb(storagePath: string | null): void {
    folderNavigationSequenceRef.current += 1;
    const patch = breadcrumbNavigationPatch(storagePath, folderNavigationSequenceRef.current);
    const command: FolderNavigationCommand = { path: patch.folderPath, sequence: patch.sequence };
    const reveal = planBreadcrumbReveal(desktop, focusMode, patch.folderPath !== null);
    if (reveal.exitFocus) setFocusMode(false);
    setView('notes');
    setQuery(patch.query);
    setNoteFilters(patch.noteFilters);
    setFilterLogic(patch.filterLogic);
    setFolderNavigation((current) => reduceFolderNavigation(current, { type: 'navigate', command }));
    if (reveal.reveal === 'expand-sidebar') setSidebarCollapsed(false);
    else if (reveal.reveal === 'open-drawer') setSidebarOpen(true);
  }

  /** Consume a breadcrumb command so it cannot override later note selection. */
  function handleFolderNavigation(sequence: number): void {
    setFolderNavigation((current) => reduceFolderNavigation(current, { type: 'acknowledge', sequence }));
  }

  /** Palette entry for the sidebar search panels: reveal the sidebar first. */
  function openSearchPanelFromCommand(panel: 'filters' | 'library'): void {
    if (focusMode) setFocusMode(false);
    setSidebarCollapsed(false);
    if (!desktop) setSidebarOpen(true);
    setOpenSearchPanel(panel);
  }

  /** Focus mode hides the sidebar; keep its toggle consistent with the editor button. */
  function toggleFocusModeFromCommand(): void {
    if (!desktop && !focusMode) return;
    if (!focusMode) setOpenSearchPanel(null);
    setFocusMode(!focusMode);
  }

  async function chooseVault(): Promise<void> {
    if (vaultSwitching || !beginVaultSwitch()) return;

    setPickingVault(true);
    setStatusError(null);
    try {
      const result = await api.pickVault();
      if (result.canceled) {
        await refreshCurrentVaultAfterCanceledSwitch();
        return;
      }
      await applyVault(result.status);
    } catch (error) {
      setStatusError(messageOf(error));
      await refreshCurrentVaultAfterCanceledSwitch(false);
    } finally {
      setPickingVault(false);
      setVaultSwitching(false);
    }
  }

  async function openVaultPath(): Promise<void> {
    const nextPath = vaultPathDraft.trim();
    if (nextPath === '' || vaultSwitching || !beginVaultSwitch()) return;

    setOpeningVault(true);
    setStatusError(null);
    try {
      await applyVault(await api.openVault({ path: nextPath }));
    } catch (error) {
      setStatusError(messageOf(error));
      await refreshCurrentVaultAfterCanceledSwitch(false);
    } finally {
      setOpeningVault(false);
      setVaultSwitching(false);
    }
  }

  async function finishFirstRun(open: () => Promise<UiVaultStatus | null>): Promise<void> {
    if (firstRunInFlightRef.current || vaultSwitching || pickingVault || openingVault) return;
    firstRunInFlightRef.current = true;
    setVaultSetupError(null);
    setStatusError(null);
    setVaultSwitching(true);
    setOpeningVault(true);
    try {
      const next = await open();
      if (next !== null) await applyVault(next);
    } catch (error) {
      setVaultSetupError(messageOf(error));
    } finally {
      firstRunInFlightRef.current = false;
      setVaultSwitching(false);
      setPickingVault(false);
      setOpeningVault(false);
    }
  }

  function createFirstVault(seedDemo: boolean): void {
    void finishFirstRun(() => api.createDefaultVault({ seedDemo }));
  }

  function pickFirstVault(seedDemo: boolean): void {
    void finishFirstRun(async () => {
      const result = await api.pickVault({ seedDemo });
      if (result.canceled) return null;
      return result.status;
    });
  }

  function openFirstVault(path: string, seedDemo: boolean): void {
    void finishFirstRun(() => api.openVault({ path, seedDemo }));
  }

  async function refreshDatabases(quiet = false): Promise<void> {
    const request = vaultRequestRef.current;
    if (!quiet) setDatabasesLoading(true);
    setDatabasesError(null);
    try {
      const result = await api.databases();
      if (request === vaultRequestRef.current) setDatabases(result.databases);
    } catch (error) {
      if (request === vaultRequestRef.current) setDatabasesError(messageOf(error));
    } finally {
      if (!quiet && request === vaultRequestRef.current) setDatabasesLoading(false);
    }
  }

  async function refreshHtmlDocuments(): Promise<void> {
    if (typeof api.htmlDocuments !== 'function') return;
    const request = vaultRequestRef.current;
    try {
      const result = await api.htmlDocuments();
      if (request === vaultRequestRef.current) setHtmlDocuments(result.documents);
    } catch {
      // Keep the current list if a background HTML document scan fails.
    }
  }

  async function openNoteById(id: string, confirmDiscard = true, targetLine?: number): Promise<void> {
    if (confirmDiscard && dirty) {
      const proceed = window.confirm('Discard unsaved changes and open another note?');
      if (!proceed) return;
      if (activeNote !== null) await clearCurrentRecovery(activeNote.id);
    }

    const request = ++noteRequestRef.current;
    draftRevisionRef.current += 1;
    setTaskNavigation((current) => targetLine === undefined ? null : { noteId: id, line: targetLine, sequence: (current?.sequence ?? 0) + 1 });
    setView('notes');
    setFolderNavigation((current) => reduceFolderNavigation(current, { type: 'note-opened' }));
    setSelectedNoteId(id);
    setNoteLoading(true);
    setEditorError(null);
    setRecoveryEntries([]);
    setRecoveryError(null);
    setNoteConflict(null);
    setExternalChange(null);
    setExternalCheckError(null);
    setExternalCompareOpen(false);
    setSidebarOpen(false);
    try {
      const { note } = await api.note(id);
      if (request !== noteRequestRef.current) return;
      const vaultIdentity = status?.vault.path;
      const recovered = vaultIdentity ? await findRecoveryEntries(vaultIdentity, note) : [];
      if (request !== noteRequestRef.current) return;
      setActiveNote(note);
      baseNoteRef.current = note;
      setDraftTitle(note.title);
      setDraftBody(note.body);
      setDraftIcon(note.icon);
      setDraftBaseHash(note.contentHash);
      setIconTouched(false);
      setDirty(false);
      setSaveState('idle');
      setRecoveryDiskHash(note.contentHash);
      setRecoveryEntries(recovered);
      rememberRecentNote(note);
    } catch (error) {
      if (request !== noteRequestRef.current) return;
      setActiveNote(null);
      setEditorError(messageOf(error));
    } finally {
      if (request === noteRequestRef.current) setNoteLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    const vaultRequest = vaultRequestRef.current;
    const request = ++noteRequestRef.current;
    async function load() {
      setNotesLoading(true);
      setDatabasesLoading(true);
      setStatusLoading(true);
      let bootstrap;
      try {
        bootstrap = await api.status();
      } catch (error) {
        if (!cancelled && vaultRequest === vaultRequestRef.current) {
          setStatusError(messageOf(error));
          setStatusLoading(false);
          setNotesLoading(false);
          setDatabasesLoading(false);
        }
        return;
      }
      if (cancelled || vaultRequest !== vaultRequestRef.current) return;

      if ('setupRequired' in bootstrap && bootstrap.setupRequired) {
        setStatus(null);
        setStatusError(null);
        setVaultSetup(bootstrap);
        setVaultSetupError(null);
        setStatusLoading(false);
        setNotesLoading(false);
        setDatabasesLoading(false);
        return;
      }

      const currentStatus: UiVaultStatus = bootstrap;
      setStatus(currentStatus);
      setVaultSetup(null);
      setStatusError(null);

      const [notesResult, databasesResult, foldersResult, htmlDocumentsResult] = await Promise.allSettled([
        api.notes(),
        api.databases(),
        api.folders(),
        typeof api.htmlDocuments === 'function' ? api.htmlDocuments() : Promise.resolve({ documents: [] }),
      ]);
      const guide = await api.gettingStartedCompleted().catch(() => ({ completed: false }));
      if (!cancelled && vaultRequest === vaultRequestRef.current) setGettingStartedVisible(!guide.completed);
      if (cancelled || vaultRequest !== vaultRequestRef.current) return;

      setWorkspaceDocument(null);
      setHtmlDocuments(htmlDocumentsResult.status === 'fulfilled' ? htmlDocumentsResult.value.documents : []);

      if (foldersResult.status === 'fulfilled') {
        setFolders(foldersResult.value.folders);
        setFolderError(null);
      } else {
        setFolderError(messageOf(foldersResult.reason));
      }

      setStatusLoading(false);

      if (notesResult.status === 'fulfilled') {
        setNotes(notesResult.value.notes);
        setNotesError(null);
        void journalRef.current!.pruneMissing(currentStatus.vault.path, recoveryNoteIds(notesResult.value.notes, activeNoteRef.current, dirtyRef.current)).catch(() => {
          setDraftJournalError('Could not remove recovery records for notes no longer in this vault.');
        });
        const first = notesResult.value.notes[0];
        if (first !== undefined && request === noteRequestRef.current) {
          setSelectedNoteId(first.id);
          setNoteLoading(true);
          try {
            const result = await api.note(first.id);
            const recovered = await findRecoveryEntries(currentStatus.vault.path, result.note);
            if (!cancelled && vaultRequest === vaultRequestRef.current && request === noteRequestRef.current) {
              setActiveNote(result.note);
              baseNoteRef.current = result.note;
              setDraftTitle(result.note.title);
              setDraftBody(result.note.body);
              setDraftIcon(result.note.icon);
              setDraftBaseHash(result.note.contentHash);
              setIconTouched(false);
              setDirty(false);
              setSaveState('idle');
              setRecoveryDiskHash(result.note.contentHash);
              setRecoveryEntries(recovered);
              rememberRecentNote(result.note);
            }
          } catch (error) {
            if (!cancelled && vaultRequest === vaultRequestRef.current && request === noteRequestRef.current) {
              setEditorError(messageOf(error));
            }
          } finally {
            if (!cancelled && vaultRequest === vaultRequestRef.current && request === noteRequestRef.current) {
              setNoteLoading(false);
            }
          }
        } else if (request === noteRequestRef.current) {
          setNoteLoading(false);
        }
      } else {
        setNotesError(messageOf(notesResult.reason));
        if (request === noteRequestRef.current) setNoteLoading(false);
      }
      if (vaultRequest === vaultRequestRef.current) setNotesLoading(false);

      if (vaultRequest === vaultRequestRef.current) {
        if (databasesResult.status === 'fulfilled') {
          setDatabases(databasesResult.value.databases);
          setDatabasesError(null);
        } else {
          setDatabasesError(messageOf(databasesResult.reason));
        }
      }
      if (vaultRequest === vaultRequestRef.current) setDatabasesLoading(false);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const { results: searchResults, searching, error: searchError, retry: retrySearch, metadataIssueCount, catalogIssue } = useNoteSearch(
    query, status?.vault.path ?? '', searchRevision, status !== null && !vaultSwitching && !vaultWorkInFlight, noteFilters, filterLogic,
  );

  useEffect(() => {
    const identity = status?.vault.path ?? null;
    if (filterVaultRef.current !== identity) {
      setNoteFilters([]);
      setFilterLogic('and');
    }
    filterVaultRef.current = identity;
  }, [status?.vault.path]);

  const resolvedRecentNotes = resolveRecentNotes(recentEntries, notes);
  const projects = extractProjectNames(notes);
  const activeProject = selectedProject !== null && projects.includes(selectedProject)
    ? selectedProject
    : (projects[0] ?? selectedProject);

  useEffect(() => {
    const vaultKey = status?.vault.path ?? '';
    const storage = uiStorage();
    if (vaultKey === '' || storage === null) {
      setRecentEntries([]);
      return;
    }
    setRecentEntries(resolveRecentNotes(readRecentNotes(storage, vaultKey), notes));
  }, [status?.vault.path, notes]);

  function rememberRecentNote(note: UiNote): void {
    const vaultKey = status?.vault.path ?? '';
    const storage = uiStorage();
    if (vaultKey === '' || storage === null) return;
    const next = recordRecentNote(storage, vaultKey, { id: note.id, title: note.title, path: note.path });
    setRecentEntries(resolveRecentNotes(next, notes));
  }

  useEffect(() => {
    if (databases.length === 0) {
      setSelectedDatabaseId(null);
      return;
    }
    if (
      selectedDatabaseId === null ||
      !databases.some((database) => database.id === selectedDatabaseId)
    ) {
      setSelectedDatabaseId(databases[0]?.id ?? null);
    }
  }, [databases, selectedDatabaseId]);

  async function createNote(folder?: string): Promise<void> {
    if (vaultSwitching || vaultWorkInFlight || folderMutationInFlightRef.current || createInFlightRef.current) return;
    if (dirty) {
      const proceed = window.confirm('Discard unsaved changes and create a new note?');
      if (!proceed) return;
    }

    const request = ++noteRequestRef.current;
    draftRevisionRef.current += 1;
    createInFlightRef.current = true;
    setCreating(true);
    setNotesError(null);
    try {
      const { note } = await api.createNote({ title: 'Untitled note', ...(folder === undefined ? {} : { folder }) });
      if (activeNote !== null && dirty) await clearCurrentRecovery(activeNote.id);
      setView('notes');
      setQuery('');
      setSidebarOpen(false);
      await refreshNotes(true);
      if (request !== noteRequestRef.current) return;
      setNoteLoading(false);
      setSelectedNoteId(note.id);
      setActiveNote(note);
      baseNoteRef.current = note;
      setDraftTitle(note.title);
      setDraftBody(note.body);
      setDraftIcon(note.icon);
      setDraftBaseHash(note.contentHash);
      setIconTouched(false);
      setDirty(false);
      setSaveState('saved');
      setEditorError(null);
      setRecoveryEntries([]);
      setRecoveryDiskHash(note.contentHash);
      rememberRecentNote(note);
    } catch (error) {
      setNotesError(messageOf(error));
    } finally {
      createInFlightRef.current = false;
      setCreating(false);
    }
  }

  async function loadConflict(id: string, baseHash: string, baseNote: UiNote | null, fallbackDraft: { title: string; body: string; icon: string | null; revision: number }): Promise<void> {
    const request = noteRequestRef.current;
    const vaultRequest = vaultRequestRef.current;
    const vaultIdentity = status?.vault.path ?? '';
    const draft = draftValuesRef.current;
    const conflictDraft = { ...fallbackDraft, ...draft };
    setExternalChange(null);
    setExternalCheckError(null);
    setNoteConflict({ vaultIdentity, noteId: id, baseHash, baseNote, diskNote: null, draft: conflictDraft, deleted: false, loading: true, error: null });
    try {
      const { note } = await api.note(id);
      if (request !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== id || status?.vault.path !== vaultIdentity) return;
      setNoteConflict({ vaultIdentity, noteId: id, baseHash, baseNote, diskNote: note, draft: { ...draftValuesRef.current }, deleted: false, loading: false, error: null });
    } catch (error) {
      if (request !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== id || status?.vault.path !== vaultIdentity) return;
      if (error instanceof ApiError && error.status === 404) {
        setNoteConflict({ vaultIdentity, noteId: id, baseHash, baseNote, diskNote: null, draft: { ...draftValuesRef.current }, deleted: true, loading: false, error: null });
      } else {
        setNoteConflict({ vaultIdentity, noteId: id, baseHash, baseNote, diskNote: null, draft: { ...draftValuesRef.current }, deleted: false, loading: false, error: `Could not load the latest disk version: ${messageOf(error)}` });
      }
    }
  }

  async function saveNote(resolution?: { conflict: NoteConflict; useDiskHash: string }): Promise<void> {
    if (vaultSwitching || folderMutationInFlightRef.current || tagMutationInFlightRef.current || propertyMutationInFlightRef.current || activeNote === null || noteLoading || !dirty || saveState === 'saving' || saveInFlightRef.current) return;
    if (noteConflictRef.current?.noteId === activeNote.id && resolution === undefined) return;
    if (resolution && (resolution.conflict.vaultIdentity !== status?.vault.path || resolution.conflict.noteId !== activeNote.id || resolution.conflict.diskNote?.contentHash !== resolution.useDiskHash)) return;
    const knownExternal = externalChangeRef.current;
    if (!resolution && knownExternal?.id === activeNote.id && status?.vault.path) {
      setExternalChange(null);
      setNoteConflict({
        vaultIdentity: status.vault.path,
        noteId: activeNote.id,
        baseHash: draftBaseHash || activeNote.contentHash,
        baseNote: baseNoteRef.current,
        diskNote: knownExternal,
        draft: { title: draftTitle, body: draftBody, icon: draftIcon, revision: draftRevisionRef.current },
        deleted: false,
        loading: false,
        error: null,
      });
      return;
    }
    const savedNoteId = activeNote.id;
    const savedRequest = noteRequestRef.current;
    const savedRevision = resolution?.conflict.draft.revision ?? draftRevisionRef.current;
    const savedVaultIdentity = status?.vault.path;
    const snapshot = resolution?.conflict.draft ?? { title: draftTitle, body: draftBody, icon: draftIcon, revision: savedRevision };
    const baseHash = resolution?.useDiskHash ?? (draftBaseHash || activeNote.contentHash);
    saveInFlightRef.current = true;
    setSaveState('saving');
    setEditorError(null);
    try {
      const { note } = await api.saveNote(activeNote.id, {
        title: snapshot.title,
        body: snapshot.body,
        baseHash,
        ...(resolution || iconTouched ? { icon: snapshot.icon } : {}),
      });
      await clearSavedRecovery(savedVaultIdentity, savedNoteId, savedRevision);
      if (savedRequest !== noteRequestRef.current) return;
      const disposition = saveResultDisposition(
        savedNoteId,
        activeNoteRef.current?.id ?? null,
        savedRevision,
        draftRevisionRef.current,
      );
      if (disposition === 'ignore') return;
      setActiveNote(note);
      baseNoteRef.current = note;
      setNoteConflict(null);
      setExternalChange(null);
      setDraftBaseHash(note.contentHash);
      if (disposition === 'replace-draft') {
        setDraftTitle(note.title);
        setDraftBody(note.body);
        setDraftIcon(note.icon);
        setIconTouched(false);
        setDirty(false);
        setSaveState('saved');
      } else {
        // The request saved its snapshot; edits made while it was pending stay
        // in the draft and can be saved against the returned content hash.
        setDirty(true);
        setSaveState('idle');
      }
      await refreshNotes(true);
      setBacklinksRevision((value) => value + 1);
      void refreshStatus();
    } catch (error) {
      if (savedRequest !== noteRequestRef.current || activeNoteRef.current?.id !== savedNoteId) return;
      setSaveState('error');
      if ((error instanceof ApiError && error.code === 'STALE_WRITE') || (error instanceof ApiError && error.status === 404)) {
        await loadConflict(savedNoteId, baseHash, baseNoteRef.current, snapshot);
        setEditorError(null);
      } else {
        if (resolution && noteConflictRef.current?.noteId === savedNoteId) {
          setNoteConflict({ ...resolution.conflict, loading: false, error: messageOf(error) });
        }
        setEditorError(messageOf(error));
      }
    } finally {
      saveInFlightRef.current = false;
      // A timer for a newer note may have fired while this request was pending.
      // Wake the effect even when this response no longer belongs to the editor.
      setSaveCompletion((value) => value + 1);
    }
  }

  async function mutateActiveNoteTags(operation: TagOperation): Promise<void> {
    const current = activeNoteRef.current;
    const vaultIdentity = status?.vault.path;
    if (!current || !vaultIdentity) throw new Error('Open a note before changing its tags.');
    if (vaultSwitching || noteLoading || dirtyRef.current || saveInFlightRef.current || saveState === 'saving') {
      throw new Error('Save the note draft before changing tags. The tag change was not sent.');
    }
    if (noteConflictRef.current?.noteId === current.id) throw new Error('Resolve the note conflict before changing tags.');
    if (externalChangeRef.current?.id === current.id) throw new Error('Reload or compare the external note change before changing tags.');
    if (propertyMutationInFlightRef.current) throw new Error('A property change is already being saved.');
    if (tagMutationInFlightRef.current) throw new Error('A tag change is already being saved.');

    const noteRequest = noteRequestRef.current;
    const vaultRequest = vaultRequestRef.current;
    tagMutationInFlightRef.current = true;
    setTagMutationBusy(true);
    try {
      const { note } = await api.updateNoteTags(current.id, { baseHash: current.contentHash, operation });
      if (noteRequest !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== current.id || status?.vault.path !== vaultIdentity) return;
      setActiveNote(note);
      baseNoteRef.current = note;
      // If typing began during the request, its title/body stay local while
      // the draft advances to the tag write's returned revision.
      setDraftBaseHash(note.contentHash);
      setNotes((items) => items.map((item) => item.id === note.id
        ? { ...item, title: note.title, path: note.path, updatedAt: note.updatedAt, aliases: note.aliases, icon: note.icon }
        : item));
      setSearchRevision((revision) => revision + 1);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'STALE_WRITE') void checkActiveNoteForExternalChange(true);
      throw error;
    } finally {
      tagMutationInFlightRef.current = false;
      setTagMutationBusy(false);
    }
  }

  async function mutateActiveNoteProperty(propertyId: string, value?: NotePropertyValue): Promise<UiNote> {
    const current = activeNoteRef.current;
    const vaultIdentity = status?.vault.path;
    if (!current || !vaultIdentity) throw new Error('Open a note before changing its properties.');
    if (vaultSwitching || noteLoading || dirtyRef.current || saveInFlightRef.current || saveState === 'saving') {
      throw new Error('Save the note draft before changing properties. The property change was not sent.');
    }
    if (noteConflictRef.current?.noteId === current.id) throw new Error('Resolve the note conflict before changing properties.');
    if (externalChangeRef.current?.id === current.id) throw new Error('Reload or compare the external note change before changing properties.');
    if (tagMutationInFlightRef.current || propertyMutationInFlightRef.current) throw new Error('Wait for the current metadata change to finish.');

    const noteRequest = noteRequestRef.current;
    const vaultRequest = vaultRequestRef.current;
    propertyMutationInFlightRef.current = true;
    setPropertyMutationBusy(true);
    try {
      const result = value === undefined
        ? await api.setGeneralNoteProperty(current.id, propertyId, { baseHash: current.contentHash, unset: true })
        : await api.setGeneralNoteProperty(current.id, propertyId, { baseHash: current.contentHash, value });
      const updated = result.note;
      if (noteRequest !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== current.id || status?.vault.path !== vaultIdentity) return updated;
      setActiveNote(updated);
      baseNoteRef.current = updated;
      // Preserve any title/body draft typed while the conditional property write was pending.
      setDraftBaseHash(updated.contentHash);
      setNotes((items) => items.map((item) => item.id === updated.id
        ? { ...item, title: updated.title, path: updated.path, updatedAt: updated.updatedAt, aliases: updated.aliases, icon: updated.icon }
        : item));
      setSearchRevision((revision) => revision + 1);
      return updated;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'STALE_WRITE') void checkActiveNoteForExternalChange(true);
      throw error;
    } finally {
      propertyMutationInFlightRef.current = false;
      setPropertyMutationBusy(false);
      setSaveCompletion((revision) => revision + 1);
    }
  }

  const autosavePaused = shouldPauseAutosave(status?.sync?.status);

  useEffect(() => {
    if (autosavePaused || !dirty || propertyMutationBusy || tagMutationBusy || noteLoading || activeNote === null || saveState !== 'idle' || noteConflict?.noteId === activeNote.id) return undefined;
    return scheduleAutosave(() => void saveNote());
  }, [autosavePaused, activeNote, dirty, tagMutationBusy, propertyMutationBusy, draftBody, draftIcon, draftTitle, iconTouched, noteLoading, noteConflict, saveCompletion, saveState, draftBaseHash]);

  async function retryConflictRead(): Promise<void> {
    const conflict = noteConflictRef.current;
    if (!conflict || activeNoteRef.current?.id !== conflict.noteId || status?.vault.path !== conflict.vaultIdentity) return;
    await loadConflict(conflict.noteId, conflict.baseHash, conflict.baseNote, conflict.draft);
  }

  async function checkActiveNoteForExternalChange(force = false): Promise<void> {
    const current = activeNoteRef.current;
    const vaultIdentity = status?.vault.path;
    if (!current || !vaultIdentity || noteLoading || vaultSwitching || vaultWorkInFlight || saveInFlightRef.current || noteConflictRef.current) return;
    const now = Date.now();
    if (!force && lastExternalCheckRef.current.noteId === current.id && now - lastExternalCheckRef.current.timestamp < 900) return;
    if (externalCheckInFlightRef.current) return;
    lastExternalCheckRef.current = { noteId: current.id, timestamp: now };
    externalCheckInFlightRef.current = true;
    const request = noteRequestRef.current;
    const vaultRequest = vaultRequestRef.current;
    try {
      const { note: latest } = await api.note(current.id);
      if (request !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== current.id || activeNoteRef.current.contentHash !== current.contentHash || status?.vault.path !== vaultIdentity || noteConflictRef.current) return;
      if (latest.contentHash === current.contentHash) {
        setExternalCheckError(null);
        return;
      }
      setExternalCheckError(null);
      if (dirtyRef.current) {
        setExternalChange(null);
        setNoteConflict({
          vaultIdentity,
          noteId: current.id,
          baseHash: draftBaseHash || current.contentHash,
          baseNote: baseNoteRef.current,
          diskNote: latest,
          draft: { ...draftValuesRef.current },
          deleted: false,
          loading: false,
          error: null,
        });
      } else {
        setExternalChange(latest);
      }
    } catch (error) {
      if (request === noteRequestRef.current && vaultRequest === vaultRequestRef.current && activeNoteRef.current?.id === current.id && activeNoteRef.current.contentHash === current.contentHash && !noteConflictRef.current) {
        setExternalCheckError(`Could not check this note for external changes: ${messageOf(error)}`);
      }
    } finally {
      externalCheckInFlightRef.current = false;
    }
  }
  externalCheckActionRef.current = () => { void checkActiveNoteForExternalChange(); };
  vaultChangeActionRef.current = (event) => {
    if (vaultSwitching || vaultWorkInFlight) return;
    if (event.vaultPath !== null && status?.vault.path && event.vaultPath !== status.vault.path) return;
    const scopes = new Set(event.scopes);
    const all = scopes.has('all');
    const needsNotes = all || scopes.has('notes');
    const needsDatabases = all || scopes.has('databases');
    const needsHtml = all || scopes.has('htmlDocuments');
    if (needsNotes) {
      void refreshNotes(true);
      void checkActiveNoteForExternalChange(true);
      setBacklinksRevision((value) => value + 1);
      setSearchRevision((value) => value + 1);
      window.dispatchEvent(new Event('nodus:quick-capture'));
    }
    if (needsDatabases) {
      void refreshDatabases(true);
    }
    if (needsNotes || needsDatabases) {
      void refreshStatus(true);
      window.dispatchEvent(new CustomEvent('nodus:data-changed', {
        detail: { kind: all || needsDatabases ? 'all' : 'rows' },
      }));
      window.dispatchEvent(new CustomEvent('nodus:vault-changed', { detail: event }));
    }
    if (needsHtml) {
      void refreshHtmlDocuments();
      setDocumentRevision((value) => value + 1);
    }
  };

  async function reloadExternalChange(): Promise<void> {
    const notice = externalChangeRef.current;
    const current = activeNoteRef.current;
    const vaultIdentity = status?.vault.path;
    if (!notice || !current || current.id !== notice.id || !vaultIdentity || externalReloadBusy) return;
    const request = noteRequestRef.current;
    const vaultRequest = vaultRequestRef.current;
    setExternalReloadBusy(true);
    setExternalCheckError(null);
    try {
      const { note } = await api.note(current.id);
      if (request !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== current.id || status?.vault.path !== vaultIdentity) return;
      if (noteConflictRef.current) return;
      if (dirtyRef.current) {
        setNoteConflict({
          vaultIdentity,
          noteId: current.id,
          baseHash: draftBaseHash || current.contentHash,
          baseNote: baseNoteRef.current,
          diskNote: note,
          draft: { ...draftValuesRef.current },
          deleted: false,
          loading: false,
          error: null,
        });
        setExternalChange(null);
        setExternalCheckError(null);
        setExternalCompareOpen(false);
        return;
      }
      draftRevisionRef.current += 1;
      setActiveNote(note);
      baseNoteRef.current = note;
      setDraftTitle(note.title);
      setDraftBody(note.body);
      setDraftIcon(note.icon);
      setDraftBaseHash(note.contentHash);
      setIconTouched(false);
      setDirty(false);
      setSaveState('saved');
      setEditorError(null);
      setExternalChange(null);
      setExternalCheckError(null);
      setExternalCompareOpen(false);
      setBacklinksRevision((value) => value + 1);
      await refreshNotes(true);
      window.setTimeout(() => document.getElementById('note-title')?.focus(), 0);
    } catch (error) {
      if (request === noteRequestRef.current && activeNoteRef.current?.id === current.id && status?.vault.path === vaultIdentity) {
        setExternalCheckError(`Could not reload this note: ${messageOf(error)}`);
      }
    } finally {
      setExternalReloadBusy(false);
    }
  }

  async function useDiskConflictVersion(): Promise<void> {
    const conflict = noteConflictRef.current;
    const disk = conflict?.diskNote;
    if (!conflict || !disk || activeNoteRef.current?.id !== conflict.noteId || status?.vault.path !== conflict.vaultIdentity || conflictBusy) return;
    setConflictBusy(true);
    const revision = draftRevisionRef.current + 1;
    draftRevisionRef.current = revision;
    setActiveNote(disk);
    baseNoteRef.current = disk;
    setDraftTitle(disk.title);
    setDraftBody(disk.body);
    setDraftIcon(disk.icon);
    setDraftBaseHash(disk.contentHash);
    setIconTouched(false);
    setDirty(false);
    setSaveState('saved');
    setEditorError(null);
    setNoteConflict(null);
    setRecoveryEntries([]);
    await clearSavedRecovery(conflict.vaultIdentity, conflict.noteId, revision);
    await refreshNotes(true);
    setBacklinksRevision((value) => value + 1);
    setConflictBusy(false);
  }

  async function saveConflictAsSeparateNote(): Promise<void> {
    const conflict = noteConflictRef.current;
    const current = activeNoteRef.current;
    if (!conflict || !current || current.id !== conflict.noteId || status?.vault.path !== conflict.vaultIdentity || conflictBusy) return;
    const noteRequest = noteRequestRef.current;
    const vaultRequest = vaultRequestRef.current;
    setConflictBusy(true);
    setEditorError(null);
    try {
      const folder = current.path.includes('/') ? current.path.slice(0, current.path.lastIndexOf('/')) : '';
      const title = `${(conflict.draft.title || current.title).slice(0, 180)} (draft copy)`;
      const { note } = await api.createNote({
        title,
        folder,
        body: conflict.draft.body,
        icon: conflict.draft.icon,
      });
      if (noteRequest !== noteRequestRef.current || vaultRequest !== vaultRequestRef.current || activeNoteRef.current?.id !== conflict.noteId || status?.vault.path !== conflict.vaultIdentity) {
        setNotesError('The draft copy was created, but the active note changed. Its recovery copy was retained.');
        await refreshNotes(true);
        return;
      }
      await clearSavedRecovery(conflict.vaultIdentity, conflict.noteId, conflict.draft.revision);
      draftRevisionRef.current += 1;
      setActiveNote(note);
      baseNoteRef.current = note;
      setSelectedNoteId(note.id);
      setDraftTitle(note.title);
      setDraftBody(note.body);
      setDraftIcon(note.icon);
      setDraftBaseHash(note.contentHash);
      setIconTouched(false);
      setDirty(false);
      setSaveState('saved');
      setNoteConflict(null);
      setRecoveryEntries([]);
      await refreshNotes(true);
      setBacklinksRevision((value) => value + 1);
      void refreshStatus();
    } catch (error) {
      if (noteRequest === noteRequestRef.current && activeNoteRef.current?.id === conflict.noteId) {
        setNoteConflict({ ...conflict, loading: false, error: `Could not create the separate draft note: ${messageOf(error)}` });
      }
    } finally {
      setConflictBusy(false);
    }
  }

  async function confirmConflictOverwrite(): Promise<void> {
    const conflict = noteConflictRef.current;
    if (!conflict?.diskNote || conflictBusy || status?.vault.path !== conflict.vaultIdentity || activeNoteRef.current?.id !== conflict.noteId) return;
    setConflictBusy(true);
    try {
      await saveNote({ conflict, useDiskHash: conflict.diskNote.contentHash });
    } finally {
      setConflictBusy(false);
    }
  }

  useEffect(() => {
    if (!dirty || noteLoading || activeNote === null || status?.vault.path === undefined) return;
    const entry: DraftRecoveryEntry = {
      vaultIdentity: status.vault.path,
      noteId: activeNote.id,
      writerId: writerIdRef.current!,
      revision: draftRevisionRef.current,
      title: draftTitle,
      body: draftBody,
      icon: draftIcon,
      iconTouched,
      baseHash: draftBaseHash || activeNote.contentHash,
      updatedAt: new Date().toISOString(),
    };
    let current = true;
    void journalRef.current!.write(entry).then(() => {
      if (current && activeNoteRef.current?.id === entry.noteId) setDraftJournalError(null);
    }).catch(() => {
      if (current && activeNoteRef.current?.id === entry.noteId) {
        setDraftJournalError('Could not save a browser recovery copy. Nodus will continue autosaving to the vault.');
      }
    });
    return () => { current = false; };
  }, [activeNote, dirty, draftBody, draftIcon, draftTitle, iconTouched, noteLoading, status?.vault.path, draftBaseHash]);

  async function recoverDraft(entry: DraftRecoveryEntry): Promise<void> {
    const vaultIdentity = status?.vault.path;
    if (!vaultIdentity || vaultIdentity !== entry.vaultIdentity || activeNote?.id !== entry.noteId) return;
    setRecoveryBusy(true);
    setRecoveryError(null);
    const revision = draftRevisionRef.current + 1;
    draftRevisionRef.current = revision;
    const recovered: DraftRecoveryEntry = {
      ...entry,
      writerId: writerIdRef.current!,
      revision,
      updatedAt: new Date().toISOString(),
    };
    try {
      await journalRef.current!.adopt(entry, recovered);
    } catch {
      setRecoveryError('The draft was loaded, but its recovery record could not be updated. Keep this page open until it saves.');
      setDraftJournalError('Could not update the browser recovery copy.');
    }
    recoveredEntriesRef.current.set(entry.noteId, [
      ...(recoveredEntriesRef.current.get(entry.noteId) ?? []), entry,
    ]);
    setDraftTitle(entry.title);
    setDraftBody(entry.body);
    setDraftIcon(entry.icon);
    baseNoteRef.current = entry.baseHash === activeNote.contentHash ? activeNote : null;
    setDraftBaseHash(entry.baseHash);
    setIconTouched(entry.iconTouched);
    setDirty(true);
    setSaveState('idle');
    setRecoveryEntries((entries) => entries.filter((candidate) => candidate.writerId !== entry.writerId || candidate.revision !== entry.revision));
    setRecoveryBusy(false);
  }

  async function discardRecovery(entry: DraftRecoveryEntry): Promise<void> {
    setRecoveryBusy(true);
    setRecoveryError(null);
    try {
      await journalRef.current!.clearThrough(entry.vaultIdentity, entry.noteId, entry.writerId, entry.revision);
      setRecoveryEntries((entries) => entries.filter((candidate) => candidate.writerId !== entry.writerId || candidate.revision !== entry.revision));
    } catch {
      setRecoveryError('Could not discard this browser recovery draft. It remains available if you reopen the note.');
    } finally { setRecoveryBusy(false); }
  }

  function closeRecoveryPrompt(): void {
    setRecoveryEntries([]);
    setRecoveryError(null);
  }

  async function reloadNote(): Promise<void> {
    const id = activeNote?.id ?? selectedNoteId;
    if (id === null) return;
    if (dirty) {
      const proceed = window.confirm('Discard unsaved changes and reload from disk?');
      if (!proceed) return;
    }
    const request = ++noteRequestRef.current;
    draftRevisionRef.current += 1;
    setNoteLoading(true);
    setEditorError(null);
    try {
      const { note } = await api.note(id);
      if (request !== noteRequestRef.current) return;
      setActiveNote(note);
      baseNoteRef.current = note;
      setDraftTitle(note.title);
      setDraftBody(note.body);
      setDraftIcon(note.icon);
      setDraftBaseHash(note.contentHash);
      setIconTouched(false);
      setDirty(false);
      setSaveState('idle');
      setNoteConflict(null);
      setExternalChange(null);
      setExternalCheckError(null);
      setExternalCompareOpen(false);
      setBacklinksRevision((value) => value + 1);
    } catch (error) {
      if (request !== noteRequestRef.current) return;
      setEditorError(messageOf(error));
    } finally {
      if (request === noteRequestRef.current) setNoteLoading(false);
    }
  }

  function changePageIcon(icon: string | null): void {
    if (vaultSwitching) return;
    draftRevisionRef.current += 1;
    setDraftIcon(icon);
    setIconTouched(true);
    setDirty(true);
    setSaveState('idle');
  }

  async function requestRenameForNote(noteId: string): Promise<void> {
    if (vaultSwitching || noteMutationInFlightRef.current) return;
    const current = activeNoteRef.current?.id === noteId ? activeNoteRef.current : null;
    if (current !== null && dirtyRef.current && !window.confirm('Discard unsaved changes and rename this page?')) return;

    const vaultRequest = vaultRequestRef.current;
    noteMutationInFlightRef.current = true;
    try {
      const target = current ?? (await api.note(noteId)).note;
      if (vaultRequest !== vaultRequestRef.current) return;
      setRenameValue(target.path);
      setModalError(null);
      setModal({ type: 'rename', note: target });
    } catch (error) {
      if (vaultRequest === vaultRequestRef.current) setNotesError(messageOf(error));
    } finally {
      noteMutationInFlightRef.current = false;
    }
  }

  function requestRename(): void {
    if (activeNote !== null) void requestRenameForNote(activeNote.id);
  }

  async function requestDeleteForNote(noteId: string): Promise<void> {
    if (vaultSwitching || noteMutationInFlightRef.current) return;
    const current = activeNoteRef.current?.id === noteId ? activeNoteRef.current : null;
    if (current !== null && dirtyRef.current && !window.confirm('Discard unsaved changes and delete this page?')) return;

    const vaultRequest = vaultRequestRef.current;
    noteMutationInFlightRef.current = true;
    try {
      const target = current ?? (await api.note(noteId)).note;
      if (vaultRequest !== vaultRequestRef.current) return;
      setModalError(null);
      setModal({ type: 'delete', note: target });
    } catch (error) {
      if (vaultRequest === vaultRequestRef.current) setNotesError(messageOf(error));
    } finally {
      noteMutationInFlightRef.current = false;
    }
  }

  async function confirmRename(): Promise<void> {
    if (vaultSwitching || modal?.type !== 'rename' || modalBusy || noteMutationInFlightRef.current) return;
    noteMutationInFlightRef.current = true;
    setModalBusy(true);
    setModalError(null);
    try {
      const { note } = await api.moveNote(modal.note.id, {
        path: renameValue,
        baseHash: modal.note.contentHash,
      });
      if (activeNoteRef.current?.id === note.id) {
        setActiveNote(note);
        setDraftTitle(note.title);
        setDraftBody(note.body);
        setDraftIcon(note.icon);
        setDraftBaseHash(note.contentHash);
        setIconTouched(false);
        setDirty(false);
        setSaveState('saved');
      }
      setModal(null);
      await refreshNotes(true);
      setBacklinksRevision((value) => value + 1);
      void refreshStatus();
    } catch (error) {
      setModalError(messageOf(error));
    } finally {
      noteMutationInFlightRef.current = false;
      setModalBusy(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (vaultSwitching || modal?.type !== 'delete' || modalBusy || noteMutationInFlightRef.current) return;
    noteMutationInFlightRef.current = true;
    setModalBusy(true);
    setModalError(null);
    try {
      await api.deleteNote(modal.note.id, { baseHash: modal.note.contentHash });
      await journalRef.current!.deleteNote(status?.vault.path ?? '', modal.note.id).catch(() => {
        setDraftJournalError('The note was deleted, but its browser recovery copy could not be cleared.');
      });
      setModal(null);
      if (activeNoteRef.current?.id === modal.note.id || selectedNoteId === modal.note.id) {
        setActiveNote(null);
        setSelectedNoteId(null);
        setDraftTitle('');
        setDraftBody('');
        setDraftIcon(null);
        setDraftBaseHash('');
        setIconTouched(false);
        setDirty(false);
        setSaveState('saved');
        setEditorError(null);
        setRecoveryEntries([]);
        setRecoveryDiskHash('');
      }
      await Promise.all([refreshNotes(true), refreshStatus()]);
      setBacklinksRevision((value) => value + 1);
    } catch (error) {
      setModalError(messageOf(error));
    } finally {
      noteMutationInFlightRef.current = false;
      setModalBusy(false);
    }
  }

  async function createFolder(path: string): Promise<void> {
    if (vaultSwitching || vaultWorkInFlight || folderMutationInFlightRef.current || saveInFlightRef.current) throw new Error('Wait for the current vault operation to finish.');
    folderMutationInFlightRef.current = true;
    setVaultWorkInFlight(true);
    try { await api.createFolder(path); }
    finally { folderMutationInFlightRef.current = false; setVaultWorkInFlight(false); }
  }

  async function moveFolder(fromPath: string, toPath: string): Promise<boolean> {
    if (vaultSwitching || vaultWorkInFlight || folderMutationInFlightRef.current || saveInFlightRef.current) throw new Error('Wait for the current vault operation to finish.');
    const current = activeNoteRef.current;
    const affected = current !== null && (current.path === fromPath || current.path.startsWith(`${fromPath}/`));
    const discardDraft = affected && dirtyRef.current;
    if (discardDraft && !window.confirm('Discard unsaved changes in this folder and move it?')) return false;
    folderMutationInFlightRef.current = true;
    setVaultWorkInFlight(true);
    try {
      await api.moveFolder(fromPath, toPath);
      if (affected && current !== null) {
        if (discardDraft) await clearCurrentRecovery(current.id);
        noteRequestRef.current += 1;
        try {
          const fresh = await api.note(current.id);
          setActiveNote(fresh.note);
          setSelectedNoteId(fresh.note.id);
          setDraftTitle(fresh.note.title);
          setDraftBody(fresh.note.body);
          setDraftIcon(fresh.note.icon);
          setDraftBaseHash(fresh.note.contentHash);
          setIconTouched(false);
          setDirty(false);
          setSaveState('saved');
          setEditorError(null);
        } catch (error) {
          setActiveNote(null);
          setEditorError(`Folder moved, but the open note could not be reloaded: ${messageOf(error)}`);
        }
      }
      setBacklinksRevision((value) => value + 1);
      return true;
    } finally {
      folderMutationInFlightRef.current = false;
      setVaultWorkInFlight(false);
    }
  }

  async function inspectFolder(path: string): Promise<UiFolderImpact> {
    return (await api.inspectFolder(path)).impact;
  }

  async function deleteFolder(path: string, token: string): Promise<string[] | false> {
    if (vaultSwitching || vaultWorkInFlight || folderMutationInFlightRef.current || saveInFlightRef.current) throw new Error('Wait for the current vault operation to finish.');
    const current = activeNoteRef.current;
    const affectsActive = current !== null && (current.path === path || current.path.startsWith(`${path}/`));
    const selectedPath = notes.find((note) => note.id === selectedNoteId)?.path;
    const affectsSelected = selectedPath !== undefined && (selectedPath === path || selectedPath.startsWith(`${path}/`));
    const discardDraft = affectsActive && dirtyRef.current;
    if (discardDraft && !window.confirm('Discard unsaved changes in this folder and delete its contents?')) return false;
    folderMutationInFlightRef.current = true;
    setVaultWorkInFlight(true);
    try {
      const result = await api.deleteFolder(path, token);
      if (affectsActive && current !== null) {
        await journalRef.current!.deleteNote(status?.vault.path ?? '', current.id).catch(() => {
          setDraftJournalError('The folder was deleted, but its browser recovery copy could not be cleared.');
        });
      }
      if (affectsActive || affectsSelected) {
        noteRequestRef.current += 1;
        setActiveNote(null);
        setSelectedNoteId(null);
        setDraftTitle('');
        setDraftBody('');
        setDraftIcon(null);
        setDraftBaseHash('');
        setIconTouched(false);
        setDirty(false);
        setSaveState('saved');
        setEditorError(null);
      }
      setBacklinksRevision((value) => value + 1);
      return result.noteIds;
    } finally {
      folderMutationInFlightRef.current = false;
      setVaultWorkInFlight(false);
    }
  }

  function onFolderMutation(): void {
    void Promise.all([refreshNotes(true), refreshStatus()]);
  }

  // Keep the installed listener scoped to overlays/vault work while dispatching
  // to the current draft actions, including their existing save/navigation guards.
  const shortcutActionsRef = useRef({ createNote, saveNote });
  shortcutActionsRef.current = { createNote, saveNote };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (vaultSwitching || vaultWorkInFlight) return;
      const target = event.target instanceof Element ? event.target : null;
      const shortcut = matchShortcut(event, detectPlatform());
      if (shortcut === null) return;

      const textEntry = isTextEntryTarget(target);
      const inEditor = target !== null && target.closest('[aria-label="Editor"]') !== null;
      const insidePalette = target !== null && target.closest('[data-slot="command"]') !== null;
      const insideForeignOverlay = target !== null && !insidePalette
        && target.closest('[role="dialog"], [role="alertdialog"], [data-slot="sheet-content"]') !== null;
      const modalOpen = modal !== null || recentNotesOpen || shortcutsOpen
        || noteConflict !== null || recoveryEntries.length > 0 || externalCompareOpen || insideForeignOverlay;
      if (!shouldHandleShortcut(shortcut, {
        composing: false,
        defaultPrevented: event.defaultPrevented,
        busy: vaultSwitching || vaultWorkInFlight,
        modalOpen,
        paletteOpen: commandOpen,
        insidePalette,
        searchInput: target === searchRef.current,
        textEntry,
        inEditor,
      })) return;

      event.preventDefault();
      if (shortcut === 'command-palette') {
        // Capture focus before the dialog mounts and moves it into the palette.
        if (!commandOpen) commandReturnFocusRef.current = event.target instanceof HTMLElement ? event.target : document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setCommandOpen((open) => !open);
        return;
      }
      if (shortcut === 'new-note') {
        void shortcutActionsRef.current.createNote();
        return;
      }
      if (shortcut === 'save-note') {
        void shortcutActionsRef.current.saveNote();
        return;
      }
      if (shortcut === 'recent-notes') {
        setRecentNotesOpen(true);
        return;
      }
      setShortcutsOpen(true);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    commandOpen,
    externalCompareOpen,
    modal,
    noteConflict,
    recentNotesOpen,
    recoveryEntries.length,
    shortcutsOpen,
    vaultSwitching,
    vaultWorkInFlight,
  ]);

  if (vaultSetup !== null) {
    return (
      <VaultOnboarding
        setup={vaultSetup}
        error={vaultSetupError}
        busy={vaultSwitching || pickingVault || openingVault}
        onCreateDefault={createFirstVault}
        onBrowseExisting={pickFirstVault}
        onOpenPath={openFirstVault}
      />
    );
  }

  if (status === null && statusError !== null) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 text-center text-foreground">
        <div className="mb-4 grid size-10 place-items-center rounded-lg bg-primary text-base font-semibold text-primary-foreground">
          N
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Local workspace not connected</h1>
        <p className="mt-2 max-w-[54ch] text-sm text-muted-foreground">
          Nodus keeps your vault on your own device and does not have a hosted online workspace yet.
          Download the desktop app or run Nodus locally to open a vault folder.
        </p>
        <pre className="mt-4 max-w-full overflow-auto rounded-md border bg-muted/40 px-3 py-2 text-left font-mono text-[11px]">
          pnpm dev
        </pre>
        <p className="mt-2 max-w-[54ch] text-xs text-muted-foreground">{statusError}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button asChild>
            <a href="/">Back to landing page</a>
          </Button>
          <Button asChild variant="outline">
            <a href="/#download">Download Nodus</a>
          </Button>
          <Button type="button" variant="ghost" onClick={() => void refreshStatus()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  async function handleSyncNow(): Promise<void> {
    if (syncingNow) return;
    setSyncingNow(true);
    try {
      const result = await api.runByobSync({ mode: 'two-way' });
      await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
      setSearchRevision((value) => value + 1);
      setBacklinksRevision((value) => value + 1);
      if (result.conflicts.length > 0) {
        setView('settings');
      }
    } catch {
      setView('settings');
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleSwitchStorageMode(mode: 'local' | 'online'): Promise<void> {
    if (syncingNow) return;
    setSidebarOpen(false);
    if (mode === 'local') {
      try {
        await api.saveByobSync({ enabled: false });
        await refreshStatus();
      } catch {
        setView('settings');
      }
      return;
    }

    setSyncingNow(true);
    try {
      const current = await api.byobSyncStatus();
      if (!current.config) {
        setView('settings');
        return;
      }
      await api.saveByobSync({ enabled: true });
      const result = await api.runByobSync({ mode: 'two-way' });
      await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
      setSearchRevision((value) => value + 1);
      setBacklinksRevision((value) => value + 1);
      if (result.conflicts.length > 0) {
        setView('settings');
      }
    } catch {
      setView('settings');
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleSyncSingleItem(path: string, mode: 'push' | 'pull'): Promise<void> {
    setSyncingNow(true);
    try {
      await api.syncByobItem({ path, kind: 'file', mode });
      await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
      setSearchRevision((value) => value + 1);
      setBacklinksRevision((value) => value + 1);
      if (mode === 'pull' && activeNote && activeNote.path === path) {
        await openNoteById(activeNote.id);
      }
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleDeleteSingleRemoteItem(path: string, alsoDeleteLocal: boolean): Promise<void> {
    setSyncingNow(true);
    try {
      const result = await api.deleteByobRemoteItem({ path, kind: 'file', alsoDeleteLocal });
      await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
      setSearchRevision((value) => value + 1);
      setBacklinksRevision((value) => value + 1);
      if (result.deletedLocal && activeNote && activeNote.path === path) {
        setActiveNote(null);
        setSelectedNoteId(null);
      }
    } finally {
      setSyncingNow(false);
    }
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-ring/80"
      >
        Skip to content
      </a>
      <ResizablePanelGroup
        orientation="horizontal"
        className="min-h-0 flex-1"
        disabled={!desktop || sidebarCollapsed || focusMode || !workspacePreferencesReady}
        onLayoutChanged={(_, meta) => {
          if (!meta.isUserInteraction || !desktop || sidebarCollapsed || focusMode || !workspacePreferencesReady) return;
          const vault = activeVaultIdentity;
          if (sidebarResizeTimerRef.current !== null) window.clearTimeout(sidebarResizeTimerRef.current);
          sidebarResizeTimerRef.current = window.setTimeout(() => {
            sidebarResizeTimerRef.current = null;
            if (activeVaultIdentityRef.current !== vault) return;
            updateWorkspacePreferences((current) => ({ ...current, sidebar: { ...current.sidebar, width: Math.round(sidebarWidthRef.current) } }));
          }, 180);
        }}
      >
      {focusMode ? null : (
        <ResizablePanel
          id="workspace-sidebar"
          panelRef={sidebarPanelRef}
          defaultSize={desktop ? workspacePreferences.sidebar.width : 0}
          minSize={!desktop ? 0 : sidebarCollapsed ? 64 : 200}
          maxSize={!desktop ? 0 : sidebarCollapsed ? 64 : 480}
          groupResizeBehavior="preserve-pixel-size"
          className="min-h-0 overflow-hidden transition-[flex-basis] duration-200 ease-out motion-reduce:transition-none"
          onResize={({ inPixels }) => {
            if (!desktop || sidebarCollapsed || inPixels < 200) return;
            sidebarWidthRef.current = inPixels;
          }}
        >
        <Sidebar
          onOpenDocument={(document) => { setView('notes'); setWorkspaceDocument(document); }}
          htmlDocuments={htmlDocuments}
          selectedDocumentPath={workspaceDocument?.path ?? null}
          view={view}
          onView={(next) => {
            setView(next);
          }}
          query={query}
          filters={noteFilters}
          filterLogic={filterLogic}
          onFiltersChange={(filters, logic) => { setNoteFilters(filters); setFilterLogic(logic); }}
          openSearchPanel={openSearchPanel}
          onSearchPanelChange={setOpenSearchPanel}
          searchRevision={searchRevision}
          metadataIssueCount={metadataIssueCount}
          catalogIssue={catalogIssue}
          onQueryChange={setQuery}
          searchRef={searchRef}
          navigationTriggerRef={sidebarTriggerRef}
          onCreate={() => void createNote()}
          onCreateInFolder={(folder) => void createNote(folder)}
          onCreateFolder={createFolder}
          onMoveFolder={moveFolder}
          onInspectFolder={inspectFolder}
          onDeleteFolder={deleteFolder}
          onFolderMutation={onFolderMutation}
          creating={creating}
          status={status}
          theme={theme}
          onToggleTheme={toggleTheme}
          sidebarSectionOrder={workspacePreferences.sidebar.order}
          hiddenSidebarSections={workspacePreferences.sidebar.hidden}
          notes={notes}
          folders={folders}
          folderError={folderError}
          treeInventoryPending={pendingTreeRefreshes > 0}
          folderNavigation={folderNavigation}
          onFolderNavigationHandled={handleFolderNavigation}
          results={searchResults}
          selectedId={selectedNoteId}
          loading={notesLoading}
          searching={searching}
          searchError={query.trim() === '' && noteFilters.length === 0 ? notesError : searchError}
          onOpen={(id) => { setWorkspaceDocument(null); void openNoteById(id); }}
          onClearSearch={() => { setQuery(''); setNoteFilters([]); setFilterLogic('and'); }}
          onRetry={() => { if (query.trim() || noteFilters.length) retrySearch(); else void refreshNotes(); }}
          onRenameNote={(id) => void requestRenameForNote(id)}
          onDeleteNote={(id) => void requestDeleteForNote(id)}
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          collapsed={sidebarCollapsed}
          onExpandForSearch={() => {
            setSidebarCollapsed(false);
            window.setTimeout(() => searchRef.current?.focus(), 0);
          }}
          onOpenAnotherVault={() => void chooseVault()}
          onOpenGuide={() => setGettingStartedVisible(true)}
          switchingVault={vaultSwitching || pickingVault || openingVault}
          navigationLocked={vaultSwitching || pickingVault || openingVault || vaultWorkInFlight || folderMutationInFlightRef.current}
          projects={projects}
          selectedProject={activeProject}
          onOpenProject={(projectName) => {
            setSelectedProject(projectName);
            setView('projects');
            setSidebarOpen(false);
          }}
          onSwitchStorageMode={(mode) => { void handleSwitchStorageMode(mode); }}
          onSyncNow={() => { void handleSyncNow(); }}
          onSyncSingleItem={handleSyncSingleItem}
          onDeleteSingleRemoteItem={handleDeleteSingleRemoteItem}
          syncingNow={syncingNow}
          syncChanges={status?.sync?.pendingChanges?.changes}
          dirtyNoteId={dirty ? activeNote?.id ?? null : null}
        />
        </ResizablePanel>
      )}
      {focusMode ? null : <ResizableHandle withHandle aria-label="Resize sidebar" className={cn('hidden md:flex', sidebarCollapsed && 'md:hidden')} />}
      <ResizablePanel id="workspace-content" minSize={0} className="flex h-full min-h-0 flex-col">
      <main
        id="main-content"
        tabIndex={-1}
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
        inert={vaultSwitching || vaultWorkInFlight || sidebarOpen || undefined}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3 md:hidden">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            ref={sidebarTriggerRef}
            aria-label="Open navigation"
            onClick={() => {
              setFocusMode(false);
              setSidebarOpen(true);
            }}
          >
            <Menu />
          </Button>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold">{activeNote?.title ?? status?.vault.name ?? 'Nodus'}</div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">
              {activeNote?.path ?? 'Local workspace'}
            </div>
          </div>
        </div>

        {focusMode ? <FocusModeBar onExit={() => setFocusMode(false)} /> : null}

        {gettingStartedVisible ? (
          <GettingStartedGuide
            onNavigate={(next, focusSearch) => {
              setView(next);
              if (focusSearch) {
                setSidebarCollapsed(false);
                setSidebarOpen(!desktop);
                window.setTimeout(() => searchRef.current?.focus(), 0);
              } else {
                setSidebarOpen(false);
              }
            }}
            onDismiss={() => {
              setGettingStartedVisible(false);
              void api.setGettingStartedCompleted(true).catch(() => setGettingStartedVisible(true));
            }}
          />
        ) : null}

        {statusError !== null ? (
          <div className="flex items-center justify-between gap-3 border-b border-destructive/20 bg-destructive/5 px-4 py-1.5 text-xs text-destructive">
            <span className="flex min-w-0 items-center gap-2">
              <AlertCircle className="size-3.5 shrink-0" />
              <span className="truncate">{statusError}</span>
            </span>
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto shrink-0 p-0 text-xs text-destructive"
              onClick={() => void refreshStatus()}
            >
              Refresh status
            </Button>
          </div>
        ) : null}

        {draftJournalError !== null ? (
          <div className="mx-3 mt-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive sm:mx-4" role="alert">
            {draftJournalError}
          </div>
        ) : null}

        {view === 'today' ? (
          <ErrorBoundary variant="panel" resetKey="today">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading Today…</div>}>
              <TodayView
                key={status?.vault.path ?? 'vault-loading'}
                vaultKey={status?.vault.path ?? ''}
                notes={notes}
                databases={databases}
                onOpenNote={(id) => { setWorkspaceDocument(null); void openNoteById(id); }}
                onOpenDatabase={(id) => {
                  if (id !== undefined) setSelectedDatabaseId(id);
                  setView('databases');
                }}
                onVaultUpdated={async () => {
                  await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
                  setBacklinksRevision((value) => value + 1);
                }}
                onCreateNote={() => void createNote()}
                onNoteCreated={(note) => {
                  setNotes((current) => [...current.filter((item) => item.id !== note.id), note]);
                  setSearchRevision((value) => value + 1);
                }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'journal' ? (
          <ErrorBoundary variant="panel" resetKey="journal">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading journal…</div>}>
              <JournalView
                notes={notes}
                onOpenNote={(id) => { setWorkspaceDocument(null); void openNoteById(id); }}
                onGoToday={() => setView('today')}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'qa' ? (
          <ErrorBoundary variant="panel" resetKey="qa">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading QA…</div>}>
              <QaView
                key={status?.vault.path ?? 'vault-loading'}
                vaultKey={status?.vault.path ?? ''}
                databases={databases}
                onOpenDatabase={(id) => {
                  setSelectedDatabaseId(id);
                  setView('databases');
                }}
                onOpenNote={(id) => { setWorkspaceDocument(null); void openNoteById(id); }}
                onVaultUpdated={async () => {
                  await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
                  setBacklinksRevision((value) => value + 1);
                }}
                onNoteCreated={(note) => {
                  setNotes((current) => [...current.filter((item) => item.id !== note.id), note]);
                  setSearchRevision((value) => value + 1);
                }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'projects' && activeProject !== null ? (
          <ErrorBoundary variant="panel" resetKey={`project:${activeProject}`}>
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading project…</div>}>
              <ProjectHubView
                key={`${status?.vault.path ?? 'vault-loading'}:${activeProject}`}
                vaultKey={status?.vault.path ?? ''}
                projectName={activeProject}
                notes={notes}
                databases={databases}
                onOpenNote={(id) => { setWorkspaceDocument(null); void openNoteById(id); }}
                onOpenDatabase={(id) => {
                  if (id !== undefined) setSelectedDatabaseId(id);
                  setView('databases');
                }}
                onCreateNoteInProject={(folderPath) => void createNote(folderPath)}
                onVaultUpdated={async () => {
                  await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
                  setBacklinksRevision((value) => value + 1);
                }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'notes' ? (
          <ExternalChangeNotice
            note={externalChange?.id === activeNote?.id ? externalChange : null}
            error={externalCheckError}
            busy={externalReloadBusy}
            onReload={() => void reloadExternalChange()}
            onCompare={() => setExternalCompareOpen(true)}
            onRetry={() => void checkActiveNoteForExternalChange(true)}
          />
        ) : null}

        {view === 'notes' && workspaceDocument ? (
          <section aria-label="Document preview" className="flex min-h-0 flex-1 flex-col gap-3 p-4">
            <div className="flex items-center gap-3">
              <Button variant="outline" size="sm" onClick={() => setWorkspaceDocument(null)}>Back to note</Button>
              <h2 className="truncate font-medium">{workspaceDocument.name}</h2>
            </div>
            <ErrorBoundary variant="panel" resetKey={workspaceDocument.path}>
              <Suspense fallback={<div className="p-4 text-sm text-muted-foreground" role="status">Loading document preview…</div>}>
                <DocumentPreview key={`${workspaceDocument.path}:${documentRevision}`} {...workspaceDocument} />
              </Suspense>
            </ErrorBoundary>
          </section>
        ) : view === 'notes' ? (
          <ErrorBoundary variant="panel" resetKey={activeNote?.id ?? 'no-note'}>
            <Editor
              note={activeNote}
              notes={notes}
              icon={draftIcon}
              onIconChange={changePageIcon}
              loading={noteLoading}
              title={draftTitle}
              body={draftBody}
              dirty={dirty}
              saveState={saveState}
              autosavePaused={autosavePaused}
              error={editorError}
              tagMutationBusy={tagMutationBusy}
              tagMutationDisabled={dirty || saveState === 'saving' || tagMutationBusy || propertyMutationBusy || noteConflict?.noteId === activeNote?.id || externalChange?.id === activeNote?.id || vaultSwitching}
              tagMutationDisabledReason={
                dirty || saveState === 'saving' ? 'Save the note draft before changing tags.'
                  : propertyMutationBusy ? 'Wait for the property change to finish.'
                  : noteConflict?.noteId === activeNote?.id ? 'Resolve the note conflict before changing tags.'
                    : externalChange?.id === activeNote?.id ? 'Reload or compare the external change before changing tags.'
                      : vaultSwitching ? 'Wait for the vault switch to finish.' : undefined
              }
              focusMode={focusMode}
              fullWidth={editorFullWidth}
              onToggleWidth={() => setEditorFullWidth((value) => !value)}
              layout={workspacePreferences.editor.layout}
              editorMode={workspacePreferences.editor.mode}
              splitRatio={workspacePreferences.editor.splitRatio}
              onLayoutChange={setEditorLayout}
              onEditorModeChange={setEditorMode}
              onSplitRatioChange={(splitRatio) => {
                const vault = activeVaultIdentity;
                if (splitResizeTimerRef.current !== null) window.clearTimeout(splitResizeTimerRef.current);
                splitResizeTimerRef.current = window.setTimeout(() => {
                  splitResizeTimerRef.current = null;
                  if (activeVaultIdentityRef.current !== vault) return;
                  updateWorkspacePreferences((current) => ({ ...current, editor: { ...current.editor, splitRatio } }));
                }, 180);
              }}
              panels={workspacePreferences.panels}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              onToggleFocus={() => setFocusMode((value) => !value)}
              onTitleChange={(value) => {
                draftRevisionRef.current += 1;
                setDraftTitle(value);
                setDirty(true);
                setSaveState('idle');
              }}
              onBodyChange={(value) => {
                draftRevisionRef.current += 1;
                setDraftBody(value);
                setDirty(true);
                setSaveState('idle');
              }}
              onSave={() => void saveNote()}
              onReload={() => void reloadNote()}
              onRename={requestRename}
              onDelete={() => {
                if (activeNote !== null) void requestDeleteForNote(activeNote.id);
              }}
              onOpenNote={(id) => void openNoteById(id)}
              onOpenAllNotes={() => navigateFromBreadcrumb(null)}
              onOpenFolder={(path) => navigateFromBreadcrumb(path)}
              onAddTag={(tag) => mutateActiveNoteTags({ type: 'add', tag })}
              onRemoveTag={(tag) => mutateActiveNoteTags({ type: 'remove', tag })}
              vaultIdentity={status?.vault.path ?? ''}
              propertyMutationBusy={propertyMutationBusy}
              propertyMutationDisabled={dirty || saveState === 'saving' || noteConflict?.noteId === activeNote?.id || externalChange?.id === activeNote?.id || vaultSwitching}
              propertyMutationDisabledReason={
                dirty || saveState === 'saving' ? 'Save the note draft before changing properties.'
                  : noteConflict?.noteId === activeNote?.id ? 'Resolve the note conflict before changing properties.'
                    : externalChange?.id === activeNote?.id ? 'Reload or compare the external change before changing properties.'
                      : vaultSwitching ? 'Wait for the vault switch to finish.' : undefined
              }
              onSetPropertyValue={(propertyId, value) => mutateActiveNoteProperty(propertyId, value)}
              onUnsetPropertyValue={(propertyId) => mutateActiveNoteProperty(propertyId)}
              onCatalogChanged={() => setSearchRevision((revision) => revision + 1)}
              backlinksRevision={backlinksRevision}
              taskNavigation={taskNavigation?.noteId === activeNote?.id ? taskNavigation : null}
            />
          </ErrorBoundary>
        ) : null}

        {view === 'tasks' ? (
          <ErrorBoundary variant="panel" resetKey="tasks">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading tasks…</div>}>
              <TasksView
                key={status?.vault.path ?? 'vault-loading'}
                vaultIdentity={status?.vault.path ?? ''}
                revision={backlinksRevision}
                notes={notes}
                onVaultUpdated={() => void refreshStatus()}
                onOpenTask={(noteId, line) => void openNoteById(noteId, true, line)}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'discovery' ? (
          <ErrorBoundary variant="panel" resetKey="discovery">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading discovery…</div>}>
              <DiscoveryView
                key={status?.vault.path ?? 'vault-loading'}
                revision={backlinksRevision}
                onOpenNote={(id) => void openNoteById(id)}
                onCreated={async () => { await Promise.all([refreshNotes(true), refreshStatus()]); setBacklinksRevision((value) => value + 1); }}
                onRepaired={async () => { await Promise.all([refreshNotes(true), refreshStatus()]); setBacklinksRevision((value) => value + 1); }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'graph' ? (
          <ErrorBoundary variant="panel" resetKey="graph">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading graph…</div>}>
              <GraphView
                key={status?.vault.path ?? 'vault-loading'}
                revision={backlinksRevision}
                initialNoteId={selectedNoteId}
                vaultKey={status?.vault.path ?? 'no-vault'}
                onOpenNote={(id) => void openNoteById(id)}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'insights' ? (
          <ErrorBoundary variant="panel" resetKey="insights">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading insights…</div>}>
              <InsightsView
                key={status?.vault.path ?? 'vault-loading'}
                revision={backlinksRevision}
                onOpenNote={(id) => void openNoteById(id)}
                onOpenDiscovery={() => setView('discovery')}
                onOpenGraph={(id) => {
                  if (id !== undefined) setSelectedNoteId(id);
                  setView('graph');
                }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'organization' ? (
          <ErrorBoundary variant="panel" resetKey="organization">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading organization…</div>}>
              <SmartOrganizationView
                key={status?.vault.path ?? 'vault-loading'}
                vaultIdentity={status?.vault.path ?? ''}
                revision={backlinksRevision}
                onOpenNote={(id) => void openNoteById(id)}
                onChanged={async () => {
                  await refreshNotes(true);
                  setBacklinksRevision((value) => value + 1);
                  setSearchRevision((value) => value + 1);
                }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'databases' ? (
          <ErrorBoundary variant="panel" resetKey="databases">
            <DatabasesView
              key={status?.vault.path ?? 'vault-loading'}
              vaultKey={status?.vault.path}
              onNoteCreated={(note) => {
                setNotes((current) => [...current.filter((item) => item.id !== note.id), note]);
                setSearchRevision((value) => value + 1);
              }}
              databases={databases}
              notes={notes}
              loading={databasesLoading}
              error={databasesError}
              selectedId={selectedDatabaseId}
              onSelect={setSelectedDatabaseId}
              onRetry={() => void refreshDatabases()}
              onDatabaseSaved={(database, created, selectCreated) => {
                setDatabases((current) => created
                  ? [...current, database].sort((left, right) => left.name.localeCompare(right.name))
                  : current.map((item) => item.id === database.id ? database : item));
                if (created && selectCreated) setSelectedDatabaseId(database.id);
              }}
              onOpenNote={(id) => void openNoteById(id)}
              onVaultUpdated={() => void refreshStatus()}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              openAutomationsRequest={automationsRequest}
              onOpenAutomationsRequestHandled={() => setAutomationsRequest(0)}
            />
          </ErrorBoundary>
        ) : null}

        {view === 'templates' && status !== null && !vaultSwitching ? (
          <ErrorBoundary variant="panel" resetKey="templates">
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">Loading templates…</div>}>
              <TemplatesView
                key={status.vault.path}
                vaultPath={status.vault.path}
                databases={databases}
                onApplied={() => { void Promise.all([refreshNotes(true), refreshDatabases()]); }}
                sidebarCollapsed={sidebarCollapsed}
                onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              />
            </Suspense>
          </ErrorBoundary>
        ) : null}

        {view === 'settings' ? (
          <ErrorBoundary variant="panel" resetKey="settings">
            <SettingsView
              status={status}
              loading={statusLoading}
              error={statusError}
              onRefresh={() => void refreshStatus()}
              onPickVault={() => void chooseVault()}
              picking={pickingVault}
              vaultPathDraft={vaultPathDraft}
              onVaultPathDraftChange={setVaultPathDraft}
              onOpenVault={() => void openVaultPath()}
              openingVault={openingVault}
              theme={theme}
              onToggleTheme={toggleTheme}
              onRestored={() => {
                setBacklinksRevision((value) => value + 1);
                void Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
              }}
              onVaultWorkChange={setVaultWorkInFlight}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
              workspacePreferences={workspacePreferences}
              workspacePreferencesReady={workspacePreferencesReady}
              workspacePreferencesIssue={workspacePreferencesIssue}
              workspacePresetUndo={workspacePresetUndo}
              onWorkspacePreferencesChange={(next) => persistWorkspacePreferences(next)}
              onApplyWorkspacePreset={applyWorkspacePreset}
              onUndoWorkspacePreset={undoWorkspacePreset}
              onResetWorkspace={resetWorkspace}
              focusSection={settingsFocusSection}
              onFocusSectionConsumed={() => setSettingsFocusSection(null)}
            />
          </ErrorBoundary>
        ) : null}
      </main>
      </ResizablePanel>
      </ResizablePanelGroup>

      <CommandPalette
        key={status?.vault.path ?? 'vault-loading'}
        vaultKey={status?.vault.path ?? ''}
        revision={searchRevision}
        open={commandOpen && !vaultSwitching && !vaultWorkInFlight}
        onOpenChange={setCommandOpen}
        returnFocusRef={commandReturnFocusRef}
        fallbackFocusRef={searchRef}
        onCreateNote={() => createNote()}
        onSaveNote={() => saveNote()}
        canSaveNote={activeNote !== null && dirty && saveState !== 'saving' && !vaultSwitching && !vaultWorkInFlight}
        onOpenNote={(id) => openNoteById(id)}
        onView={(next) => {
          setView(next);
          if (next === 'notes') setQuery('');
        }}
        onOpenDatabase={(id) => {
          setSelectedDatabaseId(id);
          setView('databases');
        }}
        projects={projects}
        onOpenProject={(projectName) => {
          setSelectedProject(projectName);
          setView('projects');
        }}
        onOpenFolder={(path) => {
          setView('notes');
          setQuery(path);
        }}
        onOpenRecent={() => setRecentNotesOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        databases={databases}
        folders={foldersWithDocuments}
        recentNotes={resolvedRecentNotes.slice(0, 5)}
        theme={theme}
        onToggleTheme={toggleTheme}
        filters={noteFilters}
        filterLogic={filterLogic}
        focusMode={focusMode}
        onToggleFocusMode={toggleFocusModeFromCommand}
        sidebarCollapsed={sidebarCollapsed}
        canToggleSidebar={desktop && !focusMode}
        onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
        onOpenGettingStarted={() => setGettingStartedVisible(true)}
        onOpenSearchFilters={() => openSearchPanelFromCommand('filters')}
        onOpenSearchLibrary={() => openSearchPanelFromCommand('library')}
        onOpenSettingsSection={openSettingsSection}
        onSwitchVault={() => { void chooseVault(); }}
        canManageNote={activeNote !== null}
        onRenameNote={() => { if (activeNote !== null) void requestRenameForNote(activeNote.id); }}
        onDeleteNote={() => { if (activeNote !== null) void requestDeleteForNote(activeNote.id); }}
        onReloadNote={() => { void reloadNote(); }}
        canOpenAutomations={databases.length > 0}
        onOpenAutomations={() => {
          setView('databases');
          setAutomationsRequest((value) => value + 1);
        }}
        selectedProject={view === 'projects' ? activeProject : null}
        onQuickAppendDaily={async (text) => {
          const { note } = await api.appendDailyNote({ text });
          await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
          setSearchRevision((value) => value + 1);
          setBacklinksRevision((value) => value + 1);
          if (activeNote?.id === note.id && !dirty) {
            setActiveNote(note);
            baseNoteRef.current = note;
            setDraftTitle(note.title);
            setDraftBody(note.body);
          }
          window.dispatchEvent(new Event('nodus:quick-capture'));
        }}
        onQuickCreateTask={async (input) => {
          const { note } = await createQuickTask(databases, input);
          setNotes((current) => [...current.filter((item) => item.id !== note.id), note]);
          await Promise.all([refreshNotes(true), refreshDatabases(), refreshStatus()]);
          setSearchRevision((value) => value + 1);
          setBacklinksRevision((value) => value + 1);
          window.dispatchEvent(new Event('nodus:quick-capture'));
        }}
      />

      <RecentNotesDialog
        open={recentNotesOpen && !vaultSwitching && !vaultWorkInFlight}
        onOpenChange={setRecentNotesOpen}
        notes={resolvedRecentNotes}
        onOpenNote={(id) => openNoteById(id)}
      />

      <ShortcutReferenceDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
      />

      <RenameDialog
        open={modal?.type === 'rename'}
        value={renameValue}
        error={modalError}
        busy={modalBusy}
        onChange={setRenameValue}
        onCancel={() => {
          setModal(null);
          setModalError(null);
        }}
        onConfirm={() => void confirmRename()}
      />

      <DeleteDialog
        open={modal?.type === 'delete'}
        title={modal?.type === 'delete' ? modal.note.title : ''}
        path={modal?.type === 'delete' ? modal.note.path : ''}
        error={modalError}
        busy={modalBusy}
        onCancel={() => {
          setModal(null);
          setModalError(null);
        }}
        onConfirm={() => void confirmDelete()}
      />

      <DraftRecoveryDialog
        entries={recoveryEntries}
        diskHash={recoveryDiskHash}
        busy={recoveryBusy}
        error={recoveryError}
        onRecover={(entry) => void recoverDraft(entry)}
        onDiscard={(entry) => void discardRecovery(entry)}
        onClose={closeRecoveryPrompt}
        onFocusEditor={() => window.setTimeout(() => document.getElementById('note-title')?.focus(), 0)}
      />

      <ConflictResolutionDialog
        conflict={noteConflict}
        busy={conflictBusy}
        onRetry={() => void retryConflictRead()}
        onUseDisk={() => void useDiskConflictVersion()}
        onSaveSeparate={() => void saveConflictAsSeparateNote()}
        onSaveOverDisk={() => void confirmConflictOverwrite()}
        onClose={() => { /* unresolved conflicts stay open to keep autosave blocked */ }}
        onFocusEditor={() => window.setTimeout(() => document.getElementById('note-title')?.focus(), 0)}
      />

      <ExternalChangeDialog
        open={externalCompareOpen && externalChange !== null}
        current={activeNote?.id === externalChange?.id ? activeNote : null}
        latest={externalChange}
        busy={externalReloadBusy}
        onReload={() => void reloadExternalChange()}
        onClose={() => setExternalCompareOpen(false)}
        onFocusEditor={() => window.setTimeout(() => document.getElementById('note-title')?.focus(), 0)}
      />
    </div>
  );
}

function isTextEntryTarget(target: Element | null): boolean {
  if (target === null) return false;
  const candidate = target as Element & { type?: unknown; isContentEditable?: unknown };
  if (typeof target.tagName === 'string' && target.tagName !== '') {
    return isTextEntryDescriptor({
      tagName: target.tagName,
      type: typeof candidate.type === 'string' ? candidate.type : null,
      role: typeof target.getAttribute === 'function' ? target.getAttribute('role') : null,
      isContentEditable: candidate.isContentEditable === true,
    });
  }
  // Synthetic DOM targets used by the installed-listener tests do not expose
  // tagName. Fall back to the same selector contract they model.
  return target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"]') !== null;
}

function recoveryNoteIds(notes: readonly UiNoteSummary[], activeNote: UiNote | null, dirty: boolean): Set<string> {
  const ids = new Set(notes.map((note) => note.id));
  if (dirty && activeNote !== null) ids.add(activeNote.id);
  return ids;
}
