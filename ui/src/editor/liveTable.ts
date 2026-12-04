import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';
import {
  addTableColumn,
  addTableRow,
  parseMarkdownTableBlock,
  removeTableColumn,
  removeTableRow,
  serializeMarkdownTable,
  updateTableCell,
  type ParsedMarkdownTable,
} from './markdownTable.js';

function readSpanFromWrap(wrap: HTMLElement): { from: number; to: number } | null {
  const from = Number(wrap.dataset.tableFrom);
  const to = Number(wrap.dataset.tableTo);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return { from, to };
}

function readCurrentTable(view: EditorView, wrap: HTMLElement): {
  from: number;
  to: number;
  table: ParsedMarkdownTable;
} | null {
  const span = readSpanFromWrap(wrap);
  if (!span) return null;
  const raw = view.state.doc.sliceString(span.from, span.to);
  const table = parseMarkdownTableBlock(raw);
  if (!table) return null;
  return { ...span, table };
}

function focusTableCellAfterRender(
  view: EditorView,
  expectedTableStart: number,
  rowIndex: number,
  colIndex: number,
): void {
  window.requestAnimationFrame(() => {
    const wraps = view.dom.querySelectorAll<HTMLElement>('.cm-live-table-wrap');
    for (const wrap of wraps) {
      if (Number(wrap.dataset.tableFrom) !== expectedTableStart) continue;
      const target = wrap.querySelector<HTMLInputElement>(
        `input.cm-live-table-input[data-row="${rowIndex}"][data-col="${colIndex}"]`,
      );
      if (target) {
        target.focus();
        const len = target.value.length;
        target.setSelectionRange(len, len);
      }
      return;
    }
  });
}

class LiveTableWidget extends WidgetType {
  readonly from: number;
  readonly to: number;
  readonly source: string;
  readonly parsed: ParsedMarkdownTable;

  constructor(from: number, to: number, source: string, parsed: ParsedMarkdownTable) {
    super();
    this.from = from;
    this.to = to;
    this.source = source;
    this.parsed = parsed;
  }

  override eq(other: LiveTableWidget): boolean {
    return (
      other instanceof LiveTableWidget &&
      other.from === this.from &&
      other.to === this.to &&
      other.source === this.source
    );
  }

