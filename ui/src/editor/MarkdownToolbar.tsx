import { useRef, useState } from 'react';
import { Bold, CheckSquare, Code, Database, Heading2, Italic, Link2, List, ListOrdered, Pilcrow, Quote, Strikethrough, Type } from 'lucide-react';
import type { StateCommand } from '@codemirror/state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { insertCodeBlock, insertMarkdownLink, insertNodusViewBlock, toggleBlockquote, toggleBold, toggleChecklist, toggleHeading, toggleInlineCode, toggleItalic, toggleList, toggleStrikethrough } from './markdownCommands';
import { EmbedViewDialog } from './EmbedViewDialog';

const quickActions = [
  { label: 'Bold', title: 'Bold (Ctrl/Cmd+B)', icon: Bold, command: toggleBold },
  { label: 'Italic', title: 'Italic (Ctrl/Cmd+I)', icon: Italic, command: toggleItalic },
  { label: 'Heading', title: 'Toggle heading', icon: Heading2, command: toggleHeading(2) },
  { label: 'Bulleted list', title: 'Bulleted list', icon: List, command: toggleList(false) },
  { label: 'Checklist', title: 'Checklist', icon: CheckSquare, command: toggleChecklist },
  { label: 'Link', title: 'Insert link (Ctrl/Cmd+Shift+K)', icon: Link2, command: insertMarkdownLink() },
];

const inlineActions = [
  { label: 'Bold', icon: Bold, command: toggleBold },
  { label: 'Italic', icon: Italic, command: toggleItalic },
  { label: 'Strikethrough', icon: Strikethrough, command: toggleStrikethrough },
  { label: 'Inline code', icon: Code, command: toggleInlineCode },
  { label: 'Blockquote', icon: Quote, command: toggleBlockquote },
  { label: 'Bulleted list', icon: List, command: toggleList(false) },
  { label: 'Numbered list', icon: ListOrdered, command: toggleList(true) },
  { label: 'Checklist', icon: CheckSquare, command: toggleChecklist },
  { label: 'Paragraph', icon: Pilcrow, command: toggleHeading(0) },
];

export function MarkdownToolbar({
  onCommand,
  onFocus,
  embedOpen: controlledEmbedOpen,
  onEmbedOpenChange,
}: {
  onCommand: (command: StateCommand) => boolean;
  onFocus: () => void;
  embedOpen?: boolean;
  onEmbedOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [internalEmbedOpen, setInternalEmbedOpen] = useState(false);
  const embedOpen = controlledEmbedOpen ?? internalEmbedOpen;
  const setEmbedOpen = onEmbedOpenChange ?? setInternalEmbedOpen;
  const [language, setLanguage] = useState('');
  const [destination, setDestination] = useState('');
  const [feedback, setFeedback] = useState('');
  const restoreEditor = useRef(false);
  const validLanguage = /^[\w.+#-]{0,64}$/.test(language);

  const apply = (command: StateCommand) => {
    if (!onCommand(command)) {
      setFeedback('This action does not apply here. Keep wiki links intact and use a code block for multiline code.');
      return;
    }
    restoreEditor.current = true;
    setOpen(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-0.5">
      <div className="flex items-center gap-0.5" role="toolbar" aria-label="Text formatting">
        {quickActions.map(({ label, title, icon: Icon, command }) => (
          <Button
            key={label}
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            title={title}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onCommand(command);
              onFocus();
            }}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </Button>
        ))}
      </div>
      <Popover open={open} onOpenChange={(value) => { setOpen(value); setFeedback(''); }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="xs" aria-label="Format text"><Type data-icon="inline-start" />More</Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label="Text formatting options" className="flex max-h-[70dvh] w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (restoreEditor.current) { event.preventDefault(); restoreEditor.current = false; onFocus(); }
          }}>
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-medium">Formatting</h2>
            <p className="text-xs text-muted-foreground">Apply to selected text or the current line, or type / in the editor for blocks.</p>
          </div>
          <div className="grid grid-cols-2 gap-1" role="group" aria-label="Text and lists">
            {inlineActions.map(({ label, icon: Icon, command }) => <Button key={label} type="button" variant="ghost" size="sm" className="justify-start" onClick={() => apply(command)}><Icon data-icon="inline-start" />{label}</Button>)}
          </div>
          <div className="grid grid-cols-6 gap-1" role="group" aria-label="Headings">
            {Array.from({ length: 6 }, (_, index) => <Button key={index} type="button" variant="outline" size="xs" aria-label={`Heading ${index + 1}`} onClick={() => apply(toggleHeading(index + 1))}>H{index + 1}</Button>)}
          </div>
          <Separator />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="markdown-code-language" className="text-xs font-medium">Code language (optional)</label>
            <Input id="markdown-code-language" value={language} placeholder="e.g. typescript" aria-invalid={!validLanguage} onChange={(event) => setLanguage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && validLanguage) { event.preventDefault(); apply(insertCodeBlock(language)); } }} />
            {!validLanguage && <p role="alert" className="text-xs text-destructive">Use up to 64 letters, numbers, dots, +, #, underscores or hyphens.</p>}
            <Button type="button" variant="outline" size="sm" disabled={!validLanguage} onClick={() => apply(insertCodeBlock(language))}>Code block</Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="markdown-link-destination" className="text-xs font-medium">Link destination (optional)</label>
            <Input id="markdown-link-destination" value={destination} placeholder="https:// or a relative path" onChange={(event) => setDestination(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); apply(insertMarkdownLink(destination)); } }} />
            <Button type="button" variant="outline" size="sm" onClick={() => apply(insertMarkdownLink(destination))}>Insert or edit link</Button>
          </div>
          {feedback && <p role="status" className="text-xs text-muted-foreground">{feedback}</p>}
        </PopoverContent>
      </Popover>
      <Button type="button" variant="ghost" size="xs" className="ml-1 gap-1" aria-label="Embed a database view" onClick={() => setEmbedOpen(true)}>
        <Database className="size-3.5" aria-hidden="true" />
        Embed view
      </Button>
      <EmbedViewDialog
        open={embedOpen}
        onOpenChange={setEmbedOpen}
        onInsert={(directive) => {
          const inserted = onCommand(insertNodusViewBlock(directive));
          if (inserted) onFocus();
          return inserted;
        }}
      />
    </div>
  );
}
