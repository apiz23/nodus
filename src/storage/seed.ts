import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  diagnoseDatabaseView,
  type DatabaseView,
} from '../database/database-view.js';
import {
  setNotePropertyValuesAtomically,
  type SetNotePropertyInput,
} from '../database/note-properties.js';
import type { DatabaseDefinition } from '../database/schema.js';
import { createNote, type Note } from '../domain/note.js';
import { isDateOnly } from '../temporal/date.js';
import { StorageError } from './errors.js';
import { writeFileAtomic } from './fs/atomic.js';
import { pathExists } from './fs/safe-path.js';
import { FileSystemVault } from './fs/vault.js';

export const STARTER_DATABASE_IDS = {
  tasksAndBugs: '10000000-0000-4000-8000-000000000001',
  pipeline: '20000000-0000-4000-8000-000000000001',
  trainingLog: '30000000-0000-4000-8000-000000000001',
} as const;

const STARTER_MARKER_DIR = '.nodus';
const STARTER_MARKER_FILE = '.starter-seeded';

const TASKS_PROPS = {
  status: '10000000-0000-4000-8100-000000000001',
  priority: '10000000-0000-4000-8100-000000000002',
  type: '10000000-0000-4000-8100-000000000003',
  dueDate: '10000000-0000-4000-8100-000000000004',
  ticketId: '10000000-0000-4000-8100-000000000005',
  project: '10000000-0000-4000-8100-000000000006',
} as const;

const TASKS_OPTIONS = {
  statusTodo: '10000000-0000-4000-8200-000000000001',
  statusDoing: '10000000-0000-4000-8200-000000000002',
  statusDone: '10000000-0000-4000-8200-000000000003',
  priorityHigh: '10000000-0000-4000-8200-000000000011',
  priorityMed: '10000000-0000-4000-8200-000000000012',
  priorityLow: '10000000-0000-4000-8200-000000000013',
  typeFeature: '10000000-0000-4000-8200-000000000021',
  typeBug: '10000000-0000-4000-8200-000000000022',
  typeQa: '10000000-0000-4000-8200-000000000023',
  projectNodusMvp: '10000000-0000-4000-8200-000000000031',
  projectWorkLog: '10000000-0000-4000-8200-000000000032',
  projectPersonal: '10000000-0000-4000-8200-000000000033',
} as const;

const TASKS_VIEWS = {
  kanban: '10000000-0000-4000-8300-000000000001',
  table: '10000000-0000-4000-8300-000000000002',
} as const;

const PIPELINE_PROPS = {
  category: '20000000-0000-4000-8100-000000000001',
  status: '20000000-0000-4000-8100-000000000002',
  deadline: '20000000-0000-4000-8100-000000000003',
} as const;

const PIPELINE_OPTIONS = {
  catJob: '20000000-0000-4000-8200-000000000001',
  catHackathon: '20000000-0000-4000-8200-000000000002',
  catProject: '20000000-0000-4000-8200-000000000003',
  statusExploring: '20000000-0000-4000-8200-000000000011',
  statusApplied: '20000000-0000-4000-8200-000000000012',
  statusActive: '20000000-0000-4000-8200-000000000013',
  statusDone: '20000000-0000-4000-8200-000000000014',
} as const;

const PIPELINE_VIEWS = {
  board: '20000000-0000-4000-8300-000000000001',
  calendar: '20000000-0000-4000-8300-000000000002',
} as const;

const TRAINING_PROPS = {
  activity: '30000000-0000-4000-8100-000000000001',
  distanceKm: '30000000-0000-4000-8100-000000000002',
  duration: '30000000-0000-4000-8100-000000000003',
  date: '30000000-0000-4000-8100-000000000004',
} as const;

const TRAINING_OPTIONS = {
  activityRun: '30000000-0000-4000-8200-000000000001',
  activityStrength: '30000000-0000-4000-8200-000000000002',
  activityRest: '30000000-0000-4000-8200-000000000003',
} as const;

const TRAINING_VIEWS = {
  calendar: '30000000-0000-4000-8300-000000000001',
  table: '30000000-0000-4000-8300-000000000002',
} as const;

export function formatTodayDate(date = new Date()): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function assertValidDate(dateText: string): void {
  if (!isDateOnly(dateText)) {
    throw new StorageError('INVALID_INPUT', `Date "${dateText}" must be a valid YYYY-MM-DD calendar date`);
  }
}

function shiftDate(dateText: string, offsetDays: number): string {
  const [y, m, d] = dateText.split('-').map((part) => Number.parseInt(part, 10));
  const shifted = new Date(Date.UTC(y!, m! - 1, d! + offsetDays));
  return shifted.toISOString().slice(0, 10);
}

function currentTimestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function buildStarterDatabases(): DatabaseDefinition[] {
  return [
    {
      id: STARTER_DATABASE_IDS.tasksAndBugs,
      name: 'Tasks & Bugs',
      properties: [
        {
          id: TASKS_PROPS.status,
          name: 'Status',
          type: 'select',
          options: [
            { id: TASKS_OPTIONS.statusTodo, name: 'Todo' },
            { id: TASKS_OPTIONS.statusDoing, name: 'Doing' },
            { id: TASKS_OPTIONS.statusDone, name: 'Done' },
          ],
        },
        {
          id: TASKS_PROPS.priority,
          name: 'Priority',
          type: 'select',
          options: [
            { id: TASKS_OPTIONS.priorityHigh, name: 'High' },
            { id: TASKS_OPTIONS.priorityMed, name: 'Med' },
            { id: TASKS_OPTIONS.priorityLow, name: 'Low' },
          ],
        },
        {
          id: TASKS_PROPS.type,
          name: 'Type',
          type: 'select',
          options: [
            { id: TASKS_OPTIONS.typeFeature, name: 'Feature' },
            { id: TASKS_OPTIONS.typeBug, name: 'Bug' },
            { id: TASKS_OPTIONS.typeQa, name: 'QA' },
          ],
        },
        { id: TASKS_PROPS.dueDate, name: 'Due Date', type: 'date' },
        {
          id: TASKS_PROPS.ticketId,
          name: 'Ticket ID',
          type: 'text',
          autoId: { prefix: 'DEV-', padLength: 3 },
        },
        {
          id: TASKS_PROPS.project,
          name: 'Project',
          type: 'select',
          options: [
            { id: TASKS_OPTIONS.projectNodusMvp, name: 'Nodus MVP' },
            { id: TASKS_OPTIONS.projectWorkLog, name: 'Work & Internship Log' },
            { id: TASKS_OPTIONS.projectPersonal, name: 'Personal' },
          ],
        },
      ],
    },
    {
      id: STARTER_DATABASE_IDS.pipeline,
      name: 'Pipeline',
      properties: [
        {
          id: PIPELINE_PROPS.category,
          name: 'Category',
          type: 'select',
          options: [
            { id: PIPELINE_OPTIONS.catJob, name: 'Job/Internship' },
            { id: PIPELINE_OPTIONS.catHackathon, name: 'Hackathon' },
            { id: PIPELINE_OPTIONS.catProject, name: 'Project' },
          ],
        },
        {
          id: PIPELINE_PROPS.status,
          name: 'Status',
          type: 'select',
          options: [
            { id: PIPELINE_OPTIONS.statusExploring, name: 'Exploring' },
            { id: PIPELINE_OPTIONS.statusApplied, name: 'Applied' },
            { id: PIPELINE_OPTIONS.statusActive, name: 'Active' },
            { id: PIPELINE_OPTIONS.statusDone, name: 'Done' },
          ],
        },
        { id: PIPELINE_PROPS.deadline, name: 'Deadline', type: 'date' },
      ],
    },
    {
      id: STARTER_DATABASE_IDS.trainingLog,
      name: 'Training Log',
      properties: [
        {
          id: TRAINING_PROPS.activity,
          name: 'Activity',
          type: 'select',
          options: [
            { id: TRAINING_OPTIONS.activityRun, name: 'Run' },
            { id: TRAINING_OPTIONS.activityStrength, name: 'Strength' },
            { id: TRAINING_OPTIONS.activityRest, name: 'Rest' },
          ],
        },
        { id: TRAINING_PROPS.distanceKm, name: 'Distance (km)', type: 'number' },
        { id: TRAINING_PROPS.duration, name: 'Duration', type: 'text' },
        { id: TRAINING_PROPS.date, name: 'Date', type: 'date' },
      ],
    },
  ];
}

