import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FileSystemVault,
  createNote,
  type DatabaseDefinition,
} from '../src/index.js';
import {
  DEFAULT_PROTOCOL_VERSION,
  JSON_RPC_ERRORS,
  McpProtocolDispatcher,
  createNodusMcpHandlers,
  parseMcpCliArgs,
  startNodusMcpServer,
  type JsonRpcResponse,
} from '../src/mcp/index.js';

const tempDirs: string[] = [];

async function makeTempVault(): Promise<{ dir: string; vault: FileSystemVault }> {
  const dir = await mkdtemp(join(tmpdir(), 'nodus-mcp-test-'));
  tempDirs.push(dir);
  const vault = await FileSystemVault.open(dir);
  return { dir, vault };
}

function parseToolPayload(response: JsonRpcResponse | null): { isError: boolean; data: Record<string, unknown> } {
  expect(response).not.toBeNull();
  expect(response!.error).toBeUndefined();
  const result = response!.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  expect(Array.isArray(result.content)).toBe(true);
  expect(result.content.length).toBeGreaterThan(0);
  return {
    isError: result.isError === true,
    data: JSON.parse(result.content[0]!.text) as Record<string, unknown>,
  };
}

const DB_ID = '11111111-1111-4111-8111-111111111111';
const NOTE_A_ID = '22222222-2222-4222-8222-222222222222';
const NOTE_B_ID = '33333333-3333-4333-8333-333333333333';
const PROP_STATUS_ID = '44444444-4444-4444-8444-444444444441';
const PROP_POINTS_ID = '44444444-4444-4444-8444-444444444442';
const PROP_DUE_ID = '44444444-4444-4444-8444-444444444443';
const OPT_TODO_ID = '55555555-5555-4555-8555-555555555551';
const OPT_DOING_ID = '55555555-5555-4555-8555-555555555552';
const OPT_DONE_ID = '55555555-5555-4555-8555-555555555553';

const SAMPLE_DB: DatabaseDefinition = {
  id: DB_ID,
  name: 'Project Tasks',
  properties: [
    {
      id: PROP_STATUS_ID,
      name: 'Status',
      type: 'select',
      options: [
        { id: OPT_TODO_ID, name: 'Todo' },
        { id: OPT_DOING_ID, name: 'Doing' },
        { id: OPT_DONE_ID, name: 'Done' },
      ],
    },
    { id: PROP_POINTS_ID, name: 'Points', type: 'number' },
    { id: PROP_DUE_ID, name: 'Due Date', type: 'date' },
  ],
};

