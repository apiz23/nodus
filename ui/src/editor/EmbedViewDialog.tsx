import { useEffect, useMemo, useReducer, useState } from 'react';
import { ChevronDown, ChevronRight, Database, LayoutGrid, Plus, RefreshCw, X } from 'lucide-react';
import { api } from '@/api';
import type { Property } from '../../../src/database/schema';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DEFAULT_EMBED_HEIGHT,
  serializeNodusViewDirective,
  type InlineEmbedFilter,
  type InlineEmbedOperator,
  type NodusViewSpec,
} from '@/embeds/nodusView';
import {
  embedPickerReducer,
  INITIAL_EMBED_PICKER_STATE,
  pickerCanInsert,
  pickerDatabasesPlaceholder,
  pickerHint,
  pickerViewPlaceholder,
} from './embedPickerState';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsert: (body: string) => boolean;
  initialSpec?: NodusViewSpec;
  title?: string;
  submitLabel?: string;
}

const HEIGHT_PRESETS = [
  { value: '240', label: 'Compact (240px)' },
  { value: '320', label: 'Default (320px)' },
  { value: '480', label: 'Tall (480px)' },
  { value: '640', label: 'Full (640px)' },
] as const;

const FILTER_OPERATORS: ReadonlyArray<{ value: InlineEmbedOperator; label: string; needsValue: boolean }> = [
  { value: 'equals', label: 'equals', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'greater', label: 'greater than', needsValue: true },
  { value: 'less', label: 'less than', needsValue: true },
  { value: 'is-empty', label: 'is empty', needsValue: false },
  { value: 'is-not-empty', label: 'is not empty', needsValue: false },
];

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * Insertion & configuration surface for `nodus-view` embeds. It only writes a
 * fenced block into the note; the database and view stay external.
 */
