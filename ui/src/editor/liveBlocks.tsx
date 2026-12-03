import { syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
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

/** Base widget that owns a React root inside CodeMirror's DOM. */
abstract class ReactBlockWidget extends WidgetType {
  protected root: Root | null = null;

  abstract renderBlock(): ReactNode;
  abstract eq(other: WidgetType): boolean;

  override toDOM(): HTMLElement {
    const container = document.createElement('div');
    container.className = 'cm-live-block';
    this.root = createRoot(container);
    this.root.render(this.renderBlock());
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

  override renderBlock(): ReactNode {
    if (this.spec === null) {
      return <NodusViewEmbedError message={this.error ?? 'Invalid nodus-view directive'} source={this.source} />;
    }
    return (
      <NodusViewEmbed
        spec={this.spec}
        notes={this.notes}
        vaultIdentity={this.vaultIdentity}
        onOpenNote={this.onOpenNote ?? (() => undefined)}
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

  override renderBlock(): ReactNode {
    return <MermaidDiagram code={this.source} />;
  }

  override eq(other: WidgetType): boolean {
    return other instanceof MermaidBlockWidget && other.from === this.from && other.to === this.to && other.source === this.source;
  }
}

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
  syntaxTree(state).iterate({
    enter(ref) {
      if (ref.name !== 'FencedCode') return;
      if (hasSelectionInside(state, ref.from, ref.to)) return false;
      const info = ref.node.getChild('CodeInfo');
      const code = ref.node.getChild('CodeText');
      if (info === null || code === null) return false;
      const language = state.doc.sliceString(info.from, info.to).trim().split(/\s+/, 1)[0] ?? '';
      const source = state.doc.sliceString(code.from, code.to);
      const classification = classifyLiveBlock(language, source);
      if (classification === null) return false;
      const widget: WidgetType = classification.kind === 'mermaid'
        ? new MermaidBlockWidget(ref.from, ref.to, source)
        : new NodusViewBlockWidget(ref.from, ref.to, source, classification.parsed, options);
      ranges.push(Decoration.replace({ widget, block: true }).range(ref.from, ref.to));
      return false;
    },
  });
  return Decoration.set(ranges, true);
}

/**
 * Replaces `nodus-view` and supported `mermaid` fences with live, interactive
 * blocks in Live mode while leaving the Markdown source untouched. Editing
 * inside the fence (selection overlap) reveals the raw code again.
 */
export function liveBlocks(options: LiveBlocksOptions = {}): Extension {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildBlockDecorations(state, options);
    },
    update(decorations, transaction) {
      if (transaction.docChanged || transaction.selection) {
        return buildBlockDecorations(transaction.state, options);
      }
      return decorations;
    },
    provide: (value) => EditorView.decorations.from(value),
  });
  return [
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
    }),
  ];
}
