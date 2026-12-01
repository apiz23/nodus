import { projectNoteProperties } from '../database/note-properties.js';
import type { DatabaseDefinition, Property } from '../database/schema.js';
import type { Note } from '../domain/note.js';
import { isDateOnly } from '../temporal/date.js';
import { FileSystemVault } from './fs/vault.js';
import { formatTodayDate } from './seed.js';

export interface WeeklyDigestDailyEntry {
  date: string;
  weekday: string;
  noteId: string;
  path: string;
  title: string;
  lines: string[];
}

export interface WeeklyDigestTaskEntry {
  noteId: string;
  path: string;
  title: string;
  databaseId: string;
  databaseName: string;
  project: string | null;
  status: string;
  completedDate: string;
}

export interface WeeklyDigestResult {
  weekStart: string;
  weekEnd: string;
  project: string | null;
  dailyEntries: WeeklyDigestDailyEntry[];
  completedTasks: WeeklyDigestTaskEntry[];
  markdown: string;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const DONE_STATUS_LABELS = new Set(['done', 'completed', 'complete', 'closed', 'resolved']);
const DAILY_PATH_PATTERN = /^(?:notes\/)?daily\/(\d{4}-\d{2}-\d{2})\.md$/i;

function parseDateParts(isoDate: string): { year: number; month: number; day: number } {
  if (!isDateOnly(isoDate)) {
    throw new Error(`Invalid date "${isoDate}". Expected YYYY-MM-DD.`);
  }
  const [y, m, d] = isoDate.split('-').map(Number);
  return { year: y!, month: m!, day: d! };
}

function addDaysUtc(isoDate: string, offsetDays: number): string {
  const { year, month, day } = parseDateParts(isoDate);
  const dt = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWorkWeekRange(referenceDate = formatTodayDate()): {
  monday: string;
  friday: string;
  sunday: string;
  dates: string[];
} {
  const { year, month, day } = parseDateParts(referenceDate);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  // Shift Sunday (0) back 6 days; Monday (1) -> 0; Tuesday (2) -> -1; etc.
  const offsetToMonday = utcDay === 0 ? -6 : 1 - utcDay;
  const monday = addDaysUtc(referenceDate, offsetToMonday);
  const dates = Array.from({ length: 5 }, (_, index) => addDaysUtc(monday, index));
  return {
    monday,
    friday: dates[4]!,
    sunday: addDaysUtc(monday, 6),
    dates,
  };
}

function weekdayLabel(isoDate: string): string {
  const { year, month, day } = parseDateParts(isoDate);
  const index = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return WEEKDAY_NAMES[index] ?? isoDate;
}

function isEmptyTemplateBullet(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === '-' || trimmed === '*' || trimmed === '- [ ]' || trimmed === '* [ ]';
}

export function extractDailyDigestLines(body: string): string[] {
  const rawLines = body.replace(/\r\n?/g, '\n').split('\n');
  const output: string[] = [];
  let pendingHeading: string | null = null;
  let skippedTitle = false;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!skippedTitle && trimmed.startsWith('# ')) {
      skippedTitle = true;
      continue;
    }
    if (trimmed === '' || isEmptyTemplateBullet(trimmed)) {
      continue;
    }
    if (trimmed.startsWith('## ')) {
      pendingHeading = trimmed.slice(3).trim();
      continue;
    }
    if (pendingHeading !== null) {
      output.push(`**${pendingHeading}**`);
      pendingHeading = null;
    }
    output.push(rawLine.trimEnd());
  }

  return output;
}

function resolveOptionName(property: Property | undefined, raw: unknown): string | null {
  if (property === undefined || raw === undefined || raw === null || raw === '') return null;
  const matched = property.options?.find((option) => option.id === raw || option.name === raw);
  if (matched !== undefined) return matched.name;
  return typeof raw === 'string' ? raw : null;
}

function resolveProjectName(
  note: Note,
  schema: DatabaseDefinition,
  values: Record<string, unknown>,
): string | null {
  const projectProp = schema.properties.find((prop) => prop.name.trim().toLowerCase() === 'project');
  const fromProp = resolveOptionName(projectProp, projectProp ? values[projectProp.id] : undefined);
  if (fromProp && fromProp.trim() !== '') return fromProp.trim();
  for (const tag of note.tags) {
    if (tag.toLowerCase().startsWith('project:')) {
      const candidate = tag.slice('project:'.length).trim();
      if (candidate !== '') return candidate;
    }
  }
  return null;
}

