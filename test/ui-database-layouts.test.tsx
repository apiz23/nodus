import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GalleryView, KanbanView, ListView } from '../ui/src/DatabaseLayouts.js';
import type { Property } from '../src/database/schema.js';
import type { UiDatabaseRow } from '../src/ui-server/dto.js';

const properties: Property[] = [{ id: 'summary', name: 'Summary', type: 'text' }];
const row: UiDatabaseRow = {
  noteId: 'note-1',
  databaseId: 'db-1',
  title: 'A very long record title',
  path: 'notes/a.md',
  updatedAt: '2026-11-01T00:00:00Z',
  contentHash: 'a'.repeat(64),
  values: { summary: 'Readable value' },
  issues: [],
};

describe('database list view', () => {
  it('renders title, visible formatted properties, and accessible open/edit actions', () => {
    const markup = renderToStaticMarkup(createElement(ListView, {
      rows: [row], visibleProperties: properties, disabled: false, onOpen: () => undefined,
      onEdit: () => undefined, formatValue: (_property, value) => String(value ?? '—'),
    }));
    expect(markup).toContain('aria-label="Database list view"');
    expect(markup).toContain('A very long record title');
    expect(markup).toContain('Readable value');
    expect(markup).toContain('aria-label="Edit Summary for A very long record title"');
    expect(markup).toContain('data-note-open="note-1"');
  });

  it('shows a useful no-match state without rendering missing properties', () => {
    const markup = renderToStaticMarkup(createElement(ListView, {
      rows: [], visibleProperties: [], disabled: false, onOpen: () => undefined,
      onEdit: () => undefined, formatValue: (_property, value) => String(value ?? '—'),
    }));
    expect(markup).toContain('No records match this view.');
  });

  it('does not expose an edit action for derived formula properties', () => {
    const formula: Property = { id: 'formula', name: 'Derived total', type: 'formula', formula: { expression: '1 + 1', resultType: 'number' } };
    const markup = renderToStaticMarkup(createElement(ListView, {
      rows: [{ ...row, values: { ...row.values, formula: 2 } }], visibleProperties: [formula], disabled: false,
      onOpen: () => undefined, onEdit: () => undefined, formatValue: (_property, value) => String(value ?? 'â€”'),
    }));
    expect(markup).toContain('Derived total');
    expect(markup).not.toContain('aria-label="Edit Derived total for A very long record title"');
  });

  it('renders a windowed slice of large lists while exposing each record position', () => {
    const rows = Array.from({ length: 5000 }, (_, index) => ({ ...row, noteId: `note-${index + 1}`, title: `Record ${String(index + 1).padStart(5, '0')}` }));
    const markup = renderToStaticMarkup(createElement(ListView, {
      rows, visibleProperties: properties, disabled: false, onOpen: () => undefined,
      onEdit: () => undefined, formatValue: (_property, value) => String(value ?? '—'),
    }));
    const renderedRecords = [...markup.matchAll(/role="listitem"/g)].length;
    expect(markup).toContain('aria-setsize="5000"');
    expect(markup).toContain('Record 00001');
    expect(markup).not.toContain('Record 05000');
    expect(renderedRecords).toBeGreaterThan(0);
    expect(renderedRecords).toBeLessThan(5000);
  });
});

describe('database gallery view', () => {
  const second = { ...row, noteId: 'note-2', title: 'Second record', values: { summary: 'Another value' } } as UiDatabaseRow;
  const gallery = (rows: UiDatabaseRow[], visibleProperties = properties) => renderToStaticMarkup(createElement(GalleryView, {
    rows, visibleProperties, disabled: false, onOpen: () => undefined,
    onEdit: () => undefined, formatValue: (_property, value) => String(value ?? '—'),
  }));

  it('renders accessible cards with configured properties and open actions', () => {
    const markup = gallery([row, second]);
    expect(markup).toContain('aria-label="Database gallery view"');
    expect(markup).toContain('role="list"');
    expect(markup.match(/role="listitem"/g)).toHaveLength(2);
    expect(markup).toContain('aria-label="A very long record title"');
    expect(markup).toContain('Summary');
    expect(markup).toContain('Readable value');
    expect(markup).toContain('data-note-open="note-1"');
    expect(markup).toContain('data-note-open="note-2"');
  });

  it('preserves the filtered and sorted row order supplied by the parent', () => {
    const markup = gallery([second, row]);
    expect(markup.indexOf('Second record')).toBeLessThan(markup.indexOf('A very long record title'));
  });

  it('renders only configured properties', () => {
    const markup = gallery([row], []);
    expect(markup).toContain('A very long record title');
    expect(markup).not.toContain('Summary');
    expect(markup).not.toContain('Readable value');
  });

  it('shows a useful empty state when no records match', () => {
    const markup = gallery([]);
    expect(markup).toContain('No records match this view.');
    expect(markup).not.toContain('role="listitem"');
  });

  it('renders Side peek triggers across List, Gallery, and Kanban layouts when onPeek is supplied', () => {
    const statusProperty: Property = {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [{ id: 'todo', name: 'Todo' }],
    };
    const listMarkup = renderToStaticMarkup(createElement(ListView, {
      rows: [row], visibleProperties: properties, disabled: false, onOpen: () => undefined,
      onPeek: () => undefined, onEdit: () => undefined, formatValue: (_p, v) => String(v ?? '—'),
    }));
    const galleryMarkup = renderToStaticMarkup(createElement(GalleryView, {
      rows: [row], visibleProperties: properties, disabled: false, onOpen: () => undefined,
      onPeek: () => undefined, onEdit: () => undefined, formatValue: (_p, v) => String(v ?? '—'),
    }));
    const kanbanMarkup = renderToStaticMarkup(createElement(KanbanView, {
      rows: [row], property: statusProperty, visibleProperties: properties, disabled: false,
      onOpen: () => undefined, onPeek: () => undefined, onEdit: () => undefined, formatValue: (_p, v) => String(v ?? '—'),
    }));
    expect(listMarkup).toContain('aria-label="Side peek A very long record title"');
    expect(galleryMarkup).toContain('aria-label="Side peek A very long record title"');
    expect(kanbanMarkup).toContain('aria-label="Side peek A very long record title"');
  });
});
