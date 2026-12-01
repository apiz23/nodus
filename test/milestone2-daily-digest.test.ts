import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNote } from '../src/domain/note.js';
import { setNotePropertyValuesAtomically } from '../src/database/note-properties.js';
import {
  STARTER_DATABASE_IDS,
  appendDailyBodyEntry,
  appendToDailyNote,
  compileWeeklyDigest,
  extractDailyDigestLines,
  getWorkWeekRange,
  seedStarterWorkspace,
} from '../src/storage/index.js';
import type { WeeklyDigestResult } from '../src/storage/index.js';
import { FileSystemVault } from '../src/storage/fs/vault.js';
import { createLocalApiMiddleware, type LocalApiOptions } from '../src/ui-server/api.js';
import type { UiNote } from '../src/ui-server/dto.js';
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

describe('Milestone 2: quick-append & weekly digest', () => {
  it('computes Monday–Friday work week bounds without timezone drift', () => {
    const wed = getWorkWeekRange('2026-12-02');
    expect(wed.monday).toBe('2026-11-30');
    expect(wed.friday).toBe('2026-12-04');
    expect(wed.dates).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);

    const sun = getWorkWeekRange('2026-12-06');
    expect(sun.monday).toBe('2026-11-30');
    expect(sun.friday).toBe('2026-12-04');
  });

  it('replaces trailing template bullet and formats quick-append entries cleanly', () => {
    const initial = [
      '# Daily Log 2026-12-01',
      '',
      '## Notes',
      '',
      '- ',
      '',
    ].join('\n');

    const first = appendDailyBodyEntry(initial, 'Verified Milestone 2 CLI routing', '09:15');
    expect(first).toContain('## Notes\n\n- 09:15 — Verified Milestone 2 CLI routing\n');
    expect(first).not.toContain('\n- \n');

    const second = appendDailyBodyEntry(first, 'Fixed weekly digest sort', '10:05');
    expect(second).toContain('- 09:15 — Verified Milestone 2 CLI routing\n- 10:05 — Fixed weekly digest sort\n');
  });

  it('appends via POST /api/daily/append and compiles Mon–Fri logs + completed tasks via GET /api/daily/digest', async () => {
    await withTempDir(async (root) => {
      const vaultRoot = join(root, 'vault');
      await seedStarterWorkspace(vaultRoot, { todayDate: '2026-12-01' });

      await appendToDailyNote(vaultRoot, 'Investigated FTS5 ranking', {
        todayDate: '2026-11-30',
        timeLabel: '09:00',
        now: '2026-11-30T09:00:00Z',
      });
      await appendToDailyNote(vaultRoot, 'Shipped quick capture dialog', {
        todayDate: '2026-12-01',
        timeLabel: '14:30',
        now: '2026-12-01T14:30:00Z',
      });
      // Saturday entry should stay outside the Mon–Fri digest.
      await appendToDailyNote(vaultRoot, 'Weekend idea scratch', {
        todayDate: '2026-12-05',
        timeLabel: '11:00',
        now: '2026-12-05T11:00:00Z',
      });

      const vault = await FileSystemVault.open(vaultRoot);
      try {
        const db = await vault.readDatabase(STARTER_DATABASE_IDS.tasksAndBugs);
        const schemas = new Map([[db.id, db]]);
        const completedNote = createNote({
          id: '99999999-9999-4999-8999-999999999901',
          title: 'Finish Weekly Digest Compiler',
          path: 'notes/Projects/Nodus MVP/Finish Weekly Digest Compiler.md',
          body: '# Finish Weekly Digest Compiler\n',
          now: '2026-12-01T15:00:00Z',
        });
        const statusProp = db.properties.find((prop) => prop.name === 'Status')!;
        const doneOption = statusProp.options!.find((option) => option.name === 'Done')!;
        const dueProp = db.properties.find((prop) => prop.type === 'date')!;
        const projectProp = db.properties.find((prop) => prop.name === 'Project')!;
        const nodusOption = projectProp.options!.find((option) => option.name === 'Nodus MVP')!;
        const applied = setNotePropertyValuesAtomically(completedNote, schemas, [
          { databaseId: db.id, propertyId: statusProp.id, value: doneOption.id, confirmCreate: true },
          { databaseId: db.id, propertyId: dueProp.id, value: '2026-12-01', confirmCreate: true },
          { databaseId: db.id, propertyId: projectProp.id, value: nodusOption.id, confirmCreate: true },
        ]);
        if (!applied.ok) throw new Error(`Failed to set properties: ${JSON.stringify(applied)}`);
        await vault.createNote({ ...completedNote, extraFrontmatter: applied.extraFrontmatter });
      } finally {
        vault.dispose();
      }

      const apiServer = await startApi(vaultRoot, { interactiveStartup: false });
      try {
        const appendRes = await fetch(`${apiServer.base}/api/daily/append`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: 'Reviewed Playwright test coverage',
            todayDate: '2026-12-02',
            timeLabel: '16:45',
          }),
        });
        expect(appendRes.status).toBe(200);
        const appendedBody = (await appendRes.json()) as { note: UiNote };
        expect(appendedBody.note.path).toBe('notes/daily/2026-12-02.md');
        expect(appendedBody.note.body).toContain('- 16:45 — Reviewed Playwright test coverage');

        const badAppend = await fetch(`${apiServer.base}/api/daily/append`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '   ' }),
        });
        expect(badAppend.status).toBe(400);

        const digestRes = await fetch(`${apiServer.base}/api/daily/digest?date=2026-12-02`);
        expect(digestRes.status).toBe(200);
        const digest = (await digestRes.json()) as WeeklyDigestResult;

        expect(digest.weekStart).toBe('2026-11-30');
        expect(digest.weekEnd).toBe('2026-12-04');
        expect(digest.dailyEntries.map((entry) => entry.date)).toEqual([
          '2026-11-30',
          '2026-12-01',
          '2026-12-02',
        ]);
        expect(digest.markdown).toContain('Investigated FTS5 ranking');
        expect(digest.markdown).toContain('Shipped quick capture dialog');
        expect(digest.markdown).toContain('Reviewed Playwright test coverage');
        expect(digest.markdown).not.toContain('Weekend idea scratch');
        expect(digest.completedTasks.some((task) => task.title === 'Finish Weekly Digest Compiler')).toBe(true);
        expect(digest.markdown).toContain('[Nodus MVP] [[Finish Weekly Digest Compiler]]');

        const scoped = await compileWeeklyDigest(vaultRoot, {
          referenceDate: '2026-12-02',
          project: 'Nodus MVP',
        });
        expect(scoped.completedTasks.every((task) => task.project === 'Nodus MVP')).toBe(true);
        expect(scoped.completedTasks.some((task) => task.title === 'Finish Weekly Digest Compiler')).toBe(true);
      } finally {
        await stopApi(apiServer);
      }
    });
  });

  it('drops empty sections when extracting daily digest lines', () => {
    const body = [
      '# Daily Log 2026-12-01',
      '',
      '## Focus Today',
      '',
      '- [x] Merged refactor',
      '',
      '## Dev / QA Log',
      '',
      '- ',
      '',
      '## Notes',
      '',
      '- Captured edge case',
    ].join('\n');

    expect(extractDailyDigestLines(body)).toEqual([
      '**Focus Today**',
      '- [x] Merged refactor',
      '**Notes**',
      '- Captured edge case',
    ]);
  });
});
