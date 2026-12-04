import { useCallback, useEffect, useRef, useState } from 'react';
import { Annotation, Compartment, Prec, Text } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { Bold, Code, Heading2, Italic, Link2, Strikethrough } from 'lucide-react';
import type { LinkableNote } from '../../../src/links/wikilink.js';
import { createEditorState, getDocumentString } from './createEditorState.js';
import { liveMarkdown } from './liveMarkdown.js';
import { editorTheme } from './theme.js';
import { MarkdownToolbar } from './MarkdownToolbar.js';
import { AttachmentBrowser } from './AttachmentBrowser.js';
import { SlashCommandMenu } from './SlashCommandMenu.js';
import { detectSlashTrigger, filterSlashCommands, type SlashCommandItem, type SlashTriggerMatch } from './slashCommands.js';
import { insertMarkdownLink, toggleBold, toggleHeading, toggleInlineCode, toggleItalic, toggleStrikethrough } from './markdownCommands.js';
import { Button } from '@/components/ui/button';
import { api } from '../api.js';
import { attachmentMarkdown, insertAttachmentMarkdown } from './attachmentMarkdown.js';
import { documentOutline, outlineForNavigation, type DocumentHeading } from './documentOutline.js';
import { spreadsheetTextToMarkdownTable } from './markdownClipboard.js';

const remoteAnnotation = Annotation.define<boolean>();
const liveCompartment = new Compartment();

export interface CodeMirrorEditorProps {
  value: string;
  onChange: (value: string) => void;
  mode?: 'source' | 'live';
  notes?: readonly LinkableNote[];
  onOpenNote?: (id: string) => void;
  onOutlineChange?: (headings: readonly DocumentHeading[]) => void;
  onActiveHeadingChange?: (id: string | null) => void;
  outlineNavigationRequest?: { id: string; sequence: number } | null;
  taskNavigationRequest?: { line: number; sequence: number } | null;
  notePath: string;
  className?: string;
  vaultIdentity?: string;
  'aria-label'?: string;
}

