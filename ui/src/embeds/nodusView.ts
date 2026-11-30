import type { Property } from '../../../src/database/schema.js';
import type { DatabaseFilter, DatabaseFilterOperator } from '../database-table.js';

/**
 * `nodus-view` fenced-block directive.
 *
 * A normal Markdown note can embed a saved database view by writing a standard
 * fenced code block:
 *
 * ```nodus-view
 * database: <database-uuid>
 * view: <view-uuid>
 * height: 320
 * filter: Project Tag = O'Zone
 * ```
 *
 * The fence is ordinary Markdown text: it needs no new vault file, no schema
 * version and no migration. Older Nodus builds (and other Markdown editors)
 * simply show it as a code block. Database rows stay in their notes; this
 * directive only references a database and one of its saved views.
 */

export const NODUS_VIEW_FENCE_LANGUAGE = 'nodus-view';
export const DEFAULT_EMBED_HEIGHT = 320;
export const MIN_EMBED_HEIGHT = 160;
export const MAX_EMBED_HEIGHT = 1200;
const MAX_DIRECTIVE_LENGTH = 2048;
const MAX_INLINE_FILTERS = 10;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type InlineEmbedOperator = 'equals' | 'contains' | 'greater' | 'less' | 'is-empty' | 'is-not-empty';

export interface InlineEmbedFilter {
  property: string;
  operator: InlineEmbedOperator;
  value?: string;
}

export interface NodusViewSpec {
  databaseId: string;
  viewId: string;
  height: number;
  filters?: InlineEmbedFilter[];
}

export type NodusViewParseResult =
  | { ok: true; spec: NodusViewSpec }
  | { ok: false; message: string };

function parseInlineFilterExpression(raw: string, lineNumber: number): { ok: true; filter: InlineEmbedFilter } | { ok: false; message: string } {
  const emptyMatch = /^(.+?)\s+(is-empty|is-not-empty)$/i.exec(raw);
  if (emptyMatch) {
    const property = emptyMatch[1]!.trim();
    const operator = emptyMatch[2]!.toLowerCase() as 'is-empty' | 'is-not-empty';
    if (!property) return { ok: false, message: `Line ${lineNumber}: filter property is required.` };
    return { ok: true, filter: { property, operator } };
  }

  const containsMatch = /^(.+?)\s+(?:contains|~)\s+(.+)$/i.exec(raw);
  if (containsMatch) {
    const property = containsMatch[1]!.trim();
    const value = containsMatch[2]!.trim();
    if (!property || !value) return { ok: false, message: `Line ${lineNumber}: filter must include property and value.` };
    return { ok: true, filter: { property, operator: 'contains', value } };
  }

  const cmpMatch = /^(.+?)\s*(=|>|<)\s*(.+)$/.exec(raw);
  if (cmpMatch) {
    const property = cmpMatch[1]!.trim();
    const symbol = cmpMatch[2]!;
    const value = cmpMatch[3]!.trim();
    if (!property || !value) return { ok: false, message: `Line ${lineNumber}: filter must include property and value.` };
    const operator: InlineEmbedOperator = symbol === '=' ? 'equals' : symbol === '>' ? 'greater' : 'less';
    return { ok: true, filter: { property, operator, value } };
  }

  return {
    ok: false,
    message: `Line ${lineNumber}: filter must use "<Property> = <value>", "contains <value>", "> <value>", "< <value>", "is-empty", or "is-not-empty".`,
  };
}

export function parseNodusViewDirective(source: string): NodusViewParseResult {
  if (source.length > MAX_DIRECTIVE_LENGTH) return { ok: false, message: `Embed directive is longer than ${MAX_DIRECTIVE_LENGTH} characters.` };
  const values = new Map<string, string>();
  const filters: InlineEmbedFilter[] = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? '').trim();
    if (line === '') continue;
    const separator = line.indexOf(':');
    if (separator < 1) return { ok: false, message: `Line ${index + 1} is not "key: value".` };
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'filter') {
      if (value === '') return { ok: false, message: `Key "${key}" has no value.` };
      if (filters.length >= MAX_INLINE_FILTERS) {
        return { ok: false, message: `Too many inline filters (maximum ${MAX_INLINE_FILTERS}).` };
      }
      const parsedFilter = parseInlineFilterExpression(value, index + 1);
      if (!parsedFilter.ok) return parsedFilter;
      filters.push(parsedFilter.filter);
      continue;
    }
    if (key !== 'database' && key !== 'view' && key !== 'height') {
      return { ok: false, message: `Unknown key "${key}". Use database, view, height, or filter.` };
    }
    if (values.has(key)) return { ok: false, message: `Key "${key}" appears twice.` };
    if (value === '') return { ok: false, message: `Key "${key}" has no value.` };
    values.set(key, value);
  }

  const databaseId = values.get('database');
  const viewId = values.get('view');
  if (databaseId === undefined) return { ok: false, message: 'Missing "database: <uuid>".' };
  if (viewId === undefined) return { ok: false, message: 'Missing "view: <uuid>".' };
  if (!UUID_V4.test(databaseId)) return { ok: false, message: 'database must be a lowercase UUID v4.' };
  if (!UUID_V4.test(viewId)) return { ok: false, message: 'view must be a lowercase UUID v4.' };

  const rawHeight = values.get('height');
  let height = DEFAULT_EMBED_HEIGHT;
  if (rawHeight !== undefined) {
    if (!/^\d{1,4}$/.test(rawHeight)) return { ok: false, message: 'height must be a whole number of pixels.' };
    height = Number(rawHeight);
    if (height < MIN_EMBED_HEIGHT || height > MAX_EMBED_HEIGHT) {
      return { ok: false, message: `height must be between ${MIN_EMBED_HEIGHT} and ${MAX_EMBED_HEIGHT}.` };
    }
  }

  return {
    ok: true,
    spec: {
      databaseId,
      viewId,
      height,
      ...(filters.length > 0 ? { filters } : {}),
    },
  };
}