export function EmbedViewDialog({
  open,
  onOpenChange,
  onInsert,
  initialSpec,
  title = 'Embed a database view',
  submitLabel = 'Insert view',
}: Props) {
  const [state, dispatch] = useReducer(embedPickerReducer, INITIAL_EMBED_PICKER_STATE);
  const [attempt, setAttempt] = useState(0);
  const [insertError, setInsertError] = useState<string | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [height, setHeight] = useState<number>(initialSpec?.height ?? DEFAULT_EMBED_HEIGHT);
  const [filters, setFilters] = useState<InlineEmbedFilter[]>(initialSpec?.filters ? [...initialSpec.filters] : []);
  const [propertiesByDb, setPropertiesByDb] = useState<Record<string, readonly Property[]>>({});

  useEffect(() => {
    if (!open) return;
    dispatch({ type: 'reset' });
    setInsertError(null);
    setSourceOpen(false);
    setHeight(initialSpec?.height ?? DEFAULT_EMBED_HEIGHT);
    setFilters(initialSpec?.filters ? initialSpec.filters.map((item) => ({ ...item })) : []);
    let active = true;
    dispatch({ type: 'databases-loading' });
    api.databases()
      .then((result) => {
        if (!active) return;
        const propMap: Record<string, readonly Property[]> = {};
        for (const database of result.databases) propMap[database.id] = database.properties;
        setPropertiesByDb(propMap);
        dispatch({
          type: 'databases-loaded',
          databases: result.databases.map((database) => ({ id: database.id, name: database.name })),
        });
        if (initialSpec?.databaseId && result.databases.some((database) => database.id === initialSpec.databaseId)) {
          dispatch({ type: 'select-database', databaseId: initialSpec.databaseId });
        }
      })
      .catch((reason) => { if (active) dispatch({ type: 'databases-failed', message: messageOf(reason) }); });
    return () => { active = false; };
  }, [open, attempt, initialSpec]);

  useEffect(() => {
    if (!open || state.databaseId === '') return;
    let active = true;
    dispatch({ type: 'views-loading' });
    api.databaseViews(state.databaseId)
      .then((result) => {
        if (!active) return;
        dispatch({ type: 'views-loaded', views: result.views.map((entry) => ({ id: entry.view.id, name: entry.view.name })) });
        if (
          initialSpec &&
          state.databaseId === initialSpec.databaseId &&
          result.views.some((entry) => entry.view.id === initialSpec.viewId)
        ) {
          dispatch({ type: 'select-view', viewId: initialSpec.viewId });
        }
      })
      .catch((reason) => { if (active) dispatch({ type: 'views-failed', message: messageOf(reason) }); });
    return () => { active = false; };
  }, [open, state.databaseId, attempt, initialSpec]);

  const activeProperties = useMemo(
    () => propertiesByDb[state.databaseId] ?? [],
    [propertiesByDb, state.databaseId],
  );

  const validFilters = useMemo(
    () =>
      filters.filter((filter) => {
        if (!filter.property.trim()) return false;
        if (filter.operator === 'is-empty' || filter.operator === 'is-not-empty') return true;
        return (filter.value ?? '').trim() !== '';
      }),
    [filters],
  );

  const directive = useMemo(() => {
    if (!pickerCanInsert(state)) return '';
    return serializeNodusViewDirective({
      databaseId: state.databaseId,
      viewId: state.viewId,
      height,
      ...(validFilters.length > 0 ? { filters: validFilters } : {}),
    });
  }, [state, height, validFilters]);

  const selectedDatabase = useMemo(
    () => state.databases.find((database) => database.id === state.databaseId) ?? null,
    [state.databases, state.databaseId],
  );
  const selectedView = useMemo(
    () => state.views.find((view) => view.id === state.viewId) ?? null,
    [state.views, state.viewId],
  );

  const hint = insertError ?? pickerHint(state);
  const loading = state.databaseStatus === 'loading' || state.viewStatus === 'loading';
  const isError = insertError !== null || state.databaseStatus === 'error' || state.viewStatus === 'error';

  function insert(): void {
    if (directive === '') return;
    if (onInsert(directive)) onOpenChange(false);
    else setInsertError('This position is inside a code block or table. Move the cursor and try again.');
  }

  function addFilter(): void {
    const defaultProperty = activeProperties[0]?.name ?? '';
    setFilters((current) => [...current, { property: defaultProperty, operator: 'equals', value: '' }]);
  }

  function updateFilter(index: number, patch: Partial<InlineEmbedFilter>): void {
    setFilters((current) =>
      current.map((item, idx) => {
        if (idx !== index) return item;
        const next = { ...item, ...patch };
        if (next.operator === 'is-empty' || next.operator === 'is-not-empty') {
          delete next.value;
        }
        return next;
      }),
    );
  }

  function removeFilter(index: number): void {
    setFilters((current) => current.filter((_, idx) => idx !== index));
  }

  const heightPresetValue = HEIGHT_PRESETS.some((preset) => Number(preset.value) === height)
    ? String(height)
    : String(DEFAULT_EMBED_HEIGHT);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Database className="size-4" aria-hidden="true" />{title}</DialogTitle>
          <DialogDescription>
            Display a live database view directly inside this note. Rows stay in their database and update automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {hint === null ? null : <p role={isError ? 'alert' : undefined} className={`rounded-md border px-2 py-1.5 text-xs ${isError ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'bg-muted/40 text-muted-foreground'}`}>{hint}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium">Database</span>
              <Select
                value={state.databaseId}
                onValueChange={(value) => {
                  setInsertError(null);
                  setFilters([]);
                  dispatch({ type: 'select-database', databaseId: value });
                }}
                disabled={loading || state.databases.length === 0}
              >
                <SelectTrigger aria-label="Database to embed"><SelectValue placeholder={pickerDatabasesPlaceholder(state)} /></SelectTrigger>
                <SelectContent>
                  {state.databases.map((database) => <SelectItem key={database.id} value={database.id}>{database.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium">Saved view</span>
              <Select
                value={state.viewId}
                onValueChange={(value) => { setInsertError(null); dispatch({ type: 'select-view', viewId: value }); }}
                disabled={state.viewStatus !== 'ready' || state.views.length === 0}
              >
                <SelectTrigger aria-label="Saved view to embed"><SelectValue placeholder={pickerViewPlaceholder(state)} /></SelectTrigger>
                <SelectContent>
                  {state.views.map((view) => <SelectItem key={view.id} value={view.id}>{view.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium">Height</span>
            <Select value={heightPresetValue} onValueChange={(value) => setHeight(Number(value))}>
              <SelectTrigger aria-label="Embedded view height" className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HEIGHT_PRESETS.map((preset) => (
                  <SelectItem key={preset.value} value={preset.value}>{preset.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {activeProperties.length > 0 ? (
            <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">Inline filters (optional)</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={addFilter}
                  disabled={filters.length >= 10}
                >
                  <Plus className="size-3" aria-hidden="true" />
                  Add filter
                </Button>
              </div>
              {filters.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">No extra filters. Uses the saved view’s default filters.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {filters.map((filter, index) => {
                    const operatorMeta = FILTER_OPERATORS.find((item) => item.value === filter.operator) ?? FILTER_OPERATORS[0]!;
                    const matchedProperty = activeProperties.find(
                      (prop) => prop.name.trim().toLowerCase() === filter.property.trim().toLowerCase() || prop.id === filter.property,
                    );
                    const selectOptions = matchedProperty && (matchedProperty.type === 'select' || matchedProperty.type === 'multi-select')
                      ? (matchedProperty.options ?? [])
                      : [];
                    return (
                      <div key={index} className="flex flex-wrap items-center gap-1.5">
                        <Select
                          value={matchedProperty?.name ?? filter.property}
                          onValueChange={(value) => updateFilter(index, { property: value })}
                        >
                          <SelectTrigger aria-label={`Filter ${index + 1} property`} className="h-8 min-w-[7.5rem] flex-1 text-xs">
                            <SelectValue placeholder="Property" />
                          </SelectTrigger>
                          <SelectContent>
                            {activeProperties.map((prop) => (
                              <SelectItem key={prop.id} value={prop.name}>{prop.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Select
                          value={filter.operator}
                          onValueChange={(value) => updateFilter(index, { operator: value as InlineEmbedOperator })}
                        >
                          <SelectTrigger aria-label={`Filter ${index + 1} operator`} className="h-8 w-[7.5rem] text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FILTER_OPERATORS.map((op) => (
                              <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {operatorMeta.needsValue ? (
                          selectOptions.length > 0 ? (
                            <Select
                              value={filter.value ?? ''}
                              onValueChange={(value) => updateFilter(index, { value })}
                            >
                              <SelectTrigger aria-label={`Filter ${index + 1} value`} className="h-8 min-w-[7rem] flex-1 text-xs">
                                <SelectValue placeholder="Choose value" />
                              </SelectTrigger>
                              <SelectContent>
                                {selectOptions.map((opt) => (
                                  <SelectItem key={opt.id} value={opt.name}>{opt.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              aria-label={`Filter ${index + 1} value`}
                              className="h-8 min-w-[7rem] flex-1 text-xs"
                              placeholder="Value"
                              value={filter.value ?? ''}
                              onChange={(event) => updateFilter(index, { value: event.target.value })}
                            />
                          )
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Remove filter ${index + 1}`}
                          onClick={() => removeFilter(index)}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {state.databaseStatus === 'error' || state.viewStatus === 'error' ? (
            <Button type="button" variant="outline" size="xs" className="self-start" onClick={() => setAttempt((value) => value + 1)}>
              <RefreshCw className="size-3" aria-hidden="true" />Retry
            </Button>
          ) : null}

          {selectedDatabase !== null && selectedView !== null ? (
            <div className="rounded-md border bg-muted/30 p-3">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <LayoutGrid className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{selectedDatabase.name}</span>
                <span className="text-muted-foreground" aria-hidden="true">·</span>
                <span className="truncate text-muted-foreground">{selectedView.name}</span>
                {validFilters.length > 0 ? (
                  <span className="ml-auto shrink-0 text-[11px] font-normal text-muted-foreground">
                    {validFilters.length} {validFilters.length === 1 ? 'filter' : 'filters'}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Renders live in this note. You can change the view or filters anytime from the embed menu.
              </p>
              <Collapsible open={sourceOpen} onOpenChange={setSourceOpen} className="mt-2">
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 text-[11px] text-muted-foreground">
                    {sourceOpen ? <ChevronDown className="size-3" aria-hidden="true" /> : <ChevronRight className="size-3" aria-hidden="true" />}
                    {sourceOpen ? 'Hide Markdown source' : 'Show Markdown source'}
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <pre className="mt-1.5 overflow-x-auto rounded-md border bg-background/70 p-2 font-mono text-[11px]">
                    {`\`\`\`nodus-view\n${directive}\n\`\`\``}
                  </pre>
                </CollapsibleContent>
              </Collapsible>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={insert} disabled={directive === ''}>{loading ? <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" /> : null}{submitLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
