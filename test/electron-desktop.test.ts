import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startDesktopServer, type DesktopServerHandle } from '../electron/server.js';

describe('Electron desktop server', () => {
  const handles: DesktopServerHandle[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      const handle = handles.pop();
      if (handle) await handle.stop();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function createFixture() {
    const root = await mkdtemp(join(tmpdir(), 'nodus-electron-test-'));
    tempDirs.push(root);
    const distDir = join(root, 'dist');
    await mkdir(join(distDir, 'assets'), { recursive: true });
    await writeFile(join(distDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>', 'utf8');
    await writeFile(join(distDir, 'assets', 'app.js'), 'console.log("ok");', 'utf8');
    return {
      root,
      distDir,
      defaultVaultPath: join(root, 'default-vault'),
      preferencesPath: join(root, 'preferences.json'),
    };
  }

  it('serves built assets, SPA fallback, local API, and enforces loopback origin', async () => {
    const fixture = await createFixture();
    const pickedVault = join(fixture.root, 'picked-vault');
    await mkdir(pickedVault, { recursive: true });

    const handle = await startDesktopServer({
      distDir: fixture.distDir,
      defaultVaultPath: fixture.defaultVaultPath,
      preferencesPath: fixture.preferencesPath,
      folderPicker: async () => pickedVault,
    });
    handles.push(handle);

    expect(handle.host).toBe('127.0.0.1');
    expect(handle.appUrl).toBe(`${handle.origin}/app`);

    // SPA fallback on /app
    const appRes = await fetch(handle.appUrl);
    expect(appRes.status).toBe(200);
    expect(appRes.headers.get('content-type')).toContain('text/html');
    expect(await appRes.text()).toContain('<div id="root">');

    // Static asset serving
    const assetRes = await fetch(`${handle.origin}/assets/app.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toContain('text/javascript');

    // Foreign Origin header is rejected by API
    const foreignRes = await fetch(`${handle.origin}/api/status`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(foreignRes.status).toBe(403);

    // First-run bootstrap reports setupRequired
    const bootstrapRes = await fetch(`${handle.origin}/api/status`, {
      headers: { Origin: handle.origin },
    });
    expect(bootstrapRes.status).toBe(200);
    const bootstrap = (await bootstrapRes.json()) as { setupRequired?: boolean };
    expect(bootstrap.setupRequired).toBe(true);

    // Native folderPicker injection works through /api/vault/pick with seedDemo: false (empty vault)
    const pickRes = await fetch(`${handle.origin}/api/vault/pick`, {
      method: 'POST',
      headers: { Origin: handle.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ seedDemo: false }),
    });
    expect(pickRes.status).toBe(200);
    const pickPayload = (await pickRes.json()) as { canceled: boolean; status?: { counts: { notes: number } } };
    expect(pickPayload.canceled).toBe(false);
    expect(pickPayload.status?.counts.notes).toBe(0);

    // Listing notes on that explicitly empty vault stays empty (no silent auto-seed)
    const notesRes = await fetch(`${handle.origin}/api/notes`, {
      headers: { Origin: handle.origin },
    });
    expect(notesRes.status).toBe(200);
    const notesPayload = (await notesRes.json()) as { notes: unknown[] };
    expect(notesPayload.notes).toHaveLength(0);
  });

  it('seeds basic demo data on first run when seedDemo is true', async () => {
    const fixture = await createFixture();
    const handle = await startDesktopServer({
      distDir: fixture.distDir,
      defaultVaultPath: fixture.defaultVaultPath,
      preferencesPath: fixture.preferencesPath,
    });
    handles.push(handle);

    const createRes = await fetch(`${handle.origin}/api/vault/default`, {
      method: 'POST',
      headers: { Origin: handle.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ seedDemo: true }),
    });
    expect(createRes.status).toBe(200);
    const status = (await createRes.json()) as { counts: { notes: number } };
    expect(status.counts.notes).toBeGreaterThan(0);

    // Clean stop closes the server
    await handle.stop();
    await expect(fetch(`${handle.origin}/api/status`)).rejects.toThrow();
  });
});
