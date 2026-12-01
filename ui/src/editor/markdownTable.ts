export type TableAlignment = 'left' | 'center' | 'right' | 'none';

export interface ParsedMarkdownTable {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
}

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;

  let inner = trimmed;
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|') && !inner.endsWith('\\|')) inner = inner.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index]!;
    if (ch === '\\' && inner[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseDelimiterCell(cell: string): TableAlignment | null {
  const trimmed = cell.trim();
  if (!/^:?-{3,}:?$/.test(trimmed)) return null;
  const startsColon = trimmed.startsWith(':');
  const endsColon = trimmed.endsWith(':');
  if (startsColon && endsColon) return 'center';
  if (startsColon) return 'left';
  if (endsColon) return 'right';
  return 'none';
}

function formatDelimiter(alignment: TableAlignment): string {
  switch (alignment) {
    case 'left': return ':---';
    case 'center': return ':---:';
    case 'right': return '---:';
    case 'none': return '---';
  }
}

function escapeCellText(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
}

export function parseMarkdownTableBlock(source: string): ParsedMarkdownTable | null {
  const lines = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');

  if (lines.length < 2) return null;

  const headers = splitTableRow(lines[0]!);
  const rawDelimiters = splitTableRow(lines[1]!);
  if (!headers || !rawDelimiters || headers.length === 0) return null;

  const parsedAlignments = rawDelimiters.map(parseDelimiterCell);
  if (parsedAlignments.some((entry) => entry === null)) return null;

  const colCount = Math.max(headers.length, parsedAlignments.length);
  const normalizedHeaders = Array.from({ length: colCount }, (_, index) => headers[index] ?? '');
  const alignments: TableAlignment[] = Array.from(
    { length: colCount },
    (_, index) => parsedAlignments[index] ?? 'none',
  );

  const rows: string[][] = [];
  for (let rowIndex = 2; rowIndex < lines.length; rowIndex += 1) {
    const cells = splitTableRow(lines[rowIndex]!);
    if (!cells) return null;
    rows.push(Array.from({ length: colCount }, (_, colIndex) => cells[colIndex] ?? ''));
  }

  return { headers: normalizedHeaders, alignments, rows };
}

export function serializeMarkdownTable(table: ParsedMarkdownTable): string {
  const colCount = Math.max(1, table.headers.length);
  const headers = Array.from({ length: colCount }, (_, i) => escapeCellText(table.headers[i] ?? ''));
  const alignments = Array.from({ length: colCount }, (_, i) => table.alignments[i] ?? 'none');

  const lines: string[] = [
    `| ${headers.join(' | ')} |`,
    `| ${alignments.map(formatDelimiter).join(' | ')} |`,
  ];

  for (const row of table.rows) {
    const cells = Array.from({ length: colCount }, (_, i) => escapeCellText(row[i] ?? ''));
    lines.push(`| ${cells.join(' | ')} |`);
  }

  return lines.join('\n');
}

export function updateTableCell(
  table: ParsedMarkdownTable,
  rowIndex: number,
  colIndex: number,
  value: string,
): ParsedMarkdownTable {
  if (rowIndex === -1) {
    return {
      ...table,
      headers: table.headers.map((cell, index) => (index === colIndex ? value : cell)),
    };
  }
  return {
    ...table,
    rows: table.rows.map((row, rIdx) =>
      rIdx === rowIndex ? row.map((cell, cIdx) => (cIdx === colIndex ? value : cell)) : row,
    ),
  };
}

export function addTableRow(table: ParsedMarkdownTable): ParsedMarkdownTable {
  const emptyRow = Array.from({ length: table.headers.length }, () => '');
  return {
    ...table,
    rows: [...table.rows, emptyRow],
  };
}

export function addTableColumn(table: ParsedMarkdownTable): ParsedMarkdownTable {
  const nextNumber = table.headers.length + 1;
  return {
    headers: [...table.headers, `Column ${nextNumber}`],
    alignments: [...table.alignments, 'none'],
    rows: table.rows.map((row) => [...row, '']),
  };
}

export function removeTableRow(table: ParsedMarkdownTable, rowIndex: number): ParsedMarkdownTable {
  if (table.rows.length <= 1) {
    // Keep at least one data row so GFM table remains well-formed and editable.
    return {
      ...table,
      rows: [Array.from({ length: table.headers.length }, () => '')],
    };
  }
  return {
    ...table,
    rows: table.rows.filter((_, idx) => idx !== rowIndex),
  };
}

export function removeTableColumn(table: ParsedMarkdownTable, colIndex: number): ParsedMarkdownTable {
  if (table.headers.length <= 1) return table;
  return {
    headers: table.headers.filter((_, idx) => idx !== colIndex),
    alignments: table.alignments.filter((_, idx) => idx !== colIndex),
    rows: table.rows.map((row) => row.filter((_, idx) => idx !== colIndex)),
  };
}