async function seedSampleVault(vault: FileSystemVault): Promise<void> {
  await vault.createDatabase(SAMPLE_DB);

  await vault.createNote(
    createNote({
      id: NOTE_A_ID,
      title: 'Architecture Plan',
      path: 'notes/projects/architecture.md',
      body: [
        '# Architecture Plan',
        '',
        'Links to [[Launch Checklist]] and [[Missing Spec]].',
        '',
        '## Action Items',
        '- [ ] Write MCP protocol docs [due:2026-12-10] [priority:high]',
        '- [x] Set up local vault tests',
      ].join('\n'),
      now: '2026-12-01T10:00:00Z',
      tags: ['architecture', 'mcp'],
    }),
  );

  await vault.createNote(
    createNote({
      id: NOTE_B_ID,
      title: 'Launch Checklist',
      path: 'notes/projects/launch.md',
      body: [
        '# Launch Checklist',
        '',
        'See [[Architecture Plan]] for MCP protocol details.',
        '',
        '- [ ] Smoke test stdio transport [priority:medium]',
      ].join('\n'),
      now: '2026-12-02T10:00:00Z',
      tags: ['launch', 'mcp'],
    }),
  );
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('Nodus MCP protocol & CLI parsing', () => {
  it('parses MCP CLI flags cleanly', () => {
    const defaults = parseMcpCliArgs([], '/tmp/work', undefined);
    expect(defaults).toEqual({
      help: false,
      vaultPath: resolve('/tmp/work', '.'),
      readOnly: false,
      create: false,
    });

    const explicit = parseMcpCliArgs(['--vault', './my-vault', '--read-only', '--create'], '/tmp/work');
    expect(explicit).toEqual({
      help: false,
      vaultPath: resolve('/tmp/work', './my-vault'),
      readOnly: true,
      create: true,
    });

    const envFallback = parseMcpCliArgs(['--read-only'], '/tmp/work', '/data/vault');
    expect(envFallback.vaultPath).toBe(resolve('/tmp/work', '/data/vault'));
    expect(envFallback.readOnly).toBe(true);

    expect(() => parseMcpCliArgs(['--unknown'])).toThrow(/Unknown MCP option/);
    expect(() => parseMcpCliArgs(['--vault'])).toThrow(/Expected a directory path/);
  });

  it('handles initialize, notifications, ping, and JSON-RPC errors', async () => {
    const { vault } = await makeTempVault();
    try {
      const dispatcher = new McpProtocolDispatcher(
        { name: 'nodus', version: '0.1.0' },
        createNodusMcpHandlers(vault),
      );

      const init2025 = await dispatcher.handleMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      });
      expect((init2025?.result as { protocolVersion: string }).protocolVersion).toBe('2025-03-26');

      const initFallback = await dispatcher.handleMessage({
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: { protocolVersion: '1999-01-01' },
      });
      expect((initFallback?.result as { protocolVersion: string }).protocolVersion).toBe(DEFAULT_PROTOCOL_VERSION);

      // Notification returns null (no response)
      const notification = await dispatcher.handleMessage({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      });
      expect(notification).toBeNull();

      const ping = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 3, method: 'ping' });
      expect(ping?.result).toEqual({});

      const unknown = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 4, method: 'does/not/exist' });
      expect(unknown?.error?.code).toBe(JSON_RPC_ERRORS.METHOD_NOT_FOUND);

      const badCall = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: {} });
      expect(badCall?.error?.code).toBe(JSON_RPC_ERRORS.INVALID_PARAMS);
    } finally {
      await vault.dispose();
    }
  });
});

