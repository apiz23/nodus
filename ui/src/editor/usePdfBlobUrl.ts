import { useEffect, useState } from 'react';
import { api } from '../api';

/**
 * Fetches PDF attachment bytes and exposes a same-origin `blob:` object URL.
 * Using `blob:` avoids Windows Chrome/Edge PDF viewer blocks caused by server
 * `Content-Security-Policy: sandbox` headers on `/api/attachments/open`.
 */
export function usePdfBlobUrl(path: string | null): {
  blobUrl: string | null;
  loading: boolean;
  error: string | null;
} {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (path === null || path.trim() === '') {
      setBlobUrl(null);
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();

    setLoading(true);
    setError(null);
    setBlobUrl(null);

    void fetch(api.attachmentUrl(path), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Could not load PDF (${response.status}).`);
        }
        const buffer = await response.arrayBuffer();
        const blob = new Blob([buffer], { type: 'application/pdf' });
        objectUrl = URL.createObjectURL(blob);
        if (active) {
          setBlobUrl(objectUrl);
          setLoading(false);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load PDF preview.');
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      if (objectUrl !== null) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [path]);

  return { blobUrl, loading, error };
}
