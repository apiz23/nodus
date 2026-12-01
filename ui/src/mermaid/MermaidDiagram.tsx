import { useId, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { layoutMermaidFlowchart, parseMermaidFlowchart, type MermaidLayoutNode } from './flowchart';

function shapeElement(node: MermaidLayoutNode) {
  const { x, y, width, height, shape } = node;
  if (shape === 'diamond') {
    const cx = x + width / 2;
    const cy = y + height / 2;
    return <polygon points={`${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`} />;
  }
  if (shape === 'circle') {
    return <ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} />;
  }
  const radius = shape === 'round' || shape === 'stadium' ? height / 2 : 7;
  return <rect x={x} y={y} width={width} height={height} rx={radius} ry={radius} />;
}

const FONT_SIZE = 12;
const LINE_HEIGHT = 14;
const NODE_STROKE = 'var(--border)';
const NODE_FILL = 'var(--card)';
const TEXT_FILL = 'var(--foreground)';
const MUTED_TEXT = 'var(--muted-foreground)';

/**
 * Renders the supported Mermaid flowchart subset as inline SVG. Unsupported
 * diagrams fall back to the original fenced code so nothing is lost.
 */
export function MermaidDiagram({ code, className }: { code: string; className?: string }) {
  const rawId = useId();
  const markerId = `mermaid-arrow-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const layout = useMemo(() => {
    const parsed = parseMermaidFlowchart(code);
    return parsed === null ? null : layoutMermaidFlowchart(parsed);
  }, [code]);

  if (layout === null) {
    return (
      <figure className={cn('my-4 overflow-hidden rounded-lg border bg-muted/30', className)} data-testid="mermaid-fallback">
        <figcaption className="border-b px-3 py-1.5 text-[11px] text-muted-foreground">
          Mermaid diagram (unsupported subset) — showing source
        </figcaption>
        <pre className="overflow-x-auto p-3 font-mono text-[0.85em] leading-relaxed">{code}</pre>
      </figure>
    );
  }

  return (
    <figure
      className={cn('my-4 overflow-hidden rounded-lg border bg-card', className)}
      data-testid="mermaid-diagram"
      aria-label={`Mermaid ${layout.direction === 'LR' ? 'left-to-right' : 'top-down'} flowchart`}
    >
      <div className="overflow-x-auto p-3">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width={layout.width}
          height={layout.height}
          role="img"
          aria-label={`Flowchart with ${layout.nodes.length} steps and ${layout.edges.length} connections`}
          className="mx-auto block h-auto max-w-full"
        >
          <defs>
            <marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={MUTED_TEXT} />
            </marker>
          </defs>
          {layout.edges.map((edge, index) => (
            <g key={`edge-${index}`}>
              <path d={edge.path} fill="none" stroke={MUTED_TEXT} strokeWidth={1.4} markerEnd={`url(#${markerId})`} />
              {edge.label === '' ? null : (
                <g>
                  <rect
                    x={edge.labelX - Math.max(24, edge.label.length * 3.4)}
                    y={edge.labelY - 10}
                    width={Math.max(48, edge.label.length * 6.8)}
                    height={16}
                    rx={4}
                    fill="var(--background)"
                    stroke={NODE_STROKE}
                  />
                  <text x={edge.labelX} y={edge.labelY + 1} textAnchor="middle" fontSize={10} fill={MUTED_TEXT}>
                    {edge.label}
                  </text>
                </g>
              )}
            </g>
          ))}
          {layout.nodes.map((node) => {
            const startY = node.y + node.height / 2 - ((node.lines.length - 1) * LINE_HEIGHT) / 2 + 4;
            return (
              <g key={node.id} data-mermaid-node={node.id}>
                <g fill={NODE_FILL} stroke={NODE_STROKE} strokeWidth={1.4}>
                  {shapeElement(node)}
                </g>
                <text x={node.x + node.width / 2} y={startY} textAnchor="middle" fontSize={FONT_SIZE} fill={TEXT_FILL}>
                  {node.lines.map((line, index) => (
                    <tspan key={index} x={node.x + node.width / 2} dy={index === 0 ? 0 : LINE_HEIGHT}>
                      {line}
                    </tspan>
                  ))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
        Mermaid · {layout.direction === 'LR' ? 'left to right' : 'top down'} · {layout.nodes.length} steps · {layout.edges.length} connections
      </figcaption>
    </figure>
  );
}
