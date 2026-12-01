/**
 * Minimal, dependency-free Mermaid flowchart support.
 *
 * Nodus only needs the `flowchart TD|LR` subset used by project diagrams. The
 * parser/layout stays pure so it can be unit tested without a DOM; the React
 * component turns the layout into accessible SVG.
 */

export type MermaidDirection = 'TD' | 'LR';
export type MermaidNodeShape = 'rect' | 'round' | 'stadium' | 'diamond' | 'circle';

export interface MermaidNode {
  id: string;
  label: string;
  shape: MermaidNodeShape;
}

export interface MermaidEdge {
  from: string;
  to: string;
  label: string;
}

export interface MermaidFlowchart {
  direction: MermaidDirection;
  nodes: MermaidNode[];
  edges: MermaidEdge[];
}

const DIRECTIVES = /^(?:classDef|class|style|linkStyle|click|subgraph|end|direction|accTitle|accDescr)\b/;

function parseNodeToken(rawToken: string): { node: MermaidNode; rest: string } | null {
  const token = rawToken.trim().replace(/;$/, '').trim();
  const patterns: Array<{ regex: RegExp; shape: MermaidNodeShape }> = [
    { regex: /^([A-Za-z0-9_]+)\(\((.*)\)\)$/, shape: 'circle' },
    { regex: /^([A-Za-z0-9_]+)\(\[(.*)\]\)$/, shape: 'stadium' },
    { regex: /^([A-Za-z0-9_]+)\[\[(.*)\]\]$/, shape: 'rect' },
    { regex: /^([A-Za-z0-9_]+)\[(.*)\]$/, shape: 'rect' },
    { regex: /^([A-Za-z0-9_]+)\{(.*)\}$/, shape: 'diamond' },
    { regex: /^([A-Za-z0-9_]+)\((.*)\)$/, shape: 'round' },
    { regex: /^([A-Za-z0-9_]+)$/, shape: 'rect' },
  ];
  for (const { regex, shape } of patterns) {
    const match = regex.exec(token);
    if (!match) continue;
    const id = match[1];
    if (id === undefined) continue;
    const label = (match[2] ?? id).trim();
    return { node: { id, label: label === '' ? id : label, shape }, rest: '' };
  }
  return null;
}

/** Parses the supported flowchart subset; returns null for unsupported diagrams. */
export function parseMermaidFlowchart(code: string): MermaidFlowchart | null {
  const lines = code.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
  if (lines.length === 0) return null;
  const header = /^(?:flowchart|graph)\s+(TD|TB|LR)\s*;?$/i.exec(lines[0] ?? '');
  if (header === null) return null;
  const direction: MermaidDirection = header[1]?.toUpperCase() === 'LR' ? 'LR' : 'TD';
  const nodes = new Map<string, MermaidNode>();
  const edges: MermaidEdge[] = [];

  const remember = (node: MermaidNode): void => {
    const existing = nodes.get(node.id);
    if (existing === undefined || (existing.label === existing.id && node.label !== node.id)) {
      nodes.set(node.id, node);
    }
  };

  for (const line of lines.slice(1)) {
    if (DIRECTIVES.test(line)) continue;
    const edge = /^(.+?)\s*(-->|---|-\.->|==>)\s*(?:\|([^|]*)\|\s*)?(.+)$/.exec(line);
    if (edge !== null) {
      const left = parseNodeToken(edge[1] ?? '');
      const right = parseNodeToken(edge[4] ?? '');
      if (left === null || right === null) return null;
      remember(left.node);
      remember(right.node);
      edges.push({ from: left.node.id, to: right.node.id, label: (edge[3] ?? '').trim() });
      continue;
    }
    const standalone = parseNodeToken(line);
    if (standalone === null) return null;
    remember(standalone.node);
  }

  if (nodes.size === 0) return null;
  return { direction, nodes: [...nodes.values()], edges };
}

export interface MermaidLayoutNode {
  id: string;
  label: string;
  shape: MermaidNodeShape;
  lines: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MermaidLayoutEdge {
  from: string;
  to: string;
  label: string;
  path: string;
  labelX: number;
  labelY: number;
}

export interface MermaidLayout {
  direction: MermaidDirection;
  width: number;
  height: number;
  nodes: MermaidLayoutNode[];
  edges: MermaidLayoutEdge[];
}

const NODE_HEIGHT = 44;
const DIAMOND_HEIGHT = 56;
const MIN_WIDTH = 96;
const MAX_WIDTH = 250;
const MARGIN = 24;

function wrapLabel(label: string, maxChars: number): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [label || ' '];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current === '' ? word : `${current} ${word}`;
    if (next.length > maxChars && current !== '') {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current !== '') lines.push(current);
  return lines.slice(0, 3);
}

function nodeWidth(lines: readonly string[]): number {
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(longest * 6.6 + 28)));
}