export async function compileWeeklyDigestWithVault(
  vault: FileSystemVault,
  options?: { referenceDate?: string; project?: string },
): Promise<WeeklyDigestResult> {
  const range = getWorkWeekRange(options?.referenceDate ?? formatTodayDate());
  const projectFilter = options?.project?.trim() || null;
  const workDateSet = new Set(range.dates);

  const snapshot = await vault.databaseRowsSnapshot();
  const schemas = new Map<string, DatabaseDefinition>(
    snapshot.databases.map(({ database }) => [database.id, database]),
  );

  const dailyEntries: WeeklyDigestDailyEntry[] = [];
  const completedTasks: WeeklyDigestTaskEntry[] = [];

  for (const { note } of snapshot.notes) {
    const dailyMatch = DAILY_PATH_PATTERN.exec(note.path.replace(/\\/g, '/'));
    if (dailyMatch !== null) {
      const entryDate = dailyMatch[1]!;
      if (workDateSet.has(entryDate)) {
        const lines = extractDailyDigestLines(note.body);
        if (projectFilter === null || lines.some((line) => line.toLowerCase().includes(projectFilter.toLowerCase()))) {
          dailyEntries.push({
            date: entryDate,
            weekday: weekdayLabel(entryDate),
            noteId: note.id,
            path: note.path,
            title: note.title,
            lines,
          });
        }
      }
    }

    const projection = projectNoteProperties(note, schemas);
    for (const row of projection.rows) {
      const schema = schemas.get(row.databaseId);
      if (schema === undefined) continue;
      const statusProp = schema.properties.find(
        (prop) => prop.type === 'select' && prop.name.trim().toLowerCase() === 'status',
      );
      if (statusProp === undefined) continue;
      const statusLabel = resolveOptionName(statusProp, row.values[statusProp.id]);
      if (statusLabel === null || !DONE_STATUS_LABELS.has(statusLabel.trim().toLowerCase())) {
        continue;
      }

      const project = resolveProjectName(note, schema, row.values);
      if (projectFilter !== null && project?.toLowerCase() !== projectFilter.toLowerCase()) {
        continue;
      }

      const dueProp = schema.properties.find((prop) => prop.type === 'date');
      const rawDue = dueProp ? row.values[dueProp.id] : undefined;
      const dueDate = typeof rawDue === 'string' && isDateOnly(rawDue.slice(0, 10)) ? rawDue.slice(0, 10) : null;
      const updatedDate = note.updatedAt.slice(0, 10);
      const relevantDate = isDateOnly(updatedDate) ? updatedDate : (dueDate ?? range.monday);

      if (relevantDate < range.monday || relevantDate > range.sunday) {
        if (dueDate === null || dueDate < range.monday || dueDate > range.sunday) {
          continue;
        }
      }

      completedTasks.push({
        noteId: note.id,
        path: note.path,
        title: note.title,
        databaseId: schema.id,
        databaseName: schema.name,
        project,
        status: statusLabel,
        completedDate: dueDate && dueDate >= range.monday && dueDate <= range.sunday ? dueDate : relevantDate,
      });
    }
  }

  dailyEntries.sort((a, b) => a.date.localeCompare(b.date));
  completedTasks.sort((a, b) => {
    const projectCmp = (a.project ?? '').localeCompare(b.project ?? '');
    return projectCmp !== 0 ? projectCmp : a.title.localeCompare(b.title);
  });

  const mdLines: string[] = [
    `# Weekly Digest (${range.monday} to ${range.friday})${projectFilter ? ` · ${projectFilter}` : ''}`,
    '',
    '## Completed Tasks',
    '',
  ];

  if (completedTasks.length === 0) {
    mdLines.push('_No completed tasks recorded for this week._');
  } else {
    for (const task of completedTasks) {
      const prefix = task.project ? `[${task.project}] ` : '';
      mdLines.push(`- ${prefix}[[${task.title}]] (${task.completedDate})`);
    }
  }

  mdLines.push('', '## Daily Logs (Mon–Fri)', '');
  if (dailyEntries.length === 0) {
    mdLines.push('_No daily logs recorded for Monday–Friday of this week._');
  } else {
    for (const entry of dailyEntries) {
      mdLines.push(`### ${entry.weekday}, ${entry.date}`, '');
      if (entry.lines.length === 0) {
        mdLines.push('_No entries recorded._');
      } else {
        mdLines.push(...entry.lines);
      }
      mdLines.push('');
    }
  }

  return {
    weekStart: range.monday,
    weekEnd: range.friday,
    project: projectFilter,
    dailyEntries,
    completedTasks,
    markdown: `${mdLines.join('\n').trimEnd()}\n`,
  };
}

export async function compileWeeklyDigest(
  vaultRoot: string,
  options?: { referenceDate?: string; project?: string },
): Promise<WeeklyDigestResult> {
  const vault = await FileSystemVault.open(vaultRoot);
  try {
    return await compileWeeklyDigestWithVault(vault, options);
  } finally {
    vault.dispose();
  }
}
