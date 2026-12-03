import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { WorkspaceDocument } from '../types';
import { api } from '../api';
import { usePdfBlobUrl } from './usePdfBlobUrl';

/** Inline sandboxed preview for HTML documents, iframe preview for PDF attachments, and text preview for Word documents. */
export function DocumentPreview({ path, name, kind }: WorkspaceDocument) {
  const html = kind === 'html';
  const word = !html && name.toLowerCase().endsWith('.docx');
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const { blobUrl, loading: pdfLoading, error: pdfError } = usePdfBlobUrl(word || html ? null : path);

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

  if (html) {
    const htmlHref = api.htmlDocumentUrl(path);
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate" title={path}>Sandboxed HTML preview · {path}</span>
          <Button asChild size="xs" variant="outline">
            <a href={htmlHref} target="_blank" rel="noopener noreferrer">
              <ExternalLink data-icon="inline-start" />
              Open HTML in new tab
            </a>
          </Button>
        </div>
        <iframe
          key={path}
          title={`Preview of ${name}`}
          src={htmlHref}
          sandbox=""
          className="min-h-[28rem] w-full flex-1 rounded-md border bg-background"
        />
      </div>
    );
  }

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
          <a href={blobUrl ?? attachmentHref} target="_blank" rel="noopener noreferrer">
            <ExternalLink data-icon="inline-start" />
            Open PDF in new tab
          </a>
        </Button>
      </div>
      {pdfError !== null ? (
        <div role="alert" className="rounded-md border p-4 text-sm text-destructive">
          {pdfError}
        </div>
      ) : pdfLoading || blobUrl === null ? (
        <div role="status" className="flex min-h-[28rem] flex-1 items-center justify-center rounded-md border bg-muted/20 text-sm text-muted-foreground">
          Loading PDF preview…
        </div>
      ) : (
        <iframe
          key={path}
          title={`Preview of ${name}`}
          src={blobUrl}
          className="min-h-[28rem] w-full flex-1 rounded-md border bg-background"
        />
      )}
    </div>
  );
}
