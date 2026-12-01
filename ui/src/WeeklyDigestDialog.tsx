import { useState } from 'react';
import { Check, Copy, FileText, Loader2, RefreshCw } from 'lucide-react';
import type { WeeklyDigestResult } from '../../src/storage/weekly-digest';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { api, ApiError } from './api';

export interface WeeklyDigestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  digest: WeeklyDigestResult | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenNote: (id: string) => void;
  onVaultUpdated: () => Promise<void> | void;
}

export function WeeklyDigestDialog({
  open,
  onOpenChange,
  digest,
  loading,
  error,
  onRetry,
  onOpenNote,
  onVaultUpdated,
}: WeeklyDigestDialogProps) {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function handleCopy() {
    if (!digest) return;
    try {
      await navigator.clipboard.writeText(digest.markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setSaveError('Clipboard access was denied. Select and copy the summary manually.');
    }
  }

  async function handleSaveAsNote() {
    if (!digest || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const title = `Weekly Digest ${digest.weekStart} to ${digest.weekEnd}`;
      const { note } = await api.createNote({ title });
      await api.saveNote(note.id, {
        title,
        body: digest.markdown,
        baseHash: note.contentHash,
      });
      await onVaultUpdated();
      onOpenChange(false);
      onOpenNote(note.id);
    } catch (err) {
      setSaveError(err instanceof ApiError || err instanceof Error ? err.message : 'Failed to save weekly digest note.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]" aria-label="Weekly digest compiler">
        <DialogHeader>
          <DialogTitle>Weekly Digest</DialogTitle>
          <DialogDescription>
            {digest
              ? `Compiled Mon–Fri daily logs and completed tasks for ${digest.weekStart} to ${digest.weekEnd}.`
              : 'Compile Monday–Friday daily logs and completed project tasks into clean Markdown.'}
          </DialogDescription>
        </DialogHeader>

        {digest ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="text-[11px] tabular-nums">
              {digest.completedTasks.length} completed {digest.completedTasks.length === 1 ? 'task' : 'tasks'}
            </Badge>
            <Badge variant="outline" className="text-[11px] tabular-nums">
              {digest.dailyEntries.length} daily {digest.dailyEntries.length === 1 ? 'log' : 'logs'}
            </Badge>
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" />
            Compiling weekly summary…
          </div>
        ) : error !== null ? (
          <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <span>{error}</span>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw data-icon="inline-start" />
              Retry
            </Button>
          </div>
        ) : digest ? (
          <ScrollArea className="max-h-[50vh] rounded-md border bg-muted/25 p-3">
            <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground">
              {digest.markdown}
            </pre>
          </ScrollArea>
        ) : null}

        {saveError !== null ? (
          <p role="alert" className="text-xs text-destructive">{saveError}</p>
        ) : null}

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!digest || loading}
              onClick={() => void handleCopy()}
            >
              {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
              {copied ? 'Copied' : 'Copy Markdown'}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!digest || loading || saving}
              onClick={() => void handleSaveAsNote()}
            >
              {saving ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <FileText data-icon="inline-start" />}
              {saving ? 'Saving…' : 'Save as Note'}
            </Button>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
