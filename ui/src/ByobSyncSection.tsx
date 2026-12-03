import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Database,
  FolderSearch,
  GitCompare,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  ByobConflictResolution,
  ByobPurgeWorkspaceResult,
  ByobRemoteCheck,
  ByobRemoteInventory,
  ByobRemoteItem,
  ByobSyncMode,
  ByobSyncResult,
} from '../../src/storage/byob-sync';
import type { SupabaseConnectionCheckResult } from '../../src/storage/supabase-provider';
import type { UiByobSyncStatusResponse } from '../../src/ui-server/dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, ApiError } from './api';
import { changeKindCode, changeKindColorClass, changeKindLabel } from './syncChangeBadge';

export interface ByobSyncSectionProps {
  vaultPath?: string;
  onVaultSyncChange: () => void;
  onActivityChange?: (active: boolean) => void;
}

function errorMessageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return 'BYOB sync request failed.';
}

export function ByobSyncSection({
  vaultPath,
  onVaultSyncChange,
  onActivityChange,
}: ByobSyncSectionProps) {
  const [loading, setLoading] = useState(false);
  const [byobStatus, setByobStatus] = useState<UiByobSyncStatusResponse | null>(null);
  const [supabaseUrl, setSupabaseUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [workspaceId, setWorkspaceId] = useState('default');
  const [busyAction, setBusyAction] = useState<null | 'save' | 'test' | 'sync' | 'clear' | 'check' | 'remote-list' | 'remote-sync' | 'remote-delete' | 'purge'>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<SupabaseConnectionCheckResult | null>(null);
  const [remoteCheck, setRemoteCheck] = useState<ByobRemoteCheck | null>(null);
  const [remoteInventory, setRemoteInventory] = useState<ByobRemoteInventory | null>(null);
  const [remoteFilter, setRemoteFilter] = useState('');
  const [pendingDeleteItem, setPendingDeleteItem] = useState<ByobRemoteItem | null>(null);
  const [alsoDeleteLocal, setAlsoDeleteLocal] = useState(false);
  const [purgeDialogOpen, setPurgeDialogOpen] = useState(false);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [purgeDisconnect, setPurgeDisconnect] = useState(false);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<ByobSyncResult | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, ByobConflictResolution>>({});
  const [sqlOpen, setSqlOpen] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const loadStatus = useCallback(async () => {
    if (typeof api.byobSyncStatus !== 'function') return;
    setLoading(true);
    setError(null);
    try {
      const result = await api.byobSyncStatus();
      setByobStatus(result);
      if (result.config) {
        setSupabaseUrl(result.config.supabaseUrl);
        setWorkspaceId(result.config.workspaceId);
      } else {
        setSupabaseUrl('');
        setWorkspaceId('default');
      }
      setAnonKey('');
    } catch (err) {
      setError(errorMessageOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [vaultPath, loadStatus]);

  async function runBusy<T>(kind: 'save' | 'test' | 'sync' | 'clear' | 'check' | 'remote-list' | 'remote-sync' | 'remote-delete' | 'purge', task: () => Promise<T>): Promise<T | null> {
    setBusyAction(kind);
    onActivityChange?.(true);
    setError(null);
    try {
      return await task();
    } catch (err) {
      setError(errorMessageOf(err));
      return null;
    } finally {
      setBusyAction(null);
      onActivityChange?.(false);
    }
  }

  async function handleSave() {
    const saved = await runBusy('save', () =>
      api.saveByobSync({
        supabaseUrl: supabaseUrl.trim(),
        ...(anonKey.trim() === '' ? {} : { anonKey: anonKey.trim() }),
        workspaceId: workspaceId.trim() || 'default',
        enabled: true,
      }),
    );
    if (saved) {
      setByobStatus(saved);
      setAnonKey('');
      setCheckResult(null);
      onVaultSyncChange();
    }
  }

  async function handleTest() {
    setCheckResult(null);
    const result = await runBusy('test', () =>
      api.testByobSync({
        ...(supabaseUrl.trim() === '' ? {} : { supabaseUrl: supabaseUrl.trim() }),
        ...(anonKey.trim() === '' ? {} : { anonKey: anonKey.trim() }),
        ...(workspaceId.trim() === '' ? {} : { workspaceId: workspaceId.trim() }),
      }),
    );
    if (result) {
      setCheckResult(result);
    }
  }

  async function handleSync(mode: ByobSyncMode, applyResolutions = false) {
    const result = await runBusy('sync', () =>
      api.runByobSync({
        mode,
        ...(applyResolutions && Object.keys(resolutions).length > 0 ? { resolutions } : {}),
      }),
    );
    if (result) {
      setSyncResult(result);
      setRemoteCheck(null);
      if (result.conflicts.length === 0) {
        setResolutions({});
      } else {
        const nextChoices: Record<string, ByobConflictResolution> = {};
        for (const conflict of result.conflicts) {
          nextChoices[conflict.path] = resolutions[conflict.path] ?? 'keep-local';
        }
        setResolutions(nextChoices);
      }
      await loadStatus();
      onVaultSyncChange();
    }
  }

  async function handleDisconnect() {
    const cleared = await runBusy('clear', () => api.deleteByobSync());
    if (cleared) {
      setSupabaseUrl('');
      setAnonKey('');
      setWorkspaceId('default');
      setCheckResult(null);
      setRemoteCheck(null);
      setSyncResult(null);
      setResolutions({});
      await loadStatus();
      onVaultSyncChange();
    }
  }

  async function handleCheckRemote() {
    const diff = await runBusy('check', () => api.checkByobRemote());
    if (diff) setRemoteCheck(diff);
  }

  async function handleLoadRemoteInventory() {
    setDeleteNotice(null);
    const inventory = await runBusy('remote-list', () => api.byobRemoteItems());
    if (inventory) setRemoteInventory(inventory);
  }

  async function handleSyncSingleItem(path: string, kind: 'file' | 'binary', mode: 'push' | 'pull') {
    setDeleteNotice(null);
    const result = await runBusy('remote-sync', () => api.syncByobItem({ path, kind, mode }));
    if (result) {
      setDeleteNotice(
        mode === 'push'
          ? `Pushed "${result.path}" to Supabase.`
          : `Pulled "${result.path}" from Supabase.`,
      );
      await loadStatus();
      if (remoteInventory) {
        const refreshed = await api.byobRemoteItems().catch(() => null);
        if (refreshed) setRemoteInventory(refreshed);
      }
      onVaultSyncChange();
    }
  }

  async function handleConfirmDeleteRemoteItem() {
    if (!pendingDeleteItem) return;
    const item = pendingDeleteItem;
    const deleteLocal = alsoDeleteLocal;
    setPendingDeleteItem(null);
    setAlsoDeleteLocal(false);
    const result = await runBusy('remote-delete', () =>
      api.deleteByobRemoteItem({ path: item.path, kind: item.kind, alsoDeleteLocal: deleteLocal }),
    );
    if (result) {
      setRemoteInventory((current) =>
        current
          ? {
              ...current,
              items: current.items.filter((entry) => !(entry.path === item.path && entry.kind === item.kind)),
              fileCount: item.kind === 'file' ? Math.max(0, current.fileCount - 1) : current.fileCount,
              binaryCount: item.kind === 'binary' ? Math.max(0, current.binaryCount - 1) : current.binaryCount,
            }
          : null,
      );
      setDeleteNotice(
        result.deletedLocal
          ? `Deleted "${result.path}" from Supabase and local vault.`
          : `Deleted "${result.path}" from Supabase (local copy kept).`,
      );
      await loadStatus();
      onVaultSyncChange();
    }
  }

  async function handleConfirmPurgeWorkspace() {
    const activeWorkspace = byobStatus?.config?.workspaceId ?? workspaceId.trim();
    if (!activeWorkspace || purgeConfirmText.trim() !== activeWorkspace) return;
    const shouldDisconnect = purgeDisconnect;
    setPurgeDialogOpen(false);
    setPurgeConfirmText('');
    setPurgeDisconnect(false);
    const result: ByobPurgeWorkspaceResult | null = await runBusy('purge', () =>
      api.purgeByobRemoteWorkspace({ confirmWorkspaceId: activeWorkspace, disconnect: shouldDisconnect }),
    );
    if (result) {
      setRemoteInventory(null);
      setRemoteCheck(null);
      setSyncResult(null);
      setDeleteNotice(
        `Deleted ${result.deletedFiles} remote files and ${result.deletedAttachments} remote attachments from Supabase workspace "${result.workspaceId}"${result.structuredTablesCleared ? ' (including structured tables)' : ''}${result.disconnected ? ' and disconnected.' : '.'}`,
      );
      await loadStatus();
      onVaultSyncChange();
    }
  }

  async function handleCopySql() {
    if (!byobStatus?.setupSql) return;
    try {
      await navigator.clipboard.writeText(byobStatus.setupSql);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      setError('Clipboard access denied. Expand and copy the setup SQL manually.');
    }
  }

  const configured = byobStatus?.configured === true;
  const hasStoredKey = byobStatus?.config?.hasAnonKey === true;
  const canSave = supabaseUrl.trim() !== '' && (anonKey.trim() !== '' || hasStoredKey) && busyAction === null;

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium">
            <Cloud className="size-3.5 text-muted-foreground" />
            <span>Bring Your Own Supabase (BYOB Sync)</span>
            {configured ? (
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">Configured</Badge>
            ) : (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">Optional</Badge>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Sync this vault with your own Supabase Postgres table (<code>nodus_files</code>) and Storage bucket (<code>nodus-attachments</code>).
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => setSqlOpen((open) => !open)}
        >
          <Database data-icon="inline-start" />
          {sqlOpen ? 'Hide Setup SQL' : '1-Click SQL Setup'}
        </Button>
      </div>

      {sqlOpen && byobStatus?.setupSql ? (
        <div className="rounded-md border bg-muted/25 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium">Run once in your Supabase SQL Editor</span>
            <Button type="button" variant="outline" size="xs" onClick={() => void handleCopySql()}>
              {copiedSql ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
              {copiedSql ? 'Copied SQL' : 'Copy SQL'}
            </Button>
          </div>
          <pre className="max-h-48 overflow-auto rounded border bg-background p-2 font-mono text-[10.5px] leading-relaxed">
            {byobStatus.setupSql}
          </pre>
        </div>
      ) : null}

      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <label className="text-[11px] font-medium text-muted-foreground" htmlFor="byob-supabase-url">
            Supabase Project URL
          </label>
          <Input
            id="byob-supabase-url"
            value={supabaseUrl}
            onChange={(event) => setSupabaseUrl(event.target.value)}
            placeholder="https://your-project.supabase.co"
            spellCheck={false}
            disabled={loading || busyAction !== null}
            className="h-8 font-mono text-[11px]"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
          <div className="grid gap-1.5">
            <label className="text-[11px] font-medium text-muted-foreground" htmlFor="byob-anon-key">
              Anon Key {byobStatus?.config?.anonKeyPreview ? `(${byobStatus.config.anonKeyPreview})` : ''}
            </label>
            <Input
              id="byob-anon-key"
              type="password"
              value={anonKey}
              onChange={(event) => setAnonKey(event.target.value)}
              placeholder={hasStoredKey ? 'Saved locally — enter only to replace' : 'eyJhbGciOi…'}
              spellCheck={false}
              disabled={loading || busyAction !== null}
              className="h-8 font-mono text-[11px]"
            />
          </div>
          <div className="grid gap-1.5">
            <label className="text-[11px] font-medium text-muted-foreground" htmlFor="byob-workspace-id">
              Workspace ID
            </label>
            <Input
              id="byob-workspace-id"
              value={workspaceId}
              onChange={(event) => setWorkspaceId(event.target.value)}
              placeholder="default"
              spellCheck={false}
              disabled={loading || busyAction !== null}
              className="h-8 font-mono text-[11px]"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={!canSave} onClick={() => void handleSave()}>
          {busyAction === 'save' ? <Loader2 data-icon="inline-start" className="animate-spin" /> : null}
          {busyAction === 'save' ? 'Saving…' : 'Save Supabase Config'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busyAction !== null || (!canSave && !configured)}
          onClick={() => void handleTest()}
        >
          {busyAction === 'test' ? <Loader2 data-icon="inline-start" className="animate-spin" /> : null}
          {busyAction === 'test' ? 'Testing…' : 'Test Connection'}
        </Button>
        {byobStatus?.config ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void runBusy('save', () => api.saveByobSync({ enabled: !configured })).then((saved) => {
                if (saved) {
                  setByobStatus(saved);
                  onVaultSyncChange();
                }
              })}
            >
              {configured ? 'Pause (Local Mode)' : 'Resume Online Mode'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void handleDisconnect()}
            >
              <Trash2 data-icon="inline-start" />
              Disconnect
            </Button>
          </>
        ) : null}
      </div>

      {configured ? (
        <>
          <Separator />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-muted-foreground">
              {byobStatus?.lastSyncAt
                ? `Last synced ${byobStatus.lastSyncAt} · ${byobStatus.trackedCount} tracked files`
                : 'Ready to perform initial sync with your Supabase backend.'}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => void handleCheckRemote()}
                title="Compare local and remote hashes once; nothing is polled"
              >
                {busyAction === 'check' ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <GitCompare data-icon="inline-start" />}
                {busyAction === 'check' ? 'Checking…' : 'Check remote'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => void handleLoadRemoteInventory()}
                title="Inspect or delete individual synced files in Supabase"
              >
                {busyAction === 'remote-list' ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <FolderSearch data-icon="inline-start" />}
                {busyAction === 'remote-list' ? 'Loading…' : 'Manage remote data'}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => void handleSync('two-way')}
              >
                {busyAction === 'sync' ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <RefreshCw data-icon="inline-start" />}
                Sync Now
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => void handleSync('push')}
              >
                Push Local
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => void handleSync('pull')}
              >
                Pull Remote
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => {
                  setPurgeConfirmText('');
                  setPurgeDisconnect(false);
                  setPurgeDialogOpen(true);
                }}
              >
                <Trash2 data-icon="inline-start" />
                Delete remote data
              </Button>
            </div>
          </div>
          {byobStatus?.pendingChanges ? (
            <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
              {byobStatus.pendingChanges.total === 0 ? (
                <div className="flex items-center gap-1.5 text-success">
                  <CheckCircle2 className="size-3.5 shrink-0" />
                  <span>All tracked local files match the last Supabase sync snapshot.</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                    <span>Local changes pending sync ({byobStatus.pendingChanges.total})</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {byobStatus.pendingChanges.modified}M · {byobStatus.pendingChanges.added}U · {byobStatus.pendingChanges.deleted}D
                    </span>
                  </div>
                  <ul className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                    {byobStatus.pendingChanges.changes.slice(0, 20).map((change) => (
                      <li key={change.path} className="flex items-center gap-2">
                        <span className={`w-3.5 shrink-0 text-center font-semibold ${changeKindColorClass(change.kind)}`} title={changeKindLabel(change.kind)}>
                          {changeKindCode(change.kind)}
                        </span>
                        <span className="min-w-0 flex-1 truncate" title={change.path}>{change.path}</span>
                        <div className="flex shrink-0 items-center gap-1">
                          {change.kind !== 'deleted' ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="h-5 px-1.5 font-sans text-[10px]"
                              disabled={busyAction !== null}
                              title={`Push ${change.path} to Supabase`}
                              onClick={() => void handleSyncSingleItem(change.path, 'file', 'push')}
                            >
                              <CloudUpload className="size-3" />
                              Push
                            </Button>
                          ) : null}
                          {change.kind !== 'added' ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="h-5 px-1.5 font-sans text-[10px] text-destructive hover:text-destructive"
                              disabled={busyAction !== null}
                              title={`Delete ${change.path} from Supabase`}
                              onClick={() => {
                                setAlsoDeleteLocal(false);
                                setPendingDeleteItem({
                                  path: change.path,
                                  kind: 'file',
                                  contentHash: '',
                                  size: null,
                                  updatedAt: null,
                                  existsLocally: change.kind !== 'deleted',
                                });
                              }}
                            >
                              <Trash2 className="size-3" />
                              Delete remote
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                    {byobStatus.pendingChanges.changes.length > 20 ? (
                      <li className="text-muted-foreground">+{byobStatus.pendingChanges.changes.length - 20} more files…</li>
                    ) : null}
                  </ul>
                </div>
              )}
            </div>
          ) : null}
          {remoteCheck ? (() => {
            const groups = [...remoteCheck.conflicts, ...remoteCheck.ahead, ...remoteCheck.behind];
            return (
              <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs" aria-label="Supabase remote comparison">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    Remote check · {remoteCheck.ahead.length} ahead · {remoteCheck.behind.length} behind · {remoteCheck.conflicts.length} conflicting
                  </span>
                  <Button type="button" variant="ghost" size="xs" onClick={() => setRemoteCheck(null)}>Dismiss</Button>
                </div>
                {groups.length === 0 ? (
                  <p className="mt-1 flex items-center gap-1.5 text-success">
                    <CheckCircle2 className="size-3.5 shrink-0" />
                    Local files and Supabase match ({remoteCheck.unchanged} unchanged).
                  </p>
                ) : (
                  <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                    {groups.slice(0, 12).map((entry) => (
                      <li key={`${entry.state}:${entry.path}`} className="rounded border bg-background/60 p-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <Badge
                            variant={entry.state === 'conflict' ? 'destructive' : 'outline'}
                            className="shrink-0 text-[10px] uppercase"
                          >
                            {entry.state}
                          </Badge>
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={entry.path}>{entry.path}</span>
                        </div>
                        {entry.localPreview !== null || entry.remotePreview !== null ? (
                          <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted-foreground">Local</p>
                              <pre className="mt-0.5 max-h-28 overflow-auto rounded bg-muted/50 p-1.5 font-mono text-[10px] whitespace-pre-wrap break-words">{entry.localPreview ?? '—'}</pre>
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted-foreground">Remote</p>
                              <pre className="mt-0.5 max-h-28 overflow-auto rounded bg-muted/50 p-1.5 font-mono text-[10px] whitespace-pre-wrap break-words">{entry.remotePreview ?? '—'}</pre>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-1 text-[10px] text-muted-foreground">Binary asset — compare hashes only.</p>
                        )}
                      </li>
                    ))}
                    {groups.length > 12 ? <li className="text-muted-foreground">+{groups.length - 12} more files…</li> : null}
                  </ul>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Checked {remoteCheck.checkedAt} · {remoteCheck.unchanged} unchanged. This is a one-off check; run it again after remote edits.
                </p>
              </div>
            );
          })() : null}
          {remoteInventory ? (() => {
            const needle = remoteFilter.trim().toLowerCase();
            const filtered = needle === ''
              ? remoteInventory.items
              : remoteInventory.items.filter((item) => item.path.toLowerCase().includes(needle));
            return (
              <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs" aria-label="Supabase remote data">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    Supabase workspace <code>{remoteInventory.workspaceId}</code> · {remoteInventory.fileCount} files · {remoteInventory.binaryCount} attachments
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button type="button" variant="outline" size="xs" disabled={busyAction !== null} onClick={() => void handleLoadRemoteInventory()}>
                      Refresh
                    </Button>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setRemoteInventory(null)}>
                      Close
                    </Button>
                  </div>
                </div>
                {remoteInventory.items.length > 0 ? (
                  <Input
                    value={remoteFilter}
                    onChange={(event) => setRemoteFilter(event.target.value)}
                    placeholder="Filter remote paths…"
                    aria-label="Filter remote paths"
                    className="h-7 font-mono text-[11px]"
                  />
                ) : null}
                {filtered.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    {remoteInventory.items.length === 0
                      ? 'No synced files or attachments are stored in Supabase for this workspace.'
                      : 'No remote items match that filter.'}
                  </p>
                ) : (
                  <div className="max-h-72 overflow-auto rounded border bg-background">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="h-8 text-[11px]">Path</TableHead>
                          <TableHead className="h-8 w-24 text-[11px]">Type</TableHead>
                          <TableHead className="h-8 w-24 text-[11px]">Local</TableHead>
                          <TableHead className="h-8 w-36 text-right text-[11px]">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filtered.slice(0, 100).map((item) => (
                          <TableRow key={`${item.kind}:${item.path}`}>
                            <TableCell className="max-w-[260px] truncate py-1.5 font-mono text-[11px]" title={item.path}>
                              {item.path}
                            </TableCell>
                            <TableCell className="py-1.5">
                              <Badge variant="outline" className="text-[10px]">
                                {item.kind === 'binary' ? 'Attachment' : 'File'}
                              </Badge>
                            </TableCell>
                            <TableCell className="py-1.5 text-[11px] text-muted-foreground">
                              {item.existsLocally ? 'Present' : 'Remote only'}
                            </TableCell>
                            <TableCell className="py-1.5 text-right">
                              <div className="inline-flex items-center justify-end gap-0.5">
                                {item.existsLocally ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    disabled={busyAction !== null}
                                    aria-label={`Push ${item.path} to Supabase`}
                                    title={`Push local ${item.path} to Supabase`}
                                    onClick={() => void handleSyncSingleItem(item.path, item.kind, 'push')}
                                  >
                                    <CloudUpload className="size-3.5" />
                                  </Button>
                                ) : null}
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  disabled={busyAction !== null}
                                  aria-label={`Pull ${item.path} from Supabase`}
                                  title={`Pull ${item.path} from Supabase`}
                                  onClick={() => void handleSyncSingleItem(item.path, item.kind, 'pull')}
                                >
                                  <CloudDownload className="size-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  className="text-destructive hover:text-destructive"
                                  disabled={busyAction !== null}
                                  aria-label={`Delete ${item.path} from Supabase`}
                                  title={`Delete ${item.path} from Supabase`}
                                  onClick={() => {
                                    setAlsoDeleteLocal(false);
                                    setPendingDeleteItem(item);
                                  }}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {filtered.length > 100 ? (
                      <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
                        Showing first 100 of {filtered.length} items. Narrow the filter to see others.
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })() : null}
        </>
      ) : null}

      {deleteNotice !== null ? (
        <div role="status" className="flex items-start gap-2 rounded-md border border-success/30 bg-success/5 px-2.5 py-2 text-xs text-foreground">
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
          <span>{deleteNotice}</span>
        </div>
      ) : null}

      {error !== null ? (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {checkResult !== null ? (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
            checkResult.ok
              ? 'border-success/30 bg-success/5 text-foreground'
              : 'border-amber-500/40 bg-amber-500/5 text-foreground'
          }`}
        >
          {checkResult.ok ? (
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
          ) : (
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          )}
          <span>{checkResult.message}</span>
        </div>
      ) : null}

      {syncResult !== null ? (
        <div role="status" className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs">
          <div className="font-medium">
            Sync complete ({syncResult.mode}): {syncResult.pushed.length} pushed, {syncResult.pulled.length} pulled, {syncResult.deletedRemote.length + syncResult.deletedLocal.length} deleted, {syncResult.unchangedCount} unchanged
          </div>
          {syncResult.conflicts.length > 0 ? (
            <div className="space-y-2 border-t pt-2">
              <div className="font-medium text-amber-700 dark:text-amber-300">
                {syncResult.conflicts.length} {syncResult.conflicts.length === 1 ? 'conflict needs' : 'conflicts need'} resolution:
              </div>
              {syncResult.conflicts.map((conflict) => (
                <div key={conflict.path} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background px-2 py-1.5">
                  <span className="truncate font-mono text-[11px]">{conflict.path}</span>
                  <select
                    aria-label={`Resolution for ${conflict.path}`}
                    value={resolutions[conflict.path] ?? 'keep-local'}
                    onChange={(event) => {
                      const val = event.target.value as ByobConflictResolution;
                      setResolutions((current) => ({ ...current, [conflict.path]: val }));
                    }}
                    className="h-7 rounded border bg-background px-2 text-[11px]"
                  >
                    <option value="keep-local">Keep local</option>
                    <option value="keep-remote">Keep remote</option>
                    <option value="skip">Skip</option>
                  </select>
                </div>
              ))}
              <Button
                type="button"
                size="xs"
                disabled={busyAction !== null}
                onClick={() => void handleSync('two-way', true)}
              >
                Apply Conflict Resolutions
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <AlertDialog
        open={pendingDeleteItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDeleteItem(null);
            setAlsoDeleteLocal(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete item from Supabase?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <code className="font-mono text-xs">{pendingDeleteItem?.path}</code> from your Supabase workspace.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingDeleteItem?.existsLocally ? (
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={alsoDeleteLocal}
                onCheckedChange={(checked) => setAlsoDeleteLocal(checked === true)}
              />
              <span>Also delete the local file from this vault</span>
            </label>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void handleConfirmDeleteRemoteItem()}
            >
              Delete from Supabase
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={purgeDialogOpen}
        onOpenChange={(open) => {
          setPurgeDialogOpen(open);
          if (!open) {
            setPurgeConfirmText('');
            setPurgeDisconnect(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all synced data from Supabase?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes all synced files, structured tables, and attachments for workspace{' '}
              <code className="font-mono text-xs">{byobStatus?.config?.workspaceId ?? workspaceId}</code> in Supabase.
              Your local vault files on disk will not be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <div className="grid gap-1.5">
              <label className="text-xs font-medium" htmlFor="byob-purge-confirm">
                Type <code className="font-mono">{byobStatus?.config?.workspaceId ?? workspaceId}</code> to confirm
              </label>
              <Input
                id="byob-purge-confirm"
                value={purgeConfirmText}
                onChange={(event) => setPurgeConfirmText(event.target.value)}
                placeholder={byobStatus?.config?.workspaceId ?? workspaceId}
                spellCheck={false}
                className="h-8 font-mono text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={purgeDisconnect}
                onCheckedChange={(checked) => setPurgeDisconnect(checked === true)}
              />
              <span>Also disconnect this vault from Supabase after wiping</span>
            </label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={purgeConfirmText.trim() !== (byobStatus?.config?.workspaceId ?? workspaceId).trim()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void handleConfirmPurgeWorkspace()}
            >
              Wipe remote workspace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
