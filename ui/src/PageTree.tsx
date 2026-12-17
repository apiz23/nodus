import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { AlertCircle, CheckCircle2, ChevronRight, CloudDownload, CloudUpload, Copy, FileCode2, FilePlus, FileText, Folder, FolderOpen, FolderPlus, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { ByobLocalChange, ByobLocalChangeKind } from '../../src/storage/index.js';
import type { UiFolderImpact, UiHtmlDocument, UiNoteSummary, UiSearchResult } from '../../src/ui-server/dto';
import type { WorkspaceDocument } from './types';
import {
  buildFolderChangeMap,
  changeKindCode,
  changeKindColorClass,
  changeKindLabel,
} from './syncChangeBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { FolderNavigationCommand } from './breadcrumbNavigation';
import { toDisplayFolderPath, toDisplayPath, withFolderAncestors } from './folderPaths';
import { SearchResultContext } from './SearchResultContext';
import { PageIcon } from './PageIcon';

const EXPANDED_KEY = 'nodus-page-tree-expanded';
const SHOW_EMPTY_FOLDERS_KEY = 'nodus-page-tree-show-empty-folders';

interface FolderNode {
  name: string;
  /** Display path in the merged sidebar tree. */
  path: string;
  /** Actual vault-relative path, including the hidden `notes/` root when present. */
  storagePath: string;
  folders: Map<string, FolderNode>;
  notes: UiNoteSummary[];
  htmlDocuments: UiHtmlDocument[];
}

type VisibleTreeRow =
  | { kind: 'folder'; key: string; folder: FolderNode; depth: number; parentFolderPath: string | null; position: number; setSize: number; noteCount: number }
  | { kind: 'note'; key: string; note: UiNoteSummary; depth: number; parentFolderPath: string | null; position: number; setSize: number }
  | { kind: 'html'; key: string; document: UiHtmlDocument; depth: number; parentFolderPath: string | null; position: number; setSize: number };

interface PageTreeProps {
  notes: UiNoteSummary[];
  htmlDocuments?: readonly UiHtmlDocument[];
  selectedDocumentPath?: string | null;
  onOpenDocument?: (document: WorkspaceDocument) => void;
  results: UiSearchResult[];
  query: string;
  filtersActive: boolean;
  metadataIssueCount?: number;
  catalogIssue?: string;
  selectedId: string | null;
  folders: string[];
  folderError: string | null;
  treeInventoryPending?: boolean;
  folderNavigation?: FolderNavigationCommand;
  onFolderNavigationHandled: (sequence: number) => void;
  loading: boolean;
  searching: boolean;
  error: string | null;
  onCreate: () => void;
  onCreateInFolder: (folder: string) => void;
  onCreateFolder: (path: string) => Promise<void>;
  onMoveFolder: (fromPath: string, toPath: string) => Promise<boolean>;
  onInspectFolder: (path: string) => Promise<UiFolderImpact>;
  onDeleteFolder: (path: string, token: string) => Promise<string[] | false>;
  onFolderMutation: () => void;
  navigationLocked: boolean;
  onOpen: (id: string) => void;
  onRenameNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onClearSearch: () => void;
  onRetry: () => void;
  syncChanges?: readonly ByobLocalChange[];
  dirtyNoteId?: string | null;
  byobOnline?: boolean;
  onSyncSingleItem?: (path: string, mode: 'push' | 'pull') => Promise<void>;
  onDeleteSingleRemoteItem?: (path: string, alsoDeleteLocal: boolean) => Promise<void>;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
}

function addNote(root: FolderNode, note: UiNoteSummary): void {
  const parts = toDisplayPath(note.path).split('/').filter(Boolean);
  const file = parts.pop();
  if (file === undefined) return;

  let current = root;
  let path = '';
  for (const part of parts) {
    path = path === '' ? part : `${path}/${part}`;
    let folder = current.folders.get(part);
    if (folder === undefined) {
      const storagePath = note.path.startsWith('notes/') ? `notes/${path}` : path;
      folder = { name: part, path, storagePath, folders: new Map(), notes: [], htmlDocuments: [] };
      current.folders.set(part, folder);
    }
    current = folder;
  }
  current.notes.push(note);
}

function addHtmlDocument(root: FolderNode, document: UiHtmlDocument): void {
  const parts = toDisplayPath(document.path).split('/').filter(Boolean);
  const file = parts.pop();
  if (file === undefined) return;

  let current = root;
  let path = '';
  for (const part of parts) {
    path = path === '' ? part : `${path}/${part}`;
    let folder = current.folders.get(part);
    if (folder === undefined) {
      const storagePath = document.path.startsWith('notes/') ? `notes/${path}` : path;
      folder = { name: part, path, storagePath, folders: new Map(), notes: [], htmlDocuments: [] };
      current.folders.set(part, folder);
    }
    current = folder;
  }
  current.htmlDocuments.push(document);
}

function addFolder(root: FolderNode, storagePath: string): void {
  if (storagePath === 'notes') return;
  const displayPath = toDisplayFolderPath(storagePath);
  const parts = displayPath.split('/').filter(Boolean);
  let current = root;
  let display = '';
  let storage = '';
  for (const part of parts) {
    display = display ? `${display}/${part}` : part;
    storage = storagePath.startsWith('notes/') ? `notes/${display}` : display;
    let folder = current.folders.get(part);
    if (folder === undefined) {
      folder = { name: part, path: display, storagePath: storage, folders: new Map(), notes: [], htmlDocuments: [] };
      current.folders.set(part, folder);
    }
    current = folder;
  }
}

function folderPaths(root: FolderNode): string[] {
  const paths: string[] = [];
  for (const folder of root.folders.values()) {
    paths.push(folder.path, ...folderPaths(folder));
  }
  return paths;
}

function buildVisibleTreeRows(root: FolderNode, expanded: ReadonlySet<string>, showEmptyFolders: boolean): VisibleTreeRow[] {
  const noteCounts = new Map<FolderNode, number>();
  const count = (node: FolderNode): number => {
    let total = node.notes.length + node.htmlDocuments.length;
    for (const folder of node.folders.values()) total += count(folder);
    noteCounts.set(node, total);
    return total;
  };
  count(root);

  const rows: VisibleTreeRow[] = [];
  const visit = (node: FolderNode, depth: number, parentFolderPath: string | null) => {
    const folders = [...node.folders.values()]
      .filter((folder) => showEmptyFolders || (noteCounts.get(folder) ?? 0) > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
    const notes = [...node.notes].sort((a, b) => a.title.localeCompare(b.title));
    const htmlDocs = [...node.htmlDocuments].sort((a, b) => a.name.localeCompare(b.name));
    const setSize = folders.length + notes.length + htmlDocs.length;
    folders.forEach((folder, index) => {
      rows.push({
        kind: 'folder', key: `folder:${folder.path}`, folder, depth, parentFolderPath,
        position: index + 1, setSize, noteCount: noteCounts.get(folder) ?? 0,
      });
      if (expanded.has(folder.path)) visit(folder, depth + 1, folder.path);
    });
    notes.forEach((note, index) => rows.push({
      kind: 'note', key: `note:${note.id}`, note, depth, parentFolderPath,
      position: folders.length + index + 1, setSize,
    }));
    htmlDocs.forEach((document, index) => rows.push({
      kind: 'html', key: `html:${document.id}`, document, depth, parentFolderPath,
      position: folders.length + notes.length + index + 1, setSize,
    }));
  };
  visit(root, 0, null);
  return rows;
}

function folderForNote(node: FolderNode, id: string): string | null {
  if (node.notes.some((note) => note.id === id)) return node.path || null;
  for (const folder of node.folders.values()) {
    const found = folderForNote(folder, id);
    if (found !== null) return found;
  }
  return null;
}

function readExpanded(): Set<string> | null {
  try {
    const stored = window.localStorage.getItem(EXPANDED_KEY);
    if (stored === null) return null;
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) return null;
    return new Set(parsed);
  } catch {
    return null;
  }
}

function readShowEmptyFolders(): boolean {
  try {
    return window.localStorage.getItem(SHOW_EMPTY_FOLDERS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function PageTree({
  notes,
  htmlDocuments = [],
  selectedDocumentPath = null,
  onOpenDocument,
  folders,
  folderError,
  treeInventoryPending = false,
  folderNavigation,
  onFolderNavigationHandled,
  results,
  query,
  filtersActive,
  metadataIssueCount = 0,
  catalogIssue,
  selectedId,
  loading,
  searching,
  error,
  onCreate,
  onCreateInFolder,
  onCreateFolder,
  onMoveFolder,
  onInspectFolder,
  onDeleteFolder,
  onFolderMutation,
  navigationLocked,
  onOpen,
  onRenameNote,
  onDeleteNote,
  onClearSearch,
  onRetry,
  syncChanges = [],
  dirtyNoteId = null,
  byobOnline = false,
  onSyncSingleItem,
  onDeleteSingleRemoteItem,
  scrollContainerRef,
}: PageTreeProps) {
  const noteChangeByPath = useMemo(() => {
    const map = new Map<string, ByobLocalChangeKind>();
    for (const change of syncChanges) {
      if (change.kind !== 'deleted') map.set(change.path, change.kind);
    }
    return map;
  }, [syncChanges]);
  const folderChangeByPath = useMemo(() => buildFolderChangeMap(syncChanges), [syncChanges]);
  const tree = useMemo(() => {
    const root: FolderNode = { name: '', path: '', storagePath: '', folders: new Map(), notes: [], htmlDocuments: [] };
    for (const path of folders) addFolder(root, path);
    for (const note of notes) addNote(root, note);
    for (const document of htmlDocuments) addHtmlDocument(root, document);
    return root;
  }, [folders, notes, htmlDocuments]);
  const activeFolderPath = selectedId === null ? null : folderForNote(tree, selectedId);

  const initialNavigationPath = folderNavigation?.path;
  const [expanded, setExpanded] = useState<Set<string>>(
    () => withFolderAncestors(readExpanded() ?? new Set(), initialNavigationPath ?? ''),
  );
  const [showEmptyFolders, setShowEmptyFolders] = useState(readShowEmptyFolders);
  const [remoteDeleteNote, setRemoteDeleteNote] = useState<UiNoteSummary | null>(null);
  const [remoteDeleteAlsoLocal, setRemoteDeleteAlsoLocal] = useState(false);
  const [remoteActionBusy, setRemoteActionBusy] = useState(false);
  const [remoteFeedback, setRemoteFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  async function handleSingleNoteSync(note: UiNoteSummary, mode: 'push' | 'pull'): Promise<void> {
    if (!onSyncSingleItem || remoteActionBusy) return;
    setRemoteActionBusy(true);
    setRemoteFeedback(null);
    try {
      await onSyncSingleItem(note.path, mode);
      const message = mode === 'push'
        ? `Pushed "${note.title}" to Supabase.`
        : `Pulled "${note.title}" from Supabase.`;
      setRemoteFeedback({ kind: 'ok', message });
      setActionAnnouncement(message);
    } catch (err) {
      const message = err instanceof Error ? err.message : `Could not ${mode} "${note.title}".`;
      setRemoteFeedback({ kind: 'error', message });
      setActionAnnouncement(message);
    } finally {
      setRemoteActionBusy(false);
    }
  }

  async function handleConfirmRemoteDelete(): Promise<void> {
    if (!remoteDeleteNote || !onDeleteSingleRemoteItem || remoteActionBusy) return;
    const note = remoteDeleteNote;
    const alsoLocal = remoteDeleteAlsoLocal;
    setRemoteActionBusy(true);
    setRemoteFeedback(null);
    try {
      await onDeleteSingleRemoteItem(note.path, alsoLocal);
      setRemoteDeleteNote(null);
      setRemoteDeleteAlsoLocal(false);
      const message = alsoLocal
        ? `Deleted "${note.title}" from Supabase and local vault.`
        : `Deleted "${note.title}" from Supabase (local copy kept).`;
      setRemoteFeedback({ kind: 'ok', message });
      setActionAnnouncement(message);
    } catch (err) {
      const message = err instanceof Error ? err.message : `Could not delete "${note.title}" from Supabase.`;
      setRemoteFeedback({ kind: 'error', message });
      setActionAnnouncement(message);
    } finally {
      setRemoteActionBusy(false);
    }
  }
  const visibleTreeRows = useMemo(() => buildVisibleTreeRows(tree, expanded, showEmptyFolders), [tree, expanded, showEmptyFolders]);
  const treeRowIndices = useMemo(() => new Map(visibleTreeRows.map((row, index) => [row.key, index])), [visibleTreeRows]);
  const [focusedTreeRowKey, setFocusedTreeRowKey] = useState<string | null>(null);
  const [treeScrollMargin, setTreeScrollMargin] = useState(0);
  const treeViewportRef = useRef<HTMLDivElement>(null);
  const treeElementRef = useRef<HTMLDivElement>(null);
  const treeRowElementsRef = useRef(new Map<string, HTMLButtonElement>());
  const pendingTreeFocusKeyRef = useRef<string | null>(null);
  const autoScrolledSelectionRef = useRef<string | null>(null);
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(initialNavigationPath === undefined ? activeFolderPath : initialNavigationPath);
  const [actionAnnouncement, setActionAnnouncement] = useState('');
  const [folderDialog, setFolderDialog] = useState<{ kind: 'create' | 'rename' | 'move'; folder: FolderNode | null } | null>(null);
  const [folderName, setFolderName] = useState('');
  const [folderParent, setFolderParent] = useState('__root__');
  const [folderSubmitError, setFolderSubmitError] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [deleteFolder, setDeleteFolder] = useState<FolderNode | null>(null);
  const [deleteImpact, setDeleteImpact] = useState<UiFolderImpact | null>(null);
  const [deleteFolderError, setDeleteFolderError] = useState<string | null>(null);
  const [deleteFolderBusy, setDeleteFolderBusy] = useState(false);
  const initialized = useRef(false);
  const selectedTreeRowKey = selectedId === null ? null : `note:${selectedId}`;
  const activeTreeRowKey = focusedTreeRowKey !== null && treeRowIndices.has(focusedTreeRowKey)
    ? focusedTreeRowKey
    : selectedTreeRowKey !== null && treeRowIndices.has(selectedTreeRowKey)
      ? selectedTreeRowKey
      : visibleTreeRows[0]?.key ?? null;
  const activeTreeRowIndex = activeTreeRowKey === null ? undefined : treeRowIndices.get(activeTreeRowKey);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: visibleTreeRows.length,
    getScrollElement: () => scrollContainerRef?.current ?? treeViewportRef.current,
    estimateSize: () => 28,
    getItemKey: (index) => visibleTreeRows[index]?.key ?? index,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      if (activeTreeRowIndex === undefined || indices.includes(activeTreeRowIndex)) return indices;
      return [...indices, activeTreeRowIndex].sort((left, right) => left - right);
    },
    scrollMargin: treeScrollMargin,
    overscan: 8,
    initialRect: { width: 320, height: 640 },
  });
  const virtualTreeRows = virtualizer.getVirtualItems();

  useEffect(() => {
    if (initialized.current || notes.length === 0) return;
    initialized.current = true;
    setExpanded((current) => {
      if (current.size > 0) return current;
      return new Set(folderPaths(tree));
    });
  }, [notes.length, tree]);

  useEffect(() => {
    setSelectedFolderPath(activeFolderPath);
    if (activeFolderPath === null) return;
    const ancestors = activeFolderPath.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/'));
    setExpanded((current) => new Set([...current, ...ancestors]));
  }, [activeFolderPath, selectedId]);

  // A pending breadcrumb takes precedence when a refresh changes the active note's folder.
  useEffect(() => {
    if (folderNavigation === undefined) return;
    const { path } = folderNavigation;
    setSelectedFolderPath(path);
    if (path !== null) setExpanded((current) => withFolderAncestors(current, path));
  }, [activeFolderPath, folderNavigation, selectedId]);


  useEffect(() => {
    try {
      window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded]));
    } catch {
      // Storage may be unavailable; tree still works for this session.
    }
  }, [expanded]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SHOW_EMPTY_FOLDERS_KEY, String(showEmptyFolders));
    } catch {
      // Storage may be unavailable; the toggle still works for this session.
    }
  }, [showEmptyFolders]);

  const isSearching = query.trim() !== '' || filtersActive;

  useLayoutEffect(() => {
    const viewport = scrollContainerRef?.current ?? treeViewportRef.current;
    const treeElement = treeElementRef.current;
    if (viewport === null || treeElement === null) return;
    const updateMargin = () => {
      const viewportRect = viewport.getBoundingClientRect();
      const treeRect = treeElement.getBoundingClientRect();
      const nextMargin = Math.max(0, treeRect.top - viewportRect.top + viewport.scrollTop);
      setTreeScrollMargin((current) => current === nextMargin ? current : nextMargin);
    };
    updateMargin();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateMargin);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [error, folderError, isSearching, loading, remoteFeedback, scrollContainerRef, visibleTreeRows.length]);

  useLayoutEffect(() => {
    if (loading || isSearching || folderNavigation === undefined || selectedFolderPath !== folderNavigation.path) return;
    if (folderNavigation.path !== null && !expanded.has(folderNavigation.path)) return;
    const { path, sequence } = folderNavigation;
    const key = path === null ? null : `folder:${path}`;
    const index = key === null ? undefined : treeRowIndices.get(key);
    if (key !== null && index === undefined && treeInventoryPending) return;
    if (index !== undefined && treeElementRef.current === null) return;

    const frame = requestAnimationFrame(() => {
      if (key !== null && index !== undefined) {
        // Update the tree's tab stop without moving focus away from the breadcrumb.
        pendingTreeFocusKeyRef.current = null;
        setFocusedTreeRowKey(key);
        virtualizer.scrollToIndex(index, { align: 'center' });
      } else if (path !== null) {
        setSelectedFolderPath(null);
        setActionAnnouncement(`Could not reveal folder ${path}.`);
      }
      onFolderNavigationHandled(sequence);
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, folderNavigation, isSearching, loading, onFolderNavigationHandled, selectedFolderPath, treeRowIndices, treeInventoryPending, virtualizer]);

  useLayoutEffect(() => {
    const pendingKey = pendingTreeFocusKeyRef.current;
    if (pendingKey === null) return;
    const element = treeRowElementsRef.current.get(pendingKey);
    if (element === undefined) return;
    element.focus({ preventScroll: true });
    pendingTreeFocusKeyRef.current = null;
  }, [virtualTreeRows]);

  useEffect(() => {
    setFocusedTreeRowKey(null);
  }, [selectedId]);

  useLayoutEffect(() => {
    if (folderNavigation?.path != null) {
      autoScrolledSelectionRef.current = selectedId;
      return;
    }
    if (selectedId === null) {
      autoScrolledSelectionRef.current = null;
      return;
    }
    if (autoScrolledSelectionRef.current === selectedId) return;
    const index = treeRowIndices.get(`note:${selectedId}`);
    if (index === undefined) return;
    virtualizer.scrollToIndex(index, { align: 'auto' });
    autoScrolledSelectionRef.current = selectedId;
  }, [folderNavigation, selectedId, treeRowIndices, virtualizer]);

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const beginFolderCreate = (parent = '__root__') => {
    setFolderName('');
    setFolderParent(parent);
    setFolderSubmitError(null);
    setFolderDialog({ kind: 'create', folder: null });
  };

  const beginFolderEdit = (kind: 'rename' | 'move', folder: FolderNode) => {
    setFolderName(folder.name);
    const parent = folder.storagePath.includes('/') ? folder.storagePath.slice(0, folder.storagePath.lastIndexOf('/')) : '__root__';
    setFolderParent(parent);
    setFolderSubmitError(null);
    setFolderDialog({ kind, folder });
  };

  const submitFolder = async () => {
    if (folderBusy || navigationLocked || folderDialog === null) return;
    const name = folderName.trim();
    if (!name || name.includes('/') || name.includes('\\')) {
      setFolderSubmitError('Enter a folder name without path separators.');
      return;
    }
    const parent = folderParent === '__root__' ? '' : folderParent;
    const destination = parent ? `${parent}/${name}` : name;
    setFolderBusy(true);
    setFolderSubmitError(null);
    try {
      if (folderDialog.kind === 'create') {
        await onCreateFolder(destination);
        setActionAnnouncement('Folder created. Empty folders stay hidden until they contain a page; use Page tree options to show them.');
      } else if (folderDialog.folder !== null && !(await onMoveFolder(folderDialog.folder.storagePath, destination))) return;
      const previousDisplay = folderDialog.folder?.path;
      setFolderDialog(null);
      onFolderMutation();
      const display = destination.startsWith('notes/') ? destination.slice('notes/'.length) : destination;
      const ancestors = display.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/'));
      setExpanded((current) => {
        const next = new Set(current);
        if (previousDisplay !== undefined && previousDisplay !== display) {
          for (const path of next) {
            if (path === previousDisplay || path.startsWith(`${previousDisplay}/`)) next.delete(path);
          }
        }
        for (const path of ancestors) next.add(path);
        return next;
      });
      if (folderDialog.kind !== 'create') setSelectedFolderPath(display);
    } catch (error) {
      setFolderSubmitError(error instanceof Error ? error.message : 'Could not update the folder.');
    } finally {
      setFolderBusy(false);
    }
  };

  const beginFolderDelete = async (folder: FolderNode) => {
    setDeleteFolder(folder);
    setDeleteImpact(null);
    setDeleteFolderError(null);
    setDeleteFolderBusy(true);
    try { setDeleteImpact(await onInspectFolder(folder.storagePath)); }
    catch (error) { setDeleteFolderError(error instanceof Error ? error.message : 'Could not inspect this folder.'); }
    finally { setDeleteFolderBusy(false); }
  };

  const confirmFolderDelete = async () => {
    if (deleteFolder === null || deleteImpact === null || deleteFolderBusy || navigationLocked) return;
    setDeleteFolderBusy(true);
    setDeleteFolderError(null);
    try {
      if (await onDeleteFolder(deleteFolder.storagePath, deleteImpact.token) === false) return;
      const deletedPath = deleteFolder.path;
      setDeleteFolder(null);
      setDeleteImpact(null);
      onFolderMutation();
      setExpanded((current) => new Set([...current].filter((path) => path !== deletedPath && !path.startsWith(`${deletedPath}/`))));
      setSelectedFolderPath(deletedPath.includes('/') ? deletedPath.slice(0, deletedPath.lastIndexOf('/')) : null);
    } catch (error) {
      setDeleteFolderError(error instanceof Error ? error.message : 'Could not delete this folder.');
    } finally { setDeleteFolderBusy(false); }
  };

  const focusTreeRowAtIndex = (index: number) => {
    const row = visibleTreeRows[index];
    if (row === undefined) return;
    setFocusedTreeRowKey(row.key);
    pendingTreeFocusKeyRef.current = row.key;
    virtualizer.scrollToIndex(index, { align: 'auto' });
    const element = treeRowElementsRef.current.get(row.key);
    if (element !== undefined) {
      element.focus({ preventScroll: true });
      pendingTreeFocusKeyRef.current = null;
    }
  };

  const handleSearchResultsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const row = target.closest<HTMLElement>('[data-search-result="true"]');
    if (row === null) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-search-result="true"]')];
    const index = rows.indexOf(row);
    if (index === -1) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : event.key === 'ArrowDown' ? index + 1 : index - 1;
      rows[Math.min(Math.max(next, 0), rows.length - 1)]?.focus();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.closest('aside')?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      onClearSearch();
    }
  };

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const treeItem = target.closest<HTMLElement>('[role="treeitem"][data-tree-index]');
    if (treeItem === null) return;
    const index = Number(treeItem.dataset.treeIndex);
    if (!Number.isSafeInteger(index) || index < 0 || index >= visibleTreeRows.length) return;
    const row = visibleTreeRows[index]!;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
      focusTreeRowAtIndex(Math.min(Math.max(next, 0), visibleTreeRows.length - 1));
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusTreeRowAtIndex(event.key === 'Home' ? 0 : visibleTreeRows.length - 1);
      return;
    }
    if (event.key === 'ArrowRight') {
      if (row.kind === 'folder' && !expanded.has(row.folder.path)) {
        event.preventDefault();
        treeItem.click();
      }
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (row.kind === 'folder' && expanded.has(row.folder.path)) {
        treeItem.click();
        return;
      }
      if (row.parentFolderPath !== null) {
        const parentIndex = treeRowIndices.get(`folder:${row.parentFolderPath}`);
        if (parentIndex !== undefined) focusTreeRowAtIndex(parentIndex);
      }
    }
  };

  const externalScroll = scrollContainerRef !== undefined;

  return (
    <div className={cn('flex flex-col', externalScroll ? 'shrink-0' : 'min-h-0 flex-1 overflow-hidden')}>
      <div className="mb-1 flex items-center justify-between gap-1 px-2 pt-1">
        <span className="text-[12px] font-medium text-muted-foreground">Pages</span>
        <div className="flex items-center gap-0.5">
          <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 text-[11px]" disabled={navigationLocked} onClick={onCreate}>
            <FilePlus data-icon="inline-start" /> New note
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="New folder" title="New folder" disabled={navigationLocked} onClick={() => beginFolderCreate()}>
            <FolderPlus />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Page tree options" title="Page tree options">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuCheckboxItem checked={showEmptyFolders} onCheckedChange={(checked) => setShowEmptyFolders(checked === true)}>
                Show empty folders
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div ref={treeViewportRef} className={cn('pb-3', externalScroll ? 'px-0' : 'min-h-0 flex-1 overflow-y-auto px-1')}>
        {remoteFeedback ? (
          <div
            role={remoteFeedback.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'mx-1 mb-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px]',
              remoteFeedback.kind === 'error'
                ? 'border-destructive/30 bg-destructive/5 text-destructive'
                : 'border-success/30 bg-success/5 text-foreground',
            )}
          >
            {remoteFeedback.kind === 'error'
              ? <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              : <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />}
            <span className="min-w-0 flex-1 break-words">{remoteFeedback.message}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-4 shrink-0"
              aria-label="Dismiss sync notification"
              onClick={() => setRemoteFeedback(null)}
            >
              <X className="size-3" />
            </Button>
          </div>
        ) : null}
        {folderError === null ? null : <div role="alert" className="mx-1 mb-2 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">Folders could not be refreshed: {folderError}<Button type="button" variant="link" size="xs" onClick={onRetry}>Retry</Button></div>}
        {error === null ? null : (
          <div role="alert" className="mx-1 mb-2 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">
            <div>{error}</div>
            <Button type="button" variant="link" size="xs" onClick={onRetry}>{isSearching ? 'Retry search' : 'Retry'}</Button>
          </div>
        )}

        {isSearching && catalogIssue ? <p role="status" className="mx-2 mb-2 text-[11px] text-amber-700 dark:text-amber-300">Metadata search is limited because the property catalog could not be read.</p> : null}
        {isSearching && metadataIssueCount > 0 ? <p role="status" className="mx-2 mb-2 text-[11px] text-muted-foreground">{metadataIssueCount} registered property {metadataIssueCount === 1 ? 'value is' : 'values are'} invalid and excluded from search and filters.</p> : null}

        {loading || (isSearching && searching) ? (
          <div className="space-y-1.5 px-1" aria-label="Loading pages">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-6 w-full" />
            ))}
          </div>
        ) : isSearching ? (
          error !== null ? null : results.length === 0 ? (
            <div className="px-2 py-8 text-center">
              <Search className="mx-auto mb-2 size-4 text-muted-foreground" />
              <p className="text-xs font-medium">No matches</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Try a title, alias, path, or phrase from the note body.
              </p>
              <Button type="button" variant="ghost" size="xs" className="mt-2" onClick={onClearSearch}>
                Clear search
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5" aria-label="Search results" onKeyDown={handleSearchResultsKeyDown}>
              <p role="status" className="px-2 py-1 text-[11px] text-muted-foreground">{results.length === 50 ? 'Top 50 matches' : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`}</p>
              {results.map((result) => (
                <SearchResultRow
                  key={result.id}
                  result={result}
                  selected={result.id === selectedId}
                  onOpen={onOpen}
                />
              ))}
            </div>
          )
        ) : visibleTreeRows.length === 0 ? (
          error !== null || folderError !== null ? null : (
            <div className="px-2 py-8 text-center">
              <FileText className="mx-auto mb-2 size-4 text-muted-foreground" />
              <p className="text-xs font-medium">No pages yet</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                Create a Markdown page in this local vault.
              </p>
              <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onCreate}>
                <Plus data-icon="inline-start" />
                New page
              </Button>
            </div>
          )
        ) : (
          <div ref={treeElementRef} role="tree" aria-label="Pages" onKeyDown={handleTreeKeyDown}>
            <div role="none" className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualTreeRows.map((virtualRow) => {
                const row = visibleTreeRows[virtualRow.index]!;
                return (
                  <div
                    key={virtualRow.key}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    role="none"
                    className="absolute left-0 top-0 h-7 w-full"
                    style={{ transform: `translateY(${virtualRow.start - treeScrollMargin}px)` }}
                  >
                    <TreeRowContent
                      row={row}
                      index={virtualRow.index}
                      expanded={expanded}
                      selectedId={selectedId}
                      selectedDocumentPath={selectedDocumentPath}
                      selectedFolderPath={selectedFolderPath}
                      activeTreeRowKey={activeTreeRowKey}
                      navigationLocked={navigationLocked || folderBusy || deleteFolderBusy}
                      rowRef={(element) => {
                        if (element === null) treeRowElementsRef.current.delete(row.key);
                        else treeRowElementsRef.current.set(row.key, element);
                      }}
                      onFocus={() => setFocusedTreeRowKey(row.key)}
                      onSelectFolder={setSelectedFolderPath}
                      onToggle={toggle}
                      onOpen={onOpen}
                      onOpenDocument={onOpenDocument}
                      onCreateInFolder={onCreateInFolder}
                      onCreateSubfolder={beginFolderCreate}
                      onRenameFolder={(folder) => beginFolderEdit('rename', folder)}
                      onMoveFolder={(folder) => beginFolderEdit('move', folder)}
                      onDeleteFolder={(folder) => void beginFolderDelete(folder)}
                      onRenameNote={onRenameNote}
                      onDeleteNote={onDeleteNote}
                      onActionAnnouncement={setActionAnnouncement}
                      noteChangeKind={row.kind === 'note' ? noteChangeByPath.get(row.note.path) : undefined}
                      folderChangeKind={row.kind === 'folder' ? folderChangeByPath.get(row.folder.path) : undefined}
                      dirtyDraft={row.kind === 'note' && row.note.id === dirtyNoteId}
                      byobOnline={byobOnline && !remoteActionBusy}
                      onPushNoteToSupabase={onSyncSingleItem ? (note) => void handleSingleNoteSync(note, 'push') : undefined}
                      onPullNoteFromSupabase={onSyncSingleItem ? (note) => void handleSingleNoteSync(note, 'pull') : undefined}
                      onDeleteNoteFromSupabase={onDeleteSingleRemoteItem ? (note) => {
                        setRemoteDeleteAlsoLocal(false);
                        setRemoteDeleteNote(note);
                      } : undefined}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <span className="sr-only" aria-live="polite">{actionAnnouncement}</span>
      </div>

      <Dialog open={folderDialog !== null} onOpenChange={(open) => { if (!open && !folderBusy) { setFolderDialog(null); setFolderSubmitError(null); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{folderDialog?.kind === 'create' ? 'Create folder' : folderDialog?.kind === 'move' ? 'Move folder' : 'Rename folder'}</DialogTitle>
            <DialogDescription>Folders live in your vault. Moving a folder keeps note identities and contents intact.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium" htmlFor="folder-name">Folder name
              <Input id="folder-name" autoFocus value={folderName} disabled={folderBusy || navigationLocked} onChange={(event) => setFolderName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitFolder(); } }} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">Parent folder
              <Select value={folderParent} disabled={folderBusy || navigationLocked} onValueChange={setFolderParent}>
                <SelectTrigger aria-label="Parent folder"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value="__root__">Vault root</SelectItem>
                  {folders.filter((path) => folderDialog?.folder === null || folderDialog === null || (path !== folderDialog.folder.storagePath && !path.startsWith(`${folderDialog.folder.storagePath}/`)))
                    .map((path) => <SelectItem key={path} value={path}>{path === 'notes' ? 'Notes (default note folder)' : path}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
          </div>
          {folderSubmitError === null ? null : <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive"><AlertCircle className="mt-0.5 size-3.5 shrink-0" /><span>{folderSubmitError}</span></div>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={folderBusy} onClick={() => setFolderDialog(null)}>Cancel</Button>
            <Button type="button" disabled={folderBusy || navigationLocked || folderName.trim() === ''} onClick={() => void submitFolder()}>{folderBusy ? 'Saving…' : folderDialog?.kind === 'create' ? 'Create folder' : folderDialog?.kind === 'move' ? 'Move folder' : 'Rename folder'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteFolder !== null} onOpenChange={(open) => { if (!open && !deleteFolderBusy) { setDeleteFolder(null); setDeleteImpact(null); setDeleteFolderError(null); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this folder and its contents?</AlertDialogTitle>
            <AlertDialogDescription>This permanently removes the folder and everything inside it from the local vault. This cannot be undone from Nodus.</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
            <div className="font-medium break-all">{deleteFolder?.storagePath}</div>
            {deleteFolderBusy && deleteImpact === null ? <p role="status" className="mt-1 text-muted-foreground">Inspecting contents…</p> : deleteImpact ? <p className="mt-1 text-muted-foreground">Contains {deleteImpact.notes} {deleteImpact.notes === 1 ? 'note' : 'notes'}, {deleteImpact.files} other {deleteImpact.files === 1 ? 'file' : 'files'}, and {deleteImpact.folders} nested {deleteImpact.folders === 1 ? 'folder' : 'folders'}.</p> : null}
          </div>
          {deleteFolderError === null ? null : <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive"><AlertCircle className="mt-0.5 size-3.5 shrink-0" /><span>{deleteFolderError}</span></div>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteFolderBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={deleteFolderBusy || deleteImpact === null || navigationLocked} onClick={(event) => { event.preventDefault(); void confirmFolderDelete(); }}>{deleteFolderBusy ? 'Deleting…' : 'Delete folder'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={remoteDeleteNote !== null}
        onOpenChange={(open) => {
          if (!open && !remoteActionBusy) {
            setRemoteDeleteNote(null);
            setRemoteDeleteAlsoLocal(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this file from Supabase?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the remote copy of <strong>{remoteDeleteNote?.title}</strong> (<code className="font-mono text-xs">{remoteDeleteNote?.path}</code>) from Supabase. Your local file stays on disk unless you check the option below.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={remoteDeleteAlsoLocal}
              disabled={remoteActionBusy}
              onCheckedChange={(checked) => setRemoteDeleteAlsoLocal(checked === true)}
            />
            <span>Also delete the local file from this vault</span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remoteActionBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remoteActionBusy}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmRemoteDelete();
              }}
            >
              {remoteActionBusy ? 'Deleting…' : 'Delete from Supabase'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TreeRowContent({
  row,
  index,
  expanded,
  selectedId,
  selectedDocumentPath,
  selectedFolderPath,
  activeTreeRowKey,
  navigationLocked,
  rowRef,
  onFocus,
  onSelectFolder,
  onToggle,
  onOpen,
  onOpenDocument,
  onCreateInFolder,
  onCreateSubfolder,
  onRenameFolder,
  onMoveFolder,
  onDeleteFolder,
  onRenameNote,
  onDeleteNote,
  onActionAnnouncement,
  noteChangeKind,
  folderChangeKind,
  dirtyDraft = false,
  byobOnline = false,
  onPushNoteToSupabase,
  onPullNoteFromSupabase,
  onDeleteNoteFromSupabase,
}: {
  row: VisibleTreeRow;
  index: number;
  expanded: ReadonlySet<string>;
  selectedId: string | null;
  selectedDocumentPath: string | null;
  selectedFolderPath: string | null;
  activeTreeRowKey: string | null;
  navigationLocked: boolean;
  rowRef: (element: HTMLButtonElement | null) => void;
  onFocus: () => void;
  onSelectFolder: (path: string) => void;
  onToggle: (path: string) => void;
  onOpen: (id: string) => void;
  onOpenDocument?: (document: WorkspaceDocument) => void;
  onCreateInFolder: (folder: string) => void;
  onCreateSubfolder: (parent?: string) => void;
  onRenameFolder: (folder: FolderNode) => void;
  onMoveFolder: (folder: FolderNode) => void;
  onDeleteFolder: (folder: FolderNode) => void;
  onRenameNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onActionAnnouncement: (message: string) => void;
  noteChangeKind?: ByobLocalChangeKind;
  folderChangeKind?: 'modified' | 'added';
  dirtyDraft?: boolean;
  byobOnline?: boolean;
  onPushNoteToSupabase?: (note: UiNoteSummary) => void;
  onPullNoteFromSupabase?: (note: UiNoteSummary) => void;
  onDeleteNoteFromSupabase?: (note: UiNoteSummary) => void;
}) {
  const isActive = row.key === activeTreeRowKey;
  const rowTabIndex = isActive ? 0 : -1;

  if (row.kind === 'folder') {
    const folder = row.folder;
    const open = expanded.has(folder.path);
    return <div className="group flex h-7 min-w-0 items-center rounded-[4px]">
      <Button
        ref={rowRef}
        type="button"
        variant="ghost"
        role="treeitem"
        data-tree-index={index}
        aria-expanded={open}
        aria-current={folder.path === selectedFolderPath ? 'location' : undefined}
        aria-level={row.depth + 1}
        aria-posinset={row.position}
        aria-setsize={row.setSize}
        aria-label={`${folder.name}, ${row.noteCount} ${row.noteCount === 1 ? 'page' : 'pages'}${folderChangeKind ? ', contains unsynced changes' : ''}`}
        tabIndex={rowTabIndex}
        className={cn(
          'h-7 min-w-0 flex-1 justify-start gap-1.5 rounded-[4px] pr-1 text-left text-[13px] font-normal text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
          folder.path === selectedFolderPath && 'bg-success/8 font-medium text-sidebar-foreground',
        )}
        style={{ paddingLeft: `${6 + row.depth * 16}px` }}
        onFocus={onFocus}
        onClick={() => { onSelectFolder(folder.path); onToggle(folder.path); }}
        disabled={navigationLocked}
      >
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
        {open ? <FolderOpen className="size-4 shrink-0 text-muted-foreground" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />}
        <span className={cn('min-w-0 flex-1 truncate', folderChangeKind && changeKindColorClass(folderChangeKind))}>{folder.name}</span>
        {folderChangeKind ? (
          <span
            className={cn('size-1.5 shrink-0 rounded-full', folderChangeKind === 'modified' ? 'bg-amber-500' : 'bg-emerald-500')}
            title={changeKindLabel(folderChangeKind)}
            aria-hidden="true"
          />
        ) : null}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" tabIndex={rowTabIndex} className="size-7 shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100" aria-label={`Actions for ${folder.name}`} title={`Actions for ${folder.name}`} disabled={navigationLocked} onClick={(event) => event.stopPropagation()}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-48">
          <DropdownMenuItem onSelect={() => onCreateInFolder(folder.storagePath)}><FilePlus />New note here</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onCreateSubfolder(folder.storagePath)}><FolderPlus />New subfolder</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onRenameFolder(folder)}><Pencil />Rename folder</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onMoveFolder(folder)}><Folder />Move folder</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => onDeleteFolder(folder)}><Trash2 />Delete folder</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>;
  }

  if (row.kind === 'html') {
    const document = row.document;
    const isSelected = document.path === selectedDocumentPath;
    return <div className="group flex h-7 min-w-0 items-center rounded-[4px]">
      <Button
        ref={rowRef}
        type="button"
        variant="ghost"
        role="treeitem"
        data-tree-index={index}
        aria-selected={isSelected}
        aria-label={`${document.name} (HTML document)`}
        aria-level={row.depth + 1}
        aria-posinset={row.position}
        aria-setsize={row.setSize}
        tabIndex={rowTabIndex}
        className={cn(
          'h-7 min-w-0 flex-1 shrink justify-start gap-1.5 rounded-[4px] pr-2 text-left text-[13px] font-normal',
          'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
          isSelected ? 'bg-success/12 font-medium text-sidebar-foreground' : 'text-sidebar-foreground/85',
        )}
        style={{ paddingLeft: `${6 + row.depth * 16 + 18}px` }}
        onFocus={onFocus}
        onClick={() => onOpenDocument?.({ id: document.id, path: document.path, name: document.name, kind: 'html' })}
        disabled={navigationLocked || !onOpenDocument}
        title={`${document.name}\n${document.path}`}
      >
        <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{document.name}</span>
        <span className="shrink-0 font-mono text-[10px] uppercase text-muted-foreground">HTML</span>
      </Button>
    </div>;
  }

  const note = row.note;
  const filename = note.path.split('/').at(-1);
  const changeTitleSuffix = noteChangeKind ? `\n${changeKindLabel(noteChangeKind)}` : '';
  return <div className="group flex h-7 min-w-0 items-center rounded-[4px]">
    <Button
      ref={rowRef}
      type="button"
      variant="ghost"
      role="treeitem"
      data-tree-index={index}
      aria-selected={note.id === selectedId}
      aria-label={`${note.title} (${filename})${noteChangeKind ? `, ${changeKindLabel(noteChangeKind)}` : ''}${dirtyDraft ? ', unsaved draft' : ''}`}
      aria-level={row.depth + 1}
      aria-posinset={row.position}
      aria-setsize={row.setSize}
      tabIndex={rowTabIndex}
      className={cn(
        'h-7 min-w-0 flex-1 shrink justify-start gap-1.5 rounded-[4px] pr-1 text-left text-[13px] font-normal',
        'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        note.id === selectedId ? 'bg-success/12 font-medium text-sidebar-foreground' : 'text-sidebar-foreground/85',
      )}
      style={{ paddingLeft: `${6 + row.depth * 16 + 18}px` }}
      onFocus={onFocus}
      onClick={() => onOpen(note.id)}
      title={`${note.title}\n${note.path}${changeTitleSuffix}`}
    >
      <PageIcon icon={note.icon} className="size-4 shrink-0 text-[13px]" />
      <span className={cn('min-w-0 flex-1 truncate', noteChangeKind && changeKindColorClass(noteChangeKind))}>{filename}</span>
      {dirtyDraft ? (
        <span
          className="size-1.5 shrink-0 rounded-full bg-amber-500"
          title="Unsaved draft — press Ctrl/Cmd+S to save"
          aria-hidden="true"
        />
      ) : null}
      {noteChangeKind ? (
        <span
          className={cn('shrink-0 font-mono text-[10px] font-semibold leading-none', changeKindColorClass(noteChangeKind))}
          title={changeKindLabel(noteChangeKind)}
          aria-hidden="true"
        >
          {changeKindCode(noteChangeKind)}
        </span>
      ) : null}
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          tabIndex={rowTabIndex}
          className={cn(
            'size-7 shrink-0 opacity-100 transition-opacity focus-visible:ring-2 focus-visible:ring-ring/80',
            note.id === selectedId
              ? 'md:opacity-70 md:hover:opacity-100 md:focus-visible:opacity-100'
              : 'md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100',
          )}
          aria-label={`Actions for ${note.title}`}
          title={`Actions for ${note.title}`}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="w-52">
        <DropdownMenuItem onSelect={() => onRenameNote(note.id)}><Pencil />Rename path</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => {
          if (typeof navigator === 'undefined' || navigator.clipboard?.writeText === undefined) {
            onActionAnnouncement('Clipboard access is unavailable.');
            return;
          }
          void navigator.clipboard.writeText(note.path).then(
            () => onActionAnnouncement(`Copied path for ${note.title}.`),
            () => onActionAnnouncement('Could not copy note path.'),
          );
        }}><Copy />Copy relative path</DropdownMenuItem>
        {byobOnline && (onPushNoteToSupabase || onPullNoteFromSupabase || onDeleteNoteFromSupabase) ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Supabase</DropdownMenuLabel>
            {onPushNoteToSupabase ? (
              <DropdownMenuItem onSelect={() => onPushNoteToSupabase(note)}>
                <CloudUpload />Push to Supabase
              </DropdownMenuItem>
            ) : null}
            {onPullNoteFromSupabase ? (
              <DropdownMenuItem onSelect={() => onPullNoteFromSupabase(note)}>
                <CloudDownload />Pull from Supabase
              </DropdownMenuItem>
            ) : null}
            {onDeleteNoteFromSupabase ? (
              <DropdownMenuItem variant="destructive" onSelect={() => onDeleteNoteFromSupabase(note)}>
                <Trash2 />Delete from Supabase…
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => onDeleteNote(note.id)}><Trash2 />Delete note</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
}

function SearchResultRow({
  result,
  selected,
  onOpen,
}: {
  result: UiSearchResult;
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  return (
    <Button
      variant="ghost"
      type="button"
      data-search-result="true"
      aria-label={`Open ${result.title}`}
      className={cn(
        'h-auto w-full items-stretch flex-col whitespace-normal rounded-[4px] px-2 py-1.5 text-left',
        'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/80',
        selected && 'bg-success/12 text-sidebar-foreground',
      )}
      onClick={() => onOpen(result.id)}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <PageIcon icon={result.icon} className="size-4 text-[13px]" />
        <span className="truncate text-[12.5px] font-medium">{result.title}</span>
      </span>
      <span className="block max-w-full truncate pl-[22px] text-[10px] text-muted-foreground">{result.path}</span>
      <span className="mt-0.5 line-clamp-2 pl-[22px] text-[11px] leading-snug text-muted-foreground">
        <SearchResultContext result={result} />
      </span>
    </Button>
  );
}
