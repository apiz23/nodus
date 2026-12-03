import { execFile, spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../bin/cli-config.mjs';
import { withTempDir } from './tmp.js';

const execFileAsync = promisify(execFile);
const repoRoot = resolve('.');
const cliEntry = join(repoRoot, 'bin', 'nodus.mjs');

describe('Folder-as-a-Workspace CLI', () => {
  it('parses target folder and flags cleanly', () => {
    const defaults = parseCliArgs([], '/tmp/workspace');
    expect(defaults.targetFolder).toBe(resolve('/tmp/workspace'));
    expect(defaults.port).toBe(5173);
    expect(defaults.openBrowser).toBe(true);
    expect(defaults.autoSeed).toBe(true);

    const parsed = parseCliArgs(
      ['./notes-repo', '--port', '4200', '--no-open', '--no-seed', '--create', '--dev'],
      '/tmp/base',
    );
    expect(parsed.targetFolder).toBe(resolve('/tmp/base/notes-repo'));
    expect(parsed.port).toBe(4200);
    expect(parsed.openBrowser).toBe(false);
    expect(parsed.autoSeed).toBe(false);
    expect(parsed.create).toBe(true);
    expect(parsed.devMode).toBe(true);

    expect(() => parseCliArgs(['--port', '99999'], '/tmp')).toThrow(/Invalid port/);
    expect(() => parseCliArgs(['--unknown'], '/tmp')).toThrow(/Unknown option/);
  });

  it('prints help and version cleanly', async () => {
    const help = await execFileAsync(process.execPath, [cliEntry, '--help'], { cwd: repoRoot });
    expect(help.stdout).toContain('Usage:');
    expect(help.stdout).toContain('nodus [path-to-folder]');

    const ver = await execFileAsync(process.execPath, [cliEntry, '--version'], { cwd: repoRoot });
    expect(ver.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('launches local workspace against an explicit folder path', async () => {
    await withTempDir(async (root) => {
      const workspaceDir = join(root, 'my-project');
      const child = spawn(
        process.execPath,
        [cliEntry, workspaceDir, '--port', '0', '--create', '--no-open', '--no-seed'],
        {
          cwd: repoRoot,
          env: {
            ...process.env,
            NODUS_PREFERENCES_PATH: join(root, 'preferences.json'),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      let stdout = '';
      let stderr = '';
      try {
        const url = await new Promise<string>((resolveUrl, rejectUrl) => {
          const timer = setTimeout(() => {
            rejectUrl(new Error(`CLI startup timed out. stdout=${stdout}\nstderr=${stderr}`));
          }, 25_000);
          child.stdout.on('data', (chunk: Buffer) => {
            stdout += chunk.toString('utf8');
            const match = /Nodus running at (http:\/\/[^\s]+\/app)/.exec(stdout);
            if (match?.[1]) {
              clearTimeout(timer);
              resolveUrl(match[1]);
            }
          });
          child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.once('exit', (code) => {
            clearTimeout(timer);
            rejectUrl(new Error(`CLI exited early (${code}): stdout=${stdout}\nstderr=${stderr}`));
          });
        });

        const base = url.replace(/\/app$/, '');
        const statusRes = await fetch(`${base}/api/status`);
        expect(statusRes.status).toBe(200);
        const status = await statusRes.json() as { vault: { path: string }; counts: { notes: number } };
        expect(status.vault.path).toContain('my-project');
        expect(status.counts.notes).toBe(0);

        const appRes = await fetch(url);
        expect(appRes.status).toBe(200);
      } finally {
        child.kill('SIGTERM');
        await new Promise<void>((resolveExit) => child.once('close', () => resolveExit()));
      }
    });
  }, 30_000);
});