export function CodeMirrorEditor(props: CodeMirrorEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const propsRef = useRef(props);
  const onOpenNoteRef = useRef(props.onOpenNote);
  const bookmarkRef = useRef<number | null>(null);
  const uploadBookmarksRef = useRef(new Set<{ position: number }>());
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [attachmentStatus, setAttachmentStatus] = useState('');
  const [slashMatch, setSlashMatch] = useState<(SlashTriggerMatch & { position: { top: number; left: number } }) | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [selectionBubble, setSelectionBubble] = useState<{ top: number; left: number } | null>(null);
  const slashMatchRef = useRef(slashMatch);
  const slashIndexRef = useRef(slashIndex);
  const dismissedSlashFromRef = useRef<number | null>(null);

  slashMatchRef.current = slashMatch;
  slashIndexRef.current = slashIndex;

  const applySlashItem = useCallback((item: SlashCommandItem) => {
    const view = viewRef.current;
    const match = slashMatchRef.current;
    if (view === null || match === null) return;
    if (item.kind === 'embed-database') {
      view.dispatch({
        changes: { from: match.from, to: match.to, insert: '' },
        selection: { anchor: match.from },
        userEvent: 'input',
      });
      setSlashMatch(null);
      setEmbedOpen(true);
      return;
    }
    const snippet = item.snippet ?? '';
    const cursor = match.from + (item.cursorOffset ?? snippet.length);
    view.dispatch({
      changes: { from: match.from, to: match.to, insert: snippet },
      selection: { anchor: cursor },
      userEvent: 'input',
      scrollIntoView: true,
    });
    setSlashMatch(null);
    view.focus();
  }, []);

  const applySlashItemRef = useRef(applySlashItem);
  applySlashItemRef.current = applySlashItem;

  propsRef.current = props;
  onOpenNoteRef.current = props.onOpenNote;

  const openNote = useCallback((id: string) => {
    onOpenNoteRef.current?.(id);
  }, []);

  const rememberCursor = useCallback((view: EditorView) => {
    bookmarkRef.current = view.state.selection.main.head;
  }, []);

  const insertAtPosition = useCallback((markdown: readonly string[], position: number, focus = true) => {
    const view = viewRef.current;
    if (view === null || markdown.length === 0) return;
    const at = Math.max(0, Math.min(position, view.state.doc.length));
    const result = insertAttachmentMarkdown(getDocumentString(view.state), at, markdown);
    view.dispatch({ changes: { from: result.at, to: result.at, insert: result.inserted }, selection: { anchor: result.cursor }, userEvent: 'input' });
    if (focus) view.focus();
    bookmarkRef.current = result.cursor;
  }, []);

  const insertAtBookmark = useCallback((markdown: readonly string[]) => {
    const view = viewRef.current;
    if (view !== null) insertAtPosition(markdown, bookmarkRef.current ?? view.state.selection.main.head, false);
  }, [insertAtPosition]);

  const uploadImages = useCallback(async (view: EditorView, files: File[], position: number) => {
    const images = files.filter((file) => file.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif)$/i.test(file.name));
    if (!images.length) return false;
    if (images.length > 10 || images.some((file) => file.size > 10 * 1024 * 1024) || images.reduce((sum, file) => sum + file.size, 0) > 25 * 1024 * 1024) {
      setAttachmentStatus('Images are limited to 10 files and 25 MiB total per paste or drop; each file must be 10 MiB or smaller.');
      return true;
    }
    const bookmark = { position };
    uploadBookmarksRef.current.add(bookmark);
    setAttachmentStatus('Uploading image…');
    const markdown: string[] = [];
    const errors: string[] = [];
    try {
      for (const file of images) {
        try {
          const { attachment } = await api.uploadAttachment(file);
          if (viewRef.current !== view) return true;
          markdown.push(attachmentMarkdown(propsRef.current.notePath, attachment));
        } catch (error) { errors.push(`${file.name}: ${error instanceof Error ? error.message : 'upload failed'}`); }
      }
      if (viewRef.current === view && markdown.length) insertAtPosition(markdown, bookmark.position);
      if (viewRef.current === view) setAttachmentStatus(errors.length ? `${markdown.length} uploaded; ${errors.join(' · ')}` : `${markdown.length} image${markdown.length === 1 ? '' : 's'} uploaded and inserted.`);
    } finally { uploadBookmarksRef.current.delete(bookmark); }
    return true;
  }, [insertAtPosition]);

  useEffect(() => {
    if (ref.current === null) return undefined;

    const initial = propsRef.current;
    const onChangeExtension = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        if (bookmarkRef.current !== null) bookmarkRef.current = update.changes.mapPos(bookmarkRef.current, 1);
        for (const bookmark of uploadBookmarksRef.current) bookmark.position = update.changes.mapPos(bookmark.position, 1);
      }
      if (update.docChanged || update.selectionSet) {
        const isRemote = update.transactions.some((tr) => tr.annotation(remoteAnnotation));
        if (isRemote) {
          setSlashMatch(null);
          setSelectionBubble(null);
          dismissedSlashFromRef.current = null;
        } else {
          const mainRange = update.state.selection.main;
          const showBubble =
            propsRef.current.mode === 'live' &&
            update.view.hasFocus &&
            !mainRange.empty &&
            update.state.doc.sliceString(mainRange.from, mainRange.to).trim() !== '';
          if (showBubble) {
            const startCoords = update.view.coordsAtPos(mainRange.from);
            const endCoords = update.view.coordsAtPos(mainRange.to);
            if (startCoords && endCoords) {
              const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
              const midX = (startCoords.left + endCoords.right) / 2;
              const left = Math.min(Math.max(12, midX - 110), Math.max(12, viewportWidth - 236));
              const top = Math.max(10, startCoords.top - 42);
              setSelectionBubble({ top, left });
            } else {
              setSelectionBubble(null);
            }
          } else {
            setSelectionBubble(null);
          }

          const detected = detectSlashTrigger(update.state);
          if (detected === null) {
            dismissedSlashFromRef.current = null;
            setSlashMatch(null);
          } else if (dismissedSlashFromRef.current !== detected.from) {
            dismissedSlashFromRef.current = null;
            const coords = update.view.coordsAtPos(detected.from);
            const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
            const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight;
            const top = coords ? Math.min(coords.bottom + 4, Math.max(12, viewportHeight - 280)) : 120;
            const left = coords ? Math.min(coords.left, Math.max(12, viewportWidth - 300)) : 24;
            setSlashMatch((previous) => {
              if (previous?.from !== detected.from || previous?.query !== detected.query) {
                setSlashIndex(0);
              }
              return { ...detected, position: { top, left } };
            });
          }
        }
      }
      if (update.focusChanged && !update.view.hasFocus) {
        setSelectionBubble(null);
      }
      if (!update.docChanged) return;
      const isRemote = update.transactions.some((tr) => tr.annotation(remoteAnnotation));
      if (isRemote) return;
      const next = getDocumentString(update.state);
      if (next !== propsRef.current.value) {
        propsRef.current.onChange(next);
      }
    });
    const slashKeymapExtension = Prec.highest(keymap.of([
      {
        key: 'ArrowDown',
        run: () => {
          const current = slashMatchRef.current;
          if (!current) return false;
          const items = filterSlashCommands(current.query);
          if (items.length === 0) return false;
          setSlashIndex((index) => (index + 1) % items.length);
          return true;
        },
      },
      {
        key: 'ArrowUp',
        run: () => {
          const current = slashMatchRef.current;
          if (!current) return false;
          const items = filterSlashCommands(current.query);
          if (items.length === 0) return false;
          setSlashIndex((index) => (index - 1 + items.length) % items.length);
          return true;
        },
      },
      {
        key: 'Enter',
        run: () => {
          const current = slashMatchRef.current;
          if (!current) return false;
          const items = filterSlashCommands(current.query);
          const item = items[slashIndexRef.current] ?? items[0];
          if (!item) return false;
          applySlashItemRef.current(item);
          return true;
        },
      },
      {
        key: 'Tab',
        run: () => {
          const current = slashMatchRef.current;
          if (!current) return false;
          const items = filterSlashCommands(current.query);
          const item = items[slashIndexRef.current] ?? items[0];
          if (!item) return false;
          applySlashItemRef.current(item);
          return true;
        },
      },
      {
        key: 'Escape',
        run: () => {
          const current = slashMatchRef.current;
          if (!current) return false;
          dismissedSlashFromRef.current = current.from;
          setSlashMatch(null);
          return true;
        },
      },
    ]));
    const attachmentEvents = EditorView.domEventHandlers({
      paste(event, view) {
        const clipboard = (event as ClipboardEvent).clipboardData;
        if (!clipboard) return false;
        const files = Array.from(clipboard.items).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => file !== null);
        if (files.some((file) => file.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif)$/i.test(file.name))) {
          event.preventDefault();
          void uploadImages(view, files, view.state.selection.main.head);
          return true;
        }
        if (view.state.selection.ranges.length !== 1) return false;
        const table = spreadsheetTextToMarkdownTable(clipboard.getData('text/plain'));
        if (table === null) return false;
        event.preventDefault();
        const range = view.state.selection.main;
        const length = Text.of(table.split('\n')).length;
        view.dispatch({
          changes: { from: range.from, to: range.to, insert: table },
          selection: { anchor: range.from + length },
          userEvent: 'input.paste',
          scrollIntoView: true,
        });
        return true;
      },
      dragover(event) {
        if (Array.from((event as DragEvent).dataTransfer?.types ?? []).includes('Files')) { event.preventDefault(); return true; }
        return false;
      },
      drop(event, view) {
        const transfer = (event as DragEvent).dataTransfer;
        const files = transfer ? Array.from(transfer.files) : [];
        if (!files.some((file) => file.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif)$/i.test(file.name))) return false;
        event.preventDefault();
        const position = view.posAtCoords({ x: (event as DragEvent).clientX, y: (event as DragEvent).clientY }) ?? view.state.selection.main.head;
        void uploadImages(view, files, position);
        return true;
      },
    });

    const live = initial.mode === 'live';
    const view = new EditorView({
      parent: ref.current,
      state: createEditorState({
        doc: initial.value,
        extensions: [
          editorTheme,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': initial['aria-label'] ?? 'Markdown body',
            'aria-multiline': 'true',
          }),
          history(),
          slashKeymapExtension,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          liveCompartment.of(
            live
              ? [
                  liveMarkdown({
                    notes: initial.notes,
                    onOpenNote: openNote,
                    vaultIdentity: initial.vaultIdentity,
                    notePath: initial.notePath,
                  }),
                  placeholder('Start writing, or type / for blocks…'),
                ]
              : [placeholder('Start writing in Markdown…')],
          ),
          documentOutline(() => ({
            onOutlineChange: propsRef.current.onOutlineChange,
            onActiveHeadingChange: propsRef.current.onActiveHeadingChange,
          })),
          onChangeExtension,
          attachmentEvents,
        ],
      }),
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [openNote, uploadImages]);

  useEffect(() => {
    const view = viewRef.current;
    const request = props.outlineNavigationRequest;
    if (view === null || request === null || request === undefined) return;
    const heading = outlineForNavigation(view.state, request.id);
    if (heading === undefined) return;
    view.dispatch({
      selection: { anchor: heading.from },
      effects: EditorView.scrollIntoView(heading.from, { y: 'start' }),
      userEvent: 'select',
    });
    view.focus();
  }, [props.outlineNavigationRequest]);

  useEffect(() => {
    const view = viewRef.current;
    const request = props.taskNavigationRequest;
    if (view === null || request === null || request === undefined) return;
    const line = view.state.doc.line(Math.min(Math.max(1, request.line), view.state.doc.lines));
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      userEvent: 'select',
    });
    view.focus();
  }, [props.taskNavigationRequest]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    const current = getDocumentString(view.state);
    if (current === props.value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: props.value },
      annotations: [remoteAnnotation.of(true)],
    });
  }, [props.value]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: liveCompartment.reconfigure(
        props.mode === 'live'
          ? [
              liveMarkdown({
                notes: props.notes,
                onOpenNote: openNote,
                vaultIdentity: props.vaultIdentity,
                notePath: props.notePath,
              }),
              placeholder('Start writing, or type / for blocks…'),
            ]
          : [placeholder('Start writing in Markdown…')],
      ),
    });
  }, [openNote, props.mode, props.notes, props.vaultIdentity, props.notePath]);

  const slashItems = slashMatch ? filterSlashCommands(slashMatch.query) : [];

  return (
    <div className={props.className}>
      <div className="mb-2 flex items-center gap-2">
      <MarkdownToolbar
        onCommand={(command) => {
          const view = viewRef.current;
          return view !== null && command(view);
        }}
        onFocus={() => viewRef.current?.focus()}
        embedOpen={embedOpen}
        onEmbedOpenChange={setEmbedOpen}
      />
      <Button type="button" variant="ghost" size="xs" onMouseDown={(event) => event.preventDefault()} onClick={() => { if (viewRef.current) rememberCursor(viewRef.current); setAttachmentsOpen(true); }} aria-label="Open attachments">Attachments</Button>
      </div>
      {attachmentStatus && <p role="status" className="mb-2 text-xs text-muted-foreground">{attachmentStatus}</p>}
      <div ref={ref} />
      {selectionBubble !== null && slashMatch === null ? (
        <div
          role="toolbar"
          aria-label="Selection formatting"
          className="fixed z-50 flex items-center gap-0.5 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          style={{ top: selectionBubble.top, left: selectionBubble.left }}
          onMouseDown={(event) => event.preventDefault()}
        >
          {[
            { label: 'Bold', icon: Bold, command: toggleBold },
            { label: 'Italic', icon: Italic, command: toggleItalic },
            { label: 'Strikethrough', icon: Strikethrough, command: toggleStrikethrough },
            { label: 'Inline code', icon: Code, command: toggleInlineCode },
            { label: 'Heading', icon: Heading2, command: toggleHeading(2) },
            { label: 'Link', icon: Link2, command: insertMarkdownLink() },
          ].map(({ label, icon: Icon, command }) => (
            <Button
              key={label}
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={label}
              title={label}
              onClick={() => {
                const view = viewRef.current;
                if (view !== null) {
                  command(view);
                  view.focus();
                }
              }}
            >
              <Icon className="size-3.5" aria-hidden="true" />
            </Button>
          ))}
        </div>
      ) : null}
      {slashMatch !== null ? (
        <SlashCommandMenu
          items={slashItems}
          activeIndex={Math.min(slashIndex, Math.max(0, slashItems.length - 1))}
          position={slashMatch.position}
          onHighlight={setSlashIndex}
          onSelect={applySlashItem}
        />
      ) : null}
      <AttachmentBrowser open={attachmentsOpen} onOpenChange={(next) => { setAttachmentsOpen(next); if (!next) viewRef.current?.focus(); }} notePath={props.notePath} noteBody={props.value} onInsert={insertAtBookmark} />
    </div>
  );
}
