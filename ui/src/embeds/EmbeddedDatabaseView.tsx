import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Code2, Database, MoreHorizontal, Plus, RefreshCw, SlidersHorizontal, Trash2, TriangleAlert } from 'lucide-react';
import type { DatabaseView } from '../../../src/database/database-view';
import type { Property } from '../../../src/database/schema';
import type { LinkableNote } from '../../../src/links/wikilink';
import type { UiDatabase, UiDatabaseRow } from '../../../src/ui-server/dto';
import { projectCalendarEvents } from '../../../src/calendar/events';
import { selectDatabaseRows } from '@/database-table';
import { DatabaseOpenModeControl } from '@/DatabaseOpenModeControl';
import {
  opensDatabaseRowFullPage,
  peekContainerForMode,
  useDatabaseOpenMode,
  type PeekContainerMode,
} from '@/databaseOpenMode';
import { formatPropertyValue } from '@/property-value-format';
import { CalendarView, GalleryView, KanbanView, ListView } from '@/DatabaseLayouts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { api } from '../api';
import { NotionTableView, formatNotionCell } from '@/database/NotionTableView';
import { findEmbeddedView, resolveInlineEmbedFilters, type NodusViewSpec } from './nodusView';
import { resolveEmbedLayout, type EmbedLayout } from './embedLayout';
import { EMBED_BOARD_CARD_LIMIT, EMBED_BOARD_COLUMN_LIMIT, EMBED_GALLERY_CARD_LIMIT, EMBED_UNDATED_LIMIT } from './embedLimits';
import { viewDataService } from './viewDataService';

const NotePeekSheet = lazy(() =>
  import('../NotePeekSheet').then((module) => ({ default: module.NotePeekSheet })),
);
const EmbedViewDialog = lazy(() =>
  import('../editor/EmbedViewDialog').then((module) => ({ default: module.EmbedViewDialog })),
);

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; detail: string | null }
  | {
      status: 'ready';
      database: UiDatabase;
      databaseName: string;
      view: DatabaseView;
      layout: EmbedLayout;
      properties: Property[];
      rows: UiDatabaseRow[];
      total: number;
    };