function buildStarterViews(): DatabaseView[] {
  return [
    {
      id: TASKS_VIEWS.kanban,
      databaseId: STARTER_DATABASE_IDS.tasksAndBugs,
      name: 'Kanban',
      type: 'kanban',
      settings: { groupPropertyId: TASKS_PROPS.status },
      sort: { propertyId: TASKS_PROPS.priority, direction: 'asc' },
      filters: [],
      visiblePropertyIds: [
        TASKS_PROPS.ticketId,
        TASKS_PROPS.project,
        TASKS_PROPS.priority,
        TASKS_PROPS.type,
        TASKS_PROPS.dueDate,
      ],
    },
    {
      id: TASKS_VIEWS.table,
      databaseId: STARTER_DATABASE_IDS.tasksAndBugs,
      name: 'Table',
      type: 'table',
      settings: {},
      sort: { propertyId: 'title', direction: 'asc' },
      filters: [],
      visiblePropertyIds: [
        TASKS_PROPS.ticketId,
        TASKS_PROPS.project,
        TASKS_PROPS.status,
        TASKS_PROPS.priority,
        TASKS_PROPS.type,
        TASKS_PROPS.dueDate,
      ],
    },
    {
      id: PIPELINE_VIEWS.board,
      databaseId: STARTER_DATABASE_IDS.pipeline,
      name: 'Board',
      type: 'kanban',
      settings: { groupPropertyId: PIPELINE_PROPS.status },
      sort: { propertyId: PIPELINE_PROPS.deadline, direction: 'asc' },
      filters: [],
      visiblePropertyIds: [PIPELINE_PROPS.category, PIPELINE_PROPS.deadline],
    },
    {
      id: PIPELINE_VIEWS.calendar,
      databaseId: STARTER_DATABASE_IDS.pipeline,
      name: 'Calendar',
      type: 'calendar',
      settings: { startDatePropertyId: PIPELINE_PROPS.deadline },
      sort: { propertyId: 'title', direction: 'asc' },
      filters: [],
      visiblePropertyIds: [
        PIPELINE_PROPS.category,
        PIPELINE_PROPS.status,
        PIPELINE_PROPS.deadline,
      ],
    },
    {
      id: TRAINING_VIEWS.calendar,
      databaseId: STARTER_DATABASE_IDS.trainingLog,
      name: 'Calendar',
      type: 'calendar',
      settings: { startDatePropertyId: TRAINING_PROPS.date },
      sort: { propertyId: TRAINING_PROPS.date, direction: 'desc' },
      filters: [],
      visiblePropertyIds: [
        TRAINING_PROPS.activity,
        TRAINING_PROPS.distanceKm,
        TRAINING_PROPS.duration,
      ],
    },
    {
      id: TRAINING_VIEWS.table,
      databaseId: STARTER_DATABASE_IDS.trainingLog,
      name: 'Table',
      type: 'table',
      settings: {},
      sort: { propertyId: TRAINING_PROPS.date, direction: 'desc' },
      filters: [],
      visiblePropertyIds: [
        TRAINING_PROPS.date,
        TRAINING_PROPS.activity,
        TRAINING_PROPS.distanceKm,
        TRAINING_PROPS.duration,
      ],
    },
  ];
}

interface StarterNoteSpec {
  path: string;
  title: string;
  tags: string[];
  body: string;
  properties: SetNotePropertyInput[];
}

