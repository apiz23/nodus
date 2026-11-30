import type { UiNoteSummary } from '../../src/ui-server/dto';

/** Discover sorted project names from note paths matching `notes/Projects/<name>/...`. */
export function extractProjectNames(notes: readonly Pick<UiNoteSummary, 'path'>[]): string[] {
  const names = new Set<string>();
  for (const note of notes) {
    const match = /^notes\/Projects\/([^/]+)\//.exec(note.path);
    if (match?.[1]) names.add(match[1]);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
