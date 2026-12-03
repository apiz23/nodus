import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const require = createRequire(import.meta.url);
const devUrl = 'http://127.0.0.1:5173/app';
const healthUrl = 'http://127.0.0.1:5173/api/status';

function runStep(command, args) {
  return new Promise((resolveStep, rejectStep) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' });
    child.once('error', rejectStep);
    child.once('exit', (code) => {
      if (code === 0) resolveStep();
      else rejectStep(new Error(`${command} ${args.join(' ')} exited with code ${code ?? 'unknown'}`));
    });
  });
}

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server not listening yet.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for Vite dev server at ${url}`);
}

await runStep(process.execPath, [resolve(root, 'scripts/build-electron.mjs')]);

const vitePkgPath = require.resolve('vite/package.json');
const vitePkg = JSON.parse(readFileSync(vitePkgPath, 'utf8'));
const viteEntry = resolve(dirname(vitePkgPath), vitePkg.bin.vite);
const electronBin = require('electron');

const vite = spawn(process.execPath, [viteEntry, '--config', 'ui/vite.config.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env },
});

let electron = null;
const isRunning = (child) => child && child.exitCode === null && child.signalCode === null;
const cleanup = () => {
  if (isRunning(electron)) {
    electron.kill('SIGTERM');
  }
  if (isRunning(vite)) {
    vite.kill('SIGTERM');
  }
};

process.once('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.once('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

try {
  await waitForServer(healthUrl);
  const electronEnv = { ...process.env, NODUS_ELECTRON_DEV_URL: devUrl };
  delete electronEnv.ELECTRON_RUN_AS_NODE;
  electron = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: electronEnv,
  });

  await new Promise((resolveExit) => {
    electron.once('exit', (code) => {
      cleanup();
      process.exitCode = code ?? 0;
      resolveExit();
    });
  });
} catch (error) {
  cleanup();
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
