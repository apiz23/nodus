import type { UiDatabase, UiNoteSummary } from '../../src/ui-server/dto';
import { api } from './api';
import { localToday } from './task-view';

const TASKS_DATABASE_ID = '71111111-1111-4111-8111-111111111111';

export function findTasksDatabase(databases: readonly UiDatabase[]): UiDatabase | null {
  return databases.find(
    (database) => database.id === TASKS_DATABASE_ID || database.name.trim().toLowerCase() === 'tasks & bugs',
  ) ?? null;
}

/**
 * Resolves the primary actionable database for Today Focus, Project Hubs, and
 * Quick Capture without requiring a hardcoded "Tasks & Bugs" template.
 * Prefers `Tasks & Bugs`, then any database with a `Status` select property
 * (prioritizing tracker/bug/task/checklist names and ones with a Project field).
 */
export function findWorkspaceWorkDatabase(databases: readonly UiDatabase[]): UiDatabase | null {
  const canonical = findTasksDatabase(databases);
  if (canonical !== null) return canonical;
  const hasStatus = (db: UiDatabase) =>
    db.properties.some((prop) => prop.type === 'select' && prop.name.trim().toLowerCase() === 'status');
  const hasProject = (db: UiDatabase) =>
    db.properties.some((prop) => {
      const name = prop.name.trim().toLowerCase();
      return name === 'project' || name === 'project tag';
    });
  const candidates = databases.filter(hasStatus);
  if (candidates.length === 0) return databases[0] ?? null;
  const namedWork = candidates.find((db) => /\b(tasks?|bugs?|issues?|tracker|checklist|sprint|work|todo)\b/i.test(db.name));
  if (namedWork !== undefined) return namedWork;
  const withProject = candidates.find(hasProject);
  return withProject ?? candidates[0] ?? null;
}

export interface QuickTaskInput {
  title: string;
  projectName?: string | null;
  statusName?: string;
  dueDate?: string | null;
}

/**
 * Create a note and attach it to the workspace's `Tasks & Bugs` database when
 * present, populating Status, Due Date, and Project options safely.
 */
export async function createQuickTask(
  databases: readonly UiDatabase[],
  input: QuickTaskInput,
): Promise<{ note: UiNoteSummary; contentHash: string }> {
  const title = input.title.trim();
  if (title === '') {
    throw new Error('Task title is required.');
  }

  const { note } = await api.createNote({ title });
  let currentHash = note.contentHash;
  const tasksDb = findWorkspaceWorkDatabase(databases);

  if (tasksDb !== null && typeof api.setNoteProperty === 'function') {
    const statusProp = tasksDb.properties.find(
      (prop) => prop.type === 'select' && prop.name.trim().toLowerCase() === 'status',
    );
    const desiredStatus = (input.statusName ?? 'doing').trim().toLowerCase();
    const statusCandidates = desiredStatus === 'doing'
      ? ['doing', 'in progress']
      : desiredStatus === 'to do' || desiredStatus === 'todo'
        ? ['to do', 'todo', 'not started']
        : [desiredStatus];
    const statusOption = statusProp?.options?.find(
      (option) => statusCandidates.includes(option.name.trim().toLowerCase()),
    );
    const dueProp = tasksDb.properties.find(
      (prop) => prop.type === 'date' && prop.name.trim().toLowerCase() === 'due date',
    ) ?? tasksDb.properties.find(
      (prop) => prop.type === 'date' && ['date', 'reported date', 'run date', 'date tested'].includes(prop.name.trim().toLowerCase()),
    );
    const projectProp = tasksDb.properties.find(
      (prop) => ['project', 'project tag'].includes(prop.name.trim().toLowerCase()),
    );

    let attached = false;
    if (statusProp !== undefined && statusOption !== undefined) {
      const updated = await api.setNoteProperty(note.id, {
        databaseId: tasksDb.id,
        propertyId: statusProp.id,
        value: statusOption.id,
        baseHash: currentHash,
        confirmCreate: true,
      });
      currentHash = updated.contentHash;
      attached = true;
    }

    const effectiveDue = input.dueDate === undefined ? localToday() : input.dueDate;
    if (dueProp !== undefined && effectiveDue !== null && effectiveDue !== '') {
      const updated = await api.setNoteProperty(note.id, {
        databaseId: tasksDb.id,
        propertyId: dueProp.id,
        value: effectiveDue,
        baseHash: currentHash,
        confirmCreate: true,
      });
      currentHash = updated.contentHash;
      attached = true;
    }

    const projectName = input.projectName?.trim();
    if (projectProp !== undefined && projectName) {
      const matchedProjectOption = projectProp.options?.find(
        (option) => option.name.trim().toLowerCase() === projectName.toLowerCase(),
      );
      const value = projectProp.type === 'select'
        ? matchedProjectOption?.id ?? null
        : projectName;
      if (value !== null) {
        const updated = await api.setNoteProperty(note.id, {
          databaseId: tasksDb.id,
          propertyId: projectProp.id,
          value,
          baseHash: currentHash,
          confirmCreate: true,
        });
        currentHash = updated.contentHash;
        attached = true;
      }
    }

    if (!attached && typeof api.addDatabaseNote === 'function') {
      const added = await api.addDatabaseNote(tasksDb.id, note.id, currentHash);
      currentHash = added.contentHash;
    }
  }

  return { note, contentHash: currentHash };
}
