import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalApiMiddleware } from '../src/ui-server/api.js';

describe('local HTML document viewer API', () => {
  let server: Server | undefined;
  let root: string | undefined;

  afterEach(async () => {
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  async function startServer(vaultPath: string): Promise<string> {
    const middleware = createLocalApiMiddleware({ vaultPath });
    server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port');
    return `http://127.0.0.1:${address.port}`;
  }

  it('lists and serves standalone HTML documents with sandboxed CSP headers', async () => {
    root = await mkdtemp(join(tmpdir(), 'nodus-html-docs-'));
    const vault = join(root, 'vault');
    await mkdir(join(vault, 'notes', 'Demo Workspace'), { recursive: true });
    await mkdir(join(vault, 'attachments'), { recursive: true });

    const html = '<!doctype html><html><head><title>Stack</title></head><body><h1>Relay Desk</h1></body></html>';
    await writeFile(join(vault, 'notes', 'Demo Workspace', 'architecture-overview.html'), html, 'utf8');
    await writeFile(join(vault, 'notes', 'Demo Workspace', 'note.md'), '# Regular note\n', 'utf8');
    await writeFile(join(vault, '.hidden.html'), '<p>hidden</p>', 'utf8');
    await writeFile(join(vault, 'attachments', 'ignored.html'), '<p>ignored</p>', 'utf8');
    await mkdir(join(vault, 'node_modules', 'some-package'), { recursive: true });
    await writeFile(join(vault, 'node_modules', 'some-package', 'vendor.html'), '<p>vendor</p>', 'utf8');

    const base = await startServer(vault);

    const listRes = await fetch(`${base}/api/html-documents`);
    expect(listRes.status).toBe(200);
    const { documents } = await listRes.json() as {
      documents: Array<{ id: string; path: string; name: string; size: number }>;
    };
    expect(documents).toHaveLength(1);
    expect(documents[0]?.path).toBe('notes/Demo Workspace/architecture-overview.html');
    expect(documents[0]?.name).toBe('architecture-overview.html');

    const contentRes = await fetch(
      `${base}/api/html-documents/content?path=${encodeURIComponent('notes/Demo Workspace/architecture-overview.html')}`,
    );
    expect(contentRes.status).toBe(200);
    expect(contentRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(contentRes.headers.get('content-disposition')).toContain('inline');
    expect(contentRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(contentRes.headers.get('content-security-policy')).toContain('sandbox');
    expect(await contentRes.text()).toBe(html);
  });

  it('rejects traversal, non-HTML files, hidden paths, and symlinks', async () => {
    root = await mkdtemp(join(tmpdir(), 'nodus-html-docs-'));
    const vault = join(root, 'vault');
    await mkdir(join(vault, 'notes'), { recursive: true });

    const outside = join(root, 'outside.html');
    await writeFile(outside, '<h1>Outside</h1>', 'utf8');
    await symlink(outside, join(vault, 'notes', 'linked.html'));
    await writeFile(join(vault, 'notes', 'note.md'), '# Note\n', 'utf8');

    const base = await startServer(vault);

    const listRes = await fetch(`${base}/api/html-documents`);
    const { documents } = await listRes.json() as { documents: unknown[] };
    expect(documents).toHaveLength(0);

    expect((await fetch(`${base}/api/html-documents/content?path=${encodeURIComponent('../outside.html')}`)).status).toBe(400);
    expect((await fetch(`${base}/api/html-documents/content?path=${encodeURIComponent('notes/note.md')}`)).status).toBe(400);
    expect((await fetch(`${base}/api/html-documents/content?path=${encodeURIComponent('.secret.html')}`)).status).toBe(400);
    expect((await fetch(`${base}/api/html-documents/content?path=${encodeURIComponent('notes/linked.html')}`)).status).toBe(400);
    expect((await fetch(`${base}/api/html-documents/content?path=${encodeURIComponent('notes/missing.html')}`)).status).toBe(404);
  });
});
