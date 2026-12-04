import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import type { LinkableNote } from '../../../src/links/wikilink.js';
import { NODUS_VIEW_FENCE_LANGUAGE, parseNodusViewDirective, type NodusViewSpec } from '../embeds/nodusView';
import { NodusViewEmbed, NodusViewEmbedError } from '../embeds/EmbeddedDatabaseView';
import { MermaidDiagram } from '../mermaid/MermaidDiagram';

export interface LiveBlocksOptions {
  notes?: readonly LinkableNote[];
  onOpenNote?: (id: string) => void;
  vaultIdentity?: string;
}

const editSourceBlockEffect = StateEffect.define<number | null>();

const editingSourceBlockField = StateField.define<number | null>({
  create() {
    return null;
  },
  update(value, transaction) {
    let next = value;
    if (next !== null && transaction.docChanged) {
      next = transaction.changes.mapPos(next, 1);
    }
    for (const effect of transaction.effects) {
      if (effect.is(editSourceBlockEffect)) {
        next = effect.value;
      }
    }
    if (next !== null && transaction.selection) {
      const tree = ensureSyntaxTree(transaction.state, transaction.state.doc.length, 100) ?? syntaxTree(transaction.state);
      let stillInside = false;
      tree.iterate({
        enter(ref) {
          if (ref.name !== 'FencedCode') return;
          if (next !== null && next >= ref.from && next <= ref.to) {
            stillInside = hasSelectionInside(transaction.state, ref.from, ref.to);
            return false;
          }
          return false;
        },
      });
      if (!stillInside) next = null;
    }
    return next;
  },
});

/** Base widget that owns a React root inside CodeMirror's DOM. */
abstract class ReactBlockWidget extends WidgetType {
  protected root: Root | null = null;

  abstract renderBlock(view: EditorView): ReactNode;
  abstract eq(other: WidgetType): boolean;

  override toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = 'cm-live-block';
    this.root = createRoot(container);
    this.root.render(this.renderBlock(view));
    return container;
  }

  override destroy(): void {
    const root = this.root;
    this.root = null;
    // CodeMirror may destroy widgets during a React render; defer so React can
    // finish the current tree before unmounting this independent root.
    queueMicrotask(() => root?.unmount());
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class NodusViewBlockWidget extends ReactBlockWidget {
  readonly from: number;
  readonly to: number;
  readonly source: string;
  readonly spec: NodusViewSpec | null;
  readonly error: string | null;
  readonly notes: readonly LinkableNote[];
  readonly vaultIdentity: string;
  readonly onOpenNote: ((id: string) => void) | undefined;

  constructor(
    from: number,
    to: number,
    source: string,
    parsed: { ok: true; spec: NodusViewSpec } | { ok: false; message: string },
    options: LiveBlocksOptions,
  ) {
    super();
    this.from = from;
    this.to = to;
    this.source = source;
    this.spec = parsed.ok ? parsed.spec : null;
    this.error = parsed.ok ? null : parsed.message;
    this.notes = options.notes ?? [];
    this.vaultIdentity = options.vaultIdentity ?? '';
    this.onOpenNote = options.onOpenNote;
  }

  override renderBlock(view: EditorView): ReactNode {
    const editSource = () => {
      const anchor = Math.min(this.from + 1, view.state.doc.length);
      view.dispatch({
        selection: { anchor },
        effects: editSourceBlockEffect.of(this.from),
        scrollIntoView: true,
      });
      view.focus();
    };
    const removeBlock = () => {
      const doc = view.state.doc;
      let deleteFrom = this.from;
      let deleteTo = this.to;
      if (deleteTo < doc.length && doc.sliceString(deleteTo, deleteTo + 1) === '\n') {
        deleteTo += 1;
      } else if (deleteFrom > 0 && doc.sliceString(deleteFrom - 1, deleteFrom) === '\n') {
        deleteFrom -= 1;
      }
      view.dispatch({
        changes: { from: deleteFrom, to: deleteTo, insert: '' },
        selection: { anchor: Math.min(deleteFrom, doc.length - (deleteTo - deleteFrom)) },
        userEvent: 'delete',
        scrollIntoView: true,
      });
      view.focus();
    };
    const configureBlock = (nextDirective: string) => {
      const trimmed = nextDirective.trim();
      if (trimmed === '' || trimmed.includes('```')) return;
      const replacement = `\`\`\`${NODUS_VIEW_FENCE_LANGUAGE}\n${trimmed}\n\`\`\``;
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: replacement },
        userEvent: 'input',
      });
    };
    if (this.spec === null) {
      return (
        <NodusViewEmbedError
          message={this.error ?? 'Invalid nodus-view directive'}
          source={this.source}
          onEditSource={editSource}
          onRemove={removeBlock}
        />
      );
    }
    return (
      <NodusViewEmbed
        spec={this.spec}
        notes={this.notes}
        vaultIdentity={this.vaultIdentity}
        onOpenNote={this.onOpenNote ?? (() => undefined)}
        onConfigure={configureBlock}
        onEditSource={editSource}
        onRemove={removeBlock}
      />
    );
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof NodusViewBlockWidget &&
      other.from === this.from &&
      other.to === this.to &&
      other.source === this.source &&
      other.vaultIdentity === this.vaultIdentity &&
      other.notes === this.notes &&
      other.onOpenNote === this.onOpenNote
    );
  }
}

