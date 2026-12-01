import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '../api';

/** Inline HTML/iframe preview for PDF attachments and extracted text preview for Word documents. */
export function DocumentPreview({ path, name }: { path: string; name: string }) {
  const word = name.toLowerCase().endsWith('.docx');
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!word) return;
    let active = true;
    setError(false);
    setBody(null);
    void api.docxPreview(path)
      .then((text) => {
        if (active) setBody(text);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => { active = false; };
  }, [path, word]);

  if (word) {
    return (
      <div className="min-h-0 flex-1 overflow-auto rounded-md border p-4">
        {error ? (
          <p role="alert">Could not preview this Word document.</p>
        ) : body === null ? (
          <p role="status">Loading document…</p>
        ) : (
          <div className="whitespace-pre-wrap break-words">
            {body.trim() || 'This document contains no readable text.'}
          </div>
        )}
      </div>
    );
  }

  const attachmentHref = api.attachmentUrl(path);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Embedded HTML PDF preview</span>
        <Button asChild size="xs" variant="outline">
          <a href={attachmentHref} target="_blank" rel="noopener noreferrer">
            <ExternalLink data-icon="inline-start" />
            Open PDF in new tab
          </a>
        </Button>
      </div>
      <iframe
        key={path}
        title={`Preview of ${name}`}
        src={attachmentHref}
        className="min-h-[28rem] w-full flex-1 rounded-md border bg-background"
      />
    </div>
  );
}
