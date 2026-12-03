import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  Activity,
  CalendarCheck,
  Check,
  Sparkles,
  ChevronDown,
  CircleHelp,
  Cloud,
  CloudUpload,
  Database,
  Compass,
  FileCode2,
  FileText,
  FolderKanban,
  FolderOpen,
  FolderSearch,
  GitBranch,
  HardDrive,
  ListTodo,
  Moon,
  Network,
  RefreshCw,
  Search,
  Settings,
  CopyPlus,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { ByobLocalChange } from '../../src/storage/index.js';
import type { UiFolderImpact, UiHtmlDocument, UiNoteSummary, UiSearchResult, UiVaultStatus } from '../../src/ui-server/dto';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { changeKindCode, changeKindColorClass, changeKindLabel } from './syncChangeBadge';
import { NodusMark } from './NodusMark';
import { NoteFiltersPopover } from './NoteFiltersPopover';
import { SearchLibraryPopover } from './SearchLibraryPopover';
import { parseSearchQuery } from '../../src/search/query.js';
import type { NoteFilter, NoteFilterLogic } from '../../src/search/note-filters.js';
import type { FolderNavigationCommand } from './breadcrumbNavigation';
import { PageTree } from './PageTree';
import { detectPlatform, shortcutById, shortcutLabel } from './shortcuts';
import type { View, WorkspaceDocument } from './types';
import { extractProjectNames } from './projects';
export { extractProjectNames };
import type { SidebarSectionId } from './workspacePreferences';
import { api } from './api';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

