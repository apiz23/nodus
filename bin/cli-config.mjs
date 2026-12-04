import { resolve } from 'node:path';

/**
 * @typedef {object} ParsedCliOptions
 * @property {boolean} help
 * @property {boolean} version
 * @property {string} targetFolder
 * @property {boolean} create
 * @property {boolean} openBrowser
 * @property {boolean} autoSeed
 * @property {boolean} devMode
 * @property {string} host
 * @property {number} port
 */

/**
 * Parse CLI arguments for `nodus [path-to-folder] [options]`.
 * @param {readonly string[]} argv
 * @param {string} [cwd]
 * @returns {ParsedCliOptions}
 */
export function parseCliArgs(argv, cwd = process.cwd()) {
  /** @type {ParsedCliOptions} */
  const options = {
    help: false,
    version: false,
    targetFolder: cwd,
    create: false,
    openBrowser: true,
    autoSeed: true,
    devMode: false,
    host: '127.0.0.1',
    port: 5173,
  };

  /** @type {string | null} */
  let positionalFolder = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg === '-h' || arg === '--help') {
      options.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      options.version = true;
      continue;
    }
    if (arg === '--no-open') {
      options.openBrowser = false;
      continue;
    }
    if (arg === '--no-seed') {
      options.autoSeed = false;
      continue;
    }
    if (arg === '--create') {
      options.create = true;
      continue;
    }
    if (arg === '--dev') {
      options.devMode = true;
      continue;
    }
    if (arg === '--host' || arg.startsWith('--host=')) {
      const value = arg.startsWith('--host=') ? arg.slice('--host='.length) : argv[++index];
      if (!value || value.trim() === '') {
        throw new Error('Expected a hostname after --host.');
      }
      options.host = value.trim();
      continue;
    }
    if (arg === '-p' || arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg.startsWith('--port=') ? arg.slice('--port='.length) : argv[++index];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new Error(`Invalid port "${raw ?? ''}". Expected an integer between 0 and 65535.`);
      }
      options.port = parsed;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (positionalFolder !== null) {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
    positionalFolder = arg;
  }

  options.targetFolder = resolve(cwd, positionalFolder ?? '.');
  return options;
}

export function formatCliHelp() {
  return [
    'Nodus — Obsidian for Projects (local-first Markdown project workspace)',
    '',
    'Usage:',
    '  nodus [path-to-folder] [options]',
    '  nodus mcp [path-to-vault] [--vault <path>] [--read-only] [--create]',
    '',
    'Arguments:',
    '  path-to-folder   Directory to open as a Nodus workspace (default: current directory)',
    '',
    'Options:',
    '  -p, --port <n>   Port to bind (default: 5173; automatically picks next open port if busy)',
    '  --host <host>    Host interface to bind (default: 127.0.0.1)',
    '  --create         Create the folder if it does not exist yet',
    '  --no-open        Do not automatically open the workspace in a browser',
    '  --no-seed        Do not seed starter workspace templates into an empty folder',
    '  --dev            Force Vite dev server instead of serving prebuilt assets when available',
    '  -v, --version    Print CLI version',
    '  -h, --help       Show this help message',
    '',
  ].join('\n');
}
