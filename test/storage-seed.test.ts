import { createServer, type Server } from 'node:http';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diagnoseDatabaseView } from '../src/database/database-view.js';
import { projectNoteProperties } from '../src/database/note-properties.js';
import { isUuidV4 } from '../src/domain/ids.js';
import { createNote } from '../src/domain/note.js';
import { parseNote } from '../src/format/note-format.js';
import { parseWikiLinks, resolveLink } from '../src/links/wikilink.js';
import {
  STARTER_DATABASE_IDS,
  ensureDailyNote,
  formatTodayDate,
  seedStarterWorkspace,
} from '../src/storage/index.js';
import { FileSystemVault } from '../src/storage/fs/vault.js';
import { createLocalApiMiddleware, type LocalApiOptions } from '../src/ui-server/api.js';
import type { UiNote, UiNoteSummary, UiVaultStatus } from '../src/ui-server/dto.js';
import { withTempDir } from './tmp.js';

interface StartedApi {
  server: Server;
  base: string;
  dispose(): Promise<void>;
}

async function startApi(vaultPath: string, options: Partial<LocalApiOptions> = {}): Promise<StartedApi> {
  const middleware = createLocalApiMiddleware({ vaultPath, ...options });
  const server = createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 404;
      res.end('not found');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('No test port');
  return { server, base: `http://127.0.0.1:${address.port}`, dispose: () => middleware.dispose() };
}

async function stopApi(started: StartedApi): Promise<void> {
  started.server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    started.server.close((error) => (error ? reject(error) : resolve()));
  });
  await started.dispose();
}