describe('Nodus MCP vault tools (full 14-tool surface)', () => {
  it('supports listing, reading, creating, updating (with optimistic concurrency), and daily append', async () => {
    const { vault } = await makeTempVault();
    try {
      await seedSampleVault(vault);
      let tick = 0;
      const dispatcher = new McpProtocolDispatcher(
        { name: 'nodus', version: '0.1.0' },
        createNodusMcpHandlers(vault, {
          now: () => `2026-12-04T12:00:0${tick++}Z`,
        }),
      );

      // tools/list exposes all 14 tools and zero delete tools
      const listRes = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      const toolNames = ((listRes?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
      expect(toolNames).toHaveLength(14);
      expect(toolNames.some((name) => name.includes('delete'))).toBe(false);

      // list_notes with tag filter
      const notesRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'list_notes', arguments: { tag: '#architecture' } },
        }),
      );
      expect(notesRes.isError).toBe(false);
      expect(notesRes.data.total).toBe(1);

      // create_note
      const createdRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'create_note',
            arguments: {
              title: 'Agent Scratchpad',
              folder: 'notes/agents',
              body: 'Initial research notes.',
              tags: ['agent', 'research'],
            },
          },
        }),
      );
      expect(createdRes.isError).toBe(false);
      expect(createdRes.data.path).toBe('notes/agents/agent-scratchpad.md');
      const createdId = createdRes.data.id as string;
      const initialHash = createdRes.data.contentHash as string;

      // Path traversal is rejected cleanly
      const traversalRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'create_note',
            arguments: { title: 'Escape', path: '../outside.md' },
          },
        }),
      );
      expect(traversalRes.isError).toBe(true);

      // read_note by path
      const readRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'read_note', arguments: { path: 'notes/agents/agent-scratchpad.md' } },
        }),
      );
      expect(readRes.isError).toBe(false);
      expect(readRes.data.id).toBe(createdId);
      expect(readRes.data.contentHash).toBe(initialHash);

      // update_note succeeds with matching hash
      const updateRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'update_note',
            arguments: {
              id: createdId,
              expectedContentHash: initialHash,
              body: 'Updated research notes.',
            },
          },
        }),
      );
      expect(updateRes.isError).toBe(false);
      expect(updateRes.data.contentHash).not.toBe(initialHash);

      // update_note with stale hash fails with STALE_WRITE
      const staleRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'update_note',
            arguments: {
              id: createdId,
              expectedContentHash: initialHash,
              body: 'Should not overwrite.',
            },
          },
        }),
      );
      expect(staleRes.isError).toBe(true);
      expect((staleRes.data.error as { code: string }).code).toBe('STALE_WRITE');

      // append_daily_note creates and appends
      const daily1 = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: {
            name: 'append_daily_note',
            arguments: { text: '- [ ] Review MCP server PR', date: '2026-12-04', timeLabel: '14:30' },
          },
        }),
      );
      expect(daily1.isError).toBe(false);
      expect(daily1.data.path).toBe('notes/daily/2026-12-04.md');

      const dailyRead = await vault.readNote(daily1.data.noteId as string);
      expect(dailyRead.body).toContain('Review MCP server PR');
    } finally {
      await vault.dispose();
    }
  });

  it('supports search_vault, get_note_links, and get_related_notes', async () => {
    const { vault } = await makeTempVault();
    try {
      await seedSampleVault(vault);
      const dispatcher = new McpProtocolDispatcher(
        { name: 'nodus', version: '0.1.0' },
        createNodusMcpHandlers(vault),
      );

      const searchRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'search_vault', arguments: { query: 'MCP protocol' } },
        }),
      );
      expect(searchRes.isError).toBe(false);
      expect((searchRes.data.results as Array<{ id: string }>).length).toBeGreaterThanOrEqual(2);

      const linksRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'get_note_links', arguments: { id: NOTE_A_ID } },
        }),
      );
      expect(linksRes.isError).toBe(false);
      expect((linksRes.data.backlinks as Array<{ sourceId: string }>)[0]?.sourceId).toBe(NOTE_B_ID);
      expect((linksRes.data.unresolved as Array<{ target: string }>)[0]?.target).toBe('Missing Spec');

      const relatedRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'get_related_notes', arguments: { id: NOTE_A_ID, limit: 5 } },
        }),
      );
      expect(relatedRes.isError).toBe(false);
      expect((relatedRes.data.related as Array<{ id: string }>).some((item) => item.id === NOTE_B_ID)).toBe(true);
    } finally {
      await vault.dispose();
    }
  });

  it('supports database schema, row upsert (create + update + validation), and filtered row queries', async () => {
    const { vault } = await makeTempVault();
    try {
      await seedSampleVault(vault);
      const dispatcher = new McpProtocolDispatcher(
        { name: 'nodus', version: '0.1.0' },
        createNodusMcpHandlers(vault),
      );

      const dbsRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_databases', arguments: {} },
        }),
      );
      expect(dbsRes.isError).toBe(false);
      expect(dbsRes.data.total).toBe(1);

      const dbDetail = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'get_database', arguments: { databaseId: DB_ID } },
        }),
      );
      expect(dbDetail.isError).toBe(false);
      expect((dbDetail.data.database as DatabaseDefinition).name).toBe('Project Tasks');

      // Invalid select option should fail WITHOUT leaving an orphan note on disk
      const badRow = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'upsert_database_row',
            arguments: {
              databaseId: DB_ID,
              title: 'Invalid Row',
              properties: { Status: 'nonexistent-option' },
            },
          },
        }),
      );
      expect(badRow.isError).toBe(true);
      expect((badRow.data.error as { code: string }).code).toBe('VALIDATION_FAILED');
      const notesAfterFailure = await vault.listNotes();
      expect(notesAfterFailure.some((n) => n.title === 'Invalid Row')).toBe(false);

      // Valid row creation using property names ("Status", "Points", "Due Date")
      const createdRow = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'upsert_database_row',
            arguments: {
              databaseId: DB_ID,
              title: 'Build MCP Server',
              folder: 'notes/tasks',
              properties: {
                Status: 'doing',
                Points: 5,
                'Due Date': '2026-12-12',
              },
            },
          },
        }),
      );
      expect(createdRow.isError).toBe(false);
      expect(createdRow.data.created).toBe(true);
      expect((createdRow.data.values as Record<string, unknown>)[PROP_STATUS_ID]).toBe(OPT_DOING_ID);
      expect((createdRow.data.values as Record<string, unknown>)[PROP_POINTS_ID]).toBe(5);

      const rowNoteId = createdRow.data.noteId as string;
      const rowHash = createdRow.data.contentHash as string;

      // Update existing row using option name ("Done")
      const updatedRow = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'upsert_database_row',
            arguments: {
              databaseId: DB_ID,
              noteId: rowNoteId,
              expectedContentHash: rowHash,
              properties: { Status: 'Done' },
            },
          },
        }),
      );
      expect(updatedRow.isError).toBe(false);
      expect((updatedRow.data.values as Record<string, unknown>)[PROP_STATUS_ID]).toBe(OPT_DONE_ID);

      // Query filtered rows by option name ("Done")
      const queryRes = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'query_database_rows',
            arguments: { databaseId: DB_ID, filters: { Status: 'Done' } },
          },
        }),
      );
      expect(queryRes.isError).toBe(false);
      expect(queryRes.data.totalRows).toBe(1);
    } finally {
      await vault.dispose();
    }
  });

  it('supports list_tasks and toggle_task with conflict protection', async () => {
    const { vault } = await makeTempVault();
    try {
      await seedSampleVault(vault);
      const dispatcher = new McpProtocolDispatcher(
        { name: 'nodus', version: '0.1.0' },
        createNodusMcpHandlers(vault),
      );

      const openTasks = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_tasks', arguments: { status: 'open', priority: 'high' } },
        }),
      );
      expect(openTasks.isError).toBe(false);
      const tasks = openTasks.data.tasks as Array<{
        id: string;
        noteId: string;
        noteContentHash: string;
        checked: boolean;
      }>;
      expect(tasks).toHaveLength(1);
      const target = tasks[0]!;

      const toggled = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'toggle_task',
            arguments: {
              noteId: target.noteId,
              taskId: target.id,
              expectedContentHash: target.noteContentHash,
              checked: true,
              scheduledDate: '2026-12-08',
            },
          },
        }),
      );
      expect(toggled.isError).toBe(false);
      expect(toggled.data.checked).toBe(true);
      expect(toggled.data.scheduledDate).toBe('2026-12-08');

      // Stale hash rejected
      const stale = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'toggle_task',
            arguments: {
              noteId: target.noteId,
              taskId: target.id,
              expectedContentHash: target.noteContentHash,
              checked: false,
            },
          },
        }),
      );
      expect(stale.isError).toBe(true);
      expect((stale.data.error as { code: string }).code).toBe('STALE_WRITE');
    } finally {
      await vault.dispose();
    }
  });

  it('enforces --read-only mode and exposes MCP resources', async () => {
    const { vault } = await makeTempVault();
    try {
      await seedSampleVault(vault);
      const dispatcher = new McpProtocolDispatcher(
        { name: 'nodus', version: '0.1.0' },
        createNodusMcpHandlers(vault, { readOnly: true }),
      );

      const listRes = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      const tools = (listRes?.result as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }).tools;
      expect(tools).toHaveLength(9);
      expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);

      const blockedWrite = parseToolPayload(
        await dispatcher.handleMessage({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'create_note', arguments: { title: 'Blocked' } },
        }),
      );
      expect(blockedWrite.isError).toBe(true);
      expect((blockedWrite.data.error as { code: string }).code).toBe('READ_ONLY');

      // Resources
      const resourcesList = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
      const uris = ((resourcesList?.result as { resources: Array<{ uri: string }> }).resources).map((r) => r.uri);
      expect(uris).toContain('nodus://vault/overview');
      expect(uris).toContain(`nodus://note/${NOTE_A_ID}`);
      expect(uris).toContain(`nodus://database/${DB_ID}`);

      const overview = await dispatcher.handleMessage({
        jsonrpc: '2.0',
        id: 4,
        method: 'resources/read',
        params: { uri: 'nodus://vault/overview' },
      });
      const overviewJson = JSON.parse(
        ((overview?.result as { contents: Array<{ text: string }> }).contents[0]!).text,
      ) as { readOnly: boolean; counts: { notes: number; databases: number } };
      expect(overviewJson.readOnly).toBe(true);
      expect(overviewJson.counts.notes).toBe(2);
      expect(overviewJson.counts.databases).toBe(1);
    } finally {
      await vault.dispose();
    }
  });
});

