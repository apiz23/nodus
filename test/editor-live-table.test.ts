import { describe, expect, it } from 'vitest';
import {
  addTableColumn,
  addTableRow,
  parseMarkdownTableBlock,
  removeTableColumn,
  removeTableRow,
  serializeMarkdownTable,
  updateTableCell,
} from '../ui/src/editor/markdownTable.js';

describe('Interactive Markdown table parser and mutations', () => {
  it('parses GFM table headers, alignments, escaped pipes, and body rows', () => {
    const raw = [
      '| Feature | Owner | Priority |',
      '| :--- | :---: | ---: |',
      '| Table \\| UI | Alice | High |',
      '| Search | Bob | Medium |',
    ].join('\n');

    const parsed = parseMarkdownTableBlock(raw);
    expect(parsed).toEqual({
      headers: ['Feature', 'Owner', 'Priority'],
      alignments: ['left', 'center', 'right'],
      rows: [
        ['Table | UI', 'Alice', 'High'],
        ['Search', 'Bob', 'Medium'],
      ],
    });

    expect(serializeMarkdownTable(parsed!)).toBe(raw);
  });

  it('adds, updates, and removes rows and columns cleanly', () => {
    const base = parseMarkdownTableBlock('| Col 1 | Col 2 |\n| --- | --- |\n| A | B |')!;

    const editedHeader = updateTableCell(base, -1, 0, 'Task');
    const editedCell = updateTableCell(editedHeader, 0, 1, 'Done');
    expect(serializeMarkdownTable(editedCell)).toBe('| Task | Col 2 |\n| --- | --- |\n| A | Done |');

    const withRow = addTableRow(editedCell);
    expect(withRow.rows).toHaveLength(2);
    expect(serializeMarkdownTable(withRow)).toBe('| Task | Col 2 |\n| --- | --- |\n| A | Done |\n|  |  |');

    const withCol = addTableColumn(withRow);
    expect(withCol.headers).toEqual(['Task', 'Col 2', 'Column 3']);
    expect(withCol.rows[0]).toEqual(['A', 'Done', '']);

    const removedRow = removeTableRow(withCol, 0);
    expect(removedRow.rows).toEqual([['', '', '']]);

    const removedCol = removeTableColumn(removedRow, 1);
    expect(removedCol.headers).toEqual(['Task', 'Column 3']);
  });
});