class MermaidBlockWidget extends ReactBlockWidget {
  readonly from: number;
  readonly to: number;
  readonly source: string;

  constructor(from: number, to: number, source: string) {
    super();
    this.from = from;
    this.to = to;
    this.source = source;
  }

  override renderBlock(_view: EditorView): ReactNode {
    return <MermaidDiagram code={this.source} />;
  }

  override eq(other: WidgetType): boolean {
    return other instanceof MermaidBlockWidget && other.from === this.from && other.to === this.to && other.source === this.source;
  }
}

class ToggleBlockWidget extends WidgetType {
  constructor(
    readonly from: number,
    readonly to: number,
    readonly summary: string,
    readonly body: string,
  ) {
    super();
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof ToggleBlockWidget &&
      other.from === this.from &&
      other.to === this.to &&
      other.summary === this.summary &&
      other.body === this.body
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-live-toggle-wrap';
    const details = document.createElement('details');
    details.className = 'cm-live-toggle';
    const summaryEl = document.createElement('summary');
    summaryEl.className = 'cm-live-toggle-summary';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'cm-live-toggle-title';
    titleSpan.textContent = this.summary || 'Toggle';
    summaryEl.appendChild(titleSpan);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-live-toggle-edit';
    editBtn.textContent = 'Edit';
    editBtn.title = 'Edit toggle content';
    editBtn.addEventListener('mousedown', (event) => event.preventDefault());
    editBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const anchor = Math.min(this.from + 1, view.state.doc.length);
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    });
    summaryEl.appendChild(editBtn);

    const content = document.createElement('div');
    content.className = 'cm-live-toggle-body';
    content.textContent = this.body.trim() || 'Empty toggle — click Edit to add content.';
    details.appendChild(summaryEl);
    details.appendChild(content);
    wrap.appendChild(details);
    return wrap;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

const DETAILS_BLOCK_RE = /<details(?:\s[^>]*)?>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi;