function buildStarterEntrySpecs(todayDate: string): StarterNoteSpec[] {
  return [
    {
      path: 'notes/Projects/Nodus MVP/Brief.md',
      title: 'Nodus MVP Brief',
      tags: ['project', 'nodus-mvp'],
      body: [
        '# Nodus MVP Brief',
        '',
        'Local-first, Markdown-native project brain combining structured databases, wiki-linked project hubs, and zero-lock-in portable files.',
        '',
        '## Goals',
        '',
        '- Ship fast offline editing with atomic filesystem writes and full vault health checks.',
        '- Unify project briefs, technical specs, and `Tasks & Bugs` boards in one workspace.',
        '- Keep all data portable in plain `.md` and `.json` files.',
        '',
        '## Milestones',
        '',
        '- **M1 Core Storage & Indexing:** Local provider, SQLite FTS5 read cache, and relation projections (see [[Architecture]]).',
        '- **M2 Project Hubs & Today Focus:** Dedicated project workspaces and daily focus triage.',
        '- **M3 Optional Cloud Sync:** Adapter design for remote persistence (see [[BYO-Supabase-Sync]]).',
        '',
      ].join('\n'),
      properties: [],
    },
    {
      path: 'notes/Projects/Nodus MVP/Architecture.md',
      title: 'Architecture',
      tags: ['project', 'nodus-mvp', 'architecture'],
      body: [
        '# Architecture',
        '',
        'Nodus separates authoritative Markdown/JSON persistence behind `VaultStorageProvider` from derived in-memory and SQLite read indexes.',
        '',
        '## Storage Provider Layer',
        '',
        '- `LocalFsProvider` handles atomic temp-file writes, root-locked mutations, and path safety checks.',
        '- `FileSystemVault` validates note frontmatter, typed database schemas, saved views, and cross-file relations.',
        '',
        '## Local SQLite FTS5 Index',
        '',
        '- `SqliteReadCache` mirrors note content hashes and parsed links into `.nodus/` for instant full-text search without touching source Markdown files.',
        '- Cache entries rebuild automatically whenever authoritative file hashes change.',
        '',
      ].join('\n'),
      properties: [],
    },
    {
      path: 'notes/Projects/Nodus MVP/BYO-Supabase-Sync.md',
      title: 'BYO-Supabase-Sync',
      tags: ['project', 'nodus-mvp', 'architecture'],
      body: [
        '# BYO-Supabase-Sync',
        '',
        'Design notes for implementing `SupabaseStorageProvider` against the `VaultStorageProvider` contract so users can bring their own Supabase project without sacrificing local-first speed.',
        '',
        '## Key Design Decisions',
        '',
        '- **Content-Hash CAS:** Compare SHA-256 digests before overwriting remote blobs to preserve optimistic concurrency.',
        '- **Offline Queue:** Mirror local edits first, then reconcile against remote revisions when connectivity returns.',
        '- **Schema Parity:** Keep `databases/*.json` and `database-views/**` identical across local and remote providers.',
        '',
      ].join('\n'),
      properties: [],
    },
    {
      path: 'notes/Projects/Nodus MVP/Tasks/write-adr-for-supabase-storage-provider.md',
      title: 'Write ADR for SupabaseStorageProvider',
      tags: ['architecture', 'tasks', 'nodus-mvp'],
      body: [
        '# Write ADR for SupabaseStorageProvider',
        '',
        'Document conflict detection, snapshot hashing, and offline fallback semantics in [[BYO-Supabase-Sync]].',
        '',
        '## Open Questions',
        '',
        '- [ ] Define optimistic concurrency header mapping',
        '- [ ] Benchmark initial vault hydration latency',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.status, value: TASKS_OPTIONS.statusDoing, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.priority, value: TASKS_OPTIONS.priorityMed, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.type, value: TASKS_OPTIONS.typeFeature, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.dueDate, value: todayDate, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.ticketId, value: 'DEV-001', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.project, value: TASKS_OPTIONS.projectNodusMvp, confirmCreate: true },
      ],
    },
    {
      path: 'notes/Projects/Nodus MVP/Tasks/add-inline-filters-to-workspace-portal.md',
      title: 'Add inline filters to workspace portal',
      tags: ['frontend', 'tasks', 'nodus-mvp'],
      body: [
        '# Add inline filters to workspace portal',
        '',
        'Support quick `filter: Property = Value` overrides inside embedded `nodus-view` blocks without duplicating saved views.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.status, value: TASKS_OPTIONS.statusTodo, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.priority, value: TASKS_OPTIONS.priorityHigh, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.type, value: TASKS_OPTIONS.typeFeature, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.dueDate, value: shiftDate(todayDate, 2), confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.ticketId, value: 'DEV-002', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.project, value: TASKS_OPTIONS.projectNodusMvp, confirmCreate: true },
      ],
    },
    {
      path: 'notes/Projects/Nodus MVP/Tasks/verify-sqlite-fts5-index-hydration.md',
      title: 'Verify SQLite FTS5 index hydration',
      tags: ['qa', 'tasks', 'nodus-mvp'],
      body: [
        '# Verify SQLite FTS5 index hydration',
        '',
        'Confirm incremental hash checks in [[Architecture]] re-index modified notes cleanly on startup.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.status, value: TASKS_OPTIONS.statusTodo, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.priority, value: TASKS_OPTIONS.priorityMed, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.type, value: TASKS_OPTIONS.typeQa, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.dueDate, value: shiftDate(todayDate, 3), confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.ticketId, value: 'DEV-003', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.project, value: TASKS_OPTIONS.projectNodusMvp, confirmCreate: true },
      ],
    },
    {
      path: 'notes/Projects/Nodus MVP/Tasks/ship-lean-core-release-notes.md',
      title: 'Ship lean-core release notes',
      tags: ['release', 'tasks', 'nodus-mvp'],
      body: [
        '# Ship lean-core release notes',
        '',
        'Summarize storage hardening, typed property validation, and portable export guarantees for the release tag.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.status, value: TASKS_OPTIONS.statusDone, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.priority, value: TASKS_OPTIONS.priorityLow, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.type, value: TASKS_OPTIONS.typeQa, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.dueDate, value: shiftDate(todayDate, -1), confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.ticketId, value: 'DEV-004', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.project, value: TASKS_OPTIONS.projectNodusMvp, confirmCreate: true },
      ],
    },
    {
      path: 'notes/Projects/Work & Internship Log/Brief.md',
      title: 'Work & Internship Log Brief',
      tags: ['project', 'work-log', 'qa'],
      body: [
        '# Work & Internship Log Brief',
        '',
        'Central hub for staging QA passes, reproducible bug reports, and release sign-off notes.',
        '',
        '## Staging QA Goals',
        '',
        '- Catch auth, navigation, and session-cleanup regressions before production promotion.',
        '- Link every verification run in [[notes/daily/' + todayDate + '|daily/' + todayDate + ']] to tracked `Tasks & Bugs` tickets.',
        '- Maintain clear repro steps and device matrices in [[QA Bug Report — Sign-Out Flash & Deep Link]].',
        '',
      ].join('\n'),
      properties: [],
    },
    {
      path: 'notes/Projects/Work & Internship Log/QA-Bug-Report.md',
      title: 'QA Bug Report — Sign-Out Flash & Deep Link',
      tags: ['project', 'work-log', 'qa', 'bug-report'],
      body: [
        '# QA Bug Report — Sign-Out Flash & Deep Link',
        '',
        'Parent hub: [[Work & Internship Log Brief|Brief]] · Daily entry: [[notes/daily/' + todayDate + '|daily/' + todayDate + ']]',
        '',
        '## Issue 1: Sign-Out Flash on Slow Network',
        '',
        '- **Severity:** High',
        '- **Ticket:** [[Verify O\'Zone v1.1.1 sign-out flash fix]]',
        '- **Steps to Reproduce:**',
        '  1. Throttle network to Slow 3G.',
        '  2. Trigger Sign Out from the profile menu.',
        '  3. Observe brief protected dashboard flash before login screen mounts.',
        '- **Expected:** Clear cached user state synchronously before route transition.',
        '',
        '## Issue 2: Android Back Stack After Deep Link',
        '',
        '- **Severity:** High',
        '- **Ticket:** [[Re-test Android Back deep link stack]]',
        '- **Steps to Reproduce:**',
        '  1. Cold-launch app via notification deep link.',
        '  2. Press hardware Back button.',
        '  3. Verify navigation returns to root tab instead of exiting immediately.',
        '',
      ].join('\n'),
      properties: [],
    },
    {
      path: 'notes/Projects/Work & Internship Log/Tasks/verify-ozone-sign-out-flash-fix.md',
      title: "Verify O'Zone v1.1.1 sign-out flash fix",
      tags: ['qa', 'tasks', 'work-log'],
      body: [
        "# Verify O'Zone v1.1.1 sign-out flash fix",
        '',
        'Confirm the session state clears before navigating back to the login screen so protected content never flashes on sign-out. See [[QA Bug Report — Sign-Out Flash & Deep Link]].',
        '',
        '## Checklist',
        '',
        '- [x] Reproduce sign-out transition on slow network throttling',
        '- [ ] Verify clean redirect across desktop and mobile viewports',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.status, value: TASKS_OPTIONS.statusDoing, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.priority, value: TASKS_OPTIONS.priorityHigh, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.type, value: TASKS_OPTIONS.typeQa, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.dueDate, value: todayDate, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.ticketId, value: 'DEV-005', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.project, value: TASKS_OPTIONS.projectWorkLog, confirmCreate: true },
      ],
    },
    {
      path: 'notes/Projects/Work & Internship Log/Tasks/retest-android-back-deep-link-stack.md',
      title: 'Re-test Android Back deep link stack',
      tags: ['qa', 'bug', 'tasks', 'work-log'],
      body: [
        '# Re-test Android Back deep link stack',
        '',
        'Validate back-button routing when opening a deep-linked detail view from a cold start, tracked in [[QA Bug Report — Sign-Out Flash & Deep Link]].',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.status, value: TASKS_OPTIONS.statusTodo, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.priority, value: TASKS_OPTIONS.priorityHigh, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.type, value: TASKS_OPTIONS.typeBug, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.dueDate, value: todayDate, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.ticketId, value: 'DEV-006', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.tasksAndBugs, propertyId: TASKS_PROPS.project, value: TASKS_OPTIONS.projectWorkLog, confirmCreate: true },
      ],
    },
    {
      path: 'notes/pipeline/oc-global-technology-qa-full-stack.md',
      title: 'OC Global Technology — QA & Full-Stack Engineering',
      tags: ['pipeline', 'career'],
      body: [
        '# OC Global Technology — QA & Full-Stack Engineering',
        '',
        'Track interview prep, engineering portfolio notes, and follow-up milestones.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.category, value: PIPELINE_OPTIONS.catJob, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.status, value: PIPELINE_OPTIONS.statusActive, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.deadline, value: shiftDate(todayDate, 14), confirmCreate: true },
      ],
    },
    {
      path: 'notes/pipeline/local-first-ai-workspace-hackathon.md',
      title: 'Local-First AI Workspace Hackathon',
      tags: ['pipeline', 'hackathon'],
      body: [
        '# Local-First AI Workspace Hackathon',
        '',
        'Scope a crisp demo highlighting offline Markdown storage, typed views, and instant graph retrieval.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.category, value: PIPELINE_OPTIONS.catHackathon, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.status, value: PIPELINE_OPTIONS.statusExploring, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.deadline, value: shiftDate(todayDate, 21), confirmCreate: true },
      ],
    },
    {
      path: 'notes/pipeline/nodus-personal-engineering-os.md',
      title: 'Nodus Personal Engineering OS',
      tags: ['pipeline', 'project'],
      body: [
        '# Nodus Personal Engineering OS',
        '',
        'Consolidate daily engineering logs, QA tickets, opportunity tracking, and training habits into plain Markdown.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.category, value: PIPELINE_OPTIONS.catProject, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.status, value: PIPELINE_OPTIONS.statusActive, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.pipeline, propertyId: PIPELINE_PROPS.deadline, value: shiftDate(todayDate, 7), confirmCreate: true },
      ],
    },
    {
      path: 'notes/training/morning-5km-tempo-run.md',
      title: 'Morning 5km Tempo Run',
      tags: ['training', 'run'],
      body: [
        '# Morning 5km Tempo Run',
        '',
        'Steady threshold effort along the river loop with a 1km cool-down.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.activity, value: TRAINING_OPTIONS.activityRun, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.distanceKm, value: 5.2, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.duration, value: '26m', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.date, value: todayDate, confirmCreate: true },
      ],
    },
    {
      path: 'notes/training/upper-body-strength-session.md',
      title: 'Upper Body Strength Session',
      tags: ['training', 'strength'],
      body: [
        '# Upper Body Strength Session',
        '',
        'Pull-ups, overhead press, rows, and core stability work.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.activity, value: TRAINING_OPTIONS.activityStrength, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.distanceKm, value: 0, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.duration, value: '45m', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.date, value: shiftDate(todayDate, -1), confirmCreate: true },
      ],
    },
    {
      path: 'notes/training/active-mobility-and-recovery.md',
      title: 'Active Mobility & Recovery',
      tags: ['training', 'recovery'],
      body: [
        '# Active Mobility & Recovery',
        '',
        'Hip flexor stretching, thoracic mobility, and easy nasal-breathing walk.',
        '',
      ].join('\n'),
      properties: [
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.activity, value: TRAINING_OPTIONS.activityRest, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.distanceKm, value: 0, confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.duration, value: '20m', confirmCreate: true },
        { databaseId: STARTER_DATABASE_IDS.trainingLog, propertyId: TRAINING_PROPS.date, value: shiftDate(todayDate, -2), confirmCreate: true },
      ],
    },
  ];
}

