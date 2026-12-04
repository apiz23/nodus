import { syntaxTree } from '@codemirror/language';
import type { Extension, Range } from '@codemirror/state';
import type { LinkableNote } from '../../../src/links/wikilink.js';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { liveTable } from './liveTable.js';
import { liveBlocks } from './liveBlocks.js';
import { taskList } from './taskList.js';
import { wikiLinks } from './wikiLinks.js';
import { localImagePath } from './MarkdownPreview.js';

const headingClass = new Map<string, string>([
  ['ATXHeading1', 'cm-heading cm-h1'],
  ['ATXHeading2', 'cm-heading cm-h2'],
  ['ATXHeading3', 'cm-heading cm-h3'],
  ['ATXHeading4', 'cm-heading cm-h4'],
  ['ATXHeading5', 'cm-heading cm-h5'],
  ['ATXHeading6', 'cm-heading cm-h6'],
]);

const hiddenMark = Decoration.mark({ class: 'cm-hidden' });
const strongMark = Decoration.mark({ class: 'cm-strong' });
const emphasisMark = Decoration.mark({ class: 'cm-emphasis' });
const strikethroughMark = Decoration.mark({ class: 'cm-strikethrough' });
const inlineCodeMark = Decoration.mark({ class: 'cm-inline-code' });
const linkLabelMark = Decoration.mark({ class: 'cm-md-link' });

class BulletWidget extends WidgetType {
  eq(other: BulletWidget): boolean {
    return other instanceof BulletWidget;
  }