  override updateDOM(dom: HTMLElement): boolean {
    const prevRows = Number(dom.dataset.rowCount);
    const prevCols = Number(dom.dataset.colCount);
    if (prevRows !== this.parsed.rows.length || prevCols !== this.parsed.headers.length) {
      return false;
    }

    dom.dataset.tableFrom = String(this.from);
    dom.dataset.tableTo = String(this.to);

    const active = document.activeElement;
    const inputs = dom.querySelectorAll<HTMLInputElement>('input.cm-live-table-input');
    for (const input of inputs) {
      if (input === active) continue;
      const rIdx = Number(input.dataset.row);
      const cIdx = Number(input.dataset.col);
      const expectedValue = rIdx === -1
        ? (this.parsed.headers[cIdx] ?? '')
        : (this.parsed.rows[rIdx]?.[cIdx] ?? '');
      if (input.value !== expectedValue) {
        input.value = expectedValue;
      }
    }
    return true;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-live-table-wrap';
    wrap.dataset.tableFrom = String(this.from);
    wrap.dataset.tableTo = String(this.to);
    wrap.dataset.rowCount = String(this.parsed.rows.length);
    wrap.dataset.colCount = String(this.parsed.headers.length);

    const toolbar = document.createElement('div');
    toolbar.className = 'cm-live-table-bar';

    const label = document.createElement('span');
    label.className = 'cm-live-table-label';
    label.textContent = `Table · ${this.parsed.headers.length} × ${this.parsed.rows.length}`;
    toolbar.appendChild(label);

    const rawBtn = document.createElement('button');
    rawBtn.type = 'button';
    rawBtn.className = 'cm-live-table-btn';
    rawBtn.textContent = '</> Raw Markdown';
    rawBtn.title = 'Edit raw Markdown pipe syntax';
    rawBtn.addEventListener('mousedown', (event) => event.preventDefault());
    rawBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const span = readSpanFromWrap(wrap);
      if (!span) return;
      const anchor = Math.min(span.from + 2, span.to);
      view.dispatch({ selection: { anchor } });
      view.focus();
    });
    toolbar.appendChild(rawBtn);
    wrap.appendChild(toolbar);

    const scroller = document.createElement('div');
    scroller.className = 'cm-live-table-scroll';

    const gridRow = document.createElement('div');
    gridRow.className = 'cm-live-table-grid-row';

    const tableEl = document.createElement('table');
    tableEl.className = 'cm-live-table';
    tableEl.setAttribute('aria-label', 'Interactive Markdown table');

    const commitTable = (nextTable: ParsedMarkdownTable, nextFocus?: { row: number; col: number }) => {
      const current = readCurrentTable(view, wrap);
      if (!current) return;
      const serialized = serializeMarkdownTable(nextTable);
      view.dispatch({
        changes: { from: current.from, to: current.to, insert: serialized },
      });
      if (nextFocus) {
        focusTableCellAfterRender(view, current.from, nextFocus.row, nextFocus.col);
      }
    };

    const createCellInput = (rowIndex: number, colIndex: number, value: string, isHeader: boolean): HTMLInputElement => {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = value;
      input.className = isHeader ? 'cm-live-table-input cm-live-table-input-header' : 'cm-live-table-input';
      input.dataset.row = String(rowIndex);
      input.dataset.col = String(colIndex);
      input.placeholder = isHeader ? `Column ${colIndex + 1}` : 'Empty';
      input.setAttribute('aria-label', isHeader ? `Column ${colIndex + 1} header` : `Row ${rowIndex + 1}, Column ${colIndex + 1}`);

      input.addEventListener('input', () => {
        const current = readCurrentTable(view, wrap);
        if (!current) return;
        const nextTable = updateTableCell(current.table, rowIndex, colIndex, input.value);
        const serialized = serializeMarkdownTable(nextTable);
        view.dispatch({
          changes: { from: current.from, to: current.to, insert: serialized },
        });
      });

      input.addEventListener('keydown', (event) => {
        const current = readCurrentTable(view, wrap);
        if (!current) return;
        const totalCols = current.table.headers.length;
        const totalRows = current.table.rows.length;

        if (event.key === 'Escape') {
          event.preventDefault();
          input.blur();
          view.focus();
          return;
        }

        if (event.key === 'Tab') {
          event.preventDefault();
          if (event.shiftKey) {
            if (colIndex > 0) {
              focusTableCellAfterRender(view, current.from, rowIndex, colIndex - 1);
            } else if (rowIndex > -1) {
              focusTableCellAfterRender(view, current.from, rowIndex - 1, totalCols - 1);
            }
            return;
          }
          if (colIndex + 1 < totalCols) {
            focusTableCellAfterRender(view, current.from, rowIndex, colIndex + 1);
          } else if (rowIndex + 1 < totalRows) {
            focusTableCellAfterRender(view, current.from, rowIndex + 1, 0);
          } else {
            commitTable(addTableRow(current.table), { row: totalRows, col: 0 });
          }
          return;
        }

        if (event.key === 'Enter') {
          event.preventDefault();
          if (rowIndex + 1 < totalRows) {
            focusTableCellAfterRender(view, current.from, rowIndex + 1, colIndex);
          } else {
            commitTable(addTableRow(current.table), { row: totalRows, col: colIndex });
          }
        }
      });

      return input;
    };

    // Header
    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    this.parsed.headers.forEach((headerText, colIndex) => {
      const th = document.createElement('th');
      th.className = 'cm-live-table-th';
      const cellWrap = document.createElement('div');
      cellWrap.className = 'cm-live-table-header-cell';
      cellWrap.appendChild(createCellInput(-1, colIndex, headerText, true));

      if (this.parsed.headers.length > 1) {
        const delColBtn = document.createElement('button');
        delColBtn.type = 'button';
        delColBtn.className = 'cm-live-table-del';
        delColBtn.textContent = '×';
        delColBtn.title = `Remove column ${colIndex + 1}`;
        delColBtn.setAttribute('aria-label', `Remove column ${colIndex + 1}`);
        delColBtn.addEventListener('mousedown', (e) => e.preventDefault());
        delColBtn.addEventListener('click', (e) => {
          e.preventDefault();
          const current = readCurrentTable(view, wrap);
          if (!current) return;
          commitTable(removeTableColumn(current.table, colIndex), {
            row: -1,
            col: Math.min(colIndex, current.table.headers.length - 2),
          });
        });
        cellWrap.appendChild(delColBtn);
      }

      th.appendChild(cellWrap);
      headTr.appendChild(th);
    });

    const actionsTh = document.createElement('th');
    actionsTh.className = 'cm-live-table-th-action';
    headTr.appendChild(actionsTh);
    thead.appendChild(headTr);
    tableEl.appendChild(thead);

    // Body rows
    const tbody = document.createElement('tbody');
    this.parsed.rows.forEach((rowCells, rowIndex) => {
      const tr = document.createElement('tr');
      rowCells.forEach((cellText, colIndex) => {
        const td = document.createElement('td');
        td.className = 'cm-live-table-td';
        td.appendChild(createCellInput(rowIndex, colIndex, cellText, false));
        tr.appendChild(td);
      });

      const actionTd = document.createElement('td');
      actionTd.className = 'cm-live-table-td-action';
      if (this.parsed.rows.length > 1) {
        const delRowBtn = document.createElement('button');
        delRowBtn.type = 'button';
        delRowBtn.className = 'cm-live-table-del';
        delRowBtn.textContent = '×';
        delRowBtn.title = `Remove row ${rowIndex + 1}`;
        delRowBtn.setAttribute('aria-label', `Remove row ${rowIndex + 1}`);
        delRowBtn.addEventListener('mousedown', (e) => e.preventDefault());
        delRowBtn.addEventListener('click', (e) => {
          e.preventDefault();
          const current = readCurrentTable(view, wrap);
          if (!current) return;
          commitTable(removeTableRow(current.table, rowIndex), {
            row: Math.min(rowIndex, current.table.rows.length - 2),
            col: 0,
          });
        });
        actionTd.appendChild(delRowBtn);
      }
      tr.appendChild(actionTd);
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);

    gridRow.appendChild(tableEl);

    const addColBtn = document.createElement('button');
    addColBtn.type = 'button';
    addColBtn.className = 'cm-live-table-add-col';
    addColBtn.textContent = '+';
    addColBtn.title = 'Add column';
    addColBtn.setAttribute('aria-label', 'Add table column');
    addColBtn.addEventListener('mousedown', (e) => e.preventDefault());
    addColBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const current = readCurrentTable(view, wrap);
      if (!current) return;
      commitTable(addTableColumn(current.table), {
        row: -1,
        col: current.table.headers.length,
      });
    });
    gridRow.appendChild(addColBtn);

    scroller.appendChild(gridRow);
    wrap.appendChild(scroller);

    const footer = document.createElement('div');
    footer.className = 'cm-live-table-footer';
    const addRowBtn = document.createElement('button');
    addRowBtn.type = 'button';
    addRowBtn.className = 'cm-live-table-add-row';
    addRowBtn.textContent = '+ Add row';
    addRowBtn.addEventListener('mousedown', (e) => e.preventDefault());
    addRowBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const current = readCurrentTable(view, wrap);
      if (!current) return;
      commitTable(addTableRow(current.table), {
        row: current.table.rows.length,
        col: 0,
      });
    });
    footer.appendChild(addRowBtn);
    wrap.appendChild(footer);

    return wrap;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function hasSelectionInside(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

function buildTableDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const tree = ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  tree.iterate({
    enter(node) {
      if (node.name !== 'Table') return;
      if (hasSelectionInside(state, node.from, node.to)) return false;

      const source = state.doc.sliceString(node.from, node.to);
      const parsed = parseMarkdownTableBlock(source);
      if (!parsed) return false;

      ranges.push(
        Decoration.replace({
          widget: new LiveTableWidget(node.from, node.to, source, parsed),
          block: true,
        }).range(node.from, node.to),
      );
      return false;
    },
  });
  return Decoration.set(ranges, true);
}

