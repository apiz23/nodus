import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GettingStartedGuide } from '../ui/src/GettingStartedGuide.js';

describe('getting-started guide', () => {
  it('is a compact, keyboard-operable set of actions for existing workspace routes', () => {
    const markup = renderToStaticMarkup(createElement(GettingStartedGuide, { onNavigate: () => {}, onDismiss: () => {} }));
    expect(markup).toContain('aria-labelledby="getting-started-title"');
    expect(markup).toContain('Write in Today');
    expect(markup).toContain('Browse your Journal');
    expect(markup).toContain('Find a note');
    expect(markup).toContain('Work with databases');
    expect(markup).toContain('Set up QA');
    expect(markup).toContain('Open Today');
    expect(markup).toContain('Open Journal');
    expect(markup).toContain('Go to search');
    expect(markup).toContain('Open databases');
    expect(markup).toContain('Open QA');
    expect(markup).not.toContain('knowledge graph');
    expect(markup).toContain('aria-label="Dismiss getting started guide"');
    expect(markup).toContain('>Got it</button>');
    expect(markup).not.toContain('role="dialog"');
  });
});
