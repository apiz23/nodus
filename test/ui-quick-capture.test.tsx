import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QUICK_CAPTURE_MODES, QuickCapture, buildCapturePayload } from '../ui/src/QuickCaptureWindow.js';

describe('quick capture surface', () => {
  it('builds the right payload for every mode', () => {
    expect(buildCapturePayload('log', '  tried the new flow  ')).toEqual({ kind: 'daily', text: 'tried the new flow' });
    expect(buildCapturePayload('task', 'ship phase 1')).toEqual({ kind: 'daily', text: '[ ] ship phase 1' });
    expect(buildCapturePayload('note', 'Bug triage rules')).toEqual({ kind: 'note', title: 'Bug triage rules' });
    expect(buildCapturePayload('log', '   ')).toBeNull();
  });

  it('renders a minimal always-focused capture box with three modes', () => {
    const markup = renderToStaticMarkup(createElement(QuickCapture));
    expect(markup).toContain('aria-label="Quick capture"');
    for (const mode of QUICK_CAPTURE_MODES) {
      expect(markup).toContain(`>${mode.label}</button>`);
    }
    expect(markup).toContain('Enter capture · Shift+Enter newline · Esc hide');
    // The global-shortcut hint must mention the actual chord.
    expect(markup).toMatch(/⌘|Ctrl/);
    expect(markup).toContain('K');
  });
});