function buildWelcomeBody(todayDate: string): string {
  return [
    '# Welcome to Nodus',
    '',
    'Your workspace is stored as plain Markdown notes and typed JSON database schemas directly in this folder.',
    '',
    '## Daily Workflow',
    '',
    `- Open today's log: [[notes/daily/${todayDate}|daily/${todayDate}]]`,
    '- Capture sprint priorities under **Focus Today**, engineering notes under **Dev / QA Log**, and scratch thoughts under **Notes**.',
    '',
    '## Example Project Hubs',
    '',
    '- [[Nodus MVP Brief]] — Local-first Markdown workspace specs, architecture, and 4 tracked tasks.',
    '- [[Work & Internship Log Brief]] — Staging QA workflow, bug reports, and active verification tickets.',
    '',
    '## Active Databases',
    '',
    '### Tasks & Bugs',
    '',
    `Track tickets with auto-generated \`DEV-###\` IDs, project tags, status columns, and due dates. Example tickets: [[Write ADR for SupabaseStorageProvider]], [[Add inline filters to workspace portal]], [[Ship lean-core release notes]], and [[Verify O'Zone v1.1.1 sign-out flash fix]].`,
    '',
    '```nodus-view',
    `database: ${STARTER_DATABASE_IDS.tasksAndBugs}`,
    `view: ${TASKS_VIEWS.kanban}`,
    'height: 360',
    '```',
    '',
    '### Pipeline',
    '',
    'Keep roles, hackathons, and flagship builds moving forward: [[OC Global Technology — QA & Full-Stack Engineering]], [[Local-First AI Workspace Hackathon]], and [[Nodus Personal Engineering OS]].',
    '',
    '```nodus-view',
    `database: ${STARTER_DATABASE_IDS.pipeline}`,
    `view: ${PIPELINE_VIEWS.board}`,
    'height: 320',
    '```',
    '',
    '### Training Log',
    '',
    'Log runs, strength workouts, and recovery sessions on a calendar: [[Morning 5km Tempo Run]], [[Upper Body Strength Session]], and [[Active Mobility & Recovery]].',
    '',
    '```nodus-view',
    `database: ${STARTER_DATABASE_IDS.trainingLog}`,
    `view: ${TRAINING_VIEWS.calendar}`,
    'height: 360',
    '```',
    '',
  ].join('\n');
}

