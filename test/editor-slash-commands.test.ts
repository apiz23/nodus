import { describe, expect, it } from 'vitest';
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { detectSlashTrigger, filterSlashCommands } from '../ui/src/editor/slashCommands.js';

function stateAt(doc: string, anchor: number): EditorState {
  return EditorState.create({
    doc,
    selection: EditorSelection.cursor(anchor),
    extensions: [markdown()],
  });
}

describe('CodeMirror slash commands', () => {
  it('triggers at line start and after whitespace with optional query text', () => {
    const start = stateAt('/', 1);
    expect(detectSlashTrigger(start)).toEqual({ from: 0, to: 1, query: '' });

    const query = stateAt('Hello /kanban', 13);
    expect(detectSlashTrigger(query)).toEqual({ from: 6, to: 13, query: 'kanban' });

    const indented = stateAt('  /todo', 7);
    expect(detectSlashTrigger(indented)).toEqual({ from: 2, to: 7, query: 'todo' });
  });

  it('does not trigger inside URLs, inline words, or fenced code blocks', () => {
    expect(detectSlashTrigger(stateAt('https://example.com', 19))).toBeNull();
    expect(detectSlashTrigger(stateAt('foo/bar', 7))).toBeNull();
    expect(detectSlashTrigger(stateAt('```\n/heading\n```', 12))).toBeNull();
    expect(detectSlashTrigger(stateAt('Inline `/heading`', 16))).toBeNull();
  });

  it('filters block and database embed commands by label or keyword', () => {
    expect(filterSlashCommands('').length).toBeGreaterThanOrEqual(10);
    expect(filterSlashCommands('kanban').map((item) => item.id)).toEqual(['database-view']);
    expect(filterSlashCommands('callout').map((item) => item.id)).toEqual(['callout']);
    expect(filterSlashCommands('toggle').map((item) => item.id)).toEqual(['toggle']);
    expect(filterSlashCommands('table').map((item) => item.id)).toContain('table');
    expect(filterSlashCommands('table').map((item) => item.id)).toContain('database-view');
    expect(filterSlashCommands('zzzz-none')).toEqual([]);
  });
});
