import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import LandingPage from '@/LandingPage';
import { api, ApiError } from '@/api';
import { createLocalApiMiddleware, type LocalApiMiddleware } from '../src/ui-server/api.js';

describe('LandingPage online/offline CTA safety', () => {
  it('does not link to /app when rendered without a local Nodus server', () => {
    const packageVersion = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ).version as string;
    const html = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(LandingPage)),
    );

    expect(html).not.toContain('href="/app"');
    expect(html).not.toContain('Open workspace');
    expect(html).not.toContain('Open your workspace');
    expect(html).toContain('href="#download"');
    expect(html).toContain('href="#download-cli"');
    expect(html).toContain('https://github.com/apiz23/nodus/releases');
    expect(html).toContain('Get Nodus');
    expect(html).toContain('Download desktop app');
    expect(html).toContain('Run via CLI');
    expect(html).toContain('npx @apiz23/nodus ./my-vault --create');
    expect(html).toContain(`v${packageVersion}`);
  });
});

describe('Local API health and static SPA fallback handling', () => {
  let server: Server | undefined;
  let middleware: LocalApiMiddleware | undefined;
  let root: string | undefined;

  afterEach(async () => {
    vi.unstubAllGlobals();
    await middleware?.dispose();
    middleware = undefined;
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it('serves GET /api/health without requiring vault initialization', async () => {
    root = await mkdtemp(join(tmpdir(), 'nodus-health-test-'));
    middleware = createLocalApiMiddleware({
      vaultPath: join(root, 'uncreated-vault'),
      interactiveStartup: true,
      autoSeedStarter: false,
    });
    server = createServer((req, res) => middleware!(req, res, () => { res.statusCode = 404; res.end(); }));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port');

    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('throws LOCAL_API_UNAVAILABLE instead of returning undefined when an SPA fallback returns HTML', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><html><body>SPA</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })));

    await expect(api.status()).rejects.toMatchObject({
      name: 'ApiError',
      code: 'LOCAL_API_UNAVAILABLE',
    } satisfies Partial<ApiError>);
  });
});
