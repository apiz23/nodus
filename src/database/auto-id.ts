import type { Note } from '../domain/note.js';
import type { AutoIdConfiguration, Property } from './schema.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function storedDatabaseValues(note: Note, databaseId: string): Record<string, unknown> | undefined {
  const nodusData = note.extraFrontmatter.nodus_data;
  if (typeof nodusData !== 'object' || nodusData === null || Array.isArray(nodusData)) return undefined;
  const databases = (nodusData as Record<string, unknown>).databases;
  if (typeof databases !== 'object' || databases === null || Array.isArray(databases)) return undefined;
  const values = (databases as Record<string, unknown>)[databaseId];
  return typeof values === 'object' && values !== null && !Array.isArray(values)
    ? values as Record<string, unknown>
    : undefined;
}

/** Format a numeric sequence with the configured prefix and zero-padding. */
export function formatAutoId(config: AutoIdConfiguration, sequence: number): string {
  const width = config.padLength ?? 3;
  return `${config.prefix}${String(Math.max(1, sequence)).padStart(width, '0')}`;
}

/**
 * Compute the next monotonic `prefix + paddedNumber` ID for a text property
 * across all existing notes belonging to `databaseId`.
 */
export function nextAutoIdValue(
  notes: readonly Note[],
  databaseId: string,
  property: Pick<Property, 'id' | 'type' | 'autoId'>,
): string | null {
  if (property.type !== 'text' || property.autoId === undefined) return null;
  const matcher = new RegExp(`^${escapeRegex(property.autoId.prefix)}(\\d+)$`);
  let maxNumber = 0;

  for (const note of notes) {
    const values = storedDatabaseValues(note, databaseId);
    if (!values) continue;
    const raw = values[property.id];
    if (typeof raw !== 'string') continue;
    const match = matcher.exec(raw.trim());
    if (!match) continue;
    const parsed = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(parsed) && parsed > maxNumber) {
      maxNumber = parsed;
    }
  }

  return formatAutoId(property.autoId, maxNumber + 1);
}