async function json<T>(
  base: string,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${base}${path}`, {
    method: init?.method ?? 'GET',
    headers: init?.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: response.status, body: (await response.json()) as T };
}

describe('starter workspace seeding and daily notes', () => {
  it('formats YYYY-MM-DD dates consistently', () => {
    expect(formatTodayDate(new Date(2026, 10, 30, 9, 15, 0))).toBe('2026-11-30');
    expect(formatTodayDate(new Date(2026, 0, 5, 23, 59, 59))).toBe('2026-01-05');
  });

  it('creates daily notes idempotently without overwriting existing content', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const today = '2026-11-30';

      const first = await ensureDailyNote(vaultRoot, today);
      expect(first.created).toBe(true);
      expect(first.path).toBe('notes/daily/2026-11-30.md');
      expect(isUuidV4(first.noteId)).toBe(true);

      const raw = await readFile(join(vaultRoot, first.path), 'utf8');
      const parsed = parseNote(raw, first.path);
      expect(parsed.title).toBe('Daily Log 2026-11-30');
      expect(parsed.tags).toEqual(['daily']);
      expect(parsed.body).toContain('## Focus Today');
      expect(parsed.body).toContain('## Dev / QA Log');
      expect(parsed.body).toContain('## Notes');

      const vault = await FileSystemVault.open(vaultRoot);
      try {
        const health = await vault.checkHealth();
        expect(health.issues).toEqual([]);
      } finally {
        vault.dispose();
      }

      const customMarker = '\nCustom log entry that must survive.\n';
      await writeFile(join(vaultRoot, first.path), `${raw}${customMarker}`, 'utf8');

      const second = await ensureDailyNote(vaultRoot, today);
      expect(second.created).toBe(false);
      expect(second.noteId).toBe(first.noteId);
      expect(await readFile(join(vaultRoot, first.path), 'utf8')).toContain(customMarker);
    });
  });

  it('seeds a healthy starter workspace with valid databases, views, properties, links, and marker', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const today = '2026-11-30';

      const result = await seedStarterWorkspace(vaultRoot, { todayDate: today });
      expect(result.seeded).toBe(true);
      expect(result.databases).toEqual([
        STARTER_DATABASE_IDS.tasksAndBugs,
        STARTER_DATABASE_IDS.pipeline,
        STARTER_DATABASE_IDS.trainingLog,
      ]);
      expect(result.notes).toHaveLength(19);
      expect(isUuidV4(result.dailyNoteId)).toBe(true);
      expect(result.notes).toContain(result.dailyNoteId);

      const markerStat = await stat(join(vaultRoot, '.nodus', '.starter-seeded'));
      expect(markerStat.isFile()).toBe(true);

      const vault = await FileSystemVault.open(vaultRoot);
      try {
        const health = await vault.checkHealth();
        expect(health.issues).toEqual([]);
        expect(health.databases).toHaveLength(3);
        expect(health.databaseViews).toHaveLength(6);
        expect(health.notes).toHaveLength(19);

        const schemas = new Map<string, Awaited<ReturnType<FileSystemVault['readDatabase']>>>();
        for (const dbSummary of health.databases) {
          schemas.set(dbSummary.id, await vault.readDatabase(dbSummary.id));
        }
        const tasksDb = schemas.get(STARTER_DATABASE_IDS.tasksAndBugs)!;
        const projectProp = tasksDb.properties.find((prop) => prop.name === 'Project');
        expect(projectProp?.type).toBe('select');
        expect(projectProp?.options?.map((opt) => opt.name)).toEqual([
          'Nodus MVP',
          'Work & Internship Log',
          'Personal',
        ]);
        const nodusMvpOptionId = projectProp!.options!.find((opt) => opt.name === 'Nodus MVP')!.id;
        const workLogOptionId = projectProp!.options!.find((opt) => opt.name === 'Work & Internship Log')!.id;

        for (const { view } of health.databaseViews) {
          expect(diagnoseDatabaseView(view, schemas.get(view.databaseId))).toEqual([]);
          if (view.databaseId === STARTER_DATABASE_IDS.tasksAndBugs) {
            expect(view.visiblePropertyIds).toContain(projectProp!.id);
          }
        }

        const allNotes = await vault.listNoteDetails();
        const byPath = new Map(allNotes.map((note) => [note.path, note]));
        expect(byPath.has('notes/Projects/Nodus MVP/Brief.md')).toBe(true);
        expect(byPath.has('notes/Projects/Nodus MVP/Architecture.md')).toBe(true);
        expect(byPath.has('notes/Projects/Nodus MVP/BYO-Supabase-Sync.md')).toBe(true);
        expect(byPath.has('notes/Projects/Work & Internship Log/Brief.md')).toBe(true);
        expect(byPath.has('notes/Projects/Work & Internship Log/QA-Bug-Report.md')).toBe(true);
        expect(byPath.has(`notes/daily/${today}.md`)).toBe(true);

        let nodusMvpRows = 0;
        let workLogRows = 0;
        for (const note of allNotes) {
          const projection = projectNoteProperties(note, schemas);
          expect(projection.issues).toEqual([]);
          const taskRow = projection.rows.find((row) => row.databaseId === STARTER_DATABASE_IDS.tasksAndBugs);
          if (taskRow?.values[projectProp!.id] === nodusMvpOptionId) nodusMvpRows += 1;
          if (taskRow?.values[projectProp!.id] === workLogOptionId) workLogRows += 1;
        }
        expect(nodusMvpRows).toBe(4);
        expect(workLogRows).toBe(2);

        for (const hubDocPath of [
          'notes/Welcome.md',
          'notes/Projects/Nodus MVP/Brief.md',
          'notes/Projects/Work & Internship Log/Brief.md',
          'notes/Projects/Work & Internship Log/QA-Bug-Report.md',
        ]) {
          const doc = byPath.get(hubDocPath)!;
          for (const link of parseWikiLinks(doc.body)) {
            expect(resolveLink(link.target, allNotes).status).toBe('resolved');
          }
        }

        const welcome = byPath.get('notes/Welcome.md')!;
        expect(parseWikiLinks(welcome.body).length).toBeGreaterThanOrEqual(13);
        expect(welcome.body).toContain(`database: ${STARTER_DATABASE_IDS.tasksAndBugs}`);
        expect(welcome.body).toContain(`database: ${STARTER_DATABASE_IDS.pipeline}`);
        expect(welcome.body).toContain(`database: ${STARTER_DATABASE_IDS.trainingLog}`);
      } finally {
        vault.dispose();
      }

      const second = await seedStarterWorkspace(vaultRoot, { todayDate: today });
      expect(second.seeded).toBe(false);
      expect(second.databases).toEqual([]);
      expect(second.notes).toEqual([]);
      expect(second.dailyNoteId).toBe(result.dailyNoteId);
    });
  });

  it('skips non-empty vaults unless force is true, without clobbering existing notes', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const vault = await FileSystemVault.open(vaultRoot);
      const userNoteId = '99999999-9999-4999-8999-999999999999';
      try {
        await vault.createNote(
          createNote({
            id: userNoteId,
            title: 'User Note',
            path: 'notes/user-note.md',
            body: '# User Note\n\nKeep me intact.\n',
            now: '2026-11-30T08:00:00Z',
          }),
        );
      } finally {
        vault.dispose();
      }

      const skipped = await seedStarterWorkspace(vaultRoot, { todayDate: '2026-11-30' });
      expect(skipped).toEqual({
        seeded: false,
        databases: [],
        notes: [],
        dailyNoteId: '',
      });

      const forced = await seedStarterWorkspace(vaultRoot, { force: true, todayDate: '2026-11-30' });
      expect(forced.seeded).toBe(true);
      expect(forced.databases).toHaveLength(3);
      expect(forced.notes).toHaveLength(19);

      const reopened = await FileSystemVault.open(vaultRoot);
      try {
        const userNote = await reopened.readNote(userNoteId);
        expect(userNote.body).toContain('Keep me intact.');
        expect((await reopened.checkHealth()).issues).toEqual([]);
      } finally {
        reopened.dispose();
      }
    });
  });

  it('does not auto-seed when interactiveStartup is false and supports POST /api/starter and POST /api/daily/today', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const started = await startApi(vaultRoot, { interactiveStartup: false });
      try {
        const initialStatus = await json<UiVaultStatus>(started.base, '/api/status');
        expect(initialStatus.status).toBe(200);
        expect(initialStatus.body.counts.notes).toBe(0);
        expect(initialStatus.body.counts.databases).toBe(0);

        const initialNotes = await json<{ notes: UiNoteSummary[] }>(started.base, '/api/notes');
        expect(initialNotes.body.notes).toEqual([]);

        const seeded = await json<{ seeded: boolean; databases: string[]; notes: string[]; dailyNoteId: string }>(
          started.base,
          '/api/starter',
          { method: 'POST' },
        );
        expect(seeded.status).toBe(200);
        expect(seeded.body.seeded).toBe(true);
        expect(seeded.body.databases).toHaveLength(3);
        expect(seeded.body.notes).toHaveLength(19);

        const notesAfter = await json<{ notes: UiNoteSummary[] }>(started.base, '/api/notes');
        expect(notesAfter.body.notes).toHaveLength(19);

        const daily = await json<{ note: UiNote }>(started.base, '/api/daily/today', { method: 'POST' });
        expect(daily.status).toBe(200);
        expect(daily.body.note.path).toBe(`notes/daily/${formatTodayDate()}.md`);
        expect(daily.body.note.tags).toEqual(['daily']);
      } finally {
        await stopApi(started);
      }
    });
  });

  it('creates today daily note via POST /api/daily/today on empty non-interactive vault without full seed', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      const started = await startApi(vaultRoot);
      try {
        const first = await json<{ note: UiNote }>(started.base, '/api/daily/today', { method: 'POST' });
        expect(first.status).toBe(200);
        expect(first.body.note.path).toBe(`notes/daily/${formatTodayDate()}.md`);

        const notes = await json<{ notes: UiNoteSummary[] }>(started.base, '/api/notes');
        expect(notes.body.notes).toHaveLength(1);

        const second = await json<{ note: UiNote }>(started.base, '/api/daily/today', { method: 'POST' });
        expect(second.status).toBe(200);
        expect(second.body.note.id).toBe(first.body.note.id);
      } finally {
        await stopApi(started);
      }
    });
  });

  it('auto-seeds once on GET /api/status or GET /api/notes only when interactiveStartup is true and vault is empty', async () => {
    await withTempDir(async (root) => {
      const emptyVault = join(root, 'empty-vault');
      await mkdir(emptyVault, { recursive: true });
      const preferencesPath = join(root, 'prefs-empty.json');
      const started = await startApi(emptyVault, {
        interactiveStartup: true,
        configuredVaultPath: emptyVault,
        defaultVaultPath: emptyVault,
        preferencesPath,
      });
      try {
        const status = await json<UiVaultStatus>(started.base, '/api/status');
        expect(status.status).toBe(200);
        expect(status.body.counts.databases).toBe(3);
        expect(status.body.counts.notes).toBe(19);
        expect(status.body.counts.issues).toBe(0);

        const notes = await json<{ notes: UiNoteSummary[] }>(started.base, '/api/notes');
        expect(notes.body.notes).toHaveLength(19);
      } finally {
        await stopApi(started);
      }

      const existingVault = join(root, 'existing-vault');
      const vault = await FileSystemVault.open(existingVault);
      try {
        await vault.createNote(
          createNote({
            id: '88888888-8888-4888-8888-888888888888',
            title: 'Existing',
            path: 'notes/existing.md',
            body: 'Existing content\n',
            now: '2026-11-30T08:00:00Z',
          }),
        );
      } finally {
        vault.dispose();
      }
      const existingStarted = await startApi(existingVault, {
        interactiveStartup: true,
        configuredVaultPath: existingVault,
        defaultVaultPath: existingVault,
        preferencesPath: join(root, 'prefs-existing.json'),
      });
      try {
        const status = await json<UiVaultStatus>(existingStarted.base, '/api/status');
        expect(status.status).toBe(200);
        expect(status.body.counts.notes).toBe(1);
        expect(status.body.counts.databases).toBe(0);
      } finally {
        await stopApi(existingStarted);
      }
    });
  });
});
