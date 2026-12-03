import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalApiMiddleware, type LocalApiMiddleware } from '../src/ui-server/api.js';

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: ParsedSseEvent[]) => boolean,
  timeoutMs = 5_000,
): Promise<ParsedSseEvent[]> {
  const decoder = new TextDecoder();
  let buffer = '';
  const events: ParsedSseEvent[] = [];
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now());
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for SSE event')), remaining)),
    ]);
    if (result.done) break;
    buffer += decoder.decode(result.value, { stream: true });
    let separatorIndex = buffer.indexOf('\n\n');
    while (separatorIndex !== -1) {
      const block = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      separatorIndex = buffer.indexOf('\n\n');

      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) {
        events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) });
        if (predicate(events)) return events;
      }
    }
  }
  return events;
}

describe('local UI live vault events (/api/events)', () => {
  let server: Server | undefined;
  let middleware: LocalApiMiddleware | undefined;
  let root: string | undefined;

  afterEach(async () => {
    await middleware?.dispose();
    middleware = undefined;
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  async function startServer(vaultPath: string): Promise<string> {
    middleware = createLocalApiMiddleware({ vaultPath, watchSnapshots: true });
    server = createServer((req, res) => middleware!(req, res, () => { res.statusCode = 404; res.end(); }));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port');
    return `http://127.0.0.1:${address.port}`;
  }

  it('streams ready event and broadcasts scoped vault-changed events on disk edits', async () => {
    root = await mkdtemp(join(tmpdir(), 'nodus-live-events-'));
    const vault = join(root, 'vault');
    await mkdir(join(vault, 'notes'), { recursive: true });
    const base = await startServer(vault);

    const controller = new AbortController();
    const res = await fetch(`${base}/api/events`, { signal: controller.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();

    try {
      const initial = await readSseUntil(reader, (events) => events.some((item) => item.event === 'ready'));
      expect(initial[0]?.event).toBe('ready');
      expect((initial[0]?.data as { vaultPath: string | null }).vaultPath).toBe(vault);

      await writeFile(join(vault, 'notes', 'external.md'), '# External note\n', 'utf8');
      await writeFile(join(vault, 'notes', 'report.html'), '<h1>Report</h1>', 'utf8');

      const updates = await readSseUntil(
        reader,
        (events) => {
          const scopes = events
            .filter((item) => item.event === 'vault-changed')
            .flatMap((item) => (item.data as { scopes: string[] }).scopes);
          return scopes.includes('all') || (scopes.includes('notes') && scopes.includes('htmlDocuments'));
        },
        6_000,
      );
      const changed = updates.filter((item) => item.event === 'vault-changed');
      expect(changed.length).toBeGreaterThan(0);
    } finally {
      controller.abort();
      reader.releaseLock();
    }
  });
});
