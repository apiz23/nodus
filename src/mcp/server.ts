import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { FileSystemVault } from '../storage/fs/vault.js';
import { attachStdioTransport, McpProtocolDispatcher, type StdioTransportHandle } from './protocol.js';
import { createNodusMcpHandlers, type NodusMcpToolsOptions } from './tools.js';

export interface ParsedMcpCliOptions {
  help: boolean;
  vaultPath: string;
  readOnly: boolean;
  create: boolean;
}

export function parseMcpCliArgs(
  argv: readonly string[],
  cwd: string = process.cwd(),
  envVault: string | undefined = process.env.NODUS_VAULT,
): ParsedMcpCliOptions {
  let help = false;
  let readOnly = false;
  let create = false;
  let explicitVault: string | null = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg === '-h' || arg === '--help') {
      help = true;
      continue;
    }
    if (arg === '--read-only') {
      readOnly = true;
      continue;
    }
    if (arg === '--create') {
      create = true;
      continue;
    }
    if (arg === '--vault' || arg.startsWith('--vault=')) {
      const value = arg.startsWith('--vault=') ? arg.slice('--vault='.length) : argv[++index];
      if (!value || value.trim() === '') {
        throw new Error('Expected a directory path after --vault.');
      }
      if (explicitVault !== null) {
        throw new Error(`Vault path specified more than once: "${value}".`);
      }
      explicitVault = value.trim();
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown MCP option: ${arg}`);
    }
    if (explicitVault !== null) {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
    explicitVault = arg;
  }

  const rawVault = explicitVault ?? (envVault && envVault.trim() !== '' ? envVault.trim() : '.');
  return {
    help,
    vaultPath: resolve(cwd, rawVault),
    readOnly,
    create,
  };
}

export function formatMcpHelp(): string {
  return [
    'Nodus MCP Server — local stdio Model Context Protocol server for a Nodus vault',
    '',
    'Usage:',
    '  nodus mcp [path-to-vault] [options]',
    '  nodus mcp --vault <path-to-vault> [options]',
    '',
    'Options:',
    '  --vault <path>   Vault directory to expose (default: $NODUS_VAULT or current directory)',
    '  --read-only      Expose read/search tools only; disable all note/database/task writes',
    '  --create         Create the vault directory if it does not exist yet',
    '  -h, --help       Show this help message',
    '',
    'Client Configuration Example (Antigravity / Claude Code / Cursor):',
    '  {',
    '    "mcpServers": {',
    '      "nodus": {',
    '        "command": "node",',
    '        "args": ["<path-to-nodus>/bin/nodus.mjs", "mcp", "--vault", "<path-to-vault>"]',
    '      }',
    '    }',
    '  }',
    '',
  ].join('\n');
}

async function resolveVaultFolder(vaultPath: string, createIfMissing: boolean): Promise<string> {
  try {
    const info = await stat(vaultPath);
    if (!info.isDirectory()) {
      throw new Error(`Vault path is not a directory: ${vaultPath}`);
    }
    return vaultPath;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error;
    }
    if (!createIfMissing) {
      throw new Error(`Vault folder does not exist: ${vaultPath}. Pass --create to initialize it.`);
    }
    await mkdir(vaultPath, { recursive: true });
    return vaultPath;
  }
}

async function readPackageVersion(): Promise<string> {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const candidate of [join(here, '../../package.json'), join(here, '../package.json')]) {
      try {
        const pkg = JSON.parse(await readFile(candidate, 'utf8')) as { version?: string };
        if (typeof pkg.version === 'string' && pkg.version.length > 0) return pkg.version;
      } catch {
        // Try next candidate path.
      }
    }
  } catch {
    // Fallback below.
  }
  return '0.1.1';
}

export interface StartNodusMcpServerOptions extends NodusMcpToolsOptions {
  vaultPath: string;
  create?: boolean;
  version?: string;
  input?: Readable;
  output?: Writable;
  stderr?: Writable;
}

export interface RunningNodusMcpServer {
  vault: FileSystemVault;
  dispatcher: McpProtocolDispatcher;
  transport: StdioTransportHandle;
  close(): Promise<void>;
}

/**
 * Open a Nodus vault and start serving MCP JSON-RPC 2.0 over stdio.
 */
export async function startNodusMcpServer(
  options: StartNodusMcpServerOptions,
): Promise<RunningNodusMcpServer> {
  const resolvedPath = await resolveVaultFolder(options.vaultPath, options.create === true);
  const vault = await FileSystemVault.open(resolvedPath);
  const version = options.version ?? (await readPackageVersion());
  const handlers = createNodusMcpHandlers(vault, {
    ...(options.readOnly !== undefined ? { readOnly: options.readOnly } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  const dispatcher = new McpProtocolDispatcher({ name: 'nodus', version }, handlers);

  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  const transport = attachStdioTransport(dispatcher, input, output, (error) => {
    stderr.write(`[nodus-mcp] ${error.message}\n`);
  });

  let disposed = false;
  const close = async (): Promise<void> => {
    if (disposed) return;
    disposed = true;
    transport.close();
    await vault.dispose();
  };

  return { vault, dispatcher, transport, close };
}

/**
 * CLI runner invoked by `nodus mcp ...`.
 */
export async function runMcpCli(
  argv: readonly string[],
  io: { input?: Readable; output?: Writable; stderr?: Writable } = {},
): Promise<number> {
  const stderr = io.stderr ?? process.stderr;
  const output = io.output ?? process.stdout;

  let parsed: ParsedMcpCliOptions;
  try {
    parsed = parseMcpCliArgs(argv);
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    stderr.write('Run "nodus mcp --help" for usage.\n');
    return 2;
  }

  if (parsed.help) {
    output.write(formatMcpHelp());
    return 0;
  }

  let server: RunningNodusMcpServer;
  try {
    server = await startNodusMcpServer({
      vaultPath: parsed.vaultPath,
      readOnly: parsed.readOnly,
      create: parsed.create,
      ...(io.input ? { input: io.input } : {}),
      output,
      stderr,
    });
  } catch (error) {
    stderr.write(`[nodus-mcp] ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  const onSignal = (): void => {
    void server.close();
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    await server.transport.closed;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await server.close();
  }

  return 0;
}
