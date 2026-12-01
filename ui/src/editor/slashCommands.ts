import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

export interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  keywords: readonly string[];
  kind: 'snippet' | 'embed-database';
  /** Markdown snippet to insert replacing `/query`; `cursorOffset` places the caret inside it. */
  snippet?: string;
  cursorOffset?: number;
}

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: 'heading-1',
    label: 'Heading 1',
    description: 'Large section heading',
    keywords: ['h1', 'title', 'heading', 'section'],
    kind: 'snippet',
    snippet: '# ',
  },
  {
    id: 'heading-2',
    label: 'Heading 2',
    description: 'Medium subsection heading',
    keywords: ['h2', 'subtitle', 'heading'],
    kind: 'snippet',
    snippet: '## ',
  },
  {
    id: 'heading-3',
    label: 'Heading 3',
    description: 'Small heading',
    keywords: ['h3', 'heading'],
    kind: 'snippet',
    snippet: '### ',
  },
  {
    id: 'todo',
    label: 'To-do list',
    description: 'Checkbox task item',
    keywords: ['task', 'checkbox', 'todo', 'check'],
    kind: 'snippet',
    snippet: '- [ ] ',
  },
  {
    id: 'bullet-list',
    label: 'Bulleted list',
    description: 'Simple bulleted list',
    keywords: ['ul', 'bullet', 'list'],
    kind: 'snippet',
    snippet: '- ',
  },
  {
    id: 'numbered-list',
    label: 'Numbered list',
    description: 'Ordered list item',
    keywords: ['ol', 'number', 'list'],
    kind: 'snippet',
    snippet: '1. ',
  },
  {
    id: 'quote',
    label: 'Quote',
    description: 'Blockquote',
    keywords: ['blockquote', 'quote'],
    kind: 'snippet',
    snippet: '> ',
  },
  {
    id: 'callout',
    label: 'Callout',
    description: 'Highlighted note callout',
    keywords: ['callout', 'note', 'alert', 'box'],
    kind: 'snippet',
    snippet: '> [!NOTE]\n> ',
  },
  {
    id: 'toggle',
    label: 'Toggle list',
    description: 'Collapsible details block',
    keywords: ['toggle', 'details', 'collapse', 'accordion'],
    kind: 'snippet',
    snippet: '<details>\n<summary>Toggle</summary>\n\n\n</details>',
    cursorOffset: '<details>\n<summary>Toggle</summary>\n\n'.length,
  },
  {
    id: 'table',
    label: 'Table',
    description: '2-column Markdown table',
    keywords: ['table', 'grid', 'columns'],
    kind: 'snippet',
    snippet: '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n',
    cursorOffset: '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n'.length,
  },
  {
    id: 'code',
    label: 'Code block',
    description: 'Fenced code block',
    keywords: ['code', 'fence', 'snippet'],
    kind: 'snippet',
    snippet: '```\n\n```',
    cursorOffset: 4,
  },
  {
    id: 'divider',
    label: 'Divider',
    description: 'Horizontal rule',
    keywords: ['hr', 'divider', 'line', 'separator'],
    kind: 'snippet',
    snippet: '---\n',
  },
  {
    id: 'database-view',
    label: 'Database view',
    description: 'Embed Table, Kanban, Gallery, or Calendar view',
    keywords: ['database', 'table', 'kanban', 'board', 'gallery', 'calendar', 'embed', 'view'],
    kind: 'embed-database',
  },
];

export interface SlashTriggerMatch {
  /** Absolute offset of `/` in the document. */
  from: number;
  /** Current cursor offset (`to`). */
  to: number;
  /** Query typed after `/`. */
  query: string;
}

const CODE_NODE_NAMES = new Set(['FencedCode', 'CodeBlock', 'InlineCode']);

function insideCodeContext(state: EditorState, pos: number): boolean {
  let node = syntaxTree(state).resolveInner(pos, -1);
  while (node) {
    if (CODE_NODE_NAMES.has(node.name) && pos > node.from && pos <= node.to) {
      return true;
    }
    if (node.parent === null) break;
    node = node.parent;
  }
  return false;
}

/**
 * Detect an active `/command` trigger immediately before the caret when the
 * selection is collapsed and outside code blocks.
 */
export function detectSlashTrigger(state: EditorState): SlashTriggerMatch | null {
  if (state.readOnly) return null;
  const range = state.selection.main;
  if (!range.empty) return null;
  const pos = range.head;
  if (insideCodeContext(state, pos)) return null;

  const line = state.doc.lineAt(pos);
  const beforeCursor = line.text.slice(0, pos - line.from);
  const match = /(?:^|\s)\/([a-zA-Z0-9-]*)$/.exec(beforeCursor);
  if (match === null) return null;

  const slashOffsetInLine = beforeCursor.lastIndexOf('/');
  if (slashOffsetInLine < 0) return null;

  return {
    from: line.from + slashOffsetInLine,
    to: pos,
    query: match[1] ?? '',
  };
}

/** Filter slash commands by case-insensitive substring match against label or keywords. */
export function filterSlashCommands(query: string): readonly SlashCommandItem[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === '') return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter((item) =>
    item.label.toLowerCase().includes(normalized)
    || item.description.toLowerCase().includes(normalized)
    || item.keywords.some((keyword) => keyword.includes(normalized)),
  );
}
