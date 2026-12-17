import { BookOpen, CalendarCheck, ChevronRight, FilePlus2 } from 'lucide-react';
import type { UiNoteSummary } from '../../src/ui-server/dto';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SidebarToggle } from './SidebarToggle';
import { localToday } from './task-view';

const DAILY_PATH = /^notes\/daily\/(\d{4}-\d{2}-\d{2})\.md$/i;

export interface JournalEntry {
  date: string;
  note: UiNoteSummary;
}

export function dailyLogDate(note: Pick<UiNoteSummary, 'path'>): string | null {
  const match = DAILY_PATH.exec(note.path);
  return match?.[1] ?? null;
}

export function selectJournalEntries(notes: readonly UiNoteSummary[]): JournalEntry[] {
  return notes
    .flatMap((note) => {
      const date = dailyLogDate(note);
      return date === null ? [] : [{ date, note }];
    })
    .sort((left, right) => right.date.localeCompare(left.date) || left.note.path.localeCompare(right.note.path));
}

export function formatJournalDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

export interface JournalViewProps {
  notes: readonly UiNoteSummary[];
  onOpenNote: (id: string) => void;
  onGoToday: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
}

export function JournalView({
  notes,
  onOpenNote,
  onGoToday,
  sidebarCollapsed,
  onToggleSidebar,
}: JournalViewProps) {
  const today = localToday();
  const entries = selectJournalEntries(notes);

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-background" aria-label="Journal">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-4 py-2">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} />
        <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h1 className="text-sm font-medium">Journal</h1>
          <span className="truncate text-xs text-muted-foreground">
            {entries.length === 0
              ? 'Daily logs from this vault'
              : `${entries.length} daily ${entries.length === 1 ? 'log' : 'logs'}`}
          </span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onGoToday}>
          <CalendarCheck data-icon="inline-start" />
          Today&apos;s log
        </Button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6">
          {entries.length === 0 ? (
            <div className="flex min-h-[280px] flex-col items-center justify-center rounded-lg border border-dashed px-6 text-center">
              <BookOpen className="mb-3 size-5 text-muted-foreground" aria-hidden="true" />
              <h2 className="text-sm font-semibold">No daily logs yet</h2>
              <p className="mt-1 max-w-[44ch] text-xs leading-relaxed text-muted-foreground">
                Your daily log is created automatically in <span className="font-mono">notes/daily</span> when you open Today.
              </p>
              <Button type="button" size="sm" className="mt-4" onClick={onGoToday}>
                <FilePlus2 data-icon="inline-start" />
                Open Today
              </Button>
            </div>
          ) : (
            <ol className="flex flex-col gap-2" aria-label="Daily log entries">
              {entries.map(({ date, note }) => (
                <li key={note.id}>
                  <button
                    type="button"
                    onClick={() => onOpenNote(note.id)}
                    aria-label={`Open daily log ${date}`}
                    className="group flex w-full items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-foreground/25 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex size-10 shrink-0 flex-col items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
                      <CalendarCheck className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{formatJournalDate(date)}</span>
                        <span className="font-mono text-[10.5px] text-muted-foreground">{date}</span>
                        {date === today ? <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">Today</Badge> : null}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span className="truncate">{note.title || note.path}</span>
                        {formatUpdatedAt(note.updatedAt) !== '' ? <span>· Updated {formatUpdatedAt(note.updatedAt)}</span> : null}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </ScrollArea>
    </section>
  );
}
