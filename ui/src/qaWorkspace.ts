import type { DatabaseView } from '../../src/database/database-view';
import type { UiDatabase, UiDatabaseDefinition, UiProperty } from '../../src/ui-server/dto';

export interface QaWorkspaceViews {
  definition: UiDatabaseDefinition;
  views: DatabaseView[];
}

export interface QaWorkspacePlan {
  bugs: QaWorkspaceViews;
  testCases: QaWorkspaceViews;
}

export interface QaDatabases {
  bugs: UiDatabase | null;
  testCases: UiDatabase | null;
}

export interface QaWorkspacePlanOptions {
  idFactory?: () => string;
  /** When a Bugs database already exists, link Test Cases to it instead of a fresh ID. */
  existingBugsId?: string;
}

export function findQaDatabases(databases: readonly UiDatabase[]): QaDatabases {
  const byName = (name: string) =>
    databases.find((database) => database.name.trim().toLowerCase() === name) ?? null;
  return {
    bugs: byName('bugs'),
    testCases: byName('test cases'),
  };
}

export function defaultTestCaseBody(): string {
  return [
    '## Preconditions',
    '- ',
    '',
    '## Steps',
    '1. ',
    '',
    '## Expected result',
    '- ',
    '',
    '## Notes',
    '- ',
    '',
  ].join('\n');
}

export function defaultBugBody(): string {
  return [
    '## Steps to reproduce',
    '1. ',
    '',
    '## Expected',
    '- ',
    '',
    '## Actual',
    '- ',
    '',
    '## Notes',
    '- ',
    '',
  ].join('\n');
}

/**
 * Build the two linked databases and their starter views for a lightweight QA
 * workspace. Pure so it can be tested and reused without touching the vault.
 */
export function buildQaWorkspacePlan(options: QaWorkspacePlanOptions = {}): QaWorkspacePlan {
  const nextId = options.idFactory ?? (() => globalThis.crypto.randomUUID());
  const bugsId = options.existingBugsId ?? nextId();
  const testCasesId = nextId();

  const bugsStatusId = nextId();
  const bugsStatusOptions = [
    { id: nextId(), name: 'Open' },
    { id: nextId(), name: 'In progress' },
    { id: nextId(), name: 'Fixed' },
    { id: nextId(), name: 'Verified' },
    { id: nextId(), name: 'Closed' },
  ];
  const bugsSeverityId = nextId();
  const bugsSeverityOptions = [
    { id: nextId(), name: 'Critical' },
    { id: nextId(), name: 'High' },
    { id: nextId(), name: 'Medium' },
    { id: nextId(), name: 'Low' },
  ];
  const bugsAreaId = nextId();
  const bugsProperties: UiProperty[] = [
    { id: bugsStatusId, name: 'Status', type: 'select', options: bugsStatusOptions },
    { id: bugsSeverityId, name: 'Severity', type: 'select', options: bugsSeverityOptions },
    { id: bugsAreaId, name: 'Area', type: 'text' },
  ];

  const testCasesStatusId = nextId();
  const testCasesStatusOptions = [
    { id: nextId(), name: 'Not run' },
    { id: nextId(), name: 'Pass' },
    { id: nextId(), name: 'Fail' },
    { id: nextId(), name: 'Blocked' },
  ];
  const testCasesPriorityId = nextId();
  const testCasesPriorityOptions = [
    { id: nextId(), name: 'High' },
    { id: nextId(), name: 'Medium' },
    { id: nextId(), name: 'Low' },
  ];
  const testCasesAreaId = nextId();
  const testCasesLastRunId = nextId();
  const testCasesLinkedBugId = nextId();
  const testCasesProperties: UiProperty[] = [
    { id: testCasesStatusId, name: 'Status', type: 'select', options: testCasesStatusOptions },
    { id: testCasesPriorityId, name: 'Priority', type: 'select', options: testCasesPriorityOptions },
    { id: testCasesAreaId, name: 'Area', type: 'text' },
    { id: testCasesLastRunId, name: 'Last run', type: 'date' },
    {
      id: testCasesLinkedBugId,
      name: 'Linked bug',
      type: 'relation',
      relation: { databaseId: bugsId, cardinality: 'one' },
    },
  ];

  const bugsDefinition: UiDatabaseDefinition = { id: bugsId, name: 'Bugs', properties: bugsProperties };
  const testCasesDefinition: UiDatabaseDefinition = { id: testCasesId, name: 'Test Cases', properties: testCasesProperties };

  const baseView = (
    databaseId: string,
    name: string,
    visiblePropertyIds: readonly string[],
  ): Omit<DatabaseView, 'id' | 'type' | 'settings'> => ({
    databaseId,
    name,
    sort: { propertyId: 'title', direction: 'asc' },
    filters: [],
    visiblePropertyIds: [...visiblePropertyIds],
  });

  const bugsViews: DatabaseView[] = [
    {
      ...baseView(bugsId, 'All bugs', bugsProperties.map((property) => property.id)),
      id: nextId(),
      type: 'table',
      settings: {},
    },
    {
      ...baseView(bugsId, 'Board by status', bugsProperties.map((property) => property.id)),
      id: nextId(),
      type: 'kanban',
      settings: { groupPropertyId: bugsStatusId },
    },
  ];
  const testCasesViews: DatabaseView[] = [
    {
      ...baseView(testCasesId, 'All test cases', testCasesProperties.map((property) => property.id)),
      id: nextId(),
      type: 'table',
      settings: {},
    },
    {
      ...baseView(testCasesId, 'Board by status', testCasesProperties.map((property) => property.id)),
      id: nextId(),
      type: 'kanban',
      settings: { groupPropertyId: testCasesStatusId },
    },
  ];

  return {
    bugs: { definition: bugsDefinition, views: bugsViews },
    testCases: { definition: testCasesDefinition, views: testCasesViews },
  };
}

export function findSelectOptionId(property: UiProperty | undefined, optionName: string): string | null {
  if (property === undefined || property.type !== 'select') return null;
  const target = optionName.trim().toLowerCase();
  return property.options?.find((option) => option.name.trim().toLowerCase() === target)?.id ?? null;
}

export function countSelectRows(
  database: UiDatabase,
  rows: ReadonlyArray<{ values: Record<string, unknown> }>,
): Record<string, number> {
  const property = database.properties.find((candidate) => candidate.type === 'select' && candidate.name.trim().toLowerCase() === 'status');
  const counts: Record<string, number> = {};
  if (property === undefined) return counts;
  for (const option of property.options ?? []) counts[option.name] = 0;
  for (const row of rows) {
    const raw = row.values[property.id];
    if (typeof raw !== 'string' || raw === '') continue;
    const matched = property.options?.find((option) => option.id === raw || option.name === raw);
    if (matched !== undefined) counts[matched.name] = (counts[matched.name] ?? 0) + 1;
  }
  return counts;
}