const liveTableField = StateField.define<DecorationSet>({
  create(state) {
    return buildTableDecorations(state);
  },
  update(decorations, transaction) {
    if (
      transaction.docChanged ||
      transaction.selection ||
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
    ) {
      return buildTableDecorations(transaction.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function liveTable(): Extension {
  return [
    liveTableField,
    EditorView.baseTheme({
      '.cm-live-table-wrap': {
        margin: '0.75rem 0',
        border: '1px solid var(--border)',
        borderRadius: '0.5rem',
        backgroundColor: 'var(--background)',
        overflow: 'hidden',
      },
      '.cm-live-table-bar': {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.5rem',
        padding: '0.25rem 0.6rem',
        borderBottom: '1px solid var(--border)',
        backgroundColor: 'color-mix(in oklab, var(--muted) 45%, transparent)',
        fontSize: '0.72rem',
        color: 'var(--muted-foreground)',
      },
      '.cm-live-table-label': {
        fontWeight: 500,
      },
      '.cm-live-table-btn': {
        border: '1px solid var(--border)',
        borderRadius: '0.3rem',
        padding: '0.1rem 0.45rem',
        fontSize: '0.7rem',
        backgroundColor: 'var(--background)',
        color: 'var(--foreground)',
        cursor: 'pointer',
      },
      '.cm-live-table-btn:hover': {
        backgroundColor: 'var(--accent)',
      },
      '.cm-live-table-scroll': {
        overflowX: 'auto',
      },
      '.cm-live-table-grid-row': {
        display: 'flex',
        alignItems: 'stretch',
        minWidth: '100%',
      },
      '.cm-live-table': {
        width: '100%',
        borderCollapse: 'collapse',
        tableLayout: 'fixed',
        fontSize: '0.875rem',
      },
      '.cm-live-table-th, .cm-live-table-td': {
        borderRight: '1px solid var(--border)',
        borderBottom: '1px solid var(--border)',
        padding: 0,
        verticalAlign: 'middle',
      },
      '.cm-live-table-th': {
        backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)',
      },
      '.cm-live-table-header-cell': {
        display: 'flex',
        alignItems: 'center',
        gap: '0.15rem',
      },
      '.cm-live-table-th-action, .cm-live-table-td-action': {
        width: '1.75rem',
        borderBottom: '1px solid var(--border)',
        textAlign: 'center',
        padding: '0 0.15rem',
      },
      '.cm-live-table-th-action': {
        backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)',
      },
      '.cm-live-table-input': {
        width: '100%',
        minWidth: '5rem',
        padding: '0.45rem 0.6rem',
        backgroundColor: 'transparent',
        border: 'none',
        outline: 'none',
        color: 'var(--foreground)',
        font: 'inherit',
      },
      '.cm-live-table-input:focus': {
        boxShadow: 'inset 0 0 0 2px var(--ring)',
        backgroundColor: 'color-mix(in oklab, var(--accent) 25%, transparent)',
      },
      '.cm-live-table-input-header': {
        fontWeight: 600,
      },
      '.cm-live-table-del': {
        border: 'none',
        background: 'transparent',
        color: 'var(--muted-foreground)',
        cursor: 'pointer',
        padding: '0 0.3rem',
        fontSize: '0.85rem',
        lineHeight: 1,
        opacity: 0.65,
      },
      '.cm-live-table-del:hover': {
        color: 'var(--destructive)',
        opacity: 1,
      },
      '.cm-live-table-add-col': {
        width: '2rem',
        flexShrink: 0,
        border: 'none',
        borderLeft: '1px solid var(--border)',
        borderBottom: '1px solid var(--border)',
        backgroundColor: 'color-mix(in oklab, var(--muted) 35%, transparent)',
        color: 'var(--muted-foreground)',
        cursor: 'pointer',
        fontSize: '0.95rem',
      },
      '.cm-live-table-add-col:hover': {
        backgroundColor: 'var(--accent)',
        color: 'var(--foreground)',
      },
      '.cm-live-table-footer': {
        padding: '0.2rem 0.5rem',
      },
      '.cm-live-table-add-row': {
        width: '100%',
        textAlign: 'left',
        border: 'none',
        background: 'transparent',
        color: 'var(--muted-foreground)',
        cursor: 'pointer',
        padding: '0.2rem 0.25rem',
        fontSize: '0.78rem',
        borderRadius: '0.25rem',
      },
      '.cm-live-table-add-row:hover': {
        backgroundColor: 'var(--accent)',
        color: 'var(--foreground)',
      },
    }),
  ];
}
