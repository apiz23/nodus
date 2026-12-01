import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatAutoId, nextAutoIdValue } from '../src/database/auto-id.js';
import { parseDatabase, serializeDatabase } from '../src/database/schema.js';
import type { Note } from '../src/domain/note.js';
import { createLocalApiMiddleware } from '../src/ui-server/api.js';

const tempDirs: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('database auto-id properties', () => {
  it('validates and round-trips autoId configuration on text properties only', () => {
    const schema = parseDatabase(JSON.stringify({
      format: 'nodus-database',
      version: 1,
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Bug Tracker',
      properties: [
        { id: 'd0000001-0000-4000-8000-000000000001', name: 'Bug ID', type: 'text', autoId: { prefix: 'BUG-', padLength: 3 } },
      ],
    }));
    const serialized = serializeDatabase(schema);
    expect(parseDatabase(serialized).properties[0]?.autoId).toEqual({ prefix: 'BUG-', padLength: 3 });

    expect(() => parseDatabase(JSON.stringify({
      format: 'nodus-database',
      version: 1,
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Invalid',
      properties: [
        { id: 'd0000001-0000-4000-8000-000000000001', name: 'Score', type: 'number', autoId: { prefix: 'SC-' } },
      ],
    }))).toThrow(/requires a text property/);
  });

  it('computes the next monotonic ID from existing rows', () => {
    expect(formatAutoId({ prefix: 'OZ-', padLength: 3 }, 7)).toBe('OZ-007');
    const dbId = '33333333-3333-4333-8333-333333333333';
    const prop = { id: 'p1', type: 'text' as const, autoId: { prefix: 'BUG-', padLength: 3 } };
    const notes: Note[] = [
      {
        id: 'n1', title: 'First', path: 'n1.md', createdAt: '', updatedAt: '', aliases: [], tags: [], body: '',
        extraFrontmatter: { nodus_data: { format: 'nodus-note-properties', version: 1, databases: { [dbId]: { p1: 'BUG-004' } } } },
      },
      {
        id: 'n2', title: 'Second', path: 'n2.md', createdAt: '', updatedAt: '', aliases: [], tags: [], body: '',
        extraFrontmatter: { nodus_data: { format: 'nodus-note-properties', version: 1, databases: { [dbId]: { p1: 'BUG-012' } } } },
      },
    ];
    expect(nextAutoIdValue(notes, dbId, prop)).toBe('BUG-013');
    expect(nextAutoIdValue([], dbId, prop)).toBe('BUG-001');
  });

  it('auto-populates autoId when a note joins a database through HTTP API', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nodus-autoid-'));
    tempDirs.push(root);
    const middleware = createLocalApiMiddleware({ vaultPath: join(root, 'vault') });
    const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing server port');
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const dbId = '33333333-3333-4333-8333-333333333333';
      const propId = 'd0000001-0000-4000-8000-000000000001';
      const createDb = await fetch(`${base}/api/databases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          database: {
            id: dbId,
            name: 'Issues',
            properties: [{ id: propId, name: 'Bug ID', type: 'text', autoId: { prefix: 'BUG-', padLength: 3 } }],
          },
        }),
      });
      expect(createDb.status).toBe(201);

      const n1Res = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Alpha bug' }) });
      const { note: n1 } = await n1Res.json() as { note: { id: string; contentHash: string } };
      const add1 = await fetch(`${base}/api/databases/${dbId}/rows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noteId: n1.id, baseHash: n1.contentHash, confirmCreate: true }),
      });
      expect(add1.status).toBe(200);
      const after1 = await add1.json() as { rows: Array<{ databaseId: string; values: Record<string, unknown> }> };
      expect(after1.rows.find((r) => r.databaseId === dbId)?.values[propId]).toBe('BUG-001');

      const n2Res = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Beta bug' }) });
      const { note: n2 } = await n2Res.json() as { note: { id: string; contentHash: string } };
      const add2 = await fetch(`${base}/api/databases/${dbId}/rows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noteId: n2.id, baseHash: n2.contentHash, confirmCreate: true }),
      });
      expect(add2.status).toBe(200);
      const after2 = await add2.json() as { rows: Array<{ databaseId: string; values: Record<string, unknown> }> };
      expect(after2.rows.find((r) => r.databaseId === dbId)?.values[propId]).toBe('BUG-002');
    } finally {
      await middleware.dispose();
    }
  });
});
