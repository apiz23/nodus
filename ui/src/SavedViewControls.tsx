import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { diagnoseDatabaseView, serializeDatabaseView, type DatabaseView, type DatabaseViewType } from '../../src/database/database-view';
import type { UiDatabase, UiDatabaseView, UiDatabaseViewOrder } from '../../src/ui-server/dto';
import { ApiError, api } from './api';
import { moveSavedViewId } from './saved-view-order';

import { defaultView, type ViewConfiguration } from './database-view-layout';
const NO_VIEW = '__unsaved__';

/**
 * Keyboard-accessible reordering: each view has real up/down buttons with
 * explicit accessible names, so no pointer drag is required.
 */
export function SavedViewOrderControls({ views, disabled, onMove }: {
  views: UiDatabaseView[];
  disabled: boolean;
  onMove: (viewId: string, delta: -1 | 1) => void;
}) {
  if (views.length < 2) return null;
  return <div role="group" aria-label="Reorder saved views" className="flex flex-col gap-1 rounded-md border p-2">
    <p className="text-xs font-medium">View order</p>
    <ul className="flex flex-col gap-1 text-xs">
      {views.map((item, index) => <li key={item.view.id} className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1 truncate" title={item.view.name}>{item.view.name}</span>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${item.view.name} up`} disabled={disabled || index === 0} onClick={() => onMove(item.view.id, -1)}>↑</Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${item.view.name} down`} disabled={disabled || index === views.length - 1} onClick={() => onMove(item.view.id, 1)}>↓</Button>
      </li>)}
    </ul>
  </div>;
}

