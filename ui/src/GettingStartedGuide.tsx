import { useState } from 'react';
import { BookOpen, Check, ChevronDown, Command, Database, FileText, Network, Search, Waypoints, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { View } from './types';
import { detectPlatform, shortcutById, shortcutLabel } from './shortcuts';

interface GettingStartedGuideProps {
  onNavigate: (view: View, focusSearch?: boolean) => void;
  onDismiss: () => void;
  onOpenCommands: () => void;
}

const steps: { icon: typeof FileText; title: string; detail: string; view: View; action: string; focusSearch?: boolean }[] = [
  { icon: FileText, title: 'Create and organize notes', detail: 'Pages are ordinary Markdown files in this local vault. Start with New page, or use a template for a reusable starting point.', view: 'notes', action: 'Go to notes' },
  { icon: Search, title: 'Find a note', detail: 'Use Search pages in the sidebar to find notes by title, path, or content.', view: 'notes', action: 'Go to search', focusSearch: true },
  { icon: Waypoints, title: 'Connect ideas', detail: 'Type [[ in a note to link another note. Discovery shows backlinks and linked mentions. Use the Connections button beside a note title to see backlinks, relation links, and related notes.', view: 'discovery', action: 'Open Discovery' },
  { icon: Network, title: 'Explore the knowledge graph', detail: 'See how notes connect, then open a note directly from the graph.', view: 'graph', action: 'Open graph' },
  { icon: Database, title: 'Work with structured data', detail: 'Choose New database, then add notes as rows. Properties describe each note; relations link databases, while rollups and formulas calculate values. Sort, filter, group, and choose columns, then save a reusable view.', view: 'databases', action: 'Open databases' },
];

const commandShortcut = shortcutLabel(shortcutById('command-palette').binding, detectPlatform());

export function GettingStartedGuide({ onNavigate, onDismiss, onOpenCommands }: GettingStartedGuideProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="mx-4 my-3 rounded-lg border bg-card p-3 sm:mx-6 sm:p-4" aria-labelledby="getting-started-title">
      <div className="flex items-start gap-3">
        <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h1 id="getting-started-title" className="text-sm font-semibold">Getting started</h1>
            <Button type="button" variant="ghost" size="icon-sm" className="-mt-1 -mr-1 shrink-0" aria-label="Dismiss getting started guide" onClick={onDismiss}>
              <X />
            </Button>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">A workspace is a folder of Markdown notes and database files. In Settings → Workspace, choose a layout preset or reorder sidebar sections. Use Commands to find notes, navigate, and run actions.</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button type="button" variant="link" size="xs" className="h-auto px-0" aria-expanded={expanded} aria-controls="getting-started-steps" onClick={() => setExpanded((value) => !value)}>
              {expanded ? 'Hide steps' : 'Show five quick steps'}
              <ChevronDown className={`ml-1 size-3.5 transition-transform motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
            </Button>
            <Button type="button" variant="ghost" size="sm" className="gap-1.5 px-2" aria-label={`Open commands (${commandShortcut})`} onClick={onOpenCommands}>
              <Command data-icon="inline-start" /> Commands <kbd className="ml-1 rounded border border-border px-1 py-0.5 text-[10px] font-normal text-muted-foreground">{commandShortcut}</kbd>
            </Button>
          </div>
          <div id="getting-started-steps" hidden={!expanded}>
            <ol className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {steps.map(({ icon: Icon, title, detail, view, action, focusSearch }, index) => (
                <li key={title} className="min-w-0 rounded-md bg-muted/40 p-3">
                  <div className="flex items-center gap-2 text-xs font-medium"><span className="text-muted-foreground">{index + 1}.</span><Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />{title}</div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{detail}</p>
                  <Button type="button" variant="link" size="xs" className="mt-1 h-auto px-0" onClick={() => onNavigate(view, focusSearch)}>{action}</Button>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex justify-end">
              <Button type="button" size="sm" onClick={onDismiss}><Check data-icon="inline-start" />Got it</Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
