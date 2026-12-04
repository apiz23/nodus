import { describe, expect, it } from 'vitest';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { EditorView, type DecorationSet } from '@codemirror/view';
import { createEditorState } from '../ui/src/editor/createEditorState.js';
import { liveBlocks } from '../ui/src/editor/liveBlocks.js';
import { toggleChecklist } from '../ui/src/editor/markdownCommands.js';
import { appendTaskLineToBody } from '../ui/src/TasksView.js';
import { DEFAULT_WORKSPACE_PREFERENCES, nextEditorLayoutPreferences } from '../ui/src/workspacePreferences.js';

const NODUS_VIEW_DOC = [
  '# Project Portal',
  '',
  '```nodus-view',
  'database: 22222222-2222-4222-8222-222222222222',
  'view: bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  '```',
  '',
  'Notes below.',
].join('\n');

function applyCommand(doc: string, anchor: number, command: typeof toggleChecklist): string {
  let state = createEditorState({ doc }).update({
    selection: EditorSelection.cursor(anchor),
  }).state;
  const target = {
    get state() { return state; },
    dispatch(transaction: { state: EditorState }) { state = transaction.state; },
  };
  command(target as never);
  return state.doc.toString();
}

describe('live writing experience', () => {
  it('keeps nodus-view blocks rendered as live embeds even when the cursor touches the block', () => {
    const extension = liveBlocks();
    const state = createEditorState({
      doc: NODUS_VIEW_DOC,
      extensions: [extension],
    });
    const fenceStart = NODUS_VIEW_DOC.indexOf('```nodus-view');
    const fenceEnd = NODUS_VIEW_DOC.indexOf('```', fenceStart + 3) + 3;
    const touched = state.update({
      selection: EditorSelection.cursor(fenceStart),
    }).state;
    const sets = touched
      .facet(EditorView.decorations)
      .filter((entry): entry is DecorationSet => typeof entry !== 'function');
    let replacedFrom = -1;
    let replacedTo = -1;
    for (const set of sets) {
      set.between(0, touched.doc.length, (from, to) => {
        replacedFrom = from;
        replacedTo = to;
      });
    }
    expect(replacedFrom).toBe(fenceStart);
    expect(replacedTo).toBe(fenceEnd);
  });

  it('toggles checklist markers cleanly on plain text and existing lists', () => {
    expect(applyCommand('Write release notes', 5, toggleChecklist)).toBe('- [ ] Write release notes');
    expect(applyCommand('- [ ] Write release notes', 8, toggleChecklist)).toBe('Write release notes');
    expect(applyCommand('- Write release notes', 5, toggleChecklist)).toBe('- [ ] Write release notes');
  });

  it('keeps editor.mode synchronized when switching between live and source layouts', () => {
    const source = nextEditorLayoutPreferences(DEFAULT_WORKSPACE_PREFERENCES, 'source');
    expect(source.editor.layout).toBe('source');
    expect(source.editor.mode).toBe('source');

    const backToLive = nextEditorLayoutPreferences(source, 'live');
    expect(backToLive.editor.layout).toBe('live');
    expect(backToLive.editor.mode).toBe('live');
  });

  it('decorates <details> toggle blocks in Live mode when cursor is outside and reveals when inside', () => {
    const doc = [
      'Intro line',
      '',
      '<details>',
      '<summary>Release checklist</summary>',
      '',
      'Verify installers',
      '</details>',
    ].join('\n');
    const state = createEditorState({ doc, extensions: [liveBlocks()] });
    const detailsStart = doc.indexOf('<details>');
    const detailsEnd = doc.indexOf('</details>') + '</details>'.length;

    const readSpans = (target: EditorState) => {
      const spans: Array<[number, number]> = [];
      for (const entry of target.facet(EditorView.decorations)) {
        if (typeof entry === 'function') continue;
        entry.between(0, target.doc.length, (from, to) => {
          spans.push([from, to]);
        });
      }
      return spans;
    };

    expect(readSpans(state)).toEqual([[detailsStart, detailsEnd]]);

    const inside = state.update({ selection: EditorSelection.cursor(detailsStart + 5) }).state;
    expect(readSpans(inside)).toEqual([]);
  });

  it('appends quick tasks cleanly to empty or existing note bodies with optional due dates', () => {
    expect(appendTaskLineToBody('', 'Ship beta')).toBe('- [ ] Ship beta\n');
    expect(appendTaskLineToBody('# Daily', 'Ship beta', '2026-12-10')).toBe('# Daily\n- [ ] Ship beta due:2026-12-10\n');
    expect(appendTaskLineToBody('# Daily\n', 'Ship beta')).toBe('# Daily\n- [ ] Ship beta\n');
  });
});
