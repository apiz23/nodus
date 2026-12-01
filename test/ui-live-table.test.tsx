import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { liveMarkdown } from '../ui/src/editor/liveMarkdown.js';

describe('liveTable StateField integration', () => {
  it('mounts liveMarkdown with liveTable StateField cleanly across selection inside and outside the table', () => {
    const doc = 'Intro\n\n| Name | Status |\n| --- | --- |\n| Demo | Ready |\n\nOutro\n';
    const outsideState = EditorState.create({
      doc,
      selection: EditorSelection.cursor(0),
      extensions: [markdown({ base: markdownLanguage }), liveMarkdown()],
    });
    expect(outsideState.doc.toString()).toBe(doc);

    const insidePos = doc.indexOf('Demo');
    const insideState = outsideState.update({
      selection: EditorSelection.cursor(insidePos),
    }).state;
    expect(insideState.selection.main.from).toBe(insidePos);
  });
});