  toDOM(): HTMLElement {
    const bullet = document.createElement('span');
    bullet.className = 'cm-list-bullet';
    bullet.textContent = '•';
    return bullet;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HorizontalRuleWidget extends WidgetType {
  eq(other: HorizontalRuleWidget): boolean {
    return other instanceof HorizontalRuleWidget;
  }

  toDOM(): HTMLElement {
    const hr = document.createElement('hr');
    hr.className = 'cm-live-hr';
    return hr;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class LiveImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }

  eq(other: LiveImageWidget): boolean {
    return other instanceof LiveImageWidget && other.src === this.src && other.alt === this.alt;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-live-image';
    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    img.loading = 'lazy';
    wrap.appendChild(img);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class CalloutBadgeWidget extends WidgetType {
  constructor(readonly kind: string) {
    super();
  }

  eq(other: CalloutBadgeWidget): boolean {
    return other instanceof CalloutBadgeWidget && other.kind === this.kind;
  }

  toDOM(): HTMLElement {
    const badge = document.createElement('span');
    badge.className = `cm-callout-badge cm-callout-badge-${this.kind}`;
    badge.textContent = this.kind.charAt(0).toUpperCase() + this.kind.slice(1);
    return badge;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

const CALLOUT_HEADER_RE = /^(\s*>\s*)(\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])/i;

function resolveLiveImageSource(notePath: string | undefined, rawSource: string): string | null {
  const trimmed = rawSource.trim();
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (!notePath) return null;
  const path = localImagePath(notePath, trimmed);
  return path === null ? null : `/api/assets/image?path=${encodeURIComponent(path)}`;
}

function isSelected(view: EditorView, from: number, to: number): boolean {
  return view.state.selection.ranges.some((range) => range.to > from && range.from < to);
}

function addLineClass(
  ranges: Range<Decoration>[],
  seen: Map<number, string>,
  lineFrom: number,
  className: string,
): void {
  const previous = seen.get(lineFrom);
  if (previous === className || previous?.includes(className) === true) return;
  seen.set(lineFrom, previous === undefined ? className : `${previous} ${className}`);
  ranges.push(Decoration.line({ class: className }).range(lineFrom));
}

function addBlockLines(
  view: EditorView,
  ranges: Range<Decoration>[],
  seen: Map<number, string>,
  from: number,
  to: number,
  className: string,
): void {
  const first = view.state.doc.lineAt(from).number;
  const last = view.state.doc.lineAt(to).number;
  for (let number = first; number <= last; number += 1) {
    addLineClass(ranges, seen, view.state.doc.line(number).from, className);
  }
}

function buildDecorations(view: EditorView, notePath?: string): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const lineClasses = new Map<number, string>();

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;

        if (name === 'HorizontalRule') {
          if (!isSelected(view, node.from, node.to)) {
            ranges.push(Decoration.replace({ widget: new HorizontalRuleWidget() }).range(node.from, node.to));
          }
          return false;
        }

        if (name === 'Image') {
          if (isSelected(view, node.from, node.to)) return;
          const urlNode = node.node.getChild('URL');
          if (urlNode !== null) {
            const rawUrl = view.state.doc.sliceString(urlNode.from, urlNode.to);
            const resolved = resolveLiveImageSource(notePath, rawUrl);
            if (resolved !== null) {
              const rawText = view.state.doc.sliceString(node.from, node.to);
              const altMatch = /^!\[([^\]]*)\]/.exec(rawText);
              const alt = altMatch?.[1] ?? '';
              ranges.push(
                Decoration.replace({ widget: new LiveImageWidget(resolved, alt) }).range(node.from, node.to),
              );
              return false;
            }
          }
        }

        if (name === 'StrongEmphasis') {
          ranges.push(strongMark.range(node.from, node.to));
          return;
        }
        if (name === 'Emphasis') {
          ranges.push(emphasisMark.range(node.from, node.to));
          return;
        }
        if (name === 'Strikethrough') {
          ranges.push(strikethroughMark.range(node.from, node.to));
          return;
        }
        if (name === 'InlineCode') {
          ranges.push(inlineCodeMark.range(node.from, node.to));
          return;
        }

        if (name === 'Link') {
          // Inline links parse as Link > LinkMark("[") text LinkMark("]") …;
          // style the visible label span between the brackets.
          const doc = view.state.doc;
          if (doc.sliceString(node.from, node.from + 1) === '[') {
            let labelEnd = -1;
            for (let pos = node.from + 1; pos < node.to; pos += 1) {
              if (doc.sliceString(pos, pos + 1) === ']') {
                labelEnd = pos;
                break;
              }
            }
            if (labelEnd > node.from + 1) {
              ranges.push(linkLabelMark.range(node.from + 1, labelEnd));
            }
          }
        }

        if (name === 'LinkLabel') {
          ranges.push(linkLabelMark.range(node.from, node.to));
        }

        if (name === 'LinkMark') {
          if (!isSelected(view, node.from, node.to)) {
            ranges.push(hiddenMark.range(node.from, node.to));
          }
          return;
        }

        if (name === 'URL') {
          const before =
            node.from > 0 ? view.state.doc.sliceString(node.from - 1, node.from) : '';
          if (before === '(' && !isSelected(view, node.from, node.to)) {
            ranges.push(hiddenMark.range(node.from, node.to));
          }
          return;
        }

        const headingClassName = headingClass.get(name);
        if (headingClassName !== undefined) {
          addLineClass(
            ranges,
            lineClasses,
            view.state.doc.lineAt(node.from).from,
            headingClassName,
          );
          return;
        }

        if (name === 'BulletList' || name === 'OrderedList') {
          addBlockLines(view, ranges, lineClasses, node.from, node.to, 'cm-list-item');
          return;
        }

        if (name === 'Blockquote') {
          const firstLine = view.state.doc.lineAt(node.from);
          const calloutMatch = CALLOUT_HEADER_RE.exec(firstLine.text);
          if (calloutMatch !== null) {
            const kind = calloutMatch[3]!.toLowerCase();
            const firstLineNum = firstLine.number;
            const lastLineNum = view.state.doc.lineAt(node.to).number;
            for (let num = firstLineNum; num <= lastLineNum; num += 1) {
              const line = view.state.doc.line(num);
              const classes = [`cm-callout`, `cm-callout-${kind}`];
              if (num === firstLineNum) classes.push('cm-callout-first');
              if (num === lastLineNum) classes.push('cm-callout-last');
              addLineClass(ranges, lineClasses, line.from, classes.join(' '));
            }
            const markerFrom = firstLine.from + calloutMatch[1]!.length;
            const markerTo = markerFrom + calloutMatch[2]!.length;
            if (!isSelected(view, markerFrom, markerTo)) {
              ranges.push(
                Decoration.replace({ widget: new CalloutBadgeWidget(kind) }).range(markerFrom, markerTo),
              );
            }
          } else {
            addBlockLines(view, ranges, lineClasses, node.from, node.to, 'cm-blockquote');
          }
          return;
        }

        if (name === 'FencedCode') {
          addBlockLines(view, ranges, lineClasses, node.from, node.to, 'cm-fenced-code');
          return;
        }

        if (name === 'Table' || name === 'TableHeader' || name === 'TableRow') {
          addBlockLines(view, ranges, lineClasses, node.from, node.to, 'cm-table-line');
          return;
        }

        if (name === 'ListMark') {
          if (isSelected(view, node.from, node.to)) return;
          const text = view.state.doc.sliceString(node.from, node.to);
          if (/^[-*+]$/.test(text)) {
            ranges.push(
              Decoration.replace({ widget: new BulletWidget() }).range(node.from, node.to),
            );
          }
          return;
        }

        if (name === 'HeaderMark') {
          const line = view.state.doc.lineAt(node.from);
          const trailingSpace =
            node.to < line.to && view.state.doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0;
          if (!isSelected(view, node.from, node.to + trailingSpace)) {
            ranges.push(hiddenMark.range(node.from, node.to + trailingSpace));
          }
          return;
        }

        if (
          name === 'EmphasisMark' ||
          name === 'StrikethroughMark' ||
          name === 'QuoteMark' ||
          name === 'CodeMark'
        ) {
          if (!isSelected(view, node.from, node.to)) {
            ranges.push(hiddenMark.range(node.from, node.to));
          }
        }
      },
    });
  }

  return Decoration.set(ranges, true);
}

class LiveMarkdownPlugin {
  decorations: DecorationSet = Decoration.none;

  constructor(
    view: EditorView,
    private readonly notePath?: string,
  ) {
    this.decorations = buildDecorations(view, this.notePath);
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged || update.selectionSet) {
      this.decorations = buildDecorations(update.view, this.notePath);
    }
  }
}