function buildDailyBody(todayDate: string): string {
  return [
    `# Daily Log ${todayDate}`,
    '',
    '## Focus Today',
    '',
    '- [ ] Review active tasks and priorities',
    '',
    '## Dev / QA Log',
    '',
    '- ',
    '',
    '## Notes',
    '',
    '- ',
    '',
  ].join('\n');
}

async function ensureDailyNoteWithVault(
  vault: FileSystemVault,
  todayDate: string,
): Promise<{ path: string; noteId: string; created: boolean }> {
  assertValidDate(todayDate);
  const targetPath = `notes/daily/${todayDate}.md`;
  const existingNotes = await vault.listNoteDetails();
  const existing = existingNotes.find((note) => note.path.toLowerCase() === targetPath.toLowerCase());
  if (existing) {
    return { path: existing.path, noteId: existing.id, created: false };
  }

  const noteId = randomUUID();
  const note = createNote({
    id: noteId,
    title: `Daily Log ${todayDate}`,
    path: targetPath,
    body: buildDailyBody(todayDate),
    now: currentTimestamp(),
    tags: ['daily'],
  });

  try {
    await vault.createNote(note);
    return { path: targetPath, noteId, created: true };
  } catch (error) {
    if (error instanceof StorageError && error.code === 'CONFLICT') {
      const refreshed = (await vault.listNoteDetails()).find(
        (candidate) => candidate.path.toLowerCase() === targetPath.toLowerCase(),
      );
      if (refreshed) {
        return { path: refreshed.path, noteId: refreshed.id, created: false };
      }
    }
    throw error;
  }
}

