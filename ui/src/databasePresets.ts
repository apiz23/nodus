import type { Property } from '../../src/database/schema';

export type DatabasePresetId = 'blank' | 'tasks' | 'testCases' | 'bugs' | 'projects';

export interface DatabasePreset {
  id: DatabasePresetId;
  name: string;
  description: string;
  build: (idFactory: () => string) => { name: string; properties: Property[] };
}

export const DATABASE_PRESETS: readonly DatabasePreset[] = [
  {
    id: 'blank',
    name: 'Blank',
    description: 'Start with an empty database and add only the properties you need.',
    build: () => ({ name: '', properties: [] }),
  },
  {
    id: 'tasks',
    name: 'Tasks & Bugs',
    description: 'Track tasks and defects with Status, Priority, Type, Due Date, Ticket ID, and Project.',
    build: (nextId) => ({
      name: 'Tasks & Bugs',
      properties: [
        {
          id: nextId(),
          name: 'Status',
          type: 'select',
          options: [
            { id: nextId(), name: 'Todo' },
            { id: nextId(), name: 'Doing' },
            { id: nextId(), name: 'Done' },
          ],
        },
        {
          id: nextId(),
          name: 'Priority',
          type: 'select',
          options: [
            { id: nextId(), name: 'High' },
            { id: nextId(), name: 'Medium' },
            { id: nextId(), name: 'Low' },
          ],
        },
        {
          id: nextId(),
          name: 'Type',
          type: 'select',
          options: [
            { id: nextId(), name: 'Task' },
            { id: nextId(), name: 'Bug' },
            { id: nextId(), name: 'QA' },
          ],
        },
        { id: nextId(), name: 'Due Date', type: 'date' },
        { id: nextId(), name: 'Ticket ID', type: 'text', autoId: { prefix: 'TASK-', padLength: 3 } },
        {
          id: nextId(),
          name: 'Project',
          type: 'select',
          options: [{ id: nextId(), name: 'General' }],
        },
      ],
    }),
  },
  {
    id: 'testCases',
    name: 'Test Cases',
    description: 'Checklist-style QA cases with Status, Priority, Area, and Last run.',
    build: (nextId) => ({
      name: 'Test Cases',
      properties: [
        {
          id: nextId(),
          name: 'Status',
          type: 'select',
          options: [
            { id: nextId(), name: 'Not run' },
            { id: nextId(), name: 'Pass' },
            { id: nextId(), name: 'Fail' },
            { id: nextId(), name: 'Blocked' },
          ],
        },
        {
          id: nextId(),
          name: 'Priority',
          type: 'select',
          options: [
            { id: nextId(), name: 'High' },
            { id: nextId(), name: 'Medium' },
            { id: nextId(), name: 'Low' },
          ],
        },
        { id: nextId(), name: 'Area', type: 'text' },
        { id: nextId(), name: 'Last run', type: 'date' },
      ],
    }),
  },
  {
    id: 'bugs',
    name: 'Bugs',
    description: 'Track defects with Status, Severity, and Area.',
    build: (nextId) => ({
      name: 'Bugs',
      properties: [
        {
          id: nextId(),
          name: 'Status',
          type: 'select',
          options: [
            { id: nextId(), name: 'Open' },
            { id: nextId(), name: 'In progress' },
            { id: nextId(), name: 'Fixed' },
            { id: nextId(), name: 'Verified' },
            { id: nextId(), name: 'Closed' },
          ],
        },
        {
          id: nextId(),
          name: 'Severity',
          type: 'select',
          options: [
            { id: nextId(), name: 'Critical' },
            { id: nextId(), name: 'High' },
            { id: nextId(), name: 'Medium' },
            { id: nextId(), name: 'Low' },
          ],
        },
        { id: nextId(), name: 'Area', type: 'text' },
      ],
    }),
  },
  {
    id: 'projects',
    name: 'Projects',
    description: 'Plan projects with Status, Priority, Owner, and Target date.',
    build: (nextId) => ({
      name: 'Projects',
      properties: [
        {
          id: nextId(),
          name: 'Status',
          type: 'select',
          options: [
            { id: nextId(), name: 'Planned' },
            { id: nextId(), name: 'In progress' },
            { id: nextId(), name: 'Blocked' },
            { id: nextId(), name: 'Done' },
          ],
        },
        {
          id: nextId(),
          name: 'Priority',
          type: 'select',
          options: [
            { id: nextId(), name: 'High' },
            { id: nextId(), name: 'Medium' },
            { id: nextId(), name: 'Low' },
          ],
        },
        { id: nextId(), name: 'Owner', type: 'text' },
        { id: nextId(), name: 'Target date', type: 'date' },
      ],
    }),
  },
];

export function applyDatabasePreset(presetId: DatabasePresetId, idFactory: () => string = () => globalThis.crypto.randomUUID()): { name: string; properties: Property[] } {
  const preset = DATABASE_PRESETS.find((item) => item.id === presetId) ?? DATABASE_PRESETS[0]!;
  return preset.build(idFactory);
}