export interface LiveMarkdownOptions {
  notes?: readonly LinkableNote[];
  onOpenNote?: (id: string) => void;
  vaultIdentity?: string;
  notePath?: string;
}

export function liveMarkdown(options: LiveMarkdownOptions = {}): Extension {
  const extensions: Extension[] = [
    ViewPlugin.define(
      (view) => new LiveMarkdownPlugin(view, options.notePath),
      { decorations: (value) => value.decorations },
    ),
    taskList(),
    liveTable(),
    liveBlocks(options),
    EditorView.baseTheme({
      '.cm-hidden': { display: 'none' },
      '.cm-heading': { fontWeight: 600, lineHeight: 1.3, letterSpacing: '-0.015em' },
      '.cm-h1': { fontSize: '1.7em', paddingTop: '0.55em' },
      '.cm-h2': { fontSize: '1.4em', paddingTop: '0.5em' },
      '.cm-h3': { fontSize: '1.2em', paddingTop: '0.45em' },
      '.cm-h4': { fontSize: '1.1em', paddingTop: '0.4em' },
      '.cm-h5': { fontSize: '1em', paddingTop: '0.35em' },
      '.cm-h6': {
        fontSize: '0.9em',
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        paddingTop: '0.3em',
      },
      '.cm-strong': { fontWeight: 650 },
      '.cm-emphasis': { fontStyle: 'italic' },
      '.cm-strikethrough': { textDecoration: 'line-through' },
      '.cm-md-link': {
        color: 'var(--success)',
        textDecoration: 'underline',
        textDecorationThickness: '1px',
        textUnderlineOffset: '0.18em',
        textDecorationColor: 'color-mix(in oklab, var(--success) 45%, transparent)',
      },
      '.cm-inline-code': {
        fontFamily: 'var(--font-mono)',
        backgroundColor: 'var(--muted)',
        padding: '0.1em 0.3em',
        borderRadius: '0.3rem',
        fontSize: '0.9em',
      },
      '.cm-list-bullet': {
        display: 'inline-block',
        width: '1.05em',
        textAlign: 'center',
        color: 'var(--success)',
        fontSize: '0.95em',
      },
      '.cm-list-item': { paddingLeft: '0.15rem' },
      '.cm-blockquote': {
        borderLeft: '2px solid var(--border)',
        paddingLeft: '0.9rem',
        color: 'var(--muted-foreground)',
        fontStyle: 'italic',
      },
      '.cm-callout': {
        borderLeft: '3px solid var(--primary)',
        backgroundColor: 'color-mix(in oklab, var(--muted) 55%, transparent)',
        paddingLeft: '0.95rem',
        paddingRight: '0.75rem',
      },
      '.cm-callout-first': {
        borderTopLeftRadius: '0.35rem',
        borderTopRightRadius: '0.35rem',
        paddingTop: '0.45rem',
      },
      '.cm-callout-last': {
        borderBottomLeftRadius: '0.35rem',
        borderBottomRightRadius: '0.35rem',
        paddingBottom: '0.45rem',
      },
      '.cm-callout-tip': { borderLeftColor: 'var(--success)' },
      '.cm-callout-warning': { borderLeftColor: '#d97706' },
      '.cm-callout-caution': { borderLeftColor: 'var(--destructive)' },
      '.cm-callout-important': { borderLeftColor: '#7c3aed' },
      '.cm-callout-badge': {
        display: 'inline-block',
        fontSize: '0.75em',
        fontWeight: 650,
        letterSpacing: '0.03em',
        textTransform: 'uppercase',
        color: 'var(--primary)',
        marginRight: '0.35rem',
      },
      '.cm-callout-badge-tip': { color: 'var(--success)' },
      '.cm-callout-badge-warning': { color: '#d97706' },
      '.cm-callout-badge-caution': { color: 'var(--destructive)' },
      '.cm-callout-badge-important': { color: '#7c3aed' },
      '.cm-fenced-code': {
        fontFamily: 'var(--font-mono)',
        backgroundColor: 'var(--muted)',
        fontSize: '0.88em',
        lineHeight: '1.6',
      },
      '.cm-table-line': {
        fontFamily: 'var(--font-mono)',
        fontSize: '0.9em',
        backgroundColor: 'color-mix(in oklab, var(--muted) 55%, transparent)',
      },
      '.cm-live-hr': {
        display: 'block',
        border: 'none',
        borderTop: '1px solid var(--border)',
        margin: '0.9rem 0',
      },
      '.cm-live-image': {
        display: 'inline-block',
        margin: '0.5rem 0',
        maxWidth: '100%',
      },
      '.cm-live-image img': {
        display: 'block',
        maxWidth: '100%',
        maxHeight: '28rem',
        borderRadius: '0.5rem',
        border: '1px solid var(--border)',
      },
    }),
  ];

  if (options.notes !== undefined) {
    extensions.push(wikiLinks(options.notes, options.onOpenNote ?? (() => {})));
  }

  return extensions;
}
