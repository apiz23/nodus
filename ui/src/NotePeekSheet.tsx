import { Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  AppWindow,
  Check,
  Loader2,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { isDerivedProperty, type Property } from '../../src/database/schema.js';
import type { RelationReference } from '../../src/database/relations.js';
import type { LinkableNote } from '../../src/links/wikilink.js';
import type { UiDatabase, UiDatabaseRow, UiNote, UiSetNotePropertyInput } from '../../src/ui-server/dto.js';
import { ApiError, api } from './api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { peekCloseAriaLabel, peekContainerAriaLabel, type PeekContainerMode } from './databaseOpenMode';
import { formatPropertyValue as defaultFormatPropertyValue } from './property-value-format';
import { PropertyEditor } from './editor/PropertyEditor';
import { TagEditor } from './editor/TagEditor';
import { RelationControl } from './RelationControl';
import { hasBlockingRowIssues } from './database-table';

const CodeMirrorEditor = lazy(() =>
  import('./editor/CodeMirrorEditor').then((module) => ({ default: module.CodeMirrorEditor })),
);

const NO_SELECT_OPTION = '__none__';

function FallbackPropertyControl({
  property,
  value,
  label,
  onChange,
  relationReferences,
  sourceDatabaseId,
  onCreateRelation,
}: {
  property: Property;
  value: unknown;
  label: string;
  onChange: (value: unknown) => void;
  relationReferences?: readonly RelationReference[];
  sourceDatabaseId?: string;
  onCreateRelation?: (title: string) => Promise<string | null>;
}) {
  if (property.type === 'checkbox') {
    return (
      <label className="inline-flex items-center gap-2 text-xs">
        <Checkbox
          checked={value === true}
          aria-label={label}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
        <span>{value === true ? 'Checked' : 'Unchecked'}</span>
      </label>
    );
  }
  if (property.type === 'select') {
    const selected = typeof value === 'string' && value !== '' ? value : NO_SELECT_OPTION;
    return (
      <Select value={selected} onValueChange={(next) => onChange(next === NO_SELECT_OPTION ? '' : next)}>
        <SelectTrigger className="h-8 text-xs" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_SELECT_OPTION}>Unassigned</SelectItem>
          {(property.options ?? []).map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (property.type === 'multi-select') {
    const current = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    return (
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {(property.options ?? []).map((option) => {
          const checked = current.includes(option.id);
          return (
            <label key={option.id} className="inline-flex items-center gap-1.5 text-xs">
              <Checkbox
                checked={checked}
                onCheckedChange={(next) => {
                  onChange(next === true ? [...current, option.id] : current.filter((item) => item !== option.id));
                }}
              />
              <span>{option.name}</span>
            </label>
          );
        })}
      </div>
    );
  }
  if (property.type === 'date') {
    return (
      <Input
        type="date"
        aria-label={label}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  }
  if (property.type === 'number') {
    return (
      <Input
        type="number"
        aria-label={label}
        value={typeof value === 'number' || typeof value === 'string' ? String(value) : ''}
        onChange={(event) => {
          const raw = event.currentTarget.value;
          onChange(raw === '' ? '' : Number(raw));
        }}
      />
    );
  }
  if (property.type === 'relation') {
    return (
      <RelationControl
        property={property}
        value={value}
        label={label}
        references={relationReferences ? [...relationReferences] : []}
        databaseId={sourceDatabaseId}
        onChange={onChange}
        onCreate={onCreateRelation}
      />
    );
  }
  return (
    <Input
      aria-label={label}
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  );
}

export interface NotePeekSheetProps {
  noteId: string | null;
  database: UiDatabase | null;
  row: UiDatabaseRow | null;
  notes: readonly LinkableNote[];
  vaultIdentity: string;
  mode?: PeekContainerMode;
  onModeChange?: (mode: PeekContainerMode) => void;
  onClose: () => void;
  onOpenFullPage: (id: string) => void;
  onRowChanged: () => void;
  formatPropertyValue?: (property: Property, value: unknown) => string;
  renderPropertyControl?: (args: {
    property: Property;
    value: unknown;
    label: string;
    relationReferences?: RelationReference[];
    onChange: (value: unknown) => void;
  }) => ReactNode;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed. Try again.';
}

/**
 * Property controls emit raw input strings; the API expects a JSON number for
 * number properties. Keep invalid input untouched so validation still surfaces.
 */
function propertyValueForApi(property: Property, draft: unknown): unknown {
  if (property.type !== 'number') return draft;
  if (typeof draft !== 'string' || draft.trim() === '') return draft;
  const value = Number(draft);
  return Number.isFinite(value) ? value : draft;
}

/**
 * Side-peek (Sheet) or center-peek (Dialog) record drawer for database rows with
 * pinned editable properties on top, full-screen jump action, and Markdown editor below.
 */
export function NotePeekSheet({
  noteId,
  database,
  row,
  notes,
  vaultIdentity,
  mode = 'sheet',
  onModeChange,
  onClose,
  onOpenFullPage,
  onRowChanged,
  formatPropertyValue = defaultFormatPropertyValue,
  renderPropertyControl,
}: NotePeekSheetProps) {
  const [note, setNote] = useState<UiNote | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(null);
  const [propertyDraft, setPropertyDraft] = useState<unknown>(undefined);
  const [propertySaving, setPropertySaving] = useState(false);
  const [propertyError, setPropertyError] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);

  const loadNote = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    setStale(false);
    setPropertyError(null);
    setEditingPropertyId(null);
    try {
      const response = await api.note(id);
      setNote(response.note);
      setTitle(response.note.title);
      setBody(response.note.body);
      setSavedNotice(false);
    } catch (caught) {
      setNote(null);
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (noteId === null) {
      setNote(null);
      setError(null);
      setEditingPropertyId(null);
      return;
    }
    void loadNote(noteId);
  }, [noteId, loadNote]);

  const dirty = note !== null && (title !== note.title || body !== note.body);

  async function saveNoteDraft(): Promise<void> {
    if (note === null || saving || !dirty) return;
    setSaving(true);
    setError(null);
    setStale(false);
    try {
      const response = await api.saveNote(note.id, {
        title: title.trim() || note.title,
        body,
        baseHash: note.contentHash,
      });
      setNote(response.note);
      setTitle(response.note.title);
      setBody(response.note.body);
      setSavedNotice(true);
      onRowChanged();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) setStale(true);
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  async function saveDatabaseProperty(property: Property, remove = false): Promise<void> {
    if (note === null || database === null || propertySaving || dirty) return;
    setPropertySaving(true);
    setPropertyError(null);
    try {
      await api.setNoteProperty(note.id, {
        databaseId: database.id,
        propertyId: property.id,
        ...(remove ? { remove: true } : { value: propertyValueForApi(property, propertyDraft) as UiSetNotePropertyInput['value'] }),
        baseHash: note.contentHash,
      });
      const refreshed = await api.note(note.id);
      setNote(refreshed.note);
      setEditingPropertyId(null);
      onRowChanged();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) setStale(true);
      setPropertyError(errorMessage(caught));
    } finally {
      setPropertySaving(false);
    }
  }

  function handleClose(): void {
    if (saving || propertySaving) return;
    onClose();
  }

  async function createRelatedRecord(property: Property, title: string): Promise<string | null> {
    const targetDatabaseId = property.relation?.databaseId;
    if (targetDatabaseId === undefined) return null;
    const created = await api.createNote({ title });
    await api.addDatabaseNote(targetDatabaseId, created.note.id, created.note.contentHash);
    return created.note.id;
  }

  const headerTitle = note?.title ?? row?.title ?? (mode === 'dialog' ? 'Center peek' : 'Side peek');
  const headerPath = note?.path ?? row?.path ?? 'Loading note…';

  const headerControls = (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {saving ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          Saving…
        </span>
      ) : dirty ? (
        <span className="text-[11px] text-muted-foreground">Unsaved</span>
      ) : savedNotice ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-success">
          <Check className="size-3" />
          Saved
        </span>
      ) : null}
      <Button
        type="button"
        size="xs"
        disabled={!dirty || saving || note === null}
        onClick={() => void saveNoteDraft()}
      >
        <Save data-icon="inline-start" />
        Save
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Peek options"
            title="Peek view options"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Open in</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={(next) => onModeChange?.(next as PeekContainerMode)}
          >
            <DropdownMenuRadioItem value="sheet">
              <PanelRight />
              Side peek (Sheet)
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dialog">
              <AppWindow />
              Center peek (Dialog)
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          {noteId ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  const target = note?.id ?? noteId;
                  onClose();
                  onOpenFullPage(target);
                }}
              >
                <Maximize2 />
                Open full screen
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={peekCloseAriaLabel(mode)}
        title="Close"
        onClick={handleClose}
      >
        <X />
      </Button>
    </div>
  );

  const peekBody = (
    <div
      className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-4"
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          void saveNoteDraft();
        }
      }}
    >
      {loading ? (
        <p role="status" className="text-xs text-muted-foreground">Loading note…</p>
      ) : error && note === null ? (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
          <p>{error}</p>
          {noteId ? (
            <Button type="button" size="xs" variant="outline" className="self-start" onClick={() => void loadNote(noteId)}>
              <RefreshCw data-icon="inline-start" />
              Retry
            </Button>
          ) : null}
        </div>
      ) : note ? (
        <div className="flex min-w-0 flex-col gap-4">
          {error ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
              {stale ? (
                <Button type="button" size="xs" variant="outline" onClick={() => void loadNote(note.id)}>
                  Reload latest
                </Button>
              ) : null}
            </div>
          ) : null}

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Title
            <Input
              aria-label="Peek note title"
              value={title}
              disabled={saving}
              className="text-lg font-semibold text-foreground"
              onChange={(event) => {
                setTitle(event.currentTarget.value);
                setSavedNotice(false);
              }}
            />
          </label>

          {database && row ? (
            <section aria-label="Database properties" className="rounded-md border bg-muted/20 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {database.name} properties
                </h3>
                {dirty ? (
                  <span className="text-[11px] text-muted-foreground">Save Markdown draft before editing properties</span>
                ) : null}
              </div>
              {propertyError ? (
                <p role="alert" className="mb-2 text-xs text-destructive">{propertyError}</p>
              ) : null}
              {database.properties.length === 0 ? (
                <p className="text-xs text-muted-foreground">No schema properties defined.</p>
              ) : (
                <dl className="divide-y text-xs">
                  {database.properties.map((property) => {
                    const isEditing = editingPropertyId === property.id;
                    const currentVal = row.values[property.id];
                    const readonly = isDerivedProperty(property) && property.type !== 'relation';
                    const blocked = dirty || hasBlockingRowIssues(row, property) || propertySaving;
                    const propertyLabel = `${property.name} in peek`;
                    return (
                      <div key={property.id} className="grid grid-cols-1 gap-1.5 py-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-start">
                        <dt className="truncate pt-1 font-medium text-muted-foreground">{property.name}</dt>
                        <dd className="min-w-0">
                          {isEditing ? (
                            <div className="flex flex-col gap-2">
                              {renderPropertyControl ? (
                                renderPropertyControl({
                                  property,
                                  value: propertyDraft,
                                  label: propertyLabel,
                                  relationReferences: row.relations?.[property.id],
                                  onChange: setPropertyDraft,
                                })
                              ) : (
                                <FallbackPropertyControl
                                  property={property}
                                  value={propertyDraft}
                                  label={propertyLabel}
                                  relationReferences={row.relations?.[property.id]}
                                  sourceDatabaseId={database.id}
                                  onCreateRelation={(title) => createRelatedRecord(property, title)}
                                  onChange={setPropertyDraft}
                                />
                              )}
                              <div className="flex flex-wrap gap-1.5">
                                <Button type="button" size="xs" disabled={propertySaving} onClick={() => void saveDatabaseProperty(property)}>
                                  {propertySaving ? 'Saving…' : 'Save'}
                                </Button>
                                {currentVal !== undefined && property.type !== 'relation' ? (
                                  <Button type="button" size="xs" variant="outline" disabled={propertySaving} onClick={() => void saveDatabaseProperty(property, true)}>
                                    Clear
                                  </Button>
                                ) : null}
                                <Button type="button" size="xs" variant="ghost" disabled={propertySaving} onClick={() => setEditingPropertyId(null)}>
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <span className={currentVal === undefined ? 'text-muted-foreground' : 'break-words'}>
                                {formatPropertyValue(property, currentVal)}
                              </span>
                              {readonly ? (
                                <Badge variant="outline" className="text-[10px]">Computed</Badge>
                              ) : (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={blocked}
                                  aria-label={`Edit ${property.name} in peek`}
                                  onClick={() => {
                                    setPropertyError(null);
                                    setEditingPropertyId(property.id);
                                    setPropertyDraft(currentVal ?? (property.type === 'multi-select' || property.type === 'relation' ? [] : property.type === 'checkbox' ? false : ''));
                                  }}
                                >
                                  Edit
                                </Button>
                              )}
                            </div>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </section>
          ) : null}

          <TagEditor
            noteId={note.id}
            tags={note.tags}
            disabled={dirty || saving || propertySaving}
            disabledReason={dirty ? 'Save draft before editing tags.' : undefined}
            busy={tagBusy}
            onAdd={async (tag) => {
              setTagBusy(true);
              try {
                const updated = await api.updateNoteTags(note.id, { baseHash: note.contentHash, operation: { type: 'add', tag } });
                setNote(updated.note);
                onRowChanged();
              } finally {
                setTagBusy(false);
              }
            }}
            onRemove={async (tag) => {
              setTagBusy(true);
              try {
                const updated = await api.updateNoteTags(note.id, { baseHash: note.contentHash, operation: { type: 'remove', tag } });
                setNote(updated.note);
                onRowChanged();
              } finally {
                setTagBusy(false);
              }
            }}
          />

          <PropertyEditor
            note={note}
            vaultIdentity={vaultIdentity}
            disabled={dirty || saving || propertySaving}
            disabledReason={dirty ? 'Save draft before changing frontmatter properties.' : undefined}
            onSetValue={async (propertyId, value) => {
              const updated = await api.setGeneralNoteProperty(note.id, propertyId, { value, baseHash: note.contentHash });
              setNote(updated.note);
              onRowChanged();
              return updated.note;
            }}
            onUnsetValue={async (propertyId) => {
              const updated = await api.setGeneralNoteProperty(note.id, propertyId, { unset: true, baseHash: note.contentHash });
              setNote(updated.note);
              onRowChanged();
              return updated.note;
            }}
            onReloadNote={() => void loadNote(note.id)}
          />

          <div className="min-w-0 border-t pt-3">
            <span className="mb-2 block text-xs font-medium text-muted-foreground">Body</span>
            <Suspense fallback={<p role="status" className="text-xs text-muted-foreground">Loading editor…</p>}>
              <CodeMirrorEditor
                key={note.id}
                value={body}
                onChange={(next) => {
                  setBody(next);
                  setSavedNotice(false);
                }}
                mode="live"
                notes={notes}
                vaultIdentity={vaultIdentity}
                onOpenNote={(targetId) => {
                  onClose();
                  onOpenFullPage(targetId);
                }}
                notePath={note.path}
                className="min-h-[16rem] w-full [&_.cm-editor]:h-auto [&_.cm-editor]:outline-none [&_.cm-scroller]:overflow-visible"
                aria-label="Peek markdown body"
              />
            </Suspense>
          </div>
        </div>
      ) : null}
    </div>
  );

  if (mode === 'dialog') {
    return (
      <Dialog open={noteId !== null} onOpenChange={(open) => { if (!open) handleClose(); }}>
        <DialogContent
          showCloseButton={false}
          className="flex h-[min(88dvh,64rem)] w-[min(60rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
          aria-label={peekContainerAriaLabel('dialog')}
        >
          <DialogHeader className="shrink-0 border-b px-5 py-3.5 text-left">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate text-sm font-semibold">{headerTitle}</DialogTitle>
                <DialogDescription className="truncate font-mono text-[11px]">{headerPath}</DialogDescription>
              </div>
              {headerControls}
            </div>
          </DialogHeader>
          {peekBody}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet open={noteId !== null} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        aria-label={peekContainerAriaLabel('sheet')}
      >
        <SheetHeader className="shrink-0 border-b px-4 py-3">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <SheetTitle className="truncate text-sm font-semibold">{headerTitle}</SheetTitle>
              <SheetDescription className="truncate font-mono text-[11px]">{headerPath}</SheetDescription>
            </div>
            {headerControls}
          </div>
        </SheetHeader>
        {peekBody}
      </SheetContent>
    </Sheet>
  );
}
