import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarCheck, Check, FileText, ListTodo } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { api } from './api';
import { detectPlatform, shortcutLabel } from './shortcuts';

export type QuickCaptureMode = 'log' | 'task' | 'note';

const MODE_KEY = 'nodus-quick-capture-mode';
const DRAFT_KEY = 'nodus-quick-capture-draft';

export const QUICK_CAPTURE_MODES: ReadonlyArray<{
  id: QuickCaptureMode;
  label: string;
  icon: typeof CalendarCheck;
  placeholder: string;
}> = [
  { id: 'log', label: 'Log', icon: CalendarCheck, placeholder: 'Capture a thought for today\'s log…' },
  { id: 'task', label: 'Task', icon: ListTodo, placeholder: 'New checkbox task for today…' },
  { id: 'note', label: 'Note', icon: FileText, placeholder: 'Title of a new Markdown note…' },
];

export type CapturePayload =
  | { kind: 'daily'; text: string }
  | { kind: 'note'; title: string }
  | null;

/** Pure request builder so each mode's wire behavior stays testable. */
export function buildCapturePayload(mode: QuickCaptureMode, text: string): CapturePayload {
  const value = text.trim();
  if (value === '') return null;
  if (mode === 'note') return { kind: 'note', title: value };
  return { kind: 'daily', text: mode === 'task' ? `[ ] ${value}` : value };
}

export async function submitCapture(mode: QuickCaptureMode, text: string): Promise<void> {
  const payload = buildCapturePayload(mode, text);
  if (payload === null) return;
  if (payload.kind === 'note') {
    await api.createNote({ title: payload.title });
    return;
  }
  await api.appendDailyNote({ text: payload.text });
}

function readStoredMode(): QuickCaptureMode {
  try {
    const value = window.localStorage.getItem(MODE_KEY);
    return QUICK_CAPTURE_MODES.some((mode) => mode.id === value) ? value as QuickCaptureMode : 'log';
  } catch {
    return 'log';
  }
}

function readStoredDraft(): string {
  try {
    return window.localStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function QuickCapture() {
  const [mode, setMode] = useState<QuickCaptureMode>(readStoredMode);
  const [text, setText] = useState(readStoredDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const platform = detectPlatform();
  const globalShortcutHint = shortcutLabel({ mod: true, shift: true, key: 'k' }, platform);

  const hide = useCallback(() => {
    if (typeof window.nodusDesktop?.hideQuickCapture === 'function') {
      window.nodusDesktop.hideQuickCapture();
      return;
    }
    window.close();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, text);
    } catch {
      // Draft persistence is best-effort; the box still works without it.
    }
  }, [text]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Mode persistence is best-effort.
    }
  }, [mode]);

  useEffect(() => {
    const focus = () => {
      inputRef.current?.focus();
      setError(null);
      setFlash(null);
    };
    focus();
    const unsubscribe = window.nodusDesktop?.onQuickCaptureFocus?.(focus) ?? undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        hide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubscribe?.();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hide]);

  async function handleSubmit(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    const value = text;
    if (buildCapturePayload(mode, value) === null) return;
    setBusy(true);
    setError(null);
    try {
      await submitCapture(mode, value);
      setText('');
      setFlash(mode === 'log' ? 'Logged to today.' : mode === 'task' ? 'Task captured.' : 'Note created.');
      window.setTimeout(() => setFlash(null), 1800);
      inputRef.current?.focus();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the capture. The text is still here — retry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <form onSubmit={(event) => void handleSubmit(event)} aria-label="Quick capture" className="flex min-h-dvh flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Capture mode">
          {QUICK_CAPTURE_MODES.map((entry) => {
            const Icon = entry.icon;
            const active = mode === entry.id;
            return (
              <Button
                key={entry.id}
                type="button"
                size="xs"
                variant={active ? 'secondary' : 'ghost'}
                aria-pressed={active}
                onClick={() => setMode(entry.id)}
                className="h-6 gap-1.5 text-[11px]"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {entry.label}
              </Button>
            );
          })}
        </div>

        <textarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void handleSubmit();
            }
          }}
          rows={3}
          aria-label="Quick capture text"
          placeholder={QUICK_CAPTURE_MODES.find((entry) => entry.id === mode)?.placeholder}
          className="w-full resize-none rounded-md border bg-transparent px-3 py-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/70"
        />

        {error !== null ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        {flash !== null ? (
          <p role="status" className="flex items-center gap-1.5 text-xs text-success">
            <Check className="size-3.5" aria-hidden="true" />
            {flash}
          </p>
        ) : null}

        <div className={cn('flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground')}>
          <span>
            Enter {busy ? 'saving…' : 'capture'} · Shift+Enter newline · Esc hide
          </span>
          <span className="hidden items-center gap-1 md:flex">
            Anywhere with
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px]">{globalShortcutHint}</kbd>
          </span>
        </div>
      </form>
    </div>
  );
}