interface Props {
  spec: NodusViewSpec;
  onOpenNote: (id: string) => void;
  vaultIdentity?: string;
  notes?: readonly LinkableNote[];
  onConfigure?: (nextDirective: string) => void;
  onEditSource?: () => void;
  onRemove?: () => void;
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function formatCell(row: UiDatabaseRow, property: Property): string {
  return formatNotionCell(row, property);
}

/** Notion-style virtualised table with search, filters, sorting, and column visibility. */
export function EmbeddedViewTable({
  properties,
  allProperties,
  rows,
  height,
  storageKey,
  onOpenNote,
}: {
  properties: readonly Property[];
  allProperties?: readonly Property[];
  rows: readonly UiDatabaseRow[];
  height: number;
  storageKey?: string;
  onOpenNote: (id: string) => void;
}) {
  const effectiveAll = allProperties && allProperties.length > 0 ? allProperties : properties;
  const defaultVisibleIds = properties.map((property) => property.id);
  return (
    <NotionTableView
      allProperties={effectiveAll}
      defaultVisiblePropertyIds={defaultVisibleIds}
      rows={rows}
      height={height}
      ariaLabel="Embedded database rows"
      storageKey={storageKey}
      emptyMessage="No rows match this view."
      onOpenNote={onOpenNote}
    />
  );
}

export function EmbeddedBody({ layout, rows, properties, allProperties, height, databaseId, viewId, onOpenNote }: {
  layout: EmbedLayout;
  rows: UiDatabaseRow[];
  properties: Property[];
  allProperties?: Property[];
  height: number;
  databaseId: string;
  viewId?: string;
  onOpenNote: (id: string) => void;
}) {
  const common = {
    rows,
    visibleProperties: properties,
    disabled: true,
    onOpen: onOpenNote,
    onEdit: () => undefined,
    formatValue: formatPropertyValue,
    renderValue: (row: UiDatabaseRow, property: Property) => formatCell(row, property),
  };

  switch (layout.kind) {
    case 'table':
      return rows.length === 0
        ? <p className="px-3 py-6 text-sm text-muted-foreground">No rows match this view.</p>
        : (
          <EmbeddedViewTable
            properties={properties}
            allProperties={allProperties}
            rows={rows}
            height={height}
            storageKey={viewId ? `nodus-embed-cols:${databaseId}:${viewId}` : undefined}
            onOpenNote={onOpenNote}
          />
        );
    case 'gallery':
      return <div className="min-w-0 w-full max-w-full px-3 pb-3"><GalleryView {...common} maxCards={EMBED_GALLERY_CARD_LIMIT} /></div>;
    case 'list':
      return <div className="min-w-0 w-full max-w-full px-3 pb-3"><ListView {...common} groupProperty={layout.groupProperty} /></div>;
    case 'kanban':
      return <div className="min-w-0 w-full max-w-full px-3 pb-3"><KanbanView {...common} property={layout.groupProperty} maxCards={EMBED_BOARD_CARD_LIMIT} maxColumns={EMBED_BOARD_COLUMN_LIMIT} /></div>;
    case 'calendar': {
      const events = projectCalendarEvents({
        databaseSources: [{ databaseId, startDatePropertyId: layout.startProperty.id, ...(layout.endProperty === undefined ? {} : { endDatePropertyId: layout.endProperty.id }) }],
        databaseRows: rows.map((row) => ({ databaseId, noteId: row.noteId, title: row.title, path: row.path, values: row.values, issues: row.issues })),
      });
      return (
        <div className="min-w-0 w-full max-w-full px-3 pb-3">
          <CalendarView
            {...common}
            property={layout.startProperty}
            endProperty={layout.endProperty}
            events={events}
            maxUndated={EMBED_UNDATED_LIMIT}
            onOpenEvent={(event) => onOpenNote(event.navigation.noteId)}
            onCreate={() => undefined}
          />
        </div>
      );
    }
    case 'unsupported':
      return (
        <div role="note" data-testid="nodus-view-embed-unsupported" className="mx-3 my-4 rounded-md border border-dashed px-3 py-4 text-sm">
          <p className="font-medium">This saved view cannot be rendered here.</p>
          <p className="mt-1 text-xs text-muted-foreground">{layout.reason}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Requested layout: {layout.requested}. Open the database to use it.</p>
        </div>
      );
    default:
      return null;
  }
}

export function NodusViewEmbed({ spec, onOpenNote, vaultIdentity = '', notes = [], onConfigure, onEditSource, onRemove }: Props) {
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [openMode, setOpenMode] = useDatabaseOpenMode();
  const [peekState, setPeekState] = useState<{ noteId: string; mode: PeekContainerMode } | null>(null);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [creatingRow, setCreatingRow] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  useEffect(() => viewDataService.subscribe((databaseId) => {
    if (databaseId === null || databaseId === spec.databaseId) setReload((value) => value + 1);
  }), [spec.databaseId]);

  useEffect(() => {
    let active = true;
    viewDataService.setVaultIdentity(vaultIdentity);
    // Keep an already-rendered table mounted across refreshes so open peeks and
    // in-progress property edits are not discarded; only switch databases show a spinner.
    setState((current) => (current.status === 'ready' && current.database.id === spec.databaseId ? current : { status: 'loading' }));
    (async () => {
      try {
        const [databases, views, rowData] = await Promise.all([
          viewDataService.databases(),
          viewDataService.views(spec.databaseId),
          viewDataService.rows(spec.databaseId),
        ]);
        if (!active) return;
        const database = databases.find((candidate) => candidate.id === spec.databaseId);
        if (database === undefined) {
          setState({ status: 'error', message: 'Database not found', detail: `No database with id ${spec.databaseId} exists in this vault.` });
          return;
        }
        const saved = findEmbeddedView(views.views, spec.viewId);
        if (saved === null) {
          setState({ status: 'error', message: 'Saved view not found', detail: `Database "${database.name}" has no view with id ${spec.viewId}.` });
          return;
        }
        const sorts = saved.view.sorts !== undefined && saved.view.sorts.length > 0 ? saved.view.sorts : [saved.view.sort];
        const effectiveFilters = resolveInlineEmbedFilters(spec.filters, database.properties, saved.view.filters);
        const rows = selectDatabaseRows(rowData.rows, database.properties, effectiveFilters, sorts);
        const propertyById = new Map(database.properties.map((property) => [property.id, property]));
        const visible = saved.view.visiblePropertyIds.length > 0
          ? saved.view.visiblePropertyIds.flatMap((id) => propertyById.get(id) ?? [])
          : database.properties;
        setState({
          status: 'ready',
          database,
          databaseName: database.name,
          view: saved.view,
          layout: resolveEmbedLayout(saved.view, database.properties),
          properties: visible,
          rows,
          total: rows.length,
        });
      } catch (reason) {
        if (!active) return;
        setState({ status: 'error', message: 'Embedded view failed to load', detail: messageOf(reason) });
      }
    })();
    return () => { active = false; };
  }, [spec.databaseId, spec.viewId, spec.filters, reload, vaultIdentity]);

  function openEmbeddedRow(noteId: string): void {
    if (opensDatabaseRowFullPage(openMode)) {
      onOpenNote(noteId);
      return;
    }
    setPeekState({ noteId, mode: peekContainerForMode(openMode) });
  }

  async function createEmbeddedRow(): Promise<void> {
    if (state.status !== 'ready' || creatingRow) return;
    setCreatingRow(true);
    setRowError(null);
    try {
      const created = await api.createNote({ title: 'New row' });
      let currentHash = created.note.contentHash;
      let attached = false;
      if (spec.filters && spec.filters.length > 0 && typeof api.setNoteProperty === 'function') {
        const resolved = resolveInlineEmbedFilters(spec.filters, state.database.properties, []);
        for (const filter of resolved) {
          if (filter.operator !== 'equals') continue;
          const rawValue = filter.value;
          if (typeof rawValue !== 'string' && typeof rawValue !== 'number' && typeof rawValue !== 'boolean') continue;
          const updated = await api.setNoteProperty(created.note.id, {
            databaseId: state.database.id,
            propertyId: filter.propertyId,
            value: rawValue,
            baseHash: currentHash,
            confirmCreate: true,
          });
          currentHash = updated.contentHash;
          attached = true;
        }
      }
      if (!attached) {
        await api.addDatabaseNote(state.database.id, created.note.id, currentHash);
      }
      viewDataService.invalidateDatabase(spec.databaseId);
      setReload((value) => value + 1);
      openEmbeddedRow(created.note.id);
    } catch (reason) {
      setRowError(messageOf(reason));
    } finally {
      setCreatingRow(false);
    }
  }

  const specLabel = useMemo(() => `database ${spec.databaseId.slice(0, 8)}… / view ${spec.viewId.slice(0, 8)}…`, [spec.databaseId, spec.viewId]);

  if (state.status === 'loading') {
    return (
      <div role="status" data-testid="nodus-view-embed-loading" className="my-5 flex items-center gap-2 rounded-md border border-dashed px-3 py-6 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
        Loading embedded view…
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div role="alert" data-testid="nodus-view-embed-error" className="my-5 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm">
        <p className="flex items-center gap-2 font-medium text-destructive"><TriangleAlert className="size-4" aria-hidden="true" />{state.message}</p>
        {state.detail === null ? null : <p className="mt-1 text-xs text-muted-foreground">{state.detail}</p>}
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{specLabel}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="xs" className="gap-1.5" onClick={() => {
            viewDataService.invalidateDatabase(spec.databaseId);
            setReload((value) => value + 1);
          }}>
            <RefreshCw className="size-3" aria-hidden="true" />Retry
          </Button>
          {onEditSource ? (
            <Button variant="ghost" size="xs" className="gap-1.5" onClick={onEditSource}>
              <Code2 className="size-3" aria-hidden="true" />Edit source
            </Button>
          ) : null}
          {onRemove ? (
            <Button variant="ghost" size="xs" className="gap-1.5 text-destructive hover:text-destructive" onClick={onRemove}>
              <Trash2 className="size-3" aria-hidden="true" />Remove
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section aria-label={`Embedded database view: ${state.databaseName} / ${state.view.name}`} data-testid="nodus-view-embed" className="my-5 min-w-0 w-full max-w-full overflow-hidden rounded-lg border bg-card shadow-2xs">
      <header className="flex flex-col gap-2 border-b bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <Database className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate text-sm font-semibold tracking-tight">{state.databaseName}</span>
          <span className="truncate text-xs text-muted-foreground">{state.view.name}</span>
          {spec.filters && spec.filters.length > 0 ? (
            <Badge variant="outline" className="shrink-0 text-[10px] font-normal">
              {spec.filters.length} {spec.filters.length === 1 ? 'filter' : 'filters'}
            </Badge>
          ) : null}
          {state.layout.kind === 'kanban' || state.layout.kind === 'gallery' ? (
            <Badge variant="outline" className="shrink-0 text-[10px] font-normal" title="Renders a bounded preview; open the database for every record.">
              Preview
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <DatabaseOpenModeControl compact value={openMode} onChange={setOpenMode} ariaLabel={`Open ${state.databaseName} rows in`} />
          <Button
            type="button"
            size="xs"
            variant="default"
            disabled={creatingRow}
            aria-label={`New row in ${state.databaseName}`}
            title="Create a local note and add it to this database"
            onClick={() => void createEmbeddedRow()}
          >
            <Plus data-icon="inline-start" />
            {creatingRow ? 'Creating…' : 'New'}
          </Button>
          {onConfigure || onEditSource || onRemove ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Embedded view options for ${state.databaseName}`}
                  title="Embedded view options"
                >
                  <MoreHorizontal className="size-3.5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {onConfigure ? (
                  <DropdownMenuItem onSelect={() => setConfigureOpen(true)}>
                    <SlidersHorizontal />
                    Change view &amp; filters
                  </DropdownMenuItem>
                ) : null}
                {onEditSource ? (
                  <DropdownMenuItem onSelect={onEditSource}>
                    <Code2 />
                    Edit source
                  </DropdownMenuItem>
                ) : null}
                {(onConfigure || onEditSource) && onRemove ? <DropdownMenuSeparator /> : null}
                {onRemove ? (
                  <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                    <Trash2 />
                    Remove embed
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </header>
      {rowError === null ? null : (
        <p role="alert" className="border-b bg-destructive/5 px-3 py-2 text-xs text-destructive">Could not create a row: {rowError}</p>
      )}
      <EmbeddedBody
        layout={state.layout}
        rows={state.rows}
        properties={state.properties}
        allProperties={state.database.properties}
        height={spec.height}
        databaseId={spec.databaseId}
        viewId={state.view.id}
        onOpenNote={openEmbeddedRow}
      />
      {peekState !== null ? (
        <Suspense fallback={null}>
          <NotePeekSheet
            noteId={peekState.noteId}
            mode={peekState.mode}
            onModeChange={(next) => {
              setPeekState((current) => current === null ? current : { ...current, mode: next });
              setOpenMode(next);
            }}
            database={state.database}
            row={state.rows.find((item) => item.noteId === peekState.noteId) ?? null}
            notes={notes}
            vaultIdentity={vaultIdentity}
            onClose={() => setPeekState(null)}
            onOpenFullPage={(id) => onOpenNote(id)}
            onRowChanged={() => {
              viewDataService.invalidateDatabase(spec.databaseId);
              setReload((value) => value + 1);
            }}
          />
        </Suspense>
      ) : null}
      {configureOpen && onConfigure ? (
        <Suspense fallback={null}>
          <EmbedViewDialog
            open={configureOpen}
            onOpenChange={setConfigureOpen}
            initialSpec={spec}
            title="Configure embedded view"
            submitLabel="Update view"
            onInsert={(nextDirective) => {
              onConfigure(nextDirective);
              return true;
            }}
          />
        </Suspense>
      ) : null}
    </section>
  );
}

/** Malformed directive: keep the note readable and show what to fix. */
export function NodusViewEmbedError({
  message,
  source,
  onEditSource,
  onRemove,
}: {
  message: string;
  source: string;
  onEditSource?: () => void;
  onRemove?: () => void;
}) {
  return (
    <div role="alert" data-testid="nodus-view-embed-invalid" className="my-5 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-destructive"><TriangleAlert className="size-4" aria-hidden="true" />Invalid nodus-view directive</p>
      <p className="mt-1 text-xs text-muted-foreground">{message}</p>
      <pre className="mt-2 overflow-x-auto rounded bg-muted/60 p-2 font-mono text-[11px]">{source.trim() === '' ? '(empty)' : source.trim()}</pre>
      <p className="mt-1 text-[11px] text-muted-foreground">Expected: database: &lt;uuid&gt;, view: &lt;uuid&gt;, optional height: 160–1200.</p>
      {onEditSource || onRemove ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {onEditSource ? (
            <Button type="button" variant="outline" size="xs" className="gap-1.5" onClick={onEditSource}>
              <Code2 className="size-3" aria-hidden="true" />Edit source
            </Button>
          ) : null}
          {onRemove ? (
            <Button type="button" variant="ghost" size="xs" className="gap-1.5 text-destructive hover:text-destructive" onClick={onRemove}>
              <Trash2 className="size-3" aria-hidden="true" />Remove
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
