import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownPreview } from '@/editor/MarkdownPreview';
import { classifyLiveBlock } from '@/editor/liveBlocks';
import { layoutMermaidFlowchart, parseMermaidFlowchart } from '@/mermaid/flowchart';

const DIAGRAM = [
  'flowchart TD',
  '    A[Client submits ticket] --> B[Staff reviews submission]',
  '    B --> C{Review outcome}',
  '    C -->|Verify| D[Create internal issue]',
  '    C -->|Reject| E[Notify client]',
  '    style A fill:#fff',
].join('\n');

describe('mermaid flowchart parsing', () => {
  it('parses nodes, shapes, edges, and edge labels', () => {
    const parsed = parseMermaidFlowchart(DIAGRAM);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.direction).toBe('TD');
    expect(parsed.nodes.map((node) => node.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(parsed.nodes.find((node) => node.id === 'C')?.shape).toBe('diamond');
    expect(parsed.edges).toEqual([
      { from: 'A', to: 'B', label: '' },
      { from: 'B', to: 'C', label: '' },
      { from: 'C', to: 'D', label: 'Verify' },
      { from: 'C', to: 'E', label: 'Reject' },
    ]);
  });

  it('accepts graph aliases and left-to-right direction', () => {
    const parsed = parseMermaidFlowchart('graph LR\n A([Start]) --> B(End)');
    expect(parsed?.direction).toBe('LR');
    expect(parsed?.nodes.map((node) => [node.id, node.shape])).toEqual([['A', 'stadium'], ['B', 'round']]);
  });

  it('deduplicates nodes and ignores styling directives', () => {
    const parsed = parseMermaidFlowchart('flowchart TD\n A[One] --> B[Two]\n B --> A\n classDef hot fill:#f00\n click A callback');
    expect(parsed?.nodes).toHaveLength(2);
    expect(parsed?.edges).toHaveLength(2);
  });

  it('rejects unsupported diagram families instead of rendering something wrong', () => {
    expect(parseMermaidFlowchart('mindmap\n  root\n    child')).toBeNull();
    expect(parseMermaidFlowchart('sequenceDiagram\n A->>B: Hi')).toBeNull();
    expect(parseMermaidFlowchart('')).toBeNull();
    expect(parseMermaidFlowchart('flowchart TD\n A[One] -->')).toBeNull();
  });
});

describe('mermaid flowchart layout', () => {
  it('assigns top-down layers and grows the canvas', () => {
    const parsed = parseMermaidFlowchart(DIAGRAM);
    if (parsed === null) throw new Error('fixture failed to parse');
    const layout = layoutMermaidFlowchart(parsed);
    const byId = new Map(layout.nodes.map((node) => [node.id, node]));
    expect(byId.get('A')!.y).toBeLessThan(byId.get('B')!.y);
    expect(byId.get('B')!.y).toBeLessThan(byId.get('C')!.y);
    expect(byId.get('C')!.y).toBeLessThan(byId.get('D')!.y);
    expect(layout.width).toBeGreaterThan(100);
    expect(layout.height).toBeGreaterThan(100);
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
    for (const edge of layout.edges) {
      expect(edge.path).toMatch(/^M /);
    }
    expect(layout.edges.find((edge) => edge.label === 'Verify')?.labelX).toBeGreaterThan(0);
  });

  it('places left-to-right layers along the x axis', () => {
    const parsed = parseMermaidFlowchart('flowchart LR\n A[One] --> B[Two]');
    if (parsed === null) throw new Error('fixture failed to parse');
    const layout = layoutMermaidFlowchart(parsed);
    const byId = new Map(layout.nodes.map((node) => [node.id, node]));
    expect(byId.get('A')!.x).toBeLessThan(byId.get('B')!.x);
  });

  it('survives cycles without recursing forever', () => {
    const parsed = parseMermaidFlowchart('flowchart TD\n A[One] --> B[Two]\n B --> C[Three]\n C --> A');
    if (parsed === null) throw new Error('fixture failed to parse');
    const layout = layoutMermaidFlowchart(parsed);
    expect(layout.nodes).toHaveLength(3);
    expect(Number.isFinite(layout.width)).toBe(true);
    expect(Number.isFinite(layout.height)).toBe(true);
  });

  it('wraps very long labels into bounded node widths', () => {
    const parsed = parseMermaidFlowchart(`flowchart TD\n A[${'Long label '.repeat(12)}] --> B[Short]`);
    if (parsed === null) throw new Error('fixture failed to parse');
    const layout = layoutMermaidFlowchart(parsed);
    expect(layout.nodes[0]?.lines.length).toBeLessThanOrEqual(3);
    expect(layout.nodes[0]?.width).toBeLessThanOrEqual(250);
  });
});

describe('live block classification', () => {
  it('recognizes nodus-view and mermaid fences only', () => {
    expect(classifyLiveBlock('mermaid', 'flowchart TD\n A --> B')?.kind).toBe('mermaid');
    const nodus = classifyLiveBlock('nodus-view', 'database: 11111111-1111-4111-8111-111111111111\nview: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
    expect(nodus?.kind).toBe('nodus-view');
    expect(nodus?.kind === 'nodus-view' && nodus.parsed.ok).toBe(true);
    expect(classifyLiveBlock('javascript', 'const a = 1;')).toBeNull();
    expect(classifyLiveBlock('mermaid', 'mindmap\n root')?.kind).toBe('mermaid');
  });
});

describe('preview rendering', () => {
  const render = (value: string) => renderToStaticMarkup(createElement(MarkdownPreview, {
    value,
    notePath: 'notes/diagram.md',
    notes: [],
    onOpenNote: () => {},
  }));

  it('renders supported mermaid fences as SVG diagrams', () => {
    const markup = render(`Before\n\n\`\`\`mermaid\n${DIAGRAM}\n\`\`\`\n\nAfter`);
    expect(markup).toContain('data-testid="mermaid-diagram"');
    expect(markup).toContain('Flowchart with 5 steps and 4 connections');
    expect(markup).toContain('Mermaid · top down · 5 steps · 4 connections');
    expect(markup).not.toContain('mermaid-fallback');
  });

  it('falls back to escaped source for unsupported mermaid diagrams', () => {
    const markup = render('```mermaid\nmindmap\n  root\n```');
    expect(markup).toContain('data-testid="mermaid-fallback"');
    expect(markup).toContain('unsupported subset');
    expect(markup).toContain('mindmap');
  });

  it('escapes diagram labels instead of injecting HTML', () => {
    const markup = render('```mermaid\nflowchart TD\n A[<img src=x onerror=alert(1)>] --> B[Safe]\n```');
    expect(markup).not.toContain('<img src=x');
    expect(markup).toContain('&lt;img src=x');
    expect(markup).toContain('onerror=alert(1)&gt;');
  });
});