describe('Nodus MCP stdio transport & CLI subprocess', () => {
  it('handles fragmented newline-delimited JSON-RPC over in-memory stdio streams', async () => {
    const { dir, vault } = await makeTempVault();
    await seedSampleVault(vault);
    await vault.dispose();

    const input = new PassThrough();
    const output = new PassThrough();
    const stderr = new PassThrough();
    let stdoutText = '';
    output.on('data', (chunk) => {
      stdoutText += chunk.toString('utf8');
    });

    const server = await startNodusMcpServer({
      vaultPath: dir,
      input,
      output,
      stderr,
    });

    const req1 = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const req2 = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_notes', arguments: {} } });

    // Split across chunks to verify line buffering
    input.write(req1.slice(0, 15));
    input.write(`${req1.slice(15)}\n{broken json\n${req2}\n`);
    input.end();

    await server.transport.closed;
    await server.close();

    const lines = stdoutText.trim().split('\n').map((line) => JSON.parse(line) as JsonRpcResponse);
    expect(lines).toHaveLength(3);
    expect(lines[0]?.id).toBe(1);
    expect(lines[1]?.error?.code).toBe(JSON_RPC_ERRORS.PARSE_ERROR);
    expect(lines[2]?.id).toBe(2);
  });

  it('runs `node bin/nodus.mjs mcp --vault <dir>` cleanly end-to-end with zero stdout pollution', async () => {
    const { dir, vault } = await makeTempVault();
    await seedSampleVault(vault);
    await vault.dispose();

    const repoRoot = resolve(import.meta.dirname, '..');
    const cliEntry = join(repoRoot, 'bin/nodus.mjs');

    const child = spawn(process.execPath, [cliEntry, 'mcp', '--vault', dir], {
      cwd: repoRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: {} })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'list', method: 'tools/call', params: { name: 'list_notes', arguments: {} } })}\n`);
    child.stdin.end();

    const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
      child.once('error', rejectExit);
      child.once('close', resolveExit);
    });

    expect(stderr).toBe('');
    expect(exitCode).toBe(0);

    const responses = stdout.trim().split('\n').map((line) => JSON.parse(line) as JsonRpcResponse);
    expect(responses).toHaveLength(2);
    expect(responses[0]?.id).toBe('init');
    expect(responses[1]?.id).toBe('list');
    const payload = parseToolPayload(responses[1]!);
    expect(payload.isError).toBe(false);
    expect(payload.data.total).toBe(2);
  });
});