export function SavedViewControls({ database, vaultKey, configuration, onApply, onReady, busy, hasNoteDraft, saving, setSaving }: {
  database: UiDatabase;
  vaultKey: string;
  configuration: ViewConfiguration;
  onApply: (view: DatabaseView | null) => void;
  onReady: () => void;
  busy: boolean;
  hasNoteDraft: boolean;
  saving: boolean;
  setSaving: (saving: boolean) => void;
}) {
  const [views, setViews] = useState<UiDatabaseView[]>([]);
  const [order, setOrder] = useState<UiDatabaseViewOrder | null>(null);
  const [active, setActive] = useState<UiDatabaseView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [dialog, setDialog] = useState<'create' | 'rename' | 'duplicate' | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<DatabaseViewType>('table');
  const [confirm, setConfirm] = useState<'delete' | 'reload' | 'reset' | { switchTo: string } | null>(null);
  const alive = useRef(true);
  const loadGeneration = useRef(0);
  const dialogTrigger = useRef<HTMLElement | null>(null);
  const confirmationTrigger = useRef<HTMLElement | null>(null);
  const selectorRef = useRef<HTMLButtonElement | null>(null);
  const applyRef = useRef(onApply);
  applyRef.current = onApply;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const preferenceKey = JSON.stringify(['nodus.savedView', vaultKey, database.id]);
  const disabled = busy || saving || loading;
  const writeDisabled = disabled || hasNoteDraft;
  const normalized = (view: ViewConfiguration) => JSON.stringify({ type: view.type ?? 'table', settings: view.settings ?? {}, sort: view.sort, sorts: view.sorts ?? [view.sort], filters: view.filters, visiblePropertyIds: view.visiblePropertyIds });
  const dirty = normalized(active?.view ?? defaultView(database)) !== normalized(configuration);

  function apply(saved: UiDatabaseView | null) {
    setActive(saved); setStale(false); setError(null); setNotice(null);
    applyRef.current(saved?.view ?? null);
    try { localStorage.setItem(preferenceKey, saved?.view.id ?? ''); } catch { /* Preference storage is optional. */ }
  }

  async function load() {
    const generation = ++loadGeneration.current;
    const current = () => alive.current && generation === loadGeneration.current;
    setLoading(true); setError(null);
    try {
      const result = await api.databaseViews(database.id);
      if (!current()) return;
      setViews(result.views);
      setOrder(result.order);
      let preferred: string | null = null;
      try { preferred = localStorage.getItem(preferenceKey); } catch { /* Optional preference. */ }
      apply(preferred === '' ? null : result.views.find((item) => item.view.id === preferred) ?? result.views[0] ?? null);
    } catch (cause) { if (current()) setError(message(cause)); }
    finally { if (current()) { setLoading(false); readyRef.current(); } }
  }

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; loadGeneration.current += 1; };
  }, []); // The parent keys this component by vault and database identity.

  function switchTo(id: string) {
    const saved = views.find((item) => item.view.id === id) ?? null;
    apply(saved);
  }

  async function refreshOrder() {
    try {
      const result = await api.databaseViews(database.id);
      if (!alive.current) return;
      setViews(result.views);
      setOrder(result.order);
    } catch {
      // The next load or reorder retries; a failed refresh must not hide the
      // write that already succeeded.
    }
  }

  async function moveView(viewId: string, delta: -1 | 1) {
    if (writeDisabled || stale || order === null) return;
    const viewIds = moveSavedViewId(views.map((item) => item.view.id), viewId, delta);
    if (viewIds === null) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const result = await api.reorderDatabaseViews(database.id, viewIds, order.contentHash);
      if (!alive.current) return;
      setOrder(result.order);
      setViews((previous) => result.order.viewIds.flatMap((id) => previous.find((item) => item.view.id === id) ?? []));
      setNotice('View order saved.');
    } catch (cause) {
      if (!alive.current) return;
      setError(message(cause));
      if (cause instanceof ApiError && cause.code === 'STALE_WRITE') setStale(true);
    } finally { if (alive.current) setSaving(false); }
  }

  async function write(mode: 'save' | 'create' | 'rename' | 'duplicate') {
    if (writeDisabled || stale) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      let result: { view: UiDatabaseView };
      if (mode === 'duplicate') {
        if (!active) return;
        result = await api.duplicateDatabaseView(database.id, active.view.id, crypto.randomUUID(), name.trim(), active.contentHash);
      } else {
        const draft: DatabaseView = {
          id: active?.view.id ?? crypto.randomUUID(), databaseId: database.id,
          name: mode === 'save' ? active?.view.name ?? '' : name.trim(),
          ...(mode === 'create' ? defaultView(database, type) : configuration),
        };
        if (mode === 'create') draft.id = crypto.randomUUID();
        serializeDatabaseView(draft);
        const issues = diagnoseDatabaseView(draft, database);
        if (issues.length) throw new Error(issues.map((issue) => issue.message).join(' '));
        result = mode === 'create' ? await api.createDatabaseView(draft) : await api.replaceDatabaseView(draft, active?.contentHash ?? '');
      }
      if (!alive.current) return;
      setViews((previous) => [...previous.filter((item) => item.view.id !== result.view.view.id), result.view]);
      apply(result.view); setDialog(null); setNotice('View saved to this vault.');
      await refreshOrder();
    } catch (cause) {
      if (!alive.current) return;
      setError(message(cause));
      if (cause instanceof ApiError && cause.code === 'STALE_WRITE') setStale(true);
    } finally { if (alive.current) setSaving(false); }
  }

  async function confirmAction() {
    const action = confirm;
    setConfirm(null);
    if (typeof action === 'object' && action !== null) { switchTo(action.switchTo); return; }
    if (action === 'reset') {
      onApply({ ...(active?.view ?? { id: '', databaseId: database.id, name: '' }), ...defaultView(database, configuration.type ?? 'table') });
      return;
    }
    if (!active || disabled) return;
    setSaving(true); setError(null);
    try {
      if (action === 'reload') {
        const result = await api.databaseView(database.id, active.view.id);
        if (alive.current) {
          setViews((previous) => previous.map((item) => item.view.id === result.view.view.id ? result.view : item));
          apply(result.view);
        }
      } else if (action === 'delete') {
        await api.deleteDatabaseView(database.id, active.view.id, active.contentHash);
        if (alive.current) { setViews((previous) => previous.filter((item) => item.view.id !== active.view.id)); apply(null); setNotice('View deleted. Notes were kept.'); await refreshOrder(); }
      }
    } catch (cause) { if (alive.current) { setError(message(cause)); if (cause instanceof ApiError && cause.code === 'STALE_WRITE') setStale(true); } }
    finally { if (alive.current) setSaving(false); }
  }

  function openDialog(mode: 'create' | 'rename' | 'duplicate') {
    dialogTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setName(mode === 'create' ? 'New view' : mode === 'duplicate' ? `${active?.view.name ?? 'View'} copy` : active?.view.name ?? '');
    setType('table'); setError(null); setDialog(mode);
  }

  function askConfirmation(action: NonNullable<typeof confirm>) {
    confirmationTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirm(action);
  }

  return <section aria-label="Saved database views" className="my-3 flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <div role="tablist" aria-label="Saved views" className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {views.length === 0 ? <span className="rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground">No saved views yet</span> : null}
        {views.map((item) => {
          const isActive = active?.view.id === item.view.id;
          return (
            <Button
              key={item.view.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              variant={isActive ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 gap-1.5"
              title={`${item.view.name} · ${item.view.type ?? 'table'}`}
              disabled={disabled}
              onClick={() => {
                if (isActive) return;
                if (dirty || hasNoteDraft) askConfirmation({ switchTo: item.view.id });
                else switchTo(item.view.id);
              }}
            >
              {item.view.name}
            </Button>
          );
        })}
        <Button ref={selectorRef} type="button" variant="ghost" size="sm" className="h-7 text-muted-foreground" disabled={writeDisabled} onClick={() => openDialog('create')}>
          <Plus className="size-3.5" data-icon="inline-start" />
          New view
        </Button>
      </div>
      {active ? <Button size="sm" className="h-7" disabled={writeDisabled || stale || !dirty} onClick={() => void write('save')}>{saving ? 'Saving…' : 'Save view'}</Button> : null}
      {active ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="View actions" title="View actions" disabled={writeDisabled || stale}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem disabled={writeDisabled || stale} onSelect={() => openDialog('rename')}>Rename view</DropdownMenuItem>
            <DropdownMenuItem disabled={writeDisabled || stale} onSelect={() => openDialog('duplicate')}>Duplicate view</DropdownMenuItem>
            <DropdownMenuItem disabled={writeDisabled || stale} onSelect={() => askConfirmation('delete')}>Delete view</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={writeDisabled} onSelect={() => askConfirmation('reload')}>Reload saved view</DropdownMenuItem>
            <DropdownMenuItem disabled={writeDisabled} onSelect={() => askConfirmation('reset')}>Reset view settings</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
    {views.length > 1 ? (
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none py-0.5">Reorder views</summary>
        <div className="mt-1">
          <SavedViewOrderControls views={views} disabled={writeDisabled || stale} onMove={(id, delta) => void moveView(id, delta)} />
        </div>
      </details>
    ) : null}
    {loading ? <p role="status" className="text-xs text-muted-foreground">Loading saved views…</p> : null}
    {dirty ? <p role="status" className="text-xs text-muted-foreground">View settings have unsaved changes.</p> : null}
    {notice ? <p role="status" className="text-xs text-muted-foreground">{notice}</p> : null}
    {error ? <div role="alert" className="text-xs text-destructive">{error}{stale ? ' Your settings are still here. Reload the saved view before making another write.' : ''}{loading === false && active === null ? <Button variant="link" size="sm" onClick={() => void load()}>Retry loading views</Button> : null}</div> : null}
    <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !saving) setDialog(null); }}>
      <DialogContent showCloseButton={!saving} onCloseAutoFocus={(event) => { event.preventDefault(); if (dialogTrigger.current?.isConnected) dialogTrigger.current.focus(); else selectorRef.current?.focus(); }} onEscapeKeyDown={(event) => { if (saving) event.preventDefault(); }} onPointerDownOutside={(event) => { if (saving) event.preventDefault(); }}>
        <DialogHeader><DialogTitle>{dialog === 'create' ? 'Create saved view' : dialog === 'rename' ? 'Rename saved view' : 'Duplicate saved view'}</DialogTitle>
          <DialogDescription>{dialog === 'duplicate' ? 'Copies the last saved settings into a new file. Unsaved settings are not copied.' : 'View configuration is stored as portable JSON. Note contents are not changed.'}</DialogDescription></DialogHeader>
        <label className="flex flex-col gap-1 text-xs">View name<Input autoFocus value={name} disabled={saving} onChange={(event) => setName(event.currentTarget.value)} /></label>
        {dialog === 'create' ? <div className="flex flex-col gap-1 text-xs">
          <span>View type</span>
          <Select value={type} disabled={saving} onValueChange={(value) => setType(value as DatabaseViewType)}>
            <SelectTrigger className="w-full" aria-label="View type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="table">Table</SelectItem>
              <SelectItem value="list">List</SelectItem>
              <SelectItem value="gallery">Gallery</SelectItem>
              <SelectItem value="kanban" disabled={!database.properties.some((property) => property.type === 'select')}>Kanban (Select property)</SelectItem>
              <SelectItem value="calendar" disabled={!database.properties.some((property) => property.type === 'date')}>Calendar (Date property)</SelectItem>
            </SelectContent>
          </Select>
        </div> : null}
        {dialog === 'rename' && dirty ? <p className="text-xs text-muted-foreground">Renaming also saves your current view settings.</p> : null}
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        <DialogFooter><Button variant="outline" disabled={saving} onClick={() => setDialog(null)}>Cancel</Button><Button disabled={saving || stale || !name.trim()} onClick={() => { if (dialog) void write(dialog); }}>{saving ? 'Saving…' : dialog === 'create' ? 'Create view' : dialog === 'rename' ? 'Rename and save' : 'Create duplicate'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}><AlertDialogContent onCloseAutoFocus={(event) => { event.preventDefault(); if (confirmationTrigger.current?.isConnected) confirmationTrigger.current.focus(); else selectorRef.current?.focus(); }}>
      <AlertDialogHeader><AlertDialogTitle>{confirm === 'delete' ? 'Delete this saved view?' : 'Replace current view settings?'}</AlertDialogTitle><AlertDialogDescription>{confirm === 'delete' ? 'Only the saved-view file is removed. Notes and schemas are kept.' : 'Current view settings and any property-edit draft will be discarded. Stored note values are kept.'}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => void confirmAction()}>{confirm === 'delete' ? 'Delete view' : 'Continue'}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </section>;
}

function message(cause: unknown) { return cause instanceof Error ? cause.message : 'The saved-view operation failed.'; }