function WorkspaceDocuments({ onOpenDocument }: { onOpenDocument: (document: WorkspaceDocument) => void }) {
  const [open, setOpen] = useState(false);
  const [documents, setDocuments] = useState<WorkspaceDocument[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([
      api.attachments(),
      typeof api.htmlDocuments === 'function' ? api.htmlDocuments() : Promise.resolve({ documents: [] }),
    ]).then(([{ attachments }, { documents: htmlDocuments }]) => {
      if (!active) return;
      const attachmentDocs: WorkspaceDocument[] = attachments
        .filter(({ name }) => /\.(pdf|docx)$/i.test(name))
        .map((attachment) => ({ id: attachment.id, path: attachment.path, name: attachment.name, kind: 'attachment' }));
      const htmlDocs: WorkspaceDocument[] = htmlDocuments.map((doc) => ({
        id: doc.id,
        path: doc.path,
        name: doc.name,
        kind: 'html',
      }));
      setDocuments([...htmlDocs, ...attachmentDocs].sort((left, right) => left.name.localeCompare(right.name)));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [open]);

  return <Collapsible open={open} onOpenChange={(next) => {
    if (next) { setDocuments(null); setFailed(false); }
    setOpen(next);
  }}>
    <CollapsibleTrigger asChild>
      <Button type="button" variant="ghost" size="sm" className="w-full justify-start">
        <ChevronDown data-icon="inline-start" className={cn(!open && '-rotate-90')} />
        Documents
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="pl-3">
      {failed ? <p role="alert" className="px-2 text-sm text-muted-foreground">Could not load documents. Reopen Documents to retry.</p> :
        documents === null ? <p role="status" className="px-2 text-sm text-muted-foreground">Loading documents…</p> :
        documents.length === 0 ? <p className="px-2 text-sm text-muted-foreground">No PDF, Word, or HTML files in this vault.</p> :
        documents.map((document) => <Button key={document.id ?? document.path} type="button" variant="ghost" size="sm" className="w-full justify-start" title={document.path} onClick={() => onOpenDocument(document)}>
            {document.kind === 'html' ? <FileCode2 data-icon="inline-start" /> : <FileText data-icon="inline-start" />}
            <span className="truncate">{document.name}</span>
        </Button>)}
    </CollapsibleContent>
  </Collapsible>;
}

interface SidebarProps {
  onOpenDocument?: (document: WorkspaceDocument) => void;
  htmlDocuments?: readonly UiHtmlDocument[];
  selectedDocumentPath?: string | null;
  view: View;
  onView: (view: View) => void;
  query: string;
  onQueryChange: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  navigationTriggerRef?: RefObject<HTMLButtonElement | null>;
  onCreate: () => void;
  onCreateInFolder: (folder: string) => void;
  onCreateFolder: (path: string) => Promise<void>;
  onMoveFolder: (fromPath: string, toPath: string) => Promise<boolean>;
  onInspectFolder: (path: string) => Promise<UiFolderImpact>;
  onDeleteFolder: (path: string, token: string) => Promise<string[] | false>;
  onFolderMutation: () => void;
  creating: boolean;
  status: UiVaultStatus | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  sidebarSectionOrder: readonly SidebarSectionId[];
  hiddenSidebarSections: readonly SidebarSectionId[];
  notes: UiNoteSummary[];
  folders: string[];
  folderError: string | null;
  treeInventoryPending?: boolean;
  folderNavigation?: FolderNavigationCommand;
  onFolderNavigationHandled: (sequence: number) => void;
  results: UiSearchResult[];
  selectedId: string | null;
  loading: boolean;
  searching: boolean;
  searchError: string | null;
  onOpen: (id: string) => void;
  onRenameNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onClearSearch: () => void;
  onRetry: () => void;
  open: boolean;
  onClose: () => void;
  collapsed: boolean;
  onExpandForSearch: () => void;
  onOpenAnotherVault: () => void;
  onOpenGuide: () => void;
  switchingVault: boolean;
  navigationLocked: boolean;
  filters?: readonly NoteFilter[];
  filterLogic?: NoteFilterLogic;
  onFiltersChange?: (filters: NoteFilter[], logic: NoteFilterLogic) => void;
  /** Which search panel the shell has opened (command-palette driven); null when closed. */
  openSearchPanel?: 'filters' | 'library' | null;
  onSearchPanelChange?: (panel: 'filters' | 'library' | null) => void;
  searchRevision?: number;
  metadataIssueCount?: number;
  catalogIssue?: string;
  projects?: readonly string[];
  selectedProject?: string | null;
  onOpenProject?: (projectName: string) => void;
  onSwitchStorageMode?: (mode: 'local' | 'online') => void;
  onSyncNow?: () => void;
  onSyncSingleItem?: (path: string, mode: 'push' | 'pull') => Promise<void>;
  onDeleteSingleRemoteItem?: (path: string, alsoDeleteLocal: boolean) => Promise<void>;
  syncingNow?: boolean;
  syncChanges?: readonly ByobLocalChange[];
  dirtyNoteId?: string | null;
}

const paletteShortcut = shortcutLabel(shortcutById('command-palette').binding, detectPlatform());

const navItems = [
  { id: 'today' as const, label: 'Today', icon: CalendarCheck },
  { id: 'notes' as const, label: 'All notes', icon: FileText },
  { id: 'tasks' as const, label: 'Tasks', icon: ListTodo },
  { id: 'discovery' as const, label: 'Discovery', icon: Compass },
  { id: 'graph' as const, label: 'Local graph', icon: Network },
  { id: 'insights' as const, label: 'Knowledge health', icon: Activity },
  { id: 'organization' as const, label: 'Smart organization', icon: Sparkles },
  { id: 'databases' as const, label: 'Databases', icon: Database },
  { id: 'templates' as const, label: 'Templates', icon: CopyPlus },
];

export function Sidebar({
  view,
  onView,
  query,
  onQueryChange,
  searchRef,
  navigationTriggerRef,
  onCreate,
  onCreateInFolder,
  onCreateFolder,
  onMoveFolder,
  onInspectFolder,
  onDeleteFolder,
  onFolderMutation,
  creating,
  status,
  theme,
  onToggleTheme,
  sidebarSectionOrder,
  hiddenSidebarSections,
  notes,
  folders,
  folderError,
  treeInventoryPending,
  folderNavigation,
  onFolderNavigationHandled,
  results,
  selectedId,
  loading,
  searching,
  searchError,
  onOpen,
  onRenameNote,
  onDeleteNote,
  onClearSearch,
  onRetry,
  open,
  onClose,
  collapsed,
  onExpandForSearch,
  onOpenAnotherVault,
  onOpenGuide,
  switchingVault,
  onOpenDocument,
  htmlDocuments = [],
  selectedDocumentPath = null,
  navigationLocked,
  filters = [],
  filterLogic = 'and',
  onFiltersChange = () => {},
  openSearchPanel = null,
  onSearchPanelChange = () => {},
  searchRevision = 0,
  metadataIssueCount = 0,
  catalogIssue,
  projects,
  selectedProject = null,
  onOpenProject,
  onSwitchStorageMode,
  onSyncNow,
  onSyncSingleItem,
  onDeleteSingleRemoteItem,
  syncingNow = false,
  syncChanges,
  dirtyNoteId = null,
}: SidebarProps) {
  const isOnline = status?.sync?.status === 'connected';
  const pendingSummary = status?.sync?.pendingChanges;
  const resolvedChanges = syncChanges ?? pendingSummary?.changes ?? [];
  const noteByPath = new Map(notes.map((note) => [note.path, note]));
  const discoveredProjects = projects ?? extractProjectNames(notes);
  const compact = collapsed && !open;
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const openSearchPanelRef = useRef(openSearchPanel);
  onCloseRef.current = onClose;
  openSearchPanelRef.current = openSearchPanel;
  let queryConstraints: ReturnType<typeof parseSearchQuery>['constraints'] = [];
  try { queryConstraints = parseSearchQuery(query).constraints; } catch { /* The API reports the syntax error beside results. */ }
  const storageHealthLabel = status === null
    ? 'Storage health unavailable'
    : `Storage health: ${status.counts.issues} ${status.counts.issues === 1 ? 'issue' : 'issues'}`;
  const storageHealthDescriptionId = useId();

  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current = navigationTriggerRef?.current?.isConnected
      ? navigationTriggerRef.current
      : document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // The portaled search popover owns Escape until it has closed.
        if (event.defaultPrevented || openSearchPanelRef.current !== null) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const aside = closeButtonRef.current?.closest('aside');
      const items = aside?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (items === undefined || items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus();
    };
  }, [open]);

  return (
    <>
      {open ? (
        <div
          className="fixed inset-0 z-40 bg-black/20 md:hidden dark:bg-black/40"
          onClick={onClose}
          aria-hidden="true"
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex min-h-0 w-[280px] shrink-0 flex-col gap-2 overflow-hidden border-r border-sidebar-border bg-sidebar px-2.5 py-3 transition-transform duration-150 md:h-full',
          compact ? 'md:static md:z-auto md:w-full md:items-center md:px-2' : 'md:static md:z-auto md:w-full',
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
        )}
        aria-label="Workspace navigation"
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-busy={navigationLocked || undefined}
        inert={navigationLocked || undefined}
      >
        <div className={cn('flex w-full items-center gap-1.5 px-1', compact && 'md:justify-center')}>
          {compact ? null : <NodusMark className="size-7 shrink-0 text-foreground" />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size={compact ? 'icon' : 'default'}
                className={cn(
                  'min-w-0 justify-start border border-transparent text-left hover:border-sidebar-border hover:bg-sidebar-accent',
                  compact ? 'md:size-9 md:justify-center' : 'h-10 flex-1 gap-1.5 px-1.5',
                )}
                aria-label={`Vault menu: ${status?.vault.name ?? 'Loading vault'}`}
                title={compact ? (status?.vault.name ?? 'Current vault') : status?.vault.path}
                disabled={navigationLocked}
              >
                {compact ? (
                  <NodusMark className="size-6 shrink-0 text-foreground" />
                ) : (
                  <>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-[12.5px] font-semibold tracking-tight text-foreground">
                        {status?.vault.name ?? 'Opening vault…'}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] font-normal text-muted-foreground">
                        <span className={cn('size-1.5 shrink-0 rounded-full', isOnline ? 'bg-success' : 'bg-muted-foreground/60')} aria-hidden="true" />
                        <span className="truncate">{isOnline ? 'Supabase · Online' : 'Local workspace'}</span>
                      </span>
                    </span>
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                  </>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side={compact ? 'right' : 'bottom'} className="w-60">
              <DropdownMenuLabel className="font-normal">
                <span className="block truncate font-medium text-foreground">{status?.vault.name ?? 'Current vault'}</span>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground" title={status?.vault.path}>
                  {status?.vault.path ?? 'Waiting for local storage'}
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {isOnline ? (
                <>
                  <DropdownMenuItem
                    disabled={navigationLocked || syncingNow}
                    onSelect={() => { onSyncNow?.(); }}
                  >
                    <RefreshCw className={syncingNow ? 'animate-spin' : undefined} />
                    {syncingNow ? 'Syncing with Supabase…' : 'Sync now with Supabase'}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => { onView('settings'); onClose(); }}
                  >
                    <FolderSearch />
                    Manage Supabase data
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={navigationLocked || syncingNow}
                    onSelect={() => { onSwitchStorageMode?.('local'); }}
                  >
                    <HardDrive />
                    Switch to Local only
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem
                  disabled={navigationLocked || syncingNow}
                  onSelect={() => { onSwitchStorageMode ? onSwitchStorageMode('online') : onView('settings'); }}
                >
                  <Cloud />
                  Switch to Supabase (Online)
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={navigationLocked} onSelect={onOpenAnotherVault}>
                <FolderOpen />
                {switchingVault ? 'Opening vault…' : 'Open another vault'}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { onView('settings'); onClose(); }}>
                <Settings />
                Vault settings
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {!compact && pendingSummary !== undefined ? (
            pendingSummary.total === 0 ? (
              status?.sync?.lastSyncAt ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="h-5 shrink-0 gap-1 border-success/40 px-1.5 text-[10px] font-medium text-success hover:bg-success/10 hover:text-success"
                      aria-label={`Supabase synced (${status.sync.lastSyncAt}). Open sync actions`}
                      title={`All tracked files match Supabase (${status.sync.lastSyncAt})`}
                    >
                      <Check className="size-2.5" aria-hidden="true" />
                      Synced
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" side="bottom" className="w-64 space-y-2 p-3" aria-label="Supabase sync actions">
                    <div>
                      <p className="text-xs font-semibold">Supabase Synced</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Last synced {status.sync.lastSyncAt}. Use any page&apos;s ⋯ menu for single-file Push, Pull, or Delete from Supabase.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {isOnline && onSyncNow ? (
                        <Button type="button" size="xs" disabled={navigationLocked || syncingNow} onClick={() => onSyncNow()}>
                          <RefreshCw className={cn('size-3', syncingNow && 'animate-spin')} data-icon="inline-start" />
                          {syncingNow ? 'Syncing…' : 'Sync now'}
                        </Button>
                      ) : null}
                      <Button type="button" size="xs" variant="outline" onClick={() => { onView('settings'); onClose(); }}>
                        <FolderSearch className="size-3" data-icon="inline-start" />
                        Manage remote data
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>
              ) : null
            ) : (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="h-5 shrink-0 gap-1 border-amber-500/40 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                    aria-label={`${pendingSummary.total} local sync ${pendingSummary.total === 1 ? 'change' : 'changes'}`}
                    title="Local changes not yet synced to Supabase"
                  >
                    <GitBranch className="size-2.5" aria-hidden="true" />
                    {pendingSummary.total}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" side="bottom" className="w-80 p-0" aria-label="Pending Supabase sync changes">
                  <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold">Pending Sync Changes</p>
                      <p className="text-[11px] text-muted-foreground">
                        {pendingSummary.modified}M · {pendingSummary.added}U · {pendingSummary.deleted}D
                      </p>
                    </div>
                    {isOnline && onSyncNow ? (
                      <Button
                        type="button"
                        size="xs"
                        disabled={navigationLocked || syncingNow}
                        onClick={() => onSyncNow()}
                      >
                        <RefreshCw className={cn('size-3', syncingNow && 'animate-spin')} data-icon="inline-start" />
                        {syncingNow ? 'Syncing…' : 'Sync all'}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={navigationLocked || syncingNow}
                        onClick={() => onSwitchStorageMode ? onSwitchStorageMode('online') : onView('settings')}
                      >
                        Sync Online
                      </Button>
                    )}
                  </div>
                  <ul className="max-h-60 divide-y overflow-y-auto px-2 py-1 text-xs">
                    {pendingSummary.changes.map((change) => {
                      const matchedNote = noteByPath.get(change.path);
                      return (
                        <li key={change.path} className="flex items-center gap-1.5 py-1.5">
                          <span
                            className={cn('w-3.5 shrink-0 text-center font-mono text-[11px] font-semibold', changeKindColorClass(change.kind))}
                            title={changeKindLabel(change.kind)}
                          >
                            {changeKindCode(change.kind)}
                          </span>
                          {matchedNote ? (
                            <Button
                              type="button"
                              variant="link"
                              size="xs"
                              className="h-auto min-w-0 flex-1 justify-start truncate p-0 text-left text-[11px]"
                              title={change.path}
                              onClick={() => {
                                onOpen(matchedNote.id);
                                onClose();
                              }}
                            >
                              <span className="truncate">{matchedNote.title || change.path}</span>
                            </Button>
                          ) : (
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" title={change.path}>
                              {change.path}
                            </span>
                          )}
                          {isOnline && change.kind !== 'deleted' && onSyncSingleItem ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              className="size-6 shrink-0"
                              disabled={navigationLocked || syncingNow}
                              aria-label={`Push ${change.path} to Supabase`}
                              title={`Push ${change.path} to Supabase`}
                              onClick={() => { void onSyncSingleItem(change.path, 'push'); }}
                            >
                              <CloudUpload className="size-3" />
                            </Button>
                          ) : null}
                          {isOnline && change.kind === 'deleted' && onDeleteSingleRemoteItem ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              className="size-6 shrink-0 text-destructive hover:text-destructive"
                              disabled={navigationLocked || syncingNow}
                              aria-label={`Delete ${change.path} from Supabase`}
                              title={`Delete ${change.path} from Supabase`}
                              onClick={() => { void onDeleteSingleRemoteItem(change.path, false); }}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="border-t px-2 py-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="w-full justify-start text-[11px] text-muted-foreground"
                      onClick={() => { onView('settings'); onClose(); }}
                    >
                      <FolderSearch className="size-3" data-icon="inline-start" />
                      Manage all remote Supabase data…
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            )
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn('ml-auto md:hidden', compact && 'hidden')}
            onClick={onClose}
            aria-label="Close navigation"
            ref={closeButtonRef}
          >
            <X />
          </Button>
        </div>

        {compact ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Search notes" onClick={onExpandForSearch}>
                <Search />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">Search notes ({paletteShortcut})</TooltipContent>
          </Tooltip>
        ) : (
          <div className="flex w-full items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              type="search"
              aria-label="Search notes"
              value={query}
              placeholder="Search pages · tag: folder: before:"
              autoComplete="off"
              className="h-7 rounded-md border-transparent bg-transparent pr-11 pl-7 text-[12.5px] hover:bg-sidebar-accent focus-visible:bg-sidebar-accent md:text-[13px] dark:bg-transparent"
              onChange={(event) => {
                onQueryChange(event.target.value);
                if (view !== 'notes') onView('notes');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  onQueryChange('');
                  event.currentTarget.blur();
                  return;
                }
                if (event.key === 'ArrowDown' || (event.key === 'Enter' && (query.trim() !== '' || filters.length > 0))) {
                  // Move focus from the search box into the first result/page.
                  const tree = event.currentTarget
                    .closest('aside')
                    ?.querySelector<HTMLElement>(
                      '[role="treeitem"], [data-search-result="true"]',
                    );
                  if (tree !== null && tree !== undefined) {
                    event.preventDefault();
                    if (event.key === 'Enter') tree.click();
                    else tree.focus();
                  }
                }
              }}
            />
            {query.trim() === '' ? (
              <kbd
                className="pointer-events-none absolute top-1/2 right-1.5 hidden -translate-y-1/2 rounded border border-sidebar-border bg-sidebar px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground select-none md:inline-block"
                aria-hidden="true"
              >
                {paletteShortcut}
              </kbd>
            ) : null}
          </div>
          <NoteFiltersPopover vaultKey={status?.vault.path ?? ''} revision={searchRevision} filters={filters} logic={filterLogic} onChange={onFiltersChange}
            open={openSearchPanel === 'filters'} onOpenChange={(next) => onSearchPanelChange(next ? 'filters' : (openSearchPanel === 'filters' ? null : openSearchPanel))} />
          <SearchLibraryPopover vaultKey={status?.vault.path ?? ''} query={query} filters={filters} logic={filterLogic} searching={searching} error={searchError}
            open={openSearchPanel === 'library'} onOpenChange={(next) => onSearchPanelChange(next ? 'library' : (openSearchPanel === 'library' ? null : openSearchPanel))}
            onRestore={(nextQuery, nextFilters, nextLogic) => { onQueryChange(nextQuery); onFiltersChange(nextFilters, nextLogic); onView('notes'); }} />
          </div>
        )}
        {!compact && queryConstraints.length ? <div className="flex flex-wrap gap-1 px-1" aria-label="Active search operators">
          {queryConstraints.map((constraint) => <Button key={`${constraint.start}-${constraint.operator}`} type="button" variant="secondary" size="xs" className="h-5 gap-1 px-1.5 text-[10px]"
            aria-label={`Remove ${constraint.operator} filter ${constraint.value}`} onClick={() => onQueryChange(`${query.slice(0, constraint.start)} ${query.slice(constraint.end)}`.replace(/\s+/g, ' ').trim())}>
            {constraint.operator}: {constraint.value}<X className="size-3" />
          </Button>)}
        </div> : null}

        <div
          ref={sidebarScrollRef}
          className={cn(
            'flex min-h-0 w-full flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            compact && 'md:items-center',
          )}
        >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn('h-7 w-full shrink-0 justify-start gap-1.5 px-2 text-[13px] font-normal text-muted-foreground hover:text-foreground', compact && 'md:justify-center md:px-0')}
          onClick={() => onView('templates')}
          disabled={navigationLocked}
          aria-label="Create from template"
        >
          <CopyPlus data-icon={compact ? undefined : 'inline-start'} className="size-4" />
          {compact ? null : 'From template'}
        </Button>

        <nav className={cn('flex w-full flex-col gap-0.5', compact && 'md:items-center')} aria-label="Primary">
          {(() => {
            const renderNavButton = (
              key: string,
              label: string,
              Icon: typeof FileText,
              selected: boolean,
              onClick: () => void,
            ) => (
              <Button
                key={key}
                type="button"
                variant="ghost"
                size="sm"
                className={cn(
                  'h-7 w-full justify-start gap-2 px-2 text-[13px] font-normal text-muted-foreground hover:text-foreground',
                  compact && 'md:w-9 md:justify-center md:px-0',
                  selected && 'bg-success/12 font-medium text-foreground hover:bg-success/15',
                )}
                aria-current={selected ? 'page' : undefined}
                aria-label={compact ? label : undefined}
                title={compact || key.startsWith('project:') ? label : undefined}
                disabled={navigationLocked}
                onClick={() => {
                  onClick();
                  onClose();
                }}
              >
                <Icon
                  data-icon={compact ? undefined : 'inline-start'}
                  className={cn('size-4 shrink-0', selected ? 'text-success' : 'text-muted-foreground')}
                />
                {compact ? null : <span className="truncate">{label}</span>}
              </Button>
            );

            const todayItem = navItems[0]!;
            const otherItems = [
              navItems[1]!,
              ...sidebarSectionOrder
                .filter((id) => !hiddenSidebarSections.includes(id))
                .map((id) => navItems.find((item) => item.id === id))
                .filter((item): item is typeof navItems[number] => item !== undefined),
            ];
            return (
              <>
                {renderNavButton(todayItem.id, todayItem.label, todayItem.icon, view === todayItem.id, () => onView(todayItem.id))}

                {discoveredProjects.length > 0 ? (
                  <div className={cn('my-1 flex w-full flex-col gap-0.5', compact && 'md:items-center')} role="group" aria-label="Projects">
                    {compact ? null : (
                      <div className="px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Projects
                      </div>
                    )}
                    {discoveredProjects.map((projectName) =>
                      renderNavButton(
                        `project:${projectName}`,
                        projectName,
                        FolderKanban,
                        view === 'projects' && selectedProject === projectName,
                        () => onOpenProject?.(projectName),
                      ),
                    )}
                  </div>
                ) : null}

                {otherItems.map((item) =>
                  renderNavButton(item.id, item.label, item.icon, view === item.id, () => onView(item.id)),
                )}
              </>
            );
          })()}
        </nav>

        {compact ? null : (
          <PageTree
            notes={notes}
            htmlDocuments={htmlDocuments}
            selectedDocumentPath={selectedDocumentPath}
            onOpenDocument={onOpenDocument ? (document) => { onOpenDocument(document); onClose(); } : undefined}
            folders={folders}
            folderError={folderError}
            treeInventoryPending={treeInventoryPending}
            folderNavigation={folderNavigation}
            onFolderNavigationHandled={onFolderNavigationHandled}
            results={results}
            query={query}
            filtersActive={filters.length > 0}
            metadataIssueCount={metadataIssueCount}
            catalogIssue={catalogIssue}
            selectedId={selectedId}
            loading={loading}
            searching={searching}
            error={searchError}
            onCreate={onCreate}
            onCreateInFolder={onCreateInFolder}
            onCreateFolder={onCreateFolder}
            onMoveFolder={onMoveFolder}
            onInspectFolder={onInspectFolder}
            onDeleteFolder={onDeleteFolder}
            onFolderMutation={onFolderMutation}
            navigationLocked={navigationLocked}
            onOpen={onOpen}
            onRenameNote={onRenameNote}
            onDeleteNote={onDeleteNote}
            onClearSearch={onClearSearch}
            onRetry={onRetry}
            syncChanges={resolvedChanges}
            dirtyNoteId={dirtyNoteId}
            byobOnline={isOnline}
            onSyncSingleItem={onSyncSingleItem}
            onDeleteSingleRemoteItem={onDeleteSingleRemoteItem}
            scrollContainerRef={sidebarScrollRef}
          />
        )}

        {!compact && status && onOpenDocument && <WorkspaceDocuments key={status.vault.path} onOpenDocument={(document) => { onOpenDocument(document); onClose(); }} />}
        </div>

        <div className={cn('mt-auto w-full shrink-0 border-t border-sidebar-border px-1 pt-2.5', compact && 'md:flex md:flex-col md:items-center md:px-0')}>
          <Button
            type="button"
            variant="ghost"
            size={compact ? 'icon' : 'sm'}
            className={cn(
              'mb-1 h-7 w-full justify-start gap-2 px-2 text-[12px] font-normal text-muted-foreground hover:text-foreground',
              compact && 'md:size-9 md:justify-center md:px-0',
              view === 'settings' && 'bg-success/12 font-medium text-foreground hover:bg-success/15',
            )}
            aria-current={view === 'settings' ? 'page' : undefined}
            aria-label="Settings"
            aria-describedby={storageHealthDescriptionId}
            title={compact ? 'Settings' : undefined}
            disabled={navigationLocked}
            onClick={() => { onView('settings'); onClose(); }}
          >
            <Settings data-icon={compact ? undefined : 'inline-start'} className={cn('size-4', view === 'settings' ? 'text-success' : 'text-muted-foreground')} />
            {compact ? null : 'Settings'}
            <span id={storageHealthDescriptionId} className="sr-only">{storageHealthLabel}.</span>
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                !compact && 'ml-auto',
                status === null ? 'bg-muted-foreground/40' : status.counts.issues > 0 ? 'bg-destructive' : 'bg-success',
              )}
              aria-hidden="true"
            />
          </Button>
        </div>

        <div className={cn('flex w-full items-center justify-end gap-2 border-t border-sidebar-border px-1 pt-2', compact && 'md:justify-center')}>
          <Button type="button" variant="ghost" size={compact ? 'icon' : 'sm'} className={cn('mr-auto text-muted-foreground', compact && 'md:mr-0 md:size-9')} onClick={onOpenGuide} aria-label="Getting started" title={compact ? 'Getting started' : undefined}>
            <CircleHelp className="size-4" />{compact ? null : 'Getting started'}
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onToggleTheme}
                aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              >
                {theme === 'light' ? <Moon /> : <Sun />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              Switch to {theme === 'light' ? 'dark' : 'light'} theme
            </TooltipContent>
          </Tooltip>
        </div>
      </aside>
    </>
  );
}
