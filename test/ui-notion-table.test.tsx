import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Property } from '../src/database/schema';
import type { UiDatabaseRow } from '../src/ui-server/dto';
import { NotionTableView, filterAndSortNotionRows } from '@/database/NotionTableView';

const testIdProp: Property = {
  id: 'prop-id',
  name: 'Test ID',
  type: 'text',
  autoId: { prefix: 'TC-', padLength: 3 },
};

const statusProp: Property = {
  id: 'prop-status',
  name: 'Status',
  type: 'select',
  options: [
    { id: 'opt-done', name: 'Done' },
    { id: 'opt-progress', name: 'In progress' },
    { id: 'opt-not-started', name: 'Not started' },
  ],
};

const platformProp: Property = {
  id: 'prop-platform',
  name: 'Platform',
  type: 'multi-select',
  options: [
    { id: 'opt-ios', name: 'iPhone' },
    { id: 'opt-android', name: 'Android' },
  ],
};

const properties = [testIdProp, statusProp, platformProp];

function makeRow(index: number, title: string, values: UiDatabaseRow['values']): UiDatabaseRow {
  return {
    noteId: `note-${index}`,
    databaseId: 'db-1',
    path: `notes/row-${index}.md`,
    title,
    updatedAt: '2026-12-03T00:00:00Z',
    contentHash: `hash-${index}`,
    issues: [],
    values,
  };
}

describe('NotionTableView', () => {
  const sampleRows = [
    makeRow(1, 'Upload video on iOS', { 'prop-id': 'TC-10', 'prop-status': 'opt-done', 'prop-platform': ['opt-ios'] }),
    makeRow(2, 'Offline playback cache', { 'prop-id': 'TC-2', 'prop-status': 'opt-progress', 'prop-platform': ['opt-android', 'opt-ios'] }),
    makeRow(3, 'Empty platform check', { 'prop-id': 'TC-3', 'prop-status': 'opt-not-started' }),
  ];

  it('filters by query and property rules and sorts naturally', () => {
    const byQuery = filterAndSortNotionRows(sampleRows, properties, 'offline', [], null);
    expect(byQuery.map((r) => r.noteId)).toEqual(['note-2']);

    const byStatus = filterAndSortNotionRows(
      sampleRows,
      properties,
      '',
      [{ id: 'f1', propertyId: 'prop-status', operator: 'is', value: 'Done' }],
      null,
    );
    expect(byStatus.map((r) => r.noteId)).toEqual(['note-1']);

    const byEmpty = filterAndSortNotionRows(
      sampleRows,
      properties,
      '',
      [{ id: 'f2', propertyId: 'prop-platform', operator: 'empty', value: '' }],
      null,
    );
    expect(byEmpty.map((r) => r.noteId)).toEqual(['note-3']);

    const sorted = filterAndSortNotionRows(sampleRows, properties, '', [], { propertyId: 'prop-id', direction: 'asc' });
    expect(sorted.map((r) => r.values['prop-id'])).toEqual(['TC-2', 'TC-3', 'TC-10']);
  });

  it('renders Notion-style toolbar controls and virtualizes 750 rows', () => {
    const many = Array.from({ length: 750 }, (_, idx) =>
      makeRow(idx + 1, `Case ${idx + 1}`, { 'prop-id': `TC-${idx + 1}`, 'prop-status': 'opt-done' }),
    );
    const html = renderToStaticMarkup(
      createElement(NotionTableView, {
        allProperties: properties,
        defaultVisiblePropertyIds: ['prop-id', 'prop-status'],
        rows: many,
        height: 240,
        onOpenNote: () => undefined,
      }),
    );

    expect(html).toContain('Search rows');
    expect(html).toContain('Filter');
    expect(html).toContain('Columns');
    expect(html).toContain('2/3');
    expect(html).toContain('750 rows');
    expect(html).toContain('Expand');
    const trCount = (html.match(/<tr/g) ?? []).length;
    expect(trCount).toBeGreaterThan(2);
    expect(trCount).toBeLessThan(60);
  });
});
