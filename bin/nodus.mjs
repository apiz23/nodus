#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatCliHelp, parseCliArgs } from './cli-config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');

async function runMcpSubcommand(argv) {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (!Number.isFinite(major) || major < 24) {
    process.stderr.write(
      `[nodus-mcp] Node.js >= 24 is required (running v${process.versions.node}). Point your MCP client "command" to a Node 24+ binary.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const distMcpEntry = join(packageRoot, 'dist-mcp/server.mjs');
  if (!existsSync(distMcpEntry)) {
    const { buildMcpBundle } = await import(pathToFileURL(join(packageRoot, 'scripts/build-mcp.mjs')).href);
    await buildMcpBundle({ quiet: true });
  }
  const { runMcpCli } = await import(pathToFileURL(distMcpEntry).href);
  const exitCode = await runMcpCli(argv);
  if (typeof exitCode === 'number' && exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

function openInBrowser(url) {
  let safeUrl;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    safeUrl = parsed.toString();
  } catch {
    return;
  }
  if (/[&|<>^"`\r\n]/.test(safeUrl)) return;
  const command = process.platform === 'darwin'
    ? { bin: 'open', args: [safeUrl] }
    : process.platform === 'win32'
      ? { bin: 'cmd', args: ['/c', 'start', '', safeUrl] }
      : { bin: 'xdg-open', args: [safeUrl] };
  try {
    const child = spawn(command.bin, command.args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {
    // Non-fatal: the URL is still printed to stdout.
  }
}

async function resolveFolder(targetPath, createIfMissing) {
  let info;
  try {
    info = await stat(targetPath);
  } catch {
    if (!createIfMissing) {
      throw new Error(`Workspace folder does not exist: ${targetPath}\nPass --create to initialize it.`);
    }
    await mkdir(targetPath, { recursive: true });
    return targetPath;
  }
  if (!info.isDirectory()) {
    throw new Error(`Workspace path is not a folder: ${targetPath}`);
  }
  return targetPath;
}

async function main() {
  if (process.argv[2] === 'mcp') {
    await runMcpSubcommand(process.argv.slice(3));
    return;
  }

  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error('Run "nodus --help" for usage.');
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    process.stdout.write(formatCliHelp());
    return;
  }

  if (options.version) {
    const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
    process.stdout.write(`${pkg.version}\n`);
    return;
  }

  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (!Number.isFinite(major) || major < 24) {
    process.stderr.write(
      `Nodus requires Node.js >= 24.0.0 (running v${process.versions.node}). Install Node 24+ (e.g. via nvm or fnm) and retry.\n`,
    );
    process.exitCode = 1;
    return;
  }

  let workspacePath;
  try {
    workspacePath = await resolveFolder(options.targetFolder, options.create);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  process.env.NODUS_VAULT = workspacePath;
  process.env.NODUS_VAULT_ROOTS = workspacePath;
  if (!options.autoSeed) {
    process.env.NODUS_NO_AUTO_SEED = '1';
  }

  const configFile = join(packageRoot, 'ui/vite.config.ts');
  const distDir = join(packageRoot, 'dist');
  const distIndex = join(distDir, 'index.html');
  const distCliEntry = join(packageRoot, 'dist-cli/server.mjs');
  const useStandaloneCli = !options.devMode && existsSync(distIndex) && existsSync(distCliEntry);
  const usePreview = !options.devMode && existsSync(distIndex);

  let closeHandle;
  let actualPort;

  if (useStandaloneCli) {
    const { startDesktopServer } = await import(pathToFileURL(distCliEntry).href);
    const handle = await startDesktopServer({
      distDir,
      defaultVaultPath: workspacePath,
      configuredVaultPath: workspacePath,
      preferencesPath: process.env.NODUS_PREFERENCES_PATH,
      autoSeedStarter: options.autoSeed,
      host: options.host,
      port: options.port,
    });
    actualPort = handle.port;
    closeHandle = () => handle.stop();
  } else {
    const { createServer, preview } = await import('vite');
    if (usePreview) {
      const server = await preview({
        configFile,
        preview: {
          host: options.host,
          port: options.port,
          strictPort: false,
        },
      });
      const addr = server.httpServer?.address();
      actualPort = typeof addr === 'object' && addr !== null ? addr.port : options.port;
      closeHandle = () => new Promise((resolveClose) => server.httpServer.close(() => resolveClose()));
    } else {
      const server = await createServer({
        configFile,
        server: {
          host: options.host,
          port: options.port,
          strictPort: false,
        },
      });
      await server.listen();
      const addr = server.httpServer?.address();
      actualPort = typeof addr === 'object' && addr !== null ? addr.port : options.port;
      closeHandle = () => server.close();
    }
  }

  const origin = `http://${options.host}:${actualPort}`;
  process.env.NODUS_ALLOWED_ORIGINS = `${origin},http://localhost:${actualPort}`;
  const appUrl = `${origin}/app`;

  process.stdout.write(`Nodus running at ${appUrl}\n`);
  process.stdout.write(`Workspace: ${workspacePath}\n`);

  if (options.openBrowser) {
    openInBrowser(appUrl);
  }

  const shutdown = async () => {
    await closeHandle().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