function formatInlineFilterLine(filter: InlineEmbedFilter): string {
  if (filter.operator === 'is-empty' || filter.operator === 'is-not-empty') {
    return `filter: ${filter.property} ${filter.operator}`;
  }
  const op = filter.operator === 'equals' ? '='
    : filter.operator === 'greater' ? '>'
      : filter.operator === 'less' ? '<'
        : 'contains';
  return `filter: ${filter.property} ${op} ${filter.value ?? ''}`;
}

/** Serialize a directive body for insertion into a note. */
export function serializeNodusViewDirective(spec: Pick<NodusViewSpec, 'databaseId' | 'viewId' | 'height' | 'filters'>): string {
  const lines = [`database: ${spec.databaseId}`, `view: ${spec.viewId}`];
  if (spec.height !== DEFAULT_EMBED_HEIGHT) lines.push(`height: ${spec.height}`);
  if (spec.filters) {
    for (const filter of spec.filters) lines.push(formatInlineFilterLine(filter));
  }
  return lines.join('\n');
}

function resolvePropertyFilter(inline: InlineEmbedFilter, properties: readonly Property[]): DatabaseFilter | null {
  const target = inline.property.trim().toLowerCase();
  const property = properties.find((item) => item.id === inline.property || item.name.trim().toLowerCase() === target);
  if (!property) return null;

  if (inline.operator === 'is-empty' || inline.operator === 'is-not-empty') {
    return { id: `inline:${property.id}`, propertyId: property.id, operator: inline.operator };
  }

  const rawValue = inline.value ?? '';
  let operator: DatabaseFilterOperator = inline.operator;
  let value: string | number | boolean = rawValue;

  if (property.type === 'select' || property.type === 'multi-select') {
    const matchedOption = (property.options ?? []).find(
      (opt) => opt.id === rawValue || opt.name.trim().toLowerCase() === rawValue.toLowerCase(),
    );
    if (!matchedOption) return { id: `inline:${property.id}`, propertyId: property.id, operator: 'is', value: '__nomatch__' };
    operator = property.type === 'select' ? 'is' : 'includes';
    value = matchedOption.id;
  } else if (property.type === 'checkbox') {
    operator = 'is';
    value = rawValue.toLowerCase() === 'true' || rawValue.toLowerCase() === 'yes';
  } else if (property.type === 'number') {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return { id: `inline:${property.id}`, propertyId: property.id, operator: 'equals', value: Number.NaN };
    value = parsed;
  } else if (property.type === 'date') {
    operator = inline.operator === 'greater' ? 'after' : inline.operator === 'less' ? 'before' : 'equals';
  } else if (property.type === 'relation') {
    operator = property.relation?.cardinality === 'one' ? 'is' : 'includes';
  }

  return { id: `inline:${property.id}`, propertyId: property.id, operator, value };
}

/**
 * Merge base saved-view filters with inline directive filter overrides.
 * An inline filter on a property overrides any saved filter on that same property.
 */
export function resolveInlineEmbedFilters(
  inlineFilters: readonly InlineEmbedFilter[] | undefined,
  properties: readonly Property[],
  baseFilters: readonly DatabaseFilter[],
): DatabaseFilter[] {
  if (!inlineFilters || inlineFilters.length === 0) return [...baseFilters];
  const resolved: DatabaseFilter[] = [];
  const overriddenPropertyIds = new Set<string>();
  for (const item of inlineFilters) {
    const built = resolvePropertyFilter(item, properties);
    if (built) {
      resolved.push(built);
      overriddenPropertyIds.add(built.propertyId);
    }
  }
  return [
    ...baseFilters.filter((filter) => !overriddenPropertyIds.has(filter.propertyId)),
    ...resolved,
  ];
}

/** Pick the referenced saved view, or null when the database does not contain it. */
export function findEmbeddedView<T extends { view: { id: string } }>(views: readonly T[], viewId: string): T | null {
  return views.find((candidate) => candidate.view.id === viewId) ?? null;
}