function assignLayers(flow: MermaidFlowchart): Map<string, number> {
  const outgoing = new Map<string, string[]>();
  for (const node of flow.nodes) outgoing.set(node.id, []);
  for (const edge of flow.edges) outgoing.get(edge.from)?.push(edge.to);

  const layers = new Map<string, number>();
  const visiting = new Set<string>();
  const settled = new Set<string>();

  const visit = (id: string, depth: number): void => {
    if (visiting.has(id) || settled.has(id)) return;
    if (depth > 60) return;
    const current = layers.get(id);
    if (current === undefined || depth > current) layers.set(id, depth);
    visiting.add(id);
    for (const next of outgoing.get(id) ?? []) visit(next, depth + 1);
    visiting.delete(id);
    settled.add(id);
  };

  for (const node of flow.nodes) {
    if (!layers.has(node.id)) visit(node.id, 0);
    else if (!settled.has(node.id)) visit(node.id, layers.get(node.id) ?? 0);
  }
  return layers;
}

export function layoutMermaidFlowchart(flow: MermaidFlowchart): MermaidLayout {
  const layers = assignLayers(flow);
  const grouped = new Map<number, MermaidNode[]>();
  for (const node of flow.nodes) {
    const layer = layers.get(node.id) ?? 0;
    const bucket = grouped.get(layer);
    if (bucket === undefined) grouped.set(layer, [node]);
    else bucket.push(node);
  }
  const maxLayer = Math.max(...[...grouped.keys()], 0);
  const ordered = [...grouped.entries()].sort(([a], [b]) => a - b);

  const placed = new Map<string, MermaidLayoutNode>();
  let width = 0;
  let height = 0;

  if (flow.direction === 'LR') {
    let y = MARGIN;
    for (const [layer, bucket] of ordered) {
      let x = MARGIN + layer * 300;
      for (const node of bucket) {
        const lines = wrapLabel(node.label, 24);
        const w = nodeWidth(lines);
        const h = node.shape === 'diamond' ? DIAMOND_HEIGHT : NODE_HEIGHT;
        placed.set(node.id, { ...node, lines, x, y, width: w, height: h });
        width = Math.max(width, x + w + MARGIN);
        y += h + 28;
        height = Math.max(height, y);
      }
      y = MARGIN;
    }
    height = Math.max(height, MARGIN * 2 + NODE_HEIGHT);
  } else {
    let y = MARGIN;
    for (const [, bucket] of ordered) {
      const rowNodes = bucket.map((node) => {
        const lines = wrapLabel(node.label, 24);
        const w = nodeWidth(lines);
        const h = node.shape === 'diamond' ? DIAMOND_HEIGHT : NODE_HEIGHT;
        return { node, lines, w, h };
      });
      const gap = 34;
      const rowWidth = rowNodes.reduce((sum, item) => sum + item.w, 0) + gap * Math.max(0, rowNodes.length - 1);
      width = Math.max(width, rowWidth + MARGIN * 2);
      let x = MARGIN;
      for (const item of rowNodes) {
        placed.set(item.node.id, { ...item.node, lines: item.lines, x, y, width: item.w, height: item.h });
        x += item.w + gap;
      }
      y += Math.max(...rowNodes.map((item) => item.h), NODE_HEIGHT) + 66;
    }
    height = Math.max(height, y + MARGIN - 66);
  }

  const nodes = flow.nodes.map((node) => placed.get(node.id)).filter((node): node is MermaidLayoutNode => node !== undefined);
  width = Math.max(width, MARGIN * 2);
  height = Math.max(height, MARGIN * 2 + NODE_HEIGHT);

  const edges: MermaidLayoutEdge[] = flow.edges.map((edge) => {
    const from = placed.get(edge.from);
    const to = placed.get(edge.to);
    if (from === undefined || to === undefined) {
      return { ...edge, path: '', labelX: 0, labelY: 0 };
    }
    if (flow.direction === 'LR') {
      const x1 = from.x + from.width;
      const y1 = from.y + from.height / 2;
      const x2 = to.x;
      const y2 = to.y + to.height / 2;
      const curve = Math.max(40, Math.abs(x2 - x1) / 2);
      return {
        ...edge,
        path: `M ${x1} ${y1} C ${x1 + curve} ${y1}, ${x2 - curve} ${y2}, ${x2} ${y2}`,
        labelX: (x1 + x2) / 2,
        labelY: (y1 + y2) / 2 - 8,
      };
    }
    const x1 = from.x + from.width / 2;
    const y1 = from.y + from.height;
    const x2 = to.x + to.width / 2;
    const y2 = to.y;
    const curve = Math.max(36, Math.abs(y2 - y1) / 2);
    return {
      ...edge,
      path: `M ${x1} ${y1} C ${x1} ${y1 + curve}, ${x2} ${y2 - curve}, ${x2} ${y2}`,
      labelX: (x1 + x2) / 2 + 6,
      labelY: (y1 + y2) / 2,
    };
  });

  return { direction: flow.direction, width: Math.ceil(width), height: Math.ceil(height), nodes, edges };
}