export async function ensureDailyNote(
  vaultRoot: string,
  todayDate = formatTodayDate(),
): Promise<{ path: string; noteId: string; created: boolean }> {
  assertValidDate(todayDate);
  const vault = await FileSystemVault.open(vaultRoot);
  try {
    return await ensureDailyNoteWithVault(vault, todayDate);
  } finally {
    vault.dispose();
  }
}

function formatCaptureTime(date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function appendDailyBodyEntry(body: string, entryText: string, timeLabel?: string): string {
  const cleaned = entryText.replace(/\r\n?/g, '\n').trim();
  if (cleaned === '') {
    throw new Error('Quick capture text must be non-empty.');
  }
  const [firstLine, ...restLines] = cleaned.split('\n');
  const prefix = timeLabel ? `- ${timeLabel} — ` : '- ';
  const formattedLines = [
    `${prefix}${firstLine}`,
    ...restLines.map((line) => (line.trim() === '' ? '' : `  ${line}`)),
  ];
  const bulletBlock = formattedLines.join('\n');

  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  // Replace a trailing empty template bullet ("- ") rather than leaving a blank item above the new entry.
  if (lines.length > 0 && lines[lines.length - 1]?.trim() === '-') {
    lines.pop();
  }
  if (lines.length > 0 && lines[lines.length - 1] !== '') {
    const last = lines[lines.length - 1] ?? '';
    if (!last.startsWith('- ') && !last.startsWith('* ')) {
      lines.push('');
    }
  }
  lines.push(bulletBlock, '');
  return lines.join('\n');
}

export async function appendToDailyNoteWithVault(
  vault: FileSystemVault,
  entryText: string,
  options?: { todayDate?: string; timeLabel?: string; now?: string },
): Promise<{ noteId: string; path: string; hash: string }> {
  const todayDate = options?.todayDate ?? formatTodayDate();
  assertValidDate(todayDate);
  const ensured = await ensureDailyNoteWithVault(vault, todayDate);
  const current = await vault.readNoteWithHash(ensured.noteId);
  const nextBody = appendDailyBodyEntry(
    current.note.body,
    entryText,
    options?.timeLabel ?? formatCaptureTime(),
  );
  const nextNote: Note = {
    ...current.note,
    body: nextBody,
    updatedAt: options?.now ?? currentTimestamp(),
  };
  await vault.replaceNote(nextNote, { expectedHash: current.hash, expectedPath: current.note.path });
  const updated = await vault.readNoteWithHash(ensured.noteId);
  return {
    noteId: updated.note.id,
    path: updated.note.path,
    hash: updated.hash,
  };
}

export async function appendToDailyNote(
  vaultRoot: string,
  entryText: string,
  options?: { todayDate?: string; timeLabel?: string; now?: string },
): Promise<{ noteId: string; path: string; hash: string }> {
  const vault = await FileSystemVault.open(vaultRoot);
  try {
    return await appendToDailyNoteWithVault(vault, entryText, options);
  } finally {
    vault.dispose();
  }
}

export async function seedStarterWorkspace(
  vaultRoot: string,
  options?: { force?: boolean; todayDate?: string },
): Promise<{ seeded: boolean; databases: string[]; notes: string[]; dailyNoteId: string }> {
  const todayDate = options?.todayDate ?? formatTodayDate();
  assertValidDate(todayDate);
  const force = options?.force === true;

  const vault = await FileSystemVault.open(vaultRoot);
  try {
    const markerPath = join(vault.root, STARTER_MARKER_DIR, STARTER_MARKER_FILE);
    const hasMarker = await pathExists(markerPath);
    const existingNotes = await vault.listNoteDetails();
    const existingDatabases = await vault.listDatabases();
    const existingDaily = existingNotes.find(
      (note) => note.path.toLowerCase() === `notes/daily/${todayDate}.md`,
    );

    if (!force && (hasMarker || existingNotes.length > 0 || existingDatabases.length > 0)) {
      return {
        seeded: false,
        databases: [],
        notes: [],
        dailyNoteId: existingDaily?.id ?? '',
      };
    }

    const existingDbIds = new Set(existingDatabases.map((db) => db.id));
    const starterDatabases = buildStarterDatabases();
    const createdDatabases: string[] = [];
    const schemaMap = new Map<string, DatabaseDefinition>();

    for (const db of starterDatabases) {
      if (existingDbIds.has(db.id)) {
        schemaMap.set(db.id, await vault.readDatabase(db.id));
      } else {
        await vault.createDatabase(db);
        createdDatabases.push(db.id);
        schemaMap.set(db.id, db);
      }
    }

    const existingViews = await vault.listDatabaseViews();
    const existingViewIds = new Set(existingViews.map(({ view }) => view.id));
    for (const view of buildStarterViews()) {
      if (existingViewIds.has(view.id)) continue;
      const targetSchema = schemaMap.get(view.databaseId);
      if (!targetSchema) continue;
      if (diagnoseDatabaseView(view, targetSchema).length > 0) continue;
      await vault.createDatabaseView(view);
    }

    const viewsByDb = new Map<string, string[]>([
      [STARTER_DATABASE_IDS.tasksAndBugs, [TASKS_VIEWS.kanban, TASKS_VIEWS.table]],
      [STARTER_DATABASE_IDS.pipeline, [PIPELINE_VIEWS.board, PIPELINE_VIEWS.calendar]],
      [STARTER_DATABASE_IDS.trainingLog, [TRAINING_VIEWS.calendar, TRAINING_VIEWS.table]],
    ]);
    for (const [databaseId, desiredOrder] of viewsByDb) {
      const order = await vault.readDatabaseViewOrder(databaseId);
      if (order.hash === null && desiredOrder.every((id) => order.viewIds.includes(id)) && order.viewIds.length === desiredOrder.length) {
        await vault.writeDatabaseViewOrder(databaseId, desiredOrder, { expectedHash: null });
      }
    }

    const existingNotePaths = new Set(existingNotes.map((note) => note.path.toLowerCase()));
    const createdNotes: string[] = [];
    const now = currentTimestamp();

    const createStarterNoteIfMissing = async (spec: StarterNoteSpec): Promise<void> => {
      if (existingNotePaths.has(spec.path.toLowerCase())) return;
      const baseNote = createNote({
        id: randomUUID(),
        title: spec.title,
        path: spec.path,
        body: spec.body,
        now,
        tags: spec.tags,
      });
      let noteToCreate: Note = baseNote;
      if (spec.properties.length > 0) {
        const applied = setNotePropertyValuesAtomically(baseNote, schemaMap, spec.properties);
        if (applied.ok) {
          noteToCreate = { ...baseNote, extraFrontmatter: applied.extraFrontmatter };
        }
      }
      await vault.createNote(noteToCreate);
      existingNotePaths.add(spec.path.toLowerCase());
      createdNotes.push(noteToCreate.id);
    };

    for (const entry of buildStarterEntrySpecs(todayDate)) {
      await createStarterNoteIfMissing(entry);
    }

    await createStarterNoteIfMissing({
      path: 'notes/Welcome.md',
      title: 'Welcome',
      tags: ['starter', 'index'],
      body: buildWelcomeBody(todayDate),
      properties: [],
    });

    const daily = await ensureDailyNoteWithVault(vault, todayDate);
    if (daily.created) {
      createdNotes.push(daily.noteId);
    }

    await writeFileAtomic(
      markerPath,
      `${JSON.stringify({ version: 1, seededAt: now, todayDate }, null, 2)}\n`,
    );

    const seeded = createdDatabases.length > 0 || createdNotes.length > 0 || !hasMarker;
    return {
      seeded,
      databases: createdDatabases,
      notes: createdNotes,
      dailyNoteId: daily.noteId,
    };
  } finally {
    vault.dispose();
  }
}
