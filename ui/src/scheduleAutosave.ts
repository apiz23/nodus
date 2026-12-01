export const AUTOSAVE_DELAY_MS = 700;

/**
 * Pause automatic background saving while connected to Supabase (Online mode)
 * so edits stay explicit and do not trigger rapid save/sync bursts or API rate limits.
 */
export function shouldPauseAutosave(syncStatus?: 'not-connected' | 'connected'): boolean {
  return syncStatus === 'connected';
}

export function scheduleAutosave(callback: () => void): () => void {
  const timer = setTimeout(callback, AUTOSAVE_DELAY_MS);
  return () => clearTimeout(timer);
}