function hasSelectionInside(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

export type LiveBlockClassification =
  | { kind: 'nodus-view'; parsed: ReturnType<typeof parseNodusViewDirective> }
  | { kind: 'mermaid' };

/** Shared with tests: decides whether a fenced block renders live. */
export function classifyLiveBlock(language: string, source: string): LiveBlockClassification | null {
  if (language === NODUS_VIEW_FENCE_LANGUAGE) return { kind: 'nodus-view', parsed: parseNodusViewDirective(source) };
  if (language === 'mermaid') return { kind: 'mermaid' };
  return null;
}

function buildBlockDecorations(state: EditorState, options: LiveBlocksOptions): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const excludedSpans: Array<{ from: number; to: number }> = [];
  const editingFrom = state.field(editingSourceBlockField, false) ?? null;
  const tree = ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  tree.iterate({
    enter(ref) {
      if (ref.name === 'CodeBlock') {
        excludedSpans.push({ from: ref.from, to: ref.to });
        return false;
      }
      if (ref.name !== 'FencedCode') return;
      excludedSpans.push({ from: ref.from, to: ref.to });
      const info = ref.node.getChild('CodeInfo');
      const code = ref.node.getChild('CodeText');
      if (info === null || code === null) return false;
      const language = state.doc.sliceString(info.from, info.to).trim().split(/\s+/, 1)[0] ?? '';
      const source = state.doc.sliceString(code.from, code.to);
      const classification = classifyLiveBlock(language, source);
      if (classification === null) return false;
      if (classification.kind === 'mermaid') {
        if (hasSelectionInside(state, ref.from, ref.to)) return false;
      } else {
        const isEditingThisBlock =
          editingFrom !== null &&
          editingFrom >= ref.from &&
          editingFrom <= ref.to &&
          hasSelectionInside(state, ref.from, ref.to);
        if (isEditingThisBlock) return false;
      }
      const widget: WidgetType = classification.kind === 'mermaid'
        ? new MermaidBlockWidget(ref.from, ref.to, source)
        : new NodusViewBlockWidget(ref.from, ref.to, source, classification.parsed, options);
      ranges.push(Decoration.replace({ widget, block: true }).range(ref.from, ref.to));
      return false;
    },
  });

  const fullText = state.doc.toString();
  DETAILS_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DETAILS_BLOCK_RE.exec(fullText)) !== null) {
    const from = match.index;
    const to = from + match[0].length;
    if (excludedSpans.some((span) => from < span.to && to > span.from)) continue;
    if (hasSelectionInside(state, from, to)) continue;
    const summary = (match[1] ?? '').trim();
    const body = match[2] ?? '';
    ranges.push(
      Decoration.replace({
        widget: new ToggleBlockWidget(from, to, summary, body),
        block: true,
      }).range(from, to),
    );
  }

  return Decoration.set(ranges, true);
}

/**
 * Replaces `nodus-view` and supported `mermaid` fences with live, interactive
 * blocks in Live mode while leaving the Markdown source untouched. Embedded
 * `nodus-view` blocks stay rendered as rich database views unless the user
 * explicitly chooses "Edit source" or switches to Source mode.
 */
export function liveBlocks(options: LiveBlocksOptions = {}): Extension {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildBlockDecorations(state, options);
    },
    update(decorations, transaction) {
      if (
        transaction.docChanged ||
        transaction.selection ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ||
        transaction.effects.some((effect) => effect.is(editSourceBlockEffect))
      ) {
        return buildBlockDecorations(transaction.state, options);
      }
      return decorations;
    },
    provide: (value) => [
      EditorView.decorations.from(value),
      EditorView.atomicRanges.of((view) => view.state.field(value)),
    ],
  });
  return [
    editingSourceBlockField,
    field,
    EditorView.baseTheme({
      '.cm-live-block': {
        margin: '0.85rem 0',
        minWidth: 0,
        maxWidth: '100%',
        width: '100%',
      },
      '.cm-live-block > section': {
        marginTop: '0',
        marginBottom: '0',
      },
      '.cm-live-toggle-wrap': {
        margin: '0.65rem 0',
      },
      '.cm-live-toggle': {
        borderRadius: '0.5rem',
        border: '1px solid var(--border)',
        backgroundColor: 'color-mix(in oklab, var(--muted) 35%, transparent)',
        padding: '0.45rem 0.75rem',
      },
      '.cm-live-toggle-summary': {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.5rem',
        cursor: 'pointer',
        fontWeight: 500,
        listStyle: 'disclosure-closed',
      },
      '.cm-live-toggle[open] > .cm-live-toggle-summary': {
        listStyle: 'disclosure-open',
      },
      '.cm-live-toggle-title': {
        flex: '1 1 auto',
        minWidth: 0,
      },
      '.cm-live-toggle-edit': {
        border: '1px solid var(--border)',
        borderRadius: '0.25rem',
        background: 'var(--background)',
        color: 'var(--muted-foreground)',
        fontSize: '0.72rem',
        padding: '0.1rem 0.4rem',
        cursor: 'pointer',
      },
      '.cm-live-toggle-edit:hover': {
        color: 'var(--foreground)',
        background: 'var(--accent)',
      },
      '.cm-live-toggle-body': {
        marginTop: '0.5rem',
        paddingTop: '0.45rem',
        borderTop: '1px solid var(--border)',
        whiteSpace: 'pre-wrap',
        fontSize: '0.94em',
        color: 'var(--foreground)',
      },
    }),
  ];
}
