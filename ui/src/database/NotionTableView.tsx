import { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Filter,
  Maximize2,
  Minimize2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { Property } from '../../../src/database/schema';
import type { UiDatabaseRow } from '../../../src/ui-server/dto';
import { formatPropertyValue } from '@/property-value-format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

const VIRTUALIZE_AFTER = 50;
const ROW_HEIGHT = 36;

export type TableFilterOperator = 'is' | 'is_not' | 'contains' | 'empty' | 'not_empty';

export interface TableFilterRule {
  id: string;
  propertyId: string;
  operator: TableFilterOperator;
  value: string;
}

export interface TableSortState {
  propertyId: 'title' | string;
  direction: 'asc' | 'desc';
}

export interface NotionTableViewProps {
  /** All properties available on the database (for the column visibility picker & filters). */
  allProperties: readonly Property[];
  /** Initial visible properties (defaults to `allProperties` when omitted). */
  defaultVisiblePropertyIds?: readonly string[];
  rows: readonly UiDatabaseRow[];
  height?: number;
  ariaLabel?: string;
  storageKey?: string;
  emptyMessage?: string;
  onOpenNote: (id: string) => void;
  onEditCell?: (row: UiDatabaseRow, property: Property) => void;
}

function readStoredVisibility(storageKey: string | undefined): string[] | null {
  if (!storageKey || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

function writeStoredVisibility(storageKey: string | undefined, ids: readonly string[] | null): void {
  if (!storageKey || typeof window === 'undefined') return;
  try {
    if (ids === null) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // Ignore storage write errors.
  }
}

export function formatNotionCell(row: UiDatabaseRow, property: Property): string {
  if (property.type === 'relation') {
    const references = row.relations?.[property.id];
    if (references === undefined || references.length === 0) return '—';
    return references.map((reference) => reference.title ?? reference.id).join(', ');
  }
  if (
    property.type === 'formula'
    && row.issues.some((issue) => issue.propertyId === property.id && issue.code === 'FORMULA_ERROR')
  ) {
    return 'Formula error';
  }
  return formatPropertyValue(property, row.values[property.id]);
}

function rawCellValues(row: UiDatabaseRow, property: Property): string[] {
  const raw = row.values[property.id];
  if (raw === undefined || raw === null || raw === '') return [];
  if (property.type === 'select') {
    const label = property.options?.find((opt) => opt.id === raw || opt.name === raw)?.name ?? String(raw);
    return label ? [label] : [];
  }
  if (property.type === 'multi-select' && Array.isArray(raw)) {
    return raw
      .map((entry) => property.options?.find((opt) => opt.id === entry || opt.name === entry)?.name ?? String(entry))
      .filter((label) => label !== '');
  }
  const formatted = formatNotionCell(row, property);
  return formatted === '—' || formatted === '' ? [] : [formatted];
}

const NEUTRAL_PILL_PALETTE = [
  'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  'border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  'border-teal-500/25 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  'border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  'border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300',
];

function pillToneClass(label: string): string {
  const lower = label.trim().toLowerCase();
  if (lower === 'done' || lower === 'pass' || lower === 'passed' || lower === 'resolved') {
    return 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
  }
  if (lower === 'in progress' || lower === 'doing' || lower === 'to verify/test' || lower === 'active') {
    return 'border-blue-500/30 bg-blue-500/12 text-blue-700 dark:text-blue-300';
  }
  if (lower === 'critical' || lower === 'failed' || lower === 'fail' || lower === 'blocked') {
    return 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300';
  }
  if (lower === 'high') {
    return 'border-orange-500/30 bg-orange-500/12 text-orange-700 dark:text-orange-300';
  }
  if (lower === 'medium') {
    return 'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300';
  }
  if (lower === 'low' || lower === 'not started' || lower === 'to do' || lower === 'todo') {
    return 'border-border bg-muted/70 text-muted-foreground';
  }
  let hash = 0;
  for (let i = 0; i < lower.length; i += 1) hash = (hash * 31 + lower.charCodeAt(i)) >>> 0;
  return NEUTRAL_PILL_PALETTE[hash % NEUTRAL_PILL_PALETTE.length]!;
}

function isIdLikeProperty(property: Property): boolean {
  return Boolean(property.autoId) || /\bid\b/i.test(property.name);
}

function compareValues(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
}

export function filterAndSortNotionRows(
  rows: readonly UiDatabaseRow[],
  properties: readonly Property[],
  query: string,
  filters: readonly TableFilterRule[],
  sort: TableSortState | null,
): UiDatabaseRow[] {
  const propById = new Map(properties.map((prop) => [prop.id, prop]));
  const normalizedQuery = query.trim().toLowerCase();

  let result = rows.filter((row) => {
    if (normalizedQuery !== '') {
      let matched = row.title.toLowerCase().includes(normalizedQuery);
      if (!matched) {
        for (const prop of properties) {
          const text = formatNotionCell(row, prop);
          if (text !== '—' && text.toLowerCase().includes(normalizedQuery)) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) return false;
    }

    for (const rule of filters) {
      const prop = propById.get(rule.propertyId);
      if (!prop) continue;
      const values = rawCellValues(row, prop);
      const joined = values.join(', ').toLowerCase();
      const target = rule.value.trim().toLowerCase();

      if (rule.operator === 'empty') {
        if (values.length > 0) return false;
      } else if (rule.operator === 'not_empty') {
        if (values.length === 0) return false;
      } else if (rule.operator === 'is') {
        if (target === '') continue;
        if (!values.some((v) => v.toLowerCase() === target)) return false;
      } else if (rule.operator === 'is_not') {
        if (target === '') continue;
        if (values.some((v) => v.toLowerCase() === target)) return false;
      } else if (rule.operator === 'contains') {
        if (target === '') continue;
        if (!joined.includes(target)) return false;
      }
    }
    return true;
  });

  if (sort !== null) {
    const dir = sort.direction === 'asc' ? 1 : -1;
    const sortProp = sort.propertyId === 'title' ? null : propById.get(sort.propertyId) ?? null;
    result = [...result].sort((a, b) => {
      if (sortProp === null) {
        return compareValues(a.title, b.title) * dir;
      }
      const leftRaw = formatNotionCell(a, sortProp);
      const rightRaw = formatNotionCell(b, sortProp);
      const leftEmpty = leftRaw === '—' || leftRaw === '';
      const rightEmpty = rightRaw === '—' || rightRaw === '';
      if (leftEmpty && rightEmpty) return compareValues(a.title, b.title);
      if (leftEmpty) return 1;
      if (rightEmpty) return -1;
      const cmp = compareValues(leftRaw, rightRaw);
      return cmp !== 0 ? cmp * dir : compareValues(a.title, b.title);
    });
  }

  return result;
}

export function NotionTableView({
  allProperties,
  defaultVisiblePropertyIds,
  rows,
  height = 480,
  ariaLabel = 'Database table rows',
  storageKey,
  emptyMessage = 'No matching rows.',
  onOpenNote,
  onEditCell,
}: NotionTableViewProps) {
  const defaultIds = useMemo(() => {
    if (defaultVisiblePropertyIds && defaultVisiblePropertyIds.length > 0) {
      const valid = new Set(allProperties.map((p) => p.id));
      const filtered = defaultVisiblePropertyIds.filter((id) => valid.has(id));
      if (filtered.length > 0) return filtered;
    }
    return allProperties.map((p) => p.id);
  }, [allProperties, defaultVisiblePropertyIds]);

  const [visibleIds, setVisibleIds] = useState<string[]>(() => {
    const stored = readStoredVisibility(storageKey);
    if (stored) {
      const valid = new Set(allProperties.map((p) => p.id));
      const filtered = stored.filter((id) => valid.has(id));
      if (filtered.length > 0) return filtered;
    }
    return defaultIds;
  });

  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<TableFilterRule[]>([]);
  const [sort, setSort] = useState<TableSortState | null>(null);
  const [expanded, setExpanded] = useState(false);

  const [draftPropId, setDraftPropId] = useState<string>(() => allProperties[0]?.id ?? '');
  const [draftOp, setDraftOp] = useState<TableFilterOperator>('is');
  const [draftValue, setDraftValue] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);

  const visibleProperties = useMemo(() => {
    const set = new Set(visibleIds);
    return allProperties.filter((prop) => set.has(prop.id));
  }, [allProperties, visibleIds]);

  const filteredRows = useMemo(
    () => filterAndSortNotionRows(rows, allProperties, query, filters, sort),
    [rows, allProperties, query, filters, sort],
  );

  const activeFilterProp = useMemo(
    () => allProperties.find((p) => p.id === draftPropId) ?? allProperties[0] ?? null,
    [allProperties, draftPropId],
  );

  const filterValueSuggestions = useMemo(() => {
    if (!activeFilterProp) return [];
    if (activeFilterProp.options && activeFilterProp.options.length > 0) {
      return activeFilterProp.options.map((opt) => opt.name);
    }
    const unique = new Set<string>();
    for (const row of rows) {
      for (const val of rawCellValues(row, activeFilterProp)) {
        unique.add(val);
        if (unique.size >= 40) break;
      }
      if (unique.size >= 40) break;
    }
    return [...unique].sort((a, b) => compareValues(a, b));
  }, [activeFilterProp, rows]);

  function toggleColumn(propertyId: string): void {
    setVisibleIds((current) => {
      const next = current.includes(propertyId)
        ? current.filter((id) => id !== propertyId)
        : [...current, propertyId];
      writeStoredVisibility(storageKey, next);
      return next;
    });
  }

  function showAllColumns(): void {
    const all = allProperties.map((p) => p.id);
    setVisibleIds(all);
    writeStoredVisibility(storageKey, all);
  }

  function resetColumns(): void {
    setVisibleIds(defaultIds);
    writeStoredVisibility(storageKey, null);
  }

  function toggleSort(propertyId: 'title' | string): void {
    setSort((current) => {
      if (current === null || current.propertyId !== propertyId) {
        return { propertyId, direction: 'asc' };
      }
      if (current.direction === 'asc') {
        return { propertyId, direction: 'desc' };
      }
      return null;
    });
  }

  function addFilterRule(): void {
    if (!activeFilterProp) return;
    const needsValue = draftOp !== 'empty' && draftOp !== 'not_empty';
    if (needsValue && draftValue.trim() === '') return;
    setFilters((current) => [
      ...current,
      {
        id: `${activeFilterProp.id}:${Date.now()}:${current.length}`,
        propertyId: activeFilterProp.id,
        operator: draftOp,
        value: needsValue ? draftValue.trim() : '',
      },
    ]);
    setDraftValue('');
    setFilterOpen(false);
  }

  function removeFilterRule(id: string): void {
    setFilters((current) => current.filter((rule) => rule.id !== id));
  }

  const effectiveHeight = expanded ? Math.max(height, 680) : Math.max(height, rows.length > 25 ? 440 : height);
  const viewportRef = useRef<HTMLDivElement>(null);
  const virtualize = filteredRows.length > VIRTUALIZE_AFTER;
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: filteredRows.length,
    enabled: virtualize,
    getScrollElement: () => viewportRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    initialRect: { width: 1024, height: Math.min(effectiveHeight, 440) },
  });
  const virtualItems = virtualize ? virtualizer.getVirtualItems() : [];
  const topPadding = virtualItems[0]?.start ?? 0;
  const bottomPadding = virtualize
    ? Math.max(0, virtualizer.getTotalSize() - (virtualItems.at(-1)?.end ?? 0))
    : 0;
  const renderedRows = virtualize
    ? virtualItems.map((item) => filteredRows[item.index]).filter((row): row is UiDatabaseRow => row !== undefined)
    : filteredRows;
  const columnCount = visibleProperties.length + 1;
  const hasActiveFilters = query.trim() !== '' || filters.length > 0;

  return (
    <div className="flex min-w-0 w-full max-w-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/20 px-3 py-2">
        <div className="relative min-w-[180px] flex-1 max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search rows…"
            aria-label="Search table rows"
            className="h-7 pl-8 pr-7 text-xs"
          />
          {query !== '' ? (
            <button
              type="button"
              aria-label="Clear table search"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>

        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <Button type="button" size="xs" variant={filters.length > 0 ? 'secondary' : 'outline'}>
              <Filter data-icon="inline-start" />
              Filter
              {filters.length > 0 ? (
                <Badge variant="secondary" className="ml-1 h-4 px-1 text-[10px] tabular-nums">
                  {filters.length}
                </Badge>
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 space-y-2.5 p-3">
            <p className="text-xs font-medium">Add filter</p>
            <div className="space-y-2">
              <Select
                value={activeFilterProp?.id ?? ''}
                onValueChange={(value) => {
                  setDraftPropId(value);
                  setDraftValue('');
                }}
              >
                <SelectTrigger className="h-8 text-xs" aria-label="Filter property">
                  <SelectValue placeholder="Choose column" />
                </SelectTrigger>
                <SelectContent>
                  {allProperties.map((prop) => (
                    <SelectItem key={prop.id} value={prop.id}>
                      {prop.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={draftOp} onValueChange={(value) => setDraftOp(value as TableFilterOperator)}>
                <SelectTrigger className="h-8 text-xs" aria-label="Filter condition">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="is">is</SelectItem>
                  <SelectItem value="is_not">is not</SelectItem>
                  <SelectItem value="contains">contains</SelectItem>
                  <SelectItem value="empty">is empty</SelectItem>
                  <SelectItem value="not_empty">is not empty</SelectItem>
                </SelectContent>
              </Select>

              {draftOp !== 'empty' && draftOp !== 'not_empty' ? (
                filterValueSuggestions.length > 0 && (draftOp === 'is' || draftOp === 'is_not') ? (
                  <Select value={draftValue} onValueChange={setDraftValue}>
                    <SelectTrigger className="h-8 text-xs" aria-label="Filter value">
                      <SelectValue placeholder="Choose value…" />
                    </SelectTrigger>
                    <SelectContent>
                      {filterValueSuggestions.map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={draftValue}
                    onChange={(event) => setDraftValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addFilterRule();
                      }
                    }}
                    placeholder="Type value…"
                    aria-label="Filter value"
                    className="h-8 text-xs"
                  />
                )
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="button"
                  size="xs"
                  disabled={!activeFilterProp || (draftOp !== 'empty' && draftOp !== 'not_empty' && draftValue.trim() === '')}
                  onClick={addFilterRule}
                >
                  <Plus data-icon="inline-start" />
                  Apply filter
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" size="xs" variant="outline">
              <Columns3 data-icon="inline-start" />
              Columns
              <span className="ml-1 text-[10px] text-muted-foreground tabular-nums">
                {visibleProperties.length}/{allProperties.length}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-medium">Visible columns</span>
              <div className="flex items-center gap-1">
                <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 text-[11px]" onClick={showAllColumns}>
                  All
                </Button>
                <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 text-[11px]" onClick={resetColumns}>
                  Reset
                </Button>
              </div>
            </div>
            <div className="max-h-60 space-y-1 overflow-y-auto pr-1">
              {allProperties.map((prop) => {
                const checked = visibleIds.includes(prop.id);
                return (
                  <label
                    key={prop.id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted/60"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleColumn(prop.id)}
                    />
                    <span className="min-w-0 flex-1 truncate">{prop.name}</span>
                    <span className="text-[10px] text-muted-foreground">{prop.type}</span>
                  </label>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>

        <div className="ml-auto flex items-center gap-1.5">
          {rows.length > 20 ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={expanded ? 'Compact table height' : 'Expand table height'}
              title={expanded ? 'Compact height' : 'Expand height'}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <Minimize2 data-icon="inline-start" /> : <Maximize2 data-icon="inline-start" />}
              {expanded ? 'Compact' : 'Expand'}
            </Button>
          ) : null}
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {hasActiveFilters
              ? `${filteredRows.length} of ${rows.length}`
              : `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`}
          </span>
        </div>
      </div>

      {filters.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/10 px-3 py-1.5">
          {filters.map((rule) => {
            const propName = allProperties.find((p) => p.id === rule.propertyId)?.name ?? 'Column';
            const opLabel = rule.operator.replace('_', ' ');
            return (
              <Badge key={rule.id} variant="secondary" className="gap-1 pr-1 text-[11px] font-normal">
                <span className="font-medium">{propName}</span>
                <span className="text-muted-foreground">{opLabel}</span>
                {rule.value ? <span>{rule.value}</span> : null}
                <button
                  type="button"
                  aria-label={`Remove filter ${propName}`}
                  onClick={() => removeFilterRule(rule.id)}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-muted"
                >
                  <X className="size-3" />
                </button>
              </Badge>
            );
          })}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-5 px-1.5 text-[11px] text-muted-foreground"
            onClick={() => {
              setFilters([]);
              setQuery('');
            }}
          >
            Clear all
          </Button>
        </div>
      ) : null}

      <div
        ref={viewportRef}
        className="min-w-0 w-full max-w-full overflow-auto"
        style={{ maxHeight: effectiveHeight }}
        role="region"
        aria-label={ariaLabel}
        tabIndex={0}
      >
        <table className="w-full border-collapse caption-bottom text-sm">
          <TableHeader className="sticky top-0 z-20 bg-muted/95 backdrop-blur-xs">
            <TableRow className="border-b hover:bg-transparent">
              <TableHead className="sticky left-0 z-30 h-9 min-w-64 max-w-96 border-r bg-muted/95 px-3 text-xs font-medium text-muted-foreground">
                <button
                  type="button"
                  onClick={() => toggleSort('title')}
                  className="flex w-full items-center gap-1 text-left hover:text-foreground"
                >
                  <span>Title</span>
                  {sort?.propertyId === 'title' ? (
                    sort.direction === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                  ) : (
                    <ArrowUpDown className="size-3 opacity-35" />
                  )}
                </button>
              </TableHead>
              {visibleProperties.map((property) => {
                const isSorted = sort?.propertyId === property.id;
                return (
                  <TableHead
                    key={property.id}
                    className="h-9 min-w-28 border-r last:border-r-0 px-2.5 text-xs font-medium text-muted-foreground whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(property.id)}
                      className="flex items-center gap-1 hover:text-foreground"
                    >
                      <span>{property.name}</span>
                      {isSorted ? (
                        sort.direction === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-35" />
                      )}
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columnCount} className="py-8 text-center text-xs text-muted-foreground">
                  {emptyMessage}
                </TableCell>
              </TableRow>
            ) : (
              <>
                {topPadding > 0 ? (
                  <TableRow aria-hidden="true" className="border-0 hover:bg-transparent">
                    <TableCell colSpan={columnCount} className="h-0 border-0 p-0" style={{ height: topPadding }} />
                  </TableRow>
                ) : null}
                {renderedRows.map((row) => (
                  <TableRow key={row.noteId} className="group h-[36px] border-b border-border/60 hover:bg-muted/40">
                    <TableCell className="sticky left-0 z-10 max-w-96 border-r bg-card px-3 py-1.5 group-hover:bg-muted/40">
                      <Button
                        type="button"
                        variant="link"
                        size="xs"
                        className="h-auto max-w-full justify-start p-0 text-left font-medium text-foreground"
                        onClick={() => onOpenNote(row.noteId)}
                      >
                        <span className="truncate" title={row.title}>{row.title || 'Untitled'}</span>
                      </Button>
                    </TableCell>
                    {visibleProperties.map((property) => {
                      const values = rawCellValues(row, property);
                      const formatted = formatNotionCell(row, property);
                      const isPill = property.type === 'select' || property.type === 'multi-select';
                      const isId = isIdLikeProperty(property);
                      const isDate = property.type === 'date';
                      const cellContent = isPill && values.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {values.slice(0, 3).map((label) => (
                            <span
                              key={label}
                              className={cn(
                                'inline-flex max-w-36 items-center truncate rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none',
                                pillToneClass(label),
                              )}
                              title={label}
                            >
                              {label}
                            </span>
                          ))}
                          {values.length > 3 ? (
                            <span className="text-[10px] text-muted-foreground">+{values.length - 3}</span>
                          ) : null}
                        </div>
                      ) : isId && formatted !== '—' ? (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/90">
                          {formatted}
                        </span>
                      ) : (
                        <span
                          className={cn(
                            'block max-w-56 truncate text-xs',
                            formatted === '—' ? 'text-muted-foreground/50' : isDate ? 'tabular-nums text-muted-foreground' : 'text-foreground/90',
                          )}
                          title={formatted === '—' ? undefined : formatted}
                        >
                          {formatted}
                        </span>
                      );

                      return (
                        <TableCell
                          key={property.id}
                          className="border-r border-border/40 last:border-r-0 px-2.5 py-1.5"
                        >
                          {onEditCell ? (
                            <button
                              type="button"
                              onClick={() => onEditCell(row, property)}
                              className="flex w-full items-center text-left hover:opacity-80"
                            >
                              {cellContent}
                            </button>
                          ) : (
                            cellContent
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
                {bottomPadding > 0 ? (
                  <TableRow aria-hidden="true" className="border-0 hover:bg-transparent">
                    <TableCell colSpan={columnCount} className="h-0 border-0 p-0" style={{ height: bottomPadding }} />
                  </TableRow>
                ) : null}
              </>
            )}
          </TableBody>
        </table>
      </div>
    </div>
  );
}
